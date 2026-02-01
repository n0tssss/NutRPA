<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from "vue";
import type { SelectorNode, EnhancedSelector, AnchorConfig, PageElement, MatchType, AttrMatchConfig } from "@/shared/types";
import { genId } from "@/shared/id";

const props = defineProps<{
  element: Element;                    // 选中的 DOM 元素
  existingPageElement?: PageElement;   // 如果是编辑现有元素
  onSave: (pageElement: PageElement) => void;
  onCancel: () => void;
}>();

// 状态
const elementName = ref("");
const chain = ref<SelectorNode[]>([]);
const selectedNodeIndex = ref(-1);
const anchor = ref<AnchorConfig>({
  enabled: false,
  text: "",
  textMatch: "contains",
  relationship: "sibling",
  direction: "after",
  offset: 1,
});
const testResult = ref<{ success: boolean; count: number; message: string } | null>(null);
const isTesting = ref(false);
const editorRef = ref<HTMLElement | null>(null);

// 锚点选取状态
const anchorElement = ref<Element | null>(null);
const targetElement = ref<Element | null>(null);

// 统一的元素选择状态
const pickingMode = ref<"none" | "target" | "anchor">("none");
const pickHoverEl = ref<Element | null>(null);
const pickHighlightEl = ref<HTMLElement | null>(null);
const pickTipEl = ref<HTMLElement | null>(null);

// 实时定位状态
const liveMatchCount = ref(0);
const liveHighlightEls = ref<HTMLElement[]>([]);

// 选择器预览折叠状态
const previewCollapsed = ref(true);

// 匹配方式选项
const matchTypeOptions: { value: MatchType; label: string }[] = [
  { value: "equals", label: "等于" },
  { value: "contains", label: "包含" },
  { value: "startsWith", label: "开头" },
  { value: "endsWith", label: "结尾" },
  { value: "notEquals", label: "不等于" },
  { value: "notContains", label: "不包含" },
  { value: "regex", label: "正则" },
];

// 拖动状态
const isDragging = ref(false);
const dragOffset = ref({ x: 0, y: 0 });
const editorPosition = ref({ x: 0, y: 0 });
const hasCustomPosition = ref(false);

// 计算属性
const selectedNode = computed(() => {
  if (selectedNodeIndex.value >= 0 && selectedNodeIndex.value < chain.value.length) {
    return chain.value[selectedNodeIndex.value];
  }
  return null;
});

const generatedCss = computed(() => {
  return generateCssSelector(chain.value, anchor.value);
});

const generatedXpath = computed(() => {
  return generateXpathSelector(chain.value, anchor.value);
});

// 初始化
onMounted(() => {
  if (props.existingPageElement) {
    // 编辑现有元素
    elementName.value = props.existingPageElement.name;
    
    // 检查是否有有效的 chain 数据
    const existingChain = props.existingPageElement.selector?.chain;
    if (existingChain && Array.isArray(existingChain) && existingChain.length > 0) {
      chain.value = JSON.parse(JSON.stringify(existingChain));
      // 确保每个节点都有必要的默认值
      chain.value.forEach(node => {
        if (!node.attributes) node.attributes = {};
        if (node.useTag === undefined) node.useTag = true;
        if (node.useId === undefined) node.useId = !!node.id;
        if (node.useClass === undefined) node.useClass = !!node.className;
        if (node.useIndex === undefined) node.useIndex = false;
        if (node.useText === undefined) node.useText = false;
        if (!node.useAttrs) node.useAttrs = {};
      });
    } else {
      // 没有 chain 数据，从 DOM 元素重新构建
      chain.value = buildElementChain(props.element);
    }
    
    if (props.existingPageElement.selector?.anchor) {
      anchor.value = { ...props.existingPageElement.selector.anchor };
    }
  } else {
    // 新元素，构建 DOM 链
    chain.value = buildElementChain(props.element);
    // 自动命名
    elementName.value = suggestElementName(props.element, chain.value);
  }
  
  // 初始化各节点的匹配配置（必须在 chain 初始化后）
  chain.value.forEach(initAttrMatchConfig);
  
  // 默认选中目标元素（最后一个）
  selectedNodeIndex.value = chain.value.length - 1;
  
  // 添加拖动事件监听
  document.addEventListener("mousemove", onMouseMove);
  document.addEventListener("mouseup", onMouseUp);
});

onUnmounted(() => {
  document.removeEventListener("mousemove", onMouseMove);
  document.removeEventListener("mouseup", onMouseUp);
  stopPicking();
  clearLiveHighlights();
  window.removeEventListener("scroll", updateLiveHighlightPositions, true);
});

// 保存目标元素引用
targetElement.value = props.element;

// 监听滚动更新高亮位置
window.addEventListener("scroll", updateLiveHighlightPositions, true);

// 初始实时定位
setTimeout(updateLiveMatch, 100);

