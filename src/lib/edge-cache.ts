import { resolveEnvString } from "@/db/d1";
import {
  DEFAULT_LOCALE,
  isPlausibleArchiveDate,
  isRecentOrNearFutureArchiveDate,
  isValidLocale,
} from "@/i18n/config";
import { isValidIsoWeekKey } from "@/lib/revenue-report/iso-week-and-parser";
import {
  isValidSourcePlatform,
  isValidTopicSlug,
} from "@/lib/seo-taxonomy/types";
import { extractCanonicalSignalId } from "@/lib/utils";

export const EDGE_TTL_30_DAYS =
  "public, max-age=3600, s-maxage=2592000, stale-while-revalidate=2592000";
export const EDGE_TTL_12_HOURS =
  "public, max-age=300, s-maxage=43200, stale-while-revalidate=86400";
export const EDGE_TTL_SEARCH =
  "public, max-age=60, s-maxage=60, stale-while-revalidate=300";
export const EDGE_TTL_FAST_404 =
  "public, max-age=300, s-maxage=3600";
export const EDGE_TTL_RECENT_ARCHIVE_404 =
  "public, max-age=60, s-maxage=180";
export const EDGE_TTL_EXPIRED_ASSET_404 =
  "public, max-age=60, s-maxage=60";
export const EDGE_VARIANT_CLIENT_CACHE_CONTROL = "private, no-cache";
export const EDGE_VARIANT_CDN_CACHE_CONTROL = "no-store";
export const EDGE_VARIANT_VARY = "Accept, Accept-Encoding";

const SEARCH_CACHE_VALID_CATEGORIES = new Set([
  "launch",
  "revenue",
  "pain_point",
  "ai_trend",
]);
const SEARCH_CACHE_DEFAULT_LIMIT = 24;
const SEARCH_CACHE_MAX_LIMIT = 30;

function safeDecodePathSegment(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  try {
    return decodeURIComponent(raw);
  } catch {
    return undefined;
  }
}

function parseAcceptQuality(params: readonly string[]): number {
  for (const rawParam of params) {
    const trimmed = rawParam.trim();
    if (!trimmed.startsWith("q=")) continue;
    const val = Number.parseFloat(trimmed.slice(2));
    if (!Number.isFinite(val)) return 0;
    return Math.max(0, Math.min(1, val));
  }
  return 1;
}

export function prefersMarkdownOverHtml(acceptHeader: string | null): boolean {
  if (!acceptHeader) return false;
  const lower = acceptHeader.toLowerCase();
  if (!lower.includes("text/markdown")) return false;

  let bestMdQ = -1;
  let bestMdIdx = Number.POSITIVE_INFINITY;
  let bestHtmlQ = -1;
  let bestHtmlIdx = Number.POSITIVE_INFINITY;

  const parts = lower.split(",");
  for (let i = 0; i < parts.length; i += 1) {
    const segments = parts[i]!.split(";");
    const mediaType = segments[0]?.trim();
    if (!mediaType) continue;
    if (mediaType === "text/markdown") {
      const q = parseAcceptQuality(segments.slice(1));
      if (q > bestMdQ) {
        bestMdQ = q;
        bestMdIdx = i;
      }
    } else if (mediaType === "text/html") {
      const q = parseAcceptQuality(segments.slice(1));
      if (q > bestHtmlQ) {
        bestHtmlQ = q;
        bestHtmlIdx = i;
      }
    }
  }

  if (bestMdQ <= 0) return false;
  if (bestHtmlQ <= 0) return true;
  if (bestMdQ !== bestHtmlQ) return bestMdQ > bestHtmlQ;
  return bestMdIdx < bestHtmlIdx;
}

export interface EdgeCacheLike {
  match(request: Request | string): Promise<Response | undefined>;
  put(request: Request | string, response: Response): Promise<void>;
  delete(request: Request | string): Promise<boolean>;
}

let testEdgeCacheOverride: EdgeCacheLike | null = null;

export function setEdgeCacheForTests(cache: EdgeCacheLike | null): void {
  testEdgeCacheOverride = cache;
}

