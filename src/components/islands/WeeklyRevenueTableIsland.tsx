import { Fragment } from "preact";
import { useMemo, useState } from "preact/hooks";
import type { Locale } from "@/i18n/config";
import type { NewsletterIslandCopy } from "@/i18n/island-copy";
import type { WeeklyReportTableCopy } from "@/i18n/weekly-report-copy";
import { trackRadarEvent } from "@/lib/analytics";
import { copyTextToClipboard } from "@/lib/clipboard";
import { formatCompactUsd } from "@/lib/revenue-report/iso-week-and-parser";
import type { RevenueVerificationTier } from "@/lib/revenue-report/types";
import { cn, shouldFollowSignalDetailLink } from "@/lib/utils";
import type { SourcePlatform } from "@/types/signal";
import { NewsletterCard } from "./NewsletterCard";

export interface ClientWeeklyRevenueRow {
  id: string;
  slug: string;
  title: string;
  biz: string;
  badge: string;
  date: string; // MM-DD
  src: SourcePlatform;
  proof: RevenueVerificationTier;
  tier: "indie" | "scale";
  mrr: number;
  profit?: number;
  score: number;
  hasDossier?: boolean;
  topics: string[];
}

export interface ClientTopicOption {
  slug: string;
  label: string;
  count: number;
}

interface WeeklyRevenueTableIslandProps {
  locale: Locale;
  weekKey: string;
  rows: ClientWeeklyRevenueRow[];
  platformLabels: Partial<Record<SourcePlatform, string>>;
  topicOptions: ClientTopicOption[];
  copy: WeeklyReportTableCopy;
  threadText: string;
  newsletterCopy?: NewsletterIslandCopy;
  turnstileSiteKey?: string;
}

type TierFilter = "indie" | "scale" | "all";
type ProofFilter = "all" | "stripe_verified" | "marketplace_verified" | "founder_disclosed";
type MrrBandFilter = "all" | "under_1k" | "1k_10k" | "10k_50k" | "50k_plus";
type SortKey = "revenue" | "score";

function matchesMrrBand(mrr: number, band: MrrBandFilter): boolean {
  if (band === "all") return true;
  if (band === "under_1k") return mrr < 1_000;
  if (band === "1k_10k") return mrr >= 1_000 && mrr < 10_000;
  if (band === "10k_50k") return mrr >= 10_000 && mrr < 50_000;
  return mrr >= 50_000;
}

function proofBadgeTone(tier: RevenueVerificationTier): string {
  if (tier === "stripe_verified") {
    return "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300";
  }
  if (tier === "marketplace_verified") {
    return "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-300";
  }
  return "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300";
}

