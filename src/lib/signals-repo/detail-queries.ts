import type { D1ScalarParam } from "@/db/d1";
import type { Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import {
  computeScorePercentileFromSnapshot,
  CORPUS_RUNTIME_SNAPSHOT_KEY,
  estimateFallbackScorePercentile,
  parseCorpusRuntimeSnapshot,
} from "@/lib/corpus-meta";
import type { TopicSlug } from "@/lib/seo-taxonomy";
import type { SignalBenchmarkStats } from "@/lib/signal-intel";
import { extractCanonicalSignalId } from "@/lib/utils";
import type {
  LocalizedSignalDossier,
  SignalDossierMetrics,
} from "@/types/signal";
import {
  buildLocalSignalDetailFallback,
  findLocalRawSignalById,
} from "./fallback";
import { rankSimilarPeerRecords } from "./peer-ranking";
import {
  buildNarrowSignalSelectSql,
  mapNarrowD1RowToRawRecord,
  resolveLocalizedSignal,
  resolvePersistedSlug,
  safeParseJson,
} from "./row-mappers";
import {
  consumePreloadedSignalDetail,
  getEffectiveD1,
  isD1Ready,
  markDossierTableMissing,
  peekCachedCanonicalSignalSlug,
  readCachedCorpusSnapshotSync,
  rememberCanonicalSignalSlug,
  shouldQueryDossierTable,
  writeCachedCorpusSnapshotSync,
} from "./runtime-cache";
import type {
  HubDirectory,
  NarrowD1SignalRow,
  RepoQueryContext,
  ResolvedSignalSlug,
  SignalDetailPayload,
  SignalDetailResolution,
  SignalSlugLookupResult,
  StoredSignalDossierPayload,
} from "./types";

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

  const preloaded = consumePreloadedSignalDetail(locale, decoded, ctx);
  if (preloaded) {
    return preloaded;
  }

  const d1 = getEffectiveD1(ctx);
  const dict = getDictionary(locale);

  if (d1 && isD1Ready(ctx)) {
    try {
      const selectCols = buildNarrowSignalSelectSql(locale);
      const selectColsAliased = buildNarrowSignalSelectSql(locale, "s");
      const cachedMeta = readCachedCorpusSnapshotSync(ctx);
      const shouldQueryDossier = shouldQueryDossierTable(ctx);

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
            sql: `SELECT 1 AS peer_src, ${selectColsAliased}
                  FROM (
                    SELECT s.*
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
                    LIMIT 6
                  ) s
                  UNION ALL
                  SELECT 2 AS peer_src, ${selectColsAliased}
                  FROM (
                    SELECT s.*
                    FROM signal_items s
                    WHERE s.source_platform = (SELECT source_platform FROM signal_items WHERE id = ?1)
                      AND s.id != ?1
                    ORDER BY s.date_key DESC, s.score DESC
                    LIMIT 4
                  ) s
                  UNION ALL
                  SELECT 3 AS peer_src, ${selectColsAliased}
                  FROM (
                    SELECT s.*
                    FROM signal_items s
                    WHERE s.category = (SELECT category FROM signal_items WHERE id = ?1)
                      AND s.id != ?1
                    ORDER BY s.date_key DESC, s.score DESC
                    LIMIT 4
                  ) s
                  LIMIT 14`,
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
          markDossierTableMissing(ctx);
          batchSpec = buildDetailBatch(false);
          batchResults = await d1.batch<Record<string, unknown>>(
            batchSpec.stmts
          );
        } else {
          throw batchErr;
        }
      }

      const targetRes = batchResults[0];
      const peersRes = batchResults[1];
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

      const rawPeerRows = (peersRes?.results ?? []) as unknown as Array<
        NarrowD1SignalRow & { peer_src?: number }
      >;
      const topicPeerCount = rawPeerRows.filter(
        (r) => Number(r.peer_src ?? 1) === 1
      ).length;
      const relatedScope: "topic" | "category" =
        topicPeerCount >= 2 ? "topic" : "category";

      const allCandidateRecords = rawPeerRows.map((r) =>
        mapNarrowD1RowToRawRecord(r, locale, { computeFallbackTopics: true })
      );
      const relatedRecords = rankSimilarPeerRecords(
        targetRecord,
        allCandidateRecords,
        6
      );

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
