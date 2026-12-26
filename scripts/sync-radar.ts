import { execFileSync, spawnSync } from "node:child_process";
import { config } from "dotenv";
import { resolveCliD1Executor } from "../src/db/d1-cli";
import {
  buildHubStatsRefreshStatements,
  refreshCorpusRuntimeSnapshot,
} from "../src/lib/d1-write-helpers";
import { sendOpsAlert } from "../src/lib/ops-alert";
import { recordSyncRunAndCheckHealth } from "../src/lib/sync-health";
import {
  evaluateScheduleGate,
  getShanghaiDateKey,
} from "../src/lib/sync-schedule";
import { syncCompletedWeeklyRevenueReports } from "../src/lib/weekly-report-sync";
import { backfillMissingSignalDossiers } from "./sync/backfill-dossiers";
import { backfillSignalMetadataAndHubStats } from "./sync/backfill-metadata";
import { backfillMissingTranslations } from "./sync/backfill-translations";
import { runDailySyncPipeline } from "./sync/daily-pipeline";
import {
  enrichLocalDatasetFile,
  formatSafeError,
  parseSyncCliFlags,
  writeSyncOutcome,
} from "./sync/shared";

// Node --use-env-proxy 需在进程启动前存在 HTTPS_PROXY 环境变量才会初始化代理连接池
if (
  process.platform === "darwin" &&
  !process.env.HTTPS_PROXY &&
  !process.env._INDIE_RADAR_PROXY_READY
) {
  try {
    const scutilOut = execFileSync("scutil", ["--proxy"], { encoding: "utf8" });
    const enabled = scutilOut.match(/HTTPEnable\s*:\s*1/);
    const host = scutilOut.match(/HTTPProxy\s*:\s*([^\s]+)/)?.[1];
    const port = scutilOut.match(/HTTPPort\s*:\s*(\d+)/)?.[1];
    if (enabled && host && port) {
      const proxyUrl = `http://${host}:${port}`;
      const child = spawnSync(
        process.execPath,
        process.execArgv.concat(process.argv.slice(1)),
        {
          stdio: "inherit",
          env: {
            ...process.env,
            HTTP_PROXY: proxyUrl,
            HTTPS_PROXY: proxyUrl,
            NO_PROXY: "127.0.0.1,localhost",
            _INDIE_RADAR_PROXY_READY: "1",
          },
        }
      );
      process.exit(child.status ?? 0);
    }
  } catch {
    // ignore and proceed directly
  }
}

config({ path: ".env.local" });

