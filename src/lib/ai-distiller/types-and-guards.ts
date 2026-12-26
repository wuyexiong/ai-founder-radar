import type { GitHubStats } from "@/lib/collectors/sources";
import type {
  LocalizedSignalDossier,
  LocalizedSignalFields,
  MetricType,
  MvpEffortWindow,
  ProfitabilityStatus,
  SignalCategory,
  SignalDossierRecord,
  SignalItem,
  SignalTranslations,
} from "@/types/signal";

export interface MultilingualDistilledOutput {
  category: SignalCategory;
  metricType: MetricType;
  score: number;
  metricsBadge: string;
  zh: LocalizedSignalFields;
  en: LocalizedSignalFields;
  ja: LocalizedSignalFields;
}

export interface DistillItemResult {
  item: SignalItem;
  usedLlm: boolean;
}

export interface TranslateRowResult {
  translations: SignalTranslations;
  translatedByLlm: boolean;
  changed: boolean;
}

export interface RawLlmDossierOutput {
  metrics?: {
    profitabilityStatus?: ProfitabilityStatus;
    pricingSummary?: string;
    userScaleCompact?: string;
    techStackConfirmed?: string[];
    techStackRecommended?: string[];
    mvpWeeks?: MvpEffortWindow;
    scores?: {
      buildSpeed?: number;
      grossMargin?: number;
      distributionEase?: number;
      moatStrength?: number;
    };
  };
  zh?: Partial<LocalizedSignalDossier>;
  en?: Partial<LocalizedSignalDossier>;
  ja?: Partial<LocalizedSignalDossier>;
}

export interface DistillSignalDossierResult {
  dossier: SignalDossierRecord;
  usedLlm: boolean;
}

export function sanitizeUntrustedForPrompt(raw: string, maxLen: number): string {
  return raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/<\/?\s*untrusted_post\s*>/gi, "[post-tag]")
    .trim()
    .slice(0, maxLen);
}

function tryParseJsonRelaxed<T>(candidate: string): T | null {
  try {
    return JSON.parse(candidate) as T;
  } catch {
    try {
      const withoutTrailingCommas = candidate.replace(/,\s*([}\]])/g, "$1");
      return JSON.parse(withoutTrailingCommas) as T;
    } catch {
      return null;
    }
  }
}

export function extractJsonGeneric<T>(rawText: string): T | null {
  let cleaned = rawText
    .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, "")
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();

  // Strip unclosed `<think>` / `<thinking>` preamble up to the last JSON `{` block if present
  if (/^<think(?:ing)?>/i.test(cleaned)) {
    const braceAfterThink = cleaned.indexOf("{");
    if (braceAfterThink === -1) return null;
    cleaned = cleaned.slice(braceAfterThink);
  }

  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    return null;
  }

  const fullSlice = cleaned.slice(firstBrace, lastBrace + 1);
  const direct = tryParseJsonRelaxed<T>(fullSlice);
  if (direct !== null) return direct;

  // Fallback: scan balanced `{...}` top-level objects from right to left (handles `{...}` in CLI preamble)
  const balancedCandidates: string[] = [];
  let start = -1;
  let depth = 0;
  let inStr = false;
  let escaped = false;
  for (let i = firstBrace; i <= lastBrace; i += 1) {
    const ch = cleaned[i]!;
    if (inStr) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === '"') {
      inStr = true;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        balancedCandidates.push(cleaned.slice(start, i + 1));
        start = -1;
      }
    }
  }

  for (let idx = balancedCandidates.length - 1; idx >= 0; idx -= 1) {
    const parsed = tryParseJsonRelaxed<T>(balancedCandidates[idx]!);
    if (parsed !== null) return parsed;
  }
  return null;
}

export function normalizeTagList(tags: unknown, fallbackTag: string): string[] {
  if (!Array.isArray(tags)) return [fallbackTag];
  const cleaned = tags
    .map((t) => String(t).trim())
    .filter(Boolean)
    .map((t) => (t.startsWith("#") ? t : `#${t}`))
    .slice(0, 4);
  return cleaned.length > 0 ? cleaned : [fallbackTag];
}

export function normalizeLocaleBlock(
  block: Partial<LocalizedSignalFields> | undefined,
  fallback: LocalizedSignalFields,
  fallbackTag: string
): LocalizedSignalFields {
  return {
    title: String(block?.title || fallback.title).trim(),
    whatItIs: String(block?.whatItIs || fallback.whatItIs).trim(),
    businessSignal: String(
      block?.businessSignal || fallback.businessSignal
    ).trim(),
    indieTakeaway: String(
      block?.indieTakeaway || fallback.indieTakeaway
    ).trim(),
    metricsBadge: String(
      block?.metricsBadge || fallback.metricsBadge || ""
    ).trim(),
    tags: normalizeTagList(block?.tags ?? fallback.tags, fallbackTag),
  };
}

