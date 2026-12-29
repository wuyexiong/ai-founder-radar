import {
  type D1Executor,
  hasD1Configured,
  isTestD1OverrideActive,
  isWorkersRuntime,
  resolveD1Executor,
} from "@/db/d1";
import {
  CORPUS_RUNTIME_SNAPSHOT_KEY,
  type CorpusRuntimeSnapshot,
  parseCorpusRuntimeSnapshot,
} from "@/lib/corpus-meta";
import {
  CORPUS_MEMORY_TTL_MS,
  CORPUS_META_MEMORY_KEY,
  CORPUS_META_MEMORY_TTL_MS,
  MAX_REPO_MEMORY_CACHE_ENTRIES,
  MAX_SLUG_MEMORY_CACHE_ENTRIES,
  type RepoQueryContext,
  type SignalDetailResolution,
} from "./types";

interface MemoryCacheEntry {
  expiresAt: number;
  value: unknown;
}

interface PreloadedDetailEntry {
  expiresAt: number;
  value: SignalDetailResolution;
}

const PRELOADED_DETAIL_HANDOFF_TTL_MS = 1_500;
const MAX_PRELOADED_DETAIL_ENTRIES = 16;

const repoMemoryCache = new Map<string, MemoryCacheEntry>();
const slugMemoryCache = new Map<string, string>();
const nodeInFlightCache = new Map<string, Promise<unknown>>();
const preloadedDetailHandoffCache = new Map<string, PreloadedDetailEntry>();
let dossierTableMissingUntil = 0;

export function clearSignalsRepoMemoryCache(): void {
  repoMemoryCache.clear();
  slugMemoryCache.clear();
  nodeInFlightCache.clear();
  preloadedDetailHandoffCache.clear();
  dossierTableMissingUntil = 0;
}

export function canUseRepoMemoryCache(ctx?: RepoQueryContext): boolean {
  return !isTestD1OverrideActive() && ctx?.d1 === undefined;
}

export function shouldQueryDossierTable(ctx?: RepoQueryContext): boolean {
  return !canUseRepoMemoryCache(ctx) || Date.now() >= dossierTableMissingUntil;
}

export function markDossierTableMissing(ctx?: RepoQueryContext): void {
  if (canUseRepoMemoryCache(ctx)) {
    dossierTableMissingUntil = Date.now() + 60_000;
  }
}

export function getEffectiveD1(ctx?: RepoQueryContext): D1Executor | null {
  if (ctx?.d1 !== undefined) return ctx.d1;
  return resolveD1Executor(ctx?.env, { preferReadReplica: true });
}

export function isD1Ready(ctx?: RepoQueryContext): boolean {
  if (ctx?.d1) return true;
  if (ctx?.d1 === null) return false;
  return hasD1Configured(ctx?.env);
}

export function peekCachedCanonicalSignalSlug(
  targetId: string,
  ctx?: RepoQueryContext
): string | null {
  if (!canUseRepoMemoryCache(ctx) || !isD1Ready(ctx)) return null;
  return slugMemoryCache.get(targetId) ?? null;
}

export function rememberCanonicalSignalSlug(
  targetId: string,
  canonicalSlug: string,
  ctx?: RepoQueryContext
): void {
  if (
    !targetId ||
    !canonicalSlug ||
    !canUseRepoMemoryCache(ctx) ||
    !isD1Ready(ctx)
  ) {
    return;
  }
  if (slugMemoryCache.has(targetId)) {
    slugMemoryCache.delete(targetId);
  } else if (slugMemoryCache.size >= MAX_SLUG_MEMORY_CACHE_ENTRIES) {
    const oldest = slugMemoryCache.keys().next().value;
    if (oldest !== undefined) slugMemoryCache.delete(oldest);
  }
  slugMemoryCache.set(targetId, canonicalSlug);
}

export function stashPreloadedSignalDetail(
  locale: string,
  decodedSlug: string,
  resolution: SignalDetailResolution,
  ctx?: RepoQueryContext
): void {
  if (!locale || !decodedSlug || !canUseRepoMemoryCache(ctx)) return;
  const key = `${locale}:${decodedSlug}:${isD1Ready(ctx) ? "d1" : "local"}`;
  if (
    !preloadedDetailHandoffCache.has(key) &&
    preloadedDetailHandoffCache.size >= MAX_PRELOADED_DETAIL_ENTRIES
  ) {
    const oldest = preloadedDetailHandoffCache.keys().next().value;
    if (oldest !== undefined) preloadedDetailHandoffCache.delete(oldest);
  }
  preloadedDetailHandoffCache.set(key, {
    expiresAt: Date.now() + PRELOADED_DETAIL_HANDOFF_TTL_MS,
    value: resolution,
  });
}

