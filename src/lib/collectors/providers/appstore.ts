import { cleanText } from "../shared/html-text";
import { fetchWithTimeout, isSafeHttpsUrl } from "../shared/http-ssrf";
import { addScannedCountFromExternal } from "../shared/scan-counter";
import type { RawFetchedItem } from "../shared/types";
import {
  evaluateGrowthMilestoneReentry,
  type HistoricalSignalMatch,
} from "../url/milestone-history";
import { extractAppStoreTrackId } from "../url/product-identity";
import {
  APPSTORE_CHARTS,
  type AppStoreCandidate,
  type AppStoreGenreId,
  type AppStoreIapTier,
  type AppStoreIndieEvaluation,
  BIG_TECH_APP_TITLE_PATTERN,
  BIG_TECH_PUBLISHER_PATTERN,
  evaluateAppStoreIndieLookupProfile,
  HARDWARE_COMPANION_PATTERN,
  isLikelyPersonalIndiePublisher,
  type ItunesChartConfig,
  type ItunesLookupAppRecord,
  type ItunesRssEntry,
  type ParsedAppStoreIapSummary,
  parseAppStoreIapTiersFromHtml,
  sanitizeAppStoreSellerUrl,
  selectDiverseAppStoreCandidates,
} from "./appstore-parser";

export {
  APPSTORE_CHARTS,
  evaluateAppStoreIndieLookupProfile,
  isLikelyPersonalIndiePublisher,
  parseAppStoreIapTiersFromHtml,
  sanitizeAppStoreSellerUrl,
  type AppStoreGenreId,
  type AppStoreIapTier,
  type AppStoreIndieEvaluation,
  type ItunesChartConfig,
  type ItunesLookupAppRecord,
  type ParsedAppStoreIapSummary,
};

// ============================================================================
// 2. App Store 美区/日区六大高内购畅销榜 JSON（效率/工具/摄影/健康/教育/商务，过滤大厂与硬件配套）
// ============================================================================
async function fetchItunesLookupByCountry(
  country: "us" | "jp",
  trackIds: readonly string[]
): Promise<Map<string, ItunesLookupAppRecord>> {
  const map = new Map<string, ItunesLookupAppRecord>();
  const uniqueIds = Array.from(
    new Set(trackIds.filter((id) => /^\d{5,15}$/.test(id)))
  );
  const chunkSize = 140;

  for (let offset = 0; offset < uniqueIds.length; offset += chunkSize) {
    const chunk = uniqueIds.slice(offset, offset + chunkSize);
    try {
      const url = `https://itunes.apple.com/lookup?id=${chunk.join(",")}&country=${country}`;
      const res = await fetchWithTimeout(url, {}, 10_000);
      if (!res.ok) continue;
      const json = (await res.json()) as {
        results?: Array<Record<string, unknown>>;
      };
      for (const rec of json.results ?? []) {
        const tid = rec.trackId;
        if (typeof tid !== "number" && typeof tid !== "string") continue;
        map.set(String(tid), {
          trackId: Number(tid),
          trackName:
            typeof rec.trackName === "string" ? rec.trackName : undefined,
          artistId:
            typeof rec.artistId === "number" ? rec.artistId : undefined,
          artistName:
            typeof rec.artistName === "string" ? rec.artistName : undefined,
          sellerName:
            typeof rec.sellerName === "string" ? rec.sellerName : undefined,
          sellerUrl:
            typeof rec.sellerUrl === "string" ? rec.sellerUrl : undefined,
          price: typeof rec.price === "number" ? rec.price : undefined,
          formattedPrice:
            typeof rec.formattedPrice === "string"
              ? rec.formattedPrice
              : undefined,
          releaseDate:
            typeof rec.releaseDate === "string" ? rec.releaseDate : undefined,
          currentVersionReleaseDate:
            typeof rec.currentVersionReleaseDate === "string"
              ? rec.currentVersionReleaseDate
              : undefined,
          userRatingCount:
            typeof rec.userRatingCount === "number"
              ? rec.userRatingCount
              : undefined,
          averageUserRating:
            typeof rec.averageUserRating === "number"
              ? rec.averageUserRating
              : undefined,
          primaryGenreName:
            typeof rec.primaryGenreName === "string"
              ? rec.primaryGenreName
              : undefined,
        });
      }
    } catch {
      // Gracefully fall back to RSS metadata when Lookup API is unreachable or unmocked in offline tests
    }
  }

  return map;
}

