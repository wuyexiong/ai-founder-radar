import type { ComponentChildren, TargetedEvent } from "preact";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "preact/hooks";
import {
  Bookmark,
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  Flame,
  Layers,
  Loader2,
  Search,
  Sparkles,
  Target,
  Terminal,
  TrendingUp,
  Upload,
  X,
} from "lucide-preact";
import { buildLocalePath, type Locale } from "@/i18n/config";
import { type BoardIslandCopy, formatTpl } from "@/i18n/island-copy";
import {
  sanitizeSearchQueryPreview,
  trackRadarEvent,
} from "@/lib/analytics";
import {
  AFR_FOCUS_SEARCH_EVENT,
  AFR_RESET_BOARD_HOME_EVENT,
  AFR_SAVED_STATE_EVENT,
  AFR_SEARCH_CHANGE_EVENT,
  AFR_TOGGLE_SAVED_TAB_EVENT,
  loadSavedSnapshotsFromStorage,
  type SavedStateDetail,
  type SearchChangeDetail,
  writeSavedSnapshotsToStorage,
} from "@/lib/island-events";
import {
  buildRadarFilterUrl,
  createRadarViewId,
  HISTORY_VIEW_ID_KEY,
  readHistoryViewId,
  resolveRadarViewRestoration,
  type ResolvedRadarViewState,
  saveDetailReturnContext,
  saveRadarViewSnapshot,
  type TabFilter,
  updateRadarViewScroll,
} from "@/lib/radar-view-state";
import {
  formatSavedSignalsMarkdown,
  MAX_SAVED_BACKUP_BYTES,
  parseAndMergeSavedSignalsBackup,
  serializeSavedSignalsBackup,
} from "@/lib/saved-portability";
import { cn } from "@/lib/utils";
import type {
  ClientSignalItem,
  SignalCategory,
  SourcePlatform,
} from "@/types/signal";
import { NewsletterCard } from "./NewsletterCard";
import { PLATFORM_META, SignalCard } from "./SignalCard";

const PLATFORM_ORDER: SourcePlatform[] = [
  "trustmrr",
  "acquire",
  "microns",
  "skool",
  "appstore",
  "reddit",
  "producthunt",
  "github",
  "hackernews",
  "indiehackers",
];

const COLLAPSED_TAG_LIMIT = 10;

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

function triggerBrowserDownload(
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
  deferredRemainingCount?: number;
  initialTabCounts?: BoardTabCounts;
  initialPlatformCounts?: BoardPlatformCounts;
  initialDefaultTagCounts?: Array<[string, number]>;
  copy: BoardIslandCopy;
  turnstileSiteKey?: string;
  siteUrl?: string;
}