export function getDefaultEdgeCache(): EdgeCacheLike | null {
  if (testEdgeCacheOverride) return testEdgeCacheOverride;
  const g = globalThis as unknown as {
    caches?: { default?: EdgeCacheLike };
  };
  return g.caches?.default ?? null;
}

export interface EdgeCachePolicy {
  cacheable: boolean;
  cacheControl: string;
  notFoundCacheControl?: string;
  clientCacheControl?: string;
  cdnCacheControl?: string;
  vary?: string;
  isHeaderNegotiatedVariant?: boolean;
  cacheKeyRequest?: Request;
}

/**
 * Resolves standard `Cache-Control` / `CDN-Cache-Control` policy and normalized `caches.default` key
 * for public GET routes:
 * - Strips marketing attribution params (`?utm_source=...`) from the cache key;
 * - Isolates `Accept: text/markdown` content negotiation via `?__afr_rep=md` internally while
 *   issuing `private, no-cache` + `CDN-Cache-Control: no-store` + `Vary: Accept, Accept-Encoding` externally
 *   to prevent outer free-tier CDN cross-representation poisoning.
 */
export function resolveEdgeCachePolicy(request: Request): EdgeCachePolicy {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return { cacheable: false, cacheControl: "no-store" };
  }

  const url = new URL(request.url);
  const { pathname } = url;

  // 1. Public FTS5 search API: normalize/validate query params and cache for 60s
  if (pathname === "/api/signals/search") {
    const normQ = (url.searchParams.get("q") ?? "")
      .trim()
      .toLowerCase()
      .slice(0, 64);
    if (normQ.length < 2) {
      return { cacheable: false, cacheControl: EDGE_TTL_SEARCH };
    }
    const keyUrl = new URL(url.origin + pathname);
    keyUrl.searchParams.set("q", normQ);

    const rawLocale = url.searchParams.get("locale")?.trim();
    keyUrl.searchParams.set(
      "locale",
      isValidLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE
    );

    const rawCategory = url.searchParams.get("category")?.trim().toLowerCase();
    if (rawCategory && SEARCH_CACHE_VALID_CATEGORIES.has(rawCategory)) {
      keyUrl.searchParams.set("category", rawCategory);
    }

    const rawPlatform = url.searchParams.get("platform")?.trim().toLowerCase();
    if (rawPlatform && isValidSourcePlatform(rawPlatform)) {
      keyUrl.searchParams.set("platform", rawPlatform);
    }

    const rawLimit = url.searchParams.get("limit")?.trim();
    const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : Number.NaN;
    const normalizedLimit = Number.isFinite(parsedLimit)
      ? Math.min(SEARCH_CACHE_MAX_LIMIT, Math.max(1, parsedLimit))
      : SEARCH_CACHE_DEFAULT_LIMIT;
    if (normalizedLimit !== SEARCH_CACHE_DEFAULT_LIMIT) {
      keyUrl.searchParams.set("limit", String(normalizedLimit));
    }

    return {
      cacheable: true,
      cacheControl: EDGE_TTL_SEARCH,
      clientCacheControl: EDGE_TTL_SEARCH,
      cdnCacheControl: EDGE_TTL_SEARCH,
      isHeaderNegotiatedVariant: false,
      cacheKeyRequest: new Request(keyUrl.toString(), { method: "GET" }),
    };
  }

  // All other /api/* endpoints are strictly uncached
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return { cacheable: false, cacheControl: "no-store" };
  }

  // Root & unprefixed locale-negotiated 307 redirects vary on Cookie + Accept-Language
  if (
    pathname === "/" ||
    pathname === "/feed.xml" ||
    pathname === "/rss.xml" ||
    /^\/signal\/[^/]+\.md$/i.test(pathname)
  ) {
    return { cacheable: false, cacheControl: "private, no-store" };
  }

  const buildKey = (rep: "html" | "md" = "html", overridePath?: string) => {
    const keyUrl = new URL(url.origin + (overridePath ?? pathname));
    if (rep !== "html") {
      keyUrl.searchParams.set("__afr_rep", rep);
    }
    return new Request(keyUrl.toString(), { method: "GET" });
  };

  const makePublicPolicy = (
    ttl: string,
    rep: "html" | "md" = "html",
    isHeaderVariant = false,
    options?: {
      vary?: string;
      cacheKeyPath?: string;
      notFoundCacheControl?: string;
    }
  ): EdgeCachePolicy => ({
    cacheable: true,
    cacheControl: ttl,
    ...(options?.notFoundCacheControl
      ? { notFoundCacheControl: options.notFoundCacheControl }
      : {}),
    clientCacheControl: isHeaderVariant
      ? EDGE_VARIANT_CLIENT_CACHE_CONTROL
      : ttl,
    cdnCacheControl: isHeaderVariant ? EDGE_VARIANT_CDN_CACHE_CONTROL : ttl,
    ...(options?.vary || isHeaderVariant
      ? { vary: options?.vary ?? EDGE_VARIANT_VARY }
      : {}),
    isHeaderNegotiatedVariant: isHeaderVariant,
    cacheKeyRequest: buildKey(rep, options?.cacheKeyPath),
  });

  // 2. 12-hour index layer: Sitemap / Root llms*.txt
  if (
    pathname === "/sitemap.xml" ||
    pathname.startsWith("/sitemaps/") ||
    pathname === "/llms.txt" ||
    pathname === "/llms-full.txt"
  ) {
    return makePublicPolicy(EDGE_TTL_12_HOURS, "html", false);
  }

  // 3. 30-day immutable/archival layer: explicit Markdown routes & deduplicated OG brand cards
  if (pathname.startsWith("/md/")) {
    const mdSegs = pathname.split("/").filter(Boolean);
    const mdLoc = mdSegs[1];
    const mdKind = mdSegs[2];
    const mdDecoded = safeDecodePathSegment(mdSegs[3])?.replace(/\.md$/i, "");
    const normalizedMdPath =
      isValidLocale(mdLoc) && mdKind && mdDecoded
        ? `/md/${mdLoc}/${mdKind}/${encodeURIComponent(mdDecoded)}`
        : pathname;
    if (mdKind === "topic" || mdKind === "source") {
      return makePublicPolicy(EDGE_TTL_12_HOURS, "html", false, {
        cacheKeyPath: normalizedMdPath,
      });
    }
    return makePublicPolicy(EDGE_TTL_30_DAYS, "html", false, {
      cacheKeyPath: normalizedMdPath,
    });
  }
  if (pathname === "/opengraph-image") {
    return makePublicPolicy(EDGE_TTL_30_DAYS, "html", false, {
      cacheKeyPath: "/opengraph-image",
    });
  }
  if (pathname.startsWith("/og/")) {
    const ogSegments = pathname.split("/").filter(Boolean);
    const ogLocale = ogSegments[1];
    // Every validated `/og/:locale/...` path streams the same static brand PNG (`/og-card-:locale.png`),
    // so collapse thousands of per-slug cache keys down to 1 locale key in `caches.default`.
    return makePublicPolicy(EDGE_TTL_30_DAYS, "html", false, {
      cacheKeyPath: isValidLocale(ogLocale) ? `/og/${ogLocale}` : pathname,
    });
  }

  // Explicit .md suffix URL has its own unique path, safe for public CDN caching
  const mdTwinMatch = pathname.match(/^\/([^/]+)\/signal\/([^/]+)\.md$/i);
  if (mdTwinMatch && isValidLocale(mdTwinMatch[1])) {
    const decodedSlug = safeDecodePathSegment(mdTwinMatch[2]);
    if (decodedSlug && extractCanonicalSignalId(decodedSlug)) {
      return makePublicPolicy(EDGE_TTL_30_DAYS, "md", false, {
        cacheKeyPath: `/${mdTwinMatch[1]}/signal/${encodeURIComponent(decodedSlug)}.md`,
      });
    }
  }

  const hubMdTwinMatch = pathname.match(
    /^\/([^/]+)\/(topic|source)\/([^/]+)\.md$/i
  );
  if (hubMdTwinMatch && isValidLocale(hubMdTwinMatch[1])) {
    const kindLower = hubMdTwinMatch[2]?.toLowerCase();
    const decodedHub = safeDecodePathSegment(hubMdTwinMatch[3]);
    if (
      decodedHub &&
      (kindLower === "topic"
        ? isValidTopicSlug(decodedHub)
        : isValidSourcePlatform(decodedHub))
    ) {
      return makePublicPolicy(EDGE_TTL_12_HOURS, "md", false, {
        cacheKeyPath: `/${hubMdTwinMatch[1]}/${kindLower}/${decodedHub}.md`,
      });
    }
  }

  const weeklyMdTwinMatch = pathname.match(
    /^\/([^/]+)\/reports\/weekly-revenue\/([^/]+)\.md$/i
  );
  if (weeklyMdTwinMatch && isValidLocale(weeklyMdTwinMatch[1])) {
    const decodedWeek = safeDecodePathSegment(weeklyMdTwinMatch[2]);
    if (decodedWeek && isValidIsoWeekKey(decodedWeek)) {
      return makePublicPolicy(EDGE_TTL_30_DAYS, "md", false, {
        cacheKeyPath: `/${weeklyMdTwinMatch[1]}/reports/weekly-revenue/${decodedWeek}.md`,
        notFoundCacheControl: EDGE_TTL_FAST_404,
      });
    }
  }

  const segments = pathname.split("/").filter(Boolean);
  const first = segments[0];
  if (!first || !isValidLocale(first)) {
    return { cacheable: false, cacheControl: "no-store" };
  }

  // /[locale] homepage is served by Static Assets in prod; legacy ?date= is never cached
  if (segments.length === 1) {
    if (url.searchParams.has("date")) {
      return { cacheable: false, cacheControl: "no-store" };
    }
    return { cacheable: false, cacheControl: "public, max-age=0, must-revalidate" };
  }

  const second = segments[1];
  const third = safeDecodePathSegment(segments[2]);
  const fourth = safeDecodePathSegment(segments[3]);

  // /[locale]/feed.xml, /[locale]/llms.txt, /[locale]/llms-full.txt -> 12h
  if (
    segments.length === 2 &&
    (second === "feed.xml" || second === "llms.txt" || second === "llms-full.txt")
  ) {
    return makePublicPolicy(EDGE_TTL_12_HOURS, "html", false);
  }

  // /[locale]/reports/weekly-revenue/[week] -> 30d dynamic SSR archive
  if (
    segments.length === 4 &&
    second === "reports" &&
    third === "weekly-revenue" &&
    isValidIsoWeekKey(fourth)
  ) {
    const isMdNegotiated = prefersMarkdownOverHtml(
      request.headers.get("accept")
    );
    return makePublicPolicy(
      EDGE_TTL_30_DAYS,
      isMdNegotiated ? "md" : "html",
      isMdNegotiated,
      {
        vary: EDGE_VARIANT_VARY,
        cacheKeyPath: `/${first}/reports/weekly-revenue/${fourth}`,
        notFoundCacheControl: EDGE_TTL_FAST_404,
      }
    );
  }

  // /[locale]/topic/[tag] & /[locale]/source/[platform]: non-empty HTML are Static Assets;
  // `Accept: text/markdown` variant is isolated under `?__afr_rep=md`; empty fallthrough 404s cache 1h.
  if (segments.length === 3 && second === "topic" && isValidTopicSlug(third)) {
    const isMdNegotiated = prefersMarkdownOverHtml(
      request.headers.get("accept")
    );
    return isMdNegotiated
      ? makePublicPolicy(EDGE_TTL_12_HOURS, "md", true, {
          vary: EDGE_VARIANT_VARY,
          cacheKeyPath: `/${first}/topic/${third}`,
        })
      : makePublicPolicy(EDGE_TTL_FAST_404);
  }
  if (
    segments.length === 3 &&
    second === "source" &&
    isValidSourcePlatform(third)
  ) {
    const isMdNegotiated = prefersMarkdownOverHtml(
      request.headers.get("accept")
    );
    return isMdNegotiated
      ? makePublicPolicy(EDGE_TTL_12_HOURS, "md", true, {
          vary: EDGE_VARIANT_VARY,
          cacheKeyPath: `/${first}/source/${third}`,
        })
      : makePublicPolicy(EDGE_TTL_FAST_404);
  }

  // /[locale]/daily/[date] -> 30d (today & previous date invalidated on sync).
  // Near-future / active-window 404s before daily sync completes use a short 180s TTL.
  if (
    segments.length === 3 &&
    second === "daily" &&
    isPlausibleArchiveDate(third)
  ) {
    return makePublicPolicy(EDGE_TTL_30_DAYS, "html", false, {
      cacheKeyPath: `/${first}/daily/${third}`,
      notFoundCacheControl: isRecentOrNearFutureArchiveDate(third)
        ? EDGE_TTL_RECENT_ARCHIVE_404
        : EDGE_TTL_FAST_404,
    });
  }

  // /[locale]/signal/[id] -> 30d (covers canonical 200, short-link 308, and isolated Accept: text/markdown)
  // Emit `Vary: Accept, Accept-Encoding` on BOTH HTML and negotiated Markdown outgoing responses so
  // browsers/proxies never serve cached HTML to an `Accept: text/markdown` client on the same URL.
  if (
    segments.length === 3 &&
    second === "signal" &&
    third &&
    extractCanonicalSignalId(third)
  ) {
    const isMdNegotiated = prefersMarkdownOverHtml(
      request.headers.get("accept")
    );
    const rep = isMdNegotiated ? "md" : "html";
    return makePublicPolicy(EDGE_TTL_30_DAYS, rep, isMdNegotiated, {
      vary: EDGE_VARIANT_VARY,
      cacheKeyPath: `/${first}/signal/${encodeURIComponent(third)}`,
    });
  }

  return { cacheable: false, cacheControl: "no-store" };
}

