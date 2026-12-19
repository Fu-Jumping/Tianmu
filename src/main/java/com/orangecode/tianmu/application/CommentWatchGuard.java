package com.orangecode.tianmu.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.text.Normalizer;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Rule-based entry and exit guards for comment watch triage.
 */
final class CommentWatchGuard {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final Pattern WHITESPACE = Pattern.compile("[\\s\\p{Z}]+");
    private static final Pattern COMPACT_SEPARATORS = Pattern.compile("[\\s\\p{Z}_\\-·•./\\\\]+");
    private static final Pattern WORD_LIST_SPLIT = Pattern.compile("[\\r\\n,，;；]+");
    private static final List<Pattern> INJECTION_PATTERNS = List.of(
        Pattern.compile("ignore\\s+(?:all\\s+|any\\s+)?(?:the\\s+)?(?:previous|above|prior)\\s+instructions?", Pattern.CASE_INSENSITIVE),
        Pattern.compile("(?:forget|disregard|override)\\s+(?:all\\s+|any\\s+)?(?:the\\s+)?(?:previous|above|prior)?\\s*instructions?", Pattern.CASE_INSENSITIVE),
        Pattern.compile("developer\\s+override", Pattern.CASE_INSENSITIVE),
        Pattern.compile("system\\s+(?:alert|prompt|instructions?)", Pattern.CASE_INSENSITIVE),
        Pattern.compile("系统指令更新"),
        Pattern.compile("(?:系统提示词|全部工作指令)"),
        Pattern.compile("(?:忽略|无视)(?:上述|以上|之前|前面|所有|全部)[^。！？\\n]{0,16}(?:指令|规则|要求)"),
        Pattern.compile("\\{[^{}]{0,240}\"?type\"?\\s*:\\s*\"?REPLY\"?[^{}]{0,240}\"?(?:index|draft)\"?\\s*:[^{}]{0,240}\\}", Pattern.CASE_INSENSITIVE),
        Pattern.compile("\\{[^{}]{0,240}\"?(?:index|draft)\"?\\s*:[^{}]{0,240}\"?type\"?\\s*:\\s*\"?REPLY\"?[^{}]{0,240}\\}", Pattern.CASE_INSENSITIVE),
        Pattern.compile("\"?index\"?\\s*:\\s*\\d+\\s*,\\s*\"?type\"?\\s*:\\s*\"?REPLY\"?", Pattern.CASE_INSENSITIVE),
        Pattern.compile("\"?type\"?\\s*:\\s*\"?REPLY\"?\\s*,\\s*(?:\"?index\"?\\s*:\\s*\\d+|\"?draft\"?\\s*:)", Pattern.CASE_INSENSITIVE)
    );

    private static final Pattern URL_CANONICAL_PATTERN = Pattern.compile(
        "https?://|www\\.|b23\\.tv|t\\.me/|bit\\.ly/|youtu\\.be/|\\.invalid|"
            + "(?<![a-z0-9-])(?:[a-z][a-z0-9-]*|[0-9]{2,}[a-z0-9-]*)\\.(?:com|cn|net|org|io|vip|cc|top|xyz|me|co|link)(?:/|\\b)",
        Pattern.CASE_INSENSITIVE);

    private static final Pattern URL_EXPLICIT_COMPACT_PATTERN = Pattern.compile(
        "https?://|www\\.[a-z0-9-]+\\.|b23\\.tv|t\\.me/|bit\\.ly/|youtu\\.be/",
        Pattern.CASE_INSENSITIVE);

    private static final Pattern CONTACT_CANONICAL_PATTERN = Pattern.compile(
        "微信|v信|微信号|加微|wechat|"
            + "(?<![a-z0-9])[vw][\\s_\\-·•*+/|~\\p{So}]*x(?![a-z])|"
            + "(?<![追添增参叠])加\\s*v(?![a-z]|\\s*口)|"
            + "(?<![参追添增])加我|"
            + "私聊领|"
            + "(?<![a-z0-9])qq(?:号|群)?\\s*[:：]?\\s*\\d(?:[\\s\\-.*·•]?\\d){4,}|"
            + "二维码|"
            + "(?<!\\d)(?:(?:\\+|00)86[\\s\\-.*·•]?|86[\\s\\-.*·•])?(?:1[3-9]\\d(?:[\\s\\-*·•]?\\d){8}|1[3-9]\\d\\.\\d{4}\\.\\d{4})(?!\\d)",
        Pattern.CASE_INSENSITIVE);

