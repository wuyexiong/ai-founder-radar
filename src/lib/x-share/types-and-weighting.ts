import type { Locale } from "@/i18n/config";

export type XShareMode = "no_link_post" | "reply_cta" | "quick_intent";

export const X_SHARE_MODES: readonly XShareMode[] = [
  "no_link_post",
  "reply_cta",
  "quick_intent",
] as const;

export const X_FREE_CHAR_LIMIT = 280;
export const X_URL_WEIGHT = 23;

const HTTP_URL_RE = /https?:\/\/[^\s\u3000<>()[\]{}"']+/gi;
const TRAILING_URL_PUNCT_RE = /[.,;:!?。，；：！？）】》」』]+$/;
export const CJK_OR_KANA_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/;
const PICTOGRAPHIC_ICON_RE = /[\p{Extended_Pictographic}\ufe0f\u200d]+/gu;

/**
 * X (twitter-text) 会把裸域名（如 `podnotes.app`、`Acquire.com`、`cal.com`）也自动解析为 t.co 外链。
 * 在 1 楼无外链防限流模式下，将常见顶级域名前的半角点替换为中点 `·`，既保留人类可读性又彻底规避外链降权。
 */
const X_AUTO_LINK_BARE_DOMAIN_RE =
  /\b([A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)\.(com|io|ai|app|dev|co|net|org|sh|so|xyz|me|gg|tools|tech|cloud|page|site|pro|run|bot|chat|vc|tv|cc|ly|to|fm|is|it|us|uk|de|fr|jp|cn|hk|tw|edu|gov|info|biz|design|studio|work|live|link|online|store|shop)\b/gi;

/**
 * 剥离分享文案中的彩色 Emoji / Icon（如 💰🚀🔥⚡📌📍📄🧩💵🔑💬👇 等），保持干净克制的纯文本排版
 */
export function stripShareIcons(raw: string): string {
  return raw
    .replace(PICTOGRAPHIC_ICON_RE, "")
    .replace(/[ \t]+/g, " ")
    .trim();
}

export function neutralizeBareDomainsForX(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/https?:\/\/(?:www\.)?/gi, "")
    .replace(X_AUTO_LINK_BARE_DOMAIN_RE, "$1·$2");
}

/**
 * 判定单个 Unicode 码点在 X (Twitter) 字符权重计费中是否按 2 权重计算：
 * - CJK 汉字、假名、谚文、全角标点与符号、Emoji/星平面字符均按 2 计费
 * - 标准拉丁字母、ASCII 数字与半角标点按 1 计费
 */
export function getXCodePointWeight(codePoint: number): 1 | 2 {
  if (codePoint > 0xffff) return 2; // Emoji & astral symbols
  if (
    (codePoint >= 0x1100 && codePoint <= 0x11ff) || // Hangul Jamo
    (codePoint >= 0x2e80 && codePoint <= 0x303f) || // CJK radicals & punctuation
    (codePoint >= 0x3040 && codePoint <= 0x33ff) || // Hiragana, Katakana, CJK compat
    (codePoint >= 0x3400 && codePoint <= 0x4dbf) || // CJK Unified Ext A
    (codePoint >= 0x4e00 && codePoint <= 0x9fff) || // CJK Unified Ideographs
    (codePoint >= 0xa000 && codePoint <= 0xa4cf) || // Yi
    (codePoint >= 0xac00 && codePoint <= 0xd7af) || // Hangul Syllables
    (codePoint >= 0xf900 && codePoint <= 0xfaff) || // CJK Compatibility Ideographs
    (codePoint >= 0xfe10 && codePoint <= 0xfe6f) || // Vertical & small CJK forms
    (codePoint >= 0xff00 && codePoint <= 0xff60) || // Fullwidth forms
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) || // Fullwidth symbols
    (codePoint >= 0x2600 && codePoint <= 0x27bf) // Misc symbols & dingbats
  ) {
    return 2;
  }
  return 1;
}

export function containsHttpUrl(text: string): boolean {
  HTTP_URL_RE.lastIndex = 0;
  return HTTP_URL_RE.test(text);
}

export interface XTextWeightMetrics {
  weighted: number;
  remaining: number;
  overFreeLimit: boolean;
  hasUrl: boolean;
}

