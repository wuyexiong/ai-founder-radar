export { fetchAcquireListings } from "./providers/acquire";
export {
  fetchHackerNewsAskHN,
  fetchHackerNewsShowHN,
} from "./providers/hackernews";
export { fetchIndieHackers } from "./providers/indiehackers";
export {
  extractOfficialSiteSignals,
  fetchProductHuntFeed,
  type OfficialSiteSignals,
} from "./providers/producthunt";
export {
  DEFAULT_REDDIT_SUBREDDITS,
  fetchRedditSubreddits,
} from "./providers/reddit";
export { isSafePublicHttpUrl } from "./shared/http-ssrf";
export {
  addScannedCountFromExternal,
  getScannedCandidatesCount,
  resetScannedCandidatesCount,
} from "./shared/scan-counter";
export type { GitHubStats, RawFetchedItem } from "./shared/types";
