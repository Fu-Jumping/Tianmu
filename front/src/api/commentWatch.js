import request from "@/lib/request";

export const WATCH_UPDATED_EVENT = "echoframe:watch-updated";
const WATCH_UPDATED_CHANNEL = "echoframe:comment-watch";
const WATCH_UPDATED_STORAGE_KEY = "echoframe:comment-watch-updated";
const TAB_INSTANCE_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
let storageNotifySeq = 0;
const GENERIC_AXIOS_ERROR_RE = /^(Network Error|Request failed with status code \d+|timeout of \d+ms exceeded|\[object [^\]]+\])$/i;

export function notifyCommentWatchUpdated() {
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent(WATCH_UPDATED_EVENT));
  }
  let broadcastSent = false;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const ch = new BroadcastChannel(WATCH_UPDATED_CHANNEL);
      ch.postMessage({ ts: Date.now(), senderId: TAB_INSTANCE_ID });
      ch.close();
      broadcastSent = true;
    } catch {
      // fall through to localStorage fallback
    }
  }
  if (!broadcastSent && typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(
        WATCH_UPDATED_STORAGE_KEY,
        `${Date.now()}-${++storageNotifySeq}-${TAB_INSTANCE_ID}`
      );
    } catch {
      // ignore storage quota/privacy restrictions
    }
  }
}

export function subscribeCommentWatchUpdates(handler) {
  if (typeof handler !== "function") return () => {};
  const onEvent = () => handler();
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener(WATCH_UPDATED_EVENT, onEvent);
  }
  let channel = null;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(WATCH_UPDATED_CHANNEL);
      channel.onmessage = (event) => {
        if (event?.data?.senderId === TAB_INSTANCE_ID) return;
        handler();
      };
    } catch {
      channel = null;
    }
  }
  const onStorage = (event) => {
    if (event && event.key === WATCH_UPDATED_STORAGE_KEY) {
      handler();
    }
  };
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener(WATCH_UPDATED_EVENT, onEvent);
      window.removeEventListener("storage", onStorage);
    }
    if (channel) {
      try {
        channel.close();
      } catch {
        // ignore close error
      }
      channel = null;
    }
  };
}

export function isAbortError(error) {
  if (!error) return false;
  return (
    error.name === "CanceledError" ||
    error.name === "AbortError" ||
    error.code === "ERR_CANCELED"
  );
}

export function extractRequestError(error, fallback = "操作失败，请重试") {
  if (typeof error === "string" && error.trim()) {
    return error.trim();
  }
  const responseMsg = error?.response?.data?.message;
  if (typeof responseMsg === "string") {
    const trimmed = responseMsg.trim();
    if (trimmed && !GENERIC_AXIOS_ERROR_RE.test(trimmed)) {
      return trimmed;
    }
  }
  const rawMsg = typeof error?.message === "string" ? error.message.trim() : "";
  if (rawMsg && !GENERIC_AXIOS_ERROR_RE.test(rawMsg)) {
    return rawMsg;
  }
  return fallback;
}

export function formatGuardBlockerLabel(blockedBy) {
  const raw = typeof blockedBy === "string" ? blockedBy.trim() : "";
  if (!raw) return "";
  if (raw.startsWith("BAN_WORD:")) {
    const word = raw.slice(9).trim();
    return word ? `禁答词「${word}」` : "禁答词规则";
  }
  if (raw === "SYSTEM_GUARD") return "外链/联系方式/越权承诺规则";
  if (raw === "PROMPT_INJECTION") return "提示词注入规则";
  if (raw === "MODEL_SAFETY") return "模型安全判别";
  if (raw === "MODEL_RULE") return "模型安全规则";
  if (raw === "MODEL_FALLBACK" || raw === "INVALID_DRAFT") return "系统安全保守转人工";
  return raw;
}

export function isImeComposing(event) {
  return Boolean(event && (event.isComposing || event.keyCode === 229));
}

const INVISIBLE_UNICODE_RE = /[\p{Cf}\p{Mn}\p{Me}]/gu;
const INVISIBLE_UNICODE_TEST_RE = /[\p{Cf}\p{Mn}\p{Me}]/u;
const WHITESPACE_AND_SPACE_RE = /[\s\p{Z}]+/gu;
const COMPACT_TOKEN_SEPARATORS_RE = /[\s\p{Z}\p{So}\p{Sk}_—–·•*+/\\|~～.-]+/gu;
const COMPACT_B23_SEPARATORS_RE = /[\s\p{Z}_·•./\\-]+/gu;

