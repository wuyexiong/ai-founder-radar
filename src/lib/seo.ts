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
  getTopicCopy,
  isValidTopicSlug,
  type TopicSlug,
} from "@/lib/seo-taxonomy";
import {
  buildEnrichedSignalFaqEntries,
  extractSignalEntityName,
  type SignalBenchmarkStats,
  type SignalFaqItem,
} from "@/lib/signal-intel";
import {
  buildSignalSeoSlug,
  extractCanonicalSignalId,
  INDEXABLE_SIGNAL_MIN_SCORE,
  toSafeHttpUrl,
} from "@/lib/utils";
import { getConfiguredXHandle } from "@/lib/x-handle";
import type {
  DailyOverview,
  ResolvedSignalDossier,
  SignalItem,
} from "@/types/signal";

export { INDEXABLE_SIGNAL_MIN_SCORE };

/**
 * Quality gate for Google/Bing indexation & Sitemap inclusion:
 * - Any signal backed by a deep LLM commercial dossier (`dossier.source === "llm"`) is always indexed;
 * - Otherwise, only high-conviction signals (`score >= 8.0`) are indexed, while thinner Layer-A
 *   daily items (`6.3–7.99`) render `noindex, follow` to preserve crawl budget and topical authority.
 */
export function isIndexableSignalDetail(
  item: { score: number },
  dossier?: { source?: string } | null
): boolean {
  if (dossier?.source === "llm") return true;
  return Number.isFinite(item.score) && item.score >= INDEXABLE_SIGNAL_MIN_SCORE;
}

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
    alternateLocales?: string[];
    type: "website" | "article";
    article?: {
      publishedTime?: string;
      modifiedTime?: string;
      section?: string;
      tags?: string[];
    };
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

const EN_CJK_GUARD_RE =
  /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\uff00-\uffef]/;

function buildAlternateOgLocales(locale: Locale): string[] {
  return LOCALES.filter((loc) => loc !== locale).map((loc) =>
    HREFLANG_MAP[loc].replace("-", "_")
  );
}

function toIsoDateTime(
  rawIsoOrDate: string | undefined | null,
  fallbackDateKey: string
): string {
  const candidate = rawIsoOrDate?.trim();
  if (candidate) {
    if (candidate.includes("T")) {
      const parsed = new Date(candidate);
      if (!Number.isNaN(parsed.getTime())) {
        return parsed.toISOString();
      }
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(candidate)) {
      return `${candidate}T00:00:00.000Z`;
    }
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(fallbackDateKey)) {
    return `${fallbackDateKey}T00:00:00.000Z`;
  }
  return fallbackDateKey;
}

function trimMetaDescription(raw: string, maxLength: number): string {
  const normalized = raw.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) return normalized;

  const slice = normalized.slice(0, maxLength);
  const minBoundary = Math.floor(maxLength * 0.62);

  // Prefer ending cleanly on a complete sentence boundary
  for (let i = slice.length - 1; i >= minBoundary; i -= 1) {
    const ch = slice[i]!;
    if ("。！？.!?".includes(ch)) {
      return slice.slice(0, i + 1).trim();
    }
  }

  // Fallback to clause or word boundary with ellipsis
  for (let i = slice.length - 1; i >= minBoundary; i -= 1) {
    const ch = slice[i]!;
    if ("，、,;·— ".includes(ch)) {
      return `${slice.slice(0, i).trimEnd()}…`;
    }
  }

  return `${slice.slice(0, maxLength - 1).trimEnd()}…`;
}

function filterLocaleSafeKeywords(
  locale: Locale,
  values: readonly (string | undefined | null)[],
  limit = 10
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const clean = String(raw ?? "")
      .replace(/^#/, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!clean) continue;
    if (locale === "en" && EN_CJK_GUARD_RE.test(clean)) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= limit) break;
  }
  return out;
}

function resolvePrimaryTopicSlug(
  item: SignalItem,
  benchmark?: SignalBenchmarkStats
): TopicSlug | null {
  if (benchmark?.primaryTopicSlug && isValidTopicSlug(benchmark.primaryTopicSlug)) {
    return benchmark.primaryTopicSlug;
  }
  for (const slug of item.topics ?? []) {
    if (isValidTopicSlug(slug)) return slug;
  }
  return null;
}

