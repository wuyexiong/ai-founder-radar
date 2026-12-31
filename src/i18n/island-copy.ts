import type { Locale } from "@/i18n/config";
import { type CardLensLabels, getDictionary } from "@/i18n/dictionaries";
import { formatTpl } from "@/i18n/format-tpl";
import type { FeedbackType } from "@/lib/feedback";
import { getTopicCopy, TOPIC_SLUGS, type TopicSlug } from "@/lib/seo-taxonomy";
import type { XShareMode } from "@/lib/x-share";
import type { SignalCategory } from "@/types/signal";

export { formatTpl };

const SENTINEL_A = 987654321;
const SENTINEL_B = 123456789;

export interface TopicPillCopy {
  shortLabel: string;
  label: string;
  h1: string;
}

export interface CardIslandCopy {
  categories: Record<SignalCategory, string>;
  scoreTooltip: string;
  topPickTooltipTpl: string;
  whatItIs: string;
  monetization: string;
  playbook: string;
  lensByCategory: Record<SignalCategory, CardLensLabels>;
  copyBrief: string;
  copiedBrief: string;
  copyBriefTooltip: string;
  shareX: string;
  shareXTooltip: string;
  shareLinkLabel: string;
  saved: string;
  save: string;
  viewSource: string;
  visitProduct: string;
  readDetail: string;
  archivedFromTpl: string;
  topics: Record<TopicSlug, TopicPillCopy>;
}

export interface HeaderIslandCopy {
  latestBadge: string;
  jumpToDate: string;
  backToLatestDate: string;
  archiveCountOne: string;
  archiveCountManyTpl: string;
  dailyScheduleNote: string;
  searchDesktop: string;
  saved: string;
  toggleTheme: string;
  themeSystem: string;
  themeLight: string;
  themeDark: string;
  switchLang: string;
  languageMenuTitle: string;
  feedbackTriggerLabel: string;
  feedbackTriggerTooltip: string;
}

export interface NewsletterIslandCopy {
  newsletterTitle: string;
  newsletterDesc: string;
  newsletterWeeklyTitle: string;
  newsletterWeeklyDesc: string;
  newsletterWeeklyLabel: string;
  newsletterWeeklyBadge: string;
  newsletterDailyLabel: string;
  newsletterSuccess: string;
  newsletterCheckInbox: string;
  newsletterPendingMailer: string;
  newsletterRssCta: string;
  newsletterAlready: string;
  newsletterSubmitting: string;
  newsletterRateLimited: string;
  newsletterError: string;
  newsletterLocalDemo: string;
  newsletterCta: string;
}

export interface FeedbackIslandCopy {
  modalTitle: string;
  modalSubtitle: string;
  typeLabel: string;
  types: Record<FeedbackType, string>;
  messageLabel: string;
  messagePlaceholders: Record<FeedbackType, string>;
  contactLabel: string;
  contactPlaceholder: string;
  shortcutHint: string;
  cancelCta: string;
  submitCta: string;
  submittingCta: string;
  successTitle: string;
  successDesc: string;
  sendAnotherCta: string;
  closeCta: string;
  tooShortError: string;
  rateLimitedError: string;
  localDemoError: string;
  submitError: string;
}

export interface XShareIslandCopy {
  modalTitle: string;
  closeCta: string;
  cardPreviewLabel: string;
  themeDark: string;
  themeLight: string;
  copyImageCta: string;
  copiedImageCta: string;
  downloadedFallbackCta: string;
  downloadImageCta: string;
  modes: Record<XShareMode, { label: string; badge: string; tip: string }>;
  editorLabel: string;
  resetDraftCta: string;
  copyTextCta: string;
  copiedTextCta: string;
  postOnXCta: string;
  nextStepReplyCta: string;
  categories: Record<SignalCategory, string>;
  whatItIs: string;
  monetization: string;
  playbook: string;
  lensByCategory: Record<SignalCategory, CardLensLabels>;
}

