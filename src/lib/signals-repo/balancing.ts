import type { Locale } from "@/i18n/config";
import type { SignalCategory, SignalItem } from "@/types/signal";
import { resolveLocalizedSignal } from "./row-mappers";
import {
  DAILY_PLATFORM_SOFT_CAPS,
  DAILY_PRIORITY_PLATFORM_FLOORS,
  type DailyBalanceCandidate,
  type RawSignalRecord,
  type SelectBalancedDailyOptions,
  WORKER_DAILY_DISPLAY_ITEMS_LIMIT,
} from "./types";

const DAILY_BALANCED_CATEGORIES: readonly SignalCategory[] = [
  "revenue",
  "launch",
  "pain_point",
  "ai_trend",
];

function getRowSourcePlatform(row: DailyBalanceCandidate): string {
  return String(row.sourcePlatform ?? row.source_platform ?? "")
    .trim()
    .toLowerCase();
}

export function detectAppStoreRegion(
  row: DailyBalanceCandidate
): "us" | "jp" | "other" {
  const combined = `${row.sourceSublabel ?? row.source_sublabel ?? ""} ${row.metricsBadge ?? row.metrics_badge ?? ""}`;
  if (/美区|美區|\bUS\b|米国/i.test(combined)) return "us";
  if (/日区|日區|\bJP\b|日本/i.test(combined)) return "jp";
  return "other";
}

function parseCompactCountToken(rawNum: string, suffix?: string): number {
  const base = Number(rawNum.replace(/,/g, ""));
  if (!Number.isFinite(base)) return 0;
  const unit = (suffix ?? "").toLowerCase();
  if (unit === "k") return base * 1_000;
  if (unit === "m") return base * 1_000_000;
  return base;
}

/**
 * Deterministic within-platform popularity tie-breaker for equal-score signals:
 * - Product Hunt / App Store: lower chart rank (`#1` > `#15`) wins (`1000 - rank`);
 * - Hacker News: higher engagement (`points + comments * 1.4`) wins.
 */
