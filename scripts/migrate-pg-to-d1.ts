import { config } from "dotenv";
import postgres from "postgres";
import type { D1Executor, D1StatementSpec } from "../src/db/d1";
import { resolveCliD1Executor } from "../src/db/d1-cli";
import {
  buildHubStatsRefreshStatements,
  buildSignalUpsertStatements,
  type D1SignalWriteRecord,
  executeGroupedStatementsInBatches,
  normalizeSignalWriteMetadata,
  toUtcIsoString,
} from "../src/lib/d1-write-helpers";
import { buildSafeFts5MatchQuery } from "../src/lib/fts";
import type { SignalTranslations, SummaryTranslations } from "../src/types/signal";

config({ path: ".env.local" });

function normalizePgUrl(rawUrl: string): string {
  const unbracketed = rawUrl
    .trim()
    .replace(/^(postgresql:\/\/[^:]+:)\[([^\]]+)\](@.+)$/, "$1$2$3");
  try {
    const parsed = new URL(unbracketed);
    parsed.searchParams.delete("channel_binding");
    parsed.searchParams.delete("pgbouncer");
    return parsed.toString();
  } catch {
    return unbracketed;
  }
}

function shouldUsePgTls(cleanUrl: string): boolean {
  try {
    const parsed = new URL(cleanUrl);
    if (parsed.searchParams.has("sslmode")) return false;
    const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    return host !== "localhost" && host !== "127.0.0.1" && host !== "::1";
  } catch {
    return false;
  }
}

function parsePgJson<T>(val: unknown, fallback: T): T {
  if (val === null || val === undefined) return fallback;
  if (typeof val === "string") {
    try {
      return JSON.parse(val) as T;
    } catch {
      return fallback;
    }
  }
  return val as T;
}

function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalizeJson).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${canonicalizeJson(obj[k])}`)
    .join(",")}}`;
}

interface PgSourceSnapshot {
  signals: D1SignalWriteRecord[];
  dailyStats: Array<{
    date_key: string;
    scanned_count: number;
    selected_count: number;
    estimated_read_minutes: number;
    summary_note: string;
    summary_translations: SummaryTranslations;
    updated_at_iso: string;
  }>;
  hubStats: Array<{
    hub_key: string;
    kind: string;
    slug: string;
    signal_count: number;
    revenue_count: number;
    last_modified_date: string;
    updated_at_iso: string;
  }>;
  subscribers: Array<{
    id: string;
    email: string;
    locale: string;
    status: string;
    unsubscribe_token: string;
    confirm_token: string | null;
    confirm_sent_at_iso: string | null;
    confirmed_at_iso: string | null;
    signup_ip_hash: string | null;
    last_sent_date: string | null;
    created_at_iso: string;
    updated_at_iso: string;
  }>;
  feedback: Array<{
    id: string;
    type: string;
    message: string;
    contact: string | null;
    page_path: string;
    locale: string;
    status: string;
    submitter_ip_hash: string | null;
    created_at_iso: string;
  }>;
}

