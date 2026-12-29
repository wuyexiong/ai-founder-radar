import type { TargetedMouseEvent } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { UiIcon } from "./SignalCardIcons";
import {
  buildLocalePath,
  LOCALE_COOKIE,
  LOCALE_LABELS,
  LOCALES,
  type Locale,
} from "@/i18n/config";
import { formatTpl } from "@/i18n/format-tpl";
import type { HeaderIslandCopy } from "@/i18n/island-copy";
import { trackRadarEvent } from "@/lib/analytics";
import {
  AFR_FOCUS_SEARCH_EVENT,
  AFR_RESET_BOARD_HOME_EVENT,
  AFR_SAVED_STATE_EVENT,
  AFR_SEARCH_CHANGE_EVENT,
  AFR_TOGGLE_SAVED_TAB_EVENT,
  dispatchOpenFeedback,
  loadSavedSnapshotsFromStorage,
  type SavedStateDetail,
  type SearchChangeDetail,
} from "@/lib/island-events";
import {
  clearDetailReturnContext,
  type DetailReturnContext,
  incrementDetailReturnDepth,
  markDetailForwardRestore,
  readDetailReturnContext,
} from "@/lib/radar-view-state";
import {
  getNextThemeMode,
  LEGACY_THEME_STORAGE_KEY,
  normalizeThemeMode,
  resolveEffectiveDark,
  THEME_STORAGE_KEY,
  type ThemeMode,
} from "@/lib/theme";
import { cn, formatHeaderArchiveDate } from "@/lib/utils";

export const HEADER_SSR_ARCHIVE_DATE_LIMIT = 30;

function persistLocaleCookie(nextLocale: Locale): void {
  if (typeof document === "undefined") return;
  const secureAttr =
    typeof window !== "undefined" && window.location.protocol === "https:"
      ? "; Secure"
      : "";
  document.cookie = `${LOCALE_COOKIE}=${encodeURIComponent(nextLocale)}; path=/; max-age=31536000; SameSite=Lax${secureAttr}`;
}

export interface HeaderControlsProps {
  locale: Locale;
  copy: HeaderIslandCopy;
  variant: "board" | "hub" | "detail" | "doc";
  switcherHrefs: Record<Locale, string>;
  activeDate?: string;
  availableDates?: string[];
  centerBackHref?: string;
  centerBackLabel?: string;
  detailSignalId?: string;
  feedbackPlacement?: string;
}

