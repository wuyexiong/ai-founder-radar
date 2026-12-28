import type { Locale } from "@/i18n/config";
import { localizeSourceSublabel } from "@/lib/localize-sublabel";
import {
  getSourceCopy,
  getTopicCopy,
  isValidSourcePlatform,
  isValidTopicSlug,
  matchCanonicalTopics,
  type TopicMatchCandidate,
  type TopicSlug,
} from "@/lib/seo-taxonomy";
import {
  enforceStrictMetricType,
  formatSignalAgeBadge,
  resolveSignalLinks,
} from "@/lib/signal-meta";
import { buildSignalSeoSlug } from "@/lib/utils";
import {
  deriveTraditionalFieldsLight,
  toTraditionalTwLight,
} from "@/lib/zh-tw-light";
import type {
  LocalizedSignalFields,
  MetricType,
  SignalCategory,
  SignalItem,
  SignalTranslations,
  SourcePlatform,
  SummaryTranslations,
} from "@/types/signal";
import type {
  ActiveSourceStat,
  ActiveTopicStat,
  D1DailyOverviewRow,
  D1HubStatRow,
  HubDirectory,
  NarrowD1SignalRow,
  RawDailyOverviewRecord,
  RawSignalRecord,
} from "./types";

export function safeParseJson<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined || raw === "") return fallback;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  if (typeof raw === "object") {
    return raw as T;
  }
  return fallback;
}

export function resolvePersistedTopics(
  persisted: readonly string[] | null | undefined,
  fallbackCandidate?: TopicMatchCandidate
): TopicSlug[] {
  if (Array.isArray(persisted) && persisted.length > 0) {
    const valid = persisted.filter((t): t is TopicSlug => isValidTopicSlug(t));
    if (valid.length > 0) return valid;
  }
  return fallbackCandidate ? matchCanonicalTopics(fallbackCandidate) : [];
}

export function resolvePersistedSlug(
  persisted: string | null | undefined,
  fallbackInput: {
    id: string;
    enTitle?: string | null;
    titleOrig?: string | null;
    metricsBadge?: string | null;
  }
): string {
  const trimmed = persisted?.trim();
  if (trimmed && trimmed.includes(fallbackInput.id)) {
    return trimmed;
  }
  return buildSignalSeoSlug(fallbackInput);
}

const EN_SIGNAL_CJK_GUARD_RE =
  /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff01-\uff60\uac00-\ud7af]/;

export function stampSubThresholdDossiers(
  records: RawSignalRecord[],
  subThresholdDossierIds: readonly string[] | null | undefined
): RawSignalRecord[] {
  if (!subThresholdDossierIds || subThresholdDossierIds.length === 0) {
    return records;
  }
  const idSet = new Set(subThresholdDossierIds);
  for (const rec of records) {
    if (idSet.has(rec.id)) {
      rec.hasDossier = true;
    }
  }
  return records;
}

