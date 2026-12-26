import type { Locale } from "@/i18n/config";
import {
  formatCompactUsd,
  type ParsedRevenueMetrics,
} from "@/lib/revenue-report";
import {
  getSourceCopy,
  getTopicCopy,
  isValidTopicSlug,
  type TopicSlug,
} from "@/lib/seo-taxonomy";
import {
  extractSignalEntityName,
  type SignalBenchmarkStats,
} from "@/lib/signal-intel";
import { toTraditionalTwLight } from "@/lib/zh-tw-light";
import type {
  LocalizedSignalDossier,
  SignalDossierMetrics,
  SignalItem,
} from "@/types/signal";
import { getFormFactorLabel, getProofTierLabel } from "./feasibility";
import {
  CJK_CHAR_RE,
  extractCombinedEnglishCorpus,
  type UnitPricingInfo,
  type UserScaleSignal,
} from "./types";

export function buildDerivedLocalizedDossier(params: {
  locale: Locale;
  item: SignalItem;
  benchmark?: SignalBenchmarkStats;
  metrics: SignalDossierMetrics;
  parsedRev: ParsedRevenueMetrics;
  unitPricing: UnitPricingInfo;
  userScale: UserScaleSignal;
}): LocalizedSignalDossier {
  const { locale, item, benchmark, metrics, parsedRev, unitPricing, userScale } =
    params;
  const entity = extractSignalEntityName(item, locale);
  const proof = getProofTierLabel(locale, item, parsedRev);
  const topics = new Set(item.topics ?? []);
  const validTopics = (item.topics ?? []).filter((slug): slug is TopicSlug =>
    isValidTopicSlug(slug)
  );
  const primaryNiche = validTopics[0]
    ? getTopicCopy(validTopics[0], locale).label
    : getSourceCopy(item.sourcePlatform, locale).shortLabel;
  const confirmedStr = metrics.techStackConfirmed.join(" / ");
  const recStr = metrics.techStackRecommended.join(" + ");
  const formFactor = getFormFactorLabel(locale, item);

  const safeEnText = (raw: string, fallback: string): string =>
    locale === "en" && CJK_CHAR_RE.test(raw) ? fallback : raw;

  const whatClean = safeEnText(
    item.whatItIs,
    "Solves a focused operational bottleneck for niche SMB or indie users."
  );
  const bizClean = safeEnText(
    item.businessSignal,
    "Demonstrates clear monetization traction and willingness to pay."
  );
  const takeawayClean = safeEnText(
    item.indieTakeaway,
    "Carve out a narrower vertical workflow and validate willingness to pay early."
  );

  if (locale === "zh") {
    const revFact =
      parsedRev.monthlyUsd !== null
        ? `月营收约 ${formatCompactUsd(parsedRev.monthlyUsd)}（年化 ${formatCompactUsd(parsedRev.monthlyUsd * 12)}）`
        : parsedRev.annualUsd !== null
          ? `年营收约 ${formatCompactUsd(parsedRev.annualUsd)}（折合月均 ${formatCompactUsd(Math.round(parsedRev.annualUsd / 12))}）`
          : item.sourcePlatform === "appstore"
            ? `已进入 App Store 畅销榜（${item.metricsBadge}），具备稳定移动端内购现金流`
            : unitPricing.summary
              ? `已公布定价（${unitPricing.summary}），但原帖暂未披露整体 MRR/ARR 流水`
              : "原帖暂未公开具体 MRR/ARR 或净利润报表，建议结合竞品与流量工具交叉核验";

    const profitabilityVerdict =
      metrics.profitabilityStatus === "verified_profitable"
        ? `依据「${proof}」，${entity} 已跑通正向现金流${unitPricing.profitMarginPct ? `（披露利润率约 ${unitPricing.profitMarginPct}%）` : ""}，商业闭环已验证。`
        : metrics.profitabilityStatus === "revenue_disclosed"
          ? `来源披露了明确收入信号（${proof}），但建议进一步核查留存率与获客成本后的真实净利。`
          : metrics.profitabilityStatus === "early_monetizing"
            ? `已上线收费方案（${unitPricing.summary ?? "商业定价"}），仍处于早期验证 PMF 与复购率阶段，尚未披露规模化利润。`
            : metrics.profitabilityStatus === "demand_only"
              ? `属于尚未被充分满足的真实买方痛点，已有明确预算意愿但尚未形成头部垄断产品。`
              : `当前以产品发布/技术热度为主，原帖未披露盈利数据，适合观察其后续付费转化机制。`;

    const userScaleAndTraction = userScale.explicitCount
      ? `信源提及规模指标「${userScale.explicitCount}」${userScale.engagementProxy ? `，社区互动热度 ${userScale.engagementProxy}` : ""}。`
      : userScale.estimatedPayingUsers !== null
        ? `原帖未公布精确总注册用户数；按已披露月收与客单价反推，活跃付费客户约 ~${userScale.estimatedPayingUsers.toLocaleString("en-US")} 名。`
        : userScale.engagementProxy
          ? `原帖未公开精确活跃/付费用户数，当前可核验的一手社区热度信号为「${userScale.engagementProxy}」。`
          : `原帖暂未公开 MAU、下载量或付费客户数，建议点击产品官网通过 Similarweb / 商店评论数做二次体量核查。`;

    const techStackAnalysis = confirmedStr
      ? `原帖可识别技术/生态组件：${confirmedStr}。定位为${formFactor}；若一人公司复刻 MVP，推荐极简低运维架构：${recStr}。`
      : `原帖未公开底层源码技术栈，从产品形态判断属于「${formFactor}」。一人公司低成本复刻建议采用：${recStr}，优先压低固定服务器与 API 变动成本。`;

    const risks: string[] = [];
    if (topics.has("chrome-extension") || topics.has("shopify") || item.sourcePlatform === "appstore") {
      risks.push("平台依赖风险：强绑定单一应用商店审核、抽成与 API 变更规则，上线前需预留独立站承接与合规冗余。");
    }
    if (topics.has("ai-agents") || /\b(?:ai|llm|gpt|claude|ocr|audio|video)\b/i.test(extractCombinedEnglishCorpus(item))) {
      risks.push("毛利与巨头挤压风险：若仅做浅层模型调用，易受大模型原生能力升级挤压且 Token 成本吞噬净利，必须沉淀垂直工作流与数据规则。");
    }
    if (unitPricing.hasLtd) {
      risks.push("买断制现金流风险：一次性买断（LTD）虽冷启动转化快，但需严控重算力用户的终身 API 成本上限（如自带 Key 或按月限额）。");
    }
    if (risks.length < 2) {
      risks.push("冷启动与留存风险：工具类产品容易陷入「用完即走」的高 Churn，需将单次工具嵌入每周高频工作流或团队协作节点。");
    }
    if (risks.length < 2) {
      risks.push("信息核验风险：社区自述数据可能存在幸存者偏差，投入开发前务必亲自试用竞品、核对定价页与近 30 天真实用户评价。");
    }

    const angles: string[] = [
      `核心切入方向：${takeawayClean}`,
      unitPricing.hasLtd
        ? "定价策略微创新：保留低门槛一次性通行证/买断档承接反订阅用户，同时为高频团队用户增加云同步月付档。"
        : "反订阅平替切口：针对海外成熟竞品涨价槽点，砍掉 80% 冗余功能，提供轻量版或本地优先的一次性买断/低价年付方案。",
      `垂直与区域套利：围绕「${primaryNiche}」赛道，把核心交付物适配到更窄的行业模板（如跨境电商、律所、财税、独立创作者）或日/中文等非英语高付费市场。`,
    ];

    const checklist: string[] = [
      "花 2 小时检索竞品 1~3 星差评（App Store / Chrome 商店 / Reddit / G2），提炼 3 个用户反复抱怨但竞品未修的痛点。",
      "搭建 1 页清晰展示痛点与定价的落地页（可附 Waitlist 或 $9 预售占位），去原帖同类社区发实测讨论贴验证前 10 个意向客户。",
      `严格限定首版仅做 1 个核心交付动作（目标 ${metrics.mvpWeeks} 内上线），跳过复杂权限与后台，跑通首笔真实收款后再扩功能。`,
    ];

    return {
      profitabilityVerdict,
      revenueAndPricing: `${revFact}。核心商业表现：${bizClean}`,
      userScaleAndTraction,
      techStackAnalysis,
      targetIcpAndTrigger: `目标场景聚焦于「${primaryNiche}」高频刚需用户：${whatClean}${benchmark ? `（该信号在同赛道 ${benchmark.peerCount} 例样本中评分 ${item.score.toFixed(1)}/10，位列全库前 ${benchmark.topPercentile}%）。` : ""}`,
      distributionPlaybook: topics.has("seo-growth")
        ? "核心依托长尾关键词与免费在线小工具矩阵承接高意图自然搜索流量，在导出/批量处理环节设置付费转化墙。"
        : topics.has("chrome-extension") || topics.has("shopify") || item.sourcePlatform === "appstore"
          ? "依托应用商店生态内高意图搜索词（ASO/商店 SEO）自然获客，配合精准场景演示短视频与社区口碑放大复利。"
          : item.sourcePlatform === "github"
            ? "通过 GitHub Trending 与开发者社区自传播完成冷启动，将高星开源内核转化为托管云或企业授权付费漏斗。"
            : "通过垂直社区痛点案例复盘与 Product Hunt / HN 种子首发拿到首批付费用户，再沉淀长尾 SEO 或内容复利获客。",
      replicationAngles: angles,
      risksAndRedFlags: risks.slice(0, 3),
      validationChecklist: checklist,
    };
  }

  if (locale === "zh-TW") {
    const zhDerived = buildDerivedLocalizedDossier({
      ...params,
      locale: "zh",
    });
    return {
      profitabilityVerdict: toTraditionalTwLight(zhDerived.profitabilityVerdict),
      revenueAndPricing: toTraditionalTwLight(zhDerived.revenueAndPricing),
      userScaleAndTraction: toTraditionalTwLight(zhDerived.userScaleAndTraction),
      techStackAnalysis: toTraditionalTwLight(zhDerived.techStackAnalysis),
      targetIcpAndTrigger: toTraditionalTwLight(zhDerived.targetIcpAndTrigger),
      distributionPlaybook: toTraditionalTwLight(zhDerived.distributionPlaybook),
      replicationAngles: zhDerived.replicationAngles.map(toTraditionalTwLight),
      risksAndRedFlags: zhDerived.risksAndRedFlags.map(toTraditionalTwLight),
      validationChecklist: zhDerived.validationChecklist.map(toTraditionalTwLight),
    };
  }

  if (locale === "ja") {
    const revFact =
      parsedRev.monthlyUsd !== null
        ? `月間収益は約${formatCompactUsd(parsedRev.monthlyUsd)}（年換算${formatCompactUsd(parsedRev.monthlyUsd * 12)}）`
        : parsedRev.annualUsd !== null
          ? `年間収益は約${formatCompactUsd(parsedRev.annualUsd)}（月平均${formatCompactUsd(Math.round(parsedRev.annualUsd / 12))}）`
          : item.sourcePlatform === "appstore"
            ? `App Store売上ランキング入り（${item.metricsBadge}）で安定したIAP課金が確認済み`
            : unitPricing.summary
              ? `料金体系（${unitPricing.summary}）は公開済みだが、総MRR/ARRは未公表`
              : "具体的なMRR/ARR・利益額は元記事で未公開。競合やトラフィック指標での追加確認を推奨";

    const profitabilityVerdict =
      metrics.profitabilityStatus === "verified_profitable"
        ? `「${proof}」により収益化が確認済み${unitPricing.profitMarginPct ? `（開示利益率 約${unitPricing.profitMarginPct}%）` : ""}。個人開発のベンチマークとして信頼度が高い案件です。`
        : metrics.profitabilityStatus === "revenue_disclosed"
          ? `収益シグナルが開示されています（${proof}）。継続率と集客コストを加味した実質利益率の確認が重要です。`
          : metrics.profitabilityStatus === "early_monetizing"
            ? `有料プラン（${unitPricing.summary ?? "商用課金"}）を展開中ですが、黒字規模は未公開の初期検証フェーズです。`
            : metrics.profitabilityStatus === "demand_only"
              ? `明確な課金意欲を伴う顧客課題シグナルであり、単機能ツールでの参入余地があります。`
              : `ローンチ初期または技術トラクション中心のシグナルで、収益実績は未公開です。`;

    const userScaleAndTraction = userScale.explicitCount
      ? `元情報で確認できる規模指標：「${userScale.explicitCount}」${userScale.engagementProxy ? `（コミュニティ指標：${userScale.engagementProxy}）` : ""}。`
      : userScale.estimatedPayingUsers !== null
        ? `正確な総ユーザー数は非公開ですが、収益と単価から推定すると有料顧客は約~${userScale.estimatedPayingUsers.toLocaleString("en-US")}人規模です。`
        : userScale.engagementProxy
          ? `正確なMAU・有料会員数は非公開。確認できる一次トラクションは「${userScale.engagementProxy}」です。`
          : "正確なユーザー数・DL数は元記事で未公開。公式サイトやストアレビュー数での補完確認を推奨します。";

    const techStackAnalysis = confirmedStr
      ? `確認できた技術・エコシステム要素：${confirmedStr}。形態は「${formFactor}」。ソロ開発の最小構成案：${recStr}。`
      : `元記事に内部スタックの明記はありませんが、形態は「${formFactor}」です。個人開発の低固定費構成としては ${recStr} が現実的です。`;

    return {
      profitabilityVerdict,
      revenueAndPricing: `${revFact}。商業メモ：${bizClean}`,
      userScaleAndTraction,
      techStackAnalysis,
      targetIcpAndTrigger: `「${primaryNiche}」領域の実務課題を解決：${whatClean}${benchmark ? `（同領域${benchmark.peerCount}件中スコア${item.score.toFixed(1)}/10・全体上位${benchmark.topPercentile}%）。` : ""}`,
      distributionPlaybook: topics.has("seo-growth")
        ? "ロングテール検索と無料ミニツール群で高意図ユーザーを集客し、エクスポートや自動化機能で有料転換する構造です。"
        : topics.has("chrome-extension") || topics.has("shopify") || item.sourcePlatform === "appstore"
          ? "ストア内検索（ASO/キーワード最適化）による自然な高意図流入を軸に、実演ショート動画とレビューで複利集客します。"
          : "専門コミュニティでの課題共有やProduct Hunt / HN初動で初期顧客を獲得し、SEOや口コミ定着へ繋げる導線です。",
      replicationAngles: [
        `最優先の参入切り口：${takeawayClean}`,
        "脱サブスク疲れ戦略：既存ツールの値上げ不満に対し、不要機能を削った買い切り（LTD）または低価格年額プランで差別化。",
        `日本・特定業種ローカライズ：「${primaryNiche}」の核となる機能を日本の商習慣・会計/ECツール連携へ特化させる余地があります。`,
      ],
      risksAndRedFlags: [
        "プラットフォーム依存リスク：特定ストア審査や外部API仕様変更の影響を受けるため、独自集客導線の併用が必要です。",
        "チャーン・単発利用リスク：一度使って終わるツールは解約率が高いため、週次の定常業務へ組み込む設計が不可欠です。",
        "API原価と大手内製化リスク：単純なLLMラッパーは粗利悪化と公式機能による代替リスクが高いため、業務固有ルールを差別化軸にしてください。",
      ],
      validationChecklist: [
        "競合の低評価レビュー（星1〜3）やReddit不満スレを2時間調査し、未解決の不満を3つ抽出する。",
        "価格と価値提案を明記した1ページLPを作成し、対象コミュニティで最初の10人の検証ユーザーを集める。",
        `初版は核となる1機能に絞り（目安 ${metrics.mvpWeeks}）、初回の有料決済を確認してから拡張する。`,
      ],
    };
  }

  // English — strictly zero CJK
  const revFact =
    parsedRev.monthlyUsd !== null
      ? `Disclosed monthly revenue around ${formatCompactUsd(parsedRev.monthlyUsd)} (~${formatCompactUsd(parsedRev.monthlyUsd * 12)}/yr)`
      : parsedRev.annualUsd !== null
        ? `Disclosed annual revenue around ${formatCompactUsd(parsedRev.annualUsd)} (~${formatCompactUsd(Math.round(parsedRev.annualUsd / 12))}/mo)`
        : item.sourcePlatform === "appstore"
          ? `Ranked on App Store Top Grossing charts, confirming recurring mobile IAP cashflow (exact USD not public)`
          : unitPricing.summary
            ? `Explicit pricing (${unitPricing.summary}) is live, though total MRR/ARR has not been publicly disclosed`
            : "Exact MRR/ARR and net profit are not disclosed in the primary post; cross-check pricing page and traffic signals";

  const profitabilityVerdict =
    metrics.profitabilityStatus === "verified_profitable"
      ? `Backed by ${proof}, ${entity} demonstrates validated revenue cashflow${unitPricing.profitMarginPct ? ` (~${unitPricing.profitMarginPct}% margin disclosed)` : ""}.`
      : metrics.profitabilityStatus === "revenue_disclosed"
        ? `Shows disclosed revenue metrics (${proof}); verify net margin after AI/infra spend and churn before replicating.`
        : metrics.profitabilityStatus === "early_monetizing"
          ? `Active commercial pricing (${unitPricing.summary ?? "paid tiers"}) is live, while profitability scale remains undisclosed.`
          : metrics.profitabilityStatus === "demand_only"
            ? `Represents a direct buyer pain signal with willingness-to-pay intent rather than an already monetized incumbent.`
            : `Primarily an early launch or developer traction signal with financials not yet publicly disclosed.`;

  const safeExplicitUsers =
    userScale.explicitCount && !CJK_CHAR_RE.test(userScale.explicitCount)
      ? userScale.explicitCount
      : null;
  const safeProxy =
    userScale.engagementProxy && !CJK_CHAR_RE.test(userScale.engagementProxy)
      ? userScale.engagementProxy
      : null;

  const userScaleAndTraction = safeExplicitUsers
    ? `Source cites scale metric "${safeExplicitUsers}"${safeProxy ? ` alongside community traction (${safeProxy})` : ""}.`
    : userScale.estimatedPayingUsers !== null
      ? `Exact total user count is undisclosed; dividing reported monthly revenue by unit price implies ~${userScale.estimatedPayingUsers.toLocaleString("en-US")} active paying customers.`
      : safeProxy
        ? `Exact MAU/customer count is not publicly disclosed; observable community traction is ${safeProxy}.`
        : "Exact user count, downloads, and active customer numbers are not disclosed in the source; check store reviews or web traffic to estimate scale.";

  const techStackAnalysis = confirmedStr
    ? `Observed stack/ecosystem signals: ${confirmedStr} (${formFactor}). For a lean $0-ops solo replica, pair ${recStr}.`
    : `Underlying source code stack is not explicitly disclosed (${formFactor}). A lean solo-founder replica fits well on ${recStr} to keep fixed hosting near $0.`;

  const risks: string[] = [];
  if (topics.has("chrome-extension") || topics.has("shopify") || item.sourcePlatform === "appstore") {
    risks.push("Platform policy risk: heavy reliance on a single store review queue, rev-share, or third-party API rules requires building owned distribution early.");
  }
  if (topics.has("ai-agents") || /\b(?:ai|llm|gpt|claude|ocr|audio|video)\b/i.test(extractCombinedEnglishCorpus(item))) {
    risks.push("Margin & commoditization risk: thin AI wrappers get squeezed by foundation model updates and API token costs — anchor value in vertical workflow lock-in.");
  }
  if (unitPricing.hasLtd) {
    risks.push("LTD unit-economics risk: lifetime deals convert fast at launch, so cap heavy recurring API/compute usage or use BYOK for power users.");
  }
  if (risks.length < 2) {
    risks.push("One-shot churn risk: single-task utilities suffer quick cancellations unless tied to a recurring weekly workflow or team export loop.");
  }
  if (risks.length < 2) {
    risks.push("Survivorship bias risk: self-reported community numbers can omit ad spend or refund rates — audit live reviews and pricing tiers before committing.");
  }

  return {
    profitabilityVerdict,
    revenueAndPricing: `${revFact}. Commercial note: ${bizClean}`,
    userScaleAndTraction,
    techStackAnalysis,
    targetIcpAndTrigger: `Focused on high-intent buyers in ${primaryNiche}: ${whatClean}${benchmark ? ` (Scores ${item.score.toFixed(1)}/10 across ${benchmark.peerCount} peers, Top ${benchmark.topPercentile}% overall).` : ""}`,
    distributionPlaybook: topics.has("seo-growth")
      ? "Captures high-intent organic search via programmatic SEO pages and free mini-tools, converting users at pro export or automation gates."
      : topics.has("chrome-extension") || topics.has("shopify") || item.sourcePlatform === "appstore"
        ? "Rides native marketplace keyword search (ASO / store discovery) paired with short-form workflow demos and review velocity."
        : item.sourcePlatform === "github"
          ? "Uses GitHub Trending and developer word-of-mouth for top-of-funnel adoption, converting teams into managed cloud or commercial tiers."
          : "Bootstraps initial buyers through targeted practitioner threads and Product Hunt / HN launches before compounding SEO or ecosystem referrals.",
    replicationAngles: [
      `Primary builder wedge: ${takeawayClean}`,
      unitPricing.hasLtd
        ? "Hybrid pricing wedge: keep a low-friction one-time pass for solo buyers while layering a recurring tier for automated/team sync."
        : "Anti-subscription wedge: unbundle the core 20% workflow from bloated incumbents with a simpler flat-rate or local-first alternative.",
      `Vertical & geo arbitrage: adapt this ${primaryNiche} workflow for a tighter high-LTV vertical (agencies, legal, e-commerce, finance) or localized non-English market.`,
    ],
    risksAndRedFlags: risks.slice(0, 3),
    validationChecklist: [
      "Spend 2 hours mining 1-to-3-star competitor reviews (App Store, Chrome Web Store, Reddit, G2) for 3 recurring unfixed complaints.",
      "Ship a 1-page offer with transparent pricing (waitlist or paid pre-order) and validate demand with 10 real practitioners in the target community.",
      `Constrain v1 strictly to one painful job-to-be-done (target ${metrics.mvpWeeks}) and validate first real payment before expanding scope.`,
    ],
  };
}
