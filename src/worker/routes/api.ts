import type { Hono } from "hono";
import {
  type D1StatementSpec,
  hasD1Configured,
  resolveD1Executor,
  resolveEnvString,
} from "@/db/d1";
import {
  DEFAULT_LOCALE,
  detectPreferredLocale,
  getSiteUrl,
  HTML_LANG_MAP,
  isValidLocale,
  LOCALE_COOKIE,
  type Locale,
} from "@/i18n/config";
import { purgeEdgeCachePaths } from "@/lib/edge-cache";
import {
  checkFeedbackMemoryRateLimit,
  FEEDBACK_RATE_WINDOW_MS,
  isValidFeedbackType,
  MAX_FEEDBACK_PER_WINDOW,
  sanitizeFeedbackContact,
  sanitizeFeedbackMessage,
  sanitizeFeedbackPagePath,
  type FeedbackType,
} from "@/lib/feedback";
import {
  checkMemoryIpRateLimit,
  CONFIRM_RESEND_COOLDOWN_MS,
  CONFIRM_TOKEN_TTL_MS,
  extractTrustedClientIp,
  generateRandomHexToken,
  hashClientIp,
  hasResendConfigured,
  MAX_DAILY_CONFIRM_EMAILS,
  normalizeAndValidateEmail,
  normalizeClientIpForRateLimit,
  normalizeNewsletterCadence,
  sendConfirmationEmail,
  SUBSCRIBE_MAX_ATTEMPTS_PER_WINDOW,
  SUBSCRIBE_RATE_WINDOW_MS,
} from "@/lib/newsletter";
import { sendOpsAlert } from "@/lib/ops-alert";
import { readBoundedJsonBody } from "@/lib/rate-limit";
import {
  collectDynamicRevalidatePaths,
  collectSignalDetailPurgePaths,
  isAuthorizedRevalidateToken,
  SIGNALS_CORPUS_CACHE_TAG,
} from "@/lib/revalidate";
import { isValidSourcePlatform } from "@/lib/seo-taxonomy";
import {
  checkSearchMemoryRateLimit,
  clearSignalsRepoMemoryCache,
  isValidSignalCategory,
  SEARCH_DEFAULT_LIMIT,
  SEARCH_MAX_LIMIT,
  SEARCH_QUERY_MAX_LENGTH,
  searchSignalsCorpus,
} from "@/lib/signals-repo";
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
import { executeWatchdogCheck } from "@/lib/watchdog";
import {
  RADAR_DEGRADED_HEADER,
  readCookieFromHeader,
  type HonoAppEnv,
  type WorkerEnv,
} from "@/worker/types";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  "CDN-Cache-Control": "no-store",
} as const;

const SEARCH_CACHE_HEADERS = {
  "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=300",
  "X-Robots-Tag": "noindex",
} as const;

const SAFE_TOKEN_RE = /^[a-f0-9]{32,64}$/i;

