import {
  type D1Executor,
  hasD1Configured,
  resolveD1Executor,
} from "@/db/d1";
import type { Locale } from "@/i18n/config";
import { getSourceCopy } from "@/lib/seo-taxonomy";
import type { RepoQueryContext } from "@/lib/signals-repo";
import { fetchNarrowRawSignalsByIds } from "@/lib/signals-repo";
import type { SourcePlatform } from "@/types/signal";
import { isValidIsoWeekKey } from "./iso-week-and-parser";
import type {
  StoredWeeklyRevenueReport,
  WeeklyRevenueEditorialTranslations,
  WeeklyRevenueReportData,
  WeeklyRevenueReportResolution,
} from "./types";
import { hydrateWeeklyRevenueReport } from "./valuation-and-hydration";

/**
 * Resolves a completed historical ISO week's Verified Revenue Report on-demand from D1
 * (1 PK read on `weekly_revenue_reports` + PK list of `availableWeeks` + single-locale narrow `signal_items` batch),
 * enabling permanent 30-day edge-cached `/[locale]/reports/weekly-revenue/[week]` archives with 0 SSG file growth
 * and zero 56-week 404 decay.
 */
export async function resolveWeeklyRevenueReportPayload(
  locale: Locale,
  weekKey: string,
  ctx?: RepoQueryContext & { d1?: D1Executor | null }
): Promise<WeeklyRevenueReportResolution> {
  if (!isValidIsoWeekKey(weekKey)) {
    return { status: "not_found", degraded: false };
  }

  const d1 =
    ctx?.d1 !== undefined
      ? ctx.d1
      : resolveD1Executor(ctx?.env, { preferReadReplica: true });
  const d1Ready = ctx?.d1 ? true : ctx?.d1 === null ? false : hasD1Configured(ctx?.env);

  if (!d1 || !d1Ready) {
    return { status: "not_found", degraded: false };
  }

  try {
    const [targetRes, weeksRes] = await d1.batch<Record<string, unknown>>([
      {
        sql: `SELECT week_key, start_date, end_date, active_days, report_json,
                     editorial_translations_json, editorial_source, generated_at, updated_at
              FROM weekly_revenue_reports
              WHERE week_key = ?1
              LIMIT 1`,
        params: [weekKey],
      },
      {
        sql: `SELECT week_key
              FROM weekly_revenue_reports
              ORDER BY week_key DESC
              LIMIT 260`,
      },
    ]);

    const row = targetRes?.results?.[0];
    if (!row) {
      return { status: "not_found", degraded: false };
    }

    let parsedData: WeeklyRevenueReportData | null = null;
    try {
      parsedData = JSON.parse(
        String(row.report_json ?? "{}")
      ) as WeeklyRevenueReportData;
    } catch {
      parsedData = null;
    }
    if (!parsedData || !parsedData.weekKey) {
      return { status: "not_found", degraded: false };
    }

    let editorialTranslations: WeeklyRevenueEditorialTranslations = {};
    try {
      editorialTranslations = JSON.parse(
        String(row.editorial_translations_json ?? "{}")
      ) as WeeklyRevenueEditorialTranslations;
    } catch {
      editorialTranslations = {};
    }

    const stored: StoredWeeklyRevenueReport = {
      weekKey: String(row.week_key),
      startDate: String(row.start_date ?? ""),
      endDate: String(row.end_date ?? ""),
      activeDays: Number(row.active_days ?? parsedData.activeDays ?? 0),
      data: parsedData,
      editorialTranslations,
      editorialSource: row.editorial_source === "llm" ? "llm" : "fallback",
      generatedAt: String(row.generated_at ?? ""),
      updatedAt: String(row.updated_at ?? ""),
    };

    const signalIds: string[] = [];
    for (const entry of parsedData.entries ?? []) {
      signalIds.push(entry.signalId);
    }
    for (const appId of parsedData.appStoreTopIds ?? []) {
      signalIds.push(appId);
    }
    for (const topic of parsedData.topicBreakdown ?? []) {
      if (topic.topSignalId) signalIds.push(topic.topSignalId);
    }

    // Also include any listing-only M&A deals within `[startDate, endDate]` so SSR `[week]`
    // and SSG `/reports/weekly-revenue` compute identical M&A valuation multiples.
    if (stored.startDate && stored.endDate) {
      const weekRevIdsRes = await d1.query<{ id: string }>(
        `SELECT id
         FROM signal_items
         WHERE (category = 'revenue' OR metric_type = 'revenue')
           AND date_key >= ?1
           AND date_key <= ?2
         ORDER BY date_key DESC, score DESC
         LIMIT 120`,
        [stored.startDate, stored.endDate]
      );
      for (const r of weekRevIdsRes.results) {
        if (r.id) signalIds.push(String(r.id));
      }
    }

    const signalsById = await fetchNarrowRawSignalsByIds(signalIds, locale, ctx);
    const hydrated = hydrateWeeklyRevenueReport({
      report: stored,
      locale,
      signalsById,
    });
    const availableWeeks = (weeksRes?.results ?? [])
      .map((r) => String(r.week_key ?? "").trim())
      .filter(Boolean);

    return {
      status: "ok",
      report: hydrated,
      availableWeeks:
        availableWeeks.length > 0 ? availableWeeks : [stored.weekKey],
      degraded: false,
    };
  } catch {
    return { status: "error", degraded: true };
  }
}

/**
 * Formats localized source platform name helper re-export for report components.
 */
export function getRevenuePlatformDisplayName(
  platform: SourcePlatform,
  locale: Locale
): string {
  return getSourceCopy(platform, locale).label;
}
