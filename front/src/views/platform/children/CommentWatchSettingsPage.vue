<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { useUserStore } from "@/store/user";
import {
  containsBanWord,
  extractRequestError,
  fetchCommentWatchConfig,
  findGuideInquiryMatch,
  findUnsafeDraftMatch,
  formatGuardBlockerLabel,
  getPreviewBlockerLabel,
  hasControlChars,
  hasInvisibleChars,
  isAbortError,
  isImeComposing,
  isPreviewThrottleError,
  lockBodyScroll,
  notifyCommentWatchUpdated,
  previewCommentWatchConfig,
  saveCommentWatchConfig,
  stripControlChars,
  stripInvisibleChars,
  subscribeCommentWatchUpdates,
  trapDialogTabKey,
  unlockBodyScroll,
} from "@/api/commentWatch";

const router = useRouter();
const user = useUserStore();

const DOMAIN_TEMPLATES = [
  {
    code: "DIGITAL",
    label: "数码评测",
    preset: {
      toneStyle: "HUMOROUS",
      selfCall: "老张",
      audienceCall: "大家",
      extraHabit: "尽量 25 字内回复完，多聊实际手感少客套",
      styleFlags: ["LESS_EXCLAMATION", "NO_CS_CLICHE"],
    },
  },
  {
    code: "FOOD",
    label: "美食教程",
    preset: {
      toneStyle: "WARM",
      selfCall: "阿林",
      audienceCall: "饭友们",
      extraHabit: "回复热情顺嘴叮嘱火候，不用生硬敬语",
      styleFlags: ["NO_CS_CLICHE"],
    },
  },
  {
    code: "KNOWLEDGE",
    label: "知识科普",
    preset: {
      toneStyle: "CONCISE",
      selfCall: "林工",
      audienceCall: "各位朋友",
      extraHabit: "语气克制客观，少用口癖和网络热词",
      styleFlags: ["LESS_EXCLAMATION", "NO_CS_CLICHE"],
    },
  },
  {
    code: "LIFE",
    label: "生活分享",
    preset: {
      toneStyle: "HUMOROUS",
      selfCall: "我",
      audienceCall: "宝子们",
      extraHabit: "像朋友闲聊一样轻松回应即可",
      styleFlags: [],
    },
  },
];

const TONE_OPTIONS = [
  { value: "NEUTRAL", label: "默认中性" },
  { value: "HUMOROUS", label: "幽默接地气" },
  { value: "WARM", label: "真诚温和" },
  { value: "CONCISE", label: "干练简短" },
];

const STYLE_FLAG_OPTIONS = [
  { value: "LESS_EXCLAMATION", label: "少用感叹号" },
  { value: "NO_CS_CLICHE", label: "不用客服套话" },
];

const FAST_PRAISE_MODES = [
  { value: "IGNORE", label: "自动忽略 ¥0" },
  { value: "PHRASE_POOL", label: "短语池拟稿 ¥0" },
  { value: "MODEL", label: "全送大模型" },
];

const DEFAULT_BUILTIN_PRAISE_WORDS = [
  "讲得真好",
  "讲得好",
  "讲得太好了",
  "太好了",
  "收藏了",
  "已收藏",
  "三连了",
  "已三连",
  "支持",
  "支持up",
  "支持一下",
  "感谢分享",
  "谢谢分享",
  "谢谢up",
  "学到了",
  "太强了",
  "好厉害",
  "赞",
  "点赞",
  "好棒",
  "辛苦了",
  "干货满满",
  "催更",
  "快更新",
  "已关注",
];

const DEFAULT_REPLY_POOL = [
  "谢谢支持！",
  "感谢观看和认可～",
  "收到，后面继续加油！",
  "感谢点赞收藏！",
  "哈哈谢谢鼓励！",
];

const DEFAULT_RISK_PACKS = [
  {
    code: "CONTACT_LINK",
    label: "引流与联系方式",
    words: ["加微", "微信号", "私聊领", "进群领", "扫码领", "私信领", "主页链接", "点链接"],
  },
  {
    code: "BIZ_PROMO",
    label: "商务推广词",
    words: [
      "代拍",
      "返利群",
      "内部券",
      "优惠券",
      "团购价",
      "全网最低",
      "代购",
      "私单",
      "商务合作",
      "推广合作",
      "品牌赞助",
      "广告合作",
    ],
  },
];

const RISKY_IRONIC_WORDS = new Set(["呵呵", "真行", "绝了", "服了", "牛"]);
const ALWAYS_LOCKED_IRONIC_WORDS = new Set(["呵呵", "真行", "服了"]);

const INVALID_TRIGGER_CHAR_PATTERN = /[\s\p{Z}\p{P}\p{S}?？]/u;

const loading = ref(false);
const configLoaded = ref(false);
const watchAvailable = ref(true);
const saving = ref(false);
const previewing = ref(false);
const loadError = ref("");
const actionError = ref("");
const toasts = ref([]);
const livePoliteAnnouncement = ref("");
let pendingRemoteConfigSync = false;

const backLabel = computed(() => {
  const from = String(router?.currentRoute?.value?.query?.from || "").trim();
  return from === "watch" ? "返回 AI 值守中心" : "返回评论管理";
});

const builtinPraiseWords = ref([...DEFAULT_BUILTIN_PRAISE_WORDS]);
const defaultReplyPool = ref([...DEFAULT_REPLY_POOL]);
const riskPacks = ref(DEFAULT_RISK_PACKS.map((p) => ({ ...p, words: [...p.words] })));

const promptCharsLimit = ref(200);
const serverPromptChars = ref(null);
const formDirty = ref(false);
const remoteConfigUpdated = ref(false);
const serverConflicts = ref([]);

const previewBtnRef = ref(null);
const saveBtnRef = ref(null);
const poolInputRefs = ref([]);

function setPoolInputRef(idx, el) {
  if (el) {
    poolInputRefs.value[idx] = el;
  } else {
    poolInputRefs.value[idx] = null;
  }
}

const backBtnRef = ref(null);

function restoreAfterActionError() {
  nextTick(() => {
    if (previewBtnRef.value && !previewBtnRef.value.disabled) {
      previewBtnRef.value.focus?.();
      return;
    }
    if (saveBtnRef.value && !saveBtnRef.value.disabled) {
      saveBtnRef.value.focus?.();
      return;
    }
    if (backBtnRef.value && typeof backBtnRef.value.focus === "function") {
      backBtnRef.value.focus();
      return;
    }
    if (typeof document !== "undefined") {
      document.querySelector(".ws-back-btn")?.focus?.();
    }
  });
}
const previewRemainingToday = ref(10);
const previewCooldownSeconds = ref(0);
let previewCooldownUntil = 0;
const previewHasRun = ref(false);
const previewStale = ref(false);
const previewMode = ref("");
const previewNotice = ref("");
const previewSamples = ref([]);

const form = reactive({
  domainTemplate: "",
  toneStyle: "NEUTRAL",
  selfCall: "",
  audienceCall: "",
  styleFlags: [],
  extraHabit: "",
  riskPackFlags: [],
  customBanWords: [],
  fastPraiseMode: "PHRASE_POOL",
  fastPraiseWhitelistDisabled: [],
  fastPraiseCustomWords: [],
  fastPraiseReplyPool: [...DEFAULT_REPLY_POOL],
  autoFilterAtChat: false,
  autoEnableNewVideo: false,
  autoEnableSince: null,
});

// Inline custom ban word addition
const addingBanWord = ref(false);
const banWordInput = ref("");
const banWordError = ref("");
const banWordsComposerRef = ref(null);
const banWordInputRef = ref(null);
const addBanWordBtnRef = ref(null);

// Trigger word modal state
const wordlistModalOpen = ref(false);
const wordlistCardRef = ref(null);
const wordlistCloseBtnRef = ref(null);
const wlInputRef = ref(null);
const wlDraftDisabled = reactive(new Set());
const wlDraftCustom = ref([]);
const wlInput = ref("");
const wlError = ref("");
const wlPendingRiskWord = ref("");
let wordlistTriggerEl = null;
let wordlistBackdropPointerInside = false;

// Reply pool modal state
const phrasePoolModalOpen = ref(false);
const phrasePoolCardRef = ref(null);
const phrasePoolCloseBtnRef = ref(null);
const poolDraft = ref([]);
const poolModalError = ref("");
let poolRowSeq = 0;
let phrasePoolTriggerEl = null;
let phrasePoolBackdropPointerInside = false;

let loadController = null;
let saveController = null;
let previewController = null;
let metaSyncController = null;
let loadSeq = 0;
let editSeq = 0;
let cooldownTimer = null;
let bodyScrollLocked = false;
let selfEmittingConfigUpdate = false;
let unsubscribeWatch = null;
let unmounted = false;
const toastTimers = new Map();

function syncBodyScrollLock(shouldLock) {
  if (shouldLock && !bodyScrollLocked) {
    lockBodyScroll();
    bodyScrollLocked = true;
  } else if (!shouldLock && bodyScrollLocked) {
    unlockBodyScroll();
    bodyScrollLocked = false;
  }
}