async function fetchFullPostgresSnapshot(dbUrl: string): Promise<PgSourceSnapshot> {
  const cleanUrl = normalizePgUrl(dbUrl);
  const sql = postgres(cleanUrl, {
    max: 2,
    prepare: false,
    fetch_types: false,
    connect_timeout: 15,
    idle_timeout: 10,
    ...(shouldUsePgTls(cleanUrl) ? { ssl: "require" as const } : {}),
  });

  try {
    const signals: D1SignalWriteRecord[] = [];
    const pageSize = 200;
    for (let offset = 0; ; offset += pageSize) {
      const rows = await sql<Record<string, unknown>[]>`
        SELECT
          id, date_key, title_zh, title_orig, category, what_it_is, business_signal,
          indie_takeaway, metrics_badge, metric_type, tags, topics, seo_slug,
          translations, score, is_top_pick, source_platform, source_sublabel,
          source_url, published_at, created_at
        FROM signal_items
        ORDER BY created_at ASC, id ASC
        LIMIT ${pageSize} OFFSET ${offset}
      `;
      if (rows.length === 0) break;
      for (const r of rows) {
        signals.push({
          id: String(r.id),
          dateKey: String(r.date_key),
          titleZh: String(r.title_zh ?? ""),
          titleOrig: String(r.title_orig ?? ""),
          category: String(r.category ?? "launch"),
          whatItIs: String(r.what_it_is ?? ""),
          businessSignal: String(r.business_signal ?? ""),
          indieTakeaway: String(r.indie_takeaway ?? ""),
          metricsBadge: String(r.metrics_badge ?? ""),
          metricType: String(r.metric_type ?? "heat"),
          tags: parsePgJson<string[]>(r.tags, []),
          topics: Array.isArray(r.topics)
            ? (r.topics as string[])
            : parsePgJson<string[]>(r.topics, []),
          seoSlug: String(r.seo_slug ?? ""),
          translations: parsePgJson<SignalTranslations>(r.translations, {}),
          score: Number(r.score ?? 7.5),
          isTopPick: r.is_top_pick === true || r.is_top_pick === "t",
          sourcePlatform: String(r.source_platform ?? ""),
          sourceSublabel: String(r.source_sublabel ?? ""),
          sourceUrl: String(r.source_url ?? ""),
          publishedAt:
            toUtcIsoString(r.published_at as Date | string, true) ??
            new Date().toISOString(),
          createdAt:
            toUtcIsoString(r.created_at as Date | string, true) ??
            new Date().toISOString(),
        });
      }
      if (rows.length < pageSize) break;
    }

    const rawDaily = await sql<Record<string, unknown>[]>`
      SELECT
        date_key, scanned_count, selected_count, estimated_read_minutes,
        summary_note, summary_translations, updated_at
      FROM daily_stats
      ORDER BY date_key ASC
    `;
    const dailyStats = rawDaily.map((r) => ({
      date_key: String(r.date_key),
      scanned_count: Number(r.scanned_count ?? 0),
      selected_count: Number(r.selected_count ?? 0),
      estimated_read_minutes: Number(r.estimated_read_minutes ?? 5),
      summary_note: String(r.summary_note ?? ""),
      summary_translations: parsePgJson<SummaryTranslations>(
        r.summary_translations,
        {}
      ),
      updated_at_iso:
        toUtcIsoString(r.updated_at as Date | string, true) ??
        new Date().toISOString(),
    }));

    const rawHubs = await sql<Record<string, unknown>[]>`
      SELECT
        hub_key, kind, slug, signal_count, revenue_count, last_modified_date, updated_at
      FROM hub_stats
      ORDER BY hub_key ASC
    `;
    const hubStats = rawHubs.map((r) => ({
      hub_key: String(r.hub_key),
      kind: String(r.kind),
      slug: String(r.slug),
      signal_count: Number(r.signal_count ?? 0),
      revenue_count: Number(r.revenue_count ?? 0),
      last_modified_date: String(r.last_modified_date ?? ""),
      updated_at_iso:
        toUtcIsoString(r.updated_at as Date | string, true) ??
        new Date().toISOString(),
    }));

    const rawSubs = await sql<Record<string, unknown>[]>`
      SELECT
        id, email, locale, status, unsubscribe_token, confirm_token,
        confirm_sent_at, confirmed_at, signup_ip_hash, last_sent_date,
        created_at, updated_at
      FROM newsletter_subscribers
      ORDER BY created_at ASC, id ASC
    `;
    const subscribers = rawSubs.map((r) => ({
      id: String(r.id),
      email: String(r.email),
      locale: String(r.locale ?? "en"),
      status: String(r.status ?? "pending"),
      unsubscribe_token: String(r.unsubscribe_token),
      confirm_token: r.confirm_token ? String(r.confirm_token) : null,
      confirm_sent_at_iso: toUtcIsoString(
        r.confirm_sent_at as Date | string | null,
        false
      ),
      confirmed_at_iso: toUtcIsoString(
        r.confirmed_at as Date | string | null,
        false
      ),
      signup_ip_hash: r.signup_ip_hash ? String(r.signup_ip_hash) : null,
      last_sent_date: r.last_sent_date ? String(r.last_sent_date) : null,
      created_at_iso:
        toUtcIsoString(r.created_at as Date | string, true) ??
        new Date().toISOString(),
      updated_at_iso:
        toUtcIsoString(r.updated_at as Date | string, true) ??
        new Date().toISOString(),
    }));

    const rawFeedback = await sql<Record<string, unknown>[]>`
      SELECT
        id, type, message, contact, page_path, locale, status, submitter_ip_hash, created_at
      FROM user_feedback
      ORDER BY created_at ASC, id ASC
    `;
    const feedback = rawFeedback.map((r) => ({
      id: String(r.id),
      type: String(r.type ?? "suggestion"),
      message: String(r.message ?? ""),
      contact: r.contact ? String(r.contact) : null,
      page_path: String(r.page_path ?? "/"),
      locale: String(r.locale ?? "en"),
      status: String(r.status ?? "open"),
      submitter_ip_hash: r.submitter_ip_hash ? String(r.submitter_ip_hash) : null,
      created_at_iso:
        toUtcIsoString(r.created_at as Date | string, true) ??
        new Date().toISOString(),
    }));

    return { signals, dailyStats, hubStats, subscribers, feedback };
  } finally {
    await sql.end({ timeout: 2 });
  }
}