async function main(): Promise<void> {
  const flags = parseSyncCliFlags();
  const today = getShanghaiDateKey();

  const scheduleGate = evaluateScheduleGate({
    eventName: process.env.GITHUB_EVENT_NAME,
    scheduleCron: process.env.GITHUB_SCHEDULE_CRON,
    syncMode: process.env.SYNC_MODE,
    gateApproved:
      process.env.GITHUB_GATE_APPROVED?.trim().toLowerCase() === "true",
  });

  if (
    !flags.backfillOnly &&
    !flags.backfillMetadataOnly &&
    !flags.backfillDossierOnly &&
    !flags.refreshMetaOnly &&
    !flags.weeklyReportsOnly &&
    !flags.enrichLocal &&
    !scheduleGate.shouldRun
  ) {
    console.log(`⏭️ [AI Founder Radar] ${scheduleGate.reason}`);
    writeSyncOutcome({
      dateKey: today,
      contentChanged: false,
      needsDeploy: false,
      newlyDistilledCount: 0,
      selectedCount: 0,
      updatedAt: null,
      staticDeployedAt: null,
    });
    process.exit(0);
  }

  const d1 = flags.dryRunNoDb
    ? null
    : resolveCliD1Executor({
        remote: flags.useLocal ? false : true,
      });

  if (flags.enrichLocal) {
    await enrichLocalDatasetFile();
  }

  if (flags.refreshMetaOnly) {
    if (!d1) {
      console.log("ℹ️ 未检测到 Cloudflare D1 执行器，跳过元数据快照刷新。");
      process.exit(0);
    }
    const nowIso = new Date().toISOString();
    await d1.batch(buildHubStatsRefreshStatements(nowIso));
    const snap = await refreshCorpusRuntimeSnapshot(d1, { nowIso });
    console.log(
      `✅ 已刷新 D1 hub_stats 与 corpus_meta 快照（corpusSize=${snap.corpusSize}, buckets=${Object.keys(snap.scoreBuckets).length}, dates=${snap.availableDates.length}, sitemapTotal=${snap.sitemapShardSummary.totalCount}）`
    );
    process.exit(0);
  }

  if (flags.weeklyReportsOnly) {
    if (!d1) {
      console.log("ℹ️ 未检测到 Cloudflare D1 执行器，跳过周度真实收入榜同步。");
      process.exit(0);
    }
    console.log(
      `📊 [AI Founder Radar] 开始生成/补全已完结 ISO 周真实收入榜 (force=${flags.forceWeeklyReports})...`
    );
    const weeklyRes = await syncCompletedWeeklyRevenueReports(d1, {
      forceAll: flags.forceWeeklyReports,
      useLlm: true,
    });
    console.log(
      `✅ 周度真实收入榜同步完成（已完结周=${weeklyRes.completedWeeksFound}, 新增=${weeklyRes.generatedWeeks.join(",") || "无"}, 升级=${weeklyRes.upgradedWeeks.join(",") || "无"}, 最新周=${weeklyRes.latestWeekKey ?? "无"}, skippedMissingTable=${weeklyRes.skippedDueToMissingTable}）`
    );
    process.exit(0);
  }

  if (flags.backfillMetadataOnly) {
    if (!d1) {
      console.log("ℹ️ 未检测到 Cloudflare D1 执行器，跳过离线元数据回填。");
      process.exit(0);
    }
    console.log(
      "🧭 [AI Founder Radar] 启动 D1 离线 topics / seo_slug / FTS5 / hub_stats 全量回填（0 LLM / 0 抓取）..."
    );
    await backfillSignalMetadataAndHubStats(d1, { fullScan: true });
    console.log("✅ D1 离线元数据与 Hub 聚合回填全部完成！");
    process.exit(0);
  }

  if (flags.backfillDossierOnly) {
    if (!d1) {
      console.log("ℹ️ 未检测到 Cloudflare D1 执行器，跳过深度研报回填。");
      process.exit(0);
    }
    await backfillMissingSignalDossiers(d1, {
      limit: flags.dossierLimit,
      minScore: flags.dossierMinScore,
      purgeEdgeCache: !flags.useLocal,
    });
    console.log("✅ D1 离线深度研报回填执行完成！");
    process.exit(0);
  }

  if (flags.backfillOnly) {
    if (!d1) {
      console.log("ℹ️ 未检测到 Cloudflare D1 执行器，跳过云端回填。");
      process.exit(0);
    }
    console.log(
      "🌐 [AI Founder Radar] 启动 D1 历史记录四语种（简/繁/英/日）补全..."
    );
    await backfillMissingTranslations(d1);
    await backfillSignalMetadataAndHubStats(d1, { fullScan: true });
    console.log("✅ D1 多语言数据与 Hub 聚合回填全部完成！");
    process.exit(0);
  }

  await runDailySyncPipeline({
    d1,
    today,
    skipIfTodaySynced: flags.skipIfTodaySynced,
    forceWeeklyReports: flags.forceWeeklyReports,
    scheduleGate,
    recordSyncRun: recordSyncRunAndCheckHealth,
  });

  process.exit(0);
}

main().catch(async (err) => {
  const safeErr = formatSafeError(err);
  console.error("❌ 同步任务异常:", safeErr);
  await sendOpsAlert({
    severity: "error",
    source: "github-sync",
    code: "SYNC_UNHANDLED_ERROR",
    title: "每日信源同步异常中断",
    summary: safeErr.slice(0, 300),
    dateKey: getShanghaiDateKey(),
  });
  process.exit(1);
});
