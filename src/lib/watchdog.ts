import {
  type D1Executor,
  hasD1Configured,
  resolveD1Executor,
  resolveEnvString,
} from "@/db/d1";
import { sendOpsAlert } from "@/lib/ops-alert";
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

export function resolveSafeGitHubRepo(
  env?: Record<string, unknown> | null
): string {
  const raw = resolveEnvString(env, "GITHUB_REPOSITORY");
  if (raw && GITHUB_REPO_RE.test(raw)) {
    return raw;
  }
  return DEFAULT_GITHUB_REPOSITORY;
}

export interface WatchdogExecutionOutcome {
  httpStatus: number;
  body: Record<string, unknown>;
}

interface WatchdogDailyStatRow {
  selected_count: number;
  updated_at: string | null;
  static_deployed_at: string | null;
  us_night_checked_at: string | null;
}

/**
 * Cross-cloud Cron Publisher & Self-Healing Watchdog backed by Cloudflare D1:
 * - `skip_inactive_slot`: 0 D1 reads, 0 external calls (< 0.05ms CPU);
 * - `morning_primary` / `morning_watchdog`: healthy iff `selected_count >= MIN_HEALTHY_DAILY_SIGNALS`
 *   AND `static_deployed_at >= updated_at` (eliminating the "D1 written, SSG deploy failed" blind spot);
 * - `us_night_supplement`: healthy iff `hasCompletedUsNightSupplement(us_night_checked_at)`
 *   AND `static_deployed_at >= updated_at`.
 */
