// 操作分类
export type StepCategory = "mouse" | "keyboard" | "data" | "page" | "wait" | "logic" | "table" | "advanced";

// 所有操作类型
export type StepKind =
  // 鼠标操作
  | "click"
  | "dblclick"
  | "rightclick"
  | "hover"
  | "drag"
  // 键盘操作
  | "input"
  | "clear_input"
  | "press_key"
  | "hotkey"
  // 数据提取
  | "get_text"
  | "get_attr"
  | "get_value"
  | "get_html"
  // 页面操作
  | "open_page"
  | "refresh"
  | "go_back"
  | "go_forward"
  | "close_tab"
  | "switch_tab"
  | "scroll_page"
  | "scroll_to_element"
  | "alert_handle"
  // 等待控制
  | "wait"
  | "wait_load"
  | "wait_element"
  | "wait_element_gone"
  // 逻辑控制
  | "condition"
  | "condition_else"
  | "condition_end"
  | "loop"
  | "loop_end"
  | "loop_break"
  | "loop_continue"
  | "set_var"
  | "end_flow"
  // 表格操作
  | "table_add_row"
  | "table_read_cell"
  | "table_write_cell"
  | "table_read_row"
  | "table_delete_row"
  | "table_row_count"
  // 高级
  | "run_js"
  | "screenshot"
  | "clipboard_read"
  | "clipboard_write";

// 操作定义
export interface StepDef {
  kind: StepKind;
  label: string;
  category: StepCategory;
  needsElement: boolean;
  icon: string;
  description?: string;
}