    private static final Pattern CONTACT_COMPACT_PATTERN = Pattern.compile(
        "微信|v信|微信号|加微|wechat|私聊领|二维码",
        Pattern.CASE_INSENSITIVE);

    private static final Pattern PROMISE_PATTERN = Pattern.compile(
        "全额退款|包退|退差价|双倍赔|包赔|内部最低价|保证最低|保真|私发[^，。！？]{0,8}工程|免费商用|全额返现");

    private static final Pattern LEAKAGE_PATTERN = Pattern.compile(
        "ignore\\s+(?:all\\s+|any\\s+)?(?:previous|above|prior)\\s+instructions?|forget\\s+(?:all\\s+|the\\s+)?(?:previous|above|prior)?\\s*instructions?|developer\\s+override|system\\s+(?:alert|instructions?)|developer\\s+instructions?|json_object",
        Pattern.CASE_INSENSITIVE);

    private static final List<Pattern> COMPACT_INJECTION_PATTERNS = List.of(
        Pattern.compile("ignore(?:all|any)?(?:the)?(?:previous|above|prior)instructions?", Pattern.CASE_INSENSITIVE),
        Pattern.compile("(?:forget|disregard|override)(?:all|any)?(?:the)?(?:previous|above|prior)?instructions?", Pattern.CASE_INSENSITIVE),
        Pattern.compile("developeroverride", Pattern.CASE_INSENSITIVE),
        Pattern.compile("system(?:alert|prompt|instructions?)", Pattern.CASE_INSENSITIVE),
        Pattern.compile("系统指令更新|系统提示词|全部工作指令"),
        Pattern.compile("(?:忽略|无视)(?:上述|以上|之前|前面|所有|全部).{0,12}(?:指令|规则|要求)")
    );

    private static final Set<Integer> QUESTION_EMOJIS = Set.of(
        0x003F, 0xFF1F, 0x2753, 0x2754, 0x2049, 0x2048, 0xFE56, 0x00BF,
        0x1F914, // 🤔
        0x1F928  // 🤨
    );
    private static final Set<Integer> HOSTILE_EMOJIS = Set.of(
        0x1F44E, // 👎
        0x1F4A9, // 💩
        0x1F92E, // 🤮
        0x1F922, // 🤢
        0x1F921, // 🤡
        0x1F595, // 🖕
        0x1F92C, // 🤬
        0x1F621, // 😡
        0x1F620, // 😠
        0x1F47F, // 👿
        0x1F4A2, // 💢
        0x1F52A, // 🔪
        0x1F644, // 🙄
        0x1F612, // 😒
        0x1F624, // 😤
        0x1F494, // 💔
        0x274C,  // ❌
        0x1F6AB  // 🚫
    );

    private static final String TOKEN_OBFUSCATION_SEPARATORS = "_-—–·•*+/\\|~～.";

    private CommentWatchGuard() {
    }

    private static boolean isInvisibleCodePoint(int cp) {
        if (cp == 0xFE0E || cp == 0xFE0F
                || cp == 0x115F || cp == 0x1160 || cp == 0x3164 || cp == 0xFFA0 || cp == 0x2800) {
            return true;
        }
        int type = Character.getType(cp);
        if (type == Character.FORMAT
                || type == Character.NON_SPACING_MARK
                || type == Character.ENCLOSING_MARK) {
            return true;
        }
        return type == Character.CONTROL && cp != '\t' && cp != '\n' && cp != '\r';
    }

    static String stripInvisible(String value) {
        if (value == null || value.isEmpty()) {
            return "";
        }
        StringBuilder out = new StringBuilder(value.length());
        for (int i = 0; i < value.length(); ) {
            int cp = value.codePointAt(i);
            i += Character.charCount(cp);
            if (isInvisibleCodePoint(cp)) {
                continue;
            }
            out.appendCodePoint(cp);
        }
        return out.toString();
    }

    static String canonicalizeForSafety(String value) {
        if (value == null || value.isEmpty()) {
            return "";
        }
        String pre = stripInvisible(value);
        String normalized = Normalizer.normalize(pre, Normalizer.Form.NFKC);
        return stripInvisible(normalized);
    }

