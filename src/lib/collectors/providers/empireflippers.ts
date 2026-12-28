import { cleanText, formatCompactUsd } from "../shared/html-text";
import { fetchWithTimeout, isSafeHttpsUrl } from "../shared/http-ssrf";
import { addScannedCountFromExternal } from "../shared/scan-counter";
import type { RawFetchedItem } from "../shared/types";

// ============================================================================
// 6. Empire Flippers 官方公开并购市场 API（经平台审计银行/后台真实月净利 + GA 真实流量渠道占比）
// ============================================================================
const EF_DIGITAL_MONETIZATION_RE =
  /\b(saas|affiliate|amazon\s+associates|display\s+advertising|digital\s+product|info\s+product|subscription|amazon\s+kdp|lead\s+gen|application|mobile\s+app|advertising)\b/i;

const EF_HEAVY_PHYSICAL_ONLY_RE =
  /^(?:amazon\s+fba|amazon\s+fbm|amazon\s+merch|ecommerce|e-commerce|dropshipping|walmart)$/i;

export interface EmpireFlippersTrafficChannelStat {
  channel: string;
  usersPercentage: number;
  uniqueUsers: number;
}

export interface EmpireFlippersParsedListing {
  listingNumber: number;
  url: string;
  title: string;
  summary: string;
  monetizations: string[];
  niches: string[];
  monthlyRevenueUsd: number;
  monthlyNetProfitUsd: number;
  listingPriceUsd: number;
  annualMultiple?: number;
  hoursWorkedPerWeek?: number;
  monthlyUniqueUsers?: number;
  monthlyPageViews?: number;
  topTrafficChannels: EmpireFlippersTrafficChannelStat[];
  aiAssistantSharePct?: number;
  opportunities: string[];
  publishedAt: string;
  isSold: boolean;
}

export function extractEmpireFlippersTrafficBreakdown(
  combinedMetrics: unknown
): {
  monthlyUniqueUsers?: number;
  monthlyPageViews?: number;
  topTrafficChannels: EmpireFlippersTrafficChannelStat[];
  aiAssistantSharePct?: number;
} {
  if (!Array.isArray(combinedMetrics) || combinedMetrics.length === 0) {
    return { topTrafficChannels: [] };
  }

  // Pick latest month entry with non-empty traffic_channels
  const sorted = [...combinedMetrics]
    .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === "object"))
    .sort((a, b) => String(b.month ?? "").localeCompare(String(a.month ?? "")));

  const latest =
    sorted.find(
      (m) => m.traffic_channels && typeof m.traffic_channels === "object"
    ) ?? sorted[0];
  if (!latest) return { topTrafficChannels: [] };

  const monthlyUniqueUsers =
    typeof latest.unique_users === "number" && latest.unique_users > 0
      ? Math.round(latest.unique_users)
      : undefined;
  const monthlyPageViews =
    typeof latest.page_views === "number" && latest.page_views > 0
      ? Math.round(latest.page_views)
      : undefined;

  const rawChannels =
    latest.traffic_channels && typeof latest.traffic_channels === "object"
      ? (latest.traffic_channels as Record<string, unknown>)
      : {};

  const parsedChannels: EmpireFlippersTrafficChannelStat[] = [];
  let aiAssistantSharePct: number | undefined;

  for (const [channelName, rawObj] of Object.entries(rawChannels)) {
    if (!rawObj || typeof rawObj !== "object") continue;
    const rec = rawObj as Record<string, unknown>;
    const pct = Number(rec.users_percentage ?? 0);
    const users = Number(rec.unique_users ?? 0);
    if (!Number.isFinite(pct) || pct <= 0) continue;

    if (/^ai\s+assistant$/i.test(channelName.trim()) && pct >= 0.2) {
      aiAssistantSharePct = Math.round(pct * 100) / 100;
    }
    if (/^unassigned$/i.test(channelName.trim())) continue;

    parsedChannels.push({
      channel: channelName.trim(),
      usersPercentage: Math.round(pct * 10) / 10,
      uniqueUsers: Number.isFinite(users) && users > 0 ? Math.round(users) : 0,
    });
  }

  parsedChannels.sort((a, b) => b.usersPercentage - a.usersPercentage);

  return {
    monthlyUniqueUsers,
    monthlyPageViews,
    topTrafficChannels: parsedChannels.filter((c) => c.usersPercentage >= 2.5).slice(0, 4),
    aiAssistantSharePct,
  };
}