/**
 * Schema version bumped to `v16` for zero-CJK EN guards, `zh-TW` polysemy disambiguation,
 * dynamic 30d weekly revenue archives, and canonical signal `.md` redirects across all 300+ PoPs.
 */
export const EDGE_CACHE_SCHEMA_VERSION = "16";
export const EDGE_CACHE_HOME_SCHEMA_VERSION = "12";

const LOCALIZED_HOME_PATH_RE = /^\/([^/]+)$/;

function isLocalizedHomePath(pathname: string): boolean {
  const normalized =
    pathname.length > 1 && pathname.endsWith("/")
      ? pathname.slice(0, -1)
      : pathname;
  const match = LOCALIZED_HOME_PATH_RE.exec(normalized);
  return Boolean(match && isValidLocale(match[1]));
}

export function resolveEdgeCacheSchemaVersion(pathname: string): string {
  return isLocalizedHomePath(pathname)
    ? EDGE_CACHE_HOME_SCHEMA_VERSION
    : EDGE_CACHE_SCHEMA_VERSION;
}

export function toVersionedEdgeCacheRequest(cacheKeyRequest: Request): Request {
  const url = new URL(cacheKeyRequest.url);
  url.searchParams.set("__cv", resolveEdgeCacheSchemaVersion(url.pathname));
  return new Request(url.toString(), { method: "GET" });
}

