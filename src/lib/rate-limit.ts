export interface BoundedIpRateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  maxEntries?: number;
  sweepIntervalMs?: number;
}

export interface BoundedIpRateLimiter {
  check(bucketKey: string, now?: number): boolean;
  reset(): void;
  size(): number;
}

/**
 * Memory-safe, O(1)-amortized in-memory IP rate limiter for Cloudflare Workers (`10ms CPU` / `128 MB RAM`):
 * - Throttles expired-entry sweeps so distributed bursts (> maxEntries unique IPs) never degrade into per-request O(N) scans;
 * - Enforces a strict `maxEntries` ceiling via O(1) oldest-entry FIFO eviction (`Map` insertion order).
 */
export function createBoundedIpRateLimiter(
  options: BoundedIpRateLimiterOptions
): BoundedIpRateLimiter {
  const windowMs = Math.max(1, Math.floor(options.windowMs));
  const maxRequests = Math.max(1, Math.floor(options.maxRequests));
  const maxEntries = Math.max(1, Math.floor(options.maxEntries ?? 2000));
  const sweepIntervalMs = Math.max(
    1_000,
    Math.floor(options.sweepIntervalMs ?? 10_000)
  );

  const buckets = new Map<string, { count: number; resetAt: number }>();
  let lastSweepAt = 0;

  return {
    check(bucketKey: string, now = Date.now()): boolean {
      const existing = buckets.get(bucketKey);
      if (existing && existing.resetAt > now) {
        if (existing.count >= maxRequests) {
          return false;
        }
        existing.count += 1;
        return true;
      }

      if (existing) {
        buckets.delete(bucketKey);
      }

      if (buckets.size >= maxEntries) {
        if (now - lastSweepAt >= sweepIntervalMs) {
          lastSweepAt = now;
          for (const [k, v] of buckets) {
            if (v.resetAt <= now) {
              buckets.delete(k);
            }
          }
        }
        while (buckets.size >= maxEntries) {
          const oldestKey = buckets.keys().next().value;
          if (oldestKey === undefined) break;
          buckets.delete(oldestKey);
        }
      }

      buckets.set(bucketKey, {
        count: 1,
        resetAt: now + windowMs,
      });
      return true;
    },
    reset(): void {
      buckets.clear();
      lastSweepAt = 0;
    },
    size(): number {
      return buckets.size;
    },
  };
}

export type BoundedJsonResult =
  | { ok: true; data: unknown; empty: boolean }
  | { ok: false; reason: "TOO_LARGE" | "INVALID_JSON" };

/**
 * Safely parses a JSON request body with a strict byte ceiling (`Content-Length` fast-reject + streaming byte cap),
 * preventing multi-MB POST payloads from exhausting Worker `10ms CPU` or `128 MB` memory budgets.
 */
export async function readBoundedJsonBody(
  request: Request,
  maxBytes = 16_384,
  options?: { allowEmpty?: boolean }
): Promise<BoundedJsonResult> {
  const allowEmpty = Boolean(options?.allowEmpty);
  const rawContentLength = request.headers.get("content-length");
  if (rawContentLength !== null) {
    const declared = Number.parseInt(rawContentLength.trim(), 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await request.body?.cancel().catch(() => {});
      return { ok: false, reason: "TOO_LARGE" };
    }
  }

  let text = "";
  if (request.body) {
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let totalBytes = 0;
    const chunks: string[] = [];

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            return { ok: false, reason: "TOO_LARGE" };
          }
          chunks.push(decoder.decode(value, { stream: true }));
        }
      }
      chunks.push(decoder.decode());
      text = chunks.join("");
    } catch {
      await reader.cancel().catch(() => {});
      return { ok: false, reason: "INVALID_JSON" };
    } finally {
      reader.releaseLock();
    }
  } else {
    try {
      const buf = await request.arrayBuffer();
      if (buf.byteLength > maxBytes) {
        return { ok: false, reason: "TOO_LARGE" };
      }
      text = new TextDecoder().decode(buf);
    } catch {
      return { ok: false, reason: "INVALID_JSON" };
    }
  }

  if (text.trim().length === 0) {
    return allowEmpty
      ? { ok: true, data: {}, empty: true }
      : { ok: false, reason: "INVALID_JSON" };
  }

  try {
    return { ok: true, data: JSON.parse(text), empty: false };
  } catch {
    return { ok: false, reason: "INVALID_JSON" };
  }
}

export type BoundedTextPrefixResult =
  | { ok: true; text: string }
  | { ok: false; reason: "TOO_LARGE" };

/**
 * Reads at most `maxBytes` of a form/text request body without `.clone().text()` buffering,
 * immediately cancelling the remaining stream so large POST bodies cannot exhaust Worker `128 MB` RAM.
 */
export async function readBoundedTextPrefix(
  request: Request,
  maxBytes = 512,
  maxContentLength = 4_096
): Promise<BoundedTextPrefixResult> {
  const rawContentLength = request.headers.get("content-length");
  if (rawContentLength !== null) {
    const declared = Number.parseInt(rawContentLength.trim(), 10);
    if (Number.isFinite(declared) && declared > maxContentLength) {
      await request.body?.cancel().catch(() => {});
      return { ok: false, reason: "TOO_LARGE" };
    }
  }

  if (!request.body) {
    return { ok: true, text: "" };
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let totalObserved = 0;
  let totalDecoded = 0;
  let text = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      totalObserved += value.byteLength;
      if (totalObserved > maxContentLength) {
        return { ok: false, reason: "TOO_LARGE" };
      }
      if (totalDecoded < maxBytes) {
        const remaining = maxBytes - totalDecoded;
        const slice =
          value.byteLength > remaining ? value.subarray(0, remaining) : value;
        totalDecoded += slice.byteLength;
        text += decoder.decode(slice, { stream: totalDecoded < maxBytes });
      }
    }
    text += decoder.decode();
    return { ok: true, text };
  } catch {
    return { ok: true, text };
  } finally {
    await reader.cancel().catch(() => {});
    try {
      reader.releaseLock();
    } catch {
      // ignore if already released
    }
  }
}

export function cancelResponseBodyQuietly(
  response: Response | null | undefined,
  waitUntil?: (promise: Promise<unknown>) => void
): Promise<void> {
  const body = response?.body;
  if (!body) return Promise.resolve();
  const task = body.cancel().catch(() => {});
  if (waitUntil) {
    waitUntil(task);
  }
  return task;
}