export function evaluateEmpireFlippersListing(
  raw: Record<string, unknown>
): EmpireFlippersParsedListing | null {
  const listingNumber = Number(raw.listing_number ?? 0);
  if (!Number.isInteger(listingNumber) || listingNumber <= 0) return null;

  const monetizations = Array.isArray(raw.monetizations)
    ? raw.monetizations
        .map((m) =>
          m && typeof m === "object"
            ? cleanText(String((m as Record<string, unknown>).monetization ?? ""))
            : ""
        )
        .filter(Boolean)
    : [];

  if (monetizations.length === 0) return null;
  const hasDigitalModel = monetizations.some((m) =>
    EF_DIGITAL_MONETIZATION_RE.test(m)
  );
  const hasHeavyPhysical = monetizations.some((m) =>
    EF_HEAVY_PHYSICAL_ONLY_RE.test(m)
  );
  const hasPureSoftwareCore = monetizations.some((m) =>
    /\b(?:saas|application|mobile\s+app|subscription)\b/i.test(m)
  );
  if (!hasDigitalModel || (hasHeavyPhysical && !hasPureSoftwareCore)) {
    return null;
  }

  const monthlyNetProfitUsd = Math.round(
    Number(raw.average_monthly_net_profit ?? 0)
  );
  const monthlyRevenueUsd = Math.round(
    Number(raw.average_monthly_gross_revenue ?? monthlyNetProfitUsd)
  );
  const listingPriceUsd = Math.round(Number(raw.listing_price ?? 0));

  if (!Number.isFinite(monthlyNetProfitUsd) || monthlyNetProfitUsd < 400) {
    return null;
  }

  const publicTitle = cleanText(String(raw.public_title ?? "")).trim();
  if (!publicTitle) return null;

  const niches = Array.isArray(raw.niches)
    ? raw.niches
        .map((n) =>
          n && typeof n === "object"
            ? cleanText(String((n as Record<string, unknown>).niche ?? ""))
            : ""
        )
        .filter(Boolean)
    : [];

  const summary = cleanText(String(raw.summary ?? publicTitle)).slice(0, 420);
  const hoursRaw = Number(raw.hours_worked_per_week ?? 0);
  const hoursWorkedPerWeek =
    Number.isFinite(hoursRaw) && hoursRaw > 0 ? Math.round(hoursRaw) : undefined;

  const annualMultRaw = Number(raw.annual_listing_multiple ?? 0);
  const monthlyMultRaw = Number(raw.listing_multiple ?? 0);
  const annualMultiple =
    Number.isFinite(annualMultRaw) && annualMultRaw > 0
      ? Math.round(annualMultRaw * 10) / 10
      : Number.isFinite(monthlyMultRaw) && monthlyMultRaw > 0
        ? Math.round((monthlyMultRaw / 12) * 10) / 10
        : undefined;

  const opportunities = Array.isArray(raw.opportunities)
    ? raw.opportunities
        .map((o) => cleanText(String(o ?? "")))
        .filter((s) => s.length >= 10)
        .slice(0, 3)
    : [];

  const traffic = extractEmpireFlippersTrafficBreakdown(
    raw.combined_site_metrics
  );
  const statusStr = String(raw.listing_status ?? "").toLowerCase();
  const isSold = statusStr.includes("sold");
  const publishedRaw = String(
    raw.first_listed_at ?? raw.created_at ?? ""
  ).trim();
  const publishedAt =
    publishedRaw && Number.isFinite(Date.parse(publishedRaw))
      ? new Date(Date.parse(publishedRaw)).toISOString()
      : new Date().toISOString();

  return {
    listingNumber,
    url: `https://empireflippers.com/listing/${listingNumber}`,
    title: publicTitle,
    summary,
    monetizations,
    niches,
    monthlyRevenueUsd: Math.max(monthlyRevenueUsd, monthlyNetProfitUsd),
    monthlyNetProfitUsd,
    listingPriceUsd: Number.isFinite(listingPriceUsd) ? listingPriceUsd : 0,
    annualMultiple,
    hoursWorkedPerWeek,
    ...traffic,
    opportunities,
    publishedAt,
    isSold,
  };
}

