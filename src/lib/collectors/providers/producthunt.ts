import { truncateAtWordBoundary } from "@/lib/utils";
import {
  decodeHtmlEntitiesOnce,
  decodeXmlLayer,
  stripHtmlAndDecode,
} from "../shared/html-text";
import {
  fetchHtmlBounded,
  fetchWithTimeout,
  isSafePublicHttpUrl,
  mapWithConcurrency,
} from "../shared/http-ssrf";
import { addScannedCount } from "../shared/scan-counter";
import type { RawFetchedItem } from "../shared/types";
import {
  appendUniqueSegment,
  cleanProductHuntOfficialUrl,
  extractOfficialSiteSignals,
  isProductHuntHost,
  isUrlInExcludeSet,
  type OfficialSiteSignals,
  PH_COMMERCIAL_SIGNAL_PATTERN,
  PH_DISCUSSION_FOOTER_RE,
  PH_NON_COMMERCIAL_TOY_PATTERN,
  PH_REDIRECT_LINK_RE,
  stripTrackingParams,
} from "./producthunt-parser";

export { extractOfficialSiteSignals, type OfficialSiteSignals };

// ============================================================================
// 2. Product Hunt 每日新品流（Top 15 实榜 + 官方 301 直达官网富化）
// ============================================================================
async function resolveProductHuntOfficialUrl(
  redirectUrl: string,
  timeoutMs = 4000
): Promise<string | undefined> {
  if (!isSafePublicHttpUrl(redirectUrl)) return undefined;
  try {
    const initial = new URL(redirectUrl.trim());
    if (!/(?:^|\.)producthunt\.com$/i.test(initial.hostname)) return undefined;
    if (!initial.pathname.startsWith("/r/")) return undefined;
  } catch {
    return undefined;
  }

  try {
    let currentUrl = redirectUrl.trim();
    for (let hop = 0; hop <= 3; hop++) {
      if (!isSafePublicHttpUrl(currentUrl)) return undefined;

      let res = await fetchWithTimeout(
        currentUrl,
        { method: "HEAD", redirect: "manual" },
        timeoutMs
      );
      await res.body?.cancel().catch(() => undefined);

      if (
        res.status === 405 ||
        res.status === 501 ||
        (res.status >= 300 && res.status < 400 && !res.headers.get("location"))
      ) {
        res = await fetchWithTimeout(
          currentUrl,
          { method: "GET", redirect: "manual" },
          timeoutMs
        );
        await res.body?.cancel().catch(() => undefined);
      }

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location || hop === 3) return undefined;
        const nextUrl = new URL(location, currentUrl).toString();
        if (!isSafePublicHttpUrl(nextUrl)) return undefined;
        const nextHost = new URL(nextUrl).hostname;
        if (!isProductHuntHost(nextHost)) {
          return cleanProductHuntOfficialUrl(nextUrl);
        }
        currentUrl = nextUrl;
        continue;
      }

      return undefined;
    }
  } catch {
    return undefined;
  }

  return undefined;
}

async function fetchOfficialSiteEnrichment(
  productUrl: string,
  timeoutMs = 4500
): Promise<Partial<OfficialSiteSignals>> {
  const home = await fetchHtmlBounded(productUrl, 140_000, 3, timeoutMs);
  if (!home) return {};

  const signals = extractOfficialSiteSignals(home.html, home.finalUrl);
  if (!signals.hasExplicitCurrencyPricing && signals.pricingPageUrl) {
    const pricingPage = await fetchHtmlBounded(
      signals.pricingPageUrl,
      110_000,
      2,
      3000
    );
    if (pricingPage) {
      const pricingSignals = extractOfficialSiteSignals(
        pricingPage.html,
        pricingPage.finalUrl
      );
      if (pricingSignals.jsonLdOffers && !signals.jsonLdOffers) {
        signals.jsonLdOffers = pricingSignals.jsonLdOffers;
      }
      if (pricingSignals.hasExplicitCurrencyPricing) {
        signals.pricingCues = pricingSignals.pricingCues;
        signals.hasExplicitCurrencyPricing = true;
      } else if (signals.pricingCues.length === 0) {
        signals.pricingCues = pricingSignals.pricingCues;
      }
    }
  }

  return signals;
}