function getPurgeVariantsForPath(rawPath: string): ReadonlyArray<"html" | "md"> {
  if (
    /^\/[^/]+\/(?:signal|topic|source)\/[^/]+\.md$/i.test(rawPath) ||
    /^\/[^/]+\/reports\/weekly-revenue\/[^/]+\.md$/i.test(rawPath)
  ) {
    return ["md"];
  }
  if (
    /^\/[^/]+\/(?:signal|topic|source)\/[^/]+$/i.test(rawPath) ||
    /^\/[^/]+\/reports\/weekly-revenue\/[^/]+$/i.test(rawPath)
  ) {
    return ["html", "md"];
  }
  return ["html"];
}

function isWorkerCacheBackedPath(rawPath: string): boolean {
  if (
    rawPath.startsWith("/md/") ||
    rawPath.startsWith("/og/") ||
    rawPath === "/opengraph-image"
  ) {
    return true;
  }
  return (
    /^\/[^/]+\/daily\/[^/]+$/.test(rawPath) ||
    /^\/[^/]+\/signal\/[^/]+(?:\.md)?$/i.test(rawPath) ||
    /^\/[^/]+\/(?:topic|source)\/[^/]+\.md$/i.test(rawPath) ||
    /^\/[^/]+\/reports\/weekly-revenue\/[^/]+(?:\.md)?$/i.test(rawPath)
  );
}

