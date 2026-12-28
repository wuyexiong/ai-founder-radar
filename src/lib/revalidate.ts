import { isPlausibleArchiveDate, LOCALES } from "@/i18n/config";
import { isValidIsoWeekKey } from "@/lib/revenue-report";
import { INDEXABLE_SIGNAL_MIN_SCORE } from "@/lib/seo";
import {
  isValidSourcePlatform,
  matchCanonicalTopics,
  SOURCE_PLATFORMS,
  TOPIC_SLUGS,
  type TopicMatchCandidate,
  type TopicSlug,
} from "@/lib/seo-taxonomy";
import { buildSignalSeoSlug } from "@/lib/utils";
import type { SourcePlatform } from "@/types/signal";

export const SIGNALS_CORPUS_CACHE_TAG = "signals-corpus";

const textEncoder = new TextEncoder();

interface SubtleCryptoWithTimingSafeEqual extends SubtleCrypto {
  timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean;
}

/**
 * Cross-runtime constant-time Bearer token check:
 * 1. Hashes both `provided` and `expectedSecret` via Web Crypto `SHA-256` to fixed 32-byte digests
 *    (eliminating secret-length timing side-channels on unequal-length inputs);
 * 2. Uses `crypto.subtle.timingSafeEqual` natively on Cloudflare `workerd`, falling back to a
 *    fixed 32-byte bitwise XOR accumulator in Node 24 unit tests (zero `node:crypto` / `Buffer`).
 */
export async function isAuthorizedRevalidateToken(
  authHeader: string | null | undefined,
  expectedSecret: string | undefined
): Promise<boolean> {
  const secret = expectedSecret?.trim();
  if (!secret || !authHeader) return false;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1]) return false;
  const provided = match[1].trim();
  if (!provided) return false;

  const [providedBuf, expectedBuf] = await Promise.all([
    crypto.subtle.digest("SHA-256", textEncoder.encode(provided)),
    crypto.subtle.digest("SHA-256", textEncoder.encode(secret)),
  ]);

  const a = new Uint8Array(providedBuf);
  const b = new Uint8Array(expectedBuf);
  if (a.byteLength !== 32 || b.byteLength !== 32) return false;

  const subtle = crypto.subtle as SubtleCryptoWithTimingSafeEqual;
  if (typeof subtle.timingSafeEqual === "function") {
    return subtle.timingSafeEqual(a, b);
  }

  let diff = 0;
  for (let i = 0; i < 32; i += 1) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