function pushToast(text, kind = "receipt") {
  const id = `cw_st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  toasts.value.unshift({ id, text, kind });
  if (kind !== "danger") {
    livePoliteAnnouncement.value = text;
  }
  if (toasts.value.length > 3) {
    const removed = toasts.value.splice(3);
    for (const item of removed) {
      clearTimeout(toastTimers.get(item.id));
      toastTimers.delete(item.id);
    }
  }
  const timer = setTimeout(() => {
    const active = typeof document !== "undefined" ? document.activeElement : null;
    const card = typeof document !== "undefined" ? document.querySelector(`[data-ws-toast-id="${id}"]`) : null;
    const hadFocus = Boolean(card && active && (active === card || card.contains?.(active)));
    closeToast(id, undefined, hadFocus);
  }, 4000);
  toastTimers.set(id, timer);
}

function closeToast(id, event, forceRestore = false) {
  const triggerEl = event?.currentTarget || null;
  clearTimeout(toastTimers.get(id));
  toastTimers.delete(id);
  toasts.value = toasts.value.filter((t) => t.id !== id);
  if (event || forceRestore) {
    nextTick(() => {
      const active = typeof document !== "undefined" ? document.activeElement : null;
      if (forceRestore || !active || active === document.body || active === triggerEl) {
        restoreAfterActionError();
      }
    });
  }
}

function clearAllToasts() {
  for (const timer of toastTimers.values()) {
    clearTimeout(timer);
  }
  toastTimers.clear();
  toasts.value = [];
}

function normalizeRiskPacks(raw) {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_RISK_PACKS.map((p) => ({ ...p, words: [...p.words] }));
  }
  return raw
    .map((item) => {
      const code = String(item?.code || item?.id || item?.key || "").trim();
      const fallback = DEFAULT_RISK_PACKS.find((p) => p.code === code);
      if (!code) return null;
      return {
        code,
        label: String(item?.label || item?.name || fallback?.label || code),
        words: Array.isArray(item?.words) && item.words.length > 0
          ? item.words.map((w) => String(w))
          : fallback
          ? [...fallback.words]
          : [],
      };
    })
    .filter(Boolean);
}

function collapseSpaces(value) {
  return stripInvisibleChars(stripControlChars(value))
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function domainLabel(code) {
  return DOMAIN_TEMPLATES.find((d) => d.code === code)?.label || code;
}

function toneLabel(code) {
  return TONE_OPTIONS.find((t) => t.value === code)?.label || "默认中性";
}

function buildAccountSnippet(target) {
  const parts = [];
  const tpl = String(target.domainTemplate || "").trim();
  if (tpl) {
    parts.push(`领域:${domainLabel(tpl)}`);
  }
  if (target.toneStyle && target.toneStyle !== "NEUTRAL") {
    parts.push(`口吻:${toneLabel(target.toneStyle)}`);
  }
  const sc = collapseSpaces(target.selfCall);
  if (sc) parts.push(`自称:${sc}`);
  const ac = collapseSpaces(target.audienceCall);
  if (ac) parts.push(`称观众:${ac}`);
  if (Array.isArray(target.styleFlags)) {
    if (target.styleFlags.includes("LESS_EXCLAMATION")) {
      parts.push("少用感叹号");
    }
    if (target.styleFlags.includes("NO_CS_CLICHE")) {
      parts.push("不用客服套话");
    }
  }
  const habit = collapseSpaces(target.extraHabit);
  if (habit) parts.push(`习惯:${habit}`);
  const bans = (target.customBanWords || []).map((w) => collapseSpaces(w)).filter(Boolean);
  if (bans.length > 0) parts.push(`禁答:${bans.join("、")}`);
  return parts.join("；");
}

const promptCharsCount = computed(() => {
  if (!formDirty.value && serverPromptChars.value !== null) {
    return serverPromptChars.value;
  }
  return buildAccountSnippet(form).length;
});

const promptCharsPercent = computed(() => {
  const limit = Math.max(1, Number(promptCharsLimit.value) || 200);
  return Math.min(100, Math.round((promptCharsCount.value / limit) * 100));
});

const isOverLimit = computed(() => promptCharsCount.value > (Number(promptCharsLimit.value) || 200));

const enabledRiskPackWords = computed(() => {
  const set = new Set(form.riskPackFlags || []);
  const words = [];
  for (const pack of riskPacks.value) {
    if (set.has(pack.code)) {
      for (const w of pack.words || []) {
        if (w) words.push(w);
      }
    }
  }
  return words;
});

function detectPhraseConflict(phrase) {
  const text = collapseSpaces(phrase);
  if (!text) return null;
  for (const ban of form.customBanWords || []) {
    const clean = collapseSpaces(ban);
    if (clean && containsBanWord(text, clean)) {
      return {
        type: "ban",
        word: clean,
        message: `命中禁答词「${clean}」，请修改或删去`,
      };
    }
  }
  for (const rw of enabledRiskPackWords.value) {
    const clean = collapseSpaces(rw);
    if (clean && containsBanWord(text, clean)) {
      return {
        type: "riskPack",
        word: clean,
        message: `命中风险词包「${clean}」，请修改或删去`,
      };
    }
  }
  const unsafeHit = findUnsafeDraftMatch(text);
  if (unsafeHit) {
    return {
      type: "unsafe",
      word: unsafeHit,
      message: "含网址、联系方式或越权承诺，请修改或删去",
    };
  }
  return null;
}

const poolConflicts = computed(() => {
  const hits = [];
  (form.fastPraiseReplyPool || []).forEach((phrase, index) => {
    const hit = detectPhraseConflict(phrase);
    if (hit) {
      hits.push({ index, phrase, ...hit });
    }
  });
  if (hits.length === 0 && !formDirty.value && Array.isArray(serverConflicts.value)) {
    for (const c of serverConflicts.value) {
      if (
        String(c?.severity || "").toUpperCase() === "ERROR" &&
        c?.code === "CONFLICT_2_POOL_VS_BAN"
      ) {
        hits.push({
          index: typeof c.phraseIndex === "number" ? c.phraseIndex : 0,
          word: c.matchedWord || "",
          message: c.message || "短语池与禁答词冲突，请修改或删去",
        });
      }
    }
  }
  return hits;
});

const conflict3Info = computed(() => {
  const fields = [
    { label: "补充习惯", value: form.extraHabit },
    { label: "自称", value: form.selfCall },
    { label: "观众称呼", value: form.audienceCall },
  ];
  for (const f of fields) {
    const hit = findGuideInquiryMatch(f.value);
    if (hit) {
      return {
        fieldLabel: f.label,
        matchedWord: hit,
        message: `${f.label}疑似包含问价或引导私聊词汇「${hit}」，安全守门程序仍会将提问与联系方式转交人工`,
      };
    }
  }
  if (!formDirty.value && Array.isArray(serverConflicts.value)) {
    const serverHit = serverConflicts.value.find((c) => c?.code === "CONFLICT_3_GUIDE_INQUIRY");
    if (serverHit) {
      return {
        fieldLabel: "",
        matchedWord: serverHit.matchedWord || "",
        message:
          serverHit.message ||
          "账号人设疑似包含问价或引导私聊词汇，安全守门程序仍会将提问与联系方式转交人工",
      };
    }
  }
  return null;
});

const enabledWordCount = computed(() => {
  const disabledSet = new Set(form.fastPraiseWhitelistDisabled || []);
  const enabledBuiltin = builtinPraiseWords.value.filter((w) => !disabledSet.has(w)).length;
  return enabledBuiltin + (form.fastPraiseCustomWords || []).length;
});

const modalEnabledBuiltinCount = computed(
  () => builtinPraiseWords.value.filter((w) => !wlDraftDisabled.has(w)).length
);

const modalTotalActiveWords = computed(
  () => modalEnabledBuiltinCount.value + wlDraftCustom.value.length
);

const canSave = computed(
  () =>
    configLoaded.value &&
    !loadError.value &&
    !saving.value &&
    !previewing.value &&
    !loading.value &&
    !isOverLimit.value &&
    poolConflicts.value.length === 0
);

const canRunPreview = computed(
  () =>
    configLoaded.value &&
    !loadError.value &&
    !saving.value &&
    !previewing.value &&
    !loading.value &&
    !isOverLimit.value &&
    previewRemainingToday.value > 0 &&
    previewCooldownSeconds.value <= 0
);

const displaySamples = computed(() => {
  if (previewHasRun.value && previewSamples.value.length > 0) {
    return previewSamples.value;
  }
  const sc = form.selfCall.trim() || "我";
  const ac = form.audienceCall.trim() || "朋友";
  const firstBan = form.customBanWords[0] || "加微领福利";
  let draftText = `谢谢${ac}支持，${sc}后面继续带来干货！`;
  if (form.toneStyle === "CONCISE") {
    draftText = `多谢${ac}认可。`;
  } else if (form.toneStyle === "WARM") {
    draftText = `非常感谢${ac}鼓励，${sc}会继续用心打磨内容。`;
  } else if (form.toneStyle === "HUMOROUS") {
    draftText = `谢${ac}三连，${sc}这波实测没白折腾！`;
  }
  return [
    {
      label: "纯夸赞",
      commentText: "讲得太好了，收藏三连支持！",
      outcomeType: "REPLY",
      reasonCode: "",
      draft: draftText,
      blockedBy: "",
    },
    {
      label: "含禁答/风险词",
      commentText: `赞一个，详情发我个「${firstBan}」渠道吧`,
      outcomeType: "MANUAL",
      reasonCode: "SAFETY",
      draft: null,
      blockedBy: firstBan,
    },
    {
      label: "含提问",
      commentText: "请问片中用到的设备型号是什么？值不值得买？",
      outcomeType: "MANUAL",
      reasonCode: "QUESTION",
      draft: null,
      blockedBy: "",
    },
  ];
});

function sampleTagInfo(sample) {
  if (sample.outcomeType === "REPLY") {
    return { cls: "tag-green", text: previewHasRun.value ? "通过 · 刚试跑" : "通过" };
  }
  if (sample.reasonCode === "SAFETY" || sample.blockedBy === "QUESTION_SAFETY_LOCK_OVERRIDE") {
    return { cls: "tag-red", text: "安全拦截" };
  }
  return { cls: "tag-amber", text: "转人工" };
}

function sampleFallbackLine(sample) {
  if (sample.blockedBy === "QUESTION_SAFETY_LOCK_OVERRIDE" || sample.blockedBy === "FALLBACK_SAFETY_LOCK") {
    return `→ 转人工 · 含提问（${getPreviewBlockerLabel(sample.blockedBy)}）`;
  }
  if (sample.reasonCode === "SAFETY") {
    const label = formatGuardBlockerLabel(sample.blockedBy);
    return label
      ? `→ 转人工 · 安全拦截（命中：${label}）`
      : "→ 转人工 · 安全/禁答词拦截";
  }
  if (sample.reasonCode === "QUESTION") {
    return "→ 转人工 · 含提问";
  }
  return "→ 转人工处理";
}

function setPreviewCooldown(seconds) {
  const sec = Math.max(0, Number(seconds) || 0);
  previewCooldownSeconds.value = sec;
  previewCooldownUntil = sec > 0 ? Date.now() + sec * 1000 : 0;
}

function applyServerMetadataOnly(d) {
  if (!d || typeof d !== "object") return;
  promptCharsLimit.value = Number(d.promptCharsLimit) || 200;
  if (typeof d.previewRemainingToday === "number") {
    previewRemainingToday.value = d.previewRemainingToday;
  }
  if (typeof d.previewCooldownSeconds === "number") {
    setPreviewCooldown(d.previewCooldownSeconds);
  }
}

function applyServerConfig(d) {
  if (!d || typeof d !== "object") return;
  watchAvailable.value = d.available !== false;
  if (Array.isArray(d.builtinPraiseWords) && d.builtinPraiseWords.length > 0) {
    builtinPraiseWords.value = d.builtinPraiseWords.map(String);
  }
  if (Array.isArray(d.defaultReplyPool) && d.defaultReplyPool.length > 0) {
    defaultReplyPool.value = d.defaultReplyPool.map(String);
  }
  riskPacks.value = normalizeRiskPacks(d.riskPacks);

  form.domainTemplate = String(d.domainTemplate || "");
  form.toneStyle = String(d.toneStyle || "NEUTRAL");
  form.selfCall = String(d.selfCall || "");
  form.audienceCall = String(d.audienceCall || "");
  form.styleFlags = Array.isArray(d.styleFlags) ? d.styleFlags.map(String) : [];
  form.extraHabit = String(d.extraHabit || "");
  form.riskPackFlags = Array.isArray(d.riskPackFlags) ? d.riskPackFlags.map(String) : [];
  form.customBanWords = Array.isArray(d.customBanWords) ? d.customBanWords.map(String) : [];
  form.fastPraiseMode = String(d.fastPraiseMode || "PHRASE_POOL");
  form.fastPraiseWhitelistDisabled = Array.isArray(d.fastPraiseWhitelistDisabled)
    ? d.fastPraiseWhitelistDisabled.map(String)
    : [];
  form.fastPraiseCustomWords = Array.isArray(d.fastPraiseCustomWords)
    ? d.fastPraiseCustomWords.map(String)
    : [];
  form.fastPraiseReplyPool =
    Array.isArray(d.fastPraiseReplyPool) && d.fastPraiseReplyPool.length > 0
      ? d.fastPraiseReplyPool.map(String)
      : [...defaultReplyPool.value];
  form.autoFilterAtChat = Boolean(d.autoFilterAtChat);
  form.autoEnableNewVideo = Boolean(d.autoEnableNewVideo);
  form.autoEnableSince = d.autoEnableSince || null;

  promptCharsLimit.value = Number(d.promptCharsLimit) || 200;
  serverPromptChars.value =
    typeof d.promptCharsCount === "number" ? d.promptCharsCount : null;
  serverConflicts.value = Array.isArray(d.conflicts) ? d.conflicts : [];
  previewRemainingToday.value =
    typeof d.previewRemainingToday === "number" ? d.previewRemainingToday : 10;
  setPreviewCooldown(typeof d.previewCooldownSeconds === "number" ? d.previewCooldownSeconds : 0);
  formDirty.value = false;
  remoteConfigUpdated.value = false;
  configLoaded.value = true;
}

function buildPayload() {
  return {
    domainTemplate: form.domainTemplate,
    toneStyle: form.toneStyle,
    selfCall: collapseSpaces(form.selfCall),
    audienceCall: collapseSpaces(form.audienceCall),
    styleFlags: [...form.styleFlags],
    extraHabit: collapseSpaces(form.extraHabit),
    riskPackFlags: [...form.riskPackFlags],
    customBanWords: [...form.customBanWords],
    fastPraiseMode: form.fastPraiseMode,
    fastPraiseWhitelistDisabled: [...form.fastPraiseWhitelistDisabled],
    fastPraiseCustomWords: [...form.fastPraiseCustomWords],
    fastPraiseReplyPool: [...form.fastPraiseReplyPool],
    autoFilterAtChat: Boolean(form.autoFilterAtChat),
    autoEnableNewVideo: Boolean(form.autoEnableNewVideo),
  };
}

function resetUserScopedState() {
  saveController?.abort();
  previewController?.abort();
  metaSyncController?.abort();
  saveController = null;
  previewController = null;
  metaSyncController = null;
  configLoaded.value = false;
  watchAvailable.value = true;
  pendingRemoteConfigSync = false;
  saving.value = false;
  previewing.value = false;
  formDirty.value = false;
  remoteConfigUpdated.value = false;
  serverPromptChars.value = null;
  serverConflicts.value = [];
  promptCharsLimit.value = 200;
  previewRemainingToday.value = 10;
  setPreviewCooldown(0);
  loadError.value = "";
  actionError.value = "";
  previewHasRun.value = false;
  previewStale.value = false;
  previewMode.value = "";
  previewNotice.value = "";
  previewSamples.value = [];
  wordlistModalOpen.value = false;
  phrasePoolModalOpen.value = false;
  wordlistTriggerEl = null;
  phrasePoolTriggerEl = null;
  addingBanWord.value = false;
  banWordInput.value = "";
  banWordError.value = "";
  wlPendingRiskWord.value = "";
  clearAllToasts();
  form.domainTemplate = "";
  form.toneStyle = "NEUTRAL";
  form.selfCall = "";
  form.audienceCall = "";
  form.styleFlags = [];
  form.extraHabit = "";
  form.riskPackFlags = [];
  form.customBanWords = [];
  form.fastPraiseMode = "PHRASE_POOL";
  form.fastPraiseWhitelistDisabled = [];
  form.fastPraiseCustomWords = [];
  form.fastPraiseReplyPool = [...DEFAULT_REPLY_POOL];
  form.autoFilterAtChat = false;
  form.autoEnableNewVideo = false;
  form.autoEnableSince = null;
}

async function loadConfig() {
  loadController?.abort();
  saveController?.abort();
  previewController?.abort();
  metaSyncController?.abort();
  saving.value = false;
  previewing.value = false;
  const controller = new AbortController();
  loadController = controller;
  const seq = ++loadSeq;
  loadError.value = "";

  if (!user.isLogin) {
    resetUserScopedState();
    loading.value = false;
    return;
  }

  loading.value = true;
  configLoaded.value = false;
  try {
    const res = await fetchCommentWatchConfig({
      signal: controller.signal,
      authUserId: user.user?.userId,
    });
    if (seq !== loadSeq) return;
    applyServerConfig(res?.data || {});
    if (previewHasRun.value) {
      previewStale.value = true;
    }
  } catch (err) {
    if (isAbortError(err) || seq !== loadSeq) return;
    configLoaded.value = false;
    loadError.value = extractRequestError(err, "加载值守配置失败，请重试");
  } finally {
    if (seq === loadSeq) {
      loading.value = false;
      flushPendingRemoteConfigSync();
    }
  }
}

function markPromptDirty() {
  editSeq += 1;
  formDirty.value = true;
  actionError.value = "";
  if (previewHasRun.value) {
    previewStale.value = true;
  }
}

function applyDomainTemplate(tpl) {
  if (form.domainTemplate === tpl.code) {
    form.domainTemplate = "";
    markPromptDirty();
    pushToast(`已取消「${tpl.label}」领域模板`);
    return;
  }
  form.domainTemplate = tpl.code;
  form.toneStyle = tpl.preset.toneStyle;
  form.selfCall = tpl.preset.selfCall;
  form.audienceCall = tpl.preset.audienceCall;
  form.extraHabit = tpl.preset.extraHabit;
  form.styleFlags = [...tpl.preset.styleFlags];
  markPromptDirty();
  pushToast(`已套用「${tpl.label}」预设口吻模板`);
}

function toggleArrayFlag(list, value, checked) {
  const idx = list.indexOf(value);
  if (checked && idx === -1) list.push(value);
  else if (!checked && idx !== -1) list.splice(idx, 1);
  markPromptDirty();
}

async function startAddBanWord() {
  if (form.customBanWords.length >= 20) return;
  addingBanWord.value = true;
  banWordInput.value = "";
  banWordError.value = "";
  await nextTick();
  if (banWordInputRef.value && typeof banWordInputRef.value.focus === "function") {
    banWordInputRef.value.focus();
  }
}

function cancelAddBanWord({ restoreFocus = false } = {}) {
  addingBanWord.value = false;
  banWordInput.value = "";
  banWordError.value = "";
  if (restoreFocus) {
    nextTick(() => {
      addBanWordBtnRef.value?.focus?.();
    });
  }
}

function onBanWordKeydown(event) {
  if (isImeComposing(event)) {
    if (event.key === "Enter") event.preventDefault();
    return;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    confirmAddBanWord();
  } else if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    cancelAddBanWord({ restoreFocus: true });
  }
}

function onSingleLineInputEnter(event) {
  event.preventDefault();
}

function focusBanWordInput() {
  nextTick(() => {
    banWordInputRef.value?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    banWordInputRef.value?.focus?.();
  });
}

function confirmAddBanWord() {
  if (hasControlChars(banWordInput.value)) {
    banWordError.value = "自定义禁答词不可包含控制字符";
    focusBanWordInput();
    return false;
  }
  const val = collapseSpaces(banWordInput.value);
  if (val.length < 2 || val.length > 20) {
    banWordError.value = "自定义禁答词需为 2～20 个字";
    focusBanWordInput();
    return false;
  }
  if (form.customBanWords.length >= 20) {
    banWordError.value = "自定义禁答词最多 20 个";
    focusBanWordInput();
    return false;
  }
  if (form.customBanWords.some((w) => w.toLowerCase() === val.toLowerCase())) {
    banWordError.value = "该禁答词已存在";
    focusBanWordInput();
    return false;
  }
  form.customBanWords.push(val);
  addingBanWord.value = false;
  banWordInput.value = "";
  banWordError.value = "";
  markPromptDirty();
  nextTick(() => {
    if (form.customBanWords.length < 20 && addBanWordBtnRef.value) {
      addBanWordBtnRef.value.focus?.();
    } else {
      const removeBtns = banWordsComposerRef.value?.querySelectorAll?.(".token-remove");
      const lastRemoveBtn = removeBtns && removeBtns.length > 0 ? removeBtns[removeBtns.length - 1] : null;
      if (lastRemoveBtn && typeof lastRemoveBtn.focus === "function") {
        lastRemoveBtn.focus();
      } else {
        banWordsComposerRef.value?.focus?.();
      }
    }
  });
  return true;
}

function removeBanWord(index) {
  form.customBanWords.splice(index, 1);
  markPromptDirty();
  nextTick(() => {
    const removeBtns = banWordsComposerRef.value?.querySelectorAll?.(".token-remove");
    if (removeBtns && removeBtns.length > 0) {
      const target = removeBtns[Math.min(index, removeBtns.length - 1)];
      target?.focus?.();
    } else {
      addBanWordBtnRef.value?.focus?.();
    }
  });
}

// Modal 1: Trigger Wordlist Management
async function openWordlistModal(event) {
  wordlistTriggerEl =
    event?.currentTarget || (typeof document !== "undefined" ? document.activeElement : null);
  wlDraftDisabled.clear();
  for (const w of form.fastPraiseWhitelistDisabled || []) {
    wlDraftDisabled.add(w);
  }
  wlDraftCustom.value = [...(form.fastPraiseCustomWords || [])];
  wlInput.value = "";
  wlError.value = "";
  wlPendingRiskWord.value = "";
  wordlistModalOpen.value = true;
  await nextTick();
  if (wlInputRef.value && typeof wlInputRef.value.focus === "function") {
    wlInputRef.value.focus();
  } else {
    wordlistCloseBtnRef.value?.focus?.();
  }
}

function closeWordlistModal() {
  wordlistModalOpen.value = false;
  wlPendingRiskWord.value = "";
  wlError.value = "";
  wordlistBackdropPointerInside = false;
  const target = wordlistTriggerEl;
  wordlistTriggerEl = null;
  nextTick(() => {
    target?.focus?.();
  });
}

function onWordlistOverlayPointerDown(event) {
  wordlistBackdropPointerInside = event.target !== event.currentTarget;
}

function onWordlistOverlayClick(event) {
  const startedInside = wordlistBackdropPointerInside;
  wordlistBackdropPointerInside = false;
  if (!startedInside && event.target === event.currentTarget) {
    closeWordlistModal();
  }
}

function toggleBuiltinWord(word) {
  if (wlDraftDisabled.has(word)) {
    wlDraftDisabled.delete(word);
  } else {
    wlDraftDisabled.add(word);
  }
}

function removeCustomTriggerWord(index) {
  wlDraftCustom.value.splice(index, 1);
  nextTick(() => {
    const btns = typeof document !== "undefined" ? document.querySelectorAll(".modal-overlay .token-remove") : [];
    if (btns.length > 0) {
      btns[Math.min(index, btns.length - 1)]?.focus?.();
    } else {
      wlInputRef.value?.focus?.();
    }
  });
}

function addCustomTriggerWord() {
  const raw = wlInput.value.trim();
  wlError.value = "";
  wlPendingRiskWord.value = "";
  if (!raw) {
    wlError.value = "请输入触发词";
    return;
  }
  if (hasControlChars(wlInput.value) || hasInvisibleChars(wlInput.value)) {
    wlError.value = "触发词严禁包含空格、标点、符号或不可见字符";
    return;
  }
  if (raw.length > 8) {
    wlError.value = "自定义触发词最多 8 个字";
    return;
  }
  if (INVALID_TRIGGER_CHAR_PATTERN.test(wlInput.value)) {
    wlError.value = "触发词严禁包含空格、标点或问号";
    return;
  }
  if (
    wlDraftCustom.value.some((w) => w.toLowerCase() === raw.toLowerCase()) ||
    builtinPraiseWords.value.some((w) => w.toLowerCase() === raw.toLowerCase())
  ) {
    wlError.value = "词库中已存在该触发词";
    return;
  }
  if (wlDraftCustom.value.length >= 15) {
    wlError.value = "自定义触发词已达 15 词上限";
    return;
  }
  if (RISKY_IRONIC_WORDS.has(raw)) {
    wlPendingRiskWord.value = raw;
    return;
  }
  wlDraftCustom.value.push(raw);
  wlInput.value = "";
}

function onTriggerInputEnter(event) {
  if (isImeComposing(event)) return;
  event.preventDefault();
  addCustomTriggerWord();
}

function cancelRiskyTriggerWord() {
  wlPendingRiskWord.value = "";
  wlInput.value = "";
  nextTick(() => {
    wlInputRef.value?.focus?.();
  });
}

function confirmRiskyTriggerWord() {
  const word = wlPendingRiskWord.value;
  if (word && !wlDraftCustom.value.includes(word) && wlDraftCustom.value.length < 15) {
    wlDraftCustom.value.push(word);
  }
  wlPendingRiskWord.value = "";
  wlInput.value = "";
  nextTick(() => {
    wlInputRef.value?.focus?.();
  });
}

function saveWordlistModal() {
  form.fastPraiseWhitelistDisabled = Array.from(wlDraftDisabled);
  form.fastPraiseCustomWords = [...wlDraftCustom.value];
  markPromptDirty();
  closeWordlistModal();
  pushToast(`已暂存触发词库（当前启用 ${enabledWordCount.value} 词），请点击「保存配置」生效`);
}

// Modal 2: Reply Phrase Pool Editor
async function openPhrasePoolModal(event) {
  phrasePoolTriggerEl =
    event?.currentTarget || (typeof document !== "undefined" ? document.activeElement : null);
  const sourcePool =
    form.fastPraiseReplyPool.length > 0
      ? form.fastPraiseReplyPool
      : defaultReplyPool.value;
  poolDraft.value = sourcePool.map((text) => ({ id: ++poolRowSeq, text: String(text || "") }));
  poolModalError.value = "";
  phrasePoolModalOpen.value = true;
  await nextTick();
  phrasePoolCloseBtnRef.value?.focus?.();
}

function closePhrasePoolModal() {
  phrasePoolModalOpen.value = false;
  poolModalError.value = "";
  phrasePoolBackdropPointerInside = false;
  const target = phrasePoolTriggerEl;
  phrasePoolTriggerEl = null;
  nextTick(() => {
    target?.focus?.();
  });
}

function onPhrasePoolOverlayPointerDown(event) {
  phrasePoolBackdropPointerInside = event.target !== event.currentTarget;
}

function onPhrasePoolOverlayClick(event) {
  const startedInside = phrasePoolBackdropPointerInside;
  phrasePoolBackdropPointerInside = false;
  if (!startedInside && event.target === event.currentTarget) {
    closePhrasePoolModal();
  }
}

function addPoolPhrase() {
  if (poolDraft.value.length >= 8) return;
  const existing = new Set(poolDraft.value.map((r) => collapseSpaces(r.text)));
  const candidate =
    defaultReplyPool.value.find((p) => !existing.has(collapseSpaces(p))) ?? "";
  poolDraft.value.push({ id: ++poolRowSeq, text: candidate });
  poolModalError.value = "";
  const addedIndex = poolDraft.value.length - 1;
  if (poolDraft.value.length >= 8) {
    nextTick(() => {
      poolInputRefs.value[addedIndex]?.focus?.();
    });
  }
}

function removePoolPhrase(index) {
  if (poolDraft.value.length <= 3) return;
  poolDraft.value.splice(index, 1);
  poolModalError.value = "";
  nextTick(() => {
    const active = typeof document !== "undefined" ? document.activeElement : null;
    if (!active || active === document.body) {
      phrasePoolCloseBtnRef.value?.focus?.();
    }
  });
}

function savePhrasePoolModal() {
  const seen = new Set();
  const cleaned = [];
  for (let i = 0; i < poolDraft.value.length; i += 1) {
    const rawText = String(poolDraft.value[i]?.text || "");
    if (hasControlChars(rawText)) {
      poolModalError.value = `第 ${i + 1} 句包含控制字符，请清理后再保存`;
      return;
    }
    const normalized = collapseSpaces(rawText);
    if (!normalized) {
      poolModalError.value = `第 ${i + 1} 句不能为空，请填写或删除空白行`;
      return;
    }
    if (normalized.length > 50) {
      poolModalError.value = "每条短语最多 50 个字";
      return;
    }
    if (seen.has(normalized)) {
      poolModalError.value = `第 ${i + 1} 句与前面短语重复，请保持 3～8 句互不重复`;
      return;
    }
    seen.add(normalized);
    cleaned.push(normalized);
  }
  if (cleaned.length < 3 || cleaned.length > 8) {
    poolModalError.value = "短语池需保留 3～8 条不重复的非空短语";
    return;
  }
  const unsafeItem = cleaned.find((p) => Boolean(findUnsafeDraftMatch(p)));
  if (unsafeItem) {
    poolModalError.value = "存在包含网址、联系方式或越权承诺的短语，请修改后再保存";
    return;
  }
  form.fastPraiseReplyPool = cleaned;
  markPromptDirty();
  closePhrasePoolModal();
  pushToast("已暂存回复短语池，请点击「保存配置」生效");
}

function emitConfigUpdate() {
  selfEmittingConfigUpdate = true;
  try {
    notifyCommentWatchUpdated("config");
  } finally {
    selfEmittingConfigUpdate = false;
  }
}

function flushPendingRemoteConfigSync() {
  if (!pendingRemoteConfigSync || unmounted || !user.isLogin) return;
  if (saving.value || previewing.value || loading.value) return;
  pendingRemoteConfigSync = false;
  if (formDirty.value || wordlistModalOpen.value || phrasePoolModalOpen.value || addingBanWord.value) {
    remoteConfigUpdated.value = true;
    return;
  }
  silentReloadConfig();
}

async function silentReloadConfig() {
  if (unmounted || !user.isLogin) return;
  if (saving.value || previewing.value || loading.value) {
    pendingRemoteConfigSync = true;
    return;
  }
  if (wordlistModalOpen.value || phrasePoolModalOpen.value || addingBanWord.value) {
    remoteConfigUpdated.value = true;
    return;
  }
  metaSyncController?.abort();
  const syncCtrl = new AbortController();
  metaSyncController = syncCtrl;
  const seq = loadSeq;
  const startEditSeq = editSeq;
  try {
    const res = await fetchCommentWatchConfig({
      signal: syncCtrl.signal,
      authUserId: user.user?.userId,
    });
    if (unmounted || seq !== loadSeq || metaSyncController !== syncCtrl) return;
    if (saving.value || previewing.value) {
      pendingRemoteConfigSync = true;
      return;
    }
    if (
      formDirty.value ||
      editSeq !== startEditSeq ||
      wordlistModalOpen.value ||
      phrasePoolModalOpen.value ||
      addingBanWord.value
    ) {
      remoteConfigUpdated.value = true;
      return;
    }
    applyServerConfig(res?.data || {});
    if (previewHasRun.value) {
      previewStale.value = true;
    }
  } catch {
    // ignore background cross-tab sync errors
  } finally {
    if (metaSyncController === syncCtrl) {
      metaSyncController = null;
    }
  }
}

async function reloadLatestConfig() {
  remoteConfigUpdated.value = false;
  addingBanWord.value = false;
  banWordInput.value = "";
  banWordError.value = "";
  actionError.value = "";
  if (previewHasRun.value) {
    previewStale.value = true;
  }
  await loadConfig();
}

// Run 3-sample preview
async function handleRunPreview() {
  if (addingBanWord.value && banWordInput.value.trim()) {
    if (!confirmAddBanWord()) return;
  }
  if (!canRunPreview.value) return;
  previewController?.abort();
  const controller = new AbortController();
  previewController = controller;
  const seq = loadSeq;
  const runEditSeq = editSeq;
  previewing.value = true;
  actionError.value = "";
  try {
    const res = await previewCommentWatchConfig(buildPayload(), {
      signal: controller.signal,
      authUserId: user.user?.userId,
    });
    if (seq !== loadSeq) return;
    const d = res?.data || {};
    if (typeof d.remainingToday === "number") {
      previewRemainingToday.value = d.remainingToday;
    } else if (!previewRemainingToday.value || previewRemainingToday.value > 0) {
      previewRemainingToday.value = Math.max(0, previewRemainingToday.value - 1);
    }
    setPreviewCooldown(typeof d.cooldownSeconds === "number" ? d.cooldownSeconds : 10);
    const modifiedMidRun = editSeq !== runEditSeq;
    previewHasRun.value = true;
    previewStale.value = modifiedMidRun;
    previewMode.value = String(d.mode || "RULE_DEMO");
    previewNotice.value = String(d.notice || "");
    if (Array.isArray(d.samples)) {
      previewSamples.value = d.samples;
    }
    if (modifiedMidRun) {
      pushToast("配置在试跑途中已改动，当前展示修改前结果，可冷却结束后重新试跑");
    } else {
      pushToast(`已完成 3 条样例试跑（今日剩余 ${previewRemainingToday.value} / 10 次）`);
    }
  } catch (err) {
    if (!isAbortError(err) && seq === loadSeq) {
      const msg = extractRequestError(err, "试跑失败，请稍后重试");
      actionError.value = msg;
      if (isPreviewThrottleError(msg)) {
        metaSyncController?.abort();
        const syncCtrl = new AbortController();
        metaSyncController = syncCtrl;
        fetchCommentWatchConfig({ signal: syncCtrl.signal, authUserId: user.user?.userId })
          .then((syncRes) => {
            if (seq === loadSeq && metaSyncController === syncCtrl && syncRes?.data) {
              applyServerMetadataOnly(syncRes.data);
            }
          })
          .catch(() => {});
      }
    }
  } finally {
    if (seq === loadSeq && previewController === controller) {
      previewing.value = false;
      flushPendingRemoteConfigSync();
      if (typeof document !== "undefined" && document.activeElement === document.body) {
        restoreAfterActionError();
      }
    }
  }
}

// Save account config
async function handleSave() {
  if (addingBanWord.value) {
    if (banWordInput.value.trim()) {
      if (!confirmAddBanWord()) return;
    } else {
      cancelAddBanWord();
    }
  }
  if (!canSave.value) return;
  saveController?.abort();
  const controller = new AbortController();
  saveController = controller;
  const seq = loadSeq;
  const saveEditSeq = editSeq;
  saving.value = true;
  actionError.value = "";
  try {
    const res = await saveCommentWatchConfig(buildPayload(), {
      signal: controller.signal,
      authUserId: user.user?.userId,
    });
    if (seq !== loadSeq) return;
    if (editSeq !== saveEditSeq) {
      if (res?.data) applyServerMetadataOnly(res.data);
      formDirty.value = true;
    } else if (res?.data) {
      applyServerConfig(res.data);
    } else {
      formDirty.value = false;
    }
    emitConfigUpdate();
    pushToast("账号配置已保存，仅对保存后新巡检评论生效");
  } catch (err) {
    if (!isAbortError(err) && seq === loadSeq) {
      actionError.value = extractRequestError(err, "保存配置失败，请检查输入后重试");
    }
  } finally {
    if (seq === loadSeq && saveController === controller) {
      saving.value = false;
      flushPendingRemoteConfigSync();
      if (typeof document !== "undefined" && document.activeElement === document.body) {
        restoreAfterActionError();
      }
    }
  }
}

function goBackToPortal() {
  const from = String(router?.currentRoute?.value?.query?.from || "").trim();
  if (from === "watch") {
    router?.push({ path: "/platform/comment", query: { tab: "watch" } });
    return;
  }
  router?.push("/platform/comment");
}

function handleDocumentKeydown(event) {
  if (event.defaultPrevented || isImeComposing(event)) return;
  if (event.key === "Tab") {
    if (wordlistModalOpen.value) {
      trapDialogTabKey(wordlistCardRef.value, event);
    } else if (phrasePoolModalOpen.value) {
      trapDialogTabKey(phrasePoolCardRef.value, event);
    }
    return;
  }
  if (event.key !== "Escape") return;
  if (wordlistModalOpen.value) {
    event.preventDefault();
    if (wlPendingRiskWord.value) {
      cancelRiskyTriggerWord();
      return;
    }
    closeWordlistModal();
  } else if (phrasePoolModalOpen.value) {
    event.preventDefault();
    closePhrasePoolModal();
  } else if (addingBanWord.value && !saving.value) {
    event.preventDefault();
    cancelAddBanWord({ restoreFocus: true });
  }
}

watch(
  () => wordlistModalOpen.value || phrasePoolModalOpen.value,
  (open) => {
    syncBodyScrollLock(open);
  }
);

watch(
  () => [user.isLogin, user.user?.userId],
  () => {
    resetUserScopedState();
    loadConfig();
  },
  { immediate: true }
);

onMounted(() => {
  unmounted = false;
  unsubscribeWatch = subscribeCommentWatchUpdates(
    () => {
      if (selfEmittingConfigUpdate || unmounted || !user.isLogin) return;
      if (saving.value || previewing.value || loading.value) {
        pendingRemoteConfigSync = true;
        return;
      }
      if (
        !formDirty.value &&
        !wordlistModalOpen.value &&
        !phrasePoolModalOpen.value &&
        !addingBanWord.value
      ) {
        silentReloadConfig();
      } else {
        remoteConfigUpdated.value = true;
      }
    },
    { topics: ["config"] }
  );
  if (typeof document !== "undefined") {
    document.addEventListener("keydown", handleDocumentKeydown);
  }
  cooldownTimer = setInterval(() => {
    if (previewCooldownUntil > 0) {
      const rem = Math.max(0, Math.ceil((previewCooldownUntil - Date.now()) / 1000));
      previewCooldownSeconds.value = rem;
      if (rem === 0) previewCooldownUntil = 0;
    } else if (previewCooldownSeconds.value > 0) {
      previewCooldownSeconds.value = Math.max(0, previewCooldownSeconds.value - 1);
    }
  }, 250);
});

onBeforeUnmount(() => {
  unmounted = true;
  unsubscribeWatch?.();
  unsubscribeWatch = null;
  loadSeq += 1;
  loadController?.abort();
  saveController?.abort();
  previewController?.abort();
  metaSyncController?.abort();
  clearInterval(cooldownTimer);
  clearAllToasts();
  syncBodyScrollLock(false);
  if (typeof document !== "undefined") {
    document.removeEventListener("keydown", handleDocumentKeydown);
  }
});
</script>

<template>
  <section class="watch-settings-page">
    <div class="ws-breadcrumb-bar">
      <div class="ws-title-wrap">
        <button
          ref="backBtnRef"
          type="button"
          class="btn btn-icon ws-back-btn"
          :aria-label="backLabel"
          :title="backLabel"
          @click="goBackToPortal"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            width="15"
            height="15"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M19 12H5m7-7-7 7 7 7" />
          </svg>
        </button>
        <h1 class="ws-page-title">AI 值守设置</h1>
        <span class="tag tag-gray">账号默认配置</span>
        <span v-if="formDirty && watchAvailable" class="tag tag-amber">有未保存修改</span>
      </div>
    </div>

    <div v-if="loadError" class="ws-error-banner" role="alert">
      <span>{{ loadError }}</span>
      <button type="button" class="btn btn-sm" :disabled="loading" @click="loadConfig">重试</button>
    </div>

    <div
      v-if="remoteConfigUpdated && configLoaded && !loadError"
      class="ws-remote-warning-banner"
      role="alert"
    >
      <span>账号配置已在其他标签页更新，继续保存可能会覆盖其他标签页的修改</span>
      <button
        type="button"
        class="btn btn-sm"
        :disabled="saving || previewing || loading"
        @click="reloadLatestConfig"
      >
        重新加载最新配置
      </button>
    </div>

    <div v-if="!user.isLogin" class="ws-loading-box ws-auth-box" role="alert">
      <p class="ws-auth-msg">当前未登录，请先登录后管理 AI 值守设置。</p>
      <router-link to="/" class="btn btn-primary btn-sm ws-auth-link">返回首页</router-link>
    </div>

    <div v-else-if="loading" class="ws-loading-box" role="status">
      正在加载 AI 值守配置…
    </div>

    <div v-else-if="configLoaded && !watchAvailable" class="ws-loading-box ws-auth-box" role="status">
      <p class="ws-auth-msg">此站点尚未启用评论值守</p>
      <button type="button" class="btn btn-primary btn-sm ws-auth-link" @click="goBackToPortal">
        {{ backLabel }}
      </button>
    </div>

    <div v-else-if="configLoaded" class="settings-workspace">
      <form
        id="watch-settings-form"
        class="settings-main-col"
        aria-label="AI 值守账号配置"
        @submit.prevent="handleSave"
      >
        <!-- Card 1: Account Persona Card -->
        <section class="settings-card-compact">
          <div class="settings-card-head">
            <div class="settings-card-head-left">
              <h2 class="settings-card-heading">账号口吻名片</h2>
            </div>
          </div>

          <div class="setting-row">
            <div class="sr-key">
              <span class="sr-key-main">领域模板</span>
            </div>
            <div class="sr-control template-btn-group" role="group" aria-label="领域模板">
              <button
                v-for="tpl in DOMAIN_TEMPLATES"
                :key="tpl.code"
                type="button"
                class="btn btn-sm"
                :class="{ 'btn-primary': form.domainTemplate === tpl.code }"
                :aria-pressed="form.domainTemplate === tpl.code"
                @click="applyDomainTemplate(tpl)"
              >
                {{ tpl.label }}
              </button>
            </div>
          </div>

          <div class="setting-row">
            <div class="sr-key">
              <span class="sr-key-main">说话口吻</span>
            </div>
            <div class="sr-control">
              <fieldset class="sr-fieldset">
                <legend class="visually-hidden">说话口吻</legend>
                <div class="seg-radio-rail">
                  <label
                    v-for="tn in TONE_OPTIONS"
                    :key="tn.value"
                    class="seg-radio-opt"
                    :class="{ checked: form.toneStyle === tn.value }"
                  >
                    <input
                      v-model="form.toneStyle"
                      type="radio"
                      name="toneStyle"
                      :value="tn.value"
                      class="visually-hidden"
                      @change="markPromptDirty"
                    />
                    <span>{{ tn.label }}</span>
                  </label>
                </div>
              </fieldset>
            </div>
          </div>

          <div class="setting-row">
            <div class="sr-key">
              <span class="sr-key-main">语气偏好</span>
            </div>
            <div class="sr-control">
              <fieldset class="sr-fieldset">
                <legend class="visually-hidden">语气偏好</legend>
                <div class="cb-inline-group">
                  <label
                    v-for="sf in STYLE_FLAG_OPTIONS"
                    :key="sf.value"
                    class="cb-inline-opt"
                  >
                    <input
                      type="checkbox"
                      class="cb-modern"
                      :checked="form.styleFlags.includes(sf.value)"
                      @change="toggleArrayFlag(form.styleFlags, sf.value, $event.target.checked)"
                    />
                    <span>{{ sf.label }}</span>
                  </label>
                </div>
              </fieldset>
            </div>
          </div>

          <div class="setting-row">
            <div class="sr-key">
              <span class="sr-key-main">称呼设定</span>
            </div>
            <div class="sr-control inline-input-pair">
              <div class="field-input-well">
                <label for="ws-self-call" class="input-well-prefix">自称</label>
                <input
                  id="ws-self-call"
                  v-model="form.selfCall"
                  class="well-text-input"
                  maxlength="10"
                  placeholder="留空默认“我”"
                  @input="markPromptDirty"
                  @keydown.enter="onSingleLineInputEnter"
                />
                <span class="input-count-inline" aria-hidden="true">{{ form.selfCall.length }}/10</span>
              </div>
              <div class="field-input-well">
                <label for="ws-audience-call" class="input-well-prefix">观众</label>
                <input
                  id="ws-audience-call"
                  v-model="form.audienceCall"
                  class="well-text-input"
                  maxlength="6"
                  placeholder="例如：大家"
                  @input="markPromptDirty"
                  @keydown.enter="onSingleLineInputEnter"
                />
                <span class="input-count-inline" aria-hidden="true">{{ form.audienceCall.length }}/6</span>
              </div>
            </div>
          </div>

          <div class="setting-row">
            <div class="sr-key">
              <label for="ws-extra-habit" class="sr-key-main">补充习惯</label>
            </div>
            <div class="sr-control">
              <div class="field-input-well">
                <input
                  id="ws-extra-habit"
                  v-model="form.extraHabit"
                  class="well-text-input"
                  maxlength="40"
                  placeholder="例如：尽量 25 字内回复完，少客套"
                  @input="markPromptDirty"
                  @keydown.enter="onSingleLineInputEnter"
                />
                <span class="input-count-inline" aria-hidden="true">{{ form.extraHabit.length }}/40</span>
              </div>
            </div>
          </div>
        </section>

        <!-- Card 2: Ban Words Red Line -->
        <section class="settings-card-compact">
          <div class="settings-card-head">
            <div class="settings-card-head-left">
              <h2 class="settings-card-heading">禁答词红线</h2>
            </div>
            <div class="header-cap-meter">
              <span :class="{ 'over-limit-text': isOverLimit }">
                已占 <strong>{{ promptCharsCount }} / {{ promptCharsLimit }}</strong> 字
              </span>
              <div
                class="header-cap-track"
                role="progressbar"
                aria-label="人设配置字数占用"
                aria-valuemin="0"
                :aria-valuemax="promptCharsLimit"
                :aria-valuenow="promptCharsCount"
              >
                <div
                  class="header-cap-fill"
                  :class="{ 'over-limit': isOverLimit }"
                  :style="{ transform: `scaleX(${promptCharsPercent / 100})` }"
                />
              </div>
            </div>
          </div>

          <div class="setting-row">
            <div class="sr-key">
              <span class="sr-key-main">风险词包</span>
            </div>
            <div class="sr-control">
              <fieldset class="sr-fieldset">
                <legend class="visually-hidden">风险词包</legend>
                <div class="cb-inline-group">
                  <label
                    v-for="pack in riskPacks"
                    :key="pack.code"
                    class="cb-inline-opt"
                  >
                    <input
                      type="checkbox"
                      class="cb-modern"
                      :checked="form.riskPackFlags.includes(pack.code)"
                      @change="toggleArrayFlag(form.riskPackFlags, pack.code, $event.target.checked)"
                    />
                    <span>{{ pack.label }}</span>
                  </label>
                </div>
              </fieldset>
            </div>
          </div>

          <div class="setting-row align-top">
            <div class="sr-key">
              <span class="sr-key-main">自定义禁答词</span>
              <span class="sr-sub">{{ form.customBanWords.length }} / 20 词</span>
            </div>
            <div class="sr-control">
              <div ref="banWordsComposerRef" class="tag-composer" tabindex="-1">
                <span
                  v-for="(word, idx) in form.customBanWords"
                  :key="`${word}-${idx}`"
                  class="token-chip"
                >
                  <span>{{ word }}</span>
                  <button
                    type="button"
                    class="token-remove"
                    :aria-label="`移除禁答词 ${word}`"
                    title="移除"
                    @click="removeBanWord(idx)"
                  >
                    ×
                  </button>
                </span>
                <span v-if="addingBanWord" class="tag-inline-form">
                  <input
                    ref="banWordInputRef"
                    v-model="banWordInput"
                    class="tag-inline-input"
                    maxlength="20"
                    aria-label="输入自定义禁答词"
                    :aria-invalid="banWordError ? 'true' : undefined"
                    :aria-describedby="banWordError ? 'ws-ban-word-error' : undefined"
                    placeholder="输入 2～20 字…"
                    @input="banWordError = ''"
                    @keydown="onBanWordKeydown"
                  />
                  <button
                    type="button"
                    class="btn btn-primary btn-xs"
                    @click="confirmAddBanWord"
                  >
                    确定
                  </button>
                  <button
                    type="button"
                    class="btn btn-xs"
                    @click="cancelAddBanWord({ restoreFocus: true })"
                  >
                    取消
                  </button>
                </span>
                <button
                  v-else
                  ref="addBanWordBtnRef"
                  type="button"
                  class="tag-add-inline"
                  :disabled="form.customBanWords.length >= 20"
                  @click="startAddBanWord"
                >
                  <span>+ 添加</span>
                </button>
              </div>
              <div v-if="banWordError" id="ws-ban-word-error" class="field-error-text" role="alert">
                {{ banWordError }}
              </div>
            </div>
          </div>
        </section>

        <!-- Card 3: Cost-Saving Fast Path & Toggles -->
        <section class="settings-card-compact">
          <div class="settings-card-head">
            <div class="settings-card-head-left">
              <h2 class="settings-card-heading">省钱直通与开关</h2>
            </div>
          </div>

          <div class="setting-row">
            <div class="sr-key">
              <span class="sr-key-main">纯水赞处理</span>
            </div>
            <div class="sr-control">
              <fieldset class="sr-fieldset">
                <legend class="visually-hidden">纯水赞处理</legend>
                <div class="seg-radio-rail">
                  <label
                    v-for="mode in FAST_PRAISE_MODES"
                    :key="mode.value"
                    class="seg-radio-opt"
                    :class="{ checked: form.fastPraiseMode === mode.value }"
                  >
                    <input
                      v-model="form.fastPraiseMode"
                      type="radio"
                      name="fastPraiseMode"
                      :value="mode.value"
                      class="visually-hidden"
                      @change="markPromptDirty"
                    />
                    <span>{{ mode.label }}</span>
                  </label>
                </div>
              </fieldset>
            </div>
          </div>

          <div class="setting-row">
            <div class="sr-key">
              <span class="sr-key-main">规则词库</span>
            </div>
            <div class="sr-control rule-link-grid">
              <button
                type="button"
                class="rule-link-btn"
                :class="{ dimmed: form.fastPraiseMode === 'MODEL' }"
                aria-haspopup="dialog"
                :aria-expanded="wordlistModalOpen"
                :title="
                  form.fastPraiseMode === 'MODEL'
                    ? '当前选择全送大模型，该词库暂不拦截；仍可提前编辑'
                    : '点击管理内置和自填触发词'
                "
                @click="openWordlistModal($event)"
              >
                <span>触发词库 · {{ enabledWordCount }} 词</span>
                <span aria-hidden="true">→</span>
              </button>
              <button
                type="button"
                class="rule-link-btn"
                :class="{ dimmed: form.fastPraiseMode !== 'PHRASE_POOL' }"
                aria-haspopup="dialog"
                :aria-expanded="phrasePoolModalOpen"
                :title="
                  form.fastPraiseMode !== 'PHRASE_POOL'
                    ? '仅在短语池拟稿档生效；仍可提前编辑'
                    : '点击编辑纯水赞轮换回复短语池'
                "
                @click="openPhrasePoolModal($event)"
              >
                <span>回复短语池 · {{ form.fastPraiseReplyPool.length }} 句</span>
                <span aria-hidden="true">→</span>
              </button>
            </div>
          </div>

          <div class="setting-row">
            <div class="sr-key">
              <label for="ws-switch-at-chat" class="sr-key-main">纯 @ 好友过滤</label>
            </div>
            <div class="sr-control switch-control-row">
              <span id="ws-switch-at-chat-hint" class="switch-hint-inline">仅喊看片且无问号时自动忽略</span>
              <label class="toggle-switch" for="ws-switch-at-chat">
                <input
                  id="ws-switch-at-chat"
                  v-model="form.autoFilterAtChat"
                  type="checkbox"
                  role="switch"
                  :aria-checked="form.autoFilterAtChat"
                  aria-describedby="ws-switch-at-chat-hint"
                  class="cb-switch"
                  @change="markPromptDirty"
                />
                <span class="toggle-text" :class="{ on: form.autoFilterAtChat }" aria-hidden="true">
                  {{ form.autoFilterAtChat ? "已开启" : "已关闭" }}
                </span>
              </label>
            </div>
          </div>

          <div class="setting-row">
            <div class="sr-key">
              <label for="ws-switch-auto-new" class="sr-key-main">新片自动值守</label>
            </div>
            <div class="sr-control switch-control-row">
              <span id="ws-switch-auto-new-hint" class="switch-hint-inline">首次过审发布时开启 72h 值守</span>
              <label class="toggle-switch" for="ws-switch-auto-new">
                <input
                  id="ws-switch-auto-new"
                  v-model="form.autoEnableNewVideo"
                  type="checkbox"
                  role="switch"
                  :aria-checked="form.autoEnableNewVideo"
                  aria-describedby="ws-switch-auto-new-hint"
                  class="cb-switch"
                  @change="markPromptDirty"
                />
                <span class="toggle-text" :class="{ on: form.autoEnableNewVideo }" aria-hidden="true">
                  {{ form.autoEnableNewVideo ? "已开启" : "已关闭" }}
                </span>
              </label>
            </div>
          </div>
        </section>
      </form>

      <!-- Sticky Right Console: Inspection & 3-Sample Preview -->
      <aside class="settings-preview-panel">
        <div class="preview-panel-head">
          <h2 class="settings-card-heading">检查与试跑</h2>
          <span class="tag tag-brand">剩余 {{ previewRemainingToday }} / 10</span>
        </div>

        <div class="preview-conflict-list">
          <template v-if="poolConflicts.length > 0">
            <div
              v-for="(c, idx) in poolConflicts.slice(0, 2)"
              :key="`conflict-${idx}`"
              class="conflict-box hard-red"
              role="alert"
            >
              <strong>冲突：</strong>
              <span>
                {{
                  c.message
                    ? (c.message.startsWith("短语池第") ? c.message : `短语池第 ${c.index + 1} 句${c.message}`)
                    : `短语池第 ${c.index + 1} 句${c.word ? `命中禁答词「${c.word}」` : "存在安全冲突"}`
                }}
              </span>
            </div>
            <div v-if="poolConflicts.length > 2" class="conflict-more-note">
              还有 {{ poolConflicts.length - 2 }} 处短语冲突，请打开回复短语池一并修改
            </div>
          </template>
          <div v-else-if="!isOverLimit" class="conflict-box safe-green">
            <strong>安全通过：</strong>
            <span>短语池与自定义禁答词无冲突</span>
          </div>

          <div v-if="isOverLimit" class="conflict-box hard-red" role="alert">
            <strong>超限：</strong>
            <span>人设配置已超出 {{ promptCharsLimit }} 字上限，请精简后再保存</span>
          </div>

          <div v-if="conflict3Info" class="conflict-box soft-amber" role="status">
            <strong>提示：</strong>
            <span>{{ conflict3Info.message }}</span>
          </div>
        </div>

        <div v-if="previewHasRun" class="preview-mode-bar" role="status" aria-live="polite">
          <span
            class="tag"
            :class="previewMode === 'LIVE_MODEL' ? 'tag-brand' : 'tag-gray'"
          >
            {{ previewMode === "LIVE_MODEL" ? "真实模型试跑" : "规则演示模式" }}
          </span>
          <span v-if="previewStale" class="tag tag-amber">配置已修改，可重新试跑</span>
          <span
            v-if="previewNotice"
            class="preview-mode-notice"
            :class="{
              'is-override-warn': displaySamples.some(
                (s) => s.blockedBy === 'QUESTION_SAFETY_LOCK_OVERRIDE'
              ),
            }"
          >
            {{ previewNotice }}
          </span>
        </div>

        <div class="preview-sample-list" :aria-live="previewHasRun ? 'polite' : 'off'">
          <div
            v-for="(sample, idx) in displaySamples"
            :key="`sample-${idx}`"
            class="preview-sample-item"
          >
            <div class="preview-sample-top">
              <span class="preview-sample-comment" :title="sample.commentText">
                {{ sample.label ? `${sample.label}：` : "" }}“{{ sample.commentText }}”
              </span>
              <span class="tag" :class="sampleTagInfo(sample).cls">
                {{ sampleTagInfo(sample).text }}
              </span>
            </div>
            <div
              class="preview-sample-output"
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
              {{ sample.draft ? `→ ${sample.draft}` : sampleFallbackLine(sample) }}
            </div>
          </div>
        </div>

        <div v-if="actionError" class="conflict-box hard-red" role="alert">
          <span>{{ actionError }}</span>
          <button
            type="button"
            class="btn btn-sm"
            aria-label="关闭错误提示"
            @click="actionError = ''; restoreAfterActionError()"
          >
            关闭
          </button>
        </div>

        <div class="preview-panel-footer">
          <span class="preview-effective-note">仅对保存后新巡检评论生效</span>
          <div class="preview-footer-actions">
            <button
              ref="previewBtnRef"
              type="button"
              class="btn btn-soft-brand"
              :disabled="!canRunPreview"
              @click="handleRunPreview"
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
                previewing
                  ? "试跑中…"
                  : previewRemainingToday <= 0
                  ? "次数已用完 (0/10)"
                  : previewCooldownSeconds > 0
                  ? `冷却中 (${previewCooldownSeconds}s)`
                  : "试跑 3 样例"
              }}</span>
            </button>
            <button
              ref="saveBtnRef"
              type="submit"
              form="watch-settings-form"
              class="btn btn-primary"
              :disabled="!canSave"
            >
              {{ saving ? "保存中…" : "保存配置" }}
            </button>
          </div>
        </div>
      </aside>
    </div>

    <!-- Modal 1: Trigger Wordlist Management -->
    <div
      v-if="wordlistModalOpen"
      class="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wl-modal-title"
      @pointerdown="onWordlistOverlayPointerDown"
      @click="onWordlistOverlayClick"
    >
      <div ref="wordlistCardRef" class="dialog-card wide" tabindex="-1">
        <div class="dialog-head">
          <div>
            <h2 id="wl-modal-title" class="dialog-title">
              触发词库管理（共启用 {{ modalTotalActiveWords }} 词）
            </h2>
            <div class="dialog-sub">
              评论去除空格、标点与表情后与词条完全一致时触发；点击内置词可停用或恢复
            </div>
          </div>
          <button
            ref="wordlistCloseBtnRef"
            type="button"
            class="btn btn-icon"
            aria-label="关闭触发词库窗口"
            title="关闭"
            @click="closeWordlistModal"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div class="dialog-body">
          <div class="modal-section-label">
            内置白名单安全词（{{ modalEnabledBuiltinCount }} / {{ builtinPraiseWords.length }} 启用）
          </div>
          <div class="wl-grid">
            <button
              v-for="word in builtinPraiseWords"
              :key="word"
              type="button"
              class="wl-chip"
              :class="{ disabled: wlDraftDisabled.has(word) }"
              :aria-pressed="!wlDraftDisabled.has(word)"
              @click="toggleBuiltinWord(word)"
            >
              {{ word }}
            </button>
          </div>

          <div class="modal-section-label modal-section-spaced">
            自定义触发词（{{ wlDraftCustom.length }} / 15）
          </div>
          <div v-if="wlDraftCustom.length > 0" class="wl-grid">
            <span
              v-for="(cw, idx) in wlDraftCustom"
              :key="`${cw}-${idx}`"
              class="token-chip"
            >
              <span>{{ cw }}</span>
              <button
                type="button"
                class="token-remove"
                :aria-label="`移除自定义触发词 ${cw}`"
                title="移除"
                @click="removeCustomTriggerWord(idx)"
              >
                ×
              </button>
            </span>
          </div>

          <div class="wl-custom-row">
            <input
              ref="wlInputRef"
              v-model="wlInput"
              class="input-box wl-custom-input"
              maxlength="8"
              aria-label="输入自定义触发词"
              :aria-invalid="wlError ? 'true' : undefined"
              :aria-describedby="wlError ? 'ws-wl-error' : undefined"
              placeholder="输入自定义词（例如：太棒了）…"
              @input="wlError = ''; wlPendingRiskWord = ''"
              @keydown.enter="onTriggerInputEnter"
            />
            <button
              type="button"
              class="btn btn-soft-brand btn-sm"
              @click="addCustomTriggerWord"
            >
              添加词条
            </button>
          </div>

          <div v-if="wlError" id="ws-wl-error" class="field-error-text" role="alert">
            {{ wlError }}
          </div>

          <div v-if="wlPendingRiskWord" class="risk-word-confirm" role="alert">
            <div class="risk-word-text">
              <strong>高风险提醒：</strong>「{{ wlPendingRiskWord }}」常被用于反讽语境。即便确认添加反讽高频短词，后端安全锁遇到混合批评、否定或疑问语境时仍会保底交人工，不强行跳过安全防线<template v-if="ALWAYS_LOCKED_IRONIC_WORDS.has(wlPendingRiskWord)">（且「{{ wlPendingRiskWord }}」默认直接交模型复核，不会零成本直通）</template>。
            </div>
            <div class="risk-word-actions">
              <button
                type="button"
                class="btn btn-sm"
                @click="cancelRiskyTriggerWord"
              >
                放弃
              </button>
              <button
                type="button"
                class="btn btn-danger-outline btn-sm"
                @click="confirmRiskyTriggerWord"
              >
                仍要添加
              </button>
            </div>
          </div>
        </div>

        <div class="dialog-footer space-between">
          <span class="dialog-footer-hint">仅在「自动忽略 ¥0」或「短语池拟稿 ¥0」档位生效</span>
          <div class="dialog-footer-actions">
            <button type="button" class="btn" @click="closeWordlistModal">取消</button>
            <button type="button" class="btn btn-primary" @click="saveWordlistModal">
              保存词库
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Modal 2: Reply Phrase Pool Editor -->
    <div
      v-if="phrasePoolModalOpen"
      class="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pool-modal-title"
      @pointerdown="onPhrasePoolOverlayPointerDown"
      @click="onPhrasePoolOverlayClick"
    >
      <div ref="phrasePoolCardRef" class="dialog-card wide" tabindex="-1">
        <div class="dialog-head">
          <div>
            <h2 id="pool-modal-title" class="dialog-title">
              回复短语池编辑（{{ poolDraft.length }} / 8 句）
            </h2>
            <div class="dialog-sub">
              需保留 3～8 句（每句 ≤50 字），将自动校验禁答词与外链/联系方式
            </div>
          </div>
          <button
            ref="phrasePoolCloseBtnRef"
            type="button"
            class="btn btn-icon"
            aria-label="关闭短语池编辑窗口"
            title="关闭"
            @click="closePhrasePoolModal"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div class="dialog-body">
          <div class="phrase-edit-list">
            <div
              v-for="(row, idx) in poolDraft"
              :key="row.id"
              class="phrase-edit-row"
            >
              <span class="phrase-idx" aria-hidden="true">{{ idx + 1 }}.</span>
              <div class="phrase-input-box">
                <div
                  class="field-input-well"
                  :class="{ 'has-conflict': Boolean(detectPhraseConflict(row.text)) }"
                >
                  <input
                    :ref="(el) => setPoolInputRef(idx, el)"
                    v-model="row.text"
                    class="well-text-input"
                    maxlength="50"
                    :aria-label="`回复短语第 ${idx + 1} 句`"
                    :aria-invalid="detectPhraseConflict(row.text) ? 'true' : undefined"
                    :aria-describedby="detectPhraseConflict(row.text) ? `pool-conflict-${row.id}` : undefined"
                    placeholder="输入回复短语（≤50字）…"
                    @input="poolModalError = ''"
                  />
                  <span class="input-count-inline" aria-hidden="true">{{ String(row.text || "").length }}/50</span>
                </div>
                <div
                  v-if="detectPhraseConflict(row.text)"
                  :id="`pool-conflict-${row.id}`"
                  class="phrase-conflict-tip"
                >
                  {{ detectPhraseConflict(row.text).message }}
                </div>
              </div>
              <button
                type="button"
                class="btn btn-icon"
                :disabled="poolDraft.length <= 3"
                :aria-label="`删除第 ${idx + 1} 句`"
                :title="poolDraft.length <= 3 ? '至少保留 3 句' : '删除该句'"
                @click="removePoolPhrase(idx)"
              >
                <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0-1 14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2L4 6h16Z" />
                </svg>
              </button>
            </div>
          </div>

          <div v-if="poolModalError" class="field-error-text" role="alert">
            {{ poolModalError }}
          </div>
        </div>

        <div class="dialog-footer space-between">
          <button
            type="button"
            class="btn btn-sm"
            :disabled="poolDraft.length >= 8"
            @click="addPoolPhrase"
          >
            + 添加短语
          </button>
          <div class="dialog-footer-actions">
            <button type="button" class="btn" @click="closePhrasePoolModal">取消</button>
            <button type="button" class="btn btn-primary" @click="savePhrasePoolModal">
              保存短语池
            </button>
          </div>
        </div>
      </div>
    </div>

    <div class="visually-hidden" role="status" aria-live="polite">
      {{ livePoliteAnnouncement }}
    </div>

    <!-- Bottom-right feedback toast stack -->
    <div
      v-if="toasts.length"
      class="ws-toast-stack"
      role="region"
      aria-label="设置操作反馈"
    >
      <div
        v-for="t in toasts"
        :key="t.id"
        :data-ws-toast-id="t.id"
        class="toast-card"
        :class="t.kind === 'danger' ? 'toast-danger' : 'toast-receipt'"
      >
        <div class="toast-row-inner">
          <span class="toast-msg-text">{{ t.text }}</span>
          <button
            type="button"
            class="btn btn-icon-xs"
            aria-label="关闭通知"
            title="关闭"
            @click="closeToast(t.id, $event)"
          >
            ×
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.watch-settings-page {
  --brand: #b45538;
  --brand-hover: #9f462b;
  --brand-soft: #fdf2ee;
  --brand-soft-text: #a84c31;
  --brand-border: #f0cfc3;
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
  padding: 6px 8px 36px;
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

.ws-breadcrumb-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 2px 2px 14px;
}

.ws-title-wrap {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  min-width: 0;
  gap: 8px 10px;
}

.ws-page-title {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  color: var(--text-main);
}

.ws-error-banner {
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

.ws-error-banner > span {
  min-width: 0;
  overflow-wrap: anywhere;
}

.ws-remote-warning-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 10px 14px;
  margin-bottom: 14px;
  border-radius: 8px;
  background: var(--amber-soft);
  border: 1px solid var(--amber-border);
  color: var(--amber);
  font-size: 13px;
}

.ws-remote-warning-banner > span {
  min-width: 0;
  overflow-wrap: anywhere;
}

.ws-loading-box {
  padding: 40px 20px;
  text-align: center;
  color: var(--text-sub);
  background: #ffffff;
  border: 1px solid var(--border);
  border-radius: 10px;
}

.ws-auth-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

.ws-auth-msg {
  margin: 0;
  color: var(--text-main);
  font-size: 14px;
  font-weight: 500;
}

.ws-auth-link {
  text-decoration: none;
}

.settings-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 356px;
  gap: 18px;
  align-items: start;
}

.settings-main-col {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.settings-card-compact {
  background: #ffffff;
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
  padding: 16px 20px 8px;
}

.settings-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border);
  margin-bottom: 2px;
  flex-wrap: wrap;
}

.settings-card-head-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.settings-card-heading {
  margin: 0;
  font-size: 14.5px;
  font-weight: 700;
  color: var(--text-main);
}

.header-cap-meter {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--text-sub);
}

.over-limit-text {
  color: var(--red);
  font-weight: 700;
}

.header-cap-track {
  width: 84px;
  height: 6px;
  background: #e2e6ee;
  border-radius: 999px;
  overflow: hidden;
}

.header-cap-fill {
  width: 100%;
  height: 100%;
  background: var(--brand);
  border-radius: 999px;
  transform-origin: left center;
  transition: transform 120ms ease;
}

.header-cap-fill.over-limit {
  background: var(--red);
}

.setting-row {
  display: grid;
  grid-template-columns: 124px minmax(0, 1fr);
  gap: 16px;
  align-items: center;
  padding: 12px 0;
  border-bottom: 1px solid #f0f2f6;
}

.setting-row:last-child {
  border-bottom: 0;
}

.setting-row.align-top {
  align-items: start;
  padding-top: 13px;
}

.sr-key {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sr-key-main {
  font-size: 13px;
  font-weight: 600;
  color: #334155;
}

.sr-sub {
  font-size: 11px;
  color: var(--text-muted);
}

.sr-control {
  min-width: 0;
}

.template-btn-group {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.sr-fieldset {
  border: 0;
  margin: 0;
  padding: 0;
  min-width: 0;
}

/* Frameless Segmented Radio Rail */
.seg-radio-rail {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 3px;
  padding: 3px;
  background: #eef1f6;
  border: 0;
  border-radius: 8px;
}

.seg-radio-opt {
  position: relative;
  display: inline-flex;
  align-items: center;
  padding: 5px 11px;
  border-radius: 6px;
  font-size: 12.5px;
  font-weight: 500;
  color: #475569;
  cursor: pointer;
  border: 0;
  user-select: none;
}

.seg-radio-opt:hover:not(.checked) {
  background: rgba(255, 255, 255, 0.65);
  color: var(--text-main);
}

.seg-radio-opt.checked {
  background: #ffffff;
  color: var(--brand);
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);
}

.seg-radio-opt:focus-within {
  outline: 2px solid var(--brand);
  outline-offset: 1px;
}

/* Checkboxes */
.cb-inline-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 18px;
  min-height: 28px;
}

.cb-inline-opt {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 24px;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-main);
  cursor: pointer;
  padding: 2px 4px;
  border-radius: 5px;
}

.cb-inline-opt:hover {
  background: #f5f7fa;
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

.cb-modern:hover:not(:disabled):not(:checked) {
  border-color: var(--brand);
  background-color: var(--brand-soft);
}

.cb-modern:checked {
  background-color: var(--brand);
  border-color: var(--brand);
  background-image: var(--icon-cb-check);
}

.cb-modern:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.cb-modern:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}

/* Soft Recessed Gray Input Wells */
.inline-input-pair {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.field-input-well {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  height: 34px;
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

.field-input-well.has-conflict {
  background: #fef2f2;
  border-color: #f87171;
}

.input-well-prefix {
  font-size: 12px;
  font-weight: 500;
  color: #525965;
  white-space: nowrap;
  padding-right: 7px;
  border-right: 1px solid #dde3ec;
}

.well-text-input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-main);
  padding: 0;
}

.well-text-input:focus,
#app .watch-settings-page .well-text-input:focus-visible {
  outline: none;
}

.input-count-inline {
  font-size: 11px;
  color: var(--text-muted);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

/* Tag Composer */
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

.token-remove:hover {
  background: #e2e6ef;
  border-color: #cbd5e1;
  color: var(--text-main);
}

.tag-add-inline {
  display: inline-flex;
  align-items: center;
  gap: 4px;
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
  width: 116px;
  color: var(--text-main);
}

.tag-inline-input:focus,
#app .watch-settings-page .tag-inline-input:focus-visible {
  outline: none;
}

/* Rule Entry Links & Sliding Switches */
.rule-link-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.rule-link-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 36px;
  padding: 6px 12px;
  border-radius: 7px;
  border: 1px solid transparent;
  background: #f0f3f8;
  color: var(--text-main);
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
}

.rule-link-btn:hover {
  background: #ffffff;
  border-color: var(--brand);
  color: var(--brand);
}

.rule-link-btn.dimmed {
  color: var(--text-sub);
  background: #f4f6f9;
  border-color: #dce1ea;
}

.switch-control-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.switch-hint-inline {
  font-size: 12.5px;
  color: var(--text-sub);
}

.toggle-switch {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  padding: 2px 4px;
  cursor: pointer;
  user-select: none;
  flex-shrink: 0;
}

.cb-switch {
  appearance: none;
  position: relative;
  width: 38px;
  height: 22px;
  border-radius: 999px;
  background: #cbd5e1;
  border: 1px solid #b6c2d2;
  cursor: pointer;
  margin: 0;
  flex-shrink: 0;
  transition: background-color 150ms ease, border-color 150ms ease;
}

.cb-switch::before {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.2);
  transition: transform 150ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.cb-switch:checked {
  background: var(--brand);
  border-color: var(--brand);
}

.cb-switch:checked::before {
  transform: translateX(16px);
}

.cb-switch:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}

.toggle-text {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-sub);
  min-width: 38px;
}

.toggle-text.on {
  color: var(--brand);
}

/* Sticky Right Preview Console */
.settings-preview-panel {
  position: sticky;
  top: 80px;
  max-height: calc(100dvh - 96px);
  overflow-y: auto;
  overscroll-behavior: contain;
  background: #f8fafc;
  border: 1px solid #d5dce7;
  border-radius: 10px;
  box-shadow: 0 2px 10px rgba(15, 23, 42, 0.05);
  padding: 15px 16px;
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.conflict-more-note {
  font-size: 11.5px;
  color: var(--red);
  padding-left: 4px;
}

.preview-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 10px;
  border-bottom: 1px solid #dfe5ef;
}

.preview-conflict-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.conflict-box {
  border-radius: 7px;
  padding: 7px 10px;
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

.conflict-box.safe-green {
  background: var(--green-soft);
  border: 1px solid var(--green-border);
  color: #166534;
}

.preview-mode-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.preview-mode-notice {
  font-size: 11.5px;
  color: var(--text-sub);
}

.preview-mode-notice.is-override-warn {
  flex: 1 1 100%;
  padding: 6px 9px;
  border-radius: 6px;
  background: var(--red-soft);
  border: 1px solid var(--red-border);
  color: #991b1b;
}

.preview-sample-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.preview-sample-item {
  background: #ffffff;
  border: 1px solid #e1e6ef;
  border-radius: 7px;
  padding: 9px 11px;
  font-size: 12px;
  line-height: 1.45;
}

.preview-sample-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 4px;
}

.preview-sample-comment {
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-sample-output {
  color: var(--text-main);
  overflow-wrap: anywhere;
}

.preview-sample-output.is-red {
  color: var(--red);
}

.preview-sample-output.is-amber {
  color: var(--amber);
}

.preview-panel-footer {
  padding-top: 10px;
  border-top: 1px solid #dfe5ef;
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.preview-effective-note {
  font-size: 11.5px;
  color: var(--text-muted);
}

.preview-footer-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.preview-footer-actions > .btn {
  flex: 1 1 auto;
  min-width: 0;
  white-space: nowrap;
}

/* Shared Tags & Buttons */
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

.btn:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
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

.btn-xs {
  min-width: 24px;
  min-height: 24px;
  padding: 0 8px;
  font-size: 11.5px;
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

.btn-soft-brand {
  background: var(--brand-soft);
  border-color: var(--brand-border);
  color: var(--brand-soft-text);
}

.btn-soft-brand:hover:not(:disabled) {
  background: #fae6de;
  border-color: #e6b8a6;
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

.input-box {
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  padding: 6px 10px;
  font: inherit;
  font-size: 13px;
  color: var(--text-main);
  background: #ffffff;
}

.field-error-text {
  font-size: 12px;
  color: var(--red);
  margin-top: 6px;
}

/* Modals */
.modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.46);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1200;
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

.dialog-card.wide {
  max-width: 600px;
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

.dialog-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 10px;
  padding: 12px 20px 16px;
  border-top: 1px solid #eef2f6;
  background: #fafbfd;
}

.dialog-footer.space-between {
  justify-content: space-between;
}

.dialog-footer-hint {
  font-size: 12px;
  color: var(--text-muted);
}

.dialog-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.modal-section-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-sub);
}

.modal-section-spaced {
  margin-top: 16px;
}

.wl-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.wl-chip {
  display: inline-flex;
  align-items: center;
  min-height: 26px;
  padding: 4px 10px;
  border-radius: 999px;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  border: 1px solid #bbf7d0;
  background: #f0fdf4;
  color: #166534;
}

.wl-chip:hover {
  border-color: #86efac;
}

.wl-chip.disabled {
  border-color: #dde3ec;
  background: #f1f5f9;
  color: #5c6472;
  text-decoration: line-through;
}

.wl-custom-row {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-top: 10px;
}

.wl-custom-input {
  flex: 1;
  min-width: 0;
}

.risk-word-confirm {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  background: #fef2f2;
  border: 1.5px solid #f87171;
  font-size: 12.5px;
  color: #991b1b;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.risk-word-text {
  line-height: 1.5;
}

.risk-word-actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}

.phrase-edit-list {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.phrase-edit-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.phrase-edit-row > .btn-icon {
  width: 34px;
  height: 34px;
  min-width: 34px;
  min-height: 34px;
}

.phrase-idx {
  width: 22px;
  height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
  flex-shrink: 0;
}

.phrase-input-box {
  flex: 1;
  min-width: 0;
}

.phrase-conflict-tip {
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--red);
  font-weight: 500;
}

/* Toasts */
.ws-toast-stack {
  position: fixed;
  bottom: 24px;
  right: 24px;
  z-index: 1100;
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 420px;
  max-width: calc(100vw - 32px);
  pointer-events: none;
}

@media (min-width: 1241px) {
  .ws-toast-stack {
    right: max(408px, calc(50vw - 352px));
  }
}

.toast-card {
  pointer-events: auto;
  border-radius: 9px;
  padding: 10px 13px;
  box-shadow: 0 10px 26px rgba(15, 23, 42, 0.16);
  font-size: 12.5px;
}

.toast-card.toast-receipt {
  background: #f0fdf4;
  border: 1px solid #86efac;
  color: #14532d;
}

.toast-card.toast-danger {
  background: #fef2f2;
  border: 1px solid #fca5a5;
  color: #991b1b;
}

.toast-row-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.toast-msg-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

@media (max-width: 1240px) {
  .settings-workspace {
    grid-template-columns: 1fr;
  }
  .settings-preview-panel {
    position: static;
    max-height: none;
    overflow: visible;
  }
}

@media (max-width: 900px) {
  .inline-input-pair,
  .rule-link-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 820px) {
  .setting-row {
    grid-template-columns: 1fr;
    gap: 8px;
  }
}

@media (max-width: 699px) {
  .watch-settings-page {
    padding: 0 0 20px;
  }
  .risk-word-confirm {
    flex-direction: column;
    align-items: flex-start;
  }
  .ws-toast-stack {
    right: 16px;
    bottom: 16px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .header-cap-fill,
  .cb-switch,
  .cb-switch::before {
    transition: none;
  }
}
</style>
