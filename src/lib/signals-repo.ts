import { and, desc, eq, ilike, inArray, ne, or, sql } from "drizzle-orm";
import { cache } from "react";
import localDatasetRaw from "@/data/local-signals.json";
import {
  getDb,
  getRequestInFlightMap,
  getRequestValueCache,
  hasDatabaseConfigured,
  isTestDbOverrideActive,
  isWorkersRuntime,
  markRequestDegradedFallback,
} from "@/db";
import { dailyStats, signalItems } from "@/db/schema";
import { DEFAULT_LOCALE, type Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { localizeSourceSublabel } from "@/lib/localize-sublabel";
import {
  enforceStrictMetricType,
  formatSignalAgeBadge,
  resolveSignalLinks,
} from "@/lib/signal-meta";
import {
  computeSignalBenchmarkStats,
  type SignalBenchmarkStats,
} from "@/lib/signal-intel";
import {
  getSourceCopy,
  getTopicCopy,
  isValidSourcePlatform,
  matchCanonicalTopics,
  SOURCE_PLATFORMS,
  TOPIC_DEFINITIONS,
  TOPIC_SLUGS,
  type TopicSlug,
} from "@/lib/seo-taxonomy";
import { buildSignalSeoSlug, extractCanonicalSignalId } from "@/lib/utils";
import {
  deriveTraditionalFieldsLight,
  toTraditionalTwLight,
} from "@/lib/zh-tw-light";
import type {
  DailyOverview,
  IndieToolItem,
  LocalizedSignalFields,
  MetricType,
  RadarDataset,
  SignalCategory,
  SignalItem,
  SignalTranslations,
  SourcePlatform,
  SummaryTranslations,
} from "@/types/signal";

const localDataset = localDatasetRaw as RadarDataset;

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
}

export interface ActiveSourceStat {
  platform: SourcePlatform;
  count: number;
  revenueCount: number;
  lastModifiedDate: string;
}

export interface HubDirectory {
  topics: ActiveTopicStat[];
  sources: ActiveSourceStat[];
}

export interface RadarPagePayload {
  locale: Locale;
  storageMode: "supabase" | "local-fallback";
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

interface RawSignalRecord {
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
  score: number;
  isTopPick: boolean;
  sourcePlatform: SourcePlatform;
  sourceSublabel: string;
  sourceUrl: string;
  publishedAt: string;
  translations?: SignalTranslations | null;
}

interface RawDailyOverviewRecord {
  dateKey: string;
  scannedCount: number;
  selectedCount: number;
  estimatedReadMinutes: number;
  summaryNote: string;
  summaryTranslations?: SummaryTranslations | null;
}

function resolveLocalizedSignal(
  base: RawSignalRecord,
  locale: Locale
): SignalItem {
  const translations = base.translations ?? {};
  const matchedTopics = base.topics;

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
    localized = translations.en ?? {
      title: base.titleOrig || base.titleZh,
      whatItIs: base.whatItIs,
      businessSignal: base.businessSignal,
      indieTakeaway: base.indieTakeaway,
      metricsBadge: base.metricsBadge,
      tags: base.tags,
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

  const effectiveMetricsBadge = localized.metricsBadge || base.metricsBadge;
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

  const seoSlug = buildSignalSeoSlug({
    id: base.id,
    enTitle: translations.en?.title,
    titleOrig: base.titleOrig,
    metricsBadge: translations.en?.metricsBadge || base.metricsBadge,
  });

  return {
    id: base.id,
    slug: seoSlug,
    dateKey: base.dateKey,
    title: localized.title || base.titleOrig || base.titleZh,
    titleZh: base.titleZh,
    titleOrig: base.titleOrig,
    category: base.category,
    whatItIs: localized.whatItIs || base.whatItIs,
    businessSignal: localized.businessSignal || base.businessSignal,
    indieTakeaway: localized.indieTakeaway || base.indieTakeaway,
    metricsBadge: effectiveMetricsBadge,
    metricType: strictMetricType,
    tags:
      localized.tags && localized.tags.length > 0 ? localized.tags : base.tags,
    topics: matchedTopics,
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
    publishedAt: base.publishedAt,
  };
}

function resolveLocalizedSummary(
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

const ARCHIVE_DATES_LIMIT = 365;
// Cap full multi-locale JSONB corpus per unstable_cache entry strictly below Next.js 2MB limit (~360 * 3.2KB ≈ 1.15MB)
export const RECENT_CORPUS_CACHE_LIMIT = 360;
const WORKER_RECENT_CORPUS_LIMIT = 120;
const WORKER_TOPIC_SCAN_LIMIT = 120;
const HUB_SCAN_WINDOW_LIMIT = 1500;
export const HUB_DISPLAY_ITEMS_LIMIT = 60;
export const CORPUS_CACHE_REVALIDATE_SECONDS = 43200;
const CORPUS_MEMORY_TTL_MS = 60_000;
const DETAIL_MEMORY_TTL_MS = 600_000;
const MAX_REPO_MEMORY_CACHE_ENTRIES = 32;

interface MemoryCacheEntry {
  expiresAt: number;
  value: unknown;
}

const globalForSignalsRepo = globalThis as unknown as {
  __afrRepoMemoryCache?: Map<string, MemoryCacheEntry>;
  __afrRepoInFlightCache?: Map<string, Promise<unknown>>;
  __afrStartupWarmPromise?: Promise<void> | null;
};

const repoMemoryCache =
  globalForSignalsRepo.__afrRepoMemoryCache ??
  (globalForSignalsRepo.__afrRepoMemoryCache = new Map<
    string,
    MemoryCacheEntry
  >());

const repoInFlightCache =
  globalForSignalsRepo.__afrRepoInFlightCache ??
  (globalForSignalsRepo.__afrRepoInFlightCache = new Map<
    string,
    Promise<unknown>
  >());

export function clearSignalsRepoMemoryCache(): void {
  repoMemoryCache.clear();
  repoInFlightCache.clear();
  globalForSignalsRepo.__afrStartupWarmPromise = null;
}

interface CorpusCacheOptions {
  /**
   * 兼容保留字段：在 Cloudflare Workers 架构下统一采用有界纯数据 Isolate 内存缓存 + 请求内并发合并，
   * 外层页面级缓存由免费的 Cloudflare Cache API (`caches.default`) 承担，不再依赖 Vercel `unstable_cache`。
   */
  skipPersistentCache?: boolean;
}

async function runWithCorpusCache<T>(
  cacheKey: string,
  loader: () => Promise<T>,
  options?: CorpusCacheOptions
): Promise<T> {
  if (isTestDbOverrideActive()) {
    return loader();
  }

  const skipPersistentCache = Boolean(options?.skipPersistentCache);
  const ttlMs = skipPersistentCache
    ? DETAIL_MEMORY_TTL_MS
    : CORPUS_MEMORY_TTL_MS;
  const scopedKey = `${cacheKey}:${hasDatabaseConfigured() ? "supabase" : "local"}`;
  const now = Date.now();
  const hit = repoMemoryCache.get(scopedKey);
  if (hit && hit.expiresAt > now) {
    return hit.value as T;
  }

  // 在 Cloudflare Workers 运行时仅在同一请求内合并并发 Promise，严禁跨请求共享 I/O Promise
  const requestInFlight = getRequestInFlightMap();
  const activeInFlightMap =
    requestInFlight ?? (isWorkersRuntime() ? null : repoInFlightCache);
  const inFlightKey = `${scopedKey}:${skipPersistentCache ? "mem" : "dc"}`;
  const pending = activeInFlightMap?.get(inFlightKey);
  if (pending) {
    return pending as Promise<T>;
  }

  const execute = (async (): Promise<T> => {
    const result = await loader();
    const prev = repoMemoryCache.get(scopedKey);
    const nextExpiresAt = Date.now() + ttlMs;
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
      expiresAt: prev ? Math.max(prev.expiresAt, nextExpiresAt) : nextExpiresAt,
      value: result,
    });
    return result;
  })();

  activeInFlightMap?.set(inFlightKey, execute);
  try {
    return await execute;
  } finally {
    activeInFlightMap?.delete(inFlightKey);
  }
}

function mapDbRowToRawRecord(
  row: typeof signalItems.$inferSelect
): RawSignalRecord {
  const tags = row.tags ?? [];
  const candidate = {
    titleZh: row.titleZh,
    titleOrig: row.titleOrig,
    whatItIs: row.whatItIs,
    businessSignal: row.businessSignal,
    indieTakeaway: row.indieTakeaway,
    tags,
    sourcePlatform: row.sourcePlatform as SourcePlatform,
    sourceSublabel: row.sourceSublabel,
    translations: row.translations,
  };

  return {
    id: row.id,
    dateKey: row.dateKey,
    titleZh: row.titleZh,
    titleOrig: row.titleOrig,
    category: row.category as SignalCategory,
    whatItIs: row.whatItIs,
    businessSignal: row.businessSignal,
    indieTakeaway: row.indieTakeaway,
    metricsBadge: row.metricsBadge,
    metricType: row.metricType as MetricType,
    tags,
    topics: matchCanonicalTopics(candidate),
    score: row.score,
    isTopPick: row.isTopPick,
    sourcePlatform: row.sourcePlatform as SourcePlatform,
    sourceSublabel: row.sourceSublabel,
    sourceUrl: row.sourceUrl,
    publishedAt:
      row.publishedAt instanceof Date
        ? row.publishedAt.toISOString()
        : String(row.publishedAt),
    translations: row.translations,
  };
}

function isWorkerProdRuntime(): boolean {
  return isWorkersRuntime() && !isTestDbOverrideActive();
}

function getWarmMemoryCacheValue<T>(cacheKey: string): T | null {
  if (isTestDbOverrideActive()) return null;
  const scopedKey = `${cacheKey}:${hasDatabaseConfigured() ? "supabase" : "local"}`;
  const hit = repoMemoryCache.get(scopedKey);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.value as T;
  }
  return null;
}

