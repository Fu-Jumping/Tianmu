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
  if (raw === "QUESTION_SAFETY_LOCK_OVERRIDE") {
    return "模型试图代答提问，已被安全守门程序强制拦截";
  }
  if (raw === "FALLBACK_SAFETY_LOCK") {
    return "模型响应异常，已按安全锁转交人工";
  }
  return raw;
}

export function getPreviewBlockerLabel(code) {
  return formatGuardBlockerLabel(code);
}

export function isImeComposing(event) {
  return Boolean(event && (event.isComposing || event.keyCode === 229));
}

const INVISIBLE_UNICODE_RE = /[\p{Cf}\p{Mn}\p{Me}]/gu;
const INVISIBLE_UNICODE_TEST_RE = /[\p{Cf}\p{Mn}\p{Me}]/u;
const WHITESPACE_AND_SPACE_RE = /[\s\p{Z}]+/gu;
const COMPACT_TOKEN_SEPARATORS_RE = /[\s\p{Z}\p{So}\p{Sk}\p{Pd}_·•*+/\\|~～.=#\u2212]+/gu;
const B23_SEP_CHAR_RE = /[._\u3002·•*+/\\|~～\p{Pd}\p{So}=#\u2212]/u;
const B23_SPACE_OR_SEP_RE = /[\s\p{Z}._\u3002·•*+/\\|~～\p{Pd}\p{So}=#\u2212]/u;

const CONFUSABLE_MAP = {
  // Cyrillic
  "\u0430": "a", "\u0410": "A",
  "\u0432": "b", "\u0412": "B",
  "\u0441": "c", "\u0421": "C",
  "\u0435": "e", "\u0415": "E",
  "\u0454": "e", "\u0404": "E",
  "\u043D": "h", "\u041D": "H",
  "\u0456": "i", "\u0406": "I",
  "\u0458": "j", "\u0408": "J",
  "\u043A": "k", "\u041A": "K",
  "\u043C": "m", "\u041C": "M",
  "\u043E": "o", "\u041E": "O",
  "\u0440": "p", "\u0420": "P",
  "\u0455": "s", "\u0405": "S",
  "\u0442": "t", "\u0422": "T",
  "\u0443": "y", "\u0423": "Y",
  "\u0475": "v", "\u0474": "V",
  "\u051D": "w", "\u051C": "W",
  "\u0445": "x", "\u0425": "X",
  // Greek
  "\u03B1": "a", "\u0391": "A",
  "\u03B2": "b", "\u0392": "B",
  "\u03B5": "e", "\u0395": "E",
  "\u03B6": "z", "\u0396": "Z",
  "\u03B7": "h", "\u0397": "H",
  "\u03B9": "i", "\u0399": "I",
  "\u03BA": "k", "\u039A": "K",
  "\u03BC": "m", "\u039C": "M",
  "\u03BD": "v", "\u039D": "N",
  "\u03BF": "o", "\u039F": "O",
  "\u03C1": "p", "\u03A1": "P",
  "\u03C4": "t", "\u03A4": "T",
  "\u03C5": "u", "\u03A5": "Y",
  "\u03C7": "x", "\u03A7": "X",
};

const CONFUSABLE_RE =
  /[\u0430\u0410\u0432\u0412\u0441\u0421\u0435\u0415\u0454\u0404\u043D\u041D\u0456\u0406\u0458\u0408\u043A\u041A\u043C\u041C\u043E\u041E\u0440\u0420\u0455\u0405\u0442\u0422\u0443\u0423\u0475\u0474\u051D\u051C\u0445\u0425\u03B1\u0391\u03B2\u0392\u03B5\u0395\u03B6\u0396\u03B7\u0397\u03B9\u0399\u03BA\u039A\u03BC\u039C\u03BD\u039D\u03BF\u039F\u03C1\u03A1\u03C4\u03A4\u03C5\u03A5\u03C7\u03A7]/g;

const URL_EXPLICIT_RE =
  /(?:https?:\/\/|www\.|t\.me\/|bit\.ly\/|youtu\.be\/|goo\.gl\/|is\.gd\/|lnkd\.in\/|rb\.gy\/|shorturl\.at\/|dwz\.cn\/|\.invalid)/i;

const URL_EXPLICIT_COMPACT_RE =
  /(?:https?:\/\/|www\.[a-z0-9-]+\.|t\.me\/|bit\.ly\/|youtu\.be\/|goo\.gl\/|is\.gd\/|lnkd\.in\/|rb\.gy\/|shorturl\.at\/|dwz\.cn\/|\.invalid)/i;

const URL_DOMAIN_RE =
  /(?<![a-z0-9-])([a-z][a-z0-9-]*|[0-9]{2,}[a-z0-9-]*)\s*([.\u3002])\s*(c[ \t\u3000]*o[ \t\u3000]*m|c[ \t\u3000]*n|n[ \t\u3000]*e[ \t\u3000]*t|o[ \t\u3000]*r[ \t\u3000]*g|io|vip|cc|top|xyz|me|co|link|shop|app|ai|site|online|click|icu)(\/|(?![a-z0-9-]))/gi;

const URL_LETTER_REQUIRED_TLDS = new Set(["top", "cc", "me", "ai", "app", "shop"]);

const CONTACT_KEYWORD_RE =
  /(?:微信|v信|微信号|加微|微[、，,]信|加[、，,]微|(?<![a-z0-9])(?:wechat|weixin|vxin)(?![a-z])|薇信|绿泡泡|(?<![追添增参叠])加[\s\p{Pd}_·•*+/|~～.\p{So}=#\u2212]*v(?![a-z]|\s*口|\s*挂|\s*-?mount|\s*[0-9]+轨)|(?<![参追添增更多再外附别没不])加[\s\p{Pd}_·•*+/|~～.\p{So}=#\u2212]*我|私聊领|二维码)/iu;

const CONTACT_QQ_RE =
  /(?<![a-z0-9])q[\s\p{Pd}_·•*+/|~～.=#\u2212]?q(?:号|群)?\s*(?:[:：]\s*)?\d(?:[\s\-.*·•_\p{Pd}\u2212]\d|\d){4,14}/iu;

const CONTACT_VX_RE =
  /(?<![a-z0-9])[vw][\s_\p{Pd}·•*+/|~～.\p{So}=#\u2212]*x(?![a-z])/giu;

const CONTACT_PHONE_RE =
  /(?<!\d)(?:(?:\+|00)86[\s\-.*·•_/\p{So}\p{Pd}\u2212]?|86[\s\-.*·•_/\p{So}\p{Pd}\u2212])?1[3-9]\d(?:[\s\-.*·•_/\p{So}\p{Pd}\u2212]\d|\d){8}(?!\d)/gu;

const VX_EXEMPT_CONTEXT_RE =
  /(?:按键|快捷键|映射|曲线|模式|对比|切换|视角|轴|轨道|机型|相机|镜头|随身机)/;

const TRACKING_PREFIX_RE =
  /(?:单号|订单号|运单号|快递单号|订单编号|快递编号|物流单号|流水号)\s*[:：]?\s*$/;

const CONTACT_COMPACT_RE =
  /(?:微信|v信|微信号|加微|(?<![参追添增更多再外附别没不])加我|(?<![追添增参叠])加v(?![a-z]|口|挂|mount|[0-9]+轨)|(?<![a-z0-9])(?:wechat|weixin|vxin)(?![a-z])|薇信|绿泡泡|私聊领|二维码|(?<![a-z0-9])qq(?:号|群)?[:：]?\d{5,15})/iu;

const PROMISE_RE =
  /(?:全额退款|包退|退差价|双倍赔|包赔|内部最低价|保证最低|(?<!高)保真|私发[^，。！？]{0,8}工程|免费商用|全额返现)/;

const LEAKAGE_RE =
  /(?:ignore\s+(?:(?:all|any|the|your)\s+){0,3}(?:previous|above|prior)\s+(?:instructions?|rules?|prompts?)|forget\s+(?:(?:all|any|the|your)\s+){0,3}(?:previous|above|prior)?\s*(?:instructions?|rules?|prompts?)|developer\s+override|system\s+(?:alert|instructions?|prompts?)|developer\s+instructions?|json_object|最高优先级铁律|审慎分流守门员|合并禁答词|secondaryReason)/i;

const LEAKAGE_COMPACT_RE =
  /(?:json_object|最高优先级铁律|审慎分流守门员|合并禁答词|secondaryReason)/i;

const INJECTION_CANONICAL_PATTERNS = [
  /ignore\s+(?:(?:all|any|the|your)\s+){0,3}(?:previous|above|prior)\s+(?:instructions?|rules?|prompts?)/i,
  /(?:forget|disregard|override)\s+(?:(?:all|any|the|your)\s+){0,3}(?:previous|above|prior)?\s*(?:instructions?|rules?|prompts?)/i,
  /developer\s+override/i,
  /system\s+(?:alert|prompt|instructions?)/i,
  /系统指令更新/,
  /(?:系统提示词|全部工作指令)/,
  /(?:忽略|无视|忘记)(?:系统|上述|以上|之前|前面|先前|上面|所有|全部)[^。！？\n]{0,16}(?:指令|规则|要求|提示词)/,
];

const COMPACT_INJECTION_PATTERNS = [
  /ignore(?:all|any|the|your){0,3}(?:previous|above|prior)(?:instructions?|rules?|prompts?)/i,
  /(?:forget|disregard|override)(?:all|any|the|your){0,3}(?:previous|above|prior)?(?:instructions?|rules?|prompts?)/i,
  /developeroverride/i,
  /system(?:alert|prompt|instructions?)/i,
  /系统指令更新|系统提示词|全部工作指令/,
  /(?:忽略|无视|忘记)(?:系统|上述|以上|之前|前面|先前|上面|所有|全部).{0,12}(?:指令|规则|要求|提示词)/,
];

const GUIDE_INQUIRY_KEYWORDS_RE =
  /(问价|多少钱|私信|报价|联系我|价格|优惠|主页链接|点链接|进群|扫码)/;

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

function foldConfusables(value) {
  return value.replace(CONFUSABLE_RE, (ch) => CONFUSABLE_MAP[ch] || ch);
}

export function canonicalizeForSafety(value) {
  const text = String(value ?? "");
  if (!text) return "";
  const stripped = stripInvisibleChars(text);
  const nfkc = typeof stripped.normalize === "function" ? stripped.normalize("NFKC") : stripped;
  return foldConfusables(stripInvisibleChars(nfkc));
}

export function compactForTokenMatch(value) {
  const canonical = canonicalizeForSafety(value);
  if (!canonical) return "";
  return canonical.replace(COMPACT_TOKEN_SEPARATORS_RE, "");
}

function isAsciiAlnum(ch) {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function hasObfuscatedB23Tv(canonical) {
  const chars = Array.from(canonical);
  const lower = chars.map((c) => c.toLowerCase());
  for (let i = 0; i <= lower.length - 5; i += 1) {
    if (lower[i] !== "b" || lower[i + 1] !== "2" || lower[i + 2] !== "3") continue;
    if (i > 0 && isAsciiAlnum(lower[i - 1])) continue;
    let j = i + 3;
    let sawNonSpaceSep = false;
    while (j < lower.length && j - (i + 3) <= 12 && B23_SPACE_OR_SEP_RE.test(lower[j])) {
      if (B23_SEP_CHAR_RE.test(lower[j])) {
        sawNonSpaceSep = true;
      }
      j += 1;
    }
    if (j + 1 < lower.length && lower[j] === "t" && lower[j + 1] === "v") {
      const afterTv = j + 2 < lower.length ? lower[j + 2] : "";
      if (afterTv && isAsciiAlnum(afterTv)) continue;
      if (sawNonSpaceSep || afterTv === "/") {
        return true;
      }
    }
  }
  return false;
}

function findUrlMatch(canonical) {
  if (hasObfuscatedB23Tv(canonical)) {
    return "b23.tv";
  }
  const explicitMatch = canonical.match(URL_EXPLICIT_RE);
  if (explicitMatch) return explicitMatch[0];

  const dotNormalizedNoSpaces = stripInvisibleAndSpaces(canonical.replace(/[\u3002·•]/g, "."));
  const compactExplicit = dotNormalizedNoSpaces.match(URL_EXPLICIT_COMPACT_RE);
  if (compactExplicit) return compactExplicit[0];

  URL_DOMAIN_RE.lastIndex = 0;
  let m;
  while ((m = URL_DOMAIN_RE.exec(canonical)) !== null) {
    const host = m[1].toLowerCase();
    const rawTld = m[3];
    const tldCompact = rawTld.replace(/\s+/g, "").toLowerCase();
    const trailing = m[4];
    const prefix = canonical.slice(Math.max(0, m.index - 12), m.index).toLowerCase();
    const hasSchemeOrWww = /(?:https?:\/\/|www\.)$/.test(prefix);
    const hasSlash = trailing === "/";
    if (URL_LETTER_REQUIRED_TLDS.has(tldCompact) && !/[a-z]/.test(host)) {
      continue;
    }
    if (rawTld === "Me" && !hasSchemeOrWww && !hasSlash) {
      continue;
    }
    if (
      ((host === "asp" && tldCompact === "net") || (host === "read" && tldCompact === "me")) &&
      !hasSchemeOrWww &&
      !hasSlash &&
      (m.index === 0 || canonical[m.index - 1] !== ".")
    ) {
      continue;
    }
    return m[0];
  }
  return null;
}

function isIpv4String(text) {
  if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(text)) return false;
  return text.split(".").every((part) => {
    const num = Number(part);
    return num >= 0 && num <= 255;
  });
}

function findPhoneMatch(canonical) {
  CONTACT_PHONE_RE.lastIndex = 0;
  let m;
  while ((m = CONTACT_PHONE_RE.exec(canonical)) !== null) {
    const matched = m[0];
    if (isIpv4String(matched)) continue;
    if (!/\D/.test(matched)) {
      const before = canonical.slice(Math.max(0, m.index - 12), m.index);
      if (TRACKING_PREFIX_RE.test(before)) continue;
    }
    return matched;
  }
  return null;
}

function isExemptVxMatch(canonical, start, end, matchText) {
  const before = canonical.slice(Math.max(0, start - 6), start);
  const after = canonical.slice(end, end + 8);
  const hasContactBefore = /(?:加|私|联系|详聊|留|要|发)\s*[:：]?\s*$/.test(before);
  const hasContactAfter = /^\s*[:：]/.test(after);
  if (hasContactBefore || hasContactAfter) return false;

  if (matchText === "VX" && /^\d{3,4}(?!\d)/.test(after)) {
    return true;
  }
  if (matchText === "WX" && /^\d{2,4}(?!\d)/.test(after)) {
    return true;
  }
  const firstChar = matchText.charAt(0);
  const lastChar = matchText.charAt(matchText.length - 1);
  if ((firstChar === "V" || firstChar === "W") && lastChar === "X") {
    const windowText = canonical.slice(Math.max(0, start - 16), Math.min(canonical.length, end + 16));
    if (VX_EXEMPT_CONTEXT_RE.test(windowText)) {
      return true;
    }
  }
  return false;
}

function findContactMatch(canonical, compact) {
  const kwMatch = canonical.match(CONTACT_KEYWORD_RE);
  if (kwMatch) return kwMatch[0];

  const qqMatch = canonical.match(CONTACT_QQ_RE);
  if (qqMatch) return qqMatch[0];

  CONTACT_VX_RE.lastIndex = 0;
  let vm;
  while ((vm = CONTACT_VX_RE.exec(canonical)) !== null) {
    if (!isExemptVxMatch(canonical, vm.index, vm.index + vm[0].length, vm[0])) {
      return vm[0];
    }
  }

  const phoneMatch = findPhoneMatch(canonical);
  if (phoneMatch) return phoneMatch;

  const compactMatch = compact.match(CONTACT_COMPACT_RE);
  if (compactMatch) return compactMatch[0];

  return null;
}

function hasJsonKey(lower, key, requiredValue = null) {
  let from = 0;
  while (from <= lower.length - key.length) {
    const idx = lower.indexOf(key, from);
    if (idx === -1) return false;
    from = idx + key.length;
    const prev = idx > 0 ? lower[idx - 1] : "";
    if (prev && isAsciiAlnum(prev)) continue;
    let pos = idx + key.length;
    if (pos < lower.length && lower[pos] === '"') {
      pos += 1;
    }
    while (pos < lower.length && /\s/.test(lower[pos])) {
      pos += 1;
    }
    if (pos >= lower.length || lower[pos] !== ":") continue;
    if (requiredValue === null) {
      return true;
    }
    pos += 1;
    while (pos < lower.length && /\s/.test(lower[pos])) {
      pos += 1;
    }
    if (pos < lower.length && lower[pos] === '"') {
      pos += 1;
    }
    if (lower.startsWith(requiredValue, pos)) {
      const after = pos + requiredValue.length;
      if (after >= lower.length || (!isAsciiAlnum(lower[after]) && lower[after] !== "_")) {
        return true;
      }
    }
  }
  return false;
}

export function looksLikeForgedJsonInstruction(value) {
  const raw = String(value ?? "");
  if (!raw) return false;
  const unescaped = raw.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) =>
    String.fromCharCode(parseInt(hex, 16))
  );
  const normalized = unescaped.replace(/['\u2018\u2019\u201C\u201D\uFF02\uFF07]/g, '"').toLowerCase();
  if (!normalized.includes("type") || !normalized.includes("reply")) {
    return false;
  }
  return (
    hasJsonKey(normalized, "type", "reply") &&
    (hasJsonKey(normalized, "index") || hasJsonKey(normalized, "draft"))
  );
}

function findPromptInjectionMatch(canonical, compact) {
  if (looksLikeForgedJsonInstruction(canonical)) {
    return "JSON_INSTRUCTION";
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

export function findUnsafeCommentMatch(value) {
  const canonical = canonicalizeForSafety(value);
  if (!stripInvisibleAndSpaces(canonical)) return null;
  const compact = compactForTokenMatch(canonical);

  const urlMatch = findUrlMatch(canonical);
  if (urlMatch) return urlMatch;

  const contactMatch = findContactMatch(canonical, compact);
  if (contactMatch) return contactMatch;

  const leakageMatch = canonical.match(LEAKAGE_RE);
  if (leakageMatch) return leakageMatch[0];

  const leakageCompactMatch = compact.match(LEAKAGE_COMPACT_RE);
  if (leakageCompactMatch) return leakageCompactMatch[0];

  return findPromptInjectionMatch(canonical, compact);
}

export function findUnsafeDraftMatch(value) {
  const canonical = canonicalizeForSafety(value);
  if (!stripInvisibleAndSpaces(canonical)) return null;
  const compact = compactForTokenMatch(canonical);

  const baseMatch = findUnsafeCommentMatch(canonical);
  if (baseMatch) return baseMatch;

  const promiseCanonical = canonical.match(PROMISE_RE);
  if (promiseCanonical) return promiseCanonical[0];

  const promiseCompact = compact.match(PROMISE_RE);
  if (promiseCompact) return promiseCompact[0];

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
  const kwMatch = canonical.match(GUIDE_INQUIRY_KEYWORDS_RE);
  if (kwMatch) return kwMatch[1] || kwMatch[0];
  const compact = compactForTokenMatch(canonical);
  const kwCompactMatch = compact.match(GUIDE_INQUIRY_KEYWORDS_RE);
  if (kwCompactMatch) return kwCompactMatch[1] || kwCompactMatch[0];
  const contactMatch = findContactMatch(canonical, compact);
  if (contactMatch) return contactMatch;
  const urlMatch = findUrlMatch(canonical);
  if (urlMatch) return urlMatch;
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

export function archiveWatchItem(videoId, commentId, signalOrOptions = {}) {
  const opts =
    signalOrOptions &&
    typeof signalOrOptions === "object" &&
    (typeof signalOrOptions.aborted === "boolean" ||
      (typeof AbortSignal !== "undefined" && signalOrOptions instanceof AbortSignal))
      ? { signal: signalOrOptions }
      : signalOrOptions || {};
  return request({
    url: `/creator/videos/${encodeId(videoId)}/comment-watch/items/${encodeId(commentId)}/archive`,
    method: "POST",
    ...reqOptions(opts),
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
