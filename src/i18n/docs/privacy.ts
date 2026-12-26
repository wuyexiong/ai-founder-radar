import type { Locale } from "@/i18n/config";
import type { PrivacyDocCopy } from "./types";

export const PRIVACY_DOCS: Record<Locale, PrivacyDocCopy> = {
  en: {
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
  },
  zh: {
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
  },
  "zh-TW": {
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
  },
  ja: {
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
  },
};

export function getPrivacyDocCopy(locale: Locale): PrivacyDocCopy {
  return PRIVACY_DOCS[locale] ?? PRIVACY_DOCS.en;
}
