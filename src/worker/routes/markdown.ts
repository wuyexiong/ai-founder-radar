import type { Hono } from "hono";
import { hasD1Configured } from "@/db/d1";
import { getSiteUrl, isValidLocale } from "@/i18n/config";
import {
  EDGE_TTL_12_HOURS,
  EDGE_TTL_FAST_404,
  EDGE_VARIANT_CDN_CACHE_CONTROL,
  EDGE_VARIANT_CLIENT_CACHE_CONTROL,
  EDGE_VARIANT_VARY,
} from "@/lib/edge-cache";
import { buildHubMarkdownTwin, buildSignalMarkdownTwin } from "@/lib/feeds";
import {
  buildWeeklyRevenueMarkdownTwin,
  isValidIsoWeekKey,
  resolveWeeklyRevenueReportPayload,
} from "@/lib/revenue-report";
import { isValidSourcePlatform, isValidTopicSlug } from "@/lib/seo-taxonomy";
import {
  getSourceHubPayload,
  getTopicHubPayload,
  resolveSignalDetailPayload,
} from "@/lib/signals-repo";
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
  routePrefix?: "signal" | "md";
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

  const targetId = extractCanonicalSignalId(decodedSegment);
  if (!targetId) {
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

  // Canonicalize arbitrary non-canonical prefix slugs on both explicit `.md` twins and
  // `Accept: text/markdown` requests (`308`), while serving bare short-ID (`sig-<id>.md`)
  // and canonical `<slug>.md` directly (`200`) using the already-resolved payload (zero second D1 batch).
  if (resolved.status === "redirect") {
    if (decodedSegment !== targetId) {
      const targetLocation = params.isNegotiatedVariant
        ? `/${params.locale}/signal/${encodeURIComponent(resolved.canonicalSlug)}`
        : params.routePrefix === "md"
          ? `/md/${params.locale}/signal/${encodeURIComponent(resolved.canonicalSlug)}`
          : `/${params.locale}/signal/${encodeURIComponent(resolved.canonicalSlug)}.md`;
      const redirHeaders: Record<string, string> = {
        Location: targetLocation,
        "Cache-Control": params.isNegotiatedVariant
          ? EDGE_VARIANT_CLIENT_CACHE_CONTROL
          : EXPLICIT_MD_CACHE_CONTROL,
      };
      if (params.isNegotiatedVariant) {
        redirHeaders["CDN-Cache-Control"] = EDGE_VARIANT_CDN_CACHE_CONTROL;
        redirHeaders.Vary = EDGE_VARIANT_VARY;
      }
      if (resolved.degraded) {
        redirHeaders[RADAR_DEGRADED_HEADER] = "1";
      }
      return new Response(null, { status: 308, headers: redirHeaders });
    }
    return buildResolvedSignalMarkdownResponse(
      params,
      resolved.payload,
      resolved.canonicalSlug,
      resolved.degraded
    );
  }

  return buildResolvedSignalMarkdownResponse(
    params,
    resolved.payload,
    resolved.canonicalSlug,
    resolved.degraded
  );
}

