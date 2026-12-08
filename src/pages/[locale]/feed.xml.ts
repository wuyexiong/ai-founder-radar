import type { APIRoute } from "astro";
import prerenderSnapshot from "virtual:afr-build-snapshot";
import { getSiteUrl, isValidLocale, LOCALES } from "@/i18n/config";
import {
  getSnapshotRecentFeedData,
  setInjectedBuildSnapshot,
} from "@/lib/build-snapshot";
import { buildRssFeedXml } from "@/lib/feeds";
import { resolveAstroServerEnv } from "@/lib/runtime-env";

export const prerender = true;

export function getStaticPaths() {
  return LOCALES.map((locale) => ({ params: { locale } }));
}

export const GET: APIRoute = async ({ params }) => {
  const locale = params.locale;
  if (!isValidLocale(locale)) {
    return new Response("Not Found", {
      status: 404,
      headers: { "X-Robots-Tag": "noindex" },
    });
  }

  setInjectedBuildSnapshot(prerenderSnapshot);
  const env = await resolveAstroServerEnv();
  const siteUrl = getSiteUrl(env);
  const data = getSnapshotRecentFeedData(locale, 35);
  const xml = buildRssFeedXml({
    siteUrl,
    locale,
    latestDateKey: data.latestDateKey,
    items: data.items,
  });

  return new Response(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
    },
  });
};
