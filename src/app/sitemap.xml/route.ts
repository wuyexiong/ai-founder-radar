import { NextResponse } from "next/server";
import { getSiteUrl } from "@/i18n/config";
import { listSitemapShards, renderSitemapIndexXml } from "@/lib/sitemaps";

export const revalidate = 43200;

export async function GET() {
  const siteUrl = getSiteUrl();
  const shards = await listSitemapShards();
  const xml = renderSitemapIndexXml(siteUrl, shards);

  return new NextResponse(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, s-maxage=43200, stale-while-revalidate=86400",
    },
  });
}
