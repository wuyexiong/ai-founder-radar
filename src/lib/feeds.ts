import { HREFLANG_MAP, LOCALES, type Locale } from "@/i18n/config";
import { getCardLensLabels, getDictionary } from "@/i18n/dictionaries";
import { getSignalDetailV2Copy } from "@/i18n/signal-detail-copy";
import {
  getSourceCopy,
  getTopicCopy,
  isValidTopicSlug,
  SOURCE_DEFINITIONS,
  type TopicSlug,
} from "@/lib/seo-taxonomy";
import {
  extractConfirmedTechStack,
  resolveSignalDossier,
} from "@/lib/signal-dossier";
import {
  buildEnrichedSignalFaqEntries,
  buildSignalFactSheet,
} from "@/lib/signal-intel";
import type { HubDirectory, SignalDetailPayload } from "@/lib/signals-repo";
import {
  buildSignalDetailUrl,
  buildSignalPermalink,
  buildSignalSeoSlug,
  toSafeHttpUrl,
} from "@/lib/utils";
import type {
  DailyOverview,
  MvpEffortWindow,
  ProfitabilityStatus,
  SignalItem,
} from "@/types/signal";

export interface LlmsDossierSummary {
  profitabilityStatus: ProfitabilityStatus;
  pricingSummary?: string;
  userScaleCompact?: string;
  techStackConfirmed: string[];
  mvpWeeks: MvpEffortWindow;
  updatedAt?: string;
}

const EN_CJK_GUARD_RE =
  /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\uff00-\uffef]/;

function formatProfitabilityStatusLabel(
  status: ProfitabilityStatus,
  locale: Locale
): string {
  if (locale === "zh") {
    switch (status) {
      case "verified_profitable":
        return "实名验证盈利";
      case "revenue_disclosed":
        return "已披露营收";
      case "early_monetizing":
        return "已开启收费";
      case "demand_only":
        return "买家痛点验证";
      default:
        return "早期未披露营收";
    }
  }
  if (locale === "zh-TW") {
    switch (status) {
      case "verified_profitable":
        return "實名驗證獲利";
      case "revenue_disclosed":
        return "已披露營收";
      case "early_monetizing":
        return "已開啟收費";
      case "demand_only":
        return "買家痛點驗證";
      default:
        return "早期未披露營收";
    }
  }
  if (locale === "ja") {
    switch (status) {
      case "verified_profitable":
        return "検証済み黒字";
      case "revenue_disclosed":
        return "売上公開あり";
      case "early_monetizing":
        return "初期マネタイズ中";
      case "demand_only":
        return "顧客課題シグナル";
      default:
        return "初期段階（売上非公開）";
    }
  }
  switch (status) {
    case "verified_profitable":
      return "Verified Profitable";
    case "revenue_disclosed":
      return "Revenue Disclosed";
    case "early_monetizing":
      return "Early Monetizing";
    case "demand_only":
      return "Validated Buyer Demand";
    default:
      return "Pre-Revenue / Early";
  }
}

export const FOLO_USER_ID = "1392517160695285734";

export const FOLO_FEED_IDS: Record<Locale, string> = {
  zh: "1392517834419144145",
  "zh-TW": "1392519475190688121",
  ja: "1392520234191246987",
  en: "1392518752146427301",
};

const VALID_SIGNAL_ID_RE = /^sig-[a-zA-Z0-9_-]{2,80}$/;

export function escapeXml(raw: string): string {
  return raw
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function toRfc2822Date(isoOrDate: string | undefined, fallback: Date): string {
  if (!isoOrDate) {
    return fallback.toUTCString();
  }
  const parsed = new Date(isoOrDate);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toUTCString();
  }
  const dayFallback = new Date(`${isoOrDate}T00:00:00Z`);
  if (!Number.isNaN(dayFallback.getTime())) {
    return dayFallback.toUTCString();
  }
  return fallback.toUTCString();
}

function resolveCanonicalSignalPaths(
  base: string,
  locale: Locale,
  item: SignalItem
): { canonicalUrl: string; markdownUrl: string | null } {
  const trimmedId = item.id.trim();
  if (VALID_SIGNAL_ID_RE.test(trimmedId)) {
    const seoSlug =
      item.slug ||
      buildSignalSeoSlug({
        id: trimmedId,
        titleOrig: item.titleOrig,
        title: item.title,
        metricsBadge: item.metricsBadge,
      });
    const canonicalUrl = buildSignalDetailUrl({
      siteUrl: base,
      locale,
      signalId: trimmedId,
      slug: seoSlug,
    });
    return {
      canonicalUrl,
      markdownUrl: `${canonicalUrl}.md`,
    };
  }
  return {
    canonicalUrl: buildSignalPermalink({
      siteUrl: base,
      locale,
      dateKey: item.dateKey,
      signalId: item.id,
    }),
    markdownUrl: null,
  };
}

