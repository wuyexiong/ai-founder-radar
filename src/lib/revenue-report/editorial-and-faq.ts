import type { Locale } from "@/i18n/config";
import { getTopicCopy } from "@/lib/seo-taxonomy";
import { extractSignalEntityName } from "@/lib/signal-intel";
import type { RawSignalRecord } from "@/lib/signals-repo";
import { toTraditionalTwLight } from "@/lib/zh-tw-light";
import { formatCompactUsd } from "./iso-week-and-parser";
import type {
  WeeklyRevenueEditorialBlock,
  WeeklyRevenueEditorialTranslations,
  WeeklyRevenueReportData,
} from "./types";

/**
 * Deterministic 4-locale fallback editorial block (zero LLM calls, zero opencc-js dependency).
 * Strict locale purity: ZERO CJK characters leak into `en`.
 */
export function buildFallbackWeeklyEditorial(params: {
  data: WeeklyRevenueReportData;
  signalsById: Readonly<Record<string, RawSignalRecord>>;
}): Record<Locale, WeeklyRevenueEditorialBlock> {
  const { data, signalsById } = params;
  const s = data.summary;

  const topIndieEntry = data.entries.find((e) => e.revenueTier === "indie");
  const topScaleEntry = data.entries.find((e) => e.revenueTier === "scale");
  const topIndieRaw = topIndieEntry ? signalsById[topIndieEntry.signalId] : undefined;
  const topScaleRaw = topScaleEntry ? signalsById[topScaleEntry.signalId] : undefined;

  const topIndieEnName = topIndieRaw
    ? extractSignalEntityName(
        {
          title: topIndieRaw.translations?.en?.title || topIndieRaw.titleOrig,
          titleOrig: topIndieRaw.titleOrig,
          sourceUrl: topIndieRaw.sourceUrl,
          category: topIndieRaw.category,
        },
        "en"
      ) ||
      topIndieRaw.translations?.en?.title ||
      topIndieRaw.titleOrig
    : "top indie products";
  const topIndieZhName = topIndieRaw
    ? extractSignalEntityName(
        {
          title: topIndieRaw.titleZh,
          titleOrig: topIndieRaw.titleOrig,
          sourceUrl: topIndieRaw.sourceUrl,
          category: topIndieRaw.category,
        },
        "zh"
      ) || topIndieRaw.titleZh
    : "头部独立产品";
  const topScaleEnName = topScaleRaw
    ? extractSignalEntityName(
        {
          title: topScaleRaw.translations?.en?.title || topScaleRaw.titleOrig,
          titleOrig: topScaleRaw.titleOrig,
          sourceUrl: topScaleRaw.sourceUrl,
          category: topScaleRaw.category,
        },
        "en"
      ) ||
      topScaleRaw.translations?.en?.title ||
      topScaleRaw.titleOrig
    : "scale SaaS listings";

  const medianStr = formatCompactUsd(s.indieMedianMrrUsd);
  const topIndieStr = formatCompactUsd(s.topIndieMrrUsd);
  const topOverallStr = formatCompactUsd(s.topOverallMonthlyUsd);

  const topTopicEn = s.topTopicSlug
    ? getTopicCopy(s.topTopicSlug, "en").label
    : "Micro-SaaS";
  const topTopicZh = s.topTopicSlug
    ? getTopicCopy(s.topTopicSlug, "zh").label
    : "Micro-SaaS";
  const topTopicJa = s.topTopicSlug
    ? getTopicCopy(s.topTopicSlug, "ja").label
    : "Micro-SaaS";
  const topTopicCount = data.topicBreakdown[0]?.count ?? 0;

  const verifiedSharePct =
    s.disclosedUsdCount > 0
      ? Math.round(
          ((s.stripeVerifiedCount + s.marketplaceVerifiedCount) /
            s.disclosedUsdCount) *
            100
        )
      : 0;

  const enCjkGuardRe =
    /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
  const rawTopIndieBadge =
    topIndieRaw?.translations?.en?.metricsBadge ||
    topIndieRaw?.metricsBadge ||
    topIndieStr;
  const safeTopIndieEnBadge = enCjkGuardRe.test(rawTopIndieBadge)
    ? `${topIndieStr}/mo`
    : rawTopIndieBadge;

  const dayWordEn = data.activeDays === 1 ? "day" : "days";
  const moverWordEn = s.appstoreCount === 1 ? "mover" : "movers";
  const en: WeeklyRevenueEditorialBlock = {
    headlineSummary: `In ${data.weekKey} (${data.startDate} to ${data.endDate}), AI Founder Radar tracked ${s.disclosedUsdCount} AI and Micro-SaaS products with disclosed USD revenue across ${data.activeDays} ${dayWordEn}, alongside ${s.appstoreCount} App Store Top Grossing ${moverWordEn}. The Indie & Micro-SaaS cohort (<$50K/mo) recorded a median estimated monthly revenue of ${medianStr}, led by ${topTopicEn}.`,
    takeaways: [
      topIndieEntry
        ? `Indie benchmark (<$50K/mo): ${s.indieCount} bootstrapped products disclosed monthly revenue with a median of ${medianStr}/mo; ${topIndieEnName} led the indie tier at ${topIndieStr}/mo.`
        : `Tracked ${s.disclosedUsdCount} quantified USD revenue signals across TrustMRR, Acquire, IndieHackers, and Reddit in ${data.weekKey}.`,
      `Category concentration: ${topTopicEn} produced the highest volume of disclosed revenue cases (${topTopicCount} products), showing strong buyer willingness to pay for workflow-specific vertical tools.`,
      `Verification mix: ${verifiedSharePct}% of quantified entries came from Stripe-verified (TrustMRR: ${s.stripeVerifiedCount}) or marketplace P&L listings (Acquire: ${s.marketplaceVerifiedCount}), reducing self-reported hype.`,
    ],
    faqs: [
      {
        question: `What was the highest-earning indie AI or Micro-SaaS product in ${data.weekKey}?`,
        answer: topIndieEntry
          ? `Among indie products under $50K/mo tracked between ${data.startDate} and ${data.endDate}, ${topIndieEnName} led with an estimated ${topIndieStr}/mo (${safeTopIndieEnBadge}).`
          : `AI Founder Radar tracked ${s.disclosedUsdCount} products with disclosed USD revenue during ${data.weekKey}.`,
      },
      {
        question: `What is the median monthly revenue of indie AI products tracked in ${data.weekKey}?`,
        answer: `Across ${s.indieCount} indie and Micro-SaaS entries (<$50K/mo) tracked in ${data.weekKey}, the median normalized monthly revenue was ${medianStr}/mo (average ${formatCompactUsd(s.indieAvgMrrUsd)}/mo). Scale & M&A listings (>=$50K/mo, ${s.scaleCount} entries) reached up to ${topOverallStr}/mo (${topScaleEnName}).`,
      },
      {
        question: `Which AI startup niche generated the most verified revenue signals in ${data.weekKey}?`,
        answer: `${topTopicEn} ranked #1 with ${topTopicCount} disclosed-revenue products in ${data.weekKey}, followed by ${data.topicBreakdown.slice(1, 3).map((t) => `${getTopicCopy(t.slug, "en").label} (${t.count})`).join(" and ") || "adjacent B2B micro-tools"}.`,
      },
      {
        question: `How does AI Founder Radar verify and normalize weekly revenue data?`,
        answer: `Every signal is tagged by proof tier: Stripe-verified 30-day revenue from TrustMRR, P&L-verified ARR/TTM listings from Acquire.com, and founder-disclosed milestones from IndieHackers and Reddit. Annual ARR/TTM numbers are normalized by dividing by 12, Asking Prices and Valuations are excluded from MRR rankings, and App Store Top Grossing apps (${s.appstoreCount} this week) are reported separately.`,
      },
    ],
  };

  const zh: WeeklyRevenueEditorialBlock = {
    headlineSummary: `${data.weekKey}（${data.startDate} 至 ${data.endDate}）共监测到 ${s.disclosedUsdCount} 个披露真实美元营收的 AI 与独立开发项目（另收录 ${s.appstoreCount} 个 App Store 畅销榜应用）。其中独立开发梯队（月营收 <$50K）中位数达到 ${medianStr}/月，${topTopicZh} 赛道贡献了最多真实变现案例。`,
    takeaways: [
      topIndieEntry
        ? `独立开发标杆（<$50K/月）：本周 ${s.indieCount} 个微 SaaS / 独立产品披露了真实月营收，中位数为 ${medianStr}/月，其中 ${topIndieZhName} 以约 ${topIndieStr}/月 领跑。`
        : `本周跨 TrustMRR、Acquire、IndieHackers 与 Reddit 共汇总 ${s.disclosedUsdCount} 个量化美元营收信号。`,
      `高变现赛道聚集：${topTopicZh} 以 ${topTopicCount} 个真实营收项目位居第一，说明垂直工作流刚需工具仍具备最强付费转化率。`,
      `数据核验度：本周量化榜单中 ${verifiedSharePct}% 来自 Stripe 实连流水（TrustMRR ${s.stripeVerifiedCount} 个）或并购财报核验（Acquire ${s.marketplaceVerifiedCount} 个），大幅过滤口嗨注水案例。`,
    ],
    faqs: [
      {
        question: `${data.weekKey} 本周收入最高的独立开发 AI / Micro-SaaS 产品是什么？`,
        answer: topIndieEntry
          ? `在 ${data.startDate} 至 ${data.endDate} 期间收录的独立开发梯队（<$50K/月）中，${topIndieZhName} 以约 ${topIndieStr}/月 位列第一（原始披露：${topIndieRaw?.metricsBadge || topIndieStr}）。`
          : `本周共监测到 ${s.disclosedUsdCount} 个披露真实美元营收的独立开发与 AI 项目。`,
      },
      {
        question: `${data.weekKey} 独立开发项目的月收入中位数是多少？`,
        answer: `本周 ${s.indieCount} 个独立开发梯队（<$50K/月）项目的折算月营收中位数为 ${medianStr}/月（均值 ${formatCompactUsd(s.indieAvgMrrUsd)}/月）；规模化及并购梯队（>=$50K/月，共 ${s.scaleCount} 个）最高单月折算达 ${topOverallStr}/月。`,
      },
      {
        question: `本周哪个 AI 细分赛道的真实变现案例最多？`,
        answer: `${topTopicZh} 以 ${topTopicCount} 个披露营收案例排名第一，紧随其后的是 ${data.topicBreakdown.slice(1, 3).map((t) => `${getTopicCopy(t.slug, "zh").label}（${t.count} 个）`).join(" 与 ") || "垂直工具赛道"}。`,
      },
      {
        question: `AI Founder Radar 如何核验并折算周度真实收入榜？`,
        answer: `榜单按验证来源明确分级：TrustMRR 为 Stripe 实连 30 天流水，Acquire 为挂牌核验 ARR/TTM 财报，IndieHackers 与 Reddit 为创始人公开复盘。年营收 ARR/TTM 统一按 ÷12 折算月营收，标价/估值绝不混入月营收排序，App Store 畅销榜（本周 ${s.appstoreCount} 个）单独成区展示。`,
      },
    ],
  };

  const zhTw: WeeklyRevenueEditorialBlock = {
    headlineSummary: toTraditionalTwLight(zh.headlineSummary),
    takeaways: zh.takeaways.map((t) => toTraditionalTwLight(t)),
    faqs: zh.faqs.map((f) => ({
      question: toTraditionalTwLight(f.question),
      answer: toTraditionalTwLight(f.answer),
    })),
  };

  const ja: WeeklyRevenueEditorialBlock = {
    headlineSummary: `${data.weekKey}（${data.startDate}〜${data.endDate}）の集計では、実収益（USD）が開示された AI・Micro-SaaS プロダクトを ${s.disclosedUsdCount} 件（別途 App Store トップセールス ${s.appstoreCount} 件）捕捉しました。個人開発・Micro-SaaS 帯（月商 $50K 未満）の推定月商中央値は ${medianStr} で、${topTopicJa} 分野が最多となりました。`,
    takeaways: [
      topIndieEntry
        ? `個人開発ベンチマーク（月商 $50K 未満）：${s.indieCount} 件の中央値は ${medianStr}/月。今週のトップは ${topIndieEnName}（推定 ${topIndieStr}/月）でした。`
        : `${data.weekKey} は TrustMRR・Acquire・IndieHackers・Reddit から ${s.disclosedUsdCount} 件の実収益データを集計しました。`,
      `収益化が進む領域：${topTopicJa} が ${topTopicCount} 件で最多となり、特定業務に特化したバーティカルツールの高い課金意欲が確認できます。`,
      `データ信頼性：集計対象のうち ${verifiedSharePct}% が Stripe 連携（TrustMRR: ${s.stripeVerifiedCount} 件）または M&A 財務開示（Acquire: ${s.marketplaceVerifiedCount} 件）に基づいています。`,
    ],
    faqs: [
      {
        question: `${data.weekKey} に最も稼いだ個人開発 AI / Micro-SaaS プロダクトは？`,
        answer: topIndieEntry
          ? `${data.startDate}〜${data.endDate} の個人開発帯（月商 $50K 未満）では、${topIndieEnName} が推定 ${topIndieStr}/月 で首位となりました。`
          : `${data.weekKey} は合計 ${s.disclosedUsdCount} 件の収益開示プロダクトを追跡しました。`,
      },
      {
        question: `${data.weekKey} の個人開発プロダクトの月商中央値はいくらですか？`,
        answer: `月商 $50K 未満の ${s.indieCount} 件における推定月商中央値は ${medianStr}/月（平均 ${formatCompactUsd(s.indieAvgMrrUsd)}/月）です。規模拡大・M&A 帯（$50K 以上、${s.scaleCount} 件）の最高額は ${topOverallStr}/月に達しました。`,
      },
      {
        question: `今週もっとも収益事例が多かったカテゴリはどれですか？`,
        answer: `${topTopicJa} が ${topTopicCount} 件で 1 位、次いで ${data.topicBreakdown.slice(1, 3).map((t) => `${getTopicCopy(t.slug, "ja").label}（${t.count} 件）`).join("・") || "関連 Micro-SaaS 領域"} が続きました。`,
      },
      {
        question: `週間実収益ランキングの集計・検証ルールは？`,
        answer: `TrustMRR（Stripe 検証済みの直近 30 日売上）、Acquire（ARR/TTM 開示）、IndieHackers/Reddit（創業者公開値）を検証ランク別に分類しています。ARR/TTM は 12 で割って月商換算し、売却希望価格や評価額は MRR 順位から除外、App Store セールス順位（${s.appstoreCount} 件）は別セクションで掲載しています。`,
      },
    ],
  };

  return { en, zh, "zh-TW": zhTw, ja };
}

