import { stripHtmlAndDecode } from "../shared/html-text";
import { isSafePublicHttpUrl } from "../shared/http-ssrf";

export const PH_HOST_RE = /(?:^|\.)producthunt\.com$|^ph-files\.imgix\.net$/i;
export const PH_REDIRECT_LINK_RE =
  /https?:\/\/(?:www\.)?producthunt\.com\/r\/p\/\d+[^"'\s<>]*/i;
export const PH_DISCUSSION_FOOTER_RE =
  /<p\b[^>]*>(?:(?!<\/p>)[\s\S])*?Discussion(?:(?!<\/p>)[\s\S])*?Link(?:(?!<\/p>)[\s\S])*?<\/p>/gi;
const PH_EXPLICIT_PRICE_RE =
  /([$€£]\s?\d[\d,]*(?:\.\d{1,2})?(?:\s*(?:\/\s*(?:month|mo|year|yr|seat|user|week|wk|credit)|per\s+(?:month|year|seat|user)|lifetime|one-time|LTD))?)/gi;
const PH_PRICE_QUALIFIER_RE = /\s*(?:\/|per\s|lifetime|one-time|ltd)/i;
const PH_PRICE_CONTEXT_RE =
  /(?:pricing|plan|starter|pro|team|monthly|yearly|annual|month|year|free|subscription|buy|license|paid)/i;
const PH_MODEL_CUES: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\bfree\s+tier\b/i, label: "Free tier" },
  { pattern: /\bfree\s+trial\b/i, label: "Free trial" },
  { pattern: /\bopen[\s-]source\b/i, label: "Open source" },
  { pattern: /\bself[\s-]hosted\b/i, label: "Self-hosted" },
  { pattern: /\benterprise\b/i, label: "Enterprise" },
  { pattern: /\bb2b\s+api\b/i, label: "B2B API" },
];
const PH_JSONLD_TARGET_TYPES = new Set([
  "SoftwareApplication",
  "WebApplication",
  "MobileApplication",
  "Product",
  "Service",
]);
export const PH_NON_COMMERCIAL_TOY_PATTERN =
  /\b(wallpaper|wallpapers|icon\s+pack|sticker\s+pack|meme\s+generator|soundboard|screensaver|cursor\s+pack|coloring\s+book|horoscope|tarot|prank|flappy|wordle\s+clone|minesweeper)\b/i;
export const PH_COMMERCIAL_SIGNAL_PATTERN =
  /\b(saas|b2b|pricing|stripe|revenue|mrr|arr|enterprise|api|sdk|crm|erp|invoice|billing|accounting|bookkeeping|analytics|automation|workflow|agent|copilot|shopify|ecommerce|sales|lead|outreach|support|helpdesk|compliance|security|audit|seo|ads|conversion|paywall|subscription)\b/i;

export function stripTrackingParams(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    for (const key of [
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "utm_content",
      "utm_term",
    ]) {
      u.searchParams.delete(key);
    }
    const refVal = u.searchParams.get("ref");
    if (refVal && refVal.toLowerCase() === "producthunt") {
      u.searchParams.delete("ref");
    }
    u.hash = "";
    return u.toString();
  } catch {
    return rawUrl.trim();
  }
}

export function isProductHuntHost(hostname: string): boolean {
  return PH_HOST_RE.test(hostname.trim().toLowerCase());
}

export function cleanProductHuntOfficialUrl(rawUrl: string): string | undefined {
  if (!isSafePublicHttpUrl(rawUrl)) return undefined;
  try {
    const u = new URL(rawUrl.trim());
    if (isProductHuntHost(u.hostname)) return undefined;
    return stripTrackingParams(u.toString());
  } catch {
    return undefined;
  }
}

export function isUrlInExcludeSet(url: string, excludeUrls?: Set<string>): boolean {
  if (!excludeUrls || excludeUrls.size === 0) return false;
  if (excludeUrls.has(url)) return true;
  const noSlash = url.replace(/\/+$/, "");
  return excludeUrls.has(noSlash) || excludeUrls.has(`${noSlash}/`);
}

export interface OfficialSiteSignals {
  title?: string;
  metaDescription?: string;
  heroHeading?: string;
  jsonLdCategory?: string;
  jsonLdDescription?: string;
  jsonLdOffers?: string;
  pricingCues: string[];
  hasExplicitCurrencyPricing: boolean;
  pricingPageUrl?: string;
}

