import type { Locale } from "@/i18n/config";
import {
  getSourceCopy,
  getTopicCopy,
  isValidTopicSlug,
  SOURCE_DEFINITIONS,
  type TopicSlug,
} from "@/lib/seo-taxonomy";
import { toSafeHttpUrl } from "@/lib/utils";
import type { ResolvedSignalDossier, SignalItem } from "@/types/signal";

export interface SignalBenchmarkStats {
  corpusSize: number;
  peerCount: number;
  peerRevenueCount: number;
  peerAvgScore: number;
  higherOrEqualRank: number;
  topPercentile: number;
  primaryTopicSlug: TopicSlug | null;
}

export interface SignalFactRow {
  key:
    | "entity"
    | "verification"
    | "monetization"
    | "distribution"
    | "architecture"
    | "provenance";
  label: string;
  value: string;
  href?: string;
}

export interface SignalFaqItem {
  question: string;
  answer: string;
}

const CJK_CHAR_RE = /[\u4e00-\u9fff\u3040-\u30ff]/;
const GENERIC_HEADLINE_STARTERS_RE =
  /^(?:how|why|what|looking\s+for|anyone\s+know|need\s+a|built\s+a|i\s+built|my\s+solo|solo[-\s]built|we\s+hit|from\s+\$?\d)/i;

