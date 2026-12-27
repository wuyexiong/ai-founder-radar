import { decodeXmlEntities } from "../shared/html-text";
import {
  fetchWithTimeout,
  isSafePublicHttpUrl,
  mapWithConcurrency,
} from "../shared/http-ssrf";
import { addScannedCount } from "../shared/scan-counter";
import type { RawFetchedItem } from "../shared/types";

// ============================================================================
// 6. Reddit（创业营收版块 + 真甲方垂直行业痛点版块：可选 OAuth -> Arctic Shift -> HN 兜底）
// ============================================================================
export const DEFAULT_REDDIT_SUBREDDITS = [
  "SaaS",
  "microsaas",
  "EntrepreneurRideAlong",
  "SomebodyMakeThis",
  "shopify",
  "smallbusiness",
  "Bookkeeping",
  "AppBusiness",
  "n8n",
  "ecommerce",
  "MSP",
] as const;

const REDDIT_JUNK_PATTERN =
  /press a button and money|upvote if you|dm me for free|join my discord|whatsapp group/i;

const REDDIT_SHOPIFY_NOISE_PATTERN =
  /\b(roast\s+my\s+store|rate\s+my\s+store|review\s+my\s+store|audit\s+my\s+store|critique\s+my\s+store|feedback\s+on\s+my\s+store|honest\s+feedback|conversion\s+rate\s+below|why\s+no\s+sales|0\s+sales|zero\s+sales|dropship\w*\s+course)\b/i;

const REDDIT_PAIN_SUBS = new Set([
  "somebodymakethis",
  "shopify",
  "smallbusiness",
  "bookkeeping",
  "ecommerce",
  "msp",
]);

const REDDIT_STRICT_BUYER_SOFTWARE_SUBS = new Set([
  "smallbusiness",
  "bookkeeping",
  "ecommerce",
  "msp",
]);

const REDDIT_BUYER_SOFTWARE_NOUN_PATTERN =
  /\b(software|app|apps|tool|tools|plugin|extension|saas|crm|erp|pos|portal|dashboard|platform|api|webhook|zapier|make\.com|quickbooks|qbo|xero|stripe|shopify|woocommerce|excel|spreadsheet|csv|pdf|ocr|invoice|invoicing|billing|bookkeeping|reconcil\w*|inventory|scheduling|booking|dispatch|automation|automate|payroll)\b/i;

const REDDIT_BUYER_PAIN_INTENT_PATTERN =
  /\b(alternative|any\s+(?:good\s+|reliable\s+)?(?:app|tool|software|plugin|crm|pos|system)|what\s+(?:\w+\s+){0,2}(?:software|app|tool|crm|pos|system)\s+do\s+you\s+use|looking\s+for\s+(?:a\s+|an\s+)?(?:\w+\s+){0,5}(?:software|app|tool|plugin|crm|pos|system|solution|alternative)|recommend\s+(?:a\s+|an\s+)?(?:\w+\s+){0,3}(?:software|app|tool|plugin|crm|pos)|is\s+there\s+(?:a|an)\s+(?:\w+\s+){0,4}(?:app|tool|plugin|software)|tired\s+of|sick\s+of|frustrat\w*|hate\s+using|overpriced|expensive|raised\s+prices?|manual\w*|hours\s+(?:a|every)\s+(?:day|week|month)|copy[\s-]past\w*|nightmare|clunky|bloated|paying\s+\$|wish\s+there)\b/i;

const REDDIT_SHOPIFY_APP_SIGNAL_PATTERN =
  /\b(app|apps|plugin|software|tool|tools|checkout|bundle|upsell|sync|inventory|abandoned|feed|returns?|shipping\s+rate|erp|crm|invoice|webhook|api|automation|automate|integration)\b/i;

function passesSubredditRelevanceGate(
  subLower: string,
  title: string,
  text: string
): boolean {
  if (subLower === "somebodymakethis" && title.trim().length < 18) {
    return false;
  }
  if (REDDIT_STRICT_BUYER_SOFTWARE_SUBS.has(subLower)) {
    return (
      REDDIT_BUYER_SOFTWARE_NOUN_PATTERN.test(text) &&
      REDDIT_BUYER_PAIN_INTENT_PATTERN.test(text)
    );
  }
  if (subLower === "shopify") {
    if (REDDIT_SHOPIFY_NOISE_PATTERN.test(text)) return false;
    return (
      REDDIT_SHOPIFY_APP_SIGNAL_PATTERN.test(text) &&
      REDDIT_BUYER_PAIN_INTENT_PATTERN.test(text)
    );
  }
  return true;
}

