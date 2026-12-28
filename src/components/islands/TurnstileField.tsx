import { useEffect, useRef } from "preact/hooks";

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
          appearance?: "always" | "execute" | "interaction-only";
          callback?: (token: string) => void;
          "expired-callback"?: () => void;
          "error-callback"?: () => void;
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
  resetNonce,
  onTokenChange,
  onLoadError,
}: {
  siteKey?: string;
  action: string;
  active?: boolean;
  resetNonce: number;
  onTokenChange: (token: string) => void;
  onLoadError?: () => void;
}) {
  const siteKey = normalizeTurnstileSiteKey(rawSiteKey);
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const callbackRef = useRef(onTokenChange);
  callbackRef.current = onTokenChange;
  const errorCallbackRef = useRef(onLoadError);
  errorCallbackRef.current = onLoadError;

  useEffect(() => {
    if (!siteKey || !active) return;
    let cancelled = false;

    void ensureTurnstileScript().then((loaded) => {
      if (cancelled) return;
      if (!loaded || !containerRef.current || !window.turnstile) {
        errorCallbackRef.current?.();
        return;
      }
      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey: siteKey,
        action,
        theme: "auto",
        size: "flexible",
        appearance: "interaction-only",
        callback: (tok) => callbackRef.current(tok),
        "expired-callback": () => {
          callbackRef.current("");
          if (widgetIdRef.current && window.turnstile) {
            try {
              window.turnstile.reset(widgetIdRef.current);
            } catch {
              // ignore reset error
            }
          }
        },
        "error-callback": () => {
          callbackRef.current("");
          errorCallbackRef.current?.();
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
  }, [siteKey, action, active]);

  useEffect(() => {
    if (!siteKey || !active || resetNonce === 0) return;
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {
        // ignore reset error
      }
    }
  }, [siteKey, active, resetNonce]);

  if (!siteKey || !active) return null;

  return <div ref={containerRef} className="mt-1.5 empty:hidden" />;
}
