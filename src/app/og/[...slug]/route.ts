import type { NextRequest } from "next/server";
import {
  DEFAULT_LOCALE,
  isPlausibleArchiveDate,
  isValidLocale,
  type Locale,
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

const OG_CACHE_CONTROL =
  "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800";
const OG_SIGNAL_ARCHIVE_CACHE_CONTROL =
  "public, max-age=86400, s-maxage=2592000, stale-while-revalidate=2592000";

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
  const rawLocale = slug[0];
  const locale: Locale = isValidLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE;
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
    const requestedDate = isPlausibleArchiveDate(target) ? target : undefined;
    const enPayload = await getRadarPayload("en", requestedDate, true);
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
      })
    );
  }

  // 3. /og/[locale]/topic/[tag] -> Evergreen Niche Topic Hub
  if (section === "topic") {
    if (!isValidTopicSlug(target)) {
      return withOgCacheHeaders(
        renderRadarOgImage({
          kind: "topic",
          locale,
          headline: "Profitable Micro-SaaS Niche Intelligence Hub",
        })
      );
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
      return withOgCacheHeaders(
        renderRadarOgImage({
          kind: "source",
          locale,
          headline: "Global Indie SaaS Primary Signal Source Hub",
        })
      );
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
    const detail = target ? await getSignalDetailPayload("en", target) : null;
    if (!detail) {
      return withOgCacheHeaders(
        renderRadarOgImage({
          kind: "signal",
          locale,
          headline: "Verified Micro-SaaS & Indie Hacker Commercial Signal",
        })
      );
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
  if (section === "about") {
    return withOgCacheHeaders(
      renderRadarOgImage({
        kind: "default",
        locale,
        dateLabel: "METHODOLOGY & 8 SOURCES",
        headline:
          "How AI Founder Radar Curates Verified Micro-SaaS MRR & Buyer Pain Points",
        subheadline:
          "Twice-daily automated scan across TrustMRR, App Store, Product Hunt, Show/Ask HN, GitHub, Indie Hackers, Acquire & Reddit.",
      })
    );
  }

  if (section === "privacy") {
    return withOgCacheHeaders(
      renderRadarOgImage({
        kind: "default",
        locale,
        dateLabel: "PRIVACY & DATA POLICY",
        headline:
          "Zero-Account Browsing, Local Bookmarks Vault & Double Opt-In Digest",
        subheadline:
          "Transparent disclosure of localStorage preferences, hashed rate-limiting, and one-click RFC 8058 unsubscribe.",
      })
    );
  }

  // Fallback default card
  return withOgCacheHeaders(
    renderRadarOgImage({
      kind: "default",
      locale,
      headline: "5-Minute Daily Micro-SaaS, Verified MRR & Pain Point Radar",
    })
  );
}
