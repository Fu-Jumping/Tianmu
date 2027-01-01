<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { useUserStore } from "@/store/user";
import {
  extractRequestError,
  fetchAdminCommentWatchMonitor,
  isAbortError,
  notifyCommentWatchUpdated,
} from "@/api/commentWatch";

const router = useRouter();
const user = useUserStore();

const RANGE_OPTIONS = [
  { id: "7d", label: "近 7 天" },
  { id: "30d", label: "近 30 天" },
  { id: "all", label: "全部" },
];

const GROUP_OPTIONS = [
  { id: "video", label: "按视频" },
  { id: "day", label: "按天" },
];

const range = ref("7d");
const groupBy = ref("video");
const loading = ref(false);
const error = ref("");
const accessDenied = ref(false);
const report = ref(null);
const wasUnavailable = ref(false);
const panelTitleRef = ref(null);
const rangeBtnRefs = {};

function setRangeBtnRef(id, el) {
  if (el) rangeBtnRefs[id] = el;
  else delete rangeBtnRefs[id];
}

let loadController = null;
let loadSeq = 0;

const summary = computed(() => {
  const s = report.value?.summary || {};
  return {
    totalPrimaryComments: Number(s.totalPrimaryComments) || 0,
    draftCoveredCount: Number(s.draftCoveredCount) || 0,
    fastPathSavedCount: Number(s.fastPathSavedCount) || 0,
    directAdoptedCount: Number(s.directAdoptedCount) || 0,
    editedAdoptedCount: Number(s.editedAdoptedCount) || 0,
    draftDismissedCount: Number(s.draftDismissedCount) || 0,
    adoptionDenominator: Number(s.adoptionDenominator) || 0,
    directAdoptionRate: s.directAdoptionRate,
    editedAdoptionRate: s.editedAdoptionRate,
    dismissedRate: s.dismissedRate,
    sampleInsufficient: s.sampleInsufficient ?? (Number(s.adoptionDenominator) || 0) < 5,
    safetyBlockedCount: Number(s.safetyBlockedCount) || 0,
    negativeBlockedCount: Number(s.negativeBlockedCount) || 0,
    questionManualCount: Number(s.questionManualCount) || 0,
    highRiskTotalCount: Number(s.highRiskTotalCount) || 0,
    modelBatchCount: Number(s.modelBatchCount) || 0,
    promptTokens: Number(s.promptTokens) || 0,
    completionTokens: Number(s.completionTokens) || 0,
    avgDurationMs: Number(s.avgDurationMs) || 0,
    fallbackCount: Number(s.fallbackCount) || 0,
    fallbackRate: s.fallbackRate,
    estimatedCostPerThousand: s.estimatedCostPerThousand,
  };
});

const rows = computed(() => (Array.isArray(report.value?.rows) ? report.value.rows : []));

const featureUnavailable = computed(() => report.value?.available === false);

const unauthenticated = computed(() => !user.isLogin);

function isRowSampleInsufficient(row) {
  return row?.sampleInsufficient ?? (Number(row?.adoptionDenominator) || 0) < 5;
}

const firstColumnHeader = computed(() =>
  (report.value?.groupBy || groupBy.value) === "day" ? "日期" : "视频"
);

function formatNumber(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return "0";
  return Math.round(num).toLocaleString("zh-CN");
}

