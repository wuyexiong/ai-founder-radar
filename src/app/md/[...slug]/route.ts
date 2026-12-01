import { NextResponse, type NextRequest } from "next/server";
import { getSiteUrl, isValidLocale } from "@/i18n/config";
import { buildSignalMarkdownTwin } from "@/lib/feeds";
import { getSignalDetailPayload } from "@/lib/signals-repo";
import { buildSignalSeoSlug, extractCanonicalSignalId } from "@/lib/utils";

export const revalidate = 2592000;

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string[] }> }
) {
  const { slug = [] } = await params;
  // Expected shape: /md/[locale]/signal/[idOrSlug]
  if (slug.length !== 3 || slug[1] !== "signal") {
    return new NextResponse("Not Found", { status: 404 });
  }

  const locale = slug[0];
  const rawSegment = slug[2]?.replace(/\.md$/i, "") ?? "";

  if (!isValidLocale(locale) || !extractCanonicalSignalId(rawSegment)) {
    return new NextResponse("Not Found", { status: 404 });
  }

  const payload = await getSignalDetailPayload(locale, rawSegment);
  if (!payload) {
    return new NextResponse("Not Found", { status: 404 });
  }

  const siteUrl = getSiteUrl();
  const canonicalSlug =
    payload.item.slug ||
    buildSignalSeoSlug({
      id: payload.item.id,
      titleOrig: payload.item.titleOrig,
      title: payload.item.title,
      metricsBadge: payload.item.metricsBadge,
    });
  const canonicalHtmlUrl = `${siteUrl}/${locale}/signal/${encodeURIComponent(canonicalSlug)}`;
  const markdownBody = buildSignalMarkdownTwin({ siteUrl, payload });

  return new NextResponse(markdownBody, {
    status: 200,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, s-maxage=2592000, stale-while-revalidate=2592000",
      "X-Robots-Tag": "noindex",
      Link: `<${canonicalHtmlUrl}>; rel="canonical"`,
    },
  });
}
