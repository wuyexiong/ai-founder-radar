import type { ParsedRevenueMetrics } from "@/lib/revenue-report";
import type { SignalItem } from "@/types/signal";
import {
  dedupeStrings,
  extractCombinedEnglishCorpus,
  type UnitPricingInfo,
  type UserScaleSignal,
} from "./types";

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
): UnitPricingInfo {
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
  unitPricing: UnitPricingInfo
): UserScaleSignal {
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
