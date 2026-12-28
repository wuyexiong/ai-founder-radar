import type { SourcePlatform } from "@/types/signal";
import {
  INDIE_MRR_CEILING_USD,
  ISO_WEEK_KEY_RE,
  type IsoWeekInfo,
  MIN_WEEKLY_REPORT_ACTIVE_DAYS,
  type ParsedRevenueMetrics,
  type RevenueBandTier,
  type RevenueVerificationTier,
} from "./types";

function formatUtcDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Computes strict ISO-8601 week metadata (Monday..Sunday) for a YYYY-MM-DD date key.
 */
export function getIsoWeekInfo(dateKey: string): IsoWeekInfo | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  const parsed = new Date(`${dateKey}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || formatUtcDate(parsed) !== dateKey) {
    return null;
  }

  // ISO day of week: Monday = 1 .. Sunday = 7
  const isoDow = parsed.getUTCDay() === 0 ? 7 : parsed.getUTCDay();
  const monday = new Date(parsed.getTime() - (isoDow - 1) * 86_400_000);
  const sunday = new Date(monday.getTime() + 6 * 86_400_000);

  // Thursday of the same ISO week determines the ISO week-numbering year
  const thursday = new Date(monday.getTime() + 3 * 86_400_000);
  const isoYear = thursday.getUTCFullYear();
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const jan4Dow = jan4.getUTCDay() === 0 ? 7 : jan4.getUTCDay();
  const week1Monday = new Date(jan4.getTime() - (jan4Dow - 1) * 86_400_000);
  const isoWeek =
    Math.floor((monday.getTime() - week1Monday.getTime()) / (7 * 86_400_000)) +
    1;

  return {
    weekKey: `${isoYear}-W${String(isoWeek).padStart(2, "0")}`,
    isoYear,
    isoWeek,
    startDate: formatUtcDate(monday),
    endDate: formatUtcDate(sunday),
  };
}

/**
 * Validates that a `YYYY-Www` string is a real ISO-8601 calendar week (rejects non-existent W53 years).
 */
export function isValidIsoWeekKey(
  weekKey: string | undefined | null
): weekKey is string {
  if (!weekKey || !ISO_WEEK_KEY_RE.test(weekKey)) return false;
  const [yearStr, weekPart] = weekKey.split("-W");
  const isoYear = Number.parseInt(yearStr ?? "", 10);
  const isoWeek = Number.parseInt(weekPart ?? "", 10);
  if (!Number.isFinite(isoYear) || !Number.isFinite(isoWeek)) return false;

  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const jan4Dow = jan4.getUTCDay() === 0 ? 7 : jan4.getUTCDay();
  const week1Monday = new Date(jan4.getTime() - (jan4Dow - 1) * 86_400_000);
  const targetMonday = new Date(
    week1Monday.getTime() + (isoWeek - 1) * 7 * 86_400_000
  );
  const roundTrip = getIsoWeekInfo(formatUtcDate(targetMonday));
  return roundTrip?.weekKey === weekKey;
}

export function isCompletedIsoWeek(params: {
  endDate: string;
  activeDays: number;
  latestAvailableDate: string;
  minActiveDays?: number;
}): boolean {
  const minDays = params.minActiveDays ?? MIN_WEEKLY_REPORT_ACTIVE_DAYS;
  return (
    params.activeDays >= minDays &&
    params.latestAvailableDate > params.endDate
  );
}

function parseMagnitudeNumber(rawNum: string, rawUnit?: string): number | null {
  const cleaned = rawNum.replace(/,/g, "").trim();
  const base = Number.parseFloat(cleaned);
  if (!Number.isFinite(base) || base <= 0) return null;
  const unit = (rawUnit ?? "").trim().toLowerCase();
  let multiplier = 1;
  if (unit === "k" || unit === "thousand") {
    multiplier = 1_000;
  } else if (unit === "m" || unit === "million" || unit === "mn") {
    multiplier = 1_000_000;
  } else if (unit === "b" || unit === "billion") {
    multiplier = 1_000_000_000;
  } else if (unit === "万") {
    multiplier = 10_000;
  }
  const value = Math.round(base * multiplier);
  // Sanity cap: reject absurdly malformed values (> $500M/yr)
  if (!Number.isFinite(value) || value <= 0 || value > 500_000_000) return null;
  return value;
}

function extractFirstAmount(
  text: string,
  patterns: readonly RegExp[]
): number | null {
  for (const re of patterns) {
    const match = text.match(re);
    if (!match) continue;
    const val = parseMagnitudeNumber(match[1] ?? "", match[2]);
    if (val !== null) return val;
  }
  return null;
}

const AMT = "(\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)\\s*(k|m|b|million|thousand|万)?\\+?";

const MONTHLY_PATTERNS: readonly RegExp[] = [
  // Explicit MRR first ("$18.9k MRR", "$351 MRR", "$87.7k MRR") so "$87.7k MRR ($97/mo)" or "MRR $18.9k ($29/mo)" never picks unit pricing over MRR
  new RegExp(`\\$\\s*${AMT}\\s*(?:mrr|monthly\\s+rev(?:enue)?)\\b`, "i"),
  // "MRR $18.9k", "MRR: $1,200", "月入 $5k", "月收 $4.3k", "月营收 $12k"
  new RegExp(`(?:\\bmrr\\b|monthly\\s+rev(?:enue)?|月入|月收|月营收|月流水)\\s*[:：]?\\s*\\$\\s*${AMT}`, "i"),
  // "$144k/mo", "$363/month", "$12k monthly" (rejects price ranges like "$19~$79/mo", unit pricing like "固定月租 $29/mo", and "$4.2k/mo net profit")
  new RegExp(`(?<![~–\\-/×])(?<!(?:plan|pricing|price|tier|starts?\\s+at|订阅定价|固定月租|起步档)\\s*[:：]?\\s*)\\$\\s*${AMT}\\s*(?:\\/mo(?:nth)?|per\\s+month|monthly)\\b(?!\\s*(?:net\\b|profit\\b|ebitda\\b|plan\\b|tier\\b|pricing\\b|seat\\b|user\\b))`, "i"),
  // "revenue: $20,670 in the last 30 days", "$4,994 in 30 days"
  new RegExp(`\\$\\s*${AMT}\\s*(?:in\\s+(?:the\\s+)?(?:last|past)\\s+)?30\\s*days?\\b`, "i"),
  new RegExp(`(?:last|past)\\s+30\\s*days?[^$\\n]{0,20}\\$\\s*${AMT}`, "i"),
  // "$2,100 revenue ... month one"
  new RegExp(`\\$\\s*${AMT}\\s*(?:rev(?:enue)?\\s+)?(?:in\\s+)?(?:month\\s+one|first\\s+month)\\b`, "i"),
];

const CUSTOM_PERIOD_MONTHLY_RE = new RegExp(
  `\\$\\s*${AMT}\\s*(?:in\\s+(?:the\\s+)?(?:last|past|first)?\\s*)?(\\d{1,2})\\s*(days?|months?)\\b`,
  "i"
);

const ANNUAL_PATTERNS: readonly RegExp[] = [
  // "ARR $7.1M", "TTM $729k", "ARR: $422k"
  new RegExp(`\\b(?:arr|ttm(?:\\s+rev(?:enue)?)?|annual(?:ized)?\\s+rev(?:enue)?)\\b\\s*[:：]?\\s*\\$\\s*${AMT}`, "i"),
  // "$729K TTM Rev", "$1.7M ARR", "$10 million in TTM Revenue", "$20M in yearly revenue"
  new RegExp(`\\$\\s*${AMT}\\s*(?:in\\s+)?(?:arr|ttm(?:\\s+rev(?:enue)?)?|yearly\\s+rev(?:enue)?|annual(?:ized)?\\s+rev(?:enue)?|\\/?yr\\b|per\\s+year)`, "i"),
  // "18M+ yearly revenue" (without $)
  new RegExp(`\\b${AMT}\\s*(?:in\\s+)?(?:yearly|annual)\\s+rev(?:enue)?\\b`, "i"),
];

const PROFIT_PATTERNS: readonly RegExp[] = [
  new RegExp(`\\$\\s*${AMT}\\s*(?:(?:\\/mo(?:nth)?|per\\s+month|monthly)\\s+)?(?:net\\s+profit|annual\\s+profit|profit|ebitda|net\\b|净利|净利润)`, "i"),
  new RegExp(`(?:monthly\\s+)?(?:net\\s+profit|annual\\s+profit|profit|ebitda|月净利|月淨利|净利|净利润)\\s*[:：]?\\s*\\$?\\s*${AMT}`, "i"),
];

const ASKING_PATTERNS: readonly RegExp[] = [
  new RegExp(`(?:asking(?:\\s+price)?|\\bask\\b|listed\\s+(?:at|for)|售价|标价|要价|挂牌价)(?:\\s*为)?\\s*[:：]?\\s*\\$\\s*${AMT}`, "i"),
  new RegExp(`\\$\\s*${AMT}\\s*(?:asking(?:\\s+price)?|\\bask\\b|售价|标价|要价|挂牌价)`, "i"),
  /(?:asking(?:\s+price)?|挂牌售价|挂牌要价|挂牌价|售价|标价|要价)[^0-9$\n]{0,8}(\d+(?:\.\d+)?)\s*(万)\s*美元/i,
];

const VALUATION_PATTERNS: readonly RegExp[] = [
  new RegExp(`(?:valuation|val\\b|估值)\\s*[:：]?\\s*\\$\\s*${AMT}`, "i"),
  new RegExp(`\\$\\s*${AMT}\\s*(?:valuation|val\\b|估值)`, "i"),
];

const GENERIC_REVENUE_PATTERN = new RegExp(
  `\\$\\s*${AMT}\\s*(?:rev(?:enue)?|sales|营收|流水)\\b`,
  "i"
);

const NEGATIVE_REVENUE_GUARD_RE =
  /(?:asking|valuation|val\b|售价|标价|估值|total\b|cumulative|lifetime|plan|pricing|per\s+seat|ltd\b)/i;

export function resolveVerificationTier(
  platform: SourcePlatform
): RevenueVerificationTier {
  if (platform === "trustmrr") return "stripe_verified";
  if (
    platform === "acquire" ||
    platform === "microns" ||
    platform === "empireflippers"
  ) {
    return "marketplace_verified";
  }
  if (platform === "appstore") return "appstore_grossing";
  return "founder_disclosed";
}

/**
 * Extracts structured USD monthly/annual revenue, profit, asking price, and valuation
 * from a signal's badge, original title, and business signal text without confusing
 * Asking Price / Valuation / unit pricing for MRR.
 */
export function parseSignalRevenueMetrics(input: {
  sourcePlatform: SourcePlatform;
  metricsBadge?: string | null;
  enMetricsBadge?: string | null;
  titleOrig?: string | null;
  businessSignal?: string | null;
  enBusinessSignal?: string | null;
}): ParsedRevenueMetrics {
  const verificationTier = resolveVerificationTier(input.sourcePlatform);
  if (input.sourcePlatform === "appstore") {
    return {
      verificationTier,
      revenueTier: "appstore_grossing",
      monthlyUsd: null,
      annualUsd: null,
      normalizedMonthlyUsd: null,
      profitUsd: null,
      askingPriceUsd: null,
      valuationUsd: null,
    };
  }

  const primarySources = [
    input.enMetricsBadge ?? "",
    input.metricsBadge ?? "",
    input.titleOrig ?? "",
  ].filter(Boolean);
  const secondarySources = [
    input.enBusinessSignal ?? "",
    input.businessSignal ?? "",
  ].filter(Boolean);
  const allCombined = [...primarySources, ...secondarySources].join(" | ");
  const primaryCombined = primarySources.join(" | ");

  // Collectors for Shopify App Store, Apify Store, and GitHub expose unit subscription/event pricing
  // or stars rather than verified aggregate MRR/ARR; never misparse `$19~$79/mo` or `$29/mo` plans as MRR
  // unless an explicit MRR/ARR/TTM revenue disclosure is present.
  if (
    (input.sourcePlatform === "shopifyapps" ||
      input.sourcePlatform === "apify" ||
      input.sourcePlatform === "github") &&
    !/\b(?:mrr|arr|ttm\s+rev(?:enue)?|monthly\s+rev(?:enue)?|annual\s+rev(?:enue)?)\b|(?:月入|月收|月营收|年收|年营收)\s*[:：]?\s*\$/i.test(
      allCombined
    )
  ) {
    return {
      verificationTier,
      revenueTier: "unquantified",
      monthlyUsd: null,
      annualUsd: null,
      normalizedMonthlyUsd: null,
      profitUsd: null,
      askingPriceUsd: null,
      valuationUsd: null,
    };
  }

  let monthlyUsd =
    extractFirstAmount(primaryCombined, MONTHLY_PATTERNS) ??
    extractFirstAmount(allCombined, MONTHLY_PATTERNS);
  let annualUsd =
    extractFirstAmount(primaryCombined, ANNUAL_PATTERNS) ??
    extractFirstAmount(allCombined, ANNUAL_PATTERNS);

  // Check explicit period phrasing like "$363 in 37 days" or "$18.5k revenue in 9 months"
  if (monthlyUsd === null && annualUsd === null) {
    const periodMatch = allCombined.match(CUSTOM_PERIOD_MONTHLY_RE);
    if (periodMatch) {
      const val = parseMagnitudeNumber(periodMatch[1] ?? "", periodMatch[2]);
      const count = Number.parseInt(periodMatch[3] ?? "", 10);
      const unit = (periodMatch[4] ?? "").toLowerCase();
      if (val !== null && Number.isFinite(count) && count > 0) {
        if (unit.startsWith("day") && count >= 7 && count <= 90) {
          monthlyUsd = Math.round((val * 30) / count);
        } else if (unit.startsWith("month") && count >= 1 && count <= 24) {
          monthlyUsd = Math.round(val / count);
        }
      }
    }
  }

  const profitUsd = extractFirstAmount(allCombined, PROFIT_PATTERNS);
  const askingPriceUsd = extractFirstAmount(allCombined, ASKING_PATTERNS);
  const valuationUsd = extractFirstAmount(allCombined, VALUATION_PATTERNS);

  if (
    monthlyUsd === null &&
    annualUsd === null &&
    input.sourcePlatform === "empireflippers" &&
    profitUsd !== null
  ) {
    monthlyUsd = profitUsd;
  }

  // Fallback for explicit "$250k Revenue" / "$109 in revenue" when not asking/valuation/total
  if (monthlyUsd === null && annualUsd === null) {
    for (const candidate of primarySources) {
      if (NEGATIVE_REVENUE_GUARD_RE.test(candidate)) continue;
      const m = candidate.match(GENERIC_REVENUE_PATTERN);
      if (!m) continue;
      const val = parseMagnitudeNumber(m[1] ?? "", m[2]);
      if (val === null) continue;
      if (
        (input.sourcePlatform === "acquire" ||
          input.sourcePlatform === "microns") &&
        val >= 20_000
      ) {
        annualUsd = val;
      } else {
        monthlyUsd = val;
      }
      break;
    }
  }

  // TrustMRR titles always follow "<Product> revenue: $X in the last 30 days"; handle bare badge fallback
  if (
    monthlyUsd === null &&
    annualUsd === null &&
    input.sourcePlatform === "trustmrr"
  ) {
    const m = (input.titleOrig ?? "").match(
      new RegExp(`revenue:\\s*\\$\\s*${AMT}`, "i")
    );
    if (m) {
      const val = parseMagnitudeNumber(m[1] ?? "", m[2]);
      if (val !== null) monthlyUsd = val;
    }
  }

  const normalizedMonthlyUsd =
    monthlyUsd !== null
      ? monthlyUsd
      : annualUsd !== null
        ? Math.max(1, Math.round(annualUsd / 12))
        : null;

  let revenueTier: RevenueBandTier = "unquantified";
  if (normalizedMonthlyUsd !== null && normalizedMonthlyUsd > 0) {
    revenueTier =
      normalizedMonthlyUsd < INDIE_MRR_CEILING_USD ? "indie" : "scale";
  } else if (askingPriceUsd !== null || valuationUsd !== null) {
    revenueTier = "listing_only";
  }

  return {
    verificationTier,
    revenueTier,
    monthlyUsd,
    annualUsd,
    normalizedMonthlyUsd,
    profitUsd,
    askingPriceUsd,
    valuationUsd,
  };
}

export function formatCompactUsd(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return "—";
  }
  if (amount >= 1_000_000) {
    const val = amount / 1_000_000;
    return `$${val >= 10 ? val.toFixed(1).replace(/\.0$/, "") : val.toFixed(2).replace(/0$/, "").replace(/\.$/, "")}M`;
  }
  if (amount >= 10_000) {
    const val = amount / 1_000;
    return `$${val >= 100 ? Math.round(val) : val.toFixed(1).replace(/\.0$/, "")}K`;
  }
  if (amount >= 1_000) {
    const val = amount / 1_000;
    return `$${val.toFixed(1).replace(/\.0$/, "")}K`;
  }
  return `$${Math.round(amount).toLocaleString("en-US")}`;
}
