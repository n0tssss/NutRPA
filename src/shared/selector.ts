import type { SelectorInfo, EnhancedSelector, AnchorConfig } from "./types";

/** 从 DOM 元素生成候选选择器 */
export function generateSelectors(el: Element): SelectorInfo {
  const info: SelectorInfo = {};
  // 1. id
  if (el.id && /^[a-zA-Z][\w-]*$/.test(el.id)) {
    info.css = `#${CSS.escape(el.id)}`;
  }
  // 2. 唯一 class 或 tag+class 组合
  if (!info.css && el.className && typeof el.className === "string") {
    const classes = el.className.trim().split(/\s+/).filter(Boolean);
    if (classes.length) {
      // 正确格式: tag.class1.class2
      const selector = `${el.tagName.toLowerCase()}.${classes.map((c) => CSS.escape(c)).join(".")}`;
      try {
        if (document.querySelectorAll(selector).length === 1) {
          info.css = selector;
        }
      } catch {
        // 选择器无效，跳过
      }
    }
  }
  // 3. 语义属性优先
  const attrs = ["data-testid", "aria-label", "name", "placeholder", "title"];
  for (const attr of attrs) {
    const val = el.getAttribute(attr);
    if (val) {
      const sel = el.tagName.toLowerCase() + `[${attr}="${CSS.escape(val)}"]`;
      if (document.querySelectorAll(sel).length === 1) {
        info.preferred = sel;
        if (!info.css) info.css = sel;
        break;
      }
    }
  }
  // 4. 回退：nth-child 路径
  if (!info.css) {
    info.css = buildCssPath(el);
  }
  // XPath
  info.xpath = buildXPath(el);
  return info;
}

function buildCssPath(el: Element): string {
  const parts: string[] = [];
  let current: Element | null = el;
  while (current && current.nodeType === Node.ELEMENT_NODE) {
    let part = current.tagName.toLowerCase();
    if (current.id) {
      part = `#${CSS.escape(current.id)}`;
      parts.unshift(part);
      break;
    }
    const parent = current.parentElement;
    if (!parent) {
      parts.unshift(part);
      break;
    }
    const siblings = Array.from(parent.children).filter(
      (n) => n.tagName === current!.tagName
    );
    if (siblings.length > 1) {
      const idx = siblings.indexOf(current) + 1;
      part += `:nth-of-type(${idx})`;
    }
    parts.unshift(part);
    current = parent;
  }
  return parts.join(" > ");
}

function buildXPath(el: Element): string {
  const parts: string[] = [];
  let current: Element | null = el;
  while (current && current.nodeType === Node.ELEMENT_NODE) {
    const parent = current.parentElement;
    if (!parent) {
      parts.unshift(current.tagName.toLowerCase());
      break;
    }
    const siblings = Array.from(parent.children).filter(
      (n) => n.tagName === current!.tagName
    );
    const idx = siblings.indexOf(current) + 1;
    parts.unshift(`${current.tagName.toLowerCase()}[${idx}]`);
    current = parent;
  }
  return "//" + parts.join("/");
}

/** 用锚点配置查找元素 */
export function queryByAnchor(doc: Document, anchor: AnchorConfig, targetCss?: string): Element | null {
  if (!anchor.enabled || !anchor.text) {
    return null;
  }
  
  // 找到包含锚点文本的元素
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  let textNode: Text | null;
  let anchorElement: Element | null = null;
  
  const anchorText = anchor.text.trim();
  
  while ((textNode = walker.nextNode() as Text | null)) {
    const text = textNode.textContent?.trim() || "";
    if (!text) continue;
    
    let match = false;
    
    switch (anchor.textMatch) {
      case "exact": match = text === anchorText; break;
      case "startsWith": match = text.startsWith(anchorText); break;
      case "endsWith": match = text.endsWith(anchorText); break;
      case "contains":
      default: 
        match = text.includes(anchorText); 
        break;
    }
    
    if (match) {
      anchorElement = textNode.parentElement;
      break;
    }
  }
  
  if (!anchorElement) {
    return null;
  }
  
  // 根据关系找目标元素
  switch (anchor.relationship) {
    case "sibling":
      if (anchor.direction === "after") {
        let sibling = anchorElement.nextElementSibling;
        for (let i = 1; i < (anchor.offset || 1) && sibling; i++) {
          sibling = sibling.nextElementSibling;
        }
        return sibling;
      } else {
        let sibling = anchorElement.previousElementSibling;
        for (let i = 1; i < (anchor.offset || 1) && sibling; i++) {
          sibling = sibling.previousElementSibling;
        }
        return sibling;
      }
    case "parent":
      return anchorElement.parentElement;
    case "child":
      return anchorElement.children[0] || null;
    case "descendant":
    default:
      // 同容器内：向上找共同容器，然后用 targetCss 查找目标
      if (targetCss) {
        // 向上查找能匹配 targetCss 的容器
        let container: Element | null = anchorElement;
        while (container && container !== doc.body) {
          try {
            const found = container.querySelector(targetCss);
            if (found) return found;
          } catch (e) {
            // 选择器无效
          }
          container = container.parentElement;
        }
        // 在 body 中查找
        try {
          return doc.querySelector(targetCss);
        } catch (e) {
          return null;
        }
      }
      // 没有 targetCss，返回下一个兄弟元素
      return anchorElement.nextElementSibling;
  }
}

/** 用 SelectorInfo 在 doc 内查找元素，按优先级回退 */
export function queryElement(
  doc: Document,
  selector: SelectorInfo | EnhancedSelector
): Element | null {
  // 检查是否是增强选择器（带锚点）
  const enhanced = selector as EnhancedSelector;
  if (enhanced.anchor?.enabled) {
    // 解析 targetCss（去除索引标记）
    let targetCss = enhanced.targetCss || "";
    if (targetCss) {
      targetCss = targetCss.replace(/\/\*\[index:\d+\]\*\/$/, "");
    }
    return queryByAnchor(doc, enhanced.anchor, targetCss);
  }
  
  // 检查 CSS 是否是锚点描述（兼容旧数据）
  if (selector.css?.startsWith("[锚点:")) {
    // 旧格式的锚点，尝试用 xpath 查找
    if (selector.xpath) {
      try {
        const r = doc.evaluate(
          selector.xpath,
          doc,
          null,
          XPathResult.FIRST_ORDERED_NODE_TYPE,
          null
        );
        return r.singleNodeValue as Element | null;
      } catch {
        // ignore
      }
    }
    return null;
  }
  
  if (selector.preferred) {
    try {
      const el = doc.querySelector(selector.preferred);
      if (el) return el;
    } catch {
      // 无效选择器
    }
  }
  if (selector.css) {
    try {
      const el = doc.querySelector(selector.css);
      if (el) return el;
    } catch {
      // 无效选择器
    }
  }
  if (selector.xpath) {
    try {
      const r = doc.evaluate(
        selector.xpath,
        doc,
        null,
        XPathResult.FIRST_ORDERED_NODE_TYPE,
        null
      );
      return r.singleNodeValue as Element | null;
    } catch {
      // ignore
    }
  }
  return null;
}
