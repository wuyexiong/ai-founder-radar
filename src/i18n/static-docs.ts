import type { Locale } from "@/i18n/config";

export interface AboutSourceRow {
  name: string;
  signalType: string;
  commercialFocus: string;
}

export interface AboutTierRow {
  range: string;
  label: string;
  rule: string;
}

export interface AboutDocCopy {
  seoTitle: string;
  description: string;
  breadcrumbLabel: string;
  eyebrow: string;
  h1: string;
  lead: string;
  pillarsHeading: string;
  pillars: Array<{ title: string; body: string }>;
  sourcesHeading: string;
  sourcesIntro: string;
  sourcesCols: {
    platform: string;
    signalType: string;
    focus: string;
  };
  sources: AboutSourceRow[];
  scoringHeading: string;
  scoringIntro: string;
  scoringTiers: AboutTierRow[];
  openSourceHeading: string;
  openSourceBody: string;
  exploreCta: string;
  privacyCta: string;
}

export interface PrivacySectionItem {
  title: string;
  paragraphs: string[];
  bullets?: string[];
}

export interface PrivacyDocCopy {
  seoTitle: string;
  description: string;
  breadcrumbLabel: string;
  eyebrow: string;
  h1: string;
  lastUpdatedLabel: string;
  lead: string;
  sections: PrivacySectionItem[];
  aboutCta: string;
  exploreCta: string;
}

export interface SubmitFormCopy {
  cardBadge: string;
  cardTitle: string;
  cardDesc: string;
  productNameLabel: string;
  productNamePlaceholder: string;
  productUrlLabel: string;
  productUrlPlaceholder: string;
  taglineLabel: string;
  taglinePlaceholder: string;
  metricsProofLabel: string;
  metricsProofPlaceholder: string;
  contactEmailLabel: string;
  contactEmailPlaceholder: string;
  badgeBoxBadge: string;
  badgeBoxTitle: string;
  badgeBoxDesc: string;
  badgeThemeDark: string;
  badgeThemeLight: string;
  badgeTabHtml: string;
  badgeTabMarkdown: string;
  badgeCopyBtn: string;
  badgeCopiedBtn: string;
  badgeUrlLabel: string;
  badgeUrlPlaceholder: string;
  badgeUrlHint: string;
  submitBtn: string;
  submittingBtn: string;
  privacyNote: string;
  successTitle: string;
  successDesc: string;
  successFastTrackTag: string;
  successBadgePrompt: string;
  successShareXCta: string;
  submitAnotherBtn: string;
  errName: string;
  errUrl: string;
  errTagline: string;
  errEmail: string;
  errBadgeUrl: string;
  errRateLimited: string;
  errTurnstile: string;
  errLocalDemo: string;
  errGeneric: string;
}

export interface SubmitFeaturedCopy {
  cardBadge: string;
  cardTitle: string;
  cardSubtitle: string;
  priceTag: string;
  perks: string[];
  checkoutCta: string;
  checkoutNote: string;
  fallbackCta: string;
  fallbackNote: string;
  disclosureLabel: string;
}

export interface SubmitDocCopy {
  seoTitle: string;
  description: string;
  breadcrumbLabel: string;
  eyebrow: string;
  h1: string;
  lead: string;
  form: SubmitFormCopy;
  featured: SubmitFeaturedCopy;
  guidelinesHeading: string;
  guidelines: string[];
  communityHeading: string;
  communitySubnote: string;
  communityFeaturedTag: string;
  communityVerifiedBadgeTag: string;
  communityVisitCta: string;
  aboutCta: string;
  exploreCta: string;
}

const EN_ABOUT: AboutDocCopy = {
  seoTitle:
    "About AI Founder Radar — 10 Primary Signal Sources & Commercial Scoring Methodology",
  description:
    "How AI Founder Radar scans 10 global founder & buyer communities daily at 23:30 US Pacific to distill verified Micro-SaaS MRR, IAP grossing winners, and replicable solo-founder playbooks.",
  breadcrumbLabel: "About & Methodology",
  eyebrow: "Editorial Methodology & Open Architecture",
  h1: "Signal Over Hype: How AI Founder Radar Curates Profitable Indie Opportunities",
  lead:
    "Most AI and startup newsletters recycle Big Tech funding press releases and model benchmark charts. AI Founder Radar is built specifically for solo founders, indie hackers, and tiny bootstrapped teams looking for verified revenue models and real buyer pain points.",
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
  sourcesHeading: "10 Primary Global Signal Sources (Daily Pre-Reset Sync)",
  sourcesIntro:
    "Our scheduled pipeline runs once daily at 23:30 US Pacific (auto-DST: 14:30 PDT / 15:30 PST in UTC+8), right before Product Hunt's 00:01 PT reset, across ten primary channels with cross-day URL deduplication:",
  sourcesCols: {
    platform: "Primary Source",
    signalType: "Signal Category",
    focus: "What We Extract for Solo Founders",
  },
  sources: [
    {
      name: "TrustMRR",
      signalType: "Verified Revenue",
      commercialFocus:
        "Stripe, Polar, and RevenueCat verified $MRR leaderboards, growth rates, and SaaS asking multiples.",
    },
    {
      name: "App Store (US & JP)",
      signalType: "Mobile IAP Winners",
      commercialFocus:
        "Top-grossing indie risers across Productivity, Utilities, Photo/Video, Health, Education, and Business charts.",
    },
    {
      name: "Product Hunt",
      signalType: "Commercial Launches",
      commercialFocus:
        "High-signal SaaS launches with concrete pricing tiers, lifetime deals, and clear solo-founder wedges.",
    },
    {
      name: "Hacker News (Show & Ask HN)",
      signalType: "Builder Tools & B2B Pain",
      commercialFocus:
        "Monetizable Show HN tools alongside high-intent Ask HN threads where buyers complain about overpriced software.",
    },
    {
      name: "GitHub Trending & 7d Breakouts",
      signalType: "Commercial OSS",
      commercialFocus:
        "Fast-rising MIT/Apache repositories with cloud-hosting, open-core, or vertical workflow wrapper potential.",
    },
    {
      name: "Indie Hackers",
      signalType: "Founder Postmortems",
      commercialFocus:
        "First-hand acquisition breakdowns, cold-start experiments, and milestones from $0 to $10k+ MRR.",
    },
    {
      name: "Acquire.com",
      signalType: "SaaS Valuations",
      commercialFocus:
        "Profitable Micro-SaaS listings revealing TTM revenue, net profit margins, low-churn niches, and exit multiples.",
    },
    {
      name: "Microns.io",
      signalType: "Micro-SaaS Exits",
      commercialFocus:
        "Verified sub-$100k Micro-SaaS acquisition listings disclosing ARR, customer counts, and solo-maintainable tech stacks.",
    },
    {
      name: "Skool Paid Communities",
      signalType: "Recurring Memberships",
      commercialFocus:
        "High-retention niche paid communities with transparent member counts × monthly subscription pricing ($MRR).",
    },
    {
      name: "Reddit (7 Buyer & SaaS Subs)",
      signalType: "Buyer Pain & MRR",
      commercialFocus:
        "Unfiltered merchant and SMB tool requests across r/shopify, r/smallbusiness, r/Bookkeeping, r/SomebodyMakeThis, r/SaaS, r/microsaas & r/AppBusiness.",
    },
  ],
  scoringHeading: "Commercial Viability Scoring & Badge Guardrails (1.0 – 10.0)",
  scoringIntro:
    "Every candidate signal is evaluated on monetization proof, solo-founder feasibility, acquisition clarity, and buyer urgency:",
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
  openSourceBody:
    "AI Founder Radar is released under the MIT License (Astro 6 Hybrid, Preact Islands, Hono on Cloudflare Workers & Static Assets, Cloudflare D1 SQLite with FTS5, GitHub Actions scheduled publishing, and Resend). Have a high-signal source to suggest or spot an issue? Use the Feedback button in the header or open an issue on GitHub.",
  exploreCta: "← Explore Today's Live Signals",
  privacyCta: "Read Privacy & Data Policy →",
};