export function resolveLocalizedSignal(
  base: RawSignalRecord,
  locale: Locale
): SignalItem {
  const translations = base.translations ?? {};
  let localized: LocalizedSignalFields;

  if (locale === "zh") {
    localized = {
      title: base.titleZh,
      whatItIs: base.whatItIs,
      businessSignal: base.businessSignal,
      indieTakeaway: base.indieTakeaway,
      metricsBadge: base.metricsBadge,
      tags: base.tags,
    };
  } else if (locale === "zh-TW") {
    localized =
      translations["zh-TW"] ??
      deriveTraditionalFieldsLight({
        title: base.titleZh,
        whatItIs: base.whatItIs,
        businessSignal: base.businessSignal,
        indieTakeaway: base.indieTakeaway,
        metricsBadge: base.metricsBadge,
        tags: base.tags,
      });
  } else if (locale === "en") {
    const enBlock = translations.en;
    const platformLabel = getSourceCopy(base.sourcePlatform, "en").label;
    const rawCandidateTitle = (
      enBlock?.title ||
      base.titleOrig ||
      ""
    ).trim();
    const safeEnTitle =
      rawCandidateTitle && !EN_SIGNAL_CJK_GUARD_RE.test(rawCandidateTitle)
        ? rawCandidateTitle
        : `${platformLabel} Commercial Signal (${base.dateKey})`;

    const rawCandidateBadge = (
      enBlock?.metricsBadge ||
      base.metricsBadge ||
      ""
    ).trim();
    const safeEnBadge =
      rawCandidateBadge && !EN_SIGNAL_CJK_GUARD_RE.test(rawCandidateBadge)
        ? rawCandidateBadge
        : `Score ${base.score.toFixed(1)}`;

    const safeEnWhat =
      enBlock?.whatItIs && !EN_SIGNAL_CJK_GUARD_RE.test(enBlock.whatItIs)
        ? enBlock.whatItIs
        : `${safeEnTitle} — verified commercial signal curated from ${platformLabel}.`;
    const safeEnBiz =
      enBlock?.businessSignal &&
      !EN_SIGNAL_CJK_GUARD_RE.test(enBlock.businessSignal)
        ? enBlock.businessSignal
        : `Commercial traction & monetization signal (${safeEnBadge}) tracked on ${platformLabel}.`;
    const safeEnTakeaway =
      enBlock?.indieTakeaway &&
      !EN_SIGNAL_CJK_GUARD_RE.test(enBlock.indieTakeaway)
        ? enBlock.indieTakeaway
        : "Audit positioning, pricing conversion wedge, and organic acquisition channel from the original source.";

    const candidateTags = (
      enBlock?.tags && enBlock.tags.length > 0 ? enBlock.tags : base.tags
    ).filter((t) => Boolean(t) && !EN_SIGNAL_CJK_GUARD_RE.test(t));
    const fallbackEnTags =
      candidateTags.length > 0
        ? candidateTags
        : base.topics.length > 0
          ? base.topics
              .slice(0, 3)
              .map(
                (slug) =>
                  `#${getTopicCopy(slug, "en").shortLabel.replace(/\s+/g, "")}`
              )
          : ["#IndieSaaS"];

    localized = {
      title: safeEnTitle,
      whatItIs: safeEnWhat,
      businessSignal: safeEnBiz,
      indieTakeaway: safeEnTakeaway,
      metricsBadge: safeEnBadge,
      tags: fallbackEnTags,
    };
  } else {
    localized = translations.ja ?? {
      title: translations.en?.title || base.titleOrig || base.titleZh,
      whatItIs: translations.en?.whatItIs || base.whatItIs,
      businessSignal: translations.en?.businessSignal || base.businessSignal,
      indieTakeaway: translations.en?.indieTakeaway || base.indieTakeaway,
      metricsBadge: translations.en?.metricsBadge || base.metricsBadge,
      tags:
        translations.en?.tags && translations.en.tags.length > 0
          ? translations.en.tags
          : base.tags,
    };
  }

  const effectiveMetricsBadge =
    locale === "en"
      ? localized.metricsBadge || `Score ${base.score.toFixed(1)}`
      : localized.metricsBadge || base.metricsBadge;
  const strictMetricType = enforceStrictMetricType({
    category: base.category,
    proposedMetricType: base.metricType,
    sourcePlatform: base.sourcePlatform,
    metricsBadge: effectiveMetricsBadge,
    businessSignal: base.businessSignal,
    title: base.titleOrig || base.titleZh,
  });
  const links = resolveSignalLinks({
    sourcePlatform: base.sourcePlatform,
    sourceUrl: base.sourceUrl,
    meta: translations._meta,
  });
  const ageBadge = formatSignalAgeBadge({
    locale,
    sourcePlatform: base.sourcePlatform,
    dateKey: base.dateKey,
    publishedAt: base.publishedAt,
    rawSublabel: base.sourceSublabel,
    metricsBadge: effectiveMetricsBadge,
    meta: translations._meta,
  });

  const seoSlug = resolvePersistedSlug(base.seoSlug, {
    id: base.id,
    enTitle: translations.en?.title,
    titleOrig: base.titleOrig,
    metricsBadge: translations.en?.metricsBadge || base.metricsBadge,
  });

  return {
    id: base.id,
    slug: seoSlug,
    dateKey: base.dateKey,
    title:
      locale === "en"
        ? localized.title
        : localized.title || base.titleOrig || base.titleZh,
    titleZh: base.titleZh,
    titleOrig: base.titleOrig,
    category: base.category,
    whatItIs:
      locale === "en"
        ? localized.whatItIs
        : localized.whatItIs || base.whatItIs,
    businessSignal:
      locale === "en"
        ? localized.businessSignal
        : localized.businessSignal || base.businessSignal,
    indieTakeaway:
      locale === "en"
        ? localized.indieTakeaway
        : localized.indieTakeaway || base.indieTakeaway,
    metricsBadge: effectiveMetricsBadge,
    metricType: strictMetricType,
    tags:
      locale === "en"
        ? localized.tags ?? []
        : localized.tags && localized.tags.length > 0
          ? localized.tags
          : base.tags,
    topics: base.topics,
    score: base.score,
    isTopPick: base.isTopPick,
    sourcePlatform: base.sourcePlatform,
    sourceSublabel: localizeSourceSublabel(
      base.sourceSublabel,
      locale,
      toTraditionalTwLight
    ),
    sourceUrl: base.sourceUrl,
    ...(links.productUrl ? { productUrl: links.productUrl } : {}),
    ...(links.discussionUrl ? { discussionUrl: links.discussionUrl } : {}),
    ...(ageBadge ? { ageBadge } : {}),
    ...(Array.isArray(translations._meta?.crossVerifiedPlatforms) &&
    translations._meta.crossVerifiedPlatforms.length > 0
      ? { crossVerifiedPlatforms: translations._meta.crossVerifiedPlatforms }
      : {}),
    ...(translations._meta?.isMilestoneReentry
      ? { isMilestoneReentry: true }
      : {}),
    ...(base.hasDossier ? { hasDossier: true } : {}),
    publishedAt: base.publishedAt,
  };
}

