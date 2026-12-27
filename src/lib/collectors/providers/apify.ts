import { cleanText } from "../shared/html-text";
import { fetchWithTimeout, isSafeHttpsUrl } from "../shared/http-ssrf";
import { addScannedCountFromExternal } from "../shared/scan-counter";
import type { RawFetchedItem } from "../shared/types";

// ============================================================================
// 7. Apify Store 官方 v2 公开市场 API（第三方独立开发者按调用/月租收费的高活跃爬虫与 Agent）
// ============================================================================
const APIFY_FIRST_PARTY_USERS = new Set([
  "apify",
  "apify-official",
  "apify_demos",
]);

export interface ApifyParsedActor {
  id: string;
  username: string;
  name: string;
  slug: string;
  url: string;
  title: string;
  description: string;
  pricingModel: "FLAT_PRICE_PER_MONTH" | "PAY_PER_EVENT" | "PRICE_PER_DATASET_ITEM";
  unitPriceSummary: string;
  compactPriceTag: string;
  users30d: number;
  users7d: number;
  totalUsers: number;
  totalRuns: number;
  reviewCount?: number;
  reviewRating?: number;
  categories: string[];
}

function formatCompactCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(Math.round(n));
}

function formatUsdPrice(usd: number): string {
  if (usd >= 10) return `$${Math.round(usd * 10) / 10}`;
  if (usd >= 1) return `$${usd.toFixed(2).replace(/\.00$/, "")}`;
  return `$${usd.toFixed(3).replace(/0+$/, "").replace(/\.$/, "")}`;
}

export function extractApifyPricingDetails(
  pricingInfo: Record<string, unknown>
): {
  pricingModel: ApifyParsedActor["pricingModel"];
  unitPriceSummary: string;
  compactPriceTag: string;
} | null {
  const model = String(pricingInfo.pricingModel ?? "").trim();
  if (model === "FLAT_PRICE_PER_MONTH") {
    const monthlyUsd = Number(pricingInfo.pricePerUnitUsd ?? 0);
    if (!Number.isFinite(monthlyUsd) || monthlyUsd < 3) return null;
    const label = `${formatUsdPrice(monthlyUsd)}/mo`;
    return {
      pricingModel: "FLAT_PRICE_PER_MONTH",
      unitPriceSummary: `固定月租 ${label}`,
      compactPriceTag: label,
    };
  }

  if (model === "PRICE_PER_DATASET_ITEM") {
    const perItemUsd = Number(pricingInfo.pricePerUnitUsd ?? 0);
    if (!Number.isFinite(perItemUsd) || perItemUsd <= 0) return null;
    const per1kUsd = perItemUsd * 1_000;
    const tag = `${formatUsdPrice(per1kUsd)}/千条`;
    return {
      pricingModel: "PRICE_PER_DATASET_ITEM",
      unitPriceSummary: `按结果计费 ${tag}`,
      compactPriceTag: tag,
    };
  }

  if (model === "PAY_PER_EVENT") {
    const perEvent =
      pricingInfo.pricingPerEvent &&
      typeof pricingInfo.pricingPerEvent === "object"
        ? (pricingInfo.pricingPerEvent as Record<string, unknown>)
        : null;
    const chargeEvents =
      perEvent?.actorChargeEvents &&
      typeof perEvent.actorChargeEvents === "object"
        ? (perEvent.actorChargeEvents as Record<string, unknown>)
        : null;
    if (!chargeEvents) return null;

    let primaryTitle = "调用事件";
    let primaryUsd = 0;

    for (const ev of Object.values(chargeEvents)) {
      if (!ev || typeof ev !== "object") continue;
      const rec = ev as Record<string, unknown>;
      if (rec.isOneTimeEvent === true && primaryUsd > 0) continue;

      let candidateUsd = Number(rec.eventPriceUsd ?? 0);
      if ((!Number.isFinite(candidateUsd) || candidateUsd <= 0) && rec.eventTieredPricingUsd && typeof rec.eventTieredPricingUsd === "object") {
        const tiers = rec.eventTieredPricingUsd as Record<string, unknown>;
        const freeTier =
          (tiers.FREE as Record<string, unknown> | undefined) ??
          (Object.values(tiers)[0] as Record<string, unknown> | undefined);
        candidateUsd = Number(freeTier?.tieredEventPriceUsd ?? 0);
      }

      if (!Number.isFinite(candidateUsd) || candidateUsd <= 0) continue;
      const isPrimary = rec.isPrimaryEvent === true;
      if (isPrimary || primaryUsd === 0) {
        primaryUsd = candidateUsd;
        primaryTitle = cleanText(String(rec.eventTitle ?? "Result")) || "Result";
        if (isPrimary) break;
      }
    }

    if (primaryUsd <= 0) return null;
    const tag =
      primaryUsd < 0.05
        ? `${formatUsdPrice(primaryUsd * 1_000)}/千次`
        : `${formatUsdPrice(primaryUsd)}/次`;
    return {
      pricingModel: "PAY_PER_EVENT",
      unitPriceSummary: `按事件计费 ${tag} (${primaryTitle})`,
      compactPriceTag: tag,
    };
  }

  return null;
}

