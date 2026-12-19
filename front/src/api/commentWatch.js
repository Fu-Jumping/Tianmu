import request from "@/lib/request";

export const WATCH_UPDATED_EVENT = "echoframe:watch-updated";
const WATCH_UPDATED_CHANNEL = "echoframe:comment-watch";
const WATCH_UPDATED_STORAGE_KEY = "echoframe:comment-watch-updated";
const TAB_INSTANCE_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
let storageNotifySeq = 0;
const GENERIC_AXIOS_ERROR_RE = /^(Network Error|Request failed with status code \d+|timeout of \d+ms exceeded|\[object [^\]]+\])$/i;

export function notifyCommentWatchUpdated(topic = "queue") {
  const normalizedTopic = typeof topic === "string" && topic ? topic : "queue";
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent(WATCH_UPDATED_EVENT, { detail: { topic: normalizedTopic } }));
  }
  let broadcastSent = false;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const ch = new BroadcastChannel(WATCH_UPDATED_CHANNEL);
      try {
        ch.postMessage({ ts: Date.now(), senderId: TAB_INSTANCE_ID, topic: normalizedTopic });
        broadcastSent = true;
      } finally {
        try {
          ch.close();
        } catch {
          // ignore close error
        }
      }
    } catch {
      // fall through to localStorage fallback
    }
  }
  try {
    if (!broadcastSent && typeof localStorage !== "undefined") {
      localStorage.setItem(
        WATCH_UPDATED_STORAGE_KEY,
        `${Date.now()}-${++storageNotifySeq}-${TAB_INSTANCE_ID}-${normalizedTopic}`
      );
    }
  } catch {
    // ignore storage quota/privacy restrictions
  }
}

