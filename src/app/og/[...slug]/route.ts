import type { NextRequest } from "next/server";
import {
  isPlausibleArchiveDate,
  isValidLocale,
} from "@/i18n/config";
import { renderRadarOgImage } from "@/lib/og-renderer";
import {
  getSourceCopy,
  getTopicCopy,
  isValidSourcePlatform,
  isValidTopicSlug,
} from "@/lib/seo-taxonomy";
import {
  getRadarPayload,
  getSignalDetailPayload,
  getSourceHubPayload,
  getTopicHubPayload,
} from "@/lib/signals-repo";
import { extractCanonicalSignalId } from "@/lib/utils";

const OG_CACHE_CONTROL =
  "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800";
const OG_SIGNAL_ARCHIVE_CACHE_CONTROL =
  "public, max-age=86400, s-maxage=2592000, stale-while-revalidate=2592000";
const OG_NOT_FOUND_CACHE_CONTROL =
  "public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400";

function ogNotFoundResponse(): Response {
  return new Response("Not Found", {
    status: 404,
    headers: { "Cache-Control": OG_NOT_FOUND_CACHE_CONTROL },
  });
}

function withOgCacheHeaders(
  res: Response,
  cacheControl = OG_CACHE_CONTROL
): Response {
  res.headers.set("Cache-Control", cacheControl);
  return res;
}

export async function GET(
  _request: NextRequest,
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
    const enPayload = await getRadarPayload("en");
    const topHeadline =
      enPayload.items[0]?.title ||
      enPayload.items[0]?.titleOrig ||
      "Daily Micro-SaaS Launches, Verified MRR & Pain Points";

    return withOgCacheHeaders(
      renderRadarOgImage({
        kind: "home",
        locale,
        dateLabel: `${enPayload.activeDate} | LATEST`,
        headline: topHeadline,
        subheadline: enPayload.overview.summaryNote,
        items: enPayload.items,
      })
    );
  }

  // 2. /og/[locale]/daily/[date] -> Daily Archive Briefing
  if (section === "daily") {
    if (!target || !isPlausibleArchiveDate(target)) {
      return ogNotFoundResponse();
    }
    const enPayload = await getRadarPayload("en", target, true);
    const topHeadline =
      enPayload.items[0]?.title ||
      enPayload.items[0]?.titleOrig ||
      `${enPayload.activeDate} Indie SaaS & MRR Signal Briefing`;

    return withOgCacheHeaders(
      renderRadarOgImage({
        kind: "daily",
        locale,
        dateLabel: enPayload.activeDate,
        headline: topHeadline,
        subheadline: enPayload.overview.summaryNote,
        items: enPayload.items,
      }),
      OG_SIGNAL_ARCHIVE_CACHE_CONTROL
    );
  }

  // 3. /og/[locale]/topic/[tag] -> Evergreen Niche Topic Hub
  if (section === "topic") {
    if (!isValidTopicSlug(target)) {
      return ogNotFoundResponse();
    }

    const enCopy = getTopicCopy(target, "en");
    const enPayload = await getTopicHubPayload("en", target);

    return withOgCacheHeaders(
      renderRadarOgImage({
        kind: "topic",
        locale,
        dateLabel: `UPDATED ${enPayload.activeDate}`,
        headline: enCopy.h1,
        subheadline:
          enPayload.items[0]?.title ||
          enPayload.items[0]?.titleOrig ||
          enCopy.description,
        items: enPayload.items,
      })
    );
  }

  // 4. /og/[locale]/source/[platform] -> Primary Source Hub
  if (section === "source") {
    if (!isValidSourcePlatform(target)) {
      return ogNotFoundResponse();
    }

    const enCopy = getSourceCopy(target, "en");
    const enPayload = await getSourceHubPayload("en", target);

    return withOgCacheHeaders(
      renderRadarOgImage({
        kind: "source",
        locale,
        dateLabel: `UPDATED ${enPayload.activeDate}`,
        headline: enCopy.h1,
        subheadline:
          enPayload.items[0]?.title ||
          enPayload.items[0]?.titleOrig ||
          enCopy.description,
        items: enPayload.items,
      })
    );
  }

  // 5. /og/[locale]/signal/[id] -> Standalone Signal Tear Sheet
  if (section === "signal") {
    if (!target || !extractCanonicalSignalId(target)) {
      return ogNotFoundResponse();
    }
    const detail = await getSignalDetailPayload("en", target);
    if (!detail) {
      return ogNotFoundResponse();
    }

    return withOgCacheHeaders(
      renderRadarOgImage({
        kind: "signal",
        locale,
        dateLabel: detail.item.dateKey,
        headline: detail.item.title || detail.item.titleOrig,
        subheadline: detail.item.businessSignal || detail.item.whatItIs,
        items: [detail.item],
      }),
      OG_SIGNAL_ARCHIVE_CACHE_CONTROL
    );
  }

  // 6. /og/[locale]/about & /og/[locale]/privacy -> Static Trust & Compliance Cards
  if (section === "about" && slug.length === 2) {
    return withOgCacheHeaders(
      renderRadarOgImage({
        kind: "default",
        locale,
        dateLabel: "METHODOLOGY & 8 SOURCES",
        headline:
          "How AI Founder Radar Curates Verified Micro-SaaS MRR & Buyer Pain Points",
        subheadline:
          "Twice-daily automated scan across TrustMRR, App Store, Product Hunt, Show/Ask HN, GitHub, Indie Hackers, Acquire & Reddit.",
      }),
      OG_SIGNAL_ARCHIVE_CACHE_CONTROL
    );
  }

  if (section === "privacy" && slug.length === 2) {
    return withOgCacheHeaders(
      renderRadarOgImage({
        kind: "default",
        locale,
        dateLabel: "PRIVACY & DATA POLICY",
        headline:
          "Zero-Account Browsing, Local Bookmarks Vault & Double Opt-In Digest",
        subheadline:
          "Transparent disclosure of localStorage preferences, hashed rate-limiting, and one-click RFC 8058 unsubscribe.",
      }),
      OG_SIGNAL_ARCHIVE_CACHE_CONTROL
    );
  }

  return ogNotFoundResponse();
}
