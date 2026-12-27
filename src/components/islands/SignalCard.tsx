import type { TargetedMouseEvent } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Locale } from "@/i18n/config";
import { type CardIslandCopy, formatTpl } from "@/i18n/island-copy";
import { trackRadarEvent } from "@/lib/analytics";
import { copyTextToClipboard } from "@/lib/clipboard";
import { dispatchOpenXShare } from "@/lib/island-events";
import { localizeSourceSublabel } from "@/lib/localize-sublabel";
import type { TopicSlug } from "@/lib/seo-taxonomy";
import { resolveSignalLinks } from "@/lib/signal-meta";
import {
  buildSignalDetailUrl,
  buildSignalSeoSlug,
  cn,
  formatSignalShareBrief,
  shouldFollowSignalDetailLink,
  toSafeHttpUrl,
} from "@/lib/utils";
import { toTraditionalTwLight } from "@/lib/zh-tw-light";
import type {
  ClientSignalItem,
  SignalCategory,
  SourcePlatform,
} from "@/types/signal";
import { CardIcon } from "./SignalCardIcons";

export const PLATFORM_META: Record<
  SourcePlatform,
  { label: string; dotClass: string }
> = {
  producthunt: { label: "Product Hunt", dotClass: "bg-orange-500" },
  hackernews: { label: "Hacker News", dotClass: "bg-amber-500" },
  indiehackers: {
    label: "Indie Hackers",
    dotClass: "bg-sky-600 dark:bg-sky-400",
  },
  acquire: {
    label: "Acquire.com",
    dotClass: "bg-teal-600 dark:bg-teal-400",
  },
  reddit: { label: "Reddit", dotClass: "bg-rose-500" },
  github: { label: "GitHub", dotClass: "bg-slate-700 dark:bg-slate-300" },
  trustmrr: { label: "TrustMRR", dotClass: "bg-emerald-500" },
  appstore: { label: "App Store", dotClass: "bg-blue-500" },
  microns: {
    label: "Microns.io",
    dotClass: "bg-cyan-600 dark:bg-cyan-400",
  },
  skool: {
    label: "Skool",
    dotClass: "bg-violet-600 dark:bg-violet-400",
  },
  empireflippers: {
    label: "Empire Flippers",
    dotClass: "bg-indigo-600 dark:bg-indigo-400",
  },
  shopifyapps: {
    label: "Shopify Apps",
    dotClass: "bg-lime-600 dark:bg-lime-400",
  },
  apify: {
    label: "Apify Store",
    dotClass: "bg-fuchsia-600 dark:bg-fuchsia-400",
  },
};

const CATEGORY_BORDER_CLASS: Record<SignalCategory, string> = {
  revenue: "border-l-emerald-500 dark:border-l-emerald-400",
  launch: "border-l-amber-500 dark:border-l-amber-400",
  pain_point: "border-l-blue-600 dark:border-l-blue-400",
  ai_trend: "border-l-slate-500 dark:border-l-slate-400",
};

const MAX_DISPLAY_TAGS = 3;

export interface SignalCardProps {
  item: ClientSignalItem;
  locale: Locale;
  copy: CardIslandCopy;
  isBookmarked: boolean;
  isHighlighted?: boolean;
  activeTopicSlug?: string | null;
  archivedDateHref?: string;
  hubDateHref?: string;
  siteUrl?: string;
  onToggleBookmark: (item: ClientSignalItem) => void;
  onOpenDetail?: (item: ClientSignalItem) => void;
}

