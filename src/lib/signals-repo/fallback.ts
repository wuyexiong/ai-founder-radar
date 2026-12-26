import type { Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { INDEXABLE_SIGNAL_MIN_SCORE } from "@/lib/seo";
import {
  matchCanonicalTopics,
  SOURCE_PLATFORMS,
  TOPIC_SLUGS,
  type TopicSlug,
} from "@/lib/seo-taxonomy";
import { computeSignalBenchmarkStats } from "@/lib/signal-intel";
import { toTraditionalTwLight } from "@/lib/zh-tw-light";
import type { SignalCategory, SignalItem, SourcePlatform } from "@/types/signal";
import {
  selectBalancedDailyRows,
  selectWeeklyRevenueLeaders,
} from "./balancing";
import {
  isValidSignalId,
  resolveLocalizedSignal,
  resolveLocalizedSummary,
  resolvePersistedSlug,
} from "./row-mappers";
import {
  type ActiveSourceStat,
  type ActiveTopicStat,
  type HubDirectory,
  type IndexableSignalEntry,
  type RadarPagePayload,
  type RawSignalRecord,
  type SignalDetailPayload,
  SITEMAP_SIGNALS_LIMIT,
  type StoredSignalDossierPayload,
  WORKER_DAILY_DISPLAY_ITEMS_LIMIT,
} from "./types";

let cachedLocalFallbackMod:
  | typeof import("@/lib/local-fallback-dataset")
  | null = null;

export async function loadLocalFallbackModule() {
  if (!cachedLocalFallbackMod) {
    cachedLocalFallbackMod = await import("@/lib/local-fallback-dataset");
  }
  return cachedLocalFallbackMod;
}

export function aggregateHubDirectoryFromLocalRecords(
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

export async function buildLocalRadarFallbackPayload(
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

  if (
    isArchiveRoute &&
    requestedDate &&
    !availableDates.includes(requestedDate)
  ) {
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

function sortRawRecordsForSearch(
  records: RawSignalRecord[]
): RawSignalRecord[] {
  return [...records].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.dateKey.localeCompare(a.dateKey);
  });
}

export async function searchLocalSignalsFallback(params: {
  normalizedQuery: string;
  locale: Locale;
  category?: SignalCategory;
  platform?: SourcePlatform;
  limit: number;
}): Promise<SignalItem[]> {
  const { getLocalRawRecords: loadRecords } = await loadLocalFallbackModule();
  const qLower = params.normalizedQuery.toLowerCase();
  const matchedLocal = sortRawRecordsForSearch(
    loadRecords().filter((rec) =>
      matchesRawRecordSearch(
        rec,
        qLower,
        params.locale,
        params.category,
        params.platform
      )
    )
  ).slice(0, params.limit);

  return matchedLocal.map((rec) => resolveLocalizedSignal(rec, params.locale));
}

export async function getLocalIndexableSignalEntries(
  limit: number
): Promise<IndexableSignalEntry[]> {
  const capped = Math.max(
    1,
    Math.min(SITEMAP_SIGNALS_LIMIT, Math.floor(limit))
  );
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

export async function findLocalRawSignalById(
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

export async function buildLocalSignalDetailFallback(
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
      relatedItems: relatedRecords.map((r) =>
        resolveLocalizedSignal(r, locale)
      ),
      relatedScope: hasTopicPeer ? "topic" : "category",
      primaryTopicSlug,
      ...(storedDossier ? { storedDossier } : {}),
      tools: dict.sidebar.tools,
      hubDirectory: aggregateHubDirectoryFromLocalRecords(localRecords),
      latestDateKey,
    },
  };
}
