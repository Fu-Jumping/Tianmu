<script setup>
/* global defineProps, defineEmits, defineExpose */
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from "vue";
import {
  collapseWatchSpaces,
  extractRequestError,
  fetchVideoCommentWatchConfig,
  findGuideInquiryMatch,
  formatPreviewSampleReason,
  formatPreviewSampleTag,
  isAbortError,
  isImeComposing,
  isPreviewThrottleError,
  previewCommentWatchConfig,
  sanitizeSnippetValue,
  saveVideoCommentWatchConfig,
  trapDialogTabKey,
  validateBanWordInput,
} from "@/api/commentWatch";

const props = defineProps({
  videoId: { type: String, required: true },
  videoTitle: { type: String, default: "" },
  authUserId: { type: [String, Number], default: "" },
  hasToasts: { type: Boolean, default: false },
});

const emit = defineEmits(["update:open", "saved", "toast", "open-settings"]);

const VIDEO_STANCE_OPTIONS = [
  { value: "DEFAULT", label: "沿用默认" },
  { value: "SELF_BOUGHT", label: "纯自购 · 非推广" },
  { value: "COLLAB", label: "品牌合作 · 客观说明" },
  { value: "TUTORIAL", label: "原创教程" },
];

const drawerOpen = ref(false);
const drawerPanelRef = ref(null);
const drawerCloseBtnRef = ref(null);
const drawerLoading = ref(false);
const drawerLoaded = ref(false);
const drawerAvailable = ref(true);
const drawerHasPlan = ref(true);
const drawerSaving = ref(false);
const drawerPreviewing = ref(false);
const drawerLoadError = ref("");
const drawerError = ref("");
const drawerDirty = ref(false);
const drawerBanWordsDirty = ref(false);
const drawerAccountPromptChars = ref(0);
const drawerServerMergedChars = ref(null);
const drawerPromptCharsLimit = ref(200);
const drawerAccountHasBizPromo = ref(false);
const drawerServerConflict2Msgs = ref([]);
const drawerServerConflict3Msg = ref("");
const drawerPreviewRemaining = ref(10);
const drawerPreviewCooldown = ref(0);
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

let drawerPreviewCooldownUntil = 0;
let cooldownTimer = null;
let drawerTriggerEl = null;
let drawerBackdropPointerInside = false;
let drawerController = null;
let drawerSaveController = null;
let drawerPreviewController = null;
let drawerMetaSyncController = null;
let drawerSeq = 0;
let drawerPreviewSeq = 0;
let drawerEditSeq = 0;
let pendingDrawerSyncTopic = "";
let inFlightDrawerSyncConfig = false;
let sessionToken = 0;

function nowMonotonicMs() {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

const VIDEO_STANCE_SNIPPET_LABELS = {
  SELF_BOUGHT: "纯自购非推广",
  COLLAB: "品牌合作客观说明",
  TUTORIAL: "原创教程",
};

function buildVideoSnippet(target) {
  const parts = [];
  if (target.videoStance && target.videoStance !== "DEFAULT") {
    const label = VIDEO_STANCE_SNIPPET_LABELS[target.videoStance] || target.videoStance;
    parts.push(`视频立场:${label}`);
  }
  const note = sanitizeSnippetValue(target.videoContextNote);
  if (note) parts.push(`背景:${note}`);
  const bans = (target.videoBanWords || []).map((w) => sanitizeSnippetValue(w)).filter(Boolean);
  if (bans.length > 0) parts.push(`本片禁答:${bans.join("、")}`);
  return parts.join("；");
}

const drawerMergedPromptChars = computed(() => {
  if (!drawerDirty.value && drawerServerMergedChars.value !== null) {
    return drawerServerMergedChars.value;
  }
  const accLen = Number(drawerAccountPromptChars.value) || 0;
  const vidSnippet = buildVideoSnippet(drawerForm);
  return accLen + (accLen > 0 && vidSnippet.length > 0 ? 1 : 0) + vidSnippet.length;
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
    return `补充背景疑似含引导词「${hit}」，安全守门程序仍会拦截外链与联系方式`;
  }
  if (!drawerDirty.value && drawerServerConflict3Msg.value) {
    return drawerServerConflict3Msg.value;
  }
  return "";
});

