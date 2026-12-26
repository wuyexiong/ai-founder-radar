import type { Locale } from "@/i18n/config";
import type { NavAndLayoutSlice } from "./types";

export const NAV_AND_LAYOUT_COPY: Record<Locale, NavAndLayoutSlice> = {
  en: {
    meta: {
      siteTitle:
        "AI Founder Radar — Daily Indie Hacker MRR, Micro-SaaS Launches & Pain Points",
      siteDescription:
        "5-minute daily commercial signals from Product Hunt, Show HN, Indie Hackers, Acquire & Reddit — distilled into What It Is, Monetization, and Replicable Indie Playbooks.",
      dailyTitle: (date, topTitle, count) =>
        topTitle
          ? `${date} Indie SaaS & MRR Signals (${count ?? 0}): ${topTitle} | AI Founder Radar`
          : `${date} Daily Micro-SaaS Launches, MRR & Pain Points | AI Founder Radar`,
      dailyDescription: (date, summary, count) =>
        `${date} Briefing (${count} curated signals): ${summary}`,
    },
    header: {
      tagline: "Global Micro-SaaS & MRR Signal Radar",
      latestBadge: "Latest",
      viewDate: (date) => `View signals for ${date}`,
      jumpToDate: "Browse archive dates",
      backToLatestDate: "Jump to Latest",
      archiveCount: (count) => `${count} archived issues`,
      dailyScheduleNote: "Auto-updated daily at 23:30 PT",
      searchDesktop: "Search niches, MRR, pain points... (⌘K)",
      searchMobile: "Search niches, MRR, pain points...",
      saved: "Saved",
      toggleTheme: "Color theme",
      themeSystem: "Follow system",
      themeLight: "Light",
      themeDark: "Dark",
      switchLang: "Switch language",
      languageMenuTitle: "Language",
      navWeeklyMrr: "Weekly MRR",
      navTopics: "Topics",
      navSubmit: "Submit",
    },
    footer: {
      copyright:
        "AI Founder Radar · High-Signal Micro-SaaS, AI & Indie Hacker Revenue Intelligence · Powered by Astro 6 + Hono + Cloudflare D1",
      aboutLabel: "About & Methodology",
      privacyLabel: "Privacy Policy",
      submitLabel: "Submit Product",
      weeklyReportLabel: "Weekly Revenue Report",
      sitemapLabel: "Sitemap",
      rssLabel: "RSS Feed",
      llmsLabel: "llms.txt (AI Index)",
      githubLabel: "GitHub (MIT)",
      backToTop: "Back to top",
    },
    notFound: {
      title: "Signal Archive Not Found",
      desc: "The requested date or page does not exist in AI Founder Radar yet.",
      backHome: "Back to Latest Signals",
    },
    errorPage: {
      title: "Something went wrong",
      desc: "We couldn't load today's radar signals. Please try again in a moment.",
      retry: "Try Again",
      backHome: "Back to Home",
    },
  },
  zh: {
    meta: {
      siteTitle:
        "AI Founder Radar — 出海搞钱与产品灵感雷达 | 每日 5 分钟全球 AI & SaaS 商业信号",
      siteDescription:
        "每日自动扫描 Product Hunt、Reddit 独立开发版块、Show HN 与真实 MRR 榜单，提炼『它是什么、怎么赚钱、如何抄作业』的高信噪比中文商业卡片。",
      dailyTitle: (date, topTitle, count) =>
        topTitle
          ? `${date} 出海商业信号精选（${count ?? 0} 条）：${topTitle} | AI Founder Radar`
          : `${date} 全球 AI 与独立开发搞钱灵感日报 | AI Founder Radar`,
      dailyDescription: (date, summary, count) =>
        `${date} 精选 ${count} 条海外一手商业信号：${summary}`,
    },
    header: {
      tagline: "出海搞钱与产品灵感雷达",
      latestBadge: "最新",
      viewDate: (date) => `查看 ${date}`,
      jumpToDate: "展开历史归档日期选择",
      backToLatestDate: "回到最新一期",
      archiveCount: (count) => `共收录 ${count} 期`,
      dailyScheduleNote: "每日 14:30/15:30 自动更新（23:30 PT）",
      searchDesktop: "搜赛道、MRR、痛点... (⌘K)",
      searchMobile: "搜赛道、MRR、痛点关键词...",
      saved: "收藏",
      toggleTheme: "主题模式",
      themeSystem: "跟随电脑",
      themeLight: "浅色",
      themeDark: "深色",
      switchLang: "切换语言",
      languageMenuTitle: "语言",
      navWeeklyMrr: "营收周报",
      navTopics: "赛道库",
      navSubmit: "提交产品",
    },
    footer: {
      copyright:
        "AI Founder Radar · 专注全球出海、AI、Micro-SaaS 与独立开发真实变现信号 · Powered by Astro 6 + Hono + Cloudflare D1",
      aboutLabel: "关于与算法标准",
      privacyLabel: "隐私政策",
      submitLabel: "提交产品",
      weeklyReportLabel: "周度真实收入榜",
      sitemapLabel: "网站地图",
      rssLabel: "RSS 订阅源",
      llmsLabel: "llms.txt (AI 索引)",
      githubLabel: "GitHub 开源仓库",
      backToTop: "回到顶部",
    },
    notFound: {
      title: "未找到该期商业信号归档",
      desc: "你访问的日期归档或页面暂不存在，可以返回首页查看最新一期精选信号。",
      backHome: "返回最新一期雷达",
    },
    errorPage: {
      title: "页面加载出现异常",
      desc: "暂时无法读取商业信号数据，请点击下方按钮重试。",
      retry: "重新加载",
      backHome: "返回首页",
    },
  },
  "zh-TW": {
    meta: {
      siteTitle:
        "AI Founder Radar — 出海搞錢與產品靈感雷達 | 每日 5 分鐘全球 AI & SaaS 商業信號",
      siteDescription:
        "每日自動掃描 Product Hunt、Reddit 獨立開發版塊、Show HN 與真實 MRR 榜單，提煉『它是什麼、怎麼賺錢、如何抄作業』的高信噪比繁體商業卡片。",
      dailyTitle: (date, topTitle, count) =>
        topTitle
          ? `${date} 出海商業信號精選（${count ?? 0} 則）：${topTitle} | AI Founder Radar`
          : `${date} 全球 AI 與獨立開發變現靈感日報 | AI Founder Radar`,
      dailyDescription: (date, summary, count) =>
        `${date} 精選 ${count} 則海外一手商業信號：${summary}`,
    },
    header: {
      tagline: "出海搞錢與產品靈感雷達",
      latestBadge: "最新",
      viewDate: (date) => `查看 ${date}`,
      jumpToDate: "展開歷史歸檔日期選擇",
      backToLatestDate: "回到最新一期",
      archiveCount: (count) => `共收錄 ${count} 期`,
      dailyScheduleNote: "每日 14:30/15:30 自動更新（23:30 PT）",
      searchDesktop: "搜賽道、MRR、痛點... (⌘K)",
      searchMobile: "搜賽道、MRR、痛點關鍵字...",
      saved: "收藏",
      toggleTheme: "主題模式",
      themeSystem: "跟隨電腦",
      themeLight: "淺色",
      themeDark: "深色",
      switchLang: "切換語言",
      languageMenuTitle: "語言",
      navWeeklyMrr: "營收週報",
      navTopics: "賽道庫",
      navSubmit: "提交產品",
    },
    footer: {
      copyright:
        "AI Founder Radar · 專注全球出海、AI、Micro-SaaS 與獨立開發真實變現信號 · Powered by Astro 6 + Hono + Cloudflare D1",
      aboutLabel: "關於與演算法標準",
      privacyLabel: "隱私權政策",
      submitLabel: "提交產品",
      weeklyReportLabel: "週度真實收入榜",
      sitemapLabel: "網站地圖",
      rssLabel: "RSS 訂閱源",
      llmsLabel: "llms.txt (AI 索引)",
      githubLabel: "GitHub 開源專案",
      backToTop: "回到頂部",
    },
    notFound: {
      title: "找不到該期商業信號歸檔",
      desc: "你造訪的日期歸檔或頁面目前不存在，請返回首頁檢視最新一期精選信號。",
      backHome: "返回最新一期雷達",
    },
    errorPage: {
      title: "頁面載入發生異常",
      desc: "暫時無法讀取商業信號資料，請點擊下方按鈕重試。",
      retry: "重新載入",
      backHome: "返回首頁",
    },
  },
  ja: {
    meta: {
      siteTitle:
        "AI Founder Radar — 毎日5分で世界の個人開発・Micro-SaaS収益事例＆課題を発掘",
      siteDescription:
        "Product Hunt、Show HN、Indie Hackers、Redditから厳選した海外SaaS・AIプロダクトの最新トレンド、リアルなMRR収益データ、ユーザーの不満・ニーズを日本語で構造化要約。",
      dailyTitle: (date, topTitle, count) =>
        topTitle
          ? `${date} 海外個人開発・SaaS収益シグナル（${count ?? 0}件）：${topTitle} | AI Founder Radar`
          : `${date} 海外Micro-SaaS・MRR事例＆課題ダイジェスト | AI Founder Radar`,
      dailyDescription: (date, summary, count) =>
        `${date} 厳選ビジネスシグナル（${count}件）：${summary}`,
    },
    header: {
      tagline: "海外SaaS収益＆個人開発アイデアレーダー",
      latestBadge: "最新",
      viewDate: (date) => `${date} のシグナルを表示`,
      jumpToDate: "アーカイブ日付を選択",
      backToLatestDate: "最新号へ戻る",
      archiveCount: (count) => `全 ${count} 号`,
      dailyScheduleNote: "毎日 15:30/16:30 JST 自動更新（23:30 PT）",
      searchDesktop: "領域・MRR・課題を検索... (⌘K)",
      searchMobile: "領域・MRR・課題キーワードを検索...",
      saved: "保存済み",
      toggleTheme: "テーマ設定",
      themeSystem: "システム設定に従う",
      themeLight: "ライト",
      themeDark: "ダーク",
      switchLang: "言語を切り替え",
      languageMenuTitle: "言語",
      navWeeklyMrr: "週間MRR",
      navTopics: "領域一覧",
      navSubmit: "製品掲載",
    },
    footer: {
      copyright:
        "AI Founder Radar · 世界のMicro-SaaS・AI・個人開発のリアルな収益シグナルを厳選 · Powered by Astro 6 + Hono + Cloudflare D1",
      aboutLabel: "運営・採点基準",
      privacyLabel: "プライバシーポリシー",
      submitLabel: "製品を掲載申請",
      weeklyReportLabel: "週間実収益ランキング",
      sitemapLabel: "サイトマップ",
      rssLabel: "RSS フィード",
      llmsLabel: "llms.txt (AI 索引)",
      githubLabel: "GitHub (OSS)",
      backToTop: "トップへ戻る",
    },
    notFound: {
      title: "アーカイブが見つかりません",
      desc: "指定された日付またはページは AI Founder Radar にまだ存在しません。",
      backHome: "最新シグナルへ戻る",
    },
    errorPage: {
      title: "読み込みエラーが発生しました",
      desc: "シグナルデータの取得中に問題が発生しました。しばらくしてから再度お試しください。",
      retry: "再試行する",
      backHome: "トップへ戻る",
    },
  },
};
