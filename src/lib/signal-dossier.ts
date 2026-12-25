import type { Locale } from "@/i18n/config";
import {
  formatCompactUsd,
  parseSignalRevenueMetrics,
  type ParsedRevenueMetrics,
} from "@/lib/revenue-report";
import {
  getSourceCopy,
  getTopicCopy,
  isValidTopicSlug,
  SOURCE_DEFINITIONS,
  type TopicSlug,
} from "@/lib/seo-taxonomy";
import {
  extractSignalEntityName,
  type SignalBenchmarkStats,
} from "@/lib/signal-intel";
import { toTraditionalTwLight } from "@/lib/zh-tw-light";
import type {
  CalculatorSeed,
  LocalizedSignalDossier,
  MvpEffortWindow,
  ProfitabilityStatus,
  ResolvedSignalDossier,
  SignalDossierMetrics,
  SignalDossierVitalCard,
  SignalItem,
  SoloFeasibilityScores,
} from "@/types/signal";

const CJK_CHAR_RE = /[\u4e00-\u9fff\u3040-\u30ff]/;

export interface StoredSignalDossierInput {
  content?: Partial<LocalizedSignalDossier> | null;
  metrics?: Partial<SignalDossierMetrics> | null;
  needsLightTwConvert?: boolean;
  updatedAt?: string;
}

interface TechRule {
  label: string;
  pattern: RegExp;
}

const CONFIRMED_TECH_RULES: readonly TechRule[] = [
  { label: "Next.js", pattern: /\bnext\.?js\b/i },
  { label: "Astro", pattern: /\bastro\b/i },
  { label: "React", pattern: /\breact(?:\.js)?\b(?!\s+native)/i },
  { label: "React Native", pattern: /\breact\s+native\b|\bexpo\b/i },
  { label: "Vue / Nuxt", pattern: /\b(?:vue\.?js|nuxt)\b/i },
  { label: "Svelte", pattern: /\bsvelte(?:kit)?\b/i },
  { label: "TypeScript", pattern: /\btypescript\b/i },
  { label: "Tailwind CSS", pattern: /\btailwind\b/i },
  { label: "Python", pattern: /\bpython\b|\bfastapi\b|\bdjango\b/i },
  { label: "Go", pattern: /\bgolang\b|\bwritten in go\b|\bgo\s+cli\b/i },
  { label: "Rust", pattern: /\brust\b|\bcargo\b/i },
  { label: "Node.js", pattern: /\bnode\.?js\b/i },
  { label: "Swift / SwiftUI", pattern: /\bswift(?:ui)?\b|\bstorekit\b/i },
  { label: "Flutter", pattern: /\bflutter\b/i },
  { label: "Electron", pattern: /\belectron\b/i },
  { label: "Tauri", pattern: /\btauri\b/i },
  { label: "Chrome MV3", pattern: /chrome\s*(?:extension|web\s*store|插件|外掛|拡張)|manifest\s*v3/i },
  { label: "Supabase", pattern: /\bsupabase\b/i },
  { label: "PostgreSQL", pattern: /\bpostgres(?:ql)?\b/i },
  { label: "SQLite", pattern: /\bsqlite\b|\blibsql\b|\bturso\b/i },
  { label: "Firebase", pattern: /\bfirebase\b|\bfirestore\b/i },
  { label: "Cloudflare", pattern: /\bcloudflare\b|\bworkers\b|\bd1\b|\br2\b/i },
  { label: "Vercel", pattern: /\bvercel\b/i },
  { label: "AWS", pattern: /\baws\b|\blambda\b|\bs3\b/i },
  { label: "Docker", pattern: /\bdocker\b|\bself-?host(?:ed|ing)?\b/i },
  { label: "Stripe", pattern: /\bstripe\b/i },
  { label: "RevenueCat", pattern: /\brevenuecat\b/i },
  { label: "LemonSqueezy", pattern: /\blemon\s*squeezy\b|\bpaddle\b|\bpolar\.sh\b/i },
  { label: "Shopify API", pattern: /\bshopify\b/i },
  { label: "WebGPU / Wasm", pattern: /\bwebgpu\b|\bwebassembly\b|\bwasm\b|\bonnx\b/i },
  { label: "Local LLM / Ollama", pattern: /\bollama\b|\bllama\.cpp\b|\bmlx\b|\blocal\s+(?:llm|ai|model)\b/i },
  { label: "MCP / Agents", pattern: /\bmcp\b|model\s+context\s+protocol|\bai\s+agent/i },
  { label: "OpenAI / Whisper", pattern: /\bopenai\b|\bwhisper\b|\bgpt-?4|\bgpt-?5/i },
  { label: "Claude API", pattern: /\bclaude\b|\banthropic\b/i },
  { label: "Gemini API", pattern: /\bgemini\b/i },
  { label: "Playwright / Puppeteer", pattern: /\bplaywright\b|\bpuppeteer\b|\bbrowserless\b/i },
];

const VALID_MVP_WINDOWS = new Set<MvpEffortWindow>([
  "1-2w",
  "2-4w",
  "1-2m",
  "2m+",
]);

const VALID_PROFIT_STATUSES = new Set<ProfitabilityStatus>([
  "verified_profitable",
  "revenue_disclosed",
  "early_monetizing",
  "pre_revenue",
  "demand_only",
]);

function clampScore(raw: unknown, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(5, Math.max(1, Math.round(n)));
}

function dedupeStrings(items: readonly string[], limit = 6): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const clean = String(raw ?? "").trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean.slice(0, 48));
    if (out.length >= limit) break;
  }
  return out;
}

function extractFactualCorpus(item: SignalItem): string {
  // Strictly exclude `indieTakeaway` (editorial advice) so hypothetical suggestions
  // like "try $19 LTD" or "build with Cloudflare" never masquerade as observed facts.
  return [
    item.titleOrig,
    item.title,
    item.whatItIs,
    item.businessSignal,
    item.metricsBadge,
    item.sourceSublabel,
    ...(item.tags ?? []),
  ]
    .filter(Boolean)
    .join(" | ");
}

function extractCombinedEnglishCorpus(item: SignalItem): string {
  return extractFactualCorpus(item);
}

