import { useEffect, useRef, useState } from "preact/hooks";
import { buildLocalePath, type Locale } from "@/i18n/config";
import type {
  DetailActionsIslandCopy,
  DetailPrimaryActionsCopy,
  DetailRelatedSectionCopy,
} from "@/i18n/island-copy";
import { trackRadarEvent } from "@/lib/analytics";
import { copyTextToClipboard } from "@/lib/clipboard";
import {
  AFR_DETAIL_BOOKMARKS_SYNC_EVENT,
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
import type { ClientSignalItem } from "@/types/signal";
import { SignalCard } from "./SignalCard";
import { CardIcon } from "./SignalCardIcons";

const DETAIL_BOOKMARKS_SYNC_EVENT = AFR_DETAIL_BOOKMARKS_SYNC_EVENT;

export type SignalDetailActionsProps =
  | {
      section: "actions";
      locale: Locale;
      item: ClientSignalItem;
      relatedItems?: ClientSignalItem[];
      latestDateKey?: string;
      copy: DetailPrimaryActionsCopy | DetailActionsIslandCopy;
      siteUrl?: string;
      markdownTwinHref?: string;
      markdownTwinLabel?: string;
    }
  | {
      section: "related";
      locale: Locale;
      item?: ClientSignalItem;
      relatedItems?: ClientSignalItem[];
      latestDateKey?: string;
      copy: DetailRelatedSectionCopy | DetailActionsIslandCopy;
      siteUrl?: string;
    };

export function SignalDetailActions(props: SignalDetailActionsProps) {
  const {
    section,
    locale,
    item,
    relatedItems = [],
    latestDateKey,
    siteUrl,
  } = props;
  const [savedSnapshots, setSavedSnapshots] = useState<
    Record<string, ClientSignalItem>
  >({});
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncAnchorKey =
    item?.id ?? relatedItems.map((rel) => rel.id).join(",");

  useEffect(() => {
    const hydrationSeeds = item ? [item, ...relatedItems] : relatedItems;
    const { nextMap, migrated } = loadSavedSnapshotsFromStorage(hydrationSeeds);
    if (migrated) {
      writeSavedSnapshotsToStorage(nextMap);
    }
    setSavedSnapshots(nextMap);

    const onSync = () => {
      setSavedSnapshots(loadSavedSnapshotsFromStorage(hydrationSeeds).nextMap);
    };
    const onStorage = (ev: StorageEvent) => {
      if (!ev.key || ev.key.startsWith("afr-")) onSync();
    };
    window.addEventListener(DETAIL_BOOKMARKS_SYNC_EVENT, onSync);
    window.addEventListener("pageshow", onSync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(DETAIL_BOOKMARKS_SYNC_EVENT, onSync);
      window.removeEventListener("pageshow", onSync);
      window.removeEventListener("storage", onStorage);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, [syncAnchorKey]);

  const toggleBookmark = (targetItem: ClientSignalItem) => {
    const hydrationSeeds = item ? [item, ...relatedItems] : relatedItems;
    const freshBase = loadSavedSnapshotsFromStorage(hydrationSeeds).nextMap;
    const willSave = !Boolean(freshBase[targetItem.id]);
    trackRadarEvent("signal_bookmark", {
      signal_id: targetItem.id,
      platform: targetItem.sourcePlatform,
      category: targetItem.category,
      action: willSave ? "save" : "remove",
      locale,
    });
    const next = { ...freshBase };
    if (next[targetItem.id]) {
      delete next[targetItem.id];
    } else {
      next[targetItem.id] = targetItem;
    }
    writeSavedSnapshotsToStorage(next);
    setSavedSnapshots(next);
    window.dispatchEvent(new CustomEvent(DETAIL_BOOKMARKS_SYNC_EVENT));
  };

  if (section === "related") {
    const relatedCopy = props.copy as DetailRelatedSectionCopy;
    if (relatedItems.length === 0) return null;
    return (
      <section className="mt-8">
        <div className="mb-3.5">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            {relatedCopy.relatedHeading}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {relatedCopy.relatedSubnote}
          </p>
        </div>
        <div className="space-y-3.5">
          {relatedItems.map((rel) => (
            <SignalCard
              key={rel.id}
              item={rel}
              locale={locale}
              copy={relatedCopy.card}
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

  const copy = props.copy as DetailPrimaryActionsCopy;
  const primaryItem = item!;
  const lens = copy.card.lensByCategory[primaryItem.category] ?? {
    whatItIs: copy.card.whatItIs,
    monetization: copy.card.monetization,
    playbook: copy.card.playbook,
  };
  const signalSlug =
    primaryItem.slug ||
    buildSignalSeoSlug({
      id: primaryItem.id,
      titleOrig: primaryItem.titleOrig,
      title: primaryItem.title,
      metricsBadge: primaryItem.metricsBadge,
    });
  const safeSourceUrl = toSafeHttpUrl(primaryItem.sourceUrl);
  const { productUrl, discussionUrl } = resolveSignalLinks({
    sourcePlatform: primaryItem.sourcePlatform,
    sourceUrl: primaryItem.sourceUrl,
    meta: {
      productUrl: primaryItem.productUrl,
      discussionUrl: primaryItem.discussionUrl,
    },
  });
  const isBookmarked = Boolean(savedSnapshots[primaryItem.id]);

  const handleCopyShareBrief = async () => {
    const origin =
      siteUrl?.trim() ||
      (typeof window !== "undefined" && window.location?.origin
        ? window.location.origin
        : "https://radar.aibuildon.com");

    const detailUrl = buildSignalDetailUrl({
      siteUrl: origin,
      locale,
      signalId: primaryItem.id,
      slug: signalSlug,
      utmSource: "share_brief",
    });

    const briefText = formatSignalShareBrief({
      title: primaryItem.title,
      metricsBadge: primaryItem.metricsBadge,
      whatItIsLabel: lens.whatItIs,
      whatItIs: primaryItem.whatItIs,
      monetizationLabel: lens.monetization,
      businessSignal: primaryItem.businessSignal,
      playbookLabel: lens.playbook,
      indieTakeaway: primaryItem.indieTakeaway,
      shareLinkLabel: copy.card.shareLinkLabel,
      permalink: detailUrl,
    });

    const success = await copyTextToClipboard(briefText);

    if (success) {
      trackRadarEvent("signal_copy_brief", {
        signal_id: primaryItem.id,
        platform: primaryItem.sourcePlatform,
        category: primaryItem.category,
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
    <div className="mt-5 flex flex-wrap items-center gap-2">
      {productUrl && (
        <a
          href={productUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() =>
            trackRadarEvent("signal_outbound_click", {
              signal_id: primaryItem.id,
              platform: primaryItem.sourcePlatform,
              category: primaryItem.category,
              score: primaryItem.score,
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
              signal_id: primaryItem.id,
              platform: primaryItem.sourcePlatform,
              category: primaryItem.category,
              score: primaryItem.score,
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
          dispatchOpenXShare(primaryItem, "detail");
          trackRadarEvent("signal_share_x", {
            signal_id: primaryItem.id,
            platform: primaryItem.sourcePlatform,
            category: primaryItem.category,
            locale,
            action: "open_studio",
            placement: "detail",
          });
        }}
        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-900 hover:text-slate-900 cursor-pointer dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200 dark:hover:border-slate-400 dark:hover:text-white"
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
        onClick={() => toggleBookmark(primaryItem)}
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

      {props.section === "actions" && props.markdownTwinHref && (
        <a
          href={props.markdownTwinHref}
          target="_blank"
          rel="nofollow noopener noreferrer"
          onClick={() =>
            trackRadarEvent("markdown_twin_click", {
              signal_id: primaryItem.id,
              locale,
              placement: "detail_actions",
            })
          }
          className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50/70 px-3 font-mono text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-white hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900/70 dark:text-slate-300 dark:hover:text-white"
        >
          <span>{props.markdownTwinLabel ?? "Markdown (.md)"}</span>
        </a>
      )}
    </div>
  );
}