function parseCompactStarCount(str: string): number {
  const cleaned = str.replace(/,/g, "").trim();
  const m = cleaned.match(/^([\d.]+)\s*([kKmMbB])?$/);
  if (!m) return NaN;
  const base = Number(m[1]);
  if (!Number.isFinite(base)) return NaN;
  const unit = (m[2] ?? "").toLowerCase();
  if (unit === "k") return Math.round(base * 1_000);
  if (unit === "m") return Math.round(base * 1_000_000);
  if (unit === "b") return Math.round(base * 1_000_000_000);
  return Math.round(base);
}

function formatStarTotal(n: number): string {
  const safe = Math.max(0, Math.round(n));
  if (safe >= 1000) return `${(safe / 1000).toFixed(1)}k`;
  return String(safe);
}

function formatStarDelta(n: number): string {
  const safe = Math.max(0, Math.round(n));
  if (safe >= 10_000) return `${(safe / 1000).toFixed(1)}k`;
  return safe.toLocaleString("en-US");
}

export function formatGitHubDualBadges(stats: GitHubStats): {
  zh: string;
  "zh-TW": string;
  en: string;
  ja: string;
} {
  const totalStr = formatStarTotal(stats.totalStars);
  const deltaStr = formatStarDelta(stats.starsDelta);

  if (stats.deltaKind === "today") {
    return {
      zh: `★ ${totalStr} (+${deltaStr} 今日)`,
      "zh-TW": `★ ${totalStr} (+${deltaStr} 今日)`,
      en: `★ ${totalStr} (+${deltaStr} today)`,
      ja: `★ ${totalStr} (+${deltaStr} 本日)`,
    };
  }

  return {
    zh: `★ ${totalStr} (+${deltaStr}/日)`,
    "zh-TW": `★ ${totalStr} (+${deltaStr}/日)`,
    en: `★ ${totalStr} (+${deltaStr}/d)`,
    ja: `★ ${totalStr} (+${deltaStr}/日)`,
  };
}

export function resolveGitHubStats(input: {
  sourcePlatform: string;
  rawMetric?: string;
  publishedAt?: string;
  githubStats?: GitHubStats;
}): GitHubStats | null {
  if (input.sourcePlatform !== "github") return null;

  if (
    input.githubStats &&
    Number.isFinite(input.githubStats.totalStars) &&
    Number.isFinite(input.githubStats.starsDelta)
  ) {
    return {
      totalStars: Math.max(0, Math.round(input.githubStats.totalStars)),
      starsDelta: Math.max(0, Math.round(input.githubStats.starsDelta)),
      deltaKind: input.githubStats.deltaKind === "per_day" ? "per_day" : "today",
    };
  }

  const metric = (input.rawMetric ?? "").trim();
  if (!metric) return null;

  const dualMatch = metric.match(
    /[★⭐]\s*([\d,.]+\s*[kKmMbB]?)\s*\(\+\s*([\d,.]+\s*[kKmMbB]?)\s*(今日|today|本日|\/日|\/d)/i
  );
  if (dualMatch) {
    const totalStars = parseCompactStarCount(dualMatch[1]);
    const starsDelta = parseCompactStarCount(dualMatch[2]);
    if (Number.isFinite(totalStars) && Number.isFinite(starsDelta)) {
      const isPerDay = /^\/(日|d)$/i.test(dualMatch[3].trim());
      return {
        totalStars,
        starsDelta,
        deltaKind: isPerDay ? "per_day" : "today",
      };
    }
  }

  const starMatch =
    metric.match(/[★⭐▲]\s*(?:今日|today|本日)?\s*\+?\s*([\d,.]+\s*[kKmMbB]?)/i) ??
    metric.match(/([\d,.]+\s*[kKmMbB]?)\s*(?:stars?|星|github)/i);
  if (starMatch) {
    const parsedStars = parseCompactStarCount(starMatch[1]);
    if (Number.isFinite(parsedStars) && parsedStars > 0) {
      const pubTs = input.publishedAt ? Date.parse(input.publishedAt) : NaN;
      const ageDays = Number.isFinite(pubTs)
        ? Math.max(1, (Date.now() - pubTs) / (86400 * 1000))
        : 7;
      return {
        totalStars: parsedStars,
        starsDelta: Math.max(1, Math.round(parsedStars / ageDays)),
        deltaKind: "per_day",
      };
    }
  }

  return null;
}
