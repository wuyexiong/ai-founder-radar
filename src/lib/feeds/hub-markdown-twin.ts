import { getCardLensLabels, getDictionary } from "@/i18n/dictionaries";
import { buildHubFaqEntries } from "@/lib/seo";
import { getTopicCopy, SOURCE_DEFINITIONS } from "@/lib/seo-taxonomy";
import type { RadarPagePayload } from "@/lib/signals-repo";
import { resolveCanonicalSignalPaths, sanitizeLocaleGeoText } from "./shared";

/**
 * Builds a clean, zero-HTML structured Markdown Twin for Topic & Source Hubs
 * (`/[locale]/topic/[tag].md` and `/[locale]/source/[platform].md`).
 */
export function buildHubMarkdownTwin(params: {
  siteUrl: string;
  payload: RadarPagePayload;
}): string {
  const base = params.siteUrl.trim().replace(/\/$/, "");
  const { locale, items, hub, hubDirectory } = params.payload;
  const dict = getDictionary(locale);
  const lens = dict.card;
  if (!hub) return "";

  const canonicalUrl = `${base}/${locale}/${hub.kind}/${hub.slug}`;
  const weeklyUrl = `${base}/${locale}/reports/weekly-revenue`;
  const faqs = buildHubFaqEntries({
    locale,
    kind: hub.kind,
    slug: hub.slug,
    label: hub.label,
    totalSignals: hub.totalSignals,
    revenueCount: hub.revenueCount,
    painPointCount: hub.painPointCount,
    avgScore: hub.avgScore,
    items,
  });

  const topBenchRows = [...items]
    .sort((a, b) => b.score - a.score || b.dateKey.localeCompare(a.dateKey))
    .slice(0, 10);
  const escapePipe = (v: string) =>
    v.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();

  const labels =
    locale === "zh"
      ? {
          canonical: "规范专题页",
          updated: "最近更新",
          total: "收录商业信号",
          rev: "验证营收案例",
          pain: "买家痛点",
          avg: "平均商业评分",
          weeklyCta: "每周真实收入总榜",
          tableH: `## ${hub.label} · Top ${topBenchRows.length} 高分商业标杆对比表`,
          colCase: "案例",
          colMetric: "核心指标",
          colSrc: "信源",
          colScore: "评分",
          colUrl: "深度拆解",
          casesH: "## 精选商业信号与变现拆解",
          faqH: "## 赛道常见问题与数据基准（FAQ）",
          otherTopicsH: "## 延伸常青商业赛道",
        }
      : locale === "zh-TW"
        ? {
            canonical: "規範專題頁",
            updated: "最近更新",
            total: "收錄商業信號",
            rev: "驗證營收案例",
            pain: "買家痛點",
            avg: "平均商業評分",
            weeklyCta: "每週真實收入總榜",
            tableH: `## ${hub.label} · Top ${topBenchRows.length} 高分商業標竿對比表`,
            colCase: "案例",
            colMetric: "核心指標",
            colSrc: "信源",
            colScore: "評分",
            colUrl: "深度拆解",
            casesH: "## 精選商業信號與變現拆解",
            faqH: "## 賽道常見問題與資料基準（FAQ）",
            otherTopicsH: "## 延伸常青商業賽道",
          }
        : locale === "ja"
          ? {
              canonical: "正規ハブURL",
              updated: "最終更新",
              total: "収録シグナル数",
              rev: "収益検証済み",
              pain: "顧客課題",
              avg: "平均スコア",
              weeklyCta: "週間実収益ランキング",
              tableH: `## ${hub.label} · Top ${topBenchRows.length} 高評価ベンチマーク一覧`,
              colCase: "プロダクト / 事例",
              colMetric: "主要指標",
              colSrc: "一次ソース",
              colScore: "スコア",
              colUrl: "詳細分析",
              casesH: "## 厳選ビジネスシグナル詳細",
              faqH: "## よくある質問＆領域ベンチマーク（FAQ）",
              otherTopicsH: "## 関連ニッチ領域ハブ",
            }
          : {
              canonical: "Canonical Hub URL",
              updated: "Last Updated",
              total: "Curated Signals",
              rev: "Verified Revenue Cases",
              pain: "Buyer Pain Signals",
              avg: "Avg Score",
              weeklyCta: "Weekly Verified Revenue Leaderboard",
              tableH: `## ${hub.label} — Top ${topBenchRows.length} Benchmark Standouts`,
              colCase: "Product / Case",
              colMetric: "Metric",
              colSrc: "Source",
              colScore: "Score",
              colUrl: "Dossier",
              casesH: "## Curated Commercial Signals & Playbooks",
              faqH: "## Niche Benchmark Q&A (FAQ)",
              otherTopicsH: "## Related Profitable Niche Hubs",
            };

  const lines: string[] = [
    `# ${hub.h1}`,
    "",
    `> **AI Founder Radar** | ${labels.canonical}: ${canonicalUrl} | ${labels.updated}: ${hub.latestDateKey} | ${labels.total}: **${hub.totalSignals}** | ${labels.rev}: **${hub.revenueCount}** | ${labels.pain}: **${hub.painPointCount}** | ${labels.avg}: **${hub.avgScore.toFixed(1)}/10** | [${labels.weeklyCta}](${weeklyUrl}.md)`,
    "",
    hub.description,
  ];

  if (topBenchRows.length > 0) {
    lines.push(
      "",
      labels.tableH,
      `| ${labels.colCase} | ${labels.colMetric} | ${labels.colSrc} | ${labels.colScore} | ${labels.colUrl} |`,
      "| :--- | :--- | :--- | ---: | :--- |"
    );
    for (const row of topBenchRows) {
      const { canonicalUrl: sigUrl, markdownUrl: sigMd } =
        resolveCanonicalSignalPaths(base, locale, row);
      const srcBrand =
        SOURCE_DEFINITIONS[row.sourcePlatform]?.brandName ?? row.sourcePlatform;
      const rowTitle = sanitizeLocaleGeoText(row.title, locale) || row.id;
      const rowBadge = sanitizeLocaleGeoText(row.metricsBadge, locale);
      lines.push(
        `| ${escapePipe(rowTitle)} | ${escapePipe(rowBadge)} | ${escapePipe(srcBrand)} | ${row.score.toFixed(1)}/10 | [HTML](${sigUrl})${sigMd ? ` · [MD](${sigMd})` : ""} |`
      );
    }
  }

  lines.push("", labels.casesH);
  for (const item of items.slice(0, 25)) {
    const { canonicalUrl: sigUrl, markdownUrl: sigMd } =
      resolveCanonicalSignalPaths(base, locale, item);
    const cardLens = getCardLensLabels(lens, item.category);
    const itemTitle = sanitizeLocaleGeoText(item.title, locale) || item.id;
    const itemBadge = sanitizeLocaleGeoText(item.metricsBadge, locale);
    lines.push(
      "",
      `### [${itemBadge}] ${itemTitle} (${item.score.toFixed(1)}/10 · ${item.dateKey})`,
      `- **${cardLens.whatItIs}**: ${sanitizeLocaleGeoText(item.whatItIs, locale)}`,
      `- **${cardLens.monetization}**: ${sanitizeLocaleGeoText(item.businessSignal, locale)}`,
      `- **${cardLens.playbook}**: ${sanitizeLocaleGeoText(item.indieTakeaway, locale)}`,
      `- **URL**: ${sigUrl}${sigMd ? ` · [Markdown](${sigMd})` : ""}`
    );
  }

  if (faqs.length > 0) {
    lines.push("", labels.faqH);
    for (const f of faqs) {
      lines.push("", `### ${f.question}`, f.answer);
    }
  }

  if (hubDirectory && hubDirectory.topics.length > 0) {
    lines.push("", labels.otherTopicsH);
    for (const t of hubDirectory.topics.slice(0, 8)) {
      if (hub.kind === "topic" && t.slug === hub.slug) continue;
      const tCopy = getTopicCopy(t.slug, locale);
      lines.push(
        `- [${tCopy.label}](${base}/${locale}/topic/${t.slug}) · [Markdown](${base}/${locale}/topic/${t.slug}.md) (${t.count})`
      );
    }
  }

  lines.push("");
  return lines
    .filter((line, idx, arr) => !(line === "" && arr[idx - 1] === ""))
    .join("\n");
}
