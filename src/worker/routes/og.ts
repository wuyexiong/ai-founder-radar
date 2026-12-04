import type { Hono } from "hono";
import { isPlausibleArchiveDate, isValidLocale } from "@/i18n/config";
import { serveStaticBrandOgImage } from "@/lib/og-renderer";
import { isValidSourcePlatform, isValidTopicSlug } from "@/lib/seo-taxonomy";
import { extractCanonicalSignalId } from "@/lib/utils";
import type { HonoAppEnv } from "@/worker/types";

const OG_CACHE_CONTROL =
  "public, max-age=86400, s-maxage=2592000, stale-while-revalidate=2592000";
const OG_NOT_FOUND_CACHE_CONTROL =
  "public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400";

function ogNotFoundResponse(isHead = false): Response {
  return new Response(isHead ? null : "Not Found", {
    status: 404,
    headers: {
      "Cache-Control": OG_NOT_FOUND_CACHE_CONTROL,
      "CDN-Cache-Control": OG_NOT_FOUND_CACHE_CONTROL,
      "X-Robots-Tag": "noindex",
    },
  });
}

export function registerOgRoutes(app: Hono<HonoAppEnv>): void {
  app.on(["GET", "HEAD"], "/opengraph-image", async (c) => {
    const res = await serveStaticBrandOgImage({
      request: c.req.raw,
      cacheControl: OG_CACHE_CONTROL,
      assets: c.env?.ASSETS ?? null,
    });
    if (c.req.method === "HEAD") {
      return new Response(null, { status: res.status, headers: res.headers });
    }
    return res;
  });

  app.on(["GET", "HEAD"], "/og/*", async (c) => {
    const isHead = c.req.method === "HEAD";
    const { pathname } = new URL(c.req.url);
    const rawRest = pathname.replace(/^\/og\/?/, "");
    const slug = rawRest ? rawRest.split("/").filter(Boolean) : [];

    if (slug.length === 0 || slug.length > 3) {
      return ogNotFoundResponse(isHead);
    }

    const rawLocale = slug[0];
    if (!isValidLocale(rawLocale)) {
      return ogNotFoundResponse(isHead);
    }

    const locale = rawLocale;
    const section = slug[1];
    const target = slug[2];

    const respondValid = async (): Promise<Response> => {
      const res = await serveStaticBrandOgImage({
        request: c.req.raw,
        locale,
        cacheControl: OG_CACHE_CONTROL,
        assets: c.env?.ASSETS ?? null,
      });
      if (isHead) {
        return new Response(null, { status: res.status, headers: res.headers });
      }
      return res;
    };

    if (!section) {
      return respondValid();
    }

    if (section === "daily") {
      if (slug.length !== 3 || !target || !isPlausibleArchiveDate(target)) {
        return ogNotFoundResponse(isHead);
      }
      return respondValid();
    }

    if (section === "topic") {
      if (slug.length !== 3 || !isValidTopicSlug(target)) {
        return ogNotFoundResponse(isHead);
      }
      return respondValid();
    }

    if (section === "source") {
      if (slug.length !== 3 || !isValidSourcePlatform(target)) {
        return ogNotFoundResponse(isHead);
      }
      return respondValid();
    }

    if (section === "signal") {
      let decodedTarget = target ?? "";
      try {
        decodedTarget = decodeURIComponent(decodedTarget);
      } catch {
        return ogNotFoundResponse(isHead);
      }
      if (slug.length !== 3 || !decodedTarget || !extractCanonicalSignalId(decodedTarget)) {
        return ogNotFoundResponse(isHead);
      }
      return respondValid();
    }

    if ((section === "about" || section === "privacy") && slug.length === 2) {
      return respondValid();
    }

    return ogNotFoundResponse(isHead);
  });
}
