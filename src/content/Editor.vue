<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from "vue";
import type { Flow, Step, StepKind, SelectorInfo, PageElement, StepCategory, LogEntry, RunState, ErrorHandling, PendingExecution, EditorState, EnhancedSelector, AnchorConfig, EditorPage, Variable, VarType, DataTable, TableColumn, ArrayOperation, ObjectOperation } from "@/shared/types";
import { STEP_DEFS, CATEGORY_LABELS, STORAGE_PENDING_EXECUTION, STORAGE_EDITOR_STATE, STORAGE_RUN_LOGS, STORAGE_TABLES, STORAGE_VARIABLES } from "@/shared/types";
import { genId } from "@/shared/id";
import { generateSelectors, queryElement } from "@/shared/selector";
import ElementEditor from "./ElementEditor.vue";

const props = defineProps<{
  flowId: string | null;
  onClose?: () => void;
}>();

// ==================== 状态 ====================
const flow = ref<Flow | null>(null);
const steps = ref<Step[]>([]);
const elements = ref<PageElement[]>([]);
const flowName = ref("未命名流程");
const expanded = ref(false);  // 默认收起
const isInitializing = ref(true);  // 防止初始化时触发保存
const pendingNavigation = ref(false);  // 标记正在跨页面导航，不要清除状态

// 运行状态
const runState = ref<RunState>({
  isRunning: false,
  isPaused: false,
  currentStepIndex: -1,
  variables: {},
  logs: [],
});

// UI 状态
const currentPage = ref<EditorPage>("flow");  // 当前页面：流程/元素/表格
const picking = ref(false);
const pickingForStep = ref<string | null>(null);
const pickingForTarget = ref(false); // 拖拽目标元素
const pendingStepKind = ref<StepKind | null>(null);
const showElementLib = ref(false);
const showAddMenu = ref(false);
const showLogs = ref(true);  // 默认显示日志
const showVariables = ref(true);  // 默认显示变量
const editingStep = ref<Step | null>(null);
const highlightRect = ref({ top: 0, left: 0, width: 0, height: 0 });
const editingElement = ref<PageElement | null>(null);
const newElementName = ref("");
const opSearch = ref("");
const elSearch = ref("");

// 变量系统
const variables = ref<Variable[]>([]);
const showNewVarModal = ref(false);
const newVar = ref<Partial<Variable>>({ name: "", type: "string", value: "" });
const editingVar = ref<Variable | null>(null);

// Modal 拖动状态
const modalDrag = ref({
  active: false,
  modalId: "",
  offsetX: 0,
  offsetY: 0,
  positions: {} as Record<string, { x: number; y: number }>
});

// 表格系统
const tables = ref<DataTable[]>([]);
const currentTableId = ref<string | null>(null);
const showNewTableModal = ref(false);
const newTableName = ref("");
const tableSearch = ref("");

// 元素编辑器状态
const showElementEditor = ref(false);
const elementEditorTarget = ref<Element | null>(null);
const elementEditorExisting = ref<PageElement | undefined>(undefined);
const draggingStepIndex = ref<number | null>(null);
const dragOverIndex = ref<number | null>(null);
const dropPosition = ref<'before' | 'after' | null>(null);  // 插入位置指示
const draggingFromOp = ref(false);  // 是否从操作库拖入
const statusMessage = ref<string>("");
const selectedStepIds = ref<Set<string>>(new Set());  // 多选的步骤ID
const lastSelectedIndex = ref<number>(-1);  // 上次选中的索引（用于 Shift 多选）
const clipboardSteps = ref<Step[]>([]);  // 剪贴板中的步骤
const logsContainer = ref<HTMLElement | null>(null);
const floatLogsContainer = ref<HTMLElement | null>(null);

// 右键菜单状态
const contextMenu = ref<{
  show: boolean;
  x: number;
  y: number;
  type: 'step' | 'canvas';  // step: 右键步骤, canvas: 右键空白区域
  stepId?: string;
  stepIndex?: number;
}>({ show: false, x: 0, y: 0, type: 'canvas' });

// ==================== 计算属性 ====================
const categorizedSteps = computed(() => {
  const result: Record<StepCategory, typeof STEP_DEFS> = {
    mouse: [], keyboard: [], data: [], page: [], wait: [], logic: [], table: [], advanced: []
  };
  const keyword = opSearch.value.toLowerCase().trim();
  for (const def of STEP_DEFS) {
    if (!keyword || def.label.toLowerCase().includes(keyword) || def.kind.toLowerCase().includes(keyword)) {
      result[def.category].push(def);
    }
  }
  return result;
});

const filteredElements = computed(() => {
  const keyword = elSearch.value.toLowerCase().trim();
  if (!keyword) return elements.value;
  return elements.value.filter(e => 
    e.name.toLowerCase().includes(keyword) || 
    (e.tagName && e.tagName.toLowerCase().includes(keyword))
  );
});

const unconfiguredSteps = computed(() => {
  return steps.value.filter(s => {
    const def = getStepDef(s.kind);
    if (def?.needsElement && !s.elementId && !s.selector?.css) return true;
    if (s.kind === "input" && !s.inputText) return true;
    if (s.kind === "open_page" && !s.url) return true;
    if (s.kind === "set_var" && !s.varName) return true;
    return false;
  });
});

// 当前选中的表格
const currentTable = computed(() => {
  if (!currentTableId.value) return null;
  return tables.value.find(t => t.id === currentTableId.value) || null;
});

// 过滤后的表格列表
const filteredTables = computed(() => {
  const keyword = tableSearch.value.toLowerCase().trim();
  if (!keyword) return tables.value;
  return tables.value.filter(t => t.name.toLowerCase().includes(keyword));
});

// 变量类型对应的图标
function getVarTypeIcon(type: VarType): string {
  switch (type) {
    case "string": return "📝";
    case "number": return "🔢";
    case "array": return "📋";
    case "object": return "📦";
    default: return "📄";
  }
}

// 变量值的显示格式
function formatVarValue(variable: Variable): string {
  const { type, value } = variable;
  if (value === undefined || value === null) return "null";
  switch (type) {
    case "string": return `"${String(value).slice(0, 30)}${String(value).length > 30 ? '...' : ''}"`;
    case "number": return String(value);
    case "array": return `[${(value as any[]).length}项]`;
    case "object": return `{${Object.keys(value || {}).length}键}`;
    default: return JSON.stringify(value).slice(0, 30);
  }
}

// 获取变量的默认值
function getDefaultVarValue(type: VarType): any {
  switch (type) {
    case "string": return "";
    case "number": return 0;
    case "array": return [];
    case "object": return {};
    default: return "";
  }
}

// ==================== 变量管理 ====================
function openNewVarModal() {
  newVar.value = { name: "", type: "string", value: "" };
  editingVar.value = null;
  showNewVarModal.value = true;
}

function openEditVarModal(v: Variable) {
  newVar.value = { ...v };
  editingVar.value = v;
  showNewVarModal.value = true;
}

function saveVariable() {
  if (!newVar.value.name?.trim()) {
    showStatus("请输入变量名称", 2000);
    return;
  }
  
  const name = newVar.value.name.trim();
  const type = newVar.value.type || "string";
  let value = newVar.value.value;
  
  // 根据类型处理值
  if (type === "number") {
    value = parseFloat(value) || 0;
  } else if (type === "array") {
    try {
      value = typeof value === "string" ? JSON.parse(value) : value;
      if (!Array.isArray(value)) value = [];
    } catch { value = []; }
  } else if (type === "object") {
    try {
      value = typeof value === "string" ? JSON.parse(value) : value;
      if (typeof value !== "object" || Array.isArray(value)) value = {};
    } catch { value = {}; }
  }
  
  if (editingVar.value) {
    // 编辑现有变量
    const idx = variables.value.findIndex(v => v.name === editingVar.value!.name);
    if (idx >= 0) {
      variables.value[idx] = { name, type, value };
    }
  } else {
    // 检查重名
    if (variables.value.some(v => v.name === name)) {
      showStatus("变量名已存在", 2000);
      return;
    }
    variables.value.push({ name, type, value });
  }
  
  showNewVarModal.value = false;
  saveFlow();
  showStatus(editingVar.value ? "变量已更新" : "变量已创建", 1500);
}

function deleteVariable(name: string) {
  if (confirm(`确定删除变量「${name}」吗？`)) {
    variables.value = variables.value.filter(v => v.name !== name);
    saveFlow();
    showStatus("变量已删除", 1500);
  }
}

