import {
  cleanText,
  decodeBasicHtmlEntities,
  parseDollarValue,
} from "../shared/html-text";
import {
  fetchWithTimeout,
  isSafeHttpsUrl,
  mapWithConcurrency,
} from "../shared/http-ssrf";
import { addScannedCountFromExternal } from "../shared/scan-counter";
import type { RawFetchedItem } from "../shared/types";

// ============================================================================
// 8. Shopify App Store 独立付费插件榜（自带绑卡商家搜索流量生态：JSON-LD 评分 + 订阅档位 + 上架月龄）
// ============================================================================
export const SHOPIFY_DISCOVERY_CATEGORIES = [
  "https://apps.shopify.com/categories/selling-products-pricing?sort_by=newest",
  "https://apps.shopify.com/categories/marketing-and-conversion-upsell-and-cross-sell?sort_by=newest",
  "https://apps.shopify.com/categories/orders-and-shipping?sort_by=newest",
  "https://apps.shopify.com/categories/store-design-page-enhancements?sort_by=newest",
  "https://apps.shopify.com/categories/store-management-operations?sort_by=newest",
  "https://apps.shopify.com/categories/selling-products-subscriptions?sort_by=newest",
  "https://apps.shopify.com/categories/selling-products-pricing?page=2",
  "https://apps.shopify.com/categories/marketing-and-conversion-upsell-and-cross-sell?page=2",
  "https://apps.shopify.com/categories/store-design-page-enhancements?page=2",
] as const;

const SHOPIFY_RESERVED_PATHS = new Set([
  "categories",
  "collections",
  "partners",
  "stories",
  "sitemap",
  "search",
  "login",
  "signup",
  "browse",
  "about",
  "ads",
  "reviews",
]);

const SHOPIFY_BIG_TECH_AUTHOR_RE =
  /\b(shopify|google|meta\b|facebook|tiktok|pinterest|snapchat|klaviyo|mailchimp|hubspot|salesforce|oracle|adobe|microsoft|amazon|stripe|paypal|dhl|fedex|ups|usps|zendesk|intercom|yotpo|recharge|printful|printify)\b/i;

const SHOPIFY_BIG_TECH_TITLE_RE =
  /^(?:shopify\s+(?:inbox|flow|forms|bundles|pos|email|collective|marketplace|planet|search|translate)|google\s+&?\s*youtube|facebook\s+&?\s*instagram|tiktok\b|klaviyo\b|mailchimp\b|hubspot\b|pinterest\b)/i;

export interface ShopifyParsedAppDetail {
  slug: string;
  url: string;
  name: string;
  description: string;
  developerName?: string;
  ratingValue?: number;
  ratingCount: number;
  monthlyPricesUsd: number[];
  priceRangeLabel: string;
  hasFreePlan: boolean;
  launchedAtIso?: string;
  releaseYear?: number;
  ageMonths?: number;
}

export function extractShopifyAppSlugsFromCategoryHtml(html: string): string[] {
  if (!html) return [];
  const slugs: string[] = [];
  const seen = new Set<string>();

  for (const m of html.matchAll(
    /href=["'](?:https:\/\/apps\.shopify\.com)?\/([a-z0-9][a-z0-9-]{1,68})(?:\?[^"']*)?["']/gi
  )) {
    const slug = (m[1] ?? "").toLowerCase();
    if (!slug || SHOPIFY_RESERVED_PATHS.has(slug) || slug.startsWith("sitemap_")) {
      continue;
    }
    if (!seen.has(slug)) {
      seen.add(slug);
      slugs.push(slug);
    }
  }
  return slugs;
}

