import type { Hono } from "hono";
import { hasD1Configured, resolveD1Executor } from "@/db/d1";
import {
  DEFAULT_LOCALE,
  isValidLocale,
  type Locale,
} from "@/i18n/config";
import {
  checkFeedbackMemoryRateLimit,
  FEEDBACK_RATE_WINDOW_MS,
  type FeedbackType,
  isValidFeedbackType,
  MAX_FEEDBACK_PER_WINDOW,
  sanitizeFeedbackContact,
  sanitizeFeedbackMessage,
  sanitizeFeedbackPagePath,
} from "@/lib/feedback";
import { verifyOptionalTurnstileToken } from "@/lib/turnstile";
import type { HonoAppEnv } from "@/worker/types";
import {
  isHoneypotTriggered,
  jsonBodyErrorResponse,
  NO_STORE_HEADERS,
  readBoundedJsonBody,
  resolveClientIpIdentity,
  toRecordPayload,
} from "./shared";

export function registerFeedbackRoutes(app: Hono<HonoAppEnv>): void {
  // 5. User Feedback Submission API
  app.post("/api/feedback", async (c) => {
    const { ip, ipHash, rateLimitKey } = await resolveClientIpIdentity(
      c.req.raw.headers,
      c.env
    );

    if (!checkFeedbackMemoryRateLimit(rateLimitKey)) {
      return c.json(
        { ok: false, code: "RATE_LIMITED" },
        429,
        NO_STORE_HEADERS
      );
    }

    const parsedBody = await readBoundedJsonBody(c.req.raw, 16_384);
    if (!parsedBody.ok) {
      return jsonBodyErrorResponse(c, parsedBody.reason);
    }

    const payload = toRecordPayload(parsedBody.data);

    if (isHoneypotTriggered(payload)) {
      return c.json({ ok: true, status: "submitted" }, 200, NO_STORE_HEADERS);
    }

    let feedbackType: FeedbackType = "suggestion";
    if (payload.type !== undefined) {
      if (!isValidFeedbackType(payload.type)) {
        return c.json(
          { ok: false, code: "INVALID_TYPE" },
          400,
          NO_STORE_HEADERS
        );
      }
      feedbackType = payload.type;
    }

    const message = sanitizeFeedbackMessage(payload.message);
    if (!message) {
      return c.json(
        { ok: false, code: "INVALID_MESSAGE" },
        400,
        NO_STORE_HEADERS
      );
    }

    const contactResult = sanitizeFeedbackContact(payload.contact);
    if (!contactResult.ok) {
      return c.json(
        { ok: false, code: "INVALID_CONTACT" },
        400,
        NO_STORE_HEADERS
      );
    }

    const locale: Locale =
      typeof payload.locale === "string" && isValidLocale(payload.locale)
        ? payload.locale
        : DEFAULT_LOCALE;
    const pagePath = sanitizeFeedbackPagePath(payload.pagePath);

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
      if (ipHash) {
        const windowStartIso = new Date(
          now.getTime() - FEEDBACK_RATE_WINDOW_MS
        ).toISOString();
        const recentFromIp = await d1.query<Record<string, unknown>>(
          `SELECT 1 FROM user_feedback
           WHERE submitter_ip_hash = ?1 AND created_at >= ?2
           LIMIT ?3`,
          [ipHash, windowStartIso, MAX_FEEDBACK_PER_WINDOW]
        );
        if (recentFromIp.results.length >= MAX_FEEDBACK_PER_WINDOW) {
          return c.json(
            { ok: false, code: "RATE_LIMITED" },
            429,
            NO_STORE_HEADERS
          );
        }
      }

      const turnstileCheck = await verifyOptionalTurnstileToken({
        payload,
        headers: c.req.raw.headers,
        clientIp: ip,
        expectedAction: "feedback_submit",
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

      const id = `fb_${crypto.randomUUID()}`;
      await d1.run(
        `INSERT INTO user_feedback (
           id, type, message, contact, page_path, locale, status, submitter_ip_hash, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'open', ?7, ?8)`,
        [
          id,
          feedbackType,
          message,
          contactResult.value,
          pagePath,
          locale,
          ipHash,
          nowIso,
        ]
      );

      return c.json(
        { ok: true, status: "submitted", id },
        200,
        NO_STORE_HEADERS
      );
    } catch (err) {
      console.error(
        "[Feedback] Submit error:",
        err instanceof Error ? err.message : "D1 error"
      );
      return c.json(
        { ok: false, code: "SERVER_ERROR" },
        500,
        NO_STORE_HEADERS
      );
    }
  });
}