export interface BoardIslandCopy {
  searchMobile: string;
  tabs: Record<"top" | "all" | "revenue" | "launch" | "pain_point" | "ai_trend", string>;
  sourcesLabel: string;
  allSources: string;
  crossTabHintTpl: string;
  filterPlatformTpl: string;
  anglesLabel: string;
  collapseAngles: string;
  expandAnglesTpl: string;
  emptySaved: string;
  emptyFiltered: string;
  emptySearchTitleTpl: string;
  emptySearchSubmitDesc: string;
  emptySearchSubmitCta: string;
  searchAlertBarPromptTpl: string;
  searchAlertBarBtn: string;
  searchAlertCloseBtn: string;
  searchAlertTitleTpl: string;
  searchAlertDescTpl: string;
  searchAllScopesCta: string;
  emptyHub: string;
  backToLatest: string;
  resetAll: string;
  searchingArchive: string;
  archiveMatchesHeadingTpl: string;
  archiveMatchesSubnote: string;
  moreTodayHeadingTpl: string;
  moreTodaySubnote: string;
  savedTitleOne: string;
  savedTitleManyTpl: string;
  exportMarkdown: string;
  exportJson: string;
  importJson: string;
  importSuccessZeroTpl: string;
  importSuccessOneTpl: string;
  importSuccessManyTpl: string;
  importError: string;
  card: CardIslandCopy;
  newsletter: NewsletterIslandCopy;
}

export interface DetailPrimaryActionsCopy {
  visitProductCta: string;
  viewOriginalCta: string;
  copyShareCta: string;
  shareXCta: string;
  card: Pick<
    CardIslandCopy,
    | "whatItIs"
    | "monetization"
    | "playbook"
    | "lensByCategory"
    | "shareLinkLabel"
    | "copiedBrief"
    | "saved"
    | "save"
  >;
}

export interface DetailRelatedSectionCopy {
  relatedHeading: string;
  relatedSubnote: string;
  card: CardIslandCopy;
}

export interface DetailActionsIslandCopy
  extends DetailPrimaryActionsCopy,
    DetailRelatedSectionCopy {
  card: CardIslandCopy;
}

export function buildCardIslandCopy(
  locale: Locale,
  neededTopics?: ReadonlySet<string>
): CardIslandCopy {
  const dict = getDictionary(locale);
  const topics = {} as Record<TopicSlug, TopicPillCopy>;
  for (const slug of TOPIC_SLUGS) {
    if (neededTopics && !neededTopics.has(slug)) {
      continue;
    }
    const tc = getTopicCopy(slug, locale);
    topics[slug] = {
      shortLabel: tc.shortLabel,
      label: tc.label,
      h1: tc.h1,
    };
  }

  return {
    categories: dict.card.categories,
    scoreTooltip: dict.card.scoreTooltip,
    topPickTooltipTpl: dict.card.topPickTooltip("{0}"),
    whatItIs: dict.card.whatItIs,
    monetization: dict.card.monetization,
    playbook: dict.card.playbook,
    lensByCategory: dict.card.lensByCategory,
    copyBrief: dict.card.copyBrief,
    copiedBrief: dict.card.copiedBrief,
    copyBriefTooltip: dict.card.copyBriefTooltip,
    shareX: dict.card.shareX,
    shareXTooltip: dict.card.shareXTooltip,
    shareLinkLabel: dict.card.shareLinkLabel,
    saved: dict.card.saved,
    save: dict.card.save,
    viewSource: dict.card.viewSource,
    visitProduct: dict.card.visitProduct,
    readDetail: dict.card.readDetail,
    archivedFromTpl: dict.card.archivedFrom("{0}"),
    topics,
  };
}

export function buildHeaderIslandCopy(locale: Locale): HeaderIslandCopy {
  const dict = getDictionary(locale);
  return {
    latestBadge: dict.header.latestBadge,
    jumpToDate: dict.header.jumpToDate,
    backToLatestDate: dict.header.backToLatestDate,
    archiveCountOne: dict.header.archiveCount(1),
    archiveCountManyTpl: dict.header
      .archiveCount(SENTINEL_A)
      .replaceAll(String(SENTINEL_A), "{0}"),
    dailyScheduleNote: dict.header.dailyScheduleNote,
    searchDesktop: dict.header.searchDesktop,
    saved: dict.header.saved,
    toggleTheme: dict.header.toggleTheme,
    themeSystem: dict.header.themeSystem,
    themeLight: dict.header.themeLight,
    themeDark: dict.header.themeDark,
    switchLang: dict.header.switchLang,
    languageMenuTitle: dict.header.languageMenuTitle,
    feedbackTriggerLabel: dict.feedback.triggerLabel,
    feedbackTriggerTooltip: dict.feedback.triggerTooltip,
  };
}