const ZH_ABOUT: AboutDocCopy = {
  seoTitle:
    "关于 AI Founder Radar — 10 大海外一手商业信源与评分筛选标准说明",
  description:
    "透明披露 AI Founder Radar 如何于每日美西 23:30 PT（北京时间 14:30/15:30）全量扫描 TrustMRR、美日 App Store 畅销榜、Product Hunt、Show/Ask HN、Acquire 与 Reddit，提炼真实 MRR 与可复制出海商机。",
  breadcrumbLabel: "关于与算法标准",
  eyebrow: "编辑部方法论与开源架构说明",
  h1: "拒绝大模型参数水文：AI Founder Radar 如何筛选离钱最近的出海商业信号",
  lead:
    "市面上大多数 AI 日报充斥着大厂融资通稿与跑分榜单，对真正想靠产品变现的独立开发者（Indie Hacker）和一人公司参考价值极低。AI Founder Radar 坚持只追踪经过真金白银验证的海外细分产品与真实甲方痛点。",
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
  sourcesHeading: "10 大海外一手商业信源矩阵（每日美西收官全量同步）",
  sourcesIntro:
    "系统于每日美西 23:30 PT（自动适配夏/冬令时，对应北京时间 14:30 / 15:30，Product Hunt 00:01 PT 换榜前 30 分钟）自动运行完整并行采集管线，收录几乎完整一天的海外动态并执行跨日 URL 指纹防重与多语种提炼：",
  sourcesCols: {
    platform: "一手信源平台",
    signalType: "信号类型",
    focus: "核心商业提取看点",
  },
  sources: [
    {
      name: "TrustMRR",
      signalType: "实名验证营收",
      commercialFocus:
        "提取经 Stripe / Polar / RevenueCat 官方流水验证的真实 $MRR、月增速与在售项目估值倍数。",
    },
    {
      name: "App Store（美区 & 日区）",
      signalType: "移动内购黑马",
      commercialFocus:
        "扫描美日区效率、工具、摄影录像、健康健美、教育与商务六大畅销榜，挖掘零买量起盘的独立订阅 App。",
    },
    {
      name: "Product Hunt",
      signalType: "每日商业新品",
      commercialFocus:
        "聚焦当日具备清晰订阅/买断双轨定价、解决具体工作流脏活的 Micro-SaaS 与插件新品。",
    },
    {
      name: "Hacker News (Show & Ask HN)",
      signalType: "极客产品与采购痛点",
      commercialFocus:
        "双轨抓取经极客检验的 Show HN 原创变现工具，以及 Ask HN 中技术负责人吐槽高价软件求平替的一手需求。",
    },
    {
      name: "GitHub Trending + 7日新锐",
      signalType: "开源商业化切口",
      commercialFocus:
        "追踪 24 小时涨星最猛及近 7 天新诞生的 MIT/Apache 仓库，拆解云托管与垂直行业封装变现机会。",
    },
    {
      name: "Indie Hackers",
      signalType: "实战变现复盘",
      commercialFocus:
        "提炼海外独立创始人从 $0 到 $10k+ MRR 的种子用户冷启动路径、SEO 打法与定价实验。",
    },
    {
      name: "Acquire.com",
      signalType: "盈利项目并购估值",
      commercialFocus:
        "从真实挂牌出售的微型 SaaS 中拆解年化营收（ARR）、高净利率细分赛道与买家认可的收购倍数。",
    },
    {
      name: "Microns.io",
      signalType: "微型 SaaS 交易标的",
      commercialFocus:
        "聚焦单人可维护的微并购挂牌项目，拆解真实年营收（ARR）、付费客户数与低流失率细分切口。",
    },
    {
      name: "Skool 付费社群榜",
      signalType: "高粘性订阅社群",
      commercialFocus:
        "通过公开会员数 × 月费直接核算真实月经常性收入（$MRR），挖掘高复购知识与垂直行业圈层变现模型。",
    },
    {
      name: "Reddit（7 大甲方与创业版块）",
      signalType: "真甲方痛点许愿池",
      commercialFocus:
        "深入 r/shopify、r/smallbusiness、r/Bookkeeping、r/SomebodyMakeThis、r/SaaS、r/microsaas 与 r/AppBusiness 捕捉商家求购吐槽与营收复盘。",
    },
  ],
  scoringHeading: "商业参考价值评分体系与绿色营收徽章门禁（1.0 – 10.0）",
  scoringIntro:
    "AI 商业透镜从营收证据强度、单人复刻可行性、自然获客清晰度与痛点付费紧迫度四个维度综合打分：",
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
  openSourceBody:
    "本项目基于 MIT 协议完整开源（Astro 6 Hybrid + Preact 轻量孤岛 + Hono 边缘网关 + Cloudflare Workers 静态托管 + Cloudflare D1 SQLite/FTS5 + GitHub Actions 原子发刊 + Resend 日报）。如果你有值得追踪的海外信源建议或发现任何问题，欢迎点击右上角「反馈」或前往 GitHub 提交 Issue。",
  exploreCta: "← 返回查看今日最新商业信号",
  privacyCta: "阅读隐私与数据透明政策 →",
};

const ZH_TW_ABOUT: AboutDocCopy = {
  seoTitle:
    "關於 AI Founder Radar — 10 大海外一手商業來源與評分篩選標準說明",
  description:
    "透明公開 AI Founder Radar 如何於每日美西 23:30 PT（台北時間 14:30/15:30）全量掃描 TrustMRR、美日 App Store 暢銷榜、Product Hunt、Show/Ask HN、Acquire 與 Reddit，提煉真實 MRR 與獨立開發商機。",
  breadcrumbLabel: "關於與演算法標準",
  eyebrow: "編輯部方法論與開源架構說明",
  h1: "拒絕模型跑分水文：AI Founder Radar 如何篩選離錢最近的出海商業信號",
  lead:
    "市面上多數 AI 電子報充斥科技巨頭融資新聞與模型參數比較，對真正想靠產品變現的獨立開發者（Indie Hacker）與一人公司幫助有限。AI Founder Radar 專注追蹤經過真實市場付費驗證的海外細分產品與買家痛點。",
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
  sourcesHeading: "10 大海外一手商業來源矩陣（每日美西收官全量同步）",
  sourcesIntro:
    "系統於每日美西 23:30 PT（自動適配夏/冬令時，對應台北時間 14:30 / 15:30，Product Hunt 00:01 PT 換榜前 30 分鐘）執行完整平行採集管線，收錄幾乎完整一天的海外動態並完成跨日 URL 防重與多語系商業提煉：",
  sourcesCols: {
    platform: "一手來源平台",
    signalType: "信號類型",
    focus: "核心商業提煉重點",
  },
  sources: [
    {
      name: "TrustMRR",
      signalType: "實名驗證營收",
      commercialFocus:
        "擷取經 Stripe / Polar / RevenueCat 官方金流驗證的真實 $MRR、成長率與在售專案估值倍數。",
    },
    {
      name: "App Store（美區 & 日區）",
      signalType: "行動內購黑馬",
      commercialFocus:
        "掃描美日區生產力、工具、攝影與錄影、健康與健身、教育及商務六大暢銷榜，挖掘自然流量起盤的獨立訂閱 App。",
    },
    {
      name: "Product Hunt",
      signalType: "每日商業新品",
      commercialFocus:
        "鎖定當日具備清晰訂閱或買斷定價、解決具體工作流程痛點的 Micro-SaaS 與外掛新品。",
    },
    {
      name: "Hacker News (Show & Ask HN)",
      signalType: "極客產品與採購痛點",
      commercialFocus:
        "雙軌收錄 Show HN 原創變現工具，以及 Ask HN 技術決策者抱怨昂貴 SaaS 尋求輕量替代方案的一手討論。",
    },
    {
      name: "GitHub Trending + 7日新銳",
      signalType: "開源商業化切角",
      commercialFocus:
        "追蹤單日飆升與近 7 天誕生的 MIT/Apache 開源專案，拆解雲端託管與垂直產業封裝商機。",
    },
    {
      name: "Indie Hackers",
      signalType: "實戰變現復盤",
      commercialFocus:
        "提煉海外獨立創辦人從 $0 到 $10k+ MRR 的種子客戶開發、SEO 集客與定價實驗。",
    },
    {
      name: "Acquire.com",
      signalType: "獲利專案併購估值",
      commercialFocus:
        "從公開掛牌出售的獲利 Micro-SaaS 中剖析年化營收（ARR）、淨利率與真實買家收購倍數。",
    },
    {
      name: "Microns.io",
      signalType: "微型 SaaS 併購標的",
      commercialFocus:
        "聚焦一人可維護的微併購掛牌專案，拆解真實年化營收（ARR）、付費客戶規模與低流失率利基市場。",
    },
    {
      name: "Skool 付費社群榜",
      signalType: "高留存訂閱社群",
      commercialFocus:
        "透過公開會員數 × 月費直接核算真實月經常性收入（$MRR），挖掘高留存垂直領域訂閱變現模式。",
    },
    {
      name: "Reddit（7 大買家與創業版塊）",
      signalType: "真買家痛點許願池",
      commercialFocus:
        "深入 r/shopify、r/smallbusiness、r/Bookkeeping、r/SomebodyMakeThis、r/SaaS、r/microsaas 與 r/AppBusiness 捕捉真實商家求購需求。",
    },
  ],
  scoringHeading: "商業參考價值評分體系與綠色營收徽章門檻（1.0 – 10.0）",
  scoringIntro:
    "AI 商業透鏡依營收驗證強度、單人複製可行性、自然獲客清晰度與買家付費急迫性綜合評分：",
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
  openSourceBody:
    "本專案基於 MIT 授權條款完整開源（Astro 6 Hybrid + Preact 輕量孤島 + Hono 邊緣閘道 + Cloudflare Workers 靜態託管 + Cloudflare D1 SQLite/FTS5 + GitHub Actions 自動排程發刊 + Resend 電子報）。若有任何建議或推薦來源，歡迎點擊頂欄「回饋」或前往 GitHub 提交 Issue。",
  exploreCta: "← 返回檢視今日最新商業信號",
  privacyCta: "閱讀隱私權與資料透明政策 →",
};

