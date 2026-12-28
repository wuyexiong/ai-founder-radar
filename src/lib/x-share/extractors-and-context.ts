import type { Locale } from "@/i18n/config";
import { localizeSourceSublabel } from "@/lib/localize-sublabel";
import { resolveSignalLinks } from "@/lib/signal-meta";
import { resolveOriginalSubtitle } from "@/lib/utils";
import type { ClientSignalItem, SourcePlatform } from "@/types/signal";
import {
  CJK_OR_KANA_RE,
  neutralizeBareDomainsForX,
  stripShareIcons,
} from "./types-and-weighting";

const GENERIC_MULTI_TENANT_HOST_RE =
  /(^|\.)(google\.com|apple\.com|github\.com|gitlab\.com|microsoft\.com|mozilla\.org|notion\.site|notion\.so|gumroad\.com|lemonsqueezy\.com|substack\.com|medium\.com|youtube\.com|x\.com|twitter\.com)$/i;

const GITHUB_RESERVED_OWNERS = new Set([
  "trending",
  "topics",
  "orgs",
  "users",
  "features",
  "explore",
  "collections",
  "marketplace",
  "sponsors",
  "about",
  "pricing",
  "login",
  "signup",
  "settings",
  "search",
  "notifications",
  "pulls",
  "issues",
  "gist",
]);

const NON_PRODUCT_TITLE_PREFIX_RE =
  /^(?:show\s+hn|ask\s+hn|tell\s+hn|launch\s+hn|verified\b|how\b|why\b|what\b|when\b|where\b|who\b|is\s+there|looking\s+for|built\b|building\b|my\b|our\b|we\b|i\b|solo\b|case\s+study|update\b|psa\b|rant\b|discussion\b|question\b|need\b|anyone\b|creators?\b|founders?\b|indie\b|from\b|hit\b|hitting\b|crossed\b|turned\b|turning\b|\$[\d,.]+|\d+\s+(?:days?|weeks?|months?|years?|hours?|weekends?))/i;

const GENERIC_CATEGORY_WORDS = new Set([
  "github",
  "reddit",
  "chrome",
  "shopify",
  "stripe",
  "youtube",
  "tiktok",
  "macos",
  "ios",
  "android",
  "saas",
  "microsaas",
  "show hn",
  "ask hn",
  "product hunt",
  "hacker news",
  "app store",
  "trustmrr",
  "acquire",
  "microns",
  "skool",
  "empire flippers",
  "apify",
  "shopify app store",
]);

const SAFE_PLATFORM_NAMES: Record<SourcePlatform, string> = {
  producthunt: "Product Hunt",
  hackernews: "Hacker News",
  indiehackers: "Indie Hackers",
  acquire: "Acquire",
  reddit: "Reddit",
  github: "GitHub",
  trustmrr: "TrustMRR",
  appstore: "App Store",
  microns: "Microns.io",
  skool: "Skool",
  empireflippers: "Empire Flippers",
  shopifyapps: "Shopify Apps",
  apify: "Apify Store",
};

export interface SignalOriginInfo {
  platformLabel: string;
  sourceProvenance: string;
  subjectName: string | null;
  productHost: string | null;
  safeProductHost: string | null;
  noLinkSubjectLabel: string | null;
  canvasBadgeLabel: string | null;
  cleanOrigTitle: string | null;
  noLinkOrigTitle: string | null;
  productUrl: string | null;
  discussionUrl: string | null;
}

