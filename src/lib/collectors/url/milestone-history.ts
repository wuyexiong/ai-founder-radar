import type { SourcePlatform } from "@/types/signal";
import type { RawFetchedItem } from "../shared/types";
import {
  buildCrossVerifiedSublabel,
  buildMilestoneSublabel,
  CROSS_SOURCE_RECENT_WINDOW_DAYS,
  daysBetweenDateKeys,
  mergeCrossSourceBatchCandidates,
  MILESTONE_ELIGIBLE_PLATFORMS,
  MILESTONE_MIN_AGE_DAYS,
  parseAppStoreRank,
  parseRevenueUsdMonthly,
} from "./cross-source-merge";
import { canonicalizeUrl, extractAllProductKeys } from "./product-identity";

export interface HistoricalSignalMatch {
  id?: string;
  dateKey: string;
  sourcePlatform: SourcePlatform;
  sourceSublabel?: string;
  sourceUrl: string;
  productUrl?: string | null;
  metricsBadge?: string;
  score?: number;
}

export interface GrowthMilestoneEvaluation {
  eligible: boolean;
  reason: string;
  ageDays: number;
  milestoneUrl?: string;
  enrichedItem?: RawFetchedItem;
}

/**
 * Evaluates whether a >= 30-day-old TrustMRR / Acquire / App Store project has achieved
 * a significant revenue or chart-rank jump qualifying it for Growth Milestone re-entry.
 * Generates a deterministic `#milestone-<todayDateKey>` fragment on the canonical URL so
 * `signal_items.source_url` UNIQUE + `ON CONFLICT(source_url) DO UPDATE` remain 100% idempotent
 * without overwriting the original historical record or ever using `INSERT OR REPLACE`.
 */
export function evaluateGrowthMilestoneReentry(params: {
  candidate: RawFetchedItem;
  previous: HistoricalSignalMatch;
  todayDateKey: string;
}): GrowthMilestoneEvaluation {
  const { candidate, previous, todayDateKey } = params;
  const ageDays = daysBetweenDateKeys(previous.dateKey, todayDateKey);

  if (!MILESTONE_ELIGIBLE_PLATFORMS.has(candidate.sourcePlatform)) {
    return { eligible: false, reason: "platform_not_eligible", ageDays };
  }

  if (ageDays < MILESTONE_MIN_AGE_DAYS) {
    return { eligible: false, reason: "under_30_days", ageDays };
  }

  const canonicalBase = canonicalizeUrl(candidate.url) || candidate.url.trim();
  const milestoneUrl = `${canonicalBase}#milestone-${todayDateKey}`;

  if (candidate.sourcePlatform === "appstore") {
    const prevRank =
      parseAppStoreRank(previous.sourceSublabel) ??
      parseAppStoreRank(previous.metricsBadge);
    const currRank =
      parseAppStoreRank(candidate.sourceSublabel) ??
      parseAppStoreRank(candidate.rawMetric);

    if (!prevRank || !currRank) {
      return { eligible: false, reason: "missing_rank_data", ageDays };
    }

    const rankJump = prevRank - currRank;
    const significantRankJump =
      rankJump >= 10 ||
      (prevRank > 10 && currRank <= 5) ||
      (currRank <= Math.floor(prevRank / 2) && rankJump >= 5);

    if (!significantRankJump) {
      return { eligible: false, reason: "insufficient_rank_jump", ageDays };
    }

    const milestoneNote = `[30+ Day Growth Milestone: jumped from #${prevRank} on ${previous.dateKey} to #${currRank} (+${rankJump} ranks in ${ageDays}d)] `;
    return {
      eligible: true,
      reason: `appstore_rank_jump_${prevRank}_to_${currRank}`,
      ageDays,
      milestoneUrl,
      enrichedItem: {
        ...candidate,
        url: milestoneUrl,
        sourceSublabel: buildMilestoneSublabel(candidate.sourceSublabel),
        summary: `${milestoneNote}${candidate.summary}`,
        launchMeta: {
          ...candidate.launchMeta,
          productUrl: candidate.launchMeta?.productUrl ?? canonicalBase,
        },
      },
    };
  }

  // TrustMRR / Acquire / Empire Flippers / Microns / Skool significant revenue jump check:
  // Always compare `candidate.rawMetric` first so platforms like Empire Flippers (where `metricsBadge`
  // records monthly net profit while `summary` lists both gross revenue and net profit) never compare
  // current gross revenue against historical net profit on unchanged listings.
  const prevRev = parseRevenueUsdMonthly(
    `${previous.metricsBadge ?? ""} ${previous.sourceSublabel ?? ""}`
  );
  const currRev =
    parseRevenueUsdMonthly(candidate.rawMetric) ??
    (candidate.sourcePlatform === "empireflippers"
      ? null
      : parseRevenueUsdMonthly(`${candidate.title} ${candidate.summary}`));

  if (!prevRev || !currRev) {
    return { eligible: false, reason: "missing_revenue_data", ageDays };
  }

  const ratio = currRev / prevRev;
  const delta = currRev - prevRev;
  const significantRevJump =
    (ratio >= 1.5 && delta >= 1_000) || (ratio >= 2.0 && delta >= 500);

  if (!significantRevJump) {
    return { eligible: false, reason: "insufficient_revenue_jump", ageDays };
  }

  const pct = Math.round((ratio - 1) * 100);
  const milestoneNote = `[30+ Day Growth Milestone: revenue surged +${pct}% vs ${previous.dateKey} (${previous.metricsBadge || `$${Math.round(prevRev)}/mo`} -> ${candidate.rawMetric})] `;

  return {
    eligible: true,
    reason: `revenue_jump_${pct}pct`,
    ageDays,
    milestoneUrl,
    enrichedItem: {
      ...candidate,
      url: milestoneUrl,
      sourceSublabel: buildMilestoneSublabel(candidate.sourceSublabel),
      summary: `${milestoneNote}${candidate.summary}`,
      launchMeta: {
        ...candidate.launchMeta,
        discussionUrl: candidate.launchMeta?.discussionUrl ?? canonicalBase,
      },
    },
  };
}