const JA_ABOUT: AboutDocCopy = {
  seoTitle:
    "AI Founder Radar について — 10の海外一次情報ソースと商業スコア採点基準",
  description:
    "TrustMRR、日米App Store売上ランキング、Product Hunt、Hacker News、Acquire.com、Redditから毎日米国太平洋時間23:30 PTにリアルなMRR収益事例と顧客課題を厳選する仕組みを公開。",
  breadcrumbLabel: "運営・採点基準",
  eyebrow: "編集メソドロジー＆オープンソース設計",
  h1: "ノイズを排し、個人開発で再現可能な「リアルな収益シグナル」だけを構造化",
  lead:
    "多くのAIニュースレターは大手企業の資金調達やLLMのベンチマーク比較ばかりを扱っています。AI Founder Radarは、個人開発者（Indie Hacker）や少人数チームが実際に収益化できるMicro-SaaS、サブスクアプリ、強い課金ニーズを持つ顧客課題に特化したインテリジェンス基盤です。",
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
  sourcesHeading: "10大グローバル一次情報ソース（毎日23:30 PT 自動スキャン）",
  sourcesIntro:
    "毎日米国太平洋時間 23:30 PT（夏時間・冬時間自動対応／日本時間 15:30・16:30、Product Hunt 日次更新の30分前）に並列収集パイプラインを実行し、丸1日分の海外動向をURL重複排除のうえ商業スコアリングします：",
  sourcesCols: {
    platform: "一次情報ソース",
    signalType: "シグナル種別",
    focus: "個人開発者向けの抽出ポイント",
  },
  sources: [
    {
      name: "TrustMRR",
      signalType: "決済認証済みMRR",
      commercialFocus:
        "Stripe / Polar / RevenueCat 連携で検証された実売上（$MRR）、成長率、売却希望倍率。",
    },
    {
      name: "App Store（米国・日本）",
      signalType: "モバイルIAP急上昇",
      commercialFocus:
        "日米の仕事効率化・ツール・写真/ビデオ・ヘルスケア・教育・ビジネス6部門の売上上位から個人開発アプリを発掘。",
    },
    {
      name: "Product Hunt",
      signalType: "注目ローンチ",
      commercialFocus:
        "明確な月額・買い切り価格設計とニッチな業務自動化に絞った実用Micro-SaaSローンチ。",
    },
    {
      name: "Hacker News (Show & Ask HN)",
      signalType: "開発者ツール＆B2B課題",
      commercialFocus:
        "Show HNの収益化プロダクトと、Ask HNで語られる「既存SaaSが高すぎる・代替が欲しい」という実務者の声。",
    },
    {
      name: "GitHub Trending + 7日急上昇",
      signalType: "商用OSS・基盤技術",
      commercialFocus:
        "急成長中のMIT/Apache系OSSから、マネージド課金や業界特化ラッパーへの転用機会を分析。",
    },
    {
      name: "Indie Hackers",
      signalType: "収益達成レポート",
      commercialFocus:
        "初期ユーザーの獲得実験、プログラマティックSEO、$0から$10k+ MRRまでのリアルな実践録。",
    },
    {
      name: "Acquire.com",
      signalType: "黒字SaaS売却査定",
      commercialFocus:
        "M&A市場に公開される黒字Micro-SaaSの年間収益（ARR）、利益率、低解約率ニッチと評価倍率。",
    },
    {
      name: "Microns.io",
      signalType: "小規模SaaS M&A",
      commercialFocus:
        "個人運営可能なMicro-SaaS売却案件から、実ARR・有料顧客数・低チャーン領域の評価倍率を抽出。",
    },
    {
      name: "Skool 有料コミュニティ",
      signalType: "月額課金コミュニティ",
      commercialFocus:
        "公開メンバー数×月額料金から検証可能な実MRRを算出し、高継続率の専門コミュニティモデルを分析。",
    },
    {
      name: "Reddit（7つの実務・SaaS板）",
      signalType: "顧客の不満＆収益報告",
      commercialFocus:
        "r/shopify、r/smallbusiness、r/Bookkeeping、r/SomebodyMakeThis、r/SaaS、r/microsaas、r/AppBusiness の切実な要望を収集。",
    },
  ],
  scoringHeading: "商業リファレンス採点基準（1.0〜10.0）と収益バッジ規約",
  scoringIntro:
    "収益証明の信頼性、個人開発での実現性、集客チャネルの明確さ、顧客の支払い緊急度の4軸で自動採点します：",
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
  openSourceBody:
    "AI Founder RadarはMITライセンスのもとオープンソースで公開されています（Astro 6 Hybrid、Preact Islands、Cloudflare Workers & Static Assets上のHono、Cloudflare D1 SQLite/FTS5、GitHub Actions、Resend）。情報ソースの推薦や改善提案はヘッダーの「ご意見」ボタンまたはGitHub Issueよりお寄せください。",
  exploreCta: "← 本日の最新シグナルを見る",
  privacyCta: "プライバシーポリシーを読む →",
};

