import type { RefObject } from "preact";
import { UiIcon } from "../SignalCardIcons";
import { buildLocalePath, type Locale } from "@/i18n/config";
import { formatTpl } from "@/i18n/format-tpl";
import type { BoardIslandCopy } from "@/i18n/island-copy";
import {
  sanitizeSearchQueryPreview,
  trackRadarEvent,
} from "@/lib/analytics";
import type { TabFilter } from "@/lib/radar-view-state";
import { cn } from "@/lib/utils";
import type {
  ClientSignalItem,
  SignalCategory,
  SourcePlatform,
} from "@/types/signal";
import { NewsletterCard } from "../NewsletterCard";
import { SignalCard } from "../SignalCard";
import { SearchKeywordAlertBar } from "./SearchKeywordAlertBar";

import type { DeferredSeoSignalLink } from "./types";

export interface BoardSignalStreamProps {
  locale: Locale;
  activeDate: string;
  latestDate?: string;
  isHubPage: boolean;
  hubKind?: "topic" | "source";
  hubSlug?: string;
  siteUrl?: string;
  turnstileSiteKey?: string;
  copy: BoardIslandCopy;
  activeTab: TabFilter;
  activePlatform: SourcePlatform | null;
  activeTag: string | null;
  activeSearchCategory?: SignalCategory;
  trimmedSearch: string;
  highlightedId: string | null;
  totalItemsCount: number;
  filteredItems: readonly ClientSignalItem[];
  remainingDailyItems: readonly ClientSignalItem[];
  crossArchiveMatches: readonly ClientSignalItem[];
  isCrossSearchPending: boolean;
  savedSnapshots: Record<string, ClientSignalItem>;
  hasDeferredSource?: boolean;
  deferredSeoLinks?: readonly DeferredSeoSignalLink[];
  deferredLoaded: boolean;
  deferredLoading: boolean;
  deferredRemainingCount: number;
  deferredSentinelRef: RefObject<HTMLDivElement>;
  onLoadDeferredItems: () => void;
  onToggleBookmark: (item: ClientSignalItem) => void;
  onOpenSignalDetailById: (signalId: string) => void;
  onSearchAllScopes: () => void;
  onResetAllFilters: () => void;
}

