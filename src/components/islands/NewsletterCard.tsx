import type { TargetedSubmitEvent } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { UiIcon } from "./SignalCardIcons";
import type { Locale } from "@/i18n/config";
import type { NewsletterIslandCopy } from "@/i18n/island-copy";
import { trackRadarEvent } from "@/lib/analytics";
import type { NewsletterCadence } from "@/lib/newsletter";
import { cn } from "@/lib/utils";
import {
  isLocalhostTurnstileRuntime,
  normalizeTurnstileSiteKey,
  resolveTurnstileSubmitDecision,
  shouldAllowTokenlessFallbackPost,
  TurnstileField,
  type TurnstileStatus,
} from "./TurnstileField";

export type NewsletterPlacement =
  | "sidebar"
  | "inline"
  | "detail"
  | "detail_rail"
  | "detail_teardown_inline"
  | "weekly_revenue_report"
  | "weekly_top5_inline"
  | "search_results_bar"
  | "search_empty_state";

type SubscribeUiStatus =
  | "idle"
  | "submitting"
  | "confirm_required"
  | "pending_mailer"
  | "subscribed"
  | "already"
  | "rate_limited"
  | "error"
  | "local_demo";

export function NewsletterCard({
  copy,
  locale,
  placement = "sidebar",
  defaultCadence = "weekly",
  variant = "card",
  lockCadence = false,
  interestQuery,
  turnstileSiteKey,
}: {
  copy: NewsletterIslandCopy;
  locale: Locale;
  placement?: NewsletterPlacement;
  defaultCadence?: NewsletterCadence;
  variant?: "card" | "strip";
  lockCadence?: boolean;
  interestQuery?: string;
  turnstileSiteKey?: string;
}) {
  const isStrip = variant === "strip";
  const trimmedInterest = (interestQuery ?? "").trim().slice(0, 60);
  const [cadence, setCadence] = useState<NewsletterCadence>(defaultCadence);
  const [emailInput, setEmailInput] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [turnstileActivated, setTurnstileActivated] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileResetNonce, setTurnstileResetNonce] = useState(0);
  const turnstileStatusRef = useRef<TurnstileStatus>("idle");
  const [status, setStatus] = useState<SubscribeUiStatus>("idle");
  const tokenWaiterRef = useRef<((tok: string) => void) | null>(null);

  useEffect(() => {
    return () => {
      if (tokenWaiterRef.current) {
        const resolve = tokenWaiterRef.current;
        tokenWaiterRef.current = null;
        resolve("");
      }
    };
  }, []);

  const cancelPendingWaiter = () => {
    if (tokenWaiterRef.current) {
      const resolve = tokenWaiterRef.current;
      tokenWaiterRef.current = null;
      resolve("");
    }
  };

  const handleTurnstileTokenChange = (tok: string) => {
    setTurnstileToken(tok);
    if (tok && tokenWaiterRef.current) {
      const resolve = tokenWaiterRef.current;
      tokenWaiterRef.current = null;
      resolve(tok);
    }
  };

  const handleTurnstileStatusChange = (nextStatus: TurnstileStatus) => {
    turnstileStatusRef.current = nextStatus;
    if (
      nextStatus === "interactive" ||
      nextStatus === "error" ||
      nextStatus === "timeout"
    ) {
      cancelPendingWaiter();
    }
  };

  const handleTurnstileLoadError = () => {
    cancelPendingWaiter();
  };

  const handleSubmit = async (e: TargetedSubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = emailInput.trim();
    if (!trimmed || status === "submitting") return;

    const hasSiteKey = Boolean(normalizeTurnstileSiteKey(turnstileSiteKey));
    const allowLocalBypass = isLocalhostTurnstileRuntime();
    const decision = resolveTurnstileSubmitDecision({
      hasSiteKey,
      token: turnstileToken,
      status: turnstileStatusRef.current,
      allowLocalhostBypass: allowLocalBypass,
    });

    if (decision === "prompt_interactive") {
      setStatus("error");
      return;
    }

    setStatus("submitting");
    let effectiveToken = turnstileToken;
    let waiterTimedOut = false;
    if (decision === "wait_for_token" || decision === "reset_and_retry") {
      setTurnstileActivated(true);
      if (decision === "reset_and_retry") {
        setTurnstileToken("");
        turnstileStatusRef.current = "verifying";
        setTurnstileResetNonce((n) => n + 1);
      }
      effectiveToken = await new Promise<string>((resolve) => {
        const timer = setTimeout(() => {
          if (tokenWaiterRef.current) {
            waiterTimedOut = true;
            tokenWaiterRef.current = null;
            resolve("");
          }
        }, 10_000);
        tokenWaiterRef.current = (tok: string) => {
          clearTimeout(timer);
          resolve(tok);
        };
      });
    }

    if (
      !effectiveToken &&
      !shouldAllowTokenlessFallbackPost({
        hasSiteKey,
        allowLocalhostBypass: allowLocalBypass,
      })
    ) {
      if (waiterTimedOut && turnstileStatusRef.current === "verifying") {
        turnstileStatusRef.current = "timeout";
      }
      setStatus("error");
      return;
    }

    const resetConsumedTurnstile = () => {
      if (effectiveToken) {
        setTurnstileToken("");
        turnstileStatusRef.current = "verifying";
        setTurnstileResetNonce((n) => n + 1);
      }
    };

    try {
      const res = await fetch("/api/newsletter/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: trimmed,
          locale,
          cadence,
          ...(trimmedInterest ? { interestQuery: trimmedInterest } : {}),
          website: honeypot,
          ...(effectiveToken ? { turnstileToken: effectiveToken } : {}),
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        status?: string;
        code?: string;
      } | null;

      if (res.ok && data?.ok) {
        const nextStatus: SubscribeUiStatus =
          data.status === "already_subscribed"
            ? "already"
            : data.status === "confirmation_required"
              ? "confirm_required"
              : data.status === "pending_mailer"
                ? "pending_mailer"
                : "subscribed";
        setStatus(nextStatus);
        setEmailInput("");
        trackRadarEvent("newsletter_submit", {
          locale,
          placement,
          cadence,
          has_interest_query: Boolean(trimmedInterest),
          result: nextStatus,
        });
      } else if (res.status === 429 || data?.code === "RATE_LIMITED") {
        resetConsumedTurnstile();
        setStatus("rate_limited");
        trackRadarEvent("newsletter_submit", {
          locale,
          placement,
          cadence,
          result: "rate_limited",
        });
      } else if (data?.code === "DB_NOT_CONFIGURED") {
        resetConsumedTurnstile();
        setStatus("local_demo");
      } else {
        if (turnstileStatusRef.current !== "interactive") {
          setTurnstileToken("");
          turnstileStatusRef.current = "verifying";
          setTurnstileResetNonce((n) => n + 1);
        }
        setStatus("error");
        trackRadarEvent("newsletter_submit", {
          locale,
          placement,
          cadence,
          result: "error",
        });
      }
    } catch {
      if (turnstileStatusRef.current !== "interactive") {
        setTurnstileToken("");
        turnstileStatusRef.current = "verifying";
        setTurnstileResetNonce((n) => n + 1);
      }
      setStatus("error");
      trackRadarEvent("newsletter_submit", {
        locale,
        placement,
        cadence,
        result: "error",
      });
    }
  };

  const isCompletedState =
    status === "confirm_required" ||
    status === "pending_mailer" ||
    status === "subscribed" ||
    status === "already";

  const activeTitle =
    cadence === "weekly" ? copy.newsletterWeeklyTitle : copy.newsletterTitle;
  const activeDesc =
    cadence === "weekly" ? copy.newsletterWeeklyDesc : copy.newsletterDesc;

  const isWideHorizontal = isStrip || placement === "detail";

  return (
    <div
      data-newsletter-card={placement}
      data-newsletter-variant={variant}
      data-newsletter-cadence={cadence}
      className={cn(
        "border",
        isStrip
          ? "rounded-xl border-emerald-200/90 bg-gradient-to-r from-emerald-50/80 via-blue-50/45 to-white p-4 sm:px-5 sm:py-4 dark:border-emerald-500/30 dark:from-emerald-950/30 dark:via-blue-950/20 dark:to-[#111827]"
          : placement === "detail"
            ? "rounded-2xl border-blue-200/90 bg-gradient-to-br from-blue-50/75 via-white to-white p-5 sm:p-6 dark:border-blue-500/30 dark:from-blue-950/25 dark:via-[#111827] dark:to-[#111827]"
            : placement === "detail_rail"
              ? "rounded-2xl border-slate-200/90 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-[#111827]"
              : placement === "inline"
                ? "rounded-xl border-blue-200/90 bg-gradient-to-br from-blue-50/70 to-white p-4 dark:border-blue-500/30 dark:from-blue-950/25 dark:to-[#111827]"
                : "rounded-xl border-blue-200/80 bg-gradient-to-br from-blue-50/50 via-white to-white p-4 shadow-2xs dark:border-blue-500/30 dark:from-blue-950/20 dark:via-[#111827] dark:to-[#111827]"
      )}
    >
      <div
        className={cn(
          isWideHorizontal &&
            !isCompletedState &&
            "sm:flex sm:items-center sm:justify-between sm:gap-5"
        )}
      >
        <div className={cn(isWideHorizontal ? "min-w-0 sm:flex-1" : "")}>
          <div className="mb-1 flex flex-wrap items-center gap-1.5">
            <h2
              className={cn(
                "flex items-center gap-1.5 font-bold text-slate-900 dark:text-white",
                isWideHorizontal ? "text-sm sm:text-[14.5px]" : "text-xs"
              )}
            >
              <UiIcon
                name="mail"
                class={cn(
                  "h-4 w-4 shrink-0",
                  isStrip
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-blue-600 dark:text-blue-400"
                )}
              />
              <span>{activeTitle}</span>
            </h2>
            {lockCadence && cadence === "weekly" && (
              <span className="inline-flex items-center rounded-full bg-emerald-100/90 px-2 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300">
                {copy.newsletterWeeklyLabel}
              </span>
            )}
          </div>
          <p
            className={cn(
              "text-xs leading-relaxed text-slate-600 dark:text-slate-300",
              isWideHorizontal && !isCompletedState
                ? "mb-3 sm:mb-0"
                : "mb-2.5"
            )}
          >
            {activeDesc}
          </p>
        </div>

        {!isCompletedState && !lockCadence && !isWideHorizontal && (
          <div
            role="radiogroup"
            aria-label="Newsletter cadence"
            className="mb-2.5 grid grid-cols-2 gap-1 rounded-lg border border-slate-200/80 bg-slate-100/80 p-0.5 dark:border-slate-800 dark:bg-slate-900/80"
          >
            <button
              type="button"
              role="radio"
              aria-checked={cadence === "weekly"}
              data-cadence-option="weekly"
              onClick={() => {
                if (cadence !== "weekly") {
                  setCadence("weekly");
                  trackRadarEvent("newsletter_cadence_change", {
                    locale,
                    placement,
                    cadence: "weekly",
                  });
                }
              }}
              className={cn(
                "flex items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer",
                cadence === "weekly"
                  ? "bg-white text-slate-900 shadow-2xs dark:bg-slate-800 dark:text-white"
                  : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
              )}
            >
              <span>{copy.newsletterWeeklyLabel}</span>
              <span className="rounded bg-emerald-100 px-1 py-0.2 text-[9.5px] font-bold text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                {copy.newsletterWeeklyBadge}
              </span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={cadence === "daily"}
              data-cadence-option="daily"
              onClick={() => {
                if (cadence !== "daily") {
                  setCadence("daily");
                  trackRadarEvent("newsletter_cadence_change", {
                    locale,
                    placement,
                    cadence: "daily",
                  });
                }
              }}
              className={cn(
                "flex items-center justify-center rounded-md px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer",
                cadence === "daily"
                  ? "bg-white text-slate-900 shadow-2xs dark:bg-slate-800 dark:text-white"
                  : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
              )}
            >
              <span>{copy.newsletterDailyLabel}</span>
            </button>
          </div>
        )}

        {isCompletedState ? (
          <div
            role="status"
            className={cn(
              "rounded-lg px-3 py-2 text-xs font-medium",
              status === "confirm_required"
                ? "border border-blue-200/80 bg-blue-50/90 text-blue-800 dark:border-blue-500/35 dark:bg-blue-950/45 dark:text-blue-200"
                : "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
            )}
          >
            {status === "already" ? (
              copy.newsletterAlready
            ) : status === "confirm_required" ? (
              copy.newsletterCheckInbox
            ) : status === "pending_mailer" ? (
              <div className="space-y-1.5">
                <p>{copy.newsletterPendingMailer}</p>
                <a
                  href={`/${locale}/feed.xml`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-blue-700 underline decoration-blue-400/70 underline-offset-2 transition-colors hover:text-blue-800 dark:text-blue-300 dark:hover:text-blue-200"
                >
                  {copy.newsletterRssCta}
                </a>
              </div>
            ) : (
              copy.newsletterSuccess
            )}
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className={cn(
              "space-y-1.5",
              isWideHorizontal && "sm:w-80 sm:shrink-0"
            )}
          >
            {!lockCadence && isWideHorizontal && (
              <div
                role="radiogroup"
                aria-label="Newsletter cadence"
                className="mb-1.5 grid grid-cols-2 gap-1 rounded-lg border border-slate-200/80 bg-slate-100/80 p-0.5 dark:border-slate-800 dark:bg-slate-900/80"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={cadence === "weekly"}
                  data-cadence-option="weekly"
                  onClick={() => {
                if (cadence !== "weekly") {
                  setCadence("weekly");
                  trackRadarEvent("newsletter_cadence_change", {
                    locale,
                    placement,
                    cadence: "weekly",
                  });
                }
              }}
                  className={cn(
                    "flex items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer",
                    cadence === "weekly"
                      ? "bg-white text-slate-900 shadow-2xs dark:bg-slate-800 dark:text-white"
                      : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                  )}
                >
                  <span>{copy.newsletterWeeklyLabel}</span>
                  <span className="rounded bg-emerald-100 px-1 py-0.2 text-[9.5px] font-bold text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                    {copy.newsletterWeeklyBadge}
                  </span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={cadence === "daily"}
                  data-cadence-option="daily"
                  onClick={() => {
                if (cadence !== "daily") {
                  setCadence("daily");
                  trackRadarEvent("newsletter_cadence_change", {
                    locale,
                    placement,
                    cadence: "daily",
                  });
                }
              }}
                  className={cn(
                    "flex items-center justify-center rounded-md px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer",
                    cadence === "daily"
                      ? "bg-white text-slate-900 shadow-2xs dark:bg-slate-800 dark:text-white"
                      : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                  )}
                >
                  <span>{copy.newsletterDailyLabel}</span>
                </button>
              </div>
            )}
            <input
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
              value={honeypot}
              onInput={(e) => setHoneypot(e.currentTarget.value)}
              className="hidden"
            />
            <div className="flex gap-1.5">
              <input
                type="email"
                required
                disabled={status === "submitting"}
                value={emailInput}
                onFocus={() => setTurnstileActivated(true)}
                onInput={(e) => {
                  setTurnstileActivated(true);
                  setEmailInput(e.currentTarget.value);
                  if (
                    status === "error" ||
                    status === "rate_limited" ||
                    status === "local_demo"
                  ) {
                    setStatus("idle");
                  }
                }}
                placeholder="you@example.com"
                className={cn(
                  "flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs focus:border-blue-500 focus:bg-white focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900",
                  isWideHorizontal ? "h-9" : "h-8 bg-slate-50"
                )}
              />
              <button
                type="submit"
                disabled={status === "submitting"}
                className={cn(
                  "shrink-0 rounded-lg bg-slate-900 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-60 dark:bg-blue-600 dark:hover:bg-blue-500 cursor-pointer",
                  isWideHorizontal ? "h-9 px-3.5" : "h-8 px-3"
                )}
              >
                {status === "submitting"
                  ? copy.newsletterSubmitting
                  : copy.newsletterCta}
              </button>
            </div>
            <TurnstileField
              siteKey={turnstileSiteKey}
              action="newsletter_subscribe"
              active={turnstileActivated || emailInput.trim().length > 0}
              resetNonce={turnstileResetNonce}
              onTokenChange={handleTurnstileTokenChange}
              onStatusChange={handleTurnstileStatusChange}
              onLoadError={handleTurnstileLoadError}
            />
            {status === "rate_limited" && (
              <p className="text-[11px] text-amber-700 dark:text-amber-400">
                {copy.newsletterRateLimited}
              </p>
            )}
            {status === "error" && (
              <p className="text-[11px] text-rose-600 dark:text-rose-400">
                {copy.newsletterError}
              </p>
            )}
            {status === "local_demo" && (
              <p className="text-[11px] text-amber-700 dark:text-amber-400">
                {copy.newsletterLocalDemo}
              </p>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
