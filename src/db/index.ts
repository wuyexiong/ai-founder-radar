import { AsyncLocalStorage } from "node:async_hooks";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres, { type Sql } from "postgres";
import * as schema from "./schema";

export type DbInstance = ReturnType<typeof drizzle<typeof schema>>;

export interface StaticAssetsFetcher {
  fetch(request: Request): Promise<Response> | Response;
}

interface RequestRuntimeStore {
  db: DbInstance | null;
  sqlClients: Sql[];
  inFlightMap: Map<string, Promise<unknown>>;
  valueCache: Map<string, unknown>;
  assets?: StaticAssetsFetcher;
  hyperdriveConnectionString?: string;
  workerOrigin?: string;
  nativeFetch?: typeof globalThis.fetch;
  degradedFallback?: boolean;
}

const requestScopeStorage = new AsyncLocalStorage<RequestRuntimeStore>();

const globalForCliDb = globalThis as unknown as {
  __afrCliCachedDb?: DbInstance | null;
  __afrCliCachedDbUrl?: string | null;
};

let testDbOverride: DbInstance | null = null;

const materializedResponses = new WeakSet<Response>();

const NON_STREAMING_CONTENT_TYPE_PREFIXES = [
  "application/json",
  "application/xml",
  "application/rss+xml",
  "text/xml",
  "text/markdown",
  "text/plain",
];

/**
 * 标记已完整物化的非流式响应（如 Worker 原生直出的 Markdown / XML / JSON / 308 / 404），
 * 使 `runWithRequestScope` 直接触发连接清理而无需二次包装 `ReadableStream`。
 */
export function markMaterializedResponse<T extends Response>(response: T): T {
  materializedResponses.add(response);
  return response;
}

export function isMaterializedResponse(response: Response): boolean {
  return materializedResponses.has(response);
}

function isNonStreamingMaterializedResponse(response: Response): boolean {
  if (materializedResponses.has(response)) return true;
  const contentType = response.headers.get("content-type")?.trim().toLowerCase();
  if (!contentType) return false;
  return NON_STREAMING_CONTENT_TYPE_PREFIXES.some((prefix) =>
    contentType.startsWith(prefix)
  );
}

export function setDbForTests(mockDb: unknown | null): void {
  testDbOverride = (mockDb as DbInstance | null) ?? null;
}

export function registerRequestSqlClientForTests(client: {
  end: (opts?: { timeout?: number }) => Promise<unknown>;
}): void {
  requestScopeStorage.getStore()?.sqlClients.push(client as unknown as Sql);
}

export function isTestDbOverrideActive(): boolean {
  return testDbOverride !== null;
}

/**
 * 检测当前是否运行在 Cloudflare Workers (`workerd`) 运行时：
 * - `workerd` 严禁跨请求复用底层 TCP Socket（否则第 2 个请求会触发 `Cannot perform I/O on behalf of a different request`）。
 */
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

export function getRequestInFlightMap(): Map<string, Promise<unknown>> | null {
  return requestScopeStorage.getStore()?.inFlightMap ?? null;
}

export function getRequestValueCache(): Map<string, unknown> | null {
  return requestScopeStorage.getStore()?.valueCache ?? null;
}

const VINEXT_ORIG_FETCH_KEY = Symbol.for("vinext.fetchCache.originalFetch");

/**
 * Returns the unpatched native `fetch` in `workerd` (bound to `globalThis`)
 * so outbound Worker API calls bypass `vinext`'s fetch-cache wrapper while
 * keeping `globalThis.fetch` mockable in offline Node unit tests.
 */
export function getNativeFetch(): typeof globalThis.fetch {
  const scoped = requestScopeStorage.getStore()?.nativeFetch;
  if (scoped) return scoped;
  if (isWorkersRuntime()) {
    const orig = (
      globalThis as unknown as Record<symbol, typeof globalThis.fetch | undefined>
    )[VINEXT_ORIG_FETCH_KEY];
    if (typeof orig === "function") {
      return (input, init) => orig.call(globalThis, input, init);
    }
  }
  return globalThis.fetch;
}

