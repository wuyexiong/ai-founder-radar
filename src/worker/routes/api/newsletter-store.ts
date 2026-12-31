import {
  type D1Executor,
  hasD1Configured,
  resolveD1Executor,
} from "@/db/d1";
import { isValidLocale, type Locale } from "@/i18n/config";
import {
  CONFIRM_RESEND_COOLDOWN_MS,
  CONFIRM_TOKEN_TTL_MS,
  generateRandomHexToken,
  type NewsletterCadence,
  sendConfirmationEmail,
} from "@/lib/newsletter";
import type { WorkerEnv } from "@/worker/types";
import type { ConfirmOutcome } from "./newsletter-html";
import { SAFE_TOKEN_RE } from "./shared";

export interface D1SubscriberRow {
  id: string;
  email: string;
  locale: string;
  cadence?: string | null;
  interest_query?: string | null;
  status: string;
  unsubscribe_token: string;
  confirm_token: string | null;
  confirm_sent_at: string | null;
  confirmed_at: string | null;
  signup_ip_hash: string | null;
  last_sent_date: string | null;
  created_at: string;
  updated_at: string;
}

export type SubscribeMutationResult =
  | {
      status: 200;
      body: { ok: true; status: "confirmation_required" | "pending_mailer" };
    }
  | { status: 502; body: { ok: false; code: "DELIVERY_FAILED" } };

const MISSING_INTEREST_QUERY_COL_RE =
  /(?:no such column:\s*|has no column named\s+)interest_query\b/i;
const MISSING_CADENCE_COL_RE =
  /(?:no such column:\s*|has no column named\s+)cadence\b/i;

async function runWithOptionalColsFallback<T>(
  withAll: () => Promise<T>,
  withCadenceOnly: () => Promise<T>,
  legacy: () => Promise<T>
): Promise<T> {
  try {
    return await withAll();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (MISSING_INTEREST_QUERY_COL_RE.test(msg)) {
      try {
        return await withCadenceOnly();
      } catch (err2) {
        const msg2 = err2 instanceof Error ? err2.message : String(err2);
        if (MISSING_CADENCE_COL_RE.test(msg2)) return legacy();
        throw err2;
      }
    }
    if (MISSING_CADENCE_COL_RE.test(msg)) {
      return legacy();
    }
    throw err;
  }
}