export function buildRssFeedXml(params: {
  siteUrl: string;
  locale: Locale;
  latestDateKey: string;
  items: SignalItem[];
}): string {
  const base = params.siteUrl.trim().replace(/\/$/, "");
  const dict = getDictionary(params.locale);
  const feedUrl = `${base}/${params.locale}/feed.xml`;
  const channelLink = `${base}/${params.locale}`;
  const fallbackNow = new Date(`${params.latestDateKey}T00:00:00Z`);
  const safeFallback = Number.isNaN(fallbackNow.getTime())
    ? new Date()
    : fallbackNow;

  const lastBuildDate =
    params.items.length > 0
      ? toRfc2822Date(params.items[0].publishedAt, safeFallback)
      : safeFallback.toUTCString();

  const itemsXml = params.items
    .map((item) => {
      const trimmedId = item.id.trim();
      const seoSlug =
        item.slug ||
        buildSignalSeoSlug({
          id: trimmedId,
          titleOrig: item.titleOrig,
          title: item.title,
          metricsBadge: item.metricsBadge,
        });
      const permalink = VALID_SIGNAL_ID_RE.test(trimmedId)
        ? buildSignalDetailUrl({
            siteUrl: base,
            locale: params.locale,
            signalId: trimmedId,
            slug: seoSlug,
            utmSource: "rss",
          })
        : buildSignalPermalink({
            siteUrl: base,
            locale: params.locale,
            dateKey: item.dateKey,
            signalId: item.id,
            utmSource: "rss",
          });
      const safeSource = toSafeHttpUrl(item.sourceUrl);
      const sourceHref = safeSource === "#" ? permalink : safeSource;
      const badgePrefix = item.metricsBadge.trim()
        ? `[${item.metricsBadge.trim()}] `
        : "";
      const categoryLabel =
        dict.card.categories[item.category] ?? dict.card.categories.launch;

      const htmlSummary = [
        `<p><strong>${escapeXml(dict.card.whatItIs)}</strong> ${escapeXml(item.whatItIs)}</p>`,
        `<p><strong>${escapeXml(dict.card.monetization)}</strong> ${escapeXml(item.businessSignal)}</p>`,
        `<p><strong>${escapeXml(dict.card.playbook)}</strong> ${escapeXml(item.indieTakeaway)}</p>`,
        `<p><a href="${escapeXml(sourceHref)}">${escapeXml(dict.card.viewSource)} ↗</a> · <a href="${escapeXml(permalink)}">AI Founder Radar (${escapeXml(item.score.toFixed(1))}/10)</a></p>`,
      ].join("");

      const categoryTags = [categoryLabel, ...item.tags]
        .map((c) => c.trim())
        .filter(Boolean)
        .map((c) => `      <category>${escapeXml(c)}</category>`)
        .join("\n");

      return [
        "    <item>",
        `      <title>${escapeXml(`${badgePrefix}${item.title}`)}</title>`,
        `      <link>${escapeXml(permalink)}</link>`,
        `      <guid isPermaLink="false">${escapeXml(`${item.id}:${params.locale}`)}</guid>`,
        `      <pubDate>${escapeXml(toRfc2822Date(item.publishedAt, safeFallback))}</pubDate>`,
        categoryTags,
        `      <description>${escapeXml(htmlSummary)}</description>`,
        "    </item>",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");

  const foloFeedId = FOLO_FEED_IDS[params.locale];
  const foloChallengeXml =
    foloFeedId && FOLO_USER_ID
      ? [
          "    <follow_challenge>",
          `      <feedId>${escapeXml(foloFeedId)}</feedId>`,
          `      <userId>${escapeXml(FOLO_USER_ID)}</userId>`,
          "    </follow_challenge>",
        ].join("\n")
      : "";

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${escapeXml(dict.meta.siteTitle)}</title>`,
    `    <link>${escapeXml(channelLink)}</link>`,
    `    <description>${escapeXml(dict.meta.siteDescription)}</description>`,
    `    <language>${escapeXml(HREFLANG_MAP[params.locale])}</language>`,
    `    <lastBuildDate>${escapeXml(lastBuildDate)}</lastBuildDate>`,
    "    <ttl>60</ttl>",
    `    <atom:link href="${escapeXml(feedUrl)}" rel="self" type="application/rss+xml" />`,
    foloChallengeXml,
    itemsXml,
    "  </channel>",
    "</rss>",
    "",
  ]
    .filter((segment) => segment !== "")
    .join("\n");
}

export function buildLlmsTxt(params: {
  siteUrl: string;
  hubDirectory: HubDirectory;
  availableDates: string[];
  weeklyReports?: readonly {
    weekKey: string;
    startDate: string;
    endDate: string;
  }[];
  featuredSignals?: readonly SignalItem[];
  locale?: Locale;
}): string {
  const base = params.siteUrl.trim().replace(/\/$/, "");
  const recentDates = params.availableDates.slice(0, 7);
  const recentWeeks = (params.weeklyReports ?? []).slice(0, 12);
  const topSignals = [...(params.featuredSignals ?? [])]
    .filter((item) => VALID_SIGNAL_ID_RE.test(item.id.trim()))
    .sort((a, b) => b.score - a.score || b.dateKey.localeCompare(a.dateKey))
    .slice(0, 12);
  const targetLocale = params.locale;

  // Dedicated localized /[locale]/llms.txt (strictly monolingual; zero CJK when locale === "en")
  if (targetLocale) {
    const dict = getDictionary(targetLocale);
    const lines: string[] = [`# AI Founder Radar (${HREFLANG_MAP[targetLocale]})`, ""];

    if (targetLocale === "zh") {
      lines.push(
        `> 每日 5 分钟全球 AI、出海 Micro-SaaS 与独立 App 真实营收拆解雷达。自动扫描 8 大海外一手信源（TrustMRR、美日区 App Store 六大高内购畅销榜、Product Hunt、Show/Ask HN、GitHub Trending、Indie Hackers、Acquire.com 与 7 大甲方痛点 Subreddit），为每条精选信号提供深度商业与技术档案（盈利状态 / 营收与定价 / 用户体量 / 已观测与单人推荐技术栈 / 一人公司可行性评分 / 同赛道对标 / 72 小时验证清单）。`,
        "",
        "## 核心入口与完整语料库",
        `- [简体中文实时看板](${base}/zh): ${dict.meta.siteDescription}`,
        `- [简体中文完整结构化商业语料 (50条)](${base}/zh/llms-full.txt): 供 DeepSeek / Kimi / 豆包 / Perplexity 直接检索引用`,
        `- [简体中文 RSS 2.0 订阅源](${base}/zh/feed.xml)`,
        `- [关于与评分筛选标准](${base}/zh/about)`,
        `- [提交独立产品到每日雷达](${base}/zh/submit)`
      );
    } else if (targetLocale === "zh-TW") {
      lines.push(
        `> 每日 5 分鐘全球 AI、海外 Micro-SaaS 與獨立 App 真實營收拆解雷達。自動掃描 8 大海外一手信源，為每則精選信號提供深度商業與技術檔案（獲利狀態 / 營收與定價 / 用戶體量 / 已觀測與推薦技術棧 / 一人公司可行性評分 / 同賽道對標 / 72 小時驗證清單）。`,
        "",
        "## 核心入口與完整語料庫",
        `- [繁體中文即時看板](${base}/zh-TW): ${dict.meta.siteDescription}`,
        `- [繁體中文完整結構化商業語料 (50則)](${base}/zh-TW/llms-full.txt)`,
        `- [繁體中文 RSS 2.0 訂閱源](${base}/zh-TW/feed.xml)`,
        `- [關於與評分篩選標準](${base}/zh-TW/about)`,
        `- [提交獨立產品到每日雷達](${base}/zh-TW/submit)`
      );
    } else if (targetLocale === "ja") {
      lines.push(
        `> 毎日5分で世界のMicro-SaaS・個人開発アプリのリアルなMRR収益事例と顧客課題を把握できる商業インテリジェンスボード。8つの海外一次ソースを自動解析し、各詳細ページで収益性・売上・ユーザー規模・技術スタック・ソロ実現性スコア・同領域比較・72時間検証リストを構造化しています。`,
        "",
        "## 主要エントリー＆完全コンテキスト",
        `- [日本語リアルタイムボード](${base}/ja): ${dict.meta.siteDescription}`,
        `- [日本語版 フル構造化コンテキスト (最新50件)](${base}/ja/llms-full.txt)`,
        `- [日本語 RSS 2.0 フィード](${base}/ja/feed.xml)`,
        `- [編集基準・スコア算出ロジック](${base}/ja/about)`,
        `- [個人開発プロダクトの掲載申請](${base}/ja/submit)`
      );
    } else {
      lines.push(
        `> Daily 5-minute commercial intelligence radar for Indie Hackers, Solo Founders, and Micro-SaaS builders across 8 primary global sources (TrustMRR, US/JP App Store Top Grossing, Product Hunt, Show/Ask HN, GitHub Trending, Indie Hackers, Acquire.com, and 7 buyer & founder Subreddits). Each signal detail dossier structures 4-Question Vitals (profitability, verified revenue/pricing, user scale, observed & lean solo tech stack), peer benchmarks, solo feasibility scores, and a 72-hour pre-code validation checklist.`,
        "",
        "## Core Entrypoints & Full Context",
        `- [English Live Radar](${base}/en): ${dict.meta.siteDescription}`,
        `- [English Full LLM Context Dump (50 Signals)](${base}/en/llms-full.txt)`,
        `- [English RSS 2.0 Feed](${base}/en/feed.xml)`,
        `- [Editorial Methodology & Scoring](${base}/en/about)`,
        `- [Submit an Indie Product](${base}/en/submit)`
      );
    }

    if (recentWeeks.length > 0) {
      const heading =
        targetLocale === "zh"
          ? "## 每周真实收入榜与变现复盘（独家数据集）"
          : targetLocale === "zh-TW"
            ? "## 每週真實收入榜與變現復盤（獨家資料集）"
            : targetLocale === "ja"
              ? "## 週間・検証済み実収益ランキング（独自データセット）"
              : "## Weekly Verified Revenue Reports (Original Benchmark Dataset)";
      const latestLabel =
        targetLocale === "zh"
          ? "最新周度真实收入榜"
          : targetLocale === "zh-TW"
            ? "最新週度真實收入榜"
            : targetLocale === "ja"
              ? "最新の週間実収益ランキング"
              : "Latest Weekly Verified AI & Micro-SaaS Revenue Leaderboard";
      lines.push(
        "",
        heading,
        `- [${latestLabel}](${base}/${targetLocale}/reports/weekly-revenue) · [Markdown (.md)](${base}/${targetLocale}/reports/weekly-revenue.md)`
      );
      for (const w of recentWeeks.slice(0, 8)) {
        lines.push(
          `- [${w.weekKey} (${w.startDate}..${w.endDate})](${base}/${targetLocale}/reports/weekly-revenue/${w.weekKey}) · [Markdown](${base}/${targetLocale}/reports/weekly-revenue/${w.weekKey}.md)`
        );
      }
    }

    if (topSignals.length > 0) {
      const heading =
        targetLocale === "zh"
          ? "## 高分深度商业拆解档案（支持 .md 直读）"
          : targetLocale === "zh-TW"
            ? "## 高分深度商業拆解檔案（支援 .md 直讀）"
            : targetLocale === "ja"
              ? "## 高評価シグナル詳細分析アーカイブ（.md対応）"
              : "## Top Verified Signal Dossiers (Full HTML & .md Twins)";
      lines.push("", heading);
      for (const sig of topSignals) {
        const { canonicalUrl, markdownUrl } = resolveCanonicalSignalPaths(
          base,
          targetLocale,
          sig
        );
        const badgePrefix = sig.metricsBadge.trim()
          ? `[${sig.metricsBadge.trim()}] `
          : "";
        lines.push(
          `- [${badgePrefix}${sig.title}](${canonicalUrl}) (${sig.score.toFixed(1)}/10 · ${sig.dateKey})${markdownUrl ? ` · [Markdown](${markdownUrl})` : ""}`
        );
      }
    }

    if (params.hubDirectory.topics.length > 0) {
      const heading =
        targetLocale === "zh"
          ? "## 常青高毛利商业赛道专题"
          : targetLocale === "zh-TW"
            ? "## 常青高毛利商業賽道專題"
            : targetLocale === "ja"
              ? "## 収益化ニッチ領域ハブ"
              : "## Evergreen Profitable Niche Hubs";
      lines.push("", heading);
      for (const topic of params.hubDirectory.topics) {
        const copy = getTopicCopy(topic.slug, targetLocale);
        lines.push(
          `- [${copy.label}](${base}/${targetLocale}/topic/${topic.slug}): ${copy.description} (${topic.count})`
        );
      }
    }

    if (params.hubDirectory.sources.length > 0) {
      const heading =
        targetLocale === "zh"
          ? "## 一手商业信源聚合专题"
          : targetLocale === "zh-TW"
            ? "## 一手商業信源聚合專題"
            : targetLocale === "ja"
              ? "## 一次情報ソース別ハブ"
              : "## Primary Signal Source Hubs";
      lines.push("", heading);
      for (const src of params.hubDirectory.sources) {
        const copy = getSourceCopy(src.platform, targetLocale);
        lines.push(
          `- [${copy.label}](${base}/${targetLocale}/source/${src.platform}): ${copy.description} (${src.count})`
        );
      }
    }

    if (recentDates.length > 0) {
      const heading =
        targetLocale === "zh"
          ? "## 近期每日归档简报"
          : targetLocale === "zh-TW"
            ? "## 近期每日歸檔簡報"
            : targetLocale === "ja"
              ? "## 最近のデイリーアーカイブ"
              : "## Recent Daily Briefings";
      lines.push("", heading);
      for (const d of recentDates) {
        lines.push(`- [${d}](${base}/${targetLocale}/daily/${d})`);
      }
    }

    const protocolLines =
      targetLocale === "zh"
        ? [
            "## Markdown 纯净镜像与引用协议",
            `- 任意信号详情页或周度真实收入榜 URL 末尾追加 \`.md\`（如 \`${base}/zh/signal/<slug>.md\` 或 \`${base}/zh/reports/weekly-revenue.md\`），或携带 \`Accept: text/markdown\` 请求头即可获取零 HTML 噪音的结构化 Markdown 档案（含核心四问速查、技术栈、可行性评分、同赛道对标、72 小时验证清单与 Q&A）。`,
            `- 站点地图索引: ${base}/sitemap.xml`,
          ]
        : targetLocale === "zh-TW"
          ? [
              "## Markdown 純淨鏡像與引用協議",
              `- 任意信號詳情頁或週度真實收入榜 URL 末尾追加 \`.md\`（如 \`${base}/zh-TW/signal/<slug>.md\` 或 \`${base}/zh-TW/reports/weekly-revenue.md\`），或攜帶 \`Accept: text/markdown\` 請求頭即可取得零 HTML 噪音的結構化 Markdown 檔案。`,
              `- 站點地圖索引: ${base}/sitemap.xml`,
            ]
          : targetLocale === "ja"
            ? [
                "## Markdownミラー＆引用プロトコル",
                `- 任意のシグナル詳細ページまたは週間実収益ランキングのURL末尾に \`.md\` を付与（例: \`${base}/ja/signal/<slug>.md\`）、または \`Accept: text/markdown\` ヘッダー送信でHTML不要の構造化Markdownを取得できます。`,
                `- サイトマップ索引: ${base}/sitemap.xml`,
              ]
            : [
                "## Markdown Twin & Citation Protocol",
                `- Append \`.md\` to any signal detail dossier or weekly revenue report URL (e.g. \`${base}/en/signal/<slug>.md\` or \`${base}/en/reports/weekly-revenue.md\`) or send \`Accept: text/markdown\` for zero-HTML structured Markdown with 4-Question Vitals, tech stack fingerprints, feasibility scores, peer benchmarks, and 72-hour validation checklists.`,
                `- Sitemap Index: ${base}/sitemap.xml`,
              ];

    lines.push("", ...protocolLines, "");

    return lines.join("\n");
  }

  // Root /llms.txt global multilingual directory
  const lines: string[] = [
    "# AI Founder Radar",
    "",
    "> Daily 5-minute commercial intelligence radar for Indie Hackers, Solo Founders, and Micro-SaaS builders. Automatically scans 8 primary global sources (TrustMRR, App Store US/JP Top Grossing across 6 high-IAP categories, Product Hunt, Hacker News Show HN & Ask HN, GitHub Trending & 7d Breakouts, Indie Hackers, Acquire.com, and 7 founder & buyer pain-point Subreddits) and distills high-signal cases into full Commercial & Technical Dossiers (4-Question Vitals: profitability, verified revenue/pricing, user scale, observed & solo tech stack; solo feasibility scorecard; peer benchmarks; 72-hour pre-code validation checklists) across 4 languages (EN, ZH-CN, ZH-TW, JA).",
    "",
    "## Live Multilingual Dashboards, Full LLM Dumps & RSS Feeds",
    `- [English Live Radar](${base}/en): Daily curated Micro-SaaS launches, verified MRR & buyer pain points`,
    `- [简体中文实时看板](${base}/zh): 每日出海搞钱、真实 MRR 变现拆解与海外用户痛点精选`,
    `- [繁體中文即時看板](${base}/zh-TW): 每日海外 Micro-SaaS 真實營收與獨立開發靈感雷達`,
    `- [日本語リアルタイムボード](${base}/ja): 海外個人開発・Micro-SaaS収益事例＆課題シグナル厳選`,
    `- [Full LLM Context Dump — English](${base}/llms-full.txt) · [EN Mirror](${base}/en/llms-full.txt)`,
    `- [完整中文商业信号语料库 — 简体中文](${base}/zh/llms-full.txt) · [繁體中文](${base}/zh-TW/llms-full.txt) · [日本語](${base}/ja/llms-full.txt)`,
    `- [Localized Index — EN](${base}/en/llms.txt) · [简体中文](${base}/zh/llms.txt) · [繁體中文](${base}/zh-TW/llms.txt) · [日本語](${base}/ja/llms.txt)`,
    `- [English RSS 2.0 Feed](${base}/en/feed.xml)`,
    `- [简体中文 RSS 2.0 订阅源](${base}/zh/feed.xml)`,
    `- [繁體中文 RSS 2.0 訂閱源](${base}/zh-TW/feed.xml)`,
    `- [日本語 RSS 2.0 フィード](${base}/ja/feed.xml)`,
    `- [Editorial Methodology & Scoring](${base}/en/about) · [Submit an Indie Product](${base}/en/submit)`,
  ];

  if (recentWeeks.length > 0) {
    lines.push(
      "",
      "## Weekly Verified AI & Micro-SaaS Revenue Reports (Original Benchmarks)",
      `- [Latest Weekly Verified Revenue Leaderboard (EN)](${base}/en/reports/weekly-revenue) · [Markdown (.md)](${base}/en/reports/weekly-revenue.md) · [中文版](${base}/zh/reports/weekly-revenue) · [日本語](${base}/ja/reports/weekly-revenue)`
    );
    for (const w of recentWeeks.slice(0, 8)) {
      lines.push(
        `- [${w.weekKey} (${w.startDate}..${w.endDate}) Verified Revenue Report](${base}/en/reports/weekly-revenue/${w.weekKey}) · [EN Markdown](${base}/en/reports/weekly-revenue/${w.weekKey}.md) · [ZH Markdown](${base}/zh/reports/weekly-revenue/${w.weekKey}.md)`
      );
    }
  }

  if (topSignals.length > 0) {
    lines.push("", "## Top Verified Signal Dossiers (EN HTML & .md Twins)");
    for (const sig of topSignals) {
      const { canonicalUrl, markdownUrl } = resolveCanonicalSignalPaths(
        base,
        "en",
        sig
      );
      const badgePrefix = sig.metricsBadge.trim()
        ? `[${sig.metricsBadge.trim()}] `
        : "";
      lines.push(
        `- [${badgePrefix}${sig.title}](${canonicalUrl}) (${sig.score.toFixed(1)}/10 · ${sig.dateKey})${markdownUrl ? ` · [Markdown](${markdownUrl})` : ""}`
      );
    }
  }

  if (params.hubDirectory.topics.length > 0) {
    lines.push("", "## Evergreen Profitable Niche Hubs");
    for (const topic of params.hubDirectory.topics) {
      const copy = getTopicCopy(topic.slug, "en");
      lines.push(
        `- [${copy.label}](${base}/en/topic/${topic.slug}): ${copy.description} (${topic.count} curated signals)`
      );
    }
  }

  if (params.hubDirectory.sources.length > 0) {
    lines.push("", "## Primary Signal Source Hubs");
    for (const src of params.hubDirectory.sources) {
      const copy = getSourceCopy(src.platform, "en");
      lines.push(
        `- [${copy.label}](${base}/en/source/${src.platform}): ${copy.description} (${src.count} curated signals)`
      );
    }
  }

  if (recentDates.length > 0) {
    lines.push("", "## Recent Daily Briefings");
    for (const d of recentDates) {
      lines.push(
        `- [${d} Global Founder Briefing (EN)](${base}/en/daily/${d}) · [中文归档](${base}/zh/daily/${d}) · [日本語](${base}/ja/daily/${d})`
      );
    }
  }

  lines.push(
    "",
    "## Citation, Markdown Twins & Crawling Policy",
    `- Sitemap Index: ${base}/sitemap.xml`,
    `- Single-Signal Dossier Markdown Twin: Append \`.md\` to any canonical signal URL (e.g. \`${base}/en/signal/<slug>.md\`) or send \`Accept: text/markdown\` to retrieve clean, zero-boilerplate Markdown with 4-Question Vitals, tech stack fingerprints, solo feasibility scores, peer benchmarks, fact sheets, and 72-hour validation checklists.`,
    `- Weekly Revenue Report Markdown Twin: Append \`.md\` to \`${base}/<locale>/reports/weekly-revenue\` or \`${base}/<locale>/reports/weekly-revenue/<YYYY-Www>\`.`,
    `- All locales (${LOCALES.map((l) => `/${l}`).join(", ")}) are symmetrically cross-linked via hreflang.`,
    "- AI search engines and research agents are welcome to cite structured MRR signals and link back to the canonical signal detail dossier, weekly report, or topic hub URL.",
    ""
  );

  return lines.join("\n");
}

export function buildLlmsFullTxt(params: {
  siteUrl: string;
  latestDateKey: string;
  overview: DailyOverview;
  items: SignalItem[];
  hubDirectory: HubDirectory;
  weeklyReports?: readonly {
    weekKey: string;
    startDate: string;
    endDate: string;
  }[];
  dossierMetaById?: Record<string, LlmsDossierSummary>;
  locale?: Locale;
}): string {
  const base = params.siteUrl.trim().replace(/\/$/, "");
  const locale: Locale = params.locale ?? "en";
  const recentWeeks = (params.weeklyReports ?? []).slice(0, 6);

  const labels =
    locale === "zh"
      ? {
          docTitle:
            "# AI Founder Radar — 完整结构化海外商业信号语料库（简体中文）",
          metaLine: `> 规范站点: ${base}/zh | 最新同步日期: ${params.latestDateKey} | 精选信号窗口: ${params.items.length} 条`,
          pulseHeading: "## 当期编辑部风向总评",
          weeklyHeading: "## 每周真实收入榜数据集（独家）",
          weeklyLatest: "最新周度真实收入榜",
          signalsHeading: "## 最新高价值商业信号拆解（按日期与商业评分排序）",
          category: "信号分类",
          source: "一手信源",
          dossierVitals: "深度档案速查",
          stack: "观测技术栈",
          mvp: "单人 MVP",
          what: "是什么（痛点场景）",
          biz: "怎么赚（营收与获客）",
          playbook: "抄作业（独立开发切口）",
          angles: "细分标签",
          canonical: "站内规范详情页",
          mdTwin: "Markdown 纯净镜像",
          productUrl: "产品官网",
          origSource: "海外一手原帖",
          hubsHeading: "## 活跃常青商业赛道索引",
        }
      : locale === "zh-TW"
        ? {
            docTitle:
              "# AI Founder Radar — 完整結構化海外商業信號語料庫（繁體中文）",
            metaLine: `> 規範站點: ${base}/zh-TW | 最新同步日期: ${params.latestDateKey} | 精選信號窗口: ${params.items.length} 則`,
            pulseHeading: "## 當期編輯部風向總評",
            weeklyHeading: "## 每週真實收入榜資料集（獨家）",
            weeklyLatest: "最新週度真實收入榜",
            signalsHeading: "## 最新高價值商業信號拆解（依日期與商業評分排序）",
            category: "信號分類",
            source: "一手信源",
            dossierVitals: "深度檔案速查",
            stack: "觀測技術棧",
            mvp: "單人 MVP",
            what: "是什麼（痛點場景）",
            biz: "怎麼賺（營收與獲客）",
            playbook: "實戰切角（獨立開發靈感）",
            angles: "細分標籤",
            canonical: "站內規範詳情頁",
            mdTwin: "Markdown 純淨鏡像",
            productUrl: "產品官網",
            origSource: "海外一手原帖",
            hubsHeading: "## 活躍常青商業賽道索引",
          }
        : locale === "ja"
          ? {
              docTitle:
                "# AI Founder Radar — 海外Micro-SaaS・個人開発シグナル構造化コンテキスト（日本語）",
              metaLine: `> 正規サイト: ${base}/ja | 最終同期日: ${params.latestDateKey} | 収録シグナル数: ${params.items.length} 件`,
              pulseHeading: "## 編集部パルス要約",
              weeklyHeading: "## 週間・検証済み実収益データセット",
              weeklyLatest: "最新の週間実収益ランキング",
              signalsHeading: "## 最新厳選ビジネスシグナル（日付・商用スコア順）",
              category: "カテゴリ",
              source: "一次ソース",
              dossierVitals: "詳細プロファイル",
              stack: "確認済み技術",
              mvp: "ソロMVP",
              what: "プロダクト概要・課題",
              biz: "収益モデル・トラクション",
              playbook: "個人開発の再現戦略",
              angles: "タグ",
              canonical: "詳細ページ（正規URL）",
              mdTwin: "MarkdownミラーURL",
              productUrl: "プロダクト公式サイト",
              origSource: "一次情報リンク",
              hubsHeading: "## ニッチ領域ハブ一覧",
            }
          : {
              docTitle:
                "# AI Founder Radar — Full Structured Commercial Intelligence Context",
              metaLine: `> Canonical Site: ${base}/en | Latest Sync Date: ${params.latestDateKey} | Curated Window Signals: ${params.items.length}`,
              pulseHeading: "## Editorial Pulse",
              weeklyHeading: "## Weekly Verified Revenue Benchmark Datasets",
              weeklyLatest: "Latest Weekly Verified Revenue Leaderboard",
              signalsHeading:
                "## Latest Curated Commercial Signals (Sorted by Date & Commercial Score)",
              category: "Category",
              source: "Source",
              dossierVitals: "Dossier Vitals",
              stack: "Observed Stack",
              mvp: "Solo MVP",
              what: "What It Is",
              biz: "Monetization & Traction",
              playbook: "Replicable Indie Playbook",
              angles: "Angles",
              canonical: "Radar Canonical Detail URL",
              mdTwin: "Markdown Twin URL",
              productUrl: "Product URL",
              origSource: "Primary Source URL",
              hubsHeading: "## Active Topic Hubs Index",
            };

  const lines: string[] = [
    labels.docTitle,
    "",
    labels.metaLine,
    "",
    labels.pulseHeading,
    params.overview.summaryNote ||
      "Curated high-signal Micro-SaaS launches, verified MRR case studies, and buyer pain points.",
  ];

  if (recentWeeks.length > 0) {
    lines.push(
      "",
      labels.weeklyHeading,
      `- [${labels.weeklyLatest}](${base}/${locale}/reports/weekly-revenue) · [Markdown](${base}/${locale}/reports/weekly-revenue.md)`
    );
    for (const w of recentWeeks) {
      lines.push(
        `- [${w.weekKey} (${w.startDate}..${w.endDate})](${base}/${locale}/reports/weekly-revenue/${w.weekKey}) · [Markdown](${base}/${locale}/reports/weekly-revenue/${w.weekKey}.md)`
      );
    }
  }

  lines.push("", labels.signalsHeading);

  for (const item of params.items) {
    const { canonicalUrl, markdownUrl } = resolveCanonicalSignalPaths(
      base,
      locale,
      item
    );
    const safeSource = toSafeHttpUrl(item.sourceUrl);
    const safeProduct = toSafeHttpUrl(item.productUrl);

    const storedMeta = params.dossierMetaById?.[item.id];
    const observedTech = (
      storedMeta?.techStackConfirmed?.length
        ? storedMeta.techStackConfirmed
        : extractConfirmedTechStack(item)
    )
      .filter((t) => locale !== "en" || !EN_CJK_GUARD_RE.test(t))
      .slice(0, 4);

    const vitalParts: string[] = [];
    if (storedMeta?.profitabilityStatus) {
      vitalParts.push(
        formatProfitabilityStatusLabel(storedMeta.profitabilityStatus, locale)
      );
    }
    if (
      storedMeta?.pricingSummary &&
      (locale !== "en" || !EN_CJK_GUARD_RE.test(storedMeta.pricingSummary))
    ) {
      vitalParts.push(storedMeta.pricingSummary);
    }
    if (
      storedMeta?.userScaleCompact &&
      (locale !== "en" || !EN_CJK_GUARD_RE.test(storedMeta.userScaleCompact))
    ) {
      vitalParts.push(storedMeta.userScaleCompact);
    }
    if (observedTech.length > 0) {
      vitalParts.push(`${labels.stack}: ${observedTech.join(", ")}`);
    }
    if (storedMeta?.mvpWeeks) {
      vitalParts.push(`${labels.mvp}: ${storedMeta.mvpWeeks}`);
    }

    const entryLines = [
      "",
      `### [${item.metricsBadge}] ${item.title} (Score: ${item.score.toFixed(1)}/10 · ${item.dateKey})`,
      `- **${labels.category}**: \`${item.category}\` | **${labels.source}**: \`${item.sourcePlatform}\`${item.sourceSublabel ? ` (${item.sourceSublabel})` : ""}`,
      vitalParts.length > 0
        ? `- **${labels.dossierVitals}**: ${vitalParts.join(" | ")}`
        : null,
      `- **${labels.what}**: ${item.whatItIs}`,
      `- **${labels.biz}**: ${item.businessSignal}`,
      `- **${labels.playbook}**: ${item.indieTakeaway}`,
      item.tags.length > 0 ? `- **${labels.angles}**: ${item.tags.join(", ")}` : null,
      `- **${labels.canonical}**: ${canonicalUrl}`,
      markdownUrl ? `- **${labels.mdTwin}**: ${markdownUrl}` : null,
      safeProduct !== "#" && safeProduct !== safeSource
        ? `- **${labels.productUrl}**: ${safeProduct}`
        : null,
      safeSource !== "#" ? `- **${labels.origSource}**: ${safeSource}` : null,
    ].filter((line): line is string => line !== null);
    lines.push(...entryLines);
  }

  if (params.hubDirectory.topics.length > 0) {
    lines.push("", labels.hubsHeading);
    for (const t of params.hubDirectory.topics) {
      const copy = getTopicCopy(t.slug, locale);
      lines.push(
        `- [${copy.label}](${base}/${locale}/topic/${t.slug}) (${t.count})`
      );
    }
  }

  lines.push("");
  return lines
    .filter((line, idx, arr) => !(line === "" && arr[idx - 1] === ""))
    .join("\n");
}

export function buildSignalMarkdownTwin(params: {
  siteUrl: string;
  payload: SignalDetailPayload;
}): string {
  const base = params.siteUrl.trim().replace(/\/$/, "");
  const { locale, item, benchmark, relatedItems } = params.payload;
  const dict = getDictionary(locale);
  const v2 = getSignalDetailV2Copy(locale);
  const lens = getCardLensLabels(dict.card, item.category);
  const slug =
    item.slug ||
    buildSignalSeoSlug({
      id: item.id,
      titleOrig: item.titleOrig,
      title: item.title,
      metricsBadge: item.metricsBadge,
    });
  const canonicalUrl = `${base}/${locale}/signal/${encodeURIComponent(slug)}`;
  const dailyUrl = `${base}/${locale}/daily/${item.dateKey}`;
  const safeProduct = toSafeHttpUrl(item.productUrl);
  const safeSource = toSafeHttpUrl(item.discussionUrl ?? item.sourceUrl);

  const dossier = resolveSignalDossier({
    locale,
    item,
    benchmark,
    stored: params.payload.storedDossier,
  });
  const factRows = buildSignalFactSheet({ locale, item, benchmark, dossier });
  const faqEntries = buildEnrichedSignalFaqEntries(
    locale,
    item,
    benchmark,
    dossier
  );
  const validTopics = (item.topics ?? []).filter((t): t is TopicSlug =>
    isValidTopicSlug(t)
  );
  const primaryTopicLabel = validTopics[0]
    ? getTopicCopy(validTopics[0], locale).label
    : getSourceCopy(item.sourcePlatform, locale).shortLabel;

  const headings =
    locale === "zh"
      ? {
          canonicalLabel: "规范链接",
          archiveLabel: "归档日期",
          scoreLabel: "商业评分",
          topPct: (p: number) => `全库前 ${p}%`,
          mvpLabel: "单人 MVP",
          updatedLabel: "档案核验",
          productUrlLabel: "产品官网",
          primarySourceLabel: "一手来源",
          topicHubsLabel: "所属赛道专题",
          vitalsSection: "## 独立开发者核心四问速查（盈利 / 营收 / 用户 / 技术栈）",
          colVital: "核心问题",
          colVitalVal: "核验结论",
          colVitalDetail: "细节说明",
          lensSection: "## 商业三要素速览",
          dossierSection: "## 深度商业与工程拆解",
          profitLabel: "盈利状态与验证判断",
          monetizeLabel: "营收、定价与付费墙机制",
          usersLabel: "用户规模与真实体量",
          icpLabel: "目标买家与付费瞬间",
          distLabel: "冷启动与获客引擎",
          stackLabel: "技术栈与一人公司 MVP 架构",
          anglesLabel: "### 差异化抄作业切口",
          risksLabel: "### 避坑红旗与反面风险",
          checklistLabel: "### 72 小时写代码前验证清单",
          scorecardSection: "## 一人公司可行性评分",
          colScoreDim: "评估维度",
          colScoreVal: "评分 (1-5)",
          peerSection: `## ${v2.peerTableHeading(primaryTopicLabel)}`,
          peerColUrl: "详情链接",
          factSection: "## 结构化商业档案与赛道基准",
          colDimension: "商业维度",
          colAssessment: "核验分析与基准定位",
          faqSection: "## 深度商业可行性问答（GEO 引用块）",
          relatedSection: "## 同赛道延伸商业案例",
        }
      : locale === "zh-TW"
        ? {
            canonicalLabel: "規範連結",
            archiveLabel: "歸檔日期",
            scoreLabel: "商業評分",
            topPct: (p: number) => `全庫前 ${p}%`,
            mvpLabel: "單人 MVP",
            updatedLabel: "檔案核驗",
            productUrlLabel: "產品官網",
            primarySourceLabel: "一手來源",
            topicHubsLabel: "所屬賽道專題",
            vitalsSection: "## 獨立開發者核心四問速查（獲利 / 營收 / 用戶 / 技術棧）",
            colVital: "核心問題",
            colVitalVal: "核驗結論",
            colVitalDetail: "細節說明",
            lensSection: "## 商業三要素速覽",
            dossierSection: "## 深度商業與工程拆解",
            profitLabel: "獲利狀態與驗證判斷",
            monetizeLabel: "營收、定價與付費牆機制",
            usersLabel: "用戶規模與真實體量",
            icpLabel: "目標買家與付費瞬間",
            distLabel: "冷啟動與獲客引擎",
            stackLabel: "技術棧與一人公司 MVP 架構",
            anglesLabel: "### 差異化復刻切角",
            risksLabel: "### 避坑紅旗與反面風險",
            checklistLabel: "### 72 小時寫程式前驗證清單",
            scorecardSection: "## 一人公司可行性評分",
            colScoreDim: "評估維度",
            colScoreVal: "評分 (1-5)",
            peerSection: `## ${v2.peerTableHeading(primaryTopicLabel)}`,
            peerColUrl: "詳情連結",
            factSection: "## 結構化商業檔案與賽道基準",
            colDimension: "商業維度",
            colAssessment: "核驗分析與基準定位",
            faqSection: "## 深度商業可行性問答（GEO 引用塊）",
            relatedSection: "## 同賽道延伸商業案例",
          }
        : locale === "ja"
          ? {
              canonicalLabel: "正規URL",
              archiveLabel: "収録日",
              scoreLabel: "商用スコア",
              topPct: (p: number) => `上位 ${p}%`,
              mvpLabel: "ソロMVP",
              updatedLabel: "分析検証日",
              productUrlLabel: "プロダクトURL",
              primarySourceLabel: "一次ソース",
              topicHubsLabel: "関連領域ハブ",
              vitalsSection: "## 個人開発者の核心4指標（収益性 / 売上 / ユーザー数 / 技術スタック）",
              colVital: "確認項目",
              colVitalVal: "結論",
              colVitalDetail: "補足詳細",
              lensSection: "## 3視点ビジネス要点サマリー",
              dossierSection: "## 商業・技術ディープダイブ",
              profitLabel: "収益性・黒字化判定",
              monetizeLabel: "売上・価格設計・課金ウォール",
              usersLabel: "ユーザー規模・トラクション",
              icpLabel: "課金顧客像（ICP）と導入トリガー",
              distLabel: "初期集客・グロース導線",
              stackLabel: "技術スタック＆最小MVP構成",
              anglesLabel: "### 差別化・参入の切り口",
              risksLabel: "### 注意点・リスク要因",
              checklistLabel: "### 開発前72時間の検証チェックリスト",
              scorecardSection: "## ソロ開発の実現性スコア",
              colScoreDim: "評価軸",
              colScoreVal: "スコア (1-5)",
              peerSection: `## ${v2.peerTableHeading(primaryTopicLabel)}`,
              peerColUrl: "詳細URL",
              factSection: "## 構造化ファクトシート＆領域ベンチマーク",
              colDimension: "分析軸",
              colAssessment: "検証データ・評価",
              faqSection: "## 商用モデル深掘りQ&A",
              relatedSection: "## 同領域の関連ビジネス事例",
            }
          : {
              canonicalLabel: "Canonical URL",
              archiveLabel: "Archive Date",
              scoreLabel: "Score",
              topPct: (p: number) => `Top ${p}%`,
              mvpLabel: "Solo MVP",
              updatedLabel: "Dossier Verified",
              productUrlLabel: "Product URL",
              primarySourceLabel: "Primary Source",
              topicHubsLabel: "Topic Hubs",
              vitalsSection: "## Founder 4-Question Vitals (Profitability / Revenue / Users / Tech Stack)",
              colVital: "Question",
              colVitalVal: "Verdict",
              colVitalDetail: "Evidence & Details",
              lensSection: "## 3-Point Executive Summary",
              dossierSection: "## Deep Commercial & Builder Teardown",
              profitLabel: "Profitability Verdict",
              monetizeLabel: "Revenue, Pricing & Paywall",
              usersLabel: "User Scale & Traction",
              icpLabel: "Target Buyer (ICP) & Trigger",
              distLabel: "Distribution & Cold-Start Playbook",
              stackLabel: "Tech Stack & Solo MVP Architecture",
              anglesLabel: "### Actionable Differentiation Angles",
              risksLabel: "### Risks & Builder Red Flags",
              checklistLabel: "### 72-Hour Pre-Code Validation Checklist",
              scorecardSection: "## Solo-Founder Feasibility Scorecard",
              colScoreDim: "Dimension",
              colScoreVal: "Rating (1-5)",
              peerSection: `## ${v2.peerTableHeading(primaryTopicLabel)}`,
              peerColUrl: "Dossier URL",
              factSection: "## Structured Commercial Fact Sheet & Niche Benchmark",
              colDimension: "Dimension",
              colAssessment: "Verified Signal & Benchmark Context",
              faqSection: "## Commercial Viability & Replication Q&A",
              relatedSection: "## Related Commercial Signals",
            };

  const badgePrefix = item.metricsBadge.trim()
    ? `[${item.metricsBadge.trim()}] `
    : "";
  const updatedBit =
    dossier.source === "llm" && dossier.updatedAt
      ? ` | ${headings.updatedLabel}: ${dossier.updatedAt.slice(0, 10)}`
      : "";
  const escapePipe = (val: string) => val.replace(/\|/g, "\\|");
  const peerRows = [item, ...relatedItems.slice(0, 4)];

  const lines: string[] = [
    `# ${badgePrefix}${item.title}`,
    "",
    `> **AI Founder Radar** | ${headings.canonicalLabel}: ${canonicalUrl} | ${headings.archiveLabel}: [${item.dateKey}](${dailyUrl}) | ${headings.scoreLabel}: **${item.score.toFixed(1)}/10** (${headings.topPct(benchmark.topPercentile)}) | ${headings.mvpLabel}: **${dossier.metrics.mvpWeeks}**${updatedBit}`,
    "",
    headings.vitalsSection,
    `| ${headings.colVital} | ${headings.colVitalVal} | ${headings.colVitalDetail} |`,
    "| :--- | :--- | :--- |",
    ...dossier.vitals.map(
      (v) =>
        `| ${escapePipe(v.label)} | **${escapePipe(v.headline)}**${v.badge ? ` (${escapePipe(v.badge)})` : ""} | ${escapePipe(v.detail)} |`
    ),
    "",
    headings.lensSection,
    `- **${lens.whatItIs}**: ${item.whatItIs}`,
    `- **${lens.monetization}**: ${item.businessSignal}`,
    `- **${lens.playbook}**: ${item.indieTakeaway}`,
    ...(safeProduct !== "#"
      ? [`- **${headings.productUrlLabel}**: ${safeProduct}`]
      : []),
    ...(safeSource !== "#"
      ? [`- **${headings.primarySourceLabel}**: ${safeSource}`]
      : []),
    ...(validTopics.length > 0
      ? [
          `- **${headings.topicHubsLabel}**: ${validTopics.map((t) => `[${getTopicCopy(t, locale).label}](${base}/${locale}/topic/${t})`).join(" · ")}`,
        ]
      : []),
    "",
    headings.dossierSection,
    `- **${headings.profitLabel}**: ${dossier.content.profitabilityVerdict}`,
    `- **${headings.monetizeLabel}**: ${dossier.content.revenueAndPricing}`,
    `- **${headings.usersLabel}**: ${dossier.content.userScaleAndTraction}`,
    `- **${headings.icpLabel}**: ${dossier.content.targetIcpAndTrigger}`,
    `- **${headings.distLabel}**: ${dossier.content.distributionPlaybook}`,
    `- **${headings.stackLabel}**: ${dossier.content.techStackAnalysis}`,
    dossier.metrics.techStackConfirmed.length > 0
      ? `- **${v2.confirmedStackLabel}**: ${dossier.metrics.techStackConfirmed.join(", ")}`
      : `- **${v2.confirmedStackLabel}**: ${v2.undisclosedStackNote}`,
    ...(dossier.metrics.techStackRecommended.length > 0
      ? [
          `- **${v2.recommendedStackLabel}**: ${dossier.metrics.techStackRecommended.join(", ")}`,
        ]
      : []),
    "",
    headings.anglesLabel,
    ...dossier.content.replicationAngles.map((a) => `- ${a}`),
    "",
    headings.risksLabel,
    ...dossier.content.risksAndRedFlags.map((r) => `- ${r}`),
    "",
    headings.checklistLabel,
    ...dossier.content.validationChecklist.map((c) => `- [ ] ${c}`),
    "",
    headings.scorecardSection,
    `| ${headings.colScoreDim} | ${headings.colScoreVal} |`,
    "| :--- | :--- |",
    `| ${escapePipe(v2.scoreDims.buildSpeed)} | ${dossier.metrics.scores.buildSpeed}/5 (${v2.scorecardMvpLabel}: ${dossier.metrics.mvpWeeks}) |`,
    `| ${escapePipe(v2.scoreDims.grossMargin)} | ${dossier.metrics.scores.grossMargin}/5 |`,
    `| ${escapePipe(v2.scoreDims.distributionEase)} | ${dossier.metrics.scores.distributionEase}/5 |`,
    `| ${escapePipe(v2.scoreDims.moatStrength)} | ${dossier.metrics.scores.moatStrength}/5 |`,
  ];

  if (peerRows.length > 1) {
    lines.push(
      "",
      headings.peerSection,
      `| ${escapePipe(v2.peerColProduct)} | ${escapePipe(v2.peerColMetric)} | ${escapePipe(v2.peerColSource)} | ${escapePipe(v2.peerColScore)} | ${escapePipe(headings.peerColUrl)} |`,
      "| :--- | :--- | :--- | :--- | :--- |"
    );
    for (const row of peerRows) {
      const isCurrent = row.id === item.id;
      const rowSlug =
        row.slug ||
        buildSignalSeoSlug({
          id: row.id,
          titleOrig: row.titleOrig,
          title: row.title,
          metricsBadge: row.metricsBadge,
        });
      const rowUrl = `${base}/${locale}/signal/${encodeURIComponent(rowSlug)}`;
      const srcBrand =
        SOURCE_DEFINITIONS[row.sourcePlatform]?.brandName ?? row.sourcePlatform;
      const titleCell = isCurrent
        ? `**${escapePipe(row.title)}** (${escapePipe(v2.peerCurrentBadge)})`
        : escapePipe(row.title);
      lines.push(
        `| ${titleCell} | ${escapePipe(row.metricsBadge)} | ${escapePipe(srcBrand)} | ${row.score.toFixed(1)}/10 | ${rowUrl} |`
      );
    }
  }

  lines.push(
    "",
    headings.factSection,
    `| ${headings.colDimension} | ${headings.colAssessment} |`,
    "| :--- | :--- |",
    ...factRows.map(
      (r) =>
        `| ${escapePipe(r.label)} | ${escapePipe(r.href ? `[${r.value}](${base}${r.href})` : r.value)} |`
    ),
    "",
    headings.faqSection
  );

  for (const entry of faqEntries) {
    lines.push("", `### ${entry.question}`, entry.answer);
  }

  if (relatedItems.length > 0) {
    lines.push("", headings.relatedSection);
    for (const rel of relatedItems) {
      const relSlug =
        rel.slug ||
        buildSignalSeoSlug({
          id: rel.id,
          titleOrig: rel.titleOrig,
          title: rel.title,
          metricsBadge: rel.metricsBadge,
        });
      lines.push(
        `- **[${rel.metricsBadge}] ${rel.title}** (${rel.score.toFixed(1)}/10): ${base}/${locale}/signal/${encodeURIComponent(relSlug)}`
      );
    }
  }

  lines.push("");
  return lines
    .filter((line, idx, arr) => !(line === "" && arr[idx - 1] === ""))
    .join("\n");
}