interface D1SubscriberRow {
  id: string;
  email: string;
  locale: string;
  cadence?: string | null;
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

type ConfirmOutcome = "confirmed" | "invalid_or_expired" | "server_error";

const CONFIRM_PAGE_COPY: Record<
  Locale,
  Record<
    ConfirmOutcome,
    { badge: string; title: string; desc: string; cta: string }
  >
> = {
  en: {
    confirmed: {
      badge: "SUBSCRIPTION ACTIVE",
      title: "Subscription Confirmed!",
      desc: "Your email is verified and active. Right after each daily 23:30 US Pacific sync (14:30 PDT / 15:30 PST UTC+8), you'll receive the Top 5 verified Micro-SaaS launches & MRR signals.",
      cta: "Explore Today's Radar →",
    },
    invalid_or_expired: {
      badge: "LINK EXPIRED OR INVALID",
      title: "Confirmation Link Invalid or Expired",
      desc: "This confirmation link has expired (valid for 48 hours) or is no longer valid. Please submit your email again on the homepage to receive a fresh link.",
      cta: "Back to AI Founder Radar →",
    },
    server_error: {
      badge: "TEMPORARY ERROR",
      title: "Temporary Verification Error",
      desc: "We could not verify your subscription right now. Please try clicking the confirmation link again in a moment.",
      cta: "Back to AI Founder Radar →",
    },
  },
  zh: {
    confirmed: {
      badge: "订阅已激活",
      title: "日报订阅已确认激活！",
      desc: "你的邮箱已完成验证。每天美西 23:30（北京时间 14:30/15:30）全量更新完成后，我们将为你推送 Top 5 经过交叉验证的海外新产品、真实 MRR 营收拆解与痛点信号。",
      cta: "立即浏览今日商业雷达 →",
    },
    invalid_or_expired: {
      badge: "链接无效或已过期",
      title: "确认链接无效或已超过有效期",
      desc: "该确认链接可能已超过 48 小时有效期或已失效。请返回首页重新输入邮箱获取最新确认邮件。",
      cta: "返回 AI Founder Radar 首页 →",
    },
    server_error: {
      badge: "服务暂时繁忙",
      title: "暂时无法完成确认",
      desc: "当前数据库连接繁忙，请稍后重新点击邮件中的确认链接再试。",
      cta: "返回 AI Founder Radar 首页 →",
    },
  },
  "zh-TW": {
    confirmed: {
      badge: "訂閱已啟用",
      title: "日報訂閱已確認啟用！",
      desc: "你的信箱已完成驗證。每天美西 23:30（台北時間 14:30/15:30）全量更新完成後，我們將為你推送 Top 5 經過驗證的海外新產品、真實 MRR 營收拆解與痛點信號。",
      cta: "立即瀏覽今日商業雷達 →",
    },
    invalid_or_expired: {
      badge: "連結無效或已過期",
      title: "確認連結無效或已超過有效期限",
      desc: "此確認連結可能已超過 48 小時有效期限或已失效。請返回首頁重新輸入信箱以取得最新確認信。",
      cta: "返回 AI Founder Radar 首頁 →",
    },
    server_error: {
      badge: "服務暫時繁忙",
      title: "暫時無法完成確認",
      desc: "目前資料庫連線繁忙，請稍後重新點擊信件中的確認連結再試。",
      cta: "返回 AI Founder Radar 首頁 →",
    },
  },
  ja: {
    confirmed: {
      badge: "購読有効化完了",
      title: "メルマガ購読が確認・有効化されました！",
      desc: "メールアドレスの確認が完了しました。毎日 23:30 PT（日本時間 15:30/16:30）の全量更新後に、厳選された海外Micro-SaaSローンチ＆リアルMRR事例 Top 5 をお届けします。",
      cta: "本日のレーダーを見る →",
    },
    invalid_or_expired: {
      badge: "リンク無効・期限切れ",
      title: "確認リンクが無効または有効期限切れです",
      desc: "この確認リンクは有効期限（48時間）を過ぎているか無効です。トップページから再度メールアドレスをご登録ください。",
      cta: "AI Founder Radar トップへ戻る →",
    },
    server_error: {
      badge: "一時的なエラー",
      title: "現在確認処理を完了できません",
      desc: "一時的な接続エラーが発生しました。しばらくしてからメール内の確認リンクを再度クリックしてください。",
      cta: "AI Founder Radar トップへ戻る →",
    },
  },
};

const UNSUB_COPY: Record<
  Locale,
  {
    title: string;
    desc: string;
    back: string;
    confirmTitle: string;
    confirmDesc: string;
    confirmBtn: string;
  }
> = {
  en: {
    title: "Unsubscribed Successfully",
    desc: "Your email has been removed from the AI Founder Radar daily digest list.",
    back: "Back to AI Founder Radar →",
    confirmTitle: "Confirm Unsubscribe",
    confirmDesc:
      "Click the button below to remove your email from the AI Founder Radar digest.",
    confirmBtn: "Confirm Unsubscribe",
  },
  zh: {
    title: "已成功退订日报",
    desc: "你的邮箱已从 AI Founder Radar 每日推送名单中移除，不会再收到日报邮件。",
    back: "返回 AI Founder Radar 首页 →",
    confirmTitle: "确认退订日报",
    confirmDesc:
      "请点击下方按钮确认将你的邮箱从 AI Founder Radar 推送名单中移除。",
    confirmBtn: "确认一键退订",
  },
  "zh-TW": {
    title: "已成功取消訂閱",
    desc: "你的信箱已從 AI Founder Radar 每日推送名單中移除。",
    back: "返回 AI Founder Radar 首頁 →",
    confirmTitle: "確認取消訂閱",
    confirmDesc:
      "請點擊下方按鈕確認將你的信箱從 AI Founder Radar 推送名單中移除。",
    confirmBtn: "確認取消訂閱",
  },
  ja: {
    title: "配信停止が完了しました",
    desc: "AI Founder Radar の日刊メール配信リストから解除されました。",
    back: "AI Founder Radar トップへ戻る →",
    confirmTitle: "配信停止の確認",
    confirmDesc:
      "下のボタンをクリックして、AI Founder Radar のメール配信停止を確定してください。",
    confirmBtn: "配信停止を確定する",
  },
};

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function processConfirmation(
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
    if (sub.confirm_sent_at) {
      const sentMs = new Date(sub.confirm_sent_at).getTime();
      if (!Number.isNaN(sentMs) && now.getTime() - sentMs > CONFIRM_TOKEN_TTL_MS) {
        return { locale: subLocale, outcome: "invalid_or_expired" };
      }
    }

    const nowIso = now.toISOString();
    await d1.run(
      `UPDATE newsletter_subscribers
       SET status = 'active', confirmed_at = ?1, updated_at = ?1
       WHERE id = ?2`,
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

async function inspectUnsubscribeTarget(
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

async function processUnsubscribe(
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
         SET status = 'unsubscribed', confirm_token = NULL, updated_at = ?1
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

export function registerApiRoutes(app: Hono<HonoAppEnv>): void {
  // 1. Cross-Archive FTS5 Search API
  app.get("/api/signals/search", async (c) => {
    const ip = extractTrustedClientIp(c.req.raw.headers);
    const ipHash = await hashClientIp(ip, c.env);
    if (!checkSearchMemoryRateLimit(ipHash ?? normalizeClientIpForRateLimit(ip))) {
      return c.json(
        { ok: false, code: "RATE_LIMITED" },
        429,
        NO_STORE_HEADERS
      );
    }

    const url = new URL(c.req.url);
    const rawQuery = (url.searchParams.get("q") ?? "").trim();
    if (rawQuery.length < 2) {
      return c.json({ ok: true, items: [] }, 200, SEARCH_CACHE_HEADERS);
    }

    const query = rawQuery.slice(0, SEARCH_QUERY_MAX_LENGTH);
    const rawLocale = url.searchParams.get("locale");
    const locale: Locale = isValidLocale(rawLocale)
      ? rawLocale
      : DEFAULT_LOCALE;

    const rawCategory = url.searchParams.get("category");
    const category = isValidSignalCategory(rawCategory)
      ? rawCategory
      : undefined;

    const rawPlatform = url.searchParams.get("platform");
    const platform = isValidSourcePlatform(rawPlatform)
      ? rawPlatform
      : undefined;

    const rawLimit = url.searchParams.get("limit");
    const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : Number.NaN;
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(SEARCH_MAX_LIMIT, Math.max(1, parsedLimit))
      : SEARCH_DEFAULT_LIMIT;

    const result = await searchSignalsCorpus(
      {
        query,
        locale,
        category,
        platform,
        limit,
      },
      { env: c.env }
    );

    const headers: Record<string, string> = { ...SEARCH_CACHE_HEADERS };
    if (result.degraded) {
      headers[RADAR_DEGRADED_HEADER] = "1";
    }

    return c.json(
      {
        ok: true,
        items: result.items,
        count: result.items.length,
        storageMode: result.storageMode,
      },
      200,
      headers
    );
  });

  // 2. Newsletter Double Opt-In Subscribe API
  app.post("/api/newsletter/subscribe", async (c) => {
    const ip = extractTrustedClientIp(c.req.raw.headers);
    const ipHash = await hashClientIp(ip, c.env);

    if (!checkMemoryIpRateLimit(ipHash ?? normalizeClientIpForRateLimit(ip))) {
      return c.json(
        { ok: false, code: "RATE_LIMITED" },
        429,
        NO_STORE_HEADERS
      );
    }

    const parsedBody = await readBoundedJsonBody(c.req.raw, 8_192);
    if (!parsedBody.ok) {
      return c.json(
        {
          ok: false,
          code:
            parsedBody.reason === "TOO_LARGE"
              ? "PAYLOAD_TOO_LARGE"
              : "INVALID_JSON",
        },
        parsedBody.reason === "TOO_LARGE" ? 413 : 400,
        NO_STORE_HEADERS
      );
    }

    const body = parsedBody.data;

    const payload =
      body && typeof body === "object"
        ? (body as Record<string, unknown>)
        : {};

    // Honeypot anti-bot trap
    if (
      typeof payload.website === "string" &&
      payload.website.trim().length > 0
    ) {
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

      // Persistent D1 sliding-window IP rate limit + daily confirm quota check collapsed into 1 batch RTT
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

      const existing = (readResults[0]?.results[0] ??
        null) as unknown as D1SubscriberRow | null;
      const canSendConfirmNow =
        resendReady &&
        quotaStmtIdx >= 0 &&
        (readResults[quotaStmtIdx]?.results.length ?? 0) <
          MAX_DAILY_CONFIRM_EMAILS;

      if (existing) {
        if (existing.status === "active") {
          // Never allow unauthenticated POSTs to alter an active subscriber's digest locale,
          // and return uniform `confirmation_required` to prevent cross-PoP active email enumeration.
          return c.json(
            { ok: true, status: "confirmation_required" },
            200,
            NO_STORE_HEADERS
          );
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
            return c.json(
              { ok: true, status: "confirmation_required" },
              200,
              NO_STORE_HEADERS
            );
          }
        }

        const nextUnsubToken =
          existing.status === "unsubscribed"
            ? generateRandomHexToken(24)
            : existing.unsubscribe_token;
        const nextConfirmToken = generateRandomHexToken(24);

        const runWithCadenceFallback = async <T>(
          withCadence: () => Promise<T>,
          withoutCadence: () => Promise<T>
        ): Promise<T> => {
          try {
            return await withCadence();
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (/no such column:\s*cadence/i.test(msg)) {
              return withoutCadence();
            }
            throw err;
          }
        };

        if (!canSendConfirmNow) {
          await runWithCadenceFallback(
            () =>
              d1.run(
                `UPDATE newsletter_subscribers
                 SET status = 'pending',
                     locale = ?1,
                     cadence = ?2,
                     unsubscribe_token = ?3,
                     confirm_token = ?4,
                     confirm_sent_at = NULL,
                     confirmed_at = NULL,
                     signup_ip_hash = ?5,
                     updated_at = ?6
                 WHERE id = ?7`,
                [
                  locale,
                  cadence,
                  nextUnsubToken,
                  nextConfirmToken,
                  ipHash ?? existing.signup_ip_hash,
                  nowIso,
                  existing.id,
                ]
              ),
            () =>
              d1.run(
                `UPDATE newsletter_subscribers
                 SET status = 'pending',
                     locale = ?1,
                     unsubscribe_token = ?2,
                     confirm_token = ?3,
                     confirm_sent_at = NULL,
                     confirmed_at = NULL,
                     signup_ip_hash = ?4,
                     updated_at = ?5
                 WHERE id = ?6`,
                [
                  locale,
                  nextUnsubToken,
                  nextConfirmToken,
                  ipHash ?? existing.signup_ip_hash,
                  nowIso,
                  existing.id,
                ]
              )
          );
          return c.json(
            { ok: true, status: "pending_mailer" },
            200,
            NO_STORE_HEADERS
          );
        }

        // Reserve cooldown slot in D1 BEFORE invoking Resend so concurrent double-submits
        // cannot burn duplicate confirmation emails against the 100/day free Resend cap.
        const cooldownCutoffIso = new Date(
          now.getTime() - CONFIRM_RESEND_COOLDOWN_MS
        ).toISOString();
        const reserveRes = await runWithCadenceFallback(
          () =>
            d1.run(
              `UPDATE newsletter_subscribers
               SET status = 'pending',
                   locale = ?1,
                   cadence = ?2,
                   unsubscribe_token = ?3,
                   confirm_token = ?4,
                   confirm_sent_at = ?5,
                   confirmed_at = NULL,
                   signup_ip_hash = ?6,
                   updated_at = ?5
               WHERE id = ?7
                 AND status != 'active'
                 AND (confirm_sent_at IS NULL OR confirm_sent_at <= ?8)`,
              [
                locale,
                cadence,
                nextUnsubToken,
                nextConfirmToken,
                nowIso,
                ipHash ?? existing.signup_ip_hash,
                existing.id,
                cooldownCutoffIso,
              ]
            ),
          () =>
            d1.run(
              `UPDATE newsletter_subscribers
               SET status = 'pending',
                   locale = ?1,
                   unsubscribe_token = ?2,
                   confirm_token = ?3,
                   confirm_sent_at = ?4,
                   confirmed_at = NULL,
                   signup_ip_hash = ?5,
                   updated_at = ?4
               WHERE id = ?6
                 AND status != 'active'
                 AND (confirm_sent_at IS NULL OR confirm_sent_at <= ?7)`,
              [
                locale,
                nextUnsubToken,
                nextConfirmToken,
                nowIso,
                ipHash ?? existing.signup_ip_hash,
                existing.id,
                cooldownCutoffIso,
              ]
            )
        );
        if ((reserveRes.meta?.changes ?? 0) === 0) {
          return c.json(
            { ok: true, status: "confirmation_required" },
            200,
            NO_STORE_HEADERS
          );
        }

        const sent = await sendConfirmationEmail({
          email,
          locale,
          cadence,
          confirmToken: nextConfirmToken,
          unsubscribeToken: nextUnsubToken,
          env: c.env as unknown as Record<string, unknown>,
        });

        if (!sent) {
          await d1
            .run(
              `UPDATE newsletter_subscribers
               SET status = ?1,
                   locale = ?2,
                   unsubscribe_token = ?3,
                   confirm_token = ?4,
                   confirm_sent_at = ?5,
                   updated_at = ?6
               WHERE id = ?7 AND confirm_token = ?8`,
              [
                existing.status,
                existing.locale,
                existing.unsubscribe_token,
                existing.confirm_token,
                existing.confirm_sent_at,
                existing.updated_at,
                existing.id,
                nextConfirmToken,
              ]
            )
            .catch(() => {});
          return c.json(
            { ok: false, code: "DELIVERY_FAILED" },
            502,
            NO_STORE_HEADERS
          );
        }

        return c.json(
          { ok: true, status: "confirmation_required" },
          200,
          NO_STORE_HEADERS
        );
      }

      // Brand-new subscriber
      const newSubId = `sub_${crypto.randomUUID()}`;
      const unsubscribeToken = generateRandomHexToken(24);
      const confirmToken = generateRandomHexToken(24);

      const runInsertWithCadenceFallback = async <T>(
        withCadence: () => Promise<T>,
        withoutCadence: () => Promise<T>
      ): Promise<T> => {
        try {
          return await withCadence();
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (/no such column:\s*cadence/i.test(msg)) {
            return withoutCadence();
          }
          throw err;
        }
      };

      if (!canSendConfirmNow) {
        await runInsertWithCadenceFallback(
          () =>
            d1.run(
              `INSERT OR IGNORE INTO newsletter_subscribers (
                 id, email, locale, cadence, status, unsubscribe_token, confirm_token,
                 confirm_sent_at, confirmed_at, signup_ip_hash, created_at, updated_at
               ) VALUES (?1, ?2, ?3, ?4, 'pending', ?5, ?6, NULL, NULL, ?7, ?8, ?8)`,
              [
                newSubId,
                email,
                locale,
                cadence,
                unsubscribeToken,
                confirmToken,
                ipHash,
                nowIso,
              ]
            ),
          () =>
            d1.run(
              `INSERT OR IGNORE INTO newsletter_subscribers (
                 id, email, locale, status, unsubscribe_token, confirm_token,
                 confirm_sent_at, confirmed_at, signup_ip_hash, created_at, updated_at
               ) VALUES (?1, ?2, ?3, 'pending', ?4, ?5, NULL, NULL, ?6, ?7, ?7)`,
              [
                newSubId,
                email,
                locale,
                unsubscribeToken,
                confirmToken,
                ipHash,
                nowIso,
              ]
            )
        );
        return c.json(
          { ok: true, status: "pending_mailer" },
          200,
          NO_STORE_HEADERS
        );
      }

      // Atomically claim the unique email row BEFORE sending via Resend to prevent double-send races.
      const insertReserve = await runInsertWithCadenceFallback(
        () =>
          d1.run(
            `INSERT OR IGNORE INTO newsletter_subscribers (
               id, email, locale, cadence, status, unsubscribe_token, confirm_token,
               confirm_sent_at, confirmed_at, signup_ip_hash, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, 'pending', ?5, ?6, ?7, NULL, ?8, ?7, ?7)`,
            [
              newSubId,
              email,
              locale,
              cadence,
              unsubscribeToken,
              confirmToken,
              nowIso,
              ipHash,
            ]
          ),
        () =>
          d1.run(
            `INSERT OR IGNORE INTO newsletter_subscribers (
               id, email, locale, status, unsubscribe_token, confirm_token,
               confirm_sent_at, confirmed_at, signup_ip_hash, created_at, updated_at
             ) VALUES (?1, ?2, ?3, 'pending', ?4, ?5, ?6, NULL, ?7, ?6, ?6)`,
            [
              newSubId,
              email,
              locale,
              unsubscribeToken,
              confirmToken,
              nowIso,
              ipHash,
            ]
          )
      );
      if ((insertReserve.meta?.changes ?? 0) === 0) {
        return c.json(
          { ok: true, status: "confirmation_required" },
          200,
          NO_STORE_HEADERS
        );
      }

      const sent = await sendConfirmationEmail({
        email,
        locale,
        cadence,
        confirmToken,
        unsubscribeToken,
        env: c.env as unknown as Record<string, unknown>,
      });

      if (!sent) {
        await d1
          .run(
            `DELETE FROM newsletter_subscribers
             WHERE id = ?1 AND status = 'pending' AND confirm_token = ?2`,
            [newSubId, confirmToken]
          )
          .catch(() => {});
        return c.json(
          { ok: false, code: "DELIVERY_FAILED" },
          502,
          NO_STORE_HEADERS
        );
      }

      return c.json(
        { ok: true, status: "confirmation_required" },
        200,
        NO_STORE_HEADERS
      );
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
      return new Response(null, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          ...NO_STORE_HEADERS,
        },
      });
    }
    const cookieLocale = readCookieFromHeader(
      c.req.header("cookie"),
      LOCALE_COOKIE
    );
    const fallbackLocale = detectPreferredLocale(
      c.req.header("accept-language"),
      cookieLocale
    );
    const token = new URL(c.req.url).searchParams.get("token");
    const { locale, outcome } = await processConfirmation(
      token,
      fallbackLocale,
      c.env
    );

    const copy =
      CONFIRM_PAGE_COPY[locale]?.[outcome] ?? CONFIRM_PAGE_COPY.en[outcome];
    const homeUrl = `${getSiteUrl(c.env)}/${locale}`;
    const htmlLang = HTML_LANG_MAP[locale] ?? "en";

    const badgeStyle =
      outcome === "confirmed"
        ? "background:#ECFDF5;color:#059669;border:1px solid #A7F3D0;"
        : outcome === "invalid_or_expired"
          ? "background:#FFFBEB;color:#D97706;border:1px solid #FDE68A;"
          : "background:#FFF1F2;color:#E11D48;border:1px solid #FECDD3;";

    const status =
      outcome === "confirmed"
        ? 200
        : outcome === "invalid_or_expired"
          ? 400
          : 503;

    const html = `<!DOCTYPE html>
<html lang="${escapeHtml(htmlLang)}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>${escapeHtml(copy.title)} — AI Founder Radar</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#F8FAFC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;padding:16px;">
  <div style="max-width:460px;width:100%;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:14px;padding:28px;text-align:center;">
    <div style="display:inline-block;font-size:11px;font-weight:700;letter-spacing:0.04em;padding:3px 10px;border-radius:999px;margin-bottom:12px;${badgeStyle}">${escapeHtml(copy.badge)}</div>
    <h1 style="margin:0 0 10px;font-size:20px;color:#0F172A;">${escapeHtml(copy.title)}</h1>
    <p style="margin:0 0 22px;font-size:14px;line-height:1.65;color:#475569;">${escapeHtml(copy.desc)}</p>
    <a href="${escapeHtml(homeUrl)}" style="display:inline-block;background:#0F172A;color:#FFFFFF;text-decoration:none;font-size:13px;font-weight:600;padding:10px 18px;border-radius:8px;">${escapeHtml(copy.cta)}</a>
  </div>
</body>
</html>`;

    return new Response(html, {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        ...NO_STORE_HEADERS,
      },
    });
  });

  // 4. Newsletter Unsubscribe (Side-Effect-Free GET Confirmation Card + Mutating POST HTML/RFC-8058 JSON)
  const renderUnsubResultHtml = (locale: Locale, ok: boolean, env?: WorkerEnv) => {
    const copy = ok
      ? (UNSUB_COPY[locale] ?? UNSUB_COPY.en)
      : {
          title: "Temporary Error",
          desc: "We could not process your unsubscribe request right now. Please try clicking the link again in a moment.",
          back: "Back to AI Founder Radar →",
        };
    const homeUrl = `${getSiteUrl(env)}/${locale}`;
    const htmlLang = HTML_LANG_MAP[locale] ?? "en";

    return `<!DOCTYPE html>
<html lang="${escapeHtml(htmlLang)}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>${escapeHtml(copy.title)} — AI Founder Radar</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#F8FAFC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;padding:16px;">
  <div style="max-width:440px;width:100%;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:14px;padding:28px;text-align:center;">
    <div style="font-size:12px;font-weight:700;color:#2563EB;margin-bottom:8px;">AI FOUNDER RADAR</div>
    <h1 style="margin:0 0 10px;font-size:20px;color:#0F172A;">${escapeHtml(copy.title)}</h1>
    <p style="margin:0 0 22px;font-size:14px;line-height:1.6;color:#475569;">${escapeHtml(copy.desc)}</p>
    <a href="${escapeHtml(homeUrl)}" style="display:inline-block;background:#0F172A;color:#FFFFFF;text-decoration:none;font-size:13px;font-weight:600;padding:10px 18px;border-radius:8px;">${escapeHtml(copy.back)}</a>
  </div>
</body>
</html>`;
  };

  app.get("/api/newsletter/unsubscribe", async (c) => {
    const cookieLocale = readCookieFromHeader(
      c.req.header("cookie"),
      LOCALE_COOKIE
    );
    const fallbackLocale = detectPreferredLocale(
      c.req.header("accept-language"),
      cookieLocale
    );
    const token = new URL(c.req.url).searchParams.get("token");
    const { locale, ok, validToken } = await inspectUnsubscribeTarget(
      token,
      fallbackLocale,
      c.env
    );

    if (c.req.method === "HEAD") {
      return new Response(null, {
        status: ok ? 200 : 503,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          ...NO_STORE_HEADERS,
        },
      });
    }

    if (!ok || !validToken || !token) {
      return new Response(renderUnsubResultHtml(locale, ok, c.env), {
        status: ok ? 200 : 503,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          ...NO_STORE_HEADERS,
        },
      });
    }

    const copy = UNSUB_COPY[locale] ?? UNSUB_COPY.en;
    const homeUrl = `${getSiteUrl(c.env)}/${locale}`;
    const htmlLang = HTML_LANG_MAP[locale] ?? "en";
    const formAction = `/api/newsletter/unsubscribe?token=${encodeURIComponent(token)}`;

    const html = `<!DOCTYPE html>
<html lang="${escapeHtml(htmlLang)}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>${escapeHtml(copy.confirmTitle)} — AI Founder Radar</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#F8FAFC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;padding:16px;">
  <div style="max-width:440px;width:100%;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:14px;padding:28px;text-align:center;">
    <div style="font-size:12px;font-weight:700;color:#2563EB;margin-bottom:8px;">AI FOUNDER RADAR</div>
    <h1 style="margin:0 0 10px;font-size:20px;color:#0F172A;">${escapeHtml(copy.confirmTitle)}</h1>
    <p style="margin:0 0 22px;font-size:14px;line-height:1.6;color:#475569;">${escapeHtml(copy.confirmDesc)}</p>
    <form method="POST" action="${escapeHtml(formAction)}" style="margin:0 0 14px;">
      <input type="hidden" name="ui" value="1" />
      <button type="submit" style="cursor:pointer;border:none;background:#DC2626;color:#FFFFFF;font-size:13.5px;font-weight:600;padding:10px 20px;border-radius:8px;">${escapeHtml(copy.confirmBtn)}</button>
    </form>
    <a href="${escapeHtml(homeUrl)}" style="font-size:12.5px;color:#64748B;text-decoration:none;">${escapeHtml(copy.back)}</a>
  </div>
</body>
</html>`;

    return new Response(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        ...NO_STORE_HEADERS,
      },
    });
  });

  app.post("/api/newsletter/unsubscribe", async (c) => {
    const url = new URL(c.req.url);
    const token = url.searchParams.get("token");
    const accept = (c.req.header("accept") ?? "").toLowerCase();
    const contentType = (c.req.header("content-type") ?? "").toLowerCase();
    let wantsHtml = accept.includes("text/html");
    if (contentType.includes("application/x-www-form-urlencoded")) {
      const formText = (await c.req.raw.clone().text().catch(() => "")).slice(
        0,
        256
      );
      if (/List-Unsubscribe=One-Click/i.test(formText)) {
        wantsHtml = false;
      } else if (/(?:^|&)ui=1(?:&|$)/.test(formText)) {
        wantsHtml = true;
      }
    }

    const { locale, ok } = await processUnsubscribe(token, c.env);
    if (wantsHtml) {
      return new Response(renderUnsubResultHtml(locale, ok, c.env), {
        status: ok ? 200 : 503,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          ...NO_STORE_HEADERS,
        },
      });
    }
    return c.json({ ok }, ok ? 200 : 503, NO_STORE_HEADERS);
  });

  // 5. User Feedback Submission API
  app.post("/api/feedback", async (c) => {
    const ip = extractTrustedClientIp(c.req.raw.headers);
    const ipHash = await hashClientIp(ip, c.env);

    if (!checkFeedbackMemoryRateLimit(ipHash ?? normalizeClientIpForRateLimit(ip))) {
      return c.json(
        { ok: false, code: "RATE_LIMITED" },
        429,
        NO_STORE_HEADERS
      );
    }

    const parsedBody = await readBoundedJsonBody(c.req.raw, 16_384);
    if (!parsedBody.ok) {
      return c.json(
        {
          ok: false,
          code:
            parsedBody.reason === "TOO_LARGE"
              ? "PAYLOAD_TOO_LARGE"
              : "INVALID_JSON",
        },
        parsedBody.reason === "TOO_LARGE" ? 413 : 400,
        NO_STORE_HEADERS
      );
    }

    const body = parsedBody.data;

    const payload =
      body && typeof body === "object"
        ? (body as Record<string, unknown>)
        : {};

    if (
      typeof payload.website === "string" &&
      payload.website.trim().length > 0
    ) {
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

  // 5b. Founder Product Submission API (Free Community Queue + Optional Ops Alert)
  app.post("/api/submissions", async (c) => {
    const ip = extractTrustedClientIp(c.req.raw.headers);
    const ipHash = await hashClientIp(ip, c.env);

    if (!checkSubmissionMemoryRateLimit(ipHash ?? normalizeClientIpForRateLimit(ip))) {
      return c.json(
        { ok: false, code: "RATE_LIMITED" },
        429,
        NO_STORE_HEADERS
      );
    }

    const parsedBody = await readBoundedJsonBody(c.req.raw, 16_384);
    if (!parsedBody.ok) {
      return c.json(
        {
          ok: false,
          code:
            parsedBody.reason === "TOO_LARGE"
              ? "PAYLOAD_TOO_LARGE"
              : "INVALID_JSON",
        },
        parsedBody.reason === "TOO_LARGE" ? 413 : 400,
        NO_STORE_HEADERS
      );
    }

    const body = parsedBody.data;
    const payload =
      body && typeof body === "object"
        ? (body as Record<string, unknown>)
        : {};

    // Honeypot anti-bot trap: silently accept without D1 write or webhook alert
    if (
      typeof payload.website === "string" &&
      payload.website.trim().length > 0
    ) {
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

  // 6. Local PoP Edge Cache Revalidate API (strictly <= 45 subrequests; global Zone Purge runs in GitHub Actions)
  app.post("/api/revalidate", async (c) => {
    const secret = resolveEnvString(c.env, "REVALIDATE_SECRET");
    if (!secret) {
      return c.json(
        { ok: false, code: "REVALIDATE_NOT_CONFIGURED" },
        503,
        NO_STORE_HEADERS
      );
    }

    const authorized = await isAuthorizedRevalidateToken(
      c.req.header("authorization"),
      secret
    );
    if (!authorized) {
      return c.json({ ok: false, code: "UNAUTHORIZED" }, 401, NO_STORE_HEADERS);
    }

    let body: Record<string, unknown> = {};
    const parsedReval = await readBoundedJsonBody(c.req.raw, 16_384, {
      allowEmpty: true,
    });
    if (!parsedReval.ok && parsedReval.reason === "TOO_LARGE") {
      return c.json(
        { ok: false, code: "PAYLOAD_TOO_LARGE" },
        413,
        NO_STORE_HEADERS
      );
    }
    if (
      parsedReval.ok &&
      parsedReval.data &&
      typeof parsedReval.data === "object"
    ) {
      body = parsedReval.data as Record<string, unknown>;
    }

    const dateKey = typeof body.dateKey === "string" ? body.dateKey : undefined;
    const previousDateKey =
      typeof body.previousDateKey === "string"
        ? body.previousDateKey
        : undefined;
    const targetedDateKeys = Array.isArray(body.dateKeys)
      ? (body.dateKeys as unknown[])
          .filter((v): v is string => typeof v === "string")
          .slice(0, 30)
      : undefined;
    const signalShardCount =
      typeof body.signalShardCount === "number" &&
      Number.isFinite(body.signalShardCount)
        ? body.signalShardCount
        : undefined;
    const signalSlugs = Array.isArray(body.signalSlugs)
      ? (body.signalSlugs as unknown[]).filter(
          (v): v is string => typeof v === "string"
        )
      : [];

    const dynamicPaths = Array.from(
      new Set([
        ...collectDynamicRevalidatePaths(dateKey, previousDateKey, {
          dateKeys: targetedDateKeys,
          signalShardCount,
        }),
        ...collectSignalDetailPurgePaths(signalSlugs, 3),
      ])
    );

    clearSignalsRepoMemoryCache();

    const siteUrl = getSiteUrl(c.env);
    const reqOrigin = (() => {
      try {
        return new URL(c.req.url).origin;
      } catch {
        return "";
      }
    })();

    const origins = Array.from(
      new Set([reqOrigin || siteUrl, siteUrl].filter(Boolean))
    );

    const maxSubrequests = 45;
    let estimatedDeletes = 0;
    const processedPaths: string[] = [];
    for (const p of dynamicPaths) {
      const variantsNeeded =
        /^\/[^/]+\/(?:signal|topic|source)\/[^/]+$/i.test(p) ||
        /^\/[^/]+\/reports\/weekly-revenue\/[^/]+$/i.test(p)
          ? 2
          : 1;
      if (estimatedDeletes >= maxSubrequests) break;
      processedPaths.push(p);
      estimatedDeletes += variantsNeeded;
    }
    const truncated = processedPaths.length < dynamicPaths.length;

    const localPurgedCount = await purgeEdgeCachePaths({
      origins: origins.slice(0, 1),
      paths: processedPaths,
      versionedOnly: true,
      maxSubrequests,
    });

    return c.json(
      {
        ok: true,
        revalidatedTag: SIGNALS_CORPUS_CACHE_TAG,
        revalidated: processedPaths,
        truncated,
        edgeCachePurged: localPurgedCount,
      },
      200,
      NO_STORE_HEADERS
    );
  });

  // 7. Cron & External Watchdog Health API (GET + POST, supports CRON_SECRET / REVALIDATE_SECRET + ?dryRun=1)
  app.on(["GET", "POST"], "/api/cron/watchdog", async (c) => {
    const cronSecret = resolveEnvString(c.env, "CRON_SECRET");
    const revalidateSecret = resolveEnvString(c.env, "REVALIDATE_SECRET");

    if (!cronSecret && !revalidateSecret) {
      return c.json(
        { ok: false, code: "WATCHDOG_NOT_CONFIGURED" },
        503,
        NO_STORE_HEADERS
      );
    }

    const authHeader = c.req.header("authorization");
    const isCronAuth = cronSecret
      ? await isAuthorizedRevalidateToken(authHeader, cronSecret)
      : false;
    const isRevalAuth = revalidateSecret
      ? await isAuthorizedRevalidateToken(authHeader, revalidateSecret)
      : false;

    if (!isCronAuth && !isRevalAuth) {
      return c.json({ ok: false, code: "UNAUTHORIZED" }, 401, NO_STORE_HEADERS);
    }

    const url = new URL(c.req.url);
    const isDryRun =
      c.req.method === "HEAD" ||
      url.searchParams.get("dryRun") === "1" ||
      url.searchParams.get("dryRun") === "true";

    const outcome = await executeWatchdogCheck({
      dryRun: isDryRun,
      env: c.env,
    });
    return c.json(
      outcome.body,
      outcome.httpStatus as 200 | 502 | 503,
      NO_STORE_HEADERS
    );
  });
}
