import type { D1Executor } from "@/db/d1";
import { generateWeeklyRevenueEditorial } from "@/lib/ai-distiller";
import {
  buildFallbackWeeklyEditorial,
  buildWeeklyRevenueReportData,
  getIsoWeekInfo,
  isCompletedIsoWeek,
  type IsoWeekInfo,
  type WeeklyRevenueReportData,
} from "@/lib/revenue-report";
import {
  isValidTopicSlug,
  matchCanonicalTopics,
  type TopicSlug,
} from "@/lib/seo-taxonomy";
import type { RawSignalRecord } from "@/lib/signals-repo";
import { buildSignalSeoSlug } from "@/lib/utils";
import { toTraditionalTw } from "@/lib/zh-convert";
import type {
  MetricType,
  SignalCategory,
  SignalTranslations,
  SourcePlatform,
} from "@/types/signal";

interface D1RevenueSignalRow {
  id: string;
  date_key: string;
  title_zh: string;
  title_orig: string;
  category: string;
  what_it_is: string;
  business_signal: string;
  indie_takeaway: string;
  metrics_badge: string;
  metric_type: string;
  tags_json: string;
  topics_json: string;
  seo_slug: string;
  translations_json: string;
  score: number;
  is_top_pick: number | boolean;
  source_platform: string;
  source_sublabel: string;
  source_url: string;
  published_at: string;
}