async function migrateSnapshotIntoD1(
  label: string,
  d1: D1Executor,
  snapshot: PgSourceSnapshot,
  forceOverwrite = false
): Promise<void> {
  console.log(`\n🚚 [${label}] 开始写入 D1 (mode=${d1.mode})...`);

  let signalsToWrite = snapshot.signals;
  if (!forceOverwrite) {
    const existingRes = await d1.query<{ id: string }>(
      `SELECT s.id
       FROM signal_items s
       JOIN signal_fts f ON f.rowid = s.rowid AND f.signal_id = s.id`
    );
    const existingIds = new Set(existingRes.results.map((r) => r.id));
    signalsToWrite = snapshot.signals.filter((s) => !existingIds.has(s.id));
    if (existingIds.size > 0) {
      console.log(
        `  ↺ [${label}] 检测到已有完整对齐记录 ${existingIds.size} 条，断点续传剩余 ${signalsToWrite.length} 条...`
      );
    }
  }

  // 1. signal_items + signal_topics + rowid-aligned signal_fts
  const signalGroups = signalsToWrite.map((sig) =>
    buildSignalUpsertStatements(sig, "id")
  );
  await executeGroupedStatementsInBatches(d1, signalGroups, 36);
  console.log(
    `  ✓ [${label}] signal_items + signal_topics + signal_fts 已同步 (总计 ${snapshot.signals.length} 条)`
  );

  // 2. daily_stats (initialize static_deployed_at = updated_at for historical parity)
  const dailyGroups: D1StatementSpec[][] = snapshot.dailyStats.map((d) => [
    {
      sql: `INSERT INTO daily_stats (
              date_key, scanned_count, selected_count, estimated_read_minutes,
              summary_note, summary_translations_json, updated_at, static_deployed_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
            ON CONFLICT(date_key) DO UPDATE SET
              scanned_count = excluded.scanned_count,
              selected_count = excluded.selected_count,
              estimated_read_minutes = excluded.estimated_read_minutes,
              summary_note = excluded.summary_note,
              summary_translations_json = excluded.summary_translations_json,
              updated_at = excluded.updated_at,
              static_deployed_at = COALESCE(daily_stats.static_deployed_at, excluded.static_deployed_at)`,
      params: [
        d.date_key,
        d.scanned_count,
        d.selected_count,
        d.estimated_read_minutes,
        d.summary_note,
        JSON.stringify(d.summary_translations ?? {}),
        d.updated_at_iso,
        d.updated_at_iso,
      ],
    },
  ]);
  await executeGroupedStatementsInBatches(d1, dailyGroups, 36);
  console.log(`  ✓ [${label}] daily_stats 已同步 (${snapshot.dailyStats.length} 条)`);

  // 3. hub_stats (seed all Supabase rows, then refresh live counts from signal_items/signal_topics in SQL)
  const hubGroups: D1StatementSpec[][] = snapshot.hubStats.map((h) => [
    {
      sql: `INSERT INTO hub_stats (
              hub_key, kind, slug, signal_count, revenue_count, last_modified_date, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
            ON CONFLICT(hub_key) DO UPDATE SET
              kind = excluded.kind,
              slug = excluded.slug,
              signal_count = excluded.signal_count,
              revenue_count = excluded.revenue_count,
              last_modified_date = excluded.last_modified_date,
              updated_at = excluded.updated_at`,
      params: [
        h.hub_key,
        h.kind,
        h.slug,
        h.signal_count,
        h.revenue_count,
        h.last_modified_date,
        h.updated_at_iso,
      ],
    },
  ]);
  await executeGroupedStatementsInBatches(d1, hubGroups, 36);
  await d1.batch(buildHubStatsRefreshStatements());
  console.log(`  ✓ [${label}] hub_stats 已同步并完成 SQL 聚合校准 (${snapshot.hubStats.length} 条)`);

  // 4. newsletter_subscribers
  const subGroups: D1StatementSpec[][] = snapshot.subscribers.map((s) => [
    {
      sql: `INSERT INTO newsletter_subscribers (
              id, email, locale, status, unsubscribe_token, confirm_token,
              confirm_sent_at, confirmed_at, signup_ip_hash, last_sent_date,
              created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
            ON CONFLICT(id) DO UPDATE SET
              email = excluded.email,
              locale = excluded.locale,
              status = excluded.status,
              unsubscribe_token = excluded.unsubscribe_token,
              confirm_token = excluded.confirm_token,
              confirm_sent_at = excluded.confirm_sent_at,
              confirmed_at = excluded.confirmed_at,
              signup_ip_hash = excluded.signup_ip_hash,
              last_sent_date = excluded.last_sent_date,
              updated_at = excluded.updated_at`,
      params: [
        s.id,
        s.email,
        s.locale,
        s.status,
        s.unsubscribe_token,
        s.confirm_token,
        s.confirm_sent_at_iso,
        s.confirmed_at_iso,
        s.signup_ip_hash,
        s.last_sent_date,
        s.created_at_iso,
        s.updated_at_iso,
      ],
    },
  ]);
  await executeGroupedStatementsInBatches(d1, subGroups, 36);
  console.log(
    `  ✓ [${label}] newsletter_subscribers 已同步 (${snapshot.subscribers.length} 条)`
  );

  // 5. user_feedback
  const fbGroups: D1StatementSpec[][] = snapshot.feedback.map((f) => [
    {
      sql: `INSERT INTO user_feedback (
              id, type, message, contact, page_path, locale, status, submitter_ip_hash, created_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
            ON CONFLICT(id) DO UPDATE SET
              type = excluded.type,
              message = excluded.message,
              contact = excluded.contact,
              page_path = excluded.page_path,
              locale = excluded.locale,
              status = excluded.status,
              submitter_ip_hash = excluded.submitter_ip_hash`,
      params: [
        f.id,
        f.type,
        f.message,
        f.contact,
        f.page_path,
        f.locale,
        f.status,
        f.submitter_ip_hash,
        f.created_at_iso,
      ],
    },
  ]);
  await executeGroupedStatementsInBatches(d1, fbGroups, 36);
  console.log(
    `  ✓ [${label}] user_feedback 已同步 (${snapshot.feedback.length} 条)`
  );
}

