import type { Locale } from "@/i18n/config";
import type { ClientSignalItem, SignalCategory } from "@/types/signal";
import type { SignalOriginInfo } from "./extractors-and-context";
import { stripShareIcons } from "./types-and-weighting";

export function buildNoLinkOriginLines(
  item: ClientSignalItem,
  locale: Locale,
  origin: SignalOriginInfo
): string[] {
  const isRepo = item.sourcePlatform === "github";

  if (locale === "en") {
    if (origin.noLinkSubjectLabel) {
      const prefix = isRepo ? "Repo:" : "Product:";
      return [
        `${prefix} ${origin.noLinkSubjectLabel} · Source: ${origin.sourceProvenance}`,
      ];
    }
    return [`Source: ${origin.sourceProvenance}`];
  }

  if (locale === "zh-TW") {
    if (origin.noLinkSubjectLabel) {
      const prefix = isRepo ? "開源專案：" : "原產品：";
      return [
        `${prefix}${origin.noLinkSubjectLabel}（來源：${origin.sourceProvenance}）`,
      ];
    }
    return [`一手來源：${origin.sourceProvenance}`];
  }

  if (locale === "ja") {
    if (origin.noLinkSubjectLabel) {
      const prefix = isRepo ? "対象リポジトリ：" : "対象プロダクト：";
      return [
        `${prefix}${origin.noLinkSubjectLabel}（出典：${origin.sourceProvenance}）`,
      ];
    }
    return [`一次情報元：${origin.sourceProvenance}`];
  }

  // zh：无任何 Emoji Icon，且不再输出冗余的「英文原题」行
  if (origin.noLinkSubjectLabel) {
    const prefix = isRepo ? "开源项目：" : "原产品：";
    return [
      `${prefix}${origin.noLinkSubjectLabel}（信源：${origin.sourceProvenance}）`,
    ];
  }
  return [`一手信源：${origin.sourceProvenance}`];
}

export function formatHookHeadline(
  locale: Locale,
  category: SignalCategory,
  title: string,
  metricsBadge: string
): string {
  const cleanTitle = stripShareIcons(title);
  const cleanBadge = stripShareIcons(metricsBadge);
  const badgeAlreadyInTitle =
    Boolean(cleanBadge) &&
    cleanTitle.toLowerCase().includes(cleanBadge.toLowerCase());

  const badgeTag =
    cleanBadge && !badgeAlreadyInTitle
      ? locale === "en"
        ? ` (${cleanBadge})`
        : ` [${cleanBadge}]`
      : "";

  if (locale === "zh") {
    switch (category) {
      case "revenue":
        return `真实变现信号${badgeTag}：${cleanTitle}`;
      case "launch":
        return `今日出海新品${badgeTag}：${cleanTitle}`;
      case "pain_point":
        return `海外高赞痛点${badgeTag}：${cleanTitle}`;
      case "ai_trend":
        return `AI / 开源风向${badgeTag}：${cleanTitle}`;
    }
  }

  if (locale === "zh-TW") {
    switch (category) {
      case "revenue":
        return `真實變現信號${badgeTag}：${cleanTitle}`;
      case "launch":
        return `今日出海新品${badgeTag}：${cleanTitle}`;
      case "pain_point":
        return `海外高讚痛點${badgeTag}：${cleanTitle}`;
      case "ai_trend":
        return `AI / 開源風向${badgeTag}：${cleanTitle}`;
    }
  }

  if (locale === "ja") {
    switch (category) {
      case "revenue":
        return `リアル収益シグナル${badgeTag}：${cleanTitle}`;
      case "launch":
        return `注目の新着プロダクト${badgeTag}：${cleanTitle}`;
      case "pain_point":
        return `海外のリアル課題${badgeTag}：${cleanTitle}`;
      case "ai_trend":
        return `AI・OSS トレンド${badgeTag}：${cleanTitle}`;
    }
  }

  // en
  switch (category) {
    case "revenue":
      return `Verified revenue signal${badgeTag}: ${cleanTitle}`;
    case "launch":
      return `Notable indie launch${badgeTag}: ${cleanTitle}`;
    case "pain_point":
      return `Validated buyer pain${badgeTag}: ${cleanTitle}`;
    case "ai_trend":
      return `AI & OSS signal${badgeTag}: ${cleanTitle}`;
  }
}

