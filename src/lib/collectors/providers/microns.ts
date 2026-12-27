import {
  cleanText,
  decodeBasicHtmlEntities,
  formatCompactUsd,
  parseDollarValue,
} from "../shared/html-text";
import { fetchWithTimeout, isSafeHttpsUrl } from "../shared/http-ssrf";
import { addScannedCountFromExternal } from "../shared/scan-counter";
import type { RawFetchedItem } from "../shared/types";

// ============================================================================
// 4. Microns.io 微型 SaaS / Shopify 插件 / 独立 App 并购挂牌市场（专挖 $1k–$100k ARR 一人公司真实成交与在售标的）
// ============================================================================
const MICRONS_SOFTWARE_CATEGORY_RE =
  /\b(micro[\s-]?saas|saas|web\s*app|mobile\s*app|ios\s*app|android\s*app|shopify\s*app|chrome\s*extension|browser\s*extension|plugin|add[\s-]?on|ai\b|developer\s*tool|api|sdk|software|automation|platform|directory)\b/i;

const MICRONS_NON_SOFTWARE_REJECT_RE =
  /\b(dropshipping|supplements?\b|youtube\s+channel|tiktok\s+account|instagram\s+page|pdf\s+guide|ebook|merch|physical\s+product|apparel|clothing)\b/i;

const MICRONS_PURE_AGENCY_CATEGORY_RE =
  /^(?:agency|e-?commerce|youtube|newsletter|blog|content|community|marketplace\s+store)$/i;

export interface MicronsCatalogCard {
  slug: string;
  url: string;
  title: string;
  pitch: string;
  category: string;
  annualRevenueUsd: number;
  askingPriceUsd: number;
  isSold: boolean;
}

export interface MicronsDetailParsed {
  title?: string;
  category?: string;
  pitch?: string;
  publishedAtIso?: string;
  arrUsd?: number;
  askingPriceUsd?: number;
  customersCount?: number;
  launchedYear?: number;
  isSold: boolean;
  overviewText?: string;
}

function humanizeMicronsSlug(slug: string): string {
  return slug
    .replace(/-[a-f0-9]{5}$/i, "")
    .split("-")
    .filter(Boolean)
    .map((w) =>
      /^(ai|saas|ios|api|sdk|sdks|seo|crm|erp|llm|b2b|pdf|pos|mac)$/i.test(w)
        ? w.toUpperCase()
        : w.charAt(0).toUpperCase() + w.slice(1)
    )
    .join(" ");
}

function tokenizeHtmlSegments(fragment: string): string[] {
  return fragment
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .split(/<[^>]+>/g)
    .map((t) => cleanText(decodeBasicHtmlEntities(t)))
    .filter((t) => t.length > 0);
}

