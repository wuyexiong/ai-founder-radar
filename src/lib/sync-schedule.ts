// Single daily full sync at 23:30 US Pacific (America/Los_Angeles, auto-DST:
// UTC 06:30 in PDT / UTC 07:30 in PST = BJT 14:30 / 15:30, 31m before Product Hunt 00:01 PT reset).
// Cloudflare Cron runs at `:30` (23:30 PT primary + 01:30 PT self-healing watchdog);
// GitHub Actions failsafe runs staggered +20m at `:50` (23:50 PT primary + 00:50/01:50/02:50 PT recovery).
export const CLOUDFLARE_PUBLISHER_CRON = "30 6,7,8,9 * * *";
export const WINDOWED_RECONCILE_CRON = "50 6,7,8,9,10 * * *";
export const HOURLY_RECONCILE_CRON = "30 * * * *";
export const DAILY_PRIMARY_PDT_CRON = "30 6 * * *";
export const DAILY_PRIMARY_PST_CRON = "30 7 * * *";
export const DAILY_PRIMARY_PT_HOUR = 23;
export const DAILY_WATCHDOG_PT_HOUR = 1;
export const DAILY_CATCHUP_PT_HOURS = [0, 1, 2] as const;
export const MIN_HEALTHY_DAILY_SIGNALS = 10;

export function getShanghaiDateKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
  }).format(date);
}

export function getZonedHour(timeZone: string, date: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    hourCycle: "h23",
  }).formatToParts(date);
  const raw = parts.find((p) => p.type === "hour")?.value ?? "0";
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed % 24 : 0;
}

export interface ScheduleGateDecision {
  shouldRun: boolean;
  reason: string;
  usPacificOffsetHours: -7 | -8;
  isDailyPrimary: boolean;
  isDailyRecovery: boolean;
}

/**
 * Resolves the active UTC offset (-7 for PDT, -8 for PST) in America/Los_Angeles
 * at the given instant using ICU timeZoneName formatting.
 */
export function getUsPacificUtcOffsetHours(date: Date = new Date()): -7 | -8 {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles",
      timeZoneName: "shortOffset",
    }).formatToParts(date);
    const tzToken =
      parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT-8";
    if (tzToken.includes("-7")) {
      return -7;
    }
    return -8;
  } catch {
    return -8;
  }
}

/**
 * Evaluates whether a scheduled GitHub Actions cron invocation should run:
 * - Single daily full collection anchored to 23:30–23:50 America/Los_Angeles (auto-DST),
 *   aligned with Product Hunt's 00:01 PT daily reset and full US coast-to-coast day close:
 *   1) 23:xx America/Los_Angeles -> daily primary full sync (skips if site already live)
 *   2) 00/01/02 America/Los_Angeles -> bounded self-healing catch-up (skips if site/DB already live)
 *   3) All other hours (including DST-inactive UTC slots) -> 0-cost immediate skip
 * - Also preserves deterministic evaluation for explicit PDT/PST cron slots.
 */