// ==================== 表格管理 ====================
function createTable() {
  if (!newTableName.value.trim()) {
    showStatus("请输入表格名称", 2000);
    return;
  }
  
  const table: DataTable = {
    id: genId(),
    name: newTableName.value.trim(),
    columns: [
      { key: "col1", label: "列1" },
      { key: "col2", label: "列2" },
      { key: "col3", label: "列3" },
    ],
    rows: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  
  tables.value.push(table);
  currentTableId.value = table.id;
  newTableName.value = "";
  showNewTableModal.value = false;
  saveTables();
  showStatus("表格已创建", 1500);
}

function deleteTable(id: string) {
  const table = tables.value.find(t => t.id === id);
  if (table && confirm(`确定删除表格「${table.name}」吗？`)) {
    tables.value = tables.value.filter(t => t.id !== id);
    if (currentTableId.value === id) {
      currentTableId.value = tables.value[0]?.id || null;
    }
    saveTables();
    showStatus("表格已删除", 1500);
  }
}

function addTableColumn() {
  if (!currentTable.value) return;
  const key = `col${currentTable.value.columns.length + 1}`;
  currentTable.value.columns.push({ key, label: `列${currentTable.value.columns.length + 1}` });
  saveTables();
}

function addTableRow() {
  if (!currentTable.value) return;
  const row: Record<string, any> = {};
  currentTable.value.columns.forEach(col => row[col.key] = "");
  currentTable.value.rows.push(row);
  saveTables();
}

function deleteTableRow(index: number) {
  if (!currentTable.value) return;
  currentTable.value.rows.splice(index, 1);
  saveTables();
}

function exportTableToExcel() {
  if (!currentTable.value) return;
  
  const table = currentTable.value;
  let csv = table.columns.map(c => `"${c.label}"`).join(",") + "\n";
  
  for (const row of table.rows) {
    const values = table.columns.map(col => {
      const val = row[col.key];
      if (val === null || val === undefined) return '""';
      return `"${String(val).replace(/"/g, '""')}"`;
    });
    csv += values.join(",") + "\n";
  }
  
  const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${table.name}_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showStatus("表格已导出", 1500);
}

async function saveTables() {
  try {
    await chrome.storage.local.set({ [STORAGE_TABLES]: tables.value });
  } catch (e) {
    console.warn("[NutRPA] 保存表格失败:", e);
  }
}

async function loadTables() {
  try {
    const result = await chrome.storage.local.get(STORAGE_TABLES);
    tables.value = result[STORAGE_TABLES] || [];
    if (tables.value.length > 0 && !currentTableId.value) {
      currentTableId.value = tables.value[0].id;
    }
  } catch (e) {
    console.warn("[NutRPA] 加载表格失败:", e);
  }
}

// ==================== 流程管理 ====================
async function loadFlow(forceReload = false) {
  isInitializing.value = true;
  
  const requestedFlowId = props.flowId;
  
  // 检查是否有保存的编辑器状态
  try {
    const result = await chrome.storage.local.get(STORAGE_EDITOR_STATE);
    const editorState = result[STORAGE_EDITOR_STATE] as EditorState | undefined;
    
    // 只有在以下情况才从 EditorState 恢复：
    // 1. 不是强制重新加载
    // 2. 没有指定要加载的 flowId，或者指定的 flowId 与保存的相同
    const shouldRestoreFromState = !forceReload && 
      editorState?.flow && 
      (!requestedFlowId || requestedFlowId === editorState.flowId);
    
    if (shouldRestoreFromState && editorState?.flow) {
      // 从保存的状态恢复
      flow.value = editorState.flow;
      flowName.value = editorState.flow.name;
      steps.value = Array.isArray(editorState.flow.steps) ? [...editorState.flow.steps] : [];
      elements.value = Array.isArray(editorState.flow.elements) ? [...editorState.flow.elements] : [];
      variables.value = Array.isArray(editorState.flow.variables) ? [...editorState.flow.variables] : [];
      // expanded 状态不恢复，打开时默认收起
      currentPage.value = editorState.currentPage || "flow";
      recalculateIndents();
      isInitializing.value = false;
      return;
    }
  } catch (e) {
    console.error("[NutRPA] 读取编辑器状态失败:", e);
  }
  
  // 加载指定的流程
  if (requestedFlowId) {
    const r = await chrome.runtime.sendMessage({ type: "GET_FLOW", flowId: requestedFlowId });
    flow.value = r?.flow ?? null;
  }
  
  // 如果没有加载到流程，创建新流程
  if (!flow.value) {
    flow.value = {
      id: genId(),
      name: "未命名流程",
      enabled: false,
      elements: [],
      steps: [],
      variables: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
  }
  
  if (flow.value) {
    flowName.value = flow.value.name;
    steps.value = Array.isArray(flow.value.steps) ? [...flow.value.steps] : [];
    elements.value = Array.isArray(flow.value.elements) ? [...flow.value.elements] : [];
    variables.value = Array.isArray(flow.value.variables) ? [...flow.value.variables] : [];
    recalculateIndents();  // 重新计算缩进
  }
  
  isInitializing.value = false;
  
  // 加载完成后保存编辑器状态
  await saveEditorState();
}

// 获取按键的 keyCode
function getKeyCode(key: string): number {
  const keyCodes: Record<string, number> = {
    Enter: 13,
    Tab: 9,
    Escape: 27,
    Backspace: 8,
    Delete: 46,
    Space: 32,
    ArrowUp: 38,
    ArrowDown: 40,
    ArrowLeft: 37,
    ArrowRight: 39,
    Home: 36,
    End: 35,
    PageUp: 33,
    PageDown: 34,
    F1: 112, F2: 113, F3: 114, F4: 115, F5: 116, F6: 117,
    F7: 118, F8: 119, F9: 120, F10: 121, F11: 122, F12: 123,
  };
  return keyCodes[key] || key.charCodeAt(0);
}

// 获取按键的 code 名称
function getKeyCodeName(key: string): string {
  const codeNames: Record<string, string> = {
    Enter: "Enter",
    Tab: "Tab",
    Escape: "Escape",
    Backspace: "Backspace",
    Delete: "Delete",
    Space: "Space",
    ArrowUp: "ArrowUp",
    ArrowDown: "ArrowDown",
    ArrowLeft: "ArrowLeft",
    ArrowRight: "ArrowRight",
    Home: "Home",
    End: "End",
    PageUp: "PageUp",
    PageDown: "PageDown",
  };
  return codeNames[key] || `Key${key.toUpperCase()}`;
}

function saveFlow() {
  if (!flow.value) return;
  const next: Flow = {
    ...flow.value,
    name: flowName.value,
    elements: [...elements.value],
    steps: [...steps.value],
    variables: [...variables.value],  // 保存变量定义
    updatedAt: Date.now(),
  };
  flow.value = next;
  chrome.runtime.sendMessage({ type: "SAVE_FLOW", flow: next });
  
  // 同时保存编辑器状态（用于刷新后恢复）
  saveEditorState();
}

// ==================== 步骤管理 ====================
function addStep(kind: StepKind, elementId?: string, selector?: SelectorInfo, openEdit = false) {
  addStepAt(kind, -1, elementId, selector, openEdit);
}

// 不需要延迟的操作类型
const NO_DELAY_KINDS: StepKind[] = [
  "condition", "condition_else", "condition_end",
  "loop", "loop_end", "loop_break", "loop_continue",
  "set_var", "end_flow"
];

function addStepAt(kind: StepKind, atIndex: number, elementId?: string, selector?: SelectorInfo, openEdit = false) {
  const def = STEP_DEFS.find(d => d.kind === kind);
  const defaultDelay = NO_DELAY_KINDS.includes(kind) ? 0 : 1;
  const step: Step = {
    id: genId(),
    kind,
    label: def?.label || kind,
    elementId,
    selector,
    delayAfter: defaultDelay,  // 逻辑控制类无延迟，其他默认1秒
    waitTimeout: 10,           // 默认10秒超时
    waitMs: kind === "wait" ? 1 : undefined,  // 默认1秒等待
    url: kind === "open_page" ? "https://" : undefined,
  };
  
  // 插入到指定位置或末尾
  let insertIdx = atIndex >= 0 && atIndex < steps.value.length ? atIndex : steps.value.length;
  steps.value.splice(insertIdx, 0, step);
  
  // 如果是循环或条件，自动添加结束标签
  if (kind === "loop") {
    const endStep: Step = {
      id: genId(),
      kind: "loop_end",
      label: "结束循环",
      delayAfter: 0,
    };
    steps.value.splice(insertIdx + 1, 0, endStep);
  } else if (kind === "condition") {
    const endStep: Step = {
      id: genId(),
      kind: "condition_end",
      label: "结束如果",
      delayAfter: 0,
    };
    steps.value.splice(insertIdx + 1, 0, endStep);
  }
  
  showAddMenu.value = false;
  
  // 重新计算缩进
  recalculateIndents();
  
  // 需要元素但未配置，显示提示
  if (def?.needsElement && !elementId && !selector) {
    pickingForStep.value = step.id;
    startPicking(`🎯 按住 Shift 并点击选取「${def.label}」的目标元素，按 ESC 取消`);
  } else if (openEdit || needsConfig(kind)) {
    editingStep.value = { ...step };
  }
  
  saveFlow();
}

// 重新计算所有步骤的缩进
function recalculateIndents() {
  let indent = 0;
  for (const step of steps.value) {
    // 结束标签减少缩进（先减后设）
    if (step.kind === "loop_end" || step.kind === "condition_end") {
      indent = Math.max(0, indent - 1);
    }
    // 否则/else 保持与 if 同级
    if (step.kind === "condition_else") {
      step.indent = Math.max(0, indent - 1);
    } else {
      step.indent = indent;
    }
    // 开始标签增加缩进（设完后加）
    if (step.kind === "loop" || step.kind === "condition") {
      indent++;
    }
  }
}

function needsConfig(kind: StepKind): boolean {
  return ["input", "wait", "open_page", "set_var", "press_key", "hotkey", "get_attr", "scroll_page", "run_js", "loop", "condition", "clipboard_write", "table_add_row", "table_read_cell", "table_write_cell", "table_read_row", "table_delete_row", "table_row_count"].includes(kind);
}

function removeStep(id: string) {
  steps.value = steps.value.filter(s => s.id !== id);
  if (editingStep.value?.id === id) editingStep.value = null;
  saveFlow();
}

function moveStep(index: number, dir: 1 | -1) {
  const i = index + dir;
  if (i < 0 || i >= steps.value.length) return;
  const arr = [...steps.value];
  [arr[index], arr[i]] = [arr[i], arr[index]];
  steps.value = arr;
  saveFlow();
}

function toggleStepDisabled(step: Step) {
  step.disabled = !step.disabled;
  saveFlow();
}

function duplicateStep(step: Step) {
  const newStep = { ...step, id: genId(), label: step.label + " (复制)" };
  const idx = steps.value.findIndex(s => s.id === step.id);
  steps.value.splice(idx + 1, 0, newStep);
  saveFlow();
}

function editStep(step: Step) {
  editingStep.value = { ...step };
}

// 步骤点击选择（支持 Shift 和 Ctrl 多选）
function onStepClick(e: MouseEvent, step: Step, index: number) {
  if (e.shiftKey && lastSelectedIndex.value >= 0) {
    // Shift 多选：选择从上次选中到当前的所有步骤
    const start = Math.min(lastSelectedIndex.value, index);
    const end = Math.max(lastSelectedIndex.value, index);
    for (let i = start; i <= end; i++) {
      selectedStepIds.value.add(steps.value[i].id);
    }
  } else if (e.ctrlKey || e.metaKey) {
    // Ctrl/Cmd 多选：切换当前步骤的选中状态
    if (selectedStepIds.value.has(step.id)) {
      selectedStepIds.value.delete(step.id);
    } else {
      selectedStepIds.value.add(step.id);
    }
    lastSelectedIndex.value = index;
  } else {
    // 普通点击：清除其他选择，只选中当前
    selectedStepIds.value.clear();
    selectedStepIds.value.add(step.id);
    lastSelectedIndex.value = index;
  }
}

function onStepDblClick(e: MouseEvent, step: Step) {
  // 如果双击的是按钮，不触发编辑
  const target = e.target as HTMLElement;
  if (target.closest('.step-actions') || target.tagName === 'BUTTON') {
    return;
  }
  editStep(step);
}

// 删除选中的步骤
function removeSelectedSteps() {
  if (selectedStepIds.value.size === 0) return;
  steps.value = steps.value.filter(s => !selectedStepIds.value.has(s.id));
  selectedStepIds.value.clear();
  lastSelectedIndex.value = -1;
  recalculateIndents();
  saveFlow();
}

function saveStepEdit() {
  if (!editingStep.value) return;
  const idx = steps.value.findIndex(s => s.id === editingStep.value!.id);
  if (idx >= 0) {
    steps.value[idx] = { ...editingStep.value };
  }
  editingStep.value = null;
  saveFlow();
}

function onErrorHandlingChange(e: Event) {
  if (!editingStep.value) return;
  const value = (e.target as HTMLSelectElement).value as "continue" | "stop" | "retry";
  if (!editingStep.value.errorHandling) {
    editingStep.value.errorHandling = { onError: value };
  } else {
    editingStep.value.errorHandling.onError = value;
  }
  if (value === "retry" && !editingStep.value.errorHandling.retryCount) {
    editingStep.value.errorHandling.retryCount = 3;
    editingStep.value.errorHandling.retryInterval = 1000;
  }
}

function cancelStepEdit() {
  editingStep.value = null;
}

// ==================== 元素选取 ====================
const EDITOR_ROOT_ID = "nut-rpa-editor-root";

// 统一的开始选取函数
function startPicking(message: string) {
  // 清除所有高亮
  clearPreviewHighlights();
  clearHighlight();
  
  picking.value = true;
  showStatus(message, 0);
  showAddMenu.value = false;
  showElementLib.value = false;
}

function togglePick(forNewStep = false, stepKind?: StepKind) {
  if (picking.value) {
    cancelPicking();
  } else {
    if (forNewStep && stepKind) {
      pendingStepKind.value = stepKind;
      const def = getStepDef(stepKind);
      startPicking(`🎯 按住 Shift 并点击选取「${def?.label}」的目标元素，按 ESC 取消`);
    } else {
      startPicking("🎯 按住 Shift 并点击页面元素进行选取，按 ESC 取消");
    }
  }
}

function cancelPicking() {
  picking.value = false;
  pickingForStep.value = null;
  pickingForTarget.value = false;
  pendingStepKind.value = null;
  clearHighlight();
  clearStatus();
}

function clearHighlight() {
  highlightRect.value = { top: 0, left: 0, width: 0, height: 0 };
}

function showStatus(msg: string, duration?: number) {
  statusMessage.value = msg;
  if (duration) {
    setTimeout(clearStatus, duration);
  }
}

function clearStatus() {
  statusMessage.value = "";
}

// 高亮问题步骤并滚动到它
function highlightProblemStep(stepId: string) {
  const idx = steps.value.findIndex(s => s.id === stepId);
  if (idx < 0) return;
  
  // 滚动到步骤
  nextTick(() => {
    const stepEl = document.querySelector(`[data-step-id="${stepId}"]`);
    if (stepEl) {
      stepEl.scrollIntoView({ behavior: "smooth", block: "center" });
      // 添加闪烁效果
      stepEl.classList.add("highlight-error");
      setTimeout(() => stepEl.classList.remove("highlight-error"), 3000);
    }
  });
}

function getPageElementAt(x: number, y: number): Element | null {
  const editorRoot = document.getElementById(EDITOR_ROOT_ID);
  // 使用 pointer-events 而不是 display:none，性能更好
  const oldPointerEvents = editorRoot?.style.pointerEvents;
  if (editorRoot) editorRoot.style.pointerEvents = "none";
  const list = document.elementsFromPoint(x, y);
  if (editorRoot) editorRoot.style.pointerEvents = oldPointerEvents || "";
  for (const el of list) {
    if (el.tagName === "HTML" || el.tagName === "BODY") continue;
    // 排除编辑器内的元素
    if (el.closest(`#${EDITOR_ROOT_ID}`)) continue;
    return el;
  }
  return null;
}

// 全局鼠标事件处理（Shift + 点击选择）
function onGlobalMouseMove(e: MouseEvent) {
  if (!picking.value) return;
  
  // 只有按住 Shift 时才显示高亮
  if (!e.shiftKey) {
    clearHighlight();
    return;
  }
  
  const target = getPageElementAt(e.clientX, e.clientY);
  if (!target) {
    clearHighlight();
    return;
  }
  const rect = target.getBoundingClientRect();
  highlightRect.value = { top: rect.top, left: rect.left, width: rect.width, height: rect.height };
}

function onGlobalClick(e: MouseEvent) {
  // 关闭右键菜单（但如果点击的是菜单本身则不关闭）
  if (contextMenu.value.show) {
    const target = e.target as HTMLElement;
    if (!target.closest('.context-menu')) {
      closeContextMenu();
    }
  }
  
  if (!picking.value) return;
  
  // 只有按住 Shift 时才选择
  if (!e.shiftKey) return;
  
  e.preventDefault();
  e.stopPropagation();
  
  const target = getPageElementAt(e.clientX, e.clientY);
  if (!target) return;

  // 停止选择模式
  picking.value = false;
  clearHighlight();
  clearStatus();
  
  // 打开元素编辑器
  elementEditorTarget.value = target;
  elementEditorExisting.value = undefined;
  showElementEditor.value = true;
}

// 元素编辑器保存回调
function onElementEditorSave(pageElement: PageElement) {
  // 关闭编辑器
  showElementEditor.value = false;
  elementEditorTarget.value = null;
  const isEditing = !!elementEditorExisting.value;
  elementEditorExisting.value = undefined;
  
  // 检查是否已存在（更新）还是新建
  const existingIndex = elements.value.findIndex(e => e.id === pageElement.id);
  if (existingIndex >= 0) {
    elements.value[existingIndex] = pageElement;
  } else {
    elements.value.push(pageElement);
  }
  
  // 根据选择的用途处理
  if (pickingForTarget.value && editingStep.value) {
    // 拖拽目标元素
    editingStep.value.targetSelector = pageElement.selector;
    pickingForTarget.value = false;
    showStatus("✅ 已选取拖拽目标元素", 2000);
  } else if (pickingForStep.value) {
    // 为已有步骤选取元素
    const step = steps.value.find(s => s.id === pickingForStep.value);
    if (step) {
      step.elementId = pageElement.id;
      step.selector = undefined;  // 使用元素库引用
      showStatus("✅ 已关联元素", 2000);
    }
  } else if (pendingStepKind.value) {
    // 新步骤选取元素 - 创建步骤并关联元素
    addStepWithElement(pendingStepKind.value, pageElement.id);
    showStatus("✅ 已创建操作步骤", 2000);
  } else if (isEditing) {
    // 编辑现有元素
    showStatus("✅ 元素已更新", 2000);
  } else {
    // 单纯添加到元素库
    showStatus("✅ 已保存到元素库", 2000);
    showElementLib.value = true;
  }
  
  pickingForStep.value = null;
  pendingStepKind.value = null;
  saveFlow();
}

// 元素编辑器取消回调
function onElementEditorCancel() {
  showElementEditor.value = false;
  elementEditorTarget.value = null;
  pickingForStep.value = null;
  pendingStepKind.value = null;
  showStatus("已取消选择", 1500);
}

// 创建带元素的步骤
function addStepWithElement(kind: StepKind, elementId: string) {
  const def = STEP_DEFS.find(d => d.kind === kind);
  const step: Step = {
    id: genId(),
    kind,
    label: def?.label || kind,
    elementId,
    delayAfter: 1,
    waitTimeout: 10,
  };
  steps.value.push(step);
  showAddMenu.value = false;
  
  // 如果还需要其他配置，打开编辑面板
  if (needsConfig(kind)) {
    editingStep.value = { ...step };
  }
}

// 兼容旧的 overlay 事件（如果还在使用）
function onPickOverlayClick(e: MouseEvent) {
  onGlobalClick(e);
}

function onPickOverlayMove(e: MouseEvent) {
  onGlobalMouseMove(e);
}

function pickElementForStep(stepId: string) {
  pickingForStep.value = stepId;
  editingStep.value = null;
  startPicking("🎯 按住 Shift 并点击页面元素进行选取，按 ESC 取消");
}

function pickTargetElement() {
  pickingForTarget.value = true;
  startPicking("🎯 按住 Shift 并点击选取拖拽的目标位置，按 ESC 取消");
}

// ==================== 元素库 ====================
function removeElement(id: string) {
  elements.value = elements.value.filter(e => e.id !== id);
  if (editingElement.value?.id === id) editingElement.value = null;
  saveFlow();
}

function saveElementName() {
  if (editingElement.value && newElementName.value.trim()) {
    editingElement.value.name = newElementName.value.trim();
    editingElement.value.updatedAt = Date.now();
    saveFlow();
  }
  editingElement.value = null;
}

// 编辑元素（打开元素编辑器）
function editElement(el: PageElement) {
  // 尝试用选择器找到对应的 DOM 元素
  let domElement: Element | null = null;
  
  try {
    // 优先使用 findAllMatchingElements（支持 targetCss）
    const matches = findAllMatchingElements(el);
    if (matches.length > 0) {
      domElement = matches[0];
    } else {
      // 备用：尝试使用 queryElement
      domElement = queryElement(document, el.selector);
    }
  } catch (e) {
    console.warn("[NutRPA] 查找元素失败:", e);
  }
  
  if (domElement) {
    // 找到了 DOM 元素，打开元素编辑器
    elementEditorTarget.value = domElement;
    elementEditorExisting.value = el;
    showElementEditor.value = true;
  } else {
    // 没找到也让编辑，提示用户可以重新定位
    const placeholder = document.body;
    elementEditorTarget.value = placeholder;
    elementEditorExisting.value = el;
    showElementEditor.value = true;
    showStatus("⚠️ 元素未找到，请在编辑器中重新定位", 3000);
  }
}

function getElementName(elementId?: string): string {
  if (!elementId) return "";
  const el = elements.value.find(e => e.id === elementId);
  return el?.name || "";
}

function useElement(elementId: string) {
  if (editingStep.value) {
    editingStep.value.elementId = elementId;
    editingStep.value.selector = undefined;
  }
  showElementLib.value = false;
}

// ==================== 统一的元素高亮功能 ====================
let previewHighlights: HTMLElement[] = [];
let previewScrollHandler: (() => void) | null = null;
let previewElements: Element[] = [];
let previewAnchorElement: Element | null = null;

function clearPreviewHighlights() {
  previewHighlights.forEach(el => el.remove());
  previewHighlights = [];
  previewElements = [];
  previewAnchorElement = null;
  if (previewScrollHandler) {
    window.removeEventListener("scroll", previewScrollHandler, true);
    previewScrollHandler = null;
  }
}

// 查找元素的所有匹配项（与 ElementEditor 使用完全相同的逻辑）
function findAllMatchingElements(el: PageElement): Element[] {
  if (!el.selector) {
    return [];
  }
  
  const enhanced = el.selector as EnhancedSelector;
  let elements: Element[] = [];
  
  try {
    // 1. 优先使用保存的简化目标选择器 targetCss
    let targetCss = enhanced.targetCss || "";
    let indexValue = -1;  // -1 表示未指定索引
    
    // 解析 targetCss 中的索引标记 /*[index:N]*/（0-based）
    const indexMatch = targetCss.match(/\/\*\[index:(\d+)\]\*\/$/);
    if (indexMatch) {
      indexValue = parseInt(indexMatch[1], 10);
      targetCss = targetCss.replace(/\/\*\[index:\d+\]\*\/$/, ""); // 移除索引标记
    }
    
    // 2. 如果没有 targetCss，尝试从 chain 生成
    if (!targetCss) {
      targetCss = generateTargetCssFromChain(enhanced);
    }
    
    if (!targetCss) {
      return [];
    }
    
    // 如果有锚点，限定搜索范围
    if (enhanced.anchor?.enabled && enhanced.anchor?.text) {
      const anchorEl = findAnchorElementByConfig(enhanced.anchor);
      if (anchorEl && targetCss) {
        const container = findCommonContainerForAnchor(anchorEl, targetCss);
        if (container) {
          try {
            elements = Array.from(container.querySelectorAll(targetCss));
          } catch (e) {
            console.warn("[NutRPA] 锚点容器查询失败:", e);
          }
        }
      }
    }
    
    // 如果锚点没找到或没有锚点，用普通查询
    if (elements.length === 0 && targetCss) {
      try {
        elements = Array.from(document.querySelectorAll(targetCss));
      } catch (e) {
        console.warn("[NutRPA] 全局查询失败:", e);
      }
    }
    
    // 如果有索引，只保留指定索引的元素（0-based）
    if (indexValue >= 0 && elements.length > 0) {
      if (indexValue >= 0 && indexValue < elements.length) {
        elements = [elements[indexValue]];
      } else {
        elements = []; // 索引超出范围
      }
    }
  } catch (e) {
    console.warn("[NutRPA] 查找元素失败:", e);
  }
  
  return elements;
}

// 从 chain 生成目标元素的 CSS（与 ElementEditor.generateTargetOnlyCss 完全一致）
function generateTargetCssFromChain(selector: EnhancedSelector): string {
  // 必须从 chain 生成，不能用保存的 css（因为可能包含锚点描述）
  if (!selector.chain || selector.chain.length === 0) {
    // 回退：尝试用保存的 css，但要过滤掉无效的
    if (selector.css && !selector.css.includes("锚点") && !selector.css.includes(":contains")) {
      return selector.css;
    }
    return "";
  }
  
  const target = selector.chain[selector.chain.length - 1];
  if (!target) return "";
  
  // enabled 默认为 true（兼容旧数据）
  if (target.enabled === false) return "";
  
  let css = "";
  
  // 标签名（useTag 默认为 true）
  if (target.useTag !== false && target.tagName) {
    css = target.tagName;
  }
  
  // ID（useId 默认为 true）
  if (target.useId !== false && target.id) {
    css += `#${target.id}`;
  }
  
  // Class（useClass 默认为 true，只用第一个有意义的 class）
  if (target.useClass !== false && target.className) {
    const classes = target.className.split(/\s+/).filter(c => c && !/[0-9a-f]{8,}/i.test(c));
    if (classes.length > 0) {
      css += `.${classes[0]}`;
    }
  }
  
  // 如果什么都没有，尝试只用标签名
  if (!css && target.tagName) {
    css = target.tagName;
  }
  
  return css || "*";
}

function findAnchorElementByConfig(anchor: AnchorConfig): Element | null {
  if (!anchor.text) return null;
  
  const anchorText = anchor.text.trim();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let textNode: Text | null;
  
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
      return textNode.parentElement;
    }
  }
  return null;
}

