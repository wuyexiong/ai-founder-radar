import type { Metadata } from "next";
import {
  getSiteUrl,
  HREFLANG_MAP,
  LOCALES,
  type Locale,
} from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import {
  buildSignalSeoSlug,
  extractCanonicalSignalId,
  toSafeHttpUrl,
} from "@/lib/utils";
import { getConfiguredXHandle } from "@/lib/x-share";
import type { DailyOverview, SignalItem } from "@/types/signal";

function buildTwitterAttribution(): { site?: string; creator?: string } {
  const handle = getConfiguredXHandle();
  if (!handle) return {};
  const tag = `@${handle}`;
  return { site: tag, creator: tag };
}

interface BuildSeoParams {
  locale: Locale;
  dateKey: string;
  isArchiveRoute: boolean;
  overview: DailyOverview;
  items: SignalItem[];
}

export function buildRadarMetadata({
  locale,
  dateKey,
  isArchiveRoute,
  overview,
  items,
}: BuildSeoParams): Metadata {
  const dict = getDictionary(locale);
  const siteUrl = getSiteUrl();

  const canonicalPath = isArchiveRoute
    ? `/${locale}/daily/${dateKey}`
    : `/${locale}`;
  const ogImagePath = isArchiveRoute
    ? `/og/${locale}/daily/${dateKey}`
    : `/og/${locale}`;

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
          url: ogImagePath,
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
      images: [ogImagePath],
      ...buildTwitterAttribution(),
    },
    robots: {
      index: true,
      follow: true,
    },
    ...(process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION?.trim()
      ? {
          verification: {
            google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION.trim(),
          },
        }
      : {}),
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
}: BuildSeoParams) {
  const dict = getDictionary(locale);
  const siteUrl = getSiteUrl();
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
        inLanguage: HREFLANG_MAP[locale],
        isPartOf: { "@id": `${siteUrl}/#website` },
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: items.length,
          itemListElement: items.map((item, idx) => ({
            "@type": "ListItem",
            position: idx + 1,
            name: item.title,
            description: `${item.whatItIs} ${item.businessSignal}`,
            url: resolveItemListSignalUrl(siteUrl, locale, pageUrl, item),
          })),
        },
      },
    ],
  };
}

export interface SignalFaqEntry {
  question: string;
  answer: string;
}

export function buildSignalFaqEntries(
  locale: Locale,
  item: SignalItem
): SignalFaqEntry[] {
  const title = item.title.trim();
  const badge = item.metricsBadge.trim();

  if (locale === "zh") {
    const q1 =
      item.category === "pain_point"
        ? `「${title}」反映了海外哪类用户的什么真实痛点？`
        : item.category === "ai_trend"
          ? `「${title}」是什么项目，核心解决什么技术或业务问题？`
          : `「${title}」是什么产品，主要解决什么具体痛点？`;
    const q2 =
      item.category === "pain_point"
        ? "该需求的真实付费意愿与市场商业信号有多强？"
        : item.category === "ai_trend"
          ? `该开源 / AI 项目的增长数据（${badge || "商业热度"}）与变现潜力如何？`
          : `它是如何赚钱变现的（${badge || "定价与获客模型"}）？`;
    const q3 =
      item.category === "pain_point"
        ? "独立开发者如何针对该痛点快速切入做 MVP 破局？"
        : "独立开发者与一人公司如何复刻或借势切入这个细分机会？";

    return [
      { question: q1, answer: item.whatItIs },
      { question: q2, answer: item.businessSignal },
      { question: q3, answer: item.indieTakeaway },
    ];
  }

  if (locale === "zh-TW") {
    const q1 =
      item.category === "pain_point"
        ? `「${title}」反映了海外哪類使用者的什麼真實痛點？`
        : item.category === "ai_trend"
          ? `「${title}」是什麼專案，核心解決什麼技術或業務問題？`
          : `「${title}」是什麼產品，主要解決什麼具體痛點？`;
    const q2 =
      item.category === "pain_point"
        ? "該需求的真實付費意願與市場商業信號有多強？"
        : item.category === "ai_trend"
          ? `該開源 / AI 專案的成長數據（${badge || "商業熱度"}）與變現潛力如何？`
          : `它是如何賺錢變現的（${badge || "定價與獲客模型"}）？`;
    const q3 =
      item.category === "pain_point"
        ? "獨立開發者如何針對該痛點快速切入打造 MVP？"
        : "獨立開發者與一人公司如何複製或切入這個細分商機？";

    return [
      { question: q1, answer: item.whatItIs },
      { question: q2, answer: item.businessSignal },
      { question: q3, answer: item.indieTakeaway },
    ];
  }

  if (locale === "ja") {
    const q1 =
      item.category === "pain_point"
        ? `「${title}」では、どのような顧客課題・不満が指摘されていますか？`
        : item.category === "ai_trend"
          ? `「${title}」とはどのようなOSS・AI技術で、何を解決しますか？`
          : `「${title}」とはどのようなプロダクトで、誰の課題を解決していますか？`;
    const q2 =
      item.category === "pain_point"
        ? "この課題に対する課金意欲や市場ニーズの強さはどの程度ですか？"
        : item.category === "ai_trend"
          ? `注目指標（${badge || "トラクション"}）と商用マネタイズの可能性は？`
          : `どのような価格設計・収益モデル（${badge || "MRR・集客導線"}）でマネタイズしていますか？`;
    const q3 =
      item.category === "pain_point"
        ? "個人開発者がこのニーズに対して最小構成（MVP）で参入する切り口は？"
        : "個人開発者がこのビジネスモデルを再現・応用するための戦略は？";

    return [
      { question: q1, answer: item.whatItIs },
      { question: q2, answer: item.businessSignal },
      { question: q3, answer: item.indieTakeaway },
    ];
  }

  // English (strictly ASCII/Latin — zero CJK)
  const q1 =
    item.category === "pain_point"
      ? `What specific buyer pain point is highlighted in "${title}"?`
      : item.category === "ai_trend"
        ? `What does "${title}" do and what technical workflow does it solve?`
        : `What is "${title}" and what problem does it solve?`;
  const q2 =
    item.category === "pain_point"
      ? "How strong is the willingness to pay and validated market demand?"
      : item.category === "ai_trend"
        ? `What is the current traction (${badge || "growth signal"}) and commercialization model?`
        : `How does it make money (${badge || "pricing, MRR & acquisition"})?`;
  const q3 =
    item.category === "pain_point"
      ? "How can an indie developer ship a focused MVP wedge for this demand?"
      : "How can solo founders replicate or adapt this Micro-SaaS playbook?";

  return [
    { question: q1, answer: item.whatItIs },
    { question: q2, answer: item.businessSignal },
    { question: q3, answer: item.indieTakeaway },
  ];
}