export async function fetchEmpireFlippersListings(
  limit = 5,
  excludeUrls?: Set<string>
): Promise<RawFetchedItem[]> {
  if (limit <= 0) return [];
  try {
    const excludedLower = new Set(
      Array.from(excludeUrls ?? [], (u) =>
        u.trim().toLowerCase().replace(/\/+$/, "")
      )
    );

    const endpoints = [
      "https://api.empireflippers.com/api/v1/listings/list?limit=100&listing_status=For%20Sale",
      "https://api.empireflippers.com/api/v1/listings/list?limit=50&listing_status=Sold",
    ];

    const byNumber = new Map<number, EmpireFlippersParsedListing>();

    for (const [idx, endpoint] of endpoints.entries()) {
      // Only query Sold archive if active For-Sale digital listings don't fill `limit`
      if (idx === 1 && byNumber.size >= limit) break;
      try {
        const res = await fetchWithTimeout(
          endpoint,
          { headers: { Accept: "application/json" } },
          12_000
        );
        if (!res.ok) continue;
        const payload = (await res.json()) as {
          data?: { listings?: Array<Record<string, unknown>> };
        };
        const rawListings = Array.isArray(payload.data?.listings)
          ? payload.data!.listings
          : [];
        addScannedCountFromExternal(rawListings.length);

        const maxSoldAgeMs = 90 * 86_400_000;
        const nowMs = Date.now();
        for (const raw of rawListings) {
          if (!raw || typeof raw !== "object") continue;
          const parsed = evaluateEmpireFlippersListing(raw);
          if (!parsed || !isSafeHttpsUrl(parsed.url)) continue;
          if (parsed.isSold) {
            const pubMs = Date.parse(parsed.publishedAt);
            if (!Number.isFinite(pubMs) || nowMs - pubMs > maxSoldAgeMs) {
              continue;
            }
          }
          const normUrl = parsed.url.toLowerCase();
          if (excludedLower.has(normUrl) || excludedLower.has(`${normUrl}/`)) {
            continue;
          }
          if (!byNumber.has(parsed.listingNumber)) {
            byNumber.set(parsed.listingNumber, parsed);
          }
        }
      } catch {
        // Proceed with collected listings
      }
    }

    const ranked = Array.from(byNumber.values())
      .map((item) => {
        const activeBonus = item.isSold ? 0 : 40;
        const trafficTransparencyBonus =
          item.topTrafficChannels.length > 0 ? 22 : 0;
        const lowEffortBonus =
          item.hoursWorkedPerWeek !== undefined && item.hoursWorkedPerWeek <= 15
            ? 14
            : 0;
        const soloScaleSweetSpot =
          item.monthlyNetProfitUsd >= 1_000 &&
          item.monthlyNetProfitUsd <= 60_000
            ? 20
            : 8;
        const profitScore = Math.min(
          75,
          Math.log10(Math.max(100, item.monthlyNetProfitUsd)) * 18
        );
        return {
          item,
          rankScore:
            activeBonus +
            trafficTransparencyBonus +
            lowEffortBonus +
            soloScaleSweetSpot +
            profitScore,
        };
      })
      .sort((a, b) => b.rankScore - a.rankScore)
      .slice(0, limit);

    return ranked.map(({ item }): RawFetchedItem => {
      const profitLabel = formatCompactUsd(item.monthlyNetProfitUsd);
      const revLabel = formatCompactUsd(item.monthlyRevenueUsd);
      const askLabel =
        item.listingPriceUsd > 0 ? formatCompactUsd(item.listingPriceUsd) : "";
      const marginPct =
        item.monthlyRevenueUsd > 0
          ? Math.min(
              100,
              Math.round(
                (item.monthlyNetProfitUsd / item.monthlyRevenueUsd) * 100
              )
            )
          : undefined;

      const trafficSummary =
        item.topTrafficChannels.length > 0
          ? item.topTrafficChannels
              .map((c) => `${c.channel} ${c.usersPercentage}%`)
              .join(" + ")
          : "";
      const uvBit = item.monthlyUniqueUsers
        ? ` (${item.monthlyUniqueUsers.toLocaleString("en-US")} 月独立访客)`
        : "";
      const aiTrafficBit = item.aiAssistantSharePct
        ? ` | AI 搜索导流: ${item.aiAssistantSharePct}%`
        : "";
      const hoursBit = item.hoursWorkedPerWeek
        ? ` | 维护耗时: ${item.hoursWorkedPerWeek}h/周`
        : "";
      const oppBit =
        item.opportunities.length > 0
          ? ` | 增长切口: ${item.opportunities.slice(0, 2).join("; ")}`
          : "";

      const primaryChannelShort = item.topTrafficChannels[0]
        ? `${item.topTrafficChannels[0].channel.replace(/^Organic\s+/i, "")} ${Math.round(item.topTrafficChannels[0].usersPercentage)}%`
        : "";

      const rawMetricParts = [
        `月净利 ${profitLabel}`,
        primaryChannelShort || `月收 ${revLabel}`,
      ].filter(Boolean);

      return {
        title: `${item.title} (#${item.listingNumber})`,
        summary: `[Empire Flippers 审计验证${item.isSold ? "已成交" : "在售"}标的 | 月营收: ${revLabel}/mo | 月净利: ${profitLabel}/mo${
          marginPct ? ` (${marginPct}% 净利率)` : ""
        }${
          askLabel
            ? ` | ${item.isSold ? "成交价" : "挂牌价"}: ${askLabel}${item.annualMultiple ? ` (${item.annualMultiple}x 年净利)` : ""}`
            : ""
        } | 变现渠道: ${item.monetizations.join(", ")} | 赛道: ${item.niches.join(", ") || "Digital"}${
          trafficSummary ? ` | GA 验证真实流量来源: ${trafficSummary}${uvBit}` : ""
        }${aiTrafficBit}${hoursBit}] ${item.summary}${oppBit}`.slice(0, 900),
        url: item.url,
        sourcePlatform: "empireflippers",
        sourceSublabel: item.isSold
          ? "Empire Flippers 成交案例"
          : "Empire Flippers 审计挂牌",
        rawMetric: rawMetricParts.join(" · "),
        publishedAt: item.publishedAt,
        launchMeta: {
          discussionUrl: item.url,
        },
      };
    });
  } catch (err) {
    console.warn("[Collector] Empire Flippers fetch skipped:", err);
    return [];
  }
}
