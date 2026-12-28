import { randomUUID } from "node:crypto";
import type { D1Executor, D1StatementSpec } from "@/db/d1";
import {
  type OpsAlertResult,
  type OpsAlertSeverity,
  sendOpsAlert,
} from "@/lib/ops-alert";
import { SOURCE_PLATFORMS } from "@/lib/seo-taxonomy";
import type { SyncCollectorQuotas } from "@/lib/sync-schedule";
import type { SignalItem, SourcePlatform } from "@/types/signal";

export type SyncRunMode = "primary" | "supplement" | "manual";

export type SyncRunStatus =
  | "ok"
  | "all_sources_empty"
  | "all_llm_failed"
  | "zero_selected";

export interface SourceRunMetric {
  quota: number;
  fetched: number;
  inserted: number;
}

export type SourceBreakdownMap = Record<SourcePlatform, SourceRunMetric>;

export interface SyncRunAuditInput {
  id?: string;
  dateKey: string;
  runMode: SyncRunMode;
  status: SyncRunStatus;
  scannedCount: number;
  fetchedCount: number;
  selectedCount: number;
  llmAttempted: number;
  llmFailed: number;
  durationMs: number;
  sourceBreakdown: SourceBreakdownMap;
  createdAt?: string;
}

export interface SyncRunAuditRow {
  id: string;
  date_key: string;
  run_mode: string;
  status: string;
  scanned_count: number;
  fetched_count: number;
  selected_count: number;
  llm_attempted: number;
  llm_failed: number;
  duration_ms: number;
  source_breakdown_json: string;
  created_at: string;
}

export interface SilentSourceOutage {
  platform: SourcePlatform;
  consecutiveZeroDays: number;
  affectedDateKeys: string[];
  isCoreRevenueSource: boolean;
}

export interface SourceOutageEvaluation {
  outages: SilentSourceOutage[];
  severity: OpsAlertSeverity;
  summary: string;
}

export const CORE_REVENUE_PLATFORMS: ReadonlySet<SourcePlatform> = new Set([
  "trustmrr",
  "acquire",
  "empireflippers",
  "microns",
  "skool",
  "appstore",
]);

export const DEFAULT_CONSECUTIVE_ZERO_DAYS = 2;
export const DEFAULT_SYNC_HEALTH_LOOKBACK_RUNS = 30;
export const DEFAULT_SYNC_HEALTH_LOOKBACK_DAYS = 14;

