import { NextResponse } from "next/server";
import { getSiteUrl, isValidLocale, LOCALES } from "@/i18n/config";
import { buildLlmsTxt } from "@/lib/feeds";
import { getAllAvailableDates, getSeoHubIndex } from "@/lib/signals-repo";

export const revalidate = 43200;

export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ locale: string }> }
) {
  const { locale } = await params;
  if (!isValidLocale(locale)) {
    return new NextResponse("Not Found", { status: 404 });
  }

  const siteUrl = getSiteUrl();
  const [hubDirectory, availableDates] = await Promise.all([
    getSeoHubIndex(),
    getAllAvailableDates(),
  ]);

  const body = buildLlmsTxt({
    siteUrl,
    hubDirectory,
    availableDates,
    locale,
  });

  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, s-maxage=43200, stale-while-revalidate=86400",
    },
  });
}
