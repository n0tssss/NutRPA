<script setup lang="ts">
import { ref, computed, onMounted } from "vue";
import type { Flow, DataTable } from "@/shared/types";
import { STORAGE_TABLES, STORAGE_FLOWS } from "@/shared/types";
import { genId } from "@/shared/id";

// 状态
const flows = ref<Flow[]>([]);
const tables = ref<DataTable[]>([]);
const loading = ref(true);
const currentTab = ref<"flows" | "tables" | "backup">("flows");

// 流程相关
const showImport = ref(false);
const importText = ref("");
const flowSearch = ref("");

// 表格相关
const tableSearch = ref("");

// 计算属性
const filteredFlows = computed(() => {
  const keyword = flowSearch.value.toLowerCase().trim();
  if (!keyword) return flows.value;
  return flows.value.filter(f => f.name.toLowerCase().includes(keyword));
});

const filteredTables = computed(() => {
  const keyword = tableSearch.value.toLowerCase().trim();
  if (!keyword) return tables.value;
  return tables.value.filter(t => t.name.toLowerCase().includes(keyword));
});

// 加载数据
async function loadData() {
  loading.value = true;
  try {
    // 加载流程
    const r = await chrome.runtime.sendMessage({ type: "GET_FLOWS" });
    flows.value = r?.flows ?? [];
    
    // 加载表格
    const tablesResult = await chrome.storage.local.get(STORAGE_TABLES);
    tables.value = tablesResult[STORAGE_TABLES] || [];
  } catch (e) {
    console.error("[NutRPA] 加载数据失败:", e);
  }
  loading.value = false;
}

// 流程管理
function createFlow() {
  const flow: Flow = {
    id: genId(),
    name: "未命名流程",
    enabled: false,
    elements: [],
    steps: [],
    variables: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  flows.value = [flow, ...flows.value];
  chrome.runtime.sendMessage({ type: "SAVE_FLOW", flow });
  openEdit(flow.id);
}

async function openEdit(flowId: string) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const isValidUrl = tab?.url && !tab.url.startsWith("chrome://") && !tab.url.startsWith("edge://") && !tab.url.startsWith("chrome-extension://");
  
  if (tab?.id && isValidUrl) {
    chrome.runtime.sendMessage({
      type: "INJECT_AND_OPEN_EDITOR",
      tabId: tab.id,
      flowId,
    });
    window.close();
  } else {
    alert("请先打开一个普通网页，然后再点击编辑");
  }
}

function toggleEnabled(flow: Flow) {
  flow.enabled = !flow.enabled;
  chrome.runtime.sendMessage({ type: "SAVE_FLOW", flow });
}

async function deleteFlow(flow: Flow) {
  if (!confirm(`确定删除流程「${flow.name}」？`)) return;
  await chrome.runtime.sendMessage({ type: "DELETE_FLOW", flowId: flow.id });
  flows.value = flows.value.filter((f) => f.id !== flow.id);
}

