import type { Locale } from "@/i18n/config";
import type { BoardIslandCopy } from "@/i18n/island-copy";
import type { TabFilter } from "@/lib/radar-view-state";
import type {
  ClientSignalItem,
  SignalCategory,
  SourcePlatform,
} from "@/types/signal";

export type BoardTabCounts = Record<
  "top" | "all" | "revenue" | "launch" | "pain_point" | "ai_trend",
  number
>;

export type BoardPlatformCountBreakdown = {
  all: number;
  top: number;
} & Partial<Record<SignalCategory, number>>;

export type BoardPlatformCounts = Partial<
  Record<SourcePlatform, BoardPlatformCountBreakdown>
>;

export interface DeferredBoardFilterCounts {
  tabCounts: BoardTabCounts;
  platformCounts: BoardPlatformCounts;
  defaultTagCounts: Array<[string, number]>;
}

export interface BoardPlatformOption {
  platform: SourcePlatform;
  tabCount: number;
  totalCount: number;
}

export interface SavedFeedbackNotice {
  tone: "success" | "error";
  message: string;
}

export interface BoardFilterState {
  activeTab: TabFilter;
  activePlatform: SourcePlatform | null;
  activeTag: string | null;
  tagsExpanded: boolean;
  searchQuery: string;
}

export interface ComputePlatformOptionsParams {
  deferredLoaded: boolean;
  initialPlatformCounts?: BoardPlatformCounts;
  activeTab: TabFilter;
  items: readonly ClientSignalItem[];
  tabScopedItems: readonly ClientSignalItem[];
}

export interface ComputeTagCountsParams {
  deferredLoaded: boolean;
  initialDefaultTagCounts?: Array<[string, number]>;
  activeTab: TabFilter;
  defaultTab: TabFilter;
  activePlatform: SourcePlatform | null;
  platformScopedItems: readonly ClientSignalItem[];
}

export interface ComputeRemainingDailyParams {
  isHubPage: boolean;
  isArchiveRoute: boolean;
  activeTab: TabFilter;
  activePlatform: SourcePlatform | null;
  activeTag: string | null;
  searchQuery: string;
  items: readonly ClientSignalItem[];
}

export interface PlatformTabCheckParams {
  nextTab: TabFilter;
  activePlatform: SourcePlatform | null;
  deferredLoaded: boolean;
  initialPlatformCounts?: BoardPlatformCounts;
  items: readonly ClientSignalItem[];
  savedSnapshots: Record<string, ClientSignalItem>;
}

export interface ResolvePlatformSelectionParams {
  platform: SourcePlatform;
  activePlatform: SourcePlatform | null;
  activeTab: TabFilter;
  activeTag: string | null;
  deferredLoaded: boolean;
  initialPlatformCounts?: BoardPlatformCounts;
  items: readonly ClientSignalItem[];
  tabScopedItems: readonly ClientSignalItem[];
}

export interface ResolveTagSelectionParams {
  tag: string;
  activeTag: string | null;
  activeTab: TabFilter;
  defaultTab: TabFilter;
  activePlatform: SourcePlatform | null;
  deferredLoaded: boolean;
  initialDefaultTagCounts?: Array<[string, number]>;
  platformScopedItems: readonly ClientSignalItem[];
  savedItems: readonly ClientSignalItem[];
}

export interface DeferredSeoSignalLink {
  id: string;
  href: string;
  title: string;
  badge: string;
}

export interface BoardFilterIslandProps {
  locale: Locale;
  activeDate: string;
  latestDate?: string;
  isArchiveRoute?: boolean;
  hubKind?: "topic" | "source";
  hubSlug?: string;
  items: ClientSignalItem[];
  extraLinkItems?: ClientSignalItem[];
  deferredItemsUrl?: string;
  deferredScriptId?: string;
  deferredSeoLinks?: readonly DeferredSeoSignalLink[];
  deferredRemainingCount?: number;
  initialTabCounts?: BoardTabCounts;
  initialPlatformCounts?: BoardPlatformCounts;
  initialDefaultTagCounts?: Array<[string, number]>;
  copy: BoardIslandCopy;
  turnstileSiteKey?: string;
  siteUrl?: string;
}
