import type { Locale } from "@/i18n/config";
import {
  buildSignalDetailUrl,
  buildSignalPermalink,
  buildSignalSeoSlug,
} from "@/lib/utils";
import type {
  MvpEffortWindow,
  ProfitabilityStatus,
  SignalItem,
} from "@/types/signal";

export interface LlmsDossierSummary {
  profitabilityStatus: ProfitabilityStatus;
  pricingSummary?: string;
  userScaleCompact?: string;
  techStackConfirmed: string[];
  mvpWeeks: MvpEffortWindow;
  updatedAt?: string;
}

export const EN_CJK_GUARD_RE =
  /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\uff00-\uffef]/;
const EN_CJK_STRIP_RE =
  /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\uff00-\uffef]+/g;

export function sanitizeLocaleGeoText(raw: string, locale: Locale): string {
  if (locale !== "en" || !raw || !EN_CJK_GUARD_RE.test(raw)) return raw;
  return raw
    .replace(EN_CJK_STRIP_RE, " ")
    .replace(/\s+([,.:;!?)\]])/g, "$1")
    .replace(/([(\[])\s+/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function formatProfitabilityStatusLabel(
  status: ProfitabilityStatus,
  locale: Locale
): string {
  if (locale === "zh") {
    switch (status) {
      case "verified_profitable":
        return "实名验证盈利";
      case "revenue_disclosed":
        return "已披露营收";
      case "early_monetizing":
        return "已开启收费";
      case "demand_only":
        return "买家痛点验证";
      default:
        return "早期未披露营收";
    }
  }
  if (locale === "zh-TW") {
    switch (status) {
      case "verified_profitable":
        return "實名驗證獲利";
      case "revenue_disclosed":
        return "已披露營收";
      case "early_monetizing":
        return "已開啟收費";
      case "demand_only":
        return "買家痛點驗證";
      default:
        return "早期未披露營收";
    }
  }
  if (locale === "ja") {
    switch (status) {
      case "verified_profitable":
        return "検証済み黒字";
      case "revenue_disclosed":
        return "売上公開あり";
      case "early_monetizing":
        return "初期マネタイズ中";
      case "demand_only":
        return "顧客課題シグナル";
      default:
        return "初期段階（売上非公開）";
    }
  }
  switch (status) {
    case "verified_profitable":
      return "Verified Profitable";
    case "revenue_disclosed":
      return "Revenue Disclosed";
    case "early_monetizing":
      return "Early Monetizing";
    case "demand_only":
      return "Validated Buyer Demand";
    default:
      return "Pre-Revenue / Early";
  }
}

export const VALID_SIGNAL_ID_RE = /^sig-[a-zA-Z0-9_-]{2,80}$/;

export function resolveCanonicalSignalPaths(
  base: string,
  locale: Locale,
  item: SignalItem
): { canonicalUrl: string; markdownUrl: string | null } {
  const trimmedId = item.id.trim();
  if (VALID_SIGNAL_ID_RE.test(trimmedId)) {
    const seoSlug =
      item.slug ||
      buildSignalSeoSlug({
        id: trimmedId,
        titleOrig: item.titleOrig,
        title: item.title,
        metricsBadge: item.metricsBadge,
      });
    const canonicalUrl = buildSignalDetailUrl({
      siteUrl: base,
      locale,
      signalId: trimmedId,
      slug: seoSlug,
    });
    return {
      canonicalUrl,
      markdownUrl: `${canonicalUrl}.md`,
    };
  }
  return {
    canonicalUrl: buildSignalPermalink({
      siteUrl: base,
      locale,
      dateKey: item.dateKey,
      signalId: item.id,
    }),
    markdownUrl: null,
  };
}

export function computeGeoSignalPriorityScore(
  item: Pick<
    SignalItem,
    | "id"
    | "score"
    | "dateKey"
    | "category"
    | "metricType"
    | "sourcePlatform"
    | "hasDossier"
  >,
  options?: {
    referenceDateKey?: string;
    dossierMetaById?: Record<string, LlmsDossierSummary>;
  }
): number {
  let score = Number.isFinite(item.score) ? item.score : 7.0;

  // Commercial demand weighting calibrated on 32-day production CTR (revenue 72.7%, Acquire 3.59x, TrustMRR 2.00x, HN 0.14x)
  const isRev = item.category === "revenue" || item.metricType === "revenue";
  if (isRev) score += 1.65;
  if (item.sourcePlatform === "acquire" || item.sourcePlatform === "empireflippers")
    score += 1.35;
  else if (item.sourcePlatform === "microns") score += 1.2;
  else if (item.sourcePlatform === "trustmrr") score += 1.1;
  else if (item.sourcePlatform === "skool") score += 0.95;
  else if (
    item.sourcePlatform === "shopifyapps" ||
    item.sourcePlatform === "apify"
  ) {
    score += 0.75;
  } else if (
    item.sourcePlatform === "indiehackers" ||
    item.sourcePlatform === "appstore"
  ) {
    score += 0.55;
  } else if (
    item.sourcePlatform === "reddit" &&
    (isRev || item.category === "pain_point")
  ) {
    score += 0.5;
  }

  if (item.category === "pain_point") score += 0.45;
  if (item.hasDossier || Boolean(options?.dossierMetaById?.[item.id])) {
    score += 0.85;
  }

  // Penalize low-CTR generic unmonetized tech/launch items so they don't dilute the 50-item RAG window
  if (
    item.sourcePlatform === "hackernews" &&
    !isRev &&
    item.category !== "pain_point"
  ) {
    score -= 1.25;
  } else if (
    item.sourcePlatform === "producthunt" &&
    item.category === "launch" &&
    !isRev
  ) {
    score -= 0.7;
  }

  // Gentle recency bonus so fresh weekly cases rank ahead of stale ones at equal commercial tier
  if (options?.referenceDateKey && /^\d{4}-\d{2}-\d{2}$/.test(item.dateKey)) {
    const refMs = Date.parse(`${options.referenceDateKey}T00:00:00Z`);
    const itemMs = Date.parse(`${item.dateKey}T00:00:00Z`);
    if (Number.isFinite(refMs) && Number.isFinite(itemMs)) {
      const ageDays = Math.max(0, (refMs - itemMs) / 86_400_000);
      if (ageDays <= 7) score += 0.9;
      else if (ageDays <= 21) score += 0.45;
    }
  }

  return Number(score.toFixed(3));
}

export function prioritizeSignalsForGeoContext(
  items: readonly SignalItem[],
  options?: {
    limit?: number;
    referenceDateKey?: string;
    dossierMetaById?: Record<string, LlmsDossierSummary>;
  }
): SignalItem[] {
  const cap = Math.max(1, Math.floor(options?.limit ?? 50));
  const seen = new Set<string>();
  const scored: Array<{
    item: SignalItem;
    geoScore: number;
    isLowRoiNoise: boolean;
  }> = [];

  for (const item of items) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    const isRev = item.category === "revenue" || item.metricType === "revenue";
    const isLowRoiNoise =
      !isRev &&
      item.category !== "pain_point" &&
      !item.hasDossier &&
      !options?.dossierMetaById?.[item.id] &&
      (item.sourcePlatform === "hackernews" ||
        (item.sourcePlatform === "producthunt" && item.category === "launch"));
    scored.push({
      item,
      geoScore: computeGeoSignalPriorityScore(item, options),
      isLowRoiNoise,
    });
  }

  scored.sort(
    (a, b) =>
      b.geoScore - a.geoScore ||
      b.item.dateKey.localeCompare(a.item.dateKey) ||
      b.item.score - a.item.score
  );

  // Cap unmonetized generic HN/PH launch items at <= 20% of the GEO window when commercial items exist
  const maxNoise = Math.max(2, Math.floor(cap * 0.2));
  const selected: SignalItem[] = [];
  const deferredNoise: SignalItem[] = [];
  let noiseCount = 0;

  for (const entry of scored) {
    if (selected.length >= cap) break;
    if (entry.isLowRoiNoise && noiseCount >= maxNoise) {
      deferredNoise.push(entry.item);
      continue;
    }
    if (entry.isLowRoiNoise) noiseCount += 1;
    selected.push(entry.item);
  }

  for (const fallbackItem of deferredNoise) {
    if (selected.length >= cap) break;
    selected.push(fallbackItem);
  }

  return selected;
}
