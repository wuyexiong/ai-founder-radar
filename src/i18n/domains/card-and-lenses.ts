import type { Locale } from "@/i18n/config";
import type { SignalCategory } from "@/types/signal";
import type { CardAndLensesSlice, CardLensLabels, Dictionary } from "./types";

export const CARD_AND_LENSES_COPY: Record<Locale, CardAndLensesSlice> = {
  en: {
    card: {
      categories: {
        revenue: "Revenue Case",
        launch: "New Launch",
        pain_point: "Pain Point",
        ai_trend: "AI & OSS",
      },
      scoreTooltip: "AI Commercial Signal Score (1–10)",
      topPickTooltip: (score) =>
        `Top Pick (${score}/10) — High-signal commercial benchmark`,
      whatItIs: "📌 What it is:",
      monetization: "💵 Monetization:",
      playbook: "💡 Indie Playbook:",
      lensByCategory: {
        revenue: {
          whatItIs: "📌 What it is:",
          monetization: "💵 Revenue:",
          playbook: "💡 Playbook:",
        },
        launch: {
          whatItIs: "📌 What it is:",
          monetization: "💵 Pricing:",
          playbook: "💡 Playbook:",
        },
        pain_point: {
          whatItIs: "😤 Buyer pain:",
          monetization: "🔥 Demand:",
          playbook: "🎯 MVP wedge:",
        },
        ai_trend: {
          whatItIs: "🧩 What it does:",
          monetization: "⚖️ Traction:",
          playbook: "🛠️ Wedge:",
        },
      },
      copyBrief: "Copy",
      copiedBrief: "Copied",
      copyBriefTooltip: "Copy 3-point brief & permanent share link",
      shareX: "Share to X",
      shareXTooltip: "Open X Share Studio (16:9 card PNG + anti-throttle templates)",
      shareLinkLabel: "🔗 Signal & Source:",
      filterByTag: (tag) => `Filter current list by ${tag}`,
      saved: "Saved",
      save: "Save",
      viewSource: "Source",
      visitProduct: "Website",
      readDetail: "Full Breakdown",
      archivedFrom: (date) => `Saved from ${date}`,
    },
    signalDetail: {
      breadcrumbDaily: (date) => `${date} Briefing`,
      breadcrumbSignal: "Signal Analysis",
      backToIssue: (date) => `← Back to ${date} Briefing`,
      visitProductCta: "Visit Product Website",
      viewOriginalCta: "Read Original Post",
      copyShareCta: "Copy Brief & Link",
      shareXCta: "Share on X",
      factSheetHeading: "Structured Commercial Fact Sheet & Niche Benchmark",
      factColDimension: "Dimension",
      factColValue: "Verified Breakdown & Corpus Benchmark",
      markdownTwinLabel: "Markdown (.md)",
      faqHeading: "Commercial Viability & Indie Replication FAQ",
      relatedHeading: "Related High-Signal Cases",
      relatedSubnote:
        "Cross-referenced from the AI Founder Radar archive by niche & monetization model",
    },
  },
  zh: {
    card: {
      categories: {
        revenue: "搞钱实战",
        launch: "新品首发",
        pain_point: "痛点许愿",
        ai_trend: "AI 与开源",
      },
      scoreTooltip: "AI 商业参考价值评分",
      topPickTooltip: (score) =>
        `今日必读精选（${score}/10）· 高含金量商业样本`,
      whatItIs: "📌 是什么：",
      monetization: "💵 怎么赚：",
      playbook: "💡 抄作业：",
      lensByCategory: {
        revenue: {
          whatItIs: "📌 是什么：",
          monetization: "💵 怎么赚：",
          playbook: "💡 抄作业：",
        },
        launch: {
          whatItIs: "📌 是什么：",
          monetization: "💵 商业化：",
          playbook: "💡 抄作业：",
        },
        pain_point: {
          whatItIs: "😤 谁在痛：",
          monetization: "🔥 付费点：",
          playbook: "🎯 破局点：",
        },
        ai_trend: {
          whatItIs: "🧩 是什么：",
          monetization: "⚖️ 商业面：",
          playbook: "🛠️ 切入点：",
        },
      },
      copyBrief: "复制",
      copiedBrief: "已复制",
      copyBriefTooltip: "一键复制三要素摘要与独立详情链接",
      shareX: "分享到 X",
      shareXTooltip: "打开 X 分享工作台（16:9 信息卡片图 + 防限流双楼模板）",
      shareLinkLabel: "🔗 详情与原帖：",
      filterByTag: (tag) => `按 ${tag} 筛选本页信号`,
      saved: "已收藏",
      save: "收藏",
      viewSource: "看原帖",
      visitProduct: "直达官网",
      readDetail: "查看拆解详情",
      archivedFrom: (date) => `收藏自 ${date}`,
    },
    signalDetail: {
      breadcrumbDaily: (date) => `${date} 日报`,
      breadcrumbSignal: "信号拆解详情",
      backToIssue: (date) => `← 返回 ${date} 当期日报`,
      visitProductCta: "直达产品官网",
      viewOriginalCta: "查看一手原帖",
      copyShareCta: "复制三要素与链接",
      shareXCta: "分享到 X",
      factSheetHeading: "结构化商业档案与赛道分位基准",
      factColDimension: "商业分析维度",
      factColValue: "核验结构与站内赛道水位",
      markdownTwinLabel: "Markdown (.md)",
      faqHeading: "商业模式与抄作业拆解问答（FAQ）",
      relatedHeading: "同赛道延伸高分案例",
      relatedSubnote: "按相同商业赛道与变现切口交叉匹配的历史精选信号",
    },
  },
  "zh-TW": {
    card: {
      categories: {
        revenue: "搞錢實戰",
        launch: "新品首發",
        pain_point: "痛點許願",
        ai_trend: "AI 與開源",
      },
      scoreTooltip: "AI 商業參考價值評分",
      topPickTooltip: (score) =>
        `今日必讀精選（${score}/10）· 高含金量商業樣本`,
      whatItIs: "📌 是什麼：",
      monetization: "💵 怎麼賺：",
      playbook: "💡 抄作業：",
      lensByCategory: {
        revenue: {
          whatItIs: "📌 是什麼：",
          monetization: "💵 怎麼賺：",
          playbook: "💡 抄作業：",
        },
        launch: {
          whatItIs: "📌 是什麼：",
          monetization: "💵 商業化：",
          playbook: "💡 抄作業：",
        },
        pain_point: {
          whatItIs: "😤 誰在痛：",
          monetization: "🔥 付費點：",
          playbook: "🎯 破局點：",
        },
        ai_trend: {
          whatItIs: "🧩 是什麼：",
          monetization: "⚖️ 商業面：",
          playbook: "🛠️ 切入點：",
        },
      },
      copyBrief: "複製",
      copiedBrief: "已複製",
      copyBriefTooltip: "一鍵複製三要素摘要與獨立詳情連結",
      shareX: "分享到 X",
      shareXTooltip: "開啟 X 分享工作台（16:9 資訊卡片圖 + 防限流雙樓模板）",
      shareLinkLabel: "🔗 詳情與原帖：",
      filterByTag: (tag) => `按 ${tag} 篩選本頁信號`,
      saved: "已收藏",
      save: "收藏",
      viewSource: "看原帖",
      visitProduct: "直達官網",
      readDetail: "檢視拆解詳情",
      archivedFrom: (date) => `收藏自 ${date}`,
    },
    signalDetail: {
      breadcrumbDaily: (date) => `${date} 日報`,
      breadcrumbSignal: "信號拆解詳情",
      backToIssue: (date) => `← 返回 ${date} 當期日報`,
      visitProductCta: "直達產品官網",
      viewOriginalCta: "檢視一手原帖",
      copyShareCta: "複製三要素與連結",
      shareXCta: "分享到 X",
      factSheetHeading: "結構化商業檔案與賽道分位基準",
      factColDimension: "商業分析維度",
      factColValue: "核驗結構與站內賽道表現",
      markdownTwinLabel: "Markdown (.md)",
      faqHeading: "商業模式與實戰拆解問答（FAQ）",
      relatedHeading: "同賽道延伸高分案例",
      relatedSubnote: "按相同商業賽道與變現切角交叉匹配的歷史精選信號",
    },
  },
  ja: {
    card: {
      categories: {
        revenue: "収益事例",
        launch: "新着ローンチ",
        pain_point: "課題・ニーズ",
        ai_trend: "AI・OSS",
      },
      scoreTooltip: "AI ビジネス参考スコア (1〜10)",
      topPickTooltip: (score) =>
        `必読厳選シグナル (${score}/10) · 高再現性ビジネス事例`,
      whatItIs: "📌 概要：",
      monetization: "💵 収益モデル：",
      playbook: "💡 個人開発のヒント：",
      lensByCategory: {
        revenue: {
          whatItIs: "📌 製品概要：",
          monetization: "💵 収益構造：",
          playbook: "💡 再現戦略：",
        },
        launch: {
          whatItIs: "📌 製品概要：",
          monetization: "💵 課金設計：",
          playbook: "💡 再現戦略：",
        },
        pain_point: {
          whatItIs: "😤 課題背景：",
          monetization: "🔥 需要強度：",
          playbook: "🎯 参入余地：",
        },
        ai_trend: {
          whatItIs: "🧩 技術概要：",
          monetization: "⚖️ 商用価値：",
          playbook: "🛠️ 活用戦略：",
        },
      },
      copyBrief: "コピー",
      copiedBrief: "コピー済",
      copyBriefTooltip: "3行要約と詳細ページURLをコピー",
      shareX: "X でシェア",
      shareXTooltip:
        "X シェアスタジオを開く（16:9 カード画像 + インプレッション最適化テンプレ）",
      shareLinkLabel: "🔗 詳細・元記事：",
      filterByTag: (tag) => `${tag} でこのページを絞り込む`,
      saved: "保存済み",
      save: "保存",
      viewSource: "元記事",
      visitProduct: "公式サイト",
      readDetail: "詳細分析を見る",
      archivedFrom: (date) => `${date} の保存`,
    },
    signalDetail: {
      breadcrumbDaily: (date) => `${date} 号`,
      breadcrumbSignal: "シグナル詳細分析",
      backToIssue: (date) => `← ${date} の一覧へ戻る`,
      visitProductCta: "公式サイトを開く",
      viewOriginalCta: "一次情報（元記事）を見る",
      copyShareCta: "要約とリンクをコピー",
      shareXCta: "X でシェア",
      factSheetHeading: "構造化ビジネスファクトシート＆領域ベンチマーク",
      factColDimension: "分析項目",
      factColValue: "検証データ・領域内ポジション",
      markdownTwinLabel: "Markdown (.md)",
      faqHeading: "収益モデル＆個人開発の再現戦略 FAQ",
      relatedHeading: "関連する高スコア事例",
      relatedSubnote: "同じニッチ領域・収益モデルから抽出した厳選シグナル",
    },
  },
};

export function getCardLensLabels(
  cardDict: Dictionary["card"],
  category: SignalCategory
): CardLensLabels {
  return (
    cardDict.lensByCategory?.[category] ??
    cardDict.lensByCategory?.launch ?? {
      whatItIs: cardDict.whatItIs,
      monetization: cardDict.monetization,
      playbook: cardDict.playbook,
    }
  );
}