const drawerStanceLabel = computed(
  () => VIDEO_STANCE_OPTIONS.find((s) => s.value === drawerForm.videoStance)?.label || "沿用默认"
);

const canRunDrawerPreview = computed(
  () =>
    drawerLoaded.value &&
    drawerAvailable.value &&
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
    drawerAvailable.value &&
    !drawerLoadError.value &&
    drawerHasPlan.value &&
    !drawerSaving.value &&
    !drawerLoading.value &&
    !drawerOverLimit.value
);

function stopCooldownTimer() {
  if (cooldownTimer) {
    clearInterval(cooldownTimer);
    cooldownTimer = null;
  }
}

function startCooldownTimer() {
  if (cooldownTimer || !drawerOpen.value || drawerPreviewCooldownUntil <= 0) return;
  cooldownTimer = setInterval(() => {
    const rem = Math.max(0, Math.ceil((drawerPreviewCooldownUntil - nowMonotonicMs()) / 1000));
    drawerPreviewCooldown.value = rem;
    if (rem === 0) {
      drawerPreviewCooldownUntil = 0;
      stopCooldownTimer();
    }
  }, 250);
}

function setDrawerCooldown(seconds) {
  const cd = Math.max(0, Number(seconds) || 0);
  drawerPreviewCooldown.value = cd;
  if (cd > 0) {
    drawerPreviewCooldownUntil = nowMonotonicMs() + cd * 1000;
    startCooldownTimer();
  } else {
    drawerPreviewCooldownUntil = 0;
    stopCooldownTimer();
  }
}

function restoreFocusIfUsable(target) {
  if (target && target.isConnected !== false && !target.disabled && typeof target.focus === "function") {
    target.focus();
  }
}

watch(drawerOpen, (isOpen) => {
  emit("update:open", isOpen);
  if (isOpen) startCooldownTimer();
  else stopCooldownTimer();
});

function resetForSwitch() {
  sessionToken += 1;
  stopCooldownTimer();
  drawerController?.abort();
  drawerSaveController?.abort();
  drawerSaveController = null;
  drawerPreviewController?.abort();
  drawerMetaSyncController?.abort();
  drawerMetaSyncController = null;
  drawerSeq += 1;
  drawerPreviewSeq += 1;
  drawerOpen.value = false;
  drawerLoading.value = false;
  drawerLoaded.value = false;
  drawerAvailable.value = true;
  drawerHasPlan.value = true;
  drawerSaving.value = false;
  drawerPreviewing.value = false;
  drawerLoadError.value = "";
  drawerError.value = "";
  drawerDirty.value = false;
  drawerBanWordsDirty.value = false;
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
  drawerBackdropPointerInside = false;
  drawerTriggerEl = null;
}