function findCommonContainerForAnchor(anchorEl: Element, targetCss: string): Element {
  // 向上找能匹配到目标的最近容器
  let current: Element | null = anchorEl;
  while (current && current !== document.body) {
    try {
      if (current.querySelector(targetCss)) {
        return current;
      }
    } catch (e) {}
    current = current.parentElement;
  }
  return document.body;
}

// 高亮元素（统一样式：绿框+文字标签，锚点橙框）
function highlightElement(el: PageElement) {
  clearPreviewHighlights();
  
  if (!el.selector) {
    showStatus("⚠️ 该元素没有选择器信息", 2000);
    return;
  }
  
  const elements = findAllMatchingElements(el);
  
  if (elements.length === 0) {
    showStatus("⚠️ 无法在当前页面找到该元素", 2000);
    return;
  }
  
  previewElements = elements;
  
  // 检查是否有锚点配置
  const enhanced = el.selector as EnhancedSelector;
  let anchorEl: Element | null = null;
  // 检查 anchor 是否存在并启用（兼容不同的数据结构）
  const anchorConfig = enhanced.anchor;
  if (anchorConfig && anchorConfig.enabled !== false && anchorConfig.text) {
    anchorEl = findAnchorElementByConfig(anchorConfig);
  }
  previewAnchorElement = anchorEl;
  
  // 如果有锚点，先创建锚点高亮
  if (anchorEl) {
    const anchorHighlight = createAnchorHighlight(anchorEl);
    previewHighlights.push(anchorHighlight);
  }
  
  // 创建目标元素高亮
  elements.forEach((target, i) => {
    const highlight = createPreviewHighlight(target, i, elements.length, !!anchorEl);
    previewHighlights.push(highlight);
  });
  
  // 滚动到第一个目标元素
  elements[0].scrollIntoView({ behavior: "smooth", block: "center" });
  
  showStatus(`✓ 定位到 ${elements.length} 个元素${anchorEl ? "（含锚点）" : ""}`, 2000);
  
  // 监听滚动更新位置
  previewScrollHandler = () => updatePreviewHighlightPositions();
  window.addEventListener("scroll", previewScrollHandler, true);
  
  // 5秒后自动清除
  setTimeout(clearPreviewHighlights, 5000);
}

function createPreviewHighlight(el: Element, index: number, total: number, hasAnchor: boolean = false): HTMLElement {
  const rect = el.getBoundingClientRect();
  const highlight = document.createElement("div");
  highlight.className = "nut-rpa-preview-highlight";
  highlight.dataset.targetEl = "true";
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
  
  if (total > 1) {
    label.textContent = hasAnchor ? `🎯 目标 #${index + 1}` : `#${index + 1}`;
  } else if (hasAnchor) {
    label.textContent = "🎯 目标";
  } else {
    label.textContent = "✓ 已定位";
  }
  highlight.appendChild(label);
  
  document.body.appendChild(highlight);
  return highlight;
}

// 创建锚点高亮
function createAnchorHighlight(el: Element): HTMLElement {
  const rect = el.getBoundingClientRect();
  const highlight = document.createElement("div");
  highlight.className = "nut-rpa-anchor-highlight";
  highlight.dataset.anchorEl = "true";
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
  return highlight;
}

function updatePreviewHighlightPositions() {
  // 更新所有高亮的位置
  previewHighlights.forEach((highlight) => {
    if (!highlight) return;
    
    // 处理锚点高亮
    if (highlight.dataset?.anchorEl === "true" && previewAnchorElement) {
      const rect = previewAnchorElement.getBoundingClientRect();
      highlight.style.top = (rect.top - 2) + "px";
      highlight.style.left = (rect.left - 2) + "px";
      highlight.style.width = (rect.width + 4) + "px";
      highlight.style.height = (rect.height + 4) + "px";
    }
    // 处理目标元素高亮
    else if (highlight.dataset?.targetEl === "true") {
      const targetIdx = previewHighlights.filter(h => h?.dataset?.targetEl === "true").indexOf(highlight);
      const el = previewElements[targetIdx];
      if (el) {
        const rect = el.getBoundingClientRect();
        highlight.style.top = (rect.top - 2) + "px";
        highlight.style.left = (rect.left - 2) + "px";
        highlight.style.width = (rect.width + 4) + "px";
        highlight.style.height = (rect.height + 4) + "px";
      }
    }
  });
}

// 悬停预览（鼠标悬停在元素列表项上）
function previewElement(el: PageElement) {
  clearPreviewHighlights();
  
  if (!el.selector) return;
  
  const elements = findAllMatchingElements(el);
  if (elements.length === 0) return;
  
  previewElements = elements;
  
  // 检查是否有锚点配置
  const enhanced = el.selector as EnhancedSelector;
  let anchorEl: Element | null = null;
  const anchorConfig = enhanced.anchor;
  if (anchorConfig && anchorConfig.enabled !== false && anchorConfig.text) {
    anchorEl = findAnchorElementByConfig(anchorConfig);
  }
  previewAnchorElement = anchorEl;
  
  // 如果有锚点，先创建锚点高亮
  if (anchorEl) {
    const anchorHighlight = createAnchorHighlight(anchorEl);
    previewHighlights.push(anchorHighlight);
  }
  
  // 创建目标元素高亮
  elements.forEach((target, i) => {
    const highlight = createPreviewHighlight(target, i, elements.length, !!anchorEl);
    previewHighlights.push(highlight);
  });
  
  previewScrollHandler = () => updatePreviewHighlightPositions();
  window.addEventListener("scroll", previewScrollHandler, true);
}

// 停止预览
function stopPreviewElement() {
  clearPreviewHighlights();
}

// 直接拾取新元素到元素库
function pickNewElement() {
  pickingForStep.value = null;
  pendingStepKind.value = null;
  startPicking("按住 Shift 点击选择元素 | ESC 退出");
}

// 获取元素匹配数量
function getMatchCount(el: PageElement): number {
  return findAllMatchingElements(el).length;
}

// 获取匹配数量的样式类
function getMatchClass(el: PageElement): string {
  const count = getMatchCount(el);
  if (count === 0) return "elp-match-none";
  if (count === 1) return "elp-match-one";
  return "elp-match-many";
}

// 获取简短的选择器显示
function getShortSelector(el: PageElement): string {
  const selector = el.selector as EnhancedSelector;
  if (selector.chain && selector.chain.length > 0) {
    const target = selector.chain[selector.chain.length - 1];
    let parts: string[] = [];
    if (target.useClass && target.className) {
      const cls = target.className.split(/\s+/)[0];
      if (cls) parts.push(`.${cls.slice(0, 20)}`);
    }
    if (target.useId && target.id) {
      parts.push(`#${target.id.slice(0, 15)}`);
    }
    if (parts.length === 0 && target.tagName) {
      parts.push(target.tagName);
    }
    return parts.join("") || "自定义";
  }
  if (selector.css) {
    return selector.css.slice(0, 30) + (selector.css.length > 30 ? "..." : "");
  }
  return "无选择器";
}

// ==================== 辅助函数 ====================
function getStepDef(kind: StepKind) {
  return STEP_DEFS.find(d => d.kind === kind);
}

function getStepDesc(step: Step): string {
  if (step.disabled) return "(已禁用)";
  
  const parts: string[] = [];
  
  // 元素信息
  if (step.elementId) {
    parts.push(`元素: ${getElementName(step.elementId)}`);
  } else if (step.selector?.css) {
    const css = step.selector.css;
    parts.push(`选择器: ${css.slice(0, 25)}${css.length > 25 ? "..." : ""}`);
  }
  
  // 根据操作类型显示详细信息
  switch (step.kind) {
    case "input":
      if (step.inputText) parts.push(`输入: "${step.inputText.slice(0, 20)}${step.inputText.length > 20 ? "..." : ""}"`);
      if (step.appendMode) parts.push("追加模式");
      break;
    case "open_page":
      if (step.url) parts.push(step.url.slice(0, 40) + (step.url.length > 40 ? "..." : ""));
      parts.push(step.openInNewTab ? "新标签" : "当前页");
      break;
    case "wait":
      if (step.waitMs) parts.push(`等待 ${step.waitMs} 秒`);
      break;
    case "scroll_page":
      if (step.scrollY) parts.push(`垂直: ${step.scrollY}px`);
      if (step.scrollX) parts.push(`水平: ${step.scrollX}px`);
      if (!step.scrollY && !step.scrollX) parts.push("(未设置滚动距离)");
      break;
    case "set_var":
      if (step.varName) parts.push(`${step.varName} = ${step.varValue || '""'}`);
      break;
    case "press_key":
      if (step.key) parts.push(`按键: ${step.key}`);
      break;
    case "hotkey":
      if (step.hotkey) parts.push(`快捷键: ${step.hotkey}`);
      break;
    case "get_text":
    case "get_value":
    case "get_html":
      if (step.outputVar) parts.push(`保存到: ${step.outputVar}`);
      break;
    case "get_attr":
      if (step.attrName) parts.push(`属性: ${step.attrName}`);
      if (step.outputVar) parts.push(`保存到: ${step.outputVar}`);
      break;
    case "run_js":
      if (step.jsCode) parts.push(`代码: ${step.jsCode.slice(0, 30)}${step.jsCode.length > 30 ? "..." : ""}`);
      break;
    case "condition":
      if (step.conditionType === "element_exists") parts.push("元素存在");
      else if (step.conditionType === "element_not_exists") parts.push("元素不存在");
      else if (step.conditionType === "var_equals") parts.push(`${step.conditionVar} == ${step.conditionValue}`);
      else if (step.conditionType === "var_not_equals") parts.push(`${step.conditionVar} != ${step.conditionValue}`);
      else if (step.conditionType === "var_contains") parts.push(`${step.conditionVar} 包含 ${step.conditionValue}`);
      else if (step.conditionType === "var_greater") parts.push(`${step.conditionVar} > ${step.conditionValue}`);
      else if (step.conditionType === "var_less") parts.push(`${step.conditionVar} < ${step.conditionValue}`);
      else if (step.condition) parts.push(`表达式: ${step.condition.slice(0, 20)}`);
      break;
    case "loop":
      if (step.loopType === "count" || !step.loopType) parts.push(`循环 ${step.loopCount || 1} 次`);
      else if (step.loopType === "while") parts.push(`条件循环: ${step.condition || ""}`);
      else if (step.loopType === "for_each") parts.push(`遍历: ${step.loopArray || ""}`);
      break;
    case "alert_handle":
      parts.push(step.alertAction === "accept" ? "确认" : "取消");
      break;
    case "switch_tab":
      if (step.tabIndex !== undefined) parts.push(`标签 ${step.tabIndex}`);
      break;
    case "clipboard_write":
      if (step.clipboardText) parts.push(`写入: "${step.clipboardText.slice(0, 15)}..."`);
      break;
    case "clipboard_read":
      if (step.outputVar) parts.push(`保存到: ${step.outputVar}`);
      break;
    case "table_add_row":
    case "table_read_cell":
    case "table_write_cell":
    case "table_read_row":
    case "table_delete_row":
    case "table_row_count":
      if (step.tableId) {
        const table = tables.value.find(t => t.id === step.tableId);
        parts.push(`表格: ${table?.name || "未知"}`);
      }
      if (step.tableRow) parts.push(`行 ${step.tableRow}`);
      if (step.tableColumn) parts.push(`列 ${step.tableColumn}`);
      break;
  }
  
  // 延迟时间（如果设置了）
  if (step.delayMs && step.delayMs > 0) {
    parts.push(`延迟: ${step.delayMs}ms`);
  }
  
  if (parts.length > 0) return parts.join(" | ");
  
  // 控制流标签不需要配置提示
  if (["condition_else", "condition_end", "loop_end", "loop_break", "loop_continue", "end_flow", "refresh", "go_back", "go_forward", "close_tab", "wait_load"].includes(step.kind)) {
    return "";
  }
  
  const def = getStepDef(step.kind);
  if (def?.needsElement && !step.elementId && !step.selector?.css) return "(需选择元素)";
  return "";
}

function isStepConfigured(step: Step): boolean {
  const def = getStepDef(step.kind);
  if (def?.needsElement && !step.elementId && !step.selector?.css) return false;
  if (step.kind === "input" && !step.inputText) return false;
  if (step.kind === "open_page" && !step.url) return false;
  if (step.kind === "set_var" && !step.varName) return false;
  return true;
}

// ==================== 日志系统（跨页面同步） ====================
function addLog(stepIndex: number, stepLabel: string, status: LogEntry["status"], message?: string, error?: string) {
  const entry: LogEntry = {
    id: genId(),
    stepIndex,
    stepLabel,
    status,
    message,
    error,
    startTime: Date.now(),
  };
  runState.value.logs.push(entry);
  
  // 同步到 storage
  syncLogsToStorage();
  
  // 自动滚动到底部
  nextTick(() => {
    if (logsContainer.value) {
      logsContainer.value.scrollTop = logsContainer.value.scrollHeight;
    }
  });
  
  return entry;
}

function updateLog(id: string, updates: Partial<LogEntry>) {
  const log = runState.value.logs.find(l => l.id === id);
  if (log) {
    Object.assign(log, updates);
    if (updates.status === "success" || updates.status === "error") {
      log.endTime = Date.now();
      log.duration = log.endTime - (log.startTime || log.endTime);
    }
    // 同步到 storage
    syncLogsToStorage();
    // 自动滚动到底部
    nextTick(() => {
      if (logsContainer.value) {
        logsContainer.value.scrollTop = logsContainer.value.scrollHeight;
      }
    });
  }
}

function clearLogs() {
  runState.value.logs = [];
  // 同步到 storage
  syncLogsToStorage();
}

// 将日志同步到 storage
let logSyncTimer: number | null = null;
function syncLogsToStorage(immediate = false) {
  if (immediate) {
    if (logSyncTimer) clearTimeout(logSyncTimer);
    chrome.storage.local.set({ [STORAGE_RUN_LOGS]: [...runState.value.logs] });
    return;
  }
  if (logSyncTimer) clearTimeout(logSyncTimer);
  logSyncTimer = window.setTimeout(() => {
    chrome.storage.local.set({ [STORAGE_RUN_LOGS]: [...runState.value.logs] });
  }, 50);
}

// 从 storage 加载日志
async function loadLogsFromStorage() {
  try {
    const result = await chrome.storage.local.get(STORAGE_RUN_LOGS);
    const logs = result[STORAGE_RUN_LOGS] as LogEntry[] | undefined;
    if (Array.isArray(logs) && logs.length > 0) {
      runState.value.logs.splice(0, runState.value.logs.length, ...logs);
    }
  } catch (e) {
    console.error("[NutRPA] 加载日志失败:", e);
  }
}

// 监听 storage 变化，实时同步日志
function setupLogSyncListener() {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local" && changes[STORAGE_RUN_LOGS]) {
      const newLogs = changes[STORAGE_RUN_LOGS].newValue as LogEntry[] | undefined;
      
      if (newLogs && Array.isArray(newLogs)) {
        const currentLen = runState.value.logs.length;
        const newLen = newLogs.length;
        const currentLastId = runState.value.logs[currentLen - 1]?.id;
        const newLastId = newLogs[newLen - 1]?.id;
        
        if (currentLen !== newLen || currentLastId !== newLastId) {
          runState.value.logs.splice(0, runState.value.logs.length, ...newLogs);
          nextTick(() => {
            if (logsContainer.value) {
              logsContainer.value.scrollTop = logsContainer.value.scrollHeight;
            }
          });
        }
      }
    }
  });
}

// ==================== 变量系统 ====================
function resolveVariables(text: string): string {
  if (!text) return text;
  return text.replace(/\{\{(\w+)\}\}/g, (_, varName) => {
    const value = runState.value.variables[varName];
    return value !== undefined ? String(value) : `{{${varName}}}`;
  });
}

function setVariable(name: string, value: any) {
  runState.value.variables[name] = value;
  addLog(-1, "变量", "success", `${name} = ${JSON.stringify(value)}`);
}

function getVariable(name: string): any {
  return runState.value.variables[name];
}

