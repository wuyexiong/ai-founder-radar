import { resolveEnvString } from "@/db/d1";
import {
  getSiteUrl,
  HREFLANG_MAP,
  LOCALES,
  type Locale,
} from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { getStaticOgImagePath } from "@/lib/og-renderer";
import type { HydratedWeeklyRevenueReport } from "@/lib/revenue-report";
import { getWeeklyReportCopy } from "@/i18n/weekly-report-copy";
import {
  buildEnrichedSignalFaqEntries,
  extractSignalEntityName,
  type SignalBenchmarkStats,
  type SignalFaqItem,
} from "@/lib/signal-intel";
import {
  buildSignalSeoSlug,
  extractCanonicalSignalId,
  toSafeHttpUrl,
} from "@/lib/utils";
import { getConfiguredXHandle } from "@/lib/x-handle";
import type {
  DailyOverview,
  ResolvedSignalDossier,
  SignalItem,
} from "@/types/signal";

export interface PageSeoMetadata {
  metadataBase: URL;
  title: string;
  description: string;
  alternates: {
    canonical: string;
    languages: Record<string, string>;
    types: Record<string, string>;
  };
  openGraph: {
    title: string;
    description: string;
    url: string;
    siteName: string;
    locale: string;
    type: "website" | "article";
    images: Array<{
      url: string;
      width: number;
      height: number;
      alt: string;
    }>;
  };
  twitter: {
    card: "summary_large_image";
    title: string;
    description: string;
    images: string[];
    site?: string;
    creator?: string;
  };
  robots: {
    index: boolean;
    follow: boolean;
  };
  verification?: {
    google: string;
  };
}

function buildTwitterAttribution(env?: Record<string, unknown> | null): {
  site?: string;
  creator?: string;
} {
  const handle = getConfiguredXHandle(env);
  if (!handle) return {};
  const tag = `@${handle}`;
  return { site: tag, creator: tag };
}

function resolveGoogleVerification(
  env?: Record<string, unknown> | null
): { verification: { google: string } } | Record<string, never> {
  const google =
    resolveEnvString(env, "PUBLIC_GOOGLE_SITE_VERIFICATION") ||
    resolveEnvString(env, "NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION");
  return google ? { verification: { google } } : {};
}

export function buildPublisherOrganization(
  siteUrl: string,
  env?: Record<string, unknown> | null
) {
  const handle = getConfiguredXHandle(env);
  const sameAs = [
    "https://github.com/wuyexiong/ai-founder-radar",
    ...(handle ? [`https://x.com/${handle}`] : []),
  ];
  return {
    "@type": "Organization",
    "@id": `${siteUrl}/#organization`,
    name: "AI Founder Radar",
    url: siteUrl,
    logo: {
      "@type": "ImageObject",
      url: `${siteUrl}/icon.svg`,
    },
    sameAs,
  };
}

interface BuildSeoParams {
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

function resolveItemListSignalUrl(
  siteUrl: string,
  locale: Locale,
  pageUrl: string,
  item: SignalItem
): string {
  if (extractCanonicalSignalId(item.id)) {
    const slug =
      item.slug ||
      buildSignalSeoSlug({
        id: item.id,
        titleOrig: item.titleOrig,
        title: item.title,
        metricsBadge: item.metricsBadge,
      });
    return `${siteUrl}/${locale}/signal/${encodeURIComponent(slug)}`;
  }
  const safeUrl = toSafeHttpUrl(item.sourceUrl);
  return safeUrl === "#" ? pageUrl : safeUrl;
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
        publisher: buildPublisherOrganization(siteUrl, env),
      },
      {
        "@type": "CollectionPage",
        "@id": `${pageUrl}#webpage`,
        url: pageUrl,
        name: isArchiveRoute
          ? dict.meta.dailyTitle(dateKey, items[0]?.title, items.length)
          : dict.meta.siteTitle,
        description: overview.summaryNote || dict.meta.siteDescription,
        datePublished: dateKey,
        ...(overview.updatedAt ? { dateModified: overview.updatedAt } : {}),
        inLanguage: HREFLANG_MAP[locale],
        isPartOf: { "@id": `${siteUrl}/#website` },
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: items.length,
          itemListElement: items.map((item, idx) => ({
            "@type": "ListItem",
            position: idx + 1,
            name: item.title,
            url: resolveItemListSignalUrl(siteUrl, locale, pageUrl, item),
          })),
        },
      },
    ],
  };
}

