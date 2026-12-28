import { HREFLANG_MAP, LOCALES, type Locale } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { getSourceCopy, getTopicCopy } from "@/lib/seo-taxonomy";
import type { HubDirectory } from "@/lib/signals-repo";
import type { SignalItem } from "@/types/signal";
import {
  prioritizeSignalsForGeoContext,
  resolveCanonicalSignalPaths,
  sanitizeLocaleGeoText,
  VALID_SIGNAL_ID_RE,
} from "./shared";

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
  const topSignals = prioritizeSignalsForGeoContext(
    (params.featuredSignals ?? []).filter((item) =>
      VALID_SIGNAL_ID_RE.test(item.id.trim())
    ),
    {
      limit: 12,
      referenceDateKey: params.availableDates[0],
    }
  );
  const targetLocale = params.locale;

  // Dedicated localized /[locale]/llms.txt (strictly monolingual; zero CJK when locale === "en")
  if (targetLocale) {
    const dict = getDictionary(targetLocale);
    const lines: string[] = [
      `# AI Founder Radar (${HREFLANG_MAP[targetLocale]})`,
      "",
    ];

    if (targetLocale === "zh") {
      lines.push(
        `> 每日 5 分钟全球 AI、出海 Micro-SaaS 与独立 App 真实营收拆解雷达。自动扫描 14 路海外一手商业信源（TrustMRR、Empire Flippers、Acquire.com、Microns.io、美日区 App Store 六大畅销榜、Skool、Shopify App Store、Apify Store、Product Hunt、Show/Ask HN、GitHub Trending、Indie Hackers 与买家痛点 Subreddit），为每条精选信号提供深度商业与技术档案（盈利状态 / 营收与定价 / 用户体量 / 已观测与单人推荐技术栈 / 一人公司可行性评分 / 同赛道对标 / 72 小时验证清单）。`,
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
        `> 每日 5 分鐘全球 AI、海外 Micro-SaaS 與獨立 App 真實營收拆解雷達。自動掃描 14 路海外一手商業信源（含 TrustMRR、Empire Flippers、Acquire.com、Microns.io、App Store、Skool、Shopify Apps、Apify 等），為每則精選信號提供深度商業與技術檔案（獲利狀態 / 營收與定價 / 用戶體量 / 已觀測與推薦技術棧 / 一人公司可行性評分 / 同賽道對標 / 72 小時驗證清單）。`,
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
        `> 毎日5分で世界のMicro-SaaS・個人開発アプリのリアルなMRR収益事例と顧客課題を把握できる商業インテリジェンスボード。14の海外一次チャネル（TrustMRR、Empire Flippers、Acquire、Microns、App Store、Skool、Shopify Apps、Apify等）を自動解析し、各詳細ページで収益性・売上・ユーザー規模・技術スタック・ソロ実現性スコア・同領域比較・72時間検証リストを構造化しています。`,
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
        `> Daily 5-minute commercial intelligence radar for Indie Hackers, Solo Founders, and Micro-SaaS builders across 14 primary global channels (TrustMRR, Empire Flippers, Acquire.com, Microns.io, US/JP App Store Top Grossing, Skool, Shopify App Store, Apify Store, Product Hunt, Show/Ask HN, GitHub Trending, Indie Hackers, and buyer & founder Subreddits). Each signal detail dossier structures 4-Question Vitals (profitability, verified revenue/pricing, user scale, observed & lean solo tech stack), peer benchmarks, solo feasibility scores, and a 72-hour pre-code validation checklist.`,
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
        const cleanBadge = sanitizeLocaleGeoText(
          sig.metricsBadge.trim(),
          targetLocale
        );
        const badgePrefix = cleanBadge ? `[${cleanBadge}] ` : "";
        const cleanTitle =
          sanitizeLocaleGeoText(sig.title, targetLocale) || sig.id;
        lines.push(
          `- [${badgePrefix}${cleanTitle}](${canonicalUrl}) (${sig.score.toFixed(1)}/10 · ${sig.dateKey})${markdownUrl ? ` · [Markdown](${markdownUrl})` : ""}`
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
          `- [${copy.label}](${base}/${targetLocale}/topic/${topic.slug}) · [Markdown](${base}/${targetLocale}/topic/${topic.slug}.md): ${copy.description} (${topic.count})`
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
          `- [${copy.label}](${base}/${targetLocale}/source/${src.platform}) · [Markdown](${base}/${targetLocale}/source/${src.platform}.md): ${copy.description} (${src.count})`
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
            `- 信号详情页、赛道/信源专题页或周度真实收入榜 URL 末尾追加 \`.md\`（如 \`${base}/zh/signal/<slug>.md\`、\`${base}/zh/topic/<tag>.md\`、\`${base}/zh/reports/weekly-revenue.md\`），或对动态信号详情页与历史周报页发送 \`Accept: text/markdown\` 请求头即可获取零 HTML 噪音的结构化 Markdown 档案。`,
            `- 站点地图索引: ${base}/sitemap.xml`,
          ]
        : targetLocale === "zh-TW"
          ? [
              "## Markdown 純淨鏡像與引用協議",
              `- 信號詳情頁、賽道/信源專題頁或週度真實收入榜 URL 末尾追加 \`.md\`（如 \`${base}/zh-TW/signal/<slug>.md\`、\`${base}/zh-TW/topic/<tag>.md\`、\`${base}/zh-TW/reports/weekly-revenue.md\`），或對動態詳情頁與歷史週報頁攜帶 \`Accept: text/markdown\` 請求頭即可取得零 HTML 噪音的結構化 Markdown 檔案。`,
              `- 站點地圖索引: ${base}/sitemap.xml`,
            ]
          : targetLocale === "ja"
            ? [
                "## Markdownミラー＆引用プロトコル",
                `- シグナル詳細・ハブ・週間実収益ランキングのURL末尾に \`.md\` を付与（例: \`${base}/ja/signal/<slug>.md\`、\`${base}/ja/topic/<tag>.md\`、\`${base}/ja/reports/weekly-revenue.md\`）、または動的詳細ページ／過去週報ページへ \`Accept: text/markdown\` を送信するとHTML不要の構造化Markdownを取得できます。`,
                `- サイトマップ索引: ${base}/sitemap.xml`,
              ]
            : [
                "## Markdown Twin & Citation Protocol",
                `- Append \`.md\` to any signal detail, topic/source hub, or weekly revenue report URL (e.g. \`${base}/en/signal/<slug>.md\`, \`${base}/en/topic/<tag>.md\`, \`${base}/en/reports/weekly-revenue.md\`), or send \`Accept: text/markdown\` on dynamic \`/en/signal/<slug>\` and \`/en/reports/weekly-revenue/<YYYY-Www>\` routes for zero-HTML structured Markdown.`,
                `- Sitemap Index: ${base}/sitemap.xml`,
              ];

    lines.push("", ...protocolLines, "");

    return lines.join("\n");
  }

  // Root /llms.txt global multilingual directory
  const lines: string[] = [
    "# AI Founder Radar",
    "",
    "> Daily 5-minute commercial intelligence radar for Indie Hackers, Solo Founders, and Micro-SaaS builders. Automatically scans 14 primary global channels (TrustMRR, Empire Flippers, Acquire.com, Microns.io, App Store US/JP Top Grossing across 6 high-IAP categories, Skool, Shopify App Store, Apify Store, Product Hunt, Hacker News Show HN & Ask HN, GitHub Trending & 7d Breakouts, Indie Hackers, and founder & buyer pain-point Subreddits) and distills high-signal cases into full Commercial & Technical Dossiers (4-Question Vitals: profitability, verified revenue/pricing, user scale, observed & solo tech stack; solo feasibility scorecard; peer benchmarks; 72-hour pre-code validation checklists) across 4 languages (EN, ZH-CN, ZH-TW, JA).",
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
      const cleanBadge = sanitizeLocaleGeoText(sig.metricsBadge.trim(), "en");
      const badgePrefix = cleanBadge ? `[${cleanBadge}] ` : "";
      const cleanTitle = sanitizeLocaleGeoText(sig.title, "en") || sig.id;
      lines.push(
        `- [${badgePrefix}${cleanTitle}](${canonicalUrl}) (${sig.score.toFixed(1)}/10 · ${sig.dateKey})${markdownUrl ? ` · [Markdown](${markdownUrl})` : ""}`
      );
    }
  }

  if (params.hubDirectory.topics.length > 0) {
    lines.push("", "## Evergreen Profitable Niche Hubs");
    for (const topic of params.hubDirectory.topics) {
      const copy = getTopicCopy(topic.slug, "en");
      lines.push(
        `- [${copy.label}](${base}/en/topic/${topic.slug}) · [Markdown](${base}/en/topic/${topic.slug}.md): ${copy.description} (${topic.count} curated signals)`
      );
    }
  }

  if (params.hubDirectory.sources.length > 0) {
    lines.push("", "## Primary Signal Source Hubs");
    for (const src of params.hubDirectory.sources) {
      const copy = getSourceCopy(src.platform, "en");
      lines.push(
        `- [${copy.label}](${base}/en/source/${src.platform}) · [Markdown](${base}/en/source/${src.platform}.md): ${copy.description} (${src.count} curated signals)`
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
    `- Weekly Revenue Report & Hub Markdown Twins: Append \`.md\` to \`${base}/<locale>/reports/weekly-revenue\`, \`${base}/<locale>/reports/weekly-revenue/<YYYY-Www>\`, \`${base}/<locale>/topic/<tag>\`, or \`${base}/<locale>/source/<platform>\` (dynamic \`/<YYYY-Www>\` archives also support \`Accept: text/markdown\`).`,
    `- All locales (${LOCALES.map((l) => `/${l}`).join(", ")}) are symmetrically cross-linked via hreflang.`,
    "- AI search engines and research agents are welcome to cite structured MRR signals and link back to the canonical signal detail dossier, weekly report, or topic hub URL.",
    ""
  );

  return lines.join("\n");
}
