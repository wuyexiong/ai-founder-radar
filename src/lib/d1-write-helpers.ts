import {
  D1_MAX_BATCH_STATEMENTS,
  type D1Executor,
  type D1StatementSpec,
} from "@/db/d1";
import {
  buildSitemapShardSummaryFromDates,
  computeCorpusAvgScoreFromBuckets,
  CORPUS_RUNTIME_SNAPSHOT_KEY,
  type CorpusHubSourceStat,
  type CorpusHubTopicStat,
  type CorpusRuntimeSnapshot,
  DEFAULT_CORPUS_SITEMAP_SHARD_SIZE,
} from "@/lib/corpus-meta";
import { buildSignalFtsColumns } from "@/lib/fts";
import {
  isValidSourcePlatform,
  isValidTopicSlug,
  matchCanonicalTopics,
  type TopicSlug,
} from "@/lib/seo-taxonomy";
import { buildSignalSeoSlug } from "@/lib/utils";
import type {
  MetricType,
  SignalCategory,
  SignalDossierRecord,
  SignalTranslations,
  SourcePlatform,
} from "@/types/signal";

export interface D1SignalWriteRecord {
  id: string;
  dateKey: string;
  titleZh: string;
  titleOrig: string;
  category: SignalCategory | string;
  whatItIs: string;
  businessSignal: string;
  indieTakeaway: string;
  metricsBadge: string;
  metricType: MetricType | string;
  tags: readonly string[];
  topics?: readonly string[];
  seoSlug?: string;
  translations?: SignalTranslations | null;
  score: number;
  isTopPick: boolean;
  sourcePlatform: SourcePlatform | string;
  sourceSublabel: string;
  sourceUrl: string;
  publishedAt: string | Date;
  createdAt?: string | Date;
}

export function toUtcIsoString(
  input: Date | string | null | undefined,
  fallbackNow = true
): string | null {
  if (input === null || input === undefined || input === "") {
    return fallbackNow ? new Date().toISOString() : null;
  }
  if (input instanceof Date) {
    return Number.isNaN(input.getTime())
      ? fallbackNow
        ? new Date().toISOString()
        : null
      : input.toISOString();
  }
  const trimmed = String(input).trim();
  if (!trimmed) {
    return fallbackNow ? new Date().toISOString() : null;
  }
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString();
  }
  return trimmed;
}

export function normalizeSignalWriteMetadata(record: D1SignalWriteRecord): {
  tags: string[];
  topics: TopicSlug[];
  seoSlug: string;
  translations: SignalTranslations;
  publishedAtIso: string;
  createdAtIso: string;
} {
  const tags = Array.isArray(record.tags)
    ? record.tags.filter((t): t is string => typeof t === "string")
    : [];
  const translations: SignalTranslations =
    record.translations && typeof record.translations === "object"
      ? record.translations
      : {};

  const validPersistedTopics = Array.isArray(record.topics)
    ? record.topics.filter((t): t is TopicSlug => isValidTopicSlug(t))
    : [];
  const topics =
    validPersistedTopics.length > 0
      ? Array.from(new Set(validPersistedTopics))
      : matchCanonicalTopics({
          titleZh: record.titleZh,
          titleOrig: record.titleOrig,
          whatItIs: record.whatItIs,
          businessSignal: record.businessSignal,
          indieTakeaway: record.indieTakeaway,
          tags,
          sourcePlatform: record.sourcePlatform as SourcePlatform,
          sourceSublabel: record.sourceSublabel,
          translations,
        });

  const trimmedSlug = record.seoSlug?.trim();
  const seoSlug =
    trimmedSlug && trimmedSlug.includes(record.id)
      ? trimmedSlug
      : buildSignalSeoSlug({
          id: record.id,
          enTitle: translations.en?.title,
          titleOrig: record.titleOrig,
          metricsBadge:
            translations.en?.metricsBadge || record.metricsBadge,
        });

  const publishedAtIso =
    toUtcIsoString(record.publishedAt, true) ?? new Date().toISOString();
  const createdAtIso =
    toUtcIsoString(record.createdAt, true) ?? publishedAtIso;

  return {
    tags,
    topics,
    seoSlug,
    translations,
    publishedAtIso,
    createdAtIso,
  };
}