export function buildPublisherOrganization(
  siteUrl: string,
  env?: Record<string, unknown> | null,
  locale: Locale = "en"
) {
  const dict = getDictionary(locale);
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
    description: dict.meta.siteDescription,
    publishingPrinciples: `${siteUrl}/${locale}/about`,
    knowsAbout: [
      "Micro-SaaS",
      "Indie Hackers",
      "AI Startups",
      "Verified MRR Benchmarks",
      "Solo Founder Playbooks",
    ],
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

function measureSerpDisplayWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    width += EN_CJK_GUARD_RE.test(ch) ? 2 : 1;
  }
  return width;
}

function buildSignalDetailTitle(
  locale: Locale,
  item: SignalItem
): string {
  const badge = item.metricsBadge.trim();
  const badgePrefix = badge ? `[${badge}] ` : "";
  const baseHeadline = `${badgePrefix}${item.title.trim()}`;
  const displayWidth = measureSerpDisplayWidth(baseHeadline);

  // Append high-intent long-tail SEO modifier only when SERP visual width stays concise
  const modifier = (() => {
    if (locale === "zh") {
      if (displayWidth > 54 || /拆解|技术栈|复盘/.test(baseHeadline)) {
        return "";
      }
      if (item.category === "pain_point") return "海外痛点与切入拆解";
      if (item.category === "ai_trend") return "技术栈与独立开发拆解";
      return "营收、技术栈与拆解";
    }
    if (locale === "zh-TW") {
      if (displayWidth > 54 || /拆解|技術棧|復盤/.test(baseHeadline)) {
        return "";
      }
      if (item.category === "pain_point") return "海外痛點與切入拆解";
      if (item.category === "ai_trend") return "技術棧與獨立開發拆解";
      return "營收、技術棧與拆解";
    }
    if (locale === "ja") {
      if (displayWidth > 54 || /分析|技術スタック|分解/.test(baseHeadline)) {
        return "";
      }
      if (item.category === "pain_point") return "顧客課題・参入分析";
      if (item.category === "ai_trend") return "技術スタック・個人開発分析";
      return "収益・技術スタック分析";
    }
    if (
      displayWidth > 54 ||
      /tech\s+stack|playbook|teardown|breakdown/i.test(baseHeadline)
    ) {
      return "";
    }
    if (item.category === "pain_point") return "Buyer Pain & SaaS Opportunity";
    if (item.category === "ai_trend") return "Tech Stack & Solo Playbook";
    return "Revenue, Tech Stack & Playbook";
  })();

  const composed = modifier ? `${baseHeadline} — ${modifier}` : baseHeadline;
  return `${composed} | AI Founder Radar`;
}

function buildSignalDetailDescription(params: {
  locale: Locale;
  item: SignalItem;
  benchmark?: SignalBenchmarkStats;
  dossier?: ResolvedSignalDossier | null;
}): string {
  const { locale, item, benchmark, dossier } = params;
  const maxLen = locale === "en" ? 210 : 155;

  const techList = (dossier?.metrics.techStackConfirmed ?? [])
    .filter((t) => locale !== "en" || !EN_CJK_GUARD_RE.test(t))
    .slice(0, 3);
  const mvpWeeks = dossier?.metrics.mvpWeeks;

  let dossierMetaClause = "";
  if (dossier) {
    const bits: string[] = [];
    if (techList.length > 0) {
      bits.push(
        locale === "zh"
          ? `技术栈：${techList.join("/")}`
          : locale === "zh-TW"
            ? `技術棧：${techList.join("/")}`
            : locale === "ja"
              ? `技術スタック：${techList.join("/")}`
              : `Tech stack: ${techList.join(", ")}`
      );
    }
    if (mvpWeeks) {
      bits.push(
        locale === "zh" || locale === "zh-TW"
          ? `单人 MVP：${mvpWeeks}`
          : locale === "ja"
            ? `ソロMVP：${mvpWeeks}`
            : `Solo MVP: ${mvpWeeks}`
      );
    }
    if (benchmark) {
      bits.push(
        locale === "zh"
          ? `全库前 ${benchmark.topPercentile}%`
          : locale === "zh-TW"
            ? `全庫前 ${benchmark.topPercentile}%`
            : locale === "ja"
              ? `上位 ${benchmark.topPercentile}%`
              : `Top ${benchmark.topPercentile}%`
      );
    }
    if (bits.length > 0) {
      dossierMetaClause = bits.join(" · ");
    }
  }

  const leadProof =
    dossier?.source === "llm" && dossier.content.profitabilityVerdict
      ? dossier.content.profitabilityVerdict
      : item.businessSignal;

  const rawSegments = [
    item.whatItIs,
    leadProof,
    dossierMetaClause,
    item.indieTakeaway,
  ]
    .map((s) => s.trim())
    .filter((s) => Boolean(s) && (locale !== "en" || !EN_CJK_GUARD_RE.test(s)));

  return trimMetaDescription(rawSegments.join(" "), maxLen);
}