export function parseShopifyAppDetailHtml(
  slug: string,
  html: string,
  nowMs = Date.now()
): ShopifyParsedAppDetail | null {
  if (!html || !slug) return null;

  let name = "";
  let description = "";
  let developerName: string | undefined;
  let ratingValue: number | undefined;
  let ratingCount = 0;

  for (const m of html.matchAll(
    /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  )) {
    const rawJson = m[1]?.trim();
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      if (parsed["@type"] !== "SoftwareApplication") continue;
      name = cleanText(decodeBasicHtmlEntities(String(parsed.name ?? ""))).trim();
      description = cleanText(
        decodeBasicHtmlEntities(String(parsed.description ?? ""))
      ).trim();

      if (parsed.author && typeof parsed.author === "object") {
        developerName = cleanText(
          String((parsed.author as Record<string, unknown>).name ?? "")
        ).trim();
      }

      if (
        parsed.aggregateRating &&
        typeof parsed.aggregateRating === "object"
      ) {
        const agg = parsed.aggregateRating as Record<string, unknown>;
        const rv = Number(agg.ratingValue ?? 0);
        const rc = Number(agg.ratingCount ?? agg.reviewCount ?? 0);
        if (Number.isFinite(rv) && rv > 0) {
          ratingValue = Math.round(rv * 10) / 10;
        }
        if (Number.isFinite(rc) && rc >= 0) {
          ratingCount = Math.round(rc);
        }
      }
      break;
    } catch {
      // ignore malformed JSON-LD block
    }
  }

  if (!name) {
    const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
    name = h1 ? cleanText(decodeBasicHtmlEntities(h1)).trim() : "";
  }
  if (!name) return null;

  if (
    SHOPIFY_BIG_TECH_AUTHOR_RE.test(developerName ?? "") ||
    SHOPIFY_BIG_TECH_TITLE_RE.test(name)
  ) {
    return null;
  }

  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

  if (!description) {
    const metaDesc = html.match(
      /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i
    )?.[1];
    description = metaDesc
      ? cleanText(decodeBasicHtmlEntities(metaDesc)).trim()
      : name;
  }

  // Scope `$X/month` tier extraction strictly before recommendation carousels ("More apps like this",
  // "Built by this developer") so 100% free apps never inherit competitor footer pricing.
  const pricingHtmlSlice =
    html.split(
      /(?:More\s+apps\s+like\s+this|Similar\s+apps|Built\s+by\s+this\s+developer|Recommended\s+apps)/i
    )[0] ?? html;
  const pricingStripped = pricingHtmlSlice
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

  const priceSet = new Set<number>();
  for (const pm of pricingStripped.matchAll(
    /(\$\d[\d,]*(?:\.\d{1,2})?)\s*(?:\/\s*month|per\s+month|\/\s*mo\b)/gi
  )) {
    const val = parseDollarValue(pm[1]);
    if (Number.isFinite(val) && val >= 2 && val <= 2_500) {
      priceSet.add(Math.round(val * 100) / 100);
    }
  }
  const monthlyPricesUsd = Array.from(priceSet).sort((a, b) => a - b);
  if (monthlyPricesUsd.length === 0) {
    return null;
  }

  const hasFreePlan = /\b(?:free\s+plan\s+available|free\s+to\s+install)\b/i.test(
    stripped
  );

  const fmtTier = (n: number) =>
    Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2).replace(/0$/, "")}`;
  const minP = monthlyPricesUsd[0]!;
  const maxP = monthlyPricesUsd[monthlyPricesUsd.length - 1]!;
  const priceRangeLabel =
    monthlyPricesUsd.length === 1 || minP === maxP
      ? `${fmtTier(minP)}/mo`
      : `${fmtTier(minP)}~${fmtTier(maxP)}/mo`;

  const launchedStr = stripped.match(
    /\bLaunched\s+((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4})/i
  )?.[1];
  let launchedAtIso: string | undefined;
  let releaseYear: number | undefined;
  let ageMonths: number | undefined;

  if (launchedStr) {
    const ts = Date.parse(launchedStr);
    if (Number.isFinite(ts)) {
      launchedAtIso = new Date(ts).toISOString();
      releaseYear = new Date(ts).getUTCFullYear();
      ageMonths = Math.max(0, Math.round((nowMs - ts) / (30.44 * 86_400_000)));
    }
  }

  return {
    slug: slug.toLowerCase(),
    url: `https://apps.shopify.com/${slug.toLowerCase()}`,
    name,
    description: description.slice(0, 420),
    developerName: developerName || undefined,
    ratingValue,
    ratingCount,
    monthlyPricesUsd,
    priceRangeLabel,
    hasFreePlan,
    launchedAtIso,
    releaseYear,
    ageMonths,
  };
}

