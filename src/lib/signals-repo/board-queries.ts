import type { D1StatementSpec } from "@/db/d1";
import { DEFAULT_LOCALE, type Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import type { DailyOverview, SignalItem } from "@/types/signal";
import { selectBalancedDailyRows } from "./balancing";
import { resolveDailyArchivePayload } from "./daily-queries";
import {
  buildLocalRadarFallbackPayload,
  loadLocalFallbackModule,
} from "./fallback";
import {
  buildNarrowSignalSelectSql,
  mapD1OverviewRow,
  mapNarrowD1RowToRawRecord,
  parseD1HubStatsRows,
  resolveLocalizedSignal,
  resolveLocalizedSummary,
  stampSubThresholdDossiers,
} from "./row-mappers";
import {
  getCorpusRuntimeSnapshot,
  getEffectiveD1,
  isD1Ready,
  readCachedCorpusSnapshotSync,
  runWithMemoryCache,
} from "./runtime-cache";
import {
  ARCHIVE_DATES_LIMIT,
  CORPUS_MEMORY_TTL_MS,
  type D1DailyOverviewRow,
  type D1HubStatRow,
  type NarrowD1SignalRow,
  type RadarPagePayload,
  type RawDailyOverviewRecord,
  type RawSignalRecord,
  type RepoQueryContext,
  WORKER_DAILY_DISPLAY_ITEMS_LIMIT,
  WORKER_DAILY_SCAN_ITEMS_LIMIT,
} from "./types";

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
      const cachedMeta =
        ctx?.corpusSnapshot !== undefined
          ? ctx.corpusSnapshot
          : readCachedCorpusSnapshotSync(ctx);
      const selectCols = buildNarrowSignalSelectSql(locale);
      const activeDateSubquery = requestedDate
        ? `COALESCE((SELECT date_key FROM daily_stats WHERE date_key = ?1 LIMIT 1), (SELECT date_key FROM daily_stats ORDER BY date_key DESC LIMIT 1))`
        : `(SELECT date_key FROM daily_stats ORDER BY date_key DESC LIMIT 1)`;
      const overviewSql = requestedDate
        ? `SELECT * FROM (
             SELECT date_key, scanned_count, selected_count, estimated_read_minutes,
                    summary_note, summary_translations_json, updated_at
             FROM daily_stats
             WHERE date_key = ?1
             LIMIT 1
           )
           UNION ALL
           SELECT * FROM (
             SELECT date_key, scanned_count, selected_count, estimated_read_minutes,
                    summary_note, summary_translations_json, updated_at
             FROM daily_stats
             ORDER BY date_key DESC
             LIMIT 1
           )
           LIMIT 1`
        : `SELECT date_key, scanned_count, selected_count, estimated_read_minutes,
                  summary_note, summary_translations_json, updated_at
           FROM daily_stats
           ORDER BY date_key DESC
           LIMIT 1`;

      const batchStmts: D1StatementSpec[] = [
        {
          sql: overviewSql,
          ...(requestedDate ? { params: [requestedDate] } : {}),
        },
        {
          sql: `SELECT ${selectCols}
                FROM signal_items
                WHERE date_key = ${activeDateSubquery}
                ORDER BY score DESC
                LIMIT ${WORKER_DAILY_SCAN_ITEMS_LIMIT}`,
          ...(requestedDate ? { params: [requestedDate] } : {}),
        },
      ];

      let datesIdx = -1;
      if (!cachedMeta || cachedMeta.availableDates.length === 0) {
        datesIdx = batchStmts.length;
        batchStmts.push({
          sql: `SELECT date_key FROM daily_stats ORDER BY date_key DESC LIMIT ?1`,
          params: [ARCHIVE_DATES_LIMIT],
        });
      }

      let recentRevIdx = -1;
      let allRevIdx = -1;
      if (!isArchiveRoute) {
        recentRevIdx = batchStmts.length;
        batchStmts.push({
          sql: `SELECT ${selectCols}
                FROM signal_items
                WHERE (category = 'revenue' OR metric_type = 'revenue')
                  AND date_key >= date(${activeDateSubquery}, '-7 days')
                  AND date_key != ${activeDateSubquery}
                ORDER BY date_key DESC, score DESC
                LIMIT 60`,
          ...(requestedDate ? { params: [requestedDate] } : {}),
        });
        allRevIdx = batchStmts.length;
        batchStmts.push({
          sql: `SELECT ${selectCols}
                FROM signal_items
                WHERE (category = 'revenue' OR metric_type = 'revenue')
                  AND date_key != ${activeDateSubquery}
                ORDER BY score DESC, date_key DESC
                LIMIT 5`,
          ...(requestedDate ? { params: [requestedDate] } : {}),
        });
      }

      let hubsIdx = -1;
      const hasCachedHubs = Boolean(
        cachedMeta &&
          (cachedMeta.hubDirectory.topics.length > 0 ||
            cachedMeta.hubDirectory.sources.length > 0)
      );
      if (!hasCachedHubs) {
        hubsIdx = batchStmts.length;
        batchStmts.push({
          sql: `SELECT hub_key, kind, slug, signal_count, revenue_count, last_modified_date
                FROM hub_stats
                LIMIT 64`,
        });
      }

      const batchResults = await d1.batch<Record<string, unknown>>(batchStmts);
      const rawOverviewRow = batchResults[0]?.results?.[0] as unknown as
        | D1DailyOverviewRow
        | undefined;
      if (rawOverviewRow) {
        const activeOverview = mapD1OverviewRow(rawOverviewRow);
        const activeDate = activeOverview.dateKey;
        const availableDates =
          datesIdx >= 0
            ? (batchResults[datesIdx]?.results ?? []).map((r) =>
                String((r as { date_key: string }).date_key)
              )
            : [...(cachedMeta?.availableDates ?? [activeDate])];
        if (!availableDates.includes(activeDate)) {
          availableDates.unshift(activeDate);
        }

        const dayItemsRes = batchResults[1];
        const recentRevRes =
          recentRevIdx >= 0 ? batchResults[recentRevIdx] : undefined;
        const allRevRes = allRevIdx >= 0 ? batchResults[allRevIdx] : undefined;
        const hubsRes = hubsIdx >= 0 ? batchResults[hubsIdx] : undefined;

        const balancedRows = selectBalancedDailyRows(
          (dayItemsRes?.results ?? []) as unknown as NarrowD1SignalRow[],
          WORKER_DAILY_DISPLAY_ITEMS_LIMIT
        );
        const rawDayRecords = stampSubThresholdDossiers(
          balancedRows.map((r) => mapNarrowD1RowToRawRecord(r, locale)),
          cachedMeta?.subThresholdDossierIds
        );
        const mappedItems = rawDayRecords.map((rec) =>
          resolveLocalizedSignal(rec, locale)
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

        const hubDirectory = hasCachedHubs
          ? cachedMeta!.hubDirectory
          : (parseD1HubStatsRows(
              (hubsRes?.results ?? []) as unknown as D1HubStatRow[]
            ) ?? { topics: [], sources: [] });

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
    const cachedMeta =
      ctx?.corpusSnapshot !== undefined
        ? ctx.corpusSnapshot
        : readCachedCorpusSnapshotSync(ctx);
    const sub8Set = cachedMeta?.subThresholdDossierIds
      ? new Set(cachedMeta.subThresholdDossierIds)
      : null;
    const selectCols = buildNarrowSignalSelectSql(locale);
    const chunkSize = 85;
    const stmts: D1StatementSpec[] = [];
    for (let i = 0; i < uniqueIds.length; i += chunkSize) {
      const slice = uniqueIds.slice(i, i + chunkSize);
      const placeholders = slice.map((_, idx) => `?${idx + 1}`).join(", ");
      stmts.push({
        sql: `SELECT ${selectCols}
              FROM signal_items
              WHERE id IN (${placeholders})`,
        params: slice,
      });
    }
    const maxBatchStmts = 35;
    for (let i = 0; i < stmts.length; i += maxBatchStmts) {
      const batchRes = await d1.batch<NarrowD1SignalRow>(
        stmts.slice(i, i + maxBatchStmts)
      );
      for (const res of batchRes) {
        for (const row of res.results) {
          const rec = mapNarrowD1RowToRawRecord(row, locale, {
            computeFallbackTopics: true,
          });
          if (sub8Set?.has(rec.id)) {
            rec.hasDossier = true;
          }
          out[rec.id] = rec;
        }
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
