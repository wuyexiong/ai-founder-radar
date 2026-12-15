import type { Hono } from "hono";
import { getSiteUrl, isValidLocale, type Locale } from "@/i18n/config";
import { EDGE_TTL_FAST_404 } from "@/lib/edge-cache";
import { buildLlmsFullTxt, buildLlmsTxt, buildRssFeedXml } from "@/lib/feeds";
import {
  getAllAvailableDatesWithStatus,
  getCorpusRuntimeSnapshot,
  getLatestDailyOverviewWithStatus,
  getRecentLocalizedSignals,
  getSeoHubIndexWithStatus,
} from "@/lib/signals-repo";
import {
  buildSitemapShardEntriesWithStatus,
  listSitemapShardsWithStatus,
  renderSitemapIndexXml,
  renderSitemapUrlsetXml,
} from "@/lib/sitemaps";
import { RADAR_DEGRADED_HEADER, type HonoAppEnv, type WorkerEnv } from "@/worker/types";

const CACHE_12_HOURS_HEADER =
  "public, s-maxage=43200, stale-while-revalidate=86400";

function textResponse(
  body: string,
  contentType: string,
  cacheControl: string,
  isHead: boolean,
  degraded = false
): Response {
  const headers: Record<string, string> = {
    "Content-Type": contentType,
    "Cache-Control": cacheControl,
  };
  if (degraded) {
    headers[RADAR_DEGRADED_HEADER] = "1";
  }
  return new Response(isHead ? null : body, {
    status: 200,
    headers,
  });
}

function feedNotFound(isHead: boolean): Response {
  return new Response(isHead ? null : "Not Found", {
    status: 404,
    headers: {
      "Cache-Control": EDGE_TTL_FAST_404,
      "CDN-Cache-Control": EDGE_TTL_FAST_404,
      "X-Robots-Tag": "noindex",
    },
  });
}

function feedServiceUnavailable(isHead: boolean): Response {
  return new Response(isHead ? null : "Service Temporarily Unavailable", {
    status: 503,
    headers: {
      "Cache-Control": "no-store",
      "CDN-Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}

async function handleLlmsTxt(
  env: WorkerEnv | undefined,
  isHead: boolean,
  locale?: Locale
): Promise<Response> {
  const siteUrl = getSiteUrl(env);
  const corpusSnapshot = await getCorpusRuntimeSnapshot({ env });
  const ctx = { env, corpusSnapshot };
  const [hubRes, datesRes, recent] = await Promise.all([
    getSeoHubIndexWithStatus(ctx),
    getAllAvailableDatesWithStatus(ctx),
    getRecentLocalizedSignals(locale ?? "en", 24, ctx),
  ]);
  const body = buildLlmsTxt({
    siteUrl,
    hubDirectory: hubRes.data,
    availableDates: datesRes.data,
    featuredSignals: recent.items,
    ...(locale ? { locale } : {}),
  });
  return textResponse(
    body,
    "text/plain; charset=utf-8",
    CACHE_12_HOURS_HEADER,
    isHead,
    hubRes.degraded || datesRes.degraded || recent.degraded
  );
}

async function handleLlmsFullTxt(
  env: WorkerEnv | undefined,
  isHead: boolean,
  locale?: Locale
): Promise<Response> {
  const targetLocale: Locale = locale ?? "en";
  const siteUrl = getSiteUrl(env);
  const corpusSnapshot = await getCorpusRuntimeSnapshot({ env });
  const ctx = { env, corpusSnapshot };
  const [overviewRes, recent, hubRes] = await Promise.all([
    getLatestDailyOverviewWithStatus(targetLocale, ctx),
    getRecentLocalizedSignals(targetLocale, 50, ctx),
    getSeoHubIndexWithStatus(ctx),
  ]);
  const body = buildLlmsFullTxt({
    siteUrl,
    latestDateKey: recent.latestDateKey || overviewRes.data.dateKey,
    overview: overviewRes.data,
    items: recent.items,
    hubDirectory: hubRes.data,
    ...(locale ? { locale } : {}),
  });
  return textResponse(
    body,
    "text/plain; charset=utf-8",
    CACHE_12_HOURS_HEADER,
    isHead,
    overviewRes.degraded || recent.degraded || hubRes.degraded
  );
}

export function registerFeedRoutes(app: Hono<HonoAppEnv>): void {
  app.on(["GET", "HEAD"], "/sitemap.xml", async (c) => {
    const isHead = c.req.method === "HEAD";
    const siteUrl = getSiteUrl(c.env);
    const { shards, degraded } = await listSitemapShardsWithStatus({
      env: c.env,
    });
    const xml = renderSitemapIndexXml(siteUrl, shards);
    return textResponse(
      xml,
      "application/xml; charset=utf-8",
      CACHE_12_HOURS_HEADER,
      isHead,
      degraded
    );
  });

  app.on(["GET", "HEAD"], "/sitemaps/:shard", async (c) => {
    const isHead = c.req.method === "HEAD";
    const shard = c.req.param("shard");
    if (!shard || !shard.endsWith(".xml")) {
      return feedNotFound(isHead);
    }
    const { entries, degraded } = await buildSitemapShardEntriesWithStatus(
      shard,
      { env: c.env }
    );
    if (!entries || entries.length === 0) {
      return degraded
        ? feedServiceUnavailable(isHead)
        : feedNotFound(isHead);
    }
    const xml = renderSitemapUrlsetXml(entries);
    return textResponse(
      xml,
      "application/xml; charset=utf-8",
      CACHE_12_HOURS_HEADER,
      isHead,
      degraded
    );
  });

  app.on(["GET", "HEAD"], "/llms.txt", (c) =>
    handleLlmsTxt(c.env, c.req.method === "HEAD")
  );

  app.on(["GET", "HEAD"], "/llms-full.txt", (c) =>
    handleLlmsFullTxt(c.env, c.req.method === "HEAD")
  );

  app.on(["GET", "HEAD"], "/:locale/feed.xml", async (c) => {
    const isHead = c.req.method === "HEAD";
    const localeParam = c.req.param("locale");
    if (!isValidLocale(localeParam)) {
      return feedNotFound(isHead);
    }
    const siteUrl = getSiteUrl(c.env);
    const recent = await getRecentLocalizedSignals(localeParam, 35, {
      env: c.env,
    });
    const xml = buildRssFeedXml({
      siteUrl,
      locale: localeParam,
      latestDateKey: recent.latestDateKey,
      items: recent.items,
    });
    return textResponse(
      xml,
      "application/rss+xml; charset=utf-8",
      CACHE_12_HOURS_HEADER,
      isHead,
      recent.degraded
    );
  });

  app.on(["GET", "HEAD"], "/:locale/llms.txt", (c) => {
    const isHead = c.req.method === "HEAD";
    const localeParam = c.req.param("locale");
    if (!isValidLocale(localeParam)) {
      return feedNotFound(isHead);
    }
    return handleLlmsTxt(c.env, isHead, localeParam);
  });

  app.on(["GET", "HEAD"], "/:locale/llms-full.txt", (c) => {
    const isHead = c.req.method === "HEAD";
    const localeParam = c.req.param("locale");
    if (!isValidLocale(localeParam)) {
      return feedNotFound(isHead);
    }
    return handleLlmsFullTxt(c.env, isHead, localeParam);
  });
}
