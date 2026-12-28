import type { Locale } from "@/i18n/config";
import { getTopicCopy } from "@/lib/seo-taxonomy";
import { buildSignalDetailUrl, buildSignalSeoSlug } from "@/lib/utils";
import { formatCompactUsd } from "./iso-week-and-parser";
import type {
  HydratedWeeklyRevenueEntry,
  HydratedWeeklyRevenueReport,
  RevenueVerificationTier,
} from "./types";

function verificationBadgeLabel(
  tier: RevenueVerificationTier,
  locale: Locale
): string {
  const labels: Record<Locale, Record<RevenueVerificationTier, string>> = {
    en: {
      stripe_verified: "Stripe Verified",
      marketplace_verified: "Marketplace P&L",
      founder_disclosed: "Founder Disclosed",
      appstore_grossing: "App Store Grossing",
    },
    zh: {
      stripe_verified: "Stripe 核验",
      marketplace_verified: "并购财报核验",
      founder_disclosed: "创始人披露",
      appstore_grossing: "App Store 畅销榜",
    },
    "zh-TW": {
      stripe_verified: "Stripe 核驗",
      marketplace_verified: "併購財報核驗",
      founder_disclosed: "創辦人揭露",
      appstore_grossing: "App Store 暢銷榜",
    },
    ja: {
      stripe_verified: "Stripe 検証済",
      marketplace_verified: "M&A 財務開示",
      founder_disclosed: "創業者公開",
      appstore_grossing: "App Store セールス",
    },
  };
  return labels[locale][tier];
}

function escapeMdCell(raw: string): string {
  return raw.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
}

/**
 * Builds a clean, citation-ready Markdown Twin for `/[locale]/reports/weekly-revenue(/[week]).md`.
 */
