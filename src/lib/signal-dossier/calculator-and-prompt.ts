import type { Locale } from "@/i18n/config";
import type { ParsedRevenueMetrics } from "@/lib/revenue-report";
import { extractSignalEntityName } from "@/lib/signal-intel";
import { toTraditionalTwLight } from "@/lib/zh-tw-light";
import type {
  CalculatorSeed,
  LocalizedSignalDossier,
  SignalDossierMetrics,
  SignalItem,
  SoloFeasibilityScores,
} from "@/types/signal";
import { CJK_CHAR_RE, type UnitPricingInfo } from "./types";

export function deriveCalculatorSeed(
  item: SignalItem,
  parsedRev: ParsedRevenueMetrics,
  unitPricing: UnitPricingInfo,
  scores: SoloFeasibilityScores
): CalculatorSeed {
  const topics = new Set(item.topics ?? []);
  const isOneOff =
    unitPricing.hasLtd &&
    unitPricing.monthlyPriceUsd === null &&
    unitPricing.oneOffPriceUsd !== null;

  let unitPriceUsd = unitPricing.monthlyPriceUsd ?? unitPricing.oneOffPriceUsd ?? 19;
  if (unitPricing.monthlyPriceUsd === null && unitPricing.oneOffPriceUsd === null) {
    if (topics.has("chrome-extension") || topics.has("ios-apps")) {
      unitPriceUsd = 9;
    } else if (topics.has("b2b-automation") || topics.has("stripe") || topics.has("shopify")) {
      unitPriceUsd = 39;
    } else {
      unitPriceUsd = 19;
    }
  }
  unitPriceUsd = Math.min(499, Math.max(3, Math.round(unitPriceUsd)));

  const targetMrrUsd =
    parsedRev.normalizedMonthlyUsd && parsedRev.normalizedMonthlyUsd >= 10_000
      ? 10_000
      : 3_000;

  const conversionPct =
    topics.has("chrome-extension") || item.sourcePlatform === "appstore"
      ? 3.0
      : topics.has("b2b-automation") || topics.has("shopify")
        ? 2.5
        : 2.0;

  const grossMarginPct =
    unitPricing.profitMarginPct ??
    (scores.grossMargin >= 5
      ? 94
      : scores.grossMargin === 4
        ? 86
        : scores.grossMargin === 3
          ? 74
          : 65);

  return {
    unitPriceUsd,
    targetMrrUsd,
    conversionPct,
    grossMarginPct,
    isOneOff,
  };
}

export function buildAiMvpPrompt(params: {
  locale: Locale;
  item: SignalItem;
  metrics: SignalDossierMetrics;
  content: LocalizedSignalDossier;
}): string {
  const { locale, item, metrics, content } = params;
  const entity = extractSignalEntityName(item, locale);
  const stackStr =
    metrics.techStackRecommended.join(", ") ||
    "Cloudflare Workers, D1, Astro, Stripe";
  const confirmedStr = metrics.techStackConfirmed.join(", ");
  const anglesBlock = content.replicationAngles
    .slice(0, 2)
    .map((a, idx) => `${idx + 1}. ${a}`)
    .join("\n");
  const risksBlock = content.risksAndRedFlags
    .slice(0, 2)
    .map((r) => `- ${r}`)
    .join("\n");

  if (locale === "zh") {
    return [
      `你是一位擅长 $0 极简运维的资深全栈独立开发者。请基于以下经过市场验证的海外商业信号，帮我设计一份可在 ${metrics.mvpWeeks} 内交付的差异化 MVP 技术方案与开发计划：`,
      "",
      `【参考标的】${entity}（核心指标：${item.metricsBadge}）`,
      `【解决痛点与 ICP】${content.targetIcpAndTrigger}`,
      `【商业模式与定价参考】${content.revenueAndPricing}`,
      `【建议差异化切口】`,
      anglesBlock,
      `【需要规避的风险】`,
      risksBlock,
      ...(confirmedStr ? [`【原产品观察到的技术线索】${confirmedStr}`] : []),
      `【期望单人低成本技术栈】${stackStr}`,
      "",
      "请输出：",
      "1. 核心 20% MVP 功能边界清单（明确列出首版坚决不做的 80% 冗余功能）",
      "2. 最小数据库 Schema、目录结构与核心 API/工作流设计",
      "3. 付费墙触发点（Free -> Paid）与 Stripe/内购接入方案",
      "4. 面向首 20 个种子用户的落地页 Hero 文案与 72 小时上线验证步骤",
    ].join("\n");
  }

  if (locale === "zh-TW") {
    return toTraditionalTwLight(
      buildAiMvpPrompt({ ...params, locale: "zh" })
    );
  }

  if (locale === "ja") {
    return [
      `あなたは固定費ゼロ志向のシニア個人開発者です。以下の海外検証済みビジネスシグナルをもとに、${metrics.mvpWeeks} でリリースできる差別化MVPの設計書と実装計画を作成してください。`,
      "",
      `【ベンチマーク事例】${entity}（指標：${item.metricsBadge}）`,
      `【対象顧客と課題】${content.targetIcpAndTrigger}`,
      `【収益モデル・価格参考】${content.revenueAndPricing}`,
      `【差別化の切り口】`,
      anglesBlock,
      `【回避すべきリスク】`,
      risksBlock,
      ...(confirmedStr ? [`【元プロダクトの技術要素】${confirmedStr}`] : []),
      `【推奨ソロ開発スタック】${stackStr}`,
      "",
      "以下を構造化して出力してください：",
      "1. コア20%のMVP機能範囲（初版で絶対に作らない80%の過剰機能も明記）",
      "2. 最小DBスキーマ・ディレクトリ構成・主要API/処理フロー",
      "3. 課金ウォール設計（無料→有料の転換ポイント）と決済連携手順",
      "4. 最初の有料顧客20人を得るLPコピー案と72時間検証ステップ",
    ].join("\n");
  }

  const safeBadge = CJK_CHAR_RE.test(item.metricsBadge)
    ? `${item.score.toFixed(1)}/10`
    : item.metricsBadge;

  return [
    `You are a senior solo founder & full-stack engineer focused on lean $0-ops Micro-SaaS execution. Design a differentiated MVP blueprint deliverable in ${metrics.mvpWeeks} inspired by this validated market signal:`,
    "",
    `[Benchmark Signal] ${entity} (${safeBadge})`,
    `[Target ICP & Pain] ${content.targetIcpAndTrigger}`,
    `[Monetization & Pricing] ${content.revenueAndPricing}`,
    `[Differentiation Angles]`,
    anglesBlock,
    `[Key Risks to Mitigate]`,
    risksBlock,
    ...(confirmedStr ? [`[Observed Stack Clues] ${confirmedStr}`] : []),
    `[Preferred Lean Solo Stack] ${stackStr}`,
    "",
    "Please deliver:",
    "1. Strict 20% MVP scope (explicitly listing the 80% bloat to cut from v1)",
    "2. Minimal DB schema, folder architecture, and core workflow implementation plan",
    "3. Paywall trigger (Free -> Paid) and Stripe/IAP checkout integration flow",
    "4. High-converting landing page hero copy + 72-hour validation plan for the first 20 paying users",
  ].join("\n");
}
