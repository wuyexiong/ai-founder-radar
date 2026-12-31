export interface AboutSourceRow {
  name: string;
  signalType: string;
  commercialFocus: string;
}

export interface AboutTierRow {
  range: string;
  label: string;
  rule: string;
}

export interface AboutDocCopy {
  seoTitle: string;
  description: string;
  breadcrumbLabel: string;
  eyebrow: string;
  h1: string;
  lead: string;
  pillarsHeading: string;
  pillars: Array<{ title: string; body: string }>;
  sourcesHeading: string;
  sourcesIntro: string;
  sourcesCols: {
    platform: string;
    signalType: string;
    focus: string;
  };
  sources: AboutSourceRow[];
  scoringHeading: string;
  scoringIntro: string;
  scoringTiers: AboutTierRow[];
  openSourceHeading: string;
  openSourceBody: string;
  exploreCta: string;
  privacyCta: string;
}

export interface PrivacySectionItem {
  title: string;
  paragraphs: string[];
  bullets?: string[];
}

export interface PrivacyDocCopy {
  seoTitle: string;
  description: string;
  breadcrumbLabel: string;
  eyebrow: string;
  h1: string;
  lastUpdatedLabel: string;
  lead: string;
  sections: PrivacySectionItem[];
  aboutCta: string;
  exploreCta: string;
}

export interface SubmitFormCopy {
  cardBadge: string;
  cardTitle: string;
  cardDesc: string;
  productNameLabel: string;
  productNamePlaceholder: string;
  productUrlLabel: string;
  productUrlPlaceholder: string;
  taglineLabel: string;
  taglinePlaceholder: string;
  metricsProofLabel: string;
  metricsProofPlaceholder: string;
  contactEmailLabel: string;
  contactEmailPlaceholder: string;
  subscribeWeeklyLabel: string;
  subscribeWeeklyHint: string;
  badgeBoxBadge: string;
  badgeBoxTitle: string;
  badgeBoxDesc: string;
  badgeThemeDark: string;
  badgeThemeLight: string;
  badgeTabHtml: string;
  badgeTabMarkdown: string;
  badgeCopyBtn: string;
  badgeCopiedBtn: string;
  badgeUrlLabel: string;
  badgeUrlPlaceholder: string;
  badgeUrlHint: string;
  submitBtn: string;
  submittingBtn: string;
  privacyNote: string;
  successTitle: string;
  successDesc: string;
  successFastTrackTag: string;
  successNewsletterConfirm: string;
  successNewsletterWaitlist: string;
  successBadgePrompt: string;
  successShareXCta: string;
  submitAnotherBtn: string;
  errName: string;
  errUrl: string;
  errTagline: string;
  errEmail: string;
  errBadgeUrl: string;
  errRateLimited: string;
  errTurnstile: string;
  turnstileInteractiveHint: string;
  turnstileRetryBtn: string;
  errLocalDemo: string;
  errGeneric: string;
}

export interface SubmitFeaturedCopy {
  cardBadge: string;
  cardTitle: string;
  cardSubtitle: string;
  priceTag: string;
  perks: string[];
  checkoutCta: string;
  checkoutNote: string;
  fallbackCta: string;
  fallbackNote: string;
  disclosureLabel: string;
}

export interface SubmitDocCopy {
  seoTitle: string;
  description: string;
  breadcrumbLabel: string;
  eyebrow: string;
  h1: string;
  lead: string;
  form: SubmitFormCopy;
  featured: SubmitFeaturedCopy;
  guidelinesHeading: string;
  guidelines: string[];
  communityHeading: string;
  communitySubnote: string;
  communityFeaturedTag: string;
  communityVerifiedBadgeTag: string;
  communityVisitCta: string;
  aboutCta: string;
  exploreCta: string;
}