export function resolveWeeklyEditorialForLocale(params: {
  locale: Locale;
  stored: WeeklyRevenueEditorialTranslations;
  fallback: Record<Locale, WeeklyRevenueEditorialBlock>;
}): WeeklyRevenueEditorialBlock {
  const enCjkGuardRe =
    /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
  const candidate = params.stored[params.locale];
  const candidateCjkFreeIfEn =
    params.locale !== "en" ||
    !candidate ||
    (!enCjkGuardRe.test(candidate.headlineSummary ?? "") &&
      (candidate.takeaways ?? []).every((t) => !enCjkGuardRe.test(t)) &&
      (candidate.faqs ?? []).every(
        (f) =>
          !enCjkGuardRe.test(f.question ?? "") &&
          !enCjkGuardRe.test(f.answer ?? "")
      ));
  if (
    candidate &&
    candidateCjkFreeIfEn &&
    candidate.headlineSummary?.trim() &&
    Array.isArray(candidate.takeaways) &&
    candidate.takeaways.length >= 2 &&
    Array.isArray(candidate.faqs) &&
    candidate.faqs.length >= 2
  ) {
    return candidate;
  }
  if (params.locale === "zh-TW" && params.stored.zh?.headlineSummary?.trim()) {
    const zh = params.stored.zh;
    return {
      headlineSummary: toTraditionalTwLight(zh.headlineSummary),
      takeaways: zh.takeaways.map((t) => toTraditionalTwLight(t)),
      faqs: zh.faqs.map((f) => ({
        question: toTraditionalTwLight(f.question),
        answer: toTraditionalTwLight(f.answer),
      })),
    };
  }
  return params.fallback[params.locale];
}
