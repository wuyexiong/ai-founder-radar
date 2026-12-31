import type { Locale } from "@/i18n/config";
import type { SubmitDocCopy } from "./types";

export const SUBMIT_DOCS: Record<Locale, SubmitDocCopy> = {
  en: {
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
      subscribeWeeklyLabel:
        "Also subscribe to the Weekly Verified MRR Report (Mondays, 1 email/week)",
      subscribeWeeklyHint:
        "Get Top 20 verified Micro-SaaS MRR & valuation multiples every Monday. Double opt-in, unsubscribe anytime.",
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
      successNewsletterConfirm:
        "We also sent a confirmation link to your inbox to activate your Weekly MRR Report subscription.",
      successNewsletterWaitlist:
        "You're also on our Weekly MRR Report early-access list — we'll send a confirmation link once mail delivery opens.",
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
      turnstileInteractiveHint:
        "Complete the verification checkbox below before submitting.",
      turnstileRetryBtn: "Reload verification",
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
  },
  zh: {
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
      subscribeWeeklyLabel: "同时订阅《每周验证营收榜》周报（每周一仅 1 封）",
      subscribeWeeklyHint:
        "每周一领 Top 20 实名 MRR 与估值倍数拆解表，需邮箱二次确认，随时一键退订。",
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
      successNewsletterConfirm:
        "📬 已同步向你的邮箱发送周报确认链接，点击即可激活每周一营收榜推送。",
      successNewsletterWaitlist:
        "📬 已同步为你登记《每周验证营收榜》优先候补名单，邮件服务开通后将发送激活链接。",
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
      turnstileInteractiveHint: "请先勾选下方人机验证框，通过后即可提交。",
      turnstileRetryBtn: "重新加载人机验证",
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
  },
  "zh-TW": {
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
      subscribeWeeklyLabel: "同時訂閱《每週驗證營收榜》週報（每週一僅 1 封）",
      subscribeWeeklyHint:
        "每週一領取 Top 20 實名 MRR 與估值倍數拆解表，需信箱二次確認，隨時一鍵退訂。",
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
      successNewsletterConfirm:
        "📬 已同步向你的信箱寄送週報確認連結，點擊即可啟用每週一營收榜推送。",
      successNewsletterWaitlist:
        "📬 已同步為你登記《每週驗證營收榜》優先候補名單，郵件服務開通後將寄送啟用連結。",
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
      turnstileInteractiveHint: "請先勾選下方人機驗證框，通過後即可提交。",
      turnstileRetryBtn: "重新載入人機驗證",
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
  },
  ja: {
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
      subscribeWeeklyLabel:
        "『週間リアルMRR収益まとめ』もあわせて購読する（毎週月曜・週1通のみ）",
      subscribeWeeklyHint:
        "毎週月曜に検証済みTop 20 MRRと売却倍率分析をお届け。ダブルオプトイン・いつでも解除可。",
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
      successNewsletterConfirm:
        "📬 週次MRRレポートの確認リンクも送信しました。メール内のリンクをクリックして配信を有効化してください。",
      successNewsletterWaitlist:
        "📬 週次MRRレポートの先行配信リストにも登録しました。配信開始時に確認リンクをお送りします。",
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
      turnstileInteractiveHint:
        "送信前に下のボット対策チェックボックスを完了してください。",
      turnstileRetryBtn: "認証を再読み込み",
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
  },
};

export function getSubmitDocCopy(locale: Locale): SubmitDocCopy {
  return SUBMIT_DOCS[locale] ?? SUBMIT_DOCS.en;
}
