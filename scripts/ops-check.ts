#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { config } from "dotenv";
import {
  DEFAULT_D1_DATABASE_ID,
  DEFAULT_D1_DATABASE_NAME,
  type D1Executor,
} from "../src/db/d1";
import { resolveCliD1Executor } from "../src/db/d1-cli";

config({ path: ".env.local" });

export type OpsSection = "traffic" | "d1" | "submissions" | "feedback" | "sync";

export const ALL_OPS_SECTIONS: readonly OpsSection[] = [
  "traffic",
  "d1",
  "submissions",
  "feedback",
  "sync",
] as const;

export interface OpsCheckArgs {
  sections: OpsSection[];
  limit: number;
  json: boolean;
  local: boolean;
  checkFts: boolean;
  help: boolean;
}

export interface WranglerProjectMeta {
  workerName: string;
  databaseName: string;
  databaseId: string;
  siteHost: string;
  zoneName: string;
}

export interface D1InsightRow {
  query: string;
  numberOfTimesRun: number;
  totalRowsRead: number;
  avgRowsRead: number;
  totalRowsWritten: number;
  avgDurationMs: number;
  totalDurationMs: number;
  queryEfficiency?: number;
}

export interface OpsCheckReport {
  generatedAtUtc: string;
  generatedAtBjt: string;
  mode: "remote" | "local";
  meta: WranglerProjectMeta;
  warnings: string[];
  traffic?: TrafficSnapshot;
  d1?: D1HealthSnapshot;
  submissions?: SubmissionsSnapshot;
  feedback?: FeedbackAndNewsletterSnapshot;
  sync?: SyncRunsSnapshot;
}

export interface TrafficSnapshot {
  zoneName: string;
  workerName: string;
  siteHost: string;
  last24h: {
    zoneRequests: number;
    zoneCachedRequests: number;
    zoneCacheHitPct: number;
    zonePageViews: number;
    zoneBytes: number;
    workerRequests: number;
    workerErrors: number;
    workerQuotaPct: number;
    rumTotalPageviews: number;
    rumTotalVisits: number;
    rumSuspectedHeadlessPageviews: number;
    rumHumanBrowserPageviews: number;
    rumHumanBrowserVisits: number;
  };
  prev24h: {
    zoneRequests: number;
    zonePageViews: number;
    workerRequests: number;
    rumTotalPageviews: number;
    rumTotalVisits: number;
  };
  zoneRequestsDeltaPct: number | null;
  workerRequestsDeltaPct: number | null;
  todayUtcUniques: number | null;
  topPaths24h: Array<{ path: string; pageviews: number; visits: number }>;
  topReferers24h: Array<{ referer: string; pageviews: number; visits: number }>;
  topCountries24h: Array<{ country: string; pageviews: number; visits: number }>;
}

export interface D1HealthSnapshot {
  databaseName: string;
  databaseId: string;
  sizeBytes: number | null;
  sizeQuotaPct: number | null;
  tableCounts: Record<string, number>;
  ftsAlignment: {
    mode: "count-only" | "deep-rowid";
    signalItemsCount: number;
    signalFtsCount: number;
    missingInFts: number | null;
    orphanInFts: number | null;
    mismatchedId: number | null;
    healthy: boolean;
  };
  latestMigration: { id: number; name: string; appliedAt: string } | null;
  appliedMigrationsCount: number;
  metrics24h: {
    readQueries: number;
    writeQueries: number;
    rowsRead: number;
    rowsWritten: number;
    rowsReadQuotaPct: number;
    rowsWrittenQuotaPct: number;
    p50Ms: number | null;
    p90Ms: number | null;
  } | null;
  prev24h: {
    readQueries: number;
    rowsRead: number;
    rowsWritten: number;
  } | null;
  topReadsQueries: Array<{
    runs: number;
    totalRead: number;
    avgRead: number;
    avgMs: number;
    efficiencyPct: number | null;
    sql: string;
  }>;
  slowestQueries: Array<{
    runs: number;
    avgMs: number;
    avgRead: number;
    totalRead: number;
    efficiencyPct: number | null;
    sql: string;
  }>;
}

export interface ProductSubmissionRow {
  id: string;
  product_name: string;
  product_url: string;
  tagline: string;
  metrics_proof: string;
  contact_email: string;
  tier: string;
  locale: string;
  status: string;
  submitter_ip_hash: string | null;
  created_at: string;
}

export interface SubmissionsSnapshot {
  total: number;
  byStatus: Record<string, number>;
  last24hCount: number;
  duplicateIpHashes: Array<{ ipHashPrefix: string; count: number; products: string[] }>;
  recent: ProductSubmissionRow[];
}

export interface FeedbackRow {
  id: string;
  type: string;
  message: string;
  contact: string | null;
  page_path: string;
  locale: string;
  status: string;
  created_at: string;
}

export interface FeedbackAndNewsletterSnapshot {
  feedbackTotal: number;
  feedbackByStatus: Record<string, number>;
  feedbackLast24hCount: number;
  recentFeedback: FeedbackRow[];
  newsletterTotal: number;
  newsletterByStatus: Record<string, number>;
  newsletterLast24hCount: number;
}

export interface SyncRunRow {
  id: string;
  date_key: string;
  run_mode: string;
  status: string;
  scanned_count: number;
  fetched_count: number;
  selected_count: number;
  llm_attempted: number;
  llm_failed: number;
  duration_ms: number;
  source_breakdown_json: string;
  created_at: string;
}

export interface SyncRunsSnapshot {
  recent: Array<{
    dateKey: string;
    runMode: string;
    status: string;
    scannedCount: number;
    fetchedCount: number;
    selectedCount: number;
    llmAttempted: number;
    llmFailed: number;
    durationSec: number;
    createdAt: string;
    zeroFetchedSources: string[];
  }>;
  repeatedZeroSources: Array<{ source: string; zeroCount: number; totalRuns: number }>;
}

const FREE_TIER_LIMITS = {
  workerRequestsPerDay: 100_000,
  d1RowsReadPerDay: 5_000_000,
  d1RowsWrittenPerDay: 100_000,
  d1StorageBytes: 5 * 1024 * 1024 * 1024,
} as const;