export interface TodayCrossVerifyEnrichment {
  signalId: string;
  addedPlatform: SourcePlatform;
  nextSourceSublabel: string;
  nextScore: number;
}

export interface CandidateResolutionOutcome {
  toDistill: Array<{
    item: RawFetchedItem;
    scoreBoost: number;
    isMilestoneReentry: boolean;
    crossVerifiedPlatforms: SourcePlatform[];
  }>;
  skipped: Array<{
    url: string;
    title: string;
    sourcePlatform: SourcePlatform;
    reason:
      | "today_existing"
      | "recent_3d_cross_source"
      | "recent_30d_duplicate"
      | "historical_duplicate";
  }>;
  todayEnrichments: TodayCrossVerifyEnrichment[];
  stats: {
    inputCount: number;
    batchMergedCount: number;
    crossSourceMergedGroups: number;
    recentCrossSourceSkipped: number;
    milestoneReentries: number;
  };
}

/**
 * Full offline candidate deduplication, cross-source verification merge (same batch +
 * recent 3-day window), and 30-day growth milestone re-entry resolution.
 */
export function resolveCandidatesWithHistory(params: {
  candidates: readonly RawFetchedItem[];
  todayDateKey: string;
  todayExisting: readonly HistoricalSignalMatch[];
  recentWindowHistory: readonly HistoricalSignalMatch[];
  olderHistoricalMatches: readonly HistoricalSignalMatch[];
}): CandidateResolutionOutcome {
  const {
    candidates,
    todayDateKey,
    todayExisting,
    recentWindowHistory,
    olderHistoricalMatches,
  } = params;

  const batchMerged = mergeCrossSourceBatchCandidates(candidates);
  const crossSourceMergedGroups = batchMerged.filter(
    (g) => g.mergedPlatforms.length > 1
  ).length;

  // Build fast O(1) lookup maps for today, recent 3d/30d window, and older matches
  const todayByCanonicalUrl = new Map<string, HistoricalSignalMatch>();
  const todayByProductKey = new Map<string, HistoricalSignalMatch>();
  for (const row of todayExisting) {
    const cu = canonicalizeUrl(row.sourceUrl);
    if (cu) todayByCanonicalUrl.set(cu, row);
    for (const key of extractAllProductKeys({
      url: row.sourceUrl,
      productUrl: row.productUrl,
    })) {
      if (!todayByProductKey.has(key)) todayByProductKey.set(key, row);
    }
  }

  const recent3dByProductKey = new Map<string, HistoricalSignalMatch>();
  const recent30dByCanonicalUrl = new Map<string, HistoricalSignalMatch>();
  const recent30dByProductKey = new Map<string, HistoricalSignalMatch>();

  for (const row of recentWindowHistory) {
    if (row.dateKey === todayDateKey) continue;
    const ageDays = daysBetweenDateKeys(row.dateKey, todayDateKey);
    const cu = canonicalizeUrl(row.sourceUrl);
    const keys = extractAllProductKeys({
      url: row.sourceUrl,
      productUrl: row.productUrl,
    });

    if (ageDays < MILESTONE_MIN_AGE_DAYS) {
      if (cu) {
        const prev = recent30dByCanonicalUrl.get(cu);
        if (!prev || row.dateKey > prev.dateKey) {
          recent30dByCanonicalUrl.set(cu, row);
        }
      }
      for (const k of keys) {
        const prev30 = recent30dByProductKey.get(k);
        if (!prev30 || row.dateKey > prev30.dateKey) {
          recent30dByProductKey.set(k, row);
        }
        if (ageDays <= CROSS_SOURCE_RECENT_WINDOW_DAYS) {
          const prev3 = recent3dByProductKey.get(k);
          if (!prev3 || row.dateKey > prev3.dateKey) {
            recent3dByProductKey.set(k, row);
          }
        }
      }
    }
  }

  const olderLatestByCanonicalUrl = new Map<string, HistoricalSignalMatch>();
  const olderLatestByProductKey = new Map<string, HistoricalSignalMatch>();
  for (const row of olderHistoricalMatches) {
    const cu = canonicalizeUrl(row.sourceUrl);
    if (cu) {
      const prev = olderLatestByCanonicalUrl.get(cu);
      if (!prev || row.dateKey > prev.dateKey) {
        olderLatestByCanonicalUrl.set(cu, row);
      }
    }
    for (const k of extractAllProductKeys({
      url: row.sourceUrl,
      productUrl: row.productUrl,
    })) {
      const prev = olderLatestByProductKey.get(k);
      if (!prev || row.dateKey > prev.dateKey) {
        olderLatestByProductKey.set(k, row);
      }
    }
  }

  const toDistill: CandidateResolutionOutcome["toDistill"] = [];
  const skipped: CandidateResolutionOutcome["skipped"] = [];
  const todayEnrichments: TodayCrossVerifyEnrichment[] = [];
  const enrichedTodayIds = new Set<string>();
  let recentCrossSourceSkipped = 0;
  let milestoneReentries = 0;

  for (const entry of batchMerged) {
    const { item, canonicalUrl, allProductKeys, scoreBoost, mergedPlatforms } =
      entry;

    // 1. Check today's already-ingested signals (URL or product key)
    const todayHit =
      todayByCanonicalUrl.get(canonicalUrl) ??
      allProductKeys
        .map((k) => todayByProductKey.get(k))
        .find((m): m is HistoricalSignalMatch => Boolean(m));

    if (todayHit) {
      if (
        todayHit.id &&
        todayHit.sourcePlatform !== item.sourcePlatform &&
        !enrichedTodayIds.has(todayHit.id)
      ) {
        const nextSublabel = buildCrossVerifiedSublabel(
          todayHit.sourceSublabel ?? "",
          [item.sourcePlatform]
        );
        const baseScore = Number.isFinite(Number(todayHit.score))
          ? Number(todayHit.score)
          : 7.5;
        if (nextSublabel !== todayHit.sourceSublabel) {
          enrichedTodayIds.add(todayHit.id);
          todayEnrichments.push({
            signalId: todayHit.id,
            addedPlatform: item.sourcePlatform,
            nextSourceSublabel: nextSublabel,
            nextScore: Math.min(10, Number((baseScore + 0.3).toFixed(1))),
          });
        }
      }
      skipped.push({
        url: item.url,
        title: item.title,
        sourcePlatform: item.sourcePlatform,
        reason: "today_existing",
      });
      continue;
    }

    // 2. Check recent 3-day cross-source window (avoid repeating same product across platforms)
    const recent3dHit = allProductKeys
      .map((k) => recent3dByProductKey.get(k))
      .find((m): m is HistoricalSignalMatch => Boolean(m));
    if (recent3dHit) {
      const isCrossSource = recent3dHit.sourcePlatform !== item.sourcePlatform;
      if (isCrossSource) {
        recentCrossSourceSkipped += 1;
      }
      skipped.push({
        url: item.url,
        title: item.title,
        sourcePlatform: item.sourcePlatform,
        reason: isCrossSource
          ? "recent_3d_cross_source"
          : "recent_30d_duplicate",
      });
      continue;
    }

    // 3. Check remaining < 30-day window (same canonical URL or same product key)
    const recent30dHit =
      recent30dByCanonicalUrl.get(canonicalUrl) ??
      allProductKeys
        .map((k) => recent30dByProductKey.get(k))
        .find((m): m is HistoricalSignalMatch => Boolean(m));
    if (recent30dHit) {
      skipped.push({
        url: item.url,
        title: item.title,
        sourcePlatform: item.sourcePlatform,
        reason: "recent_30d_duplicate",
      });
      continue;
    }

    // 4. Check older (>= 30 days) historical matches — allow Growth Milestone re-entry if qualified
    const olderHit =
      olderLatestByCanonicalUrl.get(canonicalUrl) ??
      allProductKeys
        .map((k) => olderLatestByProductKey.get(k))
        .find((m): m is HistoricalSignalMatch => Boolean(m));

    if (olderHit) {
      const milestone = evaluateGrowthMilestoneReentry({
        candidate: item,
        previous: olderHit,
        todayDateKey,
      });
      if (milestone.eligible && milestone.enrichedItem) {
        milestoneReentries += 1;
        toDistill.push({
          item: milestone.enrichedItem,
          scoreBoost: Math.min(0.5, scoreBoost + 0.2),
          isMilestoneReentry: true,
          crossVerifiedPlatforms: mergedPlatforms,
        });
        continue;
      }

      skipped.push({
        url: item.url,
        title: item.title,
        sourcePlatform: item.sourcePlatform,
        reason: "historical_duplicate",
      });
      continue;
    }

    // 5. Brand-new unique product signal
    toDistill.push({
      item,
      scoreBoost,
      isMilestoneReentry: false,
      crossVerifiedPlatforms: mergedPlatforms,
    });
  }

  return {
    toDistill,
    skipped,
    todayEnrichments,
    stats: {
      inputCount: candidates.length,
      batchMergedCount: batchMerged.length,
      crossSourceMergedGroups,
      recentCrossSourceSkipped,
      milestoneReentries,
    },
  };
}
