package com.orangecode.tianmu.application;

import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Stateless rule-based fast path evaluated on comment capture before model triage.
 */
public final class CommentWatchFastPath {
    public static final String MODE_PHRASE_POOL = "PHRASE_POOL";
    public static final String MODE_IGNORE = "IGNORE";
    public static final String MODE_MODEL = "MODEL";

    public enum Action {
        PASS_TO_MODEL,
        AUTO_AT_CHAT,
        FAST_PRAISE_IGNORE,
        FAST_PRAISE_POOL
    }

    public record CreatorFastConfig(
            String fastPraiseMode,
            Set<String> disabledBuiltinWords,
            Set<String> customPraiseWords,
            List<String> replyPool,
            boolean autoFilterAtChat,
            List<String> customBanWords) {
        public CreatorFastConfig {
            fastPraiseMode = normalizeMode(fastPraiseMode);
            disabledBuiltinWords = copyNonNullSet(disabledBuiltinWords);
            customPraiseWords = copyNonNullSet(customPraiseWords);
            replyPool = copyNonNullList(replyPool);
            customBanWords = copyNonNullList(customBanWords);
        }

        public static CreatorFastConfig defaults() {
            return new CreatorFastConfig(
                MODE_PHRASE_POOL,
                Set.of(),
                Set.of(),
                DEFAULT_REPLY_POOL,
                false,
                List.of());
        }
    }

    public record Decision(Action action, String draft) {}

    public static final Set<String> BUILTIN_PRAISE_WORDS = Set.of(
        "讲得真好", "讲得好", "讲得太好了", "太好了", "收藏了",
        "已收藏", "三连了", "已三连", "支持", "支持up",
        "支持一下", "感谢分享", "谢谢分享", "谢谢up", "学到了",
        "太强了", "好厉害", "赞", "点赞", "好棒",
        "辛苦了", "干货满满", "催更", "快更新", "已关注"
    );

    public static final List<String> DEFAULT_REPLY_POOL = List.of(
        "谢谢支持！",
        "感谢观看和认可～",
        "收到，后面继续加油！",
        "感谢点赞收藏！",
        "哈哈谢谢鼓励！"
    );

    private static final List<String> QUESTION_WORDS = List.of(
        "吗", "么", "呢", "怎么", "怎样", "多少", "哪", "谁",
        "为什么", "啥", "求问", "请问", "能不能", "可以吗", "行吗"
    );

    private static final List<String> NEGATIVE_WORDS = List.of(
        "不", "别", "没", "差", "假", "坑", "贵", "智商税",
        "踩雷", "翻车", "避雷", "恰饭", "广告", "退钱", "退款",
        "呵呵", "真行", "服了", "笑死我了才怪",
        "失望", "抄袭", "垃圾", "太水", "有误"
    );

    private static final Set<String> AT_CHAT_FILLERS = Set.of(
        "快看", "来看", "来看这个", "看这个", "快来看这个", "看这", "来看看", "来学",
        "快来看", "看下", "看看", "看", "蹲"
    );

    private static final Set<String> ALLOWED_AT_CHAT_BRACKET_EMOTES = Set.of(
        "doge", "笑哭", "吃瓜", "捂脸", "点赞", "赞", "支持", "妙啊",
        "打call", "鼓掌", "比心", "滑稽", "偷笑", "呲牙", "哈哈", "开心",
        "惊喜", "星星眼", "加油", "ok", "耶", "抱拳", "玫瑰", "爱心"
    );

    private static final List<String> AT_MENTION_BLOCKED_TERMS = List.of(
        "求", "教", "问", "逃", "跑", "笑", "离谱", "尴尬", "假", "水", "骗", "抄", "糊", "烂", "坑", "雷", "吐",
        "错", "投诉", "取关", "维权",
        "无语", "难吃", "举报", "救命", "逆天",
        "傻逼", "煞笔", "滚", "难看", "垃圾", "蠢", "脑残", "弱智",
        "fake", "scam", "trash", "bad", "help", "how", "why", "what"
    );

    private static final List<String> AT_MENTION_EXPLICIT_INSULT_TERMS = List.of(
        "傻逼", "煞笔", "滚", "难看", "垃圾", "蠢", "脑残", "弱智",
        "fake", "scam", "trash"
    );

    private static final Pattern AT_MENTION_BOUNDED_INSULT_PATTERN =
        Pattern.compile("(?:^|[^a-z0-9])(?:sb|nt)(?:$|[^a-z0-9])", Pattern.CASE_INSENSITIVE);