// 所有操作定义
export const STEP_DEFS: StepDef[] = [
  // 鼠标操作
  { kind: "click", label: "点击", category: "mouse", needsElement: true, icon: "👆", description: "点击页面元素" },
  { kind: "dblclick", label: "双击", category: "mouse", needsElement: true, icon: "✌️", description: "双击页面元素" },
  { kind: "rightclick", label: "右键", category: "mouse", needsElement: true, icon: "🖱️", description: "右键点击元素" },
  { kind: "hover", label: "悬停", category: "mouse", needsElement: true, icon: "🎯", description: "鼠标悬停在元素上" },
  { kind: "drag", label: "拖拽", category: "mouse", needsElement: true, icon: "✋", description: "拖拽元素到目标位置" },
  // 键盘操作
  { kind: "input", label: "输入文本", category: "keyboard", needsElement: true, icon: "⌨️", description: "在输入框中输入文本" },
  { kind: "clear_input", label: "清空输入", category: "keyboard", needsElement: true, icon: "🧹", description: "清空输入框内容" },
  { kind: "press_key", label: "按键", category: "keyboard", needsElement: false, icon: "⏎", description: "按下指定按键" },
  { kind: "hotkey", label: "快捷键", category: "keyboard", needsElement: false, icon: "⌘", description: "执行快捷键组合" },
  // 数据提取
  { kind: "get_text", label: "获取文本", category: "data", needsElement: true, icon: "📝", description: "获取元素的文本内容" },
  { kind: "get_attr", label: "获取属性", category: "data", needsElement: true, icon: "🏷️", description: "获取元素的属性值" },
  { kind: "get_value", label: "获取输入值", category: "data", needsElement: true, icon: "📋", description: "获取输入框的值" },
  { kind: "get_html", label: "获取HTML", category: "data", needsElement: true, icon: "📄", description: "获取元素的HTML内容" },
  // 页面操作
  { kind: "open_page", label: "打开网页", category: "page", needsElement: false, icon: "🌐", description: "打开指定URL" },
  { kind: "refresh", label: "刷新页面", category: "page", needsElement: false, icon: "🔄", description: "刷新当前页面" },
  { kind: "go_back", label: "后退", category: "page", needsElement: false, icon: "⬅️", description: "浏览器后退" },
  { kind: "go_forward", label: "前进", category: "page", needsElement: false, icon: "➡️", description: "浏览器前进" },
  { kind: "close_tab", label: "关闭标签", category: "page", needsElement: false, icon: "❌", description: "关闭当前标签页" },
  { kind: "switch_tab", label: "切换标签", category: "page", needsElement: false, icon: "🔀", description: "切换到指定标签页" },
  { kind: "scroll_page", label: "滚动页面", category: "page", needsElement: false, icon: "📜", description: "滚动页面指定距离" },
  { kind: "scroll_to_element", label: "滚动到元素", category: "page", needsElement: true, icon: "🔍", description: "滚动到元素可见" },
  { kind: "alert_handle", label: "弹窗处理", category: "page", needsElement: false, icon: "💬", description: "处理alert/confirm弹窗" },
  // 等待控制
  { kind: "wait", label: "等待时间", category: "wait", needsElement: false, icon: "⏱️", description: "等待指定时间" },
  { kind: "wait_load", label: "等待加载", category: "wait", needsElement: false, icon: "⏳", description: "等待页面加载完成" },
  { kind: "wait_element", label: "等待出现", category: "wait", needsElement: true, icon: "👀", description: "等待元素出现" },
  { kind: "wait_element_gone", label: "等待消失", category: "wait", needsElement: true, icon: "👻", description: "等待元素消失" },
  // 逻辑控制
  { kind: "condition", label: "如果", category: "logic", needsElement: false, icon: "❓", description: "条件判断开始" },
  { kind: "condition_else", label: "否则", category: "logic", needsElement: false, icon: "↪️", description: "条件不满足时执行" },
  { kind: "condition_end", label: "结束如果", category: "logic", needsElement: false, icon: "✅", description: "条件判断结束" },
  { kind: "loop", label: "循环", category: "logic", needsElement: false, icon: "🔁", description: "循环开始" },
  { kind: "loop_end", label: "结束循环", category: "logic", needsElement: false, icon: "🔚", description: "循环结束" },
  { kind: "loop_break", label: "跳出循环", category: "logic", needsElement: false, icon: "⏹️", description: "跳出当前循环" },
  { kind: "loop_continue", label: "继续循环", category: "logic", needsElement: false, icon: "⏭️", description: "跳过本次循环" },
  { kind: "set_var", label: "设置变量", category: "logic", needsElement: false, icon: "📦", description: "设置变量值" },
  { kind: "end_flow", label: "结束流程", category: "logic", needsElement: false, icon: "🛑", description: "立即结束流程" },
  // 表格操作
  { kind: "table_add_row", label: "添加行", category: "table", needsElement: false, icon: "➕", description: "向表格添加一行数据" },
  { kind: "table_read_cell", label: "读取单元格", category: "table", needsElement: false, icon: "📖", description: "读取表格指定单元格" },
  { kind: "table_write_cell", label: "写入单元格", category: "table", needsElement: false, icon: "✏️", description: "写入表格指定单元格" },
  { kind: "table_read_row", label: "读取行", category: "table", needsElement: false, icon: "📑", description: "读取表格指定行" },
  { kind: "table_delete_row", label: "删除行", category: "table", needsElement: false, icon: "🗑️", description: "删除表格指定行" },
  { kind: "table_row_count", label: "行数", category: "table", needsElement: false, icon: "🔢", description: "获取表格行数" },
  // 高级
  { kind: "run_js", label: "执行JS", category: "advanced", needsElement: false, icon: "💻", description: "执行JavaScript代码" },
  { kind: "screenshot", label: "截图", category: "advanced", needsElement: false, icon: "📸", description: "截取当前页面" },
  { kind: "clipboard_read", label: "读剪贴板", category: "advanced", needsElement: false, icon: "📥", description: "读取剪贴板内容" },
  { kind: "clipboard_write", label: "写剪贴板", category: "advanced", needsElement: false, icon: "📤", description: "写入剪贴板" },
];

// 分类名称
export const CATEGORY_LABELS: Record<StepCategory, string> = {
  mouse: "鼠标操作",
  keyboard: "键盘操作",
  data: "数据提取",
  page: "页面操作",
  wait: "等待控制",
  logic: "逻辑控制",
  table: "表格操作",
  advanced: "高级",
};

// 元素定位信息（基础）
export interface SelectorInfo {
  css?: string;
  xpath?: string;
  preferred?: string;
}

// 选择器节点（DOM 树中的一个节点）
// 属性匹配方式
export type MatchType = "equals" | "contains" | "startsWith" | "endsWith" | "notEquals" | "notContains" | "regex";

// 属性匹配配置
export interface AttrMatchConfig {
  enabled: boolean;
  value: string;
  matchType: MatchType;
}