// ==================== 拖动功能 ====================
function onHeaderMouseDown(e: MouseEvent) {
  if ((e.target as HTMLElement).tagName === "BUTTON") return;
  isDragging.value = true;
  const rect = editorRef.value?.getBoundingClientRect();
  if (rect) {
    dragOffset.value = {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }
  e.preventDefault();
}

function onMouseMove(e: MouseEvent) {
  if (!isDragging.value) return;
  hasCustomPosition.value = true;
  editorPosition.value = {
    x: e.clientX - dragOffset.value.x,
    y: e.clientY - dragOffset.value.y,
  };
}

function onMouseUp() {
  isDragging.value = false;
}

// ==================== 统一元素选择功能 (Shift+Click) ====================
function startPicking(mode: "target" | "anchor") {
  pickingMode.value = mode;
  
  // 清除所有高亮（实时定位高亮）
  clearLiveHighlights();
  
  // 隐藏编辑器 UI
  const editorRoot = document.getElementById("nut-rpa-editor-root");
  if (editorRoot) editorRoot.style.display = "none";
  
  // 隐藏主 UI
  const mainApp = document.getElementById("nut-rpa-app");
  if (mainApp) mainApp.style.display = "none";
  
  // 创建提示
  const tipText = mode === "target" 
    ? "按住 Shift 点击选择目标元素 | ESC 退出" 
    : "按住 Shift 点击选择锚点元素 | ESC 退出";
  createPickTip(tipText);
  
  document.addEventListener("mousemove", onPickMouseMove);
  document.addEventListener("click", onPickClick, true);
  document.addEventListener("keydown", onPickKeyDown, true);
}

function stopPicking() {
  pickingMode.value = "none";
  pickHoverEl.value = null;
  
  // 显示编辑器 UI
  const editorRoot = document.getElementById("nut-rpa-editor-root");
  if (editorRoot) editorRoot.style.display = "";
  
  // 显示主 UI
  const mainApp = document.getElementById("nut-rpa-app");
  if (mainApp) mainApp.style.display = "";
  
  // 移除提示和高亮
  if (pickTipEl.value) {
    pickTipEl.value.remove();
    pickTipEl.value = null;
  }
  if (pickHighlightEl.value) {
    pickHighlightEl.value.remove();
    pickHighlightEl.value = null;
  }
  
  document.removeEventListener("mousemove", onPickMouseMove);
  document.removeEventListener("click", onPickClick, true);
  document.removeEventListener("keydown", onPickKeyDown, true);
  
  // 恢复实时定位高亮
  updateLiveMatch();
}

function createPickTip(text: string) {
  if (pickTipEl.value) pickTipEl.value.remove();
  
  const tip = document.createElement("div");
  tip.style.cssText = `
    position: fixed;
    top: 20px;
    left: 50%;
    transform: translateX(-50%);
    background: linear-gradient(135deg, #1e1e2e, #313244);
    color: #cdd6f4;
    padding: 12px 24px;
    border-radius: 8px;
    font-size: 14px;
    font-family: system-ui, sans-serif;
    z-index: 2147483647;
    box-shadow: 0 4px 20px rgba(0,0,0,0.5);
    border: 1px solid #45475a;
  `;
  tip.textContent = text;
  document.body.appendChild(tip);
  pickTipEl.value = tip;
}

function onPickMouseMove(e: MouseEvent) {
  if (pickingMode.value === "none") return;
  
  // 只有按住 Shift 才高亮
  if (!e.shiftKey) {
    if (pickHighlightEl.value) {
      pickHighlightEl.value.style.display = "none";
    }
    return;
  }
  
  const el = document.elementFromPoint(e.clientX, e.clientY);
  
  if (el && el !== document.body && el !== document.documentElement && !el.closest("#nut-rpa-editor-root")) {
    pickHoverEl.value = el;
    const rect = el.getBoundingClientRect();
    const color = pickingMode.value === "anchor" ? "#f97316" : "#22c55e";
    
    if (!pickHighlightEl.value) {
      pickHighlightEl.value = document.createElement("div");
      pickHighlightEl.value.style.cssText = `
        position: fixed;
        pointer-events: none;
        z-index: 2147483646;
        border: 3px solid ${color};
        background: ${color}33;
        border-radius: 4px;
      `;
      document.body.appendChild(pickHighlightEl.value);
    }
    
    pickHighlightEl.value.style.display = "";
    pickHighlightEl.value.style.borderColor = color;
    pickHighlightEl.value.style.background = color + "33";
    pickHighlightEl.value.style.top = rect.top + "px";
    pickHighlightEl.value.style.left = rect.left + "px";
    pickHighlightEl.value.style.width = rect.width + "px";
    pickHighlightEl.value.style.height = rect.height + "px";
  }
}

function onPickClick(e: MouseEvent) {
  if (pickingMode.value === "none") return;
  
  // 只有按住 Shift 才选择
  if (!e.shiftKey) return;
  
  e.preventDefault();
  e.stopPropagation();
  
  const el = pickHoverEl.value;
  if (!el) return;
  
  if (pickingMode.value === "target") {
    // 重新选择目标元素
    targetElement.value = el;
    chain.value = buildElementChain(el);
    chain.value.forEach(initAttrMatchConfig);
    selectedNodeIndex.value = chain.value.length - 1;
    updateLiveMatch();
  } else if (pickingMode.value === "anchor") {
    // 选择锚点元素
    anchorElement.value = el;
    const text = el.textContent?.trim() || "";
    if (text) {
      anchor.value.text = text.slice(0, 50);
      anchor.value.enabled = true;
      
      // 自动推断与目标元素的关系
      if (targetElement.value) {
        const relationship = inferRelationship(el, targetElement.value);
        anchor.value.relationship = relationship.type;
        anchor.value.direction = relationship.direction;
        anchor.value.offset = relationship.offset;
      }
    }
  }
  
  stopPicking();
}

function onPickKeyDown(e: KeyboardEvent) {
  if (e.key === "Escape") {
    e.preventDefault();
    stopPicking();
  }
}

// 推断锚点元素与目标元素的关系
function inferRelationship(anchorEl: Element, targetEl: Element): { type: AnchorConfig["relationship"]; direction?: "before" | "after"; offset?: number } {
  // 检查目标是否是锚点的直接子元素
  if (anchorEl.contains(targetEl) && anchorEl !== targetEl) {
    return { type: "child" };
  }
  
  // 检查锚点是否是目标的子元素（目标包含锚点）
  if (targetEl.contains(anchorEl) && anchorEl !== targetEl) {
    return { type: "parent" };
  }
  
  // 检查是否是直接兄弟元素
  if (anchorEl.parentElement === targetEl.parentElement) {
    const siblings = Array.from(anchorEl.parentElement?.children || []);
    const anchorIdx = siblings.indexOf(anchorEl);
    const targetIdx = siblings.indexOf(targetEl);
    
    if (anchorIdx >= 0 && targetIdx >= 0) {
      const offset = Math.abs(targetIdx - anchorIdx);
      return {
        type: "sibling",
        direction: targetIdx > anchorIdx ? "after" : "before",
        offset
      };
    }
  }
  
  // 找共同祖先，说明是"同容器内"的关系
  // 这种情况下用 "descendant"（后代）关系
  return { type: "descendant" };
}

// ==================== 实时定位功能 ====================
let matchedElements: Element[] = [];

function clearLiveHighlights() {
  liveHighlightEls.value.forEach(el => el.remove());
  liveHighlightEls.value = [];
  matchedElements = [];
}

function updateLiveMatch() {
  clearLiveHighlights();
  
  try {
    // 生成目标元素的简单 CSS 选择器（不含索引，索引单独处理）
    const targetCss = generateTargetOnlyCssWithoutIndex();
    const indexConfig = getTargetIndexConfig();
    let elements: Element[] = [];
    let anchorEl: Element | null = null;
    
    // 如果启用了锚点，用锚点来限定搜索范围
    if (anchor.value.enabled && anchor.value.text) {
      anchorEl = findAnchorElement(anchor.value);
      if (anchorEl) {
        // 找到锚点和目标的共同容器
        const container = findCommonContainer(anchorEl, targetElement.value);
        if (container && targetCss) {
          // 在共同容器内用 CSS 选择器查找目标
          try {
            const found = container.querySelectorAll(targetCss);
            elements = Array.from(found);
          } catch (e) {
            // 选择器无效
          }
        }
        
        // 如果还是没找到，尝试直接在容器内按关系找
        if (elements.length === 0 && container) {
          const found = findTargetByRelationship(anchorEl, container);
          if (found) elements = [found];
        }
      }
    }
    
    // 如果没有锚点或锚点没找到，用普通 CSS 查询
    if (elements.length === 0 && targetCss && !targetCss.includes("锚点") && !targetCss.includes(":contains")) {
      try {
        elements = Array.from(document.querySelectorAll(targetCss));
      } catch (e) {
        // CSS 选择器无效
      }
    }
    
    // 如果启用了索引，只保留指定索引的元素（0-based）
    if (indexConfig?.enabled && indexConfig.value >= 0 && elements.length > 0) {
      const idx = indexConfig.value;
      if (idx >= 0 && idx < elements.length) {
        elements = [elements[idx]];
      } else {
        elements = []; // 索引超出范围
      }
    }
    
    liveMatchCount.value = elements.length;
    matchedElements = elements;
    
    // 如果有锚点，先高亮锚点
    if (anchorEl) {
      showAnchorHighlight(anchorEl);
    }
    
    // 高亮所有匹配的目标元素
    elements.forEach((el, i) => {
      showLiveHighlight(el, i, !!anchorEl);
    });
  } catch (e) {
    liveMatchCount.value = 0;
  }
}

// 生成只针对目标元素的 CSS（不包含索引，用于查询）
function generateTargetOnlyCssWithoutIndex(): string {
  const targetNode = chain.value[chain.value.length - 1];
  if (!targetNode || targetNode.enabled === false) return "";
  
  let css = "";
  
  // 标签名
  if (targetNode.useTag !== false && targetNode.tagName) {
    css = targetNode.tagName;
  }
  
  // ID
  if (targetNode.useId !== false && targetNode.id) {
    css += `#${targetNode.id}`;
  }
  
  // Class（只用第一个有意义的 class）
  if (targetNode.useClass !== false && targetNode.className) {
    const classes = targetNode.className.split(/\s+/).filter(c => c && !/[0-9a-f]{8,}/i.test(c));
    if (classes.length > 0) {
      css += `.${classes[0]}`;
    }
  }
  
  return css || "*";
}

// 生成完整的目标 CSS（包含索引，用于保存）
function generateTargetOnlyCss(): string {
  let css = generateTargetOnlyCssWithoutIndex();
  const indexConfig = getTargetIndexConfig();
  
  // 如果启用了索引，添加索引信息到 CSS（注释形式，用于外部解析，0-based）
  if (indexConfig?.enabled && indexConfig.value >= 0) {
    // 保存时在 CSS 后面加上索引标记，外部解析时使用
    css += `/*[index:${indexConfig.value}]*/`;
  }
  
  return css;
}

// 获取目标节点的索引设置（用于过滤）
function getTargetIndexConfig(): { enabled: boolean; value: number } | null {
  const targetNode = chain.value[chain.value.length - 1];
  if (!targetNode) return null;
  if (targetNode.indexMatch?.enabled && targetNode.indexMatch?.value) {
    return { enabled: true, value: targetNode.indexMatch.value };
  }
  return null;
}

function findAnchorElement(config: AnchorConfig): Element | null {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let textNode: Text | null;
  
  while ((textNode = walker.nextNode() as Text | null)) {
    const text = textNode.textContent?.trim() || "";
    let match = false;
    
    switch (config.textMatch) {
      case "exact": match = text === config.text; break;
      case "contains": match = text.includes(config.text); break;
      case "startsWith": match = text.startsWith(config.text); break;
      case "endsWith": match = text.endsWith(config.text); break;
      default: match = text.includes(config.text);
    }
    
    if (match) {
      return textNode.parentElement;
    }
  }
  return null;
}

// 找锚点和目标的共同容器
function findCommonContainer(anchorEl: Element, targetEl: Element | null): Element | null {
  if (!targetEl) return null;
  
  // 获取锚点的所有祖先
  const anchorAncestors = new Set<Element>();
  let current: Element | null = anchorEl;
  while (current) {
    anchorAncestors.add(current);
    current = current.parentElement;
  }
  
  // 从目标向上遍历，找第一个也是锚点祖先的元素
  current = targetEl;
  while (current) {
    if (anchorAncestors.has(current)) {
      return current;
    }
    current = current.parentElement;
  }
  
  return document.body;
}

// 根据关系在容器内找目标
function findTargetByRelationship(anchorEl: Element, container: Element): Element | null {
  const relationship = anchor.value.relationship;
  
  switch (relationship) {
    case "child":
      // 目标是锚点的子元素
      return anchorEl.children[0] || null;
      
    case "parent":
      // 锚点是目标的子元素，目标是锚点的父元素
      return anchorEl.parentElement;
      
    case "sibling":
      // 兄弟元素
      if (anchor.value.direction === "after") {
        let sibling = anchorEl.nextElementSibling;
        for (let i = 1; i < (anchor.value.offset || 1) && sibling; i++) {
          sibling = sibling.nextElementSibling;
        }
        return sibling;
      } else {
        let sibling = anchorEl.previousElementSibling;
        for (let i = 1; i < (anchor.value.offset || 1) && sibling; i++) {
          sibling = sibling.previousElementSibling;
        }
        return sibling;
      }
      
    case "descendant":
    case "container":
    default:
      // 同容器内，用目标选择器在容器内查找
      const targetCss = generateTargetOnlyCss();
      if (targetCss) {
        try {
          return container.querySelector(targetCss);
        } catch (e) {
          // 选择器无效
        }
      }
      return null;
  }
}

// 高亮锚点元素
function showAnchorHighlight(el: Element) {
  const rect = el.getBoundingClientRect();
  const highlight = document.createElement("div");
  highlight.className = "nut-rpa-live-anchor-highlight";
  highlight.style.cssText = `
    position: fixed;
    top: ${rect.top - 2}px;
    left: ${rect.left - 2}px;
    width: ${rect.width + 4}px;
    height: ${rect.height + 4}px;
    pointer-events: none;
    z-index: 2147483643;
    border: 2px solid #f59e0b;
    background: rgba(245, 158, 11, 0.12);
    border-radius: 4px;
    box-shadow: 0 0 8px rgba(245, 158, 11, 0.4);
  `;
  
  // 添加锚点标签（放在左侧）
  const label = document.createElement("div");
  label.style.cssText = `
    position: absolute;
    top: 50%;
    right: calc(100% + 6px);
    transform: translateY(-50%);
    background: #f59e0b;
    color: white;
    padding: 2px 8px;
    border-radius: 8px;
    font-size: 11px;
    font-weight: 500;
    font-family: system-ui, sans-serif;
    white-space: nowrap;
  `;
  label.textContent = "🔗 锚点";
  highlight.appendChild(label);
  
  document.body.appendChild(highlight);
  liveHighlightEls.value.push(highlight);
}

// 高亮目标元素
function showLiveHighlight(el: Element, index: number, hasAnchor: boolean = false) {
  const rect = el.getBoundingClientRect();
  const highlight = document.createElement("div");
  highlight.className = "nut-rpa-live-highlight";
  highlight.dataset.index = String(index);
  highlight.style.cssText = `
    position: fixed;
    top: ${rect.top - 2}px;
    left: ${rect.left - 2}px;
    width: ${rect.width + 4}px;
    height: ${rect.height + 4}px;
    pointer-events: none;
    z-index: 2147483644;
    border: 2px solid #22c55e;
    background: rgba(34, 197, 94, 0.12);
    border-radius: 4px;
    box-shadow: 0 0 8px rgba(34, 197, 94, 0.4);
  `;
  
  // 添加标签（放在左侧）
  const label = document.createElement("div");
  label.style.cssText = `
    position: absolute;
    top: 50%;
    right: calc(100% + 6px);
    transform: translateY(-50%);
    background: #22c55e;
    color: white;
    padding: 2px 8px;
    border-radius: 8px;
    font-size: 11px;
    font-weight: 500;
    font-family: system-ui, sans-serif;
    white-space: nowrap;
  `;
  
  if (liveMatchCount.value > 1) {
    label.textContent = hasAnchor ? `🎯 目标 #${index + 1}` : `#${index + 1}`;
  } else if (hasAnchor) {
    label.textContent = "🎯 目标";
  } else {
    label.textContent = "✓ 已定位";
  }
  highlight.appendChild(label);
  
  document.body.appendChild(highlight);
  liveHighlightEls.value.push(highlight);
}

function updateLiveHighlightPositions() {
  // 重新创建高亮以确保位置正确（包括锚点）
  updateLiveMatch();
}

// 监听变化，实时更新
watch([chain, anchor], () => {
  updateLiveMatch();
}, { deep: true });

// 初始化时的属性匹配配置
function initAttrMatchConfig(node: SelectorNode) {
  // 确保基础属性存在
  if (!node.attributes) node.attributes = {};
  if (!node.useAttrs) node.useAttrs = {};
  
  // ID 匹配配置
  if (node.id && !node.idMatch) {
    node.idMatch = { enabled: !!node.useId, value: node.id, matchType: "equals" };
  }
  
  // Class 匹配配置
  if (node.className && !node.classMatch) {
    node.classMatch = { enabled: !!node.useClass, value: node.className, matchType: "contains" };
  }
  
  // 文本匹配配置
  if (node.textContent && !node.textMatch) {
    node.textMatch = { enabled: !!node.useText, value: node.textContent, matchType: "contains" };
  }
  
  // 索引匹配配置（总是需要，0-based）
  if (!node.indexMatch) {
    node.indexMatch = { enabled: !!node.useIndex, value: node.index ?? 0 };
  }
  
  // 其他属性匹配配置
  if (!node.attrsMatch) {
    node.attrsMatch = {};
  }
  if (node.attributes) {
    for (const [key, val] of Object.entries(node.attributes)) {
      if (!node.attrsMatch[key]) {
        node.attrsMatch[key] = { enabled: !!node.useAttrs?.[key], value: val, matchType: "equals" };
      }
    }
  }
}

const editorStyle = computed(() => {
  if (hasCustomPosition.value) {
    return {
      position: "fixed" as const,
      left: `${editorPosition.value.x}px`,
      top: `${editorPosition.value.y}px`,
      transform: "none",
    };
  }
  return {};
});

// ==================== 构建元素链 ====================
function buildElementChain(element: Element): SelectorNode[] {
  const result: SelectorNode[] = [];
  let current: Element | null = element;
  
  while (current && current !== document.documentElement) {
    const node = createSelectorNode(current);
    result.unshift(node);
    current = current.parentElement;
  }
  
  // 限制链长度，只保留最后 8 个节点
  if (result.length > 8) {
    result.splice(0, result.length - 8);
  }
  
  return result;
}

function createSelectorNode(el: Element): SelectorNode {
  // 计算在同类兄弟中的索引（0-based）
  let index = 0;
  let sibling = el.previousElementSibling;
  while (sibling) {
    if (sibling.tagName === el.tagName) index++;
    sibling = sibling.previousElementSibling;
  }
  
  // 收集所有属性（排除 style 和一些内部属性）
  const attributes: Record<string, string> = {};
  for (const attr of el.attributes) {
    if (!["style", "class", "id"].includes(attr.name)) {
      attributes[attr.name] = attr.value;
    }
  }
  
  // 获取文本内容
  let textContent = "";
  for (const child of el.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      textContent += child.textContent?.trim() || "";
    }
  }
  textContent = textContent.slice(0, 50);
  
  return {
    tagName: el.tagName.toLowerCase(),
    index,
    id: el.id || undefined,
    className: el.className || undefined,
    attributes,
    textContent: textContent || undefined,
    locatorType: "auto",
    enabled: true,
    // 新增：各属性的启用状态（默认全选）
    useTag: true,
    useId: !!el.id,
    useClass: !!el.className,
    useIndex: false,
    useText: false,
    useAttrs: {} as Record<string, boolean>,
  };
}