export function evaluateScheduleGate(params: {
  eventName?: string;
  scheduleCron?: string;
  syncMode?: string;
  gateApproved?: boolean;
  alreadyLiveOnSite?: boolean;
  now?: Date;
}): ScheduleGateDecision {
  const now = params.now ?? new Date();
  const eventName = (params.eventName ?? "").trim();
  const scheduleCron = (params.scheduleCron ?? "").trim();
  const syncMode = (params.syncMode ?? "").trim().toLowerCase();
  const usPacificOffsetHours = getUsPacificUtcOffsetHours(now);

  if (eventName === "schedule") {
    const ptHour = getZonedHour("America/Los_Angeles", now);

    if (params.gateApproved) {
      const isDailyPrimary = ptHour === DAILY_PRIMARY_PT_HOUR;
      const isDailyRecovery = (
        DAILY_CATCHUP_PT_HOURS as readonly number[]
      ).includes(ptHour);
      return {
        shouldRun: true,
        reason: `已通过前置门禁放行 (${scheduleCron || WINDOWED_RECONCILE_CRON})`,
        usPacificOffsetHours,
        isDailyPrimary,
        isDailyRecovery,
      };
    }

    if (
      scheduleCron === WINDOWED_RECONCILE_CRON ||
      scheduleCron === HOURLY_RECONCILE_CRON
    ) {
      const bjtHour = getZonedHour("Asia/Shanghai", now);
      const slotMinute = scheduleCron === WINDOWED_RECONCILE_CRON ? "50" : "30";

      if (ptHour === DAILY_PRIMARY_PT_HOUR) {
        if (params.alreadyLiveOnSite) {
          return {
            shouldRun: false,
            reason: `线上今日归档已就绪 (23:${slotMinute} PT / BJT ${bjtHour}:${slotMinute})，0 消耗直接跳过`,
            usPacificOffsetHours,
            isDailyPrimary: true,
            isDailyRecovery: false,
          };
        }
        return {
          shouldRun: true,
          reason: `命中美西收官全量主发刊窗口 (23:${slotMinute} PT, UTC${usPacificOffsetHours} / BJT ${bjtHour}:${slotMinute})`,
          usPacificOffsetHours,
          isDailyPrimary: true,
          isDailyRecovery: false,
        };
      }

      if ((DAILY_CATCHUP_PT_HOURS as readonly number[]).includes(ptHour)) {
        if (params.alreadyLiveOnSite) {
          return {
            shouldRun: false,
            reason: `线上今日归档已就绪 (PT ${ptHour}:${slotMinute} / BJT ${bjtHour}:${slotMinute})，0 消耗直接跳过`,
            usPacificOffsetHours,
            isDailyPrimary: false,
            isDailyRecovery: true,
          };
        }
        return {
          shouldRun: true,
          reason: `命中美西收官自愈兜底窗口 (PT ${ptHour}:${slotMinute} / BJT ${bjtHour}:${slotMinute})，启动幂等补跑检查`,
          usPacificOffsetHours,
          isDailyPrimary: false,
          isDailyRecovery: true,
        };
      }

      return {
        shouldRun: false,
        reason: `非发刊静默小时 (PT ${ptHour}:${slotMinute}, BJT ${bjtHour}:${slotMinute})，0 消耗跳过`,
        usPacificOffsetHours,
        isDailyPrimary: false,
        isDailyRecovery: false,
      };
    }

    if (scheduleCron === DAILY_PRIMARY_PDT_CRON) {
      if (usPacificOffsetHours === -7) {
        return {
          shouldRun: true,
          reason:
            "美西当前为夏令时 (PDT, UTC-7)，执行 23:30 PT 每日全量主采集",
          usPacificOffsetHours,
          isDailyPrimary: true,
          isDailyRecovery: false,
        };
      }
      return {
        shouldRun: false,
        reason:
          "美西当前为冬令时 (PST, UTC-8)，跳过夏令时槽位 (30 6 * * *)，交由 30 7 * * * 执行",
        usPacificOffsetHours,
        isDailyPrimary: false,
        isDailyRecovery: false,
      };
    }

    if (scheduleCron === DAILY_PRIMARY_PST_CRON) {
      if (usPacificOffsetHours === -8) {
        return {
          shouldRun: true,
          reason:
            "美西当前为冬令时 (PST, UTC-8)，执行 23:30 PT 每日全量主采集",
          usPacificOffsetHours,
          isDailyPrimary: true,
          isDailyRecovery: false,
        };
      }
      return {
        shouldRun: false,
        reason:
          "美西当前为夏令时 (PDT, UTC-7)，已由 30 6 * * * 完成采集，跳过冬令时槽位 (30 7 * * *)",
        usPacificOffsetHours,
        isDailyPrimary: false,
        isDailyRecovery: false,
      };
    }
  }

  const isExplicitPrimaryMode =
    syncMode === "daily_primary" || syncMode === "morning_primary";
  const isExplicitRecoveryMode =
    syncMode === "daily_recovery" || syncMode === "morning_recovery";

  return {
    shouldRun: true,
    reason:
      eventName === "schedule"
        ? `常规主调度 (${scheduleCron || WINDOWED_RECONCILE_CRON})`
        : isExplicitPrimaryMode
          ? `Cloudflare Cron 准点主发刊触发 (${syncMode})`
          : isExplicitRecoveryMode
            ? `Cloudflare Watchdog 自愈兜底触发 (${syncMode})`
            : "手动或本地直接触发同步",
    usPacificOffsetHours,
    isDailyPrimary: isExplicitPrimaryMode,
    isDailyRecovery: isExplicitRecoveryMode,
  };
}