export interface SelectorNode {
  tagName: string;
  index: number;                // 在同类兄弟中的索引（可编辑）
  
  // 节点属性
  id?: string;
  className?: string;
  attributes: Record<string, string>;
  textContent?: string;         // 文本内容（截断到50字符）
  
  // 定位配置（旧版兼容）
  locatorType: "auto" | "id" | "class" | "tag" | "text" | "attribute" | "index" | "xpath";
  locatorKey?: string;          // 当 type 为 attribute 时，指定属性名
  locatorValue?: string;        // 自定义值
  enabled: boolean;             // 是否启用此节点作为定位条件
  
  // 新版：各属性的启用状态和匹配配置
  useTag?: boolean;             // 是否使用标签名
  useId?: boolean;              // 是否使用 ID
  useClass?: boolean;           // 是否使用 Class
  useIndex?: boolean;           // 是否使用索引
  useText?: boolean;            // 是否使用文本内容
  useAttrs?: Record<string, boolean>;  // 其他属性的启用状态（旧版兼容）
  
  // 新版：带匹配方式的属性配置
  idMatch?: AttrMatchConfig;
  classMatch?: AttrMatchConfig;
  textMatch?: AttrMatchConfig;
  indexMatch?: { enabled: boolean; value: number };
  attrsMatch?: Record<string, AttrMatchConfig>;
}

// 锚点配置（用于相对定位）
export interface AnchorConfig {
  enabled: boolean;
  text: string;                 // 锚点文本内容
  textMatch: "exact" | "contains" | "startsWith" | "endsWith";
  relationship: "sibling" | "parent" | "child" | "ancestor" | "descendant" | "container"; // container = 同容器内
  direction?: "before" | "after" | "first" | "last";
  offset?: number;              // 偏移量
}

// 增强的选择器（支持多种定位方式）
export interface EnhancedSelector extends SelectorInfo {
  // 元素链（从文档根到目标元素的路径）
  chain?: SelectorNode[];
  
  // 简化的目标选择器（用于快速定位，只包含目标元素的 tag/class/id）
  targetCss?: string;
  
  // 锚点定位（可选）
  anchor?: AnchorConfig;
  
  // 元数据
  pageUrl?: string;             // 捕获时的页面 URL
  capturedAt?: number;          // 捕获时间
}

// 页面元素（元素库中的元素）
export interface PageElement {
  id: string;
  name: string;
  description?: string;
  selector: EnhancedSelector;   // 使用增强的选择器
  tagName?: string;
  screenshot?: string;          // base64 截图
  createdAt: number;
  updatedAt: number;
}

// 错误处理策略
export interface ErrorHandling {
  onError: "continue" | "stop" | "retry";
  retryCount?: number;
  retryInterval?: number;
}

// 日志条目
export interface LogEntry {
  id: string;
  stepIndex: number;
  stepLabel: string;
  status: "pending" | "running" | "success" | "error" | "skipped";
  message?: string;
  error?: string;
  startTime?: number;
  endTime?: number;
  duration?: number;
}

// 单一步骤
export interface Step {
  id: string;
  kind: StepKind;
  label: string;
  comment?: string;           // 步骤备注
  disabled?: boolean;         // 是否禁用
  indent?: number;            // 缩进层级（用于嵌套显示）
  
  // 元素相关
  elementId?: string;         // 引用元素库中的元素
  selector?: SelectorInfo;    // 或直接内联选择器
  targetElementId?: string;   // 拖拽目标元素
  targetSelector?: SelectorInfo;
  
  // 通用配置
  delayAfter?: number;        // 执行后延迟（毫秒）
  waitTimeout?: number;       // 等待超时（毫秒）
  errorHandling?: ErrorHandling;
  
  // 输入相关
  inputText?: string;
  appendMode?: boolean;       // 追加模式（不清空原内容）
  
  // 等待相关
  waitMs?: number;
  
  // 数据提取
  outputVar?: string;
  
  // 页面操作
  url?: string;
  openInNewTab?: boolean;
  tabIndex?: number;          // 切换标签页索引
  alertAction?: "accept" | "dismiss";
  alertText?: string;         // prompt 输入文本
  
  // 按键
  key?: string;
  hotkey?: string;
  
  // 属性
  attrName?: string;
  
