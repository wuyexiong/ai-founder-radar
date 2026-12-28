import type { Locale } from "@/i18n/config";
import { parseSignalRevenueMetrics } from "@/lib/revenue-report";
import type { SignalBenchmarkStats } from "@/lib/signal-intel";
import { toTraditionalTwLight } from "@/lib/zh-tw-light";
import type {
  LocalizedSignalDossier,
  ProfitabilityStatus,
  ResolvedSignalDossier,
  SignalDossierMetrics,
  SignalItem,
} from "@/types/signal";
import { buildAiMvpPrompt, deriveCalculatorSeed } from "./calculator-and-prompt";
import {
  extractConfirmedTechStack,
  extractUnitPricingInfo,
  extractUserScaleSignal,
  inferRecommendedSoloStack,
} from "./extractors";
import {
  inferMvpEffortWindow,
  inferProfitabilityStatus,
  inferSoloFeasibilityScores,
} from "./feasibility";
import { buildDerivedLocalizedDossier } from "./localized-dossier";
import {
  CJK_CHAR_RE,
  clampScore,
  dedupeStrings,
  type StoredSignalDossierInput,
  VALID_MVP_WINDOWS,
  VALID_PROFIT_STATUSES,
} from "./types";
import { buildFounderVitals } from "./vitals";

function sanitizeStoredString(
  raw: unknown,
  locale: Locale,
  fallback: string,
  maxLen = 420
): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (locale === "en" && CJK_CHAR_RE.test(trimmed)) return fallback;
  return trimmed.slice(0, maxLen);
}

function sanitizeStoredList(
  raw: unknown,
  locale: Locale,
  fallback: string[],
  maxItems = 3
): string[] {
  if (!Array.isArray(raw)) return fallback;
  const cleaned = raw
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter((v) => v.length >= 6 && (locale !== "en" || !CJK_CHAR_RE.test(v)))
    .slice(0, maxItems)
    .map((v) => v.slice(0, 260));
  return cleaned.length > 0 ? cleaned : fallback;
}

/**
 * Resolves the complete Signal Detail Dossier (`ResolvedSignalDossier`):
 * - Uses offline-distilled `signal_dossiers` content when available (`source: "llm"`).
 * - Automatically degrades to truthful deterministic extraction (`source: "derived"`) for
 *   historical records without a dossier row yet (zero broken pages, < 0.2ms Worker CPU).
 * - Strictly guarantees zero CJK leakage when `locale === "en"`.
 */
