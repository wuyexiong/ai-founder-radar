import { cleanText, formatCompactUsd } from "../shared/html-text";
import { fetchWithTimeout, isSafeHttpsUrl } from "../shared/http-ssrf";
import { addScannedCountFromExternal } from "../shared/scan-counter";
import type { RawFetchedItem } from "../shared/types";

// ============================================================================
// 5. Skool Discovery 付费订阅榜（公开精确 `付费会员数 × 月费 = 真实订阅 MRR`，专筛 AI 自动化 / SaaS / 出海工作流）
// ============================================================================
export const DEFAULT_SKOOL_SEARCH_QUERIES = [
  "",
  "ai automation",
  "saas",
  "ai agents",
  "shopify",
  "ecommerce",
  "seo",
  "agency",
  "youtube",
  "newsletter",
  "nocode",
  "claude code",
] as const;

const SKOOL_BUILDER_RE =
  /\b(ai\b|agent|agents|agentic|automation|automate|n8n|make\.com|zapier|saas|micro[\s-]?saas|software|app|apps|shopify|ecom|ecommerce|amazon\s+fba|etsy|print\s+on\s+demand|nocode|no[\s-]?code|low[\s-]?code|claude|gpt|llm|rag|mcp|cursor|coding|developer|dev\b|workflow|workflows|b2b|outbound|cold\s+email|seo|lead\s+gen|crm|ghl|gohighlevel|scraper|scraping|api|voice\s+ai|ai\s+video|agency|agencies|freelanc\w*|client\s+acquisition|copywriting|newsletter|substack|youtube|tiktok\s+shop|affiliate|funnel|design|figma|framer|webflow|bookkeeping)\b/i;

const SKOOL_NOISE_RE =
  /\b(manifest\w*|biblia|bible|church|christ\w*|jesus|god\b|prayer|faith|spiritual\w*|astrology|tarot|horoscope|dating|seduction|relationship\w*|marriag\w*|divorce|parenting|pregnancy|peptides?|testosterone|steroid\w*|weight\s*loss|keto|fasting|yoga|pilates|meditation|breathwork|calisthenics|soccer|basketball|golf|tennis|pickleball|baseball|mma|boxing|guitar|piano|singing|drumming|forex|trading\s+bots?|day\s*trading|crypto\s*trading|options?\s*trading|stock\s*signals?|prop\s*firm|memecoin|shitcoin|sports?\s*bet\w*|betting|parlay|gambling|casino|poker|credit\s*repair|sober|addiction|dog\s+training|horse)\b/i;

export interface SkoolParsedGroup {
  id: string;
  slug: string;
  url: string;
  displayName: string;
  description: string;
  totalMembers: number;
  monthlyPriceUsd: number;
  billingInterval: "month" | "year";
  rawAmountUsd: number;
  estimatedMrrUsd: number;
  membershipModel: number;
  categoryName?: string;
  reviewCount?: number;
  reviewRating?: string;
  createdAt?: string;
}

