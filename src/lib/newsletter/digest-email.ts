import { getSiteUrl, type Locale } from "@/i18n/config";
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
import { buildUnsubscribeUrl, escapeHtml } from "./types-and-tokens";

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
