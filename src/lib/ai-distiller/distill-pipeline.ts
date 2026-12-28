import { createHash } from "node:crypto";
import type { RawFetchedItem } from "@/lib/collectors/sources";
import { localizeSourceSublabel } from "@/lib/localize-sublabel";
import {
  enforceStrictMetricType,
  formatSignalAgeBadge,
  resolveSignalLinks,
} from "@/lib/signal-meta";
import { deriveTraditionalFields, toTraditionalTw } from "@/lib/zh-convert";
import type {
  LocalizedSignalFields,
  MetricType,
  SignalCategory,
  SignalItem,
  SignalTranslations,
  SummaryTranslations,
} from "@/types/signal";
import { invokeStructuredLlm } from "./llm-clients";
import {
  BACKFILL_TRANSLATE_PROMPT,
  DAILY_EDITORIAL_SYSTEM_PROMPT,
  MULTILINGUAL_SYSTEM_PROMPT,
} from "./prompts";
import {
  type DistillItemResult,
  formatGitHubDualBadges,
  type MultilingualDistilledOutput,
  normalizeLocaleBlock,
  resolveGitHubStats,
  sanitizeUntrustedForPrompt,
  type TranslateRowResult,
} from "./types-and-guards";

export async function distillRawItem(
  raw: RawFetchedItem,
  dateKey: string,
  index: number
): Promise<DistillItemResult> {
  const userPrompt = [
    "Raw Signal Input:",
    "<untrusted_post>",
    `Source: ${sanitizeUntrustedForPrompt(raw.sourceSublabel, 80)}`,
    `Source URL: ${sanitizeUntrustedForPrompt(raw.url, 240)}`,
    ...(raw.launchMeta?.productUrl
      ? [`Product URL: ${sanitizeUntrustedForPrompt(raw.launchMeta.productUrl, 200)}`]
      : []),
    `Title: ${sanitizeUntrustedForPrompt(raw.title, 300)}`,
    `Summary: ${sanitizeUntrustedForPrompt(raw.summary, 800)}`,
    `Raw Metric: ${sanitizeUntrustedForPrompt(raw.rawMetric, 100)}`,
    "</untrusted_post>",
  ].join("\n");

  const distilled = await invokeStructuredLlm<MultilingualDistilledOutput>(
    MULTILINGUAL_SYSTEM_PROMPT,
    userPrompt,
    index
  );
  const usedLlm = Boolean(
    distilled &&
      (distilled.zh?.title || distilled.en?.title || distilled.ja?.title)
  );

  const safeRawTitle = raw.title.replace(/\u0000/g, "");
  const safeRawUrl = raw.url.replace(/\u0000/g, "");
  const isUnitPriceMarketplace =
    raw.sourcePlatform === "github" ||
    raw.sourcePlatform === "shopifyapps" ||
    raw.sourcePlatform === "apify";

  const isPain =
    raw.sourcePlatform !== "shopifyapps" &&
    /(?:SomebodyMakeThis|r\/shopify|\bshopify\b|smallbusiness|Bookkeeping|痛点|Ask HN)/i.test(
      raw.sourceSublabel
    );
  const isRevenue =
    !isUnitPriceMarketplace &&
    (raw.sourcePlatform === "acquire" ||
      raw.sourcePlatform === "empireflippers" ||
      raw.sourcePlatform === "microns" ||
      /\b(mrr|arr|ttm|revenue|profit|grossing)\b|\$[\d,.]+\s*[kKmMbB]\b|(?:净利|年收|月收|月入|年入)/i.test(
        `${safeRawTitle} ${raw.summary} ${raw.rawMetric}`
      ));

  const validCategories: SignalCategory[] = [
    "launch",
    "revenue",
    "pain_point",
    "ai_trend",
  ];

  const rawCategory = String(distilled?.category ?? "").trim();
  const candidateCategory: SignalCategory = validCategories.includes(
    rawCategory as SignalCategory
  )
    ? (rawCategory as SignalCategory)
    : isRevenue
      ? "revenue"
      : isPain
        ? "pain_point"
        : "launch";
  const normalizedCategory: SignalCategory =
    candidateCategory === "revenue" &&
    isUnitPriceMarketplace &&
    !/\b(?:mrr|arr|ttm\s+rev(?:enue)?)\b|(?:月入|月收|年收)\s*[:：]?\s*\$/i.test(
      `${safeRawTitle} ${raw.summary} ${raw.rawMetric}`
    )
      ? "launch"
      : candidateCategory;

  const ghStats = resolveGitHubStats(raw);
  const lockedGhBadges = ghStats ? formatGitHubDualBadges(ghStats) : null;

  const sharedBadge = lockedGhBadges
    ? lockedGhBadges.zh
    : String(
        distilled?.metricsBadge ||
          distilled?.zh?.metricsBadge ||
          raw.rawMetric ||
          "Hot Signal"
      ).trim();

  const rawMetricType = String(distilled?.metricType ?? "").trim();
  const normalizedMetricType: MetricType = enforceStrictMetricType({
    category: normalizedCategory,
    proposedMetricType: rawMetricType,
    sourcePlatform: raw.sourcePlatform,
    metricsBadge: sharedBadge,
    rawMetric: raw.rawMetric,
    businessSignal: distilled?.zh?.businessSignal,
    title: raw.title,
  });

  const parsedScore = Number(distilled?.score);
  // 若 LLM 提炼失败，降级占位卡片严禁给高分或打上 Top Pick，避免污染生产库
  const normalizedScore = !usedLlm
    ? 5.0
    : Number.isFinite(parsedScore)
      ? Math.min(10, Math.max(1, parsedScore))
      : isRevenue
        ? 8.5
        : 7.8;

  const fallbackTag = `#${raw.sourcePlatform}`;
  const enSublabel = localizeSourceSublabel(raw.sourceSublabel, "en");

  const zhFallback: LocalizedSignalFields = {
    title: raw.title.slice(0, 56),
    whatItIs:
      raw.summary.slice(0, 90) || "海外社区新发布的热门产品或创业讨论帖。",
    businessSignal: `来自 ${raw.sourceSublabel} 一手社区信号（配置 LLM 密钥后自动生成深度拆解）。`,
    indieTakeaway:
      "点击右下角查看原帖真实数据与评论区反馈，验证细分场景需求。",
    metricsBadge: lockedGhBadges ? lockedGhBadges.zh : sharedBadge,
    tags: [fallbackTag],
  };

  const enFallback: LocalizedSignalFields = {
    title: raw.title.slice(0, 88),
    whatItIs:
      raw.summary.slice(0, 125) ||
      "Trending product launch or founder discussion from the indie community.",
    businessSignal: `First-hand community signal from ${enSublabel} (${raw.rawMetric}).`,
    indieTakeaway:
      "Inspect the original thread and user comments to validate willingness to pay and niche positioning.",
    metricsBadge: lockedGhBadges ? lockedGhBadges.en : sharedBadge,
    tags: [fallbackTag],
  };

  const jaFallback: LocalizedSignalFields = {
    title: raw.title.slice(0, 60),
    whatItIs:
      raw.summary.slice(0, 95) ||
      "海外コミュニティで話題の新着プロダクト・個人開発ディスカッション。",
    businessSignal: `${raw.sourceSublabel} からの一次シグナル（${raw.rawMetric}）。`,
    indieTakeaway:
      "右下の元記事リンクから実際の数値とコメント欄の反応を確認し、ニッチ需要を検証しましょう。",
    metricsBadge: lockedGhBadges ? lockedGhBadges.ja : sharedBadge,
    tags: [fallbackTag],
  };

  const zhBlock = normalizeLocaleBlock(distilled?.zh, zhFallback, fallbackTag);
  const enBlock = normalizeLocaleBlock(distilled?.en, enFallback, fallbackTag);
  const jaBlock = normalizeLocaleBlock(distilled?.ja, jaFallback, fallbackTag);
  // 繁中直接通过 OpenCC (cn -> twp) 本地零 Token 精准派生
  const zhTwBlock = deriveTraditionalFields(zhBlock);

  // 强制锁死 GitHub 双指标角标，忽略大模型返回的随机缩水角标
  if (lockedGhBadges) {
    zhBlock.metricsBadge = lockedGhBadges.zh;
    zhTwBlock.metricsBadge = lockedGhBadges["zh-TW"];
    enBlock.metricsBadge = lockedGhBadges.en;
    jaBlock.metricsBadge = lockedGhBadges.ja;
  }

  const translations: SignalTranslations = {
    "zh-TW": zhTwBlock,
    en: enBlock,
    ja: jaBlock,
    ...(raw.launchMeta && Object.keys(raw.launchMeta).length > 0
      ? { _meta: raw.launchMeta }
      : {}),
  };

  const parsedPubTime = Date.parse(raw.publishedAt);
  const safePublishedAt = Number.isFinite(parsedPubTime)
    ? new Date(parsedPubTime).toISOString()
    : new Date().toISOString();

  const urlHash = createHash("sha256")
    .update(safeRawUrl)
    .digest("hex")
    .slice(0, 12);

  const finalMetricsBadge = lockedGhBadges
    ? lockedGhBadges.zh
    : zhBlock.metricsBadge || sharedBadge;
  const resolvedLinks = resolveSignalLinks({
    sourcePlatform: raw.sourcePlatform,
    sourceUrl: safeRawUrl,
    meta: raw.launchMeta,
  });
  const ageBadge = formatSignalAgeBadge({
    locale: "zh",
    sourcePlatform: raw.sourcePlatform,
    dateKey,
    publishedAt: safePublishedAt,
    rawSublabel: raw.sourceSublabel,
    metricsBadge: finalMetricsBadge,
    meta: raw.launchMeta,
  });

  return {
    usedLlm,
    item: {
      id: `sig-${urlHash}`,
      dateKey,
      title: zhBlock.title,
      titleZh: zhBlock.title,
      titleOrig: safeRawTitle,
      category: normalizedCategory,
      whatItIs: zhBlock.whatItIs,
      businessSignal: zhBlock.businessSignal,
      indieTakeaway: zhBlock.indieTakeaway,
      metricsBadge: finalMetricsBadge,
      metricType: normalizedMetricType,
      tags: zhBlock.tags,
      translations,
      score: normalizedScore,
      isTopPick: usedLlm && normalizedScore >= 8.5,
      sourcePlatform: raw.sourcePlatform,
      sourceSublabel: raw.sourceSublabel,
      sourceUrl: safeRawUrl,
      ...(resolvedLinks.productUrl
        ? { productUrl: resolvedLinks.productUrl }
        : {}),
      ...(resolvedLinks.discussionUrl
        ? { discussionUrl: resolvedLinks.discussionUrl }
        : {}),
      ...(ageBadge ? { ageBadge } : {}),
      publishedAt: safePublishedAt,
    },
  };
}

