import handler from "vinext/server/app-router-entry";
import assetsManifest from "virtual:vite-rsc/assets-manifest";
import {
  didRequestUseDegradedFallback,
  markMaterializedResponse,
  runWithRequestScope,
} from "../src/db";
import { isValidLocale } from "../src/i18n/config";
import {
  EDGE_TTL_FAST_404,
  EDGE_VARIANT_CDN_CACHE_CONTROL,
  EDGE_VARIANT_CLIENT_CACHE_CONTROL,
  EDGE_VARIANT_VARY,
  type EdgeCachePolicy,
  getDefaultEdgeCache,
  resolveEdgeCachePolicy,
  toVersionedEdgeCacheRequest,
} from "../src/lib/edge-cache";
import {
  resolveSignalCanonicalSlugById,
  resolveSignalRecordById,
} from "../src/lib/signals-repo";
import { extractCanonicalSignalId } from "../src/lib/utils";
import {
  executeWatchdogCheck,
  resolveScheduledWatchdogMode,
} from "../src/lib/watchdog";
import { resolveWorkerNativeHtmlResponse } from "../src/lib/worker-native-html";
import { resolveWorkerNativeTextResponse } from "../src/lib/worker-native-routes";
import { prefersMarkdownOverHtml } from "../src/middleware";

const IS_VITE_DEV = Boolean(
  (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV
);

const WORKER_CSS_HREFS: readonly string[] =
  assetsManifest?.serverResources?.["src/app/(localized)/[locale]/layout.tsx"]
    ?.css ?? (IS_VITE_DEV ? ["/src/app/globals.css?direct"] : []);

const VINEXT_ORIG_FETCH_KEY = Symbol.for("vinext.fetchCache.originalFetch");
const rawWorkerFetch =
  (globalThis as unknown as Record<symbol, typeof globalThis.fetch | undefined>)[
    VINEXT_ORIG_FETCH_KEY
  ] ?? globalThis.fetch;
const workerNativeFetch: typeof globalThis.fetch = (input, init) =>
  rawWorkerFetch.call(globalThis, input, init);

let workerEnvSynced = false;

function syncWorkerEnvToProcessEnv(env: Env): void {
  if (workerEnvSynced) return;
  const record = env as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === "string" && value.length > 0 && !process.env[key]) {
      process.env[key] = value;
    }
  }
  workerEnvSynced = true;
}

const ALLOWED_OUTER_FIRST_SEGMENTS = new Set([
  "_next",
  "_vinext",
  "assets",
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
  "afr-native.js",
  "8f4c2e91b7d34a60c5e81239fa047b6d.txt",
  "og",
  "md",
  "opengraph-image",
  "icon",
  "icon.svg",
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
]);

function resolveOuterFastNotFound(request: Request): Response | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const { pathname } = new URL(request.url);
  if (pathname === "/") return null;
  const firstSlash = pathname.indexOf("/", 1);
  const firstSegment =
    firstSlash === -1 ? pathname.slice(1) : pathname.slice(1, firstSlash);
  if (!firstSegment) return null;

  if (
    isValidLocale(firstSegment) ||
    ALLOWED_OUTER_FIRST_SEGMENTS.has(firstSegment) ||
    firstSegment.startsWith("og-card") ||
    firstSegment.startsWith("icon") ||
    firstSegment.startsWith("apple-icon") ||
    firstSegment.startsWith("opengraph-image")
  ) {
    return null;
  }

  return new Response("Not Found", {
    status: 404,
    headers: {
      "Cache-Control": EDGE_TTL_FAST_404,
      "CDN-Cache-Control": EDGE_TTL_FAST_404,
      "X-Robots-Tag": "noindex",
    },
  });
}