export interface SyncCollectorQuotas {
  producthunt: number;
  showHn: number;
  askHn: number;
  indiehackers: number;
  acquire: number;
  empireflippers: number;
  microns: number;
  skool: number;
  shopifyapps: number;
  apify: number;
  trustmrr: number;
  appstore: number;
  githubTrending: number;
  githubBreakout: number;
  redditPerSub: number;
  redditTotal: number;
  interleaveMax: number;
}

export const PRIMARY_SYNC_QUOTAS: Readonly<SyncCollectorQuotas> = {
  producthunt: 8,
  showHn: 4,
  askHn: 4,
  indiehackers: 4,
  acquire: 12,
  empireflippers: 5,
  microns: 6,
  skool: 6,
  shopifyapps: 4,
  apify: 4,
  trustmrr: 14,
  appstore: 10,
  githubTrending: 5,
  githubBreakout: 2,
  redditPerSub: 3,
  redditTotal: 14,
  interleaveMax: 96,
};

export const SUPPLEMENT_SYNC_QUOTAS: Readonly<SyncCollectorQuotas> = {
  producthunt: 3,
  showHn: 2,
  askHn: 2,
  indiehackers: 2,
  acquire: 4,
  empireflippers: 2,
  microns: 2,
  skool: 2,
  shopifyapps: 2,
  apify: 2,
  trustmrr: 5,
  appstore: 0,
  githubTrending: 2,
  githubBreakout: 1,
  redditPerSub: 2,
  redditTotal: 6,
  interleaveMax: 44,
};

export interface IncrementalSyncPlan {
  collectorExcludeUrls: Set<string>;
  appStoreLimit: number;
  todayExistingCount: number;
  todayAppStoreCount: number;
  isSupplementRun: boolean;
  useCompactSupplementQuotas: boolean;
  quotas: SyncCollectorQuotas;
}

/**
 * Builds per-run deduplication & source quota plan:
 * 1. Merges historical URLs + today's already-ingested URLs into `collectorExcludeUrls`
 *    so afternoon/late-night supplement runs spend 100% of collector quotas on newly
 *    emerged signals rather than re-fetching morning items.
 * 2. Caps static App Store Top Grossing charts to once per day (5 US + 5 JP = 10) once
 *    today already has App Store entries, avoiding pagination down into lower ranks.
 * 3. Decouples morning primary quotas (~65 items) from US late-night compact supplement
 *    quotas (~20 items) once today already met `MIN_HEALTHY_DAILY_SIGNALS`, saving ~35%
 *    LLM/D1 writes while auto-healing PH/HN shortfalls if morning yielded < 10.
 */
