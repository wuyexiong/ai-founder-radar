import type { Locale } from "@/i18n/config";
import type { ParsedRevenueMetrics } from "@/lib/revenue-report";
import { SOURCE_DEFINITIONS } from "@/lib/seo-taxonomy";
import type {
  MvpEffortWindow,
  ProfitabilityStatus,
  SignalItem,
  SoloFeasibilityScores,
} from "@/types/signal";
import {
  extractCombinedEnglishCorpus,
  extractFactualCorpus,
  type UnitPricingInfo,
} from "./types";

export function inferProfitabilityStatus(
  item: SignalItem,
  parsedRev: ParsedRevenueMetrics,
  unitPricing: UnitPricingInfo
): ProfitabilityStatus {
  if (item.category === "pain_point") {
    return "demand_only";
  }
  const hasVerifiedSource =
    item.sourcePlatform === "trustmrr" ||
    item.sourcePlatform === "empireflippers" ||
    item.sourcePlatform === "acquire" ||
    item.sourcePlatform === "microns" ||
    item.sourcePlatform === "skool" ||
    item.sourcePlatform === "appstore";
  if (
    hasVerifiedSource &&
    (parsedRev.normalizedMonthlyUsd !== null ||
      parsedRev.profitUsd !== null ||
      item.sourcePlatform === "appstore")
  ) {
    return "verified_profitable";
  }
  if (
    parsedRev.profitUsd !== null ||
    unitPricing.profitMarginPct !== null ||
    (parsedRev.normalizedMonthlyUsd !== null &&
      parsedRev.normalizedMonthlyUsd >= 1000)
  ) {
    return "verified_profitable";
  }
  if (
    parsedRev.normalizedMonthlyUsd !== null ||
    item.metricType === "revenue" ||
    item.category === "revenue"
  ) {
    return "revenue_disclosed";
  }
  if (
    unitPricing.monthlyPriceUsd !== null ||
    unitPricing.oneOffPriceUsd !== null ||
    unitPricing.hasLtd
  ) {
    return "early_monetizing";
  }
  return "pre_revenue";
}

export function inferMvpEffortWindow(
  item: SignalItem,
  confirmedStack: string[]
): MvpEffortWindow {
  const topics = new Set(item.topics ?? []);
  const hay = extractCombinedEnglishCorpus(item).toLowerCase();
  if (topics.has("chrome-extension") || topics.has("local-ai")) {
    return "1-2w";
  }
  if (
    topics.has("shopify") ||
    topics.has("stripe") ||
    topics.has("micro-saas") ||
    topics.has("seo-growth")
  ) {
    return "2-4w";
  }
  if (
    item.sourcePlatform === "appstore" ||
    topics.has("ios-apps") ||
    topics.has("b2b-automation") ||
    topics.has("ai-agents")
  ) {
    return "2-4w";
  }
  if (
    /\b(?:marketplace|compiler|database|browser engine|video editor|erp)\b/.test(
      hay
    ) ||
    confirmedStack.includes("Rust")
  ) {
    return "1-2m";
  }
  return "2-4w";
}

