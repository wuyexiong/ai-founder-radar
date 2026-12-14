import type { APIRoute } from "astro";
import prerenderSnapshot from "virtual:afr-build-snapshot";
import { getSiteUrl, isValidLocale, LOCALES } from "@/i18n/config";
import {
  getSnapshotAvailableWeeks,
  getSnapshotLatestWeeklyReport,
  setInjectedBuildSnapshot,
} from "@/lib/build-snapshot";
import { buildWeeklyRevenueMarkdownTwin } from "@/lib/revenue-report";
import { resolveAstroServerEnv } from "@/lib/runtime-env";

export const prerender = true;

export function getStaticPaths() {
  setInjectedBuildSnapshot(prerenderSnapshot);
  const weeks = getSnapshotAvailableWeeks();
  if (weeks.length === 0) return [];
  return LOCALES.map((locale) => ({ params: { locale } }));
}

export const GET: APIRoute = async ({ params }) => {
  const locale = params.locale;
  if (!isValidLocale(locale)) {
    return new Response("Not Found", { status: 404 });
  }
  setInjectedBuildSnapshot(prerenderSnapshot);
  const report = getSnapshotLatestWeeklyReport(locale);
  if (!report) {
    return new Response("Not Found", { status: 404 });
  }
  const availableWeeks = getSnapshotAvailableWeeks();
  const env = await resolveAstroServerEnv();
  const siteUrl = getSiteUrl(env);
  const markdown = buildWeeklyRevenueMarkdownTwin({
    siteUrl,
    locale,
    report,
    availableWeeks,
    isLatestLanding: true,
  });

  return new Response(markdown, {
    status: 200,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "X-Robots-Tag": "noindex",
      Link: `<${siteUrl}/${locale}/reports/weekly-revenue>; rel="canonical"`,
    },
  });
};
