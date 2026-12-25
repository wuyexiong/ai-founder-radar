import {
  type D1Executor,
  type D1ScalarParam,
  hasD1Configured,
  isTestD1OverrideActive,
  isWorkersRuntime,
  resolveD1Executor,
} from "@/db/d1";
import { DEFAULT_LOCALE, type Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import {
  buildSitemapShardSummaryFromDates,
  computeScorePercentileFromSnapshot,
  CORPUS_RUNTIME_SNAPSHOT_KEY,
  type CorpusRuntimeSnapshot,
  estimateFallbackScorePercentile,
  parseCorpusRuntimeSnapshot,
} from "@/lib/corpus-meta";
import {
  buildRelaxedFts5MatchQuery,
  buildSafeFts5MatchQuery,
} from "@/lib/fts";
import {
  INDEXABLE_SIGNAL_MIN_SCORE,
  isIndexableSignalDetail,
} from "@/lib/seo";
import { localizeSourceSublabel } from "@/lib/localize-sublabel";
import { createBoundedIpRateLimiter } from "@/lib/rate-limit";
import {
  getSourceCopy,
  getTopicCopy,
  isValidSourcePlatform,
  isValidTopicSlug,
  matchCanonicalTopics,
  SOURCE_PLATFORMS,
  TOPIC_SLUGS,
  type TopicMatchCandidate,
  type TopicSlug,
} from "@/lib/seo-taxonomy";
import {
  computeSignalBenchmarkStats,
  type SignalBenchmarkStats,
} from "@/lib/signal-intel";
import {
  enforceStrictMetricType,
  formatSignalAgeBadge,
  resolveSignalLinks,
} from "@/lib/signal-meta";
import { buildSignalSeoSlug, extractCanonicalSignalId } from "@/lib/utils";
import {
  deriveTraditionalFieldsLight,
  toTraditionalTwLight,
} from "@/lib/zh-tw-light";
import type {
  ClientSignalItem,
  DailyOverview,
  IndieToolItem,
  LocalizedSignalDossier,
  LocalizedSignalFields,
  MetricType,
  SignalCategory,
  SignalDossierMetrics,
  SignalItem,
  SignalTranslations,
  SourcePlatform,
  SummaryTranslations,
} from "@/types/signal";

let cachedLocalFallbackMod:
  | typeof import("@/lib/local-fallback-dataset")
  | null = null;

async function loadLocalFallbackModule() {
  if (!cachedLocalFallbackMod) {
    cachedLocalFallbackMod = await import("@/lib/local-fallback-dataset");
  }
  return cachedLocalFallbackMod;
}

export const DEGRADED_RESPONSE_HEADER = "X-Radar-Degraded";

export type RadarStorageMode = "d1" | "local-fallback";

export interface RepoQueryContext {
  d1?: D1Executor | null;
  env?: Record<string, unknown> | null;
  /** Optional pre-loaded `corpus_meta` runtime snapshot to deduplicate concurrent reads in a single request */
  corpusSnapshot?: CorpusRuntimeSnapshot | null;
}

export interface HubContext {
  kind: "topic" | "source";
  slug: string;
  label: string;
  seoTitle: string;
  h1: string;
  description: string;
  totalSignals: number;
  revenueCount: number;
  painPointCount: number;
  avgScore: number;
  latestDateKey: string;
}

export interface ActiveTopicStat {
  slug: TopicSlug;
  count: number;
  revenueCount: number;
  lastModifiedDate: string;
  avgScore?: number;
}

export interface ActiveSourceStat {
  platform: SourcePlatform;
  count: number;
  revenueCount: number;
  lastModifiedDate: string;
  avgScore?: number;
}

export interface HubDirectory {
  topics: ActiveTopicStat[];
  sources: ActiveSourceStat[];
}

export interface RadarPagePayload {
  locale: Locale;
  storageMode: RadarStorageMode;
  isArchiveRoute?: boolean;
  availableDates: string[];
  activeDate: string;
  overview: DailyOverview;
  items: SignalItem[];
  weeklyRevenueLeaders?: SignalItem[];
  tools?: IndieToolItem[];
  hub?: HubContext;
  hubDirectory?: HubDirectory;
}

export interface RawSignalRecord {
  id: string;
  dateKey: string;
  titleZh: string;
  titleOrig: string;
  category: SignalCategory;
  whatItIs: string;
  businessSignal: string;
  indieTakeaway: string;
  metricsBadge: string;
  metricType: MetricType;
  tags: string[];
  topics: TopicSlug[];
  seoSlug?: string;
  score: number;
  isTopPick: boolean;
  sourcePlatform: SourcePlatform;
  sourceSublabel: string;
  sourceUrl: string;
  publishedAt: string;
  hasDossier?: boolean;
  translations?: SignalTranslations | null;
}

interface RawDailyOverviewRecord {
  dateKey: string;
  scannedCount: number;
  selectedCount: number;
  estimatedReadMinutes: number;
  summaryNote: string;
  summaryTranslations?: SummaryTranslations | null;
  updatedAt?: string;
}

export const ARCHIVE_DATES_LIMIT = 365;
export const RECENT_CORPUS_CACHE_LIMIT = 360;
export const HUB_DISPLAY_ITEMS_LIMIT = 60;
export const WORKER_DAILY_DISPLAY_ITEMS_LIMIT = 60;
export const WORKER_DAILY_SCAN_ITEMS_LIMIT = 140;
export const SITEMAP_SIGNALS_LIMIT = 5000;
export { INDEXABLE_SIGNAL_MIN_SCORE, isIndexableSignalDetail };
export const STATIC_PREBUILD_SIGNALS_LIMIT = 60;
export const HOME_INITIAL_SSR_LIMIT = 15;

const CORPUS_MEMORY_TTL_MS = 60_000;
const CORPUS_META_MEMORY_TTL_MS = 10 * 60_000;
const CORPUS_META_MEMORY_KEY = "afr-corpus-runtime-snapshot:d1";
const MAX_REPO_MEMORY_CACHE_ENTRIES = 32;
const MAX_SLUG_MEMORY_CACHE_ENTRIES = 1024;

interface MemoryCacheEntry {
  expiresAt: number;
  value: unknown;
}

const repoMemoryCache = new Map<string, MemoryCacheEntry>();
const slugMemoryCache = new Map<string, string>();
const nodeInFlightCache = new Map<string, Promise<unknown>>();
let dossierTableMissingUntil = 0;

export function clearSignalsRepoMemoryCache(): void {
  repoMemoryCache.clear();
  slugMemoryCache.clear();
  nodeInFlightCache.clear();
  dossierTableMissingUntil = 0;
}

export function peekCachedCanonicalSignalSlug(
  targetId: string,
  ctx?: RepoQueryContext
): string | null {
  if (!canUseRepoMemoryCache(ctx) || !isD1Ready(ctx)) return null;
  return slugMemoryCache.get(targetId) ?? null;
}

function rememberCanonicalSignalSlug(
  targetId: string,
  canonicalSlug: string,
  ctx?: RepoQueryContext
): void {
  if (!targetId || !canonicalSlug || !canUseRepoMemoryCache(ctx) || !isD1Ready(ctx)) {
    return;
  }
  if (slugMemoryCache.has(targetId)) {
    slugMemoryCache.delete(targetId);
  } else if (slugMemoryCache.size >= MAX_SLUG_MEMORY_CACHE_ENTRIES) {
    const oldest = slugMemoryCache.keys().next().value;
    if (oldest !== undefined) slugMemoryCache.delete(oldest);
  }
  slugMemoryCache.set(targetId, canonicalSlug);
}

function canUseRepoMemoryCache(ctx?: RepoQueryContext): boolean {
  return !isTestD1OverrideActive() && ctx?.d1 === undefined;
}

function readCachedCorpusSnapshotSync(
  ctx?: RepoQueryContext
): CorpusRuntimeSnapshot | null {
  if (!canUseRepoMemoryCache(ctx) || !isD1Ready(ctx)) return null;
  const hit = repoMemoryCache.get(CORPUS_META_MEMORY_KEY);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.value as CorpusRuntimeSnapshot;
  }
  return null;
}

function writeCachedCorpusSnapshotSync(
  snapshot: CorpusRuntimeSnapshot,
  ctx?: RepoQueryContext
): void {
  if (!canUseRepoMemoryCache(ctx) || !isD1Ready(ctx)) return;
  if (
    !repoMemoryCache.has(CORPUS_META_MEMORY_KEY) &&
    repoMemoryCache.size >= MAX_REPO_MEMORY_CACHE_ENTRIES
  ) {
    const oldestKey = repoMemoryCache.keys().next().value;
    if (oldestKey !== undefined) {
      repoMemoryCache.delete(oldestKey);
    }
  }
  repoMemoryCache.set(CORPUS_META_MEMORY_KEY, {
    expiresAt: Date.now() + CORPUS_META_MEMORY_TTL_MS,
    value: snapshot,
  });
}

export async function getCorpusRuntimeSnapshot(
  ctx?: RepoQueryContext
): Promise<CorpusRuntimeSnapshot | null> {
  if (ctx?.corpusSnapshot !== undefined) {
    return ctx.corpusSnapshot;
  }
  const cached = readCachedCorpusSnapshotSync(ctx);
  if (cached) return cached;

  const d1 = getEffectiveD1(ctx);
  if (!d1 || !isD1Ready(ctx)) return null;

  try {
    const row = await d1.first<{ payload_json?: string }>(
      `SELECT payload_json
       FROM corpus_meta
       WHERE meta_key = ?1
       LIMIT 1`,
      [CORPUS_RUNTIME_SNAPSHOT_KEY]
    );
    const parsed = parseCorpusRuntimeSnapshot(row?.payload_json);
    if (parsed) {
      writeCachedCorpusSnapshotSync(parsed, ctx);
    }
    return parsed;
  } catch {
    return null;
  }
}

function getEffectiveD1(ctx?: RepoQueryContext): D1Executor | null {
  if (ctx?.d1 !== undefined) return ctx.d1;
  return resolveD1Executor(ctx?.env, { preferReadReplica: true });
}

function isD1Ready(ctx?: RepoQueryContext): boolean {
  if (ctx?.d1) return true;
  if (ctx?.d1 === null) return false;
  return hasD1Configured(ctx?.env);
}

async function runWithMemoryCache<T>(
  cacheKey: string,
  loader: () => Promise<T>,
  ctx?: RepoQueryContext,
  ttlMs = CORPUS_MEMORY_TTL_MS,
  shouldCache?: (value: T) => boolean
): Promise<T> {
  if (isTestD1OverrideActive() || ctx?.d1 !== undefined) {
    return loader();
  }

  const scopedKey = `${cacheKey}:${isD1Ready(ctx) ? "d1" : "local"}`;
  const now = Date.now();
  const hit = repoMemoryCache.get(scopedKey);
  if (hit && hit.expiresAt > now) {
    return hit.value as T;
  }

  const activeInFlight = isWorkersRuntime() ? null : nodeInFlightCache;
  const pending = activeInFlight?.get(scopedKey);
  if (pending) {
    return pending as Promise<T>;
  }

  const execute = (async (): Promise<T> => {
    const result = await loader();
    if (!shouldCache || shouldCache(result)) {
      if (
        !repoMemoryCache.has(scopedKey) &&
        repoMemoryCache.size >= MAX_REPO_MEMORY_CACHE_ENTRIES
      ) {
        const oldestKey = repoMemoryCache.keys().next().value;
        if (oldestKey !== undefined) {
          repoMemoryCache.delete(oldestKey);
        }
      }
      repoMemoryCache.set(scopedKey, {
        expiresAt: Date.now() + ttlMs,
        value: result,
      });
    }
    return result;
  })();

  activeInFlight?.set(scopedKey, execute);
  try {
    return await execute;
  } finally {
    activeInFlight?.delete(scopedKey);
  }
}

function safeParseJson<T>(raw: unknown, fallback: T): T {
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

function resolvePersistedTopics(
  persisted: readonly string[] | null | undefined,
  fallbackCandidate?: TopicMatchCandidate
): TopicSlug[] {
  if (Array.isArray(persisted) && persisted.length > 0) {
    const valid = persisted.filter((t): t is TopicSlug => isValidTopicSlug(t));
    if (valid.length > 0) return valid;
  }
  return fallbackCandidate ? matchCanonicalTopics(fallbackCandidate) : [];
}

function resolvePersistedSlug(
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
  /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;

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
              .map((slug) => `#${getTopicCopy(slug, "en").shortLabel.replace(/\s+/g, "")}`)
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
      title: base.titleOrig || base.titleZh,
      whatItIs: base.whatItIs,
      businessSignal: base.businessSignal,
      indieTakeaway: base.indieTakeaway,
      metricsBadge: base.metricsBadge,
      tags: base.tags,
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
      locale === "en" ? localized.whatItIs : localized.whatItIs || base.whatItIs,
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
    return (
      summaryTranslations?.en ||
      `Curated ${selectedCount} verified Micro-SaaS launches, real MRR case studies, and high-intent user pain points.`
    );
  }
  return (
    summaryTranslations?.ja ||
    `本日は海外の最新プロダクト、リアルなMRR収益事例、ユーザーの課題シグナルから厳選した ${selectedCount} 件をお届けします。`
  );
}

