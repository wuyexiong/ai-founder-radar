import {
  getSiteUrl,
  HREFLANG_MAP,
  LOCALES,
  type Locale,
} from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { getWeeklyReportCopy } from "@/i18n/weekly-report-copy";
import { getStaticOgImagePath } from "@/lib/og-renderer";
import type { HydratedWeeklyRevenueReport } from "@/lib/revenue-report";
import { getTopicCopy } from "@/lib/seo-taxonomy";
import { buildSignalSeoSlug } from "@/lib/utils";
import {
  buildAlternateOgLocales,
  buildPublisherOrganization,
  buildTwitterAttribution,
  filterLocaleSafeKeywords,
  isIndexableSignalDetail,
  resolveGoogleVerification,
  toIsoDateTime,
  trimMetaDescription,
  type PageSeoMetadata,
} from "./types-and-helpers";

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
  const description = trimMetaDescription(
    report.editorial.headlineSummary,
    locale === "en" ? 210 : 155
  );
  const publishedTime = `${report.endDate}T23:59:00.000Z`;
  const modifiedTime = toIsoDateTime(report.updatedAt, report.endDate);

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
      alternateLocales: buildAlternateOgLocales(locale),
      type: "article",
      article: {
        publishedTime,
        modifiedTime,
        section: copy.breadcrumbReports,
        tags: filterLocaleSafeKeywords(
          locale,
          [
            report.weekKey,
            "Micro-SaaS",
            "Verified MRR",
            ...report.topicBreakdown
              .slice(0, 4)
              .map((t) => getTopicCopy(t.slug, locale).label),
          ],
          8
        ),
      },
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
  const publisher = buildPublisherOrganization(siteUrl, env, locale);
  const datasetName =
    locale === "zh"
      ? `${copy.h1(report.weekKey)} 数据集`
      : locale === "zh-TW"
        ? `${copy.h1(report.weekKey)} 資料集`
        : locale === "ja"
          ? `${copy.h1(report.weekKey)} データセット`
          : `${copy.h1(report.weekKey)} Dataset`;
  const measurementTechnique =
    locale === "zh"
      ? "综合 Stripe 实名验证 30 日流水（TrustMRR）、挂牌财报 TTM/ARR 折算月收（Acquire.com）以及创始人实名披露收入里程碑（Indie Hackers、Reddit）。"
      : locale === "zh-TW"
        ? "綜合 Stripe 實名驗證 30 日流水（TrustMRR）、掛牌財報 TTM/ARR 折算月收（Acquire.com）以及創辦人實名披露收入里程碑（Indie Hackers、Reddit）。"
        : locale === "ja"
          ? "Stripe検証済み30日売上（TrustMRR）、売却案件のTTM/ARR月次換算データ（Acquire.com）、および開発者公開収益マイルストーン（Indie Hackers・Reddit）を正規化集計。"
          : "Stripe-verified 30-day revenue (TrustMRR), listing P&L/TTM/ARR normalized monthly (Acquire.com), and founder-disclosed revenue milestones (IndieHackers, Reddit).";
  const datasetKeywords = filterLocaleSafeKeywords(
    locale,
    [
      "Micro-SaaS MRR",
      "Verified Indie Revenue",
      report.weekKey,
      ...report.topicBreakdown
        .slice(0, 5)
        .map((t) => getTopicCopy(t.slug, locale).label),
    ],
    8
  );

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

  const candidateEntries =
    report.indieEntries.length > 0 ? report.indieEntries : report.allEntries;
  const indexableReportEntries = candidateEntries.filter((entry) =>
    isIndexableSignalDetail(entry.signal)
  );
  const topListItems = indexableReportEntries.slice(0, 15).map((entry, idx) => {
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
        name: datasetName,
        description: report.editorial.headlineSummary,
        url: pageUrl,
        inLanguage: HREFLANG_MAP[locale],
        isAccessibleForFree: true,
        license: "https://creativecommons.org/licenses/by/4.0/",
        ...(datasetKeywords.length > 0
          ? { keywords: datasetKeywords }
          : {}),
        temporalCoverage: `${report.startDate}/${report.endDate}`,
        measurementTechnique,
        variableMeasured:
          locale === "zh"
            ? [
                "折算月经常性收入 (MRR USD)",
                "年化营收 (ARR / TTM USD)",
                "并购挂牌估值倍数 (Ask / ARR Multiple)",
                "披露净利润率 (%)",
              ]
            : locale === "zh-TW"
              ? [
                  "折算月經常性收入 (MRR USD)",
                  "年化營收 (ARR / TTM USD)",
                  "併購掛牌估值倍數 (Ask / ARR Multiple)",
                  "揭露淨利率 (%)",
                ]
              : locale === "ja"
                ? [
                    "推定月次経常収益 (MRR USD)",
                    "年間売上高 (ARR / TTM USD)",
                    "M&A売却評価倍率 (Ask / ARR Multiple)",
                    "開示純利益率 (%)",
                  ]
                : [
                    "Normalized Monthly Recurring Revenue (MRR USD)",
                    "Annual Recurring / TTM Revenue (ARR USD)",
                    "M&A Asking-to-ARR Valuation Multiple",
                    "Disclosed SaaS Net Profit Margin (%)",
                  ],
        creator: publisher,
        distribution: [
          {
            "@type": "DataDownload",
            encodingFormat: "text/markdown",
            contentUrl: `${pageUrl}.md`,
          },
        ],
      },
      ...(topListItems.length > 0
        ? [
            {
              "@type": "ItemList",
              "@id": `${pageUrl}#leaderboard`,
              name: copy.leaderboardHeading,
              numberOfItems: topListItems.length,
              itemListOrder: "https://schema.org/ItemListOrderDescending",
              itemListElement: topListItems,
            },
          ]
        : []),
      ...(report.editorial.faqs.length > 0
        ? [
            {
              "@type": "FAQPage",
              "@id": `${pageUrl}#faq`,
              url: pageUrl,
              inLanguage: HREFLANG_MAP[locale],
              isPartOf: { "@id": `${siteUrl}/#website` },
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