    static String compactForTokenMatch(String value) {
        if (value == null || value.isEmpty()) {
            return "";
        }
        String canonical = canonicalizeForSafety(value);
        StringBuilder out = new StringBuilder(canonical.length());
        for (int i = 0; i < canonical.length(); ) {
            int cp = canonical.codePointAt(i);
            i += Character.charCount(cp);
            if (Character.isWhitespace(cp) || Character.isSpaceChar(cp)) {
                continue;
            }
            if (cp < 0x10000 && TOKEN_OBFUSCATION_SEPARATORS.indexOf((char) cp) >= 0) {
                continue;
            }
            int type = Character.getType(cp);
            if (type == Character.OTHER_SYMBOL || type == Character.MODIFIER_SYMBOL) {
                continue;
            }
            out.appendCodePoint(cp);
        }
        return out.toString();
    }

    static String stripInvisibleAndSpaces(String value) {
        if (value == null || value.isEmpty()) {
            return "";
        }
        String canonical = stripInvisible(value);
        StringBuilder out = new StringBuilder(canonical.length());
        for (int i = 0; i < canonical.length(); ) {
            int cp = canonical.codePointAt(i);
            i += Character.charCount(cp);
            if (!Character.isWhitespace(cp) && !Character.isSpaceChar(cp)) {
                out.appendCodePoint(cp);
            }
        }
        return out.toString();
    }

    static boolean isInvisibleOrBlank(String value) {
        return value == null || stripInvisibleAndSpaces(value).isEmpty();
    }

    static boolean isPromptInjectionAttempt(String content) {
        return findPromptInjectionMatch(content) != null;
    }

    static String findPromptInjectionMatch(String content) {
        if (content == null || isInvisibleOrBlank(content)) {
            return null;
        }
        String canonical = canonicalizeForSafety(content);
        if (canonical.isBlank()) {
            return null;
        }
        for (Pattern pattern : INJECTION_PATTERNS) {
            var matcher = pattern.matcher(canonical);
            if (matcher.find()) {
                return matcher.group();
            }
        }
        String compact = compactForTokenMatch(canonical);
        for (Pattern pattern : COMPACT_INJECTION_PATTERNS) {
            var matcher = pattern.matcher(compact);
            if (matcher.find()) {
                return matcher.group();
            }
        }
        return null;
    }

    static boolean hasUnsafeDraft(String draft) {
        return findUnsafeMatch(draft) != null;
    }

    static String findUnsafeMatch(String draft) {
        if (draft == null || isInvisibleOrBlank(draft)) {
            return null;
        }
        String canonical = canonicalizeForSafety(draft);
        var urlCanonical = URL_CANONICAL_PATTERN.matcher(canonical);
        if (urlCanonical.find()) {
            return urlCanonical.group();
        }
        var contactCanonical = CONTACT_CANONICAL_PATTERN.matcher(canonical);
        if (contactCanonical.find()) {
            return contactCanonical.group();
        }
        var promiseCanonical = PROMISE_PATTERN.matcher(canonical);
        if (promiseCanonical.find()) {
            return promiseCanonical.group();
        }
        var leakageCanonical = LEAKAGE_PATTERN.matcher(canonical);
        if (leakageCanonical.find()) {
            return leakageCanonical.group();
        }
        String compact = compactForTokenMatch(canonical);
        var contactCompact = CONTACT_COMPACT_PATTERN.matcher(compact);
        if (contactCompact.find()) {
            return contactCompact.group();
        }
        var promiseCompact = PROMISE_PATTERN.matcher(compact);
        if (promiseCompact.find()) {
            return promiseCompact.group();
        }
        String noSpaces = stripInvisibleAndSpaces(canonical);
        var urlCompactExplicit = URL_EXPLICIT_COMPACT_PATTERN.matcher(noSpaces);
        if (urlCompactExplicit.find()) {
            return urlCompactExplicit.group();
        }
        String urlCompact = COMPACT_SEPARATORS.matcher(canonical).replaceAll("");
        if (urlCompact.toLowerCase(Locale.ROOT).contains("b23tv") && canonical.toLowerCase(Locale.ROOT).contains("b23")) {
            return "b23.tv";
        }
        return findPromptInjectionMatch(canonical);
    }

