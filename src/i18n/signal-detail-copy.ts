import type { Locale } from "@/i18n/config";

export interface SignalDecisionToolsCopy {
  calcTitle: string;
  calcPriceLabel: string;
  calcConvLabel: string;
  calcCustomersLabel: string;
  calcSalesPerMonthLabel: string;
  calcVisitorsLabel: string;
  calcEstNetLabel: string;
  calcMarginNote: string;
}

export interface SignalDetailV2Copy {
  crossVerifiedBadge: (count: number) => string;
  milestoneBadge: string;
  dossierSourceLlm: string;
  dossierSourceDerived: string;
  teardownHeading: string;
  secProfitAndRevenue: string;
  secUsersAndGrowth: string;
  secTechStack: string;
  secOpportunities: string;
  secRisks: string;
  secValidationChecklist: string;
  dossierUpdatedLabel: (dateStr: string) => string;
  confirmedStackLabel: string;
  recommendedStackLabel: string;
  undisclosedStackNote: string;
  scorecardTitle: string;
  scorecardMvpLabel: string;
  scoreDims: {
    buildSpeed: string;
    grossMargin: string;
    distributionEase: string;
    moatStrength: string;
  };
  peerTableHeading: (scopeLabel: string) => string;
  peerColProduct: string;
  peerColMetric: string;
  peerColSource: string;
  peerColScore: string;
  peerCurrentBadge: string;
  peerExploreHubCta: (hubLabel: string) => string;
  weeklyReportInlineCta: (weekKey: string) => string;
  nicheNewsletterTitle: (nicheLabel: string) => string;
  nicheNewsletterDesc: (nicheLabel: string) => string;
  nicheWeeklyNewsletterTitle: (nicheLabel: string) => string;
  nicheWeeklyNewsletterDesc: (nicheLabel: string) => string;
  similarCasesHeading: (scopeLabel: string) => string;
  similarCasesSubnote: (scopeLabel: string) => string;
  matchTagSimilarMrr: string;
  matchTagSameNiche: string;
  matchTagSamePlatform: (platformLabel: string) => string;
  matchTagVerifiedRevenue: string;
  exploreSourceHubCta: (platformLabel: string) => string;
  submitProductCta: string;
  calcTitleHypothetical: string;
  markdownTwinCta: string;
  relatedTopicHeading: (topicLabel: string) => string;
  relatedTopicSubnote: (topicLabel: string) => string;
  tools: SignalDecisionToolsCopy;
}

const EN_COPY: SignalDetailV2Copy = {
  crossVerifiedBadge: (n) => `${n} sources verified`,
  milestoneBadge: "Milestone",
  dossierSourceLlm: "AI Deep Breakdown",
  dossierSourceDerived: "Structured Breakdown",
  teardownHeading: "Commercial & Technical Breakdown",
  secProfitAndRevenue: "Profitability, Revenue & Pricing",
  secUsersAndGrowth: "User Scale, Buyer ICP & Acquisition",
  secTechStack: "Tech Stack & Solo Architecture",
  secOpportunities: "Differentiation Angles",
  secRisks: "Key Risks & Red Flags",
  secValidationChecklist: "72-Hour Pre-Code Validation Checklist",
  dossierUpdatedLabel: (d) => `Verified ${d}`,
  confirmedStackLabel: "Observed",
  recommendedStackLabel: "Lean Solo Stack",
  undisclosedStackNote: "Not disclosed in source",
  scorecardTitle: "Solo Feasibility",
  scorecardMvpLabel: "MVP",
  scoreDims: {
    buildSpeed: "Build Speed",
    grossMargin: "Gross Margin",
    distributionEase: "Distribution",
    moatStrength: "Moat & Retention",
  },
  peerTableHeading: (scope) => `${scope} Peer Comparison`,
  peerColProduct: "Case",
  peerColMetric: "Metric",
  peerColSource: "Source",
  peerColScore: "Score",
  peerCurrentBadge: "Current",
  peerExploreHubCta: (hub) => `All ${hub} →`,
  weeklyReportInlineCta: (week) => `${week} Weekly Revenue Report →`,
  nicheNewsletterTitle: (niche) => `${niche} Daily Signals`,
  nicheNewsletterDesc: (niche) =>
    `Verified MRR, ${niche} launches, and buyer pain points in 5 min/day.`,
  nicheWeeklyNewsletterTitle: (niche) =>
    `Get Monday's ${niche} Verified MRR & Valuation Breakdown`,
  nicheWeeklyNewsletterDesc: (niche) =>
    `Every Monday: Top 20 verified Micro-SaaS MRR leaders, ${niche} comps & Ask/ARR multiples. 1 email/week.`,
  similarCasesHeading: (scope) => `Similar ${scope} & Revenue Cases`,
  similarCasesSubnote: (scope) =>
    `Matched by ${scope}, MRR tier, and source platform — compare without leaving the dossier`,
  matchTagSimilarMrr: "Similar MRR Tier",
  matchTagSameNiche: "Same Niche",
  matchTagSamePlatform: (p) => `Same Source · ${p}`,
  matchTagVerifiedRevenue: "Verified Revenue",
  exploreSourceHubCta: (p) => `All ${p} →`,
  submitProductCta: "Building an indie tool? Submit free to Daily Radar →",
  calcTitleHypothetical: "SaaS Revenue Estimator",
  markdownTwinCta: ".md",
  relatedTopicHeading: (topic) => `More in ${topic}`,
  relatedTopicSubnote: (topic) => `Curated peer signals in ${topic}`,
  tools: {
    calcTitle: "Solo MRR Estimator",
    calcPriceLabel: "Price ($)",
    calcConvLabel: "Conv. (%)",
    calcCustomersLabel: "Customers",
    calcSalesPerMonthLabel: "Sales / mo",
    calcVisitorsLabel: "Visits / mo",
    calcEstNetLabel: "Est. Net",
    calcMarginNote: "gross margin",
  },
};