export function consumePreloadedSignalDetail(
  locale: string,
  decodedSlug: string,
  ctx?: RepoQueryContext
): SignalDetailResolution | null {
  if (!locale || !decodedSlug || !canUseRepoMemoryCache(ctx)) return null;
  const key = `${locale}:${decodedSlug}:${isD1Ready(ctx) ? "d1" : "local"}`;
  const hit = preloadedDetailHandoffCache.get(key);
  if (!hit) return null;
  preloadedDetailHandoffCache.delete(key);
  return hit.expiresAt > Date.now() ? hit.value : null;
}

export function readCachedCorpusSnapshotSync(
  ctx?: RepoQueryContext
): CorpusRuntimeSnapshot | null {
  if (!canUseRepoMemoryCache(ctx) || !isD1Ready(ctx)) return null;
  const hit = repoMemoryCache.get(CORPUS_META_MEMORY_KEY);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.value as CorpusRuntimeSnapshot;
  }
  return null;
}

export function writeCachedCorpusSnapshotSync(
  snapshot: CorpusRuntimeSnapshot,
  ctx?: RepoQueryContext
): void {
  if (!canUseRepoMemoryCache(ctx) || !isD1Ready(ctx)) return;
  if (
    !repoMemoryCache.has(CORPUS_META_MEMORY_KEY) &&
    repoMemoryCache.size >= MAX_REPO_MEMORY_CACHE_ENTRIES
  ) {
    const oldestKey = repoMemoryCache.keys().next().value;
    if (oldestKey !== undefined) {
      repoMemoryCache.delete(oldestKey);
    }
  }
  repoMemoryCache.set(CORPUS_META_MEMORY_KEY, {
    expiresAt: Date.now() + CORPUS_META_MEMORY_TTL_MS,
    value: snapshot,
  });
}

export async function getCorpusRuntimeSnapshot(
  ctx?: RepoQueryContext
): Promise<CorpusRuntimeSnapshot | null> {
  if (ctx?.corpusSnapshot !== undefined) {
    return ctx.corpusSnapshot;
  }
  const cached = readCachedCorpusSnapshotSync(ctx);
  if (cached) return cached;

  const d1 = getEffectiveD1(ctx);
  if (!d1 || !isD1Ready(ctx)) return null;

  try {
    const row = await d1.first<{ payload_json?: string }>(
      `SELECT payload_json
       FROM corpus_meta
       WHERE meta_key = ?1
       LIMIT 1`,
      [CORPUS_RUNTIME_SNAPSHOT_KEY]
    );
    const parsed = parseCorpusRuntimeSnapshot(row?.payload_json);
    if (parsed) {
      writeCachedCorpusSnapshotSync(parsed, ctx);
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function runWithMemoryCache<T>(
  cacheKey: string,
  loader: () => Promise<T>,
  ctx?: RepoQueryContext,
  ttlMs = CORPUS_MEMORY_TTL_MS,
  shouldCache?: (value: T) => boolean
): Promise<T> {
  if (isTestD1OverrideActive() || ctx?.d1 !== undefined) {
    return loader();
  }

  const scopedKey = `${cacheKey}:${isD1Ready(ctx) ? "d1" : "local"}`;
  const now = Date.now();
  const hit = repoMemoryCache.get(scopedKey);
  if (hit && hit.expiresAt > now) {
    return hit.value as T;
  }

  const activeInFlight = isWorkersRuntime() ? null : nodeInFlightCache;
  const pending = activeInFlight?.get(scopedKey);
  if (pending) {
    return pending as Promise<T>;
  }

  const execute = (async (): Promise<T> => {
    const result = await loader();
    if (!shouldCache || shouldCache(result)) {
      if (
        !repoMemoryCache.has(scopedKey) &&
        repoMemoryCache.size >= MAX_REPO_MEMORY_CACHE_ENTRIES
      ) {
        const oldestKey = repoMemoryCache.keys().next().value;
        if (oldestKey !== undefined) {
          repoMemoryCache.delete(oldestKey);
        }
      }
      repoMemoryCache.set(scopedKey, {
        expiresAt: Date.now() + ttlMs,
        value: result,
      });
    }
    return result;
  })();

  activeInFlight?.set(scopedKey, execute);
  try {
    return await execute;
  } finally {
    activeInFlight?.delete(scopedKey);
  }
}
