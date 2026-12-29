import type { D1Executor } from "@/db/d1";
import type { Locale } from "@/i18n/config";
import type { CorpusRuntimeSnapshot } from "@/lib/corpus-meta";
import {
  INDEXABLE_SIGNAL_MIN_SCORE,
  isIndexableSignalDetail,
} from "@/lib/seo";
import type { TopicSlug } from "@/lib/seo-taxonomy";
import type { SignalBenchmarkStats } from "@/lib/signal-intel";
import type {
  ClientSignalItem,
  DailyOverview,
  IndieToolItem,
  LocalizedSignalDossier,
  MetricType,
  SignalCategory,
  SignalDossierMetrics,
  SignalItem,
  SignalTranslations,
  SourcePlatform,
  SummaryTranslations,
} from "@/types/signal";

export const DEGRADED_RESPONSE_HEADER = "X-Radar-Degraded";

export type RadarStorageMode = "d1" | "local-fallback";

export interface RepoQueryContext {
  d1?: D1Executor | null;
  env?: Record<string, unknown> | null;
  /** Optional pre-loaded `corpus_meta` runtime snapshot to deduplicate concurrent reads in a single request */
  corpusSnapshot?: CorpusRuntimeSnapshot | null;
}

export interface HubContext {
  kind: "topic" | "source";
  slug: string;
  label: string;
  seoTitle: string;
  h1: string;
  description: string;
  totalSignals: number;
  revenueCount: number;
  painPointCount: number;
  avgScore: number;
  latestDateKey: string;
}

export interface ActiveTopicStat {
  slug: TopicSlug;
  count: number;
  revenueCount: number;
  lastModifiedDate: string;
  avgScore?: number;
}

export interface ActiveSourceStat {
  platform: SourcePlatform;
  count: number;
  revenueCount: number;
  lastModifiedDate: string;
  avgScore?: number;
}

export interface HubDirectory {
  topics: ActiveTopicStat[];
  sources: ActiveSourceStat[];
}

export interface RadarPagePayload {
  locale: Locale;
  storageMode: RadarStorageMode;
  isArchiveRoute?: boolean;
  availableDates: string[];
  activeDate: string;
  overview: DailyOverview;
  items: SignalItem[];
  weeklyRevenueLeaders?: SignalItem[];
  tools?: IndieToolItem[];
  hub?: HubContext;
  hubDirectory?: HubDirectory;
}

export interface RawSignalRecord {
  id: string;
  dateKey: string;
  titleZh: string;
  titleOrig: string;
  category: SignalCategory;
  whatItIs: string;
  businessSignal: string;
  indieTakeaway: string;
  metricsBadge: string;
  metricType: MetricType;
  tags: string[];
  topics: TopicSlug[];
  seoSlug?: string;
  score: number;
  isTopPick: boolean;
  sourcePlatform: SourcePlatform;
  sourceSublabel: string;
  sourceUrl: string;
  publishedAt: string;
  hasDossier?: boolean;
  translations?: SignalTranslations | null;
}

export interface RawDailyOverviewRecord {
  dateKey: string;
  scannedCount: number;
  selectedCount: number;
  estimatedReadMinutes: number;
  summaryNote: string;
  summaryTranslations?: SummaryTranslations | null;
  updatedAt?: string;
}

export interface NarrowD1SignalRow {
  id: string;
  date_key: string;
  title_zh: string;
  title_orig: string;
  category: string;
  what_it_is: string;
  business_signal: string;
  indie_takeaway: string;
  metrics_badge: string;
  metric_type: string;
  tags_json: string;
  topics_json: string;
  seo_slug: string;
  score: number;
  is_top_pick: number | boolean;
  source_platform: string;
  source_sublabel: string;
  source_url: string;
  published_at: string;
  meta_json?: string | null;
  locale_json?: string | null;
  en_title?: string | null;
  en_badge?: string | null;
  en_biz?: string | null;
  translations_json?: string | null;
}

export interface D1HubStatRow {
  hub_key: string;
  kind: string;
  slug: string;
  signal_count: number;
  revenue_count: number;
  last_modified_date: string;
}

export interface D1DailyOverviewRow {
  date_key: string;
  scanned_count: number;
  selected_count: number;
  estimated_read_minutes: number;
  summary_note: string;
  summary_translations_json: string;
  updated_at?: string | null;
}

export const ARCHIVE_DATES_LIMIT = 365;
export const RECENT_CORPUS_CACHE_LIMIT = 360;
export const HUB_DISPLAY_ITEMS_LIMIT = 60;
export const WORKER_DAILY_DISPLAY_ITEMS_LIMIT = 60;
export const WORKER_DAILY_SCAN_ITEMS_LIMIT = 140;
export const SITEMAP_SIGNALS_LIMIT = 5000;
export { INDEXABLE_SIGNAL_MIN_SCORE, isIndexableSignalDetail };
export const STATIC_PREBUILD_SIGNALS_LIMIT = 60;
export const HOME_INITIAL_SSR_LIMIT = 15;
export const HUB_ARCHIVE_INITIAL_SSR_LIMIT = 18;