export function parseOpsArgs(argv: readonly string[]): OpsCheckArgs {
  let sections: OpsSection[] = [...ALL_OPS_SECTIONS];
  let limit = 10;
  let json = false;
  let local = false;
  let checkFts = false;
  let help = false;

  for (const raw of argv) {
    if (raw === "--help" || raw === "-h") {
      help = true;
    } else if (raw === "--json") {
      json = true;
    } else if (raw === "--local") {
      local = true;
    } else if (raw === "--check-fts") {
      checkFts = true;
    } else if (raw.startsWith("--only=")) {
      const requested = raw
        .slice("--only=".length)
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      const valid = requested.filter((s): s is OpsSection =>
        (ALL_OPS_SECTIONS as readonly string[]).includes(s)
      );
      if (valid.length === 0) {
        throw new Error(
          `Invalid --only value "${raw.slice("--only=".length)}". Allowed: ${ALL_OPS_SECTIONS.join(", ")}`
        );
      }
      sections = Array.from(new Set(valid));
    } else if (raw.startsWith("--limit=")) {
      const parsed = Number.parseInt(raw.slice("--limit=".length), 10);
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 100) {
        throw new Error(`Invalid --limit value (expected 1..100): ${raw}`);
      }
      limit = parsed;
    }
  }

  return { sections, limit, json, local, checkFts, help };
}

export function stripJsonComments(raw: string): string {
  return raw
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

export function deriveRootZoneName(host: string): string {
  const parts = host.trim().toLowerCase().split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  return parts.slice(-2).join(".");
}

export function loadWranglerProjectMeta(
  cwd = process.cwd()
): WranglerProjectMeta {
  const fallbackHost = "radar.aibuildon.com";
  const meta: WranglerProjectMeta = {
    workerName: "ai-founder-radar",
    databaseName: DEFAULT_D1_DATABASE_NAME,
    databaseId: DEFAULT_D1_DATABASE_ID,
    siteHost: fallbackHost,
    zoneName: deriveRootZoneName(fallbackHost),
  };

  const wranglerPath = resolve(cwd, "wrangler.jsonc");
  if (!existsSync(wranglerPath)) return meta;

  try {
    const parsed = JSON.parse(
      stripJsonComments(readFileSync(wranglerPath, "utf8"))
    ) as {
      name?: string;
      routes?: Array<{ pattern?: string }>;
      d1_databases?: Array<{ database_name?: string; database_id?: string }>;
      vars?: Record<string, string>;
    };

    if (parsed.name) meta.workerName = parsed.name;
    if (parsed.d1_databases?.[0]?.database_name) {
      meta.databaseName = parsed.d1_databases[0].database_name;
    }
    if (parsed.d1_databases?.[0]?.database_id) {
      meta.databaseId = parsed.d1_databases[0].database_id;
    }
    const routePattern = parsed.routes?.[0]?.pattern;
    const siteUrl = parsed.vars?.NEXT_PUBLIC_SITE_URL;
    if (routePattern && !routePattern.includes("*")) {
      meta.siteHost = routePattern.replace(/^https?:\/\//, "").split("/")[0] || fallbackHost;
    } else if (siteUrl) {
      meta.siteHost = new URL(siteUrl).hostname;
    }
    meta.zoneName = deriveRootZoneName(meta.siteHost);
  } catch {
    // Keep defaults if wrangler.jsonc cannot be parsed
  }

  return meta;
}

export function formatBeijingTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const bjt = new Date(d.getTime() + 8 * 3600 * 1000);
  return bjt.toISOString().slice(0, 16).replace("T", " ");
}

export function calcDeltaPct(current: number, prev: number): number | null {
  if (prev <= 0) return null;
  return Number((((current - prev) / prev) * 100).toFixed(1));
}

export function formatPct(value: number, limit: number): number {
  if (limit <= 0) return 0;
  return Number(((value / limit) * 100).toFixed(2));
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return "N/A";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function summarizeSql(sql: string, maxLen = 88): string {
  const oneLine = sql.replace(/\s+/g, " ").trim();
  if (oneLine.length <= maxLen) return oneLine;
  return `${oneLine.slice(0, maxLen - 1)}…`;
}

export function parseSourceBreakdownZeroes(rawJson: string): string[] {
  try {
    const parsed = JSON.parse(rawJson) as Record<
      string,
      { quota?: number; fetched?: number; inserted?: number }
    >;
    const zeroes: string[] = [];
    for (const [source, stats] of Object.entries(parsed)) {
      if ((stats?.quota ?? 0) > 0 && (stats?.fetched ?? 0) === 0) {
        zeroes.push(source);
      }
    }
    return zeroes;
  } catch {
    return [];
  }
}

function getWranglerBin(cwd = process.cwd()): string {
  return resolve(cwd, "node_modules/.bin/wrangler");
}

function resolveCloudflareAuthToken(cwd = process.cwd()): string | null {
  const envToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (envToken) return envToken;

  try {
    const out = execFileSync(getWranglerBin(cwd), ["auth", "token"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        WRANGLER_LOG_PATH: process.env.WRANGLER_LOG_PATH || "/tmp/wrangler.log",
      },
    });
    const token = out
      .trim()
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .pop();
    return token || null;
  } catch {
    return null;
  }
}

async function cfRestGet<T>(token: string, path: string): Promise<T> {
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(`Cloudflare REST ${path} HTTP ${res.status}`);
  }
  const body = (await res.json()) as {
    success?: boolean;
    result?: T;
    errors?: Array<{ message?: string }>;
  };
  if (body.success === false) {
    const msg = body.errors?.map((e) => e.message).filter(Boolean).join("; ");
    throw new Error(`Cloudflare REST ${path} failed: ${msg || "unknown error"}`);
  }
  return body.result as T;
}

async function cfGraphQl<T>(
  token: string,
  query: string,
  variables: Record<string, unknown>
): Promise<T> {
  const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) {
    throw new Error(`Cloudflare GraphQL HTTP ${res.status}`);
  }
  const body = (await res.json()) as {
    data?: T;
    errors?: Array<{ message?: string }>;
  };
  if (body.errors && body.errors.length > 0) {
    const msg = body.errors.map((e) => e.message).filter(Boolean).join("; ");
    throw new Error(`Cloudflare GraphQL error: ${msg}`);
  }
  return body.data as T;
}

async function resolveCloudflareIds(
  token: string,
  zoneName: string
): Promise<{ accountId: string | null; zoneId: string | null }> {
  let accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim() || null;
  let zoneId = process.env.CF_ZONE_ID?.trim() || null;

  const jobs: Promise<void>[] = [];
  if (!accountId) {
    jobs.push(
      cfRestGet<Array<{ id: string }>>(token, "/accounts?per_page=5")
        .then((accounts) => {
          accountId = accounts?.[0]?.id ?? null;
        })
        .catch(() => undefined)
    );
  }
  if (!zoneId) {
    jobs.push(
      cfRestGet<Array<{ id: string }>>(
        token,
        `/zones?name=${encodeURIComponent(zoneName)}`
      )
        .then((zones) => {
          zoneId = zones?.[0]?.id ?? null;
        })
        .catch(() => undefined)
    );
  }
  await Promise.all(jobs);
  return { accountId, zoneId };
}

