import type { APIRoute } from "astro";
import prerenderSnapshot from "virtual:afr-build-snapshot";
import { isValidLocale, LOCALES } from "@/i18n/config";
import {
  getSnapshotHomePayload,
  setInjectedBuildSnapshot,
} from "@/lib/build-snapshot";
import {
  HOME_INITIAL_SSR_LIMIT,
  trimRadarPayloadForClient,
} from "@/lib/signals-repo";

export const prerender = true;

export function getStaticPaths() {
  return LOCALES.map((locale) => ({ params: { locale } }));
}

export const GET: APIRoute = async ({ params }) => {
  const { locale } = params;
  if (!isValidLocale(locale)) {
    return new Response("Not Found", {
      status: 404,
      headers: { "X-Robots-Tag": "noindex" },
    });
  }

  setInjectedBuildSnapshot(prerenderSnapshot);
  const payload = getSnapshotHomePayload(locale);
  const trimmed = trimRadarPayloadForClient(payload);
  const deferredItems = trimmed.items.slice(HOME_INITIAL_SSR_LIMIT);

  return new Response(
    JSON.stringify({
      activeDate: payload.activeDate,
      totalCount: trimmed.items.length,
      items: deferredItems,
    }),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "X-Robots-Tag": "noindex",
      },
    }
  );
};
