import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { trackRadarEvent } from "@/lib/analytics";
import {
  AFR_FOCUS_SEARCH_EVENT,
  AFR_RESET_BOARD_HOME_EVENT,
  AFR_SEARCH_CHANGE_EVENT,
  AFR_TOGGLE_SAVED_TAB_EVENT,
  type SearchChangeDetail,
} from "@/lib/island-events";
import type { TabFilter } from "@/lib/radar-view-state";
import type { SourcePlatform } from "@/types/signal";
import { BoardControlsToolbar } from "./board/BoardControlsToolbar";
import { BoardPlatformBar } from "./board/BoardPlatformBar";
import { BoardSignalStream } from "./board/BoardSignalStream";
import {
  resolvePlatformSelection,
  resolveTagSelection,
  shouldClearPlatformOnTabChange,
  syncSearchToHeader,
} from "./board/filter-counts";
import { SavedVaultToolbar } from "./board/SavedVaultToolbar";
import type { BoardFilterIslandProps } from "./board/types";
import {
  useCrossArchiveSearch,
  useDeferredBoardItems,
  useDerivedBoardFilters,
  useSavedBoardSnapshots,
} from "./board/use-board-data";
import { useBoardViewSync } from "./board/use-board-view-sync";

export {
  buildDeferredBoardFilterCounts,
  COLLAPSED_TAG_LIMIT,
  PLATFORM_ORDER,
} from "./board/filter-counts";
export type * from "./board/types";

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
  deferredScriptId,
  deferredSeoLinks,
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

  const [activeTab, setActiveTab] = useState<TabFilter>(defaultTab);
  const [activePlatform, setActivePlatform] =
    useState<SourcePlatform | null>(null);
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [tagsExpanded, setTagsExpanded] = useState(false);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  const mobileSearchRef = useRef<HTMLInputElement>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flashHighlight = useCallback((signalId: string, durationMs: number) => {
    setHighlightedId(signalId);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(
      () => setHighlightedId(null),
      durationMs
    );
  }, []);

  useEffect(
    () => () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    },
    []
  );

  const deferred = useDeferredBoardItems({
    initialItems,
    deferredItemsUrl,
    deferredScriptId,
    activeTab,
    defaultTab,
    activePlatform,
    activeTag,
    searchQuery,
  });

  const { savedSnapshots, setSavedSnapshots, savedItems, toggleBookmark } =
    useSavedBoardSnapshots({ items: deferred.items, activeTab, locale });

  const derived = useDerivedBoardFilters({
    items: deferred.items,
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
    deferredLoaded: deferred.deferredLoaded,
    initialPlatformCounts,
    initialDefaultTagCounts,
  });

  const archiveSearch = useCrossArchiveSearch({
    locale,
    activeTab,
    activePlatform,
    activeTag,
    hubKind,
    hubSlug,
    searchQuery,
    filteredItems: derived.filteredItems,
  });

  const { handleOpenSignalDetailById } = useBoardViewSync({
    routeKey,
    defaultTab,
    isHubPage,
    isArchiveRoute,
    initialItems,
    items: deferred.items,
    deferredItemsUrl: deferred.hasDeferredSource
      ? (deferredItemsUrl ?? `#${deferredScriptId}`)
      : undefined,
    deferredLoaded: deferred.deferredLoaded,
    initialPlatformCounts,
    initialDefaultTagCounts,
    ensureDeferredRef: deferred.ensureDeferredRef,
    activeTab,
    activePlatform,
    activeTag,
    tagsExpanded,
    searchQuery,
    isCrossSearchPending: archiveSearch.isCrossSearchPending,
    setActiveTab,
    setActivePlatform,
    setActiveTag,
    setTagsExpanded,
    setSearchQuery,
    flashHighlight,
  });

  const openSignalDetailRef = useRef(handleOpenSignalDetailById);
  openSignalDetailRef.current = handleOpenSignalDetailById;

  // Listen to Header events + delegated Sidebar Top-3 focus, detail links & toolbox telemetry
  useEffect(() => {
    const onHeaderSearch = (ev: Event) => {
      const detail = (ev as CustomEvent<SearchChangeDetail>).detail;
      if (detail?.source === "header") setSearchQuery(detail.query ?? "");
    };
    const onToggleSaved = () =>
      setActiveTab((prev) => (prev === "saved" ? defaultTab : "saved"));
    const onFocusMobileSearch = () => mobileSearchRef.current?.focus();
    const onResetHome = () => {
      setActiveTab(defaultTab);
      setActivePlatform(null);
      setActiveTag(null);
      setTagsExpanded(false);
      setSearchQuery("");
      window.scrollTo({ top: 0, left: 0, behavior: "smooth" });
    };

    const onDelegatedClick = (ev: MouseEvent) => {
      const targetEl = ev.target as Element | null;
      const topBtn = targetEl?.closest?.("[data-focus-signal-id]");
      if (topBtn) {
        ev.preventDefault();
        const targetId = topBtn.getAttribute("data-focus-signal-id") || "";
        const targetItem =
          derived.allKnownById.get(targetId) ??
          deferred.ensureDeferredRef.current()?.find((i) => i.id === targetId);
        if (!targetItem) return;

        if (
          !archiveSearch.filteredItemsRef.current.some(
            (i) => i.id === targetItem.id
          )
        ) {
          setActiveTab(
            isHubPage || isArchiveRoute || !targetItem.isTopPick ? "all" : "top"
          );
          setActivePlatform(null);
          setActiveTag(null);
          setSearchQuery("");
          syncSearchToHeader("");
        }

        flashHighlight(targetItem.id, 2400);
        trackRadarEvent("top3_locate", {
          signal_id: targetItem.id,
          platform: targetItem.sourcePlatform,
          score: targetItem.score,
          locale,
        });
        setTimeout(() => {
          document
            .getElementById(targetItem.id)
            ?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 60);
        return;
      }

      const detailLink = targetEl?.closest?.("[data-detail-signal-id]");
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

      const toolboxLink = targetEl?.closest?.("[data-toolbox-name]");
      if (toolboxLink) {
        const toolName = toolboxLink.getAttribute("data-toolbox-name") || "";
        const category =
          toolboxLink.getAttribute("data-toolbox-category") || undefined;
        if (toolName) {
          trackRadarEvent("toolbox_click", {
            tool: toolName,
            tool_name: toolName,
            category,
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
  }, [derived.allKnownById, defaultTab, isHubPage, isArchiveRoute, locale, flashHighlight]);

  const handleSelectTab = (nextTab: TabFilter) => {
    if (nextTab !== activeTab) {
      trackRadarEvent("board_tab_change", {
        from_tab: activeTab,
        to_tab: nextTab,
        locale,
      });
    }
    setActiveTab(nextTab);
    if (
      shouldClearPlatformOnTabChange({
        nextTab,
        activePlatform,
        deferredLoaded: deferred.deferredLoaded,
        initialPlatformCounts,
        items: deferred.items,
        savedSnapshots,
      })
    ) {
      setActivePlatform(null);
    }
  };

  const handleSelectPlatform = (platform: SourcePlatform) => {
    const res = resolvePlatformSelection({
      platform,
      activePlatform,
      activeTab,
      activeTag,
      deferredLoaded: deferred.deferredLoaded,
      initialPlatformCounts,
      items: deferred.items,
      tabScopedItems: derived.tabScopedItems,
    });
    if (res.cleared) {
      setActivePlatform(null);
      return;
    }
    if (res.nextTab !== activeTab) setActiveTab(res.nextTab);
    setActivePlatform(platform);
    trackRadarEvent("board_platform_filter", {
      platform,
      tab: res.nextTab,
      locale,
    });
    if (res.clearTag) setActiveTag(null);
  };

  const handleSelectTag = (tag: string) => {
    const res = resolveTagSelection({
      tag,
      activeTag,
      activeTab,
      defaultTab,
      activePlatform,
      deferredLoaded: deferred.deferredLoaded,
      initialDefaultTagCounts,
      platformScopedItems: derived.platformScopedItems,
      savedItems,
    });
    setActiveTag(res.nextTag);
    trackRadarEvent("signal_tag_filter", {
      tag,
      action: res.action,
      tab: activeTab,
      locale,
    });
    if (res.nextTab !== activeTab) setActiveTab(res.nextTab);
    if (res.clearPlatform) setActivePlatform(null);
  };

  return (
    <div>
      <BoardControlsToolbar
        copy={copy}
        activeTab={activeTab}
        searchQuery={searchQuery}
        items={deferred.items}
        deferredLoaded={deferred.deferredLoaded}
        initialTabCounts={initialTabCounts}
        mobileSearchRef={mobileSearchRef}
        onSearchChange={(q) => {
          setSearchQuery(q);
          syncSearchToHeader(q);
        }}
        onSelectTab={handleSelectTab}
      />
      <BoardPlatformBar
        copy={copy}
        activeTab={activeTab}
        activePlatform={activePlatform}
        activeTag={activeTag}
        tagsExpanded={tagsExpanded}
        platformOptions={derived.platformOptions}
        tagCounts={derived.tagCounts}
        displayedTags={derived.displayedTags}
        deferredLoaded={deferred.deferredLoaded}
        initialTabCounts={initialTabCounts}
        savedItemsCount={savedItems.length}
        itemsCount={deferred.items.length}
        tabScopedItemsCount={derived.tabScopedItems.length}
        onClearPlatform={() => {
          if (activePlatform !== null) {
            trackRadarEvent("board_platform_filter", {
              platform: "all",
              tab: activeTab,
              locale,
            });
          }
          setActivePlatform(null);
        }}
        onSelectPlatform={handleSelectPlatform}
        onSelectTag={handleSelectTag}
        onToggleTagsExpanded={() => setTagsExpanded((prev) => !prev)}
      />
      {activeTab === "saved" && (
        <SavedVaultToolbar
          locale={locale}
          activeDate={activeDate}
          siteUrl={siteUrl}
          copy={copy}
          savedItems={savedItems}
          savedSnapshots={savedSnapshots}
          onUpdateSavedSnapshots={setSavedSnapshots}
        />
      )}
      <BoardSignalStream
        locale={locale}
        activeDate={activeDate}
        latestDate={latestDate}
        isHubPage={isHubPage}
        hubKind={hubKind}
        hubSlug={hubSlug}
        siteUrl={siteUrl}
        turnstileSiteKey={turnstileSiteKey}
        copy={copy}
        activeTab={activeTab}
        activePlatform={activePlatform}
        activeTag={activeTag}
        activeSearchCategory={archiveSearch.activeSearchCategory}
        trimmedSearch={archiveSearch.trimmedSearch}
        highlightedId={highlightedId}
        totalItemsCount={deferred.items.length}
        filteredItems={derived.filteredItems}
        remainingDailyItems={derived.remainingDailyItems}
        crossArchiveMatches={archiveSearch.crossArchiveMatches}
        isCrossSearchPending={archiveSearch.isCrossSearchPending}
        savedSnapshots={savedSnapshots}
        hasDeferredSource={deferred.hasDeferredSource}
        deferredSeoLinks={deferredSeoLinks}
        deferredLoaded={deferred.deferredLoaded}
        deferredLoading={deferred.deferredLoading}
        deferredRemainingCount={deferredRemainingCount}
        deferredSentinelRef={deferred.deferredSentinelRef}
        onLoadDeferredItems={deferred.ensureDeferredItemsLoaded}
        onToggleBookmark={toggleBookmark}
        onOpenSignalDetailById={handleOpenSignalDetailById}
        onSearchAllScopes={() => {
          setActiveTab("all");
          setActivePlatform(null);
          setActiveTag(null);
        }}
        onResetAllFilters={() => {
          setActiveTab("all");
          setActivePlatform(null);
          setActiveTag(null);
          setSearchQuery("");
          syncSearchToHeader("");
        }}
      />
    </div>
  );
}
