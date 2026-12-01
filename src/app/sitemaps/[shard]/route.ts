import { NextResponse, type NextRequest } from "next/server";
import {
  buildSitemapShardEntries,
  listSitemapShards,
  renderSitemapUrlsetXml,
} from "@/lib/sitemaps";

export const revalidate = 43200;
export const dynamicParams = true;

export async function generateStaticParams() {
  const shards = await listSitemapShards();
  return shards.map((s) => ({ shard: s.filename }));
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ shard: string }> }
) {
  const { shard } = await params;
  if (!shard || !shard.endsWith(".xml")) {
    return new NextResponse("Not Found", { status: 404 });
  }

  const entries = await buildSitemapShardEntries(shard);
  if (!entries || entries.length === 0) {
    return new NextResponse("Not Found", { status: 404 });
  }

  const xml = renderSitemapUrlsetXml(entries);
  return new NextResponse(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, s-maxage=43200, stale-while-revalidate=86400",
    },
  });
}