export function parseMicronsCatalogHtml(html: string): MicronsCatalogCard[] {
  if (!html) return [];
  const bySlug = new Map<string, MicronsCatalogCard>();

  const ingestTokens = (slug: string, rawSegmentHtml: string) => {
    const tokens = tokenizeHtmlSegments(rawSegmentHtml);
    if (tokens.length === 0) return;

    let isSold = false;
    let category = "";
    let annualRevenueUsd = 0;
    let askingPriceUsd = 0;
    const narrativeTokens: string[] = [];

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]!;
      const nextTok = tokens[i + 1] ?? "";

      if (/^(?:sold|already\s+sold)$/i.test(tok)) {
        isSold = true;
        continue;
      }
      if (/^(?:exit\s+price)$/i.test(tok)) {
        isSold = true;
        continue;
      }
      if (
        /^\$[\d,]+(?:\.\d+)?[kKmM]?$/.test(tok) &&
        /^(?:ttm\s+revenue|annual\s+revenue|arr|mrr|monthly\s+revenue)$/i.test(
          nextTok
        )
      ) {
        const val = parseDollarValue(tok);
        annualRevenueUsd = /mrr|monthly/i.test(nextTok) ? val * 12 : val;
        i += 1;
        continue;
      }
      if (
        /^\$[\d,]+(?:\.\d+)?[kKmM]?$/.test(tok) &&
        /^(?:asking\s+price|exit\s+price|price)$/i.test(nextTok)
      ) {
        askingPriceUsd = parseDollarValue(tok);
        if (/exit\s+price/i.test(nextTok)) isSold = true;
        i += 1;
        continue;
      }
      if (
        !category &&
        /^(?:Micro-SaaS|SaaS|Mobile\s+App|Web\s+App|Shopify\s+App|AI(?:\s+Tool|\s+App)?|Chrome\s+Extension|Plugin|Developer\s+Tool|Directory|Newsletter|Agency|E-commerce|YouTube|Content|Community|Marketplace)$/i.test(
          tok
        )
      ) {
        category = tok;
        continue;
      }
      if (
        !/^(?:ttm\s+revenue|annual\s+revenue|asking\s+price|exit\s+price|view\s+startup|learn\s+more|new|featured)$/i.test(
          tok
        ) &&
        !/^\$[\d,]+/.test(tok)
      ) {
        narrativeTokens.push(tok);
      }
    }

    const title = narrativeTokens[0] || humanizeMicronsSlug(slug);
    const pitch = narrativeTokens
      .slice(1)
      .join(" ")
      .replace(/\b(?:Want to see all listings\?|No items found\.)[\s\S]*$/i, "")
      .trim()
      .slice(0, 280);
    const url = `https://www.microns.io/startup-listings/${slug}`;

    const prev = bySlug.get(slug);
    if (!prev || annualRevenueUsd > prev.annualRevenueUsd || pitch.length > prev.pitch.length) {
      bySlug.set(slug, {
        slug,
        url,
        title,
        pitch,
        category: category || prev?.category || "",
        annualRevenueUsd: annualRevenueUsd || prev?.annualRevenueUsd || 0,
        askingPriceUsd: askingPriceUsd || prev?.askingPriceUsd || 0,
        isSold: isSold || Boolean(prev?.isSold),
      });
    }
  };

  for (const m of html.matchAll(
    /<a[^>]+href=["'](?:https:\/\/www\.microns\.io)?\/startup-listings\/([a-z0-9-]+)["'][^>]*>([\s\S]*?)<\/a>/gi
  )) {
    const slug = m[1]?.toLowerCase();
    const inner = m[2] ?? "";
    if (slug && inner.replace(/<[^>]+>/g, "").trim().length > 12) {
      ingestTokens(slug, inner);
    }
  }

  const rawListBlocks = html.split(/<div[^>]+role=["']listitem["'][^>]*>/i).slice(1);
  let activeSlug: string | null = null;
  let activeBuffer = "";

  const flushActive = () => {
    if (activeSlug && activeBuffer) {
      const clipped = activeBuffer.split(/<div[^>]+class=["'][^"']*w-pagination/i)[0] ?? activeBuffer;
      ingestTokens(activeSlug, clipped.slice(0, 4500));
    }
    activeSlug = null;
    activeBuffer = "";
  };

  for (const block of rawListBlocks) {
    const slugMatch = block.match(
      /href=["'](?:https:\/\/www\.microns\.io)?\/startup-listings\/([a-z0-9-]+)["']/i
    );
    if (slugMatch?.[1]) {
      flushActive();
      activeSlug = slugMatch[1].toLowerCase();
      activeBuffer = block;
    } else if (activeSlug) {
      activeBuffer += ` ${block}`;
    }
  }
  flushActive();

  return Array.from(bySlug.values());
}

/**
 * Extracts Webflow pagination URLs (e.g. `?c150de50_page=2..maxPages`) from Microns'
 * catalog HTML so daily sync automatically paginates deeper once page-1 listings
 * are already in the 30-day deduplication pool.
 */
export function extractMicronsPaginationUrls(
  catalogHtml: string,
  baseUrl = "https://www.microns.io/online-businesses-and-startups-for-sale",
  maxPage = 4
): string[] {
  if (!catalogHtml || maxPage < 2) return [];
  const paramMatch = catalogHtml.match(
    /[?&]([a-z0-9_]+_page)=\d+/i
  );
  const pageParam = paramMatch?.[1];
  if (!pageParam) return [];

  const urls: string[] = [];
  for (let p = 2; p <= maxPage; p++) {
    urls.push(`${baseUrl}?${pageParam}=${p}`);
  }
  return urls;
}

export function parseMicronsDetailHtml(html: string): MicronsDetailParsed {
  if (!html) return { isSold: false };
  const tokens = tokenizeHtmlSegments(html);

  // Scope hero metric & Sold status scanning strictly before "Overview" / "Similar startups"
  // so SOLD badges in the bottom "Similar Startups" carousel never taint active For-Sale listings.
  const ovIdx = tokens.findIndex((t) => /^overview$/i.test(t));
  const simIdx = tokens.findIndex((t) =>
    /^(?:similar\s+startups?|other\s+startups?|more\s+startups?)$/i.test(t)
  );
  const headerBoundary =
    ovIdx !== -1
      ? ovIdx
      : simIdx !== -1
        ? simIdx
        : Math.min(tokens.length, 45);
  const headerTokens = tokens.slice(0, headerBoundary);
  const isSold = headerTokens.some((t) =>
    /^(?:already\s+sold|sold|exit\s+price)$/i.test(t)
  );

  let arrUsd: number | undefined;
  let askingPriceUsd: number | undefined;
  let customersCount: number | undefined;
  let launchedYear: number | undefined;
  let publishedAtIso: string | undefined;

  for (let i = 0; i < headerTokens.length; i++) {
    const tok = headerTokens[i]!;
    const nextTok = headerTokens[i + 1] ?? "";

    if (/^published\s+on$/i.test(tok) && nextTok) {
      const parsedTs = Date.parse(nextTok);
      if (Number.isFinite(parsedTs)) {
        publishedAtIso = new Date(parsedTs).toISOString();
      }
    } else if (
      /^\$[\d,]+(?:\.\d+)?[kKmM]?$/.test(tok) &&
      /^(?:arr|ttm\s+revenue|annual\s+revenue|mrr)$/i.test(nextTok)
    ) {
      const val = parseDollarValue(tok);
      if (val > 0) {
        arrUsd = /mrr/i.test(nextTok) ? val * 12 : val;
      }
    } else if (
      /^\$[\d,]+(?:\.\d+)?[kKmM]?$/.test(tok) &&
      /^(?:asking\s+price|exit\s+price)$/i.test(nextTok)
    ) {
      const val = parseDollarValue(tok);
      if (val > 0) askingPriceUsd = val;
    } else if (/^[\d,]+$/.test(tok) && /^customers?$/i.test(nextTok)) {
      const c = Number(tok.replace(/,/g, ""));
      if (Number.isFinite(c) && c > 0) customersCount = c;
    } else if (/^(?:19|20)\d{2}$/.test(tok) && /^launched$/i.test(nextTok)) {
      launchedYear = Number(tok);
    }
  }

  const h1Raw = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
  const title = h1Raw ? cleanText(decodeBasicHtmlEntities(h1Raw)) : undefined;

  let overviewText: string | undefined;
  if (ovIdx !== -1 && tokens[ovIdx + 1]) {
    const ovEnd =
      simIdx !== -1 && simIdx > ovIdx ? Math.min(simIdx, ovIdx + 10) : ovIdx + 8;
    const joined = tokens
      .slice(ovIdx + 1, ovEnd)
      .filter(
        (t) =>
          !/^(?:contact\s+founder|join\s+microns|similar\s+startups|subscribe|buy\s+startup|want\s+to\s+see\s+all\s+listings|no\s+items\s+found)/i.test(
            t
          )
      )
      .join(" ");
    const decoded = cleanText(decodeBasicHtmlEntities(joined)).replace(
      /\b(?:Want to see all listings\?|No items found\.)[\s\S]*$/i,
      ""
    );
    if (decoded.length >= 40) {
      overviewText = decoded.slice(0, 520);
    }
  }

  return {
    title,
    publishedAtIso,
    arrUsd,
    askingPriceUsd,
    customersCount,
    launchedYear,
    isSold,
    overviewText,
  };
}

export async function fetchMicronsListings(
  limit = 6,
  excludeUrls?: Set<string>
): Promise<RawFetchedItem[]> {
  if (limit <= 0) return [];
  try {
    const [catalogRes, homeRes] = await Promise.allSettled([
      fetchWithTimeout(
        "https://www.microns.io/online-businesses-and-startups-for-sale",
        {},
        12_000
      ),
      fetchWithTimeout("https://www.microns.io/", {}, 12_000),
    ]);

    const mergedBySlug = new Map<string, MicronsCatalogCard>();
    let firstCatalogHtml = "";
    const absorbCatalogHtml = (html: string) => {
      const cards = parseMicronsCatalogHtml(html);
      addScannedCountFromExternal(cards.length);
      for (const card of cards) {
        const existing = mergedBySlug.get(card.slug);
        if (
          !existing ||
          card.annualRevenueUsd > existing.annualRevenueUsd ||
          card.pitch.length > existing.pitch.length
        ) {
          mergedBySlug.set(card.slug, {
            ...existing,
            ...card,
            category: card.category || existing?.category || "",
            annualRevenueUsd:
              card.annualRevenueUsd || existing?.annualRevenueUsd || 0,
            askingPriceUsd:
              card.askingPriceUsd || existing?.askingPriceUsd || 0,
          });
        }
      }
    };

    for (const [idx, settled] of [catalogRes, homeRes].entries()) {
      if (settled.status !== "fulfilled" || !settled.value.ok) continue;
      const html = await settled.value.text();
      if (idx === 0) firstCatalogHtml = html;
      absorbCatalogHtml(html);
    }

    const excludedLower = new Set(
      Array.from(excludeUrls ?? [], (u) => u.trim().toLowerCase().replace(/\/+$/, ""))
    );

    const isCardEligible = (card: MicronsCatalogCard): boolean => {
      if (!isSafeHttpsUrl(card.url)) return false;
      if (excludedLower.has(card.url.toLowerCase())) return false;
      const blob = `${card.title} ${card.pitch} ${card.category} ${card.slug.replace(/-/g, " ")}`;
      if (MICRONS_NON_SOFTWARE_REJECT_RE.test(blob)) return false;
      if (
        card.category &&
        MICRONS_PURE_AGENCY_CATEGORY_RE.test(card.category.trim()) &&
        !MICRONS_SOFTWARE_CATEGORY_RE.test(`${card.title} ${card.slug.replace(/-/g, " ")}`)
      ) {
        return false;
      }
      if (!MICRONS_SOFTWARE_CATEGORY_RE.test(blob)) return false;
      return card.annualRevenueUsd >= 300 || card.askingPriceUsd >= 1_000;
    };

    // Auto-paginate pages 2..4 when page 1 listings are already saturated by 30-day dedup
    if (
      firstCatalogHtml &&
      Array.from(mergedBySlug.values()).filter(isCardEligible).length < limit
    ) {
      const nextUrls = extractMicronsPaginationUrls(firstCatalogHtml);
      for (const nextUrl of nextUrls) {
        if (
          Array.from(mergedBySlug.values()).filter(isCardEligible).length >=
          limit
        ) {
          break;
        }
        try {
          const pRes = await fetchWithTimeout(nextUrl, {}, 10_000);
          if (pRes.ok) {
            absorbCatalogHtml(await pRes.text());
          }
        } catch {
          // Stop pagination gracefully on network timeout
          break;
        }
      }
    }

    const eligible = Array.from(mergedBySlug.values())
      .filter(isCardEligible)
      .map((card) => {
        const activeBonus = card.isSold ? 0 : 120;
        const revScore = Math.min(85, Math.log10(Math.max(10, card.annualRevenueUsd)) * 20);
        const microSaasSweetSpot =
          card.annualRevenueUsd >= 1_200 && card.annualRevenueUsd <= 180_000
            ? 25
            : 8;
        return {
          card,
          rankScore: activeBonus + revScore + microSaasSweetSpot,
        };
      })
      .sort((a, b) => b.rankScore - a.rankScore)
      .slice(0, limit);

    const results: RawFetchedItem[] = [];
    const detailConcurrency = 3;

    for (let offset = 0; offset < eligible.length; offset += detailConcurrency) {
      const slice = eligible.slice(offset, offset + detailConcurrency);
      const batchItems = await Promise.all(
        slice.map(async ({ card }): Promise<RawFetchedItem> => {
          let detail: MicronsDetailParsed = { isSold: card.isSold };
          try {
            const dRes = await fetchWithTimeout(card.url, {}, 9000);
            if (dRes.ok) {
              detail = parseMicronsDetailHtml(await dRes.text());
            }
          } catch {
            // Fall back to catalog card metrics
          }

          const arrUsd = detail.arrUsd ?? card.annualRevenueUsd;
          const askUsd = detail.askingPriceUsd ?? card.askingPriceUsd;
          const isSold = detail.isSold || card.isSold;
          const multiple =
            arrUsd > 0 && askUsd > 0 && askUsd / arrUsd <= 25
              ? (askUsd / arrUsd).toFixed(1).replace(/\.0$/, "")
              : null;

          const metricParts: string[] = [];
          if (arrUsd > 0) metricParts.push(`ARR ${formatCompactUsd(arrUsd)}`);
          if (askUsd > 0) {
            metricParts.push(
              `${isSold ? "成交价" : "售价"} ${formatCompactUsd(askUsd)}${
                multiple ? ` (${multiple}x)` : ""
              }`
            );
          }
          if (detail.customersCount && metricParts.length < 3) {
            metricParts.push(`${detail.customersCount} 付费客户`);
          }

          const cleanTitle = (detail.title || card.title)
            .replace(/\s+For\s+Sale$/i, "")
            .trim();
          const headlineSuffix =
            arrUsd > 0
              ? ` — ARR ${formatCompactUsd(arrUsd)}${
                  askUsd > 0 ? ` (${isSold ? "Sold" : "Asking"} ${formatCompactUsd(askUsd)})` : ""
                }`
              : "";

          const metaBits = [
            card.category || "Micro-SaaS",
            arrUsd > 0 ? `ARR/TTM Revenue: ${formatCompactUsd(arrUsd)}` : "",
            askUsd > 0
              ? `${isSold ? "Exit Price" : "Asking Price"}: ${formatCompactUsd(askUsd)}${
                  multiple ? ` (${multiple}x ARR multiple)` : ""
                }`
              : "",
            detail.customersCount ? `Paying Customers: ${detail.customersCount}` : "",
            detail.launchedYear ? `Launched: ${detail.launchedYear}` : "",
          ].filter(Boolean);

          const summaryBody = detail.overviewText || card.pitch || cleanTitle;

          return {
            title: `${cleanTitle}${headlineSuffix}`,
            summary: `[Microns.io ${isSold ? "Verified Exit Case" : "Micro-SaaS For Sale"} | ${metaBits.join(" | ")}] ${
              card.pitch && detail.overviewText ? `${card.pitch} — ` : ""
            }${summaryBody}`.slice(0, 820),
            url: card.url,
            sourcePlatform: "microns",
            sourceSublabel: isSold ? "Microns 成交案例" : "Microns 微型并购",
            rawMetric:
              metricParts.join(" · ") ||
              (isSold ? "Microns 成交案例" : "Microns 待售标的"),
            publishedAt: detail.publishedAtIso || new Date().toISOString(),
            launchMeta: {
              discussionUrl: card.url,
              ...(detail.launchedYear
                ? { releaseYear: detail.launchedYear }
                : {}),
            },
          };
        })
      );
      results.push(...batchItems);
    }

    return results;
  } catch (err) {
    console.warn("[Collector] Microns.io fetch skipped:", err);
    return [];
  }
}
