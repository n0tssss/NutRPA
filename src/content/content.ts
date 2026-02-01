import { createApp } from "vue";
import { createPinia } from "pinia";
import Editor from "./Editor.vue";
import contentStyles from "./content.css?inline";
import { STORAGE_PENDING_EXECUTION, STORAGE_EDITOR_STATE, type PendingExecution, type EditorState } from "@/shared/types";

console.log("[NutRPA] 内容脚本已加载:", window.location.href);

let editorMounted = false;
let currentFlowId: string | null = null;

// 标记 content script 已加载
(window as unknown as { __nutRpaLoaded?: boolean }).__nutRpaLoaded = true;

// 检查是否需要自动打开编辑器（编辑器状态 或 待执行流程）
async function checkAndAutoOpenEditor() {
  try {
    const result = await chrome.storage.local.get([STORAGE_PENDING_EXECUTION, STORAGE_EDITOR_STATE]);
    const pending = result[STORAGE_PENDING_EXECUTION] as PendingExecution | undefined;
    const editorState = result[STORAGE_EDITOR_STATE] as EditorState | undefined;
    
    // 优先检查待执行流程（需要继续执行）
    if (pending) {
      console.log("[NutRPA] 检测到待执行流程，自动打开编辑器继续执行");
      currentFlowId = pending.flowId;
      mountEditor();
      return;
    }
    
    // 检查编辑器状态（用户之前打开了编辑器）
    if (editorState?.isOpen) {
      console.log("[NutRPA] 检测到编辑器状态为打开，自动显示编辑器");
      currentFlowId = editorState.flowId;
      mountEditor();
      return;
    }
  } catch (err) {
    console.error("[NutRPA] 检查自动打开状态失败:", err);
  }
}

// 页面加载完成后检查
if (document.readyState === "complete") {
  checkAndAutoOpenEditor();
} else {
  window.addEventListener("load", () => {
    checkAndAutoOpenEditor();
  });
}

// 立即设置消息监听器
chrome.runtime.onMessage.addListener(
  (msg: { type: string; flowId?: string | null }, _sender, sendResponse) => {
    console.log("[NutRPA] 收到消息:", msg);
    if (msg.type === "OPEN_EDITOR") {
      currentFlowId = msg.flowId ?? null;
      try {
        mountEditor();
        sendResponse({ ok: true });
      } catch (e) {
        console.error("[NutRPA] 挂载编辑器失败:", e);
        sendResponse({ ok: false, error: String(e) });
      }
    }
    return true;
  }
);

// 备用：监听 window.postMessage
window.addEventListener("message", (event) => {
  if (event.data?.type === "NUT_RPA_OPEN_EDITOR") {
    console.log("[NutRPA] 收到 postMessage:", event.data);
    currentFlowId = event.data.flowId ?? null;
    try {
      mountEditor();
    } catch (e) {
      console.error("[NutRPA] 通过 postMessage 挂载编辑器失败:", e);
    }
  }
});

// 通知 background 脚本已准备就绪
chrome.runtime.sendMessage({ type: "CONTENT_READY" }).catch(() => {});

console.log("[NutRPA] 内容脚本初始化完成，监听器就绪");

function mountEditor() {
  console.log("[NutRPA] 正在挂载编辑器, flowId:", currentFlowId);

  // 如果已经挂载，先卸载
  if (editorMounted) {
    const el = document.getElementById("nut-rpa-editor-root");
    if (el) {
      const appInstance = (el as unknown as { __vue_app__?: { unmount: () => void } })
        .__vue_app__;
      try {
        appInstance?.unmount?.();
      } catch (_) {}
      el.remove();
    }
    editorMounted = false;
  }

  // 创建根元素
  const root = document.createElement("div");
  root.id = "nut-rpa-editor-root";
  root.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;";

  // 创建 Shadow DOM
  const shadow = root.attachShadow({ mode: "open" });

  // 创建样式
  const style = document.createElement("style");
  style.textContent = contentStyles;
  shadow.appendChild(style);

  // 创建挂载点
  const wrap = document.createElement("div");
  wrap.id = "nut-rpa-app";
  shadow.appendChild(wrap);

  // 添加到页面
  document.body.appendChild(root);

  // 创建 Vue 应用
  const app = createApp(Editor, {
    flowId: currentFlowId,
    onClose: () => {
      console.log("[NutRPA] 正在关闭编辑器");
      try {
        app.unmount();
      } catch (_) {}
      root.remove();
      editorMounted = false;
    },
  });
  app.use(createPinia());
  app.mount(wrap);

  // 保存引用
  (root as unknown as { __vue_app__?: unknown }).__vue_app__ = app;
  editorMounted = true;

  console.log("[NutRPA] 编辑器挂载成功");
}
