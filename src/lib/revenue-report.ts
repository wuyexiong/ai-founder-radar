import {
  type D1Executor,
  hasD1Configured,
  resolveD1Executor,
} from "@/db/d1";
import type { Locale } from "@/i18n/config";
import { getSourceCopy, getTopicCopy, type TopicSlug } from "@/lib/seo-taxonomy";
import { extractSignalEntityName } from "@/lib/signal-intel";
import type { RawSignalRecord, RepoQueryContext } from "@/lib/signals-repo";
import {
  fetchNarrowRawSignalsByIds,
  resolveLocalizedSignal,
} from "@/lib/signals-repo";
import { buildSignalDetailUrl, buildSignalSeoSlug } from "@/lib/utils";
import { toTraditionalTwLight } from "@/lib/zh-tw-light";
import type { SignalItem, SourcePlatform } from "@/types/signal";

export const ISO_WEEK_KEY_RE = /^20[23]\d-W(?:0[1-9]|[1-4]\d|5[0-3])$/;
export const MIN_WEEKLY_REPORT_ACTIVE_DAYS = 4;
export const INDIE_MRR_CEILING_USD = 50_000;
export const MAX_WEEKLY_REPORT_ENTRIES = 80;
export const MAX_WEEKLY_APPSTORE_ENTRIES = 10;

export type RevenueVerificationTier =
  | "stripe_verified"
  | "marketplace_verified"
  | "founder_disclosed"
  | "appstore_grossing";

export type RevenueBandTier =
  | "indie"
  | "scale"
  | "listing_only"
  | "appstore_grossing"
  | "unquantified";

export interface IsoWeekInfo {
  weekKey: string;
  isoYear: number;
  isoWeek: number;
  startDate: string; // Monday YYYY-MM-DD
  endDate: string; // Sunday YYYY-MM-DD
}

export interface ParsedRevenueMetrics {
  verificationTier: RevenueVerificationTier;
  revenueTier: RevenueBandTier;
  monthlyUsd: number | null;
  annualUsd: number | null;
  normalizedMonthlyUsd: number | null;
  profitUsd: number | null;
  askingPriceUsd: number | null;
  valuationUsd: number | null;
}

export interface WeeklyRevenueRankedEntry {
  signalId: string;
  dateKey: string;
  sourcePlatform: SourcePlatform;
  verificationTier: RevenueVerificationTier;
  revenueTier: "indie" | "scale";
  monthlyUsd: number | null;
  annualUsd: number | null;
  normalizedMonthlyUsd: number;
  profitUsd: number | null;
  askingPriceUsd: number | null;
  valuationUsd: number | null;
  score: number;
  topics: TopicSlug[];
}

export interface WeeklyRevenueTopicStat {
  slug: TopicSlug;
  count: number;
  indieCount: number;
  scaleCount: number;
  medianIndieMrrUsd: number | null;
  avgScore: number;
  topSignalId: string;
}

export interface WeeklyRevenuePlatformStat {
  platform: SourcePlatform;
  count: number;
  disclosedUsdCount: number;
  avgScore: number;
}

export interface WeeklyRevenueSummaryStats {
  totalRevenueSignals: number;
  disclosedUsdCount: number;
  indieCount: number;
  scaleCount: number;
  listingOnlyCount: number;
  appstoreCount: number;
  stripeVerifiedCount: number;
  marketplaceVerifiedCount: number;
  founderDisclosedCount: number;
  indieMedianMrrUsd: number | null;
  indieAvgMrrUsd: number | null;
  topIndieMrrUsd: number | null;
  topOverallMonthlyUsd: number | null;
  topTopicSlug: TopicSlug | null;
  wowDisclosedDeltaPct: number | null;
  wowTotalDeltaPct: number | null;
}

export interface WeeklyRevenueReportData {
  weekKey: string;
  startDate: string;
  endDate: string;
  activeDays: number;
  summary: WeeklyRevenueSummaryStats;
  entries: WeeklyRevenueRankedEntry[];
  appStoreTopIds: string[];
  topicBreakdown: WeeklyRevenueTopicStat[];
  platformBreakdown: WeeklyRevenuePlatformStat[];
}

export interface WeeklyRevenueFaqItem {
  question: string;
  answer: string;
}

export interface WeeklyRevenueEditorialBlock {
  headlineSummary: string;
  takeaways: string[];
  faqs: WeeklyRevenueFaqItem[];
}

export type WeeklyRevenueEditorialTranslations = Partial<
  Record<Locale, WeeklyRevenueEditorialBlock>
>;

export interface StoredWeeklyRevenueReport {
  weekKey: string;
  startDate: string;
  endDate: string;
  activeDays: number;
  data: WeeklyRevenueReportData;
  editorialTranslations: WeeklyRevenueEditorialTranslations;
  editorialSource: "llm" | "fallback";
  generatedAt: string;
  updatedAt: string;
}

export interface HydratedWeeklyRevenueEntry extends WeeklyRevenueRankedEntry {
  signal: SignalItem;
}

export interface ValuationDealSample {
  signalId: string;
  slug: string;
  title: string;
  sourcePlatform: SourcePlatform;
  annualRevenueUsd: number;
  annualProfitUsd: number | null;
  netMarginPct: number | null;
  askingPriceUsd: number;
  arrMultiple: number;
  profitMultiple: number | null;
  score: number;
  hasDossier?: boolean;
}

export interface ValuationNicheBenchmarkRow {
  slug: TopicSlug;
  verifiedCount: number;
  medianMonthlyUsd: number | null;
  medianNetMarginPct: number | null;
  medianArrMultiple: number | null;
}

export interface ValuationBenchmarkSummary {
  sampleDealsCount: number;
  marginSampleCount: number;
  medianArrMultiple: number | null;
  medianProfitMultiple: number | null;
  medianNetMarginPct: number | null;
  deals: ValuationDealSample[];
  nicheRows: ValuationNicheBenchmarkRow[];
}