export function evaluateSkoolPaidGroup(
  rawGroup: Record<string, unknown>,
  categoryMap?: ReadonlyMap<string, string>
): SkoolParsedGroup | null {
  const groupNode =
    rawGroup.group && typeof rawGroup.group === "object"
      ? (rawGroup.group as Record<string, unknown>)
      : rawGroup;

  const slug = String(groupNode.name ?? "").trim().toLowerCase();
  if (!slug || !/^[a-z0-9][a-z0-9-]{1,70}$/.test(slug)) return null;

  const meta =
    groupNode.metadata && typeof groupNode.metadata === "object"
      ? (groupNode.metadata as Record<string, unknown>)
      : null;
  if (!meta) return null;

  const membershipModel = Number(meta.membershipModel ?? 0);
  if (membershipModel !== 2 && membershipModel !== 4) {
    return null;
  }

  const rawDisplayPrice =
    typeof meta.displayPrice === "string" ? meta.displayPrice.trim() : "";
  if (!rawDisplayPrice) return null;

  let priceObj: {
    currency?: string;
    amount?: number;
    recurring_interval?: string;
  };
  try {
    priceObj = JSON.parse(rawDisplayPrice) as {
      currency?: string;
      amount?: number;
      recurring_interval?: string;
    };
  } catch {
    return null;
  }

  const currency = String(priceObj.currency ?? "").toLowerCase();
  const interval = String(priceObj.recurring_interval ?? "").toLowerCase();
  const cents = Number(priceObj.amount ?? 0);
  if (currency !== "usd" || !Number.isFinite(cents) || cents <= 0) {
    return null;
  }
  if (interval !== "month" && interval !== "year") {
    return null;
  }

  const rawAmountUsd = cents / 100;
  const monthlyPriceUsd =
    interval === "year" ? rawAmountUsd / 12 : rawAmountUsd;

  const totalMembers = Number(meta.totalMembers ?? 0);
  if (
    monthlyPriceUsd < 15 ||
    monthlyPriceUsd > 500 ||
    !Number.isFinite(totalMembers) ||
    totalMembers < 15 ||
    totalMembers > 4500
  ) {
    return null;
  }

  const displayName = cleanText(String(meta.displayName ?? "")).trim();
  const description = cleanText(String(meta.description ?? "")).trim();
  if (!displayName || displayName.length < 2) return null;

  const categoryId =
    typeof meta.discoveryCategoryId === "string"
      ? meta.discoveryCategoryId
      : "";
  const categoryName = categoryId ? categoryMap?.get(categoryId) : undefined;

  const textBlob = `${displayName} ${description} ${slug.replace(/-/g, " ")} ${categoryName ?? ""}`;
  if (SKOOL_NOISE_RE.test(textBlob)) return null;
  if (!SKOOL_BUILDER_RE.test(textBlob)) return null;

  const estimatedMrrUsd = Math.round(totalMembers * monthlyPriceUsd);
  if (estimatedMrrUsd < 1_000) return null;

  const reviewCount =
    typeof meta.reviewCount === "number" && meta.reviewCount > 0
      ? meta.reviewCount
      : undefined;
  const reviewRating =
    typeof meta.reviewAverageRating === "string" && meta.reviewAverageRating
      ? meta.reviewAverageRating
      : undefined;

  return {
    id: String(groupNode.id ?? slug),
    slug,
    url: `https://www.skool.com/${slug}/about`,
    displayName,
    description,
    totalMembers: Math.round(totalMembers),
    monthlyPriceUsd: Math.round(monthlyPriceUsd * 100) / 100,
    billingInterval: interval as "month" | "year",
    rawAmountUsd: Math.round(rawAmountUsd * 100) / 100,
    estimatedMrrUsd,
    membershipModel,
    categoryName,
    reviewCount,
    reviewRating,
    createdAt:
      typeof groupNode.createdAt === "string" ? groupNode.createdAt : undefined,
  };
}

export function parseSkoolDiscoveryNextData(html: string): SkoolParsedGroup[] {
  if (!html) return [];
  const nextJsonStr = html.match(
    /<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i
  )?.[1];
  if (!nextJsonStr) return [];

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(nextJsonStr) as Record<string, unknown>;
  } catch {
    return [];
  }

  const props =
    parsed.props && typeof parsed.props === "object"
      ? (parsed.props as Record<string, unknown>)
      : null;
  const pageProps =
    props?.pageProps && typeof props.pageProps === "object"
      ? (props.pageProps as Record<string, unknown>)
      : null;
  if (!pageProps) return [];

  const categoryMap = new Map<string, string>();
  if (Array.isArray(pageProps.categories)) {
    for (const c of pageProps.categories) {
      if (c && typeof c === "object") {
        const rec = c as Record<string, unknown>;
        if (typeof rec.id === "string" && typeof rec.name === "string") {
          categoryMap.set(rec.id, rec.name);
        }
      }
    }
  }

  const rawGroups = Array.isArray(pageProps.groups) ? pageProps.groups : [];
  const out: SkoolParsedGroup[] = [];
  const seenSlugs = new Set<string>();

  for (const entry of rawGroups) {
    if (!entry || typeof entry !== "object") continue;
    const evaluated = evaluateSkoolPaidGroup(
      entry as Record<string, unknown>,
      categoryMap
    );
    if (!evaluated || seenSlugs.has(evaluated.slug)) continue;
    seenSlugs.add(evaluated.slug);
    out.push(evaluated);
  }

  return out;
}

