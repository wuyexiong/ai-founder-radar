import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  D1Executor,
  D1QueryResult,
  D1ScalarParam,
  D1StatementSpec,
} from "../../src/db/d1";
import {
  createSqliteD1Executor,
  loadAllMigrationSqlFiles,
} from "../../src/db/d1-cli";
import {
  buildHubStatsRefreshStatements,
  buildSignalUpsertStatements,
  type D1SignalWriteRecord,
  executeGroupedStatementsInBatches,
  refreshCorpusRuntimeSnapshot,
  toUtcIsoString,
} from "../../src/lib/d1-write-helpers";
import type { EdgeCacheLike } from "../../src/lib/edge-cache";
import {
  createRadarWorkerGateway,
  type ExecutionContextLike,
  type FallbackSsrFetch,
} from "../../src/worker/gateway";
import type { WorkerEnv } from "../../src/worker/types";

const CACHED_MIGRATION_SQLS = loadAllMigrationSqlFiles(
  resolve(process.cwd(), "migrations")
);

export interface SeedSubscriberInput {
  id: string;
  email: string;
  locale: string;
  cadence?: string;
  status: string;
  unsubscribeToken: string;
  confirmToken?: string | null;
  confirmSentAt?: Date | string | null;
  confirmedAt?: Date | string | null;
  signupIpHash?: string | null;
  lastSentDate?: string | null;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface SubscriberViewRow {
  id: string;
  email: string;
  locale: string;
  cadence: string;
  status: string;
  unsubscribeToken: string;
  confirmToken: string | null;
  confirmSentAt: string | null;
  confirmedAt: string | null;
  signupIpHash: string | null;
  lastSentDate: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SeedFeedbackInput {
  id: string;
  type?: string;
  message: string;
  contact?: string | null;
  pagePath?: string;
  locale?: string;
  status?: string;
  submitterIpHash?: string | null;
  createdAt?: Date | string;
}

export interface FeedbackViewRow {
  id: string;
  type: string;
  message: string;
  contact: string | null;
  pagePath: string;
  locale: string;
  status: string;
  submitterIpHash: string | null;
  createdAt: string;
}

export interface TestD1Stats {
  queryCount: number;
  firstCount: number;
  runCount: number;
  batchCount: number;
  sqlLog: string[];
}

export interface TestD1Harness {
  sqlite: DatabaseSync;
  executor: D1Executor;
  stats: TestD1Stats;
  resetStats: () => void;
  setThrowOnQuery: (shouldThrow: boolean) => void;
  seedSignals: (
    records: readonly D1SignalWriteRecord[],
    options?: {
      conflictTarget?: "id" | "source_url";
      refreshHubs?: boolean;
      dailySummary?: {
        dateKey: string;
        scannedCount?: number;
        summaryZh?: string;
        summaryTranslations?: Record<string, string>;
        usNightCheckedAt?: string | null;
        staticDeployedAt?: string | null;
        updatedAt?: string;
      };
    }
  ) => Promise<void>;
  seedSubscribers: (rows: readonly SeedSubscriberInput[]) => Promise<void>;
  listSubscribers: () => SubscriberViewRow[];
  findSubscriberByEmail: (email: string) => SubscriberViewRow | undefined;
  findSubscriberById: (id: string) => SubscriberViewRow | undefined;
  updateSubscriberConfirmSentAt: (email: string, sentAt: Date | string) => void;
  seedFeedback: (rows: readonly SeedFeedbackInput[]) => Promise<void>;
  listFeedback: () => FeedbackViewRow[];
}

function mapSubscriberRow(raw: Record<string, unknown>): SubscriberViewRow {
  return {
    id: String(raw.id),
    email: String(raw.email),
    locale: String(raw.locale),
    cadence: typeof raw.cadence === "string" ? raw.cadence : "daily",
    status: String(raw.status),
    unsubscribeToken: String(raw.unsubscribe_token),
    confirmToken:
      typeof raw.confirm_token === "string" ? raw.confirm_token : null,
    confirmSentAt:
      typeof raw.confirm_sent_at === "string" ? raw.confirm_sent_at : null,
    confirmedAt:
      typeof raw.confirmed_at === "string" ? raw.confirmed_at : null,
    signupIpHash:
      typeof raw.signup_ip_hash === "string" ? raw.signup_ip_hash : null,
    lastSentDate:
      typeof raw.last_sent_date === "string" ? raw.last_sent_date : null,
    createdAt: String(raw.created_at),
    updatedAt: String(raw.updated_at),
  };
}

function mapFeedbackRow(raw: Record<string, unknown>): FeedbackViewRow {
  return {
    id: String(raw.id),
    type: String(raw.type),
    message: String(raw.message),
    contact: typeof raw.contact === "string" ? raw.contact : null,
    pagePath: String(raw.page_path),
    locale: String(raw.locale),
    status: String(raw.status),
    submitterIpHash:
      typeof raw.submitter_ip_hash === "string" ? raw.submitter_ip_hash : null,
    createdAt: String(raw.created_at),
  };
}

export function createTestD1(
  options: { throwOnQuery?: boolean } = {}
): TestD1Harness {
  const sqlite = new DatabaseSync(":memory:");
  for (const sql of CACHED_MIGRATION_SQLS) {
    sqlite.exec(sql);
  }
  const rawExecutor = createSqliteD1Executor(sqlite);

  let throwOnQuery = Boolean(options.throwOnQuery);
  const stats: TestD1Stats = {
    queryCount: 0,
    firstCount: 0,
    runCount: 0,
    batchCount: 0,
    sqlLog: [],
  };

  const guardThrow = () => {
    if (throwOnQuery) {
      throw new Error(
        "D1_ERROR: transient SQLite network timeout on secret_token_xyz"
      );
    }
  };

  const executor: D1Executor = {
    mode: "sqlite",
    async query<T = Record<string, unknown>>(
      sql: string,
      params?: readonly D1ScalarParam[]
    ): Promise<D1QueryResult<T>> {
      stats.queryCount += 1;
      stats.sqlLog.push(sql);
      guardThrow();
      return rawExecutor.query<T>(sql, params);
    },
    async first<T = Record<string, unknown>>(
      sql: string,
      params?: readonly D1ScalarParam[]
    ): Promise<T | null> {
      stats.firstCount += 1;
      stats.sqlLog.push(sql);
      guardThrow();
      return rawExecutor.first<T>(sql, params);
    },
    async run(
      sql: string,
      params?: readonly D1ScalarParam[]
    ): Promise<D1QueryResult<Record<string, unknown>>> {
      stats.runCount += 1;
      stats.sqlLog.push(sql);
      guardThrow();
      return rawExecutor.run(sql, params);
    },
    async batch<T = Record<string, unknown>>(
      statements: readonly D1StatementSpec[]
    ): Promise<D1QueryResult<T>[]> {
      stats.batchCount += 1;
      for (const s of statements) {
        stats.sqlLog.push(s.sql);
      }
      guardThrow();
      return rawExecutor.batch<T>(statements);
    },
  };

  return {
    sqlite,
    executor,
    stats,
    resetStats() {
      stats.queryCount = 0;
      stats.firstCount = 0;
      stats.runCount = 0;
      stats.batchCount = 0;
      stats.sqlLog = [];
    },
    setThrowOnQuery(shouldThrow: boolean) {
      throwOnQuery = shouldThrow;
    },
    async seedSignals(records, seedOpts) {
      const conflictTarget = seedOpts?.conflictTarget ?? "id";
      const groups = records.map((r) =>
        buildSignalUpsertStatements(r, conflictTarget)
      );
      await executeGroupedStatementsInBatches(rawExecutor, groups);

      // Group records by dateKey and upsert daily_stats automatically
      const byDate = new Map<string, D1SignalWriteRecord[]>();
      for (const rec of records) {
        const list = byDate.get(rec.dateKey) ?? [];
        list.push(rec);
        byDate.set(rec.dateKey, list);
      }

      for (const [dateKey, dayList] of byDate.entries()) {
        const custom =
          seedOpts?.dailySummary?.dateKey === dateKey
            ? seedOpts.dailySummary
            : undefined;
        const scannedCount = custom?.scannedCount ?? dayList.length * 4;
        const selectedCount = dayList.length;
        const summaryZh = custom?.summaryZh ?? `精选 ${selectedCount} 条商业信号。`;
        const summaryJson = JSON.stringify(custom?.summaryTranslations ?? {});
        const updatedAt = custom?.updatedAt ?? new Date().toISOString();

        await rawExecutor.run(
          `INSERT INTO daily_stats (
             date_key, scanned_count, selected_count, estimated_read_minutes,
             summary_note, summary_translations_json, updated_at, us_night_checked_at, static_deployed_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
           ON CONFLICT(date_key) DO UPDATE SET
             scanned_count = excluded.scanned_count,
             selected_count = excluded.selected_count,
             estimated_read_minutes = excluded.estimated_read_minutes,
             summary_note = excluded.summary_note,
             summary_translations_json = excluded.summary_translations_json,
             updated_at = excluded.updated_at,
             us_night_checked_at = COALESCE(excluded.us_night_checked_at, daily_stats.us_night_checked_at),
             static_deployed_at = COALESCE(excluded.static_deployed_at, daily_stats.static_deployed_at)`,
          [
            dateKey,
            scannedCount,
            selectedCount,
            Math.max(2, Math.ceil(selectedCount * 0.45)),
            summaryZh,
            summaryJson,
            updatedAt,
            custom?.usNightCheckedAt ?? null,
            custom?.staticDeployedAt ?? null,
          ]
        );
      }

      if (seedOpts?.refreshHubs !== false) {
        await rawExecutor.batch(buildHubStatsRefreshStatements());
        await refreshCorpusRuntimeSnapshot(rawExecutor);
      }
    },
    async seedSubscribers(rows) {
      for (const r of rows) {
        const nowIso = new Date().toISOString();
        await rawExecutor.run(
          `INSERT INTO newsletter_subscribers (
             id, email, locale, cadence, status, unsubscribe_token, confirm_token,
             confirm_sent_at, confirmed_at, signup_ip_hash, last_sent_date,
             created_at, updated_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`,
          [
            r.id,
            r.email.toLowerCase(),
            r.locale,
            r.cadence ?? "daily",
            r.status,
            r.unsubscribeToken,
            r.confirmToken ?? null,
            toUtcIsoString(r.confirmSentAt, false),
            toUtcIsoString(r.confirmedAt, false),
            r.signupIpHash ?? null,
            r.lastSentDate ?? null,
            toUtcIsoString(r.createdAt, true) ?? nowIso,
            toUtcIsoString(r.updatedAt, true) ?? nowIso,
          ]
        );
      }
    },
    listSubscribers() {
      const raw = sqlite
        .prepare("SELECT * FROM newsletter_subscribers ORDER BY rowid ASC")
        .all() as Record<string, unknown>[];
      return raw.map(mapSubscriberRow);
    },
    findSubscriberByEmail(email: string) {
      const raw = sqlite
        .prepare("SELECT * FROM newsletter_subscribers WHERE email = ? LIMIT 1")
        .get(email.toLowerCase()) as Record<string, unknown> | undefined;
      return raw ? mapSubscriberRow(raw) : undefined;
    },
    findSubscriberById(id: string) {
      const raw = sqlite
        .prepare("SELECT * FROM newsletter_subscribers WHERE id = ? LIMIT 1")
        .get(id) as Record<string, unknown> | undefined;
      return raw ? mapSubscriberRow(raw) : undefined;
    },
    updateSubscriberConfirmSentAt(email: string, sentAt: Date | string) {
      sqlite
        .prepare(
          "UPDATE newsletter_subscribers SET confirm_sent_at = ? WHERE email = ?"
        )
        .run(toUtcIsoString(sentAt, true), email.toLowerCase());
    },
    async seedFeedback(rows) {
      for (const r of rows) {
        const nowIso = new Date().toISOString();
        await rawExecutor.run(
          `INSERT INTO user_feedback (
             id, type, message, contact, page_path, locale, status,
             submitter_ip_hash, created_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
          [
            r.id,
            r.type ?? "suggestion",
            r.message,
            r.contact ?? null,
            r.pagePath ?? "/",
            r.locale ?? "en",
            r.status ?? "open",
            r.submitterIpHash ?? null,
            toUtcIsoString(r.createdAt, true) ?? nowIso,
          ]
        );
      }
    },
    listFeedback() {
      const raw = sqlite
        .prepare("SELECT * FROM user_feedback ORDER BY rowid ASC")
        .all() as Record<string, unknown>[];
      return raw.map(mapFeedbackRow);
    },
  };
}

export interface MemoryEdgeCache extends EdgeCacheLike {
  stats: {
    matches: number;
    puts: number;
    deletes: number;
  };
  keys: () => string[];
  clear: () => void;
}

export function createMemoryEdgeCache(): MemoryEdgeCache {
  const store = new Map<
    string,
    { status: number; statusText: string; headers: [string, string][]; body: Uint8Array }
  >();
  const stats = { matches: 0, puts: 0, deletes: 0 };

  const resolveKey = (req: Request | string): string =>
    typeof req === "string" ? req : req.url;

  return {
    stats,
    keys: () => Array.from(store.keys()),
    clear: () => {
      store.clear();
      stats.matches = 0;
      stats.puts = 0;
      stats.deletes = 0;
    },
    async match(req: Request | string): Promise<Response | undefined> {
      stats.matches += 1;
      const entry = store.get(resolveKey(req));
      if (!entry) return undefined;
      return new Response(entry.body.slice(), {
        status: entry.status,
        statusText: entry.statusText,
        headers: entry.headers,
      });
    },
    async put(req: Request | string, response: Response): Promise<void> {
      if (typeof req !== "string" && req.method !== "GET") {
        throw new TypeError(
          `Cache API only supports GET requests (got ${req.method})`
        );
      }
      const vary = response.headers.get("vary") ?? "";
      if (vary.trim() === "*") {
        throw new TypeError("Cache API rejects responses with Vary: *");
      }
      const cc = (response.headers.get("cache-control") ?? "").toLowerCase();
      if (
        cc.includes("no-store") ||
        cc.includes("private") ||
        response.headers.has("set-cookie")
      ) {
        return;
      }
      stats.puts += 1;
      const buf = new Uint8Array(await response.clone().arrayBuffer());
      const headers: [string, string][] = [];
      response.headers.forEach((v, k) => headers.push([k, v]));
      store.set(resolveKey(req), {
        status: response.status,
        statusText: response.statusText,
        headers,
        body: buf,
      });
    },
    async delete(req: Request | string): Promise<boolean> {
      stats.deletes += 1;
      return store.delete(resolveKey(req));
    },
  };
}

export function createTestWorkerHarness(options?: {
  env?: WorkerEnv;
  isDev?: boolean;
  fallbackFetch?: FallbackSsrFetch;
}) {
  const pendingWaitUntil: Promise<unknown>[] = [];
  const ctx: ExecutionContextLike = {
    waitUntil(promise: Promise<unknown>) {
      pendingWaitUntil.push(promise);
    },
  };

  const defaultFallback: FallbackSsrFetch = async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname.length > 1 && !pathname.includes("..")) {
      const candidate = resolve(process.cwd(), "public", pathname.slice(1));
      if (existsSync(candidate)) {
        const bytes = readFileSync(candidate);
        const contentType = pathname.endsWith(".txt")
          ? "text/plain; charset=utf-8"
          : pathname.endsWith(".webmanifest") || pathname.endsWith(".json")
            ? "application/manifest+json; charset=utf-8"
            : pathname.endsWith(".svg")
              ? "image/svg+xml"
              : pathname.endsWith(".png")
                ? "image/png"
                : "application/octet-stream";
        return new Response(new Uint8Array(bytes), {
          status: 200,
          headers: { "Content-Type": contentType },
        });
      }
    }
    return new Response(`SSR:${pathname}`, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  };

  const gateway = createRadarWorkerGateway({
    fallbackFetch: options?.fallbackFetch ?? defaultFallback,
    isDev: options?.isDev ?? false,
  });

  return {
    ctx,
    async fetch(
      input: string | URL | Request,
      init?: RequestInit,
      envOverride?: WorkerEnv
    ): Promise<Response> {
      const req =
        input instanceof Request
          ? input
          : new Request(
              typeof input === "string" && input.startsWith("/")
                ? `https://radar.aibuildon.com${input}`
                : String(input),
              init
            );
      const mergedEnv: WorkerEnv = {
        ...(options?.env ?? {}),
        ...(envOverride ?? {}),
      };
      const res = await gateway.fetch(req, mergedEnv, ctx);
      await this.flushWaitUntil();
      return res;
    },
    async flushWaitUntil(): Promise<void> {
      while (pendingWaitUntil.length > 0) {
        const batch = pendingWaitUntil.splice(0, pendingWaitUntil.length);
        await Promise.allSettled(batch);
      }
    },
  };
}
