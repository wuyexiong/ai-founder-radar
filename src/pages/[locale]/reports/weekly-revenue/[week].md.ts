import type { APIRoute } from "astro";
import { getSiteUrl, isValidLocale } from "@/i18n/config";
import { EDGE_TTL_FAST_404 } from "@/lib/edge-cache";
import {
  buildWeeklyRevenueMarkdownTwin,
  isValidIsoWeekKey,
  resolveWeeklyRevenueReportPayload,
} from "@/lib/revenue-report";
import { resolveAstroServerEnv } from "@/lib/runtime-env";
import { RADAR_DEGRADED_HEADER } from "@/worker/types";

export const prerender = false;

export const GET: APIRoute = async ({ params }) => {
  const { locale, week } = params;
  if (!isValidLocale(locale) || !isValidIsoWeekKey(week)) {
    return new Response("Not Found", {
      status: 404,
      headers: {
        "Cache-Control": EDGE_TTL_FAST_404,
        "X-Robots-Tag": "noindex",
      },
    });
  }
  const env = await resolveAstroServerEnv();
  const resolved = await resolveWeeklyRevenueReportPayload(locale, week, {
    env,
  });
  if (resolved.status === "not_found") {
    return new Response("Not Found", {
      status: 404,
      headers: {
        "Cache-Control": EDGE_TTL_FAST_404,
        "X-Robots-Tag": "noindex",
      },
    });
  }
  if (resolved.status === "error") {
    return new Response("Service Temporarily Unavailable", {
      status: 503,
      headers: {
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex",
      },
    });
  }

  const siteUrl = getSiteUrl(env);
  const markdown = buildWeeklyRevenueMarkdownTwin({
    siteUrl,
    locale,
    report: resolved.report,
    availableWeeks: resolved.availableWeeks,
    isLatestLanding: false,
  });

  const headers: Record<string, string> = {
    "Content-Type": "text/markdown; charset=utf-8",
    "X-Robots-Tag": "noindex",
    Link: `<${siteUrl}/${locale}/reports/weekly-revenue/${week}>; rel="canonical"`,
  };
  if (resolved.degraded) {
    headers[RADAR_DEGRADED_HEADER] = "1";
  }

  return new Response(markdown, {
    status: 200,
    headers,
  });
};
