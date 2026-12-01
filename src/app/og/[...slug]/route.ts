import type { NextRequest } from "next/server";
import {
  isPlausibleArchiveDate,
  isValidLocale,
} from "@/i18n/config";
import { serveStaticBrandOgImage } from "@/lib/og-renderer";
import {
  isValidSourcePlatform,
  isValidTopicSlug,
} from "@/lib/seo-taxonomy";
import { extractCanonicalSignalId } from "@/lib/utils";

const OG_CACHE_CONTROL =
  "public, max-age=86400, s-maxage=2592000, stale-while-revalidate=2592000";
const OG_NOT_FOUND_CACHE_CONTROL =
  "public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400";

function ogNotFoundResponse(): Response {
  return new Response("Not Found", {
    status: 404,
    headers: {
      "Cache-Control": OG_NOT_FOUND_CACHE_CONTROL,
      "CDN-Cache-Control": OG_NOT_FOUND_CACHE_CONTROL,
      "X-Robots-Tag": "noindex",
    },
  });
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string[] }> }
) {
  const { slug = [] } = await context.params;
  if (slug.length === 0 || slug.length > 3) {
    return ogNotFoundResponse();
  }

  const rawLocale = slug[0];
  if (!isValidLocale(rawLocale)) {
    return ogNotFoundResponse();
  }
  const locale = rawLocale;
  const section = slug[1];
  const target = slug[2];

  // 1. /og/[locale] -> Latest Daily Briefing
  if (!section) {
    return serveStaticBrandOgImage({
      request,
      locale,
      cacheControl: OG_CACHE_CONTROL,
    });
  }

  // 2. /og/[locale]/daily/[date]
  if (section === "daily") {
    if (slug.length !== 3 || !target || !isPlausibleArchiveDate(target)) {
      return ogNotFoundResponse();
    }
    return serveStaticBrandOgImage({
      request,
      locale,
      cacheControl: OG_CACHE_CONTROL,
    });
  }

  // 3. /og/[locale]/topic/[tag]
  if (section === "topic") {
    if (slug.length !== 3 || !isValidTopicSlug(target)) {
      return ogNotFoundResponse();
    }
    return serveStaticBrandOgImage({
      request,
      locale,
      cacheControl: OG_CACHE_CONTROL,
    });
  }

  // 4. /og/[locale]/source/[platform]
  if (section === "source") {
    if (slug.length !== 3 || !isValidSourcePlatform(target)) {
      return ogNotFoundResponse();
    }
    return serveStaticBrandOgImage({
      request,
      locale,
      cacheControl: OG_CACHE_CONTROL,
    });
  }

  // 5. /og/[locale]/signal/[id]
  if (section === "signal") {
    if (slug.length !== 3 || !target || !extractCanonicalSignalId(target)) {
      return ogNotFoundResponse();
    }
    return serveStaticBrandOgImage({
      request,
      locale,
      cacheControl: OG_CACHE_CONTROL,
    });
  }

  // 6. /og/[locale]/about & /og/[locale]/privacy
  if ((section === "about" || section === "privacy") && slug.length === 2) {
    return serveStaticBrandOgImage({
      request,
      locale,
      cacheControl: OG_CACHE_CONTROL,
    });
  }

  return ogNotFoundResponse();
}
