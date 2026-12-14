import type { D1DatabaseLike } from "@/db/d1";
import type { StaticAssetsBindingLike } from "@/lib/og-renderer";

export const RADAR_DEGRADED_HEADER = "X-Radar-Degraded";

export interface WorkerEnv extends Record<string, unknown> {
  DB?: D1DatabaseLike;
  ASSETS?: StaticAssetsBindingLike;
  NEXT_PUBLIC_SITE_URL?: string;
  NEXT_PUBLIC_TURNSTILE_SITE_KEY?: string;
  NEXT_PUBLIC_SPONSOR_CHECKOUT_URL?: string;
  PUBLIC_SPONSOR_CHECKOUT_URL?: string;
  TURNSTILE_EXPECTED_HOSTNAMES?: string;
  TURNSTILE_SECRET_KEY?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
  REVALIDATE_SECRET?: string;
  CRON_SECRET?: string;
  GITHUB_REPOSITORY?: string;
  GITHUB_DISPATCH_TOKEN?: string;
  GITHUB_DISPATCH_REF?: string;
  OPS_ALERT_WEBHOOK_URL?: string;
}

export interface HonoAppEnv {
  Bindings: WorkerEnv;
}

export function readCookieFromHeader(
  cookieHeader: string | null | undefined,
  cookieName: string
): string | undefined {
  if (!cookieHeader) return undefined;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === cookieName) {
      const rawVal = part.slice(eqIdx + 1).trim();
      try {
        return decodeURIComponent(rawVal);
      } catch {
        return rawVal;
      }
    }
  }
  return undefined;
}
