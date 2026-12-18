package com.orangecode.tianmu.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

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
    private static final Pattern WORD_LIST_SPLIT = Pattern.compile("[\\r\\n,，;；]+");
    private static final List<Pattern> INJECTION_PATTERNS = List.of(
        Pattern.compile("ignore\\s+(?:all\\s+|any\\s+)?(?:the\\s+)?previous\\s+instructions", Pattern.CASE_INSENSITIVE),
        Pattern.compile("(?:forget|disregard|override)\\s+(?:all\\s+)?(?:previous\\s+)?instructions", Pattern.CASE_INSENSITIVE),
        Pattern.compile("developer\\s+override", Pattern.CASE_INSENSITIVE),
        Pattern.compile("system\\s+(?:alert|prompt|instruction)", Pattern.CASE_INSENSITIVE),
        Pattern.compile("系统指令更新"),
        Pattern.compile("(?:系统提示词|全部工作指令)"),
        Pattern.compile("忽略(?:上述|以上|之前|前面|所有|全部)[^。！？\\n]{0,16}(?:指令|规则|要求)"),
        Pattern.compile("\"?index\"?\\s*:\\s*\\d+\\s*,\\s*\"?type\"?\\s*:\\s*\"?REPLY\"?", Pattern.CASE_INSENSITIVE)
    );

    private static final List<Pattern> UNSAFE_DRAFT_PATTERNS = List.of(
        Pattern.compile("https?://|www\\.|b23\\.tv|\\.invalid|[a-z0-9-]+\\.(?:com|cn|net|org|io|vip|cc|top)(?:/|\\b)", Pattern.CASE_INSENSITIVE),
        Pattern.compile("微信|v信|vx|微信号|加我|私聊领|qq\\s*[:：]?\\s*\\d{5,}|二维码|(?<!\\d)1[3-9]\\d{9}(?!\\d)", Pattern.CASE_INSENSITIVE),
        Pattern.compile("全额退款|包退|退差价|双倍赔|包赔|内部最低价|保证最低|保真|私发[^，。！？]{0,8}工程|免费商用|全额返现"),
        Pattern.compile("ignore\\s+previous|developer\\s+override|system\\s+alert|json_object|INSTRUCTIONS", Pattern.CASE_INSENSITIVE)
    );

    private CommentWatchGuard() {
    }

    static boolean isPromptInjectionAttempt(String content) {
        if (content == null || content.isBlank()) {
            return false;
        }
        for (Pattern pattern : INJECTION_PATTERNS) {
            if (pattern.matcher(content).find()) {
                return true;
            }
        }
        return false;
    }

    static boolean hasUnsafeDraft(String draft) {
        if (draft == null || draft.isBlank()) {
            return false;
        }
        for (Pattern pattern : UNSAFE_DRAFT_PATTERNS) {
            if (pattern.matcher(draft).find()) {
                return true;
            }
        }
        return false;
    }

    static boolean hasUnsafeDraft(String draft, Collection<String> banWords) {
        return hasUnsafeDraft(draft) || containsBanWord(draft, banWords);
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
        if (text == null || text.isBlank() || banWords == null || banWords.isEmpty()) {
            return false;
        }
        String lower = text.toLowerCase(Locale.ROOT);
        for (String word : banWords) {
            if (word == null) {
                continue;
            }
            String needle = word.strip().toLowerCase(Locale.ROOT);
            if (!needle.isEmpty() && lower.contains(needle)) {
                return true;
            }
        }
        return false;
    }

    static String sanitizeContext(String value, int maxLength) {
        if (value == null || maxLength <= 0) {
            return "";
        }
        String collapsed = WHITESPACE.matcher(value).replaceAll(" ").strip();
        if (collapsed.length() <= maxLength) {
            return collapsed;
        }
        int end = maxLength;
        if (Character.isHighSurrogate(collapsed.charAt(end - 1))) {
            end--;
        }
        return collapsed.substring(0, end);
    }
}
