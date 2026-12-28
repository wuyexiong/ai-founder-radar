import type { Locale } from "@/i18n/config";
import type { AboutDocCopy } from "./types";

export const ABOUT_DOCS: Record<Locale, AboutDocCopy> = {
  en: {
    seoTitle: "About AI Founder Radar — 13 Primary Signal Platforms & Commercial Scoring Methodology",
    description: "How AI Founder Radar scans 14 global founder & buyer channels across 13 platforms daily at 23:30 US Pacific to distill verified Micro-SaaS MRR, M&A multiples, IAP grossing winners, and replicable solo-founder playbooks.",
    breadcrumbLabel: "About & Methodology",
    eyebrow: "Editorial Methodology & Open Architecture",
    h1: "Signal Over Hype: How AI Founder Radar Curates Profitable Indie Opportunities",
    lead: "Most AI and startup newsletters recycle Big Tech funding press releases and model benchmark charts. AI Founder Radar is built specifically for solo founders, indie hackers, and tiny bootstrapped teams looking for verified revenue models and real buyer pain points.",
    pillarsHeading: "Three Core Editorial Principles",
    pillars: [
      {
        title: "1. Zero Hype, Strictly Commercial Signals",
        body: "Automated collectors exclude Big Tech incumbents, hardware companion apps, and unmonetized toy demos — keeping only solo-replicable Micro-SaaS, high-IAP utility apps, and urgent buyer complaints.",
      },
      {
        title: "2. Fixed 3-Point Commercial Lens",
        body: "Every raw thread or listing is deduplicated and distilled into three scannable dimensions: What It Is (target buyer & workflow), Verified Monetization ($MRR, pricing & acquisition), and Replicable Playbook.",
      },
      {
        title: "3. Native 4-Language Open Intelligence",
        body: "Published symmetrically across English, Simplified Chinese, Traditional Chinese, and Japanese with permanent daily archives, evergreen niche hubs, RSS 2.0 feeds, and llms.txt indexing.",
      },
    ],
    sourcesHeading: "13 Primary Global Signal Platforms (14 Daily Channels)",
    sourcesIntro: "Our scheduled pipeline runs once daily at 23:30 US Pacific (auto-DST: 14:30 PDT / 15:30 PST in UTC+8), right before Product Hunt's 00:01 PT reset, across 13 primary platforms (14 channels) with cross-day URL deduplication:",
    sourcesCols: {
      platform: "Primary Source",
      signalType: "Signal Category",
      focus: "What We Extract for Solo Founders",
    },
    sources: [
      {
        name: "TrustMRR",
        signalType: "Verified Revenue",
        commercialFocus: "Stripe, Polar, and RevenueCat verified $MRR leaderboards, growth rates, and SaaS asking multiples.",
      },
      {
        name: "App Store (US & JP)",
        signalType: "Mobile IAP Winners",
        commercialFocus: "Top-grossing indie risers across Productivity, Utilities, Photo/Video, Health, Education, and Business charts.",
      },
      {
        name: "Product Hunt",
        signalType: "Commercial Launches",
        commercialFocus: "High-signal SaaS launches with concrete pricing tiers, lifetime deals, and clear solo-founder wedges.",
      },
      {
        name: "Hacker News (Show & Ask HN)",
        signalType: "Builder Tools & B2B Pain",
        commercialFocus: "Monetizable Show HN tools alongside high-intent Ask HN threads where buyers complain about overpriced software.",
      },
      {
        name: "GitHub Trending & 7d Breakouts",
        signalType: "Commercial OSS",
        commercialFocus: "Fast-rising MIT/Apache repositories with cloud-hosting, open-core, or vertical workflow wrapper potential.",
      },
      {
        name: "Indie Hackers",
        signalType: "Founder Postmortems",
        commercialFocus: "First-hand acquisition breakdowns, cold-start experiments, and milestones from $0 to $10k+ MRR.",
      },
      {
        name: "Acquire.com",
        signalType: "SaaS Valuations",
        commercialFocus: "Profitable Micro-SaaS listings revealing TTM revenue, net profit margins, low-churn niches, and exit multiples.",
      },
      {
        name: "Empire Flippers",
        signalType: "Audited Net Profit & GA",
        commercialFocus: "Marketplace-audited monthly net profit, valuation multiples, and Google Analytics verified organic & AI search traffic shares.",
      },
      {
        name: "Microns.io",
        signalType: "Micro-SaaS Exits",
        commercialFocus: "Verified sub-$100k Micro-SaaS acquisition listings disclosing ARR, customer counts, and solo-maintainable tech stacks.",
      },
      {
        name: "Skool Paid Communities",
        signalType: "Recurring Memberships",
        commercialFocus: "High-retention niche paid communities with transparent member counts × monthly subscription pricing ($MRR).",
      },
      {
        name: "Shopify App Store",
        signalType: "Merchant B2B Plugins",
        commercialFocus: "Fast-rising indie paid merchant plugins with built-in store search distribution, monthly subscription tiers, and verified ratings.",
      },
      {
        name: "Apify Store",
        signalType: "Paid Scrapers & Agents",
        commercialFocus: "Third-party developers monetizing vertical web scrapers and AI automation actors via monthly rentals and pay-per-event pricing.",
      },
      {
        name: "Reddit (7 Buyer & SaaS Subs)",
        signalType: "Buyer Pain & MRR",
        commercialFocus: "Unfiltered merchant and SMB tool requests across r/shopify, r/smallbusiness, r/Bookkeeping, r/SomebodyMakeThis, r/SaaS, r/microsaas & r/AppBusiness.",
      },
    ],
    scoringHeading: "Commercial Viability Scoring & Badge Guardrails (1.0 – 10.0)",
    scoringIntro: "Every candidate signal is evaluated on monetization proof, solo-founder feasibility, acquisition clarity, and buyer urgency:",
    scoringTiers: [
      {
        range: "8.5 – 10.0",
        label: "Top Pick Benchmark",
        rule: "Verified MRR/ARR/IAP proof, high-urgency SMB buyer budget, or clear zero-ad-spend distribution wedge. Featured on the default Top Picks tab.",
      },
      {
        range: "6.3 – 8.4",
        label: "Curated Archive Signal",
        rule: "Solid product launch, commercial open-source infrastructure, or actionable niche angle worth tracking in All Signals and Topic Hubs.",
      },
      {
        range: "< 6.3",
        label: "Filtered Out Automatically",
        rule: "Generic AI chat wrappers without pricing, vague discussion threads, Big Tech announcements, and unverified hype are discarded before storage.",
      },
      {
        range: "Emerald Badge",
        label: "Strict Revenue Verification",
        rule: "Green revenue badges are strictly reserved for verified recurring revenue, ARR valuations, or grossing chart proof — unit pricing like $9/mo is classified under launch heat.",
      },
    ],
    openSourceHeading: "Open-Source Stack & Community Feedback",
    openSourceBody: "AI Founder Radar is released under the MIT License (Astro 6 Hybrid, Preact Islands, Hono on Cloudflare Workers & Static Assets, Cloudflare D1 SQLite with FTS5, GitHub Actions scheduled publishing, and Resend). Have a high-signal source to suggest or spot an issue? Use the Feedback button in the header or open an issue on GitHub.",
    exploreCta: "← Explore Today's Live Signals",
    privacyCta: "Read Privacy & Data Policy →",
  },
  zh: {
    seoTitle: "关于 AI Founder Radar — 13 大海外一手商业信源与评分筛选标准说明",
    description: "透明披露 AI Founder Radar 如何于每日美西 23:30 PT（北京时间 14:30/15:30）全量扫描 TrustMRR、Empire Flippers、美日 App Store 畅销榜、Product Hunt、Show/Ask HN、Acquire、Shopify、Apify 与 Reddit，提炼真实 MRR 与可复制出海商机。",
    breadcrumbLabel: "关于与算法标准",
    eyebrow: "编辑部方法论与开源架构说明",
    h1: "拒绝大模型参数水文：AI Founder Radar 如何筛选离钱最近的出海商业信号",
    lead: "市面上大多数 AI 日报充斥着大厂融资通稿与跑分榜单，对真正想靠产品变现的独立开发者（Indie Hacker）和一人公司参考价值极低。AI Founder Radar 坚持只追踪经过真金白银验证的海外细分产品与真实甲方痛点。",
    pillarsHeading: "三大核心编辑铁律",
    pillars: [
      {
        title: "1. 只留真实商业信号，自动剔除水贴",
        body: "采集管线内置黑名单与商业价值门禁，自动过滤大厂常青树应用、硬件配套工具及无商业闭环的纯玩具 Demo，聚焦单人可交付的高毛利小切口。",
      },
      {
        title: "2. 固定「商业三要素」3 秒扫读框架",
        body: "每条海外一手动态均经去重清洗，严格提炼为三行高密度情报：📌 是什么（目标人群与痛点）、💵 怎么赚（实名 MRR / 定价 / 获客渠道）、💡 抄作业（微创新与本地化切口）。",
      },
      {
        title: "3. 四语种对称开放索引与永久归档",
        body: "原生支持简中、繁中、英语、日语四语种对称互链，配齐每日静态归档、12 大常青赛道专题库、四语种 RSS 2.0 订阅源与 llms.txt AI 搜索协议。",
      },
    ],
    sourcesHeading: "13 大海外一手商业信源矩阵（14 路采集通道 · 每日美西收官同步）",
    sourcesIntro: "系统于每日美西 23:30 PT（自动适配夏/冬令时，对应北京时间 14:30 / 15:30，Product Hunt 00:01 PT 换榜前 30 分钟）自动运行完整并行采集管线，跨 13 大平台（14 路通道）收录全天海外动态并执行跨日 URL 指纹防重与多语种提炼：",
    sourcesCols: {
      platform: "一手信源平台",
      signalType: "信号类型",
      focus: "核心商业提取看点",
    },
    sources: [
      {
        name: "TrustMRR",
        signalType: "实名验证营收",
        commercialFocus: "提取经 Stripe / Polar / RevenueCat 官方流水验证的真实 $MRR、月增速与在售项目估值倍数。",
      },
      {
        name: "App Store（美区 & 日区）",
        signalType: "移动内购黑马",
        commercialFocus: "扫描美日区效率、工具、摄影录像、健康健美、教育与商务六大畅销榜，挖掘零买量起盘的独立订阅 App。",
      },
      {
        name: "Product Hunt",
        signalType: "每日商业新品",
        commercialFocus: "聚焦当日具备清晰订阅/买断双轨定价、解决具体工作流脏活的 Micro-SaaS 与插件新品。",
      },
      {
        name: "Hacker News (Show & Ask HN)",
        signalType: "极客产品与采购痛点",
        commercialFocus: "双轨抓取经极客检验的 Show HN 原创变现工具，以及 Ask HN 中技术负责人吐槽高价软件求平替的一手需求。",
      },
      {
        name: "GitHub Trending + 7日新锐",
        signalType: "开源商业化切口",
        commercialFocus: "追踪 24 小时涨星最猛及近 7 天新诞生的 MIT/Apache 仓库，拆解云托管与垂直行业封装变现机会。",
      },
      {
        name: "Indie Hackers",
        signalType: "实战变现复盘",
        commercialFocus: "提炼海外独立创始人从 $0 到 $10k+ MRR 的种子用户冷启动路径、SEO 打法与定价实验。",
      },
      {
        name: "Acquire.com",
        signalType: "盈利项目并购估值",
        commercialFocus: "从真实挂牌出售的微型 SaaS 中拆解年化营收（ARR）、高净利率细分赛道与买家认可的收购倍数。",
      },
      {
        name: "Empire Flippers",
        signalType: "审计净利与真实流量",
        commercialFocus: "提取经平台审计银行流水的真实月净利、并购估值倍数，以及 GA 验证的自然搜索与 AI 导流占比。",
      },
      {
        name: "Microns.io",
        signalType: "微型 SaaS 交易标的",
        commercialFocus: "聚焦单人可维护的微并购挂牌项目，拆解真实年营收（ARR）、付费客户数与低流失率细分切口。",
      },
      {
        name: "Skool 付费社群榜",
        signalType: "高粘性订阅社群",
        commercialFocus: "通过公开会员数 × 月费直接核算真实月经常性收入（$MRR），挖掘高复购知识与垂直行业圈层变现模型。",
      },
      {
        name: "Shopify App Store",
        signalType: "商家生态付费插件",
        commercialFocus: "挖掘自带绑卡电商卖家搜索流量的独立付费插件，提取月费订阅档位、上架月龄与商家真实口碑。",
      },
      {
        name: "Apify Store",
        signalType: "按量/月租爬虫与 Agent",
        commercialFocus: "追踪第三方开发者按月租或按结果事件计费的高活跃数据采集与自动化 Actor，定位高频 API 买家刚需。",
      },
      {
        name: "Reddit（7 大甲方与创业版块）",
        signalType: "真甲方痛点许愿池",
        commercialFocus: "深入 r/shopify、r/smallbusiness、r/Bookkeeping、r/SomebodyMakeThis、r/SaaS、r/microsaas 与 r/AppBusiness 捕捉商家求购吐槽与营收复盘。",
      },
    ],
    scoringHeading: "商业参考价值评分体系与绿色营收徽章门禁（1.0 – 10.0）",
    scoringIntro: "AI 商业透镜从营收证据强度、单人复刻可行性、自然获客清晰度与痛点付费紧迫度四个维度综合打分：",
    scoringTiers: [
      {
        range: "8.5 – 10.0",
        label: "今日必读精选（Top Pick）",
        rule: "具备实名验证 MRR/ARR/畅销榜流水、明确的海外中小企业付费预算或可复制的零广告获客模型，默认展示于首页精选频道。",
      },
      {
        range: "6.3 – 8.4",
        label: "高价值入库归档信号",
        rule: "产品切口清晰、具备商业化潜力的开源基础设施或细分场景新品，完整收录于「全部信号」与对应赛道专题页。",
      },
      {
        range: "< 6.3",
        label: "自动淘汰过滤",
        rule: "无定价闭环的套壳聊天玩具、泛泛而谈的行业水贴与大厂公关新闻，在入库前直接丢弃。",
      },
      {
        range: "翡翠绿角标",
        label: "严格真实营收核验",
        rule: "绿色胶囊仅授予实名验证 MRR、ARR 挂牌流水或畅销榜内购证明；单纯标价（如 $9/mo）或点赞热度一律归入橙色热度角标，绝不混淆视听。",
      },
    ],
    openSourceHeading: "MIT 开源架构与社区共建",
    openSourceBody: "本项目基于 MIT 协议完整开源（Astro 6 Hybrid + Preact 轻量孤岛 + Hono 边缘网关 + Cloudflare Workers 静态托管 + Cloudflare D1 SQLite/FTS5 + GitHub Actions 原子发刊 + Resend 日报）。如果你有值得追踪的海外信源建议或发现任何问题，欢迎点击右上角「反馈」或前往 GitHub 提交 Issue。",
    exploreCta: "← 返回查看今日最新商业信号",
    privacyCta: "阅读隐私与数据透明政策 →",
  },
  "zh-TW": {
    seoTitle: "關於 AI Founder Radar — 13 大海外一手商業來源與評分篩選標準說明",
    description: "透明公開 AI Founder Radar 如何於每日美西 23:30 PT（台北時間 14:30/15:30）全量掃描 TrustMRR、Empire Flippers、美日 App Store 暢銷榜、Product Hunt、Show/Ask HN、Acquire、Shopify、Apify 與 Reddit，提煉真實 MRR 與獨立開發商機。",
    breadcrumbLabel: "關於與演算法標準",
    eyebrow: "編輯部方法論與開源架構說明",
    h1: "拒絕模型跑分水文：AI Founder Radar 如何篩選離錢最近的出海商業信號",
    lead: "市面上多數 AI 電子報充斥科技巨頭融資新聞與模型參數比較，對真正想靠產品變現的獨立開發者（Indie Hacker）與一人公司幫助有限。AI Founder Radar 專注追蹤經過真實市場付費驗證的海外細分產品與買家痛點。",
    pillarsHeading: "三大核心編輯原則",
    pillars: [
      {
        title: "1. 只留真實商業信號，自動剔除雜訊",
        body: "採集管線內建黑名單與商業評分門檻，自動過濾大廠常青應用、硬體週邊與無變現閉環的純玩具 Demo，聚焦單人可交付的高毛利切角。",
      },
      {
        title: "2. 固定「商業三要素」3 秒掃讀結構",
        body: "每則海外一手動態皆經去重提煉為三行高密度情報：📌 是什麼（目標客群與痛點）、💵 怎麼賺（實名 MRR / 定價 / 獲客管道）、💡 抄作業（微創新與在地化切角）。",
      },
      {
        title: "3. 四語系對稱開放索引與永久歸檔",
        body: "原生支援繁中、簡中、英語、日語四語系對稱互連，內建每日靜態歸檔、12 大常青賽道專題庫、四語系 RSS 2.0 訂閱源與 llms.txt AI 搜尋標準。",
      },
    ],
    sourcesHeading: "13 大海外一手商業來源矩陣（14 路採集通道 · 每日美西收官同步）",
    sourcesIntro: "系統於每日美西 23:30 PT（自動適配夏/冬令時，對應台北時間 14:30 / 15:30，Product Hunt 00:01 PT 換榜前 30 分鐘）執行完整平行採集管線，跨 13 大平台（14 路通道）收錄全天海外動態並完成跨日 URL 防重與多語系商業提煉：",
    sourcesCols: {
      platform: "一手來源平台",
      signalType: "信號類型",
      focus: "核心商業提煉重點",
    },
    sources: [
      {
        name: "TrustMRR",
        signalType: "實名驗證營收",
        commercialFocus: "擷取經 Stripe / Polar / RevenueCat 官方金流驗證的真實 $MRR、成長率與在售專案估值倍數。",
      },
      {
        name: "App Store（美區 & 日區）",
        signalType: "行動內購黑馬",
        commercialFocus: "掃描美日區生產力、工具、攝影與錄影、健康與健身、教育及商務六大暢銷榜，挖掘自然流量起盤的獨立訂閱 App。",
      },
      {
        name: "Product Hunt",
        signalType: "每日商業新品",
        commercialFocus: "鎖定當日具備清晰訂閱或買斷定價、解決具體工作流程痛點的 Micro-SaaS 與外掛新品。",
      },
      {
        name: "Hacker News (Show & Ask HN)",
        signalType: "極客產品與採購痛點",
        commercialFocus: "雙軌收錄 Show HN 原創變現工具，以及 Ask HN 技術決策者抱怨昂貴 SaaS 尋求輕量替代方案的一手討論。",
      },
      {
        name: "GitHub Trending + 7日新銳",
        signalType: "開源商業化切角",
        commercialFocus: "追蹤單日飆升與近 7 天誕生的 MIT/Apache 開源專案，拆解雲端託管與垂直產業封裝商機。",
      },
      {
        name: "Indie Hackers",
        signalType: "實戰變現復盤",
        commercialFocus: "提煉海外獨立創辦人從 $0 到 $10k+ MRR 的種子客戶開發、SEO 集客與定價實驗。",
      },
      {
        name: "Acquire.com",
        signalType: "獲利專案併購估值",
        commercialFocus: "從公開掛牌出售的獲利 Micro-SaaS 中剖析年化營收（ARR）、淨利率與真實買家收購倍數。",
      },
      {
        name: "Empire Flippers",
        signalType: "審計淨利與真實流量",
        commercialFocus: "擷取經平台審計銀行金流的真實月淨利、併購估值倍數，以及 GA 驗證的自然搜尋與 AI 導流佔比。",
      },
      {
        name: "Microns.io",
        signalType: "微型 SaaS 併購標的",
        commercialFocus: "聚焦一人可維護的微併購掛牌專案，拆解真實年化營收（ARR）、付費客戶規模與低流失率利基市場。",
      },
      {
        name: "Skool 付費社群榜",
        signalType: "高留存訂閱社群",
        commercialFocus: "透過公開會員數 × 月費直接核算真實月經常性收入（$MRR），挖掘高留存垂直領域訂閱變現模式。",
      },
      {
        name: "Shopify App Store",
        signalType: "商家生態付費外掛",
        commercialFocus: "挖掘自帶綁卡電商賣家搜尋流量的獨立付費外掛，擷取月費訂閱級距、上架月齡與真實商家評價。",
      },
      {
        name: "Apify Store",
        signalType: "按量/月租爬蟲與 Agent",
        commercialFocus: "追蹤第三方開發者按月租或按事件計費的高活躍資料擷取與自動化 Actor，鎖定高頻 API 買家剛需。",
      },
      {
        name: "Reddit（7 大買家與創業版塊）",
        signalType: "真買家痛點許願池",
        commercialFocus: "深入 r/shopify、r/smallbusiness、r/Bookkeeping、r/SomebodyMakeThis、r/SaaS、r/microsaas 與 r/AppBusiness 捕捉真實商家求購需求。",
      },
    ],
    scoringHeading: "商業參考價值評分體系與綠色營收徽章門檻（1.0 – 10.0）",
    scoringIntro: "AI 商業透鏡依營收驗證強度、單人複製可行性、自然獲客清晰度與買家付費急迫性綜合評分：",
    scoringTiers: [
      {
        range: "8.5 – 10.0",
        label: "今日必讀精選（Top Pick）",
        rule: "具備實名驗證 MRR/ARR/暢銷榜金流、明確的中小企業採購預算或零廣告自然獲客閉環，預設顯示於首頁精選頻道。",
      },
      {
        range: "6.3 – 8.4",
        label: "高價值歸檔信號",
        rule: "定位明確的細分新品、具備商業化潛力的開源元件或值得追蹤的變現切角，完整收錄於「全部信號」與賽道專題頁。",
      },
      {
        range: "< 6.3",
        label: "自動淘汰過濾",
        rule: "缺乏商業閉環的套殼玩具、空泛討論貼文與大廠公關新聞，於入庫前直接剔除。",
      },
      {
        range: "翡翠綠膠囊",
        label: "嚴格真實營收核驗",
        rule: "綠色營收膠囊僅授予實名驗證 MRR、ARR 流水或暢銷榜內購實績；單純標價（如 $9/mo）一律歸類為熱度指標。",
      },
    ],
    openSourceHeading: "MIT 開源架構與社群回饋",
    openSourceBody: "本專案基於 MIT 授權條款完整開源（Astro 6 Hybrid + Preact 輕量孤島 + Hono 邊緣閘道 + Cloudflare Workers 靜態託管 + Cloudflare D1 SQLite/FTS5 + GitHub Actions 自動排程發刊 + Resend 電子報）。若有任何建議或推薦來源，歡迎點擊頂欄「回饋」或前往 GitHub 提交 Issue。",
    exploreCta: "← 返回檢視今日最新商業信號",
    privacyCta: "閱讀隱私權與資料透明政策 →",
  },
  ja: {
    seoTitle: "AI Founder Radar について — 13の海外一次情報プラットフォームと商業スコア採点基準",
    description: "TrustMRR、Empire Flippers、日米App Store売上ランキング、Product Hunt、Hacker News、Acquire.com、Shopify、Apify、Redditから毎日米国太平洋時間23:30 PTにリアルなMRR収益事例と顧客課題を厳選する仕組みを公開。",
    breadcrumbLabel: "運営・採点基準",
    eyebrow: "編集メソドロジー＆オープンソース設計",
    h1: "ノイズを排し、個人開発で再現可能な「リアルな収益シグナル」だけを構造化",
    lead: "多くのAIニュースレターは大手企業の資金調達やLLMのベンチマーク比較ばかりを扱っています。AI Founder Radarは、個人開発者（Indie Hacker）や少人数チームが実際に収益化できるMicro-SaaS、サブスクアプリ、強い課金ニーズを持つ顧客課題に特化したインテリジェンス基盤です。",
    pillarsHeading: "3つのコア編集原則",
    pillars: [
      {
        title: "1. 宣伝ノイズの排除と商業シグナル特化",
        body: "大手テック企業の定番アプリや課金導線のないトイデモを自動除外し、個人でも構築・維持できる高粗利なニッチプロダクトと切実な業務課題のみを抽出します。",
      },
      {
        title: "2. 3秒で把握できる「ビジネス3要素」要約",
        body: "すべての一次情報を重複排除のうえ、📌 概要（誰のどんな課題か）・💵 収益モデル（認証MRR・価格設計・集客導線）・💡 再現戦略（個人開発の参入切り口）の3行に凝縮します。",
      },
      {
        title: "3. 日・英・中（簡/繁）4言語対称アーカイブ",
        body: "日本語・英語・中国語（簡体/繁体）の4言語で完全対称のパーマリンク、テーマ別特集ハブ、RSS 2.0フィード、AI検索向け llms.txt を提供しています。",
      },
    ],
    sourcesHeading: "13大グローバル一次情報プラットフォーム（14チャネル・毎日23:30 PT 自動スキャン）",
    sourcesIntro: "毎日米国太平洋時間 23:30 PT（夏時間・冬時間自動対応／日本時間 15:30・16:30、Product Hunt 日次更新の30分前）に13プラットフォーム・14チャネルの並列収集パイプラインを実行し、丸1日分の海外動向をURL重複排除のうえ商業スコアリングします：",
    sourcesCols: {
      platform: "一次情報ソース",
      signalType: "シグナル種別",
      focus: "個人開発者向けの抽出ポイント",
    },
    sources: [
      {
        name: "TrustMRR",
        signalType: "決済認証済みMRR",
        commercialFocus: "Stripe / Polar / RevenueCat 連携で検証された実売上（$MRR）、成長率、売却希望倍率。",
      },
      {
        name: "App Store（米国・日本）",
        signalType: "モバイルIAP急上昇",
        commercialFocus: "日米の仕事効率化・ツール・写真/ビデオ・ヘルスケア・教育・ビジネス6部門の売上上位から個人開発アプリを発掘。",
      },
      {
        name: "Product Hunt",
        signalType: "注目ローンチ",
        commercialFocus: "明確な月額・買い切り価格設計とニッチな業務自動化に絞った実用Micro-SaaSローンチ。",
      },
      {
        name: "Hacker News (Show & Ask HN)",
        signalType: "開発者ツール＆B2B課題",
        commercialFocus: "Show HNの収益化プロダクトと、Ask HNで語られる「既存SaaSが高すぎる・代替が欲しい」という実務者の声。",
      },
      {
        name: "GitHub Trending + 7日急上昇",
        signalType: "商用OSS・基盤技術",
        commercialFocus: "急成長中のMIT/Apache系OSSから、マネージド課金や業界特化ラッパーへの転用機会を分析。",
      },
      {
        name: "Indie Hackers",
        signalType: "収益達成レポート",
        commercialFocus: "初期ユーザーの獲得実験、プログラマティックSEO、$0から$10k+ MRRまでのリアルな実践録。",
      },
      {
        name: "Acquire.com",
        signalType: "黒字SaaS売却査定",
        commercialFocus: "M&A市場に公開される黒字Micro-SaaSの年間収益（ARR）、利益率、低解約率ニッチと評価倍率。",
      },
      {
        name: "Empire Flippers",
        signalType: "監査済純利益＆GA流入",
        commercialFocus: "監査済みの月間純利益、M&A評価倍率、Google Analytics検証済みの自然検索・AI検索流入比率を抽出。",
      },
      {
        name: "Microns.io",
        signalType: "小規模SaaS M&A",
        commercialFocus: "個人運営可能なMicro-SaaS売却案件から、実ARR・有料顧客数・低チャーン領域の評価倍率を抽出。",
      },
      {
        name: "Skool 有料コミュニティ",
        signalType: "月額課金コミュニティ",
        commercialFocus: "公開メンバー数×月額料金から検証可能な実MRRを算出し、高継続率の専門コミュニティモデルを分析。",
      },
      {
        name: "Shopify App Store",
        signalType: "EC事業者向け有料アプリ",
        commercialFocus: "決済登録済みEC店舗の検索流入を持つ個人開発有料アプリの月額プラン、公開月数、店舗レビューを分析。",
      },
      {
        name: "Apify Store",
        signalType: "従量・月額スクレイパー＆Agent",
        commercialFocus: "月額レンタルやイベント従量課金で収益化されているサードパーティ製データ収集・自動化Actorの需要を追跡。",
      },
      {
        name: "Reddit（7つの実務・SaaS板）",
        signalType: "顧客の不満＆収益報告",
        commercialFocus: "r/shopify、r/smallbusiness、r/Bookkeeping、r/SomebodyMakeThis、r/SaaS、r/microsaas、r/AppBusiness の切実な要望を収集。",
      },
    ],
    scoringHeading: "商業リファレンス採点基準（1.0〜10.0）と収益バッジ規約",
    scoringIntro: "収益証明の信頼性、個人開発での実現性、集客チャネルの明確さ、顧客の支払い緊急度の4軸で自動採点します：",
    scoringTiers: [
      {
        range: "8.5 – 10.0",
        label: "本日の必読厳選（Top Pick）",
        rule: "認証済みMRR/ARR/IAP実績、明確なB2B予算ニーズ、または広告費ゼロの集客モデルを持つ最上位事例。",
      },
      {
        range: "6.3 – 8.4",
        label: "厳選アーカイブ収録",
        rule: "実用的な新着ローンチや商用ポテンシャルの高いOSSシグナル。「すべて」タブおよびテーマ別特集に収録。",
      },
      {
        range: "< 6.3",
        label: "自動除外（ノイズ判定）",
        rule: "課金設計のない単なるAIラッパー、抽象的な雑談、大企業のプレスリリースはDB保存前に破棄。",
      },
      {
        range: "エメラルドバッジ",
        label: "厳格な実収益証明のみ",
        rule: "緑色の収益バッジは検証済みMRR・ARR・売上ランキング実績のみに付与し、単なる月額料金（$9/mo等）はヒート指標へ分類します。",
      },
    ],
    openSourceHeading: "MITオープンソース設計とフィードバック",
    openSourceBody: "AI Founder RadarはMITライセンスのもとオープンソースで公開されています（Astro 6 Hybrid、Preact Islands、Cloudflare Workers & Static Assets上のHono、Cloudflare D1 SQLite/FTS5、GitHub Actions、Resend）。情報ソースの推薦や改善提案はヘッダーの「ご意見」ボタンまたはGitHub Issueよりお寄せください。",
    exploreCta: "← 本日の最新シグナルを見る",
    privacyCta: "プライバシーポリシーを読む →",
  },
};

export function getAboutDocCopy(locale: Locale): AboutDocCopy {
  return ABOUT_DOCS[locale] ?? ABOUT_DOCS.en;
}
