import type { D1Executor, D1StatementSpec } from "../../src/db/d1";
import {
  generateDailyEditorialSummary,
  translateExistingSignalRow,
} from "../../src/lib/ai-distiller";
import { mapWithConcurrency } from "../../src/lib/collectors/shared/http-ssrf";
import {
  buildSignalUpsertStatements,
  executeGroupedStatementsInBatches,
} from "../../src/lib/d1-write-helpers";
import { getShanghaiDateKey } from "../../src/lib/sync-schedule";
import type {
  SignalTranslations,
  SourcePlatform,
  SummaryTranslations,
} from "../../src/types/signal";
import { computePersistedMetadata } from "./backfill-metadata";
import {
  mapD1RowToSignalItem,
  parseJsonSafe,
  type D1DailyStatRow,
  type D1SignalRow,
} from "./shared";

export async function backfillMissingTranslations(
  d1: D1Executor,
  options?: { recentDays?: number }
): Promise<number> {
  let updatedCount = 0;
  const recentDays = options?.recentDays;
  const cutoffDateKey =
    typeof recentDays === "number" && recentDays > 0
      ? getShanghaiDateKey(
          new Date(Date.now() - recentDays * 24 * 60 * 60 * 1000)
        )
      : null;

  const missingRes = cutoffDateKey
    ? await d1.query<D1SignalRow>(
        `SELECT * FROM signal_items
         WHERE date_key >= ?1
           AND NOT (
             json_type(translations_json, '$.en.title') IS NOT NULL
             AND json_type(translations_json, '$.ja.title') IS NOT NULL
             AND json_type(translations_json, '$."zh-TW".title') IS NOT NULL
           )
         ORDER BY date_key DESC
         LIMIT 200`,
        [cutoffDateKey]
      )
    : await d1.query<D1SignalRow>(
        `SELECT * FROM signal_items
         WHERE NOT (
           json_type(translations_json, '$.en.title') IS NOT NULL
           AND json_type(translations_json, '$.ja.title') IS NOT NULL
           AND json_type(translations_json, '$."zh-TW".title') IS NOT NULL
         )
         ORDER BY date_key DESC
         LIMIT 200`
      );
  const missingRows = missingRes.results;

  if (missingRows.length > 0) {
    console.log(
      `🌐 检测到库内有 ${missingRows.length} 条历史记录缺少完整英/繁/日多语字段，正在自动补全...`
    );
    const updateGroups: D1StatementSpec[][] = [];
    const backfillConcurrency = Math.max(
      1,
      Math.min(6, Number.parseInt(process.env.LLM_CONCURRENCY ?? "3", 10) || 3)
    );
    const outcomes = await mapWithConcurrency(
      missingRows,
      backfillConcurrency,
      async (row, i) => {
        const tags = parseJsonSafe<string[]>(row.tags_json, []);
        const existingTranslations = parseJsonSafe<SignalTranslations>(
          row.translations_json,
          {}
        );
        const result = await translateExistingSignalRow(
          {
            titleZh: row.title_zh,
            titleOrig: row.title_orig,
            whatItIs: row.what_it_is,
            businessSignal: row.business_signal,
            indieTakeaway: row.indie_takeaway,
            metricsBadge: row.metrics_badge,
            tags,
            sourcePlatform: row.source_platform,
            existingTranslations,
          },
          i
        );
        return { row, tags, i, result };
      }
    );

    for (const { row, tags, i, result } of outcomes) {
      if (result.changed) {
        const meta = computePersistedMetadata({
          id: row.id,
          titleZh: row.title_zh,
          titleOrig: row.title_orig,
          whatItIs: row.what_it_is,
          businessSignal: row.business_signal,
          indieTakeaway: row.indie_takeaway,
          metricsBadge: row.metrics_badge,
          tags,
          sourcePlatform: row.source_platform as SourcePlatform,
          sourceSublabel: row.source_sublabel,
          translations: result.translations,
        });
        updateGroups.push(
          buildSignalUpsertStatements(
            {
              id: row.id,
              dateKey: row.date_key,
              titleZh: row.title_zh,
              titleOrig: row.title_orig,
              category: row.category,
              whatItIs: row.what_it_is,
              businessSignal: row.business_signal,
              indieTakeaway: row.indie_takeaway,
              metricsBadge: row.metrics_badge,
              metricType: row.metric_type,
              tags,
              topics: meta.topics,
              seoSlug: meta.seoSlug,
              translations: result.translations,
              score: Number(row.score),
              isTopPick: Number(row.is_top_pick) !== 0,
              sourcePlatform: row.source_platform,
              sourceSublabel: row.source_sublabel,
              sourceUrl: row.source_url,
              publishedAt: row.published_at,
              createdAt: row.created_at,
            },
            "id"
          )
        );
        updatedCount += 1;
      }

      if (result.translatedByLlm) {
        console.log(
          `  ✓ [多语补全 ${i + 1}/${missingRows.length}] ${row.title_zh.slice(0, 28)} -> EN: ${(result.translations.en?.title ?? "").slice(0, 36)}`
        );
      } else {
        console.warn(
          `  ⚠️ [多语补全跳过 ${i + 1}/${missingRows.length}] LLM 未返回有效英/日翻译，保留原状态待下次重试: ${row.title_zh.slice(0, 28)}`
        );
      }
    }

    if (updateGroups.length > 0) {
      await executeGroupedStatementsInBatches(d1, updateGroups);
    }
  }

  // 检查近期 daily_stats 是否缺少多语种风向总结
  const statsRes = await d1.query<D1DailyStatRow>(
    `SELECT * FROM daily_stats ORDER BY date_key DESC LIMIT 30`
  );

  for (const stat of statsRes.results) {
    const st = parseJsonSafe<SummaryTranslations>(
      stat.summary_translations_json,
      {}
    );
    if (!st.en || !st.ja || !st["zh-TW"]) {
      const dayRowsRes = await d1.query<D1SignalRow>(
        `SELECT * FROM signal_items WHERE date_key = ?1 ORDER BY score DESC`,
        [stat.date_key]
      );
      const dayItems = dayRowsRes.results.map(mapD1RowToSignalItem);
      if (dayItems.length === 0) continue;

      const { summaryNote, summaryTranslations } =
        await generateDailyEditorialSummary(dayItems);
      const nowIso = new Date().toISOString();

      await d1.run(
        `UPDATE daily_stats
         SET summary_note = ?1,
             summary_translations_json = ?2,
             updated_at = ?3
         WHERE date_key = ?4`,
        [
          stat.summary_note || summaryNote,
          JSON.stringify(summaryTranslations ?? {}),
          nowIso,
          stat.date_key,
        ]
      );
      updatedCount += 1;
      console.log(`  ✓ [总评多语补全] ${stat.date_key} 四语种主编速览已更新`);
    }
  }

  return updatedCount;
}
