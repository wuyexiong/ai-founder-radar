import { getSiteUrl, HTML_LANG_MAP, type Locale } from "@/i18n/config";
import type { WorkerEnv } from "@/worker/types";
import { escapeHtml, htmlNoStoreResponse } from "./shared";

export type ConfirmOutcome = "confirmed" | "invalid_or_expired" | "server_error";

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

export function renderConfirmOutcomeResponse(
  locale: Locale,
  outcome: ConfirmOutcome,
  env?: WorkerEnv
): Response {
  const copy =
    CONFIRM_PAGE_COPY[locale]?.[outcome] ?? CONFIRM_PAGE_COPY.en[outcome];
  const homeUrl = `${getSiteUrl(env)}/${locale}`;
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

  return htmlNoStoreResponse(html, status);
}

export function renderUnsubResultHtml(
  locale: Locale,
  ok: boolean,
  env?: WorkerEnv
): string {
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
}

export function renderUnsubPromptHtml(
  locale: Locale,
  token: string,
  env?: WorkerEnv
): string {
  const copy = UNSUB_COPY[locale] ?? UNSUB_COPY.en;
  const homeUrl = `${getSiteUrl(env)}/${locale}`;
  const htmlLang = HTML_LANG_MAP[locale] ?? "en";
  const formAction = `/api/newsletter/unsubscribe?token=${encodeURIComponent(token)}`;

  return `<!DOCTYPE html>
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
}