export function inferSoloFeasibilityScores(
  item: SignalItem,
  parsedRev: ParsedRevenueMetrics,
  unitPricing: UnitPricingInfo
): SoloFeasibilityScores {
  const topics = new Set(item.topics ?? []);
  const hay = extractCombinedEnglishCorpus(item).toLowerCase();

  let buildSpeed = 4;
  if (topics.has("chrome-extension") || topics.has("local-ai")) buildSpeed = 5;
  else if (topics.has("open-source") && /\b(?:engine|runtime|framework|database)\b/.test(hay))
    buildSpeed = 2;
  else if (topics.has("ios-apps") || topics.has("b2b-automation")) buildSpeed = 3;

  let grossMargin = 4;
  if (
    topics.has("local-ai") ||
    topics.has("chrome-extension") ||
    (unitPricing.profitMarginPct !== null && unitPricing.profitMarginPct >= 85)
  ) {
    grossMargin = 5;
  } else if (
    /\b(?:video|voice|audio|gpu|render|sora|flux|stable diffusion|twilio|sms)\b/.test(
      hay
    )
  ) {
    grossMargin = 3;
  }

  let distributionEase = 3;
  if (
    topics.has("chrome-extension") ||
    topics.has("shopify") ||
    topics.has("seo-growth") ||
    /\b(?:seo|aso|marketplace|programmatic|app store)\b/.test(hay)
  ) {
    distributionEase = 4;
  }
  if (item.sourcePlatform === "github" || topics.has("open-source")) {
    distributionEase = 4;
  }
  if (item.category === "pain_point") {
    distributionEase = 4;
  }

  let moatStrength = 3;
  if (
    topics.has("stripe") ||
    topics.has("shopify") ||
    topics.has("b2b-automation") ||
    (parsedRev.normalizedMonthlyUsd !== null &&
      parsedRev.normalizedMonthlyUsd >= 10_000)
  ) {
    moatStrength = 4;
  } else if (
    item.category === "launch" &&
    /\b(?:wrapper|generator|template)\b/.test(hay)
  ) {
    moatStrength = 2;
  }

  return {
    buildSpeed,
    grossMargin,
    distributionEase,
    moatStrength,
  };
}

export function getFormFactorLabel(locale: Locale, item: SignalItem): string {
  const topics = new Set(item.topics ?? []);
  const hay = extractFactualCorpus(item).toLowerCase();
  const isExplicitMobileApp =
    item.sourcePlatform === "appstore" ||
    /\b(?:ios\s+app|iphone\s+app|ipad\s+app|app\s+store|swiftui|storekit|testflight|android\s+app|mobile\s+app)\b|移动应用|行動應用|苹果商店|暢銷榜|畅销榜/.test(
      hay
    );
  if (topics.has("chrome-extension")) {
    return locale === "zh"
      ? "Chrome 浏览器插件"
      : locale === "zh-TW"
        ? "Chrome 瀏覽器外掛"
        : locale === "ja"
          ? "Chrome拡張機能"
          : "Chrome Extension";
  }
  if (isExplicitMobileApp) {
    return locale === "zh"
      ? "移动端 App"
      : locale === "zh-TW"
        ? "行動端 App"
        : locale === "ja"
          ? "モバイルアプリ"
          : "Mobile App";
  }
  if (item.sourcePlatform === "shopifyapps" || topics.has("shopify")) {
    return locale === "zh"
      ? "Shopify 商家插件"
      : locale === "zh-TW"
        ? "Shopify 商家外掛"
        : locale === "ja"
          ? "Shopifyアプリ"
          : "Shopify Merchant App";
  }
  if (item.sourcePlatform === "apify") {
    return locale === "zh"
      ? "Apify 付费爬虫 / Agent"
      : locale === "zh-TW"
        ? "Apify 付費爬蟲 / Agent"
        : locale === "ja"
          ? "Apify 有料スクレイパー / Agent"
          : "Apify Paid Scraper / Actor";
  }
  if (topics.has("local-ai")) {
    return locale === "zh"
      ? "端侧 Local AI 工具"
      : locale === "zh-TW"
        ? "端側 Local AI 工具"
        : locale === "ja"
          ? "ローカルAIツール"
          : "Local-First AI Tool";
  }
  if (item.sourcePlatform === "github" || topics.has("open-source")) {
    return locale === "zh"
      ? "开源项目 / 开发者工具"
      : locale === "zh-TW"
        ? "開源專案 / 開發者工具"
        : locale === "ja"
          ? "OSS / 開発者ツール"
          : "Open-Source / DevTool";
  }
  return locale === "zh"
    ? "垂直 Web Micro-SaaS"
    : locale === "zh-TW"
      ? "垂直 Web Micro-SaaS"
      : locale === "ja"
        ? "特化型Web Micro-SaaS"
        : "Focused Web Micro-SaaS";
}

