import { fetchViaJinaMarkdown } from "@/lib/collectors/jina";
import { truncateAtWordBoundary } from "@/lib/utils";
import { formatCompactUsd, parseDollarValue } from "../shared/html-text";
import { fetchWithTimeout, isSafeHttpsUrl } from "../shared/http-ssrf";
import { addScannedCountFromExternal } from "../shared/scan-counter";
import type { RawFetchedItem } from "../shared/types";
import {
  parseTrustMrrJsonLdFromHtml,
  parseTrustMrrSsrCardsFromHtml,
  parseTrustMrrStartupDetailHtml,
  TRUSTMRR_ANONYMOUS_SLUG,
  TRUSTMRR_EXCLUDED_EXT_HOST,
  type TrustMrrJsonLdStartup,
} from "./trustmrr-parser";

export {
  parseTrustMrrJsonLdFromHtml,
  parseTrustMrrSsrCardsFromHtml,
  parseTrustMrrStartupDetailHtml,
  type TrustMrrJsonLdStartup,
};

export const TRUSTMRR_DEEP_DISCOVERY_PAGES: ReadonlyArray<{
  url: string;
  acquisitionChannel?: string;
  defaultForSale?: boolean;
}> = [
  { url: "https://trustmrr.com/recent" },
  { url: "https://trustmrr.com/acquire/micro-saas", defaultForSale: true },
  { url: "https://trustmrr.com/acquire/mobile-apps", defaultForSale: true },
  { url: "https://trustmrr.com/channels/seo", acquisitionChannel: "SEO" },
  { url: "https://trustmrr.com/channels/tiktok", acquisitionChannel: "TikTok" },
  { url: "https://trustmrr.com/channels/reddit", acquisitionChannel: "Reddit" },
  { url: "https://trustmrr.com/channels/youtube", acquisitionChannel: "YouTube" },
  {
    url: "https://trustmrr.com/channels/app-store-optimization",
    acquisitionChannel: "ASO (App Store Search)",
  },
  {
    url: "https://trustmrr.com/channels/newsletter",
    acquisitionChannel: "Newsletter",
  },
];

