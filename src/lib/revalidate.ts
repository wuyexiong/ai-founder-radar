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
  dateKeys?: readonly string[];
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
  const validExtraDates = (hubTargets?.dateKeys ?? [])
    .filter((d): d is string => isPlausibleArchiveDate(d))
    .slice(0, 30);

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
    for (const extraDate of validExtraDates) {
      paths.add(`/${loc}/daily/${extraDate}`);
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

export interface EdgeWarmupItemCandidate extends TopicMatchCandidate {
  id?: string;
  slug?: string;
  score?: number;
  metricsBadge?: string;
}

export interface BuildEdgeWarmupUrlsParams {
  siteUrl: string;
  dateKey?: string | null;
  hubTargets?: TargetedHubSlugs;
  items?: ReadonlyArray<EdgeWarmupItemCandidate>;
  maxTopSignals?: number;
  maxUrls?: number;
}

/**
 * 构建发刊后的分级边缘缓存预热 URL 清单（按核心流量与抓取优先级排序，并严格限制总请求数）：
 * 1. 4 语种首页
 * 2. 4 语种当日归档
 * 3. 本次受影响的 Topic / Source Hub
 * 4. Sitemap 索引与 4 个分片、`/llms.txt`、4 语种 RSS Feed
 * 5. 今日高分信号详情页（按 `score` 降序取前 N 条，优先覆盖 `en`/`zh` 再覆盖 `zh-TW`/`ja`）
 */
export function buildEdgeWarmupUrls(
  params: BuildEdgeWarmupUrlsParams
): string[] {
  const base = params.siteUrl.trim().replace(/\/$/, "");
  if (!base.startsWith("http://") && !base.startsWith("https://")) {
    return [];
  }

  const maxTopSignals = Math.max(0, Math.floor(params.maxTopSignals ?? 16));
  const maxUrls = Math.max(1, Math.floor(params.maxUrls ?? 160));
  const urls: string[] = [];
  const seen = new Set<string>();
  const addUrl = (url: string) => {
    if (urls.length >= maxUrls || seen.has(url)) return;
    seen.add(url);
    urls.push(url);
  };

  // 1. 4 语种首页
  for (const loc of LOCALES) {
    addUrl(`${base}/${loc}`);
  }

  // 2. 4 语种当日归档
  if (isPlausibleArchiveDate(params.dateKey)) {
    for (const loc of LOCALES) {
      addUrl(`${base}/${loc}/daily/${params.dateKey}`);
    }
  }

  // 3. 本次受影响的 Topic / Source Hub
  const validTopics = (params.hubTargets?.topics ?? []).filter((t): t is TopicSlug =>
    isValidTopicSlug(t)
  );
  const validSources = (params.hubTargets?.sources ?? []).filter(
    (s): s is SourcePlatform => isValidSourcePlatform(s)
  );
  for (const slug of validTopics) {
    for (const loc of LOCALES) {
      addUrl(`${base}/${loc}/topic/${slug}`);
    }
  }
  for (const platform of validSources) {
    for (const loc of LOCALES) {
      addUrl(`${base}/${loc}/source/${platform}`);
    }
  }

  // 4. Sitemaps + llms.txt + 4 语种 Feed
  for (const path of [
    "/sitemap.xml",
    "/sitemaps/core.xml",
    "/sitemaps/hubs.xml",
    "/sitemaps/daily.xml",
    "/sitemaps/signals-0.xml",
    "/llms.txt",
  ]) {
    addUrl(`${base}${path}`);
  }
  for (const loc of LOCALES) {
    addUrl(`${base}/${loc}/feed.xml`);
  }

  // 5. 今日高分信号详情页（优先 en / zh，再 zh-TW / ja）
  if (maxTopSignals > 0 && params.items && params.items.length > 0) {
    const validTopSignals = params.items
      .filter(
        (item): item is EdgeWarmupItemCandidate & { id: string } =>
          Boolean(item.id && /^sig-[a-zA-Z0-9_-]{2,80}$/.test(item.id))
      )
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
      .slice(0, maxTopSignals);

    const slugs = validTopSignals.map((item) =>
      buildSignalSeoSlug({
        id: item.id,
        slug: item.slug,
        enTitle: item.translations?.en?.title,
        titleOrig: item.titleOrig,
        metricsBadge: item.translations?.en?.metricsBadge ?? item.metricsBadge,
      })
    );

    for (const loc of ["en", "zh"] as const) {
      for (const sigSlug of slugs) {
        addUrl(`${base}/${loc}/signal/${encodeURIComponent(sigSlug)}`);
      }
    }
    for (const loc of ["zh-TW", "ja"] as const) {
      for (const sigSlug of slugs) {
        addUrl(`${base}/${loc}/signal/${encodeURIComponent(sigSlug)}`);
      }
    }
  }

  return urls;
}

export interface EdgeWarmupResult {
  attempted: number;
  succeeded: number;
  failed: number;
  skippedByBudget: number;
  elapsedMs: number;
}

export async function warmEdgeCacheUrls(params: {
  urls: readonly string[];
  concurrency?: number;
  requestTimeoutMs?: number;
  totalBudgetMs?: number;
  delayBetweenRequestsMs?: number;
  fetchImpl?: typeof globalThis.fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<EdgeWarmupResult> {
  const nowFn = params.now ?? (() => Date.now());
  const startedAt = nowFn();
  const cleanUrls = params.urls.filter(
    (u) => u.startsWith("http://") || u.startsWith("https://")
  );
  if (cleanUrls.length === 0) {
    return {
      attempted: 0,
      succeeded: 0,
      failed: 0,
      skippedByBudget: 0,
      elapsedMs: 0,
    };
  }

  const concurrency = Math.max(
    1,
    Math.min(2, Math.floor(params.concurrency ?? 2), cleanUrls.length)
  );
  const requestTimeoutMs = Math.max(1_000, params.requestTimeoutMs ?? 12_000);
  const totalBudgetMs = Math.max(1_000, params.totalBudgetMs ?? 90_000);
  const delayMs = Math.max(0, params.delayBetweenRequestsMs ?? 120);
  const fetchImpl = params.fetchImpl ?? globalThis.fetch;
  const sleepFn =
    params.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));

  let nextIdx = 0;
  let attempted = 0;
  let succeeded = 0;
  let failed = 0;

  const runWorker = async () => {
    while (true) {
      if (nowFn() - startedAt >= totalBudgetMs) {
        return;
      }
      const idx = nextIdx;
      if (idx >= cleanUrls.length) return;
      nextIdx += 1;

      const targetUrl = cleanUrls[idx]!;
      attempted += 1;
      try {
        const res = await fetchImpl(targetUrl, {
          method: "GET",
          headers: { "User-Agent": "AIFounderRadar-EdgeWarmer/1.0" },
          signal: AbortSignal.timeout(requestTimeoutMs),
        });
        await res.arrayBuffer().catch(() => undefined);
        if (res.ok) {
          succeeded += 1;
        } else {
          failed += 1;
        }
      } catch {
        failed += 1;
      }

      if (delayMs > 0 && nextIdx < cleanUrls.length && nowFn() - startedAt < totalBudgetMs) {
        await sleepFn(delayMs);
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => runWorker()));

  const skippedByBudget = Math.max(0, cleanUrls.length - nextIdx);
  return {
    attempted,
    succeeded,
    failed,
    skippedByBudget,
    elapsedMs: Math.max(0, nowFn() - startedAt),
  };
}
