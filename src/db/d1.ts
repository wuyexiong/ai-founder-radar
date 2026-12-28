export const DEFAULT_D1_DATABASE_ID = "ebf9e609-9116-4e61-be95-a32a9d6af910";
export const DEFAULT_D1_DATABASE_NAME = "ai-founder-radar-db";
export const D1_MAX_BATCH_STATEMENTS = 40;
export const D1_MAX_BOUND_PARAMS = 100;

export type D1ScalarParam = string | number | boolean | null | undefined | Date;
export type D1NormalizedParam = string | number | null;

export interface D1StatementSpec {
  sql: string;
  params?: readonly D1ScalarParam[];
}

export interface D1QueryMeta {
  duration?: number;
  rows_read?: number;
  rows_written?: number;
  changes?: number;
  last_row_id?: number;
}

export interface D1QueryResult<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
  meta?: D1QueryMeta;
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  all<T = Record<string, unknown>>(): Promise<D1QueryResult<T>>;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  run(): Promise<D1QueryResult<Record<string, unknown>>>;
}

export interface D1DatabaseSessionLike {
  prepare(query: string): D1PreparedStatementLike;
  batch<T = Record<string, unknown>>(
    statements: D1PreparedStatementLike[]
  ): Promise<D1QueryResult<T>[]>;
  getBookmark?(): string | null;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch<T = Record<string, unknown>>(
    statements: D1PreparedStatementLike[]
  ): Promise<D1QueryResult<T>[]>;
  withSession?(
    constraintOrBookmark?: "first-primary" | "first-unconstrained" | string
  ): D1DatabaseSessionLike;
}

export interface BindingD1ExecutorOptions {
  /**
   * When true and the runtime D1 binding supports Sessions API (`withSession`),
   * routes read-only SELECT queries and read-only batches through a
   * `"first-unconstrained"` session so Cloudflare D1 Global Read Replication
   * serves reads from the nearest edge replica while writes remain on primary.
   */
  preferReadReplica?: boolean;
}

export interface D1Executor {
  readonly mode: "binding" | "http" | "sqlite" | "wrangler-cli" | "mock";
  query<T = Record<string, unknown>>(
    sql: string,
    params?: readonly D1ScalarParam[]
  ): Promise<D1QueryResult<T>>;
  first<T = Record<string, unknown>>(
    sql: string,
    params?: readonly D1ScalarParam[]
  ): Promise<T | null>;
  run(
    sql: string,
    params?: readonly D1ScalarParam[]
  ): Promise<D1QueryResult<Record<string, unknown>>>;
  batch<T = Record<string, unknown>>(
    statements: readonly D1StatementSpec[]
  ): Promise<D1QueryResult<T>[]>;
}

export function normalizeD1Params(
  params?: readonly D1ScalarParam[]
): D1NormalizedParam[] {
  if (!params || params.length === 0) return [];
  if (params.length > D1_MAX_BOUND_PARAMS) {
    throw new Error(
      `D1 statement exceeded maximum ${D1_MAX_BOUND_PARAMS} bound parameters (got ${params.length})`
    );
  }
  return params.map((value) => {
    if (value === undefined || value === null) return null;
    if (typeof value === "boolean") return value ? 1 : 0;
    if (value instanceof Date) return value.toISOString();
    if (typeof value === "number") {
      if (!Number.isFinite(value)) {
        throw new Error(`Non-finite number parameter rejected: ${String(value)}`);
      }
      return value;
    }
    return String(value);
  });
}

function escapeSqlLiteral(val: D1NormalizedParam): string {
  if (val === null) return "NULL";
  if (typeof val === "number") return String(val);
  if (val.includes("\0")) {
    throw new Error("NUL byte rejected in SQL string literal");
  }
  return `'${val.replace(/'/g, "''")}'`;
}

/**
 * Safely interpolates `?` and `?1..N` positional parameters outside SQL string literals
 * and quoted identifiers. Used strictly by offline Wrangler CLI execution when OAuth is active.
 */