function buildResolvedSignalMarkdownResponse(
  params: {
    locale: string;
    isHead: boolean;
    isNegotiatedVariant: boolean;
    env?: WorkerEnv;
  },
  payload: Awaited<ReturnType<typeof resolveSignalDetailPayload>> extends infer R
    ? R extends { status: "ok"; payload: infer P }
      ? P
      : never
    : never,
  resolvedCanonicalSlug: string,
  degraded: boolean
): Response {
  const siteUrl = getSiteUrl(params.env);
  const canonicalSlug =
    resolvedCanonicalSlug ||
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

export async function renderWeeklyReportMarkdownTwinResponse(params: {
  locale: string;
  rawWeek: string;
  isHead: boolean;
  isNegotiatedVariant: boolean;
  env?: WorkerEnv;
}): Promise<Response> {
  if (!isValidLocale(params.locale)) {
    return markdownNotFound(params.isHead, params.isNegotiatedVariant);
  }
  let cleanWeek = params.rawWeek;
  try {
    cleanWeek = decodeURIComponent(params.rawWeek);
  } catch {
    return markdownNotFound(params.isHead, params.isNegotiatedVariant);
  }
  cleanWeek = cleanWeek.replace(/\.md$/i, "");
  if (!isValidIsoWeekKey(cleanWeek)) {
    return markdownNotFound(params.isHead, params.isNegotiatedVariant);
  }

  const resolved = await resolveWeeklyRevenueReportPayload(
    params.locale,
    cleanWeek,
    { env: params.env }
  );
  if (resolved.status === "not_found") {
    return markdownNotFound(params.isHead, params.isNegotiatedVariant);
  }
  if (resolved.status === "error") {
    return markdownServiceUnavailable(params.isHead, params.isNegotiatedVariant);
  }

  const siteUrl = getSiteUrl(params.env);
  const canonicalHtmlUrl = `${siteUrl}/${params.locale}/reports/weekly-revenue/${cleanWeek}`;
  const markdownBody = buildWeeklyRevenueMarkdownTwin({
    siteUrl,
    locale: params.locale,
    report: resolved.report,
    availableWeeks: resolved.availableWeeks,
    isLatestLanding: false,
  });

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
  if (resolved.degraded) {
    headers[RADAR_DEGRADED_HEADER] = "1";
  }

  return new Response(params.isHead ? null : markdownBody, {
    status: 200,
    headers,
  });
}

export async function renderHubMarkdownTwinResponse(params: {
  locale: string;
  kind: "topic" | "source";
  rawSlug: string;
  isHead: boolean;
  isNegotiatedVariant: boolean;
  env?: WorkerEnv;
}): Promise<Response> {
  if (!isValidLocale(params.locale)) {
    return markdownNotFound(params.isHead, params.isNegotiatedVariant);
  }

  let cleanSlug = params.rawSlug;
  try {
    cleanSlug = decodeURIComponent(params.rawSlug);
  } catch {
    return markdownNotFound(params.isHead, params.isNegotiatedVariant);
  }
  cleanSlug = cleanSlug.replace(/\.md$/i, "");

  if (params.kind === "topic" && !isValidTopicSlug(cleanSlug)) {
    return markdownNotFound(params.isHead, params.isNegotiatedVariant);
  }
  if (params.kind === "source" && !isValidSourcePlatform(cleanSlug)) {
    return markdownNotFound(params.isHead, params.isNegotiatedVariant);
  }

  const payload =
    params.kind === "topic" && isValidTopicSlug(cleanSlug)
      ? await getTopicHubPayload(params.locale, cleanSlug, { env: params.env })
      : isValidSourcePlatform(cleanSlug)
        ? await getSourceHubPayload(params.locale, cleanSlug, {
            env: params.env,
          })
        : null;

  const degraded =
    hasD1Configured(params.env) &&
    (!payload || payload.storageMode === "local-fallback");

  if (!payload || !payload.hub || payload.items.length === 0) {
    if (degraded) {
      return markdownServiceUnavailable(
        params.isHead,
        params.isNegotiatedVariant
      );
    }
    return markdownNotFound(params.isHead, params.isNegotiatedVariant);
  }
  const siteUrl = getSiteUrl(params.env);
  const canonicalHtmlUrl = `${siteUrl}/${params.locale}/${params.kind}/${cleanSlug}`;
  const markdownBody = buildHubMarkdownTwin({ siteUrl, payload });

  const headers: Record<string, string> = {
    "Content-Type": "text/markdown; charset=utf-8",
    "Cache-Control": params.isNegotiatedVariant
      ? EDGE_VARIANT_CLIENT_CACHE_CONTROL
      : EDGE_TTL_12_HOURS,
    "CDN-Cache-Control": params.isNegotiatedVariant
      ? EDGE_VARIANT_CDN_CACHE_CONTROL
      : EDGE_TTL_12_HOURS,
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
      routePrefix: "md",
      env: c.env,
    })
  );

  app.on(["GET", "HEAD"], "/md/:locale/topic/:slug", (c) =>
    renderHubMarkdownTwinResponse({
      locale: c.req.param("locale"),
      kind: "topic",
      rawSlug: c.req.param("slug"),
      isHead: c.req.method === "HEAD",
      isNegotiatedVariant: false,
      env: c.env,
    })
  );

  app.on(["GET", "HEAD"], "/md/:locale/source/:slug", (c) =>
    renderHubMarkdownTwinResponse({
      locale: c.req.param("locale"),
      kind: "source",
      rawSlug: c.req.param("slug"),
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
