import type { D1Executor } from "../../src/db/d1";
import { distillRawItem } from "../../src/lib/ai-distiller";
import { mapWithConcurrency } from "../../src/lib/collectors/shared/http-ssrf";
import { sendOpsAlert } from "../../src/lib/ops-alert";
import { buildSourceBreakdown } from "../../src/lib/sync-health";
import {
  MIN_HEALTHY_DAILY_SIGNALS,
  type ScheduleGateDecision,
} from "../../src/lib/sync-schedule";
import { syncCompletedWeeklyRevenueReports } from "../../src/lib/weekly-report-sync";
import type { SignalItem } from "../../src/types/signal";
import { collectDailyCandidates } from "./daily-collect";
import { persistDailySyncResults } from "./daily-persist";
import {
  formatSafeError,
  writeSyncOutcome,
  type DistilledDossierContext,
  type RecordSyncRunFn,
} from "./shared";

export interface RunDailySyncPipelineParams {
  d1: D1Executor | null;
  today: string;
  skipIfTodaySynced: boolean;
  forceWeeklyReports: boolean;
  scheduleGate: ScheduleGateDecision;
  recordSyncRun: RecordSyncRunFn;
}

async function checkTodayIdempotencyGate(params: {
  d1: D1Executor;
  today: string;
  isDailyPrimary: boolean;
}): Promise<boolean> {
  const { d1, today, isDailyPrimary } = params;
  try {
    const recentStats = await d1.query<{
      date_key: string;
      selected_count: number;
      updated_at: string | null;
      static_deployed_at: string | null;
      us_night_checked_at: string | null;
    }>(
      `SELECT date_key, selected_count, updated_at, static_deployed_at, us_night_checked_at
       FROM daily_stats
       ORDER BY date_key DESC
       LIMIT 3`
    );
    const existingToday = recentStats.results.find(
      (r) => r.date_key === today
    );
    const previousDateKey = recentStats.results.find(
      (r) => r.date_key !== today
    )?.date_key;

    const count = Number(existingToday?.selected_count ?? 0);
    const updatedAt = existingToday?.updated_at ?? null;
    const staticDeployedAt = existingToday?.static_deployed_at ?? null;
    const usNightCheckedAt = existingToday?.us_night_checked_at ?? null;
    const staticCaughtUp = Boolean(
      staticDeployedAt && updatedAt && staticDeployedAt >= updatedAt
    );
    const primarySatisfied = !isDailyPrimary || Boolean(usNightCheckedAt);

    if (count >= MIN_HEALTHY_DAILY_SIGNALS && primarySatisfied) {
      // Still verify whether any newly completed ISO week needs Weekly Revenue Report synthesis/upgrade
      let newlyGeneratedWeeklyReports: string[] = [];
      try {
        const weeklyRes = await syncCompletedWeeklyRevenueReports(d1, {
          useLlm: true,
        });
        newlyGeneratedWeeklyReports = [
          ...weeklyRes.generatedWeeks,
          ...weeklyRes.upgradedWeeks,
        ];
        if (newlyGeneratedWeeklyReports.length > 0) {
          console.log(
            `📊 [Weekly Revenue Report] 幂等补检自动产出/升级周度真实收入榜: ${newlyGeneratedWeeklyReports.join(", ")}`
          );
        }
      } catch (weeklyErr) {
        console.warn(
          "⚠️ 幂等补检周度真实收入榜跳过:",
          formatSafeError(weeklyErr)
        );
      }

      const hasWeeklyUpdates = newlyGeneratedWeeklyReports.length > 0;
      const needsDeploy = !staticCaughtUp || hasWeeklyUpdates;
      console.log(
        `⏭️ [AI Founder Radar] 幂等锁检测到今日 (${today}) 已在 D1 收录 ${count} 条商业信号（0 抓取 / weeklyUpdated=${newlyGeneratedWeeklyReports.length}，needsDeploy=${needsDeploy}）。`
      );
      writeSyncOutcome({
        dateKey: today,
        previousDateKey,
        contentChanged: hasWeeklyUpdates,
        needsDeploy,
        newlyDistilledCount: 0,
        selectedCount: count,
        updatedAt,
        staticDeployedAt,
        ...(hasWeeklyUpdates ? { newlyGeneratedWeeklyReports } : {}),
      });
      return true;
    }

    console.log(
      `🔄 [AI Founder Radar] 兜底调度检测到今日 (${today}) 尚未达到健康发刊线（当前 ${count} 条），自动触发补跑...`
    );
  } catch (err) {
    console.warn(
      "⚠️ 检查 D1 今日同步状态失败，继续执行完整同步:",
      formatSafeError(err)
    );
  }
  return false;
}

