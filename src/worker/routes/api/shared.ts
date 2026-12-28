import type { Context } from "hono";
import {
  detectPreferredLocale,
  getSiteUrl,
  LOCALE_COOKIE,
  type Locale,
} from "@/i18n/config";
import {
  extractTrustedClientIp,
  hashClientIp,
  normalizeClientIpForRateLimit,
} from "@/lib/newsletter";
import {
  type BoundedJsonResult,
  type BoundedTextPrefixResult,
  readBoundedJsonBody,
  readBoundedTextPrefix,
} from "@/lib/rate-limit";
import {
  readCookieFromHeader,
  type HonoAppEnv,
  type WorkerEnv,
} from "@/worker/types";

export {
  type BoundedJsonResult,
  type BoundedTextPrefixResult,
  readBoundedJsonBody,
  readBoundedTextPrefix,
};

export const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  "CDN-Cache-Control": "no-store",
} as const;

export const SEARCH_CACHE_HEADERS = {
  "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=300",
  "X-Robots-Tag": "noindex",
} as const;

export const HTML_NO_STORE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  ...NO_STORE_HEADERS,
} as const;

export const SAFE_TOKEN_RE = /^[a-f0-9]{32,64}$/i;

export interface ClientIpIdentity {
  ip: string;
  ipHash: string | null;
  rateLimitKey: string;
}

export async function resolveClientIpIdentity(
  headers: Headers,
  env?: WorkerEnv
): Promise<ClientIpIdentity> {
  const ip = extractTrustedClientIp(headers);
  const ipHash = await hashClientIp(ip, env);
  return {
    ip,
    ipHash,
    rateLimitKey: ipHash ?? normalizeClientIpForRateLimit(ip),
  };
}

export function resolvePreferredRequestLocale(
  acceptLanguage: string | undefined,
  cookieHeader: string | undefined
): Locale {
  const cookieLocale = readCookieFromHeader(cookieHeader, LOCALE_COOKIE);
  return detectPreferredLocale(acceptLanguage, cookieLocale);
}

export function resolveRequestOrigins(
  requestUrl: string,
  env?: WorkerEnv
): string[] {
  const siteUrl = getSiteUrl(env);
  const reqOrigin = (() => {
    try {
      return new URL(requestUrl).origin;
    } catch {
      return "";
    }
  })();

  return Array.from(
    new Set([reqOrigin || siteUrl, siteUrl].filter(Boolean))
  );
}

export function toRecordPayload(body: unknown): Record<string, unknown> {
  return body && typeof body === "object"
    ? (body as Record<string, unknown>)
    : {};
}

export function isHoneypotTriggered(
  payload: Record<string, unknown>
): boolean {
  return (
    typeof payload.website === "string" && payload.website.trim().length > 0
  );
}

export function jsonBodyErrorResponse(
  c: Context<HonoAppEnv>,
  reason: "TOO_LARGE" | "INVALID_JSON"
): Response {
  return c.json(
    {
      ok: false,
      code: reason === "TOO_LARGE" ? "PAYLOAD_TOO_LARGE" : "INVALID_JSON",
    },
    reason === "TOO_LARGE" ? 413 : 400,
    NO_STORE_HEADERS
  );
}

export function htmlNoStoreResponse(
  html: string | null,
  status: number
): Response {
  return new Response(html, {
    status,
    headers: HTML_NO_STORE_HEADERS,
  });
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
