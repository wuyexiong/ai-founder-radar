import type { APIRoute } from "astro";
import prerenderSnapshot from "virtual:afr-build-snapshot";
import { getSiteUrl, isValidLocale, LOCALES } from "@/i18n/config";
import {
  getSnapshotAvailableWeeks,
  getSnapshotWeeklyReport,
  setInjectedBuildSnapshot,
} from "@/lib/build-snapshot";
import {
  buildWeeklyRevenueMarkdownTwin,
  isValidIsoWeekKey,
} from "@/lib/revenue-report";
import { resolveAstroServerEnv } from "@/lib/runtime-env";

export const prerender = true;

export function getStaticPaths() {
  setInjectedBuildSnapshot(prerenderSnapshot);
  const weeks = getSnapshotAvailableWeeks();
  const paths: Array<{ params: { locale: string; week: string } }> = [];
  for (const locale of LOCALES) {
    for (const week of weeks) {
      paths.push({ params: { locale, week } });
    }
  }
  return paths;
}

export const GET: APIRoute = async ({ params }) => {
  const { locale, week } = params;
  if (!isValidLocale(locale) || !isValidIsoWeekKey(week)) {
    return new Response("Not Found", { status: 404 });
  }
  setInjectedBuildSnapshot(prerenderSnapshot);
  const report = getSnapshotWeeklyReport(locale, week);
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
    isLatestLanding: false,
  });

  return new Response(markdown, {
    status: 200,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "X-Robots-Tag": "noindex",
      Link: `<${siteUrl}/${locale}/reports/weekly-revenue/${week}>; rel="canonical"`,
    },
  });
};