export function buildIncrementalSyncPlan(params: {
  historicalUrls: Iterable<string>;
  todayRows: ReadonlyArray<{ sourceUrl: string; sourcePlatform: string }>;
  defaultAppStoreLimit?: number;
}): IncrementalSyncPlan {
  const defaultAppStoreLimit =
    params.defaultAppStoreLimit ?? PRIMARY_SYNC_QUOTAS.appstore;
  const collectorExcludeUrls = new Set<string>(params.historicalUrls);
  let todayAppStoreCount = 0;
  let todayPhCount = 0;
  let todayHnCount = 0;
  let todayAcquireCount = 0;
  let todayTrustMrrCount = 0;
  let todayRedditCount = 0;

  for (const row of params.todayRows) {
    if (row.sourceUrl) {
      collectorExcludeUrls.add(row.sourceUrl);
    }
    if (row.sourcePlatform === "appstore") {
      todayAppStoreCount += 1;
    } else if (row.sourcePlatform === "producthunt") {
      todayPhCount += 1;
    } else if (row.sourcePlatform === "hackernews") {
      todayHnCount += 1;
    } else if (row.sourcePlatform === "acquire") {
      todayAcquireCount += 1;
    } else if (row.sourcePlatform === "trustmrr") {
      todayTrustMrrCount += 1;
    } else if (row.sourcePlatform === "reddit") {
      todayRedditCount += 1;
    }
  }

  const todayExistingCount = params.todayRows.length;
  const isSupplementRun = todayExistingCount > 0;
  const useCompactSupplementQuotas =
    todayExistingCount >= MIN_HEALTHY_DAILY_SIGNALS;
  const appStoreLimit = todayAppStoreCount > 0 ? 0 : defaultAppStoreLimit;

  const quotas: SyncCollectorQuotas = useCompactSupplementQuotas
    ? {
        ...SUPPLEMENT_SYNC_QUOTAS,
        producthunt:
          todayPhCount < 6
            ? Math.max(SUPPLEMENT_SYNC_QUOTAS.producthunt, 7 - todayPhCount)
            : SUPPLEMENT_SYNC_QUOTAS.producthunt,
        showHn:
          todayHnCount < 4
            ? Math.max(SUPPLEMENT_SYNC_QUOTAS.showHn, 5 - todayHnCount)
            : SUPPLEMENT_SYNC_QUOTAS.showHn,
        acquire:
          todayAcquireCount < 6
            ? Math.max(SUPPLEMENT_SYNC_QUOTAS.acquire, 8 - todayAcquireCount)
            : SUPPLEMENT_SYNC_QUOTAS.acquire,
        trustmrr:
          todayTrustMrrCount < 8
            ? Math.max(SUPPLEMENT_SYNC_QUOTAS.trustmrr, 10 - todayTrustMrrCount)
            : SUPPLEMENT_SYNC_QUOTAS.trustmrr,
        redditTotal:
          todayRedditCount < 6
            ? Math.max(SUPPLEMENT_SYNC_QUOTAS.redditTotal, 10 - todayRedditCount)
            : SUPPLEMENT_SYNC_QUOTAS.redditTotal,
        appstore: appStoreLimit,
        interleaveMax: Math.max(
          SUPPLEMENT_SYNC_QUOTAS.interleaveMax,
          appStoreLimit + 40
        ),
      }
    : {
        ...PRIMARY_SYNC_QUOTAS,
        appstore: appStoreLimit,
      };

  return {
    collectorExcludeUrls,
    appStoreLimit,
    todayExistingCount,
    todayAppStoreCount,
    isSupplementRun,
    useCompactSupplementQuotas,
    quotas,
  };
}

/**
 * Accumulates daily `scannedCount` when a supplement run contributes new signals,
 * without inflating the counter on repeated zero-addition manual runs.
 */
export function computeMergedScannedCount(params: {
  previousScannedCount?: number | null;
  currentScannedCount: number;
  newlyDistilledCount: number;
}): number {
  const prev = params.previousScannedCount ?? 0;
  const curr = Math.max(0, params.currentScannedCount);
  if (prev <= 0) {
    return curr;
  }
  if (params.newlyDistilledCount > 0) {
    return prev + curr;
  }
  return Math.max(prev, curr);
}

/**
 * Performs round-robin interleaving across multiple pre-ranked collector streams
 * while deduplicating by URL, ensuring every source gets its top picks distilled
 * before any tail truncation (`maxItems`) occurs.
 */
export function interleaveCandidateStreams<T extends { url: string }>(
  streams: ReadonlyArray<ReadonlyArray<T>>,
  maxItems = 72
): T[] {
  if (maxItems <= 0) return [];
  const seenUrls = new Set<string>();
  const merged: T[] = [];
  const maxDepth = Math.max(0, ...streams.map((s) => s.length));

  for (let depth = 0; depth < maxDepth && merged.length < maxItems; depth++) {
    for (const stream of streams) {
      if (merged.length >= maxItems) break;
      const item = stream[depth];
      if (!item || !item.url) continue;
      if (seenUrls.has(item.url)) continue;
      seenUrls.add(item.url);
      merged.push(item);
    }
  }

  return merged;
}