export interface HydratedWeeklyRevenueReport {
  weekKey: string;
  startDate: string;
  endDate: string;
  activeDays: number;
  summary: WeeklyRevenueSummaryStats;
  indieEntries: HydratedWeeklyRevenueEntry[];
  scaleEntries: HydratedWeeklyRevenueEntry[];
  allEntries: HydratedWeeklyRevenueEntry[];
  appStoreEntries: SignalItem[];
  topicBreakdown: Array<
    WeeklyRevenueTopicStat & { topSignal?: SignalItem }
  >;
  platformBreakdown: WeeklyRevenuePlatformStat[];
  valuationBenchmark: ValuationBenchmarkSummary;
  editorial: WeeklyRevenueEditorialBlock;
  editorialSource: "llm" | "fallback";
  generatedAt: string;
  updatedAt: string;
}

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
  // "MRR $18.9k", "MRR: $1,200", "月入 $5k", "月营收 $12k"
  new RegExp(`(?:\\bmrr\\b|monthly\\s+rev(?:enue)?|月入|月营收|月流水)\\s*[:：]?\\s*\\$\\s*${AMT}`, "i"),
  // "$144k/mo", "$363/month", "$12k monthly"
  new RegExp(`\\$\\s*${AMT}\\s*(?:\\/mo(?:nth)?|per\\s+month|monthly)\\b`, "i"),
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
  new RegExp(`\\$\\s*${AMT}\\s*(?:net\\s+profit|annual\\s+profit|profit|ebitda|net\\b|净利|净利润)`, "i"),
  new RegExp(`(?:net\\s+profit|annual\\s+profit|profit|ebitda|净利|净利润)\\s*[:：]?\\s*\\$?\\s*${AMT}`, "i"),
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
  if (platform === "acquire" || platform === "microns")
    return "marketplace_verified";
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

function buildDedupEntityKey(rec: RawSignalRecord): string {
  // 1. TrustMRR titles are consistently "<ProductName> revenue: ..."
  if (rec.sourcePlatform === "trustmrr") {
    const beforeRev = rec.titleOrig.split(/\s+revenue:/i)[0]?.trim();
    if (beforeRev && beforeRev.length >= 2) {
      return `entity:${beforeRev.toLowerCase().replace(/[^a-z0-9]+/g, "")}`;
    }
  }

  // 2. Try normalized source URL (host + path) for direct same-listing dedup
  try {
    const u = new URL(rec.sourceUrl);
    const cleanHost = u.hostname.replace(/^www\./i, "").toLowerCase();
    const cleanPath = u.pathname.replace(/\/+$/, "").toLowerCase();
    if (cleanHost && cleanPath && cleanPath !== "/") {
      return `url:${cleanHost}${cleanPath}`;
    }
  } catch {
    // fall through
  }

  const entity = extractSignalEntityName(
    {
      title: rec.translations?.en?.title || rec.titleOrig || rec.titleZh,
      titleOrig: rec.titleOrig,
      sourceUrl: rec.sourceUrl,
      category: rec.category,
    },
    "en"
  );
  if (entity && entity.length >= 3) {
    return `name:${rec.sourcePlatform}:${entity.toLowerCase().replace(/[^a-z0-9]+/g, "")}`;
  }

  return `id:${rec.id}`;
}

const VERIFICATION_RANK: Record<RevenueVerificationTier, number> = {
  stripe_verified: 4,
  marketplace_verified: 3,
  founder_disclosed: 2,
  appstore_grossing: 1,
};

function computeMedian(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return Math.round(sorted[mid]!);
  }
  return Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

