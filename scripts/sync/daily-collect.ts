import type { D1Executor } from "../../src/db/d1";
import {
  fetchApifyStoreActors,
  fetchAppStoreTopGrossing,
  fetchEmpireFlippersListings,
  fetchGitHubTrending,
  fetchMicronsListings,
  fetchShopifyApps,
  fetchSkoolPaidCommunities,
  fetchTrustMrr,
} from "../../src/lib/collectors/extra-sources";
import {
  DEFAULT_REDDIT_SUBREDDITS,
  fetchAcquireListings,
  fetchHackerNewsAskHN,
  fetchHackerNewsShowHN,
  fetchIndieHackers,
  fetchProductHuntFeed,
  fetchRedditSubreddits,
  getScannedCandidatesCount,
  resetScannedCandidatesCount,
} from "../../src/lib/collectors/sources";
import {
  canonicalizeUrl,
  extractAppStoreTrackId,
  MILESTONE_ELIGIBLE_PLATFORMS,
  resolveCandidatesWithHistory,
  type HistoricalSignalMatch,
} from "../../src/lib/collectors/url-canonical";
import type { SyncRunMode } from "../../src/lib/sync-health";
import {
  buildIncrementalSyncPlan,
  getShanghaiDateKey,
  interleaveCandidateStreams,
  type ScheduleGateDecision,
} from "../../src/lib/sync-schedule";
import type { SignalItem, SourcePlatform } from "../../src/types/signal";
import {
  acquireOrEmpty,
  formatSafeError,
  mapD1RowToSignalItem,
  redactUrlCredentials,
  type D1DailyStatRow,
  type D1SignalRow,
} from "./shared";

export interface DailyCollectionResult {
  syncPlan: ReturnType<typeof buildIncrementalSyncPlan>;
  candidatePlan: ReturnType<typeof resolveCandidatesWithHistory>;
  runStartedAtMs: number;
  runMode: SyncRunMode;
  rawScannedTotal: number;
  totalMatchedCount: number;
  fetchedCountsByPlatform: Record<SourcePlatform, number>;
  todayRawRowById: Map<string, D1SignalRow>;
  existingTodayStat?: D1DailyStatRow;
}