export function extractConfirmedTechStack(item: SignalItem): string[] {
  const hay = extractCombinedEnglishCorpus(item);
  const found: string[] = [];
  for (const rule of CONFIRMED_TECH_RULES) {
    if (rule.pattern.test(hay)) {
      found.push(rule.label);
    }
  }
  return dedupeStrings(found, 5);
}

export function inferRecommendedSoloStack(item: SignalItem): string[] {
  const topics = new Set(item.topics ?? []);
  const hay = extractCombinedEnglishCorpus(item).toLowerCase();

  if (item.sourcePlatform === "appstore" || topics.has("ios-apps")) {
    return ["SwiftUI", "StoreKit 2", "RevenueCat", "CloudKit / Local-First"];
  }
  if (topics.has("chrome-extension")) {
    return ["Chrome MV3", "TypeScript", "Cloudflare Workers", "Stripe / Polar"];
  }
  if (topics.has("local-ai")) {
    return ["WebGPU / Wasm", "Transformers.js", "Astro / Preact", "Zero-Server Edge"];
  }
  if (topics.has("shopify")) {
    return ["Shopify App Bridge", "Cloudflare Workers", "D1 SQLite", "Shopify Billing API"];
  }
  if (topics.has("stripe") || topics.has("b2b-automation")) {
    return ["Cloudflare Workers", "D1 + Queues", "Webhook / OAuth", "Stripe Billing"];
  }
  if (topics.has("open-source") || item.sourcePlatform === "github") {
    return ["TypeScript / Go CLI", "GitHub Actions", "Managed Cloud (CF Workers)", "Open-Core License"];
  }
  if (topics.has("ai-agents") || /\b(?:llm|gpt|claude|gemini|whisper|ocr|vision)\b/.test(hay)) {
    return ["Astro / Next.js", "Cloudflare Workers + D1", "Flash / Mini LLM API", "Stripe Checkout"];
  }
  return ["Astro / Next.js", "Cloudflare Workers + D1", "Tailwind CSS", "Stripe / LemonSqueezy"];
}

export function extractUnitPricingInfo(
  item: SignalItem,
  extraPricingHint?: string | null
): {
  summary: string | null;
  monthlyPriceUsd: number | null;
  oneOffPriceUsd: number | null;
  hasLtd: boolean;
  hasFreemium: boolean;
  profitMarginPct: number | null;
} {
  const hay = [extractCombinedEnglishCorpus(item), extraPricingHint ?? ""]
    .filter(Boolean)
    .join(" | ");

  const marginMatch =
    hay.match(/(?:净利(?:润)?率|淨利(?:潤)?率|毛利率|利益率|profit\s+margin|net\s+margin|margin)\s*[:：约約~]?\s*(\d{2})\s*%/i) ??
    hay.match(/(\d{2})\s*%\s*(?:net\s+)?(?:profit\s+)?margins?/i);
  const profitMarginPct = marginMatch
    ? Math.min(99, Math.max(10, Number.parseInt(marginMatch[1] ?? "0", 10)))
    : null;

  const hasLtd =
    /\bltd\b|lifetime|one-?off|one-?time|buyout|买断|買斷|买断版|買い切り/i.test(
      hay
    );
  const hasFreemium =
    /\bfreemium\b|\bfree\s+(?:tier|plan|trial|version|tool)\b|免费体验|免費體驗|免费版|無料プラン/i.test(
      hay
    );

  // Match multi-tier pricing like "$19/$39", "$19.99-$129.99/mo", or "19.99至129.99美元/月"
  const tieredMatch =
    hay.match(
      /\$\s*(\d{1,3}(?:\.\d{1,2})?)\s*[/\-~–—]\s*\$?\s*(\d{1,3}(?:\.\d{1,2})?)\s*(?:\/\s*(?:mo|month|月)|月付|每月|月額)?/i
    ) ??
    hay.match(
      /(\d{1,3}(?:\.\d{1,2})?)\s*(?:至|到|-|~)\s*(\d{1,3}(?:\.\d{1,2})?)\s*(?:美元|美金|USD)\s*\/\s*(?:月|mo)/i
    );
  const singleSubMatch =
    hay.match(
      /\$\s*(\d{1,3}(?:\.\d{1,2})?)\s*(?:\/\s*(?:mo|month|seat|user|月)|(?:每月|月付|月額))/i
    ) ??
    hay.match(
      /(\d{1,3}(?:\.\d{1,2})?)\s*(?:美元|美金|USD)\s*\/\s*(?:月|mo)/i
    );
  const ltdPriceMatch =
    hay.match(
      /\$\s*(\d{1,4}(?:\.\d{1,2})?)\s*(?:ltd|lifetime|one-?off|one-?time|买断|買斷|買い切り)/i
    ) ??
    hay.match(
      /(?:ltd|lifetime|one-?off|买断|買斷|買い切り)\s*[:：]?\s*\$\s*(\d{1,4}(?:\.\d{1,2})?)/i
    );
  const annualPriceMatch = hay.match(
    /\$\s*(\d{1,4}(?:\.\d{1,2})?)\s*(?:\/\s*(?:yr|year|年)|年付|年額)/i
  );

  let monthlyPriceUsd: number | null = null;
  let oneOffPriceUsd: number | null = null;
  const parts: string[] = [];

  if (tieredMatch) {
    const lo = Number.parseFloat(tieredMatch[1] ?? "0");
    const hi = Number.parseFloat(tieredMatch[2] ?? "0");
    if (lo > 0 && hi > 0 && hi <= 999) {
      monthlyPriceUsd = Math.round((lo + hi) / 2);
      parts.push(`$${lo}/$${hi}/mo`);
    }
  } else if (singleSubMatch) {
    const p = Number.parseFloat(singleSubMatch[1] ?? "0");
    if (p > 0 && p <= 999) {
      monthlyPriceUsd = p;
      parts.push(`$${p}/mo`);
    }
  } else if (annualPriceMatch) {
    const yr = Number.parseFloat(annualPriceMatch[1] ?? "0");
    if (yr >= 12 && yr <= 5000) {
      monthlyPriceUsd = Math.max(1, Math.round(yr / 12));
      parts.push(`$${yr}/yr`);
    }
  }

  if (ltdPriceMatch) {
    const p = Number.parseFloat(ltdPriceMatch[1] ?? "0");
    if (p > 0 && p <= 2000) {
      oneOffPriceUsd = p;
      parts.push(`$${p} LTD`);
    }
  }

  if (parts.length === 0 && hasFreemium) {
    parts.push("Freemium");
  }

  return {
    summary: parts.length > 0 ? parts.join(" · ") : null,
    monthlyPriceUsd,
    oneOffPriceUsd,
    hasLtd,
    hasFreemium,
    profitMarginPct,
  };
}

