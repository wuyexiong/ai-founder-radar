import type { Hono } from "hono";
import {
  type D1StatementSpec,
  hasD1Configured,
  resolveD1Executor,
} from "@/db/d1";
import {
  DEFAULT_LOCALE,
  isValidLocale,
  type Locale,
} from "@/i18n/config";
import {
  checkMemoryIpRateLimit,
  hasResendConfigured,
  MAX_DAILY_CONFIRM_EMAILS,
  normalizeAndValidateEmail,
  normalizeNewsletterCadence,
  normalizeNewsletterInterestQuery,
  SUBSCRIBE_MAX_ATTEMPTS_PER_WINDOW,
  SUBSCRIBE_RATE_WINDOW_MS,
} from "@/lib/newsletter";
import { verifyOptionalTurnstileToken } from "@/lib/turnstile";
import type { HonoAppEnv } from "@/worker/types";
import {
  renderConfirmOutcomeResponse,
  renderUnsubPromptHtml,
  renderUnsubResultHtml,
} from "./newsletter-html";
import {
  type D1SubscriberRow,
  inspectUnsubscribeTarget,
  processConfirmation,
  processUnsubscribe,
  subscribeExistingRecord,
  subscribeNewRecord,
} from "./newsletter-store";
import {
  htmlNoStoreResponse,
  isHoneypotTriggered,
  jsonBodyErrorResponse,
  NO_STORE_HEADERS,
  readBoundedJsonBody,
  readBoundedTextPrefix,
  resolveClientIpIdentity,
  resolvePreferredRequestLocale,
  toRecordPayload,
} from "./shared";

