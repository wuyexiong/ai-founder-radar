import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { config } from "dotenv";
import {
  DEFAULT_D1_DATABASE_NAME,
  type D1Executor,
} from "../src/db/d1";
import {
  createSqliteD1Executor,
  findLocalWranglerD1SqlitePath,
  resolveCliD1Executor,
} from "../src/db/d1-cli";
import { BUILD_SNAPSHOT_PATH } from "../src/lib/build-snapshot";
import {
  buildHubStatsRefreshStatements,
  refreshCorpusRuntimeSnapshot,
} from "../src/lib/d1-write-helpers";
import { buildSignalFtsColumns } from "../src/lib/fts";
import { isValidTopicSlug, type TopicSlug } from "../src/lib/seo-taxonomy";
import type { SignalTranslations } from "../src/types/signal";
import {
  pullSnapshotFromD1,
  writeBuildSnapshotFile,
} from "./pull-d1-build-snapshot";

config({ path: ".env.local" });

interface RemoteDailyStatsRow {
  date_key: string;
  scanned_count: number;
  selected_count: number;
  estimated_read_minutes: number;
  summary_note: string;
  summary_translations_json: string;
  updated_at: string;
  static_deployed_at: string | null;
  us_night_checked_at: string | null;
}

interface RemoteHubStatsRow {
  hub_key: string;
  kind: string;
  slug: string;
  signal_count: number;
  revenue_count: number;
  last_modified_date: string;
  updated_at: string;
}

interface RemoteCorpusMetaRow {
  meta_key: string;
  payload_json: string;
  updated_at: string;
}

interface RemoteSignalItemRow {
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
  created_at: string;
}

