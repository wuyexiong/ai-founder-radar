import { useEffect, useState } from "preact/hooks";
import type { Locale } from "@/i18n/config";
import { formatTpl } from "@/i18n/format-tpl";
import type { BoardIslandCopy } from "@/i18n/island-copy";
import {
  sanitizeSearchQueryPreview,
  trackRadarEvent,
} from "@/lib/analytics";
import { NewsletterCard } from "../NewsletterCard";
import { UiIcon } from "../SignalCardIcons";

export interface SearchKeywordAlertBarProps {
  locale: Locale;
  query: string;
  mode: "results" | "empty";
  copy: Pick<
    BoardIslandCopy,
    | "searchAlertBarPromptTpl"
    | "searchAlertBarBtn"
    | "searchAlertCloseBtn"
    | "searchAlertTitleTpl"
    | "searchAlertDescTpl"
    | "newsletter"
  >;
  turnstileSiteKey?: string;
}

export function SearchKeywordAlertBar({
  locale,
  query,
  mode,
  copy,
  turnstileSiteKey,
}: SearchKeywordAlertBarProps) {
  const displayQuery = query.trim().slice(0, 32);
  const [expanded, setExpanded] = useState(mode === "empty");

  useEffect(() => {
    if (mode === "empty") {
      setExpanded(true);
    }
  }, [mode]);

  if (!displayQuery) return null;

  const alertNewsletterCopy = {
    ...copy.newsletter,
    newsletterWeeklyTitle: formatTpl(copy.searchAlertTitleTpl, displayQuery),
    newsletterWeeklyDesc: formatTpl(copy.searchAlertDescTpl, displayQuery),
  };

  if (mode === "empty") {
    return (
      <div
        data-search-alert-empty="true"
        className="mx-auto mt-5 max-w-2xl text-left"
      >
        <NewsletterCard
          copy={alertNewsletterCopy}
          locale={locale}
          placement="search_empty_state"
          defaultCadence="weekly"
          variant="strip"
          lockCadence
          interestQuery={query}
          turnstileSiteKey={turnstileSiteKey}
        />
      </div>
    );
  }

  return (
    <div data-search-alert-bar="true" className="mb-3.5 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200/85 bg-emerald-50/65 px-3.5 py-2 text-xs dark:border-emerald-500/30 dark:bg-emerald-950/25">
        <div className="flex min-w-0 items-center gap-2 text-slate-700 dark:text-slate-200">
          <UiIcon
            name="sparkles"
            class="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
          />
          <span className="truncate font-medium">
            {formatTpl(copy.searchAlertBarPromptTpl, displayQuery)}
          </span>
        </div>
        <button
          type="button"
          data-search-alert-toggle="true"
          onClick={() => {
            const next = !expanded;
            setExpanded(next);
            if (next) {
              trackRadarEvent("search_alert_expand", {
                locale,
                query_length: query.trim().length,
                query_preview: sanitizeSearchQueryPreview(query),
              });
            }
          }}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-emerald-600 cursor-pointer dark:bg-emerald-600 dark:hover:bg-emerald-500"
        >
          <UiIcon name="mail" class="h-3 w-3" />
          <span>
            {expanded ? copy.searchAlertCloseBtn : copy.searchAlertBarBtn}
          </span>
        </button>
      </div>

      {expanded && (
        <NewsletterCard
          copy={alertNewsletterCopy}
          locale={locale}
          placement="search_results_bar"
          defaultCadence="weekly"
          variant="strip"
          lockCadence
          interestQuery={query}
          turnstileSiteKey={turnstileSiteKey}
        />
      )}
    </div>
  );
}