// ============================================================================
// 1. TrustMRR（Stripe / Polar / RevenueCat 实名验证的公开真实 MRR 榜与新上架项目）
// ============================================================================
export async function fetchTrustMrr(
  limit = 10,
  excludeUrls?: Set<string>
): Promise<RawFetchedItem[]> {
  try {
    const [homeRes, acquireRes] = await Promise.all([
      fetchViaJinaMarkdown("https://trustmrr.com/", 16000),
      fetchViaJinaMarkdown("https://trustmrr.com/acquire", 16000),
    ]);

    const candidates: Array<
      RawFetchedItem & {
        rankScore: number;
        slugUrl: string;
        fromDirectHtml?: boolean;
      }
    > = [];
    const seenUrls = new Set<string>();

    const parseSaleCardsFromMarkdown = (md: string) => {
      const saleCardRegex =
        /\[(?:FOR SALE\s+)?!\[[^\]]*\]\([^\)]+\)\s*###\s*([^\]]+?)\]\((https:\/\/trustmrr\.com\/startup\/[a-z0-9_-]+)\)/gi;
      const saleMatches = [...md.matchAll(saleCardRegex)];
      addScannedCountFromExternal(saleMatches.length);

      for (const m of saleMatches) {
        const cardInfo = m[1].replace(/\s+/g, " ").trim();
        const startupUrl = m[2].trim();
        if (!isSafeHttpsUrl(startupUrl)) continue;
        if (seenUrls.has(startupUrl) || excludeUrls?.has(startupUrl)) continue;
        if (
          TRUSTMRR_ANONYMOUS_SLUG.test(startupUrl) ||
          TRUSTMRR_ANONYMOUS_SLUG.test(cardInfo)
        ) {
          continue;
        }

        const revStr =
          cardInfo.match(/Revenue\s*(\$[\d,.]+[kKmM]?)/i)?.[1] ??
          cardInfo.match(/MRR\s*(\$[\d,.]+[kKmM]?)/i)?.[1];
        const priceStr = cardInfo.match(/Price\s*(\$[\d,.]+[kKmM]?)/i)?.[1];
        const multStr = cardInfo.match(/Multiple\s*([\d.]+x)/i)?.[1];
        const revAmount = parseDollarValue(revStr);

        // 过滤无营收玩具（至少 >= $150 实名流水）
        if (revStr && revAmount < 150) continue;
        seenUrls.add(startupUrl);

        const cleanTitlePart = cardInfo
          .replace(/\s*(?:Revenue|MRR|Asking|Price)\s*\$.*$/i, "")
          .trim();
        const metricParts = [
          revStr ? `验证营收 ${revStr}` : "",
          priceStr ? `叫价 ${priceStr}` : "",
          multStr ? `(${multStr})` : "",
        ].filter(Boolean);

        candidates.push({
          title: cleanTitlePart,
          summary: `TrustMRR Stripe/Payment-verified startup: ${cardInfo}`,
          url: startupUrl,
          sourcePlatform: "trustmrr",
          sourceSublabel: "TrustMRR 实名榜",
          rawMetric: metricParts.slice(0, 2).join(" · ") || "Stripe 实名验证",
          publishedAt: new Date().toISOString(),
          launchMeta: {
            discussionUrl: startupUrl,
          },
          rankScore:
            revAmount > 0 ? Math.min(90, Math.log10(revAmount + 10) * 18) : 36,
          slugUrl: startupUrl,
        });
      }
    };

    if (homeRes && homeRes.ok) {
      const homeMd = await homeRes.text();
      parseSaleCardsFromMarkdown(homeMd);

      // 解析首页 What's happening 实时创始人验证项目动态流
      const feedSectionIdx = homeMd.indexOf("## What's happening?");
      if (feedSectionIdx !== -1) {
        const feedMd = homeMd.slice(feedSectionIdx, feedSectionIdx + 10000);
        const updateBlocks = feedMd
          .split(/\[!\[Image \d+:[^\]]*profile picture\]/i)
          .slice(1);
        addScannedCountFromExternal(updateBlocks.length);

        for (const block of updateBlocks) {
          const startupMatch = block.match(
            /!\[Image \d+:[^\]]*logo\]\([^\)]+\)([^\]]+)\]\((https:\/\/trustmrr\.com\/startup\/[a-z0-9_-]+)\)\s*·\s*(\d+[hm]|1d)/i
          );
          if (!startupMatch) continue;
          const startupName = startupMatch[1].trim();
          const startupUrl = startupMatch[2].trim();
          const recencyLabel = startupMatch[3];
          if (!isSafeHttpsUrl(startupUrl)) continue;
          if (seenUrls.has(startupUrl) || excludeUrls?.has(startupUrl)) continue;
          if (TRUSTMRR_ANONYMOUS_SLUG.test(startupUrl)) continue;

          const bodyAfterHeader = block
            .slice((startupMatch.index ?? 0) + startupMatch[0].length)
            .replace(/!\[[^\]]*\]\([^\)]+\)/g, "")
            .replace(/\[([^\]]+)\]\([^\)]+\)/g, "$1")
            .replace(/\b0\s+0\b|Show more/gi, "")
            .replace(/\s+/g, " ")
            .trim();

          if (bodyAfterHeader.length < 60) continue;
          seenUrls.add(startupUrl);

          candidates.push({
            title: `${startupName}: ${truncateAtWordBoundary(bodyAfterHeader, 180)}`,
            summary: `${startupName} (${recencyLabel} ago on TrustMRR): ${bodyAfterHeader.slice(0, 460)}`,
            url: startupUrl,
            sourcePlatform: "trustmrr",
            sourceSublabel: "TrustMRR 动态",
            rawMetric: `TrustMRR 实名项目 · ${recencyLabel}`,
            publishedAt: new Date().toISOString(),
            rankScore: 44,
            slugUrl: startupUrl,
          });
        }
      }
    }

    if (acquireRes && acquireRes.ok) {
      const acquireMd = await acquireRes.text();
      parseSaleCardsFromMarkdown(acquireMd);
    }

    // Fallback / top-up: whenever r.jina.ai times out, rate-limits, or yields fewer than `limit`
    // un-excluded cards, fetch TrustMRR SSR HTML directly and extract official schema.org JSON-LD
    // (`OfferCatalog` + `ItemList`) to top up the remaining quota without touching Jina.
    if (candidates.length < limit) {
      const [directAcquireRes, directHomeRes] = await Promise.all([
        fetchWithTimeout("https://trustmrr.com/acquire", {}, 12_000).catch(
          () => null
        ),
        fetchWithTimeout("https://trustmrr.com/", {}, 12_000).catch(() => null),
      ]);

      const directEntries: TrustMrrJsonLdStartup[] = [];
      for (const directRes of [directAcquireRes, directHomeRes]) {
        if (!directRes || !directRes.ok) continue;
        const html = await directRes.text().catch(() => "");
        if (!html) continue;
        directEntries.push(...parseTrustMrrJsonLdFromHtml(html));
      }

      const isEligibleDirectEntry = (entry: TrustMrrJsonLdStartup): boolean => {
        if (!isSafeHttpsUrl(entry.url)) return false;
        if (seenUrls.has(entry.url) || excludeUrls?.has(entry.url)) return false;
        if (
          TRUSTMRR_ANONYMOUS_SLUG.test(entry.url) ||
          TRUSTMRR_ANONYMOUS_SLUG.test(entry.name)
        ) {
          return false;
        }
        const effectiveRev = Math.max(entry.revenue30d, entry.mrr);
        if (
          effectiveRev < 150 &&
          (entry.acquisitionChannel !== undefined ||
            entry.revenue30d === 0 ||
            entry.mrr === 0)
        ) {
          if (
            effectiveRev > 0 ||
            entry.acquisitionChannel !== undefined ||
            !entry.isForSale
          ) {
            return false;
          }
        }
        return true;
      };

      // Deep vertical & acquisition-channel discovery: count ONLY truly eligible (non-anonymous,
      // >= $150 verified revenue, un-excluded) entries so anonymous homepage placeholders never
      // suppress deep discovery across `/recent`, `/acquire/micro-saas`, and `/channels/*`.
      const unexcludedEligibleBeforeDeep = new Set(
        directEntries.filter(isEligibleDirectEntry).map((e) => e.url)
      ).size;
      if (candidates.length + unexcludedEligibleBeforeDeep < limit) {
        const daySeed = Math.floor(Date.now() / 86_400_000);
        const channelPages = TRUSTMRR_DEEP_DISCOVERY_PAGES.slice(3);
        const rotatedChannels = [
          channelPages[daySeed % channelPages.length]!,
          channelPages[(daySeed + 1) % channelPages.length]!,
          channelPages[(daySeed + 2) % channelPages.length]!,
        ];
        const deepTargets = [
          ...TRUSTMRR_DEEP_DISCOVERY_PAGES.slice(0, 3),
          ...rotatedChannels,
        ];

        const deepResponses = await Promise.all(
          deepTargets.map(async (target) => {
            const res = await fetchWithTimeout(target.url, {}, 10_000).catch(
              () => null
            );
            if (!res || !res.ok) return [];
            const html = await res.text().catch(() => "");
            if (!html) return [];
            const jsonLd = parseTrustMrrJsonLdFromHtml(html).map((item) => ({
              ...item,
              acquisitionChannel:
                item.acquisitionChannel ?? target.acquisitionChannel,
            }));
            const ssrCards = parseTrustMrrSsrCardsFromHtml(html, {
              acquisitionChannel: target.acquisitionChannel,
              defaultForSale: target.defaultForSale,
            });
            return [...jsonLd, ...ssrCards];
          })
        );
        for (const list of deepResponses) {
          directEntries.push(...list);
        }
      }

      addScannedCountFromExternal(directEntries.length);

      for (const entry of directEntries) {
        if (!isEligibleDirectEntry(entry)) continue;
        const effectiveRev = Math.max(entry.revenue30d, entry.mrr);
        seenUrls.add(entry.url);

        const revLabel = formatCompactUsd(entry.revenue30d);
        const mrrLabel = entry.mrr >= 150 ? formatCompactUsd(entry.mrr) : "";
        const priceLabel = formatCompactUsd(entry.askingPrice);
        const multLabel =
          entry.multiple > 0 ? `${entry.multiple.toFixed(1)}x` : "";
        const metricParts = [
          mrrLabel
            ? `MRR ${mrrLabel}`
            : revLabel
              ? `验证营收 ${revLabel}`
              : "",
          priceLabel
            ? `叫价 ${priceLabel}`
            : entry.acquisitionChannel
              ? `${entry.acquisitionChannel} 获客`
              : "",
          multLabel ? `(${multLabel})` : "",
        ].filter(Boolean);

        const descSnippet = entry.description
          ? truncateAtWordBoundary(entry.description, 320)
          : entry.name;
        const marginNote =
          entry.profitMargin > 0
            ? ` · ${Math.round(entry.profitMargin)}% profit margin`
            : "";
        const channelNote = entry.acquisitionChannel
          ? ` | Primary Acquisition Channel: ${entry.acquisitionChannel}`
          : "";
        const indieSweetSpotBonus =
          effectiveRev >= 300 && effectiveRev <= 85_000 ? 10 : 0;

        candidates.push({
          title: entry.name,
          summary: `TrustMRR Stripe/Payment-verified startup${entry.category ? ` (${entry.category})` : ""}${channelNote}: ${descSnippet}${marginNote}`,
          url: entry.url,
          sourcePlatform: "trustmrr",
          sourceSublabel: entry.isForSale
            ? "TrustMRR 待售榜"
            : "TrustMRR 实名榜",
          rawMetric: metricParts.slice(0, 2).join(" · ") || "Stripe 实名验证",
          publishedAt: new Date().toISOString(),
          launchMeta: {
            discussionUrl: entry.url,
          },
          rankScore:
            (effectiveRev > 0
              ? Math.min(90, Math.log10(effectiveRev + 10) * 18)
              : 36) +
            (entry.isForSale ? 6 : 0) +
            (entry.acquisitionChannel ? 5 : 0) +
            indieSweetSpotBonus,
          slugUrl: entry.url,
          fromDirectHtml: true,
        });
      }
    }

    const picked = candidates
      .sort((a, b) => b.rankScore - a.rankScore)
      .slice(0, limit);

    const prependTrustMrrBadge = (
      mrrLabel: string,
      currentMetric: string
    ): string => {
      const firstSegment = currentMetric.split(" · ")[0]?.trim() ?? "";
      const combined = firstSegment
        ? `MRR ${mrrLabel} · ${firstSegment}`
        : `MRR ${mrrLabel}`;
      return combined.length <= 28 ? combined : `MRR ${mrrLabel}`;
    };

    const enrichDetailFromDirectHtml = async (
      item: (typeof picked)[number]
    ): Promise<void> => {
      const directDetail = await fetchWithTimeout(
        item.slugUrl,
        {},
        9_000
      ).catch(() => null);
      if (!directDetail || !directDetail.ok) return;
      const detailHtml = await directDetail.text().catch(() => "");
      if (!detailHtml) return;
      const parsed = parseTrustMrrStartupDetailHtml(detailHtml);
      if (parsed.productUrl) {
        item.launchMeta = {
          ...item.launchMeta,
          productUrl: parsed.productUrl,
          discussionUrl: item.slugUrl,
        };
      }
      if (
        parsed.mrrLabel &&
        parseDollarValue(parsed.mrrLabel) >= 150 &&
        !/\bMRR\s*\$/i.test(item.rawMetric)
      ) {
        item.rawMetric = prependTrustMrrBadge(parsed.mrrLabel, item.rawMetric);
      }
      if (parsed.metaDescription && parsed.metaDescription.length > 40) {
        item.summary = `${item.summary} | Startup Details: ${parsed.metaDescription.slice(0, 400)}`;
      }
    };

    // 经由全局 Jina 并发节流池拉取详情页；若为直连兜底或 Jina 失败，则直接解析详情页 JSON-LD 补齐官网与 MRR
    await Promise.all(
      picked.map(async (item) => {
        try {
          if (item.fromDirectHtml) {
            await enrichDetailFromDirectHtml(item);
            return;
          }

          const dRes = await fetchViaJinaMarkdown(item.slugUrl, 9000);
          if (!dRes || !dRes.ok) {
            await enrichDetailFromDirectHtml(item);
            return;
          }
          const dMd = await dRes.text();
          const titleLine = dMd
            .match(/^Title:\s*(.+)$/m)?.[1]
            ?.replace(/\s*[-|]\s*TrustMRR.*$/i, "")
            .trim();
          const contentIdx = dMd.indexOf("Markdown Content:");
          if (contentIdx !== -1) {
            const afterHeader = dMd.slice(contentIdx + 17);
            // 跳过顶栏赞助商卡片区，从正文 H1 标题 (# StartupName) 开始截取真实详情
            const h1Idx = afterHeader.search(/^#\s+[^\n]+/m);
            const mainSection =
              h1Idx !== -1 ? afterHeader.slice(h1Idx) : afterHeader;

            // 提取 TrustMRR 详情页内的产品独立官网外链（排除社交账号与支付商域名）
            const extUrlMatches = [
              ...mainSection.matchAll(/\[[^\]]+\]\((https:\/\/[^\s\)]+)\)/gi),
            ];
            const externalStartupSite = extUrlMatches
              .map((m) => m[1].replace(/[.,;]+$/, "").trim())
              .find(
                (u) =>
                  isSafeHttpsUrl(u) &&
                  !TRUSTMRR_EXCLUDED_EXT_HOST.test(new URL(u).hostname)
              );
            if (externalStartupSite) {
              item.launchMeta = {
                ...item.launchMeta,
                productUrl: externalStartupSite,
                discussionUrl: item.slugUrl,
              };
            }

            const cleanBody = mainSection
              .replace(/!\[[^\]]*\]\([^\)]+\)/g, "")
              .replace(/\[([^\]]+)\]\([^\)]+\)/g, "$1")
              .replace(/\s+/g, " ")
              .trim();

            const mrrMatch = cleanBody.match(/MRR\s*(\$[\d,.]+[kKmM]?)/i)?.[1];
            if (mrrMatch && !/\bMRR\s*\$/i.test(item.rawMetric)) {
              item.rawMetric = prependTrustMrrBadge(mrrMatch, item.rawMetric);
            }
            if (titleLine && titleLine.length > 4) {
              item.title = titleLine;
            }
            if (cleanBody.length > 60) {
              item.summary = `${item.summary} | Startup Details: ${cleanBody.slice(0, 440)}`;
            }
          }
        } catch {
          // 保留列表卡片信息兜底
        }
      })
    );

    return picked.map(
      ({ rankScore: _r, slugUrl: _s, fromDirectHtml: _d, ...rest }) => rest
    );
  } catch (err) {
    console.warn("[Collector] TrustMRR fetch skipped:", err);
    return [];
  }
}