function extractGitHubRepoSlug(
  urls: Array<string | null | undefined>,
  titleOrig?: string | null
): string | null {
  for (const raw of urls) {
    if (!raw) continue;
    const m = raw.match(
      /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:[/?#]|$)/i
    );
    if (!m) continue;
    const owner = m[1]!;
    const repo = m[2]!.replace(/\.git$/i, "");
    if (!owner || !repo || GITHUB_RESERVED_OWNERS.has(owner.toLowerCase())) {
      continue;
    }
    return `${owner}/${repo}`;
  }

  if (titleOrig) {
    const titleRepo = titleOrig
      .trim()
      .match(/^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\s+(?:[—–-]|:)\s+/);
    if (titleRepo?.[1]) {
      return titleRepo[1].replace(/\.git$/i, "");
    }
  }

  return null;
}

function extractDedicatedProductHost(productUrl: string | null): string | null {
  if (!productUrl) return null;
  try {
    const host = new URL(productUrl)
      .hostname.replace(/^www\./i, "")
      .toLowerCase();
    if (!host || GENERIC_MULTI_TENANT_HOST_RE.test(host)) return null;
    return host;
  } catch {
    return null;
  }
}

function extractExplicitProductName(
  item: ClientSignalItem,
  cleanedOrig: string | null,
  discussionUrl: string | null
): string | null {
  if (cleanedOrig) {
    const withoutHnPrefix = cleanedOrig
      .replace(/^(?:Show\s+HN|Launch\s+HN)\s*:\s*/i, "")
      .trim();

    // App Store 条目格式为 "${appName} (${artist})"，完整保留冒号副标题但剥离末尾公司括号
    if (item.sourcePlatform === "appstore") {
      const appMatch = withoutHnPrefix.match(
        /^([A-Za-z0-9][A-Za-z0-9\s.:&'+–-]{1,46}?)\s*\([^()]+\)$/
      );
      if (
        appMatch?.[1] &&
        !NON_PRODUCT_TITLE_PREFIX_RE.test(appMatch[1].trim())
      ) {
        return appMatch[1].trim();
      }
    }

    const sepMatch = withoutHnPrefix.match(
      /^([A-Za-z0-9][A-Za-z0-9\s._&'+/-]{1,33}?)\s*(?:[—–-]\s+|:\s+)/
    );
    if (sepMatch?.[1]) {
      const candidate = sepMatch[1].trim();
      const wordCount = candidate.split(/\s+/).length;
      if (
        wordCount <= 4 &&
        !NON_PRODUCT_TITLE_PREFIX_RE.test(candidate) &&
        !GENERIC_CATEGORY_WORDS.has(candidate.toLowerCase())
      ) {
        return candidate;
      }
    }
  }

  // 从中/日提炼标题前缀兜底提取明确英文品牌名（如 "ChurnRescue：专门挽回..."）
  const zhPrefixMatch = (item.titleZh || item.title)
    .trim()
    .match(
      /^([A-Za-z][A-Za-z0-9._&'+-]{1,26}(?:\s+[A-Za-z0-9._&'+-]{1,18})?)\s*[：:]/
    );
  if (zhPrefixMatch?.[1]) {
    const candidate = zhPrefixMatch[1].trim();
    if (
      !NON_PRODUCT_TITLE_PREFIX_RE.test(candidate) &&
      !GENERIC_CATEGORY_WORDS.has(candidate.toLowerCase())
    ) {
      return candidate;
    }
  }

  // TrustMRR 实名项目详情页 URL slug 兜底（如 https://trustmrr.com/startup/podnotes -> podnotes）
  for (const rawUrl of [discussionUrl, item.sourceUrl]) {
    if (!rawUrl) continue;
    const slugMatch = rawUrl.match(
      /^https?:\/\/(?:www\.)?trustmrr\.com\/startup\/([a-z0-9][a-z0-9_-]{1,30})(?:[/?#]|$)/i
    );
    const slug = slugMatch?.[1];
    if (
      slug &&
      !/^(?:anonymous|hidden[\s-]?business|private[\s-]?enterprise|stealth[\s-]?venture|startup-[a-f0-9]+)$/i.test(
        slug
      )
    ) {
      return slug;
    }
  }

  return null;
}

function formatSourceProvenance(
  platform: SourcePlatform,
  rawSublabel: string | undefined | null,
  locale: Locale
): string {
  const platformLabel = SAFE_PLATFORM_NAMES[platform] ?? platform;
  let sub = stripShareIcons(localizeSourceSublabel(rawSublabel, locale));
  if (!sub) return platformLabel;

  if (locale === "en" && CJK_OR_KANA_RE.test(sub)) {
    return platformLabel;
  }

  const escapedPlatform = platformLabel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  sub = sub
    .replace(new RegExp(`^${escapedPlatform}\\s*[·•:\\-–—]?\\s*`, "i"), "")
    .replace(
      platform === "producthunt"
        ? /^PH\s+/i
        : platform === "indiehackers"
          ? /^IH\s+/i
          : /^$/,
      ""
    )
    .trim();

  if (!sub || sub.toLowerCase() === platformLabel.toLowerCase()) {
    return platformLabel;
  }
  return `${platformLabel} · ${neutralizeBareDomainsForX(sub)}`;
}

/**
 * 统一解析卡片的「原产品 / 开源仓库 / 一手信源与双轨外链」元数据，
 * 同时服务 X 三模式文案模板与 16:9 Canvas 分享配图。
 */
export function resolveSignalOriginInfo(
  item: ClientSignalItem,
  locale: Locale
): SignalOriginInfo {
  const platformLabel =
    SAFE_PLATFORM_NAMES[item.sourcePlatform] ?? item.sourcePlatform;
  const sourceProvenance = formatSourceProvenance(
    item.sourcePlatform,
    item.sourceSublabel,
    locale
  );

  const { productUrl, discussionUrl } = resolveSignalLinks({
    sourcePlatform: item.sourcePlatform,
    sourceUrl: item.sourceUrl,
    meta: {
      productUrl: item.productUrl,
      discussionUrl: item.discussionUrl,
    },
  });

  const rawOrig = resolveOriginalSubtitle({
    locale: "zh",
    title: "",
    titleOrig: item.titleOrig,
  });
  const strippedOrig = rawOrig
    ? stripShareIcons(rawOrig.replace(/https?:\/\/\S+/gi, ""))
    : null;
  const cleanOrigTitle =
    strippedOrig && !(locale === "en" && CJK_OR_KANA_RE.test(strippedOrig))
      ? strippedOrig
      : null;
  const noLinkOrigTitle = cleanOrigTitle
    ? neutralizeBareDomainsForX(cleanOrigTitle)
    : null;

  const repoSlug =
    item.sourcePlatform === "github"
      ? extractGitHubRepoSlug(
          [discussionUrl, item.sourceUrl, productUrl],
          cleanOrigTitle
        )
      : extractGitHubRepoSlug([discussionUrl, item.sourceUrl], null);

  const productHost = extractDedicatedProductHost(productUrl);
  const safeProductHost = productHost
    ? neutralizeBareDomainsForX(productHost)
    : null;

  // On `/en`, `trimSignalItemForClient` omits `titleOrig` when identical to `title`;
  // fall back to sanitized `item.title` so English App Store & separator patterns still extract `subjectName`.
  const effectiveOrigForName =
    cleanOrigTitle ??
    (locale === "en" && item.title
      ? stripShareIcons(item.title.replace(/https?:\/\/\S+/gi, "")).trim() ||
        null
      : null);

  const subjectName =
    repoSlug ??
    extractExplicitProductName(item, effectiveOrigForName, discussionUrl);
  const safeSubjectName = subjectName
    ? neutralizeBareDomainsForX(subjectName)
    : null;

  const isRedundantSlug =
    Boolean(subjectName && productHost) &&
    subjectName === subjectName!.toLowerCase() &&
    productHost!.split(".")[0] === subjectName!.toLowerCase();

  let noLinkSubjectLabel: string | null = null;
  if (safeSubjectName && safeProductHost && !isRedundantSlug) {
    if (
      safeSubjectName.toLowerCase().replace(/\s+/g, "") ===
      safeProductHost.toLowerCase()
    ) {
      noLinkSubjectLabel = safeSubjectName;
    } else {
      noLinkSubjectLabel =
        locale === "en"
          ? `${safeSubjectName} (${safeProductHost})`
          : `${safeSubjectName}（${safeProductHost}）`;
    }
  } else if (safeProductHost && isRedundantSlug) {
    noLinkSubjectLabel = safeProductHost;
  } else if (safeSubjectName) {
    noLinkSubjectLabel = safeSubjectName;
  } else if (safeProductHost) {
    noLinkSubjectLabel = safeProductHost;
  }

  let canvasBadgeLabel: string | null = null;
  if (repoSlug && productHost) {
    canvasBadgeLabel = `${repoSlug} · ${productHost}`;
  } else if (repoSlug) {
    canvasBadgeLabel = repoSlug;
  } else if (subjectName && productHost && !isRedundantSlug) {
    const titleHasSubject = item.title
      .toLowerCase()
      .includes(subjectName.toLowerCase());
    canvasBadgeLabel = titleHasSubject
      ? productHost
      : `${subjectName} · ${productHost}`;
  } else if (productHost) {
    canvasBadgeLabel = productHost;
  } else if (subjectName) {
    const titleHasSubject = item.title
      .toLowerCase()
      .includes(subjectName.toLowerCase());
    canvasBadgeLabel = titleHasSubject ? null : subjectName;
  }

  return {
    platformLabel,
    sourceProvenance,
    subjectName,
    productHost,
    safeProductHost,
    noLinkSubjectLabel,
    canvasBadgeLabel,
    cleanOrigTitle,
    noLinkOrigTitle,
    productUrl,
    discussionUrl,
  };
}