export function WeeklyRevenueTableIsland({
  locale,
  weekKey,
  rows,
  platformLabels,
  topicOptions,
  copy,
  threadText,
  newsletterCopy,
  turnstileSiteKey,
}: WeeklyRevenueTableIslandProps) {
  const hasIndie = rows.some((r) => r.tier === "indie");
  const [tier, setTier] = useState<TierFilter>(hasIndie ? "indie" : "all");
  const [proof, setProof] = useState<ProofFilter>("all");
  const [mrrBand, setMrrBand] = useState<MrrBandFilter>("all");
  const [topic, setTopic] = useState<string>("all");
  const [sortBy, setSortBy] = useState<SortKey>("revenue");
  const [copiedThread, setCopiedThread] = useState(false);

  const indieCount = useMemo(
    () => rows.filter((r) => r.tier === "indie").length,
    [rows]
  );
  const scaleCount = useMemo(
    () => rows.filter((r) => r.tier === "scale").length,
    [rows]
  );

  const filteredRows = useMemo(() => {
    const out = rows.filter((r) => {
      if (tier !== "all" && r.tier !== tier) return false;
      if (proof !== "all" && r.proof !== proof) return false;
      if (!matchesMrrBand(r.mrr, mrrBand)) return false;
      if (topic !== "all" && !r.topics.includes(topic)) return false;
      return true;
    });

    out.sort((a, b) => {
      if (sortBy === "score") {
        return b.score - a.score || b.mrr - a.mrr;
      }
      return b.mrr - a.mrr || b.score - a.score;
    });
    return out;
  }, [rows, tier, proof, mrrBand, topic, sortBy]);

  const handleCopyThread = async () => {
    const ok = await copyTextToClipboard(threadText);
    if (ok) {
      setCopiedThread(true);
      trackRadarEvent("weekly_report_copy_thread", {
        locale,
        week_key: weekKey,
      });
      setTimeout(() => setCopiedThread(false), 2500);
    }
  };

  const handleReset = () => {
    setTier(hasIndie ? "indie" : "all");
    setProof("all");
    setMrrBand("all");
    setTopic("all");
    setSortBy("revenue");
  };

  const countText = copy.showingCount
    .replace("{count}", String(filteredRows.length))
    .replace("{total}", String(rows.length));

  return (
    <div class="space-y-4">
      {/* Primary Tier Tabs + Sort & Copy Thread */}
      <div class="flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="tablist"
          class="inline-flex flex-wrap items-center gap-1 rounded-xl border border-slate-200/90 bg-slate-100/80 p-1 dark:border-slate-800 dark:bg-slate-900/80"
        >
          {(
            [
              ["indie", `${copy.tierIndie} (${indieCount})`],
              ["scale", `${copy.tierScale} (${scaleCount})`],
              ["all", `${copy.tierAll} (${rows.length})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tier === key}
              onClick={() => {
                setTier(key);
                if (key === "indie" && mrrBand === "50k_plus") {
                  setMrrBand("all");
                } else if (key === "scale" && mrrBand !== "all" && mrrBand !== "50k_plus") {
                  setMrrBand("all");
                }
                trackRadarEvent("weekly_report_filter", {
                  locale,
                  week_key: weekKey,
                  filter_type: "tier",
                  filter_value: key,
                });
              }}
              class={cn(
                "rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer",
                tier === key
                  ? "bg-white text-slate-900 shadow-2xs dark:bg-slate-800 dark:text-white"
                  : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const nextSort = sortBy === "revenue" ? "score" : "revenue";
              setSortBy(nextSort);
              trackRadarEvent("weekly_report_filter", {
                locale,
                week_key: weekKey,
                filter_type: "sort",
                filter_value: nextSort,
              });
            }}
            class="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:text-blue-600 cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-slate-600"
          >
            {sortBy === "revenue" ? copy.sortRevenue : copy.sortScore}
          </button>

          <button
            type="button"
            onClick={handleCopyThread}
            class={cn(
              "rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer",
              copiedThread
                ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300"
                : "border-slate-900 bg-slate-900 text-white hover:bg-slate-800 dark:border-blue-500/40 dark:bg-blue-600 dark:hover:bg-blue-500"
            )}
          >
            {copiedThread ? copy.copiedThreadBtn : copy.copyThreadBtn}
          </button>
        </div>
      </div>

      {/* Secondary Filters: Proof + MRR Band + Niche */}
      <div class="flex flex-col gap-2.5 rounded-xl border border-slate-200/80 bg-slate-50/75 p-3 dark:border-slate-800/90 dark:bg-slate-900/50">
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="mr-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            {copy.proofLabel}:
          </span>
          {(
            [
              ["all", copy.proofAll],
              ["stripe_verified", copy.proofLabels.stripe_verified],
              ["marketplace_verified", copy.proofLabels.marketplace_verified],
              ["founder_disclosed", copy.proofLabels.founder_disclosed],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setProof(key);
                trackRadarEvent("weekly_report_filter", {
                  locale,
                  week_key: weekKey,
                  filter_type: "proof",
                  filter_value: key,
                });
              }}
              class={cn(
                "rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer",
                proof === key
                  ? "border-blue-500 bg-blue-50 text-blue-700 dark:border-blue-400/60 dark:bg-blue-500/20 dark:text-blue-300"
                  : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div class="flex flex-wrap items-center gap-1.5">
          <span class="mr-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            {copy.mrrRangeLabel}:
          </span>
          {(
            [
              ["all", copy.mrrAll],
              ["under_1k", copy.mrrUnder1k],
              ["1k_10k", copy.mrr1kTo10k],
              ["10k_50k", copy.mrr10kTo50k],
              ["50k_plus", copy.mrr50kPlus],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setMrrBand(key);
                if (key === "50k_plus" && tier === "indie") setTier("all");
                if (
                  (key === "under_1k" || key === "1k_10k" || key === "10k_50k") &&
                  tier === "scale"
                ) {
                  setTier("all");
                }
                trackRadarEvent("weekly_report_filter", {
                  locale,
                  week_key: weekKey,
                  filter_type: "mrr_band",
                  filter_value: key,
                });
              }}
              class={cn(
                "rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium transition-colors cursor-pointer",
                mrrBand === key
                  ? "border-emerald-500 bg-emerald-50 text-emerald-700 dark:border-emerald-400/60 dark:bg-emerald-500/20 dark:text-emerald-300"
                  : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {topicOptions.length > 0 && (
          <div class="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setTopic("all");
                trackRadarEvent("weekly_report_filter", {
                  locale,
                  week_key: weekKey,
                  filter_type: "topic",
                  filter_value: "all",
                });
              }}
              class={cn(
                "rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer",
                topic === "all"
                  ? "border-slate-900 bg-slate-900 text-white dark:border-slate-200 dark:bg-slate-100 dark:text-slate-900"
                  : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              )}
            >
              {copy.topicAll}
            </button>
            {topicOptions.map((opt) => (
              <button
                key={opt.slug}
                type="button"
                onClick={() => {
                  setTopic(opt.slug);
                  trackRadarEvent("weekly_report_filter", {
                    locale,
                    week_key: weekKey,
                    filter_type: "topic",
                    filter_value: opt.slug,
                  });
                }}
                class={cn(
                  "rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer",
                  topic === opt.slug
                    ? "border-slate-900 bg-slate-900 text-white dark:border-slate-200 dark:bg-slate-100 dark:text-slate-900"
                    : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                )}
              >
                {opt.label} ({opt.count})
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Count bar */}
      <div class="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
        <span>{countText}</span>
        {(proof !== "all" || mrrBand !== "all" || topic !== "all") && (
          <button
            type="button"
            onClick={handleReset}
            class="font-medium text-blue-600 hover:underline cursor-pointer dark:text-blue-400"
          >
            {copy.resetFilters}
          </button>
        )}
      </div>

      {/* Responsive Table */}
      {filteredRows.length === 0 ? (
        <div class="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center dark:border-slate-700 dark:bg-[#111827]">
          <p class="text-sm text-slate-500 dark:text-slate-400">
            {copy.emptyFilter}
          </p>
          <button
            type="button"
            onClick={handleReset}
            class="mt-3 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
          >
            {copy.resetFilters}
          </button>
        </div>
      ) : (
        <div class="overflow-x-auto rounded-xl border border-slate-200/90 bg-white shadow-2xs dark:border-slate-800 dark:bg-[#111827]">
          <table class="min-w-full divide-y divide-slate-200/80 text-left text-sm dark:divide-slate-800">
            <thead class="bg-slate-50/90 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:bg-slate-900/70 dark:text-slate-400">
              <tr>
                <th class="w-10 px-3.5 py-2.5 text-right">{copy.colRank}</th>
                <th class="px-3.5 py-2.5">{copy.colProduct}</th>
                <th class="hidden px-3.5 py-2.5 sm:table-cell">
                  {copy.colProof}
                </th>
                <th class="px-3.5 py-2.5 text-right">{copy.colEstMonthly}</th>
                <th class="hidden px-3.5 py-2.5 md:table-cell">
                  {copy.colReported}
                </th>
                <th class="w-16 px-3.5 py-2.5 text-right">{copy.colScore}</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100 dark:divide-slate-800/80">
              {filteredRows.map((row, idx) => (
                <Fragment key={row.id}>
                  <tr class="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                    <td class="px-3.5 py-3 text-right font-mono text-xs font-bold text-slate-400 tabular-nums dark:text-slate-500">
                      {idx + 1}
                    </td>
                    <td class="max-w-md px-3.5 py-3">
                      <a
                        href={`/${locale}/signal/${encodeURIComponent(row.slug)}`}
                        rel={
                          !shouldFollowSignalDetailLink(row)
                            ? "nofollow"
                            : undefined
                        }
                        onClick={() =>
                          trackRadarEvent("weekly_report_product_click", {
                            signal_id: row.id,
                            tier: row.tier,
                            proof: row.proof,
                            mrr: row.mrr,
                            score: row.score,
                            rank: idx + 1,
                            week_key: weekKey,
                            locale,
                          })
                        }
                        class="font-semibold text-slate-900 transition-colors hover:text-blue-600 dark:text-slate-100 dark:hover:text-blue-400"
                      >
                        {row.title}
                      </a>
                      <p class="mt-0.5 line-clamp-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                        {row.biz}
                      </p>
                      <div class="mt-1.5 flex flex-wrap items-center gap-1.5 sm:hidden">
                        <span
                          class={cn(
                            "inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold",
                            proofBadgeTone(row.proof)
                          )}
                        >
                          {copy.proofLabels[row.proof]}
                        </span>
                        <span class="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {row.badge}
                        </span>
                      </div>
                    </td>
                    <td class="hidden whitespace-nowrap px-3.5 py-3 align-top sm:table-cell">
                      <span
                        class={cn(
                          "inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold",
                          proofBadgeTone(row.proof)
                        )}
                      >
                        {copy.proofLabels[row.proof]}
                      </span>
                      <div class="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                        {platformLabels[row.src] ?? row.src} · {row.date}
                      </div>
                    </td>
                    <td class="whitespace-nowrap px-3.5 py-3 text-right align-top">
                      <div class="font-mono text-sm font-bold text-emerald-600 tabular-nums dark:text-emerald-400">
                        {formatCompactUsd(row.mrr)}
                        <span class="text-[11px] font-medium text-emerald-600/75 dark:text-emerald-400/75">
                          {copy.perMonthSuffix}
                        </span>
                      </div>
                      {row.profit !== undefined && (
                        <div class="mt-0.5 font-mono text-[10.5px] text-slate-400 dark:text-slate-500">
                          {copy.profitPrefix} {formatCompactUsd(row.profit)}
                        </div>
                      )}
                    </td>
                    <td class="hidden whitespace-nowrap px-3.5 py-3 align-top font-mono text-xs text-slate-600 md:table-cell dark:text-slate-300">
                      {row.badge}
                    </td>
                    <td class="whitespace-nowrap px-3.5 py-3 text-right align-top font-mono text-xs font-bold text-slate-700 tabular-nums dark:text-slate-300">
                      {row.score.toFixed(1)}
                    </td>
                  </tr>
                  {newsletterCopy &&
                    idx === Math.min(4, filteredRows.length - 1) && (
                      <tr data-weekly-top5-newsletter="true">
                        <td colSpan={6} class="p-3 sm:p-3.5">
                          <NewsletterCard
                            copy={newsletterCopy}
                            locale={locale}
                            placement="weekly_top5_inline"
                            defaultCadence="weekly"
                            variant="strip"
                            lockCadence
                            turnstileSiteKey={turnstileSiteKey}
                          />
                        </td>
                      </tr>
                    )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
