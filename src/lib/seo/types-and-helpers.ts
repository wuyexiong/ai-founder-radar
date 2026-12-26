import { resolveEnvString } from "@/db/d1";
import { HREFLANG_MAP, LOCALES, type Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { isValidTopicSlug, type TopicSlug } from "@/lib/seo-taxonomy";
import type { SignalBenchmarkStats, SignalFaqItem } from "@/lib/signal-intel";
import {
  buildSignalSeoSlug,
  extractCanonicalSignalId,
  INDEXABLE_SIGNAL_MIN_SCORE,
  toSafeHttpUrl,
} from "@/lib/utils";
import { getConfiguredXHandle } from "@/lib/x-handle";
import type { SignalItem } from "@/types/signal";

export { INDEXABLE_SIGNAL_MIN_SCORE };

export type SignalFaqEntry = SignalFaqItem;

/**
 * Quality gate for Google/Bing indexation & Sitemap inclusion:
 * - Any signal backed by a deep LLM commercial dossier (`dossier.source === "llm"`) is always indexed;
 * - Otherwise, only high-conviction signals (`score >= 8.0`) are indexed, while thinner Layer-A
 *   daily items (`6.3–7.99`) render `noindex, follow` to preserve crawl budget and topical authority.
 */
export function isIndexableSignalDetail(
  item: { score: number; hasDossier?: boolean },
  dossier?: { source?: string } | null
): boolean {
  if (dossier?.source === "llm" || item.hasDossier === true) return true;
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

export function buildTwitterAttribution(env?: Record<string, unknown> | null): {
  site?: string;
  creator?: string;
} {
  const handle = getConfiguredXHandle(env);
  if (!handle) return {};
  const tag = `@${handle}`;
  return { site: tag, creator: tag };
}

export function resolveGoogleVerification(
  env?: Record<string, unknown> | null
): { verification: { google: string } } | Record<string, never> {
  const google =
    resolveEnvString(env, "PUBLIC_GOOGLE_SITE_VERIFICATION") ||
    resolveEnvString(env, "NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION");
  return google ? { verification: { google } } : {};
}

export const EN_CJK_GUARD_RE =
  /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\uff00-\uffef]/;

export function buildAlternateOgLocales(locale: Locale): string[] {
  return LOCALES.filter((loc) => loc !== locale).map((loc) =>
    HREFLANG_MAP[loc].replace("-", "_")
  );
}

export function toIsoDateTime(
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

export function trimMetaDescription(raw: string, maxLength: number): string {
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

export function filterLocaleSafeKeywords(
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

export function resolvePrimaryTopicSlug(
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

export function resolveCanonicalSignalSlug(item: SignalItem): string {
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

export function resolveItemListSignalUrl(
  siteUrl: string,
  locale: Locale,
  pageUrl: string,
  item: SignalItem
): string {
  if (extractCanonicalSignalId(item.id)) {
    const slug = resolveCanonicalSignalSlug(item);
    return `${siteUrl}/${locale}/signal/${encodeURIComponent(slug)}`;
  }
  const safeUrl = toSafeHttpUrl(item.sourceUrl);
  return safeUrl === "#" ? pageUrl : safeUrl;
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