const UNSUBSCRIBED_RESUBSCRIBE_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export async function subscribeExistingRecord(params: {
  d1: D1Executor;
  existing: D1SubscriberRow;
  email: string;
  locale: Locale;
  cadence: NewsletterCadence;
  interestQuery?: string;
  ipHash: string | null;
  now: Date;
  nowIso: string;
  resendReady: boolean;
  canSendConfirmNow: boolean;
  env?: WorkerEnv;
}): Promise<SubscribeMutationResult> {
  const {
    d1,
    existing,
    email,
    locale,
    cadence,
    interestQuery = "",
    ipHash,
    now,
    nowIso,
    resendReady,
    canSendConfirmNow,
    env,
  } = params;

  if (existing.status === "active") {
    // Never allow unauthenticated POSTs to alter an active subscriber's digest locale,
    // and return uniform `confirmation_required` to prevent cross-PoP active email enumeration.
    return { status: 200, body: { ok: true, status: "confirmation_required" } };
  }

  if (
    existing.status === "unsubscribed" &&
    resendReady &&
    existing.confirm_sent_at
  ) {
    const lastConfirmOrUnsubMs = new Date(existing.confirm_sent_at).getTime();
    if (
      !Number.isNaN(lastConfirmOrUnsubMs) &&
      now.getTime() - lastConfirmOrUnsubMs < UNSUBSCRIBED_RESUBSCRIBE_COOLDOWN_MS
    ) {
      // Protect recently opted-out addresses from third-party re-subscription spam & token rotation
      return {
        status: 200,
        body: { ok: true, status: "confirmation_required" },
      };
    }
  }

  if (
    existing.status === "pending" &&
    resendReady &&
    existing.confirm_sent_at
  ) {
    const sentMs = new Date(existing.confirm_sent_at).getTime();
    if (
      !Number.isNaN(sentMs) &&
      now.getTime() - sentMs < CONFIRM_RESEND_COOLDOWN_MS
    ) {
      return {
        status: 200,
        body: { ok: true, status: "confirmation_required" },
      };
    }
  }

  const nextUnsubToken =
    existing.status === "unsubscribed"
      ? generateRandomHexToken(24)
      : existing.unsubscribe_token;
  const nextConfirmToken = generateRandomHexToken(24);
  const nextIpHash = ipHash ?? existing.signup_ip_hash;
  const nextInterestQuery = interestQuery || (existing.interest_query ?? "");

  if (!canSendConfirmNow) {
    await runWithOptionalColsFallback(
      () =>
        d1.run(
          `UPDATE newsletter_subscribers
           SET status = 'pending', locale = ?1, cadence = ?2, interest_query = ?3,
               unsubscribe_token = ?4, confirm_token = ?5, confirm_sent_at = NULL,
               confirmed_at = NULL, signup_ip_hash = ?6, updated_at = ?7
           WHERE id = ?8`,
          [locale, cadence, nextInterestQuery, nextUnsubToken, nextConfirmToken, nextIpHash, nowIso, existing.id]
        ),
      () =>
        d1.run(
          `UPDATE newsletter_subscribers
           SET status = 'pending', locale = ?1, cadence = ?2, unsubscribe_token = ?3,
               confirm_token = ?4, confirm_sent_at = NULL, confirmed_at = NULL,
               signup_ip_hash = ?5, updated_at = ?6
           WHERE id = ?7`,
          [locale, cadence, nextUnsubToken, nextConfirmToken, nextIpHash, nowIso, existing.id]
        ),
      () =>
        d1.run(
          `UPDATE newsletter_subscribers
           SET status = 'pending', locale = ?1, unsubscribe_token = ?2,
               confirm_token = ?3, confirm_sent_at = NULL, confirmed_at = NULL,
               signup_ip_hash = ?4, updated_at = ?5
           WHERE id = ?6`,
          [locale, nextUnsubToken, nextConfirmToken, nextIpHash, nowIso, existing.id]
        )
    );
    return { status: 200, body: { ok: true, status: "pending_mailer" } };
  }

  // Reserve cooldown slot in D1 BEFORE invoking Resend so concurrent double-submits
  // cannot burn duplicate confirmation emails against the 100/day free Resend cap.
  const cooldownCutoffIso = new Date(
    now.getTime() - CONFIRM_RESEND_COOLDOWN_MS
  ).toISOString();
  const reserveRes = await runWithOptionalColsFallback(
    () =>
      d1.run(
        `UPDATE newsletter_subscribers
         SET status = 'pending', locale = ?1, cadence = ?2, interest_query = ?3,
             unsubscribe_token = ?4, confirm_token = ?5, confirm_sent_at = ?6,
             confirmed_at = NULL, signup_ip_hash = ?7, updated_at = ?6
         WHERE id = ?8
           AND status != 'active'
           AND (confirm_sent_at IS NULL OR confirm_sent_at <= ?9)`,
        [locale, cadence, nextInterestQuery, nextUnsubToken, nextConfirmToken, nowIso, nextIpHash, existing.id, cooldownCutoffIso]
      ),
    () =>
      d1.run(
        `UPDATE newsletter_subscribers
         SET status = 'pending', locale = ?1, cadence = ?2, unsubscribe_token = ?3,
             confirm_token = ?4, confirm_sent_at = ?5, confirmed_at = NULL,
             signup_ip_hash = ?6, updated_at = ?5
         WHERE id = ?7
           AND status != 'active'
           AND (confirm_sent_at IS NULL OR confirm_sent_at <= ?8)`,
        [locale, cadence, nextUnsubToken, nextConfirmToken, nowIso, nextIpHash, existing.id, cooldownCutoffIso]
      ),
    () =>
      d1.run(
        `UPDATE newsletter_subscribers
         SET status = 'pending', locale = ?1, unsubscribe_token = ?2,
             confirm_token = ?3, confirm_sent_at = ?4, confirmed_at = NULL,
             signup_ip_hash = ?5, updated_at = ?4
         WHERE id = ?6
           AND status != 'active'
           AND (confirm_sent_at IS NULL OR confirm_sent_at <= ?7)`,
        [locale, nextUnsubToken, nextConfirmToken, nowIso, nextIpHash, existing.id, cooldownCutoffIso]
      )
  );
  if ((reserveRes.meta?.changes ?? 0) === 0) {
    return { status: 200, body: { ok: true, status: "confirmation_required" } };
  }

  const sent = await sendConfirmationEmail({
    email,
    locale,
    cadence,
    confirmToken: nextConfirmToken,
    unsubscribeToken: nextUnsubToken,
    env: env as unknown as Record<string, unknown>,
  });

  if (!sent) {
    // Revert confirmation state while retaining `signup_ip_hash` + `updated_at = nowIso`
    // so cross-PoP D1 IP rate limiting still accounts for failed mailer attempts.
    await d1
      .run(
        `UPDATE newsletter_subscribers
         SET status = ?1, locale = ?2, unsubscribe_token = ?3,
             confirm_token = ?4, confirm_sent_at = ?5,
             signup_ip_hash = ?6, updated_at = ?7
         WHERE id = ?8 AND confirm_token = ?9`,
        [
          existing.status,
          existing.locale,
          existing.unsubscribe_token,
          existing.confirm_token,
          existing.confirm_sent_at,
          nextIpHash,
          nowIso,
          existing.id,
          nextConfirmToken,
        ]
      )
      .catch(() => {});
    return { status: 502, body: { ok: false, code: "DELIVERY_FAILED" } };
  }

  return { status: 200, body: { ok: true, status: "confirmation_required" } };
}