function extractMetaContent(html: string, names: string[]): string | undefined {
  const joined = names.join("|");
  const patternA = new RegExp(
    `<meta[^>]+(?:name|property)=["'](?:${joined})["'][^>]+content=["']([^"']+)["']`,
    "i"
  );
  const patternB = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["'](?:${joined})["']`,
    "i"
  );
  const match = html.match(patternA) ?? html.match(patternB);
  if (!match?.[1]) return undefined;
  const cleaned = stripHtmlAndDecode(match[1]);
  return cleaned || undefined;
}

function formatJsonLdOfferCurrency(currency?: unknown): string {
  const c = typeof currency === "string" ? currency.trim().toUpperCase() : "";
  if (!c || c === "USD") return "$";
  if (c === "EUR") return "€";
  if (c === "GBP") return "£";
  return `${c} `;
}

function formatJsonLdOffers(rawOffers: unknown): string | undefined {
  const offerList = Array.isArray(rawOffers) ? rawOffers : [rawOffers];
  const formatted: string[] = [];
  const seen = new Set<string>();

  for (const item of offerList) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const symbol = formatJsonLdOfferCurrency(rec.priceCurrency);
    const price = rec.price;
    const lowPrice = rec.lowPrice;
    const highPrice = rec.highPrice;

    let label = "";
    if (price !== undefined && price !== null && String(price).trim() !== "") {
      const num = Number(price);
      label = num === 0 ? "Free" : `${symbol}${String(price).trim()}`;
    } else if (lowPrice !== undefined && lowPrice !== null) {
      const lowStr =
        Number(lowPrice) === 0 ? "Free" : `${symbol}${String(lowPrice).trim()}`;
      label =
        highPrice !== undefined && highPrice !== null
          ? `${lowStr}-${symbol}${String(highPrice).trim()}`
          : `${lowStr}+`;
    }

    if (label && !seen.has(label.toLowerCase())) {
      seen.add(label.toLowerCase());
      formatted.push(label);
      if (formatted.length >= 3) break;
    }
  }

  return formatted.length > 0 ? formatted.join(" / ") : undefined;
}

function flattenJsonLdNodes(parsed: unknown): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  const queue: unknown[] = Array.isArray(parsed) ? [...parsed] : [parsed];

  while (queue.length > 0 && nodes.length < 24) {
    const cur = queue.shift();
    if (!cur || typeof cur !== "object") continue;
    const rec = cur as Record<string, unknown>;
    if (Array.isArray(rec["@graph"])) {
      queue.push(...rec["@graph"]);
    }
    nodes.push(rec);
  }
  return nodes;
}