const ZH_COPY: SignalDetailV2Copy = {
  crossVerifiedBadge: (n) => `${n} 源验证`,
  milestoneBadge: "里程碑",
  dossierSourceLlm: "AI 深度拆解",
  dossierSourceDerived: "结构化拆解",
  teardownHeading: "商业与技术拆解",
  secProfitAndRevenue: "盈利状态、营收与定价",
  secUsersAndGrowth: "用户体量、付费买家与获客路径",
  secTechStack: "技术栈与一人公司架构",
  secOpportunities: "可切入的差异化方向",
  secRisks: "需要注意的风险红旗",
  secValidationChecklist: "写代码前 72 小时验证清单",
  dossierUpdatedLabel: (d) => `核验于 ${d}`,
  confirmedStackLabel: "已披露技术",
  recommendedStackLabel: "推荐单人复刻栈",
  undisclosedStackNote: "原帖未披露",
  scorecardTitle: "一人公司可行性",
  scorecardMvpLabel: "MVP",
  scoreDims: {
    buildSpeed: "开发速度",
    grossMargin: "毛利结构",
    distributionEase: "获客清晰度",
    moatStrength: "护城河与留存",
  },
  peerTableHeading: (scope) => `${scope} · 同赛道对标`,
  peerColProduct: "案例",
  peerColMetric: "核心指标",
  peerColSource: "来源",
  peerColScore: "评分",
  peerCurrentBadge: "当前",
  peerExploreHubCta: (hub) => `全部 ${hub} →`,
  weeklyReportInlineCta: (week) => `查看 ${week} 周度真实收入榜 →`,
  nicheNewsletterTitle: (niche) => `追踪更多「${niche}」信号`,
  nicheNewsletterDesc: (niche) =>
    `每天 5 分钟邮件直达：${niche} 实名营收拆解与海外买家痛点。`,
  nicheWeeklyNewsletterTitle: (niche) =>
    `每周一领「${niche}」同赛道实名营收 & 估值倍数拆解表`,
  nicheWeeklyNewsletterDesc: (niche) =>
    `每周一仅 1 封：精选 ${niche} 新上榜实名 MRR 案例、本周 Top 20 收入榜与卖站估值参考，随时退订。`,
  similarCasesHeading: (scope) => `同赛道 / 同营收量级相似案例（${scope}）`,
  similarCasesSubnote: (scope) =>
    `按 ${scope}、月营收量级与同平台自动匹配，无需返回列表手动重搜`,
  matchTagSimilarMrr: "同量级 MRR",
  matchTagSameNiche: "同赛道",
  matchTagSamePlatform: (p) => `同平台 · ${p}`,
  matchTagVerifiedRevenue: "实名营收",
  exploreSourceHubCta: (p) => `全部 ${p} 案例 →`,
  submitProductCta: "也在做独立产品？免费提交到每日雷达 →",
  calcTitleHypothetical: "商业化盈利倒推",
  markdownTwinCta: ".md",
  relatedTopicHeading: (topic) => `更多「${topic}」案例`,
  relatedTopicSubnote: (topic) => `同属「${topic}」赛道的精选信号`,
  tools: {
    calcTitle: "Solo 盈利倒推",
    calcPriceLabel: "客单价 ($)",
    calcConvLabel: "转化率 (%)",
    calcCustomersLabel: "付费客户",
    calcSalesPerMonthLabel: "月成交单",
    calcVisitorsLabel: "月访问量",
    calcEstNetLabel: "预估净利",
    calcMarginNote: "估算毛利",
  },
};