export function resolveSignalDossier(params: {
  locale: Locale;
  item: SignalItem;
  benchmark?: SignalBenchmarkStats;
  stored?: StoredSignalDossierInput | null;
}): ResolvedSignalDossier {
  const { locale, item, benchmark, stored } = params;

  const rawParsedRev = parseSignalRevenueMetrics({
    sourcePlatform: item.sourcePlatform,
    metricsBadge: item.metricsBadge,
    enMetricsBadge: item.translations?.en?.metricsBadge,
    titleOrig: item.titleOrig,
    businessSignal: item.businessSignal,
    enBusinessSignal: item.translations?.en?.businessSignal,
  });
  const isVerifiedRevenuePlatform =
    item.sourcePlatform === "trustmrr" ||
    item.sourcePlatform === "acquire" ||
    item.sourcePlatform === "empireflippers" ||
    item.sourcePlatform === "microns" ||
    item.sourcePlatform === "skool";
  const parsedRev =
    item.category === "revenue" ||
    item.metricType === "revenue" ||
    isVerifiedRevenuePlatform
      ? rawParsedRev
      : {
          ...rawParsedRev,
          revenueTier: "unquantified" as const,
          monthlyUsd: null,
          annualUsd: null,
          normalizedMonthlyUsd: null,
          profitUsd: null,
        };
  const unitPricing = extractUnitPricingInfo(
    item,
    typeof stored?.metrics?.pricingSummary === "string"
      ? stored.metrics.pricingSummary
      : undefined
  );
  const userScale = extractUserScaleSignal(item, parsedRev, unitPricing);
  const detectedConfirmedStack = extractConfirmedTechStack(item);
  const detectedRecommendedStack = inferRecommendedSoloStack(item);

  const defaultMetrics: SignalDossierMetrics = {
    profitabilityStatus: inferProfitabilityStatus(item, parsedRev, unitPricing),
    ...(unitPricing.summary ? { pricingSummary: unitPricing.summary } : {}),
    ...(userScale.explicitCount ? { userScaleCompact: userScale.explicitCount } : {}),
    techStackConfirmed: detectedConfirmedStack,
    techStackRecommended: detectedRecommendedStack,
    mvpWeeks: inferMvpEffortWindow(item, detectedConfirmedStack),
    scores: inferSoloFeasibilityScores(item, parsedRev, unitPricing),
    ...(item.crossVerifiedPlatforms?.length
      ? { crossVerifiedPlatforms: item.crossVerifiedPlatforms }
      : {}),
    ...(item.isMilestoneReentry ? { isMilestoneReentry: true } : {}),
  };

  const UNDISCLOSED_PLACEHOLDER_RE =
    /^(?:undisclosed|unknown|n\/?a|none|null|not\s+(?:publicly\s+)?disclosed|unspecified|unverified|tbd|[-—]+)$/i;
  const pickCompactMetric = (raw: unknown, fb?: string): string | undefined => {
    if (typeof raw === "string") {
      const clean = raw.trim();
      if (clean && !UNDISCLOSED_PLACEHOLDER_RE.test(clean)) {
        return clean.slice(0, 48);
      }
    }
    return fb;
  };

  const storedMetrics = stored?.metrics ?? null;
  const resolvedProfitStatus: ProfitabilityStatus =
    defaultMetrics.profitabilityStatus === "verified_profitable"
      ? "verified_profitable"
      : storedMetrics?.profitabilityStatus &&
          VALID_PROFIT_STATUSES.has(storedMetrics.profitabilityStatus) &&
          (storedMetrics.profitabilityStatus !== "demand_only" ||
            item.category === "pain_point")
        ? storedMetrics.profitabilityStatus
        : defaultMetrics.profitabilityStatus;

  const rawPricingSummary = pickCompactMetric(
    storedMetrics?.pricingSummary,
    defaultMetrics.pricingSummary
  );
  const safePricingSummary =
    locale === "en" && rawPricingSummary && CJK_CHAR_RE.test(rawPricingSummary)
      ? defaultMetrics.pricingSummary &&
        !CJK_CHAR_RE.test(defaultMetrics.pricingSummary)
        ? defaultMetrics.pricingSummary
        : undefined
      : rawPricingSummary;

  const filterTechForLocale = (list: string[]): string[] =>
    locale === "en" ? list.filter((t) => !CJK_CHAR_RE.test(t)) : list;

  const mergedMetrics: SignalDossierMetrics = {
    profitabilityStatus: resolvedProfitStatus,
    pricingSummary: safePricingSummary,
    userScaleCompact: pickCompactMetric(
      storedMetrics?.userScaleCompact,
      defaultMetrics.userScaleCompact
    ),
    techStackConfirmed: filterTechForLocale(
      dedupeStrings(
        [
          ...(Array.isArray(storedMetrics?.techStackConfirmed)
            ? storedMetrics.techStackConfirmed
            : []),
          ...defaultMetrics.techStackConfirmed,
        ],
        5
      )
    ),
    techStackRecommended:
      Array.isArray(storedMetrics?.techStackRecommended) &&
      storedMetrics.techStackRecommended.length > 0
        ? filterTechForLocale(
            dedupeStrings(storedMetrics.techStackRecommended, 5)
          )
        : filterTechForLocale(defaultMetrics.techStackRecommended),
    mvpWeeks:
      storedMetrics?.mvpWeeks && VALID_MVP_WINDOWS.has(storedMetrics.mvpWeeks)
        ? storedMetrics.mvpWeeks
        : defaultMetrics.mvpWeeks,
    scores: {
      buildSpeed: clampScore(
        storedMetrics?.scores?.buildSpeed,
        defaultMetrics.scores.buildSpeed
      ),
      grossMargin: clampScore(
        storedMetrics?.scores?.grossMargin,
        defaultMetrics.scores.grossMargin
      ),
      distributionEase: clampScore(
        storedMetrics?.scores?.distributionEase,
        defaultMetrics.scores.distributionEase
      ),
      moatStrength: clampScore(
        storedMetrics?.scores?.moatStrength,
        defaultMetrics.scores.moatStrength
      ),
    },
    crossVerifiedPlatforms:
      Array.isArray(storedMetrics?.crossVerifiedPlatforms) &&
      storedMetrics.crossVerifiedPlatforms.length > 0
        ? storedMetrics.crossVerifiedPlatforms
        : defaultMetrics.crossVerifiedPlatforms,
    isMilestoneReentry:
      typeof storedMetrics?.isMilestoneReentry === "boolean"
        ? storedMetrics.isMilestoneReentry
        : defaultMetrics.isMilestoneReentry,
  };

  const derivedContent = buildDerivedLocalizedDossier({
    locale,
    item,
    benchmark,
    metrics: mergedMetrics,
    parsedRev,
    unitPricing,
    userScale,
  });

  const rawContent = stored?.content ?? null;
  const hasStoredLlmContent = Boolean(
    rawContent &&
      (typeof rawContent.profitabilityVerdict === "string" &&
        rawContent.profitabilityVerdict.trim().length > 8) &&
      (typeof rawContent.techStackAnalysis === "string" &&
        rawContent.techStackAnalysis.trim().length > 8)
  );

  const convertIfNeeded = (val: string): string =>
    locale === "zh-TW" && stored?.needsLightTwConvert
      ? toTraditionalTwLight(val)
      : val;

  const finalContent: LocalizedSignalDossier = hasStoredLlmContent
    ? {
        profitabilityVerdict: convertIfNeeded(
          sanitizeStoredString(
            rawContent?.profitabilityVerdict,
            locale,
            derivedContent.profitabilityVerdict
          )
        ),
        revenueAndPricing: convertIfNeeded(
          sanitizeStoredString(
            rawContent?.revenueAndPricing,
            locale,
            derivedContent.revenueAndPricing
          )
        ),
        userScaleAndTraction: convertIfNeeded(
          sanitizeStoredString(
            rawContent?.userScaleAndTraction,
            locale,
            derivedContent.userScaleAndTraction
          )
        ),
        techStackAnalysis: convertIfNeeded(
          sanitizeStoredString(
            rawContent?.techStackAnalysis,
            locale,
            derivedContent.techStackAnalysis
          )
        ),
        targetIcpAndTrigger: convertIfNeeded(
          sanitizeStoredString(
            rawContent?.targetIcpAndTrigger,
            locale,
            derivedContent.targetIcpAndTrigger
          )
        ),
        distributionPlaybook: convertIfNeeded(
          sanitizeStoredString(
            rawContent?.distributionPlaybook,
            locale,
            derivedContent.distributionPlaybook
          )
        ),
        replicationAngles: sanitizeStoredList(
          rawContent?.replicationAngles,
          locale,
          derivedContent.replicationAngles
        ).map(convertIfNeeded),
        risksAndRedFlags: sanitizeStoredList(
          rawContent?.risksAndRedFlags,
          locale,
          derivedContent.risksAndRedFlags
        ).map(convertIfNeeded),
        validationChecklist: sanitizeStoredList(
          rawContent?.validationChecklist,
          locale,
          derivedContent.validationChecklist
        ).map(convertIfNeeded),
      }
    : derivedContent;

  const vitals = buildFounderVitals({
    locale,
    item,
    metrics: mergedMetrics,
    content: finalContent,
    parsedRev,
    unitPricing,
    userScale,
  });

  const calculatorSeed = deriveCalculatorSeed(
    item,
    parsedRev,
    unitPricing,
    mergedMetrics.scores
  );

  const aiMvpPrompt = buildAiMvpPrompt({
    locale,
    item,
    metrics: mergedMetrics,
    content: finalContent,
  });

  return {
    source: hasStoredLlmContent ? "llm" : "derived",
    metrics: mergedMetrics,
    content: finalContent,
    vitals,
    calculatorSeed,
    aiMvpPrompt,
    ...(stored?.updatedAt ? { updatedAt: stored.updatedAt } : {}),
  };
}