export type SignalFaqEntry = SignalFaqItem;

export function buildSignalFaqEntries(
  locale: Locale,
  item: SignalItem,
  benchmark?: SignalBenchmarkStats,
  dossier?: ResolvedSignalDossier | null
): SignalFaqEntry[] {
  return buildEnrichedSignalFaqEntries(locale, item, benchmark, dossier);
}

export interface BuildSignalDetailSeoParams {
  locale: Locale;
  item: SignalItem;
  benchmark?: SignalBenchmarkStats;
  dossier?: ResolvedSignalDossier | null;
  env?: Record<string, unknown> | null;
}

function resolveCanonicalSignalSlug(item: SignalItem): string {
  return (
    item.slug ||
    buildSignalSeoSlug({
      id: item.id,
      titleOrig: item.titleOrig,
      title: item.title,
      metricsBadge: item.metricsBadge,
    })
  );
}

export function buildSignalDetailMetadata({
  locale,
  item,
  env,
}: BuildSignalDetailSeoParams): PageSeoMetadata {
  const siteUrl = getSiteUrl(env);
  const slug = resolveCanonicalSignalSlug(item);
  const encodedSlug = encodeURIComponent(slug);
  const canonicalPath = `/${locale}/signal/${encodedSlug}`;
  const ogImageUrl = `${siteUrl}${getStaticOgImagePath(locale)}`;
  const badgePrefix = item.metricsBadge.trim()
    ? `[${item.metricsBadge.trim()}] `
    : "";
  const title = `${badgePrefix}${item.title} | AI Founder Radar`;
  const description = [item.whatItIs, item.businessSignal, item.indieTakeaway]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(" ")
    .slice(0, 260);

  const languages: Record<string, string> = {};
  for (const loc of LOCALES) {
    languages[HREFLANG_MAP[loc]] = `${siteUrl}/${loc}/signal/${encodedSlug}`;
  }
  languages["x-default"] = `${siteUrl}/en/signal/${encodedSlug}`;

  return {
    metadataBase: new URL(siteUrl),
    title,
    description,
    alternates: {
      canonical: `${siteUrl}${canonicalPath}`,
      languages,
      types: {
        "application/rss+xml": `${siteUrl}/${locale}/feed.xml`,
        "text/markdown": `${siteUrl}${canonicalPath}.md`,
      },
    },
    openGraph: {
      title,
      description,
      url: `${siteUrl}${canonicalPath}`,
      siteName: "AI Founder Radar",
      locale: HREFLANG_MAP[locale].replace("-", "_"),
      type: "article",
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

export function buildSignalDetailJsonLd({
  locale,
  item,
  benchmark,
  dossier,
  env,
}: BuildSignalDetailSeoParams) {
  const dict = getDictionary(locale);
  const siteUrl = getSiteUrl(env);
  const slug = resolveCanonicalSignalSlug(item);
  const encodedSlug = encodeURIComponent(slug);
  const homeUrl = `${siteUrl}/${locale}`;
  const dailyUrl = `${siteUrl}/${locale}/daily/${item.dateKey}`;
  const pageUrl = `${siteUrl}/${locale}/signal/${encodedSlug}`;
  const ogImageUrl = `${siteUrl}${getStaticOgImagePath(locale)}`;

  const safeProductUrl = toSafeHttpUrl(item.productUrl);
  const externalUrls = [item.productUrl, item.discussionUrl, item.sourceUrl]
    .map((u) => toSafeHttpUrl(u))
    .filter((u) => u !== "#");
  const uniqueSameAs = Array.from(new Set(externalUrls));
  const faqEntries = buildSignalFaqEntries(locale, item, benchmark, dossier);
  const entityName = extractSignalEntityName(item, locale);
  const isSoftwareEntity =
    item.category === "revenue" || item.category === "launch";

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
        publisher: buildPublisherOrganization(siteUrl, env),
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
            name: dict.signalDetail.breadcrumbDaily(item.dateKey),
            item: dailyUrl,
          },
          {
            "@type": "ListItem",
            position: 3,
            name: item.title,
            item: pageUrl,
          },
        ],
      },
      {
        "@type": "Article",
        "@id": `${pageUrl}#article`,
        url: pageUrl,
        mainEntityOfPage: pageUrl,
        headline: item.title,
        description: `${item.whatItIs} ${item.businessSignal}`,
        image: ogImageUrl,
        datePublished: item.dateKey,
        dateModified: item.dateKey,
        inLanguage: HREFLANG_MAP[locale],
        author: { "@id": `${siteUrl}/#organization` },
        publisher: { "@id": `${siteUrl}/#organization` },
        isPartOf: { "@id": `${siteUrl}/#website` },
        breadcrumb: { "@id": `${pageUrl}#breadcrumb` },
        ...(isSoftwareEntity
          ? {
              about: {
                "@type": "SoftwareApplication",
                name: entityName,
                applicationCategory:
                  item.sourcePlatform === "appstore"
                    ? "MobileApplication"
                    : "BusinessApplication",
                operatingSystem:
                  item.sourcePlatform === "appstore" ? "iOS" : "Web",
                ...(safeProductUrl !== "#" ? { url: safeProductUrl } : {}),
              },
            }
          : {}),
        ...(uniqueSameAs.length > 0 ? { sameAs: uniqueSameAs } : {}),
      },
      {
        "@type": "FAQPage",
        "@id": `${pageUrl}#faq`,
        url: pageUrl,
        inLanguage: HREFLANG_MAP[locale],
        isPartOf: { "@id": `${siteUrl}/#website` },
        mainEntity: faqEntries.map((entry) => ({
          "@type": "Question",
          name: entry.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: entry.answer,
          },
        })),
      },
    ],
  };
}