function suggestElementName(el: Element, chain: SelectorNode[]): string {
  const target = chain[chain.length - 1];
  if (target?.textContent) {
    return target.textContent.slice(0, 20);
  }
  if (el.id) {
    return el.id;
  }
  return `${el.tagName.toLowerCase()}_${Date.now() % 10000}`;
}

// ==================== 生成选择器 ====================
function generateCssSelector(nodes: SelectorNode[], anchorConfig: AnchorConfig): string {
  if (anchorConfig.enabled && anchorConfig.text) {
    return `[锚点: "${anchorConfig.text}" ${anchorConfig.relationship}]`;
  }
  
  const parts: string[] = [];
  for (const node of nodes) {
    if (!node.enabled) continue;
    
    let part = "";
    const conditions: string[] = [];
    
    // 标签名
    if (node.useTag !== false) {
      part = node.tagName;
    }
    
    // ID
    if (node.useId && node.id) {
      part += `#${node.id}`;
    }
    
    // Class
    if (node.useClass && node.className) {
      const classes = node.className.split(/\s+/).filter(c => c && !/[0-9a-f]{6,}/i.test(c));
      if (classes.length > 0) {
        part += `.${classes.join(".")}`;
      }
    }
    
    // 属性
    if (node.useAttrs) {
      for (const [key, enabled] of Object.entries(node.useAttrs)) {
        if (enabled && node.attributes[key]) {
          conditions.push(`[${key}="${node.attributes[key]}"]`);
        }
      }
    }
    
    // 索引
    if (node.useIndex) {
      conditions.push(`:nth-of-type(${node.index})`);
    }
    
    // 文本（CSS 不原生支持，标记一下）
    if (node.useText && node.textContent) {
      conditions.push(`:contains("${node.textContent.slice(0, 20)}")`);
    }
    
    if (!part && conditions.length === 0) {
      part = "*"; // 至少要有个选择器
    }
    
    parts.push(part + conditions.join(""));
  }
  
  return parts.join(" > ");
}