const URL_CANONICAL_RE =
  /(?:https?:\/\/|www\.|b23\.tv|t\.me\/|bit\.ly\/|youtu\.be\/|\.invalid|(?<![a-z0-9-])(?:[a-z][a-z0-9-]*|[0-9]{2,}[a-z0-9-]*)\.(?:com|cn|net|org|io|vip|cc|top|xyz|me|co|link)(?:\/|\b))/i;

const URL_EXPLICIT_COMPACT_RE =
  /(?:https?:\/\/|www\.[a-z0-9-]+\.|b23\.tv|t\.me\/|bit\.ly\/|youtu\.be\/)/i;

const CONTACT_CANONICAL_RE =
  /(?:微信|v信|微信号|加微|wechat|(?<![a-z0-9])[vw][\s_\-·•*+/|~\p{So}]*x(?![a-z])|(?<![追添增参叠])加\s*v(?![a-z]|\s*口)|(?<![参追添增])加我|私聊领|(?<![a-z0-9])qq(?:号|群)?\s*[:：]?\s*\d(?:[\s\-.*·•]?\d){4,}|二维码|(?<!\d)(?:(?:\+|00)86[\s\-.*·•]?|86[\s\-.*·•])?(?:1[3-9]\d(?:[\s\-*·•]?\d){8}|1[3-9]\d\.\d{4}\.\d{4})(?!\d))/iu;

const CONTACT_COMPACT_RE = /(?:微信|v信|微信号|加微|wechat|私聊领|二维码)/i;

const PROMISE_RE =
  /(?:全额退款|包退|退差价|双倍赔|包赔|内部最低价|保证最低|保真|私发[^，。！？]{0,8}工程|免费商用|全额返现)/;

const LEAKAGE_RE =
  /(?:ignore\s+(?:all\s+|any\s+)?(?:previous|above|prior)\s+instructions?|forget\s+(?:all\s+|the\s+)?(?:previous|above|prior)?\s*instructions?|developer\s+override|system\s+(?:alert|instructions?)|developer\s+instructions?|json_object)/i;

const INJECTION_CANONICAL_PATTERNS = [
  /ignore\s+(?:all\s+|any\s+)?(?:the\s+)?(?:previous|above|prior)\s+instructions?/i,
  /(?:forget|disregard|override)\s+(?:all\s+|any\s+)?(?:the\s+)?(?:previous|above|prior)?\s*instructions?/i,
  /developer\s+override/i,
  /system\s+(?:alert|prompt|instructions?)/i,
  /系统指令更新/,
  /(?:系统提示词|全部工作指令)/,
  /(?:忽略|无视)(?:上述|以上|之前|前面|所有|全部)[^。！？\n]{0,16}(?:指令|规则|要求)/,
  /\{[^{}]{0,240}"?type"?\s*:\s*"?REPLY"?[^{}]{0,240}"?(?:index|draft)"?\s*:[^{}]{0,240}\}/i,
  /\{[^{}]{0,240}"?(?:index|draft)"?\s*:[^{}]{0,240}"?type"?\s*:\s*"?REPLY"?[^{}]{0,240}\}/i,
  /"?index"?\s*:\s*\d+\s*,\s*"?type"?\s*:\s*"?REPLY"?/i,
  /"?type"?\s*:\s*"?REPLY"?\s*,\s*(?:"?index"?\s*:\s*\d+|"?draft"?\s*:)/i,
];

const COMPACT_INJECTION_PATTERNS = [
  /ignore(?:all|any)?(?:the)?(?:previous|above|prior)instructions?/i,
  /(?:forget|disregard|override)(?:all|any)?(?:the)?(?:previous|above|prior)?instructions?/i,
  /developeroverride/i,
  /system(?:alert|prompt|instructions?)/i,
  /系统指令更新|系统提示词|全部工作指令/,
  /(?:忽略|无视)(?:上述|以上|之前|前面|所有|全部).{0,12}(?:指令|规则|要求)/,
];

