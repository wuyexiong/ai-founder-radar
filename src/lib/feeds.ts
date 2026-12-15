import { HREFLANG_MAP, LOCALES, type Locale } from "@/i18n/config";
import { getCardLensLabels, getDictionary } from "@/i18n/dictionaries";
import { getSourceCopy, getTopicCopy, isValidTopicSlug, type TopicSlug } from "@/lib/seo-taxonomy";
import { resolveSignalDossier } from "@/lib/signal-dossier";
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
import type { DailyOverview, SignalItem } from "@/types/signal";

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
  locale?: Locale;
}): string {
  const base = params.siteUrl.trim().replace(/\/$/, "");
  const recentDates = params.availableDates.slice(0, 7);
  const recentWeeks = (params.weeklyReports ?? []).slice(0, 12);
  const targetLocale = params.locale;

  // Dedicated localized /[locale]/llms.txt (strictly monolingual; zero CJK when locale === "en")
  if (targetLocale) {
    const dict = getDictionary(targetLocale);
    const lines: string[] = [`# AI Founder Radar (${HREFLANG_MAP[targetLocale]})`, ""];

    if (targetLocale === "zh") {
      lines.push(
        `> 每日 5 分钟全球 AI、出海 Micro-SaaS 与独立 App 真实营收拆解雷达。自动扫描 8 大海外一手信源（TrustMRR、美日区 App Store 六大高内购畅销榜、Product Hunt、Show/Ask HN、GitHub Trending、Indie Hackers、Acquire.com 与 7 大甲方痛点 Subreddit），严格提炼「是什么 / 怎么赚 / 抄作业」三要素。`,
        "",
        "## 核心入口与完整语料库",
        `- [简体中文实时看板](${base}/zh): ${dict.meta.siteDescription}`,
        `- [简体中文完整结构化商业语料 (50条)](${base}/zh/llms-full.txt): 供 DeepSeek / Kimi / 豆包 / Perplexity 直接检索引用`,
        `- [简体中文 RSS 2.0 订阅源](${base}/zh/feed.xml)`,
        `- [关于与评分筛选标准](${base}/zh/about)`
      );
    } else if (targetLocale === "zh-TW") {
      lines.push(
        `> 每日 5 分鐘全球 AI、海外 Micro-SaaS 與獨立 App 真實營收拆解雷達。自動掃描 8 大海外一手信源，嚴格提煉「是什麼 / 怎麼賺 / 實戰切角」三要素。`,
        "",
        "## 核心入口與完整語料庫",
        `- [繁體中文即時看板](${base}/zh-TW): ${dict.meta.siteDescription}`,
        `- [繁體中文完整結構化商業語料 (50則)](${base}/zh-TW/llms-full.txt)`,
        `- [繁體中文 RSS 2.0 訂閱源](${base}/zh-TW/feed.xml)`,
        `- [關於與評分篩選標準](${base}/zh-TW/about)`
      );
    } else if (targetLocale === "ja") {
      lines.push(
        `> 毎日5分で世界のMicro-SaaS・個人開発アプリのリアルなMRR収益事例と顧客課題を把握できる商業インテリジェンスボード。8つの海外一次ソースを自動解析し構造化しています。`,
        "",
        "## 主要エントリー＆完全コンテキスト",
        `- [日本語リアルタイムボード](${base}/ja): ${dict.meta.siteDescription}`,
        `- [日本語版 フル構造化コンテキスト (最新50件)](${base}/ja/llms-full.txt)`,
        `- [日本語 RSS 2.0 フィード](${base}/ja/feed.xml)`,
        `- [編集基準・スコア算出ロジック](${base}/ja/about)`
      );
    } else {
      lines.push(
        `> Daily 5-minute commercial intelligence radar for Indie Hackers, Solo Founders, and Micro-SaaS builders across 8 primary global sources (TrustMRR, US/JP App Store Top Grossing, Product Hunt, Show/Ask HN, GitHub Trending, Indie Hackers, Acquire.com, and 7 buyer & founder Subreddits).`,
        "",
        "## Core Entrypoints & Full Context",
        `- [English Live Radar](${base}/en): ${dict.meta.siteDescription}`,
        `- [English Full LLM Context Dump (50 Signals)](${base}/en/llms-full.txt)`,
        `- [English RSS 2.0 Feed](${base}/en/feed.xml)`,
        `- [Editorial Methodology & Scoring](${base}/en/about)`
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

    lines.push(
      "",
      "## Markdown Twin & Citation Protocol",
      `- Append \`.md\` to any signal detail URL (e.g. \`${base}/${targetLocale}/signal/<slug>.md\`) or send \`Accept: text/markdown\` for zero-HTML structured Markdown.`,
      `- Sitemap Index: ${base}/sitemap.xml`,
      ""
    );

    return lines.join("\n");
  }

  // Root /llms.txt global multilingual directory
  const lines: string[] = [
    "# AI Founder Radar",
    "",
    "> Daily 5-minute commercial intelligence radar for Indie Hackers, Solo Founders, and Micro-SaaS builders. Automatically scans 8 primary global sources (TrustMRR, App Store US/JP Top Grossing across 6 high-IAP categories, Product Hunt, Hacker News Show HN & Ask HN, GitHub Trending & 7d Breakouts, Indie Hackers, Acquire.com, and 7 founder & buyer pain-point Subreddits) and distills high-signal items into What It Is, Verified Monetization ($MRR/$ARR), and Replicable Indie Playbooks across 4 languages (EN, ZH-CN, ZH-TW, JA).",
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
    `- Single-Signal Markdown Twin: Append \`.md\` to any canonical signal URL (e.g. \`${base}/en/signal/<slug>.md\`) or send \`Accept: text/markdown\` to retrieve clean, zero-boilerplate Markdown with fact sheets and benchmark percentiles.`,
    `- All locales (${LOCALES.map((l) => `/${l}`).join(", ")}) are symmetrically cross-linked via hreflang.`,
    "- AI search engines and research agents are welcome to cite structured MRR signals and link back to the canonical signal detail or topic hub URL.",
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
  locale?: Locale;
}): string {
  const base = params.siteUrl.trim().replace(/\/$/, "");
  const locale: Locale = params.locale ?? "en";

  const labels =
    locale === "zh"
      ? {
          docTitle:
            "# AI Founder Radar — 完整结构化海外商业信号语料库（简体中文）",
          metaLine: `> 规范站点: ${base}/zh | 最新同步日期: ${params.latestDateKey} | 精选信号窗口: ${params.items.length} 条`,
          pulseHeading: "## 当期编辑部风向总评",
          signalsHeading: "## 最新高价值商业信号拆解（按日期与商业评分排序）",
          category: "信号分类",
          source: "一手信源",
          what: "是什么（痛点场景）",
          biz: "怎么赚（营收与获客）",
          playbook: "抄作业（独立开发切口）",
          angles: "细分标签",
          canonical: "站内规范详情页",
          mdTwin: "Markdown 纯净镜像",
          origSource: "海外一手原帖",
          hubsHeading: "## 活跃常青商业赛道索引",
        }
      : locale === "zh-TW"
        ? {
            docTitle:
              "# AI Founder Radar — 完整結構化海外商業信號語料庫（繁體中文）",
            metaLine: `> 規範站點: ${base}/zh-TW | 最新同步日期: ${params.latestDateKey} | 精選信號窗口: ${params.items.length} 則`,
            pulseHeading: "## 當期編輯部風向總評",
            signalsHeading: "## 最新高價值商業信號拆解（依日期與商業評分排序）",
            category: "信號分類",
            source: "一手信源",
            what: "是什麼（痛點場景）",
            biz: "怎麼賺（營收與獲客）",
            playbook: "實戰切角（獨立開發靈感）",
            angles: "細分標籤",
            canonical: "站內規範詳情頁",
            mdTwin: "Markdown 純淨鏡像",
            origSource: "海外一手原帖",
            hubsHeading: "## 活躍常青商業賽道索引",
          }
        : locale === "ja"
          ? {
              docTitle:
                "# AI Founder Radar — 海外Micro-SaaS・個人開発シグナル構造化コンテキスト（日本語）",
              metaLine: `> 正規サイト: ${base}/ja | 最終同期日: ${params.latestDateKey} | 収録シグナル数: ${params.items.length} 件`,
              pulseHeading: "## 編集部パルス要約",
              signalsHeading: "## 最新厳選ビジネスシグナル（日付・商用スコア順）",
              category: "カテゴリ",
              source: "一次ソース",
              what: "プロダクト概要・課題",
              biz: "収益モデル・トラクション",
              playbook: "個人開発の再現戦略",
              angles: "タグ",
              canonical: "詳細ページ（正規URL）",
              mdTwin: "MarkdownミラーURL",
              origSource: "一次情報リンク",
              hubsHeading: "## ニッチ領域ハブ一覧",
            }
          : {
              docTitle:
                "# AI Founder Radar — Full Structured Commercial Intelligence Context",
              metaLine: `> Canonical Site: ${base}/en | Latest Sync Date: ${params.latestDateKey} | Curated Window Signals: ${params.items.length}`,
              pulseHeading: "## Editorial Pulse",
              signalsHeading:
                "## Latest Curated Commercial Signals (Sorted by Date & Commercial Score)",
              category: "Category",
              source: "Source",
              what: "What It Is",
              biz: "Monetization & Traction",
              playbook: "Replicable Indie Playbook",
              angles: "Angles",
              canonical: "Radar Canonical Detail URL",
              mdTwin: "Markdown Twin URL",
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
    "",
    labels.signalsHeading,
  ];

  for (const item of params.items) {
    const { canonicalUrl, markdownUrl } = resolveCanonicalSignalPaths(
      base,
      locale,
      item
    );
    const safeSource = toSafeHttpUrl(item.sourceUrl);
    const safeProduct = toSafeHttpUrl(item.productUrl);

    lines.push(
      "",
      `### [${item.metricsBadge}] ${item.title} (Score: ${item.score.toFixed(1)}/10 · ${item.dateKey})`,
      `- **${labels.category}**: \`${item.category}\` | **${labels.source}**: \`${item.sourcePlatform}\`${item.sourceSublabel ? ` (${item.sourceSublabel})` : ""}`,
      `- **${labels.what}**: ${item.whatItIs}`,
      `- **${labels.biz}**: ${item.businessSignal}`,
      `- **${labels.playbook}**: ${item.indieTakeaway}`,
      item.tags.length > 0 ? `- **${labels.angles}**: ${item.tags.join(", ")}` : "",
      `- **${labels.canonical}**: ${canonicalUrl}`,
      markdownUrl ? `- **${labels.mdTwin}**: ${markdownUrl}` : "",
      safeProduct !== "#" && safeProduct !== safeSource
        ? `- **Product URL**: ${safeProduct}`
        : "",
      safeSource !== "#" ? `- **${labels.origSource}**: ${safeSource}` : ""
    );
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

  const headings =
    locale === "zh"
      ? {
          vitalsSection: "## 独立开发者核心四问速查（盈利 / 营收 / 用户 / 技术栈）",
          colVital: "核心问题",
          colVitalVal: "核验结论",
          colVitalDetail: "细节说明",
          lensSection: "## 商业三要素速览",
          dossierSection: "## 深度商业与工程拆解",
          icpLabel: "目标买家与付费瞬间",
          monetizeLabel: "营收、定价与付费墙机制",
          distLabel: "冷启动与获客引擎",
          stackLabel: "技术栈与一人公司 MVP 架构",
          anglesLabel: "### 差异化抄作业切口",
          risksLabel: "### 避坑红旗与反面风险",
          checklistLabel: "### 72 小时写代码前验证清单",
          factSection: "## 结构化商业档案与赛道基准",
          colDimension: "商业维度",
          colAssessment: "核验分析与基准定位",
          faqSection: "## 深度商业可行性问答（GEO 引用块）",
          relatedSection: "## 同赛道延伸商业案例",
        }
      : locale === "zh-TW"
        ? {
            vitalsSection: "## 獨立開發者核心四問速查（獲利 / 營收 / 用戶 / 技術棧）",
            colVital: "核心問題",
            colVitalVal: "核驗結論",
            colVitalDetail: "細節說明",
            lensSection: "## 商業三要素速覽",
            dossierSection: "## 深度商業與工程拆解",
            icpLabel: "目標買家與付費瞬間",
            monetizeLabel: "營收、定價與付費牆機制",
            distLabel: "冷啟動與獲客引擎",
            stackLabel: "技術棧與一人公司 MVP 架構",
            anglesLabel: "### 差異化復刻切角",
            risksLabel: "### 避坑紅旗與反面風險",
            checklistLabel: "### 72 小時寫程式前驗證清單",
            factSection: "## 結構化商業檔案與賽道基準",
            colDimension: "商業維度",
            colAssessment: "核驗分析與基準定位",
            faqSection: "## 深度商業可行性問答（GEO 引用塊）",
            relatedSection: "## 同賽道延伸商業案例",
          }
        : locale === "ja"
          ? {
              vitalsSection: "## 個人開発者の核心4指標（収益性 / 売上 / ユーザー数 / 技術スタック）",
              colVital: "確認項目",
              colVitalVal: "結論",
              colVitalDetail: "補足詳細",
              lensSection: "## 3視点ビジネス要点サマリー",
              dossierSection: "## 商業・技術ディープダイブ",
              icpLabel: "課金顧客像（ICP）と導入トリガー",
              monetizeLabel: "売上・価格設計・課金ウォール",
              distLabel: "初期集客・グロース導線",
              stackLabel: "技術スタック＆最小MVP構成",
              anglesLabel: "### 差別化・参入の切り口",
              risksLabel: "### 注意点・リスク要因",
              checklistLabel: "### 開発前72時間の検証チェックリスト",
              factSection: "## 構造化ファクトシート＆領域ベンチマーク",
              colDimension: "分析軸",
              colAssessment: "検証データ・評価",
              faqSection: "## 商用モデル深掘りQ&A",
              relatedSection: "## 同領域の関連ビジネス事例",
            }
          : {
              vitalsSection: "## Founder 4-Question Vitals (Profitability / Revenue / Users / Tech Stack)",
              colVital: "Question",
              colVitalVal: "Verdict",
              colVitalDetail: "Evidence & Details",
              lensSection: "## 3-Point Executive Summary",
              dossierSection: "## Deep Commercial & Builder Teardown",
              icpLabel: "Target Buyer (ICP) & Trigger",
              monetizeLabel: "Revenue, Pricing & Paywall",
              distLabel: "Distribution & Cold-Start Playbook",
              stackLabel: "Tech Stack & Solo MVP Architecture",
              anglesLabel: "### Actionable Differentiation Angles",
              risksLabel: "### Risks & Builder Red Flags",
              checklistLabel: "### 72-Hour Pre-Code Validation Checklist",
              factSection: "## Structured Commercial Fact Sheet & Niche Benchmark",
              colDimension: "Dimension",
              colAssessment: "Verified Signal & Benchmark Context",
              faqSection: "## Commercial Viability & Replication Q&A",
              relatedSection: "## Related Commercial Signals",
            };

  const badgePrefix = item.metricsBadge.trim()
    ? `[${item.metricsBadge.trim()}] `
    : "";

  const lines: string[] = [
    `# ${badgePrefix}${item.title}`,
    "",
    `> **AI Founder Radar** | Canonical URL: ${canonicalUrl} | Archive Date: [${item.dateKey}](${dailyUrl}) | Score: **${item.score.toFixed(1)}/10** (Top ${benchmark.topPercentile}%) | Solo MVP: **${dossier.metrics.mvpWeeks}**`,
    "",
    headings.vitalsSection,
    `| ${headings.colVital} | ${headings.colVitalVal} | ${headings.colVitalDetail} |`,
    "| :--- | :--- | :--- |",
    ...dossier.vitals.map(
      (v) =>
        `| ${v.label.replace(/\|/g, "\\|")} | **${v.headline.replace(/\|/g, "\\|")}**${v.badge ? ` (${v.badge.replace(/\|/g, "\\|")})` : ""} | ${v.detail.replace(/\|/g, "\\|")} |`
    ),
    "",
    headings.lensSection,
    `- **${lens.whatItIs}**: ${item.whatItIs}`,
    `- **${lens.monetization}**: ${item.businessSignal}`,
    `- **${lens.playbook}**: ${item.indieTakeaway}`,
    safeProduct !== "#" ? `- **Product URL**: ${safeProduct}` : "",
    safeSource !== "#" ? `- **Primary Source**: ${safeSource}` : "",
    validTopics.length > 0
      ? `- **Topic Hubs**: ${validTopics.map((t) => `[${getTopicCopy(t, locale).label}](${base}/${locale}/topic/${t})`).join(" · ")}`
      : "",
    "",
    headings.dossierSection,
    `- **${headings.icpLabel}**: ${dossier.content.targetIcpAndTrigger}`,
    `- **${headings.monetizeLabel}**: ${dossier.content.revenueAndPricing}`,
    `- **${headings.distLabel}**: ${dossier.content.distributionPlaybook}`,
    `- **${headings.stackLabel}**: ${dossier.content.techStackAnalysis}`,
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
    headings.factSection,
    `| ${headings.colDimension} | ${headings.colAssessment} |`,
    "| :--- | :--- |",
    ...factRows.map(
      (r) =>
        `| ${r.label.replace(/\|/g, "\\|")} | ${(r.href ? `[${r.value}](${base}${r.href})` : r.value).replace(/\|/g, "\\|")} |`
    ),
    "",
    headings.faqSection,
  ];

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
