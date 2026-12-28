import type { SourcePlatform } from "@/types/signal";
import type { RawFetchedItem } from "../shared/types";
import {
  canonicalizeUrl,
  extractAllProductKeys,
  extractCanonicalProductKey,
  extractProductKeyFromUrl,
  isStrongProductIdentityKey,
} from "./product-identity";

export const PLATFORM_COMMERCIAL_PRIORITY: Readonly<
  Record<SourcePlatform, number>
> = {
  trustmrr: 100,
  empireflippers: 96,
  acquire: 95,
  microns: 93,
  appstore: 90,
  skool: 88,
  shopifyapps: 84,
  apify: 82,
  producthunt: 80,
  indiehackers: 75,
  github: 70,
  hackernews: 65,
  reddit: 60,
};

const PLATFORM_SHORT_BADGE: Readonly<Record<SourcePlatform, string>> = {
  trustmrr: "TrustMRR",
  empireflippers: "Empire Flippers",
  acquire: "Acquire",
  microns: "Microns",
  appstore: "App Store",
  skool: "Skool",
  shopifyapps: "Shopify App",
  apify: "Apify",
  producthunt: "PH",
  indiehackers: "IH",
  github: "GitHub",
  hackernews: "HN",
  reddit: "Reddit",
};

export const MILESTONE_ELIGIBLE_PLATFORMS = new Set<SourcePlatform>([
  "trustmrr",
  "empireflippers",
  "acquire",
  "microns",
  "skool",
  "appstore",
]);

export const CROSS_SOURCE_RECENT_WINDOW_DAYS = 3;
export const MILESTONE_MIN_AGE_DAYS = 30;

export function buildCrossVerifiedSublabel(
  baseSublabel: string,
  extraPlatforms: readonly SourcePlatform[]
): string {
  const cleanBase = baseSublabel
    .replace(/\s*·\s*\+[^·]+?(?:交叉验证|交叉驗證|Cross-verified|クロス検証)\s*$/i, "")
    .trim();
  const badges = Array.from(
    new Set(
      extraPlatforms
        .map((p) => PLATFORM_SHORT_BADGE[p])
        .filter((b): b is string => Boolean(b))
    )
  );
  if (badges.length === 0) return cleanBase || baseSublabel;
  const suffix = `+${badges.join("/")} 交叉验证`;
  return cleanBase ? `${cleanBase} · ${suffix}` : suffix;
}

export function buildMilestoneSublabel(baseSublabel: string): string {
  const cleanBase = baseSublabel
    .replace(/\s*·\s*(?:增长里程碑|成長里程碑|Growth Milestone|成長マイルストーン)\s*$/i, "")
    .trim();
  return cleanBase ? `${cleanBase} · 增长里程碑` : "增长里程碑";
}

export interface MergedBatchCandidate {
  item: RawFetchedItem;
  canonicalUrl: string;
  productKey: string | null;
  allProductKeys: string[];
  mergedPlatforms: SourcePlatform[];
  scoreBoost: number;
}

function pickPrimaryCandidate(
  current: RawFetchedItem,
  incoming: RawFetchedItem
): { primary: RawFetchedItem; secondary: RawFetchedItem } {
  const curPrio = PLATFORM_COMMERCIAL_PRIORITY[current.sourcePlatform] ?? 50;
  const incPrio = PLATFORM_COMMERCIAL_PRIORITY[incoming.sourcePlatform] ?? 50;
  if (incPrio > curPrio) {
    return { primary: incoming, secondary: current };
  }
  return { primary: current, secondary: incoming };
}

function mergeLaunchMeta(
  primary: RawFetchedItem,
  secondary: RawFetchedItem
): RawFetchedItem["launchMeta"] {
  const pMeta = primary.launchMeta ?? {};
  const sMeta = secondary.launchMeta ?? {};

  const secondaryUrlKey = extractProductKeyFromUrl(secondary.url);
  const inferredProductUrl =
    pMeta.productUrl ||
    sMeta.productUrl ||
    (secondaryUrlKey && isStrongProductIdentityKey(secondaryUrlKey)
      ? secondary.url
      : undefined);

  const inferredDiscussionUrl =
    pMeta.discussionUrl ||
    sMeta.discussionUrl ||
    (secondaryUrlKey && !isStrongProductIdentityKey(secondaryUrlKey)
      ? secondary.url
      : undefined);

  const merged = {
    ...sMeta,
    ...pMeta,
    ...(inferredProductUrl ? { productUrl: inferredProductUrl } : {}),
    ...(inferredDiscussionUrl ? { discussionUrl: inferredDiscussionUrl } : {}),
  };

  return Object.keys(merged).length > 0 ? merged : undefined;
}