function runWranglerD1Insights(
  databaseName: string,
  sortBy: "reads" | "time",
  sortType: "sum" | "avg",
  limit: number,
  cwd = process.cwd()
): D1InsightRow[] {
  const out = execFileSync(
    getWranglerBin(cwd),
    [
      "d1",
      "insights",
      databaseName,
      "--time-period",
      "1d",
      "--sort-by",
      sortBy,
      "--sort-type",
      sortType,
      "--limit",
      String(limit),
      "--json",
    ],
    {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        WRANGLER_LOG_PATH: process.env.WRANGLER_LOG_PATH || "/tmp/wrangler.log",
      },
    }
  );
  const parsed = JSON.parse(out) as D1InsightRow[];
  return Array.isArray(parsed) ? parsed : [];
}

async function collectTrafficSnapshot(
  token: string,
  accountId: string,
  zoneId: string | null,
  meta: WranglerProjectMeta
): Promise<TrafficSnapshot> {
  const now = new Date();
  const nowIso = now.toISOString();
  const h24Iso = new Date(now.getTime() - 24 * 3600 * 1000).toISOString();
  const h48Iso = new Date(now.getTime() - 48 * 3600 * 1000).toISOString();
  const todayUtc = nowIso.slice(0, 10);

  interface AcctGqlData {
    viewer: {
      accounts: Array<{
        worker24h: Array<{ sum: { requests: number; errors: number } }>;
        workerPrev24h: Array<{ sum: { requests: number } }>;
        rum24hByBrowser: Array<{
          dimensions: { userAgentBrowser: string; bot: number };
          count: number;
          sum: { visits: number };
        }>;
        rumPrev24h: Array<{
          count: number;
          sum: { visits: number };
        }>;
        rum24hPaths: Array<{
          dimensions: { requestPath: string };
          count: number;
          sum: { visits: number };
        }>;
        rum24hReferers: Array<{
          dimensions: { refererHost: string };
          count: number;
          sum: { visits: number };
        }>;
        rum24hCountries: Array<{
          dimensions: { countryName: string };
          count: number;
          sum: { visits: number };
        }>;
      }>;
    };
  }

  const acctPromise = cfGraphQl<AcctGqlData>(
    token,
    `query($acct: String!, $h24: Time!, $h48: Time!, $now: Time!, $worker: String!, $host: String!) {
      viewer {
        accounts(filter: { accountTag: $acct }) {
          worker24h: workersInvocationsAdaptive(
            limit: 10,
            filter: { datetime_geq: $h24, datetime_leq: $now, scriptName: $worker }
          ) {
            sum { requests errors }
          }
          workerPrev24h: workersInvocationsAdaptive(
            limit: 10,
            filter: { datetime_geq: $h48, datetime_leq: $h24, scriptName: $worker }
          ) {
            sum { requests }
          }
          rum24hByBrowser: rumPageloadEventsAdaptiveGroups(
            limit: 50,
            filter: { datetime_geq: $h24, datetime_leq: $now, requestHost: $host }
          ) {
            dimensions { userAgentBrowser bot }
            count
            sum { visits }
          }
          rumPrev24h: rumPageloadEventsAdaptiveGroups(
            limit: 10,
            filter: { datetime_geq: $h48, datetime_leq: $h24, requestHost: $host, bot: 0 }
          ) {
            count
            sum { visits }
          }
          rum24hPaths: rumPageloadEventsAdaptiveGroups(
            limit: 8,
            filter: { datetime_geq: $h24, datetime_leq: $now, requestHost: $host },
            orderBy: [count_DESC]
          ) {
            dimensions { requestPath }
            count
            sum { visits }
          }
          rum24hReferers: rumPageloadEventsAdaptiveGroups(
            limit: 8,
            filter: { datetime_geq: $h24, datetime_leq: $now, requestHost: $host },
            orderBy: [count_DESC]
          ) {
            dimensions { refererHost }
            count
            sum { visits }
          }
          rum24hCountries: rumPageloadEventsAdaptiveGroups(
            limit: 8,
            filter: { datetime_geq: $h24, datetime_leq: $now, requestHost: $host },
            orderBy: [count_DESC]
          ) {
            dimensions { countryName }
            count
            sum { visits }
          }
        }
      }
    }`,
    {
      acct: accountId,
      h24: h24Iso,
      h48: h48Iso,
      now: nowIso,
      worker: meta.workerName,
      host: meta.siteHost,
    }
  );

  interface ZoneGqlData {
    viewer: {
      zones: Array<{
        hourly48: Array<{
          dimensions: { datetime: string };
          sum: {
            requests: number;
            cachedRequests: number;
            pageViews: number;
            bytes: number;
          };
        }>;
        today: Array<{
          uniq: { uniques: number };
        }>;
      }>;
    };
  }

  const zonePromise = zoneId
    ? cfGraphQl<ZoneGqlData>(
        token,
        `query($zone: String!, $h48: Time!, $now: Time!, $today: Date!) {
          viewer {
            zones(filter: { zoneTag: $zone }) {
              hourly48: httpRequests1hGroups(
                limit: 60,
                filter: { datetime_geq: $h48, datetime_leq: $now },
                orderBy: [datetime_ASC]
              ) {
                dimensions { datetime }
                sum { requests cachedRequests pageViews bytes }
              }
              today: httpRequests1dGroups(
                limit: 2,
                filter: { date_geq: $today, date_leq: $today }
              ) {
                uniq { uniques }
              }
            }
          }
        }`,
        { zone: zoneId, h48: h48Iso, now: nowIso, today: todayUtc }
      )
    : Promise.resolve(null);

  const [acctData, zoneData] = await Promise.all([acctPromise, zonePromise]);
  const acct = acctData.viewer.accounts[0];
  const zone = zoneData?.viewer?.zones?.[0];

  const h24Ms = now.getTime() - 24 * 3600 * 1000;
  const h48Ms = now.getTime() - 48 * 3600 * 1000;
  let zoneReq24 = 0;
  let zoneCached24 = 0;
  let zonePv24 = 0;
  let zoneBytes24 = 0;
  let zoneReqPrev = 0;
  let zonePvPrev = 0;

  for (const row of zone?.hourly48 ?? []) {
    const t = new Date(row.dimensions.datetime).getTime();
    if (t > h24Ms) {
      zoneReq24 += row.sum.requests;
      zoneCached24 += row.sum.cachedRequests;
      zonePv24 += row.sum.pageViews;
      zoneBytes24 += row.sum.bytes;
    } else if (t > h48Ms) {
      zoneReqPrev += row.sum.requests;
      zonePvPrev += row.sum.pageViews;
    }
  }

  const workerReq24 = (acct?.worker24h ?? []).reduce(
    (s, r) => s + r.sum.requests,
    0
  );
  const workerErr24 = (acct?.worker24h ?? []).reduce(
    (s, r) => s + r.sum.errors,
    0
  );
  const workerReqPrev = (acct?.workerPrev24h ?? []).reduce(
    (s, r) => s + r.sum.requests,
    0
  );

  let rumTotalPv = 0;
  let rumTotalVisits = 0;
  let rumSuspectedHeadlessPv = 0;
  let rumHumanPv = 0;
  let rumHumanVisits = 0;

  for (const row of acct?.rum24hByBrowser ?? []) {
    const browser = row.dimensions.userAgentBrowser || "Unknown";
    const isBot =
      row.dimensions.bot === 1 ||
      browser === "Unknown" ||
      /headless|bot|crawler|spider/i.test(browser);

    if (row.dimensions.bot === 0) {
      rumTotalPv += row.count;
      rumTotalVisits += row.sum.visits;
    }
    if (isBot) {
      rumSuspectedHeadlessPv += row.count;
    } else {
      rumHumanPv += row.count;
      rumHumanVisits += row.sum.visits;
    }
  }

  const rumPrevPv = (acct?.rumPrev24h ?? []).reduce((s, r) => s + r.count, 0);
  const rumPrevVisits = (acct?.rumPrev24h ?? []).reduce(
    (s, r) => s + r.sum.visits,
    0
  );

  return {
    zoneName: meta.zoneName,
    workerName: meta.workerName,
    siteHost: meta.siteHost,
    last24h: {
      zoneRequests: zoneReq24,
      zoneCachedRequests: zoneCached24,
      zoneCacheHitPct: formatPct(zoneCached24, Math.max(1, zoneReq24)),
      zonePageViews: zonePv24,
      zoneBytes: zoneBytes24,
      workerRequests: workerReq24,
      workerErrors: workerErr24,
      workerQuotaPct: formatPct(
        workerReq24,
        FREE_TIER_LIMITS.workerRequestsPerDay
      ),
      rumTotalPageviews: rumTotalPv,
      rumTotalVisits,
      rumSuspectedHeadlessPageviews: rumSuspectedHeadlessPv,
      rumHumanBrowserPageviews: rumHumanPv,
      rumHumanBrowserVisits: rumHumanVisits,
    },
    prev24h: {
      zoneRequests: zoneReqPrev,
      zonePageViews: zonePvPrev,
      workerRequests: workerReqPrev,
      rumTotalPageviews: rumPrevPv,
      rumTotalVisits: rumPrevVisits,
    },
    zoneRequestsDeltaPct: calcDeltaPct(zoneReq24, zoneReqPrev),
    workerRequestsDeltaPct: calcDeltaPct(workerReq24, workerReqPrev),
    todayUtcUniques: zone?.today?.[0]?.uniq?.uniques ?? null,
    topPaths24h: (acct?.rum24hPaths ?? []).map((r) => ({
      path: r.dimensions.requestPath,
      pageviews: r.count,
      visits: r.sum.visits,
    })),
    topReferers24h: (acct?.rum24hReferers ?? []).map((r) => ({
      referer: r.dimensions.refererHost || "(direct)",
      pageviews: r.count,
      visits: r.sum.visits,
    })),
    topCountries24h: (acct?.rum24hCountries ?? []).map((r) => ({
      country: r.dimensions.countryName || "??",
      pageviews: r.count,
      visits: r.sum.visits,
    })),
  };
}

