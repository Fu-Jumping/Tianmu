<script setup>
/* global defineProps */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { useUserStore } from "@/store/user";
import {
  approveCommentWatchItem,
  archiveWatchItem,
  batchApproveCommentWatch,
  batchDismissCommentWatch,
  batchUndoCommentWatch,
  dismissCommentWatchItem,
  extractRequestError,
  fetchVideoCommentWatch,
  fetchVideoCommentWatchConfig,
  findGuideInquiryMatch,
  formatGuardBlockerLabel,
  formatRemainingHours,
  formatWatchTime,
  getPreviewBlockerLabel,
  hasControlChars,
  isAbortError,
  isImeComposing,
  isPreviewThrottleError,
  lockBodyScroll,
  notifyCommentWatchUpdated,
  parseWatchDateMs,
  previewCommentWatchConfig,
  retryCommentWatchItem,
  saveVideoCommentWatchConfig,
  setVideoCommentWatchEnabled,
  stopVideoCommentWatch,
  stripControlChars,
  stripInvisibleChars,
  subscribeCommentWatchUpdates,
  trapDialogTabKey,
  unlockBodyScroll,
} from "@/api/commentWatch";

const props = defineProps({ videoId: { type: String, required: true } });
const router = useRouter();
const user = useUserStore();

const VALID_QUEUE_IDS = new Set(["failed", "manual", "draft", "history"]);
function readRouteTab() {
  const raw = String(router?.currentRoute?.value?.query?.tab || "").trim().toLowerCase();
  return VALID_QUEUE_IDS.has(raw) ? raw : "auto";
}

const QUEUE_TABS = [
  { id: "failed", label: "发送失败", dotClass: "red", countKey: "failed" },
  { id: "manual", label: "需人工", dotClass: "amber", countKey: "manual" },
  { id: "draft", label: "AI 待确认", dotClass: "green", countKey: "draft" },
  { id: "history", label: "已处理", dotClass: "gray", countKey: "history" },
];

const HISTORY_FILTERS = [
  { id: "all", label: "全部" },
  { id: "pending_send", label: "待发送" },
  { id: "sent", label: "已发送" },
  { id: "dismissed", label: "已忽略" },
  { id: "auto_filtered", label: "自动过滤" },
  { id: "invalid", label: "已失效" },
];

const VIDEO_STANCE_OPTIONS = [
  { value: "DEFAULT", label: "沿用默认", snippetLabel: "沿用默认" },
  { value: "SELF_BOUGHT", label: "纯自购 · 非推广", snippetLabel: "纯自购非推广" },
  { value: "COLLAB", label: "品牌合作 · 客观说明", snippetLabel: "品牌合作客观说明" },
  { value: "TUTORIAL", label: "原创教程", snippetLabel: "原创教程" },
];

const data = ref(null);
const loading = ref(false);
const saving = ref(false);
const loadError = ref("");
const actionError = ref("");

const requestedTab = ref(readRouteTab());
const activeQueue = ref(requestedTab.value === "auto" ? "manual" : requestedTab.value);
const loadedQueue = ref("");
const loadedHistoryFilter = ref("all");
const page = ref(1);
const hidePlayerReplied = ref(false);
const historyFilter = ref("all");

const edits = reactive({});
const selectedManualIds = reactive(new Set());
const selectedDraftIds = reactive(new Set());
const uncheckOverrideIds = reactive(new Set());
const expandedReplyIds = reactive(new Set());

const batchConfirmOpen = ref(false);
const batchConfirmWrapRef = ref(null);
const batchConfirmTriggerRef = ref(null);
const batchConfirmCancelBtnRef = ref(null);
const clearChatModalOpen = ref(false);
const clearChatError = ref("");
const clearChatModalCardRef = ref(null);
const clearChatCancelBtnRef = ref(null);
const stopModalOpen = ref(false);
const stopWatchError = ref("");
const stopModalCardRef = ref(null);
const stopWatchCancelBtnRef = ref(null);
const queueBtnRefs = ref([]);

let clearChatTriggerEl = null;
let stopModalTriggerEl = null;
let drawerTriggerEl = null;
let clearChatBackdropPointerInside = false;
let stopBackdropPointerInside = false;
let drawerBackdropPointerInside = false;

const drawerOpen = ref(false);
const drawerPanelRef = ref(null);
const drawerCloseBtnRef = ref(null);
const drawerLoading = ref(false);
const drawerLoaded = ref(false);
const drawerHasPlan = ref(true);
const drawerSaving = ref(false);
const drawerPreviewing = ref(false);
const drawerLoadError = ref("");
const drawerError = ref("");
const drawerDirty = ref(false);
const drawerAccountPromptChars = ref(0);
const drawerServerMergedChars = ref(null);
const drawerPromptCharsLimit = ref(200);
const drawerAccountHasBizPromo = ref(false);
const drawerServerConflict2Msgs = ref([]);
const drawerServerConflict3Msg = ref("");
const drawerPreviewRemaining = ref(10);
const drawerPreviewCooldown = ref(0);
let drawerPreviewCooldownUntil = 0;
const drawerPreviewVisible = ref(false);
const drawerPreviewStale = ref(false);
const drawerPreviewedStanceLabel = ref("");
const drawerPreviewMode = ref("");
const drawerPreviewNotice = ref("");
const drawerPreviewSamples = ref([]);
const drawerForm = reactive({
  videoStance: "DEFAULT",
  videoContextNote: "",
  videoBanWords: [],
});
const drawerAddingBan = ref(false);
const drawerBanInput = ref("");
const drawerBanError = ref("");
const drawerBanComposerRef = ref(null);
const drawerBanInputRef = ref(null);
const drawerAddBanBtnRef = ref(null);
const topActionsRef = ref(null);
let drawerController = null;
let drawerPreviewController = null;
let drawerMetaSyncController = null;
let drawerSeq = 0;
let drawerPreviewSeq = 0;
let drawerEditSeq = 0;
let pendingDrawerSyncTopic = "";
let inFlightDrawerSyncConfig = false;
let bodyScrollLocked = false;

function syncBodyScrollLock(shouldLock) {
  if (shouldLock && !bodyScrollLocked) {
    lockBodyScroll();
    bodyScrollLocked = true;
  } else if (!shouldLock && bodyScrollLocked) {
    unlockBodyScroll();
    bodyScrollLocked = false;
  }
}

const nowMs = ref(Date.now());
const closedBatchKeys = reactive(new Set());
const undoingKeys = reactive(new Set());
const dismissUndoToasts = ref([]);
const receiptToasts = ref([]);
const errorToasts = ref([]);
const receiptToastTimers = new Map();
const livePoliteAnnouncement = ref("");
const toastStackRef = ref(null);

let session = null;
let loadSeq = 0;
let pollTimer = null;
let tickTimer = null;
let hadActiveServerBatches = false;
let pendingDeliveryPollUntil = 0;
let lastHourMinuteTick = Date.now();
let unsubscribeWatch = null;

const counts = computed(() => ({
  failed: Number(data.value?.counts?.failed) || 0,
  manual: Number(data.value?.counts?.manual) || 0,
  draft: Number(data.value?.counts?.draft) || 0,
  history: Number(data.value?.counts?.history) || 0,
  pending: Number(data.value?.counts?.pending) || 0,
  chat: Number(data.value?.counts?.chat) || 0,
  playerReplied: Number(data.value?.counts?.playerReplied) || 0,
}));

const totalPendingCount = computed(
  () => counts.value.failed + counts.value.manual + counts.value.draft
);

const canSendReply = computed(
  () => Boolean(data.value?.published) && data.value?.state !== "STOPPED"
);

const items = computed(() => {
  if (!Array.isArray(data.value?.items)) return [];
  if (loadedQueue.value && loadedQueue.value !== activeQueue.value) return [];
  if (activeQueue.value === "history" && loadedHistoryFilter.value !== historyFilter.value) {
    return [];
  }
  return data.value.items;
});

const selectableManualItems = computed(() =>
  activeQueue.value === "manual" ? items.value.filter((it) => !it.playerReplied) : []
);

const clearChatPreviewItems = computed(() =>
  activeQueue.value === "manual"
    ? items.value.filter((it) => it.primaryReason === "CHAT" && !it.playerReplied)
    : []
);

const clearChatActionLimit = computed(() => Math.min(counts.value.chat, 200));

const nextPendingQueueTarget = computed(() => {
  if (activeQueue.value !== "failed" && counts.value.failed > 0) {
    return { id: "failed", label: `查看发送失败 (${counts.value.failed})` };
  }
  if (activeQueue.value !== "manual" && counts.value.manual > 0) {
    return { id: "manual", label: `前往需人工 (${counts.value.manual})` };
  }
  if (activeQueue.value !== "draft" && counts.value.draft > 0) {
    return { id: "draft", label: `前往 AI 待确认 (${counts.value.draft})` };
  }
  return null;
});

const selectableDraftItems = computed(() =>
  activeQueue.value === "draft" ? items.value.filter((it) => !it.playerReplied) : []
);

const selectedManualCount = computed(() => {
  let cnt = 0;
  for (const it of selectableManualItems.value) {
    if (selectedManualIds.has(String(it.commentId))) cnt += 1;
  }
  return cnt;
});

const isAllManualSelected = computed(
  () =>
    selectableManualItems.value.length > 0 &&
    selectedManualCount.value === selectableManualItems.value.length
);

const isManualIndeterminate = computed(
  () =>
    selectedManualCount.value > 0 &&
    selectedManualCount.value < selectableManualItems.value.length
);

const selectedDraftRows = computed(() =>
  selectableDraftItems.value.filter((it) => selectedDraftIds.has(String(it.commentId)))
);

const selectedDraftCount = computed(() => selectedDraftRows.value.length);

const isAllDraftsSelected = computed(
  () =>
    selectableDraftItems.value.length > 0 &&
    selectedDraftCount.value === selectableDraftItems.value.length
);

const isDraftIndeterminate = computed(
  () =>
    selectedDraftCount.value > 0 &&
    selectedDraftCount.value < selectableDraftItems.value.length
);

const selectedEditedDraftCount = computed(
  () => selectedDraftRows.value.filter((it) => isDraftEdited(it)).length
);

const hasInvalidSelectedDraft = computed(() =>
  selectedDraftRows.value.some((it) => {
    const text = replyFor(it).trim();
    return text.length === 0 || text.length > 500;
  })
);

const liveBatches = computed(() => {
  const raw = Array.isArray(data.value?.activeBatches) ? data.value.activeBatches : [];
  return raw
    .map((b, index) => {
      const endMs = parseWatchDateMs(b.graceEndsAt);
      const remainingSeconds = Number.isNaN(endMs)
        ? 0
        : Math.max(0, Math.ceil((endMs - nowMs.value) / 1000));
      return {
        batchKey: String(b.batchKey || `batch-${index}`),
        graceEndsAt: b.graceEndsAt,
        commentIds: Array.isArray(b.commentIds) ? b.commentIds.map(String) : [],
        count: Number(b.count) || (Array.isArray(b.commentIds) ? b.commentIds.length : 0),
        remainingSeconds,
        orderLabel: raw.length > 1 ? `第 ${index + 1} 批（${Number(b.count) || 0} 条）` : `本批 ${Number(b.count) || 0} 条回复`,
      };
    })
    .filter((b) => b.remainingSeconds > 0);
});

const visibleBatchToasts = computed(() =>
  liveBatches.value.filter((b) => !closedBatchKeys.has(b.batchKey))
);

const liveBatchCommentCount = computed(() =>
  liveBatches.value.reduce((sum, b) => sum + b.count, 0)
);

const liveDismissUndoToasts = computed(() =>
  dismissUndoToasts.value
    .map((t) => ({
      ...t,
      remainingSeconds: Math.max(0, Math.ceil((t.expiresAt - nowMs.value) / 1000)),
    }))
    .filter((t) => t.remainingSeconds > 0)
);

const statusPill = computed(() => {
  const st = data.value?.state;
  if (st === "ACTIVE") {
    return {
      cls: "tag-brand",
      text: `值守中 · ${formatRemainingHours(data.value?.endsAt, nowMs.value)}`,
    };
  }
  if (st === "PAUSED") {
    return { cls: "tag-gray", text: "已暂停值守" };
  }
  if (st === "STOPPED") {
    return { cls: "tag-gray", text: "已停止值守" };
  }
  if (st === "ENDED") {
    return { cls: "tag-gray", text: "72h 已结束" };
  }
  return { cls: "tag-gray", text: "未开启" };
});

const MAX_BIGINT_ID_STR = "9223372036854775807";
function isValidWatchVideoId(value) {
  const raw = String(value || "").trim();
  if (!/^[1-9]\d{0,18}$/.test(raw)) return false;
  if (raw.length < MAX_BIGINT_ID_STR.length) return true;
  return raw <= MAX_BIGINT_ID_STR;
}