export function extractUserScaleSignal(
  item: SignalItem,
  parsedRev: ParsedRevenueMetrics,
  unitPricing: ReturnType<typeof extractUnitPricingInfo>
): {
  explicitCount: string | null;
  estimatedPayingUsers: number | null;
  engagementProxy: string | null;
} {
  const hay = extractCombinedEnglishCorpus(item);

  const enUserMatch = hay.match(
    /\b(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?\s*[kKmM]?)\s*\+?\s*(paying\s+customers?|paid\s+users?|active\s+users?|daily\s+users?|monthly\s+visitors?|users?|customers?|subscribers?|downloads?|installs?|merchants?|teams?|reviews?)\b/i
  );
  const cjkUserMatch = hay.match(
    /(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?\s*[万千kKmM]?)\s*\+?\s*(?:名|家|个|個)?\s*(付费客户|付費客戶|付费用户|付費使用者|活跃用户|活躍用戶|注册用户|用户|用戶|客户|客戶|订阅者|下載|下载|安装|安裝|卖家|賣家|ユーザー|顧客|ダウンロード)/i
  );

  let explicitCount: string | null = null;
  if (enUserMatch) {
    const num = enUserMatch[1]?.replace(/\s+/g, "") ?? "";
    const unit = enUserMatch[2]?.trim() ?? "";
    // Guard against matching "1 user" or "0 users" from generic copy like "1st user"
    if (num && !/^[01]$/.test(num)) {
      explicitCount = `${num} ${unit}`;
    }
  } else if (cjkUserMatch) {
    const num = cjkUserMatch[1]?.replace(/\s+/g, "") ?? "";
    const unit = cjkUserMatch[2]?.trim() ?? "";
    if (num && !/^[01]$/.test(num)) {
      explicitCount = `${num} ${unit}`;
    }
  }

  let estimatedPayingUsers: number | null = null;
  if (
    parsedRev.normalizedMonthlyUsd &&
    parsedRev.normalizedMonthlyUsd >= 100 &&
    unitPricing.monthlyPriceUsd &&
    unitPricing.monthlyPriceUsd >= 2
  ) {
    const est = Math.round(
      parsedRev.normalizedMonthlyUsd / unitPricing.monthlyPriceUsd
    );
    if (est >= 5 && est <= 500_000) {
      estimatedPayingUsers = est;
    }
  }

  const badge = item.metricsBadge.trim();
  let engagementProxy: string | null = null;
  if (item.sourcePlatform === "github" || badge.startsWith("★")) {
    engagementProxy = badge;
  } else if (/^[▲↑💬🔥]/.test(badge)) {
    engagementProxy = badge;
  } else if (item.sourcePlatform === "appstore") {
    engagementProxy = badge || "App Store Top Grossing";
  }

  return {
    explicitCount,
    estimatedPayingUsers,
    engagementProxy,
  };
}