    private static final Pattern AT_MENTION_INSULT_SCAN_PATTERN =
        Pattern.compile("(?:^|(?<=[\\s\\p{Z}，,。.！!？?：:；;、~～()（）【】]))@[^\\s@，,。.！!？?：:；;、~～()（）【】\\[\\]]{1,20}");

    private static final List<String> EXPLICIT_QUESTION_CUES = List.of(
        "请问", "求问", "问一下", "问下", "多少钱", "怎么买", "哪里买", "在哪买",
        "值不值得买", "什么型号", "求型号", "求链接", "能推荐"
    );

    private static final Pattern AT_MENTION_PATTERN =
        Pattern.compile("(?:^|(?<=[\\s\\p{Z}，,。.！!？?：:；;、~～()（）【】]))@[^\\s@，,。.！!？?：:；;、~～()（）【】\\[\\]/\"“”‘’]{1,16}");
    private static final Pattern BRACKET_EMOTE_PATTERN =
        Pattern.compile("\\[([^\\[\\]\\r\\n\\s，,。.！!？?：:；;]{1,8})\\]");
    private static final Pattern PUNCTUATION_AND_SPACE =
        Pattern.compile("[\\s\\p{Z}~～!！。.,，、:：;；()（）\\[\\]【】{}《》〈〉「」『』\"'“”‘’…·—–\\-_]+");

    private static final String PRAISE_STRIP_CHARS = "~～!！.。…·,，、/（）()";

    private CommentWatchFastPath() {
    }

    public static Decision evaluate(long commentId, String content, CreatorFastConfig config) {
        return evaluate(commentId, content, config, List.of());
    }

    public static Decision evaluate(long commentId, String content, CreatorFastConfig config,
                                    Collection<String> videoBanWords) {
        CreatorFastConfig effective = config == null ? CreatorFastConfig.defaults() : config;
        List<String> mergedBanWords = mergeBanWords(effective.customBanWords(), videoBanWords);

        if (hasNegativeSafetyLock(content, mergedBanWords)) {
            return new Decision(Action.PASS_TO_MODEL, null);
        }

        if (effective.autoFilterAtChat() && isPureAtChat(content)) {
            return new Decision(Action.AUTO_AT_CHAT, null);
        }

        String mode = normalizeMode(effective.fastPraiseMode());
        if (MODE_MODEL.equals(mode)) {
            return new Decision(Action.PASS_TO_MODEL, null);
        }

        String cleaned = cleanForPraiseMatch(content);
        if (cleaned.isEmpty()) {
            return new Decision(Action.PASS_TO_MODEL, null);
        }

        Set<String> effectiveWords = effectivePraiseWords(effective);
        if (!effectiveWords.contains(cleaned)) {
            return new Decision(Action.PASS_TO_MODEL, null);
        }

        if (MODE_IGNORE.equals(mode)) {
            return new Decision(Action.FAST_PRAISE_IGNORE, null);
        }

        List<String> pool = selectReplyPool(effective.replyPool());
        String phrase = pool.get(Math.floorMod(commentId, pool.size()));
        if (CommentWatchGuard.isInvisibleOrBlank(phrase) || phrase.length() > 100
                || CommentWatchGuard.hasUnsafeDraft(phrase, mergedBanWords)) {
            return new Decision(Action.PASS_TO_MODEL, null);
        }
        return new Decision(Action.FAST_PRAISE_POOL, phrase);
    }

    static boolean hasAbusiveAtMention(String content) {
        if (content == null || content.isEmpty()) {
            return false;
        }
        String canonical = CommentWatchGuard.canonicalizeForSafety(content);
        if (canonical.indexOf('@') < 0) {
            return false;
        }
        var matcher = AT_MENTION_INSULT_SCAN_PATTERN.matcher(canonical);
        while (matcher.find()) {
            String handleLower = matcher.group().substring(1).toLowerCase(Locale.ROOT);
            String handleCompact = CommentWatchGuard.compactForTokenMatch(handleLower).toLowerCase(Locale.ROOT);
            for (String insult : AT_MENTION_EXPLICIT_INSULT_TERMS) {
                if (handleLower.contains(insult) || handleCompact.contains(insult)) {
                    return true;
                }
            }
            if (AT_MENTION_BOUNDED_INSULT_PATTERN.matcher(handleLower).find()) {
                return true;
            }
        }
        return false;
    }

