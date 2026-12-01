import { isPlausibleArchiveDate, isValidLocale } from "@/i18n/config";
import { prefersMarkdownOverHtml } from "@/middleware";
import { isValidSourcePlatform, isValidTopicSlug } from "@/lib/seo-taxonomy";
import { extractCanonicalSignalId } from "@/lib/utils";

export const EDGE_TTL_30_DAYS =
  "public, max-age=3600, s-maxage=2592000, stale-while-revalidate=2592000";
export const EDGE_TTL_12_HOURS =
  "public, max-age=300, s-maxage=43200, stale-while-revalidate=86400";
export const EDGE_TTL_SEARCH =
  "public, max-age=60, s-maxage=60, stale-while-revalidate=300";
export const EDGE_TTL_FAST_404 =
  "public, max-age=300, s-maxage=3600";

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
  cacheKeyRequest?: Request;
}

function isRscRequest(request: Request, url: URL): boolean {
  const accept = request.headers.get("accept") ?? "";
  return (
    request.headers.get("rsc") === "1" ||
    url.searchParams.has("_rsc") ||
    accept.includes("text/x-component")
  );
}

/**
 * 为公开 GET 路由计算标准 `Cache-Control` / `CDN-Cache-Control` 策略与规范化 `caches.default` Key：
 * - 自动剥离不影响 SSR 输出的营销归因参数（如 `?utm_source=rss`），避免边缘缓存碎片化与冗余查库；
 * - 严格隔离 HTML、RSC Flight (`RSC: 1`) 与 Markdown 内容协商 (`Accept: text/markdown`) 三种表示层 Key，杜绝串包。
 */
