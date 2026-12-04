import { resolveEnvString } from "@/db/d1";

const TURNSTILE_SITEVERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const MAX_TURNSTILE_TOKEN_LENGTH = 2048;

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
  fetchImpl?: typeof globalThis.fetch;
}): Promise<TurnstileVerifyResult> {
  const secret = resolveEnvString(params.env, "TURNSTILE_SECRET_KEY");
  if (!secret) {
    return { ok: true, skipped: true };
  }

  const token = extractCandidateToken(params.payload, params.headers);
  if (!token) {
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

  if (
    params.expectedAction &&
    typeof data.action === "string" &&
    data.action.length > 0 &&
    data.action !== params.expectedAction
  ) {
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
    if (
      allowlist.size > 0 &&
      (!data.hostname || !allowlist.has(data.hostname.toLowerCase()))
    ) {
      return { ok: false, code: "TURNSTILE_FAILED", status: 403 };
    }
  }

  return { ok: true, skipped: false };
}