    static boolean hasExplicitQuestionCue(String content) {
        if (content == null || content.isEmpty()) {
            return false;
        }
        String canonical = CommentWatchGuard.canonicalizeForSafety(content);
        String compact = CommentWatchGuard.compactForTokenMatch(canonical);
        for (String cue : EXPLICIT_QUESTION_CUES) {
            if (canonical.contains(cue) || compact.contains(cue)) {
                return true;
            }
        }
        return false;
    }

    public static boolean hasNegativeSafetyLock(String content, Collection<String> banWords) {
        if (content == null || CommentWatchGuard.isInvisibleOrBlank(content) || content.length() > 600) {
            return true;
        }
        if (CommentWatchGuard.containsHostileOrQuestionEmoji(content)) {
            return true;
        }
        String canonical = CommentWatchGuard.canonicalizeForSafety(content);
        String compact = CommentWatchGuard.compactForTokenMatch(canonical);
        String praiseCleaned = cleanForPraiseMatch(content);
        for (String word : QUESTION_WORDS) {
            if (canonical.contains(word) || compact.contains(word) || praiseCleaned.contains(word)) {
                return true;
            }
        }
        for (String word : NEGATIVE_WORDS) {
            if (canonical.contains(word) || compact.contains(word) || praiseCleaned.contains(word)) {
                return true;
            }
        }
        return CommentWatchGuard.isPromptInjectionAttempt(content)
            || CommentWatchGuard.hasUnsafeComment(content)
            || CommentWatchGuard.containsBanWord(content, banWords);
    }

    public static String cleanForPraiseMatch(String content) {
        if (content == null || content.isEmpty()) {
            return "";
        }
        String canonical = CommentWatchGuard.canonicalizeForSafety(content);
        StringBuilder out = new StringBuilder(canonical.length());
        int i = 0;
        while (i < canonical.length()) {
            int cp = canonical.codePointAt(i);
            i += Character.charCount(cp);
            if (Character.isWhitespace(cp) || Character.isSpaceChar(cp)) {
                continue;
            }
            if (isEmojiOrJoiner(cp)) {
                continue;
            }
            if (cp < 0x10000 && PRAISE_STRIP_CHARS.indexOf((char) cp) >= 0) {
                continue;
            }
            out.append(new String(Character.toChars(cp)).toLowerCase(Locale.ROOT));
        }
        return out.toString();
    }

    private static boolean isPureAtChat(String content) {
        String canonical = CommentWatchGuard.canonicalizeForSafety(content);
        if (canonical.isEmpty()) {
            return false;
        }
        var matcher = AT_MENTION_PATTERN.matcher(canonical);
        int mentionCount = 0;
        while (matcher.find()) {
            mentionCount++;
            String mention = matcher.group();
            // Reject any overlong @mention (> 8 chars) that may fuse handle + substantive sentence.
            if (mention.length() > 8) {
                return false;
            }
            String handleLower = mention.substring(1).toLowerCase(Locale.ROOT);
            String handleCompact = CommentWatchGuard.compactForTokenMatch(handleLower).toLowerCase(Locale.ROOT);
            for (String blocked : AT_MENTION_BLOCKED_TERMS) {
                if (handleLower.contains(blocked) || handleCompact.contains(blocked)) {
                    return false;
                }
            }
            if (AT_MENTION_BOUNDED_INSULT_PATTERN.matcher(handleLower).find()
                    || AT_MENTION_BOUNDED_INSULT_PATTERN.matcher(handleCompact).find()) {
                return false;
            }
        }
        if (mentionCount == 0) {
            return false;
        }
        String withoutMentions = AT_MENTION_PATTERN.matcher(canonical).replaceAll("");
        var emoteMatcher = BRACKET_EMOTE_PATTERN.matcher(withoutMentions);
        StringBuilder sb = new StringBuilder();
        while (emoteMatcher.find()) {
            String emoteName = emoteMatcher.group(1).strip().toLowerCase(Locale.ROOT);
            if (!ALLOWED_AT_CHAT_BRACKET_EMOTES.contains(emoteName)) {
                return false;
            }
            emoteMatcher.appendReplacement(sb, "");
        }
        emoteMatcher.appendTail(sb);
        String stripped = stripEmojiAndJoiners(sb.toString());
        stripped = PUNCTUATION_AND_SPACE.matcher(stripped).replaceAll("");
        return stripped.isEmpty() || AT_CHAT_FILLERS.contains(stripped);
    }

