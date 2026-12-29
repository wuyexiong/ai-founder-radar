import type { ComponentChildren, RefObject } from "preact";
import { useMemo } from "preact/hooks";
import { UiIcon } from "../SignalCardIcons";
import type { BoardIslandCopy } from "@/i18n/island-copy";
import type { TabFilter } from "@/lib/radar-view-state";
import { cn } from "@/lib/utils";
import type { ClientSignalItem } from "@/types/signal";
import { computeTabBadgeCount } from "./filter-counts";
import type { BoardTabCounts } from "./types";

export interface BoardControlsToolbarProps {
  copy: BoardIslandCopy;
  activeTab: TabFilter;
  searchQuery: string;
  items: readonly ClientSignalItem[];
  deferredLoaded: boolean;
  initialTabCounts?: BoardTabCounts;
  mobileSearchRef: RefObject<HTMLInputElement>;
  onSearchChange: (nextQuery: string) => void;
  onSelectTab: (nextTab: TabFilter) => void;
}

export function BoardControlsToolbar({
  copy,
  activeTab,
  searchQuery,
  items,
  deferredLoaded,
  initialTabCounts,
  mobileSearchRef,
  onSearchChange,
  onSelectTab,
}: BoardControlsToolbarProps) {
  const tabs: Array<{ id: TabFilter; label: string; icon: ComponentChildren }> =
    useMemo(
      () => [
        {
          id: "top",
          label: copy.tabs.top,
          icon: <UiIcon name="flame" class="h-3.5 w-3.5 text-orange-500" />,
        },
        {
          id: "all",
          label: copy.tabs.all,
          icon: <UiIcon name="layers" class="h-3.5 w-3.5" />,
        },
        {
          id: "revenue",
          label: copy.tabs.revenue,
          icon: <UiIcon name="trending-up" class="h-3.5 w-3.5 text-emerald-500" />,
        },
        {
          id: "launch",
          label: copy.tabs.launch,
          icon: <UiIcon name="sparkles" class="h-3.5 w-3.5 text-amber-500" />,
        },
        {
          id: "pain_point",
          label: copy.tabs.pain_point,
          icon: <UiIcon name="target" class="h-3.5 w-3.5 text-blue-500" />,
        },
        {
          id: "ai_trend",
          label: copy.tabs.ai_trend,
          icon: (
            <UiIcon name="terminal" class="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
          ),
        },
      ],
      [copy.tabs]
    );

  return (
    <>
      {/* Mobile search bar */}
      <div className="mb-4 md:hidden">
        <div className="relative">
          <UiIcon name="search" class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            ref={mobileSearchRef}
            type="text"
            value={searchQuery}
            onInput={(e) => {
              onSearchChange(e.currentTarget.value);
            }}
            placeholder={copy.searchMobile}
            className="block h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-8 text-xs dark:border-slate-800 dark:bg-[#111827]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              className="absolute right-2.5 top-1/2 inline-flex -translate-y-1/2 items-center justify-center text-slate-400"
            >
              <UiIcon name="close" class="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Primary sticky category tabs */}
      <div className="no-scrollbar sticky top-14 z-30 -mx-4 mb-2.5 flex items-center gap-1.5 overflow-x-auto bg-[#F8FAFC]/95 px-4 py-2 backdrop-blur-sm sm:mx-0 sm:px-0 dark:bg-[#090D16]/95">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          const count = computeTabBadgeCount({
            tabId: tab.id,
            deferredLoaded,
            initialTabCounts,
            items,
          });

          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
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
    </>
  );
}