export function expandEdgePurgeUrls(
  siteUrl: string,
  paths: readonly string[]
): string[] {
  const base = siteUrl.trim().replace(/\/$/, "");
  if (!base.startsWith("http://") && !base.startsWith("https://")) {
    return [];
  }

  const expanded: string[] = [];
  const seen = new Set<string>();
  const addUrl = (url: string) => {
    if (!seen.has(url)) {
      seen.add(url);
      expanded.push(url);
    }
  };

  for (const rawPath of paths) {
    if (!rawPath.startsWith("/")) continue;
    const baseUrl = `${base}${rawPath}`;
    addUrl(baseUrl);
    if (!isWorkerCacheBackedPath(rawPath)) {
      continue;
    }
    for (const variant of getPurgeVariantsForPath(rawPath)) {
      const variantUrl =
        variant === "html" ? baseUrl : `${baseUrl}?__afr_rep=${variant}`;
      addUrl(
        toVersionedEdgeCacheRequest(new Request(variantUrl, { method: "GET" }))
          .url
      );
    }
  }

  return expanded;
}

export async function purgeEdgeCachePaths(params: {
  origins: readonly string[];
  paths: readonly string[];
  versionedOnly?: boolean;
  maxSubrequests?: number;
}): Promise<number> {
  const edgeCache = getDefaultEdgeCache();
  if (!edgeCache) return 0;

  const uniqueOrigins = Array.from(
    new Set(
      params.origins
        .map((o) => o.trim().replace(/\/$/, ""))
        .filter((o) => o.startsWith("http://") || o.startsWith("https://"))
    )
  );
  if (uniqueOrigins.length === 0) return 0;

  const limit =
    typeof params.maxSubrequests === "number" &&
    Number.isFinite(params.maxSubrequests)
      ? Math.max(0, Math.floor(params.maxSubrequests))
      : Infinity;

  const deleteTasks: Array<Promise<boolean>> = [];
  outer: for (const origin of uniqueOrigins) {
    for (const rawPath of params.paths) {
      if (deleteTasks.length >= limit) break outer;
      if (!rawPath.startsWith("/")) continue;
      const baseUrl = `${origin}${rawPath}`;
      const variants = getPurgeVariantsForPath(rawPath);
      for (const variant of variants) {
        if (deleteTasks.length >= limit) break outer;
        const req = new Request(
          variant === "html" ? baseUrl : `${baseUrl}?__afr_rep=${variant}`,
          { method: "GET" }
        );
        if (!params.versionedOnly) {
          deleteTasks.push(edgeCache.delete(req).catch(() => false));
          if (deleteTasks.length >= limit) break outer;
        }
        deleteTasks.push(
          edgeCache.delete(toVersionedEdgeCacheRequest(req)).catch(() => false)
        );
      }
    }
  }

  if (deleteTasks.length === 0) return 0;
  const results = await Promise.all(deleteTasks);
  return results.filter(Boolean).length;
}