export async function subscribeNewRecord(params: {
  d1: D1Executor;
  email: string;
  locale: Locale;
  cadence: NewsletterCadence;
  interestQuery?: string;
  ipHash: string | null;
  nowIso: string;
  canSendConfirmNow: boolean;
  env?: WorkerEnv;
}): Promise<SubscribeMutationResult> {
  const {
    d1,
    email,
    locale,
    cadence,
    interestQuery = "",
    ipHash,
    nowIso,
    canSendConfirmNow,
    env,
  } = params;

  const newSubId = `sub_${crypto.randomUUID()}`;
  const unsubscribeToken = generateRandomHexToken(24);
  const confirmToken = generateRandomHexToken(24);

  if (!canSendConfirmNow) {
    await runWithOptionalColsFallback(
      () =>
        d1.run(
          `INSERT OR IGNORE INTO newsletter_subscribers (
             id, email, locale, cadence, interest_query, status, unsubscribe_token,
             confirm_token, confirm_sent_at, confirmed_at, signup_ip_hash, created_at, updated_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, 'pending', ?6, ?7, NULL, NULL, ?8, ?9, ?9)`,
          [newSubId, email, locale, cadence, interestQuery, unsubscribeToken, confirmToken, ipHash, nowIso]
        ),
      () =>
        d1.run(
          `INSERT OR IGNORE INTO newsletter_subscribers (
             id, email, locale, cadence, status, unsubscribe_token, confirm_token,
             confirm_sent_at, confirmed_at, signup_ip_hash, created_at, updated_at
           ) VALUES (?1, ?2, ?3, ?4, 'pending', ?5, ?6, NULL, NULL, ?7, ?8, ?8)`,
          [newSubId, email, locale, cadence, unsubscribeToken, confirmToken, ipHash, nowIso]
        ),
      () =>
        d1.run(
          `INSERT OR IGNORE INTO newsletter_subscribers (
             id, email, locale, status, unsubscribe_token, confirm_token,
             confirm_sent_at, confirmed_at, signup_ip_hash, created_at, updated_at
           ) VALUES (?1, ?2, ?3, 'pending', ?4, ?5, NULL, NULL, ?6, ?7, ?7)`,
          [newSubId, email, locale, unsubscribeToken, confirmToken, ipHash, nowIso]
        )
    );
    return { status: 200, body: { ok: true, status: "pending_mailer" } };
  }

  // Atomically claim the unique email row BEFORE sending via Resend to prevent double-send races.
  const insertReserve = await runWithOptionalColsFallback(
    () =>
      d1.run(
        `INSERT OR IGNORE INTO newsletter_subscribers (
           id, email, locale, cadence, interest_query, status, unsubscribe_token,
           confirm_token, confirm_sent_at, confirmed_at, signup_ip_hash, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, 'pending', ?6, ?7, ?8, NULL, ?9, ?8, ?8)`,
        [newSubId, email, locale, cadence, interestQuery, unsubscribeToken, confirmToken, nowIso, ipHash]
      ),
    () =>
      d1.run(
        `INSERT OR IGNORE INTO newsletter_subscribers (
           id, email, locale, cadence, status, unsubscribe_token, confirm_token,
           confirm_sent_at, confirmed_at, signup_ip_hash, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, 'pending', ?5, ?6, ?7, NULL, ?8, ?7, ?7)`,
        [newSubId, email, locale, cadence, unsubscribeToken, confirmToken, nowIso, ipHash]
      ),
    () =>
      d1.run(
        `INSERT OR IGNORE INTO newsletter_subscribers (
           id, email, locale, status, unsubscribe_token, confirm_token,
           confirm_sent_at, confirmed_at, signup_ip_hash, created_at, updated_at
         ) VALUES (?1, ?2, ?3, 'pending', ?4, ?5, ?6, NULL, ?7, ?6, ?6)`,
        [newSubId, email, locale, unsubscribeToken, confirmToken, nowIso, ipHash]
      )
  );
  if ((insertReserve.meta?.changes ?? 0) === 0) {
    return { status: 200, body: { ok: true, status: "confirmation_required" } };
  }

  const sent = await sendConfirmationEmail({
    email,
    locale,
    cadence,
    confirmToken,
    unsubscribeToken,
    env: env as unknown as Record<string, unknown>,
  });

  if (!sent) {
    // Roll back the reserved row so legitimate users can retry immediately after transient Resend 5xx
    await d1
      .run(
        `DELETE FROM newsletter_subscribers
         WHERE id = ?1 AND status = 'pending' AND confirm_token = ?2`,
        [newSubId, confirmToken]
      )
      .catch(() => {});
    return { status: 502, body: { ok: false, code: "DELIVERY_FAILED" } };
  }

  return { status: 200, body: { ok: true, status: "confirmation_required" } };
}