export async function fetchSkoolPaidCommunities(
  limit = 6,
  excludeUrls?: Set<string>,
  queries: readonly string[] = DEFAULT_SKOOL_SEARCH_QUERIES
): Promise<RawFetchedItem[]> {
  if (limit <= 0) return [];
  try {
    const excludedLower = new Set(
      Array.from(excludeUrls ?? [], (u) => u.trim().toLowerCase().replace(/\/+$/, ""))
    );
    const bySlug = new Map<string, SkoolParsedGroup>();
    const concurrency = 3;

    const harvestQueryPage = async (q: string, page: number) => {
      try {
        const params = new URLSearchParams();
        if (q) params.set("q", q);
        if (page > 1) params.set("p", String(page));
        const qs = params.toString();
        const url = qs
          ? `https://www.skool.com/discovery?${qs}`
          : "https://www.skool.com/discovery";
        const res = await fetchWithTimeout(url, {}, 10_000);
        if (!res.ok) return;
        const html = await res.text();
        const rawCountMatch = html.match(/"groups":\[/);
        const parsedGroups = parseSkoolDiscoveryNextData(html);
        addScannedCountFromExternal(
          rawCountMatch ? Math.max(30, parsedGroups.length) : parsedGroups.length
        );

        for (const g of parsedGroups) {
          if (!isSafeHttpsUrl(g.url)) continue;
          if (
            excludedLower.has(g.url.toLowerCase()) ||
            excludedLower.has(`https://www.skool.com/${g.slug}`)
          ) {
            continue;
          }
          if (!bySlug.has(g.slug)) {
            bySlug.set(g.slug, g);
          }
        }
      } catch {
        // Single query failure does not abort remaining vertical queries
      }
    };

    for (let offset = 0; offset < queries.length; offset += concurrency) {
      const batchQueries = queries.slice(offset, offset + concurrency);
      await Promise.all(batchQueries.map((q) => harvestQueryPage(q, 1)));
    }

    // Auto-paginate page 2 across top verticals when page 1 results are already in 30-day dedup
    if (bySlug.size < limit) {
      const page2Queries = queries.slice(0, Math.min(6, queries.length));
      for (let offset = 0; offset < page2Queries.length; offset += concurrency) {
        if (bySlug.size >= limit) break;
        const batchQueries = page2Queries.slice(offset, offset + concurrency);
        await Promise.all(batchQueries.map((q) => harvestQueryPage(q, 2)));
      }
    }

    const nowMs = Date.now();
    const ranked = Array.from(bySlug.values())
      .map((g) => {
        const createdTs = g.createdAt ? Date.parse(g.createdAt) : NaN;
        const ageMonths = Number.isFinite(createdTs)
          ? Math.max(1, (nowMs - createdTs) / (30.44 * 86400 * 1000))
          : 18;
        const freshnessBonus =
          ageMonths <= 6 ? 30 : ageMonths <= 14 ? 18 : ageMonths <= 24 ? 8 : 0;
        const mrrScore = Math.min(90, Math.log10(Math.max(100, g.estimatedMrrUsd)) * 22);
        const priceArpuBonus = g.monthlyPriceUsd >= 49 ? 14 : 6;
        return {
          group: g,
          ageMonths: Math.round(ageMonths),
          rankScore: mrrScore + freshnessBonus + priceArpuBonus,
        };
      })
      .sort((a, b) => b.rankScore - a.rankScore)
      .slice(0, limit);

    return ranked.map(({ group, ageMonths }): RawFetchedItem => {
      const mrrLabel = formatCompactUsd(group.estimatedMrrUsd);
      const unitPriceLabel =
        group.billingInterval === "year"
          ? `$${Math.round(group.rawAmountUsd)}/yr`
          : `$${Number.isInteger(group.monthlyPriceUsd) ? group.monthlyPriceUsd : group.monthlyPriceUsd.toFixed(2)}/mo`;

      const reviewBit =
        group.reviewCount && group.reviewRating
          ? ` | 评分: ${group.reviewRating}★ (${group.reviewCount} 条评价)`
          : "";
      const tierBit =
        group.membershipModel === 4
          ? `起步档 ${unitPriceLabel} (多档付费会员)`
          : `${unitPriceLabel} 纯付费订阅门槛`;

      return {
        title: `${group.displayName} — ${mrrLabel} MRR (${group.totalMembers.toLocaleString("en-US")} Paid Members × ${unitPriceLabel})`,
        summary: `[Skool 付费订阅实算 MRR: ${mrrLabel}/mo = ${group.totalMembers.toLocaleString("en-US")} 付费会员 × ${tierBit} | 上线 ${ageMonths} 个月${
          group.categoryName ? ` | 赛道: ${group.categoryName}` : ""
        }${reviewBit}] 产品化工作流与定位: ${group.description || group.displayName}`,
        url: group.url,
        sourcePlatform: "skool",
        sourceSublabel: "Skool 付费订阅榜",
        rawMetric: `${mrrLabel} MRR · ${group.totalMembers} 会员 (${unitPriceLabel})`,
        publishedAt: group.createdAt || new Date().toISOString(),
        launchMeta: {
          discussionUrl: group.url,
          ...(group.createdAt
            ? {
                launchedAt: group.createdAt,
                ageMonths,
              }
            : {}),
        },
      };
    });
  } catch (err) {
    console.warn("[Collector] Skool Discovery fetch skipped:", err);
    return [];
  }
}