function buildLightweightHubDirectory(latestDateKey: string): HubDirectory {
  return {
    topics: TOPIC_SLUGS.map((slug) => ({
      slug,
      count: 0,
      revenueCount: 0,
      lastModifiedDate: latestDateKey,
    })),
    sources: SOURCE_PLATFORMS.map((platform) => ({
      platform,
      count: 0,
      revenueCount: 0,
      lastModifiedDate: latestDateKey,
    })),
  };
}

function getWarmOrLightweightHubDirectory(latestDateKey: string): HubDirectory {
  return (
    getWarmMemoryCacheValue<HubDirectory>("afr-seo-hub-index-v1") ??
    buildLightweightHubDirectory(latestDateKey)
  );
}

function resolveRecordCanonicalSlug(record: RawSignalRecord): string {
  return buildSignalSeoSlug({
    id: record.id,
    enTitle: record.translations?.en?.title,
    titleOrig: record.titleOrig,
    metricsBadge: record.translations?.en?.metricsBadge || record.metricsBadge,
  });
}

function computeStaticSignalBenchmarkStats(
  target: RawSignalRecord,
  related: readonly RawSignalRecord[]
): SignalBenchmarkStats {
  const topPercentile =
    target.score >= 9.2
      ? 5
      : target.score >= 8.8
        ? 10
        : target.score >= 8.5
          ? 18
          : target.score >= 8.2
            ? 28
            : target.score >= 7.8
              ? 42
              : target.score >= 7.4
                ? 58
                : target.score >= 7.0
                  ? 72
                  : 85;
  const corpusSize = RECENT_CORPUS_CACHE_LIMIT;
  const higherOrEqualRank = Math.max(
    1,
    Math.round((topPercentile / 100) * corpusSize)
  );

  const primaryTopicSlug: TopicSlug | null = target.topics[0] ?? null;
  const samplePool = [target, ...related.filter((r) => r.id !== target.id)];
  const topicPeers = primaryTopicSlug
    ? samplePool.filter((r) => r.topics.includes(primaryTopicSlug))
    : [];
  const effectivePeers = topicPeers.length > 0 ? topicPeers : samplePool;
  const peerCount = effectivePeers.length;
  const peerRevenueCount = effectivePeers.filter(
    (r) => r.category === "revenue" || r.metricType === "revenue"
  ).length;
  const sumScore = effectivePeers.reduce((acc, r) => acc + r.score, 0);
  const peerAvgScore =
    peerCount > 0 ? Math.round((sumScore / peerCount) * 10) / 10 : target.score;

  return {
    corpusSize,
    peerCount,
    peerRevenueCount,
    peerAvgScore,
    higherOrEqualRank,
    topPercentile: Math.min(99, Math.max(1, topPercentile)),
    primaryTopicSlug,
  };
}

interface NarrowDbRow {
  id: string;
  dateKey: string;
  titleZh: string;
  titleOrig: string;
  category: string;
  whatItIs: string;
  businessSignal: string;
  indieTakeaway: string;
  metricsBadge: string;
  metricType: string;
  tags: string[] | null;
  score: number;
  isTopPick: boolean;
  sourcePlatform: string;
  sourceSublabel: string;
  sourceUrl: string;
  publishedAt: Date | string;
  translations?: SignalTranslations | null;
  metaJson?: SignalTranslations["_meta"] | null;
  localeBlock?: LocalizedSignalFields | null;
  enTitle?: string | null;
  enBadge?: string | null;
}

function buildNarrowLocaleSelect(locale: Locale) {
  const baseColumns = {
    id: signalItems.id,
    dateKey: signalItems.dateKey,
    titleZh: signalItems.titleZh,
    titleOrig: signalItems.titleOrig,
    category: signalItems.category,
    whatItIs: signalItems.whatItIs,
    businessSignal: signalItems.businessSignal,
    indieTakeaway: signalItems.indieTakeaway,
    metricsBadge: signalItems.metricsBadge,
    metricType: signalItems.metricType,
    tags: signalItems.tags,
    score: signalItems.score,
    isTopPick: signalItems.isTopPick,
    sourcePlatform: signalItems.sourcePlatform,
    sourceSublabel: signalItems.sourceSublabel,
    sourceUrl: signalItems.sourceUrl,
    publishedAt: signalItems.publishedAt,
    metaJson: sql<SignalTranslations["_meta"] | null>`${signalItems.translations}->'_meta'`,
  };

  if (locale === "en") {
    return {
      ...baseColumns,
      localeBlock: sql<LocalizedSignalFields | null>`${signalItems.translations}->'en'`,
    };
  }
  if (locale === "zh-TW") {
    return {
      ...baseColumns,
      localeBlock: sql<LocalizedSignalFields | null>`${signalItems.translations}->'zh-TW'`,
      enTitle: sql<string | null>`${signalItems.translations}->'en'->>'title'`,
      enBadge: sql<string | null>`${signalItems.translations}->'en'->>'metricsBadge'`,
    };
  }
  if (locale === "ja") {
    return {
      ...baseColumns,
      localeBlock: sql<LocalizedSignalFields | null>`${signalItems.translations}->'ja'`,
      enTitle: sql<string | null>`${signalItems.translations}->'en'->>'title'`,
      enBadge: sql<string | null>`${signalItems.translations}->'en'->>'metricsBadge'`,
    };
  }
  return {
    ...baseColumns,
    enTitle: sql<string | null>`${signalItems.translations}->'en'->>'title'`,
    enBadge: sql<string | null>`${signalItems.translations}->'en'->>'metricsBadge'`,
  };
}

function reconstructTranslationsFromNarrowRow(
  row: NarrowDbRow,
  locale: Locale
): SignalTranslations | null | undefined {
  if (row.translations !== undefined) {
    return row.translations;
  }
  const reconstructed: SignalTranslations = {};
  if (row.metaJson) {
    reconstructed._meta = row.metaJson;
  }
  if (
    row.localeBlock &&
    (locale === "en" || locale === "zh-TW" || locale === "ja")
  ) {
    reconstructed[locale] = row.localeBlock;
  }
  if (locale !== "en" && (row.enTitle || row.enBadge)) {
    reconstructed.en = {
      title: row.enTitle || row.titleOrig || row.titleZh,
      whatItIs: "",
      businessSignal: "",
      indieTakeaway: "",
      metricsBadge: row.enBadge || row.metricsBadge,
      tags: [],
    };
  }
  return Object.keys(reconstructed).length > 0 ? reconstructed : null;
}

function mapNarrowDbRowToRawRecord(
  row: NarrowDbRow,
  locale: Locale,
  options?: { skipTopics?: boolean }
): RawSignalRecord {
  const tags = row.tags ?? [];
  const translations = reconstructTranslationsFromNarrowRow(row, locale);
  const topics = options?.skipTopics
    ? []
    : matchCanonicalTopics({
        titleZh: row.titleZh,
        titleOrig: row.titleOrig,
        whatItIs: row.whatItIs,
        businessSignal: row.businessSignal,
        indieTakeaway: row.indieTakeaway,
        tags,
        sourcePlatform: row.sourcePlatform as SourcePlatform,
        sourceSublabel: row.sourceSublabel,
        translations,
      });

  return {
    id: row.id,
    dateKey: row.dateKey,
    titleZh: row.titleZh,
    titleOrig: row.titleOrig,
    category: row.category as SignalCategory,
    whatItIs: row.whatItIs,
    businessSignal: row.businessSignal,
    indieTakeaway: row.indieTakeaway,
    metricsBadge: row.metricsBadge,
    metricType: row.metricType as MetricType,
    tags,
    topics,
    score: row.score,
    isTopPick: row.isTopPick,
    sourcePlatform: row.sourcePlatform as SourcePlatform,
    sourceSublabel: row.sourceSublabel,
    sourceUrl: row.sourceUrl,
    publishedAt:
      row.publishedAt instanceof Date
        ? row.publishedAt.toISOString()
        : String(row.publishedAt),
    translations,
  };
}

function getLocalRawRecords(): RawSignalRecord[] {
  return [...localDataset.items]
    .sort((a, b) => {
      if (a.dateKey !== b.dateKey) {
        return b.dateKey.localeCompare(a.dateKey);
      }
      return b.score - a.score;
    })
    .map((item) => ({
      ...item,
      topics: matchCanonicalTopics(item),
      publishedAt: item.publishedAt,
    }));
}

