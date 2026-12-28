import { fetchViaJinaMarkdown } from "@/lib/collectors/jina";
import { fetchPageMetaSnippet } from "../shared/html-text";
import { fetchWithTimeout, isSafeHttpsUrl } from "../shared/http-ssrf";
import { addScannedCount } from "../shared/scan-counter";
import type { RawFetchedItem } from "../shared/types";

// ============================================================================
// 4. Acquire.com（最新待售盈利 SaaS / AI / App 挂牌：真实 ARR、TTM 营收与利润）
// ============================================================================
const ACQUIRE_TECH_SLUG =
  /(saas|ai|app|plugin|shopify|wordpress|chrome|extension|software|platform|micro|api|tool|automation|analytics|crm|portal|studio|directory|newsletter|b2b|agent|bot|cloud|data|seo|marketing|video|mobile|ios|android|billing|invoice|subscription|marketplace|tracker|generator|assistant)/i;
const ACQUIRE_EXCLUDE_SLUG =
  /(hemp|cannabis|realtors-doing|trucking|cleaning-company|landscaping)/i;

export async function fetchAcquireListings(
  limit = 3,
  excludeUrls?: Set<string>
): Promise<RawFetchedItem[]> {
  try {
    const sitemapRes = await fetchWithTimeout(
      "https://app.acquire.com/sitemap.xml",
      {},
      10000
    );

    if (sitemapRes.ok) {
      const xml = await sitemapRes.text();
      const urlBlocks = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)];
      addScannedCount(urlBlocks.length);

      const listings = urlBlocks
        .map((m) => {
          const block = m[1];
          const loc = block.match(/<loc>([^<]+)<\/loc>/)?.[1]?.trim() ?? "";
          const lastmod = block.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1]?.trim() ?? "";
          return { loc, lastmod, ts: lastmod ? Date.parse(lastmod) : 0 };
        })
        .filter((item) => {
          if (!item.loc.includes("/public/") || !isSafeHttpsUrl(item.loc)) {
            return false;
          }
          try {
            const host = new URL(item.loc).hostname.toLowerCase();
            if (host !== "acquire.com" && !host.endsWith(".acquire.com")) {
              return false;
            }
          } catch {
            return false;
          }
          if (excludeUrls?.has(item.loc)) return false;
          if (ACQUIRE_EXCLUDE_SLUG.test(item.loc)) return false;
          return ACQUIRE_TECH_SLUG.test(item.loc);
        })
        .sort((a, b) => b.ts - a.ts)
        .slice(0, limit);

      const detailed = await Promise.all(
        listings.map(async (entry): Promise<RawFetchedItem | null> => {
          try {
            const jinaRes = await fetchViaJinaMarkdown(entry.loc, 12000);
            if (jinaRes && jinaRes.ok) {
              const md = await jinaRes.text();
              const titleLine =
                md
                  .match(/^Title:\s*(.+)$/m)?.[1]
                  ?.replace(/\s*\|\s*Acquire\.com.*$/i, "")
                  .trim() ?? "";

              const ttmRev = md.match(
                /TTM revenue[\s\S]{0,80}?(\$[\d,.]+[kKmMbB]?)/i
              )?.[1];
              const ttmProfit = md.match(
                /TTM profit[\s\S]{0,80}?(\$[\d,.]+[kKmMbB]?)/i
              )?.[1];
              const arr = md.match(
                /\bARR\b[\s\S]{0,120}?(\$[\d,.]+[kKmMbB]?)/i
              )?.[1];
              const lastMonthRev = md.match(
                /Last months? revenue[\s\S]{0,80}?(\$[\d,.]+[kKmMbB]?)/i
              )?.[1];

              const contentIdx = md.indexOf("Markdown Content:");
              const cleanBody =
                contentIdx !== -1
                  ? md
                      .slice(contentIdx + 17)
                      .replace(/\s+/g, " ")
                      .trim()
                      .slice(0, 520)
                  : md.replace(/\s+/g, " ").slice(0, 520);

              const badgeParts: string[] = [];
              if (arr && arr !== "$0") badgeParts.push(`ARR ${arr}`);
              else if (ttmRev && ttmRev !== "$0") badgeParts.push(`年收 ${ttmRev}`);
              if (ttmProfit && ttmProfit !== "$0") badgeParts.push(`净利 ${ttmProfit}`);
              else if (lastMonthRev && lastMonthRev !== "$0")
                badgeParts.push(`月收 ${lastMonthRev}`);

              const slugFallbackTitle = entry.loc
                .split("/public/")[1]
                ?.replace(/^[a-z0-9]+-/, "")
                .replace(/-/g, " ");

              return {
                title: titleLine || slugFallbackTitle || "Acquire Vetted SaaS Listing",
                summary: cleanBody,
                url: entry.loc,
                sourcePlatform: "acquire",
                sourceSublabel: "Acquire 待售挂牌",
                rawMetric:
                  badgeParts.length > 0
                    ? badgeParts.join(" · ")
                    : "Acquire 盈利挂牌",
                publishedAt: entry.lastmod || new Date().toISOString(),
              };
            }
          } catch {
            // 回退直连 meta 提取
          }

          const meta = await fetchPageMetaSnippet(entry.loc, 4000);
          if (!meta.title && !meta.description) return null;
          return {
            title: (meta.title ?? "Acquire Startup Listing")
              .replace(/\s*\|\s*Acquire\.com.*$/i, "")
              .trim(),
            summary: (meta.description ?? meta.title ?? "").slice(0, 480),
            url: entry.loc,
            sourcePlatform: "acquire",
            sourceSublabel: "Acquire 待售挂牌",
            rawMetric: "Acquire 挂牌项目",
            publishedAt: entry.lastmod || new Date().toISOString(),
          };
        })
      );

      const validItems = detailed.filter((x): x is RawFetchedItem => Boolean(x));
      if (validItems.length > 0) return validItems;
    }

    // 二级兜底：Acquire SaaS 公开精选列表页
    const fallbackRes = await fetchViaJinaMarkdown(
      "https://acquire.com/saas-companies-for-sale/",
      12000
    );
    if (!fallbackRes || !fallbackRes.ok) return [];
    const md = await fallbackRes.text();
    const itemRegex =
      /\*\s+\[([^\]]+?Asking price\s*\$[\d,.]+[kKmM]?[^\]]*)\]\((https:\/\/app\.acquire\.com\/startup\/[^\s\)\?]+)[^\)]*\)/gi;
    const matches = [...md.matchAll(itemRegex)];
    addScannedCount(matches.length);

    const results: RawFetchedItem[] = [];
    for (const m of matches) {
      if (results.length >= limit) break;
      const url = m[2].trim();
      if (excludeUrls?.has(url)) continue;
      const text = m[1].replace(/\s+/g, " ").trim();
      const askMatch = text.match(/Asking price\s*(\$[\d,.]+[kKmM]?(?:\s*\([^)]+\))?)/i);
      results.push({
        title: text.replace(/Asking price.*$/i, "").trim(),
        summary: text,
        url,
        sourcePlatform: "acquire",
        sourceSublabel: "Acquire SaaS 精选",
        rawMetric: askMatch ? `叫价 ${askMatch[1]}` : "Acquire 在售 SaaS",
        publishedAt: new Date().toISOString(),
      });
    }
    return results;
  } catch (err) {
    console.warn("[Collector] Acquire.com fetch skipped:", err);
    return [];
  }
}