const EN_PRIVACY: PrivacyDocCopy = {
  seoTitle: "Privacy Policy & Data Transparency | AI Founder Radar",
  description:
    "Clear disclosure of local browser storage, Double Opt-In email digest handling, privacy-preserving analytics, and outbound attribution on AI Founder Radar.",
  breadcrumbLabel: "Privacy Policy",
  eyebrow: "Privacy & Transparency",
  h1: "Privacy Policy & Data Handling Practices",
  lastUpdatedLabel: "Last Updated: December 14, 2026",
  lead:
    "AI Founder Radar is designed to be read without mandatory accounts, invasive tracking pixels, or dark patterns. Below is an exact breakdown of what stays in your browser and what minimal data is processed when you interact with optional features.",
  sections: [
    {
      title: "1. Zero-Account Browsing & Local Browser Storage",
      paragraphs: [
        "You can browse all daily briefings, evergreen topic hubs, RSS feeds, and cross-archive search results without creating an account.",
        "To provide fast UI preferences and a private bookmarking vault without server-side tracking, the following keys are stored exclusively in your own browser:",
      ],
      bullets: [
        "Theme Preference (localStorage: afr-theme): Remembers Light, Dark, or System appearance.",
        "Language Preference (Cookie: indieradar-locale): Remembers your chosen locale (en, zh, zh-TW, ja) for clean routing.",
        "Saved Signals Vault (localStorage: afr-saved-items): Bookmarked signal cards stay 100% local in your browser and can be exported/restored as Markdown or JSON files.",
        "Navigation Scroll Context (sessionStorage): Temporarily remembers filter and scroll position when returning from a signal detail page.",
      ],
    },
    {
      title: "2. Email Digest Subscriptions & Double Opt-In",
      paragraphs: [
        "If you voluntarily subscribe to the daily digest (sent right after each 23:30 US Pacific sync), we store your email address, selected language, subscription status, and confirmation timestamps in Cloudflare D1 (managed SQLite) accessed exclusively via server-side Worker APIs, protected by Cloudflare Turnstile anti-bot verification.",
      ],
      bullets: [
        "Double Opt-In Protection: New signups remain pending until you click the verification link sent via Resend, preventing unauthorized third-party signups.",
        "Privacy-Preserving Rate Limiting: To prevent automated form abuse, we hash request IP addresses using salted SHA-256 rather than storing plaintext IP logs.",
        "One-Click Unsubscribe: Every email includes both a visible unsubscribe link and RFC 8058 List-Unsubscribe headers for instant removal. We never sell or rent subscriber emails.",
      ],
    },
    {
      title: "3. Product Feedback Submissions",
      paragraphs: [
        "When you submit an optional note through the Feedback modal, we store the feedback category, message text, page locale, and any optional contact handle you choose to provide solely to improve AI Founder Radar.",
      ],
    },
    {
      title: "4. Aggregated Analytics & Outbound Links",
      paragraphs: [
        "We use privacy-focused web analytics (Cloudflare Web Analytics and, when configured, PostHog, Google Analytics 4, or Microsoft Clarity) to measure aggregate page views, outbound click trends, and feature usability.",
        "Signal cards and the Zero-Cost Indie Stack sidebar link to external third-party websites (such as Product Hunt, Reddit, GitHub, TrustMRR, and developer infrastructure providers) with standard UTM attribution parameters (utm_source=radar.aibuildon.com). Once you leave our domain, the destination site's own terms and privacy policies apply.",
      ],
    },
    {
      title: "5. Your Rights & Contact",
      paragraphs: [
        "You can clear local bookmarks and cookies at any time via your browser settings, unsubscribe from emails in one click, or request deletion of any submitted email/feedback record via the Feedback modal or our public GitHub repository (github.com/wuyexiong/ai-founder-radar).",
      ],
    },
  ],
  aboutCta: "← Read Editorial Methodology & Sources",
  exploreCta: "Explore Today's Signals →",
};

const ZH_PRIVACY: PrivacyDocCopy = {
  seoTitle: "隐私政策与数据透明说明 | AI Founder Radar",
  description:
    "清晰披露 AI Founder Radar 的浏览器本地存储（localStorage 收藏夹与主题偏好）、Double Opt-in 邮件订阅保护、匿名统计分析与一键退订机制。",
  breadcrumbLabel: "隐私政策",
  eyebrow: "数据最小化与合规透明",
  h1: "隐私政策与数据处理说明",
  lastUpdatedLabel: "最近更新：2026 年 12 月 14 日",
  lead:
    "AI Founder Radar 坚持「免注册登录即可完整阅读」的极简隐私原则。我们尽量将个性化状态留在你的本地浏览器中，仅在你主动订阅日报或提交反馈时处理必要的最小化数据。",
  sections: [
    {
      title: "1. 免登录浏览与浏览器本地存储（Local Storage & Cookie）",
      paragraphs: [
        "访问本站每日商业信号、赛道专题库、跨期历史检索与 RSS 源均无需注册账号。",
        "为了在不追踪个人身份的前提下提供流畅体验，以下偏好数据仅保存在你自己的设备浏览器中，不会上传至我们的服务器：",
      ],
      bullets: [
        "深浅色主题偏好（localStorage: afr-theme）：记录跟随系统、浅色或深色阅读模式。",
        "多语言路由偏好（Cookie: indieradar-locale）：记录你选择的语言（en / zh / zh-TW / ja）以便自动跳转。",
        "本地灵感收藏夹（localStorage: afr-saved-items）：你收藏的商业信号完全保存在本地浏览器，支持随时导出为 Markdown 或 JSON 备份。",
        "列表滚动恢复状态（sessionStorage）：仅用于从单条详情页返回列表时恢复原筛选条件与阅读位置。",
      ],
    },
    {
      title: "2. 每日邮件日报订阅与防骚扰机制",
      paragraphs: [
        "当你主动输入邮箱订阅每日精选日报（每日美西 23:30 PT / 北京时间 14:30–15:30 更新后发出）时，我们会在由 Cloudflare Workers 服务端隔离访问的 Cloudflare D1（SQLite）数据库中保存你的邮箱地址、语言偏好与激活状态，配合 Cloudflare Turnstile 人机校验并通过 Resend 发送邮件。",
      ],
      bullets: [
        "双重确认激活（Double Opt-in）：新提交邮箱默认为待确认（pending）状态，仅在你本人点击确认邮件链接后才会激活推送，杜绝他人恶意代填。",
        "零明文 IP 防刷限流：接口限流仅保存加盐 SHA-256 单向哈希值，不落盘存储用户的明文 IP 地址。",
        "随时一键退订：每封日报底部及邮件头（遵循 RFC 8058 标准）均提供免登录一键退订入口；我们绝不会向任何第三方出售或共享订阅者邮箱。",
      ],
    },
    {
      title: "3. 用户反馈表单数据",
      paragraphs: [
        "当你通过站内「反馈与建议」弹窗留言时，系统仅保存你填写的反馈内容、问题分类及选填的联系方式，专门用于改进信源质量与产品体验。",
      ],
    },
    {
      title: "4. 匿名访问统计与外部链接归因说明",
      paragraphs: [
        "为评估页面加载性能与热门商业赛道需求，本站使用 Cloudflare Web Analytics 以及按需启用的统计工具（如 PostHog、Google Analytics 4、Microsoft Clarity）收集聚合维度的访问与交互统计。",
        "本站信号卡片与侧边栏出海工具箱包含指向第三方一手社区（如 Product Hunt、Reddit、GitHub、TrustMRR）及云服务官网的外部链接，并带有标准的来源统计参数（utm_source=radar.aibuildon.com）。跳转至外部站点后，其数据处理受对应网站自身隐私政策约束。",
      ],
    },
    {
      title: "5. 你的数据权利与联系方式",
      paragraphs: [
        "你可随时在浏览器中清除本地收藏与 Cookie，点击任意邮件底部的退订链接终止日报推送，或通过站内「反馈」入口及 GitHub 开源仓库（github.com/wuyexiong/ai-founder-radar）联系我们删除相关记录。",
      ],
    },
  ],
  aboutCta: "← 查看 10 大信源与评分算法标准",
  exploreCta: "浏览今日最新商业信号 →",
};