async function collectD1AnalyticsMetrics(
  token: string,
  accountId: string,
  databaseId: string
): Promise<{
  metrics24h: D1HealthSnapshot["metrics24h"];
  prev24h: D1HealthSnapshot["prev24h"];
  sizeBytes: number | null;
}> {
  const now = new Date();
  const h24Iso = new Date(now.getTime() - 24 * 3600 * 1000).toISOString();
  const h48Iso = new Date(now.getTime() - 48 * 3600 * 1000).toISOString();

  interface D1GqlData {
    viewer: {
      accounts: Array<{
        last24h: Array<{
          sum: {
            readQueries: number;
            writeQueries: number;
            rowsRead: number;
            rowsWritten: number;
          };
          quantiles: {
            queryBatchTimeMsP50: number | null;
            queryBatchTimeMsP90: number | null;
          };
        }>;
        prev24h: Array<{
          sum: {
            readQueries: number;
            rowsRead: number;
            rowsWritten: number;
          };
        }>;
      }>;
    };
  }

  const [gqlData, dbMeta] = await Promise.all([
    cfGraphQl<D1GqlData>(
      token,
      `query($acct: String!, $h24: Time!, $h48: Time!, $now: Time!, $dbId: String!) {
        viewer {
          accounts(filter: { accountTag: $acct }) {
            last24h: d1AnalyticsAdaptiveGroups(
              limit: 10,
              filter: { datetimeHour_geq: $h24, datetimeHour_leq: $now, databaseId: $dbId }
            ) {
              sum { readQueries writeQueries rowsRead rowsWritten }
              quantiles { queryBatchTimeMsP50 queryBatchTimeMsP90 }
            }
            prev24h: d1AnalyticsAdaptiveGroups(
              limit: 10,
              filter: { datetimeHour_geq: $h48, datetimeHour_leq: $h24, databaseId: $dbId }
            ) {
              sum { readQueries rowsRead rowsWritten }
            }
          }
        }
      }`,
      {
        acct: accountId,
        h24: h24Iso,
        h48: h48Iso,
        now: now.toISOString(),
        dbId: databaseId,
      }
    ),
    cfRestGet<{ file_size?: number }>(
      token,
      `/accounts/${accountId}/d1/database/${databaseId}`
    ).catch(() => ({ file_size: undefined })),
  ]);

  const acct = gqlData.viewer.accounts[0];
  const cur = acct?.last24h?.[0];
  const prev = acct?.prev24h?.[0];

  const metrics24h = cur
    ? {
        readQueries: cur.sum.readQueries,
        writeQueries: cur.sum.writeQueries,
        rowsRead: cur.sum.rowsRead,
        rowsWritten: cur.sum.rowsWritten,
        rowsReadQuotaPct: formatPct(
          cur.sum.rowsRead,
          FREE_TIER_LIMITS.d1RowsReadPerDay
        ),
        rowsWrittenQuotaPct: formatPct(
          cur.sum.rowsWritten,
          FREE_TIER_LIMITS.d1RowsWrittenPerDay
        ),
        p50Ms:
          cur.quantiles.queryBatchTimeMsP50 != null
            ? Number(cur.quantiles.queryBatchTimeMsP50.toFixed(2))
            : null,
        p90Ms:
          cur.quantiles.queryBatchTimeMsP90 != null
            ? Number(cur.quantiles.queryBatchTimeMsP90.toFixed(2))
            : null,
      }
    : null;

  const prev24h = prev
    ? {
        readQueries: prev.sum.readQueries,
        rowsRead: prev.sum.rowsRead,
        rowsWritten: prev.sum.rowsWritten,
      }
    : null;

  return {
    metrics24h,
    prev24h,
    sizeBytes: typeof dbMeta.file_size === "number" ? dbMeta.file_size : null,
  };
}

