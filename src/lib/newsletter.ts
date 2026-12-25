import { type D1Executor, isWorkersRuntime, resolveEnvString } from "@/db/d1";
import { getSiteUrl, isValidLocale, type Locale } from "@/i18n/config";
import { createBoundedIpRateLimiter } from "@/lib/rate-limit";
import { toSafeHttpUrl } from "@/lib/utils";
import {
  deriveTraditionalFieldsLight,
  toTraditionalTwLight,
} from "@/lib/zh-tw-light";
import type {
  LocalizedSignalFields,
  SignalItem,
  SummaryTranslations,
} from "@/types/signal";

const EMAIL_RE =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

const DEFAULT_FROM = "AI Founder Radar <digest@radar.aibuildon.com>";

export const RESEND_BATCH_SIZE = 80;
export const RESEND_FREE_DAILY_CAP = 100;
export const DEFAULT_DAILY_DIGEST_CAP = 80;
export const MAX_DAILY_CONFIRM_EMAILS = 20;
export const CONFIRM_RESEND_COOLDOWN_MS = 15 * 60 * 1000;
export const CONFIRM_TOKEN_TTL_MS = 48 * 60 * 60 * 1000;
export const SUBSCRIBE_RATE_WINDOW_MS = 10 * 60 * 1000;
export const SUBSCRIBE_MAX_ATTEMPTS_PER_WINDOW = 6;

export type NewsletterCadence = "daily" | "weekly";

export function normalizeNewsletterCadence(
  raw: unknown,
  fallback: NewsletterCadence = "daily"
): NewsletterCadence {
  if (typeof raw !== "string") return fallback;
  const lowered = raw.trim().toLowerCase();
  if (lowered === "weekly") return "weekly";
  if (lowered === "daily") return "daily";
  return fallback;
}

/**
 * Determines whether a subscriber should receive a digest for `dateKey` (`YYYY-MM-DD`).
 * - `daily`: sent on any day where `lastSentDate !== dateKey`.
 * - `weekly`: sent at most once every 6 days, targeting Mondays (UTC day 1) or catching up
 *   when `>= 7` days have elapsed since the previous weekly issue.
 */
export function shouldSendDigestToSubscriber(params: {
  cadence?: string | null;
  dateKey: string;
  lastSentDate?: string | null;
}): boolean {
  const { dateKey, lastSentDate } = params;
  if (lastSentDate && lastSentDate === dateKey) return false;

  const cadence = normalizeNewsletterCadence(params.cadence, "daily");
  if (cadence === "daily") return true;

  const targetMs = Date.parse(`${dateKey}T00:00:00Z`);
  if (Number.isNaN(targetMs)) return false;

  if (lastSentDate && /^\d{4}-\d{2}-\d{2}$/.test(lastSentDate)) {
    const lastMs = Date.parse(`${lastSentDate}T00:00:00Z`);
    if (!Number.isNaN(lastMs)) {
      const daysSinceLast = Math.floor((targetMs - lastMs) / 86_400_000);
      if (daysSinceLast < 6) return false;
      if (daysSinceLast >= 7) return true;
    }
  }

  return new Date(targetMs).getUTCDay() === 1;
}

const subscribeIpLimiter = createBoundedIpRateLimiter({
  windowMs: SUBSCRIBE_RATE_WINDOW_MS,
  maxRequests: SUBSCRIBE_MAX_ATTEMPTS_PER_WINDOW,
  maxEntries: 2000,
});
const textEncoder = new TextEncoder();

export function resetSubscribeRateLimitForTests(): void {
  subscribeIpLimiter.reset();
}

export function checkMemoryIpRateLimit(bucketKey: string): boolean {
  return subscribeIpLimiter.check(bucketKey);
}

export function normalizeAndValidateEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length < 5 || trimmed.length > 254) return null;
  if (/[\r\n\0]/.test(trimmed)) return null;
  if (!EMAIL_RE.test(trimmed)) return null;
  const domainPart = trimmed.split("@")[1] ?? "";
  if (!domainPart.includes(".") || domainPart.endsWith(".")) return null;
  return trimmed;
}

