import type { NextRequest } from "next/server";
import { serveStaticBrandOgImage } from "@/lib/og-renderer";

export const revalidate = 2592000;

const OG_ROOT_CACHE_CONTROL =
  "public, max-age=86400, s-maxage=2592000, stale-while-revalidate=2592000";

export async function GET(request?: NextRequest) {
  return serveStaticBrandOgImage({
    request,
    cacheControl: OG_ROOT_CACHE_CONTROL,
  });
}
