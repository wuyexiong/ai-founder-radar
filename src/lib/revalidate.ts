import { timingSafeEqual } from "node:crypto";
import { isPlausibleArchiveDate, LOCALES } from "@/i18n/config";
import {
  isValidSourcePlatform,
  isValidTopicSlug,
  matchCanonicalTopics,
  type TopicMatchCandidate,
  type TopicSlug,
} from "@/lib/seo-taxonomy";
import { buildSignalSeoSlug } from "@/lib/utils";
import type { SourcePlatform } from "@/types/signal";

export const SIGNALS_CORPUS_CACHE_TAG = "signals-corpus";

export function isAuthorizedRevalidateToken(
  authHeader: string | null,
  expectedSecret: string | undefined
): boolean {
  const secret = expectedSecret?.trim();
  if (!secret || !authHeader) return false;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  const provided = match[1].trim();

  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(secret, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export interface TargetedHubSlugs {
  topics?: readonly string[];
  sources?: readonly string[];
}

export function collectTouchedHubSlugs(
  items: ReadonlyArray<TopicMatchCandidate> = []
): { topics: TopicSlug[]; sources: SourcePlatform[] } {
  const topics = new Set<TopicSlug>();
  const sources = new Set<SourcePlatform>();

  for (const item of items) {
    if (isValidSourcePlatform(item.sourcePlatform)) {
      sources.add(item.sourcePlatform);
    }
    for (const slug of matchCanonicalTopics(item)) {
      topics.add(slug);
    }
  }

  return {
    topics: Array.from(topics),
    sources: Array.from(sources),
  };
}

export function collectRevalidatePaths(
  dateKey?: string | null,
  previousDateKey?: string | null,
  hubTargets?: TargetedHubSlugs
): string[] {
  const paths = new Set<string>([
    "/sitemap.xml",
    "/sitemaps/core.xml",
    "/sitemaps/hubs.xml",
    "/sitemaps/daily.xml",
    "/sitemaps/signals-0.xml",
    "/llms.txt",
    "/llms-full.txt",
  ]);

  const validTopics = (hubTargets?.topics ?? []).filter((t): t is TopicSlug =>
    isValidTopicSlug(t)
  );
  const validSources = (hubTargets?.sources ?? []).filter(
    (s): s is SourcePlatform => isValidSourcePlatform(s)
  );

  for (const loc of LOCALES) {
    paths.add(`/${loc}`);
    paths.add(`/${loc}/feed.xml`);
    paths.add(`/${loc}/llms.txt`);
    paths.add(`/${loc}/llms-full.txt`);
    if (isPlausibleArchiveDate(dateKey)) {
      paths.add(`/${loc}/daily/${dateKey}`);
    }
    if (isPlausibleArchiveDate(previousDateKey)) {
      paths.add(`/${loc}/daily/${previousDateKey}`);
    }
    for (const slug of validTopics) {
      paths.add(`/${loc}/topic/${slug}`);
    }
    for (const platform of validSources) {
      paths.add(`/${loc}/source/${platform}`);
    }
  }

  return Array.from(paths);
}

export function buildIndexNowUrlList(params: {
  siteUrl: string;
  dateKey: string;
  items?: ReadonlyArray<
    TopicMatchCandidate & {
      id?: string;
      slug?: string;
      score?: number;
      metricsBadge?: string;
    }
  >;
}): string[] {
  const base = params.siteUrl.trim().replace(/\/$/, "");
  const urls = new Set<string>();

  const matchedTopics = new Set<TopicSlug>();
  const matchedSources = new Set<SourcePlatform>();
  const signalSlugs = new Set<string>();

  for (const item of params.items ?? []) {
    if (isValidSourcePlatform(item.sourcePlatform)) {
      matchedSources.add(item.sourcePlatform);
    }
    for (const slug of matchCanonicalTopics(item)) {
      matchedTopics.add(slug);
    }
    if (
      item.id &&
      /^sig-[a-zA-Z0-9_-]{2,80}$/.test(item.id) &&
      (item.score === undefined || item.score >= 7.5) &&
      signalSlugs.size < 30
    ) {
      const seoSlug = buildSignalSeoSlug({
        id: item.id,
        slug: item.slug,
        enTitle: item.translations?.en?.title,
        titleOrig: item.titleOrig,
        metricsBadge:
          item.translations?.en?.metricsBadge ?? item.metricsBadge,
      });
      signalSlugs.add(seoSlug);
    }
  }

  for (const loc of LOCALES) {
    urls.add(`${base}/${loc}`);
    if (isPlausibleArchiveDate(params.dateKey)) {
      urls.add(`${base}/${loc}/daily/${params.dateKey}`);
    }
    for (const slug of matchedTopics) {
      urls.add(`${base}/${loc}/topic/${slug}`);
    }
    for (const platform of matchedSources) {
      urls.add(`${base}/${loc}/source/${platform}`);
    }
    for (const sigSlug of signalSlugs) {
      urls.add(`${base}/${loc}/signal/${encodeURIComponent(sigSlug)}`);
    }
  }

  return Array.from(urls);
}
