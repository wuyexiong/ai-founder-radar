import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import localDatasetRaw from "@/data/local-signals.json";
import { getDictionary } from "@/i18n/dictionaries";
import type { Locale } from "@/i18n/config";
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
  getLocalRawRecords,
  HUB_DISPLAY_ITEMS_LIMIT,
  type HubDirectory,
  type RadarPagePayload,
  type RadarStorageMode,
  type RawSignalRecord,
  resolveLocalizedSignal,
  resolveLocalizedSummary,
  selectBalancedDailyRows,
  selectWeeklyRevenueLeaders,
  WORKER_DAILY_DISPLAY_ITEMS_LIMIT,
} from "@/lib/signals-repo";
import type {
  RadarDataset,
  SourcePlatform,
  SummaryTranslations,
} from "@/types/signal";

const localDataset = localDatasetRaw as RadarDataset;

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
}

export interface BuildSnapshotOverviewRaw {
  dateKey: string;
  scannedCount: number;
  selectedCount: number;
  estimatedReadMinutes: number;
  summaryNote: string;
  summaryTranslations?: SummaryTranslations | null;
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
  topicItemIds: Partial<Record<TopicSlug, string[]>>;
  sourceItemIds: Partial<Record<SourcePlatform, string[]>>;
  signalsById: Record<string, RawSignalRecord>;
}

let cachedSnapshot: BuildSnapshotData | null = null;
let injectedPrerenderSnapshot: BuildSnapshotData | null = null;

export function clearBuildSnapshotMemoryCache(): void {
  cachedSnapshot = null;
  injectedPrerenderSnapshot = null;
}

export function setInjectedBuildSnapshot(
  snapshot: BuildSnapshotData | null | undefined
): void {
  if (snapshot && snapshot.version === 1 && snapshot.signalsById) {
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
    },
    hubDirectory: {
      topics: topicStats,
      sources: sourceStats,
    },
    homeItemIds: homeBalanced.map((r) => r.id),
    weeklyRevenueLeaderIds: weeklyLeaderIds,
    topicItemIds,
    sourceItemIds,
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
  });
}
