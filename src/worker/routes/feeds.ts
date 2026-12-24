import type { Hono } from "hono";
import { hasD1Configured, resolveD1Executor } from "@/db/d1";
import { getSiteUrl, isValidLocale, type Locale } from "@/i18n/config";
import { EDGE_TTL_FAST_404 } from "@/lib/edge-cache";
import {
  buildLlmsFullTxt,
  buildLlmsTxt,
  buildRssFeedXml,
  prioritizeSignalsForGeoContext,
  type LlmsDossierSummary,
} from "@/lib/feeds";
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

async function queryRecentWeeklySummariesSafe(
  env: WorkerEnv | undefined
): Promise<Array<{ weekKey: string; startDate: string; endDate: string }>> {
  if (!hasD1Configured(env)) return [];
  const d1 = resolveD1Executor(env, { preferReadReplica: true });
  if (!d1) return [];
  try {
    const res = await d1.query<{
      week_key: string;
      start_date: string;
      end_date: string;
    }>(
      `SELECT week_key, start_date, end_date
       FROM weekly_revenue_reports
       ORDER BY week_key DESC
       LIMIT 12`
    );
    return res.results
      .map((r) => ({
        weekKey: String(r.week_key ?? "").trim(),
        startDate: String(r.start_date ?? "").trim(),
        endDate: String(r.end_date ?? "").trim(),
      }))
      .filter((r) => Boolean(r.weekKey && r.startDate && r.endDate));
  } catch {
    return [];
  }
}

async function queryDossierMetaForIdsSafe(
  env: WorkerEnv | undefined,
  ids: readonly string[]
): Promise<Record<string, LlmsDossierSummary>> {
  const slice = ids.slice(0, 60);
  if (slice.length === 0 || !hasD1Configured(env)) return {};
  const d1 = resolveD1Executor(env, { preferReadReplica: true });
  if (!d1) return {};
  try {
    const placeholders = slice.map((_, idx) => `?${idx + 1}`).join(", ");
    const res = await d1.query<{
      signal_id: string;
      metrics_json: string;
      updated_at: string;
    }>(
      `SELECT signal_id, metrics_json, updated_at
       FROM signal_dossiers
       WHERE signal_id IN (${placeholders})`,
      slice
    );
    const out: Record<string, LlmsDossierSummary> = {};
    for (const row of res.results) {
      const sid = String(row.signal_id ?? "").trim();
      if (!sid || !row.metrics_json) continue;
      try {
        const m = JSON.parse(row.metrics_json) as Partial<LlmsDossierSummary>;
        if (!m?.profitabilityStatus || !m?.mvpWeeks) continue;
        out[sid] = {
          profitabilityStatus: m.profitabilityStatus,
          ...(typeof m.pricingSummary === "string" && m.pricingSummary.trim()
            ? { pricingSummary: m.pricingSummary.trim() }
            : {}),
          ...(typeof m.userScaleCompact === "string" && m.userScaleCompact.trim()
            ? { userScaleCompact: m.userScaleCompact.trim() }
            : {}),
          techStackConfirmed: Array.isArray(m.techStackConfirmed)
            ? m.techStackConfirmed.slice(0, 5)
            : [],
          mvpWeeks: m.mvpWeeks,
          ...(row.updated_at ? { updatedAt: String(row.updated_at).trim() } : {}),
        };
      } catch {
        // ignore malformed json
      }
    }
    return out;
  } catch {
    return {};
  }
}

async function handleLlmsTxt(
  env: WorkerEnv | undefined,
  isHead: boolean,
  locale?: Locale
): Promise<Response> {
  const siteUrl = getSiteUrl(env);
  const corpusSnapshot = await getCorpusRuntimeSnapshot({ env });
  const ctx = { env, corpusSnapshot };
  const [hubRes, datesRes, recent, weeklyReports] = await Promise.all([
    getSeoHubIndexWithStatus(ctx),
    getAllAvailableDatesWithStatus(ctx),
    getRecentLocalizedSignals(locale ?? "en", 45, ctx),
    queryRecentWeeklySummariesSafe(env),
  ]);
  const body = buildLlmsTxt({
    siteUrl,
    hubDirectory: hubRes.data,
    availableDates: datesRes.data,
    weeklyReports,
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
  const [overviewRes, recent, hubRes, weeklyReports] = await Promise.all([
    getLatestDailyOverviewWithStatus(targetLocale, ctx),
    getRecentLocalizedSignals(targetLocale, 90, ctx),
    getSeoHubIndexWithStatus(ctx),
    queryRecentWeeklySummariesSafe(env),
  ]);
  const dossierMetaById = await queryDossierMetaForIdsSafe(
    env,
    recent.items.map((it) => it.id)
  );
  const curatedItems = prioritizeSignalsForGeoContext(recent.items, {
    limit: 50,
    referenceDateKey: recent.latestDateKey || overviewRes.data.dateKey,
    dossierMetaById,
  });
  const body = buildLlmsFullTxt({
    siteUrl,
    latestDateKey: recent.latestDateKey || overviewRes.data.dateKey,
    overview: overviewRes.data,
    items: curatedItems,
    hubDirectory: hubRes.data,
    weeklyReports,
    dossierMetaById,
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