async function verifyReconciliationAndPlans(
  label: string,
  d1: D1Executor,
  snapshot: PgSourceSnapshot
): Promise<void> {
  console.log(`\n🔍 [${label}] 开始执行 5 项一致性对账与 EXPLAIN QUERY PLAN 审计...`);

  const expectedTopicLinks = snapshot.signals.reduce(
    (sum, sig) => sum + normalizeSignalWriteMetadata(sig).topics.length,
    0
  );
  const expectedLatestDate =
    [...snapshot.dailyStats]
      .map((d) => d.date_key)
      .sort()
      .reverse()[0] ?? "";

  const summaryRow = await d1.first<{
    signal_items_count: number;
    daily_stats_count: number;
    hub_stats_count: number;
    subscribers_count: number;
    feedback_count: number;
    signal_topics_count: number;
    signal_fts_count: number;
    fts_rowid_mismatch: number;
    latest_date: string | null;
    undeployed_daily_count: number;
  }>(`
    SELECT
      (SELECT COUNT(*) FROM signal_items) AS signal_items_count,
      (SELECT COUNT(*) FROM daily_stats) AS daily_stats_count,
      (SELECT COUNT(*) FROM hub_stats) AS hub_stats_count,
      (SELECT COUNT(*) FROM newsletter_subscribers) AS subscribers_count,
      (SELECT COUNT(*) FROM user_feedback) AS feedback_count,
      (SELECT COUNT(*) FROM signal_topics) AS signal_topics_count,
      (SELECT COUNT(*) FROM signal_fts) AS signal_fts_count,
      (SELECT COUNT(*) FROM signal_fts f LEFT JOIN signal_items s ON s.rowid = f.rowid AND s.id = f.signal_id WHERE s.rowid IS NULL) AS fts_rowid_mismatch,
      (SELECT MAX(date_key) FROM daily_stats) AS latest_date,
      (SELECT COUNT(*) FROM daily_stats WHERE static_deployed_at IS NULL OR static_deployed_at < updated_at) AS undeployed_daily_count
  `);

  if (!summaryRow) {
    throw new Error(`[${label}] Failed to query reconciliation summary`);
  }

  // Check 1: 5-table exact row counts
  const mismatches: string[] = [];
  if (summaryRow.signal_items_count !== snapshot.signals.length) {
    mismatches.push(
      `signal_items (${summaryRow.signal_items_count} !== ${snapshot.signals.length})`
    );
  }
  if (summaryRow.daily_stats_count !== snapshot.dailyStats.length) {
    mismatches.push(
      `daily_stats (${summaryRow.daily_stats_count} !== ${snapshot.dailyStats.length})`
    );
  }
  if (summaryRow.hub_stats_count < snapshot.hubStats.length) {
    mismatches.push(
      `hub_stats (${summaryRow.hub_stats_count} < ${snapshot.hubStats.length})`
    );
  }
  if (summaryRow.subscribers_count !== snapshot.subscribers.length) {
    mismatches.push(
      `newsletter_subscribers (${summaryRow.subscribers_count} !== ${snapshot.subscribers.length})`
    );
  }
  if (summaryRow.feedback_count !== snapshot.feedback.length) {
    mismatches.push(
      `user_feedback (${summaryRow.feedback_count} !== ${snapshot.feedback.length})`
    );
  }
  if (mismatches.length > 0) {
    throw new Error(`[${label}] 5-table count mismatch: ${mismatches.join(", ")}`);
  }
  console.log(
    `  ✅ [对账 1/5] 5 表总行数 100% 对齐 (signals=${summaryRow.signal_items_count}, daily=${summaryRow.daily_stats_count}, hubs=${summaryRow.hub_stats_count}, subs=${summaryRow.subscribers_count}, feedback=${summaryRow.feedback_count})`
  );

  // Check 2: signal_topics & rowid-aligned signal_fts
  if (summaryRow.signal_topics_count !== expectedTopicLinks) {
    throw new Error(
      `[${label}] signal_topics count mismatch: ${summaryRow.signal_topics_count} !== ${expectedTopicLinks}`
    );
  }
  if (summaryRow.signal_fts_count !== snapshot.signals.length) {
    throw new Error(
      `[${label}] signal_fts count mismatch: ${summaryRow.signal_fts_count} !== ${snapshot.signals.length}`
    );
  }
  if (summaryRow.fts_rowid_mismatch !== 0) {
    throw new Error(
      `[${label}] signal_fts rowid alignment broken: ${summaryRow.fts_rowid_mismatch} mismatched rows`
    );
  }
  console.log(
    `  ✅ [对账 2/5] signal_topics (${summaryRow.signal_topics_count} 条关联) 与 signal_fts (${summaryRow.signal_fts_count} 条，rowid 零偏移) 100% 对齐`
  );

  // Check 3: latest date_key & static_deployed_at initialization
  if ((summaryRow.latest_date ?? "") !== expectedLatestDate) {
    throw new Error(
      `[${label}] latest date_key mismatch: ${summaryRow.latest_date} !== ${expectedLatestDate}`
    );
  }
  if (summaryRow.undeployed_daily_count !== 0) {
    throw new Error(
      `[${label}] daily_stats static_deployed_at initialization incomplete (${summaryRow.undeployed_daily_count} rows missing)`
    );
  }
  console.log(
    `  ✅ [对账 3/5] 最新 date_key (${summaryRow.latest_date}) 及存量 static_deployed_at 初始化 100% 校验通过`
  );

  // Check 4: 50 random translations_json deep sample check
  const samplePool = [...snapshot.signals];
  for (let i = samplePool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [samplePool[i], samplePool[j]] = [samplePool[j]!, samplePool[i]!];
  }
  const sample = samplePool.slice(0, Math.min(50, samplePool.length));
  if (sample.length > 0) {
    const placeholders = sample.map((_, idx) => `?${idx + 1}`).join(", ");
    const d1SampleRes = await d1.query<{ id: string; translations_json: string }>(
      `SELECT id, translations_json FROM signal_items WHERE id IN (${placeholders})`,
      sample.map((s) => s.id)
    );
    const byId = new Map(
      d1SampleRes.results.map((r) => [r.id, r.translations_json])
    );
    for (const expected of sample) {
      const actualRaw = byId.get(expected.id);
      if (!actualRaw) {
        throw new Error(`[${label}] Missing sampled row in D1: ${expected.id}`);
      }
      const expectedCanon = canonicalizeJson(expected.translations ?? {});
      const actualCanon = canonicalizeJson(JSON.parse(actualRaw));
      if (expectedCanon !== actualCanon) {
        throw new Error(
          `[${label}] translations_json mismatch on sampled id ${expected.id}`
        );
      }
    }
  }
  console.log(
    `  ✅ [对账 4/5] 随机抽样 ${sample.length} 条四语种 translations_json 深度一致性 100% 通过`
  );

  // Check 5: Multi-locale & symbol FTS5 queries + EXPLAIN QUERY PLAN verification
  const ftsProbes = [
    { name: "EN", q: "SaaS" },
    { name: "ZH", q: "变现" },
    { name: "ZH-TW", q: "變現" },
    { name: "JA", q: "開発" },
    { name: "Symbol/MRR", q: "MRR" },
  ];
  const probeHits: string[] = [];
  for (const probe of ftsProbes) {
    const matchExpr = buildSafeFts5MatchQuery(probe.q);
    if (!matchExpr) {
      throw new Error(`Unexpected null FTS query for ${probe.q}`);
    }
    const res = await d1.query<{ id: string }>(
      `SELECT s.id
       FROM signal_fts
       JOIN signal_items s ON s.rowid = signal_fts.rowid
       WHERE signal_fts MATCH ?1
       ORDER BY s.score DESC, s.date_key DESC
       LIMIT 5`,
      [matchExpr]
    );
    if (res.results.length === 0) {
      throw new Error(`[${label}] FTS5 probe '${probe.name}:${probe.q}' returned 0 hits`);
    }
    probeHits.push(`${probe.name}(${res.results.length})`);
  }
  console.log(
    `  ✅ [对账 5/5] 中/繁/日/英/MRR 五维 FTS5 倒排检索全部命中: ${probeHits.join(", ")}`
  );

  // EXPLAIN QUERY PLAN audit
  const planChecks: Array<{
    name: string;
    sql: string;
    params?: readonly (string | number)[];
    mustInclude?: string;
    forbidTempBtree?: boolean;
    forbidUnindexedFtsScan?: boolean;
  }> = [
    {
      name: "Detail PK Lookup",
      sql: "EXPLAIN QUERY PLAN SELECT id, title_zh FROM signal_items WHERE id = ?1",
      params: [snapshot.signals[0]?.id ?? "sig-1"],
      mustInclude: "SEARCH",
      forbidTempBtree: true,
    },
    {
      name: "Daily Archive",
      sql: "EXPLAIN QUERY PLAN SELECT id, title_zh FROM signal_items WHERE date_key = ?1 ORDER BY score DESC LIMIT 80",
      params: [expectedLatestDate],
      mustInclude: "signal_items_date_score_idx",
      forbidTempBtree: true,
    },
    {
      name: "Topic Hub",
      sql: "EXPLAIN QUERY PLAN SELECT s.id FROM signal_topics st JOIN signal_items s ON s.id = st.signal_id WHERE st.topic_slug = ?1 ORDER BY st.date_key DESC, st.score DESC LIMIT 60",
      params: ["ai-agents"],
      mustInclude: "PRIMARY KEY",
      forbidTempBtree: true,
    },
    {
      name: "Source Hub",
      sql: "EXPLAIN QUERY PLAN SELECT id FROM signal_items WHERE source_platform = ?1 ORDER BY date_key DESC, score DESC LIMIT 60",
      params: ["reddit"],
      mustInclude: "signal_items_platform_date_score_idx",
      forbidTempBtree: true,
    },
    {
      name: "Sitemap Covering Index",
      sql: "EXPLAIN QUERY PLAN SELECT id, seo_slug, date_key, score FROM signal_items WHERE score >= 6.3 AND seo_slug != '' ORDER BY date_key DESC, score DESC LIMIT 1000 OFFSET 0",
      mustInclude: "USING COVERING INDEX signal_items_indexable_covering_idx",
      forbidTempBtree: true,
    },
    {
      name: "FTS5 O(1) RowID Delete",
      sql: "EXPLAIN QUERY PLAN DELETE FROM signal_fts WHERE rowid = ?1",
      params: [1],
      mustInclude: "0:=",
      forbidTempBtree: true,
      forbidUnindexedFtsScan: true,
    },
    {
      name: "FTS5 Match Join",
      sql: "EXPLAIN QUERY PLAN SELECT s.id FROM signal_fts JOIN signal_items s ON s.rowid = signal_fts.rowid WHERE signal_fts MATCH ?1 LIMIT 24",
      params: ['"saas"*'],
      mustInclude: "INTEGER PRIMARY KEY",
      forbidTempBtree: true,
    },
  ];

  for (const check of planChecks) {
    const planRes = await d1.query<{ detail?: string }>(check.sql, check.params);
    const details = planRes.results.map((r) => String(r.detail ?? "")).join(" | ");
    if (check.mustInclude && !details.includes(check.mustInclude)) {
      throw new Error(
        `[${label}] EXPLAIN QUERY PLAN '${check.name}' did not hit expected index '${check.mustInclude}'. Got: ${details}`
      );
    }
    if (check.forbidTempBtree && details.includes("USE TEMP B-TREE")) {
      throw new Error(
        `[${label}] EXPLAIN QUERY PLAN '${check.name}' triggered forbidden USE TEMP B-TREE: ${details}`
      );
    }
    if (
      check.forbidUnindexedFtsScan &&
      details.includes("SCAN signal_fts VIRTUAL TABLE INDEX 0:") &&
      !details.includes("0:=") &&
      !details.includes("0:M")
    ) {
      throw new Error(
        `[${label}] EXPLAIN QUERY PLAN '${check.name}' triggered full FTS scan: ${details}`
      );
    }
  }
  console.log(
    `  ✅ [EXPLAIN QUERY PLAN] 详情/归档/Topic Hub/Source Hub/Sitemap(USING COVERING INDEX)/FTS5(0:= & INTEGER PRIMARY KEY) 全部命中索引且零 USE TEMP B-TREE！`
  );
}

