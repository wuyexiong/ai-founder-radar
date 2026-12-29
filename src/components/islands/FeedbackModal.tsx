import type {
  ComponentChildren,
  TargetedKeyboardEvent,
  TargetedSubmitEvent,
} from "preact";
import { createPortal } from "preact/compat";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { UiIcon } from "./SignalCardIcons";
import type { Locale } from "@/i18n/config";
import type { FeedbackIslandCopy } from "@/i18n/island-copy";
import { trackRadarEvent } from "@/lib/analytics";
import {
  FEEDBACK_MAX_CONTACT_LENGTH,
  FEEDBACK_MAX_LENGTH,
  FEEDBACK_MIN_LENGTH,
  FEEDBACK_TYPES,
  type FeedbackType,
} from "@/lib/feedback";
import {
  AFR_OPEN_FEEDBACK_EVENT,
  type OpenFeedbackDetail,
} from "@/lib/island-events";
import { cn } from "@/lib/utils";
import {
  isLocalhostTurnstileRuntime,
  normalizeTurnstileSiteKey,
  resolveTurnstileSubmitDecision,
  shouldAllowTokenlessFallbackPost,
  TurnstileField,
  type TurnstileStatus,
} from "./TurnstileField";

type FeedbackSubmitStatus =
  | "idle"
  | "submitting"
  | "submitted"
  | "too_short"
  | "rate_limited"
  | "local_demo"
  | "error";

const TYPE_ICONS: Record<FeedbackType, ComponentChildren> = {
  suggestion: <UiIcon name="lightbulb" class="h-3.5 w-3.5 text-amber-500" />,
  bug: <UiIcon name="bug" class="h-3.5 w-3.5 text-rose-500" />,
  source: <UiIcon name="radio" class="h-3.5 w-3.5 text-emerald-500" />,
  other: <UiIcon name="message-circle" class="h-3.5 w-3.5 text-blue-500" />,
};