function exportFlow(flow: Flow) {
  const blob = new Blob([JSON.stringify(flow, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${flow.name}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function doImportFlow() {
  try {
    const data = JSON.parse(importText.value);
    const flow = Array.isArray(data) ? data[0] : data;
    if (!flow?.id || !flow?.steps) throw new Error("无效格式");
    flow.id = genId();
    flow.createdAt = Date.now();
    flow.updatedAt = Date.now();
    flow.enabled = false;
    flow.elements = flow.elements || [];
    flow.variables = flow.variables || [];
    flows.value = [flow, ...flows.value];
    chrome.runtime.sendMessage({ type: "SAVE_FLOW", flow });
    showImport.value = false;
    importText.value = "";
  } catch (e) {
    alert("导入失败，请检查 JSON 格式");
  }
}

function duplicateFlow(flow: Flow) {
  const newFlow: Flow = {
    ...flow,
    id: genId(),
    name: `${flow.name} (副本)`,
    enabled: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  flows.value = [newFlow, ...flows.value];
  chrome.runtime.sendMessage({ type: "SAVE_FLOW", flow: newFlow });
}

// 表格管理
async function deleteTable(table: DataTable) {
  if (!confirm(`确定删除表格「${table.name}」？`)) return;
  tables.value = tables.value.filter(t => t.id !== table.id);
  await chrome.storage.local.set({ [STORAGE_TABLES]: tables.value });
}

function exportTable(table: DataTable) {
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
}

// 备份功能
function exportAll() {
  const backup = {
    version: 1,
    exportedAt: new Date().toISOString(),
    flows: flows.value,
    tables: tables.value,
  };
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `NutRPA_Backup_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

async function importAll(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  
  try {
    const text = await file.text();
    const backup = JSON.parse(text);
    
    if (!backup.flows && !backup.tables) {
      throw new Error("无效的备份文件格式");
    }
    
    const confirmMsg = `确定要导入备份吗？\n- ${backup.flows?.length || 0} 个流程\n- ${backup.tables?.length || 0} 个表格\n\n注意：同名数据将被覆盖`;
    if (!confirm(confirmMsg)) return;
    
    // 导入流程
    if (backup.flows) {
      for (const flow of backup.flows) {
        const existing = flows.value.find(f => f.id === flow.id);
        if (existing) {
          Object.assign(existing, flow);
        } else {
          flows.value.push(flow);
        }
        chrome.runtime.sendMessage({ type: "SAVE_FLOW", flow });
      }
    }
    
    // 导入表格
    if (backup.tables) {
      for (const table of backup.tables) {
        const existing = tables.value.find(t => t.id === table.id);
        if (existing) {
          Object.assign(existing, table);
        } else {
          tables.value.push(table);
        }
      }
      await chrome.storage.local.set({ [STORAGE_TABLES]: tables.value });
    }
    
    alert("导入成功！");
    input.value = "";
  } catch (e) {
    alert("导入失败：" + (e as Error).message);
    input.value = "";
  }
}

function formatDate(timestamp: number) {
  return new Date(timestamp).toLocaleString();
}

onMounted(loadData);
</script>

<template>
  <div class="dashboard">
    <!-- 头部 -->
    <header class="header">
      <div class="logo">
        <span class="logo-icon">🥜</span>
        <div class="logo-text">
          <h1>NutRPA</h1>
          <p>新一代浏览器自动化，可视化拖拽搭建流程</p>
        </div>
      </div>
      <div class="header-stats">
        <div class="stat">
          <span class="stat-num">{{ flows.length }}</span>
          <span class="stat-label">流程</span>
        </div>
        <div class="stat">
          <span class="stat-num">{{ tables.length }}</span>
          <span class="stat-label">表格</span>
        </div>
      </div>
    </header>

    <!-- 导航标签 -->
    <nav class="nav-tabs">
      <button 
        :class="{ active: currentTab === 'flows' }" 
        @click="currentTab = 'flows'"
      >
        📋 流程管理
      </button>
      <button 
        :class="{ active: currentTab === 'tables' }" 
        @click="currentTab = 'tables'"
      >
        📊 数据表格
      </button>
      <button 
        :class="{ active: currentTab === 'backup' }" 
        @click="currentTab = 'backup'"
      >
        💾 备份恢复
      </button>
    </nav>

    <!-- 加载中 -->
    <div v-if="loading" class="loading">
      <div class="loading-spinner"></div>
      <span>加载中...</span>
    </div>

    <!-- 流程管理页面 -->
    <section v-else-if="currentTab === 'flows'" class="tab-content">
      <div class="toolbar">
        <input v-model="flowSearch" class="search-input" placeholder="🔍 搜索流程..." />
        <div class="toolbar-actions">
          <button class="btn btn-primary" @click="createFlow">+ 新建流程</button>
          <button class="btn" @click="showImport = true">📥 导入</button>
        </div>
      </div>

      <!-- 导入弹窗 -->
      <div v-if="showImport" class="import-modal">
        <div class="import-content">
          <h3>导入流程</h3>
          <textarea 
            v-model="importText" 
            placeholder="粘贴流程 JSON 数据..." 
            rows="8"
          ></textarea>
          <div class="import-actions">
            <button class="btn" @click="showImport = false; importText = ''">取消</button>
            <button class="btn btn-primary" @click="doImportFlow">确定导入</button>
          </div>
        </div>
      </div>

      <!-- 流程列表 -->
      <div class="flow-list">
        <div v-for="f in filteredFlows" :key="f.id" class="flow-card">
          <div class="flow-main">
            <div class="flow-info">
              <div class="flow-header">
                <span class="flow-name">{{ f.name }}</span>
                <label class="switch">
                  <input type="checkbox" :checked="f.enabled" @change="toggleEnabled(f)" />
                  <span class="slider"></span>
                </label>
              </div>
              <div class="flow-meta">
                <span>📝 {{ f.steps?.length ?? 0 }} 步骤</span>
                <span>📦 {{ f.elements?.length ?? 0 }} 元素</span>
                <span>🕐 {{ formatDate(f.updatedAt) }}</span>
              </div>
            </div>
            <div class="flow-actions">
              <button class="btn btn-primary" @click="openEdit(f.id)" title="在当前页编辑">
                ✏️ 编辑
              </button>
              <button class="btn" @click="duplicateFlow(f)" title="复制流程">📋</button>
              <button class="btn" @click="exportFlow(f)" title="导出流程">📤</button>
              <button class="btn btn-danger" @click="deleteFlow(f)" title="删除流程">🗑️</button>
            </div>
          </div>
        </div>
        
        <div v-if="!filteredFlows.length" class="empty-state">
          <div class="empty-icon">📋</div>
          <div class="empty-text">{{ flowSearch ? '没有找到匹配的流程' : '还没有流程' }}</div>
          <button v-if="!flowSearch" class="btn btn-primary" @click="createFlow">+ 创建第一个流程</button>
        </div>
      </div>
    </section>

    <!-- 数据表格页面 -->
    <section v-else-if="currentTab === 'tables'" class="tab-content">
      <div class="toolbar">
        <input v-model="tableSearch" class="search-input" placeholder="🔍 搜索表格..." />
      </div>

      <div class="table-list">
        <div v-for="t in filteredTables" :key="t.id" class="table-card">
          <div class="table-info">
            <span class="table-name">{{ t.name }}</span>
            <span class="table-meta">
              {{ t.columns.length }} 列 · {{ t.rows.length }} 行
            </span>
          </div>
          <div class="table-actions">
            <button class="btn" @click="exportTable(t)" title="导出CSV">📥 导出</button>
            <button class="btn btn-danger" @click="deleteTable(t)" title="删除">🗑️</button>
          </div>
        </div>
        
        <div v-if="!filteredTables.length" class="empty-state">
          <div class="empty-icon">📊</div>
          <div class="empty-text">{{ tableSearch ? '没有找到匹配的表格' : '还没有表格' }}</div>
          <div class="empty-hint">表格在流程编辑器中创建和使用</div>
        </div>
      </div>
    </section>

    <!-- 备份恢复页面 -->
    <section v-else-if="currentTab === 'backup'" class="tab-content">
      <div class="backup-section">
        <div class="backup-card">
          <div class="backup-icon">📤</div>
          <h3>导出备份</h3>
          <p>将所有流程和表格数据导出为备份文件</p>
          <button class="btn btn-primary btn-large" @click="exportAll">
            导出全部数据
          </button>
          <div class="backup-info">
            包含 {{ flows.length }} 个流程，{{ tables.length }} 个表格
          </div>
        </div>
        
        <div class="backup-card">
          <div class="backup-icon">📥</div>
          <h3>导入备份</h3>
          <p>从备份文件恢复流程和表格数据</p>
          <label class="btn btn-primary btn-large">
            选择备份文件
            <input type="file" accept=".json" @change="importAll" hidden />
          </label>
          <div class="backup-info">
            支持 .json 格式的备份文件
          </div>
        </div>
      </div>
      
      <div class="backup-tips">
        <h4>💡 提示</h4>
        <ul>
          <li>建议定期备份数据，以防意外丢失</li>
          <li>导入备份会覆盖同 ID 的现有数据</li>
          <li>可以跨浏览器恢复备份数据</li>
        </ul>
      </div>
    </section>

    <!-- 底部 -->
    <footer class="footer">
      <span>NutRPA v1.0.0</span>
      <span>·</span>
      <a href="https://github.com" target="_blank">GitHub</a>
    </footer>
  </div>
</template>

<style scoped>
/* 这里保留空的 scoped 样式，主要样式在 style.css 中 */
</style>
