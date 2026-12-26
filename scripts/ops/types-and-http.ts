import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

export type OpsSection = "traffic" | "d1" | "submissions" | "feedback" | "sync";

export const ALL_OPS_SECTIONS: readonly OpsSection[] = [
  "traffic",
  "d1",
  "submissions",
  "feedback",
  "sync",
] as const;

export const FREE_TIER_LIMITS = {
  workerRequestsPerDay: 100_000,
  d1RowsReadPerDay: 5_000_000,
  d1RowsWrittenPerDay: 100_000,
  d1StorageBytes: 5 * 1024 * 1024 * 1024,
} as const;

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
  duplicateIpHashes: Array<{
    ipHashPrefix: string;
    count: number;
    products: string[];
  }>;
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
  repeatedZeroSources: Array<{
    source: string;
    zeroCount: number;
    totalRuns: number;
  }>;
}

export interface DbSectionsResult {
  d1?: D1HealthSnapshot;
  submissions?: SubmissionsSnapshot;
  feedback?: FeedbackAndNewsletterSnapshot;
  sync?: SyncRunsSnapshot;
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

export function formatDeltaTag(delta: number | null): string {
  if (delta === null) return "";
  const sign = delta > 0 ? "+" : "";
  return ` (${sign}${delta}% vs 前24h)`;
}

export function getWranglerBin(cwd = process.cwd()): string {
  return resolve(cwd, "node_modules/.bin/wrangler");
}

export function resolveCloudflareAuthToken(cwd = process.cwd()): string | null {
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

export async function cfRestGet<T>(token: string, path: string): Promise<T> {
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

export async function cfGraphQl<T>(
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

export async function resolveCloudflareIds(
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