function inferProfitabilityStatus(
  item: SignalItem,
  parsedRev: ParsedRevenueMetrics,
  unitPricing: ReturnType<typeof extractUnitPricingInfo>
): ProfitabilityStatus {
  if (item.category === "pain_point") {
    return "demand_only";
  }
  const hasVerifiedSource =
    item.sourcePlatform === "trustmrr" ||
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

function inferMvpEffortWindow(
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

function inferSoloFeasibilityScores(
  item: SignalItem,
  parsedRev: ParsedRevenueMetrics,
  unitPricing: ReturnType<typeof extractUnitPricingInfo>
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

function getFormFactorLabel(locale: Locale, item: SignalItem): string {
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
  if (topics.has("shopify")) {
    return locale === "zh"
      ? "Shopify 商家插件"
      : locale === "zh-TW"
        ? "Shopify 商家外掛"
        : locale === "ja"
          ? "Shopifyアプリ"
          : "Shopify Merchant App";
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

function getProofTierLabel(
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

function buildFounderVitals(params: {
  locale: Locale;
  item: SignalItem;
  metrics: SignalDossierMetrics;
  content: LocalizedSignalDossier;
  parsedRev: ParsedRevenueMetrics;
  unitPricing: ReturnType<typeof extractUnitPricingInfo>;
  userScale: ReturnType<typeof extractUserScaleSignal>;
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

function buildDerivedLocalizedDossier(params: {
  locale: Locale;
  item: SignalItem;
  benchmark?: SignalBenchmarkStats;
  metrics: SignalDossierMetrics;
  parsedRev: ParsedRevenueMetrics;
  unitPricing: ReturnType<typeof extractUnitPricingInfo>;
  userScale: ReturnType<typeof extractUserScaleSignal>;
}): LocalizedSignalDossier {
  const { locale, item, benchmark, metrics, parsedRev, unitPricing, userScale } =
    params;
  const entity = extractSignalEntityName(item, locale);
  const proof = getProofTierLabel(locale, item, parsedRev);
  const topics = new Set(item.topics ?? []);
  const validTopics = (item.topics ?? []).filter((slug): slug is TopicSlug =>
    isValidTopicSlug(slug)
  );
  const primaryNiche = validTopics[0]
    ? getTopicCopy(validTopics[0], locale).label
    : getSourceCopy(item.sourcePlatform, locale).shortLabel;
  const confirmedStr = metrics.techStackConfirmed.join(" / ");
  const recStr = metrics.techStackRecommended.join(" + ");
  const formFactor = getFormFactorLabel(locale, item);

  const safeEnText = (raw: string, fallback: string): string =>
    locale === "en" && CJK_CHAR_RE.test(raw) ? fallback : raw;

  const whatClean = safeEnText(
    item.whatItIs,
    "Solves a focused operational bottleneck for niche SMB or indie users."
  );
  const bizClean = safeEnText(
    item.businessSignal,
    "Demonstrates clear monetization traction and willingness to pay."
  );
  const takeawayClean = safeEnText(
    item.indieTakeaway,
    "Carve out a narrower vertical workflow and validate willingness to pay early."
  );

  if (locale === "zh") {
    const revFact =
      parsedRev.monthlyUsd !== null
        ? `月营收约 ${formatCompactUsd(parsedRev.monthlyUsd)}（年化 ${formatCompactUsd(parsedRev.monthlyUsd * 12)}）`
        : parsedRev.annualUsd !== null
          ? `年营收约 ${formatCompactUsd(parsedRev.annualUsd)}（折合月均 ${formatCompactUsd(Math.round(parsedRev.annualUsd / 12))}）`
          : item.sourcePlatform === "appstore"
            ? `已进入 App Store 畅销榜（${item.metricsBadge}），具备稳定移动端内购现金流`
            : unitPricing.summary
              ? `已公布定价（${unitPricing.summary}），但原帖暂未披露整体 MRR/ARR 流水`
              : "原帖暂未公开具体 MRR/ARR 或净利润报表，建议结合竞品与流量工具交叉核验";

    const profitabilityVerdict =
      metrics.profitabilityStatus === "verified_profitable"
        ? `依据「${proof}」，${entity} 已跑通正向现金流${unitPricing.profitMarginPct ? `（披露利润率约 ${unitPricing.profitMarginPct}%）` : ""}，商业闭环已验证。`
        : metrics.profitabilityStatus === "revenue_disclosed"
          ? `来源披露了明确收入信号（${proof}），但建议进一步核查留存率与获客成本后的真实净利。`
          : metrics.profitabilityStatus === "early_monetizing"
            ? `已上线收费方案（${unitPricing.summary ?? "商业定价"}），仍处于早期验证 PMF 与复购率阶段，尚未披露规模化利润。`
            : metrics.profitabilityStatus === "demand_only"
              ? `属于尚未被充分满足的真实买方痛点，已有明确预算意愿但尚未形成头部垄断产品。`
              : `当前以产品发布/技术热度为主，原帖未披露盈利数据，适合观察其后续付费转化机制。`;

    const userScaleAndTraction = userScale.explicitCount
      ? `信源提及规模指标「${userScale.explicitCount}」${userScale.engagementProxy ? `，社区互动热度 ${userScale.engagementProxy}` : ""}。`
      : userScale.estimatedPayingUsers !== null
        ? `原帖未公布精确总注册用户数；按已披露月收与客单价反推，活跃付费客户约 ~${userScale.estimatedPayingUsers.toLocaleString("en-US")} 名。`
        : userScale.engagementProxy
          ? `原帖未公开精确活跃/付费用户数，当前可核验的一手社区热度信号为「${userScale.engagementProxy}」。`
          : `原帖暂未公开 MAU、下载量或付费客户数，建议点击产品官网通过 Similarweb / 商店评论数做二次体量核查。`;

    const techStackAnalysis = confirmedStr
      ? `原帖可识别技术/生态组件：${confirmedStr}。定位为${formFactor}；若一人公司复刻 MVP，推荐极简低运维架构：${recStr}。`
      : `原帖未公开底层源码技术栈，从产品形态判断属于「${formFactor}」。一人公司低成本复刻建议采用：${recStr}，优先压低固定服务器与 API 变动成本。`;

    const risks: string[] = [];
    if (topics.has("chrome-extension") || topics.has("shopify") || item.sourcePlatform === "appstore") {
      risks.push("平台依赖风险：强绑定单一应用商店审核、抽成与 API 变更规则，上线前需预留独立站承接与合规冗余。");
    }
    if (topics.has("ai-agents") || /\b(?:ai|llm|gpt|claude|ocr|audio|video)\b/i.test(extractCombinedEnglishCorpus(item))) {
      risks.push("毛利与巨头挤压风险：若仅做浅层模型调用，易受大模型原生能力升级挤压且 Token 成本吞噬净利，必须沉淀垂直工作流与数据规则。");
    }
    if (unitPricing.hasLtd) {
      risks.push("买断制现金流风险：一次性买断（LTD）虽冷启动转化快，但需严控重算力用户的终身 API 成本上限（如自带 Key 或按月限额）。");
    }
    if (risks.length < 2) {
      risks.push("冷启动与留存风险：工具类产品容易陷入「用完即走」的高 Churn，需将单次工具嵌入每周高频工作流或团队协作节点。");
    }
    if (risks.length < 2) {
      risks.push("信息核验风险：社区自述数据可能存在幸存者偏差，投入开发前务必亲自试用竞品、核对定价页与近 30 天真实用户评价。");
    }

    const angles: string[] = [
      `核心切入方向：${takeawayClean}`,
      unitPricing.hasLtd
        ? "定价策略微创新：保留低门槛一次性通行证/买断档承接反订阅用户，同时为高频团队用户增加云同步月付档。"
        : "反订阅平替切口：针对海外成熟竞品涨价槽点，砍掉 80% 冗余功能，提供轻量版或本地优先的一次性买断/低价年付方案。",
      `垂直与区域套利：围绕「${primaryNiche}」赛道，把核心交付物适配到更窄的行业模板（如跨境电商、律所、财税、独立创作者）或日/中文等非英语高付费市场。`,
    ];

    const checklist: string[] = [
      "花 2 小时检索竞品 1~3 星差评（App Store / Chrome 商店 / Reddit / G2），提炼 3 个用户反复抱怨但竞品未修的痛点。",
      "搭建 1 页清晰展示痛点与定价的落地页（可附 Waitlist 或 $9 预售占位），去原帖同类社区发实测讨论贴验证前 10 个意向客户。",
      `严格限定首版仅做 1 个核心交付动作（目标 ${metrics.mvpWeeks} 内上线），跳过复杂权限与后台，跑通首笔真实收款后再扩功能。`,
    ];

    return {
      profitabilityVerdict,
      revenueAndPricing: `${revFact}。核心商业表现：${bizClean}`,
      userScaleAndTraction,
      techStackAnalysis,
      targetIcpAndTrigger: `目标场景聚焦于「${primaryNiche}」高频刚需用户：${whatClean}${benchmark ? `（该信号在同赛道 ${benchmark.peerCount} 例样本中评分 ${item.score.toFixed(1)}/10，位列全库前 ${benchmark.topPercentile}%）。` : ""}`,
      distributionPlaybook: topics.has("seo-growth")
        ? "核心依托长尾关键词与免费在线小工具矩阵承接高意图自然搜索流量，在导出/批量处理环节设置付费转化墙。"
        : topics.has("chrome-extension") || topics.has("shopify") || item.sourcePlatform === "appstore"
          ? "依托应用商店生态内高意图搜索词（ASO/商店 SEO）自然获客，配合精准场景演示短视频与社区口碑放大复利。"
          : item.sourcePlatform === "github"
            ? "通过 GitHub Trending 与开发者社区自传播完成冷启动，将高星开源内核转化为托管云或企业授权付费漏斗。"
            : "通过垂直社区痛点案例复盘与 Product Hunt / HN 种子首发拿到首批付费用户，再沉淀长尾 SEO 或内容复利获客。",
      replicationAngles: angles,
      risksAndRedFlags: risks.slice(0, 3),
      validationChecklist: checklist,
    };
  }

  if (locale === "zh-TW") {
    const zhDerived = buildDerivedLocalizedDossier({
      ...params,
      locale: "zh",
    });
    return {
      profitabilityVerdict: toTraditionalTwLight(zhDerived.profitabilityVerdict),
      revenueAndPricing: toTraditionalTwLight(zhDerived.revenueAndPricing),
      userScaleAndTraction: toTraditionalTwLight(zhDerived.userScaleAndTraction),
      techStackAnalysis: toTraditionalTwLight(zhDerived.techStackAnalysis),
      targetIcpAndTrigger: toTraditionalTwLight(zhDerived.targetIcpAndTrigger),
      distributionPlaybook: toTraditionalTwLight(zhDerived.distributionPlaybook),
      replicationAngles: zhDerived.replicationAngles.map(toTraditionalTwLight),
      risksAndRedFlags: zhDerived.risksAndRedFlags.map(toTraditionalTwLight),
      validationChecklist: zhDerived.validationChecklist.map(toTraditionalTwLight),
    };
  }

  if (locale === "ja") {
    const revFact =
      parsedRev.monthlyUsd !== null
        ? `月間収益は約${formatCompactUsd(parsedRev.monthlyUsd)}（年換算${formatCompactUsd(parsedRev.monthlyUsd * 12)}）`
        : parsedRev.annualUsd !== null
          ? `年間収益は約${formatCompactUsd(parsedRev.annualUsd)}（月平均${formatCompactUsd(Math.round(parsedRev.annualUsd / 12))}）`
          : item.sourcePlatform === "appstore"
            ? `App Store売上ランキング入り（${item.metricsBadge}）で安定したIAP課金が確認済み`
            : unitPricing.summary
              ? `料金体系（${unitPricing.summary}）は公開済みだが、総MRR/ARRは未公表`
              : "具体的なMRR/ARR・利益額は元記事で未公開。競合やトラフィック指標での追加確認を推奨";

    const profitabilityVerdict =
      metrics.profitabilityStatus === "verified_profitable"
        ? `「${proof}」により収益化が確認済み${unitPricing.profitMarginPct ? `（開示利益率 約${unitPricing.profitMarginPct}%）` : ""}。個人開発のベンチマークとして信頼度が高い案件です。`
        : metrics.profitabilityStatus === "revenue_disclosed"
          ? `収益シグナルが開示されています（${proof}）。継続率と集客コストを加味した実質利益率の確認が重要です。`
          : metrics.profitabilityStatus === "early_monetizing"
            ? `有料プラン（${unitPricing.summary ?? "商用課金"}）を展開中ですが、黒字規模は未公開の初期検証フェーズです。`
            : metrics.profitabilityStatus === "demand_only"
              ? `明確な課金意欲を伴う顧客課題シグナルであり、単機能ツールでの参入余地があります。`
              : `ローンチ初期または技術トラクション中心のシグナルで、収益実績は未公開です。`;

    const userScaleAndTraction = userScale.explicitCount
      ? `元情報で確認できる規模指標：「${userScale.explicitCount}」${userScale.engagementProxy ? `（コミュニティ指標：${userScale.engagementProxy}）` : ""}。`
      : userScale.estimatedPayingUsers !== null
        ? `正確な総ユーザー数は非公開ですが、収益と単価から推定すると有料顧客は約~${userScale.estimatedPayingUsers.toLocaleString("en-US")}人規模です。`
        : userScale.engagementProxy
          ? `正確なMAU・有料会員数は非公開。確認できる一次トラクションは「${userScale.engagementProxy}」です。`
          : "正確なユーザー数・DL数は元記事で未公開。公式サイトやストアレビュー数での補完確認を推奨します。";

    const techStackAnalysis = confirmedStr
      ? `確認できた技術・エコシステム要素：${confirmedStr}。形態は「${formFactor}」。ソロ開発の最小構成案：${recStr}。`
      : `元記事に内部スタックの明記はありませんが、形態は「${formFactor}」です。個人開発の低固定費構成としては ${recStr} が現実的です。`;

    return {
      profitabilityVerdict,
      revenueAndPricing: `${revFact}。商業メモ：${bizClean}`,
      userScaleAndTraction,
      techStackAnalysis,
      targetIcpAndTrigger: `「${primaryNiche}」領域の実務課題を解決：${whatClean}${benchmark ? `（同領域${benchmark.peerCount}件中スコア${item.score.toFixed(1)}/10・全体上位${benchmark.topPercentile}%）。` : ""}`,
      distributionPlaybook: topics.has("seo-growth")
        ? "ロングテール検索と無料ミニツール群で高意図ユーザーを集客し、エクスポートや自動化機能で有料転換する構造です。"
        : topics.has("chrome-extension") || topics.has("shopify") || item.sourcePlatform === "appstore"
          ? "ストア内検索（ASO/キーワード最適化）による自然な高意図流入を軸に、実演ショート動画とレビューで複利集客します。"
          : "専門コミュニティでの課題共有やProduct Hunt / HN初動で初期顧客を獲得し、SEOや口コミ定着へ繋げる導線です。",
      replicationAngles: [
        `最優先の参入切り口：${takeawayClean}`,
        "脱サブスク疲れ戦略：既存ツールの値上げ不満に対し、不要機能を削った買い切り（LTD）または低価格年額プランで差別化。",
        `日本・特定業種ローカライズ：「${primaryNiche}」の核となる機能を日本の商習慣・会計/ECツール連携へ特化させる余地があります。`,
      ],
      risksAndRedFlags: [
        "プラットフォーム依存リスク：特定ストア審査や外部API仕様変更の影響を受けるため、独自集客導線の併用が必要です。",
        "チャーン・単発利用リスク：一度使って終わるツールは解約率が高いため、週次の定常業務へ組み込む設計が不可欠です。",
        "API原価と大手内製化リスク：単純なLLMラッパーは粗利悪化と公式機能による代替リスクが高いため、業務固有ルールを差別化軸にしてください。",
      ],
      validationChecklist: [
        "競合の低評価レビュー（星1〜3）やReddit不満スレを2時間調査し、未解決の不満を3つ抽出する。",
        "価格と価値提案を明記した1ページLPを作成し、対象コミュニティで最初の10人の検証ユーザーを集める。",
        `初版は核となる1機能に絞り（目安 ${metrics.mvpWeeks}）、初回の有料決済を確認してから拡張する。`,
      ],
    };
  }

  // English — strictly zero CJK
  const revFact =
    parsedRev.monthlyUsd !== null
      ? `Disclosed monthly revenue around ${formatCompactUsd(parsedRev.monthlyUsd)} (~${formatCompactUsd(parsedRev.monthlyUsd * 12)}/yr)`
      : parsedRev.annualUsd !== null
        ? `Disclosed annual revenue around ${formatCompactUsd(parsedRev.annualUsd)} (~${formatCompactUsd(Math.round(parsedRev.annualUsd / 12))}/mo)`
        : item.sourcePlatform === "appstore"
          ? `Ranked on App Store Top Grossing charts, confirming recurring mobile IAP cashflow (exact USD not public)`
          : unitPricing.summary
            ? `Explicit pricing (${unitPricing.summary}) is live, though total MRR/ARR has not been publicly disclosed`
            : "Exact MRR/ARR and net profit are not disclosed in the primary post; cross-check pricing page and traffic signals";

  const profitabilityVerdict =
    metrics.profitabilityStatus === "verified_profitable"
      ? `Backed by ${proof}, ${entity} demonstrates validated revenue cashflow${unitPricing.profitMarginPct ? ` (~${unitPricing.profitMarginPct}% margin disclosed)` : ""}.`
      : metrics.profitabilityStatus === "revenue_disclosed"
        ? `Shows disclosed revenue metrics (${proof}); verify net margin after AI/infra spend and churn before replicating.`
        : metrics.profitabilityStatus === "early_monetizing"
          ? `Active commercial pricing (${unitPricing.summary ?? "paid tiers"}) is live, while profitability scale remains undisclosed.`
          : metrics.profitabilityStatus === "demand_only"
            ? `Represents a direct buyer pain signal with willingness-to-pay intent rather than an already monetized incumbent.`
            : `Primarily an early launch or developer traction signal with financials not yet publicly disclosed.`;

  const safeExplicitUsers =
    userScale.explicitCount && !CJK_CHAR_RE.test(userScale.explicitCount)
      ? userScale.explicitCount
      : null;
  const safeProxy =
    userScale.engagementProxy && !CJK_CHAR_RE.test(userScale.engagementProxy)
      ? userScale.engagementProxy
      : null;

  const userScaleAndTraction = safeExplicitUsers
    ? `Source cites scale metric "${safeExplicitUsers}"${safeProxy ? ` alongside community traction (${safeProxy})` : ""}.`
    : userScale.estimatedPayingUsers !== null
      ? `Exact total user count is undisclosed; dividing reported monthly revenue by unit price implies ~${userScale.estimatedPayingUsers.toLocaleString("en-US")} active paying customers.`
      : safeProxy
        ? `Exact MAU/customer count is not publicly disclosed; observable community traction is ${safeProxy}.`
        : "Exact user count, downloads, and active customer numbers are not disclosed in the source; check store reviews or web traffic to estimate scale.";

  const techStackAnalysis = confirmedStr
    ? `Observed stack/ecosystem signals: ${confirmedStr} (${formFactor}). For a lean $0-ops solo replica, pair ${recStr}.`
    : `Underlying source code stack is not explicitly disclosed (${formFactor}). A lean solo-founder replica fits well on ${recStr} to keep fixed hosting near $0.`;

  const risks: string[] = [];
  if (topics.has("chrome-extension") || topics.has("shopify") || item.sourcePlatform === "appstore") {
    risks.push("Platform policy risk: heavy reliance on a single store review queue, rev-share, or third-party API rules requires building owned distribution early.");
  }
  if (topics.has("ai-agents") || /\b(?:ai|llm|gpt|claude|ocr|audio|video)\b/i.test(extractCombinedEnglishCorpus(item))) {
    risks.push("Margin & commoditization risk: thin AI wrappers get squeezed by foundation model updates and API token costs — anchor value in vertical workflow lock-in.");
  }
  if (unitPricing.hasLtd) {
    risks.push("LTD unit-economics risk: lifetime deals convert fast at launch, so cap heavy recurring API/compute usage or use BYOK for power users.");
  }
  if (risks.length < 2) {
    risks.push("One-shot churn risk: single-task utilities suffer quick cancellations unless tied to a recurring weekly workflow or team export loop.");
  }
  if (risks.length < 2) {
    risks.push("Survivorship bias risk: self-reported community numbers can omit ad spend or refund rates — audit live reviews and pricing tiers before committing.");
  }

  return {
    profitabilityVerdict,
    revenueAndPricing: `${revFact}. Commercial note: ${bizClean}`,
    userScaleAndTraction,
    techStackAnalysis,
    targetIcpAndTrigger: `Focused on high-intent buyers in ${primaryNiche}: ${whatClean}${benchmark ? ` (Scores ${item.score.toFixed(1)}/10 across ${benchmark.peerCount} peers, Top ${benchmark.topPercentile}% overall).` : ""}`,
    distributionPlaybook: topics.has("seo-growth")
      ? "Captures high-intent organic search via programmatic SEO pages and free mini-tools, converting users at pro export or automation gates."
      : topics.has("chrome-extension") || topics.has("shopify") || item.sourcePlatform === "appstore"
        ? "Rides native marketplace keyword search (ASO / store discovery) paired with short-form workflow demos and review velocity."
        : item.sourcePlatform === "github"
          ? "Uses GitHub Trending and developer word-of-mouth for top-of-funnel adoption, converting teams into managed cloud or commercial tiers."
          : "Bootstraps initial buyers through targeted practitioner threads and Product Hunt / HN launches before compounding SEO or ecosystem referrals.",
    replicationAngles: [
      `Primary builder wedge: ${takeawayClean}`,
      unitPricing.hasLtd
        ? "Hybrid pricing wedge: keep a low-friction one-time pass for solo buyers while layering a recurring tier for automated/team sync."
        : "Anti-subscription wedge: unbundle the core 20% workflow from bloated incumbents with a simpler flat-rate or local-first alternative.",
      `Vertical & geo arbitrage: adapt this ${primaryNiche} workflow for a tighter high-LTV vertical (agencies, legal, e-commerce, finance) or localized non-English market.`,
    ],
    risksAndRedFlags: risks.slice(0, 3),
    validationChecklist: [
      "Spend 2 hours mining 1-to-3-star competitor reviews (App Store, Chrome Web Store, Reddit, G2) for 3 recurring unfixed complaints.",
      "Ship a 1-page offer with transparent pricing (waitlist or paid pre-order) and validate demand with 10 real practitioners in the target community.",
      `Constrain v1 strictly to one painful job-to-be-done (target ${metrics.mvpWeeks}) and validate first real payment before expanding scope.`,
    ],
  };
}

export function deriveCalculatorSeed(
  item: SignalItem,
  parsedRev: ParsedRevenueMetrics,
  unitPricing: ReturnType<typeof extractUnitPricingInfo>,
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

function sanitizeStoredString(
  raw: unknown,
  locale: Locale,
  fallback: string,
  maxLen = 420
): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (locale === "en" && CJK_CHAR_RE.test(trimmed)) return fallback;
  return trimmed.slice(0, maxLen);
}

function sanitizeStoredList(
  raw: unknown,
  locale: Locale,
  fallback: string[],
  maxItems = 3
): string[] {
  if (!Array.isArray(raw)) return fallback;
  const cleaned = raw
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter((v) => v.length >= 6 && (locale !== "en" || !CJK_CHAR_RE.test(v)))
    .slice(0, maxItems)
    .map((v) => v.slice(0, 260));
  return cleaned.length > 0 ? cleaned : fallback;
}

/**
 * Resolves the complete Signal Detail Dossier (`ResolvedSignalDossier`):
 * - Uses offline-distilled `signal_dossiers` content when available (`source: "llm"`).
 * - Automatically degrades to truthful deterministic extraction (`source: "derived"`) for
 *   historical records without a dossier row yet (zero broken pages, < 0.2ms Worker CPU).
 * - Strictly guarantees zero CJK leakage when `locale === "en"`.
 */
export function resolveSignalDossier(params: {
  locale: Locale;
  item: SignalItem;
  benchmark?: SignalBenchmarkStats;
  stored?: StoredSignalDossierInput | null;
}): ResolvedSignalDossier {
  const { locale, item, benchmark, stored } = params;

  const parsedRev = parseSignalRevenueMetrics({
    sourcePlatform: item.sourcePlatform,
    metricsBadge: item.metricsBadge,
    enMetricsBadge: item.translations?.en?.metricsBadge,
    titleOrig: item.titleOrig,
    businessSignal: item.businessSignal,
    enBusinessSignal: item.translations?.en?.businessSignal,
  });
  const unitPricing = extractUnitPricingInfo(
    item,
    typeof stored?.metrics?.pricingSummary === "string"
      ? stored.metrics.pricingSummary
      : undefined
  );
  const userScale = extractUserScaleSignal(item, parsedRev, unitPricing);
  const detectedConfirmedStack = extractConfirmedTechStack(item);
  const detectedRecommendedStack = inferRecommendedSoloStack(item);

  const defaultMetrics: SignalDossierMetrics = {
    profitabilityStatus: inferProfitabilityStatus(item, parsedRev, unitPricing),
    ...(unitPricing.summary ? { pricingSummary: unitPricing.summary } : {}),
    ...(userScale.explicitCount ? { userScaleCompact: userScale.explicitCount } : {}),
    techStackConfirmed: detectedConfirmedStack,
    techStackRecommended: detectedRecommendedStack,
    mvpWeeks: inferMvpEffortWindow(item, detectedConfirmedStack),
    scores: inferSoloFeasibilityScores(item, parsedRev, unitPricing),
    ...(item.crossVerifiedPlatforms?.length
      ? { crossVerifiedPlatforms: item.crossVerifiedPlatforms }
      : {}),
    ...(item.isMilestoneReentry ? { isMilestoneReentry: true } : {}),
  };

  const UNDISCLOSED_PLACEHOLDER_RE =
    /^(?:undisclosed|unknown|n\/?a|none|null|not\s+(?:publicly\s+)?disclosed|unspecified|unverified|tbd|[-—]+)$/i;
  const pickCompactMetric = (raw: unknown, fb?: string): string | undefined => {
    if (typeof raw === "string") {
      const clean = raw.trim();
      if (clean && !UNDISCLOSED_PLACEHOLDER_RE.test(clean)) {
        return clean.slice(0, 48);
      }
    }
    return fb;
  };

  const storedMetrics = stored?.metrics ?? null;
  const resolvedProfitStatus: ProfitabilityStatus =
    defaultMetrics.profitabilityStatus === "verified_profitable"
      ? "verified_profitable"
      : storedMetrics?.profitabilityStatus &&
          VALID_PROFIT_STATUSES.has(storedMetrics.profitabilityStatus) &&
          (storedMetrics.profitabilityStatus !== "demand_only" ||
            item.category === "pain_point")
        ? storedMetrics.profitabilityStatus
        : defaultMetrics.profitabilityStatus;

  const rawPricingSummary = pickCompactMetric(
    storedMetrics?.pricingSummary,
    defaultMetrics.pricingSummary
  );
  const safePricingSummary =
    locale === "en" && rawPricingSummary && CJK_CHAR_RE.test(rawPricingSummary)
      ? defaultMetrics.pricingSummary &&
        !CJK_CHAR_RE.test(defaultMetrics.pricingSummary)
        ? defaultMetrics.pricingSummary
        : undefined
      : rawPricingSummary;

  const filterTechForLocale = (list: string[]): string[] =>
    locale === "en" ? list.filter((t) => !CJK_CHAR_RE.test(t)) : list;

  const mergedMetrics: SignalDossierMetrics = {
    profitabilityStatus: resolvedProfitStatus,
    pricingSummary: safePricingSummary,
    userScaleCompact: pickCompactMetric(
      storedMetrics?.userScaleCompact,
      defaultMetrics.userScaleCompact
    ),
    techStackConfirmed: filterTechForLocale(
      dedupeStrings(
        [
          ...(Array.isArray(storedMetrics?.techStackConfirmed)
            ? storedMetrics.techStackConfirmed
            : []),
          ...defaultMetrics.techStackConfirmed,
        ],
        5
      )
    ),
    techStackRecommended:
      Array.isArray(storedMetrics?.techStackRecommended) &&
      storedMetrics.techStackRecommended.length > 0
        ? filterTechForLocale(
            dedupeStrings(storedMetrics.techStackRecommended, 5)
          )
        : filterTechForLocale(defaultMetrics.techStackRecommended),
    mvpWeeks:
      storedMetrics?.mvpWeeks && VALID_MVP_WINDOWS.has(storedMetrics.mvpWeeks)
        ? storedMetrics.mvpWeeks
        : defaultMetrics.mvpWeeks,
    scores: {
      buildSpeed: clampScore(
        storedMetrics?.scores?.buildSpeed,
        defaultMetrics.scores.buildSpeed
      ),
      grossMargin: clampScore(
        storedMetrics?.scores?.grossMargin,
        defaultMetrics.scores.grossMargin
      ),
      distributionEase: clampScore(
        storedMetrics?.scores?.distributionEase,
        defaultMetrics.scores.distributionEase
      ),
      moatStrength: clampScore(
        storedMetrics?.scores?.moatStrength,
        defaultMetrics.scores.moatStrength
      ),
    },
    crossVerifiedPlatforms:
      Array.isArray(storedMetrics?.crossVerifiedPlatforms) &&
      storedMetrics.crossVerifiedPlatforms.length > 0
        ? storedMetrics.crossVerifiedPlatforms
        : defaultMetrics.crossVerifiedPlatforms,
    isMilestoneReentry:
      typeof storedMetrics?.isMilestoneReentry === "boolean"
        ? storedMetrics.isMilestoneReentry
        : defaultMetrics.isMilestoneReentry,
  };

  const derivedContent = buildDerivedLocalizedDossier({
    locale,
    item,
    benchmark,
    metrics: mergedMetrics,
    parsedRev,
    unitPricing,
    userScale,
  });

  const rawContent = stored?.content ?? null;
  const hasStoredLlmContent = Boolean(
    rawContent &&
      (typeof rawContent.profitabilityVerdict === "string" &&
        rawContent.profitabilityVerdict.trim().length > 8) &&
      (typeof rawContent.techStackAnalysis === "string" &&
        rawContent.techStackAnalysis.trim().length > 8)
  );

  const convertIfNeeded = (val: string): string =>
    locale === "zh-TW" && stored?.needsLightTwConvert
      ? toTraditionalTwLight(val)
      : val;

  const finalContent: LocalizedSignalDossier = hasStoredLlmContent
    ? {
        profitabilityVerdict: convertIfNeeded(
          sanitizeStoredString(
            rawContent?.profitabilityVerdict,
            locale,
            derivedContent.profitabilityVerdict
          )
        ),
        revenueAndPricing: convertIfNeeded(
          sanitizeStoredString(
            rawContent?.revenueAndPricing,
            locale,
            derivedContent.revenueAndPricing
          )
        ),
        userScaleAndTraction: convertIfNeeded(
          sanitizeStoredString(
            rawContent?.userScaleAndTraction,
            locale,
            derivedContent.userScaleAndTraction
          )
        ),
        techStackAnalysis: convertIfNeeded(
          sanitizeStoredString(
            rawContent?.techStackAnalysis,
            locale,
            derivedContent.techStackAnalysis
          )
        ),
        targetIcpAndTrigger: convertIfNeeded(
          sanitizeStoredString(
            rawContent?.targetIcpAndTrigger,
            locale,
            derivedContent.targetIcpAndTrigger
          )
        ),
        distributionPlaybook: convertIfNeeded(
          sanitizeStoredString(
            rawContent?.distributionPlaybook,
            locale,
            derivedContent.distributionPlaybook
          )
        ),
        replicationAngles: sanitizeStoredList(
          rawContent?.replicationAngles,
          locale,
          derivedContent.replicationAngles
        ).map(convertIfNeeded),
        risksAndRedFlags: sanitizeStoredList(
          rawContent?.risksAndRedFlags,
          locale,
          derivedContent.risksAndRedFlags
        ).map(convertIfNeeded),
        validationChecklist: sanitizeStoredList(
          rawContent?.validationChecklist,
          locale,
          derivedContent.validationChecklist
        ).map(convertIfNeeded),
      }
    : derivedContent;

  const vitals = buildFounderVitals({
    locale,
    item,
    metrics: mergedMetrics,
    content: finalContent,
    parsedRev,
    unitPricing,
    userScale,
  });

  const calculatorSeed = deriveCalculatorSeed(
    item,
    parsedRev,
    unitPricing,
    mergedMetrics.scores
  );

  const aiMvpPrompt = buildAiMvpPrompt({
    locale,
    item,
    metrics: mergedMetrics,
    content: finalContent,
  });

  return {
    source: hasStoredLlmContent ? "llm" : "derived",
    metrics: mergedMetrics,
    content: finalContent,
    vitals,
    calculatorSeed,
    aiMvpPrompt,
    ...(stored?.updatedAt ? { updatedAt: stored.updatedAt } : {}),
  };
}