export function getRequestAssetsFetcher(): StaticAssetsFetcher | undefined {
  return requestScopeStorage.getStore()?.assets;
}

export function getRequestWorkerOrigin(): string | undefined {
  return requestScopeStorage.getStore()?.workerOrigin;
}

export function markRequestDegradedFallback(): void {
  const store = requestScopeStorage.getStore();
  if (store) {
    store.degradedFallback = true;
  }
}

export function didRequestUseDegradedFallback(): boolean {
  return Boolean(requestScopeStorage.getStore()?.degradedFallback);
}

/**
 * 为单次 Worker 请求（fetch / scheduled）建立独立 I/O 作用域：
 * - 同一请求内的并发查询（如 `Promise.all`）共享至多 1 条按需创建的 `max: 1` 短连接；
 * - 请求结束时自动通过 `sql.end({ timeout: 1 })` 释放连接（可通过 `onCleanup` 挂载至 `ctx.waitUntil` 不阻塞首字节响应）。
 */
export async function runWithRequestScope<T>(
  options: {
    assets?: StaticAssetsFetcher;
    hyperdriveConnectionString?: string;
    workerOrigin?: string;
    nativeFetch?: typeof globalThis.fetch;
    onCleanup?: (cleanupPromise: Promise<void>) => void;
  },
  fn: () => Promise<T>
): Promise<T> {
  const store: RequestRuntimeStore = {
    db: null,
    sqlClients: [],
    inFlightMap: new Map(),
    valueCache: new Map(),
    assets: options.assets,
    hyperdriveConnectionString: options.hyperdriveConnectionString?.trim() || undefined,
    workerOrigin: options.workerOrigin?.trim() || undefined,
    nativeFetch: options.nativeFetch,
  };

  let cleanedUp = false;
  const triggerCleanup = (): Promise<void> => {
    if (cleanedUp) return Promise.resolve();
    cleanedUp = true;
    if (store.sqlClients.length === 0) return Promise.resolve();
    const cleanup = Promise.allSettled(
      store.sqlClients.map((client) => client.end({ timeout: 1 }))
    ).then(() => undefined);
    if (options.onCleanup) {
      options.onCleanup(cleanup);
      return Promise.resolve();
    }
    return cleanup;
  };

  let deferredToStream = false;
  try {
    const result = await requestScopeStorage.run(store, fn);
    if (
      result instanceof Response &&
      result.body !== null &&
      !isNonStreamingMaterializedResponse(result)
    ) {
      deferredToStream = true;
      const reader = result.body.getReader();
      const wrappedBody = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const { done, value } = await requestScopeStorage.run(store, () =>
              reader.read()
            );
            if (done) {
              controller.close();
              await triggerCleanup();
            } else {
              controller.enqueue(value);
            }
          } catch (err) {
            controller.error(err);
            await triggerCleanup();
          }
        },
        async cancel(reason) {
          try {
            await requestScopeStorage.run(store, () => reader.cancel(reason));
          } finally {
            await triggerCleanup();
          }
        },
      });
      return new Response(wrappedBody, {
        status: result.status,
        statusText: result.statusText,
        headers: result.headers,
      }) as unknown as T;
    }
    return result;
  } finally {
    if (!deferredToStream) {
      await triggerCleanup();
    }
  }
}

export function normalizeDatabaseUrl(rawUrl: string): string {
  const unbracketed = rawUrl
    .trim()
    .replace(/^(postgresql:\/\/[^:]+:)\[([^\]]+)\](@.+)$/, "$1$2$3");
  try {
    const parsed = new URL(unbracketed);
    // 兼容 Neon (channel_binding=require) 与 Supabase Transaction Pooler (pgbouncer=true, 6543 端口)
    parsed.searchParams.delete("channel_binding");
    parsed.searchParams.delete("pgbouncer");
    return parsed.toString();
  } catch {
    return unbracketed;
  }
}

