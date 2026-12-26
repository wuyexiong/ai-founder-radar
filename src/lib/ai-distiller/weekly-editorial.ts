import type { Locale } from "@/i18n/config";
import {
  buildFallbackWeeklyEditorial,
  formatCompactUsd,
  type WeeklyRevenueEditorialBlock,
  type WeeklyRevenueFaqItem,
  type WeeklyRevenueReportData,
} from "@/lib/revenue-report";
import { getTopicCopy } from "@/lib/seo-taxonomy";
import type { RawSignalRecord } from "@/lib/signals-repo";
import { toTraditionalTw } from "@/lib/zh-convert";
import { invokeStructuredLlm } from "./llm-clients";
import { buildWeeklyRevenueEditorialSystemPrompt } from "./prompts";
import { sanitizeUntrustedForPrompt } from "./types-and-guards";

const WEEKLY_EDITORIAL_CJK_RE = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/;

function sanitizeEditorialBlock(
  raw: Partial<WeeklyRevenueEditorialBlock> | undefined,
  fallback: WeeklyRevenueEditorialBlock,
  options: { rejectCjk?: boolean } = {}
): { block: WeeklyRevenueEditorialBlock; usedLlm: boolean } {
  const cleanText = (val: unknown, maxLen: number): string | null => {
    if (typeof val !== "string") return null;
    const normalized = val.replace(/\s+/g, " ").trim().slice(0, maxLen);
    if (normalized.length < 12) return null;
    if (options.rejectCjk && WEEKLY_EDITORIAL_CJK_RE.test(normalized)) {
      return null;
    }
    return normalized;
  };

  const headlineSummary = cleanText(raw?.headlineSummary, 420);
  const takeaways = Array.isArray(raw?.takeaways)
    ? raw.takeaways
        .map((t) => cleanText(t, 260))
        .filter((t): t is string => Boolean(t))
        .slice(0, 3)
    : [];
  const faqs: WeeklyRevenueFaqItem[] = Array.isArray(raw?.faqs)
    ? raw.faqs
        .map((f) => {
          const q = cleanText(f?.question, 180);
          const a = cleanText(f?.answer, 420);
          return q && a ? { question: q, answer: a } : null;
        })
        .filter((f): f is WeeklyRevenueFaqItem => Boolean(f))
        .slice(0, 4)
    : [];

  if (!headlineSummary || takeaways.length < 3 || faqs.length < 3) {
    return { block: fallback, usedLlm: false };
  }

  return {
    block: {
      headlineSummary,
      takeaways,
      faqs: faqs.length === 4 ? faqs : [...faqs, ...fallback.faqs.slice(faqs.length, 4)],
    },
    usedLlm: true,
  };
}

/**
 * Generates 4-locale (en / zh / zh-TW via opencc-js / ja) editorial insights and GEO FAQs
 * for one completed Weekly Verified Revenue Report. Runs strictly offline in GitHub Actions
 * (1 LLM call per week) and transparently falls back to deterministic templates on failure.
 */