// 通过 background script 执行用户代码（绕过 CSP 限制）
async function executeUserScript(
  code: string, 
  vars: Record<string, any>, 
  setVar: (name: string, value: any) => void
): Promise<{ error?: string }> {
  try {
    const response = await chrome.runtime.sendMessage({
      type: "EXECUTE_USER_SCRIPT",
      code,
      vars
    });
    
    if (response.error) {
      return { error: response.error };
    }
    
    // 处理 setVar 的结果
    if (response.setVarResults) {
      for (const [name, value] of Object.entries(response.setVarResults)) {
        setVar(name, value);
      }
    }
    
    return {};
  } catch (e: any) {
    return { error: e.message || String(e) };
  }
}

// ==================== 流程执行 ====================

// 使用 PageElement 查找元素（支持 targetCss 和锚点）
async function waitForElementByPageElement(pageElement: PageElement, timeout = 10000): Promise<Element | null> {
  if (!pageElement.selector) return null;
  
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const matches = findAllMatchingElements(pageElement);
    if (matches.length > 0) {
      return matches[0];
    }
    await delay(200);
  }
  return null;
}

// 使用 SelectorInfo 查找元素（基础查找，不支持 targetCss 索引）
async function waitForElement(selector: SelectorInfo | undefined, timeout = 10000): Promise<Element | null> {
  if (!selector) return null;
  
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const el = queryElement(document, selector);
    if (el) return el;
    await delay(200);
  }
  return null;
}

async function waitForElementGone(selector: SelectorInfo | undefined, timeout = 10000): Promise<boolean> {
  if (!selector) return true;
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const el = queryElement(document, selector);
    if (!el) return true;
    await delay(200);
  }
  return false;
}

function waitForPageLoad(timeout = 30000): Promise<void> {
  return new Promise((resolve) => {
    if (document.readyState === "complete") {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      window.removeEventListener("load", onLoad);
      resolve();
    }, timeout);
    const onLoad = () => {
      clearTimeout(timer);
      resolve();
    };
    window.addEventListener("load", onLoad, { once: true });
  });
}

function evaluateCondition(step: Step): boolean {
  try {
    switch (step.conditionType) {
      case "element_exists": {
        const selector = step.elementId 
          ? elements.value.find(e => e.id === step.elementId)?.selector 
          : step.selector;
        return !!queryElement(document, selector!);
      }
      case "element_not_exists": {
        const selector = step.elementId 
          ? elements.value.find(e => e.id === step.elementId)?.selector 
          : step.selector;
        return !queryElement(document, selector!);
      }
      case "var_equals": {
        const varValue = getVariable(step.conditionVar || "");
        return String(varValue) === String(step.conditionValue);
      }
      case "var_not_equals": {
        const varValue = getVariable(step.conditionVar || "");
        return String(varValue) !== String(step.conditionValue);
      }
      case "var_contains": {
        const varValue = String(getVariable(step.conditionVar || ""));
        return varValue.includes(String(step.conditionValue));
      }
      case "var_greater": {
        const varValue = Number(getVariable(step.conditionVar || ""));
        return varValue > Number(step.conditionValue);
      }
      case "var_less": {
        const varValue = Number(getVariable(step.conditionVar || ""));
        return varValue < Number(step.conditionValue);
      }
      case "expression":
      default: {
        const expr = resolveVariables(step.condition || "true");
        // 使用 Function 代替 eval 稍安全一些
        const fn = new Function("vars", `with(vars) { return ${expr}; }`);
        return !!fn(runState.value.variables);
      }
    }
  } catch (e) {
    console.error("[NutRPA] 条件判断错误:", e);
    return false;
  }
}

async function executeStep(step: Step, index: number): Promise<boolean> {
  if (step.disabled) {
    addLog(index, step.label, "skipped", "步骤已禁用");
    return true;
  }

  const def = getStepDef(step.kind);
  const logEntry = addLog(index, def?.label || step.kind, "running");
  
  try {
    // 获取元素对象（如果使用元素库）
    const pageElement = step.elementId 
      ? elements.value.find(e => e.id === step.elementId) 
      : null;
    const selector = pageElement?.selector || step.selector;

    let el: Element | null = null;
    if (def?.needsElement && (pageElement || selector)) {
      const timeout = (step.waitTimeout || 10) * 1000; // 秒转毫秒
      
      // 优先使用 findAllMatchingElements（支持 targetCss 和锚点）
      if (pageElement) {
        el = await waitForElementByPageElement(pageElement, timeout);
      } else if (selector) {
        el = await waitForElement(selector, timeout);
      }
      
      if (!el) {
        const selectorDesc = pageElement?.name || selector?.css || selector?.xpath || "未知选择器";
        throw new Error("元素未找到: " + selectorDesc);
      }
    }

    // 执行操作
    switch (step.kind) {
      case "click":
        (el as HTMLElement).click();
        break;
        
      case "dblclick":
        (el as HTMLElement).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
        break;
        
      case "rightclick":
        (el as HTMLElement).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
        break;
        
      case "hover":
        (el as HTMLElement).dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
        (el as HTMLElement).dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        break;
        
      case "drag":
        if (el) {
          const targetSelector = step.targetElementId
            ? elements.value.find(e => e.id === step.targetElementId)?.selector
            : step.targetSelector;
          const targetEl = targetSelector ? await waitForElement(targetSelector) : null;
          if (targetEl) {
            // 简单模拟拖拽
            const startRect = el.getBoundingClientRect();
            const endRect = targetEl.getBoundingClientRect();
            el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: startRect.left, clientY: startRect.top }));
            await delay(100);
            document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: endRect.left, clientY: endRect.top }));
            await delay(100);
            targetEl.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: endRect.left, clientY: endRect.top }));
          }
        }
        break;
        
      case "input":
        if (el) {
          const input = el as HTMLInputElement;
          input.focus();
          await delay(100); // 等待焦点生效
          const text = resolveVariables(step.inputText ?? "");
          if (!step.appendMode) {
            input.value = "";
            input.dispatchEvent(new Event("input", { bubbles: true }));
          }
          // 逐字符输入，更真实的模拟
          for (const char of text) {
            input.value += char;
            input.dispatchEvent(new KeyboardEvent("keydown", { key: char, bubbles: true }));
            input.dispatchEvent(new KeyboardEvent("keypress", { key: char, bubbles: true }));
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new KeyboardEvent("keyup", { key: char, bubbles: true }));
            await delay(10); // 模拟打字间隔
          }
          input.dispatchEvent(new Event("change", { bubbles: true }));
          updateLog(logEntry.id, { message: `输入: "${text}"` });
        }
        break;
        
      case "clear_input":
        if (el) {
          const input = el as HTMLInputElement;
          input.value = "";
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
        break;
        
      case "press_key":
        if (step.key) {
          const activeEl = document.activeElement || document.body;
          const keyCode = getKeyCode(step.key);
          const eventInit: KeyboardEventInit = {
            key: step.key,
            code: getKeyCodeName(step.key),
            keyCode: keyCode,
            which: keyCode,
            bubbles: true,
            cancelable: true,
          };
          
          activeEl.dispatchEvent(new KeyboardEvent("keydown", eventInit));
          activeEl.dispatchEvent(new KeyboardEvent("keypress", eventInit));
          activeEl.dispatchEvent(new KeyboardEvent("keyup", eventInit));
          
          // 对于 Enter 键，尝试触发表单提交
          if (step.key === "Enter" && activeEl instanceof HTMLInputElement) {
            const form = activeEl.form;
            if (form) {
              form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
            }
          }
          
          updateLog(logEntry.id, { message: `按键: ${step.key}` });
        }
        break;
        
      case "hotkey":
        if (step.hotkey) {
          const keys = step.hotkey.split("+").map(k => k.trim().toLowerCase());
          const ctrlKey = keys.includes("ctrl") || keys.includes("control");
          const altKey = keys.includes("alt");
          const shiftKey = keys.includes("shift");
          const metaKey = keys.includes("meta") || keys.includes("cmd") || keys.includes("win");
          const mainKey = keys.find(k => !["ctrl", "control", "alt", "shift", "meta", "cmd", "win"].includes(k)) || "";
          
          const activeEl = document.activeElement || document.body;
          activeEl.dispatchEvent(new KeyboardEvent("keydown", { 
            key: mainKey, 
            ctrlKey, altKey, shiftKey, metaKey,
            bubbles: true 
          }));
          activeEl.dispatchEvent(new KeyboardEvent("keyup", { 
            key: mainKey, 
            ctrlKey, altKey, shiftKey, metaKey,
            bubbles: true 
          }));
        }
        break;
        
      case "get_text":
        if (el && step.outputVar) {
          const text = (el as HTMLElement).innerText || (el as HTMLElement).textContent || "";
          setVariable(step.outputVar, text);
          updateLog(logEntry.id, { message: `${step.outputVar} = "${text.slice(0, 50)}"` });
        }
        break;
        
      case "get_value":
        if (el && step.outputVar) {
          const value = (el as HTMLInputElement).value || "";
          setVariable(step.outputVar, value);
          updateLog(logEntry.id, { message: `${step.outputVar} = "${value}"` });
        }
        break;
        
      case "get_attr":
        if (el && step.attrName && step.outputVar) {
          const value = el.getAttribute(step.attrName) || "";
          setVariable(step.outputVar, value);
          updateLog(logEntry.id, { message: `${step.outputVar} = "${value}"` });
        }
        break;
        
      case "get_html":
        if (el && step.outputVar) {
          const html = (el as HTMLElement).innerHTML || "";
          setVariable(step.outputVar, html);
          updateLog(logEntry.id, { message: `获取了 ${html.length} 字符的HTML` });
        }
        break;
        
      case "wait":
        if (step.waitMs) {
          await delay(step.waitMs * 1000); // 秒转毫秒
        }
        break;
        
      case "wait_load":
        await waitForPageLoad((step.waitTimeout || 30) * 1000);
        await delay(500);
        break;
        
      case "wait_element":
        if (selector) {
          const found = await waitForElement(selector, (step.waitTimeout || 30) * 1000);
          if (!found) {
            throw new Error("等待元素超时");
          }
        }
        break;
        
      case "wait_element_gone":
        if (selector) {
          const gone = await waitForElementGone(selector, (step.waitTimeout || 30) * 1000);
          if (!gone) {
            throw new Error("等待元素消失超时");
          }
        }
        break;
        
      case "scroll_page":
        window.scrollBy(step.scrollX || 0, step.scrollY || 300);
        break;
        
      case "scroll_to_element":
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          await delay(500);
        }
        break;
        
      case "refresh":
        updateLog(logEntry.id, { status: "success", message: "刷新页面" });
        location.reload();
        return false;
        
      case "go_back":
        history.back();
        await delay(500);
        break;
        
      case "go_forward":
        history.forward();
        await delay(500);
        break;
        
      case "open_page":
        if (step.url) {
          const url = resolveVariables(step.url);
          const nextIndex = index + 1;
          
          if (step.openInNewTab) {
            // 新标签页打开 - 保存状态让新页面继续执行
            updateLog(logEntry.id, { status: "success", message: `在新标签打开 ${url}` });
            // 立即同步日志到 storage（跨页面同步）
            syncLogsToStorage(true);
            if (nextIndex < steps.value.length) {
              // 标记正在跨页面导航，防止 runFlow 的 finally 清除状态
              pendingNavigation.value = true;
              await savePendingExecution(nextIndex);
              // 等待一点确保状态保存完成
              await delay(300);
            }
            // 打开新标签并聚焦
            const newWin = window.open(url, "_blank");
            if (newWin) {
              newWin.focus();
            }
            // 当前页面停止执行（不显示"流程结束"）
            return false;
          } else {
            // 当前页面导航 - 保存状态
            updateLog(logEntry.id, { status: "success", message: `跳转到 ${url}` });
            if (nextIndex < steps.value.length) {
              // 标记正在跨页面导航
              pendingNavigation.value = true;
              await savePendingExecution(nextIndex);
            }
            // 延迟一点确保状态保存完成
            await delay(300);
            location.href = url;
            return false;
          }
        }
        break;
        
      case "close_tab":
        updateLog(logEntry.id, { status: "success", message: "关闭标签页" });
        // 立即同步日志（关闭前必须同步完成）
        syncLogsToStorage(true);
        // 等待一点时间确保同步完成
        await delay(100);
        window.close();
        return false;
        
      case "alert_handle":
        // 需要在页面加载前设置，这里只是占位
        updateLog(logEntry.id, { message: "弹窗处理需要提前配置" });
        break;
        
      case "set_var":
        if (step.varName) {
          const value = resolveVariables(step.varValue || "");
          setVariable(step.varName, value);
        }
        break;
        
      case "condition": {
        const condResult = evaluateCondition(step);
        updateLog(logEntry.id, { message: `条件: ${condResult ? '满足' : '不满足'}` });
        // 存储条件结果用于后续的 else 和 end 判断
        runState.value.conditionStack = runState.value.conditionStack || [];
        runState.value.conditionStack.push({ result: condResult, stepId: step.id });
        if (!condResult) {
          // 条件不满足，跳到 condition_else 或 condition_end
          runState.value.skipUntil = "condition_else_or_end";
          runState.value.skipDepth = 1;
        }
        break;
      }
      
      case "condition_else": {
        const condStack = runState.value.conditionStack || [];
        const lastCond = condStack[condStack.length - 1];
        if (lastCond?.result) {
          // 条件为真时执行了 then 分支，跳过 else 分支到 condition_end
          runState.value.skipUntil = "condition_end";
          runState.value.skipDepth = 1;
        }
        updateLog(logEntry.id, { message: "否则分支" });
        break;
      }
      
      case "condition_end": {
        const condStack = runState.value.conditionStack || [];
        condStack.pop();
        updateLog(logEntry.id, { message: "条件结束" });
        break;
      }
      
      case "loop": {
        // 初始化或继续循环
        runState.value.loopStack = runState.value.loopStack || [];
        const existingLoop = runState.value.loopStack.find(l => l.stepId === step.id);
        if (!existingLoop) {
          // 新循环
          const loopCount = step.loopCount || 1;
          runState.value.loopStack.push({ stepId: step.id, currentIter: 0, maxIter: loopCount, stepIndex: index });
          updateLog(logEntry.id, { message: `循环开始 (共 ${loopCount} 次)` });
        } else {
          updateLog(logEntry.id, { message: `循环第 ${existingLoop.currentIter + 1} 次` });
        }
        break;
      }
      
      case "loop_end": {
        const loopStack = runState.value.loopStack || [];
        const currentLoop = loopStack[loopStack.length - 1];
        if (currentLoop) {
          currentLoop.currentIter++;
          if (currentLoop.currentIter < currentLoop.maxIter) {
            // 继续循环，返回到循环开始
            runState.value.jumpToIndex = currentLoop.stepIndex;
            updateLog(logEntry.id, { message: `继续循环 (${currentLoop.currentIter}/${currentLoop.maxIter})` });
          } else {
            // 循环结束
            loopStack.pop();
            updateLog(logEntry.id, { message: "循环结束" });
          }
        }
        break;
      }
        
      case "loop_break": {
        const loopStack = runState.value.loopStack || [];
        if (loopStack.length > 0) {
          loopStack.pop();
          // 跳到对应的 loop_end 之后
          runState.value.skipUntil = "loop_end";
          runState.value.skipDepth = 1;
          updateLog(logEntry.id, { message: "跳出循环" });
        }
        break;
      }
        
      case "loop_continue": {
        const loopStack = runState.value.loopStack || [];
        const currentLoop = loopStack[loopStack.length - 1];
        if (currentLoop) {
          // 跳到 loop_end（会触发循环继续判断）
          runState.value.skipUntil = "loop_end_continue";
          runState.value.skipDepth = 1;
          updateLog(logEntry.id, { message: "继续下一次循环" });
        }
        break;
      }
        
      case "end_flow":
        updateLog(logEntry.id, { status: "success", message: "流程结束" });
        return false;
        
      case "run_js":
        if (step.jsCode) {
          const code = resolveVariables(step.jsCode);
          try {
            // 通过注入 script 标签绕过 CSP 限制
            const result = await executeUserScript(code, runState.value.variables, setVariable);
            if (result.error) {
              throw new Error(result.error);
            }
          } catch (e: any) {
            throw new Error("JS执行错误: " + e.message);
          }
        }
        break;
        
      case "screenshot":
        // 使用 html2canvas 或 chrome API
        updateLog(logEntry.id, { message: "截图功能需要额外依赖" });
        break;
        
      case "clipboard_read":
        if (step.outputVar) {
          try {
            const text = await navigator.clipboard.readText();
            setVariable(step.outputVar, text);
            updateLog(logEntry.id, { message: `读取剪贴板: ${text.slice(0, 30)}` });
          } catch {
            throw new Error("无法读取剪贴板");
          }
        }
        break;
        
      case "clipboard_write":
        if (step.clipboardText) {
          const text = resolveVariables(step.clipboardText);
          try {
            await navigator.clipboard.writeText(text);
            updateLog(logEntry.id, { message: `写入剪贴板: ${text.slice(0, 30)}` });
          } catch {
            throw new Error("无法写入剪贴板");
          }
        }
        break;
        
      // 表格操作
      case "table_add_row": {
        const table = tables.value.find(t => t.id === step.tableId);
        if (!table) throw new Error("未选择表格");
        const row: Record<string, any> = {};
        if (step.tableRowSource === "variable" && step.tableRowVar) {
          const data = getVariable(step.tableRowVar);
          if (typeof data === "object") Object.assign(row, data);
        }
        table.columns.forEach(col => {
          if (row[col.key] === undefined) row[col.key] = "";
        });
        table.rows.push(row);
        saveTables();
        updateLog(logEntry.id, { message: `添加行到表格「${table.name}」` });
        break;
      }
      case "table_read_cell": {
        const table = tables.value.find(t => t.id === step.tableId);
        if (!table) throw new Error("未选择表格");
        const rowIdx = (step.tableRow || 1) - 1;
        if (rowIdx < 0 || rowIdx >= table.rows.length) throw new Error("行号超出范围");
        const value = table.rows[rowIdx][step.tableColumn || ""] || "";
        if (step.varName) setVariable(step.varName, value);
        updateLog(logEntry.id, { message: `读取单元格: ${value}` });
        break;
      }
      case "table_write_cell": {
        const table = tables.value.find(t => t.id === step.tableId);
        if (!table) throw new Error("未选择表格");
        const rowIdx = (step.tableRow || 1) - 1;
        if (rowIdx < 0 || rowIdx >= table.rows.length) throw new Error("行号超出范围");
        const value = resolveVariables(step.tableValue || "");
        table.rows[rowIdx][step.tableColumn || ""] = value;
        saveTables();
        updateLog(logEntry.id, { message: `写入单元格: ${value}` });
        break;
      }
      case "table_read_row": {
        const table = tables.value.find(t => t.id === step.tableId);
        if (!table) throw new Error("未选择表格");
        const rowIdx = (step.tableRow || 1) - 1;
        if (rowIdx < 0 || rowIdx >= table.rows.length) throw new Error("行号超出范围");
        const rowData = { ...table.rows[rowIdx] };
        if (step.varName) setVariable(step.varName, rowData);
        updateLog(logEntry.id, { message: `读取行 ${rowIdx + 1}` });
        break;
      }
      case "table_delete_row": {
        const table = tables.value.find(t => t.id === step.tableId);
        if (!table) throw new Error("未选择表格");
        const rowIdx = (step.tableRow || 1) - 1;
        if (rowIdx < 0 || rowIdx >= table.rows.length) throw new Error("行号超出范围");
        table.rows.splice(rowIdx, 1);
        saveTables();
        updateLog(logEntry.id, { message: `删除行 ${rowIdx + 1}` });
        break;
      }
      case "table_row_count": {
        const table = tables.value.find(t => t.id === step.tableId);
        if (!table) throw new Error("未选择表格");
        const count = table.rows.length;
        if (step.varName) setVariable(step.varName, count);
        updateLog(logEntry.id, { message: `表格行数: ${count}` });
        break;
      }
    }

    updateLog(logEntry.id, { status: "success" });
    
    // 执行后延迟（秒转毫秒）
    if (step.delayAfter && step.delayAfter > 0) {
      await delay(step.delayAfter * 1000);
    }
    
    return true;
  } catch (e: any) {
    const errorMsg = e.message || String(e);
    updateLog(logEntry.id, { status: "error", error: errorMsg });
    
    // 错误处理 - 默认是停止
    const handling = step.errorHandling || { onError: "stop" };
    
    if (handling.onError === "retry" && handling.retryCount && handling.retryCount > 0) {
      // 重试逻辑
      for (let i = 0; i < handling.retryCount; i++) {
        await delay((handling.retryInterval || 1) * 1000);
        addLog(index, `${step.label} (重试 ${i + 1})`, "running");
        try {
          // 递归调用但不再重试
          const retryStep = { ...step, errorHandling: { onError: "stop" as const } };
          const success = await executeStep(retryStep, index);
          if (success) return true;
        } catch {
          continue;
        }
      }
      // 重试用完了，抛出错误
      throw e;
    } else if (handling.onError === "continue") {
      // 明确配置为继续执行
      return true;
    } else {
      // 默认停止（stop 或未配置）
      throw e;
    }
    
    return true;
  }
}

