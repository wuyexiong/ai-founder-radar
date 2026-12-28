import { type D1Executor, resolveEnvString } from "@/db/d1";
import { isValidLocale, type Locale } from "@/i18n/config";
import type { SignalItem, SummaryTranslations } from "@/types/signal";
import { buildDigestContent } from "./digest-email";
import {
  DEFAULT_DAILY_DIGEST_CAP,
  DEFAULT_FROM,
  normalizeNewsletterCadence,
  RESEND_BATCH_SIZE,
  RESEND_FREE_DAILY_CAP,
  shouldSendDigestToSubscriber,
} from "./types-and-tokens";

export interface ResendEmailPayload {
  from: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
}

export function hasResendConfigured(
  env?: Record<string, unknown> | null
): boolean {
  const key = resolveEnvString(env, "RESEND_API_KEY");
  return Boolean(key && key.startsWith("re_"));
}

export function getFromAddress(env?: Record<string, unknown> | null): string {
  return resolveEnvString(env, "RESEND_FROM_EMAIL") || DEFAULT_FROM;
}

export async function sendResendEmail(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
  unsubscribeUrl?: string;
  env?: Record<string, unknown> | null;
  fetchImpl?: typeof globalThis.fetch;
}): Promise<boolean> {
  const apiKey = resolveEnvString(params.env, "RESEND_API_KEY");
  if (!apiKey) return false;

  try {
    const fetchFn = params.fetchImpl ?? globalThis.fetch;
    const payload: ResendEmailPayload = {
      from: getFromAddress(params.env),
      to: [params.to],
      subject: params.subject,
      html: params.html,
      text: params.text,
      ...(params.unsubscribeUrl
        ? {
            headers: {
              "List-Unsubscribe": `<${params.unsubscribeUrl}>`,
              "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            },
          }
        : {}),
    };
    const res = await fetchFn("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      console.warn(
        `[Newsletter] Resend HTTP ${res.status}: ${errBody.slice(0, 180)}`
      );
      return false;
    }
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Network error";
    console.warn(`[Newsletter] Resend send failed: ${msg}`);
    return false;
  }
}

