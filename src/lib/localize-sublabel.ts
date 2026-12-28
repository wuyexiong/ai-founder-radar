import type { Locale } from "@/i18n/config";

type LocalizedText = Record<Locale, string>;

const EXACT_SUBLABEL_MAP: Record<string, LocalizedText> = {
  "TrustMRR 实名榜": {
    en: "Verified Leaderboard",
    zh: "实名验证榜",
    "zh-TW": "實名驗證榜",
    ja: "認証済み収益ランキング",
  },
  "TrustMRR 待售榜": {
    en: "Verified For Sale",
    zh: "实名待售榜",
    "zh-TW": "實名待售榜",
    ja: "認証済み売却案件",
  },
  "TrustMRR 飙升榜": {
    en: "Trending MRR",
    zh: "飙升榜",
    "zh-TW": "飆升榜",
    ja: "急上昇ランキング",
  },
  "TrustMRR 动态": {
    en: "Founder Updates",
    zh: "创始人动态",
    "zh-TW": "創辦人動態",
    ja: "開発者アップデート",
  },
  "GitHub 7日新锐": {
    en: "7d Breakout",
    zh: "7日新锐",
    "zh-TW": "7日新銳",
    ja: "7日間急上昇",
  },
  "GitHub Trending": {
    en: "Daily Trending",
    zh: "每日飙升",
    "zh-TW": "每日飆升",
    ja: "デイリートレンド",
  },
  "IH 营收快讯": {
    en: "Revenue Briefing",
    zh: "营收快讯",
    "zh-TW": "營收快訊",
    ja: "収益ニュース",
  },
  "IH 实战热帖": {
    en: "Founder Post",
    zh: "实战热帖",
    "zh-TW": "實戰熱帖",
    ja: "実践レポート",
  },
  "IH Build Board": {
    en: "Build Board",
    zh: "Build Board",
    "zh-TW": "Build Board",
    ja: "Build Board",
  },
  "Acquire 待售挂牌": {
    en: "For-Sale Listing",
    zh: "待售挂牌",
    "zh-TW": "待售掛牌",
    ja: "売却案件",
  },
  "Acquire SaaS 精选": {
    en: "SaaS Picks",
    zh: "SaaS 精选",
    "zh-TW": "SaaS 精選",
    ja: "SaaS 注目案件",
  },
  "Microns 微型并购": {
    en: "Micro-SaaS Listing",
    zh: "微型 SaaS 挂牌",
    "zh-TW": "微型 SaaS 掛牌",
    ja: "Micro-SaaS 売却案件",
  },
  "Microns 成交案例": {
    en: "Verified Exit",
    zh: "已成交案例",
    "zh-TW": "已成交案例",
    ja: "成約済み案件",
  },
  "Skool 付费订阅榜": {
    en: "Paid Subscription",
    zh: "付费订阅榜",
    "zh-TW": "付費訂閱榜",
    ja: "有料サブスク",
  },
  "Empire Flippers 审计挂牌": {
    en: "Audited Listing",
    zh: "审计挂牌",
    "zh-TW": "審計掛牌",
    ja: "監査済み売却案件",
  },
  "Empire Flippers 成交案例": {
    en: "Audited Exit",
    zh: "审计成交案例",
    "zh-TW": "審計成交案例",
    ja: "監査済み成約案件",
  },
  "Apify 付费 Actor 榜": {
    en: "Paid Actor",
    zh: "付费 Actor 榜",
    "zh-TW": "付費 Actor 榜",
    ja: "有料 Actor",
  },
  "Shopify 付费插件榜": {
    en: "Paid Merchant App",
    zh: "付费商家插件",
    "zh-TW": "付費商家外掛",
    ja: "有料マーチャントアプリ",
  },
  "Ask HN 痛点": {
    en: "Ask HN",
    zh: "Ask HN 痛点",
    "zh-TW": "Ask HN 痛點",
    ja: "Ask HN 課題",
  },
  "HN 创业讨论": {
    en: "HN Discussion",
    zh: "HN 创业讨论",
    "zh-TW": "HN 創業討論",
    ja: "HN 議論",
  },
  "US Productivity 异动": {
    en: "US Productivity Movers",
    zh: "美区效率异动",
    "zh-TW": "美區效率異動",
    ja: "US 仕事効率化急上昇",
  },
  "Community Launch": {
    en: "Community Launch",
    zh: "社区自荐",
    "zh-TW": "社群自薦",
    ja: "コミュニティ掲載",
  },
  "Featured Launch": {
    en: "Featured Launch",
    zh: "精选置顶",
    "zh-TW": "精選置頂",
    ja: "注目フィーチャー",
  },
};