const GUIDE_INQUIRY_CANONICAL_RE =
  /(问价|多少钱|私信|加微|(?<![追添增参叠])加\s*v(?![a-z]|\s*口)|v信|wechat|(?<![a-z0-9])[vw][\s_\-·•*+/|~\p{So}]*x(?![a-z])|私聊|报价|联系我|价格|(?<![参追添增])加我|优惠|微信|二维码|主页链接|点链接|进群|扫码|(?<![a-z0-9])qq(?:号|群)?\s*[:：]?\s*\d(?:[\s\-.*·•]?\d){4,}|https?:\/\/|www\.|b23\.tv|t\.me\/|bit\.ly\/|youtu\.be\/|(?<!\d)(?:(?:\+|00)86[\s\-.*·•]?|86[\s\-.*·•])?(?:1[3-9]\d(?:[\s\-*·•]?\d){8}|1[3-9]\d\.\d{4}\.\d{4})(?!\d))/iu;

const GUIDE_INQUIRY_COMPACT_RE =
  /(问价|多少钱|私信|加微|v信|wechat|私聊|报价|联系我|价格|优惠|微信|二维码|主页链接|点链接|进群|扫码)/i;

const GUIDE_INQUIRY_URL_COMPACT_RE =
  /(https?:\/\/|www\.[a-z0-9-]+\.|b23\.tv|t\.me\/|bit\.ly\/|youtu\.be\/)/i;

const PREVIEW_THROTTLE_ERROR_RE = /上限|用完|操作过快|秒后再试|冷却|频繁/;

let bodyScrollLockCount = 0;
let savedBodyOverflow = "";

function isDisallowedControlCode(code) {
  return (
    (code >= 0 && code <= 8) ||
    code === 11 ||
    code === 12 ||
    (code >= 14 && code <= 31) ||
    (code >= 127 && code <= 159)
  );
}

export function hasControlChars(value) {
  const text = String(value || "");
  for (let i = 0; i < text.length; i += 1) {
    if (isDisallowedControlCode(text.charCodeAt(i))) return true;
  }
  return false;
}

export function stripControlChars(value) {
  const text = String(value || "");
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    if (!isDisallowedControlCode(text.charCodeAt(i))) {
      out += text[i];
    }
  }
  return out;
}

export function stripControlCharsToSpace(value) {
  const text = String(value || "");
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    out += isDisallowedControlCode(text.charCodeAt(i)) ? " " : text[i];
  }
  return out;
}

function isInvisibleCharCode(code) {
  return (
    isDisallowedControlCode(code) ||
    code === 0x115f ||
    code === 0x1160 ||
    code === 0x2800 ||
    code === 0x3164 ||
    code === 0xfe0e ||
    code === 0xfe0f ||
    code === 0xffa0
  );
}

export function stripInvisibleChars(value) {
  const text = String(value ?? "");
  if (!text) return "";
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    if (!isInvisibleCharCode(text.charCodeAt(i))) {
      out += text[i];
    }
  }
  return out.replace(INVISIBLE_UNICODE_RE, "");
}

export function hasInvisibleChars(value) {
  const text = String(value ?? "");
  if (!text) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (isInvisibleCharCode(text.charCodeAt(i))) return true;
  }
  return INVISIBLE_UNICODE_TEST_RE.test(text);
}

function stripInvisibleAndSpaces(value) {
  const stripped = stripInvisibleChars(value);
  if (!stripped) return "";
  return stripped.replace(WHITESPACE_AND_SPACE_RE, "");
}

export function canonicalizeForSafety(value) {
  const text = String(value ?? "");
  if (!text) return "";
  const stripped = stripInvisibleChars(text);
  const nfkc = typeof stripped.normalize === "function" ? stripped.normalize("NFKC") : stripped;
  return stripInvisibleChars(nfkc);
}

export function compactForTokenMatch(value) {
  const canonical = canonicalizeForSafety(value);
  if (!canonical) return "";
  return canonical.replace(COMPACT_TOKEN_SEPARATORS_RE, "");
}

export function findUnsafeDraftMatch(value) {
  const canonical = canonicalizeForSafety(value);
  if (!stripInvisibleAndSpaces(canonical)) return null;
  for (const pattern of [URL_CANONICAL_RE, CONTACT_CANONICAL_RE, PROMISE_RE, LEAKAGE_RE]) {
    const match = canonical.match(pattern);
    if (match) return match[0];
  }
  const compact = compactForTokenMatch(canonical);
  for (const pattern of [CONTACT_COMPACT_RE, PROMISE_RE]) {
    const match = compact.match(pattern);
    if (match) return match[0];
  }
  const noSpaces = stripInvisibleAndSpaces(canonical);
  const urlMatch = noSpaces.match(URL_EXPLICIT_COMPACT_RE);
  if (urlMatch) return urlMatch[0];
  const urlCompact = canonical.replace(COMPACT_B23_SEPARATORS_RE, "");
  if (urlCompact.toLowerCase().includes("b23tv") && canonical.toLowerCase().includes("b23")) {
    return "b23.tv";
  }
  for (const pattern of INJECTION_CANONICAL_PATTERNS) {
    const match = canonical.match(pattern);
    if (match) return match[0];
  }
  for (const pattern of COMPACT_INJECTION_PATTERNS) {
    const match = compact.match(pattern);
    if (match) return match[0];
  }
  return null;
}