function collapseDrawerSpaces(value) {
  return stripInvisibleChars(stripControlChars(value))
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildVideoSnippet(target) {
  const parts = [];
  if (target.videoStance && target.videoStance !== "DEFAULT") {
    const lbl =
      VIDEO_STANCE_OPTIONS.find((s) => s.value === target.videoStance)?.snippetLabel ||
      target.videoStance;
    parts.push(`视频立场:${lbl}`);
  }
  const note = collapseDrawerSpaces(target.videoContextNote);
  if (note) parts.push(`背景:${note}`);
  const bans = (target.videoBanWords || [])
    .map((w) => collapseDrawerSpaces(w))
    .filter(Boolean);
  if (bans.length > 0) parts.push(`本片禁答:${bans.join("、")}`);
  return parts.join("；");
}

const drawerMergedPromptChars = computed(() => {
  if (!drawerDirty.value && drawerServerMergedChars.value !== null) {
    return drawerServerMergedChars.value;
  }
  const vLen = buildVideoSnippet(drawerForm).length;
  const aLen = Number(drawerAccountPromptChars.value) || 0;
  return aLen > 0 && vLen > 0 ? aLen + 1 + vLen : aLen + vLen;
});

const drawerMergedPercent = computed(() => {
  const limit = Math.max(1, Number(drawerPromptCharsLimit.value) || 200);
  return Math.min(100, Math.round((drawerMergedPromptChars.value / limit) * 100));
});

const drawerOverLimit = computed(
  () => drawerMergedPromptChars.value > (Number(drawerPromptCharsLimit.value) || 200)
);

const drawerHasConflict1 = computed(
  () => drawerAccountHasBizPromo.value && drawerForm.videoStance === "COLLAB"
);

const drawerConflict3Message = computed(() => {
  const hit = findGuideInquiryMatch(drawerForm.videoContextNote);
  if (hit) {
    return `补充背景疑似包含问价或引导私聊词汇「${hit}」，安全守门程序仍会将提问与联系方式转交人工`;
  }
  if (!drawerDirty.value && drawerServerConflict3Msg.value) {
    return drawerServerConflict3Msg.value;
  }
  return "";
});

const drawerStanceLabel = computed(
  () =>
    VIDEO_STANCE_OPTIONS.find((s) => s.value === drawerForm.videoStance)?.label ||
    "沿用默认"
);

const canRunDrawerPreview = computed(
  () =>
    drawerLoaded.value &&
    !drawerLoadError.value &&
    !drawerSaving.value &&
    !drawerPreviewing.value &&
    !drawerLoading.value &&
    !drawerOverLimit.value &&
    drawerPreviewRemaining.value > 0 &&
    drawerPreviewCooldown.value <= 0
);

const canSaveDrawer = computed(
  () =>
    drawerLoaded.value &&
    !drawerLoadError.value &&
    drawerHasPlan.value &&
    !drawerSaving.value &&
    !drawerLoading.value &&
    !drawerOverLimit.value
);

function resolveSmartTab(c) {
  if ((c?.failed || 0) > 0) return "failed";
  if ((c?.manual || 0) > 0) return "manual";
  if ((c?.draft || 0) > 0) return "draft";
  return "manual";
}

function avatarChar(name) {
  return Array.from(String(name || "用户"))[0] || "用";
}

function replyFor(item) {
  const id = String(item.commentId);
  if (id in edits) {
    return edits[id];
  }
  return item.approvedText ?? item.draft ?? "";
}

function manualReplyFor(item) {
  const id = String(item.commentId);
  if (id in edits) {
    return edits[id];
  }
  return item.approvedText ?? item.draft ?? "";
}

function isDraftEdited(item) {
  const current = replyFor(item);
  const original = item.draft ?? "";
  return current !== original;
}

function mapReasonCodeToTag(code, isLong) {
  if (code === "SAFETY") return { key: "SAFETY", cls: "tag-red", text: "安全拦截" };
  if (code === "NEGATIVE") return { key: "NEGATIVE", cls: "tag-red", text: "负面争议" };
  if (code === "QUESTION") return { key: "QUESTION", cls: "tag-amber", text: "含提问" };
  if (code === "UNDECIDED") {
    return {
      key: isLong ? "LONG_600" : "UNDECIDED",
      cls: "tag-gray",
      text: isLong ? "超长评 (>600字)" : "系统未判定",
    };
  }
  if (code === "CHAT") return { key: "CHAT", cls: "tag-gray", text: "闲聊" };
  return null;
}

function manualReasonTags(item, forceManual = false) {
  if (!item) return [];
  const isManualCategory = item.category === "MANUAL" || (forceManual && !item.category);
  if (!isManualCategory) return [];
  if (item.primaryReason === "AUTO_AT_CHAT") return [];

  const isLong = String(item.content || "").length > 600;
  const tags = [];
  const seenKeys = new Set();

  const pushTag = (tag) => {
    if (!tag || seenKeys.has(tag.key) || tags.length >= 2) return;
    seenKeys.add(tag.key);
    tags.push(tag);
  };

  if (item.primaryReason == null || item.primaryReason === "") {
    pushTag({
      key: "LEGACY_MANUAL",
      cls: "tag-gray",
      text: "历史人工",
      title: "历史人工项（未细分原因）",
    });
  } else {
    const pCode = String(item.primaryReason);
    const sCode = item.secondaryReason ? String(item.secondaryReason) : "";
    pushTag(mapReasonCodeToTag(pCode, isLong));
    if (sCode && sCode !== pCode) {
      pushTag(mapReasonCodeToTag(sCode, isLong));
    }
  }

  if (isLong && !seenKeys.has("LONG_600") && tags.length < 2) {
    pushTag({
      key: "LONG_600",
      cls: "tag-gray",
      text: "超长评 (>600字)",
    });
  }

  return tags.slice(0, 2);
}

function chatPreviewExcerpt(text) {
  const raw = String(text ?? "").trim();
  if (!raw) return "原评论已删除";
  if (raw.length <= 100) return raw;
  return `${raw.slice(0, 100)}…`;
}

function draftSourceLabel(item) {
  if (item.primaryReason === "FAST_PRAISE_POOL") {
    return { cls: "tag-green", text: "短语池 ¥0" };
  }
  if (item.category === "THANKS") return { cls: "tag-green", text: "内置规则" };
  return { cls: "tag-gray", text: "AI 拟稿" };
}

function historySourceLabel(item) {
  if (item.state === "DISMISSED" && item.primaryReason === "AUTO_AT_CHAT") {
    return "纯@直通 · ¥0";
  }
  if (item.state === "DISMISSED" && item.primaryReason === "FAST_PRAISE_IGNORE") {
    return "纯水赞直通 · ¥0";
  }
  if (item.primaryReason === "FAST_PRAISE_POOL") {
    return "短语池 ¥0";
  }
  if (item.category === "SUGGESTED") return "AI 拟稿";
  if (item.category === "THANKS") return "内置规则";
  if (item.category === "MANUAL") return "人工处理";
  return "";
}

function historyStateBadge(item) {
  if (item.state === "APPROVED") return { cls: "tag-amber", text: "待发送" };
  if (item.state === "SENT") {
    return {
      cls: "tag-green",
      text: item.playerReplied ? "播放页已回" : "已发送",
    };
  }
  if (item.state === "DISMISSED") {
    if (item.primaryReason === "AUTO_AT_CHAT") {
      return { cls: "tag-gray", text: "自动过滤 · 纯@好友" };
    }
    if (item.primaryReason === "FAST_PRAISE_IGNORE") {
      return { cls: "tag-gray", text: "自动过滤 · 纯水赞" };
    }
    return { cls: "tag-gray", text: "已忽略" };
  }
  if (item.state === "INVALID") {
    return item.playerReplied
      ? { cls: "tag-green", text: "播放页已回" }
      : { cls: "tag-amber", text: "已失效" };
  }
  return { cls: "tag-gray", text: item.state || "已处理" };
}

function isLongPlayerReply(item) {
  return String(item.playerReplyText || "").length > 80;
}

function isReplyExpanded(commentId) {
  return expandedReplyIds.has(String(commentId));
}

function toggleReplyExpand(commentId) {
  const id = String(commentId);
  if (expandedReplyIds.has(id)) expandedReplyIds.delete(id);
  else expandedReplyIds.add(id);
}

function formattedPlayerReplyText(item) {
  const full = String(item.playerReplyText || "");
  if (full.length <= 80 || isReplyExpanded(item.commentId)) {
    return full;
  }
  return `${full.slice(0, 80)}…`;
}

function clearPageSelections() {
  selectedManualIds.clear();
  selectedDraftIds.clear();
  uncheckOverrideIds.clear();
  batchConfirmOpen.value = false;
  clearChatModalOpen.value = false;
}

function setQueueBtnRef(idx, el) {
  queueBtnRefs.value[idx] = el || null;
}

function clearReceiptToasts() {
  for (const timer of receiptToastTimers.values()) {
    clearTimeout(timer);
  }
  receiptToastTimers.clear();
  receiptToasts.value = [];
}

function focusIfUsable(el, fallback) {
  if (el && el.isConnected !== false && !el.disabled && typeof el.focus === "function") {
    el.focus();
    return true;
  }
  const fb = typeof fallback === "function" ? fallback() : fallback;
  if (fb && fb.isConnected !== false && !fb.disabled && typeof fb.focus === "function") {
    fb.focus();
    return true;
  }
  return false;
}

function activeQueueTabFallback() {
  const idx = QUEUE_TABS.findIndex((q) => q.id === activeQueue.value);
  const tabEl = idx >= 0 ? queueBtnRefs.value[idx] : queueBtnRefs.value[0];
  if (tabEl && tabEl.isConnected !== false && !tabEl.disabled) return tabEl;
  const topBtn = topActionsRef.value?.querySelector?.("button:not([disabled])");
  return topBtn || null;
}

function pushReceiptToast(text, kind = "receipt") {
  const id = `rcpt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  receiptToasts.value.unshift({ id, text, kind });
  livePoliteAnnouncement.value = text;
  if (receiptToasts.value.length > 3) {
    const removed = receiptToasts.value.splice(3);
    for (const item of removed) {
      clearTimeout(receiptToastTimers.get(item.id));
      receiptToastTimers.delete(item.id);
    }
  }
  const timer = setTimeout(() => {
    const active = typeof document !== "undefined" ? document.activeElement : null;
    const card = typeof document !== "undefined" ? document.querySelector(`[data-wb-receipt-id="${id}"]`) : null;
    const hadFocus = Boolean(card && active && (active === card || card.contains?.(active)));
    closeReceiptToast(id, undefined, hadFocus);
  }, 4500);
  receiptToastTimers.set(id, timer);
}

function restoreFocusAfterToastClose(event, forceRestore = false) {
  const triggerEl = event?.currentTarget || null;
  nextTick(() => {
    const active = typeof document !== "undefined" ? document.activeElement : null;
    if (!forceRestore && active && active !== document.body && active !== triggerEl) {
      return;
    }
    if (drawerOpen.value && drawerPanelRef.value) {
      const target = drawerPanelRef.value.querySelector?.("button:not([disabled]), input:not([disabled]), textarea:not([disabled])");
      if (target?.focus) {
        target.focus();
      } else {
        drawerPanelRef.value.focus?.();
      }
      return;
    }
    focusIfUsable(activeQueueTabFallback());
  });
}

function closeReceiptToast(id, event, forceRestore = false) {
  clearTimeout(receiptToastTimers.get(id));
  receiptToastTimers.delete(id);
  receiptToasts.value = receiptToasts.value.filter((t) => t.id !== id);
  if (event || forceRestore) restoreFocusAfterToastClose(event, forceRestore);
}

function clearErrorToasts() {
  errorToasts.value = [];
}

function closeErrorToast(id, event) {
  const target = errorToasts.value.find((t) => t.id === id);
  errorToasts.value = errorToasts.value.filter((t) => t.id !== id);
  if (target && actionError.value === target.text) {
    actionError.value = "";
  }
  if (event) restoreFocusAfterToastClose(event);
}

function dismissActionErrorBanner() {
  const text = actionError.value;
  actionError.value = "";
  if (text) {
    errorToasts.value = errorToasts.value.filter((t) => t.text !== text);
  }
  nextTick(() => {
    focusIfUsable(activeQueueTabFallback());
  });
}

function reportActionError(message) {
  const msg = String(message || "操作失败，请重试");
  actionError.value = msg;
  const id = `err_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  errorToasts.value = [
    { id, text: msg },
    ...errorToasts.value.filter((t) => t.text !== msg),
  ].slice(0, 3);
}

function pushDismissUndoToast(commentIds, labelCount) {
  const ids = commentIds.map(String);
  if (!ids.length) return;
  const count = labelCount || ids.length;
  const id = `dundo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  dismissUndoToasts.value.unshift({
    id,
    commentIds: ids,
    count,
    expiresAt: Date.now() + 10000,
  });
  nowMs.value = Date.now();
  livePoliteAnnouncement.value = `已忽略 ${count} 条记录，10 秒内可撤销`;
}

function closeDismissUndoToast(id, event) {
  dismissUndoToasts.value = dismissUndoToasts.value.filter((t) => t.id !== id);
  if (event) restoreFocusAfterToastClose(event);
}

function closeBatchToast(batchKey, event) {
  closedBatchKeys.add(String(batchKey));
  if (event) restoreFocusAfterToastClose(event);
}

async function load(targetSession = session, quiet = false, notifyOnPollChange = false) {
  if (!targetSession) return;
  targetSession.loadController?.abort();
  const loadController = new AbortController();
  targetSession.loadController = loadController;
  const seq = ++loadSeq;
  const prevTotal = data.value ? totalPendingCount.value : null;
  const hasPendingViewSwitch =
    (requestedTab.value !== "auto" &&
      Boolean(loadedQueue.value) &&
      loadedQueue.value !== requestedTab.value) ||
    (requestedTab.value === "history" && loadedHistoryFilter.value !== historyFilter.value);
  const effectiveQuiet = quiet && !hasPendingViewSwitch;

  if (!effectiveQuiet) {
    loading.value = true;
    loadError.value = "";
  }

  try {
    const res = await fetchVideoCommentWatch(
      targetSession.videoId,
      {
        tab: requestedTab.value,
        page: page.value,
        hidePlayerReplied: hidePlayerReplied.value,
        historyFilter: historyFilter.value,
      },
      {
        signal: loadController.signal,
        authUserId: targetSession.actor,
      }
    );
    if (session !== targetSession || seq !== loadSeq) return;
    const payload = res?.data || null;
    if (payload && (!payload.items || payload.items.length === 0) && page.value > 1) {
      page.value = Math.max(1, page.value - 1);
      return load(targetSession, quiet, notifyOnPollChange);
    }
    const prevFocusedBatchKey =
      typeof document !== "undefined" &&
      toastStackRef.value?.contains?.(document.activeElement)
        ? document.activeElement?.closest?.("[data-wb-batch-id]")?.getAttribute?.("data-wb-batch-id") || ""
        : "";
    data.value = payload;
    nowMs.value = Date.now();
    if (payload) {
      const resolved =
        payload.activeTab ||
        (requestedTab.value !== "auto" ? requestedTab.value : resolveSmartTab(payload.counts));
      activeQueue.value = resolved;
      loadedQueue.value = resolved;
      loadedHistoryFilter.value = historyFilter.value;
      if (requestedTab.value === "auto") {
        requestedTab.value = resolved;
      }
      // Remove any selected IDs that became playerReplied or left current page
      const activePageIds = new Set(
        (payload.items || [])
          .filter((it) => !it.playerReplied)
          .map((it) => String(it.commentId))
      );
      for (const id of Array.from(selectedManualIds)) {
        if (!activePageIds.has(id)) selectedManualIds.delete(id);
      }
      for (const id of Array.from(selectedDraftIds)) {
        if (!activePageIds.has(id)) selectedDraftIds.delete(id);
      }
      const activeBatchKeys = new Set(
        (Array.isArray(payload.activeBatches) ? payload.activeBatches : []).map((b, idx) =>
          String(b.batchKey || `batch-${idx}`)
        )
      );
      for (const k of Array.from(closedBatchKeys)) {
        if (!activeBatchKeys.has(k)) closedBatchKeys.delete(k);
      }
      hadActiveServerBatches = liveBatches.value.length > 0;
      if (
        prevFocusedBatchKey &&
        !liveBatches.value.some((b) => String(b.batchKey) === prevFocusedBatchKey)
      ) {
        restoreFocusAfterToastClose(undefined, true);
      }
      if (selectedDraftCount.value === 0 || hasInvalidSelectedDraft.value || !canSendReply.value) {
        const hadFocusInsideBatch =
          batchConfirmOpen.value &&
          typeof document !== "undefined" &&
          batchConfirmWrapRef.value &&
          batchConfirmWrapRef.value.contains?.(document.activeElement);
        batchConfirmOpen.value = false;
        if (hadFocusInsideBatch) {
          nextTick(() => {
            focusIfUsable(activeQueueTabFallback());
          });
        }
      }
      if (notifyOnPollChange && prevTotal !== null && totalPendingCount.value !== prevTotal) {
        emitWatchUpdate();
      }
    }
    loadError.value = "";
  } catch (failure) {
    if (isAbortError(failure) || session !== targetSession || seq !== loadSeq) return;
    if (!effectiveQuiet) {
      loadError.value = extractRequestError(failure, "加载失败，请重试");
    }
  } finally {
    if (session === targetSession && seq === loadSeq) {
      loading.value = false;
    }
  }
}

function switchQueueTab(tabId) {
  if (saving.value || undoingKeys.size > 0) return;
  if (!QUEUE_TABS.some((q) => q.id === tabId)) return;
  if (tabId === activeQueue.value && requestedTab.value === tabId && !loadError.value) {
    return;
  }
  requestedTab.value = tabId;
  activeQueue.value = tabId;
  page.value = 1;
  clearPageSelections();
  load(session);
}

function onQueueKeydown(event, index) {
  let nextIdx = null;
  if (event.key === "ArrowRight") {
    nextIdx = (index + 1) % QUEUE_TABS.length;
  } else if (event.key === "ArrowLeft") {
    nextIdx = (index - 1 + QUEUE_TABS.length) % QUEUE_TABS.length;
  } else if (event.key === "Home") {
    nextIdx = 0;
  } else if (event.key === "End") {
    nextIdx = QUEUE_TABS.length - 1;
  }
  if (nextIdx === null) return;
  event.preventDefault();
  const nextTab = QUEUE_TABS[nextIdx];
  const btnEl = queueBtnRefs.value[nextIdx];
  if (btnEl && typeof btnEl.focus === "function") {
    btnEl.focus();
  }
  switchQueueTab(nextTab.id);
}

async function toggleHidePlayerReplied() {
  if (loading.value || saving.value || undoingKeys.size > 0) return;
  const triggerEl = typeof document !== "undefined" ? document.activeElement : null;
  const prevHide = hidePlayerReplied.value;
  const prevPage = page.value;
  const targetSession = session;
  hidePlayerReplied.value = !prevHide;
  page.value = 1;
  clearPageSelections();
  await load(targetSession);
  if (loadError.value && session === targetSession) {
    hidePlayerReplied.value = prevHide;
    page.value = prevPage;
  }
  if (session === targetSession && typeof document !== "undefined" && document.activeElement === document.body) {
    nextTick(() => {
      if (triggerEl && !triggerEl.disabled && document.contains?.(triggerEl)) {
        triggerEl.focus?.();
      } else {
        const idx = QUEUE_TABS.findIndex((q) => q.id === activeQueue.value);
        (idx >= 0 ? queueBtnRefs.value[idx] : queueBtnRefs.value[0])?.focus?.();
      }
    });
  }
}

function selectHistoryFilter(filterId) {
  if (saving.value || undoingKeys.size > 0) return;
  if (historyFilter.value === filterId && !loadError.value) return;
  historyFilter.value = filterId;
  page.value = 1;
  load(session);
}

async function changePage(delta) {
  const next = page.value + delta;
  if (next < 1 || (delta > 0 && !data.value?.hasMore) || loading.value || saving.value) return;
  const prevPage = page.value;
  page.value = next;
  clearPageSelections();
  await load(session);
  if (loadError.value && session) {
    page.value = prevPage;
  }
}

function onTextEdit(commentId, value) {
  edits[String(commentId)] = value;
}

function onDraftInput(item, value) {
  const id = String(item.commentId);
  edits[id] = value;
  if (!item.playerReplied && !uncheckOverrideIds.has(id)) {
    selectedDraftIds.add(id);
  }
}

function onDraftCheckboxChange(item, checked) {
  const id = String(item.commentId);
  if (item.playerReplied) return;
  if (checked) {
    selectedDraftIds.add(id);
    uncheckOverrideIds.delete(id);
  } else {
    selectedDraftIds.delete(id);
    if (isDraftEdited(item)) {
      uncheckOverrideIds.add(id);
    }
  }
  if (selectedDraftIds.size === 0) {
    batchConfirmOpen.value = false;
  }
}

function toggleSelectAllDrafts(checked) {
  uncheckOverrideIds.clear();
  selectedDraftIds.clear();
  if (checked) {
    for (const it of selectableDraftItems.value) {
      selectedDraftIds.add(String(it.commentId));
    }
  } else {
    batchConfirmOpen.value = false;
  }
}

function onManualCheckboxChange(item, checked) {
  const id = String(item.commentId);
  if (item.playerReplied) return;
  if (checked) selectedManualIds.add(id);
  else selectedManualIds.delete(id);
}

function toggleSelectAllManual(checked) {
  selectedManualIds.clear();
  if (checked) {
    for (const it of selectableManualItems.value) {
      selectedManualIds.add(String(it.commentId));
    }
  }
}

function goBackToWatchCenter() {
  router?.push({ path: "/platform/comment", query: { tab: "watch" } });
}

function goBackToCommentPortal() {
  router?.push("/platform/comment");
}

function goAccountSettings() {
  router?.push({ path: "/platform/comment-watch/settings", query: { from: "watch" } });
}

function resetDrawerState() {
  drawerController?.abort();
  drawerPreviewController?.abort();
  drawerMetaSyncController?.abort();
  drawerMetaSyncController = null;
  drawerSeq += 1;
  drawerPreviewSeq += 1;
  drawerOpen.value = false;
  drawerLoading.value = false;
  drawerLoaded.value = false;
  drawerHasPlan.value = true;
  drawerSaving.value = false;
  drawerPreviewing.value = false;
  drawerLoadError.value = "";
  drawerError.value = "";
  drawerDirty.value = false;
  drawerAccountPromptChars.value = 0;
  drawerServerMergedChars.value = null;
  drawerPromptCharsLimit.value = 200;
  drawerAccountHasBizPromo.value = false;
  drawerServerConflict2Msgs.value = [];
  drawerServerConflict3Msg.value = "";
  drawerPreviewRemaining.value = 10;
  drawerPreviewCooldown.value = 0;
  drawerPreviewCooldownUntil = 0;
  drawerPreviewVisible.value = false;
  drawerPreviewStale.value = false;
  drawerPreviewedStanceLabel.value = "";
  drawerPreviewMode.value = "";
  drawerPreviewNotice.value = "";
  drawerPreviewSamples.value = [];
  drawerForm.videoStance = "DEFAULT";
  drawerForm.videoContextNote = "";
  drawerForm.videoBanWords = [];
  drawerAddingBan.value = false;
  drawerBanInput.value = "";
  drawerBanError.value = "";
  pendingDrawerSyncTopic = "";
  inFlightDrawerSyncConfig = false;
}

function applyVideoConfigData(d) {
  if (!d || typeof d !== "object") return;
  drawerForm.videoStance = String(d.videoStance || "DEFAULT");
  drawerForm.videoContextNote = String(d.videoContextNote || "");
  drawerForm.videoBanWords = Array.isArray(d.videoBanWords)
    ? d.videoBanWords.map(String)
    : [];
  drawerHasPlan.value = d.hasPlan !== false;
  drawerAccountPromptChars.value = Number(d.accountPromptChars) || 0;
  drawerServerMergedChars.value =
    typeof d.mergedPromptChars === "number" ? d.mergedPromptChars : null;
  drawerPromptCharsLimit.value = Number(d.promptCharsLimit) || 200;
  drawerAccountHasBizPromo.value =
    Boolean(d.accountHasBizPromo) ||
    (Array.isArray(d.conflicts) &&
      d.conflicts.some((c) => c?.code === "CONFLICT_1_COLLAB_VS_BIZ_PACK"));
  const serverC2 = Array.isArray(d.conflicts)
    ? d.conflicts.filter((c) => c?.code === "CONFLICT_2_POOL_VS_BAN" && c?.message).map((c) => String(c.message))
    : [];
  drawerServerConflict2Msgs.value = serverC2;
  const serverC3 = Array.isArray(d.conflicts)
    ? d.conflicts.find((c) => c?.code === "CONFLICT_3_GUIDE_INQUIRY")
    : null;
  drawerServerConflict3Msg.value = serverC3?.message ? String(serverC3.message) : "";
  drawerPreviewRemaining.value =
    typeof d.previewRemainingToday === "number" ? d.previewRemainingToday : 10;
  const cd =
    typeof d.previewCooldownSeconds === "number"
      ? Math.max(0, d.previewCooldownSeconds)
      : 0;
  drawerPreviewCooldown.value = cd;
  drawerPreviewCooldownUntil = cd > 0 ? Date.now() + cd * 1000 : 0;
  drawerDirty.value = false;
  drawerLoaded.value = true;
}

async function openFineTuneDrawer(event) {
  if (!session) return;
  drawerMetaSyncController?.abort();
  drawerMetaSyncController = null;
  inFlightDrawerSyncConfig = false;
  drawerTriggerEl =
    event?.currentTarget || (typeof document !== "undefined" ? document.activeElement : null);
  drawerOpen.value = true;
  drawerLoadError.value = "";
  drawerError.value = "";
  drawerPreviewVisible.value = false;
  drawerPreviewStale.value = false;
  drawerPreviewedStanceLabel.value = "";
  drawerPreviewSamples.value = [];
  drawerAddingBan.value = false;
  drawerBanInput.value = "";
  drawerBanError.value = "";
  const targetSession = session;
  await nextTick();
  if (!drawerOpen.value || session !== targetSession) return;
  drawerCloseBtnRef.value?.focus?.();
  await loadVideoFineTuneConfig();
}

function closeFineTuneDrawer() {
  if (drawerSaving.value) return;
  drawerController?.abort();
  drawerPreviewController?.abort();
  drawerMetaSyncController?.abort();
  drawerMetaSyncController = null;
  drawerSeq += 1;
  drawerPreviewSeq += 1;
  drawerLoading.value = false;
  drawerOpen.value = false;
  drawerPreviewing.value = false;
  drawerAddingBan.value = false;
  drawerBanInput.value = "";
  drawerBanError.value = "";
  pendingDrawerSyncTopic = "";
  inFlightDrawerSyncConfig = false;
  drawerBackdropPointerInside = false;
  const target = drawerTriggerEl;
  drawerTriggerEl = null;
  nextTick(() => {
    focusIfUsable(target, activeQueueTabFallback);
  });
}

function onDrawerOverlayPointerDown(event) {
  drawerBackdropPointerInside = event.target !== event.currentTarget;
}

function onDrawerOverlayClick(event) {
  const startedInside = drawerBackdropPointerInside;
  drawerBackdropPointerInside = false;
  if (!startedInside && event.target === event.currentTarget) {
    closeFineTuneDrawer();
  }
}

async function loadVideoFineTuneConfig() {
  if (!session) return;
  const current = session;
  drawerController?.abort();
  drawerPreviewController?.abort();
  drawerMetaSyncController?.abort();
  drawerMetaSyncController = null;
  const controller = new AbortController();
  drawerController = controller;
  const seq = ++drawerSeq;
  drawerLoading.value = true;
  drawerLoaded.value = false;
  drawerLoadError.value = "";
  drawerError.value = "";
  try {
    const res = await fetchVideoCommentWatchConfig(current.videoId, {
      signal: controller.signal,
      authUserId: current.actor,
    });
    if (session !== current || seq !== drawerSeq) return;
    applyVideoConfigData(res?.data || {});
  } catch (failure) {
    if (isAbortError(failure) || session !== current || seq !== drawerSeq) return;
    drawerLoaded.value = false;
    drawerLoadError.value = extractRequestError(failure, "加载单视频微调配置失败，请重试");
  } finally {
    if (session === current && seq === drawerSeq) {
      drawerLoading.value = false;
      flushPendingDrawerSync(current);
    }
  }
}

function markDrawerDirty() {
  drawerEditSeq += 1;
  drawerDirty.value = true;
  drawerError.value = "";
  if (drawerPreviewVisible.value) {
    drawerPreviewStale.value = true;
  }
}

async function startAddDrawerBan() {
  if (drawerForm.videoBanWords.length >= 10) return;
  drawerAddingBan.value = true;
  drawerBanInput.value = "";
  drawerBanError.value = "";
  await nextTick();
  if (drawerBanInputRef.value && typeof drawerBanInputRef.value.focus === "function") {
    drawerBanInputRef.value.focus();
  }
}

function cancelAddDrawerBan({ restoreFocus = false } = {}) {
  drawerAddingBan.value = false;
  drawerBanInput.value = "";
  drawerBanError.value = "";
  if (restoreFocus) {
    nextTick(() => {
      drawerAddBanBtnRef.value?.focus?.();
    });
  }
}

function onDrawerBanKeydown(event) {
  if (isImeComposing(event) || drawerSaving.value) return;
  if (event.key === "Enter") {
    event.preventDefault();
    confirmAddDrawerBan();
  } else if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    cancelAddDrawerBan({ restoreFocus: true });
  }
}

function focusDrawerBanInput() {
  nextTick(() => {
    drawerBanInputRef.value?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    drawerBanInputRef.value?.focus?.();
  });
}

function confirmAddDrawerBan() {
  if (hasControlChars(drawerBanInput.value)) {
    drawerBanError.value = "临时禁答词不可包含控制字符";
    focusDrawerBanInput();
    return false;
  }
  const val = collapseDrawerSpaces(drawerBanInput.value);
  if (val.length < 2 || val.length > 20) {
    drawerBanError.value = "临时禁答词需为 2～20 个字";
    focusDrawerBanInput();
    return false;
  }
  if (drawerForm.videoBanWords.length >= 10) {
    drawerBanError.value = "临时禁答词最多 10 个";
    focusDrawerBanInput();
    return false;
  }
  if (drawerForm.videoBanWords.some((w) => w.toLowerCase() === val.toLowerCase())) {
    drawerBanError.value = "该临时禁答词已存在";
    focusDrawerBanInput();
    return false;
  }
  drawerForm.videoBanWords.push(val);
  drawerAddingBan.value = false;
  drawerBanInput.value = "";
  drawerBanError.value = "";
  markDrawerDirty();
  nextTick(() => {
    if (drawerForm.videoBanWords.length < 10 && drawerAddBanBtnRef.value) {
      drawerAddBanBtnRef.value.focus?.();
    } else {
      const removeBtns = drawerBanComposerRef.value?.querySelectorAll?.(".token-remove");
      const lastRemoveBtn = removeBtns && removeBtns.length > 0 ? removeBtns[removeBtns.length - 1] : null;
      if (lastRemoveBtn && typeof lastRemoveBtn.focus === "function") {
        lastRemoveBtn.focus();
      } else {
        drawerBanComposerRef.value?.focus?.();
      }
    }
  });
  return true;
}

function removeDrawerBan(index) {
  drawerForm.videoBanWords.splice(index, 1);
  markDrawerDirty();
  nextTick(() => {
    const removeBtns = drawerBanComposerRef.value?.querySelectorAll?.(".token-remove");
    if (removeBtns && removeBtns.length > 0) {
      const target = removeBtns[Math.min(index, removeBtns.length - 1)];
      target?.focus?.();
    } else {
      drawerAddBanBtnRef.value?.focus?.();
    }
  });
}

function formatPreviewBlockerLabel(blockedBy) {
  return getPreviewBlockerLabel(blockedBy) || formatGuardBlockerLabel(blockedBy);
}

function drawerSampleTag(sample) {
  if (sample.outcomeType === "REPLY") {
    return { cls: "tag-green", text: "通过" };
  }
  if (
    sample.reasonCode === "SAFETY" ||
    sample.blockedBy === "QUESTION_SAFETY_LOCK_OVERRIDE"
  ) {
    return { cls: "tag-red", text: "安全拦截" };
  }
  return { cls: "tag-amber", text: "转人工" };
}

function drawerSampleReason(sample) {
  if (sample.reasonCode === "SAFETY") {
    const label = formatPreviewBlockerLabel(sample.blockedBy);
    return label
      ? `→ 转人工 · 安全拦截（命中：${label}）`
      : "→ 转人工 · 安全/禁答词拦截";
  }
  if (sample.blockedBy === "QUESTION_SAFETY_LOCK_OVERRIDE") {
    return `→ 转人工 · 含提问（${formatPreviewBlockerLabel(sample.blockedBy)}）`;
  }
  if (sample.blockedBy === "FALLBACK_SAFETY_LOCK") {
    const prefix = sample.reasonCode === "QUESTION" ? "→ 转人工 · 含提问" : "→ 转人工";
    return `${prefix}（${formatPreviewBlockerLabel(sample.blockedBy)}）`;
  }
  if (sample.reasonCode === "QUESTION") {
    return "→ 转人工 · 含提问";
  }
  return "→ 转人工处理";
}

function flushPendingDrawerSync(current) {
  if (!pendingDrawerSyncTopic || !current || session !== current || !drawerOpen.value) return;
  if (drawerSaving.value || drawerLoading.value || drawerPreviewing.value || drawerLoadError.value) {
    return;
  }
  const topic = pendingDrawerSyncTopic;
  pendingDrawerSyncTopic = "";
  syncDrawerMetaSilently(current, topic);
}

function syncDrawerMetaSilently(current, topic = "") {
  if (
    !current ||
    !drawerOpen.value ||
    drawerSaving.value ||
    drawerLoading.value ||
    drawerPreviewing.value ||
    Boolean(drawerLoadError.value)
  ) {
    return;
  }
  drawerMetaSyncController?.abort();
  const hasConfig = topic === "config" || inFlightDrawerSyncConfig;
  if (hasConfig) {
    inFlightDrawerSyncConfig = true;
  }
  const syncCtrl = new AbortController();
  drawerMetaSyncController = syncCtrl;
  const openEditSeq = drawerEditSeq;
  fetchVideoCommentWatchConfig(current.videoId, {
    signal: syncCtrl.signal,
    authUserId: current.actor,
  })
    .then((syncRes) => {
      if (
        session !== current ||
        !drawerOpen.value ||
        drawerSaving.value ||
        drawerPreviewing.value ||
        drawerMetaSyncController !== syncCtrl ||
        !syncRes?.data
      ) {
        if (
          session === current &&
          drawerOpen.value &&
          drawerMetaSyncController === syncCtrl &&
          hasConfig &&
          (drawerSaving.value || drawerPreviewing.value)
        ) {
          pendingDrawerSyncTopic = "config";
        }
        return;
      }
      const meta = syncRes.data;
      const prevAccountChars = drawerAccountPromptChars.value;
      const prevAccountHasBiz = drawerAccountHasBizPromo.value;
      if (!drawerDirty.value && drawerEditSeq === openEditSeq) {
        const prevStance = drawerForm.videoStance;
        const prevNote = drawerForm.videoContextNote;
        const prevBans = JSON.stringify(drawerForm.videoBanWords);
        applyVideoConfigData(meta);
        const formChanged =
          drawerForm.videoStance !== prevStance ||
          drawerForm.videoContextNote !== prevNote ||
          JSON.stringify(drawerForm.videoBanWords) !== prevBans ||
          hasConfig ||
          drawerAccountPromptChars.value !== prevAccountChars ||
          drawerAccountHasBizPromo.value !== prevAccountHasBiz;
        if (formChanged && drawerPreviewVisible.value) {
          drawerPreviewStale.value = true;
        }
        return;
      }
      if (typeof meta.hasPlan === "boolean") {
        drawerHasPlan.value = meta.hasPlan;
      }
      if (typeof meta.accountPromptChars === "number") {
        drawerAccountPromptChars.value = meta.accountPromptChars;
      }
      if (typeof meta.promptCharsLimit === "number") {
        drawerPromptCharsLimit.value = meta.promptCharsLimit;
      }
      if (meta.accountHasBizPromo !== undefined || Array.isArray(meta.conflicts)) {
        drawerAccountHasBizPromo.value =
          Boolean(meta.accountHasBizPromo) ||
          (Array.isArray(meta.conflicts) &&
            meta.conflicts.some((c) => c?.code === "CONFLICT_1_COLLAB_VS_BIZ_PACK"));
      }
      if (
        drawerPreviewVisible.value &&
        (hasConfig ||
          drawerAccountPromptChars.value !== prevAccountChars ||
          drawerAccountHasBizPromo.value !== prevAccountHasBiz)
      ) {
        drawerPreviewStale.value = true;
      }
      if (typeof meta.previewRemainingToday === "number") {
        drawerPreviewRemaining.value = meta.previewRemainingToday;
      }
      if (typeof meta.previewCooldownSeconds === "number") {
        const cd = Math.max(0, meta.previewCooldownSeconds);
        drawerPreviewCooldown.value = cd;
        drawerPreviewCooldownUntil = cd > 0 ? Date.now() + cd * 1000 : 0;
      }
    })
    .catch(() => {})
    .finally(() => {
      if (drawerMetaSyncController === syncCtrl) {
        drawerMetaSyncController = null;
        inFlightDrawerSyncConfig = false;
      }
    });
}

async function runDrawerPreview() {
  if (drawerAddingBan.value && drawerBanInput.value.trim()) {
    if (!confirmAddDrawerBan()) return;
  }
  if (!session || !canRunDrawerPreview.value) return;
  const current = session;
  drawerPreviewController?.abort();
  const controller = new AbortController();
  drawerPreviewController = controller;
  const pSeq = ++drawerPreviewSeq;
  const runEditSeq = drawerEditSeq;
  const runStanceLabel = drawerStanceLabel.value;
  drawerPreviewing.value = true;
  drawerError.value = "";
  let shouldResyncMeta = false;
  try {
    const res = await previewCommentWatchConfig(
      {
        videoId: String(current.videoId),
        videoStance: drawerForm.videoStance,
        videoContextNote: collapseDrawerSpaces(drawerForm.videoContextNote),
        videoBanWords: [...drawerForm.videoBanWords],
      },
      {
        signal: controller.signal,
        authUserId: current.actor,
      }
    );
    if (session !== current || pSeq !== drawerPreviewSeq) return;
    const d = res?.data || {};
    drawerPreviewRemaining.value =
      typeof d.remainingToday === "number"
        ? d.remainingToday
        : Math.max(0, drawerPreviewRemaining.value - 1);
    const cd =
      typeof d.cooldownSeconds === "number" ? Math.max(0, d.cooldownSeconds) : 10;
    drawerPreviewCooldown.value = cd;
    drawerPreviewCooldownUntil = cd > 0 ? Date.now() + cd * 1000 : 0;
    const modifiedMidRun = drawerEditSeq !== runEditSeq;
    drawerPreviewVisible.value = true;
    drawerPreviewStale.value = modifiedMidRun;
    drawerPreviewedStanceLabel.value = runStanceLabel;
    drawerPreviewMode.value = String(d.mode || "RULE_DEMO");
    drawerPreviewNotice.value = String(d.notice || "");
    drawerPreviewSamples.value = Array.isArray(d.samples) ? d.samples : [];
    if (modifiedMidRun) {
      pushReceiptToast("微调配置在试跑途中已改动，当前展示修改前结果，可冷却结束后重新试跑");
    }
  } catch (failure) {
    if (!isAbortError(failure) && session === current && pSeq === drawerPreviewSeq) {
      const msg = extractRequestError(failure, "试跑失败，请稍后重试");
      drawerError.value = msg;
      shouldResyncMeta = isPreviewThrottleError(msg);
    }
  } finally {
    if (session === current && pSeq === drawerPreviewSeq) {
      drawerPreviewing.value = false;
      if (shouldResyncMeta && !pendingDrawerSyncTopic && drawerOpen.value && !drawerLoadError.value) {
        pendingDrawerSyncTopic = "queue";
      }
      flushPendingDrawerSync(current);
      if (drawerOpen.value && typeof document !== "undefined" && document.activeElement === document.body) {
        nextTick(() => {
          drawerCloseBtnRef.value?.focus?.();
        });
      }
    }
  }
}

async function saveFineTuneDrawer() {
  if (drawerAddingBan.value && drawerBanInput.value.trim()) {
    if (!confirmAddDrawerBan()) return;
  }
  if (!session || !canSaveDrawer.value) return;
  const current = session;
  drawerPreviewController?.abort();
  drawerMetaSyncController?.abort();
  drawerMetaSyncController = null;
  if (inFlightDrawerSyncConfig) {
    pendingDrawerSyncTopic = "config";
    inFlightDrawerSyncConfig = false;
  }
  drawerPreviewSeq += 1;
  drawerPreviewing.value = false;
  drawerSaving.value = true;
  drawerError.value = "";
  let saveFailed = false;
  try {
    const res = await saveVideoCommentWatchConfig(
      current.videoId,
      {
        videoStance: drawerForm.videoStance,
        videoContextNote: collapseDrawerSpaces(drawerForm.videoContextNote),
        videoBanWords: [...drawerForm.videoBanWords],
      },
      {
        signal: current.controller.signal,
        authUserId: current.actor,
      }
    );
    if (session !== current) return;
    if (res?.data) {
      applyVideoConfigData(res.data);
    }
    drawerOpen.value = false;
    drawerAddingBan.value = false;
    drawerBanInput.value = "";
    drawerBanError.value = "";
    pendingDrawerSyncTopic = "";
    inFlightDrawerSyncConfig = false;
    const target = drawerTriggerEl;
    drawerTriggerEl = null;
    nextTick(() => {
      focusIfUsable(target, activeQueueTabFallback);
    });
    pushReceiptToast("单视频微调已保存，仅对保存后新巡检评论生效");
    emitWatchUpdate();
  } catch (failure) {
    if (!isAbortError(failure) && session === current) {
      saveFailed = true;
      drawerError.value = extractRequestError(failure, "保存微调失败，请重试");
    }
  } finally {
    if (session === current) {
      drawerSaving.value = false;
      flushPendingDrawerSync(current);
      if (
        saveFailed &&
        drawerOpen.value &&
        typeof document !== "undefined" &&
        document.activeElement === document.body
      ) {
        nextTick(() => {
          drawerCloseBtnRef.value?.focus?.();
        });
      }
    }
  }
}

async function enableOrResumeWatch() {
  if (!session || saving.value || undoingKeys.size > 0) return;
  const current = session;
  saving.value = true;
  actionError.value = "";
  try {
    await setVideoCommentWatchEnabled(current.videoId, true, {
      signal: current.controller.signal,
      authUserId: current.actor,
    });
    if (session !== current) return;
    pushReceiptToast("已开启 72 小时评论值守");
    clearErrorToasts();
    emitWatchUpdate();
    await load(current);
  } catch (failure) {
    if (!isAbortError(failure) && session === current) {
      reportActionError(extractRequestError(failure, "开启值守失败，请重试"));
      emitWatchUpdate();
      await load(current, true);
    }
  } finally {
    if (session === current) {
      saving.value = false;
      if (typeof document !== "undefined" && document.activeElement === document.body) {
        nextTick(() => {
          const topBtns = topActionsRef.value?.querySelectorAll?.("button:not([disabled])");
          const fallbackBtn =
            topBtns && topBtns.length > 0 ? topBtns[topBtns.length - 1] : queueBtnRefs.value[0];
          fallbackBtn?.focus?.();
        });
      }
    }
  }
}

async function openClearChatModal(event) {
  if (counts.value.chat === 0 || saving.value || undoingKeys.size > 0) return;
  clearChatTriggerEl = event?.currentTarget || (typeof document !== "undefined" ? document.activeElement : null);
  clearChatError.value = "";
  clearChatModalOpen.value = true;
  await nextTick();
  if (clearChatCancelBtnRef.value && typeof clearChatCancelBtnRef.value.focus === "function") {
    clearChatCancelBtnRef.value.focus();
  }
}

function closeClearChatModal() {
  if (saving.value) return;
  clearChatModalOpen.value = false;
  clearChatError.value = "";
  clearChatBackdropPointerInside = false;
  const target = clearChatTriggerEl;
  clearChatTriggerEl = null;
  nextTick(() => {
    focusIfUsable(target, activeQueueTabFallback);
  });
}

function onClearChatOverlayPointerDown(event) {
  clearChatBackdropPointerInside = event.target !== event.currentTarget;
}

function onClearChatOverlayClick(event) {
  const startedInside = clearChatBackdropPointerInside;
  clearChatBackdropPointerInside = false;
  if (!startedInside && event.target === event.currentTarget) {
    closeClearChatModal();
  }
}

async function confirmClearChat() {
  if (!session || saving.value || undoingKeys.size > 0) return;
  const current = session;
  saving.value = true;
  clearChatError.value = "";
  actionError.value = "";
  let clearFailed = false;
  let clearSucceeded = false;
  try {
    const res = await batchDismissCommentWatch(
      current.videoId,
      { dismissChatAll: true },
      {
        signal: current.controller.signal,
        authUserId: current.actor,
      }
    );
    if (session !== current) return;
    const dismissedIds = Array.isArray(res?.data?.dismissedIds)
      ? res.data.dismissedIds.map(String)
      : [];
    const count = Number(res?.data?.dismissedCount) || dismissedIds.length;
    selectedManualIds.clear();
    clearChatModalOpen.value = false;
    clearChatTriggerEl = null;
    clearErrorToasts();
    clearSucceeded = true;
    if (dismissedIds.length > 0) {
      pushDismissUndoToast(dismissedIds, count);
    }
    emitWatchUpdate();
    await load(current);
  } catch (failure) {
    if (!isAbortError(failure) && session === current) {
      clearFailed = true;
      const msg = extractRequestError(failure, "清理闲聊失败，请重试");
      clearChatError.value = msg;
      emitWatchUpdate();
      await load(current, true);
    }
  } finally {
    if (session === current) {
      saving.value = false;
      if (clearSucceeded) {
        nextTick(() => {
          focusIfUsable(queueBtnRefs.value[1], activeQueueTabFallback);
        });
      } else if (
        clearFailed &&
        clearChatModalOpen.value &&
        typeof document !== "undefined" &&
        document.activeElement === document.body
      ) {
        nextTick(() => {
          clearChatCancelBtnRef.value?.focus?.();
        });
      }
    }
  }
}

async function openStopWatchModal(event) {
  if (saving.value || undoingKeys.size > 0) return;
  stopModalTriggerEl = event?.currentTarget || (typeof document !== "undefined" ? document.activeElement : null);
  stopWatchError.value = "";
  stopModalOpen.value = true;
  await nextTick();
  if (stopWatchCancelBtnRef.value && typeof stopWatchCancelBtnRef.value.focus === "function") {
    stopWatchCancelBtnRef.value.focus();
  }
}

function closeStopWatchModal() {
  if (saving.value) return;
  stopModalOpen.value = false;
  stopWatchError.value = "";
  stopBackdropPointerInside = false;
  const target = stopModalTriggerEl;
  stopModalTriggerEl = null;
  nextTick(() => {
    focusIfUsable(target, activeQueueTabFallback);
  });
}

function onStopOverlayPointerDown(event) {
  stopBackdropPointerInside = event.target !== event.currentTarget;
}

function onStopOverlayClick(event) {
  const startedInside = stopBackdropPointerInside;
  stopBackdropPointerInside = false;
  if (!startedInside && event.target === event.currentTarget) {
    closeStopWatchModal();
  }
}

async function confirmStopWatch() {
  if (!session || saving.value || undoingKeys.size > 0) return;
  const current = session;
  saving.value = true;
  stopWatchError.value = "";
  actionError.value = "";
  let stopFailed = false;
  let stopSucceeded = false;
  try {
    const res = await stopVideoCommentWatch(current.videoId, {
      signal: current.controller.signal,
      authUserId: current.actor,
    });
    if (session !== current) return;
    stopModalOpen.value = false;
    stopModalTriggerEl = null;
    if (data.value) {
      data.value = {
        ...data.value,
        state: res?.data?.state || "PAUSED",
      };
    }
    clearErrorToasts();
    stopSucceeded = true;
    pushReceiptToast("已停止后续新评论巡检，当前已抓取待办仍可继续处理");
    emitWatchUpdate();
    await load(current);
  } catch (failure) {
    if (!isAbortError(failure) && session === current) {
      stopFailed = true;
      const msg = extractRequestError(failure, "停止值守失败，请重试");
      stopWatchError.value = msg;
      emitWatchUpdate();
      await load(current, true);
    }
  } finally {
    if (session === current) {
      saving.value = false;
      if (stopSucceeded) {
        nextTick(() => {
          const topBtns = topActionsRef.value?.querySelectorAll?.("button:not([disabled])");
          const fallbackBtn =
            topBtns && topBtns.length > 0 ? topBtns[topBtns.length - 1] : activeQueueTabFallback();
          fallbackBtn?.focus?.();
        });
      } else if (
        stopFailed &&
        stopModalOpen.value &&
        typeof document !== "undefined" &&
        document.activeElement === document.body
      ) {
        nextTick(() => {
          stopWatchCancelBtnRef.value?.focus?.();
        });
      }
    }
  }
}

async function sendSingleItem(item) {
  if (!session || saving.value || undoingKeys.size > 0 || item.playerReplied) return;
  const text = replyFor(item).trim();
  if (!text || text.length > 500) return;
  const current = session;
  const cid = String(item.commentId);
  saving.value = true;
  actionError.value = "";
  let shouldRestoreFocus = false;
  try {
    await approveCommentWatchItem(current.videoId, cid, text, {
      signal: current.controller.signal,
      authUserId: current.actor,
    });
    if (session !== current) return;
    delete edits[cid];
    selectedManualIds.delete(cid);
    selectedDraftIds.delete(cid);
    uncheckOverrideIds.delete(cid);
    pushReceiptToast(`已提交对「${item.authorNickname || "观众"}」的回复`);
    pendingDeliveryPollUntil = Date.now() + 90000;
    emitWatchUpdate();
    await load(current);
    clearErrorToasts();
    shouldRestoreFocus = true;
  } catch (failure) {
    if (!isAbortError(failure) && session === current) {
      reportActionError(extractRequestError(failure, "发送失败，请重试"));
      emitWatchUpdate();
      await load(current, true);
    }
  } finally {
    if (session === current) {
      saving.value = false;
      if (shouldRestoreFocus) {
        nextTick(() => {
          if (typeof document !== "undefined" && document.activeElement === document.body) {
            focusIfUsable(activeQueueTabFallback());
          }
        });
      }
    }
  }
}

async function retryFailedItem(item) {
  if (!session || saving.value || undoingKeys.size > 0 || item.playerReplied) return;
  const text = replyFor(item).trim();
  if (!text || text.length > 500) return;
  const current = session;
  const cid = String(item.commentId);
  saving.value = true;
  actionError.value = "";
  let shouldRestoreFocus = false;
  try {
    await retryCommentWatchItem(current.videoId, cid, text, {
      signal: current.controller.signal,
      authUserId: current.actor,
    });
    if (session !== current) return;
    delete edits[cid];
    pushReceiptToast(`已重新提交「${item.authorNickname || "观众"}」的回复`);
    pendingDeliveryPollUntil = Date.now() + 90000;
    emitWatchUpdate();
    await load(current);
    clearErrorToasts();
    shouldRestoreFocus = true;
  } catch (failure) {
    if (!isAbortError(failure) && session === current) {
      reportActionError(extractRequestError(failure, "重新发送失败，请重试"));
      emitWatchUpdate();
      await load(current, true);
    }
  } finally {
    if (session === current) {
      saving.value = false;
      if (shouldRestoreFocus) {
        nextTick(() => {
          if (typeof document !== "undefined" && document.activeElement === document.body) {
            focusIfUsable(activeQueueTabFallback());
          }
        });
      }
    }
  }
}

async function dismissSingleItem(item) {
  if (!session || saving.value || undoingKeys.size > 0) return;
  const current = session;
  const cid = String(item.commentId);
  saving.value = true;
  actionError.value = "";
  let shouldRestoreFocus = false;
  try {
    await dismissCommentWatchItem(current.videoId, cid, {
      signal: current.controller.signal,
      authUserId: current.actor,
    });
    if (session !== current) return;
    selectedManualIds.delete(cid);
    selectedDraftIds.delete(cid);
    pushDismissUndoToast([cid], 1);
    emitWatchUpdate();
    await load(current);
    clearErrorToasts();
    shouldRestoreFocus = true;
  } catch (failure) {
    if (!isAbortError(failure) && session === current) {
      reportActionError(extractRequestError(failure, "忽略失败，请重试"));
      emitWatchUpdate();
      await load(current, true);
    }
  } finally {
    if (session === current) {
      saving.value = false;
      if (shouldRestoreFocus) {
        nextTick(() => {
          if (typeof document !== "undefined" && document.activeElement === document.body) {
            focusIfUsable(activeQueueTabFallback());
          }
        });
      }
    }
  }
}

async function archivePlayerRepliedItem(item) {
  if (!session || saving.value || undoingKeys.size > 0) return;
  const current = session;
  const cid = String(item.commentId);
  saving.value = true;
  actionError.value = "";
  let shouldRestoreFocus = false;
  try {
    await archiveWatchItem(current.videoId, cid, {
      signal: current.controller.signal,
      authUserId: current.actor,
    });
    if (session !== current) return;
    delete edits[cid];
    selectedManualIds.delete(cid);
    selectedDraftIds.delete(cid);
    uncheckOverrideIds.delete(cid);
    pushReceiptToast("已移入已处理（播放页已回）");
    emitWatchUpdate();
    await load(current);
    clearErrorToasts();
    shouldRestoreFocus = true;
  } catch (failure) {
    if (!isAbortError(failure) && session === current) {
      reportActionError(extractRequestError(failure, "归档失败，请重试"));
      emitWatchUpdate();
      await load(current, true);
    }
  } finally {
    if (session === current) {
      saving.value = false;
      if (shouldRestoreFocus) {
        nextTick(() => {
          if (typeof document !== "undefined" && document.activeElement === document.body) {
            focusIfUsable(activeQueueTabFallback());
          }
        });
      }
    }
  }
}

async function batchDismissSelected(mode) {
  if (!session || saving.value || undoingKeys.size > 0) return;
  const ids =
    mode === "manual"
      ? selectableManualItems.value
          .filter((it) => selectedManualIds.has(String(it.commentId)))
          .map((it) => String(it.commentId))
      : selectedDraftRows.value.map((it) => String(it.commentId));
  if (!ids.length) return;

  const current = session;
  saving.value = true;
  actionError.value = "";
  batchConfirmOpen.value = false;
  let shouldRestoreFocus = false;
  try {
    const res = await batchDismissCommentWatch(current.videoId, ids, {
      signal: current.controller.signal,
      authUserId: current.actor,
    });
    if (session !== current) return;
    const dismissedIds = Array.isArray(res?.data?.dismissedIds)
      ? res.data.dismissedIds.map(String)
      : ids;
    const count = Number(res?.data?.dismissedCount) || dismissedIds.length;
    if (mode === "manual") selectedManualIds.clear();
    else {
      selectedDraftIds.clear();
      uncheckOverrideIds.clear();
    }
    clearErrorToasts();
    if (dismissedIds.length > 0) {
      pushDismissUndoToast(dismissedIds, count);
    }
    emitWatchUpdate();
    await load(current);
    shouldRestoreFocus = true;
  } catch (failure) {
    if (!isAbortError(failure) && session === current) {
      reportActionError(extractRequestError(failure, "批量忽略失败，请重试"));
      emitWatchUpdate();
      await load(current, true);
    }
  } finally {
    if (session === current) {
      saving.value = false;
      if (shouldRestoreFocus) {
        nextTick(() => {
          if (typeof document !== "undefined" && (!document.activeElement || document.activeElement === document.body)) {
            focusIfUsable(activeQueueTabFallback());
          }
        });
      }
    }
  }
}

function toggleBatchConfirmPopover() {
  if (
    selectedDraftCount.value === 0 ||
    saving.value ||
    undoingKeys.size > 0 ||
    !canSendReply.value ||
    hasInvalidSelectedDraft.value
  ) {
    return;
  }
  batchConfirmOpen.value = !batchConfirmOpen.value;
  if (batchConfirmOpen.value) {
    nextTick(() => {
      batchConfirmCancelBtnRef.value?.focus?.();
    });
  }
}

function closeBatchConfirmPopover({ restoreFocus = false } = {}) {
  if (!batchConfirmOpen.value) return;
  batchConfirmOpen.value = false;
  if (restoreFocus) {
    nextTick(() => {
      batchConfirmTriggerRef.value?.focus?.();
    });
  }
}

async function confirmBatchApprove() {
  if (!session || saving.value || undoingKeys.size > 0 || selectedDraftCount.value === 0 || !canSendReply.value) return;
  const payloadItems = selectedDraftRows.value.map((it) => ({
    commentId: String(it.commentId),
    text: replyFor(it).trim(),
  }));
  if (payloadItems.some((p) => !p.text || p.text.length > 500)) return;

  const current = session;
  batchConfirmOpen.value = false;
  saving.value = true;
  actionError.value = "";
  let shouldRestoreFocus = false;
  try {
    const res = await batchApproveCommentWatch(current.videoId, payloadItems, {
      signal: current.controller.signal,
      authUserId: current.actor,
    });
    if (session !== current) return;
    clearErrorToasts();
    const result = res?.data || {};
    for (const p of payloadItems) {
      delete edits[p.commentId];
      selectedDraftIds.delete(p.commentId);
      uncheckOverrideIds.delete(p.commentId);
    }
    const skipped = Array.isArray(result.skippedItems) ? result.skippedItems : [];
    if (skipped.length > 0) {
      const deletedCount = skipped.filter((s) => s.reason === "DELETED").length;
      const repliedCount = skipped.filter((s) => s.reason === "PLAYER_REPLIED").length;
      const sentCount = skipped.filter((s) => s.reason === "ALREADY_SENT").length;
      const queuedAlreadyCount = skipped.filter((s) => s.reason === "ALREADY_QUEUED").length;
      const stateChangedCount = skipped.filter((s) => s.reason === "STATE_CHANGED").length;
      const parts = [];
      if (deletedCount > 0) parts.push(`已删 ${deletedCount}`);
      if (repliedCount > 0) parts.push(`播放页已回 ${repliedCount}`);
      if (sentCount > 0) parts.push(`已发出 ${sentCount}`);
      if (queuedAlreadyCount > 0) parts.push(`已在排队中 ${queuedAlreadyCount}`);
      if (stateChangedCount > 0) parts.push(`状态已变更 ${stateChangedCount}`);
      const detail = parts.length > 0 ? `（${parts.join(" · ")}）` : "";
      pushReceiptToast(
        `已排队 ${Number(result.queuedCount) || 0} 条，跳过 ${skipped.length} 条${detail}`
      );
    } else if (Number(result.queuedCount) > 0) {
      livePoliteAnnouncement.value = `已排队 ${Number(result.queuedCount)} 条回复，10 秒内可撤销`;
    }
    if (
      Number(result.queuedCount) > 0 &&
      result.graceEndsAt &&
      Array.isArray(result.queuedIds) &&
      result.queuedIds.length > 0 &&
      data.value
    ) {
      const batchKey = String(result.graceEndsAt);
      const existing = Array.isArray(data.value.activeBatches) ? data.value.activeBatches : [];
      if (!existing.some((b) => String(b.batchKey) === batchKey)) {
        data.value = {
          ...data.value,
          activeBatches: [
            ...existing,
            {
              batchKey,
              graceEndsAt: result.graceEndsAt,
              commentIds: result.queuedIds.map(String),
              count: Number(result.queuedCount),
            },
          ],
        };
        nowMs.value = Date.now();
        hadActiveServerBatches = liveBatches.value.length > 0;
      }
    }
    if (Number(result.queuedCount) > 0) {
      pendingDeliveryPollUntil = Date.now() + 90000;
    }
    emitWatchUpdate();
    await load(current);
    shouldRestoreFocus = true;
  } catch (failure) {
    if (!isAbortError(failure) && session === current) {
      reportActionError(extractRequestError(failure, "批量发送失败，请重试"));
      emitWatchUpdate();
      await load(current, true);
      shouldRestoreFocus = true;
    }
  } finally {
    if (session === current) {
      saving.value = false;
      if (shouldRestoreFocus) {
        nextTick(() => {
          if (typeof document !== "undefined" && (!document.activeElement || document.activeElement === document.body)) {
            focusIfUsable(activeQueueTabFallback());
          }
        });
      }
    }
  }
}

async function undoApproveBatch(batch) {
  if (!session || !batch || saving.value || undoingKeys.has(batch.batchKey)) return;
  const current = session;
  undoingKeys.add(batch.batchKey);
  actionError.value = "";
  let shouldRestoreFocus = false;
  try {
    const res = await batchUndoCommentWatch(
      current.videoId,
      {
        commentIds: batch.commentIds,
        opType: "approve",
      },
      {
        signal: current.controller.signal,
        authUserId: current.actor,
      }
    );
    if (session !== current) return;
    clearErrorToasts();
    closedBatchKeys.delete(batch.batchKey);
    const reverted = Number(res?.data?.revertedCount) || 0;
    const alreadySent = Number(res?.data?.alreadySentCount) || 0;
    const skippedUndo = Number(res?.data?.skippedCount) || 0;
    if (alreadySent > 0 || skippedUndo > 0) {
      const extras = [];
      if (alreadySent > 0) extras.push(`${alreadySent} 条已发出`);
      if (skippedUndo > 0) extras.push(`${skippedUndo} 条已进入发送重试或无法撤回`);
      pushReceiptToast(`已撤回 ${reverted} 条，另有 ${extras.join("、")}`);
    } else if (reverted === 0) {
      pushReceiptToast("该批次已无可撤回的记录");
    } else {
      pushReceiptToast(`已撤回 ${reverted} 条回复，已改字内容已完整保留`);
    }
    emitWatchUpdate();
    await load(current);
    shouldRestoreFocus = true;
  } catch (failure) {
    if (!isAbortError(failure) && session === current) {
      reportActionError(extractRequestError(failure, "撤回批次失败，请重试"));
      emitWatchUpdate();
      await load(current, true);
    }
  } finally {
    if (session === current) {
      undoingKeys.delete(batch.batchKey);
      if (shouldRestoreFocus) {
        nextTick(() => {
          if (typeof document !== "undefined" && (!document.activeElement || document.activeElement === document.body)) {
            focusIfUsable(activeQueueTabFallback());
          }
        });
      }
    }
  }
}

async function undoDismissToast(toast) {
  if (!session || !toast || saving.value || undoingKeys.has(toast.id)) return;
  const current = session;
  undoingKeys.add(toast.id);
  actionError.value = "";
  let shouldRestoreFocus = false;
  try {
    const res = await batchUndoCommentWatch(
      current.videoId,
      {
        commentIds: toast.commentIds,
        opType: "dismiss",
      },
      {
        signal: current.controller.signal,
        authUserId: current.actor,
      }
    );
    if (session !== current) return;
    clearErrorToasts();
    closeDismissUndoToast(toast.id);
    const reverted = Number(res?.data?.revertedCount) || 0;
    const skipped = Number(res?.data?.skippedCount) || 0;
    if (skipped > 0) {
      pushReceiptToast(
        reverted > 0
          ? `已撤销忽略，${reverted} 条已还原，另有 ${skipped} 条已删除或状态已变更`
          : `未能还原：${skipped} 条原评论已删除或状态已变更`
      );
    } else if (reverted === 0) {
      pushReceiptToast("该批忽略记录已无可还原的条目");
    } else {
      pushReceiptToast(`已撤销忽略，${reverted} 条记录已还原到原队列`);
    }
    emitWatchUpdate();
    await load(current);
    shouldRestoreFocus = true;
  } catch (failure) {
    if (!isAbortError(failure) && session === current) {
      reportActionError(extractRequestError(failure, "撤销忽略失败，请重试"));
      emitWatchUpdate();
      await load(current, true);
    }
  } finally {
    if (session === current) {
      undoingKeys.delete(toast.id);
      if (shouldRestoreFocus) {
        nextTick(() => {
          if (typeof document !== "undefined" && (!document.activeElement || document.activeElement === document.body)) {
            focusIfUsable(activeQueueTabFallback());
          }
        });
      }
    }
  }
}

let selfEmittingWatchUpdate = false;
function emitWatchUpdate() {
  selfEmittingWatchUpdate = true;
  try {
    notifyCommentWatchUpdated();
  } finally {
    selfEmittingWatchUpdate = false;
  }
}

function handleDocumentPointerDown(event) {
  if (
    batchConfirmOpen.value &&
    batchConfirmWrapRef.value &&
    !batchConfirmWrapRef.value.contains(event.target)
  ) {
    batchConfirmOpen.value = false;
  }
}

function handleDocumentFocusIn(event) {
  if (
    batchConfirmOpen.value &&
    !saving.value &&
    batchConfirmWrapRef.value &&
    !batchConfirmWrapRef.value.contains(event.target)
  ) {
    batchConfirmOpen.value = false;
  }
}

function isVisibleFocusable(el) {
  if (!el || el.getAttribute?.("aria-hidden") === "true") return false;
  if (el.closest?.('[aria-hidden="true"], [hidden], [inert]')) return false;
  if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
    try {
      let node = el;
      while (node && node.nodeType === 1) {
        const style = window.getComputedStyle(node);
        if (style && (style.display === "none" || style.visibility === "hidden")) return false;
        node = node.parentElement;
      }
    } catch {
      // ignore in mock DOM environments
    }
  }
  return true;
}

function trapDrawerAndToastTab(event) {
  const focusableSelector =
    'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const drawerEls = drawerPanelRef.value
    ? Array.from(drawerPanelRef.value.querySelectorAll(focusableSelector)).filter(isVisibleFocusable)
    : [];
  const toastEls = toastStackRef.value
    ? Array.from(toastStackRef.value.querySelectorAll(focusableSelector)).filter(isVisibleFocusable)
    : [];
  const items = [...drawerEls, ...toastEls];
  if (items.length === 0) {
    trapDialogTabKey(drawerPanelRef.value, event);
    return;
  }
  const active = typeof document !== "undefined" ? document.activeElement : null;
  const idx = items.indexOf(active);
  if (event.shiftKey) {
    if (idx <= 0) {
      event.preventDefault();
      items[items.length - 1].focus();
    }
  } else if (idx === -1 || idx >= items.length - 1) {
    event.preventDefault();
    items[0].focus();
  }
}

function handleDocumentKeydown(event) {
  if (event.defaultPrevented || isImeComposing(event)) return;
  if (event.key === "Tab") {
    if (drawerOpen.value) {
      trapDrawerAndToastTab(event);
    } else if (clearChatModalOpen.value) {
      trapDialogTabKey(clearChatModalCardRef.value, event);
    } else if (stopModalOpen.value) {
      trapDialogTabKey(stopModalCardRef.value, event);
    }
    return;
  }
  if (event.key === "Escape") {
    if (drawerAddingBan.value && !drawerSaving.value) {
      event.preventDefault();
      cancelAddDrawerBan({ restoreFocus: true });
    } else if (drawerOpen.value && !drawerSaving.value) {
      event.preventDefault();
      closeFineTuneDrawer();
    } else if (batchConfirmOpen.value) {
      event.preventDefault();
      closeBatchConfirmPopover({ restoreFocus: true });
    } else if (clearChatModalOpen.value && !saving.value) {
      event.preventDefault();
      closeClearChatModal();
    } else if (stopModalOpen.value && !saving.value) {
      event.preventDefault();
      closeStopWatchModal();
    }
  }
}

function handleVisibilityChange() {
  if (typeof document !== "undefined" && !document.hidden && session) {
    if (!loading.value && !saving.value && undoingKeys.size === 0) {
      nowMs.value = Date.now();
      load(session, true, true);
    }
    if (drawerOpen.value && !drawerLoadError.value) {
      if (drawerSaving.value || drawerLoading.value || drawerPreviewing.value) {
        pendingDrawerSyncTopic = pendingDrawerSyncTopic || "queue";
      } else {
        syncDrawerMetaSilently(session, "");
      }
    }
  }
}

watch(
  () => [props.videoId, user.isLogin, user.user?.userId],
  ([videoId, loggedIn, actor]) => {
    if (!isValidWatchVideoId(videoId)) {
      session?.controller.abort();
      session?.loadController?.abort();
      session = null;
      data.value = null;
      router?.replace?.({ path: "/platform/comment", query: { tab: "watch" } })?.catch?.(() => {});
      return;
    }
    session?.controller.abort();
    session?.loadController?.abort();
    data.value = null;
    loading.value = false;
    saving.value = false;
    loadError.value = "";
    actionError.value = "";
    const initialTab = readRouteTab();
    requestedTab.value = initialTab;
    activeQueue.value = initialTab === "auto" ? "manual" : initialTab;
    loadedQueue.value = "";
    loadedHistoryFilter.value = "all";
    page.value = 1;
    hidePlayerReplied.value = false;
    historyFilter.value = "all";
    clearChatModalOpen.value = false;
    clearChatError.value = "";
    clearChatTriggerEl = null;
    stopModalOpen.value = false;
    stopWatchError.value = "";
    stopModalTriggerEl = null;
    drawerTriggerEl = null;
    hadActiveServerBatches = false;
    pendingDeliveryPollUntil = 0;
    resetDrawerState();
    clearPageSelections();
    expandedReplyIds.clear();
    closedBatchKeys.clear();
    undoingKeys.clear();
    dismissUndoToasts.value = [];
    clearReceiptToasts();
    clearErrorToasts();
    for (const k of Object.keys(edits)) delete edits[k];

    session = loggedIn
      ? {
          videoId: String(videoId),
          actor,
          controller: new AbortController(),
          loadController: null,
        }
      : null;
    load(session);
  },
  { immediate: true }
);

watch(
  () => drawerOpen.value || clearChatModalOpen.value || stopModalOpen.value,
  (open) => {
    syncBodyScrollLock(open);
  }
);

watch(
  () => router?.currentRoute?.value?.query?.tab,
  () => {
    if (!session) return;
    if (data.value && !data.value.available) return;
    const nextTab = readRouteTab();
    if (nextTab !== "auto" && (nextTab !== activeQueue.value || requestedTab.value !== nextTab)) {
      switchQueueTab(nextTab);
    }
  }
);

onMounted(() => {
  unsubscribeWatch = subscribeCommentWatchUpdates((topic) => {
    if (selfEmittingWatchUpdate) return;
    if (session && !loading.value && !saving.value && !drawerSaving.value && undoingKeys.size === 0) {
      load(session, true, false);
    }
    if (session && drawerOpen.value && !drawerLoadError.value) {
      if (drawerSaving.value || drawerLoading.value || drawerPreviewing.value) {
        pendingDrawerSyncTopic =
          topic === "config" || pendingDrawerSyncTopic === "config" ? "config" : topic || "queue";
      } else {
        syncDrawerMetaSilently(session, topic);
      }
    }
  });
  if (typeof document !== "undefined") {
    document.addEventListener("pointerdown", handleDocumentPointerDown);
    document.addEventListener("mousedown", handleDocumentPointerDown);
    document.addEventListener("focusin", handleDocumentFocusIn);
    document.addEventListener("keydown", handleDocumentKeydown);
    document.addEventListener("visibilitychange", handleVisibilityChange);
  }
  tickTimer = setInterval(() => {
    const now = Date.now();
    if (drawerPreviewCooldownUntil > 0) {
      drawerPreviewCooldown.value = Math.max(0, Math.ceil((drawerPreviewCooldownUntil - now) / 1000));
      if (drawerPreviewCooldown.value === 0) drawerPreviewCooldownUntil = 0;
    } else if (drawerPreviewCooldown.value > 0) {
      drawerPreviewCooldown.value = Math.max(0, drawerPreviewCooldown.value - 1);
    }
    const visible = typeof document === "undefined" || !document.hidden;
    const hasCountdowns =
      hadActiveServerBatches || liveBatches.value.length > 0 || dismissUndoToasts.value.length > 0;
    const activeBeforeTick = typeof document !== "undefined" ? document.activeElement : null;
    const focusedBatchKeyBeforeTick =
      activeBeforeTick && toastStackRef.value?.contains?.(activeBeforeTick)
        ? activeBeforeTick.closest?.("[data-wb-batch-id]")?.getAttribute?.("data-wb-batch-id") || ""
        : "";
    if (visible && (hasCountdowns || now - lastHourMinuteTick >= 60000)) {
      nowMs.value = now;
      lastHourMinuteTick = now;
    }
    let batchFocusRestored = false;
    if (
      focusedBatchKeyBeforeTick &&
      !liveBatches.value.some((b) => String(b.batchKey) === focusedBatchKeyBeforeTick)
    ) {
      batchFocusRestored = true;
      restoreFocusAfterToastClose(undefined, true);
    }
    const expiredDismiss = dismissUndoToasts.value.filter((t) => t.expiresAt <= now);
    if (expiredDismiss.length > 0) {
      const active = typeof document !== "undefined" ? document.activeElement : null;
      const hadFocusInExpired = Boolean(
        active &&
        expiredDismiss.some((t) => {
          const card = document.querySelector(`[data-wb-dismiss-id="${t.id}"]`);
          return card && (active === card || card.contains?.(active));
        })
      );
      dismissUndoToasts.value = dismissUndoToasts.value.filter((t) => t.expiresAt > now);
      if (hadFocusInExpired) {
        restoreFocusAfterToastClose(undefined, true);
      }
    }
    if (
      hadActiveServerBatches &&
      liveBatches.value.length === 0 &&
      session &&
      !saving.value &&
      !loading.value &&
      undoingKeys.size === 0
    ) {
      const active = typeof document !== "undefined" ? document.activeElement : null;
      const hadFocusInBatch = Boolean(
        !batchFocusRestored &&
        active &&
        toastStackRef.value?.contains?.(active) &&
        active.closest?.("[data-wb-batch-id]")
      );
      hadActiveServerBatches = false;
      if (hadFocusInBatch) {
        restoreFocusAfterToastClose(undefined, true);
      }
      emitWatchUpdate();
      load(session, true, true);
    }
  }, 1000);
  pollTimer = setInterval(() => {
    if (
      session &&
      !saving.value &&
      !loading.value &&
      undoingKeys.size === 0 &&
      (typeof document === "undefined" || !document.hidden) &&
      (data.value?.state === "ACTIVE" ||
        liveBatches.value.length > 0 ||
        items.value.some((it) => it.state === "APPROVED") ||
        Date.now() < pendingDeliveryPollUntil)
    ) {
      load(session, true, true);
    }
  }, 10000);
});

onBeforeUnmount(() => {
  loadSeq += 1;
  drawerSeq += 1;
  drawerPreviewSeq += 1;
  drawerController?.abort();
  drawerPreviewController?.abort();
  drawerMetaSyncController?.abort();
  drawerMetaSyncController = null;
  inFlightDrawerSyncConfig = false;
  session?.controller.abort();
  session?.loadController?.abort();
  session = null;
  pendingDeliveryPollUntil = 0;
  queueBtnRefs.value = [];
  clearInterval(pollTimer);
  clearInterval(tickTimer);
  unsubscribeWatch?.();
  clearReceiptToasts();
  syncBodyScrollLock(false);
  if (typeof document !== "undefined") {
    document.removeEventListener("pointerdown", handleDocumentPointerDown);
    document.removeEventListener("mousedown", handleDocumentPointerDown);
    document.removeEventListener("focusin", handleDocumentFocusIn);
    document.removeEventListener("keydown", handleDocumentKeydown);
    document.removeEventListener("visibilitychange", handleVisibilityChange);
  }
});
</script>

<template>
  <section class="watch-workbench">
    <div class="wb-breadcrumb-bar">
      <div class="wb-title-wrap">
        <button
          type="button"
          class="btn btn-icon"
          aria-label="返回 AI 值守中心"
          title="返回 AI 值守中心"
          @click="goBackToWatchCenter"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M19 12H5m7-7-7 7 7 7" />
          </svg>
        </button>
        <h1 class="wb-video-title" :title="data?.videoTitle || undefined">
          {{ data?.videoTitle || "评论值守" }}
        </h1>
        <span v-if="data?.available" class="tag" :class="statusPill.cls">{{
          statusPill.text
        }}</span>
      </div>

      <div v-if="data?.available && data.published" ref="topActionsRef" class="wb-top-actions">
        <button
          type="button"
          class="btn btn-soft-brand btn-sm"
          :disabled="loading"
          aria-haspopup="dialog"
          :aria-expanded="drawerOpen"
          aria-controls="fine-tune-drawer-panel"
          @click="openFineTuneDrawer($event)"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="13"
            height="13"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />
          </svg>
          <span>微调</span>
        </button>
        <button
          v-if="data.state === 'ACTIVE'"
          type="button"
          class="btn btn-sm"
          :disabled="saving || loading || undoingKeys.size > 0"
          @click="openStopWatchModal($event)"
        >
          停止值守
        </button>
        <button
          v-else-if="data.state === 'PAUSED' || data.state === 'ENDED' || data.state === 'STOPPED'"
          type="button"
          class="btn btn-primary btn-sm"
          :disabled="saving || loading || undoingKeys.size > 0"
          @click="enableOrResumeWatch"
        >
          重新开启
        </button>
        <button
          v-else
          type="button"
          class="btn btn-primary btn-sm"
          :disabled="saving || loading || undoingKeys.size > 0"
          @click="enableOrResumeWatch"
        >
          开启值守
        </button>
      </div>
    </div>

    <div v-if="loadError" class="wb-error-banner" role="alert">
      <span>{{ loadError }}</span>
      <button type="button" class="btn btn-sm" :disabled="loading" @click="load(session)">重试</button>
    </div>

    <div v-if="actionError" class="wb-error-banner" role="alert">
      <span>{{ actionError }}</span>
      <button type="button" class="btn btn-sm" @click="dismissActionErrorBanner">关闭</button>
    </div>

    <div v-if="!user.isLogin" class="wb-loading-box wb-state-box" role="alert">
      <p class="wb-state-msg">当前未登录，请先登录后查看评论值守工作台。</p>
      <router-link to="/" class="btn btn-primary btn-sm wb-state-link">返回首页</router-link>
    </div>

    <div v-else-if="loading && !data" class="wb-loading-box" role="status">
      正在加载值守工作台…
    </div>

    <div v-else-if="data && !data.available" class="wb-unavailable-box wb-state-box">
      <p class="wb-state-msg">此站点尚未启用评论值守。</p>
      <button type="button" class="btn btn-sm" @click="goBackToCommentPortal">返回评论管理</button>
    </div>

    <div v-else-if="data?.available" class="wb-shell">
      <div class="wb-command-bar" role="toolbar" aria-label="评论值守队列与操作">
        <div class="wb-queue-group">
          <div class="queue-segmented" role="group" aria-label="评论处理队列">
            <button
              v-for="(q, idx) in QUEUE_TABS"
              :key="q.id"
              :ref="(el) => setQueueBtnRef(idx, el)"
              type="button"
              class="queue-btn"
              :aria-pressed="activeQueue === q.id"
              :disabled="saving || undoingKeys.size > 0"
              @click="switchQueueTab(q.id)"
              @keydown="onQueueKeydown($event, idx)"
            >
              <span class="q-dot" :class="q.dotClass" aria-hidden="true" />
              <span>{{ q.label }}</span>
              <span class="q-count" :class="q.dotClass">{{ counts[q.countKey] }}</span>
            </button>
          </div>
          <span v-if="activeQueue !== 'history' && counts.playerReplied > 0" class="tag tag-green wb-replied-pill">
            另有 {{ counts.playerReplied }} 条播放页已回
          </span>
        </div>

        <div v-if="activeQueue === 'failed'" class="wb-cmd-group">
          <span class="wb-failed-note">仅支持单条修改重发或忽略（不含批量发送）</span>
          <span role="separator" aria-orientation="vertical" class="wb-toolbar-sep" />
          <button
            type="button"
            class="btn btn-sm"
            :class="{ 'btn-soft-brand': hidePlayerReplied }"
            :aria-pressed="hidePlayerReplied"
            :disabled="loading || saving || undoingKeys.size > 0"
            @click="toggleHidePlayerReplied"
          >
            {{ hidePlayerReplied ? "显示已回" : "隐藏已回" }}
          </button>
        </div>

        <div v-else-if="activeQueue === 'manual'" class="wb-cmd-group">
          <label class="cb-label">
            <input
              type="checkbox"
              class="cb-modern"
              :checked="isAllManualSelected"
              :indeterminate.prop="isManualIndeterminate"
              :disabled="selectableManualItems.length === 0 || saving || undoingKeys.size > 0"
              @change="toggleSelectAllManual($event.target.checked)"
            />
            <span>全选本页</span>
          </label>
          <button
            type="button"
            class="btn btn-sm"
            :disabled="selectedManualCount === 0 || saving || undoingKeys.size > 0"
            @click="batchDismissSelected('manual')"
          >
            忽略 ({{ selectedManualCount }})
          </button>
          <button
            type="button"
            class="btn btn-amber-outline btn-sm"
            :disabled="counts.chat === 0 || saving || undoingKeys.size > 0"
            @click="openClearChatModal($event)"
          >
            清闲聊 ({{ counts.chat }})
          </button>
          <span role="separator" aria-orientation="vertical" class="wb-toolbar-sep" />
          <button
            type="button"
            class="btn btn-sm"
            :class="{ 'btn-soft-brand': hidePlayerReplied }"
            :aria-pressed="hidePlayerReplied"
            :disabled="loading || saving || undoingKeys.size > 0"
            @click="toggleHidePlayerReplied"
          >
            {{ hidePlayerReplied ? "显示已回" : "隐藏已回" }}
          </button>
        </div>

        <div v-else-if="activeQueue === 'draft'" class="wb-cmd-group">
          <label class="cb-label">
            <input
              type="checkbox"
              class="cb-modern"
              :checked="isAllDraftsSelected"
              :indeterminate.prop="isDraftIndeterminate"
              :disabled="selectableDraftItems.length === 0 || saving || undoingKeys.size > 0"
              @change="toggleSelectAllDrafts($event.target.checked)"
            />
            <span>全选本页</span>
          </label>
          <span class="tag tag-brand">{{ selectedDraftCount }} / 20</span>
          <span role="separator" aria-orientation="vertical" class="wb-toolbar-sep" />
          <button
            type="button"
            class="btn btn-sm"
            :disabled="selectedDraftCount === 0 || saving || undoingKeys.size > 0"
            @click="batchDismissSelected('draft')"
          >
            忽略 ({{ selectedDraftCount }})
          </button>

          <div ref="batchConfirmWrapRef" class="confirm-popover-anchor">
            <button
              ref="batchConfirmTriggerRef"
              type="button"
              class="btn btn-primary btn-sm"
              :disabled="
                selectedDraftCount === 0 ||
                saving ||
                undoingKeys.size > 0 ||
                !canSendReply ||
                hasInvalidSelectedDraft
              "
              aria-haspopup="dialog"
              aria-controls="batch-confirm-popover"
              :aria-expanded="batchConfirmOpen"
              :title="hasInvalidSelectedDraft ? '请先补全或精简所选空白/超长回复' : undefined"
              @click="toggleBatchConfirmPopover"
            >
              批量发送 ({{ selectedDraftCount }})
            </button>

            <div
              v-if="batchConfirmOpen"
              id="batch-confirm-popover"
              class="confirm-popover"
              role="dialog"
              aria-label="批量发送确认"
            >
              <div class="confirm-pop-title">
                确认发出 {{ selectedDraftCount }} 条回复？
              </div>
              <div class="confirm-pop-desc">
                含已改字 <strong>{{ selectedEditedDraftCount }}</strong> 条，10 秒内可撤回
              </div>
              <div class="confirm-pop-actions">
                <button
                  ref="batchConfirmCancelBtnRef"
                  type="button"
                  class="btn btn-sm"
                  @click="closeBatchConfirmPopover({ restoreFocus: true })"
                >
                  取消
                </button>
                <button
                  type="button"
                  class="btn btn-primary btn-sm"
                  :disabled="saving || undoingKeys.size > 0 || selectedDraftCount === 0 || !canSendReply || hasInvalidSelectedDraft"
                  @click="confirmBatchApprove"
                >
                  确认发送
                </button>
              </div>
            </div>
          </div>
          <span role="separator" aria-orientation="vertical" class="wb-toolbar-sep" />
          <button
            type="button"
            class="btn btn-sm"
            :class="{ 'btn-soft-brand': hidePlayerReplied }"
            :aria-pressed="hidePlayerReplied"
            :disabled="loading || saving || undoingKeys.size > 0"
            @click="toggleHidePlayerReplied"
          >
            {{ hidePlayerReplied ? "显示已回" : "隐藏已回" }}
          </button>
        </div>

        <div v-else-if="activeQueue === 'history'" class="wb-cmd-group">
          <div class="history-subfilter-bar" role="group" aria-label="已处理子状态筛选">
            <button
              v-for="f in HISTORY_FILTERS"
              :key="f.id"
              type="button"
              class="seg-btn"
              :class="{ active: historyFilter === f.id }"
              :aria-pressed="historyFilter === f.id"
              :disabled="saving || undoingKeys.size > 0"
              @click="selectHistoryFilter(f.id)"
            >
              {{
                f.id === "pending_send" && liveBatchCommentCount > 0
                  ? `待发送 (${liveBatchCommentCount})`
                  : f.label
              }}
            </button>
          </div>
        </div>
      </div>

      <div v-if="!data.published" class="stopped-banner-strip">
        <span>该视频当前未处于已发布状态，暂不可发送回复。</span>
      </div>
      <div v-else-if="data.state === 'PAUSED'" class="stopped-banner-strip">
        <span>已手动停止后续新评论巡检；当前未处理待办仍可在各队列中继续处理完毕。</span>
        <button
          type="button"
          class="btn btn-sm"
          :disabled="saving || loading || undoingKeys.size > 0"
          @click="enableOrResumeWatch"
        >
          重新开启值守
        </button>
      </div>
      <div v-else-if="data.state === 'NONE' || data.state === 'STOPPED'" class="stopped-banner-strip">
        <span>当前未开启新评论自动巡检，开启后将自动收集接下来 72 小时的新评论。</span>
        <button
          type="button"
          class="btn btn-sm"
          :disabled="saving || loading || undoingKeys.size > 0"
          @click="enableOrResumeWatch"
        >
          开启值守
        </button>
      </div>

      <div class="wb-feed-stage" :aria-busy="loading ? 'true' : 'false'">
        <div
          v-if="
            activeQueue === 'history' &&
            liveBatches.length > 0 &&
            (historyFilter === 'all' || historyFilter === 'pending_send')
          "
          class="history-grace-banner"
        >
          <div class="history-grace-heading">10 秒倒计时发帖队列</div>
          <div
            v-for="batch in liveBatches"
            :key="batch.batchKey"
            class="history-grace-row"
          >
            <span>
              <strong>{{ batch.orderLabel }}</strong> · 将在
              <strong>{{ batch.remainingSeconds }} 秒</strong> 后发出
            </span>
            <button
              type="button"
              class="btn btn-sm"
              :disabled="saving || undoingKeys.has(batch.batchKey)"
              @click="undoApproveBatch(batch)"
            >
              撤销该批
            </button>
          </div>
        </div>

        <div v-if="loading && !items.length" class="empty-state-box" role="status">
          <div class="empty-state-title">正在加载队列记录…</div>
        </div>

        <div
          v-else-if="
            !loadError &&
            !items.length &&
            !(activeQueue === 'history' && historyFilter === 'pending_send' && liveBatches.length > 0)
          "
          class="empty-state-box"
        >
          <div class="empty-state-title">
            {{
              activeQueue === "failed"
                ? hidePlayerReplied
                  ? "已隐藏播放页已回复记录，当前无剩余发送失败记录"
                  : "当前没有发送失败的记录"
                : activeQueue === "manual"
                ? hidePlayerReplied
                  ? "已隐藏播放页已回复记录，当前无剩余需人工评论"
                  : "需人工队列已全部处理完毕"
                : activeQueue === "draft"
                ? hidePlayerReplied
                  ? "已隐藏播放页已回复记录，当前无剩余待确认草稿"
                  : "当前没有待确认的草稿"
                : "该分类下暂无已处理记录"
            }}
          </div>
          <div class="empty-state-actions">
            <button
              v-if="(activeQueue === 'failed' || activeQueue === 'manual' || activeQueue === 'draft') && hidePlayerReplied"
              type="button"
              class="btn btn-sm"
              :disabled="loading || saving || undoingKeys.size > 0"
              @click="toggleHidePlayerReplied"
            >
              显示已回
            </button>
            <button
              v-else-if="activeQueue === 'history' && historyFilter !== 'all'"
              type="button"
              class="btn btn-sm"
              @click="selectHistoryFilter('all')"
            >
              查看全部已处理
            </button>
            <button
              v-else-if="nextPendingQueueTarget"
              type="button"
              class="btn btn-sm"
              @click="switchQueueTab(nextPendingQueueTarget.id)"
            >
              {{ nextPendingQueueTarget.label }}
            </button>
          </div>
        </div>

        <template v-else-if="activeQueue === 'failed' && items.length">
          <article
            v-for="item in items"
            :key="item.commentId"
            class="comment-row"
            :class="{ 'grayed-out': item.playerReplied }"
          >
            <div class="comment-head">
              <div class="comment-author">
                <span class="avatar-circle failed-avatar" aria-hidden="true">{{
                  avatarChar(item.authorNickname)
                }}</span>
                <span class="comment-name" :title="item.authorNickname || '用户'">{{ item.authorNickname || "用户" }}</span>
                <time class="comment-time">{{ formatWatchTime(item.createdAt) }}</time>
              </div>
              <div class="comment-tags">
                <span class="tag tag-red">发送失败</span>
                <span v-if="item.playerReplied" class="tag tag-green">播放页已回</span>
              </div>
            </div>
            <p class="comment-body">{{ item.content ?? "原评论已删除" }}</p>
            <div v-if="item.playerReplied" class="player-reply-box">
              <span class="player-reply-text">
                <strong>播放页已回{{ item.playerReplyAt ? `（${formatWatchTime(item.playerReplyAt)}）` : "" }}：</strong>{{ formattedPlayerReplyText(item) }}
              </span>
              <div class="player-reply-actions">
                <button
                  v-if="isLongPlayerReply(item)"
                  type="button"
                  class="btn btn-icon-xs expand-reply-btn"
                  :class="{ expanded: isReplyExpanded(item.commentId) }"
                  :aria-expanded="isReplyExpanded(item.commentId)"
                  :aria-label="isReplyExpanded(item.commentId) ? '收起完整回复' : '展开完整回复'"
                  :title="isReplyExpanded(item.commentId) ? '收起完整回复' : '展开完整回复'"
                  @click="toggleReplyExpand(item.commentId)"
                >
                  <svg aria-hidden="true" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2">
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
                <button
                  type="button"
                  class="btn btn-xs archive-replied-btn"
                  :disabled="saving || undoingKeys.size > 0"
                  :aria-label="`归档 ${item.authorNickname || '用户'} 的已回评论`"
                  title="移入已处理（播放页已回）"
                  @click="archivePlayerRepliedItem(item)"
                >
                  归档
                </button>
              </div>
            </div>
            <div class="fail-reason-strip">
              <span><strong>失败原因：</strong>{{ item.failReason || "发送请求失败，请修改或重试" }}</span>
            </div>
            <div class="reply-inline-bar">
              <div class="reply-input-wrap">
                <input
                  class="reply-input"
                  maxlength="500"
                  :disabled="saving || item.playerReplied"
                  :value="item.playerReplied ? '播放页已回' : replyFor(item)"
                  :aria-label="`修改回复 ${item.authorNickname || '用户'} 的评论`"
                  placeholder="修改回复内容后重新发送"
                  @input="onTextEdit(item.commentId, $event.target.value)"
                />
                <span v-if="!item.playerReplied" class="char-counter-inline" aria-hidden="true">{{ replyFor(item).length }}/500</span>
              </div>
              <button
                type="button"
                class="btn btn-sm"
                :disabled="item.playerReplied || saving || undoingKeys.size > 0"
                @click="dismissSingleItem(item)"
              >
                忽略
              </button>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                :disabled="
                  saving ||
                  undoingKeys.size > 0 ||
                  item.playerReplied ||
                  !canSendReply ||
                  !replyFor(item).trim() ||
                  replyFor(item).length > 500
                "
                @click="retryFailedItem(item)"
              >
                重新发送
              </button>
            </div>
          </article>
        </template>

        <template v-else-if="activeQueue === 'manual' && items.length">
          <article
            v-for="item in items"
            :key="item.commentId"
            class="comment-row"
            :class="{
              'grayed-out': item.playerReplied,
              'selected-row': !item.playerReplied && selectedManualIds.has(String(item.commentId)),
            }"
          >
            <div class="comment-head">
              <div class="comment-author">
                <label class="cb-hit">
                  <input
                    type="checkbox"
                    class="cb-modern"
                    :aria-label="`选择 ${item.authorNickname || '用户'} 的评论`"
                    :disabled="item.playerReplied || saving || undoingKeys.size > 0"
                    :checked="!item.playerReplied && selectedManualIds.has(String(item.commentId))"
                    @change="onManualCheckboxChange(item, $event.target.checked)"
                  />
                </label>
                <span class="avatar-circle" :class="{ 'gray-avatar': item.playerReplied }" aria-hidden="true">{{
                  avatarChar(item.authorNickname)
                }}</span>
                <span class="comment-name" :title="item.authorNickname || '用户'">{{ item.authorNickname || "用户" }}</span>
                <time class="comment-time">{{ formatWatchTime(item.createdAt) }}</time>
              </div>
              <div class="comment-tags">
                <span
                  v-for="rTag in manualReasonTags(item, true)"
                  :key="rTag.key"
                  class="tag"
                  :class="rTag.cls"
                  :title="rTag.title || undefined"
                >{{ rTag.text }}</span>
                <span v-if="item.playerReplied" class="tag tag-green">播放页已回</span>
              </div>
            </div>

            <p class="comment-body">{{ item.content ?? "原评论已删除" }}</p>

            <div v-if="item.playerReplied" class="player-reply-box">
              <span class="player-reply-text">
                <strong>播放页已回{{ item.playerReplyAt ? `（${formatWatchTime(item.playerReplyAt)}）` : "" }}：</strong>{{ formattedPlayerReplyText(item) }}
              </span>
              <div class="player-reply-actions">
                <button
                  v-if="isLongPlayerReply(item)"
                  type="button"
                  class="btn btn-icon-xs expand-reply-btn"
                  :class="{ expanded: isReplyExpanded(item.commentId) }"
                  :aria-expanded="isReplyExpanded(item.commentId)"
                  :aria-label="isReplyExpanded(item.commentId) ? '收起完整回复' : '展开完整回复'"
                  :title="isReplyExpanded(item.commentId) ? '收起完整回复' : '展开完整回复'"
                  @click="toggleReplyExpand(item.commentId)"
                >
                  <svg aria-hidden="true" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2">
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
                <button
                  type="button"
                  class="btn btn-xs archive-replied-btn"
                  :disabled="saving || undoingKeys.size > 0"
                  :aria-label="`归档 ${item.authorNickname || '用户'} 的已回评论`"
                  title="移入已处理（播放页已回）"
                  @click="archivePlayerRepliedItem(item)"
                >
                  归档
                </button>
              </div>
            </div>

            <div class="reply-inline-bar">
              <div class="reply-input-wrap">
                <input
                  v-if="item.playerReplied"
                  class="reply-input"
                  :aria-label="`${item.authorNickname || '用户'} 的评论播放页已回`"
                  disabled
                  value="播放页已回"
                />
                <template v-else>
                  <input
                    class="reply-input"
                    maxlength="500"
                    :disabled="saving"
                    :aria-label="`回复 ${item.authorNickname || '用户'} 的评论`"
                    placeholder="输入回复内容"
                    :value="manualReplyFor(item)"
                    @input="onTextEdit(item.commentId, $event.target.value)"
                  />
                  <span class="char-counter-inline" aria-hidden="true">{{ manualReplyFor(item).length }}/500</span>
                </template>
              </div>
              <button
                type="button"
                class="btn btn-sm"
                :disabled="item.playerReplied || saving || undoingKeys.size > 0"
                @click="dismissSingleItem(item)"
              >
                忽略
              </button>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                :disabled="
                  item.playerReplied ||
                  saving ||
                  undoingKeys.size > 0 ||
                  !canSendReply ||
                  !manualReplyFor(item).trim() ||
                  manualReplyFor(item).length > 500
                "
                @click="sendSingleItem(item)"
              >
                发送
              </button>
            </div>
          </article>
        </template>

        <template v-else-if="activeQueue === 'draft' && items.length">
          <article
            v-for="item in items"
            :key="item.commentId"
            class="comment-row"
            :class="{
              'grayed-out': item.playerReplied,
              'edited-row': !item.playerReplied && isDraftEdited(item),
              'selected-row': !item.playerReplied && selectedDraftIds.has(String(item.commentId)),
            }"
          >
            <div class="comment-head">
              <div class="comment-author">
                <label class="cb-hit">
                  <input
                    type="checkbox"
                    class="cb-modern"
                    :aria-label="`选择 ${item.authorNickname || '用户'} 的草稿`"
                    :disabled="item.playerReplied || saving || undoingKeys.size > 0"
                    :checked="!item.playerReplied && selectedDraftIds.has(String(item.commentId))"
                    @change="onDraftCheckboxChange(item, $event.target.checked)"
                  />
                </label>
                <span class="avatar-circle" :class="{ 'gray-avatar': item.playerReplied }" aria-hidden="true">{{
                  avatarChar(item.authorNickname)
                }}</span>
                <span class="comment-name" :title="item.authorNickname || '用户'">{{ item.authorNickname || "用户" }}</span>
                <time class="comment-time">{{ formatWatchTime(item.createdAt) }}</time>
              </div>
              <div class="comment-tags">
                <span v-if="item.playerReplied" class="tag tag-green">播放页已回</span>
                <span v-if="!item.playerReplied && isDraftEdited(item)" class="tag tag-brand">
                  已改字
                </span>
                <span class="tag" :class="draftSourceLabel(item).cls">
                  {{ draftSourceLabel(item).text }}
                </span>
              </div>
            </div>

            <p class="comment-body">{{ item.content ?? "原评论已删除" }}</p>

            <div v-if="item.playerReplied" class="player-reply-box">
              <span class="player-reply-text">
                <strong>播放页已回{{ item.playerReplyAt ? `（${formatWatchTime(item.playerReplyAt)}）` : "" }}：</strong>{{ formattedPlayerReplyText(item) }}
              </span>
              <div class="player-reply-actions">
                <button
                  v-if="isLongPlayerReply(item)"
                  type="button"
                  class="btn btn-icon-xs expand-reply-btn"
                  :class="{ expanded: isReplyExpanded(item.commentId) }"
                  :aria-expanded="isReplyExpanded(item.commentId)"
                  :aria-label="isReplyExpanded(item.commentId) ? '收起完整回复' : '展开完整回复'"
                  :title="isReplyExpanded(item.commentId) ? '收起完整回复' : '展开完整回复'"
                  @click="toggleReplyExpand(item.commentId)"
                >
                  <svg aria-hidden="true" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2">
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
                <button
                  type="button"
                  class="btn btn-xs archive-replied-btn"
                  :disabled="saving || undoingKeys.size > 0"
                  :aria-label="`归档 ${item.authorNickname || '用户'} 的已回评论`"
                  title="移入已处理（播放页已回）"
                  @click="archivePlayerRepliedItem(item)"
                >
                  归档
                </button>
              </div>
            </div>

            <div class="reply-inline-bar">
              <div class="reply-input-wrap">
                <input
                  v-if="item.playerReplied"
                  class="reply-input"
                  :aria-label="`${item.authorNickname || '用户'} 的评论播放页已回`"
                  disabled
                  value="播放页已回"
                />
                <template v-else>
                  <input
                    class="reply-input"
                    :class="{ 'is-invalid': selectedDraftIds.has(String(item.commentId)) && (!replyFor(item).trim() || replyFor(item).length > 500) }"
                    :aria-invalid="selectedDraftIds.has(String(item.commentId)) && (!replyFor(item).trim() || replyFor(item).length > 500) ? 'true' : undefined"
                    maxlength="500"
                    :disabled="saving"
                    :aria-label="`编辑对 ${item.authorNickname || '用户'} 的回复草稿`"
                    placeholder="编辑回复草稿"
                    :value="replyFor(item)"
                    @input="onDraftInput(item, $event.target.value)"
                  />
                  <span class="char-counter-inline" aria-hidden="true">{{ replyFor(item).length }}/500</span>
                </template>
              </div>
              <button
                type="button"
                class="btn btn-sm"
                :disabled="item.playerReplied || saving || undoingKeys.size > 0"
                @click="dismissSingleItem(item)"
              >
                忽略
              </button>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                :disabled="
                  item.playerReplied ||
                  saving ||
                  undoingKeys.size > 0 ||
                  !canSendReply ||
                  !replyFor(item).trim() ||
                  replyFor(item).length > 500
                "
                @click="sendSingleItem(item)"
              >
                发送
              </button>
            </div>
          </article>
        </template>

        <template v-else-if="activeQueue === 'history' && items.length">
          <article
            v-for="item in items"
            :key="item.commentId"
            class="comment-row"
          >
            <div class="comment-head">
              <div class="comment-author">
                <span class="avatar-circle gray-avatar" aria-hidden="true">{{
                  avatarChar(item.authorNickname)
                }}</span>
                <span class="comment-name" :title="item.authorNickname || '用户'">{{ item.authorNickname || "用户" }}</span>
                <time class="comment-time">{{ formatWatchTime(item.createdAt) }}</time>
              </div>
              <div class="comment-tags">
                <span
                  v-for="rTag in manualReasonTags(item, false)"
                  :key="rTag.key"
                  class="tag"
                  :class="rTag.cls"
                  :title="rTag.title || undefined"
                >{{ rTag.text }}</span>
                <span v-if="historySourceLabel(item)" class="tag tag-gray">
                  {{ historySourceLabel(item) }}
                </span>
                <span class="tag" :class="historyStateBadge(item).cls">
                  {{ historyStateBadge(item).text }}
                </span>
              </div>
            </div>
            <p class="comment-body">{{ item.content ?? "原评论已删除" }}</p>
            <div
              v-if="
                (item.playerReplied && item.playerReplyText) ||
                ((item.state === 'SENT' || item.state === 'APPROVED') && item.approvedText)
              "
              class="history-reply-quote"
            >
              <span>{{
                item.playerReplied && item.playerReplyText
                  ? `播放页回复：${item.playerReplyText}`
                  : `回复内容：${item.approvedText}`
              }}</span>
            </div>
          </article>
        </template>
      </div>

      <footer v-if="page > 1 || data.hasMore" class="wb-pagination">
        <button
          type="button"
          class="btn btn-sm"
          :disabled="loading || saving || page <= 1"
          @click="changePage(-1)"
        >
          上一页
        </button>
        <span class="wb-page-num">第 {{ page }} 页</span>
        <button
          type="button"
          class="btn btn-sm"
          :disabled="loading || saving || !data.hasMore"
          @click="changePage(1)"
        >
          下一页
        </button>
      </footer>
    </div>

    <div
      v-if="clearChatModalOpen"
      class="modal-overlay clear-chat-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="clear-chat-modal-title"
      @pointerdown="onClearChatOverlayPointerDown"
      @click="onClearChatOverlayClick"
    >
      <div ref="clearChatModalCardRef" class="dialog-card" tabindex="-1">
        <div class="dialog-head">
          <div>
            <h2 id="clear-chat-modal-title" class="dialog-title">
              一键忽略这 {{ clearChatActionLimit }} 条纯闲聊？
            </h2>
            <div class="dialog-sub">
              仅移入「已处理」归档，不会向观众公开发出回复
            </div>
          </div>
          <button
            type="button"
            class="btn btn-icon"
            aria-label="关闭窗口"
            title="关闭"
            :disabled="saving"
            @click="closeClearChatModal"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div class="dialog-body clear-chat-dialog-body">
          <div class="dialog-notice-box">
            以下评论均被系统判定为无提问、无批评的纯闲聊，忽略后 <strong>10 秒内可通过右下角按钮一键撤销还原</strong>。
          </div>
          <div v-if="clearChatError" class="conflict-box hard-red modal-inline-alert" role="alert">
            <span>{{ clearChatError }}</span>
          </div>
          <ul v-if="clearChatPreviewItems.length > 0" class="dialog-preview-list">
            <li
              v-for="chatItem in clearChatPreviewItems"
              :key="chatItem.commentId"
              class="dialog-preview-item"
            >
              <span class="tag tag-gray">闲聊</span>
              <span class="dialog-preview-text">
                <strong>{{ chatItem.authorNickname || "用户" }}：</strong>{{ chatPreviewExcerpt(chatItem.content) }}
              </span>
            </li>
          </ul>
          <div v-if="counts.chat > clearChatPreviewItems.length || counts.chat > 200" class="dialog-preview-more">
            {{
              counts.chat > 200
                ? `本次最多批量忽略 200 条，剩余 ${counts.chat - 200} 条可在下一次继续清理。`
                : clearChatPreviewItems.length > 0
                ? `另有 ${counts.chat - clearChatPreviewItems.length} 条纯闲聊位于其他分页，确认后将一并移入「已处理」。`
                : `共 ${counts.chat} 条纯闲聊位于其他分页，确认后将一并移入「已处理」。`
            }}
          </div>
        </div>
        <div class="dialog-footer">
          <button
            ref="clearChatCancelBtnRef"
            type="button"
            class="btn"
            :disabled="saving"
            @click="closeClearChatModal"
          >
            取消
          </button>
          <button
            type="button"
            class="btn btn-primary"
            :disabled="saving || undoingKeys.size > 0 || counts.chat === 0"
            @click="confirmClearChat"
          >
            确认忽略这 {{ clearChatActionLimit }} 条
          </button>
        </div>
      </div>
    </div>

    <div
      v-if="stopModalOpen"
      class="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="stop-watch-modal-title"
      @pointerdown="onStopOverlayPointerDown"
      @click="onStopOverlayClick"
    >
      <div ref="stopModalCardRef" class="dialog-card" :class="{ danger: totalPendingCount > 0 }" tabindex="-1">
        <div class="dialog-head">
          <div>
            <h2 id="stop-watch-modal-title" class="dialog-title">
              {{
                totalPendingCount > 0
                  ? `停止值守？当前仍有 ${totalPendingCount} 条未处理待办`
                  : "确认停止评论值守？"
              }}
            </h2>
            <div v-if="data?.videoTitle" class="dialog-sub">{{ data.videoTitle }}</div>
          </div>
          <button
            type="button"
            class="btn btn-icon"
            aria-label="关闭窗口"
            title="关闭"
            :disabled="saving"
            @click="closeStopWatchModal"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div class="dialog-body">
          <div class="dialog-notice-box" :class="{ amber: totalPendingCount > 0 }">
            <template v-if="totalPendingCount > 0">
              1. 立即停止后续新评论自动巡检；<br />
              2. 现有 <strong>{{ totalPendingCount }} 条待处理记录</strong> 完整保留，可继续处理，不会清零；<br />
              3. 10 秒倒计时中的批次仍可随时撤销。<template v-if="counts.pending > 0"><br />4. 另有 <strong>{{ counts.pending }} 条已抓取待分析评论</strong> 会暂停等待，重新开启值守后继续处理。</template>
            </template>
            <template v-else>
              停止后将不再巡检后续新评论；正在倒计时的已发送批次仍可按原倒计时撤销或发出。<template v-if="counts.pending > 0">另有 <strong>{{ counts.pending }} 条已抓取待分析评论</strong> 会暂停等待，重新开启值守后继续处理。</template>
            </template>
          </div>
          <div v-if="stopWatchError" class="conflict-box hard-red modal-inline-alert" role="alert">
            <span>{{ stopWatchError }}</span>
          </div>
        </div>
        <div class="dialog-footer">
          <button
            ref="stopWatchCancelBtnRef"
            type="button"
            class="btn"
            :disabled="saving"
            @click="closeStopWatchModal"
          >
            继续值守
          </button>
          <button
            type="button"
            class="btn btn-danger-outline"
            :disabled="saving || undoingKeys.size > 0"
            @click="confirmStopWatch"
          >
            确认停止值守
          </button>
        </div>
      </div>
    </div>

    <div
      v-if="drawerOpen"
      class="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="fine-tune-drawer-title"
      @pointerdown="onDrawerOverlayPointerDown"
      @click="onDrawerOverlayClick"
    >
      <div
        id="fine-tune-drawer-panel"
        ref="drawerPanelRef"
        class="drawer-panel"
        :class="{
          'has-drawer-toasts':
            drawerOpen &&
            !clearChatModalOpen &&
            !stopModalOpen &&
            (visibleBatchToasts.length ||
              liveDismissUndoToasts.length ||
              errorToasts.length ||
              receiptToasts.length),
        }"
        tabindex="-1"
      >
        <div class="drawer-head">
          <div class="drawer-head-main">
            <h2 id="fine-tune-drawer-title" class="drawer-title">单视频微调</h2>
            <div class="drawer-sub" :title="data?.videoTitle || undefined">
              {{ data?.videoTitle || "当前视频" }} · 未填项沿用账号默认
            </div>
            <button
              type="button"
              class="drawer-settings-link"
              :disabled="drawerSaving"
              @click="goAccountSettings"
            >
              账号默认设置
            </button>
          </div>
          <button
            ref="drawerCloseBtnRef"
            type="button"
            class="btn btn-icon"
            aria-label="关闭微调抽屉"
            title="关闭"
            :disabled="drawerSaving"
            @click="closeFineTuneDrawer"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div v-if="drawerLoading" class="drawer-loading-box" role="status">
          正在加载单视频微调配置…
        </div>

        <div v-else-if="drawerLoadError" class="drawer-block">
          <div class="conflict-box hard-red" role="alert">
            <span>{{ drawerLoadError }}</span>
          </div>
          <div class="drawer-footer-actions">
            <button type="button" class="btn btn-sm" @click="loadVideoFineTuneConfig">
              重试加载
            </button>
          </div>
        </div>

        <template v-else-if="drawerLoaded">
          <div class="drawer-block">
            <fieldset class="drawer-field drawer-fieldset">
              <legend class="drawer-label">视频立场</legend>
              <div class="stance-grid">
                <label
                  v-for="st in VIDEO_STANCE_OPTIONS"
                  :key="st.value"
                  class="stance-card-opt"
                  :class="{ checked: drawerForm.videoStance === st.value }"
                >
                  <input
                    v-model="drawerForm.videoStance"
                    type="radio"
                    name="videoStance"
                    :value="st.value"
                    :disabled="drawerSaving"
                    class="visually-hidden"
                    @change="markDrawerDirty"
                  />
                  <span>{{ st.label }}</span>
                </label>
              </div>
            </fieldset>

            <div class="drawer-field">
              <label for="drawer-context-note" class="drawer-label">
                补充背景<span class="drawer-limit">≤120字</span>
              </label>
              <div class="field-input-well textarea-well">
                <textarea
                  id="drawer-context-note"
                  v-model="drawerForm.videoContextNote"
                  class="well-textarea"
                  rows="3"
                  maxlength="120"
                  :disabled="drawerSaving"
                  :aria-invalid="drawerOverLimit ? 'true' : undefined"
                  :aria-describedby="drawerOverLimit ? 'drawer-over-limit-alert' : undefined"
                  placeholder="可补充本条视频拍摄背景、测品方式等（仅用于润色夸赞）"
                  @input="markDrawerDirty"
                />
                <span class="input-count-inline" aria-hidden="true">{{ drawerForm.videoContextNote.length }}/120</span>
              </div>
            </div>

            <div class="drawer-field">
              <span class="drawer-label">
                临时禁答词<span class="drawer-limit">{{ drawerForm.videoBanWords.length }} / 10 词</span>
              </span>
              <div ref="drawerBanComposerRef" class="tag-composer" tabindex="-1">
                <span
                  v-for="(w, idx) in drawerForm.videoBanWords"
                  :key="`${w}-${idx}`"
                  class="token-chip"
                >
                  <span>{{ w }}</span>
                  <button
                    type="button"
                    class="token-remove"
                    :aria-label="`移除临时禁答词 ${w}`"
                    title="移除"
                    :disabled="drawerSaving"
                    @click="removeDrawerBan(idx)"
                  >
                    ×
                  </button>
                </span>
                <span v-if="drawerAddingBan" class="tag-inline-form">
                  <input
                    ref="drawerBanInputRef"
                    v-model="drawerBanInput"
                    class="tag-inline-input"
                    maxlength="20"
                    :disabled="drawerSaving"
                    aria-label="输入临时禁答词"
                    :aria-invalid="drawerBanError ? 'true' : undefined"
                    :aria-describedby="drawerBanError ? 'drawer-ban-error' : undefined"
                    placeholder="输入 2～20 字…"
                    @input="drawerBanError = ''"
                    @keydown="onDrawerBanKeydown"
                  />
                  <button
                    type="button"
                    class="btn btn-primary btn-xs"
                    :disabled="drawerSaving"
                    @click="confirmAddDrawerBan"
                  >
                    确定
                  </button>
                  <button
                    type="button"
                    class="btn btn-xs"
                    :disabled="drawerSaving"
                    @click="cancelAddDrawerBan({ restoreFocus: true })"
                  >
                    取消
                  </button>
                </span>
                <button
                  v-else
                  ref="drawerAddBanBtnRef"
                  type="button"
                  class="tag-add-inline"
                  :disabled="drawerSaving || drawerForm.videoBanWords.length >= 10"
                  @click="startAddDrawerBan"
                >
                  <span>+ 添加</span>
                </button>
              </div>
              <div v-if="drawerBanError" id="drawer-ban-error" class="drawer-field-error" role="alert">
                {{ drawerBanError }}
              </div>
            </div>

            <div class="cap-meter">
              <span :class="{ 'cap-over-text': drawerOverLimit }">
                合并字数：<strong>{{ drawerMergedPromptChars }} / {{ drawerPromptCharsLimit }}</strong>
              </span>
              <div
                class="cap-bar-track"
                role="progressbar"
                aria-label="合并字数占用"
                aria-valuemin="0"
                :aria-valuemax="drawerPromptCharsLimit"
                :aria-valuenow="drawerMergedPromptChars"
              >
                <div
                  class="cap-bar-fill"
                  :class="{ 'over-limit': drawerOverLimit }"
                  :style="{ transform: `scaleX(${drawerMergedPercent / 100})` }"
                />
              </div>
            </div>

            <div v-if="drawerOverLimit" id="drawer-over-limit-alert" class="conflict-box hard-red" role="alert">
              <strong>超限：</strong>
              <span>合并字数已超过 {{ drawerPromptCharsLimit }} 字上限，请精简补充背景或临时禁答词后再保存</span>
            </div>
          </div>

          <div class="drawer-block">
            <div v-if="drawerHasConflict1" class="conflict-box soft-amber" role="status">
              <strong>提示：</strong>
              <span>账号已开启商务推广词包，本条视频已选品牌合作，保存后将放行客观合作说明（外链、微信号与自填禁答词仍 100% 拦截）。</span>
            </div>

            <template v-if="!drawerDirty">
              <div
                v-for="(c2Msg, c2Idx) in drawerServerConflict2Msgs"
                :key="`c2-${c2Idx}`"
                class="conflict-box soft-amber"
                role="status"
              >
                <strong>提示：</strong>
                <span>{{ c2Msg }}</span>
              </div>
            </template>

            <div v-if="drawerConflict3Message" class="conflict-box soft-amber" role="status">
              <strong>提示：</strong>
              <span>{{ drawerConflict3Message }}</span>
            </div>

            <div v-if="drawerPreviewVisible" class="drawer-preview-box" role="status" aria-live="polite">
              <div class="drawer-preview-head">
                <strong>本视频 3 样例试跑结果（剩余 {{ drawerPreviewRemaining }} / 10）</strong>
                <div class="drawer-preview-tags">
                  <span
                    class="tag"
                    :class="drawerPreviewMode === 'LIVE_MODEL' ? 'tag-brand' : 'tag-gray'"
                  >
                    {{ drawerPreviewMode === "LIVE_MODEL" ? "真实模型试跑" : "规则演示模式" }}
                  </span>
                  <span class="tag tag-brand">{{ drawerPreviewedStanceLabel || drawerStanceLabel }}</span>
                  <span v-if="drawerPreviewStale" class="tag tag-amber">配置已修改，可重新试跑</span>
                </div>
              </div>
              <div
                v-if="drawerPreviewNotice"
                class="drawer-preview-notice"
                :class="{
                  'is-override-warn': drawerPreviewSamples.some(
                    (s) => s.blockedBy === 'QUESTION_SAFETY_LOCK_OVERRIDE'
                  ),
                }"
              >
                {{ drawerPreviewNotice }}
              </div>
              <div
                v-for="(sample, idx) in drawerPreviewSamples"
                :key="`drw-sample-${idx}`"
                class="drawer-sample-card"
              >
                <div class="drawer-sample-top">
                  <span class="drawer-sample-comment" :title="sample.commentText">
                    {{ sample.label ? `${sample.label}：` : "" }}“{{ sample.commentText }}”
                  </span>
                  <span class="tag" :class="drawerSampleTag(sample).cls">
                    {{ drawerSampleTag(sample).text }}
                  </span>
                </div>
                <div
                  class="drawer-sample-out"
                  :class="{
                    'is-red':
                      sample.outcomeType !== 'REPLY' &&
                      (sample.reasonCode === 'SAFETY' ||
                        sample.blockedBy === 'QUESTION_SAFETY_LOCK_OVERRIDE'),
                    'is-amber':
                      sample.outcomeType !== 'REPLY' &&
                      sample.reasonCode !== 'SAFETY' &&
                      sample.blockedBy !== 'QUESTION_SAFETY_LOCK_OVERRIDE',
                  }"
                >
                  {{ sample.draft ? `→ ${sample.draft}` : drawerSampleReason(sample) }}
                </div>
              </div>
            </div>

            <div v-if="!drawerHasPlan" class="conflict-box soft-amber" role="alert">
              <strong>提示：</strong>
              <span>请先为该视频开启评论值守后再保存微调</span>
            </div>

            <div v-if="drawerError" class="conflict-box hard-red" role="alert">
              <span>{{ drawerError }}</span>
            </div>

            <div class="drawer-effective-note">
              仅对保存后新巡检评论生效，不改动待确认区已有草稿 · 今日试跑剩余 {{ drawerPreviewRemaining }} / 10
            </div>

            <div class="drawer-footer-actions">
              <button
                type="button"
                class="btn btn-soft-brand"
                :disabled="!canRunDrawerPreview"
                @click="runDrawerPreview"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  width="13"
                  height="13"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                >
                  <polygon points="6 3 20 12 6 21 6 3" />
                </svg>
                <span>{{
                  drawerPreviewing
                    ? "试跑中…"
                    : drawerPreviewRemaining <= 0
                    ? "次数已用完 (0/10)"
                    : drawerPreviewCooldown > 0
                    ? `冷却中 (${drawerPreviewCooldown}s)`
                    : "试跑 3 样例"
                }}</span>
              </button>
              <button
                type="button"
                class="btn btn-primary"
                :disabled="!canSaveDrawer"
                @click="saveFineTuneDrawer"
              >
                {{ drawerSaving ? "保存中…" : "保存微调" }}
              </button>
            </div>
          </div>
        </template>
      </div>
    </div>

    <div class="visually-hidden" role="status" aria-live="polite">
      {{ livePoliteAnnouncement }}
    </div>

    <div
      v-if="
        visibleBatchToasts.length ||
        liveDismissUndoToasts.length ||
        errorToasts.length ||
        receiptToasts.length
      "
      ref="toastStackRef"
      class="wb-toast-stack"
      :class="{
        'drawer-shifted': drawerOpen && !clearChatModalOpen && !stopModalOpen,
      }"
      role="region"
      aria-label="操作反馈与撤回通知"
    >
      <div
        v-for="eToast in errorToasts"
        :key="eToast.id"
        class="toast-card toast-error"
      >
        <div class="toast-row-inner">
          <span class="toast-msg">{{ eToast.text }}</span>
          <button
            type="button"
            class="btn btn-icon-xs toast-error-close"
            aria-label="关闭错误提示"
            title="关闭"
            @click="closeErrorToast(eToast.id, $event)"
          >
            ×
          </button>
        </div>
      </div>
      <div
        v-for="batch in visibleBatchToasts"
        :key="batch.batchKey"
        :data-wb-batch-id="batch.batchKey"
        class="toast-card toast-undo"
      >
        <div class="toast-row-inner">
          <span class="toast-msg">
            <strong>{{ batch.orderLabel }}</strong>将在
            <strong aria-live="off">{{ batch.remainingSeconds }} 秒</strong>后发出
          </span>
          <div class="toast-actions">
            <button
              type="button"
              class="btn btn-sm"
              :disabled="saving || undoingKeys.has(batch.batchKey)"
              @click="undoApproveBatch(batch)"
            >
              撤销
            </button>
            <button
              type="button"
              class="btn btn-icon-xs"
              aria-label="关闭通知"
              title="关闭"
              @click="closeBatchToast(batch.batchKey, $event)"
            >
              ×
            </button>
          </div>
        </div>
      </div>

      <div
        v-for="dToast in liveDismissUndoToasts"
        :key="dToast.id"
        :data-wb-dismiss-id="dToast.id"
        class="toast-card toast-undo"
      >
        <div class="toast-row-inner">
          <span class="toast-msg">
            已忽略 <strong>{{ dToast.count }}</strong> 条记录，<strong aria-live="off">{{ dToast.remainingSeconds }} 秒</strong>内可撤销
          </span>
          <div class="toast-actions">
            <button
              type="button"
              class="btn btn-sm"
              :disabled="saving || undoingKeys.has(dToast.id)"
              @click="undoDismissToast(dToast)"
            >
              撤销
            </button>
            <button
              type="button"
              class="btn btn-icon-xs"
              aria-label="关闭通知"
              title="关闭"
              @click="closeDismissUndoToast(dToast.id, $event)"
            >
              ×
            </button>
          </div>
        </div>
      </div>

      <div
        v-for="rToast in receiptToasts"
        :key="rToast.id"
        :data-wb-receipt-id="rToast.id"
        class="toast-card toast-receipt"
      >
        <div class="toast-row-inner">
          <span class="toast-msg">{{ rToast.text }}</span>
          <button
            type="button"
            class="btn btn-icon-xs"
            aria-label="关闭通知"
            title="关闭"
            @click="closeReceiptToast(rToast.id, $event)"
          >
            ×
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.watch-workbench {
  --brand: #b45538;
  --brand-hover: #9f462b;
  --brand-soft: #fdf2ee;
  --brand-soft-text: #a84c31;
  --brand-border: #f0cfc3;
  --bg-command: #eef2f7;
  --bg-slot: #e2e7f0;
  --red: #c5221f;
  --red-soft: #fef2f2;
  --red-border: #fecaca;
  --amber: #92400e;
  --amber-soft: #fffbeb;
  --amber-border: #fde68a;
  --green: #15803d;
  --green-soft: #f0fdf4;
  --green-border: #bbf7d0;
  --border: #dfe4ec;
  --border-strong: #cdd4e0;
  --text-main: #181b20;
  --text-sub: #525965;
  --text-muted: #5c6472;
  --icon-cb-check: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='3.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M20 6 9 17 4 12'/%3E%3C/svg%3E");
  --icon-cb-dash: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='3.6' stroke-linecap='round'%3E%3Cpath d='M5 12h14'/%3E%3C/svg%3E");
  padding: 6px 8px 32px;
  color: var(--text-main);
  box-sizing: border-box;
}

.wb-breadcrumb-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 2px 2px 12px;
}

.wb-title-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.wb-video-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--text-main);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.wb-top-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.wb-error-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 10px 14px;
  margin-bottom: 12px;
  border-radius: 8px;
  background: var(--red-soft);
  border: 1px solid var(--red-border);
  color: #991b1b;
  font-size: 13px;
}

.wb-error-banner > span {
  min-width: 0;
  overflow-wrap: anywhere;
}

.wb-loading-box,
.wb-unavailable-box {
  padding: 36px 20px;
  text-align: center;
  color: var(--text-sub);
  background: #ffffff;
  border: 1px solid var(--border);
  border-radius: 10px;
}

.wb-state-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

.wb-state-msg {
  margin: 0;
  color: var(--text-main);
  font-size: 14px;
  font-weight: 500;
}

.wb-state-link {
  text-decoration: none;
}

.wb-shell {
  background: #ffffff;
  border: 1px solid #d5dce7;
  border-radius: 11px;
  box-shadow: 0 3px 12px rgba(15, 23, 42, 0.05);
  overflow: visible;
}

.wb-command-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 16px;
  background: var(--bg-command);
  border-bottom: 1px solid #d5dce7;
  border-radius: 10px 10px 0 0;
  flex-wrap: wrap;
}

.wb-cmd-group {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.wb-failed-note {
  font-size: 12px;
  color: var(--text-sub);
}

.wb-toolbar-sep {
  display: inline-block;
  width: 1px;
  height: 20px;
  border-left: 1px solid #c6cfdd;
  margin: 0 2px;
}

@media (max-width: 900px) {
  .wb-toolbar-sep {
    display: none;
  }
}

.wb-queue-group {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.queue-segmented {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  background: var(--bg-slot);
  border: 1px solid #cfd6e3;
  border-radius: 8px;
  flex-wrap: wrap;
}

.queue-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 30px;
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: #464e5b;
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

.queue-btn[aria-pressed="false"]:hover {
  background: rgba(255, 255, 255, 0.65);
  color: var(--text-main);
}

.queue-btn[aria-pressed="true"] {
  background: #ffffff;
  color: var(--text-main);
  font-weight: 700;
  border-color: #c2cad8;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.1);
}

.q-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}

.q-dot.red {
  background: var(--red);
}
.q-dot.amber {
  background: #d97706;
}
.q-dot.green {
  background: #16a34a;
}
.q-dot.gray {
  background: #7f8794;
}

.q-count {
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  padding: 0 6px;
  border-radius: 999px;
  line-height: 17px;
  background: rgba(15, 23, 42, 0.08);
  color: #4b5563;
}

.queue-btn[aria-pressed="true"] .q-count.red {
  background: var(--red-soft);
  color: var(--red);
}
.queue-btn[aria-pressed="true"] .q-count.amber {
  background: var(--amber-soft);
  color: var(--amber);
}
.queue-btn[aria-pressed="true"] .q-count.green {
  background: var(--green-soft);
  color: var(--green);
}

.cb-modern {
  appearance: none;
  width: 16px;
  height: 16px;
  margin: 0;
  border-radius: 5px;
  background-color: #ffffff;
  border: 1.5px solid #8592a6;
  cursor: pointer;
  flex-shrink: 0;
  background-repeat: no-repeat;
  background-position: center;
  background-size: 11px 11px;
}

.cb-modern:hover:not(:disabled):not(:checked):not(:indeterminate) {
  border-color: var(--brand);
  background-color: var(--brand-soft);
}

.cb-modern:checked {
  background-color: var(--brand);
  border-color: var(--brand);
  background-image: var(--icon-cb-check);
}

.cb-modern:indeterminate {
  background-color: var(--brand);
  border-color: var(--brand);
  background-image: var(--icon-cb-dash);
}

.cb-modern:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.cb-label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 30px;
  padding: 0 8px 0 6px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-main);
  cursor: pointer;
  user-select: none;
}

.cb-label:hover {
  background: rgba(255, 255, 255, 0.72);
}

.cb-hit {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 5px;
  cursor: pointer;
  flex-shrink: 0;
}

.confirm-popover-anchor {
  position: relative;
}

.confirm-popover {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  width: 320px;
  max-width: calc(100vw - 32px);
  background: #ffffff;
  border: 1px solid #f59e0b;
  border-radius: 9px;
  box-shadow: 0 12px 30px rgba(15, 23, 42, 0.18);
  padding: 13px 14px;
  z-index: 90;
  box-sizing: border-box;
}

.confirm-pop-title {
  font-size: 13.5px;
  font-weight: 600;
  color: #9a3412;
  margin-bottom: 5px;
}

.confirm-pop-desc {
  font-size: 12.5px;
  color: #4b5563;
  margin-bottom: 11px;
  line-height: 1.5;
}

.confirm-pop-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.history-subfilter-bar {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  background: #e2e7f0;
  padding: 2px;
  border-radius: 6px;
  border: 1px solid #cfd6e3;
  flex-wrap: wrap;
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

.seg-btn:hover {
  background: rgba(255, 255, 255, 0.65);
  color: var(--text-main);
}

.seg-btn.active {
  background: #ffffff;
  color: var(--brand);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

.stopped-banner-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  padding: 8px 16px;
  background: #fffbeb;
  border-bottom: 1px solid #fde68a;
  font-size: 12.5px;
  color: #78350f;
}

.stopped-banner-strip > span {
  min-width: 0;
  overflow-wrap: anywhere;
}

.wb-feed-stage {
  background: #ffffff;
  border-radius: 0 0 10px 10px;
}

.wb-feed-stage[aria-busy="true"] .comment-row {
  opacity: 0.68;
  transition: opacity 150ms ease;
}

.history-grace-banner {
  margin: 12px 16px 4px;
  padding: 10px 13px;
  border-radius: 8px;
  background: #fff7ed;
  border: 1px solid #fed7aa;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.history-grace-heading {
  font-size: 12px;
  font-weight: 700;
  color: #9a3412;
}

.history-grace-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 12.5px;
  color: #7c2d12;
  font-variant-numeric: tabular-nums;
}

.comment-row {
  padding: 14px 18px;
  border-bottom: 1px solid #eef0f4;
}

.comment-row:last-child {
  border-bottom: 0;
}

.comment-row.edited-row {
  background: #fffdfb;
}

.comment-row.selected-row {
  background: #fdf7f4;
}

.comment-row.grayed-out {
  background: #f5f6f8;
  color: #6b7280;
}

.comment-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 6px;
  flex-wrap: wrap;
}

.comment-author {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.avatar-circle {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-weight: 600;
  font-size: 11px;
  background: var(--brand-soft);
  color: var(--brand-soft-text);
  border: 1px solid var(--brand-border);
  flex-shrink: 0;
}

.avatar-circle.failed-avatar {
  background: var(--red-soft);
  color: #b91c1c;
  border-color: var(--red-border);
}

.avatar-circle.gray-avatar {
  background: #e5e7eb;
  color: #4b5563;
  border-color: #d1d5db;
}

.comment-name {
  font-weight: 600;
  color: var(--text-main);
  font-size: 13px;
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.comment-row.grayed-out .comment-name {
  color: #4b5563;
}

.comment-time {
  font-size: 11px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.comment-tags {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}

.comment-body {
  font-size: 14px;
  color: #111318;
  margin: 0 0 9px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.comment-row.grayed-out .comment-body {
  color: #6b7280;
}

.fail-reason-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  padding: 6px 10px;
  margin-bottom: 8px;
  border-radius: 6px;
  background: var(--red-soft);
  border: 1px solid var(--red-border);
  font-size: 12px;
  color: #991b1b;
}

.fail-reason-strip > span {
  min-width: 0;
  overflow-wrap: anywhere;
}

.player-reply-box {
  background: #e5e7eb;
  border-radius: 6px;
  padding: 7px 10px;
  font-size: 12px;
  color: #374151;
  margin-bottom: 8px;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  overflow-wrap: anywhere;
}

.player-reply-text {
  flex: 1;
  min-width: 0;
}

.player-reply-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.expand-reply-btn svg {
  transition: transform 0.15s ease;
}

.expand-reply-btn.expanded svg {
  transform: rotate(180deg);
}

.reply-inline-bar {
  display: flex;
  align-items: center;
  gap: 8px;
}

.reply-input-wrap {
  position: relative;
  flex: 1;
  min-width: 0;
}

.reply-input {
  width: 100%;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  padding: 6px 56px 6px 10px;
  font: inherit;
  font-size: 13px;
  color: var(--text-main);
  background: #ffffff;
  box-sizing: border-box;
}

.reply-input:focus {
  border-color: var(--brand);
}

.reply-input:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
  border-color: var(--brand);
}

.reply-input.is-invalid {
  border-color: var(--red);
  background: #fffafa;
}

.reply-input:disabled {
  background: #e9ebef;
  color: #5c6472;
  cursor: not-allowed;
}

.char-counter-inline {
  position: absolute;
  right: 9px;
  top: 50%;
  transform: translateY(-50%);
  font-size: 11px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.history-reply-quote {
  margin-top: 6px;
  padding: 6px 10px;
  border-radius: 6px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  font-size: 12.5px;
  color: var(--text-sub);
  overflow-wrap: anywhere;
}

.wb-pagination {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 12px 16px;
  border-top: 1px solid #eef0f4;
}

.wb-page-num {
  font-size: 12.5px;
  color: var(--text-sub);
  font-variant-numeric: tabular-nums;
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

.tag-red {
  background: var(--red-soft);
  color: var(--red);
  border-color: var(--red-border);
}
.tag-amber {
  background: var(--amber-soft);
  color: var(--amber);
  border-color: var(--amber-border);
}
.tag-green {
  background: var(--green-soft);
  color: var(--green);
  border-color: var(--green-border);
}
.tag-gray {
  background: #eef1f5;
  color: var(--text-sub);
  border-color: #dce1ea;
}
.tag-brand {
  background: var(--brand-soft);
  color: var(--brand-soft-text);
  border-color: var(--brand-border);
  font-variant-numeric: tabular-nums;
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-width: 28px;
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
  font-variant-numeric: tabular-nums;
  box-sizing: border-box;
}

.btn:hover:not(:disabled) {
  background: #f5f7fa;
  border-color: #b7c0cf;
}

.btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.btn-sm {
  min-height: 28px;
  padding: 4px 10px;
  font-size: 12px;
}

.btn-icon {
  width: 30px;
  height: 30px;
  min-width: 30px;
  min-height: 30px;
  padding: 0;
}

.btn-icon-xs {
  width: 24px;
  height: 24px;
  min-width: 24px;
  min-height: 24px;
  padding: 0;
  font-size: 13px;
  line-height: 1;
  flex-shrink: 0;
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

.btn-danger-outline {
  background: #ffffff;
  border-color: #f5a8a1;
  color: var(--red);
}

.btn-danger-outline:hover:not(:disabled) {
  background: var(--red-soft);
  border-color: #ef867c;
}

.btn-amber-outline {
  background: var(--amber-soft);
  border-color: #f5c26b;
  color: var(--amber);
}

.btn-amber-outline:hover:not(:disabled) {
  background: #fef3c7;
  border-color: #eab308;
}

.btn-soft-brand {
  background: var(--brand-soft);
  border-color: var(--brand-border);
  color: var(--brand-soft-text);
}

.btn-soft-brand:hover:not(:disabled) {
  background: #fae6de;
  border-color: #e6b8a6;
}

.btn-xs {
  min-width: 24px;
  min-height: 24px;
  padding: 0 8px;
  font-size: 11.5px;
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

/* Single-Video Fine-Tune Slide-Over Drawer */
.drawer-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.38);
  z-index: 1200;
  display: flex;
  justify-content: flex-end;
  overscroll-behavior: contain;
}

.drawer-panel {
  width: 540px;
  max-width: 100vw;
  height: 100%;
  background: #ffffff;
  border-left: 1px solid var(--border);
  box-shadow: -12px 0 36px rgba(15, 23, 42, 0.16);
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  overflow-y: auto;
  overscroll-behavior: contain;
  box-sizing: border-box;
}

.drawer-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  border-bottom: 1px solid var(--border);
  padding-bottom: 10px;
}

.drawer-head-main {
  min-width: 0;
}

.drawer-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--text-main);
}

.drawer-sub {
  font-size: 12px;
  color: var(--text-muted);
  margin-top: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.drawer-settings-link {
  margin-top: 6px;
  padding: 2px 8px;
  min-height: 24px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: #f8fafc;
  color: var(--brand-soft-text);
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
}

.drawer-settings-link:hover:not(:disabled) {
  background: var(--brand-soft);
  border-color: var(--brand-border);
}

.drawer-settings-link:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.drawer-loading-box {
  padding: 40px 16px;
  text-align: center;
  color: var(--text-sub);
  font-size: 13px;
}

.drawer-block {
  padding: 0;
  border: 0;
  background: #ffffff;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.drawer-block + .drawer-block {
  padding-top: 14px;
  border-top: 1px solid #eef0f4;
}

.drawer-fieldset {
  border: 0;
  padding: 0;
  margin: 0;
  min-width: 0;
}

.drawer-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.drawer-label {
  font-size: 12.5px;
  font-weight: 600;
  color: #334155;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.drawer-limit {
  font-size: 11px;
  font-weight: 400;
  color: var(--text-muted);
}

.stance-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 7px;
}

.stance-card-opt {
  display: flex;
  align-items: center;
  padding: 8px 10px;
  border-radius: 7px;
  border: 1px solid transparent;
  background: #f0f3f8;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--text-main);
  cursor: pointer;
}

.stance-card-opt:hover:not(.checked) {
  background: #e9eef6;
}

.stance-card-opt.checked {
  background: var(--brand-soft);
  border-color: rgba(180, 85, 56, 0.35);
  color: var(--brand);
  font-weight: 600;
}

.stance-card-opt:focus-within {
  outline: 2px solid var(--brand);
  outline-offset: 1px;
}

.field-input-well {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 10px;
  background: #f0f3f8;
  border: 1px solid transparent;
  border-radius: 7px;
  box-sizing: border-box;
}

.field-input-well:hover:not(:focus-within) {
  background: #e9eef6;
}

.field-input-well:focus-within {
  background: #ffffff;
  border-color: var(--brand);
  box-shadow: 0 0 0 3px rgba(180, 85, 56, 0.12);
}

.field-input-well:has(:focus-visible) {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}

.field-input-well.textarea-well {
  padding: 8px 10px;
  align-items: flex-end;
  flex-direction: column;
  gap: 4px;
}

.well-textarea {
  width: 100%;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.45;
  color: var(--text-main);
  resize: vertical;
  padding: 0;
}

.well-textarea:focus,
#app .watch-workbench .well-textarea:focus-visible {
  outline: none;
}

.input-count-inline {
  font-size: 11px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.tag-composer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  min-height: 38px;
  padding: 5px 8px;
  background: #f0f3f8;
  border: 1px solid transparent;
  border-radius: 7px;
}

.token-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 5px 2px 9px;
  border-radius: 999px;
  background: #ffffff;
  border: 1px solid rgba(15, 23, 42, 0.1);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
  font-size: 12px;
  color: var(--text-main);
}

.token-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  min-width: 24px;
  min-height: 24px;
  padding: 0;
  border-radius: 999px;
  border: 1px solid transparent;
  background: #eef1f6;
  color: var(--text-sub);
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}

.token-remove:hover:not(:disabled) {
  background: #e2e6ef;
  border-color: #cbd5e1;
  color: var(--text-main);
}

.tag-add-inline {
  display: inline-flex;
  align-items: center;
  min-height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  border: 1px dashed #b4bfd0;
  background: #ffffff;
  color: var(--text-sub);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.tag-add-inline:hover:not(:disabled) {
  border-color: var(--brand);
  border-style: solid;
  color: var(--brand-soft-text);
  background: var(--brand-soft);
}

.tag-add-inline:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.tag-inline-form {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: #ffffff;
  border: 1px solid var(--brand);
  border-radius: 999px;
  padding: 2px 4px 2px 9px;
}

.tag-inline-form:has(:focus-visible) {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}

.tag-inline-input {
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 12px;
  width: 112px;
  color: var(--text-main);
}

.tag-inline-input:focus,
#app .watch-workbench .tag-inline-input:focus-visible {
  outline: none;
}

.drawer-field-error {
  font-size: 11.5px;
  color: var(--red);
}

.cap-meter {
  background: #f8f9fb;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 7px 11px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--text-sub);
}

.cap-over-text {
  color: var(--red);
  font-weight: 700;
}

.cap-bar-track {
  width: 150px;
  height: 7px;
  background: #e2e6ee;
  border-radius: 999px;
  overflow: hidden;
  flex-shrink: 0;
}

.cap-bar-fill {
  width: 100%;
  height: 100%;
  background: var(--brand);
  border-radius: 999px;
  transform-origin: left center;
  transition: transform 120ms ease;
}

.cap-bar-fill.over-limit {
  background: var(--red);
}

.conflict-box {
  border-radius: 7px;
  padding: 8px 11px;
  font-size: 12px;
  line-height: 1.45;
  display: flex;
  align-items: flex-start;
  gap: 4px;
}

.conflict-box strong {
  white-space: nowrap;
  flex-shrink: 0;
}

.conflict-box > span {
  min-width: 0;
  overflow-wrap: anywhere;
  flex: 1;
}

.conflict-box.hard-red {
  background: var(--red-soft);
  border: 1px solid var(--red-border);
  color: #991b1b;
}

.conflict-box.soft-amber {
  background: var(--amber-soft);
  border: 1px solid var(--amber-border);
  color: #92400e;
}

.drawer-preview-box {
  padding: 10px 11px;
  border-radius: 8px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.drawer-preview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 12px;
}

.drawer-preview-tags {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.drawer-preview-notice {
  font-size: 11.5px;
  color: var(--text-sub);
}

.drawer-preview-notice.is-override-warn {
  padding: 6px 9px;
  border-radius: 6px;
  background: var(--red-soft);
  border: 1px solid var(--red-border);
  color: #991b1b;
}

.drawer-sample-card {
  background: #ffffff;
  border: 1px solid #e1e6ef;
  border-radius: 6px;
  padding: 8px 10px;
  font-size: 12px;
  line-height: 1.45;
}

.drawer-sample-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 3px;
}

.drawer-sample-comment {
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.drawer-sample-out {
  color: var(--text-main);
  overflow-wrap: anywhere;
}

.drawer-sample-out.is-red {
  color: var(--red);
}

.drawer-sample-out.is-amber {
  color: var(--amber);
}

.drawer-effective-note {
  font-size: 12px;
  color: var(--text-muted);
}

.drawer-footer-actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
}

.clear-chat-dialog-body {
  max-height: 60vh;
  overflow-y: auto;
}

.dialog-preview-list {
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dialog-preview-item {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  padding: 7px 10px;
  font-size: 12.5px;
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.dialog-preview-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

.dialog-preview-more {
  margin-top: 8px;
  font-size: 12px;
  color: var(--text-sub);
}

.empty-state-box {
  padding: 38px 20px;
  text-align: center;
  color: var(--text-sub);
}

.empty-state-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-main);
}

.empty-state-actions {
  margin-top: 12px;
  display: flex;
  justify-content: center;
  gap: 8px;
}

.modal-inline-alert {
  margin-top: 10px;
}

.modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.46);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1240;
  padding: 16px;
  overscroll-behavior: contain;
}

.dialog-card {
  width: 100%;
  max-width: 500px;
  max-height: calc(100dvh - 32px);
  display: flex;
  flex-direction: column;
  background: #ffffff;
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  box-shadow: 0 20px 50px rgba(15, 23, 42, 0.22);
  overflow: hidden;
}

.dialog-card.danger {
  border: 2px solid #fca5a5;
}

.dialog-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 20px 12px;
  border-bottom: 1px solid #eef2f6;
}

.dialog-head > div {
  min-width: 0;
}

.dialog-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--text-main);
}

.dialog-sub {
  margin-top: 2px;
  font-size: 12px;
  color: var(--text-muted);
  overflow-wrap: anywhere;
}

.dialog-body {
  flex: 1;
  min-height: 0;
  padding: 14px 20px;
  overflow-y: auto;
  overscroll-behavior: contain;
  font-size: 13px;
  line-height: 1.55;
}

.dialog-notice-box {
  border-radius: 8px;
  padding: 10px 12px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  line-height: 1.6;
}

.dialog-notice-box.amber {
  background: var(--amber-soft);
  border-color: var(--amber-border);
  color: #78350f;
}

.dialog-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  padding: 12px 20px 16px;
  border-top: 1px solid #eef2f6;
  background: #fafbfd;
}

.wb-toast-stack {
  position: fixed;
  right: 24px;
  bottom: 24px;
  z-index: 1100;
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 440px;
  max-width: calc(100vw - 32px);
  pointer-events: none;
  transition: transform 150ms ease;
}

.wb-toast-stack.drawer-shifted {
  transform: translateX(-540px);
  z-index: 1210;
}

@media (max-width: 1080px) {
  .wb-toast-stack.drawer-shifted {
    transform: none;
    top: auto;
    bottom: 16px;
    left: 16px;
    right: 16px;
    width: auto;
    max-width: none;
    max-height: 152px;
    overflow-y: auto;
    pointer-events: auto;
    overscroll-behavior: contain;
    z-index: 1210;
  }
  .drawer-panel.has-drawer-toasts {
    padding-bottom: 192px;
  }
}

.toast-card {
  pointer-events: auto;
  border-radius: 9px;
  padding: 10px 13px;
  box-shadow: 0 10px 26px rgba(15, 23, 42, 0.16);
  font-size: 12.5px;
}

.toast-card.toast-error {
  background: var(--red-soft);
  border: 1px solid #f87171;
  color: #991b1b;
}

.toast-error-close {
  border-color: #fca5a5;
  color: #991b1b;
}

.toast-error-close:hover:not(:disabled) {
  background: #fee2e2;
  border-color: #f87171;
}

.toast-card.toast-undo {
  background: #fffbeb;
  border: 1px solid #f59e0b;
  color: #78350f;
}

.toast-card.toast-receipt {
  background: #f0fdf4;
  border: 1px solid #86efac;
  color: #14532d;
}

.toast-row-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.toast-msg {
  min-width: 0;
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
  line-height: 1.45;
}

.toast-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

@media (max-width: 900px) {
  .confirm-popover {
    position: fixed;
    left: 50%;
    right: auto;
    top: auto;
    bottom: 20px;
    transform: translateX(-50%);
    width: min(360px, calc(100vw - 24px));
    z-index: 1250;
  }
}

@media (max-width: 699px) {
  .watch-workbench {
    padding: 0 0 20px;
  }
  .wb-breadcrumb-bar {
    flex-wrap: wrap;
  }
  .wb-title-wrap {
    flex: 1 1 100%;
  }
  .wb-top-actions {
    margin-left: auto;
  }
  .reply-inline-bar {
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  .reply-input-wrap {
    flex: 1 1 100%;
  }
  .wb-toast-stack {
    right: 16px;
    bottom: 16px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .expand-reply-btn svg,
  .cap-bar-fill,
  .wb-toast-stack,
  .wb-feed-stage[aria-busy="true"] .comment-row {
    transition: none;
  }
}
</style>
