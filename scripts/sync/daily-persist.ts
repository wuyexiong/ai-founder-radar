import type { D1Executor, D1StatementSpec } from "../../src/db/d1";
import {
  distillSignalDossier,
  generateDailyEditorialSummary,
} from "../../src/lib/ai-distiller";
import { fetchOfflineDossierEvidence } from "../../src/lib/collectors/dossier-context";
import { mapWithConcurrency } from "../../src/lib/collectors/shared/http-ssrf";
import {
  buildSignalUpsertStatements,
  executeGroupedStatementsInBatches,
  refreshCorpusRuntimeSnapshot,
  upsertSignalDossiersInBatches,
} from "../../src/lib/d1-write-helpers";
import { buildSourceBreakdown } from "../../src/lib/sync-health";
import {
  computeMergedScannedCount,
  type ScheduleGateDecision,
} from "../../src/lib/sync-schedule";
import { buildSignalSeoSlug } from "../../src/lib/utils";
import { syncCompletedWeeklyRevenueReports } from "../../src/lib/weekly-report-sync";
import type {
  SignalDossierRecord,
  SignalItem,
  SignalTranslations,
  SourcePlatform,
  SummaryTranslations,
} from "../../src/types/signal";
import {
  backfillSignalMetadataAndHubStats,
  computePersistedMetadata,
} from "./backfill-metadata";
import { backfillMissingTranslations } from "./backfill-translations";
import type { DailyCollectionResult } from "./daily-collect";
import {
  formatSafeError,
  mapD1RowToSignalItem,
  parseJsonSafe,
  writeSyncOutcome,
  type D1SignalRow,
  type DistilledDossierContext,
  type RecordSyncRunFn,
} from "./shared";

export interface PersistDailySyncParams {
  d1: D1Executor;
  today: string;
  forceWeeklyReports: boolean;
  scheduleGate: ScheduleGateDecision;
  collection: DailyCollectionResult;
  newlyDistilled: SignalItem[];
  newlyDistilledDossierContexts: DistilledDossierContext[];
  llmAttempted: number;
  llmFailed: number;
  recordSyncRun: RecordSyncRunFn;
}

