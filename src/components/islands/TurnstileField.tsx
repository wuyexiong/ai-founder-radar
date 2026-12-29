import { useEffect, useRef, useState } from "preact/hooks";

export type TurnstileAppearance = "always" | "execute" | "interaction-only";

export type TurnstileStatus =
  | "idle"
  | "verifying"
  | "interactive"
  | "verified"
  | "expired"
  | "timeout"
  | "error";

export type TurnstileSubmitDecision =
  | "submit_now"
  | "wait_for_token"
  | "prompt_interactive"
  | "reset_and_retry";

declare global {
  interface Window {
    turnstile?: {
      render(
        container: HTMLElement,
        options: {
          sitekey: string;
          action?: string;
          theme?: "light" | "dark" | "auto";
          size?: "normal" | "compact" | "flexible";
          appearance?: TurnstileAppearance;
          retry?: "auto" | "never";
          "refresh-expired"?: "auto" | "manual" | "never";
          "refresh-timeout"?: "auto" | "manual" | "never";
          callback?: (token: string) => void;
          "expired-callback"?: () => void;
          "timeout-callback"?: () => void;
          "before-interactive-callback"?: () => void;
          "after-interactive-callback"?: () => void;
          "error-callback"?: (errorCode?: string | number) => boolean | void;
        }
      ): string;
      reset(widgetId?: string): void;
      remove(widgetId?: string): void;
    };
  }
}

const TURNSTILE_SCRIPT_ID = "cf-turnstile-api-script";
const TURNSTILE_SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const SAFE_SITEKEY_RE = /^[A-Za-z0-9_-]{8,80}$/;

export function isLocalhostTurnstileRuntime(hostname?: string): boolean {
  const host = (
    hostname ??
    (typeof window !== "undefined" ? window.location.hostname : "")
  )
    .trim()
    .toLowerCase();
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]"
  );
}

/**
 * Pure submit pre-flight decision for forms protected by Cloudflare Turnstile.
 * Prevents 12-second silent hangs on interactive checkboxes and prevents sending
 * doomed token-less POST requests that trigger avoidable production 403 errors.
 */
export function resolveTurnstileSubmitDecision(params: {
  hasSiteKey: boolean;
  token: string;
  status: TurnstileStatus;
  allowLocalhostBypass?: boolean;
}): TurnstileSubmitDecision {
  if (!params.hasSiteKey) return "submit_now";
  if (params.token.trim().length > 0) return "submit_now";
  if (params.allowLocalhostBypass) return "submit_now";
  if (params.status === "interactive") return "prompt_interactive";
  if (params.status === "error" || params.status === "timeout") {
    return "reset_and_retry";
  }
  return "wait_for_token";
}

export function shouldAllowTokenlessFallbackPost(params: {
  hasSiteKey: boolean;
  allowLocalhostBypass?: boolean;
}): boolean {
  return !params.hasSiteKey || Boolean(params.allowLocalhostBypass);
}

function ensureTurnstileScript(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.turnstile) return Promise.resolve(true);

  const existing = document.getElementById(
    TURNSTILE_SCRIPT_ID
  ) as HTMLScriptElement | null;
  if (existing) {
    if (existing.dataset.turnstileState === "loaded") {
      return Promise.resolve(Boolean(window.turnstile));
    }
    if (existing.dataset.turnstileState === "error") {
      existing.remove();
    } else {
      return new Promise((resolve) => {
        existing.addEventListener(
          "load",
          () => resolve(Boolean(window.turnstile)),
          { once: true }
        );
        existing.addEventListener("error", () => resolve(false), {
          once: true,
        });
      });
    }
  }

  return new Promise((resolve) => {
    const s = document.createElement("script");
    s.id = TURNSTILE_SCRIPT_ID;
    s.src = TURNSTILE_SCRIPT_SRC;
    s.async = true;
    s.defer = true;
    s.dataset.turnstileState = "loading";
    s.onload = () => {
      s.dataset.turnstileState = "loaded";
      resolve(Boolean(window.turnstile));
    };
    s.onerror = () => {
      s.dataset.turnstileState = "error";
      s.remove();
      resolve(false);
    };
    document.head.appendChild(s);
  });
}

