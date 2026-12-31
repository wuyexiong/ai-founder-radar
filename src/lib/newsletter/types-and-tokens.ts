import { isWorkersRuntime, resolveEnvString } from "@/db/d1";
import { getSiteUrl } from "@/i18n/config";
import { createBoundedIpRateLimiter } from "@/lib/rate-limit";

const EMAIL_RE =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

export const DEFAULT_FROM = "AI Founder Radar <digest@radar.aibuildon.com>";

export const RESEND_BATCH_SIZE = 80;
export const RESEND_FREE_DAILY_CAP = 100;
export const DEFAULT_DAILY_DIGEST_CAP = 80;
export const MAX_DAILY_CONFIRM_EMAILS = 20;
export const CONFIRM_RESEND_COOLDOWN_MS = 15 * 60 * 1000;
export const CONFIRM_TOKEN_TTL_MS = 48 * 60 * 60 * 1000;
export const SUBSCRIBE_RATE_WINDOW_MS = 10 * 60 * 1000;
export const SUBSCRIBE_MAX_ATTEMPTS_PER_WINDOW = 6;
export const MAX_NEWSLETTER_INTEREST_QUERY_LENGTH = 60;

export type NewsletterCadence = "daily" | "weekly";

export function normalizeNewsletterInterestQuery(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\u0000-\u001f\u007f<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NEWSLETTER_INTEREST_QUERY_LENGTH);
}

export function normalizeNewsletterCadence(
  raw: unknown,
  fallback: NewsletterCadence = "daily"
): NewsletterCadence {
  if (typeof raw !== "string") return fallback;
  const lowered = raw.trim().toLowerCase();
  if (lowered === "weekly") return "weekly";
  if (lowered === "daily") return "daily";
  return fallback;
}

/**
 * Determines whether a subscriber should receive a digest for `dateKey` (`YYYY-MM-DD`).
 * - `daily`: sent on any day where `lastSentDate !== dateKey`.
 * - `weekly`: sent at most once every 6 days, targeting Mondays (UTC day 1) or catching up
 *   when `>= 7` days have elapsed since the previous weekly issue.
 */
export function shouldSendDigestToSubscriber(params: {
  cadence?: string | null;
  dateKey: string;
  lastSentDate?: string | null;
}): boolean {
  const { dateKey, lastSentDate } = params;
  if (lastSentDate && lastSentDate === dateKey) return false;

  const cadence = normalizeNewsletterCadence(params.cadence, "daily");
  if (cadence === "daily") return true;

  const targetMs = Date.parse(`${dateKey}T00:00:00Z`);
  if (Number.isNaN(targetMs)) return false;

  if (lastSentDate && /^\d{4}-\d{2}-\d{2}$/.test(lastSentDate)) {
    const lastMs = Date.parse(`${lastSentDate}T00:00:00Z`);
    if (!Number.isNaN(lastMs)) {
      const daysSinceLast = Math.floor((targetMs - lastMs) / 86_400_000);
      if (daysSinceLast < 6) return false;
      if (daysSinceLast >= 7) return true;
    }
  }

  return new Date(targetMs).getUTCDay() === 1;
}

const subscribeIpLimiter = createBoundedIpRateLimiter({
  windowMs: SUBSCRIBE_RATE_WINDOW_MS,
  maxRequests: SUBSCRIBE_MAX_ATTEMPTS_PER_WINDOW,
  maxEntries: 2000,
});
const textEncoder = new TextEncoder();

export function resetSubscribeRateLimitForTests(): void {
  subscribeIpLimiter.reset();
}

export function checkMemoryIpRateLimit(bucketKey: string): boolean {
  return subscribeIpLimiter.check(bucketKey);
}

export function normalizeAndValidateEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length < 5 || trimmed.length > 254) return null;
  if (/[\r\n\0]/.test(trimmed)) return null;
  if (!EMAIL_RE.test(trimmed)) return null;
  const domainPart = trimmed.split("@")[1] ?? "";
  if (!domainPart.includes(".") || domainPart.endsWith(".")) return null;
  return trimmed;
}

export function extractTrustedClientIp(headers: Headers): string {
  const cfIp = headers.get("cf-connecting-ip")?.split(",")[0]?.trim();
  if (cfIp && cfIp.length <= 128) {
    return cfIp;
  }
  // In Cloudflare Workers (`workerd`), only trust Cloudflare's edge-injected `cf-connecting-ip`
  // so attackers cannot bypass IP rate limits by spoofing `x-forwarded-for`.
  if (isWorkersRuntime()) {
    return "unknown";
  }
  const candidates = [
    headers.get("x-vercel-forwarded-for"),
    headers.get("x-real-ip"),
    headers.get("x-forwarded-for"),
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    const first = raw.split(",")[0]?.trim();
    if (first && first.length <= 128) {
      return first;
    }
  }
  return "unknown";
}