const ZH_TW_PRIVACY: PrivacyDocCopy = {
  seoTitle: "隱私權政策與資料透明說明 | AI Founder Radar",
  description:
    "清楚揭露 AI Founder Radar 的瀏覽器本機儲存（localStorage 收藏夾與主題設定）、Double Opt-in 電子報驗證、匿名統計與一鍵退訂機制。",
  breadcrumbLabel: "隱私權政策",
  eyebrow: "資料最小化與合規透明",
  h1: "隱私權政策與資料處理說明",
  lastUpdatedLabel: "最後更新：2026 年 12 月 14 日",
  lead:
    "AI Founder Radar 堅持「免註冊登入即可完整閱讀」的極簡隱私原則。所有個人化閱讀設定皆優先保存在你的本機瀏覽器，僅在你主動訂閱電子報或送出回饋時處理必要的最小化資料。",
  sections: [
    {
      title: "1. 免帳號瀏覽與瀏覽器本機儲存（Local Storage & Cookie）",
      paragraphs: [
        "瀏覽本站每日商業信號、常青賽道專題、跨期搜尋與 RSS 訂閱源皆無需註冊帳號。",
        "以下個人化偏好僅儲存於你自己的裝置瀏覽器中，不會上傳至伺服器：",
      ],
      bullets: [
        "外觀主題設定（localStorage: afr-theme）：記錄跟隨系統、淺色或深色模式。",
        "語系路由偏好（Cookie: indieradar-locale）：記錄你選擇的語言（en / zh / zh-TW / ja）。",
        "本機靈感收藏夾（localStorage: afr-saved-items）：收藏卡片 100% 儲存在本機瀏覽器，支援匯出 Markdown 或 JSON 備份。",
        "列表捲動位置還原（sessionStorage）：僅用於從詳情頁返回列表時恢復篩選狀態與捲動位置。",
      ],
    },
    {
      title: "2. 每日電子報訂閱與雙重驗證機制",
      paragraphs: [
        "當你主動填寫信箱訂閱每日精選電子報（每日美西 23:30 PT / 台北時間 14:30–15:30 更新後寄出）時，我們會在由 Cloudflare Workers 服務端隔離存取的 Cloudflare D1（SQLite）資料庫中儲存你的信箱、語系偏好與確認時間，搭配 Cloudflare Turnstile 驗證並透過 Resend 發送信件。",
      ],
      bullets: [
        "雙重確認啟用（Double Opt-in）：新登記信箱須點擊確認信連結才會正式啟用，防止他人冒用代填。",
        "零明文 IP 防刷限流：防濫用限流僅記錄加鹽 SHA-256 雜湊值，不保存明文 IP 位址。",
        "一鍵退訂權利：每封電子報皆附有一鍵退訂連結與 RFC 8058 標頭，且我們絕不向第三方出售或出租訂閱者名單。",
      ],
    },
    {
      title: "3. 意見回饋表單資料",
      paragraphs: [
        "當你透過「意見回饋」視窗提交建議時，系統僅保存回饋分類、訊息內容與選填聯絡方式，專供產品優化與來源評估使用。",
      ],
    },
    {
      title: "4. 聚合流量統計與外部連結歸因說明",
      paragraphs: [
        "本站使用 Cloudflare Web Analytics 及按需啟用的統計服務（PostHog、Google Analytics 4、Microsoft Clarity）進行匿名聚合流量與互動分析。",
        "信號卡片與側邊欄工具箱包含連往第三方平台（Product Hunt、Reddit、GitHub、TrustMRR 及開發者工具官網）的外部連結，並附帶標準來源參數（utm_source=radar.aibuildon.com）。離開本站網域後，請參閱各目標網站之隱私權政策。",
      ],
    },
    {
      title: "5. 資料權利與聯絡管道",
      paragraphs: [
        "你可隨時清除瀏覽器本機儲存與 Cookie、一鍵取消電子報訂閱，或透過站內「意見回饋」及 GitHub 開源專案（github.com/wuyexiong/ai-founder-radar）聯繫我們刪除相關紀錄。",
      ],
    },
  ],
  aboutCta: "← 檢視 10 大來源與評分演算法標準",
  exploreCta: "瀏覽今日最新商業信號 →",
};

const JA_PRIVACY: PrivacyDocCopy = {
  seoTitle: "プライバシーポリシーとデータ透明性について | AI Founder Radar",
  description:
    "AI Founder Radarにおけるブラウザローカル保存（保存済みカード・テーマ設定）、ダブルオプトイン方式のメルマガ配信、匿名アクセス解析、ワンクリック配信停止に関する規約。",
  breadcrumbLabel: "プライバシーポリシー",
  eyebrow: "データ最小化と透明性",
  h1: "プライバシーポリシー・データ取扱方針",
  lastUpdatedLabel: "最終更新日：2026年12月14日",
  lead:
    "AI Founder Radarはアカウント登録不要ですべてのコンテンツを閲覧できるよう設計されています。個人設定はお使いのブラウザ内にローカル保存し、任意のメルマガ購読やフィードバック送信時のみ最小限のデータを処理します。",
  sections: [
    {
      title: "1. アカウント不要の閲覧とブラウザ内ローカル保存",
      paragraphs: [
        "日刊シグナル一覧、テーマ別特集、過去アーカイブ横断検索、RSSフィードはすべてログイン不要で利用できます。",
        "以下の設定データはお使いの端末ブラウザ内にのみ保存され、当サイトのサーバーへ送信されることはありません：",
      ],
      bullets: [
        "テーマ設定（localStorage: afr-theme）：ライト・ダーク・システム連動の表示設定。",
        "言語設定（Cookie: indieradar-locale）：選択された表示言語（en / zh / zh-TW / ja）の保持。",
        "保存済みシグナル（localStorage: afr-saved-items）：ブックマークしたカードは100%ブラウザ内に保存され、MarkdownまたはJSON形式で出力・復元できます。",
        "一覧スクロール位置の復元（sessionStorage）：詳細ページから一覧へ戻る際のフィルタ状態・スクロール位置の一時保持。",
      ],
    },
    {
      title: "2. 日刊メルマガ購読とダブルオプトイン保護",
      paragraphs: [
        "日刊ダイジェスト配信（毎日 23:30 PT／日本時間 15:30–16:30 更新後に配信）をご自身の意思で購読登録された場合、Cloudflare Workersサーバー側からのみアクセス可能なCloudflare D1（SQLite）にメールアドレス、希望言語、確認ステータスを保存し、Cloudflare Turnstileによるボット対策のもとResend経由で配信します。",
      ],
      bullets: [
        "ダブルオプトイン認証：登録直後は保留（pending）状態となり、確認メール内のリンクをクリックした後にのみ配信が有効化されます。",
        "平文IPを保存しないレート制限：スパム送信防止のためソルト付きSHA-256ハッシュ値のみを利用し、生のIPアドレスは保存しません。",
        "ワンクリック配信停止：すべての配信メールにワンクリック解除リンクおよびRFC 8058準拠ヘッダーを付与しています。メールアドレスを第三者へ販売・貸与することは一切ありません。",
      ],
    },
    {
      title: "3. フィードバック送信データ",
      paragraphs: [
        "「ご意見・要望」フォームから送信されたメッセージ種別、本文、および任意の連絡先は、情報ソース拡充およびプロダクト改善の目的でのみ保管します。",
      ],
    },
    {
      title: "4. 匿名アクセス解析と外部リンク計測パラメータ",
      paragraphs: [
        "パフォーマンス改善および人気領域の把握のため、Cloudflare Web Analyticsおよび環境設定に応じた解析ツール（PostHog、Google Analytics 4、Microsoft Clarity）で集計ベースのアクセス状況を計測する場合があります。",
        "各シグナルカードおよびサイドバーの開発ツール箱には外部サイト（Product Hunt、Reddit、GitHub、TrustMRR、各種クラウドサービス等）へのリンクが含まれ、標準的な参照元パラメータ（utm_source=radar.aibuildon.com）が付与されています。外部サイト移動後のデータ取扱いは遷移先サイトの規約に準拠します。",
      ],
    },
    {
      title: "5. ユーザーの権利とお問い合わせ窓口",
      paragraphs: [
        "ブラウザ設定からのローカルデータ削除やメール内のリンクからの即時配信停止がいつでも可能です。登録データの削除依頼やご質問は、サイト内の「ご意見」フォームまたはGitHubリポジトリ（github.com/wuyexiong/ai-founder-radar）までご連絡ください。",
      ],
    },
  ],
  aboutCta: "← 10の一次情報ソースと採点基準を見る",
  exploreCta: "本日の最新シグナルを見る →",
};