const APPSTORE_PREFIX_MAP: Array<{
  pattern: RegExp;
  labels: LocalizedText;
}> = [
  {
    pattern: /^(?:美区效率畅销|US Productivity)\s*(#\d+)?$/i,
    labels: {
      en: "US Productivity",
      zh: "美区效率畅销",
      "zh-TW": "美區效率暢銷",
      ja: "US 仕事効率化",
    },
  },
  {
    pattern: /^(?:美区工具畅销|US Utilities)\s*(#\d+)?$/i,
    labels: {
      en: "US Utilities",
      zh: "美区工具畅销",
      "zh-TW": "美區工具暢銷",
      ja: "US ユーティリティ",
    },
  },
  {
    pattern: /^(?:美区摄影畅销|US Photo & Video)\s*(#\d+)?$/i,
    labels: {
      en: "US Photo & Video",
      zh: "美区摄影畅销",
      "zh-TW": "美區攝影暢銷",
      ja: "US 写真／ビデオ",
    },
  },
  {
    pattern: /^(?:美区健康畅销|US Health & Fitness)\s*(#\d+)?$/i,
    labels: {
      en: "US Health & Fitness",
      zh: "美区健康畅销",
      "zh-TW": "美區健康暢銷",
      ja: "US ヘルスケア／フィットネス",
    },
  },
  {
    pattern: /^(?:美区教育畅销|US Education)\s*(#\d+)?$/i,
    labels: {
      en: "US Education",
      zh: "美区教育畅销",
      "zh-TW": "美區教育暢銷",
      ja: "US 教育",
    },
  },
  {
    pattern: /^(?:美区商务畅销|US Business)\s*(#\d+)?$/i,
    labels: {
      en: "US Business",
      zh: "美区商务畅销",
      "zh-TW": "美區商務暢銷",
      ja: "US ビジネス",
    },
  },
  {
    pattern: /^(?:日区效率畅销|JP Productivity)\s*(#\d+)?$/i,
    labels: {
      en: "JP Productivity",
      zh: "日区效率畅销",
      "zh-TW": "日區效率暢銷",
      ja: "JP 仕事効率化",
    },
  },
  {
    pattern: /^(?:日区工具畅销|JP Utilities)\s*(#\d+)?$/i,
    labels: {
      en: "JP Utilities",
      zh: "日区工具畅销",
      "zh-TW": "日區工具暢銷",
      ja: "JP ユーティリティ",
    },
  },
  {
    pattern: /^(?:日区摄影畅销|JP Photo & Video)\s*(#\d+)?$/i,
    labels: {
      en: "JP Photo & Video",
      zh: "日区摄影畅销",
      "zh-TW": "日區攝影暢銷",
      ja: "JP 写真／ビデオ",
    },
  },
  {
    pattern: /^(?:日区健康畅销|JP Health & Fitness)\s*(#\d+)?$/i,
    labels: {
      en: "JP Health & Fitness",
      zh: "日区健康畅销",
      "zh-TW": "日區健康暢銷",
      ja: "JP ヘルスケア／フィットネス",
    },
  },
  {
    pattern: /^(?:日区教育畅销|JP Education)\s*(#\d+)?$/i,
    labels: {
      en: "JP Education",
      zh: "日区教育畅销",
      "zh-TW": "日區教育暢銷",
      ja: "JP 教育",
    },
  },
  {
    pattern: /^(?:日区商务畅销|JP Business)\s*(#\d+)?$/i,
    labels: {
      en: "JP Business",
      zh: "日区商务畅销",
      "zh-TW": "日區商務暢銷",
      ja: "JP ビジネス",
    },
  },
];

const HAS_CJK_RE =
  /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef\uac00-\ud7af]/;

const CROSS_VERIFY_SEGMENT_RE =
  /^(\+[A-Za-z0-9/ ]+?)\s*(?:交叉验证|交叉驗證|Cross-verified|クロス検証)$/i;

const MILESTONE_SEGMENT_RE =
  /^(?:增长里程碑|成長里程碑|Growth Milestone|成長マイルストーン)$/i;

function localizeSublabelSegment(
  segment: string,
  locale: Locale,
  fallbackTwConvert?: (text: string) => string
): string {
  const trimmed = segment.trim();
  if (!trimmed) return "";

  const exact = EXACT_SUBLABEL_MAP[trimmed];
  if (exact) {
    return exact[locale];
  }

  for (const entry of APPSTORE_PREFIX_MAP) {
    const match = trimmed.match(entry.pattern);
    if (match) {
      const rankSuffix = match[1] ? ` ${match[1]}` : "";
      return `${entry.labels[locale]}${rankSuffix}`;
    }
  }

  const crossMatch = trimmed.match(CROSS_VERIFY_SEGMENT_RE);
  if (crossMatch?.[1]) {
    const prefix = crossMatch[1].trim();
    switch (locale) {
      case "en":
        return `${prefix} Cross-verified`;
      case "zh":
        return `${prefix} 交叉验证`;
      case "zh-TW":
        return `${prefix} 交叉驗證`;
      case "ja":
        return `${prefix} クロス検証`;
    }
  }

  if (MILESTONE_SEGMENT_RE.test(trimmed)) {
    switch (locale) {
      case "en":
        return "Growth Milestone";
      case "zh":
        return "增长里程碑";
      case "zh-TW":
        return "成長里程碑";
      case "ja":
        return "成長マイルストーン";
    }
  }

  if (locale === "zh-TW" && fallbackTwConvert && HAS_CJK_RE.test(trimmed)) {
    return fallbackTwConvert(trimmed);
  }

  if (locale === "en" && HAS_CJK_RE.test(trimmed)) {
    return "";
  }

  return trimmed;
}

export function localizeSourceSublabel(
  rawSublabel: string | undefined | null,
  locale: Locale,
  fallbackTwConvert?: (text: string) => string
): string {
  const trimmed = (rawSublabel ?? "").trim();
  if (!trimmed) return "";

  if (trimmed.includes(" · ")) {
    const parts = trimmed
      .split(" · ")
      .map((part) => localizeSublabelSegment(part, locale, fallbackTwConvert))
      .filter(Boolean);
    return parts.join(" · ");
  }

  return localizeSublabelSegment(trimmed, locale, fallbackTwConvert);
}
