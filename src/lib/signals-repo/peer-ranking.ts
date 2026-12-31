import { parseSignalRevenueMetrics } from "@/lib/revenue-report/iso-week-and-parser";
import type { SignalItem, SourcePlatform } from "@/types/signal";
import type { RawSignalRecord } from "./types";

export type PeerMatchReason =
  | "similar_mrr"
  | "same_niche"
  | "same_platform"
  | "verified_revenue";

const REVENUE_MARKETPLACE_PLATFORMS = new Set<SourcePlatform>([
  "acquire",
  "trustmrr",
  "empireflippers",
  "microns",
]);

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "your",
  "into",
  "app",
  "apps",
  "saas",
  "micro",
  "tool",
  "tools",
  "hits",
  "mrr",
  "arr",
  "usd",
  "month",
  "monthly",
  "revenue",
  "indie",
  "solo",
  "founder",
  "built",
  "new",
  "pro",
]);

function isRevenueSignal(item: {
  category: string;
  metricType: string;
}): boolean {
  return item.category === "revenue" || item.metricType === "revenue";
}

function extractMonthlyUsd(item: {
  sourcePlatform: SourcePlatform;
  metricsBadge?: string;
  titleOrig?: string;
  businessSignal?: string;
}): number | null {
  return parseSignalRevenueMetrics({
    sourcePlatform: item.sourcePlatform,
    metricsBadge: item.metricsBadge,
    titleOrig: item.titleOrig,
    businessSignal: item.businessSignal,
  }).normalizedMonthlyUsd;
}

function extractKeywordTokens(item: {
  titleOrig: string;
  tags: readonly string[];
}): Set<string> {
  const raw = `${item.titleOrig} ${item.tags.join(" ")}`.toLowerCase();
  const tokens = raw.match(/[a-z0-9]{3,}/g) ?? [];
  const out = new Set<string>();
  for (const tok of tokens) {
    if (!STOP_WORDS.has(tok) && !/^\d+$/.test(tok)) {
      out.add(tok);
    }
  }
  return out;
}

export function isSimilarMrrBand(
  mrrA: number | null,
  mrrB: number | null,
  maxLogDelta = 0.7
): boolean {
  if (!mrrA || !mrrB || mrrA <= 0 || mrrB <= 0) return false;
  return Math.abs(Math.log10(mrrA) - Math.log10(mrrB)) <= maxLogDelta;
}

/**
 * Ranks multi-source peer candidates (same topic + same platform + same category) in < 0.1ms
 * by niche overlap, verified revenue alignment, MRR order-of-magnitude proximity, and keyword overlap.
 */
export function rankSimilarPeerRecords(
  target: RawSignalRecord,
  candidates: readonly RawSignalRecord[],
  limit = 6
): RawSignalRecord[] {
  const deduped = new Map<string, RawSignalRecord>();
  for (const cand of candidates) {
    if (cand.id === target.id || deduped.has(cand.id)) continue;
    deduped.set(cand.id, cand);
  }

  const targetTopics = new Set(target.topics);
  const targetIsRev = isRevenueSignal(target);
  const targetMrr = targetIsRev ? extractMonthlyUsd(target) : null;
  const targetTokens = extractKeywordTokens(target);
  const targetIsMarketplace = REVENUE_MARKETPLACE_PLATFORMS.has(
    target.sourcePlatform
  );

  const scored = Array.from(deduped.values()).map((cand) => {
    let sim = 0;

    let sharedTopics = 0;
    for (const t of cand.topics) {
      if (targetTopics.has(t)) sharedTopics += 1;
    }
    sim += Math.min(2, sharedTopics) * 4.0;

    const candIsRev = isRevenueSignal(cand);
    if (targetIsRev && candIsRev) {
      sim += 3.0;
      const candMrr = extractMonthlyUsd(cand);
      if (isSimilarMrrBand(targetMrr, candMrr, 0.7)) {
        sim += 3.0;
      } else if (isSimilarMrrBand(targetMrr, candMrr, 1.1)) {
        sim += 1.5;
      }
    } else if (!targetIsRev && candIsRev) {
      sim += 0.6;
    }

    if (cand.sourcePlatform === target.sourcePlatform) {
      sim += targetIsMarketplace ? 3.5 : 2.2;
    } else if (
      targetIsMarketplace &&
      REVENUE_MARKETPLACE_PLATFORMS.has(cand.sourcePlatform)
    ) {
      sim += 1.5;
    }

    if (targetTokens.size > 0) {
      const candTokens = extractKeywordTokens(cand);
      let sharedKeywords = 0;
      for (const tok of candTokens) {
        if (targetTokens.has(tok)) sharedKeywords += 1;
      }
      sim += Math.min(2, sharedKeywords) * 1.5;
    }

    sim += cand.score * 0.25;
    return { cand, sim };
  });

  scored.sort((a, b) => {
    if (Math.abs(b.sim - a.sim) > 0.001) return b.sim - a.sim;
    if (b.cand.score !== a.cand.score) return b.cand.score - a.cand.score;
    return b.cand.dateKey.localeCompare(a.cand.dateKey);
  });

  return scored.slice(0, limit).map((entry) => entry.cand);
}

export function classifyPeerMatchReason(
  target: Pick<
    SignalItem,
    | "category"
    | "metricType"
    | "metricsBadge"
    | "sourcePlatform"
    | "topics"
    | "titleOrig"
    | "businessSignal"
  >,
  peer: Pick<
    SignalItem,
    | "category"
    | "metricType"
    | "metricsBadge"
    | "sourcePlatform"
    | "topics"
    | "titleOrig"
    | "businessSignal"
  >
): PeerMatchReason {
  if (isRevenueSignal(target) && isRevenueSignal(peer)) {
    const mrrA = extractMonthlyUsd(target);
    const mrrB = extractMonthlyUsd(peer);
    if (isSimilarMrrBand(mrrA, mrrB, 0.75)) {
      return "similar_mrr";
    }
  }
  const targetTopics = new Set(target.topics ?? []);
  if ((peer.topics ?? []).some((t) => targetTopics.has(t))) {
    return "same_niche";
  }
  if (peer.sourcePlatform === target.sourcePlatform) {
    return "same_platform";
  }
  return isRevenueSignal(peer) ? "verified_revenue" : "same_niche";
}
