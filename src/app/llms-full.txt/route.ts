import { NextResponse } from "next/server";
import { getSiteUrl } from "@/i18n/config";
import { buildLlmsFullTxt } from "@/lib/feeds";
import {
  getLatestDailyOverview,
  getRecentLocalizedSignals,
  getSeoHubIndex,
} from "@/lib/signals-repo";

export const revalidate = 43200;

export async function GET() {
  const siteUrl = getSiteUrl();
  const [overview, recentEn, hubDirectory] = await Promise.all([
    getLatestDailyOverview("en"),
    getRecentLocalizedSignals("en", 50),
    getSeoHubIndex(),
  ]);

  const body = buildLlmsFullTxt({
    siteUrl,
    latestDateKey: recentEn.latestDateKey || overview.dateKey,
    overview,
    items: recentEn.items,
    hubDirectory,
  });

  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, s-maxage=43200, stale-while-revalidate=86400",
    },
  });
}
