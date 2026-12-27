import {
  AFR_SEARCH_CHANGE_EVENT,
  type SearchChangeDetail,
} from "@/lib/island-events";
import type { TabFilter } from "@/lib/radar-view-state";
import type { ClientSignalItem, SourcePlatform } from "@/types/signal";
import type {
  BoardPlatformCounts,
  BoardPlatformOption,
  BoardTabCounts,
  ComputePlatformOptionsParams,
  ComputeRemainingDailyParams,
  ComputeTagCountsParams,
  DeferredBoardFilterCounts,
  PlatformTabCheckParams,
  ResolvePlatformSelectionParams,
  ResolveTagSelectionParams,
} from "./types";

export const PLATFORM_ORDER: SourcePlatform[] = [
  "trustmrr",
  "empireflippers",
  "acquire",
  "microns",
  "skool",
  "appstore",
  "shopifyapps",
  "apify",
  "reddit",
  "producthunt",
  "github",
  "hackernews",
  "indiehackers",
];

export const COLLAPSED_TAG_LIMIT = 10;

export function triggerBrowserDownload(
  filename: string,
  content: string,
  mimeType: string
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function syncSearchToHeader(nextQuery: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<SearchChangeDetail>(AFR_SEARCH_CHANGE_EVENT, {
      detail: { query: nextQuery, source: "board" },
    })
  );
}

export function buildDeferredBoardFilterCounts(
  fullItems: readonly ClientSignalItem[],
  defaultTab: "top" | "all" = "top"
): DeferredBoardFilterCounts {
  const tabCounts: BoardTabCounts = {
    top: 0,
    all: fullItems.length,
    revenue: 0,
    launch: 0,
    pain_point: 0,
    ai_trend: 0,
  };
  const platformCounts: BoardPlatformCounts = {};
  const tagMap = new Map<string, number>();

  for (const item of fullItems) {
    if (item.isTopPick) tabCounts.top += 1;
    tabCounts[item.category] += 1;

    let platEntry = platformCounts[item.sourcePlatform];
    if (!platEntry) {
      platEntry = { all: 0, top: 0 };
      platformCounts[item.sourcePlatform] = platEntry;
    }
    platEntry.all += 1;
    if (item.isTopPick) platEntry.top += 1;
    platEntry[item.category] = (platEntry[item.category] ?? 0) + 1;

    if (defaultTab === "all" || item.isTopPick) {
      for (const tag of item.tags) {
        tagMap.set(tag, (tagMap.get(tag) ?? 0) + 1);
      }
    }
  }

  return {
    tabCounts,
    platformCounts,
    defaultTagCounts: Array.from(tagMap.entries()).sort((a, b) => b[1] - a[1]),
  };
}

export function mergeInitialAndExtraItems(
  initialItems: ClientSignalItem[],
  extraItems: ClientSignalItem[]
): ClientSignalItem[] {
  if (extraItems.length === 0) return initialItems;
  const seen = new Set(initialItems.map((it) => it.id));
  const merged = [...initialItems];
  for (const it of extraItems) {
    if (!seen.has(it.id)) {
      seen.add(it.id);
      merged.push(it);
    }
  }
  return merged;
}

export function resolveSavedSignalItems(
  items: readonly ClientSignalItem[],
  savedSnapshots: Record<string, ClientSignalItem>
): ClientSignalItem[] {
  const liveById = new Map(items.map((it) => [it.id, it]));
  return Object.values(savedSnapshots)
    .map((snap) => liveById.get(snap.id) ?? snap)
    .sort((a, b) =>
      a.dateKey !== b.dateKey
        ? b.dateKey.localeCompare(a.dateKey)
        : b.score - a.score
    );
}

export function filterTabScopedItems(
  items: ClientSignalItem[],
  savedItems: ClientSignalItem[],
  activeTab: TabFilter
): ClientSignalItem[] {
  if (activeTab === "saved") return savedItems;
  return items.filter((item) => {
    if (activeTab === "top") return item.isTopPick;
    if (activeTab === "all") return true;
    return item.category === activeTab;
  });
}

