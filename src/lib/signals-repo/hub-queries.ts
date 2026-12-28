import type { Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import {
  CORPUS_RUNTIME_SNAPSHOT_KEY,
  parseCorpusRuntimeSnapshot,
} from "@/lib/corpus-meta";
import {
  getSourceCopy,
  getTopicCopy,
  type TopicSlug,
} from "@/lib/seo-taxonomy";
import type { SourcePlatform } from "@/types/signal";
import {
  aggregateHubDirectoryFromLocalRecords,
  loadLocalFallbackModule,
} from "./fallback";
import {
  buildNarrowSignalSelectSql,
  mapNarrowD1RowToRawRecord,
  parseD1HubStatsRows,
  resolveLocalizedSignal,
  stampSubThresholdDossiers,
} from "./row-mappers";
import {
  getCorpusRuntimeSnapshot,
  getEffectiveD1,
  isD1Ready,
  readCachedCorpusSnapshotSync,
  runWithMemoryCache,
  writeCachedCorpusSnapshotSync,
} from "./runtime-cache";
import {
  ARCHIVE_DATES_LIMIT,
  CORPUS_MEMORY_TTL_MS,
  type D1HubStatRow,
  HUB_DISPLAY_ITEMS_LIMIT,
  type HubDirectory,
  type NarrowD1SignalRow,
  type RadarPagePayload,
  type RadarStorageMode,
  type RawSignalRecord,
  type RepoQueryContext,
} from "./types";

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
        matchedRows = (rowsRes?.results ??
          []) as unknown as NarrowD1SignalRow[];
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

      const matchedRecords = stampSubThresholdDossiers(
        matchedRows.map((r) => mapNarrowD1RowToRawRecord(r, locale)),
        loadedMeta?.subThresholdDossierIds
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
        matchedRows = (rowsRes?.results ??
          []) as unknown as NarrowD1SignalRow[];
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

      const matchedRecords = stampSubThresholdDossiers(
        matchedRows.map((r) => mapNarrowD1RowToRawRecord(r, locale)),
        loadedMeta?.subThresholdDossierIds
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
