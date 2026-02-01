# 元素编辑器设计文档

## 一、背景问题

当前元素选择器的问题：
1. **依赖随机 class** - 很多网站的 class 是动态生成的，下次访问可能变化
2. **无法编辑定位逻辑** - 选中后直接使用，无法调整
3. **缺少锚点定位** - 无法基于文本锚点来定位相关元素
4. **元素库流程不完整** - 选中的元素没有自动进入元素库

## 二、解决方案

### 2.1 增强的选择器结构

```typescript
// 选择器节点（DOM 树中的一个节点）
interface SelectorNode {
  tagName: string;              // 标签名
  index: number;                // 在父元素中的索引
  
  // 节点属性
  id?: string;
  className?: string;
  attributes: Record<string, string>;  // 所有属性
  textContent?: string;         // 文本内容（截断）
  
  // 定位配置
  locatorType: "auto" | "id" | "class" | "tag" | "text" | "attribute" | "index" | "xpath";
  locatorKey?: string;          // 当 type 为 attribute 时，指定属性名
  locatorValue?: string;        // 自定义值
  enabled: boolean;             // 是否启用此节点
}

// 增强的选择器
interface EnhancedSelector {
  // 元素链（从文档根到目标元素的路径）
  chain: SelectorNode[];
  
  // 锚点定位（可选，用于相对定位）
  anchor?: {
    enabled: boolean;
    text: string;               // 锚点文本内容
    textMatch: "exact" | "contains" | "startsWith" | "endsWith";
    relationship: "sibling" | "parent" | "ancestor" | "nearby";
    direction?: "before" | "after";
    offset?: number;            // 偏移量（第几个兄弟等）
  };
  
  // 生成的选择器（根据配置自动生成）
  css?: string;
  xpath?: string;
  
  // 元数据
  screenshot?: string;          // 元素截图（base64）
  pageUrl?: string;             // 捕获时的页面 URL
  capturedAt: number;           // 捕获时间
}
```

### 2.2 元素编辑器 UI

#### 布局结构

```
┌────────────────────────────────────────────────────────────────┐
│ 元素编辑器                                               [✕]   │
├────────────────────────────────────────────────────────────────┤
│ 元素名称: [________________________] (必填，将保存到元素库)    │
├─────────────────────────┬──────────────────────────────────────┤
│                         │                                      │
│ 📁 结构树               │ ⚙️ 节点配置                          │
│                         │                                      │
│ body                    │ 标签: span                           │
│ └─ div#root             │ ────────────────────────             │
│    └─ main.container    │ 可用属性:                            │
│       └─ div.stats-box  │  ☑ class: "stats-number"            │
│          └─ div         │  ☐ data-v: "a1b2c3"                 │
│             ├─ span     │  ☐ id: (无)                         │
│             │  "访客数"  │                                      │
│             └─ ●span ◄──│ 定位方式:                            │
│                "4,673"  │  ○ 自动推断                          │
│                         │  ● CSS 选择器                        │
│                         │  ○ XPath                             │
│                         │  ○ 文本匹配                          │
│                         │                                      │
│                         │ [高亮元素] [测试定位]                │
│                         │                                      │
├─────────────────────────┴──────────────────────────────────────┤
│ 🎯 锚点定位（可选，用于动态页面）                              │
│ ☐ 启用锚点   锚点文本: [访客数]   关系: [下一个兄弟元素▼]     │
├────────────────────────────────────────────────────────────────┤
│ 📋 预览                                                        │
│ CSS:   div.stats-box > div > span:nth-child(2)                │
│ XPath: //div[@class="stats-box"]/div/span[2]                  │
├────────────────────────────────────────────────────────────────┤
│                                    [取消]  [保存到元素库]      │
└────────────────────────────────────────────────────────────────┘
```

#### 交互功能

1. **结构树**
   - 显示从 body 到目标元素的 DOM 路径
   - 点击节点可选中并编辑
   - 目标元素用特殊样式标记
   - 显示每个节点的关键信息（标签、id、class、文本）

2. **节点配置**
   - 显示选中节点的所有属性
   - 可勾选要用于定位的属性
   - 选择定位方式
   - 支持自定义选择器

3. **锚点定位**
   - 可选功能，用于处理动态 class
   - 指定锚点文本（如"访客数"）
   - 选择与目标的关系（兄弟、父子等）

4. **预览与测试**
   - 实时显示生成的 CSS 和 XPath
   - 测试按钮可以验证选择器是否有效
   - 高亮按钮可以在页面上高亮元素

### 2.3 改进的元素选择流程

```
旧流程:
拖入操作 → Shift+点击选中 → 直接使用（不进元素库）

新流程:
拖入操作 → Shift+点击选中 → 弹出元素编辑器 → 命名+配置 → 保存到元素库 → 操作关联元素
                                ↓
                          已有元素可直接选择
```

### 2.4 元素库改进

1. **元素必须有名称** - 保存时必填
2. **元素可复用** - 多个操作可以引用同一元素
3. **元素可编辑** - 双击元素库中的元素可重新打开编辑器
4. **元素可测试** - 随时验证元素是否还能定位到

## 三、实现计划

### Phase 1: 基础结构
- [ ] 定义新的 `EnhancedSelector` 和 `SelectorNode` 类型
- [ ] 更新 `PageElement` 接口
- [ ] 创建选择器生成函数

### Phase 2: 元素编辑器组件
- [ ] 创建 `ElementEditor.vue` 组件
- [ ] 实现结构树显示
- [ ] 实现节点属性编辑
- [ ] 实现选择器预览和测试

### Phase 3: 流程改进
- [ ] 修改元素选择流程，选中后弹出编辑器
- [ ] 确保元素保存到元素库
- [ ] 操作配置改为只能从元素库选择

### Phase 4: 锚点定位
- [ ] 实现锚点文本匹配
- [ ] 实现相对位置计算
- [ ] 更新选择器查询逻辑

## 四、技术要点

### 4.1 获取元素的 DOM 路径

```javascript
function getElementChain(element: Element): SelectorNode[] {
  const chain: SelectorNode[] = [];
  let current: Element | null = element;
  
  while (current && current !== document.body) {
    chain.unshift({
      tagName: current.tagName.toLowerCase(),
      id: current.id || undefined,
      className: current.className || undefined,
      attributes: getElementAttributes(current),
      textContent: current.textContent?.slice(0, 50),
      index: getElementIndex(current),
      locatorType: "auto",
      enabled: true,
    });
    current = current.parentElement;
  }
  
  return chain;
}
```

### 4.2 根据配置生成选择器

```javascript
function generateSelector(chain: SelectorNode[], useAnchor?: AnchorConfig): string {
  if (useAnchor?.enabled) {
    // 生成基于锚点的选择器
    return generateAnchorBasedSelector(chain, useAnchor);
  }
  
  // 根据每个节点的配置生成选择器
  return chain
    .filter(node => node.enabled)
    .map(node => nodeToSelector(node))
    .join(" > ");
}
```

### 4.3 锚点定位查询

```javascript
function queryByAnchor(anchor: AnchorConfig): Element | null {
  // 1. 找到锚点元素
  const anchorEl = findElementByText(anchor.text, anchor.textMatch);
  if (!anchorEl) return null;
  
  // 2. 根据关系找到目标
  switch (anchor.relationship) {
    case "sibling":
      return anchor.direction === "after" 
        ? anchorEl.nextElementSibling
        : anchorEl.previousElementSibling;
    case "parent":
      return anchorEl.parentElement;
    // ...
  }
}
```

## 五、参考

- 影刀 RPA 元素编辑器
- Selenium IDE 元素定位
- Playwright 选择器策略