export function buildNewsletterIslandCopy(
  locale: Locale
): NewsletterIslandCopy {
  const s = getDictionary(locale).sidebar;
  return {
    newsletterTitle: s.newsletterTitle,
    newsletterDesc: s.newsletterDesc,
    newsletterWeeklyTitle: s.newsletterWeeklyTitle,
    newsletterWeeklyDesc: s.newsletterWeeklyDesc,
    newsletterWeeklyLabel: s.newsletterWeeklyLabel,
    newsletterWeeklyBadge: s.newsletterWeeklyBadge,
    newsletterDailyLabel: s.newsletterDailyLabel,
    newsletterSuccess: s.newsletterSuccess,
    newsletterCheckInbox: s.newsletterCheckInbox,
    newsletterPendingMailer: s.newsletterPendingMailer,
    newsletterRssCta: s.newsletterRssCta,
    newsletterAlready: s.newsletterAlready,
    newsletterSubmitting: s.newsletterSubmitting,
    newsletterRateLimited: s.newsletterRateLimited,
    newsletterError: s.newsletterError,
    newsletterLocalDemo: s.newsletterLocalDemo,
    newsletterCta: s.newsletterCta,
  };
}

export function buildFeedbackIslandCopy(locale: Locale): FeedbackIslandCopy {
  return { ...getDictionary(locale).feedback };
}

export function buildXShareIslandCopy(locale: Locale): XShareIslandCopy {
  const dict = getDictionary(locale);
  return {
    modalTitle: dict.xShare.modalTitle,
    closeCta: dict.xShare.closeCta,
    cardPreviewLabel: dict.xShare.cardPreviewLabel,
    themeDark: dict.xShare.themeDark,
    themeLight: dict.xShare.themeLight,
    copyImageCta: dict.xShare.copyImageCta,
    copiedImageCta: dict.xShare.copiedImageCta,
    downloadedFallbackCta: dict.xShare.downloadedFallbackCta,
    downloadImageCta: dict.xShare.downloadImageCta,
    modes: dict.xShare.modes,
    editorLabel: dict.xShare.editorLabel,
    resetDraftCta: dict.xShare.resetDraftCta,
    copyTextCta: dict.xShare.copyTextCta,
    copiedTextCta: dict.xShare.copiedTextCta,
    postOnXCta: dict.xShare.postOnXCta,
    nextStepReplyCta: dict.xShare.nextStepReplyCta,
    categories: dict.card.categories,
    whatItIs: dict.card.whatItIs,
    monetization: dict.card.monetization,
    playbook: dict.card.playbook,
    lensByCategory: dict.card.lensByCategory,
  };
}

