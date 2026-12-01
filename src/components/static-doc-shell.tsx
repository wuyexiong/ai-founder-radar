"use client";

import Link from "next/link";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ExternalLink,
  Globe,
  MessageSquarePlus,
  Monitor,
  Moon,
  Rss,
  Sun,
} from "lucide-react";
import { BrandLogoMark } from "@/components/brand-logo-icon";
import { FeedbackModal } from "@/components/feedback-modal";
import {
  LOCALE_COOKIE,
  LOCALE_LABELS,
  LOCALES,
  type Locale,
} from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { trackRadarEvent } from "@/lib/analytics";
import {
  getNextThemeMode,
  LEGACY_THEME_STORAGE_KEY,
  normalizeThemeMode,
  resolveEffectiveDark,
  THEME_STORAGE_KEY,
  type ThemeMode,
} from "@/lib/theme";
import { cn } from "@/lib/utils";

function persistLocaleCookie(nextLocale: Locale) {
  const secureAttr =
    typeof window !== "undefined" && window.location.protocol === "https:"
      ? "; Secure"
      : "";
  document.cookie = `${LOCALE_COOKIE}=${encodeURIComponent(nextLocale)}; path=/; max-age=31536000; SameSite=Lax${secureAttr}`;
}

export function StaticDocShell({
  locale,
  page,
  breadcrumbLabel,
  children,
}: {
  locale: Locale;
  page: "about" | "privacy";
  breadcrumbLabel: string;
  children: React.ReactNode;
}) {
  const dict = useMemo(() => getDictionary(locale), [locale]);
  const [themeMode, setThemeMode] = useState<ThemeMode>("system");
  const [themeHydrated, setThemeHydrated] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const langPickerRef = useRef<HTMLDivElement>(null);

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
  }, []);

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

  const displayedThemeMode: ThemeMode = themeHydrated ? themeMode : "system";
  const themeLabel =
    displayedThemeMode === "light"
      ? dict.header.themeLight
      : displayedThemeMode === "dark"
        ? dict.header.themeDark
        : dict.header.themeSystem;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 transition-colors dark:bg-[#090D16] dark:text-slate-100">
      <header className="sticky top-0 z-40 h-14 border-b border-slate-200/90 bg-white/85 backdrop-blur-md dark:border-slate-800/90 dark:bg-[#090D16]/85">
        <div className="mx-auto flex h-full max-w-[1040px] items-center justify-between gap-2.5 px-4 sm:px-6">
          <Link
            href={`/${locale}`}
            prefetch={false}
            className="flex shrink-0 items-center gap-2.5"
          >
            <BrandLogoMark className="h-8 w-8 shrink-0" />
            <span className="text-base font-bold tracking-tight">
              AI Founder Radar
            </span>
          </Link>

          <Link
            href={`/${locale}`}
            prefetch={false}
            className="hidden items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-white hover:text-blue-600 sm:inline-flex dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-blue-400"
          >
            {dict.hub.backToLatest}
          </Link>

          <div className="flex items-center gap-2">
            <div ref={langPickerRef} className="relative">
              <button
                type="button"
                onClick={() => setLangMenuOpen((prev) => !prev)}
                aria-expanded={langMenuOpen}
                aria-haspopup="listbox"
                aria-label={dict.header.switchLang}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 sm:px-3 cursor-pointer dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
              >
                <Globe className="h-3.5 w-3.5 text-slate-600 dark:text-slate-300" />
                <span>{LOCALE_LABELS[locale].short}</span>
              </button>

              {langMenuOpen && (
                <div
                  role="listbox"
                  aria-label={dict.header.languageMenuTitle}
                  className="absolute right-0 top-full z-50 mt-2 w-44 rounded-2xl border border-slate-200/90 bg-white p-1.5 shadow-xl dark:border-slate-800 dark:bg-[#111827]"
                >
                  {LOCALES.map((loc) => {
                    const active = loc === locale;
                    return (
                      <Link
                        key={loc}
                        href={`/${loc}/${page}`}
                        prefetch={false}
                        role="option"
                        aria-selected={active}
                        onClick={() => {
                          persistLocaleCookie(loc);
                          setLangMenuOpen(false);
                        }}
                        className={cn(
                          "flex items-center justify-between rounded-xl px-3 py-2 text-[13px] transition-colors",
                          active
                            ? "bg-slate-100 font-semibold text-slate-900 dark:bg-slate-800 dark:text-white"
                            : "font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/60"
                        )}
                      >
                        <span>{LOCALE_LABELS[loc].native}</span>
                        {active && (
                          <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                        )}
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setLangMenuOpen(false);
                setFeedbackOpen(true);
                trackRadarEvent("feedback_open", {
                  locale,
                  placement: `${page}_header`,
                });
              }}
              aria-label={dict.feedback.triggerTooltip}
              title={dict.feedback.triggerTooltip}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-700 sm:px-2.5 cursor-pointer dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-blue-500/40 dark:hover:text-blue-300"
            >
              <MessageSquarePlus className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              <span className="hidden sm:inline">
                {dict.feedback.triggerLabel}
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                selectThemeMode(getNextThemeMode(displayedThemeMode))
              }
              aria-label={`${dict.header.toggleTheme}: ${themeLabel}`}
              title={`${dict.header.toggleTheme}: ${themeLabel}`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 cursor-pointer dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
            >
              {displayedThemeMode === "light" ? (
                <Sun className="h-4 w-4 text-amber-500" />
              ) : displayedThemeMode === "dark" ? (
                <Moon className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              ) : (
                <Monitor className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      </header>

      <div className="border-b border-slate-200/80 bg-white/60 dark:border-slate-800/70 dark:bg-[#111827]/50">
        <div className="mx-auto flex max-w-[1040px] flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs sm:px-6">
          <nav
            aria-label="Breadcrumb"
            className="flex flex-wrap items-center gap-1.5 text-slate-500 dark:text-slate-400"
          >
            <Link
              href={`/${locale}`}
              prefetch={false}
              className="font-medium text-slate-700 hover:text-blue-600 dark:text-slate-300 dark:hover:text-blue-400"
            >
              {dict.hub.breadcrumbHome}
            </Link>
            <span>/</span>
            <span className="font-semibold text-slate-900 dark:text-white">
              {breadcrumbLabel}
            </span>
          </nav>

          <Link
            href={`/${locale}`}
            prefetch={false}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 transition-colors hover:text-blue-600 sm:hidden dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
          >
            {dict.hub.backToLatest}
          </Link>
        </div>
      </div>

      <main className="mx-auto max-w-[1040px] px-4 py-6 sm:px-6">
        {children}

        <footer className="mt-12 border-t border-slate-200/80 pt-6 pb-10 text-center text-xs text-slate-400 dark:border-slate-800/80 dark:text-slate-500">
          <div className="mb-2.5 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 font-medium text-slate-500 dark:text-slate-400">
            <Link
              href={`/${locale}/about`}
              prefetch={false}
              aria-current={page === "about" ? "page" : undefined}
              className={cn(
                "transition-colors hover:text-blue-600 dark:hover:text-blue-400",
                page === "about" && "font-semibold text-slate-900 dark:text-white"
              )}
            >
              {dict.footer.aboutLabel}
            </Link>
            <span>·</span>
            <Link
              href={`/${locale}/privacy`}
              prefetch={false}
              aria-current={page === "privacy" ? "page" : undefined}
              className={cn(
                "transition-colors hover:text-blue-600 dark:hover:text-blue-400",
                page === "privacy" &&
                  "font-semibold text-slate-900 dark:text-white"
              )}
            >
              {dict.footer.privacyLabel}
            </Link>
            <span>·</span>
            <button
              type="button"
              onClick={() => {
                setFeedbackOpen(true);
                trackRadarEvent("feedback_open", {
                  locale,
                  placement: `${page}_footer`,
                });
              }}
              className="inline-flex items-center gap-1 transition-colors hover:text-blue-600 cursor-pointer dark:hover:text-blue-400"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              <span>{dict.feedback.footerLabel}</span>
            </button>
            <span>·</span>
            <a
              href={`/${locale}/feed.xml`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 transition-colors hover:text-orange-600 dark:hover:text-orange-400"
            >
              <Rss className="h-3.5 w-3.5" />
              <span>{dict.footer.rssLabel}</span>
            </a>
            <span>·</span>
            <a
              href="/sitemap.xml"
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors hover:text-blue-600 dark:hover:text-blue-400"
            >
              {dict.footer.sitemapLabel}
            </a>
            <span>·</span>
            <a
              href="/llms.txt"
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono transition-colors hover:text-blue-600 dark:hover:text-blue-400"
            >
              {dict.footer.llmsLabel}
            </a>
            <span>·</span>
            <a
              href="https://github.com/wuyexiong/ai-founder-radar"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 transition-colors hover:text-slate-900 dark:hover:text-white"
            >
              <span>{dict.footer.githubLabel}</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <p>{dict.footer.copyright}</p>
        </footer>
      </main>

      <FeedbackModal
        open={feedbackOpen}
        onClose={() => setFeedbackOpen(false)}
        locale={locale}
        dict={dict.feedback}
      />
    </div>
  );
}