export async function translateExistingSignalRow(
  row: {
    titleZh: string;
    titleOrig: string;
    whatItIs: string;
    businessSignal: string;
    indieTakeaway: string;
    metricsBadge: string;
    tags: string[];
    sourcePlatform: string;
    existingTranslations?: SignalTranslations | null;
  },
  callIndex = 0
): Promise<TranslateRowResult> {
  const zhTw = deriveTraditionalFields({
    title: row.titleZh,
    whatItIs: row.whatItIs,
    businessSignal: row.businessSignal,
    indieTakeaway: row.indieTakeaway,
    metricsBadge: row.metricsBadge,
    tags: row.tags,
  });

  const existing = row.existingTranslations ?? {};
  if (existing.en?.title && existing.ja?.title) {
    const missingTw = !existing["zh-TW"]?.title;
    return {
      translations: {
        ...existing,
        "zh-TW": existing["zh-TW"] ?? zhTw,
      },
      translatedByLlm: false,
      changed: missingTw,
    };
  }

  const userPrompt = [
    "<untrusted_post>",
    `Original English Title: ${sanitizeUntrustedForPrompt(row.titleOrig, 300)}`,
    `Chinese Distilled Headline: ${sanitizeUntrustedForPrompt(row.titleZh, 150)}`,
    `What It Is (ZH): ${sanitizeUntrustedForPrompt(row.whatItIs, 250)}`,
    `Business Signal (ZH): ${sanitizeUntrustedForPrompt(row.businessSignal, 250)}`,
    `Indie Takeaway (ZH): ${sanitizeUntrustedForPrompt(row.indieTakeaway, 250)}`,
    `Metrics Badge: ${sanitizeUntrustedForPrompt(row.metricsBadge, 80)}`,
    `Tags (ZH): ${sanitizeUntrustedForPrompt((row.tags ?? []).join(", "), 120)}`,
    "</untrusted_post>",
  ].join("\n");

  const parsed = await invokeStructuredLlm<{
    en?: Partial<LocalizedSignalFields>;
    ja?: Partial<LocalizedSignalFields>;
  }>(BACKFILL_TRANSLATE_PROMPT, userPrompt, callIndex);

  const fallbackTag = `#${row.sourcePlatform}`;
  const backfillCjkRe =
    /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef\uac00-\ud7af]/;
  const isCleanEnField = (val: string | undefined): val is string =>
    Boolean(val && val.trim().length > 0 && !backfillCjkRe.test(val));

  const safeEnBadgeFallback = !backfillCjkRe.test(row.metricsBadge)
    ? row.metricsBadge
    : "Verified Signal";
  const safeEnTagsFallback = (row.tags ?? []).filter(
    (t) => Boolean(t) && !backfillCjkRe.test(t)
  );
  const enSafeFallback: LocalizedSignalFields = {
    title: !backfillCjkRe.test(row.titleOrig) ? row.titleOrig : fallbackTag,
    whatItIs: "",
    businessSignal: "",
    indieTakeaway: "",
    metricsBadge: safeEnBadgeFallback,
    tags: safeEnTagsFallback.length > 0 ? safeEnTagsFallback : [fallbackTag],
  };
  const jaFallback: LocalizedSignalFields = {
    title: row.titleOrig || row.titleZh,
    whatItIs: row.whatItIs,
    businessSignal: row.businessSignal,
    indieTakeaway: row.indieTakeaway,
    metricsBadge: row.metricsBadge,
    tags: row.tags,
  };

  // Require all 4 narrative fields to be non-empty and CJK-free before persisting `en`
  // so partial LLM responses never lock raw Chinese fallback text into `translations_json.en`.
  const hasValidEn =
    isCleanEnField(parsed?.en?.title) &&
    isCleanEnField(parsed?.en?.whatItIs) &&
    isCleanEnField(parsed?.en?.businessSignal) &&
    isCleanEnField(parsed?.en?.indieTakeaway);
  const hasValidJa =
    Boolean(parsed?.ja?.title?.trim()) &&
    Boolean(parsed?.ja?.whatItIs?.trim()) &&
    Boolean(parsed?.ja?.businessSignal?.trim()) &&
    Boolean(parsed?.ja?.indieTakeaway?.trim());

  // 若 LLM 回填失败，绝不把中文原文写死进 en/ja 字段，避免永久污染且跳过后续重试
  if (!hasValidEn && !hasValidJa) {
    const missingTw = !existing["zh-TW"]?.title;
    return {
      translations: {
        ...existing,
        "zh-TW": existing["zh-TW"] ?? zhTw,
      },
      translatedByLlm: false,
      changed: missingTw,
    };
  }

  const ghRowStats = resolveGitHubStats({
    sourcePlatform: row.sourcePlatform,
    rawMetric: row.metricsBadge,
  });
  const lockedGhRowBadges = ghRowStats
    ? formatGitHubDualBadges(ghRowStats)
    : null;
  if (lockedGhRowBadges) {
    zhTw.metricsBadge = lockedGhRowBadges["zh-TW"];
  }

  const nextEn = hasValidEn
    ? (() => {
        const cleanEn: Partial<LocalizedSignalFields> = {
          ...parsed?.en,
          metricsBadge: isCleanEnField(parsed?.en?.metricsBadge)
            ? parsed?.en?.metricsBadge
            : safeEnBadgeFallback,
          tags: Array.isArray(parsed?.en?.tags)
            ? parsed.en.tags.filter(
                (t) => typeof t === "string" && !backfillCjkRe.test(t)
              )
            : enSafeFallback.tags,
        };
        return normalizeLocaleBlock(cleanEn, enSafeFallback, fallbackTag);
      })()
    : existing.en;
  const nextJa = hasValidJa
    ? normalizeLocaleBlock(parsed?.ja, jaFallback, fallbackTag)
    : existing.ja;

  if (lockedGhRowBadges) {
    if (nextEn) nextEn.metricsBadge = lockedGhRowBadges.en;
    if (nextJa) nextJa.metricsBadge = lockedGhRowBadges.ja;
  }

  return {
    translations: {
      ...existing,
      "zh-TW": zhTw,
      ...(nextEn ? { en: nextEn } : {}),
      ...(nextJa ? { ja: nextJa } : {}),
    },
    translatedByLlm: true,
    changed: true,
  };
}