async function fetchItunesArtistPortfolioCounts(
  artistIds: readonly number[]
): Promise<Map<number, number>> {
  const counts = new Map<number, number>();
  const uniqueArtists = Array.from(
    new Set(artistIds.filter((id) => Number.isInteger(id) && id > 0))
  ).slice(0, 40);
  const chunkSize = 20;

  for (let offset = 0; offset < uniqueArtists.length; offset += chunkSize) {
    const chunk = uniqueArtists.slice(offset, offset + chunkSize);
    try {
      const url = `https://itunes.apple.com/lookup?id=${chunk.join(",")}&entity=software&limit=200`;
      const res = await fetchWithTimeout(url, {}, 10_000);
      if (!res.ok) continue;
      const json = (await res.json()) as {
        results?: Array<Record<string, unknown>>;
      };
      for (const rec of json.results ?? []) {
        const wrapper = String(rec.wrapperType ?? "");
        const aid = typeof rec.artistId === "number" ? rec.artistId : 0;
        if (!aid) continue;
        if (wrapper === "software" || rec.kind === "software") {
          counts.set(aid, (counts.get(aid) ?? 0) + 1);
        } else if (!counts.has(aid)) {
          counts.set(aid, 0);
        }
      }
    } catch {
      // Optional enrichment; skip gracefully on offline/network failure
    }
  }

  return counts;
}

export interface AppStoreFetchOptions {
  /**
   * Optional >= 30-day historical App Store records. When supplied, previously-seen
   * apps that do NOT qualify for a 30+ day Growth Milestone rank jump are filtered
   * out before occupying `limit` slots, while breakout rank jumps are preserved so
   * `resolveCandidatesWithHistory` can admit them as `#milestone-*` entries.
   */
  olderHistoricalMatches?: readonly HistoricalSignalMatch[];
  todayDateKey?: string;
}

