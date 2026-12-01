import { getNativeFetch } from "@/db";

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

export function hasTurnstileConfigured(): boolean {
  return Boolean(process.env.TURNSTILE_SECRET_KEY?.trim());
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

/**
 * 可选的 Cloudflare Turnstile 服务端校验（防刷保护）：
 * - 未配置 `TURNSTILE_SECRET_KEY` 时自动放行（`{ ok: true, skipped: true }`），平滑兼容无感部署与离线单测；
 * - 配置 `TURNSTILE_SECRET_KEY` 后强制走官方 Siteverify 接口（带 8s 超时与 Fail-Closed 保护），防止恶意脚本刷爆 Resend 每日 100 封免费发信额度或污染数据库。
 */
export async function verifyOptionalTurnstileToken(params: {
  payload: Record<string, unknown>;
  headers: Headers;
  clientIp?: string | null;
  expectedAction?: string;
}): Promise<TurnstileVerifyResult> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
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
    const nativeFetch = getNativeFetch();
    const res = await nativeFetch(TURNSTILE_SITEVERIFY_URL, {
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
    // 网络故障或非 JSON 响应一律 Fail-Closed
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

  const expectedHostnamesRaw = process.env.TURNSTILE_EXPECTED_HOSTNAMES?.trim();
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
