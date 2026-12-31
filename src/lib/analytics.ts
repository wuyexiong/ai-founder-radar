export const AFR_OWNER_IGNORE_STORAGE_KEY = "afr_ignore_analytics";

export type RadarEventName =
  | "signal_outbound_click"
  | "signal_detail_click"
  | "signal_copy_brief"
  | "signal_share_x"
  | "signal_bookmark"
  | "signal_tag_filter"
  | "board_tab_change"
  | "board_platform_filter"
  | "top3_locate"
  | "locale_switch"
  | "archive_date_select"
  | "header_nav_click"
  | "topic_hub_click"
  | "toolbox_click"
  | "newsletter_submit"
  | "newsletter_cadence_change"
  | "search_query"
  | "search_empty_submit_click"
  | "search_alert_expand"
  | "saved_export"
  | "saved_import"
  | "feedback_open"
  | "feedback_submit"
  | "product_submission"
  | "submit_badge_copy"
  | "sponsor_checkout_click"
  | "weekly_report_filter"
  | "weekly_report_copy_thread"
  | "weekly_report_product_click"
  | "weekly_report_cta_click"
  | "detail_peer_click"
  | "detail_calculator_use"
  | "markdown_twin_click"
  | "detail_copy_ai_prompt"
  | "detail_verdict_set"
  | "detail_note_saved";

export function sanitizeSearchQueryPreview(rawQuery: string): string {
  if (!rawQuery) return "";
  return rawQuery
    .trim()
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\?[^\s]*/g, "")
    .replace(/\s+/g, " ")
    .slice(0, 32);
}

export type RadarEventProps = Record<
  string,
  string | number | boolean | undefined
>;

interface AnalyticsWindow {
  localStorage?: {
    getItem?: (key: string) => string | null;
    setItem?: (key: string, value: string) => void;
    removeItem?: (key: string) => void;
  };
  posthog?: {
    capture?: (event: string, properties?: Record<string, unknown>) => void;
  };
  gtag?: (
    command: "event",
    eventName: string,
    eventParams?: Record<string, unknown>
  ) => void;
}

/**
 * Checks whether the current browser has been opted out as an owner/internal device
 * (`?afr_owner=1` / `localStorage.afr_ignore_analytics === "1"`).
 */
export function isOwnerAnalyticsIgnored(
  storage?: Pick<Storage, "getItem"> | null
): boolean {
  try {
    const store =
      storage ??
      (globalThis as unknown as { window?: AnalyticsWindow }).window
        ?.localStorage;
    return store?.getItem?.(AFR_OWNER_IGNORE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Parses `?afr_owner=1|0` (or `?ignore_analytics=1|0`) from a URL search string,
 * toggles `localStorage.afr_ignore_analytics`, and returns the cleaned URL + new mode.
 */
export function applyOwnerAnalyticsUrlSwitch(params: {
  href: string;
  storage?: Pick<Storage, "setItem" | "removeItem"> | null;
}): { changed: boolean; ignored: boolean; cleanedUrl: string } {
  try {
    const parsed = new URL(params.href, "https://radar.aibuildon.com");
    const rawOwner =
      parsed.searchParams.get("afr_owner") ??
      parsed.searchParams.get("ignore_analytics");
    if (rawOwner === null) {
      return { changed: false, ignored: false, cleanedUrl: params.href };
    }
    const normalized = rawOwner.trim().toLowerCase();
    const enableIgnore =
      normalized === "1" ||
      normalized === "true" ||
      normalized === "on" ||
      normalized === "yes";
    const disableIgnore =
      normalized === "0" || normalized === "false" || normalized === "off";
    if (!enableIgnore && !disableIgnore) {
      return { changed: false, ignored: false, cleanedUrl: params.href };
    }

    if (enableIgnore) {
      params.storage?.setItem?.(AFR_OWNER_IGNORE_STORAGE_KEY, "1");
    } else {
      params.storage?.removeItem?.(AFR_OWNER_IGNORE_STORAGE_KEY);
    }

    parsed.searchParams.delete("afr_owner");
    parsed.searchParams.delete("ignore_analytics");
    const nextSearch = parsed.searchParams.toString();
    const cleanedUrl = `${parsed.pathname}${nextSearch ? `?${nextSearch}` : ""}${parsed.hash}`;
    return {
      changed: true,
      ignored: enableIgnore,
      cleanedUrl,
    };
  } catch {
    return { changed: false, ignored: false, cleanedUrl: params.href };
  }
}

export function trackRadarEvent(
  eventName: RadarEventName,
  props: RadarEventProps = {}
): void {
  try {
    const g = globalThis as unknown as { window?: AnalyticsWindow };
    const win = g.window;
    if (!win || isOwnerAnalyticsIgnored(win.localStorage as Storage)) return;

    const cleanProps: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(props)) {
      if (v !== undefined) {
        cleanProps[k] = v;
      }
    }

    win.posthog?.capture?.(eventName, cleanProps);
    win.gtag?.("event", eventName, cleanProps);
  } catch {
    // Analytics blockers or strict privacy browsers must never disrupt UI actions
  }
}