/**
 * Builds an atomic group of parameterized statements for a single signal item:
 * - Upserts `signal_items` IN-PLACE (`ON CONFLICT(id)` or `ON CONFLICT(source_url)`) so `rowid` never changes;
 * - Syncs `signal_topics` by indexed `signal_id`;
 * - Syncs `signal_fts` strictly by O(1) integer `rowid` (`WHERE rowid = (SELECT rowid ...)`),
 *   preventing full-table scans on `UNINDEXED` `signal_id` and `SQLITE_CORRUPT_VTAB`.
 */
function stripNul(val: string | null | undefined): string {
  return typeof val === "string" ? val.replace(/\u0000/g, "") : "";
}

function stripNulDeep<T>(value: T): T {
  if (typeof value === "string") {
    return (value.includes("\u0000") ? value.replace(/\u0000/g, "") : value) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripNulDeep(item)) as unknown as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[stripNul(k)] = stripNulDeep(v);
    }
    return out as T;
  }
  return value;
}

export function buildSignalUpsertStatements(
  rawRecord: D1SignalWriteRecord,
  conflictTarget: "id" | "source_url" = "source_url"
): D1StatementSpec[] {
  const record: D1SignalWriteRecord = {
    ...rawRecord,
    id: stripNul(rawRecord.id),
    dateKey: stripNul(rawRecord.dateKey),
    titleZh: stripNul(rawRecord.titleZh),
    titleOrig: stripNul(rawRecord.titleOrig),
    category: stripNul(String(rawRecord.category)),
    whatItIs: stripNul(rawRecord.whatItIs),
    businessSignal: stripNul(rawRecord.businessSignal),
    indieTakeaway: stripNul(rawRecord.indieTakeaway),
    metricsBadge: stripNul(rawRecord.metricsBadge),
    metricType: stripNul(String(rawRecord.metricType)),
    tags: Array.isArray(rawRecord.tags)
      ? rawRecord.tags.map((t) => stripNul(String(t)))
      : [],
    ...(rawRecord.topics
      ? { topics: rawRecord.topics.map((t) => stripNul(String(t))) }
      : {}),
    ...(rawRecord.seoSlug !== undefined
      ? { seoSlug: stripNul(rawRecord.seoSlug) }
      : {}),
    ...(rawRecord.translations
      ? { translations: stripNulDeep(rawRecord.translations) }
      : {}),
    sourcePlatform: stripNul(String(rawRecord.sourcePlatform)),
    sourceSublabel: stripNul(rawRecord.sourceSublabel),
    sourceUrl: stripNul(rawRecord.sourceUrl),
  };
  const meta = normalizeSignalWriteMetadata(record);
  const fts = buildSignalFtsColumns({
    titleZh: record.titleZh,
    titleOrig: record.titleOrig,
    whatItIs: record.whatItIs,
    businessSignal: record.businessSignal,
    indieTakeaway: record.indieTakeaway,
    metricsBadge: record.metricsBadge,
    sourceSublabel: record.sourceSublabel,
    tags: meta.tags,
    translations: meta.translations,
    sourceUrl: record.sourceUrl,
    productUrl: meta.translations._meta?.productUrl,
  });

  const tagsJson = JSON.stringify(meta.tags);
  const topicsJson = JSON.stringify(meta.topics);
  const translationsJson = JSON.stringify(meta.translations);

  const upsertSql =
    conflictTarget === "id"
      ? `INSERT INTO signal_items (
          id, date_key, title_zh, title_orig, category, what_it_is, business_signal,
          indie_takeaway, metrics_badge, metric_type, tags_json, topics_json, seo_slug,
          translations_json, score, is_top_pick, source_platform, source_sublabel,
          source_url, published_at, created_at
        ) VALUES (
          ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21
        )
        ON CONFLICT(id) DO UPDATE SET
          date_key = excluded.date_key,
          title_zh = excluded.title_zh,
          title_orig = excluded.title_orig,
          category = excluded.category,
          what_it_is = excluded.what_it_is,
          business_signal = excluded.business_signal,
          indie_takeaway = excluded.indie_takeaway,
          metrics_badge = excluded.metrics_badge,
          metric_type = excluded.metric_type,
          tags_json = excluded.tags_json,
          topics_json = excluded.topics_json,
          seo_slug = excluded.seo_slug,
          translations_json = excluded.translations_json,
          score = excluded.score,
          is_top_pick = excluded.is_top_pick,
          source_platform = excluded.source_platform,
          source_sublabel = excluded.source_sublabel,
          source_url = excluded.source_url,
          published_at = excluded.published_at`
      : `INSERT INTO signal_items (
          id, date_key, title_zh, title_orig, category, what_it_is, business_signal,
          indie_takeaway, metrics_badge, metric_type, tags_json, topics_json, seo_slug,
          translations_json, score, is_top_pick, source_platform, source_sublabel,
          source_url, published_at, created_at
        ) VALUES (
          ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21
        )
        ON CONFLICT(source_url) DO UPDATE SET
          title_zh = excluded.title_zh,
          title_orig = excluded.title_orig,
          category = excluded.category,
          what_it_is = excluded.what_it_is,
          business_signal = excluded.business_signal,
          indie_takeaway = excluded.indie_takeaway,
          metrics_badge = excluded.metrics_badge,
          metric_type = excluded.metric_type,
          tags_json = excluded.tags_json,
          topics_json = excluded.topics_json,
          seo_slug = CASE
            WHEN signal_items.id = excluded.id THEN excluded.seo_slug
            ELSE replace(excluded.seo_slug, excluded.id, signal_items.id)
          END,
          translations_json = excluded.translations_json,
          score = excluded.score,
          is_top_pick = excluded.is_top_pick,
          source_sublabel = excluded.source_sublabel`;

  const lookupCol = conflictTarget === "id" ? "id" : "source_url";
  const lookupVal = conflictTarget === "id" ? record.id : record.sourceUrl;

  const statements: D1StatementSpec[] = [
    {
      sql: upsertSql,
      params: [
        record.id,
        record.dateKey,
        record.titleZh,
        record.titleOrig,
        record.category,
        record.whatItIs,
        record.businessSignal,
        record.indieTakeaway,
        record.metricsBadge,
        record.metricType,
        tagsJson,
        topicsJson,
        meta.seoSlug,
        translationsJson,
        record.score,
        record.isTopPick ? 1 : 0,
        record.sourcePlatform,
        record.sourceSublabel || "",
        record.sourceUrl,
        meta.publishedAtIso,
        meta.createdAtIso,
      ],
    },
    {
      sql: `DELETE FROM signal_topics WHERE signal_id = (SELECT id FROM signal_items WHERE ${lookupCol} = ?1)`,
      params: [lookupVal],
    },
  ];

  for (const topic of meta.topics) {
    statements.push({
      sql: `INSERT OR IGNORE INTO signal_topics (topic_slug, date_key, score, signal_id)
            SELECT ?1, date_key, score, id FROM signal_items WHERE ${lookupCol} = ?2`,
      params: [topic, lookupVal],
    });
  }

  statements.push(
    {
      sql: `DELETE FROM signal_fts WHERE rowid = (SELECT rowid FROM signal_items WHERE ${lookupCol} = ?1)`,
      params: [lookupVal],
    },
    {
      sql: `INSERT INTO signal_fts (
              rowid, signal_id, title_zh, title_orig, what_it_is, business_signal,
              indie_takeaway, metrics_badge, source_sublabel, tags_text,
              en_text, zh_tw_text, ja_text, cjk_bigrams
            )
            SELECT
              rowid, id, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13
            FROM signal_items
            WHERE ${lookupCol} = ?1`,
      params: [
        lookupVal,
        fts.titleZh,
        fts.titleOrig,
        fts.whatItIs,
        fts.businessSignal,
        fts.indieTakeaway,
        fts.metricsBadge,
        fts.sourceSublabel,
        fts.tagsText,
        fts.enText,
        fts.zhTwText,
        fts.jaText,
        fts.cjkBigrams,
      ],
    }
  );

  return statements;
}

