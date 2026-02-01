import type { Flow } from "@/shared/types";
import { STORAGE_FLOWS } from "@/shared/types";

const storage = typeof chrome !== "undefined" ? chrome.storage : (browser?.storage as typeof chrome.storage);

async function getFlows(): Promise<Flow[]> {
  const r = await storage.local.get(STORAGE_FLOWS);
  const raw = r[STORAGE_FLOWS];
  return Array.isArray(raw) ? raw : [];
}

async function setFlows(flows: Flow[]): Promise<void> {
  await storage.local.set({ [STORAGE_FLOWS]: flows });
}

// 右键菜单
storage.local.get(STORAGE_FLOWS).then(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "open-dashboard",
      title: "打开主页",
      contexts: ["action"],
    });
    chrome.contextMenus.create({
      id: "edit-on-page",
      title: "在当前页编辑",
      contexts: ["action"],
    });
    chrome.contextMenus.create({
      id: "run-sep",
      type: "separator",
      contexts: ["action"],
    });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === "open-dashboard") {
    // 打开 popup 或独立页面
    chrome.action.openPopup?.();
  }
  if (info.menuItemId === "edit-on-page" && tab?.id) {
    try {
      await injectAndOpenEditor(tab.id, null);
    } catch (e) {
      console.error("[NutRPA] 打开编辑器失败:", e);
    }
  }
});

// 注入并打开编辑器
async function injectAndOpenEditor(tabId: number, flowId: string | null) {
  console.log("[NutRPA] 正在注入并打开编辑器, tabId:", tabId, "flowId:", flowId);

  // 先尝试直接发送消息
  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: "OPEN_EDITOR", flowId });
    console.log("[NutRPA] 直接发送消息成功:", response);
    return;
  } catch (e) {
    console.log("[NutRPA] 直接发送消息失败，将注入脚本:", e);
  }

  // 消息发送失败，需要注入 content script
  try {
    // 注入主要的 content script 文件
    console.log("[NutRPA] 正在注入内容脚本...");
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["src/content/content.js"],
    });
    console.log("[NutRPA] 内容脚本注入完成");

    // 等待脚本加载
    await new Promise((r) => setTimeout(r, 500));

    // 再次发送消息
    const response = await chrome.tabs.sendMessage(tabId, { type: "OPEN_EDITOR", flowId });
    console.log("[NutRPA] 注入后发送消息成功:", response);
  } catch (injectError) {
    console.error("[NutRPA] 注入失败:", injectError);
    
    // 最后尝试：直接执行内联代码来加载模块
    try {
      console.log("[NutRPA] 尝试内联脚本注入...");
      await chrome.scripting.executeScript({
        target: { tabId },
        func: (fid: string | null) => {
          // 这段代码在页面上下文中执行
          console.log("[NutRPA] 内联注入, flowId:", fid);
          // 发送消息给已经注入的 content script
          window.postMessage({ type: "NUT_RPA_OPEN_EDITOR", flowId: fid }, "*");
        },
        args: [flowId],
      });
    } catch (inlineError) {
      console.error("[NutRPA] 内联注入也失败了:", inlineError);
    }
  }
}

// 消息：获取流程列表、保存流程、运行流程
chrome.runtime.onMessage.addListener(
  (
    msg: { type: string; flowId?: string; flow?: Flow; flows?: Flow[]; tabId?: number; code?: string; vars?: Record<string, any> },
    _sender,
    sendResponse
  ) => {
    (async () => {
      // 执行用户 JS 代码（绕过 CSP）
      if (msg.type === "EXECUTE_USER_SCRIPT" && msg.code !== undefined) {
        const tabId = _sender.tab?.id;
        if (!tabId) {
          return { error: "无法获取标签页 ID" };
        }
        
        try {
          const results = await chrome.scripting.executeScript({
            target: { tabId },
            world: "MAIN", // 在页面主世界执行，可以访问页面变量
            func: (code: string, vars: Record<string, any>) => {
              try {
                // 创建执行函数
                const fn = new Function("vars", "setVar", `
                  var __setVarResults = {};
                  var setVar = function(name, value) {
                    __setVarResults[name] = value;
                  };
                  ${code}
                  return __setVarResults;
                `);
                const setVarResults = fn(vars, null);
                return { success: true, setVarResults };
              } catch (e: any) {
                return { success: false, error: e.message || String(e) };
              }
            },
            args: [msg.code, msg.vars || {}],
          });
          
          const result = results[0]?.result;
          if (result?.success) {
            return { ok: true, setVarResults: result.setVarResults };
          } else {
            return { error: result?.error || "执行失败" };
          }
        } catch (e: any) {
          return { error: e.message || String(e) };
        }
      }
      
      if (msg.type === "GET_FLOWS") {
        const flows = await getFlows();
        return { flows };
      }
      if (msg.type === "SAVE_FLOW" && msg.flow) {
        const flows = await getFlows();
        const idx = flows.findIndex((f) => f.id === msg.flow!.id);
        const next = { ...msg.flow, updatedAt: Date.now() };
        if (idx >= 0) flows[idx] = next;
        else flows.push(next);
        await setFlows(flows);
        return { ok: true };
      }
      if (msg.type === "DELETE_FLOW" && msg.flowId) {
        const flows = (await getFlows()).filter((f) => f.id !== msg.flowId);
        await setFlows(flows);
        return { ok: true };
      }
      if (msg.type === "SET_FLOWS" && msg.flows) {
        await setFlows(msg.flows);
        return { ok: true };
      }
      if (msg.type === "GET_FLOW" && msg.flowId) {
        const flows = await getFlows();
        const flow = flows.find((f) => f.id === msg.flowId);
        return { flow };
      }
      if (msg.type === "INJECT_AND_OPEN_EDITOR" && msg.tabId) {
        await injectAndOpenEditor(msg.tabId, msg.flowId ?? null);
        return { ok: true };
      }
      return {};
    })()
      .then(sendResponse)
      .catch((e) => {
        console.error("[NutRPA] 消息处理错误:", e);
        sendResponse({ error: String(e) });
      });
    return true;
  }
);