export interface CloudflareZonePurgeResult {
  attempted: boolean;
  ok: boolean;
  purgedCount: number;
  batches: number;
  failedBatches?: number;
  errorCode?: string;
  errorDetail?: string;
}

const CF_ZONE_ID_RE = /^[a-fA-F0-9]{32}$/;
const CF_PURGE_FILES_BATCH_LIMIT = 30;
const CF_PURGE_DEFAULT_CONCURRENCY = 3;

export async function purgeCloudflareZoneUrls(params: {
  urls: readonly string[];
  zoneId?: string | null;
  apiToken?: string | null;
  concurrency?: number;
  env?: Record<string, unknown> | null;
  fetchImpl?: typeof globalThis.fetch;
}): Promise<CloudflareZonePurgeResult> {
  const zoneId = (
    params.zoneId ??
    resolveEnvString(params.env, "CF_ZONE_ID") ??
    ""
  ).trim();
  const apiToken = (
    params.apiToken ??
    resolveEnvString(params.env, "CF_CACHE_PURGE_TOKEN") ??
    ""
  ).trim();

  if (!zoneId || !apiToken) {
    return { attempted: false, ok: true, purgedCount: 0, batches: 0 };
  }

  if (!CF_ZONE_ID_RE.test(zoneId)) {
    return {
      attempted: true,
      ok: false,
      purgedCount: 0,
      batches: 0,
      errorCode: "INVALID_CF_ZONE_ID",
    };
  }

  const cleanUrls = Array.from(
    new Set(
      params.urls
        .map((u) => u.trim())
        .filter((u) => u.startsWith("https://") || u.startsWith("http://"))
    )
  );
  if (cleanUrls.length === 0) {
    return { attempted: false, ok: true, purgedCount: 0, batches: 0 };
  }

  const endpoint = `https://api.cloudflare.com/client/v4/zones/${zoneId}/purge_cache`;
  const chunks: string[][] = [];
  for (
    let offset = 0;
    offset < cleanUrls.length;
    offset += CF_PURGE_FILES_BATCH_LIMIT
  ) {
    chunks.push(cleanUrls.slice(offset, offset + CF_PURGE_FILES_BATCH_LIMIT));
  }

  const concurrency = Math.max(
    1,
    Math.min(
      6,
      Math.floor(params.concurrency ?? CF_PURGE_DEFAULT_CONCURRENCY),
      chunks.length
    )
  );

  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  let purgedCount = 0;
  let failedBatches = 0;
  let firstErrorCode: string | undefined;
  let firstErrorDetail: string | undefined;
  let nextChunkIndex = 0;

  const recordFailure = (code: string, detail?: string) => {
    failedBatches += 1;
    if (!firstErrorCode) {
      firstErrorCode = code;
      firstErrorDetail = detail;
    }
  };

  const runWorker = async () => {
    while (true) {
      const idx = nextChunkIndex;
      if (idx >= chunks.length) return;
      nextChunkIndex += 1;
      const batch = chunks[idx]!;
      try {
        const sendPurge = () =>
          fetchFn(endpoint, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ files: batch }),
            signal: AbortSignal.timeout(10_000),
          });
        let res = await sendPurge();
        if (res.status === 429) {
          const retryHeader = res.headers.get("retry-after");
          const retrySec = retryHeader ? Number.parseFloat(retryHeader) : Number.NaN;
          const waitMs = Number.isFinite(retrySec)
            ? Math.min(5_000, Math.max(250, Math.round(retrySec * 1_000)))
            : 1_500;
          await res.body?.cancel().catch(() => {});
          await new Promise((r) => setTimeout(r, waitMs));
          res = await sendPurge();
        }

        if (!res.ok) {
          await res.body?.cancel().catch(() => {});
          recordFailure(`CF_PURGE_HTTP_${res.status}`);
          continue;
        }

        const json = (await res.json().catch(() => null)) as {
          success?: boolean;
        } | null;
        if (!json?.success) {
          recordFailure("CF_PURGE_API_REJECTED");
          continue;
        }
        purgedCount += batch.length;
      } catch (error) {
        const rawDetail =
          error instanceof Error
            ? `${error.name}: ${error.message}`
            : String(error ?? "unknown");
        const safeDetail = rawDetail
          .replace(/Bearer\s+\S+/gi, "Bearer ***")
          .replace(/https?:\/\/\S+/gi, "[url]")
          .slice(0, 140);
        console.warn(
          JSON.stringify({
            message: "cf_zone_purge_error",
            batchIndex: idx,
            errorDetail: safeDetail,
          })
        );
        recordFailure("CF_PURGE_NETWORK_ERROR", safeDetail);
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => runWorker()));

  return {
    attempted: true,
    ok: failedBatches === 0,
    purgedCount,
    batches: chunks.length,
    ...(failedBatches > 0 ? { failedBatches } : {}),
    ...(firstErrorCode ? { errorCode: firstErrorCode } : {}),
    ...(firstErrorDetail ? { errorDetail: firstErrorDetail } : {}),
  };
}
