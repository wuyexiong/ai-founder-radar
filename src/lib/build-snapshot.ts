import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { getDictionary } from "@/i18n/dictionaries";
import type { Locale } from "@/i18n/config";
import {
  prioritizeSignalsForGeoContext,
  type LlmsDossierSummary,
} from "@/lib/feeds";
import {
  getLocalDataset,
  getLocalRawRecords,
} from "@/lib/local-fallback-dataset";
import {
  buildFallbackWeeklyEditorial,
  buildWeeklyRevenueReportData,
  computeValuationBenchmarkSummary,
  getIsoWeekInfo,
  hydrateWeeklyRevenueReport,
  isRevenueSignalRecord,
  type HydratedWeeklyRevenueReport,
  type StoredWeeklyRevenueReport,
  type ValuationBenchmarkSummary,
} from "@/lib/revenue-report";
import {
  getSourceCopy,
  getTopicCopy,
  isValidSourcePlatform,
  isValidTopicSlug,
  SOURCE_PLATFORMS,
  TOPIC_SLUGS,
  type TopicSlug,
} from "@/lib/seo-taxonomy";
import {
  buildHubPayloadFromMatchedRecords,
  HUB_DISPLAY_ITEMS_LIMIT,
  type HubDirectory,
  type IndexableSignalEntry,
  type RadarPagePayload,
  type RadarStorageMode,
  type RawSignalRecord,
  resolveLocalizedSignal,
  resolveLocalizedSummary,
  selectBalancedDailyRows,
  selectWeeklyRevenueLeaders,
  SITEMAP_SIGNALS_LIMIT,
  WORKER_DAILY_DISPLAY_ITEMS_LIMIT,
} from "@/lib/signals-repo";
import {
  buildSitemapShardEntriesFromData,
  buildSitemapShardsFromData,
  type SitemapEntry,
  type SitemapShardDescriptor,
} from "@/lib/sitemaps";
import { buildSignalSeoSlug, extractCanonicalSignalId } from "@/lib/utils";
import { toTraditionalTwLight } from "@/lib/zh-tw-light";
import type {
  DailyOverview,
  SignalItem,
  SourcePlatform,
  SummaryTranslations,
} from "@/types/signal";

const localDataset = getLocalDataset();

export const BUILD_SNAPSHOT_PATH = ".cache/build-snapshot.json";
export const SYNC_OUTCOME_PATH = ".cache/sync-outcome.json";

export interface SyncOutcomeFile {
  dateKey: string;
  previousDateKey?: string;
  contentChanged: boolean;
  needsDeploy: boolean;
  newlyDistilledCount: number;
  selectedCount: number;
  updatedAt: string | null;
  staticDeployedAt: string | null;
  newlyGeneratedWeeklyReports?: string[];
  updatedDossierSignalSlugs?: string[];
}

export interface InProgressWeekSummary {
  weekKey: string;
  startDate: string;
  endDate: string;
  trackedCount: number;
  activeDays: number;
}

export interface BuildSnapshotOverviewRaw {
  dateKey: string;
  scannedCount: number;
  selectedCount: number;
  estimatedReadMinutes: number;
  summaryNote: string;
  summaryTranslations?: SummaryTranslations | null;
  updatedAt?: string;
}

export interface ApprovedSubmissionSnapshotItem {
  id: string;
  productName: string;
  productUrl: string;
  tagline: string;
  metricsProof: string;
  locale: Locale;
  status: "approved" | "featured";
  hasBadge: boolean;
  createdAt: string;
}

export interface BuildSnapshotData {
  version: 1;
  generatedAt: string;
  storageMode: RadarStorageMode;
  activeDate: string;
  availableDates: string[];
  overview: BuildSnapshotOverviewRaw;
  hubDirectory: HubDirectory;
  homeItemIds: string[];
  weeklyRevenueLeaderIds: string[];
  recentSignalIds?: string[];
  indexableSignals?: IndexableSignalEntry[];
  topicItemIds: Partial<Record<TopicSlug, string[]>>;
  sourceItemIds: Partial<Record<SourcePlatform, string[]>>;
  weeklyReports?: StoredWeeklyRevenueReport[];
  inProgressWeek?: InProgressWeekSummary | null;
  dossierMetaById?: Record<string, LlmsDossierSummary>;
  approvedSubmissions?: ApprovedSubmissionSnapshotItem[];
  signalsById: Record<string, RawSignalRecord>;
}