export async function fetchAppStoreTopGrossing(
  limit = 10,
  excludeUrls?: Set<string>,
  options?: AppStoreFetchOptions
): Promise<RawFetchedItem[]> {
  type RawAppStoreEntry = {
    chart: ItunesChartConfig;
    rank: number;
    appName: string;
    artist: string;
    cleanedSummary: string;
    rawLink: string;
    trackId: string | null;
    bundleId: string;
    releaseTs: number;
    ageMonths: number;
    releaseYear: number | null;
    hasSubscriptionCue: boolean;
  };
  const rawEntries: RawAppStoreEntry[] = [];
  const usCandidates: AppStoreCandidate[] = [];
  const jpCandidates: AppStoreCandidate[] = [];

  // Pre-index Apple numeric App IDs from `excludeUrls` so cross-region (/us/ vs /jp/)
  // and renamed-slug variants of recently-ingested apps are filtered BEFORE eating quota.
  const excludedAppIds = new Set<string>();
  if (excludeUrls) {
    for (const excludedUrl of excludeUrls) {
      const id = extractAppStoreTrackId(excludedUrl);
      if (id) excludedAppIds.add(id);
    }
  }

  // Keep latest >= 30d historical baseline per Apple numeric App ID for milestone pre-check
  const olderLatestByAppId = new Map<string, HistoricalSignalMatch>();
  if (options?.olderHistoricalMatches) {
    for (const row of options.olderHistoricalMatches) {
      const id =
        extractAppStoreTrackId(row.sourceUrl) ??
        extractAppStoreTrackId(row.productUrl);
      if (!id) continue;
      const prev = olderLatestByAppId.get(id);
      if (!prev || row.dateKey > prev.dateKey) {
        olderLatestByAppId.set(id, row);
      }
    }
  }
  const milestoneTodayDateKey =
    options?.todayDateKey ?? new Date().toISOString().slice(0, 10);

  await Promise.all(
    APPSTORE_CHARTS.map(async (chart) => {
      try {
        const url = `https://itunes.apple.com/${chart.country}/rss/topgrossingapplications/limit=60/genre=${chart.genreId}/json`;
        const res = await fetchWithTimeout(url, {}, 12000);
        if (!res.ok) return;

        const data = (await res.json()) as {
          feed?: { entry?: ItunesRssEntry[] };
        };
        const entries = data.feed?.entry ?? [];
        addScannedCountFromExternal(entries.length);

        entries.forEach((entry, idx) => {
          const rank = idx + 1;
          const appName = entry["im:name"]?.label?.trim() ?? "";
          const artist = entry["im:artist"]?.label?.trim() ?? "";
          const rawSummary = entry.summary?.label ?? "";
          const rawLink = entry.id?.label?.split("?")[0] ?? "";
          const trackId =
            extractAppStoreTrackId(rawLink) ??
            extractAppStoreTrackId(entry.id?.attributes?.["im:id"]);
          const bundleId =
            entry.id?.attributes?.["im:bundleId"] ??
            entry.id?.attributes?.["im:id"] ??
            rawLink;
          const releaseStr = entry["im:releaseDate"]?.label ?? "";

          if (!appName || !rawLink || !isSafeHttpsUrl(rawLink)) return;
          if (excludeUrls?.has(rawLink)) return;
          if (trackId && excludedAppIds.has(trackId)) return;

          if (
            BIG_TECH_PUBLISHER_PATTERN.test(artist) ||
            BIG_TECH_APP_TITLE_PATTERN.test(appName) ||
            HARDWARE_COMPANION_PATTERN.test(`${appName} ${rawSummary.slice(0, 400)}`)
          ) {
            return;
          }

          const releaseTs = releaseStr ? Date.parse(releaseStr) : NaN;
          const ageMonths = Number.isFinite(releaseTs)
            ? Math.max(0, (Date.now() - releaseTs) / (30.44 * 86400 * 1000))
            : 36;
          const releaseYear = Number.isFinite(releaseTs)
            ? new Date(releaseTs).getUTCFullYear()
            : null;

          const hasSubscriptionCue =
            /weekly|annual|lifetime|subscription|free trial|ai\b|gpt|scanner|voice|note|habit|widget|cleaner|pdf|translator|calorie|macro|fasting|workout|sleep|focus|adhd|flashcard|study|tutor|quiz|vocab|headshot|upscale|caption|teleprompter|invoice|receipt|contract|esign|fax|文字起こし|AI|サブスク|月額|年額|無料トライアル|カロリー|筋トレ|睡眠|単語|暗記|資格|字幕|請求書|領収書/i.test(
              `${appName} ${rawSummary}`
            );

          rawEntries.push({
            chart,
            rank,
            appName,
            artist,
            cleanedSummary: cleanText(rawSummary).slice(0, 500),
            rawLink,
            trackId,
            bundleId,
            releaseTs,
            ageMonths,
            releaseYear,
            hasSubscriptionCue,
          });
        });
      } catch (err) {
        console.warn(`[Collector] AppStore ${chart.sublabel} skipped:`, err);
      }
    })
  );

  // Batch enrich via Apple official iTunes Lookup API (1 call per storefront + bounded artist portfolio lookup)
  const usTrackIds = rawEntries
    .filter((e) => e.chart.country === "us" && e.trackId)
    .map((e) => e.trackId!);
  const jpTrackIds = rawEntries
    .filter((e) => e.chart.country === "jp" && e.trackId)
    .map((e) => e.trackId!);

  const [usLookupMap, jpLookupMap] = await Promise.all([
    usTrackIds.length > 0
      ? fetchItunesLookupByCountry("us", usTrackIds)
      : Promise.resolve(new Map<string, ItunesLookupAppRecord>()),
    jpTrackIds.length > 0
      ? fetchItunesLookupByCountry("jp", jpTrackIds)
      : Promise.resolve(new Map<string, ItunesLookupAppRecord>()),
  ]);

  const candidateArtistIds: number[] = [];
  for (const raw of rawEntries) {
    if (!raw.trackId) continue;
    const lookup =
      raw.chart.country === "us"
        ? usLookupMap.get(raw.trackId)
        : jpLookupMap.get(raw.trackId);
    if (
      lookup?.artistId &&
      (lookup.userRatingCount ?? 0) < 80_000 &&
      !(lookup.sellerName && BIG_TECH_PUBLISHER_PATTERN.test(lookup.sellerName))
    ) {
      candidateArtistIds.push(lookup.artistId);
    }
  }
  const artistPortfolioCounts =
    candidateArtistIds.length > 0
      ? await fetchItunesArtistPortfolioCounts(candidateArtistIds)
      : new Map<number, number>();

  for (const raw of rawEntries) {
    const { chart, rank, appName, artist, rawLink, trackId, bundleId } = raw;
    const lookup = trackId
      ? chart.country === "us"
        ? usLookupMap.get(trackId)
        : jpLookupMap.get(trackId)
      : undefined;

    const effectiveReleaseTs =
      lookup?.releaseDate && Number.isFinite(Date.parse(lookup.releaseDate))
        ? Date.parse(lookup.releaseDate)
        : raw.releaseTs;
    const effectiveAgeMonths = Number.isFinite(effectiveReleaseTs)
      ? Math.max(0, (Date.now() - effectiveReleaseTs) / (30.44 * 86400 * 1000))
      : raw.ageMonths;
    const effectiveReleaseYear = Number.isFinite(effectiveReleaseTs)
      ? new Date(effectiveReleaseTs).getUTCFullYear()
      : raw.releaseYear;

    const portfolioAppCount =
      lookup?.artistId !== undefined
        ? artistPortfolioCounts.get(lookup.artistId)
        : undefined;

    const indieEval = evaluateAppStoreIndieLookupProfile({
      rank,
      ageMonths: effectiveAgeMonths,
      hasSubscriptionCue: raw.hasSubscriptionCue,
      artist,
      lookupApp: lookup,
      portfolioAppCount,
    });
    if (indieEval.rejected) {
      continue;
    }

    const sellerWebsite = sanitizeAppStoreSellerUrl(lookup?.sellerUrl);
    const displaySeller = (lookup?.sellerName || artist).trim();
    const yearTag =
      effectiveReleaseYear && effectiveReleaseYear >= 2025
        ? ` · ${effectiveReleaseYear}新黑马`
        : indieEval.isUnder18Months
          ? " · 新锐黑马"
          : "";

    const indieProfileNote =
      indieEval.indieHighlights.length > 0
        ? ` | 独立黑马画像: ${indieEval.indieHighlights.join(" · ")}`
        : "";
    const websiteNote = sellerWebsite ? ` | 独立官网: ${sellerWebsite}` : "";

    const candidate: AppStoreCandidate = {
      title: `${appName} (${artist})`,
      summary: `[${chart.sublabel} #${rank}${
        effectiveReleaseYear ? `, 上架年份: ${effectiveReleaseYear}` : ""
      }] 开发者: ${displaySeller}${indieProfileNote}${websiteNote} | 功能与内购描述: ${raw.cleanedSummary}`,
      url: rawLink,
      sourcePlatform: "appstore" as const,
      sourceSublabel: `${chart.sublabel} #${rank}`,
      rawMetric: `${chart.sublabel} #${rank}${yearTag}`,
      publishedAt: Number.isFinite(effectiveReleaseTs)
        ? new Date(effectiveReleaseTs).toISOString()
        : new Date().toISOString(),
      launchMeta:
        Number.isFinite(effectiveReleaseTs) || sellerWebsite
          ? {
              ...(sellerWebsite
                ? { productUrl: sellerWebsite, discussionUrl: rawLink }
                : {}),
              ...(Number.isFinite(effectiveReleaseTs)
                ? {
                    launchedAt: new Date(effectiveReleaseTs).toISOString(),
                    ...(effectiveReleaseYear
                      ? { releaseYear: effectiveReleaseYear }
                      : {}),
                    ageMonths: Math.max(0, Math.round(effectiveAgeMonths)),
                    ageKind: "appstore_release" as const,
                  }
                : {}),
            }
          : undefined,
      score: indieEval.score,
      bundleId,
      trackId,
      country: chart.country,
      rank,
      chartSublabel: chart.sublabel,
      yearTag,
      chartKey: `${chart.country}:${chart.genreId}`,
      indieHighlights: indieEval.indieHighlights,
    };

    if (trackId) {
      const olderMatch = olderLatestByAppId.get(trackId);
      if (olderMatch) {
        const milestone = evaluateGrowthMilestoneReentry({
          candidate,
          previous: olderMatch,
          todayDateKey: milestoneTodayDateKey,
        });
        if (!milestone.eligible) {
          continue;
        }
      }
    }

    if (chart.country === "us") {
      usCandidates.push(candidate);
    } else {
      jpCandidates.push(candidate);
    }
  }

  const selectedCandidates = selectDiverseAppStoreCandidates(
    usCandidates,
    jpCandidates,
    limit
  );

  // Enrich ONLY the final selected `<= limit` apps with App Store SSR HTML In-App Purchase tiers (bounded concurrency = 4)
  const iapConcurrency = 4;
  for (let offset = 0; offset < selectedCandidates.length; offset += iapConcurrency) {
    const batch = selectedCandidates.slice(offset, offset + iapConcurrency);
    await Promise.all(
      batch.map(async (cand) => {
        if (!cand.trackId) return;
        try {
          const detailUrl = `https://apps.apple.com/${cand.country}/app/id${cand.trackId}`;
          const res = await fetchWithTimeout(detailUrl, {}, 6500);
          if (!res.ok) return;
          const html = await res.text();
          const iap = parseAppStoreIapTiersFromHtml(html);
          if (iap.compactRange) {
            cand.rawMetric = `${cand.chartSublabel} #${cand.rank} · 内购 ${iap.compactRange}${cand.yearTag}`;
          }
          if (iap.summaryLine) {
            cand.summary = `${cand.summary} | 内购定价档位: ${iap.summaryLine}`;
          }
        } catch {
          // Gracefully preserve RSS + Lookup metadata if detail HTML fetch fails or is unmocked
        }
      })
    );
  }

  return selectedCandidates.map(
    ({
      score: _s,
      bundleId: _b,
      trackId: _t,
      country: _co,
      rank: _rk,
      chartSublabel: _cs,
      yearTag: _yt,
      chartKey: _c,
      indieHighlights: _ih,
      ...cleanItem
    }) => cleanItem
  );
}