function extractDomainBrand(productUrl?: string | null): string | null {
  const safe = toSafeHttpUrl(productUrl);
  if (safe === "#") return null;
  try {
    const host = new URL(safe).hostname.replace(/^www\./i, "");
    const skipHosts = new Set([
      "github.com",
      "producthunt.com",
      "news.ycombinator.com",
      "reddit.com",
      "old.reddit.com",
      "indiehackers.com",
      "trustmrr.com",
      "acquire.com",
      "app.acquire.com",
      "microns.io",
      "skool.com",
      "empireflippers.com",
      "apify.com",
      "apps.shopify.com",
      "apps.apple.com",
    ]);
    if (skipHosts.has(host.toLowerCase())) return null;
    const base = host.split(".")[0] ?? "";
    if (base.length >= 3 && base.length <= 28 && /^[a-z0-9-]+$/i.test(base)) {
      return base.charAt(0).toUpperCase() + base.slice(1);
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Extracts a concise, clean product/repo/entity name for structured tables, JSON-LD SoftwareApplication,
 * and self-contained GEO FAQ questions. Guarantees zero CJK characters when locale === "en".
 */
export function extractSignalEntityName(
  item: Pick<
    SignalItem,
    "title" | "titleOrig" | "productUrl" | "sourceUrl" | "category"
  >,
  locale: Locale
): string {
  const rawCandidates =
    locale === "en"
      ? [item.title, item.titleOrig]
      : [item.titleOrig, item.title];

  for (const candidate of rawCandidates) {
    if (!candidate) continue;
    const cleaned = candidate
      .replace(/^(?:show|ask|tell|launch)\s+hn\s*:\s*/i, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleaned) continue;

    // Match explicit prefix before separator: "SnapInvoice — ...", "SnapInvoice：...", "owner/repo - ..."
    const prefixMatch = cleaned.match(
      /^([A-Za-z0-9][A-Za-z0-9._/\s+-]{1,34}?)\s*(?:[—–:|｜：]|\s-\s)\s*.+/
    );
    if (prefixMatch?.[1]) {
      const prefix = prefixMatch[1].trim();
      if (
        prefix.split(/\s+/).length <= 4 &&
        !GENERIC_HEADLINE_STARTERS_RE.test(prefix) &&
        (locale !== "en" || !CJK_CHAR_RE.test(prefix))
      ) {
        return prefix;
      }
    }
  }

  // Check GitHub owner/repo from sourceUrl or productUrl
  for (const urlCandidate of [item.productUrl, item.sourceUrl]) {
    const safe = toSafeHttpUrl(urlCandidate);
    if (safe === "#") continue;
    try {
      const parsed = new URL(safe);
      if (parsed.hostname.toLowerCase() === "github.com") {
        const segs = parsed.pathname.split("/").filter(Boolean);
        if (segs.length >= 2) {
          return `${segs[0]}/${segs[1]}`;
        }
      }
    } catch {
      // ignore
    }
  }

  const domainBrand = extractDomainBrand(item.productUrl);
  if (domainBrand) return domainBrand;

  const fallbackTitle =
    locale === "en" && CJK_CHAR_RE.test(item.title)
      ? item.titleOrig || "This SaaS Case"
      : item.title;
  const normalizedFallback = fallbackTitle
    .replace(/^(?:show|ask|tell|launch)\s+hn\s*:\s*/i, "")
    .trim();

  if (locale === "en" && CJK_CHAR_RE.test(normalizedFallback)) {
    return item.category === "pain_point"
      ? "This SMB Buyer Demand Signal"
      : "This Indie Software Case";
  }

  return normalizedFallback.length > 48
    ? `${normalizedFallback.slice(0, 45).trimEnd()}...`
    : normalizedFallback;
}

export function computeSignalBenchmarkStats<
  T extends {
    id: string;
    score: number;
    category: string;
    metricType: string;
    topics: TopicSlug[];
  },
>(target: T, corpus: readonly T[]): SignalBenchmarkStats {
  const safeCorpus = corpus.length > 0 ? corpus : [target];
  const primaryTopicSlug: TopicSlug | null = target.topics[0] ?? null;

  const peers = primaryTopicSlug
    ? safeCorpus.filter((r) => r.topics.includes(primaryTopicSlug))
    : safeCorpus.filter((r) => r.category === target.category);
  const effectivePeers = peers.length > 0 ? peers : safeCorpus;

  const peerCount = effectivePeers.length;
  const peerRevenueCount = effectivePeers.filter(
    (r) => r.category === "revenue" || r.metricType === "revenue"
  ).length;
  const sumScore = effectivePeers.reduce((acc, r) => acc + r.score, 0);
  const peerAvgScore =
    peerCount > 0 ? Math.round((sumScore / peerCount) * 10) / 10 : target.score;

  const higherCount = safeCorpus.filter((r) => r.score > target.score).length;
  const higherOrEqualRank = higherCount + 1;
  const rawPct = Math.ceil((higherOrEqualRank / safeCorpus.length) * 100);
  const topPercentile = Math.min(99, Math.max(1, rawPct));

  return {
    corpusSize: safeCorpus.length,
    peerCount,
    peerRevenueCount,
    peerAvgScore,
    higherOrEqualRank,
    topPercentile,
    primaryTopicSlug,
  };
}

function classifyMonetizationModel(locale: Locale, item: SignalItem): string {
  const hay =
    `${item.metricsBadge} ${item.businessSignal} ${item.titleOrig} ${item.whatItIs}`.toLowerCase();

  const hasLtd =
    /\bltd\b|lifetime|one-off|one-time|buyout|买断|買斷|单次|單次|買い切り|都度/.test(
      hay
    );
  const hasSub =
    /\/mo\b|\/yr\b|mrr\b|arr\b|subscription|saas|订阅|訂閱|年付|月付|月額|年額|サブスク/.test(
      hay
    );
  const hasIap =
    item.sourcePlatform === "appstore" || /\biap\b|内购|內購|アプリ内課金/.test(hay);
  const hasUsageOrPerf =
    /usage|credit|commission|performance|per\s+seat|抽成|按量|成果報酬|従量/.test(
      hay
    );
  const hasExitMultiple =
    item.sourcePlatform === "acquire" ||
    /multiple|asking|valuation|挂牌|掛牌|估值|売却|評価倍率/.test(hay);

  if (locale === "zh") {
    if (item.category === "pain_point") {
      return hasLtd
        ? "高意向甲方付费诉求（偏好一次性买断 / 去订阅化定价）"
        : "高意向 B2B / 中小商家真实采购预算验证";
    }
    if (hasExitMultiple) return `盈利 SaaS 并购估值与现金流模型（${item.metricsBadge}）`;
    if (hasIap) return `移动端免费下载 + 年度/周度内购订阅墙（${item.metricsBadge}）`;
    if (hasLtd && hasSub) return "订阅制（MRR）+ 一次性买断（LTD）双轨混合变现";
    if (hasLtd) return "反订阅疲劳：一次性买断（LTD）/ 按次通行证模式";
    if (hasUsageOrPerf) return "基础订阅费 + 按效果抽成 / 用量阶梯计费";
    if (item.category === "ai_trend") return "MIT/开源引流 + 云托管 SaaS / 企业私有化部署变现";
    return `垂直场景高频刚需订阅制（核心指标：${item.metricsBadge}）`;
  }

  if (locale === "zh-TW") {
    if (item.category === "pain_point") {
      return hasLtd
        ? "高意向買家付費訴求（偏好一次性買斷 / 去訂閱化定價）"
        : "高意向 B2B / 中小商家真實採購預算驗證";
    }
    if (hasExitMultiple) return `獲利 SaaS 併購估值與現金流模型（${item.metricsBadge}）`;
    if (hasIap) return `行動端免費下載 + 年度/週度內購訂閱牆（${item.metricsBadge}）`;
    if (hasLtd && hasSub) return "訂閱制（MRR）+ 一次性買斷（LTD）雙軌混合變現";
    if (hasLtd) return "反訂閱疲勞：一次性買斷（LTD）/ 按次通行證模式";
    if (hasUsageOrPerf) return "基礎訂閱費 + 按效果抽成 / 用量階梯計費";
    if (item.category === "ai_trend") return "開源引流 + 雲端託管 SaaS / 企業私有化部署變現";
    return `垂直場景高頻剛需訂閱制（核心指標：${item.metricsBadge}）`;
  }

  if (locale === "ja") {
    if (item.category === "pain_point") {
      return hasLtd
        ? "強い課金ニーズ（買い切り・都度課金モデルへの高い需要）"
        : "実務ユーザー・中小事業者の明確なツール導入予算シグナル";
    }
    if (hasExitMultiple) return `黒字Micro-SaaSのARR評価倍率・M&A収益モデル（${item.metricsBadge}）`;
    if (hasIap) return `無料DL＋年額・週額アプリ内課金（IAP）モデル（${item.metricsBadge}）`;
    if (hasLtd && hasSub) return "月額サブスク（MRR）＋買い切り（LTD）のハイブリッド課金";
    if (hasLtd) return "脱サブスク疲れを狙う買い切り（LTD）・都度パス課金";
    if (hasUsageOrPerf) return "基本月額＋成果報酬／従量課金ハイブリッド設計";
    if (item.category === "ai_trend") return "OSS公開による開発者集客＋マネージドクラウド課金（Open-Core）";
    return `特化型B2B/プロシューマー向け継続課金モデル（指標：${item.metricsBadge}）`;
  }

  // English — strictly ASCII/Latin
  const enSafeBadge = CJK_CHAR_RE.test(item.metricsBadge)
    ? `${item.score.toFixed(1)}/10`
    : item.metricsBadge;
  if (item.category === "pain_point") {
    return hasLtd
      ? "Validated buyer willingness-to-pay (strong preference for flat-rate or one-off buyout)"
      : "High-intent SMB / practitioner software budget validation";
  }
  if (hasExitMultiple) {
    return `Profitable Micro-SaaS cashflow & acquisition multiple (${enSafeBadge})`;
  }
  if (hasIap) {
    return `Freemium mobile utility + annual/weekly IAP subscription paywall (${enSafeBadge})`;
  }
  if (hasLtd && hasSub) {
    return "Hybrid recurring subscription (MRR) + one-off Lifetime Deal (LTD) tiers";
  }
  if (hasLtd) {
    return "Anti-subscription wedge: one-off buyout / pay-per-use pass";
  }
  if (hasUsageOrPerf) {
    return "Base SaaS subscription + performance / usage-based expansion tier";
  }
  if (item.category === "ai_trend") {
    return "Permissive OSS adoption funnel + managed cloud hosting / enterprise license";
  }
  return `Focused vertical recurring SaaS model (${enSafeBadge})`;
}

function classifyDistributionChannel(locale: Locale, item: SignalItem): string {
  const topics = new Set(item.topics ?? []);
  const hay =
    `${item.businessSignal} ${item.indieTakeaway} ${item.titleOrig}`.toLowerCase();

  const hasSeo = /\bseo\b|programmatic|organic\s+search|搜索自然流|自然検索/.test(hay);
  const hasShortVideo = /tiktok|reels|shorts|短视频|短影片|ショート動画/.test(hay);
  const hasColdOutreach = /cold\s*email|outreach|dm\b|冷邮件|冷郵件/.test(hay);

  if (locale === "zh") {
    if (topics.has("chrome-extension")) return "Chrome 应用商店长尾词自然搜索 + 场景口碑裂变";
    if (topics.has("shopify")) return "Shopify App Store 生态分发 + 跨境卖家社群精准触达";
    if (item.sourcePlatform === "appstore" || hasShortVideo)
      return "App Store 关键词 ASO + TikTok / Reels 零买量短视频冷启动";
    if (item.sourcePlatform === "github")
      return "GitHub Trending 开发者自传播 + 技术社区集成背书";
    if (hasSeo) return "程序化 SEO / 免费小工具矩阵承接高意图搜索词";
    if (hasColdOutreach) return "精准行业名单冷邮件外呼（Cold Email）+ 痛点直击";
    if (item.sourcePlatform === "reddit") return "Reddit 垂直行业版块痛点截流与真实案例复盘获客";
    if (item.sourcePlatform === "hackernews") return "Hacker News 极客早期种子用户验证与技术口碑扩散";
    return "Product Hunt / 独立开发者社区首发冷启动 + 细分垂直口碑沉淀";
  }

  if (locale === "zh-TW") {
    if (topics.has("chrome-extension")) return "Chrome 線上應用程式商店自然搜尋 + 口碑傳播";
    if (topics.has("shopify")) return "Shopify App Store 生態分發 + 電商賣家社群觸達";
    if (item.sourcePlatform === "appstore" || hasShortVideo)
      return "App Store 關鍵字 ASO + TikTok / Reels 短影片自然流量冷啟動";
    if (item.sourcePlatform === "github")
      return "GitHub Trending 開發者自傳播 + 技術社群背書";
    if (hasSeo) return "程式化 SEO / 免費小工具矩陣承接長尾搜尋流量";
    if (hasColdOutreach) return "精準潛客名單冷郵件開發（Cold Email）+ 痛點直擊";
    if (item.sourcePlatform === "reddit") return "Reddit 垂直產業版塊痛點截流與實戰復盤獲客";
    if (item.sourcePlatform === "hackernews") return "Hacker News 技術決策者種子驗證與口碑擴散";
    return "Product Hunt / 創辦人社群首發冷啟動 + 垂直場景留存";
  }

  if (locale === "ja") {
    if (topics.has("chrome-extension")) return "Chromeウェブストア自然検索（ASO）＋口コミ流入";
    if (topics.has("shopify")) return "Shopifyアプリストア内検索＋EC事業者コミュニティ導線";
    if (item.sourcePlatform === "appstore" || hasShortVideo)
      return "App Store ASO対策＋TikTok / Reelsショート動画オーガニック集客";
    if (item.sourcePlatform === "github")
      return "GitHub Trending開発者バイラル＋OSSエコシステム導入";
    if (hasSeo) return "プログラマティックSEO・無料ツール導線による検索流入";
    if (hasColdOutreach) return "ターゲット業種特化のコールドメール営業＋課題解決提案";
    if (item.sourcePlatform === "reddit") return "Reddit専門サブレディットの課題スレッド起点の初期集客";
    if (item.sourcePlatform === "hackernews") return "Hacker News技術者層へのアーリーアダプター検証";
    return "Product Hunt / Indie Hackersローンチ初動＋ニッチ領域での継続定着";
  }

  // English — strictly ASCII/Latin
  if (topics.has("chrome-extension")) {
    return "Chrome Web Store organic keyword search + workflow word-of-mouth";
  }
  if (topics.has("shopify")) {
    return "Shopify App Store marketplace search + merchant community distribution";
  }
  if (item.sourcePlatform === "appstore" || hasShortVideo) {
    return "App Store ASO + zero-ad-spend TikTok / Reels organic short-form demos";
  }
  if (item.sourcePlatform === "github") {
    return "GitHub Trending developer velocity + README / self-hosted adoption funnel";
  }
  if (hasSeo) {
    return "Programmatic SEO & high-intent long-tail organic search capture";
  }
  if (hasColdOutreach) {
    return "Targeted B2B cold outreach + high-ROI workflow pitch";
  }
  if (item.sourcePlatform === "reddit") {
    return "Vertical Reddit buyer communities & practitioner thread engagement";
  }
  if (item.sourcePlatform === "hackernews") {
    return "Hacker News technical early-adopter launch & developer advocacy";
  }
  return "Community launch (Product Hunt / Indie Hackers) + niche organic retention";
}

function classifySoloArchitecture(locale: Locale, item: SignalItem): string {
  const topics = new Set(item.topics ?? []);

  if (locale === "zh") {
    if (topics.has("local-ai")) return "纯端侧 WebGPU / WebAssembly 架构（零云端 GPU 算力账单，近 100% 毛利）";
    if (topics.has("chrome-extension")) return "轻量 Manifest V3 浏览器插件 + 极简鉴权计费后端（单人 1~2 周可交付 MVP）";
    if (topics.has("ios-apps")) return "原生极简移动端工具 + 本地优先存储与内购订阅闭环（单人可独立维护）";
    if (topics.has("stripe") || topics.has("b2b-automation"))
      return "官方 Webhook / API 自动化桥接服务（聚焦单一高价值后台脏活，极低运维负担）";
    if (topics.has("ai-agents")) return "垂直场景结构化 Prompt / MCP 工作流封装（重行业规则交付，非通用聊天套壳）";
    return "单点切入型 Micro-SaaS 架构（砍掉 80% 冗余功能，适合一人公司低成本长线运营）";
  }

  if (locale === "zh-TW") {
    if (topics.has("local-ai")) return "純端側 WebGPU / WebAssembly 架構（零雲端 GPU 算力帳單，近 100% 毛利）";
    if (topics.has("chrome-extension")) return "輕量 Manifest V3 瀏覽器外掛 + 極簡計費後端（單人 1~2 週可交付 MVP）";
    if (topics.has("ios-apps")) return "原生極簡行動端工具 + 本機優先儲存與內購訂閱閉環（單人可獨立維護）";
    if (topics.has("stripe") || topics.has("b2b-automation"))
      return "官方 Webhook / API 自動化橋接服務（聚焦單一高價值後台任務，低維運負擔）";
    if (topics.has("ai-agents")) return "垂直場景結構化 Prompt / MCP 工作流封裝（重商業交付，非通用聊天套殼）";
    return "單點切入型 Micro-SaaS 架構（砍掉 80% 臃腫功能，適合一人公司低成本營運）";
  }

  if (locale === "ja") {
    if (topics.has("local-ai")) return "ブラウザ完結型WebGPU / Wasm構成（クラウドGPU費ゼロ・粗利率ほぼ100%）";
    if (topics.has("chrome-extension")) return "軽量ブラウザ拡張＋最小限の課金API構成（個人で1〜2週間でMVP構築可能）";
    if (topics.has("ios-apps")) return "単機能モバイルユーティリティ＋IAP課金構成（ソロ開発で低コスト運用可能）";
    if (topics.has("stripe") || topics.has("b2b-automation"))
      return "Webhook / 会計API連携ブリッジ（単一業務に特化し保守コストを最小化）";
    if (topics.has("ai-agents")) return "業界特化型AIワークフロー / MCP実装（汎用チャットではない実務直結設計）";
    return "単機能特化型Micro-SaaS構成（大手ツールの不要機能を削ぎ落とした高利益設計）";
  }

  // English — strictly ASCII/Latin
  if (topics.has("local-ai")) {
    return "100% client-side WebGPU / Wasm execution (zero cloud GPU bill, ~100% gross margin)";
  }
  if (topics.has("chrome-extension")) {
    return "Lightweight browser extension + minimal billing webhook backend (1-2 week solo MVP)";
  }
  if (topics.has("ios-apps")) {
    return "Focused single-job mobile utility + IAP paywall (low-ops solo maintenance)";
  }
  if (topics.has("stripe") || topics.has("b2b-automation")) {
    return "Targeted API / webhook back-office automation bridge (high switching cost, low support load)";
  }
  if (topics.has("ai-agents")) {
    return "Domain-specific AI / MCP workflow pipeline (structured output over generic chat wrappers)";
  }
  return "Single-wedge Micro-SaaS scope (unbundles 20% core workflow for lean solo operation)";
}

export function buildSignalFactSheet(params: {
  locale: Locale;
  item: SignalItem;
  benchmark?: SignalBenchmarkStats;
  dossier?: ResolvedSignalDossier | null;
}): SignalFactRow[] {
  const { locale, item, benchmark, dossier } = params;
  const entityName = extractSignalEntityName(item, locale);
  const sourceBrand =
    SOURCE_DEFINITIONS[item.sourcePlatform]?.brandName ?? item.sourcePlatform;
  const validTopics = (item.topics ?? []).filter((slug): slug is TopicSlug =>
    isValidTopicSlug(slug)
  );
  const topicLabels = validTopics.map((slug) => getTopicCopy(slug, locale).label);
  const primaryTopicHref = validTopics[0]
    ? `/${locale}/topic/${validTopics[0]}`
    : `/${locale}/source/${item.sourcePlatform}`;

  const scoreStr = item.score.toFixed(1);
  const hasRichDossier = dossier?.source === "llm";
  const monetizationVal = hasRichDossier
    ? dossier.content.revenueAndPricing
    : classifyMonetizationModel(locale, item);
  const distributionVal = hasRichDossier
    ? dossier.content.distributionPlaybook
    : classifyDistributionChannel(locale, item);
  const architectureVal = hasRichDossier
    ? dossier.content.techStackAnalysis
    : classifySoloArchitecture(locale, item);

  if (locale === "zh") {
    const tierText =
      item.metricType === "revenue"
        ? "实名/榜单验证营收信号"
        : item.metricType === "pain"
          ? "高意向真甲方痛点验证"
          : "商业化新品 / 增长热度验证";
    const benchSuffix = benchmark
      ? ` · 全库前 ${benchmark.topPercentile}%（同赛道均值 ${benchmark.peerAvgScore.toFixed(1)}，共 ${benchmark.peerCount} 例样本）`
      : "";
    return [
      { key: "entity", label: "核心标的 / 产品", value: entityName },
      {
        key: "verification",
        label: "信号等级与赛道分位",
        value: `${tierText}（${scoreStr}/10${benchSuffix}）`,
      },
      {
        key: "monetization",
        label: "定价与商业化机制",
        value: monetizationVal,
      },
      {
        key: "distribution",
        label: "获客与冷启动路径",
        value: distributionVal,
      },
      {
        key: "architecture",
        label: "技术栈与一人公司交付",
        value: architectureVal,
      },
      {
        key: "provenance",
        label: "一手信源与所属赛道",
        value: `${sourceBrand}（${item.dateKey}）${topicLabels.length > 0 ? ` · ${topicLabels.join(" / ")}` : ""}`,
        href: primaryTopicHref,
      },
    ];
  }

  if (locale === "zh-TW") {
    const tierText =
      item.metricType === "revenue"
        ? "實名/榜單驗證營收信號"
        : item.metricType === "pain"
          ? "高意向真買家痛點驗證"
          : "商業化新品 / 成長熱度驗證";
    const benchSuffix = benchmark
      ? ` · 全庫前 ${benchmark.topPercentile}%（同賽道均值 ${benchmark.peerAvgScore.toFixed(1)}，共 ${benchmark.peerCount} 例樣本）`
      : "";
    return [
      { key: "entity", label: "核心標的 / 產品", value: entityName },
      {
        key: "verification",
        label: "信號等級與賽道分位",
        value: `${tierText}（${scoreStr}/10${benchSuffix}）`,
      },
      {
        key: "monetization",
        label: "定價與商業化機制",
        value: monetizationVal,
      },
      {
        key: "distribution",
        label: "獲客與冷啟動路徑",
        value: distributionVal,
      },
      {
        key: "architecture",
        label: "技術棧與一人公司交付",
        value: architectureVal,
      },
      {
        key: "provenance",
        label: "一手信源與所屬賽道",
        value: `${sourceBrand}（${item.dateKey}）${topicLabels.length > 0 ? ` · ${topicLabels.join(" / ")}` : ""}`,
        href: primaryTopicHref,
      },
    ];
  }

  if (locale === "ja") {
    const tierText =
      item.metricType === "revenue"
        ? "収益・売上ランキング検証済み"
        : item.metricType === "pain"
          ? "顧客課題・導入予算シグナル"
          : "商用ローンチ・成長トラクション";
    const benchSuffix = benchmark
      ? ` ・ 全体上位 ${benchmark.topPercentile}%（同領域平均 ${benchmark.peerAvgScore.toFixed(1)} / 全 ${benchmark.peerCount} 件）`
      : "";
    return [
      { key: "entity", label: "対象プロダクト / 案件", value: entityName },
      {
        key: "verification",
        label: "検証ランク・相対評価",
        value: `${tierText}（スコア ${scoreStr}/10${benchSuffix}）`,
      },
      {
        key: "monetization",
        label: "価格設計・マネタイズ構造",
        value: monetizationVal,
      },
      {
        key: "distribution",
        label: "初期集客・グロース導線",
        value: distributionVal,
      },
      {
        key: "architecture",
        label: "技術スタック・個人開発構成",
        value: architectureVal,
      },
      {
        key: "provenance",
        label: "一次情報ソース・分類領域",
        value: `${sourceBrand}（${item.dateKey}）${topicLabels.length > 0 ? ` ・ ${topicLabels.join(" / ")}` : ""}`,
        href: primaryTopicHref,
      },
    ];
  }

  // English — strictly ASCII/Latin
  const tierText =
    item.metricType === "revenue"
      ? "Verified Revenue / Grossing Proof"
      : item.metricType === "pain"
        ? "Validated Buyer Pain & Budget Signal"
        : "Commercial Launch & Traction Signal";
  const benchSuffix = benchmark
    ? ` · Top ${benchmark.topPercentile}% of ${benchmark.corpusSize} tracked signals (Niche avg ${benchmark.peerAvgScore.toFixed(1)} across ${benchmark.peerCount} cases)`
    : "";

  return [
    { key: "entity", label: "Product / Subject", value: entityName },
    {
      key: "verification",
      label: "Verification & Benchmark",
      value: `${tierText} (${scoreStr}/10${benchSuffix})`,
    },
    {
      key: "monetization",
      label: "Monetization Mechanics",
      value: monetizationVal,
    },
    {
      key: "distribution",
      label: "Distribution Wedge",
      value: distributionVal,
    },
    {
      key: "architecture",
      label: "Tech Stack & Solo Scope",
      value: architectureVal,
    },
    {
      key: "provenance",
      label: "Primary Source & Niche",
      value: `${sourceBrand} (${item.dateKey})${topicLabels.length > 0 ? ` · ${topicLabels.join(" / ")}` : ""}`,
      href: primaryTopicHref,
    },
  ];
}

/**
 * Generates 3 entity-anchored, self-contained Q&A chunks for both visible HTML (<dl id="faq">)
 * and FAQPage JSON-LD. Avoids verbatim copy-pasting of the 3 summary sentences above so Google
 * indexes genuine analytical context and RAG retrievers capture complete entity + benchmark facts.
 */
export function buildEnrichedSignalFaqEntries(
  locale: Locale,
  item: SignalItem,
  benchmark?: SignalBenchmarkStats,
  dossier?: ResolvedSignalDossier | null
): SignalFaqItem[] {
  const entityName = extractSignalEntityName(item, locale);
  const sourceBrand =
    SOURCE_DEFINITIONS[item.sourcePlatform]?.brandName ?? item.sourcePlatform;
  const sourceLabel = getSourceCopy(item.sourcePlatform, locale).shortLabel;
  const validTopics = (item.topics ?? []).filter((slug): slug is TopicSlug =>
    isValidTopicSlug(slug)
  );
  const primaryNiche = validTopics[0]
    ? getTopicCopy(validTopics[0], locale).label
    : sourceLabel;
  const monetizationModel = classifyMonetizationModel(locale, item);
  const distributionWedge = classifyDistributionChannel(locale, item);
  const soloScope = classifySoloArchitecture(locale, item);
  const scoreStr = item.score.toFixed(1);
  const badge = item.metricsBadge.trim() || scoreStr;

  // When a full LLM dossier is present, produce non-repetitive founder-grade Q&As
  // covering profitability/revenue, user scale & tech stack, and risks/replication.
  if (dossier?.source === "llm") {
    const c = dossier.content;
    const mvpWeeks = dossier.metrics.mvpWeeks;
    const benchNoteZh = benchmark
      ? `在「${primaryNiche}」赛道 ${benchmark.peerCount} 例样本中（均分 ${benchmark.peerAvgScore.toFixed(1)}），评分 ${scoreStr}/10（全库前 ${benchmark.topPercentile}%）。`
      : `商业评分 ${scoreStr}/10。`;
    const benchNoteZhTw = benchmark
      ? `在「${primaryNiche}」賽道 ${benchmark.peerCount} 例樣本中（均分 ${benchmark.peerAvgScore.toFixed(1)}），評分 ${scoreStr}/10（全庫前 ${benchmark.topPercentile}%）。`
      : `商業評分 ${scoreStr}/10。`;
    const benchNoteJa = benchmark
      ? `「${primaryNiche}」領域の${benchmark.peerCount}件（平均スコア${benchmark.peerAvgScore.toFixed(1)}）中で${scoreStr}/10（全体上位${benchmark.topPercentile}%）と評価されています。`
      : `商用スコアは${scoreStr}/10です。`;
    const benchNoteEn = benchmark
      ? `Across ${benchmark.peerCount} tracked ${primaryNiche} peers (avg ${benchmark.peerAvgScore.toFixed(1)}/10), it scores ${scoreStr}/10 (Top ${benchmark.topPercentile}%).`
      : `Editorial viability score: ${scoreStr}/10.`;

    if (locale === "zh") {
      return [
        {
          question: `「${entityName}」盈利了吗？真实营收数据与定价结构如何？`,
          answer: `${c.profitabilityVerdict} ${c.revenueAndPricing} ${benchNoteZh}`,
        },
        {
          question: `「${entityName}」的用户规模与底层技术栈情况如何？`,
          answer: `${c.userScaleAndTraction} ${c.techStackAnalysis} 单人最小可行版本（MVP）预计周期：${mvpWeeks}。`,
        },
        {
          question: `独立开发者基于「${entityName}」复刻有哪些差异化切口与核心风险？`,
          answer: `建议切口：${c.replicationAngles.slice(0, 2).join("；")}。主要避坑红旗：${c.risksAndRedFlags[0] ?? "需核验真实留存与单一渠道依赖风险。"}`,
        },
      ];
    }
    if (locale === "zh-TW") {
      return [
        {
          question: `「${entityName}」獲利了嗎？真實營收數據與定價結構如何？`,
          answer: `${c.profitabilityVerdict} ${c.revenueAndPricing} ${benchNoteZhTw}`,
        },
        {
          question: `「${entityName}」的用戶規模與底層技術棧情況如何？`,
          answer: `${c.userScaleAndTraction} ${c.techStackAnalysis} 單人最小可行版本（MVP）預計週期：${mvpWeeks}。`,
        },
        {
          question: `獨立開發者基於「${entityName}」復刻有哪些差異化切角與核心風險？`,
          answer: `建議切角：${c.replicationAngles.slice(0, 2).join("；")}。主要避坑提醒：${c.risksAndRedFlags[0] ?? "需核驗真實留存與單一管道依賴風險。"}`,
        },
      ];
    }
    if (locale === "ja") {
      return [
        {
          question: `「${entityName}」は収益化できていますか？売上データと価格設計は？`,
          answer: `${c.profitabilityVerdict} ${c.revenueAndPricing} ${benchNoteJa}`,
        },
        {
          question: `「${entityName}」のユーザー規模と技術スタック構成は？`,
          answer: `${c.userScaleAndTraction} ${c.techStackAnalysis} ソロ開発での最小MVP目安は${mvpWeeks}です。`,
        },
        {
          question: `個人開発者が「${entityName}」を応用する際の差別化ポイントとリスクは？`,
          answer: `差別化の切り口：${c.replicationAngles.slice(0, 2).join("／")}。主な注意点：${c.risksAndRedFlags[0] ?? "特定プラットフォーム依存と継続率の検証が必要です。"}`,
        },
      ];
    }
    return [
      {
        question: `Is ${entityName} profitable, and what are its verified revenue & pricing numbers?`,
        answer: `${c.profitabilityVerdict} ${c.revenueAndPricing} ${benchNoteEn}`,
      },
      {
        question: `How many users does ${entityName} have, and what tech stack powers it?`,
        answer: `${c.userScaleAndTraction} ${c.techStackAnalysis} Estimated solo MVP build window: ${mvpWeeks}.`,
      },
      {
        question: `What are the top differentiation angles and builder risks for replicating ${entityName}?`,
        answer: `Actionable angles: ${c.replicationAngles.slice(0, 2).join(" ")} Key risk to watch: ${c.risksAndRedFlags[0] ?? "Validate retention and channel dependency before overbuilding."}`,
      },
    ];
  }

  if (locale === "zh") {
    const benchNote = benchmark
      ? `在 AI Founder Radar 追踪的「${primaryNiche}」赛道 ${benchmark.peerCount} 个样本中（赛道均分 ${benchmark.peerAvgScore.toFixed(1)}，含 ${benchmark.peerRevenueCount} 例验证营收样本），该信号综合商业评分为 ${scoreStr}/10（位列全库前 ${benchmark.topPercentile}%）。`
      : `该信号来自一手渠道 ${sourceBrand}（${item.dateKey}），综合商业参考价值评分为 ${scoreStr}/10。`;

    const q1 =
      item.category === "pain_point"
        ? `「${entityName}」暴露了海外哪类买家的什么高频刚需痛点？`
        : `「${entityName}」是什么项目，在「${primaryNiche}」赛道处于什么商业水位？`;
    const a1 = `${entityName} 收录自 ${sourceBrand}（${item.dateKey} 归档）：${item.whatItIs} ${benchNote}`;

    const q2 =
      item.category === "pain_point"
        ? `围绕「${entityName}」的客户真实付费意愿与商业化定价空间如何？`
        : `「${entityName}」的商业变现模式（${badge}）与获客结构是什么？`;
    const revGuardNote =
      item.metricType === "revenue"
        ? "该数据属于经平台流水、并购挂牌或畅销榜交叉核验的真实营收信号"
        : item.metricType === "pain"
          ? "该信号代表海外真实甲方的采购预算与现有软件痛点诉求"
          : "该指标反映产品首发期的社区热度与商业化定价模型";
    const a2 = `在商业模式上，${entityName} 采用「${monetizationModel}」（${revGuardNote}）。具体营收与增长表现：${item.businessSignal} 核心流量抓手依托于「${distributionWedge}」。`;

    const q3 = `独立开发者与一人公司如何基于「${entityName}」低成本复刻或切入细分市场？`;
    const a3 = `工程交付层面建议采用「${soloScope}」。可落地的微创新切口：${item.indieTakeaway} 冷启动阶段可优先复用「${distributionWedge}」验证前 50 名种子付费客户。`;

    return [
      { question: q1, answer: a1 },
      { question: q2, answer: a2 },
      { question: q3, answer: a3 },
    ];
  }

  if (locale === "zh-TW") {
    const benchNote = benchmark
      ? `在 AI Founder Radar 追蹤的「${primaryNiche}」賽道 ${benchmark.peerCount} 個樣本中（賽道均分 ${benchmark.peerAvgScore.toFixed(1)}，含 ${benchmark.peerRevenueCount} 例驗證營收樣本），該信號綜合商業評分為 ${scoreStr}/10（位列全庫前 ${benchmark.topPercentile}%）。`
      : `該信號來自一手管道 ${sourceBrand}（${item.dateKey}），綜合商業參考價值評分為 ${scoreStr}/10。`;

    const q1 =
      item.category === "pain_point"
        ? `「${entityName}」暴露了海外哪類買家的什麼高頻剛需痛點？`
        : `「${entityName}」是什麼專案，在「${primaryNiche}」賽道處於什麼商業表現？`;
    const a1 = `${entityName} 收錄自 ${sourceBrand}（${item.dateKey} 歸檔）：${item.whatItIs} ${benchNote}`;

    const q2 =
      item.category === "pain_point"
        ? `圍繞「${entityName}」的客戶真實付費意願與商業化定價空間如何？`
        : `「${entityName}」的商業變現模式（${badge}）與獲客結構是什麼？`;
    const revGuardNote =
      item.metricType === "revenue"
        ? "該數據屬於經平台流水、併購掛牌或暢銷榜核驗的真實營收信號"
        : item.metricType === "pain"
          ? "該信號代表海外真實買家的採購預算與既有軟體痛點訴求"
          : "該指標反映產品首發期的社群熱度與商業化定價模型";
    const a2 = `在商業模式上，${entityName} 採用「${monetizationModel}」（${revGuardNote}）。具體營收與成長表現：${item.businessSignal} 核心流量抓手依託於「${distributionWedge}」。`;

    const q3 = `獨立開發者與一人公司如何基於「${entityName}」低成本複製或切入細分市場？`;
    const a3 = `工程交付層面建議採用「${soloScope}」。可落地的微創新切角：${item.indieTakeaway} 冷啟動階段可優先複用「${distributionWedge}」驗證前 50 名種子付費客戶。`;

    return [
      { question: q1, answer: a1 },
      { question: q2, answer: a2 },
      { question: q3, answer: a3 },
    ];
  }

  if (locale === "ja") {
    const benchNote = benchmark
      ? `AI Founder Radarが追跡する「${primaryNiche}」領域の${benchmark.peerCount}件（平均スコア${benchmark.peerAvgScore.toFixed(1)}、収益検証済み${benchmark.peerRevenueCount}件）の中で、本シグナルは${scoreStr}/10（全体上位${benchmark.topPercentile}%）と評価されています。`
      : `${sourceBrand}（${item.dateKey}）から抽出された一次シグナルで、商用スコアは${scoreStr}/10です。`;

    const q1 =
      item.category === "pain_point"
        ? `「${entityName}」では、どのような顧客層の具体的な業務課題が浮き彫りになっていますか？`
        : `「${entityName}」とはどのようなプロダクトで、「${primaryNiche}」領域での評価水準は？`;
    const a1 = `${entityName}（出典：${sourceBrand}・${item.dateKey}収録）の概要：${item.whatItIs} ${benchNote}`;

    const q2 =
      item.category === "pain_point"
        ? `「${entityName}」に関する顧客の課金意欲と想定される価格モデルは？`
        : `「${entityName}」のマネタイズ構造（${badge}）と主な集客チャネルは？`;
    const revGuardNote =
      item.metricType === "revenue"
        ? "決済データ・売却案件・売上ランキング等で裏付けられた収益指標"
        : item.metricType === "pain"
          ? "実務ユーザーの明確な乗り換え・導入予算ニーズ"
          : "ローンチ初動のトラクションおよび価格設計シグナル";
    const a2 = `収益構造は「${monetizationModel}」（${revGuardNote}）に分類されます。具体的な実績・需要：${item.businessSignal} 主な集客導線は「${distributionWedge}」です。`;

    const q3 = `個人開発者が「${entityName}」のモデルを最小構成（MVP）で再現・応用する戦略は？`;
    const a3 = `実装面では「${soloScope}」のアプローチが有効です。参入の切り口：${item.indieTakeaway} 初期フェーズでは「${distributionWedge}」を軸に最初の有料顧客を獲得する戦略が適しています。`;

    return [
      { question: q1, answer: a1 },
      { question: q2, answer: a2 },
      { question: q3, answer: a3 },
    ];
  }

  // English — strictly ASCII/Latin (zero CJK)
  const safeBadge = CJK_CHAR_RE.test(badge) ? `${scoreStr}/10` : badge;
  const safeWhat = CJK_CHAR_RE.test(item.whatItIs)
    ? "Addresses a focused workflow bottleneck for indie and SMB operators."
    : item.whatItIs;
  const safeBiz = CJK_CHAR_RE.test(item.businessSignal)
    ? `Demonstrates commercial traction (${safeBadge}) with clear monetization mechanics.`
    : item.businessSignal;
  const safePlaybook = CJK_CHAR_RE.test(item.indieTakeaway)
    ? "Ship a narrow single-workflow wedge and validate willingness to pay early."
    : item.indieTakeaway;

  const benchNote = benchmark
    ? `Across ${benchmark.peerCount} tracked signals in ${primaryNiche} (peer average ${benchmark.peerAvgScore.toFixed(1)}/10, including ${benchmark.peerRevenueCount} verified revenue cases), it scores ${scoreStr}/10 — ranking in the top ${benchmark.topPercentile}% of AI Founder Radar's ${benchmark.corpusSize}-signal corpus.`
    : `Surfaced via ${sourceBrand} (${item.dateKey}), it holds an editorial viability score of ${scoreStr}/10.`;

  const q1 =
    item.category === "pain_point"
      ? `What specific buyer pain point and workflow gap is highlighted in "${entityName}"?`
      : `What is ${entityName} and how does it benchmark within ${primaryNiche}?`;
  const a1 = `Tracked from ${sourceBrand} (${item.dateKey}), ${safeWhat} ${benchNote}`;

  const q2 =
    item.category === "pain_point"
      ? `How strong is buyer willingness to pay around "${entityName}" and what pricing fits best?`
      : `How does ${entityName} monetize (${safeBadge}) and acquire customers?`;
  const revGuardNote =
    item.metricType === "revenue"
      ? "backed by verified recurring revenue, marketplace valuation, or grossing chart proof"
      : item.metricType === "pain"
        ? "reflecting active SMB buyer complaints and budget intent"
        : "reflecting commercial launch traction and explicit pricing architecture";
  const a2 = `${entityName} operates on a ${monetizationModel} (${revGuardNote}). Traction & unit economics breakdown: ${safeBiz} Primary customer acquisition relies on ${distributionWedge}.`;

  const q3 =
    item.category === "pain_point"
      ? `How can a solo founder ship a focused MVP wedge for "${entityName}"?`
      : `How can solo founders replicate or adapt ${entityName}'s Micro-SaaS playbook?`;
  const a3 = `From an engineering scope standpoint, ${entityName} maps to a ${soloScope}. Actionable builder wedge: ${safePlaybook} Pair this scope with ${distributionWedge} to validate the first 50 paying users without paid ads.`;

  return [
    { question: q1, answer: a1 },
    { question: q2, answer: a2 },
    { question: q3, answer: a3 },
  ];
}