export async function runDailySyncPipeline(
  params: RunDailySyncPipelineParams
): Promise<void> {
  const {
    d1,
    today,
    skipIfTodaySynced,
    forceWeeklyReports,
    scheduleGate,
    recordSyncRun,
  } = params;

  if (skipIfTodaySynced && d1) {
    const alreadySynced = await checkTodayIdempotencyGate({
      d1,
      today,
      isDailyPrimary: scheduleGate.isDailyPrimary,
    });
    if (alreadySynced) {
      return;
    }
  }

  const collection = await collectDailyCandidates({
    d1,
    today,
    skipIfTodaySynced,
    scheduleGate,
  });

  const {
    syncPlan: { quotas },
    candidatePlan,
    runStartedAtMs,
    runMode,
    rawScannedTotal,
    totalMatchedCount,
    fetchedCountsByPlatform,
  } = collection;

  if (rawScannedTotal === 0) {
    console.error(
      "❌ 所有 8 个上游信源扫描结果均为 0，疑似网络中断或全线上游异常！"
    );
    if (d1) {
      await recordSyncRun({
        d1,
        skipOutageAlert: true,
        run: {
          dateKey: today,
          runMode,
          status: "all_sources_empty",
          scannedCount: 0,
          fetchedCount: 0,
          selectedCount: 0,
          llmAttempted: 0,
          llmFailed: 0,
          durationMs: Date.now() - runStartedAtMs,
          sourceBreakdown: buildSourceBreakdown({
            quotas,
            fetchedCounts: fetchedCountsByPlatform,
          }),
        },
      });
    }
    await sendOpsAlert({
      severity: "error",
      source: "github-sync",
      code: "ALL_SOURCES_EMPTY",
      title: "全部 8 个上游信源扫描结果为 0",
      summary: `${today} 同步任务未采集到任何上游候选条目，已中止入库。`,
      dateKey: today,
    });
    process.exit(1);
  }

  for (const skip of candidatePlan.skipped) {
    const label =
      skip.reason === "today_existing"
        ? "复用今日已入库记录"
        : skip.reason === "recent_3d_cross_source"
          ? "近3日跨源同产品已收录，跳过 LLM"
          : skip.reason === "recent_30d_duplicate"
            ? "近30日去重池已存在，跳过 LLM"
            : "历史去重池已存在（未达里程碑跃升），跳过 LLM";
    console.log(
      `  ↺ ${label} (${skip.sourcePlatform}): ${skip.title.slice(0, 38)}`
    );
  }

  const newlyDistilled: SignalItem[] = [];
  const newlyDistilledDossierContexts: DistilledDossierContext[] = [];
  const llmConcurrency = Math.max(
    1,
    Math.min(6, Number.parseInt(process.env.LLM_CONCURRENCY ?? "3", 10) || 3)
  );
  const totalToDistill = candidatePlan.toDistill.length;
  const distillOutcomes = await mapWithConcurrency(
    candidatePlan.toDistill,
    llmConcurrency,
    async (entry, i) => {
      const res = await distillRawItem(entry.item, today, i);
      return { entry, index: i, ...res };
    }
  );

  const llmAttempted = distillOutcomes.length;
  let llmFailed = 0;

  for (const { entry, index: i, item, usedLlm } of distillOutcomes) {
    const raw = entry.item;
    if (!usedLlm) {
      llmFailed++;
      console.warn(
        `  ⚠️ [${i + 1}/${totalToDistill}] LLM 提炼失败，拒绝写入未提炼占位数据: ${raw.title.slice(0, 42)}`
      );
      continue;
    }

    if (item.score < 6.3) {
      console.log(
        `  ⊘ [${i + 1}/${totalToDistill}] 低分玩具/水贴已过滤 (${item.score.toFixed(1)}): ${raw.title.slice(0, 42)}`
      );
      continue;
    }

    if (entry.scoreBoost > 0) {
      item.score = Math.min(
        10,
        Number((item.score + entry.scoreBoost).toFixed(1))
      );
      item.isTopPick = item.score >= 8.5;
    }

    if (entry.crossVerifiedPlatforms.length > 1 || entry.isMilestoneReentry) {
      item.translations = {
        ...(item.translations ?? {}),
        _meta: {
          ...(item.translations?._meta ?? {}),
          ...(entry.crossVerifiedPlatforms.length > 1
            ? { crossVerifiedPlatforms: entry.crossVerifiedPlatforms }
            : {}),
          ...(entry.isMilestoneReentry ? { isMilestoneReentry: true } : {}),
        },
      };
    }

    newlyDistilled.push(item);
    newlyDistilledDossierContexts.push({
      item,
      rawSummary: raw.summary,
      rawMetric: raw.rawMetric,
      crossVerifiedPlatforms: entry.crossVerifiedPlatforms,
      isMilestoneReentry: entry.isMilestoneReentry,
    });
    const badgeTag = entry.isMilestoneReentry
      ? " 📈里程碑"
      : entry.crossVerifiedPlatforms.length > 1
        ? ` 🔗${entry.crossVerifiedPlatforms.length}源交叉验证`
        : "";
    console.log(
      `  ✓ [${i + 1}/${totalToDistill}] [${item.sourcePlatform} · ${item.score.toFixed(1)}${badgeTag}] ${item.titleZh.slice(0, 36)}`
    );
  }

  if (
    llmAttempted > 0 &&
    llmFailed === llmAttempted &&
    newlyDistilled.length === 0
  ) {
    console.error(
      `❌ 本次共尝试提炼 ${llmAttempted} 条候选信号，全部遭遇 LLM 失败（密钥失效、配额耗尽或接口超时），终止入库以防脏数据！`
    );
    if (d1) {
      await recordSyncRun({
        d1,
        run: {
          dateKey: today,
          runMode,
          status: "all_llm_failed",
          scannedCount: rawScannedTotal,
          fetchedCount: totalMatchedCount,
          selectedCount: 0,
          llmAttempted,
          llmFailed,
          durationMs: Date.now() - runStartedAtMs,
          sourceBreakdown: buildSourceBreakdown({
            quotas,
            fetchedCounts: fetchedCountsByPlatform,
          }),
        },
      });
    }
    await sendOpsAlert({
      severity: "error",
      source: "github-sync",
      code: "ALL_LLM_FAILED",
      title: "LLM 提炼全部失败",
      summary: `${today} 共尝试提炼 ${llmAttempted} 条信号但全部失败，请检查 GEMINI_API_KEY / LLM_API_KEY 密钥与配额。`,
      dateKey: today,
      details: { llmAttempted, llmFailed },
    });
    process.exit(1);
  }

  if (!d1) {
    console.log(
      `ℹ️ 当前以无库校验模式运行，本次抓取已完成验证（新增四语种提炼 ${newlyDistilled.length} 条）。`
    );
    writeSyncOutcome({
      dateKey: today,
      contentChanged: newlyDistilled.length > 0,
      needsDeploy: false,
      newlyDistilledCount: newlyDistilled.length,
      selectedCount: newlyDistilled.length,
      updatedAt: null,
      staticDeployedAt: null,
    });
    return;
  }

  await persistDailySyncResults({
    d1,
    today,
    forceWeeklyReports,
    scheduleGate,
    collection,
    newlyDistilled,
    newlyDistilledDossierContexts,
    llmAttempted,
    llmFailed,
    recordSyncRun,
  });
}