interface ExistingWeeklyReportRow {
  week_key: string;
  editorial_source: string;
  total_revenue_signals: number;
  disclosed_usd_count: number;
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapD1RowToRawSignalRecord(row: D1RevenueSignalRow): RawSignalRecord {
  const tags = parseJsonSafe<string[]>(row.tags_json, []);
  const persistedTopics = parseJsonSafe<string[]>(row.topics_json, []);
  const translations = parseJsonSafe<SignalTranslations>(
    row.translations_json,
    {}
  );
  const validTopics = persistedTopics.filter((t): t is TopicSlug =>
    isValidTopicSlug(t)
  );
  const topics =
    validTopics.length > 0
      ? validTopics
      : matchCanonicalTopics({
          titleZh: row.title_zh,
          titleOrig: row.title_orig,
          whatItIs: row.what_it_is,
          businessSignal: row.business_signal,
          indieTakeaway: row.indie_takeaway,
          tags,
          sourcePlatform: row.source_platform as SourcePlatform,
          sourceSublabel: row.source_sublabel,
          translations,
        });

  return {
    id: String(row.id),
    dateKey: String(row.date_key),
    titleZh: String(row.title_zh ?? ""),
    titleOrig: String(row.title_orig ?? ""),
    category: row.category as SignalCategory,
    whatItIs: String(row.what_it_is ?? ""),
    businessSignal: String(row.business_signal ?? ""),
    indieTakeaway: String(row.indie_takeaway ?? ""),
    metricsBadge: String(row.metrics_badge ?? ""),
    metricType: row.metric_type as MetricType,
    tags,
    topics,
    seoSlug:
      row.seo_slug?.trim() ||
      buildSignalSeoSlug({
        id: String(row.id),
        enTitle: translations.en?.title,
        titleOrig: row.title_orig,
        metricsBadge: translations.en?.metricsBadge || row.metrics_badge,
      }),
    score: Number(row.score ?? 7.5),
    isTopPick:
      typeof row.is_top_pick === "boolean"
        ? row.is_top_pick
        : Number(row.is_top_pick) !== 0,
    sourcePlatform: row.source_platform as SourcePlatform,
    sourceSublabel: String(row.source_sublabel ?? ""),
    sourceUrl: String(row.source_url ?? ""),
    publishedAt: String(row.published_at ?? ""),
    translations,
  };
}

export interface SyncWeeklyRevenueReportsResult {
  completedWeeksFound: number;
  generatedWeeks: string[];
  upgradedWeeks: string[];
  latestWeekKey: string | null;
  skippedDueToMissingTable: boolean;
}

/**
 * Offline GitHub Actions job: detects newly completed ISO weeks (`Monday..Sunday`) in D1,
 * computes deduplicated tiered USD revenue rankings + WoW benchmarks, invokes 1 offline
 * LLM call per new week for 4-locale deep takeaways & FAQs (with deterministic fallback),
 * and upserts `weekly_revenue_reports` (1 row written per week).
 */
export async function syncCompletedWeeklyRevenueReports(
  d1: D1Executor,
  options: {
    forceAll?: boolean;
    forceWeeks?: readonly string[];
    useLlm?: boolean;
    maxWeeksPerRun?: number;
    minActiveDays?: number;
  } = {}
): Promise<SyncWeeklyRevenueReportsResult> {
  const forceWeekSet = new Set(options.forceWeeks ?? []);
  const maxWeeksPerRun = options.maxWeeksPerRun ?? 6;
  const useLlm = options.useLlm !== false;

  // 1. Read all available archive dates from daily_stats
  const datesRes = await d1.query<{ date_key: string }>(
    `SELECT date_key FROM daily_stats ORDER BY date_key DESC LIMIT 400`
  );
  const availableDates = datesRes.results
    .map((r) => String(r.date_key))
    .filter(Boolean);

  if (availableDates.length === 0) {
    return {
      completedWeeksFound: 0,
      generatedWeeks: [],
      upgradedWeeks: [],
      latestWeekKey: null,
      skippedDueToMissingTable: false,
    };
  }

  const latestAvailableDate = availableDates[0]!;

  // Group available archive dates into ISO weeks
  const weeksMap = new Map<string, { info: IsoWeekInfo; activeDays: number }>();
  for (const d of availableDates) {
    const info = getIsoWeekInfo(d);
    if (!info) continue;
    const cur = weeksMap.get(info.weekKey);
    if (!cur) {
      weeksMap.set(info.weekKey, { info, activeDays: 1 });
    } else {
      cur.activeDays += 1;
    }
  }

  // Chronological oldest -> newest so WoW deltas can chain smoothly
  const completedWeeks = Array.from(weeksMap.values())
    .filter((w) =>
      isCompletedIsoWeek({
        endDate: w.info.endDate,
        activeDays: w.activeDays,
        latestAvailableDate,
        minActiveDays: options.minActiveDays,
      })
    )
    .sort((a, b) => a.info.weekKey.localeCompare(b.info.weekKey));

  if (completedWeeks.length === 0) {
    return {
      completedWeeksFound: 0,
      generatedWeeks: [],
      upgradedWeeks: [],
      latestWeekKey: null,
      skippedDueToMissingTable: false,
    };
  }

  // 2. Check existing rows in weekly_revenue_reports (gracefully skip if migration not applied yet)
  let existingMap = new Map<string, ExistingWeeklyReportRow>();
  try {
    const existingRes = await d1.query<ExistingWeeklyReportRow>(
      `SELECT week_key, editorial_source, total_revenue_signals, disclosed_usd_count
       FROM weekly_revenue_reports
       ORDER BY week_key ASC`
    );
    existingMap = new Map(
      existingRes.results.map((r) => [String(r.week_key), r])
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/no such table/i.test(msg)) {
      return {
        completedWeeksFound: completedWeeks.length,
        generatedWeeks: [],
        upgradedWeeks: [],
        latestWeekKey: null,
        skippedDueToMissingTable: true,
      };
    }
    throw err;
  }

  const generatedWeeks: string[] = [];
  const upgradedWeeks: string[] = [];
  let previousWeekSummary: {
    endDate: string;
    totalRevenueSignals: number;
    disclosedUsdCount: number;
  } | null = null;
  let processedInThisRun = 0;

  const isAdjacentIsoWeek = (prevEndDate: string, currStartDate: string): boolean => {
    const prevMs = Date.parse(`${prevEndDate}T00:00:00Z`);
    const currMs = Date.parse(`${currStartDate}T00:00:00Z`);
    return (
      Number.isFinite(prevMs) &&
      Number.isFinite(currMs) &&
      Math.round((currMs - prevMs) / 86_400_000) === 1
    );
  };

  for (const w of completedWeeks) {
    const adjacentPrevSummary =
      previousWeekSummary &&
      isAdjacentIsoWeek(previousWeekSummary.endDate, w.info.startDate)
        ? {
            totalRevenueSignals: previousWeekSummary.totalRevenueSignals,
            disclosedUsdCount: previousWeekSummary.disclosedUsdCount,
          }
        : null;
    const existing = existingMap.get(w.info.weekKey);
    const shouldGenerate =
      !existing ||
      Boolean(options.forceAll) ||
      forceWeekSet.has(w.info.weekKey) ||
      (useLlm && existing.editorial_source !== "llm");

    if (!shouldGenerate || processedInThisRun >= maxWeeksPerRun) {
      if (existing) {
        previousWeekSummary = {
          endDate: w.info.endDate,
          totalRevenueSignals: Number(existing.total_revenue_signals ?? 0),
          disclosedUsdCount: Number(existing.disclosed_usd_count ?? 0),
        };
      } else {
        previousWeekSummary = null;
      }
      continue;
    }

    // Uses partial index `signal_items_revenue_date_score_idx`
    const rowsRes = await d1.query<D1RevenueSignalRow>(
      `SELECT
         id, date_key, title_zh, title_orig, category, what_it_is, business_signal,
         indie_takeaway, metrics_badge, metric_type, tags_json, topics_json, seo_slug,
         translations_json, score, is_top_pick, source_platform, source_sublabel,
         source_url, published_at
       FROM signal_items
       WHERE (category = 'revenue' OR metric_type = 'revenue')
         AND date_key >= ?1
         AND date_key <= ?2
       ORDER BY date_key DESC, score DESC
       LIMIT 600`,
      [w.info.startDate, w.info.endDate]
    );

    const records = rowsRes.results.map(mapD1RowToRawSignalRecord);
    const reportData: WeeklyRevenueReportData = buildWeeklyRevenueReportData({
      weekInfo: w.info,
      records,
      activeDays: w.activeDays,
      previousWeekSummary: adjacentPrevSummary,
    });

    const signalsById: Record<string, RawSignalRecord> = {};
    for (const r of records) {
      signalsById[r.id] = r;
    }

    const editorialResult = useLlm
      ? await generateWeeklyRevenueEditorial({
          data: reportData,
          signalsById,
        })
      : (() => {
          const fallback = buildFallbackWeeklyEditorial({
            data: reportData,
            signalsById,
          });
          const zh = fallback.zh;
          return {
            editorialTranslations: {
              ...fallback,
              "zh-TW": {
                headlineSummary: toTraditionalTw(zh.headlineSummary),
                takeaways: zh.takeaways.map((t) => toTraditionalTw(t)),
                faqs: zh.faqs.map((f) => ({
                  question: toTraditionalTw(f.question),
                  answer: toTraditionalTw(f.answer),
                })),
              },
            },
            editorialSource: "fallback" as const,
          };
        })();

    // If an existing fallback row didn't upgrade to LLM and isn't forced, skip needless write
    if (
      existing &&
      !options.forceAll &&
      !forceWeekSet.has(w.info.weekKey) &&
      existing.editorial_source === "fallback" &&
      editorialResult.editorialSource === "fallback"
    ) {
      previousWeekSummary = {
        endDate: w.info.endDate,
        totalRevenueSignals: reportData.summary.totalRevenueSignals,
        disclosedUsdCount: reportData.summary.disclosedUsdCount,
      };
      continue;
    }

    const nowIso = new Date().toISOString();
    await d1.run(
      `INSERT INTO weekly_revenue_reports (
         week_key, start_date, end_date, active_days,
         total_revenue_signals, disclosed_usd_count, indie_count, scale_count, appstore_count,
         indie_median_mrr_usd, top_monthly_usd,
         report_json, editorial_translations_json, editorial_source,
         generated_at, updated_at
       ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
       ON CONFLICT(week_key) DO UPDATE SET
         start_date = excluded.start_date,
         end_date = excluded.end_date,
         active_days = excluded.active_days,
         total_revenue_signals = excluded.total_revenue_signals,
         disclosed_usd_count = excluded.disclosed_usd_count,
         indie_count = excluded.indie_count,
         scale_count = excluded.scale_count,
         appstore_count = excluded.appstore_count,
         indie_median_mrr_usd = excluded.indie_median_mrr_usd,
         top_monthly_usd = excluded.top_monthly_usd,
         report_json = excluded.report_json,
         editorial_translations_json = excluded.editorial_translations_json,
         editorial_source = excluded.editorial_source,
         updated_at = excluded.updated_at`,
      [
        reportData.weekKey,
        reportData.startDate,
        reportData.endDate,
        reportData.activeDays,
        reportData.summary.totalRevenueSignals,
        reportData.summary.disclosedUsdCount,
        reportData.summary.indieCount,
        reportData.summary.scaleCount,
        reportData.summary.appstoreCount,
        reportData.summary.indieMedianMrrUsd,
        reportData.summary.topOverallMonthlyUsd,
        JSON.stringify(reportData),
        JSON.stringify(editorialResult.editorialTranslations),
        editorialResult.editorialSource,
        nowIso,
        nowIso,
      ]
    );

    if (!existing) {
      generatedWeeks.push(reportData.weekKey);
    } else {
      upgradedWeeks.push(reportData.weekKey);
    }
    processedInThisRun += 1;
    previousWeekSummary = {
      endDate: w.info.endDate,
      totalRevenueSignals: reportData.summary.totalRevenueSignals,
      disclosedUsdCount: reportData.summary.disclosedUsdCount,
    };
  }

  return {
    completedWeeksFound: completedWeeks.length,
    generatedWeeks,
    upgradedWeeks,
    latestWeekKey: completedWeeks[completedWeeks.length - 1]?.info.weekKey ?? null,
    skippedDueToMissingTable: false,
  };
}