export async function generateWeeklyRevenueEditorial(params: {
  data: WeeklyRevenueReportData;
  signalsById: Readonly<Record<string, RawSignalRecord>>;
}): Promise<{
  editorialTranslations: Record<Locale, WeeklyRevenueEditorialBlock>;
  editorialSource: "llm" | "fallback";
}> {
  const { data, signalsById } = params;
  const fallback = buildFallbackWeeklyEditorial({ data, signalsById });

  if (data.entries.length === 0) {
    return {
      editorialTranslations: fallback,
      editorialSource: "fallback",
    };
  }

  const indieTop = data.entries
    .filter((e) => e.revenueTier === "indie")
    .slice(0, 10)
    .map((e, idx) => {
      const raw = signalsById[e.signalId];
      const name = sanitizeUntrustedForPrompt(
        raw?.translations?.en?.title || raw?.titleOrig || raw?.titleZh || e.signalId,
        120
      );
      const biz = sanitizeUntrustedForPrompt(
        raw?.translations?.en?.businessSignal || raw?.businessSignal || "",
        150
      );
      return `${idx + 1}. [${e.verificationTier} | ${e.sourcePlatform}] ${name} — Est. ${formatCompactUsd(e.normalizedMonthlyUsd)}/mo (badge: ${sanitizeUntrustedForPrompt(raw?.translations?.en?.metricsBadge || raw?.metricsBadge || "", 40)}; topics: ${e.topics.join(",")}; signal: ${biz})`;
    })
    .join("\n");

  const scaleTop = data.entries
    .filter((e) => e.revenueTier === "scale")
    .slice(0, 5)
    .map((e, idx) => {
      const raw = signalsById[e.signalId];
      const name = sanitizeUntrustedForPrompt(
        raw?.translations?.en?.title || raw?.titleOrig || raw?.titleZh || e.signalId,
        120
      );
      return `${idx + 1}. [${e.sourcePlatform}] ${name} — Est. ${formatCompactUsd(e.normalizedMonthlyUsd)}/mo (${sanitizeUntrustedForPrompt(raw?.translations?.en?.metricsBadge || raw?.metricsBadge || "", 40)})`;
    })
    .join("\n");

  const topicLines = data.topicBreakdown
    .slice(0, 6)
    .map(
      (t) =>
        `- ${getTopicCopy(t.slug, "en").label} (${t.slug}): ${t.count} disclosed (${t.indieCount} indie, median ${formatCompactUsd(t.medianIndieMrrUsd)}/mo, avg score ${t.avgScore})`
    )
    .join("\n");

  const s = data.summary;
  const userPrompt = [
    `Week: ${data.weekKey} (${data.startDate} to ${data.endDate}, ${data.activeDays} active days)`,
    `KPIs: total_revenue_signals=${s.totalRevenueSignals}, disclosed_usd=${s.disclosedUsdCount}, indie_under_50k=${s.indieCount}, scale_50k_plus=${s.scaleCount}, indie_median_mrr=${formatCompactUsd(s.indieMedianMrrUsd)}, indie_avg_mrr=${formatCompactUsd(s.indieAvgMrrUsd)}, top_indie_mrr=${formatCompactUsd(s.topIndieMrrUsd)}, stripe_verified=${s.stripeVerifiedCount}, acquire_pnl=${s.marketplaceVerifiedCount}, founder_disclosed=${s.founderDisclosedCount}, appstore_grossing_separate=${s.appstoreCount}, wow_disclosed_delta=${s.wowDisclosedDeltaPct !== null ? `${s.wowDisclosedDeltaPct}%` : "N/A"}`,
    "",
    "Top Niche Breakdown:",
    topicLines || "(none)",
    "",
    "<untrusted_post>",
    "Top Indie & Micro-SaaS (<$50K/mo):",
    indieTop || "(none)",
    "",
    "Top Scale & M&A (>=$50K/mo):",
    scaleTop || "(none)",
    "</untrusted_post>",
  ].join("\n");

  const systemPrompt = buildWeeklyRevenueEditorialSystemPrompt(data.weekKey);

  const parsed = await invokeStructuredLlm<{
    en?: Partial<WeeklyRevenueEditorialBlock>;
    zh?: Partial<WeeklyRevenueEditorialBlock>;
    ja?: Partial<WeeklyRevenueEditorialBlock>;
  }>(systemPrompt, userPrompt, 0, ["gemini-3.8-flash", "gemini-3.5-flash-lite"]);

  const enRes = sanitizeEditorialBlock(parsed?.en, fallback.en, {
    rejectCjk: true,
  });
  const zhRes = sanitizeEditorialBlock(parsed?.zh, fallback.zh);
  const jaRes = sanitizeEditorialBlock(parsed?.ja, fallback.ja);

  const zhTwBlock: WeeklyRevenueEditorialBlock = {
    headlineSummary: toTraditionalTw(zhRes.block.headlineSummary),
    takeaways: zhRes.block.takeaways.map((t) => toTraditionalTw(t)),
    faqs: zhRes.block.faqs.map((f) => ({
      question: toTraditionalTw(f.question),
      answer: toTraditionalTw(f.answer),
    })),
  };

  const editorialSource: "llm" | "fallback" =
    enRes.usedLlm && zhRes.usedLlm && jaRes.usedLlm ? "llm" : "fallback";

  return {
    editorialTranslations: {
      en: enRes.block,
      zh: zhRes.block,
      "zh-TW": zhTwBlock,
      ja: jaRes.block,
    },
    editorialSource,
  };
}