function generateXpathSelector(nodes: SelectorNode[], anchorConfig: AnchorConfig): string {
  if (anchorConfig.enabled && anchorConfig.text) {
    const textCondition = anchorConfig.textMatch === "exact" 
      ? `text()="${anchorConfig.text}"` 
      : `contains(text(), "${anchorConfig.text}")`;
    return `//*[${textCondition}]/following-sibling::*[1]`;
  }
  
  const parts: string[] = [];
  for (const node of nodes) {
    if (!node.enabled) continue;
    
    const conditions: string[] = [];
    let tagPart = node.useTag !== false ? node.tagName : "*";
    
    // ID
    if (node.useId && node.id) {
      conditions.push(`@id="${node.id}"`);
    }
    
    // Class
    if (node.useClass && node.className) {
      const firstClass = node.className.split(/\s+/).filter(c => c && !/[0-9a-f]{6,}/i.test(c))[0];
      if (firstClass) {
        conditions.push(`contains(@class, "${firstClass}")`);
      }
    }
    
    // 属性
    if (node.useAttrs) {
      for (const [key, enabled] of Object.entries(node.useAttrs)) {
        if (enabled && node.attributes[key]) {
          conditions.push(`@${key}="${node.attributes[key]}"`);
        }
      }
    }
    
    // 文本
    if (node.useText && node.textContent) {
      conditions.push(`contains(text(), "${node.textContent.slice(0, 20)}")`);
    }
    
    // 索引
    if (node.useIndex) {
      tagPart = `${tagPart}[${node.index}]`;
    } else if (conditions.length > 0) {
      tagPart = `${tagPart}[${conditions.join(" and ")}]`;
    }
    
    parts.push(tagPart);
  }
  
  return "//" + parts.join("/");
}

