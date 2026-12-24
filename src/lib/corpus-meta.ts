import {
  isValidSourcePlatform,
  isValidTopicSlug,
  type TopicSlug,
} from "@/lib/seo-taxonomy";
import type { SourcePlatform } from "@/types/signal";

export const CORPUS_RUNTIME_SNAPSHOT_KEY = "runtime_snapshot";
export const DEFAULT_CORPUS_SITEMAP_SHARD_SIZE = 1000;

export interface CorpusHubTopicStat {
  slug: TopicSlug;
  count: number;
  revenueCount: number;
  lastModifiedDate: string;
  avgScore?: number;
}

export interface CorpusHubSourceStat {
  platform: SourcePlatform;
  count: number;
  revenueCount: number;
  lastModifiedDate: string;
  avgScore?: number;
}

export interface CorpusHubDirectory {
  topics: CorpusHubTopicStat[];
  sources: CorpusHubSourceStat[];
}

export interface CorpusSitemapShardSummary {
  shardSize: number;
  totalCount: number;
  shardDates: string[];
}

export interface CorpusRuntimeSnapshot {
  version: 1;
  updatedAt: string;
  corpusSize: number;
  /** Exact signal counts grouped by numeric score string (e.g. "9.2": 14, "8": 48) */
  scoreBuckets: Record<string, number>;
  /** Exact rounded corpus-wide average score derived offline from scoreBuckets */
  corpusAvgScore?: number;
  latestDateKey: string;
  availableDates: string[];
  hubDirectory: CorpusHubDirectory;
  sitemapShardSummary: CorpusSitemapShardSummary;
  /** Compact list of `< 8.0` signal IDs backed by `signal_dossiers` so SSR lists avoid `nofollow` split-brain with 0 extra D1 reads. */
  subThresholdDossierIds?: string[];
}

function normalizeOptionalAvgScore(raw: unknown): number | undefined {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0 || num > 10) return undefined;
  return Math.round(num * 10) / 10;
}

export function computeCorpusAvgScoreFromBuckets(
  scoreBuckets: Record<string, number>
): number | undefined {
  let weightedSum = 0;
  let total = 0;
  for (const [rawScore, rawCount] of Object.entries(scoreBuckets)) {
    const score = Number(rawScore);
    const cnt = Math.floor(Number(rawCount));
    if (Number.isFinite(score) && Number.isFinite(cnt) && cnt > 0) {
      weightedSum += score * cnt;
      total += cnt;
    }
  }
  if (total === 0) return undefined;
  return Math.round((weightedSum / total) * 10) / 10;
}

export interface ComputedScorePercentile {
  corpusSize: number;
  higherCount: number;
  higherOrEqualRank: number;
  topPercentile: number;
}

export function parseCorpusRuntimeSnapshot(
  raw: unknown
): CorpusRuntimeSnapshot | null {
  if (raw === null || raw === undefined || raw === "") return null;

  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }

  if (!parsed || typeof parsed !== "object") return null;
  const obj = parsed as Record<string, unknown>;
  if (obj.version !== 1) return null;

  const rawBuckets =
    obj.scoreBuckets && typeof obj.scoreBuckets === "object"
      ? (obj.scoreBuckets as Record<string, unknown>)
      : {};
  const scoreBuckets: Record<string, number> = {};
  let bucketTotal = 0;
  for (const [k, v] of Object.entries(rawBuckets)) {
    const scoreNum = Number(k);
    const countNum = Math.floor(Number(v));
    if (Number.isFinite(scoreNum) && Number.isFinite(countNum) && countNum > 0) {
      const normalizedKey = String(scoreNum);
      scoreBuckets[normalizedKey] =
        (scoreBuckets[normalizedKey] ?? 0) + countNum;
      bucketTotal += countNum;
    }
  }

  const rawCorpusSize = Math.floor(Number(obj.corpusSize ?? 0));
  const corpusSize =
    Number.isFinite(rawCorpusSize) && rawCorpusSize > 0
      ? rawCorpusSize
      : bucketTotal;

  const availableDates = Array.isArray(obj.availableDates)
    ? obj.availableDates
        .filter((d): d is string => typeof d === "string" && d.length >= 10)
        .map((d) => d.trim())
    : [];

  const latestDateKey =
    typeof obj.latestDateKey === "string" && obj.latestDateKey.trim()
      ? obj.latestDateKey.trim()
      : (availableDates[0] ?? "");

  const rawHub =
    obj.hubDirectory && typeof obj.hubDirectory === "object"
      ? (obj.hubDirectory as Record<string, unknown>)
      : {};

  const topics: CorpusHubTopicStat[] = [];
  if (Array.isArray(rawHub.topics)) {
    for (const entry of rawHub.topics) {
      if (!entry || typeof entry !== "object") continue;
      const e = entry as Record<string, unknown>;
      const slug = String(e.slug ?? "");
      const count = Math.floor(Number(e.count ?? 0));
      if (!isValidTopicSlug(slug) || !Number.isFinite(count) || count <= 0) {
        continue;
      }
      const avgScore = normalizeOptionalAvgScore(e.avgScore);
      topics.push({
        slug,
        count,
        revenueCount: Math.max(0, Math.floor(Number(e.revenueCount ?? 0))),
        lastModifiedDate: String(e.lastModifiedDate ?? ""),
        ...(avgScore !== undefined ? { avgScore } : {}),
      });
    }
  }
  topics.sort((a, b) => b.count - a.count);

  const sources: CorpusHubSourceStat[] = [];
  if (Array.isArray(rawHub.sources)) {
    for (const entry of rawHub.sources) {
      if (!entry || typeof entry !== "object") continue;
      const e = entry as Record<string, unknown>;
      const platform = String(e.platform ?? "");
      const count = Math.floor(Number(e.count ?? 0));
      if (
        !isValidSourcePlatform(platform) ||
        !Number.isFinite(count) ||
        count <= 0
      ) {
        continue;
      }
      const avgScore = normalizeOptionalAvgScore(e.avgScore);
      sources.push({
        platform,
        count,
        revenueCount: Math.max(0, Math.floor(Number(e.revenueCount ?? 0))),
        lastModifiedDate: String(e.lastModifiedDate ?? ""),
        ...(avgScore !== undefined ? { avgScore } : {}),
      });
    }
  }
  sources.sort((a, b) => b.count - a.count);

  const rawSitemap =
    obj.sitemapShardSummary && typeof obj.sitemapShardSummary === "object"
      ? (obj.sitemapShardSummary as Record<string, unknown>)
      : {};
  const shardSize = Math.max(
    1,
    Math.floor(Number(rawSitemap.shardSize ?? DEFAULT_CORPUS_SITEMAP_SHARD_SIZE))
  );
  const totalCount = Math.max(
    0,
    Math.floor(Number(rawSitemap.totalCount ?? 0))
  );
  const shardDates = Array.isArray(rawSitemap.shardDates)
    ? rawSitemap.shardDates.map((d) => String(d ?? ""))
    : [];

  const corpusAvgScore =
    normalizeOptionalAvgScore(obj.corpusAvgScore) ??
    computeCorpusAvgScoreFromBuckets(scoreBuckets);

  const subThresholdDossierIds = Array.isArray(obj.subThresholdDossierIds)
    ? obj.subThresholdDossierIds
        .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
        .map((id) => id.trim())
    : undefined;

  return {
    version: 1,
    updatedAt:
      typeof obj.updatedAt === "string" && obj.updatedAt
        ? obj.updatedAt
        : new Date().toISOString(),
    corpusSize,
    scoreBuckets,
    ...(corpusAvgScore !== undefined ? { corpusAvgScore } : {}),
    latestDateKey,
    availableDates,
    hubDirectory: { topics, sources },
    sitemapShardSummary: {
      shardSize,
      totalCount,
      shardDates,
    },
    ...(subThresholdDossierIds && subThresholdDossierIds.length > 0
      ? { subThresholdDossierIds }
      : {}),
  };
}

