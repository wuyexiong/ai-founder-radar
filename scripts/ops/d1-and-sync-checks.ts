import { execFileSync } from "node:child_process";
import type { D1Executor } from "../../src/db/d1";
import { collectD1AnalyticsMetrics } from "./traffic-checks";
import {
  FREE_TIER_LIMITS,
  formatPct,
  getWranglerBin,
  parseSourceBreakdownZeroes,
  summarizeSql,
  type D1HealthSnapshot,
  type D1InsightRow,
  type DbSectionsResult,
  type FeedbackRow,
  type OpsSection,
  type ProductSubmissionRow,
  type SyncRunRow,
  type WranglerProjectMeta,
} from "./types-and-http";

export function runWranglerD1Insights(
  databaseName: string,
  sortBy: "reads" | "time",
  sortType: "sum" | "avg",
  limit: number,
  cwd = process.cwd()
): D1InsightRow[] {
  const out = execFileSync(
    getWranglerBin(cwd),
    [
      "d1",
      "insights",
      databaseName,
      "--time-period",
      "1d",
      "--sort-by",
      sortBy,
      "--sort-type",
      sortType,
      "--limit",
      String(limit),
      "--json",
    ],
    {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        WRANGLER_LOG_PATH: process.env.WRANGLER_LOG_PATH || "/tmp/wrangler.log",
      },
    }
  );
  const parsed = JSON.parse(out) as D1InsightRow[];
  return Array.isArray(parsed) ? parsed : [];
}