export function HeaderControls({
  locale,
  copy,
  variant,
  switcherHrefs,
  activeDate = "",
  availableDates = [],
  centerBackHref,
  centerBackLabel,
  detailSignalId,
  feedbackPlacement = "header",
}: HeaderControlsProps) {
  const isBoardLike = variant === "board" || variant === "hub";
  const showDatePicker = variant === "board" && availableDates.length > 0;
  const latestDate = availableDates[0];

  const [themeMode, setThemeMode] = useState<ThemeMode>("system");
  const [themeHydrated, setThemeHydrated] = useState(false);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [savedCount, setSavedCount] = useState(0);
  const [savedTabActive, setSavedTabActive] = useState(false);
  const [returnCtx, setReturnCtx] = useState<DetailReturnContext | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const datePickerRef = useRef<HTMLDivElement>(null);
  const langPickerRef = useRef<HTMLDivElement>(null);

  // Initialize theme + system dark media listener
  useEffect(() => {
    try {
      const savedTheme =
        localStorage.getItem(THEME_STORAGE_KEY) ||
        localStorage.getItem(LEGACY_THEME_STORAGE_KEY);
      const initialMode = normalizeThemeMode(savedTheme);
      setThemeMode(initialMode);
      setThemeHydrated(true);
      const prefersDark = window.matchMedia(
        "(prefers-color-scheme: dark)"
      ).matches;
      document.documentElement.classList.toggle(
        "dark",
        resolveEffectiveDark(initialMode, prefersDark)
      );
    } catch {
      setThemeHydrated(true);
    }

    if (isBoardLike) {
      const { nextMap } = loadSavedSnapshotsFromStorage();
      setSavedCount(Object.keys(nextMap).length);
      try {
        const params = new URLSearchParams(window.location.search);
        const q = params.get("q")?.trim() || "";
        if (q) setSearchQuery(q);
        if (params.get("tab") === "saved") setSavedTabActive(true);
      } catch {
        // ignore
      }
    }
  }, [isBoardLike]);

  useEffect(() => {
    if (!themeHydrated) return;
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const syncTheme = () => {
      document.documentElement.classList.toggle(
        "dark",
        resolveEffectiveDark(themeMode, mql.matches)
      );
    };
    syncTheme();
    if (themeMode !== "system") return;
    if (typeof mql.addEventListener === "function") {
      mql.addEventListener("change", syncTheme);
      return () => mql.removeEventListener("change", syncTheme);
    }
    return undefined;
  }, [themeMode, themeHydrated]);

  // Sync desktop search + saved badge with BoardFilterIsland
  useEffect(() => {
    if (!isBoardLike) return;

    const onSearchSync = (ev: Event) => {
      const detail = (ev as CustomEvent<SearchChangeDetail>).detail;
      if (detail?.source === "board") {
        setSearchQuery(detail.query ?? "");
      }
    };

    const onSavedSync = (ev: Event) => {
      const detail = (ev as CustomEvent<SavedStateDetail>).detail;
      if (!detail) return;
      setSavedCount(detail.count);
      setSavedTabActive(detail.savedTabActive);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (searchInputRef.current && searchInputRef.current.offsetParent !== null) {
          searchInputRef.current.focus();
        } else {
          window.dispatchEvent(new CustomEvent(AFR_FOCUS_SEARCH_EVENT));
        }
      }
    };

    const onLogoClick = (e: MouseEvent) => {
      const logoLink = (e.target as Element | null)?.closest?.(
        "[data-header-home-link]"
      );
      if (!logoLink) return;
      clearDetailReturnContext();
      if (
        variant === "board" &&
        window.location.pathname === `/${locale}` &&
        e.button === 0 &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.shiftKey &&
        !e.altKey
      ) {
        e.preventDefault();
        setSearchQuery("");
        window.dispatchEvent(new CustomEvent(AFR_RESET_BOARD_HOME_EVENT));
      }
    };

    const onPageShowOrStorage = (ev: Event) => {
      if (
        ev.type === "storage" &&
        (ev as StorageEvent).key &&
        !(ev as StorageEvent).key!.startsWith("afr-")
      ) {
        return;
      }
      const { nextMap } = loadSavedSnapshotsFromStorage();
      setSavedCount(Object.keys(nextMap).length);
    };

    window.addEventListener(AFR_SEARCH_CHANGE_EVENT, onSearchSync);
    window.addEventListener(AFR_SAVED_STATE_EVENT, onSavedSync);
    window.addEventListener("pageshow", onPageShowOrStorage);
    window.addEventListener("storage", onPageShowOrStorage);
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("click", onLogoClick);
    return () => {
      window.removeEventListener(AFR_SEARCH_CHANGE_EVENT, onSearchSync);
      window.removeEventListener(AFR_SAVED_STATE_EVENT, onSavedSync);
      window.removeEventListener("pageshow", onPageShowOrStorage);
      window.removeEventListener("storage", onPageShowOrStorage);
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("click", onLogoClick);
    };
  }, [isBoardLike, locale, variant]);

  // Global lightweight delegated tracking for SSR links (header/footer nav, sponsor checkout, .md twins, hero peer strip)
  useEffect(() => {
    const onStaticTrackedClick = (e: MouseEvent) => {
      const targetEl = e.target as Element | null;
      if (!targetEl) return;

      const navLink = targetEl.closest?.("[data-nav-target]");
      if (navLink) {
        const target = navLink.getAttribute("data-nav-target") || "";
        const placement =
          navLink.getAttribute("data-nav-placement") || "header";
        if (target) {
          trackRadarEvent("header_nav_click", {
            target,
            placement,
            variant,
            locale,
          });
        }
        return;
      }

      const sponsorBtn = targetEl.closest?.(
        '[data-sponsor-checkout], [data-open-feedback="submit_featured"]'
      );
      if (sponsorBtn) {
        const isDirect = sponsorBtn.hasAttribute("data-sponsor-checkout");
        trackRadarEvent("sponsor_checkout_click", {
          mode: isDirect ? "direct_checkout" : "feedback_fallback",
          locale,
        });
        return;
      }

      const mdLink = targetEl.closest?.("[data-markdown-twin-link]");
      if (mdLink) {
        trackRadarEvent("markdown_twin_click", {
          placement:
            mdLink.getAttribute("data-markdown-twin-link") || "static",
          signal_id: detailSignalId,
          variant,
          locale,
        });
        return;
      }

      const peerLink = targetEl.closest?.("[data-detail-peer-placement]");
      if (peerLink) {
        trackRadarEvent("detail_peer_click", {
          target_signal_id:
            peerLink.getAttribute("data-detail-signal-id") || undefined,
          source_signal_id: detailSignalId,
          placement:
            peerLink.getAttribute("data-detail-peer-placement") || "peer",
          locale,
        });
        return;
      }

      const weeklyCta = targetEl.closest?.("[data-weekly-cta-placement]");
      if (weeklyCta) {
        trackRadarEvent("weekly_report_cta_click", {
          placement:
            weeklyCta.getAttribute("data-weekly-cta-placement") || "detail",
          signal_id: detailSignalId,
          locale,
        });
        return;
      }

      const dealLink = targetEl.closest?.("[data-weekly-deal-id]");
      if (dealLink) {
        trackRadarEvent("weekly_report_product_click", {
          signal_id: dealLink.getAttribute("data-weekly-deal-id") || undefined,
          placement: "valuation_table",
          locale,
        });
      }
    };

    document.addEventListener("click", onStaticTrackedClick);
    return () => document.removeEventListener("click", onStaticTrackedClick);
  }, [locale, variant, detailSignalId]);

  // Detail page smart back-to-issue restoration
  useEffect(() => {
    if (variant !== "detail" || !centerBackHref) return;
    const syncCtx = () => setReturnCtx(readDetailReturnContext());
    syncCtx();
    window.addEventListener("popstate", syncCtx);

    const onDelegatedDetailBack = (e: MouseEvent) => {
      const link = (e.target as Element | null)?.closest?.(
        "[data-detail-issue-link]"
      ) as HTMLAnchorElement | null;
      if (!link) return;
      if (
        e.defaultPrevented ||
        e.button !== 0 ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey
      ) {
        return;
      }
      const ctx = readDetailReturnContext();
      if (!ctx || ctx.pathname !== centerBackHref) return;
      if (ctx.detailDepth <= 1) {
        e.preventDefault();
        window.history.back();
        return;
      }
      link.href = ctx.returnHref;
      markDetailForwardRestore();
    };

    const onHomeReset = (e: MouseEvent) => {
      const link = (e.target as Element | null)?.closest?.(
        "[data-header-home-link], [data-breadcrumb-home-link]"
      );
      if (link) clearDetailReturnContext();
    };

    document.addEventListener("click", onDelegatedDetailBack);
    document.addEventListener("click", onHomeReset);
    return () => {
      window.removeEventListener("popstate", syncCtx);
      document.removeEventListener("click", onDelegatedDetailBack);
      document.removeEventListener("click", onHomeReset);
    };
  }, [variant, centerBackHref]);

  // Close popovers on outside click / Escape
  useEffect(() => {
    if (!datePickerOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        datePickerRef.current &&
        !datePickerRef.current.contains(e.target as Node)
      ) {
        setDatePickerOpen(false);
      }
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDatePickerOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onEscape);
    };
  }, [datePickerOpen]);

  useEffect(() => {
    if (!langMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        langPickerRef.current &&
        !langPickerRef.current.contains(e.target as Node)
      ) {
        setLangMenuOpen(false);
      }
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLangMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onEscape);
    };
  }, [langMenuOpen]);

  const selectThemeMode = (nextMode: ThemeMode) => {
    setThemeMode(nextMode);
    setThemeHydrated(true);
    const prefersDark = window.matchMedia(
      "(prefers-color-scheme: dark)"
    ).matches;
    document.documentElement.classList.toggle(
      "dark",
      resolveEffectiveDark(nextMode, prefersDark)
    );
    try {
      localStorage.setItem(THEME_STORAGE_KEY, nextMode);
      localStorage.removeItem(LEGACY_THEME_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  };

  const handleDesktopSearchInput = (nextVal: string) => {
    setSearchQuery(nextVal);
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent<SearchChangeDetail>(AFR_SEARCH_CHANGE_EVENT, {
          detail: { query: nextVal, source: "header" },
        })
      );
    }
  };

  const archiveMonths = useMemo(() => {
    const renderedDates = datePickerOpen
      ? availableDates
      : availableDates.slice(0, HEADER_SSR_ARCHIVE_DATE_LIMIT);
    const shouldAppendActive =
      !datePickerOpen &&
      Boolean(activeDate) &&
      availableDates.includes(activeDate) &&
      !renderedDates.includes(activeDate);
    const effectiveDates = shouldAppendActive
      ? [...renderedDates, activeDate]
      : renderedDates;

    const groups = new Map<string, string[]>();
    for (const d of effectiveDates) {
      const month = d.slice(0, 7);
      const list = groups.get(month);
      if (list) list.push(d);
      else groups.set(month, [d]);
    }
    return Array.from(groups.entries());
  }, [availableDates, activeDate, datePickerOpen]);

  const formattedHeaderDate = showDatePicker
    ? formatHeaderArchiveDate(activeDate, latestDate)
    : "";

  const canRestoreDetailToIssue = Boolean(
    variant === "detail" &&
      centerBackHref &&
      returnCtx &&
      returnCtx.pathname === centerBackHref
  );
  const resolvedCenterBackHref =
    canRestoreDetailToIssue && returnCtx ? returnCtx.returnHref : centerBackHref;

  const handleCenterBackClick = (
    e: TargetedMouseEvent<HTMLAnchorElement>
  ) => {
    if (
      !canRestoreDetailToIssue ||
      !returnCtx ||
      e.defaultPrevented ||
      e.button !== 0 ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey
    ) {
      return;
    }
    if (returnCtx.detailDepth <= 1 && typeof window !== "undefined") {
      e.preventDefault();
      window.history.back();
      return;
    }
    markDetailForwardRestore();
  };

  const displayedThemeMode: ThemeMode = themeHydrated ? themeMode : "system";
  const themeLabel =
    displayedThemeMode === "light"
      ? copy.themeLight
      : displayedThemeMode === "dark"
        ? copy.themeDark
        : copy.themeSystem;
  const fullThemeTitle = `${copy.toggleTheme}: ${themeLabel}`;

  return (
    <>
      {/* Center slot: Date Picker Popover (Home/Archive) OR Back Link (Hub/Detail/Doc) */}
      {showDatePicker ? (
        <div ref={datePickerRef} className="relative">
          <button
            type="button"
            onClick={() => {
              setDatePickerOpen((prev) => !prev);
              setLangMenuOpen(false);
            }}
            aria-expanded={datePickerOpen}
            aria-controls="daily-archive-popover"
            aria-label={`${activeDate} · ${copy.jumpToDate}`}
            title={`${activeDate} · ${copy.jumpToDate}`}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 font-mono text-xs font-semibold tabular-nums transition-colors sm:px-3 cursor-pointer",
              datePickerOpen
                ? "border-slate-300 bg-slate-100/90 text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                : "border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-slate-700 dark:hover:bg-slate-800"
            )}
          >
            <UiIcon name="calendar" class="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" />
            <span>{formattedHeaderDate}</span>
            {activeDate === latestDate && (
              <span className="hidden rounded bg-emerald-500/15 px-1.5 py-0.5 font-sans text-[10px] leading-none font-semibold text-emerald-700 sm:inline dark:text-emerald-300">
                {copy.latestBadge}
              </span>
            )}
            <UiIcon
              name="chevron-down"
              class={cn(
                "h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform",
                datePickerOpen && "rotate-180"
              )}
            />
          </button>

          {/* Always rendered in SSR HTML (hidden via CSS when closed) so search crawlers index all /daily/YYYY-MM-DD links */}
          <nav
            id="daily-archive-popover"
            aria-label={copy.jumpToDate}
            className={cn(
              "absolute left-1/2 top-full z-50 mt-2 w-72 -translate-x-1/2 rounded-xl border border-slate-200 bg-white p-3 shadow-lg sm:w-80 dark:border-slate-800 dark:bg-[#111827]",
              !datePickerOpen && "hidden"
            )}
          >
            <div className="mb-2.5 border-b border-slate-100 pb-2 text-xs dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-600 tabular-nums dark:text-slate-300">
                  {availableDates.length === 1
                    ? copy.archiveCountOne
                    : formatTpl(copy.archiveCountManyTpl, availableDates.length)}
                </span>
                {latestDate && activeDate !== latestDate && (
                  <a
                    href={`/${locale}`}
                    className="rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 transition-colors hover:bg-blue-100 dark:bg-blue-500/15 dark:text-blue-300 dark:hover:bg-blue-500/25"
                  >
                    {copy.backToLatestDate}
                  </a>
                )}
              </div>
              <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                {copy.dailyScheduleNote}
              </p>
            </div>

            <div className="thin-scrollbar max-h-64 space-y-3 overflow-y-auto pr-1">
              {archiveMonths.map(([month, monthDates]) => (
                <div key={month}>
                  <div className="mb-1.5 font-mono text-[11px] font-bold text-slate-400 dark:text-slate-500">
                    {month}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {monthDates.map((d) => {
                      const isCurrent = d === activeDate;
                      const isLatest = d === latestDate;
                      const targetHref = buildLocalePath(locale, d, latestDate);
                      return (
                        <a
                          key={d}
                          href={targetHref}
                          title={d}
                          onClick={() => {
                            if (d !== activeDate) {
                              trackRadarEvent("archive_date_select", {
                                target_date: d,
                                from_date: activeDate,
                                locale,
                              });
                            }
                          }}
                          className={cn(
                            "flex items-center justify-center gap-1 rounded-md border px-2 py-1 font-mono text-xs font-medium tabular-nums transition-colors",
                            isCurrent
                              ? "border-slate-900 bg-slate-900 text-white dark:border-blue-500 dark:bg-blue-600 dark:text-white"
                              : "border-slate-200/80 bg-slate-50/80 text-slate-700 hover:border-blue-300 hover:bg-blue-50/70 hover:text-blue-700 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300 dark:hover:border-blue-500/40 dark:hover:text-blue-300"
                          )}
                        >
                          <span>{d.slice(5)}</span>
                          {isLatest && (
                            <span
                              className={cn(
                                "h-1.5 w-1.5 rounded-full",
                                isCurrent ? "bg-emerald-300" : "bg-emerald-500"
                              )}
                            />
                          )}
                        </a>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </nav>
        </div>
      ) : resolvedCenterBackHref && centerBackLabel ? (
        <a
          href={resolvedCenterBackHref}
          data-header-center-back="true"
          onClick={variant === "detail" ? handleCenterBackClick : undefined}
          className="hidden items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-white hover:text-blue-600 sm:inline-flex dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-blue-400"
        >
          {centerBackLabel}
        </a>
      ) : null}

      {/* Right slot: Desktop Search + Language Switcher + Saved Vault + Feedback + Theme Toggle */}
      <div className="flex items-center gap-1.5 sm:gap-2">
        {isBoardLike && (
          <div className="relative hidden md:block">
            <UiIcon name="search" class="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onInput={(e) => handleDesktopSearchInput(e.currentTarget.value)}
              placeholder={copy.searchDesktop}
              className="block h-8 w-44 rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-7 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none xl:w-56 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-blue-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => handleDesktopSearchInput("")}
                className="absolute right-2 top-1/2 inline-flex -translate-y-1/2 items-center justify-center text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <UiIcon name="close" class="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}

        <div ref={langPickerRef} className="relative">
          <button
            type="button"
            onClick={() => {
              setLangMenuOpen((prev) => !prev);
              setDatePickerOpen(false);
            }}
            aria-expanded={langMenuOpen}
            aria-haspopup="listbox"
            aria-label={copy.switchLang}
            title={copy.switchLang}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold leading-none transition-colors sm:px-3 cursor-pointer",
              langMenuOpen
                ? "border-slate-300 bg-slate-100/90 text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                : "border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 dark:hover:border-slate-700 dark:hover:bg-slate-800"
            )}
          >
            <UiIcon name="globe" class="h-3.5 w-3.5 text-slate-600 dark:text-slate-300" />
            <span>{LOCALE_LABELS[locale].short}</span>
          </button>

          {langMenuOpen && (
            <div
              role="listbox"
              aria-label={copy.languageMenuTitle}
              className="absolute right-0 top-full z-50 mt-2 w-44 rounded-2xl border border-slate-200/90 bg-white p-1.5 shadow-xl shadow-slate-900/10 dark:border-slate-800 dark:bg-[#111827] dark:shadow-black/40"
            >
              <div className="px-3 pt-1.5 pb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {copy.languageMenuTitle}
              </div>
              <div className="space-y-0.5">
                {LOCALES.map((loc) => {
                  const active = loc === locale;
                  const info = LOCALE_LABELS[loc];
                  return (
                    <a
                      key={loc}
                      href={switcherHrefs[loc]}
                      role="option"
                      aria-selected={active}
                      onClick={() => {
                        persistLocaleCookie(loc);
                        if (!active) {
                          trackRadarEvent("locale_switch", {
                            from_locale: locale,
                            to_locale: loc,
                            variant,
                          });
                        }
                        if (variant === "detail" && !active && detailSignalId) {
                          incrementDetailReturnDepth(detailSignalId);
                        }
                        setLangMenuOpen(false);
                      }}
                      className={cn(
                        "flex items-center justify-between rounded-xl px-3 py-2 text-[13px] transition-colors",
                        active
                          ? "bg-slate-100 font-semibold text-slate-900 dark:bg-slate-800 dark:text-white"
                          : "font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/60 dark:hover:text-white"
                      )}
                    >
                      <span>{info.native}</span>
                      {active && (
                        <UiIcon name="check" class="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      )}
                    </a>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {isBoardLike && (
          <button
            type="button"
            onClick={() =>
              window.dispatchEvent(new CustomEvent(AFR_TOGGLE_SAVED_TAB_EVENT))
            }
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2 text-xs font-medium tabular-nums transition-colors sm:px-2.5 cursor-pointer",
              savedTabActive
                ? "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
            )}
          >
            <UiIcon name="bookmark" class="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{copy.saved}</span>
            <span className="font-mono">{savedCount}</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            setLangMenuOpen(false);
            setDatePickerOpen(false);
            dispatchOpenFeedback(feedbackPlacement);
          }}
          aria-label={copy.feedbackTriggerTooltip}
          title={copy.feedbackTriggerTooltip}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-700 sm:px-2.5 cursor-pointer dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-blue-500/40 dark:hover:text-blue-300"
        >
          <UiIcon name="message-square-plus" class="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
          <span className="hidden sm:inline">{copy.feedbackTriggerLabel}</span>
        </button>

        <button
          type="button"
          onClick={() =>
            selectThemeMode(getNextThemeMode(displayedThemeMode))
          }
          aria-label={fullThemeTitle}
          title={fullThemeTitle}
          className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-slate-700 dark:hover:bg-slate-800 cursor-pointer"
        >
          {displayedThemeMode === "light" ? (
            <UiIcon name="sun" class="h-4 w-4 text-amber-500" />
          ) : displayedThemeMode === "dark" ? (
            <UiIcon name="moon" class="h-4 w-4 text-blue-600 dark:text-blue-400" />
          ) : (
            <UiIcon name="monitor" class="h-4 w-4" />
          )}
        </button>
      </div>
    </>
  );
}
