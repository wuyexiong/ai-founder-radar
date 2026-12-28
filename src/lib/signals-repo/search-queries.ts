import type { D1ScalarParam } from "@/db/d1";
import {
  buildRelaxedFts5MatchQuery,
  buildSafeFts5MatchQuery,
} from "@/lib/fts";
import { createBoundedIpRateLimiter } from "@/lib/rate-limit";
import { isValidSourcePlatform } from "@/lib/seo-taxonomy";
import { searchLocalSignalsFallback } from "./fallback";
import {
  buildNarrowSignalSelectSql,
  isValidSignalCategory,
  mapNarrowD1RowToRawRecord,
  resolveLocalizedSignal,
  stampSubThresholdDossiers,
} from "./row-mappers";
import {
  getEffectiveD1,
  isD1Ready,
  readCachedCorpusSnapshotSync,
} from "./runtime-cache";
import {
  type NarrowD1SignalRow,
  type RepoQueryContext,
  SEARCH_DEFAULT_LIMIT,
  SEARCH_MAX_LIMIT,
  SEARCH_MAX_REQUESTS_PER_WINDOW,
  SEARCH_QUERY_MAX_LENGTH,
  SEARCH_RATE_WINDOW_MS,
  type SearchSignalsParams,
  type SearchSignalsResult,
} from "./types";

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

      const cachedMeta =
        ctx?.corpusSnapshot !== undefined
          ? ctx.corpusSnapshot
          : readCachedCorpusSnapshotSync(ctx);
      const rawRecords = stampSubThresholdDossiers(
        sqlRes.results.map((row) =>
          mapNarrowD1RowToRawRecord(row, params.locale)
        ),
        cachedMeta?.subThresholdDossierIds
      );
      const items = rawRecords.map((rec) =>
        resolveLocalizedSignal(rec, params.locale)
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
      const items = await searchLocalSignalsFallback({
        normalizedQuery,
        locale: params.locale,
        category,
        platform,
        limit,
      });
      return {
        storageMode: "local-fallback",
        items,
        degraded: true,
      };
    }
  }

  const items = await searchLocalSignalsFallback({
    normalizedQuery,
    locale: params.locale,
    category,
    platform,
    limit,
  });

  return {
    storageMode: "local-fallback",
    items,
  };
}
