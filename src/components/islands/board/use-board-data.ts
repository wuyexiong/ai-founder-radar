import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Locale } from "@/i18n/config";
import {
  sanitizeSearchQueryPreview,
  trackRadarEvent,
} from "@/lib/analytics";
import {
  AFR_SAVED_STATE_EVENT,
  loadSavedSnapshotsFromStorage,
  type SavedStateDetail,
  writeSavedSnapshotsToStorage,
} from "@/lib/island-events";
import type { TabFilter } from "@/lib/radar-view-state";
import type {
  ClientSignalItem,
  SignalCategory,
  SourcePlatform,
} from "@/types/signal";
import {
  computeDisplayedTags,
  computePlatformOptions,
  computeRemainingDailyItems,
  computeTagCounts,
  filterBoardItems,
  filterTabScopedItems,
  mergeInitialAndExtraItems,
  resolveSavedSignalItems,
} from "./filter-counts";
import type { BoardPlatformCounts } from "./types";

export function useSavedBoardSnapshots({
  items,
  activeTab,
  locale,
}: {
  items: ClientSignalItem[];
  activeTab: TabFilter;
  locale: Locale;
}) {
  const [savedSnapshots, setSavedSnapshots] = useState<
    Record<string, ClientSignalItem>
  >({});

  useEffect(() => {
    const refreshFromStorage = () => {
      const { nextMap, migrated } = loadSavedSnapshotsFromStorage(items);
      if (migrated) writeSavedSnapshotsToStorage(nextMap);
      setSavedSnapshots(nextMap);
    };
    refreshFromStorage();

    if (typeof window === "undefined") return;
    const onPageShow = () => refreshFromStorage();
    const onStorage = (ev: StorageEvent) => {
      if (!ev.key || ev.key.startsWith("afr-")) {
        refreshFromStorage();
      }
    };
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("storage", onStorage);
    };
  }, [items]);

  const savedItems = useMemo(
    () => resolveSavedSignalItems(items, savedSnapshots),
    [items, savedSnapshots]
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.dispatchEvent(
      new CustomEvent<SavedStateDetail>(AFR_SAVED_STATE_EVENT, {
        detail: {
          count: savedItems.length,
          savedTabActive: activeTab === "saved",
        },
      })
    );
  }, [savedItems.length, activeTab]);

  const toggleBookmark = (targetItem: ClientSignalItem) => {
    // Re-read fresh storage baseline before mutating so bfcache / background tabs never clobber bookmarks saved on detail pages
    const freshBase = loadSavedSnapshotsFromStorage(items).nextMap;
    const willSave = !Boolean(freshBase[targetItem.id]);
    trackRadarEvent("signal_bookmark", {
      signal_id: targetItem.id,
      platform: targetItem.sourcePlatform,
      category: targetItem.category,
      action: willSave ? "save" : "remove",
      locale,
    });
    const next = { ...freshBase };
    if (next[targetItem.id]) delete next[targetItem.id];
    else next[targetItem.id] = targetItem;
    writeSavedSnapshotsToStorage(next);
    setSavedSnapshots(next);
  };

  return { savedSnapshots, setSavedSnapshots, savedItems, toggleBookmark };
}

