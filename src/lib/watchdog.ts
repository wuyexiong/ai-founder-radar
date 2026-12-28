import {
  type D1Executor,
  hasD1Configured,
  resolveD1Executor,
  resolveEnvString,
} from "@/db/d1";
import { sendOpsAlert } from "@/lib/ops-alert";
import {
  CLOUDFLARE_PUBLISHER_CRON,
  DAILY_PRIMARY_PT_HOUR,
  DAILY_WATCHDOG_PT_HOUR,
  getShanghaiDateKey,
  getZonedHour,
  MIN_HEALTHY_DAILY_SIGNALS,
} from "@/lib/sync-schedule";

const DEFAULT_GITHUB_REPOSITORY = "wuyexiong/ai-founder-radar";
const GITHUB_REPO_RE = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;
const WORKFLOW_FILE = "radar-cron.yml";
const WATCHDOG_DISPATCH_LEASE_KEY = "watchdog_dispatch_lease";
const WATCHDOG_DISPATCH_COOLDOWN_MS = 20 * 60 * 1000;

export const WATCHDOG_CRON_SCHEDULE = CLOUDFLARE_PUBLISHER_CRON;

export type WatchdogScheduleMode =
  | "daily_primary"
  | "daily_watchdog"
  | "skip_inactive_slot";

export function resolveScheduledWatchdogMode(
  date: Date = new Date()
): WatchdogScheduleMode {
  const ptHour = getZonedHour("America/Los_Angeles", date);

  if (ptHour === DAILY_PRIMARY_PT_HOUR) {
    return "daily_primary";
  }
  if (ptHour === DAILY_WATCHDOG_PT_HOUR) {
    return "daily_watchdog";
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
  us_night_checked_at?: string | null;
}

/**
 * Cross-cloud Cron Publisher & Self-Healing Watchdog backed by Cloudflare D1:
 * - Single daily full collection anchored to 23:30 PT (America/Los_Angeles, auto-DST);
 * - `skip_inactive_slot`: 0 D1 reads, 0 external calls (< 0.05ms CPU);
 * - `daily_primary` (23:30 PT) & `daily_watchdog` (01:30 PT): healthy iff
 *   `selected_count >= MIN_HEALTHY_DAILY_SIGNALS` AND `static_deployed_at >= updated_at`
 *   (eliminating the "D1 written, SSG deploy failed" blind spot).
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
    explicitMode ?? "daily_watchdog";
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
    if (!isDryRunDispatch) {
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
    }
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
    if (!isDryRunDispatch) {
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
    }
    return {
      httpStatus: 503,
      body: { ok: false, code: "DB_QUERY_FAILED", dateKey: today },
    };
  }

  const staticDeployCaughtUp = Boolean(
    staticDeployedAt && updatedAt && staticDeployedAt >= updatedAt
  );
  // On the 23:30 PT primary slot, require `us_night_checked_at` so an earlier daytime BJT manual run
  // never suppresses the US day-close primary collection.
  const primaryChecked =
    effectiveMode !== "daily_primary" || Boolean(usNightCheckedAt);

  const isHealthy =
    selectedCount >= MIN_HEALTHY_DAILY_SIGNALS &&
    staticDeployCaughtUp &&
    primaryChecked;

  if (isDryRunDispatch) {
    return {
      httpStatus: 200,
      body: {
        ok: true,
        dryRun: true,
        status: isHealthy ? "healthy" : "dry_run_needs_sync",
        mode: effectiveMode,
        dateKey: today,
        selectedCount,
        staticDeployedAt,
        usNightCheckedAt,
        staticDeployCaughtUp,
        dispatched: false,
      },
    };
  }

  if (isHealthy) {
    return {
      httpStatus: 200,
      body: {
        ok: true,
        status: "healthy",
        mode: effectiveMode,
        dateKey: today,
        selectedCount,
        staticDeployedAt,
        usNightCheckedAt,
        dispatched: false,
      },
    };
  }

  // Cooldown guard: avoid queueing back-to-back workflow dispatches across ANY mode while a prior run (<20m) is in flight
  try {
    const leaseRow = await d1.first<{ payload_json?: string }>(
      `SELECT payload_json FROM corpus_meta WHERE meta_key = ?1 LIMIT 1`,
      [WATCHDOG_DISPATCH_LEASE_KEY]
    );
    if (leaseRow?.payload_json) {
      const lease = JSON.parse(leaseRow.payload_json) as {
        dateKey?: string;
        mode?: string;
        dispatchedAt?: string;
      };
      const leaseMs = lease.dispatchedAt
        ? Date.parse(lease.dispatchedAt)
        : Number.NaN;
      if (
        lease.dateKey === today &&
        Number.isFinite(leaseMs) &&
        now.getTime() >= leaseMs &&
        now.getTime() - leaseMs < WATCHDOG_DISPATCH_COOLDOWN_MS
      ) {
        return {
          httpStatus: 200,
          body: {
            ok: true,
            status: "cooldown_active",
            mode: effectiveMode,
            dateKey: today,
            selectedCount,
            staticDeployCaughtUp,
            dispatched: false,
            lastDispatchedAt: lease.dispatchedAt,
          },
        };
      }
    }
  } catch {
    // tolerate missing corpus_meta table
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
    : effectiveMode === "daily_primary"
      ? { ref: dispatchRef, inputs: { sync_mode: "daily_primary" } }
      : { ref: dispatchRef, inputs: { sync_mode: "daily_recovery" } };

  const dispatchedStatus =
    effectiveMode === "daily_primary"
      ? "dispatched_primary"
      : "dispatched_recovery";

  const leaseIso = now.toISOString();
  await d1
    .run(
      `INSERT INTO corpus_meta (meta_key, payload_json, updated_at)
       VALUES (?1, ?2, ?3)
       ON CONFLICT(meta_key) DO UPDATE SET
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at`,
      [
        WATCHDOG_DISPATCH_LEASE_KEY,
        JSON.stringify({
          dateKey: today,
          mode: effectiveMode,
          dispatchedAt: leaseIso,
        }),
        leaseIso,
      ]
    )
    .catch(() => {});

  const releaseClaimedLease = () =>
    d1
      .run(`DELETE FROM corpus_meta WHERE meta_key = ?1 AND updated_at = ?2`, [
        WATCHDOG_DISPATCH_LEASE_KEY,
        leaseIso,
      ])
      .catch(() => {});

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
      await releaseClaimedLease();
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
    await releaseClaimedLease();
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
