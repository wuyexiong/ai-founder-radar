import { getNativeFetch } from "@/db";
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
export const EDGE_VARIANT_CLIENT_CACHE_CONTROL = "private, no-cache";
export const EDGE_VARIANT_CDN_CACHE_CONTROL = "no-store";
export const EDGE_VARIANT_VARY = "RSC, Accept, Accept-Encoding";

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
  clientCacheControl?: string;
  cdnCacheControl?: string;
  vary?: string;
  isHeaderNegotiatedVariant?: boolean;
  cacheKeyRequest?: Request;
}

function isRscRequest(request: Request): boolean {
  return request.headers.get("rsc") === "1";
}

function isUncacheableRscVariant(request: Request, url: URL): boolean {
  if (!isRscRequest(request)) return false;
  // 1. Bare RSC: 1 without ?_rsc triggers vinext's 307 canonicalization redirect -> ?_rsc; never cache in Edge Cache API
  if (!url.searchParams.has("_rsc")) return true;
  // 2. Partial/contextual Flight streams vary on mounted layouts/slots or interception context
  if (
    request.headers.has("x-vinext-mounted-layouts") ||
    request.headers.has("x-vinext-mounted-slots") ||
    request.headers.has("x-vinext-interception-context") ||
    request.headers.has("x-vinext-interception-id")
  ) {
    return true;
  }
  return false;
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

  // 1. 公开搜索 API：归一化查询参数（小写/裁剪），防止大小写碎片化缓存并短周期边缘防抖
  if (pathname === "/api/signals/search") {
    const keyUrl = new URL(url.origin + pathname);
    const rawQ = url.searchParams.get("q");
    if (rawQ !== null) {
      const normQ = rawQ.trim().toLowerCase().slice(0, 64);
      if (normQ) keyUrl.searchParams.set("q", normQ);
    }
    const rawLocale = url.searchParams.get("locale")?.trim();
    if (rawLocale) keyUrl.searchParams.set("locale", rawLocale);
    for (const param of ["category", "platform", "limit"] as const) {
      const val = url.searchParams.get(param)?.trim().toLowerCase();
      if (val) keyUrl.searchParams.set(param, val);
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

  const rsc = isRscRequest(request);
  const buildKey = (rep: "html" | "rsc" | "md" = rsc ? "rsc" : "html") => {
    const keyUrl = new URL(url.origin + pathname);
    if (rep !== "html") {
      keyUrl.searchParams.set("__afr_rep", rep);
      if (rep === "rsc") {
        const rscHash = url.searchParams.get("_rsc")?.trim();
        if (rscHash) {
          keyUrl.searchParams.set("_rsc", rscHash);
        }
      }
    }
    return new Request(keyUrl.toString(), { method: "GET" });
  };
  const makePublicPolicy = (
    ttl: string,
    rep: "html" | "rsc" | "md" = rsc ? "rsc" : "html",
    isHeaderVariant = rsc
  ): EdgeCachePolicy => ({
    cacheable: true,
    cacheControl: ttl,
    clientCacheControl: isHeaderVariant
      ? EDGE_VARIANT_CLIENT_CACHE_CONTROL
      : ttl,
    cdnCacheControl: isHeaderVariant ? EDGE_VARIANT_CDN_CACHE_CONTROL : ttl,
    ...(isHeaderVariant ? { vary: EDGE_VARIANT_VARY } : {}),
    isHeaderNegotiatedVariant: isHeaderVariant,
    cacheKeyRequest: buildKey(rep),
  });

  // 2. 12 小时常青索引层：Sitemap / Robots / Manifest / 根级 llms*.txt
  if (
    pathname === "/sitemap.xml" ||
    pathname.startsWith("/sitemaps/") ||
    pathname === "/llms.txt" ||
    pathname === "/llms-full.txt" ||
    pathname === "/robots.txt" ||
    pathname === "/manifest.webmanifest"
  ) {
    return makePublicPolicy(EDGE_TTL_12_HOURS, "html", false);
  }

  // 3. 30 天长效不可变/低频层：Markdown 孪生内部路由、OG 卡片回退路由
  if (
    pathname.startsWith("/md/") ||
    pathname.startsWith("/og/") ||
    pathname === "/opengraph-image"
  ) {
    return makePublicPolicy(EDGE_TTL_30_DAYS, "html", false);
  }

  // 单条信号显式 .md 后缀 URL（显式路径具备唯一 URL，可直接由外层 CDN 公共缓存）
  const mdTwinMatch = pathname.match(/^\/([^/]+)\/signal\/([^/]+)\.md$/i);
  if (mdTwinMatch && isValidLocale(mdTwinMatch[1])) {
    return makePublicPolicy(EDGE_TTL_30_DAYS, "md", false);
  }

  const segments = pathname.split("/").filter(Boolean);
  const first = segments[0];
  if (!first || !isValidLocale(first)) {
    return { cacheable: false, cacheControl: "no-store" };
  }

  if (rsc && isUncacheableRscVariant(request, url)) {
    return {
      cacheable: false,
      cacheControl: "private, no-store",
      clientCacheControl: EDGE_VARIANT_CLIENT_CACHE_CONTROL,
      cdnCacheControl: EDGE_VARIANT_CDN_CACHE_CONTROL,
      vary: EDGE_VARIANT_VARY,
      isHeaderNegotiatedVariant: true,
    };
  }

  // /[locale] 首页（若携带 legacy ?date= 参数则交给 middleware 执行 308 跳转）
  if (segments.length === 1) {
    if (url.searchParams.has("date")) {
      return { cacheable: false, cacheControl: "no-store" };
    }
    return makePublicPolicy(EDGE_TTL_12_HOURS);
  }

  const second = segments[1];
  const third = segments[2];

  // /[locale]/feed.xml, /[locale]/llms.txt, /[locale]/llms-full.txt -> 12h
  if (
    segments.length === 2 &&
    (second === "feed.xml" || second === "llms.txt" || second === "llms-full.txt")
  ) {
    return makePublicPolicy(EDGE_TTL_12_HOURS, "html", false);
  }

  // /[locale]/about, /[locale]/privacy -> 30d
  if (segments.length === 2 && (second === "about" || second === "privacy")) {
    return makePublicPolicy(EDGE_TTL_30_DAYS);
  }

  // /[locale]/topic/[tag], /[locale]/source/[platform] -> 12h
  if (segments.length === 3 && second === "topic" && isValidTopicSlug(third)) {
    return makePublicPolicy(EDGE_TTL_12_HOURS);
  }
  if (
    segments.length === 3 &&
    second === "source" &&
    isValidSourcePlatform(third)
  ) {
    return makePublicPolicy(EDGE_TTL_12_HOURS);
  }

  // /[locale]/daily/[date] -> 30d（当日与前日归档由 radar:sync 按需精准清理）
  if (
    segments.length === 3 &&
    second === "daily" &&
    isPlausibleArchiveDate(third)
  ) {
    return makePublicPolicy(EDGE_TTL_30_DAYS);
  }

  // /[locale]/signal/[id] -> 30d（同时覆盖规范语义化长链接 200 与旧短链 sig-<hash> 308 永久重定向）
  if (
    segments.length === 3 &&
    second === "signal" &&
    extractCanonicalSignalId(third)
  ) {
    const isMdNegotiated =
      !rsc && prefersMarkdownOverHtml(request.headers.get("accept"));
    const rep = isMdNegotiated ? "md" : rsc ? "rsc" : "html";
    return makePublicPolicy(EDGE_TTL_30_DAYS, rep, rsc || isMdNegotiated);
  }

  return { cacheable: false, cacheControl: "no-store" };
}

export const EDGE_CACHE_SCHEMA_VERSION = "7";

/**
 * 表示层发生不兼容升级时，只对**受影响的路径族**抬升版本号，而非全局抬升：
 * - 全局抬升会让 30 天档的 `/[locale]/signal/[id]`、`/daily/[date]` 等归档页一并变为不可达，
 *   等价于一次隐性 mass-purge，违反"绝不 mass-purge 归档页"的黄金原则 2；
 * - 因此首页 `/[locale]` 从 React SSR 切换到 Worker 原生渲染时，仅对首页使用 `v8`，
 *   其余路由继续复用 `v7` 的既有热缓存（它们的 HTML 产物本次并未改变）。
 */
export const EDGE_CACHE_HOME_SCHEMA_VERSION = "10";

const LOCALIZED_HOME_PATH_RE = /^\/([^/]+)$/;

function isLocalizedHomePath(pathname: string): boolean {
  // `/en/` 与 `/en` 属同一页面族，必须落到同一版本号，否则抬版后旧 key 会残留 12h
  const normalized =
    pathname.length > 1 && pathname.endsWith("/")
      ? pathname.slice(0, -1)
      : pathname;
  const match = LOCALIZED_HOME_PATH_RE.exec(normalized);
  return Boolean(match && isValidLocale(match[1]));
}

/**
 * 解析某条路径应使用的缓存 Schema 版本号（读写与清理必须走同一函数，否则会清错 key）。
 */
export function resolveEdgeCacheSchemaVersion(pathname: string): string {
  return isLocalizedHomePath(pathname)
    ? EDGE_CACHE_HOME_SCHEMA_VERSION
    : EDGE_CACHE_SCHEMA_VERSION;
}

/**
 * 为 `caches.default` 读写附加内部缓存 Schema 版本号，隔离不同表示层升级且彻底消除旧缓存污染。
 * 版本号按路径族解析：首页族独立抬版，归档页族保持基线版本以免被连带失效。
 */
export function toVersionedEdgeCacheRequest(cacheKeyRequest: Request): Request {
  const url = new URL(cacheKeyRequest.url);
  url.searchParams.set("__cv", resolveEdgeCacheSchemaVersion(url.pathname));
  return new Request(url.toString(), { method: "GET" });
}

function getPurgeVariantsForPath(
  rawPath: string
): ReadonlyArray<"html" | "rsc" | "md"> {
  if (
    rawPath === "/sitemap.xml" ||
    rawPath.startsWith("/sitemaps/") ||
    rawPath === "/llms.txt" ||
    rawPath === "/llms-full.txt" ||
    rawPath === "/robots.txt" ||
    rawPath === "/manifest.webmanifest" ||
    rawPath.startsWith("/md/") ||
    rawPath.startsWith("/og/") ||
    rawPath.toLowerCase().endsWith(".md") ||
    /^\/[^/]+\/(?:feed\.xml|llms\.txt|llms-full\.txt)$/i.test(rawPath)
  ) {
    return ["html"];
  }
  if (/^\/[^/]+\/signal\/[^/]+$/i.test(rawPath)) {
    return ["html", "rsc", "md"];
  }
  return ["html", "rsc"];
}

/**
 * 将逻辑路径展开为 Cloudflare Zone Purge 所需的完整 URL 列表：
 * - 同时包含裸路径（供外层 CDN / 显式扩展名命中）与 Worker 内部 `caches.default` 使用的版本化表示层 Key
 *   （首页族 `?__cv=10`、其余路径族 `?__cv=7`，以及 `?__afr_rep=rsc` 变体），确保全球 300+ 机房在 `radar:sync` 后同步失效，
 *   杜绝仅清裸 URL 导致的 12h~30d 旧缓存残留。
 */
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

/**
 * 清理当前节点 `caches.default` 中指定路径的 HTML / RSC / Markdown 缓存条目
 */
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

/**
 * 可选的 Cloudflare Zone Purge API 全球边缘缓存精准刷新：
 * - 未配置 `CF_ZONE_ID` 或 `CF_CACHE_PURGE_TOKEN` 时自动跳过（返回 `{ attempted: false, ok: true }`）；
 * - 配置后严格按 Cloudflare 免费版单次上限（30 条 URL / 批）以有界并发（默认 3）分批精准清理受影响 URL，绝不执行 `purge_everything`；
 * - 单批失败不会中断其余批次，避免部分瞬时故障阻断核心首页与索引页的全球刷新。
 */
export async function purgeCloudflareZoneUrls(params: {
  urls: readonly string[];
  zoneId?: string | null;
  apiToken?: string | null;
  concurrency?: number;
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
        const nativeFetch = getNativeFetch();
        const res = await nativeFetch(endpoint, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ files: batch }),
          signal: AbortSignal.timeout(10_000),
        });

        if (!res.ok) {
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
