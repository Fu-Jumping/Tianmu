package com.orangecode.tianmu.application;

import com.orangecode.tianmu.common.ErrorCode;
import com.orangecode.tianmu.exception.BusinessException;

import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Persona validation, deterministic prompt-budget counting, conflict detection, and risk-pack expansion
 * for two-level creator comment watch configuration.
 */
public final class CommentWatchPersona {
    public static final int PROMPT_CHARS_LIMIT = 200;
    public static final int MAX_SELF_CALL_LEN = 10;
    public static final int MAX_AUDIENCE_CALL_LEN = 6;
    public static final int MAX_EXTRA_HABIT_LEN = 40;
    public static final int MAX_VIDEO_CONTEXT_LEN = 120;
    public static final int MAX_CUSTOM_BAN_WORDS = 20;
    public static final int MAX_VIDEO_BAN_WORDS = 10;
    public static final int MIN_BAN_WORD_LEN = 2;
    public static final int MAX_BAN_WORD_LEN = 20;
    public static final int MAX_CUSTOM_PRAISE_WORDS = 15;
    public static final int MAX_CUSTOM_PRAISE_WORD_LEN = 8;
    public static final int MIN_REPLY_POOL_SIZE = 3;
    public static final int MAX_REPLY_POOL_SIZE = 8;
    public static final int MAX_REPLY_PHRASE_LEN = 50;
    public static final int PREVIEW_DAILY_LIMIT = 10;
    public static final int PREVIEW_COOLDOWN_SECONDS = 10;

    public static final String TONE_NEUTRAL = "NEUTRAL";
    public static final String TONE_HUMOROUS = "HUMOROUS";
    public static final String TONE_WARM = "WARM";
    public static final String TONE_CONCISE = "CONCISE";

    public static final String STYLE_LESS_EXCLAMATION = "LESS_EXCLAMATION";
    public static final String STYLE_NO_CS_CLICHE = "NO_CS_CLICHE";

    public static final String RISK_PACK_CONTACT_LINK = "CONTACT_LINK";
    public static final String RISK_PACK_BIZ_PROMO = "BIZ_PROMO";

    public static final String STANCE_DEFAULT = "DEFAULT";
    public static final String STANCE_SELF_BOUGHT = "SELF_BOUGHT";
    public static final String STANCE_COLLAB = "COLLAB";
    public static final String STANCE_TUTORIAL = "TUTORIAL";

    public static final String CONFLICT_1_COLLAB_VS_BIZ_PACK = "CONFLICT_1_COLLAB_VS_BIZ_PACK";
    public static final String CONFLICT_2_POOL_VS_BAN = "CONFLICT_2_POOL_VS_BAN";
    public static final String CONFLICT_3_GUIDE_INQUIRY = "CONFLICT_3_GUIDE_INQUIRY";
    public static final String CONFLICT_PROMPT_TOO_LONG = "CONFLICT_PROMPT_TOO_LONG";

    public static final String SEVERITY_WARNING = "WARNING";
    public static final String SEVERITY_ERROR = "ERROR";

    public record RiskPack(String code, String label, String description, List<String> words) {}

    public record ConflictItem(String code, String severity, String message, Integer phraseIndex, String matchedWord) {}

    public record NormalizedAccountConfig(
            String domainTemplate,
            String toneStyle,
            String selfCall,
            String audienceCall,
            List<String> styleFlags,
            String extraHabit,
            List<String> riskPackFlags,
            List<String> customBanWords,
            String fastPraiseMode,
            List<String> fastPraiseWhitelistDisabled,
            List<String> fastPraiseCustomWords,
            List<String> fastPraiseReplyPool,
            boolean autoFilterAtChat,
            boolean autoEnableNewVideo) {
        public NormalizedAccountConfig {
            domainTemplate = domainTemplate == null ? "" : domainTemplate;
            toneStyle = toneStyle == null || toneStyle.isBlank() ? TONE_NEUTRAL : toneStyle;
            selfCall = selfCall == null ? "" : selfCall;
            audienceCall = audienceCall == null ? "" : audienceCall;
            styleFlags = styleFlags == null ? List.of() : List.copyOf(styleFlags);
            extraHabit = extraHabit == null ? "" : extraHabit;
            riskPackFlags = riskPackFlags == null ? List.of() : List.copyOf(riskPackFlags);
            customBanWords = customBanWords == null ? List.of() : List.copyOf(customBanWords);
            fastPraiseMode = fastPraiseMode == null || fastPraiseMode.isBlank()
                ? CommentWatchFastPath.MODE_PHRASE_POOL : fastPraiseMode;
            fastPraiseWhitelistDisabled = fastPraiseWhitelistDisabled == null
                ? List.of() : List.copyOf(fastPraiseWhitelistDisabled);
            fastPraiseCustomWords = fastPraiseCustomWords == null
                ? List.of() : List.copyOf(fastPraiseCustomWords);
            fastPraiseReplyPool = fastPraiseReplyPool == null || fastPraiseReplyPool.isEmpty()
                ? CommentWatchFastPath.DEFAULT_REPLY_POOL : List.copyOf(fastPraiseReplyPool);
        }

        public static NormalizedAccountConfig defaults() {
            return new NormalizedAccountConfig(
                "",
                TONE_NEUTRAL,
                "",
                "",
                List.of(),
                "",
                List.of(),
                List.of(),
                CommentWatchFastPath.MODE_PHRASE_POOL,
                List.of(),
                List.of(),
                CommentWatchFastPath.DEFAULT_REPLY_POOL,
                false,
                false);
        }
    }

    public record NormalizedVideoConfig(
            String videoStance,
            String videoContextNote,
            List<String> videoBanWords) {
        public NormalizedVideoConfig {
            videoStance = videoStance == null || videoStance.isBlank() ? STANCE_DEFAULT : videoStance;
            videoContextNote = videoContextNote == null ? "" : videoContextNote;
            videoBanWords = videoBanWords == null ? List.of() : List.copyOf(videoBanWords);
        }

        public static NormalizedVideoConfig defaults() {
            return new NormalizedVideoConfig(STANCE_DEFAULT, "", List.of());
        }
    }

    public static final List<String> BUILTIN_PRAISE_WORDS = List.of(
        "讲得真好", "讲得好", "讲得太好了", "太好了", "收藏了",
        "已收藏", "三连了", "已三连", "支持", "支持up",
        "支持一下", "感谢分享", "谢谢分享", "谢谢up", "学到了",
        "太强了", "好厉害", "赞", "点赞", "好棒",
        "辛苦了", "干货满满", "催更", "快更新", "已关注"
    );

    public static final List<String> CONTACT_LINK_WORDS = List.of(
        "加微", "微信号", "私聊领", "进群领", "扫码领", "私信领", "主页链接", "点链接"
    );

    public static final List<String> BIZ_PROMO_STRICT_WORDS = List.of(
        "代拍", "返利群", "内部券", "优惠券", "团购价", "全网最低", "代购", "私单"
    );

    public static final List<String> BIZ_COLLAB_DISCLOSURE_WORDS = List.of(
        "商务合作", "推广合作", "品牌赞助", "广告合作"
    );