export interface TargetedHubSlugs {
  topics?: readonly string[];
  sources?: readonly string[];
  dateKeys?: readonly string[];
  signalShardCount?: number;
  weeklyReportKeys?: readonly string[];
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

/**
 * Collects ONLY genuinely dynamic Worker-served paths for `caches.default` and daily Cloudflare Zone Purge:
 * - Excludes ALL Astro SSG Static Assets (`/[locale]`, `/[locale]/about`, `/[locale]/privacy`,
 *   `/[locale]/topic/*`, `/[locale]/source/*`, `/sitemap.xml`, `/sitemaps/*.xml`, `/llms*.txt`,
 *   `/[locale]/llms*.txt`, `/[locale]/feed.xml`), which update atomically on `wrangler deploy`;
 * - Dedicates 100% of `/api/revalidate`'s 45-subrequest cap and Cloudflare Zone Purge budget
 *   to dynamic `/[locale]/daily/[date]` archives.
 */
export function collectDynamicRevalidatePaths(
  dateKey?: string | null,
  previousDateKey?: string | null,
  options?: TargetedHubSlugs
): string[] {
  const paths = new Set<string>();

  const validExtraDates = (options?.dateKeys ?? [])
    .filter((d): d is string => isPlausibleArchiveDate(d))
    .slice(0, 30);
  const validWeekKeys = (options?.weeklyReportKeys ?? [])
    .filter((w): w is string => isValidIsoWeekKey(w))
    .slice(0, 8);

  for (const loc of LOCALES) {
    if (isPlausibleArchiveDate(dateKey)) {
      paths.add(`/${loc}/daily/${dateKey}`);
    }
    if (isPlausibleArchiveDate(previousDateKey)) {
      paths.add(`/${loc}/daily/${previousDateKey}`);
    }
    for (const extraDate of validExtraDates) {
      paths.add(`/${loc}/daily/${extraDate}`);
    }
    for (const weekKey of validWeekKeys) {
      paths.add(`/${loc}/reports/weekly-revenue/${weekKey}`);
      paths.add(`/${loc}/reports/weekly-revenue/${weekKey}.md`);
    }
  }

  return Array.from(paths);
}

/**
 * Alias preserved for callers expecting `collectRevalidatePaths` — returns dynamic Worker-cached paths.
 */
export const collectRevalidatePaths = collectDynamicRevalidatePaths;

/**
 * One-time cutover purge helper: returns all 4 localized homepages + 80 canonical Topic/Source Hub paths
 * to clear legacy `s-maxage=43200` Worker HTML responses from Cloudflare's outer CDN on cutover day.
 */
export function collectStaticCutoverPurgePaths(): string[] {
  const paths: string[] = [];
  for (const loc of LOCALES) {
    paths.push(`/${loc}`);
    for (const slug of TOPIC_SLUGS) {
      paths.push(`/${loc}/topic/${slug}`);
    }
    for (const platform of SOURCE_PLATFORMS) {
      paths.push(`/${loc}/source/${platform}`);
    }
  }
  return paths;
}

/**
 * Static hot-page, doc, sitemap, and GEO feed paths purged on web-only code deploys (`deploy-web.yml`),
 * ensuring outer CDN nodes immediately serve updated Astro SSG HTML, asset hashes, sitemaps & llms*.txt.
 */
export function collectWebDeployStaticPurgePaths(options?: {
  signalShardCount?: number;
}): string[] {
  const shardCount = Math.max(
    1,
    Math.min(5, Math.floor(options?.signalShardCount ?? 5))
  );
  const paths = new Set<string>(collectStaticCutoverPurgePaths());
  paths.add("/sitemap.xml");
  paths.add("/sitemaps/core.xml");
  paths.add("/sitemaps/hubs.xml");
  paths.add("/sitemaps/daily.xml");
  paths.add("/sitemaps/reports.xml");
  for (let idx = 0; idx < shardCount; idx += 1) {
    paths.add(`/sitemaps/signals-${idx}.xml`);
  }
  paths.add("/llms.txt");
  paths.add("/llms-full.txt");
  for (const loc of LOCALES) {
    paths.add(`/${loc}/about`);
    paths.add(`/${loc}/privacy`);
    paths.add(`/${loc}/submit`);
    paths.add(`/${loc}/reports/weekly-revenue`);
    paths.add(`/${loc}/reports/weekly-revenue.md`);
    paths.add(`/${loc}/llms.txt`);
    paths.add(`/${loc}/llms-full.txt`);
    paths.add(`/${loc}/feed.xml`);
    paths.add(`/${loc}/home-signals.json`);
  }
  return Array.from(paths);
}

/**
 * Expands canonical signal slugs into 4-locale HTML + explicit `.md` Twin paths
 * (including `/md/:locale/signal/:slug`) for targeted Cloudflare Zone Purge.
 */
export function collectSignalDetailPurgePaths(
  signalSlugs: readonly string[],
  maxSignals = 30
): string[] {
  const paths: string[] = [];
  const seen = new Set<string>();
  const cap = Math.max(0, Math.floor(maxSignals));

  for (const raw of signalSlugs) {
    if (seen.size >= cap) break;
    const clean = raw.trim().replace(/^\/+|\/+$/g, "");
    if (!clean || !/sig-[a-zA-Z0-9_-]{2,80}$/.test(clean)) continue;
    if (seen.has(clean)) continue;
    seen.add(clean);
    const encoded = encodeURIComponent(clean);
    for (const loc of LOCALES) {
      paths.push(`/${loc}/signal/${encoded}`);
      paths.push(`/${loc}/signal/${encoded}.md`);
      paths.push(`/md/${loc}/signal/${encoded}`);
    }
  }

  return paths;
}

/**
 * IndexNow search engine notification list:
 * Retains 4 localized SSG homepages, today's archive, touched Topic/Source Hubs,
 * newly published weekly reports, top daily signals, and newly enriched dossier signals.
 */
export function buildIndexNowUrlList(params: {
  siteUrl: string;
  dateKey: string;
  weeklyReportKeys?: readonly string[];
  extraSignalSlugs?: readonly string[];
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

  const sortedItems = [...(params.items ?? [])].sort(
    (a, b) => (b.score ?? 0) - (a.score ?? 0)
  );
  for (const item of sortedItems) {
    if (isValidSourcePlatform(item.sourcePlatform)) {
      matchedSources.add(item.sourcePlatform);
    }
    for (const slug of matchCanonicalTopics(item)) {
      matchedTopics.add(slug);
    }
    if (
      item.id &&
      /^sig-[a-zA-Z0-9_-]{2,80}$/.test(item.id) &&
      (item.score === undefined || item.score >= INDEXABLE_SIGNAL_MIN_SCORE) &&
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

  for (const extra of params.extraSignalSlugs ?? []) {
    if (signalSlugs.size >= 45) break;
    const clean = extra.trim();
    if (clean && /sig-[a-zA-Z0-9_-]{2,80}$/.test(clean)) {
      signalSlugs.add(clean);
    }
  }

  const validWeeks = (params.weeklyReportKeys ?? []).filter((w) =>
    isValidIsoWeekKey(w)
  );

  for (const loc of LOCALES) {
    urls.add(`${base}/${loc}`);
    if (isPlausibleArchiveDate(params.dateKey)) {
      urls.add(`${base}/${loc}/daily/${params.dateKey}`);
    }
    if (validWeeks.length > 0) {
      urls.add(`${base}/${loc}/reports/weekly-revenue`);
      for (const weekKey of validWeeks) {
        urls.add(`${base}/${loc}/reports/weekly-revenue/${weekKey}`);
      }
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
  signalShardCount?: number;
  maxTopSignals?: number;
  maxUrls?: number;
}

/**
 * Post-deploy dynamic edge cache warmup URL builder:
 * Strictly excludes 0ms Static Assets (`/[locale]` homepages, Topic/Source Hubs, staticized sitemaps,
 * `llms*.txt`, and RSS feeds), dedicating 100% of warmup budget to dynamic `/[locale]/daily/[date]`
 * and today's top `/[locale]/signal/[id]` SSR pages.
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

  // 1. 4-locale dynamic daily archive
  if (isPlausibleArchiveDate(params.dateKey)) {
    for (const loc of LOCALES) {
      addUrl(`${base}/${loc}/daily/${params.dateKey}`);
    }
  }

  // 2. Today's top indexable signal detail pages (prioritize en / zh, then zh-TW / ja)
  if (maxTopSignals > 0 && params.items && params.items.length > 0) {
    const allValidSignals = params.items
      .filter(
        (item): item is EdgeWarmupItemCandidate & { id: string } =>
          Boolean(item.id && /^sig-[a-zA-Z0-9_-]{2,80}$/.test(item.id))
      )
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    const indexableTopSignals = allValidSignals.filter(
      (item) =>
        item.score === undefined || item.score >= INDEXABLE_SIGNAL_MIN_SCORE
    );
    const validTopSignals = (
      indexableTopSignals.length > 0 ? indexableTopSignals : allValidSignals
    ).slice(0, maxTopSignals);

    const toWarmupSlug = (item: EdgeWarmupItemCandidate & { id: string }) =>
      buildSignalSeoSlug({
        id: item.id,
        slug: item.slug,
        enTitle: item.translations?.en?.title,
        titleOrig: item.titleOrig,
        metricsBadge: item.translations?.en?.metricsBadge ?? item.metricsBadge,
      });
    const slugs = validTopSignals.map(toWarmupSlug);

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
    // Also warm top 10 explicit Markdown Twins (.md) for indexable EN & ZH dossiers so AI agents hit warm PoP caches
    const topMdSlugs = indexableTopSignals
      .slice(0, Math.min(10, maxTopSignals))
      .map(toWarmupSlug);
    for (const loc of ["en", "zh"] as const) {
      for (const sigSlug of topMdSlugs) {
        addUrl(`${base}/${loc}/signal/${encodeURIComponent(sigSlug)}.md`);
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
          headers: { "User-Agent": "AIFounderRadar-EdgeWarmer/2.0" },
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

      if (
        delayMs > 0 &&
        nextIdx < cleanUrls.length &&
        nowFn() - startedAt < totalBudgetMs
      ) {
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