export interface BuildSignalDetailSeoParams {
  locale: Locale;
  item: SignalItem;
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
}: BuildSignalDetailSeoParams): Metadata {
  const siteUrl = getSiteUrl();
  const slug = resolveCanonicalSignalSlug(item);
  const encodedSlug = encodeURIComponent(slug);
  const canonicalPath = `/${locale}/signal/${encodedSlug}`;
  const ogImagePath = `/og/${locale}/signal/${encodedSlug}`;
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
          url: ogImagePath,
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
      images: [ogImagePath],
      ...buildTwitterAttribution(),
    },
    robots: {
      index: true,
      follow: true,
    },
    ...(process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION?.trim()
      ? {
          verification: {
            google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION.trim(),
          },
        }
      : {}),
  };
}

export function buildSignalDetailJsonLd({
  locale,
  item,
}: BuildSignalDetailSeoParams) {
  const dict = getDictionary(locale);
  const siteUrl = getSiteUrl();
  const slug = resolveCanonicalSignalSlug(item);
  const encodedSlug = encodeURIComponent(slug);
  const homeUrl = `${siteUrl}/${locale}`;
  const dailyUrl = `${siteUrl}/${locale}/daily/${item.dateKey}`;
  const pageUrl = `${siteUrl}/${locale}/signal/${encodedSlug}`;

  const externalUrls = [item.productUrl, item.discussionUrl, item.sourceUrl]
    .map((u) => toSafeHttpUrl(u))
    .filter((u) => u !== "#");
  const uniqueSameAs = Array.from(new Set(externalUrls));
  const faqEntries = buildSignalFaqEntries(locale, item);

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
        datePublished: item.dateKey,
        dateModified: item.dateKey,
        inLanguage: HREFLANG_MAP[locale],
        isPartOf: { "@id": `${siteUrl}/#website` },
        breadcrumb: { "@id": `${pageUrl}#breadcrumb` },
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
}: BuildHubSeoParams): Metadata {
  const siteUrl = getSiteUrl();
  const canonicalPath = `/${locale}/${kind}/${slug}`;
  const ogImagePath = `/og/${locale}/${kind}/${slug}`;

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
          url: ogImagePath,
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
      images: [ogImagePath],
      ...buildTwitterAttribution(),
    },
    robots: {
      index: items.length > 0,
      follow: true,
    },
    ...(process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION?.trim()
      ? {
          verification: {
            google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION.trim(),
          },
        }
      : {}),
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
}: BuildHubSeoParams) {
  const dict = getDictionary(locale);
  const siteUrl = getSiteUrl();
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
            description: `${item.whatItIs} ${item.businessSignal}`,
            url: resolveItemListSignalUrl(siteUrl, locale, pageUrl, item),
          })),
        },
      },
    ],
  };
}

export interface BuildStaticDocSeoParams {
  locale: Locale;
  page: "about" | "privacy";
  title: string;
  description: string;
  breadcrumbLabel: string;
}

export function buildStaticDocMetadata({
  locale,
  page,
  title,
  description,
}: BuildStaticDocSeoParams): Metadata {
  const siteUrl = getSiteUrl();
  const canonicalPath = `/${locale}/${page}`;
  const ogImagePath = `/og/${locale}/${page}`;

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
          url: ogImagePath,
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
      images: [ogImagePath],
      ...buildTwitterAttribution(),
    },
    robots: {
      index: true,
      follow: true,
    },
    ...(process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION?.trim()
      ? {
          verification: {
            google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION.trim(),
          },
        }
      : {}),
  };
}

export function buildStaticDocJsonLd({
  locale,
  page,
  title,
  description,
  breadcrumbLabel,
}: BuildStaticDocSeoParams) {
  const dict = getDictionary(locale);
  const siteUrl = getSiteUrl();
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