export function evaluateApifyStoreActor(
  raw: Record<string, unknown>
): ApifyParsedActor | null {
  const username = String(raw.username ?? "").trim();
  const name = String(raw.name ?? "").trim();
  if (
    !username ||
    !name ||
    !/^[a-zA-Z0-9_.-]+$/.test(username) ||
    !/^[a-zA-Z0-9_.-]+$/.test(name)
  ) {
    return null;
  }
  if (APIFY_FIRST_PARTY_USERS.has(username.toLowerCase())) {
    return null;
  }

  const pricingInfo =
    raw.currentPricingInfo && typeof raw.currentPricingInfo === "object"
      ? (raw.currentPricingInfo as Record<string, unknown>)
      : null;
  if (!pricingInfo) return null;

  const pricing = extractApifyPricingDetails(pricingInfo);
  if (!pricing) return null;

  const stats =
    raw.stats && typeof raw.stats === "object"
      ? (raw.stats as Record<string, unknown>)
      : null;
  const users30d = Math.round(Number(stats?.totalUsers30Days ?? 0));
  const users7d = Math.round(Number(stats?.totalUsers7Days ?? 0));
  const totalUsers = Math.round(Number(stats?.totalUsers ?? 0));
  const totalRuns = Math.round(Number(stats?.totalRuns ?? 0));

  // Require real active 30-day usage so zero-user ghost actors never enter
  if (!Number.isFinite(users30d) || users30d < 60) {
    return null;
  }

  const title = cleanText(String(raw.title ?? name)).trim();
  const description = cleanText(
    String(raw.description ?? raw.readmeSummary ?? title)
  ).slice(0, 460);
  if (!title) return null;

  const ratingRaw = Number(stats?.actorReviewRating ?? 0);
  const reviewCountRaw = Number(stats?.actorReviewCount ?? 0);
  const categories = Array.isArray(raw.categories)
    ? raw.categories
        .map((c) => String(c ?? "").trim())
        .filter(Boolean)
        .slice(0, 5)
    : [];

  const slug = `${username}/${name}`;
  return {
    id: String(raw.id ?? slug),
    username,
    name,
    slug,
    url: `https://apify.com/${username}/${name}`,
    title,
    description,
    ...pricing,
    users30d,
    users7d: Number.isFinite(users7d) && users7d > 0 ? users7d : 0,
    totalUsers: Number.isFinite(totalUsers) && totalUsers > 0 ? totalUsers : users30d,
    totalRuns: Number.isFinite(totalRuns) && totalRuns > 0 ? totalRuns : 0,
    reviewRating:
      Number.isFinite(ratingRaw) && ratingRaw > 0
        ? Math.round(ratingRaw * 100) / 100
        : undefined,
    reviewCount:
      Number.isFinite(reviewCountRaw) && reviewCountRaw > 0
        ? Math.round(reviewCountRaw)
        : undefined,
    categories,
  };
}