function toNonNegInt(n: number): number {
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

export function buildSourceBreakdown(params: {
  quotas: SyncCollectorQuotas;
  fetchedCounts: Partial<Record<SourcePlatform, number>>;
  insertedItems?: readonly Pick<SignalItem, "sourcePlatform">[];
}): SourceBreakdownMap {
  const insertedCounts = new Map<SourcePlatform, number>();
  for (const item of params.insertedItems ?? []) {
    insertedCounts.set(
      item.sourcePlatform,
      (insertedCounts.get(item.sourcePlatform) ?? 0) + 1
    );
  }

  const quotaByPlatform: Record<SourcePlatform, number> = {
    producthunt: toNonNegInt(params.quotas.producthunt),
    hackernews: toNonNegInt(params.quotas.showHn + params.quotas.askHn),
    indiehackers: toNonNegInt(params.quotas.indiehackers),
    acquire: toNonNegInt(params.quotas.acquire),
    empireflippers: toNonNegInt(params.quotas.empireflippers),
    microns: toNonNegInt(params.quotas.microns),
    skool: toNonNegInt(params.quotas.skool),
    shopifyapps: toNonNegInt(params.quotas.shopifyapps),
    apify: toNonNegInt(params.quotas.apify),
    reddit: toNonNegInt(params.quotas.redditTotal),
    github: toNonNegInt(
      params.quotas.githubTrending + params.quotas.githubBreakout
    ),
    trustmrr: toNonNegInt(params.quotas.trustmrr),
    appstore: toNonNegInt(params.quotas.appstore),
  };

  const out = {} as SourceBreakdownMap;
  for (const platform of SOURCE_PLATFORMS) {
    out[platform] = {
      quota: quotaByPlatform[platform],
      fetched: toNonNegInt(params.fetchedCounts[platform] ?? 0),
      inserted: insertedCounts.get(platform) ?? 0,
    };
  }
  return out;
}

export function parseSourceBreakdownJson(
  raw: string | null | undefined
): Partial<Record<SourcePlatform, SourceRunMetric>> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const obj = parsed as Record<string, unknown>;
    const out: Partial<Record<SourcePlatform, SourceRunMetric>> = {};
    for (const platform of SOURCE_PLATFORMS) {
      const entry = obj[platform];
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        continue;
      }
      const m = entry as Record<string, unknown>;
      out[platform] = {
        quota: toNonNegInt(Number(m.quota ?? 0)),
        fetched: toNonNegInt(Number(m.fetched ?? 0)),
        inserted: toNonNegInt(Number(m.inserted ?? 0)),
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function buildSyncRunInsertStatement(
  input: SyncRunAuditInput
): D1StatementSpec {
  const id = input.id?.trim() || `run_${randomUUID()}`;
  const createdAt = input.createdAt || new Date().toISOString();

  return {
    sql: `INSERT INTO sync_runs (
            id, date_key, run_mode, status, scanned_count, fetched_count,
            selected_count, llm_attempted, llm_failed, duration_ms,
            source_breakdown_json, created_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
    params: [
      id,
      input.dateKey,
      input.runMode,
      input.status,
      toNonNegInt(input.scannedCount),
      toNonNegInt(input.fetchedCount),
      toNonNegInt(input.selectedCount),
      toNonNegInt(input.llmAttempted),
      toNonNegInt(input.llmFailed),
      toNonNegInt(input.durationMs),
      JSON.stringify(input.sourceBreakdown),
      createdAt,
    ],
  };
}

/**
 * Pure detector for silent single-source outages:
 * - Aggregates all runs by `date_key` (newest first) so a same-day supplement run
 *   never causes false positives when the morning run already fetched items.
 * - Evaluates each platform ONLY on days where `maxQuota > 0` (so skipped-by-design
 *   quotas like `appstore = 0` on supplement runs never false-alarm).
 * - Flags any monitored platform with `totalFetched === 0` across `>= minConsecutiveDays`
 *   most recent eligible days.
 */
export function detectConsecutiveZeroSources(
  rows: readonly Pick<SyncRunAuditRow, "date_key" | "source_breakdown_json">[],
  options?: {
    minConsecutiveDays?: number;
    maxLookbackDays?: number;
    monitoredPlatforms?: readonly SourcePlatform[];
  }
): SourceOutageEvaluation {
  const minConsecutiveDays = Math.max(
    1,
    Math.floor(options?.minConsecutiveDays ?? DEFAULT_CONSECUTIVE_ZERO_DAYS)
  );
  const maxLookbackDays = Math.max(
    minConsecutiveDays,
    Math.floor(options?.maxLookbackDays ?? DEFAULT_SYNC_HEALTH_LOOKBACK_DAYS)
  );
  const monitoredPlatforms = options?.monitoredPlatforms ?? SOURCE_PLATFORMS;

  type DailyPlatformAgg = { maxQuota: number; totalFetched: number };
  const byDate = new Map<string, Map<SourcePlatform, DailyPlatformAgg>>();

  for (const row of rows) {
    const dateKey = (row.date_key ?? "").trim();
    if (!dateKey) continue;
    const breakdown = parseSourceBreakdownJson(row.source_breakdown_json);
    let dayMap = byDate.get(dateKey);
    if (!dayMap) {
      dayMap = new Map<SourcePlatform, DailyPlatformAgg>();
      byDate.set(dateKey, dayMap);
    }
    for (const platform of monitoredPlatforms) {
      const m = breakdown[platform];
      if (!m) continue;
      const prev = dayMap.get(platform) ?? { maxQuota: 0, totalFetched: 0 };
      dayMap.set(platform, {
        maxQuota: Math.max(prev.maxQuota, m.quota),
        totalFetched: prev.totalFetched + m.fetched,
      });
    }
  }

  const sortedDates = Array.from(byDate.keys())
    .sort((a, b) => b.localeCompare(a))
    .slice(0, maxLookbackDays);

  const outages: SilentSourceOutage[] = [];

  for (const platform of monitoredPlatforms) {
    const zeroDates: string[] = [];
    for (const dateKey of sortedDates) {
      const agg = byDate.get(dateKey)?.get(platform);
      if (!agg || agg.maxQuota <= 0) {
        // Source was not scheduled with positive quota on this day — skip without breaking or extending streak.
        continue;
      }
      if (agg.totalFetched === 0) {
        zeroDates.push(dateKey);
      } else {
        break;
      }
    }

    if (zeroDates.length >= minConsecutiveDays) {
      outages.push({
        platform,
        consecutiveZeroDays: zeroDates.length,
        affectedDateKeys: zeroDates,
        isCoreRevenueSource: CORE_REVENUE_PLATFORMS.has(platform),
      });
    }
  }

  const hasCoreRevenueOutage = outages.some((o) => o.isCoreRevenueSource);
  const severity: OpsAlertSeverity =
    hasCoreRevenueOutage || outages.length >= 2 ? "error" : "warning";

  const summary =
    outages.length === 0
      ? ""
      : `检测到 ${outages.length} 个信源连续零产出：${outages
          .map(
            (o) =>
              `${o.platform}（连续 ${o.consecutiveZeroDays} 天：${o.affectedDateKeys.join(", ")}）`
          )
          .join("；")}。请检查上游页面改版、Jina/镜像接口限流或解析正则。`;

  return { outages, severity, summary };
}

export async function recordSyncRunAndCheckHealth(params: {
  d1: D1Executor;
  run: SyncRunAuditInput;
  minConsecutiveDays?: number;
  skipOutageAlert?: boolean;
  env?: Record<string, unknown> | null;
  fetchImpl?: typeof globalThis.fetch;
}): Promise<{
  recorded: boolean;
  outages: SilentSourceOutage[];
  alertResult?: OpsAlertResult;
}> {
  const stmt = buildSyncRunInsertStatement(params.run);

  let recorded = false;
  try {
    await params.d1.run(stmt.sql, stmt.params);
    recorded = true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/no such table:\s*sync_runs/i.test(msg)) {
      console.warn(
        "⚠️ D1 尚未创建 sync_runs 审计表（请执行 `npx wrangler d1 migrations apply ai-founder-radar-db --remote`），跳过单源健康度记录。"
      );
      return { recorded: false, outages: [] };
    }
    console.warn(`⚠️ 写入 sync_runs 审计记录失败（不影响主同步流程）: ${msg}`);
    return { recorded: false, outages: [] };
  }

  if (params.skipOutageAlert || params.run.status === "all_sources_empty") {
    return { recorded, outages: [] };
  }

  let recentRows: SyncRunAuditRow[] = [];
  try {
    const res = await params.d1.query<SyncRunAuditRow>(
      `SELECT id, date_key, run_mode, status, scanned_count, fetched_count,
              selected_count, llm_attempted, llm_failed, duration_ms,
              source_breakdown_json, created_at
       FROM sync_runs
       ORDER BY date_key DESC, created_at DESC
       LIMIT ?1`,
      [DEFAULT_SYNC_HEALTH_LOOKBACK_RUNS]
    );
    recentRows = res.results;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`⚠️ 查询近期 sync_runs 健康历史失败: ${msg}`);
    return { recorded, outages: [] };
  }

  const evaluation = detectConsecutiveZeroSources(recentRows, {
    minConsecutiveDays: params.minConsecutiveDays,
  });

  if (evaluation.outages.length === 0) {
    return { recorded, outages: [] };
  }

  console.warn(`🚨 [SyncHealth] ${evaluation.summary}`);

  const affectedPlatforms = evaluation.outages.map((o) => o.platform).join(",");
  const latestFetchedSummary = SOURCE_PLATFORMS.map(
    (p) => `${p}:${params.run.sourceBreakdown[p]?.fetched ?? 0}`
  ).join(" ");

  const alertResult = await sendOpsAlert(
    {
      severity: evaluation.severity,
      source: "github-sync",
      code: "SOURCE_CONSECUTIVE_ZERO",
      title: `核心信源连续零产出 (${affectedPlatforms})`,
      summary: evaluation.summary,
      dateKey: params.run.dateKey,
      details: {
        outageCount: evaluation.outages.length,
        affectedPlatforms,
        runMode: params.run.runMode,
        latestFetched: latestFetchedSummary,
      },
    },
    { env: params.env, fetchImpl: params.fetchImpl }
  );

  return {
    recorded,
    outages: evaluation.outages,
    alertResult,
  };
}
