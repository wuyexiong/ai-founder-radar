import type { APIRoute } from "astro";
import prerenderSnapshot from "virtual:afr-build-snapshot";
import { getSiteUrl } from "@/i18n/config";
import {
  getSnapshotSitemapShards,
  setInjectedBuildSnapshot,
} from "@/lib/build-snapshot";
import { resolveAstroServerEnv } from "@/lib/runtime-env";
import { renderSitemapIndexXml } from "@/lib/sitemaps";

export const prerender = true;

export const GET: APIRoute = async () => {
  setInjectedBuildSnapshot(prerenderSnapshot);
  const env = await resolveAstroServerEnv();
  const siteUrl = getSiteUrl(env);
  const shards = getSnapshotSitemapShards();
  const xml = renderSitemapIndexXml(siteUrl, shards);

  return new Response(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
    },
  });
};