export function resolveEdgeCachePolicy(request: Request): EdgeCachePolicy {
  if (request.method !== "GET" || request.headers.has("authorization")) {
    return { cacheable: false, cacheControl: "no-store" };
  }

  const url = new URL(request.url);
  const { pathname } = url;

  // 1. 公开搜索 API：保留语义查询参数，短周期边缘缓存防抖
  if (pathname === "/api/signals/search") {
    const keyUrl = new URL(url.origin + pathname);
    for (const param of ["q", "locale", "category", "platform", "limit"]) {
      const val = url.searchParams.get(param);
      if (val !== null) keyUrl.searchParams.set(param, val);
    }
    return {
      cacheable: true,
      cacheControl: EDGE_TTL_SEARCH,
      cacheKeyRequest: new Request(keyUrl.toString(), { method: "GET" }),
    };
  }

  // 其余 /api/* 接口（revalidate / newsletter / feedback / watchdog）一律禁缓存
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return { cacheable: false, cacheControl: "no-store" };
  }

  // 根路径与无前缀重定向路由依赖 Cookie + Accept-Language 动态协商，不入公共边缘缓存
  if (
    pathname === "/" ||
    pathname === "/feed.xml" ||
    pathname === "/rss.xml" ||
    /^\/signal\/[^/]+\.md$/i.test(pathname)
  ) {
    return { cacheable: false, cacheControl: "private, no-store" };
  }

  const rsc = isRscRequest(request, url);
  const buildKey = (rep: "html" | "rsc" | "md" = rsc ? "rsc" : "html") => {
    const keyUrl = new URL(url.origin + pathname);
    if (rep !== "html") {
      keyUrl.searchParams.set("__afr_rep", rep);
    }
    return new Request(keyUrl.toString(), { method: "GET" });
  };

  // 2. 12 小时常青索引层：Sitemap / Robots / Manifest / 根级 llms*.txt
  if (
    pathname === "/sitemap.xml" ||
    pathname.startsWith("/sitemaps/") ||
    pathname === "/llms.txt" ||
    pathname === "/llms-full.txt" ||
    pathname === "/robots.txt" ||
    pathname === "/manifest.webmanifest"
  ) {
    return {
      cacheable: true,
      cacheControl: EDGE_TTL_12_HOURS,
      cacheKeyRequest: buildKey("html"),
    };
  }

  // 3. 30 天长效不可变/低频层：Markdown 孪生内部路由、OG 卡片回退路由
  if (
    pathname.startsWith("/md/") ||
    pathname.startsWith("/og/") ||
    pathname === "/opengraph-image"
  ) {
    return {
      cacheable: true,
      cacheControl: EDGE_TTL_30_DAYS,
      cacheKeyRequest: buildKey("html"),
    };
  }

  // 单条信号显式 .md 后缀 URL
  const mdTwinMatch = pathname.match(/^\/([^/]+)\/signal\/([^/]+)\.md$/i);
  if (mdTwinMatch && isValidLocale(mdTwinMatch[1])) {
    return {
      cacheable: true,
      cacheControl: EDGE_TTL_30_DAYS,
      cacheKeyRequest: buildKey("md"),
    };
  }

  const segments = pathname.split("/").filter(Boolean);
  const first = segments[0];
  if (!first || !isValidLocale(first)) {
    return { cacheable: false, cacheControl: "no-store" };
  }

  // /[locale] 首页（若携带 legacy ?date= 参数则交给 middleware 执行 308 跳转）
  if (segments.length === 1) {
    if (url.searchParams.has("date")) {
      return { cacheable: false, cacheControl: "no-store" };
    }
    return {
      cacheable: true,
      cacheControl: EDGE_TTL_12_HOURS,
      cacheKeyRequest: buildKey(),
    };
  }

  const second = segments[1];
  const third = segments[2];

  // /[locale]/feed.xml, /[locale]/llms.txt, /[locale]/llms-full.txt -> 12h
  if (
    segments.length === 2 &&
    (second === "feed.xml" || second === "llms.txt" || second === "llms-full.txt")
  ) {
    return {
      cacheable: true,
      cacheControl: EDGE_TTL_12_HOURS,
      cacheKeyRequest: buildKey("html"),
    };
  }

  // /[locale]/about, /[locale]/privacy -> 30d
  if (segments.length === 2 && (second === "about" || second === "privacy")) {
    return {
      cacheable: true,
      cacheControl: EDGE_TTL_30_DAYS,
      cacheKeyRequest: buildKey(),
    };
  }

  // /[locale]/topic/[tag], /[locale]/source/[platform] -> 12h
  if (segments.length === 3 && second === "topic" && isValidTopicSlug(third)) {
    return {
      cacheable: true,
      cacheControl: EDGE_TTL_12_HOURS,
      cacheKeyRequest: buildKey(),
    };
  }
  if (
    segments.length === 3 &&
    second === "source" &&
    isValidSourcePlatform(third)
  ) {
    return {
      cacheable: true,
      cacheControl: EDGE_TTL_12_HOURS,
      cacheKeyRequest: buildKey(),
    };
  }

  // /[locale]/daily/[date] -> 30d（当日与前日归档由 radar:sync 按需精准清理）
  if (
    segments.length === 3 &&
    second === "daily" &&
    isPlausibleArchiveDate(third)
  ) {
    return {
      cacheable: true,
      cacheControl: EDGE_TTL_30_DAYS,
      cacheKeyRequest: buildKey(),
    };
  }

  // /[locale]/signal/[id] -> 30d（同时覆盖规范语义化长链接 200 与旧短链 sig-<hash> 308 永久重定向）
  if (
    segments.length === 3 &&
    second === "signal" &&
    extractCanonicalSignalId(third)
  ) {
    const isMdNegotiated =
      !rsc && prefersMarkdownOverHtml(request.headers.get("accept"));
    return {
      cacheable: true,
      cacheControl: EDGE_TTL_30_DAYS,
      cacheKeyRequest: buildKey(isMdNegotiated ? "md" : rsc ? "rsc" : "html"),
    };
  }

  return { cacheable: false, cacheControl: "no-store" };
}

export const EDGE_CACHE_SCHEMA_VERSION = "2";