    private static String stripEmojiAndJoiners(String text) {
        StringBuilder out = new StringBuilder(text.length());
        int i = 0;
        while (i < text.length()) {
            int cp = text.codePointAt(i);
            i += Character.charCount(cp);
            if (!isEmojiOrJoiner(cp)) {
                out.appendCodePoint(cp);
            }
        }
        return out.toString();
    }

    private static boolean isEmojiOrJoiner(int cp) {
        if (cp == 0x200D || cp == 0x200C || cp == 0xFE0E || cp == 0xFE0F || cp == 0x20E3) {
            return true;
        }
        if ((cp >= 0xFE00 && cp <= 0xFE0F) || (cp >= 0xE0100 && cp <= 0xE01EF)) {
            return true;
        }
        if ((cp >= 0x1F000 && cp <= 0x1FAFF)
                || (cp >= 0x2600 && cp <= 0x27BF)
                || (cp >= 0x2300 && cp <= 0x23FF)
                || (cp >= 0x2B00 && cp <= 0x2BFF)) {
            return true;
        }
        int type = Character.getType(cp);
        return type == Character.OTHER_SYMBOL || type == Character.MODIFIER_SYMBOL;
    }

    private static Set<String> effectivePraiseWords(CreatorFastConfig config) {
        Set<String> disabled = new LinkedHashSet<>();
        for (String word : config.disabledBuiltinWords()) {
            String normalized = cleanForPraiseMatch(word);
            if (!normalized.isEmpty()) {
                disabled.add(normalized);
            }
        }
        Set<String> effective = new LinkedHashSet<>();
        for (String builtin : BUILTIN_PRAISE_WORDS) {
            String normalized = cleanForPraiseMatch(builtin);
            if (!normalized.isEmpty() && !disabled.contains(normalized)) {
                effective.add(normalized);
            }
        }
        for (String custom : config.customPraiseWords()) {
            String normalized = cleanForPraiseMatch(custom);
            if (!normalized.isEmpty()) {
                effective.add(normalized);
            }
        }
        return effective;
    }

    private static List<String> selectReplyPool(List<String> customPool) {
        if (customPool != null && !customPool.isEmpty()) {
            Set<String> cleaned = new LinkedHashSet<>();
            for (String item : customPool) {
                if (item == null) {
                    continue;
                }
                String trimmed = CommentWatchGuard.stripInvisible(item)
                    .replace('\u00A0', ' ')
                    .replace('\u2007', ' ')
                    .replace('\u202F', ' ')
                    .strip();
                if (!CommentWatchGuard.isInvisibleOrBlank(trimmed)) {
                    cleaned.add(trimmed);
                }
            }
            if (cleaned.size() >= 3) {
                return List.copyOf(cleaned);
            }
        }
        return DEFAULT_REPLY_POOL;
    }

    private static List<String> mergeBanWords(List<String> first, Collection<String> second) {
        if ((first == null || first.isEmpty()) && (second == null || second.isEmpty())) {
            return List.of();
        }
        Set<String> merged = new LinkedHashSet<>();
        if (first != null) {
            for (String w : first) {
                if (w != null && !w.isBlank()) {
                    merged.add(w.strip());
                }
            }
        }
        if (second != null) {
            for (String w : second) {
                if (w != null && !w.isBlank()) {
                    merged.add(w.strip());
                }
            }
        }
        return List.copyOf(merged);
    }

    private static String normalizeMode(String raw) {
        if (raw == null || raw.isBlank()) {
            return MODE_PHRASE_POOL;
        }
        String normalized = raw.strip().toUpperCase(Locale.ROOT);
        if (MODE_MODEL.equals(normalized) || MODE_IGNORE.equals(normalized) || MODE_PHRASE_POOL.equals(normalized)) {
            return normalized;
        }
        return MODE_PHRASE_POOL;
    }

    private static Set<String> copyNonNullSet(Set<String> input) {
        if (input == null || input.isEmpty()) {
            return Set.of();
        }
        Set<String> copy = new LinkedHashSet<>();
        for (String s : input) {
            if (s != null) {
                copy.add(s);
            }
        }
        return Set.copyOf(copy);
    }

    private static List<String> copyNonNullList(List<String> input) {
        if (input == null || input.isEmpty()) {
            return List.of();
        }
        List<String> copy = new ArrayList<>(input.size());
        for (String s : input) {
            if (s != null) {
                copy.add(s);
            }
        }
        return List.copyOf(copy);
    }
}