/**
 * 按 X 官方加权规则（t.co URL=23、CJK/Emoji=2、ASCII=1）精确计算文案长度
 */
export function measureXTextWeight(text: string): XTextWeightMetrics {
  if (!text) {
    return {
      weighted: 0,
      remaining: X_FREE_CHAR_LIMIT,
      overFreeLimit: false,
      hasUrl: false,
    };
  }

  let weighted = 0;
  let hasUrl = false;
  let cursor = 0;
  HTTP_URL_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = HTTP_URL_RE.exec(text)) !== null) {
    const start = match.index;
    const rawMatched = match[0];
    const cleanUrl = rawMatched.replace(TRAILING_URL_PUNCT_RE, "");
    const end = start + cleanUrl.length;

    // 累加 URL 之前的普通文本
    for (const ch of text.slice(cursor, start)) {
      weighted += getXCodePointWeight(ch.codePointAt(0) ?? 0);
    }

    if (cleanUrl.length > 0) {
      weighted += X_URL_WEIGHT;
      hasUrl = true;
      cursor = end;
    } else {
      cursor = start;
    }
  }

  // 累加最后一段剩余文本
  for (const ch of text.slice(cursor)) {
    weighted += getXCodePointWeight(ch.codePointAt(0) ?? 0);
  }

  return {
    weighted,
    remaining: X_FREE_CHAR_LIMIT - weighted,
    overFreeLimit: weighted > X_FREE_CHAR_LIMIT,
    hasUrl,
  };
}

/**
 * 按 X 加权字符预算优雅截断文本，保留完整英文单词与自然收尾省略号
 */
export function truncateToXWeight(raw: string, maxWeight: number): string {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned || maxWeight <= 0) return "";
  if (measureXTextWeight(cleaned).weighted <= maxWeight) return cleaned;

  const ellipsis = "…";
  const ellipsisWeight = getXCodePointWeight(ellipsis.codePointAt(0) ?? 0x2026);
  const budget = Math.max(0, maxWeight - ellipsisWeight);
  if (budget === 0) return ellipsis;

  const chars = Array.from(cleaned);
  let acc = 0;
  let cutIndex = 0;
  for (let i = 0; i < chars.length; i += 1) {
    const w = getXCodePointWeight(chars[i]!.codePointAt(0) ?? 0);
    if (acc + w > budget) break;
    acc += w;
    cutIndex = i + 1;
  }

  let sliced = chars.slice(0, cutIndex).join("");
  const nextChar = chars[cutIndex];

  // 若正好在英文单词中间截断，退回到上一个空格边界
  if (
    nextChar &&
    /[A-Za-z0-9]/.test(nextChar) &&
    /[A-Za-z0-9]$/.test(sliced)
  ) {
    const lastSpace = sliced.lastIndexOf(" ");
    if (lastSpace >= Math.floor(sliced.length * 0.45)) {
      sliced = sliced.slice(0, lastSpace);
    }
  }

  const trimmed = sliced
    .replace(/[\s,;:—–\-/|([{（【「『、，；：]+$/u, "")
    .trimEnd();

  return trimmed ? `${trimmed}${ellipsis}` : ellipsis;
}

/**
 * 将卡片标签净化为 X 合法的短 Hashtag（上限 2 个，避免触发 X 垃圾标签降权）
 */
export function formatXHashtags(
  tags: readonly string[],
  locale: Locale,
  maxCount = 2
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  for (const raw of tags) {
    if (result.length >= maxCount) break;
    const stripped = raw
      .trim()
      .replace(/^#+/, "")
      .replace(/[^\p{L}\p{N}_]/gu, "");
    if (!stripped || stripped.length < 2) continue;

    // 英文语种严禁渗入 CJK 标签
    if (locale === "en" && CJK_OR_KANA_RE.test(stripped)) {
      continue;
    }

    const key = stripped.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(`#${stripped}`);
  }

  if (result.length === 0) {
    switch (locale) {
      case "zh":
        return ["#独立开发", "#出海SaaS"];
      case "zh-TW":
        return ["#獨立開發", "#MicroSaaS"];
      case "ja":
        return ["#個人開発", "#MicroSaaS"];
      default:
        return ["#IndieHackers", "#MicroSaaS"];
    }
  }

  return result;
}
