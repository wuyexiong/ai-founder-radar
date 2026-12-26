import type { D1ScalarParam } from "@/db/d1";
import type { Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import {
  CORPUS_RUNTIME_SNAPSHOT_KEY,
  parseCorpusRuntimeSnapshot,
} from "@/lib/corpus-meta";
import { selectBalancedDailyRows } from "./balancing";
import { buildLocalRadarFallbackPayload } from "./fallback";
import {
  buildNarrowSignalSelectSql,
  mapD1OverviewRow,
  mapNarrowD1RowToRawRecord,
  resolveLocalizedSignal,
  resolveLocalizedSummary,
} from "./row-mappers";
import {
  getEffectiveD1,
  isD1Ready,
  readCachedCorpusSnapshotSync,
  writeCachedCorpusSnapshotSync,
} from "./runtime-cache";
import {
  type D1DailyOverviewRow,
  type DailyArchiveResolution,
  type HubDirectory,
  type NarrowD1SignalRow,
  type RepoQueryContext,
  WORKER_DAILY_DISPLAY_ITEMS_LIMIT,
  WORKER_DAILY_SCAN_ITEMS_LIMIT,
} from "./types";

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