let cachedSnapshot: BuildSnapshotData | null = null;
let injectedPrerenderSnapshot: BuildSnapshotData | null = null;
const cachedGeoFeedByKey = new Map<
  string,
  {
    latestDateKey: string;
    availableDates: string[];
    hubDirectory: HubDirectory;
    overview: DailyOverview;
    items: SignalItem[];
    valuationBenchmark: ValuationBenchmarkSummary;
  }
>();

export function clearBuildSnapshotMemoryCache(): void {
  cachedSnapshot = null;
  injectedPrerenderSnapshot = null;
  cachedGeoFeedByKey.clear();
}

export function setInjectedBuildSnapshot(
  snapshot: BuildSnapshotData | null | undefined
): void {
  if (snapshot && snapshot.version === 1 && snapshot.signalsById) {
    if (injectedPrerenderSnapshot !== snapshot) {
      cachedGeoFeedByKey.clear();
    }
    injectedPrerenderSnapshot = snapshot;
    cachedSnapshot = snapshot;
  }
}

export function buildFallbackSnapshotFromLocalDataset(): BuildSnapshotData {
  const localRecords = getLocalRawRecords();
  const availableDates = localDataset.overviews.map((o) => o.dateKey);
  const activeDate = availableDates[0] ?? "2026-11-23";
  const rawOverview = localDataset.overviews[0] ?? {
    dateKey: activeDate,
    scannedCount: localRecords.length,
    selectedCount: localRecords.length,
    estimatedReadMinutes: 5,
    summaryNote: "",
    summaryTranslations: {},
  };

  const signalsById: Record<string, RawSignalRecord> = {};
  const remember = (rec: RawSignalRecord) => {
    signalsById[rec.id] = rec;
  };

  const homeBalanced = selectBalancedDailyRows(
    localRecords.filter((r) => r.dateKey === activeDate),
    WORKER_DAILY_DISPLAY_ITEMS_LIMIT
  );
  homeBalanced.forEach(remember);

  const weeklyLeaders = selectWeeklyRevenueLeaders(
    localRecords,
    activeDate,
    "en"
  );
  const weeklyLeaderIds = weeklyLeaders.map((w) => w.id);
  for (const id of weeklyLeaderIds) {
    const rec = localRecords.find((r) => r.id === id);
    if (rec) remember(rec);
  }

  const topicItemIds: Partial<Record<TopicSlug, string[]>> = {};
  const topicStats: HubDirectory["topics"] = [];
  for (const slug of TOPIC_SLUGS) {
    const matched = localRecords.filter((r) => r.topics.includes(slug));
    if (matched.length === 0) continue;
    const topSlice = matched.slice(0, HUB_DISPLAY_ITEMS_LIMIT);
    topSlice.forEach(remember);
    topicItemIds[slug] = topSlice.map((r) => r.id);
    topicStats.push({
      slug,
      count: matched.length,
      revenueCount: matched.filter(
        (r) => r.category === "revenue" || r.metricType === "revenue"
      ).length,
      lastModifiedDate: matched[0]?.dateKey ?? activeDate,
    });
  }
  topicStats.sort((a, b) => b.count - a.count);

  const sourceItemIds: Partial<Record<SourcePlatform, string[]>> = {};
  const sourceStats: HubDirectory["sources"] = [];
  for (const platform of SOURCE_PLATFORMS) {
    const matched = localRecords.filter((r) => r.sourcePlatform === platform);
    if (matched.length === 0) continue;
    const topSlice = matched.slice(0, HUB_DISPLAY_ITEMS_LIMIT);
    topSlice.forEach(remember);
    sourceItemIds[platform] = topSlice.map((r) => r.id);
    sourceStats.push({
      platform,
      count: matched.length,
      revenueCount: matched.filter(
        (r) => r.category === "revenue" || r.metricType === "revenue"
      ).length,
      lastModifiedDate: matched[0]?.dateKey ?? activeDate,
    });
  }
  sourceStats.sort((a, b) => b.count - a.count);

  const recentSlice = [...localRecords]
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.score - a.score)
    .slice(0, 50);
  recentSlice.forEach(remember);

  const dossierMetaById: Record<string, LlmsDossierSummary> = {};
  if (localDataset.dossiers) {
    for (const [signalId, entry] of Object.entries(localDataset.dossiers)) {
      if (!entry?.metrics) continue;
      dossierMetaById[signalId] = {
        profitabilityStatus: entry.metrics.profitabilityStatus,
        ...(entry.metrics.pricingSummary
          ? { pricingSummary: entry.metrics.pricingSummary }
          : {}),
        ...(entry.metrics.userScaleCompact
          ? { userScaleCompact: entry.metrics.userScaleCompact }
          : {}),
        techStackConfirmed: Array.isArray(entry.metrics.techStackConfirmed)
          ? entry.metrics.techStackConfirmed.slice(0, 5)
          : [],
        mvpWeeks: entry.metrics.mvpWeeks,
        ...(entry.updatedAt ? { updatedAt: entry.updatedAt } : {}),
      };
      if (signalsById[signalId]) {
        signalsById[signalId]!.hasDossier = true;
      }
    }
  }

  const indexableSignals: IndexableSignalEntry[] = localRecords
    .filter(
      (rec) =>
        Boolean(extractCanonicalSignalId(rec.id)) &&
        (rec.score >= 8.0 || Boolean(dossierMetaById[rec.id]))
    )
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.score - a.score)
    .slice(0, SITEMAP_SIGNALS_LIMIT)
    .map((rec) => {
      const dossierUpdatedAt = dossierMetaById[rec.id]?.updatedAt;
      return {
        id: rec.id,
        slug:
          rec.seoSlug?.trim() ||
          buildSignalSeoSlug({
            id: rec.id,
            enTitle: rec.translations?.en?.title,
            titleOrig: rec.titleOrig,
            metricsBadge: rec.translations?.en?.metricsBadge ?? rec.metricsBadge,
          }),
        dateKey: rec.dateKey,
        score: rec.score,
        ...(dossierUpdatedAt ? { updatedAt: dossierUpdatedAt } : {}),
      };
    });

  const weeklyReports: StoredWeeklyRevenueReport[] = [];
  const latestWeekInfo = getIsoWeekInfo(activeDate);
  if (latestWeekInfo) {
    const revRecords = localRecords.filter(isRevenueSignalRecord);
    if (revRecords.length > 0) {
      revRecords.forEach(remember);
      const reportData = buildWeeklyRevenueReportData({
        weekInfo: latestWeekInfo,
        records: revRecords,
      });
      if (reportData.entries.length > 0 || reportData.appStoreTopIds.length > 0) {
        const editorialTranslations = buildFallbackWeeklyEditorial({
          data: reportData,
          signalsById,
        });
        const nowIso = new Date().toISOString();
        weeklyReports.push({
          weekKey: reportData.weekKey,
          startDate: reportData.startDate,
          endDate: reportData.endDate,
          activeDays: reportData.activeDays,
          data: reportData,
          editorialTranslations,
          editorialSource: "fallback",
          generatedAt: nowIso,
          updatedAt: nowIso,
        });
      }
    }
  }

  const fallbackUpdatedAt =
    rawOverview.updatedAt || homeBalanced[0]?.publishedAt || undefined;

  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    storageMode: "local-fallback",
    activeDate,
    availableDates,
    overview: {
      dateKey: rawOverview.dateKey,
      scannedCount: rawOverview.scannedCount,
      selectedCount: rawOverview.selectedCount,
      estimatedReadMinutes: rawOverview.estimatedReadMinutes,
      summaryNote: rawOverview.summaryNote,
      summaryTranslations: rawOverview.summaryTranslations,
      ...(fallbackUpdatedAt ? { updatedAt: fallbackUpdatedAt } : {}),
    },
    hubDirectory: {
      topics: topicStats,
      sources: sourceStats,
    },
    homeItemIds: homeBalanced.map((r) => r.id),
    weeklyRevenueLeaderIds: weeklyLeaderIds,
    recentSignalIds: recentSlice.map((r) => r.id),
    indexableSignals,
    topicItemIds,
    sourceItemIds,
    weeklyReports,
    inProgressWeek: null,
    ...(Object.keys(dossierMetaById).length > 0 ? { dossierMetaById } : {}),
    signalsById,
  };
}

