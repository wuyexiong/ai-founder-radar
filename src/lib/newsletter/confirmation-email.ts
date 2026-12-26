import { getSiteUrl, type Locale } from "@/i18n/config";
import { hasResendConfigured, sendResendEmail } from "./resend-delivery";
import {
  buildConfirmUrl,
  buildUnsubscribeUrl,
  escapeHtml,
  type NewsletterCadence,
  normalizeNewsletterCadence,
} from "./types-and-tokens";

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