export function buildBoardIslandCopy(
  locale: Locale,
  neededTopics?: ReadonlySet<string>
): BoardIslandCopy {
  const dict = getDictionary(locale);
  return {
    searchMobile: dict.header.searchMobile,
    tabs: dict.tabs,
    sourcesLabel: dict.filters.sourcesLabel,
    allSources: dict.filters.allSources,
    crossTabHintTpl: dict.filters
      .crossTabHint(SENTINEL_A)
      .replaceAll(String(SENTINEL_A), "{0}"),
    filterPlatformTpl: dict.filters.filterPlatform("{0}"),
    anglesLabel: dict.filters.anglesLabel,
    collapseAngles: dict.filters.collapseAngles,
    expandAnglesTpl: dict.filters
      .expandAngles(SENTINEL_A)
      .replaceAll(String(SENTINEL_A), "{0}"),
    emptySaved: dict.filters.emptySaved,
    emptyFiltered: dict.filters.emptyFiltered,
    emptySearchTitleTpl: dict.filters.emptySearchTitle("{0}"),
    emptySearchSubmitDesc: dict.filters.emptySearchSubmitDesc,
    emptySearchSubmitCta: dict.filters.emptySearchSubmitCta,
    searchAlertBarPromptTpl: dict.filters.searchAlertBarPrompt("{0}"),
    searchAlertBarBtn: dict.filters.searchAlertBarBtn,
    searchAlertCloseBtn: dict.filters.searchAlertCloseBtn,
    searchAlertTitleTpl: dict.filters.searchAlertTitle("{0}"),
    searchAlertDescTpl: dict.filters.searchAlertDesc("{0}"),
    searchAllScopesCta: dict.filters.searchAllScopesCta,
    emptyHub: dict.hub.emptyHub,
    backToLatest: dict.hub.backToLatest,
    resetAll: dict.filters.resetAll,
    searchingArchive: dict.filters.searchingArchive,
    archiveMatchesHeadingTpl: dict.filters
      .archiveMatchesHeading(SENTINEL_A)
      .replaceAll(String(SENTINEL_A), "{0}"),
    archiveMatchesSubnote: dict.filters.archiveMatchesSubnote,
    moreTodayHeadingTpl: dict.filters
      .moreTodayHeading(SENTINEL_A)
      .replaceAll(String(SENTINEL_A), "{0}"),
    moreTodaySubnote: dict.filters.moreTodaySubnote,
    savedTitleOne: dict.savedToolbar.title(1),
    savedTitleManyTpl: dict.savedToolbar
      .title(SENTINEL_A)
      .replaceAll(String(SENTINEL_A), "{0}"),
    exportMarkdown: dict.savedToolbar.exportMarkdown,
    exportJson: dict.savedToolbar.exportJson,
    importJson: dict.savedToolbar.importJson,
    importSuccessZeroTpl: dict.savedToolbar
      .importSuccess(0, SENTINEL_B)
      .replaceAll(String(SENTINEL_B), "{0}"),
    importSuccessOneTpl: dict.savedToolbar
      .importSuccess(1, SENTINEL_B)
      .replaceAll(String(SENTINEL_B), "{0}"),
    importSuccessManyTpl: dict.savedToolbar
      .importSuccess(SENTINEL_A, SENTINEL_B)
      .replaceAll(String(SENTINEL_A), "{0}")
      .replaceAll(String(SENTINEL_B), "{1}"),
    importError: dict.savedToolbar.importError,
    card: buildCardIslandCopy(locale, neededTopics),
    newsletter: buildNewsletterIslandCopy(locale),
  };
}

export function buildDetailPrimaryActionsCopy(
  locale: Locale
): DetailPrimaryActionsCopy {
  const dict = getDictionary(locale);
  return {
    visitProductCta: dict.signalDetail.visitProductCta,
    viewOriginalCta: dict.signalDetail.viewOriginalCta,
    copyShareCta: dict.signalDetail.copyShareCta,
    shareXCta: dict.signalDetail.shareXCta,
    card: {
      whatItIs: dict.card.whatItIs,
      monetization: dict.card.monetization,
      playbook: dict.card.playbook,
      lensByCategory: dict.card.lensByCategory,
      shareLinkLabel: dict.card.shareLinkLabel,
      copiedBrief: dict.card.copiedBrief,
      saved: dict.card.saved,
      save: dict.card.save,
    },
  };
}

export function buildDetailRelatedSectionCopy(
  locale: Locale
): DetailRelatedSectionCopy {
  const dict = getDictionary(locale);
  return {
    relatedHeading: dict.signalDetail.relatedHeading,
    relatedSubnote: dict.signalDetail.relatedSubnote,
    card: buildCardIslandCopy(locale),
  };
}

export function buildDetailActionsIslandCopy(
  locale: Locale
): DetailActionsIslandCopy {
  const dict = getDictionary(locale);
  return {
    visitProductCta: dict.signalDetail.visitProductCta,
    viewOriginalCta: dict.signalDetail.viewOriginalCta,
    copyShareCta: dict.signalDetail.copyShareCta,
    shareXCta: dict.signalDetail.shareXCta,
    relatedHeading: dict.signalDetail.relatedHeading,
    relatedSubnote: dict.signalDetail.relatedSubnote,
    card: buildCardIslandCopy(locale),
  };
}