export async function persistDailySyncResults(
  params: PersistDailySyncParams
): Promise<void> {
  const {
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
  } = params;
  const {
    syncPlan: { quotas },
    candidatePlan,
    runStartedAtMs,
    runMode,
    rawScannedTotal,
    totalMatchedCount,
    fetchedCountsByPlatform,
    todayRawRowById,
    existingTodayStat,
  } = collection;

  let todayCrossEnrichedCount = 0;
  const updatedDossierSignalIds = new Set<string>();
  if (candidatePlan.todayEnrichments.length > 0) {
    const enrichGroups: D1StatementSpec[][] = [];
    for (const enr of candidatePlan.todayEnrichments) {
      const existingRow = todayRawRowById.get(enr.signalId);
      if (!existingRow) continue;
      const tags = parseJsonSafe<string[]>(existingRow.tags_json, []);
      const existingTranslations = parseJsonSafe<SignalTranslations>(
        existingRow.translations_json,
        {}
      );
      const prevCross = existingTranslations._meta?.crossVerifiedPlatforms ?? [];
      const mergedCross = Array.from(
        new Set<SourcePlatform>([
          existingRow.source_platform as SourcePlatform,
          ...prevCross,
          enr.addedPlatform,
        ])
      );
      const mergedTranslations: SignalTranslations = {
        ...existingTranslations,
        _meta: {
          ...(existingTranslations._meta ?? {}),
          crossVerifiedPlatforms: mergedCross,
        },
      };
      const meta = computePersistedMetadata({
        id: existingRow.id,
        titleZh: existingRow.title_zh,
        titleOrig: existingRow.title_orig,
        whatItIs: existingRow.what_it_is,
        businessSignal: existingRow.business_signal,
        indieTakeaway: existingRow.indie_takeaway,
        metricsBadge: existingRow.metrics_badge,
        tags,
        sourcePlatform: existingRow.source_platform as SourcePlatform,
        sourceSublabel: enr.nextSourceSublabel,
        translations: mergedTranslations,
      });
      enrichGroups.push(
        buildSignalUpsertStatements(
          {
            id: existingRow.id,
            dateKey: existingRow.date_key,
            titleZh: existingRow.title_zh,
            titleOrig: existingRow.title_orig,
            category: existingRow.category,
            whatItIs: existingRow.what_it_is,
            businessSignal: existingRow.business_signal,
            indieTakeaway: existingRow.indie_takeaway,
            metricsBadge: existingRow.metrics_badge,
            metricType: existingRow.metric_type,
            tags,
            topics: meta.topics,
            seoSlug: existingRow.seo_slug || meta.seoSlug,
            translations: mergedTranslations,
            score: enr.nextScore,
            isTopPick:
              Number(existingRow.is_top_pick) !== 0 || enr.nextScore >= 8.5,
            sourcePlatform: existingRow.source_platform,
            sourceSublabel: enr.nextSourceSublabel,
            sourceUrl: existingRow.source_url,
            publishedAt: existingRow.published_at,
            createdAt: existingRow.created_at,
          },
          "id"
        )
      );
    }
    if (enrichGroups.length > 0) {
      await executeGroupedStatementsInBatches(d1, enrichGroups);
      todayCrossEnrichedCount = enrichGroups.length;
    }
  }

  if (newlyDistilled.length > 0) {
    const upsertGroups = newlyDistilled.map((item) =>
      buildSignalUpsertStatements(
        {
          id: item.id,
          dateKey: item.dateKey,
          titleZh: item.titleZh,
          titleOrig: item.titleOrig,
          category: item.category,
          whatItIs: item.whatItIs,
          businessSignal: item.businessSignal,
          indieTakeaway: item.indieTakeaway,
          metricsBadge: item.metricsBadge,
          metricType: item.metricType,
          tags: item.tags,
          translations: item.translations ?? {},
          score: item.score,
          isTopPick: item.isTopPick,
          sourcePlatform: item.sourcePlatform,
          sourceSublabel: item.sourceSublabel,
          sourceUrl: item.sourceUrl,
          publishedAt: item.publishedAt,
        },
        "source_url"
      )
    );
    await executeGroupedStatementsInBatches(d1, upsertGroups);

    // 离线生成深度商业研报并写入独立宽表 signal_dossiers（单条容错隔离，绝不阻断主发刊）
    const skipDossierSync =
      process.env.SKIP_DOSSIER_SYNC?.trim().toLowerCase() === "true" ||
      process.env.SKIP_DOSSIER_SYNC?.trim() === "1";
    if (!skipDossierSync && newlyDistilledDossierContexts.length > 0) {
      const persistedIdBySourceUrl = new Map<string, string>();
      try {
        const urls = newlyDistilledDossierContexts.map((c) => c.item.sourceUrl);
        for (let offset = 0; offset < urls.length; offset += 80) {
          const slice = urls.slice(offset, offset + 80);
          const ph = slice.map((_, idx) => `?${idx + 1}`).join(", ");
          const idRes = await d1.query<{ id: string; source_url: string }>(
            `SELECT id, source_url FROM signal_items WHERE source_url IN (${ph})`,
            slice
          );
          for (const row of idRes.results) {
            persistedIdBySourceUrl.set(row.source_url, row.id);
          }
        }
      } catch {
        // Fall back to item.id when lookup fails
      }

      const dossierCandidates = newlyDistilledDossierContexts
        .filter((c) => c.item.score >= 7.5)
        .sort((a, b) => b.item.score - a.item.score)
        .slice(0, 25);
      const dossierConcurrency = Math.max(
        1,
        Math.min(
          6,
          Number.parseInt(process.env.DOSSIER_CONCURRENCY ?? "3", 10) || 3
        )
      );
      const dossierOutcomes = await mapWithConcurrency(
        dossierCandidates,
        dossierConcurrency,
        async (ctxItem, i) => {
          const effectiveSignalId =
            persistedIdBySourceUrl.get(ctxItem.item.sourceUrl) ??
            ctxItem.item.id;
          const alignedItem =
            effectiveSignalId === ctxItem.item.id
              ? ctxItem.item
              : { ...ctxItem.item, id: effectiveSignalId };
          try {
            const evidence = await fetchOfflineDossierEvidence({
              sourcePlatform: alignedItem.sourcePlatform,
              sourceUrl: alignedItem.sourceUrl,
              productUrl: alignedItem.productUrl,
            });
            const mergedRawSummary = [ctxItem.rawSummary, evidence.contextSnippet]
              .filter(Boolean)
              .join("\n");
            const { dossier, usedLlm } = await distillSignalDossier({
              item: alignedItem,
              rawSummary: mergedRawSummary || undefined,
              rawMetric: ctxItem.rawMetric,
              observedTechStack: evidence.observedTechStack,
              crossVerifiedPlatforms: ctxItem.crossVerifiedPlatforms,
              isMilestoneReentry: ctxItem.isMilestoneReentry,
              callIndex: i,
            });
            return usedLlm ? dossier : null;
          } catch (err) {
            console.warn(
              `  ⚠️ [深度研报] 生成失败已降级跳过 (${alignedItem.id}):`,
              formatSafeError(err)
            );
            return null;
          }
        }
      );
      const generatedDossiers: SignalDossierRecord[] = dossierOutcomes.filter(
        (d): d is SignalDossierRecord => d !== null
      );
      if (generatedDossiers.length > 0) {
        const res = await upsertSignalDossiersInBatches(d1, generatedDossiers);
        if (res.skippedMissingTable) {
          console.warn(
            "  ⚠️ signal_dossiers 表尚未迁移，已跳过深度研报写入（主发刊不受影响）。"
          );
        } else {
          for (const d of generatedDossiers) {
            updatedDossierSignalIds.add(d.signalId);
          }
          console.log(
            `  📘 已离线写入 ${res.written} 份四语种深度商业研报至 signal_dossiers。`
          );
        }
      }
    }
  }

  // 增量补全近 7 天缺少多语种字段的记录（全量历史补录通过 --backfill-only 手动触发）
  const backfilledCount = await backfillMissingTranslations(d1, {
    recentDays: 7,
  });

  const todayAllRes = await d1.query<D1SignalRow>(
    `SELECT * FROM signal_items WHERE date_key = ?1 ORDER BY score DESC`,
    [today]
  );
  const todayAllItems = todayAllRes.results.map(mapD1RowToSignalItem);

  if (todayAllItems.length === 0) {
    console.warn(
      `⚠️ 今日 (${today}) 尚无达到精选分数线 (>= 6.3) 的商业信号，跳过 daily_stats 看板更新。`
    );
    await recordSyncRun({
      d1,
      run: {
        dateKey: today,
        runMode,
        status: "zero_selected",
        scannedCount: rawScannedTotal,
        fetchedCount: totalMatchedCount,
        selectedCount: 0,
        llmAttempted,
        llmFailed,
        durationMs: Date.now() - runStartedAtMs,
        sourceBreakdown: buildSourceBreakdown({
          quotas,
          fetchedCounts: fetchedCountsByPlatform,
          insertedItems: newlyDistilled,
        }),
      },
    });
    writeSyncOutcome({
      dateKey: today,
      contentChanged: false,
      needsDeploy: false,
      newlyDistilledCount: 0,
      selectedCount: 0,
      updatedAt: null,
      staticDeployedAt: null,
    });
    return;
  }

  const existingSummaryTranslations = parseJsonSafe<SummaryTranslations>(
    existingTodayStat?.summary_translations_json,
    {}
  );
  const hasCompleteExistingSummary = Boolean(
    existingTodayStat?.summary_note &&
      existingSummaryTranslations.en &&
      existingSummaryTranslations.ja &&
      existingSummaryTranslations["zh-TW"]
  );

  const { summaryNote, summaryTranslations } =
    newlyDistilled.length === 0 && hasCompleteExistingSummary
      ? {
          summaryNote: existingTodayStat!.summary_note,
          summaryTranslations: existingSummaryTranslations,
        }
      : await generateDailyEditorialSummary(todayAllItems);

  const mergedScannedCount = computeMergedScannedCount({
    previousScannedCount: existingTodayStat?.scanned_count,
    currentScannedCount: rawScannedTotal,
    newlyDistilledCount: newlyDistilled.length,
  });
  const estimatedReadMinutes = Math.max(
    4,
    Math.ceil(todayAllItems.length / 3.5)
  );

  const contentChanged =
    newlyDistilled.length > 0 ||
    todayCrossEnrichedCount > 0 ||
    !existingTodayStat ||
    backfilledCount > 0;
  const nowIso = new Date().toISOString();
  const nextUpdatedAt = contentChanged
    ? nowIso
    : existingTodayStat?.updated_at || nowIso;
  const nextUsNightCheckedAt = scheduleGate.isDailyPrimary
    ? nowIso
    : (existingTodayStat?.us_night_checked_at ?? null);
  const existingStaticDeployedAt =
    existingTodayStat?.static_deployed_at ?? null;

  if (contentChanged) {
    // Corpus snapshot is refreshed once below AFTER daily_stats upsert so latestDateKey includes today
    await backfillSignalMetadataAndHubStats(d1, {
      fullScan: false,
      refreshCorpusSnapshot: false,
    });
  }

  // Orthogonal timestamps:
  // - `updated_at` advances ONLY when actual signal/summary content changes;
  // - `us_night_checked_at` records 23:30 PT primary window completion (kept schema-compatible);
  // - `static_deployed_at` is NEVER touched here (written only by `mark-static-deployed.ts` after `wrangler deploy`).
  await d1.run(
    `INSERT INTO daily_stats (
       date_key, scanned_count, selected_count, estimated_read_minutes,
       summary_note, summary_translations_json, updated_at, us_night_checked_at, static_deployed_at
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
     ON CONFLICT(date_key) DO UPDATE SET
       scanned_count = excluded.scanned_count,
       selected_count = excluded.selected_count,
       estimated_read_minutes = excluded.estimated_read_minutes,
       summary_note = excluded.summary_note,
       summary_translations_json = excluded.summary_translations_json,
       updated_at = excluded.updated_at,
       us_night_checked_at = COALESCE(excluded.us_night_checked_at, daily_stats.us_night_checked_at)`,
    [
      today,
      mergedScannedCount,
      todayAllItems.length,
      estimatedReadMinutes,
      summaryNote,
      JSON.stringify(summaryTranslations ?? {}),
      nextUpdatedAt,
      nextUsNightCheckedAt,
      existingStaticDeployedAt,
    ]
  );

  // Refresh single-row corpus_meta runtime snapshot AFTER daily_stats upsert so latestDateKey & availableDates include today
  if (contentChanged) {
    await refreshCorpusRuntimeSnapshot(d1, { nowIso });
  }

  // Auto-generate any newly completed ISO week's Verified Revenue Report (1 offline LLM call / week)
  let newlyGeneratedWeeklyReports: string[] = [];
  try {
    const weeklyRes = await syncCompletedWeeklyRevenueReports(d1, {
      forceAll: forceWeeklyReports,
      useLlm: true,
    });
    newlyGeneratedWeeklyReports = [
      ...weeklyRes.generatedWeeks,
      ...weeklyRes.upgradedWeeks,
    ];
    if (newlyGeneratedWeeklyReports.length > 0) {
      console.log(
        `📊 [Weekly Revenue Report] 已自动产出/升级周度真实收入榜: ${newlyGeneratedWeeklyReports.join(", ")}`
      );
    }
  } catch (err) {
    console.warn(
      "⚠️ 周度真实收入榜自动同步跳过（不影响主日报发刊）:",
      formatSafeError(err)
    );
  }

  const recentDatesRes = await d1.query<{ date_key: string }>(
    `SELECT date_key FROM daily_stats ORDER BY date_key DESC LIMIT 2`
  );
  const previousDateKey = recentDatesRes.results.find(
    (r) => r.date_key !== today
  )?.date_key;

  const staticCaughtUp = Boolean(
    existingStaticDeployedAt && existingStaticDeployedAt >= nextUpdatedAt
  );
  const needsDeploy =
    contentChanged ||
    !staticCaughtUp ||
    newlyGeneratedWeeklyReports.length > 0;

  const updatedDossierSignalSlugs = Array.from(updatedDossierSignalIds)
    .map((id) => {
      const matched = todayAllItems.find((it) => it.id === id);
      if (!matched) return "";
      return (
        matched.slug ||
        buildSignalSeoSlug({
          id: matched.id,
          enTitle: matched.translations?.en?.title,
          titleOrig: matched.titleOrig,
          metricsBadge:
            matched.translations?.en?.metricsBadge ?? matched.metricsBadge,
        })
      );
    })
    .filter(Boolean);

  writeSyncOutcome({
    dateKey: today,
    previousDateKey,
    contentChanged: contentChanged || newlyGeneratedWeeklyReports.length > 0,
    needsDeploy,
    newlyDistilledCount: newlyDistilled.length,
    selectedCount: todayAllItems.length,
    updatedAt: nextUpdatedAt,
    staticDeployedAt: existingStaticDeployedAt,
    ...(newlyGeneratedWeeklyReports.length > 0
      ? { newlyGeneratedWeeklyReports }
      : {}),
    ...(updatedDossierSignalSlugs.length > 0
      ? { updatedDossierSignalSlugs }
      : {}),
  });

  // Record per-source sync telemetry & alert on >= 2 consecutive active zero-output days
  const healthOutcome = await recordSyncRun({
    d1,
    run: {
      dateKey: today,
      runMode,
      status: "ok",
      scannedCount: rawScannedTotal,
      fetchedCount: totalMatchedCount,
      selectedCount: todayAllItems.length,
      llmAttempted,
      llmFailed,
      durationMs: Date.now() - runStartedAtMs,
      sourceBreakdown: buildSourceBreakdown({
        quotas,
        fetchedCounts: fetchedCountsByPlatform,
        insertedItems: newlyDistilled,
      }),
    },
  });

  console.log(
    `✅ 已成功同步至 Cloudflare D1！（今日累计扫描 ${mergedScannedCount} 条、精选 ${todayAllItems.length} 条，本次新增 ${newlyDistilled.length} 条，contentChanged=${contentChanged}，needsDeploy=${needsDeploy}，syncRunsRecorded=${healthOutcome.recorded}，silentOutages=${healthOutcome.outages.length}）`
  );
}
