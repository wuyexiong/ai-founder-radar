import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  createHttpD1Executor,
  D1_MAX_BATCH_STATEMENTS,
  DEFAULT_D1_DATABASE_ID,
  DEFAULT_D1_DATABASE_NAME,
  type D1Executor,
  type D1QueryResult,
  type D1ScalarParam,
  type D1StatementSpec,
  formatSqlWithInlineParams,
  normalizeD1Params,
} from "@/db/d1";

const SELECT_LIKE_RE = /^\s*(?:SELECT|WITH|PRAGMA|EXPLAIN)\b/i;

export function createSqliteD1Executor(sqliteDb: DatabaseSync): D1Executor {
  const execSingle = <T = Record<string, unknown>>(
    sql: string,
    params?: readonly D1ScalarParam[]
  ): D1QueryResult<T> => {
    const normalized = normalizeD1Params(params);
    const stmt = sqliteDb.prepare(sql);
    const isReader =
      SELECT_LIKE_RE.test(sql) || /\bRETURNING\b/i.test(sql);

    const start = performance.now();
    if (isReader) {
      const rawRows = stmt.all(...normalized) as unknown[];
      const results = rawRows.map((row) => ({
        ...(row as Record<string, unknown>),
      })) as T[];
      return {
        results,
        success: true,
        meta: {
          duration: performance.now() - start,
          rows_read: results.length,
          rows_written: 0,
        },
      };
    }

    const runRes = stmt.run(...normalized);
    return {
      results: [],
      success: true,
      meta: {
        duration: performance.now() - start,
        changes: Number(runRes.changes ?? 0),
        last_row_id: Number(runRes.lastInsertRowid ?? 0),
        rows_written: Number(runRes.changes ?? 0),
      },
    };
  };

  return {
    mode: "sqlite",
    async query<T = Record<string, unknown>>(
      sql: string,
      params?: readonly D1ScalarParam[]
    ): Promise<D1QueryResult<T>> {
      return execSingle<T>(sql, params);
    },
    async first<T = Record<string, unknown>>(
      sql: string,
      params?: readonly D1ScalarParam[]
    ): Promise<T | null> {
      const res = execSingle<T>(sql, params);
      return res.results[0] ?? null;
    },
    async run(
      sql: string,
      params?: readonly D1ScalarParam[]
    ): Promise<D1QueryResult<Record<string, unknown>>> {
      return execSingle<Record<string, unknown>>(sql, params);
    },
    async batch<T = Record<string, unknown>>(
      statements: readonly D1StatementSpec[]
    ): Promise<D1QueryResult<T>[]> {
      if (statements.length === 0) return [];
      const out: D1QueryResult<T>[] = [];
      // Mirror Cloudflare D1's hard 40-statement per-batch transaction boundary
      for (let i = 0; i < statements.length; i += D1_MAX_BATCH_STATEMENTS) {
        const chunk = statements.slice(i, i + D1_MAX_BATCH_STATEMENTS);
        sqliteDb.exec("BEGIN IMMEDIATE");
        try {
          for (const s of chunk) {
            out.push(execSingle<T>(s.sql, s.params));
          }
          sqliteDb.exec("COMMIT");
        } catch (err) {
          try {
            sqliteDb.exec("ROLLBACK");
          } catch {
            // ignore rollback error
          }
          throw err;
        }
      }
      return out;
    },
  };
}

export function loadAllMigrationSqlFiles(
  migrationsPath = resolve(process.cwd(), "migrations")
): string[] {
  if (existsSync(migrationsPath) && statSync(migrationsPath).isDirectory()) {
    return readdirSync(migrationsPath)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .map((f) => readFileSync(resolve(migrationsPath, f), "utf8"));
  }
  return [readFileSync(migrationsPath, "utf8")];
}

export function createInMemoryD1Executor(
  migrationsPath = resolve(process.cwd(), "migrations")
): { db: DatabaseSync; executor: D1Executor } {
  const db = new DatabaseSync(":memory:");
  for (const schemaSql of loadAllMigrationSqlFiles(migrationsPath)) {
    db.exec(schemaSql);
  }
  return { db, executor: createSqliteD1Executor(db) };
}

export function findLocalWranglerD1SqlitePath(
  cwd = process.cwd()
): string | null {
  const d1Dir = resolve(
    cwd,
    ".wrangler/state/v3/d1/miniflare-D1DatabaseObject"
  );
  if (!existsSync(d1Dir)) return null;
  const files = readdirSync(d1Dir)
    .filter((f) => f.endsWith(".sqlite"))
    .sort();
  if (files.length === 0) return null;
  return resolve(d1Dir, files[0]!);
}

const MAX_CLI_COMMAND_BYTES = 160_000;