export async function fetchApifyStoreActors(
  limit = 4,
  excludeUrls?: Set<string>
): Promise<RawFetchedItem[]> {
  if (limit <= 0) return [];
  try {
    const excludedLower = new Set(
      Array.from(excludeUrls ?? [], (u) =>
        u.trim().toLowerCase().replace(/\/+$/, "")
      )
    );

    const offsets = [0, 100];
    const bySlug = new Map<string, ApifyParsedActor>();

    for (const offset of offsets) {
      if (offset > 0 && bySlug.size >= limit * 2) break;
      try {
        const res = await fetchWithTimeout(
          `https://api.apify.com/v2/store?limit=100&offset=${offset}&sortBy=popularity`,
          { headers: { Accept: "application/json" } },
          10_000
        );
        if (!res.ok) continue;
        const payload = (await res.json()) as {
          data?: { items?: Array<Record<string, unknown>> };
        };
        const items = Array.isArray(payload.data?.items)
          ? payload.data!.items
          : [];
        addScannedCountFromExternal(items.length);

        for (const raw of items) {
          if (!raw || typeof raw !== "object") continue;
          const actor = evaluateApifyStoreActor(raw);
          if (!actor || !isSafeHttpsUrl(actor.url)) continue;
          if (excludedLower.has(actor.url.toLowerCase())) continue;
          if (!bySlug.has(actor.slug.toLowerCase())) {
            bySlug.set(actor.slug.toLowerCase(), actor);
          }
        }
      } catch {
        // Proceed with already collected actors
      }
    }

    const ranked = Array.from(bySlug.values())
      .map((actor) => {
        const velocityRatio =
          actor.users30d > 0 ? actor.users7d / actor.users30d : 0;
        const momentumBonus = velocityRatio >= 0.32 ? 18 : velocityRatio >= 0.25 ? 10 : 0;
        const monthlySubBonus =
          actor.pricingModel === "FLAT_PRICE_PER_MONTH" ? 16 : 6;
        const indieScaleSweetSpot =
          actor.users30d >= 120 && actor.users30d <= 25_000 ? 18 : 8;
        const usageScore = Math.min(70, Math.log10(Math.max(10, actor.users30d)) * 18);
        return {
          actor,
          rankScore:
            usageScore + momentumBonus + monthlySubBonus + indieScaleSweetSpot,
        };
      })
      .sort((a, b) => b.rankScore - a.rankScore)
      .slice(0, limit);

    return ranked.map(({ actor }): RawFetchedItem => {
      const u30Label = formatCompactCount(actor.users30d);
      const runsLabel =
        actor.totalRuns > 0 ? ` | 累计运行: ${formatCompactCount(actor.totalRuns)} 次` : "";
      const reviewBit =
        actor.reviewRating && actor.reviewCount
          ? ` | 评分: ${actor.reviewRating.toFixed(1)}★ (${actor.reviewCount} 条评价)`
          : "";

      return {
        title: `${actor.title} (${actor.slug}) — ${u30Label} 月活调用 (${actor.compactPriceTag})`,
        summary: `[Apify Store 第三方付费 Actor | 开发者: @${actor.username} | 计费模式: ${actor.unitPriceSummary} | 近30天活跃客户: ${actor.users30d.toLocaleString("en-US")} 人 (近7天 ${actor.users7d.toLocaleString("en-US")} 人)${runsLabel}${reviewBit}] 平台自带精准 API 调用买家生态与需求场景: ${actor.description}`.slice(
          0,
          840
        ),
        url: actor.url,
        sourcePlatform: "apify",
        sourceSublabel: "Apify 付费 Actor 榜",
        rawMetric: `${u30Label} 月活 · ${actor.compactPriceTag}`,
        publishedAt: new Date().toISOString(),
        launchMeta: {
          discussionUrl: actor.url,
        },
      };
    });
  } catch (err) {
    console.warn("[Collector] Apify Store fetch skipped:", err);
    return [];
  }
}