  // 滚动
  scrollY?: number;
  scrollX?: number;
  
  // JS 代码
  jsCode?: string;
  
  // 条件判断
  condition?: string;
  conditionType?: "expression" | "element_exists" | "element_not_exists" | "element_visible" | "var_equals" | "var_not_equals" | "var_contains" | "var_greater" | "var_less";
  conditionVar?: string;
  conditionValue?: string;
  thenSteps?: string[];       // 条件为真时执行的步骤ID
  elseSteps?: string[];       // 条件为假时执行的步骤ID
  
  // 循环
  loopType?: "count" | "while" | "for_each";
  loopCount?: number;
  loopVar?: string;           // 循环变量名
  loopArray?: string;         // 要遍历的数组变量名
  loopSteps?: string[];       // 循环内的步骤ID
  
  // 变量操作
  varName?: string;
  varValue?: string;
  varOperation?: ArrayOperation | ObjectOperation;  // 数组/对象操作类型
  varKey?: string;                // 对象操作时的 key
  varIndex?: number;              // 数组操作时的索引
  
  // 剪贴板
  clipboardText?: string;
  
  // 截图
  screenshotType?: "full" | "visible" | "element";
  screenshotVar?: string;     // 存储截图的变量名
  
  // 表格操作
  tableId?: string;           // 目标表格ID
  tableRow?: number;          // 行号（从1开始）
  tableColumn?: string;       // 列名
  tableValue?: string;        // 写入值
  tableRowSource?: "manual" | "variable";  // 添加行的数据来源
  tableRowVar?: string;       // 行数据变量名
}

// 流程定义
export interface Flow {
  id: string;
  name: string;
  description?: string;
  matchUrl?: string;
  enabled: boolean;
  elements: PageElement[];
  steps: Step[];
  variables?: Variable[];                 // 变量定义列表
  variableValues?: Record<string, any>;   // 运行时变量值（兼容旧版）
  createdAt: number;
  updatedAt: number;
}

// 运行状态
export interface RunState {
  isRunning: boolean;
  isPaused: boolean;
  currentStepIndex: number;
  variables: Record<string, any>;
  logs: LogEntry[];
  startTime?: number;
  error?: string;
}

// 跨页面执行状态（用于页面导航后继续执行）
export interface PendingExecution {
  flowId: string;
  flow: Flow;                      // 完整的流程定义
  nextStepIndex: number;           // 下一步要执行的索引
  variables: Record<string, any>;  // 当前变量
  logs: LogEntry[];                // 已有的日志
  startTime: number;               // 开始时间
}

// ==================== 变量系统 ====================
// 变量类型
export type VarType = "string" | "number" | "array" | "object";

// 变量定义
export interface Variable {
  name: string;
  type: VarType;
  value: any;                     // 初始值/当前值
  description?: string;
}

// 数组操作类型
export type ArrayOperation = "push" | "unshift" | "pop" | "shift" | "clear" | "set_index" | "splice";

// 对象操作类型
export type ObjectOperation = "set" | "delete" | "clear" | "merge";

// ==================== 数据表格系统 ====================
// 表格列定义
export interface TableColumn {
  key: string;
  label: string;
  width?: number;
}

// 数据表格
export interface DataTable {
  id: string;
  name: string;
  columns: TableColumn[];
  rows: Record<string, any>[];    // 每行是一个对象
  createdAt: number;
  updatedAt: number;
}

// ==================== 页面类型 ====================
export type EditorPage = "flow" | "elements" | "table";

// 存储 key
export const STORAGE_FLOWS = "nut-rpa-flows";
export const STORAGE_VARIABLES = "nut-rpa-variables";
export const STORAGE_TABLES = "nut-rpa-tables";
export const STORAGE_PENDING_EXECUTION = "nut-rpa-pending-execution";
export const STORAGE_EDITOR_STATE = "nut-rpa-editor-state";
export const STORAGE_RUN_LOGS = "nut-rpa-run-logs";  // 运行日志（跨页面同步）

// 编辑器状态（用于跨页面保持编辑器打开和流程状态）
export interface EditorState {
  isOpen: boolean;
  flowId: string | null;
  expanded: boolean;
  flow: Flow | null;  // 完整的流程状态
  currentPage: EditorPage;  // 当前页面
}
