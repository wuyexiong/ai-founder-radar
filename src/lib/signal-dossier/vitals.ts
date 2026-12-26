import type { Locale } from "@/i18n/config";
import {
  formatCompactUsd,
  type ParsedRevenueMetrics,
} from "@/lib/revenue-report";
import type {
  LocalizedSignalDossier,
  MvpEffortWindow,
  ProfitabilityStatus,
  SignalDossierMetrics,
  SignalDossierVitalCard,
  SignalItem,
} from "@/types/signal";
import { getFormFactorLabel, getProofTierLabel } from "./feasibility";
import {
  CJK_CHAR_RE,
  type UnitPricingInfo,
  type UserScaleSignal,
} from "./types";

export function buildFounderVitals(params: {
  locale: Locale;
  item: SignalItem;
  metrics: SignalDossierMetrics;
  content: LocalizedSignalDossier;
  parsedRev: ParsedRevenueMetrics;
  unitPricing: UnitPricingInfo;
  userScale: UserScaleSignal;
}): SignalDossierVitalCard[] {
  const { locale, item, metrics, parsedRev, unitPricing, userScale } = params;

  const proofLabel = getProofTierLabel(locale, item, parsedRev);
  const status = metrics.profitabilityStatus;

  // 1. Profitability card ("盈利了吗？")
  const profitHeadlineMap: Record<
    ProfitabilityStatus,
    Record<Locale, { text: string; tone: SignalDossierVitalCard["tone"] }>
  > = {
    verified_profitable: {
      zh: { text: "已验证持续盈利", tone: "emerald" },
      "zh-TW": { text: "已驗證持續獲利", tone: "emerald" },
      ja: { text: "収益化・黒字検証済み", tone: "emerald" },
      en: { text: "Verified Revenue / Profit", tone: "emerald" },
    },
    revenue_disclosed: {
      zh: { text: "已披露真实营收", tone: "emerald" },
      "zh-TW": { text: "已披露真實營收", tone: "emerald" },
      ja: { text: "実収益データを公開", tone: "emerald" },
      en: { text: "Revenue Disclosed", tone: "emerald" },
    },
    early_monetizing: {
      zh: { text: "已定价商业化中", tone: "amber" },
      "zh-TW": { text: "已定價商業化中", tone: "amber" },
      ja: { text: "有料課金モデル展開中", tone: "amber" },
      en: { text: "Monetizing (MRR Unstated)", tone: "amber" },
    },
    pre_revenue: {
      zh: { text: "暂未公开盈利数据", tone: "slate" },
      "zh-TW": { text: "暫未公開獲利數據", tone: "slate" },
      ja: { text: "収益データ未公開", tone: "slate" },
      en: { text: "Revenue Not Disclosed", tone: "slate" },
    },
    demand_only: {
      zh: { text: "待变现付费需求", tone: "blue" },
      "zh-TW": { text: "待變現付費需求", tone: "blue" },
      ja: { text: "未充足の有料ニーズ", tone: "blue" },
      en: { text: "Unmet Buyer Demand", tone: "blue" },
    },
  };

  const profitHeadline = profitHeadlineMap[status][locale];

  // 2. Revenue & Pricing card ("盈利数据怎么样？")
  let revHeadline = "";
  let revTone: SignalDossierVitalCard["tone"] = "slate";
  if (parsedRev.monthlyUsd !== null) {
    revHeadline = `${formatCompactUsd(parsedRev.monthlyUsd)} MRR`;
    revTone = "emerald";
  } else if (parsedRev.annualUsd !== null) {
    revHeadline = `${formatCompactUsd(parsedRev.annualUsd)} ARR`;
    revTone = "emerald";
  } else if (parsedRev.askingPriceUsd !== null) {
    revHeadline =
      locale === "zh"
        ? `挂牌 ${formatCompactUsd(parsedRev.askingPriceUsd)}`
        : locale === "zh-TW"
          ? `掛牌 ${formatCompactUsd(parsedRev.askingPriceUsd)}`
          : locale === "ja"
            ? `売却希望 ${formatCompactUsd(parsedRev.askingPriceUsd)}`
            : `Asking ${formatCompactUsd(parsedRev.askingPriceUsd)}`;
    revTone = "emerald";
  } else if (item.sourcePlatform === "appstore") {
    revHeadline =
      locale === "en" && CJK_CHAR_RE.test(item.metricsBadge)
        ? "Top Grossing IAP"
        : item.metricsBadge || "Top Grossing IAP";
    revTone = "emerald";
  } else if (metrics.pricingSummary || unitPricing.summary) {
    revHeadline = metrics.pricingSummary || unitPricing.summary || "";
    revTone = "amber";
  } else if (item.category === "pain_point") {
    revHeadline =
      locale === "zh"
        ? "甲方真实付费诉求"
        : locale === "zh-TW"
          ? "買家真實付費訴求"
          : locale === "ja"
            ? "導入予算・課金意欲あり"
            : "Validated WTP Signal";
    revTone = "blue";
  } else {
    revHeadline =
      locale === "zh"
        ? "未披露具体营收"
        : locale === "zh-TW"
          ? "未披露具體營收"
          : locale === "ja"
            ? "売上金額は未公表"
            : "Financials Undisclosed";
    revTone = "slate";
  }

  const revMetaChips: string[] = [];
  if (parsedRev.monthlyUsd !== null && parsedRev.annualUsd === null) {
    revMetaChips.push(`≈ ${formatCompactUsd(parsedRev.monthlyUsd * 12)}/yr`);
  } else if (parsedRev.annualUsd !== null && parsedRev.monthlyUsd === null) {
    revMetaChips.push(
      `≈ ${formatCompactUsd(Math.round(parsedRev.annualUsd / 12))}/mo`
    );
  }
  if (parsedRev.profitUsd !== null) {
    revMetaChips.push(
      locale === "zh"
        ? `净利 ${formatCompactUsd(parsedRev.profitUsd)}`
        : locale === "zh-TW"
          ? `淨利 ${formatCompactUsd(parsedRev.profitUsd)}`
          : locale === "ja"
            ? `利益 ${formatCompactUsd(parsedRev.profitUsd)}`
            : `Profit ${formatCompactUsd(parsedRev.profitUsd)}`
    );
  }
  if (unitPricing.profitMarginPct !== null) {
    revMetaChips.push(
      locale === "zh"
        ? `${unitPricing.profitMarginPct}% 净利率`
        : locale === "zh-TW"
          ? `${unitPricing.profitMarginPct}% 淨利率`
          : locale === "ja"
            ? `利益率 ${unitPricing.profitMarginPct}%`
            : `${unitPricing.profitMarginPct}% margin`
    );
  }
  if (
    parsedRev.askingPriceUsd !== null &&
    parsedRev.annualUsd !== null &&
    parsedRev.annualUsd > 0
  ) {
    const mult = (parsedRev.askingPriceUsd / parsedRev.annualUsd).toFixed(1);
    revMetaChips.push(`${mult}x ARR`);
  }
  const pricingChip = metrics.pricingSummary || unitPricing.summary;
  if (pricingChip && pricingChip !== revHeadline) {
    revMetaChips.push(pricingChip);
  }

  const compactProfitSub = [
    proofLabel,
    unitPricing.profitMarginPct !== null
      ? locale === "zh"
        ? `净利率 ${unitPricing.profitMarginPct}%`
        : locale === "zh-TW"
          ? `淨利率 ${unitPricing.profitMarginPct}%`
          : locale === "ja"
            ? `利益率 ${unitPricing.profitMarginPct}%`
            : `${unitPricing.profitMarginPct}% margin`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const compactRevSub =
    revMetaChips.length > 0
      ? revMetaChips.slice(0, 2).join(" · ")
      : item.sourcePlatform === "appstore"
        ? locale === "zh"
          ? "官方畅销榜内购验证，未公布美元额"
          : locale === "zh-TW"
            ? "官方暢銷榜內購驗證，未公布美元額"
            : locale === "ja"
              ? "公式売上ランキング検証（金額非公開）"
              : "App Store grossing proof (USD undisclosed)"
        : locale === "zh"
          ? "原帖未公开具体营收金额"
          : locale === "zh-TW"
            ? "原帖未公開具體營收金額"
            : locale === "ja"
              ? "元記事に売上金額の記載なし"
              : "Exact financials not disclosed";

  // 3. Users & Traction card ("用户数如何？")
  const rawCompactUsers =
    metrics.userScaleCompact &&
    (locale !== "en" || !CJK_CHAR_RE.test(metrics.userScaleCompact))
      ? metrics.userScaleCompact
      : null;

  let usersHeadline = "";
  let usersBadge: string | undefined;
  let usersTone: SignalDossierVitalCard["tone"] = "slate";

  if (rawCompactUsers) {
    usersHeadline = rawCompactUsers;
    usersTone = "blue";
  } else if (
    userScale.explicitCount &&
    (locale !== "en" || !CJK_CHAR_RE.test(userScale.explicitCount))
  ) {
    usersHeadline = userScale.explicitCount;
    usersTone = "blue";
  } else if (userScale.estimatedPayingUsers !== null) {
    const estStr = userScale.estimatedPayingUsers.toLocaleString("en-US");
    usersHeadline =
      locale === "zh"
        ? `约 ~${estStr} 付费客户`
        : locale === "zh-TW"
          ? `約 ~${estStr} 付費客戶`
          : locale === "ja"
            ? `推定 ~${estStr} 有料顧客`
            : `~${estStr} Est. Paying Users`;
    usersBadge =
      locale === "zh"
        ? "按 MRR÷客单价估算"
        : locale === "zh-TW"
          ? "按 MRR÷客單價估算"
          : locale === "ja"
            ? "MRR÷単価より推計"
            : "Derived from MRR ÷ ARPU";
    usersTone = "blue";
  } else if (userScale.engagementProxy) {
    const safeProxy =
      locale === "en" && CJK_CHAR_RE.test(userScale.engagementProxy)
        ? `${item.score.toFixed(1)}/10 Traction`
        : userScale.engagementProxy;
    usersHeadline = safeProxy;
    usersBadge =
      locale === "zh"
        ? "精确用户数未披露"
        : locale === "zh-TW"
          ? "精確用戶數未披露"
          : locale === "ja"
            ? "正確なユーザー数は非公開"
            : "Exact users undisclosed";
    usersTone = "amber";
  } else {
    usersHeadline =
      locale === "zh"
        ? "精确用户数未披露"
        : locale === "zh-TW"
          ? "精確用戶數未披露"
          : locale === "ja"
            ? "ユーザー数未公開"
            : "Users Not Disclosed";
    usersTone = "slate";
  }

  // 4. Tech Stack & Form Factor card ("技术栈如何？")
  const formFactor = getFormFactorLabel(locale, item);
  const confirmedTags = metrics.techStackConfirmed.slice(0, 4);
  const recommendedTags = metrics.techStackRecommended
    .filter(
      (t) =>
        !confirmedTags.some((c) => c.toLowerCase() === t.toLowerCase())
    )
    .slice(0, 4);

  const mvpWindowLabels: Record<MvpEffortWindow, Record<Locale, string>> = {
    "1-2w": {
      zh: "MVP 约 1~2 周",
      "zh-TW": "MVP 約 1~2 週",
      ja: "MVP目安 1〜2週間",
      en: "1-2w Solo MVP",
    },
    "2-4w": {
      zh: "MVP 约 2~4 周",
      "zh-TW": "MVP 約 2~4 週",
      ja: "MVP目安 2〜4週間",
      en: "2-4w Solo MVP",
    },
    "1-2m": {
      zh: "MVP 约 1~2 个月",
      "zh-TW": "MVP 約 1~2 個月",
      ja: "MVP目安 1〜2ヶ月",
      en: "1-2m Solo MVP",
    },
    "2m+": {
      zh: "重工程 2 个月+",
      "zh-TW": "重工程 2 個月+",
      ja: "本格開発 2ヶ月+",
      en: "2m+ Engineering",
    },
  };

  const labels =
    locale === "zh"
      ? {
          profit: "盈利了吗",
          revenue: "盈利与定价数据",
          users: "用户数与体量",
          stack: "技术栈与形态",
          recStack: "推荐单人复刻栈",
        }
      : locale === "zh-TW"
        ? {
            profit: "獲利了嗎",
            revenue: "獲利與定價數據",
            users: "用戶數與體量",
            stack: "技術棧與形態",
            recStack: "推薦單人復刻棧",
          }
        : locale === "ja"
          ? {
              profit: "収益化・黒字状況",
              revenue: "売上・価格データ",
              users: "ユーザー数・規模",
              stack: "技術スタック・形態",
              recStack: "個人開発の推奨構成",
            }
          : {
              profit: "Profitability",
              revenue: "Revenue & Pricing",
              users: "Users & Traction",
              stack: "Tech Stack & Form",
              recStack: "Lean Solo Stack",
            };

  const compactUsersSub = rawCompactUsers || userScale.explicitCount
    ? locale === "zh"
      ? "一手信源披露规模"
      : locale === "zh-TW"
        ? "一手信源披露規模"
        : locale === "ja"
          ? "一次情報ソース開示数値"
          : "Disclosed in primary source"
    : userScale.estimatedPayingUsers !== null
      ? locale === "zh"
        ? "精确总数未披露 · 按 MRR÷客单价估算"
        : locale === "zh-TW"
          ? "精確總數未披露 · 按 MRR÷客單價估算"
          : locale === "ja"
            ? "総数非公開・MRR÷単価で推計"
            : "Exact total undisclosed · MRR ÷ ARPU est."
      : userScale.engagementProxy
        ? locale === "zh"
          ? "精确用户数未披露 · 仅展示社区热度"
          : locale === "zh-TW"
            ? "精確用戶數未披露 · 僅展示社群熱度"
            : locale === "ja"
              ? "ユーザー数非公開・一次指標のみ表示"
              : "Exact users undisclosed · traction proxy"
        : locale === "zh"
          ? "原帖未公开 MAU / 付费客户数"
          : locale === "zh-TW"
            ? "原帖未公開 MAU / 付費客戶數"
            : locale === "ja"
              ? "MAU・有料顧客数は非公開"
              : "MAU & customer count not public";

  const compactStackSub =
    confirmedTags.length > 0
      ? `${mvpWindowLabels[metrics.mvpWeeks][locale]} · ${confirmedTags.slice(0, 2).join(" / ")}`
      : locale === "zh"
        ? `${mvpWindowLabels[metrics.mvpWeeks][locale]} · 源码栈未公开`
        : locale === "zh-TW"
          ? `${mvpWindowLabels[metrics.mvpWeeks][locale]} · 原始碼棧未公開`
          : locale === "ja"
            ? `${mvpWindowLabels[metrics.mvpWeeks][locale]}・内部構成非公開`
            : `${mvpWindowLabels[metrics.mvpWeeks][locale]} · Stack undisclosed`;

  return [
    {
      key: "profitability",
      label: labels.profit,
      headline: profitHeadline.text,
      detail: compactProfitSub,
      tone: profitHeadline.tone,
      badge: proofLabel,
    },
    {
      key: "revenue",
      label: labels.revenue,
      headline: revHeadline,
      detail: compactRevSub,
      tone: revTone,
      ...(revMetaChips.length > 0 ? { tags: revMetaChips.slice(0, 3) } : {}),
    },
    {
      key: "users",
      label: labels.users,
      headline: usersHeadline,
      detail: compactUsersSub,
      tone: usersTone,
      ...(usersBadge ? { badge: usersBadge } : {}),
    },
    {
      key: "tech_stack",
      label: labels.stack,
      headline: formFactor,
      detail: compactStackSub,
      tone: confirmedTags.length > 0 ? "blue" : "slate",
      badge: mvpWindowLabels[metrics.mvpWeeks][locale],
      ...(confirmedTags.length > 0 ? { tags: confirmedTags } : {}),
      ...(recommendedTags.length > 0
        ? {
            secondaryTags: recommendedTags,
            secondaryTagsLabel: labels.recStack,
          }
        : {}),
    },
  ];
}