export interface BuildHubSeoParams {
  locale: Locale;
  kind: "topic" | "source";
  slug: string;
  seoTitle: string;
  h1: string;
  description: string;
  breadcrumbLabel: string;
  latestDateKey: string;
  items: SignalItem[];
  env?: Record<string, unknown> | null;
}

function formatLocalizedHubDescription(
  locale: Locale,
  description: string,
  count: number,
  topHeadline?: string
): string {
  if (count <= 0 || !topHeadline) return description;
  switch (locale) {
    case "zh":
      return `${description}（累计收录 ${count} 条商业信号 · 最新：${topHeadline}）`;
    case "zh-TW":
      return `${description}（累計收錄 ${count} 則商業信號 · 最新：${topHeadline}）`;
    case "ja":
      return `${description}（厳選 ${count} 件 · 最新：${topHeadline}）`;
    default:
      return `${description} (${count} curated signals — Latest: ${topHeadline})`;
  }
}

export function buildHubMetadata({
  locale,
  kind,
  slug,
  seoTitle,
  description,
  items,
  env,
}: BuildHubSeoParams): PageSeoMetadata {
  const siteUrl = getSiteUrl(env);
  const canonicalPath = `/${locale}/${kind}/${slug}`;
  const ogImageUrl = `${siteUrl}${getStaticOgImagePath(locale)}`;

  const richDescription = formatLocalizedHubDescription(
    locale,
    description,
    items.length,
    items[0]?.title
  );

  const languages: Record<string, string> = {};
  for (const loc of LOCALES) {
    languages[HREFLANG_MAP[loc]] = `${siteUrl}/${loc}/${kind}/${slug}`;
  }
  languages["x-default"] = `${siteUrl}/en/${kind}/${slug}`;

  return {
    metadataBase: new URL(siteUrl),
    title: seoTitle,
    description: richDescription,
    alternates: {
      canonical: `${siteUrl}${canonicalPath}`,
      languages,
      types: {
        "application/rss+xml": `${siteUrl}/${locale}/feed.xml`,
      },
    },
    openGraph: {
      title: seoTitle,
      description: richDescription,
      url: `${siteUrl}${canonicalPath}`,
      siteName: "AI Founder Radar",
      locale: HREFLANG_MAP[locale].replace("-", "_"),
      type: "website",
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: seoTitle,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: seoTitle,
      description: richDescription,
      images: [ogImageUrl],
      ...buildTwitterAttribution(env),
    },
    robots: {
      index: items.length > 0,
      follow: true,
    },
    ...resolveGoogleVerification(env),
  };
}

