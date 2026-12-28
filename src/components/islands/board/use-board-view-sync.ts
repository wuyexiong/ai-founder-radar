import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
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
import type { ClientSignalItem, SourcePlatform } from "@/types/signal";
import { syncSearchToHeader } from "./filter-counts";
import type { BoardPlatformCounts } from "./types";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export function useBoardViewSync(params: {
  routeKey: string;
  defaultTab: TabFilter;
  isHubPage: boolean;
  isArchiveRoute: boolean;
  initialItems: ClientSignalItem[];
  items: ClientSignalItem[];
  deferredItemsUrl?: string;
  deferredLoaded: boolean;
  initialPlatformCounts?: BoardPlatformCounts;
  initialDefaultTagCounts?: Array<[string, number]>;
  ensureDeferredRef: { current: () => void };
  activeTab: TabFilter;
  activePlatform: SourcePlatform | null;
  activeTag: string | null;
  tagsExpanded: boolean;
  searchQuery: string;
  isCrossSearchPending: boolean;
  setActiveTab: (tab: TabFilter) => void;
  setActivePlatform: (plat: SourcePlatform | null) => void;
  setActiveTag: (tag: string | null) => void;
  setTagsExpanded: (expanded: boolean) => void;
  setSearchQuery: (q: string) => void;
  flashHighlight: (signalId: string, durationMs: number) => void;
}): {
  handleOpenSignalDetailById: (signalId: string) => void;
} {
  const {
    routeKey,
    defaultTab,
    isHubPage,
    isArchiveRoute,
    initialItems,
    items,
    deferredItemsUrl,
    deferredLoaded,
    initialPlatformCounts,
    initialDefaultTagCounts,
    ensureDeferredRef,
    activeTab,
    activePlatform,
    activeTag,
    tagsExpanded,
    searchQuery,
    isCrossSearchPending,
    setActiveTab,
    setActivePlatform,
    setActiveTag,
    setTagsExpanded,
    setSearchQuery,
    flashHighlight,
  } = params;

  const [viewStateReady, setViewStateReady] = useState(false);
  const viewIdRef = useRef("");
  const pendingScrollYRef = useRef<number | null>(null);
  const pendingFocusIdRef = useRef<string | null>(null);
  const restoringScrollLockRef = useRef(false);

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
      platformCounts: initialPlatformCounts,
      defaultTagCounts: initialDefaultTagCounts,
      hasDeferredItems: Boolean(deferredItemsUrl),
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
        flashHighlight(resolved.focusSignalId, 2200);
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

      flashHighlight(matched.id, 2600);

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
  }, [
    items,
    isHubPage,
    isArchiveRoute,
    routeKey,
    deferredItemsUrl,
    deferredLoaded,
  ]);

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

    const isDeferredPending = Boolean(deferredItemsUrl && !deferredLoaded);
    if (isDeferredPending && (targetY > 0 || focusId)) {
      ensureDeferredRef.current();
    }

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
        const reachedTargetY =
          Math.abs(window.scrollY - targetY) <= 4 || maxScroll >= targetY - 8;
        if (Math.abs(window.scrollY - targetY) > 2 && maxScroll >= targetY - 8) {
          applyScroll();
        } else if (
          focusId &&
          targetY > 0 &&
          maxScroll < targetY - 40 &&
          !isCrossSearchPending &&
          !isDeferredPending
        ) {
          const el = document.getElementById(focusId);
          if (el) {
            el.scrollIntoView({ behavior: "instant", block: "center" });
          }
        }
        const focusReady = !focusId || Boolean(document.getElementById(focusId));
        if (
          !isCrossSearchPending &&
          (!isDeferredPending || (reachedTargetY && focusReady))
        ) {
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
  }, [viewStateReady, routeKey, isCrossSearchPending, deferredLoaded, deferredItemsUrl]);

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

  return { handleOpenSignalDetailById };
}
