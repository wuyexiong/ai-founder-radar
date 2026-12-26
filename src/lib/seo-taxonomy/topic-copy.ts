import type { Locale } from "@/i18n/config";
import type { LocalizedHubCopy, TopicSlug } from "./types";

export const TOPIC_COPY: Record<TopicSlug, Record<Locale, LocalizedHubCopy>> = {
  "chrome-extension": {
    en: {
      label: "Chrome Extensions",
      shortLabel: "Chrome Ext",
      seoTitle:
        "Profitable Chrome Extension Ideas, MRR & Launch Case Studies | AI Founder Radar",
      h1: "Chrome Extension Ideas & Verified MRR Case Studies",
      description:
        "Curated browser extension launches, Chrome Web Store organic acquisition playbooks, and verified solo-founder MRR breakdowns.",
    },
    zh: {
      label: "Chrome 浏览器插件",
      shortLabel: "浏览器插件",
      seoTitle:
        "独立开发 Chrome 浏览器插件变现案例、痛点与灵感合集 | AI Founder Radar",
      h1: "Chrome 浏览器插件变现案例与出海灵感库",
      description:
        "聚合海外独立开发者验证过的 Chrome 插件真实 MRR 营收拆解、应用商店自然流获客打法与高赞用户痛点。",
    },
    "zh-TW": {
      label: "Chrome 瀏覽器外掛",
      shortLabel: "瀏覽器外掛",
      seoTitle:
        "獨立開發 Chrome 瀏覽器外掛變現案例、痛點與靈感合集 | AI Founder Radar",
      h1: "Chrome 瀏覽器外掛變現案例與出海靈感庫",
      description:
        "聚合海外獨立開發者驗證過的 Chrome 外掛真實 MRR 營收拆解、線上應用程式商店自然流量獲客打法與高讚使用者痛點。",
    },
    ja: {
      label: "Chrome拡張機能",
      shortLabel: "Chrome拡張",
      seoTitle:
        "個人開発のChrome拡張機能アイデア・MRR収益事例まとめ | AI Founder Radar",
      h1: "Chrome拡張機能の収益化事例＆個人開発アイデア集",
      description:
        "Chromeウェブストアの自然検索流入で収益化する海外個人開発の拡張機能ローンチ事例、価格設計、リアルなMRRデータを厳選。",
    },
  },
  shopify: {
    en: {
      label: "Shopify & E-Commerce",
      shortLabel: "Shopify",
      seoTitle:
        "Shopify App Ideas, Seller Pain Points & E-Commerce Micro-SaaS MRR | AI Founder Radar",
      h1: "Shopify Apps & E-Commerce Micro-SaaS Signals",
      description:
        "High-intent merchant pain points, lightweight Shopify store add-ons, and profitable e-commerce utility case studies.",
    },
    zh: {
      label: "Shopify 与跨境电商",
      shortLabel: "Shopify 生态",
      seoTitle:
        "Shopify 插件开发灵感、跨境电商卖家痛点与 SaaS 变现案例 | AI Founder Radar",
      h1: "Shopify 生态插件与跨境电商工具商业信号",
      description:
        "追踪海外独立站卖家真实求购痛点、轻量 Shopify 监控与营销插件，以及离钱最近的电商周边 Micro-SaaS 营收案例。",
    },
    "zh-TW": {
      label: "Shopify 與跨境電商",
      shortLabel: "Shopify 生態",
      seoTitle:
        "Shopify 外掛開發靈感、跨境電商賣家痛點與 SaaS 變現案例 | AI Founder Radar",
      h1: "Shopify 生態外掛與跨境電商工具商業信號",
      description:
        "追蹤海外獨立站賣家真實求購痛點、輕量 Shopify 監控與行銷外掛，以及離錢最近的電商周邊 Micro-SaaS 營收案例。",
    },
    ja: {
      label: "Shopify・ECツール",
      shortLabel: "Shopify",
      seoTitle:
        "Shopifyアプリ開発アイデア・EC事業者ニーズ＆収益事例 | AI Founder Radar",
      h1: "Shopify周辺ツール＆EC向けMicro-SaaS収益シグナル",
      description:
        "課金意欲の高いECセラーのリアルな不満・要望から、少人数で運営できるShopifyプラグインのMRR達成事例まで網羅。",
    },
  },
  stripe: {
    en: {
      label: "Stripe & Billing Tools",
      shortLabel: "Stripe",
      seoTitle:
        "Stripe Ecosystem Micro-SaaS, Churn Recovery & Billing Tool Ideas | AI Founder Radar",
      h1: "Stripe Ecosystem & Revenue Recovery Micro-SaaS",
      description:
        "Verified B2B plugins built around Stripe webhooks, failed-payment dunning, anti-no-show deposits, and high-ROI billing workflows.",
    },
    zh: {
      label: "Stripe 支付与防流失",
      shortLabel: "Stripe 生态",
      seoTitle:
        "Stripe 生态插件、订阅防流失与支付周边 Micro-SaaS 变现案例 | AI Founder Radar",
      h1: "Stripe 支付生态与订阅挽回工具商业信号",
      description:
        "聚焦直接帮老板多赚钱或挽回坏账的 Stripe Webhook 周边工具、失败扣款催付、防爽约押金与高留存 B2B 小插件。",
    },
    "zh-TW": {
      label: "Stripe 支付與防流失",
      shortLabel: "Stripe 生態",
      seoTitle:
        "Stripe 生態外掛、訂閱防流失與支付周邊 Micro-SaaS 變現案例 | AI Founder Radar",
      h1: "Stripe 支付生態與訂閱挽回工具商業信號",
      description:
        "聚焦直接幫老闆多賺錢或挽回壞帳的 Stripe Webhook 周邊工具、失敗扣款催付、防爽約訂金與高留存 B2B 小外掛。",
    },
    ja: {
      label: "Stripe連携・決済SaaS",
      shortLabel: "Stripe",
      seoTitle:
        "Stripeエコシステム・決済リカバリー系Micro-SaaS収益事例 | AI Founder Radar",
      h1: "Stripe連携ツール＆チャーン防止SaaSビジネスシグナル",
      description:
        "決済失敗の自動回収（ダニング）やドタキャン防止決済など、ROIが明確で解約率の低いStripe周辺B2B事例を集約。",
    },
  },
  "micro-saas": {
    en: {
      label: "Micro-SaaS & Solo Founders",
      shortLabel: "Micro-SaaS",
      seoTitle:
        "Profitable Micro-SaaS Ideas & Bootstrapped Solo Founder MRR Cases | AI Founder Radar",
      h1: "Micro-SaaS Ideas & Verified Bootstrapped MRR",
      description:
        "Real-world Micro-SaaS products built by solo founders and tiny teams — complete with pricing tiers, acquisition channels, and net margins.",
    },
    zh: {
      label: "Micro-SaaS 与一人公司",
      shortLabel: "Micro-SaaS",
      seoTitle:
        "Micro-SaaS 独立开发赚钱案例、一人公司高毛利产品灵感库 | AI Founder Radar",
      h1: "Micro-SaaS 与一人公司真实 MRR 变现案例",
      description:
        "精选全球单人开发者与极小团队跑通的 Micro-SaaS 商业样本，拆解细分切口、定价策略、净利润率与可复制抄作业路径。",
    },
    "zh-TW": {
      label: "Micro-SaaS 與一人公司",
      shortLabel: "Micro-SaaS",
      seoTitle:
        "Micro-SaaS 獨立開發賺錢案例、一人公司高毛利產品靈感庫 | AI Founder Radar",
      h1: "Micro-SaaS 與一人公司真實 MRR 變現案例",
      description:
        "精選全球單人開發者與極小團隊跑通的 Micro-SaaS 商業樣本，拆解細分切角、定價策略、淨利率與可複製實戰路徑。",
    },
    ja: {
      label: "マイクロSaaS・個人開発",
      shortLabel: "マイクロSaaS",
      seoTitle:
        "個人開発マイクロSaaSの収益事例・MRR達成プロダクト集 | AI Founder Radar",
      h1: "マイクロSaaS＆ソロ開発者のリアルMRR収益事例",
      description:
        "個人開発者や少人数チームが運営する高利益率なMicro-SaaSの価格モデル、集客導線、ニッチ戦略を体系的に収録。",
    },
  },
  "ai-agents": {
    en: {
      label: "AI Agents & Workflows",
      shortLabel: "AI Agents",
      seoTitle:
        "Vertical AI Agent Ideas, LLM Workflows & Monetizable AI Apps | AI Founder Radar",
      h1: "Vertical AI Agents & Profitable LLM Workflow Signals",
      description:
        "Beyond thin wrappers: vertical AI agents, MCP infrastructure, multimodal document tools, and monetizable automation workflows.",
    },
    zh: {
      label: "AI Agent 与垂直应用",
      shortLabel: "AI Agent",
      seoTitle:
        "AI Agent 商业化案例、垂直行业 AI 工具与独立开发变现方向 | AI Founder Radar",
      h1: "AI Agent 与垂直行业 AI 应用变现信号",
      description:
        "拒绝套壳玩具，聚焦真正跑通商业闭环的垂直行业 AI 工具、Agent 基础设施（MCP / 数据清洗）与高付费意愿自动化工作流。",
    },
    "zh-TW": {
      label: "AI Agent 與垂直應用",
      shortLabel: "AI Agent",
      seoTitle:
        "AI Agent 商業化案例、垂直產業 AI 工具與獨立開發變現方向 | AI Founder Radar",
      h1: "AI Agent 與垂直產業 AI 應用變現信號",
      description:
        "拒絕套殼玩具，聚焦真正跑通商業閉環的垂直產業 AI 工具、Agent 基礎設施（MCP / 資料清洗）與高付費意願自動化工作流。",
    },
    ja: {
      label: "AIエージェント・垂直AI",
      shortLabel: "AIエージェント",
      seoTitle:
        "AIエージェント開発アイデア・業界特化型AIツールの収益化事例 | AI Founder Radar",
      h1: "AIエージェント＆業界特化型AIプロダクト収益シグナル",
      description:
        "単なるラッパーを超え、実務ワークフローやMCP基盤で実際に課金されているAIエージェント・垂直AIアプリの最新事例。",
    },
  },
  "open-source": {
    en: {
      label: "Open Source & OSS",
      shortLabel: "Open Source",
      seoTitle:
        "Breakout Open-Source Projects, Commercial OSS & GitHub Trending Signals | AI Founder Radar",
      h1: "Commercial Open-Source & GitHub Breakout Signals",
      description:
        "Fast-rising MIT/Apache repositories, developer tools, and open-core infrastructure that indie founders can self-host or commercialize.",
    },
    zh: {
      label: "开源商业化与 GitHub 新锐",
      shortLabel: "开源商业化",
      seoTitle:
        "GitHub 飙升开源项目商业化拆解、Open-Core 变现与底层基建灵感 | AI Founder Radar",
      h1: "开源商业化（Commercial OSS）与 GitHub 飙升信号",
      description:
        "追踪 24 小时涨星最猛的 MIT 开源组件与开发者工具，拆解云托管变现模式及独立开发者二次封装商机。",
    },
    "zh-TW": {
      label: "開源商業化與 GitHub 新銳",
      shortLabel: "開源商業化",
      seoTitle:
        "GitHub 飆升開源專案商業化拆解、Open-Core 變現與底層基建靈感 | AI Founder Radar",
      h1: "開源商業化（Commercial OSS）與 GitHub 飆升信號",
      description:
        "追蹤 24 小時漲星最猛的 MIT 開源元件與開發者工具，拆解雲端託管變現模式及獨立開發者二次封裝商機。",
    },
    ja: {
      label: "OSS収益化・GitHub急上昇",
      shortLabel: "オープンソース",
      seoTitle:
        "GitHub急上昇OSSのマネタイズ事例・オープンソース活用アイデア | AI Founder Radar",
      h1: "商用OSS（Open-Core）＆GitHub急上昇リポジトリ分析",
      description:
        "急成長中のMIT/Apache系OSSプロジェクトから、クラウドホスティング課金や垂直SaaSへの転用アイデアを発掘。",
    },
  },
  "ios-apps": {
    en: {
      label: "iOS Apps & TikTok Growth",
      shortLabel: "iOS & Mobile",
      seoTitle:
        "Profitable iOS App Ideas, IAP Subscriptions & Organic TikTok Growth | AI Founder Radar",
      h1: "iOS Utility Apps & Organic Mobile Subscription Signals",
      description:
        "Indie mobile apps climbing US & JP App Store grossing charts via organic TikTok/Reels content, minimalist UX, and annual IAP subscriptions.",
    },
    zh: {
      label: "iOS 出海与移动端变现",
      shortLabel: "iOS 出海",
      seoTitle:
        "iOS 独立开发 App 出海变现案例、美日畅销榜黑马与 TikTok 自然流打法 | AI Founder Radar",
      h1: "iOS 工具 App 出海与移动端内购（IAP）变现信号",
      description:
        "追踪美区与日区 App Store 效率/工具畅销榜独立开发黑马，拆解极简交互设计、年度订阅定价与 TikTok 短视频零买量冷启动。",
    },
    "zh-TW": {
      label: "iOS 出海與行動端變現",
      shortLabel: "iOS 出海",
      seoTitle:
        "iOS 獨立開發 App 出海變現案例、美日暢銷榜黑馬與 TikTok 自然流打法 | AI Founder Radar",
      h1: "iOS 工具 App 出海與行動端內購（IAP）變現信號",
      description:
        "追蹤美區與日區 App Store 效率/工具暢銷榜獨立開發黑馬，拆解極簡介面設計、年度訂閱定價與 TikTok 短影片零買量冷啟動。",
    },
    ja: {
      label: "iOSアプリ・TikTok集客",
      shortLabel: "iOSアプリ",
      seoTitle:
        "個人開発iOSアプリの収益化事例・App Store急上昇＆TikTok自然流入 | AI Founder Radar",
      h1: "iOSアプリ課金（IAP）＆オーガニック集客シグナル",
      description:
        "日米App Storeの売上ランキングで急浮上する個人開発アプリや、TikTok/Reelsの自然流入で伸びるサブスク事例を分析。",
    },
  },
  "saas-alternatives": {
    en: {
      label: "SaaS Alternatives & LTD",
      shortLabel: "SaaS Alternatives",
      seoTitle:
        "Profitable SaaS Alternatives, Anti-Subscription & One-Off Pricing Ideas | AI Founder Radar",
      h1: "Unbundled SaaS Alternatives & Anti-Subscription Wedges",
      description:
        "Capitalize on SaaS pricing backlash and subscription fatigue: lightweight flat-rate alternatives, one-off passes, and lifetime deal winners.",
    },
    zh: {
      label: "大厂平替与买断制机会",
      shortLabel: "平替与买断",
      seoTitle:
        "海外昂贵 SaaS 平替机会、反订阅疲劳与一次性买断（LTD）变现案例 | AI Founder Radar",
      h1: "高价 SaaS 轻量平替与买断制/按次付费商机",
      description:
        "捕捉海外小商家对大厂按人头涨价的强烈不满，拆解『砍掉 80% 臃肿功能 + 一次性买断或低价单次通行证』的高转化抄作业切口。",
    },
    "zh-TW": {
      label: "大廠平替與買斷制機會",
      shortLabel: "平替與買斷",
      seoTitle:
        "海外昂貴 SaaS 平替機會、反訂閱疲勞與一次性買斷（LTD）變現案例 | AI Founder Radar",
      h1: "高價 SaaS 輕量平替與買斷制/按次付費商機",
      description:
        "捕捉海外小商家對大廠按席位漲價的強烈不滿，拆解『砍掉 80% 臃腫功能 + 一次性買斷或低價單次通行證』的高轉化切角。",
    },
    ja: {
      label: "SaaS代替・買い切りモデル",
      shortLabel: "代替・買い切り",
      seoTitle:
        "高額SaaSの軽量代替ツール・買い切り（LTD）・都度課金アイデア集 | AI Founder Radar",
      h1: "「脱サブスク疲れ」を狙うSaaS代替＆買い切り収益シグナル",
      description:
        "大手SaaSの値上げや席数課金への不満を突く、機能を絞った買い切り型・都度払い型の高コンバージョン事例を厳選。",
    },
  },
  "seo-growth": {
    en: {
      label: "SEO & Founder Growth",
      shortLabel: "SEO & Growth",
      seoTitle:
        "Programmatic SEO Case Studies, Lead Gen Tools & Indie Growth Playbooks | AI Founder Radar",
      h1: "Programmatic SEO, Lead Alerts & Organic Growth Signals",
      description:
        "Zero-ad-spend acquisition playbooks and 'sell shovels' marketing tools: programmatic SEO funnels, social lead monitors, and Build in Public automation.",
    },
    zh: {
      label: "SEO 增长与零成本获客",
      shortLabel: "SEO 与获客",
      seoTitle:
        "独立开发程序化 SEO 获客案例、社媒截流工具与零广告冷启动打法 | AI Founder Radar",
      h1: "程序化 SEO 获客案例与增长『卖铲子』工具库",
      description:
        "汇编零广告费跑通自然流量的实战复盘（免费工具矩阵引流、Reddit/X 实时潜客监控、冷邮件外呼与 Build in Public 传播工具）。",
    },
    "zh-TW": {
      label: "SEO 成長與零成本獲客",
      shortLabel: "SEO 與獲客",
      seoTitle:
        "獨立開發程式化 SEO 獲客案例、社群截流工具與零廣告冷啟動打法 | AI Founder Radar",
      h1: "程式化 SEO 獲客案例與成長『賣鏟子』工具庫",
      description:
        "彙編零廣告費跑通自然流量的實戰復盤（免費工具矩陣引流、Reddit/X 即時潛客監控、冷郵件開發與 Build in Public 傳播工具）。",
    },
    ja: {
      label: "SEO集客・グロース支援",
      shortLabel: "SEO・集客",
      seoTitle:
        "プログラマティックSEO成功事例＆個人開発のゼロ広告集客ツール | AI Founder Radar",
      h1: "SEO自然流入プレイブック＆顧客獲得「ツルハシ」SaaS",
      description:
        "広告費ゼロで顧客を獲得するプログラマティックSEO事例や、SNS上の見込み客を自動検知する開発者向けマーケティングツール集。",
    },
  },
  "creator-tools": {
    en: {
      label: "Creator & Affiliate Tools",
      shortLabel: "Creator Tools",
      seoTitle:
        "Creator Economy Micro-SaaS: YouTube, Podcast & Affiliate Tool Ideas | AI Founder Radar",
      h1: "Creator Economy, Podcast & Affiliate Micro-SaaS Signals",
      description:
        "High-retention utilities for YouTubers, podcasters, and affiliate marketers that save weekly editing hours or recover lost commissions.",
    },
    zh: {
      label: "创作者与联盟营销工具",
      shortLabel: "创作者工具",
      seoTitle:
        "YouTube 博主、播客与海外联盟营销（Affiliate）周边工具变现案例 | AI Founder Radar",
      h1: "创作者经济与 Affiliate 联盟营销小工具信号",
      description:
        "围绕 YouTuber、独立播客主与带货博主的刚需痛点（死链巡检挽回返佣、音频转图文、短视频自动生成），挖掘高留存变现切口。",
    },
    "zh-TW": {
      label: "創作者與聯盟行銷工具",
      shortLabel: "創作者工具",
      seoTitle:
        "YouTube 創作者、Podcast 與海外聯盟行銷（Affiliate）周邊工具變現案例 | AI Founder Radar",
      h1: "創作者經濟與 Affiliate 聯盟行銷小工具信號",
      description:
        "圍繞 YouTuber、獨立播客主與帶貨創作者的剛需痛點（失效連結巡檢挽回返佣、音訊轉圖文、短影片自動生成），挖掘高留存變現切角。",
    },
    ja: {
      label: "クリエイター・アフィリエイト",
      shortLabel: "クリエイター",
      seoTitle:
        "YouTube・ポッドキャスト・アフィリエイト向けMicro-SaaS事例集 | AI Founder Radar",
      h1: "クリエイター支援＆アフィリエイト収益改善ツール事例",
      description:
        "YouTuberのリンク切れ収益ロス防止やポッドキャスト要約自動化など、クリエイターの週次業務を効率化するSaaSシグナル。",
    },
  },
  "b2b-automation": {
    en: {
      label: "B2B, Tax & Legal Automation",
      shortLabel: "B2B & Ops",
      seoTitle:
        "B2B Workflow, Freelance Tax, Invoice & Compliance Micro-SaaS Ideas | AI Founder Radar",
      h1: "B2B Back-Office, Tax & Contract Automation Signals",
      description:
        "Boring but lucrative back-office niches: accounting bridges, receipt-to-CSV extractors, contract red-flag scanners, and vertical compliance SaaS.",
    },
    zh: {
      label: "B2B 财税合规与办公自动化",
      shortLabel: "B2B 自动化",
      seoTitle:
        "海外 B2B 财税报销、合同审查与垂直合规小工具高毛利变现案例 | AI Founder Radar",
      h1: "『枯燥但暴利』的 B2B 财税、合同与合规自动化信号",
      description:
        "深挖自由职业者与海外中小企业最愿意掏钱的后台脏活：QuickBooks 票据桥接、英文合同排雷、垂直行业合规巡检等高客单价案例。",
    },
    "zh-TW": {
      label: "B2B 財稅合規與辦公自動化",
      shortLabel: "B2B 自動化",
      seoTitle:
        "海外 B2B 財稅報銷、合約審查與垂直合規小工具高毛利變現案例 | AI Founder Radar",
      h1: "『枯燥但暴利』的 B2B 財稅、合約與合規自動化信號",
      description:
        "深挖自由工作者與海外中小企業最願意付費的後台繁瑣工作：QuickBooks 單據橋接、英文合約排雷、垂直產業合規巡檢等高客單價案例。",
    },
    ja: {
      label: "B2B業務・税務・法務自動化",
      shortLabel: "B2B自動化",
      seoTitle:
        "B2Bバックオフィス・確定申告・契約チェック系Micro-SaaS収益事例 | AI Founder Radar",
      h1: "実務直結のB2Bバックオフィス・税務・契約自動化シグナル",
      description:
        "会計ソフト連携や英文契約書リスク診断、コンプライアンス対応など、地味ながら圧倒的に課金されやすいB2Bニッチ事例。",
    },
  },
  "local-ai": {
    en: {
      label: "WebGPU & Zero-Server Tools",
      shortLabel: "Local-First AI",
      seoTitle:
        "Zero-Server WebGPU & Local-First Browser Utility Ideas (100% Margin) | AI Founder Radar",
      h1: "WebGPU, Local-First & Zero-Server Utility Signals",
      description:
        "High-margin media and AI utilities running inference 100% in the user's browser via WebGPU/Wasm — eliminating cloud GPU bills.",
    },
    zh: {
      label: "WebGPU 与零算力成本工具",
      shortLabel: "零算力工具",
      seoTitle:
        "纯浏览器 WebGPU 端侧 AI 工具站案例：零服务器成本跑通近 100% 毛利 | AI Founder Radar",
      h1: "WebGPU 端侧推理与零服务器成本工具站信号",
      description:
        "解决独立开发者最怕的云端 GPU 账单难题：汇总利用 WebGPU / WebAssembly 在用户本地浏览器完成批量图片、音视频处理的近 100% 毛利工具案例。",
    },
    "zh-TW": {
      label: "WebGPU 與零算力成本工具",
      shortLabel: "零算力工具",
      seoTitle:
        "純瀏覽器 WebGPU 端側 AI 工具站案例：零伺服器成本跑通近 100% 毛利 | AI Founder Radar",
      h1: "WebGPU 端側推論與零伺服器成本工具站信號",
      description:
        "解決獨立開發者最怕的雲端 GPU 帳單難題：彙整利用 WebGPU / WebAssembly 在使用者本機瀏覽器完成批次圖片、音訊影片處理的高毛利工具案例。",
    },
    ja: {
      label: "WebGPU・サーバー代ゼロ開発",
      shortLabel: "WebGPU・ローカルAI",
      seoTitle:
        "WebGPU・ブラウザ完結型AIツール事例（サーバーコストゼロ・粗利100%） | AI Founder Radar",
      h1: "WebGPU＆ローカルファースト（サーバー代ゼロ）ツール事例",
      description:
        "推論処理をユーザー側のブラウザ（WebGPU/Wasm）で完結させ、高額なGPUクラウド破産を防ぎつつ高粗利を実現する個人開発モデル。",
    },
  },
};