interface DbSectionsResult {
  d1?: D1HealthSnapshot;
  submissions?: SubmissionsSnapshot;
  feedback?: FeedbackAndNewsletterSnapshot;
  sync?: SyncRunsSnapshot;
}

async function collectD1DatabaseSections(params: {
  d1: D1Executor;
  sections: ReadonlySet<OpsSection>;
  limit: number;
  meta: WranglerProjectMeta;
  token: string | null;
  accountId: string | null;
  local: boolean;
  checkFts: boolean;
  warnings: string[];
}): Promise<DbSectionsResult> {
  const { d1, sections, limit, meta, token, accountId, local, checkFts, warnings } =
    params;

  const since24hIso = new Date(Date.now() - 24 * 3600 * 1000).toISOString();

  // Discover existing tables so optional newer tables (e.g., signal_dossiers) degrade gracefully
  const tablesRes = await d1.query<{ name: string }>(
    `SELECT name FROM sqlite_master WHERE type = 'table'`
  );
  const existingTables = new Set(tablesRes.results.map((r) => r.name));

  const out: DbSectionsResult = {};

  if (sections.has("d1")) {
    const knownTables = [
      "signal_items",
      "signal_topics",
      "signal_fts",
      "daily_stats",
      "hub_stats",
      "weekly_revenue_reports",
      "signal_dossiers",
      "corpus_meta",
      "sync_runs",
      "product_submissions",
      "user_feedback",
      "newsletter_subscribers",
    ].filter((t) => existingTables.has(t));

    const countSelects = knownTables
      .map((t) => `(SELECT COUNT(*) FROM ${t}) AS "${t}"`)
      .join(", ");

    const statements: Array<{ sql: string }> = [
      { sql: `SELECT ${countSelects}` },
    ];
    let migIdx = -1;
    if (existingTables.has("d1_migrations")) {
      migIdx = statements.length;
      statements.push({
        sql: `SELECT id, name, applied_at FROM d1_migrations ORDER BY id DESC`,
      });
    }

    const batchRes = await d1.batch<Record<string, unknown>>(statements);
    const countsRow = batchRes[0]?.results[0] ?? {};
    const tableCounts: Record<string, number> = {};
    for (const t of knownTables) {
      tableCounts[t] = Number(countsRow[t] ?? 0);
    }

    const signalItemsCount = tableCounts.signal_items ?? 0;
    const signalFtsCount = tableCounts.signal_fts ?? 0;
    const countMismatch = signalItemsCount !== signalFtsCount;

    let missingInFts: number | null = null;
    let orphanInFts: number | null = null;
    let mismatchedId: number | null = null;
    let ftsMode: "count-only" | "deep-rowid" = "count-only";

    // Only run deep LEFT JOIN rowid scan when explicitly requested (--check-fts) or counts diverge
    if (checkFts || countMismatch) {
      ftsMode = "deep-rowid";
      const ftsRes = await d1.first<Record<string, unknown>>(
        `SELECT
          (SELECT COUNT(*) FROM signal_items s LEFT JOIN signal_fts f ON f.rowid = s.rowid WHERE f.rowid IS NULL) AS missing_in_fts,
          (SELECT COUNT(*) FROM signal_fts f LEFT JOIN signal_items s ON s.rowid = f.rowid WHERE s.rowid IS NULL) AS orphan_in_fts,
          (SELECT COUNT(*) FROM signal_items s JOIN signal_fts f ON f.rowid = s.rowid WHERE f.signal_id != s.id) AS mismatched_id`
      );
      missingInFts = Number(ftsRes?.missing_in_fts ?? 0);
      orphanInFts = Number(ftsRes?.orphan_in_fts ?? 0);
      mismatchedId = Number(ftsRes?.mismatched_id ?? 0);
    }

    const migRows = (
      migIdx >= 0 ? batchRes[migIdx]?.results ?? [] : []
    ) as Array<{
      id: number;
      name: string;
      applied_at: string;
    }>;
    const latestMig = migRows[0]
      ? {
          id: Number(migRows[0].id),
          name: String(migRows[0].name),
          appliedAt: String(migRows[0].applied_at),
        }
      : null;

    const metaSizeAfter = (
      batchRes[0]?.meta as { size_after?: unknown } | undefined
    )?.size_after;
    let sizeBytes: number | null =
      typeof metaSizeAfter === "number" ? metaSizeAfter : null;
    let metrics24h: D1HealthSnapshot["metrics24h"] = null;
    let prev24h: D1HealthSnapshot["prev24h"] = null;
    let topReadsQueries: D1HealthSnapshot["topReadsQueries"] = [];
    let slowestQueries: D1HealthSnapshot["slowestQueries"] = [];

    if (!local && token && accountId) {
      try {
        const analytics = await collectD1AnalyticsMetrics(
          token,
          accountId,
          meta.databaseId
        );
        metrics24h = analytics.metrics24h;
        prev24h = analytics.prev24h;
        if (analytics.sizeBytes != null) sizeBytes = analytics.sizeBytes;
      } catch (err) {
        warnings.push(
          `D1 GraphQL analytics unavailable: ${err instanceof Error ? err.message : String(err)}`
        );
      }

      try {
        const byReads = runWranglerD1Insights(
          meta.databaseName,
          "reads",
          "sum",
          5
        );
        topReadsQueries = byReads.map((q) => ({
          runs: q.numberOfTimesRun,
          totalRead: q.totalRowsRead,
          avgRead: Number(q.avgRowsRead.toFixed(1)),
          avgMs: Number(q.avgDurationMs.toFixed(2)),
          efficiencyPct:
            q.queryEfficiency != null
              ? Math.round(q.queryEfficiency * 100)
              : null,
          sql: summarizeSql(q.query),
        }));

        const bySlowest = runWranglerD1Insights(
          meta.databaseName,
          "time",
          "avg",
          5
        );
        slowestQueries = bySlowest.map((q) => ({
          runs: q.numberOfTimesRun,
          avgMs: Number(q.avgDurationMs.toFixed(2)),
          avgRead: Number(q.avgRowsRead.toFixed(1)),
          totalRead: q.totalRowsRead,
          efficiencyPct:
            q.queryEfficiency != null
              ? Math.round(q.queryEfficiency * 100)
              : null,
          sql: summarizeSql(q.query),
        }));
      } catch (err) {
        warnings.push(
          `wrangler d1 insights unavailable: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    out.d1 = {
      databaseName: meta.databaseName,
      databaseId: meta.databaseId,
      sizeBytes,
      sizeQuotaPct:
        sizeBytes != null
          ? formatPct(sizeBytes, FREE_TIER_LIMITS.d1StorageBytes)
          : null,
      tableCounts,
      ftsAlignment: {
        mode: ftsMode,
        signalItemsCount,
        signalFtsCount,
        missingInFts,
        orphanInFts,
        mismatchedId,
        healthy:
          ftsMode === "deep-rowid"
            ? missingInFts === 0 && orphanInFts === 0 && mismatchedId === 0
            : !countMismatch,
      },
      latestMigration: latestMig,
      appliedMigrationsCount: migRows.length,
      metrics24h,
      prev24h,
      topReadsQueries,
      slowestQueries,
    };
  }

  if (sections.has("submissions") && existingTables.has("product_submissions")) {
    const res = await d1.batch<Record<string, unknown>>([
      {
        sql: `SELECT status, COUNT(*) AS cnt FROM product_submissions GROUP BY status`,
      },
      {
        sql: `SELECT COUNT(*) AS cnt FROM product_submissions WHERE created_at >= ?1`,
        params: [since24hIso],
      },
      {
        sql: `SELECT id, product_name, product_url, tagline, metrics_proof, contact_email, tier, locale, status, submitter_ip_hash, created_at
              FROM product_submissions
              ORDER BY created_at DESC
              LIMIT ?1`,
        params: [limit],
      },
    ]);

    const byStatus: Record<string, number> = {};
    let total = 0;
    for (const row of res[0]?.results ?? []) {
      const cnt = Number(row.cnt ?? 0);
      byStatus[String(row.status)] = cnt;
      total += cnt;
    }
    const last24hCount = Number(res[1]?.results[0]?.cnt ?? 0);
    const recent = (res[2]?.results ?? []) as unknown as ProductSubmissionRow[];

    const ipGroups = new Map<string, string[]>();
    for (const row of recent) {
      if (!row.submitter_ip_hash) continue;
      const list = ipGroups.get(row.submitter_ip_hash) ?? [];
      list.push(row.product_name);
      ipGroups.set(row.submitter_ip_hash, list);
    }
    const duplicateIpHashes = Array.from(ipGroups.entries())
      .filter(([, products]) => products.length > 1)
      .map(([hash, products]) => ({
        ipHashPrefix: hash.slice(0, 10),
        count: products.length,
        products,
      }));

    out.submissions = {
      total,
      byStatus,
      last24hCount,
      duplicateIpHashes,
      recent,
    };
  }

  if (sections.has("feedback")) {
    const res = await d1.batch<Record<string, unknown>>([
      {
        sql: `SELECT status, COUNT(*) AS cnt FROM user_feedback GROUP BY status`,
      },
      {
        sql: `SELECT COUNT(*) AS cnt FROM user_feedback WHERE created_at >= ?1`,
        params: [since24hIso],
      },
      {
        sql: `SELECT id, type, message, contact, page_path, locale, status, created_at
              FROM user_feedback
              ORDER BY created_at DESC
              LIMIT ?1`,
        params: [limit],
      },
      {
        sql: `SELECT status, COUNT(*) AS cnt FROM newsletter_subscribers GROUP BY status`,
      },
      {
        sql: `SELECT COUNT(*) AS cnt FROM newsletter_subscribers WHERE created_at >= ?1`,
        params: [since24hIso],
      },
    ]);

    const feedbackByStatus: Record<string, number> = {};
    let feedbackTotal = 0;
    for (const row of res[0]?.results ?? []) {
      const cnt = Number(row.cnt ?? 0);
      feedbackByStatus[String(row.status)] = cnt;
      feedbackTotal += cnt;
    }

    const newsletterByStatus: Record<string, number> = {};
    let newsletterTotal = 0;
    for (const row of res[3]?.results ?? []) {
      const cnt = Number(row.cnt ?? 0);
      newsletterByStatus[String(row.status)] = cnt;
      newsletterTotal += cnt;
    }

    out.feedback = {
      feedbackTotal,
      feedbackByStatus,
      feedbackLast24hCount: Number(res[1]?.results[0]?.cnt ?? 0),
      recentFeedback: (res[2]?.results ?? []) as unknown as FeedbackRow[],
      newsletterTotal,
      newsletterByStatus,
      newsletterLast24hCount: Number(res[4]?.results[0]?.cnt ?? 0),
    };
  }

  if (sections.has("sync") && existingTables.has("sync_runs")) {
    const res = await d1.query<SyncRunRow>(
      `SELECT id, date_key, run_mode, status, scanned_count, fetched_count, selected_count,
              llm_attempted, llm_failed, duration_ms, source_breakdown_json, created_at
       FROM sync_runs
       ORDER BY rowid DESC
       LIMIT 6`
    );

    const zeroCounter = new Map<string, number>();
    const recent = res.results.map((r) => {
      const zeroes = parseSourceBreakdownZeroes(r.source_breakdown_json);
      for (const s of zeroes) {
        zeroCounter.set(s, (zeroCounter.get(s) ?? 0) + 1);
      }
      return {
        dateKey: r.date_key,
        runMode: r.run_mode,
        status: r.status,
        scannedCount: Number(r.scanned_count),
        fetchedCount: Number(r.fetched_count),
        selectedCount: Number(r.selected_count),
        llmAttempted: Number(r.llm_attempted),
        llmFailed: Number(r.llm_failed),
        durationSec: Math.round(Number(r.duration_ms) / 1000),
        createdAt: r.created_at,
        zeroFetchedSources: zeroes,
      };
    });

    const repeatedZeroSources = Array.from(zeroCounter.entries())
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1])
      .map(([source, zeroCount]) => ({
        source,
        zeroCount,
        totalRuns: recent.length,
      }));

    out.sync = { recent, repeatedZeroSources };
  }

  return out;
}

function formatDeltaTag(delta: number | null): string {
  if (delta === null) return "";
  const sign = delta > 0 ? "+" : "";
  return ` (${sign}${delta}% vs 前24h)`;
}

function printHumanReport(report: OpsCheckReport): void {
  const hr = "─".repeat(72);
  console.log(`\n${hr}`);
  console.log(
    `AI Founder Radar — 运维巡检报告 (${report.mode.toUpperCase()})`
  );
  console.log(
    `生成时间: ${report.generatedAtBjt} BJT (${report.generatedAtUtc})`
  );
  console.log(
    `目标站点: ${report.meta.siteHost} | Worker: ${report.meta.workerName} | D1: ${report.meta.databaseName}`
  );
  console.log(hr);

  if (report.traffic) {
    const t = report.traffic;
    console.log("\n[1] 流量概览（近 24h vs 前 24h）");
    console.log(
      `  • Zone (${t.zoneName}) 请求: ${t.last24h.zoneRequests.toLocaleString()}${formatDeltaTag(t.zoneRequestsDeltaPct)} | 缓存命中: ${t.last24h.zoneCachedRequests.toLocaleString()} (${t.last24h.zoneCacheHitPct}%)`
    );
    console.log(
      `  • Zone HTML PV: ${t.last24h.zonePageViews.toLocaleString()} | 带宽: ${formatBytes(t.last24h.zoneBytes)} | 今日(UTC)独立IP: ${t.todayUtcUniques?.toLocaleString() ?? "N/A"}`
    );
    console.log(
      `  • Worker 调用: ${t.last24h.workerRequests.toLocaleString()}${formatDeltaTag(t.workerRequestsDeltaPct)} | 报错: ${t.last24h.workerErrors} | 免费额度占比: ${t.last24h.workerQuotaPct}% / 100K`
    );
    console.log(
      `  • Web Analytics RUM: ${t.last24h.rumTotalPageviews} PV / ${t.last24h.rumTotalVisits} Visits (前24h: ${t.prev24h.rumTotalPageviews} PV / ${t.prev24h.rumTotalVisits} Visits)`
    );
    console.log(
      `    └─ 常规人类浏览器约 ${t.last24h.rumHumanBrowserPageviews} PV / ${t.last24h.rumHumanBrowserVisits} Visits | Unknown/Headless/Bot 约 ${t.last24h.rumSuspectedHeadlessPageviews} PV`
    );
    if (t.topPaths24h.length > 0) {
      console.log(
        `  • RUM 热门路径: ${t.topPaths24h
          .slice(0, 5)
          .map((p) => `${p.path} (${p.pageviews})`)
          .join(" | ")}`
      );
    }
    if (t.topReferers24h.length > 0) {
      console.log(
        `  • RUM 来源 Top: ${t.topReferers24h
          .slice(0, 5)
          .map((r) => `${r.referer} (${r.pageviews})`)
          .join(" | ")}`
      );
    }
    if (t.topCountries24h.length > 0) {
      console.log(
        `  • RUM 地区 Top: ${t.topCountries24h
          .slice(0, 6)
          .map((c) => `${c.country}:${c.pageviews}`)
          .join(", ")}`
      );
    }
  }

  if (report.d1) {
    const d = report.d1;
    console.log("\n[2] D1 数据库健康度与额度");
    console.log(
      `  • 体积: ${formatBytes(d.sizeBytes)}${d.sizeQuotaPct != null ? ` (${d.sizeQuotaPct}% / 5 GB)` : ""} | 已应用 Migration: ${d.appliedMigrationsCount} (最新: ${d.latestMigration ? `${d.latestMigration.name} @ ${d.latestMigration.appliedAt} UTC` : "无"})`
    );
    if (d.metrics24h) {
      const m = d.metrics24h;
      const readDelta = d.prev24h
        ? formatDeltaTag(calcDeltaPct(m.rowsRead, d.prev24h.rowsRead))
        : "";
      console.log(
        `  • 近 24h 读取: ${m.readQueries.toLocaleString()} 次 / ${m.rowsRead.toLocaleString()} 行${readDelta} (${m.rowsReadQuotaPct}% / 5M)`
      );
      console.log(
        `  • 近 24h 写入: ${m.writeQueries.toLocaleString()} 次 / ${m.rowsWritten.toLocaleString()} 行 (${m.rowsWrittenQuotaPct}% / 100K)`
      );
      console.log(
        `  • 批处理延迟: P50 = ${m.p50Ms ?? "N/A"} ms | P90 = ${m.p90Ms ?? "N/A"} ms`
      );
    }
    const ftsStatus =
      d.ftsAlignment.mode === "deep-rowid"
        ? d.ftsAlignment.healthy
          ? "OK (深度 rowid 1:1 零漂移)"
          : `WARN (missing=${d.ftsAlignment.missingInFts}, orphan=${d.ftsAlignment.orphanInFts}, mismatch=${d.ftsAlignment.mismatchedId})`
        : d.ftsAlignment.healthy
          ? `OK (行数一致 ${d.ftsAlignment.signalItemsCount}/${d.ftsAlignment.signalFtsCount}；加 --check-fts 可做深度 rowid 校验)`
          : `WARN (行数不一致 ${d.ftsAlignment.signalItemsCount}/${d.ftsAlignment.signalFtsCount})`;
    console.log(`  • FTS5 rowid 对齐: ${ftsStatus}`);
    console.log(
      `  • 表行数: ${Object.entries(d.tableCounts)
        .map(([k, v]) => `${k}=${v}`)
        .join(" | ")}`
    );
    if (d.topReadsQueries.length > 0) {
      console.log("  • 24h 耗读 Top 5 SQL:");
      for (const q of d.topReadsQueries) {
        console.log(
          `    - [runs=${q.runs}, read=${q.totalRead}, avg=${q.avgRead}, ${q.avgMs}ms, eff=${q.efficiencyPct ?? "-"}%] ${q.sql}`
        );
      }
    }
    if (d.slowestQueries.length > 0) {
      console.log("  • 24h 平均最慢 Top 5 SQL:");
      for (const q of d.slowestQueries) {
        console.log(
          `    - [${q.avgMs}ms, runs=${q.runs}, avgRead=${q.avgRead}, eff=${q.efficiencyPct ?? "-"}%] ${q.sql}`
        );
      }
    }
  }

  if (report.submissions) {
    const s = report.submissions;
    const statusStr =
      Object.entries(s.byStatus)
        .map(([k, v]) => `${k}=${v}`)
        .join(", ") || "无";
    console.log(
      `\n[3] 产品提交 (product_submissions) — 总计 ${s.total} (近24h +${s.last24hCount} | ${statusStr})`
    );
    if (s.duplicateIpHashes.length > 0) {
      console.log(
        `  ⚠ 同 IP 多次提交提醒: ${s.duplicateIpHashes
          .map((g) => `${g.ipHashPrefix}… x${g.count} (${g.products.join(" / ")})`)
          .join("; ")}`
      );
    }
    if (s.recent.length === 0) {
      console.log("  (暂无记录)");
    } else {
      for (const row of s.recent) {
        console.log(
          `  • [${formatBeijingTime(row.created_at)} BJT] [${row.status}/${row.locale}] ${row.product_name} — ${row.product_url}`
        );
        console.log(
          `    邮箱: ${row.contact_email} | 证明: ${row.metrics_proof || "(空)"} | ID: ${row.id}`
        );
      }
    }
  }

  if (report.feedback) {
    const f = report.feedback;
    const fbStatus =
      Object.entries(f.feedbackByStatus)
        .map(([k, v]) => `${k}=${v}`)
        .join(", ") || "无";
    const nlStatus =
      Object.entries(f.newsletterByStatus)
        .map(([k, v]) => `${k}=${v}`)
        .join(", ") || "无";
    console.log(
      `\n[4] 用户反馈 & 订阅 — Feedback 总计 ${f.feedbackTotal} (近24h +${f.feedbackLast24hCount} | ${fbStatus}) | Newsletter 总计 ${f.newsletterTotal} (近24h +${f.newsletterLast24hCount} | ${nlStatus})`
    );
    if (f.recentFeedback.length === 0) {
      console.log("  (暂无反馈)");
    } else {
      for (const row of f.recentFeedback) {
        console.log(
          `  • [${formatBeijingTime(row.created_at)} BJT] [${row.status}/${row.type}/${row.locale}] ${row.page_path} | 联系: ${row.contact || "(空)"}`
        );
        console.log(`    内容: ${row.message.replace(/\s+/g, " ")} | ID: ${row.id}`);
      }
    }
  }

  if (report.sync) {
    console.log("\n[5] 每日同步任务 (sync_runs 最近 6 次)");
    if (report.sync.recent.length === 0) {
      console.log("  (暂无同步记录)");
    } else {
      for (const r of report.sync.recent) {
        const zeroTag =
          r.zeroFetchedSources.length > 0
            ? ` | 0抓取源: ${r.zeroFetchedSources.join(",")}`
            : "";
        console.log(
          `  • [${formatBeijingTime(r.createdAt)} BJT] ${r.dateKey} (${r.runMode}) status=${r.status} | 扫描=${r.scannedCount} 抓取=${r.fetchedCount} 入库=${r.selectedCount} LLM失败=${r.llmFailed} 耗时=${r.durationSec}s${zeroTag}`
        );
      }
      if (report.sync.repeatedZeroSources.length > 0) {
        console.log(
          `  ⚠ 连续 0 抓取信源提示: ${report.sync.repeatedZeroSources
            .map((z) => `${z.source} (${z.zeroCount}/${z.totalRuns}次为0)`)
            .join(", ")}`
        );
      }
    }
  }

  if (report.warnings.length > 0) {
    console.log("\n[提示 / 降级信息]");
    for (const w of report.warnings) {
      console.log(`  ! ${w}`);
    }
  }
  console.log(`\n${hr}\n`);
}

function printHelp(): void {
  console.log(`Usage: npm run ops:check -- [options]

Read-only local operations health check for AI Founder Radar.

Options:
  --only=<list>   Comma-separated sections: ${ALL_OPS_SECTIONS.join(",")}
  --limit=<1-100> Max rows for submissions/feedback lists (default: 10)
  --check-fts     Run deep FTS5 rowid LEFT JOIN drift scan (default: fast count parity)
  --local         Query local .wrangler D1 SQLite (skips Cloudflare Analytics)
  --json          Output machine-readable JSON
  -h, --help      Show this help message

Examples:
  npm run ops:check
  npm run ops:check -- --only=submissions,feedback --limit=20
  npm run ops:check -- --only=d1
  npm run ops:check -- --only=traffic
  npm run --silent ops:check -- --json`);
}

async function main(): Promise<void> {
  const args = parseOpsArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  const meta = loadWranglerProjectMeta();
  const sectionSet = new Set<OpsSection>(args.sections);
  const warnings: string[] = [];
  const nowIso = new Date().toISOString();

  const report: OpsCheckReport = {
    generatedAtUtc: nowIso,
    generatedAtBjt: formatBeijingTime(nowIso),
    mode: args.local ? "local" : "remote",
    meta,
    warnings,
  };

  let token: string | null = null;
  let accountId: string | null = null;
  let zoneId: string | null = null;

  const needsCloudflareApi =
    !args.local && (sectionSet.has("traffic") || sectionSet.has("d1"));

  if (needsCloudflareApi) {
    token = resolveCloudflareAuthToken();
    if (!token) {
      warnings.push(
        "未获取到 Cloudflare Auth Token（请先执行 `npx wrangler login` 或配置 `CLOUDFLARE_API_TOKEN`），已跳过 Cloudflare Analytics 指标。"
      );
    } else {
      const ids = await resolveCloudflareIds(token, meta.zoneName);
      accountId = ids.accountId;
      zoneId = ids.zoneId;
      if (!accountId) {
        warnings.push("未能解析 Cloudflare Account ID，已跳过账户级 Analytics。");
      }
    }
  } else if (args.local && sectionSet.has("traffic")) {
    warnings.push("--local 模式下已跳过远端 Cloudflare 流量查询。");
  }

  const needsD1 =
    sectionSet.has("d1") ||
    sectionSet.has("submissions") ||
    sectionSet.has("feedback") ||
    sectionSet.has("sync");

  const trafficPromise =
    sectionSet.has("traffic") && !args.local && token && accountId
      ? collectTrafficSnapshot(token, accountId, zoneId, meta).catch((err) => {
          warnings.push(
            `流量查询失败: ${err instanceof Error ? err.message : String(err)}`
          );
          return undefined;
        })
      : Promise.resolve(undefined);

  const d1Promise: Promise<DbSectionsResult> = needsD1
    ? (async () => {
        const d1 = resolveCliD1Executor({ remote: !args.local });
        if (!d1) {
          throw new Error(
            args.local
              ? "未找到本地 .wrangler D1 SQLite 文件（可先运行 npm run sync:local-from-prod）。"
              : "无法初始化远程 D1 执行器（请确认 wrangler 已登录）。"
          );
        }
        return collectD1DatabaseSections({
          d1,
          sections: sectionSet,
          limit: args.limit,
          meta,
          token,
          accountId,
          local: args.local,
          checkFts: args.checkFts,
          warnings,
        });
      })()
    : Promise.resolve<DbSectionsResult>({});

  const [traffic, dbSections] = await Promise.all([trafficPromise, d1Promise]);
  if (traffic) report.traffic = traffic;
  if (dbSections.d1) report.d1 = dbSections.d1;
  if (dbSections.submissions) report.submissions = dbSections.submissions;
  if (dbSections.feedback) report.feedback = dbSections.feedback;
  if (dbSections.sync) report.sync = dbSections.sync;

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printHumanReport(report);
  }
}

const isEntrypoint =
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isEntrypoint) {
  main().catch((err) => {
    console.error(
      "❌ ops-check 执行失败:",
      err instanceof Error ? err.message : String(err)
    );
    process.exit(1);
  });
}