export async function collectDailyCandidates(params: {
  d1: D1Executor | null;
  today: string;
  skipIfTodaySynced: boolean;
  scheduleGate: ScheduleGateDecision;
}): Promise<DailyCollectionResult> {
  const { d1, today, skipIfTodaySynced, scheduleGate } = params;

  console.log(
    `🚀 [AI Founder Radar] 开始同步 ${today} 海外商业信号至 Cloudflare D1（简/繁/英/日四语种）${
      process.env.HTTPS_PROXY
        ? ` (代理: ${redactUrlCredentials(process.env.HTTPS_PROXY)})`
        : ""
    }...`
  );

  const historicalUrls = new Set<string>();
  const recentWindowHistory: HistoricalSignalMatch[] = [];
  const olderAppStoreHistory: HistoricalSignalMatch[] = [];
  const todayExistingByUrl = new Map<string, SignalItem>();
  const todayRawRowById = new Map<string, D1SignalRow>();
  const todayExistingMatches: HistoricalSignalMatch[] = [];
  let existingTodayStat: D1DailyStatRow | undefined;

  if (d1) {
    try {
      const thirtyDaysAgoDateKey = getShanghaiDateKey(
        new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
      );
      const seventyFiveDaysAgoDateKey = getShanghaiDateKey(
        new Date(Date.now() - 75 * 24 * 60 * 60 * 1000)
      );
      const [
        recentUrlRes,
        olderAppStoreRes,
        todayRowsRes,
        todayStatRow,
        olderStickyCatalogRes,
      ] = await Promise.all([
          d1.query<{
            id: string;
            date_key: string;
            source_platform: string;
            source_sublabel: string;
            source_url: string;
            metrics_badge: string;
            score: number;
            product_url: string | null;
          }>(
            `SELECT
               id, date_key, source_platform, source_sublabel, source_url,
               metrics_badge, score,
               json_extract(translations_json, '$._meta.productUrl') AS product_url
             FROM signal_items
             WHERE date_key > ?1
             ORDER BY date_key DESC, score DESC`,
            [thirtyDaysAgoDateKey]
          ),
          // Indexed lookup (`signal_items_platform_date_score_idx`) for >= 30d App Store
          // baselines so sticky non-milestone apps don't consume the 10-slot chart quota
          // and cross-region / renamed-slug >= 30d apps stay deduplicated by Apple track ID.
          d1.query<{
            id: string;
            date_key: string;
            source_platform: string;
            source_sublabel: string;
            source_url: string;
            metrics_badge: string;
            score: number;
          }>(
            `SELECT
               id, date_key, source_platform, source_sublabel, source_url,
               metrics_badge, score
             FROM signal_items
             WHERE source_platform = 'appstore' AND date_key <= ?1
             ORDER BY date_key DESC
             LIMIT 1000`,
            [thirtyDaysAgoDateKey]
          ),
          d1.query<D1SignalRow>(
            `SELECT * FROM signal_items WHERE date_key = ?1`,
            [today]
          ),
          d1.first<D1DailyStatRow>(
            `SELECT * FROM daily_stats WHERE date_key = ?1 LIMIT 1`,
            [today]
          ),
          // Pre-exclude non-milestone sticky catalogs (`apify`, `shopifyapps`, `indiehackers`, `github`)
          // plus 31..75d unsold M&A catalog cards (`microns`, `empireflippers`) before collection so
          // evergreen page-1 items never consume `limit` and suppress page-2+ deep pagination on Day 31+.
          d1
            .query<{
              date_key: string;
              source_platform: string;
              source_url: string;
            }>(
              `SELECT date_key, source_platform, source_url
               FROM signal_items
               WHERE source_platform IN ('apify', 'shopifyapps', 'indiehackers', 'github', 'microns', 'empireflippers')
                 AND date_key <= ?1
               ORDER BY date_key DESC
               LIMIT 1200`,
              [thirtyDaysAgoDateKey]
            )
            .catch(() => ({
              results: [] as Array<{
                date_key: string;
                source_platform: string;
                source_url: string;
              }>,
            })),
        ]);

      existingTodayStat = todayStatRow ?? undefined;

      for (const row of olderStickyCatalogRes.results) {
        if (row.date_key === today) continue;
        const plat = row.source_platform as SourcePlatform;
        const isEligibleForMilestone = MILESTONE_ELIGIBLE_PLATFORMS.has(plat);
        if (
          !isEligibleForMilestone ||
          row.date_key > seventyFiveDaysAgoDateKey
        ) {
          historicalUrls.add(row.source_url);
          const canon = canonicalizeUrl(row.source_url);
          if (canon) historicalUrls.add(canon);
        }
      }

      for (const row of recentUrlRes.results) {
        if (row.date_key !== today) {
          historicalUrls.add(row.source_url);
          const canon = canonicalizeUrl(row.source_url);
          if (canon) historicalUrls.add(canon);
          // If a recent non-AppStore signal (e.g., PH/HN) linked directly to an App Store app,
          // include its App Store URL so the chart collector avoids re-picking the same App ID.
          if (row.product_url && extractAppStoreTrackId(row.product_url)) {
            historicalUrls.add(row.product_url);
          }
          recentWindowHistory.push({
            id: row.id,
            dateKey: row.date_key,
            sourcePlatform: row.source_platform as SourcePlatform,
            sourceSublabel: row.source_sublabel,
            sourceUrl: row.source_url,
            productUrl: row.product_url,
            metricsBadge: row.metrics_badge,
            score: Number(row.score),
          });
        }
      }

      for (const row of olderAppStoreRes.results) {
        if (row.date_key === today) continue;
        olderAppStoreHistory.push({
          id: row.id,
          dateKey: row.date_key,
          sourcePlatform: row.source_platform as SourcePlatform,
          sourceSublabel: row.source_sublabel,
          sourceUrl: row.source_url,
          productUrl: null,
          metricsBadge: row.metrics_badge,
          score: Number(row.score),
        });
      }

      for (const row of todayRowsRes.results) {
        const mapped = mapD1RowToSignalItem(row);
        todayExistingByUrl.set(row.source_url, mapped);
        todayRawRowById.set(row.id, row);
        todayExistingMatches.push({
          id: row.id,
          dateKey: row.date_key,
          sourcePlatform: row.source_platform as SourcePlatform,
          sourceSublabel: row.source_sublabel,
          sourceUrl: row.source_url,
          productUrl: mapped.translations?._meta?.productUrl ?? null,
          metricsBadge: row.metrics_badge,
          score: Number(row.score),
        });
      }
    } catch (err) {
      console.warn("⚠️ 读取 D1 已存在 URL 缓存时跳过:", formatSafeError(err));
    }
  }

  const syncPlan = buildIncrementalSyncPlan({
    historicalUrls,
    todayRows: Array.from(todayExistingByUrl.values()),
    defaultAppStoreLimit: 10,
  });

  if (syncPlan.isSupplementRun) {
    console.log(
      `🔄 [${syncPlan.useCompactSupplementQuotas ? "美西精简补采模式" : "增量补采模式"}] 今日已收录 ${syncPlan.todayExistingCount} 条信号（自动并入去重池释放抓取配额${
        syncPlan.appStoreLimit === 0
          ? `；今日已有 ${syncPlan.todayAppStoreCount} 条 App Store 记录，跳过静态榜顺延翻页`
          : ""
      }；本轮配额 PH=${syncPlan.quotas.producthunt}, ShowHN=${syncPlan.quotas.showHn}, AskHN=${syncPlan.quotas.askHn}, GH=${syncPlan.quotas.githubTrending + syncPlan.quotas.githubBreakout}, Reddit=${syncPlan.quotas.redditTotal}）。`
    );
  }

  resetScannedCandidatesCount();
  const runStartedAtMs = Date.now();
  const runMode: SyncRunMode =
    syncPlan.isSupplementRun && !skipIfTodaySynced
      ? "supplement"
      : process.env.GITHUB_EVENT_NAME === "schedule" ||
          skipIfTodaySynced ||
          scheduleGate.isDailyPrimary
        ? "primary"
        : "manual";

  const { quotas } = syncPlan;
  const [
    phItems,
    hnItems,
    askHnItems,
    ihItems,
    acqItems,
    efItems,
    micronsItems,
    skoolItems,
    shopifyItems,
    apifyItems,
    trustItems,
    appStoreItems,
    githubItems,
    redditItems,
  ] = await Promise.all([
    fetchProductHuntFeed(quotas.producthunt, syncPlan.collectorExcludeUrls, {
      topRankWindow: 18,
      prioritizeCommercial: true,
    }),
    fetchHackerNewsShowHN(quotas.showHn, syncPlan.collectorExcludeUrls),
    fetchHackerNewsAskHN(quotas.askHn, syncPlan.collectorExcludeUrls),
    fetchIndieHackers(quotas.indiehackers, syncPlan.collectorExcludeUrls),
    fetchAcquireListings(quotas.acquire, syncPlan.collectorExcludeUrls),
    fetchEmpireFlippersListings(
      quotas.empireflippers,
      syncPlan.collectorExcludeUrls
    ),
    fetchMicronsListings(quotas.microns, syncPlan.collectorExcludeUrls),
    fetchSkoolPaidCommunities(quotas.skool, syncPlan.collectorExcludeUrls),
    fetchShopifyApps(quotas.shopifyapps, syncPlan.collectorExcludeUrls),
    fetchApifyStoreActors(quotas.apify, syncPlan.collectorExcludeUrls),
    fetchTrustMrr(quotas.trustmrr, syncPlan.collectorExcludeUrls),
    quotas.appstore > 0
      ? fetchAppStoreTopGrossing(
          quotas.appstore,
          syncPlan.collectorExcludeUrls,
          {
            olderHistoricalMatches: olderAppStoreHistory,
            todayDateKey: today,
          }
        )
      : Promise.resolve([]),
    fetchGitHubTrending(
      quotas.githubTrending,
      quotas.githubBreakout,
      syncPlan.collectorExcludeUrls
    ),
    fetchRedditSubreddits(
      DEFAULT_REDDIT_SUBREDDITS,
      quotas.redditPerSub,
      syncPlan.collectorExcludeUrls,
      quotas.redditTotal
    ),
  ]);

  // Order streams by verified user click ROI & cashflow proof so audited revenue, traffic-channel
  // breakdowns, and built-in buyer marketplace signals lead round-robin interleaving.
  const rawStreams = [
    acquireOrEmpty(acqItems),
    efItems,
    trustItems,
    micronsItems,
    skoolItems,
    shopifyItems,
    apifyItems,
    redditItems,
    appStoreItems,
    ihItems,
    askHnItems,
    phItems,
    githubItems,
    hnItems,
  ];
  const totalMatchedCount = rawStreams.reduce((acc, s) => acc + s.length, 0);
  const rawScannedTotal = Math.max(
    getScannedCandidatesCount(),
    totalMatchedCount
  );

  // Attribute items by true sourcePlatform so Reddit's Track-3 HN fallback never masks a dead Reddit collector
  const redditNativeCount = redditItems.filter(
    (item) => item.sourcePlatform === "reddit"
  ).length;
  const redditFallbackHnCount = redditItems.length - redditNativeCount;
  const fetchedCountsByPlatform: Record<SourcePlatform, number> = {
    producthunt: phItems.length,
    hackernews: hnItems.length + askHnItems.length + redditFallbackHnCount,
    indiehackers: ihItems.length,
    acquire: acquireOrEmpty(acqItems).length,
    empireflippers: efItems.length,
    microns: micronsItems.length,
    skool: skoolItems.length,
    shopifyapps: shopifyItems.length,
    apify: apifyItems.length,
    reddit: redditNativeCount,
    github: githubItems.length,
    trustmrr: trustItems.length,
    appstore: appStoreItems.length,
  };

  console.log(
    `📡 已扫描 ${rawScannedTotal} 条海外一手动态，初筛命中 ${totalMatchedCount} 条 ` +
      `(PH: ${phItems.length}, ShowHN: ${hnItems.length}, AskHN: ${askHnItems.length}, ` +
      `IH: ${ihItems.length}, Acquire: ${acqItems.length}, EF: ${efItems.length}, Microns: ${micronsItems.length}, ` +
      `Skool: ${skoolItems.length}, Shopify: ${shopifyItems.length}, Apify: ${apifyItems.length}, TrustMRR: ${trustItems.length}, ` +
      `AppStore: ${appStoreItems.length}, GitHub: ${githubItems.length}, Reddit: ${redditNativeCount})`
  );

  const deduped = interleaveCandidateStreams(rawStreams, quotas.interleaveMax);
  const olderHistoricalMatches: HistoricalSignalMatch[] = [
    ...olderAppStoreHistory,
  ];

  if (d1 && deduped.length > 0) {
    type OlderMatchRow = {
      id: string;
      date_key: string;
      source_platform: string;
      source_sublabel: string;
      source_url: string;
      metrics_badge: string;
      score: number;
      product_url: string | null;
    };

    const candidateUrlSet = new Set<string>();
    const milestonePrefixBases = new Set<string>();

    for (const cand of deduped) {
      const rawUrl = cand.url;
      const canonUrl = canonicalizeUrl(rawUrl);
      if (rawUrl && !todayExistingByUrl.has(rawUrl) && !historicalUrls.has(rawUrl)) {
        candidateUrlSet.add(rawUrl);
      }
      if (
        canonUrl &&
        !todayExistingByUrl.has(canonUrl) &&
        !historicalUrls.has(canonUrl)
      ) {
        candidateUrlSet.add(canonUrl);
        candidateUrlSet.add(`${canonUrl}/`);
      }
      if (
        MILESTONE_ELIGIBLE_PLATFORMS.has(cand.sourcePlatform) &&
        canonUrl &&
        !historicalUrls.has(canonUrl)
      ) {
        milestonePrefixBases.add(canonUrl);
      }
    }

    const seenHistoricalIds = new Set<string>(
      olderAppStoreHistory
        .map((m) => m.id)
        .filter((id): id is string => Boolean(id))
    );
    const pushOlderRow = (row: OlderMatchRow) => {
      if (row.date_key === today || seenHistoricalIds.has(row.id)) return;
      seenHistoricalIds.add(row.id);
      olderHistoricalMatches.push({
        id: row.id,
        dateKey: row.date_key,
        sourcePlatform: row.source_platform as SourcePlatform,
        sourceSublabel: row.source_sublabel,
        sourceUrl: row.source_url,
        productUrl: row.product_url,
        metricsBadge: row.metrics_badge,
        score: Number(row.score),
      });
    };

    const uncheckedUrls = Array.from(candidateUrlSet);
    // Chunk IN queries strictly <= 80 bound params to honor D1's <= 100 parameter limit
    const chunkSize = 80;
    for (let offset = 0; offset < uncheckedUrls.length; offset += chunkSize) {
      const slice = uncheckedUrls.slice(offset, offset + chunkSize);
      const placeholders = slice.map((_, idx) => `?${idx + 1}`).join(", ");
      try {
        const olderRes = await d1.query<OlderMatchRow>(
          `SELECT
             id, date_key, source_platform, source_sublabel, source_url,
             metrics_badge, score,
             json_extract(translations_json, '$._meta.productUrl') AS product_url
           FROM signal_items
           WHERE source_url IN (${placeholders})`,
          slice
        );
        for (const row of olderRes.results) {
          pushOlderRow(row);
        }
      } catch (err) {
        console.warn("⚠️ D1 历史 URL 精确查重跳过:", formatSafeError(err));
      }
    }

    // Indexed range lookup (`signal_items_source_url_idx`) for prior `#milestone-*` entries
    // on TrustMRR / Acquire / App Store candidates (<= 40 statements per d1.batch)
    const prefixList = Array.from(milestonePrefixBases);
    const batchChunk = 35;
    for (let offset = 0; offset < prefixList.length; offset += batchChunk) {
      const slice = prefixList.slice(offset, offset + batchChunk);
      try {
        const batchResults = await d1.batch<OlderMatchRow>(
          slice.map((base) => ({
            sql: `SELECT
                    id, date_key, source_platform, source_sublabel, source_url,
                    metrics_badge, score,
                    json_extract(translations_json, '$._meta.productUrl') AS product_url
                  FROM signal_items
                  WHERE source_url >= ?1 AND source_url < ?2
                  ORDER BY date_key DESC
                  LIMIT 3`,
            params: [`${base}#milestone-`, `${base}#milestone-\uffff`],
          }))
        );
        for (const res of batchResults) {
          for (const row of res.results) {
            pushOlderRow(row);
          }
        }
      } catch (err) {
        console.warn("⚠️ D1 历史里程碑索引查重跳过:", formatSafeError(err));
      }
    }
  }

  const candidatePlan = resolveCandidatesWithHistory({
    candidates: deduped,
    todayDateKey: today,
    todayExisting: todayExistingMatches,
    recentWindowHistory,
    olderHistoricalMatches,
  });

  if (
    candidatePlan.stats.crossSourceMergedGroups > 0 ||
    candidatePlan.stats.recentCrossSourceSkipped > 0 ||
    candidatePlan.stats.milestoneReentries > 0
  ) {
    console.log(
      `🔗 [跨源归并与里程碑引擎] 候选 ${candidatePlan.stats.inputCount} -> 批内合并 ${candidatePlan.stats.batchMergedCount}` +
        `（跨源合并组=${candidatePlan.stats.crossSourceMergedGroups}, 近3日跨源防刷屏=${candidatePlan.stats.recentCrossSourceSkipped}, 30天增长里程碑重入榜=${candidatePlan.stats.milestoneReentries}）`
    );
  }

  return {
    syncPlan,
    candidatePlan,
    runStartedAtMs,
    runMode,
    rawScannedTotal,
    totalMatchedCount,
    fetchedCountsByPlatform,
    todayRawRowById,
    existingTodayStat,
  };
}