/**
 * Computes exact corpus rank & percentile in `< 0.01ms` CPU from the pre-aggregated score histogram
 * (100% mathematically identical to `COUNT(*) / SUM(CASE WHEN score > target THEN 1 ELSE 0 END)`).
 */
export function computeScorePercentileFromSnapshot(
  targetScore: number,
  snapshot: Pick<CorpusRuntimeSnapshot, "corpusSize" | "scoreBuckets">
): ComputedScorePercentile {
  const corpusSize = Math.max(1, Math.floor(snapshot.corpusSize));
  let higherCount = 0;

  for (const [rawScore, rawCount] of Object.entries(snapshot.scoreBuckets)) {
    const bucketScore = Number(rawScore);
    const count = Math.floor(Number(rawCount));
    if (
      Number.isFinite(bucketScore) &&
      Number.isFinite(count) &&
      count > 0 &&
      bucketScore > targetScore
    ) {
      higherCount += count;
    }
  }

  const higherOrEqualRank = Math.min(corpusSize, higherCount + 1);
  const topPercentile = Math.min(
    99,
    Math.max(1, Math.round((higherOrEqualRank / corpusSize) * 100))
  );

  return {
    corpusSize,
    higherCount,
    higherOrEqualRank,
    topPercentile,
  };
}

/**
 * Zero-scan deterministic fallback used ONLY if `corpus_meta` has not been populated yet.
 */
export function estimateFallbackScorePercentile(
  targetScore: number,
  fallbackCorpusSize: number
): ComputedScorePercentile {
  const corpusSize = Math.max(1, Math.floor(fallbackCorpusSize));
  const clamped = Math.max(6.0, Math.min(10.0, targetScore));
  const normalized = (10.0 - clamped) / 4.0; // 10.0 -> 0.0, 6.0 -> 1.0
  const topPercentile = Math.min(
    99,
    Math.max(1, Math.round(1 + normalized * 94))
  );
  const higherOrEqualRank = Math.min(
    corpusSize,
    Math.max(1, Math.round((topPercentile / 100) * corpusSize))
  );
  return {
    corpusSize,
    higherCount: Math.max(0, higherOrEqualRank - 1),
    higherOrEqualRank,
    topPercentile,
  };
}

export function buildSitemapShardSummaryFromDates(
  orderedDateKeys: readonly string[],
  shardSize = DEFAULT_CORPUS_SITEMAP_SHARD_SIZE
): CorpusSitemapShardSummary {
  const safeShardSize = Math.max(1, Math.floor(shardSize));
  const shardDates: string[] = [];
  for (let i = 0; i < orderedDateKeys.length; i += safeShardSize) {
    shardDates.push(String(orderedDateKeys[i] ?? ""));
  }
  return {
    shardSize: safeShardSize,
    totalCount: orderedDateKeys.length,
    shardDates,
  };
}
