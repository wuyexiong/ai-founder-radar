import type { Locale } from "@/i18n/config";
import type { TopicSlug } from "@/lib/seo-taxonomy";
import type { RawSignalRecord } from "@/lib/signals-repo";
import { resolveLocalizedSignal } from "@/lib/signals-repo";
import { buildSignalSeoSlug } from "@/lib/utils";
import type { SignalItem } from "@/types/signal";
import {
  buildFallbackWeeklyEditorial,
  resolveWeeklyEditorialForLocale,
} from "./editorial-and-faq";
import { parseSignalRevenueMetrics } from "./iso-week-and-parser";
import {
  buildDedupEntityKey,
  computeMedian,
  isRevenueSignalRecord,
} from "./ranking-and-aggregation";
import {
  type HydratedWeeklyRevenueEntry,
  type HydratedWeeklyRevenueReport,
  INDIE_MRR_CEILING_USD,
  type StoredWeeklyRevenueReport,
  type ValuationBenchmarkSummary,
  type ValuationDealSample,
  type ValuationNicheBenchmarkRow,
} from "./types";

function computeMedianFloat(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return Number(sorted[mid]!.toFixed(2));
  }
  return Number(((sorted[mid - 1]! + sorted[mid]!) / 2).toFixed(2));
}

const EXPLICIT_MARGIN_PCT_PATTERNS: readonly RegExp[] = [
  /(\d{1,2}(?:\.\d+)?)\s*%\s*(?:net\s*(?:profit\s*)?margins?|gross\s*margins?|profit\s*margins?|margins?)/i,
  /(?:净利润率|净利率|利润率|毛利率|利益率|粗利率)\s*(?:高达|达|约|为)?\s*[:：]?\s*(\d{1,2}(?:\.\d+)?)\s*%/i,
];

function extractExplicitNetMarginPct(raw: RawSignalRecord): number | null {
  const combined = [
    raw.translations?.en?.businessSignal ?? "",
    raw.titleOrig ?? "",
    raw.businessSignal ?? "",
    raw.metricsBadge ?? "",
  ].join(" | ");
  for (const re of EXPLICIT_MARGIN_PCT_PATTERNS) {
    const m = combined.match(re);
    if (!m?.[1]) continue;
    const pct = Math.round(Number.parseFloat(m[1]));
    if (Number.isFinite(pct) && pct >= 5 && pct <= 98) {
      return pct;
    }
  }
  return null;
}

/**
 * Computes zero-hallucination Micro-SaaS M&A Valuation Multiples (Ask/ARR & Ask/Profit)
 * and Net Profit Margin benchmarks across Acquire.com, TrustMRR, and verified revenue records.
 */