interface NarrowD1SignalRow {
  id: string;
  date_key: string;
  title_zh: string;
  title_orig: string;
  category: string;
  what_it_is: string;
  business_signal: string;
  indie_takeaway: string;
  metrics_badge: string;
  metric_type: string;
  tags_json: string;
  topics_json: string;
  seo_slug: string;
  score: number;
  is_top_pick: number | boolean;
  source_platform: string;
  source_sublabel: string;
  source_url: string;
  published_at: string;
  meta_json?: string | null;
  locale_json?: string | null;
  en_title?: string | null;
  en_badge?: string | null;
  translations_json?: string | null;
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
      `json_extract(${p}translations_json, '$.en.metricsBadge') AS en_badge`
    );
  } else if (locale === "ja") {
    baseCols.push(
      `json_extract(${p}translations_json, '$.ja') AS locale_json`,
      `json_extract(${p}translations_json, '$.en.title') AS en_title`,
      `json_extract(${p}translations_json, '$.en.metricsBadge') AS en_badge`
    );
  } else {
    baseCols.push(
      `json_extract(${p}translations_json, '$.en.title') AS en_title`,
      `json_extract(${p}translations_json, '$.en.metricsBadge') AS en_badge`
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
    if (locale !== "en" && (row.en_title || row.en_badge)) {
      reconstructed.en = {
        title: row.en_title || row.title_orig || row.title_zh,
        whatItIs: "",
        businessSignal: "",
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

const DAILY_BALANCED_CATEGORIES: readonly SignalCategory[] = [
  "revenue",
  "launch",
  "pain_point",
  "ai_trend",
];

export const DAILY_PRIORITY_PLATFORM_FLOORS: Readonly<
  Partial<Record<SourcePlatform, number>>
> = {
  producthunt: 10,
  hackernews: 10,
  appstore: 10,
  github: 8,
  reddit: 6,
  trustmrr: 4,
  acquire: 4,
  microns: 3,
  skool: 3,
  indiehackers: 3,
};

export const DAILY_PLATFORM_SOFT_CAPS: Readonly<
  Partial<Record<SourcePlatform, number>>
> = {
  producthunt: 12,
  hackernews: 12,
  appstore: 10,
  github: 10,
  reddit: 10,
  trustmrr: 8,
  acquire: 6,
  microns: 6,
  skool: 6,
  indiehackers: 6,
};

export interface DailyBalanceCandidate {
  id: string;
  category: string;
  score: number;
  sourcePlatform?: string | null;
  source_platform?: string | null;
  sourceSublabel?: string | null;
  source_sublabel?: string | null;
  metricsBadge?: string | null;
  metrics_badge?: string | null;
}

export interface SelectBalancedDailyOptions {
  platformFloors?: Readonly<Partial<Record<string, number>>>;
  platformSoftCaps?: Readonly<Partial<Record<string, number>>>;
}

function getRowSourcePlatform(row: DailyBalanceCandidate): string {
  return String(row.sourcePlatform ?? row.source_platform ?? "")
    .trim()
    .toLowerCase();
}

export function detectAppStoreRegion(
  row: DailyBalanceCandidate
): "us" | "jp" | "other" {
  const combined = `${row.sourceSublabel ?? row.source_sublabel ?? ""} ${row.metricsBadge ?? row.metrics_badge ?? ""}`;
  if (/美区|美區|\bUS\b|米国/i.test(combined)) return "us";
  if (/日区|日區|\bJP\b|日本/i.test(combined)) return "jp";
  return "other";
}

function parseCompactCountToken(rawNum: string, suffix?: string): number {
  const base = Number(rawNum.replace(/,/g, ""));
  if (!Number.isFinite(base)) return 0;
  const unit = (suffix ?? "").toLowerCase();
  if (unit === "k") return base * 1_000;
  if (unit === "m") return base * 1_000_000;
  return base;
}

/**
 * Deterministic within-platform popularity tie-breaker for equal-score signals:
 * - Product Hunt / App Store: lower chart rank (`#1` > `#15`) wins (`1000 - rank`);
 * - Hacker News: higher engagement (`points + comments * 1.4`) wins.
 */
export function computePlatformHeatTieBreaker(
  row: DailyBalanceCandidate
): number {
  const platform = getRowSourcePlatform(row);
  const sublabel = String(row.sourceSublabel ?? row.source_sublabel ?? "");
  const badge = String(row.metricsBadge ?? row.metrics_badge ?? "");
  const combined = `${sublabel} ${badge}`;

  if (platform === "producthunt" || platform === "appstore") {
    const rankMatch = combined.match(/#\s*(\d+)/);
    if (rankMatch) {
      const rank = Number.parseInt(rankMatch[1]!, 10);
      if (Number.isFinite(rank) && rank > 0) {
        return Math.max(1, 1000 - Math.min(999, rank));
      }
    }
    return 0;
  }

  if (platform === "hackernews") {
    const ptsMatch = combined.match(/[▲△]\s*([\d,.]+)\s*([kKmM])?/);
    const cmtMatch =
      combined.match(/💬\s*([\d,.]+)\s*([kKmM])?/) ??
      combined.match(
        /\b([\d,.]+)\s*([kKmM])?\s*(?:comments?|痛点讨论|痛點討論|pain|議論)/i
      );
    const pts = ptsMatch
      ? parseCompactCountToken(ptsMatch[1]!, ptsMatch[2])
      : 0;
    const cmts = cmtMatch
      ? parseCompactCountToken(cmtMatch[1]!, cmtMatch[2])
      : 0;
    return pts + cmts * 1.4;
  }

  return 0;
}

/**
 * Orders daily candidates by `score DESC` while re-ranking equal-score ties *within* each
 * platform by popularity (`computePlatformHeatTieBreaker DESC`) without distorting relative
 * cross-platform ordering at equal scores.
 */
function orderDailyRowsWithPlatformHeat<T extends DailyBalanceCandidate>(
  rows: readonly T[]
): T[] {
  const scoreOrdered = rows
    .map((row, origIdx) => ({ row, origIdx }))
    .sort((a, b) => b.row.score - a.row.score || a.origIdx - b.origIdx)
    .map((entry) => entry.row);

  const buckets = new Map<string, number[]>();
  for (let i = 0; i < scoreOrdered.length; i++) {
    const row = scoreOrdered[i]!;
    const platform = getRowSourcePlatform(row);
    if (
      platform !== "producthunt" &&
      platform !== "hackernews" &&
      platform !== "appstore"
    ) {
      continue;
    }
    const key = `${row.score}|${platform}`;
    const list = buckets.get(key);
    if (list) list.push(i);
    else buckets.set(key, [i]);
  }

  for (const indices of buckets.values()) {
    if (indices.length <= 1) continue;
    const sortedRows = indices
      .map((slotIdx, order) => ({
        row: scoreOrdered[slotIdx]!,
        heat: computePlatformHeatTieBreaker(scoreOrdered[slotIdx]!),
        order,
      }))
      .sort((a, b) => b.heat - a.heat || a.order - b.order)
      .map((entry) => entry.row);

    for (let k = 0; k < indices.length; k++) {
      scoreOrdered[indices[k]!] = sortedRows[k]!;
    }
  }

  return scoreOrdered;
}

/**
 * Dual-dimension (8-platform floors + soft caps + 4-category diversity) balanced daily sampler:
 * 1. Reserves per-platform floors (at `limit = 60`: PH 10, HN 10, App Store 10 split 5 US + 5 JP,
 *    GitHub 8, Reddit 6, TrustMRR 4, Acquire 4, Indie Hackers 3; proportionally scaled for smaller caps).
 * 2. Guarantees at least `floor(limit / 6)` items per non-empty category across all 4 categories
 *    while honoring per-platform soft caps (so App Store stays <= 10 instead of dominating Top Picks).
 * 3. Fills remaining slots by `score DESC` within soft caps, then relaxes soft caps only if still `< cap`.
 */
export function selectBalancedDailyRows<T extends DailyBalanceCandidate>(
  rows: readonly T[],
  limit = WORKER_DAILY_DISPLAY_ITEMS_LIMIT,
  options?: SelectBalancedDailyOptions
): T[] {
  const cap = Math.max(1, Math.floor(limit));
  const orderedRows = orderDailyRowsWithPlatformHeat(rows);
  if (orderedRows.length <= cap) {
    return orderedRows;
  }

  const pickedIds = new Set<string>();
  const categoryCounts = new Map<string, number>();
  const platformCounts = new Map<string, number>();

  const markPicked = (row: T) => {
    pickedIds.add(row.id);
    categoryCounts.set(row.category, (categoryCounts.get(row.category) ?? 0) + 1);
    const plat = getRowSourcePlatform(row);
    if (plat) {
      platformCounts.set(plat, (platformCounts.get(plat) ?? 0) + 1);
    }
  };

  const scaleFactor = cap >= 55 ? 1 : cap / WORKER_DAILY_DISPLAY_ITEMS_LIMIT;
  const rawPlatformFloors =
    options?.platformFloors ?? DAILY_PRIORITY_PLATFORM_FLOORS;
  const shouldScaleDefaultFloors = options?.platformFloors === undefined;

  const rawSoftCaps = options?.platformSoftCaps ?? DAILY_PLATFORM_SOFT_CAPS;
  const shouldScaleDefaultSoftCaps = options?.platformSoftCaps === undefined;
  const effectiveSoftCaps = new Map<string, number>();
  for (const [platformKey, configuredCap] of Object.entries(rawSoftCaps)) {
    const numericCap = Number(configuredCap ?? 0);
    if (!Number.isFinite(numericCap) || numericCap <= 0) continue;
    const normPlat = platformKey.trim().toLowerCase();
    const scaledCap = shouldScaleDefaultSoftCaps
      ? Math.max(1, Math.ceil(numericCap * scaleFactor))
      : Math.min(cap, Math.floor(numericCap));
    effectiveSoftCaps.set(normPlat, scaledCap);
  }

  const isUnderSoftCap = (row: T): boolean => {
    const plat = getRowSourcePlatform(row);
    if (!plat) return true;
    const platCap = effectiveSoftCaps.get(plat);
    if (platCap === undefined) return true;
    return (platformCounts.get(plat) ?? 0) < platCap;
  };

  // Pass 1: Reserve all configured platform floors (with App Store balanced US 5 + JP 5)
  for (const [platformKey, configuredFloor] of Object.entries(
    rawPlatformFloors
  )) {
    if (pickedIds.size >= cap) break;
    const numericFloor = Number(configuredFloor ?? 0);
    if (!Number.isFinite(numericFloor) || numericFloor <= 0) continue;

    const normalizedPlatform = platformKey.trim().toLowerCase();
    const targetFloor = shouldScaleDefaultFloors
      ? Math.min(
          cap,
          scaleFactor === 1
            ? Math.floor(numericFloor)
            : Math.max(cap >= 12 ? 1 : 0, Math.floor(numericFloor * scaleFactor))
        )
      : Math.min(Math.floor(numericFloor), cap);

    if (targetFloor <= 0) continue;

    if (normalizedPlatform === "appstore") {
      const usTarget = Math.ceil(targetFloor / 2);
      const jpTarget = targetFloor - usTarget;
      let usPicked = 0;
      let jpPicked = 0;
      let appStorePicked = 0;

      for (const row of orderedRows) {
        if (pickedIds.size >= cap || usPicked >= usTarget) break;
        if (
          getRowSourcePlatform(row) === "appstore" &&
          !pickedIds.has(row.id) &&
          detectAppStoreRegion(row) === "us"
        ) {
          markPicked(row);
          usPicked += 1;
          appStorePicked += 1;
        }
      }

      for (const row of orderedRows) {
        if (pickedIds.size >= cap || jpPicked >= jpTarget) break;
        if (
          getRowSourcePlatform(row) === "appstore" &&
          !pickedIds.has(row.id) &&
          detectAppStoreRegion(row) === "jp"
        ) {
          markPicked(row);
          jpPicked += 1;
          appStorePicked += 1;
        }
      }

      // Top up remaining appstore floor if one region had fewer entries or unlabeled region
      for (const row of orderedRows) {
        if (pickedIds.size >= cap || appStorePicked >= targetFloor) break;
        if (
          getRowSourcePlatform(row) === "appstore" &&
          !pickedIds.has(row.id)
        ) {
          markPicked(row);
          appStorePicked += 1;
        }
      }
      continue;
    }

    let platPicked = 0;
    for (const row of orderedRows) {
      if (pickedIds.size >= cap || platPicked >= targetFloor) break;
      if (
        getRowSourcePlatform(row) === normalizedPlatform &&
        !pickedIds.has(row.id)
      ) {
        markPicked(row);
        platPicked += 1;
      }
    }
  }

  // Pass 2: Reserve 4-category floors (incorporating Pass 1 selections & honoring platform soft caps)
  const perCategoryFloor = Math.max(1, Math.floor(cap / 6));
  for (const cat of DAILY_BALANCED_CATEGORIES) {
    let catPicked = categoryCounts.get(cat) ?? 0;
    for (const row of orderedRows) {
      if (pickedIds.size >= cap || catPicked >= perCategoryFloor) break;
      if (
        row.category === cat &&
        !pickedIds.has(row.id) &&
        isUnderSoftCap(row)
      ) {
        markPicked(row);
        catPicked += 1;
      }
    }
  }

  // Pass 3: Fill remaining seats by global score DESC while respecting platform soft caps
  if (pickedIds.size < cap) {
    for (const row of orderedRows) {
      if (pickedIds.size >= cap) break;
      if (!pickedIds.has(row.id) && isUnderSoftCap(row)) {
        markPicked(row);
      }
    }
  }

  // Pass 4: Fallback relaxation if total < cap because active platforms exhausted their soft caps
  if (pickedIds.size < cap) {
    for (const row of orderedRows) {
      if (pickedIds.size >= cap) break;
      if (!pickedIds.has(row.id)) {
        markPicked(row);
      }
    }
  }

  return orderedRows.filter((row) => pickedIds.has(row.id));
}

function aggregateHubDirectoryFromLocalRecords(
  records: readonly RawSignalRecord[]
): HubDirectory {
  const topicMap = new Map<TopicSlug, ActiveTopicStat>();
  const sourceMap = new Map<SourcePlatform, ActiveSourceStat>();

  for (const record of records) {
    const isRevenue =
      record.category === "revenue" || record.metricType === "revenue";

    const prevSource = sourceMap.get(record.sourcePlatform);
    if (!prevSource) {
      sourceMap.set(record.sourcePlatform, {
        platform: record.sourcePlatform,
        count: 1,
        revenueCount: isRevenue ? 1 : 0,
        lastModifiedDate: record.dateKey,
      });
    } else {
      prevSource.count += 1;
      if (isRevenue) prevSource.revenueCount += 1;
      if (record.dateKey > prevSource.lastModifiedDate) {
        prevSource.lastModifiedDate = record.dateKey;
      }
    }

    for (const slug of record.topics) {
      const prevTopic = topicMap.get(slug);
      if (!prevTopic) {
        topicMap.set(slug, {
          slug,
          count: 1,
          revenueCount: isRevenue ? 1 : 0,
          lastModifiedDate: record.dateKey,
        });
      } else {
        prevTopic.count += 1;
        if (isRevenue) prevTopic.revenueCount += 1;
        if (record.dateKey > prevTopic.lastModifiedDate) {
          prevTopic.lastModifiedDate = record.dateKey;
        }
      }
    }
  }

  return {
    topics: TOPIC_SLUGS.map((slug) => topicMap.get(slug))
      .filter((stat): stat is ActiveTopicStat => Boolean(stat && stat.count > 0))
      .sort((a, b) => b.count - a.count),
    sources: SOURCE_PLATFORMS.map((p) => sourceMap.get(p))
      .filter((stat): stat is ActiveSourceStat => Boolean(stat && stat.count > 0))
      .sort((a, b) => b.count - a.count),
  };
}

interface D1HubStatRow {
  hub_key: string;
  kind: string;
  slug: string;
  signal_count: number;
  revenue_count: number;
  last_modified_date: string;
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

export async function getSeoHubIndexWithStatus(
  ctx?: RepoQueryContext
): Promise<{ data: HubDirectory; degraded: boolean }> {
  return runWithMemoryCache(
    "afr-seo-hub-index-d1",
    async () => {
      const d1 = getEffectiveD1(ctx);
      const d1Configured = Boolean(d1 && isD1Ready(ctx));
      if (d1 && d1Configured) {
        const snapshot = await getCorpusRuntimeSnapshot(ctx);
        if (
          snapshot &&
          (snapshot.hubDirectory.topics.length > 0 ||
            snapshot.hubDirectory.sources.length > 0)
        ) {
          return { data: snapshot.hubDirectory, degraded: false };
        }
        try {
          const res = await d1.query<D1HubStatRow>(
            `SELECT hub_key, kind, slug, signal_count, revenue_count, last_modified_date
             FROM hub_stats
             LIMIT 64`
          );
          const parsed = parseD1HubStatsRows(res.results);
          if (parsed) return { data: parsed, degraded: false };
        } catch {
          // Fall through to local fallback (marked degraded below)
        }
      }
      const { getLocalRawRecords: loadRecords } =
        await loadLocalFallbackModule();
      return {
        data: aggregateHubDirectoryFromLocalRecords(loadRecords()),
        degraded: d1Configured,
      };
    },
    ctx,
    CORPUS_MEMORY_TTL_MS,
    (res) => !res.degraded
  );
}

export async function getSeoHubIndex(
  ctx?: RepoQueryContext
): Promise<HubDirectory> {
  return (await getSeoHubIndexWithStatus(ctx)).data;
}

interface D1DailyOverviewRow {
  date_key: string;
  scanned_count: number;
  selected_count: number;
  estimated_read_minutes: number;
  summary_note: string;
  summary_translations_json: string;
  updated_at?: string | null;
}

function mapD1OverviewRow(row: D1DailyOverviewRow): RawDailyOverviewRecord {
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

export async function getAllAvailableDatesWithStatus(
  ctx?: RepoQueryContext
): Promise<{ data: string[]; degraded: boolean }> {
  return runWithMemoryCache(
    "afr-available-dates-d1",
    async () => {
      const d1 = getEffectiveD1(ctx);
      const d1Configured = Boolean(d1 && isD1Ready(ctx));
      if (d1 && d1Configured) {
        const snapshot = await getCorpusRuntimeSnapshot(ctx);
        if (snapshot && snapshot.availableDates.length > 0) {
          return { data: [...snapshot.availableDates], degraded: false };
        }
        try {
          const res = await d1.query<{ date_key: string }>(
            `SELECT date_key FROM daily_stats ORDER BY date_key DESC LIMIT ?1`,
            [ARCHIVE_DATES_LIMIT]
          );
          if (res.results.length > 0) {
            return {
              data: res.results.map((r) => String(r.date_key)),
              degraded: false,
            };
          }
        } catch {
          // Fall through to local fallback (marked degraded below)
        }
      }
      const { getLocalDataset } = await loadLocalFallbackModule();
      return {
        data: getLocalDataset().overviews.map((o) => o.dateKey),
        degraded: d1Configured,
      };
    },
    ctx,
    CORPUS_MEMORY_TTL_MS,
    (res) => !res.degraded
  );
}

export async function getAllAvailableDates(
  ctx?: RepoQueryContext
): Promise<string[]> {
  return (await getAllAvailableDatesWithStatus(ctx)).data;
}

export async function getLatestDailyOverviewWithStatus(
  locale: Locale = DEFAULT_LOCALE,
  ctx?: RepoQueryContext
): Promise<{ data: DailyOverview; degraded: boolean }> {
  const { raw, degraded } = await runWithMemoryCache(
    "afr-latest-overview-d1",
    async (): Promise<{ raw: RawDailyOverviewRecord; degraded: boolean }> => {
      const d1 = getEffectiveD1(ctx);
      const d1Configured = Boolean(d1 && isD1Ready(ctx));
      if (d1 && d1Configured) {
        try {
          const row = await d1.first<D1DailyOverviewRow>(
            `SELECT date_key, scanned_count, selected_count, estimated_read_minutes,
                    summary_note, summary_translations_json, updated_at
             FROM daily_stats
             ORDER BY date_key DESC
             LIMIT 1`
          );
          if (row) return { raw: mapD1OverviewRow(row), degraded: false };
        } catch {
          // Fall through to local fallback (marked degraded below)
        }
      }
      const { getLocalDataset } = await loadLocalFallbackModule();
      const fallback = getLocalDataset().overviews[0];
      const fallbackUpdatedAt =
        fallback?.updatedAt ||
        getLocalDataset().items.find((it) => it.dateKey === fallback?.dateKey)
          ?.publishedAt;
      return {
        raw: {
          dateKey: fallback?.dateKey ?? "2026-11-23",
          scannedCount: fallback?.scannedCount ?? 0,
          selectedCount: fallback?.selectedCount ?? 0,
          estimatedReadMinutes: fallback?.estimatedReadMinutes ?? 5,
          summaryNote: fallback?.summaryNote ?? "",
          summaryTranslations: fallback?.summaryTranslations,
          ...(fallbackUpdatedAt ? { updatedAt: fallbackUpdatedAt } : {}),
        },
        degraded: d1Configured,
      };
    },
    ctx,
    CORPUS_MEMORY_TTL_MS,
    (res) => !res.degraded
  );

  return {
    data: {
      dateKey: raw.dateKey,
      scannedCount: raw.scannedCount,
      selectedCount: raw.selectedCount,
      estimatedReadMinutes: raw.estimatedReadMinutes,
      summaryNote: resolveLocalizedSummary(
        raw.summaryNote,
        raw.summaryTranslations,
        locale,
        raw.selectedCount
      ),
      ...(raw.updatedAt ? { updatedAt: raw.updatedAt } : {}),
    },
    degraded,
  };
}

export async function getLatestDailyOverview(
  locale: Locale = DEFAULT_LOCALE,
  ctx?: RepoQueryContext
): Promise<DailyOverview> {
  return (await getLatestDailyOverviewWithStatus(locale, ctx)).data;
}

export async function getRecentLocalizedSignals(
  locale: Locale = DEFAULT_LOCALE,
  limit = 40,
  ctx?: RepoQueryContext
): Promise<{ latestDateKey: string; items: SignalItem[]; degraded: boolean }> {
  const cappedLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const d1 = getEffectiveD1(ctx);

  if (d1 && isD1Ready(ctx)) {
    try {
      const selectCols = buildNarrowSignalSelectSql(locale);
      const [datesRes, rowsRes] = await d1.batch<Record<string, unknown>>([
        {
          sql: `SELECT date_key FROM daily_stats ORDER BY date_key DESC LIMIT 1`,
        },
        {
          sql: `SELECT ${selectCols}
                FROM signal_items
                ORDER BY date_key DESC, score DESC
                LIMIT ?1`,
          params: [cappedLimit],
        },
      ]);

      const rows = (rowsRes?.results ?? []) as unknown as NarrowD1SignalRow[];
      if (rows.length > 0) {
        const items = rows.map((row) =>
          resolveLocalizedSignal(mapNarrowD1RowToRawRecord(row, locale), locale)
        );
        const topDateRow = datesRes?.results?.[0] as
          | { date_key?: string }
          | undefined;
        const latestDateKey =
          items[0]?.dateKey ?? topDateRow?.date_key ?? "2026-11-23";
        return { latestDateKey, items, degraded: false };
      }
    } catch {
      const { getLocalDataset, getLocalRawRecords: loadRecords } =
        await loadLocalFallbackModule();
      const localRecs = loadRecords().slice(0, cappedLimit);
      const items = localRecs.map((r) => resolveLocalizedSignal(r, locale));
      return {
        latestDateKey:
          items[0]?.dateKey ??
          getLocalDataset().overviews[0]?.dateKey ??
          "2026-11-23",
        items,
        degraded: true,
      };
    }
  }

  const { getLocalDataset, getLocalRawRecords: loadRecords } =
    await loadLocalFallbackModule();
  const localRecs = loadRecords().slice(0, cappedLimit);
  const items = localRecs.map((r) => resolveLocalizedSignal(r, locale));
  return {
    latestDateKey:
      items[0]?.dateKey ??
      getLocalDataset().overviews[0]?.dateKey ??
      "2026-11-23",
    items,
    degraded: true,
  };
}

export function selectWeeklyRevenueLeaders(
  records: readonly RawSignalRecord[],
  activeDate: string,
  locale: Locale
): SignalItem[] {
  const sevenDaysAgo = (() => {
    const parsed = new Date(`${activeDate}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime())) return "";
    return new Date(parsed.getTime() - 7 * 24 * 3600 * 1000)
      .toISOString()
      .slice(0, 10);
  })();

  const candidates = records.filter(
    (rec) => rec.category === "revenue" || rec.metricType === "revenue"
  );

  const recentCrossDay = candidates
    .filter(
      (rec) =>
        rec.dateKey !== activeDate &&
        (!sevenDaysAgo || rec.dateKey >= sevenDaysAgo)
    )
    .sort((a, b) => b.score - a.score || b.dateKey.localeCompare(a.dateKey));

  const olderCrossDay = candidates
    .filter(
      (rec) =>
        rec.dateKey !== activeDate &&
        Boolean(sevenDaysAgo && rec.dateKey < sevenDaysAgo)
    )
    .sort((a, b) => b.score - a.score || b.dateKey.localeCompare(a.dateKey));

  const sameDay = candidates
    .filter((rec) => rec.dateKey === activeDate)
    .sort((a, b) => b.score - a.score);

  return [...recentCrossDay, ...olderCrossDay, ...sameDay]
    .slice(0, 5)
    .map((rec) => resolveLocalizedSignal(rec, locale));
}

async function buildLocalRadarFallbackPayload(
  locale: Locale,
  requestedDate: string | undefined,
  isArchiveRoute: boolean
): Promise<RadarPagePayload | null> {
  const dict = getDictionary(locale);
  const { getLocalDataset, getLocalRawRecords: loadRecords } =
    await loadLocalFallbackModule();
  const localDataset = getLocalDataset();
  const localRecords = loadRecords();
  const availableDates = localDataset.overviews.map((o) => o.dateKey);

  if (isArchiveRoute && requestedDate && !availableDates.includes(requestedDate)) {
    return null;
  }

  const activeDate =
    requestedDate && availableDates.includes(requestedDate)
      ? requestedDate
      : (availableDates[0] ?? "2026-11-23");
  const rawOverview =
    localDataset.overviews.find((o) => o.dateKey === activeDate) ??
    localDataset.overviews[0];
  const dayRecs = selectBalancedDailyRows(
    localRecords.filter((item) => item.dateKey === activeDate),
    WORKER_DAILY_DISPLAY_ITEMS_LIMIT
  );
  const items = dayRecs.map((item) => resolveLocalizedSignal(item, locale));
  const weeklyRevenueLeaders = !isArchiveRoute
    ? selectWeeklyRevenueLeaders(localRecords, activeDate, locale)
    : undefined;

  const fallbackUpdatedAt =
    rawOverview?.updatedAt || dayRecs[0]?.publishedAt || undefined;

  return {
    locale,
    storageMode: "local-fallback",
    isArchiveRoute,
    availableDates,
    activeDate,
    overview: {
      dateKey: rawOverview?.dateKey ?? activeDate,
      scannedCount: rawOverview?.scannedCount ?? items.length,
      selectedCount: rawOverview?.selectedCount ?? items.length,
      estimatedReadMinutes: rawOverview?.estimatedReadMinutes ?? 5,
      summaryNote: resolveLocalizedSummary(
        rawOverview?.summaryNote ?? "",
        rawOverview?.summaryTranslations,
        locale,
        rawOverview?.selectedCount ?? items.length
      ),
      ...(fallbackUpdatedAt ? { updatedAt: fallbackUpdatedAt } : {}),
    },
    items,
    ...(weeklyRevenueLeaders ? { weeklyRevenueLeaders } : {}),
    tools: dict.sidebar.tools,
    hubDirectory: aggregateHubDirectoryFromLocalRecords(localRecords),
  };
}

export type DailyArchiveResolution =
  | { status: "ok"; payload: RadarPagePayload; degraded: boolean }
  | { status: "not_found"; degraded: false }
  | { status: "error"; degraded: true };

/**
 * Single-RTT D1 batch loader for `/[locale]/daily/[date]` Hybrid SSR:
 * - Genuine missing dates in D1 return `status: "not_found"` (HTTP 404 + noindex, zero soft-404);
 * - Transient D1 failures return local sample with `degraded: true` (`X-Radar-Degraded: 1`) or
 *   `status: "error"` (HTTP 503 + `no-store`), never polluting the 30-day edge cache!
 */
export async function resolveDailyArchivePayload(
  locale: Locale,
  requestedDate: string,
  ctx?: RepoQueryContext
): Promise<DailyArchiveResolution> {
  const d1 = getEffectiveD1(ctx);
  const dict = getDictionary(locale);

  if (d1 && isD1Ready(ctx)) {
    try {
      const selectCols = buildNarrowSignalSelectSql(locale);
      const cachedMeta = readCachedCorpusSnapshotSync(ctx);
      const batchStmts: Array<{
        sql: string;
        params?: readonly D1ScalarParam[];
      }> = [
        {
          sql: `SELECT date_key, scanned_count, selected_count, estimated_read_minutes,
                       summary_note, summary_translations_json, updated_at
                FROM daily_stats
                WHERE date_key = ?1
                LIMIT 1`,
          params: [requestedDate],
        },
        {
          sql: `SELECT ${selectCols}
                FROM signal_items
                WHERE date_key = ?1
                ORDER BY score DESC
                LIMIT ?2`,
          params: [requestedDate, WORKER_DAILY_SCAN_ITEMS_LIMIT],
        },
      ];
      if (!cachedMeta) {
        batchStmts.push({
          sql: `SELECT payload_json
                FROM corpus_meta
                WHERE meta_key = ?1
                LIMIT 1`,
          params: [CORPUS_RUNTIME_SNAPSHOT_KEY],
        });
      }

      const [overviewRes, itemsRes, metaRes] = await d1.batch<
        Record<string, unknown>
      >(batchStmts);

      const rawOverviewRow = overviewRes?.results?.[0] as unknown as
        | D1DailyOverviewRow
        | undefined;
      const rawDayRows = (itemsRes?.results ??
        []) as unknown as NarrowD1SignalRow[];

      const loadedMeta = cachedMeta
        ? cachedMeta
        : parseCorpusRuntimeSnapshot(
            (metaRes?.results?.[0] as { payload_json?: string } | undefined)
              ?.payload_json
          );
      if (!cachedMeta && loadedMeta) {
        writeCachedCorpusSnapshotSync(loadedMeta, ctx);
      }

      if (!rawOverviewRow && rawDayRows.length === 0) {
        return { status: "not_found", degraded: false };
      }

      const balancedRows = selectBalancedDailyRows(
        rawDayRows,
        WORKER_DAILY_DISPLAY_ITEMS_LIMIT
      );
      const sub8DossierSet = loadedMeta?.subThresholdDossierIds?.length
        ? new Set(loadedMeta.subThresholdDossierIds)
        : null;
      const items = balancedRows.map((r) => {
        const mapped = mapNarrowD1RowToRawRecord(r, locale);
        if (sub8DossierSet?.has(mapped.id)) {
          mapped.hasDossier = true;
        }
        return resolveLocalizedSignal(mapped, locale);
      });

      const availableDates = loadedMeta?.availableDates
        ? [...loadedMeta.availableDates]
        : [];
      if (!availableDates.includes(requestedDate)) {
        availableDates.push(requestedDate);
        availableDates.sort((a, b) => b.localeCompare(a));
      }

      const mappedOverview = rawOverviewRow
        ? mapD1OverviewRow(rawOverviewRow)
        : {
            dateKey: requestedDate,
            scannedCount: rawDayRows.length,
            selectedCount: items.length,
            estimatedReadMinutes: Math.max(4, Math.ceil(items.length / 3.5)),
            summaryNote: "",
            summaryTranslations: undefined,
          };

      const hubDirectory: HubDirectory = loadedMeta?.hubDirectory ?? {
        topics: [],
        sources: [],
      };

      return {
        status: "ok",
        degraded: false,
        payload: {
          locale,
          storageMode: "d1",
          isArchiveRoute: true,
          availableDates,
          activeDate: requestedDate,
          overview: {
            dateKey: requestedDate,
            scannedCount: mappedOverview.scannedCount,
            selectedCount: mappedOverview.selectedCount,
            estimatedReadMinutes: mappedOverview.estimatedReadMinutes,
            summaryNote: resolveLocalizedSummary(
              mappedOverview.summaryNote,
              mappedOverview.summaryTranslations,
              locale,
              mappedOverview.selectedCount
            ),
            ...(mappedOverview.updatedAt
              ? { updatedAt: mappedOverview.updatedAt }
              : {}),
          },
          items,
          tools: dict.sidebar.tools,
          hubDirectory,
        },
      };
    } catch (err) {
      console.warn(
        "[AI Founder Radar] D1 daily archive query failed:",
        err instanceof Error ? err.message : String(err)
      );
      const localFallback = await buildLocalRadarFallbackPayload(
        locale,
        requestedDate,
        true
      );
      if (localFallback) {
        return { status: "ok", payload: localFallback, degraded: true };
      }
      return { status: "error", degraded: true };
    }
  }

  const localFallback = await buildLocalRadarFallbackPayload(
    locale,
    requestedDate,
    true
  );
  if (!localFallback) {
    return { status: "not_found", degraded: false };
  }
  return { status: "ok", payload: localFallback, degraded: true };
}

export async function getRadarPayload(
  locale: Locale = DEFAULT_LOCALE,
  requestedDate?: string,
  isArchiveRoute = false,
  ctx?: RepoQueryContext
): Promise<RadarPagePayload> {
  if (isArchiveRoute && requestedDate) {
    const archiveRes = await resolveDailyArchivePayload(
      locale,
      requestedDate,
      ctx
    );
    if (archiveRes.status === "ok") {
      return archiveRes.payload;
    }
  }

  const d1 = getEffectiveD1(ctx);
  const dict = getDictionary(locale);

  if (d1 && isD1Ready(ctx)) {
    try {
      const datesRes = await d1.query<D1DailyOverviewRow>(
        `SELECT date_key, scanned_count, selected_count, estimated_read_minutes,
                summary_note, summary_translations_json, updated_at
         FROM daily_stats
         ORDER BY date_key DESC
         LIMIT ?1`,
        [ARCHIVE_DATES_LIMIT]
      );
      const overviews = datesRes.results.map(mapD1OverviewRow);
      if (overviews.length > 0) {
        const availableDates = overviews.map((o) => o.dateKey);
        const activeOverview =
          (requestedDate
            ? overviews.find((o) => o.dateKey === requestedDate)
            : undefined) ?? overviews[0]!;
        const activeDate = activeOverview.dateKey;
        const selectCols = buildNarrowSignalSelectSql(locale);

        const [dayItemsRes, recentRevRes, allRevRes, hubsRes] = await d1.batch<
          Record<string, unknown>
        >([
          {
            sql: `SELECT ${selectCols}
                  FROM signal_items
                  WHERE date_key = ?1
                  ORDER BY score DESC
                  LIMIT ?2`,
            params: [activeDate, WORKER_DAILY_SCAN_ITEMS_LIMIT],
          },
          {
            sql: `SELECT ${selectCols}
                  FROM signal_items
                  WHERE (category = 'revenue' OR metric_type = 'revenue')
                    AND date_key >= date(?1, '-7 days')
                    AND date_key != ?1
                  ORDER BY date_key DESC, score DESC
                  LIMIT 60`,
            params: [activeDate],
          },
          {
            sql: `SELECT ${selectCols}
                  FROM signal_items
                  WHERE (category = 'revenue' OR metric_type = 'revenue')
                    AND date_key != ?1
                  ORDER BY score DESC, date_key DESC
                  LIMIT 5`,
            params: [activeDate],
          },
          {
            sql: `SELECT hub_key, kind, slug, signal_count, revenue_count, last_modified_date
                  FROM hub_stats
                  LIMIT 64`,
          },
        ]);

        const balancedRows = selectBalancedDailyRows(
          (dayItemsRes?.results ?? []) as unknown as NarrowD1SignalRow[],
          WORKER_DAILY_DISPLAY_ITEMS_LIMIT
        );
        const mappedItems = balancedRows.map((r) =>
          resolveLocalizedSignal(mapNarrowD1RowToRawRecord(r, locale), locale)
        );

        let weeklyRevenueLeaders: SignalItem[] | undefined;
        if (!isArchiveRoute) {
          const recentRevRows = (
            (recentRevRes?.results ?? []) as unknown as NarrowD1SignalRow[]
          )
            .slice()
            .sort(
              (a, b) =>
                Number(b.score) - Number(a.score) ||
                String(b.date_key).localeCompare(String(a.date_key))
            );
          const allRevRows = (allRevRes?.results ??
            []) as unknown as NarrowD1SignalRow[];
          const seenRevIds = new Set<string>();
          const crossMapped: SignalItem[] = [];
          for (const row of [...recentRevRows, ...allRevRows]) {
            if (crossMapped.length >= 5) break;
            if (seenRevIds.has(row.id)) continue;
            seenRevIds.add(row.id);
            crossMapped.push(
              resolveLocalizedSignal(
                mapNarrowD1RowToRawRecord(row, locale),
                locale
              )
            );
          }
          if (crossMapped.length < 5) {
            const seen = new Set(crossMapped.map((it) => it.id));
            const sameDayFill = mappedItems
              .filter(
                (it) =>
                  !seen.has(it.id) &&
                  (it.category === "revenue" || it.metricType === "revenue")
              )
              .slice(0, 5 - crossMapped.length);
            weeklyRevenueLeaders = [...crossMapped, ...sameDayFill];
          } else {
            weeklyRevenueLeaders = crossMapped.slice(0, 5);
          }
        }

        const hubDirectory =
          parseD1HubStatsRows(
            (hubsRes?.results ?? []) as unknown as D1HubStatRow[]
          ) ?? { topics: [], sources: [] };

        return {
          locale,
          storageMode: "d1",
          isArchiveRoute,
          availableDates,
          activeDate,
          overview: {
            dateKey: activeDate,
            scannedCount: activeOverview.scannedCount,
            selectedCount: activeOverview.selectedCount,
            estimatedReadMinutes: activeOverview.estimatedReadMinutes,
            summaryNote: resolveLocalizedSummary(
              activeOverview.summaryNote,
              activeOverview.summaryTranslations,
              locale,
              activeOverview.selectedCount
            ),
            ...(activeOverview.updatedAt
              ? { updatedAt: activeOverview.updatedAt }
              : {}),
          },
          items: mappedItems,
          ...(weeklyRevenueLeaders ? { weeklyRevenueLeaders } : {}),
          tools: dict.sidebar.tools,
          hubDirectory,
        };
      }
    } catch (err) {
      console.warn(
        "[AI Founder Radar] D1 radar payload query failed, falling back to local dataset:",
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  return (
    (await buildLocalRadarFallbackPayload(
      locale,
      requestedDate,
      isArchiveRoute
    )) ?? (await buildLocalRadarFallbackPayload(locale, undefined, false))!
  );
}

export function buildHubPayloadFromMatchedRecords(params: {
  locale: Locale;
  storageMode: RadarStorageMode;
  availableDates: string[];
  hubDirectory: HubDirectory;
  kind: "topic" | "source";
  slug: string;
  label: string;
  seoTitle: string;
  h1: string;
  description: string;
  matchedRecords: RawSignalRecord[];
  totalCorpusCount?: number;
  overviewUpdatedAt?: string;
}): RadarPagePayload {
  const {
    locale,
    storageMode,
    availableDates,
    hubDirectory,
    kind,
    slug,
    label,
    seoTitle,
    h1,
    description,
    matchedRecords,
  } = params;

  const dict = getDictionary(locale);
  const capped = matchedRecords.slice(0, HUB_DISPLAY_ITEMS_LIMIT);
  const items = capped.map((rec) => resolveLocalizedSignal(rec, locale));

  const revenueCount = items.filter(
    (it) => it.category === "revenue" || it.metricType === "revenue"
  ).length;
  const painPointCount = items.filter(
    (it) => it.category === "pain_point" || it.metricType === "pain"
  ).length;
  const avgScore =
    items.length > 0
      ? Number(
          (
            items.reduce((acc, it) => acc + it.score, 0) / items.length
          ).toFixed(1)
        )
      : 0;
  const latestDateKey =
    items[0]?.dateKey ?? availableDates[0] ?? "2026-11-23";
  const totalSignals = params.totalCorpusCount ?? items.length;

  return {
    locale,
    storageMode,
    availableDates,
    activeDate: latestDateKey,
    overview: {
      dateKey: latestDateKey,
      scannedCount: totalSignals,
      selectedCount: items.length,
      estimatedReadMinutes: Math.max(2, Math.ceil(items.length / 3.5)),
      summaryNote: description,
      ...(params.overviewUpdatedAt
        ? { updatedAt: params.overviewUpdatedAt }
        : {}),
    },
    items,
    tools: dict.sidebar.tools,
    hub: {
      kind,
      slug,
      label,
      seoTitle,
      h1,
      description,
      totalSignals: items.length,
      revenueCount,
      painPointCount,
      avgScore,
      latestDateKey,
    },
    hubDirectory,
  };
}

export async function fetchNarrowRawSignalsByIds(
  ids: readonly string[],
  locale: Locale,
  ctx?: RepoQueryContext
): Promise<Record<string, RawSignalRecord>> {
  const uniqueIds = Array.from(
    new Set(ids.map((id) => id.trim()).filter(Boolean))
  );
  const out: Record<string, RawSignalRecord> = {};
  if (uniqueIds.length === 0) return out;

  const d1 = getEffectiveD1(ctx);
  if (d1 && isD1Ready(ctx)) {
    const selectCols = buildNarrowSignalSelectSql(locale);
    const chunkSize = 85;
    for (let i = 0; i < uniqueIds.length; i += chunkSize) {
      const slice = uniqueIds.slice(i, i + chunkSize);
      const placeholders = slice.map((_, idx) => `?${idx + 1}`).join(", ");
      const res = await d1.query<NarrowD1SignalRow>(
        `SELECT ${selectCols}
         FROM signal_items
         WHERE id IN (${placeholders})`,
        slice
      );
      for (const row of res.results) {
        const rec = mapNarrowD1RowToRawRecord(row, locale, {
          computeFallbackTopics: true,
        });
        out[rec.id] = rec;
      }
    }
    return out;
  }

  const { getLocalRawRecords: loadRecords } = await loadLocalFallbackModule();
  const wanted = new Set(uniqueIds);
  for (const rec of loadRecords()) {
    if (wanted.has(rec.id)) {
      out[rec.id] = rec;
    }
  }
  return out;
}

export async function getTopicHubPayload(
  locale: Locale,
  slug: TopicSlug,
  ctx?: RepoQueryContext
): Promise<RadarPagePayload> {
  const copy = getTopicCopy(slug, locale);
  const d1 = getEffectiveD1(ctx);

  if (d1 && isD1Ready(ctx)) {
    try {
      const selectCols = buildNarrowSignalSelectSql(locale, "s");
      const cachedMeta =
        ctx?.corpusSnapshot !== undefined
          ? ctx.corpusSnapshot
          : readCachedCorpusSnapshotSync(ctx);

      let loadedMeta = cachedMeta;
      let matchedRows: NarrowD1SignalRow[];

      if (loadedMeta) {
        const rowsRes = await d1.query<NarrowD1SignalRow>(
          `SELECT ${selectCols}
           FROM signal_topics st
           JOIN signal_items s ON s.id = st.signal_id
           WHERE st.topic_slug = ?1
           ORDER BY st.date_key DESC, st.score DESC
           LIMIT ?2`,
          [slug, HUB_DISPLAY_ITEMS_LIMIT]
        );
        matchedRows = rowsRes.results;
      } else {
        const [metaRes, rowsRes] = await d1.batch<Record<string, unknown>>([
          {
            sql: `SELECT payload_json
                  FROM corpus_meta
                  WHERE meta_key = ?1
                  LIMIT 1`,
            params: [CORPUS_RUNTIME_SNAPSHOT_KEY],
          },
          {
            sql: `SELECT ${selectCols}
                  FROM signal_topics st
                  JOIN signal_items s ON s.id = st.signal_id
                  WHERE st.topic_slug = ?1
                  ORDER BY st.date_key DESC, st.score DESC
                  LIMIT ?2`,
            params: [slug, HUB_DISPLAY_ITEMS_LIMIT],
          },
        ]);
        loadedMeta = parseCorpusRuntimeSnapshot(
          (metaRes?.results?.[0] as { payload_json?: string } | undefined)
            ?.payload_json
        );
        if (loadedMeta) {
          writeCachedCorpusSnapshotSync(loadedMeta, ctx);
        }
        matchedRows = (rowsRes?.results ?? []) as unknown as NarrowD1SignalRow[];
      }

      let availableDates = loadedMeta?.availableDates ?? [];
      let latestUpdatedAt: string | null | undefined = loadedMeta?.updatedAt;
      let hubDirectory: HubDirectory = loadedMeta?.hubDirectory ?? {
        topics: [],
        sources: [],
      };

      if (!loadedMeta) {
        const [datesRes, hubsRes] = await d1.batch<Record<string, unknown>>([
          {
            sql: `SELECT date_key, updated_at FROM daily_stats ORDER BY date_key DESC LIMIT ?1`,
            params: [ARCHIVE_DATES_LIMIT],
          },
          {
            sql: `SELECT hub_key, kind, slug, signal_count, revenue_count, last_modified_date
                  FROM hub_stats
                  LIMIT 64`,
          },
        ]);
        availableDates = (datesRes?.results ?? []).map((r) =>
          String((r as { date_key: string }).date_key)
        );
        latestUpdatedAt = (
          datesRes?.results?.[0] as { updated_at?: string | null } | undefined
        )?.updated_at;
        hubDirectory =
          parseD1HubStatsRows(
            (hubsRes?.results ?? []) as unknown as D1HubStatRow[]
          ) ?? { topics: [], sources: [] };
      }

      const matchedRecords = matchedRows.map((r) =>
        mapNarrowD1RowToRawRecord(r, locale)
      );
      const topicStat = hubDirectory.topics.find((t) => t.slug === slug);

      return buildHubPayloadFromMatchedRecords({
        locale,
        storageMode: "d1",
        availableDates,
        hubDirectory,
        kind: "topic",
        slug,
        label: copy.label,
        seoTitle: copy.seoTitle,
        h1: copy.h1,
        description: copy.description,
        matchedRecords,
        totalCorpusCount: topicStat?.count,
        overviewUpdatedAt:
          typeof latestUpdatedAt === "string" && latestUpdatedAt.trim()
            ? latestUpdatedAt.trim()
            : undefined,
      });
    } catch {
      // Fall through to local dataset
    }
  }

  const { getLocalDataset, getLocalRawRecords: loadRecords } =
    await loadLocalFallbackModule();
  const localDataset = getLocalDataset();
  const localRecs = loadRecords();
  const fallbackUpdatedAt =
    localDataset.overviews[0]?.updatedAt || localRecs[0]?.publishedAt;
  return buildHubPayloadFromMatchedRecords({
    locale,
    storageMode: "local-fallback",
    availableDates: localDataset.overviews.map((o) => o.dateKey),
    hubDirectory: aggregateHubDirectoryFromLocalRecords(localRecs),
    kind: "topic",
    slug,
    label: copy.label,
    seoTitle: copy.seoTitle,
    h1: copy.h1,
    description: copy.description,
    matchedRecords: localRecs.filter((r) => r.topics.includes(slug)),
    overviewUpdatedAt: fallbackUpdatedAt,
  });
}

export async function getSourceHubPayload(
  locale: Locale,
  platform: SourcePlatform,
  ctx?: RepoQueryContext
): Promise<RadarPagePayload> {
  const copy = getSourceCopy(platform, locale);
  const d1 = getEffectiveD1(ctx);

  if (d1 && isD1Ready(ctx)) {
    try {
      const selectCols = buildNarrowSignalSelectSql(locale);
      const cachedMeta =
        ctx?.corpusSnapshot !== undefined
          ? ctx.corpusSnapshot
          : readCachedCorpusSnapshotSync(ctx);

      let loadedMeta = cachedMeta;
      let matchedRows: NarrowD1SignalRow[];

      if (loadedMeta) {
        const rowsRes = await d1.query<NarrowD1SignalRow>(
          `SELECT ${selectCols}
           FROM signal_items
           WHERE source_platform = ?1
           ORDER BY date_key DESC, score DESC
           LIMIT ?2`,
          [platform, HUB_DISPLAY_ITEMS_LIMIT]
        );
        matchedRows = rowsRes.results;
      } else {
        const [metaRes, rowsRes] = await d1.batch<Record<string, unknown>>([
          {
            sql: `SELECT payload_json
                  FROM corpus_meta
                  WHERE meta_key = ?1
                  LIMIT 1`,
            params: [CORPUS_RUNTIME_SNAPSHOT_KEY],
          },
          {
            sql: `SELECT ${selectCols}
                  FROM signal_items
                  WHERE source_platform = ?1
                  ORDER BY date_key DESC, score DESC
                  LIMIT ?2`,
            params: [platform, HUB_DISPLAY_ITEMS_LIMIT],
          },
        ]);
        loadedMeta = parseCorpusRuntimeSnapshot(
          (metaRes?.results?.[0] as { payload_json?: string } | undefined)
            ?.payload_json
        );
        if (loadedMeta) {
          writeCachedCorpusSnapshotSync(loadedMeta, ctx);
        }
        matchedRows = (rowsRes?.results ?? []) as unknown as NarrowD1SignalRow[];
      }

      let availableDates = loadedMeta?.availableDates ?? [];
      let latestUpdatedAt: string | null | undefined = loadedMeta?.updatedAt;
      let hubDirectory: HubDirectory = loadedMeta?.hubDirectory ?? {
        topics: [],
        sources: [],
      };

      if (!loadedMeta) {
        const [datesRes, hubsRes] = await d1.batch<Record<string, unknown>>([
          {
            sql: `SELECT date_key, updated_at FROM daily_stats ORDER BY date_key DESC LIMIT ?1`,
            params: [ARCHIVE_DATES_LIMIT],
          },
          {
            sql: `SELECT hub_key, kind, slug, signal_count, revenue_count, last_modified_date
                  FROM hub_stats
                  LIMIT 64`,
          },
        ]);
        availableDates = (datesRes?.results ?? []).map((r) =>
          String((r as { date_key: string }).date_key)
        );
        latestUpdatedAt = (
          datesRes?.results?.[0] as { updated_at?: string | null } | undefined
        )?.updated_at;
        hubDirectory =
          parseD1HubStatsRows(
            (hubsRes?.results ?? []) as unknown as D1HubStatRow[]
          ) ?? { topics: [], sources: [] };
      }

      const matchedRecords = matchedRows.map((r) =>
        mapNarrowD1RowToRawRecord(r, locale)
      );
      const sourceStat = hubDirectory.sources.find(
        (s) => s.platform === platform
      );

      return buildHubPayloadFromMatchedRecords({
        locale,
        storageMode: "d1",
        availableDates,
        hubDirectory,
        kind: "source",
        slug: platform,
        label: copy.label,
        seoTitle: copy.seoTitle,
        h1: copy.h1,
        description: copy.description,
        matchedRecords,
        totalCorpusCount: sourceStat?.count,
        overviewUpdatedAt:
          typeof latestUpdatedAt === "string" && latestUpdatedAt.trim()
            ? latestUpdatedAt.trim()
            : undefined,
      });
    } catch {
      // Fall through to local dataset
    }
  }

  const { getLocalDataset, getLocalRawRecords: loadRecords } =
    await loadLocalFallbackModule();
  const localDataset = getLocalDataset();
  const localRecs = loadRecords();
  const fallbackUpdatedAt =
    localDataset.overviews[0]?.updatedAt || localRecs[0]?.publishedAt;
  return buildHubPayloadFromMatchedRecords({
    locale,
    storageMode: "local-fallback",
    availableDates: localDataset.overviews.map((o) => o.dateKey),
    hubDirectory: aggregateHubDirectoryFromLocalRecords(localRecs),
    kind: "source",
    slug: platform,
    label: copy.label,
    seoTitle: copy.seoTitle,
    h1: copy.h1,
    description: copy.description,
    matchedRecords: localRecs.filter((r) => r.sourcePlatform === platform),
    overviewUpdatedAt: fallbackUpdatedAt,
  });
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

export const SEARCH_QUERY_MAX_LENGTH = 64;
export const SEARCH_DEFAULT_LIMIT = 24;
export const SEARCH_MAX_LIMIT = 30;
export const SEARCH_RATE_WINDOW_MS = 60_000;
export const SEARCH_MAX_REQUESTS_PER_WINDOW = 30;

const searchIpLimiter = createBoundedIpRateLimiter({
  windowMs: SEARCH_RATE_WINDOW_MS,
  maxRequests: SEARCH_MAX_REQUESTS_PER_WINDOW,
  maxEntries: 2000,
});

export function resetSearchRateLimitForTests(): void {
  searchIpLimiter.reset();
}

export function checkSearchMemoryRateLimit(bucketKey: string): boolean {
  return searchIpLimiter.check(bucketKey);
}

function matchesRawRecordSearch(
  rec: RawSignalRecord,
  qLower: string,
  locale: Locale,
  category?: SignalCategory,
  platform?: SourcePlatform
): boolean {
  if (category && rec.category !== category) return false;
  if (platform && rec.sourcePlatform !== platform) return false;

  const chunks: string[] = [
    rec.titleZh,
    rec.titleOrig,
    rec.whatItIs,
    rec.businessSignal,
    rec.indieTakeaway,
    rec.metricsBadge,
    rec.sourceSublabel,
    ...(rec.tags ?? []),
  ];

  const translations = rec.translations ?? {};
  for (const locKey of ["en", "zh-TW", "ja"] as const) {
    const block = translations[locKey];
    if (!block) continue;
    chunks.push(
      block.title,
      block.whatItIs,
      block.businessSignal,
      block.indieTakeaway,
      block.metricsBadge ?? "",
      ...(block.tags ?? [])
    );
  }

  if (locale === "zh-TW" && !translations["zh-TW"]) {
    chunks.push(
      toTraditionalTwLight(
        `${rec.titleZh} ${rec.whatItIs} ${rec.businessSignal} ${rec.indieTakeaway} ${(rec.tags ?? []).join(" ")}`
      )
    );
  }

  return chunks.join(" ").toLowerCase().includes(qLower);
}

function sortRawRecordsForSearch(records: RawSignalRecord[]): RawSignalRecord[] {
  return [...records].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.dateKey.localeCompare(a.dateKey);
  });
}

export interface SearchSignalsParams {
  query: string;
  locale: Locale;
  category?: SignalCategory;
  platform?: SourcePlatform;
  limit?: number;
}

export interface SearchSignalsResult {
  storageMode: RadarStorageMode;
  items: SignalItem[];
  degraded?: boolean;
}

export async function searchSignalsCorpus(
  params: SearchSignalsParams,
  ctx?: RepoQueryContext
): Promise<SearchSignalsResult> {
  const normalizedQuery = params.query.trim().slice(0, SEARCH_QUERY_MAX_LENGTH);
  const rawLimit =
    typeof params.limit === "number" && Number.isFinite(params.limit)
      ? Math.floor(params.limit)
      : SEARCH_DEFAULT_LIMIT;
  const limit = Math.min(SEARCH_MAX_LIMIT, Math.max(1, rawLimit));
  const category = isValidSignalCategory(params.category)
    ? params.category
    : undefined;
  const platform = isValidSourcePlatform(params.platform)
    ? params.platform
    : undefined;

  const d1Ready = isD1Ready(ctx);

  if (normalizedQuery.length < 2) {
    return {
      storageMode: d1Ready ? "d1" : "local-fallback",
      items: [],
    };
  }

  const ftsMatch = buildSafeFts5MatchQuery(normalizedQuery);
  if (!ftsMatch) {
    // 0 valid tokens (e.g. "$$", "... "): short-circuit with 0 DB queries!
    return {
      storageMode: d1Ready ? "d1" : "local-fallback",
      items: [],
    };
  }

  const d1 = getEffectiveD1(ctx);
  if (d1 && d1Ready) {
    try {
      const selectCols = buildNarrowSignalSelectSql(params.locale, "so");
      const strictCandidateCap = category || platform ? 160 : 96;
      const relaxedCandidateCap = 80;
      const executeFtsSearch = async (
        matchExpr: string,
        sortByRelevanceFirst: boolean,
        candidateCap: number
      ) => {
        const paramsList: D1ScalarParam[] = [matchExpr, candidateCap];
        const innerWhereParts: string[] = [];
        if (category) {
          paramsList.push(category);
          innerWhereParts.push(`s.category = ?${paramsList.length}`);
        }
        if (platform) {
          paramsList.push(platform);
          innerWhereParts.push(`s.source_platform = ?${paramsList.length}`);
        }
        paramsList.push(limit);
        const limitPlaceholder = `?${paramsList.length}`;
        const innerWhereClause =
          innerWhereParts.length > 0
            ? `WHERE ${innerWhereParts.join(" AND ")}`
            : "";
        const innerOrderByClause = sortByRelevanceFirst
          ? "ORDER BY f.rank_bm25 ASC, s.score DESC, s.date_key DESC"
          : "ORDER BY s.score DESC, s.date_key DESC";

        // Two-stage projection: filter & sort on narrow `rowid` first (`w` has `LIMIT`, so SQLite
        // never flattens `w`, and `CROSS JOIN` preserves `w`'s exact order with zero outer temp B-tree),
        // then run wide text + `json_extract(so.translations_json, ...)` ONLY on the final <= 30 rows.
        return d1.query<NarrowD1SignalRow>(
          `SELECT ${selectCols}
           FROM (
             SELECT s.rowid AS rid, f.rank_bm25 AS rank_bm25
             FROM (
               SELECT rowid, bm25(signal_fts) AS rank_bm25
               FROM signal_fts
               WHERE signal_fts MATCH ?1
               ORDER BY bm25(signal_fts)
               LIMIT ?2
             ) f
             CROSS JOIN signal_items s ON s.rowid = f.rowid
             ${innerWhereClause}
             ${innerOrderByClause}
             LIMIT ${limitPlaceholder}
           ) w
           CROSS JOIN signal_items so ON so.rowid = w.rid`,
          paramsList
        );
      };

      let sqlRes = await executeFtsSearch(
        ftsMatch,
        false,
        strictCandidateCap
      );
      if (sqlRes.results.length === 0) {
        const relaxedMatch = buildRelaxedFts5MatchQuery(normalizedQuery);
        if (relaxedMatch && relaxedMatch !== ftsMatch) {
          sqlRes = await executeFtsSearch(
            relaxedMatch,
            true,
            relaxedCandidateCap
          );
        }
      }

      const items = sqlRes.results.map((row) =>
        resolveLocalizedSignal(
          mapNarrowD1RowToRawRecord(row, params.locale),
          params.locale
        )
      );

      return {
        storageMode: "d1",
        items,
        degraded: false,
      };
    } catch (err) {
      console.warn(
        "[AI Founder Radar] D1 FTS5 search failed, falling back to local dataset:",
        err instanceof Error ? err.message : String(err)
      );
      const { getLocalRawRecords: loadRecords } =
        await loadLocalFallbackModule();
      const qLower = normalizedQuery.toLowerCase();
      const matchedLocal = sortRawRecordsForSearch(
        loadRecords().filter((rec) =>
          matchesRawRecordSearch(
            rec,
            qLower,
            params.locale,
            category,
            platform
          )
        )
      ).slice(0, limit);
      return {
        storageMode: "local-fallback",
        items: matchedLocal.map((rec) =>
          resolveLocalizedSignal(rec, params.locale)
        ),
        degraded: true,
      };
    }
  }

  const { getLocalRawRecords: loadRecords } = await loadLocalFallbackModule();
  const qLower = normalizedQuery.toLowerCase();
  const matchedLocal = sortRawRecordsForSearch(
    loadRecords().filter((rec) =>
      matchesRawRecordSearch(rec, qLower, params.locale, category, platform)
    )
  ).slice(0, limit);

  return {
    storageMode: "local-fallback",
    items: matchedLocal.map((rec) =>
      resolveLocalizedSignal(rec, params.locale)
    ),
  };
}

const VALID_SIGNAL_ID_RE = /^sig-[a-zA-Z0-9_-]{2,80}$/;

export function isValidSignalId(
  value: string | undefined | null
): value is string {
  if (!value) return false;
  return VALID_SIGNAL_ID_RE.test(value.trim());
}

export interface IndexableSignalEntry {
  id: string;
  slug: string;
  dateKey: string;
  score: number;
  /** Optional UTC ISO-8601 timestamp from `signal_dossiers.updated_at` when a deep dossier was distilled/updated. */
  updatedAt?: string;
}

export interface StoredSignalDossierPayload {
  content?: Partial<LocalizedSignalDossier> | null;
  metrics?: Partial<SignalDossierMetrics> | null;
  needsLightTwConvert?: boolean;
  updatedAt?: string;
}

export interface SignalDetailPayload {
  locale: Locale;
  storageMode: RadarStorageMode;
  item: SignalItem;
  benchmark: SignalBenchmarkStats;
  relatedItems: SignalItem[];
  relatedScope?: "topic" | "category";
  primaryTopicSlug?: TopicSlug | null;
  storedDossier?: StoredSignalDossierPayload | null;
  tools?: IndieToolItem[];
  hubDirectory: HubDirectory;
  latestDateKey: string;
}

export interface SitemapSignalShardSummary {
  totalCount: number;
  shardDates: string[];
}

async function getLocalIndexableSignalEntries(
  limit: number
): Promise<IndexableSignalEntry[]> {
  const capped = Math.max(1, Math.min(SITEMAP_SIGNALS_LIMIT, Math.floor(limit)));
  const { getLocalDataset, getLocalRawRecords: loadRecords } =
    await loadLocalFallbackModule();
  const localDossiers = getLocalDataset().dossiers ?? {};
  return loadRecords()
    .filter(
      (rec) =>
        isValidSignalId(rec.id) &&
        (rec.score >= INDEXABLE_SIGNAL_MIN_SCORE ||
          Boolean(localDossiers[rec.id]))
    )
    .slice(0, capped)
    .map((rec) => ({
      id: rec.id,
      slug: resolvePersistedSlug(rec.seoSlug, {
        id: rec.id,
        enTitle: rec.translations?.en?.title,
        titleOrig: rec.titleOrig,
        metricsBadge: rec.translations?.en?.metricsBadge ?? rec.metricsBadge,
      }),
      dateKey: rec.dateKey,
      score: rec.score,
    }));
}

async function querySubThresholdDossierEntriesFromD1(
  d1: D1Executor
): Promise<IndexableSignalEntry[]> {
  try {
    const res = await d1.query<{
      id: string;
      seo_slug: string;
      date_key: string;
      score: number;
    }>(
      `SELECT s.id, s.seo_slug, s.date_key, s.score
       FROM signal_dossiers d
       CROSS JOIN signal_items s ON s.id = d.signal_id
       WHERE s.score < 8.0 AND s.seo_slug != ''`
    );
    return res.results
      .filter((r) => isValidSignalId(r.id) && Boolean(r.seo_slug))
      .map((r) => ({
        id: String(r.id),
        slug: String(r.seo_slug),
        dateKey: String(r.date_key),
        score: Number(r.score),
      }));
  } catch {
    // Gracefully tolerate unmigrated DBs without `signal_dossiers`
    return [];
  }
}

/**
 * O(1) sitemap shard summary from pre-aggregated single-row `corpus_meta` (`runtime_snapshot`),
 * falling back to a single zero-temp-B-tree covering-index scan if a custom `shardSize` is requested
 * or `corpus_meta` has not been populated yet.
 */
export async function getIndexableSignalShardSummaryWithStatus(
  shardSize = 1000,
  ctx?: RepoQueryContext
): Promise<{ summary: SitemapSignalShardSummary | null; degraded: boolean }> {
  const safeShardSize = Math.max(1, Math.floor(shardSize));
  const d1 = getEffectiveD1(ctx);
  if (!d1 || !isD1Ready(ctx)) {
    return { summary: null, degraded: false };
  }

  try {
    const summary = await runWithMemoryCache(
      `afr-sitemap-shard-summary-d1:${safeShardSize}`,
      async () => {
        const snapshot = await getCorpusRuntimeSnapshot(ctx);
        if (
          snapshot &&
          snapshot.sitemapShardSummary.shardSize === safeShardSize &&
          (snapshot.sitemapShardSummary.totalCount > 0 ||
            snapshot.corpusSize === 0)
        ) {
          return {
            totalCount: snapshot.sitemapShardSummary.totalCount,
            shardDates: [...snapshot.sitemapShardSummary.shardDates],
          };
        }

        const [res, sub8Dossiers] = await Promise.all([
          d1.query<{ date_key: string; score: number }>(
            `SELECT date_key, score
             FROM signal_items
             WHERE score >= 8.0 AND seo_slug != ''
             ORDER BY date_key DESC, score DESC
             LIMIT ?1`,
            [SITEMAP_SIGNALS_LIMIT]
          ),
          querySubThresholdDossierEntriesFromD1(d1),
        ]);

        const mergedDates =
          sub8Dossiers.length === 0
            ? res.results.map((r) => String(r.date_key ?? ""))
            : [
                ...res.results.map((r) => ({
                  dateKey: String(r.date_key ?? ""),
                  score: Number(r.score ?? 8.0),
                })),
                ...sub8Dossiers.map((e) => ({
                  dateKey: e.dateKey,
                  score: e.score,
                })),
              ]
                .sort(
                  (a, b) =>
                    b.dateKey.localeCompare(a.dateKey) || b.score - a.score
                )
                .slice(0, SITEMAP_SIGNALS_LIMIT)
                .map((r) => r.dateKey);

        const built = buildSitemapShardSummaryFromDates(
          mergedDates,
          safeShardSize
        );
        return {
          totalCount: built.totalCount,
          shardDates: built.shardDates,
        };
      },
      ctx
    );
    return { summary, degraded: false };
  } catch {
    return { summary: null, degraded: true };
  }
}

export async function getIndexableSignalShardSummary(
  shardSize = 1000,
  ctx?: RepoQueryContext
): Promise<SitemapSignalShardSummary | null> {
  return (await getIndexableSignalShardSummaryWithStatus(shardSize, ctx))
    .summary;
}

export async function getIndexableSignalEntriesSliceWithStatus(
  offset: number,
  limit: number,
  ctx?: RepoQueryContext
): Promise<{ entries: IndexableSignalEntry[]; degraded: boolean }> {
  const safeOffset = Math.max(0, Math.floor(offset));
  if (safeOffset >= SITEMAP_SIGNALS_LIMIT) {
    return { entries: [], degraded: false };
  }
  const safeLimit = Math.max(
    1,
    Math.min(SITEMAP_SIGNALS_LIMIT - safeOffset, Math.floor(limit))
  );

  const d1 = getEffectiveD1(ctx);
  const d1Configured = Boolean(d1 && isD1Ready(ctx));
  if (d1 && d1Configured) {
    try {
      const entries = await runWithMemoryCache(
        `afr-sitemap-slice-d1:${safeOffset}:${safeLimit}`,
        async () => {
          const runtimeSnap = await getCorpusRuntimeSnapshot(ctx);
          let sub8Dossiers: IndexableSignalEntry[];
          if (runtimeSnap && Array.isArray(runtimeSnap.subThresholdDossierIds)) {
            if (runtimeSnap.subThresholdDossierIds.length === 0) {
              sub8Dossiers = [];
            } else {
              sub8Dossiers = [];
              const ids = runtimeSnap.subThresholdDossierIds;
              const chunkSize = 80;
              for (let i = 0; i < ids.length; i += chunkSize) {
                const slice = ids.slice(i, i + chunkSize);
                const ph = slice.map((_, idx) => `?${idx + 1}`).join(", ");
                const subRes = await d1.query<{
                  id: string;
                  seo_slug: string;
                  date_key: string;
                  score: number;
                }>(
                  `SELECT id, seo_slug, date_key, score
                   FROM signal_items
                   WHERE id IN (${ph}) AND score < 8.0 AND seo_slug != ''`,
                  slice
                );
                for (const r of subRes.results) {
                  if (isValidSignalId(r.id)) {
                    sub8Dossiers.push({
                      id: String(r.id),
                      slug: String(r.seo_slug),
                      dateKey: String(r.date_key),
                      score: Number(r.score),
                    });
                  }
                }
              }
            }
          } else {
            sub8Dossiers = await querySubThresholdDossierEntriesFromD1(d1);
          }
          if (sub8Dossiers.length === 0) {
            const res = await d1.query<{
              id: string;
              seo_slug: string;
              date_key: string;
              score: number;
            }>(
              `SELECT id, seo_slug, date_key, score
               FROM signal_items
               WHERE score >= 8.0 AND seo_slug != ''
               ORDER BY date_key DESC, score DESC
               LIMIT ?1 OFFSET ?2`,
              [safeLimit, safeOffset]
            );

            return res.results
              .filter((r) => isValidSignalId(r.id))
              .map((r) => ({
                id: String(r.id),
                slug: String(r.seo_slug),
                dateKey: String(r.date_key),
                score: Number(r.score),
              }));
          }

          const fetchCap = Math.min(
            SITEMAP_SIGNALS_LIMIT,
            safeOffset + safeLimit
          );
          const res = await d1.query<{
            id: string;
            seo_slug: string;
            date_key: string;
            score: number;
          }>(
            `SELECT id, seo_slug, date_key, score
             FROM signal_items
             WHERE score >= 8.0 AND seo_slug != ''
             ORDER BY date_key DESC, score DESC
             LIMIT ?1`,
            [fetchCap]
          );

          const seen = new Set<string>();
          const combined: IndexableSignalEntry[] = [];
          for (const r of res.results) {
            const id = String(r.id);
            if (!isValidSignalId(id) || seen.has(id)) continue;
            seen.add(id);
            combined.push({
              id,
              slug: String(r.seo_slug),
              dateKey: String(r.date_key),
              score: Number(r.score),
            });
          }
          for (const entry of sub8Dossiers) {
            if (seen.has(entry.id)) continue;
            seen.add(entry.id);
            combined.push(entry);
          }
          combined.sort(
            (a, b) =>
              b.dateKey.localeCompare(a.dateKey) ||
              b.score - a.score ||
              a.id.localeCompare(b.id)
          );
          return combined.slice(safeOffset, safeOffset + safeLimit);
        },
        ctx
      );
      return { entries, degraded: false };
    } catch {
      // Fall through directly to local dataset (never recurse into D1)
      return {
        entries: (
          await getLocalIndexableSignalEntries(SITEMAP_SIGNALS_LIMIT)
        ).slice(safeOffset, safeOffset + safeLimit),
        degraded: true,
      };
    }
  }

  return {
    entries: (
      await getLocalIndexableSignalEntries(SITEMAP_SIGNALS_LIMIT)
    ).slice(safeOffset, safeOffset + safeLimit),
    degraded: false,
  };
}

export async function getIndexableSignalEntriesSlice(
  offset: number,
  limit: number,
  ctx?: RepoQueryContext
): Promise<IndexableSignalEntry[]> {
  return (await getIndexableSignalEntriesSliceWithStatus(offset, limit, ctx))
    .entries;
}

export async function getIndexableSignalEntries(
  limit = SITEMAP_SIGNALS_LIMIT,
  ctx?: RepoQueryContext
): Promise<IndexableSignalEntry[]> {
  const capped = Math.max(1, Math.min(SITEMAP_SIGNALS_LIMIT, Math.floor(limit)));
  const d1 = getEffectiveD1(ctx);
  if (d1 && isD1Ready(ctx)) {
    const sliceRes = await getIndexableSignalEntriesSliceWithStatus(
      0,
      capped,
      ctx
    );
    if (!sliceRes.degraded && sliceRes.entries.length > 0) {
      return sliceRes.entries;
    }
  }

  return getLocalIndexableSignalEntries(capped);
}

async function findLocalRawSignalById(
  targetId: string
): Promise<RawSignalRecord | null> {
  const { getLocalDataset } = await loadLocalFallbackModule();
  const item = getLocalDataset().items.find((it) => it.id === targetId);
  if (!item) return null;
  return {
    ...item,
    topics: matchCanonicalTopics(item),
    publishedAt: item.publishedAt,
  };
}

export interface ResolvedSignalSlug {
  id: string;
  canonicalSlug: string;
}

export type SignalSlugLookupResult =
  | { status: "found"; hit: ResolvedSignalSlug; degraded: boolean }
  | { status: "not_found"; degraded: false }
  | { status: "error"; degraded: true };

export async function resolveSignalSlugWithStatus(
  rawIdOrSlug: string,
  ctx?: RepoQueryContext
): Promise<SignalSlugLookupResult> {
  const targetId = extractCanonicalSignalId(rawIdOrSlug);
  if (!targetId) {
    return { status: "not_found", degraded: false };
  }

  const cachedSlug = peekCachedCanonicalSignalSlug(targetId, ctx);
  if (cachedSlug) {
    return {
      status: "found",
      degraded: false,
      hit: {
        id: targetId,
        canonicalSlug: cachedSlug,
      },
    };
  }

  const d1 = getEffectiveD1(ctx);
  if (d1 && isD1Ready(ctx)) {
    try {
      const row = await d1.first<{
        id: string;
        seo_slug: string;
        title_orig: string;
        metrics_badge: string;
        en_title: string | null;
        en_badge: string | null;
      }>(
        `SELECT
           id,
           seo_slug,
           title_orig,
           metrics_badge,
           json_extract(translations_json, '$.en.title') AS en_title,
           json_extract(translations_json, '$.en.metricsBadge') AS en_badge
         FROM signal_items
         WHERE id = ?1
         LIMIT 1`,
        [targetId]
      );

      if (!row) {
        return { status: "not_found", degraded: false };
      }

      const resolvedCanonicalSlug = resolvePersistedSlug(row.seo_slug, {
        id: String(row.id),
        enTitle: row.en_title,
        titleOrig: row.title_orig,
        metricsBadge: row.en_badge || row.metrics_badge,
      });
      rememberCanonicalSignalSlug(String(row.id), resolvedCanonicalSlug, ctx);

      return {
        status: "found",
        degraded: false,
        hit: {
          id: String(row.id),
          canonicalSlug: resolvedCanonicalSlug,
        },
      };
    } catch {
      const localMatch = await findLocalRawSignalById(targetId);
      if (localMatch) {
        return {
          status: "found",
          degraded: true,
          hit: {
            id: localMatch.id,
            canonicalSlug: resolvePersistedSlug(localMatch.seoSlug, {
              id: localMatch.id,
              enTitle: localMatch.translations?.en?.title,
              titleOrig: localMatch.titleOrig,
              metricsBadge:
                localMatch.translations?.en?.metricsBadge ??
                localMatch.metricsBadge,
            }),
          },
        };
      }
      return { status: "error", degraded: true };
    }
  }

  const localMatch = await findLocalRawSignalById(targetId);
  if (!localMatch) {
    return { status: "not_found", degraded: false };
  }
  return {
    status: "found",
    degraded: true,
    hit: {
      id: localMatch.id,
      canonicalSlug: resolvePersistedSlug(localMatch.seoSlug, {
        id: localMatch.id,
        enTitle: localMatch.translations?.en?.title,
        titleOrig: localMatch.titleOrig,
        metricsBadge:
          localMatch.translations?.en?.metricsBadge ?? localMatch.metricsBadge,
      }),
    },
  };
}

export async function resolveSignalCanonicalSlugById(
  rawIdOrSlug: string,
  ctx?: RepoQueryContext
): Promise<ResolvedSignalSlug | null> {
  const res = await resolveSignalSlugWithStatus(rawIdOrSlug, ctx);
  return res.status === "found" ? res.hit : null;
}

function selectRelatedFromLocalRecords(
  targetRecord: RawSignalRecord,
  records: readonly RawSignalRecord[]
): RawSignalRecord[] {
  const targetTopics = new Set(targetRecord.topics);
  return records
    .filter((rec) => rec.id !== targetRecord.id)
    .map((rec) => {
      let sharedTopicCount = 0;
      for (const t of rec.topics) {
        if (targetTopics.has(t)) sharedTopicCount += 1;
      }
      const relevance =
        sharedTopicCount * 4 +
        (rec.category === targetRecord.category ? 2 : 0) +
        (rec.sourcePlatform === targetRecord.sourcePlatform ? 1 : 0);
      return { rec, relevance };
    })
    .sort((a, b) => {
      if (b.relevance !== a.relevance) return b.relevance - a.relevance;
      if (b.rec.score !== a.rec.score) return b.rec.score - a.rec.score;
      return b.rec.dateKey.localeCompare(a.rec.dateKey);
    })
    .slice(0, 6)
    .map(({ rec }) => rec);
}

async function buildLocalSignalDetailFallback(
  locale: Locale,
  targetId: string
): Promise<{ payload: SignalDetailPayload; canonicalSlug: string } | null> {
  const { getLocalDataset, getLocalRawRecords: loadRecords } =
    await loadLocalFallbackModule();
  const dataset = getLocalDataset();
  const localRecords = loadRecords();
  const targetRecord = localRecords.find((r) => r.id === targetId);
  if (!targetRecord) return null;

  const dict = getDictionary(locale);
  const relatedRecords = selectRelatedFromLocalRecords(
    targetRecord,
    localRecords
  );
  const latestDateKey = dataset.overviews[0]?.dateKey ?? targetRecord.dateKey;
  const item = resolveLocalizedSignal(targetRecord, locale);
  const canonicalSlug = item.slug || targetRecord.id;
  const primaryTopicSlug: TopicSlug | null = targetRecord.topics[0] ?? null;
  const hasTopicPeer =
    primaryTopicSlug !== null &&
    relatedRecords.some((r) => r.topics.includes(primaryTopicSlug));

  const localDossierEntry = dataset.dossiers?.[targetRecord.id];
  const storedDossier: StoredSignalDossierPayload | null = localDossierEntry
    ? {
        content: localDossierEntry[locale] ?? localDossierEntry.zh,
        metrics: localDossierEntry.metrics,
        needsLightTwConvert:
          locale === "zh-TW" && !localDossierEntry["zh-TW"],
        updatedAt: localDossierEntry.updatedAt,
      }
    : null;

  return {
    canonicalSlug,
    payload: {
      locale,
      storageMode: "local-fallback",
      item,
      benchmark: computeSignalBenchmarkStats(targetRecord, localRecords),
      relatedItems: relatedRecords.map((r) => resolveLocalizedSignal(r, locale)),
      relatedScope: hasTopicPeer ? "topic" : "category",
      primaryTopicSlug,
      ...(storedDossier ? { storedDossier } : {}),
      tools: dict.sidebar.tools,
      hubDirectory: aggregateHubDirectoryFromLocalRecords(localRecords),
      latestDateKey,
    },
  };
}

export type SignalDetailResolution =
  | {
      status: "ok";
      payload: SignalDetailPayload;
      canonicalSlug: string;
      degraded: boolean;
    }
  | {
      status: "redirect";
      canonicalSlug: string;
      payload: SignalDetailPayload;
      degraded: boolean;
    }
  | { status: "not_found"; degraded: false }
  | { status: "error"; degraded: true };

function buildSingleLocaleDossierSelectSql(locale: Locale): string {
  if (locale === "en") {
    return `SELECT dossier_en_json AS dossier_json, metrics_json, updated_at, 0 AS needs_light_tw
            FROM signal_dossiers
            WHERE signal_id = ?1
            LIMIT 1`;
  }
  if (locale === "ja") {
    return `SELECT dossier_ja_json AS dossier_json, metrics_json, updated_at, 0 AS needs_light_tw
            FROM signal_dossiers
            WHERE signal_id = ?1
            LIMIT 1`;
  }
  if (locale === "zh-TW") {
    return `SELECT COALESCE(NULLIF(dossier_zh_tw_json, '{}'), dossier_zh_json) AS dossier_json,
                   metrics_json,
                   updated_at,
                   CASE WHEN dossier_zh_tw_json = '{}' THEN 1 ELSE 0 END AS needs_light_tw
            FROM signal_dossiers
            WHERE signal_id = ?1
            LIMIT 1`;
  }
  return `SELECT dossier_zh_json AS dossier_json, metrics_json, updated_at, 0 AS needs_light_tw
          FROM signal_dossiers
          WHERE signal_id = ?1
          LIMIT 1`;
}

function parseDossierBatchRow(
  rawRow: Record<string, unknown> | undefined
): StoredSignalDossierPayload | null {
  if (!rawRow) return null;
  const content = safeParseJson<Partial<LocalizedSignalDossier> | null>(
    rawRow.dossier_json,
    null
  );
  const metrics = safeParseJson<Partial<SignalDossierMetrics> | null>(
    rawRow.metrics_json,
    null
  );
  const hasContent = Boolean(content && Object.keys(content).length > 0);
  const hasMetrics = Boolean(metrics && Object.keys(metrics).length > 0);
  if (!hasContent && !hasMetrics) return null;

  return {
    ...(hasContent ? { content } : {}),
    ...(hasMetrics ? { metrics } : {}),
    needsLightTwConvert: Number(rawRow.needs_light_tw ?? 0) !== 0,
    ...(typeof rawRow.updated_at === "string" && rawRow.updated_at.trim()
      ? { updatedAt: rawRow.updated_at.trim() }
      : {}),
  };
}

/**
 * O(1) single-RTT `env.DB.batch([...])` signal detail resolver (~10–12 rows_read, zero full-table/temp-sort scans!):
 * 1. Target signal narrow PK lookup (1 row_read);
 * 2. Up to 6 same-topic peer signals via `WITHOUT ROWID` `signal_topics` PK (~7 rows_read),
 *    falling back to same-category only when fewer than 3 topic peers exist;
 * 3. Optional single-locale `signal_dossiers` PK lookup (1 row_read, gracefully skipped if table unmigrated);
 * 4. On cold Worker isolate only: single-row `corpus_meta` (`runtime_snapshot`, 1 row_read) cached 10m
 *    in isolate memory for exact score-histogram percentile, `hubDirectory`, and `latestDateKey`.
 */
export async function resolveSignalDetailPayload(
  locale: Locale,
  rawIdOrSlug: string,
  ctx?: RepoQueryContext
): Promise<SignalDetailResolution> {
  let decoded = rawIdOrSlug;
  try {
    decoded = decodeURIComponent(rawIdOrSlug);
  } catch {
    return { status: "not_found", degraded: false };
  }

  const targetId = extractCanonicalSignalId(decoded);
  if (!targetId) {
    return { status: "not_found", degraded: false };
  }

  const d1 = getEffectiveD1(ctx);
  const dict = getDictionary(locale);

  if (d1 && isD1Ready(ctx)) {
    try {
      const selectCols = buildNarrowSignalSelectSql(locale);
      const selectColsAliased = buildNarrowSignalSelectSql(locale, "s");
      const cachedMeta = readCachedCorpusSnapshotSync(ctx);
      const shouldQueryDossier =
        !canUseRepoMemoryCache(ctx) || Date.now() >= dossierTableMissingUntil;

      const buildDetailBatch = (includeDossier: boolean) => {
        const stmts: Array<{
          sql: string;
          params?: readonly D1ScalarParam[];
        }> = [
          {
            sql: `SELECT ${selectCols} FROM signal_items WHERE id = ?1 LIMIT 1`,
            params: [targetId],
          },
          {
            sql: `SELECT ${selectColsAliased}
                  FROM signal_topics st
                  JOIN signal_items s ON s.id = st.signal_id
                  WHERE st.topic_slug = (
                    SELECT st0.topic_slug
                    FROM signal_topics st0
                    WHERE st0.signal_id = ?1
                    LIMIT 1
                  )
                    AND st.signal_id != ?1
                  ORDER BY st.date_key DESC, st.score DESC
                  LIMIT 6`,
            params: [targetId],
          },
          {
            sql: `SELECT ${selectCols}
                  FROM signal_items
                  WHERE category = (SELECT category FROM signal_items WHERE id = ?1)
                    AND id != ?1
                  ORDER BY date_key DESC, score DESC
                  LIMIT 4`,
            params: [targetId],
          },
        ];
        let dossierIdx = -1;
        let metaIdx = -1;
        if (includeDossier) {
          dossierIdx = stmts.length;
          stmts.push({
            sql: buildSingleLocaleDossierSelectSql(locale),
            params: [targetId],
          });
        }
        if (!cachedMeta) {
          metaIdx = stmts.length;
          stmts.push({
            sql: `SELECT payload_json
                  FROM corpus_meta
                  WHERE meta_key = ?1
                  LIMIT 1`,
            params: [CORPUS_RUNTIME_SNAPSHOT_KEY],
          });
        }
        return { stmts, dossierIdx, metaIdx };
      };

      let batchSpec = buildDetailBatch(shouldQueryDossier);
      let batchResults: Array<{ results?: Record<string, unknown>[] }>;

      try {
        batchResults = await d1.batch<Record<string, unknown>>(batchSpec.stmts);
      } catch (batchErr) {
        const msg =
          batchErr instanceof Error ? batchErr.message : String(batchErr);
        if (
          shouldQueryDossier &&
          /no such table:\s*signal_dossiers/i.test(msg)
        ) {
          if (canUseRepoMemoryCache(ctx)) {
            dossierTableMissingUntil = Date.now() + 60_000;
          }
          batchSpec = buildDetailBatch(false);
          batchResults = await d1.batch<Record<string, unknown>>(
            batchSpec.stmts
          );
        } else {
          throw batchErr;
        }
      }

      const targetRes = batchResults[0];
      const topicRelatedRes = batchResults[1];
      const catRelatedRes = batchResults[2];
      const dossierRes =
        batchSpec.dossierIdx >= 0
          ? batchResults[batchSpec.dossierIdx]
          : undefined;
      const metaRes =
        batchSpec.metaIdx >= 0 ? batchResults[batchSpec.metaIdx] : undefined;

      const loadedMeta = cachedMeta
        ? cachedMeta
        : parseCorpusRuntimeSnapshot(
            (metaRes?.results?.[0] as { payload_json?: string } | undefined)
              ?.payload_json
          );
      if (!cachedMeta && loadedMeta) {
        writeCachedCorpusSnapshotSync(loadedMeta, ctx);
      }

      const rawTargetRow = targetRes?.results?.[0] as unknown as
        | NarrowD1SignalRow
        | undefined;
      if (!rawTargetRow) {
        return { status: "not_found", degraded: false };
      }

      const targetRecord = mapNarrowD1RowToRawRecord(rawTargetRow, locale, {
        computeFallbackTopics: true,
      });
      const item = resolveLocalizedSignal(targetRecord, locale);
      const canonicalSlug = item.slug || targetRecord.id;
      rememberCanonicalSignalSlug(targetRecord.id, canonicalSlug, ctx);

      const relatedRecords = (
        (topicRelatedRes?.results ?? []) as unknown as NarrowD1SignalRow[]
      ).map((r) => mapNarrowD1RowToRawRecord(r, locale));
      const relatedScope: "topic" | "category" =
        relatedRecords.length >= 2 ? "topic" : "category";

      // Top up from same-category batch result (still strictly 1 RTT!) when niche has < 4 peers
      if (relatedRecords.length < 4) {
        const existingIds = new Set(relatedRecords.map((r) => r.id));
        for (const rawCatRow of (catRelatedRes?.results ??
          []) as unknown as NarrowD1SignalRow[]) {
          const mapped = mapNarrowD1RowToRawRecord(rawCatRow, locale);
          if (!existingIds.has(mapped.id)) {
            existingIds.add(mapped.id);
            relatedRecords.push(mapped);
            if (relatedRecords.length >= 6) break;
          }
        }
      }

      const relatedItems = relatedRecords.map((r) =>
        resolveLocalizedSignal(r, locale)
      );

      const storedDossier = parseDossierBatchRow(dossierRes?.results?.[0]);
      const sub8DossierSet = loadedMeta?.subThresholdDossierIds?.length
        ? new Set(loadedMeta.subThresholdDossierIds)
        : null;
      if (
        Boolean(storedDossier?.content || storedDossier?.metrics) ||
        sub8DossierSet?.has(item.id)
      ) {
        item.hasDossier = true;
      }
      if (sub8DossierSet) {
        for (const rel of relatedItems) {
          if (sub8DossierSet.has(rel.id)) {
            rel.hasDossier = true;
          }
        }
      }

      const latestDateKey = loadedMeta?.latestDateKey || targetRecord.dateKey;
      const hubDirectory: HubDirectory = loadedMeta?.hubDirectory ?? {
        topics: [],
        sources: [],
      };

      const samplePeers = [targetRecord, ...relatedRecords];
      const computedPct =
        loadedMeta && loadedMeta.corpusSize > 0
          ? computeScorePercentileFromSnapshot(targetRecord.score, loadedMeta)
          : estimateFallbackScorePercentile(
              targetRecord.score,
              samplePeers.length
            );
      const { corpusSize, higherOrEqualRank, topPercentile } = computedPct;

      const primaryTopicSlug: TopicSlug | null = targetRecord.topics[0] ?? null;
      const primaryTopicHubStat = primaryTopicSlug
        ? hubDirectory.topics.find((t) => t.slug === primaryTopicSlug)
        : undefined;
      const sourceHubStat = hubDirectory.sources.find(
        (s) => s.platform === targetRecord.sourcePlatform
      );

      const peerAvgScore =
        primaryTopicHubStat?.avgScore ??
        sourceHubStat?.avgScore ??
        loadedMeta?.corpusAvgScore ??
        Math.round(
          (samplePeers.reduce((acc, r) => acc + r.score, 0) /
            samplePeers.length) *
            10
        ) / 10;

      const benchmark: SignalBenchmarkStats = {
        corpusSize,
        peerCount:
          primaryTopicHubStat?.count ??
          sourceHubStat?.count ??
          samplePeers.length,
        peerRevenueCount:
          primaryTopicHubStat?.revenueCount ??
          sourceHubStat?.revenueCount ??
          samplePeers.filter(
            (r) => r.category === "revenue" || r.metricType === "revenue"
          ).length,
        peerAvgScore,
        higherOrEqualRank,
        topPercentile,
        primaryTopicSlug,
      };

      const payload: SignalDetailPayload = {
        locale,
        storageMode: "d1",
        item,
        benchmark,
        relatedItems,
        relatedScope,
        primaryTopicSlug,
        ...(storedDossier ? { storedDossier } : {}),
        tools: dict.sidebar.tools,
        hubDirectory,
        latestDateKey,
      };

      if (decoded !== canonicalSlug) {
        return {
          status: "redirect",
          canonicalSlug,
          payload,
          degraded: false,
        };
      }

      return {
        status: "ok",
        canonicalSlug,
        payload,
        degraded: false,
      };
    } catch (err) {
      console.warn(
        "[AI Founder Radar] D1 5-in-1 signal detail batch failed:",
        err instanceof Error ? err.message : String(err)
      );
      const localFallback = await buildLocalSignalDetailFallback(
        locale,
        targetId
      );
      if (!localFallback) {
        return { status: "error", degraded: true };
      }
      if (decoded !== localFallback.canonicalSlug) {
        return {
          status: "redirect",
          canonicalSlug: localFallback.canonicalSlug,
          payload: localFallback.payload,
          degraded: true,
        };
      }
      return {
        status: "ok",
        canonicalSlug: localFallback.canonicalSlug,
        payload: localFallback.payload,
        degraded: true,
      };
    }
  }

  const localFallback = await buildLocalSignalDetailFallback(locale, targetId);
  if (!localFallback) {
    return { status: "not_found", degraded: false };
  }
  if (decoded !== localFallback.canonicalSlug) {
    return {
      status: "redirect",
      canonicalSlug: localFallback.canonicalSlug,
      payload: localFallback.payload,
      degraded: true,
    };
  }
  return {
    status: "ok",
    canonicalSlug: localFallback.canonicalSlug,
    payload: localFallback.payload,
    degraded: true,
  };
}

export async function getSignalDetailPayload(
  locale: Locale,
  rawIdOrSlug: string,
  ctx?: RepoQueryContext
): Promise<SignalDetailPayload | null> {
  const res = await resolveSignalDetailPayload(locale, rawIdOrSlug, ctx);
  if (res.status === "ok" || res.status === "redirect") {
    return res.payload;
  }
  return null;
}

const CLIENT_EN_CJK_RE =
  /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\uff00-\uffef]/;

export type ClientRadarPagePayload = Omit<
  RadarPagePayload,
  "items" | "weeklyRevenueLeaders" | "tools"
> & {
  items: ClientSignalItem[];
  weeklyRevenueLeaders?: ClientSignalItem[];
  tools?: IndieToolItem[];
};

export type ClientSignalDetailPayload = Omit<
  SignalDetailPayload,
  "item" | "relatedItems" | "tools" | "storedDossier"
> & {
  item: ClientSignalItem;
  relatedItems: ClientSignalItem[];
  tools?: IndieToolItem[];
};

function trimSignalItemForClient(
  item: SignalItem,
  locale: Locale
): ClientSignalItem {
  const {
    translations: _omitTranslations,
    titleZh: rawTitleZh,
    titleOrig: rawTitleOrig,
    publishedAt: _omitPublishedAt,
    productUrl: rawProductUrl,
    discussionUrl: rawDiscussionUrl,
    hasDossier: rawHasDossier,
    ...rest
  } = item;

  const trimmedTitleZh =
    locale === "zh" && rawTitleZh && rawTitleZh !== item.title
      ? rawTitleZh
      : undefined;

  const shouldOmitTitleOrig =
    !rawTitleOrig ||
    rawTitleOrig === item.title ||
    (locale === "en" && CLIENT_EN_CJK_RE.test(rawTitleOrig));
  const trimmedTitleOrig = shouldOmitTitleOrig ? undefined : rawTitleOrig;

  // Omit `discussionUrl` / `productUrl` whenever client-side `resolveSignalLinks()` derives the exact same pair from `sourceUrl`.
  let keptProductUrl = rawProductUrl;
  let keptDiscussionUrl = rawDiscussionUrl;
  if (rawProductUrl || rawDiscussionUrl) {
    const expected = resolveSignalLinks({
      sourcePlatform: item.sourcePlatform,
      sourceUrl: item.sourceUrl,
      meta: {
        productUrl: rawProductUrl,
        discussionUrl: rawDiscussionUrl,
      },
    });
    if (keptDiscussionUrl) {
      const withoutDiscussion = resolveSignalLinks({
        sourcePlatform: item.sourcePlatform,
        sourceUrl: item.sourceUrl,
        meta: { productUrl: keptProductUrl },
      });
      if (
        withoutDiscussion.productUrl === expected.productUrl &&
        withoutDiscussion.discussionUrl === expected.discussionUrl
      ) {
        keptDiscussionUrl = undefined;
      }
    }
    if (keptProductUrl) {
      const withoutProduct = resolveSignalLinks({
        sourcePlatform: item.sourcePlatform,
        sourceUrl: item.sourceUrl,
        meta: { discussionUrl: keptDiscussionUrl },
      });
      if (
        withoutProduct.productUrl === expected.productUrl &&
        withoutProduct.discussionUrl === expected.discussionUrl
      ) {
        keptProductUrl = undefined;
      }
    }
  }

  return {
    ...rest,
    ...(rawHasDossier && item.score < INDEXABLE_SIGNAL_MIN_SCORE
      ? { hasDossier: true }
      : {}),
    ...(trimmedTitleZh ? { titleZh: trimmedTitleZh } : {}),
    ...(trimmedTitleOrig ? { titleOrig: trimmedTitleOrig } : {}),
    ...(keptProductUrl ? { productUrl: keptProductUrl } : {}),
    ...(keptDiscussionUrl ? { discussionUrl: keptDiscussionUrl } : {}),
  };
}

export function trimRadarPayloadForClient(
  payload: RadarPagePayload
): ClientRadarPagePayload {
  const { tools: _omitTools, ...rest } = payload;
  const isHub = Boolean(payload.hub);
  return {
    ...rest,
    availableDates: isHub
      ? payload.availableDates.slice(0, 1)
      : payload.availableDates,
    items: payload.items.map((it) =>
      trimSignalItemForClient(it, payload.locale)
    ),
    ...(payload.weeklyRevenueLeaders
      ? {
          weeklyRevenueLeaders: payload.weeklyRevenueLeaders.map((it) =>
            trimSignalItemForClient(it, payload.locale)
          ),
        }
      : {}),
  };
}

export function trimSignalDetailPayloadForClient(
  payload: SignalDetailPayload
): ClientSignalDetailPayload {
  const {
    tools: _omitTools,
    storedDossier: _omitStoredDossier,
    ...rest
  } = payload;
  return {
    ...rest,
    item: trimSignalItemForClient(payload.item, payload.locale),
    relatedItems: payload.relatedItems
      .slice(0, 4)
      .map((it) => trimSignalItemForClient(it, payload.locale)),
  };
}