export function loadBuildSnapshot(
  customPath?: string
): BuildSnapshotData {
  if (!customPath && cachedSnapshot) {
    return cachedSnapshot;
  }
  if (!customPath && injectedPrerenderSnapshot) {
    cachedSnapshot = injectedPrerenderSnapshot;
    return injectedPrerenderSnapshot;
  }

  const targetPath = resolve(process.cwd(), customPath ?? BUILD_SNAPSHOT_PATH);
  if (existsSync(targetPath)) {
    try {
      const parsed = JSON.parse(
        readFileSync(targetPath, "utf8")
      ) as BuildSnapshotData;
      if (parsed && parsed.version === 1 && parsed.signalsById) {
        if (!customPath) cachedSnapshot = parsed;
        return parsed;
      }
    } catch {
      // Fall back to local dataset if snapshot file is unreadable
    }
  }

  const fallback = buildFallbackSnapshotFromLocalDataset();
  if (!customPath) cachedSnapshot = fallback;
  return fallback;
}

function hydrateRecordsById(
  snapshot: BuildSnapshotData,
  ids: readonly string[] | undefined
): RawSignalRecord[] {
  if (!ids || ids.length === 0) return [];
  const out: RawSignalRecord[] = [];
  for (const id of ids) {
    const rec = snapshot.signalsById[id];
    if (rec) out.push(rec);
  }
  return out;
}