export function shouldRequireTls(cleanUrl: string): boolean {
  try {
    const parsed = new URL(cleanUrl);
    if (parsed.searchParams.has("sslmode")) {
      return false;
    }
    const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    return host !== "localhost" && host !== "127.0.0.1" && host !== "::1";
  } catch {
    return false;
  }
}

function getUsableHyperdriveUrl(
  reqStore?: RequestRuntimeStore
): string | null {
  const hdUrl = reqStore?.hyperdriveConnectionString?.trim();
  if (!hdUrl || !hdUrl.startsWith("postgres")) return null;
  if (hdUrl.includes("/local_placeholder")) return null;
  return hdUrl;
}

export function hasDatabaseConfigured(): boolean {
  if (testDbOverride) return true;
  if (getUsableHyperdriveUrl(requestScopeStorage.getStore())) return true;
  const url = process.env.DATABASE_URL?.trim();
  return Boolean(url && url.startsWith("postgres"));
}

function createHyperdriveClient(hyperdriveUrl: string): Sql {
  // Cloudflare Hyperdrive 官方要求保持默认 prepare: true，且内部本地代理通道无需额外开启客户端 SSL
  return postgres(hyperdriveUrl, {
    max: 5,
    fetch_types: false,
    connect_timeout: 8,
    idle_timeout: 5,
  });
}

function createWorkerShortLivedClient(cleanUrl: string): Sql {
  return postgres(cleanUrl, {
    max: 1,
    prepare: false, // 严格兼容 Supabase Transaction Pooler (6543)
    fetch_types: false, // 跳过 pg_catalog.pg_type 额外跨洋 RTT
    connect_timeout: 8,
    idle_timeout: 5,
    ...(shouldRequireTls(cleanUrl) ? { ssl: "require" as const } : {}),
  });
}

export function getDb(): DbInstance | null {
  if (testDbOverride) {
    return testDbOverride;
  }
  if (!hasDatabaseConfigured()) {
    return null;
  }

  const reqStore = requestScopeStorage.getStore();
  const hyperdriveUrl = getUsableHyperdriveUrl(reqStore);

  // 1. Worker 请求级作用域：优先使用 Cloudflare Hyperdrive 边缘连接池，请求流结束时自动释放
  if (reqStore) {
    if (!reqStore.db) {
      const client = hyperdriveUrl
        ? createHyperdriveClient(hyperdriveUrl)
        : createWorkerShortLivedClient(
            normalizeDatabaseUrl(process.env.DATABASE_URL!)
          );
      reqStore.sqlClients.push(client);
      reqStore.db = drizzle(client, { schema });
    }
    return reqStore.db;
  }

  const cleanUrl = normalizeDatabaseUrl(process.env.DATABASE_URL!);

  // 2. 防御性兜底：若在 workerd 运行时但未经过外层包装，同样强制创建无 keep_alive 短连接，绝不写入 globalThis
  if (isWorkersRuntime()) {
    const client = postgres(cleanUrl, {
      max: 1,
      prepare: false,
      fetch_types: false,
      connect_timeout: 8,
      idle_timeout: 1,
      ...(shouldRequireTls(cleanUrl) ? { ssl: "require" as const } : {}),
    });
    return drizzle(client, { schema });
  }

  // 3. 离线 Node.js CLI 脚本模式（radar:sync / radar:backfill）：保留受控连接池支撑批量入库与翻译回填
  if (
    !globalForCliDb.__afrCliCachedDb ||
    globalForCliDb.__afrCliCachedDbUrl !== cleanUrl
  ) {
    const client = postgres(cleanUrl, {
      prepare: false,
      fetch_types: false,
      max: 5,
      connect_timeout: 10,
      idle_timeout: 60,
      keep_alive: 30,
      ...(shouldRequireTls(cleanUrl) ? { ssl: "require" as const } : {}),
    });
    globalForCliDb.__afrCliCachedDb = drizzle(client, { schema });
    globalForCliDb.__afrCliCachedDbUrl = cleanUrl;
  }
  return globalForCliDb.__afrCliCachedDb;
}
