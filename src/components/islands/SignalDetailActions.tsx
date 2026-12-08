import { useEffect, useRef, useState } from "preact/hooks";
import { buildLocalePath, type Locale } from "@/i18n/config";
import type { DetailActionsIslandCopy } from "@/i18n/island-copy";
import { trackRadarEvent } from "@/lib/analytics";
import {
  dispatchOpenXShare,
  loadSavedSnapshotsFromStorage,
  writeSavedSnapshotsToStorage,
} from "@/lib/island-events";
import { incrementDetailReturnDepth } from "@/lib/radar-view-state";
import { resolveSignalLinks } from "@/lib/signal-meta";
import {
  buildSignalDetailUrl,
  buildSignalSeoSlug,
  cn,
  formatSignalShareBrief,
  toSafeHttpUrl,
} from "@/lib/utils";
import type { SignalItem } from "@/types/signal";
import { SignalCard } from "./SignalCard";
import { CardIcon } from "./SignalCardIcons";

const DETAIL_BOOKMARKS_SYNC_EVENT = "afr:detail-bookmarks-sync";

export function SignalDetailActions({
  section,
  locale,
  item,
  relatedItems = [],
  latestDateKey,
  copy,
  siteUrl,
}: {
  section: "actions" | "related";
  locale: Locale;
  item: SignalItem;
  relatedItems?: SignalItem[];
  latestDateKey?: string;
  copy: DetailActionsIslandCopy;
  siteUrl?: string;
}) {
  const [savedSnapshots, setSavedSnapshots] = useState<
    Record<string, SignalItem>
  >({});
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const { nextMap, migrated } = loadSavedSnapshotsFromStorage([
      item,
      ...relatedItems,
    ]);
    if (migrated) {
      writeSavedSnapshotsToStorage(nextMap);
    }
    setSavedSnapshots(nextMap);

    const onSync = () => {
      setSavedSnapshots(
        loadSavedSnapshotsFromStorage([item, ...relatedItems]).nextMap
      );
    };
    window.addEventListener(DETAIL_BOOKMARKS_SYNC_EVENT, onSync);
    return () => {
      window.removeEventListener(DETAIL_BOOKMARKS_SYNC_EVENT, onSync);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, [item.id]);

  const toggleBookmark = (targetItem: SignalItem) => {
    const willSave = !Boolean(savedSnapshots[targetItem.id]);
    trackRadarEvent("signal_bookmark", {
      signal_id: targetItem.id,
      platform: targetItem.sourcePlatform,
      category: targetItem.category,
      action: willSave ? "save" : "remove",
      locale,
    });
    setSavedSnapshots((prev) => {
      const next = { ...prev };
      if (next[targetItem.id]) {
        delete next[targetItem.id];
      } else {
        next[targetItem.id] = targetItem;
      }
      writeSavedSnapshotsToStorage(next);
      window.dispatchEvent(new CustomEvent(DETAIL_BOOKMARKS_SYNC_EVENT));
      return next;
    });
  };

  if (section === "related") {
    if (relatedItems.length === 0) return null;
    return (
      <section className="mt-8">
        <div className="mb-3.5">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            {copy.relatedHeading}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {copy.relatedSubnote}
          </p>
        </div>
        <div className="space-y-3.5">
          {relatedItems.map((rel) => (
            <SignalCard
              key={rel.id}
              item={rel}
              locale={locale}
              copy={copy.card}
              siteUrl={siteUrl}
              isBookmarked={Boolean(savedSnapshots[rel.id])}
              hubDateHref={buildLocalePath(
                locale,
                rel.dateKey,
                latestDateKey
              )}
              onToggleBookmark={toggleBookmark}
              onOpenDetail={(selected) =>
                incrementDetailReturnDepth(selected.id)
              }
            />
          ))}
        </div>
      </section>
    );
  }

  const lens = copy.card.lensByCategory[item.category] ?? {
    whatItIs: copy.card.whatItIs,
    monetization: copy.card.monetization,
    playbook: copy.card.playbook,
  };
  const signalSlug =
    item.slug ||
    buildSignalSeoSlug({
      id: item.id,
      titleOrig: item.titleOrig,
      title: item.title,
      metricsBadge: item.metricsBadge,
    });
  const safeSourceUrl = toSafeHttpUrl(item.sourceUrl);
  const { productUrl, discussionUrl } = resolveSignalLinks({
    sourcePlatform: item.sourcePlatform,
    sourceUrl: item.sourceUrl,
    meta: {
      productUrl: item.productUrl,
      discussionUrl: item.discussionUrl,
    },
  });
  const isBookmarked = Boolean(savedSnapshots[item.id]);

  const handleCopyShareBrief = async () => {
    const origin =
      siteUrl?.trim() ||
      (typeof window !== "undefined" && window.location?.origin
        ? window.location.origin
        : "https://radar.aibuildon.com");

    const detailUrl = buildSignalDetailUrl({
      siteUrl: origin,
      locale,
      signalId: item.id,
      slug: signalSlug,
      utmSource: "share_brief",
    });

    const briefText = formatSignalShareBrief({
      title: item.title,
      metricsBadge: item.metricsBadge,
      whatItIsLabel: lens.whatItIs,
      whatItIs: item.whatItIs,
      monetizationLabel: lens.monetization,
      businessSignal: item.businessSignal,
      playbookLabel: lens.playbook,
      indieTakeaway: item.indieTakeaway,
      shareLinkLabel: copy.card.shareLinkLabel,
      permalink: detailUrl,
    });

    let success = false;
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(briefText);
        success = true;
      }
    } catch {
      success = false;
    }

    if (!success && typeof document !== "undefined") {
      try {
        const ta = document.createElement("textarea");
        ta.value = briefText;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        success = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch {
        success = false;
      }
    }

    if (success) {
      trackRadarEvent("signal_copy_brief", {
        signal_id: item.id,
        platform: item.sourcePlatform,
        category: item.category,
        locale,
      });
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        setCopied(false);
      }, 1800);
    }
  };

  return (
    <div className="mt-6 flex flex-wrap items-center gap-2.5 border-t border-slate-100 pt-5 dark:border-slate-800/90">
      {productUrl && (
        <a
          href={productUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() =>
            trackRadarEvent("signal_outbound_click", {
              signal_id: item.id,
              platform: item.sourcePlatform,
              category: item.category,
              score: item.score,
              locale,
              placement: "detail_product_cta",
            })
          }
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-600 dark:bg-blue-600 dark:hover:bg-blue-500"
        >
          <span>{copy.visitProductCta}</span>
          <CardIcon name="arrow-up-right" className="h-4 w-4" />
        </a>
      )}

      {(discussionUrl || (!productUrl && safeSourceUrl !== "#")) && (
        <a
          href={discussionUrl ?? safeSourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() =>
            trackRadarEvent("signal_outbound_click", {
              signal_id: item.id,
              platform: item.sourcePlatform,
              category: item.category,
              score: item.score,
              locale,
              placement: "detail_source_cta",
            })
          }
          className={cn(
            "inline-flex h-9 items-center gap-1.5 rounded-lg border px-4 text-xs font-semibold transition-colors",
            productUrl
              ? "border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200"
              : "border-slate-900 bg-slate-900 text-white hover:bg-blue-600 hover:border-blue-600 dark:border-blue-500 dark:bg-blue-600"
          )}
        >
          <span>{copy.viewOriginalCta}</span>
          <CardIcon name="external-link" className="h-3.5 w-3.5" />
        </a>
      )}

      <button
        type="button"
        onClick={() => {
          dispatchOpenXShare(item, "detail");
          trackRadarEvent("signal_share_x", {
            signal_id: item.id,
            platform: item.sourcePlatform,
            category: item.category,
            locale,
            action: "open_studio",
            placement: "detail",
          });
        }}
        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-900 bg-slate-900 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 cursor-pointer dark:border-slate-100 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200"
      >
        <CardIcon name="x" className="h-3.5 w-3.5" />
        <span>{copy.shareXCta}</span>
      </button>

      <button
        type="button"
        onClick={handleCopyShareBrief}
        className={cn(
          "inline-flex h-9 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-medium transition-colors cursor-pointer",
          copied
            ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300"
            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200"
        )}
      >
        {copied ? (
          <CardIcon name="check" className="h-3.5 w-3.5" />
        ) : (
          <CardIcon name="copy" className="h-3.5 w-3.5" />
        )}
        <span>{copied ? copy.card.copiedBrief : copy.copyShareCta}</span>
      </button>

      <button
        type="button"
        onClick={() => toggleBookmark(item)}
        className={cn(
          "inline-flex h-9 items-center gap-1.5 rounded-lg border px-3.5 text-xs font-medium transition-colors cursor-pointer",
          isBookmarked
            ? "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300"
            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200"
        )}
      >
        <CardIcon
          name="bookmark"
          className={cn("h-3.5 w-3.5", isBookmarked && "fill-current")}
        />
        <span>{isBookmarked ? copy.card.saved : copy.card.save}</span>
      </button>
    </div>
  );
}
