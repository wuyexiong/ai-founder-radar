import { toTraditionalTwLight } from "@/lib/zh-tw-light";
import type { SignalTranslations } from "@/types/signal";

const CJK_CHAR_TEST_RE =
  /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;

const HAS_ALNUM_RE = /[A-Za-z0-9]/;
const MAX_FTS_QUERY_TOKENS = 12;

/**
 * Splits CJK (Simplified/Traditional Chinese, Japanese Kana/Kanji, Hangul) runs into
 * overlapping 2-character bigrams for SQLite FTS5 `unicode61` indexing and querying.
 * Emits a 1-character fallback token for isolated single-character CJK runs (e.g. "股" in "A股").
 */
export function tokenizeCjkBigrams(text: string): string {
  if (!text) return "";
  const seen = new Set<string>();
  const tokens: string[] = [];

  for (const match of text.matchAll(
    /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]+/g
  )) {
    const seg = match[0];
    if (!seg) continue;
    if (seg.length === 1) {
      if (!seen.has(seg)) {
        seen.add(seg);
        tokens.push(seg);
      }
      continue;
    }
    for (let i = 0; i < seg.length - 1; i += 1) {
      const bigram = seg.slice(i, i + 2);
      if (!seen.has(bigram)) {
        seen.add(bigram);
        tokens.push(bigram);
      }
    }
  }

  return tokens.join(" ");
}

export interface SignalFtsSourceInput {
  titleZh: string;
  titleOrig: string;
  whatItIs: string;
  businessSignal: string;
  indieTakeaway: string;
  metricsBadge: string;
  sourceSublabel: string;
  tags: readonly string[];
  translations?: SignalTranslations | null;
  sourceUrl?: string | null;
  productUrl?: string | null;
}

const AGGREGATOR_HOSTS = new Set([
  "producthunt.com",
  "news.ycombinator.com",
  "reddit.com",
  "old.reddit.com",
  "indiehackers.com",
  "trustmrr.com",
  "acquire.com",
  "app.acquire.com",
  "microns.io",
  "skool.com",
  "empireflippers.com",
  "apify.com",
  "apps.shopify.com",
  "apps.apple.com",
  "github.com",
]);

const COMMON_DOMAIN_TLDS = new Set([
  "com",
  "net",
  "org",
  "io",
  "ai",
  "co",
  "app",
  "dev",
  "pro",
  "tools",
  "site",
  "xyz",
  "me",
  "so",
  "sh",
  "gg",
  "tech",
  "cloud",
  "studio",
  "video",
  "art",
  "cn",
  "jp",
  "tw",
  "uk",
  "de",
  "fr",
]);

/**
 * Extracts clean brand domain / slug tokens from a signal's `sourceUrl` or `productUrl`
 * so founder/competitor domain lookups (e.g. `magicspeak.app`, `unforbid.com`, `owner/repo`)
 * match in `signal_fts` without polluting FTS with generic aggregator hostnames.
 */