function formatCompactTokens(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return "0";
  if (num >= 999950) {
    return `${(num / 1000000).toFixed(2).replace(/\.?0+$/, "")}M`;
  }
  if (num >= 1000) {
    return `${(num / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  }
  return Math.round(num).toLocaleString("zh-CN");
}

function formatPercent(val) {
  if (val === null || val === undefined || val === "") return "0.0%";
  const num = Number(val);
  if (!Number.isFinite(num)) return "0.0%";
  return `${num.toFixed(1)}%`;
}

function formatCurrency(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return "0.00";
  return num.toFixed(2);
}

const AUTH_ERROR_TEXT_RE =
  /仅(?:站点)?管理员|非管理员|管理员权限|管理员可访问|无权限|禁止访问|权限不足|NO_AUTH/i;
const AUTH_ERROR_STRING_RE =
  /仅(?:站点)?管理员|非管理员|管理员权限|管理员可访问|无权限|禁止访问|权限不足|NO_AUTH|\b(?:40101|40300|403)\b/i;

function isAuthError(err) {
  if (!err) return false;
  if (typeof err === "string") {
    return AUTH_ERROR_STRING_RE.test(err);
  }
  const status = err?.response?.status ?? err?.status;
  const code = err?.response?.data?.code ?? err?.code;
  if (status === 403 || code === 40101 || code === 40300 || code === 403) {
    return true;
  }
  if (typeof status === "number" && status >= 500) {
    return false;
  }
  if (typeof code === "number" && code !== 200 && code >= 50000) {
    return false;
  }
  const msg = String(err?.response?.data?.message || err?.message || "");
  return AUTH_ERROR_TEXT_RE.test(msg);
}

async function loadMonitor({ focusPanel = false } = {}) {
  loadController?.abort();
  const controller = new AbortController();
  loadController = controller;
  const seq = ++loadSeq;
  error.value = "";
  accessDenied.value = false;

  if (!user.isLogin) {
    loading.value = false;
    report.value = null;
    accessDenied.value = false;
    return;
  }

  loading.value = true;
  try {
    const res = await fetchAdminCommentWatchMonitor(
      { range: range.value, groupBy: groupBy.value },
      { signal: controller.signal, authUserId: user.user?.userId }
    );
    if (seq !== loadSeq) return;
    if (res && typeof res.code === "number" && res.code !== 200) {
      report.value = null;
      if (isAuthError({ code: res.code, message: res.message })) {
        accessDenied.value = true;
        notifyCommentWatchUpdated();
      } else {
        error.value = res.message || "加载监控数据失败，请重试";
        if (focusPanel) {
          nextTick(() => panelTitleRef.value?.focus?.());
        }
      }
      return;
    }
    const nextReport = res?.data || { summary: {}, rows: [] };
    const recoveredFromUnavailable = wasUnavailable.value && nextReport.available !== false;
    report.value = nextReport;
    if (nextReport.available === false) {
      wasUnavailable.value = true;
      notifyCommentWatchUpdated();
    } else if (recoveredFromUnavailable) {
      wasUnavailable.value = false;
      notifyCommentWatchUpdated();
      if (focusPanel) {
        nextTick(() => panelTitleRef.value?.focus?.());
      }
    } else {
      wasUnavailable.value = false;
    }
  } catch (err) {
    if (isAbortError(err) || seq !== loadSeq) return;
    report.value = null;
    if (isAuthError(err)) {
      accessDenied.value = true;
      notifyCommentWatchUpdated();
    } else {
      error.value = extractRequestError(err, "加载监控数据失败，请重试");
      if (focusPanel) {
        nextTick(() => panelTitleRef.value?.focus?.());
      }
    }
  } finally {
    if (seq === loadSeq) {
      loading.value = false;
    }
  }
}

function selectRange(nextRange) {
  if (range.value === nextRange) return;
  range.value = nextRange;
  loadMonitor();
}

function selectGroupBy(nextGroup) {
  if (groupBy.value === nextGroup) return;
  groupBy.value = nextGroup;
  loadMonitor();
}

function handleRefresh() {
  loadMonitor();
}

function handleUnavailableRefresh() {
  loadMonitor({ focusPanel: true });
}

function handleRetry() {
  loadMonitor();
  nextTick(() => panelTitleRef.value?.focus?.());
}

function viewAllRange() {
  selectRange("all");
  nextTick(() => rangeBtnRefs.all?.focus?.());
}

function goBackToPortal() {
  router?.push("/platform/comment");
}

function goHome() {
  router?.push("/");
}

watch(
  [() => user.isLogin, () => user.user?.userId, () => user.user?.token],
  () => {
    report.value = null;
    error.value = "";
    accessDenied.value = false;
    wasUnavailable.value = false;
    loadMonitor();
  },
  { immediate: true }
);

onBeforeUnmount(() => {
  loadSeq += 1;
  loadController?.abort();
});
</script>

<template>
  <section class="admin-monitor-page">
    <div
      v-if="unauthenticated"
      class="admin-login-box"
      :role="user.sessionExpired ? 'alert' : 'status'"
    >
      <div class="denied-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="8" r="4" />
          <path d="M5 20a7 7 0 0 1 14 0" />
        </svg>
      </div>
      <h1 class="denied-title">
        {{ user.sessionExpired ? "登录状态已失效，请重新登录" : "已退出登录，请重新登录" }}
      </h1>
      <button type="button" class="btn btn-primary btn-sm" @click="goHome">
        返回首页
      </button>
    </div>

    <div v-else-if="accessDenied" class="admin-denied-box" role="alert">
      <div class="denied-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
          <path d="M12 8v4M12 16h.01" />
        </svg>
      </div>
      <h1 class="denied-title">仅站点管理员可访问系统监控</h1>
      <button type="button" class="btn btn-primary btn-sm" @click="goBackToPortal">
        返回评论管理
      </button>
    </div>

    <div
      v-else-if="featureUnavailable"
      class="admin-unavailable-box"
      :aria-busy="loading ? 'true' : 'false'"
    >
      <div class="denied-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8v4M12 16h.01" />
        </svg>
      </div>
      <h1 class="denied-title"><span role="status">此站点尚未启用评论值守</span></h1>
      <div class="status-actions">
        <button type="button" class="btn btn-primary btn-sm" @click="goBackToPortal">
          返回评论管理
        </button>
        <button type="button" class="btn btn-sm" :disabled="loading" @click="handleUnavailableRefresh">
          刷新
        </button>
      </div>
    </div>

    <div v-else class="admin-panel-card" :aria-busy="loading ? 'true' : 'false'">
      <header class="admin-page-header">
        <div class="admin-title-group">
          <h1 ref="panelTitleRef" tabindex="-1" class="admin-page-title">系统监控 · AI 用量与成效</h1>
          <span
            v-if="loading && report"
            class="refreshing-pill"
            role="status"
            aria-live="polite"
          >更新中…</span>
        </div>

        <div class="admin-filter-controls">
          <div class="seg-group" role="group" aria-label="统计时间范围">
            <button
              v-for="opt in RANGE_OPTIONS"
              :key="opt.id"
              :ref="(el) => setRangeBtnRef(opt.id, el)"
              type="button"
              class="seg-btn"
              :class="{ active: range === opt.id }"
              :aria-pressed="range === opt.id"
              @click="selectRange(opt.id)"
            >
              {{ opt.label }}
            </button>
          </div>

          <div class="seg-group" role="group" aria-label="明细聚合维度">
            <button
              v-for="opt in GROUP_OPTIONS"
              :key="opt.id"
              type="button"
              class="seg-btn"
              :class="{ active: groupBy === opt.id }"
              :aria-pressed="groupBy === opt.id"
              @click="selectGroupBy(opt.id)"
            >
              {{ opt.label }}
            </button>
          </div>

          <button
            type="button"
            class="btn btn-sm"
            :disabled="loading"
            @click="handleRefresh"
          >
            刷新
          </button>
        </div>
      </header>

      <div v-if="error" class="admin-error-box" role="alert">
        <span>{{ error }}</span>
        <button type="button" class="btn btn-sm" :disabled="loading" @click="handleRetry">重试</button>
      </div>

      <div v-if="loading && !report" class="admin-empty-box" role="status">
        正在加载监控数据…
      </div>

      <template v-else-if="report">
        <div class="kpi-grid-5" :class="{ 'is-refreshing': loading }">
          <div class="kpi-cell">
            <div class="kpi-label">主评 / 拟稿覆盖</div>
            <div class="kpi-val">
              {{ formatNumber(summary.totalPrimaryComments) }} /
              {{ formatNumber(summary.draftCoveredCount) }}
            </div>
            <div class="kpi-sub">
              规则直通省 {{ formatNumber(summary.fastPathSavedCount) }} 条
            </div>
          </div>

          <div class="kpi-cell">
            <div class="kpi-label">直接采纳率</div>
            <div v-if="summary.sampleInsufficient" class="kpi-val kpi-val-badge">
              <span class="tag tag-amber">
                样本积累中 ({{ summary.adoptionDenominator }}/5)
              </span>
            </div>
            <div v-else class="kpi-val kpi-green">
              {{ formatPercent(summary.directAdoptionRate) }}
            </div>
            <div class="kpi-sub">
              <template v-if="summary.sampleInsufficient">
                满 5 条已处理草稿后显示比率
              </template>
              <template v-else>
                改字 {{ formatPercent(summary.editedAdoptionRate) }} · 忽略
                {{ formatPercent(summary.dismissedRate) }}
              </template>
            </div>
          </div>

          <div class="kpi-cell">
            <div class="kpi-label">高危拦截（去重）</div>
            <div class="kpi-val kpi-red">
              {{ formatNumber(summary.highRiskTotalCount) }} 条
            </div>
            <div class="kpi-sub">
              安全 {{ formatNumber(summary.safetyBlockedCount) }} · 负面
              {{ formatNumber(summary.negativeBlockedCount) }} · 提问
              {{ formatNumber(summary.questionManualCount) }}
            </div>
          </div>

          <div class="kpi-cell">
            <div class="kpi-label">输入 / 输出 Token</div>
            <div class="kpi-val">
              {{ formatCompactTokens(summary.promptTokens) }} /
              {{ formatCompactTokens(summary.completionTokens) }}
            </div>
            <div class="kpi-sub">
              调用 {{ formatNumber(summary.modelBatchCount) }} 批 · 均耗时
              {{ formatNumber(summary.avgDurationMs) }} 毫秒
            </div>
          </div>

          <div class="kpi-cell">
            <div class="kpi-label">千条成本（参考估算）/ 退回</div>
            <div class="kpi-val kpi-brand">
              ¥ {{ formatCurrency(summary.estimatedCostPerThousand) }}
            </div>
            <div class="kpi-sub">
              超时退回 {{ formatNumber(summary.fallbackCount) }} 次 · 退回率
              {{ formatPercent(summary.fallbackRate) }}
            </div>
          </div>
        </div>

        <div v-if="!rows.length" class="admin-empty-box">
          <p class="empty-msg">当前筛选范围内暂无监控记录</p>
          <button
            v-if="range !== 'all'"
            type="button"
            class="btn btn-sm empty-action-btn"
            @click="viewAllRange"
          >
            查看全部时间
          </button>
        </div>

        <div
          v-else
          class="admin-table-wrap"
          :class="{ 'is-refreshing': loading }"
          tabindex="0"
          role="region"
          aria-label="AI 用量与成效明细表"
        >
          <table class="data-table">
            <caption class="visually-hidden">
              AI 评论值守用量与成效明细
            </caption>
            <thead>
              <tr>
                <th scope="col">{{ firstColumnHeader }}</th>
                <th scope="col">主评 / 拟稿</th>
                <th scope="col">直采 / 改字</th>
                <th scope="col">高危拦截</th>
                <th scope="col">输入 / 输出 (Token)</th>
                <th scope="col">耗时 / 退回</th>
                <th scope="col">估算成本（参考）</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.key || row.videoId || row.label">
                <th scope="row">
                  {{ row.label || row.key }}
                </th>
                <td>
                  {{ formatNumber(row.totalPrimaryComments) }} /
                  {{ formatNumber(row.draftCoveredCount) }}
                </td>
                <td>
                  <span v-if="isRowSampleInsufficient(row)" class="tag tag-amber">
                    样本积累中 ({{ Number(row.adoptionDenominator) || 0 }}/5)
                  </span>
                  <span v-else>
                    {{ formatPercent(row.directAdoptionRate) }} /
                    {{ formatPercent(row.editedAdoptionRate) }}
                  </span>
                </td>
                <td>{{ formatNumber(row.highRiskTotalCount) }} 条</td>
                <td>
                  {{ formatNumber(row.promptTokens) }} /
                  {{ formatNumber(row.completionTokens) }}
                </td>
                <td>
                  {{ formatNumber(row.avgDurationMs) }} 毫秒 /
                  {{ formatNumber(row.fallbackCount) }} 次
                </td>
                <td>¥ {{ formatCurrency(row.estimatedCost) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.admin-monitor-page {
  --brand: #b45538;
  --brand-hover: #9f462b;
  --red: #c5221f;
  --red-soft: #fef2f2;
  --red-border: #fecaca;
  --amber: #92400e;
  --amber-soft: #fffbeb;
  --amber-border: #fde68a;
  --green: #15803d;
  --border: #dfe4ec;
  --border-strong: #cdd4e0;
  --text-main: #181b20;
  --text-sub: #525965;
  --text-muted: #5c6472;
  padding: 6px 8px 32px;
  color: var(--text-main);
  box-sizing: border-box;
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.admin-denied-box,
.admin-login-box,
.admin-unavailable-box {
  background: #ffffff;
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 56px 24px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
}

.status-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  flex-wrap: wrap;
}

.refreshing-pill {
  font-size: 11.5px;
  color: var(--text-sub);
  background: #f3f5f8;
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 2px 8px;
}

.is-refreshing {
  opacity: 0.68;
  transition: opacity 150ms ease;
}

.empty-msg {
  margin: 0;
}

.empty-action-btn {
  margin-top: 10px;
}

.denied-icon {
  width: 52px;
  height: 52px;
  border-radius: 50%;
  background: #eef2ff;
  color: #4f46e5;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.denied-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--text-main);
}

.admin-panel-card {
  background: #ffffff;
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 18px 20px;
}

.admin-page-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
  margin-bottom: 16px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border);
}

.admin-title-group {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.admin-page-title {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  color: var(--text-main);
}

.admin-page-title:focus {
  outline: none;
}

.admin-monitor-page .admin-page-title:focus-visible {
  outline: 2px solid var(--workbench-focus, #3898ec);
  outline-offset: 2px;
  border-radius: 4px;
}

.admin-filter-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.seg-group {
  display: inline-flex;
  flex-wrap: wrap;
  background: #f1f3f6;
  padding: 2px;
  border-radius: 6px;
  border: 1px solid var(--border);
  gap: 2px;
}

.seg-btn {
  border: 1px solid transparent;
  background: transparent;
  padding: 4px 10px;
  min-height: 24px;
  border-radius: 4px;
  font: inherit;
  font-size: 12px;
  color: var(--text-sub);
  cursor: pointer;
  white-space: nowrap;
}

.seg-btn:hover:not(.active) {
  background: rgba(255, 255, 255, 0.65);
  color: var(--text-main);
}

.seg-btn.active {
  background: #ffffff;
  color: var(--brand);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

.admin-error-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 10px 14px;
  margin-bottom: 14px;
  border-radius: 8px;
  background: var(--red-soft);
  border: 1px solid var(--red-border);
  color: #991b1b;
  font-size: 13px;
}

.admin-error-box > span {
  min-width: 0;
  overflow-wrap: anywhere;
}

.admin-empty-box {
  padding: 40px 20px;
  text-align: center;
  color: var(--text-sub);
  font-size: 13px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: #fafbfd;
}

.kpi-grid-5 {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 14px;
}

.kpi-cell {
  background: #f8f9fb;
  border: 1px solid #eceff4;
  border-radius: 8px;
  padding: 10px 12px;
  min-width: 0;
}

.kpi-label {
  font-size: 11.5px;
  color: var(--text-sub);
  margin-bottom: 4px;
}

.kpi-val {
  font-size: 17px;
  font-weight: 700;
  color: var(--text-main);
  font-variant-numeric: tabular-nums;
}

.kpi-val-badge {
  display: flex;
  align-items: center;
  min-height: 25px;
}

.kpi-green {
  color: var(--green);
}

.kpi-red {
  color: var(--red);
}

.kpi-brand {
  color: var(--brand);
}

.kpi-sub {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 3px;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}

.admin-table-wrap {
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow-x: auto;
}

.admin-monitor-page .admin-table-wrap:focus-visible {
  outline: 2px solid var(--workbench-focus, #3898ec);
  outline-offset: 2px;
}

.data-table {
  width: 100%;
  min-width: 720px;
  border-collapse: collapse;
  background: #ffffff;
}

.data-table thead th {
  text-align: left;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-sub);
  background: #f8f9fb;
  padding: 10px 14px;
  border-bottom: 1px solid var(--border);
  white-space: nowrap;
}

.data-table td,
.data-table tbody th[scope="row"] {
  padding: 11px 14px;
  border-bottom: 1px solid #f0f2f6;
  vertical-align: middle;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.data-table tbody th[scope="row"],
.data-table td:first-child {
  min-width: 180px;
  max-width: 300px;
  text-align: left;
  font-weight: 600;
  color: var(--text-main);
  overflow-wrap: anywhere;
}

.data-table td:not(:first-child) {
  white-space: nowrap;
}

.data-table tbody tr:last-child th,
.data-table tbody tr:last-child td {
  border-bottom: 0;
}

.tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 500;
  padding: 2px 7px;
  border-radius: 4px;
  white-space: nowrap;
  border: 1px solid transparent;
}

.tag-amber {
  background: var(--amber-soft);
  color: var(--amber);
  border-color: var(--amber-border);
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 30px;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  padding: 5px 12px;
  border-radius: 6px;
  border: 1px solid var(--border-strong);
  background: #ffffff;
  color: var(--text-main);
  cursor: pointer;
  white-space: nowrap;
}

.btn:hover:not(:disabled) {
  background: #f5f7fa;
  border-color: #b7c0cf;
}

.btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.btn-sm {
  min-height: 28px;
  padding: 4px 10px;
  font-size: 12px;
}

.btn-primary {
  background: var(--brand);
  border-color: var(--brand);
  color: #ffffff;
}

.btn-primary:hover:not(:disabled) {
  background: var(--brand-hover);
  border-color: var(--brand-hover);
}

@media (max-width: 1200px) {
  .kpi-grid-5 {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@media (max-width: 820px) {
  .kpi-grid-5 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 699px) {
  .admin-monitor-page {
    padding: 0 0 20px;
  }
  .admin-panel-card {
    padding: 14px 12px;
  }
  .kpi-grid-5 {
    grid-template-columns: 1fr;
  }
}

@media (prefers-reduced-motion: reduce) {
  .is-refreshing {
    transition: none;
  }
}
</style>