export function useDerivedBoardFilters({
  items,
  extraLinkItems,
  savedItems,
  activeTab,
  defaultTab,
  activePlatform,
  activeTag,
  tagsExpanded,
  searchQuery,
  isHubPage,
  isArchiveRoute,
  deferredLoaded,
  initialPlatformCounts,
  initialDefaultTagCounts,
}: {
  items: ClientSignalItem[];
  extraLinkItems: ClientSignalItem[];
  savedItems: ClientSignalItem[];
  activeTab: TabFilter;
  defaultTab: TabFilter;
  activePlatform: SourcePlatform | null;
  activeTag: string | null;
  tagsExpanded: boolean;
  searchQuery: string;
  isHubPage: boolean;
  isArchiveRoute: boolean;
  deferredLoaded: boolean;
  initialPlatformCounts?: BoardPlatformCounts;
  initialDefaultTagCounts?: Array<[string, number]>;
}) {
  const tabScopedItems = useMemo(
    () => filterTabScopedItems(items, savedItems, activeTab),
    [items, savedItems, activeTab]
  );

  const platformOptions = useMemo(
    () =>
      computePlatformOptions({
        deferredLoaded,
        initialPlatformCounts,
        activeTab,
        items,
        tabScopedItems,
      }),
    [deferredLoaded, initialPlatformCounts, activeTab, items, tabScopedItems]
  );

  const platformScopedItems = useMemo(
    () =>
      activePlatform
        ? tabScopedItems.filter((item) => item.sourcePlatform === activePlatform)
        : tabScopedItems,
    [tabScopedItems, activePlatform]
  );

  const tagCounts = useMemo(
    () =>
      computeTagCounts({
        deferredLoaded,
        initialDefaultTagCounts,
        activeTab,
        defaultTab,
        activePlatform,
        platformScopedItems,
      }),
    [
      deferredLoaded,
      initialDefaultTagCounts,
      activeTab,
      defaultTab,
      activePlatform,
      platformScopedItems,
    ]
  );

  const displayedTags = useMemo(
    () => computeDisplayedTags(tagCounts, tagsExpanded, activeTag),
    [tagCounts, tagsExpanded, activeTag]
  );

  const filteredItems = useMemo(
    () => filterBoardItems(platformScopedItems, activeTag, searchQuery),
    [platformScopedItems, activeTag, searchQuery]
  );

  const remainingDailyItems = useMemo(
    () =>
      computeRemainingDailyItems({
        isHubPage,
        isArchiveRoute,
        activeTab,
        activePlatform,
        activeTag,
        searchQuery,
        items,
      }),
    [
      isHubPage,
      isArchiveRoute,
      activeTab,
      activePlatform,
      activeTag,
      searchQuery,
      items,
    ]
  );

  const allKnownById = useMemo(() => {
    const map = new Map<string, ClientSignalItem>();
    for (const it of items) map.set(it.id, it);
    for (const it of extraLinkItems) map.set(it.id, it);
    return map;
  }, [items, extraLinkItems]);

  return {
    tabScopedItems,
    platformOptions,
    platformScopedItems,
    tagCounts,
    displayedTags,
    filteredItems,
    remainingDailyItems,
    allKnownById,
  };
}

export function useDeferredBoardItems({
  initialItems,
  deferredItemsUrl,
  deferredScriptId,
  activeTab,
  defaultTab,
  activePlatform,
  activeTag,
  searchQuery,
}: {
  initialItems: ClientSignalItem[];
  deferredItemsUrl?: string;
  deferredScriptId?: string;
  activeTab: TabFilter;
  defaultTab: TabFilter;
  activePlatform: SourcePlatform | null;
  activeTag: string | null;
  searchQuery: string;
}) {
  const hasDeferredSource = Boolean(deferredItemsUrl || deferredScriptId);
  const [extraItems, setExtraItems] = useState<ClientSignalItem[]>([]);
  const [deferredLoaded, setDeferredLoaded] = useState(!hasDeferredSource);
  const [deferredLoading, setDeferredLoading] = useState(false);

  const deferredSentinelRef = useRef<HTMLDivElement>(null);
  const deferredFetchStartedRef = useRef(false);

  const items = useMemo(
    () => mergeInitialAndExtraItems(initialItems, extraItems),
    [initialItems, extraItems]
  );

  const ensureDeferredItemsLoaded = (): ClientSignalItem[] | null => {
    if (
      !hasDeferredSource ||
      deferredLoaded ||
      deferredFetchStartedRef.current ||
      typeof window === "undefined"
    ) {
      return null;
    }

    if (deferredScriptId && typeof document !== "undefined") {
      deferredFetchStartedRef.current = true;
      try {
        const scriptEl = document.getElementById(deferredScriptId);
        const rawText = scriptEl?.textContent;
        if (rawText) {
          const parsed = JSON.parse(rawText) as {
            items?: ClientSignalItem[];
          } | null;
          if (Array.isArray(parsed?.items)) {
            setExtraItems(parsed.items);
            setDeferredLoaded(true);
            return parsed.items;
          }
        }
      } catch {
        // ignore malformed inline payload
      }
      deferredFetchStartedRef.current = false;
      if (!deferredItemsUrl) return null;
    }

    if (!deferredItemsUrl) return null;
    deferredFetchStartedRef.current = true;
    setDeferredLoading(true);
    void fetch(deferredItemsUrl, { method: "GET" })
      .then((res) => (res.ok ? res.json() : null))
      .then((raw: unknown) => {
        const data = raw as { items?: ClientSignalItem[] } | null;
        if (Array.isArray(data?.items)) {
          setExtraItems(data.items);
          setDeferredLoaded(true);
        } else {
          deferredFetchStartedRef.current = false;
        }
      })
      .catch(() => {
        deferredFetchStartedRef.current = false;
      })
      .finally(() => {
        setDeferredLoading(false);
      });
    return null;
  };

  const ensureDeferredRef = useRef(ensureDeferredItemsLoaded);
  ensureDeferredRef.current = ensureDeferredItemsLoaded;

  useEffect(() => {
    if (!hasDeferredSource || deferredLoaded) return;
    if (
      activeTab !== defaultTab ||
      activePlatform !== null ||
      activeTag !== null ||
      searchQuery.trim().length > 0
    ) {
      ensureDeferredRef.current();
    }
  }, [
    hasDeferredSource,
    deferredLoaded,
    activeTab,
    defaultTab,
    activePlatform,
    activeTag,
    searchQuery,
  ]);

  useEffect(() => {
    if (
      !hasDeferredSource ||
      deferredLoaded ||
      typeof window === "undefined" ||
      typeof IntersectionObserver === "undefined"
    ) {
      return;
    }
    const sentinel = deferredSentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          ensureDeferredRef.current();
        }
      },
      { rootMargin: "600px 0px" }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasDeferredSource, deferredLoaded]);

  return {
    items,
    hasDeferredSource,
    deferredLoaded,
    deferredLoading,
    deferredSentinelRef,
    ensureDeferredItemsLoaded,
    ensureDeferredRef,
  };
}