export function extractOfficialSiteSignals(
  html: string,
  baseUrl: string
): OfficialSiteSignals {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1] ? stripHtmlAndDecode(titleMatch[1]) : undefined;

  const metaDescription = extractMetaContent(html, [
    "description",
    "og:description",
    "twitter:description",
  ]);

  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const h1Text = h1Match?.[1] ? stripHtmlAndDecode(h1Match[1]).slice(0, 140) : "";
  let heroHeading = h1Text || undefined;
  if (!heroHeading || heroHeading.length < 20) {
    const h2Matches = [...html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/gi)];
    for (const m of h2Matches) {
      const h2Text = stripHtmlAndDecode(m[1]).slice(0, 140);
      if (h2Text.length >= 20) {
        heroHeading =
          heroHeading && !h2Text.toLowerCase().includes(heroHeading.toLowerCase())
            ? `${heroHeading} — ${h2Text}`.slice(0, 140)
            : h2Text;
        break;
      }
    }
  }

  let jsonLdCategory: string | undefined;
  let jsonLdDescription: string | undefined;
  let jsonLdOffers: string | undefined;

  const ldScripts = [
    ...html.matchAll(
      /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
    ),
  ].slice(0, 6);

  for (const scriptMatch of ldScripts) {
    try {
      const parsed = JSON.parse(scriptMatch[1].trim());
      for (const node of flattenJsonLdNodes(parsed)) {
        const rawTypes = Array.isArray(node["@type"])
          ? node["@type"]
          : [node["@type"]];
        const isTarget = rawTypes.some(
          (t) => typeof t === "string" && PH_JSONLD_TARGET_TYPES.has(t)
        );
        if (!isTarget) continue;

        if (!jsonLdCategory) {
          const rawCat = node.applicationCategory ?? node.category;
          const catStr = Array.isArray(rawCat) ? rawCat[0] : rawCat;
          if (typeof catStr === "string" && catStr.trim()) {
            jsonLdCategory = stripHtmlAndDecode(catStr).slice(0, 60);
          }
        }
        if (!jsonLdDescription && typeof node.description === "string") {
          const desc = stripHtmlAndDecode(node.description).slice(0, 240);
          if (desc) jsonLdDescription = desc;
        }
        if (!jsonLdOffers && node.offers) {
          jsonLdOffers = formatJsonLdOffers(node.offers);
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }

  const visibleText = stripHtmlAndDecode(html);
  const explicitPrices: string[] = [];
  const seenPrices = new Set<string>();

  for (const match of visibleText.matchAll(PH_EXPLICIT_PRICE_RE)) {
    const rawPrice = match[1].replace(/\s+/g, " ").trim();
    const startIdx = match.index ?? 0;
    const context = visibleText.slice(
      Math.max(0, startIdx - 60),
      startIdx + match[0].length + 60
    );
    if (
      !PH_PRICE_QUALIFIER_RE.test(rawPrice) &&
      !PH_PRICE_CONTEXT_RE.test(context)
    ) {
      continue;
    }
    const norm = rawPrice.toLowerCase();
    if (!seenPrices.has(norm)) {
      seenPrices.add(norm);
      explicitPrices.push(rawPrice);
      if (explicitPrices.length >= 4) break;
    }
  }

  const hasExplicitCurrencyPricing =
    explicitPrices.length > 0 || Boolean(jsonLdOffers && /[$€£]/.test(jsonLdOffers));

  let pricingCues = explicitPrices;
  if (pricingCues.length === 0 && !jsonLdOffers) {
    const cues: string[] = [];
    for (const cue of PH_MODEL_CUES) {
      if (cue.pattern.test(visibleText)) {
        cues.push(cue.label);
        if (cues.length >= 3) break;
      }
    }
    pricingCues = cues;
  }

  let pricingPageUrl: string | undefined;
  if (!hasExplicitCurrencyPricing) {
    try {
      const baseOrigin = new URL(baseUrl).origin;
      const baseNormalized = stripTrackingParams(baseUrl).replace(/\/+$/, "");
      for (const aMatch of html.matchAll(
        /<a\b[^>]*href=["']([^"']+)["'][^>]*>/gi
      )) {
        const href = aMatch[1].trim();
        if (!href || href.startsWith("#") || /^(?:mailto|tel|javascript):/i.test(href)) {
          continue;
        }
        try {
          const resolved = new URL(href, baseUrl);
          if (resolved.origin !== baseOrigin) continue;
          const resolvedStr = resolved.toString();
          if (!isSafePublicHttpUrl(resolvedStr)) continue;
          if (!/(?:^|\/)(?:pricing|plans)(?:\/|$)/i.test(resolved.pathname)) {
            continue;
          }
          if (resolvedStr.replace(/\/+$/, "") === baseNormalized) continue;
          pricingPageUrl = resolvedStr;
          break;
        } catch {
          // Ignore malformed href
        }
      }
    } catch {
      // Ignore invalid baseUrl
    }
  }

  return {
    title,
    metaDescription,
    heroHeading,
    jsonLdCategory,
    jsonLdDescription,
    jsonLdOffers,
    pricingCues,
    hasExplicitCurrencyPricing,
    pricingPageUrl,
  };
}

export function appendUniqueSegment(
  segments: string[],
  label: string,
  value?: string
): void {
  const cleaned = value?.trim();
  if (!cleaned) return;
  const norm = cleaned.toLowerCase();
  const alreadyCovered = segments.some((seg) => {
    const segNorm = seg.toLowerCase();
    return segNorm.includes(norm) || (norm.length > 24 && segNorm.includes(norm.slice(0, 24)));
  });
  if (!alreadyCovered) {
    segments.push(label ? `${label}: ${cleaned}` : cleaned);
  }
}