export function createWranglerCliD1Executor(options?: {
  databaseName?: string;
  remote?: boolean;
  cwd?: string;
}): D1Executor {
  const cwd = options?.cwd ?? process.cwd();
  const databaseName = options?.databaseName ?? DEFAULT_D1_DATABASE_NAME;
  const remote = options?.remote ?? true;
  const wranglerBin = resolve(cwd, "node_modules/.bin/wrangler");

  const runWranglerSql = <T = Record<string, unknown>>(
    sqlCommand: string
  ): D1QueryResult<T>[] => {
    const args = [
      "d1",
      "execute",
      databaseName,
      remote ? "--remote" : "--local",
      "--command",
      sqlCommand,
      "--json",
    ];

    let lastErr: unknown;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const stdout = execFileSync(wranglerBin, args, {
          cwd,
          encoding: "utf8",
          maxBuffer: 64 * 1024 * 1024,
          env: {
            ...process.env,
            WRANGLER_LOG_PATH:
              process.env.WRANGLER_LOG_PATH || "/tmp/wrangler.log",
          },
        });
        const parsed = JSON.parse(stdout) as Array<{
          results?: T[];
          success?: boolean;
          meta?: D1QueryResult<T>["meta"];
        }>;
        if (!Array.isArray(parsed)) {
          throw new Error(`Unexpected wrangler d1 execute JSON output`);
        }
        return parsed.map((entry) => ({
          results: Array.isArray(entry.results) ? entry.results : [],
          success: entry.success !== false,
          meta: entry.meta,
        }));
      } catch (err) {
        const execErr = err as { stdout?: string; stderr?: string; message?: string };
        let detail = execErr.message || String(err);
        if (typeof execErr.stdout === "string" && execErr.stdout.trim()) {
          try {
            const errJson = JSON.parse(execErr.stdout) as {
              error?: { text?: string; notes?: Array<{ text?: string }> };
            };
            const notes = errJson.error?.notes
              ?.map((n) => n.text)
              .filter(Boolean)
              .join("; ");
            detail = [errJson.error?.text, notes].filter(Boolean).join(" — ") || detail;
          } catch {
            detail = execErr.stdout.slice(0, 400);
          }
        }
        lastErr = new Error(
          `wrangler d1 execute failed (attempt ${attempt}/3): ${detail.slice(0, 500)}`
        );
        if (attempt < 3) {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, attempt * 1200);
        }
      }
    }
    throw lastErr;
  };

  return {
    mode: "wrangler-cli",
    async query<T = Record<string, unknown>>(
      sql: string,
      params?: readonly D1ScalarParam[]
    ): Promise<D1QueryResult<T>> {
      const formatted = formatSqlWithInlineParams(sql, params);
      const list = runWranglerSql<T>(formatted);
      return list[0] ?? { results: [], success: true };
    },
    async first<T = Record<string, unknown>>(
      sql: string,
      params?: readonly D1ScalarParam[]
    ): Promise<T | null> {
      const res = await this.query<T>(sql, params);
      return res.results[0] ?? null;
    },
    async run(
      sql: string,
      params?: readonly D1ScalarParam[]
    ): Promise<D1QueryResult<Record<string, unknown>>> {
      return this.query<Record<string, unknown>>(sql, params);
    },
    async batch<T = Record<string, unknown>>(
      statements: readonly D1StatementSpec[]
    ): Promise<D1QueryResult<T>[]> {
      if (statements.length === 0) return [];
      const out: D1QueryResult<T>[] = [];
      let bucket: string[] = [];
      let bucketBytes = 0;

      const flushBucket = () => {
        if (bucket.length === 0) return;
        const sqlBlock = `${bucket.join(";\n")};`;
        out.push(...runWranglerSql<T>(sqlBlock));
        bucket = [];
        bucketBytes = 0;
      };

      for (const s of statements) {
        const inline = formatSqlWithInlineParams(s.sql, s.params).replace(
          /;\s*$/,
          ""
        );
        const inlineBytes = Buffer.byteLength(inline, "utf8") + 2;
        if (
          bucket.length > 0 &&
          (bucket.length >= D1_MAX_BATCH_STATEMENTS ||
            bucketBytes + inlineBytes > MAX_CLI_COMMAND_BYTES)
        ) {
          flushBucket();
        }
        bucket.push(inline);
        bucketBytes += inlineBytes;
      }
      flushBucket();
      return out;
    },
  };
}

export function resolveCliD1Executor(options?: {
  remote?: boolean;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
}): D1Executor | null {
  const env = options?.env ?? process.env;
  const cwd = options?.cwd ?? process.cwd();
  const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const apiToken = env.CLOUDFLARE_API_TOKEN?.trim();
  const databaseId = env.CF_D1_DATABASE_ID?.trim() || DEFAULT_D1_DATABASE_ID;

  if (options?.remote === true) {
    if (accountId && apiToken) {
      return createHttpD1Executor({ accountId, databaseId, apiToken });
    }
    return createWranglerCliD1Executor({ remote: true, cwd });
  }

  if (options?.remote === false) {
    const sqlitePath = findLocalWranglerD1SqlitePath(cwd);
    if (!sqlitePath) return null;
    const sqliteDb = new DatabaseSync(sqlitePath);
    return createSqliteD1Executor(sqliteDb);
  }

  // Auto-resolve: prefer HTTP API when CI tokens exist, otherwise local .wrangler sqlite if present
  if (accountId && apiToken) {
    return createHttpD1Executor({ accountId, databaseId, apiToken });
  }
  const sqlitePath = findLocalWranglerD1SqlitePath(cwd);
  if (sqlitePath) {
    const sqliteDb = new DatabaseSync(sqlitePath);
    return createSqliteD1Executor(sqliteDb);
  }
  return null;
}