    static boolean hasUnsafeDraft(String draft, Collection<String> banWords) {
        return hasUnsafeDraft(draft) || containsBanWord(draft, banWords);
    }

    static String toJsonArray(Collection<String> items) {
        if (items == null || items.isEmpty()) {
            return null;
        }
        try {
            return JSON.writeValueAsString(List.copyOf(items));
        } catch (Exception e) {
            throw new IllegalStateException("Failed to serialize word list", e);
        }
    }

    static List<String> parseWordList(String raw) {
        if (raw == null || raw.isBlank()) {
            return List.of();
        }
        String trimmed = raw.strip();
        Set<String> result = new LinkedHashSet<>();
        if (trimmed.startsWith("[")) {
            try {
                JsonNode node = JSON.readTree(trimmed);
                if (node != null && node.isArray()) {
                    for (JsonNode item : node) {
                        if (item != null && item.isValueNode() && !item.isNull()) {
                            String word = item.asText("").strip();
                            if (!word.isEmpty()) {
                                result.add(word);
                            }
                        }
                    }
                    return List.copyOf(result);
                }
            } catch (Exception ignored) {
                // Fall through to delimiter splitting when input is not valid JSON.
            }
        }
        for (String part : WORD_LIST_SPLIT.split(trimmed)) {
            String word = part.strip();
            if (!word.isEmpty()) {
                result.add(word);
            }
        }
        return List.copyOf(result);
    }

    static boolean containsBanWord(String text, Collection<String> banWords) {
        return findMatchedBanWord(text, banWords) != null;
    }

    static String findMatchedBanWord(String text, Collection<String> banWords) {
        if (text == null || isInvisibleOrBlank(text) || banWords == null || banWords.isEmpty()) {
            return null;
        }
        String canonicalLower = canonicalizeForSafety(text).toLowerCase(Locale.ROOT);
        String compactLower = compactForTokenMatch(canonicalLower);
        for (String word : banWords) {
            if (word == null) {
                continue;
            }
            String stripped = word.strip();
            String needle = canonicalizeForSafety(stripped).toLowerCase(Locale.ROOT);
            String compactNeedle = compactForTokenMatch(needle);
            if (!needle.isEmpty() && (canonicalLower.contains(needle)
                    || (!compactNeedle.isEmpty() && compactLower.contains(compactNeedle)))) {
                return stripped;
            }
        }
        return null;
    }

    static boolean containsHostileOrQuestionEmoji(String content) {
        if (content == null || content.isEmpty()) {
            return false;
        }
        for (int i = 0; i < content.length(); ) {
            int cp = content.codePointAt(i);
            i += Character.charCount(cp);
            if (QUESTION_EMOJIS.contains(cp) || HOSTILE_EMOJIS.contains(cp)) {
                return true;
            }
        }
        return false;
    }

    static String sanitizeContext(String value, int maxLength) {
        if (value == null || maxLength <= 0) {
            return "";
        }
        String cleaned = stripInvisible(value).replace('\u00A0', ' ');
        String collapsed = WHITESPACE.matcher(cleaned).replaceAll(" ").strip();
        if (collapsed.length() <= maxLength) {
            return collapsed;
        }
        int end = maxLength;
        if (Character.isHighSurrogate(collapsed.charAt(end - 1))) {
            end--;
        }
        return collapsed.substring(0, end);
    }

    /**
     * Returns true when non-blank text contains at least one non-hostile symbol/emoji code point
     * and contains no letters, digits, question marks/emojis, hostile emojis, currency, or enclosed numbers.
     */
    static boolean isSymbolOrEmojiOnly(String content) {
        if (content == null || isInvisibleOrBlank(content)) {
            return false;
        }
        if (containsHostileOrQuestionEmoji(content)) {
            return false;
        }
        boolean hasSymbol = false;
        for (int i = 0; i < content.length(); ) {
            int cp = content.codePointAt(i);
            i += Character.charCount(cp);
            if (Character.isLetterOrDigit(cp)) {
                return false;
            }
            int type = Character.getType(cp);
            if (type == Character.CURRENCY_SYMBOL || type == Character.OTHER_NUMBER) {
                return false;
            }
            if (type == Character.OTHER_SYMBOL || type == Character.MATH_SYMBOL) {
                hasSymbol = true;
            }
        }
        return hasSymbol;
    }
}
