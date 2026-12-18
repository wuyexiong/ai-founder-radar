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
  const tagsText = (input.tags ?? []).filter(Boolean).join(" ");
  const translations = input.translations ?? {};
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

function extractFtsTokens(
  rawQuery: string
): Array<{ value: string; prefix: boolean }> {
  const trimmed = rawQuery.trim();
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
export function buildRelaxedFts5MatchQuery(rawQuery: string): string | null {
  const tokens = extractFtsTokens(rawQuery);
  if (tokens.length < 2) {
    return null;
  }

  return tokens.map((t) => wrapFtsPhrase(t.value, t.prefix)).join(" OR ");
}