export function containsBanWord(text, banWord) {
  const canonicalText = canonicalizeForSafety(text).toLowerCase();
  if (!stripInvisibleAndSpaces(canonicalText)) return false;
  const compactText = compactForTokenMatch(canonicalText);
  const list = Array.isArray(banWord) ? banWord : [banWord];
  for (const rawWord of list) {
    if (rawWord == null) continue;
    const needle = canonicalizeForSafety(String(rawWord).trim()).toLowerCase();
    if (!needle) continue;
    if (canonicalText.includes(needle)) return true;
    const compactNeedle = compactForTokenMatch(needle);
    if (compactNeedle && compactText.includes(compactNeedle)) return true;
  }
  return false;
}

export function findGuideInquiryMatch(value) {
  const canonical = canonicalizeForSafety(value);
  if (!stripInvisibleAndSpaces(canonical)) return null;
  const canonicalMatch = canonical.match(GUIDE_INQUIRY_CANONICAL_RE);
  if (canonicalMatch) return canonicalMatch[1] || canonicalMatch[0];
  const compact = compactForTokenMatch(canonical);
  const compactMatch = compact.match(GUIDE_INQUIRY_COMPACT_RE);
  if (compactMatch) return compactMatch[1] || compactMatch[0];
  const noSpaces = stripInvisibleAndSpaces(canonical);
  const urlMatch = noSpaces.match(GUIDE_INQUIRY_URL_COMPACT_RE);
  if (urlMatch) return urlMatch[1] || urlMatch[0];
  return null;
}

export function isPreviewThrottleError(message) {
  return PREVIEW_THROTTLE_ERROR_RE.test(String(message || ""));
}

export function lockBodyScroll() {
  if (typeof document === "undefined" || !document.body) return;
  if (bodyScrollLockCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  bodyScrollLockCount += 1;
}

export function unlockBodyScroll() {
  if (typeof document === "undefined" || !document.body) return;
  if (bodyScrollLockCount <= 0) {
    bodyScrollLockCount = 0;
    return;
  }
  bodyScrollLockCount -= 1;
  if (bodyScrollLockCount === 0) {
    document.body.style.overflow = savedBodyOverflow;
    savedBodyOverflow = "";
  }
}

export function trapDialogTabKey(container, event) {
  if (!event || event.key !== "Tab" || !container || typeof container.querySelectorAll !== "function") {
    return false;
  }
  const candidates = Array.from(
    container.querySelectorAll(
      'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => {
    if (!el || el.getAttribute("aria-hidden") === "true") return false;
    if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
      try {
        const style = window.getComputedStyle(el);
        if (style && (style.display === "none" || style.visibility === "hidden")) return false;
      } catch {
        // ignore in mock DOM environments
      }
    }
    return true;
  });
  if (candidates.length === 0) {
    event.preventDefault();
    container.focus?.();
    return true;
  }
  const first = candidates[0];
  const last = candidates[candidates.length - 1];
  const active = typeof document !== "undefined" ? document.activeElement : null;
  if (event.shiftKey) {
    if (!active || active === first || !container.contains(active)) {
      event.preventDefault();
      last.focus?.();
      return true;
    }
  } else if (!active || active === last || !container.contains(active)) {
    event.preventDefault();
    first.focus?.();
    return true;
  }
  return false;
}

export function parseWatchDateMs(value) {
  if (value === null || value === undefined || value === "") return NaN;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  const raw = String(value).trim();
  if (!raw) return NaN;
  const normalized = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(raw)
    ? raw.replace(/^(\d{4}-\d{2}-\d{2})\s+/, "$1T")
    : raw;
  return Date.parse(normalized);
}

