import { markMaterializedResponse } from "@/db";
import { getSiteUrl, isValidLocale, type Locale } from "@/i18n/config";
import {
  EDGE_TTL_FAST_404,
  EDGE_VARIANT_VARY,
} from "@/lib/edge-cache";
import {
  buildLlmsFullTxt,
  buildLlmsTxt,
  buildRssFeedXml,
  buildSignalMarkdownTwin,
} from "@/lib/feeds";
import {
  getAllAvailableDates,
  getLatestDailyOverview,
  getRecentLocalizedSignals,
  getSeoHubIndex,
  getSignalDetailPayload,
  isWorkerProdRuntime,
} from "@/lib/signals-repo";
import {
  buildSitemapShardEntries,
  listSitemapShards,
  renderSitemapIndexXml,
  renderSitemapUrlsetXml,
} from "@/lib/sitemaps";
import { buildSignalSeoSlug, extractCanonicalSignalId } from "@/lib/utils";
import { prefersMarkdownOverHtml } from "@/middleware";

const CACHE_12_HOURS_HEADER =
  "public, s-maxage=43200, stale-while-revalidate=86400";
const CACHE_30_DAYS_HEADER =
  "public, s-maxage=2592000, stale-while-revalidate=2592000";

function nativeNotFound(isHead: boolean, isNegotiatedVariant = false): Response {
  const headers: Record<string, string> = {
    "Cache-Control": EDGE_TTL_FAST_404,
    "CDN-Cache-Control": isNegotiatedVariant ? "no-store" : EDGE_TTL_FAST_404,
    "X-Robots-Tag": "noindex",
    "X-Content-Type-Options": "nosniff",
  };
  if (isNegotiatedVariant) {
    headers["Vary"] = EDGE_VARIANT_VARY;
  }
  return markMaterializedResponse(
    new Response(isHead ? null : "Not Found", {
      status: 404,
      headers,
    })
  );
}

function nativeOk(
  body: string,
  contentType: string,
  cacheControl: string,
  isHead: boolean,
  extraHeaders?: Record<string, string>
): Response {
  return markMaterializedResponse(
    new Response(isHead ? null : body, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": cacheControl,
        "X-Content-Type-Options": "nosniff",
        ...extraHeaders,
      },
    })
  );
}

async function renderSignalMarkdownResponse(params: {
  locale: string;
  rawSegment: string;
  isHead: boolean;
  isNegotiatedVariant: boolean;
}): Promise<Response> {
  if (!isValidLocale(params.locale)) {
    return nativeNotFound(params.isHead, params.isNegotiatedVariant);
  }

  let decodedSegment = params.rawSegment;
  try {
    decodedSegment = decodeURIComponent(params.rawSegment);
  } catch {
    return nativeNotFound(params.isHead, params.isNegotiatedVariant);
  }
  decodedSegment = decodedSegment.replace(/\.md$/i, "");

  if (!extractCanonicalSignalId(decodedSegment)) {
    return nativeNotFound(params.isHead, params.isNegotiatedVariant);
  }

  const payload = await getSignalDetailPayload(params.locale, decodedSegment);
  if (!payload) {
    return nativeNotFound(params.isHead, params.isNegotiatedVariant);
  }

  const siteUrl = getSiteUrl();
  const canonicalSlug =
    payload.item.slug ||
    buildSignalSeoSlug({
      id: payload.item.id,
      titleOrig: payload.item.titleOrig,
      title: payload.item.title,
      metricsBadge: payload.item.metricsBadge,
    });
  const canonicalHtmlUrl = `${siteUrl}/${params.locale}/signal/${encodeURIComponent(canonicalSlug)}`;
  const markdownBody = buildSignalMarkdownTwin({ siteUrl, payload });

  return nativeOk(
    markdownBody,
    "text/markdown; charset=utf-8",
    CACHE_30_DAYS_HEADER,
    params.isHead,
    {
      "X-Robots-Tag": "noindex",
      Link: `<${canonicalHtmlUrl}>; rel="canonical"`,
      ...(params.isNegotiatedVariant ? { Vary: EDGE_VARIANT_VARY } : {}),
    }
  );
}

async function renderLocalizedFeedResponse(
  locale: Locale,
  isHead: boolean
): Promise<Response> {
  const siteUrl = getSiteUrl();
  const limit = isWorkerProdRuntime() ? 25 : 40;
  const { latestDateKey, items } = await getRecentLocalizedSignals(locale, limit);
  const xml = buildRssFeedXml({
    siteUrl,
    locale,
    latestDateKey,
    items,
  });
  return nativeOk(
    xml,
    "application/rss+xml; charset=utf-8",
    CACHE_12_HOURS_HEADER,
    isHead
  );
}

async function renderLlmsTxtResponse(
  isHead: boolean,
  locale?: Locale
): Promise<Response> {
  const siteUrl = getSiteUrl();
  const [hubDirectory, availableDates] = await Promise.all([
    getSeoHubIndex(),
    getAllAvailableDates(),
  ]);
  const body = buildLlmsTxt({
    siteUrl,
    hubDirectory,
    availableDates,
    ...(locale ? { locale } : {}),
  });
  return nativeOk(
    body,
    "text/plain; charset=utf-8",
    CACHE_12_HOURS_HEADER,
    isHead
  );
}

