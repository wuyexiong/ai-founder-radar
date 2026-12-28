import type { Hono } from "hono";
import { hasD1Configured, resolveD1Executor } from "@/db/d1";
import {
  DEFAULT_LOCALE,
  isValidLocale,
  type Locale,
} from "@/i18n/config";
import { normalizeAndValidateEmail } from "@/lib/newsletter";
import { sendOpsAlert } from "@/lib/ops-alert";
import {
  checkSubmissionMemoryRateLimit,
  MAX_SUBMISSIONS_PER_WINDOW,
  sanitizeSubmissionBadgeUrl,
  sanitizeSubmissionMetricsProof,
  sanitizeSubmissionName,
  sanitizeSubmissionTagline,
  sanitizeSubmissionUrl,
  SUBMISSION_RATE_WINDOW_MS,
} from "@/lib/submissions";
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

export function registerSubmissionsRoutes(app: Hono<HonoAppEnv>): void {
  // 5b. Founder Product Submission API (Free Community Queue + Optional Ops Alert)
  app.post("/api/submissions", async (c) => {
    const { ip, ipHash, rateLimitKey } = await resolveClientIpIdentity(
      c.req.raw.headers,
      c.env
    );

    if (!checkSubmissionMemoryRateLimit(rateLimitKey)) {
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

    // Honeypot anti-bot trap: silently accept without D1 write or webhook alert
    if (isHoneypotTriggered(payload)) {
      return c.json({ ok: true, status: "submitted" }, 200, NO_STORE_HEADERS);
    }

    const productName = sanitizeSubmissionName(payload.productName);
    if (!productName) {
      return c.json(
        { ok: false, code: "INVALID_PRODUCT_NAME" },
        400,
        NO_STORE_HEADERS
      );
    }

    const productUrl = sanitizeSubmissionUrl(payload.productUrl);
    if (!productUrl) {
      return c.json(
        { ok: false, code: "INVALID_PRODUCT_URL" },
        400,
        NO_STORE_HEADERS
      );
    }

    const tagline = sanitizeSubmissionTagline(payload.tagline);
    if (!tagline) {
      return c.json(
        { ok: false, code: "INVALID_TAGLINE" },
        400,
        NO_STORE_HEADERS
      );
    }

    const metricsProofRes = sanitizeSubmissionMetricsProof(
      payload.metricsProof
    );
    if (!metricsProofRes.ok) {
      return c.json(
        { ok: false, code: "INVALID_METRICS_PROOF" },
        400,
        NO_STORE_HEADERS
      );
    }

    const badgeUrlRes = sanitizeSubmissionBadgeUrl(payload.badgeUrl);
    if (!badgeUrlRes.ok) {
      return c.json(
        { ok: false, code: "INVALID_BADGE_URL" },
        400,
        NO_STORE_HEADERS
      );
    }

    const contactEmail = normalizeAndValidateEmail(payload.contactEmail);
    if (!contactEmail) {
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
          now.getTime() - SUBMISSION_RATE_WINDOW_MS
        ).toISOString();
        const recentFromIp = await d1.query<Record<string, unknown>>(
          `SELECT 1 FROM product_submissions
           WHERE submitter_ip_hash = ?1 AND created_at >= ?2
           LIMIT ?3`,
          [ipHash, windowStartIso, MAX_SUBMISSIONS_PER_WINDOW]
        );
        if (recentFromIp.results.length >= MAX_SUBMISSIONS_PER_WINDOW) {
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
        expectedAction: "product_submit",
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

      const id = `subp_${crypto.randomUUID()}`;
      const isBadgeFastTrack = badgeUrlRes.value.length > 0;
      try {
        await d1.run(
          `INSERT INTO product_submissions (
             id, product_name, product_url, tagline, metrics_proof,
             badge_url, contact_email, tier, locale, status, submitter_ip_hash, created_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'free', ?8, 'pending', ?9, ?10)`,
          [
            id,
            productName,
            productUrl,
            tagline,
            metricsProofRes.value,
            badgeUrlRes.value,
            contactEmail,
            locale,
            ipHash,
            nowIso,
          ]
        );
      } catch (insertErr) {
        const msg =
          insertErr instanceof Error ? insertErr.message : String(insertErr);
        if (!/no such column:\s*badge_url/i.test(msg)) {
          throw insertErr;
        }
        await d1.run(
          `INSERT INTO product_submissions (
             id, product_name, product_url, tagline, metrics_proof,
             contact_email, tier, locale, status, submitter_ip_hash, created_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'free', ?7, 'pending', ?8, ?9)`,
          [
            id,
            productName,
            productUrl,
            tagline,
            metricsProofRes.value,
            contactEmail,
            locale,
            ipHash,
            nowIso,
          ]
        );
      }

      // Optional non-blocking Ops webhook notification (silently degrades on failure)
      const alertPromise = sendOpsAlert(
        {
          severity: "warning",
          source: "product-submission",
          code: isBadgeFastTrack
            ? "NEW_BADGE_FAST_TRACK_SUBMISSION"
            : "NEW_PRODUCT_SUBMISSION",
          title: isBadgeFastTrack
            ? `[BADGE FAST-TRACK] New Submission: ${productName}`
            : `New Founder Submission: ${productName}`,
          summary: tagline,
          details: {
            id,
            locale,
            productUrl,
            badgeUrl: badgeUrlRes.value || "(none)",
            metricsProof: metricsProofRes.value || "(none)",
          },
          actionUrl: productUrl,
        },
        { env: c.env as unknown as Record<string, unknown> }
      ).catch(() => undefined);

      let scheduledWithCtx = false;
      try {
        if (c.executionCtx && typeof c.executionCtx.waitUntil === "function") {
          c.executionCtx.waitUntil(alertPromise);
          scheduledWithCtx = true;
        }
      } catch {
        scheduledWithCtx = false;
      }
      if (!scheduledWithCtx) {
        await alertPromise;
      }

      return c.json(
        { ok: true, status: "submitted", id, fastTrack: isBadgeFastTrack },
        200,
        NO_STORE_HEADERS
      );
    } catch (err) {
      console.error(
        "[Submissions] Submit error:",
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