function computeDeltaPct(
  current: number,
  previous: number | null | undefined
): number | null {
  if (previous === null || previous === undefined || previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

export function isRevenueSignalRecord(rec: {
  category: string;
  metricType: string;
}): boolean {
  return rec.category === "revenue" || rec.metricType === "revenue";
}

/**
 * Aggregates one completed ISO week of revenue signals into deterministic leaderboard tiers,
 * topic/platform benchmarks, and KPI stats (pure, Worker/SSG-safe, zero heavy dependencies).
 */
export function buildWeeklyRevenueReportData(params: {
  weekInfo: IsoWeekInfo;
  records: readonly RawSignalRecord[];
  activeDays?: number;
  previousWeekSummary?: {
    totalRevenueSignals: number;
    disclosedUsdCount: number;
  } | null;
}): WeeklyRevenueReportData {
  const { weekInfo, records, previousWeekSummary } = params;

  const inWeekRevenue = records.filter(
    (r) =>
      r.dateKey >= weekInfo.startDate &&
      r.dateKey <= weekInfo.endDate &&
      isRevenueSignalRecord(r)
  );

  const distinctDates = new Set(inWeekRevenue.map((r) => r.dateKey));
  const activeDays = params.activeDays ?? distinctDates.size;

  // Parse and deduplicate by entity key within the week
  interface Candidate {
    rec: RawSignalRecord;
    parsed: ParsedRevenueMetrics;
  }
  const deduped = new Map<string, Candidate>();
  for (const rec of inWeekRevenue) {
    const parsed = parseSignalRevenueMetrics({
      sourcePlatform: rec.sourcePlatform,
      metricsBadge: rec.metricsBadge,
      enMetricsBadge: rec.translations?.en?.metricsBadge,
      titleOrig: rec.titleOrig,
      businessSignal: rec.businessSignal,
      enBusinessSignal: rec.translations?.en?.businessSignal,
    });
    const key = buildDedupEntityKey(rec);
    const existing = deduped.get(key);
    if (!existing) {
      deduped.set(key, { rec, parsed });
      continue;
    }

    const newVerif = VERIFICATION_RANK[parsed.verificationTier];
    const oldVerif = VERIFICATION_RANK[existing.parsed.verificationTier];
    const newMrr = parsed.normalizedMonthlyUsd ?? -1;
    const oldMrr = existing.parsed.normalizedMonthlyUsd ?? -1;

    const shouldReplace =
      newVerif > oldVerif ||
      (newVerif === oldVerif && newMrr > oldMrr) ||
      (newVerif === oldVerif &&
        newMrr === oldMrr &&
        rec.score > existing.rec.score);

    if (shouldReplace) {
      deduped.set(key, { rec, parsed });
    }
  }

  const allCandidates = Array.from(deduped.values());
  const indieCandidates: Candidate[] = [];
  const scaleCandidates: Candidate[] = [];
  const appStoreCandidates: Candidate[] = [];
  let listingOnlyCount = 0;

  let stripeVerifiedCount = 0;
  let marketplaceVerifiedCount = 0;
  let founderDisclosedCount = 0;

  for (const c of allCandidates) {
    if (c.parsed.revenueTier === "appstore_grossing") {
      appStoreCandidates.push(c);
      continue;
    }
    if (c.parsed.revenueTier === "indie") {
      indieCandidates.push(c);
    } else if (c.parsed.revenueTier === "scale") {
      scaleCandidates.push(c);
    } else if (c.parsed.revenueTier === "listing_only") {
      listingOnlyCount += 1;
    }

    if (
      c.parsed.revenueTier === "indie" ||
      c.parsed.revenueTier === "scale"
    ) {
      if (c.parsed.verificationTier === "stripe_verified") {
        stripeVerifiedCount += 1;
      } else if (c.parsed.verificationTier === "marketplace_verified") {
        marketplaceVerifiedCount += 1;
      } else if (c.parsed.verificationTier === "founder_disclosed") {
        founderDisclosedCount += 1;
      }
    }
  }

  const sortByMonthlyDesc = (a: Candidate, b: Candidate) =>
    (b.parsed.normalizedMonthlyUsd ?? 0) -
      (a.parsed.normalizedMonthlyUsd ?? 0) ||
    b.rec.score - a.rec.score ||
    b.rec.dateKey.localeCompare(a.rec.dateKey);

  indieCandidates.sort(sortByMonthlyDesc);
  scaleCandidates.sort(sortByMonthlyDesc);
  appStoreCandidates.sort(
    (a, b) =>
      b.rec.score - a.rec.score ||
      b.rec.dateKey.localeCompare(a.rec.dateKey) ||
      a.rec.id.localeCompare(b.rec.id)
  );

  const toRankedEntry = (
    c: Candidate,
    revenueTier: "indie" | "scale"
  ): WeeklyRevenueRankedEntry => ({
    signalId: c.rec.id,
    dateKey: c.rec.dateKey,
    sourcePlatform: c.rec.sourcePlatform,
    verificationTier: c.parsed.verificationTier,
    revenueTier,
    monthlyUsd: c.parsed.monthlyUsd,
    annualUsd: c.parsed.annualUsd,
    normalizedMonthlyUsd: c.parsed.normalizedMonthlyUsd ?? 0,
    profitUsd: c.parsed.profitUsd,
    askingPriceUsd: c.parsed.askingPriceUsd,
    valuationUsd: c.parsed.valuationUsd,
    score: c.rec.score,
    topics: c.rec.topics,
  });

  // Allocate generous cap for Indie tier (core audience) + Scale tier
  const indieLimit = Math.min(indieCandidates.length, 55);
  const scaleLimit = Math.min(
    scaleCandidates.length,
    Math.max(15, MAX_WEEKLY_REPORT_ENTRIES - indieLimit)
  );
  const entries: WeeklyRevenueRankedEntry[] = [
    ...indieCandidates.slice(0, indieLimit).map((c) => toRankedEntry(c, "indie")),
    ...scaleCandidates.slice(0, scaleLimit).map((c) => toRankedEntry(c, "scale")),
  ];

  const appStoreTopIds = appStoreCandidates
    .slice(0, MAX_WEEKLY_APPSTORE_ENTRIES)
    .map((c) => c.rec.id);

  // Topic breakdown across disclosed USD entries
  const disclosedCandidates = [...indieCandidates, ...scaleCandidates];
  const topicMap = new Map<
    TopicSlug,
    {
      count: number;
      indieCount: number;
      scaleCount: number;
      indieMrrs: number[];
      scoreSum: number;
      topCandidate: Candidate;
    }
  >();

  for (const c of disclosedCandidates) {
    const mrr = c.parsed.normalizedMonthlyUsd ?? 0;
    for (const slug of c.rec.topics) {
      const cur = topicMap.get(slug);
      if (!cur) {
        topicMap.set(slug, {
          count: 1,
          indieCount: c.parsed.revenueTier === "indie" ? 1 : 0,
          scaleCount: c.parsed.revenueTier === "scale" ? 1 : 0,
          indieMrrs: c.parsed.revenueTier === "indie" ? [mrr] : [],
          scoreSum: c.rec.score,
          topCandidate: c,
        });
      } else {
        cur.count += 1;
        if (c.parsed.revenueTier === "indie") {
          cur.indieCount += 1;
          cur.indieMrrs.push(mrr);
        } else {
          cur.scaleCount += 1;
        }
        cur.scoreSum += c.rec.score;
        if (
          (c.parsed.revenueTier === "indie" &&
            cur.topCandidate.parsed.revenueTier !== "indie") ||
          (c.parsed.revenueTier === cur.topCandidate.parsed.revenueTier &&
            mrr > (cur.topCandidate.parsed.normalizedMonthlyUsd ?? 0))
        ) {
          cur.topCandidate = c;
        }
      }
    }
  }

  const topicBreakdown: WeeklyRevenueTopicStat[] = Array.from(
    topicMap.entries()
  )
    .map(([slug, st]) => ({
      slug,
      count: st.count,
      indieCount: st.indieCount,
      scaleCount: st.scaleCount,
      medianIndieMrrUsd: computeMedian(st.indieMrrs),
      avgScore: Number((st.scoreSum / st.count).toFixed(2)),
      topSignalId: st.topCandidate.rec.id,
    }))
    .sort((a, b) => b.count - a.count || b.indieCount - a.indieCount)
    .slice(0, 8);

  // Platform breakdown across all deduped revenue signals
  const platformMap = new Map<
    SourcePlatform,
    { count: number; disclosedUsdCount: number; scoreSum: number }
  >();
  for (const c of allCandidates) {
    const isDisclosed =
      c.parsed.revenueTier === "indie" || c.parsed.revenueTier === "scale";
    const cur = platformMap.get(c.rec.sourcePlatform);
    if (!cur) {
      platformMap.set(c.rec.sourcePlatform, {
        count: 1,
        disclosedUsdCount: isDisclosed ? 1 : 0,
        scoreSum: c.rec.score,
      });
    } else {
      cur.count += 1;
      if (isDisclosed) cur.disclosedUsdCount += 1;
      cur.scoreSum += c.rec.score;
    }
  }

  const platformBreakdown: WeeklyRevenuePlatformStat[] = Array.from(
    platformMap.entries()
  )
    .map(([platform, st]) => ({
      platform,
      count: st.count,
      disclosedUsdCount: st.disclosedUsdCount,
      avgScore: Number((st.scoreSum / st.count).toFixed(2)),
    }))
    .sort(
      (a, b) =>
        b.disclosedUsdCount - a.disclosedUsdCount || b.count - a.count
    );

  const indieMrrs = indieCandidates
    .map((c) => c.parsed.normalizedMonthlyUsd)
    .filter((v): v is number => v !== null && v > 0);
  const indieMedianMrrUsd = computeMedian(indieMrrs);
  const indieAvgMrrUsd =
    indieMrrs.length > 0
      ? Math.round(indieMrrs.reduce((a, b) => a + b, 0) / indieMrrs.length)
      : null;

  const topIndieMrrUsd = indieCandidates[0]?.parsed.normalizedMonthlyUsd ?? null;
  const topOverallMonthlyUsd =
    scaleCandidates[0]?.parsed.normalizedMonthlyUsd ?? topIndieMrrUsd;

  const summary: WeeklyRevenueSummaryStats = {
    totalRevenueSignals: allCandidates.length,
    disclosedUsdCount: disclosedCandidates.length,
    indieCount: indieCandidates.length,
    scaleCount: scaleCandidates.length,
    listingOnlyCount,
    appstoreCount: appStoreCandidates.length,
    stripeVerifiedCount,
    marketplaceVerifiedCount,
    founderDisclosedCount,
    indieMedianMrrUsd,
    indieAvgMrrUsd,
    topIndieMrrUsd,
    topOverallMonthlyUsd,
    topTopicSlug: topicBreakdown[0]?.slug ?? null,
    wowDisclosedDeltaPct: computeDeltaPct(
      disclosedCandidates.length,
      previousWeekSummary?.disclosedUsdCount
    ),
    wowTotalDeltaPct: computeDeltaPct(
      allCandidates.length,
      previousWeekSummary?.totalRevenueSignals
    ),
  };

  return {
    weekKey: weekInfo.weekKey,
    startDate: weekInfo.startDate,
    endDate: weekInfo.endDate,
    activeDays,
    summary,
    entries,
    appStoreTopIds,
    topicBreakdown,
    platformBreakdown,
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

/**
 * Deterministic 4-locale fallback editorial block (zero LLM calls, zero opencc-js dependency).
 * Strict locale purity: ZERO CJK characters leak into `en`.
 */
export function buildFallbackWeeklyEditorial(params: {
  data: WeeklyRevenueReportData;
  signalsById: Readonly<Record<string, RawSignalRecord>>;
}): Record<Locale, WeeklyRevenueEditorialBlock> {
  const { data, signalsById } = params;
  const s = data.summary;

  const topIndieEntry = data.entries.find((e) => e.revenueTier === "indie");
  const topScaleEntry = data.entries.find((e) => e.revenueTier === "scale");
  const topIndieRaw = topIndieEntry ? signalsById[topIndieEntry.signalId] : undefined;
  const topScaleRaw = topScaleEntry ? signalsById[topScaleEntry.signalId] : undefined;

  const topIndieEnName = topIndieRaw
    ? extractSignalEntityName(
        {
          title: topIndieRaw.translations?.en?.title || topIndieRaw.titleOrig,
          titleOrig: topIndieRaw.titleOrig,
          sourceUrl: topIndieRaw.sourceUrl,
          category: topIndieRaw.category,
        },
        "en"
      ) ||
      topIndieRaw.translations?.en?.title ||
      topIndieRaw.titleOrig
    : "top indie products";
  const topIndieZhName = topIndieRaw
    ? extractSignalEntityName(
        {
          title: topIndieRaw.titleZh,
          titleOrig: topIndieRaw.titleOrig,
          sourceUrl: topIndieRaw.sourceUrl,
          category: topIndieRaw.category,
        },
        "zh"
      ) || topIndieRaw.titleZh
    : "头部独立产品";
  const topScaleEnName = topScaleRaw
    ? extractSignalEntityName(
        {
          title: topScaleRaw.translations?.en?.title || topScaleRaw.titleOrig,
          titleOrig: topScaleRaw.titleOrig,
          sourceUrl: topScaleRaw.sourceUrl,
          category: topScaleRaw.category,
        },
        "en"
      ) ||
      topScaleRaw.translations?.en?.title ||
      topScaleRaw.titleOrig
    : "scale SaaS listings";

  const medianStr = formatCompactUsd(s.indieMedianMrrUsd);
  const topIndieStr = formatCompactUsd(s.topIndieMrrUsd);
  const topOverallStr = formatCompactUsd(s.topOverallMonthlyUsd);

  const topTopicEn = s.topTopicSlug
    ? getTopicCopy(s.topTopicSlug, "en").label
    : "Micro-SaaS";
  const topTopicZh = s.topTopicSlug
    ? getTopicCopy(s.topTopicSlug, "zh").label
    : "Micro-SaaS";
  const topTopicJa = s.topTopicSlug
    ? getTopicCopy(s.topTopicSlug, "ja").label
    : "Micro-SaaS";
  const topTopicCount = data.topicBreakdown[0]?.count ?? 0;

  const verifiedSharePct =
    s.disclosedUsdCount > 0
      ? Math.round(
          ((s.stripeVerifiedCount + s.marketplaceVerifiedCount) /
            s.disclosedUsdCount) *
            100
        )
      : 0;

  const enCjkGuardRe =
    /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
  const rawTopIndieBadge =
    topIndieRaw?.translations?.en?.metricsBadge ||
    topIndieRaw?.metricsBadge ||
    topIndieStr;
  const safeTopIndieEnBadge = enCjkGuardRe.test(rawTopIndieBadge)
    ? `${topIndieStr}/mo`
    : rawTopIndieBadge;

  const dayWordEn = data.activeDays === 1 ? "day" : "days";
  const moverWordEn = s.appstoreCount === 1 ? "mover" : "movers";
  const en: WeeklyRevenueEditorialBlock = {
    headlineSummary: `In ${data.weekKey} (${data.startDate} to ${data.endDate}), AI Founder Radar tracked ${s.disclosedUsdCount} AI and Micro-SaaS products with disclosed USD revenue across ${data.activeDays} ${dayWordEn}, alongside ${s.appstoreCount} App Store Top Grossing ${moverWordEn}. The Indie & Micro-SaaS cohort (<$50K/mo) recorded a median estimated monthly revenue of ${medianStr}, led by ${topTopicEn}.`,
    takeaways: [
      topIndieEntry
        ? `Indie benchmark (<$50K/mo): ${s.indieCount} bootstrapped products disclosed monthly revenue with a median of ${medianStr}/mo; ${topIndieEnName} led the indie tier at ${topIndieStr}/mo.`
        : `Tracked ${s.disclosedUsdCount} quantified USD revenue signals across TrustMRR, Acquire, IndieHackers, and Reddit in ${data.weekKey}.`,
      `Category concentration: ${topTopicEn} produced the highest volume of disclosed revenue cases (${topTopicCount} products), showing strong buyer willingness to pay for workflow-specific vertical tools.`,
      `Verification mix: ${verifiedSharePct}% of quantified entries came from Stripe-verified (TrustMRR: ${s.stripeVerifiedCount}) or marketplace P&L listings (Acquire: ${s.marketplaceVerifiedCount}), reducing self-reported hype.`,
    ],
    faqs: [
      {
        question: `What was the highest-earning indie AI or Micro-SaaS product in ${data.weekKey}?`,
        answer: topIndieEntry
          ? `Among indie products under $50K/mo tracked between ${data.startDate} and ${data.endDate}, ${topIndieEnName} led with an estimated ${topIndieStr}/mo (${safeTopIndieEnBadge}).`
          : `AI Founder Radar tracked ${s.disclosedUsdCount} products with disclosed USD revenue during ${data.weekKey}.`,
      },
      {
        question: `What is the median monthly revenue of indie AI products tracked in ${data.weekKey}?`,
        answer: `Across ${s.indieCount} indie and Micro-SaaS entries (<$50K/mo) tracked in ${data.weekKey}, the median normalized monthly revenue was ${medianStr}/mo (average ${formatCompactUsd(s.indieAvgMrrUsd)}/mo). Scale & M&A listings (>=$50K/mo, ${s.scaleCount} entries) reached up to ${topOverallStr}/mo (${topScaleEnName}).`,
      },
      {
        question: `Which AI startup niche generated the most verified revenue signals in ${data.weekKey}?`,
        answer: `${topTopicEn} ranked #1 with ${topTopicCount} disclosed-revenue products in ${data.weekKey}, followed by ${data.topicBreakdown.slice(1, 3).map((t) => `${getTopicCopy(t.slug, "en").label} (${t.count})`).join(" and ") || "adjacent B2B micro-tools"}.`,
      },
      {
        question: `How does AI Founder Radar verify and normalize weekly revenue data?`,
        answer: `Every signal is tagged by proof tier: Stripe-verified 30-day revenue from TrustMRR, P&L-verified ARR/TTM listings from Acquire.com, and founder-disclosed milestones from IndieHackers and Reddit. Annual ARR/TTM numbers are normalized by dividing by 12, Asking Prices and Valuations are excluded from MRR rankings, and App Store Top Grossing apps (${s.appstoreCount} this week) are reported separately.`,
      },
    ],
  };

  const zh: WeeklyRevenueEditorialBlock = {
    headlineSummary: `${data.weekKey}（${data.startDate} 至 ${data.endDate}）共监测到 ${s.disclosedUsdCount} 个披露真实美元营收的 AI 与独立开发项目（另收录 ${s.appstoreCount} 个 App Store 畅销榜应用）。其中独立开发梯队（月营收 <$50K）中位数达到 ${medianStr}/月，${topTopicZh} 赛道贡献了最多真实变现案例。`,
    takeaways: [
      topIndieEntry
        ? `独立开发标杆（<$50K/月）：本周 ${s.indieCount} 个微 SaaS / 独立产品披露了真实月营收，中位数为 ${medianStr}/月，其中 ${topIndieZhName} 以约 ${topIndieStr}/月 领跑。`
        : `本周跨 TrustMRR、Acquire、IndieHackers 与 Reddit 共汇总 ${s.disclosedUsdCount} 个量化美元营收信号。`,
      `高变现赛道聚集：${topTopicZh} 以 ${topTopicCount} 个真实营收项目位居第一，说明垂直工作流刚需工具仍具备最强付费转化率。`,
      `数据核验度：本周量化榜单中 ${verifiedSharePct}% 来自 Stripe 实连流水（TrustMRR ${s.stripeVerifiedCount} 个）或并购财报核验（Acquire ${s.marketplaceVerifiedCount} 个），大幅过滤口嗨注水案例。`,
    ],
    faqs: [
      {
        question: `${data.weekKey} 本周收入最高的独立开发 AI / Micro-SaaS 产品是什么？`,
        answer: topIndieEntry
          ? `在 ${data.startDate} 至 ${data.endDate} 期间收录的独立开发梯队（<$50K/月）中，${topIndieZhName} 以约 ${topIndieStr}/月 位列第一（原始披露：${topIndieRaw?.metricsBadge || topIndieStr}）。`
          : `本周共监测到 ${s.disclosedUsdCount} 个披露真实美元营收的独立开发与 AI 项目。`,
      },
      {
        question: `${data.weekKey} 独立开发项目的月收入中位数是多少？`,
        answer: `本周 ${s.indieCount} 个独立开发梯队（<$50K/月）项目的折算月营收中位数为 ${medianStr}/月（均值 ${formatCompactUsd(s.indieAvgMrrUsd)}/月）；规模化及并购梯队（>=$50K/月，共 ${s.scaleCount} 个）最高单月折算达 ${topOverallStr}/月。`,
      },
      {
        question: `本周哪个 AI 细分赛道的真实变现案例最多？`,
        answer: `${topTopicZh} 以 ${topTopicCount} 个披露营收案例排名第一，紧随其后的是 ${data.topicBreakdown.slice(1, 3).map((t) => `${getTopicCopy(t.slug, "zh").label}（${t.count} 个）`).join(" 与 ") || "垂直工具赛道"}。`,
      },
      {
        question: `AI Founder Radar 如何核验并折算周度真实收入榜？`,
        answer: `榜单按验证来源明确分级：TrustMRR 为 Stripe 实连 30 天流水，Acquire 为挂牌核验 ARR/TTM 财报，IndieHackers 与 Reddit 为创始人公开复盘。年营收 ARR/TTM 统一按 ÷12 折算月营收，标价/估值绝不混入月营收排序，App Store 畅销榜（本周 ${s.appstoreCount} 个）单独成区展示。`,
      },
    ],
  };

  const zhTw: WeeklyRevenueEditorialBlock = {
    headlineSummary: toTraditionalTwLight(zh.headlineSummary),
    takeaways: zh.takeaways.map((t) => toTraditionalTwLight(t)),
    faqs: zh.faqs.map((f) => ({
      question: toTraditionalTwLight(f.question),
      answer: toTraditionalTwLight(f.answer),
    })),
  };

  const ja: WeeklyRevenueEditorialBlock = {
    headlineSummary: `${data.weekKey}（${data.startDate}〜${data.endDate}）の集計では、実収益（USD）が開示された AI・Micro-SaaS プロダクトを ${s.disclosedUsdCount} 件（別途 App Store トップセールス ${s.appstoreCount} 件）捕捉しました。個人開発・Micro-SaaS 帯（月商 $50K 未満）の推定月商中央値は ${medianStr} で、${topTopicJa} 分野が最多となりました。`,
    takeaways: [
      topIndieEntry
        ? `個人開発ベンチマーク（月商 $50K 未満）：${s.indieCount} 件の中央値は ${medianStr}/月。今週のトップは ${topIndieEnName}（推定 ${topIndieStr}/月）でした。`
        : `${data.weekKey} は TrustMRR・Acquire・IndieHackers・Reddit から ${s.disclosedUsdCount} 件の実収益データを集計しました。`,
      `収益化が進む領域：${topTopicJa} が ${topTopicCount} 件で最多となり、特定業務に特化したバーティカルツールの高い課金意欲が確認できます。`,
      `データ信頼性：集計対象のうち ${verifiedSharePct}% が Stripe 連携（TrustMRR: ${s.stripeVerifiedCount} 件）または M&A 財務開示（Acquire: ${s.marketplaceVerifiedCount} 件）に基づいています。`,
    ],
    faqs: [
      {
        question: `${data.weekKey} に最も稼いだ個人開発 AI / Micro-SaaS プロダクトは？`,
        answer: topIndieEntry
          ? `${data.startDate}〜${data.endDate} の個人開発帯（月商 $50K 未満）では、${topIndieEnName} が推定 ${topIndieStr}/月 で首位となりました。`
          : `${data.weekKey} は合計 ${s.disclosedUsdCount} 件の収益開示プロダクトを追跡しました。`,
      },
      {
        question: `${data.weekKey} の個人開発プロダクトの月商中央値はいくらですか？`,
        answer: `月商 $50K 未満の ${s.indieCount} 件における推定月商中央値は ${medianStr}/月（平均 ${formatCompactUsd(s.indieAvgMrrUsd)}/月）です。規模拡大・M&A 帯（$50K 以上、${s.scaleCount} 件）の最高額は ${topOverallStr}/月に達しました。`,
      },
      {
        question: `今週もっとも収益事例が多かったカテゴリはどれですか？`,
        answer: `${topTopicJa} が ${topTopicCount} 件で 1 位、次いで ${data.topicBreakdown.slice(1, 3).map((t) => `${getTopicCopy(t.slug, "ja").label}（${t.count} 件）`).join("・") || "関連 Micro-SaaS 領域"} が続きました。`,
      },
      {
        question: `週間実収益ランキングの集計・検証ルールは？`,
        answer: `TrustMRR（Stripe 検証済みの直近 30 日売上）、Acquire（ARR/TTM 開示）、IndieHackers/Reddit（創業者公開値）を検証ランク別に分類しています。ARR/TTM は 12 で割って月商換算し、売却希望価格や評価額は MRR 順位から除外、App Store セールス順位（${s.appstoreCount} 件）は別セクションで掲載しています。`,
      },
    ],
  };

  return { en, zh, "zh-TW": zhTw, ja };
}

export function resolveWeeklyEditorialForLocale(params: {
  locale: Locale;
  stored: WeeklyRevenueEditorialTranslations;
  fallback: Record<Locale, WeeklyRevenueEditorialBlock>;
}): WeeklyRevenueEditorialBlock {
  const enCjkGuardRe =
    /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
  const candidate = params.stored[params.locale];
  const candidateCjkFreeIfEn =
    params.locale !== "en" ||
    !candidate ||
    (!enCjkGuardRe.test(candidate.headlineSummary ?? "") &&
      (candidate.takeaways ?? []).every((t) => !enCjkGuardRe.test(t)) &&
      (candidate.faqs ?? []).every(
        (f) =>
          !enCjkGuardRe.test(f.question ?? "") &&
          !enCjkGuardRe.test(f.answer ?? "")
      ));
  if (
    candidate &&
    candidateCjkFreeIfEn &&
    candidate.headlineSummary?.trim() &&
    Array.isArray(candidate.takeaways) &&
    candidate.takeaways.length >= 2 &&
    Array.isArray(candidate.faqs) &&
    candidate.faqs.length >= 2
  ) {
    return candidate;
  }
  if (params.locale === "zh-TW" && params.stored.zh?.headlineSummary?.trim()) {
    const zh = params.stored.zh;
    return {
      headlineSummary: toTraditionalTwLight(zh.headlineSummary),
      takeaways: zh.takeaways.map((t) => toTraditionalTwLight(t)),
      faqs: zh.faqs.map((f) => ({
        question: toTraditionalTwLight(f.question),
        answer: toTraditionalTwLight(f.answer),
      })),
    };
  }
  return params.fallback[params.locale];
}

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

  const valuationBenchmark = computeValuationBenchmarkSummary({
    records: Object.values(signalsById),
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

function verificationBadgeLabel(
  tier: RevenueVerificationTier,
  locale: Locale
): string {
  const labels: Record<Locale, Record<RevenueVerificationTier, string>> = {
    en: {
      stripe_verified: "Stripe Verified",
      marketplace_verified: "Acquire P&L",
      founder_disclosed: "Founder Disclosed",
      appstore_grossing: "App Store Grossing",
    },
    zh: {
      stripe_verified: "Stripe 核验",
      marketplace_verified: "Acquire 财报",
      founder_disclosed: "创始人披露",
      appstore_grossing: "App Store 畅销榜",
    },
    "zh-TW": {
      stripe_verified: "Stripe 核驗",
      marketplace_verified: "Acquire 財報",
      founder_disclosed: "創辦人揭露",
      appstore_grossing: "App Store 暢銷榜",
    },
    ja: {
      stripe_verified: "Stripe 検証済",
      marketplace_verified: "Acquire 財務開示",
      founder_disclosed: "創業者公開",
      appstore_grossing: "App Store セールス",
    },
  };
  return labels[locale][tier];
}

function escapeMdCell(raw: string): string {
  return raw.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
}

/**
 * Builds a clean, citation-ready Markdown Twin for `/[locale]/reports/weekly-revenue(/[week]).md`.
 */
export function buildWeeklyRevenueMarkdownTwin(params: {
  siteUrl: string;
  locale: Locale;
  report: HydratedWeeklyRevenueReport;
  availableWeeks: readonly string[];
  isLatestLanding?: boolean;
}): string {
  const { siteUrl, locale, report, availableWeeks, isLatestLanding } = params;
  const base = siteUrl.replace(/\/$/, "");
  const canonicalUrl = isLatestLanding
    ? `${base}/${locale}/reports/weekly-revenue`
    : `${base}/${locale}/reports/weekly-revenue/${report.weekKey}`;
  const archiveUrl = `${base}/${locale}/reports/weekly-revenue/${report.weekKey}`;
  const s = report.summary;

  const headings: Record<
    Locale,
    {
      title: string;
      summaryH: string;
      kpiH: string;
      takeawaysH: string;
      indieH: string;
      scaleH: string;
      topicsH: string;
      appStoreH: string;
      faqH: string;
      archivesH: string;
      citationNote: string;
    }
  > = {
    en: {
      title: `AI Founder Radar — Weekly Verified AI & Micro-SaaS Revenue Report (${report.weekKey})`,
      summaryH: "Executive Summary",
      kpiH: "Weekly Benchmarks",
      takeawaysH: "Key Monetization Takeaways",
      indieH: "Indie & Micro-SaaS Leaderboard (<$50K/mo)",
      scaleH: "Scale & M&A Leaderboard (>=$50K/mo)",
      topicsH: "Revenue by Niche Category",
      appStoreH: "App Store Top Grossing Movers (Non-USD Rank)",
      faqH: "Frequently Asked Questions",
      archivesH: "Weekly Report Archives",
      citationNote: `Source: AI Founder Radar (${archiveUrl}). Data combines Stripe-verified TrustMRR revenue, Acquire.com P&L listings, and founder-disclosed milestones.`,
    },
    zh: {
      title: `AI Founder Radar — 每周真实收入榜与变现复盘（${report.weekKey}）`,
      summaryH: "核心摘要",
      kpiH: "本周基准指标",
      takeawaysH: "商业变现关键洞察",
      indieH: "独立开发与微 SaaS 营收榜（<$50K/月）",
      scaleH: "规模化与并购标的营收榜（>=$50K/月）",
      topicsH: "细分赛道变现分布",
      appStoreH: "App Store 畅销榜吸金应用（非美元排行）",
      faqH: "常见问题（FAQ）",
      archivesH: "往期周度真实收入榜",
      citationNote: `数据来源：AI Founder Radar（${archiveUrl}），综合 TrustMRR Stripe 实连流水、Acquire 财报挂牌与创始人公开披露。`,
    },
    "zh-TW": {
      title: `AI Founder Radar — 每週真實收入榜與變現復盤（${report.weekKey}）`,
      summaryH: "核心摘要",
      kpiH: "本週基準指標",
      takeawaysH: "商業變現關鍵洞察",
      indieH: "獨立開發與微 SaaS 營收榜（<$50K/月）",
      scaleH: "規模化與併購標的營收榜（>=$50K/月）",
      topicsH: "細分賽道變現分佈",
      appStoreH: "App Store 暢銷榜吸金應用（非美元排行）",
      faqH: "常見問題（FAQ）",
      archivesH: "往期週度真實收入榜",
      citationNote: `資料來源：AI Founder Radar（${archiveUrl}），綜合 TrustMRR Stripe 實連流水、Acquire 財報掛牌與創辦人公開揭露。`,
    },
    ja: {
      title: `AI Founder Radar — 週間 AI・Micro-SaaS 実収益ランキング＆分析レポート（${report.weekKey}）`,
      summaryH: "エグゼクティブサマリー",
      kpiH: "週間ベンチマーク指標",
      takeawaysH: "収益化インサイト",
      indieH: "個人開発・Micro-SaaS ランキング（月商 $50K 未満）",
      scaleH: "スケール・M&A ランキング（月商 $50K 以上）",
      topicsH: "カテゴリ別収益分布",
      appStoreH: "App Store トップセールス注目アプリ（順位ベース）",
      faqH: "よくある質問（FAQ）",
      archivesH: "過去の週間実収益レポート",
      citationNote: `出典: AI Founder Radar（${archiveUrl}）。TrustMRR（Stripe 検証済）・Acquire 財務開示・創業者公開データを統合集計。`,
    },
  };

  const h = headings[locale];
  const lines: string[] = [
    `# ${h.title}`,
    "",
    `- **Week**: ${report.weekKey} (${report.startDate} .. ${report.endDate}, ${report.activeDays} active days)`,
    `- **Canonical HTML**: ${canonicalUrl}`,
    `- **Interactive Filter Table**: ${canonicalUrl}`,
    `- **Disclosed USD Projects**: ${s.disclosedUsdCount} (Indie <$50K/mo: ${s.indieCount} | Scale >=$50K/mo: ${s.scaleCount})`,
    `- **Indie Median Est. Monthly Revenue**: ${formatCompactUsd(s.indieMedianMrrUsd)}/mo`,
    `- **App Store Top Grossing Tracked**: ${s.appstoreCount}`,
    "",
    `## ${h.summaryH}`,
    "",
    report.editorial.headlineSummary,
    "",
    `## ${h.kpiH}`,
    "",
    `| Metric | Value |`,
    `|---|---|`,
    `| Total Revenue Signals (Deduped) | ${s.totalRevenueSignals} |`,
    `| Disclosed USD Projects | ${s.disclosedUsdCount} |`,
    `| Indie Cohort (<$50K/mo) | ${s.indieCount} |`,
    `| Indie Median MRR Eq. | ${formatCompactUsd(s.indieMedianMrrUsd)}/mo |`,
    `| Top Indie MRR Eq. | ${formatCompactUsd(s.topIndieMrrUsd)}/mo |`,
    `| Scale & M&A Cohort (>=$50K/mo) | ${s.scaleCount} |`,
    `| Stripe Verified (TrustMRR) | ${s.stripeVerifiedCount} |`,
    `| Marketplace P&L (Acquire) | ${s.marketplaceVerifiedCount} |`,
    `| Founder Disclosed (IH / Reddit / HN) | ${s.founderDisclosedCount} |`,
    `| App Store Top Grossing (Separate) | ${s.appstoreCount} |`,
    "",
    `## ${h.takeawaysH}`,
    "",
    ...report.editorial.takeaways.map((t, i) => `${i + 1}. ${t}`),
    "",
  ];

  const renderLeaderboardTable = (
    entries: readonly HydratedWeeklyRevenueEntry[],
    limit: number
  ) => {
    const slice = entries.slice(0, limit);
    if (slice.length === 0) return [];
    const tableLines = [
      `| # | Product | Proof | Est. Monthly USD | Reported Metric | Score | Detail |`,
      `|---:|---|---|---:|---|---:|---|`,
    ];
    for (let i = 0; i < slice.length; i += 1) {
      const e = slice[i]!;
      const sig = e.signal;
      const slug =
        sig.slug ||
        buildSignalSeoSlug({
          id: sig.id,
          titleOrig: sig.titleOrig,
          title: sig.title,
          metricsBadge: sig.metricsBadge,
        });
      const detailUrl = buildSignalDetailUrl({
        siteUrl: base,
        locale,
        signalId: sig.id,
        slug,
      });
      tableLines.push(
        `| ${i + 1} | ${escapeMdCell(sig.title)} | ${escapeMdCell(verificationBadgeLabel(e.verificationTier, locale))} | ${formatCompactUsd(e.normalizedMonthlyUsd)}/mo | ${escapeMdCell(sig.metricsBadge)} | ${sig.score.toFixed(1)} | [Detail](${detailUrl}) · [MD](${detailUrl}.md) |`
      );
    }
    return tableLines;
  };

  if (report.indieEntries.length > 0) {
    lines.push(`## ${h.indieH}`, "", ...renderLeaderboardTable(report.indieEntries, 25), "");
  }

  if (report.scaleEntries.length > 0) {
    lines.push(`## ${h.scaleH}`, "", ...renderLeaderboardTable(report.scaleEntries, 15), "");
  }

  if (report.topicBreakdown.length > 0) {
    lines.push(
      `## ${h.topicsH}`,
      "",
      `| Niche | Disclosed Projects | Indie (<$50K/mo) | Indie Median MRR | Avg Score | Hub |`,
      `|---|---:|---:|---:|---:|---|`
    );
    for (const t of report.topicBreakdown) {
      const copy = getTopicCopy(t.slug, locale);
      lines.push(
        `| ${escapeMdCell(copy.label)} | ${t.count} | ${t.indieCount} | ${formatCompactUsd(t.medianIndieMrrUsd)} | ${t.avgScore.toFixed(1)} | ${base}/${locale}/topic/${t.slug} |`
      );
    }
    lines.push("");
  }

  const vb = report.valuationBenchmark;
  if (vb && (vb.deals.length > 0 || vb.medianNetMarginPct !== null)) {
    const valHeading =
      locale === "zh"
        ? "## Micro-SaaS 并购挂牌估值倍数与净利润率基准（Acquire.com & Stripe 样本）"
        : locale === "zh-TW"
          ? "## Micro-SaaS 併購掛牌估值倍數與淨利率基準（Acquire.com & Stripe 樣本）"
          : locale === "ja"
            ? "## Micro-SaaS M&A売却評価倍率＆純利益率ベンチマーク（Acquire.com & Stripe）"
            : "## Micro-SaaS M&A Valuation Multiples & Net Profit Margin Benchmarks";
    lines.push(valHeading, "");
    const kpiBits: string[] = [];
    if (vb.medianArrMultiple !== null) {
      kpiBits.push(
        locale === "zh"
          ? `挂牌要价 / ARR 中位倍数：**${vb.medianArrMultiple}x ARR**（${vb.sampleDealsCount} 例挂牌样本）`
          : locale === "zh-TW"
            ? `掛牌要價 / ARR 中位倍數：**${vb.medianArrMultiple}x ARR**（${vb.sampleDealsCount} 例掛牌樣本）`
            : locale === "ja"
              ? `売却希望額 / ARR 倍率中央値：**${vb.medianArrMultiple}x ARR**（${vb.sampleDealsCount} 件）`
              : `Median Ask / ARR Multiple: **${vb.medianArrMultiple}x ARR** (${vb.sampleDealsCount} listings)`
      );
    }
    if (vb.medianProfitMultiple !== null) {
      kpiBits.push(
        locale === "zh"
          ? `要价 / 年净利中位倍数：**${vb.medianProfitMultiple}x Profit**`
          : locale === "zh-TW"
            ? `要價 / 年淨利中位倍數：**${vb.medianProfitMultiple}x Profit**`
            : locale === "ja"
              ? `売却希望額 / 年間純利益倍率中央値：**${vb.medianProfitMultiple}x Profit**`
              : `Median Ask / Annual Profit Multiple: **${vb.medianProfitMultiple}x Profit**`
      );
    }
    if (vb.medianNetMarginPct !== null) {
      kpiBits.push(
        locale === "zh"
          ? `已披露盈利 SaaS 净利润率中位数：**${vb.medianNetMarginPct}%**（${vb.marginSampleCount} 例）`
          : locale === "zh-TW"
            ? `已揭露獲利 SaaS 淨利率中位數：**${vb.medianNetMarginPct}%**（${vb.marginSampleCount} 例）`
            : locale === "ja"
              ? `純利益率中央値：**${vb.medianNetMarginPct}%**（${vb.marginSampleCount} 件）`
              : `Median Disclosed SaaS Net Margin: **${vb.medianNetMarginPct}%** (${vb.marginSampleCount} cases)`
      );
    }
    if (kpiBits.length > 0) {
      lines.push(...kpiBits.map((b) => `- ${b}`), "");
    }
    if (vb.deals.length > 0) {
      lines.push(
        `| Listing / Product | ARR / TTM | Net Profit (Margin) | Asking Price | Ask / ARR | Ask / Profit | Dossier |`,
        `|---|---:|---:|---:|---:|---:|---|`
      );
      for (const d of vb.deals) {
        const profitCell =
          d.annualProfitUsd !== null
            ? `${formatCompactUsd(d.annualProfitUsd)}${d.netMarginPct !== null ? ` (${d.netMarginPct}%)` : ""}`
            : d.netMarginPct !== null
              ? `${d.netMarginPct}%`
              : "—";
        const detailUrl = `${base}/${locale}/signal/${encodeURIComponent(d.slug)}`;
        lines.push(
          `| ${escapeMdCell(d.title)} | ${formatCompactUsd(d.annualRevenueUsd)}/yr | ${profitCell} | ${formatCompactUsd(d.askingPriceUsd)} | ${d.arrMultiple}x | ${d.profitMultiple !== null ? `${d.profitMultiple}x` : "—"} | [Detail](${detailUrl}) |`
        );
      }
      lines.push("");
    }
  }

  if (report.appStoreEntries.length > 0) {
    lines.push(`## ${h.appStoreH}`, "");
    for (const app of report.appStoreEntries) {
      const slug =
        app.slug ||
        buildSignalSeoSlug({
          id: app.id,
          titleOrig: app.titleOrig,
          title: app.title,
          metricsBadge: app.metricsBadge,
        });
      const detailUrl = buildSignalDetailUrl({
        siteUrl: base,
        locale,
        signalId: app.id,
        slug,
      });
      lines.push(
        `- **${app.title}** (${app.metricsBadge} · ${app.score.toFixed(1)}/10) — ${app.businessSignal} ([Detail](${detailUrl}))`
      );
    }
    lines.push("");
  }

  if (report.editorial.faqs.length > 0) {
    lines.push(`## ${h.faqH}`, "");
    for (const f of report.editorial.faqs) {
      lines.push(`### ${f.question}`, "", f.answer, "");
    }
  }

  if (availableWeeks.length > 0) {
    lines.push(`## ${h.archivesH}`, "");
    for (const w of availableWeeks.slice(0, 12)) {
      lines.push(
        `- [${w}](${base}/${locale}/reports/weekly-revenue/${w}) · [Markdown](${base}/${locale}/reports/weekly-revenue/${w}.md)`
      );
    }
    lines.push("");
  }

  lines.push("---", "", h.citationNote, "");
  return lines.join("\n");
}

export type WeeklyRevenueReportResolution =
  | {
      status: "ok";
      report: HydratedWeeklyRevenueReport;
      availableWeeks: string[];
      degraded: boolean;
    }
  | { status: "not_found"; degraded: false }
  | { status: "error"; degraded: true };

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