export function BoardFilterIsland({
  locale,
  activeDate,
  latestDate,
  isArchiveRoute = false,
  hubKind,
  hubSlug,
  items: initialItems,
  extraLinkItems = [],
  deferredItemsUrl,
  deferredRemainingCount = 0,
  initialTabCounts,
  initialPlatformCounts,
  initialDefaultTagCounts,
  copy,
  turnstileSiteKey,
  siteUrl,
}: BoardFilterIslandProps) {
  const isHubPage = Boolean(hubKind && hubSlug);
  const defaultTab: TabFilter = isHubPage || isArchiveRoute ? "all" : "top";
  const routeKey = isHubPage
    ? `${locale}:${hubKind}:${hubSlug}`
    : `${locale}:${isArchiveRoute ? "archive" : "home"}:${activeDate}`;

  const tabs: Array<{ id: TabFilter; label: string; icon: ComponentChildren }> =
    useMemo(
      () => [
        {
          id: "top",
          label: copy.tabs.top,
          icon: <Flame class="h-3.5 w-3.5 text-orange-500" />,
        },
        {
          id: "all",
          label: copy.tabs.all,
          icon: <Layers class="h-3.5 w-3.5" />,
        },
        {
          id: "revenue",
          label: copy.tabs.revenue,
          icon: <TrendingUp class="h-3.5 w-3.5 text-emerald-500" />,
        },
        {
          id: "launch",
          label: copy.tabs.launch,
          icon: <Sparkles class="h-3.5 w-3.5 text-amber-500" />,
        },
        {
          id: "pain_point",
          label: copy.tabs.pain_point,
          icon: <Target class="h-3.5 w-3.5 text-blue-500" />,
        },
        {
          id: "ai_trend",
          label: copy.tabs.ai_trend,
          icon: (
            <Terminal class="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
          ),
        },
      ],
      [copy.tabs]
    );

  const [activeTab, setActiveTab] = useState<TabFilter>(defaultTab);
  const [activePlatform, setActivePlatform] = useState<SourcePlatform | null>(
    null
  );
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [tagsExpanded, setTagsExpanded] = useState(false);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [archiveSearchResults, setArchiveSearchResults] = useState<
    ClientSignalItem[]
  >([]);
  const [completedSearchKey, setCompletedSearchKey] = useState("");
  const [savedSnapshots, setSavedSnapshots] = useState<
    Record<string, ClientSignalItem>
  >({});
  const [savedFeedback, setSavedFeedback] = useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [viewStateReady, setViewStateReady] = useState(false);
  const [extraItems, setExtraItems] = useState<ClientSignalItem[]>([]);
  const [deferredLoaded, setDeferredLoaded] = useState(!deferredItemsUrl);
  const [deferredLoading, setDeferredLoading] = useState(false);

  const items = useMemo(() => {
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
  }, [initialItems, extraItems]);

  const mobileSearchRef = useRef<HTMLInputElement>(null);
  const backupFileInputRef = useRef<HTMLInputElement>(null);
  const deferredSentinelRef = useRef<HTMLDivElement>(null);
  const deferredFetchStartedRef = useRef(false);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const viewIdRef = useRef("");
  const pendingScrollYRef = useRef<number | null>(null);
  const pendingFocusIdRef = useRef<string | null>(null);
  const restoringScrollLockRef = useRef(false);

  const syncSearchToHeader = (nextQuery: string) => {
    if (typeof window === "undefined") return;
    window.dispatchEvent(
      new CustomEvent<SearchChangeDetail>(AFR_SEARCH_CHANGE_EVENT, {
        detail: { query: nextQuery, source: "board" },
      })
    );
  };

  const ensureDeferredItemsLoaded = () => {
    if (
      !deferredItemsUrl ||
      deferredLoaded ||
      deferredFetchStartedRef.current ||
      typeof window === "undefined"
    ) {
      return;
    }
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
  };
  const ensureDeferredRef = useRef(ensureDeferredItemsLoaded);
  ensureDeferredRef.current = ensureDeferredItemsLoaded;

  // Restore saved filter/scroll context upon Island hydration
  useIsomorphicLayoutEffect(() => {
    if (typeof window === "undefined") return;

    const resolved: ResolvedRadarViewState = resolveRadarViewRestoration({
      routeKey,
      pathname: window.location.pathname,
      search: window.location.search,
      hash: window.location.hash,
      historyState: window.history.state,
      defaultTab,
      items: initialItems,
    });
    viewIdRef.current = resolved.viewId;

    if (resolved.restored) {
      setActiveTab(resolved.activeTab);
      setActivePlatform(resolved.activePlatform);
      setActiveTag(resolved.activeTag);
      setTagsExpanded(resolved.tagsExpanded);
      setSearchQuery(resolved.searchQuery);
      syncSearchToHeader(resolved.searchQuery);
      if (resolved.focusSignalId) {
        setHighlightedId(resolved.focusSignalId);
        if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = setTimeout(() => {
          setHighlightedId(null);
        }, 2200);
      }
      if (resolved.restoreScrollY !== null) {
        pendingScrollYRef.current = resolved.restoreScrollY;
        pendingFocusIdRef.current = resolved.focusSignalId;
        restoringScrollLockRef.current = true;
      }
      if (
        resolved.activeTab !== defaultTab ||
        resolved.activePlatform !== null ||
        resolved.activeTag !== null ||
        resolved.searchQuery.trim().length > 0 ||
        (resolved.restoreScrollY !== null && resolved.restoreScrollY > 400) ||
        (resolved.focusSignalId &&
          !initialItems.some((it) => it.id === resolved.focusSignalId))
      ) {
        ensureDeferredRef.current();
      }
    }
    setViewStateReady(true);
  }, [routeKey, defaultTab, initialItems]);

  // Auto-load deferred homepage signals when user switches filters/tabs or scrolls near the sentinel
  useEffect(() => {
    if (!deferredItemsUrl || deferredLoaded) return;
    if (
      activeTab !== defaultTab ||
      activePlatform !== null ||
      activeTag !== null ||
      searchQuery.trim().length > 0
    ) {
      ensureDeferredRef.current();
    }
  }, [
    deferredItemsUrl,
    deferredLoaded,
    activeTab,
    defaultTab,
    activePlatform,
    activeTag,
    searchQuery,
  ]);

  useEffect(() => {
    if (
      !deferredItemsUrl ||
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
  }, [deferredItemsUrl, deferredLoaded]);

  // Load saved items from localStorage
  useEffect(() => {
    const { nextMap, migrated } = loadSavedSnapshotsFromStorage(items);
    if (migrated) {
      writeSavedSnapshotsToStorage(nextMap);
    }
    setSavedSnapshots(nextMap);

    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      if (savedFeedbackTimerRef.current) {
        clearTimeout(savedFeedbackTimerRef.current);
      }
    };
  }, [items]);

  const savedItems = useMemo(() => {
    const liveById = new Map(items.map((it) => [it.id, it]));
    return Object.values(savedSnapshots)
      .map((snap) => liveById.get(snap.id) ?? snap)
      .sort((a, b) => {
        if (a.dateKey !== b.dateKey) {
          return b.dateKey.localeCompare(a.dateKey);
        }
        return b.score - a.score;
      });
  }, [items, savedSnapshots]);

  // Broadcast saved count + savedTabActive to HeaderControls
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
    const willSave = !Boolean(savedSnapshots[targetItem.id]);
    trackRadarEvent("signal_bookmark", {
      signal_id: targetItem.id,
      platform: targetItem.sourcePlatform,
      category: targetItem.category,
      action: willSave ? "save" : "remove",
      locale,
    });
    setSavedSnapshots((prev) => {
      const next = { ...prev };
      if (next[targetItem.id]) {
        delete next[targetItem.id];
      } else {
        next[targetItem.id] = targetItem;
      }
      writeSavedSnapshotsToStorage(next);
      return next;
    });
  };

  const tabScopedItems = useMemo(() => {
    if (activeTab === "saved") return savedItems;
    return items.filter((item) => {
      if (activeTab === "top") return item.isTopPick;
      if (activeTab === "all") return true;
      return item.category === activeTab;
    });
  }, [items, savedItems, activeTab]);

  const platformOptions = useMemo(() => {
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
        return {
          platform: p,
          tabCount,
          totalCount: entry.all,
        };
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
  }, [
    deferredLoaded,
    initialPlatformCounts,
    activeTab,
    items,
    tabScopedItems,
  ]);

  const platformScopedItems = useMemo(() => {
    if (!activePlatform) return tabScopedItems;
    return tabScopedItems.filter(
      (item) => item.sourcePlatform === activePlatform
    );
  }, [tabScopedItems, activePlatform]);

  const tagCounts = useMemo(() => {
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
  }, [
    deferredLoaded,
    initialDefaultTagCounts,
    activeTab,
    defaultTab,
    activePlatform,
    platformScopedItems,
  ]);

  const displayedTags = useMemo(() => {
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
  }, [tagCounts, tagsExpanded, activeTag]);

  const filteredItems = useMemo(() => {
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
  }, [platformScopedItems, activeTag, searchQuery]);

  const remainingDailyItems = useMemo(() => {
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
  }, [
    isHubPage,
    isArchiveRoute,
    activeTab,
    activePlatform,
    activeTag,
    searchQuery,
    items,
  ]);

  // Cross-archive FTS5 search (260ms debounce + AbortController)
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
        const params = new URLSearchParams({
          q: trimmedSearch,
          locale,
          limit: "24",
        });
        if (activeSearchCategory) {
          params.set("category", activeSearchCategory);
        }
        if (activeSearchPlatform) {
          params.set("platform", activeSearchPlatform);
        }

        const res = await fetch(`/api/signals/search?${params.toString()}`, {
          method: "GET",
          signal: controller.signal,
        });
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

  const handleOpenSignalDetailById = (signalId: string) => {
    if (typeof window === "undefined") return;
    if (!viewIdRef.current) {
      viewIdRef.current = createRadarViewId();
    }
    const viewId = viewIdRef.current;
    const currentScrollY = window.scrollY;
    const syncedHref = buildRadarFilterUrl(
      `${window.location.pathname}${window.location.search}`,
      {
        activeTab,
        defaultTab,
        activePlatform,
        activeTag,
        searchQuery,
      }
    );
    const parsedUrl = new URL(syncedHref, "https://radar.aibuildon.com");

    saveRadarViewSnapshot({
      viewId,
      routeKey,
      pathname: parsedUrl.pathname,
      search: parsedUrl.search,
      activeTab,
      activePlatform,
      activeTag,
      tagsExpanded,
      searchQuery,
      scrollY: currentScrollY,
      clickedSignalId: signalId,
    });

    saveDetailReturnContext({
      viewId,
      routeKey,
      returnHref: `${parsedUrl.pathname}${parsedUrl.search}`,
      pathname: parsedUrl.pathname,
      signalId,
      scrollY: currentScrollY,
      activeTab,
      activePlatform,
      activeTag,
      tagsExpanded,
      searchQuery,
      detailDepth: 1,
    });
  };

  const allKnownById = useMemo(() => {
    const map = new Map<string, ClientSignalItem>();
    for (const it of items) map.set(it.id, it);
    for (const it of extraLinkItems) map.set(it.id, it);
    return map;
  }, [items, extraLinkItems]);

  const filteredItemsRef = useRef(filteredItems);
  filteredItemsRef.current = filteredItems;
  const openSignalDetailRef = useRef(handleOpenSignalDetailById);
  openSignalDetailRef.current = handleOpenSignalDetailById;

  // Listen to Header events + delegated Sidebar Top-3 focus & table/leader detail links
  useEffect(() => {
    const onHeaderSearch = (ev: Event) => {
      const detail = (ev as CustomEvent<SearchChangeDetail>).detail;
      if (detail?.source === "header") {
        setSearchQuery(detail.query ?? "");
      }
    };

    const onToggleSaved = () => {
      setActiveTab((prev) => (prev === "saved" ? defaultTab : "saved"));
    };

    const onFocusMobileSearch = () => {
      mobileSearchRef.current?.focus();
    };

    const onResetHome = () => {
      setActiveTab(defaultTab);
      setActivePlatform(null);
      setActiveTag(null);
      setTagsExpanded(false);
      setSearchQuery("");
      window.scrollTo({ top: 0, left: 0, behavior: "smooth" });
    };

    const onDelegatedClick = (ev: MouseEvent) => {
      const topBtn = (ev.target as Element | null)?.closest?.(
        "[data-focus-signal-id]"
      );
      if (topBtn) {
        ev.preventDefault();
        const targetId = topBtn.getAttribute("data-focus-signal-id") || "";
        const targetItem = allKnownById.get(targetId);
        if (!targetItem) return;

        const isVisible = filteredItemsRef.current.some(
          (i) => i.id === targetItem.id
        );
        if (!isVisible) {
          setActiveTab(
            isHubPage || isArchiveRoute
              ? "all"
              : targetItem.isTopPick
                ? "top"
                : "all"
          );
          setActivePlatform(null);
          setActiveTag(null);
          setSearchQuery("");
          syncSearchToHeader("");
        }

        setHighlightedId(targetItem.id);
        trackRadarEvent("top3_locate", {
          signal_id: targetItem.id,
          platform: targetItem.sourcePlatform,
          score: targetItem.score,
          locale,
        });
        if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = setTimeout(() => {
          setHighlightedId(null);
        }, 2400);

        setTimeout(() => {
          const el = document.getElementById(targetItem.id);
          if (el) {
            el.scrollIntoView({ behavior: "smooth", block: "center" });
          }
        }, 60);
        return;
      }

      const detailLink = (ev.target as Element | null)?.closest?.(
        "[data-detail-signal-id]"
      );
      if (
        detailLink &&
        !ev.defaultPrevented &&
        ev.button === 0 &&
        !ev.metaKey &&
        !ev.ctrlKey &&
        !ev.shiftKey &&
        !ev.altKey
      ) {
        const sid = detailLink.getAttribute("data-detail-signal-id");
        if (sid) openSignalDetailRef.current(sid);
        return;
      }

      const toolboxLink = (ev.target as Element | null)?.closest?.(
        "[data-toolbox-name]"
      );
      if (toolboxLink) {
        const toolName = toolboxLink.getAttribute("data-toolbox-name") || "";
        const toolCategory =
          toolboxLink.getAttribute("data-toolbox-category") || undefined;
        if (toolName) {
          trackRadarEvent("toolbox_click", {
            tool: toolName,
            tool_name: toolName,
            category: toolCategory,
            locale,
            placement: "sidebar",
          });
        }
      }
    };

    window.addEventListener(AFR_SEARCH_CHANGE_EVENT, onHeaderSearch);
    window.addEventListener(AFR_TOGGLE_SAVED_TAB_EVENT, onToggleSaved);
    window.addEventListener(AFR_FOCUS_SEARCH_EVENT, onFocusMobileSearch);
    window.addEventListener(AFR_RESET_BOARD_HOME_EVENT, onResetHome);
    document.addEventListener("click", onDelegatedClick);

    return () => {
      window.removeEventListener(AFR_SEARCH_CHANGE_EVENT, onHeaderSearch);
      window.removeEventListener(AFR_TOGGLE_SAVED_TAB_EVENT, onToggleSaved);
      window.removeEventListener(AFR_FOCUS_SEARCH_EVENT, onFocusMobileSearch);
      window.removeEventListener(AFR_RESET_BOARD_HOME_EVENT, onResetHome);
      document.removeEventListener("click", onDelegatedClick);
    };
  }, [allKnownById, defaultTab, isHubPage, isArchiveRoute, locale]);

  // Support `#sig-xxx` hash deep-linking
  useEffect(() => {
    const locateFromHash = () => {
      if (typeof window === "undefined" || !window.location.hash) return;
      let targetId = "";
      try {
        targetId = decodeURIComponent(window.location.hash.slice(1)).trim();
      } catch {
        targetId = window.location.hash.slice(1).trim();
      }
      if (!targetId) return;

      const matched = items.find((it) => it.id === targetId);
      if (!matched) {
        if (deferredItemsUrl && !deferredLoaded) {
          ensureDeferredRef.current();
        }
        return;
      }

      if (!isHubPage && !isArchiveRoute && !matched.isTopPick) {
        setActiveTab("all");
        setActivePlatform(null);
        setActiveTag(null);
        setSearchQuery("");
        syncSearchToHeader("");
      }

      setHighlightedId(matched.id);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = setTimeout(() => {
        setHighlightedId(null);
      }, 2600);

      setTimeout(() => {
        const el = document.getElementById(matched.id);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }, 80);
    };

    locateFromHash();
    window.addEventListener("hashchange", locateFromHash);
    return () => window.removeEventListener("hashchange", locateFromHash);
  }, [items, isHubPage, isArchiveRoute, routeKey]);

  // Sync URL query params & sessionStorage view snapshot without triggering server navigation
  useEffect(() => {
    if (!viewStateReady || typeof window === "undefined") return;
    if (!viewIdRef.current) {
      viewIdRef.current = createRadarViewId();
    }
    const viewId = viewIdRef.current;

    const currentFullHref = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    const nextFullHref = buildRadarFilterUrl(currentFullHref, {
      activeTab,
      defaultTab,
      activePlatform,
      activeTag,
      searchQuery,
    });

    const existingViewId = readHistoryViewId(window.history.state);
    if (nextFullHref !== currentFullHref || existingViewId !== viewId) {
      try {
        window.history.replaceState(
          { [HISTORY_VIEW_ID_KEY]: viewId },
          "",
          nextFullHref
        );
      } catch {
        // ignore history SecurityError
      }
    }

    const parsedNext = new URL(nextFullHref, "https://radar.aibuildon.com");
    saveRadarViewSnapshot({
      viewId,
      routeKey,
      pathname: parsedNext.pathname,
      search: parsedNext.search,
      activeTab,
      activePlatform,
      activeTag,
      tagsExpanded,
      searchQuery,
      scrollY: pendingScrollYRef.current ?? window.scrollY,
      clickedSignalId: pendingFocusIdRef.current ?? null,
    });
  }, [
    viewStateReady,
    routeKey,
    defaultTab,
    activeTab,
    activePlatform,
    activeTag,
    tagsExpanded,
    searchQuery,
  ]);

  // Restore scroll position upon back-from-detail navigation
  useIsomorphicLayoutEffect(() => {
    if (
      !viewStateReady ||
      pendingScrollYRef.current === null ||
      typeof window === "undefined"
    ) {
      return;
    }

    const targetY = pendingScrollYRef.current;
    const focusId = pendingFocusIdRef.current;

    const applyScroll = () => {
      window.scrollTo({ top: targetY, left: 0, behavior: "instant" });
    };

    applyScroll();

    let raf1 = 0;
    let raf2 = 0;
    const releaseRestoreLock = () => {
      pendingScrollYRef.current = null;
      pendingFocusIdRef.current = null;
      restoringScrollLockRef.current = false;
    };

    window.addEventListener("wheel", releaseRestoreLock, {
      passive: true,
      once: true,
    });
    window.addEventListener("touchmove", releaseRestoreLock, {
      passive: true,
      once: true,
    });

    raf1 = window.requestAnimationFrame(() => {
      if (pendingScrollYRef.current === null) return;
      if (Math.abs(window.scrollY - targetY) > 2) {
        applyScroll();
      }
      raf2 = window.requestAnimationFrame(() => {
        if (pendingScrollYRef.current === null) return;
        const maxScroll = Math.max(
          0,
          document.documentElement.scrollHeight - window.innerHeight
        );
        if (Math.abs(window.scrollY - targetY) > 2 && maxScroll >= targetY - 8) {
          applyScroll();
        } else if (
          focusId &&
          targetY > 0 &&
          maxScroll < targetY - 40 &&
          !isCrossSearchPending
        ) {
          const el = document.getElementById(focusId);
          if (el) {
            el.scrollIntoView({ behavior: "instant", block: "center" });
          }
        }
        if (!isCrossSearchPending) {
          releaseRestoreLock();
        }
      });
    });

    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      window.removeEventListener("wheel", releaseRestoreLock);
      window.removeEventListener("touchmove", releaseRestoreLock);
    };
  }, [viewStateReady, routeKey, isCrossSearchPending]);

  // Passive scroll listener for view state persistence
  useEffect(() => {
    if (!viewStateReady || typeof window === "undefined") return;
    let rafId = 0;
    const onScroll = () => {
      if (restoringScrollLockRef.current || rafId !== 0) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        if (restoringScrollLockRef.current || !viewIdRef.current) return;
        updateRadarViewScroll(viewIdRef.current, routeKey, window.scrollY);
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll);
    };
  }, [viewStateReady, routeKey]);

  const handleSelectPlatform = (p: SourcePlatform) => {
    if (activePlatform === p) {
      setActivePlatform(null);
      return;
    }
    const preloadedEntry =
      !deferredLoaded && activeTab !== "saved"
        ? initialPlatformCounts?.[p]
        : undefined;
    const totalCount = preloadedEntry
      ? preloadedEntry.all
      : items.filter((i) => i.sourcePlatform === p).length;
    const tabCount =
      preloadedEntry && activeTab !== "saved"
        ? activeTab === "all"
          ? preloadedEntry.all
          : activeTab === "top"
            ? preloadedEntry.top
            : (preloadedEntry[activeTab] ?? 0)
        : tabScopedItems.filter((i) => i.sourcePlatform === p).length;
    const shouldSwitchToAll =
      (activeTab === "top" && totalCount > tabCount) || tabCount === 0;

    if (shouldSwitchToAll) {
      setActiveTab("all");
    }
    setActivePlatform(p);
    trackRadarEvent("board_platform_filter", {
      platform: p,
      tab: shouldSwitchToAll ? "all" : activeTab,
      locale,
    });

    if (deferredLoaded) {
      const targetPool = shouldSwitchToAll ? items : tabScopedItems;
      if (
        activeTag &&
        !targetPool.some(
          (i) => i.sourcePlatform === p && i.tags.includes(activeTag)
        )
      ) {
        setActiveTag(null);
      }
    }
  };

  const handleSelectTag = (tag: string) => {
    if (activeTag === tag) {
      setActiveTag(null);
      trackRadarEvent("signal_tag_filter", {
        tag,
        action: "clear",
        tab: activeTab,
        locale,
      });
      return;
    }
    setActiveTag(tag);
    trackRadarEvent("signal_tag_filter", {
      tag,
      action: "select",
      tab: activeTab,
      locale,
    });
    const hasInDefaultPreloaded =
      !deferredLoaded &&
      activeTab === defaultTab &&
      activePlatform === null &&
      Boolean(initialDefaultTagCounts?.some(([t]) => t === tag));
    const hasInScoped =
      hasInDefaultPreloaded ||
      platformScopedItems.some((i) => i.tags.includes(tag));
    if (!hasInScoped) {
      const hasInSaved =
        activeTab === "saved" && savedItems.some((i) => i.tags.includes(tag));
      if (!hasInSaved) {
        setActiveTab("all");
      }
      setActivePlatform(null);
    }
  };

  const showSavedNotice = (tone: "success" | "error", message: string) => {
    setSavedFeedback({ tone, message });
    if (savedFeedbackTimerRef.current) {
      clearTimeout(savedFeedbackTimerRef.current);
    }
    savedFeedbackTimerRef.current = setTimeout(() => {
      setSavedFeedback(null);
    }, 5000);
  };

  const handleExportSavedMarkdown = () => {
    if (savedItems.length === 0) return;
    const origin =
      siteUrl?.trim() ||
      (typeof window !== "undefined" && window.location?.origin
        ? window.location.origin
        : "https://radar.aibuildon.com");
    const markdown = formatSavedSignalsMarkdown(savedItems, locale, origin);
    triggerBrowserDownload(
      `ai-founder-radar-saved-${activeDate}.md`,
      markdown,
      "text/markdown;charset=utf-8"
    );
    trackRadarEvent("saved_export", {
      format: "markdown",
      count: savedItems.length,
      locale,
    });
  };

  const handleExportSavedJson = () => {
    if (savedItems.length === 0) return;
    const exportMap: Record<string, ClientSignalItem> = {};
    for (const item of savedItems) {
      exportMap[item.id] = item;
    }
    const jsonText = serializeSavedSignalsBackup(exportMap);
    triggerBrowserDownload(
      `ai-founder-radar-backup-${activeDate}.json`,
      jsonText,
      "application/json;charset=utf-8"
    );
    trackRadarEvent("saved_export", {
      format: "json",
      count: savedItems.length,
      locale,
    });
  };

  const handleImportBackupChange = async (
    e: TargetedEvent<HTMLInputElement>
  ) => {
    const file = e.currentTarget.files?.[0];
    if (!file) return;

    try {
      if (file.size > MAX_SAVED_BACKUP_BYTES) {
        throw new Error("BACKUP_TOO_LARGE");
      }
      const rawText = await file.text();
      const { merged, addedCount, validCount } =
        parseAndMergeSavedSignalsBackup(rawText, savedSnapshots);
      setSavedSnapshots(merged);
      writeSavedSnapshotsToStorage(merged);

      const noticeMsg =
        addedCount === 0
          ? formatTpl(copy.importSuccessZeroTpl, validCount)
          : addedCount === 1
            ? formatTpl(copy.importSuccessOneTpl, validCount)
            : formatTpl(copy.importSuccessManyTpl, addedCount, validCount);
      showSavedNotice("success", noticeMsg);
      trackRadarEvent("saved_import", {
        result: "success",
        added_count: addedCount,
        valid_count: validCount,
        locale,
      });
    } catch {
      showSavedNotice("error", copy.importError);
      trackRadarEvent("saved_import", {
        result: "error",
        locale,
      });
    } finally {
      e.currentTarget.value = "";
    }
  };

  return (
    <div>
      {/* Mobile search bar */}
      <div className="mb-4 md:hidden">
        <div className="relative">
          <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            ref={mobileSearchRef}
            type="text"
            value={searchQuery}
            onInput={(e) => {
              const nextVal = e.currentTarget.value;
              setSearchQuery(nextVal);
              syncSearchToHeader(nextVal);
            }}
            placeholder={copy.searchMobile}
            className="block h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-8 text-xs dark:border-slate-800 dark:bg-[#111827]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                syncSearchToHeader("");
              }}
              className="absolute right-2.5 top-1/2 inline-flex -translate-y-1/2 items-center justify-center text-slate-400"
            >
              <X class="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Primary sticky category tabs */}
      <div className="no-scrollbar sticky top-14 z-30 -mx-4 mb-2.5 flex items-center gap-1.5 overflow-x-auto bg-[#F8FAFC]/95 px-4 py-2 backdrop-blur-sm sm:mx-0 sm:px-0 dark:bg-[#090D16]/95">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          const liveCount =
            tab.id === "top"
              ? items.filter((i) => i.isTopPick).length
              : tab.id === "all"
                ? items.length
                : items.filter((i) => i.category === tab.id).length;
          const count =
            !deferredLoaded && initialTabCounts && tab.id in initialTabCounts
              ? initialTabCounts[tab.id as keyof BoardTabCounts]
              : liveCount;

          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                if (tab.id !== activeTab) {
                  trackRadarEvent("board_tab_change", {
                    from_tab: activeTab,
                    to_tab: tab.id,
                    locale,
                  });
                }
                setActiveTab(tab.id);
                if (activePlatform && tab.id !== "all") {
                  const hasMatchInTab =
                    !deferredLoaded &&
                    initialPlatformCounts &&
                    tab.id !== "saved"
                      ? (tab.id === "top"
                          ? (initialPlatformCounts[activePlatform]?.top ?? 0)
                          : (initialPlatformCounts[activePlatform]?.[tab.id] ??
                            0)) > 0
                      : items.some(
                          (i) =>
                            i.sourcePlatform === activePlatform &&
                            (tab.id === "top"
                              ? i.isTopPick
                              : tab.id === "saved"
                                ? Boolean(savedSnapshots[i.id])
                                : i.category === tab.id)
                        );
                  if (!hasMatchInTab) {
                    setActivePlatform(null);
                  }
                }
              }}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer tabular-nums",
                active
                  ? "border-slate-900 bg-slate-900 text-white shadow-xs dark:border-blue-500 dark:bg-blue-600 dark:text-white"
                  : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:border-slate-800 dark:bg-[#111827] dark:text-slate-300 dark:hover:border-slate-700"
              )}
            >
              {tab.icon}
              <span>{tab.label}</span>
              <span
                className={cn(
                  "rounded px-1.5 py-0.2 font-mono text-[11px]",
                  active
                    ? "bg-white/20 text-white"
                    : "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                )}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Secondary linked Source & Angle filter bar */}
      {(platformOptions.length > 1 || tagCounts.length > 0) && (
        <div className="mb-4 rounded-xl border border-slate-200/90 bg-white p-3 dark:border-slate-800 dark:bg-[#111827]">
          {platformOptions.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-0.5 text-[11px] font-semibold tracking-wide text-slate-400 dark:text-slate-500">
                {copy.sourcesLabel}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (activePlatform !== null) {
                    trackRadarEvent("board_platform_filter", {
                      platform: "all",
                      tab: activeTab,
                      locale,
                    });
                  }
                  setActivePlatform(null);
                }}
                className={cn(
                  "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors cursor-pointer tabular-nums",
                  activePlatform === null
                    ? "bg-slate-900 text-white dark:bg-blue-600 dark:text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                )}
              >
                {copy.allSources}
                <span className="font-mono text-[10px] opacity-75">
                  {activeTab === "saved"
                    ? savedItems.length
                    : activeTab === "top" || activeTab === "all"
                      ? !deferredLoaded && initialTabCounts
                        ? initialTabCounts.all
                        : items.length
                      : !deferredLoaded &&
                          initialTabCounts &&
                          activeTab in initialTabCounts
                        ? initialTabCounts[activeTab as keyof BoardTabCounts]
                        : tabScopedItems.length}
                </span>
              </button>

              {platformOptions.map(({ platform, tabCount, totalCount }) => {
                const meta = PLATFORM_META[platform] ?? {
                  label: platform,
                  dotClass: "bg-slate-400",
                };
                const selected = activePlatform === platform;
                const isUnscopedCategory =
                  activeTab === "top" || activeTab === "all";
                const displayCount = isUnscopedCategory
                  ? totalCount
                  : tabCount > 0
                    ? tabCount
                    : totalCount;
                const dimmed =
                  !isUnscopedCategory && tabCount === 0 && !selected;

                return (
                  <button
                    key={platform}
                    type="button"
                    onClick={() => handleSelectPlatform(platform)}
                    title={
                      !isUnscopedCategory && tabCount === 0
                        ? formatTpl(copy.crossTabHintTpl, totalCount)
                        : formatTpl(copy.filterPlatformTpl, meta.label)
                    }
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition-colors cursor-pointer tabular-nums",
                      selected
                        ? "bg-slate-900 text-white dark:bg-blue-600 dark:text-white"
                        : dimmed
                          ? "bg-slate-50 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:bg-slate-800/40 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-300"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                    )}
                  >
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        selected ? "bg-white" : meta.dotClass
                      )}
                    />
                    <span>{meta.label}</span>
                    <span className="font-mono text-[10px] opacity-70">
                      {displayCount}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {tagCounts.length > 0 && (
            <div
              className={cn(
                platformOptions.length > 1 &&
                  "mt-2.5 border-t border-slate-100 pt-2.5 dark:border-slate-800/80"
              )}
            >
              <div
                className={cn(
                  "flex flex-wrap items-center gap-1.5",
                  tagsExpanded && "thin-scrollbar max-h-44 overflow-y-auto pr-1"
                )}
              >
                <span className="mr-0.5 text-[11px] font-semibold tracking-wide text-slate-400 dark:text-slate-500">
                  {copy.anglesLabel}
                </span>
                {displayedTags.map(([tag, count]) => {
                  const selected = activeTag === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => handleSelectTag(tag)}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium transition-colors cursor-pointer tabular-nums",
                        selected
                          ? "bg-blue-600 text-white"
                          : "bg-slate-100/90 text-slate-600 hover:bg-slate-200 dark:bg-slate-800/90 dark:text-slate-300 dark:hover:bg-slate-700"
                      )}
                    >
                      <span>{tag}</span>
                      <span className="font-mono text-[10px] opacity-70">
                        {count}
                      </span>
                      {selected && <X class="h-3 w-3 opacity-85" />}
                    </button>
                  );
                })}

                {tagCounts.length > COLLAPSED_TAG_LIMIT && (
                  <button
                    type="button"
                    onClick={() => setTagsExpanded((prev) => !prev)}
                    className="inline-flex items-center gap-0.5 rounded-md border border-dashed border-slate-300 px-2 py-0.5 text-[11px] font-medium text-slate-500 transition-colors hover:border-slate-400 hover:text-slate-800 dark:border-slate-700 dark:text-slate-400 dark:hover:border-slate-600 dark:hover:text-slate-200 cursor-pointer tabular-nums"
                  >
                    {tagsExpanded ? (
                      <>
                        {copy.collapseAngles}
                        <ChevronUp class="h-3 w-3" />
                      </>
                    ) : (
                      <>
                        {formatTpl(
                          copy.expandAnglesTpl,
                          tagCounts.length - COLLAPSED_TAG_LIMIT
                        )}
                        <ChevronDown class="h-3 w-3" />
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Saved Vault export & restore toolbar */}
      {activeTab === "saved" && (
        <div className="mb-4 rounded-xl border border-amber-200/80 bg-amber-50/40 p-3 dark:border-amber-500/25 dark:bg-amber-950/15">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 tabular-nums dark:text-slate-200">
              <Bookmark class="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              {savedItems.length === 1
                ? copy.savedTitleOne
                : formatTpl(copy.savedTitleManyTpl, savedItems.length)}
            </span>

            <div className="flex flex-wrap items-center gap-1.5">
              <input
                ref={backupFileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleImportBackupChange}
                className="hidden"
              />

              <button
                type="button"
                disabled={savedItems.length === 0}
                onClick={handleExportSavedMarkdown}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:text-blue-600 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-500/40 dark:hover:text-blue-300"
              >
                <FileText class="h-3.5 w-3.5" />
                <span>{copy.exportMarkdown}</span>
              </button>

              <button
                type="button"
                disabled={savedItems.length === 0}
                onClick={handleExportSavedJson}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:text-blue-600 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-500/40 dark:hover:text-blue-300"
              >
                <Download class="h-3.5 w-3.5" />
                <span>{copy.exportJson}</span>
              </button>

              <button
                type="button"
                onClick={() => backupFileInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-900 bg-slate-900 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-slate-800 cursor-pointer dark:border-blue-500 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                <Upload class="h-3.5 w-3.5" />
                <span>{copy.importJson}</span>
              </button>
            </div>
          </div>

          {savedFeedback && (
            <p
              role="status"
              className={cn(
                "mt-2 rounded-lg px-2.5 py-1.5 text-xs font-medium",
                savedFeedback.tone === "success"
                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                  : "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"
              )}
            >
              {savedFeedback.message}
            </p>
          )}
        </div>
      )}

      {/* Main Signal Card stream */}
      {filteredItems.length > 0 ? (
        <div className="flex flex-col gap-3.5">
          {filteredItems.map((item, idx) => {
            const inlineSubscribeIdx =
              activeTab !== "saved"
                ? Math.min(2, filteredItems.length - 1)
                : -1;
            const deferOffscreen = idx >= 4 && highlightedId !== item.id;
            return (
              <div
                key={item.id}
                className={
                  deferOffscreen ? "cv-auto-card -m-1 p-1" : "space-y-3.5"
                }
              >
                <SignalCard
                  item={item}
                  locale={locale}
                  copy={copy.card}
                  siteUrl={siteUrl}
                  isBookmarked={Boolean(savedSnapshots[item.id])}
                  isHighlighted={highlightedId === item.id}
                  activeTopicSlug={hubKind === "topic" ? hubSlug : null}
                  hubDateHref={
                    isHubPage
                      ? buildLocalePath(locale, item.dateKey, latestDate)
                      : undefined
                  }
                  archivedDateHref={
                    activeTab === "saved" && item.dateKey !== activeDate
                      ? buildLocalePath(locale, item.dateKey, latestDate)
                      : undefined
                  }
                  onToggleBookmark={toggleBookmark}
                  onOpenDetail={(sel) => handleOpenSignalDetailById(sel.id)}
                />
                {idx === inlineSubscribeIdx && (
                  <div className="lg:hidden">
                    <NewsletterCard
                      copy={copy.newsletter}
                      locale={locale}
                      placement="inline"
                      turnstileSiteKey={turnstileSiteKey}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : isCrossSearchPending ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-white p-10 text-xs font-medium text-slate-500 dark:border-slate-800 dark:bg-[#111827] dark:text-slate-400">
          <Loader2 class="h-4 w-4 animate-spin text-blue-600 dark:text-blue-400" />
          <span>{copy.searchingArchive}</span>
        </div>
      ) : crossArchiveMatches.length === 0 ? (
        trimmedSearch.length > 0 && activeTab !== "saved" ? (
          <div
            data-search-empty-state="true"
            className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center sm:p-10 dark:border-slate-800 dark:bg-[#111827]"
          >
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
              {formatTpl(copy.emptySearchTitleTpl, trimmedSearch.slice(0, 36))}
            </p>

            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              {(activeSearchCategory ||
                activePlatform !== null ||
                activeTag !== null) && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab("all");
                    setActivePlatform(null);
                    setActiveTag(null);
                  }}
                  className="rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-1.5 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 cursor-pointer dark:border-blue-500/40 dark:bg-blue-500/15 dark:text-blue-300"
                >
                  {copy.searchAllScopesCta}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setActiveTab("all");
                  setActivePlatform(null);
                  setActiveTag(null);
                  setSearchQuery("");
                  syncSearchToHeader("");
                }}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {copy.resetAll}
              </button>
            </div>

            <div className="mx-auto mt-5 max-w-lg rounded-xl border border-blue-200/80 bg-gradient-to-br from-blue-50/70 via-white to-white p-4 text-left dark:border-blue-500/30 dark:from-blue-950/25 dark:via-slate-900 dark:to-slate-900">
              <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {copy.emptySearchSubmitDesc}
              </p>
              <a
                href={`/${locale}/submit`}
                data-search-empty-submit="true"
                onClick={() => {
                  trackRadarEvent("search_empty_submit_click", {
                    locale,
                    query_length: trimmedSearch.length,
                    query_preview: sanitizeSearchQueryPreview(trimmedSearch),
                  });
                }}
                className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                <span>{copy.emptySearchSubmitCta}</span>
              </a>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-12 text-center dark:border-slate-800 dark:bg-[#111827]">
            <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
              {activeTab === "saved"
                ? copy.emptySaved
                : isHubPage && items.length === 0
                  ? copy.emptyHub
                  : copy.emptyFiltered}
            </p>
            {isHubPage && items.length === 0 ? (
              <a
                href={`/${locale}`}
                className="mt-3 inline-block rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white dark:bg-blue-600"
              >
                {copy.backToLatest}
              </a>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setActiveTab("all");
                  setActivePlatform(null);
                  setActiveTag(null);
                  setSearchQuery("");
                  syncSearchToHeader("");
                }}
                className="mt-3 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white dark:bg-blue-600 cursor-pointer"
              >
                {copy.resetAll}
              </button>
            )}
          </div>
        )
      ) : null}

      {/* Deferred homepage remainder auto-load sentinel (loads remaining static JSON on scroll/click) */}
      {deferredItemsUrl && !deferredLoaded && deferredRemainingCount > 0 && (
        <div
          ref={deferredSentinelRef}
          className="mt-5 rounded-xl border border-slate-200/85 bg-white p-4 text-center dark:border-slate-800 dark:bg-[#111827]"
        >
          <button
            type="button"
            disabled={deferredLoading}
            onClick={() => ensureDeferredItemsLoaded()}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:border-blue-300 hover:text-blue-600 disabled:opacity-60 cursor-pointer dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-100 dark:hover:border-blue-500/40 dark:hover:text-blue-300"
          >
            {deferredLoading && (
              <Loader2 class="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
            )}
            <span>
              {formatTpl(copy.moreTodayHeadingTpl, deferredRemainingCount)}
            </span>
          </button>
          <p className="mt-1.5 text-[11.5px] text-slate-500 dark:text-slate-400">
            {copy.moreTodaySubnote}
          </p>
        </div>
      )}

      {/* Home default Top Picks view: SSR-visible remaining daily signals (6.3–8.4) */}
      {remainingDailyItems.length > 0 && (
        <section
          id="more-curated-today"
          aria-label={formatTpl(
            copy.moreTodayHeadingTpl,
            remainingDailyItems.length
          )}
          className="mt-6 space-y-3.5 border-t border-slate-200/90 pt-5 dark:border-slate-800/90"
        >
          <div className="rounded-xl border border-slate-200/85 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-[#111827]">
            <h2 className="text-xs font-bold text-slate-900 dark:text-white">
              {formatTpl(copy.moreTodayHeadingTpl, remainingDailyItems.length)}
            </h2>
            <p className="mt-0.5 text-[11.5px] text-slate-500 dark:text-slate-400">
              {copy.moreTodaySubnote}
            </p>
          </div>

          <div className="flex flex-col gap-3.5">
            {remainingDailyItems.map((item) => (
              <div
                key={item.id}
                className={
                  highlightedId === item.id ? undefined : "cv-auto-card -m-1 p-1"
                }
              >
                <SignalCard
                  item={item}
                  locale={locale}
                  copy={copy.card}
                  siteUrl={siteUrl}
                  isBookmarked={Boolean(savedSnapshots[item.id])}
                  isHighlighted={highlightedId === item.id}
                  onToggleBookmark={toggleBookmark}
                  onOpenDetail={(sel) => handleOpenSignalDetailById(sel.id)}
                />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Cross-archive search loading indicator & matches */}
      {filteredItems.length > 0 && isCrossSearchPending && (
        <div className="mt-4 flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-200 bg-white/80 py-3.5 text-xs text-slate-500 dark:border-slate-800 dark:bg-[#111827]/70 dark:text-slate-400">
          <Loader2 class="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
          <span>{copy.searchingArchive}</span>
        </div>
      )}

      {crossArchiveMatches.length > 0 && (
        <section
          aria-label={formatTpl(
            copy.archiveMatchesHeadingTpl,
            crossArchiveMatches.length
          )}
          className={cn(
            "space-y-3.5",
            filteredItems.length > 0 &&
              "mt-6 border-t border-slate-200/90 pt-5 dark:border-slate-800/90"
          )}
        >
          <div className="rounded-xl border border-blue-200/80 bg-blue-50/55 px-4 py-2.5 dark:border-blue-500/25 dark:bg-blue-950/25">
            <div className="text-xs font-bold text-slate-900 dark:text-white">
              {formatTpl(
                copy.archiveMatchesHeadingTpl,
                crossArchiveMatches.length
              )}
            </div>
            <p className="mt-0.5 text-[11.5px] text-slate-500 dark:text-slate-400">
              {copy.archiveMatchesSubnote}
            </p>
          </div>

          <div className="flex flex-col gap-3.5">
            {crossArchiveMatches.map((item, idx) => (
              <div
                key={`archive-${item.id}`}
                className={
                  idx >= 4 && highlightedId !== item.id
                    ? "cv-auto-card -m-1 p-1"
                    : undefined
                }
              >
                <SignalCard
                  item={item}
                  locale={locale}
                  copy={copy.card}
                  siteUrl={siteUrl}
                  isBookmarked={Boolean(savedSnapshots[item.id])}
                  isHighlighted={highlightedId === item.id}
                  activeTopicSlug={hubKind === "topic" ? hubSlug : null}
                  hubDateHref={`${buildLocalePath(locale, item.dateKey, latestDate)}#${encodeURIComponent(item.id)}`}
                  onToggleBookmark={toggleBookmark}
                  onOpenDetail={(sel) => handleOpenSignalDetailById(sel.id)}
                />
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
