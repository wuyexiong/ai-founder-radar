import type { FeedbackType } from "@/lib/feedback";
import type { XShareMode } from "@/lib/x-share";
import type { IndieToolItem, SignalCategory } from "@/types/signal";

export interface CardLensLabels {
  whatItIs: string;
  monetization: string;
  playbook: string;
}

export interface Dictionary {
  meta: {
    siteTitle: string;
    siteDescription: string;
    dailyTitle: (date: string, topTitle?: string, count?: number) => string;
    dailyDescription: (date: string, summary: string, count: number) => string;
  };
  header: {
    tagline: string;
    latestBadge: string;
    viewDate: (date: string) => string;
    jumpToDate: string;
    backToLatestDate: string;
    archiveCount: (count: number) => string;
    dailyScheduleNote: string;
    searchDesktop: string;
    searchMobile: string;
    saved: string;
    toggleTheme: string;
    themeSystem: string;
    themeLight: string;
    themeDark: string;
    switchLang: string;
    languageMenuTitle: string;
    navWeeklyMrr: string;
    navTopics: string;
    navSubmit: string;
  };
  overview: {
    headingSrOnly: (date: string) => string;
    scannedSummary: (scanned: number, selected: number) => string;
    estReadTime: (mins: number) => string;
    lastUpdatedLabel: string;
    storageCloud: string;
    storageLocal: string;
    editorialPrefix: string;
  };
  tabs: {
    top: string;
    all: string;
    revenue: string;
    launch: string;
    pain_point: string;
    ai_trend: string;
  };
  filters: {
    sourcesLabel: string;
    allSources: string;
    crossTabHint: (count: number) => string;
    filterPlatform: (name: string) => string;
    clearFilters: string;
    anglesLabel: string;
    collapseAngles: string;
    expandAngles: (more: number) => string;
    emptySaved: string;
    emptyFiltered: string;
    emptySearchTitle: (query: string) => string;
    emptySearchSubmitDesc: string;
    emptySearchSubmitCta: string;
    searchAlertBarPrompt: (query: string) => string;
    searchAlertBarBtn: string;
    searchAlertCloseBtn: string;
    searchAlertTitle: (query: string) => string;
    searchAlertDesc: (query: string) => string;
    searchAllScopesCta: string;
    resetAll: string;
    searchingArchive: string;
    archiveMatchesHeading: (count: number) => string;
    archiveMatchesSubnote: string;
    moreTodayHeading: (count: number) => string;
    moreTodaySubnote: string;
  };
  savedToolbar: {
    title: (count: number) => string;
    exportMarkdown: string;
    exportJson: string;
    importJson: string;
    importSuccess: (added: number, totalValid: number) => string;
    importError: string;
  };
  card: {
    categories: Record<SignalCategory, string>;
    scoreTooltip: string;
    topPickTooltip: (score: string) => string;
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
    filterByTag: (tag: string) => string;
    saved: string;
    save: string;
    viewSource: string;
    visitProduct: string;
    readDetail: string;
    archivedFrom: (date: string) => string;
  };
  xShare: {
    modalTitle: string;
    modalSubtitle: string;
    closeCta: string;
    cardPreviewLabel: string;
    themeDark: string;
    themeLight: string;
    copyImageCta: string;
    copiedImageCta: string;
    downloadedFallbackCta: string;
    downloadImageCta: string;
    imageHint: string;
    modes: Record<XShareMode, { label: string; badge: string; tip: string }>;
    editorLabel: string;
    resetDraftCta: string;
    noLinkSafeBadge: string;
    utmTrackedBadge: string;
    freeLimitOk: (weighted: number) => string;
    longPostNote: (weighted: number) => string;
    overQuickLimitNote: (weighted: number) => string;
    copyTextCta: string;
    copiedTextCta: string;
    postOnXCta: string;
    nextStepReplyHint: string;
    nextStepReplyCta: string;
  };
  signalDetail: {
    breadcrumbDaily: (date: string) => string;
    breadcrumbSignal: string;
    backToIssue: (date: string) => string;
    visitProductCta: string;
    viewOriginalCta: string;
    copyShareCta: string;
    shareXCta: string;
    factSheetHeading: string;
    factColDimension: string;
    factColValue: string;
    markdownTwinLabel: string;
    faqHeading: string;
    relatedHeading: string;
    relatedSubnote: string;
  };
  sidebar: {
    top3Title: string;
    top3Locate: string;
    weeklyRevenueTitle: string;
    weeklyRevenueBadge: string;
    weeklyRevenueCta: string;
    toolboxTitle: string;
    toolboxBadge: string;
    tools: IndieToolItem[];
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
  };
  footer: {
    copyright: string;
    aboutLabel: string;
    privacyLabel: string;
    submitLabel: string;
    weeklyReportLabel: string;
    sitemapLabel: string;
    rssLabel: string;
    llmsLabel: string;
    githubLabel: string;
    backToTop: string;
  };
  feedback: {
    triggerLabel: string;
    triggerTooltip: string;
    footerLabel: string;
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
  };
  notFound: {
    title: string;
    desc: string;
    backHome: string;
  };
  errorPage: {
    title: string;
    desc: string;
    retry: string;
    backHome: string;
  };
  hub: {
    breadcrumbHome: string;
    breadcrumbTopics: string;
    breadcrumbSources: string;
    backToLatest: string;
    statsSignals: (count: number) => string;
    statsRevenue: (count: number) => string;
    statsPainPoints: (count: number) => string;
    statsAvgScore: (avg: string) => string;
    updatedAt: (date: string) => string;
    top3HubTitle: string;
    tableHeading: (label: string, count: number) => string;
    tableColCase: string;
    tableColMetric: string;
    tableColCategory: string;
    tableColSource: string;
    tableColScore: string;
    directoryTopicsTitle: string;
    directorySourcesTitle: string;
    emptyHub: string;
  };
}

export type NavAndLayoutSlice = Pick<
  Dictionary,
  "meta" | "header" | "footer" | "notFound" | "errorPage"
>;

export type BoardAndFiltersSlice = Pick<
  Dictionary,
  "overview" | "tabs" | "filters" | "savedToolbar"
>;

export type CardAndLensesSlice = Pick<Dictionary, "card" | "signalDetail">;

export type SidebarAndNewsletterSlice = Pick<Dictionary, "sidebar">;

export type ModalsAndShareSlice = Pick<Dictionary, "xShare" | "feedback">;

export type HubsAndArchivesSlice = Pick<Dictionary, "hub">;
