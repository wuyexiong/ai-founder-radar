import type { Locale } from "@/i18n/config";
import type { BoardAndFiltersSlice } from "./types";

export const BOARD_AND_FILTERS_COPY: Record<Locale, BoardAndFiltersSlice> = {
  en: {
    overview: {
      headingSrOnly: (date) =>
        `AI Founder Radar — ${date} Global Micro-SaaS, AI & Indie Hacker Commercial Signals`,
      scannedSummary: (scanned, selected) =>
        `Scanned ${scanned} raw posts · Curated ${selected} high-signal cards`,
      estReadTime: (mins) => `~${mins} min read`,
      lastUpdatedLabel: "Last updated",
      storageCloud: "● Live Edge D1",
      storageLocal: "● Local Demo Mode (Configure .env.local for Cloud DB)",
      editorialPrefix: "Daily Pulse: ",
    },
    tabs: {
      top: "Top Picks",
      all: "All Signals",
      revenue: "Revenue & MRR",
      launch: "Launches",
      pain_point: "Pain Points",
      ai_trend: "AI & OSS",
    },
    filters: {
      sourcesLabel: "Sources",
      allSources: "All",
      crossTabHint: (count) =>
        `0 in current tab — click to switch to All Signals (${count})`,
      filterPlatform: (name) => `Filter by ${name}`,
      clearFilters: "Reset",
      anglesLabel: "Angles",
      collapseAngles: "Show less",
      expandAngles: (more) => `+${more} more`,
      emptySaved:
        "No saved signals yet. Click 'Save' on any card to bookmark product ideas.",
      emptyFiltered: "No signal cards match your active filter combination.",
      emptySearchTitle: (q) => `No signals found for "${q}"`,
      emptySearchSubmitDesc:
        "Looking up your own product or an indie tool we missed? Submit it for free editorial review.",
      emptySearchSubmitCta: "Submit a Product Free →",
      searchAlertBarPrompt: (q) =>
        `Tracking "${q}"? Get matching verified revenue signals in our Monday digest.`,
      searchAlertBarBtn: "Track keyword",
      searchAlertCloseBtn: "Hide",
      searchAlertTitle: (q) => `Track new "${q}" revenue signals`,
      searchAlertDesc: (q) =>
        `We save "${q}" as your focus topic and send Monday's verified MRR & indie launch report (1 email/week, double opt-in).`,
      searchAllScopesCta: "Search all categories & sources",
      resetAll: "Reset all filters",
      searchingArchive: "Searching full historical archive...",
      archiveMatchesHeading: (count) =>
        `📚 Historical Archive Matches (${count})`,
      archiveMatchesSubnote:
        "Matched across earlier daily issues — click any date pill to jump to that issue",
      moreTodayHeading: (count) => `📡 More Curated Signals Today (${count})`,
      moreTodaySubnote:
        "Full daily coverage beyond Top Picks (viability score 6.3–8.4) — click any card for full breakdown",
    },
    savedToolbar: {
      title: (count) =>
        `${count} Saved Signal${count === 1 ? "" : "s"} · Local Vault`,
      exportMarkdown: "Export Markdown",
      exportJson: "Export JSON Backup",
      importJson: "Import Backup",
      importSuccess: (added, totalValid) =>
        added > 0
          ? `✓ Restored ${added} new signal${added === 1 ? "" : "s"} (${totalValid} valid in backup).`
          : `✓ Backup verified (${totalValid} signals already in your vault).`,
      importError:
        "Import failed: invalid JSON format, unsafe URL, or file exceeds 2MB.",
    },
  },
  zh: {
    overview: {
      headingSrOnly: (date) =>
        `AI Founder Radar — ${date} 全球出海、Micro-SaaS 与独立开发商业信号看板`,
      scannedSummary: (scanned, selected) =>
        `已扫描 ${scanned} 条海外一手信号 · 精选 ${selected} 条商业卡片`,
      estReadTime: (mins) => `预计 ${mins} 分钟刷完`,
      lastUpdatedLabel: "最后更新",
      storageCloud: "● 云端 D1 实时库",
      storageLocal: "● 本地精选样本模式（配好 .env.local 自动切云端）",
      editorialPrefix: "今日风向速览：",
    },
    tabs: {
      top: "今日必读精选",
      all: "全部信号",
      revenue: "搞钱实战 & MRR",
      launch: "新品首发",
      pain_point: "海外痛点池",
      ai_trend: "AI 与开源",
    },
    filters: {
      sourcesLabel: "信源",
      allSources: "全部",
      crossTabHint: (count) =>
        `当前频道无该源，点击自动切至全部信号查看 ${count} 条`,
      filterPlatform: (name) => `筛选 ${name}`,
      clearFilters: "清空筛选",
      anglesLabel: "切口",
      collapseAngles: "收起切口",
      expandAngles: (more) => `+${more} 更多切口`,
      emptySaved:
        "你还没有收藏任何商机卡片，看到有启发的点子可点右下角「收藏」沉淀灵感。",
      emptyFiltered: "没有找到匹配当前交叉筛选条件的信号卡片。",
      emptySearchTitle: (q) => `暂未检索到与「${q}」相关的信号`,
      emptySearchSubmitDesc:
        "正在查找你自己的产品或尚未收录的出海工具？可免费提交自荐，过审后将生成专属四语种商业拆解页。",
      emptySearchSubmitCta: "免费提交产品收录 →",
      searchAlertBarPrompt: (q) =>
        `正在追踪「${q}」？订阅每周营收榜，优先捕获同赛道新案例。`,
      searchAlertBarBtn: "追踪该关键词",
      searchAlertCloseBtn: "收起",
      searchAlertTitle: (q) => `追踪「${q}」新营收信号`,
      searchAlertDesc: (q) =>
        `记录你对「${q}」的持续关注，每周一领实名 MRR 与估值拆解周报（1 封/周，随时退订）。`,
      searchAllScopesCta: "清空分类限制搜全库",
      resetAll: "重置全部筛选条件",
      searchingArchive: "正在跨期检索全量历史归档...",
      archiveMatchesHeading: (count) => `📚 跨期历史归档匹配（${count} 条）`,
      archiveMatchesSubnote:
        "以下卡片命中自往期历史库，点击卡片顶部日期胶囊即可直达对应归档期",
      moreTodayHeading: (count) => `📡 同日更多精选商业信号（${count} 条）`,
      moreTodaySubnote:
        "完整收录当日评分 6.3–8.4 的商业化新品、开源基建与细分痛点，点击标题可查看结构化拆解",
    },
    savedToolbar: {
      title: (count) => `本地灵感收藏夹（${count} 条）`,
      exportMarkdown: "导出 Markdown",
      exportJson: "导出 JSON 备份",
      importJson: "导入备份恢复",
      importSuccess: (added, totalValid) =>
        added > 0
          ? `✓ 导入成功：新增恢复 ${added} 条收藏（备份共 ${totalValid} 条有效记录）。`
          : `✓ 校验完成：备份中的 ${totalValid} 条记录均已在收藏夹中。`,
      importError:
        "导入失败：JSON 格式无效、包含不安全链接或文件超过 2MB 上限。",
    },
  },
  "zh-TW": {
    overview: {
      headingSrOnly: (date) =>
        `AI Founder Radar — ${date} 全球出海、Micro-SaaS 與獨立開發商業信號看板`,
      scannedSummary: (scanned, selected) =>
        `已掃描 ${scanned} 則海外一手信號 · 精選 ${selected} 則商業卡片`,
      estReadTime: (mins) => `預計 ${mins} 分鐘讀完`,
      lastUpdatedLabel: "最後更新",
      storageCloud: "● 雲端 D1 即時資料庫",
      storageLocal: "● 本機精選樣本模式（設定 .env.local 自動切換雲端）",
      editorialPrefix: "今日風向速覽：",
    },
    tabs: {
      top: "今日必讀精選",
      all: "全部信號",
      revenue: "搞錢實戰 & MRR",
      launch: "新品首發",
      pain_point: "海外痛點池",
      ai_trend: "AI 與開源",
    },
    filters: {
      sourcesLabel: "來源",
      allSources: "全部",
      crossTabHint: (count) =>
        `目前頻道無此來源，點擊自動切至全部信號查看 ${count} 則`,
      filterPlatform: (name) => `篩選 ${name}`,
      clearFilters: "清除篩選",
      anglesLabel: "切角",
      collapseAngles: "收合切角",
      expandAngles: (more) => `+${more} 更多切角`,
      emptySaved:
        "你還沒有收藏任何商機卡片，看到有啟發的點子可點擊右下角「收藏」累積靈感。",
      emptyFiltered: "找不到符合目前交叉篩選條件的信號卡片。",
      emptySearchTitle: (q) => `暫未檢索到與「${q}」相關的信號`,
      emptySearchSubmitDesc:
        "正在查找你自己的產品或尚未收錄的出海工具？可免費提交自薦，過審後將生成專屬四語種商業拆解頁。",
      emptySearchSubmitCta: "免費提交產品收錄 →",
      searchAlertBarPrompt: (q) =>
        `正在追蹤「${q}」？訂閱每週營收榜，優先捕獲同賽道新案例。`,
      searchAlertBarBtn: "追蹤此關鍵字",
      searchAlertCloseBtn: "收合",
      searchAlertTitle: (q) => `追蹤「${q}」新營收信號`,
      searchAlertDesc: (q) =>
        `記錄你對「${q}」的持續關注，每週一領取實名 MRR 與估值拆解週報（1 封/週，隨時退訂）。`,
      searchAllScopesCta: "清除分類限制搜全庫",
      resetAll: "重設所有篩選條件",
      searchingArchive: "正在跨期檢索全量歷史歸檔...",
      archiveMatchesHeading: (count) => `📚 跨期歷史歸檔匹配（${count} 則）`,
      archiveMatchesSubnote:
        "以下卡片命中自往期歷史庫，點擊卡片頂部日期膠囊即可直達對應歸檔期",
      moreTodayHeading: (count) => `📡 同日更多精選商業信號（${count} 則）`,
      moreTodaySubnote:
        "完整收錄當日評分 6.3–8.4 的商業化新品、開源基建與細分痛點，點擊標題可檢視結構化拆解",
    },
    savedToolbar: {
      title: (count) => `本機靈感收藏夾（${count} 則）`,
      exportMarkdown: "匯出 Markdown",
      exportJson: "匯出 JSON 備份",
      importJson: "匯入備份還原",
      importSuccess: (added, totalValid) =>
        added > 0
          ? `✓ 匯入成功：新增還原 ${added} 則收藏（備份共 ${totalValid} 則有效紀錄）。`
          : `✓ 驗證完成：備份中的 ${totalValid} 則紀錄皆已在收藏夾中。`,
      importError:
        "匯入失敗：JSON 格式無效、包含不安全連結或檔案超過 2MB 上限。",
    },
  },
  ja: {
    overview: {
      headingSrOnly: (date) =>
        `AI Founder Radar — ${date} 海外Micro-SaaS・AI・個人開発ビジネスシグナル一覧`,
      scannedSummary: (scanned, selected) =>
        `海外一次情報 ${scanned} 件をスキャン · ${selected} 件の厳選ビジネスカード`,
      estReadTime: (mins) => `約 ${mins} 分で読了`,
      lastUpdatedLabel: "最終更新",
      storageCloud: "● クラウド D1 稼働中",
      storageLocal: "● ローカル厳選サンプル（.env.local 設定でクラウド接続）",
      editorialPrefix: "本日のトレンド総括：",
    },
    tabs: {
      top: "本日の必読厳選",
      all: "すべて",
      revenue: "収益事例 & MRR",
      launch: "新着プロダクト",
      pain_point: "海外の課題・ニーズ",
      ai_trend: "AI・OSS",
    },
    filters: {
      sourcesLabel: "ソース",
      allSources: "すべて",
      crossTabHint: (count) =>
        `現在のタブでは0件 — クリックで「すべて（${count}件）」へ切り替え`,
      filterPlatform: (name) => `${name} で絞り込む`,
      clearFilters: "クリア",
      anglesLabel: "切り口",
      collapseAngles: "閉じる",
      expandAngles: (more) => `+${more} 件を表示`,
      emptySaved:
        "まだ保存されたカードはありません。気になったアイデアの右下「保存」からブックマークできます。",
      emptyFiltered: "現在の絞り込み条件に一致するシグナルカードが見つかりません。",
      emptySearchTitle: (q) => `「${q}」に一致するシグナルはまだ収録されていません`,
      emptySearchSubmitDesc:
        "ご自身のプロダクトや未掲載の海外個人開発ツールをお探しですか？無料で掲載審査に申請できます。",
      emptySearchSubmitCta: "プロダクトを無料申請する →",
      searchAlertBarPrompt: (q) =>
        `「${q}」を継続ウォッチしますか？週次MRRレポートで新着を優先チェック。`,
      searchAlertBarBtn: "キーワード追跡",
      searchAlertCloseBtn: "閉じる",
      searchAlertTitle: (q) => `「${q}」の新着収益シグナルを追跡`,
      searchAlertDesc: (q) =>
        `「${q}」を注目テーマとして記録し、毎週月曜の検証済みMRRまとめをお届け（週1通・いつでも解除可）。`,
      searchAllScopesCta: "カテゴリ絞り込みを解除して全件検索",
      resetAll: "すべての条件をリセット",
      searchingArchive: "全期間の過去アーカイブを横断検索中...",
      archiveMatchesHeading: (count) => `📚 過去アーカイブ横断一致（${count} 件）`,
      archiveMatchesSubnote:
        "過去号から一致したカードです。日付ピルをクリックすると該当号へ移動できます",
      moreTodayHeading: (count) => `📡 本日のその他厳選シグナル（${count} 件）`,
      moreTodaySubnote:
        "スコア 6.3〜8.4 の商用ローンチ・OSS・顧客課題も全件収録しています",
    },
    savedToolbar: {
      title: (count) => `ローカル保存ボックス（${count} 件）`,
      exportMarkdown: "Markdown 出力",
      exportJson: "JSON バックアップ",
      importJson: "バックアップ復元",
      importSuccess: (added, totalValid) =>
        added > 0
          ? `✓ インポート完了：新たに ${added} 件を復元しました（有効データ ${totalValid} 件）。`
          : `✓ 確認完了：バックアップ内の ${totalValid} 件はすべて保存済みです。`,
      importError:
        "インポート失敗：JSON形式が不正、安全でないURL、または2MB上限を超えています。",
    },
  },
};