export async function executeWatchdogCheck(options?: {
  dryRun?: boolean;
  mode?: WatchdogScheduleMode;
  now?: Date;
  env?: Record<string, unknown> | null;
  d1?: D1Executor | null;
  fetchImpl?: typeof globalThis.fetch;
}): Promise<WatchdogExecutionOutcome> {
  const now = options?.now ?? new Date();
  const explicitMode = options?.mode;
  const effectiveMode: WatchdogScheduleMode =
    explicitMode ?? "morning_watchdog";
  const today = getShanghaiDateKey(now);
  const isDryRunDispatch = Boolean(options?.dryRun);
  const env = options?.env;
  const fetchFn = options?.fetchImpl ?? globalThis.fetch;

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

  const repo = resolveSafeGitHubRepo(env);
  const actionsUrl = `https://github.com/${repo}/actions/workflows/${WORKFLOW_FILE}`;

  const d1 = options?.d1 ?? resolveD1Executor(env);
  if (!d1 || (!options?.d1 && !hasD1Configured(env))) {
    await sendOpsAlert(
      {
        severity: "error",
        source: "cloudflare-watchdog",
        code: "DB_NOT_CONFIGURED",
        title: "巡检未配置 D1 数据库绑定",
        summary: "Cloudflare Worker 缺少 DB (D1) 绑定，无法核验今日信源与静态发布状态。",
        dateKey: today,
        details: { mode: effectiveMode },
        actionUrl: actionsUrl,
      },
      { env, fetchImpl: fetchFn }
    );
    return {
      httpStatus: 503,
      body: { ok: false, code: "DB_NOT_CONFIGURED" },
    };
  }

  let selectedCount = 0;
  let updatedAt: string | null = null;
  let staticDeployedAt: string | null = null;
  let usNightCheckedAt: string | null = null;

  try {
    const row = await d1.first<WatchdogDailyStatRow>(
      `SELECT selected_count, updated_at, static_deployed_at, us_night_checked_at
       FROM daily_stats
       WHERE date_key = ?1
       LIMIT 1`,
      [today]
    );
    selectedCount = Number(row?.selected_count ?? 0);
    updatedAt = row?.updated_at ?? null;
    staticDeployedAt = row?.static_deployed_at ?? null;
    usNightCheckedAt = row?.us_night_checked_at ?? null;
  } catch {
    await sendOpsAlert(
      {
        severity: "error",
        source: "cloudflare-watchdog",
        code: "DB_QUERY_FAILED",
        title: "巡检查询 Cloudflare D1 失败",
        summary: "Cloudflare Worker 查询 daily_stats 异常，请检查 D1 绑定状态。",
        dateKey: today,
        details: { mode: effectiveMode },
        actionUrl: actionsUrl,
      },
      { env, fetchImpl: fetchFn }
    );
    return {
      httpStatus: 503,
      body: { ok: false, code: "DB_QUERY_FAILED", dateKey: today },
    };
  }

  const staticDeployCaughtUp = Boolean(
    staticDeployedAt && updatedAt && staticDeployedAt >= updatedAt
  );

  const isHealthy =
    effectiveMode === "us_night_supplement"
      ? hasCompletedUsNightSupplement({
          dateKey: today,
          selectedCount,
          updatedAt: usNightCheckedAt,
          now,
        }) && staticDeployCaughtUp
      : selectedCount >= MIN_HEALTHY_DAILY_SIGNALS && staticDeployCaughtUp;

  if (isHealthy && !isDryRunDispatch) {
    return {
      httpStatus: 200,
      body: {
        ok: true,
        status: "healthy",
        mode: effectiveMode,
        dateKey: today,
        selectedCount,
        staticDeployedAt,
        dispatched: false,
      },
    };
  }

  const dispatchToken = resolveEnvString(env, "GITHUB_DISPATCH_TOKEN");
  if (!dispatchToken) {
    await sendOpsAlert(
      {
        severity: "error",
        source: "cloudflare-watchdog",
        code: "DISPATCH_TOKEN_NOT_CONFIGURED",
        title: "缺少 GITHUB_DISPATCH_TOKEN 无法自动补跑",
        summary: `检测到 ${today} 信源或静态热页未就绪（当前 ${selectedCount} 条，staticCaughtUp=${staticDeployCaughtUp}），但 Worker 未配置 GITHUB_DISPATCH_TOKEN。`,
        dateKey: today,
        details: {
          mode: effectiveMode,
          selectedCount,
          staticDeployCaughtUp,
        },
        actionUrl: actionsUrl,
      },
      { env, fetchImpl: fetchFn }
    );
    return {
      httpStatus: 503,
      body: {
        ok: false,
        status: "stale_missing_dispatch_token",
        code: "DISPATCH_TOKEN_NOT_CONFIGURED",
        mode: effectiveMode,
        dateKey: today,
        selectedCount,
        staticDeployCaughtUp,
        dispatched: false,
      },
    };
  }

  const dispatchRef = resolveEnvString(env, "GITHUB_DISPATCH_REF") || "main";
  const dispatchUrl = `https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW_FILE}/dispatches`;
  const dispatchPayload = isDryRunDispatch
    ? { ref: dispatchRef, inputs: { reconcile_only: "true" } }
    : explicitMode === "morning_primary"
      ? { ref: dispatchRef, inputs: { sync_mode: "morning_primary" } }
      : explicitMode === "us_night_supplement"
        ? { ref: dispatchRef, inputs: { sync_mode: "us_night_supplement" } }
        : explicitMode === "morning_watchdog"
          ? { ref: dispatchRef, inputs: { sync_mode: "morning_recovery" } }
          : { ref: dispatchRef };

  const dispatchedStatus =
    effectiveMode === "morning_primary"
      ? "dispatched_primary"
      : effectiveMode === "us_night_supplement"
        ? "dispatched_supplement"
        : "dispatched_recovery";

  try {
    const postDispatch = (payload: Record<string, unknown>) =>
      fetchFn(dispatchUrl, {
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
    if (
      res.status === 422 &&
      !isDryRunDispatch &&
      "inputs" in dispatchPayload
    ) {
      await res.body?.cancel().catch(() => {});
      res = await postDispatch({ ref: dispatchRef });
    }

    if (!res.ok) {
      const upstreamStatus = res.status;
      await res.body?.cancel().catch(() => {});
      const hint =
        upstreamStatus === 401 || upstreamStatus === 403
          ? "请检查 GITHUB_DISPATCH_TOKEN 是否过期或权限不足"
          : upstreamStatus === 422
            ? "请检查 workflow 是否因 60 天无提交被 GitHub 自动禁用"
            : "请查看 GitHub Actions 与 Worker 日志";
      await sendOpsAlert(
        {
          severity: "error",
          source: "cloudflare-watchdog",
          code: "GITHUB_DISPATCH_HTTP_ERROR",
          title: `触发 GitHub Actions 失败 (HTTP ${upstreamStatus})`,
          summary: `Cloudflare Cron (${effectiveMode}) 派发 ${WORKFLOW_FILE} 返回 HTTP ${upstreamStatus}。${hint}。`,
          dateKey: today,
          details: {
            mode: effectiveMode,
            upstreamStatus,
            selectedCount,
            staticDeployCaughtUp,
            repository: repo,
          },
          actionUrl: actionsUrl,
        },
        { env, fetchImpl: fetchFn }
      );
      return {
        httpStatus: 502,
        body: {
          ok: false,
          status: "dispatch_failed",
          code: "GITHUB_DISPATCH_HTTP_ERROR",
          upstreamStatus,
          mode: effectiveMode,
          dateKey: today,
          selectedCount,
          staticDeployCaughtUp,
          dispatched: false,
        },
      };
    }

    await res.body?.cancel().catch(() => {});

    return {
      httpStatus: 200,
      body: {
        ok: true,
        status: dispatchedStatus,
        mode: effectiveMode,
        dateKey: today,
        selectedCount,
        staticDeployCaughtUp,
        dispatched: true,
        repository: repo,
        workflow: WORKFLOW_FILE,
      },
    };
  } catch {
    await sendOpsAlert(
      {
        severity: "error",
        source: "cloudflare-watchdog",
        code: "GITHUB_DISPATCH_NETWORK_ERROR",
        title: "触发 GitHub Actions 网络超时/异常",
        summary: `Cloudflare Cron (${effectiveMode}) 调用 GitHub workflow_dispatch 网络异常。`,
        dateKey: today,
        details: {
          mode: effectiveMode,
          selectedCount,
          staticDeployCaughtUp,
          repository: repo,
        },
        actionUrl: actionsUrl,
      },
      { env, fetchImpl: fetchFn }
    );
    return {
      httpStatus: 502,
      body: {
        ok: false,
        status: "dispatch_failed",
        code: "GITHUB_DISPATCH_NETWORK_ERROR",
        mode: effectiveMode,
        dateKey: today,
        selectedCount,
        staticDeployCaughtUp,
        dispatched: false,
      },
    };
  }
}