function applyVideoConfigData(d) {
  if (!d || typeof d !== "object") return;
  drawerForm.videoStance = String(d.videoStance || "DEFAULT");
  drawerForm.videoContextNote = String(d.videoContextNote || "");
  drawerForm.videoBanWords = Array.isArray(d.videoBanWords) ? d.videoBanWords.map(String) : [];
  drawerAvailable.value = d.available !== false;
  drawerHasPlan.value = d.hasPlan !== false;
  drawerAccountPromptChars.value = Number(d.accountPromptChars) || 0;
  drawerServerMergedChars.value =
    typeof d.mergedPromptChars === "number" ? d.mergedPromptChars : null;
  drawerPromptCharsLimit.value = Number(d.promptCharsLimit) || 200;
  drawerAccountHasBizPromo.value =
    Boolean(d.accountHasBizPromo) ||
    (Array.isArray(d.conflicts) &&
      d.conflicts.some((c) => c?.code === "CONFLICT_1_COLLAB_VS_BIZ_PACK"));
  drawerServerConflict2Msgs.value = Array.isArray(d.conflicts)
    ? d.conflicts.filter((c) => c?.code === "CONFLICT_2_POOL_VS_BAN" && c?.message).map((c) => String(c.message))
    : [];
  const serverC3 = Array.isArray(d.conflicts)
    ? d.conflicts.find((c) => c?.code === "CONFLICT_3_GUIDE_INQUIRY")
    : null;
  drawerServerConflict3Msg.value = serverC3?.message ? String(serverC3.message) : "";
  drawerPreviewRemaining.value =
    typeof d.previewRemainingToday === "number" ? d.previewRemainingToday : 10;
  setDrawerCooldown(typeof d.previewCooldownSeconds === "number" ? d.previewCooldownSeconds : 0);
  drawerDirty.value = false;
  drawerBanWordsDirty.value = false;
  drawerLoaded.value = true;
}

async function open(event) {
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
  const token = sessionToken;
  await nextTick();
  if (!drawerOpen.value || sessionToken !== token) return;
  drawerCloseBtnRef.value?.focus?.();
  await loadVideoFineTuneConfig();
}

function close() {
  if (drawerSaving.value) return;
  stopCooldownTimer();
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
    restoreFocusIfUsable(target);
  });
}

function onDrawerOverlayPointerDown(event) {
  drawerBackdropPointerInside = event.target !== event.currentTarget;
}

function onDrawerOverlayClick(event) {
  const startedInside = drawerBackdropPointerInside;
  drawerBackdropPointerInside = false;
  if (!startedInside && event.target === event.currentTarget) {
    close();
  }
}