async function renderLlmsFullTxtResponse(
  isHead: boolean,
  locale?: Locale
): Promise<Response> {
  const targetLocale: Locale = locale ?? "en";
  const siteUrl = getSiteUrl();
  const limit = isWorkerProdRuntime() ? 30 : 50;
  const [overview, recent, hubDirectory] = await Promise.all([
    getLatestDailyOverview(targetLocale),
    getRecentLocalizedSignals(targetLocale, limit),
    getSeoHubIndex(),
  ]);
  const body = buildLlmsFullTxt({
    siteUrl,
    latestDateKey: recent.latestDateKey || overview.dateKey,
    overview,
    items: recent.items,
    hubDirectory,
    ...(locale ? { locale } : {}),
  });
  return nativeOk(
    body,
    "text/plain; charset=utf-8",
    CACHE_12_HOURS_HEADER,
    isHead
  );
}

/**
 * 在进入 `vinext` 路由与 React 运行时之前，直接由 Worker 原生生成纯文本 / XML / Markdown 响应：
 * - 完全消除 `src/middleware.ts` `NextResponse.rewrite` 与 App Router RSC 开销；
 * - 覆盖 `/sitemap.xml`、`/sitemaps/[shard]`、`/[locale]/feed.xml`、`/llms*.txt`、`/[locale]/llms*.txt`、
 *   `/[locale]/signal/[id].md`、`/md/[locale]/signal/[id]` 与 `Accept: text/markdown` 内容协商。
 */
export async function resolveWorkerNativeTextResponse(
  request: Request
): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return null;
  }

  const isHead = request.method === "HEAD";
  const { pathname } = new URL(request.url);

  // 1. Sitemap Index
  if (pathname === "/sitemap.xml") {
    const siteUrl = getSiteUrl();
    const shards = await listSitemapShards();
    const xml = renderSitemapIndexXml(siteUrl, shards);
    return nativeOk(
      xml,
      "application/xml; charset=utf-8",
      CACHE_12_HOURS_HEADER,
      isHead
    );
  }

  // 2. Sitemap Shards (/sitemaps/[shard].xml)
  if (pathname.startsWith("/sitemaps/")) {
    const rawShard = pathname.slice("/sitemaps/".length);
    if (!rawShard || rawShard.includes("/")) {
      return nativeNotFound(isHead);
    }
    let shard: string;
    try {
      shard = decodeURIComponent(rawShard);
    } catch {
      return nativeNotFound(isHead);
    }
    if (!shard.endsWith(".xml")) {
      return nativeNotFound(isHead);
    }
    const entries = await buildSitemapShardEntries(shard);
    if (!entries || entries.length === 0) {
      return nativeNotFound(isHead);
    }
    const xml = renderSitemapUrlsetXml(entries);
    return nativeOk(
      xml,
      "application/xml; charset=utf-8",
      CACHE_12_HOURS_HEADER,
      isHead
    );
  }

  // 3. Root llms.txt & llms-full.txt
  if (pathname === "/llms.txt") {
    return renderLlmsTxtResponse(isHead);
  }
  if (pathname === "/llms-full.txt") {
    return renderLlmsFullTxtResponse(isHead);
  }

  // 4. Explicit Signal Markdown Twin: /[locale]/signal/[id].md
  const explicitMdMatch = pathname.match(/^\/([^/]+)\/signal\/([^/]+)\.md$/i);
  if (explicitMdMatch) {
    return renderSignalMarkdownResponse({
      locale: explicitMdMatch[1]!,
      rawSegment: explicitMdMatch[2]!,
      isHead,
      isNegotiatedVariant: false,
    });
  }

  // 5. Internal Markdown Twin route: /md/[locale]/signal/[id]
  const internalMdMatch = pathname.match(/^\/md\/([^/]+)\/signal\/([^/]+)$/i);
  if (internalMdMatch) {
    return renderSignalMarkdownResponse({
      locale: internalMdMatch[1]!,
      rawSegment: internalMdMatch[2]!,
      isHead,
      isNegotiatedVariant: false,
    });
  }

  const segments = pathname.split("/").filter(Boolean);
  if (segments.length < 2) return null;

  const [first, second, third] = segments;
  if (!first || !isValidLocale(first)) return null;

  // 6. Localized RSS Feed & llms*.txt
  if (segments.length === 2) {
    if (second === "feed.xml") {
      return renderLocalizedFeedResponse(first, isHead);
    }
    if (second === "llms.txt") {
      return renderLlmsTxtResponse(isHead, first);
    }
    if (second === "llms-full.txt") {
      return renderLlmsFullTxtResponse(isHead, first);
    }
    return null;
  }

  // 7. Content-negotiated Signal Markdown Twin: Accept: text/markdown on /[locale]/signal/[id]
  if (
    segments.length === 3 &&
    second === "signal" &&
    third &&
    request.headers.get("rsc") !== "1" &&
    prefersMarkdownOverHtml(request.headers.get("accept"))
  ) {
    return renderSignalMarkdownResponse({
      locale: first,
      rawSegment: third,
      isHead,
      isNegotiatedVariant: true,
    });
  }

  return null;
}
