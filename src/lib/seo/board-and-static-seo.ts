import {
  getSiteUrl,
  HREFLANG_MAP,
  LOCALES,
  type Locale,
} from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { getStaticOgImagePath } from "@/lib/og-renderer";
import { extractCanonicalSignalId } from "@/lib/utils";
import type { DailyOverview, SignalItem } from "@/types/signal";
import {
  buildAlternateOgLocales,
  buildPublisherOrganization,
  buildTwitterAttribution,
  isIndexableSignalDetail,
  resolveGoogleVerification,
  resolveItemListSignalUrl,
  toIsoDateTime,
  type PageSeoMetadata,
} from "./types-and-helpers";

export interface BuildSeoParams {
  locale: Locale;
  dateKey: string;
  isArchiveRoute: boolean;
  overview: DailyOverview;
  items: SignalItem[];
  env?: Record<string, unknown> | null;
}

export function buildRadarMetadata({
  locale,
  dateKey,
  isArchiveRoute,
  overview,
  items,
  env,
}: BuildSeoParams): PageSeoMetadata {
  const dict = getDictionary(locale);
  const siteUrl = getSiteUrl(env);

  const canonicalPath = isArchiveRoute
    ? `/${locale}/daily/${dateKey}`
    : `/${locale}`;
  const ogImageUrl = `${siteUrl}${getStaticOgImagePath(locale)}`;

  const title = isArchiveRoute
    ? dict.meta.dailyTitle(dateKey, items[0]?.title, items.length)
    : dict.meta.siteTitle;

  const description = isArchiveRoute
    ? dict.meta.dailyDescription(dateKey, overview.summaryNote, items.length)
    : dict.meta.siteDescription;

  const languages: Record<string, string> = {};
  for (const loc of LOCALES) {
    const hreflang = HREFLANG_MAP[loc];
    languages[hreflang] = isArchiveRoute
      ? `${siteUrl}/${loc}/daily/${dateKey}`
      : `${siteUrl}/${loc}`;
  }
  languages["x-default"] = isArchiveRoute
    ? `${siteUrl}/en/daily/${dateKey}`
    : `${siteUrl}/en`;

  return {
    metadataBase: new URL(siteUrl),
    title,
    description,
    alternates: {
      canonical: `${siteUrl}${canonicalPath}`,
      languages,
      types: {
        "application/rss+xml": `${siteUrl}/${locale}/feed.xml`,
      },
    },
    openGraph: {
      title,
      description,
      url: `${siteUrl}${canonicalPath}`,
      siteName: "AI Founder Radar",
      locale: HREFLANG_MAP[locale].replace("-", "_"),
      alternateLocales: buildAlternateOgLocales(locale),
      type: "website",
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [ogImageUrl],
      ...buildTwitterAttribution(env),
    },
    robots: {
      index: true,
      follow: true,
    },
    ...resolveGoogleVerification(env),
  };
}

export function buildRadarJsonLd({
  locale,
  dateKey,
  isArchiveRoute,
  overview,
  items,
  env,
}: BuildSeoParams) {
  const dict = getDictionary(locale);
  const siteUrl = getSiteUrl(env);
  const pageUrl = isArchiveRoute
    ? `${siteUrl}/${locale}/daily/${dateKey}`
    : `${siteUrl}/${locale}`;

  const indexableListItems = items.filter(
    (item) =>
      !extractCanonicalSignalId(item.id) || isIndexableSignalDetail(item)
  );

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${siteUrl}/#website`,
        url: siteUrl,
        name: "AI Founder Radar",
        description: dict.meta.siteDescription,
        inLanguage: HREFLANG_MAP[locale],
        publisher: buildPublisherOrganization(siteUrl, env, locale),
        potentialAction: {
          "@type": "SearchAction",
          target: {
            "@type": "EntryPoint",
            urlTemplate: `${siteUrl}/${locale}?q={search_term_string}`,
          },
          "query-input": "required name=search_term_string",
        },
      },
      {
        "@type": "CollectionPage",
        "@id": `${pageUrl}#webpage`,
        url: pageUrl,
        name: isArchiveRoute
          ? dict.meta.dailyTitle(dateKey, items[0]?.title, items.length)
          : dict.meta.siteTitle,
        description: overview.summaryNote || dict.meta.siteDescription,
        datePublished: toIsoDateTime(undefined, dateKey),
        ...(overview.updatedAt
          ? { dateModified: toIsoDateTime(overview.updatedAt, dateKey) }
          : {}),
        inLanguage: HREFLANG_MAP[locale],
        isPartOf: { "@id": `${siteUrl}/#website` },
        ...(isArchiveRoute
          ? { breadcrumb: { "@id": `${pageUrl}#breadcrumb` } }
          : {}),
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: indexableListItems.length,
          itemListElement: indexableListItems.map((item, idx) => ({
            "@type": "ListItem",
            position: idx + 1,
            name: item.title,
            url: resolveItemListSignalUrl(siteUrl, locale, pageUrl, item),
          })),
        },
      },
      ...(isArchiveRoute
        ? [
            {
              "@type": "BreadcrumbList",
              "@id": `${pageUrl}#breadcrumb`,
              itemListElement: [
                {
                  "@type": "ListItem",
                  position: 1,
                  name: dict.hub.breadcrumbHome,
                  item: `${siteUrl}/${locale}`,
                },
                {
                  "@type": "ListItem",
                  position: 2,
                  name: dict.signalDetail.breadcrumbDaily(dateKey),
                  item: pageUrl,
                },
              ],
            },
          ]
        : []),
    ],
  };
}