export function SignalCard({
  item,
  locale,
  copy,
  isBookmarked,
  isHighlighted = false,
  activeTopicSlug,
  archivedDateHref,
  hubDateHref,
  siteUrl,
  onToggleBookmark,
  onOpenDetail,
}: SignalCardProps) {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const platform = PLATFORM_META[item.sourcePlatform] ?? {
    label: item.sourcePlatform,
    dotClass: "bg-slate-400",
  };
  const categoryLabel =
    copy.categories[item.category] ?? copy.categories.launch;
  const borderLeftClass =
    CATEGORY_BORDER_CLASS[item.category] ?? CATEGORY_BORDER_CLASS.launch;
  const lens = copy.lensByCategory[item.category] ?? {
    whatItIs: copy.whatItIs,
    monetization: copy.monetization,
    playbook: copy.playbook,
  };

  const metricBadgeClass =
    item.metricType === "revenue"
      ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30"
      : item.metricType === "pain"
        ? "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30"
        : "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30";

  const scoreText = item.score.toFixed(1);
  const isTopPick = item.isTopPick;
  const {
    displaySublabel,
    safeSourceUrl,
    productUrl,
    discussionUrl,
    signalSlug,
    detailHref,
  } = useMemo(() => {
    const sublabel = localizeSourceSublabel(
      item.sourceSublabel,
      locale,
      locale === "zh-TW" ? toTraditionalTwLight : undefined
    );
    const safeUrl = toSafeHttpUrl(item.sourceUrl);
    const links = resolveSignalLinks({
      sourcePlatform: item.sourcePlatform,
      sourceUrl: item.sourceUrl,
      meta: {
        productUrl: item.productUrl,
        discussionUrl: item.discussionUrl,
      },
    });
    const slug =
      item.slug ||
      buildSignalSeoSlug({
        id: item.id,
        titleOrig: item.titleOrig,
        title: item.title,
        metricsBadge: item.metricsBadge,
      });
    return {
      displaySublabel: sublabel,
      safeSourceUrl: safeUrl,
      productUrl: links.productUrl,
      discussionUrl: links.discussionUrl,
      signalSlug: slug,
      detailHref: `/${locale}/signal/${encodeURIComponent(slug)}`,
    };
  }, [
    item.id,
    item.slug,
    item.title,
    item.titleOrig,
    item.metricsBadge,
    item.sourcePlatform,
    item.sourceSublabel,
    item.sourceUrl,
    item.productUrl,
    item.discussionUrl,
    locale,
  ]);

  const handleDetailLinkClick = (
    e: TargetedMouseEvent<HTMLAnchorElement>,
    placement: "title" | "score_badge"
  ) => {
    if (
      !e.defaultPrevented &&
      e.button === 0 &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.shiftKey &&
      !e.altKey
    ) {
      onOpenDetail?.(item);
    }
    trackRadarEvent("signal_detail_click", {
      signal_id: item.id,
      platform: item.sourcePlatform,
      category: item.category,
      score: item.score,
      locale,
      placement,
    });
  };

  const visibleTags = item.tags.slice(0, MAX_DISPLAY_TAGS);
  const topicPills = (item.topics ?? [])
    .filter((slug): slug is TopicSlug => slug in copy.topics)
    .slice(0, 2);

  const lensRowLayoutClass =
    locale === "en"
      ? "sm:grid sm:grid-cols-[7.75rem_minmax(0,1fr)] sm:items-baseline sm:gap-2"
      : "sm:grid sm:grid-cols-[6rem_minmax(0,1fr)] sm:items-baseline sm:gap-2";

  const handleCopyBrief = async () => {
    const origin =
      siteUrl?.trim() ||
      (typeof window !== "undefined" && window.location?.origin
        ? window.location.origin
        : "https://radar.aibuildon.com");

    const permalink = buildSignalDetailUrl({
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
      shareLinkLabel: copy.shareLinkLabel,
      permalink,
    });

    const success = await copyTextToClipboard(briefText);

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
    <article
      id={item.id}
      className={cn(
        "group scroll-mt-28 rounded-xl border bg-white p-4 sm:p-5 transition-all duration-300 dark:bg-[#111827]",
        isHighlighted
          ? "border-blue-500 ring-2 ring-blue-500/30 shadow-md dark:border-blue-400 dark:ring-blue-400/30"
          : "border-slate-200/90 hover:border-slate-300 hover:shadow-sm dark:border-slate-800 dark:hover:border-slate-700"
      )}
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`/${locale}/source/${item.sourcePlatform}`}
            className="inline-flex items-center gap-1.5 font-medium text-slate-700 transition-colors hover:text-blue-600 dark:text-slate-300 dark:hover:text-blue-400"
          >
            <span className={cn("h-2 w-2 rounded-full", platform.dotClass)} />
            {platform.label}
          </a>
          {displaySublabel && (
            <span className="text-slate-400 dark:text-slate-500">
              · {displaySublabel}
            </span>
          )}
          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">
            {categoryLabel}
          </span>
          {item.ageBadge && (
            <span className="rounded border border-slate-200/80 bg-slate-50/90 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-slate-500 tabular-nums dark:border-slate-700/80 dark:bg-slate-800/60 dark:text-slate-400">
              {item.ageBadge}
            </span>
          )}
          {hubDateHref && !archivedDateHref && (
            <a
              href={hubDateHref}
              className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-blue-950/40 dark:hover:text-blue-300"
            >
              <CardIcon name="calendar" className="h-3 w-3" />
              {item.dateKey}
            </a>
          )}
          {archivedDateHref && (
            <a
              href={archivedDateHref}
              className="inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-amber-700 hover:bg-amber-100 dark:bg-amber-500/15 dark:text-amber-300 dark:hover:bg-amber-500/25"
            >
              <CardIcon name="calendar" className="h-3 w-3" />
              {formatTpl(copy.archivedFromTpl, item.dateKey)}
            </a>
          )}
        </div>

        <div className="flex items-center gap-1.5 tabular-nums">
          <span
            className={cn(
              "inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11.5px] font-semibold",
              metricBadgeClass
            )}
          >
            {item.metricsBadge}
          </span>
          <a
            href={detailHref}
            rel={!shouldFollowSignalDetailLink(item) ? "nofollow" : undefined}
            data-top-pick={isTopPick ? "true" : undefined}
            title={`${
              isTopPick
                ? formatTpl(copy.topPickTooltipTpl, scoreText)
                : copy.scoreTooltip
            } · ${copy.readDetail}`}
            onClick={(e) => handleDetailLinkClick(e, "score_badge")}
            className={cn(
              "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px] tabular-nums transition-colors",
              isTopPick
                ? "border-orange-200/90 bg-orange-50/85 font-bold text-orange-800 hover:border-orange-300 hover:bg-orange-100/80 dark:border-orange-500/35 dark:bg-orange-500/15 dark:text-orange-300 dark:hover:border-orange-400/60 dark:hover:bg-orange-500/25"
                : "border-slate-200 bg-slate-50 font-semibold text-slate-600 hover:border-blue-300 hover:bg-blue-50/70 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:border-blue-500/45 dark:hover:bg-blue-950/45 dark:hover:text-blue-300"
            )}
          >
            {isTopPick && (
              <CardIcon
                name="flame"
                className="h-3 w-3 shrink-0 text-orange-500 dark:text-orange-400"
              />
            )}
            <span>{scoreText}</span>
            <span className="sr-only">
              {` — ${copy.readDetail}: ${item.title}`}
            </span>
          </a>
        </div>
      </div>

      <div className="mb-3.5">
        <h3 className="text-[16.5px] font-semibold leading-snug text-slate-900 dark:text-slate-50">
          <a
            href={detailHref}
            rel={!shouldFollowSignalDetailLink(item) ? "nofollow" : undefined}
            onClick={(e) => handleDetailLinkClick(e, "title")}
            className="transition-colors hover:text-blue-600 focus-visible:text-blue-600 dark:hover:text-blue-400 dark:focus-visible:text-blue-400"
          >
            {item.title}
          </a>
        </h3>
      </div>

      <div
        className={cn(
          "mb-3.5 space-y-2 rounded-lg border border-slate-200/70 border-l-[3px] bg-slate-50/85 p-3.5 text-[13.5px] leading-relaxed dark:border-slate-800/90 dark:bg-slate-900/60",
          borderLeftClass
        )}
      >
        <div className={lensRowLayoutClass}>
          <span className="mr-1.5 font-semibold text-slate-700 sm:mr-0 dark:text-slate-300">
            {lens.whatItIs}
          </span>
          <span className="text-slate-600 dark:text-slate-300">
            {item.whatItIs}
          </span>
        </div>
        <div className={lensRowLayoutClass}>
          <span className="mr-1.5 font-semibold text-slate-700 sm:mr-0 dark:text-slate-300">
            {lens.monetization}
          </span>
          <span className="text-slate-600 tabular-nums dark:text-slate-300">
            {item.businessSignal}
          </span>
        </div>
        <div
          className={cn(
            "border-t border-slate-200/60 pt-2 dark:border-slate-800/80",
            lensRowLayoutClass
          )}
        >
          <span className="mr-1.5 font-semibold text-slate-900 sm:mr-0 dark:text-slate-100">
            {lens.playbook}
          </span>
          <span className="font-medium text-slate-800 dark:text-slate-100">
            {item.indieTakeaway}
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {visibleTags.map((tag) => (
            <span
              key={tag}
              className="select-none rounded bg-slate-100/80 px-1.5 py-0.5 text-[11.5px] font-medium text-slate-500 dark:bg-slate-800/75 dark:text-slate-400"
            >
              {tag}
            </span>
          ))}

          {visibleTags.length > 0 && topicPills.length > 0 && (
            <span
              aria-hidden="true"
              className="mx-0.5 h-3 w-px bg-slate-200 dark:bg-slate-700/80"
            />
          )}

          {topicPills.map((slug) => {
            const isCurrent = activeTopicSlug === slug;
            const topicCopy = copy.topics[slug];
            if (!topicCopy) return null;
            if (isCurrent) {
              return (
                <span
                  key={slug}
                  aria-current="page"
                  title={topicCopy.label}
                  className="inline-flex items-center rounded-full border border-blue-400/70 bg-blue-100/70 px-2.5 py-0.5 text-[11px] font-semibold text-blue-800 dark:border-blue-400/50 dark:bg-blue-500/20 dark:text-blue-200"
                >
                  {topicCopy.shortLabel}
                </span>
              );
            }
            return (
              <a
                key={slug}
                href={`/${locale}/topic/${slug}`}
                target="_blank"
                rel="noopener"
                title={topicCopy.h1}
                onClick={() =>
                  trackRadarEvent("topic_hub_click", {
                    topic_slug: slug,
                    signal_id: item.id,
                    locale,
                    placement: "card",
                  })
                }
                className="inline-flex items-center gap-0.5 rounded-full border border-blue-200/80 bg-blue-50/55 px-2.5 py-0.5 text-[11px] font-medium text-blue-700 transition-colors hover:border-blue-300 hover:bg-blue-100/70 hover:text-blue-800 dark:border-blue-500/30 dark:bg-blue-950/35 dark:text-blue-300 dark:hover:border-blue-400/50 dark:hover:bg-blue-950/60 dark:hover:text-blue-200"
              >
                <span>{topicCopy.shortLabel}</span>
                <CardIcon
                  name="arrow-up-right"
                  className="h-3 w-3 opacity-75"
                />
              </a>
            );
          })}
        </div>

        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              dispatchOpenXShare(item, "card");
              trackRadarEvent("signal_share_x", {
                signal_id: item.id,
                platform: item.sourcePlatform,
                category: item.category,
                locale,
                action: "open_studio",
                placement: "card",
              });
            }}
            aria-label={copy.shareXTooltip}
            title={copy.shareXTooltip}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <CardIcon name="x" className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={handleCopyBrief}
            aria-label={copied ? copy.copiedBrief : copy.copyBriefTooltip}
            title={copied ? copy.copiedBrief : copy.copyBriefTooltip}
            className={cn(
              "inline-flex h-7 items-center justify-center rounded-md text-xs font-medium transition-colors cursor-pointer",
              copied
                ? "gap-1 bg-emerald-50 px-2 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                : "w-7 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            )}
          >
            {copied ? (
              <>
                <CardIcon name="check" className="h-3.5 w-3.5 shrink-0" />
                <span>{copy.copiedBrief}</span>
              </>
            ) : (
              <CardIcon name="copy" className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            aria-pressed={isBookmarked}
            aria-label={isBookmarked ? copy.saved : copy.save}
            title={isBookmarked ? copy.saved : copy.save}
            onClick={() => onToggleBookmark(item)}
            className={cn(
              "inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors cursor-pointer",
              isBookmarked
                ? "bg-amber-50 text-amber-600 hover:bg-amber-100 dark:bg-amber-500/15 dark:text-amber-400 dark:hover:bg-amber-500/25"
                : "text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            )}
          >
            <CardIcon
              name="bookmark"
              className={cn("h-3.5 w-3.5", isBookmarked && "fill-current")}
            />
          </button>

          {discussionUrl && productUrl ? (
            <>
              <a
                href={discussionUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() =>
                  trackRadarEvent("signal_outbound_click", {
                    signal_id: item.id,
                    platform: item.sourcePlatform,
                    category: item.category,
                    score: item.score,
                    locale,
                    placement: "discussion_button",
                  })
                }
                className="ml-0.5 inline-flex h-7 items-center gap-1 rounded-md border border-slate-200/90 bg-white px-2 text-xs font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <span>{copy.viewSource}</span>
                <CardIcon name="external-link" className="h-3 w-3 opacity-80" />
              </a>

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
                    placement: "product_button",
                  })
                }
                className="inline-flex h-7 items-center gap-1 rounded-md border border-blue-200/95 bg-blue-50/75 px-2.5 text-xs font-semibold text-blue-700 transition-colors hover:border-blue-300 hover:bg-blue-100/80 hover:text-blue-800 dark:border-blue-500/35 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:border-blue-400/50 dark:hover:bg-blue-950/65 dark:hover:text-blue-200"
              >
                <span>{copy.visitProduct}</span>
                <CardIcon name="arrow-up-right" className="h-3.5 w-3.5" />
              </a>
            </>
          ) : (
            <a
              href={productUrl ?? discussionUrl ?? safeSourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() =>
                trackRadarEvent("signal_outbound_click", {
                  signal_id: item.id,
                  platform: item.sourcePlatform,
                  category: item.category,
                  score: item.score,
                  locale,
                  placement: productUrl ? "product_button" : "button",
                })
              }
              className="ml-0.5 inline-flex h-7 items-center gap-1 rounded-md border border-slate-200/95 bg-slate-50/90 px-2.5 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/80 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-800/85 dark:text-slate-200 dark:hover:border-blue-500/50 dark:hover:bg-blue-950/45 dark:hover:text-blue-300"
            >
              <span>{productUrl ? copy.visitProduct : copy.viewSource}</span>
              <CardIcon name="external-link" className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      </div>
    </article>
  );
}
