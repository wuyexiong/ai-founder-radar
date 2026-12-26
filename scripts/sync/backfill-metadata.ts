import type { D1Executor, D1StatementSpec } from "../../src/db/d1";
import {
  buildHubStatsRefreshStatements,
  buildSignalUpsertStatements,
  executeGroupedStatementsInBatches,
  refreshCorpusRuntimeSnapshot,
} from "../../src/lib/d1-write-helpers";
import {
  matchCanonicalTopics,
  type TopicMatchCandidate,
  type TopicSlug,
} from "../../src/lib/seo-taxonomy";
import { buildSignalSeoSlug } from "../../src/lib/utils";
import type { SignalTranslations, SourcePlatform } from "../../src/types/signal";
import { parseJsonSafe, type D1SignalRow } from "./shared";

export function computePersistedMetadata(
  candidate: TopicMatchCandidate & {
    id: string;
    metricsBadge?: string | null;
  }
): { topics: TopicSlug[]; seoSlug: string } {
  return {
    topics: matchCanonicalTopics(candidate),
    seoSlug: buildSignalSeoSlug({
      id: candidate.id,
      enTitle: candidate.translations?.en?.title,
      titleOrig: candidate.titleOrig,
      metricsBadge:
        candidate.translations?.en?.metricsBadge ?? candidate.metricsBadge,
    }),
  };
}

export async function backfillSignalMetadataAndHubStats(
  d1: D1Executor,
  options?: { fullScan?: boolean; refreshCorpusSnapshot?: boolean }
): Promise<number> {
  const fullScan = Boolean(options?.fullScan);
  const shouldRefreshCorpusSnapshot = options?.refreshCorpusSnapshot ?? true;
  let updatedMetaCount = 0;
  let scannedMetaCount = 0;
  const statementGroups: D1StatementSpec[][] = [];

  if (fullScan) {
    const batchSize = 200;
    for (let offset = 0; ; offset += batchSize) {
      const batchRes = await d1.query<D1SignalRow>(
        `SELECT * FROM signal_items
         ORDER BY date_key DESC, id ASC
         LIMIT ?1 OFFSET ?2`,
        [batchSize, offset]
      );
      const batch = batchRes.results;
      if (batch.length === 0) break;

      for (const row of batch) {
        scannedMetaCount += 1;
        const tags = parseJsonSafe<string[]>(row.tags_json, []);
        const prevTopics = parseJsonSafe<string[]>(row.topics_json, []);
        const translations = parseJsonSafe<SignalTranslations>(
          row.translations_json,
          {}
        );
        const meta = computePersistedMetadata({
          id: row.id,
          titleZh: row.title_zh,
          titleOrig: row.title_orig,
          whatItIs: row.what_it_is,
          businessSignal: row.business_signal,
          indieTakeaway: row.indie_takeaway,
          metricsBadge: row.metrics_badge,
          tags,
          sourcePlatform: row.source_platform as SourcePlatform,
          sourceSublabel: row.source_sublabel,
          translations,
        });
        const prevTopicsSorted = [...prevTopics].sort().join(",");
        const nextTopicsSorted = [...meta.topics].sort().join(",");
        if (
          row.seo_slug !== meta.seoSlug ||
          prevTopicsSorted !== nextTopicsSorted
        ) {
          statementGroups.push(
            buildSignalUpsertStatements(
              {
                id: row.id,
                dateKey: row.date_key,
                titleZh: row.title_zh,
                titleOrig: row.title_orig,
                category: row.category,
                whatItIs: row.what_it_is,
                businessSignal: row.business_signal,
                indieTakeaway: row.indie_takeaway,
                metricsBadge: row.metrics_badge,
                metricType: row.metric_type,
                tags,
                topics: meta.topics,
                seoSlug: meta.seoSlug,
                translations,
                score: Number(row.score),
                isTopPick: Number(row.is_top_pick) !== 0,
                sourcePlatform: row.source_platform,
                sourceSublabel: row.source_sublabel,
                sourceUrl: row.source_url,
                publishedAt: row.published_at,
                createdAt: row.created_at,
              },
              "id"
            )
          );
          updatedMetaCount += 1;
        }
      }

      if (batch.length < batchSize) break;
    }
  } else {
    const missingRes = await d1.query<D1SignalRow>(
      `SELECT * FROM signal_items WHERE seo_slug = '' LIMIT 200`
    );
    for (const row of missingRes.results) {
      scannedMetaCount += 1;
      const tags = parseJsonSafe<string[]>(row.tags_json, []);
      const translations = parseJsonSafe<SignalTranslations>(
        row.translations_json,
        {}
      );
      const meta = computePersistedMetadata({
        id: row.id,
        titleZh: row.title_zh,
        titleOrig: row.title_orig,
        whatItIs: row.what_it_is,
        businessSignal: row.business_signal,
        indieTakeaway: row.indie_takeaway,
        metricsBadge: row.metrics_badge,
        tags,
        sourcePlatform: row.source_platform as SourcePlatform,
        sourceSublabel: row.source_sublabel,
        translations,
      });
      statementGroups.push(
        buildSignalUpsertStatements(
          {
            id: row.id,
            dateKey: row.date_key,
            titleZh: row.title_zh,
            titleOrig: row.title_orig,
            category: row.category,
            whatItIs: row.what_it_is,
            businessSignal: row.business_signal,
            indieTakeaway: row.indie_takeaway,
            metricsBadge: row.metrics_badge,
            metricType: row.metric_type,
            tags,
            topics: meta.topics,
            seoSlug: meta.seoSlug,
            translations,
            score: Number(row.score),
            isTopPick: Number(row.is_top_pick) !== 0,
            sourcePlatform: row.source_platform,
            sourceSublabel: row.source_sublabel,
            sourceUrl: row.source_url,
            publishedAt: row.published_at,
            createdAt: row.created_at,
          },
          "id"
        )
      );
      updatedMetaCount += 1;
    }
  }

  if (statementGroups.length > 0) {
    await executeGroupedStatementsInBatches(d1, statementGroups);
  }

  const hubRefreshStmts = buildHubStatsRefreshStatements();
  await d1.batch(hubRefreshStmts);
  if (shouldRefreshCorpusSnapshot) {
    await refreshCorpusRuntimeSnapshot(d1);
  }

  console.log(
    `🧭 已完成离线元数据与 Hub 预聚合（检查 ${scannedMetaCount} 行 / 更新 ${updatedMetaCount} 行 topics+seo_slug+FTS5，SQL 原地刷新 hub_stats${shouldRefreshCorpusSnapshot ? " + corpus_meta" : ""}）`
  );

  return updatedMetaCount;
}
