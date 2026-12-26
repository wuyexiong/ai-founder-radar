import { fetchViaJinaMarkdown } from "@/lib/collectors/jina";
import { truncateAtWordBoundary } from "@/lib/utils";
import { isSafePublicHttpUrl } from "../shared/http-ssrf";
import { addScannedCount } from "../shared/scan-counter";
import type { RawFetchedItem } from "../shared/types";

// ============================================================================
// 3. Indie Hackers（社区营收实战热帖 + Build Board Stripe 验证新品榜）
// ============================================================================
const UPSTREAM_CHALLENGE_MD_RE =
  /Warning:\s*Target URL returned error 403|Performing security verification|^Title:\s*Just a moment\.\.\./im;

export async function fetchIndieHackers(
  limit = 3,
  excludeUrls?: Set<string>
): Promise<RawFetchedItem[]> {
  try {
    const hasJinaKey = Boolean(process.env.JINA_API_KEY?.trim());
    const listTimeoutMs = hasJinaKey ? 14_000 : 8_000;
    const listFetchOpts = hasJinaKey ? undefined : { maxAttempts: 1 };
    const [homeRes, productsRes] = await Promise.all([
      fetchViaJinaMarkdown(
        "https://www.indiehackers.com/",
        listTimeoutMs,
        listFetchOpts
      ),
      fetchViaJinaMarkdown(
        "https://www.indiehackers.com/products?revenueVerification=stripe&sorting=newest-first",
        listTimeoutMs,
        listFetchOpts
      ),
    ]);

    const candidates: Array<RawFetchedItem & { rank: number; needBodyFetch?: boolean }> = [];
    let blockedByChallenge = false;

    // 3a. 解析首页顶部实时社区热帖与 Featured 当日快讯（截断底部常青分类归档区）
    if (homeRes && homeRes.ok) {
      const md = await homeRes.text();
      if (UPSTREAM_CHALLENGE_MD_RE.test(md)) {
        blockedByChallenge = true;
      } else {
        // 仅取首页前 18 个实时流条目，避开页面底部数月前的 /post/tech 等静态归档块
        const postBlocks = md.split(/^###\s+/m).slice(1, 19);
        addScannedCount(postBlocks.length);

        for (const block of postBlocks) {
          const headerMatch = block.match(
            /^\[([^\]]+)\]\((https:\/\/www\.indiehackers\.com\/(?:post|product)\/[^\s\)]+)\)/
          );
          if (!headerMatch) continue;
          const rawTitle = headerMatch[1].trim();
          const rawUrl = headerMatch[2].split("#")[0];
          if (excludeUrls?.has(rawUrl)) continue;
          // 跳过旧版静态专栏路径
          if (/\/post\/(tech|lifestyle|creators|ai)\//i.test(rawUrl)) continue;

          const upvotes = Number(block.match(/\[(\d+)\s+upvotes?\]/i)?.[1] ?? "0");
          const comments = Number(block.match(/\[(\d+)\s+comments?\]/i)?.[1] ?? "0");
          const hasMoneySignal =
            /\$\d|mrr|arr|revenue|customers?|paying|launch|pricing|saas|profit/i.test(rawTitle);

          const isNumbersNews = rawUrl.includes("/post/numbers/") || rawUrl.includes("/post/takes/");
          const rank =
            upvotes * 2 +
            comments * 0.8 +
            (hasMoneySignal ? 25 : 0) +
            (isNumbersNews ? 12 : 0);

          candidates.push({
            title: rawTitle,
            summary: rawTitle,
            url: rawUrl,
            sourcePlatform: "indiehackers",
            sourceSublabel: isNumbersNews ? "IH 营收快讯" : "IH 实战热帖",
            rawMetric:
              comments > 0
                ? `▲ ${upvotes} · 💬 ${comments} IH`
                : `▲ ${upvotes} IH 热度`,
            publishedAt: new Date().toISOString(),
            rank,
            needBodyFetch: true,
          });
        }
      }
    }

    // 3b. 解析 The Build Board 新品与里程碑更新
    if (productsRes && productsRes.ok) {
      const md = await productsRes.text();
      if (UPSTREAM_CHALLENGE_MD_RE.test(md)) {
        blockedByChallenge = true;
      } else {
        const lineRegex =
          /\[\]\((https:\/\/www\.indiehackers\.com\/product\/[^\s\)]+)\)\d+\s+!\[[^\]]*\]\([^\)]+\)\*\*([^*]+)\*\*(?:\[\]\((https?:\/\/[^\s\)]+)[^\)]*\))?([^\n]+?)\[(\d+)\]\([^\)]*"Upvote"\)/g;
        const matches = [...md.matchAll(lineRegex)];
        addScannedCount(matches.length);

        for (const m of matches) {
          const productUrl = m[1].split("#")[0];
          if (excludeUrls?.has(productUrl)) continue;
          const productName = m[2].trim();
          const externalSiteRaw = m[3]?.trim();
          const externalSiteUrl =
            externalSiteRaw &&
            isSafePublicHttpUrl(externalSiteRaw) &&
            !/indiehackers\.com/i.test(externalSiteRaw)
              ? externalSiteRaw
              : undefined;
          const blurb = m[4].replace(/\s+/g, " ").trim();
          const upvotes = Number(m[5] ?? "0");
          const revenueMatch = blurb.match(
            /(\$\s?[\d,.]+[kKmM]?|\d+\s?k\s?€|\d+\+?\s+paying customers)/i
          );

          candidates.push({
            title: `${productName}: ${truncateAtWordBoundary(blurb, 220)}`,
            summary: `${productName} — ${blurb}`.slice(0, 480),
            url: productUrl,
            sourcePlatform: "indiehackers",
            sourceSublabel: "IH Build Board",
            rawMetric: revenueMatch
              ? `${revenueMatch[1]} · ▲ ${upvotes}`
              : `IH 新品榜 · ▲ ${upvotes}`,
            publishedAt: new Date().toISOString(),
            launchMeta: {
              ...(externalSiteUrl ? { productUrl: externalSiteUrl } : {}),
              discussionUrl: productUrl,
            },
            rank: upvotes * 3 + (revenueMatch ? 35 : 10),
            needBodyFetch: false,
          });
        }
      }
    }

    if (candidates.length === 0 && blockedByChallenge) {
      console.warn(
        "[Collector] Indie Hackers gated by upstream anti-bot verification (403 challenge); skipping cleanly."
      );
      return [];
    }

    const picked = candidates.sort((a, b) => b.rank - a.rank).slice(0, limit + 3);
    const freshPicked: typeof picked = [];
    const maxAgeMs = 7 * 24 * 3600 * 1000; // 严格锁定最近 7 天内的新帖

    // 为选中的社区热帖抓取首段正文，并双重校验 Header 与正文日期，严防旧帖混入
    await Promise.all(
      picked.map(async (item) => {
        if (!item.needBodyFetch) {
          freshPicked.push(item);
          return;
        }
        try {
          const detailRes = await fetchViaJinaMarkdown(item.url, 8000);
          if (!detailRes || !detailRes.ok) return;
          const detailMd = await detailRes.text();

          const headerDateStr = detailMd.match(/^Published Time:\s*(.+)$/m)?.[1]?.trim();
          const bodyDateStr = detailMd.match(
            /\[((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4})\]/i
          )?.[1];
          const dateCandidate = headerDateStr || bodyDateStr;

          if (dateCandidate) {
            const pubTs = Date.parse(dateCandidate);
            if (Number.isFinite(pubTs)) {
              if (Date.now() - pubTs > maxAgeMs) {
                return; // 丢弃超过 7 天的旧帖
              }
              item.publishedAt = new Date(pubTs).toISOString();
            }
          }

          const contentIdx = detailMd.indexOf("Markdown Content:");
          if (contentIdx !== -1) {
            const bodyClean = detailMd
              .slice(contentIdx + 17)
              .replace(/!\[[^\]]*\]\([^\)]+\)/g, "")
              .replace(/\[([^\]]+)\]\([^\)]+\)/g, "$1")
              .replace(/[#>*_`]/g, " ")
              .replace(/\s+/g, " ")
              .trim();
            if (bodyClean.length > 80) {
              item.summary = bodyClean.slice(0, 520);
            }
          }
          freshPicked.push(item);
        } catch {
          freshPicked.push(item);
        }
      })
    );

    return freshPicked
      .sort((a, b) => b.rank - a.rank)
      .slice(0, limit)
      .map(({ rank: _r, needBodyFetch: _n, ...rest }) => rest);
  } catch (err) {
    console.warn("[Collector] Indie Hackers fetch skipped:", err);
    return [];
  }
}