export function resolveLocalizedSummary(
  summaryZh: string,
  summaryTranslations: SummaryTranslations | null | undefined,
  locale: Locale,
  selectedCount: number
): string {
  if (locale === "zh") return summaryZh;
  if (locale === "zh-TW") {
    return summaryTranslations?.["zh-TW"] || toTraditionalTwLight(summaryZh);
  }
  if (locale === "en") {
    const candidateEn = summaryTranslations?.en?.trim();
    return candidateEn && !EN_SIGNAL_CJK_GUARD_RE.test(candidateEn)
      ? candidateEn
      : `Curated ${selectedCount} verified Micro-SaaS launches, real MRR case studies, and high-intent user pain points.`;
  }
  return (
    summaryTranslations?.ja ||
    `本日は海外の最新プロダクト、リアルなMRR収益事例、ユーザーの課題シグナルから厳選した ${selectedCount} 件をお届けします。`
  );
}

export function buildNarrowSignalSelectSql(
  locale: Locale,
  tableAlias?: string
): string {
  const p = tableAlias ? `${tableAlias}.` : "";
  const baseCols = [
    `${p}id`,
    `${p}date_key`,
    `${p}title_zh`,
    `${p}title_orig`,
    `${p}category`,
    `${p}what_it_is`,
    `${p}business_signal`,
    `${p}indie_takeaway`,
    `${p}metrics_badge`,
    `${p}metric_type`,
    `${p}tags_json`,
    `${p}topics_json`,
    `${p}seo_slug`,
    `${p}score`,
    `${p}is_top_pick`,
    `${p}source_platform`,
    `${p}source_sublabel`,
    `${p}source_url`,
    `${p}published_at`,
    `json_extract(${p}translations_json, '$._meta') AS meta_json`,
  ];

  if (locale === "en") {
    baseCols.push(`json_extract(${p}translations_json, '$.en') AS locale_json`);
  } else if (locale === "zh-TW") {
    baseCols.push(
      `json_extract(${p}translations_json, '$."zh-TW"') AS locale_json`,
      `json_extract(${p}translations_json, '$.en.title') AS en_title`,
      `json_extract(${p}translations_json, '$.en.metricsBadge') AS en_badge`,
      `json_extract(${p}translations_json, '$.en.businessSignal') AS en_biz`
    );
  } else if (locale === "ja") {
    baseCols.push(
      `json_extract(${p}translations_json, '$.ja') AS locale_json`,
      `json_extract(${p}translations_json, '$.en.title') AS en_title`,
      `json_extract(${p}translations_json, '$.en.metricsBadge') AS en_badge`,
      `json_extract(${p}translations_json, '$.en.businessSignal') AS en_biz`
    );
  } else {
    baseCols.push(
      `json_extract(${p}translations_json, '$.en.title') AS en_title`,
      `json_extract(${p}translations_json, '$.en.metricsBadge') AS en_badge`,
      `json_extract(${p}translations_json, '$.en.businessSignal') AS en_biz`
    );
  }

  return baseCols.join(", ");
}

