import { decodeBasicHtmlEntities } from "../shared/html-text";
import { isSafeHttpsUrl } from "../shared/http-ssrf";

export const TRUSTMRR_ANONYMOUS_SLUG =
  /(anonymous|hidden[\s-]business|private[\s-]enterprise|stealth[\s-](?:venture|company)|^https:\/\/trustmrr\.com\/startup\/startup-[a-f0-9]+)/i;

export const TRUSTMRR_EXCLUDED_EXT_HOST =
  /(^|\.)(trustmrr\.com|x\.com|twitter\.com|stripe\.com|polar\.sh|revenuecat\.com|linkedin\.com|youtube\.com|facebook\.com|instagram\.com)$/i;

export interface TrustMrrJsonLdStartup {
  url: string;
  name: string;
  description: string;
  category?: string;
  revenue30d: number;
  mrr: number;
  askingPrice: number;
  multiple: number;
  profitMargin: number;
  isForSale: boolean;
}

export function parseTrustMrrJsonLdFromHtml(
  html: string
): TrustMrrJsonLdStartup[] {
  const results: TrustMrrJsonLdStartup[] = [];
  const seen = new Set<string>();
  const scriptRegex =
    /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

  for (const match of html.matchAll(scriptRegex)) {
    const rawJson = match[1]?.trim();
    if (!rawJson) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      continue;
    }

    const rootNodes = Array.isArray(parsed)
      ? parsed
      : parsed &&
          typeof parsed === "object" &&
          Array.isArray((parsed as { "@graph"?: unknown[] })["@graph"])
        ? (parsed as { "@graph": unknown[] })["@graph"]
        : [parsed];

    for (const node of rootNodes) {
      if (!node || typeof node !== "object") continue;
      const rec = node as Record<string, unknown>;
      const list = rec.itemListElement;
      if (!Array.isArray(list)) continue;
      const isCatalog = rec["@type"] === "OfferCatalog";

      for (const entry of list) {
        if (!entry || typeof entry !== "object") continue;
        const entryRec = entry as Record<string, unknown>;
        const itemObj =
          entryRec.item && typeof entryRec.item === "object"
            ? (entryRec.item as Record<string, unknown>)
            : entryRec;
        const rawUrl = String(itemObj.url ?? entryRec.url ?? "").trim();
        if (!/^https:\/\/trustmrr\.com\/startup\/[a-z0-9_-]+$/i.test(rawUrl)) {
          continue;
        }
        if (seen.has(rawUrl)) continue;

        const name = String(itemObj.name ?? "").replace(/\s+/g, " ").trim();
        if (!name || name.length < 2) continue;
        const description = String(itemObj.description ?? "")
          .replace(/\s+/g, " ")
          .trim();
        const category =
          typeof itemObj.category === "string"
            ? itemObj.category.trim()
            : undefined;

        let revenue30d = 0;
        let mrr = 0;
        let multiple = 0;
        let profitMargin = 0;
        const props = itemObj.additionalProperty;
        if (Array.isArray(props)) {
          for (const prop of props) {
            if (!prop || typeof prop !== "object") continue;
            const p = prop as Record<string, unknown>;
            const pName = String(p.name ?? "").toLowerCase();
            const pVal = Number(p.value);
            if (!Number.isFinite(pVal)) continue;
            if (pName.includes("verified revenue")) {
              revenue30d = Math.max(revenue30d, pVal);
            } else if (
              pName === "mrr" ||
              pName.includes("monthly recurring revenue")
            ) {
              mrr = Math.max(mrr, pVal);
            } else if (pName.includes("multiple")) {
              multiple = pVal;
            } else if (pName.includes("profit margin")) {
              profitMargin = pVal;
            }
          }
        }

        const offers =
          itemObj.offers && typeof itemObj.offers === "object"
            ? (itemObj.offers as Record<string, unknown>)
            : null;
        const askingPrice = offers ? Number(offers.price ?? 0) : 0;

        seen.add(rawUrl);
        results.push({
          url: rawUrl,
          name,
          description,
          category,
          revenue30d,
          mrr,
          askingPrice: Number.isFinite(askingPrice) ? askingPrice : 0,
          multiple,
          profitMargin,
          isForSale: isCatalog || askingPrice > 0,
        });
      }
    }
  }

  return results;
}

export function parseTrustMrrStartupDetailHtml(html: string): {
  productUrl?: string;
  metaDescription?: string;
  mrrLabel?: string;
} {
  let productUrl: string | undefined;
  const scriptRegex =
    /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of html.matchAll(scriptRegex)) {
    const rawJson = match[1]?.trim();
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      const nodes = Array.isArray(parsed["@graph"])
        ? (parsed["@graph"] as Array<Record<string, unknown>>)
        : [parsed];
      for (const node of nodes) {
        if (node?.["@type"] === "Organization" && typeof node.url === "string") {
          const candidate = node.url.trim();
          if (
            isSafeHttpsUrl(candidate) &&
            !TRUSTMRR_EXCLUDED_EXT_HOST.test(new URL(candidate).hostname)
          ) {
            productUrl = candidate;
            break;
          }
        }
      }
      if (productUrl) break;
    } catch {
      // ignore invalid JSON-LD block
    }
  }

  const rawMeta =
    html.match(
      /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i
    )?.[1] ??
    html.match(
      /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i
    )?.[1];
  const metaDescription = rawMeta
    ? decodeBasicHtmlEntities(rawMeta).replace(/\s+/g, " ").trim()
    : undefined;
  const mrrLabel = metaDescription?.match(
    /(\$[\d,.]+[kKmM]?)\s+MRR\b/i
  )?.[1];

  return { productUrl, metaDescription, mrrLabel };
}
