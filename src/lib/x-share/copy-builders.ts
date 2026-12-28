import type { Locale } from "@/i18n/config";
import type { CardLensLabels } from "@/i18n/dictionaries";
import { buildSignalDetailUrl } from "@/lib/utils";
import { getConfiguredXHandle, normalizeXHandle } from "@/lib/x-handle";
import type { ClientSignalItem } from "@/types/signal";
import {
  resolveSignalOriginInfo,
  type SignalOriginInfo,
} from "./extractors-and-context";
import {
  buildNoLinkOriginLines,
  buildReplyCtaDraft,
  formatHookHeadline,
  getEngagementPrompt,
} from "./post-templates";
import {
  formatXHashtags,
  measureXTextWeight,
  neutralizeBareDomainsForX,
  stripShareIcons,
  truncateToXWeight,
  X_FREE_CHAR_LIMIT,
  type XShareMode,
} from "./types-and-weighting";

function buildQuickFooterLines(params: {
  locale: Locale;
  item: ClientSignalItem;
  origin: SignalOriginInfo;
  directUrl: string;
  xHandle: string | null;
}): string[] {
  const { locale, item, origin, directUrl, xHandle } = params;
  const viaSuffix = xHandle ? ` via @${xHandle}` : "";
  const isRepo = item.sourcePlatform === "github";
  const isAppStore =
    item.sourcePlatform === "appstore" &&
    Boolean(
      origin.discussionUrl && /apps\.apple\.com/i.test(origin.discussionUrl)
    );

  const lines: string[] = [];
  if (locale === "zh") {
    if (origin.productUrl) lines.push(`官网：${origin.productUrl}`);
    if (origin.discussionUrl) {
      const lbl = isRepo ? "仓库" : isAppStore ? "商店" : "原帖";
      lines.push(`${lbl}：${origin.discussionUrl}`);
    }
    lines.push(`拆解：${directUrl}${viaSuffix}`);
    return lines;
  }

  if (locale === "zh-TW") {
    if (origin.productUrl) lines.push(`官網：${origin.productUrl}`);
    if (origin.discussionUrl) {
      const lbl = isRepo ? "專案" : isAppStore ? "商店" : "原帖";
      lines.push(`${lbl}：${origin.discussionUrl}`);
    }
    lines.push(`拆解：${directUrl}${viaSuffix}`);
    return lines;
  }

  if (locale === "ja") {
    if (origin.productUrl) lines.push(`公式：${origin.productUrl}`);
    if (origin.discussionUrl) {
      const lbl = isRepo ? "Repo" : isAppStore ? "App" : "元記事";
      lines.push(`${lbl}：${origin.discussionUrl}`);
    }
    lines.push(`解説：${directUrl}${viaSuffix}`);
    return lines;
  }

  // en
  if (origin.productUrl) lines.push(`Site: ${origin.productUrl}`);
  if (origin.discussionUrl) {
    const lbl = isRepo ? "Repo" : isAppStore ? "App" : "Source";
    lines.push(`${lbl}: ${origin.discussionUrl}`);
  }
  lines.push(`Brief: ${directUrl}${viaSuffix}`);
  return lines;
}

function buildQuickIntentDraft(params: {
  item: ClientSignalItem;
  locale: Locale;
  lens: CardLensLabels;
  origin: SignalOriginInfo;
  directUrl: string;
  xHandle: string | null;
}): string {
  const { item, locale, lens, origin, directUrl, xHandle } = params;
  const cleanBadge = stripShareIcons(item.metricsBadge);
  const cleanTitle = stripShareIcons(item.title);
  const badgePrefix =
    cleanBadge && !cleanTitle.toLowerCase().includes(cleanBadge.toLowerCase())
      ? `[${cleanBadge}] `
      : "";

  const rawSubject = origin.subjectName
    ? neutralizeBareDomainsForX(origin.subjectName)
    : origin.safeProductHost;
  const hasSubjectInTitle =
    Boolean(rawSubject) &&
    cleanTitle
      .toLowerCase()
      .includes((origin.subjectName ?? origin.productHost ?? "").toLowerCase());
  const subjectPrefix =
    rawSubject && !hasSubjectInTitle
      ? `${rawSubject} · `
      : !rawSubject &&
          !cleanTitle.toLowerCase().includes(origin.platformLabel.toLowerCase())
        ? `${origin.platformLabel} · `
        : "";

  const footerLine = buildQuickFooterLines({
    locale,
    item,
    origin,
    directUrl,
    xHandle,
  }).join("\n");
  const footerWeight = measureXTextWeight(footerLine).weighted;

  const fullHeadline = `${badgePrefix}${subjectPrefix}${cleanTitle}`;
  const cleanPlaybookLabel = stripShareIcons(lens.playbook);
  const cleanTakeaway = stripShareIcons(item.indieTakeaway);
  const playbookLine = `${cleanPlaybookLabel} ${cleanTakeaway}`;

  const combined = `${fullHeadline}\n\n${playbookLine}\n\n${footerLine}`;
  if (measureXTextWeight(combined).weighted <= X_FREE_CHAR_LIMIT) {
    return combined;
  }

  const newlineBudget = 4; // two "\n\n"
  const availableForContent = X_FREE_CHAR_LIMIT - footerWeight - newlineBudget;
  const headlineWeight = measureXTextWeight(fullHeadline).weighted;

  if (headlineWeight <= availableForContent - 42) {
    const remainingForPlaybook = availableForContent - headlineWeight;
    const compactPlaybook = truncateToXWeight(
      playbookLine,
      remainingForPlaybook
    );
    const candidate = `${fullHeadline}\n\n${compactPlaybook}\n\n${footerLine}`;
    if (measureXTextWeight(candidate).weighted <= X_FREE_CHAR_LIMIT) {
      return candidate;
    }
  }

  const maxHeadlineWeight = Math.max(44, Math.floor(availableForContent * 0.58));
  const compactHeadline = truncateToXWeight(fullHeadline, maxHeadlineWeight);
  const remainingWeight =
    availableForContent - measureXTextWeight(compactHeadline).weighted;

  if (remainingWeight >= 26) {
    const compactPlaybook = truncateToXWeight(playbookLine, remainingWeight);
    const candidate = `${compactHeadline}\n\n${compactPlaybook}\n\n${footerLine}`;
    if (measureXTextWeight(candidate).weighted <= X_FREE_CHAR_LIMIT) {
      return candidate;
    }
  }

  const tightHeadline = truncateToXWeight(
    fullHeadline,
    X_FREE_CHAR_LIMIT - footerWeight - 2
  );
  return `${tightHeadline}\n\n${footerLine}`;
}