export function mapNarrowD1RowToRawRecord(
  row: NarrowD1SignalRow,
  locale: Locale,
  options?: { computeFallbackTopics?: boolean }
): RawSignalRecord {
  const tags = safeParseJson<string[]>(row.tags_json, []);
  const persistedTopics = safeParseJson<string[]>(row.topics_json, []);

  let translations: SignalTranslations | null = null;
  if (row.translations_json) {
    translations = safeParseJson<SignalTranslations | null>(
      row.translations_json,
      null
    );
  } else {
    const reconstructed: SignalTranslations = {};
    const meta = safeParseJson<SignalTranslations["_meta"] | null>(
      row.meta_json,
      null
    );
    if (meta) {
      reconstructed._meta = meta;
    }
    if (
      row.locale_json &&
      (locale === "en" || locale === "zh-TW" || locale === "ja")
    ) {
      const block = safeParseJson<LocalizedSignalFields | null>(
        row.locale_json,
        null
      );
      if (block) {
        reconstructed[locale] = block;
      }
    }
    if (locale !== "en" && (row.en_title || row.en_badge || row.en_biz)) {
      reconstructed.en = {
        title: row.en_title || row.title_orig || row.title_zh,
        whatItIs: "",
        businessSignal: row.en_biz || "",
        indieTakeaway: "",
        metricsBadge: row.en_badge || row.metrics_badge,
        tags: [],
      };
    }
    if (Object.keys(reconstructed).length > 0) {
      translations = reconstructed;
    }
  }

  const topics = resolvePersistedTopics(
    persistedTopics,
    options?.computeFallbackTopics
      ? {
          titleZh: row.title_zh,
          titleOrig: row.title_orig,
          whatItIs: row.what_it_is,
          businessSignal: row.business_signal,
          indieTakeaway: row.indie_takeaway,
          tags,
          sourcePlatform: row.source_platform as SourcePlatform,
          sourceSublabel: row.source_sublabel,
          translations,
        }
      : undefined
  );

  const score = Number(row.score ?? 7.5);
  const isTopPick =
    typeof row.is_top_pick === "boolean"
      ? row.is_top_pick
      : Number(row.is_top_pick) !== 0;

  return {
    id: String(row.id),
    dateKey: String(row.date_key),
    titleZh: String(row.title_zh ?? ""),
    titleOrig: String(row.title_orig ?? ""),
    category: row.category as SignalCategory,
    whatItIs: String(row.what_it_is ?? ""),
    businessSignal: String(row.business_signal ?? ""),
    indieTakeaway: String(row.indie_takeaway ?? ""),
    metricsBadge: String(row.metrics_badge ?? ""),
    metricType: row.metric_type as MetricType,
    tags,
    topics,
    seoSlug: resolvePersistedSlug(row.seo_slug, {
      id: String(row.id),
      enTitle: translations?.en?.title ?? row.en_title,
      titleOrig: row.title_orig,
      metricsBadge:
        translations?.en?.metricsBadge ?? row.en_badge ?? row.metrics_badge,
    }),
    score,
    isTopPick,
    sourcePlatform: row.source_platform as SourcePlatform,
    sourceSublabel: String(row.source_sublabel ?? ""),
    sourceUrl: String(row.source_url ?? ""),
    publishedAt: String(row.published_at ?? ""),
    translations,
  };
}

export function mapD1OverviewRow(
  row: D1DailyOverviewRow
): RawDailyOverviewRecord {
  const updatedAt =
    typeof row.updated_at === "string" && row.updated_at.trim()
      ? row.updated_at.trim()
      : undefined;
  return {
    dateKey: String(row.date_key),
    scannedCount: Number(row.scanned_count ?? 0),
    selectedCount: Number(row.selected_count ?? 0),
    estimatedReadMinutes: Number(row.estimated_read_minutes ?? 5),
    summaryNote: String(row.summary_note ?? ""),
    summaryTranslations: safeParseJson<SummaryTranslations>(
      row.summary_translations_json,
      {}
    ),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

export function parseD1HubStatsRows(
  rows: readonly D1HubStatRow[]
): HubDirectory | null {
  const topics: ActiveTopicStat[] = [];
  const sources: ActiveSourceStat[] = [];

  for (const r of rows) {
    const count = Number(r.signal_count ?? 0);
    if (count <= 0) continue;
    const revenueCount = Number(r.revenue_count ?? 0);
    const lastModifiedDate = String(r.last_modified_date ?? "");

    if (r.kind === "topic" && isValidTopicSlug(r.slug)) {
      topics.push({
        slug: r.slug,
        count,
        revenueCount,
        lastModifiedDate,
      });
    } else if (r.kind === "source" && isValidSourcePlatform(r.slug)) {
      sources.push({
        platform: r.slug,
        count,
        revenueCount,
        lastModifiedDate,
      });
    }
  }

  if (topics.length === 0 && sources.length === 0) {
    return null;
  }

  topics.sort((a, b) => b.count - a.count);
  sources.sort((a, b) => b.count - a.count);
  return { topics, sources };
}

const VALID_SIGNAL_CATEGORIES: readonly SignalCategory[] = [
  "launch",
  "revenue",
  "pain_point",
  "ai_trend",
] as const;

export function isValidSignalCategory(
  value: string | undefined | null
): value is SignalCategory {
  if (!value) return false;
  return (VALID_SIGNAL_CATEGORIES as readonly string[]).includes(value);
}

const VALID_SIGNAL_ID_RE = /^sig-[a-zA-Z0-9_-]{2,80}$/;

export function isValidSignalId(
  value: string | undefined | null
): value is string {
  if (!value) return false;
  return VALID_SIGNAL_ID_RE.test(value.trim());
}