export function normalizeTurnstileSiteKey(
  raw: string | undefined | null
): string | undefined {
  const trimmed = raw?.trim();
  return trimmed && SAFE_SITEKEY_RE.test(trimmed) ? trimmed : undefined;
}

export function TurnstileField({
  siteKey: rawSiteKey,
  action,
  active = true,
  appearance = "interaction-only",
  resetNonce,
  onTokenChange,
  onStatusChange,
  onLoadError,
}: {
  siteKey?: string;
  action: string;
  active?: boolean;
  appearance?: TurnstileAppearance;
  resetNonce: number;
  onTokenChange: (token: string) => void;
  onStatusChange?: (status: TurnstileStatus) => void;
  onLoadError?: (errorCode?: string | number) => void;
}) {
  const siteKey = normalizeTurnstileSiteKey(rawSiteKey);
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const [remountNonce, setRemountNonce] = useState(0);
  const [status, setStatus] = useState<TurnstileStatus>(
    siteKey && active ? "verifying" : "idle"
  );

  const callbackRef = useRef(onTokenChange);
  callbackRef.current = onTokenChange;
  const statusCallbackRef = useRef(onStatusChange);
  statusCallbackRef.current = onStatusChange;
  const errorCallbackRef = useRef(onLoadError);
  errorCallbackRef.current = onLoadError;

  const updateStatus = (next: TurnstileStatus) => {
    setStatus(next);
    statusCallbackRef.current?.(next);
  };

  useEffect(() => {
    if (!siteKey || !active) {
      updateStatus("idle");
      return;
    }
    let cancelled = false;
    updateStatus("verifying");

    const resetMountedWidget = () => {
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.reset(widgetIdRef.current);
        } catch {
          // ignore reset error
        }
      }
    };

    void ensureTurnstileScript().then((loaded) => {
      if (cancelled) return;
      if (!loaded || !containerRef.current || !window.turnstile) {
        updateStatus("error");
        errorCallbackRef.current?.("script_load_failed");
        return;
      }
      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey: siteKey,
        action,
        theme: "auto",
        size: "flexible",
        appearance,
        retry: "auto",
        "refresh-expired": "manual",
        "refresh-timeout": "manual",
        callback: (tok) => {
          updateStatus("verified");
          callbackRef.current(tok);
        },
        "before-interactive-callback": () => {
          callbackRef.current("");
          updateStatus("interactive");
        },
        "after-interactive-callback": () => {
          updateStatus("verifying");
        },
        "expired-callback": () => {
          callbackRef.current("");
          updateStatus("expired");
          resetMountedWidget();
        },
        "timeout-callback": () => {
          callbackRef.current("");
          updateStatus("timeout");
        },
        "error-callback": (errorCode?: string | number) => {
          callbackRef.current("");
          updateStatus("error");
          errorCallbackRef.current?.(errorCode);
          // Return false so Turnstile keeps its built-in auto-retry active for transient challenge errors
          return false;
        },
      });
    });

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore cleanup error
        }
        widgetIdRef.current = null;
      }
    };
  }, [siteKey, action, active, appearance, remountNonce]);

  useEffect(() => {
    if (!siteKey || !active || resetNonce === 0) return;
    if (widgetIdRef.current && window.turnstile) {
      updateStatus("verifying");
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {
        setRemountNonce((n) => n + 1);
      }
    } else {
      // Recover if initial api.js load failed before widgetIdRef was created
      setRemountNonce((n) => n + 1);
    }
  }, [siteKey, active, resetNonce]);

  if (!siteKey || !active) return null;

  // Never apply `display: none` (`empty:hidden`) to the mount container before `turnstile.render()`
  // runs, as Cloudflare warns `size: "flexible"` fails layout measurement inside hidden elements.
  return (
    <div
      ref={containerRef}
      data-turnstile-status={status}
      data-turnstile-appearance={appearance}
      className={
        appearance === "always" ? "mt-1.5 min-h-[65px] w-full" : "mt-1.5 w-full"
      }
    />
  );
}