export function extractTrustedClientIp(headers: Headers): string {
  const cfIp = headers.get("cf-connecting-ip")?.split(",")[0]?.trim();
  if (cfIp && cfIp.length <= 128) {
    return cfIp;
  }
  // In Cloudflare Workers (`workerd`), only trust Cloudflare's edge-injected `cf-connecting-ip`
  // so attackers cannot bypass IP rate limits by spoofing `x-forwarded-for`.
  if (isWorkersRuntime()) {
    return "unknown";
  }
  const candidates = [
    headers.get("x-vercel-forwarded-for"),
    headers.get("x-real-ip"),
    headers.get("x-forwarded-for"),
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    const first = raw.split(",")[0]?.trim();
    if (first && first.length <= 128) {
      return first;
    }
  }
  return "unknown";
}

/**
 * Normalizes client IPs for rate limiting so standard IPv6 `/64` allocations
 * cannot evade memory/D1 buckets or trigger FIFO eviction by rotating interface IDs.
 */
export function normalizeClientIpForRateLimit(
  rawIp: string | undefined | null
): string {
  if (!rawIp) return "unknown";
  let cleaned = rawIp.trim().toLowerCase();
  if (!cleaned || cleaned === "unknown") return "unknown";

  const zoneIdx = cleaned.indexOf("%");
  if (zoneIdx >= 0) {
    cleaned = cleaned.slice(0, zoneIdx);
  }
  if (cleaned.startsWith("[") && cleaned.endsWith("]")) {
    cleaned = cleaned.slice(1, -1);
  }
  if (!cleaned.includes(":")) {
    return cleaned;
  }

  // Unwrap IPv4-mapped IPv6 (`::ffff:203.0.113.5`)
  if (cleaned.startsWith("::ffff:") && cleaned.slice(7).includes(".")) {
    return cleaned.slice(7);
  }

  const doubleColonParts = cleaned.split("::");
  if (doubleColonParts.length > 2) {
    return cleaned;
  }

  const parseGroups = (part: string): string[] | null => {
    if (!part) return [];
    const groups: string[] = [];
    for (const seg of part.split(":")) {
      if (!seg) return null;
      if (seg.includes(".")) {
        const octets = seg.split(".").map((n) => Number.parseInt(n, 10));
        if (
          octets.length !== 4 ||
          octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)
        ) {
          return null;
        }
        groups.push(
          ((octets[0]! << 8) | octets[1]!).toString(16),
          ((octets[2]! << 8) | octets[3]!).toString(16)
        );
      } else if (/^[0-9a-f]{1,4}$/.test(seg)) {
        groups.push(Number.parseInt(seg, 16).toString(16));
      } else {
        return null;
      }
    }
    return groups;
  };

  const left = parseGroups(doubleColonParts[0]!);
  if (!left) return cleaned;

  let fullGroups: string[];
  if (doubleColonParts.length === 2) {
    const right = parseGroups(doubleColonParts[1]!);
    if (!right || left.length + right.length > 8) return cleaned;
    const zeros = Array.from(
      { length: 8 - left.length - right.length },
      () => "0"
    );
    fullGroups = [...left, ...zeros, ...right];
  } else {
    if (left.length !== 8) return cleaned;
    fullGroups = left;
  }

  // Collapse IPv4-mapped expanded form `0:0:0:0:0:ffff:xxxx:yyyy`
  if (
    fullGroups[0] === "0" &&
    fullGroups[1] === "0" &&
    fullGroups[2] === "0" &&
    fullGroups[3] === "0" &&
    fullGroups[4] === "0" &&
    fullGroups[5] === "ffff"
  ) {
    const hi = Number.parseInt(fullGroups[6]!, 16);
    const lo = Number.parseInt(fullGroups[7]!, 16);
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }

  return `${fullGroups.slice(0, 4).join(":")}::/64`;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

export function generateRandomHexToken(byteLength = 24): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

/**
 * Pure Web Crypto SHA-256 salted IP hash (zero `node:crypto` / `Buffer` dependencies).
 */
export async function hashClientIp(
  ip: string | undefined | null,
  env?: Record<string, unknown> | null
): Promise<string | null> {
  if (!ip) return null;
  const normalized = normalizeClientIpForRateLimit(ip);
  if (!normalized || normalized === "unknown") return null;
  const salt =
    resolveEnvString(env, "REVALIDATE_SECRET") ||
    resolveEnvString(env, "RESEND_API_KEY") ||
    "afr-default-ip-salt";
  const digest = await crypto.subtle.digest(
    "SHA-256",
    textEncoder.encode(`afr-nl-ip-v1:${salt}:${normalized}`)
  );
  return bytesToHex(new Uint8Array(digest)).slice(0, 32);
}