/**
 * Executes groups of statements without ever splitting an atomic record group across two D1 batches,
 * strictly enforcing `<= 40` statements per batch.
 */
export async function executeGroupedStatementsInBatches(
  d1: D1Executor,
  statementGroups: readonly (readonly D1StatementSpec[])[],
  maxStatementsPerBatch = D1_MAX_BATCH_STATEMENTS
): Promise<void> {
  let pending: D1StatementSpec[] = [];

  for (const group of statementGroups) {
    if (group.length === 0) continue;
    if (
      pending.length > 0 &&
      pending.length + group.length > maxStatementsPerBatch
    ) {
      await d1.batch(pending);
      pending = [];
    }
    pending.push(...group);
    if (pending.length >= maxStatementsPerBatch) {
      await d1.batch(pending);
      pending = [];
    }
  }

  if (pending.length > 0) {
    await d1.batch(pending);
  }
}

/**
 * Recomputes `hub_stats` directly inside SQLite/D1 via 2 pure SQL `GROUP BY` upserts
 * (zero full-table network fetches back to Node).
 */
export function buildHubStatsRefreshStatements(
  nowIso = new Date().toISOString()
): D1StatementSpec[] {
  return [
    {
      sql: `INSERT INTO hub_stats (
              hub_key, kind, slug, signal_count, revenue_count, last_modified_date, updated_at
            )
            SELECT
              'source:' || source_platform AS hub_key,
              'source' AS kind,
              source_platform AS slug,
              COUNT(*) AS signal_count,
              SUM(CASE WHEN category = 'revenue' OR metric_type = 'revenue' THEN 1 ELSE 0 END) AS revenue_count,
              COALESCE(MAX(date_key), '') AS last_modified_date,
              ?1 AS updated_at
            FROM signal_items
            GROUP BY source_platform
            ON CONFLICT(hub_key) DO UPDATE SET
              kind = excluded.kind,
              slug = excluded.slug,
              signal_count = excluded.signal_count,
              revenue_count = excluded.revenue_count,
              last_modified_date = excluded.last_modified_date,
              updated_at = excluded.updated_at`,
      params: [nowIso],
    },
    {
      sql: `INSERT INTO hub_stats (
              hub_key, kind, slug, signal_count, revenue_count, last_modified_date, updated_at
            )
            SELECT
              'topic:' || st.topic_slug AS hub_key,
              'topic' AS kind,
              st.topic_slug AS slug,
              COUNT(*) AS signal_count,
              SUM(CASE WHEN s.category = 'revenue' OR s.metric_type = 'revenue' THEN 1 ELSE 0 END) AS revenue_count,
              COALESCE(MAX(s.date_key), '') AS last_modified_date,
              ?1 AS updated_at
            FROM signal_topics st
            JOIN signal_items s ON s.id = st.signal_id
            GROUP BY st.topic_slug
            ON CONFLICT(hub_key) DO UPDATE SET
              kind = excluded.kind,
              slug = excluded.slug,
              signal_count = excluded.signal_count,
              revenue_count = excluded.revenue_count,
              last_modified_date = excluded.last_modified_date,
              updated_at = excluded.updated_at`,
      params: [nowIso],
    },
    {
      sql: `DELETE FROM hub_stats WHERE updated_at < ?1`,
      params: [nowIso],
    },
  ];
}

