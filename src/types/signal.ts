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
  | "appstore";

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
  publishedAt: string;
  topics?: string[];
  translations?: SignalTranslations;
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
  tools?: IndieToolItem[];
}