/**
 * Collapses same-batch duplicates sharing a canonical URL or canonical product key
 * into a single higher-confidence signal before LLM distillation:
 * - Retains the highest commercial-value primary platform
 * - Fuses cross-source verification tag into `sourceSublabel` & secondary context into `summary`
 * - Computes a bounded `scoreBoost` (+0.3 for 1 extra source, +0.5 cap for >= 2 extra sources)
 */
export function mergeCrossSourceBatchCandidates(
  candidates: readonly RawFetchedItem[]
): MergedBatchCandidate[] {
  interface GroupEntry {
    primary: RawFetchedItem;
    canonicalUrl: string;
    productKey: string | null;
    allKeys: Set<string>;
    extraPlatforms: SourcePlatform[];
    crossNotes: string[];
  }

  const groups: GroupEntry[] = [];
  const keyToGroupIndex = new Map<string, number>();

  for (const raw of candidates) {
    if (!raw?.url) continue;
    const canonicalUrl = canonicalizeUrl(raw.url);
    const allKeys = extractAllProductKeys({
      url: raw.url,
      productUrl: raw.launchMeta?.productUrl,
      discussionUrl: raw.launchMeta?.discussionUrl,
    });
    const lookupKeys = Array.from(
      new Set([...(canonicalUrl ? [`curl:${canonicalUrl}`] : []), ...allKeys])
    );

    let matchedIdx: number | undefined;
    for (const k of lookupKeys) {
      const idx = keyToGroupIndex.get(k);
      if (idx !== undefined) {
        matchedIdx = idx;
        break;
      }
    }

    if (matchedIdx === undefined) {
      const newIdx = groups.length;
      const entry: GroupEntry = {
        primary: {
          ...raw,
          launchMeta: raw.launchMeta ? { ...raw.launchMeta } : undefined,
        },
        canonicalUrl,
        productKey: extractCanonicalProductKey({
          url: raw.url,
          productUrl: raw.launchMeta?.productUrl,
          discussionUrl: raw.launchMeta?.discussionUrl,
        }),
        allKeys: new Set(allKeys),
        extraPlatforms: [],
        crossNotes: [],
      };
      groups.push(entry);
      for (const k of lookupKeys) {
        keyToGroupIndex.set(k, newIdx);
      }
      continue;
    }

    const group = groups[matchedIdx]!;
    const { primary, secondary } = pickPrimaryCandidate(group.primary, raw);
    const mergedMeta = mergeLaunchMeta(primary, secondary);

    group.primary = {
      ...primary,
      launchMeta: mergedMeta,
    };
    group.canonicalUrl = canonicalizeUrl(group.primary.url);
    group.productKey =
      extractCanonicalProductKey({
        url: group.primary.url,
        productUrl: group.primary.launchMeta?.productUrl,
        discussionUrl: group.primary.launchMeta?.discussionUrl,
      }) ?? group.productKey;

    if (secondary.sourcePlatform !== group.primary.sourcePlatform) {
      if (!group.extraPlatforms.includes(secondary.sourcePlatform)) {
        group.extraPlatforms.push(secondary.sourcePlatform);
      }
      const badge = PLATFORM_SHORT_BADGE[secondary.sourcePlatform];
      const metricSnippet = secondary.rawMetric?.trim() || secondary.sourceSublabel?.trim();
      if (metricSnippet) {
        group.crossNotes.push(`${badge}: ${metricSnippet}`);
      }
    }

    for (const k of allKeys) {
      group.allKeys.add(k);
    }
    for (const k of lookupKeys) {
      keyToGroupIndex.set(k, matchedIdx);
    }
  }

  return groups.map((g) => {
    const extraCount = g.extraPlatforms.length;
    const scoreBoost =
      extraCount >= 2 ? 0.5 : extraCount === 1 ? 0.3 : 0;

    let finalItem = g.primary;
    if (extraCount > 0) {
      const crossLabel = buildCrossVerifiedSublabel(
        g.primary.sourceSublabel,
        g.extraPlatforms
      );
      const crossSummaryPrefix =
        g.crossNotes.length > 0
          ? `[Cross-verified across sources: ${g.crossNotes.join(" | ")}] `
          : "";
      finalItem = {
        ...g.primary,
        sourceSublabel: crossLabel,
        summary: crossSummaryPrefix
          ? `${crossSummaryPrefix}${g.primary.summary}`
          : g.primary.summary,
      };
    }

    return {
      item: finalItem,
      canonicalUrl: g.canonicalUrl,
      productKey: g.productKey,
      allProductKeys: Array.from(g.allKeys),
      mergedPlatforms: [g.primary.sourcePlatform, ...g.extraPlatforms],
      scoreBoost,
    };
  });
}