/**
 * 为 `caches.default` 读写附加内部缓存 Schema 版本号，隔离不同表示层升级且彻底消除旧缓存污染。
 */
export function toVersionedEdgeCacheRequest(cacheKeyRequest: Request): Request {
  const url = new URL(cacheKeyRequest.url);
  url.searchParams.set("__cv", EDGE_CACHE_SCHEMA_VERSION);
  return new Request(url.toString(), { method: "GET" });
}

/**
 * 清理当前节点 `caches.default` 中指定路径的 HTML / RSC / Markdown 缓存条目
 */
export async function purgeEdgeCachePaths(params: {
  origins: readonly string[];
  paths: readonly string[];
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

  const deleteTasks: Array<Promise<boolean>> = [];
  for (const origin of uniqueOrigins) {
    for (const rawPath of params.paths) {
      if (!rawPath.startsWith("/")) continue;
      const baseUrl = `${origin}${rawPath}`;
      const htmlReq = new Request(baseUrl, { method: "GET" });
      const rscReq = new Request(`${baseUrl}?__afr_rep=rsc`, { method: "GET" });
      deleteTasks.push(
        edgeCache.delete(htmlReq).catch(() => false),
        edgeCache.delete(rscReq).catch(() => false),
        edgeCache.delete(toVersionedEdgeCacheRequest(htmlReq)).catch(() => false),
        edgeCache.delete(toVersionedEdgeCacheRequest(rscReq)).catch(() => false)
      );
    }
  }

  const results = await Promise.all(deleteTasks);
  return results.filter(Boolean).length;
}

export interface CloudflareZonePurgeResult {
  attempted: boolean;
  ok: boolean;
  purgedCount: number;
  batches: number;
  errorCode?: string;
}

const CF_ZONE_ID_RE = /^[a-fA-F0-9]{32}$/;
const CF_PURGE_FILES_BATCH_LIMIT = 30;

/**
 * 可选的 Cloudflare Zone Purge API 全球边缘缓存精准刷新：
 * - 未配置 `CF_ZONE_ID` 或 `CF_CACHE_PURGE_TOKEN` 时自动跳过（返回 `{ attempted: false, ok: true }`）；
 * - 配置后严格按 Cloudflare 免费版单次上限（30 条 URL / 批）分批精准清理受影响 URL，绝不执行 `purge_everything`。
 */
export async function purgeCloudflareZoneUrls(params: {
  urls: readonly string[];
  zoneId?: string | null;
  apiToken?: string | null;
}): Promise<CloudflareZonePurgeResult> {
  const zoneId = (params.zoneId ?? process.env.CF_ZONE_ID ?? "").trim();
  const apiToken = (
    params.apiToken ??
    process.env.CF_CACHE_PURGE_TOKEN ??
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
  let purgedCount = 0;
  let batches = 0;

  for (
    let offset = 0;
    offset < cleanUrls.length;
    offset += CF_PURGE_FILES_BATCH_LIMIT
  ) {
    const batch = cleanUrls.slice(offset, offset + CF_PURGE_FILES_BATCH_LIMIT);
    batches += 1;
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ files: batch }),
        signal: AbortSignal.timeout(10_000),
      });

      if (!res.ok) {
        return {
          attempted: true,
          ok: false,
          purgedCount,
          batches,
          errorCode: `CF_PURGE_HTTP_${res.status}`,
        };
      }

      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
      } | null;
      if (!json?.success) {
        return {
          attempted: true,
          ok: false,
          purgedCount,
          batches,
          errorCode: "CF_PURGE_API_REJECTED",
        };
      }
      purgedCount += batch.length;
    } catch {
      return {
        attempted: true,
        ok: false,
        purgedCount,
        batches,
        errorCode: "CF_PURGE_NETWORK_ERROR",
      };
    }
  }

  return {
    attempted: true,
    ok: true,
    purgedCount,
    batches,
  };
}