const ZH_TW_COPY: SignalDetailV2Copy = {
  crossVerifiedBadge: (n) => `${n} 源驗證`,
  milestoneBadge: "里程碑",
  dossierSourceLlm: "AI 深度拆解",
  dossierSourceDerived: "結構化拆解",
  teardownHeading: "商業與技術拆解",
  secProfitAndRevenue: "獲利狀態、營收與定價",
  secUsersAndGrowth: "用戶體量、付費買家與獲客路徑",
  secTechStack: "技術棧與一人公司架構",
  secOpportunities: "可切入的差異化方向",
  secRisks: "需要注意的風險紅旗",
  secValidationChecklist: "寫程式前 72 小時驗證清單",
  dossierUpdatedLabel: (d) => `核驗於 ${d}`,
  confirmedStackLabel: "已披露技術",
  recommendedStackLabel: "推薦單人復刻棧",
  undisclosedStackNote: "原帖未披露",
  scorecardTitle: "一人公司可行性",
  scorecardMvpLabel: "MVP",
  scoreDims: {
    buildSpeed: "開發速度",
    grossMargin: "毛利結構",
    distributionEase: "獲客清晰度",
    moatStrength: "護城河與留存",
  },
  peerTableHeading: (scope) => `${scope} · 同賽道對標`,
  peerColProduct: "案例",
  peerColMetric: "核心指標",
  peerColSource: "來源",
  peerColScore: "評分",
  peerCurrentBadge: "目前",
  peerExploreHubCta: (hub) => `全部 ${hub} →`,
  weeklyReportInlineCta: (week) => `檢視 ${week} 週度真實收入榜 →`,
  nicheNewsletterTitle: (niche) => `追蹤更多「${niche}」信號`,
  nicheNewsletterDesc: (niche) =>
    `每天 5 分鐘郵件直達：${niche} 實名營收拆解與海外買家痛點。`,
  nicheWeeklyNewsletterTitle: (niche) =>
    `每週一領取「${niche}」同賽道實名營收 & 估值倍數拆解表`,
  nicheWeeklyNewsletterDesc: (niche) =>
    `每週一僅 1 封：精選 ${niche} 新上榜實名 MRR 案例、本週 Top 20 收入榜與併購估值參考，隨時退訂。`,
  similarCasesHeading: (scope) => `同賽道 / 同營收量級相似案例（${scope}）`,
  similarCasesSubnote: (scope) =>
    `按 ${scope}、月營收量級與同平台自動匹配，無須返回列表手動重搜`,
  matchTagSimilarMrr: "同量級 MRR",
  matchTagSameNiche: "同賽道",
  matchTagSamePlatform: (p) => `同平台 · ${p}`,
  matchTagVerifiedRevenue: "實名營收",
  exploreSourceHubCta: (p) => `全部 ${p} 案例 →`,
  submitProductCta: "也在做獨立產品？免費提交到每日雷達 →",
  calcTitleHypothetical: "商業化獲利倒推",
  markdownTwinCta: ".md",
  relatedTopicHeading: (topic) => `更多「${topic}」案例`,
  relatedTopicSubnote: (topic) => `同屬「${topic}」賽道的精選信號`,
  tools: {
    calcTitle: "Solo 獲利倒推",
    calcPriceLabel: "客單價 ($)",
    calcConvLabel: "轉化率 (%)",
    calcCustomersLabel: "付費客戶",
    calcSalesPerMonthLabel: "月成交單",
    calcVisitorsLabel: "月訪問量",
    calcEstNetLabel: "預估淨利",
    calcMarginNote: "估算毛利",
  },
};