export interface BuildStaticDocSeoParams {
  locale: Locale;
  page: "about" | "privacy" | "submit";
  title: string;
  description: string;
  breadcrumbLabel: string;
  env?: Record<string, unknown> | null;
}

export function buildStaticDocMetadata({
  locale,
  page,
  title,
  description,
  env,
}: BuildStaticDocSeoParams): PageSeoMetadata {
  const siteUrl = getSiteUrl(env);
  const canonicalPath = `/${locale}/${page}`;
  const ogImageUrl = `${siteUrl}${getStaticOgImagePath(locale)}`;

  const languages: Record<string, string> = {};
  for (const loc of LOCALES) {
    languages[HREFLANG_MAP[loc]] = `${siteUrl}/${loc}/${page}`;
  }
  languages["x-default"] = `${siteUrl}/en/${page}`;

  return {
    metadataBase: new URL(siteUrl),
    title,
    description,
    alternates: {
      canonical: `${siteUrl}${canonicalPath}`,
      languages,
      types: {
        "application/rss+xml": `${siteUrl}/${locale}/feed.xml`,
      },
    },
    openGraph: {
      title,
      description,
      url: `${siteUrl}${canonicalPath}`,
      siteName: "AI Founder Radar",
      locale: HREFLANG_MAP[locale].replace("-", "_"),
      alternateLocales: buildAlternateOgLocales(locale),
      type: "website",
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [ogImageUrl],
      ...buildTwitterAttribution(env),
    },
    robots: {
      index: true,
      follow: true,
    },
    ...resolveGoogleVerification(env),
  };
}

export function buildStaticDocJsonLd({
  locale,
  page,
  title,
  description,
  breadcrumbLabel,
  env,
}: BuildStaticDocSeoParams) {
  const dict = getDictionary(locale);
  const siteUrl = getSiteUrl(env);
  const homeUrl = `${siteUrl}/${locale}`;
  const pageUrl = `${siteUrl}/${locale}/${page}`;

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${siteUrl}/#website`,
        url: siteUrl,
        name: "AI Founder Radar",
        description: dict.meta.siteDescription,
        inLanguage: HREFLANG_MAP[locale],
        publisher: buildPublisherOrganization(siteUrl, env, locale),
      },
      {
        "@type": "BreadcrumbList",
        "@id": `${pageUrl}#breadcrumb`,
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: dict.hub.breadcrumbHome,
            item: homeUrl,
          },
          {
            "@type": "ListItem",
            position: 2,
            name: breadcrumbLabel,
            item: pageUrl,
          },
        ],
      },
      {
        "@type": page === "about" ? "AboutPage" : "WebPage",
        "@id": `${pageUrl}#webpage`,
        url: pageUrl,
        name: title,
        description,
        inLanguage: HREFLANG_MAP[locale],
        isPartOf: { "@id": `${siteUrl}/#website` },
        breadcrumb: { "@id": `${pageUrl}#breadcrumb` },
        ...(page === "about"
          ? { mainEntity: { "@id": `${siteUrl}/#organization` } }
          : {}),
      },
    ],
  };
}