export function hasResendConfigured(
  env?: Record<string, unknown> | null
): boolean {
  const key = resolveEnvString(env, "RESEND_API_KEY");
  return Boolean(key && key.startsWith("re_"));
}

function getFromAddress(env?: Record<string, unknown> | null): string {
  return resolveEnvString(env, "RESEND_FROM_EMAIL") || DEFAULT_FROM;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildUnsubscribeUrl(
  token: string,
  env?: Record<string, unknown> | null
): string {
  return `${getSiteUrl(env)}/api/newsletter/unsubscribe?token=${encodeURIComponent(token)}`;
}

export function buildConfirmUrl(
  token: string,
  env?: Record<string, unknown> | null
): string {
  return `${getSiteUrl(env)}/api/newsletter/confirm?token=${encodeURIComponent(token)}`;
}

interface ResendEmailPayload {
  from: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
}

async function sendResendEmail(params: {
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

async function sendResendBatchEmails(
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

const CONFIRM_EMAIL_COPY: Record<
  Locale,
  {
    subject: string;
    heading: string;
    intro: string;
    cta: string;
    ignoreNote: string;
    unsubText: string;
  }
> = {
  en: {
    subject: "Confirm your subscription — AI Founder Radar",
    heading: "Confirm your email to activate the daily digest",
    intro:
      "Click the button below within 48 hours to confirm your email and receive the daily Top 5 verified Micro-SaaS launches, real MRR breakdowns, and high-intent user pain points.",
    cta: "Confirm Subscription →",
    ignoreNote:
      "If you did not request this subscription, simply ignore this email — you will never receive further messages without confirming.",
    unsubText: "One-click unsubscribe",
  },
  zh: {
    subject: "请确认订阅 AI Founder Radar — 每日 5 分钟出海搞钱日报",
    heading: "点击下方按钮，激活每日精选日报",
    intro:
      "收到你的日报订阅请求。请在 48 小时内点击下方按钮确认邮箱归属，激活每日美西 23:30（北京时间 14:30/15:30）更新后的 Top 5 海外新产品、真实 MRR 营收拆解与高付费意愿痛点推送。",
    cta: "确认激活日报订阅 →",
    ignoreNote:
      "如果这不是你本人的操作，请直接忽略此邮件——未点击确认前我们绝不会向你发送任何日报。",
    unsubText: "一键退订",
  },
  "zh-TW": {
    subject: "請確認訂閱 AI Founder Radar — 每日 5 分鐘出海變現日報",
    heading: "點擊下方按鈕，啟用每日精選日報",
    intro:
      "收到你的日報訂閱請求。請於 48 小時內點擊下方按鈕確認信箱歸屬，啟用每日美西 23:30（台北時間 14:30/15:30）更新後的 Top 5 海外新產品、真實 MRR 營收拆解與痛點推送。",
    cta: "確認啟用日報訂閱 →",
    ignoreNote:
      "若非你本人操作，請直接忽略此信件——未點擊確認前我們絕不會向你發送任何日報。",
    unsubText: "取消訂閱",
  },
  ja: {
    subject: "【要確認】AI Founder Radar 日刊メルマガの購読確認",
    heading: "下のボタンをクリックして日刊ダイジェスト配信を有効化してください",
    intro:
      "AI Founder Radar への購読リクエストを受け付けました。48時間以内に下のボタンをクリックしてメールアドレスを確認し、毎日 23:30 PT（日本時間 15:30/16:30）更新後の海外Micro-SaaS・リアルMRR事例 Top 5 の日刊配信を開始してください。",
    cta: "購読を確認して有効化する →",
    ignoreNote:
      "お心当たりがない場合はこのまま破棄してください。確認リンクをクリックしない限りメールは配信されません。",
    unsubText: "配信停止",
  },
};

const CONFIRM_EMAIL_WEEKLY_COPY: Record<
  Locale,
  {
    subject: string;
    heading: string;
    intro: string;
    cta: string;
    ignoreNote: string;
    unsubText: string;
  }
> = {
  en: {
    subject: "Confirm your Weekly $MRR Digest — AI Founder Radar",
    heading: "Confirm your email to activate the Weekly $MRR Digest",
    intro:
      "Click the button below within 48 hours to confirm your email. Every Monday we'll send one concise digest featuring the verified Micro-SaaS MRR leaderboard and top solo-founder teardowns.",
    cta: "Confirm Weekly Subscription →",
    ignoreNote:
      "If you did not request this subscription, simply ignore this email — you will never receive further messages without confirming.",
    unsubText: "One-click unsubscribe",
  },
  zh: {
    subject: "请确认订阅 AI Founder Radar — 每周已验证 $MRR 营收周榜",
    heading: "点击下方按钮，激活每周营收精选周报",
    intro:
      "收到你的周报订阅请求。请在 48 小时内点击下方按钮确认邮箱归属——每周一仅发一封，为你汇总当周已验证 $MRR 榜单与高分深度商业拆解。",
    cta: "确认激活每周周榜订阅 →",
    ignoreNote:
      "如果这不是你本人的操作，请直接忽略此邮件——未点击确认前我们绝不会向你发送任何邮件。",
    unsubText: "一键退订",
  },
  "zh-TW": {
    subject: "請確認訂閱 AI Founder Radar — 每週已驗證 $MRR 營收週榜",
    heading: "點擊下方按鈕，啟用每週營收精選週報",
    intro:
      "收到你的週報訂閱請求。請於 48 小時內點擊下方按鈕確認信箱歸屬——每週一僅寄一封，為你彙整當週已驗證 $MRR 榜單與高分深度商業拆解。",
    cta: "確認啟用每週週榜訂閱 →",
    ignoreNote:
      "若非你本人操作，請直接忽略此信件——未點擊確認前我們絕不會向你發送任何信件。",
    unsubText: "取消訂閱",
  },
  ja: {
    subject: "【要確認】AI Founder Radar 週次リアルMRRまとめの購読確認",
    heading: "下のボタンをクリックして週次MRRまとめを有効化してください",
    intro:
      "週次ダイジェストの購読リクエストを受け付けました。48時間以内に下のボタンでメールアドレスを確認すると、毎週月曜日に検証済みリアルMRRランキングと厳選ケースをお届けします。",
    cta: "週次購読を確認して有効化する →",
    ignoreNote:
      "お心当たりがない場合はこのまま破棄してください。確認リンクをクリックしない限りメールは配信されません。",
    unsubText: "配信停止",
  },
};

export async function sendConfirmationEmail(params: {
  email: string;
  locale: Locale;
  cadence?: NewsletterCadence;
  confirmToken: string;
  unsubscribeToken: string;
  env?: Record<string, unknown> | null;
  fetchImpl?: typeof globalThis.fetch;
}): Promise<boolean> {
  if (!hasResendConfigured(params.env)) return false;

  const cadence = normalizeNewsletterCadence(params.cadence, "daily");
  const copyTable =
    cadence === "weekly" ? CONFIRM_EMAIL_WEEKLY_COPY : CONFIRM_EMAIL_COPY;
  const copy = copyTable[params.locale] ?? copyTable.en;
  const confirmUrl = buildConfirmUrl(params.confirmToken, params.env);

  // Never include an unsubscribe link or `List-Unsubscribe` header inside the initial
  // Double Opt-In confirmation email: enterprise mail security gateways pre-fetching links
  // would otherwise hit `/api/newsletter/unsubscribe` before the user reads the email.
  const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px 16px;background:#F8FAFC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0F172A;">
  <div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:12px;padding:28px;">
    <div style="font-size:13px;font-weight:700;color:#2563EB;letter-spacing:0.02em;margin-bottom:8px;">AI FOUNDER RADAR</div>
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.4;color:#0F172A;">${escapeHtml(copy.heading)}</h1>
    <p style="margin:0 0 22px;font-size:14px;line-height:1.65;color:#334155;">${escapeHtml(copy.intro)}</p>
    <a href="${escapeHtml(confirmUrl)}" style="display:inline-block;background:#2563EB;color:#FFFFFF;text-decoration:none;font-size:13.5px;font-weight:600;padding:11px 20px;border-radius:8px;">${escapeHtml(copy.cta)}</a>
    <p style="margin:20px 0 0;font-size:12.5px;line-height:1.6;color:#64748B;">${escapeHtml(copy.ignoreNote)}</p>
  </div>
</body>
</html>`;

  const text = `${copy.heading}\n\n${copy.intro}\n\n${copy.cta}: ${confirmUrl}\n\n${copy.ignoreNote}`;

  return sendResendEmail({
    to: params.email,
    subject: copy.subject,
    html,
    text,
    env: params.env,
    fetchImpl: params.fetchImpl,
  });
}

const WELCOME_COPY: Record<
  Locale,
  {
    subject: string;
    heading: string;
    intro: string;
    cta: string;
    unsubText: string;
  }
> = {
  en: {
    subject: "Welcome to AI Founder Radar — Daily 5-Min Indie & MRR Digest",
    heading: "You're on the AI Founder Radar list!",
    intro:
      "Every day right after our 23:30 US Pacific sync (14:30 PDT / 15:30 PST UTC+8), you'll receive the Top 5 verified Micro-SaaS launches, real MRR breakdowns, and high-intent user pain points.",
    cta: "Read Today's Radar →",
    unsubText: "One-click unsubscribe",
  },
  zh: {
    subject: "欢迎订阅 AI Founder Radar — 每日 5 分钟出海搞钱与 MRR 灵感日报",
    heading: "订阅成功！欢迎加入 AI Founder Radar",
    intro:
      "每天美西 23:30（北京时间 14:30/15:30）全量更新完成后，我们将为你精选推送 5 条经过交叉验证的海外新产品、真实 MRR 营收拆解与高付费意愿痛点灵感。",
    cta: "立即查看今日精选看板 →",
    unsubText: "一键退订日报",
  },
  "zh-TW": {
    subject: "歡迎訂閱 AI Founder Radar — 每日 5 分鐘出海變現與 MRR 靈感日報",
    heading: "訂閱成功！歡迎加入 AI Founder Radar",
    intro:
      "每天美西 23:30（台北時間 14:30/15:30）全量更新完成後，我們將為你精選推送 5 則經過驗證的海外新產品、真實 MRR 營收拆解與高付費意願痛點靈感。",
    cta: "立即查看今日精選看板 →",
    unsubText: "一鍵取消訂閱",
  },
  ja: {
    subject: "AI Founder Radar ご購読ありがとうございます — 毎日5分の海外SaaS・MRRダイジェスト",
    heading: "ご登録ありがとうございます！",
    intro:
      "毎日米国太平洋時間 23:30 PT（日本時間 15:30/16:30）の全量更新後に、厳選された海外Micro-SaaSの最新ローンチ、リアルなMRR収益事例、ユーザーの課題シグナル Top 5 をお届けします。",
    cta: "本日のレーダーを見る →",
    unsubText: "配信停止はこちら",
  },
};

export async function sendWelcomeEmail(params: {
  email: string;
  locale: Locale;
  unsubscribeToken: string;
  env?: Record<string, unknown> | null;
  fetchImpl?: typeof globalThis.fetch;
}): Promise<boolean> {
  if (!hasResendConfigured(params.env)) return false;

  const copy = WELCOME_COPY[params.locale] ?? WELCOME_COPY.en;
  const siteUrl = getSiteUrl(params.env);
  const boardUrl = `${siteUrl}/${params.locale}`;
  const unsubUrl = buildUnsubscribeUrl(params.unsubscribeToken, params.env);

  const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px 16px;background:#F8FAFC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0F172A;">
  <div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:12px;padding:28px;">
    <div style="font-size:13px;font-weight:700;color:#2563EB;letter-spacing:0.02em;margin-bottom:8px;">AI FOUNDER RADAR</div>
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.4;color:#0F172A;">${escapeHtml(copy.heading)}</h1>
    <p style="margin:0 0 22px;font-size:14px;line-height:1.65;color:#334155;">${escapeHtml(copy.intro)}</p>
    <a href="${escapeHtml(boardUrl)}" style="display:inline-block;background:#0F172A;color:#FFFFFF;text-decoration:none;font-size:13px;font-weight:600;padding:10px 18px;border-radius:8px;">${escapeHtml(copy.cta)}</a>
    <hr style="border:none;border-top:1px solid #E2E8F0;margin:26px 0 14px;" />
    <div style="font-size:12px;color:#94A3B8;">
      AI Founder Radar · <a href="${escapeHtml(unsubUrl)}" style="color:#64748B;text-decoration:underline;">${escapeHtml(copy.unsubText)}</a>
    </div>
  </div>
</body>
</html>`;

  const text = `${copy.heading}\n\n${copy.intro}\n\n${copy.cta}: ${boardUrl}\n\n---\n${copy.unsubText}: ${unsubUrl}`;

  return sendResendEmail({
    to: params.email,
    subject: copy.subject,
    html,
    text,
    unsubscribeUrl: unsubUrl,
    env: params.env,
    fetchImpl: params.fetchImpl,
  });
}

const DIGEST_EN_CJK_RE =
  /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;

function localizeCardForDigest(
  item: SignalItem,
  locale: Locale
): LocalizedSignalFields {
  const base: LocalizedSignalFields = {
    title: item.titleZh || item.title,
    whatItIs: item.whatItIs,
    businessSignal: item.businessSignal,
    indieTakeaway: item.indieTakeaway,
    metricsBadge: item.metricsBadge,
    tags: item.tags,
  };

  if (locale === "zh") return base;
  if (locale === "zh-TW") {
    return item.translations?.["zh-TW"] ?? deriveTraditionalFieldsLight(base);
  }
  if (locale === "en") {
    const en = item.translations?.en;
    const rawTitle = en?.title || item.titleOrig || "Verified Indie Signal";
    const safeTitle = DIGEST_EN_CJK_RE.test(rawTitle)
      ? `${item.sourcePlatform.toUpperCase()} Commercial Signal (${item.dateKey})`
      : rawTitle;
    const rawBadge = en?.metricsBadge || item.metricsBadge || "";
    const safeBadge =
      rawBadge && !DIGEST_EN_CJK_RE.test(rawBadge)
        ? rawBadge
        : `Score ${item.score.toFixed(1)}`;
    const safeWhat =
      en?.whatItIs && !DIGEST_EN_CJK_RE.test(en.whatItIs)
        ? en.whatItIs
        : `${safeTitle} curated from ${item.sourcePlatform}.`;
    const safeBiz =
      en?.businessSignal && !DIGEST_EN_CJK_RE.test(en.businessSignal)
        ? en.businessSignal
        : `Verified commercial signal (${safeBadge}).`;
    const safePlaybook =
      en?.indieTakeaway && !DIGEST_EN_CJK_RE.test(en.indieTakeaway)
        ? en.indieTakeaway
        : "Review product positioning, pricing model, and distribution wedge on the detail page.";
    const safeTags = (en?.tags ?? item.tags).filter(
      (t) => !DIGEST_EN_CJK_RE.test(t)
    );
    return {
      title: safeTitle,
      whatItIs: safeWhat,
      businessSignal: safeBiz,
      indieTakeaway: safePlaybook,
      metricsBadge: safeBadge,
      tags: safeTags,
    };
  }
  return (
    item.translations?.ja ?? {
      ...base,
      title: item.titleOrig || item.titleZh || item.title,
    }
  );
}

function localizeSummaryForDigest(
  summaryZh: string,
  translations: SummaryTranslations | undefined,
  locale: Locale,
  totalCount: number
): string {
  if (locale === "zh") return summaryZh;
  if (locale === "zh-TW") {
    return translations?.["zh-TW"] || toTraditionalTwLight(summaryZh);
  }
  if (locale === "en") {
    return (
      translations?.en ||
      `Curated ${totalCount} verified Micro-SaaS launches, real MRR case studies, and high-intent user pain points.`
    );
  }
  return (
    translations?.ja ||
    `本日は海外の最新プロダクト、リアルなMRR収益事例、ユーザーの課題シグナルから厳選した ${totalCount} 件をお届けします。`
  );
}

const DIGEST_LABELS: Record<
  Locale,
  {
    subject: (date: string, topTitle: string) => string;
    heading: (date: string) => string;
    whatLabel: string;
    moneyLabel: string;
    playbookLabel: string;
    sourceLink: string;
    viewAllCta: (count: number) => string;
    unsubText: string;
  }
> = {
  en: {
    subject: (date, topTitle) => `⚡ [${date}] ${topTitle} | AI Founder Radar`,
    heading: (date) => `${date} · Top 5 Indie & MRR Signals`,
    whatLabel: "📌 What it is:",
    moneyLabel: "💵 Monetization:",
    playbookLabel: "💡 Indie Playbook:",
    sourceLink: "Original post ↗",
    viewAllCta: (count) => `View all ${count} signals on Web →`,
    unsubText: "Unsubscribe",
  },
  zh: {
    subject: (date, topTitle) => `⚡ [${date} 日报] ${topTitle} | AI Founder Radar`,
    heading: (date) => `${date} · 每日出海搞钱精选 Top 5`,
    whatLabel: "📌 是什么：",
    moneyLabel: "💵 怎么赚：",
    playbookLabel: "💡 抄作业：",
    sourceLink: "看原帖 ↗",
    viewAllCta: (count) => `前往网页端刷完今日全部 ${count} 条信号 →`,
    unsubText: "一键退订",
  },
  "zh-TW": {
    subject: (date, topTitle) => `⚡ [${date} 日報] ${topTitle} | AI Founder Radar`,
    heading: (date) => `${date} · 每日出海變現精選 Top 5`,
    whatLabel: "📌 是什麼：",
    moneyLabel: "💵 怎麼賺：",
    playbookLabel: "💡 抄作業：",
    sourceLink: "看原帖 ↗",
    viewAllCta: (count) => `前往網頁版看今日全部 ${count} 則信號 →`,
    unsubText: "取消訂閱",
  },
  ja: {
    subject: (date, topTitle) => `⚡ [${date}] ${topTitle} | AI Founder Radar`,
    heading: (date) => `${date} · 本日の厳選ビジネスシグナル Top 5`,
    whatLabel: "📌 概要：",
    moneyLabel: "💵 収益モデル：",
    playbookLabel: "💡 個人開発のヒント：",
    sourceLink: "元記事 ↗",
    viewAllCta: (count) => `Web版で本日の全 ${count} 件を見る →`,
    unsubText: "配信停止",
  },
};

export function buildDigestContent(params: {
  locale: Locale;
  dateKey: string;
  totalCount: number;
  topItems: SignalItem[];
  summaryZh: string;
  summaryTranslations?: SummaryTranslations;
  unsubscribeToken: string;
  latestWeeklyReportKey?: string | null;
  env?: Record<string, unknown> | null;
}) {
  const { locale, dateKey, totalCount, topItems } = params;
  const labels = DIGEST_LABELS[locale] ?? DIGEST_LABELS.en;
  const siteUrl = getSiteUrl(params.env);
  const archiveUrl = `${siteUrl}/${locale}/daily/${dateKey}?utm_source=daily_digest&utm_medium=email`;
  const weeklyReportUrl = params.latestWeeklyReportKey
    ? `${siteUrl}/${locale}/reports/weekly-revenue/${encodeURIComponent(params.latestWeeklyReportKey)}?utm_source=daily_digest&utm_medium=email`
    : null;
  const weeklyReportBannerLabel = params.latestWeeklyReportKey
    ? locale === "zh"
      ? `📊 本周真实收入榜（${params.latestWeeklyReportKey}）已出炉 · 查看独立开发 MRR 排行 →`
      : locale === "zh-TW"
        ? `📊 本週真實收入榜（${params.latestWeeklyReportKey}）已出爐 · 查看獨立開發 MRR 排行 →`
        : locale === "ja"
          ? `📊 週間実収益ランキング（${params.latestWeeklyReportKey}）公開 · 個人開発 MRR 一覧を見る →`
          : `📊 New Weekly Verified Revenue Report (${params.latestWeeklyReportKey}) is live · Explore the Indie MRR Leaderboard →`
    : null;
  const weeklyReportBannerHtml =
    weeklyReportUrl && weeklyReportBannerLabel
      ? `<div style="margin:0 0 16px;padding:12px 14px;border-radius:10px;border:1px solid #A7F3D0;background:#ECFDF5;font-size:13px;font-weight:600;"><a href="${escapeHtml(weeklyReportUrl)}" style="color:#065F46;text-decoration:none;">${escapeHtml(weeklyReportBannerLabel)}</a></div>`
      : "";
  const unsubUrl = buildUnsubscribeUrl(params.unsubscribeToken, params.env);
  const localizedCards = topItems.map((item) => ({
    raw: item,
    loc: localizeCardForDigest(item, locale),
  }));

  const summary = localizeSummaryForDigest(
    params.summaryZh,
    params.summaryTranslations,
    locale,
    totalCount
  );
  const leadTitle = localizedCards[0]?.loc.title ?? "Daily Signals";
  const subject = labels.subject(dateKey, leadTitle);

  const cardsHtml = localizedCards
    .map(({ raw, loc }, idx) => {
      const safeSource = toSafeHttpUrl(raw.sourceUrl);
      const sourceHref = safeSource === "#" ? archiveUrl : safeSource;
      const badge = loc.metricsBadge || raw.metricsBadge;
      return `
      <div style="margin-bottom:16px;padding:16px;border:1px solid #E2E8F0;border-radius:10px;background:#FFFFFF;">
        <div style="font-size:12px;color:#059669;font-weight:700;margin-bottom:4px;">#${idx + 1} · ${escapeHtml(badge)} · Score ${raw.score.toFixed(1)}</div>
        <div style="font-size:16px;font-weight:700;color:#0F172A;line-height:1.4;margin-bottom:10px;">${escapeHtml(loc.title)}</div>
        <div style="background:#F8FAFC;border-left:3px solid #2563EB;padding:10px 12px;border-radius:6px;font-size:13px;line-height:1.6;color:#334155;">
          <div style="margin-bottom:4px;"><strong>${escapeHtml(labels.whatLabel)}</strong> ${escapeHtml(loc.whatItIs)}</div>
          <div style="margin-bottom:4px;"><strong>${escapeHtml(labels.moneyLabel)}</strong> ${escapeHtml(loc.businessSignal)}</div>
          <div><strong>${escapeHtml(labels.playbookLabel)}</strong> ${escapeHtml(loc.indieTakeaway)}</div>
        </div>
        <div style="margin-top:10px;text-align:right;">
          <a href="${escapeHtml(sourceHref)}" style="font-size:12px;color:#2563EB;text-decoration:none;font-weight:600;">${escapeHtml(labels.sourceLink)}</a>
        </div>
      </div>`;
    })
    .join("");

  const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px 12px;background:#F8FAFC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0F172A;">
  <div style="max-width:600px;margin:0 auto;">
    <div style="margin-bottom:16px;">
      <div style="font-size:12px;font-weight:700;color:#2563EB;letter-spacing:0.03em;">AI FOUNDER RADAR</div>
      <h1 style="margin:4px 0 8px;font-size:20px;color:#0F172A;">${escapeHtml(labels.heading(dateKey))}</h1>
      <p style="margin:0;font-size:13px;line-height:1.6;color:#475569;">${escapeHtml(summary)}</p>
    </div>
    ${weeklyReportBannerHtml}
    ${cardsHtml}
    <div style="text-align:center;margin:22px 0;">
      <a href="${escapeHtml(archiveUrl)}" style="display:inline-block;background:#0F172A;color:#FFFFFF;text-decoration:none;font-size:13px;font-weight:600;padding:11px 20px;border-radius:8px;">${escapeHtml(labels.viewAllCta(totalCount))}</a>
    </div>
    <hr style="border:none;border-top:1px solid #E2E8F0;margin:20px 0 12px;" />
    <div style="text-align:center;font-size:12px;color:#94A3B8;">
      <a href="${escapeHtml(siteUrl)}" style="color:#64748B;text-decoration:none;">AI Founder Radar</a> ·
      <a href="${escapeHtml(unsubUrl)}" style="color:#64748B;text-decoration:underline;">${escapeHtml(labels.unsubText)}</a>
    </div>
  </div>
</body>
</html>`;

  const textLines = [
    labels.heading(dateKey),
    summary,
    ...(weeklyReportUrl && weeklyReportBannerLabel
      ? ["", `${weeklyReportBannerLabel}: ${weeklyReportUrl}`]
      : []),
    "",
    ...localizedCards.map(
      ({ raw, loc }, idx) =>
        `#${idx + 1} [${loc.metricsBadge}] ${loc.title}\n${labels.whatLabel} ${loc.whatItIs}\n${labels.moneyLabel} ${loc.businessSignal}\n${labels.playbookLabel} ${loc.indieTakeaway}\n${raw.sourceUrl}`
    ),
    "",
    `${labels.viewAllCta(totalCount)}: ${archiveUrl}`,
    `${labels.unsubText}: ${unsubUrl}`,
  ];

  return {
    subject,
    html,
    text: textLines.join("\n\n"),
    unsubscribeUrl: unsubUrl,
  };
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
    unsent.length > effectiveCap
      ? [...unsent]
          .sort((a, b) => {
            const aDate = a.last_sent_date ?? "";
            const bDate = b.last_sent_date ?? "";
            if (aDate !== bDate) return aDate.localeCompare(bDate);
            return (a.created_at ?? "").localeCompare(b.created_at ?? "");
          })
          .slice(0, effectiveCap)
      : unsent;

  if (unsent.length > effectiveCap) {
    console.warn(
      `⚠️ 待发订阅者 ${unsent.length} 人已超过每日群发安全上限 (${effectiveCap} 封，为确认信预留 ${RESEND_FREE_DAILY_CAP - effectiveCap} 封缓冲)，本轮按最早未发日期公平轮发 ${pending.length} 封。`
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