function applyEdgeCacheHeaders(
  response: Response,
  policy: EdgeCachePolicy,
  cacheStatus: "HIT" | "MISS"
): Response {
  const headers = new Headers(response.headers);
  const isNotFound = response.status === 404;
  const clientCacheControl = isNotFound
    ? policy.isHeaderNegotiatedVariant
      ? policy.clientCacheControl ?? EDGE_TTL_FAST_404
      : EDGE_TTL_FAST_404
    : (policy.clientCacheControl ?? policy.cacheControl);
  const cdnCacheControl = isNotFound
    ? policy.isHeaderNegotiatedVariant
      ? policy.cdnCacheControl ?? EDGE_TTL_FAST_404
      : EDGE_TTL_FAST_404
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

/**
 * 在进入 `<Suspense>` 流式渲染前对 `/[locale]/signal/[id]` 执行 HTTP 协议级前置决策：
 * 1. 访问 Google 已收录旧短链 `/[locale]/signal/sig-<hash>` 或非规范前缀时，仅执行 1 次主键点查后直接返回真实 HTTP `308 Permanent Redirect`；
 * 2. 访问不存在的 `sig-*` 记录时，直接返回真实 HTTP `404 Not Found`（杜绝 Google Search Console 软 404）；
 * 3. 访问规范语义化长链接时，将行记录写入请求级 `AsyncLocalStorage` 缓存，后续 `generateMetadata` 与 `SignalDetailPage` 零重复查库。
 */
async function resolvePreStreamSignalResponse(
  request: Request
): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  if (request.headers.get("rsc") === "1") return null;
  if (prefersMarkdownOverHtml(request.headers.get("accept"))) return null;

  const url = new URL(request.url);
  if (url.pathname.toLowerCase().endsWith(".md")) return null;

  const segments = url.pathname.split("/").filter(Boolean);
  if (segments.length !== 3 || segments[1] !== "signal") return null;

  const [locale, , rawSegment] = segments;
  if (!isValidLocale(locale)) return null;

  let decodedSegment = rawSegment!;
  try {
    decodedSegment = decodeURIComponent(rawSegment!);
  } catch {
    return markMaterializedResponse(
      new Response("Not Found", {
        status: 404,
        headers: {
          "Cache-Control": EDGE_TTL_FAST_404,
          "CDN-Cache-Control": EDGE_TTL_FAST_404,
          "X-Robots-Tag": "noindex",
        },
      })
    );
  }

  const targetId = extractCanonicalSignalId(decodedSegment);
  if (!targetId) {
    return markMaterializedResponse(
      new Response("Not Found", {
        status: 404,
        headers: {
          "Cache-Control": EDGE_TTL_FAST_404,
          "CDN-Cache-Control": EDGE_TTL_FAST_404,
          "X-Robots-Tag": "noindex",
        },
      })
    );
  }

  // 访问旧短链 `/[locale]/signal/sig-<hash>` 时仅执行极窄标量点查（0 大 JSONB 传输）
  if (decodedSegment === targetId) {
    const slugHit = await resolveSignalCanonicalSlugById(decodedSegment);
    if (!slugHit) {
      return markMaterializedResponse(
        new Response("Not Found", {
          status: 404,
          headers: {
            "Cache-Control": EDGE_TTL_FAST_404,
            "CDN-Cache-Control": EDGE_TTL_FAST_404,
            "X-Robots-Tag": "noindex",
          },
        })
      );
    }
    if (decodedSegment !== slugHit.canonicalSlug) {
      const targetPath = `/${locale}/signal/${encodeURIComponent(slugHit.canonicalSlug)}${url.search}`;
      return markMaterializedResponse(
        new Response(null, {
          status: 308,
          headers: {
            Location: targetPath,
          },
        })
      );
    }
    return null;
  }

  const resolved = await resolveSignalRecordById(decodedSegment, locale);
  if (!resolved) {
    return markMaterializedResponse(
      new Response("Not Found", {
        status: 404,
        headers: {
          "Cache-Control": EDGE_TTL_FAST_404,
          "CDN-Cache-Control": EDGE_TTL_FAST_404,
          "X-Robots-Tag": "noindex",
        },
      })
    );
  }

  if (decodedSegment !== resolved.canonicalSlug) {
    const targetPath = `/${locale}/signal/${encodeURIComponent(resolved.canonicalSlug)}${url.search}`;
    return markMaterializedResponse(
      new Response(null, {
        status: 308,
        headers: {
          Location: targetPath,
        },
      })
    );
  }

  return null;
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext
  ): Promise<Response> {
    syncWorkerEnvToProcessEnv(env);

    if (!IS_VITE_DEV) {
      const outerFast404 = resolveOuterFastNotFound(request);
      if (outerFast404) {
        return outerFast404;
      }
    }

    const policy = resolveEdgeCachePolicy(request);
    const edgeCache =
      !IS_VITE_DEV && policy.cacheable ? getDefaultEdgeCache() : null;

    const versionedCacheKey =
      !IS_VITE_DEV && policy.cacheable && policy.cacheKeyRequest
        ? toVersionedEdgeCacheRequest(policy.cacheKeyRequest)
        : null;

    // 1. 优先命中 Cloudflare 免费 Cache API (caches.default)：< 0.2ms CPU，0 数据库连接消耗
    if (versionedCacheKey && edgeCache) {
      try {
        const hit = await edgeCache.match(versionedCacheKey);
        if (hit) {
          return applyEdgeCacheHeaders(hit, policy, "HIT");
        }
      } catch {
        // Cache API 异常时平滑降级回源渲染
      }
    }

    // 2. 按请求建立短连接 I/O 作用域（请求结束通过 ctx.waitUntil 自动释放 Postgres Socket）
    const outerOrigin = new URL(request.url).origin;
    let usedDegradedFallback = false;
    try {
      const response = await runWithRequestScope(
        {
          assets: env.ASSETS,
          hyperdriveConnectionString: env.HYPERDRIVE?.connectionString,
          workerOrigin: outerOrigin,
          nativeFetch: workerNativeFetch,
          onCleanup: (cleanupPromise) => ctx.waitUntil(cleanupPromise),
        },
        async () => {
          try {
            const nativeTextResponse =
              await resolveWorkerNativeTextResponse(request);
            if (nativeTextResponse) return nativeTextResponse;
            const nativeHtmlResponse = await resolveWorkerNativeHtmlResponse(
              request,
              { cssHrefs: WORKER_CSS_HREFS, isDev: IS_VITE_DEV }
            );
            if (nativeHtmlResponse) return nativeHtmlResponse;
            const preStreamSignal = await resolvePreStreamSignalResponse(request);
            if (preStreamSignal) return preStreamSignal;
            return await handler.fetch(request, env, ctx);
          } finally {
            usedDegradedFallback = didRequestUseDegradedFallback();
          }
        }
      );

      const isCacheableResponse =
        !IS_VITE_DEV &&
        policy.cacheable &&
        !usedDegradedFallback &&
        (response.status === 200 ||
          response.status === 308 ||
          response.status === 404) &&
        !response.headers.has("set-cookie");

      if (!isCacheableResponse) {
        if (
          policy.isHeaderNegotiatedVariant ||
          request.headers.get("rsc") === "1" ||
          prefersMarkdownOverHtml(request.headers.get("accept"))
        ) {
          const headers = new Headers(response.headers);
          headers.set("Cache-Control", EDGE_VARIANT_CLIENT_CACHE_CONTROL);
          headers.set("CDN-Cache-Control", EDGE_VARIANT_CDN_CACHE_CONTROL);
          headers.set("Vary", policy.vary ?? EDGE_VARIANT_VARY);
          return new Response(response.body, {
            status: response.status,
            statusText: response.statusText,
            headers,
          });
        }
        return response;
      }

      const decorated = applyEdgeCacheHeaders(
        response,
        policy,
        "MISS"
      );

      if (edgeCache && versionedCacheKey) {
        const rawClone = decorated.clone();
        // CacheKey URL 已通过 __afr_rep=rsc|md 显式隔离表示层；
        // 内部 caches.default 副本统一写入公共 TTL（404 固定 1h，200/308 遵循 policy.cacheControl）并剥离 Vary / CDN-Cache-Control，
        // 确保 RSC / Markdown 内容协商变体在 Worker 内部仍享 12h/30d Cache API 命中，同时对外下发 no-store 防外层 CDN 串包
        const storeHeaders = new Headers(rawClone.headers);
        storeHeaders.set(
          "Cache-Control",
          decorated.status === 404 ? EDGE_TTL_FAST_404 : policy.cacheControl
        );
        storeHeaders.delete("cdn-cache-control");
        storeHeaders.delete("vary");
        const normalizedForStore = new Response(rawClone.body, {
          status: rawClone.status,
          statusText: rawClone.statusText,
          headers: storeHeaders,
        });
        ctx.waitUntil(
          edgeCache
            .put(versionedCacheKey, normalizedForStore)
            .catch(() => {})
        );
      }

      return decorated;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unhandled worker error";
      console.error(
        JSON.stringify({
          message: "worker_fetch_error",
          path: new URL(request.url).pathname,
          error: message.replace(/(postgres(?:ql)?:\/\/)([^@\s]+)@/gi, "$1***@"),
        })
      );
      return Response.json(
        { ok: false, code: "INTERNAL_SERVER_ERROR" },
        { status: 500, headers: { "Cache-Control": "no-store" } }
      );
    }
  },

  async scheduled(
    controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext
  ): Promise<void> {
    syncWorkerEnvToProcessEnv(env);

    const scheduledAt = controller.scheduledTime
      ? new Date(controller.scheduledTime)
      : new Date();
    const mode = resolveScheduledWatchdogMode(scheduledAt);
    if (mode === "skip_inactive_slot") {
      console.log(
        JSON.stringify({
          message: "watchdog_cron_completed",
          cron: controller.cron,
          scheduledTime: controller.scheduledTime,
          httpStatus: 200,
          ok: true,
          status: "skipped_inactive_slot",
          mode,
          dispatched: false,
        })
      );
      return;
    }

    const outcome = await runWithRequestScope(
      {
        assets: env.ASSETS,
        hyperdriveConnectionString: env.HYPERDRIVE?.connectionString,
        nativeFetch: workerNativeFetch,
        onCleanup: (cleanupPromise) => ctx.waitUntil(cleanupPromise),
      },
      () => executeWatchdogCheck({ mode, now: scheduledAt })
    );

    const logPayload = {
      message: "watchdog_cron_completed",
      cron: controller.cron,
      scheduledTime: controller.scheduledTime,
      httpStatus: outcome.httpStatus,
      ...outcome.body,
    };

    if (outcome.httpStatus >= 500) {
      console.error(JSON.stringify(logPayload));
    } else {
      console.log(JSON.stringify(logPayload));
    }
  },
} satisfies ExportedHandler<Env>;