export function computePlatformOptions({
  deferredLoaded,
  initialPlatformCounts,
  activeTab,
  items,
  tabScopedItems,
}: ComputePlatformOptionsParams): BoardPlatformOption[] {
  if (!deferredLoaded && initialPlatformCounts && activeTab !== "saved") {
    return PLATFORM_ORDER.filter(
      (p) => (initialPlatformCounts[p]?.all ?? 0) > 0
    ).map((p) => {
      const entry = initialPlatformCounts[p]!;
      const tabCount =
        activeTab === "all"
          ? entry.all
          : activeTab === "top"
            ? entry.top
            : (entry[activeTab] ?? 0);
      return { platform: p, tabCount, totalCount: entry.all };
    });
  }

  const totalByPlat = new Map<SourcePlatform, number>();
  const tabByPlat = new Map<SourcePlatform, number>();
  for (const item of items) {
    totalByPlat.set(
      item.sourcePlatform,
      (totalByPlat.get(item.sourcePlatform) ?? 0) + 1
    );
  }
  for (const item of tabScopedItems) {
    tabByPlat.set(
      item.sourcePlatform,
      (tabByPlat.get(item.sourcePlatform) ?? 0) + 1
    );
  }

  return PLATFORM_ORDER.filter((p) => (totalByPlat.get(p) ?? 0) > 0).map(
    (p) => ({
      platform: p,
      tabCount: tabByPlat.get(p) ?? 0,
      totalCount: totalByPlat.get(p) ?? 0,
    })
  );
}

export function computeTagCounts({
  deferredLoaded,
  initialDefaultTagCounts,
  activeTab,
  defaultTab,
  activePlatform,
  platformScopedItems,
}: ComputeTagCountsParams): Array<[string, number]> {
  if (
    !deferredLoaded &&
    initialDefaultTagCounts &&
    activeTab === defaultTab &&
    activePlatform === null
  ) {
    return initialDefaultTagCounts;
  }
  const map = new Map<string, number>();
  for (const item of platformScopedItems) {
    for (const tag of item.tags) {
      map.set(tag, (map.get(tag) ?? 0) + 1);
    }
  }
  return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
}

export function computeDisplayedTags(
  tagCounts: Array<[string, number]>,
  tagsExpanded: boolean,
  activeTag: string | null
): Array<[string, number]> {
  if (tagsExpanded || tagCounts.length <= COLLAPSED_TAG_LIMIT) {
    return tagCounts;
  }
  const topSlice = tagCounts.slice(0, COLLAPSED_TAG_LIMIT);
  if (activeTag && !topSlice.some(([t]) => t === activeTag)) {
    const activeEntry = tagCounts.find(([t]) => t === activeTag);
    if (activeEntry) {
      return [...topSlice.slice(0, COLLAPSED_TAG_LIMIT - 1), activeEntry];
    }
  }
  return topSlice;
}