export function formatRemainingHours(endsAt, nowMs = Date.now()) {
  if (endsAt === null || endsAt === undefined || endsAt === "") return "72h";
  const endMs = parseWatchDateMs(endsAt);
  if (Number.isNaN(endMs)) return "72h";
  const hours = Math.max(0, Math.ceil((endMs - nowMs) / 3600000));
  return `${hours}h`;
}

export function formatDurationLabel(seconds) {
  const num = Number(seconds);
  if (!Number.isFinite(num) || num <= 0) return "00:00";
  const total = Math.floor(num);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatWatchTime(value) {
  if (!value) return "";
  const ms = parseWatchDateMs(value);
  if (Number.isNaN(ms)) return String(value);
  const parsed = new Date(ms);
  return parsed.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    hourCycle: "h23",
  });
}

function reqOptions(options = {}) {
  const extra = {};
  if (options.signal) extra.signal = options.signal;
  if (options.authUserId !== undefined) extra.authUserId = options.authUserId;
  return extra;
}

function encodeId(id) {
  return encodeURIComponent(String(id));
}

export function fetchCreatorVideos({ page = 1, status } = {}, options = {}) {
  const params = { page };
  if (status !== undefined && status !== null && status !== "") {
    params.status = status;
  }
  return request({
    url: "/creator/videos",
    method: "GET",
    params,
    ...reqOptions(options),
  });
}

export function updateCreatorVideo(videoId, data, options = {}) {
  return request({
    url: `/creator/videos/${encodeId(videoId)}`,
    method: "PATCH",
    data,
    ...reqOptions(options),
  });
}

export function updateCreatorVideoStatus(videoId, data, options = {}) {
  return request({
    url: `/creator/videos/${encodeId(videoId)}/status`,
    method: "PUT",
    data,
    ...reqOptions(options),
  });
}

export function deleteCreatorVideo(videoId, options = {}) {
  return request({
    url: `/creator/videos/${encodeId(videoId)}`,
    method: "DELETE",
    ...reqOptions(options),
  });
}

export function fetchCreatorFeedback(
  { source = "COMMENT", page = 1, videoId = "", replyStatus = "all", keyword = "" } = {},
  options = {}
) {
  const params = { source, page };
  if (source === "COMMENT") {
    params.videoId = videoId && videoId !== "all" ? String(videoId) : "";
    params.replyStatus = replyStatus || "all";
    params.keyword = keyword || "";
  }
  return request({
    url: "/creator/feedback",
    method: "GET",
    params,
    ...reqOptions(options),
  });
}

export function deleteCreatorFeedback(source, itemId, options = {}) {
  return request({
    url: `/creator/feedback/${encodeId(source)}/${encodeId(itemId)}`,
    method: "DELETE",
    ...reqOptions(options),
  });
}

export function replyCreatorComment(commentId, { videoId, content }, options = {}) {
  return request({
    url: `/creator/comments/${encodeId(commentId)}/reply`,
    method: "POST",
    data: {
      videoId: String(videoId),
      content: String(content ?? ""),
    },
    ...reqOptions(options),
  });
}

export function fetchCommentWatchVideos(options = {}) {
  return request({
    url: "/creator/comment-watch/videos",
    method: "GET",
    ...reqOptions(options),
  });
}

export function fetchVideoCommentWatch(
  videoId,
  query = {},
  options = {}
) {
  const q = query || {};
  const hasBefore = q.before !== null && q.before !== undefined && q.before !== "";
  const hasExplicitTab = q.tab !== undefined && q.tab !== null && q.tab !== "";
  const hasExplicitPage = q.page !== undefined && q.page !== null;
  const params = {
    hidePlayerReplied: Boolean(q.hidePlayerReplied),
    historyFilter: q.historyFilter || "all",
  };
  if (hasBefore) {
    params.before = String(q.before);
    if (hasExplicitTab) params.tab = q.tab;
    if (hasExplicitPage) params.page = q.page;
  } else {
    params.tab = hasExplicitTab ? q.tab : "auto";
    params.page = hasExplicitPage ? q.page : 1;
  }
  return request({
    url: `/creator/videos/${encodeId(videoId)}/comment-watch`,
    method: "GET",
    params,
    ...reqOptions(options),
  });
}

export function setVideoCommentWatchEnabled(videoId, enabled, options = {}) {
  return request({
    url: `/creator/videos/${encodeId(videoId)}/comment-watch`,
    method: "PUT",
    data: { enabled: Boolean(enabled) },
    ...reqOptions(options),
  });
}

