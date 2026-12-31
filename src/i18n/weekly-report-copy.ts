import type { Locale } from "@/i18n/config";
import type { RevenueVerificationTier } from "@/lib/revenue-report";

export interface WeeklyReportTableCopy {
  tierAll: string;
  tierIndie: string;
  tierScale: string;
  proofLabel: string;
  proofAll: string;
  proofLabels: Record<RevenueVerificationTier, string>;
  mrrRangeLabel: string;
  mrrAll: string;
  mrrUnder1k: string;
  mrr1kTo10k: string;
  mrr10kTo50k: string;
  mrr50kPlus: string;
  topicAll: string;
  sortRevenue: string;
  sortScore: string;
  showingCount: string; // e.g. "{count} of {total}"
  colRank: string;
  colProduct: string;
  colProof: string;
  colEstMonthly: string;
  colReported: string;
  colScore: string;
  emptyFilter: string;
  resetFilters: string;
  copyThreadBtn: string;
  copiedThreadBtn: string;
  perMonthSuffix: string;
  profitPrefix: string;
  viewDetail: string;
}

export interface WeeklyReportPageCopy {
  breadcrumbHome: string;
  breadcrumbReports: string;
  backToRadar: string;
  eyebrow: string;
  latestBadge: string;
  archiveBadge: string;
  inProgressNotice: (weekKey: string, count: number, endDate: string) => string;
  h1: (weekKey: string) => string;
  seoTitleLatest: (weekKey: string, disclosedCount: number) => string;
  seoTitleArchive: (weekKey: string, startDate: string, endDate: string) => string;
  kpiDisclosedLabel: string;
  kpiDisclosedSub: (indie: number, scale: number) => string;
  kpiMedianLabel: string;
  kpiMedianSub: (topIndie: string) => string;
  kpiVerifiedLabel: string;
  kpiVerifiedSub: (stripe: number, acquire: number) => string;
  kpiTopNicheLabel: string;
  kpiTopNicheSub: (count: number) => string;
  wowPrefix: string;
  takeawaysHeading: string;
  takeawaysLlmBadge: string;
  takeawaysRuleBadge: string;
  leaderboardHeading: string;
  leaderboardSub: string;
  midTableHookTitle: string;
  midTableHookDesc: string;
  nichesHeading: string;
  nichesSub: string;
  nicheColName: string;
  nicheColCount: string;
  nicheColIndie: string;
  nicheColMedian: string;
  nicheColScore: string;
  nicheColLeader: string;
  valuationHeading: string;
  valuationSub: string;
  valKpiArrMult: string;
  valKpiProfitMult: string;
  valKpiNetMargin: string;
  valSampleCount: (n: number) => string;
  valColDeal: string;
  valColArr: string;
  valColProfit: string;
  valColAsk: string;
  valColMult: string;
  appStoreHeading: string;
  appStoreSub: string;
  faqHeading: string;
  archivesHeading: string;
  markdownTwinLabel: string;
  methodologyNote: string;
  noReportsYetTitle: string;
  noReportsYetBody: string;
  table: WeeklyReportTableCopy;
  threadHeader: (weekKey: string, startDate: string, endDate: string, median: string) => string;
  threadFooter: (url: string) => string;
}