export function filterBoardItems(
  platformScopedItems: readonly ClientSignalItem[],
  activeTag: string | null,
  searchQuery: string
): ClientSignalItem[] {
  const q = searchQuery.trim().toLowerCase();
  return platformScopedItems.filter((item) => {
    if (activeTag && !item.tags.includes(activeTag)) return false;
    if (!q) return true;
    const haystack = [
      item.title,
      item.titleZh,
      item.titleOrig,
      item.whatItIs,
      item.businessSignal,
      item.indieTakeaway,
      item.metricsBadge,
      item.sourceUrl,
      item.productUrl ?? "",
      ...item.tags,
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function computeRemainingDailyItems({
  isHubPage,
  isArchiveRoute,
  activeTab,
  activePlatform,
  activeTag,
  searchQuery,
  items,
}: ComputeRemainingDailyParams): ClientSignalItem[] {
  if (
    isHubPage ||
    isArchiveRoute ||
    activeTab !== "top" ||
    activePlatform !== null ||
    activeTag !== null ||
    searchQuery.trim().length > 0
  ) {
    return [];
  }
  return items.filter((item) => !item.isTopPick);
}

export function computeTabBadgeCount({
  tabId,
  deferredLoaded,
  initialTabCounts,
  items,
}: {
  tabId: TabFilter;
  deferredLoaded: boolean;
  initialTabCounts?: BoardTabCounts;
  items: readonly ClientSignalItem[];
}): number {
  const liveCount =
    tabId === "top"
      ? items.filter((i) => i.isTopPick).length
      : tabId === "all"
        ? items.length
        : items.filter((i) => i.category === tabId).length;
  return !deferredLoaded && initialTabCounts && tabId in initialTabCounts
    ? initialTabCounts[tabId as keyof BoardTabCounts]
    : liveCount;
}

export function computeAllSourcesBadgeCount({
  activeTab,
  deferredLoaded,
  initialTabCounts,
  savedItemsCount,
  itemsCount,
  tabScopedItemsCount,
}: {
  activeTab: TabFilter;
  deferredLoaded: boolean;
  initialTabCounts?: BoardTabCounts;
  savedItemsCount: number;
  itemsCount: number;
  tabScopedItemsCount: number;
}): number {
  if (activeTab === "saved") return savedItemsCount;
  if (activeTab === "top" || activeTab === "all") {
    return !deferredLoaded && initialTabCounts
      ? initialTabCounts.all
      : itemsCount;
  }
  return !deferredLoaded && initialTabCounts && activeTab in initialTabCounts
    ? initialTabCounts[activeTab as keyof BoardTabCounts]
    : tabScopedItemsCount;
}

export function shouldClearPlatformOnTabChange({
  nextTab,
  activePlatform,
  deferredLoaded,
  initialPlatformCounts,
  items,
  savedSnapshots,
}: PlatformTabCheckParams): boolean {
  if (!activePlatform || nextTab === "all") return false;
  const hasMatchInTab =
    !deferredLoaded && initialPlatformCounts && nextTab !== "saved"
      ? (nextTab === "top"
          ? (initialPlatformCounts[activePlatform]?.top ?? 0)
          : (initialPlatformCounts[activePlatform]?.[nextTab] ?? 0)) > 0
      : items.some(
          (i) =>
            i.sourcePlatform === activePlatform &&
            (nextTab === "top"
              ? i.isTopPick
              : nextTab === "saved"
                ? Boolean(savedSnapshots[i.id])
                : i.category === nextTab)
        );
  return !hasMatchInTab;
}

export function resolvePlatformSelection({
  platform,
  activePlatform,
  activeTab,
  activeTag,
  deferredLoaded,
  initialPlatformCounts,
  items,
  tabScopedItems,
}: ResolvePlatformSelectionParams): {
  cleared: boolean;
  nextTab: TabFilter;
  clearTag: boolean;
} {
  if (activePlatform === platform) {
    return { cleared: true, nextTab: activeTab, clearTag: false };
  }
  const preloadedEntry =
    !deferredLoaded && activeTab !== "saved"
      ? initialPlatformCounts?.[platform]
      : undefined;
  const totalCount = preloadedEntry
    ? preloadedEntry.all
    : items.filter((i) => i.sourcePlatform === platform).length;
  const tabCount =
    preloadedEntry && activeTab !== "saved"
      ? activeTab === "all"
        ? preloadedEntry.all
        : activeTab === "top"
          ? preloadedEntry.top
          : (preloadedEntry[activeTab] ?? 0)
      : tabScopedItems.filter((i) => i.sourcePlatform === platform).length;
  const shouldSwitchToAll =
    (activeTab === "top" && totalCount > tabCount) || tabCount === 0;
  const nextTab: TabFilter = shouldSwitchToAll ? "all" : activeTab;
  const targetPool = shouldSwitchToAll ? items : tabScopedItems;
  const clearTag =
    deferredLoaded &&
    Boolean(activeTag) &&
    !targetPool.some(
      (i) => i.sourcePlatform === platform && i.tags.includes(activeTag!)
    );
  return { cleared: false, nextTab, clearTag };
}

export function resolveTagSelection({
  tag,
  activeTag,
  activeTab,
  defaultTab,
  activePlatform,
  deferredLoaded,
  initialDefaultTagCounts,
  platformScopedItems,
  savedItems,
}: ResolveTagSelectionParams): {
  action: "clear" | "select";
  nextTag: string | null;
  nextTab: TabFilter;
  clearPlatform: boolean;
} {
  if (activeTag === tag) {
    return {
      action: "clear",
      nextTag: null,
      nextTab: activeTab,
      clearPlatform: false,
    };
  }
  const hasInDefaultPreloaded =
    !deferredLoaded &&
    activeTab === defaultTab &&
    activePlatform === null &&
    Boolean(initialDefaultTagCounts?.some(([t]) => t === tag));
  if (
    hasInDefaultPreloaded ||
    platformScopedItems.some((i) => i.tags.includes(tag))
  ) {
    return {
      action: "select",
      nextTag: tag,
      nextTab: activeTab,
      clearPlatform: false,
    };
  }
  const keepSavedTab =
    activeTab === "saved" && savedItems.some((i) => i.tags.includes(tag));
  return {
    action: "select",
    nextTag: tag,
    nextTab: keepSavedTab ? activeTab : "all",
    clearPlatform: true,
  };
}
