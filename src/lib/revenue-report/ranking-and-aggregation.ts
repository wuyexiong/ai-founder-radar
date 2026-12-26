import type { TopicSlug } from "@/lib/seo-taxonomy";
import { extractSignalEntityName } from "@/lib/signal-intel";
import type { RawSignalRecord } from "@/lib/signals-repo";
import type { SourcePlatform } from "@/types/signal";
import { parseSignalRevenueMetrics } from "./iso-week-and-parser";
import {
  type IsoWeekInfo,
  MAX_WEEKLY_APPSTORE_ENTRIES,
  MAX_WEEKLY_REPORT_ENTRIES,
  type ParsedRevenueMetrics,
  type RevenueVerificationTier,
  type WeeklyRevenuePlatformStat,
  type WeeklyRevenueRankedEntry,
  type WeeklyRevenueReportData,
  type WeeklyRevenueSummaryStats,
  type WeeklyRevenueTopicStat,
} from "./types";

export function buildDedupEntityKey(rec: RawSignalRecord): string {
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

export function computeMedian(values: readonly number[]): number | null {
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