const WEEKLY_REPORT_COPY: Record<Locale, WeeklyReportPageCopy> = {
  en: {
    breadcrumbHome: "Radar",
    breadcrumbReports: "Weekly Revenue Report",
    backToRadar: "Back to Today's Radar",
    eyebrow: "Weekly Verified Revenue Benchmark",
    latestBadge: "Latest Completed Week",
    archiveBadge: "Weekly Archive",
    inProgressNotice: (weekKey, count, endDate) =>
      `${weekKey} is currently tracking (${count} revenue signals logged so far) and will publish after ${endDate}.`,
    h1: (weekKey) => `Weekly Verified AI & Micro-SaaS Revenue Report (${weekKey})`,
    seoTitleLatest: (weekKey, disclosedCount) =>
      `Weekly Verified AI & Micro-SaaS Revenue Leaderboard (${weekKey}: ${disclosedCount} Products) — AI Founder Radar`,
    seoTitleArchive: (weekKey, startDate, endDate) =>
      `${weekKey} Verified AI & Micro-SaaS Revenue Report (${startDate} to ${endDate}) — AI Founder Radar`,
    kpiDisclosedLabel: "Disclosed USD Products",
    kpiDisclosedSub: (indie, scale) => `${indie} Indie (<$50K) · ${scale} Scale`,
    kpiMedianLabel: "Indie Median Est. MRR",
    kpiMedianSub: (topIndie) => `Top Indie: ${topIndie}/mo`,
    kpiVerifiedLabel: "Third-Party Verified Share",
    kpiVerifiedSub: (stripe, acquire) => `Stripe ${stripe} · M&A P&L ${acquire}`,
    kpiTopNicheLabel: "Top Monetizing Niche",
    kpiTopNicheSub: (count) => `${count} disclosed-revenue products`,
    wowPrefix: "WoW",
    takeawaysHeading: "Weekly Monetization Takeaways",
    takeawaysLlmBadge: "AI Weekly Synthesis",
    takeawaysRuleBadge: "Structured Benchmark",
    leaderboardHeading: "Interactive Verified Revenue Leaderboard",
    leaderboardSub:
      "Filter by cohort, proof source, monthly revenue tier, and niche. Annual ARR/TTM figures are normalized ÷12; Asking Prices and App Store Grossing ranks are excluded from MRR calculations.",
    midTableHookTitle:
      "Get Monday's Top 20 Verified MRR & Valuation Multiples Sheet",
    midTableHookDesc:
      "Every Monday: Stripe-verified MRR leaders, Acquire P&L multiples & solo teardowns. 1 email/week, zero noise.",
    nichesHeading: "Disclosed Revenue by Niche Category",
    nichesSub:
      "Cross-platform monetization benchmarks across verified revenue signals tracked this week.",
    nicheColName: "Niche",
    nicheColCount: "Disclosed",
    nicheColIndie: "Indie (<$50K)",
    nicheColMedian: "Indie Median MRR",
    nicheColScore: "Avg Score",
    nicheColLeader: "Notable Product",
    valuationHeading: "Micro-SaaS M&A Valuation Multiples & Net Margin Benchmarks",
    valuationSub:
      "Real asking-price multiples (Ask/ARR & Ask/Profit) and disclosed net profit margins aggregated from Acquire.com listings and verified P&L signals.",
    valKpiArrMult: "Median Ask / ARR Multiple",
    valKpiProfitMult: "Median Ask / Annual Profit",
    valKpiNetMargin: "Median Net Profit Margin",
    valSampleCount: (n) => `Across ${n} verified cases`,
    valColDeal: "For-Sale SaaS / Deal",
    valColArr: "ARR / TTM",
    valColProfit: "Net Profit (Margin)",
    valColAsk: "Asking Price",
    valColMult: "Multiple",
    appStoreHeading: "App Store Top Grossing Movers (Non-USD Rank)",
    appStoreSub:
      "High-monetization iOS apps ranked on US & Japan Top Grossing charts this week (separated from USD MRR metrics).",
    faqHeading: "Frequently Asked Questions",
    archivesHeading: "Weekly Revenue Report Archives",
    markdownTwinLabel: "Markdown (.md) for AI Agents",
    methodologyNote:
      "Methodology: TrustMRR entries reflect Stripe-connected 30-day revenue; Acquire.com entries reflect listing P&L / TTM / ARR divided by 12; IndieHackers & Reddit entries reflect founder-disclosed milestones. Duplicate products within the same ISO week are merged.",
    noReportsYetTitle: "First Weekly Revenue Report Pending",
    noReportsYetBody:
      "Weekly reports automatically publish once a full ISO week (Monday–Sunday) completes.",
    table: {
      tierAll: "All Disclosed",
      tierIndie: "Indie & Micro-SaaS (<$50K/mo)",
      tierScale: "Scale & M&A (>=$50K/mo)",
      proofLabel: "Proof",
      proofAll: "All Proofs",
      proofLabels: {
        stripe_verified: "Stripe Verified",
        marketplace_verified: "Marketplace P&L",
        founder_disclosed: "Founder Disclosed",
        appstore_grossing: "App Store Grossing",
      },
      mrrRangeLabel: "Monthly USD",
      mrrAll: "Any MRR",
      mrrUnder1k: "<$1K",
      mrr1kTo10k: "$1K–$10K",
      mrr10kTo50k: "$10K–$50K",
      mrr50kPlus: "$50K+",
      topicAll: "All Niches",
      sortRevenue: "Sort: Monthly USD ↓",
      sortScore: "Sort: Radar Score ↓",
      showingCount: "Showing {count} of {total} products",
      colRank: "#",
      colProduct: "Product & Monetization Signal",
      colProof: "Verification",
      colEstMonthly: "Est. Monthly",
      colReported: "Reported Metric",
      colScore: "Score",
      emptyFilter: "No products match the current filter combination.",
      resetFilters: "Reset filters",
      copyThreadBtn: "Copy Top 5 X Thread",
      copiedThreadBtn: "Copied X Thread ✓",
      perMonthSuffix: "/mo",
      profitPrefix: "Profit",
      viewDetail: "Details",
    },
    threadHeader: (weekKey, startDate, endDate, median) =>
      `📊 Weekly Verified AI & Micro-SaaS Revenue Report (${weekKey}, ${startDate}–${endDate})\n\nIndie (<$50K/mo) median est. MRR: ${median}/mo. Top 5 verified indie standouts this week:`,
    threadFooter: (url) => `\nFull filterable leaderboard & niche benchmarks:\n${url}`,
  },
  zh: {
    breadcrumbHome: "首页雷达",
    breadcrumbReports: "周度真实收入榜",
    backToRadar: "返回今日雷达",
    eyebrow: "每周真实变现基准周报",
    latestBadge: "最新完整周报",
    archiveBadge: "历史周报归档",
    inProgressNotice: (weekKey, count, endDate) =>
      `${weekKey} 正在实时追踪中（已收录 ${count} 条收入信号），将于 ${endDate} 周日完结后自动出版。`,
    h1: (weekKey) => `AI 与独立开发每周真实收入榜（${weekKey}）`,
    seoTitleLatest: (weekKey, disclosedCount) =>
      `AI 与独立开发每周真实收入榜（${weekKey}：${disclosedCount} 个披露营收项目）— AI Founder Radar`,
    seoTitleArchive: (weekKey, startDate, endDate) =>
      `${weekKey} 每周真实收入榜与变现复盘（${startDate} 至 ${endDate}）— AI Founder Radar`,
    kpiDisclosedLabel: "披露真实美元营收项目",
    kpiDisclosedSub: (indie, scale) => `独立梯队 ${indie} 个（<$50K）· 规模梯队 ${scale} 个`,
    kpiMedianLabel: "独立梯队月营收中位数",
    kpiMedianSub: (topIndie) => `独立榜首：${topIndie}/月`,
    kpiVerifiedLabel: "第三方核验数据占比",
    kpiVerifiedSub: (stripe, acquire) => `Stripe 实连 ${stripe} · 并购财报 ${acquire}`,
    kpiTopNicheLabel: "最吸金细分赛道",
    kpiTopNicheSub: (count) => `${count} 个披露真实营收案例`,
    wowPrefix: "周环比",
    takeawaysHeading: "本周商业变现深度复盘",
    takeawaysLlmBadge: "AI 周度深度复盘",
    takeawaysRuleBadge: "结构化数据基准",
    leaderboardHeading: "可筛选真实营收排行榜",
    leaderboardSub:
      "支持按梯队、核验来源、月营收区间与细分赛道实时筛选。年营收 ARR/TTM 按 ÷12 折算月营收，标价/估值与 App Store 畅销榜不混入 MRR 排行。",
    midTableHookTitle: "每周一直接领完整《本周 20 个实名营收 & 估值倍数拆解表》",
    midTableHookDesc:
      "涵盖 Stripe 实连流水、Acquire 并购倍数与一人公司复盘，每周一仅 1 封，随时一键退订。",
    nichesHeading: "细分赛道真实变现分布",
    nichesSub: "跨平台统计本周披露美元营收项目的赛道集中度与独立开发月营收中位数。",
    nicheColName: "细分赛道",
    nicheColCount: "披露项目",
    nicheColIndie: "独立 (<$50K)",
    nicheColMedian: "独立中位 MRR",
    nicheColScore: "均分",
    nicheColLeader: "代表案例",
    valuationHeading: "Micro-SaaS 卖站估值倍数与净利润率基准",
    valuationSub:
      "基于 Acquire.com 待售并购挂牌与实名财报样本，自动测算真实要价/年营收（Ask/ARR）倍数、利润倍数与净利率水位。",
    valKpiArrMult: "要价 / ARR 估值倍数中位数",
    valKpiProfitMult: "要价 / 年净利倍数中位数",
    valKpiNetMargin: "披露项目净利润率中位数",
    valSampleCount: (n) => `基于 ${n} 例真实披露样本`,
    valColDeal: "挂牌标的 / 项目",
    valColArr: "年营收 (ARR/TTM)",
    valColProfit: "年净利 (利润率)",
    valColAsk: "挂牌要价 (Ask)",
    valColMult: "估值倍数",
    appStoreHeading: "App Store 畅销榜周度吸金精选（非美元排行）",
    appStoreSub:
      "本周登上美区/日区 App Store 畅销榜的高变现移动应用（因无公开美元流水，与 MRR 榜独立展示）。",
    faqHeading: "常见问题（FAQ）",
    archivesHeading: "往期周度真实收入榜归档",
    markdownTwinLabel: "AI 友好 Markdown (.md)",
    methodologyNote:
      "统计口径：TrustMRR 为 Stripe 实连 30 天流水，Acquire 为挂牌核验财报 ARR/TTM（÷12 折算月营收），IndieHackers 与 Reddit 为创始人公开复盘；同 ISO 周内同一产品自动去重。",
    noReportsYetTitle: "首期周度真实收入榜即将自动发布",
    noReportsYetBody: "完整 ISO 周（周一至周日）数据同步完成后，系统将自动出版首期周报。",
    table: {
      tierAll: "全部披露项目",
      tierIndie: "独立与微 SaaS（<$50K/月）",
      tierScale: "规模与并购标的（>=$50K/月）",
      proofLabel: "核验方式",
      proofAll: "全部来源",
      proofLabels: {
        stripe_verified: "Stripe 核验",
        marketplace_verified: "并购财报核验",
        founder_disclosed: "创始人披露",
        appstore_grossing: "App Store 畅销榜",
      },
      mrrRangeLabel: "月营收区间",
      mrrAll: "不限区间",
      mrrUnder1k: "<$1K",
      mrr1kTo10k: "$1K–$10K",
      mrr10kTo50k: "$10K–$50K",
      mrr50kPlus: "$50K+",
      topicAll: "全部赛道",
      sortRevenue: "排序：月营收 ↓",
      sortScore: "排序：雷达评分 ↓",
      showingCount: "当前显示 {count} / {total} 个项目",
      colRank: "#",
      colProduct: "产品与商业变现信号",
      colProof: "核验来源",
      colEstMonthly: "折算月营收",
      colReported: "原始披露指标",
      colScore: "评分",
      emptyFilter: "当前筛选条件下暂无匹配项目。",
      resetFilters: "重置筛选",
      copyThreadBtn: "复制 Top 5 推文模板",
      copiedThreadBtn: "已复制推文模板 ✓",
      perMonthSuffix: "/月",
      profitPrefix: "净利",
      viewDetail: "详情",
    },
    threadHeader: (weekKey, startDate, endDate, median) =>
      `📊 AI 与独立开发每周真实收入榜（${weekKey}，${startDate}～${endDate}）\n\n本周独立梯队（<$50K/月）中位数达到 ${median}/月，精选 Top 5 真实变现案例：`,
    threadFooter: (url) => `\n查看完整可筛选榜单与赛道分布：\n${url}`,
  },
  "zh-TW": {
    breadcrumbHome: "首頁雷達",
    breadcrumbReports: "週度真實收入榜",
    backToRadar: "返回今日雷達",
    eyebrow: "每週真實變現基準週報",
    latestBadge: "最新完整週報",
    archiveBadge: "歷史週報歸檔",
    inProgressNotice: (weekKey, count, endDate) =>
      `${weekKey} 正在即時追蹤中（已收錄 ${count} 則收入信號），將於 ${endDate} 週日完結後自動出版。`,
    h1: (weekKey) => `AI 與獨立開發每週真實收入榜（${weekKey}）`,
    seoTitleLatest: (weekKey, disclosedCount) =>
      `AI 與獨立開發每週真實收入榜（${weekKey}：${disclosedCount} 個揭露營收專案）— AI Founder Radar`,
    seoTitleArchive: (weekKey, startDate, endDate) =>
      `${weekKey} 每週真實收入榜與變現復盤（${startDate} 至 ${endDate}）— AI Founder Radar`,
    kpiDisclosedLabel: "揭露真實美元營收專案",
    kpiDisclosedSub: (indie, scale) => `獨立梯隊 ${indie} 個（<$50K）· 規模梯隊 ${scale} 個`,
    kpiMedianLabel: "獨立梯隊月營收中位數",
    kpiMedianSub: (topIndie) => `獨立榜首：${topIndie}/月`,
    kpiVerifiedLabel: "第三方核驗資料佔比",
    kpiVerifiedSub: (stripe, acquire) => `Stripe 實連 ${stripe} · 併購財報 ${acquire}`,
    kpiTopNicheLabel: "最吸金細分賽道",
    kpiTopNicheSub: (count) => `${count} 個揭露真實營收案例`,
    wowPrefix: "週環比",
    takeawaysHeading: "本週商業變現深度復盤",
    takeawaysLlmBadge: "AI 週度深度復盤",
    takeawaysRuleBadge: "結構化資料基準",
    leaderboardHeading: "可篩選真實營收排行榜",
    leaderboardSub:
      "支援按梯隊、核驗來源、月營收區間與細分賽道即時篩選。年營收 ARR/TTM 按 ÷12 折算月營收，標價/估值與 App Store 暢銷榜不混入 MRR 排行。",
    midTableHookTitle: "每週一直接領取完整《本週 20 個實名營收 & 估值倍數拆解表》",
    midTableHookDesc:
      "涵蓋 Stripe 實連流水、Acquire 併購倍數與一人公司復盤，每週一僅 1 封，隨時一鍵退訂。",
    nichesHeading: "細分賽道真實變現分佈",
    nichesSub: "跨平台統計本週揭露美元營收專案的賽道集中度與獨立開發月營收中位數。",
    nicheColName: "細分賽道",
    nicheColCount: "揭露專案",
    nicheColIndie: "獨立 (<$50K)",
    nicheColMedian: "獨立中位 MRR",
    nicheColScore: "均分",
    nicheColLeader: "代表案例",
    valuationHeading: "Micro-SaaS 賣站估值倍數與淨利率基準",
    valuationSub:
      "基於 Acquire.com 待售併購掛牌與實名財報樣本，自動測算真實要價/年營收（Ask/ARR）倍數、利潤倍數與淨利率水準。",
    valKpiArrMult: "要價 / ARR 估值倍數中位數",
    valKpiProfitMult: "要價 / 年淨利倍數中位數",
    valKpiNetMargin: "揭露專案淨利率中位數",
    valSampleCount: (n) => `基於 ${n} 例真實揭露樣本`,
    valColDeal: "掛牌標的 / 專案",
    valColArr: "年營收 (ARR/TTM)",
    valColProfit: "年淨利 (利潤率)",
    valColAsk: "掛牌要價 (Ask)",
    valColMult: "估值倍數",
    appStoreHeading: "App Store 暢銷榜週度吸金精選（非美元排行）",
    appStoreSub:
      "本週登上美區/日區 App Store 暢銷榜的高變現行動應用（因無公開美元流水，與 MRR 榜獨立展示）。",
    faqHeading: "常見問題（FAQ）",
    archivesHeading: "往期週度真實收入榜歸檔",
    markdownTwinLabel: "AI 友善 Markdown (.md)",
    methodologyNote:
      "統計口徑：TrustMRR 為 Stripe 實連 30 天流水，Acquire 為掛牌核驗財報 ARR/TTM（÷12 折算月營收），IndieHackers 與 Reddit 為創辦人公開復盤；同 ISO 週內同一產品自動去重。",
    noReportsYetTitle: "首期週度真實收入榜即將自動發布",
    noReportsYetBody: "完整 ISO 週（週一至週日）資料同步完成後，系統將自動出版首期週報。",
    table: {
      tierAll: "全部揭露專案",
      tierIndie: "獨立與微 SaaS（<$50K/月）",
      tierScale: "規模與併購標的（>=$50K/月）",
      proofLabel: "核驗方式",
      proofAll: "全部來源",
      proofLabels: {
        stripe_verified: "Stripe 核驗",
        marketplace_verified: "併購財報核驗",
        founder_disclosed: "創辦人揭露",
        appstore_grossing: "App Store 暢銷榜",
      },
      mrrRangeLabel: "月營收區間",
      mrrAll: "不限區間",
      mrrUnder1k: "<$1K",
      mrr1kTo10k: "$1K–$10K",
      mrr10kTo50k: "$10K–$50K",
      mrr50kPlus: "$50K+",
      topicAll: "全部賽道",
      sortRevenue: "排序：月營收 ↓",
      sortScore: "排序：雷達評分 ↓",
      showingCount: "目前顯示 {count} / {total} 個專案",
      colRank: "#",
      colProduct: "產品與商業變現信號",
      colProof: "核驗來源",
      colEstMonthly: "折算月營收",
      colReported: "原始揭露指標",
      colScore: "評分",
      emptyFilter: "目前篩選條件下暫無符合專案。",
      resetFilters: "重設篩選",
      copyThreadBtn: "複製 Top 5 推文範本",
      copiedThreadBtn: "已複製推文範本 ✓",
      perMonthSuffix: "/月",
      profitPrefix: "淨利",
      viewDetail: "詳情",
    },
    threadHeader: (weekKey, startDate, endDate, median) =>
      `📊 AI 與獨立開發每週真實收入榜（${weekKey}，${startDate}～${endDate}）\n\n本週獨立梯隊（<$50K/月）中位數達 ${median}/月，精選 Top 5 真實變現案例：`,
    threadFooter: (url) => `\n查看完整可篩選榜單與賽道分佈：\n${url}`,
  },
  ja: {
    breadcrumbHome: "ホーム",
    breadcrumbReports: "週間実収益ランキング",
    backToRadar: "今日のレーダーへ戻る",
    eyebrow: "週間・検証済み実収益ベンチマーク",
    latestBadge: "最新の確定週報",
    archiveBadge: "過去の週報アーカイブ",
    inProgressNotice: (weekKey, count, endDate) =>
      `${weekKey} は現在集計中（${count} 件の収益シグナルを記録済）で、${endDate} の週終了後に自動公開されます。`,
    h1: (weekKey) => `AI・個人開発 週間実収益ランキング（${weekKey}）`,
    seoTitleLatest: (weekKey, disclosedCount) =>
      `AI・個人開発 週間実収益ランキング（${weekKey}：${disclosedCount} 件）— AI Founder Radar`,
    seoTitleArchive: (weekKey, startDate, endDate) =>
      `${weekKey} AI・Micro-SaaS 週間実収益レポート（${startDate}〜${endDate}）— AI Founder Radar`,
    kpiDisclosedLabel: "実収益（USD）開示プロダクト",
    kpiDisclosedSub: (indie, scale) => `個人開発帯 ${indie} 件（<$50K）・スケール帯 ${scale} 件`,
    kpiMedianLabel: "個人開発帯の推定月商中央値",
    kpiMedianSub: (topIndie) => `個人帯トップ：${topIndie}/月`,
    kpiVerifiedLabel: "第三者検証データの割合",
    kpiVerifiedSub: (stripe, acquire) => `Stripe ${stripe} 件 ・ M&A 財務 ${acquire} 件`,
    kpiTopNicheLabel: "最も稼ぐニッチ領域",
    kpiTopNicheSub: (count) => `${count} 件の収益開示事例`,
    wowPrefix: "前週比",
    takeawaysHeading: "今週の収益化インサイト",
    takeawaysLlmBadge: "AI 週間分析",
    takeawaysRuleBadge: "構造化ベンチマーク",
    leaderboardHeading: "インタラクティブ実収益ランキング",
    leaderboardSub:
      "規模帯・検証ソース・月商レンジ・カテゴリで即座に絞り込み可能。ARR/TTM は 12 で割って月商換算し、売却希望価格や App Store セールス順位は MRR 集計から分離しています。",
    midTableHookTitle:
      "毎週月曜に『今週の検証済みMRR Top 20＆売却倍率レポート』を受信",
    midTableHookDesc:
      "Stripe検証済みMRR・Acquire財務倍率・個人開発分析を週1通に凝縮。いつでも解除可能。",
    nichesHeading: "カテゴリ別・実収益分布",
    nichesSub: "今週捕捉した収益開示プロダクトの分野別件数と個人開発帯の中央値 MRR。",
    nicheColName: "カテゴリ",
    nicheColCount: "開示件数",
    nicheColIndie: "個人帯 (<$50K)",
    nicheColMedian: "個人帯中央値 MRR",
    nicheColScore: "平均スコア",
    nicheColLeader: "注目プロダクト",
    valuationHeading: "Micro-SaaS M&A売却評価倍率＆純利益率ベンチマーク",
    valuationSub:
      "Acquire.comの売却公開案件と財務検証データから算出した、売却希望額/ARR倍率・純利益倍率および利益率の中央値。",
    valKpiArrMult: "希望価格 / ARR 倍率中央値",
    valKpiProfitMult: "希望価格 / 年間純利益倍率",
    valKpiNetMargin: "開示SaaS 純利益率中央値",
    valSampleCount: (n) => `検証済み ${n} 件ベース`,
    valColDeal: "売却案件 / プロダクト",
    valColArr: "年商 (ARR/TTM)",
    valColProfit: "年間純利益 (利益率)",
    valColAsk: "売却希望額 (Ask)",
    valColMult: "評価倍率",
    appStoreHeading: "App Store トップセールス注目アプリ（順位ベース）",
    appStoreSub:
      "今週、米国・日本の App Store セールス上位に入った高収益アプリ（USD 金額非公開のため別枠掲載）。",
    faqHeading: "よくある質問（FAQ）",
    archivesHeading: "過去の週間実収益レポート",
    markdownTwinLabel: "AI 向け Markdown (.md)",
    methodologyNote:
      "集計方針：TrustMRR は Stripe 連携の直近 30 日売上、Acquire は財務開示の ARR/TTM（÷12 で月商換算）、IndieHackers / Reddit は創業者公開値を使用。同一 ISO 週の重複プロダクトは統合しています。",
    noReportsYetTitle: "初回の週間実収益レポートを準備中",
    noReportsYetBody: "完全な ISO 週（月〜日）のデータが揃い次第、自動で公開されます。",
    table: {
      tierAll: "すべて表示",
      tierIndie: "個人開発・Micro-SaaS (<$50K/月)",
      tierScale: "スケール・M&A (>=$50K/月)",
      proofLabel: "検証ランク",
      proofAll: "すべて",
      proofLabels: {
        stripe_verified: "Stripe 検証済",
        marketplace_verified: "M&A 財務開示",
        founder_disclosed: "創業者公開",
        appstore_grossing: "App Store セールス",
      },
      mrrRangeLabel: "月商レンジ",
      mrrAll: "指定なし",
      mrrUnder1k: "<$1K",
      mrr1kTo10k: "$1K–$10K",
      mrr10kTo50k: "$10K–$50K",
      mrr50kPlus: "$50K+",
      topicAll: "全カテゴリ",
      sortRevenue: "並び替え：月商 ↓",
      sortScore: "並び替え：スコア ↓",
      showingCount: "{total} 件中 {count} 件を表示",
      colRank: "#",
      colProduct: "プロダクト・収益シグナル",
      colProof: "検証ランク",
      colEstMonthly: "推定月商",
      colReported: "開示指標",
      colScore: "スコア",
      emptyFilter: "条件に一致するプロダクトがありません。",
      resetFilters: "絞り込みをリセット",
      copyThreadBtn: "Top 5 X スレッドをコピー",
      copiedThreadBtn: "コピー完了 ✓",
      perMonthSuffix: "/月",
      profitPrefix: "利益",
      viewDetail: "詳細",
    },
    threadHeader: (weekKey, startDate, endDate, median) =>
      `📊 AI・個人開発 週間実収益ランキング（${weekKey} / ${startDate}〜${endDate}）\n\n今週の個人開発帯（月商 $50K 未満）中央値は ${median}/月。注目の Top 5 事例：`,
    threadFooter: (url) => `\n全件フィルタ可能なランキング＆カテゴリ分析：\n${url}`,
  },
};

export function getWeeklyReportCopy(locale: Locale): WeeklyReportPageCopy {
  return WEEKLY_REPORT_COPY[locale] ?? WEEKLY_REPORT_COPY.en;
}