const EN_SUBMIT: SubmitDocCopy = {
  seoTitle:
    "Submit Your Product or Book Featured Placement | AI Founder Radar",
  description:
    "Submit your Micro-SaaS, AI tool, or mobile app to AI Founder Radar's 4-language editorial queue for free, or fast-track a Featured & Sponsored founder spotlight.",
  breadcrumbLabel: "Submit Product",
  eyebrow: "Founder Self-Submission & Sponsorship",
  h1: "Put Your Product in Front of Global Indie Founders & Solo Builders",
  lead:
    "Built a real Micro-SaaS, AI workflow tool, or profitable mobile app? Submit your product for free editorial consideration across English, Simplified Chinese, Traditional Chinese, and Japanese — or reserve a priority Featured placement.",
  form: {
    cardBadge: "FREE COMMUNITY QUEUE",
    cardTitle: "Free Editorial Submission",
    cardDesc:
      "Reviewed weekly by our editorial pipeline. Verified revenue, clear pricing, and concrete solo-founder wedges get prioritized.",
    productNameLabel: "Product Name",
    productNamePlaceholder: "e.g. SnapInvoice",
    productUrlLabel: "Official Website URL",
    productUrlPlaceholder: "https://yourproduct.com",
    taglineLabel: "One-Line Positioning & Problem Solved",
    taglinePlaceholder:
      "Who is it for and what exact workflow pain does it solve? (8–280 chars)",
    metricsProofLabel: "MRR / Traction Proof (Optional)",
    metricsProofPlaceholder:
      "e.g. $4.2k MRR via Stripe, 1,200 paying users, or TrustMRR / App Store link",
    contactEmailLabel: "Founder Contact Email",
    contactEmailPlaceholder: "founder@yourproduct.com",
    badgeBoxBadge: "24H FREE FAST-TRACK · DOFOLLOW",
    badgeBoxTitle: "Embed Badge to Skip the Queue (Free)",
    badgeBoxDesc:
      "Add our lightweight SVG badge to your homepage footer or launch page to unlock 24-hour priority review and a permanent dofollow backlink upon approval.",
    badgeThemeDark: "Dark",
    badgeThemeLight: "Light",
    badgeTabHtml: "HTML",
    badgeTabMarkdown: "Markdown",
    badgeCopyBtn: "Copy Embed",
    badgeCopiedBtn: "Copied!",
    badgeUrlLabel: "Page URL Where You Placed the Badge (Optional)",
    badgeUrlPlaceholder: "https://yourproduct.com (where the badge is live)",
    badgeUrlHint:
      "Optional. Leave blank for the standard weekly queue, or paste your badge URL for 24h Fast-Track.",
    submitBtn: "Submit for Free Review",
    submittingBtn: "Submitting…",
    privacyNote:
      "Your email is only used for editorial follow-up and never published or sold.",
    successTitle: "Submission Received!",
    successDesc:
      "Thanks for sharing your product. It has entered our editorial screening queue across all 4 languages.",
    successFastTrackTag: "24h Badge Fast-Track Activated",
    successBadgePrompt:
      "Want faster review & a dofollow backlink? Add our badge to your site footer:",
    successShareXCta: "Share Submission on X ↗",
    submitAnotherBtn: "Submit Another Product",
    errName: "Please enter a valid product name (2–120 characters).",
    errUrl: "Please enter a valid public https:// or http:// website URL.",
    errTagline: "Please describe your product positioning in 8–280 characters.",
    errEmail: "Please enter a valid contact email address.",
    errBadgeUrl:
      "Please enter a valid public https:// or http:// URL where the badge is placed.",
    errRateLimited:
      "Too many submissions from this network recently. Please try again later.",
    errTurnstile: "Please complete the human verification challenge and retry.",
    errLocalDemo:
      "Local preview mode: D1 database is not connected. Submissions activate automatically on Cloudflare Workers.",
    errGeneric: "Submission failed temporarily. Please try again shortly.",
  },
  featured: {
    cardBadge: "PRIORITY SPONSORED SLOT",
    cardTitle: "Featured Fast-Track & Pinned Spotlight",
    cardSubtitle:
      "Skip the queue with a guaranteed 48-hour commercial breakdown and native Sponsored visibility across EN / ZH / ZH-TW / JA.",
    priceTag: "Transparent Sponsored Slot · Limited Weekly Inventory",
    perks: [
      "48-hour priority 3-point commercial breakdown (What It Is, Monetization, Playbook) in 4 languages.",
      "Native Featured placement with clear Sponsored disclosure on homepage & daily archive.",
      "Included in our daily 23:30 PT newsletter digest sent to verified indie founders & builders.",
      "Permanent SEO signal page + Markdown Twin indexed for Google & AI search engines.",
    ],
    checkoutCta: "Reserve Featured Slot →",
    checkoutNote:
      "Redirects securely to our external checkout partner (Creem / Lemon Squeezy). We follow up by email within 24h after checkout.",
    fallbackCta: "Inquire About Featured Slot",
    fallbackNote:
      "Direct self-serve checkout opens soon. Click above to message our editorial team with your product URL and preferred launch date.",
    disclosureLabel: "All paid placements carry a clear Sponsored badge.",
  },
  guidelinesHeading: "What We Look For (Editorial Criteria)",
  guidelines: [
    "Live, usable product with a public landing page and clear monetization or concrete pricing.",
    "Actionable value for solo founders, SMB buyers, developers, or creators (no vague hype wrappers).",
    "Transparent metrics (Stripe/Polar/RevenueCat MRR, paying users, or real launch traction) significantly improve selection odds.",
  ],
  communityHeading: "Recently Featured Community Launches",
  communitySubnote:
    "Founder-submitted products vetted by our editorial team across global niches.",
  communityFeaturedTag: "Featured",
  communityVerifiedBadgeTag: "Badge Partner",
  communityVisitCta: "Visit Product ↗",
  aboutCta: "← Read Scoring Methodology",
  exploreCta: "Browse Today's Live Signals →",
};

const ZH_SUBMIT: SubmitDocCopy = {
  seoTitle: "提交你的产品 / 预约 Featured 极速评测置顶 | AI Founder Radar",
  description:
    "免费向 AI Founder Radar 四语种编辑部自荐你的独立开发产品、Micro-SaaS 或 AI 应用，或预约 Featured 极速评测与置顶推荐位。",
  breadcrumbLabel: "提交产品",
  eyebrow: "创始人自助投稿与商业合作通道",
  h1: "将你的出海产品精准触达全球独立开发者与一人公司创始人",
  lead:
    "做出了具备真实变现潜力的 Micro-SaaS、AI 工作流工具或细分 App？欢迎免费提交进入简中、繁中、英语、日语四语种候选池，或选择 Featured 极速评测与原生置顶通道。",
  form: {
    cardBadge: "免费社区自荐",
    cardTitle: "免费提交产品（编辑部候选池）",
    cardDesc:
      "每周由编辑部与 AI 商业透镜统一筛选。具备实名营收、清晰定价与可复制切口的产品将优先收录。",
    productNameLabel: "产品名称",
    productNamePlaceholder: "例如：SnapInvoice",
    productUrlLabel: "产品官网 URL",
    productUrlPlaceholder: "https://yourproduct.com",
    taglineLabel: "一句话定位与解决痛点",
    taglinePlaceholder: "面向谁、解决什么具体痛点？（8–280 字）",
    metricsProofLabel: "MRR / 营收或增长数据证明（选填）",
    metricsProofPlaceholder:
      "例如：Stripe 验证 $4.2k MRR、1,200 付费用户，或附 TrustMRR / App Store 链接",
    contactEmailLabel: "创始人联系邮箱",
    contactEmailPlaceholder: "founder@yourproduct.com",
    badgeBoxBadge: "24h 免费极速通道 · Dofollow 外链",
    badgeBoxTitle: "挂上官方徽章，免费免排队优先审核",
    badgeBoxDesc:
      "在你的产品官网页脚或发布页嵌入下方轻量 SVG 徽章，审核通过后享 24 小时优先评测 + 永久 Dofollow 外链展示位。",
    badgeThemeDark: "深色",
    badgeThemeLight: "浅色",
    badgeTabHtml: "HTML 代码",
    badgeTabMarkdown: "Markdown",
    badgeCopyBtn: "复制徽章代码",
    badgeCopiedBtn: "已复制！",
    badgeUrlLabel: "放置徽章的页面 URL（选填）",
    badgeUrlPlaceholder: "https://yourproduct.com（填写已挂徽章的页面地址）",
    badgeUrlHint:
      "选填：留空走常规免费排期；填写已挂徽章页面链接即可解锁 24h 极速审核通道。",
    submitBtn: "免费提交产品",
    submittingBtn: "提交中…",
    privacyNote: "邮箱仅用于编辑部收录跟进，绝不公开展示或向第三方出售。",
    successTitle: "已收到你的产品提交！",
    successDesc: "感谢自荐，你的产品已进入四语种商业信号编辑部候选队列。",
    successFastTrackTag: "已进入 24h 徽章极速审核通道",
    successBadgePrompt:
      "想加速过审并拿 Dofollow 外链？现在就把轻量徽章贴到官网页脚：",
    successShareXCta: "在 X 上同步宣传这次提交 ↗",
    submitAnotherBtn: "继续提交其他产品",
    errName: "请填写有效的产品名称（2–120 字）。",
    errUrl: "请填写合法的公网 https:// 或 http:// 产品官网地址。",
    errTagline: "请填写 8–280 字的一句话定位描述。",
    errEmail: "请填写有效的联系邮箱地址。",
    errBadgeUrl: "请填写合法的公网 https:// 或 http:// 徽章所在页面地址。",
    errRateLimited: "当前网络提交过于频繁，请 10 分钟后再试。",
    errTurnstile: "请先完成人机校验后重新提交。",
    errLocalDemo:
      "当前为本地离线预览模式（未连接 D1 数据库），部署至 Cloudflare Workers 后自动生效。",
    errGeneric: "提交暂时失败，请稍后重试。",
  },
  featured: {
    cardBadge: "极速评测与置顶位",
    cardTitle: "Featured 极速评测与原生置顶推荐",
    cardSubtitle:
      "无需排队，48 小时内完成四语种（英/简/繁/日）商业三要素深度拆解，并获得原生 Sponsored 推荐曝光。",
    priceTag: "明码标价赞助位 · 每周限量席位",
    perks: [
      "48 小时极速出具英/简/繁/日四语种商业三要素深度拆解卡片。",
      "首页与归档页原生 Featured 推荐曝光（标注清晰 Sponsored 标识）。",
      "同步收录至每日 23:30 PT 邮件早报，直达高意向独立开发者订阅者。",
      "生成永久独立 SEO 详情页与 Markdown Twin，助力 Google 与 AI 搜索引擎收录。",
    ],
    checkoutCta: "预约 Featured 置顶位 →",
    checkoutNote:
      "安全跳转外部支付页（Creem / Lemon Squeezy）完成预约，支付后 24 小时内由编辑部通过邮件对接上线。",
    fallbackCta: "咨询 Featured 合作档期",
    fallbackNote:
      "自助支付通道即将开放，点击上方按钮留下你的产品官网与期望上线日期，编辑部将在 24 小时内联系你。",
    disclosureLabel: "所有付费推荐均严格遵守合规规范，清晰标注 Sponsored 标识。",
  },
  guidelinesHeading: "编辑部收录参考标准",
  guidelines: [
    "已上线的真实可用产品，拥有公开官网与清晰的定价/变现模式。",
    "解决细分人群真实刚需（开发者、电商卖家、创作者或中小企业），拒绝空洞套壳。",
    "附带可核验的增长数据（Stripe/Polar MRR、付费用户数或真实榜单表现）可大幅提升入选率。",
  ],
  communityHeading: "近期社区精选收录",
  communitySubnote: "由独立开发者自荐并通过编辑部审核的全球出海产品。",
  communityFeaturedTag: "精选推荐",
  communityVerifiedBadgeTag: "徽章互换伙伴",
  communityVisitCta: "访问官网 ↗",
  aboutCta: "← 查看评分筛选标准",
  exploreCta: "浏览今日最新商业信号 →",
};