export function getSnapshotHomePayload(locale: Locale): RadarPagePayload {
  const snap = loadBuildSnapshot();
  const dict = getDictionary(locale);
  const homeRaw = hydrateRecordsById(snap, snap.homeItemIds);
  const weeklyRaw = hydrateRecordsById(snap, snap.weeklyRevenueLeaderIds);

  return {
    locale,
    storageMode: snap.storageMode,
    isArchiveRoute: false,
    availableDates: snap.availableDates,
    activeDate: snap.activeDate,
    overview: {
      dateKey: snap.overview.dateKey,
      scannedCount: snap.overview.scannedCount,
      selectedCount: snap.overview.selectedCount,
      estimatedReadMinutes: snap.overview.estimatedReadMinutes,
      summaryNote: resolveLocalizedSummary(
        snap.overview.summaryNote,
        snap.overview.summaryTranslations,
        locale,
        snap.overview.selectedCount
      ),
      ...(snap.overview.updatedAt ? { updatedAt: snap.overview.updatedAt } : {}),
    },
    items: homeRaw.map((r) => resolveLocalizedSignal(r, locale)),
    weeklyRevenueLeaders: weeklyRaw.map((r) =>
      resolveLocalizedSignal(r, locale)
    ),
    tools: dict.sidebar.tools,
    hubDirectory: snap.hubDirectory,
  };
}

export function getSnapshotNonEmptyTopics(): TopicSlug[] {
  const snap = loadBuildSnapshot();
  return TOPIC_SLUGS.filter((slug) => {
    const ids = snap.topicItemIds[slug];
    return Array.isArray(ids) && ids.length > 0;
  });
}

