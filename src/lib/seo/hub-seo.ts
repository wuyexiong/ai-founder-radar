import {
  getSiteUrl,
  HREFLANG_MAP,
  LOCALES,
  type Locale,
} from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { getStaticOgImagePath } from "@/lib/og-renderer";
import {
  getTopicCopy,
  isValidTopicSlug,
  SOURCE_DEFINITIONS,
} from "@/lib/seo-taxonomy";
import { extractCanonicalSignalId } from "@/lib/utils";
import type { SignalItem } from "@/types/signal";
import {
  buildAlternateOgLocales,
  buildPublisherOrganization,
  buildTwitterAttribution,
  EN_CJK_GUARD_RE,
  isIndexableSignalDetail,
  resolveGoogleVerification,
  resolveItemListSignalUrl,
  toIsoDateTime,
  type PageSeoMetadata,
  type SignalFaqEntry,
} from "./types-and-helpers";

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

export interface BuildHubFaqParams {
  locale: Locale;
  kind: "topic" | "source";
  slug: string;
  label: string;
  totalSignals?: number;
  revenueCount?: number;
  painPointCount?: number;
  avgScore?: number;
  items: readonly SignalItem[];
}

/**
 * Builds 3 zero-hallucination, data-anchored Hub FAQs from real curated signals
 * for both visible HTML (`#hub-faq`), `FAQPage` JSON-LD, and Hub `.md` Markdown Twins.
 * Strictly guarantees zero CJK characters when `locale === "en"`.
 */
