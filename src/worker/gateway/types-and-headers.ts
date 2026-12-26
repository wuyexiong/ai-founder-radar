import {
  EDGE_TTL_EXPIRED_ASSET_404,
  EDGE_TTL_FAST_404,
} from "@/lib/edge-cache";
import {
  DEV_SECURITY_HEADERS,
  PROD_SECURITY_HEADERS,
} from "@/lib/security-headers";
import type { WorkerEnv } from "@/worker/types";

export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}

export interface ScheduledControllerLike {
  scheduledTime: number;
  cron: string;
}

export type FallbackSsrFetch = (
  request: Request,
  env: WorkerEnv,
  ctx: ExecutionContextLike
) => Promise<Response> | Response;

export function isLocalhostOrigin(rawUrl: string): boolean {
  try {
    const { hostname } = new URL(rawUrl);
    return (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "::1" ||
      hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

export function decorateWithSecurityHeaders(
  response: Response,
  options: { isDev: boolean; requestUrl: string }
): Response {
  const secHeaders =
    options.isDev || isLocalhostOrigin(options.requestUrl)
      ? DEV_SECURITY_HEADERS
      : PROD_SECURITY_HEADERS;

  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(secHeaders)) {
    if (!headers.has(key)) {
      headers.set(key, value);
    }
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function fastNotFoundResponse(isHead = false): Response {
  return new Response(isHead ? null : "Not Found", {
    status: 404,
    headers: {
      "Cache-Control": EDGE_TTL_FAST_404,
      "CDN-Cache-Control": EDGE_TTL_FAST_404,
      "X-Robots-Tag": "noindex",
    },
  });
}

export function expiredAstroAssetNotFoundResponse(isHead = false): Response {
  return new Response(isHead ? null : "Not Found", {
    status: 404,
    headers: {
      "Cache-Control": EDGE_TTL_EXPIRED_ASSET_404,
      "CDN-Cache-Control": EDGE_TTL_EXPIRED_ASSET_404,
      "X-Robots-Tag": "noindex",
    },
  });
}

export function fastMethodNotAllowedResponse(): Response {
  return new Response("Method Not Allowed", {
    status: 405,
    headers: {
      Allow: "GET, HEAD",
      "Cache-Control": "no-store",
      "CDN-Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}

export function buildNegotiated307Redirect(targetUrl: string): Response {
  return new Response(null, {
    status: 307,
    headers: {
      Location: targetUrl,
      "Cache-Control": "private, no-store",
      "CDN-Cache-Control": "no-store",
      Vary: "Accept-Language, Cookie",
    },
  });
}