export function computePlatformHeatTieBreaker(
  row: DailyBalanceCandidate
): number {
  const platform = getRowSourcePlatform(row);
  const sublabel = String(row.sourceSublabel ?? row.source_sublabel ?? "");
  const badge = String(row.metricsBadge ?? row.metrics_badge ?? "");
  const combined = `${sublabel} ${badge}`;

  if (platform === "producthunt" || platform === "appstore") {
    const rankMatch = combined.match(/#\s*(\d+)/);
    if (rankMatch) {
      const rank = Number.parseInt(rankMatch[1]!, 10);
      if (Number.isFinite(rank) && rank > 0) {
        return Math.max(1, 1000 - Math.min(999, rank));
      }
    }
    return 0;
  }

  if (platform === "hackernews") {
    const ptsMatch = combined.match(/[▲△]\s*([\d,.]+)\s*([kKmM])?/);
    const cmtMatch =
      combined.match(/💬\s*([\d,.]+)\s*([kKmM])?/) ??
      combined.match(
        /\b([\d,.]+)\s*([kKmM])?\s*(?:comments?|痛点讨论|痛點討論|pain|議論)/i
      );
    const pts = ptsMatch
      ? parseCompactCountToken(ptsMatch[1]!, ptsMatch[2])
      : 0;
    const cmts = cmtMatch
      ? parseCompactCountToken(cmtMatch[1]!, cmtMatch[2])
      : 0;
    return pts + cmts * 1.4;
  }

  return 0;
}

/**
 * Orders daily candidates by `score DESC` while re-ranking equal-score ties *within* each
 * platform by popularity (`computePlatformHeatTieBreaker DESC`) without distorting relative
 * cross-platform ordering at equal scores.
 */
function orderDailyRowsWithPlatformHeat<T extends DailyBalanceCandidate>(
  rows: readonly T[]
): T[] {
  const scoreOrdered = rows
    .map((row, origIdx) => ({ row, origIdx }))
    .sort((a, b) => b.row.score - a.row.score || a.origIdx - b.origIdx)
    .map((entry) => entry.row);

  const buckets = new Map<string, number[]>();
  for (let i = 0; i < scoreOrdered.length; i++) {
    const row = scoreOrdered[i]!;
    const platform = getRowSourcePlatform(row);
    if (
      platform !== "producthunt" &&
      platform !== "hackernews" &&
      platform !== "appstore"
    ) {
      continue;
    }
    const key = `${row.score}|${platform}`;
    const list = buckets.get(key);
    if (list) list.push(i);
    else buckets.set(key, [i]);
  }

  for (const indices of buckets.values()) {
    if (indices.length <= 1) continue;
    const sortedRows = indices
      .map((slotIdx, order) => ({
        row: scoreOrdered[slotIdx]!,
        heat: computePlatformHeatTieBreaker(scoreOrdered[slotIdx]!),
        order,
      }))
      .sort((a, b) => b.heat - a.heat || a.order - b.order)
      .map((entry) => entry.row);

    for (let k = 0; k < indices.length; k++) {
      scoreOrdered[indices[k]!] = sortedRows[k]!;
    }
  }

  return scoreOrdered;
}

/**
 * Dual-dimension (8-platform floors + soft caps + 4-category diversity) balanced daily sampler:
 * 1. Reserves per-platform floors (at `limit = 60`: PH 10, HN 10, App Store 10 split 5 US + 5 JP,
 *    GitHub 8, Reddit 6, TrustMRR 4, Acquire 4, Indie Hackers 3; proportionally scaled for smaller caps).
 * 2. Guarantees at least `floor(limit / 6)` items per non-empty category across all 4 categories
 *    while honoring per-platform soft caps (so App Store stays <= 10 instead of dominating Top Picks).
 * 3. Fills remaining slots by `score DESC` within soft caps, then relaxes soft caps only if still `< cap`.
 */
export function selectBalancedDailyRows<T extends DailyBalanceCandidate>(
  rows: readonly T[],
  limit = WORKER_DAILY_DISPLAY_ITEMS_LIMIT,
  options?: SelectBalancedDailyOptions
): T[] {
  const cap = Math.max(1, Math.floor(limit));
  const orderedRows = orderDailyRowsWithPlatformHeat(rows);
  if (orderedRows.length <= cap) {
    return orderedRows;
  }

  const pickedIds = new Set<string>();
  const categoryCounts = new Map<string, number>();
  const platformCounts = new Map<string, number>();

  const markPicked = (row: T) => {
    pickedIds.add(row.id);
    categoryCounts.set(
      row.category,
      (categoryCounts.get(row.category) ?? 0) + 1
    );
    const plat = getRowSourcePlatform(row);
    if (plat) {
      platformCounts.set(plat, (platformCounts.get(plat) ?? 0) + 1);
    }
  };

  const scaleFactor = cap >= 55 ? 1 : cap / WORKER_DAILY_DISPLAY_ITEMS_LIMIT;
  const rawPlatformFloors =
    options?.platformFloors ?? DAILY_PRIORITY_PLATFORM_FLOORS;
  const shouldScaleDefaultFloors = options?.platformFloors === undefined;

  const availableByPlatform = new Map<string, number>();
  for (const row of orderedRows) {
    const plat = getRowSourcePlatform(row);
    if (plat) {
      availableByPlatform.set(plat, (availableByPlatform.get(plat) ?? 0) + 1);
    }
  }

  // Compute active floor demand across platforms actually present in `orderedRows`.
  // When <= 8 sources are active (demand <= 55 at cap = 60), preserve exact configured floors (e.g. PH 10, HN 10, AppStore 10).
  // When 9..13 sources are active simultaneously (demand up to 71 > 55), proportionally scale active floors
  // into 80% of `cap` (48 at cap = 60) so tail sources (Shopify, Apify, IH) are never starved and >= 20% seats
  // remain open for Pass 2 category diversity and Pass 3 global score-DESC top picks.
  let activeFloorDemand = 0;
  if (shouldScaleDefaultFloors) {
    for (const [platformKey, configuredFloor] of Object.entries(
      rawPlatformFloors
    )) {
      const numericFloor = Number(configuredFloor ?? 0);
      if (!Number.isFinite(numericFloor) || numericFloor <= 0) continue;
      const normPlat = platformKey.trim().toLowerCase();
      const avail = availableByPlatform.get(normPlat) ?? 0;
      if (avail <= 0) continue;
      const baseTarget =
        scaleFactor === 1
          ? Math.floor(numericFloor)
          : Math.max(cap >= 12 ? 1 : 0, Math.floor(numericFloor * scaleFactor));
      activeFloorDemand += Math.min(avail, baseTarget);
    }
  }
  const maxFloorSeatBudget =
    cap >= 55 ? 55 : Math.max(1, Math.floor(cap * 0.85));
  const scaledOverflowBudget = Math.max(1, Math.floor(cap * 0.8));
  const activeOverflowScale =
    shouldScaleDefaultFloors && activeFloorDemand > maxFloorSeatBudget
      ? scaledOverflowBudget / activeFloorDemand
      : 1;

  const rawSoftCaps = options?.platformSoftCaps ?? DAILY_PLATFORM_SOFT_CAPS;
  const shouldScaleDefaultSoftCaps = options?.platformSoftCaps === undefined;
  const effectiveSoftCaps = new Map<string, number>();
  for (const [platformKey, configuredCap] of Object.entries(rawSoftCaps)) {
    const numericCap = Number(configuredCap ?? 0);
    if (!Number.isFinite(numericCap) || numericCap <= 0) continue;
    const normPlat = platformKey.trim().toLowerCase();
    const scaledCap = shouldScaleDefaultSoftCaps
      ? Math.max(1, Math.ceil(numericCap * scaleFactor))
      : Math.min(cap, Math.floor(numericCap));
    effectiveSoftCaps.set(normPlat, scaledCap);
  }

  const isUnderSoftCap = (row: T): boolean => {
    const plat = getRowSourcePlatform(row);
    if (!plat) return true;
    const platCap = effectiveSoftCaps.get(plat);
    if (platCap === undefined) return true;
    return (platformCounts.get(plat) ?? 0) < platCap;
  };

  // Pass 1: Reserve all configured platform floors (with App Store balanced US 5 + JP 5)
  for (const [platformKey, configuredFloor] of Object.entries(
    rawPlatformFloors
  )) {
    if (pickedIds.size >= cap) break;
    const numericFloor = Number(configuredFloor ?? 0);
    if (!Number.isFinite(numericFloor) || numericFloor <= 0) continue;

    const normalizedPlatform = platformKey.trim().toLowerCase();
    const baseTargetFloor = shouldScaleDefaultFloors
      ? Math.min(
          cap,
          scaleFactor === 1
            ? Math.floor(numericFloor)
            : Math.max(cap >= 12 ? 1 : 0, Math.floor(numericFloor * scaleFactor))
        )
      : Math.min(Math.floor(numericFloor), cap);
    const targetFloor =
      activeOverflowScale < 1 && baseTargetFloor > 0
        ? Math.max(
            cap >= 13 ? 1 : 0,
            Math.floor(baseTargetFloor * activeOverflowScale)
          )
        : baseTargetFloor;

    if (targetFloor <= 0) continue;

    if (normalizedPlatform === "appstore") {
      const usTarget = Math.ceil(targetFloor / 2);
      const jpTarget = targetFloor - usTarget;
      let usPicked = 0;
      let jpPicked = 0;
      let appStorePicked = 0;

      for (const row of orderedRows) {
        if (pickedIds.size >= cap || usPicked >= usTarget) break;
        if (
          getRowSourcePlatform(row) === "appstore" &&
          !pickedIds.has(row.id) &&
          detectAppStoreRegion(row) === "us"
        ) {
          markPicked(row);
          usPicked += 1;
          appStorePicked += 1;
        }
      }

      for (const row of orderedRows) {
        if (pickedIds.size >= cap || jpPicked >= jpTarget) break;
        if (
          getRowSourcePlatform(row) === "appstore" &&
          !pickedIds.has(row.id) &&
          detectAppStoreRegion(row) === "jp"
        ) {
          markPicked(row);
          jpPicked += 1;
          appStorePicked += 1;
        }
      }

      // Top up remaining appstore floor if one region had fewer entries or unlabeled region
      for (const row of orderedRows) {
        if (pickedIds.size >= cap || appStorePicked >= targetFloor) break;
        if (
          getRowSourcePlatform(row) === "appstore" &&
          !pickedIds.has(row.id)
        ) {
          markPicked(row);
          appStorePicked += 1;
        }
      }
      continue;
    }

    let platPicked = 0;
    for (const row of orderedRows) {
      if (pickedIds.size >= cap || platPicked >= targetFloor) break;
      if (
        getRowSourcePlatform(row) === normalizedPlatform &&
        !pickedIds.has(row.id)
      ) {
        markPicked(row);
        platPicked += 1;
      }
    }
  }

  // Pass 2: Reserve 4-category floors (incorporating Pass 1 selections & honoring platform soft caps)
  const perCategoryFloor = Math.max(1, Math.floor(cap / 6));
  for (const cat of DAILY_BALANCED_CATEGORIES) {
    let catPicked = categoryCounts.get(cat) ?? 0;
    for (const row of orderedRows) {
      if (pickedIds.size >= cap || catPicked >= perCategoryFloor) break;
      if (
        row.category === cat &&
        !pickedIds.has(row.id) &&
        isUnderSoftCap(row)
      ) {
        markPicked(row);
        catPicked += 1;
      }
    }
  }

  // Pass 3: Fill remaining seats by global score DESC while respecting platform soft caps
  if (pickedIds.size < cap) {
    for (const row of orderedRows) {
      if (pickedIds.size >= cap) break;
      if (!pickedIds.has(row.id) && isUnderSoftCap(row)) {
        markPicked(row);
      }
    }
  }

  // Pass 4: Fallback relaxation if total < cap because active platforms exhausted their soft caps
  if (pickedIds.size < cap) {
    for (const row of orderedRows) {
      if (pickedIds.size >= cap) break;
      if (!pickedIds.has(row.id)) {
        markPicked(row);
      }
    }
  }

  return orderedRows.filter((row) => pickedIds.has(row.id));
}

export function selectWeeklyRevenueLeaders(
  records: readonly RawSignalRecord[],
  activeDate: string,
  locale: Locale
): SignalItem[] {
  const sevenDaysAgo = (() => {
    const parsed = new Date(`${activeDate}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime())) return "";
    return new Date(parsed.getTime() - 7 * 24 * 3600 * 1000)
      .toISOString()
      .slice(0, 10);
  })();

  const candidates = records.filter(
    (rec) => rec.category === "revenue" || rec.metricType === "revenue"
  );

  const recentCrossDay = candidates
    .filter(
      (rec) =>
        rec.dateKey !== activeDate &&
        (!sevenDaysAgo || rec.dateKey >= sevenDaysAgo)
    )
    .sort((a, b) => b.score - a.score || b.dateKey.localeCompare(a.dateKey));

  const olderCrossDay = candidates
    .filter(
      (rec) =>
        rec.dateKey !== activeDate &&
        Boolean(sevenDaysAgo && rec.dateKey < sevenDaysAgo)
    )
    .sort((a, b) => b.score - a.score || b.dateKey.localeCompare(a.dateKey));

  const sameDay = candidates
    .filter((rec) => rec.dateKey === activeDate)
    .sort((a, b) => b.score - a.score);

  return [...recentCrossDay, ...olderCrossDay, ...sameDay]
    .slice(0, 5)
    .map((rec) => resolveLocalizedSignal(rec, locale));
}