export async function fetchProductHuntFeed(
  limit = 15,
  excludeUrls?: Set<string>,
  options?: {
    topRankWindow?: number;
    enrichOfficialSite?: boolean;
    prioritizeCommercial?: boolean;
  }
): Promise<RawFetchedItem[]> {
  try {
    const res = await fetchWithTimeout("https://www.producthunt.com/feed", {}, 10000);
    if (!res.ok) return [];
    const xml = await res.text();
    const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) ?? [];
    addScannedCount(entries.length);

    const rankWindow = Math.max(limit, options?.topRankWindow ?? 15);
    const boundedCount = Math.min(entries.length, rankWindow);

    interface ParsedPhCandidate {
      rank: number;
      title: string;
      tagline: string;
      phUrl: string;
      redirectUrl?: string;
      author?: string;
      publishedAt: string;
    }

    const candidates: ParsedPhCandidate[] = [];
    for (let idx = 0; idx < boundedCount; idx++) {
      const entry = entries[idx];
      const titleMatch = entry.match(/<title>([\s\S]*?)<\/title>/);
      const contentMatch = entry.match(/<content[^>]*>([\s\S]*?)<\/content>/);
      const linkMatch = entry.match(/<link[^>]*href="([^"]+)"/);
      const publishedMatch = entry.match(/<published>([\s\S]*?)<\/published>/);
      const updatedMatch = entry.match(/<updated>([\s\S]*?)<\/updated>/);
      const authorMatch = entry.match(
        /<author>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/
      );

      const rawLink = linkMatch ? decodeHtmlEntitiesOnce(linkMatch[1].trim()) : "";
      if (!rawLink || !isSafePublicHttpUrl(rawLink)) continue;
      const phUrl = stripTrackingParams(rawLink);
      if (isUrlInExcludeSet(rawLink, excludeUrls) || isUrlInExcludeSet(phUrl, excludeUrls)) {
        continue;
      }

      const decodedContent = contentMatch ? decodeXmlLayer(contentMatch[1]) : "";
      const redirectMatch = decodedContent.match(PH_REDIRECT_LINK_RE);
      const redirectUrl = redirectMatch
        ? decodeHtmlEntitiesOnce(redirectMatch[0])
        : undefined;
      const tagline = stripHtmlAndDecode(
        decodedContent.replace(PH_DISCUSSION_FOOTER_RE, "")
      );

      const pubTs = publishedMatch ? Date.parse(publishedMatch[1].trim()) : NaN;
      const updTs = updatedMatch ? Date.parse(updatedMatch[1].trim()) : NaN;
      const chosenTs =
        Number.isFinite(updTs) && (!Number.isFinite(pubTs) || updTs >= pubTs)
          ? updTs
          : Number.isFinite(pubTs)
            ? pubTs
            : Date.now();

      candidates.push({
        rank: idx + 1,
        title: titleMatch
          ? stripHtmlAndDecode(decodeXmlLayer(titleMatch[1])) || "Product Hunt Launch"
          : "Product Hunt Launch",
        tagline,
        phUrl,
        redirectUrl,
        author: authorMatch?.[1]
          ? stripHtmlAndDecode(decodeXmlLayer(authorMatch[1]))
          : undefined,
        publishedAt: new Date(chosenTs).toISOString(),
      });
    }

    const shouldEnrich = options?.enrichOfficialSite !== false;
    const prioritizeCommercial = Boolean(options?.prioritizeCommercial);
    interface EnrichedPhEntry {
      item: RawFetchedItem;
      rank: number;
      commercialScore: number;
      isPureToy: boolean;
    }

    const resolvedItems = await mapWithConcurrency(
      candidates,
      5,
      async (cand): Promise<EnrichedPhEntry | null> => {
        let officialUrl: string | undefined;
        let site: Partial<OfficialSiteSignals> = {};

        if (shouldEnrich && cand.redirectUrl) {
          officialUrl = await resolveProductHuntOfficialUrl(cand.redirectUrl);
          if (officialUrl && isUrlInExcludeSet(officialUrl, excludeUrls)) {
            return null;
          }
          if (officialUrl) {
            site = await fetchOfficialSiteEnrichment(officialUrl);
          }
        }

        const summaryParts: string[] = [];
        if (cand.tagline) {
          summaryParts.push(cand.tagline);
        }

        const siteOverview = [site.title, site.metaDescription ?? site.jsonLdDescription]
          .filter(Boolean)
          .join(" — ");
        if (siteOverview) {
          appendUniqueSegment(summaryParts, "Official Site", siteOverview);
        }
        if (site.heroHeading) {
          appendUniqueSegment(summaryParts, "Hero", site.heroHeading);
        }
        if (site.jsonLdCategory) {
          appendUniqueSegment(summaryParts, "Category", site.jsonLdCategory);
        }
        const pricingInfo = [
          site.jsonLdOffers,
          ...(site.pricingCues ?? []),
        ]
          .filter(Boolean)
          .filter((v, i, arr) => arr.indexOf(v) === i)
          .join(", ");
        if (pricingInfo) {
          appendUniqueSegment(summaryParts, "Pricing", pricingInfo);
        }
        if (cand.author && (summaryParts.length > 1 || officialUrl)) {
          appendUniqueSegment(summaryParts, "Maker", cand.author);
        }

        const rawSummary = summaryParts.join(" | ");
        const summary = rawSummary
          ? truncateAtWordBoundary(rawSummary, 780)
          : "";

        const fullBlob = `${cand.title} ${summary}`;
        const commercialMatches = new Set(
          (
            fullBlob.match(new RegExp(PH_COMMERCIAL_SIGNAL_PATTERN.source, "gi")) ??
            []
          ).map((m) => m.toLowerCase())
        );
        const hasPricingEvidence =
          Boolean(site.hasExplicitCurrencyPricing) || Boolean(pricingInfo);
        const isPureToy =
          PH_NON_COMMERCIAL_TOY_PATTERN.test(fullBlob) &&
          !hasPricingEvidence &&
          commercialMatches.size === 0;
        const commercialScore =
          (site.hasExplicitCurrencyPricing ? 26 : pricingInfo ? 12 : 0) +
          Math.min(4, commercialMatches.size) * 7 +
          (officialUrl ? 5 : 0) +
          Math.max(0, 18 - cand.rank);

        return {
          item: {
            title: cand.title,
            summary,
            url: cand.phUrl,
            sourcePlatform: "producthunt" as const,
            sourceSublabel: `PH Top #${cand.rank}`,
            rawMetric: `PH Daily #${cand.rank}`,
            publishedAt: cand.publishedAt,
            launchMeta: {
              ...(officialUrl ? { productUrl: officialUrl } : {}),
              discussionUrl: cand.phUrl,
            },
          },
          rank: cand.rank,
          commercialScore,
          isPureToy,
        };
      }
    );

    const validEntries = resolvedItems.filter(
      (entry): entry is EnrichedPhEntry => entry !== null
    );
    if (!prioritizeCommercial) {
      return validEntries.slice(0, limit).map((e) => e.item);
    }

    return validEntries
      .filter((entry) => !entry.isPureToy)
      .sort(
        (a, b) =>
          b.commercialScore - a.commercialScore || a.rank - b.rank
      )
      .slice(0, limit)
      .map((e) => e.item);
  } catch (err) {
    console.warn("[Collector] Product Hunt fetch skipped:", err);
    return [];
  }
}