async function runFlow() {
  if (runState.value.isRunning) return;
  if (!steps.value.length) {
    showStatus("⚠️ 没有可执行的步骤，请先添加操作");
    setTimeout(clearStatus, 3000);
    return;
  }

  // 检查未配置的步骤，阻止运行
  if (unconfiguredSteps.value.length > 0) {
    const firstBad = unconfiguredSteps.value[0];
    const idx = steps.value.findIndex(s => s.id === firstBad.id);
    const def = getStepDef(firstBad.kind);
    
    // 高亮并滚动到问题步骤
    highlightProblemStep(firstBad.id);
    
    showStatus(`❌ 第 ${idx + 1} 步「${def?.label}」未配置完整，请先完成配置`);
    
    // 打开编辑面板
    setTimeout(() => {
      editStep(firstBad);
    }, 500);
    
    return; // 阻止运行
  }

  runState.value.isRunning = true;
  runState.value.isPaused = false;
  runState.value.currentStepIndex = 0;
  runState.value.variables = {};
  runState.value.startTime = Date.now();
  runState.value.loopStack = [];
  runState.value.conditionStack = [];
  runState.value.skipUntil = null;
  runState.value.skipDepth = 0;
  runState.value.jumpToIndex = -1;
  clearLogs();
  showLogs.value = true;

  addLog(-1, "流程开始", "success", `开始执行「${flowName.value}」，共 ${steps.value.length} 步`);

  try {
    let i = 0;
    while (i < steps.value.length) {
      if (!runState.value.isRunning) break;
      
      while (runState.value.isPaused) {
        await delay(100);
        if (!runState.value.isRunning) break;
      }
      
      const step = steps.value[i];
      
      // 处理跳过逻辑
      if (runState.value.skipUntil) {
        let shouldSkip = true;
        
        if (runState.value.skipUntil === "condition_else_or_end") {
          if (step.kind === "condition_else" || step.kind === "condition_end") {
            runState.value.skipDepth--;
            if (runState.value.skipDepth <= 0) {
              runState.value.skipUntil = null;
              shouldSkip = false;
            }
          } else if (step.kind === "condition") {
            runState.value.skipDepth++;
          }
        } else if (runState.value.skipUntil === "condition_end") {
          if (step.kind === "condition_end") {
            runState.value.skipDepth--;
            if (runState.value.skipDepth <= 0) {
              runState.value.skipUntil = null;
              shouldSkip = false;
            }
          } else if (step.kind === "condition") {
            runState.value.skipDepth++;
          }
        } else if (runState.value.skipUntil === "loop_end" || runState.value.skipUntil === "loop_end_continue") {
          if (step.kind === "loop_end") {
            runState.value.skipDepth--;
            if (runState.value.skipDepth <= 0) {
              const continueLoop = runState.value.skipUntil === "loop_end_continue";
              runState.value.skipUntil = null;
              shouldSkip = !continueLoop; // continue 时执行 loop_end
            }
          } else if (step.kind === "loop") {
            runState.value.skipDepth++;
          }
        }
        
        if (shouldSkip) {
          i++;
          continue;
        }
      }
      
      runState.value.currentStepIndex = i;
      const shouldContinue = await executeStep(step, i);
      
      if (!shouldContinue) break;
      
      // 处理跳转（循环回跳）
      if (runState.value.jumpToIndex >= 0) {
        i = runState.value.jumpToIndex;
        runState.value.jumpToIndex = -1;
      } else {
        i++;
      }
    }

    // 只有在不是跨页面导航时才显示"流程结束"
    if (!pendingNavigation.value) {
      const duration = Date.now() - (runState.value.startTime || Date.now());
      const successCount = runState.value.logs.filter(l => l.status === "success").length;
      const errorCount = runState.value.logs.filter(l => l.status === "error").length;
      addLog(-1, "流程结束", "success", `完成！成功 ${successCount} 步，失败 ${errorCount} 步，耗时 ${duration}ms`);
      // 立即同步最终日志
      syncLogsToStorage(true);
    }
  } catch (e: any) {
    addLog(-1, "流程错误", "error", undefined, e.message || String(e));
  } finally {
    runState.value.isRunning = false;
    runState.value.currentStepIndex = -1;
    runState.value.loopStack = [];
    runState.value.conditionStack = [];
    // 只有在不是跨页面导航时才清除待执行状态
    if (!pendingNavigation.value) {
      clearPendingExecution();
    }
    pendingNavigation.value = false;
  }
}

function pauseFlow() {
  runState.value.isPaused = true;
  showStatus("⏸️ 流程已暂停");
}

function resumeFlow() {
  runState.value.isPaused = false;
  clearStatus();
}

function stopFlow() {
  runState.value.isRunning = false;
  runState.value.isPaused = false;
  clearPendingExecution(); // 停止时清除待执行状态
  showStatus("⏹️ 流程已停止");
  setTimeout(clearStatus, 2000);
}

function delay(ms: number) {
  return new Promise(r => setTimeout(r, ms));
}

async function closeEditor() {
  // 清除编辑器状态，这样刷新页面不会自动打开
  await clearEditorState();
  props.onClose?.();
}

// ==================== 拖放处理 ====================
function onOpDragStart(e: DragEvent, kind: StepKind) {
  e.dataTransfer?.setData("text/plain", kind);
  e.dataTransfer?.setData("source", "op");
  draggingFromOp.value = true;
}

function onOpDragEnd() {
  draggingFromOp.value = false;
  dragOverIndex.value = null;
}

function onElDragStart(e: DragEvent, el: PageElement) {
  e.dataTransfer?.setData("text/plain", el.id);
  e.dataTransfer?.setData("source", "element");
}

function onCanvasDragOver(e: DragEvent) {
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
}

function onCanvasDrop(e: DragEvent) {
  e.preventDefault();
  const source = e.dataTransfer?.getData("source");
  const data = e.dataTransfer?.getData("text/plain");
  
  // 只有在没有拖到步骤上时才添加到末尾（否则由 onStepDrop 处理）
  if (source === "op" && data && dragOverIndex.value === null) {
    const kind = data as StepKind;
    if (STEP_DEFS.some(d => d.kind === kind)) {
      addStep(kind);
    }
  } else if (source === "element" && data) {
    const el = elements.value.find(e => e.id === data);
    if (el) {
      addStep("click", el.id, undefined, true);
    }
  }
  
  draggingFromOp.value = false;
  dragOverIndex.value = null;
  dropPosition.value = null;
}

function onStepDragStart(e: DragEvent, index: number) {
  draggingStepIndex.value = index;
  draggingFromOp.value = false;
  if (e.dataTransfer) {
    e.dataTransfer.setData("text/plain", `step:${index}`);
    e.dataTransfer.effectAllowed = "move";
  }
}

function onStepDragOver(e: DragEvent, index: number) {
  e.preventDefault();
  e.stopPropagation();
  
  const target = e.currentTarget as HTMLElement;
  const rect = target.getBoundingClientRect();
  const midY = rect.top + rect.height / 2;
  
  // 判断鼠标在元素的上半部分还是下半部分
  const isAbove = e.clientY < midY;
  
  // 内部拖拽排序
  if (draggingStepIndex.value !== null && !draggingFromOp.value) {
    const fromIdx = draggingStepIndex.value;
    // 计算实际插入位置
    let insertIdx = isAbove ? index : index + 1;
    // 如果拖到自己或自己的下一个位置，不显示指示器
    if (insertIdx === fromIdx || insertIdx === fromIdx + 1) {
      dragOverIndex.value = null;
      dropPosition.value = null;
      return;
    }
    dragOverIndex.value = index;
    dropPosition.value = isAbove ? 'before' : 'after';
  } 
  // 从操作库拖入
  else if (draggingFromOp.value) {
    dragOverIndex.value = index;
    dropPosition.value = isAbove ? 'before' : 'after';
  }
}

function onStepDragLeave(e: DragEvent) {
  const relatedTarget = e.relatedTarget as HTMLElement | null;
  if (relatedTarget && (e.currentTarget as HTMLElement)?.contains(relatedTarget)) {
    return;
  }
  dragOverIndex.value = null;
  dropPosition.value = null;
}

function onStepDrop(e: DragEvent, targetIndex: number) {
  e.preventDefault();
  e.stopPropagation();
  
  const data = e.dataTransfer?.getData("text/plain") || "";
  
  // 计算实际插入位置
  const insertAt = dropPosition.value === 'after' ? targetIndex + 1 : targetIndex;
  
  // 步骤内部排序
  if (draggingStepIndex.value !== null && !draggingFromOp.value) {
    const fromIdx = draggingStepIndex.value;
    
    // 多选拖拽
    if (selectedStepIds.value.size > 1 && selectedStepIds.value.has(steps.value[fromIdx]?.id)) {
      // 获取选中的步骤（保持原顺序）
      const selectedSteps = steps.value.filter(s => selectedStepIds.value.has(s.id));
      // 移除选中的步骤
      const remaining = steps.value.filter(s => !selectedStepIds.value.has(s.id));
      
      // 计算在移除后数组中的插入位置
      let adjustedInsertIdx = insertAt;
      for (let i = 0; i < insertAt && i < steps.value.length; i++) {
        if (selectedStepIds.value.has(steps.value[i].id)) {
          adjustedInsertIdx--;
        }
      }
      adjustedInsertIdx = Math.max(0, Math.min(adjustedInsertIdx, remaining.length));
      
      // 插入选中的步骤
      remaining.splice(adjustedInsertIdx, 0, ...selectedSteps);
      steps.value = remaining;
      recalculateIndents();
      saveFlow();
    }
    // 单个拖拽
    else {
      // 计算实际插入位置
      let actualInsertIdx = insertAt;
      if (fromIdx < insertAt) {
        actualInsertIdx--; // 删除元素后，后面的索引会前移
      }
      
      if (actualInsertIdx !== fromIdx) {
        const arr = [...steps.value];
        const [moved] = arr.splice(fromIdx, 1);
        arr.splice(actualInsertIdx, 0, moved);
        steps.value = arr;
        recalculateIndents();
        saveFlow();
      }
    }
  } 
  // 从操作库拖入
  else if (draggingFromOp.value && data) {
    const kind = data as StepKind;
    if (STEP_DEFS.some(d => d.kind === kind)) {
      addStepAt(kind, insertAt);
    }
  }
  
  draggingStepIndex.value = null;
  dragOverIndex.value = null;
  dropPosition.value = null;
  draggingFromOp.value = false;
}

function onStepDragEnd() {
  draggingStepIndex.value = null;
  dragOverIndex.value = null;
  dropPosition.value = null;
}

// ==================== 快捷键操作 ====================
function copySelectedSteps() {
  if (selectedStepIds.value.size === 0) return;
  // 复制选中的步骤（深拷贝）
  clipboardSteps.value = steps.value
    .filter(s => selectedStepIds.value.has(s.id))
    .map(s => ({ ...s }));
  showStatus(`已复制 ${clipboardSteps.value.length} 个步骤`);
  setTimeout(clearStatus, 1500);
}

function pasteSteps() {
  if (clipboardSteps.value.length === 0) return;
  // 找到插入位置（在最后一个选中的步骤后面，或末尾）
  let insertIdx = steps.value.length;
  if (selectedStepIds.value.size > 0) {
    const lastSelectedIdx = steps.value.findIndex(s => 
      selectedStepIds.value.has(s.id) && 
      !steps.value.slice(steps.value.indexOf(s) + 1).some(ns => selectedStepIds.value.has(ns.id))
    );
    if (lastSelectedIdx >= 0) insertIdx = lastSelectedIdx + 1;
  }
  
  // 生成新 ID 并插入
  const newSteps = clipboardSteps.value.map(s => ({
    ...s,
    id: genId(),
  }));
  steps.value.splice(insertIdx, 0, ...newSteps);
  
  // 选中粘贴的步骤
  selectedStepIds.value.clear();
  newSteps.forEach(s => selectedStepIds.value.add(s.id));
  
  recalculateIndents();
  saveFlow();
  showStatus(`已粘贴 ${newSteps.length} 个步骤`);
  setTimeout(clearStatus, 1500);
}

function deleteSelectedSteps() {
  if (selectedStepIds.value.size === 0) return;
  const count = selectedStepIds.value.size;
  steps.value = steps.value.filter(s => !selectedStepIds.value.has(s.id));
  selectedStepIds.value.clear();
  lastSelectedIndex.value = -1;
  recalculateIndents();
  saveFlow();
  showStatus(`已删除 ${count} 个步骤`);
  setTimeout(clearStatus, 1500);
}

// 清除步骤选中状态
function clearStepSelection() {
  selectedStepIds.value.clear();
  lastSelectedIndex.value = -1;
}

// ==================== 右键菜单 ====================
function onStepContextMenu(e: MouseEvent, step: Step, idx: number) {
  e.preventDefault();
  e.stopPropagation();
  
  // 如果右键的步骤不在选中列表中，则只选中这一个
  if (!selectedStepIds.value.has(step.id)) {
    selectedStepIds.value.clear();
    selectedStepIds.value.add(step.id);
    lastSelectedIndex.value = idx;
  }
  
  contextMenu.value = {
    show: true,
    x: e.clientX,
    y: e.clientY,
    type: 'step',
    stepId: step.id,
    stepIndex: idx
  };
}