/**
 * Offline aggregator that builds and persists the single-row `corpus_meta` (`runtime_snapshot`) JSON.
 * Eliminates runtime O(N) full-index percentile scans, 40-row `hub_stats` temp-sort reads,
 * and 6x-amplified sitemap window-function CTEs on Worker SSR.
 */
export async function refreshCorpusRuntimeSnapshot(
  d1: D1Executor,
  options?: {
    nowIso?: string;
    archiveDatesLimit?: number;
    sitemapLimit?: number;
    shardSize?: number;
  }
): Promise<CorpusRuntimeSnapshot> {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const archiveDatesLimit = Math.max(1, options?.archiveDatesLimit ?? 365);
  const sitemapLimit = Math.max(1, options?.sitemapLimit ?? 5000);
  const shardSize = Math.max(
    1,
    options?.shardSize ?? DEFAULT_CORPUS_SITEMAP_SHARD_SIZE
  );

  // Collapse score histogram + per-source counts/revenue/lastmod/avg into ONE pass over `signal_items`
  // (eliminating a redundant full-table `GROUP BY source_platform` scan on every offline refresh).
  const [
    sourceScoreRes,
    datesRes,
    hubsRes,
    sitemapDatesRes,
    topicAvgRes,
  ] = await d1.batch<Record<string, unknown>>([
    {
      sql: `SELECT
              source_platform,
              score,
              COUNT(*) AS cnt,
              SUM(CASE WHEN category = 'revenue' OR metric_type = 'revenue' THEN 1 ELSE 0 END) AS rev_cnt,
              COALESCE(MAX(date_key), '') AS max_date
            FROM signal_items
            GROUP BY source_platform, score`,
    },
    {
      sql: `SELECT date_key FROM daily_stats ORDER BY date_key DESC LIMIT ?1`,
      params: [archiveDatesLimit],
    },
    {
      sql: `SELECT hub_key, kind, slug, signal_count, revenue_count, last_modified_date
            FROM hub_stats
            WHERE kind = 'topic'
            LIMIT 64`,
    },
    {
      sql: `SELECT date_key, score
            FROM signal_items
            WHERE score >= 8.0 AND seo_slug != ''
            ORDER BY date_key DESC, score DESC
            LIMIT ?1`,
      params: [sitemapLimit],
    },
    {
      sql: `SELECT topic_slug AS slug, ROUND(AVG(score), 1) AS avg_score
            FROM signal_topics
            GROUP BY topic_slug`,
    },
  ]);

  const topicAvgMap = new Map<string, number>();
  for (const r of topicAvgRes?.results ?? []) {
    const avg = Number(r.avg_score);
    if (Number.isFinite(avg) && avg > 0) {
      topicAvgMap.set(String(r.slug ?? ""), Math.round(avg * 10) / 10);
    }
  }

  const scoreBuckets: Record<string, number> = {};
  let corpusSize = 0;
  const sourceAggMap = new Map<
    string,
    { count: number; revenueCount: number; lastModifiedDate: string; scoreSum: number }
  >();

  for (const row of sourceScoreRes?.results ?? []) {
    const scoreNum = Number(row.score);
    const cnt = Math.floor(Number(row.cnt ?? 0));
    const revCnt = Math.max(0, Math.floor(Number(row.rev_cnt ?? 0)));
    const maxDate = String(row.max_date ?? "");
    const platform = String(row.source_platform ?? "");

    if (Number.isFinite(scoreNum) && Number.isFinite(cnt) && cnt > 0) {
      const key = String(scoreNum);
      scoreBuckets[key] = (scoreBuckets[key] ?? 0) + cnt;
      corpusSize += cnt;

      if (isValidSourcePlatform(platform)) {
        const prev = sourceAggMap.get(platform);
        if (prev) {
          prev.count += cnt;
          prev.revenueCount += revCnt;
          prev.scoreSum += scoreNum * cnt;
          if (maxDate > prev.lastModifiedDate) {
            prev.lastModifiedDate = maxDate;
          }
        } else {
          sourceAggMap.set(platform, {
            count: cnt,
            revenueCount: revCnt,
            lastModifiedDate: maxDate,
            scoreSum: scoreNum * cnt,
          });
        }
      }
    }
  }
  const corpusAvgScore = computeCorpusAvgScoreFromBuckets(scoreBuckets);

  const availableDates = (datesRes?.results ?? [])
    .map((r) => String(r.date_key ?? "").trim())
    .filter(Boolean);

  const topics: CorpusHubTopicStat[] = [];
  for (const r of hubsRes?.results ?? []) {
    const count = Math.floor(Number(r.signal_count ?? 0));
    if (!Number.isFinite(count) || count <= 0) continue;
    const revenueCount = Math.max(0, Math.floor(Number(r.revenue_count ?? 0)));
    const lastModifiedDate = String(r.last_modified_date ?? "");
    const slug = String(r.slug ?? "");
    if (isValidTopicSlug(slug)) {
      const avgScore = topicAvgMap.get(slug);
      topics.push({
        slug,
        count,
        revenueCount,
        lastModifiedDate,
        ...(avgScore !== undefined ? { avgScore } : {}),
      });
    }
  }

  const sources: CorpusHubSourceStat[] = [];
  for (const [platform, agg] of sourceAggMap.entries()) {
    if (!isValidSourcePlatform(platform) || agg.count <= 0) continue;
    const avgScore = Math.round((agg.scoreSum / agg.count) * 10) / 10;
    sources.push({
      platform,
      count: agg.count,
      revenueCount: agg.revenueCount,
      lastModifiedDate: agg.lastModifiedDate,
      ...(Number.isFinite(avgScore) && avgScore > 0 ? { avgScore } : {}),
    });
  }

  topics.sort((a, b) => b.count - a.count);
  sources.sort((a, b) => b.count - a.count);

  const indexableDateScoreRows = (sitemapDatesRes?.results ?? []).map((r) => ({
    dateKey: String(r.date_key ?? ""),
    score: Number(r.score ?? 8.0),
  }));
  const subThresholdDossierIds: string[] = [];
  try {
    const sub8DossierRes = await d1.query<{
      id: string;
      date_key: string;
      score: number;
    }>(
      `SELECT s.id, s.date_key, s.score
       FROM signal_dossiers d
       CROSS JOIN signal_items s ON s.id = d.signal_id
       WHERE s.score < 8.0 AND s.seo_slug != ''
       ORDER BY d.updated_at DESC
       LIMIT 1000`
    );
    if (sub8DossierRes.results.length > 0) {
      for (const row of sub8DossierRes.results) {
        const sid = String(row.id ?? "").trim();
        if (sid) subThresholdDossierIds.push(sid);
        indexableDateScoreRows.push({
          dateKey: String(row.date_key ?? ""),
          score: Number(row.score ?? 0),
        });
      }
      indexableDateScoreRows.sort(
        (a, b) => b.dateKey.localeCompare(a.dateKey) || b.score - a.score
      );
      if (indexableDateScoreRows.length > sitemapLimit) {
        indexableDateScoreRows.length = sitemapLimit;
      }
    }
  } catch {
    // Gracefully tolerate unmigrated DBs without `signal_dossiers`
  }

  const orderedIndexableDates = indexableDateScoreRows.map((r) => r.dateKey);
  const sitemapShardSummary = buildSitemapShardSummaryFromDates(
    orderedIndexableDates,
    shardSize
  );

  const snapshot: CorpusRuntimeSnapshot = {
    version: 1,
    updatedAt: nowIso,
    corpusSize,
    scoreBuckets,
    ...(corpusAvgScore !== undefined ? { corpusAvgScore } : {}),
    latestDateKey: availableDates[0] ?? orderedIndexableDates[0] ?? "",
    availableDates,
    hubDirectory: { topics, sources },
    sitemapShardSummary,
    ...(subThresholdDossierIds.length > 0 ? { subThresholdDossierIds } : {}),
  };

  await d1.run(
    `INSERT INTO corpus_meta (meta_key, payload_json, updated_at)
     VALUES (?1, ?2, ?3)
     ON CONFLICT(meta_key) DO UPDATE SET
       payload_json = excluded.payload_json,
       updated_at = excluded.updated_at`,
    [CORPUS_RUNTIME_SNAPSHOT_KEY, JSON.stringify(snapshot), nowIso]
  );

  return snapshot;
}

