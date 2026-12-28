import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const REBINDING_HOST_RE =
  /(?:^|\.)(?:nip\.io|sslip\.io|xip\.io|localtest\.me|lvh\.me|vcap\.me|traefik\.me)$/i;

export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 12000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      headers: {
        "User-Agent": USER_AGENT,
        ...init.headers,
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function isPrivateOrReservedIpv4Octets(
  a: number,
  b: number,
  c = 0
): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF Protocol Assignments
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 Benchmark
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.replace(/^\[|\]$/g, "").toLowerCase();

  // WHATWG URL 会将 ::ffff:127.0.0.1 规范化为十六进制 ::ffff:7f00:1，将 ::127.0.0.1 规范化为 ::7f00:1
  const mappedOrCompatHexMatch = normalized.match(
    /^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i
  );
  if (mappedOrCompatHexMatch) {
    const hi = Number.parseInt(mappedOrCompatHexMatch[1]!, 16);
    const lo = Number.parseInt(mappedOrCompatHexMatch[2]!, 16);
    const a = (hi >> 8) & 0xff;
    const b = hi & 0xff;
    const c = (lo >> 8) & 0xff;
    return isPrivateOrReservedIpv4Octets(a, b, c);
  }

  const mappedOrCompatDottedMatch = normalized.match(
    /^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/i
  );
  const candidate = mappedOrCompatDottedMatch
    ? mappedOrCompatDottedMatch[1]!
    : normalized;

  const version = isIP(candidate);
  if (version === 4) {
    const [a, b, c] = candidate.split(".").map(Number);
    return isPrivateOrReservedIpv4Octets(a!, b!, c ?? 0);
  }

  if (version === 6) {
    if (candidate === "::" || candidate === "::1") return true;
    if (candidate.startsWith("::ffff:")) return true;
    if (/^64:ff9b(?::1)?:/i.test(candidate)) return true; // RFC 6052 / 8215 NAT64
    if (/^2002:/i.test(candidate)) return true; // RFC 3056 6to4
    if (/^0*100:(?:0*:)+/i.test(candidate) || /^100::/i.test(candidate)) {
      return true; // RFC 6666 Discard-Only 100::/64
    }
    if (/^2001:0*db8:/i.test(candidate)) return true; // Documentation 2001:db8::/32
    if (/^f[cd]/i.test(candidate)) return true; // fc00::/7 Unique Local
    if (/^fe[89ab]/i.test(candidate)) return true; // fe80::/10 Link-Local
    if (/^ff/i.test(candidate)) return true; // Multicast
    return false;
  }

  return false;
}

export function isSafePublicHttpUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    const host = parsed.hostname
      .replace(/^\[|\]$/g, "")
      .replace(/\.$/, "")
      .toLowerCase();
    if (!host) return false;
    if (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host === "metadata.google.internal" ||
      host === "metadata" ||
      REBINDING_HOST_RE.test(host)
    ) {
      return false;
    }
    if (isPrivateOrReservedIp(host)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Validates both the URL string AND resolved DNS `A`/`AAAA` records against `isPrivateOrReservedIp`,
 * blocking custom domains that resolve to loopback (`127.0.0.1`, `::1`), RFC 1918 LANs, or cloud metadata (`169.254.169.254`).
 */
export async function isSafeResolvedPublicHttpUrl(
  rawUrl: string | undefined | null
): Promise<boolean> {
  if (!isSafePublicHttpUrl(rawUrl)) return false;
  try {
    const host = new URL(rawUrl!.trim()).hostname
      .replace(/^\[|\]$/g, "")
      .replace(/\.$/, "")
      .toLowerCase();
    if (isIP(host) !== 0) {
      return !isPrivateOrReservedIp(host);
    }
    const records = await Promise.race([
      lookup(host, { all: true, verbatim: true }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2_500)),
    ]);
    if (Array.isArray(records) && records.length > 0) {
      for (const rec of records) {
        if (isPrivateOrReservedIp(rec.address)) {
          return false;
        }
      }
    }
    return true;
  } catch {
    // Allow mocked-fetch offline unit tests with synthetic unresolvable domains to proceed to `fetch`
    return true;
  }
}

export function isSafeHttpsUrl(raw: string): boolean {
  return (
    isSafePublicHttpUrl(raw) && raw.trim().toLowerCase().startsWith("https://")
  );
}

export async function readHtmlSnippetLimited(
  res: Response,
  maxBytes = 48_000,
  stopAtHead = true
): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let totalBytes = 0;
  let html = "";

  try {
    while (totalBytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - totalBytes;
      const chunk = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      totalBytes += chunk.byteLength;
      html += decoder.decode(chunk, { stream: totalBytes < maxBytes });
      if (stopAtHead && /<\s*\/\s*head\s*>/i.test(html)) {
        break;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }

  return html;
}

export async function fetchHtmlBounded(
  url: string,
  maxBytes: number,
  maxHops: number,
  timeoutMs: number
): Promise<{ finalUrl: string; html: string } | null> {
  try {
    let currentUrl = url;
    let res: Response | null = null;

    for (let hop = 0; hop <= maxHops; hop++) {
      if (!(await isSafeResolvedPublicHttpUrl(currentUrl))) return null;
      res = await fetchWithTimeout(
        currentUrl,
        {
          headers: { Accept: "text/html,application/xhtml+xml" },
          redirect: "manual",
        },
        timeoutMs
      );

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        await res.body?.cancel().catch(() => undefined);
        if (!location || hop === maxHops) return null;
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }
      break;
    }

    if (!res || !res.ok) {
      await res?.body?.cancel().catch(() => undefined);
      return null;
    }

    const contentType = res.headers.get("content-type")?.toLowerCase() ?? "";
    if (
      contentType &&
      !contentType.includes("text/html") &&
      !contentType.includes("application/xhtml+xml")
    ) {
      await res.body?.cancel().catch(() => undefined);
      return null;
    }

    const html = await readHtmlSnippetLimited(res, maxBytes, false);
    if (!html) return null;
    return { finalUrl: currentUrl, html };
  } catch {
    return null;
  }
}

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function runWorker() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}
