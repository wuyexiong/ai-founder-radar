import { Hono } from "hono";
import { hasD1Configured } from "@/db/d1";
import {
  detectPreferredLocale,
  isPlausibleArchiveDate,
  isValidLocale,
  LOCALE_COOKIE,
} from "@/i18n/config";
import {
  EDGE_TTL_EXPIRED_ASSET_404,
  EDGE_TTL_FAST_404,
  EDGE_VARIANT_CDN_CACHE_CONTROL,
  EDGE_VARIANT_CLIENT_CACHE_CONTROL,
  EDGE_VARIANT_VARY,
  type EdgeCachePolicy,
  getDefaultEdgeCache,
  prefersMarkdownOverHtml,
  resolveEdgeCachePolicy,
  toVersionedEdgeCacheRequest,
} from "@/lib/edge-cache";
import {
  DEV_SECURITY_HEADERS,
  PROD_SECURITY_HEADERS,
} from "@/lib/security-headers";
import { isValidIsoWeekKey } from "@/lib/revenue-report";
import { isValidSourcePlatform, isValidTopicSlug } from "@/lib/seo-taxonomy";
import { resolveSignalSlugWithStatus } from "@/lib/signals-repo";
import { extractCanonicalSignalId } from "@/lib/utils";
import {
  executeWatchdogCheck,
  resolveScheduledWatchdogMode,
} from "@/lib/watchdog";
import { registerApiRoutes } from "@/worker/routes/api";
import { registerFeedRoutes } from "@/worker/routes/feeds";
import {
  registerMarkdownRoutes,
  renderHubMarkdownTwinResponse,
  renderSignalMarkdownTwinResponse,
  renderWeeklyReportMarkdownTwinResponse,
} from "@/worker/routes/markdown";
import { registerOgRoutes } from "@/worker/routes/og";
import {
  RADAR_DEGRADED_HEADER,
  readCookieFromHeader,
  type HonoAppEnv,
  type WorkerEnv,
} from "@/worker/types";

export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}

export interface ScheduledControllerLike {
  scheduledTime: number;
  cron: string;
}

export type FallbackSsrFetch = (
  request: Request,
  env: WorkerEnv,
  ctx: ExecutionContextLike
) => Promise<Response> | Response;

const ALLOWED_OUTER_FIRST_SEGMENTS = new Set([
  "api",
  "robots.txt",
  "sitemap.xml",
  "sitemaps",
  "manifest.webmanifest",
  "llms.txt",
  "llms-full.txt",
  "feed.xml",
  "rss.xml",
  "favicon.ico",
  "8f4c2e91b7d34a60c5e81239fa047b6d.txt",
  "og",
  "md",
  "opengraph-image",
  "icon",
  "icon.svg",
  "badges",
  "apple-icon",
  "apple-icon.png",
  "og-card-default.png",
  "og-card-en.png",
  "og-card-zh.png",
  "og-card-zh-tw.png",
  "og-card-ja.png",
  "daily",
  "topic",
  "source",
  "signal",
  "about",
  "privacy",
  "submit",
  "reports",
]);