/**
 * Builds an O(1) upsert statement for `signal_dossiers` (`ON CONFLICT(signal_id) DO UPDATE`),
 * keeping `signal_items.rowid` and `signal_fts` completely untouched.
 */
export function buildSignalDossierUpsertStatement(
  record: SignalDossierRecord
): D1StatementSpec {
  const updatedAt = toUtcIsoString(record.updatedAt, true) ?? new Date().toISOString();
  const sourceVersion =
    typeof record.sourceVersion === "number" && Number.isFinite(record.sourceVersion)
      ? Math.max(1, Math.floor(record.sourceVersion))
      : 1;

  return {
    sql: `INSERT INTO signal_dossiers (
            signal_id,
            dossier_zh_json,
            dossier_en_json,
            dossier_ja_json,
            dossier_zh_tw_json,
            metrics_json,
            source_version,
            updated_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
          ON CONFLICT(signal_id) DO UPDATE SET
            dossier_zh_json = excluded.dossier_zh_json,
            dossier_en_json = excluded.dossier_en_json,
            dossier_ja_json = excluded.dossier_ja_json,
            dossier_zh_tw_json = excluded.dossier_zh_tw_json,
            metrics_json = excluded.metrics_json,
            source_version = excluded.source_version,
            updated_at = excluded.updated_at`,
    params: [
      record.signalId,
      JSON.stringify(record.zh),
      JSON.stringify(record.en),
      JSON.stringify(record.ja),
      JSON.stringify(record["zh-TW"]),
      JSON.stringify(record.metrics),
      sourceVersion,
      updatedAt,
    ],
  };
}

export async function upsertSignalDossiersInBatches(
  d1: D1Executor,
  records: readonly SignalDossierRecord[],
  maxStatementsPerBatch = Math.min(20, D1_MAX_BATCH_STATEMENTS)
): Promise<{ written: number; skippedMissingTable: boolean }> {
  if (records.length === 0) {
    return { written: 0, skippedMissingTable: false };
  }
  const stmts = records.map((r) => buildSignalDossierUpsertStatement(r));
  const limit = Math.max(1, Math.min(D1_MAX_BATCH_STATEMENTS, maxStatementsPerBatch));
  let written = 0;

  for (let i = 0; i < stmts.length; i += limit) {
    const chunk = stmts.slice(i, i + limit);
    try {
      await d1.batch(chunk);
      written += chunk.length;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/no such table:\s*signal_dossiers/i.test(msg)) {
        return { written, skippedMissingTable: true };
      }
      throw err;
    }
  }

  return { written, skippedMissingTable: false };
}
