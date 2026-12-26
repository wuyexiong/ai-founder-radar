import {
  getSiteUrl,
  HREFLANG_MAP,
  LOCALES,
  type Locale,
} from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { getStaticOgImagePath } from "@/lib/og-renderer";
import { getSourceCopy, getTopicCopy } from "@/lib/seo-taxonomy";
import {
  buildEnrichedSignalFaqEntries,
  type SignalBenchmarkStats,
} from "@/lib/signal-intel";
import type { ResolvedSignalDossier, SignalItem } from "@/types/signal";
import {
  buildAlternateOgLocales,
  buildTwitterAttribution,
  EN_CJK_GUARD_RE,
  filterLocaleSafeKeywords,
  isIndexableSignalDetail,
  resolveCanonicalSignalSlug,
  resolveGoogleVerification,
  resolvePrimaryTopicSlug,
  toIsoDateTime,
  trimMetaDescription,
  type PageSeoMetadata,
  type SignalFaqEntry,
} from "./types-and-helpers";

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

function measureSerpDisplayWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    width += EN_CJK_GUARD_RE.test(ch) ? 2 : 1;
  }
  return width;
}

export function buildSignalDetailTitle(
  locale: Locale,
  item: SignalItem
): string {
  const rawBadge = item.metricsBadge.trim();
  const badge =
    locale === "en" && EN_CJK_GUARD_RE.test(rawBadge) ? "" : rawBadge;
  const badgePrefix = badge ? `[${badge}] ` : "";
  const safeItemTitle =
    locale === "en" && EN_CJK_GUARD_RE.test(item.title)
      ? `${getSourceCopy(item.sourcePlatform, "en").label} Commercial Signal (${item.dateKey})`
      : item.title.trim();
  const baseHeadline = `${badgePrefix}${safeItemTitle}`;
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

export function buildSignalDetailDescription(params: {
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
