import type { APIRoute } from "astro";
import prerenderSnapshot from "virtual:afr-build-snapshot";
import { getSiteUrl } from "@/i18n/config";
import {
  getSnapshotSitemapShardEntries,
  getSnapshotSitemapShards,
  setInjectedBuildSnapshot,
} from "@/lib/build-snapshot";
import { resolveAstroServerEnv } from "@/lib/runtime-env";
import { renderSitemapUrlsetXml } from "@/lib/sitemaps";

export const prerender = true;

export function getStaticPaths() {
  setInjectedBuildSnapshot(prerenderSnapshot);
  return getSnapshotSitemapShards().map((shard) => ({
    params: { shard: shard.id },
  }));
}

export const GET: APIRoute = async ({ params }) => {
  setInjectedBuildSnapshot(prerenderSnapshot);
  const shardId = params.shard ?? "";
  const env = await resolveAstroServerEnv();
  const siteUrl = getSiteUrl(env);
  const entries = getSnapshotSitemapShardEntries(shardId, siteUrl);

  if (!entries || entries.length === 0) {
    return new Response("Not Found", {
      status: 404,
      headers: { "X-Robots-Tag": "noindex" },
    });
  }

  return new Response(renderSitemapUrlsetXml(entries), {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
    },
  });
};