export function buildHubJsonLd({
  locale,
  kind,
  slug,
  seoTitle,
  h1,
  description,
  breadcrumbLabel,
  latestDateKey,
  items,
  env,
}: BuildHubSeoParams) {
  const dict = getDictionary(locale);
  const siteUrl = getSiteUrl(env);
  const homeUrl = `${siteUrl}/${locale}`;
  const pageUrl = `${siteUrl}/${locale}/${kind}/${slug}`;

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
        publisher: buildPublisherOrganization(siteUrl, env),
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
        "@type": "CollectionPage",
        "@id": `${pageUrl}#webpage`,
        url: pageUrl,
        name: h1 || seoTitle,
        description,
        dateModified: latestDateKey,
        inLanguage: HREFLANG_MAP[locale],
        isPartOf: { "@id": `${siteUrl}/#website` },
        breadcrumb: { "@id": `${pageUrl}#breadcrumb` },
        about: {
          "@type": "Thing",
          name: breadcrumbLabel,
        },
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: items.length,
          itemListElement: items.map((item, idx) => ({
            "@type": "ListItem",
            position: idx + 1,
            name: item.title,
            url: resolveItemListSignalUrl(siteUrl, locale, pageUrl, item),
          })),
        },
      },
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

export interface BuildWeeklyRevenueSeoParams {
  locale: Locale;
  report: HydratedWeeklyRevenueReport;
  isLatestLanding: boolean;
  env?: Record<string, unknown> | null;
}