async function loadRecentRawSignalsUncached(): Promise<{
  storageMode: "supabase" | "local-fallback";
  records: RawSignalRecord[];
}> {
  const db = getDb();
  if (db && hasDatabaseConfigured()) {
    try {
      const limit = isWorkerProdRuntime()
        ? WORKER_RECENT_CORPUS_LIMIT
        : RECENT_CORPUS_CACHE_LIMIT;
      const rows = await db
        .select()
        .from(signalItems)
        .orderBy(desc(signalItems.dateKey), desc(signalItems.score))
        .limit(limit);

      if (rows.length > 0) {
        return {
          storageMode: "supabase",
          records: rows.map(mapDbRowToRawRecord),
        };
      }
    } catch (error) {
      const safeMsg =
        error instanceof Error
          ? error.message.replace(
              /(postgres(?:ql)?:\/\/)([^@\s]+)@/gi,
              "$1***@"
            )
          : "Database query error";
      console.warn(
        "[AI Founder Radar] Hub corpus query failed, falling back to local dataset:",
        safeMsg
      );
      markRequestDegradedFallback();
    }
  }

  return {
    storageMode: "local-fallback",
    records: getLocalRawRecords(),
  };
}

const getRecentRawSignals = cache(
  async (): Promise<{
    storageMode: "supabase" | "local-fallback";
    records: RawSignalRecord[];
  }> => runWithCorpusCache("afr-recent-raw-signals-v1", loadRecentRawSignalsUncached)
);

const getRecentRawSignalsMemoryOnly = cache(
  async (): Promise<{
    storageMode: "supabase" | "local-fallback";
    records: RawSignalRecord[];
  }> =>
    runWithCorpusCache("afr-recent-raw-signals-v1", loadRecentRawSignalsUncached, {
      skipPersistentCache: true,
    })
);

interface HubScanRowSummary {
  id: string;
  dateKey: string;
  category: SignalCategory;
  metricType: MetricType;
  sourcePlatform: SourcePlatform;
  topics: TopicSlug[];
}

async function loadWiderHubScanRowsUncached(
  recentRecords: readonly RawSignalRecord[]
): Promise<HubScanRowSummary[]> {
  const db = getDb();
  if (!db || !hasDatabaseConfigured()) {
    return [...recentRecords];
  }
  const recentById = new Map(recentRecords.map((r) => [r.id, r]));
  const widerRows = await db
    .select({
      id: signalItems.id,
      dateKey: signalItems.dateKey,
      titleZh: signalItems.titleZh,
      titleOrig: signalItems.titleOrig,
      category: signalItems.category,
      whatItIs: signalItems.whatItIs,
      businessSignal: signalItems.businessSignal,
      indieTakeaway: signalItems.indieTakeaway,
      metricType: signalItems.metricType,
      tags: signalItems.tags,
      sourcePlatform: signalItems.sourcePlatform,
      sourceSublabel: signalItems.sourceSublabel,
    })
    .from(signalItems)
    .orderBy(desc(signalItems.dateKey), desc(signalItems.score))
    .limit(HUB_SCAN_WINDOW_LIMIT);

  if (widerRows.length === 0) {
    return [...recentRecords];
  }

  return widerRows.map((row) => {
    const cachedRecent = recentById.get(row.id);
    if (cachedRecent) return cachedRecent;
    return {
      id: row.id,
      dateKey: row.dateKey,
      category: row.category as SignalCategory,
      metricType: row.metricType as MetricType,
      sourcePlatform: row.sourcePlatform as SourcePlatform,
      topics: matchCanonicalTopics({
        titleZh: row.titleZh,
        titleOrig: row.titleOrig,
        whatItIs: row.whatItIs,
        businessSignal: row.businessSignal,
        indieTakeaway: row.indieTakeaway,
        tags: row.tags ?? [],
        sourcePlatform: row.sourcePlatform as SourcePlatform,
        sourceSublabel: row.sourceSublabel,
      }),
    };
  });
}

async function getWiderHubScanRows(
  recentRecords: readonly RawSignalRecord[],
  options?: CorpusCacheOptions
): Promise<HubScanRowSummary[]> {
  return runWithCorpusCache(
    "afr-wider-hub-scan-rows-v1",
    () => loadWiderHubScanRowsUncached(recentRecords),
    options
  );
}

function aggregateHubDirectoryFromRows(
  records: readonly HubScanRowSummary[]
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

  const topics = TOPIC_SLUGS.map((slug) => topicMap.get(slug))
    .filter((stat): stat is ActiveTopicStat => Boolean(stat && stat.count > 0))
    .sort((a, b) => b.count - a.count);

  const sources = SOURCE_PLATFORMS.map((p) => sourceMap.get(p))
    .filter(
      (stat): stat is ActiveSourceStat => Boolean(stat && stat.count > 0)
    )
    .sort((a, b) => b.count - a.count);

  return { topics, sources };
}

async function computeSeoHubIndexUncached(options?: CorpusCacheOptions): Promise<HubDirectory> {
  if (isWorkerProdRuntime() && hasDatabaseConfigured()) {
    const warmCorpus = getWarmMemoryCacheValue<{
      storageMode: "supabase" | "local-fallback";
      records: RawSignalRecord[];
    }>("afr-recent-raw-signals-v1");
    if (warmCorpus) {
      return aggregateHubDirectoryFromRows(warmCorpus.records);
    }
    const db = getDb();
    if (db) {
      try {
        const scalarRows = await db
          .select({
            id: signalItems.id,
            dateKey: signalItems.dateKey,
            titleZh: signalItems.titleZh,
            titleOrig: signalItems.titleOrig,
            category: signalItems.category,
            whatItIs: signalItems.whatItIs,
            businessSignal: signalItems.businessSignal,
            indieTakeaway: signalItems.indieTakeaway,
            metricType: signalItems.metricType,
            tags: signalItems.tags,
            sourcePlatform: signalItems.sourcePlatform,
            sourceSublabel: signalItems.sourceSublabel,
          })
          .from(signalItems)
          .orderBy(desc(signalItems.dateKey), desc(signalItems.score))
          .limit(WORKER_TOPIC_SCAN_LIMIT);
        if (scalarRows.length > 0) {
          return aggregateHubDirectoryFromRows(
            scalarRows.map((row) => ({
              id: row.id,
              dateKey: row.dateKey,
              category: row.category as SignalCategory,
              metricType: row.metricType as MetricType,
              sourcePlatform: row.sourcePlatform as SourcePlatform,
              topics: matchCanonicalTopics({
                titleZh: row.titleZh,
                titleOrig: row.titleOrig,
                whatItIs: row.whatItIs,
                businessSignal: row.businessSignal,
                indieTakeaway: row.indieTakeaway,
                tags: row.tags ?? [],
                sourcePlatform: row.sourcePlatform as SourcePlatform,
                sourceSublabel: row.sourceSublabel,
              }),
            }))
          );
        }
      } catch {
        // Fall through to standard path
      }
    }
  }

  const recent = options?.skipPersistentCache
    ? await getRecentRawSignalsMemoryOnly()
    : await getRecentRawSignals();
  let records: HubScanRowSummary[] = recent.records;

  // When DB exceeds the 360-row 2MB-safe cache window, project ONLY lightweight metadata columns
  // (skipping the bulky 4-locale `translations` JSONB) for up to 1,500 rows and cache the ~2KB summary
  if (
    recent.storageMode === "supabase" &&
    recent.records.length >= RECENT_CORPUS_CACHE_LIMIT
  ) {
    try {
      records = await getWiderHubScanRows(recent.records, options);
    } catch {
      // Fall back to recent 360-row slice
    }
  }

  return aggregateHubDirectoryFromRows(records);
}

export const getSeoHubIndex = cache(
  async (): Promise<HubDirectory> =>
    runWithCorpusCache("afr-seo-hub-index-v1", () => computeSeoHubIndexUncached())
);

const getSeoHubIndexMemoryOnly = cache(
  async (): Promise<HubDirectory> =>
    runWithCorpusCache(
      "afr-seo-hub-index-v1",
      () => computeSeoHubIndexUncached({ skipPersistentCache: true }),
      { skipPersistentCache: true }
    )
);

async function loadAllDailyOverviewsUncached(): Promise<{
  storageMode: "supabase" | "local-fallback";
  overviews: RawDailyOverviewRecord[];
}> {
  const db = getDb();
  if (db && hasDatabaseConfigured()) {
    try {
      const statsRows = await db
        .select()
        .from(dailyStats)
        .orderBy(desc(dailyStats.dateKey))
        .limit(ARCHIVE_DATES_LIMIT);

      if (statsRows.length > 0) {
        return {
          storageMode: "supabase",
          overviews: statsRows.map((r) => ({
            dateKey: r.dateKey,
            scannedCount: r.scannedCount,
            selectedCount: r.selectedCount,
            estimatedReadMinutes: r.estimatedReadMinutes,
            summaryNote: r.summaryNote,
            summaryTranslations: r.summaryTranslations,
          })),
        };
      }
    } catch {
      // ignore and fall back to local overviews
    }
  }

  return {
    storageMode: "local-fallback",
    overviews: localDataset.overviews.map((o) => ({
      dateKey: o.dateKey,
      scannedCount: o.scannedCount,
      selectedCount: o.selectedCount,
      estimatedReadMinutes: o.estimatedReadMinutes,
      summaryNote: o.summaryNote,
      summaryTranslations: o.summaryTranslations,
    })),
  };
}