export function extractIndexableDomainTokens(
  rawUrl: string | undefined | null
): string[] {
  if (!rawUrl) return [];
  const trimmed = rawUrl.trim();
  if (!trimmed) return [];

  try {
    const parsed = new URL(
      /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    );
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (!host) return [];

    const out: string[] = [];
    const pushUnique = (tok: string) => {
      const clean = tok.trim().toLowerCase();
      if (clean.length >= 2 && !out.includes(clean)) {
        out.push(clean);
      }
    };

    const isAggregator =
      AGGREGATOR_HOSTS.has(host) ||
      host.endsWith(".reddit.com") ||
      host.endsWith(".producthunt.com");

    if (isAggregator) {
      const segments = parsed.pathname
        .split("/")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (host === "github.com" && segments.length >= 2) {
        pushUnique(segments[0]!);
        pushUnique(segments[1]!);
      } else if (
        (host.endsWith("producthunt.com") &&
          (segments[0] === "products" || segments[0] === "posts") &&
          segments[1]) ||
        (host === "trustmrr.com" && segments[0] === "startup" && segments[1]) ||
        ((host === "acquire.com" || host === "app.acquire.com") &&
          (segments[0] === "startup" ||
            segments[0] === "listings" ||
            segments[0] === "public") &&
          segments[1]) ||
        (host === "microns.io" &&
          segments[0] === "startup-listings" &&
          segments[1]) ||
        (host === "indiehackers.com" &&
          segments[0] === "product" &&
          segments[1])
      ) {
        const cleanSlug = segments[1]!.replace(/-\d+$/, "");
        pushUnique(cleanSlug);
        for (const part of cleanSlug.split("-")) {
          if (part.length >= 3) pushUnique(part);
        }
      } else if (
        host === "skool.com" &&
        segments[0] &&
        segments[0] !== "discovery" &&
        !segments[0].startsWith("@")
      ) {
        const cleanSlug = segments[0].replace(/-\d+$/, "");
        pushUnique(cleanSlug);
        for (const part of cleanSlug.split("-")) {
          if (part.length >= 3) pushUnique(part);
        }
      } else if (
        host === "empireflippers.com" &&
        segments[0] === "listing" &&
        segments[1]
      ) {
        pushUnique(segments[1]);
      } else if (
        host === "apify.com" &&
        segments.length >= 2 &&
        segments[0] !== "store"
      ) {
        pushUnique(segments[0]!);
        pushUnique(segments[1]!);
        for (const part of segments[1]!.split("-")) {
          if (part.length >= 3) pushUnique(part);
        }
      } else if (
        host === "apps.shopify.com" &&
        segments[0] &&
        segments[0] !== "categories" &&
        segments[0] !== "collections"
      ) {
        pushUnique(segments[0]);
        for (const part of segments[0].split("-")) {
          if (part.length >= 3) pushUnique(part);
        }
      }
      return out;
    }

    pushUnique(host);
    for (const label of host.split(".")) {
      if (label.length >= 2 && !COMMON_DOMAIN_TLDS.has(label)) {
        pushUnique(label);
        for (const part of label.split("-")) {
          if (part.length >= 3) pushUnique(part);
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

export interface SignalFtsColumns {
  titleZh: string;
  titleOrig: string;
  whatItIs: string;
  businessSignal: string;
  indieTakeaway: string;
  metricsBadge: string;
  sourceSublabel: string;
  tagsText: string;
  enText: string;
  zhTwText: string;
  jaText: string;
  cjkBigrams: string;
}

function flattenLocaleBlock(
  block:
    | {
        title?: string;
        whatItIs?: string;
        businessSignal?: string;
        indieTakeaway?: string;
        metricsBadge?: string;
        tags?: readonly string[];
      }
    | null
    | undefined
): string {
  if (!block) return "";
  return [
    block.title ?? "",
    block.whatItIs ?? "",
    block.businessSignal ?? "",
    block.indieTakeaway ?? "",
    block.metricsBadge ?? "",
    ...(block.tags ?? []),
  ]
    .filter(Boolean)
    .join(" ");
}

export function buildSignalFtsColumns(
  input: SignalFtsSourceInput
): SignalFtsColumns {
  const translations = input.translations ?? {};
  const domainTokens = Array.from(
    new Set([
      ...extractIndexableDomainTokens(input.sourceUrl),
      ...extractIndexableDomainTokens(
        input.productUrl ?? translations._meta?.productUrl
      ),
    ])
  );
  const tagsText = [...(input.tags ?? []), ...domainTokens]
    .filter(Boolean)
    .join(" ");
  const enText = flattenLocaleBlock(translations.en);
  const rawZhTw = flattenLocaleBlock(translations["zh-TW"]);
  const zhTwText =
    rawZhTw ||
    toTraditionalTwLight(
      [
        input.titleZh,
        input.whatItIs,
        input.businessSignal,
        input.indieTakeaway,
        tagsText,
      ]
        .filter(Boolean)
        .join(" ")
    );
  const jaText = flattenLocaleBlock(translations.ja);

  const cjkBigrams = tokenizeCjkBigrams(
    [
      input.titleZh,
      input.titleOrig,
      input.whatItIs,
      input.businessSignal,
      input.indieTakeaway,
      input.metricsBadge,
      input.sourceSublabel,
      tagsText,
      zhTwText,
      jaText,
    ]
      .filter(Boolean)
      .join(" ")
  );

  return {
    titleZh: input.titleZh || "",
    titleOrig: input.titleOrig || "",
    whatItIs: input.whatItIs || "",
    businessSignal: input.businessSignal || "",
    indieTakeaway: input.indieTakeaway || "",
    metricsBadge: input.metricsBadge || "",
    sourceSublabel: input.sourceSublabel || "",
    tagsText,
    enText,
    zhTwText,
    jaText,
    cjkBigrams,
  };
}

function wrapFtsPhrase(token: string, usePrefix: boolean): string {
  const escaped = token.replace(/"/g, '""');
  return usePrefix ? `"${escaped}"*` : `"${escaped}"`;
}

const DOMAIN_QUERY_RE =
  /(?:https?:\/\/)?(?:www\.)?([a-z0-9][a-z0-9-]{1,62})\.(com|net|org|io|ai|co|app|dev|pro|tools|site|xyz|me|so|sh|gg|tech|cloud|studio|video|art|cn|jp|tw|uk|de|fr)(?:\/[^\s]*)?/gi;

export function normalizeDomainLikeSearchQuery(rawQuery: string): string {
  if (!rawQuery) return "";
  return rawQuery
    .replace(DOMAIN_QUERY_RE, (_full, brandLabel: string) =>
      brandLabel.replace(/-/g, " ")
    )
    .replace(/\bhttps?:\/\/(?:www\.)?/gi, " ");
}

function extractFtsTokens(
  rawQuery: string
): Array<{ value: string; prefix: boolean }> {
  const trimmed = normalizeDomainLikeSearchQuery(rawQuery).trim();
  if (!trimmed) return [];

  const seen = new Set<string>();
  const tokens: Array<{ value: string; prefix: boolean }> = [];

  for (const match of trimmed.matchAll(
    /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]+|[A-Za-z0-9$+#@_]+/g
  )) {
    const rawToken = match[0];
    if (!rawToken) continue;

    if (CJK_CHAR_TEST_RE.test(rawToken)) {
      const cjkParts = tokenizeCjkBigrams(rawToken).split(" ").filter(Boolean);
      for (const part of cjkParts) {
        if (!seen.has(part)) {
          seen.add(part);
          // 2-char CJK bigrams match exact space-delimited tokens in `cjk_bigrams`;
          // 1-char CJK fallback (e.g. "股" in "A股") needs prefix "*" to match bigrams starting with it.
          tokens.push({ value: part, prefix: part.length < 2 });
          if (tokens.length >= MAX_FTS_QUERY_TOKENS) break;
        }
      }
    } else if (HAS_ALNUM_RE.test(rawToken)) {
      const lowered = rawToken.toLowerCase();
      if (!seen.has(lowered)) {
        seen.add(lowered);
        const startIdx = match.index ?? 0;
        const endIdx = startIdx + rawToken.length;
        const adjacentToCjk =
          (startIdx > 0 && CJK_CHAR_TEST_RE.test(trimmed[startIdx - 1]!)) ||
          (endIdx < trimmed.length && CJK_CHAR_TEST_RE.test(trimmed[endIdx]!));
        tokens.push({
          value: lowered,
          prefix: lowered.length >= 3 || adjacentToCjk,
        });
      }
    }

    if (tokens.length >= MAX_FTS_QUERY_TOKENS) break;
  }

  return tokens;
}

/**
 * Builds a syntax-error-proof SQLite FTS5 `MATCH` expression (strict AND):
 * - Returns `null` when the cleaned input yields 0 meaningful tokens (e.g. `"$$"`, `"... "`),
 *   allowing callers to short-circuit and return `[]` with 0 DB queries;
 * - Uses exact matching on 2-char CJK bigrams (avoiding pointless FTS5 prefix range scans) and
 *   on standalone 2-char ASCII terms like `"ai"` / `"go"` (preventing ~80%-corpus wildcard
 *   blowups), while preserving prefix `*` for `>= 3`-char Latin/symbol terms, 1-char CJK
 *   fallbacks (`"股"*`), and CJK-adjacent ASCII prefixes (`"A股"` -> `"a"* "股"*`, `"3D打印"` -> `"3d"* "打印"`).
 */
export function buildSafeFts5MatchQuery(rawQuery: string): string | null {
  const tokens = extractFtsTokens(rawQuery);
  if (tokens.length === 0) {
    return null;
  }

  return tokens.map((t) => wrapFtsPhrase(t.value, t.prefix)).join(" ");
}

/**
 * Relaxed OR fallback expression for multi-token / natural-language CJK queries whose
 * cross-word bigrams fail strict AND matching (ranked by FTS5 BM25 relevance so records
 * matching the highest number of tokens still surface first).
 * Returns `null` when fewer than 2 tokens exist (identical to strict query).
 */
const MAX_RELAXED_OR_TOKENS = 6;

export function buildRelaxedFts5MatchQuery(rawQuery: string): string | null {
  const tokens = extractFtsTokens(rawQuery).slice(0, MAX_RELAXED_OR_TOKENS);
  if (tokens.length < 2) {
    return null;
  }

  return tokens.map((t) => wrapFtsPhrase(t.value, t.prefix)).join(" OR ");
}
