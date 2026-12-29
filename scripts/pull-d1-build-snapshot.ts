import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { config } from "dotenv";
import type { D1Executor, D1StatementSpec } from "../src/db/d1";
import { resolveCliD1Executor } from "../src/db/d1-cli";
import { isValidLocale } from "../src/i18n/config";
import {
  type ApprovedSubmissionSnapshotItem,
  BUILD_SNAPSHOT_PATH,
  buildFallbackSnapshotFromLocalDataset,
  type BuildSnapshotData,
  type InProgressWeekSummary,
} from "../src/lib/build-snapshot";
import {
  CORPUS_RUNTIME_SNAPSHOT_KEY,
  parseCorpusRuntimeSnapshot,
} from "../src/lib/corpus-meta";
import type { LlmsDossierSummary } from "../src/lib/feeds";
import {
  getIsoWeekInfo,
  type StoredWeeklyRevenueReport,
  type WeeklyRevenueEditorialTranslations,
  type WeeklyRevenueReportData,
} from "../src/lib/revenue-report";
import {
  isValidTopicSlug,
  matchCanonicalTopics,
  SOURCE_PLATFORMS,
  TOPIC_SLUGS,
  type TopicSlug,
} from "../src/lib/seo-taxonomy";
import {
  ARCHIVE_DATES_LIMIT,
  HUB_DISPLAY_ITEMS_LIMIT,
  type IndexableSignalEntry,
  parseD1HubStatsRows,
  type RawSignalRecord,
  selectBalancedDailyRows,
  SITEMAP_SIGNALS_LIMIT,
  WORKER_DAILY_DISPLAY_ITEMS_LIMIT,
  WORKER_DAILY_SCAN_ITEMS_LIMIT,
} from "../src/lib/signals-repo";
import { buildSignalSeoSlug, extractCanonicalSignalId } from "../src/lib/utils";
import type {
  MetricType,
  SignalCategory,
  SignalDossierMetrics,
  SignalTranslations,
  SourcePlatform,
  SummaryTranslations,
} from "../src/types/signal";

config({ path: ".env.local" });