export function BoardSignalStream({
  locale,
  activeDate,
  latestDate,
  isHubPage,
  hubKind,
  hubSlug,
  siteUrl,
  turnstileSiteKey,
  copy,
  activeTab,
  activePlatform,
  activeTag,
  activeSearchCategory,
  trimmedSearch,
  highlightedId,
  totalItemsCount,
  filteredItems,
  remainingDailyItems,
  crossArchiveMatches,
  isCrossSearchPending,
  savedSnapshots,
  hasDeferredSource,
  deferredSeoLinks,
  deferredLoaded,
  deferredLoading,
  deferredRemainingCount,
  deferredSentinelRef,
  onLoadDeferredItems,
  onToggleBookmark,
  onOpenSignalDetailById,
  onSearchAllScopes,
  onResetAllFilters,
}: BoardSignalStreamProps) {
  const showSearchResultsAlert =
    trimmedSearch.length >= 2 &&
    activeTab !== "saved" &&
    (filteredItems.length > 0 || crossArchiveMatches.length > 0);

  return (
    <>
      {showSearchResultsAlert && (
        <SearchKeywordAlertBar
          locale={locale}
          query={trimmedSearch}
          mode="results"
          copy={copy}
          turnstileSiteKey={turnstileSiteKey}
        />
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
                  onToggleBookmark={onToggleBookmark}
                  onOpenDetail={(sel) => onOpenSignalDetailById(sel.id)}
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
          <UiIcon name="loader" class="h-4 w-4 animate-spin text-blue-600 dark:text-blue-400" />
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
                  onClick={onSearchAllScopes}
                  className="rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-1.5 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 cursor-pointer dark:border-blue-500/40 dark:bg-blue-500/15 dark:text-blue-300"
                >
                  {copy.searchAllScopesCta}
                </button>
              )}
              <button
                type="button"
                onClick={onResetAllFilters}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {copy.resetAll}
              </button>
            </div>

            <SearchKeywordAlertBar
              locale={locale}
              query={trimmedSearch}
              mode="empty"
              copy={copy}
              turnstileSiteKey={turnstileSiteKey}
            />

            <div className="mx-auto mt-4 max-w-2xl rounded-xl border border-slate-200/85 bg-slate-50/75 px-4 py-3 text-left sm:flex sm:items-center sm:justify-between sm:gap-4 dark:border-slate-800 dark:bg-slate-900/55">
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
                className="mt-2.5 inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:border-blue-400 hover:text-blue-600 sm:mt-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:border-blue-500/50"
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
                : isHubPage && totalItemsCount === 0
                  ? copy.emptyHub
                  : copy.emptyFiltered}
            </p>
            {isHubPage && totalItemsCount === 0 ? (
              <a
                href={`/${locale}`}
                className="mt-3 inline-block rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white dark:bg-blue-600"
              >
                {copy.backToLatest}
              </a>
            ) : (
              <button
                type="button"
                onClick={onResetAllFilters}
                className="mt-3 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white dark:bg-blue-600 cursor-pointer"
              >
                {copy.resetAll}
              </button>
            )}
          </div>
        )
      ) : null}

      {/* Deferred board remainder auto-load sentinel (loads static/inline JSON on scroll/click) */}
      {hasDeferredSource && !deferredLoaded && deferredRemainingCount > 0 && (
        <div
          ref={deferredSentinelRef}
          className="mt-5 rounded-xl border border-slate-200/85 bg-white p-4 text-center dark:border-slate-800 dark:bg-[#111827]"
        >
          <button
            type="button"
            disabled={deferredLoading}
            onClick={onLoadDeferredItems}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:border-blue-300 hover:text-blue-600 disabled:opacity-60 cursor-pointer dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-100 dark:hover:border-blue-500/40 dark:hover:text-blue-300"
          >
            {deferredLoading && (
              <UiIcon name="loader" class="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
            )}
            <span>
              {formatTpl(copy.moreTodayHeadingTpl, deferredRemainingCount)}
            </span>
          </button>
          <p className="mt-1.5 text-[11.5px] text-slate-500 dark:text-slate-400">
            {copy.moreTodaySubnote}
          </p>
          {deferredSeoLinks && deferredSeoLinks.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 border-t border-slate-100 pt-3 text-[11px] dark:border-slate-800/80">
              {deferredSeoLinks.map((lnk) => (
                <a
                  key={lnk.id}
                  href={lnk.href}
                  className="inline-flex max-w-[220px] items-center gap-1 truncate rounded-md border border-slate-200/80 bg-slate-50/70 px-2 py-0.5 text-slate-600 transition-colors hover:border-blue-300 hover:text-blue-600 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300 dark:hover:text-blue-400"
                >
                  <span className="shrink-0 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                    {lnk.badge}
                  </span>
                  <span className="truncate">{lnk.title}</span>
                </a>
              ))}
            </div>
          )}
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
                  onToggleBookmark={onToggleBookmark}
                  onOpenDetail={(sel) => onOpenSignalDetailById(sel.id)}
                />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Cross-archive search loading indicator & matches */}
      {filteredItems.length > 0 && isCrossSearchPending && (
        <div className="mt-4 flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-200 bg-white/80 py-3.5 text-xs text-slate-500 dark:border-slate-800 dark:bg-[#111827]/70 dark:text-slate-400">
          <UiIcon name="loader" class="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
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
                  onToggleBookmark={onToggleBookmark}
                  onOpenDetail={(sel) => onOpenSignalDetailById(sel.id)}
                />
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
