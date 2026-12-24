export type RadarEventName =
  | "signal_outbound_click"
  | "signal_detail_click"
  | "signal_copy_brief"
  | "signal_share_x"
  | "signal_bookmark"
  | "signal_tag_filter"
  | "board_tab_change"
  | "board_platform_filter"
  | "locale_switch"
  | "topic_hub_click"
  | "toolbox_click"
  | "newsletter_submit"
  | "newsletter_cadence_change"
  | "search_query"
  | "search_empty_submit_click"
  | "saved_export"
  | "saved_import"
  | "feedback_open"
  | "feedback_submit"
  | "product_submission"
  | "submit_badge_copy"
  | "weekly_report_filter"
  | "weekly_report_copy_thread"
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
  posthog?: {
    capture?: (event: string, properties?: Record<string, unknown>) => void;
  };
  gtag?: (
    command: "event",
    eventName: string,
    eventParams?: Record<string, unknown>
  ) => void;
}

export function trackRadarEvent(
  eventName: RadarEventName,
  props: RadarEventProps = {}
): void {
  try {
    const g = globalThis as unknown as { window?: AnalyticsWindow };
    const win = g.window;
    if (!win) return;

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
