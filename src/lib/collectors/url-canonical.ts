export {
  buildCrossVerifiedSublabel,
  buildMilestoneSublabel,
  CROSS_SOURCE_RECENT_WINDOW_DAYS,
  daysBetweenDateKeys,
  type MergedBatchCandidate,
  mergeCrossSourceBatchCandidates,
  MILESTONE_ELIGIBLE_PLATFORMS,
  MILESTONE_MIN_AGE_DAYS,
  PLATFORM_COMMERCIAL_PRIORITY,
  parseAppStoreRank,
  parseRevenueUsdMonthly,
} from "./url/cross-source-merge";
export {
  type CandidateResolutionOutcome,
  evaluateGrowthMilestoneReentry,
  type GrowthMilestoneEvaluation,
  type HistoricalSignalMatch,
  resolveCandidatesWithHistory,
  type TodayCrossVerifyEnrichment,
} from "./url/milestone-history";
export {
  canonicalizeUrl,
  extractAllProductKeys,
  extractAppStoreTrackId,
  extractCanonicalProductKey,
  extractProductKeyFromUrl,
  type ProductKeyInput,
} from "./url/product-identity";
