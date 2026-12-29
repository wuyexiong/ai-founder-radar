import type { Locale } from "@/i18n/config";
import { INDEXABLE_SIGNAL_MIN_SCORE } from "@/lib/seo";
import { resolveSignalLinks } from "@/lib/signal-meta";
import type { ClientSignalItem, SignalItem } from "@/types/signal";
import type {
  ClientRadarPagePayload,
  ClientSignalDetailPayload,
  RadarPagePayload,
  SignalDetailPayload,
} from "./types";

const CLIENT_EN_CJK_RE =
  /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\uff00-\uffef]/;

export function trimSignalItemForClient(
  item: SignalItem,
  locale: Locale
): ClientSignalItem {
  const {
    translations: _omitTranslations,
    titleZh: rawTitleZh,
    titleOrig: rawTitleOrig,
    publishedAt: _omitPublishedAt,
    productUrl: rawProductUrl,
    discussionUrl: rawDiscussionUrl,
    hasDossier: rawHasDossier,
    ...rest
  } = item;

  const trimmedTitleZh =
    locale === "zh" && rawTitleZh && rawTitleZh !== item.title
      ? rawTitleZh
      : undefined;

  const shouldOmitTitleOrig =
    !rawTitleOrig ||
    rawTitleOrig === item.title ||
    (locale === "en" && CLIENT_EN_CJK_RE.test(rawTitleOrig));
  const trimmedTitleOrig = shouldOmitTitleOrig ? undefined : rawTitleOrig;

  // Omit `discussionUrl` / `productUrl` whenever client-side `resolveSignalLinks()` derives the exact same pair from `sourceUrl`.
  let keptProductUrl = rawProductUrl;
  let keptDiscussionUrl = rawDiscussionUrl;
  if (rawProductUrl || rawDiscussionUrl) {
    const expected = resolveSignalLinks({
      sourcePlatform: item.sourcePlatform,
      sourceUrl: item.sourceUrl,
      meta: {
        productUrl: rawProductUrl,
        discussionUrl: rawDiscussionUrl,
      },
    });
    if (keptDiscussionUrl) {
      const withoutDiscussion = resolveSignalLinks({
        sourcePlatform: item.sourcePlatform,
        sourceUrl: item.sourceUrl,
        meta: { productUrl: keptProductUrl },
      });
      if (
        withoutDiscussion.productUrl === expected.productUrl &&
        withoutDiscussion.discussionUrl === expected.discussionUrl
      ) {
        keptDiscussionUrl = undefined;
      }
    }
    if (keptProductUrl) {
      const withoutProduct = resolveSignalLinks({
        sourcePlatform: item.sourcePlatform,
        sourceUrl: item.sourceUrl,
        meta: { discussionUrl: keptDiscussionUrl },
      });
      if (
        withoutProduct.productUrl === expected.productUrl &&
        withoutProduct.discussionUrl === expected.discussionUrl
      ) {
        keptProductUrl = undefined;
      }
    }
  }

  return {
    ...rest,
    ...(rawHasDossier && item.score < INDEXABLE_SIGNAL_MIN_SCORE
      ? { hasDossier: true }
      : {}),
    ...(trimmedTitleZh ? { titleZh: trimmedTitleZh } : {}),
    ...(trimmedTitleOrig ? { titleOrig: trimmedTitleOrig } : {}),
    ...(keptProductUrl ? { productUrl: keptProductUrl } : {}),
    ...(keptDiscussionUrl ? { discussionUrl: keptDiscussionUrl } : {}),
  };
}

export function trimRadarPayloadForClient(
  payload: RadarPagePayload
): ClientRadarPagePayload {
  const { tools: _omitTools, ...rest } = payload;
  const isHub = Boolean(payload.hub);
  return {
    ...rest,
    availableDates: isHub
      ? payload.availableDates.slice(0, 1)
      : payload.availableDates,
    items: payload.items.map((it) =>
      trimSignalItemForClient(it, payload.locale)
    ),
    ...(payload.weeklyRevenueLeaders
      ? {
          weeklyRevenueLeaders: payload.weeklyRevenueLeaders.map((it) =>
            trimSignalItemForClient(it, payload.locale)
          ),
        }
      : {}),
  };
}

export function trimSignalDetailPayloadForClient(
  payload: SignalDetailPayload
): ClientSignalDetailPayload {
  const {
    tools: _omitTools,
    storedDossier: _omitStoredDossier,
    ...rest
  } = payload;
  return {
    ...rest,
    item: trimSignalItemForClient(payload.item, payload.locale),
    relatedItems: payload.relatedItems
      .slice(0, 4)
      .map((it) => trimSignalItemForClient(it, payload.locale)),
  };
}