export function formatSqlWithInlineParams(
  sql: string,
  params?: readonly D1ScalarParam[]
): string {
  const normalized = normalizeD1Params(params);
  if (normalized.length === 0) return sql;

  let out = "";
  let autoIndex = 0;
  let i = 0;

  while (i < sql.length) {
    const ch = sql[i]!;

    if (ch === "'" || ch === '"') {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < sql.length) {
        const cur = sql[i]!;
        out += cur;
        i += 1;
        if (cur === quote) {
          if (sql[i] === quote) {
            out += sql[i]!;
            i += 1;
          } else {
            break;
          }
        }
      }
      continue;
    }

    if (ch === "-" && sql[i + 1] === "-") {
      while (i < sql.length && sql[i] !== "\n") {
        out += sql[i]!;
        i += 1;
      }
      continue;
    }

    if (ch === "/" && sql[i + 1] === "*") {
      out += "/*";
      i += 2;
      while (i < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) {
        out += sql[i]!;
        i += 1;
      }
      if (i < sql.length) {
        out += "*/";
        i += 2;
      }
      continue;
    }

    if (ch === "?") {
      let digits = "";
      let j = i + 1;
      while (j < sql.length && sql[j]! >= "0" && sql[j]! <= "9") {
        digits += sql[j]!;
        j += 1;
      }
      const paramIndex = digits.length > 0 ? Number(digits) - 1 : autoIndex++;
      if (paramIndex < 0 || paramIndex >= normalized.length) {
        throw new Error(
          `Missing bound parameter at index ${paramIndex + 1} for SQL: ${sql.slice(0, 80)}`
        );
      }
      out += escapeSqlLiteral(normalized[paramIndex]!);
      i = j;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

export function isD1DatabaseBinding(value: unknown): value is D1DatabaseLike {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    typeof (value as D1DatabaseLike).prepare === "function" &&
    typeof (value as D1DatabaseLike).batch === "function"
  );
}

export function isReadOnlySql(sql: string): boolean {
  const stripped = sql
    .replace(/^\s*(?:--[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*/g, "")
    .trimStart();
  if (/^(?:SELECT|EXPLAIN)\b/i.test(stripped)) {
    return true;
  }
  if (
    /^WITH\b/i.test(stripped) &&
    !/\b(?:INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER|VACUUM|REINDEX|ATTACH|DETACH|PRAGMA)\b/i.test(
      stripped
    )
  ) {
    return true;
  }
  return false;
}

export function createBindingD1Executor(
  binding: D1DatabaseLike,
  options?: BindingD1ExecutorOptions
): D1Executor {
  let readSession: D1DatabaseSessionLike | null | undefined;
  const resolveTarget = (readOnly: boolean): D1DatabaseSessionLike => {
    if (
      !readOnly ||
      !options?.preferReadReplica ||
      typeof binding.withSession !== "function"
    ) {
      return binding;
    }
    if (readSession === undefined) {
      try {
        readSession = binding.withSession("first-unconstrained");
      } catch {
        readSession = null;
      }
    }
    return readSession ?? binding;
  };

  const buildStmt = (
    target: D1DatabaseSessionLike,
    sql: string,
    params?: readonly D1ScalarParam[]
  ): D1PreparedStatementLike => {
    const normalized = normalizeD1Params(params);
    const stmt = target.prepare(sql);
    return normalized.length > 0 ? stmt.bind(...normalized) : stmt;
  };

  return {
    mode: "binding",
    async query<T = Record<string, unknown>>(
      sql: string,
      params?: readonly D1ScalarParam[]
    ): Promise<D1QueryResult<T>> {
      const target = resolveTarget(isReadOnlySql(sql));
      const res = await buildStmt(target, sql, params).all<T>();
      return {
        results: Array.isArray(res?.results) ? res.results : [],
        success: res?.success !== false,
        meta: res?.meta,
      };
    },
    async first<T = Record<string, unknown>>(
      sql: string,
      params?: readonly D1ScalarParam[]
    ): Promise<T | null> {
      const target = resolveTarget(isReadOnlySql(sql));
      const row = await buildStmt(target, sql, params).first<T>();
      return row ?? null;
    },
    async run(
      sql: string,
      params?: readonly D1ScalarParam[]
    ): Promise<D1QueryResult<Record<string, unknown>>> {
      const res = await buildStmt(binding, sql, params).run();
      return {
        results: Array.isArray(res?.results) ? res.results : [],
        success: res?.success !== false,
        meta: res?.meta,
      };
    },
    async batch<T = Record<string, unknown>>(
      statements: readonly D1StatementSpec[]
    ): Promise<D1QueryResult<T>[]> {
      if (statements.length === 0) return [];
      const allReadOnly = statements.every((s) => isReadOnlySql(s.sql));
      const target = resolveTarget(allReadOnly);
      const out: D1QueryResult<T>[] = [];
      for (let i = 0; i < statements.length; i += D1_MAX_BATCH_STATEMENTS) {
        const chunk = statements.slice(i, i + D1_MAX_BATCH_STATEMENTS);
        const prepared = chunk.map((s) => buildStmt(target, s.sql, s.params));
        const resList = await target.batch<T>(prepared);
        for (const res of resList) {
          out.push({
            results: Array.isArray(res?.results) ? res.results : [],
            success: res?.success !== false,
            meta: res?.meta,
          });
        }
      }
      return out;
    },
  };
}

export interface HttpD1Config {
  accountId: string;
  databaseId: string;
  apiToken: string;
  fetchImpl?: typeof globalThis.fetch;
}

interface CloudflareD1ApiEnvelope<T> {
  success?: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  result?: Array<{
    results?: T[];
    success?: boolean;
    meta?: D1QueryMeta;
  }>;
}

export function createHttpD1Executor(config: HttpD1Config): D1Executor {
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
    config.accountId.trim()
  )}/d1/database/${encodeURIComponent(config.databaseId.trim())}/query`;
  const fetchFn = config.fetchImpl ?? globalThis.fetch;
  let batchPayloadUnsupported = false;

  class D1HttpStatusError extends Error {
    readonly status: number;
    constructor(message: string, status: number) {
      super(message);
      this.name = "D1HttpStatusError";
      this.status = status;
    }
  }

  const isBatchSchemaRejection = (err: unknown): boolean => {
    if (!(err instanceof D1HttpStatusError) || err.status !== 400) {
      return false;
    }
    return !/SQLITE_|no such table|no such column|syntax error|constraint failed|UNIQUE constraint|CHECK constraint/i.test(
      err.message
    );
  };

  const postQuery = async <T = Record<string, unknown>>(
    body: Record<string, unknown>
  ): Promise<D1QueryResult<T>[]> => {
    const res = await fetchFn(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiToken.trim()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });

    const payload = (await res.json().catch(() => null)) as
      | CloudflareD1ApiEnvelope<T>
      | null;

    if (!res.ok || !payload?.success || !Array.isArray(payload.result)) {
      const errMsg =
        payload?.errors?.map((e) => e.message).filter(Boolean).join("; ") ||
        `D1 HTTP API ${res.status}`;
      throw new D1HttpStatusError(errMsg, res.status);
    }

    return payload.result.map((entry) => ({
      results: Array.isArray(entry.results) ? entry.results : [],
      success: entry.success !== false,
      meta: entry.meta,
    }));
  };

  return {
    mode: "http",
    async query<T = Record<string, unknown>>(
      sql: string,
      params?: readonly D1ScalarParam[]
    ): Promise<D1QueryResult<T>> {
      const normalized = normalizeD1Params(params);
      const list = await postQuery<T>({ sql, params: normalized });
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
      const MAX_HTTP_COMBINED_SQL_BYTES = 75_000;
      const sqlTextEncoder = new TextEncoder();
      const runCombinedSql = async (
        chunk: readonly D1StatementSpec[]
      ): Promise<D1QueryResult<T>[]> => {
        const formatted = chunk.map((s) =>
          formatSqlWithInlineParams(s.sql, s.params).replace(/;\s*$/, "")
        );
        const results: D1QueryResult<T>[] = [];
        let activeLines: string[] = [];
        let activeBytes = 0;

        for (const stmtSql of formatted) {
          const stmtBytes = sqlTextEncoder.encode(stmtSql).byteLength + 2;
          if (
            activeLines.length > 0 &&
            activeBytes + stmtBytes > MAX_HTTP_COMBINED_SQL_BYTES
          ) {
            results.push(
              ...(await postQuery<T>({ sql: activeLines.join(";\n") }))
            );
            activeLines = [];
            activeBytes = 0;
          }
          activeLines.push(stmtSql);
          activeBytes += stmtBytes;
        }
        if (activeLines.length > 0) {
          results.push(
            ...(await postQuery<T>({ sql: activeLines.join(";\n") }))
          );
        }
        return results;
      };

      for (let i = 0; i < statements.length; i += D1_MAX_BATCH_STATEMENTS) {
        const chunk = statements.slice(i, i + D1_MAX_BATCH_STATEMENTS);
        if (chunk.length === 1) {
          out.push(await this.query<T>(chunk[0]!.sql, chunk[0]!.params));
          continue;
        }
        if (batchPayloadUnsupported) {
          out.push(...(await runCombinedSql(chunk)));
          continue;
        }
        try {
          const batchBody = {
            batch: chunk.map((s) => ({
              sql: s.sql,
              params: normalizeD1Params(s.params),
            })),
          };
          const batchRes = await postQuery<T>(batchBody);
          out.push(...batchRes);
        } catch (err) {
          // Only fall back & memoize when the D1 REST endpoint rejects the `{ batch }` JSON schema (HTTP 400).
          // Never re-execute write batches on network timeouts, HTTP 429/5xx, or SQLite constraint/table errors.
          if (!isBatchSchemaRejection(err)) {
            throw err;
          }
          batchPayloadUnsupported = true;
          out.push(...(await runCombinedSql(chunk)));
        }
      }
      return out;
    },
  };
}

let testD1Override: D1Executor | null = null;

export function setD1ForTests(executor: D1Executor | null): void {
  testD1Override = executor;
}

export function getD1ForTests(): D1Executor | null {
  return testD1Override;
}

export function isTestD1OverrideActive(): boolean {
  return testD1Override !== null;
}

export function isWorkersRuntime(): boolean {
  const g = globalThis as unknown as {
    navigator?: { userAgent?: string };
    WebSocketPair?: unknown;
  };
  return (
    g.navigator?.userAgent === "Cloudflare-Workers" ||
    typeof g.WebSocketPair === "function"
  );
}

function readProcessEnv(key: string): string | undefined {
  const proc = (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } })
    .process;
  return proc?.env?.[key]?.trim() || undefined;
}

export function resolveEnvString(
  env: Record<string, unknown> | null | undefined,
  key: string
): string | undefined {
  const direct = env?.[key];
  if (typeof direct === "string" && direct.trim()) {
    return direct.trim();
  }
  return readProcessEnv(key);
}

export function hasD1Configured(
  env?: Record<string, unknown> | null
): boolean {
  if (testD1Override) return true;
  if (env && isD1DatabaseBinding(env.DB)) return true;
  const accountId = resolveEnvString(env, "CLOUDFLARE_ACCOUNT_ID");
  const apiToken = resolveEnvString(env, "CLOUDFLARE_API_TOKEN");
  return Boolean(accountId && apiToken);
}

export function resolveD1Executor(
  env?: Record<string, unknown> | null,
  options?: BindingD1ExecutorOptions
): D1Executor | null {
  if (testD1Override) {
    return testD1Override;
  }
  if (env && isD1DatabaseBinding(env.DB)) {
    return createBindingD1Executor(env.DB, options);
  }
  const accountId = resolveEnvString(env, "CLOUDFLARE_ACCOUNT_ID");
  const apiToken = resolveEnvString(env, "CLOUDFLARE_API_TOKEN");
  if (accountId && apiToken) {
    const databaseId =
      resolveEnvString(env, "CF_D1_DATABASE_ID") || DEFAULT_D1_DATABASE_ID;
    return createHttpD1Executor({ accountId, databaseId, apiToken });
  }
  return null;
}