const ZH_TW_SUBMIT: SubmitDocCopy = {
  seoTitle: "提交你的產品 / 預約 Featured 極速評測置頂 | AI Founder Radar",
  description:
    "免費向 AI Founder Radar 四語系編輯部自薦你的獨立開發產品、Micro-SaaS 或 AI 應用，或預約 Featured 極速評測與置頂推薦位。",
  breadcrumbLabel: "提交產品",
  eyebrow: "創辦人自助投稿與商業合作通道",
  h1: "讓你的出海產品精準觸及全球獨立開發者與一人公司創辦人",
  lead:
    "打造了具備真實變現潛力的 Micro-SaaS、AI 工作流程工具或細分 App？歡迎免費提交進入英、簡、繁、日四語系候選池，或選擇 Featured 極速評測與原生置頂席位。",
  form: {
    cardBadge: "免費社群自薦",
    cardTitle: "免費提交產品（編輯部候選池）",
    cardDesc:
      "每週由編輯部與 AI 商業透鏡統一審核。具備實名營收、清晰定價與可複製切角的產品將優先收錄。",
    productNameLabel: "產品名稱",
    productNamePlaceholder: "例如：SnapInvoice",
    productUrlLabel: "產品官網 URL",
    productUrlPlaceholder: "https://yourproduct.com",
    taglineLabel: "一句話定位與解決痛點",
    taglinePlaceholder: "服務誰、解決什麼具體痛點？（8–280 字）",
    metricsProofLabel: "MRR / 營收或成長數據證明（選填）",
    metricsProofPlaceholder:
      "例如：Stripe 驗證 $4.2k MRR、1,200 付費用戶，或附 TrustMRR / App Store 連結",
    contactEmailLabel: "創辦人聯絡信箱",
    contactEmailPlaceholder: "founder@yourproduct.com",
    badgeBoxBadge: "24h 免費極速通道 · Dofollow 外鏈",
    badgeBoxTitle: "掛上官方徽章，免費免排隊優先審核",
    badgeBoxDesc:
      "在你的產品官網頁尾或發佈頁嵌入下方輕量 SVG 徽章，審核通過後享 24 小時優先評測 + 永久 Dofollow 外鏈展示位。",
    badgeThemeDark: "深色",
    badgeThemeLight: "淺色",
    badgeTabHtml: "HTML 程式碼",
    badgeTabMarkdown: "Markdown",
    badgeCopyBtn: "複製徽章程式碼",
    badgeCopiedBtn: "已複製！",
    badgeUrlLabel: "放置徽章的頁面 URL（選填）",
    badgeUrlPlaceholder: "https://yourproduct.com（填寫已掛徽章的頁面網址）",
    badgeUrlHint:
      "選填：留空走常規免費排期；填寫已掛徽章頁面連結即可解鎖 24h 極速審核通道。",
    submitBtn: "免費提交產品",
    submittingBtn: "提交中…",
    privacyNote: "信箱僅用於編輯部聯繫跟進，絕不公開顯示或出售給第三方。",
    successTitle: "已收到你的產品提交！",
    successDesc: "感謝自薦，你的產品已進入四語系商業信號編輯部候選佇列。",
    successFastTrackTag: "已進入 24h 徽章極速審核通道",
    successBadgePrompt:
      "想加速過審並取得 Dofollow 外鏈？現在就把輕量徽章貼到官網頁尾：",
    successShareXCta: "在 X 上同步宣傳這次提交 ↗",
    submitAnotherBtn: "繼續提交其他產品",
    errName: "請填寫有效的產品名稱（2–120 字）。",
    errUrl: "請填寫合法的公開 https:// 或 http:// 產品官網網址。",
    errTagline: "請填寫 8–280 字的一句話定位描述。",
    errEmail: "請填寫有效的聯絡信箱地址。",
    errBadgeUrl: "請填寫合法的公開 https:// 或 http:// 徽章所在頁面網址。",
    errRateLimited: "目前網路提交過於頻繁，請 10 分鐘後再試。",
    errTurnstile: "請先完成人機驗證後再重新提交。",
    errLocalDemo:
      "目前為本機離線預覽模式（未連接 D1 資料庫），部署至 Cloudflare Workers 後自動啟用。",
    errGeneric: "提交暫時失敗，請稍後重試。",
  },
  featured: {
    cardBadge: "極速評測與置頂位",
    cardTitle: "Featured 極速評測與原生置頂推薦",
    cardSubtitle:
      "免排隊，48 小時內完成四語系（英/簡/繁/日）商業三要素深度拆解，並獲得原生 Sponsored 曝光。",
    priceTag: "透明標價贊助位 · 每週限量席位",
    perks: [
      "48 小時極速完成英/簡/繁/日四語系商業三要素深度拆解卡片。",
      "首頁與歸檔頁原生 Featured 推薦曝光（清晰標註 Sponsored 標章）。",
      "同步收錄至每日 23:30 PT 電子報，直達高意向獨立開發者訂閱者。",
      "建立永久獨立 SEO 詳情頁與 Markdown Twin，助力 Google 與 AI 搜尋收錄。",
    ],
    checkoutCta: "預約 Featured 置頂位 →",
    checkoutNote:
      "安全跳轉外部結帳頁（Creem / Lemon Squeezy）完成預約，付款後 24 小時內由編輯部透過信箱聯繫排期。",
    fallbackCta: "洽詢 Featured 合作檔期",
    fallbackNote:
      "自助結帳通道即將上線，點擊上方按鈕留下你的產品網址與期望上線日期，編輯部將於 24 小時內回覆。",
    disclosureLabel: "所有付費推薦皆嚴格遵循透明原則，清楚標示 Sponsored 標章。",
  },
  guidelinesHeading: "編輯部收錄參考標準",
  guidelines: [
    "已上線的真實可用產品，具備公開官網與明確的定價或變現機制。",
    "解決細分客群真實剛需（開發者、電商賣家、創作者或中小企業），不收錄空洞套殼。",
    "提供可核驗的成長數據（Stripe/Polar MRR、付費用戶數或暢銷榜表現）可大幅提高入選率。",
  ],
  communityHeading: "近期社群精選收錄",
  communitySubnote: "由獨立開發者自薦並通過編輯部審核的全球出海產品。",
  communityFeaturedTag: "精選推薦",
  communityVerifiedBadgeTag: "徽章互換夥伴",
  communityVisitCta: "造訪官網 ↗",
  aboutCta: "← 檢視評分篩選標準",
  exploreCta: "瀏覽今日最新商業信號 →",
};