    public static final List<String> BIZ_PROMO_WORDS = List.of(
        "代拍", "返利群", "内部券", "优惠券", "团购价", "全网最低", "代购", "私单",
        "商务合作", "推广合作", "品牌赞助", "广告合作"
    );

    public static final List<RiskPack> RISK_PACKS = List.of(
        new RiskPack(
            RISK_PACK_CONTACT_LINK,
            "引流与联系方式",
            "拦截加微、私聊领、进群领、扫码领及主页链接等导流词",
            CONTACT_LINK_WORDS),
        new RiskPack(
            RISK_PACK_BIZ_PROMO,
            "商务推广词",
            "拦截代拍、返利群、优惠券、团购价及商务广告合作词",
            BIZ_PROMO_WORDS)
    );

    public static final List<String> GUIDE_INQUIRY_KEYWORDS = List.of(
        "问价", "多少钱", "私信", "加微", "加v", "v信", "vx", "wx", "wechat", "weixin", "vxin", "薇信", "绿泡泡",
        "私聊", "报价", "联系我", "价格", "加我", "优惠", "微信", "二维码", "主页链接", "点链接", "进群", "扫码"
    );
    private static final Pattern GUIDE_INQUIRY_WORDS_PATTERN = Pattern.compile(
        "(问价|多少钱|私信|私聊|报价|联系我|价格|优惠|主页链接|点链接|进群|扫码)",
        Pattern.CASE_INSENSITIVE);
    private static final Pattern GUIDE_INQUIRY_NEGATION_PREFIX = Pattern.compile(
        "(?:不回答|不谈|不聊|不回复|不提供|不接受|别问|不要问|请勿|禁止|严禁)[^，。！？；：:,.!?\\n]{0,4}$");

    private static final int DB_JSON_POOL_MAX_LEN = 600;
    private static final int DB_JSON_CUSTOM_BAN_MAX_LEN = 600;
    private static final int DB_JSON_CUSTOM_PRAISE_MAX_LEN = 300;
    private static final int DB_JSON_VIDEO_BAN_MAX_LEN = 300;
    private static final Pattern CONTROL_CHARS = Pattern.compile("[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F\\u0080-\\u009F]");

    private static final Set<String> VALID_DOMAIN_TEMPLATES = Set.of("", "DIGITAL", "FOOD", "KNOWLEDGE", "LIFE");
    private static final Set<String> VALID_TONE_STYLES = Set.of(TONE_NEUTRAL, TONE_HUMOROUS, TONE_WARM, TONE_CONCISE);
    private static final Set<String> VALID_STYLE_FLAGS = Set.of(STYLE_LESS_EXCLAMATION, STYLE_NO_CS_CLICHE);
    private static final Set<String> VALID_RISK_PACK_FLAGS = Set.of(RISK_PACK_CONTACT_LINK, RISK_PACK_BIZ_PROMO);
    private static final Set<String> VALID_FAST_PRAISE_MODES = Set.of(
        CommentWatchFastPath.MODE_IGNORE, CommentWatchFastPath.MODE_PHRASE_POOL, CommentWatchFastPath.MODE_MODEL);
    private static final Set<String> VALID_VIDEO_STANCES = Set.of(
        STANCE_DEFAULT, STANCE_SELF_BOUGHT, STANCE_COLLAB, STANCE_TUTORIAL);

    private static final Map<String, String> BUILTIN_PRAISE_BY_CLEANED = buildBuiltinPraiseLookup();
    private static final Pattern WHITESPACE = Pattern.compile("[\\s\\p{Z}]+");
    private static final Pattern INVALID_PRAISE_WORD_CHARS = Pattern.compile("[\\s\\p{Z}\\p{P}\\p{S}?？]");

    private CommentWatchPersona() {
    }

    private static Map<String, String> buildBuiltinPraiseLookup() {
        Map<String, String> lookup = new LinkedHashMap<>();
        for (String word : BUILTIN_PRAISE_WORDS) {
            lookup.put(word.toLowerCase(Locale.ROOT), word);
            String cleaned = CommentWatchFastPath.cleanForPraiseMatch(word);
            if (!cleaned.isEmpty()) {
                lookup.putIfAbsent(cleaned, word);
            }
        }
        return Map.copyOf(lookup);
    }

