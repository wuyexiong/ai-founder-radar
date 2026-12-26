import type { Locale } from "@/i18n/config";
import type { TopicSlug } from "@/lib/seo-taxonomy";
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

export type WeeklyRevenueReportResolution =
  | {
      status: "ok";
      report: HydratedWeeklyRevenueReport;
      availableWeeks: string[];
      degraded: boolean;
    }
  | { status: "not_found"; degraded: false }
  | { status: "error"; degraded: true };