const JA_SUBMIT: SubmitDocCopy = {
  seoTitle: "プロダクト掲載申請・Featured スポンサー枠 | AI Founder Radar",
  description:
    "個人開発のMicro-SaaS、AIツール、収益化アプリをAI Founder Radarの4言語編集キューへ無料申請、または優先レビュー付きのFeatured枠をご予約いただけます。",
  breadcrumbLabel: "製品を掲載申請",
  eyebrow: "ファウンダー掲載申請＆スポンサー枠",
  h1: "あなたのプロダクトを世界の個人開発者・インディーハッカーへ届ける",
  lead:
    "実用的なMicro-SaaS、AIワークフローツール、または収益化アプリを開発されましたか？日・英・中（簡/繁）4言語の無料編集審査へ申請するか、優先Featured掲載枠をご利用いただけます。",
  form: {
    cardBadge: "無料コミュニティ審査",
    cardTitle: "無料掲載リクエスト",
    cardDesc:
      "毎週編集部とAI商業レンズが審査します。検証済みの収益データや明確な価格設計を持つプロダクトを優先します。",
    productNameLabel: "プロダクト名",
    productNamePlaceholder: "例: SnapInvoice",
    productUrlLabel: "公式サイト URL",
    productUrlPlaceholder: "https://yourproduct.com",
    taglineLabel: "一言ピッチ・解決する課題",
    taglinePlaceholder: "誰のどんな業務課題を解決しますか？（8〜280文字）",
    metricsProofLabel: "MRR・実績データ（任意）",
    metricsProofPlaceholder:
      "例: Stripe認証 $4.2k MRR、有料ユーザー1,200名、または TrustMRR / App Store URL",
    contactEmailLabel: "連絡先メールアドレス",
    contactEmailPlaceholder: "founder@yourproduct.com",
    badgeBoxBadge: "24時間無料優先審査・Dofollowリンク",
    badgeBoxTitle: "公式バッジ掲載で無料ファストトラック",
    badgeBoxDesc:
      "公式サイトのフッター等に軽量SVGバッジを設置すると、24時間以内の優先審査と採択後の恒久Dofollowバックリンクが無料解放されます。",
    badgeThemeDark: "ダーク",
    badgeThemeLight: "ライト",
    badgeTabHtml: "HTML",
    badgeTabMarkdown: "Markdown",
    badgeCopyBtn: "コードをコピー",
    badgeCopiedBtn: "コピーしました！",
    badgeUrlLabel: "バッジ設置ページの URL（任意）",
    badgeUrlPlaceholder: "https://yourproduct.com（バッジを設置したページ）",
    badgeUrlHint:
      "任意：空欄の場合は通常の週次審査、設置URLを入力すると24時間優先審査へ進みます。",
    submitBtn: "無料で掲載申請する",
    submittingBtn: "送信中…",
    privacyNote:
      "メールアドレスは審査結果のご連絡のみに使用し、公開や第三者提供は行いません。",
    successTitle: "申請を受け付けました！",
    successDesc:
      "ご投稿ありがとうございます。4言語対応の編集部審査キューへ登録されました。",
    successFastTrackTag: "24時間バッジ優先審査が有効化されました",
    successBadgePrompt:
      "優先審査とDofollowリンクをご希望の場合は、フッターにバッジを設置してください：",
    successShareXCta: "X で掲載申請をシェアする ↗",
    submitAnotherBtn: "別のプロダクトを申請する",
    errName: "有効なプロダクト名（2〜120文字）を入力してください。",
    errUrl: "公開されている https:// または http:// のURLを入力してください。",
    errTagline: "一言ピッチは8〜280文字で入力してください。",
    errEmail: "有効なメールアドレスを入力してください。",
    errBadgeUrl:
      "バッジ設置先の公開 https:// または http:// URL を入力してください。",
    errRateLimited:
      "短時間に送信が集中しています。しばらくしてから再度お試しください。",
    errTurnstile: "ボット対策認証を完了してから再度送信してください。",
    errLocalDemo:
      "ローカルオフラインプレビュー環境のためDB未接続です。Cloudflare Workers本番環境で自動有効化されます。",
    errGeneric: "一時的なエラーが発生しました。時間をおいて再度お試しください。",
  },
  featured: {
    cardBadge: "優先スポンサー掲載枠",
    cardTitle: "Featured 優先レビュー＆固定枠",
    cardSubtitle:
      "待機列をスキップし、48時間以内に4言語（日・英・簡・繁）での商業3要素レビューとSponsored枠への掲載を保証します。",
    priceTag: "明朗価格のスポンサー枠・週次枠数限定",
    perks: [
      "48時間以内に4言語対応のビジネス3要素（概要・収益モデル・再現戦略）を作成。",
      "トップページおよびアーカイブで明確な Sponsored 表記付きのネイティブ露出。",
      "毎日23:30 PT配信の日刊メルマガにも収録し、意欲の高い開発者へ直接リーチ。",
      "Google・AI検索向けの恒久SEO詳細ページおよびMarkdown Twinを生成。",
    ],
    checkoutCta: "Featured 枠を予約する →",
    checkoutNote:
      "外部決済ページ（Creem / Lemon Squeezy）へ安全に遷移します。決済完了後24時間以内に編集部よりメールでご連絡します。",
    fallbackCta: "Featured 掲載について問い合わせる",
    fallbackNote:
      "オンライン決済リンクを準備中です。上のボタンより製品URLと希望掲載日をお知らせください。",
    disclosureLabel: "すべての有料掲載には明確な Sponsored バッジを表示します。",
  },
  guidelinesHeading: "編集部レビュー基準",
  guidelines: [
    "公開済みで利用可能なランディングページと明確な課金・収益モデルがあること。",
    "個人開発者・SMB・クリエイターの具体的な実務課題を解決していること。",
    "検証可能な売上指標（Stripe/Polar MRR、有料ユーザー数、ランキング実績）があると採択率が大幅に高まります。",
  ],
  communityHeading: "最近掲載されたコミュニティ製品",
  communitySubnote:
    "ファウンダーから申請され編集部審査を通過した注目プロダクト一覧です。",
  communityFeaturedTag: "注目",
  communityVerifiedBadgeTag: "バッジ掲載パートナー",
  communityVisitCta: "公式サイトを見る ↗",
  aboutCta: "← 採点・審査基準を読む",
  exploreCta: "本日の最新シグナルを見る →",
};

const ABOUT_DOCS: Record<Locale, AboutDocCopy> = {
  en: EN_ABOUT,
  zh: ZH_ABOUT,
  "zh-TW": ZH_TW_ABOUT,
  ja: JA_ABOUT,
};

const PRIVACY_DOCS: Record<Locale, PrivacyDocCopy> = {
  en: EN_PRIVACY,
  zh: ZH_PRIVACY,
  "zh-TW": ZH_TW_PRIVACY,
  ja: JA_PRIVACY,
};

const SUBMIT_DOCS: Record<Locale, SubmitDocCopy> = {
  en: EN_SUBMIT,
  zh: ZH_SUBMIT,
  "zh-TW": ZH_TW_SUBMIT,
  ja: JA_SUBMIT,
};

export function getAboutDocCopy(locale: Locale): AboutDocCopy {
  return ABOUT_DOCS[locale] ?? EN_ABOUT;
}

export function getPrivacyDocCopy(locale: Locale): PrivacyDocCopy {
  return PRIVACY_DOCS[locale] ?? EN_PRIVACY;
}

export function getSubmitDocCopy(locale: Locale): SubmitDocCopy {
  return SUBMIT_DOCS[locale] ?? EN_SUBMIT;
}