const getAllDailyOverviews = cache(
  async (): Promise<{
    storageMode: "supabase" | "local-fallback";
    overviews: RawDailyOverviewRecord[];
  }> => runWithCorpusCache("afr-daily-overviews-v1", loadAllDailyOverviewsUncached)
);

const getAllDailyOverviewsMemoryOnly = cache(
  async (): Promise<{
    storageMode: "supabase" | "local-fallback";
    overviews: RawDailyOverviewRecord[];
  }> =>
    runWithCorpusCache("afr-daily-overviews-v1", loadAllDailyOverviewsUncached, {
      skipPersistentCache: true,
    })
);

export const getAllAvailableDates = cache(
  async (): Promise<string[]> => {
    const { overviews } = await getAllDailyOverviews();
    return overviews.map((o) => o.dateKey);
  }
);

const getAllAvailableDatesMemoryOnly = cache(
  async (): Promise<string[]> => {
    const { overviews } = await getAllDailyOverviewsMemoryOnly();
    return overviews.map((o) => o.dateKey);
  }
);

/**
 * Warms the remote PostgreSQL pool connection first via lightweight `daily_stats`,
 * then populates the shared corpus & hub caches in the background on server boot.
 */
export function warmRadarCorpusOnStartup(): Promise<void> {
  if (
    !hasDatabaseConfigured() ||
    (isWorkersRuntime() && !isTestDbOverrideActive())
  ) {
    return Promise.resolve();
  }
  if (globalForSignalsRepo.__afrStartupWarmPromise) {
    return globalForSignalsRepo.__afrStartupWarmPromise;
  }

  const warmJob = (async () => {
    try {
      // Step 1: Establish 1 warm TLS + SCRAM connection using tiny daily_stats table first
      await getAllDailyOverviewsMemoryOnly();
      // Step 2: Reuse the warm connection to populate corpus & hub index in memory
      await getRecentRawSignalsMemoryOnly();
      await getSeoHubIndexMemoryOnly();
    } catch {
      // Silent background pre-warm; individual route handlers have full local fallback
    }
  })();

  globalForSignalsRepo.__afrStartupWarmPromise = warmJob;
  return warmJob;
}

async function loadDateRawRecordsByQuery(
  dateKey: string
): Promise<RawSignalRecord[]> {
  const db = getDb();
  if (!db || !hasDatabaseConfigured()) return [];
  const rows = await db
    .select()
    .from(signalItems)
    .where(eq(signalItems.dateKey, dateKey))
    .orderBy(desc(signalItems.score));
  return rows.map(mapDbRowToRawRecord);
}

export const getRecentLocalizedSignals = cache(
  async (
    locale: Locale = DEFAULT_LOCALE,
    limit = 40
  ): Promise<{ latestDateKey: string; items: SignalItem[] }> => {
    const cappedLimit = Math.max(1, limit);
    if (
      isWorkerProdRuntime() &&
      hasDatabaseConfigured() &&
      !getWarmMemoryCacheValue("afr-recent-raw-signals-v1")
    ) {
      const db = getDb();
      if (db) {
        try {
          const [dates, rows] = await Promise.all([
            getAllAvailableDates(),
            db
              .select(buildNarrowLocaleSelect(locale))
              .from(signalItems)
              .orderBy(desc(signalItems.dateKey), desc(signalItems.score))
              .limit(cappedLimit),
          ]);
          if (rows.length > 0) {
            const items = rows.map((row) =>
              resolveLocalizedSignal(
                mapNarrowDbRowToRawRecord(row as NarrowDbRow, locale),
                locale
              )
            );
            const latestDateKey =
              items[0]?.dateKey ?? dates[0] ?? "2026-11-23";
            return { latestDateKey, items };
          }
        } catch {
          // Fall through to standard path
        }
      }
    }

    const [dates, corpus] = await Promise.all([
      getAllAvailableDates(),
      getRecentRawSignals(),
    ]);
    const capped = corpus.records.slice(0, cappedLimit);
    const items = capped.map((rec) => resolveLocalizedSignal(rec, locale));
    const latestDateKey =
      items[0]?.dateKey ?? dates[0] ?? "2026-11-23";
    return { latestDateKey, items };
  }
);

function selectWeeklyRevenueLeaders(
  records: readonly RawSignalRecord[],
  activeDate: string,
  locale: Locale
): SignalItem[] {
  const candidates = records.filter(
    (rec) =>
      rec.category === "revenue" ||
      rec.metricType === "revenue"
  );
  // Prioritize non-activeDate historical winners first so homepage carries unique cross-day value,
  // then backfill with top revenue items from activeDate if corpus has only 1 date
  const crossDay = candidates
    .filter((rec) => rec.dateKey !== activeDate)
    .sort((a, b) => b.score - a.score || b.dateKey.localeCompare(a.dateKey));
  const sameDay = candidates
    .filter((rec) => rec.dateKey === activeDate)
    .sort((a, b) => b.score - a.score);

  return [...crossDay, ...sameDay]
    .slice(0, 5)
    .map((rec) => resolveLocalizedSignal(rec, locale));
}