export function buildWeeklyRevenueMetadata({
  locale,
  report,
  isLatestLanding,
  env,
}: BuildWeeklyRevenueSeoParams): PageSeoMetadata {
  const siteUrl = getSiteUrl(env);
  const copy = getWeeklyReportCopy(locale);
  const canonicalPath = isLatestLanding
    ? `/${locale}/reports/weekly-revenue`
    : `/${locale}/reports/weekly-revenue/${report.weekKey}`;
  const ogImageUrl = `${siteUrl}${getStaticOgImagePath(locale)}`;

  const title = isLatestLanding
    ? copy.seoTitleLatest(report.weekKey, report.summary.disclosedUsdCount)
    : copy.seoTitleArchive(report.weekKey, report.startDate, report.endDate);
  const description = report.editorial.headlineSummary.slice(0, 260);

  const languages: Record<string, string> = {};
  for (const loc of LOCALES) {
    languages[HREFLANG_MAP[loc]] = isLatestLanding
      ? `${siteUrl}/${loc}/reports/weekly-revenue`
      : `${siteUrl}/${loc}/reports/weekly-revenue/${report.weekKey}`;
  }
  languages["x-default"] = isLatestLanding
    ? `${siteUrl}/en/reports/weekly-revenue`
    : `${siteUrl}/en/reports/weekly-revenue/${report.weekKey}`;

  return {
    metadataBase: new URL(siteUrl),
    title,
    description,
    alternates: {
      canonical: `${siteUrl}${canonicalPath}`,
      languages,
      types: {
        "application/rss+xml": `${siteUrl}/${locale}/feed.xml`,
        "text/markdown": `${siteUrl}${canonicalPath}.md`,
      },
    },
    openGraph: {
      title,
      description,
      url: `${siteUrl}${canonicalPath}`,
      siteName: "AI Founder Radar",
      locale: HREFLANG_MAP[locale].replace("-", "_"),
      type: "article",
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

export function buildWeeklyRevenueJsonLd({
  locale,
  report,
  isLatestLanding,
  env,
}: BuildWeeklyRevenueSeoParams) {
  const dict = getDictionary(locale);
  const copy = getWeeklyReportCopy(locale);
  const siteUrl = getSiteUrl(env);
  const homeUrl = `${siteUrl}/${locale}`;
  const landingUrl = `${siteUrl}/${locale}/reports/weekly-revenue`;
  const pageUrl = isLatestLanding
    ? landingUrl
    : `${landingUrl}/${report.weekKey}`;
  const ogImageUrl = `${siteUrl}${getStaticOgImagePath(locale)}`;
  const publisher = buildPublisherOrganization(siteUrl, env);

  const breadcrumbItems = isLatestLanding
    ? [
        {
          "@type": "ListItem",
          position: 1,
          name: copy.breadcrumbHome,
          item: homeUrl,
        },
        {
          "@type": "ListItem",
          position: 2,
          name: copy.breadcrumbReports,
          item: landingUrl,
        },
      ]
    : [
        {
          "@type": "ListItem",
          position: 1,
          name: copy.breadcrumbHome,
          item: homeUrl,
        },
        {
          "@type": "ListItem",
          position: 2,
          name: copy.breadcrumbReports,
          item: landingUrl,
        },
        {
          "@type": "ListItem",
          position: 3,
          name: report.weekKey,
          item: pageUrl,
        },
      ];

  const topListItems = (
    report.indieEntries.length > 0 ? report.indieEntries : report.allEntries
  )
    .slice(0, 15)
    .map((entry, idx) => {
      const slug =
        entry.signal.slug ||
        buildSignalSeoSlug({
          id: entry.signal.id,
          titleOrig: entry.signal.titleOrig,
          title: entry.signal.title,
          metricsBadge: entry.signal.metricsBadge,
        });
      return {
        "@type": "ListItem",
        position: idx + 1,
        name: `${entry.signal.title} (${entry.signal.metricsBadge})`,
        url: `${siteUrl}/${locale}/signal/${encodeURIComponent(slug)}`,
      };
    });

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
        publisher,
      },
      {
        "@type": "BreadcrumbList",
        "@id": `${pageUrl}#breadcrumb`,
        itemListElement: breadcrumbItems,
      },
      {
        "@type": "Report",
        "@id": `${pageUrl}#report`,
        name: copy.h1(report.weekKey),
        headline: copy.h1(report.weekKey),
        description: report.editorial.headlineSummary,
        url: pageUrl,
        inLanguage: HREFLANG_MAP[locale],
        datePublished: `${report.endDate}T23:59:00Z`,
        dateModified: report.updatedAt || `${report.endDate}T23:59:00Z`,
        image: ogImageUrl,
        author: publisher,
        publisher,
        isPartOf: { "@id": `${siteUrl}/#website` },
      },
      {
        "@type": "Dataset",
        "@id": `${pageUrl}#dataset`,
        name: `${copy.h1(report.weekKey)} Dataset`,
        description: report.editorial.headlineSummary,
        url: pageUrl,
        inLanguage: HREFLANG_MAP[locale],
        temporalCoverage: `${report.startDate}/${report.endDate}`,
        measurementTechnique:
          "Stripe-verified 30-day revenue (TrustMRR), listing P&L/TTM/ARR normalized monthly (Acquire.com), and founder-disclosed revenue milestones (IndieHackers, Reddit).",
        creator: publisher,
        distribution: [
          {
            "@type": "DataDownload",
            encodingFormat: "text/markdown",
            contentUrl: `${pageUrl}.md`,
          },
        ],
      },
      {
        "@type": "ItemList",
        "@id": `${pageUrl}#leaderboard`,
        name: copy.leaderboardHeading,
        numberOfItems: topListItems.length,
        itemListOrder: "https://schema.org/ItemListOrderDescending",
        itemListElement: topListItems,
      },
      ...(report.editorial.faqs.length > 0
        ? [
            {
              "@type": "FAQPage",
              "@id": `${pageUrl}#faq`,
              mainEntity: report.editorial.faqs.map((f) => ({
                "@type": "Question",
                name: f.question,
                acceptedAnswer: {
                  "@type": "Answer",
                  text: f.answer,
                },
              })),
            },
          ]
        : []),
    ],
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
        publisher: buildPublisherOrganization(siteUrl, env),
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
      },
    ],
  };
}