function computeRedditSignalBoost(subLower: string, text: string): number {
  if (subLower === "somebodymakethis") {
    return /\b(pay|tired of|frustrated|wish|manual|spreadsheet|expensive|alternative|automate|extension|app|software|tool)\b/i.test(
      text
    )
      ? 12
      : 0;
  }
  if (REDDIT_PAIN_SUBS.has(subLower)) {
    let boost = 0;
    if (REDDIT_BUYER_PAIN_INTENT_PATTERN.test(text)) boost += 14;
    if (/\$\d|per\s+month|\/mo|overpriced|expensive|alternative/i.test(text)) {
      boost += 8;
    }
    return boost;
  }
  return /(\$\d|mrr|arr|revenue|paying|customers?|pricing|churn|seo|launched|competitor|stripe|iap|paywall|retention|arpu|aso|revenuecat|conversion)/i.test(
    text
  )
    ? 15
    : 0;
}

function mergeSubredditBuckets(
  buckets: Array<Array<RawFetchedItem & { rank: number }>>,
  maxTotal?: number
): RawFetchedItem[] {
  if (maxTotal === undefined || maxTotal <= 0) {
    return buckets
      .flat()
      .map(({ rank: _r, ...item }) => item);
  }

  const maxDepth = Math.max(0, ...buckets.map((b) => b.length));
  const merged: RawFetchedItem[] = [];
  for (let depth = 0; depth < maxDepth && merged.length < maxTotal; depth++) {
    const tier: Array<RawFetchedItem & { rank: number }> = [];
    for (const bucket of buckets) {
      if (bucket[depth]) {
        tier.push(bucket[depth]);
      }
    }
    tier.sort((a, b) => b.rank - a.rank);
    for (const entry of tier) {
      if (merged.length >= maxTotal) break;
      const { rank: _r, ...clean } = entry;
      merged.push(clean);
    }
  }
  return merged;
}

