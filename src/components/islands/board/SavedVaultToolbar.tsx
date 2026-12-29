import type { TargetedEvent } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { UiIcon } from "../SignalCardIcons";
import type { Locale } from "@/i18n/config";
import { formatTpl } from "@/i18n/format-tpl";
import type { BoardIslandCopy } from "@/i18n/island-copy";
import { trackRadarEvent } from "@/lib/analytics";
import { writeSavedSnapshotsToStorage } from "@/lib/island-events";
import {
  formatSavedSignalsMarkdown,
  MAX_SAVED_BACKUP_BYTES,
  parseAndMergeSavedSignalsBackup,
  serializeSavedSignalsBackup,
} from "@/lib/saved-portability";
import { cn } from "@/lib/utils";
import type { ClientSignalItem } from "@/types/signal";
import { triggerBrowserDownload } from "./filter-counts";
import type { SavedFeedbackNotice } from "./types";

export interface SavedVaultToolbarProps {
  locale: Locale;
  activeDate: string;
  siteUrl?: string;
  copy: BoardIslandCopy;
  savedItems: ClientSignalItem[];
  savedSnapshots: Record<string, ClientSignalItem>;
  onUpdateSavedSnapshots: (next: Record<string, ClientSignalItem>) => void;
}

export function SavedVaultToolbar({
  locale,
  activeDate,
  siteUrl,
  copy,
  savedItems,
  savedSnapshots,
  onUpdateSavedSnapshots,
}: SavedVaultToolbarProps) {
  const backupFileInputRef = useRef<HTMLInputElement>(null);
  const savedFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const [savedFeedback, setSavedFeedback] =
    useState<SavedFeedbackNotice | null>(null);

  useEffect(() => {
    return () => {
      if (savedFeedbackTimerRef.current) {
        clearTimeout(savedFeedbackTimerRef.current);
      }
    };
  }, []);

  const showSavedNotice = (tone: "success" | "error", message: string) => {
    setSavedFeedback({ tone, message });
    if (savedFeedbackTimerRef.current) {
      clearTimeout(savedFeedbackTimerRef.current);
    }
    savedFeedbackTimerRef.current = setTimeout(() => {
      setSavedFeedback(null);
    }, 5000);
  };

  const handleExportSavedMarkdown = () => {
    if (savedItems.length === 0) return;
    const origin =
      siteUrl?.trim() ||
      (typeof window !== "undefined" && window.location?.origin
        ? window.location.origin
        : "https://radar.aibuildon.com");
    const markdown = formatSavedSignalsMarkdown(savedItems, locale, origin);
    triggerBrowserDownload(
      `ai-founder-radar-saved-${activeDate}.md`,
      markdown,
      "text/markdown;charset=utf-8"
    );
    trackRadarEvent("saved_export", {
      format: "markdown",
      count: savedItems.length,
      locale,
    });
  };

  const handleExportSavedJson = () => {
    if (savedItems.length === 0) return;
    const exportMap: Record<string, ClientSignalItem> = {};
    for (const item of savedItems) {
      exportMap[item.id] = item;
    }
    const jsonText = serializeSavedSignalsBackup(exportMap);
    triggerBrowserDownload(
      `ai-founder-radar-backup-${activeDate}.json`,
      jsonText,
      "application/json;charset=utf-8"
    );
    trackRadarEvent("saved_export", {
      format: "json",
      count: savedItems.length,
      locale,
    });
  };

  const handleImportBackupChange = async (
    e: TargetedEvent<HTMLInputElement>
  ) => {
    const file = e.currentTarget.files?.[0];
    if (!file) return;

    try {
      if (file.size > MAX_SAVED_BACKUP_BYTES) {
        throw new Error("BACKUP_TOO_LARGE");
      }
      const rawText = await file.text();
      const { merged, addedCount, validCount } =
        parseAndMergeSavedSignalsBackup(rawText, savedSnapshots);
      onUpdateSavedSnapshots(merged);
      writeSavedSnapshotsToStorage(merged);

      const noticeMsg =
        addedCount === 0
          ? formatTpl(copy.importSuccessZeroTpl, validCount)
          : addedCount === 1
            ? formatTpl(copy.importSuccessOneTpl, validCount)
            : formatTpl(copy.importSuccessManyTpl, addedCount, validCount);
      showSavedNotice("success", noticeMsg);
      trackRadarEvent("saved_import", {
        result: "success",
        added_count: addedCount,
        valid_count: validCount,
        locale,
      });
    } catch {
      showSavedNotice("error", copy.importError);
      trackRadarEvent("saved_import", {
        result: "error",
        locale,
      });
    } finally {
      e.currentTarget.value = "";
    }
  };

  return (
    <div className="mb-4 rounded-xl border border-amber-200/80 bg-amber-50/40 p-3 dark:border-amber-500/25 dark:bg-amber-950/15">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 tabular-nums dark:text-slate-200">
          <UiIcon name="bookmark" class="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
          {savedItems.length === 1
            ? copy.savedTitleOne
            : formatTpl(copy.savedTitleManyTpl, savedItems.length)}
        </span>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={backupFileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportBackupChange}
            className="hidden"
          />

          <button
            type="button"
            disabled={savedItems.length === 0}
            onClick={handleExportSavedMarkdown}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:text-blue-600 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-500/40 dark:hover:text-blue-300"
          >
            <UiIcon name="file-text" class="h-3.5 w-3.5" />
            <span>{copy.exportMarkdown}</span>
          </button>

          <button
            type="button"
            disabled={savedItems.length === 0}
            onClick={handleExportSavedJson}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:text-blue-600 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-500/40 dark:hover:text-blue-300"
          >
            <UiIcon name="download" class="h-3.5 w-3.5" />
            <span>{copy.exportJson}</span>
          </button>

          <button
            type="button"
            onClick={() => backupFileInputRef.current?.click()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-900 bg-slate-900 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-slate-800 cursor-pointer dark:border-blue-500 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            <UiIcon name="upload" class="h-3.5 w-3.5" />
            <span>{copy.importJson}</span>
          </button>
        </div>
      </div>

      {savedFeedback && (
        <p
          role="status"
          className={cn(
            "mt-2 rounded-lg px-2.5 py-1.5 text-xs font-medium",
            savedFeedback.tone === "success"
              ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
              : "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"
          )}
        >
          {savedFeedback.message}
        </p>
      )}
    </div>
  );
}