async function loadVideoFineTuneConfig() {
  const token = sessionToken;
  const vid = String(props.videoId);
  const actor = props.authUserId;
  drawerController?.abort();
  drawerPreviewController?.abort();
  drawerMetaSyncController?.abort();
  drawerMetaSyncController = null;
  pendingDrawerSyncTopic = "";
  inFlightDrawerSyncConfig = false;
  const controller = new AbortController();
  drawerController = controller;
  const seq = ++drawerSeq;
  drawerLoading.value = true;
  drawerLoaded.value = false;
  drawerLoadError.value = "";
  drawerError.value = "";
  try {
    const res = await fetchVideoCommentWatchConfig(vid, {
      signal: controller.signal,
      authUserId: actor,
    });
    if (sessionToken !== token || seq !== drawerSeq) return;
    applyVideoConfigData(res?.data || {});
  } catch (failure) {
    if (isAbortError(failure) || sessionToken !== token || seq !== drawerSeq) return;
    drawerLoaded.value = false;
    drawerLoadError.value = extractRequestError(failure, "加载单视频微调配置失败，请重试");
  } finally {
    if (sessionToken === token && seq === drawerSeq) {
      drawerLoading.value = false;
      flushPendingDrawerSync(token);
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
  drawerBanInputRef.value?.focus?.();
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
  const res = validateBanWordInput(drawerBanInput.value, drawerForm.videoBanWords, {
    maxCount: 10,
    label: "临时禁答词",
  });
  if (!res.ok) {
    drawerBanError.value = res.error;
    focusDrawerBanInput();
    return false;
  }
  drawerForm.videoBanWords.push(res.value);
  drawerAddingBan.value = false;
  drawerBanInput.value = "";
  drawerBanError.value = "";
  drawerBanWordsDirty.value = true;
  markDrawerDirty();
  nextTick(() => {
    if (drawerForm.videoBanWords.length < 10 && drawerAddBanBtnRef.value) {
      drawerAddBanBtnRef.value.focus?.();
    } else {
      const removeBtns = drawerBanComposerRef.value?.querySelectorAll?.(".token-remove");
      const last = removeBtns && removeBtns.length > 0 ? removeBtns[removeBtns.length - 1] : null;
      (last || drawerBanComposerRef.value)?.focus?.();
    }
  });
  return true;
}

function removeDrawerBan(index) {
  drawerForm.videoBanWords.splice(index, 1);
  drawerBanWordsDirty.value = true;
  markDrawerDirty();
  nextTick(() => {
    const removeBtns = drawerBanComposerRef.value?.querySelectorAll?.(".token-remove");
    if (removeBtns && removeBtns.length > 0) {
      removeBtns[Math.min(index, removeBtns.length - 1)]?.focus?.();
    } else {
      drawerAddBanBtnRef.value?.focus?.();
    }
  });
}

function drawerSampleTag(sample) {
  return formatPreviewSampleTag(sample, { isFresh: false });
}

function drawerSampleReason(sample) {
  return formatPreviewSampleReason(sample);
}

function flushPendingDrawerSync(token) {
  if (!pendingDrawerSyncTopic || sessionToken !== token || !drawerOpen.value) return;
  if (drawerSaving.value || drawerLoading.value || drawerPreviewing.value || drawerLoadError.value) {
    return;
  }
  const topic = pendingDrawerSyncTopic;
  pendingDrawerSyncTopic = "";
  syncFromExternal(topic);
}

function syncFromExternal(topic = "") {
  if (!drawerOpen.value) return;
  const isConfigTopic = topic === "config" || topic === "videoConfig";
  if (drawerSaving.value || drawerLoading.value || drawerPreviewing.value || Boolean(drawerLoadError.value)) {
    if (isConfigTopic) pendingDrawerSyncTopic = topic;
    return;
  }
  const token = sessionToken;
  drawerMetaSyncController?.abort();
  const hasConfig = isConfigTopic || inFlightDrawerSyncConfig;
  if (hasConfig) inFlightDrawerSyncConfig = true;
  const syncCtrl = new AbortController();
  drawerMetaSyncController = syncCtrl;
  const openEditSeq = drawerEditSeq;
  fetchVideoCommentWatchConfig(props.videoId, {
    signal: syncCtrl.signal,
    authUserId: props.authUserId,
  })
    .then((syncRes) => {
      if (
        sessionToken !== token ||
        !drawerOpen.value ||
        drawerSaving.value ||
        drawerPreviewing.value ||
        drawerMetaSyncController !== syncCtrl ||
        !syncRes?.data
      ) {
        if (
          sessionToken === token &&
          drawerOpen.value &&
          drawerMetaSyncController === syncCtrl &&
          hasConfig &&
          (drawerSaving.value || drawerPreviewing.value)
        ) {
          pendingDrawerSyncTopic = isConfigTopic ? topic : "config";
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
      if (meta.available !== undefined) drawerAvailable.value = meta.available !== false;
      if (typeof meta.hasPlan === "boolean") drawerHasPlan.value = meta.hasPlan;
      if (typeof meta.accountPromptChars === "number") drawerAccountPromptChars.value = meta.accountPromptChars;
      if (typeof meta.promptCharsLimit === "number") drawerPromptCharsLimit.value = meta.promptCharsLimit;
      if (!drawerBanWordsDirty.value && Array.isArray(meta.conflicts)) {
        drawerServerConflict2Msgs.value = meta.conflicts
          .filter((c) => c?.code === "CONFLICT_2_POOL_VS_BAN" && c?.message)
          .map((c) => String(c.message));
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
        setDrawerCooldown(meta.previewCooldownSeconds);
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
  if (!canRunDrawerPreview.value) return;
  const token = sessionToken;
  drawerPreviewController?.abort();
  drawerMetaSyncController?.abort();
  drawerMetaSyncController = null;
  if (inFlightDrawerSyncConfig) {
    pendingDrawerSyncTopic = "config";
    inFlightDrawerSyncConfig = false;
  }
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
        videoId: String(props.videoId),
        videoStance: drawerForm.videoStance,
        videoContextNote: collapseWatchSpaces(drawerForm.videoContextNote),
        videoBanWords: [...drawerForm.videoBanWords],
      },
      { signal: controller.signal, authUserId: props.authUserId }
    );
    if (sessionToken !== token || pSeq !== drawerPreviewSeq) return;
    const d = res?.data || {};
    drawerPreviewRemaining.value =
      typeof d.remainingToday === "number"
        ? d.remainingToday
        : Math.max(0, drawerPreviewRemaining.value - 1);
    setDrawerCooldown(typeof d.cooldownSeconds === "number" ? d.cooldownSeconds : 10);
    const modifiedMidRun = drawerEditSeq !== runEditSeq;
    drawerPreviewVisible.value = true;
    drawerPreviewStale.value = modifiedMidRun;
    drawerPreviewedStanceLabel.value = runStanceLabel;
    drawerPreviewMode.value = String(d.mode || "RULE_DEMO");
    drawerPreviewNotice.value = String(d.notice || "");
    drawerPreviewSamples.value = Array.isArray(d.samples) ? d.samples : [];
    if (modifiedMidRun) {
      emit("toast", "微调配置在试跑途中已改动，当前展示修改前结果，可冷却结束后重新试跑");
    }
  } catch (failure) {
    if (!isAbortError(failure) && sessionToken === token && pSeq === drawerPreviewSeq) {
      const msg = extractRequestError(failure, "试跑失败，请稍后重试");
      drawerError.value = msg;
      shouldResyncMeta = isPreviewThrottleError(msg);
    }
  } finally {
    if (sessionToken === token && pSeq === drawerPreviewSeq) {
      drawerPreviewing.value = false;
      if (shouldResyncMeta && !pendingDrawerSyncTopic && drawerOpen.value && !drawerLoadError.value) {
        pendingDrawerSyncTopic = "queue";
      }
      flushPendingDrawerSync(token);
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
  if (!canSaveDrawer.value) return;
  const token = sessionToken;
  drawerPreviewController?.abort();
  drawerMetaSyncController?.abort();
  drawerMetaSyncController = null;
  if (inFlightDrawerSyncConfig) {
    pendingDrawerSyncTopic = "config";
    inFlightDrawerSyncConfig = false;
  }
  drawerPreviewSeq += 1;
  drawerPreviewing.value = false;
  drawerSaveController?.abort();
  const saveCtrl = new AbortController();
  drawerSaveController = saveCtrl;
  drawerSaving.value = true;
  drawerError.value = "";
  let saveFailed = false;
  try {
    const res = await saveVideoCommentWatchConfig(
      props.videoId,
      {
        videoStance: drawerForm.videoStance,
        videoContextNote: collapseWatchSpaces(drawerForm.videoContextNote),
        videoBanWords: [...drawerForm.videoBanWords],
      },
      { signal: saveCtrl.signal, authUserId: props.authUserId }
    );
    if (sessionToken !== token) return;
    if (res?.data) applyVideoConfigData(res.data);
    stopCooldownTimer();
    drawerOpen.value = false;
    drawerAddingBan.value = false;
    drawerBanInput.value = "";
    drawerBanError.value = "";
    pendingDrawerSyncTopic = "";
    inFlightDrawerSyncConfig = false;
    const target = drawerTriggerEl;
    drawerTriggerEl = null;
    nextTick(() => {
      restoreFocusIfUsable(target);
    });
    emit("saved");
  } catch (failure) {
    if (!isAbortError(failure) && sessionToken === token) {
      saveFailed = true;
      drawerError.value = extractRequestError(failure, "保存微调失败，请重试");
    }
  } finally {
    if (drawerSaveController === saveCtrl) {
      drawerSaveController = null;
    }
    if (sessionToken === token) {
      drawerSaving.value = false;
      flushPendingDrawerSync(token);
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

function handleKeydown(event) {
  if (!drawerOpen.value) return false;
  if (event.key === "Tab") {
    trapDialogTabKey(drawerPanelRef.value, event);
    return true;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    if (drawerAddingBan.value && !drawerSaving.value) {
      cancelAddDrawerBan({ restoreFocus: true });
      return true;
    }
    if (!drawerSaving.value) {
      close();
    }
    return true;
  }
  return false;
}

onBeforeUnmount(() => {
  resetForSwitch();
});

defineExpose({
  open,
  close,
  focusClose: () => drawerCloseBtnRef.value?.focus?.(),
  handleKeydown,
  syncFromExternal,
  resetForSwitch,
});
</script>

<template>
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
      :class="{ 'has-drawer-toasts': hasToasts }"
      tabindex="-1"
    >
      <div class="drawer-head">
        <div class="drawer-head-main">
          <h2 id="fine-tune-drawer-title" class="drawer-title">单视频微调</h2>
          <div class="drawer-sub" :title="videoTitle || undefined">
            {{ videoTitle || "当前视频" }} · 未填项沿用账号默认
          </div>
          <button
            type="button"
            class="drawer-settings-link"
            :disabled="drawerSaving"
            @click="emit('open-settings')"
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
          @click="close"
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

      <div v-else-if="drawerLoaded && !drawerAvailable" class="drawer-block">
        <div class="conflict-box soft-amber" role="status">
          <strong>提示：</strong>
          <span>此站点尚未启用评论值守</span>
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

          <template v-if="!drawerBanWordsDirty">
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
                <span class="tag" :class="drawerPreviewMode === 'LIVE_MODEL' ? 'tag-brand' : 'tag-gray'">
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
              <svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2">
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
</template>

<style scoped>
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
@media (max-width: 1080px) {
  .drawer-panel.has-drawer-toasts { padding-bottom: 112px; }
}
.drawer-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  border-bottom: 1px solid var(--border);
  padding-bottom: 10px;
}
.drawer-head-main { min-width: 0; }
.drawer-title { margin: 0; font-size: 16px; font-weight: 700; color: var(--text-main); }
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
.drawer-settings-link:hover:not(:disabled) { background: var(--brand-soft); border-color: var(--brand-border); }
.drawer-settings-link:disabled { opacity: 0.5; cursor: not-allowed; }
.drawer-loading-box { padding: 40px 16px; text-align: center; color: var(--text-sub); font-size: 13px; }
.drawer-block { display: flex; flex-direction: column; gap: 12px; }
.drawer-block + .drawer-block { padding-top: 14px; border-top: 1px solid #eef0f4; }
.drawer-fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
.drawer-field { display: flex; flex-direction: column; gap: 6px; }
.drawer-label {
  font-size: 12.5px;
  font-weight: 600;
  color: #334155;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.drawer-limit { font-size: 11px; font-weight: 400; color: var(--text-muted); }
.stance-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; }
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
.stance-card-opt:hover:not(.checked) { background: #e9eef6; }
.stance-card-opt.checked {
  background: var(--brand-soft);
  border-color: rgba(180, 85, 56, 0.35);
  color: var(--brand);
  font-weight: 600;
}
.stance-card-opt:focus-within { outline: 2px solid var(--brand); outline-offset: 1px; }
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
.field-input-well:hover:not(:focus-within) { background: #e9eef6; }
.field-input-well:focus-within {
  background: #ffffff;
  border-color: var(--brand);
  box-shadow: 0 0 0 3px rgba(180, 85, 56, 0.12);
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
.field-input-well:has(:focus-visible) {
  outline: 2px solid rgba(180, 85, 56, 0.35);
  outline-offset: 1px;
}
.well-textarea:focus { outline: none; }
#app .drawer-panel .well-textarea:focus-visible { outline: none; }
.input-count-inline { font-size: 11px; color: var(--text-muted); font-variant-numeric: tabular-nums; }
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
.token-remove:hover:not(:disabled) { background: #e2e6ef; border-color: #cbd5e1; color: var(--text-main); }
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
.tag-add-inline:disabled { opacity: 0.45; cursor: not-allowed; }
.tag-inline-form {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: #ffffff;
  border: 1px solid var(--brand);
  border-radius: 999px;
  padding: 2px 4px 2px 9px;
}
.tag-inline-input {
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 12px;
  width: 112px;
  color: var(--text-main);
}
.tag-inline-form:has(:focus-visible) {
  outline: 2px solid rgba(180, 85, 56, 0.35);
  outline-offset: 1px;
}
.tag-inline-input:focus { outline: none; }
#app .drawer-panel .tag-inline-input:focus-visible { outline: none; }
.drawer-field-error { font-size: 11.5px; color: var(--red); }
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
.cap-over-text { color: var(--red); font-weight: 700; }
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
.cap-bar-fill.over-limit { background: var(--red); }
.conflict-box {
  border-radius: 7px;
  padding: 8px 11px;
  font-size: 12px;
  line-height: 1.45;
  display: flex;
  align-items: flex-start;
  gap: 4px;
}
.conflict-box strong { white-space: nowrap; flex-shrink: 0; }
.conflict-box > span { min-width: 0; overflow-wrap: anywhere; flex: 1; }
.conflict-box.hard-red { background: var(--red-soft); border: 1px solid var(--red-border); color: #991b1b; }
.conflict-box.soft-amber { background: var(--amber-soft); border: 1px solid var(--amber-border); color: #92400e; }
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
.drawer-preview-tags { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.drawer-preview-notice { font-size: 11.5px; color: var(--text-sub); }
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
.drawer-sample-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 3px; }
.drawer-sample-comment {
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.drawer-sample-out { color: var(--text-main); overflow-wrap: anywhere; }
.drawer-sample-out.is-red { color: var(--red); }
.drawer-sample-out.is-amber { color: var(--amber); }
.drawer-effective-note { font-size: 12px; color: var(--text-muted); }
.drawer-footer-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; }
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
.tag-red { background: var(--red-soft); color: var(--red); border-color: var(--red-border); }
.tag-amber { background: var(--amber-soft); color: var(--amber); border-color: var(--amber-border); }
.tag-green { background: var(--green-soft); color: var(--green); border-color: var(--green-border); }
.tag-gray { background: #eef1f5; color: var(--text-sub); border-color: #dce1ea; }
.tag-brand { background: var(--brand-soft); color: var(--brand-soft-text); border-color: var(--brand-border); font-variant-numeric: tabular-nums; }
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
.btn:hover:not(:disabled) { background: #f5f7fa; border-color: #b7c0cf; }
.btn:disabled { opacity: 0.45; cursor: not-allowed; }
.btn-sm { min-height: 28px; padding: 4px 10px; font-size: 12px; }
.btn-xs { min-width: 24px; min-height: 24px; padding: 0 8px; font-size: 11.5px; }
.btn-icon { width: 30px; height: 30px; min-width: 30px; min-height: 30px; padding: 0; }
.btn-primary { background: var(--brand); border-color: var(--brand); color: #ffffff; }
.btn-primary:hover:not(:disabled) { background: var(--brand-hover); border-color: var(--brand-hover); }
.btn-soft-brand { background: var(--brand-soft); border-color: var(--brand-border); color: var(--brand-soft-text); }
.btn-soft-brand:hover:not(:disabled) { background: #fae6de; border-color: #e6b8a6; }
@media (prefers-reduced-motion: reduce) {
  .cap-bar-fill { transition: none; }
}
</style>