export interface LocalMirrorSummary {
  syncMode: "full" | "incremental";
  incrementalCutoffDate: string | null;
  remoteMode: D1Executor["mode"];
  dailyStatsCount: number;
  hubStatsCount: number;
  corpusMetaCount: number;
  fetchedRemoteSignalsCount: number;
  signalItemsCount: number;
  signalTopicsCount: number;
  signalFtsCount: number;
  removedStaleSignals: number;
  latestDateKey: string | null;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function subtractUtcDaysFromDateKey(
  dateKey: string,
  days: number
): string | null {
  if (!ISO_DATE_RE.test(dateKey)) return null;
  const ts = Date.parse(`${dateKey}T00:00:00Z`);
  if (!Number.isFinite(ts)) return null;
  const target = new Date(ts - Math.max(0, Math.floor(days)) * 86_400_000);
  return target.toISOString().slice(0, 10);
}

function normalizeJsonColumn(raw: unknown, fallback: "[]" | "{}"): string {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed) {
      try {
        JSON.parse(trimmed);
        return trimmed;
      } catch {
        return fallback;
      }
    }
  } else if (raw && typeof raw === "object") {
    try {
      return JSON.stringify(raw);
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function safeParseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function fetchAllRemoteSignalItems(
  remoteD1: D1Executor,
  pageSize: number,
  logger?: (msg: string) => void
): Promise<RemoteSignalItemRow[]> {
  const allRows: RemoteSignalItemRow[] = [];
  let cursorId = "";
  let page = 0;

  while (true) {
    page += 1;
    const res = await remoteD1.query<RemoteSignalItemRow>(
      `SELECT
         id, date_key, title_zh, title_orig, category, what_it_is,
         business_signal, indie_takeaway, metrics_badge, metric_type,
         tags_json, topics_json, seo_slug, translations_json, score,
         is_top_pick, source_platform, source_sublabel, source_url,
         published_at, created_at
       FROM signal_items
       WHERE id > ?1
       ORDER BY id ASC
       LIMIT ?2`,
      [cursorId, pageSize]
    );
    const batch = res.results ?? [];
    if (batch.length === 0) break;

    allRows.push(...batch);
    const nextCursor = String(batch[batch.length - 1]!.id ?? "");
    if (!nextCursor || nextCursor === cursorId || batch.length < pageSize) {
      break;
    }
    cursorId = nextCursor;

    if (page % 5 === 0) {
      logger?.(`   … 已拉取 ${allRows.length} 条信号 (第 ${page} 页)`);
    }
  }

  return allRows;
}

async function fetchRemoteSignalItemsSinceDate(
  remoteD1: D1Executor,
  cutoffDateKey: string,
  targetDates: readonly string[],
  pageSize: number,
  logger?: (msg: string) => void
): Promise<RemoteSignalItemRow[]> {
  const windowDates = targetDates
    .filter((d) => ISO_DATE_RE.test(d) && d >= cutoffDateKey)
    .sort((a, b) => b.localeCompare(a));

  if (windowDates.length === 0) {
    return [];
  }

  const allRows: RemoteSignalItemRow[] = [];
  const batchChunkSize = 25;
  let truncatedByCap = false;

  for (let offset = 0; offset < windowDates.length; offset += batchChunkSize) {
    const slice = windowDates.slice(offset, offset + batchChunkSize);
    const results = await remoteD1.batch<RemoteSignalItemRow>(
      slice.map((dateKey) => ({
        sql: `SELECT
                id, date_key, title_zh, title_orig, category, what_it_is,
                business_signal, indie_takeaway, metrics_badge, metric_type,
                tags_json, topics_json, seo_slug, translations_json, score,
                is_top_pick, source_platform, source_sublabel, source_url,
                published_at, created_at
              FROM signal_items
              WHERE date_key = ?1
              ORDER BY score DESC
              LIMIT 500`,
        params: [dateKey],
      }))
    );

    for (const res of results) {
      const batch = res.results ?? [];
      if (batch.length >= 500) {
        truncatedByCap = true;
      }
      allRows.push(...batch);
    }
  }

  if (truncatedByCap) {
    logger?.(
      "   ⚠️ 单日信号超过 500 条，回退增量游标分页以确保完整拉取…"
    );
    const fullWindow: RemoteSignalItemRow[] = [];
    let cursorId = "";
    while (true) {
      const res = await remoteD1.query<RemoteSignalItemRow>(
        `SELECT
           id, date_key, title_zh, title_orig, category, what_it_is,
           business_signal, indie_takeaway, metrics_badge, metric_type,
           tags_json, topics_json, seo_slug, translations_json, score,
           is_top_pick, source_platform, source_sublabel, source_url,
           published_at, created_at
         FROM signal_items
         WHERE date_key >= ?1 AND id > ?2
         ORDER BY id ASC
         LIMIT ?3`,
        [cutoffDateKey, cursorId, pageSize]
      );
      const batch = res.results ?? [];
      if (batch.length === 0) break;
      fullWindow.push(...batch);
      const nextCursor = String(batch[batch.length - 1]!.id ?? "");
      if (!nextCursor || nextCursor === cursorId || batch.length < pageSize) {
        break;
      }
      cursorId = nextCursor;
    }
    return fullWindow;
  }

  return allRows;
}

/**
 * Mirrors public editorial/corpus tables from remote Cloudflare D1 into local Wrangler SQLite
 * and rebuilds `signal_topics` & `rowid`-aligned `signal_fts` (CJK bigrams) strictly offline.
 *
 * Privacy & Zero-Cost Guarantees:
 * - Strictly READ-ONLY against remote D1 (0 remote rows_written, 0 Worker requests).
 * - NEVER reads or mirrors PII tables (`newsletter_subscribers`, `user_feedback`, `product_submissions`) or `sync_runs`.
 * - Preserves any existing local dev rows in `newsletter_subscribers`, `user_feedback`, `product_submissions`, `sync_runs`.
 * - Supports full PK keyset pagination (`WHERE id > ?1`) AND `--incremental` mode (lookback 3 days from local `MAX(date_key)`).
 * - Uses `ON CONFLICT(id) DO UPDATE` (never `INSERT OR REPLACE`) and aligns `signal_fts.rowid = signal_items.rowid`.
 */
export async function syncRemoteD1ToLocalSqlite(options: {
  remoteD1: D1Executor;
  localDb: DatabaseSync;
  pageSize?: number;
  incremental?: boolean;
  lookbackDays?: number;
  logger?: (msg: string) => void;
}): Promise<LocalMirrorSummary> {
  const { remoteD1, localDb, logger } = options;
  const pageSize = Math.max(
    10,
    Math.min(
      200,
      options.pageSize ?? (remoteD1.mode === "wrangler-cli" ? 100 : 150)
    )
  );
  const lookbackDays = Math.max(0, Math.floor(options.lookbackDays ?? 3));

  let effectiveMode: "full" | "incremental" = options.incremental
    ? "incremental"
    : "full";
  let incrementalCutoffDate: string | null = null;

  if (effectiveMode === "incremental") {
    const maxDateRow = localDb
      .prepare("SELECT MAX(date_key) AS max_date FROM signal_items")
      .get() as { max_date?: string | null } | undefined;
    const localMaxDate =
      typeof maxDateRow?.max_date === "string"
        ? maxDateRow.max_date.trim()
        : "";
    const computedCutoff = subtractUtcDaysFromDateKey(
      localMaxDate,
      lookbackDays
    );
    if (!computedCutoff) {
      logger?.(
        "ℹ️ 本地 SQLite 暂无历史信号，自动回退为全量同步以确保基线完整…"
      );
      effectiveMode = "full";
    } else {
      incrementalCutoffDate = computedCutoff;
    }
  }

  logger?.(
    effectiveMode === "incremental"
      ? `📡 [增量同步] 从远端 Cloudflare D1 (${remoteD1.mode}) 拉取 date_key >= ${incrementalCutoffDate} 的变更信号与元数据…`
      : `📡 [全量同步] 从远端 Cloudflare D1 (${remoteD1.mode}) 拉取公开元数据与信号表…`
  );

  // Batch 1: small metadata tables (`daily_stats`, `hub_stats`, `corpus_meta`) in 1 RTT
  const [dailyRes, hubsRes, corpusRes] = await remoteD1.batch<
    Record<string, unknown>
  >([
    {
      sql: `SELECT
              date_key, scanned_count, selected_count, estimated_read_minutes,
              summary_note, summary_translations_json, updated_at,
              static_deployed_at, us_night_checked_at
            FROM daily_stats
            ORDER BY date_key DESC`,
    },
    {
      sql: `SELECT
              hub_key, kind, slug, signal_count, revenue_count,
              last_modified_date, updated_at
            FROM hub_stats`,
    },
    {
      sql: `SELECT meta_key, payload_json, updated_at
            FROM corpus_meta`,
    },
  ]);

  const dailyRows = (dailyRes?.results ?? []) as unknown as RemoteDailyStatsRow[];
  const hubRows = (hubsRes?.results ?? []) as unknown as RemoteHubStatsRow[];
  const corpusRows = (corpusRes?.results ?? []) as unknown as RemoteCorpusMetaRow[];

  const signalRows =
    effectiveMode === "incremental" && incrementalCutoffDate
      ? await fetchRemoteSignalItemsSinceDate(
          remoteD1,
          incrementalCutoffDate,
          dailyRows.map((r) => String(r.date_key ?? "")),
          pageSize,
          logger
        )
      : await fetchAllRemoteSignalItems(remoteD1, pageSize, logger);

  if (dailyRows.length === 0 && signalRows.length === 0) {
    throw new Error(
      "Remote D1 returned 0 daily_stats and 0 signal_items; aborting to avoid wiping local SQLite."
    );
  }

  logger?.(
    `📦 拉取完成 (${effectiveMode})：daily_stats=${dailyRows.length} 期, 本次拉取 signal_items=${signalRows.length} 条, hub_stats=${hubRows.length} 条, corpus_meta=${corpusRows.length} 条。正在写入本地 SQLite 并更新 FTS5…`
  );

  const nowIso = new Date().toISOString();
  const remoteIdSet = new Set(signalRows.map((r) => String(r.id)));
  const remoteSourceUrlToId = new Map<string, string>();
  for (const r of signalRows) {
    remoteSourceUrlToId.set(String(r.source_url), String(r.id));
  }

  let removedStaleSignals = 0;

  localDb.exec("BEGIN IMMEDIATE");
  try {
    const deleteFtsByIdStmt = localDb.prepare(
      "DELETE FROM signal_fts WHERE rowid = (SELECT rowid FROM signal_items WHERE id = ?)"
    );
    const deleteTopicsByIdStmt = localDb.prepare(
      "DELETE FROM signal_topics WHERE signal_id = ?"
    );
    const deleteSignalStmt = localDb.prepare(
      "DELETE FROM signal_items WHERE id = ?"
    );

    if (effectiveMode === "full") {
      // 1. Full mode: clear derived index tables before updating base rows
      localDb.exec("DELETE FROM signal_fts");
      localDb.exec("DELETE FROM signal_topics");

      // 2. Remove stale local signals or local rows whose `source_url` moved to another remote `id`
      const existingLocals = localDb
        .prepare("SELECT id, source_url FROM signal_items")
        .all() as Array<{ id: string; source_url: string }>;
      for (const localRow of existingLocals) {
        const localId = String(localRow.id);
        const remoteOwnerOfUrl = remoteSourceUrlToId.get(
          String(localRow.source_url)
        );
        if (
          !remoteIdSet.has(localId) ||
          (remoteOwnerOfUrl !== undefined && remoteOwnerOfUrl !== localId)
        ) {
          deleteSignalStmt.run(localId);
          removedStaleSignals += 1;
        }
      }
    } else if (incrementalCutoffDate) {
      // 1 & 2 (Incremental): only prune stale rows within the lookback window OR conflicting `source_url` owners
      const windowLocals = localDb
        .prepare(
          "SELECT id, source_url FROM signal_items WHERE date_key >= ?"
        )
        .all(incrementalCutoffDate) as Array<{ id: string; source_url: string }>;

      const deletedIds = new Set<string>();
      for (const localRow of windowLocals) {
        const localId = String(localRow.id);
        const remoteOwnerOfUrl = remoteSourceUrlToId.get(
          String(localRow.source_url)
        );
        if (
          !remoteIdSet.has(localId) ||
          (remoteOwnerOfUrl !== undefined && remoteOwnerOfUrl !== localId)
        ) {
          deleteFtsByIdStmt.run(localId);
          deleteTopicsByIdStmt.run(localId);
          deleteSignalStmt.run(localId);
          deletedIds.add(localId);
          removedStaleSignals += 1;
        }
      }

      // Guard against an older local row (< cutoff) owning the same `source_url` under a different `id`
      const findByUrlStmt = localDb.prepare(
        "SELECT id FROM signal_items WHERE source_url = ? LIMIT 1"
      );
      for (const [sourceUrl, remoteId] of remoteSourceUrlToId.entries()) {
        const conflict = findByUrlStmt.get(sourceUrl) as
          | { id?: string }
          | undefined;
        if (
          conflict?.id &&
          String(conflict.id) !== remoteId &&
          !deletedIds.has(String(conflict.id))
        ) {
          const cid = String(conflict.id);
          deleteFtsByIdStmt.run(cid);
          deleteTopicsByIdStmt.run(cid);
          deleteSignalStmt.run(cid);
          deletedIds.add(cid);
          removedStaleSignals += 1;
        }
      }
    }

    // 3. Upsert `signal_items` in-place via `ON CONFLICT(id)` (never `INSERT OR REPLACE`)
    const upsertSignalStmt = localDb.prepare(`
      INSERT INTO signal_items (
        id, date_key, title_zh, title_orig, category, what_it_is,
        business_signal, indie_takeaway, metrics_badge, metric_type,
        tags_json, topics_json, seo_slug, translations_json, score,
        is_top_pick, source_platform, source_sublabel, source_url,
        published_at, created_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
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
        published_at = excluded.published_at,
        created_at = excluded.created_at
    `);

    const insertTopicStmt = localDb.prepare(`
      INSERT OR IGNORE INTO signal_topics (topic_slug, date_key, score, signal_id)
      VALUES (?, ?, ?, ?)
    `);

    const insertFtsStmt = localDb.prepare(`
      INSERT INTO signal_fts (
        rowid, signal_id, title_zh, title_orig, what_it_is, business_signal,
        indie_takeaway, metrics_badge, source_sublabel, tags_text,
        en_text, zh_tw_text, ja_text, cjk_bigrams
      )
      SELECT
        rowid, id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      FROM signal_items
      WHERE id = ?
    `);

    for (const row of signalRows) {
      const id = String(row.id);
      const dateKey = String(row.date_key);
      const titleZh = String(row.title_zh ?? "");
      const titleOrig = String(row.title_orig ?? "");
      const category = String(row.category ?? "launch");
      const whatItIs = String(row.what_it_is ?? "");
      const businessSignal = String(row.business_signal ?? "");
      const indieTakeaway = String(row.indie_takeaway ?? "");
      const metricsBadge = String(row.metrics_badge ?? "");
      const metricType = String(row.metric_type ?? "traction");
      const tagsJson = normalizeJsonColumn(row.tags_json, "[]");
      const topicsJson = normalizeJsonColumn(row.topics_json, "[]");
      const seoSlug = String(row.seo_slug ?? "");
      const translationsJson = normalizeJsonColumn(row.translations_json, "{}");
      const score = Number.isFinite(Number(row.score)) ? Number(row.score) : 7.5;
      const isTopPick =
        typeof row.is_top_pick === "boolean"
          ? row.is_top_pick
            ? 1
            : 0
          : Number(row.is_top_pick) !== 0
            ? 1
            : 0;
      const sourcePlatform = String(row.source_platform ?? "");
      const sourceSublabel = String(row.source_sublabel ?? "");
      const sourceUrl = String(row.source_url ?? "");
      const publishedAt = String(row.published_at ?? nowIso);
      const createdAt = String(row.created_at ?? publishedAt);

      if (effectiveMode === "incremental") {
        // Point-delete ONLY this signal's derived index entries before in-place upsert
        deleteFtsByIdStmt.run(id);
        deleteTopicsByIdStmt.run(id);
      }

      upsertSignalStmt.run(
        id,
        dateKey,
        titleZh,
        titleOrig,
        category,
        whatItIs,
        businessSignal,
        indieTakeaway,
        metricsBadge,
        metricType,
        tagsJson,
        topicsJson,
        seoSlug,
        translationsJson,
        score,
        isTopPick,
        sourcePlatform,
        sourceSublabel,
        sourceUrl,
        publishedAt,
        createdAt
      );

      // Rebuild `signal_topics` from persisted `topics_json` (0 extra remote reads)
      const parsedTopics = safeParseJson<unknown[]>(topicsJson, []);
      const uniqueTopics = new Set<TopicSlug>();
      for (const rawTopic of parsedTopics) {
        if (typeof rawTopic === "string" && isValidTopicSlug(rawTopic)) {
          uniqueTopics.add(rawTopic);
        }
      }
      for (const slug of uniqueTopics) {
        insertTopicStmt.run(slug, dateKey, score, id);
      }

      // Rebuild `signal_fts` strictly aligned 1:1 with `signal_items.rowid`
      const tags = safeParseJson<string[]>(tagsJson, []).filter(
        (t): t is string => typeof t === "string"
      );
      const translations = safeParseJson<SignalTranslations>(
        translationsJson,
        {}
      );
      const fts = buildSignalFtsColumns({
        titleZh,
        titleOrig,
        whatItIs,
        businessSignal,
        indieTakeaway,
        metricsBadge,
        sourceSublabel,
        tags,
        translations,
        sourceUrl,
        productUrl: translations._meta?.productUrl,
      });

      insertFtsStmt.run(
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
        id
      );
    }

    // 4. Mirror `daily_stats`
    localDb.exec("DELETE FROM daily_stats");
    const insertDailyStmt = localDb.prepare(`
      INSERT INTO daily_stats (
        date_key, scanned_count, selected_count, estimated_read_minutes,
        summary_note, summary_translations_json, updated_at,
        static_deployed_at, us_night_checked_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const row of dailyRows) {
      insertDailyStmt.run(
        String(row.date_key),
        Math.max(0, Math.floor(Number(row.scanned_count ?? 0))),
        Math.max(0, Math.floor(Number(row.selected_count ?? 0))),
        Math.max(1, Math.floor(Number(row.estimated_read_minutes ?? 5))),
        String(row.summary_note ?? ""),
        normalizeJsonColumn(row.summary_translations_json, "{}"),
        String(row.updated_at ?? nowIso),
        row.static_deployed_at ? String(row.static_deployed_at) : null,
        row.us_night_checked_at ? String(row.us_night_checked_at) : null
      );
    }

    // 5. Mirror `hub_stats`
    localDb.exec("DELETE FROM hub_stats");
    const insertHubStmt = localDb.prepare(`
      INSERT INTO hub_stats (
        hub_key, kind, slug, signal_count, revenue_count,
        last_modified_date, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const row of hubRows) {
      insertHubStmt.run(
        String(row.hub_key),
        String(row.kind),
        String(row.slug),
        Math.max(0, Math.floor(Number(row.signal_count ?? 0))),
        Math.max(0, Math.floor(Number(row.revenue_count ?? 0))),
        String(row.last_modified_date ?? ""),
        String(row.updated_at ?? nowIso)
      );
    }

    // 6. Mirror `corpus_meta`
    localDb.exec("DELETE FROM corpus_meta");
    const insertCorpusStmt = localDb.prepare(`
      INSERT INTO corpus_meta (meta_key, payload_json, updated_at)
      VALUES (?, ?, ?)
    `);
    for (const row of corpusRows) {
      insertCorpusStmt.run(
        String(row.meta_key),
        normalizeJsonColumn(row.payload_json, "{}"),
        String(row.updated_at ?? nowIso)
      );
    }

    localDb.exec("COMMIT");
  } catch (err) {
    try {
      localDb.exec("ROLLBACK");
    } catch {
      // ignore rollback errors
    }
    throw err;
  }

  // 7. Best-effort mirror of non-PII `weekly_revenue_reports` (0006) & `signal_dossiers` (0007)
  try {
    const weeklyRemote = await remoteD1.query<Record<string, unknown>>(
      `SELECT week_key, start_date, end_date, active_days, total_revenue_signals,
              disclosed_usd_count, indie_count, scale_count, appstore_count,
              indie_median_mrr_usd, top_monthly_usd, report_json,
              editorial_translations_json, editorial_source, generated_at, updated_at
       FROM weekly_revenue_reports
       ORDER BY week_key DESC`
    );
    localDb.exec("BEGIN IMMEDIATE");
    try {
      if (effectiveMode === "full") {
        localDb.exec("DELETE FROM weekly_revenue_reports");
      }
      const upsertWeekly = localDb.prepare(`
        INSERT INTO weekly_revenue_reports (
          week_key, start_date, end_date, active_days, total_revenue_signals,
          disclosed_usd_count, indie_count, scale_count, appstore_count,
          indie_median_mrr_usd, top_monthly_usd, report_json,
          editorial_translations_json, editorial_source, generated_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(week_key) DO UPDATE SET
          start_date = excluded.start_date,
          end_date = excluded.end_date,
          active_days = excluded.active_days,
          total_revenue_signals = excluded.total_revenue_signals,
          disclosed_usd_count = excluded.disclosed_usd_count,
          indie_count = excluded.indie_count,
          scale_count = excluded.scale_count,
          appstore_count = excluded.appstore_count,
          indie_median_mrr_usd = excluded.indie_median_mrr_usd,
          top_monthly_usd = excluded.top_monthly_usd,
          report_json = excluded.report_json,
          editorial_translations_json = excluded.editorial_translations_json,
          editorial_source = excluded.editorial_source,
          generated_at = excluded.generated_at,
          updated_at = excluded.updated_at
      `);
      for (const wr of weeklyRemote.results) {
        upsertWeekly.run(
          String(wr.week_key),
          String(wr.start_date ?? ""),
          String(wr.end_date ?? ""),
          Number(wr.active_days ?? 0),
          Number(wr.total_revenue_signals ?? 0),
          Number(wr.disclosed_usd_count ?? 0),
          Number(wr.indie_count ?? 0),
          Number(wr.scale_count ?? 0),
          Number(wr.appstore_count ?? 0),
          wr.indie_median_mrr_usd == null ? null : Number(wr.indie_median_mrr_usd),
          wr.top_monthly_usd == null ? null : Number(wr.top_monthly_usd),
          normalizeJsonColumn(wr.report_json, "{}"),
          normalizeJsonColumn(wr.editorial_translations_json, "{}"),
          wr.editorial_source === "llm" ? "llm" : "fallback",
          String(wr.generated_at ?? nowIso),
          String(wr.updated_at ?? nowIso)
        );
      }
      localDb.exec("COMMIT");
    } catch {
      try {
        localDb.exec("ROLLBACK");
      } catch {
        // ignore
      }
    }
  } catch {
    // Gracefully skip if remote or local schema has not migrated 0006 yet
  }

  try {
    const dossierRows: Array<Record<string, unknown>> = [];
    if (effectiveMode === "incremental" && incrementalCutoffDate) {
      const incRes = await remoteD1.query<Record<string, unknown>>(
        `SELECT signal_id, dossier_zh_json, dossier_en_json, dossier_ja_json,
                dossier_zh_tw_json, metrics_json, source_version, updated_at
         FROM signal_dossiers
         WHERE updated_at >= ?1`,
        [`${incrementalCutoffDate}T00:00:00.000Z`]
      );
      dossierRows.push(...incRes.results);
    } else {
      let lastDossierId = "";
      while (true) {
        const page = await remoteD1.query<Record<string, unknown>>(
          `SELECT signal_id, dossier_zh_json, dossier_en_json, dossier_ja_json,
                  dossier_zh_tw_json, metrics_json, source_version, updated_at
           FROM signal_dossiers
           WHERE signal_id > ?1
           ORDER BY signal_id ASC
           LIMIT 80`,
          [lastDossierId]
        );
        if (page.results.length === 0) break;
        dossierRows.push(...page.results);
        lastDossierId = String(page.results[page.results.length - 1]!.signal_id ?? "");
        if (page.results.length < 80 || !lastDossierId) break;
      }
    }
    localDb.exec("BEGIN IMMEDIATE");
    try {
      if (effectiveMode === "full") {
        localDb.exec("DELETE FROM signal_dossiers");
      }
      const upsertDossier = localDb.prepare(`
        INSERT INTO signal_dossiers (
          signal_id, dossier_zh_json, dossier_en_json, dossier_ja_json,
          dossier_zh_tw_json, metrics_json, source_version, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(signal_id) DO UPDATE SET
          dossier_zh_json = excluded.dossier_zh_json,
          dossier_en_json = excluded.dossier_en_json,
          dossier_ja_json = excluded.dossier_ja_json,
          dossier_zh_tw_json = excluded.dossier_zh_tw_json,
          metrics_json = excluded.metrics_json,
          source_version = excluded.source_version,
          updated_at = excluded.updated_at
      `);
      for (const dr of dossierRows) {
        upsertDossier.run(
          String(dr.signal_id),
          normalizeJsonColumn(dr.dossier_zh_json, "{}"),
          normalizeJsonColumn(dr.dossier_en_json, "{}"),
          normalizeJsonColumn(dr.dossier_ja_json, "{}"),
          normalizeJsonColumn(dr.dossier_zh_tw_json, "{}"),
          normalizeJsonColumn(dr.metrics_json, "{}"),
          Math.max(1, Math.floor(Number(dr.source_version ?? 1))),
          String(dr.updated_at ?? nowIso)
        );
      }
      if (effectiveMode !== "full") {
        localDb.exec(
          "DELETE FROM signal_dossiers WHERE signal_id NOT IN (SELECT id FROM signal_items)"
        );
      }
      localDb.exec("COMMIT");
    } catch {
      try {
        localDb.exec("ROLLBACK");
      } catch {
        // ignore
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/no such table:\s*signal_dossiers/i.test(msg)) {
      console.warn("⚠️ signal_dossiers 同步告警:", msg);
    }
  }

  // Fallback: if remote `hub_stats` or `corpus_meta` was empty, recompute locally at $0 cost
  const localExecutor = createSqliteD1Executor(localDb);
  let effectiveHubStatsCount = hubRows.length;
  let effectiveCorpusMetaCount = corpusRows.length;

  if (effectiveHubStatsCount === 0 && signalRows.length > 0) {
    await localExecutor.batch(buildHubStatsRefreshStatements(nowIso));
    const hubCnt = localDb
      .prepare("SELECT COUNT(*) AS cnt FROM hub_stats")
      .get() as { cnt?: number };
    effectiveHubStatsCount = Number(hubCnt?.cnt ?? 0);
  }

  if (effectiveCorpusMetaCount === 0 && signalRows.length > 0) {
    await refreshCorpusRuntimeSnapshot(localExecutor, { nowIso });
    const metaCnt = localDb
      .prepare("SELECT COUNT(*) AS cnt FROM corpus_meta")
      .get() as { cnt?: number };
    effectiveCorpusMetaCount = Number(metaCnt?.cnt ?? 0);
  }

  // Integrity verification: verify 1:1 `signal_fts.rowid === signal_items.rowid` alignment across ALL local rows
  const totalLocalSignalsRow = localDb
    .prepare("SELECT COUNT(*) AS cnt FROM signal_items")
    .get() as { cnt?: number };
  const totalLocalSignals = Number(totalLocalSignalsRow?.cnt ?? 0);

  const totalLocalTopicsRow = localDb
    .prepare("SELECT COUNT(*) AS cnt FROM signal_topics")
    .get() as { cnt?: number };
  const totalLocalTopics = Number(totalLocalTopicsRow?.cnt ?? 0);

  const alignedRow = localDb
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM signal_fts f
       JOIN signal_items s ON s.rowid = f.rowid AND s.id = f.signal_id`
    )
    .get() as { cnt?: number };
  const signalFtsCount = Number(alignedRow?.cnt ?? 0);

  if (signalFtsCount !== totalLocalSignals) {
    throw new Error(
      `Local FTS5 rowid alignment mismatch after sync: aligned=${signalFtsCount}, signal_items=${totalLocalSignals}`
    );
  }

  return {
    syncMode: effectiveMode,
    incrementalCutoffDate,
    remoteMode: remoteD1.mode,
    dailyStatsCount: dailyRows.length,
    hubStatsCount: effectiveHubStatsCount,
    corpusMetaCount: effectiveCorpusMetaCount,
    fetchedRemoteSignalsCount: signalRows.length,
    signalItemsCount: totalLocalSignals,
    signalTopicsCount: totalLocalTopics,
    signalFtsCount,
    removedStaleSignals,
    latestDateKey: dailyRows[0]?.date_key ? String(dailyRows[0].date_key) : null,
  };
}

function applyLocalWranglerMigrations(cwd = process.cwd()): void {
  const wranglerBin = resolve(cwd, "node_modules/.bin/wrangler");
  execFileSync(
    wranglerBin,
    ["d1", "migrations", "apply", DEFAULT_D1_DATABASE_NAME, "--local"],
    {
      cwd,
      stdio: "inherit",
      env: {
        ...process.env,
        WRANGLER_LOG_PATH:
          process.env.WRANGLER_LOG_PATH || "/tmp/wrangler.log",
      },
    }
  );
}

async function main() {
  const skipMigrations = process.argv.includes("--skip-migrations");
  const skipSnapshot = process.argv.includes("--no-snapshot");
  const incremental = process.argv.includes("--incremental");
  const cwd = process.cwd();

  if (!skipMigrations) {
    console.log("🧱 确保本地 Wrangler D1 Schema 迁移为最新…");
    applyLocalWranglerMigrations(cwd);
  }

  const localSqlitePath = findLocalWranglerD1SqlitePath(cwd);
  if (!localSqlitePath) {
    throw new Error(
      "未找到本地 Wrangler D1 SQLite 文件。请先运行 `npx wrangler d1 migrations apply ai-founder-radar-db --local`。"
    );
  }

  const remoteD1 = resolveCliD1Executor({ remote: true, cwd });
  if (!remoteD1) {
    throw new Error(
      "无法初始化远端 D1 执行器：请配置 `.env.local` 中的 `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`，或先执行 `npx wrangler login`。"
    );
  }

  const localDb = new DatabaseSync(localSqlitePath);
  try {
    const summary = await syncRemoteD1ToLocalSqlite({
      remoteD1,
      localDb,
      incremental,
      logger: (msg) => console.log(msg),
    });

    console.log(
      `✅ 本地 Wrangler D1 已镜像产线最新公开数据 (syncMode=${summary.syncMode}${summary.incrementalCutoffDate ? `, cutoff=${summary.incrementalCutoffDate}` : ""}, remote=${summary.remoteMode}, 最新期数=${summary.latestDateKey ?? "N/A"}, 期数=${summary.dailyStatsCount}, 本次拉取=${summary.fetchedRemoteSignalsCount} 条, 本地总信号=${summary.signalItemsCount}, Topics=${summary.signalTopicsCount}, FTS5=${summary.signalFtsCount}, 清理旧条目=${summary.removedStaleSignals})。`
    );

    if (!skipSnapshot) {
      const localExecutor = createSqliteD1Executor(localDb);
      const snapshot = await pullSnapshotFromD1(localExecutor);
      if (!snapshot) {
        throw new Error("本地 SQLite 同步完成，但生成构建快照返回为空。");
      }
      const stats = writeBuildSnapshotFile(snapshot);
      console.log(
        `📸 本地构建快照已同步更新 -> ${BUILD_SNAPSHOT_PATH} (0 额外远端 D1 读取, activeDate=${snapshot.activeDate}, 去重信号=${stats.uniqueSignalCount} 条, 非空专题=${stats.activeTopicCount}/12, 非空信源=${stats.activeSourceCount}/8, 体积=${stats.sizeKb} KB)`
      );
    }
  } finally {
    localDb.close();
  }
}

const isDirectEntrypoint =
  Boolean(process.argv[1]) &&
  pathToFileURL(resolve(process.argv[1]!)).href === import.meta.url;

if (isDirectEntrypoint) {
  main().catch((err) => {
    console.error(
      "❌ 本地镜像同步失败:",
      err instanceof Error ? err.message : String(err)
    );
    process.exit(1);
  });
}