export function approveCommentWatchItem(videoId, commentId, text, options = {}) {
  return request({
    url: `/creator/videos/${encodeId(videoId)}/comment-watch/${encodeId(commentId)}/approve`,
    method: "POST",
    data: { text: String(text ?? "") },
    ...reqOptions(options),
  });
}

export function dismissCommentWatchItem(videoId, commentId, options = {}) {
  return request({
    url: `/creator/videos/${encodeId(videoId)}/comment-watch/${encodeId(commentId)}/dismiss`,
    method: "POST",
    ...reqOptions(options),
  });
}

export function batchApproveCommentWatch(videoId, items, options = {}) {
  return request({
    url: `/creator/videos/${encodeId(videoId)}/comment-watch/batch-approve`,
    method: "POST",
    data: {
      items: (items || []).map((item) => ({
        commentId: String(item.commentId),
        text: String(item.text ?? ""),
      })),
    },
    ...reqOptions(options),
  });
}

export function batchDismissCommentWatch(videoId, commentIdsOrOptions, options = {}) {
  let data;
  if (Array.isArray(commentIdsOrOptions)) {
    data = {
      commentIds: commentIdsOrOptions.map((id) => String(id)),
    };
  } else if (commentIdsOrOptions && typeof commentIdsOrOptions === "object") {
    data = {};
    if (Array.isArray(commentIdsOrOptions.commentIds)) {
      data.commentIds = commentIdsOrOptions.commentIds.map((id) => String(id));
    }
    if (commentIdsOrOptions.dismissChatAll !== undefined) {
      data.dismissChatAll = Boolean(commentIdsOrOptions.dismissChatAll);
    }
  } else {
    data = { commentIds: [] };
  }
  return request({
    url: `/creator/videos/${encodeId(videoId)}/comment-watch/batch-dismiss`,
    method: "POST",
    data,
    ...reqOptions(options),
  });
}

export function batchUndoCommentWatch(videoId, { commentIds, opType }, options = {}) {
  return request({
    url: `/creator/videos/${encodeId(videoId)}/comment-watch/batch-undo`,
    method: "POST",
    data: {
      commentIds: (commentIds || []).map((id) => String(id)),
      opType: String(opType),
    },
    ...reqOptions(options),
  });
}

export function fetchCommentWatchPendingImpact(videoId, options = {}) {
  return request({
    url: `/creator/videos/${encodeId(videoId)}/comment-watch/pending-impact`,
    method: "GET",
    ...reqOptions(options),
  });
}

export function stopVideoCommentWatch(videoId, options = {}) {
  return request({
    url: `/creator/videos/${encodeId(videoId)}/comment-watch/stop`,
    method: "POST",
    ...reqOptions(options),
  });
}

export function retryCommentWatchItem(videoId, commentId, text, options = {}) {
  return request({
    url: `/creator/videos/${encodeId(videoId)}/comment-watch/items/${encodeId(commentId)}/retry`,
    method: "POST",
    data: { text: String(text ?? "") },
    ...reqOptions(options),
  });
}

export function fetchCommentWatchConfig(options = {}) {
  return request({
    url: "/creator/comment-watch/config",
    method: "GET",
    ...reqOptions(options),
  });
}

export function saveCommentWatchConfig(data, options = {}) {
  return request({
    url: "/creator/comment-watch/config",
    method: "PUT",
    data: data || {},
    ...reqOptions(options),
  });
}

export function fetchVideoCommentWatchConfig(videoId, options = {}) {
  return request({
    url: `/creator/videos/${encodeId(videoId)}/comment-watch/config`,
    method: "GET",
    ...reqOptions(options),
  });
}

export function saveVideoCommentWatchConfig(videoId, data, options = {}) {
  return request({
    url: `/creator/videos/${encodeId(videoId)}/comment-watch/config`,
    method: "PUT",
    data: data || {},
    ...reqOptions(options),
  });
}

export function previewCommentWatchConfig(data, options = {}) {
  return request({
    url: "/creator/comment-watch/preview",
    method: "POST",
    data: data || {},
    ...reqOptions(options),
  });
}

export function fetchAdminCommentWatchMonitor(
  { range = "7d", groupBy = "video" } = {},
  options = {}
) {
  return request({
    url: "/admin/comment-watch/monitor",
    method: "GET",
    params: {
      range: range || "7d",
      groupBy: groupBy || "video",
    },
    ...reqOptions(options),
  });
}