export const getRadarPayload = cache(
  async (
    locale: Locale = DEFAULT_LOCALE,
    requestedDate?: string,
    isArchiveRoute = false
  ): Promise<RadarPagePayload> => {
    const valueCache = getRequestValueCache();
    const requestCacheKey = `radar-payload:${locale}:${requestedDate ?? "latest"}:${isArchiveRoute ? "archive" : "home"}`;
    if (valueCache?.has(requestCacheKey)) {
      return valueCache.get(requestCacheKey) as RadarPagePayload;
    }

    const dict = getDictionary(locale);
    const localizedTools = dict.sidebar.tools;

    if (
      isWorkerProdRuntime() &&
      hasDatabaseConfigured() &&
      !getWarmMemoryCacheValue("afr-recent-raw-signals-v1")
    ) {
      const db = getDb();
      if (db) {
        try {
          const dailyMeta = await getAllDailyOverviewsMemoryOnly();
          if (
            dailyMeta.storageMode === "supabase" &&
            dailyMeta.overviews.length > 0
          ) {
            const availableDates = dailyMeta.overviews.map((o) => o.dateKey);
            let activeOverviewRow: RawDailyOverviewRecord | undefined =
              requestedDate
                ? dailyMeta.overviews.find((o) => o.dateKey === requestedDate)
                : undefined;

            const oldestCachedOverviewDate =
              availableDates[availableDates.length - 1];
            if (
              !activeOverviewRow &&
              requestedDate &&
              dailyMeta.overviews.length >= ARCHIVE_DATES_LIMIT &&
              oldestCachedOverviewDate &&
              requestedDate < oldestCachedOverviewDate
            ) {
              const exactRows = await db
                .select()
                .from(dailyStats)
                .where(eq(dailyStats.dateKey, requestedDate))
                .limit(1);
              if (exactRows[0]) {
                activeOverviewRow = {
                  dateKey: exactRows[0].dateKey,
                  scannedCount: exactRows[0].scannedCount,
                  selectedCount: exactRows[0].selectedCount,
                  estimatedReadMinutes: exactRows[0].estimatedReadMinutes,
                  summaryNote: exactRows[0].summaryNote,
                  summaryTranslations: exactRows[0].summaryTranslations,
                };
              }
            }

            if (!activeOverviewRow) {
              activeOverviewRow = dailyMeta.overviews[0];
            }

            const activeDate = activeOverviewRow.dateKey;
            const [dayRows, crossDayRows] = await Promise.all([
              runWithCorpusCache(
                `afr-day-items-loc-v1:${activeDate}:${locale}`,
                () =>
                  db
                    .select(buildNarrowLocaleSelect(locale))
                    .from(signalItems)
                    .where(eq(signalItems.dateKey, activeDate))
                    .orderBy(desc(signalItems.score)),
                { skipPersistentCache: isArchiveRoute }
              ),
              !isArchiveRoute
                ? runWithCorpusCache(
                    `afr-weekly-rev-loc-v1:${activeDate}:${locale}`,
                    () =>
                      db
                        .select(buildNarrowLocaleSelect(locale))
                        .from(signalItems)
                        .where(
                          and(
                            or(
                              eq(signalItems.category, "revenue"),
                              eq(signalItems.metricType, "revenue")
                            ),
                            ne(signalItems.dateKey, activeDate)
                          )
                        )
                        .orderBy(
                          desc(signalItems.score),
                          desc(signalItems.dateKey)
                        )
                        .limit(5),
                    { skipPersistentCache: false }
                  )
                : Promise.resolve([]),
            ]);

            const dayRawRecords = dayRows.map((row) =>
              mapNarrowDbRowToRawRecord(row as NarrowDbRow, locale)
            );
            const mappedItems = dayRawRecords.map((rec) =>
              resolveLocalizedSignal(rec, locale)
            );

            let weeklyRevenueLeaders: SignalItem[] | undefined;
            if (!isArchiveRoute) {
              const crossDayMapped = crossDayRows.map((row) =>
                resolveLocalizedSignal(
                  mapNarrowDbRowToRawRecord(row as NarrowDbRow, locale),
                  locale
                )
              );
              if (crossDayMapped.length < 5) {
                const seenIds = new Set(crossDayMapped.map((it) => it.id));
                const sameDayBackfill = mappedItems
                  .filter(
                    (it) =>
                      !seenIds.has(it.id) &&
                      (it.category === "revenue" || it.metricType === "revenue")
                  )
                  .slice(0, 5 - crossDayMapped.length);
                weeklyRevenueLeaders = [...crossDayMapped, ...sameDayBackfill];
              } else {
                weeklyRevenueLeaders = crossDayMapped.slice(0, 5);
              }
            }

            const workerPayload: RadarPagePayload = {
              locale,
              storageMode: "supabase",
              isArchiveRoute,
              availableDates,
              activeDate,
              overview: {
                dateKey: activeOverviewRow.dateKey,
                scannedCount: activeOverviewRow.scannedCount,
                selectedCount: activeOverviewRow.selectedCount,
                estimatedReadMinutes: activeOverviewRow.estimatedReadMinutes,
                summaryNote: resolveLocalizedSummary(
                  activeOverviewRow.summaryNote,
                  activeOverviewRow.summaryTranslations,
                  locale,
                  activeOverviewRow.selectedCount
                ),
              },
              items: mappedItems,
              ...(weeklyRevenueLeaders ? { weeklyRevenueLeaders } : {}),
              tools: localizedTools,
              hubDirectory: getWarmOrLightweightHubDirectory(activeDate),
            };
            valueCache?.set(requestCacheKey, workerPayload);
            return workerPayload;
          }
        } catch (error) {
          const safeMsg =
            error instanceof Error
              ? error.message.replace(
                  /(postgres(?:ql)?:\/\/)([^@\s]+)@/gi,
                  "$1***@"
                )
              : "Database query error";
          console.warn(
            "[AI Founder Radar] Worker narrow radar query failed, falling back:",
            safeMsg
          );
          markRequestDegradedFallback();
        }
      }
    }

    // 历史归档路由 (/daily/[date]) 仅走内存缓存，避免沾染 signals-corpus 标签被每日同步全量清空
    const [hubDirectory, dailyMeta, corpus] = isArchiveRoute
      ? await Promise.all([
          getSeoHubIndexMemoryOnly(),
          getAllDailyOverviewsMemoryOnly(),
          getRecentRawSignalsMemoryOnly(),
        ])
      : await Promise.all([
          getSeoHubIndex(),
          getAllDailyOverviews(),
          getRecentRawSignals(),
        ]);

    if (
      dailyMeta.storageMode === "supabase" &&
      dailyMeta.overviews.length > 0
    ) {
      try {
        const availableDates = dailyMeta.overviews.map((o) => o.dateKey);
        let activeOverviewRow: RawDailyOverviewRecord | undefined =
          requestedDate
            ? dailyMeta.overviews.find((o) => o.dateKey === requestedDate)
            : undefined;

        // 仅当历史归档超过 365 天上限时按需单点回查一次 daily_stats
        const oldestCachedOverviewDate =
          availableDates[availableDates.length - 1];
        if (
          !activeOverviewRow &&
          requestedDate &&
          dailyMeta.overviews.length >= ARCHIVE_DATES_LIMIT &&
          oldestCachedOverviewDate &&
          requestedDate < oldestCachedOverviewDate
        ) {
          const db = getDb();
          if (db) {
            const exactRows = await db
              .select()
              .from(dailyStats)
              .where(eq(dailyStats.dateKey, requestedDate))
              .limit(1);
            if (exactRows[0]) {
              activeOverviewRow = {
                dateKey: exactRows[0].dateKey,
                scannedCount: exactRows[0].scannedCount,
                selectedCount: exactRows[0].selectedCount,
                estimatedReadMinutes: exactRows[0].estimatedReadMinutes,
                summaryNote: exactRows[0].summaryNote,
                summaryTranslations: exactRows[0].summaryTranslations,
              };
            }
          }
        }

        if (!activeOverviewRow) {
          activeOverviewRow = dailyMeta.overviews[0];
        }

        const activeDate = activeOverviewRow.dateKey;
        const oldestCorpusDate =
          corpus.records[corpus.records.length - 1]?.dateKey;
        const isFullyCoveredInCorpus =
          corpus.storageMode === "supabase" &&
          (corpus.records.length < RECENT_CORPUS_CACHE_LIMIT ||
            (Boolean(oldestCorpusDate) && activeDate > oldestCorpusDate));

        const dayRawRecords = isFullyCoveredInCorpus
          ? corpus.records.filter((r) => r.dateKey === activeDate)
          : await runWithCorpusCache(
              `afr-day-items-v1:${activeDate}`,
              () => loadDateRawRecordsByQuery(activeDate),
              { skipPersistentCache: isArchiveRoute }
            );

        const mappedItems: SignalItem[] = dayRawRecords.map((rec) =>
          resolveLocalizedSignal(rec, locale)
        );
        const weeklyRevenueLeaders = !isArchiveRoute
          ? selectWeeklyRevenueLeaders(corpus.records, activeDate, locale)
          : undefined;

        return {
          locale,
          storageMode: "supabase",
          isArchiveRoute,
          availableDates,
          activeDate,
          overview: {
            dateKey: activeOverviewRow.dateKey,
            scannedCount: activeOverviewRow.scannedCount,
            selectedCount: activeOverviewRow.selectedCount,
            estimatedReadMinutes: activeOverviewRow.estimatedReadMinutes,
            summaryNote: resolveLocalizedSummary(
              activeOverviewRow.summaryNote,
              activeOverviewRow.summaryTranslations,
              locale,
              activeOverviewRow.selectedCount
            ),
          },
          items: mappedItems,
          ...(weeklyRevenueLeaders ? { weeklyRevenueLeaders } : {}),
          tools: localizedTools,
          hubDirectory,
        };
      } catch (error) {
        const safeMsg =
          error instanceof Error
            ? error.message.replace(
                /(postgres(?:ql)?:\/\/)([^@\s]+)@/gi,
                "$1***@"
              )
            : "Database query error";
        console.warn(
          "[AI Founder Radar] Supabase query failed, falling back to local dataset:",
          safeMsg
        );
      }
    }

    const availableDates = localDataset.overviews.map((o) => o.dateKey);
    const activeDate =
      requestedDate && availableDates.includes(requestedDate)
        ? requestedDate
        : availableDates[0];

    const rawOverview =
      localDataset.overviews.find((o) => o.dateKey === activeDate) ??
      localDataset.overviews[0];

    const items = corpus.records
      .filter((item) => item.dateKey === activeDate)
      .map((item) => resolveLocalizedSignal(item, locale));
    const weeklyRevenueLeaders = !isArchiveRoute
      ? selectWeeklyRevenueLeaders(corpus.records, activeDate, locale)
      : undefined;

    return {
      locale,
      storageMode: "local-fallback",
      isArchiveRoute,
      availableDates,
      activeDate,
      overview: {
        dateKey: rawOverview.dateKey,
        scannedCount: rawOverview.scannedCount,
        selectedCount: rawOverview.selectedCount,
        estimatedReadMinutes: rawOverview.estimatedReadMinutes,
        summaryNote: resolveLocalizedSummary(
          rawOverview.summaryNote,
          rawOverview.summaryTranslations,
          locale,
          rawOverview.selectedCount
        ),
      },
      items,
      ...(weeklyRevenueLeaders ? { weeklyRevenueLeaders } : {}),
      tools: localizedTools,
      hubDirectory,
    };
  }
);

