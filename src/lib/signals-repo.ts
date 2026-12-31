export const preloadLocalFallbackDataset = () =>
  import("@/lib/local-fallback-dataset");

export {
  computePlatformHeatTieBreaker,
  detectAppStoreRegion,
  selectBalancedDailyRows,
  selectWeeklyRevenueLeaders,
} from "./signals-repo/balancing";
export {
  fetchNarrowRawSignalsByIds,
  getAllAvailableDates,
  getAllAvailableDatesWithStatus,
  getLatestDailyOverview,
  getLatestDailyOverviewWithStatus,
  getRadarPayload,
  getRecentLocalizedSignals,
} from "./signals-repo/board-queries";
export {
  trimRadarPayloadForClient,
  trimSignalDetailPayloadForClient,
  trimSignalItemForClient,
} from "./signals-repo/client-payload";
export { resolveDailyArchivePayload } from "./signals-repo/daily-queries";
export {
  classifyPeerMatchReason,
  type PeerMatchReason,
  rankSimilarPeerRecords,
} from "./signals-repo/peer-ranking";
export {
  getSignalDetailPayload,
  resolveSignalCanonicalSlugById,
  resolveSignalDetailPayload,
  resolveSignalSlugWithStatus,
} from "./signals-repo/detail-queries";
export {
  buildHubPayloadFromMatchedRecords,
  getSeoHubIndex,
  getSeoHubIndexWithStatus,
  getSourceHubPayload,
  getTopicHubPayload,
} from "./signals-repo/hub-queries";
export {
  buildNarrowSignalSelectSql,
  isValidSignalCategory,
  isValidSignalId,
  mapNarrowD1RowToRawRecord,
  parseD1HubStatsRows,
  resolveLocalizedSignal,
  resolveLocalizedSummary,
} from "./signals-repo/row-mappers";
export {
  clearSignalsRepoMemoryCache,
  getCorpusRuntimeSnapshot,
  peekCachedCanonicalSignalSlug,
} from "./signals-repo/runtime-cache";
export {
  checkSearchMemoryRateLimit,
  resetSearchRateLimitForTests,
  searchSignalsCorpus,
} from "./signals-repo/search-queries";
export {
  getIndexableSignalEntries,
  getIndexableSignalEntriesSlice,
  getIndexableSignalEntriesSliceWithStatus,
  getIndexableSignalShardSummary,
  getIndexableSignalShardSummaryWithStatus,
} from "./signals-repo/sitemap-queries";
export {
  type ActiveSourceStat,
  type ActiveTopicStat,
  ARCHIVE_DATES_LIMIT,
  type ClientRadarPagePayload,
  type ClientSignalDetailPayload,
  DAILY_PLATFORM_SOFT_CAPS,
  DAILY_PRIORITY_PLATFORM_FLOORS,
  type DailyArchiveResolution,
  type DailyBalanceCandidate,
  DEGRADED_RESPONSE_HEADER,
  HOME_INITIAL_SSR_LIMIT,
  HUB_ARCHIVE_INITIAL_SSR_LIMIT,
  HUB_DISPLAY_ITEMS_LIMIT,
  type HubContext,
  type HubDirectory,
  INDEXABLE_SIGNAL_MIN_SCORE,
  type IndexableSignalEntry,
  isIndexableSignalDetail,
  type RadarPagePayload,
  type RadarStorageMode,
  type RawSignalRecord,
  RECENT_CORPUS_CACHE_LIMIT,
  type RepoQueryContext,
  type ResolvedSignalSlug,
  SEARCH_DEFAULT_LIMIT,
  SEARCH_MAX_LIMIT,
  SEARCH_MAX_REQUESTS_PER_WINDOW,
  SEARCH_QUERY_MAX_LENGTH,
  SEARCH_RATE_WINDOW_MS,
  type SearchSignalsParams,
  type SearchSignalsResult,
  type SelectBalancedDailyOptions,
  type SignalDetailPayload,
  type SignalDetailResolution,
  type SignalSlugLookupResult,
  SITEMAP_SIGNALS_LIMIT,
  type SitemapSignalShardSummary,
  STATIC_PREBUILD_SIGNALS_LIMIT,
  type StoredSignalDossierPayload,
  WORKER_DAILY_DISPLAY_ITEMS_LIMIT,
  WORKER_DAILY_SCAN_ITEMS_LIMIT,
} from "./signals-repo/types";