export function useCrossArchiveSearch({
  locale,
  activeTab,
  activePlatform,
  activeTag,
  hubKind,
  hubSlug,
  searchQuery,
  filteredItems,
}: {
  locale: Locale;
  activeTab: TabFilter;
  activePlatform: SourcePlatform | null;
  activeTag: string | null;
  hubKind?: "topic" | "source";
  hubSlug?: string;
  searchQuery: string;
  filteredItems: ClientSignalItem[];
}) {
  const [archiveSearchResults, setArchiveSearchResults] = useState<
    ClientSignalItem[]
  >([]);
  const [completedSearchKey, setCompletedSearchKey] = useState("");

  const filteredItemsRef = useRef(filteredItems);
  filteredItemsRef.current = filteredItems;

  const trimmedSearch = searchQuery.trim().slice(0, 64);
  const activeSearchCategory: SignalCategory | undefined =
    activeTab === "revenue" ||
    activeTab === "launch" ||
    activeTab === "pain_point" ||
    activeTab === "ai_trend"
      ? activeTab
      : undefined;
  const activeSearchPlatform: SourcePlatform | undefined =
    activePlatform ??
    (hubKind === "source" ? (hubSlug as SourcePlatform) : undefined);

  const searchRequestKey =
    trimmedSearch.length >= 2
      ? `${locale}|${activeSearchCategory ?? ""}|${activeSearchPlatform ?? ""}|${trimmedSearch.toLowerCase()}`
      : "";
  const isCrossSearchPending =
    Boolean(searchRequestKey) && completedSearchKey !== searchRequestKey;

  useEffect(() => {
    if (!searchRequestKey) {
      setArchiveSearchResults([]);
      setCompletedSearchKey("");
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const searchParams = new URLSearchParams({
          q: trimmedSearch,
          locale,
          limit: "24",
        });
        if (activeSearchCategory) {
          searchParams.set("category", activeSearchCategory);
        }
        if (activeSearchPlatform) {
          searchParams.set("platform", activeSearchPlatform);
        }

        const res = await fetch(
          `/api/signals/search?${searchParams.toString()}`,
          { method: "GET", signal: controller.signal }
        );
        if (controller.signal.aborted) return;

        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          items?: ClientSignalItem[];
        } | null;
        if (controller.signal.aborted) return;

        const nextItems = Array.isArray(data?.items) ? data.items : [];
        setArchiveSearchResults(nextItems);
        setCompletedSearchKey(searchRequestKey);
        trackRadarEvent("search_query", {
          query_length: trimmedSearch.length,
          query_preview: sanitizeSearchQueryPreview(trimmedSearch),
          archive_hits: nextItems.length,
          local_hits: filteredItemsRef.current.length,
          zero_results:
            nextItems.length === 0 && filteredItemsRef.current.length === 0,
          category: activeSearchCategory ?? "all",
          platform: activeSearchPlatform ?? "all",
          locale,
        });
      } catch {
        if (controller.signal.aborted) return;
        setArchiveSearchResults([]);
        setCompletedSearchKey(searchRequestKey);
      }
    }, 260);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    searchRequestKey,
    trimmedSearch,
    locale,
    activeSearchCategory,
    activeSearchPlatform,
  ]);

  const crossArchiveMatches = useMemo(() => {
    if (!searchRequestKey || completedSearchKey !== searchRequestKey) {
      return [];
    }
    const visibleIds = new Set(filteredItems.map((it) => it.id));
    return archiveSearchResults.filter((it) => {
      if (visibleIds.has(it.id)) return false;
      if (activeTag && !it.tags.includes(activeTag)) return false;
      return true;
    });
  }, [
    searchRequestKey,
    completedSearchKey,
    archiveSearchResults,
    filteredItems,
    activeTag,
  ]);

  return {
    trimmedSearch,
    activeSearchCategory,
    isCrossSearchPending,
    crossArchiveMatches,
    filteredItemsRef,
  };
}