function buildHubPayloadFromMatchedRecords(params: {
  locale: Locale;
  storageMode: "supabase" | "local-fallback";
  availableDates: string[];
  hubDirectory: HubDirectory;
  kind: "topic" | "source";
  slug: string;
  label: string;
  seoTitle: string;
  h1: string;
  description: string;
  matchedRecords: RawSignalRecord[];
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

  return {
    locale,
    storageMode,
    availableDates,
    activeDate: latestDateKey,
    overview: {
      dateKey: latestDateKey,
      scannedCount: matchedRecords.length,
      selectedCount: items.length,
      estimatedReadMinutes: Math.max(2, Math.ceil(items.length / 3.5)),
      summaryNote: description,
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

export const getTopicHubPayload = cache(
  async (locale: Locale, slug: TopicSlug): Promise<RadarPagePayload> => {
    const valueCache = getRequestValueCache();
    const requestCacheKey = `topic-hub:${locale}:${slug}`;
    if (valueCache?.has(requestCacheKey)) {
      return valueCache.get(requestCacheKey) as RadarPagePayload;
    }

    const copy = getTopicCopy(slug, locale);

    if (
      isWorkerProdRuntime() &&
      hasDatabaseConfigured() &&
      !getWarmMemoryCacheValue("afr-recent-raw-signals-v1")
    ) {
      const db = getDb();
      if (db) {
        try {
          const [availableDates, scanRows] = await Promise.all([
            getAllAvailableDatesMemoryOnly(),
            runWithCorpusCache(
              `afr-topic-scan-loc-v1:${locale}`,
              () =>
                db
                  .select(buildNarrowLocaleSelect(locale))
                  .from(signalItems)
                  .orderBy(desc(signalItems.dateKey), desc(signalItems.score))
                  .limit(WORKER_TOPIC_SCAN_LIMIT),
              { skipPersistentCache: true }
            ),
          ]);

          if (scanRows.length > 0) {
            const topicDef = TOPIC_DEFINITIONS[slug];
            const filteredRows: NarrowDbRow[] = [];
            for (const raw of scanRows) {
              const row = raw as NarrowDbRow;
              const byPlatform =
                topicDef.platforms?.includes(
                  row.sourcePlatform as SourcePlatform
                ) ?? false;
              if (byPlatform) {
                filteredRows.push(row);
                continue;
              }
              const enTitleVal =
                row.enTitle ??
                (locale === "en" ? row.localeBlock?.title ?? "" : "");
              const hay = [
                row.titleOrig,
                row.titleZh,
                row.whatItIs,
                row.businessSignal,
                row.indieTakeaway,
                row.sourceSublabel,
                ...(row.tags ?? []),
                enTitleVal,
              ].join(" ");
              if (topicDef.pattern.test(hay)) {
                filteredRows.push(row);
              }
            }

            const matchedRecords = filteredRows
              .slice(0, HUB_DISPLAY_ITEMS_LIMIT)
              .map((row) => mapNarrowDbRowToRawRecord(row, locale));
            const latestDateKey =
              availableDates[0] ?? matchedRecords[0]?.dateKey ?? "2026-11-23";
            const workerPayload = buildHubPayloadFromMatchedRecords({
              locale,
              storageMode: "supabase",
              availableDates,
              hubDirectory: getWarmOrLightweightHubDirectory(latestDateKey),
              kind: "topic",
              slug,
              label: copy.label,
              seoTitle: copy.seoTitle,
              h1: copy.h1,
              description: copy.description,
              matchedRecords,
            });
            valueCache?.set(requestCacheKey, workerPayload);
            return workerPayload;
          }
        } catch {
          // Fall through to standard path
        }
      }
    }

    // 专题聚合页仅走进程内缓存 + 12h 路由级 ISR，由 radar:sync 按实际命中的 topic 精准刷新，避免全量 80 页连坐失效
    const [availableDates, hubDirectory, corpus] = await Promise.all([
      getAllAvailableDatesMemoryOnly(),
      getSeoHubIndexMemoryOnly(),
      getRecentRawSignalsMemoryOnly(),
    ]);

    let matchedRecords = corpus.records.filter((rec) =>
      rec.topics.includes(slug)
    );

    if (
      corpus.storageMode === "supabase" &&
      corpus.records.length >= RECENT_CORPUS_CACHE_LIMIT
    ) {
      const db = getDb();
      if (db && hasDatabaseConfigured()) {
        try {
          matchedRecords = await runWithCorpusCache(
            `afr-topic-items-v1:${slug}`,
            async () => {
              const scanRows = await getWiderHubScanRows(corpus.records, {
                skipPersistentCache: true,
              });
              const targetIds = scanRows
                .filter((row) => row.topics.includes(slug))
                .slice(0, HUB_DISPLAY_ITEMS_LIMIT)
                .map((row) => row.id);

              if (targetIds.length === 0) return [];

              const recentById = new Map(
                corpus.records.map((rec) => [rec.id, rec])
              );
              const missingIds = targetIds.filter((id) => !recentById.has(id));
              const fetchedById = new Map<string, RawSignalRecord>();

              if (missingIds.length > 0) {
                const olderRows = await db
                  .select()
                  .from(signalItems)
                  .where(inArray(signalItems.id, missingIds))
                  .orderBy(desc(signalItems.dateKey), desc(signalItems.score))
                  .limit(missingIds.length);
                for (const row of olderRows) {
                  fetchedById.set(row.id, mapDbRowToRawRecord(row));
                }
              }

              return targetIds
                .map((id) => recentById.get(id) ?? fetchedById.get(id))
                .filter((rec): rec is RawSignalRecord => Boolean(rec));
            },
            { skipPersistentCache: true }
          );
        } catch {
          // Fall back to recent cached corpus slice
        }
      }
    }

    return buildHubPayloadFromMatchedRecords({
      locale,
      storageMode: corpus.storageMode,
      availableDates,
      hubDirectory,
      kind: "topic",
      slug,
      label: copy.label,
      seoTitle: copy.seoTitle,
      h1: copy.h1,
      description: copy.description,
      matchedRecords,
    });
  }
);

export const getSourceHubPayload = cache(
  async (
    locale: Locale,
    platform: SourcePlatform
  ): Promise<RadarPagePayload> => {
    const valueCache = getRequestValueCache();
    const requestCacheKey = `source-hub:${locale}:${platform}`;
    if (valueCache?.has(requestCacheKey)) {
      return valueCache.get(requestCacheKey) as RadarPagePayload;
    }

    const copy = getSourceCopy(platform, locale);

    if (
      isWorkerProdRuntime() &&
      hasDatabaseConfigured() &&
      !getWarmMemoryCacheValue("afr-recent-raw-signals-v1")
    ) {
      const db = getDb();
      if (db) {
        try {
          const [availableDates, rows] = await Promise.all([
            getAllAvailableDatesMemoryOnly(),
            runWithCorpusCache(
              `afr-source-items-loc-v1:${platform}:${locale}`,
              () =>
                db
                  .select(buildNarrowLocaleSelect(locale))
                  .from(signalItems)
                  .where(eq(signalItems.sourcePlatform, platform))
                  .orderBy(desc(signalItems.dateKey), desc(signalItems.score))
                  .limit(HUB_DISPLAY_ITEMS_LIMIT),
              { skipPersistentCache: true }
            ),
          ]);
          if (rows.length > 0) {
            const matchedRecords = rows.map((row) =>
              mapNarrowDbRowToRawRecord(row as NarrowDbRow, locale)
            );
            const latestDateKey =
              availableDates[0] ?? matchedRecords[0]?.dateKey ?? "2026-11-23";
            const workerPayload = buildHubPayloadFromMatchedRecords({
              locale,
              storageMode: "supabase",
              availableDates,
              hubDirectory: getWarmOrLightweightHubDirectory(latestDateKey),
              kind: "source",
              slug: platform,
              label: copy.label,
              seoTitle: copy.seoTitle,
              h1: copy.h1,
              description: copy.description,
              matchedRecords,
            });
            valueCache?.set(requestCacheKey, workerPayload);
            return workerPayload;
          }
        } catch {
          // Fall through to standard path
        }
      }
    }

    const [availableDates, hubDirectory, corpus] = await Promise.all([
      getAllAvailableDatesMemoryOnly(),
      getSeoHubIndexMemoryOnly(),
      getRecentRawSignalsMemoryOnly(),
    ]);

    // 当语料窗口未触及 360 条安全缓存上限时，直接从内存零查询切片返回
    if (corpus.records.length < RECENT_CORPUS_CACHE_LIMIT) {
      const matchedRecords = corpus.records.filter(
        (rec) => rec.sourcePlatform === platform
      );
      return buildHubPayloadFromMatchedRecords({
        locale,
        storageMode: corpus.storageMode,
        availableDates,
        hubDirectory,
        kind: "source",
        slug: platform,
        label: copy.label,
        seoTitle: copy.seoTitle,
        h1: copy.h1,
        description: copy.description,
        matchedRecords,
      });
    }

    const db = getDb();
    if (db && hasDatabaseConfigured() && corpus.storageMode === "supabase") {
      try {
        const rows = await runWithCorpusCache(
          `afr-source-items-v1:${platform}`,
          () =>
            db
              .select()
              .from(signalItems)
              .where(eq(signalItems.sourcePlatform, platform))
              .orderBy(desc(signalItems.dateKey), desc(signalItems.score))
              .limit(HUB_DISPLAY_ITEMS_LIMIT),
          { skipPersistentCache: true }
        );
        return buildHubPayloadFromMatchedRecords({
          locale,
          storageMode: "supabase",
          availableDates,
          hubDirectory,
          kind: "source",
          slug: platform,
          label: copy.label,
          seoTitle: copy.seoTitle,
          h1: copy.h1,
          description: copy.description,
          matchedRecords: rows.map(mapDbRowToRawRecord),
        });
      } catch {
        // Fall through to cached corpus slice
      }
    }

    const matchedRecords = corpus.records.filter(
      (rec) => rec.sourcePlatform === platform
    );

    return buildHubPayloadFromMatchedRecords({
      locale,
      storageMode: corpus.storageMode,
      availableDates,
      hubDirectory,
      kind: "source",
      slug: platform,
      label: copy.label,
      seoTitle: copy.seoTitle,
      h1: copy.h1,
      description: copy.description,
      matchedRecords,
    });
  }
);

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

/**
 * 转义 PostgreSQL LIKE / ILIKE 通配符（`\`、`%`、`_`），防止全表慢查询或通配符注入
 */
export function escapeIlikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, "\\$&");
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
  storageMode: "supabase" | "local-fallback";
  items: SignalItem[];
}

export async function searchSignalsCorpus(
  params: SearchSignalsParams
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

  if (normalizedQuery.length < 2) {
    return {
      storageMode: hasDatabaseConfigured() ? "supabase" : "local-fallback",
      items: [],
    };
  }

  const qLower = normalizedQuery.toLowerCase();
  const corpus = await getRecentRawSignals();

  if (corpus.storageMode === "supabase") {
    const matchedById = new Map<string, RawSignalRecord>();
    for (const rec of corpus.records) {
      if (matchesRawRecordSearch(rec, qLower, params.locale, category, platform)) {
        matchedById.set(rec.id, rec);
      }
    }

    // 当暖缓存已达 360 条上限且当前命中不足 limit 时，使用转义后的 Drizzle ILIKE 补齐更早历史记录
    if (
      corpus.records.length >= RECENT_CORPUS_CACHE_LIMIT &&
      matchedById.size < limit
    ) {
      const db = getDb();
      if (db && hasDatabaseConfigured()) {
        try {
          const escaped = escapeIlikePattern(normalizedQuery);
          const likePattern = `%${escaped}%`;
          const textClause = or(
            ilike(signalItems.titleZh, likePattern),
            ilike(signalItems.titleOrig, likePattern),
            ilike(signalItems.whatItIs, likePattern),
            ilike(signalItems.businessSignal, likePattern),
            ilike(signalItems.indieTakeaway, likePattern),
            ilike(signalItems.metricsBadge, likePattern),
            sql`${signalItems.tags}::text ilike ${likePattern} escape '\\'`,
            sql`${signalItems.translations}::text ilike ${likePattern} escape '\\'`
          );

          const filters = [textClause];
          if (category) {
            filters.push(eq(signalItems.category, category));
          }
          if (platform) {
            filters.push(eq(signalItems.sourcePlatform, platform));
          }

          const sqlRows = await db
            .select()
            .from(signalItems)
            .where(and(...filters))
            .orderBy(desc(signalItems.score), desc(signalItems.dateKey))
            .limit(Math.max(limit * 2, 40));

          for (const row of sqlRows) {
            if (!matchedById.has(row.id)) {
              matchedById.set(row.id, mapDbRowToRawRecord(row));
            }
          }
        } catch (error) {
          const safeMsg =
            error instanceof Error
              ? error.message.replace(
                  /(postgres(?:ql)?:\/\/)([^@\s]+)@/gi,
                  "$1***@"
                )
              : "Database search error";
          console.warn(
            "[AI Founder Radar] Historical SQL search fallback warning:",
            safeMsg
          );
          if (matchedById.size === 0) {
            const localFallbackMatches = sortRawRecordsForSearch(
              getLocalRawRecords().filter((rec) =>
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
              items: localFallbackMatches.map((rec) =>
                resolveLocalizedSignal(rec, params.locale)
              ),
            };
          }
        }
      }
    }

    const sorted = sortRawRecordsForSearch(
      Array.from(matchedById.values())
    ).slice(0, limit);

    return {
      storageMode: "supabase",
      items: sorted.map((rec) => resolveLocalizedSignal(rec, params.locale)),
    };
  }

  // 无 DB 或 DB 读取降级时：检索内置 local-signals.json 全量跨日记录
  const localRecords = getLocalRawRecords();
  const matchedLocal = sortRawRecordsForSearch(
    localRecords.filter((rec) =>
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
export const SITEMAP_SIGNALS_LIMIT = 5000;
export const STATIC_PREBUILD_SIGNALS_LIMIT = 60;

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
}

export interface SignalDetailPayload {
  locale: Locale;
  storageMode: "supabase" | "local-fallback";
  item: SignalItem;
  benchmark: SignalBenchmarkStats;
  relatedItems: SignalItem[];
  tools?: IndieToolItem[];
  hubDirectory: HubDirectory;
  latestDateKey: string;
}

function toIndexableSignalEntry(rec: {
  id: string;
  dateKey: string;
  score: number;
  titleOrig?: string | null;
  metricsBadge?: string | null;
  enTitle?: string | null;
  enBadge?: string | null;
  translations?: SignalTranslations | null;
}): IndexableSignalEntry {
  const enTitle = rec.enTitle ?? rec.translations?.en?.title ?? null;
  const enBadge =
    rec.enBadge ?? rec.translations?.en?.metricsBadge ?? rec.metricsBadge ?? null;
  return {
    id: rec.id,
    slug: buildSignalSeoSlug({
      id: rec.id,
      enTitle,
      titleOrig: rec.titleOrig,
      metricsBadge: enBadge,
    }),
    dateKey: rec.dateKey,
    score: rec.score,
  };
}

async function loadSitemapSignalEntriesUncached(): Promise<
  IndexableSignalEntry[]
> {
  const db = getDb();
  if (db && hasDatabaseConfigured()) {
    try {
      // 仅投影英文标题与指标纯文本字段，跳过整列 4 语种 translations JSONB，单次节省 ~95% Supabase Egress
      const rows = await db
        .select({
          id: signalItems.id,
          dateKey: signalItems.dateKey,
          score: signalItems.score,
          titleOrig: signalItems.titleOrig,
          metricsBadge: signalItems.metricsBadge,
          enTitle: sql<string | null>`${signalItems.translations}->'en'->>'title'`,
          enBadge: sql<string | null>`${signalItems.translations}->'en'->>'metricsBadge'`,
        })
        .from(signalItems)
        .orderBy(desc(signalItems.dateKey), desc(signalItems.score))
        .limit(SITEMAP_SIGNALS_LIMIT);

      if (rows.length > 0) {
        return rows
          .filter((row) => isValidSignalId(row.id) && row.score >= 6.3)
          .map((row) =>
            toIndexableSignalEntry(
              row as typeof row & { translations?: SignalTranslations | null }
            )
          );
      }
    } catch {
      // Fall back safely to cached corpus window
    }
  }

  const corpus = await getRecentRawSignals();
  return corpus.records
    .filter((rec) => isValidSignalId(rec.id) && rec.score >= 6.3)
    .slice(0, SITEMAP_SIGNALS_LIMIT)
    .map((rec) => toIndexableSignalEntry(rec));
}

export const getIndexableSignalEntries = cache(
  async (
    limit = SITEMAP_SIGNALS_LIMIT
  ): Promise<IndexableSignalEntry[]> => {
    const allEntries = await runWithCorpusCache(
      "afr-sitemap-signal-entries-v2",
      loadSitemapSignalEntriesUncached
    );
    return allEntries.slice(0, Math.max(1, limit));
  }
);

export interface ResolvedSignalRecord {
  storageMode: "supabase" | "local-fallback";
  record: RawSignalRecord;
  canonicalSlug: string;
}

function findLocalRawSignalById(targetId: string): RawSignalRecord | null {
  const item = localDataset.items.find((it) => it.id === targetId);
  if (!item) return null;
  return {
    ...item,
    topics: matchCanonicalTopics(item),
    publishedAt: item.publishedAt,
  };
}

/**
 * 轻量主键点查（供 `worker/index.ts` 前置 308/404 拦截器与 `getSignalDetailPayload` 复用）：
 * - 命中请求级 `AsyncLocalStorage.valueCache` 后零重复查询；
 * - 未热启动时仅执行 1 次主键点查，绝不拉取 360 行大 JSONB 或触发宽表正则扫描。
 */
export async function resolveSignalRecordById(
  rawIdOrSlug: string
): Promise<ResolvedSignalRecord | null> {
  const targetId = extractCanonicalSignalId(rawIdOrSlug);
  if (!targetId) return null;

  const valueCache = getRequestValueCache();
  const valueKey = `signal-row:${targetId}`;
  if (valueCache?.has(valueKey)) {
    return (valueCache.get(valueKey) as ResolvedSignalRecord | null) ?? null;
  }

  const requestInFlight = getRequestInFlightMap();
  const inFlightKey = `resolve-signal-row:${targetId}`;
  const pending = requestInFlight?.get(inFlightKey);
  if (pending) {
    return pending as Promise<ResolvedSignalRecord | null>;
  }

  const execute = (async (): Promise<ResolvedSignalRecord | null> => {
    const warmCorpus = getWarmMemoryCacheValue<{
      storageMode: "supabase" | "local-fallback";
      records: RawSignalRecord[];
    }>("afr-recent-raw-signals-v1");
    const warmMatch = warmCorpus?.records.find((rec) => rec.id === targetId);
    if (warmMatch && warmCorpus) {
      const resolved: ResolvedSignalRecord = {
        storageMode: warmCorpus.storageMode,
        record: warmMatch,
        canonicalSlug: resolveRecordCanonicalSlug(warmMatch),
      };
      valueCache?.set(valueKey, resolved);
      return resolved;
    }

    const db = getDb();
    if (db && hasDatabaseConfigured()) {
      try {
        const rows = await runWithCorpusCache(
          `afr-signal-detail-v1:${targetId}`,
          () =>
            db
              .select()
              .from(signalItems)
              .where(eq(signalItems.id, targetId))
              .orderBy(desc(signalItems.score))
              .limit(1),
          { skipPersistentCache: true }
        );
        if (rows[0]) {
          const record = mapDbRowToRawRecord(rows[0]);
          const resolved: ResolvedSignalRecord = {
            storageMode: "supabase",
            record,
            canonicalSlug: resolveRecordCanonicalSlug(record),
          };
          valueCache?.set(valueKey, resolved);
          return resolved;
        }
        valueCache?.set(valueKey, null);
        return null;
      } catch (error) {
        const safeMsg =
          error instanceof Error
            ? error.message.replace(
                /(postgres(?:ql)?:\/\/)([^@\s]+)@/gi,
                "$1***@"
              )
            : "Database query error";
        console.warn(
          "[AI Founder Radar] Single signal lookup failed, falling back to local dataset:",
          safeMsg
        );
        markRequestDegradedFallback();
      }
    }

    const localMatch = findLocalRawSignalById(targetId);
    if (!localMatch) {
      valueCache?.set(valueKey, null);
      return null;
    }
    const resolved: ResolvedSignalRecord = {
      storageMode: "local-fallback",
      record: localMatch,
      canonicalSlug: resolveRecordCanonicalSlug(localMatch),
    };
    valueCache?.set(valueKey, resolved);
    return resolved;
  })();

  requestInFlight?.set(inFlightKey, execute);
  try {
    return await execute;
  } finally {
    requestInFlight?.delete(inFlightKey);
  }
}

function selectRelatedFromRecords(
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

export const getSignalDetailPayload = cache(
  async (
    locale: Locale,
    rawIdOrSlug: string
  ): Promise<SignalDetailPayload | null> => {
    const targetId = extractCanonicalSignalId(rawIdOrSlug);
    if (!targetId) return null;

    const valueCache = getRequestValueCache();
    const detailCacheKey = `signal-detail:${locale}:${targetId}`;
    if (valueCache?.has(detailCacheKey)) {
      return (valueCache.get(detailCacheKey) as SignalDetailPayload | null) ?? null;
    }

    const requestInFlight = getRequestInFlightMap();
    const inFlightKey = `detail-payload:${locale}:${targetId}`;
    const pending = requestInFlight?.get(inFlightKey);
    if (pending) {
      return pending as Promise<SignalDetailPayload | null>;
    }

    const execute = (async (): Promise<SignalDetailPayload | null> => {
      const dict = getDictionary(locale);

      // 1. 若当前 Isolate 内存语料已预热，直接复用内存计算精确基准与关联列表（0 DB 消耗）
      const warmCorpus = getWarmMemoryCacheValue<{
        storageMode: "supabase" | "local-fallback";
        records: RawSignalRecord[];
      }>("afr-recent-raw-signals-v1");

      if (warmCorpus) {
        let targetRecord = warmCorpus.records.find((rec) => rec.id === targetId);
        let storageMode = warmCorpus.storageMode;
        if (!targetRecord) {
          const resolved = await resolveSignalRecordById(targetId);
          if (!resolved) {
            valueCache?.set(detailCacheKey, null);
            return null;
          }
          targetRecord = resolved.record;
          storageMode = resolved.storageMode;
        }
        const warmOverviews = getWarmMemoryCacheValue<{
          overviews: RawDailyOverviewRecord[];
        }>("afr-daily-overviews-v1");
        const latestDateKey =
          warmOverviews?.overviews[0]?.dateKey ??
          warmCorpus.records[0]?.dateKey ??
          targetRecord.dateKey;
        const relatedRecords = selectRelatedFromRecords(
          targetRecord,
          warmCorpus.records
        );
        const payload: SignalDetailPayload = {
          locale,
          storageMode,
          item: resolveLocalizedSignal(targetRecord, locale),
          benchmark: computeSignalBenchmarkStats(
            targetRecord,
            warmCorpus.records
          ),
          relatedItems: relatedRecords.map((rec) =>
            resolveLocalizedSignal(rec, locale)
          ),
          tools: dict.sidebar.tools,
          hubDirectory: getWarmOrLightweightHubDirectory(latestDateKey),
          latestDateKey,
        };
        valueCache?.set(detailCacheKey, payload);
        return payload;
      }

      // 2. 冷启动数据库直查路径：1 次主键点查（或复用前置拦截器请求级缓存）+ 至多 6 条同 category 窄列关联查询
      const db = getDb();
      if (db && hasDatabaseConfigured()) {
        const resolved = await resolveSignalRecordById(targetId);
        if (!resolved) {
          valueCache?.set(detailCacheKey, null);
          return null;
        }

        const targetRecord = resolved.record;
        if (resolved.storageMode === "local-fallback") {
          const localRecords = getLocalRawRecords();
          const hubDirectory = await getSeoHubIndexMemoryOnly();
          const relatedRecords = selectRelatedFromRecords(
            targetRecord,
            localRecords
          );
          const latestDateKey =
            localDataset.overviews[0]?.dateKey ?? targetRecord.dateKey;
          const payload: SignalDetailPayload = {
            locale,
            storageMode: "local-fallback",
            item: resolveLocalizedSignal(targetRecord, locale),
            benchmark: computeSignalBenchmarkStats(targetRecord, localRecords),
            relatedItems: relatedRecords.map((rec) =>
              resolveLocalizedSignal(rec, locale)
            ),
            tools: dict.sidebar.tools,
            hubDirectory,
            latestDateKey,
          };
          valueCache?.set(detailCacheKey, payload);
          return payload;
        }

        let relatedRows: NarrowDbRow[] = [];
        try {
          const queried = await runWithCorpusCache(
            `afr-signal-related-v1:${targetRecord.id}:${locale}`,
            () =>
              db
                .select(buildNarrowLocaleSelect(locale))
                .from(signalItems)
                .where(
                  and(
                    eq(signalItems.category, targetRecord.category),
                    ne(signalItems.id, targetRecord.id)
                  )
                )
                .orderBy(desc(signalItems.dateKey), desc(signalItems.score))
                .limit(6),
            { skipPersistentCache: true }
          );
          relatedRows = queried as NarrowDbRow[];
        } catch {
          relatedRows = [];
        }

        const relatedRecords = relatedRows
          .filter((row) => row.id !== targetRecord.id)
          .slice(0, 6)
          .map((row) => mapNarrowDbRowToRawRecord(row, locale));

        const warmOverviews = getWarmMemoryCacheValue<{
          overviews: RawDailyOverviewRecord[];
        }>("afr-daily-overviews-v1");
        const maxRelatedDate = relatedRecords[0]?.dateKey ?? "";
        const latestDateKey =
          warmOverviews?.overviews[0]?.dateKey ??
          (maxRelatedDate > targetRecord.dateKey
            ? maxRelatedDate
            : targetRecord.dateKey);

        const payload: SignalDetailPayload = {
          locale,
          storageMode: "supabase",
          item: resolveLocalizedSignal(targetRecord, locale),
          benchmark: computeStaticSignalBenchmarkStats(
            targetRecord,
            relatedRecords
          ),
          relatedItems: relatedRecords.map((rec) =>
            resolveLocalizedSignal(rec, locale)
          ),
          tools: dict.sidebar.tools,
          hubDirectory: getWarmOrLightweightHubDirectory(latestDateKey),
          latestDateKey,
        };
        valueCache?.set(detailCacheKey, payload);
        return payload;
      }

      // 3. 离线本地降级路径（无 DB 配置或离线单测）
      const [dates, hubDirectory, corpus] = await Promise.all([
        getAllAvailableDatesMemoryOnly(),
        getSeoHubIndexMemoryOnly(),
        getRecentRawSignalsMemoryOnly(),
      ]);
      const targetRecord = corpus.records.find((rec) => rec.id === targetId);
      if (!targetRecord) {
        valueCache?.set(detailCacheKey, null);
        return null;
      }

      const relatedRecords = selectRelatedFromRecords(
        targetRecord,
        corpus.records
      );
      const latestDateKey =
        dates[0] ?? corpus.records[0]?.dateKey ?? targetRecord.dateKey;
      const payload: SignalDetailPayload = {
        locale,
        storageMode: corpus.storageMode,
        item: resolveLocalizedSignal(targetRecord, locale),
        benchmark: computeSignalBenchmarkStats(targetRecord, corpus.records),
        relatedItems: relatedRecords.map((rec) =>
          resolveLocalizedSignal(rec, locale)
        ),
        tools: dict.sidebar.tools,
        hubDirectory,
        latestDateKey,
      };
      valueCache?.set(detailCacheKey, payload);
      return payload;
    })();

    requestInFlight?.set(inFlightKey, execute);
    try {
      return await execute;
    } finally {
      requestInFlight?.delete(inFlightKey);
    }
  }
);

function trimSignalItemForClient(item: SignalItem, locale: Locale): SignalItem {
  return {
    ...item,
    titleZh: locale === "zh" ? item.titleZh : "",
    titleOrig: item.titleOrig === item.title ? "" : item.titleOrig,
  };
}

/**
 * 裁剪跨 Server-to-Client ("use client") 边界序列化的冗余字段，直接减少 HTML + RSC Flight 的 8KB ISR Write 计费块数：
 * - 移除客户端已通过字典内置的 `tools` 列表；
 * - 专题/信源聚合页不渲染日期选择器，仅保留首条 `latestDate` 供卡片归档锚点比对；
 * - 剥离非中文语种下未被 UI 消费的 `titleZh` 以及与主标题完全重复的 `titleOrig`。
 */
export function trimRadarPayloadForClient(
  payload: RadarPagePayload
): RadarPagePayload {
  const { tools: _omitTools, ...rest } = payload;
  const isHub = Boolean(payload.hub);
  return {
    ...rest,
    availableDates: isHub
      ? payload.availableDates.slice(0, 1)
      : payload.availableDates,
    items: payload.items.map((it) => trimSignalItemForClient(it, payload.locale)),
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
): SignalDetailPayload {
  const { tools: _omitTools, ...rest } = payload;
  return {
    ...rest,
    item: trimSignalItemForClient(payload.item, payload.locale),
    relatedItems: payload.relatedItems
      .slice(0, 4)
      .map((it) => trimSignalItemForClient(it, payload.locale)),
  };
}