export function buildWeeklyRevenueMarkdownTwin(params: {
  siteUrl: string;
  locale: Locale;
  report: HydratedWeeklyRevenueReport;
  availableWeeks: readonly string[];
  isLatestLanding?: boolean;
}): string {
  const { siteUrl, locale, report, availableWeeks, isLatestLanding } = params;
  const base = siteUrl.replace(/\/$/, "");
  const canonicalUrl = isLatestLanding
    ? `${base}/${locale}/reports/weekly-revenue`
    : `${base}/${locale}/reports/weekly-revenue/${report.weekKey}`;
  const archiveUrl = `${base}/${locale}/reports/weekly-revenue/${report.weekKey}`;
  const s = report.summary;

  const headings: Record<
    Locale,
    {
      title: string;
      summaryH: string;
      kpiH: string;
      takeawaysH: string;
      indieH: string;
      scaleH: string;
      topicsH: string;
      appStoreH: string;
      faqH: string;
      archivesH: string;
      citationNote: string;
    }
  > = {
    en: {
      title: `AI Founder Radar — Weekly Verified AI & Micro-SaaS Revenue Report (${report.weekKey})`,
      summaryH: "Executive Summary",
      kpiH: "Weekly Benchmarks",
      takeawaysH: "Key Monetization Takeaways",
      indieH: "Indie & Micro-SaaS Leaderboard (<$50K/mo)",
      scaleH: "Scale & M&A Leaderboard (>=$50K/mo)",
      topicsH: "Revenue by Niche Category",
      appStoreH: "App Store Top Grossing Movers (Non-USD Rank)",
      faqH: "Frequently Asked Questions",
      archivesH: "Weekly Report Archives",
      citationNote: `Source: AI Founder Radar (${archiveUrl}). Data combines Stripe-verified TrustMRR revenue, Acquire.com P&L listings, and founder-disclosed milestones.`,
    },
    zh: {
      title: `AI Founder Radar — 每周真实收入榜与变现复盘（${report.weekKey}）`,
      summaryH: "核心摘要",
      kpiH: "本周基准指标",
      takeawaysH: "商业变现关键洞察",
      indieH: "独立开发与微 SaaS 营收榜（<$50K/月）",
      scaleH: "规模化与并购标的营收榜（>=$50K/月）",
      topicsH: "细分赛道变现分布",
      appStoreH: "App Store 畅销榜吸金应用（非美元排行）",
      faqH: "常见问题（FAQ）",
      archivesH: "往期周度真实收入榜",
      citationNote: `数据来源：AI Founder Radar（${archiveUrl}），综合 TrustMRR Stripe 实连流水、Acquire 财报挂牌与创始人公开披露。`,
    },
    "zh-TW": {
      title: `AI Founder Radar — 每週真實收入榜與變現復盤（${report.weekKey}）`,
      summaryH: "核心摘要",
      kpiH: "本週基準指標",
      takeawaysH: "商業變現關鍵洞察",
      indieH: "獨立開發與微 SaaS 營收榜（<$50K/月）",
      scaleH: "規模化與併購標的營收榜（>=$50K/月）",
      topicsH: "細分賽道變現分佈",
      appStoreH: "App Store 暢銷榜吸金應用（非美元排行）",
      faqH: "常見問題（FAQ）",
      archivesH: "往期週度真實收入榜",
      citationNote: `資料來源：AI Founder Radar（${archiveUrl}），綜合 TrustMRR Stripe 實連流水、Acquire 財報掛牌與創辦人公開揭露。`,
    },
    ja: {
      title: `AI Founder Radar — 週間 AI・Micro-SaaS 実収益ランキング＆分析レポート（${report.weekKey}）`,
      summaryH: "エグゼクティブサマリー",
      kpiH: "週間ベンチマーク指標",
      takeawaysH: "収益化インサイト",
      indieH: "個人開発・Micro-SaaS ランキング（月商 $50K 未満）",
      scaleH: "スケール・M&A ランキング（月商 $50K 以上）",
      topicsH: "カテゴリ別収益分布",
      appStoreH: "App Store トップセールス注目アプリ（順位ベース）",
      faqH: "よくある質問（FAQ）",
      archivesH: "過去の週間実収益レポート",
      citationNote: `出典: AI Founder Radar（${archiveUrl}）。TrustMRR（Stripe 検証済）・Acquire 財務開示・創業者公開データを統合集計。`,
    },
  };

  const h = headings[locale];
  const lines: string[] = [
    `# ${h.title}`,
    "",
    `- **Week**: ${report.weekKey} (${report.startDate} .. ${report.endDate}, ${report.activeDays} active days)`,
    `- **Canonical HTML**: ${canonicalUrl}`,
    `- **Interactive Filter Table**: ${canonicalUrl}`,
    `- **Disclosed USD Projects**: ${s.disclosedUsdCount} (Indie <$50K/mo: ${s.indieCount} | Scale >=$50K/mo: ${s.scaleCount})`,
    `- **Indie Median Est. Monthly Revenue**: ${formatCompactUsd(s.indieMedianMrrUsd)}/mo`,
    `- **App Store Top Grossing Tracked**: ${s.appstoreCount}`,
    "",
    `## ${h.summaryH}`,
    "",
    report.editorial.headlineSummary,
    "",
    `## ${h.kpiH}`,
    "",
    `| Metric | Value |`,
    `|---|---|`,
    `| Total Revenue Signals (Deduped) | ${s.totalRevenueSignals} |`,
    `| Disclosed USD Projects | ${s.disclosedUsdCount} |`,
    `| Indie Cohort (<$50K/mo) | ${s.indieCount} |`,
    `| Indie Median MRR Eq. | ${formatCompactUsd(s.indieMedianMrrUsd)}/mo |`,
    `| Top Indie MRR Eq. | ${formatCompactUsd(s.topIndieMrrUsd)}/mo |`,
    `| Scale & M&A Cohort (>=$50K/mo) | ${s.scaleCount} |`,
    `| Stripe Verified (TrustMRR) | ${s.stripeVerifiedCount} |`,
    `| Marketplace P&L (Acquire / EF / Microns) | ${s.marketplaceVerifiedCount} |`,
    `| Founder Disclosed (IH / Reddit / HN) | ${s.founderDisclosedCount} |`,
    `| App Store Top Grossing (Separate) | ${s.appstoreCount} |`,
    "",
    `## ${h.takeawaysH}`,
    "",
    ...report.editorial.takeaways.map((t, i) => `${i + 1}. ${t}`),
    "",
  ];

  const renderLeaderboardTable = (
    entries: readonly HydratedWeeklyRevenueEntry[],
    limit: number
  ) => {
    const slice = entries.slice(0, limit);
    if (slice.length === 0) return [];
    const tableLines = [
      `| # | Product | Proof | Est. Monthly USD | Reported Metric | Score | Detail |`,
      `|---:|---|---|---:|---|---:|---|`,
    ];
    for (let i = 0; i < slice.length; i += 1) {
      const e = slice[i]!;
      const sig = e.signal;
      const slug =
        sig.slug ||
        buildSignalSeoSlug({
          id: sig.id,
          titleOrig: sig.titleOrig,
          title: sig.title,
          metricsBadge: sig.metricsBadge,
        });
      const detailUrl = buildSignalDetailUrl({
        siteUrl: base,
        locale,
        signalId: sig.id,
        slug,
      });
      tableLines.push(
        `| ${i + 1} | ${escapeMdCell(sig.title)} | ${escapeMdCell(verificationBadgeLabel(e.verificationTier, locale))} | ${formatCompactUsd(e.normalizedMonthlyUsd)}/mo | ${escapeMdCell(sig.metricsBadge)} | ${sig.score.toFixed(1)} | [Detail](${detailUrl}) · [MD](${detailUrl}.md) |`
      );
    }
    return tableLines;
  };

  if (report.indieEntries.length > 0) {
    lines.push(`## ${h.indieH}`, "", ...renderLeaderboardTable(report.indieEntries, 25), "");
  }

  if (report.scaleEntries.length > 0) {
    lines.push(`## ${h.scaleH}`, "", ...renderLeaderboardTable(report.scaleEntries, 15), "");
  }

  if (report.topicBreakdown.length > 0) {
    lines.push(
      `## ${h.topicsH}`,
      "",
      `| Niche | Disclosed Projects | Indie (<$50K/mo) | Indie Median MRR | Avg Score | Hub |`,
      `|---|---:|---:|---:|---:|---|`
    );
    for (const t of report.topicBreakdown) {
      const copy = getTopicCopy(t.slug, locale);
      lines.push(
        `| ${escapeMdCell(copy.label)} | ${t.count} | ${t.indieCount} | ${formatCompactUsd(t.medianIndieMrrUsd)} | ${t.avgScore.toFixed(1)} | ${base}/${locale}/topic/${t.slug} |`
      );
    }
    lines.push("");
  }

  const vb = report.valuationBenchmark;
  if (vb && (vb.deals.length > 0 || vb.medianNetMarginPct !== null)) {
    const valHeading =
      locale === "zh"
        ? "## Micro-SaaS 并购挂牌估值倍数与净利润率基准（Acquire.com & Stripe 样本）"
        : locale === "zh-TW"
          ? "## Micro-SaaS 併購掛牌估值倍數與淨利率基準（Acquire.com & Stripe 樣本）"
          : locale === "ja"
            ? "## Micro-SaaS M&A売却評価倍率＆純利益率ベンチマーク（Acquire.com & Stripe）"
            : "## Micro-SaaS M&A Valuation Multiples & Net Profit Margin Benchmarks";
    lines.push(valHeading, "");
    const kpiBits: string[] = [];
    if (vb.medianArrMultiple !== null) {
      kpiBits.push(
        locale === "zh"
          ? `挂牌要价 / ARR 中位倍数：**${vb.medianArrMultiple}x ARR**（${vb.sampleDealsCount} 例挂牌样本）`
          : locale === "zh-TW"
            ? `掛牌要價 / ARR 中位倍數：**${vb.medianArrMultiple}x ARR**（${vb.sampleDealsCount} 例掛牌樣本）`
            : locale === "ja"
              ? `売却希望額 / ARR 倍率中央値：**${vb.medianArrMultiple}x ARR**（${vb.sampleDealsCount} 件）`
              : `Median Ask / ARR Multiple: **${vb.medianArrMultiple}x ARR** (${vb.sampleDealsCount} listings)`
      );
    }
    if (vb.medianProfitMultiple !== null) {
      kpiBits.push(
        locale === "zh"
          ? `要价 / 年净利中位倍数：**${vb.medianProfitMultiple}x Profit**`
          : locale === "zh-TW"
            ? `要價 / 年淨利中位倍數：**${vb.medianProfitMultiple}x Profit**`
            : locale === "ja"
              ? `売却希望額 / 年間純利益倍率中央値：**${vb.medianProfitMultiple}x Profit**`
              : `Median Ask / Annual Profit Multiple: **${vb.medianProfitMultiple}x Profit**`
      );
    }
    if (vb.medianNetMarginPct !== null) {
      kpiBits.push(
        locale === "zh"
          ? `已披露盈利 SaaS 净利润率中位数：**${vb.medianNetMarginPct}%**（${vb.marginSampleCount} 例）`
          : locale === "zh-TW"
            ? `已揭露獲利 SaaS 淨利率中位數：**${vb.medianNetMarginPct}%**（${vb.marginSampleCount} 例）`
            : locale === "ja"
              ? `純利益率中央値：**${vb.medianNetMarginPct}%**（${vb.marginSampleCount} 件）`
              : `Median Disclosed SaaS Net Margin: **${vb.medianNetMarginPct}%** (${vb.marginSampleCount} cases)`
      );
    }
    if (kpiBits.length > 0) {
      lines.push(...kpiBits.map((b) => `- ${b}`), "");
    }
    if (vb.deals.length > 0) {
      lines.push(
        `| Listing / Product | ARR / TTM | Net Profit (Margin) | Asking Price | Ask / ARR | Ask / Profit | Dossier |`,
        `|---|---:|---:|---:|---:|---:|---|`
      );
      for (const d of vb.deals) {
        const profitCell =
          d.annualProfitUsd !== null
            ? `${formatCompactUsd(d.annualProfitUsd)}${d.netMarginPct !== null ? ` (${d.netMarginPct}%)` : ""}`
            : d.netMarginPct !== null
              ? `${d.netMarginPct}%`
              : "—";
        const detailUrl = `${base}/${locale}/signal/${encodeURIComponent(d.slug)}`;
        lines.push(
          `| ${escapeMdCell(d.title)} | ${formatCompactUsd(d.annualRevenueUsd)}/yr | ${profitCell} | ${formatCompactUsd(d.askingPriceUsd)} | ${d.arrMultiple}x | ${d.profitMultiple !== null ? `${d.profitMultiple}x` : "—"} | [Detail](${detailUrl}) |`
        );
      }
      lines.push("");
    }
  }

  if (report.appStoreEntries.length > 0) {
    lines.push(`## ${h.appStoreH}`, "");
    for (const app of report.appStoreEntries) {
      const slug =
        app.slug ||
        buildSignalSeoSlug({
          id: app.id,
          titleOrig: app.titleOrig,
          title: app.title,
          metricsBadge: app.metricsBadge,
        });
      const detailUrl = buildSignalDetailUrl({
        siteUrl: base,
        locale,
        signalId: app.id,
        slug,
      });
      lines.push(
        `- **${app.title}** (${app.metricsBadge} · ${app.score.toFixed(1)}/10) — ${app.businessSignal} ([Detail](${detailUrl}))`
      );
    }
    lines.push("");
  }

  if (report.editorial.faqs.length > 0) {
    lines.push(`## ${h.faqH}`, "");
    for (const f of report.editorial.faqs) {
      lines.push(`### ${f.question}`, "", f.answer, "");
    }
  }

  if (availableWeeks.length > 0) {
    lines.push(`## ${h.archivesH}`, "");
    for (const w of availableWeeks.slice(0, 12)) {
      lines.push(
        `- [${w}](${base}/${locale}/reports/weekly-revenue/${w}) · [Markdown](${base}/${locale}/reports/weekly-revenue/${w}.md)`
      );
    }
    lines.push("");
  }

  lines.push("---", "", h.citationNote, "");
  return lines.join("\n");
}