export async function collectD1DatabaseSections(params: {
  d1: D1Executor;
  sections: ReadonlySet<OpsSection>;
  limit: number;
  meta: WranglerProjectMeta;
  token: string | null;
  accountId: string | null;
  local: boolean;
  checkFts: boolean;
  warnings: string[];
}): Promise<DbSectionsResult> {
  const {
    d1,
    sections,
    limit,
    meta,
    token,
    accountId,
    local,
    checkFts,
    warnings,
  } = params;

  const since24hIso = new Date(Date.now() - 24 * 3600 * 1000).toISOString();

  // Discover existing tables so optional newer tables (e.g., signal_dossiers) degrade gracefully
  const tablesRes = await d1.query<{ name: string }>(
    `SELECT name FROM sqlite_master WHERE type = 'table'`
  );
  const existingTables = new Set(tablesRes.results.map((r) => r.name));

  const out: DbSectionsResult = {};

  if (sections.has("d1")) {
    const knownTables = [
      "signal_items",
      "signal_topics",
      "signal_fts",
      "daily_stats",
      "hub_stats",
      "weekly_revenue_reports",
      "signal_dossiers",
      "corpus_meta",
      "sync_runs",
      "product_submissions",
      "user_feedback",
      "newsletter_subscribers",
    ].filter((t) => existingTables.has(t));

    const countSelects = knownTables
      .map((t) => `(SELECT COUNT(*) FROM ${t}) AS "${t}"`)
      .join(", ");

    const statements: Array<{ sql: string }> = [
      { sql: `SELECT ${countSelects}` },
    ];
    let migIdx = -1;
    if (existingTables.has("d1_migrations")) {
      migIdx = statements.length;
      statements.push({
        sql: `SELECT id, name, applied_at FROM d1_migrations ORDER BY id DESC`,
      });
    }

    const batchRes = await d1.batch<Record<string, unknown>>(statements);
    const countsRow = batchRes[0]?.results[0] ?? {};
    const tableCounts: Record<string, number> = {};
    for (const t of knownTables) {
      tableCounts[t] = Number(countsRow[t] ?? 0);
    }

    const signalItemsCount = tableCounts.signal_items ?? 0;
    const signalFtsCount = tableCounts.signal_fts ?? 0;
    const countMismatch = signalItemsCount !== signalFtsCount;

    let missingInFts: number | null = null;
    let orphanInFts: number | null = null;
    let mismatchedId: number | null = null;
    let ftsMode: "count-only" | "deep-rowid" = "count-only";

    // Only run deep LEFT JOIN rowid scan when explicitly requested (--check-fts) or counts diverge
    if (checkFts || countMismatch) {
      ftsMode = "deep-rowid";
      const ftsRes = await d1.first<Record<string, unknown>>(
        `SELECT
          (SELECT COUNT(*) FROM signal_items s LEFT JOIN signal_fts f ON f.rowid = s.rowid WHERE f.rowid IS NULL) AS missing_in_fts,
          (SELECT COUNT(*) FROM signal_fts f LEFT JOIN signal_items s ON s.rowid = f.rowid WHERE s.rowid IS NULL) AS orphan_in_fts,
          (SELECT COUNT(*) FROM signal_items s JOIN signal_fts f ON f.rowid = s.rowid WHERE f.signal_id != s.id) AS mismatched_id`
      );
      missingInFts = Number(ftsRes?.missing_in_fts ?? 0);
      orphanInFts = Number(ftsRes?.orphan_in_fts ?? 0);
      mismatchedId = Number(ftsRes?.mismatched_id ?? 0);
    }

    const migRows = (
      migIdx >= 0 ? batchRes[migIdx]?.results ?? [] : []
    ) as Array<{
      id: number;
      name: string;
      applied_at: string;
    }>;
    const latestMig = migRows[0]
      ? {
          id: Number(migRows[0].id),
          name: String(migRows[0].name),
          appliedAt: String(migRows[0].applied_at),
        }
      : null;

    const metaSizeAfter = (
      batchRes[0]?.meta as { size_after?: unknown } | undefined
    )?.size_after;
    let sizeBytes: number | null =
      typeof metaSizeAfter === "number" ? metaSizeAfter : null;
    let metrics24h: D1HealthSnapshot["metrics24h"] = null;
    let prev24h: D1HealthSnapshot["prev24h"] = null;
    let topReadsQueries: D1HealthSnapshot["topReadsQueries"] = [];
    let slowestQueries: D1HealthSnapshot["slowestQueries"] = [];

    if (!local && token && accountId) {
      try {
        const analytics = await collectD1AnalyticsMetrics(
          token,
          accountId,
          meta.databaseId
        );
        metrics24h = analytics.metrics24h;
        prev24h = analytics.prev24h;
        if (analytics.sizeBytes != null) sizeBytes = analytics.sizeBytes;
      } catch (err) {
        warnings.push(
          `D1 GraphQL analytics unavailable: ${err instanceof Error ? err.message : String(err)}`
        );
      }

      try {
        const byReads = runWranglerD1Insights(
          meta.databaseName,
          "reads",
          "sum",
          5
        );
        topReadsQueries = byReads.map((q) => ({
          runs: q.numberOfTimesRun,
          totalRead: q.totalRowsRead,
          avgRead: Number(q.avgRowsRead.toFixed(1)),
          avgMs: Number(q.avgDurationMs.toFixed(2)),
          efficiencyPct:
            q.queryEfficiency != null
              ? Math.round(q.queryEfficiency * 100)
              : null,
          sql: summarizeSql(q.query),
        }));

        const bySlowest = runWranglerD1Insights(
          meta.databaseName,
          "time",
          "avg",
          5
        );
        slowestQueries = bySlowest.map((q) => ({
          runs: q.numberOfTimesRun,
          avgMs: Number(q.avgDurationMs.toFixed(2)),
          avgRead: Number(q.avgRowsRead.toFixed(1)),
          totalRead: q.totalRowsRead,
          efficiencyPct:
            q.queryEfficiency != null
              ? Math.round(q.queryEfficiency * 100)
              : null,
          sql: summarizeSql(q.query),
        }));
      } catch (err) {
        warnings.push(
          `wrangler d1 insights unavailable: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    out.d1 = {
      databaseName: meta.databaseName,
      databaseId: meta.databaseId,
      sizeBytes,
      sizeQuotaPct:
        sizeBytes != null
          ? formatPct(sizeBytes, FREE_TIER_LIMITS.d1StorageBytes)
          : null,
      tableCounts,
      ftsAlignment: {
        mode: ftsMode,
        signalItemsCount,
        signalFtsCount,
        missingInFts,
        orphanInFts,
        mismatchedId,
        healthy:
          ftsMode === "deep-rowid"
            ? missingInFts === 0 && orphanInFts === 0 && mismatchedId === 0
            : !countMismatch,
      },
      latestMigration: latestMig,
      appliedMigrationsCount: migRows.length,
      metrics24h,
      prev24h,
      topReadsQueries,
      slowestQueries,
    };
  }

  if (
    sections.has("submissions") &&
    existingTables.has("product_submissions")
  ) {
    const res = await d1.batch<Record<string, unknown>>([
      {
        sql: `SELECT status, COUNT(*) AS cnt FROM product_submissions GROUP BY status`,
      },
      {
        sql: `SELECT COUNT(*) AS cnt FROM product_submissions WHERE created_at >= ?1`,
        params: [since24hIso],
      },
      {
        sql: `SELECT id, product_name, product_url, tagline, metrics_proof, contact_email, tier, locale, status, submitter_ip_hash, created_at
              FROM product_submissions
              ORDER BY created_at DESC
              LIMIT ?1`,
        params: [limit],
      },
    ]);

    const byStatus: Record<string, number> = {};
    let total = 0;
    for (const row of res[0]?.results ?? []) {
      const cnt = Number(row.cnt ?? 0);
      byStatus[String(row.status)] = cnt;
      total += cnt;
    }
    const last24hCount = Number(res[1]?.results[0]?.cnt ?? 0);
    const recent = (res[2]?.results ?? []) as unknown as ProductSubmissionRow[];

    const ipGroups = new Map<string, string[]>();
    for (const row of recent) {
      if (!row.submitter_ip_hash) continue;
      const list = ipGroups.get(row.submitter_ip_hash) ?? [];
      list.push(row.product_name);
      ipGroups.set(row.submitter_ip_hash, list);
    }
    const duplicateIpHashes = Array.from(ipGroups.entries())
      .filter(([, products]) => products.length > 1)
      .map(([hash, products]) => ({
        ipHashPrefix: hash.slice(0, 10),
        count: products.length,
        products,
      }));

    out.submissions = {
      total,
      byStatus,
      last24hCount,
      duplicateIpHashes,
      recent,
    };
  }

  if (sections.has("feedback")) {
    const res = await d1.batch<Record<string, unknown>>([
      {
        sql: `SELECT status, COUNT(*) AS cnt FROM user_feedback GROUP BY status`,
      },
      {
        sql: `SELECT COUNT(*) AS cnt FROM user_feedback WHERE created_at >= ?1`,
        params: [since24hIso],
      },
      {
        sql: `SELECT id, type, message, contact, page_path, locale, status, created_at
              FROM user_feedback
              ORDER BY created_at DESC
              LIMIT ?1`,
        params: [limit],
      },
      {
        sql: `SELECT status, COUNT(*) AS cnt FROM newsletter_subscribers GROUP BY status`,
      },
      {
        sql: `SELECT COUNT(*) AS cnt FROM newsletter_subscribers WHERE created_at >= ?1`,
        params: [since24hIso],
      },
    ]);

    const feedbackByStatus: Record<string, number> = {};
    let feedbackTotal = 0;
    for (const row of res[0]?.results ?? []) {
      const cnt = Number(row.cnt ?? 0);
      feedbackByStatus[String(row.status)] = cnt;
      feedbackTotal += cnt;
    }

    const newsletterByStatus: Record<string, number> = {};
    let newsletterTotal = 0;
    for (const row of res[3]?.results ?? []) {
      const cnt = Number(row.cnt ?? 0);
      newsletterByStatus[String(row.status)] = cnt;
      newsletterTotal += cnt;
    }

    out.feedback = {
      feedbackTotal,
      feedbackByStatus,
      feedbackLast24hCount: Number(res[1]?.results[0]?.cnt ?? 0),
      recentFeedback: (res[2]?.results ?? []) as unknown as FeedbackRow[],
      newsletterTotal,
      newsletterByStatus,
      newsletterLast24hCount: Number(res[4]?.results[0]?.cnt ?? 0),
    };
  }

  if (sections.has("sync") && existingTables.has("sync_runs")) {
    const res = await d1.query<SyncRunRow>(
      `SELECT id, date_key, run_mode, status, scanned_count, fetched_count, selected_count,
              llm_attempted, llm_failed, duration_ms, source_breakdown_json, created_at
       FROM sync_runs
       ORDER BY rowid DESC
       LIMIT 6`
    );

    const zeroCounter = new Map<string, number>();
    const recent = res.results.map((r) => {
      const zeroes = parseSourceBreakdownZeroes(r.source_breakdown_json);
      for (const s of zeroes) {
        zeroCounter.set(s, (zeroCounter.get(s) ?? 0) + 1);
      }
      return {
        dateKey: r.date_key,
        runMode: r.run_mode,
        status: r.status,
        scannedCount: Number(r.scanned_count),
        fetchedCount: Number(r.fetched_count),
        selectedCount: Number(r.selected_count),
        llmAttempted: Number(r.llm_attempted),
        llmFailed: Number(r.llm_failed),
        durationSec: Math.round(Number(r.duration_ms) / 1000),
        createdAt: r.created_at,
        zeroFetchedSources: zeroes,
      };
    });

    const repeatedZeroSources = Array.from(zeroCounter.entries())
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1])
      .map(([source, zeroCount]) => ({
        source,
        zeroCount,
        totalRuns: recent.length,
      }));

    out.sync = { recent, repeatedZeroSources };
  }

  return out;
}
