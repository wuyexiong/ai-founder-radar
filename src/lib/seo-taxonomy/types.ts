import type { Locale } from "@/i18n/config";
import type { SignalTranslations, SourcePlatform } from "@/types/signal";

export const TOPIC_SLUGS = [
  "chrome-extension",
  "shopify",
  "stripe",
  "micro-saas",
  "ai-agents",
  "open-source",
  "ios-apps",
  "saas-alternatives",
  "seo-growth",
  "creator-tools",
  "b2b-automation",
  "local-ai",
] as const;

export type TopicSlug = (typeof TOPIC_SLUGS)[number];

export const SOURCE_PLATFORMS: readonly SourcePlatform[] = [
  "producthunt",
  "hackernews",
  "indiehackers",
  "acquire",
  "empireflippers",
  "microns",
  "skool",
  "shopifyapps",
  "apify",
  "reddit",
  "github",
  "trustmrr",
  "appstore",
] as const;

export function isValidTopicSlug(
  value: string | undefined | null
): value is TopicSlug {
  if (!value) return false;
  return (TOPIC_SLUGS as readonly string[]).includes(value);
}

export function isValidSourcePlatform(
  value: string | undefined | null
): value is SourcePlatform {
  if (!value) return false;
  return (SOURCE_PLATFORMS as readonly string[]).includes(value);
}

export interface LocalizedHubCopy {
  label: string;
  shortLabel: string;
  seoTitle: string;
  h1: string;
  description: string;
}

export interface TopicDefinition {
  slug: TopicSlug;
  pattern: RegExp;
  platforms?: SourcePlatform[];
  copy: Record<Locale, LocalizedHubCopy>;
}

export interface SourceDefinition {
  platform: SourcePlatform;
  brandName: string;
  copy: Record<Locale, LocalizedHubCopy>;
}

export interface TopicMatchCandidate {
  titleZh: string;
  titleOrig: string;
  whatItIs: string;
  businessSignal: string;
  indieTakeaway: string;
  tags: string[];
  sourcePlatform: SourcePlatform;
  sourceSublabel: string;
  translations?: SignalTranslations | null;
}