/**
 * Normalizes client IPs for rate limiting so standard IPv6 `/64` allocations
 * cannot evade memory/D1 buckets or trigger FIFO eviction by rotating interface IDs.
 */
export function normalizeClientIpForRateLimit(
  rawIp: string | undefined | null
): string {
  if (!rawIp) return "unknown";
  let cleaned = rawIp.trim().toLowerCase();
  if (!cleaned || cleaned === "unknown") return "unknown";

  const zoneIdx = cleaned.indexOf("%");
  if (zoneIdx >= 0) {
    cleaned = cleaned.slice(0, zoneIdx);
  }
  if (cleaned.startsWith("[") && cleaned.endsWith("]")) {
    cleaned = cleaned.slice(1, -1);
  }
  if (!cleaned.includes(":")) {
    return cleaned;
  }

  // Unwrap IPv4-mapped IPv6 (`::ffff:203.0.113.5`)
  if (cleaned.startsWith("::ffff:") && cleaned.slice(7).includes(".")) {
    return cleaned.slice(7);
  }

  const doubleColonParts = cleaned.split("::");
  if (doubleColonParts.length > 2) {
    return cleaned;
  }

  const parseGroups = (part: string): string[] | null => {
    if (!part) return [];
    const groups: string[] = [];
    for (const seg of part.split(":")) {
      if (!seg) return null;
      if (seg.includes(".")) {
        const octets = seg.split(".").map((n) => Number.parseInt(n, 10));
        if (
          octets.length !== 4 ||
          octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)
        ) {
          return null;
        }
        groups.push(
          ((octets[0]! << 8) | octets[1]!).toString(16),
          ((octets[2]! << 8) | octets[3]!).toString(16)
        );
      } else if (/^[0-9a-f]{1,4}$/.test(seg)) {
        groups.push(Number.parseInt(seg, 16).toString(16));
      } else {
        return null;
      }
    }
    return groups;
  };

  const left = parseGroups(doubleColonParts[0]!);
  if (!left) return cleaned;

  let fullGroups: string[];
  if (doubleColonParts.length === 2) {
    const right = parseGroups(doubleColonParts[1]!);
    if (!right || left.length + right.length > 8) return cleaned;
    const zeros = Array.from(
      { length: 8 - left.length - right.length },
      () => "0"
    );
    fullGroups = [...left, ...zeros, ...right];
  } else {
    if (left.length !== 8) return cleaned;
    fullGroups = left;
  }

  // Collapse IPv4-mapped expanded form `0:0:0:0:0:ffff:xxxx:yyyy`
  if (
    fullGroups[0] === "0" &&
    fullGroups[1] === "0" &&
    fullGroups[2] === "0" &&
    fullGroups[3] === "0" &&
    fullGroups[4] === "0" &&
    fullGroups[5] === "ffff"
  ) {
    const hi = Number.parseInt(fullGroups[6]!, 16);
    const lo = Number.parseInt(fullGroups[7]!, 16);
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }

  return `${fullGroups.slice(0, 4).join(":")}::/64`;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

export function generateRandomHexToken(byteLength = 24): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

/**
 * Pure Web Crypto SHA-256 salted IP hash (zero `node:crypto` / `Buffer` dependencies).
 */
export async function hashClientIp(
  ip: string | undefined | null,
  env?: Record<string, unknown> | null
): Promise<string | null> {
  if (!ip) return null;
  const normalized = normalizeClientIpForRateLimit(ip);
  if (!normalized || normalized === "unknown") return null;
  const salt =
    resolveEnvString(env, "REVALIDATE_SECRET") ||
    resolveEnvString(env, "RESEND_API_KEY") ||
    "afr-default-ip-salt";
  const digest = await crypto.subtle.digest(
    "SHA-256",
    textEncoder.encode(`afr-nl-ip-v1:${salt}:${normalized}`)
  );
  return bytesToHex(new Uint8Array(digest)).slice(0, 32);
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildUnsubscribeUrl(
  token: string,
  env?: Record<string, unknown> | null
): string {
  return `${getSiteUrl(env)}/api/newsletter/unsubscribe?token=${encodeURIComponent(token)}`;
}

export function buildConfirmUrl(
  token: string,
  env?: Record<string, unknown> | null
): string {
  return `${getSiteUrl(env)}/api/newsletter/confirm?token=${encodeURIComponent(token)}`;
}