export async function fetchShopifyApps(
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

    const daySeed = Math.floor(Date.now() / 86_400_000);
    // Pair 2 `?sort_by=newest` breakout pages with 2 `?page=2` mid-tier growth pages per run
    const newestCats = SHOPIFY_DISCOVERY_CATEGORIES.slice(0, 6);
    const page2Cats = SHOPIFY_DISCOVERY_CATEGORIES.slice(6);
    const activeCategories = [
      page2Cats[daySeed % page2Cats.length]!,
      page2Cats[(daySeed + 1) % page2Cats.length]!,
      newestCats[daySeed % newestCats.length]!,
      newestCats[(daySeed + 1) % newestCats.length]!,
    ];

    const candidateSlugs: string[] = [];
    const seenSlugs = new Set<string>();

    const catHtmlList = await Promise.all(
      activeCategories.map(async (catUrl) => {
        try {
          const res = await fetchWithTimeout(catUrl, {}, 10_000);
          if (!res.ok) return "";
          return await res.text();
        } catch {
          return "";
        }
      })
    );

    for (const html of catHtmlList) {
      if (!html) continue;
      const slugs = extractShopifyAppSlugsFromCategoryHtml(html);
      addScannedCountFromExternal(slugs.length);
      for (const slug of slugs) {
        const appUrl = `https://apps.shopify.com/${slug}`;
        if (excludedLower.has(appUrl) || seenSlugs.has(slug)) continue;
        seenSlugs.add(slug);
        candidateSlugs.push(slug);
      }
    }

    const inspectPool = candidateSlugs.slice(0, Math.max(12, limit * 4));
    const parsedDetails = await mapWithConcurrency(
      inspectPool,
      3,
      async (slug): Promise<ShopifyParsedAppDetail | null> => {
        try {
          const appUrl = `https://apps.shopify.com/${slug}`;
          if (!isSafeHttpsUrl(appUrl)) return null;
          const res = await fetchWithTimeout(appUrl, {}, 8_500);
          if (!res.ok) return null;
          return parseShopifyAppDetailHtml(slug, await res.text());
        } catch {
          return null;
        }
      }
    );

    const ranked = parsedDetails
      .filter((d): d is ShopifyParsedAppDetail => {
        if (!d) return false;
        // Filter out huge legacy incumbents (>3,000 reviews) and 0-review unvalidated shells
        return d.ratingCount >= 2 && d.ratingCount <= 3_000;
      })
      .map((app) => {
        const ageBonus =
          app.ageMonths !== undefined
            ? app.ageMonths <= 12
              ? 28
              : app.ageMonths <= 24
                ? 18
                : app.ageMonths <= 48
                  ? 8
                  : 0
            : 6;
        const ratingBonus =
          (app.ratingValue ?? 0) >= 4.7
            ? 14
            : (app.ratingValue ?? 0) >= 4.3
              ? 8
              : 0;
        const arpuBonus = app.monthlyPricesUsd[0]! >= 14 ? 12 : 6;
        const reviewTraction = Math.min(
          45,
          Math.log10(Math.max(2, app.ratingCount)) * 18
        );
        return {
          app,
          rankScore: ageBonus + ratingBonus + arpuBonus + reviewTraction,
        };
      })
      .sort((a, b) => b.rankScore - a.rankScore)
      .slice(0, limit);

    return ranked.map(({ app }): RawFetchedItem => {
      const ratingBit = app.ratingValue
        ? `★ ${app.ratingValue} (${app.ratingCount}评)`
        : `${app.ratingCount} 条商家评价`;
      const ageBit =
        app.ageMonths !== undefined
          ? app.ageMonths <= 18
            ? ` | 上架 ${app.ageMonths} 个月新锐`
            : ` | 上架年份: ${app.releaseYear ?? ""}`
          : "";
      const devBit = app.developerName ? ` | 开发者: ${app.developerName}` : "";
      const freeBit = app.hasFreePlan ? " (含免费起步档)" : " (纯付费订阅)";

      return {
        title: `${app.name} — Shopify 商家付费插件 (${app.priceRangeLabel}, ${ratingBit})`,
        summary: `[Shopify App Store 平台流量付费插件${devBit}${ageBit} | 订阅定价: ${app.priceRangeLabel}${freeBit} | 真实绑卡商家口碑: ${ratingBit}] 解决的商家痛点与功能切口: ${app.description}`.slice(
          0,
          820
        ),
        url: app.url,
        sourcePlatform: "shopifyapps",
        sourceSublabel: "Shopify 付费插件榜",
        rawMetric: `${ratingBit} · ${app.priceRangeLabel}`,
        publishedAt: app.launchedAtIso || new Date().toISOString(),
        launchMeta: {
          discussionUrl: app.url,
          ...(app.launchedAtIso
            ? {
                launchedAt: app.launchedAtIso,
                ...(app.releaseYear ? { releaseYear: app.releaseYear } : {}),
                ...(app.ageMonths !== undefined
                  ? { ageMonths: app.ageMonths }
                  : {}),
              }
            : {}),
        },
      };
    });
  } catch (err) {
    console.warn("[Collector] Shopify App Store fetch skipped:", err);
    return [];
  }
}
