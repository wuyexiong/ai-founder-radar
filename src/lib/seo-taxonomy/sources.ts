import type { SourcePlatform } from "@/types/signal";
import { MARKETPLACE_SOURCE_DEFINITIONS } from "./sources-marketplace";
import type { SourceDefinition } from "./types";

export const SOURCE_DEFINITIONS: Record<SourcePlatform, SourceDefinition> = {
  ...MARKETPLACE_SOURCE_DEFINITIONS,
  producthunt: {
    platform: "producthunt",
    brandName: "Product Hunt",
    copy: {
      en: {
        label: "Product Hunt Launches",
        shortLabel: "Product Hunt",
        seoTitle:
          "Product Hunt Top Micro-SaaS Launches, Pricing Models & Maker Takeaways | AI Founder Radar",
        h1: "Product Hunt Commercial Launches & Pricing Signals",
        description:
          "High-signal Product Hunt launches filtered for solo-founder viability, concrete pricing models, and replicable niche positioning.",
      },
      zh: {
        label: "Product Hunt 新品精选",
        shortLabel: "Product Hunt",
        seoTitle:
          "Product Hunt 每日高价值新品拆解：AI 工具、定价策略与抄作业灵感 | AI Founder Radar",
        h1: "Product Hunt 商业化新品与定价模式拆解",
        description:
          "剔除纯概念玩具，精选 Product Hunt 榜单上真正具备清晰付费闭环、买断/订阅双轨定价与一人公司可复制切口的新品信号。",
      },
      "zh-TW": {
        label: "Product Hunt 新品精選",
        shortLabel: "Product Hunt",
        seoTitle:
          "Product Hunt 每日高價值新品拆解：AI 工具、定價策略與實戰靈感 | AI Founder Radar",
        h1: "Product Hunt 商業化新品與定價模式拆解",
        description:
          "剔除純概念玩具，精選 Product Hunt 榜單上真正具備清晰付費閉環、買斷/訂閱雙軌定價與一人公司可複製切角的新品信號。",
      },
      ja: {
        label: "Product Hunt 注目ローンチ",
        shortLabel: "Product Hunt",
        seoTitle:
          "Product Hunt注目ローンチ分析：海外AI・SaaSの価格設計とヒット要因 | AI Founder Radar",
        h1: "Product Hunt 商業化ローンチ＆価格モデル分析",
        description:
          "Product Huntの上位プロダクトから、明確な課金導線や個人開発でも再現可能なニッチ切り口を持つ事例だけを厳選。",
      },
    },
  },
  hackernews: {
    platform: "hackernews",
    brandName: "Hacker News",
    copy: {
      en: {
        label: "Show HN & Ask HN Signals",
        shortLabel: "Hacker News",
        seoTitle:
          "Show HN Launches, Ask HN SaaS Pain Points & Monetizable Builder Tools | AI Founder Radar",
        h1: "Hacker News (Show HN & Ask HN) Commercial Builder Signals",
        description:
          "Curated Show HN launches and high-intent Ask HN B2B software pain-point threads — highlighting technical moats, overpriced SaaS alternatives, and monetization.",
      },
      zh: {
        label: "Hacker News (Show/Ask HN)",
        shortLabel: "Hacker News",
        seoTitle:
          "Hacker News (Show HN & Ask HN) 硬核独立开发作品与 B2B 软件痛点精选 | AI Founder Radar",
        h1: "Hacker News 硬核新品（Show HN）与技术采购痛点（Ask HN）",
        description:
          "双轨精选经受极客社区检验的 Show HN 商业化作品，以及 Ask HN 高赞『愿意掏钱买什么 / 想换掉哪家高价 SaaS』的一手痛点讨论。",
      },
      "zh-TW": {
        label: "Hacker News (Show/Ask HN)",
        shortLabel: "Hacker News",
        seoTitle:
          "Hacker News (Show HN & Ask HN) 硬核獨立開發作品與 B2B 軟體痛點精選 | AI Founder Radar",
        h1: "Hacker News 硬核新品（Show HN）與技術採購痛點（Ask HN）",
        description:
          "雙軌精選經受極客社群檢驗的 Show HN 商業化作品，以及 Ask HN 高讚『願意付費買什麼 / 想換掉哪家昂貴 SaaS』的一手痛點討論。",
      },
      ja: {
        label: "Hacker News (Show/Ask HN)",
        shortLabel: "Hacker News",
        seoTitle:
          "Hacker News (Show HN / Ask HN) 注目プロダクト＆B2B課題ニーズ厳選 | AI Founder Radar",
        h1: "Hacker News 技術系プロダクト（Show HN）＆B2B課題（Ask HN）",
        description:
          "Show HNの実用プロダクトに加え、Ask HNで議論される『高額SaaSの代替ニーズ・業務ツールの不満』を構造化して解説。",
      },
    },
  },
  indiehackers: {
    platform: "indiehackers",
    brandName: "Indie Hackers",
    copy: {
      en: {
        label: "Indie Hackers Stories",
        shortLabel: "Indie Hackers",
        seoTitle:
          "Indie Hackers Revenue Milestones, Bootstrapped Playbooks & Growth Stories | AI Founder Radar",
        h1: "Indie Hackers Bootstrapped MRR & Growth Playbooks",
        description:
          "First-hand founder postmortems, cold-start acquisition experiments, and verified revenue milestones from the Indie Hackers community.",
      },
      zh: {
        label: "Indie Hackers 实战复盘",
        shortLabel: "Indie Hackers",
        seoTitle:
          "Indie Hackers 独立开发者实战复盘：冷启动获客与真实 MRR 增长故事 | AI Founder Radar",
        h1: "Indie Hackers 独立开发变现里程碑与获客复盘",
        description:
          "提炼海外 Indie Hackers 社区创始人的第一手复盘帖：第一批种子客户怎么来、如何定价以及从 $0 到 $10k+ MRR 的踩坑经验。",
      },
      "zh-TW": {
        label: "Indie Hackers 實戰復盤",
        shortLabel: "Indie Hackers",
        seoTitle:
          "Indie Hackers 獨立開發者實戰復盤：冷啟動獲客與真實 MRR 成長故事 | AI Founder Radar",
        h1: "Indie Hackers 獨立開發變現里程碑與獲客復盤",
        description:
          "提煉海外 Indie Hackers 社群創辦人的第一手復盤帖：第一批種子客戶怎麼來、如何定價以及從 $0 到 $10k+ MRR 的實戰經驗。",
      },
      ja: {
        label: "Indie Hackers 実践録",
        shortLabel: "Indie Hackers",
        seoTitle:
          "Indie Hackers個人開発プレイブック：初期集客とMRR成長のリアル実録 | AI Founder Radar",
        h1: "Indie Hackers 収益マイルストーン＆初期集客レポート",
        description:
          "海外Indie Hackersコミュニティの一次情報から、最初の有料顧客獲得からMRR拡大までの具体的な戦略を要約。",
      },
    },
  },
  acquire: {
    platform: "acquire",
    brandName: "Acquire.com",
    copy: {
      en: {
        label: "Acquire.com Listings",
        shortLabel: "Acquire.com",
        seoTitle:
          "Acquire.com Profitable Micro-SaaS Listings, ARR Multiples & Exit Signals | AI Founder Radar",
        h1: "Acquire.com For-Sale SaaS Valuations & ARR Breakdowns",
        description:
          "Reverse-engineer profitable Micro-SaaS businesses listed for acquisition: TTM revenue, net profit margins, churn, and valuation multiples.",
      },
      zh: {
        label: "Acquire.com 待售 SaaS",
        shortLabel: "Acquire.com",
        seoTitle:
          "Acquire.com 待售盈利 SaaS 拆解：真实 ARR 流水、净利与估值倍数分析 | AI Founder Radar",
        h1: "Acquire.com 待售盈利 Micro-SaaS 估值与赛道拆解",
        description:
          "直接从海外 SaaS 并购交易挂牌数据中挖金矿：看清哪些细分软件拥有高净利率、高留存，以及真实买家愿意出多少倍 ARR 收购。",
      },
      "zh-TW": {
        label: "Acquire.com 待售 SaaS",
        shortLabel: "Acquire.com",
        seoTitle:
          "Acquire.com 待售獲利 SaaS 拆解：真實 ARR 流水、淨利與估值倍數分析 | AI Founder Radar",
        h1: "Acquire.com 待售獲利 Micro-SaaS 估值與賽道拆解",
        description:
          "直接從海外 SaaS 併購交易掛牌資料中挖金礦：看清哪些細分軟體擁有高淨利率、高留存，以及真實買家願意出多少倍 ARR 收購。",
      },
      ja: {
        label: "Acquire.com 売却案件分析",
        shortLabel: "Acquire.com",
        seoTitle:
          "Acquire.com売却案件に学ぶ高収益Micro-SaaSのARR・利益率・評価倍率 | AI Founder Radar",
        h1: "Acquire.com 売却公開SaaSのARR・利益率・バリュエーション分析",
        description:
          "M&Aマーケットプレイスの公開データから、実際に高倍率で取引されるニッチSaaSの年間収益（ARR）と高収益構造を解剖。",
      },
    },
  },
  reddit: {
    platform: "reddit",
    brandName: "Reddit",
    copy: {
      en: {
        label: "Reddit Buyer Pain & MRR",
        shortLabel: "Reddit",
        seoTitle:
          "Reddit Buyer Pain Points (r/shopify, r/smallbusiness, r/Bookkeeping) & Indie MRR | AI Founder Radar",
        h1: "Reddit Real-Buyer Pain Points & Micro-SaaS Case Studies",
        description:
          "Unfiltered SMB & merchant complaints, 'shut up and take my money' tool requests, and IAP/MRR breakdowns across r/shopify, r/smallbusiness, r/Bookkeeping, r/SomebodyMakeThis, r/SaaS & r/AppBusiness.",
      },
      zh: {
        label: "Reddit 甲方痛点与实战",
        shortLabel: "Reddit",
        seoTitle:
          "Reddit 真甲方痛点池与变现复盘：r/shopify、r/smallbusiness、r/Bookkeeping 高赞商机 | AI Founder Radar",
        h1: "Reddit 海外真甲方痛点许愿池与 MRR 变现复盘",
        description:
          "覆盖 r/shopify、r/smallbusiness、r/Bookkeeping 与 r/SomebodyMakeThis 的真实商家求购痛点、竞品涨价吐槽，以及 r/SaaS、r/AppBusiness 的真实营收复盘。",
      },
      "zh-TW": {
        label: "Reddit 甲方痛點與實戰",
        shortLabel: "Reddit",
        seoTitle:
          "Reddit 真甲方痛點池與變現復盤：r/shopify、r/smallbusiness、r/Bookkeeping 高讚商機 | AI Founder Radar",
        h1: "Reddit 海外真甲方痛點許願池與 MRR 變現復盤",
        description:
          "涵蓋 r/shopify、r/smallbusiness、r/Bookkeeping 與 r/SomebodyMakeThis 的真實商家求購痛點、競品漲價吐槽，以及 r/SaaS、r/AppBusiness 的真實營收復盤。",
      },
      ja: {
        label: "Reddit 顧客課題＆収益事例",
        shortLabel: "Reddit",
        seoTitle:
          "Reddit海外ユーザー課題発掘＆収益レポート（r/shopify・r/smallbusiness・r/SaaS厳選） | AI Founder Radar",
        h1: "Reddit 実務ユーザーの強い不満・課題ニーズ＆MRR達成レポート",
        description:
          "r/shopify、r/smallbusiness、r/Bookkeeping、r/SomebodyMakeThisに投稿される実務者の切実なツール要望と、個人開発者のリアルな収益報告を集約。",
      },
    },
  },
  github: {
    platform: "github",
    brandName: "GitHub",
    copy: {
      en: {
        label: "GitHub Trending & OSS",
        shortLabel: "GitHub",
        seoTitle:
          "GitHub Trending Commercial OSS, AI Infrastructure & 7-Day Breakout Repos | AI Founder Radar",
        h1: "GitHub Trending & 7-Day Breakout Open-Source Signals",
        description:
          "Daily multi-language GitHub Trending leaders and 7-day breakout repositories with verified star velocity and SaaS wrapper opportunities.",
      },
      zh: {
        label: "GitHub 飙升与开源新锐",
        shortLabel: "GitHub",
        seoTitle:
          "GitHub Trending 每日飙升与 7 日新锐开源项目：AI 基建与商业化机会 | AI Founder Radar",
        h1: "GitHub 每日飙升榜与 7 日新锐开源商业信号",
        description:
          "监控 TypeScript / Python / Rust / Go 多语言日榜与近 7 天新锐暴涨仓库，附带真实总星与单日涨星双指标及垂直 SaaS 封装建议。",
      },
      "zh-TW": {
        label: "GitHub 飆升與開源新銳",
        shortLabel: "GitHub",
        seoTitle:
          "GitHub Trending 每日飆升與 7 日新銳開源專案：AI 基建與商業化機會 | AI Founder Radar",
        h1: "GitHub 每日飆升榜與 7 日新銳開源商業信號",
        description:
          "監控 TypeScript / Python / Rust / Go 多語言日榜與近 7 天新銳暴漲儲存庫，附帶真實總星與單日漲星雙指標及垂直 SaaS 封裝建議。",
      },
      ja: {
        label: "GitHub 急上昇＆新鋭OSS",
        shortLabel: "GitHub",
        seoTitle:
          "GitHub Trending急上昇＆7日間ブレイクアウトOSS：AI基盤と商用化分析 | AI Founder Radar",
        h1: "GitHub Trending＆7日間急成長OSSビジネスシグナル",
        description:
          "主要言語別のGitHub日次トレンドと直近7日間の急成長リポジトリを監視し、スター増加数とSaaS化への応用アイデアを提示。",
      },
    },
  },
  trustmrr: {
    platform: "trustmrr",
    brandName: "TrustMRR",
    copy: {
      en: {
        label: "TrustMRR Verified Leaderboard",
        shortLabel: "TrustMRR",
        seoTitle:
          "TrustMRR Verified Startups, Stripe Revenue Breakdowns & Indie Niches | AI Founder Radar",
        h1: "TrustMRR Stripe-Verified Startup Revenue Signals",
        description:
          "Zero fake screenshots: indie products with cryptographic Stripe/payment verification on TrustMRR, analyzed for pricing and retention mechanics.",
      },
      zh: {
        label: "TrustMRR 实名营收榜",
        shortLabel: "TrustMRR",
        seoTitle:
          "TrustMRR 实名营收榜精选：真实 Stripe 验证 MRR 独立开发案例拆解 | AI Founder Radar",
        h1: "TrustMRR 官方验证真实流水（Verified MRR）项目拆解",
        description:
          "拒绝晒假图割韭菜！精选接入 Stripe 实名流水验证的 TrustMRR 飙升项目，拆解真金白银跑通的订阅单价、环比增速与高留存切口。",
      },
      "zh-TW": {
        label: "TrustMRR 實名營收榜",
        shortLabel: "TrustMRR",
        seoTitle:
          "TrustMRR 實名營收榜精選：真實 Stripe 驗證 MRR 獨立開發案例拆解 | AI Founder Radar",
        h1: "TrustMRR 官方驗證真實流水（Verified MRR）專案拆解",
        description:
          "拒絕假圖誇大！精選串接 Stripe 實名流水驗證的 TrustMRR 飆升專案，拆解真金白銀跑通的訂閱單價、月增率與高留存切角。",
      },
      ja: {
        label: "TrustMRR 認証済み収益榜",
        shortLabel: "TrustMRR",
        seoTitle:
          "TrustMRR認証スタートアップ分析：Stripe検証済みリアルMRR収益事例 | AI Founder Radar",
        h1: "TrustMRR Stripe決済認証済みスタートアップ収益分析",
        description:
          "自己申告ではなくStripe連携で実売上が証明されたTrustMRR掲載プロダクトから、手堅く稼ぐニッチSaaSの収益構造を解明。",
      },
    },
  },
  appstore: {
    platform: "appstore",
    brandName: "App Store",
    copy: {
      en: {
        label: "App Store Indie Movers",
        shortLabel: "App Store",
        seoTitle:
          "App Store Indie IAP Winners: US & Japan Top-Grossing App Breakdowns | AI Founder Radar",
        h1: "App Store (US & JP) Indie Top-Grossing Subscription Signals",
        description:
          "Filtered out Big Tech giants to spotlight indie apps climbing US & Japan Top Grossing charts across Productivity, Utilities, Photo & Video, Health, Education, and Business.",
      },
      zh: {
        label: "App Store 畅销黑马榜",
        shortLabel: "App Store",
        seoTitle:
          "App Store 美区/日区六大畅销榜独立开发黑马拆解：订阅内购（IAP）实战 | AI Founder Radar",
        h1: "App Store 美区与日区六大类目独立开发畅销黑马信号",
        description:
          "自动剔除大厂巨无霸与硬件配套应用，横扫美日效率、工具、摄影录像、健康健美、教育与商务六大畅销榜里闷声发财的独立订阅制 App。",
      },
      "zh-TW": {
        label: "App Store 暢銷黑馬榜",
        shortLabel: "App Store",
        seoTitle:
          "App Store 美區/日區六大暢銷榜獨立開發黑馬拆解：訂閱內購（IAP）實戰 | AI Founder Radar",
        h1: "App Store 美區與日區六大類目獨立開發暢銷黑馬信號",
        description:
          "自動剔除大廠巨頭與硬體配套應用，橫掃美日效率、工具、攝影錄影、健康健美、教育與商務六大暢銷榜裡低調獲利的獨立訂閱制 App。",
      },
      ja: {
        label: "App Store 売上急上昇アプリ",
        shortLabel: "App Store",
        seoTitle:
          "App Store（米国・日本）6大カテゴリ売上上位の個人開発アプリ＆サブスク分析 | AI Founder Radar",
        h1: "App Store（日米）個人開発・少人数チームの売上上位アプリ分析",
        description:
          "大手企業やハードウェア連動アプリを除外し、日米の仕事効率化・ユーティリティ・写真／動画・ヘルスケア・教育・ビジネス売上上位のインディーアプリを追跡。",
      },
    },
  },
  microns: {
    platform: "microns",
    brandName: "Microns.io",
    copy: {
      en: {
        label: "Microns.io Micro-SaaS M&A",
        shortLabel: "Microns.io",
        seoTitle:
          "Microns.io Micro-SaaS For-Sale Listings, Verified ARR & Solo Acquisition Multiples | AI Founder Radar",
        h1: "Microns.io Micro-SaaS & Indie App Acquisition Signals",
        description:
          "Curated $1K-$100K ARR Micro-SaaS, Shopify apps, and mobile tools listed on Microns.io with verified annual revenue, customer counts, and asking multiples.",
      },
      zh: {
        label: "Microns 微型 SaaS 并购",
        shortLabel: "Microns.io",
        seoTitle:
          "Microns.io 微型 SaaS 并购挂牌精选：$1k-$100k ARR 一人公司真实流水与估值拆解 | AI Founder Radar",
        h1: "Microns.io 微型 SaaS 与独立应用并购挂牌信号",
        description:
          "专挖适合一人公司体量（$1k-$100k ARR）的 Micro-SaaS、Shopify 插件与移动端工具在售及成交标的，拆解真实付费客户数、ARR 与收购倍数。",
      },
      "zh-TW": {
        label: "Microns 微型 SaaS 併購",
        shortLabel: "Microns.io",
        seoTitle:
          "Microns.io 微型 SaaS 併購掛牌精選：$1k-$100k ARR 一人公司真實流水與估值拆解 | AI Founder Radar",
        h1: "Microns.io 微型 SaaS 與獨立應用併購掛牌信號",
        description:
          "專挖適合一人公司體量（$1k-$100k ARR）的 Micro-SaaS、Shopify 外掛與行動端工具在售及成交標的，拆解真實付費客戶數、ARR 與收購倍數。",
      },
      ja: {
        label: "Microns.io マイクロSaaS売却案件",
        shortLabel: "Microns.io",
        seoTitle:
          "Microns.io マイクロSaaS M&A売却案件：ARR $1K〜$100K 個人開発プロダクトの収益＆評価倍率 | AI Founder Radar",
        h1: "Microns.io マイクロSaaS・個人開発アプリM&Aシグナル",
        description:
          "個人開発者が再現・買収しやすいARR $1K〜$100K規模のMicro-SaaS、Shopifyアプリ、モバイルツールの実績売上・顧客数・売却希望倍率を分析。",
      },
    },
  },
  skool: {
    platform: "skool",
    brandName: "Skool",
    copy: {
      en: {
        label: "Skool Paid Subscriptions",
        shortLabel: "Skool",
        seoTitle:
          "Skool Paid AI & SaaS Subscriptions: Public Member Count x Monthly Price MRR Breakdowns | AI Founder Radar",
        h1: "Skool Paid AI Workflow & Builder Subscription MRR Signals",
        description:
          "Transparent recurring revenue signals from Skool paid subscription products and AI workflow memberships, calculated directly from active paid members times monthly price.",
      },
      zh: {
        label: "Skool 付费订阅榜",
        shortLabel: "Skool",
        seoTitle:
          "Skool 付费订阅榜：按「真实付费会员数 × 月费」实算 MRR 的海外 AI 工作流与垂直工具商业拆解 | AI Founder Radar",
        h1: "Skool 海外付费订阅（人数 × 月费实算 MRR）高变现案例",
        description:
          "追踪海外创作者与开发者在 Skool 上跑通高客单价月付订阅的 AI 自动化工作流、SaaS 增长系统与垂直行业工具会员，直接通过公开付费人数 × 月费还原真实 MRR。",
      },
      "zh-TW": {
        label: "Skool 付費訂閱榜",
        shortLabel: "Skool",
        seoTitle:
          "Skool 付費訂閱榜：按「真實付費會員數 × 月費」實算 MRR 的海外 AI 工作流與垂直工具商業拆解 | AI Founder Radar",
        h1: "Skool 海外付費訂閱（人數 × 月費實算 MRR）高變現案例",
        description:
          "追蹤海外創作者與開發者在 Skool 上跑通高客單價月付訂閱的 AI 自動化工作流、SaaS 成長系統與垂直產業工具會員，直接透過公開付費人數 × 月費還原真實 MRR。",
      },
      ja: {
        label: "Skool 有料サブスク収益ランキング",
        shortLabel: "Skool",
        seoTitle:
          "Skool 有料サブスク分析：公開会員数×月額料金で算出するAI自動化・SaaSモデルのリアルMRR | AI Founder Radar",
        h1: "Skool 有料AIワークフロー＆サブスクモデルMRRシグナル",
        description:
          "公開されている有料会員数×月額単価からリアルなMRRを直接算出。AIエージェント自動化、SaaSグロース、バーティカル業務支援の高収益サブスク事例を厳選。",
      },
    },
  },
};
