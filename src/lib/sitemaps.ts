import {
  hasD1Configured,
  resolveD1Executor,
  type D1Executor,
} from "@/db/d1";
import { getSiteUrl, HREFLANG_MAP, LOCALES } from "@/i18n/config";
import { escapeXml } from "@/lib/feeds";
import {
  getAllAvailableDatesWithStatus,
  getCorpusRuntimeSnapshot,
  getIndexableSignalEntries,
  getIndexableSignalEntriesSliceWithStatus,
  getIndexableSignalShardSummaryWithStatus,
  getSeoHubIndexWithStatus,
  SITEMAP_SIGNALS_LIMIT,
  type HubDirectory,
  type IndexableSignalEntry,
  type RepoQueryContext,
} from "@/lib/signals-repo";

export const SIGNAL_SITEMAP_SHARD_SIZE = 1000;

export interface SitemapEntry {
  url: string;
  lastModified?: Date | string;
  changeFrequency?:
    | "always"
    | "hourly"
    | "daily"
    | "weekly"
    | "monthly"
    | "yearly"
    | "never";
  priority?: number;
  alternates?: {
    languages?: Record<string, string>;
  };
}

export interface SitemapWeeklyReportDescriptor {
  weekKey: string;
  startDate: string;
  endDate: string;
  updatedAt?: string;
}

export interface SitemapShardDescriptor {
  id: string;
  filename: string;
  lastModified: Date;
}

export interface SitemapQueryContext {
  d1?: D1Executor | null;
  env?: Record<string, unknown> | null;
}