export const CORPUS_MEMORY_TTL_MS = 60_000;
export const CORPUS_META_MEMORY_TTL_MS = 10 * 60_000;
export const CORPUS_META_MEMORY_KEY = "afr-corpus-runtime-snapshot:d1";
export const MAX_REPO_MEMORY_CACHE_ENTRIES = 32;
export const MAX_SLUG_MEMORY_CACHE_ENTRIES = 1024;

export const DAILY_PRIORITY_PLATFORM_FLOORS: Readonly<
  Partial<Record<SourcePlatform, number>>
> = {
  producthunt: 10,
  hackernews: 10,
  appstore: 10,
  github: 8,
  reddit: 6,
  trustmrr: 4,
  acquire: 4,
  empireflippers: 4,
  microns: 3,
  skool: 3,
  shopifyapps: 3,
  apify: 3,
  indiehackers: 3,
};

export const DAILY_PLATFORM_SOFT_CAPS: Readonly<
  Partial<Record<SourcePlatform, number>>
> = {
  producthunt: 12,
  hackernews: 12,
  appstore: 10,
  github: 10,
  reddit: 10,
  trustmrr: 8,
  acquire: 6,
  empireflippers: 6,
  microns: 6,
  skool: 6,
  shopifyapps: 6,
  apify: 6,
  indiehackers: 6,
};

export interface DailyBalanceCandidate {
  id: string;
  category: string;
  score: number;
  sourcePlatform?: string | null;
  source_platform?: string | null;
  sourceSublabel?: string | null;
  source_sublabel?: string | null;
  metricsBadge?: string | null;
  metrics_badge?: string | null;
}

export interface SelectBalancedDailyOptions {
  platformFloors?: Readonly<Partial<Record<string, number>>>;
  platformSoftCaps?: Readonly<Partial<Record<string, number>>>;
}

export type DailyArchiveResolution =
  | { status: "ok"; payload: RadarPagePayload; degraded: boolean }
  | { status: "not_found"; degraded: false }
  | { status: "error"; degraded: true };

export const SEARCH_QUERY_MAX_LENGTH = 64;
export const SEARCH_DEFAULT_LIMIT = 24;
export const SEARCH_MAX_LIMIT = 30;
export const SEARCH_RATE_WINDOW_MS = 60_000;
export const SEARCH_MAX_REQUESTS_PER_WINDOW = 30;

export interface SearchSignalsParams {
  query: string;
  locale: Locale;
  category?: SignalCategory;
  platform?: SourcePlatform;
  limit?: number;
}

export interface SearchSignalsResult {
  storageMode: RadarStorageMode;
  items: SignalItem[];
  degraded?: boolean;
}

export interface IndexableSignalEntry {
  id: string;
  slug: string;
  dateKey: string;
  score: number;
  /** Optional UTC ISO-8601 timestamp from `signal_dossiers.updated_at` when a deep dossier was distilled/updated. */
  updatedAt?: string;
}

export interface StoredSignalDossierPayload {
  content?: Partial<LocalizedSignalDossier> | null;
  metrics?: Partial<SignalDossierMetrics> | null;
  needsLightTwConvert?: boolean;
  updatedAt?: string;
}

export interface SignalDetailPayload {
  locale: Locale;
  storageMode: RadarStorageMode;
  item: SignalItem;
  benchmark: SignalBenchmarkStats;
  relatedItems: SignalItem[];
  relatedScope?: "topic" | "category";
  primaryTopicSlug?: TopicSlug | null;
  storedDossier?: StoredSignalDossierPayload | null;
  tools?: IndieToolItem[];
  hubDirectory: HubDirectory;
  latestDateKey: string;
}

export interface SitemapSignalShardSummary {
  totalCount: number;
  shardDates: string[];
}

export interface ResolvedSignalSlug {
  id: string;
  canonicalSlug: string;
}

export type SignalSlugLookupResult =
  | { status: "found"; hit: ResolvedSignalSlug; degraded: boolean }
  | { status: "not_found"; degraded: false }
  | { status: "error"; degraded: true };

export type SignalDetailResolution =
  | {
      status: "ok";
      payload: SignalDetailPayload;
      canonicalSlug: string;
      degraded: boolean;
    }
  | {
      status: "redirect";
      canonicalSlug: string;
      payload: SignalDetailPayload;
      degraded: boolean;
    }
  | { status: "not_found"; degraded: false }
  | { status: "error"; degraded: true };

export type ClientRadarPagePayload = Omit<
  RadarPagePayload,
  "items" | "weeklyRevenueLeaders" | "tools"
> & {
  items: ClientSignalItem[];
  weeklyRevenueLeaders?: ClientSignalItem[];
  tools?: IndieToolItem[];
};

export type ClientSignalDetailPayload = Omit<
  SignalDetailPayload,
  "item" | "relatedItems" | "tools" | "storedDossier"
> & {
  item: ClientSignalItem;
  relatedItems: ClientSignalItem[];
  tools?: IndieToolItem[];
};