export function FeedbackModal({
  locale,
  copy,
  turnstileSiteKey,
  initialOpen = false,
  initialOpener = null,
}: {
  locale: Locale;
  copy: FeedbackIslandCopy;
  turnstileSiteKey?: string;
  initialOpen?: boolean;
  initialOpener?: HTMLElement | null;
}) {
  const titleId = useId();
  const messageId = useId();
  const contactId = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(initialOpener);
  const tokenWaiterRef = useRef<((tok: string) => void) | null>(null);

  const [open, setOpen] = useState(initialOpen);
  const [type, setType] = useState<FeedbackType>("suggestion");
  const [message, setMessage] = useState("");
  const [contact, setContact] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileResetNonce, setTurnstileResetNonce] = useState(0);
  const turnstileStatusRef = useRef<TurnstileStatus>("idle");
  const [status, setStatus] = useState<FeedbackSubmitStatus>("idle");

  // Listen for custom DOM events + delegated `[data-open-feedback]` buttons (e.g. Footer.astro)
  useEffect(() => {
    const captureOpener = () => {
      if (document.activeElement instanceof HTMLElement) {
        openerRef.current = document.activeElement;
      }
    };

    const onOpenEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenFeedbackDetail>).detail;
      captureOpener();
      setOpen(true);
      trackRadarEvent("feedback_open", {
        locale,
        placement: detail?.placement || "event",
      });
    };

    const onDelegatedClick = (ev: MouseEvent) => {
      const target = (ev.target as Element | null)?.closest?.(
        "[data-open-feedback]"
      );
      if (!target) return;
      ev.preventDefault();
      captureOpener();
      const placement =
        target.getAttribute("data-open-feedback") || "delegated";
      setOpen(true);
      trackRadarEvent("feedback_open", { locale, placement });
    };

    window.addEventListener(AFR_OPEN_FEEDBACK_EVENT, onOpenEvent);
    document.addEventListener("click", onDelegatedClick);
    return () => {
      window.removeEventListener(AFR_OPEN_FEEDBACK_EVENT, onOpenEvent);
      document.removeEventListener("click", onDelegatedClick);
    };
  }, [locale]);

  useEffect(() => {
    if (!open) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusTimer = setTimeout(() => {
      textareaRef.current?.focus();
    }, 30);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && status !== "submitting") {
        e.preventDefault();
        if (status === "submitted") {
          setMessage("");
          setStatus("idle");
        }
        setOpen(false);
        return;
      }
      if (e.key === "Tab" && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]):not([tabindex="-1"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKeyDown);
      if (tokenWaiterRef.current) {
        const resolve = tokenWaiterRef.current;
        tokenWaiterRef.current = null;
        resolve("");
      }
      openerRef.current?.focus?.();
    };
  }, [open, status]);

  if (!open) return null;

  const resetFormForAnother = () => {
    setMessage("");
    setTurnstileToken("");
    turnstileStatusRef.current = "verifying";
    setTurnstileResetNonce((n) => n + 1);
    setStatus("idle");
    setTimeout(() => {
      textareaRef.current?.focus();
    }, 30);
  };

  const handleClose = () => {
    if (status === "submitting") return;
    if (status === "submitted") {
      setMessage("");
      setStatus("idle");
    }
    setOpen(false);
  };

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

  const submitFeedback = async () => {
    if (status === "submitting") return;

    const trimmed = message.trim();
    if (trimmed.length < FEEDBACK_MIN_LENGTH) {
      setStatus("too_short");
      textareaRef.current?.focus();
      return;
    }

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

    const pagePath =
      typeof window !== "undefined"
        ? `${window.location.pathname}${window.location.search}`
        : `/${locale}`;

    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type,
          message: trimmed,
          contact: contact.trim() || undefined,
          pagePath,
          locale,
          website: honeypot,
          ...(effectiveToken ? { turnstileToken: effectiveToken } : {}),
        }),
      });

      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
      } | null;

      if (res.ok && data?.ok) {
        setStatus("submitted");
        trackRadarEvent("feedback_submit", {
          locale,
          type,
          has_contact: Boolean(contact.trim()),
          result: "submitted",
        });
      } else if (res.status === 429 || data?.code === "RATE_LIMITED") {
        resetConsumedTurnstile();
        setStatus("rate_limited");
        trackRadarEvent("feedback_submit", {
          locale,
          type,
          result: "rate_limited",
        });
      } else if (data?.code === "DB_NOT_CONFIGURED") {
        resetConsumedTurnstile();
        setStatus("local_demo");
      } else if (data?.code === "INVALID_MESSAGE") {
        resetConsumedTurnstile();
        setStatus("too_short");
      } else {
        if (turnstileStatusRef.current !== "interactive") {
          setTurnstileToken("");
          turnstileStatusRef.current = "verifying";
          setTurnstileResetNonce((n) => n + 1);
        }
        setStatus("error");
        trackRadarEvent("feedback_submit", {
          locale,
          type,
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
      trackRadarEvent("feedback_submit", {
        locale,
        type,
        result: "error",
      });
    }
  };

  const handleFormSubmit = (e: TargetedSubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    void submitFeedback();
  };

  const handleTextareaKeyDown = (
    e: TargetedKeyboardEvent<HTMLTextAreaElement>
  ) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void submitFeedback();
    }
  };

  const modalNode = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          handleClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-lg rounded-2xl border border-slate-200/95 bg-white p-5 shadow-2xl shadow-slate-950/20 sm:p-6 dark:border-slate-800 dark:bg-[#111827] dark:shadow-black/50"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id={titleId}
              className="flex items-center gap-2 text-base font-bold tracking-tight text-slate-900 dark:text-white"
            >
              <UiIcon name="message-square-plus" class="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
              <span>{copy.modalTitle}</span>
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              {copy.modalSubtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={status === "submitting"}
            aria-label={copy.closeCta}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 cursor-pointer dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <UiIcon name="close" class="h-4 w-4" />
          </button>
        </div>

        {status === "submitted" ? (
          <div className="mt-5 rounded-xl border border-emerald-200/90 bg-emerald-50/75 p-5 text-center dark:border-emerald-500/30 dark:bg-emerald-950/25">
            <UiIcon name="check-circle" class="mx-auto h-8 w-8 text-emerald-600 dark:text-emerald-400" />
            <p className="mt-2.5 text-sm font-bold text-slate-900 dark:text-white">
              {copy.successTitle}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {copy.successDesc}
            </p>
            <div className="mt-4 flex items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={resetFormForAnother}
                className="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {copy.sendAnotherCta}
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="inline-flex h-8 items-center rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-slate-800 cursor-pointer dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                {copy.closeCta}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleFormSubmit} className="mt-4 space-y-3.5">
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

            <div>
              <span className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {copy.typeLabel}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {FEEDBACK_TYPES.map((itemType) => {
                  const active = type === itemType;
                  return (
                    <button
                      key={itemType}
                      type="button"
                      disabled={status === "submitting"}
                      onClick={() => setType(itemType)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                        active
                          ? "border-slate-900 bg-slate-900 text-white dark:border-blue-500 dark:bg-blue-600 dark:text-white"
                          : "border-slate-200 bg-slate-50/80 text-slate-700 hover:border-slate-300 hover:bg-slate-100/80 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300 dark:hover:border-slate-600"
                      )}
                    >
                      {TYPE_ICONS[itemType]}
                      <span>{copy.types[itemType]}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <label
                  htmlFor={messageId}
                  className="font-semibold text-slate-700 dark:text-slate-300"
                >
                  {copy.messageLabel}
                </label>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  {message.length}/{FEEDBACK_MAX_LENGTH}
                </span>
              </div>
              <textarea
                id={messageId}
                ref={textareaRef}
                rows={4}
                required
                maxLength={FEEDBACK_MAX_LENGTH}
                disabled={status === "submitting"}
                value={message}
                onKeyDown={handleTextareaKeyDown}
                onInput={(e) => {
                  setMessage(e.currentTarget.value);
                  if (status !== "idle") {
                    setStatus("idle");
                  }
                }}
                placeholder={copy.messagePlaceholders[type]}
                className="w-full resize-y rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900/80 dark:text-slate-100 dark:focus:border-blue-500 dark:focus:bg-slate-900"
              />
            </div>

            <div>
              <label
                htmlFor={contactId}
                className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                {copy.contactLabel}
              </label>
              <input
                id={contactId}
                type="text"
                maxLength={FEEDBACK_MAX_CONTACT_LENGTH}
                disabled={status === "submitting"}
                value={contact}
                onInput={(e) => setContact(e.currentTarget.value)}
                placeholder={copy.contactPlaceholder}
                className="h-8.5 w-full rounded-lg border border-slate-200 bg-slate-50/70 px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900/80 dark:text-slate-100 dark:focus:border-blue-500 dark:focus:bg-slate-900"
              />
            </div>

            <TurnstileField
              siteKey={turnstileSiteKey}
              action="feedback_submit"
              appearance="always"
              resetNonce={turnstileResetNonce}
              onTokenChange={handleTurnstileTokenChange}
              onStatusChange={handleTurnstileStatusChange}
              onLoadError={handleTurnstileLoadError}
            />

            {status === "too_short" && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                {copy.tooShortError}
              </p>
            )}
            {status === "rate_limited" && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                {copy.rateLimitedError}
              </p>
            )}
            {status === "local_demo" && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                {copy.localDemoError}
              </p>
            )}
            {status === "error" && (
              <p className="text-xs text-rose-600 dark:text-rose-400">
                {copy.submitError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="hidden text-[11px] text-slate-400 sm:inline dark:text-slate-500">
                {copy.shortcutHint}
              </span>
              <div className="ml-auto flex items-center gap-2">
                <button
                  type="button"
                  disabled={status === "submitting"}
                  onClick={handleClose}
                  className="inline-flex h-8.5 items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-60 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                >
                  {copy.cancelCta}
                </button>
                <button
                  type="submit"
                  disabled={status === "submitting"}
                  className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-60 cursor-pointer dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  {status === "submitting" && (
                    <UiIcon name="loader" class="h-3.5 w-3.5 animate-spin" />
                  )}
                  <span>
                    {status === "submitting"
                      ? copy.submittingCta
                      : copy.submitCta}
                  </span>
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );

  if (typeof document !== "undefined" && document.body) {
    return createPortal(modalNode, document.body);
  }
  return modalNode;
}