export function getProofTierLabel(
  locale: Locale,
  item: SignalItem,
  parsedRev: ParsedRevenueMetrics
): string {
  if (item.sourcePlatform === "trustmrr") {
    return locale === "zh"
      ? "Stripe / TrustMRR 实名绑卡流水"
      : locale === "zh-TW"
        ? "Stripe / TrustMRR 實名綁卡流水"
        : locale === "ja"
          ? "Stripe / TrustMRR 決済連携検証済み"
          : "Stripe / TrustMRR Verified";
  }
  if (item.sourcePlatform === "acquire") {
    return locale === "zh"
      ? "Acquire.com 并购挂牌财务核验"
      : locale === "zh-TW"
        ? "Acquire.com 併購掛牌財務核驗"
        : locale === "ja"
          ? "Acquire.com 売却案件P&L検証"
          : "Acquire.com Listing Verified";
  }
  if (item.sourcePlatform === "microns") {
    return locale === "zh"
      ? "Microns.io 微并购挂牌财务核验"
      : locale === "zh-TW"
        ? "Microns.io 微併購掛牌財務核驗"
        : locale === "ja"
          ? "Microns.io Micro-SaaS売却P&L検証"
          : "Microns.io Listing Verified";
  }
  if (item.sourcePlatform === "skool") {
    return locale === "zh"
      ? "Skool 公开会员数 × 月费实算验证"
      : locale === "zh-TW"
        ? "Skool 公開會員數 × 月費實算驗證"
        : locale === "ja"
          ? "Skool 有料コミュニティ会員×月額検証"
          : "Skool Paid Community Verified";
  }
  if (item.sourcePlatform === "empireflippers") {
    return locale === "zh"
      ? "Empire Flippers 银行流水与 GA 流量审计"
      : locale === "zh-TW"
        ? "Empire Flippers 銀行流水與 GA 流量審計"
        : locale === "ja"
          ? "Empire Flippers 収益・GA流入監査済み"
          : "Empire Flippers P&L + GA Traffic Verified";
  }
  if (item.sourcePlatform === "shopifyapps") {
    return locale === "zh"
      ? "Shopify 官方商店真实订阅与商家评价"
      : locale === "zh-TW"
        ? "Shopify 官方商店真實訂閱與商家評價"
        : locale === "ja"
          ? "Shopify App Store 公式課金・レビュー検証"
          : "Shopify App Store Pricing & Merchant Reviews";
  }
  if (item.sourcePlatform === "apify") {
    return locale === "zh"
      ? "Apify Store 官方 30 日真实调用客户数"
      : locale === "zh-TW"
        ? "Apify Store 官方 30 日真實呼叫客戶數"
        : locale === "ja"
          ? "Apify Store 公式30日間アクティブ利用数"
          : "Apify Store 30-Day Active Usage Telemetry";
  }
  if (item.sourcePlatform === "appstore") {
    return locale === "zh"
      ? "App Store 官方畅销榜验证"
      : locale === "zh-TW"
        ? "App Store 官方暢銷榜驗證"
        : locale === "ja"
          ? "App Store 売上ランキング検証"
          : "App Store Top Grossing Verified";
  }
  if (item.category === "pain_point") {
    return locale === "zh"
      ? "一手甲方付费痛点原帖"
      : locale === "zh-TW"
        ? "一手買家付費痛點原帖"
        : locale === "ja"
          ? "実務ユーザーの一次課題スレッド"
          : "Direct Buyer Demand Thread";
  }
  if (parsedRev.normalizedMonthlyUsd !== null || item.metricType === "revenue") {
    return locale === "zh"
      ? "创始人公开复盘 / 社区披露"
      : locale === "zh-TW"
        ? "創辦人公開復盤 / 社群披露"
        : locale === "ja"
          ? "創業者による公開実績"
          : "Founder-Disclosed Metrics";
  }
  const srcBrand =
    SOURCE_DEFINITIONS[item.sourcePlatform]?.brandName ?? item.sourcePlatform;
  return locale === "zh"
    ? `${srcBrand} 一手热度信号`
    : locale === "zh-TW"
      ? `${srcBrand} 一手熱度信號`
      : locale === "ja"
        ? `${srcBrand} 一次トラクション`
        : `${srcBrand} Community Signal`;
}