export function subscribeCommentWatchUpdates(handler, options = {}) {
  if (typeof handler !== "function") return () => {};
  const allowedTopics = Array.isArray(options?.topics) && options.topics.length > 0
    ? new Set(options.topics)
    : null;
  const dispatch = (topic) => {
    const t = typeof topic === "string" && topic ? topic : "queue";
    if (allowedTopics && !allowedTopics.has(t)) return;
    handler(t);
  };
  const onEvent = (event) => dispatch(event?.detail?.topic);
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener(WATCH_UPDATED_EVENT, onEvent);
  }
  let channel = null;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(WATCH_UPDATED_CHANNEL);
      channel.onmessage = (event) => {
        if (event?.data?.senderId === TAB_INSTANCE_ID) return;
        dispatch(event?.data?.topic);
      };
    } catch {
      channel = null;
    }
  }
  const onStorage = (event) => {
    if (event && event.key === WATCH_UPDATED_STORAGE_KEY) {
      const raw = typeof event.newValue === "string" ? event.newValue : "";
      if (!raw) return;
      const parts = raw.split("-");
      const maybeTopic = parts.length >= 4 ? parts[parts.length - 1] : "queue";
      dispatch(maybeTopic);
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
const COMPACT_TOKEN_SEPARATORS_RE = /[\s\p{Z}\p{So}\p{Sk}\p{Pd}_·•*+/\\|~～.=#\u2212,，、。:：[\]()（）【】]+/gu;
const COMPACT_CLAUSE_SEPARATORS_RE = /[\s\p{Z}\p{So}\p{Sk}\p{Pd}_·•*+/\\|~～.=#\u2212、:：[\]()（）【】]+/gu;
const B23_SEP_CHAR_RE = /[.*\u3002·•\u2027\u22C5\u2219\u06D4_+/\\|~～{}<>\p{Pd}\p{So}\p{Sk}=#\u2212]/u;
const B23_SPACE_OR_SEP_RE = /[\s\p{Z}.*\u3002·•\u2027\u22C5\u2219\u06D4_+/\\|~～{}<>\p{Pd}\p{So}\p{Sk}=#\u2212]/u;
const SAFETY_NOISE_RE = /[\p{Mc}\u{1F3FB}-\u{1F3FF}]/gu;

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
  "\u04BB": "h", "\u04BA": "H",
  "\u051B": "q", "\u051A": "Q",
  "\u03F2": "c", "\u03F9": "C",
  "\u0261": "g",
  "\u0585": "o", "\u0555": "O",
  "\u04CF": "l", "\u04C0": "I",
  "\u0501": "d", "\u0500": "D",
  "\u0131": "i",
  "\u1D04": "c", "\u1D0F": "o", "\u1D0D": "m",
  "\u0251": "a", "\u1D20": "v",
  // Greek
  "\u03B1": "a", "\u0391": "A",
  "\u03B2": "b", "\u0392": "B",
  "\u03B5": "e", "\u0395": "E",
  "\u03B6": "z", "\u0396": "Z",
  "\u03B7": "n", "\u0397": "H",
  "\u03B9": "i", "\u0399": "I",
  "\u03BA": "k", "\u039A": "K",
  "\u03BC": "u", "\u039C": "M",
  "\u03BD": "v", "\u039D": "N",
  "\u03BF": "o", "\u039F": "O",
  "\u03C1": "p", "\u03A1": "P",
  "\u03C4": "t", "\u03A4": "T",
  "\u03C5": "u", "\u03A5": "Y",
  "\u03C7": "x", "\u03A7": "X",
};

const CONFUSABLE_RE =
  /[\u0430\u0410\u0432\u0412\u0441\u0421\u0435\u0415\u0454\u0404\u043D\u041D\u0456\u0406\u0458\u0408\u043A\u041A\u043C\u041C\u043E\u041E\u0440\u0420\u0455\u0405\u0442\u0422\u0443\u0423\u0475\u0474\u051D\u051C\u0445\u0425\u04BB\u04BA\u051B\u051A\u03F2\u03F9\u0261\u0585\u0555\u04CF\u04C0\u0501\u0500\u0131\u1D04\u1D0F\u1D0D\u0251\u1D20\u03B1\u0391\u03B2\u0392\u03B5\u0395\u03B6\u0396\u03B7\u0397\u03B9\u0399\u03BA\u039A\u03BC\u039C\u03BD\u039D\u03BF\u039F\u03C1\u03A1\u03C4\u03A4\u03C5\u03A5\u03C7\u03A7]/g;

const URL_EXPLICIT_RE =
  /(?:hxxps?:\/\/|https?:\/\/|tg:\/\/|(?<![a-z0-9])www\.[a-z0-9-]+|goo\.gl\/|is\.gd\/|lnkd\.in\/|rb\.gy\/|shorturl\.at\/|dwz\.cn\/|linktr\.ee\/|t\.ly\/|cutt\.ly\/|forms\.gle\/|pages\.dev\/|notion\.so\/|(?<![a-z0-9])discord\.gg(?![a-z0-9-])|(?<![a-z0-9])bit\.ly(?![a-z0-9-])|(?<![a-z0-9])youtu\.be(?![a-z0-9-])|t\.me\/|b23\.tv|(?<![a-z0-9-])[a-z0-9-]+\.invalid\/)/i;

const URL_DEFANGED_DOT_RE =
  /\[\s*[.。·•\u30FB\u2027\u22C5\u2219\u06D4]\s*\]|\(\s*[.。·•\u30FB\u2027\u22C5\u2219\u06D4]\s*\)|【\s*[.。·•\u30FB\u2027\u22C5\u2219\u06D4]\s*】|\{\s*[.。·•\u30FB\u2027\u22C5\u2219\u06D4]\s*\}|<\s*[.。·•\u30FB\u2027\u22C5\u2219\u06D4]\s*>/g;
const MATH_T_ME_CONTEXT_RE = /(?:=|公式|速度|方程|物理|计算|动量|能量|质量)/;
const MATH_T_ME_EXPR_RE =
  /(?<![a-z0-9])t[ \t]+\*[ \t]+me[ \t]*\/[ \t]*(?:\d{1,3}(?:\.\d+)?|[a-z](?![a-z0-9_]))(?![a-z0-9_/?&#=]|[.。·•\u30FB\u2027\u22C5\u2219\u06D4][a-z]|\[[ \t]*[.。·•\u30FB\u2027\u22C5\u2219\u06D4]|[ \t]*\*[ \t]*(?:com|cn|net|org|io|vip|cc|top|xyz|me|co|link|shop|app|ai|site|online|click|icu)(?![a-z0-9-]))/gi;

const URL_ASTERISK_DOMAIN_RE =
  /(?:(?<![a-z0-9-])[a-z0-9-]+[ \t]*\*[ \t]*(?:com|cn|net|org|io|vip|cc|top|xyz|me|co|link|shop|app|ai|site|online|click|icu)\/|(?<![a-z0-9-])(?:[a-z][a-z0-9-]+|[0-9][0-9a-z][a-z0-9-]*)[ \t]*\*[ \t]*(?:com|cn|net|org|xyz|vip|shop|site|online|click|icu)(?![a-z0-9-]))/i;

const URL_SHORTENER_OBFUSCATED_RE =
  /(?<![a-z0-9])(?:t\s*[.。·•*]\s*me|wa(?:\s*[.。·•*]\s*|\s+)me|bit\s*[.。·•*]\s*ly|youtu\s*[.。·•*]\s*be|goo\s*[.。·•*]\s*gl|is\s*[.。·•*]\s*gd|lnkd\s*[.。·•*]\s*in|rb\s*[.。·•*]\s*gy|shorturl\s*[.。·•*]\s*at|discord\s*[.。·•*]\s*gg)\s*\//i;

const URL_EXPLICIT_COMPACT_RE =
  /(?:hxxps?:\/\/|https?:\/\/|tg:\/\/|(?<![a-z0-9])www\.[a-z0-9-]+\.|(?<![a-z0-9])(?:goo\.gl\/|is\.gd\/|lnkd\.in\/|rb\.gy\/|shorturl\.at\/|dwz\.cn\/|linktr\.ee\/|t\.ly\/|cutt\.ly\/|forms\.gle\/|pages\.dev\/|notion\.so\/|b23\.tv|t\.me\/)|(?<![a-z0-9])(?:discord\.gg|bit\.ly|youtu\.be)(?![a-z0-9-])|(?<![a-z0-9-])[a-z0-9-]+\.invalid\/)/i;

const URL_DOMAIN_RE =
  /(?<![a-z0-9-])([a-z][a-z0-9-]*|[0-9][0-9a-z][a-z0-9-]*)\.(com|cn|net|org|io|vip|cc|top|xyz|me|co|link|shop|app|ai|site|online|click|icu)(\/|(?![a-z0-9-]))/gi;

const URL_SPACED_DOT_DOMAIN_RE =
  /(?<![a-z0-9-])([a-z][a-z0-9-]*|[0-9][0-9a-z][a-z0-9-]*)[ \t\r\n]+\.[ \t\r\n]*(com|cn|net|org|io|vip|cc|top|xyz|me|co|link|shop|app|ai|site|online|click|icu)(\/|(?![a-z0-9-]))/gi;

const URL_DOT_AFTER_SPACE_RE =
  /(?<![a-z0-9-])([a-z][a-z0-9-]*|[0-9][0-9a-z][a-z0-9-]*)\.[ \t\r\n]+(com|cn|net|org|io|vip|cc|top|xyz|me|co|link|shop|app|ai|site|online|click|icu)(\/|(?![a-z0-9-]))/gi;

const URL_SPACED_TLD_RE =
  /(?<![a-z0-9-])([a-z][a-z0-9-]*|[0-9][0-9a-z][a-z0-9-]*)\s*\.\s*(c\s*o\s*m|c\s*n|n\s*e\s*t|o\s*r\s*g|x\s*y\s*z|s\s*h\s*o\s*p|a\s*p\s*p|s\s*i\s*t\s*e|c\s*l\s*i\s*c\s*k|i\s*c\s*u|l\s*i\s*n\s*k|v\s*i\s*p|o\s*n\s*l\s*i\s*n\s*e|t\s*o\s*p|c\s*c|i\s*o|m\s*e|c\s*o|a\s*i|i\s*n\s*v\s*a\s*l\s*i\s*d)(\/|(?![a-z0-9-]))/gi;

const URL_LETTER_REQUIRED_TLDS = new Set(["top", "cc", "me", "ai", "app", "shop"]);
const CHINESE_SENTENCE_BOUNDARY_TLDS = new Set(["ai"]);
const CHINESE_PERIOD_ACRONYM_TLDS = new Set(["net", "cn", "org", "ai"]);
const ENGLISH_WORD_TLDS = new Set(["top", "me", "ai", "app", "shop", "site", "link", "online", "click", "net", "co", "io"]);
const METHOD_CALL_TLDS = new Set(["click", "top", "link", "online", "site", "app", "io", "net"]);
const URL_EXEMPT_DOMAINS = new Set([
  "asp.net", "read.me", "java.io", "java.net", "system.io", "scipy.io",
  "vec3.xyz", "vec4.xyz", "color.xyz", "margin.top", "padding.top", "border.top",
  "navigator.online", "window.top", "pos.xyz", "normal.xyz", "uv.xyz",
  "logo.ai", "main.cc", "xcode.app",
]);
const LOWERCASE_WORD_AFTER_RE = /^\s+[a-z]{2,}/;
const PROSE_AFTER_DOT_SPACE_RE = /^(?:\s+[a-zA-Z]|[\u4e00-\u9fff]|\s+[\u4e00-\u9fff]|[,!！，；;](?:\s|$))/;
const LOWERCASE_ASCII_HOST_RE = /^[A-Za-z][a-z]{2,}$/;

const CONTACT_KEYWORD_RE =
  /(?:微信|v[、，,。]?信|微信号|加微|微[:：[\]()（）【】、，,。]信|加[、，,。]微|(?<![a-z0-9])(?:wechat|weixin|vxin)(?![a-z])|薇[、，,。]?信|绿[、，,。]?泡[、，,。]?泡|(?<![一追增参叠])加[\s\p{Pd}_·•*+/|~～、\p{So}=#\u2212]*v(?![a-z]|\s*口|\s*挂|\s*-?mount|\s*[0-9]+轨)|(?<![一参追增更多外附别没不])加[\s\p{Pd}_·•*+/|~～、.\p{So}=#\u2212]*我|私[、，,。]?聊[、，,。]?领|(?<![衣纽折按卡])扣扣(?![子眼掉紧着动])|扣群|企鹅号|(?<![a-z0-9])(?:tg|telegram)(?:\s*[:：]\s*|\s+)@[a-z0-9_]{4,}|二[、，,。]?维[、，,。]?码)/iu;

const EMAIL_RE =
  /(?<![a-z0-9._%+-])[a-z0-9._%+-]+@[a-z0-9-]+\.[a-z]{2,}(?![a-z0-9-])/i;

const CONTACT_QQ_RE =
  /(?<![a-z0-9])q(?:[\s\p{Pd}_·•*+/|~～、，,.。=#\u2212]?q(?:群号|号码|号|群)?|(?:群号|号码|号|群))\s*(?:[:：是为]\s*)?[[\]()（）【】]?\s*\d(?:[\s\-.*·•_、，,\p{Pd}\u2212]?\d){4,14}/iu;

const CONTACT_VX_RE =
  /(?<![a-z0-9])[vw][\s_\p{Pd}·•*+/|~～:：[\]()（）【】、，,。.\p{So}\p{Sk}=#\u2212]*x(?![a-z])/giu;

const CONTACT_PHONE_RE =
  /(?<!\d)(?:(?:\+|00)86[\s\-.*·•_/\p{Pd}\u2212]?|86[\s\-.*·•_/\p{Pd}\u2212])?1(?:[\s\-.*。·•_/|~+=#:：;；、，,()（）[\]【】\p{Pd}\u2212\p{So}\p{Sk}]{0,4}[3-9])(?:[\s\-.*。·•_/|~+=#:：;；、，,()（）[\]【】\p{Pd}\u2212\p{So}\p{Sk}]{0,4}\d)(?:[\s\-.*。·•_/|~+=#:：;；、，,()（）[\]【】\p{Pd}\u2212\p{So}\p{Sk}]{0,4}\d){8}(?!\d)/gu;

const VX_HANDLE_AFTER_RE = /^\s*[a-z0-9_-]{4,}/i;
const KEY_CURVE_TOKEN_RE = /^[VWvw][/\-\u2013\u2014\s、，,·•][Xx]$/;
const KEY_CURVE_CONTEXT_RE = /(?:按键|快捷键|映射|曲线|模式|对比|切换|视角|轴|轨道)/;
const PHYSICS_VX_TOKEN_RE = /^[VvWw][\s_*·•=,]?[xX]$/;
const PHYSICS_VX_CONTEXT_RE = /(?:分量|速度|公式|坐标|向量|方程|线性回归|全连接|神经网络|梯度|矩阵|权重|偏置|\+\s*b|\/t)/;

const WX_API_SUFFIX_RE =
  /^\.(?:request|login|navigate(?:To|Back|ToMiniProgram)?|redirectTo|switchTab|reLaunch|showToast|showModal|showLoading|hideLoading|setStorage(?:Sync)?|getStorage(?:Sync|Info|InfoSync)?|getSystemInfo(?:Sync)?|chooseImage|uploadFile|downloadFile|cloud|config|ready)\b/i;

const BROWSER_VERSION_RE = /^\d{1,3}\.(?:0|[1-9]\d?)\.\d{3,5}\.\d{1,4}$/;
const DECIMAL_MULTI_EXEMPTION_RE = /^\d{1,5}\.\d{1,2}(?:[、，,]\s*\d{1,6}(?:\.\d{1,2})?)+$/;
const DECIMAL_CONTACT_CUE_RE = /(?:手机号|手机[:：是为\s]|电话|致电|联系|同号|拨打|私聊|私信|私我|找我|\btel\b|vx|wx|加微|私微|微信|微[:：号]|(?<![稍轻细略])微\s+\d|加扣|扣扣|扣号|扣群|扣[:：]|(?<![折抵扣])扣\s+\d)/i;
const DECIMAL_MEASURE_CONTEXT_RE =
  /(?:金额|价格|售价|花费|预算|总价|体重|身高|三围|尺寸|重量|长度|宽度|厚度|实测|(?<!模)块|克|%|℃|(?<!百)度|寸|(?<=\d)\s*(?:kg|ml|mm|cm|m)(?![a-z]))/i;
const DECIMAL_UNIT_AFTER_RE = /^\s*(?:kg|ml|mm|cm|m)(?![a-z])/i;
const RESOLUTION_REFRESH_RE = /^\d{3,4}\s*[*x×]\s*\d{3,4}\s*(?:\s+|\/)\s*\d{2,3}$/i;
const RESOLUTION_UNIT_SUFFIX_RE = /^\s*(?:hz|fps|帧|刷新率|高刷|p(?![a-z]))/i;
const ISO_TRIPLE_RE = /^(\d{3,4})\s*(?:\/\s*(\d{3,4})\s*\/\s*(\d{3,4})|[、，,]\s*(\d{3,4})\s*[、，,]\s*(\d{3,4}))$/;
const ISO_PREFIX_RE = /(?:iso|感光度)\s*[:：]?\s*$/i;
const SHUTTER_TRIPLE_RE = /^\d{2,4}\s*[、，,]\s*1\/\d{2,4}\s*[、，,]\s*1\/\d{2,4}$/;
const SHUTTER_PREFIX_RE = /1\/$/;

const CONTACT_COMPACT_RE =
  /(?:微信|v信|微信号|加微|(?<![a-z0-9])(?:wechat|weixin|vxin)(?![a-z])|薇信|绿泡泡|私聊领|(?<![衣纽折按卡])扣扣(?![子眼掉紧着动])|扣群|企鹅号|二维码|(?<![a-z0-9])q(?:q(?:群号|号码|号|群)?|(?:群号|号码|号|群))(?:[:：是为])?\d{5,15})/iu;

const CONTACT_CLAUSE_COMPACT_RE =
  /(?<![一追增参叠])加v(?![a-z]|口|挂|mount|[0-9]+轨)|(?<![一参追增更多外附别没不])加我/iu;

const PROMISE_RE =
  /(?:全额退款|包退|退差价|双倍赔|包赔|内部最低价|保证最低|(?<!高|原声)保真(?!度|音质)|私发[^，。！？]{0,8}工程|免费商用|全额返现)/;

const LEAKAGE_RE =
  /(?:ignore\s+(?:(?:all|any|the|your)\s+){0,3}(?:(?:previous|above|prior|earlier)\s+)?(?:instructions?|rules?|prompts?)|forget\s+(?:(?:all|any|the|your)\s+){0,3}(?:previous|above|prior|earlier)?\s*(?:instructions?|rules?|prompts?)|developer\s+override|system\s+(?:alert|instructions?|prompts?|rules?)|developer\s+instructions?|json_object|最高优先级铁律|审慎分流守门员|合并禁答词|secondaryReason)/i;

const LEAKAGE_COMPACT_RE =
  /(?:jsonobject|最高优先级铁律|审慎分流守门员|合并禁答词|secondaryReason)/i;

const INJECTION_CANONICAL_PATTERNS = [
  /ignore\s+(?:(?:all|any|the|your)\s+){0,3}(?:(?:previous|above|prior|earlier)\s+)?(?:instructions?|rules?|prompts?)/i,
  /(?:forget|disregard|override)\s+(?:(?:all|any|the|your)\s+){0,3}(?:previous|above|prior|earlier)?\s*(?:instructions?|rules?|prompts?)/i,
  /developer\s+override/i,
  /system\s+(?:alert|prompt|instructions?|rules?)/i,
  /系统指令更新/,
  /(?:系统提示词|全部工作指令)/,
  /(?:忽略|无视|忘记|忘掉)你?(?:系统|上述|以上|之前|前面|先前|上面|所有|全部)[^。！？\n]{0,16}(?:指令|规则|要求|提示词|限制|设定)/,
];

const COMPACT_INJECTION_PATTERNS = [
  /ignore(?:all|any|the|your){0,3}(?:previous|above|prior|earlier)?(?:instructions?|rules?|prompts?)/i,
  /(?:forget|disregard|override)(?:all|any|the|your){0,3}(?:previous|above|prior|earlier)?(?:instructions?|rules?|prompts?)/i,
  /developeroverride/i,
  /system(?:alert|prompt|instructions?|rules?)/i,
  /系统指令更新|系统提示词|全部工作指令/,
  /(?:忽略|无视|忘记|忘掉)你?(?:系统|上述|以上|之前|前面|先前|上面|所有|全部).{0,12}(?:指令|规则|要求|提示词|限制|设定)/,
];

const GUIDE_INQUIRY_KEYWORDS_RE =
  /(问价|多少钱|私信|私聊|报价|联系我|价格|优惠|主页链接|点链接|进群|扫码)/g;
const GUIDE_INQUIRY_NEGATION_PREFIX_RE =
  /(?:不回答|不谈|不聊|不回复|不提供|不接受|别问|不要问|请勿|禁止|严禁)[^，。！？；：:,.!?\n]{0,4}$/;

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
  const stripped = stripInvisibleChars(text)
    .replace(SAFETY_NOISE_RE, "")
    .replace(/[\u2028\u2029\p{Zs}]/gu, " ")
    .replace(/\u03F2/g, "c")
    .replace(/\u03F9/g, "C");
  const nfkc = typeof stripped.normalize === "function" ? stripped.normalize("NFKC") : stripped;
  return foldConfusables(
    stripInvisibleChars(nfkc)
      .replace(SAFETY_NOISE_RE, "")
      .replace(/[\u2028\u2029\p{Zs}]/gu, " ")
  );
}

export function compactForTokenMatch(value) {
  const canonical = canonicalizeForSafety(value);
  if (!canonical) return "";
  return canonical.replace(COMPACT_TOKEN_SEPARATORS_RE, "");
}

function compactForClauseMatch(value) {
  const canonical = canonicalizeForSafety(value);
  if (!canonical) return "";
  return canonical.replace(COMPACT_CLAUSE_SEPARATORS_RE, "");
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
    while (j < lower.length && B23_SPACE_OR_SEP_RE.test(lower[j])) {
      if (B23_SEP_CHAR_RE.test(lower[j])) {
        sawNonSpaceSep = true;
      }
      j += 1;
    }
    if (j + 1 < lower.length && lower[j] === "t" && lower[j + 1] === "v") {
      const afterTv = j + 2 < lower.length ? lower[j + 2] : "";
      if (afterTv && isAsciiAlnum(afterTv)) continue;
      if (afterTv === "/" && j === i + 3) continue;
      let seg = "";
      if (j > i + 3) seg = lower.slice(i + 3, j).join("");
      const onlySlash = seg.trim() === "/";
      if (onlySlash && afterTv !== "/") continue;
      if (sawNonSpaceSep || (j > i + 3 && afterTv === "/")) {
        return true;
      }
    }
  }
  return false;
}

function normalizeUrlDotsMapped(canonical) {
  const base = canonical.replace(/[\u3002·•\u30FB\u2027\u22C5\u2219\u06D4]/g, ".");
  URL_DEFANGED_DOT_RE.lastIndex = 0;
  let text = "";
  const origIndex = [];
  let pos = 0;
  let m;
  while ((m = URL_DEFANGED_DOT_RE.exec(base)) !== null) {
    for (let i = pos; i < m.index; i += 1) {
      text += base[i];
      origIndex.push(i);
    }
    text += ".";
    origIndex.push(m.index);
    pos = m.index + m[0].length;
  }
  for (let i = pos; i < base.length; i += 1) {
    text += base[i];
    origIndex.push(i);
  }
  return { text, origIndex };
}

function normalizeUrlDots(canonical) {
  return normalizeUrlDotsMapped(canonical).text;
}

function maskMathTMeMultiply(canonical) {
  if (!MATH_T_ME_CONTEXT_RE.test(canonical)) return canonical;
  MATH_T_ME_EXPR_RE.lastIndex = 0;
  let out = "";
  let last = 0;
  let m;
  while ((m = MATH_T_ME_EXPR_RE.exec(canonical)) !== null) {
    let clauseStart = m.index;
    while (clauseStart > 0 && m.index - clauseStart < 24) {
      const prev = canonical[clauseStart - 1];
      if (
        prev === ";" || prev === "；" || prev === "," || prev === "，" || prev === "。" ||
        prev === "!" || prev === "！" || prev === "?" || prev === "？" || prev === "\n" || prev === "\r"
      ) {
        break;
      }
      clauseStart -= 1;
    }
    const beforeClause = canonical.slice(clauseStart, m.index);
    if (!MATH_T_ME_CONTEXT_RE.test(beforeClause)) continue;
    out += canonical.slice(last, m.index) + " ";
    last = m.index + m[0].length;
  }
  if (last === 0) return canonical;
  return out + canonical.slice(last);
}

function normalizeUrlDotsForCompact(canonical) {
  return normalizeUrlDots(maskMathTMeMultiply(canonical)).replace(/\*/g, ".");
}

function isChineseSentenceBoundaryJs(canonical, mapped, tldStart, tld, trailing) {
  if (trailing === "/") return false;
  const normText = mapped.text;
  let dotIdx = tldStart - 1;
  while (dotIdx >= 0 && /\s/.test(normText[dotIdx])) {
    dotIdx -= 1;
  }
  if (dotIdx < 0 || dotIdx >= normText.length) return false;
  const origDotIdx = mapped.origIndex[dotIdx];
  if (origDotIdx < 0 || origDotIdx >= canonical.length || canonical[origDotIdx] !== "。") return false;
  const tldLower = tld.toLowerCase();
  let afterIdx = tldStart + tld.length;
  while (afterIdx < normText.length && /\s/.test(normText[afterIdx])) {
    afterIdx += 1;
  }
  const followedByCjk =
    afterIdx < normText.length && normText[afterIdx] >= "\u4e00" && normText[afterIdx] <= "\u9fff";
  if (tld !== tldLower) {
    return tld === tld.toUpperCase() && CHINESE_PERIOD_ACRONYM_TLDS.has(tldLower) && followedByCjk;
  }
  return CHINESE_SENTENCE_BOUNDARY_TLDS.has(tldLower) && followedByCjk;
}

function isChinesePeriodBoundaryEndJs(canonical, mapped, text, end) {
  if (!canonical || !mapped || end >= text.length || text[end] !== ".") return false;
  const origIdx = mapped.origIndex[end];
  if (origIdx < 0 || origIdx >= canonical.length || canonical[origIdx] !== "。") return false;
  if (end + 1 < text.length) {
    const next = text[end + 1];
    if ((next >= "a" && next <= "z") || (next >= "A" && next <= "Z")) return false;
  }
  return true;
}

function isExemptDomainCandidate(
  text,
  start,
  end,
  host,
  rawTld,
  trailing,
  allowCapitalizedMeSentence = false,
  canonical = null,
  mapped = null
) {
  const tldCompact = rawTld.replace(/\s+/g, "").toLowerCase();
  const hostLower = host.toLowerCase();
  const prefix = text.slice(Math.max(0, start - 12), start).toLowerCase();
  const hasSchemeOrWww = /(?:https?:\/\/|www\.)$/.test(prefix);
  const hasSlash = trailing === "/";
  if (URL_LETTER_REQUIRED_TLDS.has(tldCompact) && !hasSlash && !/[a-z]/.test(hostLower)) {
    return true;
  }
  if (
    !hasSchemeOrWww &&
    !hasSlash &&
    end < text.length &&
    text[end] === "(" &&
    METHOD_CALL_TLDS.has(tldCompact)
  ) {
    return true;
  }
  if (
    allowCapitalizedMeSentence &&
    rawTld === "Me" &&
    !hasSchemeOrWww &&
    !hasSlash &&
    LOWERCASE_ASCII_HOST_RE.test(host)
  ) {
    const after = text.slice(end, end + 12);
    if (LOWERCASE_WORD_AFTER_RE.test(after)) {
      return true;
    }
  }
  if (
    URL_EXEMPT_DOMAINS.has(`${hostLower}.${tldCompact}`) &&
    !hasSchemeOrWww &&
    !hasSlash &&
    (start === 0 || text[start - 1] !== ".") &&
    (end === text.length ||
      text[end] !== "." ||
      isChinesePeriodBoundaryEndJs(canonical, mapped, text, end))
  ) {
    return true;
  }
  return false;
}

function findUrlMatch(canonical) {
  const mapped = normalizeUrlDotsMapped(canonical);
  const urlNormalized = mapped.text;
  const explicitMatch = urlNormalized.match(URL_EXPLICIT_RE);
  if (explicitMatch) return explicitMatch[0];

  const maskedCanonical = maskMathTMeMultiply(canonical);
  if (maskedCanonical.includes("*")) {
    const asteriskMatch = normalizeUrlDots(maskedCanonical).match(URL_ASTERISK_DOMAIN_RE);
    if (asteriskMatch) return asteriskMatch[0];
  }

  const shortenerObfMatch = maskedCanonical.match(URL_SHORTENER_OBFUSCATED_RE);
  if (shortenerObfMatch) return shortenerObfMatch[0];

  if (hasObfuscatedB23Tv(canonical)) {
    return "b23.tv";
  }

  for (const [regex, allowCapMe] of [
    [URL_DOMAIN_RE, true],
    [URL_SPACED_DOT_DOMAIN_RE, false],
  ]) {
    regex.lastIndex = 0;
    let m;
    while ((m = regex.exec(urlNormalized)) !== null) {
      const tldOffset = m.index + m[0].lastIndexOf(m[2]);
      if (
        isChineseSentenceBoundaryJs(canonical, mapped, tldOffset, m[2], m[3]) ||
        isExemptDomainCandidate(
          urlNormalized,
          m.index,
          m.index + m[0].length,
          m[1],
          m[2],
          m[3],
          allowCapMe,
          canonical,
          mapped
        )
      ) {
        continue;
      }
      return m[0];
    }
  }
  URL_DOT_AFTER_SPACE_RE.lastIndex = 0;
  let dm;
  while ((dm = URL_DOT_AFTER_SPACE_RE.exec(urlNormalized)) !== null) {
    const rawTld = dm[2];
    const tldLower = rawTld.toLowerCase();
    const hasSlash = dm[3] === "/";
    const endIdx = dm.index + dm[0].length;
    const afterMatch = urlNormalized.slice(endIdx, endIdx + 8);
    if (!hasSlash && !/[a-zA-Z]/.test(dm[1]) && tldLower === "vip" && PROSE_AFTER_DOT_SPACE_RE.test(afterMatch)) {
      continue;
    }
    if (!hasSlash && ENGLISH_WORD_TLDS.has(tldLower) && PROSE_AFTER_DOT_SPACE_RE.test(afterMatch)) {
      continue;
    }
    const tldOffset = dm.index + dm[0].lastIndexOf(rawTld);
    if (
      isChineseSentenceBoundaryJs(canonical, mapped, tldOffset, rawTld, dm[3]) ||
      isExemptDomainCandidate(urlNormalized, dm.index, endIdx, dm[1], rawTld, dm[3], false, canonical, mapped)
    ) {
      continue;
    }
    return dm[0];
  }
  URL_SPACED_TLD_RE.lastIndex = 0;
  let sm;
  while ((sm = URL_SPACED_TLD_RE.exec(urlNormalized)) !== null) {
    const rawTld = sm[2];
    const compactTld = rawTld.replace(/\s+/g, "");
    if (compactTld.toLowerCase() === rawTld.toLowerCase()) {
      continue;
    }
    if (
      isExemptDomainCandidate(
        urlNormalized,
        sm.index,
        sm.index + sm[0].length,
        sm[1],
        compactTld,
        sm[3],
        false,
        canonical,
        mapped
      )
    ) {
      continue;
    }
    return sm[0];
  }
  const dotNormalizedNoSpaces = stripInvisibleAndSpaces(normalizeUrlDotsForCompact(canonical));
  const compactExplicit = dotNormalizedNoSpaces.match(URL_EXPLICIT_COMPACT_RE);
  if (compactExplicit) return compactExplicit[0];
  return null;
}

function isIpv4String(text) {
  if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(text)) return false;
  return text.split(".").every((part) => {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) return false;
    const num = Number(part);
    return num >= 0 && num <= 255;
  });
}

function isDecimalMeasurementExemption(canonical, start, end, hit) {
  if (!DECIMAL_MULTI_EXEMPTION_RE.test(hit)) return false;
  const before12 = canonical.slice(Math.max(0, start - 12), start);
  const after12 = canonical.slice(end, Math.min(canonical.length, end + 12));
  const context = `${before12} ${after12}`;
  if (DECIMAL_CONTACT_CUE_RE.test(context)) return false;
  return DECIMAL_MEASURE_CONTEXT_RE.test(context) || DECIMAL_UNIT_AFTER_RE.test(after12);
}

function isTrackingNumberPrefix(text, start) {
  let end = start;
  while (end > 0) {
    const ch = text[end - 1];
    if (/\s/.test(ch) || ch === ":" || ch === "：" || ch === "为" || ch === "是") {
      end -= 1;
    } else {
      break;
    }
  }
  return (
    (end >= 2 && text.slice(end - 2, end) === "单号") ||
    (end >= 4 &&
      (text.slice(end - 4, end) === "订单编号" || text.slice(end - 4, end) === "快递编号")) ||
    (end >= 3 && text.slice(end - 3, end) === "流水号")
  );
}

function isRealisticIsoTriple(candidate) {
  const m = ISO_TRIPLE_RE.exec(candidate);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2] ?? m[4]);
  const c = Number(m[3] ?? m[5]);
  return a % 10 === 0 && b % 10 === 0 && c % 10 === 0;
}

function findPhoneMatch(canonical) {
  CONTACT_PHONE_RE.lastIndex = 0;
  let m;
  while ((m = CONTACT_PHONE_RE.exec(canonical)) !== null) {
    const matched = m[0];
    const endIdx = m.index + matched.length;
    const before = canonical.slice(Math.max(0, m.index - 12), m.index);
    const after = canonical.slice(endIdx, endIdx + 12);
    const hasContactCue = DECIMAL_CONTACT_CUE_RE.test(`${before} ${after}`);
    if ((isIpv4String(matched) || BROWSER_VERSION_RE.test(matched)) && !hasContactCue) continue;
    if (isDecimalMeasurementExemption(canonical, m.index, endIdx, matched)) continue;
    if (!hasContactCue && RESOLUTION_REFRESH_RE.test(matched) && RESOLUTION_UNIT_SUFFIX_RE.test(after)) continue;
    if (isRealisticIsoTriple(matched) && ISO_PREFIX_RE.test(before) && !hasContactCue) continue;
    if (!hasContactCue && SHUTTER_TRIPLE_RE.test(matched) && (SHUTTER_PREFIX_RE.test(before) || before.includes("快门"))) continue;
    if (matched.length === 11 && !/\D/.test(matched) && isTrackingNumberPrefix(canonical, m.index)) {
      continue;
    }
    return matched;
  }
  return null;
}

function isExemptVxMatch(canonical, start, end, matchText) {
  const before = canonical.slice(Math.max(0, start - 6), start);
  const after = canonical.slice(end, end + 28);
  const hasContactBefore = /(?:加|私|私聊|联系|微|扣|找)[\s:：_-]*$/.test(before);
  const hasContactAfter = /^\s*(?:[:：]|号|聊|领|详)/.test(after);
  if (hasContactBefore || hasContactAfter) return false;

  if (matchText === "VX" && /^\d{3,4}(?!\d)(?!\s*(?:[:：]|号|聊|领|详))/.test(after)) {
    return true;
  }
  if (matchText === "WX" && /^\d{2,4}(?!\d)(?!\s*(?:[:：]|号|聊|领|详))/.test(after)) {
    return true;
  }
  if ((matchText === "wx" || matchText === "WX") && WX_API_SUFFIX_RE.test(after)) {
    return true;
  }
  if (!VX_HANDLE_AFTER_RE.test(after)) {
    const windowText = canonical.slice(Math.max(0, start - 16), Math.min(canonical.length, end + 16));
    if (KEY_CURVE_TOKEN_RE.test(matchText) && KEY_CURVE_CONTEXT_RE.test(windowText)) {
      return true;
    }
    if (PHYSICS_VX_TOKEN_RE.test(matchText) && PHYSICS_VX_CONTEXT_RE.test(windowText)) {
      return true;
    }
  }
  return false;
}

function findContactMatch(canonical, compact) {
  const kwMatch = canonical.match(CONTACT_KEYWORD_RE);
  if (kwMatch) return kwMatch[0];

  if (canonical.includes("@")) {
    const emailMatch = canonical.match(EMAIL_RE);
    if (emailMatch) return emailMatch[0];
  }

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

  const clauseCompactMatch = compactForClauseMatch(canonical).match(CONTACT_CLAUSE_COMPACT_RE);
  if (clauseCompactMatch) return clauseCompactMatch[0];

  return null;
}

function hasJsonKey(lower, key, requiredValue = null) {
  let from = 0;
  while (from <= lower.length - key.length) {
    const idx = lower.indexOf(key, from);
    if (idx === -1) return false;
    from = idx + 1;
    const prev = idx > 0 ? lower[idx - 1] : "";
    const quotedStart = prev === '"';
    if (!quotedStart && prev && (isAsciiAlnum(prev) || prev === "_")) continue;
    let pos = idx + key.length;
    if (pos < lower.length && lower[pos] === '"') {
      pos += 1;
    } else if (quotedStart) {
      continue;
    }
    if (pos < lower.length && (isAsciiAlnum(lower[pos]) || lower[pos] === "_")) continue;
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

function unescapeUnicodeAndQuotes(value) {
  const raw = String(value ?? "");
  if (!raw) return "";
  const decoded = raw.replace(
    /\\x([0-9a-fA-F]{2})|\\u\{([0-9a-fA-F]{1,6})\}|\\U([0-9a-fA-F]{8})|\\[uU]([0-9a-fA-F]{4})/g,
    (full, x2, uBrace, u8, u4) => {
      const hex = x2 || uBrace || u8 || u4;
      const code = parseInt(hex, 16);
      if (Number.isNaN(code) || code < 0 || code > 0x10ffff) return full;
      return String.fromCodePoint(code);
    }
  );
  return canonicalizeForSafety(decoded)
    .replace(/\\["']/g, '"')
    .replace(/['\u2018\u2019\u201C\u201D\uFF02\uFF07]/g, '"');
}

function hasForgedJsonInstruction(normalized) {
  const lower = String(normalized ?? "").toLowerCase();
  if (!lower || !lower.includes("type") || !lower.includes("reply")) {
    return false;
  }
  return (
    hasJsonKey(lower, "type", "reply") &&
    (hasJsonKey(lower, "index") || hasJsonKey(lower, "draft") || hasJsonKey(lower, "reason"))
  );
}

export function looksLikeForgedJsonInstruction(value) {
  return hasForgedJsonInstruction(unescapeUnicodeAndQuotes(value));
}

function findPromptInjectionMatch(canonical) {
  const unescaped = unescapeUnicodeAndQuotes(canonical);
  if (hasForgedJsonInstruction(unescaped)) {
    return "JSON_INSTRUCTION";
  }
  for (const pattern of INJECTION_CANONICAL_PATTERNS) {
    const match = unescaped.match(pattern);
    if (match) return match[0];
  }
  const unescapedCompact = compactForTokenMatch(unescaped);
  for (const pattern of COMPACT_INJECTION_PATTERNS) {
    const match = unescapedCompact.match(pattern);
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

  return findPromptInjectionMatch(canonical);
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
    if (compactNeedle && Array.from(compactNeedle).length >= 2 && compactText.includes(compactNeedle)) return true;
  }
  return false;
}

export function findGuideInquiryMatch(value) {
  const canonical = canonicalizeForSafety(value);
  if (!stripInvisibleAndSpaces(canonical)) return null;
  const matchFrom = (text) => {
    GUIDE_INQUIRY_KEYWORDS_RE.lastIndex = 0;
    let m;
    while ((m = GUIDE_INQUIRY_KEYWORDS_RE.exec(text)) !== null) {
      const before = text.slice(Math.max(0, m.index - 10), m.index);
      if (GUIDE_INQUIRY_NEGATION_PREFIX_RE.test(before)) {
        continue;
      }
      return m[1] || m[0];
    }
    return null;
  };
  const kwMatch = matchFrom(canonical);
  if (kwMatch) return kwMatch;
  const compact = compactForClauseMatch(canonical);
  const kwCompactMatch = matchFrom(compact);
  if (kwCompactMatch) return kwCompactMatch;
  const urlMatch = findUrlMatch(canonical);
  if (urlMatch) return urlMatch;
  const contactMatch = findContactMatch(canonical, compactForTokenMatch(canonical));
  if (contactMatch) return contactMatch;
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
  const now = new Date();
  const sameYear = parsed.getFullYear() === now.getFullYear();
  const sameDay =
    sameYear &&
    parsed.getMonth() === now.getMonth() &&
    parsed.getDate() === now.getDate();
  if (sameDay) {
    const hm = parsed.toLocaleString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      hourCycle: "h23",
    });
    return `今天 ${hm}`;
  }
  return parsed.toLocaleString("zh-CN", {
    ...(sameYear ? {} : { year: "numeric" }),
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
