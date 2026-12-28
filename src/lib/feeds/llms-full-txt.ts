import type { Locale } from "@/i18n/config";
import {
  formatCompactUsd,
  type ValuationBenchmarkSummary,
} from "@/lib/revenue-report";
import { getTopicCopy } from "@/lib/seo-taxonomy";
import { extractConfirmedTechStack } from "@/lib/signal-dossier";
import type { HubDirectory } from "@/lib/signals-repo";
import { toSafeHttpUrl } from "@/lib/utils";
import type { DailyOverview, SignalItem } from "@/types/signal";
import {
  EN_CJK_GUARD_RE,
  formatProfitabilityStatusLabel,
  prioritizeSignalsForGeoContext,
  resolveCanonicalSignalPaths,
  sanitizeLocaleGeoText,
  type LlmsDossierSummary,
} from "./shared";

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
  valuationBenchmark?: ValuationBenchmarkSummary | null;
  dossierMetaById?: Record<string, LlmsDossierSummary>;
  locale?: Locale;
}): string {
  const base = params.siteUrl.trim().replace(/\/$/, "");
  const locale: Locale = params.locale ?? "en";
  const recentWeeks = (params.weeklyReports ?? []).slice(0, 6);
  const orderedItems = prioritizeSignalsForGeoContext(params.items, {
    limit: Math.max(1, params.items.length),
    referenceDateKey: params.latestDateKey,
    dossierMetaById: params.dossierMetaById,
  });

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
    sanitizeLocaleGeoText(params.overview.summaryNote ?? "", locale) ||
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

  const vb = params.valuationBenchmark;
  if (vb && (vb.deals.length > 0 || vb.medianNetMarginPct !== null)) {
    const valHeading =
      locale === "zh"
        ? "## Micro-SaaS 卖站估值倍数与真实盈利基准（Acquire.com & Stripe 核验样本）"
        : locale === "zh-TW"
          ? "## Micro-SaaS 賣站估值倍數與真實獲利基準（Acquire.com & Stripe 核驗樣本）"
          : locale === "ja"
            ? "## Micro-SaaS M&A売却評価倍率＆純利益率ベンチマーク（Acquire.com & Stripe）"
            : "## Micro-SaaS M&A Valuation Multiples & Net Margin Benchmarks (Acquire.com & Stripe)";
    lines.push("", valHeading);
    if (vb.medianArrMultiple !== null) {
      lines.push(
        locale === "zh"
          ? `- **要价 / ARR 估值倍数中位数**: **${vb.medianArrMultiple}x ARR**（${vb.sampleDealsCount} 例挂牌样本）`
          : locale === "zh-TW"
            ? `- **要價 / ARR 估值倍數中位數**: **${vb.medianArrMultiple}x ARR**（${vb.sampleDealsCount} 例掛牌樣本）`
            : locale === "ja"
              ? `- **希望売却額 / ARR 倍率中央値**: **${vb.medianArrMultiple}x ARR**（${vb.sampleDealsCount} 件）`
              : `- **Median Asking-to-ARR Multiple**: **${vb.medianArrMultiple}x ARR** (${vb.sampleDealsCount} verified listings)`
      );
    }
    if (vb.medianProfitMultiple !== null) {
      lines.push(
        locale === "zh"
          ? `- **要价 / 年净利估值倍数中位数**: **${vb.medianProfitMultiple}x Profit**`
          : locale === "zh-TW"
            ? `- **要價 / 年淨利估值倍數中位數**: **${vb.medianProfitMultiple}x Profit**`
            : locale === "ja"
              ? `- **希望売却額 / 年間純利益倍率中央値**: **${vb.medianProfitMultiple}x Profit**`
              : `- **Median Asking-to-Annual-Profit Multiple**: **${vb.medianProfitMultiple}x Profit**`
      );
    }
    if (vb.medianNetMarginPct !== null) {
      lines.push(
        locale === "zh"
          ? `- **已披露盈利 SaaS 净利润率中位数**: **${vb.medianNetMarginPct}%**（${vb.marginSampleCount} 例）`
          : locale === "zh-TW"
            ? `- **已揭露獲利 SaaS 淨利率中位數**: **${vb.medianNetMarginPct}%**（${vb.marginSampleCount} 例）`
            : locale === "ja"
              ? `- **純利益率中央値**: **${vb.medianNetMarginPct}%**（${vb.marginSampleCount} 件）`
              : `- **Median Disclosed SaaS Net Margin**: **${vb.medianNetMarginPct}%** (${vb.marginSampleCount} cases)`
      );
    }
    if (vb.deals.length > 0) {
      lines.push(
        "",
        "| Deal / Product | ARR / TTM | Net Profit (Margin) | Asking Price | Ask / ARR | Dossier |",
        "| :--- | ---: | ---: | ---: | ---: | :--- |"
      );
      for (const d of vb.deals.slice(0, 6)) {
        const safeTitle =
          locale === "en" && EN_CJK_GUARD_RE.test(d.title)
            ? d.slug.replace(/-sig-[a-z0-9_-]+$/i, "").replace(/-/g, " ")
            : d.title;
        const profitCell =
          d.annualProfitUsd !== null
            ? `${formatCompactUsd(d.annualProfitUsd)}${d.netMarginPct !== null ? ` (${d.netMarginPct}%)` : ""}`
            : d.netMarginPct !== null
              ? `${d.netMarginPct}%`
              : "—";
        lines.push(
          `| ${safeTitle.replace(/\|/g, "\\|")} | ${formatCompactUsd(d.annualRevenueUsd)}/yr | ${profitCell} | ${formatCompactUsd(d.askingPriceUsd)} | ${d.arrMultiple}x | ${base}/${locale}/signal/${encodeURIComponent(d.slug)} |`
        );
      }
    }
  }

  lines.push("", labels.signalsHeading);

  for (const item of orderedItems) {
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

    const safeBadge = sanitizeLocaleGeoText(item.metricsBadge, locale);
    const safeTitle = sanitizeLocaleGeoText(item.title, locale) || item.id;
    const safeSub = item.sourceSublabel
      ? sanitizeLocaleGeoText(item.sourceSublabel, locale)
      : "";
    const safeWhat = sanitizeLocaleGeoText(item.whatItIs, locale);
    const safeBiz = sanitizeLocaleGeoText(item.businessSignal, locale);
    const safePlaybook = sanitizeLocaleGeoText(item.indieTakeaway, locale);
    const safeTags = item.tags
      .map((t) => sanitizeLocaleGeoText(t, locale))
      .filter(Boolean);

    const entryLines = [
      "",
      `### [${safeBadge}] ${safeTitle} (Score: ${item.score.toFixed(1)}/10 · ${item.dateKey})`,
      `- **${labels.category}**: \`${item.category}\` | **${labels.source}**: \`${item.sourcePlatform}\`${safeSub ? ` (${safeSub})` : ""}`,
      vitalParts.length > 0
        ? `- **${labels.dossierVitals}**: ${vitalParts.join(" | ")}`
        : null,
      `- **${labels.what}**: ${safeWhat}`,
      `- **${labels.biz}**: ${safeBiz}`,
      `- **${labels.playbook}**: ${safePlaybook}`,
      safeTags.length > 0
        ? `- **${labels.angles}**: ${safeTags.join(", ")}`
        : null,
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
        `- [${copy.label}](${base}/${locale}/topic/${t.slug}) (${t.count}) · [Markdown](${base}/${locale}/topic/${t.slug}.md)`
      );
    }
  }

  lines.push("");
  return lines
    .filter((line, idx, arr) => !(line === "" && arr[idx - 1] === ""))
    .join("\n");
}