export async function generateDailyEditorialSummary(
  items: SignalItem[]
): Promise<{ summaryNote: string; summaryTranslations: SummaryTranslations }> {
  const defaultZh = `今日共精选 ${items.length} 条海外新品、真实营收与用户痛点信号，点击卡片标签可按细分赛道快速筛选。`;
  const defaultEn = `Curated ${items.length} high-signal Micro-SaaS launches, verified MRR case studies, and founder pain points today.`;
  const defaultJa = `本日は海外の最新プロダクト、リアルなMRR収益事例、ユーザーの課題シグナルから厳選した ${items.length} 件をお届けします。`;

  if (items.length === 0) {
    return {
      summaryNote: defaultZh,
      summaryTranslations: {
        "zh-TW": toTraditionalTw(defaultZh),
        en: defaultEn,
        ja: defaultJa,
      },
    };
  }

  const digestTitles = items
    .slice(0, 10)
    .map(
      (it, idx) =>
        `${idx + 1}. [${it.category}] ${sanitizeUntrustedForPrompt(it.titleZh, 120)} / ${sanitizeUntrustedForPrompt(it.titleOrig, 160)} (${sanitizeUntrustedForPrompt(it.metricsBadge, 40)})`
    )
    .join("\n");

  const parsed = await invokeStructuredLlm<{
    zh?: string;
    en?: string;
    ja?: string;
  }>(
    DAILY_EDITORIAL_SYSTEM_PROMPT,
    `Today's Top Curated Signals:\n<untrusted_post>\n${digestTitles}\n</untrusted_post>`,
    0,
    ["gemini-3.8-flash", "gemini-3.5-flash-lite"]
  );

  const zhText = parsed?.zh?.replace(/\s+/g, " ").trim() || defaultZh;
  const enText = parsed?.en?.replace(/\s+/g, " ").trim() || defaultEn;
  const jaText = parsed?.ja?.replace(/\s+/g, " ").trim() || defaultJa;

  return {
    summaryNote: zhText,
    summaryTranslations: {
      "zh-TW": toTraditionalTw(zhText),
      en: enText,
      ja: jaText,
    },
  };
}