export function getSnapshotTopicHubPayload(
  locale: Locale,
  slug: string
): RadarPagePayload | null {
  if (!isValidTopicSlug(slug)) return null;
  const snap = loadBuildSnapshot();
  const matchedRecords = hydrateRecordsById(snap, snap.topicItemIds[slug]);
  if (matchedRecords.length === 0) return null;

  const copy = getTopicCopy(slug, locale);
  const stat = snap.hubDirectory.topics.find((t) => t.slug === slug);

  return buildHubPayloadFromMatchedRecords({
    locale,
    storageMode: snap.storageMode,
    availableDates: snap.availableDates,
    hubDirectory: snap.hubDirectory,
    kind: "topic",
    slug,
    label: copy.label,
    seoTitle: copy.seoTitle,
    h1: copy.h1,
    description: copy.description,
    matchedRecords,
    totalCorpusCount: stat?.count,
    overviewUpdatedAt: snap.overview.updatedAt,
  });
}

export function getSnapshotNonEmptySources(): SourcePlatform[] {
  const snap = loadBuildSnapshot();
  return SOURCE_PLATFORMS.filter((platform) => {
    const ids = snap.sourceItemIds[platform];
    return Array.isArray(ids) && ids.length > 0;
  });
}

export function getSnapshotSourceHubPayload(
  locale: Locale,
  platform: string
): RadarPagePayload | null {
  if (!isValidSourcePlatform(platform)) return null;
  const snap = loadBuildSnapshot();
  const matchedRecords = hydrateRecordsById(
    snap,
    snap.sourceItemIds[platform]
  );
  if (matchedRecords.length === 0) return null;

  const copy = getSourceCopy(platform, locale);
  const stat = snap.hubDirectory.sources.find((s) => s.platform === platform);

  return buildHubPayloadFromMatchedRecords({
    locale,
    storageMode: snap.storageMode,
    availableDates: snap.availableDates,
    hubDirectory: snap.hubDirectory,
    kind: "source",
    slug: platform,
    label: copy.label,
    seoTitle: copy.seoTitle,
    h1: copy.h1,
    description: copy.description,
    matchedRecords,
    totalCorpusCount: stat?.count,
    overviewUpdatedAt: snap.overview.updatedAt,
  });
}

export function getSnapshotIndexableSignals(): IndexableSignalEntry[] {
  const snap = loadBuildSnapshot();
  if (Array.isArray(snap.indexableSignals) && snap.indexableSignals.length > 0) {
    return snap.indexableSignals;
  }
  const dossierMeta = snap.dossierMetaById ?? {};
  return Object.values(snap.signalsById)
    .filter(
      (rec) =>
        Boolean(extractCanonicalSignalId(rec.id)) &&
        (rec.score >= 8.0 || Boolean(dossierMeta[rec.id]))
    )
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.score - a.score)
    .slice(0, SITEMAP_SIGNALS_LIMIT)
    .map((rec) => ({
      id: rec.id,
      slug:
        rec.seoSlug?.trim() ||
        buildSignalSeoSlug({
          id: rec.id,
          enTitle: rec.translations?.en?.title,
          titleOrig: rec.titleOrig,
          metricsBadge: rec.translations?.en?.metricsBadge ?? rec.metricsBadge,
        }),
      dateKey: rec.dateKey,
      score: rec.score,
    }));
}

const SUBMISSION_CJK_GUARD_RE =
  /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;

