import type { Locale } from "@/i18n/config";
import type { SidebarAndNewsletterSlice } from "./types";

export const SIDEBAR_AND_NEWSLETTER_COPY: Record<
  Locale,
  SidebarAndNewsletterSlice
> = {
  en: {
    sidebar: {
      top3Title: "🏆 Today's Top 3 Signals",
      top3Locate: "Jump to card",
      weeklyRevenueTitle: "💵 Verified Revenue Leaders",
      weeklyRevenueBadge: "Archive",
      weeklyRevenueCta: "Explore Full Weekly Revenue Report →",
      toolboxTitle: "Zero-Cost Indie Stack",
      toolboxBadge: "Generous Free Tier",
      tools: [
        {
          name: "Supabase",
          tagline: "Open-source Postgres + 50k MAU Auth out of the box",
          category: "Database & Auth",
          freeTierNote: "500MB Free DB",
          url: "https://supabase.com?utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack",
        },
        {
          name: "Cloudflare",
          tagline: "At-cost domains, global edge CDN & zero-egress R2",
          category: "DNS & Edge",
          freeTierNote: "Free Forever CDN",
          url: "https://www.cloudflare.com?utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack",
        },
        {
          name: "Creem / Lemon Squeezy",
          tagline: "Merchant of Record for global SaaS subscriptions & tax",
          category: "Global Payments",
          freeTierNote: "$0/mo + Per-Tx",
          url: "https://www.creem.io?utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack",
        },
        {
          name: "PostHog",
          tagline: "Product analytics, funnels & session replay for builders",
          category: "Growth Analytics",
          freeTierNote: "1M Events/mo Free",
          url: "https://posthog.com?utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack",
        },
        {
          name: "Resend",
          tagline: "Transactional & daily digest emails built with React",
          category: "Email API",
          freeTierNote: "3,000 Emails/mo",
          url: "https://resend.com?utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack",
        },
      ],
      newsletterTitle: "5-Minute Daily Indie Digest",
      newsletterDesc:
        "Get the top 5 verified Micro-SaaS launches & MRR breakdowns right after each daily 23:30 PT sync.",
      newsletterWeeklyTitle: "Weekly Verified $MRR Digest",
      newsletterWeeklyDesc:
        "Every Monday: verified Micro-SaaS MRR leaderboard & top solo teardowns. 1 email/week, zero noise.",
      newsletterWeeklyLabel: "Weekly MRR",
      newsletterWeeklyBadge: "Best",
      newsletterDailyLabel: "Daily Top 5",
      newsletterSuccess: "✓ Subscribed! You're on the founder digest list.",
      newsletterCheckInbox:
        "📬 Almost there! Click the confirmation link sent to your inbox to activate your daily digest.",
      newsletterPendingMailer:
        "✓ You're on the early-access list! We'll send a verification email as soon as daily mail delivery opens — follow via RSS right now for zero delay.",
      newsletterRssCta: "Subscribe via RSS Feed ↗",
      newsletterAlready: "✓ This email is already subscribed to the daily digest.",
      newsletterSubmitting: "Saving...",
      newsletterRateLimited:
        "Too many attempts from your network. Please wait 10 minutes and try again.",
      newsletterError: "Subscription failed. Please check your email and retry.",
      newsletterLocalDemo:
        "Local demo mode: configure a Cloudflare D1 binding to save subscriptions.",
      newsletterCta: "Subscribe",
    },
  },
  zh: {
    sidebar: {
      top3Title: "🏆 当日高分商机 Top 3",
      top3Locate: "点击定位",
      weeklyRevenueTitle: "💵 近期验证营收风向标",
      weeklyRevenueBadge: "跨期精选",
      weeklyRevenueCta: "查看本周完整真实收入榜 →",
      toolboxTitle: "出海建站零成本工具箱",
      toolboxBadge: "精选免费层",
      tools: [
        {
          name: "Supabase",
          tagline: "开源 PostgreSQL 数据库 + 免费 5万月活登录",
          category: "数据库 & Auth",
          freeTierNote: "500MB 免费库",
          url: "https://supabase.com?utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack",
        },
        {
          name: "Cloudflare",
          tagline: "成本价域名注册 + 全球免费 CDN 与防刷保护",
          category: "域名 & 安全",
          freeTierNote: "永久免费 CDN",
          url: "https://www.cloudflare.com?utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack",
        },
        {
          name: "Creem / Lemon Squeezy",
          tagline: "免海外公司门槛，个人也能收全球美元订阅",
          category: "出海收款",
          freeTierNote: "0 月费按单抽成",
          url: "https://www.creem.io?utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack",
        },
        {
          name: "PostHog",
          tagline: "流量统计 + 点击事件漏斗 + 免费用户录屏回放",
          category: "增长分析",
          freeTierNote: "100万事件/月免费",
          url: "https://posthog.com?utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack",
        },
        {
          name: "Resend",
          tagline: "用 React 组件发送高颜值注册验证与每日日报邮件",
          category: "邮件服务",
          freeTierNote: "3,000封/月免费",
          url: "https://resend.com?utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack",
        },
      ],
      newsletterTitle: "订阅每日 5 分钟出海搞钱日报",
      newsletterDesc:
        "每天美西 23:30（北京时间 14:30/15:30）收官更新后，推送当日完整 Top 5 海外新产品与 MRR 案例。",
      newsletterWeeklyTitle: "订阅每周已验证 $MRR 营收周榜",
      newsletterWeeklyDesc:
        "每周一精选：全网已验证 $MRR 榜单与高分深度商业拆解，一周一封零打扰。",
      newsletterWeeklyLabel: "每周营收榜",
      newsletterWeeklyBadge: "推荐",
      newsletterDailyLabel: "每日早报",
      newsletterSuccess: "✓ 订阅成功！你的邮箱已加入精选推送名单。",
      newsletterCheckInbox:
        "📬 请前往邮箱点击确认链接完成激活（未确认前不会向你发送日报）。",
      newsletterPendingMailer:
        "✓ 已加入邮件日报优先候补名单！正式发信开通时将向你发送确认邮件，当前推荐直接订阅 RSS 零延迟获取更新。",
      newsletterRssCta: "立即通过 RSS 订阅 ↗",
      newsletterAlready: "✓ 该邮箱已在每日日报订阅名单中。",
      newsletterSubmitting: "提交中...",
      newsletterRateLimited: "当前网络提交过于频繁，请等待 10 分钟后再试。",
      newsletterError: "订阅失败，请检查邮箱格式或稍后重试。",
      newsletterLocalDemo:
        "当前为本地样本演示模式，请先配置 Cloudflare D1 绑定后启用订阅存库。",
      newsletterCta: "免费订阅",
    },
  },
  "zh-TW": {
    sidebar: {
      top3Title: "🏆 當日高分商機 Top 3",
      top3Locate: "點擊定位",
      weeklyRevenueTitle: "💵 近期驗證營收風向標",
      weeklyRevenueBadge: "跨期精選",
      weeklyRevenueCta: "查看本週完整真實收入榜 →",
      toolboxTitle: "獨立開發零成本工具箱",
      toolboxBadge: "精選免費方案",
      tools: [
        {
          name: "Supabase",
          tagline: "開源 PostgreSQL 資料庫 + 免費 5 萬月活登入驗證",
          category: "資料庫 & Auth",
          freeTierNote: "500MB 免費額度",
          url: "https://supabase.com?utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack",
        },
        {
          name: "Cloudflare",
          tagline: "成本價網域註冊 + 全球免費 CDN 與防刷保護",
          category: "網域 & 安全",
          freeTierNote: "永久免費 CDN",
          url: "https://www.cloudflare.com?utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack",
        },
        {
          name: "Creem / Lemon Squeezy",
          tagline: "免設海外公司門檻，個人也能收全球美元訂閱",
          category: "跨境收款",
          freeTierNote: "0 月費按單抽成",
          url: "https://www.creem.io?utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack",
        },
        {
          name: "PostHog",
          tagline: "流量統計 + 點擊事件漏斗 + 免費使用者錄影回放",
          category: "成長分析",
          freeTierNote: "100 萬事件/月免費",
          url: "https://posthog.com?utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack",
        },
        {
          name: "Resend",
          tagline: "用 React 元件發送高質感註冊驗證與每日電子報信件",
          category: "郵件服務",
          freeTierNote: "3,000 封/月免費",
          url: "https://resend.com?utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack",
        },
      ],
      newsletterTitle: "訂閱每日 5 分鐘出海變現日報",
      newsletterDesc:
        "每天美西 23:30（台北時間 14:30/15:30）收官更新後，推送當日完整 Top 5 海外新產品與 MRR 案例。",
      newsletterWeeklyTitle: "訂閱每週已驗證 $MRR 營收週榜",
      newsletterWeeklyDesc:
        "每週一精選：全網已驗證 $MRR 榜單與高分深度商業拆解，一週一封零打擾。",
      newsletterWeeklyLabel: "每週營收榜",
      newsletterWeeklyBadge: "推薦",
      newsletterDailyLabel: "每日早報",
      newsletterSuccess: "✓ 訂閱成功！你的信箱已加入精選推送名單。",
      newsletterCheckInbox:
        "📬 請前往信箱點擊確認連結完成啟用（未確認前不會向你發送電子報）。",
      newsletterPendingMailer:
        "✓ 已加入電子報優先候補名單！正式發信開通時將寄送確認信，目前推薦直接訂閱 RSS 零延遲接收更新。",
      newsletterRssCta: "立即透過 RSS 訂閱 ↗",
      newsletterAlready: "✓ 此信箱已在每日電子報訂閱名單中。",
      newsletterSubmitting: "送出中...",
      newsletterRateLimited: "目前網路送出過於頻繁，請等待 10 分鐘後再試。",
      newsletterError: "訂閱失敗，請檢查信箱格式或稍後再試。",
      newsletterLocalDemo:
        "目前為本機樣本展示模式，請先設定 Cloudflare D1 綁定後啟用訂閱。",
      newsletterCta: "免費訂閱",
    },
  },
  ja: {
    sidebar: {
      top3Title: "🏆 本日の高スコア Top 3",
      top3Locate: "クリックで移動",
      weeklyRevenueTitle: "💵 検証済み収益リーダー事例",
      weeklyRevenueBadge: "横断注目",
      weeklyRevenueCta: "週間実収益ランキング全件を見る →",
      toolboxTitle: "個人開発ゼロコストツール箱",
      toolboxBadge: "無料枠あり",
      tools: [
        {
          name: "Supabase",
          tagline: "オープンソース PostgreSQL + 月間5万MAUまで認証無料",
          category: "DB & 認証",
          freeTierNote: "500MB 無料枠",
          url: "https://supabase.com?utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack",
        },
        {
          name: "Cloudflare",
          tagline: "原価ドメイン取得 + 無料グローバルCDN＆DDoS保護",
          category: "ドメイン & CDN",
          freeTierNote: "永久無料 CDN",
          url: "https://www.cloudflare.com?utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack",
        },
        {
          name: "Creem / Lemon Squeezy",
          tagline: "海外法人不要で世界中のドル建てサブスク決済を導入",
          category: "グローバル決済",
          freeTierNote: "月額$0・成果報酬",
          url: "https://www.creem.io?utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack",
        },
        {
          name: "PostHog",
          tagline: "アクセス解析・ファネル分析・ユーザー行動録画を一体化",
          category: "グロース分析",
          freeTierNote: "月100万イベント無料",
          url: "https://posthog.com?utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack",
        },
        {
          name: "Resend",
          tagline: "Reactコンポーネントで美しい認証メールや日刊メルマガ配信",
          category: "メール配信API",
          freeTierNote: "月3,000通まで無料",
          url: "https://resend.com?utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack",
        },
      ],
      newsletterTitle: "毎日5分の海外個人開発メルマガ",
      newsletterDesc:
        "毎日 23:30 PT（日本時間 15:30/16:30）の全量更新後に、厳選された海外Micro-SaaS事例＆MRRデータを5件お届けします。",
      newsletterWeeklyTitle: "週次リアルMRR収益まとめ",
      newsletterWeeklyDesc:
        "毎週月曜配信：検証済みリアルMRRランキング＆個人開発ケース厳選。週1通・ノイズなし。",
      newsletterWeeklyLabel: "週次MRR",
      newsletterWeeklyBadge: "おすすめ",
      newsletterDailyLabel: "毎日Top 5",
      newsletterSuccess: "✓ 購読登録が完了しました！配信リストに追加されました。",
      newsletterCheckInbox:
        "📬 確認メールを送信しました。受信トレイ内の確認リンクをクリックして配信を有効化してください。",
      newsletterPendingMailer:
        "✓ 先行配信リストに登録しました！メール配信開始時に確認リンクをお送りします。今すぐ受け取るには RSS フィードをご活用ください。",
      newsletterRssCta: "RSS フィードで今すぐ購読 ↗",
      newsletterAlready: "✓ このメールアドレスはすでに購読登録済みです。",
      newsletterSubmitting: "送信中...",
      newsletterRateLimited:
        "短時間にリクエストが集中しています。10分ほど待ってから再度お試しください。",
      newsletterError:
        "登録に失敗しました。メールアドレスをご確認の上、再試行してください。",
      newsletterLocalDemo:
        "ローカルデモモードです。Cloudflare D1 バインディングを設定すると購読保存が有効になります。",
      newsletterCta: "無料購読",
    },
  },
};
