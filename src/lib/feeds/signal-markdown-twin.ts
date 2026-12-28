import { getCardLensLabels, getDictionary } from "@/i18n/dictionaries";
import { getSignalDetailV2Copy } from "@/i18n/signal-detail-copy";
import {
  getSourceCopy,
  getTopicCopy,
  isValidTopicSlug,
  SOURCE_DEFINITIONS,
  type TopicSlug,
} from "@/lib/seo-taxonomy";
import { resolveSignalDossier } from "@/lib/signal-dossier";
import {
  buildEnrichedSignalFaqEntries,
  buildSignalFactSheet,
} from "@/lib/signal-intel";
import type { SignalDetailPayload } from "@/lib/signals-repo";
import { buildSignalSeoSlug, toSafeHttpUrl } from "@/lib/utils";
import { sanitizeLocaleGeoText } from "./shared";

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
  const resolvedPrimaryTopic =
    params.payload.primaryTopicSlug &&
    isValidTopicSlug(params.payload.primaryTopicSlug)
      ? params.payload.primaryTopicSlug
      : validTopics[0];
  const primaryTopicLabel = resolvedPrimaryTopic
    ? getTopicCopy(resolvedPrimaryTopic, locale).label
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
            vitalsSection:
              "## 獨立開發者核心四問速查（獲利 / 營收 / 用戶 / 技術棧）",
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
              vitalsSection:
                "## 個人開発者の核心4指標（収益性 / 売上 / ユーザー数 / 技術スタック）",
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
              vitalsSection:
                "## Founder 4-Question Vitals (Profitability / Revenue / Users / Tech Stack)",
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
              factSection:
                "## Structured Commercial Fact Sheet & Niche Benchmark",
              colDimension: "Dimension",
              colAssessment: "Verified Signal & Benchmark Context",
              faqSection: "## Commercial Viability & Replication Q&A",
              relatedSection: "## Related Commercial Signals",
            };

  const cleanGeo = (val: string) => sanitizeLocaleGeoText(val, locale);
  const cleanBadge = cleanGeo(item.metricsBadge.trim());
  const badgePrefix = cleanBadge ? `[${cleanBadge}] ` : "";
  const updatedBit =
    dossier.source === "llm" && dossier.updatedAt
      ? ` | ${headings.updatedLabel}: ${dossier.updatedAt.slice(0, 10)}`
      : "";
  const escapePipe = (val: string) =>
    cleanGeo(val).replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
  const peerRows = [item, ...relatedItems.slice(0, 4)];

  const lines: string[] = [
    `# ${badgePrefix}${cleanGeo(item.title) || item.id}`,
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
    `- **${lens.whatItIs}**: ${cleanGeo(item.whatItIs)}`,
    `- **${lens.monetization}**: ${cleanGeo(item.businessSignal)}`,
    `- **${lens.playbook}**: ${cleanGeo(item.indieTakeaway)}`,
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