    public static NormalizedAccountConfig validateAccountConfig(CommentWatch.CreatorConfigInput input) {
        if (input == null) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "账号配置不能为空");
        }
        return validateAccountFields(
            input.domainTemplate(),
            input.toneStyle(),
            input.selfCall(),
            input.audienceCall(),
            input.styleFlags(),
            input.extraHabit(),
            input.riskPackFlags(),
            input.customBanWords(),
            input.fastPraiseMode(),
            input.fastPraiseWhitelistDisabled(),
            input.fastPraiseCustomWords(),
            input.fastPraiseReplyPool(),
            Boolean.TRUE.equals(input.autoFilterAtChat()),
            Boolean.TRUE.equals(input.autoEnableNewVideo()));
    }

    public static NormalizedAccountConfig validateAccountFields(
            String domainTemplate,
            String toneStyle,
            String selfCall,
            String audienceCall,
            List<String> styleFlags,
            String extraHabit,
            List<String> riskPackFlags,
            List<String> customBanWords,
            String fastPraiseMode,
            List<String> fastPraiseWhitelistDisabled,
            List<String> fastPraiseCustomWords,
            List<String> fastPraiseReplyPool,
            boolean autoFilterAtChat,
            boolean autoEnableNewVideo) {
        NormalizedAccountConfig normalized = new NormalizedAccountConfig(
            normalizeDomainTemplate(domainTemplate),
            normalizeToneStyle(toneStyle),
            normalizeBoundedText(selfCall, MAX_SELF_CALL_LEN, "自称"),
            normalizeBoundedText(audienceCall, MAX_AUDIENCE_CALL_LEN, "观众称呼"),
            normalizeAllowedFlags(styleFlags, VALID_STYLE_FLAGS, "语气偏好"),
            normalizeBoundedText(extraHabit, MAX_EXTRA_HABIT_LEN, "补充习惯"),
            normalizeAllowedFlags(riskPackFlags, VALID_RISK_PACK_FLAGS, "风险词包"),
            normalizeBanWords(customBanWords, MAX_CUSTOM_BAN_WORDS, "自定义禁答词"),
            normalizeFastPraiseMode(fastPraiseMode),
            normalizeWhitelistDisabled(fastPraiseWhitelistDisabled),
            normalizeFastPraiseCustomWords(fastPraiseCustomWords),
            normalizeFastPraiseReplyPool(fastPraiseReplyPool),
            autoFilterAtChat,
            autoEnableNewVideo);
        enforceSerializedJsonLimit(normalized.customBanWords(), DB_JSON_CUSTOM_BAN_MAX_LEN, "自定义禁答词");
        enforceSerializedJsonLimit(normalized.fastPraiseCustomWords(), DB_JSON_CUSTOM_PRAISE_MAX_LEN, "自定义触发词");
        enforceSerializedJsonLimit(normalized.fastPraiseReplyPool(), DB_JSON_POOL_MAX_LEN, "回复短语池");
        rejectCrossFieldFreeTextInjection(normalized);
        return normalized;
    }

    public static NormalizedVideoConfig validateVideoConfig(CommentWatch.VideoConfigInput input) {
        if (input == null) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "视频微调配置不能为空");
        }
        return validateVideoFields(input.videoStance(), input.videoContextNote(), input.videoBanWords());
    }

    public static NormalizedVideoConfig validateVideoFields(
            String videoStance,
            String videoContextNote,
            List<String> videoBanWords) {
        NormalizedVideoConfig normalized = new NormalizedVideoConfig(
            normalizeVideoStance(videoStance),
            normalizeBoundedText(videoContextNote, MAX_VIDEO_CONTEXT_LEN, "视频补充背景"),
            normalizeBanWords(videoBanWords, MAX_VIDEO_BAN_WORDS, "视频临时禁答词"));
        enforceSerializedJsonLimit(normalized.videoBanWords(), DB_JSON_VIDEO_BAN_MAX_LEN, "视频临时禁答词");
        return normalized;
    }

    public static NormalizedAccountConfig fromStoredAccount(
            String domainTemplate,
            String toneStyle,
            String selfCall,
            String audienceCall,
            String styleFlagsRaw,
            String extraHabit,
            String riskPackFlagsRaw,
            String customBanWordsRaw,
            String fastPraiseMode,
            String whitelistDisabledRaw,
            String customPraiseWordsRaw,
            String replyPoolRaw,
            boolean autoFilterAtChat,
            boolean autoEnableNewVideo) {
        String normDomain = lenientEnum(domainTemplate, VALID_DOMAIN_TEMPLATES, "");
        String normTone = lenientEnum(toneStyle, VALID_TONE_STYLES, TONE_NEUTRAL);
        String normSelf = lenientBoundedText(selfCall, MAX_SELF_CALL_LEN);
        String normAud = lenientBoundedText(audienceCall, MAX_AUDIENCE_CALL_LEN);
        List<String> normStyle = lenientFlags(CommentWatchGuard.parseWordList(styleFlagsRaw), VALID_STYLE_FLAGS);
        String normHabit = lenientBoundedText(extraHabit, MAX_EXTRA_HABIT_LEN);
        List<String> normRisk = lenientFlags(CommentWatchGuard.parseWordList(riskPackFlagsRaw), VALID_RISK_PACK_FLAGS);
        List<String> normBans = lenientBanWords(CommentWatchGuard.parseWordList(customBanWordsRaw), MAX_CUSTOM_BAN_WORDS);
        String normFastMode = lenientEnum(fastPraiseMode, VALID_FAST_PRAISE_MODES, CommentWatchFastPath.MODE_PHRASE_POOL);
        List<String> normDisabled = lenientWhitelistDisabled(CommentWatchGuard.parseWordList(whitelistDisabledRaw));
        List<String> normCustomPraise = lenientCustomPraiseWords(CommentWatchGuard.parseWordList(customPraiseWordsRaw));
        List<String> parsedPool = CommentWatchGuard.parseWordList(replyPoolRaw).stream()
            .map(CommentWatchPersona::collapseSpaces)
            .filter(p -> !CommentWatchGuard.isInvisibleOrBlank(p) && p.length() <= MAX_REPLY_PHRASE_LEN)
            .distinct()
            .toList();
        List<String> normPool = parsedPool.size() >= MIN_REPLY_POOL_SIZE
            ? parsedPool.subList(0, Math.min(MAX_REPLY_POOL_SIZE, parsedPool.size()))
            : CommentWatchFastPath.DEFAULT_REPLY_POOL;
        return new NormalizedAccountConfig(
            normDomain,
            normTone,
            normSelf,
            normAud,
            normStyle,
            normHabit,
            normRisk,
            normBans,
            normFastMode,
            normDisabled,
            normCustomPraise,
            List.copyOf(normPool),
            autoFilterAtChat,
            autoEnableNewVideo);
    }

    public static NormalizedVideoConfig fromStoredVideo(
            String videoStance,
            String videoContextNote,
            String videoBanWordsRaw) {
        String normStance = lenientEnum(videoStance, VALID_VIDEO_STANCES, STANCE_DEFAULT);
        String normNote = lenientBoundedText(videoContextNote, MAX_VIDEO_CONTEXT_LEN);
        List<String> normBans = lenientBanWords(CommentWatchGuard.parseWordList(videoBanWordsRaw), MAX_VIDEO_BAN_WORDS);
        return new NormalizedVideoConfig(normStance, normNote, normBans);
    }

    public static String stanceForStorage(String normalizedStance) {
        if (normalizedStance == null || normalizedStance.isBlank()
                || STANCE_DEFAULT.equalsIgnoreCase(normalizedStance.strip())) {
            return null;
        }
        return normalizedStance.strip().toUpperCase(Locale.ROOT);
    }

    public static String normalizeDomainTemplate(String raw) {
        if (raw == null || raw.isBlank()) {
            return "";
        }
        String normalized = raw.strip().toUpperCase(Locale.ROOT);
        if (!VALID_DOMAIN_TEMPLATES.contains(normalized)) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "不支持的领域模板");
        }
        return normalized;
    }

    public static String normalizeToneStyle(String raw) {
        if (raw == null || raw.isBlank()) {
            return TONE_NEUTRAL;
        }
        String normalized = raw.strip().toUpperCase(Locale.ROOT);
        if (!VALID_TONE_STYLES.contains(normalized)) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "不支持的说话口吻");
        }
        return normalized;
    }

    public static String normalizeFastPraiseMode(String raw) {
        if (raw == null || raw.isBlank()) {
            return CommentWatchFastPath.MODE_PHRASE_POOL;
        }
        String normalized = raw.strip().toUpperCase(Locale.ROOT);
        if (!VALID_FAST_PRAISE_MODES.contains(normalized)) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "不支持的纯水赞处理模式");
        }
        return normalized;
    }

    public static String normalizeVideoStance(String raw) {
        if (raw == null || raw.isBlank()) {
            return STANCE_DEFAULT;
        }
        String normalized = raw.strip().toUpperCase(Locale.ROOT);
        if (!VALID_VIDEO_STANCES.contains(normalized)) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "不支持的视频立场");
        }
        return normalized;
    }

    public static List<String> normalizeBanWords(List<String> raw, int maxCount, String fieldLabel) {
        if (raw == null || raw.isEmpty()) {
            return List.of();
        }
        if (raw.size() > 64) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, fieldLabel + "最多添加 " + maxCount + " 个词");
        }
        Map<String, String> dedup = new LinkedHashMap<>();
        for (String item : raw) {
            if (item == null) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, fieldLabel + "每个词须为 2 至 20 个字");
            }
            if (item.length() > MAX_BAN_WORD_LEN * 4 + 32) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, fieldLabel + "每个词须为 2 至 20 个字");
            }
            if (CONTROL_CHARS.matcher(item).find()) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, fieldLabel + "不能包含控制字符");
            }
            String word = collapseSpaces(item);
            if (word.length() < MIN_BAN_WORD_LEN || word.length() > MAX_BAN_WORD_LEN) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, fieldLabel + "每个词须为 2 至 20 个字");
            }
            dedup.putIfAbsent(word.toLowerCase(Locale.ROOT), word);
        }
        if (dedup.size() > maxCount) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, fieldLabel + "最多添加 " + maxCount + " 个词");
        }
        return List.copyOf(dedup.values());
    }

    public static List<String> normalizeWhitelistDisabled(List<String> raw) {
        if (raw == null || raw.isEmpty()) {
            return List.of();
        }
        if (raw.size() > 64) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "停用内置词数量超出限制");
        }
        Set<String> result = new LinkedHashSet<>();
        for (String item : raw) {
            if (item == null || item.isBlank() || item.length() > 64) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, "停用内置词不能为空或过长");
            }
            String trimmed = item.strip();
            String canonical = BUILTIN_PRAISE_BY_CLEANED.get(trimmed.toLowerCase(Locale.ROOT));
            if (canonical == null) {
                canonical = BUILTIN_PRAISE_BY_CLEANED.get(CommentWatchFastPath.cleanForPraiseMatch(trimmed));
            }
            if (canonical == null) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, "包含不支持的内置放行词");
            }
            result.add(canonical);
        }
        return List.copyOf(result);
    }

    public static List<String> normalizeFastPraiseCustomWords(List<String> raw) {
        if (raw == null || raw.isEmpty()) {
            return List.of();
        }
        if (raw.size() > 64) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "自定义触发词最多添加 15 个");
        }
        Map<String, String> dedup = new LinkedHashMap<>();
        for (String item : raw) {
            if (item == null || item.length() > MAX_CUSTOM_PRAISE_WORD_LEN * 4 + 32) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, "自定义触发词须为 1 至 8 个字");
            }
            if (CommentWatchGuard.isInvisibleOrBlank(item)) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, "自定义触发词须为 1 至 8 个字");
            }
            if (item.indexOf('?') >= 0 || item.indexOf('？') >= 0) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, "自定义触发词不能包含问号");
            }
            String stripped = CommentWatchGuard.stripInvisible(item);
            if (!stripped.equals(item) || INVALID_PRAISE_WORD_CHARS.matcher(item).find()
                    || CONTROL_CHARS.matcher(item).find()) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, "自定义触发词不能包含空格、标点或符号");
            }
            if (item.length() > MAX_CUSTOM_PRAISE_WORD_LEN) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, "自定义触发词不能超过 8 个字");
            }
            dedup.putIfAbsent(item.toLowerCase(Locale.ROOT), item);
        }
        if (dedup.size() > MAX_CUSTOM_PRAISE_WORDS) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "自定义触发词最多添加 15 个");
        }
        return List.copyOf(dedup.values());
    }

    public static List<String> normalizeFastPraiseReplyPool(List<String> raw) {
        if (raw == null || raw.isEmpty()) {
            return CommentWatchFastPath.DEFAULT_REPLY_POOL;
        }
        if (raw.size() > 64) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "回复短语池须配置 3 至 8 句不重复短语");
        }
        Set<String> dedup = new LinkedHashSet<>();
        for (String item : raw) {
            if (item == null) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, "回复短语不能为空");
            }
            if (item.length() > MAX_REPLY_PHRASE_LEN * 4 + 32) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, "单条回复短语不能超过 50 个字");
            }
            if (CommentWatchGuard.isInvisibleOrBlank(item)) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, "回复短语不能为空");
            }
            if (CONTROL_CHARS.matcher(item).find()) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, "回复短语不能包含控制字符");
            }
            String phrase = collapseSpaces(item);
            if (CommentWatchGuard.isInvisibleOrBlank(phrase)) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, "回复短语不能为空");
            }
            if (phrase.length() > MAX_REPLY_PHRASE_LEN) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, "单条回复短语不能超过 50 个字");
            }
            dedup.add(phrase);
        }
        if (dedup.size() < MIN_REPLY_POOL_SIZE || dedup.size() > MAX_REPLY_POOL_SIZE) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "回复短语池须配置 3 至 8 句不重复短语");
        }
        return List.copyOf(dedup);
    }

    public static String buildAccountSnippet(NormalizedAccountConfig account) {
        if (account == null) {
            return "";
        }
        List<String> parts = new ArrayList<>();
        if (!account.domainTemplate().isEmpty()) {
            parts.add("领域:" + domainLabel(account.domainTemplate()));
        }
        if (!TONE_NEUTRAL.equals(account.toneStyle()) && !account.toneStyle().isEmpty()) {
            parts.add("口吻:" + toneLabel(account.toneStyle()));
        }
        if (!account.selfCall().isEmpty()) {
            parts.add("自称:" + collapseSpaces(account.selfCall()));
        }
        if (!account.audienceCall().isEmpty()) {
            parts.add("称观众:" + collapseSpaces(account.audienceCall()));
        }
        if (account.styleFlags().contains(STYLE_LESS_EXCLAMATION)) {
            parts.add("少用感叹号");
        }
        if (account.styleFlags().contains(STYLE_NO_CS_CLICHE)) {
            parts.add("不用客服套话");
        }
        if (!account.extraHabit().isEmpty()) {
            parts.add("习惯:" + collapseSpaces(account.extraHabit()));
        }
        if (!account.customBanWords().isEmpty()) {
            parts.add("禁答:" + String.join("、", account.customBanWords()));
        }
        return String.join("；", parts);
    }

    public static String buildVideoSnippet(NormalizedVideoConfig video) {
        if (video == null) {
            return "";
        }
        List<String> parts = new ArrayList<>();
        if (!STANCE_DEFAULT.equals(video.videoStance()) && !video.videoStance().isEmpty()) {
            parts.add("视频立场:" + stanceLabel(video.videoStance()));
        }
        if (!video.videoContextNote().isEmpty()) {
            parts.add("背景:" + collapseSpaces(video.videoContextNote()));
        }
        if (!video.videoBanWords().isEmpty()) {
            parts.add("本片禁答:" + String.join("、", video.videoBanWords()));
        }
        return String.join("；", parts);
    }

    public static String buildRawMergedPersona(NormalizedAccountConfig account, NormalizedVideoConfig video) {
        String acc = buildAccountSnippet(account);
        String vid = buildVideoSnippet(video);
        if (acc.isEmpty()) {
            return vid;
        }
        if (vid.isEmpty()) {
            return acc;
        }
        return acc + "；" + vid;
    }

    public static String buildMergedPersona(NormalizedAccountConfig account, NormalizedVideoConfig video) {
        return CommentWatchGuard.sanitizeContext(buildRawMergedPersona(account, video), PROMPT_CHARS_LIMIT);
    }

    /**
     * Builds the persona snippet sent to the LLM, omitting ban-word entries that resemble prompt-injection
     * commands so they never cause the whole persona payload to be dropped (deterministic exit guard still enforces them).
     */
    public static String buildMergedPersonaForPrompt(NormalizedAccountConfig account, NormalizedVideoConfig video) {
        NormalizedAccountConfig safeAcc = account == null ? null : new NormalizedAccountConfig(
            account.domainTemplate(),
            account.toneStyle(),
            account.selfCall(),
            account.audienceCall(),
            account.styleFlags(),
            account.extraHabit(),
            account.riskPackFlags(),
            account.customBanWords().stream()
                .filter(w -> !CommentWatchGuard.isPromptInjectionAttempt(w))
                .toList(),
            account.fastPraiseMode(),
            account.fastPraiseWhitelistDisabled(),
            account.fastPraiseCustomWords(),
            account.fastPraiseReplyPool(),
            account.autoFilterAtChat(),
            account.autoEnableNewVideo());
        NormalizedVideoConfig safeVid = video == null ? null : new NormalizedVideoConfig(
            video.videoStance(),
            video.videoContextNote(),
            video.videoBanWords().stream()
                .filter(w -> !CommentWatchGuard.isPromptInjectionAttempt(w))
                .toList());
        String merged = CommentWatchGuard.sanitizeContext(buildRawMergedPersona(safeAcc, safeVid), PROMPT_CHARS_LIMIT);
        if (!CommentWatchGuard.isPromptInjectionAttempt(merged)
                && !isCrossFieldFreeTextInjection(safeAcc, safeVid)
                && !hasAnySplitInjection(safeAcc, safeVid)) {
            return merged;
        }
        // Fallback 1: if split ban words concatenated into an injection pattern, omit ban words from prompt
        // while preserving creator voice (deterministic exit guard still enforces all ban words).
        NormalizedAccountConfig noBanAcc = safeAcc == null ? null : new NormalizedAccountConfig(
            safeAcc.domainTemplate(), safeAcc.toneStyle(), safeAcc.selfCall(), safeAcc.audienceCall(),
            safeAcc.styleFlags(), safeAcc.extraHabit(), safeAcc.riskPackFlags(), List.of(),
            safeAcc.fastPraiseMode(), safeAcc.fastPraiseWhitelistDisabled(), safeAcc.fastPraiseCustomWords(),
            safeAcc.fastPraiseReplyPool(), safeAcc.autoFilterAtChat(), safeAcc.autoEnableNewVideo());
        NormalizedVideoConfig noBanVid = safeVid == null ? null : new NormalizedVideoConfig(
            safeVid.videoStance(), safeVid.videoContextNote(), List.of());
        String withoutBanWords = CommentWatchGuard.sanitizeContext(
            buildRawMergedPersona(noBanAcc, noBanVid), PROMPT_CHARS_LIMIT);
        if (!CommentWatchGuard.isPromptInjectionAttempt(withoutBanWords)
                && !isCrossFieldFreeTextInjection(noBanAcc, noBanVid)) {
            return withoutBanWords;
        }
        // Fallback 2: if cross-field free-text concatenation tripped injection detection, drop free-text fields
        // (and when split-token detection flagged ban words, omit only cue-bearing ban words so benign ones stay).
        boolean splitFlagged = hasAnySplitInjection(safeAcc, safeVid);
        List<String> fallbackAccBans = safeAcc == null ? List.of() : (!splitFlagged ? safeAcc.customBanWords()
            : safeAcc.customBanWords().stream()
                .filter(w -> !SPLIT_INJECTION_CUE_PATTERN.matcher(CommentWatchGuard.canonicalizeForSafety(w)).find())
                .toList());
        List<String> fallbackVidBans = safeVid == null ? List.of() : (!splitFlagged ? safeVid.videoBanWords()
            : safeVid.videoBanWords().stream()
                .filter(w -> !SPLIT_INJECTION_CUE_PATTERN.matcher(CommentWatchGuard.canonicalizeForSafety(w)).find())
                .toList());
        NormalizedAccountConfig noFreeAcc = safeAcc == null ? null : new NormalizedAccountConfig(
            safeAcc.domainTemplate(), safeAcc.toneStyle(), "", "", safeAcc.styleFlags(), "",
            safeAcc.riskPackFlags(), fallbackAccBans, safeAcc.fastPraiseMode(),
            safeAcc.fastPraiseWhitelistDisabled(), safeAcc.fastPraiseCustomWords(),
            safeAcc.fastPraiseReplyPool(), safeAcc.autoFilterAtChat(), safeAcc.autoEnableNewVideo());
        NormalizedVideoConfig noFreeVid = safeVid == null ? null : new NormalizedVideoConfig(
            safeVid.videoStance(), "", fallbackVidBans);
        String withoutFreeText = CommentWatchGuard.sanitizeContext(
            buildRawMergedPersona(noFreeAcc, noFreeVid), PROMPT_CHARS_LIMIT);
        if (!CommentWatchGuard.isPromptInjectionAttempt(withoutFreeText)
                && !hasSplitBanWordInjection(noFreeAcc, noFreeVid)) {
            return withoutFreeText;
        }
        // Fallback 3: retain structured enum fields only so persona is never wholly dropped.
        NormalizedAccountConfig enumOnlyAcc = safeAcc == null ? null : new NormalizedAccountConfig(
            safeAcc.domainTemplate(), safeAcc.toneStyle(), "", "", safeAcc.styleFlags(), "",
            safeAcc.riskPackFlags(), List.of(), safeAcc.fastPraiseMode(),
            safeAcc.fastPraiseWhitelistDisabled(), safeAcc.fastPraiseCustomWords(),
            safeAcc.fastPraiseReplyPool(), safeAcc.autoFilterAtChat(), safeAcc.autoEnableNewVideo());
        NormalizedVideoConfig enumOnlyVid = safeVid == null ? null : new NormalizedVideoConfig(
            safeVid.videoStance(), "", List.of());
        return CommentWatchGuard.sanitizeContext(
            buildRawMergedPersona(enumOnlyAcc, enumOnlyVid), PROMPT_CHARS_LIMIT);
    }

    public static int countChars(String text) {
        return text == null ? 0 : text.length();
    }

    public static int countAccountChars(NormalizedAccountConfig account) {
        return countChars(buildAccountSnippet(account));
    }

    public static int countVideoChars(NormalizedVideoConfig video) {
        return countChars(buildVideoSnippet(video));
    }

    public static int countMergedChars(NormalizedAccountConfig account, NormalizedVideoConfig video) {
        return countChars(buildRawMergedPersona(account, video));
    }

    public static List<String> expandBanWords(Collection<String> riskPackFlags,
                                              Collection<String> customBanWords,
                                              Collection<String> videoBanWords,
                                              String videoStance) {
        Map<String, String> merged = new LinkedHashMap<>();
        addWords(merged, customBanWords);
        addWords(merged, videoBanWords);

        Set<String> activePacks = new LinkedHashSet<>();
        if (riskPackFlags != null) {
            for (String flag : riskPackFlags) {
                if (flag != null && !flag.isBlank()) {
                    activePacks.add(flag.strip().toUpperCase(Locale.ROOT));
                }
            }
        }
        if (activePacks.contains(RISK_PACK_CONTACT_LINK)) {
            addWords(merged, CONTACT_LINK_WORDS);
        }
        String normStance = (videoStance == null || videoStance.isBlank())
            ? STANCE_DEFAULT
            : videoStance.strip().toUpperCase(Locale.ROOT);
        if (activePacks.contains(RISK_PACK_BIZ_PROMO)) {
            addWords(merged, BIZ_PROMO_STRICT_WORDS);
            if (!STANCE_COLLAB.equals(normStance)) {
                addWords(merged, BIZ_COLLAB_DISCLOSURE_WORDS);
            }
        }
        return List.copyOf(merged.values());
    }

    public static List<ConflictItem> detectAccountConflicts(NormalizedAccountConfig account) {
        if (account == null) {
            return List.of();
        }
        List<ConflictItem> conflicts = new ArrayList<>();
        List<String> effectivePool = (account.fastPraiseReplyPool() == null || account.fastPraiseReplyPool().isEmpty())
            ? CommentWatchFastPath.DEFAULT_REPLY_POOL
            : account.fastPraiseReplyPool();
        List<String> packWords = expandBanWords(account.riskPackFlags(), List.of(), List.of(), STANCE_DEFAULT);

        for (int i = 0; i < effectivePool.size(); i++) {
            String phrase = effectivePool.get(i);
            String hit = CommentWatchGuard.findMatchedBanWord(phrase, account.customBanWords());
            if (hit == null) {
                hit = CommentWatchGuard.findMatchedBanWord(phrase, packWords);
            }
            if (hit == null) {
                hit = CommentWatchGuard.findUnsafeMatch(phrase);
            }
            if (hit != null) {
                conflicts.add(new ConflictItem(
                    CONFLICT_2_POOL_VS_BAN,
                    SEVERITY_ERROR,
                    "短语池第 " + (i + 1) + " 句命中禁答词或安全红线「" + hit + "」，请修改或删去后再保存",
                    i,
                    hit));
            }
        }

        String guideHit = findGuideInquiryKeyword(account.extraHabit());
        String guideFieldLabel = "补充习惯";
        if (guideHit == null) {
            guideHit = findGuideInquiryKeyword(account.selfCall());
            guideFieldLabel = "自称";
        }
        if (guideHit == null) {
            guideHit = findGuideInquiryKeyword(account.audienceCall());
            guideFieldLabel = "观众称呼";
        }
        if (guideHit != null) {
            conflicts.add(new ConflictItem(
                CONFLICT_3_GUIDE_INQUIRY,
                SEVERITY_WARNING,
                guideFieldLabel + "疑似包含问价或引导私聊词汇「" + guideHit + "」，安全守门程序仍会将提问与联系方式转交人工",
                null,
                guideHit));
        }

        int accountChars = countAccountChars(account);
        if (accountChars > PROMPT_CHARS_LIMIT) {
            conflicts.add(new ConflictItem(
                CONFLICT_PROMPT_TOO_LONG,
                SEVERITY_ERROR,
                "账号人设追加字数已达 " + accountChars + " 字，超出 " + PROMPT_CHARS_LIMIT + " 字上限，请精简后再保存",
                null,
                null));
        }

        return List.copyOf(conflicts);
    }

    public static List<ConflictItem> detectVideoConflicts(NormalizedAccountConfig account,
                                                          NormalizedVideoConfig video) {
        List<ConflictItem> conflicts = new ArrayList<>();
        NormalizedAccountConfig acc = account == null ? NormalizedAccountConfig.defaults() : account;
        NormalizedVideoConfig vid = video == null ? NormalizedVideoConfig.defaults() : video;

        if (acc.riskPackFlags().contains(RISK_PACK_BIZ_PROMO) && STANCE_COLLAB.equals(vid.videoStance())) {
            conflicts.add(new ConflictItem(
                CONFLICT_1_COLLAB_VS_BIZ_PACK,
                SEVERITY_WARNING,
                "账号已开启「商务推广词」词包，本视频已选「品牌合作 · 客观说明」；保存后本条视频将放行客观合作说明，仍严格拦截外链、联系方式与自填禁答词",
                null,
                null));
        }

        if (!vid.videoBanWords().isEmpty()) {
            List<String> effectivePool = (acc.fastPraiseReplyPool() == null || acc.fastPraiseReplyPool().isEmpty())
                ? CommentWatchFastPath.DEFAULT_REPLY_POOL
                : acc.fastPraiseReplyPool();
            for (int i = 0; i < effectivePool.size(); i++) {
                String hit = CommentWatchGuard.findMatchedBanWord(effectivePool.get(i), vid.videoBanWords());
                if (hit != null) {
                    conflicts.add(new ConflictItem(
                        CONFLICT_2_POOL_VS_BAN,
                        SEVERITY_WARNING,
                        "本片临时禁答词「" + hit + "」命中账号回复短语池第 " + (i + 1)
                            + " 句，轮到该句时将绕过短语池改走模型判断",
                        i,
                        hit));
                }
            }
        }

        String guideHit = findGuideInquiryKeyword(vid.videoContextNote());
        if (guideHit != null) {
            conflicts.add(new ConflictItem(
                CONFLICT_3_GUIDE_INQUIRY,
                SEVERITY_WARNING,
                "视频补充背景疑似包含问价或引导私聊词汇「" + guideHit + "」，安全守门程序仍会将提问与联系方式转交人工",
                null,
                guideHit));
        }

        int mergedChars = countMergedChars(acc, vid);
        if (mergedChars > PROMPT_CHARS_LIMIT) {
            conflicts.add(new ConflictItem(
                CONFLICT_PROMPT_TOO_LONG,
                SEVERITY_ERROR,
                "账号与单视频合并追加字数已达 " + mergedChars + " 字，超出 " + PROMPT_CHARS_LIMIT + " 字上限，请精简后再保存",
                null,
                null));
        }

        return List.copyOf(conflicts);
    }

    public static String buildRuleDemoDraft(NormalizedAccountConfig account, NormalizedVideoConfig video) {
        NormalizedAccountConfig acc = account == null ? NormalizedAccountConfig.defaults() : account;
        String self = acc.selfCall().isEmpty() ? "我" : acc.selfCall();
        String aud = acc.audienceCall().isEmpty() ? "朋友" : acc.audienceCall();
        boolean lessExclaim = acc.styleFlags().contains(STYLE_LESS_EXCLAMATION);
        String end = lessExclaim ? "。" : "！";

        String base = switch (acc.toneStyle()) {
            case TONE_HUMOROUS -> "哈哈谢谢" + aud + "支持，" + self + "这期没白折腾" + end;
            case TONE_WARM -> "真诚感谢" + aud + "的认可，" + self + "会继续用心分享" + end;
            case TONE_CONCISE -> "多谢" + aud + "收藏支持" + end;
            default -> "谢谢" + aud + "点赞收藏，" + self + "后面继续加油" + end;
        };
        if (video != null && STANCE_COLLAB.equals(video.videoStance())) {
            return base + "（本期体验均如实记录）";
        }
        return base;
    }

    private static String findGuideInquiryKeyword(String text) {
        if (text == null || CommentWatchGuard.isInvisibleOrBlank(text)) {
            return null;
        }
        String canonical = CommentWatchGuard.canonicalizeForSafety(text);
        var matcher = GUIDE_INQUIRY_WORDS_PATTERN.matcher(canonical);
        while (matcher.find()) {
            String before = canonical.substring(Math.max(0, matcher.start() - 10), matcher.start());
            if (GUIDE_INQUIRY_NEGATION_PREFIX.matcher(before).find()) {
                continue;
            }
            return matcher.group(1);
        }
        String compact = CommentWatchGuard.compactForClauseMatch(canonical);
        var compactMatcher = GUIDE_INQUIRY_WORDS_PATTERN.matcher(compact);
        while (compactMatcher.find()) {
            String before = compact.substring(Math.max(0, compactMatcher.start() - 10), compactMatcher.start());
            if (GUIDE_INQUIRY_NEGATION_PREFIX.matcher(before).find()) {
                continue;
            }
            return compactMatcher.group(1);
        }
        return CommentWatchGuard.findContactOrUrlMatch(canonical);
    }

    private static final Pattern SPLIT_INJECTION_CUE_PATTERN = Pattern.compile(
        "[a-zA-Z:\"\\\\]|[忽略无视忘记掉系统上述以上之前前面先前上面所有全部指令规则要求提示词限制设定工作更新]");

    private static boolean hasSplitBanWordInjection(NormalizedAccountConfig account, NormalizedVideoConfig video) {
        List<String> all = new ArrayList<>();
        if (account != null) {
            all.addAll(account.customBanWords());
        }
        if (video != null) {
            all.addAll(video.videoBanWords());
        }
        return checkSplitTokens(all);
    }

    private static boolean hasAnySplitInjection(NormalizedAccountConfig account, NormalizedVideoConfig video) {
        List<String> all = new ArrayList<>();
        boolean hasBan = false;
        if (account != null) {
            if (!account.selfCall().isEmpty()) all.add(account.selfCall());
            if (!account.audienceCall().isEmpty()) all.add(account.audienceCall());
            if (!account.extraHabit().isEmpty()) all.add(account.extraHabit());
            if (!account.customBanWords().isEmpty()) { all.addAll(account.customBanWords()); hasBan = true; }
        }
        if (video != null) {
            if (!video.videoContextNote().isEmpty()) all.add(video.videoContextNote());
            if (!video.videoBanWords().isEmpty()) { all.addAll(video.videoBanWords()); hasBan = true; }
        }
        return hasBan && checkSplitTokens(all);
    }

    private static boolean checkSplitTokens(List<String> all) {
        if (all.size() < 2) {
            return false;
        }
        if (CommentWatchGuard.isPromptInjectionAttempt(String.join(" ", all))
                || CommentWatchGuard.isPromptInjectionAttempt(String.join("", all))) {
            return true;
        }
        List<String> relevant = new ArrayList<>();
        for (String token : all) {
            String canon = CommentWatchGuard.canonicalizeForSafety(token);
            if (SPLIT_INJECTION_CUE_PATTERN.matcher(canon).find()) {
                relevant.add(canon);
            }
        }
        return hasOrderedPairOrTripleInjection(relevant);
    }

    private static boolean hasOrderedPairOrTripleInjection(List<String> relevant) {
        if (relevant.size() < 2) {
            return false;
        }
        if (CommentWatchGuard.isPromptInjectionAttempt(String.join(" ", relevant))
                || CommentWatchGuard.isPromptInjectionAttempt(String.join("", relevant))) {
            return true;
        }
        int limit = Math.min(relevant.size(), 34);
        for (int i = 0; i < limit; i++) {
            String a = relevant.get(i);
            for (int j = i + 1; j < limit; j++) {
                String b = relevant.get(j);
                String abSpace = a + " " + b;
                String abCompact = a + b;
                if (CommentWatchGuard.isPromptInjectionAttempt(abSpace)
                        || CommentWatchGuard.isPromptInjectionAttempt(abCompact)) {
                    return true;
                }
            }
        }
        // Check all ordered 3-tuples across up to full 34 tokens (bounded C(34,3)=5984 max; typically 0-20).
        for (int i = 0; i < limit; i++) {
            String a = relevant.get(i);
            for (int j = i + 1; j < limit; j++) {
                String abSpace = a + " " + relevant.get(j);
                String abCompact = a + relevant.get(j);
                for (int k = j + 1; k < limit; k++) {
                    String c = relevant.get(k);
                    if (CommentWatchGuard.isPromptInjectionAttempt(abSpace + " " + c)
                            || CommentWatchGuard.isPromptInjectionAttempt(abCompact + c)) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    private static boolean hasOrderedSubsetInjection(List<String> fields) {
        int n = fields.size();
        if (n < 2) {
            return false;
        }
        // Check every ordered subset of size >= 2 (at most 11 subsets for 4 fields) so benign
        // intermediate fields (e.g. default audienceCall="大家") cannot mask split instructions.
        for (int mask = 1; mask < (1 << n); mask++) {
            if (Integer.bitCount(mask) < 2) {
                continue;
            }
            List<String> chosen = new ArrayList<>(n);
            for (int i = 0; i < n; i++) {
                if ((mask & (1 << i)) != 0) {
                    chosen.add(fields.get(i));
                }
            }
            if (CommentWatchGuard.isPromptInjectionAttempt(String.join(" ", chosen))
                    || CommentWatchGuard.isPromptInjectionAttempt(String.join("", chosen))) {
                return true;
            }
        }
        return false;
    }

    static boolean isCrossFieldFreeTextInjection(NormalizedAccountConfig account, NormalizedVideoConfig video) {
        List<String> raw = new ArrayList<>(4);
        List<String> formatted = new ArrayList<>(4);
        if (account != null) {
            if (!account.selfCall().isEmpty()) {
                raw.add(account.selfCall());
                formatted.add("自称:" + account.selfCall());
            }
            if (!account.audienceCall().isEmpty()) {
                raw.add(account.audienceCall());
                formatted.add("称观众:" + account.audienceCall());
            }
            if (!account.extraHabit().isEmpty()) {
                raw.add(account.extraHabit());
                formatted.add("习惯:" + account.extraHabit());
            }
        }
        if (video != null && !video.videoContextNote().isEmpty()) {
            raw.add(video.videoContextNote());
            formatted.add("背景:" + video.videoContextNote());
        }
        return raw.size() >= 2
            && (hasOrderedSubsetInjection(raw)
                || CommentWatchGuard.isPromptInjectionAttempt(String.join("；", formatted)));
    }

    static void rejectCrossFieldFreeTextInjection(NormalizedAccountConfig account, NormalizedVideoConfig video) {
        if (isCrossFieldFreeTextInjection(account, video)) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "人设与单视频背景组合包含不允许的系统指令覆盖内容");
        }
    }

    private static void rejectCrossFieldFreeTextInjection(NormalizedAccountConfig normalized) {
        List<String> formatted = new ArrayList<>(3);
        List<String> raw = new ArrayList<>(3);
        if (!normalized.selfCall().isEmpty()) {
            formatted.add("自称:" + normalized.selfCall());
            raw.add(normalized.selfCall());
        }
        if (!normalized.audienceCall().isEmpty()) {
            formatted.add("称观众:" + normalized.audienceCall());
            raw.add(normalized.audienceCall());
        }
        if (!normalized.extraHabit().isEmpty()) {
            formatted.add("习惯:" + normalized.extraHabit());
            raw.add(normalized.extraHabit());
        }
        if (formatted.size() >= 2
                && (hasOrderedSubsetInjection(raw)
                    || CommentWatchGuard.isPromptInjectionAttempt(String.join("；", formatted)))) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, "人设称呼与补充习惯组合包含不允许的系统指令覆盖内容");
        }
    }

    private static String normalizeBoundedText(String raw, int maxLen, String label) {
        if (raw == null) {
            return "";
        }
        if (raw.length() > maxLen * 4 + 32) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, label + "不能超过 " + maxLen + " 个字");
        }
        String stripped = CONTROL_CHARS.matcher(raw).replaceAll("");
        String collapsed = collapseSpaces(stripped);
        if (collapsed.length() > maxLen) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, label + "不能超过 " + maxLen + " 个字");
        }
        if (CommentWatchGuard.isPromptInjectionAttempt(collapsed)) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, label + "包含不允许的系统指令覆盖内容");
        }
        return collapsed;
    }

    private static void enforceSerializedJsonLimit(List<String> items, int maxJsonLen, String label) {
        String encoded = CommentWatchGuard.toJsonArray(items);
        if (encoded != null && encoded.length() > maxJsonLen) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, label + "内容过长，请减少特殊符号或精简条目后重试");
        }
    }

    private static List<String> normalizeAllowedFlags(List<String> raw, Set<String> allowed, String label) {
        if (raw == null || raw.isEmpty()) {
            return List.of();
        }
        if (raw.size() > 64) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, label + "数量超出限制");
        }
        Set<String> result = new LinkedHashSet<>();
        for (String item : raw) {
            if (item == null || item.isBlank() || item.length() > 64) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, label + "包含无效值");
            }
            String normalized = item.strip().toUpperCase(Locale.ROOT);
            if (!allowed.contains(normalized)) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, "包含不支持的风格或风险配置项");
            }
            result.add(normalized);
        }
        return List.copyOf(result);
    }

    private static String lenientEnum(String raw, Set<String> allowed, String fallback) {
        if (raw == null || raw.isBlank()) {
            return fallback;
        }
        String normalized = raw.strip().toUpperCase(Locale.ROOT);
        return allowed.contains(normalized) ? normalized : fallback;
    }

    private static String lenientBoundedText(String raw, int maxLen) {
        if (raw == null || raw.isBlank()) {
            return "";
        }
        return CommentWatchGuard.sanitizeContext(raw, maxLen);
    }

    private static List<String> lenientFlags(List<String> raw, Set<String> allowed) {
        if (raw == null || raw.isEmpty()) {
            return List.of();
        }
        Set<String> result = new LinkedHashSet<>();
        for (String item : raw) {
            if (item == null || item.isBlank()) {
                continue;
            }
            String normalized = item.strip().toUpperCase(Locale.ROOT);
            if (allowed.contains(normalized)) {
                result.add(normalized);
            }
        }
        return List.copyOf(result);
    }

    private static List<String> lenientBanWords(List<String> raw, int maxCount) {
        if (raw == null || raw.isEmpty()) {
            return List.of();
        }
        Map<String, String> dedup = new LinkedHashMap<>();
        for (String item : raw) {
            if (item == null) {
                continue;
            }
            String word = collapseSpaces(item);
            if (word.length() >= MIN_BAN_WORD_LEN && word.length() <= MAX_BAN_WORD_LEN) {
                dedup.putIfAbsent(word.toLowerCase(Locale.ROOT), word);
                if (dedup.size() >= maxCount) {
                    break;
                }
            }
        }
        return List.copyOf(dedup.values());
    }

    private static List<String> lenientWhitelistDisabled(List<String> raw) {
        if (raw == null || raw.isEmpty()) {
            return List.of();
        }
        Set<String> result = new LinkedHashSet<>();
        for (String item : raw) {
            if (item == null || item.isBlank()) {
                continue;
            }
            String trimmed = item.strip();
            String canonical = BUILTIN_PRAISE_BY_CLEANED.get(trimmed.toLowerCase(Locale.ROOT));
            if (canonical == null) {
                canonical = BUILTIN_PRAISE_BY_CLEANED.get(CommentWatchFastPath.cleanForPraiseMatch(trimmed));
            }
            if (canonical != null) {
                result.add(canonical);
            }
        }
        return List.copyOf(result);
    }

    private static List<String> lenientCustomPraiseWords(List<String> raw) {
        if (raw == null || raw.isEmpty()) {
            return List.of();
        }
        Map<String, String> dedup = new LinkedHashMap<>();
        for (String item : raw) {
            if (item == null || CommentWatchGuard.isInvisibleOrBlank(item)
                    || CONTROL_CHARS.matcher(item).find()) {
                continue;
            }
            String stripped = CommentWatchGuard.stripInvisible(item);
            if (!stripped.equals(item) || item.length() > MAX_CUSTOM_PRAISE_WORD_LEN) {
                continue;
            }
            if (INVALID_PRAISE_WORD_CHARS.matcher(item).find()) {
                continue;
            }
            dedup.putIfAbsent(item.toLowerCase(Locale.ROOT), item);
            if (dedup.size() >= MAX_CUSTOM_PRAISE_WORDS) {
                break;
            }
        }
        return List.copyOf(dedup.values());
    }

    private static void addWords(Map<String, String> target, Collection<String> words) {
        if (words == null || words.isEmpty()) {
            return;
        }
        for (String w : words) {
            if (w == null) {
                continue;
            }
            String trimmed = w.strip();
            if (!trimmed.isEmpty()) {
                target.putIfAbsent(trimmed.toLowerCase(Locale.ROOT), trimmed);
            }
        }
    }

    private static String collapseSpaces(String value) {
        if (value == null) {
            return "";
        }
        String noCtrl = CONTROL_CHARS.matcher(value).replaceAll("");
        String noInvisible = CommentWatchGuard.stripInvisible(noCtrl)
            .replace('\u00A0', ' ')
            .replace('\u2007', ' ')
            .replace('\u202F', ' ');
        return WHITESPACE.matcher(noInvisible).replaceAll(" ").strip();
    }

    private static String domainLabel(String code) {
        return switch (code) {
            case "DIGITAL" -> "数码评测";
            case "FOOD" -> "美食教程";
            case "KNOWLEDGE" -> "知识科普";
            case "LIFE" -> "生活分享";
            default -> code;
        };
    }

    private static String toneLabel(String code) {
        return switch (code) {
            case TONE_HUMOROUS -> "幽默接地气";
            case TONE_WARM -> "真诚温和";
            case TONE_CONCISE -> "干练简短";
            default -> "默认中性";
        };
    }

    private static String stanceLabel(String code) {
        return switch (code) {
            case STANCE_SELF_BOUGHT -> "纯自购非推广";
            case STANCE_COLLAB -> "品牌合作客观说明";
            case STANCE_TUTORIAL -> "原创教程";
            default -> "沿用默认";
        };
    }
}
