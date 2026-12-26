import { resolveSignalDossier } from "@/lib/signal-dossier";
import { deriveTraditionalDossier } from "@/lib/zh-convert";
import type {
  LocalizedSignalDossier,
  MvpEffortWindow,
  ProfitabilityStatus,
  SignalDossierMetrics,
  SignalItem,
  SourcePlatform,
} from "@/types/signal";
import { invokeStructuredLlm } from "./llm-clients";
import { SIGNAL_DOSSIER_SYSTEM_PROMPT } from "./prompts";
import {
  type DistillSignalDossierResult,
  type RawLlmDossierOutput,
  sanitizeUntrustedForPrompt,
} from "./types-and-guards";

const DOSSIER_CJK_RE = /[\u4e00-\u9fff\u3040-\u30ff]/;

function sanitizeDossierLocaleOutput(
  raw: Partial<LocalizedSignalDossier> | undefined,
  fallback: LocalizedSignalDossier,
  options?: { rejectCjk?: boolean }
): { block: LocalizedSignalDossier; filledCount: number } {
  const rejectCjk = Boolean(options?.rejectCjk);
  let filledCount = 0;

  const pickStr = (val: unknown, fb: string, maxLen = 420): string => {
    if (typeof val !== "string") return fb;
    const clean = val.trim();
    if (clean.length < 8) return fb;
    if (rejectCjk && DOSSIER_CJK_RE.test(clean)) return fb;
    filledCount += 1;
    return clean.slice(0, maxLen);
  };

  const pickList = (val: unknown, fb: string[]): string[] => {
    if (!Array.isArray(val)) return fb;
    const list = val
      .filter((v): v is string => typeof v === "string")
      .map((v) => v.trim())
      .filter((v) => v.length >= 6 && (!rejectCjk || !DOSSIER_CJK_RE.test(v)))
      .slice(0, 3)
      .map((v) => v.slice(0, 260));
    if (list.length > 0) {
      filledCount += 1;
      return list;
    }
    return fb;
  };

  const block: LocalizedSignalDossier = {
    profitabilityVerdict: pickStr(
      raw?.profitabilityVerdict,
      fallback.profitabilityVerdict
    ),
    revenueAndPricing: pickStr(
      raw?.revenueAndPricing,
      fallback.revenueAndPricing
    ),
    userScaleAndTraction: pickStr(
      raw?.userScaleAndTraction,
      fallback.userScaleAndTraction
    ),
    techStackAnalysis: pickStr(
      raw?.techStackAnalysis,
      fallback.techStackAnalysis
    ),
    targetIcpAndTrigger: pickStr(
      raw?.targetIcpAndTrigger,
      fallback.targetIcpAndTrigger
    ),
    distributionPlaybook: pickStr(
      raw?.distributionPlaybook,
      fallback.distributionPlaybook
    ),
    replicationAngles: pickList(
      raw?.replicationAngles,
      fallback.replicationAngles
    ),
    risksAndRedFlags: pickList(
      raw?.risksAndRedFlags,
      fallback.risksAndRedFlags
    ),
    validationChecklist: pickList(
      raw?.validationChecklist,
      fallback.validationChecklist
    ),
  };

  return {
    filledCount,
    block,
  };
}

