import type { APIRoute } from "astro";
import prerenderSnapshot from "virtual:afr-build-snapshot";
import { getSiteUrl } from "@/i18n/config";
import {
  getSnapshotCuratedGeoFeedData,
  getSnapshotDossierMetaById,
  getSnapshotWeeklyReportSummaries,
  setInjectedBuildSnapshot,
} from "@/lib/build-snapshot";
import { buildLlmsFullTxt } from "@/lib/feeds";
import { resolveAstroServerEnv } from "@/lib/runtime-env";

export const prerender = true;

export const GET: APIRoute = async () => {
  setInjectedBuildSnapshot(prerenderSnapshot);
  const env = await resolveAstroServerEnv();
  const siteUrl = getSiteUrl(env);
  const data = getSnapshotCuratedGeoFeedData("en", 50);
  const body = buildLlmsFullTxt({
    siteUrl,
    latestDateKey: data.latestDateKey,
    overview: data.overview,
    items: data.items,
    hubDirectory: data.hubDirectory,
    weeklyReports: getSnapshotWeeklyReportSummaries(),
    valuationBenchmark: data.valuationBenchmark,
    dossierMetaById: getSnapshotDossierMetaById(),
  });

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
};