const JA_COPY: SignalDetailV2Copy = {
  crossVerifiedBadge: (n) => `${n}ソース検証`,
  milestoneBadge: "マイルストーン",
  dossierSourceLlm: "AI深掘り分析",
  dossierSourceDerived: "構造化分析",
  teardownHeading: "ビジネス＆技術分析",
  secProfitAndRevenue: "収益性・売上・価格設計",
  secUsersAndGrowth: "ユーザー規模・顧客像・集客導線",
  secTechStack: "技術スタック＆ソロ開発構成",
  secOpportunities: "差別化の切り口",
  secRisks: "リスク・注意点",
  secValidationChecklist: "開発前72時間の検証チェックリスト",
  dossierUpdatedLabel: (d) => `${d} 検証`,
  confirmedStackLabel: "確認済み技術",
  recommendedStackLabel: "推奨ソロ構成",
  undisclosedStackNote: "元記事に明記なし",
  scorecardTitle: "ソロ開発の実現性",
  scorecardMvpLabel: "MVP",
  scoreDims: {
    buildSpeed: "実装速度",
    grossMargin: "粗利率",
    distributionEase: "集客の明確さ",
    moatStrength: "参入障壁",
  },
  peerTableHeading: (scope) => `${scope} · 同領域ベンチマーク`,
  peerColProduct: "事例",
  peerColMetric: "主要指標",
  peerColSource: "出典",
  peerColScore: "評価",
  peerCurrentBadge: "本件",
  peerExploreHubCta: (hub) => `${hub}一覧 →`,
  weeklyReportInlineCta: (week) => `${week} 週間実収益ランキング →`,
  nicheNewsletterTitle: (niche) => `「${niche}」の新着シグナルを受信`,
  nicheNewsletterDesc: (niche) =>
    `毎日5分で届く：海外 ${niche} の検証済みMRRと顧客課題。`,
  nicheWeeklyNewsletterTitle: (niche) =>
    `毎週月曜に「${niche}」の検証済みMRR＆売却倍率まとめを受信`,
  nicheWeeklyNewsletterDesc: (niche) =>
    `毎週月曜・週1通のみ：${niche}領域の最新MRR事例と週間Top 20実収益ランキングをお届け。`,
  similarCasesHeading: (scope) => `同領域・同規模MRRの類似ケース（${scope}）`,
  similarCasesSubnote: (scope) =>
    `${scope}・月商レンジ・同一ソースで自動マッチング`,
  matchTagSimilarMrr: "同規模 MRR",
  matchTagSameNiche: "同領域",
  matchTagSamePlatform: (p) => `同ソース · ${p}`,
  matchTagVerifiedRevenue: "検証済み収益",
  exploreSourceHubCta: (p) => `${p}一覧 →`,
  submitProductCta: "個人開発プロダクトを無料掲載申請する →",
  calcTitleHypothetical: "商用化MRR逆算",
  markdownTwinCta: ".md",
  relatedTopicHeading: (topic) => `「${topic}」の関連事例`,
  relatedTopicSubnote: (topic) => `同じ「${topic}」領域の厳選シグナル`,
  tools: {
    calcTitle: "ソロMRR逆算",
    calcPriceLabel: "単価 ($)",
    calcConvLabel: "課金率 (%)",
    calcCustomersLabel: "有料顧客",
    calcSalesPerMonthLabel: "月間販売数",
    calcVisitorsLabel: "月間訪問数",
    calcEstNetLabel: "想定粗利",
    calcMarginNote: "想定粗利率",
  },
};

export function getSignalDetailV2Copy(locale: Locale): SignalDetailV2Copy {
  if (locale === "zh") return ZH_COPY;
  if (locale === "zh-TW") return ZH_TW_COPY;
  if (locale === "ja") return JA_COPY;
  return EN_COPY;
}
