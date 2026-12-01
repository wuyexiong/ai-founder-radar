import Link from "next/link";
import React from "react";
import { PLATFORM_META } from "@/components/signal-card";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import { buildSignalSeoSlug, cn } from "@/lib/utils";
import type { SignalItem } from "@/types/signal";

export function HubBenchmarkTable({
  locale,
  hubLabel,
  rows,
  dict,
  onSelectSignal,
}: {
  locale: Locale;
  hubLabel: string;
  rows: SignalItem[];
  dict: Pick<Dictionary, "hub" | "card">;
  onSelectSignal?: (item: SignalItem) => void;
}) {
  if (rows.length === 0) return null;

  return (
    <div className="mt-4 border-t border-slate-100 pt-4 dark:border-slate-800/80">
      <h2 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        {dict.hub.tableHeading(hubLabel, rows.length)}
      </h2>
      <div className="overflow-x-auto rounded-xl border border-slate-200/80 dark:border-slate-800">
        <table className="w-full min-w-[560px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200/80 bg-slate-50/90 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400">
              <th scope="col" className="px-3 py-2">
                {dict.hub.tableColCase}
              </th>
              <th scope="col" className="px-3 py-2 whitespace-nowrap">
                {dict.hub.tableColMetric}
              </th>
              <th scope="col" className="px-3 py-2 whitespace-nowrap">
                {dict.hub.tableColCategory}
              </th>
              <th scope="col" className="px-3 py-2 whitespace-nowrap">
                {dict.hub.tableColSource}
              </th>
              <th scope="col" className="px-3 py-2 text-right whitespace-nowrap">
                {dict.hub.tableColScore}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white dark:divide-slate-800/70 dark:bg-[#111827]">
            {rows.map((row) => {
              const rowSlug =
                row.slug ||
                buildSignalSeoSlug({
                  id: row.id,
                  titleOrig: row.titleOrig,
                  title: row.title,
                  metricsBadge: row.metricsBadge,
                });
              const rowHref = `/${locale}/signal/${encodeURIComponent(rowSlug)}`;
              const srcMeta = PLATFORM_META[row.sourcePlatform] ?? {
                label: row.sourcePlatform,
                dotClass: "bg-slate-400",
              };
              const metricColor =
                row.metricType === "revenue"
                  ? "text-emerald-700 dark:text-emerald-300"
                  : row.metricType === "pain"
                    ? "text-blue-700 dark:text-blue-300"
                    : "text-amber-700 dark:text-amber-300";

              return (
                <tr
                  key={row.id}
                  className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                >
                  <td className="max-w-md px-3 py-2 font-medium text-slate-800 dark:text-slate-100">
                    <Link
                      href={rowHref}
                      prefetch={false}
                      onClick={() => onSelectSignal?.(row)}
                      className="line-clamp-1 transition-colors hover:text-blue-600 dark:hover:text-blue-400"
                    >
                      {row.title}
                    </Link>
                  </td>
                  <td
                    className={cn(
                      "px-3 py-2 font-mono font-semibold whitespace-nowrap tabular-nums",
                      metricColor
                    )}
                  >
                    {row.metricsBadge}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-slate-600 dark:text-slate-400">
                    {dict.card.categories[row.category] ??
                      dict.card.categories.launch}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-slate-600 dark:text-slate-300">
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className={cn(
                          "h-1.5 w-1.5 rounded-full",
                          srcMeta.dotClass
                        )}
                      />
                      {srcMeta.label}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right font-mono font-bold whitespace-nowrap text-slate-700 tabular-nums dark:text-slate-200">
                    {row.score.toFixed(1)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
