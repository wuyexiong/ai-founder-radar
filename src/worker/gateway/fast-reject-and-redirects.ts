import {
  detectPreferredLocale,
  isPlausibleArchiveDate,
  isValidLocale,
  LOCALE_COOKIE,
} from "@/i18n/config";
import {
  isValidSourcePlatform,
  isValidTopicSlug,
} from "@/lib/seo-taxonomy/types";
import { extractCanonicalSignalId } from "@/lib/utils";
import { readCookieFromHeader } from "@/worker/types";
import { resolveLocaleRouteFastRejectOrRedirect } from "./locale-route-guards";
import {
  buildNegotiated307Redirect,
  expiredAstroAssetNotFoundResponse,
  fastMethodNotAllowedResponse,
  fastNotFoundResponse,
  isLocalhostOrigin,
} from "./types-and-headers";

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

export function resolveOuterFastRejectOrRedirect(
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

  // Normalize duplicate slashes (`//en/signal/...`, `//api/...`) and trailing slashes (`/en/signal/.../`)
  // across BOTH production and local dev BEFORE segment splitting or cache-key lookup so non-canonical
  // slash variants never miss Astro `trailingSlash: "never"` and poison `caches.default` with 404s.
  if (pathname.includes("//") || (pathname.length > 1 && pathname.endsWith("/"))) {
    const canonicalPath =
      pathname.replace(/\/{2,}/g, "/").replace(/\/+$/, "") || "/";
    const isCanonicalApi =
      canonicalPath === "/api" || canonicalPath.startsWith("/api/");
    const normFirst = canonicalPath.split("/").filter(Boolean)[0];
    const isKnownOuterFirst =
      !normFirst ||
      isValidLocale(normFirst) ||
      ALLOWED_OUTER_FIRST_SEGMENTS.has(normFirst);

    if (!isKnownOuterFirst || isCanonicalApi) {
      return fastNotFoundResponse(isGetOrHead ? isHead : false);
    }
    if (!isGetOrHead) {
      return fastMethodNotAllowedResponse();
    }
    return new Response(null, {
      status: isDev ? 307 : 308,
      headers: {
        Location: `${canonicalPath}${url.search}`,
        "Cache-Control": isDev
          ? "no-store"
          : "public, max-age=3600, s-maxage=86400",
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
      const canonicalEncoded = encodeURIComponent(stripped);
      if (segments[3] !== canonicalEncoded) {
        return new Response(null, {
          status: 308,
          headers: {
            Location: `/md/${segments[1]}/signal/${canonicalEncoded}`,
            "Cache-Control": "public, max-age=3600, s-maxage=2592000",
          },
        });
      }
      return null;
    }
    if (mdKind === "topic") {
      if (!isValidTopicSlug(stripped)) {
        return fastNotFoundResponse(isHead);
      }
      if (segments[3] !== stripped) {
        return new Response(null, {
          status: 308,
          headers: {
            Location: `/md/${segments[1]}/topic/${stripped}`,
            "Cache-Control": "public, max-age=300, s-maxage=43200",
          },
        });
      }
      return null;
    }
    if (mdKind === "source") {
      if (!isValidSourcePlatform(stripped)) {
        return fastNotFoundResponse(isHead);
      }
      if (segments[3] !== stripped) {
        return new Response(null, {
          status: 308,
          headers: {
            Location: `/md/${segments[1]}/source/${stripped}`,
            "Cache-Control": "public, max-age=300, s-maxage=43200",
          },
        });
      }
      return null;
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

  return resolveLocaleRouteFastRejectOrRedirect({
    request,
    url,
    segments,
    firstSegment,
    isHead,
    isDev,
    hasStaticAssets,
    hasD1,
  });
}