/**
 * Parses monthly-equivalent USD revenue from badges/metrics/summaries:
 * - Handles `$12k MRR`, `MRR $8,500`, `Revenue $45k`, `$1.2M ARR` (converts ARR /yr to monthly /12)
 */
export function parseRevenueUsdMonthly(
  text: string | null | undefined
): number | null {
  if (!text) return null;
  const cleaned = text.replace(/,/g, "");

  const toAmount = (numStr: string, unit?: string): number => {
    const base = Number(numStr);
    if (!Number.isFinite(base) || base <= 0) return 0;
    const u = (unit ?? "").toLowerCase();
    if (u === "k") return base * 1_000;
    if (u === "m") return base * 1_000_000;
    if (u === "b") return base * 1_000_000_000;
    return base;
  };

  // Prefer explicit MRR / monthly revenue / monthly net profit patterns first
  // (exclude unit subscription ranges/prices like `$19~$79/mo`, `× $29/mo`, `订阅定价 $19/mo`)
  const mrrPatterns = [
    /(?<![~–\-/×])(?<!(?:plan|pricing|price|tier|订阅定价|固定月租|起步档)\s*[:：]?\s*)\$\s*([\d.]+)\s*([kKmMbB])?\s*(?:\/\s*mo\b|mrr\b|月收|月入|月净利|月淨利)(?!\s*(?:plan\b|tier\b|pricing\b|seat\b|user\b))/i,
    /(?:mrr|monthly\s+(?:net\s+)?(?:revenue|profit)|月营收|月收入|月收|月净利|月淨利)\s*[:：]?\s*\$\s*([\d.]+)\s*([kKmMbB])?/i,
  ];
  for (const re of mrrPatterns) {
    const m = cleaned.match(re);
    if (m?.[1]) {
      const val = toAmount(m[1], m[2]);
      if (val > 0) return val;
    }
  }

  // Annual / ARR / TTM revenue -> normalize to monthly equivalent (/ 12)
  const arrPatterns = [
    /\$\s*([\d.]+)\s*([kKmMbB])?\s*(?:\/\s*yr\b|arr\b|ttm\b|年收|年入)/i,
    /(?:arr|ttm|annual\s+revenue|年营收|年收入)\s*[:：]?\s*\$\s*([\d.]+)\s*([kKmMbB])?/i,
  ];
  for (const re of arrPatterns) {
    const m = cleaned.match(re);
    if (m?.[1]) {
      const val = toAmount(m[1], m[2]);
      if (val > 0) return val / 12;
    }
  }

  // Generic `Revenue $X` / `验证营收 $X` (common on TrustMRR cards)
  const genericRev = cleaned.match(
    /(?:revenue|验证营收|实名营收|营收|流水)\s*[:：]?\s*\$\s*([\d.]+)\s*([kKmMbB])?/i
  );
  if (genericRev?.[1]) {
    const val = toAmount(genericRev[1], genericRev[2]);
    if (val > 0) return val;
  }

  return null;
}

/**
 * Extracts positive chart rank (`#1`..`#200`) from App Store sublabels/metrics.
 */
export function parseAppStoreRank(
  text: string | null | undefined
): number | null {
  if (!text) return null;
  const m = text.match(/#\s*(\d{1,3})\b/);
  if (!m?.[1]) return null;
  const rank = Number.parseInt(m[1], 10);
  return Number.isFinite(rank) && rank > 0 ? rank : null;
}

export function daysBetweenDateKeys(
  olderDateKey: string,
  newerDateKey: string
): number {
  const olderMs = Date.parse(`${olderDateKey}T00:00:00Z`);
  const newerMs = Date.parse(`${newerDateKey}T00:00:00Z`);
  if (!Number.isFinite(olderMs) || !Number.isFinite(newerMs)) return 0;
  return Math.floor((newerMs - olderMs) / 86_400_000);
}
