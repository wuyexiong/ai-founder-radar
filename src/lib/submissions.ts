import { resolveEnvString } from "@/db/d1";
import { createBoundedIpRateLimiter } from "@/lib/rate-limit";
import { toSafeHttpUrl } from "@/lib/utils";

export const SUBMISSION_NAME_MIN = 2;
export const SUBMISSION_NAME_MAX = 120;
export const SUBMISSION_URL_MAX = 500;
export const SUBMISSION_TAGLINE_MIN = 8;
export const SUBMISSION_TAGLINE_MAX = 280;
export const SUBMISSION_PROOF_MAX = 400;
export const SUBMISSION_BADGE_URL_MAX = 500;

export type BadgeThemeVariant = "dark" | "light";

export const SUBMISSION_RATE_WINDOW_MS = 10 * 60 * 1000;
export const MAX_SUBMISSIONS_PER_WINDOW = 5;

const PRIVATE_IPV4_RE =
  /^(?:127\.|10\.|0\.|169\.254\.|192\.168\.|192\.0\.0\.|198\.1[89]\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|(?:22[4-9]|23\d|24\d|25[0-5])\.)/;
const REBINDING_HOST_SUFFIX_RE =
  /(?:^|\.)(?:nip\.io|sslip\.io|xip\.io|localtest\.me|lvh\.me|vcap\.me|traefik\.me)$/i;

const submissionIpLimiter = /* @__PURE__ */ createBoundedIpRateLimiter({
  windowMs: SUBMISSION_RATE_WINDOW_MS,
  maxRequests: MAX_SUBMISSIONS_PER_WINDOW,
  maxEntries: 2000,
});

export function resetSubmissionRateLimitForTests(): void {
  submissionIpLimiter.reset();
}

export function checkSubmissionMemoryRateLimit(bucketKey: string): boolean {
  return submissionIpLimiter.check(bucketKey);
}

export function sanitizeSubmissionName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/[\r\n\0\t]+/g, " ").replace(/\s+/g, " ").trim();
  const cpLen = Array.from(cleaned).length;
  if (
    cpLen < SUBMISSION_NAME_MIN ||
    cleaned.length > SUBMISSION_NAME_MAX ||
    cpLen > SUBMISSION_NAME_MAX
  ) {
    return null;
  }
  return cleaned;
}

export function sanitizeSubmissionUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.replace(/[\r\n\0\t]/g, "").trim();
  if (!trimmed || trimmed.length > SUBMISSION_URL_MAX) return null;

  const safeUrl = toSafeHttpUrl(trimmed);
  if (safeUrl === "#" || safeUrl.length > SUBMISSION_URL_MAX) return null;

  try {
    const parsed = new URL(safeUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    const host = parsed.hostname
      .replace(/^\[|\]$/g, "")
      .replace(/\.+$/, "")
      .toLowerCase();
    if (
      !host ||
      !host.includes(".") ||
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      REBINDING_HOST_SUFFIX_RE.test(host) ||
      host.includes(":") ||
      PRIVATE_IPV4_RE.test(host)
    ) {
      return null;
    }
    parsed.hostname = host;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function sanitizeSubmissionTagline(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .replace(/\0/g, "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const cpLen = Array.from(cleaned).length;
  if (
    cpLen < SUBMISSION_TAGLINE_MIN ||
    cleaned.length > SUBMISSION_TAGLINE_MAX ||
    cpLen > SUBMISSION_TAGLINE_MAX
  ) {
    return null;
  }
  return cleaned;
}

export function sanitizeSubmissionMetricsProof(
  raw: unknown
): { ok: true; value: string } | { ok: false } {
  if (raw === undefined || raw === null) {
    return { ok: true, value: "" };
  }
  if (typeof raw !== "string") {
    return { ok: false };
  }
  const cleaned = raw
    .replace(/\0/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();
  if (cleaned.length > SUBMISSION_PROOF_MAX) {
    return { ok: false };
  }
  return { ok: true, value: cleaned };
}

export function sanitizeSubmissionBadgeUrl(
  raw: unknown
): { ok: true; value: string } | { ok: false } {
  if (raw === undefined || raw === null) {
    return { ok: true, value: "" };
  }
  if (typeof raw !== "string") {
    return { ok: false };
  }
  const trimmed = raw.replace(/[\r\n\0\t]/g, "").trim();
  if (!trimmed) {
    return { ok: true, value: "" };
  }
  if (trimmed.length > SUBMISSION_BADGE_URL_MAX) {
    return { ok: false };
  }
  const safe = sanitizeSubmissionUrl(trimmed);
  if (!safe) {
    return { ok: false };
  }
  return { ok: true, value: safe };
}

export interface FeaturedBadgeSnippets {
  imageUrl: string;
  targetUrl: string;
  html: string;
  markdown: string;
}

/**
 * Generates clean, zero-JS copyable HTML & Markdown embed snippets for the
 * "Featured on AI Founder Radar" founder backlink exchange badge.
 */
export function buildFeaturedBadgeSnippets(params: {
  siteUrl?: string;
  locale?: string;
  theme?: BadgeThemeVariant;
  signalSlug?: string;
  productName?: string;
}): FeaturedBadgeSnippets {
  const origin = (params.siteUrl?.trim() || "https://radar.aibuildon.com").replace(
    /\/+$/,
    ""
  );
  const loc =
    params.locale && ["en", "zh", "zh-TW", "ja"].includes(params.locale)
      ? params.locale
      : "en";
  const variant: BadgeThemeVariant = params.theme === "light" ? "light" : "dark";
  const imageUrl = `${origin}/badges/featured-${variant}.svg`;
  const cleanSlug = params.signalSlug?.trim();
  const cleanProduct = params.productName
    ?.trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const baseTarget = cleanSlug
    ? `${origin}/${loc}/signal/${encodeURIComponent(cleanSlug)}`
    : `${origin}/${loc}`;
  const utmQuery = cleanProduct
    ? `?utm_source=featured_badge&utm_content=${encodeURIComponent(cleanProduct)}`
    : "?utm_source=featured_badge";
  const targetUrl = `${baseTarget}${utmQuery}`;
  const alt = "Featured on AI Founder Radar";

  return {
    imageUrl,
    targetUrl,
    html: `<a href="${targetUrl}" target="_blank" rel="noopener"><img src="${imageUrl}" alt="${alt}" width="220" height="48" /></a>`,
    markdown: `[![${alt}](${imageUrl})](${targetUrl})`,
  };
}

/**
 * Resolves optional external sponsor checkout URL (e.g., Creem / Lemon Squeezy)
 * strictly enforcing `https://` protocol and zero embedded credentials.
 */
export function resolveSponsorCheckoutUrl(
  env?: Record<string, unknown> | null
): string | undefined {
  const raw =
    resolveEnvString(env, "NEXT_PUBLIC_SPONSOR_CHECKOUT_URL") ||
    resolveEnvString(env, "PUBLIC_SPONSOR_CHECKOUT_URL");
  if (!raw) return undefined;

  const safe = toSafeHttpUrl(raw);
  if (safe === "#") return undefined;
  try {
    const parsed = new URL(safe);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}