function isLocalhostOrigin(rawUrl: string): boolean {
  try {
    const { hostname } = new URL(rawUrl);
    return (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "::1" ||
      hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

export function decorateWithSecurityHeaders(
  response: Response,
  options: { isDev: boolean; requestUrl: string }
): Response {
  const secHeaders =
    options.isDev || isLocalhostOrigin(options.requestUrl)
      ? DEV_SECURITY_HEADERS
      : PROD_SECURITY_HEADERS;

  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(secHeaders)) {
    if (!headers.has(key)) {
      headers.set(key, value);
    }
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function fastNotFoundResponse(isHead = false): Response {
  return new Response(isHead ? null : "Not Found", {
    status: 404,
    headers: {
      "Cache-Control": EDGE_TTL_FAST_404,
      "CDN-Cache-Control": EDGE_TTL_FAST_404,
      "X-Robots-Tag": "noindex",
    },
  });
}

function expiredAstroAssetNotFoundResponse(isHead = false): Response {
  return new Response(isHead ? null : "Not Found", {
    status: 404,
    headers: {
      "Cache-Control": EDGE_TTL_EXPIRED_ASSET_404,
      "CDN-Cache-Control": EDGE_TTL_EXPIRED_ASSET_404,
      "X-Robots-Tag": "noindex",
    },
  });
}

function fastMethodNotAllowedResponse(): Response {
  return new Response("Method Not Allowed", {
    status: 405,
    headers: {
      Allow: "GET, HEAD",
      "Cache-Control": "no-store",
      "CDN-Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}

function buildNegotiated307Redirect(targetUrl: string): Response {
  return new Response(null, {
    status: 307,
    headers: {
      Location: targetUrl,
      "Cache-Control": "private, no-store",
      "CDN-Cache-Control": "no-store",
      Vary: "Accept-Language, Cookie",
    },
  });
}

function resolveOuterFastRejectOrRedirect(
  request: Request,
  isDev: boolean,
  hasStaticAssets: boolean,
  hasD1: boolean
): Response | null {
  const method = request.method;
  const isGetOrHead = method === "GET" || method === "HEAD";
  const isHead = method === "HEAD";
  const url = new URL(request.url);
  const { pathname, searchParams } = url;

  // 1. Stale/unmatched `/_astro/*` chunks falling through Static Assets:
  //    Return 60s short-TTL 404 immediately, never invoking Astro SSR!
  if (
    !isDev &&
    isGetOrHead &&
    (pathname === "/_astro" || pathname.startsWith("/_astro/"))
  ) {
    return expiredAstroAssetNotFoundResponse(isHead);
  }

  // Allow Vite/Astro dev server internal module & HMR ping paths in local `astro dev`
  if (
    isDev &&
    (pathname.startsWith("/@") ||
      pathname.startsWith("/__") ||
      pathname.startsWith("/src/") ||
      pathname.startsWith("/node_modules/") ||
      pathname.startsWith("/_astro/"))
  ) {
    return null;
  }

  // Mirror production Workers Static Assets `html_handling: "drop-trailing-slash"` in local `astro dev`
  if (isDev && isGetOrHead && pathname.length > 1 && pathname.endsWith("/")) {
    const strippedPath = pathname.replace(/\/+$/, "") || "/";
    const nextUrl = new URL(url.toString());
    nextUrl.pathname = strippedPath;
    return new Response(null, {
      status: 307,
      headers: {
        Location: `${nextUrl.pathname}${nextUrl.search}`,
        "Cache-Control": "no-store",
      },
    });
  }

  // Allow Astro 6 `@astrojs/cloudflare` build-time prerender RPCs on localhost (`POST /__astro_*`)
  if (
    method === "POST" &&
    pathname.startsWith("/__astro_") &&
    isLocalhostOrigin(request.url)
  ) {
    return null;
  }

  const segments = pathname.split("/").filter(Boolean);
  const firstSegment = segments[0];

  // Fast-reject non-GET/HEAD requests outside `/api/*` at < 0.05ms (never boot Astro SSR)
  if (!isGetOrHead && firstSegment !== "api") {
    if (
      firstSegment &&
      !isValidLocale(firstSegment) &&
      !ALLOWED_OUTER_FIRST_SEGMENTS.has(firstSegment)
    ) {
      return fastNotFoundResponse(false);
    }
    return fastMethodNotAllowedResponse();
  }

  // 2. Locale-negotiated 307 redirects for `/`, `/feed.xml`, `/rss.xml`, and `/signal/[id].md`
  if (isGetOrHead) {
    const resolvePreferred = () =>
      detectPreferredLocale(
        request.headers.get("accept-language"),
        readCookieFromHeader(request.headers.get("cookie"), LOCALE_COOKIE)
      );

    if (pathname === "/") {
      const preferred = resolvePreferred();
      const legacyDate = searchParams.get("date");
      const nextUrl = new URL(url.toString());
      nextUrl.pathname =
        legacyDate && isPlausibleArchiveDate(legacyDate)
          ? `/${preferred}/daily/${legacyDate}`
          : `/${preferred}`;
      nextUrl.searchParams.delete("date");
      return buildNegotiated307Redirect(nextUrl.toString());
    }

    if (pathname === "/feed.xml" || pathname === "/rss.xml") {
      const preferred = resolvePreferred();
      const nextUrl = new URL(url.toString());
      nextUrl.pathname = `/${preferred}/feed.xml`;
      return buildNegotiated307Redirect(nextUrl.toString());
    }

    if (/^\/signal\/[^/]+\.md$/i.test(pathname)) {
      const preferred = resolvePreferred();
      const nextUrl = new URL(url.toString());
      nextUrl.pathname = `/${preferred}${pathname}`;
      return buildNegotiated307Redirect(nextUrl.toString());
    }
  }

  // 3. Validate outer first path segment (< 0.05ms scanner / invalid locale rejection)
  if (!firstSegment) {
    return null;
  }

  if (
    isGetOrHead &&
    !isValidLocale(firstSegment) &&
    !ALLOWED_OUTER_FIRST_SEGMENTS.has(firstSegment)
  ) {
    return fastNotFoundResponse(isHead);
  }

  // 4. Unprefixed content paths -> 307 locale negotiation
  if (
    isGetOrHead &&
    (firstSegment === "daily" ||
      firstSegment === "topic" ||
      firstSegment === "source" ||
      firstSegment === "signal" ||
      firstSegment === "about" ||
      firstSegment === "privacy" ||
      firstSegment === "submit" ||
      firstSegment === "reports")
  ) {
    const preferred = detectPreferredLocale(
      request.headers.get("accept-language"),
      readCookieFromHeader(request.headers.get("cookie"), LOCALE_COOKIE)
    );
    const nextUrl = new URL(url.toString());
    nextUrl.pathname = `/${preferred}${pathname}`;
    return buildNegotiated307Redirect(nextUrl.toString());
  }

  if (!isGetOrHead) {
    return null;
  }

  // 4b. Pre-cache structural validation for `/sitemaps/*`, `/md/*`, `/og/*`, and root single-segment files
  if (
    firstSegment === "sitemap.xml" ||
    firstSegment === "llms.txt" ||
    firstSegment === "llms-full.txt"
  ) {
    if (segments.length !== 1) {
      return fastNotFoundResponse(isHead);
    }
    // In production Workers Static Assets (`dist/client/`), staticized sitemaps & llms*.txt are served
    // before Worker invocation; any fallthrough into Worker means the file does not exist -> fast 404.
    if (!isDev && hasStaticAssets) {
      return fastNotFoundResponse(isHead);
    }
    return null;
  }

  if (
    firstSegment === "opengraph-image" ||
    firstSegment === "robots.txt" ||
    firstSegment === "manifest.webmanifest" ||
    firstSegment === "favicon.ico"
  ) {
    return segments.length === 1 ? null : fastNotFoundResponse(isHead);
  }

  if (firstSegment === "sitemaps") {
    const shard = segments[1];
    if (
      segments.length !== 2 ||
      !shard ||
      !/^(?:core|hubs|daily|reports|signals-[0-4])\.xml$/.test(shard)
    ) {
      return fastNotFoundResponse(isHead);
    }
    // Non-existent shard (e.g. `signals-1.xml` when only `signals-0.xml` was built) falls through Static Assets -> fast 404 (0 D1 reads).
    if (!isDev && hasStaticAssets) {
      return fastNotFoundResponse(isHead);
    }
    return null;
  }

  if (firstSegment === "md") {
    if (segments.length !== 4 || !isValidLocale(segments[1])) {
      return fastNotFoundResponse(isHead);
    }
    const mdKind = segments[2];
    let decoded = segments[3]!;
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      return fastNotFoundResponse(isHead);
    }
    const stripped = decoded.replace(/\.md$/i, "");
    if (mdKind === "signal") {
      if (!extractCanonicalSignalId(stripped)) {
        return fastNotFoundResponse(isHead);
      }
      const normalizedSeg = /\.md$/i.test(decoded) ? `${stripped}.md` : stripped;
      if (segments[3] !== normalizedSeg) {
        return new Response(null, {
          status: 308,
          headers: {
            Location: `/md/${segments[1]}/signal/${encodeURIComponent(stripped)}`,
            "Cache-Control": "public, max-age=3600, s-maxage=2592000",
          },
        });
      }
      return null;
    }
    if (mdKind === "topic") {
      return isValidTopicSlug(stripped) ? null : fastNotFoundResponse(isHead);
    }
    if (mdKind === "source") {
      return isValidSourcePlatform(stripped)
        ? null
        : fastNotFoundResponse(isHead);
    }
    return fastNotFoundResponse(isHead);
  }

  if (firstSegment === "og") {
    const ogLocale = segments[1];
    const section = segments[2];
    const target = segments[3];
    if (
      segments.length < 2 ||
      segments.length > 4 ||
      !isValidLocale(ogLocale)
    ) {
      return fastNotFoundResponse(isHead);
    }
    if (!section) return null;
    if (section === "daily") {
      return segments.length === 4 && isPlausibleArchiveDate(target)
        ? null
        : fastNotFoundResponse(isHead);
    }
    if (section === "topic") {
      return segments.length === 4 && isValidTopicSlug(target)
        ? null
        : fastNotFoundResponse(isHead);
    }
    if (section === "source") {
      return segments.length === 4 && isValidSourcePlatform(target)
        ? null
        : fastNotFoundResponse(isHead);
    }
    if (section === "signal") {
      if (segments.length !== 4 || !target) return fastNotFoundResponse(isHead);
      let decoded = target;
      try {
        decoded = decodeURIComponent(target);
      } catch {
        return fastNotFoundResponse(isHead);
      }
      return extractCanonicalSignalId(decoded)
        ? null
        : fastNotFoundResponse(isHead);
    }
    if (
      (section === "about" || section === "privacy" || section === "submit") &&
      segments.length === 3
    ) {
      return null;
    }
    return fastNotFoundResponse(isHead);
  }

  if (!isValidLocale(firstSegment)) {
    return null;
  }

  // 5. Local dev / direct Worker fallback for `/[locale]?date=YYYY-MM-DD` -> 308
  if (segments.length === 1) {
    const legacyDate = searchParams.get("date");
    if (legacyDate && isPlausibleArchiveDate(legacyDate)) {
      const nextUrl = new URL(url.toString());
      nextUrl.pathname = `/${firstSegment}/daily/${legacyDate}`;
      nextUrl.searchParams.delete("date");
      return new Response(null, {
        status: 308,
        headers: {
          Location: `${nextUrl.pathname}${nextUrl.search}`,
          "Cache-Control": "public, max-age=3600, s-maxage=2592000",
        },
      });
    }
    return null;
  }

  // 6. Strict subpath shape & Empty Hub 404 enforcement under `/[locale]/...`
  const secondSegment = segments[1];

  if (
    secondSegment === "about" ||
    secondSegment === "privacy" ||
    secondSegment === "submit"
  ) {
    return segments.length === 2 ? null : fastNotFoundResponse(isHead);
  }

  if (
    secondSegment === "feed.xml" ||
    secondSegment === "llms.txt" ||
    secondSegment === "llms-full.txt" ||
    secondSegment === "home-signals.json"
  ) {
    if (segments.length !== 2) {
      return fastNotFoundResponse(isHead);
    }
    if (!isDev && hasStaticAssets) {
      return fastNotFoundResponse(isHead);
    }
    return null;
  }

  if (secondSegment === "reports") {
    if (segments.length === 3) {
      const third = segments[2]!;
      if (third !== "weekly-revenue" && third !== "weekly-revenue.md") {
        return fastNotFoundResponse(isHead);
      }
      if (!isDev && hasStaticAssets) {
        return fastNotFoundResponse(isHead);
      }
      return null;
    }
    if (segments.length === 4 && segments[2] === "weekly-revenue") {
      let decodedWeekSeg = segments[3]!;
      try {
        decodedWeekSeg = decodeURIComponent(decodedWeekSeg);
      } catch {
        return fastNotFoundResponse(isHead);
      }
      const isMdWeek = /\.md$/i.test(decodedWeekSeg);
      const cleanWeek = decodedWeekSeg.replace(/\.md$/i, "");
      if (!isValidIsoWeekKey(cleanWeek)) {
        return fastNotFoundResponse(isHead);
      }
      const canonicalWeekSeg = isMdWeek ? `${cleanWeek}.md` : cleanWeek;
      if (segments[3] !== canonicalWeekSeg) {
        return new Response(null, {
          status: 308,
          headers: {
            Location: `/${firstSegment}/reports/weekly-revenue/${canonicalWeekSeg}`,
            "Cache-Control": "public, max-age=3600, s-maxage=2592000",
          },
        });
      }
      // Historical weekly reports (`[week]` & `[week].md`) resolve dynamically from D1 with 30d edge cache;
      // only fast-404 when static assets exist without a D1 binding (e.g. static-only unit harness).
      if (!isDev && hasStaticAssets && !hasD1) {
        return fastNotFoundResponse(isHead);
      }
      return null;
    }
    return fastNotFoundResponse(isHead);
  }

  if (secondSegment === "daily") {
    if (segments.length !== 3 || !isPlausibleArchiveDate(segments[2])) {
      return fastNotFoundResponse(isHead);
    }
    return null;
  }

  if (secondSegment === "topic") {
    if (segments.length !== 3) {
      return fastNotFoundResponse(isHead);
    }
    const rawTopic = segments[2]!;
    const isExplicitMd = rawTopic.toLowerCase().endsWith(".md");
    const cleanTopic = isExplicitMd ? rawTopic.slice(0, -3) : rawTopic;
    if (!isValidTopicSlug(cleanTopic)) {
      return fastNotFoundResponse(isHead);
    }
    if (isExplicitMd || prefersMarkdownOverHtml(request.headers.get("accept"))) {
      return null;
    }
    // In production, all non-empty Topic Hubs are emitted into Static Assets (`dist/client/[locale]/topic/[tag].html`).
    // Any HTML request falling through Static Assets into Worker is an empty Hub (`items.length === 0`) -> genuine 404!
    if (!isDev) {
      return fastNotFoundResponse(isHead);
    }
    return null;
  }

  if (secondSegment === "source") {
    if (segments.length !== 3) {
      return fastNotFoundResponse(isHead);
    }
    const rawSource = segments[2]!;
    const isExplicitMd = rawSource.toLowerCase().endsWith(".md");
    const cleanSource = isExplicitMd ? rawSource.slice(0, -3) : rawSource;
    if (!isValidSourcePlatform(cleanSource)) {
      return fastNotFoundResponse(isHead);
    }
    if (isExplicitMd || prefersMarkdownOverHtml(request.headers.get("accept"))) {
      return null;
    }
    if (!isDev) {
      return fastNotFoundResponse(isHead);
    }
    return null;
  }

  if (secondSegment === "signal") {
    if (segments.length !== 3) {
      return fastNotFoundResponse(isHead);
    }
    const rawThird = segments[2]!;
    let decoded = rawThird;
    try {
      decoded = decodeURIComponent(rawThird);
    } catch {
      return fastNotFoundResponse(isHead);
    }
    const isMdSuffix = /\.md$/i.test(decoded);
    const cleanTarget = decoded.replace(/\.md$/i, "");
    if (!extractCanonicalSignalId(cleanTarget)) {
      return fastNotFoundResponse(isHead);
    }
    // Canonical slugs & `.md` suffixes are pure unreserved ASCII `[a-zA-Z0-9._-]`.
    // Redirect any percent-encoded (`%2D`, `%73`) or uppercase `.MD` path at < 0.05ms (0 D1 reads)
    // so attackers cannot bypass edge caching or splinter cache keys.
    const expectedRaw = isMdSuffix
      ? `${encodeURIComponent(cleanTarget)}.md`
      : encodeURIComponent(cleanTarget);
    if (rawThird !== expectedRaw) {
      return new Response(null, {
        status: 308,
        headers: {
          Location: `/${firstSegment}/signal/${expectedRaw}`,
          "Cache-Control": "public, max-age=3600, s-maxage=2592000",
        },
      });
    }
    return null;
  }

  return fastNotFoundResponse(isHead);
}

function buildInternalCacheResponse(
  response: Response,
  policy: EdgeCachePolicy
): Response {
  const headers = new Headers(response.headers);
  headers.delete(RADAR_DEGRADED_HEADER);
  const internalTtl =
    response.status === 404
      ? (policy.notFoundCacheControl ?? EDGE_TTL_FAST_404)
      : policy.cacheControl;
  headers.set("Cache-Control", internalTtl);
  headers.delete("CDN-Cache-Control");
  // Internal `caches.default` keys already isolate representations (`?__afr_rep=md` vs HTML).
  // Strip `Vary` before `caches.default.put` so Cloudflare Cache API stores reliably,
  // while `applyOutgoingEdgeCacheHeaders` restores `policy.vary` on every outgoing response.
  headers.delete("Vary");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function applyOutgoingEdgeCacheHeaders(
  response: Response,
  policy: EdgeCachePolicy,
  cacheStatus: "HIT" | "MISS"
): Response {
  const headers = new Headers(response.headers);
  headers.delete(RADAR_DEGRADED_HEADER);
  const isNotFound = response.status === 404;

  const notFoundTtl = policy.notFoundCacheControl ?? EDGE_TTL_FAST_404;
  const clientCacheControl = policy.isHeaderNegotiatedVariant
    ? (policy.clientCacheControl ?? EDGE_VARIANT_CLIENT_CACHE_CONTROL)
    : isNotFound
      ? notFoundTtl
      : (policy.clientCacheControl ?? policy.cacheControl);

  const cdnCacheControl = policy.isHeaderNegotiatedVariant
    ? (policy.cdnCacheControl ?? EDGE_VARIANT_CDN_CACHE_CONTROL)
    : isNotFound
      ? notFoundTtl
      : (policy.cdnCacheControl ?? policy.cacheControl);

  headers.set("Cache-Control", clientCacheControl);
  headers.set("CDN-Cache-Control", cdnCacheControl);
  if (isNotFound) {
    headers.set("X-Robots-Tag", "noindex");
  }
  if (policy.vary) {
    headers.set("Vary", policy.vary);
  }
  headers.set("X-Radar-Edge-Cache", cacheStatus);

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function resolveSignalFastPathBeforeAstro(
  request: Request,
  env: WorkerEnv
): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const isHead = request.method === "HEAD";
  const url = new URL(request.url);
  const segments = url.pathname.split("/").filter(Boolean);
  if (segments.length === 4) {
    const [locale, secondSeg, thirdSeg, fourthSeg] = segments;
    if (
      isValidLocale(locale) &&
      secondSeg === "reports" &&
      thirdSeg === "weekly-revenue" &&
      fourthSeg
    ) {
      const isExplicitMd = fourthSeg.toLowerCase().endsWith(".md");
      if (
        isExplicitMd ||
        prefersMarkdownOverHtml(request.headers.get("accept"))
      ) {
        return renderWeeklyReportMarkdownTwinResponse({
          locale,
          rawWeek: fourthSeg,
          isHead,
          isNegotiatedVariant: !isExplicitMd,
          env,
        });
      }
    }
    return null;
  }
  if (segments.length !== 3) return null;
  const [locale, secondSeg, rawSegment] = segments;
  if (!isValidLocale(locale)) return null;

  // 0. Topic & Source Hub `.md` Twins (`/:locale/topic/:tag.md`, `/:locale/source/:platform.md`, or `Accept: text/markdown`)
  if (secondSeg === "topic" || secondSeg === "source") {
    const isExplicitMd = rawSegment!.toLowerCase().endsWith(".md");
    if (isExplicitMd || prefersMarkdownOverHtml(request.headers.get("accept"))) {
      return renderHubMarkdownTwinResponse({
        locale,
        kind: secondSeg,
        rawSlug: rawSegment!,
        isHead,
        isNegotiatedVariant: !isExplicitMd,
        env,
      });
    }
    return null;
  }

  if (secondSeg !== "signal") return null;

  // 1. Explicit `/:locale/signal/:id.md` Markdown Twin (30-day public cache)
  if (rawSegment!.toLowerCase().endsWith(".md")) {
    return renderSignalMarkdownTwinResponse({
      locale,
      rawSegment: rawSegment!,
      isHead,
      isNegotiatedVariant: false,
      env,
    });
  }

  // 2. `Accept: text/markdown` content negotiation on `/:locale/signal/:id`
  if (prefersMarkdownOverHtml(request.headers.get("accept"))) {
    return renderSignalMarkdownTwinResponse({
      locale,
      rawSegment: rawSegment!,
      isHead,
      isNegotiatedVariant: true,
      env,
    });
  }

  // 3. Fast PK/LRU canonical slug guard on ALL `/:locale/signal/:slug` HTML requests:
  //    Short-circuits legacy `sig-<hash>`, arbitrary `<non-canonical>-sig-<hash>`, and `404` slugs
  //    in <= 1 scalar PK read without ever booting Astro SSR or running 5-statement detail batches.
  let decoded = rawSegment!;
  try {
    decoded = decodeURIComponent(rawSegment!);
  } catch {
    return fastNotFoundResponse(isHead);
  }
  const targetId = extractCanonicalSignalId(decoded);
  if (!targetId) {
    return fastNotFoundResponse(isHead);
  }

  if (decoded === targetId || hasD1Configured(env)) {
    const lookup = await resolveSignalSlugWithStatus(decoded, { env });
    if (lookup.status === "not_found") {
      return fastNotFoundResponse(isHead);
    }
    if (lookup.status === "error") {
      return new Response(
        isHead ? null : "Service Temporarily Unavailable",
        {
          status: 503,
          headers: {
            "Cache-Control": "no-store",
            "CDN-Cache-Control": "no-store",
            "X-Robots-Tag": "noindex",
          },
        }
      );
    }
    if (lookup.hit.canonicalSlug !== decoded) {
      // Never append untrusted incoming `url.search` into a 30-day cached 308 `Location` header
      // (prevents arbitrary query-string cache poisoning on query-stripped cache keys).
      const targetPath = `/${locale}/signal/${encodeURIComponent(lookup.hit.canonicalSlug)}`;
      const headers: Record<string, string> = {
        Location: targetPath,
      };
      if (lookup.degraded) {
        headers[RADAR_DEGRADED_HEADER] = "1";
      }
      return new Response(null, {
        status: 308,
        headers,
      });
    }
  }

  return null;
}

export function createHonoApp(options: {
  fallbackFetch: FallbackSsrFetch;
}): Hono<HonoAppEnv> {
  const app = new Hono<HonoAppEnv>();

  registerApiRoutes(app);
  registerFeedRoutes(app);
  registerMarkdownRoutes(app);
  registerOgRoutes(app);

  // Unknown `/api` or `/api/*` routes return fast JSON 404 without ever booting Astro SSR
  const apiNotFoundHeaders = {
    "Cache-Control": "no-store",
    "CDN-Cache-Control": "no-store",
    "X-Robots-Tag": "noindex",
  } as const;
  app.all("/api", (c) =>
    c.json({ ok: false, code: "NOT_FOUND" }, 404, apiNotFoundHeaders)
  );
  app.all("/api/*", (c) =>
    c.json({ ok: false, code: "NOT_FOUND" }, 404, apiNotFoundHeaders)
  );

  app.all("*", (c) => {
    const execCtx: ExecutionContextLike = (() => {
      try {
        return c.executionCtx;
      } catch {
        return { waitUntil: () => {} };
      }
    })();
    return options.fallbackFetch(c.req.raw, c.env ?? {}, execCtx);
  });

  return app;
}

export function createRadarWorkerGateway(options: {
  fallbackFetch: FallbackSsrFetch;
  isDev?: boolean;
}) {
  const isDev = Boolean(options.isDev);
  const app = createHonoApp({ fallbackFetch: options.fallbackFetch });

  return {
    async fetch(
      request: Request,
      env: WorkerEnv = {},
      ctx: ExecutionContextLike = { waitUntil: () => {} }
    ): Promise<Response> {
      const wrapSec = (res: Response) =>
        decorateWithSecurityHeaders(res, { isDev, requestUrl: request.url });

      // 1. < 0.05ms outer fast-reject & locale-negotiated 307/308 redirects
      const fastResponse = resolveOuterFastRejectOrRedirect(
        request,
        isDev,
        Boolean(env?.ASSETS),
        hasD1Configured(env)
      );
      if (fastResponse) {
        return wrapSec(fastResponse);
      }

      // 2. Check Cloudflare Edge Cache (`caches.default`) for public GET routes (< 0.2ms CPU)
      const policy = resolveEdgeCachePolicy(request);
      const edgeCache =
        !isDev && policy.cacheable ? getDefaultEdgeCache() : null;
      const versionedCacheKey =
        !isDev && policy.cacheable && policy.cacheKeyRequest
          ? toVersionedEdgeCacheRequest(policy.cacheKeyRequest)
          : null;

      if (versionedCacheKey && edgeCache) {
        try {
          const hit = await edgeCache.match(versionedCacheKey);
          if (hit) {
            let matchedResponse = hit;
            if (request.method === "HEAD") {
              if (hit.body) {
                ctx.waitUntil(hit.body.cancel().catch(() => {}));
              }
              matchedResponse = new Response(null, {
                status: hit.status,
                statusText: hit.statusText,
                headers: hit.headers,
              });
            }
            return wrapSec(
              applyOutgoingEdgeCacheHeaders(matchedResponse, policy, "HIT")
            );
          }
        } catch {
          // Smoothly fall back to origin execution if Cache API errors
        }
      }

      // 3. Resolve explicit `.md`, `Accept: text/markdown`, and `sig-<hash>` short-link 308 before Astro SSR
      const fastSignalRes = await resolveSignalFastPathBeforeAstro(
        request,
        env
      );
      const rawResponse = fastSignalRes
        ? fastSignalRes
        : await app.fetch(request, env, ctx as ExecutionContext);

      // 4. Anti-poisoning guard for degraded fallback (`X-Radar-Degraded: 1`) or 5xx errors
      const isDegraded = rawResponse.headers.get(RADAR_DEGRADED_HEADER) === "1";

      if (isDegraded || rawResponse.status >= 500) {
        const headers = new Headers(rawResponse.headers);
        headers.delete(RADAR_DEGRADED_HEADER);
        headers.set(
          "Cache-Control",
          isDegraded ? "private, no-store" : "no-store"
        );
        headers.set("CDN-Cache-Control", "no-store");
        if (policy.vary || policy.isHeaderNegotiatedVariant) {
          headers.set("Vary", policy.vary ?? EDGE_VARIANT_VARY);
        }
        return wrapSec(
          new Response(rawResponse.body, {
            status: rawResponse.status,
            statusText: rawResponse.statusText,
            headers,
          })
        );
      }

      const isCacheableResponse =
        !isDev &&
        policy.cacheable &&
        (rawResponse.status === 200 ||
          rawResponse.status === 308 ||
          rawResponse.status === 404) &&
        !rawResponse.headers.has("set-cookie");

      if (!isCacheableResponse) {
        if (
          policy.isHeaderNegotiatedVariant ||
          prefersMarkdownOverHtml(request.headers.get("accept"))
        ) {
          const headers = new Headers(rawResponse.headers);
          headers.delete(RADAR_DEGRADED_HEADER);
          headers.set("Cache-Control", EDGE_VARIANT_CLIENT_CACHE_CONTROL);
          headers.set("CDN-Cache-Control", EDGE_VARIANT_CDN_CACHE_CONTROL);
          headers.set("Vary", EDGE_VARIANT_VARY);
          return wrapSec(
            new Response(rawResponse.body, {
              status: rawResponse.status,
              statusText: rawResponse.statusText,
              headers,
            })
          );
        }
        if (policy.vary && !rawResponse.headers.has("vary")) {
          const headers = new Headers(rawResponse.headers);
          headers.set("Vary", policy.vary);
          return wrapSec(
            new Response(rawResponse.body, {
              status: rawResponse.status,
              statusText: rawResponse.statusText,
              headers,
            })
          );
        }
        return wrapSec(rawResponse);
      }

      // 5. Populate `caches.default` asynchronously with 30d/12h internal TTL (GET only — never poison GET key with HEAD empty body!)
      if (request.method === "GET" && versionedCacheKey && edgeCache) {
        const internalClone = buildInternalCacheResponse(
          rawResponse.clone(),
          policy
        );
        ctx.waitUntil(
          edgeCache.put(versionedCacheKey, internalClone).catch(() => {})
        );
      }

      return wrapSec(applyOutgoingEdgeCacheHeaders(rawResponse, policy, "MISS"));
    },
  };
}

export async function handleRadarScheduled(
  controller: ScheduledControllerLike,
  env: WorkerEnv,
  ctx: ExecutionContextLike
): Promise<void> {
  const scheduledAt = new Date(controller.scheduledTime);
  const mode = resolveScheduledWatchdogMode(scheduledAt);
  ctx.waitUntil(
    executeWatchdogCheck({
      mode,
      now: scheduledAt,
      env,
    })
  );
}
