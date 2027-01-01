package com.orangecode.tianmu.application;

import com.orangecode.tianmu.common.ErrorCode;
import com.orangecode.tianmu.exception.BusinessException;

import java.util.ArrayList;
import java.util.Arrays;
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

    public static final List<String> BIZ_PROMO_WORDS = buildBizPromoWords();

    private static List<String> buildBizPromoWords() {
        List<String> combined = new ArrayList<>(BIZ_PROMO_STRICT_WORDS.size() + BIZ_COLLAB_DISCLOSURE_WORDS.size());
        combined.addAll(BIZ_PROMO_STRICT_WORDS);
        combined.addAll(BIZ_COLLAB_DISCLOSURE_WORDS);
        return List.copyOf(combined);
    }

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

    private static final Pattern GUIDE_INQUIRY_WORDS_PATTERN = Pattern.compile(
        "(问价|多少钱|私信|私聊|私我|报价|联系我|价格|优惠|主页链接|点链接|进群|加群|扫码|看置顶|問價|多少錢|私訊|報價|聯繫我|價格|優惠|主頁鏈接|主頁連結|點鏈接|點連結|進群|掃碼|看置頂)",
        Pattern.CASE_INSENSITIVE);
    // Allowlist negation modifiers so affirmative turns ("只/仅/改/转/公屏/免费") never bypass conflict warnings,
    // and guard against double negation or rhetorical framing ("不是/并非/绝非/谁说").
    private static final Pattern GUIDE_INQUIRY_NEGATION_PREFIX = Pattern.compile(
        "(?<!不是)(?<!并非)(?<!绝非)(?<!谁说)(?:(?:不回答|不谈|不聊|不回复|不提供|不接受|别问|不要问|不会提供|拒绝|谢绝|没有|无)"
            + "(?:任何|一切|具体|相关|有关|个人|私人|外部|官方|额外|商品|产品|其他)?"
            + "|(?:请勿|禁止|严禁|不要|(?:^|(?<=[，,。！？；：、\\s你我他她它咱大家请都就也还一定真可千万绝万]))别)"
            + "(?:任何|一切|个人|私人|外部|官方|发|加|点|进|扫|留)?)$");
    private static final Pattern OBFUSCATED_CONTACT_BREAK_SPLIT = Pattern.compile("[：:/、]+");
    // Exclude modifier letters (Lm, e.g. U+02D0) so snippets never collapse terms like "+ː" into "+".
    private static final Pattern SEMANTIC_OPERATOR_BAN_WORD = Pattern.compile(
        "^(?:[\\p{Lu}\\p{Ll}\\p{Lt}\\p{Lo}\\p{Nd}][+#]+|[+#][\\p{Lu}\\p{Ll}\\p{Lt}\\p{Lo}\\p{Nd}]+)$");
    private static final int MAX_SPLIT_INJECTION_TOKENS = 4 + MAX_CUSTOM_BAN_WORDS + MAX_VIDEO_BAN_WORDS;
    private static final Set<String> EXACT_BLOCKED_SINGLE_PRAISE_CHARS = Set.of("糊", "烂", "吐", "滚", "爛", "滾", "蠢");
    private static final Pattern BLOCKED_ENGLISH_PRAISE_PATTERN = Pattern.compile(
        "(?:^|[^a-z0-9])(?:sb|bad|how|why|what|where|when|who|which|help|fake|scam|scammer|trash|fuck|shit|wtf|sucks?|worst|ugly|stupid|idiot|refund)(?:$|[^a-z0-9])");
    private static final Pattern BLOCKED_ENGLISH_UNAMBIGUOUS_PRAISE_PATTERN = Pattern.compile(
        "(?:fuck|shit|scam|scammer|trash|stupid|idiot|wtf)");
    private static final Pattern DEMO_BRACKET_EMOTE_PATTERN = Pattern.compile("\\[[^\\]]{1,12}\\]");
    private static final List<String> BLOCKED_CUSTOM_PRAISE_TERMS = List.of(
        "投诉", "维权", "举报", "骗子", "难看", "难吃", "无语",
        "傻逼", "煞笔", "傻屄", "傻叉", "沙比", "取关",
        "太糊", "太烂", "烂片", "好烂", "真烂", "烂透", "想吐", "吐了", "恶心",
        "滚开", "滚蛋", "滚吧", "快滚", "去死", "真蠢", "蠢货",
        "脑残", "弱智", "智障", "白痴", "废物", "垃圾", "抄袭", "失望",
        "退钱", "退款", "退货", "骗钱", "诈骗", "骗人", "欺诈",
        "曝光", "抵制", "塌房", "报警", "起诉", "赔钱",
        "水军", "割韭菜", "洗稿", "退订", "拉黑", "带货",
        "问价", "报价", "私信", "私聊", "私我", "私发", "求私",
        "求同款", "求资料", "求推荐", "求地址", "求店铺", "求教程", "求配方", "要链接", "领券", "团购", "商单",
        "加群", "进群", "看置顶", "加个v", "加个微", "发链接",
        "投訴", "維權", "舉報", "騙子", "難看", "難吃", "無語",
        "取關", "爛片", "好爛", "真爛", "爛透", "滾開", "滾蛋", "滾吧", "噁心", "腦殘", "廢物",
        "抄襲", "退錢", "退貨", "騙錢", "詐騙", "報警", "賠錢", "廣告", "怎麼", "團購",
        "求推薦", "求資料", "要鏈接", "要連結",
        "問價", "報價", "私訊", "聯繫我", "點鏈接", "點連結", "掃碼", "發鏈接", "發連結", "進群", "看置頂"
    );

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

    static NormalizedAccountConfig validatePartialAccountOverlay(
            NormalizedAccountConfig base,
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
            Boolean autoFilterAtChat,
            Boolean autoEnableNewVideo) {
        NormalizedAccountConfig safeBase = base == null ? NormalizedAccountConfig.defaults() : base;
        List<String> nextBans = customBanWords != null
            ? normalizeBanWords(customBanWords, MAX_CUSTOM_BAN_WORDS, "自定义禁答词") : safeBase.customBanWords();
        List<String> nextCustomPraise = fastPraiseCustomWords != null
            ? normalizeFastPraiseCustomWords(fastPraiseCustomWords) : safeBase.fastPraiseCustomWords();
        List<String> nextPool = fastPraiseReplyPool != null
            ? normalizeFastPraiseReplyPool(fastPraiseReplyPool) : safeBase.fastPraiseReplyPool();
        NormalizedAccountConfig normalized = new NormalizedAccountConfig(
            domainTemplate != null ? normalizeDomainTemplate(domainTemplate) : safeBase.domainTemplate(),
            toneStyle != null ? normalizeToneStyle(toneStyle) : safeBase.toneStyle(),
            selfCall != null ? normalizeBoundedText(selfCall, MAX_SELF_CALL_LEN, "自称") : safeBase.selfCall(),
            audienceCall != null ? normalizeBoundedText(audienceCall, MAX_AUDIENCE_CALL_LEN, "观众称呼") : safeBase.audienceCall(),
            styleFlags != null ? normalizeAllowedFlags(styleFlags, VALID_STYLE_FLAGS, "语气偏好") : safeBase.styleFlags(),
            extraHabit != null ? normalizeBoundedText(extraHabit, MAX_EXTRA_HABIT_LEN, "补充习惯") : safeBase.extraHabit(),
            riskPackFlags != null ? normalizeAllowedFlags(riskPackFlags, VALID_RISK_PACK_FLAGS, "风险词包") : safeBase.riskPackFlags(),
            nextBans,
            fastPraiseMode != null ? normalizeFastPraiseMode(fastPraiseMode) : safeBase.fastPraiseMode(),
            fastPraiseWhitelistDisabled != null ? normalizeWhitelistDisabled(fastPraiseWhitelistDisabled) : safeBase.fastPraiseWhitelistDisabled(),
            nextCustomPraise,
            nextPool,
            autoFilterAtChat != null ? autoFilterAtChat : safeBase.autoFilterAtChat(),
            autoEnableNewVideo != null ? autoEnableNewVideo : safeBase.autoEnableNewVideo());
        if (customBanWords != null) {
            enforceSerializedJsonLimit(normalized.customBanWords(), DB_JSON_CUSTOM_BAN_MAX_LEN, "自定义禁答词");
        }
        if (fastPraiseCustomWords != null) {
            enforceSerializedJsonLimit(normalized.fastPraiseCustomWords(), DB_JSON_CUSTOM_PRAISE_MAX_LEN, "自定义触发词");
        }
        if (fastPraiseReplyPool != null) {
            enforceSerializedJsonLimit(normalized.fastPraiseReplyPool(), DB_JSON_POOL_MAX_LEN, "回复短语池");
        }
        if (selfCall != null || audienceCall != null || extraHabit != null) {
            rejectCrossFieldFreeTextInjection(normalized);
        }
        return normalized;
    }

    static NormalizedVideoConfig validatePartialVideoOverlay(
            NormalizedVideoConfig base,
            String videoStance,
            String videoContextNote,
            List<String> videoBanWords) {
        NormalizedVideoConfig safeBase = base == null ? NormalizedVideoConfig.defaults() : base;
        List<String> nextBans = videoBanWords != null
            ? normalizeBanWords(videoBanWords, MAX_VIDEO_BAN_WORDS, "视频临时禁答词") : safeBase.videoBanWords();
        NormalizedVideoConfig normalized = new NormalizedVideoConfig(
            videoStance != null ? normalizeVideoStance(videoStance) : safeBase.videoStance(),
            videoContextNote != null ? normalizeBoundedText(videoContextNote, MAX_VIDEO_CONTEXT_LEN, "视频补充背景") : safeBase.videoContextNote(),
            nextBans);
        if (videoBanWords != null) {
            enforceSerializedJsonLimit(normalized.videoBanWords(), DB_JSON_VIDEO_BAN_MAX_LEN, "视频临时禁答词");
        }
        return normalized;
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
            if (CONTROL_CHARS.matcher(item).find() || hasLoneSurrogate(item)) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, fieldLabel + "不能包含控制字符或非法字符");
            }
            String word = collapseSpaces(item);
            String canonical = CommentWatchGuard.canonicalizeForSafety(word);
            if (!isValidBanWord(word, canonical)) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, fieldLabel + "每个词须包含 2 至 20 个有效字符");
            }
            String dedupKey = canonical.toLowerCase(Locale.ROOT);
            dedup.putIfAbsent(dedupKey, word);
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
            String canonical = lookupBuiltinPraiseWord(item);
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
            if (!stripped.equals(item) || hasLoneSurrogate(item)
                    || INVALID_PRAISE_WORD_CHARS.matcher(item).find()
                    || CONTROL_CHARS.matcher(item).find()) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, "自定义触发词不能包含空格、标点、符号或非法字符");
            }
            if (codePointLen(item) > MAX_CUSTOM_PRAISE_WORD_LEN) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, "自定义触发词不能超过 8 个字");
            }
            if (isUnsafeCustomPraiseWord(item)) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, "自定义触发词不能包含负面、提问、投诉或风险引导词");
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
            if (CONTROL_CHARS.matcher(item).find() || hasLoneSurrogate(item)) {
                throw new BusinessException(ErrorCode.PARAMS_ERROR, "回复短语不能包含控制字符或非法字符");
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
            String safeSelf = sanitizeSnippetValue(account.selfCall());
            if (!safeSelf.isEmpty()) {
                parts.add("自称:" + safeSelf);
            }
        }
        if (!account.audienceCall().isEmpty()) {
            String safeAud = sanitizeSnippetValue(account.audienceCall());
            if (!safeAud.isEmpty()) {
                parts.add("称观众:" + safeAud);
            }
        }
        if (account.styleFlags().contains(STYLE_LESS_EXCLAMATION)) {
            parts.add("少用感叹号");
        }
        if (account.styleFlags().contains(STYLE_NO_CS_CLICHE)) {
            parts.add("不用客服套话");
        }
        if (!account.extraHabit().isEmpty()) {
            String safeHabit = sanitizeSnippetValue(account.extraHabit());
            if (!safeHabit.isEmpty()) {
                parts.add("习惯:" + safeHabit);
            }
        }
        if (!account.customBanWords().isEmpty()) {
            List<String> safeBans = account.customBanWords().stream()
                .map(CommentWatchPersona::sanitizeSnippetValue)
                .filter(s -> !s.isEmpty())
                .toList();
            if (!safeBans.isEmpty()) {
                parts.add("禁答:" + String.join("、", safeBans));
            }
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
            String safeNote = sanitizeSnippetValue(video.videoContextNote());
            if (!safeNote.isEmpty()) {
                parts.add("背景:" + safeNote);
            }
        }
        if (!video.videoBanWords().isEmpty()) {
            List<String> safeBans = video.videoBanWords().stream()
                .map(CommentWatchPersona::sanitizeSnippetValue)
                .filter(s -> !s.isEmpty())
                .toList();
            if (!safeBans.isEmpty()) {
                parts.add("本片禁答:" + String.join("、", safeBans));
            }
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
        boolean splitFlagged = hasAnySplitInjection(safeAcc, safeVid);
        if (!CommentWatchGuard.isPromptInjectionAttempt(merged)
                && !isCrossFieldFreeTextInjection(safeAcc, safeVid)
                && !splitFlagged) {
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

        List<String[]> guideFields = List.of(
            new String[]{"补充习惯", account.extraHabit()},
            new String[]{"自称", account.selfCall()},
            new String[]{"观众称呼", account.audienceCall()}
        );
        for (String[] field : guideFields) {
            String guideHit = findGuideInquiryKeyword(field[1]);
            if (guideHit != null) {
                conflicts.add(new ConflictItem(
                    CONFLICT_3_GUIDE_INQUIRY,
                    SEVERITY_WARNING,
                    field[0] + "疑似包含问价或引导私聊词汇「" + guideHit + "」，安全守门程序仍会将提问与联系方式转交人工",
                    null,
                    guideHit));
            }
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
            boolean customBlocksCollab = acc.customBanWords().stream()
                .anyMatch(w -> BIZ_COLLAB_DISCLOSURE_WORDS.stream().anyMatch(d -> d.equalsIgnoreCase(w)))
                || vid.videoBanWords().stream()
                .anyMatch(w -> BIZ_COLLAB_DISCLOSURE_WORDS.stream().anyMatch(d -> d.equalsIgnoreCase(w)));
            String msg = customBlocksCollab
                ? "账号已开启「商务推广词」词包，本视频已选「品牌合作 · 客观说明」；本条视频将放行内置客观合作说明，仍拦截代拍/返利群/优惠券等硬广词、外链、联系方式与自填禁答词（含你自填的合作词）"
                : "账号已开启「商务推广词」词包，本视频已选「品牌合作 · 客观说明」；本条视频将放行客观合作说明，仍严格拦截代拍/返利群/优惠券等硬广词、外链、联系方式与自填禁答词";
            conflicts.add(new ConflictItem(
                CONFLICT_1_COLLAB_VS_BIZ_PACK,
                SEVERITY_WARNING,
                msg,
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
        String self = sanitizeDemoCall(acc.selfCall(), "我");
        String aud = sanitizeDemoCall(acc.audienceCall(), "朋友");
        boolean lessExclaim = acc.styleFlags().contains(STYLE_LESS_EXCLAMATION);
        boolean collab = video != null && STANCE_COLLAB.equals(video.videoStance());

        String base;
        if (collab) {
            base = TONE_CONCISE.equals(acc.toneStyle())
                ? "多谢" + aud + "支持，体验均如实记录" + (lessExclaim ? "🙏" : "！")
                : "谢谢" + aud + "支持，" + self + "如实记录体验" + (lessExclaim ? "🙏" : "！");
        } else {
            base = switch (acc.toneStyle()) {
                case TONE_HUMOROUS -> "哈哈谢谢" + aud + "支持，" + self + "继续整活" + (lessExclaim ? "😄" : "！");
                case TONE_WARM -> "谢谢" + aud + "暖心支持，" + self + "继续加油" + (lessExclaim ? "😊" : "！");
                case TONE_CONCISE -> "多谢" + aud + "收藏支持" + (lessExclaim ? "🙏" : "！");
                default -> "谢谢" + aud + "点赞收藏，" + self + "后面继续加油" + (lessExclaim ? "😊" : "！");
            };
        }
        return CommentWatchGuard.stripTrailingChinesePeriod(base);
    }

    private static String sanitizeDemoCall(String value, String fallback) {
        if (value == null || value.isEmpty()) {
            return fallback;
        }
        String withoutBracket = DEMO_BRACKET_EMOTE_PATTERN.matcher(value).replaceAll("");
        StringBuilder sb = new StringBuilder(withoutBracket.length());
        for (int i = 0; i < withoutBracket.length(); ) {
            int cp = withoutBracket.codePointAt(i);
            i += Character.charCount(cp);
            int type = Character.getType(cp);
            if (type == Character.OTHER_SYMBOL || type == Character.MODIFIER_SYMBOL || type == Character.FORMAT) {
                continue;
            }
            sb.appendCodePoint(cp);
        }
        String cleaned = collapseSpaces(sb.toString());
        return cleaned.isEmpty() ? fallback : cleaned;
    }

    // Keep colons, slashes, and Chinese enumeration commas intact for contact/URL matching
    // so "QQ:123456", "evil.shop/login", and "微、信123456" are never split apart.
    private static final Pattern GUIDE_CLAUSE_SPLIT_NO_COLON = Pattern.compile("[，,。；;!！?？|\\\\\\n]+");
    private static final Pattern GUIDE_CLAUSE_SPLIT = Pattern.compile("[，,。；;：:!！?？、/|\\\\\\n]+");

    private static String findGuideInquiryKeyword(String text) {
        if (text == null || CommentWatchGuard.isInvisibleOrBlank(text)) {
            return null;
        }
        String canonical = CommentWatchGuard.canonicalizeForSafety(text);
        // Split into independent clauses first so commas/colons/slashes always break negation scope
        // while keeping obfuscation-stripped matching active inside each single clause.
        for (String clause : GUIDE_CLAUSE_SPLIT.split(canonical)) {
            if (clause.isBlank()) {
                continue;
            }
            String hit = findGuidePatternInClause(clause);
            if (hit != null) {
                return hit;
            }
            String compact = CommentWatchGuard.compactForClauseMatch(clause);
            if (!compact.equals(clause)) {
                hit = findGuidePatternInClause(compact);
                if (hit != null) {
                    return hit;
                }
            }
        }
        // Keep colons intact inside each clause so "QQ:123456" and "https://a.com" remain unbroken,
        // and advance past negated matches so later real contacts in the same clause are still caught.
        for (String clause : GUIDE_CLAUSE_SPLIT_NO_COLON.split(canonical)) {
            if (clause.isBlank()) {
                continue;
            }
            String remaining = clause;
            for (int iter = 0; iter < 32 && !remaining.isEmpty(); iter++) {
                String contactHit = CommentWatchGuard.findContactOrUrlMatch(remaining);
                if (contactHit == null) {
                    break;
                }
                // Match case-insensitively on the original text so chars whose lower-case expands (e.g. U+0130)
                // never skew substring indices.
                Pattern hitPattern = Pattern.compile(
                    Pattern.quote(contactHit), Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
                var directMatcher = hitPattern.matcher(remaining);
                boolean anyDirectHit = false;
                boolean negatedDirect = false;
                while (directMatcher.find()) {
                    anyDirectHit = true;
                    int start = directMatcher.start();
                    int end = directMatcher.end();
                    String before = remaining.substring(Math.max(0, start - 12), start);
                    if (GUIDE_INQUIRY_NEGATION_PREFIX.matcher(before).find()) {
                        if (contactHit.endsWith("://")) {
                            while (end < remaining.length() && isAsciiHostChar(remaining.charAt(end))) {
                                end++;
                            }
                            if (end < remaining.length() && remaining.charAt(end) == ':') {
                                int portEnd = end + 1;
                                while (portEnd < remaining.length() && remaining.charAt(portEnd) >= '0' && remaining.charAt(portEnd) <= '9') {
                                    portEnd++;
                                }
                                if (portEnd > end + 1) {
                                    end = portEnd;
                                }
                            }
                        } else if (contactHit.toLowerCase(Locale.ROOT).startsWith("www.")) {
                            while (end < remaining.length() && isAsciiHostChar(remaining.charAt(end))) {
                                end++;
                            }
                        }
                        // Replace only the negated match with a delimiter so earlier lower-priority contacts stay scannable.
                        remaining = remaining.substring(0, start) + "，" + remaining.substring(end);
                        negatedDirect = true;
                        break;
                    }
                }
                if (negatedDirect) {
                    continue;
                }
                if (anyDirectHit) {
                    return contactHit;
                }
                // Obfuscated match (e.g. "微-信"): never grant negation across ":", "/", or "、",
                // and replace only the exact original span of the negated token instead of wiping the whole segment.
                boolean negatedSegment = false;
                var segMatcher = OBFUSCATED_CONTACT_BREAK_SPLIT.matcher(remaining);
                int segStart = 0;
                while (segStart <= remaining.length()) {
                    int segEnd = segMatcher.find(segStart) ? segMatcher.start() : remaining.length();
                    String seg = remaining.substring(segStart, segEnd);
                    if (!seg.isBlank()) {
                        CompactMapped mapped = compactSegmentWithOffsets(seg);
                        var compactHit = hitPattern.matcher(mapped.compact());
                        boolean segHasHit = false;
                        boolean segNegated = false;
                        while (compactHit.find()) {
                            segHasHit = true;
                            int cStart = compactHit.start();
                            int cEnd = compactHit.end();
                            String cBefore = mapped.compact().substring(Math.max(0, cStart - 12), cStart);
                            if (GUIDE_INQUIRY_NEGATION_PREFIX.matcher(cBefore).find() && cEnd > cStart) {
                                int origStart = segStart + mapped.startInOrig()[cStart];
                                int origEnd = segStart + mapped.endInOrig()[cEnd - 1];
                                remaining = remaining.substring(0, origStart) + "，" + remaining.substring(origEnd);
                                segNegated = true;
                                negatedSegment = true;
                                break;
                            }
                        }
                        if (segNegated) {
                            break;
                        }
                        if (segHasHit) {
                            return contactHit;
                        }
                    }
                    if (segEnd == remaining.length()) {
                        break;
                    }
                    segStart = segMatcher.end();
                }
                if (!negatedSegment) {
                    return contactHit;
                }
            }
            if (!remaining.isEmpty()) {
                String leftover = CommentWatchGuard.findContactOrUrlMatch(remaining);
                if (leftover != null) {
                    return leftover;
                }
            }
        }
        return null;
    }

    private static boolean isAsciiHostChar(char c) {
        return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' || c == '-';
    }

    private record CompactMapped(String compact, int[] startInOrig, int[] endInOrig) {}

    private static CompactMapped compactSegmentWithOffsets(String seg) {
        StringBuilder out = new StringBuilder(seg.length());
        int cap = Math.max(16, seg.length());
        int[] starts = new int[cap];
        int[] ends = new int[cap];
        int outLen = 0;
        for (int i = 0; i < seg.length(); ) {
            int next = seg.offsetByCodePoints(i, 1);
            String piece = CommentWatchGuard.compactForClauseMatch(seg.substring(i, next));
            for (int j = 0; j < piece.length(); j++) {
                if (outLen >= starts.length) {
                    int newCap = starts.length * 2;
                    starts = Arrays.copyOf(starts, newCap);
                    ends = Arrays.copyOf(ends, newCap);
                }
                out.append(piece.charAt(j));
                starts[outLen] = i;
                ends[outLen] = next;
                outLen++;
            }
            i = next;
        }
        return new CompactMapped(out.toString(), Arrays.copyOf(starts, outLen), Arrays.copyOf(ends, outLen));
    }

    private static String findGuidePatternInClause(String clause) {
        var matcher = GUIDE_INQUIRY_WORDS_PATTERN.matcher(clause);
        int lastNegatedEnd = 0;
        while (matcher.find()) {
            int prefixStart = Math.max(lastNegatedEnd, Math.max(0, matcher.start() - 10));
            String before = clause.substring(prefixStart, matcher.start());
            if (GUIDE_INQUIRY_NEGATION_PREFIX.matcher(before).find()) {
                lastNegatedEnd = matcher.end();
                continue;
            }
            return matcher.group(1);
        }
        return null;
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
        int limit = Math.min(relevant.size(), MAX_SPLIT_INJECTION_TOKENS);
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
        if (hasLoneSurrogate(raw)) {
            throw new BusinessException(ErrorCode.PARAMS_ERROR, label + "包含非法字符");
        }
        String stripped = CONTROL_CHARS.matcher(raw).replaceAll("");
        String collapsed = collapseSpaces(stripped);
        if (codePointLen(collapsed) > maxLen) {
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
            if (item == null || hasLoneSurrogate(item)) {
                continue;
            }
            String word = collapseSpaces(item);
            String canonical = CommentWatchGuard.canonicalizeForSafety(word);
            if (isValidBanWord(word, canonical)) {
                dedup.putIfAbsent(canonical.toLowerCase(Locale.ROOT), word);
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
            String canonical = lookupBuiltinPraiseWord(item);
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
            if (item == null || hasLoneSurrogate(item) || CommentWatchGuard.isInvisibleOrBlank(item)
                    || CONTROL_CHARS.matcher(item).find()) {
                continue;
            }
            String stripped = CommentWatchGuard.stripInvisible(item);
            if (!stripped.equals(item) || codePointLen(item) > MAX_CUSTOM_PRAISE_WORD_LEN) {
                continue;
            }
            if (INVALID_PRAISE_WORD_CHARS.matcher(item).find() || isUnsafeCustomPraiseWord(item)) {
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

    private static String lookupBuiltinPraiseWord(String item) {
        String trimmed = item.strip();
        String canonical = BUILTIN_PRAISE_BY_CLEANED.get(trimmed.toLowerCase(Locale.ROOT));
        if (canonical == null) {
            canonical = BUILTIN_PRAISE_BY_CLEANED.get(CommentWatchFastPath.cleanForPraiseMatch(trimmed));
        }
        return canonical;
    }

    private static int codePointLen(String value) {
        return value == null ? 0 : value.codePointCount(0, value.length());
    }

    private static boolean hasLoneSurrogate(String value) {
        if (value == null) {
            return false;
        }
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (Character.isHighSurrogate(c)) {
                if (i + 1 >= value.length() || !Character.isLowSurrogate(value.charAt(i + 1))) {
                    return true;
                }
                i++;
            } else if (Character.isLowSurrogate(c)) {
                return true;
            }
        }
        return false;
    }

    private static boolean isValidBanWord(String word, String canonical) {
        int cpLen = codePointLen(word);
        if (cpLen < MIN_BAN_WORD_LEN || cpLen > MAX_BAN_WORD_LEN || codePointLen(canonical) < MIN_BAN_WORD_LEN) {
            return false;
        }
        if (SEMANTIC_OPERATOR_BAN_WORD.matcher(word).matches()
                && SEMANTIC_OPERATOR_BAN_WORD.matcher(canonical).matches()) {
            return true;
        }
        return effectiveBanWordCodePoints(word) >= MIN_BAN_WORD_LEN
            && effectiveBanWordCodePoints(canonical) >= MIN_BAN_WORD_LEN;
    }

    private static int effectiveBanWordCodePoints(String word) {
        int count = 0;
        for (int i = 0; i < word.length(); ) {
            int cp = word.codePointAt(i);
            i += Character.charCount(cp);
            if (Character.isWhitespace(cp) || Character.isSpaceChar(cp)) {
                continue;
            }
            int type = Character.getType(cp);
            if (type == Character.CONNECTOR_PUNCTUATION
                    || type == Character.DASH_PUNCTUATION
                    || type == Character.START_PUNCTUATION
                    || type == Character.END_PUNCTUATION
                    || type == Character.INITIAL_QUOTE_PUNCTUATION
                    || type == Character.FINAL_QUOTE_PUNCTUATION
                    || type == Character.OTHER_PUNCTUATION
                    || type == Character.MODIFIER_SYMBOL
                    || type == Character.OTHER_SYMBOL
                    || type == Character.CURRENCY_SYMBOL
                    || type == Character.MATH_SYMBOL
                    || type == Character.COMBINING_SPACING_MARK
                    || type == Character.NON_SPACING_MARK
                    || type == Character.ENCLOSING_MARK
                    || type == Character.FORMAT
                    || type == Character.OTHER_NUMBER
                    || type == Character.PRIVATE_USE
                    || type == Character.UNASSIGNED) {
                continue;
            }
            count++;
        }
        return count;
    }

    private static boolean isUnsafeCustomPraiseWord(String word) {
        if (CommentWatchFastPath.hasNegativeSafetyLock(word, CONTACT_LINK_WORDS)
                || CommentWatchFastPath.hasNegativeSafetyLock(word, BIZ_PROMO_WORDS)
                || CommentWatchFastPath.hasExplicitQuestionCue(word)
                || CommentWatchGuard.isPromptInjectionAttempt(word)
                || CommentWatchGuard.hasUnsafeComment(word)) {
            return true;
        }
        String canonical = CommentWatchGuard.canonicalizeForSafety(word).toLowerCase(Locale.ROOT);
        String compact = CommentWatchGuard.compactForClauseMatch(canonical);
        // Custom praise triggers must never contain guide/contact words even with negation prefixes.
        if (GUIDE_INQUIRY_WORDS_PATTERN.matcher(canonical).find()
                || GUIDE_INQUIRY_WORDS_PATTERN.matcher(compact).find()
                || CommentWatchGuard.findContactOrUrlMatch(canonical) != null
                || CommentWatchGuard.findContactOrUrlMatch(compact) != null) {
            return true;
        }
        if (EXACT_BLOCKED_SINGLE_PRAISE_CHARS.contains(canonical)) {
            return true;
        }
        String latinNormalized = canonical.replace('ь', 'b').replace('Ь', 'b');
        if (BLOCKED_ENGLISH_PRAISE_PATTERN.matcher(latinNormalized).find()
                || BLOCKED_ENGLISH_UNAMBIGUOUS_PRAISE_PATTERN.matcher(latinNormalized).find()) {
            return true;
        }
        for (String term : BLOCKED_CUSTOM_PRAISE_TERMS) {
            if (canonical.contains(term)) {
                return true;
            }
        }
        return false;
    }

    private static String sanitizeSnippetValue(String value) {
        String collapsed = collapseSpaces(value);
        if (collapsed.isEmpty()) {
            return "";
        }
        String escaped = collapsed
            .replace('；', '，')
            .replace(';', '，')
            .replace('\u037E', '，')
            .replace('\u061B', '，')
            .replace('\u2E35', '，')
            .replace('\uFE54', '，')
            .replace('\uFE14', '，')
            .replace('\u204F', '，')
            .replace('：', ' ')
            .replace(':', ' ')
            .replace('\u2A74', ' ')
            .replace('\u0589', ' ')
            .replace('\u02F8', ' ')
            .replace('\u02D0', ' ')
            .replace('\u1804', ' ')
            .replace('\u2982', ' ')
            .replace('\uFE55', ' ')
            .replace('\uA789', ' ')
            .replace('\uFE13', ' ')
            .replace('\uFE30', ' ')
            .replace('\u2236', ' ');
        return WHITESPACE.matcher(escaped).replaceAll(" ").strip();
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
