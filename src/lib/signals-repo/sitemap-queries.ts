import type { D1Executor } from "@/db/d1";
import { buildSitemapShardSummaryFromDates } from "@/lib/corpus-meta";
import { getLocalIndexableSignalEntries } from "./fallback";
import { isValidSignalId } from "./row-mappers";
import {
  getCorpusRuntimeSnapshot,
  getEffectiveD1,
  isD1Ready,
  runWithMemoryCache,
} from "./runtime-cache";
import {
  type IndexableSignalEntry,
  type RepoQueryContext,
  SITEMAP_SIGNALS_LIMIT,
  type SitemapSignalShardSummary,
} from "./types";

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
          if (
            runtimeSnap &&
            Array.isArray(runtimeSnap.subThresholdDossierIds)
          ) {
            if (runtimeSnap.subThresholdDossierIds.length === 0) {
              sub8Dossiers = [];
            } else {
              sub8Dossiers = [];
              const ids = runtimeSnap.subThresholdDossierIds;
              const chunkSize = 80;
              const subStmts = [];
              for (let i = 0; i < ids.length; i += chunkSize) {
                const slice = ids.slice(i, i + chunkSize);
                const ph = slice.map((_, idx) => `?${idx + 1}`).join(", ");
                subStmts.push({
                  sql: `SELECT id, seo_slug, date_key, score
                        FROM signal_items
                        WHERE id IN (${ph}) AND score < 8.0 AND seo_slug != ''`,
                  params: slice,
                });
              }
              if (subStmts.length > 0) {
                const batchRes = await d1.batch<{
                  id: string;
                  seo_slug: string;
                  date_key: string;
                  score: number;
                }>(subStmts);
                for (const subRes of batchRes) {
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
  const capped = Math.max(
    1,
    Math.min(SITEMAP_SIGNALS_LIMIT, Math.floor(limit))
  );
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