export function computeValuationBenchmarkSummary(params: {
  records: readonly RawSignalRecord[];
  locale: Locale;
  maxDeals?: number;
}): ValuationBenchmarkSummary {
  const { records, locale, maxDeals = 8 } = params;
  const seenKeys = new Set<string>();
  const arrMultiples: number[] = [];
  const profitMultiples: number[] = [];
  const allMargins: number[] = [];
  const deals: ValuationDealSample[] = [];

  const nicheAgg = new Map<
    TopicSlug,
    {
      count: number;
      monthlyUsds: number[];
      margins: number[];
      arrMultiples: number[];
    }
  >();

  const ordered = [...records]
    .filter(isRevenueSignalRecord)
    .sort((a, b) => b.score - a.score || b.dateKey.localeCompare(a.dateKey));

  for (const raw of ordered) {
    const dedupKey = buildDedupEntityKey(raw);
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    const parsed = parseSignalRevenueMetrics({
      sourcePlatform: raw.sourcePlatform,
      metricsBadge: raw.metricsBadge,
      enMetricsBadge: raw.translations?.en?.metricsBadge,
      titleOrig: raw.titleOrig,
      businessSignal: raw.businessSignal,
      enBusinessSignal: raw.translations?.en?.businessSignal,
    });

    const annualRev =
      parsed.annualUsd ??
      (parsed.normalizedMonthlyUsd !== null && parsed.normalizedMonthlyUsd > 0
        ? parsed.normalizedMonthlyUsd * 12
        : null);
    const monthlyRev = parsed.normalizedMonthlyUsd;

    let annualProfit: number | null = null;
    if (parsed.profitUsd !== null && annualRev !== null && annualRev > 0) {
      // Acquire listings report annual profit; MRR posts sometimes report monthly profit
      if (
        raw.sourcePlatform !== "acquire" &&
        parsed.monthlyUsd !== null &&
        parsed.annualUsd === null &&
        parsed.profitUsd <= parsed.monthlyUsd
      ) {
        annualProfit = parsed.profitUsd * 12;
      } else if (parsed.profitUsd <= annualRev * 1.02) {
        annualProfit = parsed.profitUsd;
      }
    }

    const derivedMargin =
      annualProfit !== null && annualRev !== null && annualRev > 0
        ? Math.round((annualProfit / annualRev) * 100)
        : null;
    const netMarginPct =
      derivedMargin !== null && derivedMargin >= 5 && derivedMargin <= 98
        ? derivedMargin
        : extractExplicitNetMarginPct(raw);

    if (netMarginPct !== null) {
      allMargins.push(netMarginPct);
    }

    const askUsd = parsed.askingPriceUsd ?? parsed.valuationUsd;
    let arrMultiple: number | null = null;
    let profitMultiple: number | null = null;

    if (askUsd !== null && askUsd >= 5_000 && annualRev !== null && annualRev >= 3_000) {
      const rawMult = Number((askUsd / annualRev).toFixed(2));
      if (rawMult >= 0.3 && rawMult <= 25) {
        arrMultiple = rawMult;
        arrMultiples.push(rawMult);
      }
      if (annualProfit !== null && annualProfit >= 2_000) {
        const rawPMult = Number((askUsd / annualProfit).toFixed(2));
        if (rawPMult >= 0.5 && rawPMult <= 30) {
          profitMultiple = rawPMult;
          profitMultiples.push(rawPMult);
        }
      }

      if (arrMultiple !== null) {
        const localized = resolveLocalizedSignal(raw, locale);
        const slug =
          localized.slug ||
          buildSignalSeoSlug({
            id: localized.id,
            titleOrig: localized.titleOrig,
            title: localized.title,
            metricsBadge: localized.metricsBadge,
          });
        deals.push({
          signalId: localized.id,
          slug,
          title: localized.title,
          sourcePlatform: raw.sourcePlatform,
          annualRevenueUsd: annualRev,
          annualProfitUsd: annualProfit,
          netMarginPct,
          askingPriceUsd: askUsd,
          arrMultiple,
          profitMultiple,
          score: raw.score,
          ...(localized.hasDossier ? { hasDossier: true } : {}),
        });
      }
    }

    if (monthlyRev !== null || netMarginPct !== null || arrMultiple !== null) {
      for (const topic of raw.topics) {
        const cur = nicheAgg.get(topic) ?? {
          count: 0,
          monthlyUsds: [],
          margins: [],
          arrMultiples: [],
        };
        cur.count += 1;
        if (monthlyRev !== null && monthlyRev > 0 && monthlyRev < INDIE_MRR_CEILING_USD) {
          cur.monthlyUsds.push(monthlyRev);
        }
        if (netMarginPct !== null) cur.margins.push(netMarginPct);
        if (arrMultiple !== null) cur.arrMultiples.push(arrMultiple);
        nicheAgg.set(topic, cur);
      }
    }
  }

  deals.sort(
    (a, b) =>
      b.score - a.score ||
      b.annualRevenueUsd - a.annualRevenueUsd ||
      a.signalId.localeCompare(b.signalId)
  );

  const nicheRows: ValuationNicheBenchmarkRow[] = Array.from(nicheAgg.entries())
    .filter(([, st]) => st.count >= 1 && (st.monthlyUsds.length > 0 || st.arrMultiples.length > 0 || st.margins.length > 0))
    .map(([slug, st]) => ({
      slug,
      verifiedCount: st.count,
      medianMonthlyUsd: computeMedian(st.monthlyUsds),
      medianNetMarginPct: computeMedian(st.margins),
      medianArrMultiple: computeMedianFloat(st.arrMultiples),
    }))
    .sort(
      (a, b) =>
        (b.medianArrMultiple !== null ? 1 : 0) -
          (a.medianArrMultiple !== null ? 1 : 0) ||
        b.verifiedCount - a.verifiedCount
    )
    .slice(0, 8);

  return {
    sampleDealsCount: arrMultiples.length,
    marginSampleCount: allMargins.length,
    medianArrMultiple: computeMedianFloat(arrMultiples),
    medianProfitMultiple: computeMedianFloat(profitMultiples),
    medianNetMarginPct: computeMedian(allMargins),
    deals: deals.slice(0, maxDeals),
    nicheRows,
  };
}

export function hydrateWeeklyRevenueReport(params: {
  report: StoredWeeklyRevenueReport;
  locale: Locale;
  signalsById: Readonly<Record<string, RawSignalRecord>>;
}): HydratedWeeklyRevenueReport {
  const { report, locale, signalsById } = params;
  const fallbackAll = buildFallbackWeeklyEditorial({
    data: report.data,
    signalsById,
  });
  const editorial = resolveWeeklyEditorialForLocale({
    locale,
    stored: report.editorialTranslations,
    fallback: fallbackAll,
  });

  const hydratedEntries: HydratedWeeklyRevenueEntry[] = [];
  for (const entry of report.data.entries) {
    const raw = signalsById[entry.signalId];
    if (!raw) continue;
    hydratedEntries.push({
      ...entry,
      signal: resolveLocalizedSignal(raw, locale),
    });
  }

  const indieEntries = hydratedEntries.filter((e) => e.revenueTier === "indie");
  const scaleEntries = hydratedEntries.filter((e) => e.revenueTier === "scale");

  const appStoreEntries: SignalItem[] = [];
  for (const id of report.data.appStoreTopIds) {
    const raw = signalsById[id];
    if (!raw) continue;
    appStoreEntries.push(resolveLocalizedSignal(raw, locale));
  }

  const topicBreakdown = report.data.topicBreakdown.map((t) => {
    const raw = signalsById[t.topSignalId];
    return {
      ...t,
      ...(raw ? { topSignal: resolveLocalizedSignal(raw, locale) } : {}),
    };
  });

  const allRecords = Object.values(signalsById);
  const inWeekRecords =
    report.startDate && report.endDate
      ? allRecords.filter(
          (rec) =>
            rec.dateKey >= report.startDate && rec.dateKey <= report.endDate
        )
      : allRecords;
  const valuationBenchmark = computeValuationBenchmarkSummary({
    records: inWeekRecords.length > 0 ? inWeekRecords : allRecords,
    locale,
    maxDeals: 8,
  });

  return {
    weekKey: report.weekKey,
    startDate: report.startDate,
    endDate: report.endDate,
    activeDays: report.activeDays,
    summary: report.data.summary,
    indieEntries,
    scaleEntries,
    allEntries: hydratedEntries,
    appStoreEntries,
    topicBreakdown,
    platformBreakdown: report.data.platformBreakdown,
    valuationBenchmark,
    editorial,
    editorialSource: report.editorialSource,
    generatedAt: report.generatedAt,
    updatedAt: report.updatedAt,
  };
}