export async function fetchRedditSubreddits(
  subreddits: readonly string[] = DEFAULT_REDDIT_SUBREDDITS,
  perSub = 2,
  excludeUrls?: Set<string>,
  maxTotal?: number
): Promise<RawFetchedItem[]> {
  // 轨道 1：若用户配置了免费 Reddit Script OAuth 凭据，优先走官方 oauth.reddit.com
  const clientId = process.env.REDDIT_CLIENT_ID?.trim();
  const clientSecret = process.env.REDDIT_CLIENT_SECRET?.trim();
  if (clientId && clientSecret) {
    try {
      const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
      const tokenRes = await fetchWithTimeout(
        "https://www.reddit.com/api/v1/access_token",
        {
          method: "POST",
          headers: {
            Authorization: `Basic ${basicAuth}`,
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "nodejs:com.aifounderradar.collector:v0.3",
          },
          body: "grant_type=client_credentials",
        },
        8000
      );
      if (tokenRes.ok) {
        const tokenData = (await tokenRes.json()) as { access_token?: string };
        if (tokenData.access_token) {
          const minCreatedUtc = Math.floor(Date.now() / 1000) - 7 * 24 * 3600;
          const oauthBuckets = await mapWithConcurrency(
            subreddits,
            4,
            async (sub): Promise<Array<RawFetchedItem & { rank: number }>> => {
              const subLower = sub.toLowerCase();
              const isPainSub = REDDIT_PAIN_SUBS.has(subLower);
              const subRes = await fetchWithTimeout(
                `https://oauth.reddit.com/r/${sub}/top?t=week&limit=${Math.max(18, perSub * 6)}`,
                {
                  headers: {
                    Authorization: `Bearer ${tokenData.access_token}`,
                    "User-Agent": "nodejs:com.aifounderradar.collector:v0.3",
                  },
                },
                8000
              ).catch(() => null);
              if (!subRes || !subRes.ok) return [];
              const listing = (await subRes.json()) as {
                data?: {
                  children?: Array<{
                    data: {
                      title: string;
                      selftext?: string;
                      permalink: string;
                      ups?: number;
                      num_comments?: number;
                      created_utc?: number;
                    };
                  }>;
                };
              };
              const children = listing.data?.children ?? [];
              addScannedCount(children.length);
              const bucket: Array<RawFetchedItem & { rank: number }> = [];
              for (const c of children) {
                const d = c.data;
                if (!d.title) continue;
                if (d.created_utc && d.created_utc < minCreatedUtc) continue;
                const url = `https://www.reddit.com${d.permalink}`;
                if (!isSafePublicHttpUrl(url) || excludeUrls?.has(url)) continue;
                const bodyText = d.selftext ? decodeXmlEntities(d.selftext) : "";
                const fullBlob = `${d.title} ${bodyText}`;
                if (REDDIT_JUNK_PATTERN.test(fullBlob)) continue;
                if (!passesSubredditRelevanceGate(subLower, d.title, fullBlob)) {
                  continue;
                }

                const ups = d.ups ?? 0;
                const cmts = d.num_comments ?? 0;
                const rank =
                  computeRedditSignalBoost(subLower, fullBlob) +
                  ups * 2.5 +
                  cmts * 1.2;

                bucket.push({
                  title: decodeXmlEntities(d.title),
                  summary: (bodyText || decodeXmlEntities(d.title)).slice(0, 500),
                  url,
                  sourcePlatform: "reddit",
                  sourceSublabel: `r/${sub}`,
                  rawMetric: isPainSub
                    ? `💬 ${cmts} 讨论 · ▲ ${ups}`
                    : `▲ ${ups} · 💬 ${cmts}`,
                  publishedAt: d.created_utc
                    ? new Date(d.created_utc * 1000).toISOString()
                    : new Date().toISOString(),
                  rank,
                });
              }
              bucket.sort((a, b) => b.rank - a.rank);
              return bucket.slice(0, perSub);
            }
          );
          const oauthMerged = mergeSubredditBuckets(oauthBuckets, maxTotal);
          if (oauthMerged.length > 0) return oauthMerged;
        }
      }
    } catch (err) {
      console.warn("[Collector] Reddit OAuth failed, switching to Arctic Shift:", err);
    }
  }

  // 轨道 2（默认主力）：免 Key 零配置 Arctic Shift 镜像 API
  // 统一采用 7 天 (168h) 窗口 + `sort=desc` 按最新发帖倒序拉取前 100 条：
  // - 既彻底避免高频版块按旧默认升序被截断在最早 100 条；
  // - 又能吸收 Arctic Shift 偶发 48–96h 的镜像索引延迟（已入库帖子由 30 日 `excludeUrls` 自动去重）。
  const nowSec = Math.floor(Date.now() / 1000);
  const ARCTIC_SHIFT_LOOKBACK_HOURS = 7 * 24;
  const arcticBuckets = await Promise.all(
    subreddits.map(async (sub): Promise<Array<RawFetchedItem & { rank: number }>> => {
      try {
        const subLower = sub.toLowerCase();
        const isPainSub = REDDIT_PAIN_SUBS.has(subLower);
        const afterSec = nowSec - ARCTIC_SHIFT_LOOKBACK_HOURS * 3600;
        const queryStr = `subreddit=${encodeURIComponent(
          sub
        )}&after=${afterSec}&sort=desc&limit=100`;
        const apiUrl = `https://arctic-shift.photon-reddit.com/api/posts/search?${queryStr}`;
        let res = await fetchWithTimeout(
          apiUrl,
          { redirect: "manual" },
          14000
        ).catch(() => null);
        // Fail fast or probe trailing-slash endpoint once when Arctic Shift nginx enters a 301 self-redirect loop
        if (res && res.status >= 300 && res.status < 400) {
          const loc = res.headers.get("location") ?? "";
          await res.body?.cancel().catch(() => undefined);
          const slashUrl = `https://arctic-shift.photon-reddit.com/api/posts/search/?${queryStr}`;
          const nextUrl =
            loc && loc !== apiUrl && isSafePublicHttpUrl(loc) ? loc : slashUrl;
          res = await fetchWithTimeout(
            nextUrl,
            { redirect: "manual" },
            10000
          ).catch(() => null);
        } else if (!res) {
          res = await fetchWithTimeout(
            apiUrl,
            { redirect: "manual" },
            12000
          ).catch(() => null);
        }
        if (!res || !res.ok) {
          await res?.body?.cancel().catch(() => undefined);
          return [];
        }

        const payload = (await res.json()) as {
          data?: Array<{
            id: string;
            title?: string;
            selftext?: string;
            permalink?: string;
            url?: string;
            score?: number;
            num_comments?: number;
            created_utc?: number;
            removed_by_category?: string | null;
          }>;
        };

        const rawPosts = payload.data ?? [];
        addScannedCount(rawPosts.length);

        const filtered = rawPosts
          .filter((p) => {
            if (!p.title || p.title.includes("[ Removed by Reddit ]")) return false;
            if (p.removed_by_category) return false;
            const body = (p.selftext ?? "").trim();
            if (!body || body === "[removed]" || body === "[deleted]") return false;
            if (body.length < 55 && (p.score ?? 0) < 3) return false;
            const blob = `${p.title} ${body}`;
            if (REDDIT_JUNK_PATTERN.test(blob)) return false;
            if (!passesSubredditRelevanceGate(subLower, p.title, blob)) {
              return false;
            }

            const fullUrl = p.permalink
              ? `https://www.reddit.com${p.permalink}`
              : p.url || "";
            if (!fullUrl || !isSafePublicHttpUrl(fullUrl) || excludeUrls?.has(fullUrl)) return false;
            return true;
          })
          .map((p) => {
            const text = `${p.title} ${p.selftext ?? ""}`;
            const signalBoost = computeRedditSignalBoost(subLower, text);
            const score = p.score ?? 1;
            const comments = p.num_comments ?? 0;
            return {
              post: p,
              rank: signalBoost + score * 2.5 + comments * 1.2,
            };
          })
          .sort((a, b) => b.rank - a.rank)
          .slice(0, perSub);

        return filtered.map(({ post, rank }) => {
          const fullUrl = post.permalink
            ? `https://www.reddit.com${post.permalink}`
            : post.url!;
          const score = post.score ?? 1;
          const comments = post.num_comments ?? 0;

          return {
            title: decodeXmlEntities(post.title!),
            summary: decodeXmlEntities(post.selftext ?? "").slice(0, 520),
            url: fullUrl,
            sourcePlatform: "reddit" as const,
            sourceSublabel: `r/${sub}`,
            rawMetric: isPainSub
              ? `💬 ${comments} 讨论 · ▲ ${score}`
              : `▲ ${score} · 💬 ${comments}`,
            publishedAt: post.created_utc
              ? new Date(post.created_utc * 1000).toISOString()
              : new Date().toISOString(),
            rank,
          };
        });
      } catch (err) {
        console.warn(`[Collector] Arctic Shift r/${sub} skipped:`, err);
        return [];
      }
    })
  );

  const results = mergeSubredditBuckets(arcticBuckets, maxTotal);

  // 轨道 2.5：当 Arctic Shift 发生 500 故障且未配 OAuth 时，低频回退官方公开 Atom RSS 订阅源
  // （严控并发=2，若上游返回 403/429 立即熔断停止后续请求，绝不触发重试风暴）
  if (results.length === 0) {
    let rssRateLimited = false;
    const rssSubs = subreddits.slice(0, 8);
    const rssBuckets = await mapWithConcurrency(
      rssSubs,
      2,
      async (sub): Promise<Array<RawFetchedItem & { rank: number }>> => {
        if (rssRateLimited) return [];
        try {
          const rssUrl = `https://www.reddit.com/r/${encodeURIComponent(sub)}/top/.rss?t=week&limit=15`;
          const rssRes = await fetchWithTimeout(
            rssUrl,
            {
              headers: {
                "User-Agent": "nodejs:com.aifounderradar.rss-reader:v0.4",
                Accept: "application/atom+xml, application/xml, text/xml;q=0.9",
              },
            },
            7000
          ).catch(() => null);
          if (!rssRes) return [];
          if (rssRes.status === 403 || rssRes.status === 429) {
            rssRateLimited = true;
            await rssRes.body?.cancel().catch(() => undefined);
            return [];
          }
          if (!rssRes.ok) {
            await rssRes.body?.cancel().catch(() => undefined);
            return [];
          }
          const xml = await rssRes.text();
          return parseRedditSubredditAtomRss(xml, sub, perSub, excludeUrls);
        } catch {
          return [];
        }
      }
    );
    const rssMerged = mergeSubredditBuckets(rssBuckets, maxTotal);
    if (rssMerged.length > 0) {
      return rssMerged;
    }
  }

  // 轨道 3：极端情况下所有 Reddit 通道均不可达，使用 HN Algolia Ask HN / SaaS 痛点帖兜底
  if (results.length === 0) {
    try {
      const algoliaRes = await fetchWithTimeout(
        "https://hn.algolia.com/api/v1/search_by_date?tags=(story,ask_hn)&query=SaaS%20OR%20MRR%20OR%20pricing%20OR%20alternative&hitsPerPage=4",
        {},
        8000
      );
      if (algoliaRes.ok) {
        const data = (await algoliaRes.json()) as {
          hits?: Array<{
            objectID: string;
            title: string;
            story_text?: string;
            url?: string;
            points?: number;
            num_comments?: number;
            created_at?: string;
          }>;
        };
        for (const hit of data.hits ?? []) {
          const url = hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`;
          if (!isSafePublicHttpUrl(url) || excludeUrls?.has(url)) continue;
          results.push({
            title: hit.title,
            summary: hit.story_text
              ? decodeXmlEntities(hit.story_text).slice(0, 450)
              : hit.title,
            url,
            sourcePlatform: "hackernews",
            sourceSublabel: hit.title.startsWith("Ask HN") ? "Ask HN 痛点" : "HN 创业讨论",
            rawMetric: `▲ ${hit.points ?? 0} · 💬 ${hit.num_comments ?? 0}`,
            publishedAt: hit.created_at || new Date().toISOString(),
          });
        }
      }
    } catch {
      // ignore
    }
  }

  return results;
}

/**
 * Parses Reddit's official public `/r/<sub>/top/.rss?t=week` Atom feed entries
 * using the exact same relevance, buyer-pain, and spam filters as OAuth & Arctic Shift.
 */
export function parseRedditSubredditAtomRss(
  xml: string,
  sub: string,
  perSub = 2,
  excludeUrls?: Set<string>
): Array<RawFetchedItem & { rank: number }> {
  if (!xml) return [];
  const subLower = sub.toLowerCase();
  const isPainSub = REDDIT_PAIN_SUBS.has(subLower);
  const entryBlocks = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)];
  addScannedCount(entryBlocks.length);

  const minCreatedMs = Date.now() - 8 * 24 * 3600 * 1000;
  const bucket: Array<RawFetchedItem & { rank: number }> = [];

  for (const match of entryBlocks) {
    const block = match[1] ?? "";
    const rawTitle = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
    const title = decodeXmlEntities(rawTitle).trim();
    if (!title || title.includes("[ Removed by Reddit ]")) continue;

    const rawLink =
      block.match(/<link[^>]+href=["']([^"']+)["']/i)?.[1]?.trim() ?? "";
    const url = rawLink.replace(/\/+$/, "");
    if (!url || !isSafePublicHttpUrl(url)) continue;
    if (excludeUrls?.has(url) || excludeUrls?.has(`${url}/`)) continue;

    const updatedRaw =
      block.match(/<(?:published|updated)>([^<]+)<\/(?:published|updated)>/i)?.[1]?.trim() ??
      "";
    const pubMs = updatedRaw ? Date.parse(updatedRaw) : NaN;
    if (Number.isFinite(pubMs) && pubMs < minCreatedMs) continue;

    const rawContent =
      block.match(/<content[^>]*>([\s\S]*?)<\/content>/i)?.[1] ?? "";
    const cleanBody = decodeXmlEntities(decodeXmlEntities(rawContent))
      .replace(/<[^>]+>/g, " ")
      .replace(/\bsubmitted\s+by\s+\/u\/[^\s]+[\s\S]*$/i, "")
      .replace(/\s+/g, " ")
      .trim();

    const fullBlob = `${title} ${cleanBody}`;
    if (REDDIT_JUNK_PATTERN.test(fullBlob)) continue;
    if (!passesSubredditRelevanceGate(subLower, title, fullBlob)) continue;

    const rank =
      computeRedditSignalBoost(subLower, fullBlob) +
      Math.min(18, Math.floor(cleanBody.length / 60));

    bucket.push({
      title,
      summary: (cleanBody.length >= 40 ? cleanBody : title).slice(0, 500),
      url,
      sourcePlatform: "reddit",
      sourceSublabel: `r/${sub}`,
      rawMetric: isPainSub ? `r/${sub} 痛点精选` : `r/${sub} 热门讨论`,
      publishedAt: Number.isFinite(pubMs)
        ? new Date(pubMs).toISOString()
        : new Date().toISOString(),
      rank,
    });
  }

  bucket.sort((a, b) => b.rank - a.rank);
  return bucket.slice(0, perSub);
}
