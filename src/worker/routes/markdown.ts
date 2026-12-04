import type { Hono } from "hono";
import { getSiteUrl, isValidLocale } from "@/i18n/config";
import {
  EDGE_TTL_FAST_404,
  EDGE_VARIANT_CDN_CACHE_CONTROL,
  EDGE_VARIANT_CLIENT_CACHE_CONTROL,
  EDGE_VARIANT_VARY,
} from "@/lib/edge-cache";
import { buildSignalMarkdownTwin } from "@/lib/feeds";
import { resolveSignalDetailPayload } from "@/lib/signals-repo";
import { buildSignalSeoSlug, extractCanonicalSignalId } from "@/lib/utils";
import {
  RADAR_DEGRADED_HEADER,
  type HonoAppEnv,
  type WorkerEnv,
} from "@/worker/types";

const EXPLICIT_MD_CACHE_CONTROL =
  "public, max-age=3600, s-maxage=2592000, stale-while-revalidate=2592000";

function markdownNotFound(
  isHead: boolean,
  isNegotiatedVariant: boolean
): Response {
  const headers: Record<string, string> = {
    "Cache-Control": isNegotiatedVariant
      ? EDGE_VARIANT_CLIENT_CACHE_CONTROL
      : EDGE_TTL_FAST_404,
    "CDN-Cache-Control": isNegotiatedVariant
      ? EDGE_VARIANT_CDN_CACHE_CONTROL
      : EDGE_TTL_FAST_404,
    "X-Robots-Tag": "noindex",
  };
  if (isNegotiatedVariant) {
    headers.Vary = EDGE_VARIANT_VARY;
  }
  return new Response(isHead ? null : "Not Found", {
    status: 404,
    headers,
  });
}

function markdownServiceUnavailable(
  isHead: boolean,
  isNegotiatedVariant: boolean
): Response {
  const headers: Record<string, string> = {
    "Cache-Control": "no-store",
    "CDN-Cache-Control": "no-store",
    "X-Robots-Tag": "noindex",
  };
  if (isNegotiatedVariant) {
    headers.Vary = EDGE_VARIANT_VARY;
  }
  return new Response(isHead ? null : "Service Temporarily Unavailable", {
    status: 503,
    headers,
  });
}

export async function renderSignalMarkdownTwinResponse(params: {
  locale: string;
  rawSegment: string;
  isHead: boolean;
  isNegotiatedVariant: boolean;
  env?: WorkerEnv;
}): Promise<Response> {
  if (!isValidLocale(params.locale)) {
    return markdownNotFound(params.isHead, params.isNegotiatedVariant);
  }

  let decodedSegment = params.rawSegment;
  try {
    decodedSegment = decodeURIComponent(params.rawSegment);
  } catch {
    return markdownNotFound(params.isHead, params.isNegotiatedVariant);
  }
  decodedSegment = decodedSegment.replace(/\.md$/i, "");

  if (!extractCanonicalSignalId(decodedSegment)) {
    return markdownNotFound(params.isHead, params.isNegotiatedVariant);
  }

  const resolved = await resolveSignalDetailPayload(
    params.locale,
    decodedSegment,
    { env: params.env }
  );

  if (resolved.status === "not_found") {
    return markdownNotFound(params.isHead, params.isNegotiatedVariant);
  }
  if (resolved.status === "error") {
    return markdownServiceUnavailable(params.isHead, params.isNegotiatedVariant);
  }

  const siteUrl = getSiteUrl(params.env);
  const { payload, degraded } = resolved;
  const canonicalSlug =
    resolved.canonicalSlug ||
    payload.item.slug ||
    buildSignalSeoSlug({
      id: payload.item.id,
      titleOrig: payload.item.titleOrig,
      title: payload.item.title,
      metricsBadge: payload.item.metricsBadge,
    });
  const canonicalHtmlUrl = `${siteUrl}/${params.locale}/signal/${encodeURIComponent(canonicalSlug)}`;
  const markdownBody = buildSignalMarkdownTwin({ siteUrl, payload });

  const headers: Record<string, string> = {
    "Content-Type": "text/markdown; charset=utf-8",
    "Cache-Control": params.isNegotiatedVariant
      ? EDGE_VARIANT_CLIENT_CACHE_CONTROL
      : EXPLICIT_MD_CACHE_CONTROL,
    "CDN-Cache-Control": params.isNegotiatedVariant
      ? EDGE_VARIANT_CDN_CACHE_CONTROL
      : EXPLICIT_MD_CACHE_CONTROL,
    "X-Robots-Tag": "noindex",
    Link: `<${canonicalHtmlUrl}>; rel="canonical"`,
  };
  if (params.isNegotiatedVariant) {
    headers.Vary = EDGE_VARIANT_VARY;
  }
  if (degraded) {
    headers[RADAR_DEGRADED_HEADER] = "1";
  }

  return new Response(params.isHead ? null : markdownBody, {
    status: 200,
    headers,
  });
}

export function registerMarkdownRoutes(app: Hono<HonoAppEnv>): void {
  app.on(["GET", "HEAD"], "/md/:locale/signal/:id", (c) =>
    renderSignalMarkdownTwinResponse({
      locale: c.req.param("locale"),
      rawSegment: c.req.param("id"),
      isHead: c.req.method === "HEAD",
      isNegotiatedVariant: false,
      env: c.env,
    })
  );

  app.on(["GET", "HEAD"], "/md", (c) =>
    markdownNotFound(c.req.method === "HEAD", false)
  );
  app.on(["GET", "HEAD"], "/md/*", (c) =>
    markdownNotFound(c.req.method === "HEAD", false)
  );
}