function onCanvasContextMenu(e: MouseEvent) {
  e.preventDefault();
  contextMenu.value = {
    show: true,
    x: e.clientX,
    y: e.clientY,
    type: 'canvas'
  };
}

function closeContextMenu() {
  contextMenu.value.show = false;
}

function contextMenuCopy() {
  copySelectedSteps();
  closeContextMenu();
}

function contextMenuPaste() {
  pasteSteps();
  closeContextMenu();
}

function contextMenuPasteAt(idx: number) {
  if (clipboardSteps.value.length === 0) return;
  
  const newSteps = clipboardSteps.value.map(s => ({
    ...s,
    id: genId(),
  }));
  steps.value.splice(idx + 1, 0, ...newSteps);
  
  selectedStepIds.value.clear();
  newSteps.forEach(s => selectedStepIds.value.add(s.id));
  
  recalculateIndents();
  saveFlow();
  showStatus(`已粘贴 ${newSteps.length} 个步骤`);
  setTimeout(clearStatus, 1500);
  closeContextMenu();
}

function contextMenuDuplicate() {
  if (selectedStepIds.value.size === 0) return;
  
  // 找到最后一个选中步骤的位置
  let lastIdx = -1;
  const selectedSteps: Step[] = [];
  steps.value.forEach((s, i) => {
    if (selectedStepIds.value.has(s.id)) {
      lastIdx = i;
      selectedSteps.push({ ...s, id: genId(), label: s.label + " (复制)" });
    }
  });
  
  if (lastIdx >= 0 && selectedSteps.length > 0) {
    steps.value.splice(lastIdx + 1, 0, ...selectedSteps);
    selectedStepIds.value.clear();
    selectedSteps.forEach(s => selectedStepIds.value.add(s.id));
    recalculateIndents();
    saveFlow();
    showStatus(`已复制 ${selectedSteps.length} 个步骤`);
    setTimeout(clearStatus, 1500);
  }
  closeContextMenu();
}

function contextMenuDelete() {
  deleteSelectedSteps();
  closeContextMenu();
}

function contextMenuToggleDisabled() {
  selectedStepIds.value.forEach(id => {
    const step = steps.value.find(s => s.id === id);
    if (step) step.disabled = !step.disabled;
  });
  saveFlow();
  closeContextMenu();
}

function contextMenuEdit() {
  if (contextMenu.value.stepId) {
    const step = steps.value.find(s => s.id === contextMenu.value.stepId);
    if (step) editStep(step);
  }
  closeContextMenu();
}

async function contextMenuRunFromHere() {
  if (contextMenu.value.stepIndex !== undefined) {
    const startIdx = contextMenu.value.stepIndex;
    closeContextMenu();
    
    // 从指定步骤开始执行
    if (runState.value.isRunning) return;
    if (!steps.value.length) return;
    
    runState.value.isRunning = true;
    runState.value.isPaused = false;
    runState.value.currentStepIndex = startIdx;
    runState.value.variables = {};
    runState.value.startTime = Date.now();
    runState.value.loopStack = [];
    runState.value.conditionStack = [];
    runState.value.skipUntil = null;
    runState.value.skipDepth = 0;
    runState.value.jumpToIndex = -1;
    clearLogs();
    showLogs.value = true;
    
    addLog(-1, "流程开始", "success", `从第 ${startIdx + 1} 步开始执行「${flowName.value}」`);
    
    try {
      await resumeFlowFromIndex(startIdx);
    } finally {
      if (!pendingNavigation.value) {
        runState.value.isRunning = false;
        runState.value.currentStepIndex = -1;
      }
    }
  } else {
    closeContextMenu();
  }
}

function contextMenuAddStep(kind: StepKind) {
  if (contextMenu.value.type === 'step' && contextMenu.value.stepIndex !== undefined) {
    addStepAt(kind, contextMenu.value.stepIndex + 1);
  } else {
    addStep(kind);
  }
  closeContextMenu();
}

// ==================== 键盘事件 ====================
function onKeyDown(e: KeyboardEvent) {
  // 如果焦点在输入框中，不处理快捷键（除了 Escape）
  const target = e.target as HTMLElement;
  const isInputting = target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable;
  
  // ESC 键
  if (e.key === "Escape") {
    if (picking.value) {
      cancelPicking();
      e.preventDefault();
    } else if (editingStep.value) {
      cancelStepEdit();
      e.preventDefault();
    }
    return;
  }
  
  // 以下快捷键在输入框中不生效
  if (isInputting) return;
  
  // 确保编辑器打开且在流程页面
  if (currentPage.value !== "flow") return;
  
  // Delete/Backspace - 删除选中的步骤
  if ((e.key === "Delete" || e.key === "Backspace") && selectedStepIds.value.size > 0) {
    deleteSelectedSteps();
    e.preventDefault();
    return;
  }
  
  // Ctrl/Cmd + C - 复制
  // 如果用户选中了文本，让浏览器执行默认复制行为
  const selection = window.getSelection();
  const hasTextSelection = selection && selection.toString().trim().length > 0;
  if ((e.ctrlKey || e.metaKey) && e.key === "c" && selectedStepIds.value.size > 0 && !hasTextSelection) {
    copySelectedSteps();
    e.preventDefault();
    return;
  }
  
  // Ctrl/Cmd + V - 粘贴
  if ((e.ctrlKey || e.metaKey) && e.key === "v" && clipboardSteps.value.length > 0) {
    pasteSteps();
    e.preventDefault();
    return;
  }
  
  // Ctrl/Cmd + X - 剪切
  if ((e.ctrlKey || e.metaKey) && e.key === "x" && selectedStepIds.value.size > 0) {
    copySelectedSteps();
    deleteSelectedSteps();
    e.preventDefault();
    return;
  }
  
  // Ctrl/Cmd + A - 全选
  if ((e.ctrlKey || e.metaKey) && e.key === "a") {
    selectedStepIds.value.clear();
    steps.value.forEach(s => selectedStepIds.value.add(s.id));
    e.preventDefault();
    return;
  }
}

// 阻止编辑器内的键盘事件冒泡到网页（防止被网页劫持）
function onEditorKeyDown(e: KeyboardEvent) {
  // 阻止事件冒泡到网页
  e.stopPropagation();
  
  // 如果正在输入框中，不处理快捷键
  const target = e.target as HTMLElement;
  const isInputting = target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable;
  
  // ESC 键特殊处理
  if (e.key === "Escape") {
    if (picking.value) {
      cancelPicking();
      e.preventDefault();
    } else if (editingStep.value) {
      cancelStepEdit();
      e.preventDefault();
    }
    return;
  }
  
  // 以下快捷键在输入框中不生效
  if (isInputting) return;
  
  // Delete/Backspace - 删除选中的步骤
  if ((e.key === "Delete" || e.key === "Backspace") && selectedStepIds.value.size > 0) {
    deleteSelectedSteps();
    e.preventDefault();
    return;
  }
  
  // Ctrl/Cmd + C - 复制
  if ((e.ctrlKey || e.metaKey) && e.key === "c") {
    copySelectedSteps();
    e.preventDefault();
    return;
  }
  
  // Ctrl/Cmd + V - 粘贴
  if ((e.ctrlKey || e.metaKey) && e.key === "v") {
    pasteSteps();
    e.preventDefault();
    return;
  }
  
  // Ctrl/Cmd + X - 剪切
  if ((e.ctrlKey || e.metaKey) && e.key === "x" && selectedStepIds.value.size > 0) {
    copySelectedSteps();
    deleteSelectedSteps();
    e.preventDefault();
    return;
  }
  
  // Ctrl/Cmd + A - 全选
  if ((e.ctrlKey || e.metaKey) && e.key === "a" && currentPage.value === "flow") {
    selectedStepIds.value.clear();
    steps.value.forEach(s => selectedStepIds.value.add(s.id));
    e.preventDefault();
    return;
  }
}

// ==================== 编辑器状态持久化 ====================
// 保存编辑器打开状态（跨页面保持）
async function saveEditorState() {
  // 构建当前流程的完整状态
  const currentFlow: Flow | null = flow.value ? {
    ...flow.value,
    name: flowName.value,
    steps: [...steps.value],
    elements: [...elements.value],
    variables: [...variables.value],
    updatedAt: Date.now(),
  } : null;
  
  const state: EditorState = {
    isOpen: true,
    flowId: flow.value?.id || null,
    expanded: expanded.value,
    flow: currentFlow,
    currentPage: currentPage.value,
  };
  await chrome.storage.local.set({ [STORAGE_EDITOR_STATE]: state });
}

// 清除编辑器状态（关闭编辑器时）
async function clearEditorState() {
  await chrome.storage.local.remove(STORAGE_EDITOR_STATE);
}

// ==================== 跨页面执行 ====================
// 保存待执行状态（用于页面导航后继续）
async function savePendingExecution(nextStepIndex: number) {
  if (!flow.value) return;
  
  const pending: PendingExecution = {
    flowId: flow.value.id,
    flow: {
      ...flow.value,
      steps: [...steps.value],
      elements: [...elements.value],
    },
    nextStepIndex,
    variables: { ...runState.value.variables },
    logs: [...runState.value.logs],
    startTime: runState.value.startTime || Date.now(),
  };
  
  // 同时保存编辑器状态，确保新页面会打开编辑器
  await Promise.all([
    chrome.storage.local.set({ [STORAGE_PENDING_EXECUTION]: pending }),
    saveEditorState(),
  ]);
}

// 清除待执行状态
async function clearPendingExecution() {
  await chrome.storage.local.remove(STORAGE_PENDING_EXECUTION);
}

// 检查并恢复待执行流程
async function checkAndResumePendingExecution() {
  try {
    const result = await chrome.storage.local.get(STORAGE_PENDING_EXECUTION);
    const pending = result[STORAGE_PENDING_EXECUTION] as PendingExecution | undefined;
    
    if (!pending) return;
    
    // 恢复流程状态
    flow.value = pending.flow;
    flowName.value = pending.flow.name;
    steps.value = Array.isArray(pending.flow.steps) ? [...pending.flow.steps] : [];
    elements.value = Array.isArray(pending.flow.elements) ? [...pending.flow.elements] : [];
    variables.value = Array.isArray(pending.flow.variables) ? [...pending.flow.variables] : [];
    
    // 恢复运行状态
    runState.value.variables = { ...pending.variables };
    runState.value.logs = [...pending.logs];
    runState.value.startTime = pending.startTime;
    runState.value.isRunning = true;
    runState.value.isPaused = false;
    runState.value.currentStepIndex = pending.nextStepIndex;
    
    // 展开面板并显示日志
    expanded.value = true;
    showLogs.value = true;
    
    // 清除待执行状态
    await clearPendingExecution();
    
    // 等待页面稳定后继续执行
    addLog(-1, "页面导航", "success", `页面已加载，继续执行流程...`);
    
    // 等待一小段时间让页面完全加载
    await delay(500);
    
    // 继续执行剩余步骤
    resumeFlowFromIndex(pending.nextStepIndex);
  } catch (err) {
    console.error("[NutRPA] 恢复流程执行失败:", err);
  }
}

// 从指定索引继续执行流程
async function resumeFlowFromIndex(startIndex: number) {
  try {
    for (let i = startIndex; i < steps.value.length; i++) {
      if (!runState.value.isRunning) break;
      
      while (runState.value.isPaused) {
        await delay(100);
        if (!runState.value.isRunning) break;
      }
      
      runState.value.currentStepIndex = i;
      const step = steps.value[i];
      const shouldContinue = await executeStep(step, i);
      
      if (!shouldContinue) break;
    }
  } catch (err: any) {
    addLog(-1, "执行错误", "error", err?.message || "未知错误");
  } finally {
    runState.value.isRunning = false;
    runState.value.currentStepIndex = -1;
    addLog(-1, "流程结束", "success", `执行完毕，耗时 ${((Date.now() - (runState.value.startTime || Date.now())) / 1000).toFixed(1)}s`);
    // 立即同步最终日志
    syncLogsToStorage(true);
  }
}

// 页面可见性变化时刷新日志（用于跨页面同步）
function onVisibilityChange() {
  if (document.visibilityState === "visible") {
    loadLogsFromStorage();
  }
}

// ==================== Modal 拖动功能 ====================
function onModalHeaderMouseDown(e: MouseEvent, modalId: string) {
  if ((e.target as HTMLElement).tagName === "BUTTON") return;
  
  const modalEl = (e.target as HTMLElement).closest(".modal-content") as HTMLElement;
  if (!modalEl) return;
  
  const rect = modalEl.getBoundingClientRect();
  modalDrag.value = {
    active: true,
    modalId,
    offsetX: e.clientX - rect.left,
    offsetY: e.clientY - rect.top,
    positions: modalDrag.value.positions
  };
  
  // 初始化位置（如果还没有）
  if (!modalDrag.value.positions[modalId]) {
    modalDrag.value.positions[modalId] = {
      x: rect.left,
      y: rect.top
    };
  }
  
  e.preventDefault();
}

function onModalMouseMove(e: MouseEvent) {
  if (!modalDrag.value.active) return;
  
  const newX = e.clientX - modalDrag.value.offsetX;
  const newY = e.clientY - modalDrag.value.offsetY;
  
  modalDrag.value.positions[modalDrag.value.modalId] = { x: newX, y: newY };
}

function onModalMouseUp() {
  modalDrag.value.active = false;
}

function getModalStyle(modalId: string) {
  const pos = modalDrag.value.positions[modalId];
  if (pos) {
    return {
      position: "fixed" as const,
      left: `${pos.x}px`,
      top: `${pos.y}px`,
      transform: "none"
    };
  }
  return {};
}

// ==================== 生命周期 ====================
onMounted(async () => {
  document.addEventListener("keydown", onKeyDown);
  // 全局鼠标事件用于 Shift+点击 选择元素
  document.addEventListener("mousemove", onGlobalMouseMove, true);
  document.addEventListener("click", onGlobalClick, true);
  // Modal 拖动事件
  document.addEventListener("mousemove", onModalMouseMove);
  document.addEventListener("mouseup", onModalMouseUp);
  // 页面可见性变化时刷新日志
  document.addEventListener("visibilitychange", onVisibilityChange);
  
  // 设置日志同步监听器
  setupLogSyncListener();
  
  // 加载之前的日志（如果有）
  await loadLogsFromStorage();
  
  // 加载表格数据
  await loadTables();
  
  // 先加载流程（会从 storage 恢复状态）
  await loadFlow();
  
  // 检查是否有待执行的跨页面流程
  await checkAndResumePendingExecution();
});

onUnmounted(() => {
  document.removeEventListener("keydown", onKeyDown);
  document.removeEventListener("mousemove", onGlobalMouseMove, true);
  document.removeEventListener("click", onGlobalClick, true);
  document.removeEventListener("mousemove", onModalMouseMove);
  document.removeEventListener("mouseup", onModalMouseUp);
  document.removeEventListener("visibilitychange", onVisibilityChange);
});

// 当 flowId 变化时（用户点击编辑另一个流程），强制重新加载
watch(() => props.flowId, (newId, oldId) => {
  if (newId !== oldId) {
    loadFlow(true);  // 强制重新加载
  }
});

// 监听流程名和展开状态变化，自动保存编辑器状态
watch([flowName, expanded], () => {
  if (!isInitializing.value) {
    saveEditorState();
  }
}, { flush: 'post' });
</script>

