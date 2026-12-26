import { Hono } from "hono";
import { hasD1Configured } from "@/db/d1";
import {
  EDGE_VARIANT_CDN_CACHE_CONTROL,
  EDGE_VARIANT_CLIENT_CACHE_CONTROL,
  EDGE_VARIANT_VARY,
  getDefaultEdgeCache,
  prefersMarkdownOverHtml,
  resolveEdgeCachePolicy,
  toVersionedEdgeCacheRequest,
} from "@/lib/edge-cache";
import {
  executeWatchdogCheck,
  resolveScheduledWatchdogMode,
} from "@/lib/watchdog";
import { registerApiRoutes } from "@/worker/routes/api";
import { registerFeedRoutes } from "@/worker/routes/feeds";
import { registerMarkdownRoutes } from "@/worker/routes/markdown";
import { registerOgRoutes } from "@/worker/routes/og";
import {
  RADAR_DEGRADED_HEADER,
  type HonoAppEnv,
  type WorkerEnv,
} from "@/worker/types";
import {
  applyOutgoingEdgeCacheHeaders,
  buildInternalCacheResponse,
  resolveSignalFastPathBeforeAstro,
} from "./edge-cache-pipeline";
import { resolveOuterFastRejectOrRedirect } from "./fast-reject-and-redirects";
import {
  decorateWithSecurityHeaders,
  type ExecutionContextLike,
  type FallbackSsrFetch,
  type ScheduledControllerLike,
} from "./types-and-headers";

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
