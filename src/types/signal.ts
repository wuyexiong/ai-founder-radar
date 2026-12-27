import type { Locale } from "@/i18n/config";

export type SignalCategory = "launch" | "revenue" | "pain_point" | "ai_trend";

export type SourcePlatform =
  | "producthunt"
  | "hackernews"
  | "reddit"
  | "indiehackers"
  | "acquire"
  | "github"
  | "trustmrr"
  | "appstore"
  | "microns"
  | "skool"
  | "empireflippers"
  | "apify"
  | "shopifyapps";

export type MetricType = "revenue" | "heat" | "pain";

export interface LocalizedSignalFields {
  title: string;
  whatItIs: string;
  businessSignal: string;
  indieTakeaway: string;
  metricsBadge?: string;
  tags: string[];
}

export interface SignalMetaFields {
  productUrl?: string;
  discussionUrl?: string;
  launchedAt?: string;
  releaseYear?: number;
  ageDays?: number;
  ageMonths?: number;
  ageKind?: "appstore_release" | "repo_created";
  crossVerifiedPlatforms?: SourcePlatform[];
  isMilestoneReentry?: boolean;
}

export type ProfitabilityStatus =
  | "verified_profitable"
  | "revenue_disclosed"
  | "early_monetizing"
  | "pre_revenue"
  | "demand_only";

export type MvpEffortWindow = "1-2w" | "2-4w" | "1-2m" | "2m+";

export type SavedSignalVerdict = "watching" | "validate" | "build" | "pass";

export interface SoloFeasibilityScores {
  buildSpeed: number; // 1-5 (5 = fastest weekend/1-2w MVP)
  grossMargin: number; // 1-5 (5 = ~95%+ zero/minimal API marginal cost)
  distributionEase: number; // 1-5 (5 = built-in marketplace/SEO/community wedge)
  moatStrength: number; // 1-5 (5 = strong workflow/data/ecosystem lock-in)
}

export interface SignalDossierMetrics {
  profitabilityStatus: ProfitabilityStatus;
  pricingSummary?: string;
  userScaleCompact?: string;
  techStackConfirmed: string[];
  techStackRecommended: string[];
  mvpWeeks: MvpEffortWindow;
  scores: SoloFeasibilityScores;
  crossVerifiedPlatforms?: SourcePlatform[];
  isMilestoneReentry?: boolean;
}

export interface LocalizedSignalDossier {
  profitabilityVerdict: string;
  revenueAndPricing: string;
  userScaleAndTraction: string;
  techStackAnalysis: string;
  targetIcpAndTrigger: string;
  distributionPlaybook: string;
  replicationAngles: string[];
  risksAndRedFlags: string[];
  validationChecklist: string[];
}

export interface SignalDossierRecord {
  signalId: string;
  zh: LocalizedSignalDossier;
  "zh-TW": LocalizedSignalDossier;
  en: LocalizedSignalDossier;
  ja: LocalizedSignalDossier;
  metrics: SignalDossierMetrics;
  sourceVersion?: number;
  updatedAt?: string;
}

export interface SignalDossierVitalCard {
  key: "profitability" | "revenue" | "users" | "tech_stack";
  label: string;
  headline: string;
  detail: string;
  tone: "emerald" | "blue" | "amber" | "slate";
  badge?: string;
  tags?: string[];
  secondaryTags?: string[];
  secondaryTagsLabel?: string;
}

export interface CalculatorSeed {
  unitPriceUsd: number;
  targetMrrUsd: number;
  conversionPct: number;
  grossMarginPct: number;
  isOneOff: boolean;
}

export interface ResolvedSignalDossier {
  source: "llm" | "derived";
  metrics: SignalDossierMetrics;
  content: LocalizedSignalDossier;
  vitals: SignalDossierVitalCard[];
  calculatorSeed: CalculatorSeed;
  aiMvpPrompt: string;
  updatedAt?: string;
}

export type SignalTranslations = Partial<
  Record<Exclude<Locale, "zh">, LocalizedSignalFields>
> & {
  _meta?: SignalMetaFields;
};

export type SummaryTranslations = Partial<Record<Exclude<Locale, "zh">, string>>;

export interface SignalItem {
  id: string;
  slug?: string;
  dateKey: string; // YYYY-MM-DD
  title: string; // 当前语种标题
  titleZh: string;
  titleOrig: string;
  category: SignalCategory;
  whatItIs: string;
  businessSignal: string;
  indieTakeaway: string;
  metricsBadge: string;
  metricType: MetricType;
  tags: string[];
  score: number;
  isTopPick: boolean;
  sourcePlatform: SourcePlatform;
  sourceSublabel: string;
  sourceUrl: string;
  productUrl?: string;
  discussionUrl?: string;
  ageBadge?: string;
  crossVerifiedPlatforms?: SourcePlatform[];
  isMilestoneReentry?: boolean;
  /** True when backed by a persisted LLM commercial dossier (`signal_dossiers`), making `< 8.0` signals indexable. */
  hasDossier?: boolean;
  publishedAt: string;
  topics?: string[];
  translations?: SignalTranslations;
  /** Client-only Local Vault annotations persisted in browser localStorage */
  userVerdict?: SavedSignalVerdict;
  userNote?: string;
}

/**
 * Slimmed client-island representation emitted by `trimSignalItemForClient`:
 * omits server-only `translations` and redundant empty `titleZh`/`titleOrig`/`publishedAt` keys
 * so Astro `<astro-island props>` drops unnecessary JSON keys. Every full `SignalItem` is assignable to it.
 */
export type ClientSignalItem = Omit<
  SignalItem,
  "translations" | "titleZh" | "titleOrig" | "publishedAt"
> & {
  titleZh?: string;
  titleOrig?: string;
  publishedAt?: string;
  translations?: SignalTranslations;
};

export interface DailyOverview {
  dateKey: string;
  scannedCount: number;
  selectedCount: number;
  estimatedReadMinutes: number;
  summaryNote: string;
  summaryTranslations?: SummaryTranslations;
  /** UTC ISO-8601 timestamp when this daily issue's signals/summary last updated in D1 (`daily_stats.updated_at`). */
  updatedAt?: string;
}

export interface IndieToolItem {
  name: string;
  tagline: string;
  category: string;
  freeTierNote: string;
  url: string;
}

export interface RadarDataset {
  overviews: Array<Omit<DailyOverview, "summaryNote"> & { summaryNote: string }>;
  items: Array<Omit<SignalItem, "title"> & { title?: string }>;
  dossiers?: Record<string, Omit<SignalDossierRecord, "signalId">>;
  tools?: IndieToolItem[];
}
