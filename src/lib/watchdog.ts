import { eq } from "drizzle-orm";
import { getDb, getNativeFetch, hasDatabaseConfigured } from "@/db";
import { dailyStats } from "@/db/schema";
import {
  CLOUDFLARE_PUBLISHER_CRON,
  getShanghaiDateKey,
  getZonedHour,
  hasCompletedUsNightSupplement,
  MIN_HEALTHY_DAILY_SIGNALS,
} from "@/lib/sync-schedule";

const DEFAULT_GITHUB_REPOSITORY = "wuyexiong/ai-founder-radar";
const GITHUB_REPO_RE = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;
const WORKFLOW_FILE = "radar-cron.yml";

export const WATCHDOG_CRON_SCHEDULE = CLOUDFLARE_PUBLISHER_CRON;

export type WatchdogScheduleMode =
  | "morning_primary"
  | "morning_watchdog"
  | "us_night_supplement"
  | "skip_inactive_slot";

export function resolveScheduledWatchdogMode(
  date: Date = new Date()
): WatchdogScheduleMode {
  const bjtHour = getZonedHour("Asia/Shanghai", date);
  const ptHour = getZonedHour("America/Los_Angeles", date);

  if (bjtHour === 7) {
    return "morning_primary";
  }
  if (ptHour === 23) {
    return "us_night_supplement";
  }
  if (bjtHour >= 8 && bjtHour <= 10) {
    return "morning_watchdog";
  }
  return "skip_inactive_slot";
}

export function resolveSafeGitHubRepo(): string {
  const raw = process.env.GITHUB_REPOSITORY?.trim();
  if (raw && GITHUB_REPO_RE.test(raw)) {
    return raw;
  }
  return DEFAULT_GITHUB_REPOSITORY;
}

export interface WatchdogExecutionOutcome {
  httpStatus: number;
  body: Record<string, unknown>;
}

/**
 * 异构跨云定时发刊与自愈巡检核心逻辑（供 Cloudflare Worker 单个 Cron Trigger `23 1,6,7,23 * * *` 与 `/api/cron/watchdog` 共享）：
 * - 非激活夏/冬令时槽位（`skip_inactive_slot`）：0 数据库查询、0 外部请求，<0.05ms 秒退；
 * - 早盘主发刊（07:23 BJT）与早盘巡检（09:23 BJT）：1 次主键只读查询，达标即返回 `healthy`（0 写、0 缓存清理、0 外部请求），未达标则准点 dispatch GitHub Actions；
 * - 美西深夜补采（23:23 PT，自动适配 PDT/PST）：校验 `daily_stats.updatedAt` 防重，未补采则 dispatch 增量同步。
 */
export async function executeWatchdogCheck(options?: {
  dryRun?: boolean;
  mode?: WatchdogScheduleMode;
  now?: Date;
}): Promise<WatchdogExecutionOutcome> {
  const now = options?.now ?? new Date();
  const explicitMode = options?.mode;
  const effectiveMode: WatchdogScheduleMode =
    explicitMode ?? "morning_watchdog";
  const today = getShanghaiDateKey(now);
  const isDryRunDispatch = Boolean(options?.dryRun);

  if (effectiveMode === "skip_inactive_slot" && !isDryRunDispatch) {
    return {
      httpStatus: 200,
      body: {
        ok: true,
        status: "skipped_inactive_slot",
        mode: effectiveMode,
        dateKey: today,
        dispatched: false,
      },
    };
  }

  const db = getDb();
  if (!db || !hasDatabaseConfigured()) {
    return {
      httpStatus: 503,
      body: { ok: false, code: "DB_NOT_CONFIGURED" },
    };
  }

  let selectedCount = 0;
  let updatedAt: Date | string | null = null;

  try {
    const rows = await db
      .select({
        selectedCount: dailyStats.selectedCount,
        updatedAt: dailyStats.updatedAt,
      })
      .from(dailyStats)
      .where(eq(dailyStats.dateKey, today))
      .limit(1);
    selectedCount = rows[0]?.selectedCount ?? 0;
    updatedAt = rows[0]?.updatedAt ?? null;
  } catch {
    return {
      httpStatus: 503,
      body: { ok: false, code: "DB_QUERY_FAILED", dateKey: today },
    };
  }

  const isHealthy =
    effectiveMode === "us_night_supplement"
      ? hasCompletedUsNightSupplement({
          dateKey: today,
          selectedCount,
          updatedAt,
          now,
        })
      : selectedCount >= MIN_HEALTHY_DAILY_SIGNALS;

  if (isHealthy && !isDryRunDispatch) {
    return {
      httpStatus: 200,
      body: {
        ok: true,
        status: "healthy",
        mode: effectiveMode,
        dateKey: today,
        selectedCount,
        dispatched: false,
      },
    };
  }

  const dispatchToken = process.env.GITHUB_DISPATCH_TOKEN?.trim();
  if (!dispatchToken) {
    return {
      httpStatus: 503,
      body: {
        ok: false,
        status: "stale_missing_dispatch_token",
        code: "DISPATCH_TOKEN_NOT_CONFIGURED",
        mode: effectiveMode,
        dateKey: today,
        selectedCount,
        dispatched: false,
      },
    };
  }

  const repo = resolveSafeGitHubRepo();
  const dispatchUrl = `https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW_FILE}/dispatches`;
  const dispatchPayload = isDryRunDispatch
    ? { ref: "main", inputs: { reconcile_only: "true" } }
    : explicitMode === "morning_primary"
      ? { ref: "main", inputs: { sync_mode: "morning_primary" } }
      : explicitMode === "us_night_supplement"
        ? { ref: "main", inputs: { sync_mode: "us_night_supplement" } }
        : explicitMode === "morning_watchdog"
          ? { ref: "main", inputs: { sync_mode: "morning_recovery" } }
          : { ref: "main" };

  const dispatchedStatus =
    effectiveMode === "morning_primary"
      ? "dispatched_primary"
      : effectiveMode === "us_night_supplement"
        ? "dispatched_supplement"
        : "dispatched_recovery";

  try {
    const nativeFetch = getNativeFetch();
    const postDispatch = (payload: Record<string, unknown>) =>
      nativeFetch(dispatchUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${dispatchToken}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "Content-Type": "application/json",
          "User-Agent": "ai-founder-radar-watchdog",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10_000),
      });

    let res = await postDispatch(dispatchPayload);
    // 若 Worker 先于 GitHub main 分支的 workflow input 升级部署，遇到 422 时平滑回退为无 inputs 兼容派发
    if (
      res.status === 422 &&
      !isDryRunDispatch &&
      "inputs" in dispatchPayload
    ) {
      res = await postDispatch({ ref: "main" });
    }

    if (!res.ok) {
      return {
        httpStatus: 502,
        body: {
          ok: false,
          status: "dispatch_failed",
          code: "GITHUB_DISPATCH_HTTP_ERROR",
          upstreamStatus: res.status,
          mode: effectiveMode,
          dateKey: today,
          selectedCount,
          dispatched: false,
        },
      };
    }

    return {
      httpStatus: 200,
      body: {
        ok: true,
        status: dispatchedStatus,
        mode: effectiveMode,
        dateKey: today,
        selectedCount,
        dispatched: true,
        repository: repo,
        workflow: WORKFLOW_FILE,
      },
    };
  } catch {
    return {
      httpStatus: 502,
      body: {
        ok: false,
        status: "dispatch_failed",
        code: "GITHUB_DISPATCH_NETWORK_ERROR",
        mode: effectiveMode,
        dateKey: today,
        selectedCount,
        dispatched: false,
      },
    };
  }
}
