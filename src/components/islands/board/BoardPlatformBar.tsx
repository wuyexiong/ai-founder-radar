import { UiIcon } from "../SignalCardIcons";
import { formatTpl } from "@/i18n/format-tpl";
import type { BoardIslandCopy } from "@/i18n/island-copy";
import type { TabFilter } from "@/lib/radar-view-state";
import { cn } from "@/lib/utils";
import type { SourcePlatform } from "@/types/signal";
import { PLATFORM_META } from "../SignalCard";
import {
  COLLAPSED_TAG_LIMIT,
  computeAllSourcesBadgeCount,
} from "./filter-counts";
import type { BoardPlatformOption, BoardTabCounts } from "./types";

export interface BoardPlatformBarProps {
  copy: BoardIslandCopy;
  activeTab: TabFilter;
  activePlatform: SourcePlatform | null;
  activeTag: string | null;
  tagsExpanded: boolean;
  platformOptions: readonly BoardPlatformOption[];
  tagCounts: ReadonlyArray<[string, number]>;
  displayedTags: ReadonlyArray<[string, number]>;
  deferredLoaded: boolean;
  initialTabCounts?: BoardTabCounts;
  savedItemsCount: number;
  itemsCount: number;
  tabScopedItemsCount: number;
  onClearPlatform: () => void;
  onSelectPlatform: (platform: SourcePlatform) => void;
  onSelectTag: (tag: string) => void;
  onToggleTagsExpanded: () => void;
}

export function BoardPlatformBar({
  copy,
  activeTab,
  activePlatform,
  activeTag,
  tagsExpanded,
  platformOptions,
  tagCounts,
  displayedTags,
  deferredLoaded,
  initialTabCounts,
  savedItemsCount,
  itemsCount,
  tabScopedItemsCount,
  onClearPlatform,
  onSelectPlatform,
  onSelectTag,
  onToggleTagsExpanded,
}: BoardPlatformBarProps) {
  if (platformOptions.length <= 1 && tagCounts.length === 0) {
    return null;
  }

  const allSourcesCount = computeAllSourcesBadgeCount({
    activeTab,
    deferredLoaded,
    initialTabCounts,
    savedItemsCount,
    itemsCount,
    tabScopedItemsCount,
  });

  return (
    <div className="mb-4 rounded-xl border border-slate-200/90 bg-white p-3 dark:border-slate-800 dark:bg-[#111827]">
      {platformOptions.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-0.5 text-[11px] font-semibold tracking-wide text-slate-400 dark:text-slate-500">
            {copy.sourcesLabel}
          </span>
          <button
            type="button"
            onClick={onClearPlatform}
            className={cn(
              "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors cursor-pointer tabular-nums",
              activePlatform === null
                ? "bg-slate-900 text-white dark:bg-blue-600 dark:text-white"
                : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
            )}
          >
            {copy.allSources}
            <span className="font-mono text-[10px] opacity-75">
              {allSourcesCount}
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
            const dimmed = !isUnscopedCategory && tabCount === 0 && !selected;

            return (
              <button
                key={platform}
                type="button"
                onClick={() => onSelectPlatform(platform)}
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
                  onClick={() => onSelectTag(tag)}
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
                  {selected && <UiIcon name="close" class="h-3 w-3 opacity-85" />}
                </button>
              );
            })}

            {tagCounts.length > COLLAPSED_TAG_LIMIT && (
              <button
                type="button"
                onClick={onToggleTagsExpanded}
                className="inline-flex items-center gap-0.5 rounded-md border border-dashed border-slate-300 px-2 py-0.5 text-[11px] font-medium text-slate-500 transition-colors hover:border-slate-400 hover:text-slate-800 dark:border-slate-700 dark:text-slate-400 dark:hover:border-slate-600 dark:hover:text-slate-200 cursor-pointer tabular-nums"
              >
                {tagsExpanded ? (
                  <>
                    {copy.collapseAngles}
                    <UiIcon name="chevron-up" class="h-3 w-3" />
                  </>
                ) : (
                  <>
                    {formatTpl(
                      copy.expandAnglesTpl,
                      tagCounts.length - COLLAPSED_TAG_LIMIT
                    )}
                    <UiIcon name="chevron-down" class="h-3 w-3" />
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