export async function processConfirmation(
  token: string | null,
  fallbackLocale: Locale,
  env?: WorkerEnv
): Promise<{ locale: Locale; outcome: ConfirmOutcome }> {
  if (!token || !SAFE_TOKEN_RE.test(token)) {
    return { locale: fallbackLocale, outcome: "invalid_or_expired" };
  }

  const d1 = resolveD1Executor(env);
  if (!d1 || !hasD1Configured(env)) {
    return { locale: fallbackLocale, outcome: "server_error" };
  }

  try {
    const sub = await d1.first<D1SubscriberRow>(
      `SELECT * FROM newsletter_subscribers WHERE confirm_token = ?1 LIMIT 1`,
      [token]
    );
    if (!sub) {
      return { locale: fallbackLocale, outcome: "invalid_or_expired" };
    }

    const subLocale: Locale = isValidLocale(sub.locale)
      ? sub.locale
      : fallbackLocale;

    // Idempotent for corporate mail security pre-scanners or double clicks
    if (sub.status === "active") {
      return { locale: subLocale, outcome: "confirmed" };
    }

    if (sub.status !== "pending") {
      return { locale: subLocale, outcome: "invalid_or_expired" };
    }

    const now = new Date();
    const ttlAnchor = sub.confirm_sent_at || sub.created_at;
    if (ttlAnchor) {
      const sentMs = new Date(ttlAnchor).getTime();
      if (!Number.isNaN(sentMs) && now.getTime() - sentMs > CONFIRM_TOKEN_TTL_MS) {
        return { locale: subLocale, outcome: "invalid_or_expired" };
      }
    }

    const nowIso = now.toISOString();
    await d1.run(
      `UPDATE newsletter_subscribers
       SET status = 'active', confirmed_at = ?1, updated_at = ?1
       WHERE id = ?2 AND status = 'pending'`,
      [nowIso, sub.id]
    );

    return { locale: subLocale, outcome: "confirmed" };
  } catch (err) {
    console.error(
      "[Newsletter] Confirm error:",
      err instanceof Error ? err.message : "D1 error"
    );
    return { locale: fallbackLocale, outcome: "server_error" };
  }
}

