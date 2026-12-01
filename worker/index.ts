import handler from "vinext/server/app-router-entry";
import {
  didRequestUseDegradedFallback,
  runWithRequestScope,
} from "../src/db";
import { isValidLocale } from "../src/i18n/config";
import {
  EDGE_TTL_FAST_404,
  getDefaultEdgeCache,
  resolveEdgeCachePolicy,
  toVersionedEdgeCacheRequest,
} from "../src/lib/edge-cache";
import { getSignalDetailPayload } from "../src/lib/signals-repo";
import { buildSignalSeoSlug, extractCanonicalSignalId } from "../src/lib/utils";
import { executeWatchdogCheck } from "../src/lib/watchdog";
import { prefersMarkdownOverHtml } from "../src/middleware";

function syncWorkerEnvToProcessEnv(env: Env): void {
  const record = env as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === "string" && value.length > 0 && !process.env[key]) {
      process.env[key] = value;
    }
  }
}

function applyEdgeCacheHeaders(
  response: Response,
  cacheControl: string,
  cacheStatus: "HIT" | "MISS"
): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", cacheControl);
  headers.set("CDN-Cache-Control", cacheControl);
  headers.set("X-Radar-Edge-Cache", cacheStatus);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * 在进入 `<Suspense>` 流式渲染前对 `/[locale]/signal/[id]` 执行 HTTP 协议级前置决策：
 * 1. 访问 Google 已收录旧短链 `/[locale]/signal/sig-<hash>` 或非规范前缀时，直接返回真实 HTTP `308 Permanent Redirect`（避免因 `loading.tsx` 流式提前冲刷 200 头导致退化为客户端跳转）；
 * 2. 访问不存在的 `sig-*` 记录时，直接返回真实 HTTP `404 Not Found`（杜绝 Google Search Console 软 404）；
 * 3. 访问规范语义化长链接时，查询结果已写入内存缓存，后续 `SignalDetailPage` 零重复查库。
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
    return new Response("Not Found", {
      status: 404,
      headers: {
        "Cache-Control": EDGE_TTL_FAST_404,
        "CDN-Cache-Control": EDGE_TTL_FAST_404,
        "X-Robots-Tag": "noindex",
      },
    });
  }

  if (!extractCanonicalSignalId(decodedSegment)) {
    return new Response("Not Found", {
      status: 404,
      headers: {
        "Cache-Control": EDGE_TTL_FAST_404,
        "CDN-Cache-Control": EDGE_TTL_FAST_404,
        "X-Robots-Tag": "noindex",
      },
    });
  }

  const detail = await getSignalDetailPayload(locale, decodedSegment);
  if (!detail) {
    return new Response("Not Found", {
      status: 404,
      headers: {
        "Cache-Control": EDGE_TTL_FAST_404,
        "CDN-Cache-Control": EDGE_TTL_FAST_404,
        "X-Robots-Tag": "noindex",
      },
    });
  }

  const canonicalSlug =
    detail.item.slug || buildSignalSeoSlug(detail.item);
  if (decodedSegment !== canonicalSlug) {
    const targetPath = `/${locale}/signal/${encodeURIComponent(canonicalSlug)}${url.search}`;
    return new Response(null, {
      status: 308,
      headers: {
        Location: targetPath,
      },
    });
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

    const policy = resolveEdgeCachePolicy(request);
    const edgeCache = policy.cacheable ? getDefaultEdgeCache() : null;

    const versionedCacheKey =
      policy.cacheable && policy.cacheKeyRequest
        ? toVersionedEdgeCacheRequest(policy.cacheKeyRequest)
        : null;

    // 1. 优先命中 Cloudflare 免费 Cache API (caches.default)：< 0.2ms CPU，0 数据库连接消耗
    if (versionedCacheKey && edgeCache) {
      try {
        const hit = await edgeCache.match(versionedCacheKey);
        if (hit) {
          return applyEdgeCacheHeaders(hit, policy.cacheControl, "HIT");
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
          onCleanup: (cleanupPromise) => ctx.waitUntil(cleanupPromise),
        },
        async () => {
          const preStreamSignal = await resolvePreStreamSignalResponse(request);
          if (preStreamSignal) return preStreamSignal;
          const res = await handler.fetch(request, env, ctx);
          usedDegradedFallback = didRequestUseDegradedFallback();
          return res;
        }
      );

      const isCacheableResponse =
        policy.cacheable &&
        !usedDegradedFallback &&
        (response.status === 200 || response.status === 308) &&
        !response.headers.has("set-cookie");

      if (!isCacheableResponse) {
        return response;
      }

      const decorated = applyEdgeCacheHeaders(
        response,
        policy.cacheControl,
        "MISS"
      );

      if (edgeCache && versionedCacheKey) {
        const rawClone = decorated.clone();
        // CacheKey URL 已通过 __afr_rep=rsc|md 显式隔离表示层；剥离存储副本上的多字段 Vary 头，确保 caches.default.delete(url) 100% 精准命中清理
        const storeHeaders = new Headers(rawClone.headers);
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

    const outcome = await runWithRequestScope(
      {
        assets: env.ASSETS,
        hyperdriveConnectionString: env.HYPERDRIVE?.connectionString,
        onCleanup: (cleanupPromise) => ctx.waitUntil(cleanupPromise),
      },
      () => executeWatchdogCheck()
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