export function registerNewsletterRoutes(app: Hono<HonoAppEnv>): void {
  // 2. Newsletter Double Opt-In Subscribe API
  app.post("/api/newsletter/subscribe", async (c) => {
    const { ip, ipHash, rateLimitKey } = await resolveClientIpIdentity(
      c.req.raw.headers,
      c.env
    );

    if (!checkMemoryIpRateLimit(rateLimitKey)) {
      return c.json(
        { ok: false, code: "RATE_LIMITED" },
        429,
        NO_STORE_HEADERS
      );
    }

    const parsedBody = await readBoundedJsonBody(c.req.raw, 8_192);
    if (!parsedBody.ok) {
      return jsonBodyErrorResponse(c, parsedBody.reason);
    }

    const payload = toRecordPayload(parsedBody.data);

    // Honeypot anti-bot trap
    if (isHoneypotTriggered(payload)) {
      return c.json(
        { ok: true, status: "confirmation_required" },
        200,
        NO_STORE_HEADERS
      );
    }

    const email = normalizeAndValidateEmail(payload.email);
    if (!email) {
      return c.json(
        { ok: false, code: "INVALID_EMAIL" },
        400,
        NO_STORE_HEADERS
      );
    }

    const locale: Locale =
      typeof payload.locale === "string" && isValidLocale(payload.locale)
        ? payload.locale
        : DEFAULT_LOCALE;
    const cadence = normalizeNewsletterCadence(payload.cadence, "daily");
    const interestQuery = normalizeNewsletterInterestQuery(
      payload.interestQuery
    );

    const d1 = resolveD1Executor(c.env);
    if (!d1 || !hasD1Configured(c.env)) {
      return c.json(
        { ok: false, code: "DB_NOT_CONFIGURED" },
        503,
        NO_STORE_HEADERS
      );
    }

    const now = new Date();
    const nowIso = now.toISOString();

    try {
      const resendReady = hasResendConfigured(c.env);
      const readStmts: D1StatementSpec[] = [
        {
          sql: `SELECT * FROM newsletter_subscribers WHERE email = ?1 LIMIT 1`,
          params: [email],
        },
      ];

      // Check D1 sliding-window IP rate limit BEFORE Turnstile Siteverify so abusive bursts
      // cannot burn Worker subrequests and rate-limited users do not waste single-use tokens.
      let ipLimitStmtIdx = -1;
      if (ipHash) {
        const windowStartIso = new Date(
          now.getTime() - SUBSCRIBE_RATE_WINDOW_MS
        ).toISOString();
        ipLimitStmtIdx = readStmts.length;
        readStmts.push({
          sql: `SELECT 1 FROM newsletter_subscribers
                WHERE signup_ip_hash = ?1 AND updated_at >= ?2
                LIMIT ?3`,
          params: [ipHash, windowStartIso, SUBSCRIBE_MAX_ATTEMPTS_PER_WINDOW],
        });
      }

      let quotaStmtIdx = -1;
      if (resendReady) {
        const todayUtcStartIso = new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
        ).toISOString();
        quotaStmtIdx = readStmts.length;
        readStmts.push({
          sql: `SELECT 1 FROM newsletter_subscribers
                WHERE confirm_sent_at IS NOT NULL AND confirm_sent_at >= ?1
                LIMIT ?2`,
          params: [todayUtcStartIso, MAX_DAILY_CONFIRM_EMAILS],
        });
      }

      const readResults = await d1.batch<Record<string, unknown>>(readStmts);
      if (
        ipLimitStmtIdx >= 0 &&
        (readResults[ipLimitStmtIdx]?.results.length ?? 0) >=
          SUBSCRIBE_MAX_ATTEMPTS_PER_WINDOW
      ) {
        return c.json(
          { ok: false, code: "RATE_LIMITED" },
          429,
          NO_STORE_HEADERS
        );
      }

      const turnstileCheck = await verifyOptionalTurnstileToken({
        payload,
        headers: c.req.raw.headers,
        clientIp: ip,
        expectedAction: "newsletter_subscribe",
        env: c.env,
        requestUrl: c.req.url,
      });
      if (!turnstileCheck.ok) {
        return c.json(
          { ok: false, code: turnstileCheck.code },
          turnstileCheck.status as 400 | 403 | 502,
          NO_STORE_HEADERS
        );
      }

      const existing = (readResults[0]?.results[0] ??
        null) as unknown as D1SubscriberRow | null;
      const canSendConfirmNow =
        resendReady &&
        quotaStmtIdx >= 0 &&
        (readResults[quotaStmtIdx]?.results.length ?? 0) <
          MAX_DAILY_CONFIRM_EMAILS;

      const outcome = existing
        ? await subscribeExistingRecord({
            d1,
            existing,
            email,
            locale,
            cadence,
            interestQuery,
            ipHash,
            now,
            nowIso,
            resendReady,
            canSendConfirmNow,
            env: c.env,
          })
        : await subscribeNewRecord({
            d1,
            email,
            locale,
            cadence,
            interestQuery,
            ipHash,
            nowIso,
            canSendConfirmNow,
            env: c.env,
          });

      return c.json(outcome.body, outcome.status, NO_STORE_HEADERS);
    } catch (err) {
      console.error(
        "[Newsletter] Subscribe error:",
        err instanceof Error ? err.message : "D1 error"
      );
      return c.json(
        { ok: false, code: "SERVER_ERROR" },
        500,
        NO_STORE_HEADERS
      );
    }
  });

  // 3. Newsletter Confirmation GET (48h TTL + mail-scanner HEAD-safe & idempotent)
  app.get("/api/newsletter/confirm", async (c) => {
    if (c.req.method === "HEAD") {
      return htmlNoStoreResponse(null, 200);
    }
    const fallbackLocale = resolvePreferredRequestLocale(
      c.req.header("accept-language"),
      c.req.header("cookie")
    );
    const token = new URL(c.req.url).searchParams.get("token");
    const { locale, outcome } = await processConfirmation(
      token,
      fallbackLocale,
      c.env
    );
    return renderConfirmOutcomeResponse(locale, outcome, c.env);
  });

  // 4. Newsletter Unsubscribe (Side-Effect-Free GET Confirmation Card + Mutating POST HTML/RFC-8058 JSON)
  app.get("/api/newsletter/unsubscribe", async (c) => {
    const fallbackLocale = resolvePreferredRequestLocale(
      c.req.header("accept-language"),
      c.req.header("cookie")
    );
    const token = new URL(c.req.url).searchParams.get("token");
    const { locale, ok, validToken } = await inspectUnsubscribeTarget(
      token,
      fallbackLocale,
      c.env
    );

    if (c.req.method === "HEAD") {
      return htmlNoStoreResponse(null, ok ? 200 : 503);
    }

    if (!ok || !validToken || !token) {
      return htmlNoStoreResponse(
        renderUnsubResultHtml(locale, ok, c.env),
        ok ? 200 : 503
      );
    }

    return htmlNoStoreResponse(renderUnsubPromptHtml(locale, token, c.env), 200);
  });

  app.post("/api/newsletter/unsubscribe", async (c) => {
    const url = new URL(c.req.url);
    const token = url.searchParams.get("token");
    const accept = (c.req.header("accept") ?? "").toLowerCase();
    const contentType = (c.req.header("content-type") ?? "").toLowerCase();
    let wantsHtml = accept.includes("text/html");
    if (contentType.includes("application/x-www-form-urlencoded")) {
      const prefixRes = await readBoundedTextPrefix(c.req.raw, 256, 4_096);
      if (!prefixRes.ok) {
        return c.json(
          { ok: false, code: "PAYLOAD_TOO_LARGE" },
          413,
          NO_STORE_HEADERS
        );
      }
      const formText = prefixRes.text;
      if (/List-Unsubscribe=One-Click/i.test(formText)) {
        wantsHtml = false;
      } else if (/(?:^|&)ui=1(?:&|$)/.test(formText)) {
        wantsHtml = true;
      }
    }

    const { locale, ok } = await processUnsubscribe(token, c.env);
    if (wantsHtml) {
      return htmlNoStoreResponse(
        renderUnsubResultHtml(locale, ok, c.env),
        ok ? 200 : 503
      );
    }
    return c.json({ ok }, ok ? 200 : 503, NO_STORE_HEADERS);
  });
}