export function getSnapshotApprovedSubmissions(
  locale?: Locale
): ApprovedSubmissionSnapshotItem[] {
  const snap = loadBuildSnapshot();
  const items = Array.isArray(snap.approvedSubmissions)
    ? snap.approvedSubmissions
    : [];
  if (!locale) return items;

  const filtered =
    locale === "en"
      ? items.filter(
          (it) =>
            !SUBMISSION_CJK_GUARD_RE.test(
              `${it.productName} ${it.tagline} ${it.metricsProof}`
            )
        )
      : locale === "zh-TW"
        ? items.map((it) =>
            it.locale === "zh"
              ? {
                  ...it,
                  productName: toTraditionalTwLight(it.productName),
                  tagline: toTraditionalTwLight(it.tagline),
                  metricsProof: it.metricsProof
                    ? toTraditionalTwLight(it.metricsProof)
                    : it.metricsProof,
                }
              : it
          )
        : items;

  // Prioritize featured & matching-locale products first while keeping global launches visible
  return [...filtered].sort((a, b) => {
    const aFeat = a.status === "featured" ? 1 : 0;
    const bFeat = b.status === "featured" ? 1 : 0;
    if (bFeat !== aFeat) return bFeat - aFeat;
    const aLoc = a.locale === locale ? 1 : 0;
    const bLoc = b.locale === locale ? 1 : 0;
    if (bLoc !== aLoc) return bLoc - aLoc;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

export function getSnapshotSitemapShards(): SitemapShardDescriptor[] {
  const snap = loadBuildSnapshot();
  return buildSitemapShardsFromData({
    dates: snap.availableDates,
    hubIndex: snap.hubDirectory,
    indexableSignals: getSnapshotIndexableSignals(),
    weeklyReports: getSnapshotWeeklyReportSummaries(),
  });
}

export function getSnapshotSitemapShardEntries(
  rawShard: string,
  siteUrl: string
): SitemapEntry[] | null {
  const snap = loadBuildSnapshot();
  return buildSitemapShardEntriesFromData({
    rawShard,
    siteUrl,
    dates: snap.availableDates,
    hubIndex: snap.hubDirectory,
    indexableSignals: getSnapshotIndexableSignals(),
    weeklyReports: getSnapshotWeeklyReportSummaries(),
  });
}

export function getSnapshotWeeklyReportSummaries(): Array<{
  weekKey: string;
  startDate: string;
  endDate: string;
  updatedAt: string;
}> {
  const snap = loadBuildSnapshot();
  return (snap.weeklyReports ?? []).map((r) => ({
    weekKey: r.weekKey,
    startDate: r.startDate,
    endDate: r.endDate,
    updatedAt: r.updatedAt || r.endDate,
  }));
}

export function getSnapshotAvailableWeeks(): string[] {
  const snap = loadBuildSnapshot();
  return (snap.weeklyReports ?? []).map((r) => r.weekKey);
}

export function getSnapshotInProgressWeek(): InProgressWeekSummary | null {
  const snap = loadBuildSnapshot();
  return snap.inProgressWeek ?? null;
}

export function getSnapshotDossierMetaById(): Record<string, LlmsDossierSummary> {
  const snap = loadBuildSnapshot();
  return snap.dossierMetaById ?? {};
}

export function getSnapshotWeeklyReport(
  locale: Locale,
  weekKey: string
): HydratedWeeklyRevenueReport | null {
  const snap = loadBuildSnapshot();
  const stored = (snap.weeklyReports ?? []).find((r) => r.weekKey === weekKey);
  if (!stored) return null;
  return hydrateWeeklyRevenueReport({
    report: stored,
    locale,
    signalsById: snap.signalsById,
  });
}

export function getSnapshotLatestWeeklyReport(
  locale: Locale
): HydratedWeeklyRevenueReport | null {
  const snap = loadBuildSnapshot();
  const latest = snap.weeklyReports?.[0];
  if (!latest) return null;
  return hydrateWeeklyRevenueReport({
    report: latest,
    locale,
    signalsById: snap.signalsById,
  });
}

export function getSnapshotRecentFeedData(
  locale: Locale,
  limit = 50
): {
  latestDateKey: string;
  availableDates: string[];
  hubDirectory: HubDirectory;
  overview: DailyOverview;
  items: SignalItem[];
} {
  const snap = loadBuildSnapshot();
  const capped = Math.max(1, Math.min(200, Math.floor(limit)));
  const cacheKey = `${snap.generatedAt}:${snap.activeDate}:${locale}:${capped}`;
  const memoHit = cachedGeoFeedByKey.get(cacheKey);
  if (memoHit) return memoHit;
  const recentRaw =
    Array.isArray(snap.recentSignalIds) && snap.recentSignalIds.length > 0
      ? hydrateRecordsById(snap, snap.recentSignalIds).slice(0, capped)
      : Object.values(snap.signalsById)
          .sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.score - a.score)
          .slice(0, capped);

  return {
    latestDateKey: snap.activeDate,
    availableDates: snap.availableDates,
    hubDirectory: snap.hubDirectory,
    overview: {
      dateKey: snap.overview.dateKey,
      scannedCount: snap.overview.scannedCount,
      selectedCount: snap.overview.selectedCount,
      estimatedReadMinutes: snap.overview.estimatedReadMinutes,
      summaryNote: resolveLocalizedSummary(
        snap.overview.summaryNote,
        snap.overview.summaryTranslations,
        locale,
        snap.overview.selectedCount
      ),
      ...(snap.overview.updatedAt ? { updatedAt: snap.overview.updatedAt } : {}),
    },
    items: recentRaw.map((r) => resolveLocalizedSignal(r, locale)),
  };
}

/**
 * Builds commercially prioritized GEO feed context for `llms.txt` & `llms-full.txt`:
 * Pools recent signals + verified revenue/acquisition hubs (`acquire`, `trustmrr`, `appstore`,
 * `indiehackers`, `reddit`) so the 50-signal RAG window maximizes real MRR & M&A density.
 */
export function getSnapshotCuratedGeoFeedData(
  locale: Locale,
  limit = 50
): {
  latestDateKey: string;
  availableDates: string[];
  hubDirectory: HubDirectory;
  overview: DailyOverview;
  items: SignalItem[];
  valuationBenchmark: ValuationBenchmarkSummary;
} {
  const snap = loadBuildSnapshot();
  const capped = Math.max(1, Math.min(200, Math.floor(limit)));
  const cacheKey = `${snap.generatedAt}:${snap.activeDate}:${locale}:${capped}`;
  const memoHit = cachedGeoFeedByKey.get(cacheKey);
  if (memoHit) return memoHit;
  const poolIds = new Set<string>([
    ...(snap.recentSignalIds ?? []),
    ...(snap.weeklyRevenueLeaderIds ?? []),
    ...(snap.sourceItemIds.acquire?.slice(0, 20) ?? []),
    ...(snap.sourceItemIds.empireflippers?.slice(0, 16) ?? []),
    ...(snap.sourceItemIds.trustmrr?.slice(0, 20) ?? []),
    ...(snap.sourceItemIds.microns?.slice(0, 14) ?? []),
    ...(snap.sourceItemIds.skool?.slice(0, 14) ?? []),
    ...(snap.sourceItemIds.shopifyapps?.slice(0, 10) ?? []),
    ...(snap.sourceItemIds.apify?.slice(0, 10) ?? []),
    ...(snap.sourceItemIds.indiehackers?.slice(0, 12) ?? []),
    ...(snap.sourceItemIds.appstore?.slice(0, 12) ?? []),
    ...(snap.sourceItemIds.reddit?.slice(0, 15) ?? []),
  ]);

  const rawPool =
    poolIds.size > 0
      ? hydrateRecordsById(snap, Array.from(poolIds))
      : Object.values(snap.signalsById);
  const localizedPool = rawPool.map((r) => resolveLocalizedSignal(r, locale));
  const curatedItems = prioritizeSignalsForGeoContext(localizedPool, {
    limit: capped,
    referenceDateKey: snap.activeDate,
    dossierMetaById: snap.dossierMetaById,
  });

  const valuationBenchmark = computeValuationBenchmarkSummary({
    records: Object.values(snap.signalsById),
    locale,
    maxDeals: 8,
  });

  const built = {
    latestDateKey: snap.activeDate,
    availableDates: snap.availableDates,
    hubDirectory: snap.hubDirectory,
    overview: {
      dateKey: snap.overview.dateKey,
      scannedCount: snap.overview.scannedCount,
      selectedCount: snap.overview.selectedCount,
      estimatedReadMinutes: snap.overview.estimatedReadMinutes,
      summaryNote: resolveLocalizedSummary(
        snap.overview.summaryNote,
        snap.overview.summaryTranslations,
        locale,
        snap.overview.selectedCount
      ),
      ...(snap.overview.updatedAt ? { updatedAt: snap.overview.updatedAt } : {}),
    },
    items: curatedItems,
    valuationBenchmark,
  };
  cachedGeoFeedByKey.set(cacheKey, built);
  return built;
}