export function buildSignalDetailMetadata({
  locale,
  item,
  benchmark,
  dossier,
  env,
}: BuildSignalDetailSeoParams): PageSeoMetadata {
  const dict = getDictionary(locale);
  const siteUrl = getSiteUrl(env);
  const slug = resolveCanonicalSignalSlug(item);
  const encodedSlug = encodeURIComponent(slug);
  const canonicalPath = `/${locale}/signal/${encodedSlug}`;
  const ogImageUrl = `${siteUrl}${getStaticOgImagePath(locale)}`;
  const title = buildSignalDetailTitle(locale, item);
  const description = buildSignalDetailDescription({
    locale,
    item,
    benchmark,
    dossier,
  });

  const primaryTopicSlug = resolvePrimaryTopicSlug(item, benchmark);
  const primaryTopicLabel = primaryTopicSlug
    ? getTopicCopy(primaryTopicSlug, locale).label
    : null;
  const articleSection =
    primaryTopicLabel ||
    dict.card.categories[item.category] ||
    dict.card.categories.launch;
  const articleTags = filterLocaleSafeKeywords(
    locale,
    [
      ...(dossier?.metrics.techStackConfirmed ?? []),
      primaryTopicLabel,
      ...item.tags,
    ],
    8
  );
  const publishedTime = toIsoDateTime(item.publishedAt, item.dateKey);
  const modifiedTime = toIsoDateTime(
    dossier?.updatedAt || item.publishedAt,
    item.dateKey
  );

  const indexable = isIndexableSignalDetail(item, dossier);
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
        ...(indexable ? { "text/markdown": `${siteUrl}${canonicalPath}.md` } : {}),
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
        section: articleSection,
        ...(articleTags.length > 0 ? { tags: articleTags } : {}),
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
      index: indexable,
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

  const primaryTopicSlug = resolvePrimaryTopicSlug(item, benchmark);
  const primaryTopicCopy = primaryTopicSlug
    ? getTopicCopy(primaryTopicSlug, locale)
    : null;
  const primaryTopicUrl = primaryTopicSlug
    ? `${siteUrl}/${locale}/topic/${primaryTopicSlug}`
    : null;

  const safeProductUrl = toSafeHttpUrl(item.productUrl);
  const externalUrls = [item.productUrl, item.discussionUrl, item.sourceUrl]
    .map((u) => toSafeHttpUrl(u))
    .filter((u) => u !== "#");
  const uniqueSameAs = Array.from(new Set(externalUrls));
  const citationUrls = Array.from(
    new Set(
      [item.discussionUrl, item.sourceUrl]
        .map((u) => toSafeHttpUrl(u))
        .filter((u) => u !== "#")
    )
  );
  const faqEntries = buildSignalFaqEntries(locale, item, benchmark, dossier);
  const entityName = extractSignalEntityName(item, locale);
  const isSoftwareEntity =
    item.category === "revenue" ||
    item.category === "launch" ||
    item.category === "ai_trend";

  const confirmedTech = filterLocaleSafeKeywords(
    locale,
    dossier?.metrics.techStackConfirmed ?? [],
    6
  );
  const articleSection =
    primaryTopicCopy?.label ||
    dict.card.categories[item.category] ||
    dict.card.categories.launch;
  const articleKeywords = filterLocaleSafeKeywords(
    locale,
    [
      ...confirmedTech,
      primaryTopicCopy?.label,
      ...item.tags,
      item.sourcePlatform,
    ],
    10
  );
  const publishedIso = toIsoDateTime(item.publishedAt, item.dateKey);
  const modifiedIso = toIsoDateTime(
    dossier?.updatedAt || item.publishedAt,
    item.dateKey
  );
  const articleDescription = buildSignalDetailDescription({
    locale,
    item,
    benchmark,
    dossier,
  });

  // Align BreadcrumbList 1:1 with visible HTML breadcrumbs (`Home / Daily / [Primary Topic] / Signal`)
  const breadcrumbItems: Array<{
    "@type": "ListItem";
    position: number;
    name: string;
    item: string;
  }> = [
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
  ];
  if (primaryTopicCopy && primaryTopicUrl) {
    breadcrumbItems.push({
      "@type": "ListItem",
      position: 3,
      name: primaryTopicCopy.label,
      item: primaryTopicUrl,
    });
  }
  breadcrumbItems.push({
    "@type": "ListItem",
    position: breadcrumbItems.length + 1,
    name: item.title,
    item: pageUrl,
  });

  const mentionNodes: Array<Record<string, unknown>> = [];
  if (primaryTopicCopy && primaryTopicUrl) {
    mentionNodes.push({
      "@type": "Thing",
      name: primaryTopicCopy.label,
      url: primaryTopicUrl,
    });
  }
  for (const tech of confirmedTech) {
    mentionNodes.push({
      "@type": "Thing",
      name: tech,
    });
  }

  const appCategory =
    item.sourcePlatform === "appstore"
      ? "MobileApplication"
      : item.sourcePlatform === "github" || item.category === "ai_trend"
        ? "DeveloperApplication"
        : "BusinessApplication";
  const operatingSystem =
    item.sourcePlatform === "appstore"
      ? "iOS"
      : item.sourcePlatform === "github"
        ? "Cross-platform"
        : "Web";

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
        itemListElement: breadcrumbItems,
      },
      {
        "@type": "Article",
        "@id": `${pageUrl}#article`,
        url: pageUrl,
        mainEntityOfPage: pageUrl,
        headline: item.title,
        description: articleDescription,
        image: ogImageUrl,
        datePublished: publishedIso,
        dateModified: modifiedIso,
        inLanguage: HREFLANG_MAP[locale],
        isAccessibleForFree: true,
        articleSection,
        ...(articleKeywords.length > 0
          ? { keywords: articleKeywords.join(", ") }
          : {}),
        author: { "@id": `${siteUrl}/#organization` },
        publisher: { "@id": `${siteUrl}/#organization` },
        isPartOf: { "@id": `${siteUrl}/#website` },
        breadcrumb: { "@id": `${pageUrl}#breadcrumb` },
        encoding: {
          "@type": "MediaObject",
          encodingFormat: "text/markdown",
          contentUrl: `${pageUrl}.md`,
        },
        speakable: {
          "@type": "SpeakableSpecification",
          cssSelector: [
            "h1",
            "#founder-vitals",
            "#teardown",
            "#fact-sheet",
            "#faq",
          ],
        },
        about: isSoftwareEntity
          ? {
              "@type": "SoftwareApplication",
              name: entityName,
              description: item.whatItIs,
              applicationCategory: appCategory,
              operatingSystem,
              ...(safeProductUrl !== "#" ? { url: safeProductUrl } : {}),
              ...(confirmedTech.length > 0
                ? { softwareRequirements: confirmedTech.join(", ") }
                : {}),
            }
          : {
              "@type": "Thing",
              name: entityName,
              description: item.whatItIs,
            },
        ...(mentionNodes.length > 0 ? { mentions: mentionNodes } : {}),
        ...(citationUrls.length > 0 ? { citation: citationUrls } : {}),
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
      alternateLocales: buildAlternateOgLocales(locale),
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

  const indexableHubItems = items.filter(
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
        dateModified: toIsoDateTime(undefined, latestDateKey),
        inLanguage: HREFLANG_MAP[locale],
        isPartOf: { "@id": `${siteUrl}/#website` },
        breadcrumb: { "@id": `${pageUrl}#breadcrumb` },
        about: {
          "@type": "Thing",
          name: breadcrumbLabel,
        },
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: indexableHubItems.length,
          itemListElement: indexableHubItems.map((item, idx) => ({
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
  const topListItems = (
    indexableReportEntries.length > 0
      ? indexableReportEntries
      : candidateEntries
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