export async function inspectUnsubscribeTarget(
  token: string | null,
  fallbackLocale: Locale,
  env?: WorkerEnv
): Promise<{ locale: Locale; ok: boolean; validToken: boolean }> {
  if (!token || !SAFE_TOKEN_RE.test(token)) {
    return { locale: fallbackLocale, ok: true, validToken: false };
  }

  const d1 = resolveD1Executor(env);
  if (!d1 || !hasD1Configured(env)) {
    return { locale: fallbackLocale, ok: false, validToken: false };
  }

  try {
    const sub = await d1.first<{ locale: string; status: string }>(
      `SELECT locale, status FROM newsletter_subscribers WHERE unsubscribe_token = ?1 LIMIT 1`,
      [token]
    );
    if (!sub) {
      return { locale: fallbackLocale, ok: true, validToken: false };
    }
    return {
      locale: isValidLocale(sub.locale) ? sub.locale : fallbackLocale,
      ok: true,
      validToken: true,
    };
  } catch (err) {
    console.error(
      "[Newsletter] Unsubscribe lookup error:",
      err instanceof Error ? err.message : "D1 error"
    );
    return { locale: fallbackLocale, ok: false, validToken: false };
  }
}

export async function processUnsubscribe(
  token: string | null,
  env?: WorkerEnv
): Promise<{ locale: Locale; ok: boolean }> {
  if (!token || !SAFE_TOKEN_RE.test(token)) {
    return { locale: "en", ok: true };
  }

  const d1 = resolveD1Executor(env);
  if (!d1 || !hasD1Configured(env)) {
    return { locale: "en", ok: false };
  }

  try {
    const sub = await d1.first<D1SubscriberRow>(
      `SELECT * FROM newsletter_subscribers WHERE unsubscribe_token = ?1 LIMIT 1`,
      [token]
    );
    if (!sub) return { locale: "en", ok: true };

    if (sub.status !== "unsubscribed" || sub.confirm_token !== null) {
      const nowIso = new Date().toISOString();
      await d1.run(
        `UPDATE newsletter_subscribers
         SET status = 'unsubscribed', confirm_token = NULL,
             confirm_sent_at = ?1, updated_at = ?1
         WHERE id = ?2`,
        [nowIso, sub.id]
      );
    }

    return {
      locale: isValidLocale(sub.locale) ? sub.locale : "en",
      ok: true,
    };
  } catch (err) {
    console.error(
      "[Newsletter] Unsubscribe error:",
      err instanceof Error ? err.message : "D1 error"
    );
    return { locale: "en", ok: false };
  }
}
