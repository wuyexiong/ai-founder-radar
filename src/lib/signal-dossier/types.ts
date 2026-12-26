import type {
  LocalizedSignalDossier,
  MvpEffortWindow,
  ProfitabilityStatus,
  SignalDossierMetrics,
  SignalItem,
} from "@/types/signal";

export const CJK_CHAR_RE = /[\u4e00-\u9fff\u3040-\u30ff]/;

export interface StoredSignalDossierInput {
  content?: Partial<LocalizedSignalDossier> | null;
  metrics?: Partial<SignalDossierMetrics> | null;
  needsLightTwConvert?: boolean;
  updatedAt?: string;
}

export interface UnitPricingInfo {
  summary: string | null;
  monthlyPriceUsd: number | null;
  oneOffPriceUsd: number | null;
  hasLtd: boolean;
  hasFreemium: boolean;
  profitMarginPct: number | null;
}

export interface UserScaleSignal {
  explicitCount: string | null;
  estimatedPayingUsers: number | null;
  engagementProxy: string | null;
}

export const VALID_MVP_WINDOWS = new Set<MvpEffortWindow>([
  "1-2w",
  "2-4w",
  "1-2m",
  "2m+",
]);

export const VALID_PROFIT_STATUSES = new Set<ProfitabilityStatus>([
  "verified_profitable",
  "revenue_disclosed",
  "early_monetizing",
  "pre_revenue",
  "demand_only",
]);

export function clampScore(raw: unknown, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(5, Math.max(1, Math.round(n)));
}

export function dedupeStrings(items: readonly string[], limit = 6): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const clean = String(raw ?? "").trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean.slice(0, 48));
    if (out.length >= limit) break;
  }
  return out;
}

export function extractFactualCorpus(item: SignalItem): string {
  // Strictly exclude `indieTakeaway` (editorial advice) so hypothetical suggestions
  // like "try $19 LTD" or "build with Cloudflare" never masquerade as observed facts.
  return [
    item.titleOrig,
    item.title,
    item.whatItIs,
    item.businessSignal,
    item.metricsBadge,
    item.sourceSublabel,
    ...(item.tags ?? []),
  ]
    .filter(Boolean)
    .join(" | ");
}

export function extractCombinedEnglishCorpus(item: SignalItem): string {
  return extractFactualCorpus(item);
}
