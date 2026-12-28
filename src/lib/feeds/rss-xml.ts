import { HREFLANG_MAP, type Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import {
  buildSignalDetailUrl,
  buildSignalPermalink,
  buildSignalSeoSlug,
  toSafeHttpUrl,
} from "@/lib/utils";
import type { SignalItem } from "@/types/signal";
import { VALID_SIGNAL_ID_RE } from "./shared";

export const FOLO_USER_ID = "1392517160695285734";

export const FOLO_FEED_IDS: Record<Locale, string> = {
  zh: "1392517834419144145",
  "zh-TW": "1392519475190688121",
  ja: "1392520234191246987",
  en: "1392518752146427301",
};

export function escapeXml(raw: string): string {
  return raw
    .replace(
      /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
      ""
    )
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function toRfc2822Date(isoOrDate: string | undefined, fallback: Date): string {
  if (!isoOrDate) {
    return fallback.toUTCString();
  }
  const parsed = new Date(isoOrDate);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toUTCString();
  }
  const dayFallback = new Date(`${isoOrDate}T00:00:00Z`);
  if (!Number.isNaN(dayFallback.getTime())) {
    return dayFallback.toUTCString();
  }
  return fallback.toUTCString();
}

export function buildRssFeedXml(params: {
  siteUrl: string;
  locale: Locale;
  latestDateKey: string;
  items: SignalItem[];
}): string {
  const base = params.siteUrl.trim().replace(/\/$/, "");
  const dict = getDictionary(params.locale);
  const feedUrl = `${base}/${params.locale}/feed.xml`;
  const channelLink = `${base}/${params.locale}`;
  const fallbackNow = new Date(`${params.latestDateKey}T00:00:00Z`);
  const safeFallback = Number.isNaN(fallbackNow.getTime())
    ? new Date()
    : fallbackNow;

  const lastBuildDate =
    params.items.length > 0
      ? toRfc2822Date(params.items[0].publishedAt, safeFallback)
      : safeFallback.toUTCString();

  const itemsXml = params.items
    .map((item) => {
      const trimmedId = item.id.trim();
      const seoSlug =
        item.slug ||
        buildSignalSeoSlug({
          id: trimmedId,
          titleOrig: item.titleOrig,
          title: item.title,
          metricsBadge: item.metricsBadge,
        });
      const permalink = VALID_SIGNAL_ID_RE.test(trimmedId)
        ? buildSignalDetailUrl({
            siteUrl: base,
            locale: params.locale,
            signalId: trimmedId,
            slug: seoSlug,
            utmSource: "rss",
          })
        : buildSignalPermalink({
            siteUrl: base,
            locale: params.locale,
            dateKey: item.dateKey,
            signalId: item.id,
            utmSource: "rss",
          });
      const safeSource = toSafeHttpUrl(item.sourceUrl);
      const sourceHref = safeSource === "#" ? permalink : safeSource;
      const badgePrefix = item.metricsBadge.trim()
        ? `[${item.metricsBadge.trim()}] `
        : "";
      const categoryLabel =
        dict.card.categories[item.category] ?? dict.card.categories.launch;

      const htmlSummary = [
        `<p><strong>${escapeXml(dict.card.whatItIs)}</strong> ${escapeXml(item.whatItIs)}</p>`,
        `<p><strong>${escapeXml(dict.card.monetization)}</strong> ${escapeXml(item.businessSignal)}</p>`,
        `<p><strong>${escapeXml(dict.card.playbook)}</strong> ${escapeXml(item.indieTakeaway)}</p>`,
        `<p><a href="${escapeXml(sourceHref)}">${escapeXml(dict.card.viewSource)} ↗</a> · <a href="${escapeXml(permalink)}">AI Founder Radar (${escapeXml(item.score.toFixed(1))}/10)</a></p>`,
      ].join("");

      const categoryTags = [categoryLabel, ...item.tags]
        .map((c) => c.trim())
        .filter(Boolean)
        .map((c) => `      <category>${escapeXml(c)}</category>`)
        .join("\n");

      return [
        "    <item>",
        `      <title>${escapeXml(`${badgePrefix}${item.title}`)}</title>`,
        `      <link>${escapeXml(permalink)}</link>`,
        `      <guid isPermaLink="false">${escapeXml(`${item.id}:${params.locale}`)}</guid>`,
        `      <pubDate>${escapeXml(toRfc2822Date(item.publishedAt, safeFallback))}</pubDate>`,
        categoryTags,
        `      <description>${escapeXml(htmlSummary)}</description>`,
        "    </item>",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");

  const foloFeedId = FOLO_FEED_IDS[params.locale];
  const foloChallengeXml =
    foloFeedId && FOLO_USER_ID
      ? [
          "    <follow_challenge>",
          `      <feedId>${escapeXml(foloFeedId)}</feedId>`,
          `      <userId>${escapeXml(FOLO_USER_ID)}</userId>`,
          "    </follow_challenge>",
        ].join("\n")
      : "";

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${escapeXml(dict.meta.siteTitle)}</title>`,
    `    <link>${escapeXml(channelLink)}</link>`,
    `    <description>${escapeXml(dict.meta.siteDescription)}</description>`,
    `    <language>${escapeXml(HREFLANG_MAP[params.locale])}</language>`,
    `    <lastBuildDate>${escapeXml(lastBuildDate)}</lastBuildDate>`,
    "    <ttl>60</ttl>",
    `    <atom:link href="${escapeXml(feedUrl)}" rel="self" type="application/rss+xml" />`,
    foloChallengeXml,
    itemsXml,
    "  </channel>",
    "</rss>",
    "",
  ]
    .filter((segment) => segment !== "")
    .join("\n");
}