export interface BuildXShareDraftsParams {
  item: ClientSignalItem;
  locale: Locale;
  lens: CardLensLabels;
  siteUrl: string;
  xHandle?: string | null;
}

export interface XShareBundle {
  drafts: Record<XShareMode, string>;
  origin: SignalOriginInfo;
  detailUrl: string;
  replyUrl: string;
  directUrl: string;
  xHandle: string | null;
}

/**
 * 为单张商业信号卡片一次性生成三套无 Emoji Icon 噪音的纯净 X 运营文案：
 * 1. no_link_post：1 楼防限流无外链主帖（附纯文本原产品/仓库名 + 信源出处，无外链不降权）
 * 2. reply_cta：2 楼评论区引流回复（同时附上原产品官网、一手原帖与本站 UTM 拆解链接）
 * 3. quick_intent：<= 280 加权字符一键直发帖（带产品标识前缀 + 原产品/原帖/本站拆解直达链接）
 */
export function buildXShareBundle(params: BuildXShareDraftsParams): XShareBundle {
  const { item, locale, lens, siteUrl } = params;
  const xHandle =
    params.xHandle !== undefined
      ? normalizeXHandle(params.xHandle)
      : getConfiguredXHandle();

  const origin = resolveSignalOriginInfo(item, locale);
  const signalSlug = item.slug;

  const detailUrl = buildSignalDetailUrl({
    siteUrl,
    locale,
    signalId: item.id,
    slug: signalSlug,
  });

  const replyUrl = buildSignalDetailUrl({
    siteUrl,
    locale,
    signalId: item.id,
    slug: signalSlug,
    utmSource: "x_reply",
    utmMedium: "social",
    utmCampaign: "card_share",
  });

  const directUrl = buildSignalDetailUrl({
    siteUrl,
    locale,
    signalId: item.id,
    slug: signalSlug,
    utmSource: "x_share",
    utmMedium: "social",
    utmCampaign: "card_share",
  });

  const hook = formatHookHeadline(
    locale,
    item.category,
    item.title,
    item.metricsBadge
  );
  const originLines = buildNoLinkOriginLines(item, locale, origin);
  const engagement = getEngagementPrompt(locale, item.category);
  const hashtags = formatXHashtags(item.tags, locale, 2).join(" ");

  const cleanWhatLabel = stripShareIcons(lens.whatItIs);
  const cleanMonetizationLabel = stripShareIcons(lens.monetization);
  const cleanPlaybookLabel = stripShareIcons(lens.playbook);

  const noLinkPost = [
    hook,
    ...originLines,
    "",
    `${cleanWhatLabel} ${stripShareIcons(item.whatItIs)}`,
    `${cleanMonetizationLabel} ${stripShareIcons(item.businessSignal)}`,
    `${cleanPlaybookLabel} ${stripShareIcons(item.indieTakeaway)}`,
    "",
    engagement,
    hashtags,
  ]
    .filter((line, idx, arr) => {
      if (idx === arr.length - 1 && !line.trim()) return false;
      return true;
    })
    .join("\n");

  const replyCta = buildReplyCtaDraft(locale, item, origin, replyUrl);
  const quickIntent = buildQuickIntentDraft({
    item,
    locale,
    lens,
    origin,
    directUrl,
    xHandle,
  });

  return {
    drafts: {
      no_link_post: noLinkPost,
      reply_cta: replyCta,
      quick_intent: quickIntent,
    },
    origin,
    detailUrl,
    replyUrl,
    directUrl,
    xHandle,
  };
}

export function buildXIntentUrl(text: string): string {
  const normalized = text.trim();
  return `https://x.com/intent/post?text=${encodeURIComponent(normalized)}`;
}