export async function sendResendBatchEmails(
  batchPayload: ResendEmailPayload[],
  options?: {
    env?: Record<string, unknown> | null;
    fetchImpl?: typeof globalThis.fetch;
  }
): Promise<boolean> {
  if (batchPayload.length === 0) return true;
  const apiKey = resolveEnvString(options?.env, "RESEND_API_KEY");
  if (!apiKey) return false;

  try {
    const fetchFn = options?.fetchImpl ?? globalThis.fetch;
    const res = await fetchFn("https://api.resend.com/emails/batch", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(batchPayload),
      signal: AbortSignal.timeout(20_000),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      console.warn(
        `[Newsletter] Resend batch HTTP ${res.status}: ${errBody.slice(0, 180)}`
      );
      return false;
    }
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Network error";
    console.warn(`[Newsletter] Resend batch send failed: ${msg}`);
    return false;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface ActiveSubscriberRow {
  id: string;
  email: string;
  locale: string;
  cadence?: string | null;
  unsubscribe_token: string;
  last_sent_date: string | null;
  created_at: string;
}

export async function sendDailyNewsletterDigests(params: {
  d1: D1Executor;
  dateKey: string;
  allItems: SignalItem[];
  summaryNote: string;
  summaryTranslations?: SummaryTranslations;
  latestWeeklyReportKey?: string | null;
  rateLimitDelayMs?: number;
  batchSize?: number;
  dailyCap?: number;
  env?: Record<string, unknown> | null;
  fetchImpl?: typeof globalThis.fetch;
}): Promise<void> {
  const { d1, dateKey, allItems, summaryNote, summaryTranslations } = params;
  const rateLimitDelayMs = params.rateLimitDelayMs ?? 550;
  const batchSize = Math.min(
    RESEND_BATCH_SIZE,
    Math.max(1, Math.floor(params.batchSize ?? RESEND_BATCH_SIZE))
  );
  const effectiveCap = Math.max(
    1,
    Math.min(
      RESEND_FREE_DAILY_CAP,
      Math.floor(params.dailyCap ?? DEFAULT_DAILY_DIGEST_CAP)
    )
  );

  if (!hasResendConfigured(params.env)) {
    console.log(
      "ℹ️ 未配置 RESEND_API_KEY，跳过每日邮件日报群发（订阅邮箱均已安全保存在 newsletter_subscribers 表）。"
    );
    return;
  }

  if (allItems.length === 0) {
    console.log("ℹ️ 今日无新增有效商业信号，跳过邮件日报群发。");
    return;
  }

  let alreadySentToday = 0;
  try {
    const sentTodayRow = await d1.first<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt
       FROM newsletter_subscribers
       WHERE status = 'active' AND last_sent_date = ?1`,
      [dateKey]
    );
    alreadySentToday = Math.max(0, Number(sentTodayRow?.cnt ?? 0));
  } catch {
    alreadySentToday = 0;
  }

  const remainingDigestCap = Math.max(0, effectiveCap - alreadySentToday);
  if (remainingDigestCap === 0) {
    console.warn(
      `⚠️ 今日 (${dateKey}) 已发送 ${alreadySentToday} 封日报，已达每日群发安全上限 (${effectiveCap} 封)，跳过同日重复补发以保护 Resend 100/day 免费额度。`
    );
    return;
  }

  let activeRes: { results: ActiveSubscriberRow[] };
  try {
    activeRes = await d1.query<ActiveSubscriberRow>(
      `SELECT id, email, locale, cadence, unsubscribe_token, last_sent_date, created_at
       FROM newsletter_subscribers
       WHERE status = 'active'
         AND (last_sent_date IS NULL OR last_sent_date != ?1)`,
      [dateKey]
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/no such column:\s*cadence/i.test(msg)) {
      throw err;
    }
    activeRes = await d1.query<ActiveSubscriberRow>(
      `SELECT id, email, locale, unsubscribe_token, last_sent_date, created_at
       FROM newsletter_subscribers
       WHERE status = 'active'
         AND (last_sent_date IS NULL OR last_sent_date != ?1)`,
      [dateKey]
    );
  }
  const unsent = activeRes.results.filter((sub) =>
    shouldSendDigestToSubscriber({
      cadence: sub.cadence,
      dateKey,
      lastSentDate: sub.last_sent_date,
    })
  );

  if (unsent.length === 0) {
    console.log(
      `📬 邮件日报检查完成（今日 ${dateKey} 无待发送的活跃已确认订阅者）。`
    );
    return;
  }

  const pending =
    unsent.length > remainingDigestCap
      ? [...unsent]
          .sort((a, b) => {
            const aDate = a.last_sent_date ?? "";
            const bDate = b.last_sent_date ?? "";
            if (aDate !== bDate) return aDate.localeCompare(bDate);
            return (a.created_at ?? "").localeCompare(b.created_at ?? "");
          })
          .slice(0, remainingDigestCap)
      : unsent;

  if (unsent.length > remainingDigestCap) {
    console.warn(
      `⚠️ 待发订阅者 ${unsent.length} 人已超过今日剩余群发安全额度 (${remainingDigestCap}/${effectiveCap} 封，为确认信预留 ${RESEND_FREE_DAILY_CAP - effectiveCap} 封缓冲)，本轮按最早未发日期公平轮发 ${pending.length} 封。`
    );
  }

  const topDailyItems = [...allItems]
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
  const revenueItems = allItems
    .filter((it) => it.category === "revenue" || it.metricType === "revenue")
    .sort((a, b) => b.score - a.score);
  const topWeeklyItems =
    revenueItems.length >= 3
      ? [
          ...revenueItems.slice(0, 5),
          ...topDailyItems.filter(
            (d) => !revenueItems.slice(0, 5).some((r) => r.id === d.id)
          ),
        ].slice(0, 5)
      : topDailyItems;
  const fromAddress = getFromAddress(params.env);
  let sentCount = 0;

  console.log(
    `📬 开始通过 Resend Batch API 向 ${pending.length} 位活跃订阅者发送 ${dateKey} 日报（每批最多 ${batchSize} 封）...`
  );

  for (let offset = 0; offset < pending.length; offset += batchSize) {
    const chunk = pending.slice(offset, offset + batchSize);
    const batchPayload: ResendEmailPayload[] = chunk.map((sub) => {
      const subLocale: Locale = isValidLocale(sub.locale) ? sub.locale : "en";
      const subCadence = normalizeNewsletterCadence(sub.cadence, "daily");
      const mail = buildDigestContent({
        locale: subLocale,
        dateKey,
        totalCount: allItems.length,
        topItems: subCadence === "weekly" ? topWeeklyItems : topDailyItems,
        summaryZh: summaryNote,
        summaryTranslations,
        unsubscribeToken: sub.unsubscribe_token,
        latestWeeklyReportKey: params.latestWeeklyReportKey,
        env: params.env,
      });

      return {
        from: fromAddress,
        to: [sub.email],
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        headers: {
          "List-Unsubscribe": `<${mail.unsubscribeUrl}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
      };
    });

    const ok = await sendResendBatchEmails(batchPayload, {
      env: params.env,
      fetchImpl: params.fetchImpl,
    });
    if (ok) {
      sentCount += chunk.length;
      // Sub-chunk strictly <= 80 IDs (1 + 80 = 81 <= 100 D1 bound param cap) and
      // preserve `updated_at` so shared-NAT teammates never hit false-positive subscribe 429s.
      const UPDATE_ID_CHUNK = 80;
      for (let i = 0; i < chunk.length; i += UPDATE_ID_CHUNK) {
        const idSlice = chunk.slice(i, i + UPDATE_ID_CHUNK).map((s) => s.id);
        const idPlaceholders = idSlice.map((_, idx) => `?${idx + 2}`).join(", ");
        await d1.run(
          `UPDATE newsletter_subscribers
           SET last_sent_date = ?1
           WHERE id IN (${idPlaceholders})`,
          [dateKey, ...idSlice]
        );
      }
    }

    if (offset + batchSize < pending.length && rateLimitDelayMs > 0) {
      await sleep(rateLimitDelayMs);
    }
  }

  console.log(
    `✅ 每日邮件日报发送完成（成功 ${sentCount}/${pending.length} 封）。`
  );
}