<template>
  <div class="nut-rpa-editor" :class="{ expanded }" @keydown="onEditorKeyDown" @keyup.stop @keypress.stop>
    <!-- 状态提示条 -->
    <div v-if="statusMessage" class="status-bar">
      {{ statusMessage }}
      <button v-if="picking" class="cancel-btn" @click="cancelPicking">取消</button>
    </div>

    <!-- 元素高亮框（选择模式下按住 Shift 时显示） -->
    <div v-show="picking && highlightRect.width" class="pick-highlight" :style="{ top: highlightRect.top + 'px', left: highlightRect.left + 'px', width: highlightRect.width + 'px', height: highlightRect.height + 'px' }"></div>

    <!-- 展开后的完整面板（四栏布局：操作栏 | 流程栏 | 变量栏 | 日志栏）-->
    <div v-show="expanded && !runState.isRunning" class="full-panel">
      <!-- 第一栏：操作栏（侧边栏） -->
      <div class="ops-sidebar">
        <div class="sidebar-header">
          <span>🔧 操作库</span>
        </div>
        <input v-model="opSearch" class="sidebar-search" placeholder="搜索..." @keydown.stop @keyup.stop />
        <div class="ops-list">
          <template v-for="(items, cat) in categorizedSteps" :key="cat">
            <div v-if="items.length" class="ops-category">
              <div class="ops-cat-title">{{ CATEGORY_LABELS[cat as StepCategory] }}</div>
              <div class="ops-items">
                <div 
                  v-for="def in items" 
                  :key="def.kind" 
                  class="ops-item" 
                  draggable="true" 
                  @dragstart="e => onOpDragStart(e, def.kind)"
                  @dragend="onOpDragEnd"
                  @click="addStep(def.kind)"
                  :title="def.description || def.label"
                >
                  <span class="ops-icon">{{ def.icon }}</span>
                  <span class="ops-label">{{ def.label }}</span>
                </div>
              </div>
            </div>
          </template>
        </div>
      </div>

      <!-- 第二栏：流程栏 -->
      <div class="flow-panel">
        <div class="panel-header">
          <span v-if="currentPage === 'flow'">📋 流程</span>
          <span v-else-if="currentPage === 'elements'">📦 元素</span>
          <span v-else-if="currentPage === 'table'">📊 表格</span>
          <small v-if="currentPage === 'flow'">{{ steps.length }} 步{{ unconfiguredSteps.length ? ` · ${unconfiguredSteps.length} 未配置` : '' }}</small>
          <small v-else-if="currentPage === 'elements'">{{ elements.length }} 个</small>
          <small v-else-if="currentPage === 'table'">{{ tables.length }} 个</small>
        </div>
        
        <!-- 根据 currentPage 切换内容 -->
        <div v-show="currentPage === 'flow'" class="flow-content" @dragover="onCanvasDragOver" @drop="onCanvasDrop" @contextmenu.self="onCanvasContextMenu" @click="closeContextMenu">
          <div class="steps-list" @click.self="clearStepSelection">
            <div 
              v-for="(s, idx) in steps" 
              :key="s.id" 
              :data-step-id="s.id"
              class="step-row"
              :class="{ 
                'drop-before': dragOverIndex === idx && dropPosition === 'before', 
                'drop-after': dragOverIndex === idx && dropPosition === 'after',
                'dragging': draggingStepIndex === idx,
                'unconfigured': !isStepConfigured(s),
                'disabled': s.disabled,
                'running': runState.isRunning && runState.currentStepIndex === idx,
                'selected': selectedStepIds.has(s.id),
                'is-block-start': ['condition', 'loop'].includes(s.kind),
                'is-block-middle': ['condition_else'].includes(s.kind),
                'is-block-end': ['condition_end', 'loop_end'].includes(s.kind)
              }"
              draggable="true"
              @click="e => onStepClick(e, s, idx)"
              @dragstart="e => onStepDragStart(e, idx)"
              @dragover="e => onStepDragOver(e, idx)"
              @dragleave="onStepDragLeave"
              @drop="e => onStepDrop(e, idx)"
              @dragend="onStepDragEnd"
              @dblclick="e => onStepDblClick(e, s)"
              @contextmenu="e => onStepContextMenu(e, s, idx)"
            >
              <!-- 缩进指示器 -->
              <div v-if="s.indent" class="step-indent" :style="{ width: (s.indent * 16) + 'px' }">
                <span v-for="i in s.indent" :key="i" class="indent-line"></span>
              </div>
              <span class="step-num">{{ idx + 1 }}</span>
              <span class="step-icon">{{ getStepDef(s.kind)?.icon }}</span>
              <span class="step-label">{{ getStepDef(s.kind)?.label }}</span>
              <span class="step-desc" :class="{ warn: !isStepConfigured(s) }">
                {{ getStepDesc(s) }}
              </span>
              <span class="step-delay" v-if="s.delayAfter && s.delayAfter > 0">延迟{{ s.delayAfter }}s</span>
              <div class="step-actions">
                <button @click.stop="toggleStepDisabled(s)" :title="s.disabled ? '启用' : '禁用'">
                  {{ s.disabled ? '🔓' : '🔒' }}
                </button>
                <button @click.stop="editStep(s)" title="编辑">✏️</button>
                <button @click.stop="removeStep(s.id)" class="danger" title="删除">×</button>
              </div>
            </div>
            <div v-if="!steps.length" class="empty-state small">
              <div class="empty-icon">📋</div>
              <div>从左侧拖入操作</div>
            </div>
          </div>
        </div>

        <!-- 元素页面 -->
        <div v-show="currentPage === 'elements'" class="elements-content">
          <div class="content-toolbar">
            <input v-model="elSearch" class="search-input" placeholder="🔍 搜索..." @keydown.stop @keyup.stop />
            <button class="add-btn-sm" @click="pickNewElement">+ 添加</button>
          </div>
          <div class="elements-list">
            <div 
              v-for="el in filteredElements" 
              :key="el.id" 
              class="element-item"
              @mouseenter="previewElement(el)"
              @mouseleave="stopPreviewElement"
            >
              <div class="el-info">
                <span class="el-name">{{ el.name }}</span>
                <span class="el-tag">&lt;{{ el.tagName }}&gt;</span>
              </div>
              <div class="el-btns">
                <button @click.stop="highlightElement(el)" title="定位">📍</button>
                <button @click.stop="editElement(el)" title="编辑">✏️</button>
                <button @click.stop="removeElement(el.id)" class="danger" title="删除">×</button>
              </div>
            </div>
            <div v-if="!filteredElements.length" class="empty-state small">
              <div>{{ elSearch ? '无匹配' : '元素库为空' }}</div>
            </div>
          </div>
        </div>

        <!-- 表格页面 -->
        <div v-show="currentPage === 'table'" class="table-content">
          <div class="content-toolbar">
            <select v-model="currentTableId" class="table-select-sm">
              <option :value="null" disabled>选择表格</option>
              <option v-for="t in tables" :key="t.id" :value="t.id">{{ t.name }}</option>
            </select>
            <button class="add-btn-sm" @click="showNewTableModal = true">+ 新建</button>
            <button v-if="currentTable" @click="exportTableToExcel" class="add-btn-sm" title="导出CSV">导出</button>
            <button v-if="currentTable" @click="deleteTable(currentTableId!)" class="add-btn-sm danger" title="删除表格">删除</button>
          </div>
          <div v-if="currentTable" class="table-wrapper-sm">
            <table class="data-table-sm">
              <thead>
                <tr>
                  <th>#</th>
                  <th v-for="col in currentTable.columns" :key="col.key">{{ col.label }}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, idx) in currentTable.rows" :key="idx">
                  <td>{{ idx + 1 }}</td>
                  <td v-for="col in currentTable.columns" :key="col.key">
                    <input v-model="row[col.key]" class="cell-input-sm" @blur="saveTables" @keydown.stop />
                  </td>
                  <td class="row-action"><button @click="deleteTableRow(idx)" class="del-row-btn">×</button></td>
                </tr>
              </tbody>
            </table>
            <div class="table-actions-sm">
              <button @click="addTableRow">+ 行</button>
              <button @click="addTableColumn">+ 列</button>
            </div>
          </div>
          <div v-else class="empty-state small">
            <div>{{ tables.length ? '选择表格' : '无表格' }}</div>
          </div>
        </div>
      </div>

      <!-- 第三栏：变量栏 -->
      <div class="vars-panel">
        <div class="panel-header">
          <span>📊 变量</span>
          <button class="panel-btn" @click="openNewVarModal" title="新建">+</button>
        </div>
        <div class="vars-list">
          <div v-if="!variables.length" class="empty-hint small">
            点击 + 创建
          </div>
          <div 
            v-for="v in variables" 
            :key="v.name" 
            class="var-item"
            @dblclick="openEditVarModal(v)"
          >
            <span class="var-icon">{{ getVarTypeIcon(v.type) }}</span>
            <div class="var-info">
              <span class="var-name">{{ v.name }}</span>
              <span class="var-value">{{ formatVarValue(v) }}</span>
            </div>
            <div class="var-actions">
              <button @click.stop="openEditVarModal(v)" title="编辑">✏️</button>
              <button @click.stop="deleteVariable(v.name)" title="删除" class="danger">×</button>
            </div>
          </div>
        </div>
        <div v-if="Object.keys(runState.variables).length" class="runtime-vars">
          <div class="panel-header small"><span>运行时</span></div>
          <div v-for="(value, name) in runState.variables" :key="name" class="var-item small">
            <span class="var-name">{{ name }}</span>
            <span class="var-value">{{ typeof value === 'string' ? value : JSON.stringify(value).slice(0, 20) }}</span>
          </div>
        </div>
      </div>

      <!-- 第四栏：日志栏 -->
      <div class="logs-sidebar">
        <div class="panel-header">
          <span>📜 日志</span>
          <button v-if="runState.logs.length" @click="runState.logs = []" class="panel-btn" title="清空">🗑️</button>
        </div>
        <div class="logs-list" ref="logsContainer">
          <div v-if="!runState.logs.length" class="empty-hint small">
            运行后显示日志
          </div>
          <div v-for="log in runState.logs" :key="log.id" class="log-entry" :class="log.status">
            <span class="log-icon">
              {{ log.status === 'success' ? '✅' : log.status === 'error' ? '❌' : log.status === 'running' ? '⏳' : log.status === 'skipped' ? '⏭️' : '⏸️' }}
            </span>
            <span class="log-step" v-if="log.stepIndex >= 0">{{ log.stepIndex + 1 }}.</span>
            <span class="log-label">{{ log.stepLabel }}</span>
            <span class="log-msg" v-if="log.message">{{ log.message }}</span>
            <span class="log-err" v-if="log.error">{{ log.error }}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- 运行时浮动日志（右下角半透明） -->
    <div v-show="runState.isRunning" class="running-logs-float">
      <div class="float-header">
        <span>🏃 运行中...</span>
        <button @click="stopFlow" class="stop-btn-sm">⏹ 停止</button>
      </div>
      <div class="float-logs" ref="floatLogsContainer">
        <div v-for="log in runState.logs.slice(-10)" :key="log.id" class="float-log" :class="log.status">
          <span>{{ log.status === 'success' ? '✅' : log.status === 'error' ? '❌' : log.status === 'running' ? '⏳' : '⏸️' }}</span>
          <span v-if="log.stepIndex >= 0">{{ log.stepIndex + 1 }}.</span>
          <span>{{ log.stepLabel }}</span>
          <span v-if="log.error" class="float-err">{{ log.error }}</span>
        </div>
      </div>
    </div>
    
    <!-- 新建变量弹窗 -->
    <div v-if="showNewVarModal" class="modal-overlay" @click.self="showNewVarModal = false">
      <div class="modal-content" :style="getModalStyle('var')">
        <div class="modal-header" @mousedown="e => onModalHeaderMouseDown(e, 'var')">
          <span>{{ editingVar ? '编辑变量' : '新建变量' }}</span>
          <button @click="showNewVarModal = false">×</button>
        </div>
        <div class="modal-body">
          <div class="form-group">
            <label>变量名称</label>
            <input v-model="newVar.name" placeholder="输入变量名" :disabled="!!editingVar" @keydown.stop />
          </div>
          <div class="form-group">
            <label>类型</label>
            <select v-model="newVar.type" :disabled="!!editingVar">
              <option value="string">📝 字符串</option>
              <option value="number">🔢 数字</option>
              <option value="array">📋 数组</option>
              <option value="object">📦 对象</option>
            </select>
          </div>
          <div class="form-group">
            <label>初始值</label>
            <input v-if="newVar.type === 'string'" v-model="newVar.value" placeholder="字符串值" @keydown.stop />
            <input v-else-if="newVar.type === 'number'" v-model.number="newVar.value" type="number" placeholder="0" @keydown.stop />
            <textarea v-else v-model="newVar.value" :placeholder="newVar.type === 'array' ? '[]' : '{}'" rows="3" @keydown.stop></textarea>
          </div>
        </div>
        <div class="modal-footer">
          <button @click="showNewVarModal = false">取消</button>
          <button @click="saveVariable" class="primary">{{ editingVar ? '保存' : '创建' }}</button>
        </div>
      </div>
    </div>
    
    <!-- 新建表格弹窗 -->
    <div v-if="showNewTableModal" class="modal-overlay" @click.self="showNewTableModal = false">
      <div class="modal-content small" :style="getModalStyle('table')">
        <div class="modal-header" @mousedown="e => onModalHeaderMouseDown(e, 'table')">
          <span>新建表格</span>
          <button @click="showNewTableModal = false">×</button>
        </div>
        <div class="modal-body">
          <div class="form-group">
            <label>表格名称</label>
            <input v-model="newTableName" placeholder="输入表格名称" @keydown.stop @keyup.enter="createTable" />
          </div>
        </div>
        <div class="modal-footer">
          <button @click="showNewTableModal = false">取消</button>
          <button @click="createTable" class="primary">创建</button>
        </div>
      </div>
    </div>

    <!-- 底部工具条（运行时隐藏） -->
    <div v-show="!runState.isRunning" class="toolbar">
      <!-- 左侧：页面切换 -->
      <div class="toolbar-tabs">
        <button :class="{ active: currentPage === 'flow' }" @click="currentPage = 'flow'">📋 流程</button>
        <button :class="{ active: currentPage === 'elements' }" @click="currentPage = 'elements'">📦 元素</button>
        <button :class="{ active: currentPage === 'table' }" @click="currentPage = 'table'">📊 表格</button>
      </div>

      <div class="toolbar-spacer"></div>

      <!-- 右侧：操作按钮 -->
      <div class="toolbar-actions">
        <button @click="runFlow" :disabled="!steps.length" class="run-btn" title="运行">▶ 运行</button>
        <button class="expand-btn" @click="expanded = !expanded">{{ expanded ? '▼ 收起' : '▲ 展开' }}</button>
        <button @click="saveFlow" class="save-btn" title="保存">💾</button>
        <button class="close-btn" @click="closeEditor" title="关闭">✕</button>
      </div>
    </div>


    <!-- 元素库面板（重新设计） -->
    <div v-show="showElementLib" class="element-lib-panel" @click.stop @mousedown.stop @mouseleave="stopPreviewElement">
      <div class="elp-header">
        <div class="elp-title">
          <span class="elp-icon">📦</span>
          <span>元素库</span>
          <span class="elp-count">{{ elements.length }} 个</span>
        </div>
        <div class="elp-actions">
          <button class="elp-add-btn" @click="pickNewElement">
            <span>+</span> 添加元素
          </button>
          <button class="elp-close" @click="showElementLib = false">×</button>
        </div>
      </div>
      
      <div class="elp-search">
        <input v-model="elSearch" placeholder="搜索元素名称..." @keydown.stop @keyup.stop />
      </div>
      
      <div class="elp-list">
        <div 
          v-for="el in filteredElements" 
          :key="el.id" 
          class="elp-item"
          :class="{ 'elp-item-editing': editingElement?.id === el.id }"
          draggable="true"
          @dragstart="e => onElDragStart(e, el)"
          @mouseenter="previewElement(el)"
          @click.stop
        >
          <!-- 编辑名称模式 -->
          <div v-if="editingElement?.id === el.id" class="elp-item-edit">
            <input v-model="newElementName" @keyup.enter="saveElementName" @keydown.stop placeholder="输入元素名称" autofocus />
            <div class="elp-item-edit-btns">
              <button @click="saveElementName" class="elp-btn-confirm">确定</button>
              <button @click="editingElement = null" class="elp-btn-cancel">取消</button>
            </div>
          </div>
          <!-- 正常显示模式 -->
          <template v-else>
            <div class="elp-item-left">
              <span class="elp-drag">⋮⋮</span>
              <div class="elp-item-info">
                <div class="elp-item-name">{{ el.name }}</div>
                <div class="elp-item-meta">
                  <span class="elp-tag">&lt;{{ el.tagName }}&gt;</span>
                  <span class="elp-selector">{{ getShortSelector(el) }}</span>
                </div>
              </div>
            </div>
            <div class="elp-item-right">
              <span class="elp-match" :class="getMatchClass(el)" :title="`当前页面定位到 ${getMatchCount(el)} 个元素`">
                {{ getMatchCount(el) }}
              </span>
              <div class="elp-item-btns">
                <button @click="highlightElement(el)" class="elp-btn" title="定位元素">定位</button>
                <button @click="editElement(el)" class="elp-btn" title="编辑选择器">编辑</button>
                <button @click="editingElement = el; newElementName = el.name" class="elp-btn" title="重命名">改名</button>
                <button v-if="editingStep" @click="useElement(el.id)" class="elp-btn elp-btn-use">使用</button>
                <button @click="removeElement(el.id)" class="elp-btn elp-btn-del" title="删除">删除</button>
              </div>
            </div>
          </template>
        </div>
        
        <!-- 空状态 -->
        <div v-if="!filteredElements.length" class="elp-empty">
          <div class="elp-empty-icon">📭</div>
          <div class="elp-empty-text">
            {{ elSearch ? '没有找到匹配的元素' : '元素库为空' }}
          </div>
          <div class="elp-empty-hint">
            {{ elSearch ? '尝试其他关键词' : '点击上方「添加元素」开始拾取' }}
          </div>
        </div>
      </div>
      
      <div class="elp-footer">
        <span class="elp-tip">💡 悬停预览 | 拖拽到流程使用</span>
      </div>
    </div>

    <!-- 步骤编辑面板 -->
    <div v-if="editingStep" class="step-edit-panel">
      <div class="panel-header">
        <h4>{{ getStepDef(editingStep.kind)?.icon }} {{ getStepDef(editingStep.kind)?.label }}</h4>
        <button class="close-small" @click="cancelStepEdit">×</button>
      </div>
      <div class="edit-form">
        <!-- 操作类型选择 -->
        <template v-if="editingStep.elementId">
          <label>操作类型</label>
          <select v-model="editingStep.kind">
            <option v-for="def in STEP_DEFS.filter(d => d.needsElement)" :key="def.kind" :value="def.kind">
              {{ def.icon }} {{ def.label }}
            </option>
          </select>
        </template>

        <!-- 需要元素的操作 -->
        <template v-if="getStepDef(editingStep.kind)?.needsElement">
          <label>目标元素 <span class="required">*必填</span></label>
          <div class="element-select">
            <span v-if="editingStep.elementId" class="selected-el">{{ getElementName(editingStep.elementId) }}</span>
            <span v-else-if="editingStep.selector?.css" class="selected-el css">{{ editingStep.selector.css }}</span>
            <span v-else class="no-el">⚠️ 未选择元素</span>
            <button @click="pickElementForStep(editingStep.id)">🎯 拾取</button>
            <button @click="showElementLib = true">📦 从元素库</button>
          </div>
          <small class="hint element-hint">
            {{ getStepDef(editingStep.kind)?.kind === 'input' ? '请选择要输入内容的输入框' : 
               getStepDef(editingStep.kind)?.kind === 'click' ? '请选择要点击的元素' :
               getStepDef(editingStep.kind)?.kind === 'get_text' ? '请选择要获取文本的元素' :
               '请在页面上选择目标元素' }}
          </small>
        </template>

        <!-- 拖拽操作的目标元素 -->
        <template v-if="editingStep.kind === 'drag'">
          <label>拖拽目标</label>
          <div class="element-select">
            <span v-if="editingStep.targetElementId" class="selected-el">{{ getElementName(editingStep.targetElementId) }}</span>
            <span v-else-if="editingStep.targetSelector?.css" class="selected-el css">{{ editingStep.targetSelector.css }}</span>
            <span v-else class="no-el">⚠️ 未选择</span>
            <button @click="pickTargetElement">🎯 拾取目标</button>
          </div>
        </template>

        <!-- 输入文本 -->
        <template v-if="editingStep.kind === 'input'">
          <label>输入内容</label>
          <input v-model="editingStep.inputText" placeholder="可用 {{变量名}} 引用变量" />
          <label class="checkbox-label">
            <input type="checkbox" v-model="editingStep.appendMode" />
            追加模式（不清空原内容）
          </label>
        </template>

        <!-- 等待时间 -->
        <template v-if="editingStep.kind === 'wait'">
          <label>等待时间（秒）</label>
          <input v-model.number="editingStep.waitMs" type="number" step="0.1" placeholder="1" />
        </template>

        <!-- 等待加载/等待元素 -->
        <template v-if="['wait_load', 'wait_element', 'wait_element_gone'].includes(editingStep.kind)">
          <label>超时时间（秒）</label>
          <input v-model.number="editingStep.waitTimeout" type="number" step="0.1" placeholder="30" />
        </template>

        <!-- 打开网页 -->
        <template v-if="editingStep.kind === 'open_page'">
          <label>网页地址</label>
          <input v-model="editingStep.url" placeholder="https://example.com 或 {{url变量}}" />
          <label class="checkbox-label">
            <input type="checkbox" v-model="editingStep.openInNewTab" />
            在新标签页打开
          </label>
          <small class="hint">提示：当前页面跳转后，流程将停止执行</small>
        </template>

        <!-- 设置变量 -->
        <template v-if="editingStep.kind === 'set_var'">
          <label>变量名</label>
          <input v-model="editingStep.varName" placeholder="myVar" />
          <label>变量值</label>
          <input v-model="editingStep.varValue" placeholder="可用 {{其他变量}}" />
        </template>

        <!-- 按键 -->
        <template v-if="editingStep.kind === 'press_key'">
          <label>按键</label>
          <select v-model="editingStep.key">
            <option value="Enter">Enter 回车</option>
            <option value="Tab">Tab 制表符</option>
            <option value="Escape">Escape 退出</option>
            <option value="Backspace">Backspace 退格</option>
            <option value="Delete">Delete 删除</option>
            <option value="Space">Space 空格</option>
            <option value="ArrowUp">↑ 上</option>
            <option value="ArrowDown">↓ 下</option>
            <option value="ArrowLeft">← 左</option>
            <option value="ArrowRight">→ 右</option>
            <option value="Home">Home</option>
            <option value="End">End</option>
            <option value="PageUp">PageUp</option>
            <option value="PageDown">PageDown</option>
          </select>
        </template>

        <!-- 快捷键 -->
        <template v-if="editingStep.kind === 'hotkey'">
          <label>快捷键组合</label>
          <input v-model="editingStep.hotkey" placeholder="如: Ctrl+C, Ctrl+Shift+V" />
          <small class="hint">支持: Ctrl, Alt, Shift, Meta/Cmd + 字母/数字</small>
        </template>

        <!-- 获取属性 -->
        <template v-if="editingStep.kind === 'get_attr'">
          <label>属性名</label>
          <input v-model="editingStep.attrName" placeholder="如: href, src, data-id, class" />
          <label>存入变量</label>
          <input v-model="editingStep.outputVar" placeholder="变量名" />
        </template>

        <!-- 获取文本/值/HTML -->
        <template v-if="['get_text', 'get_value', 'get_html'].includes(editingStep.kind)">
          <label>存入变量</label>
          <input v-model="editingStep.outputVar" placeholder="变量名" />
        </template>

        <!-- 滚动页面 -->
        <template v-if="editingStep.kind === 'scroll_page'">
          <label>垂直滚动（像素，正数向下）</label>
          <input v-model.number="editingStep.scrollY" type="number" placeholder="300" />
          <label>水平滚动（像素，正数向右）</label>
          <input v-model.number="editingStep.scrollX" type="number" placeholder="0" />
        </template>

        <!-- 条件判断 -->
        <template v-if="editingStep.kind === 'condition'">
          <label>条件类型</label>
          <select v-model="editingStep.conditionType">
            <option value="expression">表达式</option>
            <option value="element_exists">元素存在</option>
            <option value="element_not_exists">元素不存在</option>
            <option value="var_equals">变量等于</option>
            <option value="var_not_equals">变量不等于</option>
            <option value="var_contains">变量包含</option>
            <option value="var_greater">变量大于</option>
            <option value="var_less">变量小于</option>
          </select>
          <template v-if="editingStep.conditionType === 'expression'">
            <label>条件表达式</label>
            <input v-model="editingStep.condition" placeholder="如: count > 10, name === 'test'" @keydown.stop />
            <small class="hint" v-pre>可使用变量名，如: {{count}} > 10</small>
          </template>
          <template v-if="editingStep.conditionType === 'element_exists' || editingStep.conditionType === 'element_not_exists'">
            <label>目标元素</label>
            <select v-model="editingStep.elementId">
              <option :value="undefined">选择元素...</option>
              <option v-for="el in elements" :key="el.id" :value="el.id">{{ el.name }}</option>
            </select>
            <button v-if="!editingStep.elementId" type="button" class="pick-btn" @click="startPickForStep(editingStep)">选择元素</button>
          </template>
          <template v-if="editingStep.conditionType?.startsWith('var_')">
            <label>变量名</label>
            <select v-model="editingStep.conditionVar">
              <option value="">选择变量...</option>
              <option v-for="v in variables" :key="v.name" :value="v.name">{{ v.name }}</option>
            </select>
            <label>{{ editingStep.conditionType === 'var_contains' ? '包含值' : '比较值' }}</label>
            <input v-model="editingStep.conditionValue" placeholder="值" @keydown.stop />
          </template>
        </template>

        <!-- 循环 -->
        <template v-if="editingStep.kind === 'loop'">
          <label>循环类型</label>
          <select v-model="editingStep.loopType">
            <option value="count">固定次数</option>
            <option value="while">条件循环</option>
            <option value="for_each">遍历数组</option>
          </select>
          <template v-if="editingStep.loopType === 'count' || !editingStep.loopType">
            <label>循环次数</label>
            <input v-model.number="editingStep.loopCount" type="number" placeholder="10" @keydown.stop />
          </template>
          <template v-if="editingStep.loopType === 'while'">
            <label>循环条件</label>
            <input v-model="editingStep.condition" placeholder="条件表达式" @keydown.stop />
          </template>
          <template v-if="editingStep.loopType === 'for_each'">
            <label>数组变量</label>
            <input v-model="editingStep.loopArray" placeholder="要遍历的数组变量名" @keydown.stop />
            <label>循环变量</label>
            <input v-model="editingStep.loopVar" placeholder="当前项变量名" @keydown.stop />
          </template>
        </template>

        <!-- 表格操作 -->
        <template v-if="editingStep.kind?.startsWith('table_')">
          <label>目标表格</label>
          <select v-model="editingStep.tableId">
            <option :value="undefined">选择表格...</option>
            <option v-for="t in tables" :key="t.id" :value="t.id">{{ t.name }}</option>
          </select>
          <template v-if="editingStep.kind === 'table_add_row'">
            <label>数据来源</label>
            <select v-model="editingStep.tableRowSource">
              <option value="manual">手动输入</option>
              <option value="variable">从变量</option>
            </select>
            <template v-if="editingStep.tableRowSource === 'variable'">
              <label>数据变量（JSON对象）</label>
              <input v-model="editingStep.tableRowVar" placeholder="变量名" @keydown.stop />
            </template>
          </template>
          <template v-if="editingStep.kind === 'table_read_cell' || editingStep.kind === 'table_write_cell'">
            <label>行号（从1开始）</label>
            <input v-model.number="editingStep.tableRow" type="number" placeholder="1" @keydown.stop />
            <label>列名</label>
            <input v-model="editingStep.tableColumn" placeholder="col1" @keydown.stop />
            <template v-if="editingStep.kind === 'table_read_cell'">
              <label>存入变量</label>
              <input v-model="editingStep.varName" placeholder="变量名" @keydown.stop />
            </template>
            <template v-if="editingStep.kind === 'table_write_cell'">
              <label>写入值</label>
              <input v-model="editingStep.tableValue" placeholder="值或变量" @keydown.stop />
            </template>
          </template>
          <template v-if="editingStep.kind === 'table_read_row'">
            <label>行号（从1开始）</label>
            <input v-model.number="editingStep.tableRow" type="number" placeholder="1" @keydown.stop />
            <label>存入变量（JSON对象）</label>
            <input v-model="editingStep.varName" placeholder="变量名" @keydown.stop />
          </template>
          <template v-if="editingStep.kind === 'table_delete_row'">
            <label>行号（从1开始）</label>
            <input v-model.number="editingStep.tableRow" type="number" placeholder="1" @keydown.stop />
          </template>
          <template v-if="editingStep.kind === 'table_row_count'">
            <label>存入变量</label>
            <input v-model="editingStep.varName" placeholder="变量名" @keydown.stop />
          </template>
        </template>

        <!-- 执行JS -->
        <template v-if="editingStep.kind === 'run_js'">
          <label>JavaScript 代码</label>
          <textarea v-model="editingStep.jsCode" placeholder="// 可用 vars 访问变量&#10;// 可用 setVar(name, value) 设置变量&#10;console.log(vars.myVar);" rows="6"></textarea>
        </template>

        <!-- 剪贴板写入 -->
        <template v-if="editingStep.kind === 'clipboard_write'">
          <label>写入内容</label>
          <input v-model="editingStep.clipboardText" placeholder="可用 {{变量名}}" />
        </template>

        <!-- 剪贴板读取 -->
        <template v-if="editingStep.kind === 'clipboard_read'">
          <label>存入变量</label>
          <input v-model="editingStep.outputVar" placeholder="变量名" />
        </template>

        <!-- 弹窗处理 -->
        <template v-if="editingStep.kind === 'alert_handle'">
          <label>处理方式</label>
          <select v-model="editingStep.alertAction">
            <option value="accept">确定/接受</option>
            <option value="dismiss">取消/拒绝</option>
          </select>
          <label>Prompt 输入文本</label>
          <input v-model="editingStep.alertText" placeholder="针对 prompt 弹窗" />
        </template>

        <!-- 截图 -->
        <template v-if="editingStep.kind === 'screenshot'">
          <label>截图类型</label>
          <select v-model="editingStep.screenshotType">
            <option value="visible">可视区域</option>
            <option value="full">整个页面</option>
            <option value="element">指定元素</option>
          </select>
          <label>存入变量</label>
          <input v-model="editingStep.screenshotVar" placeholder="变量名（base64图片）" />
        </template>

        <!-- 通用配置：延迟 -->
        <div class="config-section">
          <div class="section-title">通用配置</div>
          <label>执行后延迟（秒）</label>
          <input v-model.number="editingStep.delayAfter" type="number" step="0.1" placeholder="0.3" />
          
          <template v-if="getStepDef(editingStep.kind)?.needsElement">
            <label>等待元素超时（秒）</label>
            <input v-model.number="editingStep.waitTimeout" type="number" step="0.1" placeholder="10" />
          </template>

          <label>步骤备注</label>
          <input v-model="editingStep.comment" placeholder="可选，用于说明此步骤" />
        </div>

        <!-- 错误处理 -->
        <div class="config-section">
          <div class="section-title">错误处理</div>
          <label>失败时</label>
          <select :value="editingStep.errorHandling?.onError || 'stop'" @change="onErrorHandlingChange">
            <option value="stop">停止流程</option>
            <option value="continue">继续执行</option>
            <option value="retry">重试</option>
          </select>
          <template v-if="editingStep.errorHandling?.onError === 'retry'">
            <label>重试次数</label>
            <input :value="editingStep.errorHandling?.retryCount || 3" @input="e => { if (editingStep!.errorHandling) editingStep!.errorHandling.retryCount = Number((e.target as HTMLInputElement).value); }" type="number" placeholder="3" />
            <label>重试间隔（秒）</label>
            <input :value="editingStep.errorHandling?.retryInterval || 1" @input="e => { if (editingStep!.errorHandling) editingStep!.errorHandling.retryInterval = Number((e.target as HTMLInputElement).value); }" type="number" step="0.1" placeholder="1" />
          </template>
        </div>
      </div>
      <div class="edit-actions">
        <button class="primary" @click="saveStepEdit">✓ 确定</button>
        <button @click="cancelStepEdit">取消</button>
      </div>
    </div>
    
    <!-- 元素编辑器 -->
    <ElementEditor
      v-if="showElementEditor && elementEditorTarget"
      :element="elementEditorTarget"
      :existing-page-element="elementEditorExisting"
      :on-save="onElementEditorSave"
      :on-cancel="onElementEditorCancel"
    />
    
    <!-- 右键菜单 -->
    <div 
      v-if="contextMenu.show" 
      class="context-menu"
      :style="{ left: contextMenu.x + 'px', top: contextMenu.y + 'px' }"
      @click.stop
    >
      <!-- 步骤右键菜单 -->
      <template v-if="contextMenu.type === 'step'">
        <div class="ctx-item" @click="contextMenuEdit">
          <span class="ctx-icon">✏️</span> 编辑
        </div>
        <div class="ctx-item" @click="contextMenuRunFromHere">
          <span class="ctx-icon">▶️</span> 从此处执行
        </div>
        <div class="ctx-divider"></div>
        <div class="ctx-item" @click="contextMenuCopy">
          <span class="ctx-icon">📋</span> 复制
          <span class="ctx-shortcut">Ctrl+C</span>
        </div>
        <div class="ctx-item" @click="contextMenuPasteAt(contextMenu.stepIndex!)" :class="{ disabled: clipboardSteps.length === 0 }">
          <span class="ctx-icon">📥</span> 粘贴到下方
          <span class="ctx-shortcut">Ctrl+V</span>
        </div>
        <div class="ctx-item" @click="contextMenuDuplicate">
          <span class="ctx-icon">📑</span> 复制步骤
        </div>
        <div class="ctx-divider"></div>
        <div class="ctx-item" @click="contextMenuToggleDisabled">
          <span class="ctx-icon">🔒</span> 切换禁用
        </div>
        <div class="ctx-item danger" @click="contextMenuDelete">
          <span class="ctx-icon">🗑️</span> 删除
          <span class="ctx-shortcut">Del</span>
        </div>
      </template>
      
      <!-- 空白区域右键菜单 -->
      <template v-else>
        <div class="ctx-item" @click="contextMenuPaste" :class="{ disabled: clipboardSteps.length === 0 }">
          <span class="ctx-icon">📥</span> 粘贴
          <span class="ctx-shortcut">Ctrl+V</span>
        </div>
        <div class="ctx-divider"></div>
        <div class="ctx-submenu">
          <div class="ctx-item">
            <span class="ctx-icon">➕</span> 添加操作
            <span class="ctx-arrow">▶</span>
          </div>
          <div class="ctx-submenu-content">
            <div class="ctx-item" @click="contextMenuAddStep('click')">🖱️ 点击</div>
            <div class="ctx-item" @click="contextMenuAddStep('input')">⌨️ 输入</div>
            <div class="ctx-item" @click="contextMenuAddStep('wait')">⏱️ 等待</div>
            <div class="ctx-item" @click="contextMenuAddStep('get_text')">📝 获取文本</div>
            <div class="ctx-item" @click="contextMenuAddStep('scroll_page')">📜 滚动页面</div>
            <div class="ctx-item" @click="contextMenuAddStep('condition')">❓ 条件判断</div>
            <div class="ctx-item" @click="contextMenuAddStep('loop')">🔄 循环</div>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.nut-rpa-editor {
  position: relative;
}
</style>