async function main() {
  const dbUrl = process.env.DATABASE_URL?.trim();
  if (!dbUrl) {
    console.error("❌ 未找到 DATABASE_URL，无法读取 Supabase 源数据。");
    process.exit(1);
  }

  const onlyLocal = process.argv.includes("--local-only");
  const onlyRemote = process.argv.includes("--remote-only");
  const forceOverwrite = process.argv.includes("--force");

  console.log("📥 正在从 Supabase PostgreSQL 全量分页拉取 5 张业务表...");
  const snapshot = await fetchFullPostgresSnapshot(dbUrl);
  console.log(
    `📦 Supabase 快照读取完成: signal_items=${snapshot.signals.length}, daily_stats=${snapshot.dailyStats.length}, hub_stats=${snapshot.hubStats.length}, subscribers=${snapshot.subscribers.length}, feedback=${snapshot.feedback.length}`
  );

  if (!onlyRemote) {
    const localD1 = resolveCliD1Executor({ remote: false });
    if (localD1) {
      await migrateSnapshotIntoD1("LOCAL-D1", localD1, snapshot, forceOverwrite);
      await verifyReconciliationAndPlans("LOCAL-D1", localD1, snapshot);
    } else if (onlyLocal) {
      throw new Error(
        "未找到本地 .wrangler D1 数据库文件，请先运行 wrangler d1 migrations apply ai-founder-radar-db --local"
      );
    }
  }

  if (!onlyLocal) {
    const remoteD1 = resolveCliD1Executor({ remote: true });
    if (!remoteD1) {
      throw new Error("无法解析远端 D1 执行器，请检查 Wrangler 登录状态或 CLOUDFLARE_API_TOKEN");
    }
    await migrateSnapshotIntoD1("REMOTE-D1", remoteD1, snapshot, forceOverwrite);
    await verifyReconciliationAndPlans("REMOTE-D1", remoteD1, snapshot);
  }

  console.log("\n🎉 Supabase -> Cloudflare D1 历史数据全量迁移与 5 项一致性对账全部完成！");
}

main().catch((err) => {
  console.error(
    "❌ 迁移失败:",
    err instanceof Error ? err.message : String(err)
  );
  process.exit(1);
});