// ==================== 测试选择器 ====================
async function testSelector() {
  // 隐藏编辑器UI
  isTesting.value = true;
  
  await new Promise(r => setTimeout(r, 100));
  
  try {
    const css = generatedCss.value;
    const xpath = generatedXpath.value;
    
    let count = 0;
    let foundElements: Element[] = [];
    let anchorEl: Element | null = null;
    
    if (anchor.value.enabled && anchor.value.text) {
      // 先找到锚点元素
      anchorEl = findAnchorElementOnly(anchor.value);
      // 再找到目标元素
      const el = queryByAnchor(anchor.value);
      if (el) {
        foundElements = [el];
        count = 1;
      }
    } else if (css && !css.includes(":contains")) {
      const elements = document.querySelectorAll(css);
      count = elements.length;
      foundElements = Array.from(elements);
    } else if (xpath) {
      const result = document.evaluate(xpath, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
      count = result.snapshotLength;
      for (let i = 0; i < count; i++) {
        const el = result.snapshotItem(i) as Element;
        if (el) foundElements.push(el);
      }
    }
    
    // 高亮所有找到的元素（闪烁效果），如果有锚点也一起高亮
    if (foundElements.length > 0) {
      await highlightElementsWithBlink(foundElements, anchorEl);
    }
    
    // 设置结果
    if (count === 0) {
      testResult.value = { success: false, count: 0, message: "未找到匹配元素" };
    } else if (count === 1) {
      testResult.value = { success: true, count: 1, message: "✓ 找到唯一元素" };
    } else {
      testResult.value = { success: false, count, message: `找到 ${count} 个元素，选择器不够精确` };
    }
  } catch (e: any) {
    testResult.value = { success: false, count: 0, message: `错误: ${e.message}` };
  }
  
  // 恢复显示
  isTesting.value = false;
}

// 只找锚点元素（不找目标）
function findAnchorElementOnly(config: AnchorConfig): Element | null {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let textNode: Text | null;
  
  while ((textNode = walker.nextNode() as Text | null)) {
    const text = textNode.textContent?.trim() || "";
    let match = false;
    
    switch (config.textMatch) {
      case "exact": match = text === config.text; break;
      case "contains": match = text.includes(config.text); break;
      case "startsWith": match = text.startsWith(config.text); break;
      case "endsWith": match = text.endsWith(config.text); break;
    }
    
    if (match) {
      return textNode.parentElement;
    }
  }
  return null;
}

// 锚点查询
function queryByAnchor(config: AnchorConfig): Element | null {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let textNode: Text | null;
  let anchorElement: Element | null = null;
  
  while ((textNode = walker.nextNode() as Text | null)) {
    const text = textNode.textContent?.trim() || "";
    let match = false;
    
    switch (config.textMatch) {
      case "exact": match = text === config.text; break;
      case "contains": match = text.includes(config.text); break;
      case "startsWith": match = text.startsWith(config.text); break;
      case "endsWith": match = text.endsWith(config.text); break;
    }
    
    if (match) {
      anchorElement = textNode.parentElement;
      break;
    }
  }
  
  if (!anchorElement) return null;
  
  switch (config.relationship) {
    case "sibling":
      if (config.direction === "after") {
        let sibling = anchorElement.nextElementSibling;
        for (let i = 1; i < (config.offset || 1) && sibling; i++) {
          sibling = sibling.nextElementSibling;
        }
        return sibling;
      } else {
        let sibling = anchorElement.previousElementSibling;
        for (let i = 1; i < (config.offset || 1) && sibling; i++) {
          sibling = sibling.previousElementSibling;
        }
        return sibling;
      }
    case "parent":
      return anchorElement.parentElement;
    case "child":
      return anchorElement.children[0] || null;
    default:
      return null;
  }
}

// 高亮元素并闪烁（支持同时高亮锚点和目标元素）
async function highlightElementsWithBlink(elements: Element[], anchorEl?: Element | null) {
  const overlays: HTMLElement[] = [];
  
  // 如果有锚点，先创建锚点高亮
  if (anchorEl) {
    const anchorRect = anchorEl.getBoundingClientRect();
    const anchorOverlay = document.createElement("div");
    anchorOverlay.className = "nut-rpa-anchor-highlight";
    anchorOverlay.style.cssText = `
      position: fixed;
      top: ${anchorRect.top - 2}px;
      left: ${anchorRect.left - 2}px;
      width: ${anchorRect.width + 4}px;
      height: ${anchorRect.height + 4}px;
      border: 2px solid #f59e0b;
      background: rgba(245, 158, 11, 0.12);
      pointer-events: none;
      z-index: 2147483646;
      border-radius: 4px;
      box-shadow: 0 0 8px rgba(245, 158, 11, 0.4);
    `;
    
    // 添加锚点标签（放在左侧）
    const anchorLabel = document.createElement("div");
    anchorLabel.style.cssText = `
      position: absolute;
      top: 50%;
      right: calc(100% + 6px);
      transform: translateY(-50%);
      background: #f59e0b;
      color: white;
      padding: 2px 8px;
      border-radius: 8px;
      font-size: 11px;
      font-weight: 500;
      font-family: system-ui, sans-serif;
      white-space: nowrap;
    `;
    anchorLabel.textContent = "🔗 锚点";
    anchorOverlay.appendChild(anchorLabel);
    
    document.body.appendChild(anchorOverlay);
    overlays.push(anchorOverlay);
  }
  
  // 创建目标元素高亮覆盖层
  for (const el of elements) {
    const rect = el.getBoundingClientRect();
    const overlay = document.createElement("div");
    overlay.className = "nut-rpa-test-highlight";
    overlay.style.cssText = `
      position: fixed;
      top: ${rect.top - 2}px;
      left: ${rect.left - 2}px;
      width: ${rect.width + 4}px;
      height: ${rect.height + 4}px;
      border: 2px solid #22c55e;
      background: rgba(34, 197, 94, 0.12);
      pointer-events: none;
      z-index: 2147483647;
      border-radius: 4px;
      box-shadow: 0 0 8px rgba(34, 197, 94, 0.4);
    `;
    
    // 添加目标标签（放在左侧）
    const targetLabel = document.createElement("div");
    targetLabel.style.cssText = `
      position: absolute;
      top: 50%;
      right: calc(100% + 6px);
      transform: translateY(-50%);
      background: #22c55e;
      color: white;
      padding: 2px 8px;
      border-radius: 8px;
      font-size: 11px;
      font-weight: 500;
      font-family: system-ui, sans-serif;
      white-space: nowrap;
    `;
    targetLabel.textContent = anchorEl ? "🎯 目标" : "✓ 已定位";
    overlay.appendChild(targetLabel);
    
    document.body.appendChild(overlay);
    overlays.push(overlay);
  }
  
  // 闪烁动画
  for (let i = 0; i < 3; i++) {
    await new Promise(r => setTimeout(r, 250));
    overlays.forEach(o => o.style.opacity = "0.4");
    await new Promise(r => setTimeout(r, 250));
    overlays.forEach(o => o.style.opacity = "1");
  }
  
  // 保持显示一会儿再移除
  await new Promise(r => setTimeout(r, 800));
  
  // 移除高亮
  overlays.forEach(o => o.remove());
}

// 切换节点属性的选中状态
function toggleNodeAttr(node: SelectorNode, attr: string, value?: string) {
  if (attr === "tag") {
    node.useTag = !node.useTag;
  } else if (attr === "id") {
    node.useId = !node.useId;
  } else if (attr === "class") {
    node.useClass = !node.useClass;
  } else if (attr === "index") {
    node.useIndex = !node.useIndex;
  } else if (attr === "text") {
    node.useText = !node.useText;
  } else if (value !== undefined) {
    // 其他属性
    if (!node.useAttrs) node.useAttrs = {};
    node.useAttrs[attr] = !node.useAttrs[attr];
  }
}

function toggleNodeEnabled(index: number) {
  if (chain.value[index]) {
    chain.value[index].enabled = !chain.value[index].enabled;
  }
}

// 同步属性的 enabled 状态
function syncAttrEnabled(key: string, enabled: boolean) {
  if (selectedNode.value?.useAttrs) {
    selectedNode.value.useAttrs[key] = enabled;
  }
}

// 保存
function save() {
  if (!elementName.value.trim()) {
    alert("请输入元素名称");
    return;
  }
  
  // 生成简化的目标选择器（用于外部快速定位）
  const targetCss = generateTargetOnlyCss();
  
  // 深拷贝 chain，确保所有属性都被保存
  const chainCopy = chain.value.map(node => ({
    tagName: node.tagName || "",
    id: node.id || "",
    className: node.className || "",
    index: node.index ?? 0,
    enabled: node.enabled !== false,
    useTag: node.useTag !== false,
    useId: node.useId !== false,
    useClass: node.useClass !== false,
    useAttrs: Array.isArray(node.useAttrs) ? [...node.useAttrs] : [],
    attrs: node.attrs && typeof node.attrs === "object" ? { ...node.attrs } : {},
    idMatch: node.idMatch ? { ...node.idMatch } : undefined,
    classMatch: node.classMatch ? { ...node.classMatch } : undefined,
    textMatch: node.textMatch ? { ...node.textMatch } : undefined,
    indexMatch: node.indexMatch ? { ...node.indexMatch } : undefined,
    attrsMatch: node.attrsMatch && typeof node.attrsMatch === "object" ? { ...node.attrsMatch } : undefined,
  }));
  
  const selector: EnhancedSelector = {
    css: generatedCss.value || undefined,
    targetCss: targetCss || undefined,  // 简化的目标选择器
    xpath: generatedXpath.value || undefined,
    preferred: anchor.value.enabled ? "anchor" : "css",
    chain: chainCopy,
    anchor: anchor.value.enabled ? { ...anchor.value } : undefined,
    pageUrl: location.href,
    capturedAt: Date.now(),
  };
  
  
  // 获取 tagName：优先使用 chain 最后一个节点的 tagName，其次使用已有元素的 tagName
  const targetNode = chain.value[chain.value.length - 1];
  const tagName = targetNode?.tagName || 
                  props.existingPageElement?.tagName || 
                  props.element.tagName.toLowerCase();
  
  const pageElement: PageElement = {
    id: props.existingPageElement?.id || genId(),
    name: elementName.value.trim(),
    selector,
    tagName,
    createdAt: props.existingPageElement?.createdAt || Date.now(),
    updatedAt: Date.now(),
  };
  
  props.onSave(pageElement);
}
</script>

<template>
  <div 
    v-show="!isTesting"
    ref="editorRef"
    class="nut-element-editor" 
    :style="editorStyle"
    @keydown.stop
    @keyup.stop
    @keypress.stop
  >
    <div class="ee-header" @mousedown="onHeaderMouseDown" :style="{ cursor: isDragging ? 'grabbing' : 'grab' }">
      <h3>元素编辑器</h3>
      <div class="ee-header-right">
        <span :class="['ee-live-count', { success: liveMatchCount === 1, warning: liveMatchCount > 1, error: liveMatchCount === 0 }]">
          {{ liveMatchCount === 0 ? '未匹配' : `已定位 ${liveMatchCount} 个` }}
        </span>
        <button class="ee-close-btn" @click="onCancel">✕</button>
      </div>
    </div>
    
    <div class="ee-body">
      <!-- 元素名称和重新选择 -->
      <div class="ee-name-section">
        <div class="ee-name-row">
          <label>元素名称 <span class="ee-required">*</span></label>
          <input v-model="elementName" placeholder="给元素起个名字" @keydown.stop @keyup.stop />
        </div>
        <button @click="startPicking('target')" class="ee-repick-btn">
          重新选择
        </button>
      </div>
      
      <div class="ee-main-content">
        <!-- 左侧：结构树 -->
        <div class="ee-tree-section">
          <div class="ee-section-title">📁 结构树（点击选择节点）</div>
          <div class="ee-tree-list">
            <div 
              v-for="(node, idx) in chain" 
              :key="idx"
              class="ee-tree-node"
              :class="{ selected: selectedNodeIndex === idx, disabled: !node.enabled, target: idx === chain.length - 1 }"
              :style="{ paddingLeft: (idx * 12 + 8) + 'px' }"
              @click="selectedNodeIndex = idx"
            >
              <span class="ee-node-toggle" @click.stop="toggleNodeEnabled(idx)">
                {{ node.enabled ? '☑' : '☐' }}
              </span>
              <span class="ee-node-tag">{{ node.tagName }}</span>
              <span v-if="node.id" class="ee-node-id">#{{ node.id.slice(0, 15) }}</span>
              <span v-else-if="node.className" class="ee-node-class">.{{ node.className.split(' ')[0]?.slice(0, 12) }}</span>
              <span v-if="node.textContent" class="ee-node-text">"{{ node.textContent.slice(0, 10) }}"</span>
              <span v-if="idx === chain.length - 1" class="ee-target-badge">目标</span>
            </div>
          </div>
        </div>
        
        <!-- 右侧：节点配置（属性表格） -->
        <div class="ee-config-section">
          <div class="ee-section-title">节点属性配置</div>
          <template v-if="selectedNode">
            <div class="ee-attr-table">
              <!-- 表头 -->
              <div class="ee-attr-row ee-attr-header">
                <span class="ee-col-check"></span>
                <span class="ee-col-name">属性</span>
                <span class="ee-col-match">匹配方式</span>
                <span class="ee-col-value">值</span>
              </div>
              
              <!-- 标签名 -->
              <div class="ee-attr-row">
                <input type="checkbox" class="ee-col-check" :checked="selectedNode.useTag !== false" @change="toggleNodeAttr(selectedNode!, 'tag')" />
                <span class="ee-col-name">标签</span>
                <span class="ee-col-match">-</span>
                <span class="ee-col-value ee-tag-value">{{ selectedNode.tagName }}</span>
              </div>
              
              <!-- ID -->
              <div v-if="selectedNode.id && selectedNode.idMatch" class="ee-attr-row">
                <input type="checkbox" class="ee-col-check" v-model="selectedNode.idMatch.enabled" @change="selectedNode.useId = selectedNode.idMatch.enabled" />
                <span class="ee-col-name">ID</span>
                <select class="ee-col-match" v-model="selectedNode.idMatch.matchType" :disabled="!selectedNode.idMatch.enabled">
                  <option v-for="opt in matchTypeOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
                </select>
                <input class="ee-col-value" v-model="selectedNode.idMatch.value" :disabled="!selectedNode.idMatch.enabled" @keydown.stop @keyup.stop />
              </div>
              
              <!-- Class -->
              <div v-if="selectedNode.className && selectedNode.classMatch" class="ee-attr-row">
                <input type="checkbox" class="ee-col-check" v-model="selectedNode.classMatch.enabled" @change="selectedNode.useClass = selectedNode.classMatch.enabled" />
                <span class="ee-col-name">Class</span>
                <select class="ee-col-match" v-model="selectedNode.classMatch.matchType" :disabled="!selectedNode.classMatch.enabled">
                  <option v-for="opt in matchTypeOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
                </select>
                <input class="ee-col-value" v-model="selectedNode.classMatch.value" :disabled="!selectedNode.classMatch.enabled" @keydown.stop @keyup.stop />
              </div>
              
              <!-- 索引 -->
              <div v-if="selectedNode.indexMatch" class="ee-attr-row">
                <input type="checkbox" class="ee-col-check" v-model="selectedNode.indexMatch.enabled" @change="selectedNode.useIndex = selectedNode.indexMatch.enabled" />
                <span class="ee-col-name">索引</span>
                <span class="ee-col-match">等于</span>
                <input class="ee-col-value" type="number" min="1" v-model.number="selectedNode.indexMatch.value" :disabled="!selectedNode.indexMatch.enabled" @keydown.stop @keyup.stop />
              </div>
              
              <!-- 文本内容 -->
              <div v-if="selectedNode.textContent && selectedNode.textMatch" class="ee-attr-row">
                <input type="checkbox" class="ee-col-check" v-model="selectedNode.textMatch.enabled" @change="selectedNode.useText = selectedNode.textMatch.enabled" />
                <span class="ee-col-name">文本</span>
                <select class="ee-col-match" v-model="selectedNode.textMatch.matchType" :disabled="!selectedNode.textMatch.enabled">
                  <option v-for="opt in matchTypeOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
                </select>
                <input class="ee-col-value" v-model="selectedNode.textMatch.value" :disabled="!selectedNode.textMatch.enabled" @keydown.stop @keyup.stop />
              </div>
              
              <!-- 其他属性 -->
              <template v-if="selectedNode.attrsMatch && typeof selectedNode.attrsMatch === 'object'">
                <div v-for="(config, key) in selectedNode.attrsMatch" :key="key" class="ee-attr-row">
                  <input type="checkbox" class="ee-col-check" v-model="config.enabled" @change="syncAttrEnabled(key as string, config.enabled)" />
                  <span class="ee-col-name" :title="String(key)">{{ String(key).slice(0, 10) }}</span>
                  <select class="ee-col-match" v-model="config.matchType" :disabled="!config.enabled">
                    <option v-for="opt in matchTypeOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
                  </select>
                  <input class="ee-col-value" v-model="config.value" :disabled="!config.enabled" @keydown.stop @keyup.stop />
                </div>
              </template>
              
              <div v-if="!selectedNode.id && !selectedNode.className && (!selectedNode.attrsMatch || Object.keys(selectedNode.attrsMatch).length === 0) && !selectedNode.textContent" class="ee-no-attrs">
                该节点没有可编辑的属性
              </div>
            </div>
          </template>
          <div v-else class="ee-no-selection">
            点击左侧节点进行配置
          </div>
        </div>
      </div>
      
      <!-- 锚点定位 -->
      <div class="ee-anchor-section">
        <div class="ee-section-title">
          <label>
            <input type="checkbox" v-model="anchor.enabled" @change="!anchor.enabled && (anchorElement = null)" />
            锚点定位（增强定位，用于动态 class 的场景）
          </label>
        </div>
        <div v-if="anchor.enabled" class="ee-anchor-config">
          <!-- 锚点元素选取 -->
          <div class="ee-anchor-pick-row">
            <div class="ee-anchor-info" v-if="anchor.text">
              <span class="ee-anchor-label">锚点文本:</span>
              <span class="ee-anchor-text">"{{ anchor.text.slice(0, 30) }}"</span>
            </div>
            <div class="ee-anchor-info" v-else>
              <span class="ee-anchor-hint">请选取一个锚点元素</span>
            </div>
            <button @click="startPicking('anchor')" class="ee-pick-btn">
              选取锚点
            </button>
          </div>
          
          <!-- 关系配置（自动推断后可手动调整） -->
          <div class="ee-anchor-row" v-if="anchor.text">
            <label>匹配方式</label>
            <select v-model="anchor.textMatch">
              <option value="contains">包含</option>
              <option value="exact">精确匹配</option>
              <option value="startsWith">开头匹配</option>
              <option value="endsWith">结尾匹配</option>
            </select>
          </div>
          <div class="ee-anchor-row" v-if="anchor.text">
            <label>目标位置</label>
            <select v-model="anchor.relationship">
              <option value="descendant">同容器内</option>
              <option value="sibling">兄弟元素</option>
              <option value="child">锚点的子元素</option>
              <option value="parent">锚点的父元素</option>
            </select>
            <select v-model="anchor.direction" v-if="anchor.relationship === 'sibling'">
              <option value="after">之后</option>
              <option value="before">之前</option>
            </select>
            <input 
              v-if="anchor.relationship === 'sibling'" 
              v-model.number="anchor.offset" 
              type="number" 
              min="1" 
              style="width: 50px;" 
              title="偏移量"
              @keydown.stop @keyup.stop
            />
          </div>
          <div v-if="anchor.text && anchor.relationship === 'descendant'" class="ee-anchor-hint-text">
            锚点和目标在同一个容器内，将自动定位到包含锚点的容器中查找目标元素
          </div>
        </div>
      </div>
      
      <!-- 选择器预览（可折叠） -->
      <div class="ee-preview-section" :class="{ collapsed: previewCollapsed }">
        <div class="ee-section-title ee-clickable" @click="previewCollapsed = !previewCollapsed">
          <span>{{ previewCollapsed ? '▶' : '▼' }} 选择器预览</span>
          <span class="ee-preview-hint">(开发者调试用)</span>
        </div>
        <div v-if="!previewCollapsed" class="ee-preview-content">
          <div class="ee-preview-row">
            <span class="ee-label">CSS:</span>
            <code>{{ generatedCss || '(无法生成)' }}</code>
          </div>
          <div class="ee-preview-row">
            <span class="ee-label">XPath:</span>
            <code>{{ generatedXpath || '(无法生成)' }}</code>
          </div>
        </div>
      </div>
    </div>
    
    <div class="ee-footer">
      <button @click="onCancel" class="ee-cancel-btn">取消</button>
      <button @click="save" class="ee-save-btn">保存到元素库</button>
    </div>
  </div>
</template>

<style>
/* 样式已移至 content.css */
</style>