function parseSafeLastMod(dateOrIso: string | undefined, fallback: Date): Date {
  if (!dateOrIso) return fallback;
  const trimmed = dateOrIso.trim();
  if (!trimmed) return fallback;
  const parsed = trimmed.includes("T")
    ? new Date(trimmed)
    : new Date(`${trimmed}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? fallback : parsed;
}

async function queryWeeklyReportSummariesFromD1(
  ctx?: SitemapQueryContext
): Promise<SitemapWeeklyReportDescriptor[]> {
  const d1 =
    ctx?.d1 !== undefined
      ? ctx.d1
      : resolveD1Executor(ctx?.env, { preferReadReplica: true });
  if (!d1 || (ctx?.d1 === undefined && !hasD1Configured(ctx?.env))) {
    return [];
  }
  try {
    const res = await d1.query<{
      week_key: string;
      start_date: string;
      end_date: string;
      updated_at: string;
    }>(
      `SELECT week_key, start_date, end_date, updated_at
       FROM weekly_revenue_reports
       ORDER BY week_key DESC
       LIMIT 56`
    );
    return res.results
      .map((r) => ({
        weekKey: String(r.week_key ?? "").trim(),
        startDate: String(r.start_date ?? "").trim(),
        endDate: String(r.end_date ?? "").trim(),
        ...(r.updated_at ? { updatedAt: String(r.updated_at).trim() } : {}),
      }))
      .filter((r) => Boolean(r.weekKey && r.startDate && r.endDate));
  } catch {
    return [];
  }
}

function buildCoreEntries(siteUrl: string, latestMod: Date): SitemapEntry[] {
  const entries: SitemapEntry[] = [];

  const homeAlternates: Record<string, string> = {};
  for (const loc of LOCALES) {
    homeAlternates[HREFLANG_MAP[loc]] = `${siteUrl}/${loc}`;
  }
  homeAlternates["x-default"] = `${siteUrl}/en`;

  for (const loc of LOCALES) {
    entries.push({
      url: `${siteUrl}/${loc}`,
      lastModified: latestMod,
      changeFrequency: "daily",
      priority: loc === "en" ? 1.0 : 0.95,
      alternates: {
        languages: homeAlternates,
      },
    });
  }

  for (const staticPage of ["about", "privacy", "submit"] as const) {
    const docAlternates: Record<string, string> = {};
    for (const loc of LOCALES) {
      docAlternates[HREFLANG_MAP[loc]] = `${siteUrl}/${loc}/${staticPage}`;
    }
    docAlternates["x-default"] = `${siteUrl}/en/${staticPage}`;

    for (const loc of LOCALES) {
      entries.push({
        url: `${siteUrl}/${loc}/${staticPage}`,
        lastModified: latestMod,
        changeFrequency: "monthly",
        priority:
          staticPage === "about"
            ? 0.72
            : staticPage === "submit"
              ? 0.68
              : 0.55,
        alternates: {
          languages: docAlternates,
        },
      });
    }
  }

  return entries;
}

function buildHubsEntries(
  siteUrl: string,
  hubIndex: HubDirectory,
  fallbackNow: Date
): SitemapEntry[] {
  const entries: SitemapEntry[] = [];

  for (const topic of hubIndex.topics) {
    const topicAlternates: Record<string, string> = {};
    for (const loc of LOCALES) {
      topicAlternates[HREFLANG_MAP[loc]] =
        `${siteUrl}/${loc}/topic/${topic.slug}`;
    }
    topicAlternates["x-default"] = `${siteUrl}/en/topic/${topic.slug}`;
    const lastMod = parseSafeLastMod(topic.lastModifiedDate, fallbackNow);

    for (const loc of LOCALES) {
      entries.push({
        url: `${siteUrl}/${loc}/topic/${topic.slug}`,
        lastModified: lastMod,
        changeFrequency: "daily",
        priority: 0.9,
        alternates: {
          languages: topicAlternates,
        },
      });
    }
  }

  for (const src of hubIndex.sources) {
    const sourceAlternates: Record<string, string> = {};
    for (const loc of LOCALES) {
      sourceAlternates[HREFLANG_MAP[loc]] =
        `${siteUrl}/${loc}/source/${src.platform}`;
    }
    sourceAlternates["x-default"] = `${siteUrl}/en/source/${src.platform}`;
    const lastMod = parseSafeLastMod(src.lastModifiedDate, fallbackNow);

    for (const loc of LOCALES) {
      entries.push({
        url: `${siteUrl}/${loc}/source/${src.platform}`,
        lastModified: lastMod,
        changeFrequency: "daily",
        priority: 0.88,
        alternates: {
          languages: sourceAlternates,
        },
      });
    }
  }

  return entries;
}

function buildDailyEntries(
  siteUrl: string,
  dates: readonly string[],
  fallbackNow: Date
): SitemapEntry[] {
  const entries: SitemapEntry[] = [];

  for (const dateKey of dates) {
    const dayAlternates: Record<string, string> = {};
    for (const loc of LOCALES) {
      dayAlternates[HREFLANG_MAP[loc]] = `${siteUrl}/${loc}/daily/${dateKey}`;
    }
    dayAlternates["x-default"] = `${siteUrl}/en/daily/${dateKey}`;
    const lastMod = parseSafeLastMod(dateKey, fallbackNow);

    for (const loc of LOCALES) {
      entries.push({
        url: `${siteUrl}/${loc}/daily/${dateKey}`,
        lastModified: lastMod,
        changeFrequency: "weekly",
        priority: 0.8,
        alternates: {
          languages: dayAlternates,
        },
      });
    }
  }

  return entries;
}

function buildSignalSliceEntries(
  siteUrl: string,
  signalSlice: readonly IndexableSignalEntry[],
  fallbackNow: Date
): SitemapEntry[] {
  const entries: SitemapEntry[] = [];

  for (const sig of signalSlice) {
    const encodedSlug = encodeURIComponent(sig.slug || sig.id);
    const sigAlternates: Record<string, string> = {};
    for (const loc of LOCALES) {
      sigAlternates[HREFLANG_MAP[loc]] =
        `${siteUrl}/${loc}/signal/${encodedSlug}`;
    }
    sigAlternates["x-default"] = `${siteUrl}/en/signal/${encodedSlug}`;
    const dateMod = parseSafeLastMod(sig.dateKey, fallbackNow);
    const updatedMod = sig.updatedAt
      ? parseSafeLastMod(sig.updatedAt, dateMod)
      : dateMod;
    const lastMod =
      updatedMod.getTime() > dateMod.getTime() ? updatedMod : dateMod;
    const priority =
      sig.score >= 8.5 ? 0.86 : sig.score >= 7.5 ? 0.82 : 0.76;

    for (const loc of LOCALES) {
      entries.push({
        url: `${siteUrl}/${loc}/signal/${encodedSlug}`,
        lastModified: lastMod,
        changeFrequency: "monthly",
        priority,
        alternates: {
          languages: sigAlternates,
        },
      });
    }
  }

  return entries;
}

function buildWeeklyReportEntries(
  siteUrl: string,
  weeklyReports: readonly SitemapWeeklyReportDescriptor[],
  fallbackNow: Date
): SitemapEntry[] {
  if (weeklyReports.length === 0) return [];
  const entries: SitemapEntry[] = [];
  const latestMod = parseSafeLastMod(
    weeklyReports[0]?.endDate ?? weeklyReports[0]?.updatedAt?.slice(0, 10),
    fallbackNow
  );

  // Evergreen landing page: /[locale]/reports/weekly-revenue
  const landingAlternates: Record<string, string> = {};
  for (const loc of LOCALES) {
    landingAlternates[HREFLANG_MAP[loc]] =
      `${siteUrl}/${loc}/reports/weekly-revenue`;
  }
  landingAlternates["x-default"] = `${siteUrl}/en/reports/weekly-revenue`;

  for (const loc of LOCALES) {
    entries.push({
      url: `${siteUrl}/${loc}/reports/weekly-revenue`,
      lastModified: latestMod,
      changeFrequency: "weekly",
      priority: 0.95,
      alternates: {
        languages: landingAlternates,
      },
    });
  }

  // Per-week ISO archives: /[locale]/reports/weekly-revenue/[weekKey]
  for (const rep of weeklyReports) {
    const weekAlternates: Record<string, string> = {};
    for (const loc of LOCALES) {
      weekAlternates[HREFLANG_MAP[loc]] =
        `${siteUrl}/${loc}/reports/weekly-revenue/${rep.weekKey}`;
    }
    weekAlternates["x-default"] =
      `${siteUrl}/en/reports/weekly-revenue/${rep.weekKey}`;
    const lastMod = parseSafeLastMod(
      rep.endDate ?? rep.updatedAt?.slice(0, 10),
      fallbackNow
    );

    for (const loc of LOCALES) {
      entries.push({
        url: `${siteUrl}/${loc}/reports/weekly-revenue/${rep.weekKey}`,
        lastModified: lastMod,
        changeFrequency: "monthly",
        priority: 0.9,
        alternates: {
          languages: weekAlternates,
        },
      });
    }
  }

  return entries;
}

export function buildSitemapShardsFromData(params: {
  dates: readonly string[];
  hubIndex: HubDirectory;
  shardSummary?: { totalCount: number; shardDates: readonly string[] } | null;
  indexableSignals?: readonly IndexableSignalEntry[];
  weeklyReports?: readonly SitemapWeeklyReportDescriptor[];
  now?: Date;
}): SitemapShardDescriptor[] {
  const now = params.now ?? new Date();
  const { dates, hubIndex, shardSummary, indexableSignals, weeklyReports } =
    params;
  const latestDateMod = parseSafeLastMod(dates[0], now);

  const hubDates = [
    ...hubIndex.topics.map((t) => t.lastModifiedDate),
    ...hubIndex.sources.map((s) => s.lastModifiedDate),
  ].sort((a, b) => b.localeCompare(a));
  const latestHubMod = parseSafeLastMod(hubDates[0] ?? dates[0], now);

  const shards: SitemapShardDescriptor[] = [
    { id: "core", filename: "core.xml", lastModified: latestDateMod },
  ];

  if (weeklyReports && weeklyReports.length > 0) {
    shards.push({
      id: "reports",
      filename: "reports.xml",
      lastModified: parseSafeLastMod(
        weeklyReports[0]?.endDate ?? weeklyReports[0]?.updatedAt?.slice(0, 10),
        latestDateMod
      ),
    });
  }

  if (hubIndex.topics.length > 0 || hubIndex.sources.length > 0) {
    shards.push({ id: "hubs", filename: "hubs.xml", lastModified: latestHubMod });
  }

  if (dates.length > 0) {
    shards.push({
      id: "daily",
      filename: "daily.xml",
      lastModified: latestDateMod,
    });
  }

  if (shardSummary !== null && shardSummary !== undefined) {
    const cappedTotal = Math.min(shardSummary.totalCount, SITEMAP_SIGNALS_LIMIT);
    const totalSignalPages = Math.ceil(cappedTotal / SIGNAL_SITEMAP_SHARD_SIZE);
    for (let page = 0; page < totalSignalPages; page += 1) {
      shards.push({
        id: `signals-${page}`,
        filename: `signals-${page}.xml`,
        lastModified: parseSafeLastMod(
          shardSummary.shardDates[page],
          latestDateMod
        ),
      });
    }
    return shards;
  }

  const signals = (indexableSignals ?? []).slice(0, SITEMAP_SIGNALS_LIMIT);
  const totalSignalPages = Math.ceil(
    signals.length / SIGNAL_SITEMAP_SHARD_SIZE
  );
  for (let page = 0; page < totalSignalPages; page += 1) {
    const firstInPage = signals[page * SIGNAL_SITEMAP_SHARD_SIZE];
    shards.push({
      id: `signals-${page}`,
      filename: `signals-${page}.xml`,
      lastModified: parseSafeLastMod(firstInPage?.dateKey, latestDateMod),
    });
  }

  return shards;
}

export function buildSitemapShardEntriesFromData(params: {
  rawShard: string;
  siteUrl: string;
  dates: readonly string[];
  hubIndex: HubDirectory;
  indexableSignals: readonly IndexableSignalEntry[];
  weeklyReports?: readonly SitemapWeeklyReportDescriptor[];
  now?: Date;
}): SitemapEntry[] | null {
  const shardId = params.rawShard.trim().replace(/\.xml$/i, "");
  const now = params.now ?? new Date();

  if (shardId === "core") {
    return buildCoreEntries(params.siteUrl, parseSafeLastMod(params.dates[0], now));
  }

  if (shardId === "reports") {
    if (!params.weeklyReports || params.weeklyReports.length === 0) return null;
    return buildWeeklyReportEntries(params.siteUrl, params.weeklyReports, now);
  }

  if (shardId === "hubs") {
    if (
      params.hubIndex.topics.length === 0 &&
      params.hubIndex.sources.length === 0
    ) {
      return null;
    }
    return buildHubsEntries(params.siteUrl, params.hubIndex, now);
  }

  if (shardId === "daily") {
    if (params.dates.length === 0) return null;
    return buildDailyEntries(params.siteUrl, params.dates, now);
  }

  const sigMatch = shardId.match(/^signals-(\d+)$/);
  if (sigMatch && sigMatch[1]) {
    const pageIdx = Number.parseInt(sigMatch[1], 10);
    if (!Number.isSafeInteger(pageIdx) || pageIdx < 0) {
      return null;
    }
    const start = pageIdx * SIGNAL_SITEMAP_SHARD_SIZE;
    const slice = params.indexableSignals.slice(
      start,
      start + SIGNAL_SITEMAP_SHARD_SIZE
    );
    if (slice.length === 0) return null;
    return buildSignalSliceEntries(params.siteUrl, slice, now);
  }

  return null;
}

export async function listSitemapShardsWithStatus(
  ctx?: SitemapQueryContext
): Promise<{ shards: SitemapShardDescriptor[]; degraded: boolean }> {
  const corpusSnapshot = await getCorpusRuntimeSnapshot(ctx);
  const repoCtx: RepoQueryContext = { ...ctx, corpusSnapshot };
  const [datesRes, hubRes, shardSummaryRes, weeklyReports] = await Promise.all([
    getAllAvailableDatesWithStatus(repoCtx),
    getSeoHubIndexWithStatus(repoCtx),
    getIndexableSignalShardSummaryWithStatus(SIGNAL_SITEMAP_SHARD_SIZE, repoCtx),
    queryWeeklyReportSummariesFromD1(ctx),
  ]);
  const dates = datesRes.data;
  const hubIndex = hubRes.data;
  const shardSummary = shardSummaryRes.summary;
  const degraded =
    datesRes.degraded || hubRes.degraded || shardSummaryRes.degraded;

  if (shardSummary !== null) {
    return {
      shards: buildSitemapShardsFromData({
        dates,
        hubIndex,
        shardSummary,
        weeklyReports,
      }),
      degraded,
    };
  }

  // If D1 shard summary degraded, read local dataset directly without re-hitting broken D1
  const indexedSignals = await getIndexableSignalEntries(
    SITEMAP_SIGNALS_LIMIT,
    shardSummaryRes.degraded ? { d1: null } : repoCtx
  );

  return {
    shards: buildSitemapShardsFromData({
      dates,
      hubIndex,
      indexableSignals: indexedSignals,
      weeklyReports,
    }),
    degraded,
  };
}

export async function listSitemapShards(
  ctx?: SitemapQueryContext
): Promise<SitemapShardDescriptor[]> {
  return (await listSitemapShardsWithStatus(ctx)).shards;
}

export async function buildSitemapShardEntriesWithStatus(
  rawShard: string,
  ctx?: SitemapQueryContext
): Promise<{ entries: SitemapEntry[] | null; degraded: boolean }> {
  const shardId = rawShard.trim().replace(/\.xml$/i, "");
  const siteUrl = getSiteUrl(ctx?.env);
  const now = new Date();

  if (shardId === "core") {
    const datesRes = await getAllAvailableDatesWithStatus(ctx);
    return {
      entries: buildCoreEntries(siteUrl, parseSafeLastMod(datesRes.data[0], now)),
      degraded: datesRes.degraded,
    };
  }

  if (shardId === "reports") {
    const weeklyReports = await queryWeeklyReportSummariesFromD1(ctx);
    if (weeklyReports.length === 0) {
      return { entries: null, degraded: false };
    }
    return {
      entries: buildWeeklyReportEntries(siteUrl, weeklyReports, now),
      degraded: false,
    };
  }

  if (shardId === "hubs") {
    const hubRes = await getSeoHubIndexWithStatus(ctx);
    if (hubRes.data.topics.length === 0 && hubRes.data.sources.length === 0) {
      return { entries: null, degraded: hubRes.degraded };
    }
    return {
      entries: buildHubsEntries(siteUrl, hubRes.data, now),
      degraded: hubRes.degraded,
    };
  }

  if (shardId === "daily") {
    const datesRes = await getAllAvailableDatesWithStatus(ctx);
    if (datesRes.data.length === 0) {
      return { entries: null, degraded: datesRes.degraded };
    }
    return {
      entries: buildDailyEntries(siteUrl, datesRes.data, now),
      degraded: datesRes.degraded,
    };
  }

  const sigMatch = shardId.match(/^signals-(\d+)$/);
  if (sigMatch && sigMatch[1]) {
    const pageIdx = Number.parseInt(sigMatch[1], 10);
    const start = pageIdx * SIGNAL_SITEMAP_SHARD_SIZE;
    if (
      !Number.isSafeInteger(pageIdx) ||
      pageIdx < 0 ||
      start >= SITEMAP_SIGNALS_LIMIT
    ) {
      return { entries: null, degraded: false };
    }
    const corpusSnapshot = await getCorpusRuntimeSnapshot(ctx);
    if (
      corpusSnapshot &&
      start >=
        Math.min(
          corpusSnapshot.sitemapShardSummary.totalCount,
          SITEMAP_SIGNALS_LIMIT
        )
    ) {
      return { entries: null, degraded: false };
    }
    const sliceRes = await getIndexableSignalEntriesSliceWithStatus(
      start,
      SIGNAL_SITEMAP_SHARD_SIZE,
      { ...ctx, corpusSnapshot }
    );
    if (sliceRes.entries.length === 0) {
      return { entries: null, degraded: sliceRes.degraded };
    }
    return {
      entries: buildSignalSliceEntries(siteUrl, sliceRes.entries, now),
      degraded: sliceRes.degraded,
    };
  }

  return { entries: null, degraded: false };
}

export async function buildSitemapShardEntries(
  rawShard: string,
  ctx?: SitemapQueryContext
): Promise<SitemapEntry[] | null> {
  return (await buildSitemapShardEntriesWithStatus(rawShard, ctx)).entries;
}

export async function buildAllSitemapEntries(
  ctx?: SitemapQueryContext
): Promise<SitemapEntry[]> {
  const shards = await listSitemapShards(ctx);
  const groups = await Promise.all(
    shards.map((s) => buildSitemapShardEntries(s.id, ctx))
  );
  return groups.flatMap((g) => g ?? []);
}

export function renderSitemapIndexXml(
  siteUrl: string,
  shards: readonly SitemapShardDescriptor[]
): string {
  const base = siteUrl.trim().replace(/\/$/, "");
  const body = shards
    .map((s) =>
      [
        "  <sitemap>",
        `    <loc>${escapeXml(`${base}/sitemaps/${s.filename}`)}</loc>`,
        `    <lastmod>${escapeXml(s.lastModified.toISOString())}</lastmod>`,
        "  </sitemap>",
      ].join("\n")
    )
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    body,
    "</sitemapindex>",
    "",
  ].join("\n");
}

export function renderSitemapUrlsetXml(
  entries: readonly SitemapEntry[]
): string {
  const urlNodes = entries
    .map((entry) => {
      const lastModIso =
        entry.lastModified instanceof Date
          ? entry.lastModified.toISOString()
          : entry.lastModified
            ? new Date(entry.lastModified).toISOString()
            : null;
      const languages = entry.alternates?.languages as
        | Record<string, string | undefined>
        | undefined;
      const altLines = languages
        ? Object.entries(languages)
            .filter(([, href]) => Boolean(href))
            .map(
              ([hreflang, href]) =>
                `    <xhtml:link rel="alternate" hreflang="${escapeXml(hreflang)}" href="${escapeXml(String(href))}" />`
            )
            .join("\n")
        : "";

      return [
        "  <url>",
        `    <loc>${escapeXml(entry.url)}</loc>`,
        lastModIso ? `    <lastmod>${escapeXml(lastModIso)}</lastmod>` : "",
        entry.changeFrequency
          ? `    <changefreq>${escapeXml(entry.changeFrequency)}</changefreq>`
          : "",
        typeof entry.priority === "number"
          ? `    <priority>${entry.priority.toFixed(2).replace(/\.?0+$/, "")}</priority>`
          : "",
        altLines,
        "  </url>",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    urlNodes,
    "</urlset>",
    "",
  ].join("\n");
}
