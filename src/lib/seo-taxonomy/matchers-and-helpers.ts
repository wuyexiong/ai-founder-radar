import type { Locale } from "@/i18n/config";
import type { SignalItem, SourcePlatform } from "@/types/signal";
import { SOURCE_DEFINITIONS } from "./sources";
import { TOPIC_DEFINITIONS } from "./topic-definitions";
import {
  SOURCE_PLATFORMS,
  TOPIC_SLUGS,
  type LocalizedHubCopy,
  type TopicMatchCandidate,
  type TopicSlug,
} from "./types";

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

/**
 * Deterministic, locale-invariant topic classifier:
 * Evaluates canonical English/Chinese/Japanese fields so `/en/topic/X`,
 * `/zh/topic/X`, `/zh-TW/topic/X`, and `/ja/topic/X` ALWAYS contain the exact
 * same symmetric set of signal items (100% hreflang parity).
 */
export function matchCanonicalTopics(
  candidate: TopicMatchCandidate
): TopicSlug[] {
  const enBlock = candidate.translations?.en;
  const jaBlock = candidate.translations?.ja;

  const corpus = [
    candidate.titleOrig,
    candidate.titleZh,
    candidate.whatItIs,
    candidate.businessSignal,
    candidate.indieTakeaway,
    candidate.sourceSublabel,
    ...(candidate.tags ?? []),
    enBlock?.title ?? "",
    enBlock?.whatItIs ?? "",
    enBlock?.businessSignal ?? "",
    enBlock?.indieTakeaway ?? "",
    ...(enBlock?.tags ?? []),
    jaBlock?.title ?? "",
    ...(jaBlock?.tags ?? []),
  ].join(" ");

  const matched: TopicSlug[] = [];

  for (const slug of TOPIC_SLUGS) {
    const def = TOPIC_DEFINITIONS[slug];
    const byPlatform =
      def.platforms?.includes(candidate.sourcePlatform) ?? false;
    if (byPlatform || def.pattern.test(corpus)) {
      matched.push(slug);
    }
  }

  return matched;
}

/**
 * Resolves a single display hashtag (e.g. `#Chrome插件`, `#Shopify`, `#OpenSource`)
 * to a canonical TopicSlug if it directly corresponds to an evergreen topic hub.
 */
export function resolveTopicSlugFromTag(tag: string): TopicSlug | null {
  const cleaned = tag.trim();
  if (!cleaned) return null;

  for (const slug of TOPIC_SLUGS) {
    if (TOPIC_DEFINITIONS[slug].pattern.test(cleaned)) {
      return slug;
    }
  }
  return null;
}

export function getTopicCopy(
  slug: TopicSlug,
  locale: Locale
): LocalizedHubCopy {
  return TOPIC_DEFINITIONS[slug].copy[locale] ?? TOPIC_DEFINITIONS[slug].copy.en;
}

export function getSourceCopy(
  platform: SourcePlatform,
  locale: Locale
): LocalizedHubCopy {
  return (
    SOURCE_DEFINITIONS[platform].copy[locale] ??
    SOURCE_DEFINITIONS[platform].copy.en
  );
}

export function filterItemsByTopic(
  items: SignalItem[],
  slug: TopicSlug
): SignalItem[] {
  return items.filter((item) => matchCanonicalTopics(item).includes(slug));
}