interface D1FullSignalRow {
  id: string;
  date_key: string;
  title_zh: string;
  title_orig: string;
  category: string;
  what_it_is: string;
  business_signal: string;
  indie_takeaway: string;
  metrics_badge: string;
  metric_type: string;
  tags_json: string;
  topics_json: string;
  seo_slug: string;
  translations_json: string;
  score: number;
  is_top_pick: number | boolean;
  source_platform: string;
  source_sublabel: string;
  source_url: string;
  published_at: string;
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapFullRowToRawRecord(row: D1FullSignalRow): RawSignalRecord {
  const tags = parseJsonSafe<string[]>(row.tags_json, []);
  const persistedTopics = parseJsonSafe<string[]>(row.topics_json, []);
  const translations = parseJsonSafe<SignalTranslations>(
    row.translations_json,
    {}
  );
  const validTopics = persistedTopics.filter((t): t is TopicSlug =>
    isValidTopicSlug(t)
  );
  const topics =
    validTopics.length > 0
      ? validTopics
      : matchCanonicalTopics({
          titleZh: row.title_zh,
          titleOrig: row.title_orig,
          whatItIs: row.what_it_is,
          businessSignal: row.business_signal,
          indieTakeaway: row.indie_takeaway,
          tags,
          sourcePlatform: row.source_platform as SourcePlatform,
          sourceSublabel: row.source_sublabel,
          translations,
        });

  return {
    id: String(row.id),
    dateKey: String(row.date_key),
    titleZh: String(row.title_zh ?? ""),
    titleOrig: String(row.title_orig ?? ""),
    category: row.category as SignalCategory,
    whatItIs: String(row.what_it_is ?? ""),
    businessSignal: String(row.business_signal ?? ""),
    indieTakeaway: String(row.indie_takeaway ?? ""),
    metricsBadge: String(row.metrics_badge ?? ""),
    metricType: row.metric_type as MetricType,
    tags,
    topics,
    seoSlug:
      row.seo_slug?.trim() ||
      buildSignalSeoSlug({
        id: String(row.id),
        enTitle: translations.en?.title,
        titleOrig: row.title_orig,
        metricsBadge: translations.en?.metricsBadge || row.metrics_badge,
      }),
    score: Number(row.score ?? 7.5),
    isTopPick:
      typeof row.is_top_pick === "boolean"
        ? row.is_top_pick
        : Number(row.is_top_pick) !== 0,
    sourcePlatform: row.source_platform as SourcePlatform,
    sourceSublabel: String(row.source_sublabel ?? ""),
    sourceUrl: String(row.source_url ?? ""),
    publishedAt: String(row.published_at ?? ""),
    translations,
  };
}

export async function pullSnapshotFromD1(
  d1: D1Executor
): Promise<BuildSnapshotData | null> {
  // Batch 1: latest daily_stats summary (LIMIT 1) + narrow PK date list (LIMIT 365) + hub_stats + optional corpus_meta
  const [latestDailyRes, dateKeysRes, hubsRes] = await d1.batch<
    Record<string, unknown>
  >([
    {
      sql: `SELECT date_key, scanned_count, selected_count, estimated_read_minutes,
                   summary_note, summary_translations_json, updated_at
            FROM daily_stats
            ORDER BY date_key DESC
            LIMIT 1`,
    },
    {
      sql: `SELECT date_key
            FROM daily_stats
            ORDER BY date_key DESC
            LIMIT ?1`,
      params: [ARCHIVE_DATES_LIMIT],
    },
    {
      sql: `SELECT hub_key, kind, slug, signal_count, revenue_count, last_modified_date
            FROM hub_stats
            LIMIT 64`,
    },
  ]);

  const latestRow = latestDailyRes?.results?.[0];
  const dateRows = dateKeysRes?.results ?? [];
  if (!latestRow || dateRows.length === 0) {
    return null;
  }

  const activeDate = String(latestRow.date_key);
  const availableDates = dateRows.map((r) => String(r.date_key));
  const runtimeMetaRow = await d1
    .first<{ payload_json?: string }>(
      `SELECT payload_json FROM corpus_meta WHERE meta_key = ?1 LIMIT 1`,
      [CORPUS_RUNTIME_SNAPSHOT_KEY]
    )
    .catch(() => null);
  const parsedRuntimeMeta = parseCorpusRuntimeSnapshot(
    runtimeMetaRow?.payload_json
  );

  const hubDirectory =
    parseD1HubStatsRows(
      (hubsRes?.results ?? []) as Array<{
        hub_key: string;
        kind: string;
        slug: string;
        signal_count: number;
        revenue_count: number;
        last_modified_date: string;
      }>
    ) ?? { topics: [], sources: [] };

  // Batch 2: narrow ID-only queries for homepage + weekly revenue (7d + all-time indexed) + 12 topics + 8 sources + recent 50 + covering-index sitemap entries (25 statements <= 40)
  const idStatements: D1StatementSpec[] = [
    {
      sql: `SELECT id, category, score, source_platform, source_sublabel, metrics_badge
            FROM signal_items
            WHERE date_key = ?1
            ORDER BY score DESC
            LIMIT ?2`,
      params: [activeDate, WORKER_DAILY_SCAN_ITEMS_LIMIT],
    },
    {
      sql: `SELECT id, date_key, score
            FROM signal_items
            WHERE (category = 'revenue' OR metric_type = 'revenue')
              AND date_key >= date(?1, '-7 days')
              AND date_key != ?1
            ORDER BY date_key DESC, score DESC
            LIMIT 60`,
      params: [activeDate],
    },
    {
      sql: `SELECT id
            FROM signal_items
            WHERE (category = 'revenue' OR metric_type = 'revenue')
              AND date_key != ?1
            ORDER BY score DESC, date_key DESC
            LIMIT 5`,
      params: [activeDate],
    },
    ...TOPIC_SLUGS.map((slug) => ({
      sql: `SELECT signal_id AS id
            FROM signal_topics
            WHERE topic_slug = ?1
            ORDER BY date_key DESC, score DESC
            LIMIT ?2`,
      params: [slug, HUB_DISPLAY_ITEMS_LIMIT] as const,
    })),
    ...SOURCE_PLATFORMS.map((platform) => ({
      sql: `SELECT id
            FROM signal_items
            WHERE source_platform = ?1
            ORDER BY date_key DESC, score DESC
            LIMIT ?2`,
      params: [platform, HUB_DISPLAY_ITEMS_LIMIT] as const,
    })),
    {
      sql: `SELECT id
            FROM signal_items
            ORDER BY date_key DESC, score DESC
            LIMIT 50`,
    },
    {
      sql: `SELECT id, seo_slug, date_key, score
            FROM signal_items
            WHERE score >= 8.0 AND seo_slug != ''
            ORDER BY date_key DESC, score DESC
            LIMIT ?1`,
      params: [SITEMAP_SIGNALS_LIMIT],
    },
  ];

  const idBatchResults = await d1.batch<Record<string, unknown>>(idStatements);

  const homeCandidates = (idBatchResults[0]?.results ?? []).map((r) => ({
    id: String(r.id),
    category: String(r.category),
    score: Number(r.score),
    sourcePlatform: String(r.source_platform ?? ""),
    sourceSublabel: String(r.source_sublabel ?? ""),
    metricsBadge: String(r.metrics_badge ?? ""),
  }));
  const balancedHome = selectBalancedDailyRows(
    homeCandidates,
    WORKER_DAILY_DISPLAY_ITEMS_LIMIT
  );
  const homeItemIds = balancedHome.map((r) => r.id);

  const recentRevRows = (idBatchResults[1]?.results ?? [])
    .map((r) => ({
      id: String(r.id),
      dateKey: String(r.date_key ?? ""),
      score: Number(r.score ?? 0),
    }))
    .sort((a, b) => b.score - a.score || b.dateKey.localeCompare(a.dateKey));
  const fallbackRevIds = (idBatchResults[2]?.results ?? []).map((r) =>
    String(r.id)
  );
  const crossRevIds: string[] = [];
  const seenCrossRev = new Set<string>();
  for (const id of [...recentRevRows.map((r) => r.id), ...fallbackRevIds]) {
    if (crossRevIds.length >= 5) break;
    if (seenCrossRev.has(id)) continue;
    seenCrossRev.add(id);
    crossRevIds.push(id);
  }

  const topicItemIds: Partial<Record<TopicSlug, string[]>> = {};
  TOPIC_SLUGS.forEach((slug, idx) => {
    const ids = (idBatchResults[3 + idx]?.results ?? []).map((r) =>
      String(r.id)
    );
    if (ids.length > 0) {
      topicItemIds[slug] = ids;
    }
  });

  const sourceOffset = 3 + TOPIC_SLUGS.length;
  const sourceItemIds: Partial<Record<SourcePlatform, string[]>> = {};
  SOURCE_PLATFORMS.forEach((platform, idx) => {
    const ids = (idBatchResults[sourceOffset + idx]?.results ?? []).map((r) =>
      String(r.id)
    );
    if (ids.length > 0) {
      sourceItemIds[platform] = ids;
    }
  });

  const recentOffset = sourceOffset + SOURCE_PLATFORMS.length;
  const recentSignalIds = (idBatchResults[recentOffset]?.results ?? []).map(
    (r) => String(r.id)
  );
  const indexableSignals: IndexableSignalEntry[] = (
    idBatchResults[recentOffset + 1]?.results ?? []
  )
    .filter((r) => Boolean(extractCanonicalSignalId(String(r.id ?? ""))))
    .map((r) => ({
      id: String(r.id),
      slug: String(r.seo_slug),
      dateKey: String(r.date_key),
      score: Number(r.score),
    }));

  // Fetch persisted weekly revenue reports (gracefully tolerates unmigrated local/test DBs)
  const weeklyReports: StoredWeeklyRevenueReport[] = [];
  const weeklyReportSignalIds: string[] = [];
  try {
    const weeklyRes = await d1.query<{
      week_key: string;
      start_date: string;
      end_date: string;
      active_days: number;
      report_json: string;
      editorial_translations_json: string;
      editorial_source: string;
      generated_at: string;
      updated_at: string;
    }>(
      `SELECT week_key, start_date, end_date, active_days, report_json,
              editorial_translations_json, editorial_source, generated_at, updated_at
       FROM weekly_revenue_reports
       ORDER BY week_key DESC
       LIMIT 260`
    );
    for (let idx = 0; idx < weeklyRes.results.length; idx += 1) {
      const row = weeklyRes.results[idx]!;
      const parsedData = parseJsonSafe<WeeklyRevenueReportData | null>(
        row.report_json,
        null
      );
      if (!parsedData || !parsedData.weekKey) continue;
      const editorialTranslations =
        parseJsonSafe<WeeklyRevenueEditorialTranslations>(
          row.editorial_translations_json,
          {}
        );
      weeklyReports.push({
        weekKey: String(row.week_key),
        startDate: String(row.start_date),
        endDate: String(row.end_date),
        activeDays: Number(row.active_days ?? parsedData.activeDays ?? 0),
        data: parsedData,
        editorialTranslations,
        editorialSource:
          row.editorial_source === "llm" ? "llm" : "fallback",
        generatedAt: String(row.generated_at ?? ""),
        updatedAt: String(row.updated_at ?? ""),
      });
      // Only hydrate full signal records into the SSG snapshot for the latest 2 reports
      // (used by `/[locale]/reports/weekly-revenue` latest landing page); historical `[week]`
      // archives resolve dynamically from D1 with 30-day edge caching.
      if (idx < 2) {
        for (const entry of parsedData.entries ?? []) {
          weeklyReportSignalIds.push(entry.signalId);
        }
        for (const appId of parsedData.appStoreTopIds ?? []) {
          weeklyReportSignalIds.push(appId);
        }
        for (const topic of parsedData.topicBreakdown ?? []) {
          if (topic.topSignalId) weeklyReportSignalIds.push(topic.topSignalId);
        }
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/no such table/i.test(msg)) {
      console.warn(`⚠️ weekly_revenue_reports 读取跳过: ${msg}`);
    }
  }

  // Compute current in-progress ISO week preview count (if activeDate is in an unfinalized week)
  let inProgressWeek: InProgressWeekSummary | null = null;
  const activeWeekInfo = getIsoWeekInfo(activeDate);
  if (
    activeWeekInfo &&
    !weeklyReports.some((r) => r.weekKey === activeWeekInfo.weekKey)
  ) {
    try {
      const inProgRow = await d1.first<{
        cnt: number;
        active_days: number;
      }>(
        `SELECT COUNT(*) AS cnt, COUNT(DISTINCT date_key) AS active_days
         FROM signal_items
         WHERE (category = 'revenue' OR metric_type = 'revenue')
           AND date_key >= ?1
           AND date_key <= ?2`,
        [activeWeekInfo.startDate, activeWeekInfo.endDate]
      );
      const trackedCount = Number(inProgRow?.cnt ?? 0);
      if (trackedCount > 0) {
        inProgressWeek = {
          weekKey: activeWeekInfo.weekKey,
          startDate: activeWeekInfo.startDate,
          endDate: activeWeekInfo.endDate,
          trackedCount,
          activeDays: Number(inProgRow?.active_days ?? 0),
        };
      }
    } catch {
      // ignore non-critical preview count errors
    }
  }

  // Deduplicate all referenced signal IDs and fetch full 4-locale rows in <= 85-ID chunks (<= 100 bound params)
  const uniqueIds = Array.from(
    new Set([
      ...homeItemIds,
      ...crossRevIds,
      ...recentSignalIds,
      ...Object.values(topicItemIds).flat(),
      ...Object.values(sourceItemIds).flat(),
      ...weeklyReportSignalIds,
    ])
  );

  const signalsById: Record<string, RawSignalRecord> = {};
  const chunkSize = 85;
  const fetchStmts: D1StatementSpec[] = [];
  for (let i = 0; i < uniqueIds.length; i += chunkSize) {
    const slice = uniqueIds.slice(i, i + chunkSize);
    const placeholders = slice.map((_, idx) => `?${idx + 1}`).join(", ");
    fetchStmts.push({
      sql: `SELECT
              id, date_key, title_zh, title_orig, category, what_it_is, business_signal,
              indie_takeaway, metrics_badge, metric_type, tags_json, topics_json, seo_slug,
              translations_json, score, is_top_pick, source_platform, source_sublabel,
              source_url, published_at
            FROM signal_items
            WHERE id IN (${placeholders})`,
      params: slice,
    });
  }

  if (fetchStmts.length > 0) {
    const MAX_BATCH_STATEMENTS = 35;
    for (let i = 0; i < fetchStmts.length; i += MAX_BATCH_STATEMENTS) {
      const batchSlice = fetchStmts.slice(i, i + MAX_BATCH_STATEMENTS);
      const rowBatches = await d1.batch<D1FullSignalRow>(batchSlice);
      for (const batchRes of rowBatches) {
        for (const row of batchRes.results) {
          const mapped = mapFullRowToRawRecord(row);
          signalsById[mapped.id] = mapped;
        }
      }
    }
  }

  // Backfill same-day revenue leaders if cross-day had < 5
  const weeklyRevenueLeaderIds = [...crossRevIds];
  if (weeklyRevenueLeaderIds.length < 5) {
    const seen = new Set(weeklyRevenueLeaderIds);
    for (const id of homeItemIds) {
      if (weeklyRevenueLeaderIds.length >= 5) break;
      const rec = signalsById[id];
      if (
        rec &&
        !seen.has(id) &&
        (rec.category === "revenue" || rec.metricType === "revenue")
      ) {
        seen.add(id);
        weeklyRevenueLeaderIds.push(id);
      }
    }
  }

  // Fetch compact signal_dossiers metadata offline for llms-full.txt enrichment & accurate sitemap <lastmod>
  // (0 runtime Worker CPU, 0 runtime D1 reads; gracefully tolerates unmigrated local/test DBs)
  const dossierMetaById: Record<string, LlmsDossierSummary> = {};
  const dossierUpdatedAtById = new Map<string, string>();
  try {
    const dossierStmts: D1StatementSpec[] = [
      {
        sql: `SELECT signal_id, updated_at
              FROM signal_dossiers
              ORDER BY updated_at DESC
              LIMIT ?1`,
        params: [SITEMAP_SIGNALS_LIMIT],
      },
    ];
    let sub8StmtStart = -1;
    let sub8StmtEnd = -1;
    if (
      parsedRuntimeMeta &&
      Array.isArray(parsedRuntimeMeta.subThresholdDossierIds)
    ) {
      const subIds = parsedRuntimeMeta.subThresholdDossierIds;
      if (subIds.length > 0) {
        sub8StmtStart = dossierStmts.length;
        for (let offset = 0; offset < subIds.length; offset += 85) {
          const slice = subIds.slice(offset, offset + 85);
          const ph = slice.map((_, idx) => `?${idx + 1}`).join(", ");
          dossierStmts.push({
            sql: `SELECT id, seo_slug, date_key, score
                  FROM signal_items
                  WHERE id IN (${ph}) AND score < 8.0 AND seo_slug != ''`,
            params: slice,
          });
        }
        sub8StmtEnd = dossierStmts.length;
      }
    } else {
      sub8StmtStart = dossierStmts.length;
      dossierStmts.push({
        sql: `SELECT s.id, s.seo_slug, s.date_key, s.score, d.updated_at
              FROM signal_dossiers d
              CROSS JOIN signal_items s ON s.id = d.signal_id
              WHERE s.score < 8.0 AND s.seo_slug != ''`,
      });
      sub8StmtEnd = dossierStmts.length;
    }

    const pooledSnapshotIds = Array.from(
      new Set([...recentSignalIds, ...Object.keys(signalsById)])
    );
    const metricsStmtStartIdx = dossierStmts.length;
    for (let offset = 0; offset < pooledSnapshotIds.length; offset += 85) {
      const idChunk = pooledSnapshotIds.slice(offset, offset + 85);
      const placeholders = idChunk.map((_, idx) => `?${idx + 1}`).join(", ");
      dossierStmts.push({
        sql: `SELECT signal_id, metrics_json, updated_at
              FROM signal_dossiers
              WHERE signal_id IN (${placeholders})`,
        params: idChunk,
      });
    }
    const dossierBatchResults = await d1.batch<Record<string, unknown>>(
      dossierStmts
    );
    const allUpdatedRes = dossierBatchResults[0];
    const sub8DossierRows =
      sub8StmtStart >= 0 && sub8StmtEnd > sub8StmtStart
        ? dossierBatchResults
            .slice(sub8StmtStart, sub8StmtEnd)
            .flatMap((r) => r?.results ?? [])
        : [];
    const recentMetricsResults = dossierBatchResults.slice(metricsStmtStartIdx);
    for (const row of allUpdatedRes?.results ?? []) {
      const sid = String(row.signal_id ?? "").trim();
      const updated = String(row.updated_at ?? "").trim();
      if (sid && updated) {
        dossierUpdatedAtById.set(sid, updated);
      }
    }
    const existingIndexableIds = new Set(indexableSignals.map((e) => e.id));
    let mergedSub8Dossiers = false;
    for (const row of sub8DossierRows) {
      const sid = String(row.id ?? "").trim();
      const slug = String(row.seo_slug ?? "").trim();
      const dateKey = String(row.date_key ?? "").trim();
      const score = Number(row.score);
      const updated =
        typeof row.updated_at === "string" && row.updated_at.trim()
          ? row.updated_at.trim()
          : (dossierUpdatedAtById.get(sid) ?? "");
      if (
        !sid ||
        !slug ||
        !dateKey ||
        !Boolean(extractCanonicalSignalId(sid)) ||
        existingIndexableIds.has(sid)
      ) {
        continue;
      }
      existingIndexableIds.add(sid);
      if (updated) {
        dossierUpdatedAtById.set(sid, updated);
      }
      indexableSignals.push({
        id: sid,
        slug,
        dateKey,
        score: Number.isFinite(score) ? score : 0,
      });
      mergedSub8Dossiers = true;
    }
    if (mergedSub8Dossiers) {
      indexableSignals.sort(
        (a, b) =>
          b.dateKey.localeCompare(a.dateKey) ||
          b.score - a.score ||
          a.id.localeCompare(b.id)
      );
      if (indexableSignals.length > SITEMAP_SIGNALS_LIMIT) {
        indexableSignals.length = SITEMAP_SIGNALS_LIMIT;
      }
    }
    for (const metricsRes of recentMetricsResults) {
      for (const row of metricsRes?.results ?? []) {
      const sid = String(row.signal_id ?? "").trim();
      const updated = String(row.updated_at ?? "").trim();
      const metrics = parseJsonSafe<Partial<SignalDossierMetrics> | null>(
        String(row.metrics_json ?? ""),
        null
      );
      if (!sid || !metrics?.profitabilityStatus || !metrics?.mvpWeeks) continue;
      dossierMetaById[sid] = {
        profitabilityStatus: metrics.profitabilityStatus,
        ...(typeof metrics.pricingSummary === "string" &&
        metrics.pricingSummary.trim()
          ? { pricingSummary: metrics.pricingSummary.trim() }
          : {}),
        ...(typeof metrics.userScaleCompact === "string" &&
        metrics.userScaleCompact.trim()
          ? { userScaleCompact: metrics.userScaleCompact.trim() }
          : {}),
        techStackConfirmed: Array.isArray(metrics.techStackConfirmed)
          ? metrics.techStackConfirmed
              .map((t) => String(t ?? "").trim())
              .filter(Boolean)
              .slice(0, 5)
          : [],
        mvpWeeks: metrics.mvpWeeks,
        ...(updated ? { updatedAt: updated } : {}),
      };
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/no such table/i.test(msg)) {
      console.warn(`⚠️ signal_dossiers 快照元信息读取跳过: ${msg}`);
    }
  }

  for (const entry of indexableSignals) {
    const dossierUpdated = dossierUpdatedAtById.get(entry.id);
    if (dossierUpdated && dossierUpdated.slice(0, 10) >= entry.dateKey) {
      entry.updatedAt = dossierUpdated;
    }
  }

  for (const [sid, rec] of Object.entries(signalsById)) {
    if (dossierUpdatedAtById.has(sid) || Boolean(dossierMetaById[sid])) {
      rec.hasDossier = true;
    }
  }

  // Pull up to 12 approved/featured community product submissions for static /submit showcase (0 Worker CPU / 0 D1 runtime reads)
  let approvedSubmissions: ApprovedSubmissionSnapshotItem[] = [];
  try {
    let subRows: Array<Record<string, unknown>> = [];
    try {
      const subRes = await d1.query<Record<string, unknown>>(
        `SELECT id, product_name, product_url, tagline, metrics_proof, badge_url, locale, status, created_at
         FROM product_submissions
         WHERE status IN ('approved', 'featured')
         ORDER BY CASE WHEN status = 'featured' THEN 0 ELSE 1 END, created_at DESC
         LIMIT 12`
      );
      subRows = subRes.results;
    } catch (subErr) {
      const msg = subErr instanceof Error ? subErr.message : String(subErr);
      if (/no such column:\s*badge_url/i.test(msg)) {
        const subRes = await d1.query<Record<string, unknown>>(
          `SELECT id, product_name, product_url, tagline, metrics_proof, locale, status, created_at
           FROM product_submissions
           WHERE status IN ('approved', 'featured')
           ORDER BY CASE WHEN status = 'featured' THEN 0 ELSE 1 END, created_at DESC
           LIMIT 12`
        );
        subRows = subRes.results;
      } else {
        throw subErr;
      }
    }
    approvedSubmissions = subRows
      .filter((r) => Boolean(r.id && r.product_name && r.product_url))
      .map((r) => {
        const rawLoc = String(r.locale ?? "en");
        const status = r.status === "featured" ? "featured" : "approved";
        return {
          id: String(r.id),
          productName: String(r.product_name),
          productUrl: String(r.product_url),
          tagline: String(r.tagline ?? ""),
          metricsProof: String(r.metrics_proof ?? ""),
          locale: isValidLocale(rawLoc) ? rawLoc : "en",
          status,
          hasBadge:
            typeof r.badge_url === "string" && r.badge_url.trim().length > 0,
          createdAt: String(r.created_at ?? ""),
        };
      });
  } catch {
    approvedSubmissions = [];
  }

  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    storageMode: "d1",
    activeDate,
    availableDates,
    overview: {
      dateKey: activeDate,
      scannedCount: Number(latestRow.scanned_count ?? 0),
      selectedCount: Number(latestRow.selected_count ?? 0),
      estimatedReadMinutes: Number(latestRow.estimated_read_minutes ?? 5),
      summaryNote: String(latestRow.summary_note ?? ""),
      summaryTranslations: parseJsonSafe<SummaryTranslations>(
        String(latestRow.summary_translations_json ?? "{}"),
        {}
      ),
      ...(typeof latestRow.updated_at === "string" && latestRow.updated_at.trim()
        ? { updatedAt: latestRow.updated_at.trim() }
        : {}),
    },
    hubDirectory,
    homeItemIds,
    weeklyRevenueLeaderIds,
    recentSignalIds,
    indexableSignals,
    topicItemIds,
    sourceItemIds,
    weeklyReports,
    inProgressWeek,
    ...(Object.keys(dossierMetaById).length > 0 ? { dossierMetaById } : {}),
    ...(approvedSubmissions.length > 0 ? { approvedSubmissions } : {}),
    signalsById,
  };
}

export function writeBuildSnapshotFile(
  snapshot: BuildSnapshotData,
  outPath = resolve(process.cwd(), BUILD_SNAPSHOT_PATH)
): {
  outPath: string;
  uniqueSignalCount: number;
  activeTopicCount: number;
  activeSourceCount: number;
  sizeKb: string;
} {
  mkdirSync(dirname(outPath), { recursive: true });
  const jsonText = JSON.stringify(snapshot);
  writeFileSync(outPath, jsonText, "utf8");

  return {
    outPath,
    uniqueSignalCount: Object.keys(snapshot.signalsById).length,
    activeTopicCount: Object.keys(snapshot.topicItemIds).length,
    activeSourceCount: Object.keys(snapshot.sourceItemIds).length,
    sizeKb: (Buffer.byteLength(jsonText, "utf8") / 1024).toFixed(1),
  };
}

async function main() {
  const forceRemote = process.argv.includes("--remote");
  const forceLocal = process.argv.includes("--local");
  const d1 = resolveCliD1Executor({
    remote: forceRemote ? true : forceLocal ? false : undefined,
  });

  let snapshot: BuildSnapshotData | null = null;
  if (d1) {
    try {
      snapshot = await pullSnapshotFromD1(d1);
    } catch (err) {
      console.warn(
        `⚠️ D1 快照拉取异常 (${err instanceof Error ? err.message : String(err)})，平滑降级至 local-signals.json 构建快照。`
      );
    }
  }

  if (!snapshot) {
    snapshot = buildFallbackSnapshotFromLocalDataset();
  }

  const stats = writeBuildSnapshotFile(snapshot);

  console.log(
    `📸 构建窄快照已生成 -> ${BUILD_SNAPSHOT_PATH} (mode=${snapshot.storageMode}, activeDate=${snapshot.activeDate}, 去重信号=${stats.uniqueSignalCount} 条, 非空专题=${stats.activeTopicCount}/12, 非空信源=${stats.activeSourceCount}/8, 体积=${stats.sizeKb} KB)`
  );
}

const isDirectEntrypoint =
  Boolean(process.argv[1]) &&
  pathToFileURL(resolve(process.argv[1]!)).href === import.meta.url;

if (isDirectEntrypoint) {
  main().catch((err) => {
    console.error(
      "❌ 快照导出失败:",
      err instanceof Error ? err.message : String(err)
    );
    process.exit(1);
  });
}