export function buildHubFaqEntries(
  params: BuildHubFaqParams
): SignalFaqEntry[] {
  const { locale, kind, label, items } = params;
  if (items.length === 0) return [];

  const totalSignals = Math.max(items.length, params.totalSignals ?? items.length);
  const revenueItems = items.filter(
    (it) => it.category === "revenue" || it.metricType === "revenue"
  );
  const revenueCount = Math.max(
    revenueItems.length,
    params.revenueCount ?? revenueItems.length
  );
  const painCount =
    params.painPointCount ??
    items.filter((it) => it.category === "pain_point" || it.metricType === "pain")
      .length;
  const computedAvg =
    params.avgScore && params.avgScore > 0
      ? params.avgScore
      : Number(
          (
            items.reduce((acc, it) => acc + it.score, 0) / items.length
          ).toFixed(1)
        );
  const revPct = Math.min(
    100,
    Math.max(0, Math.round((revenueCount / Math.max(1, totalSignals)) * 100))
  );

  const safeTextForLocale = (raw: string, fallback: string): string => {
    const cleaned = raw.replace(/\s+/g, " ").trim();
    if (!cleaned) return fallback;
    if (locale === "en" && EN_CJK_GUARD_RE.test(cleaned)) return fallback;
    return cleaned;
  };

  const sortedByScore = [...items].sort((a, b) => b.score - a.score);
  const standouts = (
    revenueItems.length >= 2
      ? [...revenueItems].sort((a, b) => b.score - a.score)
      : sortedByScore
  )
    .slice(0, 2)
    .map((it) => {
      const t = safeTextForLocale(it.title, it.titleOrig || "Verified Case");
      const b = safeTextForLocale(it.metricsBadge, `${it.score.toFixed(1)}/10`);
      return `${t} (${b})`;
    });

  // Dominant cross-dimension breakdown (top sources for a topic hub; top topics for a source hub)
  const crossCounts = new Map<string, number>();
  if (kind === "topic") {
    for (const it of items) {
      const brand =
        SOURCE_DEFINITIONS[it.sourcePlatform]?.brandName ?? it.sourcePlatform;
      crossCounts.set(brand, (crossCounts.get(brand) ?? 0) + 1);
    }
  } else {
    for (const it of items) {
      for (const t of it.topics ?? []) {
        if (isValidTopicSlug(t)) {
          const tLabel = getTopicCopy(t, locale).label;
          crossCounts.set(tLabel, (crossCounts.get(tLabel) ?? 0) + 1);
        }
      }
    }
  }
  const topCrossLabels = Array.from(crossCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name, cnt]) => `${name} (${cnt})`);

  const topPlaybookItem = sortedByScore[0];
  const topPlaybook = topPlaybookItem
    ? safeTextForLocale(
        topPlaybookItem.indieTakeaway,
        "Unbundle one high-frequency workflow pain and validate willingness to pay before scaling."
      )
    : "";

  if (locale === "zh") {
    return [
      {
        question: `「${label}」目前收录了多少真实商业信号与验证营收案例？`,
        answer: `AI Founder Radar 累计在「${label}」收录 ${totalSignals} 条高价值商业信号（赛道均分 ${computedAvg.toFixed(1)}/10），其中 ${revenueCount} 条（占比 ${revPct}%）包含实名流水、卖站财报或畅销榜营收验证${standouts.length > 0 ? `，代表性高分案例包括：${standouts.join("、")}` : ""}。`,
      },
      {
        question:
          kind === "topic"
            ? `「${label}」赛道的赚钱案例主要来自哪些海外一手渠道？`
            : `「${label}」信源中哪些细分商业方向最容易跑通变现？`,
        answer:
          topCrossLabels.length > 0
            ? `在当前精选样本中，密度最高的分布依次为：${topCrossLabels.join("、")}。此外共捕捉到 ${painCount} 条海外真实买家的付费痛点与竞品平替诉求。`
            : `当前收录样本覆盖订阅制（MRR）、一次性买断（LTD）与垂直工作流自动化等主流独立开发变现模型。`,
      },
      {
        question: `独立开发者与一人公司切入「${label}」有什么可复制的实操建议？`,
        answer: `${topPlaybook ? `头部标杆案例验证的核心切口：${topPlaybook} ` : ""}建议优先对标本页置顶的已验证高 MRR 样本，结合「每周真实收入榜」核验客单价与获客渠道后再启动 MVP 开发。`,
      },
    ];
  }

  if (locale === "zh-TW") {
    return [
      {
        question: `「${label}」目前收錄了多少真實商業信號與驗證營收案例？`,
        answer: `AI Founder Radar 累計在「${label}」收錄 ${totalSignals} 則高價值商業信號（均分 ${computedAvg.toFixed(1)}/10），其中 ${revenueCount} 則（佔比 ${revPct}%）具備實名流水、併購財報或暢銷榜營收驗證${standouts.length > 0 ? `，代表案例包括：${standouts.join("、")}` : ""}。`,
      },
      {
        question:
          kind === "topic"
            ? `「${label}」賽道的變現案例主要來自哪些海外一手管道？`
            : `「${label}」信源中哪些細分商業方向最容易跑通變現？`,
        answer:
          topCrossLabels.length > 0
            ? `在目前精選樣本中，密度最高的分佈依次為：${topCrossLabels.join("、")}，並包含 ${painCount} 則海外真實買家的付費痛點訴求。`
            : `目前收錄樣本涵蓋訂閱制（MRR）、一次性買斷（LTD）與垂直自動化等主流獨立開發變現模型。`,
      },
      {
        question: `獨立開發者與一人公司切入「${label}」有什麼可複製的實戰建議？`,
        answer: `${topPlaybook ? `頭部標竿案例驗證的核心切角：${topPlaybook} ` : ""}建議優先對標本頁置頂的高 MRR 樣本，並搭配「每週真實收入榜」核驗客單價與獲客管道。`,
      },
    ];
  }

  if (locale === "ja") {
    return [
      {
        question: `「${label}」では何件の収益検証済み事例が収録されていますか？`,
        answer: `AI Founder Radar は「${label}」で合計 ${totalSignals} 件のビジネスシグナル（平均スコア ${computedAvg.toFixed(1)}/10）を追跡しており、そのうち ${revenueCount} 件（${revPct}%）が売上・ARR・セールス順位で検証済みです${standouts.length > 0 ? `（注目事例：${standouts.join("、")}）` : ""}。`,
      },
      {
        question:
          kind === "topic"
            ? `「${label}」の有力事例はどの海外一次ソースから多く発掘されていますか？`
            : `「${label}」ではどのニッチ領域が特に収益化に成功していますか？`,
        answer:
          topCrossLabels.length > 0
            ? `収録データの上位内訳は ${topCrossLabels.join("・")} となっており、さらに実務ユーザーの明確な課題・代替ニーズが ${painCount} 件含まれています。`
            : `月額サブスク（MRR）、買い切り（LTD）、業務特化型マイクロSaaSが主要な収益モデルとなっています。`,
      },
      {
        question: `個人開発者が「${label}」に参入する際の再現性の高い戦略は？`,
        answer: `${topPlaybook ? `トップ評価事例からの示唆：${topPlaybook} ` : ""}本ページ上位の検証済みMRR事例および「週間実収益ランキング」で価格帯と集客導線を確認した上で最小MVPを検証するのが有効です。`,
      },
    ];
  }

  return [
    {
      question: `How many verified profitable or revenue-disclosed ${label} case studies are tracked?`,
      answer: `AI Founder Radar tracks ${totalSignals} curated commercial signals in ${label} (average viability score ${computedAvg.toFixed(1)}/10), including ${revenueCount} verified revenue or P&L cases (${revPct}%)${standouts.length > 0 ? ` such as ${standouts.join(" and ")}` : ""}.`,
    },
    {
      question:
        kind === "topic"
          ? `Which primary sources produce the strongest ${label} signals?`
          : `Which Micro-SaaS niches perform best on ${label}?`,
      answer:
        topCrossLabels.length > 0
          ? `Across the curated sample, the highest concentration comes from ${topCrossLabels.join(", ")}, alongside ${painCount} validated buyer pain-point signals.`
          : `Curated cases span recurring Micro-SaaS subscriptions (MRR), anti-subscription one-off deals, and focused B2B workflow utilities.`,
    },
    {
      question: `How can a solo founder find a replicable wedge in ${label}?`,
      answer: `${topPlaybook ? `Top benchmark takeaway: ${topPlaybook} ` : ""}Compare pricing tiers and acquisition channels across the top-ranked cases on this page and cross-check median multiples in the Weekly Verified Revenue Report before building.`,
    },
  ];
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
        ...(items.length > 0
          ? { "text/markdown": `${siteUrl}${canonicalPath}.md` }
          : {}),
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
  const hubFaqs = buildHubFaqEntries({
    locale,
    kind,
    slug,
    label: breadcrumbLabel,
    items,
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
        ...(items.length > 0
          ? {
              encoding: {
                "@type": "MediaObject",
                encodingFormat: "text/markdown",
                contentUrl: `${pageUrl}.md`,
              },
              speakable: {
                "@type": "SpeakableSpecification",
                cssSelector: ["h1", "#hub-faq"],
              },
            }
          : {}),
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
      ...(hubFaqs.length > 0
        ? [
            {
              "@type": "FAQPage",
              "@id": `${pageUrl}#faq`,
              url: pageUrl,
              inLanguage: HREFLANG_MAP[locale],
              isPartOf: { "@id": `${siteUrl}/#website` },
              mainEntity: hubFaqs.map((entry) => ({
                "@type": "Question",
                name: entry.question,
                acceptedAnswer: {
                  "@type": "Answer",
                  text: entry.answer,
                },
              })),
            },
          ]
        : []),
    ],
  };
}
