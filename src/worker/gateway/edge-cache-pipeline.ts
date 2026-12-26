import { hasD1Configured } from "@/db/d1";
import { isValidLocale } from "@/i18n/config";
import {
  EDGE_TTL_FAST_404,
  EDGE_VARIANT_CDN_CACHE_CONTROL,
  EDGE_VARIANT_CLIENT_CACHE_CONTROL,
  type EdgeCachePolicy,
  prefersMarkdownOverHtml,
} from "@/lib/edge-cache";
import { resolveSignalSlugWithStatus } from "@/lib/signals-repo";
import { extractCanonicalSignalId } from "@/lib/utils";
import {
  renderHubMarkdownTwinResponse,
  renderSignalMarkdownTwinResponse,
  renderWeeklyReportMarkdownTwinResponse,
} from "@/worker/routes/markdown";
import { RADAR_DEGRADED_HEADER, type WorkerEnv } from "@/worker/types";
import { fastNotFoundResponse } from "./types-and-headers";

export function buildInternalCacheResponse(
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

export function applyOutgoingEdgeCacheHeaders(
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

export async function resolveSignalFastPathBeforeAstro(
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
