import { eq } from "drizzle-orm";
import { getDb, getNativeFetch, hasDatabaseConfigured } from "@/db";
import { dailyStats } from "@/db/schema";
import {
  getShanghaiDateKey,
  MIN_HEALTHY_DAILY_SIGNALS,
} from "@/lib/sync-schedule";

const DEFAULT_GITHUB_REPOSITORY = "wuyexiong/ai-founder-radar";
const GITHUB_REPO_RE = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;
const WORKFLOW_FILE = "radar-cron.yml";

export const WATCHDOG_CRON_SCHEDULE = "25 1 * * *";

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
 * 异构跨云自愈巡检核心逻辑（供 Cloudflare Worker `scheduled` Cron Trigger 与 `/api/cron/watchdog` 共享）：
 * - 健康态（`selectedCount >= MIN_HEALTHY_DAILY_SIGNALS`）：仅执行 1 次主键只读查询，0 写操作、0 缓存清理、0 外部请求；
 * - 漏跑态：调用 GitHub Actions `workflow_dispatch` 触发 `radar-cron.yml` 自动自愈补跑。
 */
export async function executeWatchdogCheck(options?: {
  dryRun?: boolean;
}): Promise<WatchdogExecutionOutcome> {
  const db = getDb();
  if (!db || !hasDatabaseConfigured()) {
    return {
      httpStatus: 503,
      body: { ok: false, code: "DB_NOT_CONFIGURED" },
    };
  }

  const today = getShanghaiDateKey();
  let selectedCount = 0;

  try {
    const rows = await db
      .select({ selectedCount: dailyStats.selectedCount })
      .from(dailyStats)
      .where(eq(dailyStats.dateKey, today))
      .limit(1);
    selectedCount = rows[0]?.selectedCount ?? 0;
  } catch {
    return {
      httpStatus: 503,
      body: { ok: false, code: "DB_QUERY_FAILED", dateKey: today },
    };
  }

  const isDryRunDispatch = Boolean(options?.dryRun);

  if (selectedCount >= MIN_HEALTHY_DAILY_SIGNALS && !isDryRunDispatch) {
    return {
      httpStatus: 200,
      body: {
        ok: true,
        status: "healthy",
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
    : { ref: "main" };

  try {
    const nativeFetch = getNativeFetch();
    const res = await nativeFetch(dispatchUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${dispatchToken}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
        "User-Agent": "ai-founder-radar-watchdog",
      },
      body: JSON.stringify(dispatchPayload),
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      return {
        httpStatus: 502,
        body: {
          ok: false,
          status: "dispatch_failed",
          code: "GITHUB_DISPATCH_HTTP_ERROR",
          upstreamStatus: res.status,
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
        status: "dispatched_recovery",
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
        dateKey: today,
        selectedCount,
        dispatched: false,
      },
    };
  }
}
