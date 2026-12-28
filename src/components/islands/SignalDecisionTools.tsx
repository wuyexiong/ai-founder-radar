import { useEffect, useRef, useState } from "preact/hooks";
import type { Locale } from "@/i18n/config";
import type { SignalDecisionToolsCopy } from "@/i18n/signal-detail-copy";
import { trackRadarEvent } from "@/lib/analytics";
import { cn } from "@/lib/utils";
import type { CalculatorSeed } from "@/types/signal";

const TARGET_PRESETS = [1000, 3000, 10000] as const;

export interface SignalDecisionToolsProps {
  calculatorSeed: CalculatorSeed;
  copy: SignalDecisionToolsCopy;
  signalId?: string;
  locale?: Locale;
}

export function SignalDecisionTools({
  calculatorSeed,
  copy,
  signalId,
  locale,
}: SignalDecisionToolsProps) {
  const [targetMrr, setTargetMrr] = useState<number>(
    calculatorSeed.targetMrrUsd
  );
  const [unitPrice, setUnitPrice] = useState<number>(
    calculatorSeed.unitPriceUsd
  );
  const [priceDraft, setPriceDraft] = useState<string>(
    String(calculatorSeed.unitPriceUsd)
  );
  const [convPct, setConvPct] = useState<number>(calculatorSeed.conversionPct);
  const [convDraft, setConvDraft] = useState<string>(
    String(calculatorSeed.conversionPct)
  );
  const inputDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (inputDebounceRef.current) clearTimeout(inputDebounceRef.current);
    };
  }, []);

  const scheduleInputTrack = (field: "unit_price" | "conversion_pct", nextVal: number) => {
    if (inputDebounceRef.current) clearTimeout(inputDebounceRef.current);
    inputDebounceRef.current = setTimeout(() => {
      trackRadarEvent("detail_calculator_use", {
        signal_id: signalId,
        locale,
        action: field,
        value: nextVal,
      });
    }, 700);
  };

  const safePrice = Math.min(
    9999,
    Math.max(1, Number.isFinite(unitPrice) ? unitPrice : 19)
  );
  const safeTarget = Math.max(
    100,
    Number.isFinite(targetMrr) ? targetMrr : 3000
  );
  const safeConv = Math.min(
    50,
    Math.max(0.1, Number.isFinite(convPct) ? convPct : 2)
  );
  const customersNeeded = Math.max(1, Math.ceil(safeTarget / safePrice));
  const monthlyVisitors = Math.ceil(customersNeeded / (safeConv / 100));
  const estNetProfit = Math.round(
    safeTarget * (calculatorSeed.grossMarginPct / 100)
  );

  return (
    <section
      aria-labelledby="solo-calc-heading"
      className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs dark:border-slate-800 dark:bg-[#111827]"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2
          id="solo-calc-heading"
          className="text-xs font-bold tracking-tight text-slate-900 dark:text-white"
        >
          {copy.calcTitle}
        </h2>
        <span className="font-mono text-[11px] font-semibold text-slate-500 tabular-nums dark:text-slate-400">
          ${safeTarget.toLocaleString("en-US")}/mo
        </span>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-1.5">
        {TARGET_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => {
              setTargetMrr(preset);
              trackRadarEvent("detail_calculator_use", {
                signal_id: signalId,
                locale,
                action: "preset_target",
                target_mrr: preset,
              });
            }}
            className={cn(
              "rounded-lg border py-1 font-mono text-[11px] font-semibold tabular-nums transition-colors cursor-pointer",
              safeTarget === preset
                ? "border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-white dark:text-slate-950"
                : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-white dark:border-slate-700 dark:bg-slate-900/70 dark:text-slate-300"
            )}
          >
            ${preset >= 1000 ? `${preset / 1000}k` : preset}
          </button>
        ))}
      </div>

      <div className="mt-2.5 grid grid-cols-2 gap-2">
        <label className="block">
          <span className="block text-[11px] text-slate-500 dark:text-slate-400">
            {copy.calcPriceLabel}
          </span>
          <input
            type="number"
            min={1}
            max={9999}
            step={1}
            value={priceDraft}
            onInput={(e) => {
              const raw = e.currentTarget.value;
              setPriceDraft(raw);
              const v = Number(raw);
              if (raw.trim() !== "" && Number.isFinite(v) && v > 0) {
                const clamped = Math.min(9999, v);
                setUnitPrice(clamped);
                scheduleInputTrack("unit_price", clamped);
              }
            }}
            onBlur={() => {
              setPriceDraft(String(safePrice));
            }}
            className="mt-1 h-8 w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 font-mono text-xs text-slate-900 tabular-nums focus:border-slate-400 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </label>
        <label className="block">
          <span className="block text-[11px] text-slate-500 dark:text-slate-400">
            {copy.calcConvLabel}
          </span>
          <input
            type="number"
            min={0.1}
            max={50}
            step={0.5}
            value={convDraft}
            onInput={(e) => {
              const raw = e.currentTarget.value;
              setConvDraft(raw);
              const v = Number(raw);
              if (raw.trim() !== "" && Number.isFinite(v) && v > 0) {
                const clamped = Math.min(50, Math.max(0.1, v));
                setConvPct(clamped);
                scheduleInputTrack("conversion_pct", clamped);
              }
            }}
            onBlur={() => {
              setConvDraft(String(safeConv));
            }}
            className="mt-1 h-8 w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 font-mono text-xs text-slate-900 tabular-nums focus:border-slate-400 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          />
        </label>
      </div>

      <div className="mt-3 grid grid-cols-3 divide-x divide-slate-200/80 rounded-xl border border-slate-200/80 bg-slate-50/60 py-2.5 text-center tabular-nums dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900/50">
        <div className="px-1.5">
          <div className="font-mono text-sm font-bold text-slate-900 dark:text-white">
            {customersNeeded.toLocaleString("en-US")}
          </div>
          <div className="mt-0.5 text-[10px] leading-tight text-slate-500 dark:text-slate-400">
            {calculatorSeed.isOneOff
              ? copy.calcSalesPerMonthLabel
              : copy.calcCustomersLabel}
          </div>
        </div>
        <div className="px-1.5">
          <div className="font-mono text-sm font-bold text-slate-900 dark:text-white">
            {monthlyVisitors >= 1000
              ? `${(monthlyVisitors / 1000).toFixed(1)}k`
              : monthlyVisitors.toLocaleString("en-US")}
          </div>
          <div className="mt-0.5 text-[10px] leading-tight text-slate-500 dark:text-slate-400">
            {copy.calcVisitorsLabel}
          </div>
        </div>
        <div className="px-1.5">
          <div className="font-mono text-sm font-bold text-emerald-700 dark:text-emerald-300">
            $
            {estNetProfit >= 1000
              ? `${(estNetProfit / 1000).toFixed(1)}k`
              : estNetProfit}
          </div>
          <div className="mt-0.5 text-[10px] leading-tight text-slate-500 dark:text-slate-400">
            {copy.calcEstNetLabel}
          </div>
        </div>
      </div>
      <p className="mt-1.5 text-right font-mono text-[10px] text-slate-400 dark:text-slate-500">
        ~{calculatorSeed.grossMarginPct}% {copy.calcMarginNote}
      </p>
    </section>
  );
}
