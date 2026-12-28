import { getSiteUrl, HREFLANG_MAP } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { getStaticOgImagePath } from "@/lib/og-renderer";
import { getSourceCopy, getTopicCopy } from "@/lib/seo-taxonomy";
import { extractSignalEntityName } from "@/lib/signal-intel";
import { toSafeHttpUrl } from "@/lib/utils";
import {
  buildSignalDetailDescription,
  buildSignalFaqEntries,
  type BuildSignalDetailSeoParams,
} from "./signal-detail-seo";
import {
  buildPublisherOrganization,
  EN_CJK_GUARD_RE,
  filterLocaleSafeKeywords,
  isIndexableSignalDetail,
  resolveCanonicalSignalSlug,
  resolvePrimaryTopicSlug,
  toIsoDateTime,
} from "./types-and-helpers";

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
  const safeHeadline =
    locale === "en" && EN_CJK_GUARD_RE.test(item.title)
      ? `${getSourceCopy(item.sourcePlatform, "en").label} Commercial Signal (${item.dateKey})`
      : item.title;
  const safeWhatItIs =
    locale === "en" && EN_CJK_GUARD_RE.test(item.whatItIs)
      ? articleDescription
      : item.whatItIs;

  breadcrumbItems.push({
    "@type": "ListItem",
    position: breadcrumbItems.length + 1,
    name: safeHeadline,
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

  const indexable = isIndexableSignalDetail(item, dossier);
  const pricingHint =
    dossier?.metrics.pricingSummary &&
    (locale !== "en" || !EN_CJK_GUARD_RE.test(dossier.metrics.pricingSummary))
      ? dossier.metrics.pricingSummary
      : undefined;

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
        headline: safeHeadline,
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
        ...(indexable
          ? {
              encoding: {
                "@type": "MediaObject",
                encodingFormat: "text/markdown",
                contentUrl: `${pageUrl}.md`,
              },
            }
          : {}),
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
              "@id": `${pageUrl}#software`,
              name: entityName,
              description: safeWhatItIs,
              applicationCategory: appCategory,
              operatingSystem,
              ...(safeProductUrl !== "#" ? { url: safeProductUrl } : {}),
              ...(confirmedTech.length > 0
                ? { softwareRequirements: confirmedTech.join(", ") }
                : {}),
              ...(pricingHint
                ? {
                    offers: {
                      "@type": "Offer",
                      description: pricingHint,
                    },
                  }
                : {}),
            }
          : {
              "@type": "Thing",
              "@id": `${pageUrl}#subject`,
              name: entityName,
              description: safeWhatItIs,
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