export async function distillSignalDossier(params: {
  item: SignalItem;
  rawSummary?: string;
  rawMetric?: string;
  observedTechStack?: string[];
  crossVerifiedPlatforms?: SourcePlatform[];
  isMilestoneReentry?: boolean;
  callIndex?: number;
}): Promise<DistillSignalDossierResult> {
  const { item } = params;
  const enrichedItem: SignalItem = {
    ...item,
    ...(params.crossVerifiedPlatforms?.length
      ? { crossVerifiedPlatforms: params.crossVerifiedPlatforms }
      : {}),
    ...(params.isMilestoneReentry ? { isMilestoneReentry: true } : {}),
  };

  const zhFallback = resolveSignalDossier({
    locale: "zh",
    item: enrichedItem,
  });
  const enFallback = resolveSignalDossier({
    locale: "en",
    item: {
      ...enrichedItem,
      title: item.translations?.en?.title || item.titleOrig || item.title,
      whatItIs: item.translations?.en?.whatItIs || item.whatItIs,
      businessSignal:
        item.translations?.en?.businessSignal || item.businessSignal,
      indieTakeaway:
        item.translations?.en?.indieTakeaway || item.indieTakeaway,
      metricsBadge: item.translations?.en?.metricsBadge || item.metricsBadge,
    },
  });
  const jaFallback = resolveSignalDossier({
    locale: "ja",
    item: {
      ...enrichedItem,
      title: item.translations?.ja?.title || item.titleOrig || item.title,
      whatItIs: item.translations?.ja?.whatItIs || item.whatItIs,
      businessSignal:
        item.translations?.ja?.businessSignal || item.businessSignal,
      indieTakeaway:
        item.translations?.ja?.indieTakeaway || item.indieTakeaway,
      metricsBadge: item.translations?.ja?.metricsBadge || item.metricsBadge,
    },
  });

  const userPrompt = [
    "Curated Signal & Raw Evidence:",
    "<untrusted_post>",
    `Signal ID: ${item.id}`,
    `Platform: ${item.sourcePlatform} (${sanitizeUntrustedForPrompt(item.sourceSublabel, 80)})`,
    `Category: ${item.category} | MetricType: ${item.metricType} | Score: ${item.score.toFixed(1)}/10`,
    `Metrics Badge: ${sanitizeUntrustedForPrompt(item.metricsBadge, 80)}`,
    ...(params.rawMetric
      ? [`Raw Metric: ${sanitizeUntrustedForPrompt(params.rawMetric, 120)}`]
      : []),
    ...(item.ageBadge ? [`Product Age: ${sanitizeUntrustedForPrompt(item.ageBadge, 60)}`] : []),
    ...(params.crossVerifiedPlatforms && params.crossVerifiedPlatforms.length > 1
      ? [`Cross-Verified Platforms: ${params.crossVerifiedPlatforms.join(", ")}`]
      : []),
    ...(params.isMilestoneReentry ? [`Milestone Re-entry: Yes (significant growth jump)`] : []),
    `Original Title: ${sanitizeUntrustedForPrompt(item.titleOrig, 300)}`,
    `ZH Title: ${sanitizeUntrustedForPrompt(item.titleZh, 200)}`,
    `What It Is: ${sanitizeUntrustedForPrompt(item.whatItIs, 300)}`,
    `Business Signal: ${sanitizeUntrustedForPrompt(item.businessSignal, 360)}`,
    `Indie Takeaway: ${sanitizeUntrustedForPrompt(item.indieTakeaway, 360)}`,
    ...(item.productUrl
      ? [`Product URL: ${sanitizeUntrustedForPrompt(item.productUrl, 200)}`]
      : []),
    `Source URL: ${sanitizeUntrustedForPrompt(item.sourceUrl, 220)}`,
    ...(params.observedTechStack && params.observedTechStack.length > 0
      ? [`Verified Observed Tech Fingerprints: ${params.observedTechStack.join(", ")}`]
      : []),
    ...(params.rawSummary
      ? [`Raw Context Excerpt: ${sanitizeUntrustedForPrompt(params.rawSummary, 1600)}`]
      : []),
    "</untrusted_post>",
  ].join("\n");

  // Prefer fast & reliable gemini-3.1-flash-lite for 3-locale dossiers unless GEMINI_MODEL is explicitly set
  const dossierGeminiModels = process.env.GEMINI_MODEL?.trim()
    ? undefined
    : ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-3.5-flash"];

  const parsed = await invokeStructuredLlm<RawLlmDossierOutput>(
    SIGNAL_DOSSIER_SYSTEM_PROMPT,
    userPrompt,
    params.callIndex ?? 0,
    dossierGeminiModels,
    3600
  );

  const zhNorm = sanitizeDossierLocaleOutput(parsed?.zh, zhFallback.content);
  const enNorm = sanitizeDossierLocaleOutput(parsed?.en, enFallback.content, {
    rejectCjk: true,
  });
  const jaNorm = sanitizeDossierLocaleOutput(parsed?.ja, jaFallback.content);

  const usedLlm =
    zhNorm.filledCount >= 5 && enNorm.filledCount >= 5 && jaNorm.filledCount >= 4;

  // Offline opencc-js conversion for Traditional Chinese (zero extra tokens, zero Worker CPU)
  const zhTwBlock = deriveTraditionalDossier(zhNorm.block);

  const baseMetrics = zhFallback.metrics;
  const rawMetrics = parsed?.metrics;
  const validStatuses = new Set<ProfitabilityStatus>([
    "verified_profitable",
    "revenue_disclosed",
    "early_monetizing",
    "pre_revenue",
    "demand_only",
  ]);
  const validMvp = new Set<MvpEffortWindow>(["1-2w", "2-4w", "1-2m", "2m+"]);
  const clamp15 = (v: unknown, fb: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(5, Math.max(1, Math.round(n))) : fb;
  };
  const cleanStack = (arr: unknown, fallback: string[]): string[] => {
    if (!Array.isArray(arr)) return fallback;
    const cleaned = arr
      .filter((s): s is string => typeof s === "string")
      .map((s) => s.trim().slice(0, 40))
      .filter((s) => s.length >= 2 && !DOSSIER_CJK_RE.test(s))
      .slice(0, 5);
    return cleaned;
  };

  const mergedConfirmed = Array.from(
    new Set([
      ...(params.observedTechStack ?? []),
      ...cleanStack(rawMetrics?.techStackConfirmed, []),
      ...baseMetrics.techStackConfirmed,
    ])
  ).slice(0, 6);
  const recFromLlm = cleanStack(rawMetrics?.techStackRecommended, []);
  const mergedRecommended =
    recFromLlm.length >= 2 ? recFromLlm : baseMetrics.techStackRecommended;

  const UNDISCLOSED_PLACEHOLDER_RE =
    /^(?:undisclosed|unknown|n\/?a|none|null|not\s+(?:publicly\s+)?disclosed|unspecified|unverified|tbd|[-—]+)$/i;
  const cleanMetricCompact = (v: unknown): string | undefined => {
    if (typeof v !== "string") return undefined;
    const trimmed = v.trim();
    if (
      !trimmed ||
      DOSSIER_CJK_RE.test(trimmed) ||
      UNDISCLOSED_PLACEHOLDER_RE.test(trimmed)
    ) {
      return undefined;
    }
    return trimmed.slice(0, 40);
  };
  const llmPricingSummary = cleanMetricCompact(rawMetrics?.pricingSummary);
  const llmUserScaleCompact = cleanMetricCompact(rawMetrics?.userScaleCompact);

  const finalMetrics: SignalDossierMetrics = {
    profitabilityStatus:
      rawMetrics?.profitabilityStatus &&
      validStatuses.has(rawMetrics.profitabilityStatus) &&
      (rawMetrics.profitabilityStatus !== "demand_only" ||
        item.category === "pain_point")
        ? rawMetrics.profitabilityStatus
        : baseMetrics.profitabilityStatus,
    ...(llmPricingSummary
      ? { pricingSummary: llmPricingSummary }
      : baseMetrics.pricingSummary
        ? { pricingSummary: baseMetrics.pricingSummary }
        : {}),
    ...(llmUserScaleCompact
      ? { userScaleCompact: llmUserScaleCompact }
      : baseMetrics.userScaleCompact
        ? { userScaleCompact: baseMetrics.userScaleCompact }
        : {}),
    techStackConfirmed: mergedConfirmed,
    techStackRecommended: mergedRecommended,
    mvpWeeks:
      rawMetrics?.mvpWeeks && validMvp.has(rawMetrics.mvpWeeks)
        ? rawMetrics.mvpWeeks
        : baseMetrics.mvpWeeks,
    scores: {
      buildSpeed: clamp15(
        rawMetrics?.scores?.buildSpeed,
        baseMetrics.scores.buildSpeed
      ),
      grossMargin: clamp15(
        rawMetrics?.scores?.grossMargin,
        baseMetrics.scores.grossMargin
      ),
      distributionEase: clamp15(
        rawMetrics?.scores?.distributionEase,
        baseMetrics.scores.distributionEase
      ),
      moatStrength: clamp15(
        rawMetrics?.scores?.moatStrength,
        baseMetrics.scores.moatStrength
      ),
    },
    ...(params.crossVerifiedPlatforms && params.crossVerifiedPlatforms.length > 1
      ? { crossVerifiedPlatforms: params.crossVerifiedPlatforms }
      : {}),
    ...(params.isMilestoneReentry ? { isMilestoneReentry: true } : {}),
  };

  return {
    usedLlm,
    dossier: {
      signalId: item.id,
      zh: zhNorm.block,
      "zh-TW": zhTwBlock,
      en: enNorm.block,
      ja: jaNorm.block,
      metrics: finalMetrics,
      sourceVersion: 1,
      updatedAt: new Date().toISOString(),
    },
  };
}