export function getEngagementPrompt(
  locale: Locale,
  category: SignalCategory
): string {
  if (locale === "zh") {
    switch (category) {
      case "revenue":
        return "你觉得这个垂直切口在中文或海外细分场景里还能怎么微创新？\n原产品官网、一手原帖与完整拆解放评论区。";
      case "launch":
        return "如果是你来做这个方向，会保留哪个核心功能、砍掉哪块？\n原产品官网与一手讨论链接放评论区。";
      case "pain_point":
        return "这种用户主动喊着要付费的痛点，你觉得值得周末出个 MVP 测测吗？\n一手原帖与完整商机拆解放评论区。";
      case "ai_trend":
        return "这个技术/开源风向，你会优先把它包装成什么垂直小工具来收费？\n开源仓库、官网与商业化拆解放评论区。";
    }
  }

  if (locale === "zh-TW") {
    switch (category) {
      case "revenue":
        return "你覺得這個垂直切角還有哪些細分場景可以微創新？\n原產品官網、一手原帖與完整拆解放留言區。";
      case "launch":
        return "如果是你來做這個方向，會先保留哪個核心功能？\n原產品官網與一手討論連結放留言區。";
      case "pain_point":
        return "這種使用者主動喊著想付費的痛點，值得用週末做個 MVP 驗證嗎？\n一手原帖與完整拆解放留言區。";
      case "ai_trend":
        return "這個技術/開源風向，你會優先包裝成什麼垂直小工具變現？\n開源專案、官網與商業化拆解放留言區。";
    }
  }

  if (locale === "ja") {
    switch (category) {
      case "revenue":
        return "このニッチ領域、日本市場や別業界に横展開するとしたらどこを狙いますか？\n公式サイト・一次情報リンク・詳細分析はリプ欄へ。";
      case "launch":
        return "もし自分でこの領域に参入するなら、どの機能に絞り込みますか？\n公式サイトと一次情報リンクはリプ欄へ。";
      case "pain_point":
        return "課金意欲が高いリアルな課題ですね。週末MVPで検証する価値ありそうでしょうか？\n元スレッドと詳細分析はリプ欄へ。";
      case "ai_trend":
        return "この技術・OSSトレンド、どんな垂直型マイクロSaaSに組み込めそうでしょう？\nリポジトリ・公式サイト・分析詳細はリプ欄へ。";
    }
  }

  // en
  switch (category) {
    case "revenue":
      return "Would you clone this wedge for another vertical, or is distribution the real moat here?\nDirect product site, original source & full breakdown in the reply below.";
    case "launch":
      return "If you were building a leaner v1 in this space, what would you keep vs. cut?\nDirect product site & original discussion link in the reply below.";
    case "pain_point":
      return "Feels like a clean weekend-MVP wedge with real buyer urgency — would you ship it?\nOriginal thread & full commercial breakdown in the reply below.";
    case "ai_trend":
      return "How would you wrap this into a paid vertical workflow instead of competing on raw tech?\nRepo, product site & full breakdown in the reply below.";
  }
}

export function buildReplyCtaDraft(
  locale: Locale,
  item: ClientSignalItem,
  origin: SignalOriginInfo,
  replyUrl: string
): string {
  const isRepo = item.sourcePlatform === "github";
  const isAppStore =
    item.sourcePlatform === "appstore" &&
    Boolean(
      origin.discussionUrl && /apps\.apple\.com/i.test(origin.discussionUrl)
    );

  if (locale === "zh") {
    const lines = ["原产品与一手原帖直达："];
    if (origin.productUrl) {
      lines.push(`原产品官网：${origin.productUrl}`);
    }
    if (origin.discussionUrl) {
      const srcLabel = isRepo
        ? "开源仓库"
        : isAppStore
          ? "App Store"
          : `一手原帖（${origin.platformLabel}）`;
      lines.push(`${srcLabel}：${origin.discussionUrl}`);
    }
    lines.push(`完整商业拆解：${replyUrl}`);
    lines.push(
      "",
      "每天 5 分钟筛完 TrustMRR / Product Hunt / Show HN / Reddit 等 10 大海外一手信源，只留真变现与真痛点。"
    );
    return lines.join("\n");
  }

  if (locale === "zh-TW") {
    const lines = ["原產品與一手原帖直達："];
    if (origin.productUrl) {
      lines.push(`原產品官網：${origin.productUrl}`);
    }
    if (origin.discussionUrl) {
      const srcLabel = isRepo
        ? "開源專案"
        : isAppStore
          ? "App Store"
          : `一手原帖（${origin.platformLabel}）`;
      lines.push(`${srcLabel}：${origin.discussionUrl}`);
    }
    lines.push(`完整商業拆解：${replyUrl}`);
    lines.push(
      "",
      "每天 5 分鐘篩選 TrustMRR / Product Hunt / Show HN / Reddit 等 10 大海外一手來源，只留真變現與真痛點。"
    );
    return lines.join("\n");
  }

  if (locale === "ja") {
    const lines = ["公式サイト・一次情報リンク直通："];
    if (origin.productUrl) {
      lines.push(`公式サイト：${origin.productUrl}`);
    }
    if (origin.discussionUrl) {
      const srcLabel = isRepo
        ? "リポジトリ"
        : isAppStore
          ? "App Store"
          : `元記事（${origin.platformLabel}）`;
      lines.push(`${srcLabel}：${origin.discussionUrl}`);
    }
    lines.push(`詳細ビジネス分析：${replyUrl}`);
    lines.push(
      "",
      "毎日5分で TrustMRR / Product Hunt / Show HN / Reddit など海外10大ソースからリアルな収益事例と課題だけを厳選。"
    );
    return lines.join("\n");
  }

  // en
  const lines = ["Direct product & primary source links:"];
  if (origin.productUrl) {
    lines.push(`Product: ${origin.productUrl}`);
  }
  if (origin.discussionUrl) {
    const srcLabel = isRepo
      ? "Repo"
      : isAppStore
        ? "App Store"
        : `Original (${origin.platformLabel})`;
    lines.push(`${srcLabel}: ${origin.discussionUrl}`);
  }
  lines.push(`Full breakdown: ${replyUrl}`);
  lines.push(
    "",
    "Daily 5-min indie radar scanning 10 primary sources — pure commercial signal, zero noise."
  );
  return lines.join("\n");
}
