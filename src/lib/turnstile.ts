import { isWorkersRuntime, resolveEnvString } from "@/db/d1";

const TURNSTILE_SITEVERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const MAX_TURNSTILE_TOKEN_LENGTH = 2048;
const DEV_ALLOWED_TURNSTILE_HOSTNAMES = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
  "example.com",
]);

export type TurnstileVerifyResult =
  | { ok: true; skipped: boolean }
  | {
      ok: false;
      code: "TURNSTILE_REQUIRED" | "TURNSTILE_FAILED";
      status: 403;
    };

export function hasTurnstileConfigured(
  env?: Record<string, unknown> | null
): boolean {
  return Boolean(resolveEnvString(env, "TURNSTILE_SECRET_KEY"));
}

function isLocalhostRequestUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl) return false;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "[::1]"
    );
  } catch {
    return false;
  }
}

function isDevTurnstileBypassActive(params: {
  isDev?: boolean;
  requestUrl?: string;
  env?: Record<string, unknown> | null;
}): boolean {
  // In production builds (`astro build`), Vite statically folds `import.meta.env.DEV` to `false`,
  // eliminating this local-only branch completely from the deployed Worker bundle.
  const runtimeDev =
    params.isDev ??
    Boolean(
      (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV
    );
  if (!runtimeDev) return false;
  if (resolveEnvString(params.env, "TURNSTILE_ENFORCE_IN_DEV") === "true") {
    return false;
  }
  return !params.requestUrl || isLocalhostRequestUrl(params.requestUrl);
}

function extractCandidateToken(
  payload: Record<string, unknown>,
  headers: Headers
): string | null {
  const raw =
    payload.turnstileToken ??
    payload["cf-turnstile-response"] ??
    headers.get("cf-turnstile-response");
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_TURNSTILE_TOKEN_LENGTH) return null;
  return trimmed;
}

export async function verifyOptionalTurnstileToken(params: {
  payload: Record<string, unknown>;
  headers: Headers;
  clientIp?: string | null;
  expectedAction?: string;
  env?: Record<string, unknown> | null;
  requestUrl?: string;
  isDev?: boolean;
  fetchImpl?: typeof globalThis.fetch;
}): Promise<TurnstileVerifyResult> {
  const localDevBypass = isDevTurnstileBypassActive({
    isDev: params.isDev,
    requestUrl: params.requestUrl,
    env: params.env,
  });

  const secret = resolveEnvString(params.env, "TURNSTILE_SECRET_KEY");
  if (!secret) {
    const hasPublicSiteKey = Boolean(
      resolveEnvString(params.env, "NEXT_PUBLIC_TURNSTILE_SITE_KEY")
    );
    const allowUnconfigured =
      resolveEnvString(params.env, "TURNSTILE_ALLOW_UNCONFIGURED") === "true";
    if (
      isWorkersRuntime() &&
      !localDevBypass &&
      !isLocalhostRequestUrl(params.requestUrl) &&
      hasPublicSiteKey &&
      !allowUnconfigured
    ) {
      console.error(
        "[Turnstile] TURNSTILE_SECRET_KEY missing in production Workers runtime while NEXT_PUBLIC_TURNSTILE_SITE_KEY is configured; failing closed."
      );
      return { ok: false, code: "TURNSTILE_FAILED", status: 403 };
    }
    return { ok: true, skipped: true };
  }

  const token = extractCandidateToken(params.payload, params.headers);
  if (!token) {
    // Strictly in local `astro dev` on localhost, avoid blocking form testing when the
    // production Turnstile widget (locked to radar.aibuildon.com) cannot issue a localhost token.
    if (localDevBypass) {
      return { ok: true, skipped: true };
    }
    return { ok: false, code: "TURNSTILE_REQUIRED", status: 403 };
  }

  const form = new URLSearchParams({
    secret,
    response: token,
  });
  if (params.clientIp && params.clientIp !== "unknown") {
    form.set("remoteip", params.clientIp);
  }

  let data: {
    success?: boolean;
    action?: string;
    hostname?: string;
  } | null = null;

  try {
    const fetchFn = params.fetchImpl ?? globalThis.fetch;
    const res = await fetchFn(TURNSTILE_SITEVERIFY_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form,
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return { ok: false, code: "TURNSTILE_FAILED", status: 403 };
    }
    data = (await res.json()) as {
      success?: boolean;
      action?: string;
      hostname?: string;
    };
  } catch {
    return { ok: false, code: "TURNSTILE_FAILED", status: 403 };
  }

  if (!data || data.success !== true) {
    return { ok: false, code: "TURNSTILE_FAILED", status: 403 };
  }

  if (params.expectedAction && data.action !== params.expectedAction) {
    return { ok: false, code: "TURNSTILE_FAILED", status: 403 };
  }

  const expectedHostnamesRaw = resolveEnvString(
    params.env,
    "TURNSTILE_EXPECTED_HOSTNAMES"
  );
  if (expectedHostnamesRaw) {
    const allowlist = new Set(
      expectedHostnamesRaw
        .split(",")
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean)
    );
    const verifiedHost = data.hostname?.toLowerCase() ?? "";
    const allowedInDev =
      localDevBypass && DEV_ALLOWED_TURNSTILE_HOSTNAMES.has(verifiedHost);
    if (
      allowlist.size > 0 &&
      !allowedInDev &&
      (!verifiedHost || !allowlist.has(verifiedHost))
    ) {
      return { ok: false, code: "TURNSTILE_FAILED", status: 403 };
    }
  }

  return { ok: true, skipped: false };
}
