import { isIP } from "node:net";
import { fetchViaJinaMarkdown } from "@/lib/collectors/jina";
import { truncateAtWordBoundary } from "@/lib/utils";
import type { SignalMetaFields, SourcePlatform } from "@/types/signal";

export interface GitHubStats {
  totalStars: number;
  starsDelta: number;
  deltaKind: "today" | "per_day";
}

export interface RawFetchedItem {
  title: string;
  summary: string;
  url: string;
  sourcePlatform: SourcePlatform;
  sourceSublabel: string;
  rawMetric: string;
  publishedAt: string;
  githubStats?: GitHubStats;
  launchMeta?: SignalMetaFields;
}

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

let scannedRawCandidates = 0;

export function resetScannedCandidatesCount(): void {
  scannedRawCandidates = 0;
}

export function getScannedCandidatesCount(): number {
  return scannedRawCandidates;
}

export function addScannedCountFromExternal(n: number): void {
  if (n > 0) scannedRawCandidates += n;
}

function addScannedCount(n: number): void {
  if (n > 0) scannedRawCandidates += n;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 12000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      headers: {
        "User-Agent": USER_AGENT,
        ...init.headers,
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&#x2F;/gi, "/")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isPrivateOrReservedIpv4Octets(a: number, b: number): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.replace(/^\[|\]$/g, "").toLowerCase();

  // WHATWG URL 会将 ::ffff:127.0.0.1 规范化为十六进制 ::ffff:7f00:1
  const mappedHexMatch = normalized.match(
    /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i
  );
  if (mappedHexMatch) {
    const hi = Number.parseInt(mappedHexMatch[1], 16);
    const a = (hi >> 8) & 0xff;
    const b = hi & 0xff;
    return isPrivateOrReservedIpv4Octets(a, b);
  }

  const mappedDottedMatch = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  const candidate = mappedDottedMatch ? mappedDottedMatch[1] : normalized;

  const version = isIP(candidate);
  if (version === 4) {
    const [a, b] = candidate.split(".").map(Number);
    return isPrivateOrReservedIpv4Octets(a, b);
  }

  if (version === 6) {
    if (candidate === "::" || candidate === "::1") return true;
    if (candidate.startsWith("::ffff:")) return true;
    if (/^f[cd]/i.test(candidate)) return true; // fc00::/7 Unique Local
    if (/^fe[89ab]/i.test(candidate)) return true; // fe80::/10 Link-Local
    if (/^ff/i.test(candidate)) return true; // Multicast
    return false;
  }

  return false;
}

export function isSafePublicHttpUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    const host = parsed.hostname
      .replace(/^\[|\]$/g, "")
      .replace(/\.$/, "")
      .toLowerCase();
    if (!host) return false;
    if (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host === "metadata.google.internal" ||
      host === "metadata"
    ) {
      return false;
    }
    if (isPrivateOrReservedIp(host)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function readHtmlSnippetLimited(
  res: Response,
  maxBytes = 48_000,
  stopAtHead = true
): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let totalBytes = 0;
  let html = "";

  try {
    while (totalBytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - totalBytes;
      const chunk = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      totalBytes += chunk.byteLength;
      html += decoder.decode(chunk, { stream: totalBytes < maxBytes });
      if (stopAtHead && /<\s*\/\s*head\s*>/i.test(html)) {
        break;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }

  return html;
}

async function fetchPageMetaSnippet(
  url: string,
  timeoutMs = 3500
): Promise<{ title?: string; description?: string }> {
  try {
    let currentUrl = url;
    let res: Response | null = null;

    // 手动校验最多 3 跳重定向目标，防止 302 跳转至 127.0.0.1 / 169.254.169.254 触发 SSRF
    for (let hop = 0; hop <= 3; hop++) {
      if (!isSafePublicHttpUrl(currentUrl)) return {};
      res = await fetchWithTimeout(
        currentUrl,
        {
          headers: { Accept: "text/html,application/xhtml+xml" },
          redirect: "manual",
        },
        timeoutMs
      );

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        await res.body?.cancel().catch(() => undefined);
        if (!location || hop === 3) return {};
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }
      break;
    }

    if (!res || !res.ok) return {};
    const contentType = res.headers.get("content-type")?.toLowerCase() ?? "";
    if (
      contentType &&
      !contentType.includes("text/html") &&
      !contentType.includes("application/xhtml+xml")
    ) {
      await res.body?.cancel().catch(() => undefined);
      return {};
    }

    const html = await readHtmlSnippetLimited(res, 48_000);
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const descMatch =
      html.match(
        /<meta[^>]+(?:name|property)=["'](?:description|og:description|twitter:description)["'][^>]+content=["']([^"']+)["']/i
      ) ??
      html.match(
        /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["'](?:description|og:description|twitter:description)["']/i
      );

    return {
      title: titleMatch ? decodeXmlEntities(titleMatch[1]) : undefined,
      description: descMatch ? decodeXmlEntities(descMatch[1]) : undefined,
    };
  } catch {
    return {};
  }
}

// ============================================================================
// 1. Show HN（深化去噪：热度增速筛选 + 剔除纯玩具 Demo + 补全作者首评/落地页摘要）
// ============================================================================
const HN_TOY_PATTERN =
  /\b(game|gaming|arcade|racing|chess|wordle|puzzle|retro|80s|ps1|gameboy|emulator|nes|shader|raytracer|fractal|compiler|kernel|without a runtime|proof|riemann|lean4|coq|ascii|quine|dotfiles|advent of code|font|synthesizer|drum machine|blog\s+engine|static\s+site\s+generator|color\s+palette|pomodoro|weather\s+app|markdown\s+previewer|weekend\s+project)\b/i;

const HN_HARD_MONETIZATION_OVERRIDE =
  /\b(saas|pricing|stripe|customer|customers|b2b|mrr|arr|revenue|invoice|billing|crm|subscription|paywall)\b/i;

const HN_COMMERCIAL_PATTERN =
  /\b(saas|pricing|stripe|customer|b2b|api|sdk|cli|agent|workflow|automation|analytics|crm|monitor|deploy|postgres|database|scraping|email|marketing|seo|invoice|billing|pdf|editor|studio|workspace|mac|ios|chrome extension|copilot|assistant|webhook|auth)\b/i;

export async function fetchHackerNewsShowHN(
  limit = 10,
  excludeUrls?: Set<string>
): Promise<RawFetchedItem[]> {
  try {
    const sinceSec = Math.floor(Date.now() / 1000) - 72 * 3600;
    const algoliaUrl = `https://hn.algolia.com/api/v1/search?tags=show_hn&numericFilters=created_at_i>${sinceSec},points>=5&hitsPerPage=60`;
    const res = await fetchWithTimeout(algoliaUrl, {}, 10000);

    if (res.ok) {
      const data = (await res.json()) as {
        hits?: Array<{
          objectID: string;
          author?: string;
          title: string;
          story_text?: string;
          url?: string;
          points?: number;
          num_comments?: number;
          children?: number[];
          created_at?: string;
          created_at_i?: number;
        }>;
      };

      const rawHits = data.hits ?? [];
      addScannedCount(rawHits.length);

      const scored = rawHits
        .filter((h) => {
          if (!h.title) return false;
          const targetUrl = h.url || `https://news.ycombinator.com/item?id=${h.objectID}`;
          if (!isSafePublicHttpUrl(targetUrl)) return false;
          if (excludeUrls?.has(targetUrl)) return false;

          const textBlob = `${h.title} ${h.story_text ?? ""} ${h.url ?? ""}`;
          const isToy = HN_TOY_PATTERN.test(textBlob);
          if (isToy && !HN_HARD_MONETIZATION_OVERRIDE.test(textBlob)) return false;
          return true;
        })
        .map((h) => {
          const textBlob = `${h.title} ${h.story_text ?? ""} ${h.url ?? ""}`;
          const uniqueCommercialTerms = new Set(
            (textBlob.match(new RegExp(HN_COMMERCIAL_PATTERN.source, "gi")) ?? []).map(
              (m) => m.toLowerCase()
            )
          );
          const commercialBonus = Math.min(4, uniqueCommercialTerms.size) * 5;
          const hardMonetizationBonus = HN_HARD_MONETIZATION_OVERRIDE.test(
            textBlob
          )
            ? 14
            : 0;
          const isCustomDomain =
            Boolean(h.url) &&
            !/github\.com|gitlab\.com|gist\.github|youtube\.com|arxiv\.org/i.test(h.url!);
          const ageHours = Math.max(
            2,
            (Date.now() / 1000 - (h.created_at_i ?? sinceSec)) / 3600
          );
          const pts = h.points ?? 0;
          const cmts = h.num_comments ?? 0;
          const engagement = pts + cmts * 1.4;
          const velocity = engagement / Math.pow(ageHours, 0.55);
          const rankScore =
            velocity * 5 +
            Math.log2(1 + engagement) * 12 +
            commercialBonus +
            hardMonetizationBonus +
            (isCustomDomain ? 8 : 0);

          return { hit: h, rankScore };
        })
        .sort((a, b) => b.rankScore - a.rankScore)
        .slice(0, limit);

      const enriched = await mapWithConcurrency(
        scored,
        5,
        async ({ hit }) => {
          const hnThreadUrl = `https://news.ycombinator.com/item?id=${hit.objectID}`;
          const targetUrl = hit.url || hnThreadUrl;
          const externalProductUrl =
            hit.url &&
            isSafePublicHttpUrl(hit.url) &&
            !/news\.ycombinator\.com/i.test(hit.url)
              ? hit.url
              : undefined;
          let bodyText = hit.story_text ? decodeXmlEntities(hit.story_text) : "";

          // 若外链帖缺少正文，自动并发提取作者首评自述 + 产品官网 meta description
          if (bodyText.length < 80) {
            const topCommentIds = (hit.children ?? []).slice(0, 3);
            const [commentTexts, pageMeta] = await Promise.all([
              Promise.all(
                topCommentIds.map(async (cid) => {
                  try {
                    const cRes = await fetchWithTimeout(
                      `https://hacker-news.firebaseio.com/v0/item/${cid}.json`,
                      {},
                      2500
                    );
                    if (!cRes.ok) return "";
                    const cJson = (await cRes.json()) as {
                      by?: string;
                      text?: string;
                    };
                    if (cJson?.text && (!hit.author || cJson.by === hit.author)) {
                      return decodeXmlEntities(cJson.text);
                    }
                    return "";
                  } catch {
                    return "";
                  }
                })
              ),
              hit.url
                ? fetchPageMetaSnippet(hit.url, 3000)
                : Promise.resolve<{ title?: string; description?: string }>({}),
            ]);

            const authorPitch = commentTexts.find((t) => t.length > 30) ?? "";
            const metaDesc = pageMeta.description ?? "";
            bodyText = [metaDesc, authorPitch, bodyText]
              .filter(Boolean)
              .join(" | ")
              .trim();
          }

          return {
            title: hit.title,
            summary: (bodyText || hit.title).slice(0, 520),
            url: targetUrl,
            sourcePlatform: "hackernews" as const,
            sourceSublabel: "Show HN",
            rawMetric: `▲ ${hit.points ?? 0} HN · 💬 ${hit.num_comments ?? 0}`,
            publishedAt: hit.created_at || new Date().toISOString(),
            launchMeta: {
              ...(externalProductUrl ? { productUrl: externalProductUrl } : {}),
              discussionUrl: hnThreadUrl,
            },
          };
        }
      );

      if (enriched.length > 0) return enriched;
    }

    // 兜底：Firebase 官方 Show HN 接口
    const idsRes = await fetchWithTimeout(
      "https://hacker-news.firebaseio.com/v0/showstories.json",
      {},
      8000
    );
    if (!idsRes.ok) return [];
    const ids = (await idsRes.json()) as number[];
    const fallbackCap = Math.min(32, Math.max(24, limit * 3));
    addScannedCount(Math.min(ids.length, fallbackCap));

    const stories = await mapWithConcurrency(
      ids.slice(0, fallbackCap),
      6,
      async (id) => {
        const sRes = await fetchWithTimeout(
          `https://hacker-news.firebaseio.com/v0/item/${id}.json`,
          {},
          4000
        );
        if (!sRes.ok) return null;
        return (await sRes.json()) as {
          id: number;
          title?: string;
          text?: string;
          url?: string;
          score?: number;
          descendants?: number;
          time?: number;
        };
      }
    );

    return stories
      .filter((s): s is NonNullable<typeof s> => {
        if (!s || !s.title || (s.score ?? 0) < 3) return false;
        const url = s.url || `https://news.ycombinator.com/item?id=${s.id}`;
        if (!isSafePublicHttpUrl(url)) return false;
        if (excludeUrls?.has(url)) return false;
        return !HN_TOY_PATTERN.test(s.title) || HN_COMMERCIAL_PATTERN.test(s.title);
      })
      .sort(
        (a, b) =>
          (b.score ?? 0) +
          (b.descendants ?? 0) * 1.4 -
          ((a.score ?? 0) + (a.descendants ?? 0) * 1.4)
      )
      .slice(0, limit)
      .map((s) => {
        const hnThreadUrl = `https://news.ycombinator.com/item?id=${s.id}`;
        const externalUrl =
          s.url &&
          isSafePublicHttpUrl(s.url) &&
          !/news\.ycombinator\.com/i.test(s.url)
            ? s.url
            : undefined;
        return {
          title: s.title!,
          summary: s.text ? decodeXmlEntities(s.text).slice(0, 450) : s.title!,
          url: s.url || hnThreadUrl,
          sourcePlatform: "hackernews" as const,
          sourceSublabel: "Show HN",
          rawMetric: `▲ ${s.score ?? 0} HN · 💬 ${s.descendants ?? 0}`,
          publishedAt: s.time
            ? new Date(s.time * 1000).toISOString()
            : new Date().toISOString(),
          launchMeta: {
            ...(externalUrl ? { productUrl: externalUrl } : {}),
            discussionUrl: hnThreadUrl,
          },
        };
      });
  } catch (err) {
    console.warn("[Collector] Hacker News Show HN skipped:", err);
    return [];
  }
}

// ============================================================================
// 1b. Ask HN 独立高优痛点流（技术决策者求购、高价 SaaS 吐槽与自建平替需求）
// ============================================================================
const ASK_HN_NOISE_PATTERN =
  /\b(who\s+is\s+hiring|wants\s+to\s+be\s+hired|freelancer\?\s+seeking|career\s+advice|burnout|layoff|laid\s+off|take-home|job\s+offer|recruiter|salary|compensation|equity|employer|coworker|visa|h1b|interview\s+prep|leetcode|phd|ergonomic\s+chair|standing\s+desk|favorite\s+books?|book\s+recommendations?|politics|geopolitics|tariff|pirat\w*|piracy|rig|rigs|motherboard|ram\s+upgrade|used\s+server)\b/i;

const ASK_HN_SOFTWARE_DOMAIN_PATTERN =
  /\b(saas|software|tool|tools|devtool\w*|app|apps|plugin|extension|service|platform|api|sdk|cli|hosting|cloud|deploy\w*|docker|kubernetes|database|postgres|auth|billing|stripe|payment\w*|subscription\w*|pricing|analytics|monitoring|logging|crm|erp|email|newsletter|seo|marketing|distribution|scraping|browser|ai|llm|mcp|rag|agent|agents|coding|ide|workflow|automate|automation|b2b|startup|founder|indie|bootstrap\w*|open[\s-]source|self[\s-]host\w*|invoice|bookkeeping|compliance|security|vendor|customer\w*|agency|ecommerce|shopify|slack|github|notion|spreadsheet|excel|pdf|voice|video|search)\b/i;

const ASK_HN_PAIN_INTENT_PATTERN =
  /\b(alternative|replace\w*|migrating|switched\s+from|overpriced|expensive|paying\s+for|happily\s+paying|worth\s+paying|willing\s+to\s+pay|internal\s+tool|pain\s+point|frustrat\w*|hate\s+using|wish\s+existed|missing\s+tool|looking\s+for|recommend\w*|suggest\w*|struggl\w*|tedious|manual(?:ly)?|broken|bottleneck|monetiz\w*|pricing|first\s+\d*\s*(?:paying\s+)?customers?|what\s+(?:software|saas|tool|tools|app|service|crm|platform|stack|are\s+you\s+using|do\s+you\s+use)\b|which\s+(?:software|saas|tool|tools|app|service|platform|provider)s?\b|best\s+(?:software|saas|tool|app|alternative|stack|way\s+to)|how\s+(?:do|are|did)\s+you\s+(?:handle|handling|manage|managing|automate|automating|build|building|sell|market|monetize|price|host|deploy|track|get\s+customers))\b/i;

const ASK_HN_HIGH_INTENT_BOOST_PATTERN =
  /\b(paying\s+for|happily\s+paying|worth\s+paying|willing\s+to\s+pay|overpriced|too\s+expensive|alternative\s+to|replace\w*|internal\s+tool|wish\s+existed|hate\s+using|frustrat\w+|pain\s+point|switched\s+from|migrating\s+away|monetiz\w*|first\s+\d*\s*(?:paying\s+)?customers?)\b/i;

export async function fetchHackerNewsAskHN(
  limit = 4,
  excludeUrls?: Set<string>
): Promise<RawFetchedItem[]> {
  try {
    const sinceSec = Math.floor(Date.now() / 1000) - 120 * 3600;
    const algoliaUrl = `https://hn.algolia.com/api/v1/search?tags=ask_hn&numericFilters=created_at_i>${sinceSec},points>=3,num_comments>=2&hitsPerPage=100`;
    const res = await fetchWithTimeout(algoliaUrl, {}, 10000);

    if (res.ok) {
      const data = (await res.json()) as {
        hits?: Array<{
          objectID: string;
          title: string;
          story_text?: string;
          points?: number;
          num_comments?: number;
          children?: number[];
          created_at?: string;
          created_at_i?: number;
        }>;
      };

      const rawHits = data.hits ?? [];
      addScannedCount(rawHits.length);

      const scored = rawHits
        .filter((h) => {
          if (!h.title || !/^Ask HN:/i.test(h.title.trim())) return false;
          const hnThreadUrl = `https://news.ycombinator.com/item?id=${h.objectID}`;
          if (excludeUrls?.has(hnThreadUrl)) return false;

          const blob = `${h.title} ${h.story_text ?? ""}`;
          if (ASK_HN_NOISE_PATTERN.test(blob)) return false;
          return (
            ASK_HN_SOFTWARE_DOMAIN_PATTERN.test(blob) &&
            ASK_HN_PAIN_INTENT_PATTERN.test(blob)
          );
        })
        .map((h) => {
          const blob = `${h.title} ${h.story_text ?? ""}`;
          const highIntentMatches =
            blob.match(new RegExp(ASK_HN_HIGH_INTENT_BOOST_PATTERN.source, "gi"))
              ?.length ?? 0;
          const pts = h.points ?? 0;
          const cmts = h.num_comments ?? 0;
          const ageHours = Math.max(
            2,
            (Date.now() / 1000 - (h.created_at_i ?? sinceSec)) / 3600
          );
          const velocity = (pts * 1.1 + cmts * 1.8) / Math.pow(ageHours, 0.5);
          return {
            hit: h,
            rankScore: velocity * 3.5 + highIntentMatches * 14,
          };
        })
        .sort((a, b) => b.rankScore - a.rankScore)
        .slice(0, limit);

      const enriched = await mapWithConcurrency(
        scored,
        4,
        async ({ hit }) => {
          const hnThreadUrl = `https://news.ycombinator.com/item?id=${hit.objectID}`;
          const questionBody = hit.story_text
            ? decodeXmlEntities(hit.story_text)
            : "";

          // 并发拉取高赞前排评论，将真实从业者吐槽的竞品名与付费意愿注入摘要供 LLM 提炼
          const topCommentIds = (hit.children ?? []).slice(0, 3);
          const commentSnippets = await Promise.all(
            topCommentIds.map(async (cid) => {
              try {
                const cRes = await fetchWithTimeout(
                  `https://hacker-news.firebaseio.com/v0/item/${cid}.json`,
                  {},
                  2500
                );
                if (!cRes.ok) return "";
                const cJson = (await cRes.json()) as {
                  text?: string;
                  dead?: boolean;
                  deleted?: boolean;
                };
                if (!cJson?.text || cJson.dead || cJson.deleted) return "";
                return decodeXmlEntities(cJson.text).slice(0, 180);
              } catch {
                return "";
              }
            })
          );

          const validAnswers = commentSnippets.filter((t) => t.length > 25);
          const combinedSummary = [
            questionBody || hit.title,
            validAnswers.length > 0
              ? `Top Practitioner Answers: ${validAnswers.join(" // ")}`
              : "",
          ]
            .filter(Boolean)
            .join(" | ")
            .slice(0, 560);

          const pts = hit.points ?? 0;
          const cmts = hit.num_comments ?? 0;

          return {
            title: hit.title,
            summary: combinedSummary,
            url: hnThreadUrl,
            sourcePlatform: "hackernews" as const,
            sourceSublabel: "Ask HN 痛点",
            rawMetric: `💬 ${cmts} 痛点讨论 · ▲ ${pts}`,
            publishedAt: hit.created_at || new Date().toISOString(),
            launchMeta: {
              discussionUrl: hnThreadUrl,
            },
          };
        }
      );

      if (enriched.length > 0) return enriched;
    }

    // 兜底：Firebase 官方 askstories 接口
    const idsRes = await fetchWithTimeout(
      "https://hacker-news.firebaseio.com/v0/askstories.json",
      {},
      8000
    );
    if (!idsRes.ok) return [];
    const ids = (await idsRes.json()) as number[];
    const fallbackCap = Math.min(36, Math.max(24, limit * 6));
    addScannedCount(Math.min(ids.length, fallbackCap));

    const stories = await mapWithConcurrency(
      ids.slice(0, fallbackCap),
      6,
      async (id) => {
        const sRes = await fetchWithTimeout(
          `https://hacker-news.firebaseio.com/v0/item/${id}.json`,
          {},
          4000
        );
        if (!sRes.ok) return null;
        return (await sRes.json()) as {
          id: number;
          title?: string;
          text?: string;
          score?: number;
          descendants?: number;
          time?: number;
        };
      }
    );

    return stories
      .filter((s): s is NonNullable<typeof s> => {
        if (
          !s ||
          !s.title ||
          !/^Ask HN:/i.test(s.title.trim()) ||
          (s.score ?? 0) < 3 ||
          (s.descendants ?? 0) < 2
        ) {
          return false;
        }
        const hnThreadUrl = `https://news.ycombinator.com/item?id=${s.id}`;
        if (excludeUrls?.has(hnThreadUrl)) return false;
        const blob = `${s.title} ${s.text ?? ""}`;
        if (ASK_HN_NOISE_PATTERN.test(blob)) return false;
        return (
          ASK_HN_SOFTWARE_DOMAIN_PATTERN.test(blob) &&
          ASK_HN_PAIN_INTENT_PATTERN.test(blob)
        );
      })
      .sort(
        (a, b) =>
          (b.score ?? 0) * 1.1 +
          (b.descendants ?? 0) * 1.8 -
          ((a.score ?? 0) * 1.1 + (a.descendants ?? 0) * 1.8)
      )
      .slice(0, limit)
      .map((s) => {
        const hnThreadUrl = `https://news.ycombinator.com/item?id=${s.id}`;
        return {
          title: s.title!,
          summary: s.text ? decodeXmlEntities(s.text).slice(0, 480) : s.title!,
          url: hnThreadUrl,
          sourcePlatform: "hackernews" as const,
          sourceSublabel: "Ask HN 痛点",
          rawMetric: `💬 ${s.descendants ?? 0} 痛点讨论 · ▲ ${s.score ?? 0}`,
          publishedAt: s.time
            ? new Date(s.time * 1000).toISOString()
            : new Date().toISOString(),
          launchMeta: {
            discussionUrl: hnThreadUrl,
          },
        };
      });
  } catch (err) {
    console.warn("[Collector] Hacker News Ask HN skipped:", err);
    return [];
  }
}

// ============================================================================
// 2. Product Hunt 每日新品流（Top 15 实榜 + 官方 301 直达官网富化）
// ============================================================================
const PH_HOST_RE = /(?:^|\.)producthunt\.com$|^ph-files\.imgix\.net$/i;
const PH_REDIRECT_LINK_RE =
  /https?:\/\/(?:www\.)?producthunt\.com\/r\/p\/\d+[^"'\s<>]*/i;
const PH_DISCUSSION_FOOTER_RE =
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
const PH_NON_COMMERCIAL_TOY_PATTERN =
  /\b(wallpaper|wallpapers|icon\s+pack|sticker\s+pack|meme\s+generator|soundboard|screensaver|cursor\s+pack|coloring\s+book|horoscope|tarot|prank|flappy|wordle\s+clone|minesweeper)\b/i;
const PH_COMMERCIAL_SIGNAL_PATTERN =
  /\b(saas|b2b|pricing|stripe|revenue|mrr|arr|enterprise|api|sdk|crm|erp|invoice|billing|accounting|bookkeeping|analytics|automation|workflow|agent|copilot|shopify|ecommerce|sales|lead|outreach|support|helpdesk|compliance|security|audit|seo|ads|conversion|paywall|subscription)\b/i;

function decodeXmlLayer(str: string): string {
  const trimmed = str.trim();
  if (/^<!\[CDATA\[[\s\S]*\]\]>$/.test(trimmed)) {
    return trimmed.slice(9, -3);
  }
  return trimmed
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

function decodeHtmlEntitiesOnce(str: string): string {
  const namedMap: Record<string, string> = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
    mdash: "—",
    ndash: "–",
    rsquo: "’",
    lsquo: "‘",
    rdquo: "”",
    ldquo: "“",
  };
  return str.replace(
    /&(amp|lt|gt|quot|apos|nbsp|mdash|ndash|rsquo|lsquo|rdquo|ldquo|#\d+|#x[0-9a-f]+);/gi,
    (full, entity: string) => {
      const lower = entity.toLowerCase();
      if (lower in namedMap) {
        return namedMap[lower];
      }
      if (lower.startsWith("#x")) {
        const code = Number.parseInt(lower.slice(2), 16);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
      }
      if (lower.startsWith("#")) {
        const code = Number.parseInt(lower.slice(1), 10);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
      }
      return full;
    }
  );
}

function stripHtmlAndDecode(html: string): string {
  const stripped = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  return decodeHtmlEntitiesOnce(stripped).replace(/\s+/g, " ").trim();
}

function stripTrackingParams(rawUrl: string): string {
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

function isProductHuntHost(hostname: string): boolean {
  return PH_HOST_RE.test(hostname.trim().toLowerCase());
}

function cleanProductHuntOfficialUrl(rawUrl: string): string | undefined {
  if (!isSafePublicHttpUrl(rawUrl)) return undefined;
  try {
    const u = new URL(rawUrl.trim());
    if (isProductHuntHost(u.hostname)) return undefined;
    return stripTrackingParams(u.toString());
  } catch {
    return undefined;
  }
}

function isUrlInExcludeSet(url: string, excludeUrls?: Set<string>): boolean {
  if (!excludeUrls || excludeUrls.size === 0) return false;
  if (excludeUrls.has(url)) return true;
  const noSlash = url.replace(/\/+$/, "");
  return excludeUrls.has(noSlash) || excludeUrls.has(`${noSlash}/`);
}

async function resolveProductHuntOfficialUrl(
  redirectUrl: string,
  timeoutMs = 4000
): Promise<string | undefined> {
  if (!isSafePublicHttpUrl(redirectUrl)) return undefined;
  try {
    const initial = new URL(redirectUrl.trim());
    if (!/(?:^|\.)producthunt\.com$/i.test(initial.hostname)) return undefined;
    if (!initial.pathname.startsWith("/r/")) return undefined;
  } catch {
    return undefined;
  }

  try {
    let currentUrl = redirectUrl.trim();
    for (let hop = 0; hop <= 3; hop++) {
      if (!isSafePublicHttpUrl(currentUrl)) return undefined;

      let res = await fetchWithTimeout(
        currentUrl,
        { method: "HEAD", redirect: "manual" },
        timeoutMs
      );
      await res.body?.cancel().catch(() => undefined);

      if (
        res.status === 405 ||
        res.status === 501 ||
        (res.status >= 300 && res.status < 400 && !res.headers.get("location"))
      ) {
        res = await fetchWithTimeout(
          currentUrl,
          { method: "GET", redirect: "manual" },
          timeoutMs
        );
        await res.body?.cancel().catch(() => undefined);
      }

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location || hop === 3) return undefined;
        const nextUrl = new URL(location, currentUrl).toString();
        if (!isSafePublicHttpUrl(nextUrl)) return undefined;
        const nextHost = new URL(nextUrl).hostname;
        if (!isProductHuntHost(nextHost)) {
          return cleanProductHuntOfficialUrl(nextUrl);
        }
        currentUrl = nextUrl;
        continue;
      }

      return undefined;
    }
  } catch {
    return undefined;
  }

  return undefined;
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

async function fetchHtmlBounded(
  url: string,
  maxBytes: number,
  maxHops: number,
  timeoutMs: number
): Promise<{ finalUrl: string; html: string } | null> {
  try {
    let currentUrl = url;
    let res: Response | null = null;

    for (let hop = 0; hop <= maxHops; hop++) {
      if (!isSafePublicHttpUrl(currentUrl)) return null;
      res = await fetchWithTimeout(
        currentUrl,
        {
          headers: { Accept: "text/html,application/xhtml+xml" },
          redirect: "manual",
        },
        timeoutMs
      );

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        await res.body?.cancel().catch(() => undefined);
        if (!location || hop === maxHops) return null;
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }
      break;
    }

    if (!res || !res.ok) {
      await res?.body?.cancel().catch(() => undefined);
      return null;
    }

    const contentType = res.headers.get("content-type")?.toLowerCase() ?? "";
    if (
      contentType &&
      !contentType.includes("text/html") &&
      !contentType.includes("application/xhtml+xml")
    ) {
      await res.body?.cancel().catch(() => undefined);
      return null;
    }

    const html = await readHtmlSnippetLimited(res, maxBytes, false);
    if (!html) return null;
    return { finalUrl: currentUrl, html };
  } catch {
    return null;
  }
}

async function fetchOfficialSiteEnrichment(
  productUrl: string,
  timeoutMs = 4500
): Promise<Partial<OfficialSiteSignals>> {
  const home = await fetchHtmlBounded(productUrl, 140_000, 3, timeoutMs);
  if (!home) return {};

  const signals = extractOfficialSiteSignals(home.html, home.finalUrl);
  if (!signals.hasExplicitCurrencyPricing && signals.pricingPageUrl) {
    const pricingPage = await fetchHtmlBounded(
      signals.pricingPageUrl,
      110_000,
      2,
      3000
    );
    if (pricingPage) {
      const pricingSignals = extractOfficialSiteSignals(
        pricingPage.html,
        pricingPage.finalUrl
      );
      if (pricingSignals.jsonLdOffers && !signals.jsonLdOffers) {
        signals.jsonLdOffers = pricingSignals.jsonLdOffers;
      }
      if (pricingSignals.hasExplicitCurrencyPricing) {
        signals.pricingCues = pricingSignals.pricingCues;
        signals.hasExplicitCurrencyPricing = true;
      } else if (signals.pricingCues.length === 0) {
        signals.pricingCues = pricingSignals.pricingCues;
      }
    }
  }

  return signals;
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function runWorker() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

function appendUniqueSegment(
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

export async function fetchProductHuntFeed(
  limit = 15,
  excludeUrls?: Set<string>,
  options?: {
    topRankWindow?: number;
    enrichOfficialSite?: boolean;
    prioritizeCommercial?: boolean;
  }
): Promise<RawFetchedItem[]> {
  try {
    const res = await fetchWithTimeout("https://www.producthunt.com/feed", {}, 10000);
    if (!res.ok) return [];
    const xml = await res.text();
    const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) ?? [];
    addScannedCount(entries.length);

    const rankWindow = Math.max(limit, options?.topRankWindow ?? 15);
    const boundedCount = Math.min(entries.length, rankWindow);

    interface ParsedPhCandidate {
      rank: number;
      title: string;
      tagline: string;
      phUrl: string;
      redirectUrl?: string;
      author?: string;
      publishedAt: string;
    }

    const candidates: ParsedPhCandidate[] = [];
    for (let idx = 0; idx < boundedCount; idx++) {
      const entry = entries[idx];
      const titleMatch = entry.match(/<title>([\s\S]*?)<\/title>/);
      const contentMatch = entry.match(/<content[^>]*>([\s\S]*?)<\/content>/);
      const linkMatch = entry.match(/<link[^>]*href="([^"]+)"/);
      const publishedMatch = entry.match(/<published>([\s\S]*?)<\/published>/);
      const updatedMatch = entry.match(/<updated>([\s\S]*?)<\/updated>/);
      const authorMatch = entry.match(
        /<author>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/
      );

      const rawLink = linkMatch ? decodeHtmlEntitiesOnce(linkMatch[1].trim()) : "";
      if (!rawLink || !isSafePublicHttpUrl(rawLink)) continue;
      const phUrl = stripTrackingParams(rawLink);
      if (isUrlInExcludeSet(rawLink, excludeUrls) || isUrlInExcludeSet(phUrl, excludeUrls)) {
        continue;
      }

      const decodedContent = contentMatch ? decodeXmlLayer(contentMatch[1]) : "";
      const redirectMatch = decodedContent.match(PH_REDIRECT_LINK_RE);
      const redirectUrl = redirectMatch
        ? decodeHtmlEntitiesOnce(redirectMatch[0])
        : undefined;
      const tagline = stripHtmlAndDecode(
        decodedContent.replace(PH_DISCUSSION_FOOTER_RE, "")
      );

      const pubTs = publishedMatch ? Date.parse(publishedMatch[1].trim()) : NaN;
      const updTs = updatedMatch ? Date.parse(updatedMatch[1].trim()) : NaN;
      const chosenTs =
        Number.isFinite(updTs) && (!Number.isFinite(pubTs) || updTs >= pubTs)
          ? updTs
          : Number.isFinite(pubTs)
            ? pubTs
            : Date.now();

      candidates.push({
        rank: idx + 1,
        title: titleMatch
          ? stripHtmlAndDecode(decodeXmlLayer(titleMatch[1])) || "Product Hunt Launch"
          : "Product Hunt Launch",
        tagline,
        phUrl,
        redirectUrl,
        author: authorMatch?.[1]
          ? stripHtmlAndDecode(decodeXmlLayer(authorMatch[1]))
          : undefined,
        publishedAt: new Date(chosenTs).toISOString(),
      });
    }

    const shouldEnrich = options?.enrichOfficialSite !== false;
    const prioritizeCommercial = Boolean(options?.prioritizeCommercial);
    interface EnrichedPhEntry {
      item: RawFetchedItem;
      rank: number;
      commercialScore: number;
      isPureToy: boolean;
    }

    const resolvedItems = await mapWithConcurrency(
      candidates,
      5,
      async (cand): Promise<EnrichedPhEntry | null> => {
        let officialUrl: string | undefined;
        let site: Partial<OfficialSiteSignals> = {};

        if (shouldEnrich && cand.redirectUrl) {
          officialUrl = await resolveProductHuntOfficialUrl(cand.redirectUrl);
          if (officialUrl && isUrlInExcludeSet(officialUrl, excludeUrls)) {
            return null;
          }
          if (officialUrl) {
            site = await fetchOfficialSiteEnrichment(officialUrl);
          }
        }

        const summaryParts: string[] = [];
        if (cand.tagline) {
          summaryParts.push(cand.tagline);
        }

        const siteOverview = [site.title, site.metaDescription ?? site.jsonLdDescription]
          .filter(Boolean)
          .join(" — ");
        if (siteOverview) {
          appendUniqueSegment(summaryParts, "Official Site", siteOverview);
        }
        if (site.heroHeading) {
          appendUniqueSegment(summaryParts, "Hero", site.heroHeading);
        }
        if (site.jsonLdCategory) {
          appendUniqueSegment(summaryParts, "Category", site.jsonLdCategory);
        }
        const pricingInfo = [
          site.jsonLdOffers,
          ...(site.pricingCues ?? []),
        ]
          .filter(Boolean)
          .filter((v, i, arr) => arr.indexOf(v) === i)
          .join(", ");
        if (pricingInfo) {
          appendUniqueSegment(summaryParts, "Pricing", pricingInfo);
        }
        if (cand.author && (summaryParts.length > 1 || officialUrl)) {
          appendUniqueSegment(summaryParts, "Maker", cand.author);
        }

        const rawSummary = summaryParts.join(" | ");
        const summary = rawSummary
          ? truncateAtWordBoundary(rawSummary, 780)
          : "";

        const fullBlob = `${cand.title} ${summary}`;
        const commercialMatches = new Set(
          (
            fullBlob.match(new RegExp(PH_COMMERCIAL_SIGNAL_PATTERN.source, "gi")) ??
            []
          ).map((m) => m.toLowerCase())
        );
        const hasPricingEvidence =
          Boolean(site.hasExplicitCurrencyPricing) || Boolean(pricingInfo);
        const isPureToy =
          PH_NON_COMMERCIAL_TOY_PATTERN.test(fullBlob) &&
          !hasPricingEvidence &&
          commercialMatches.size === 0;
        const commercialScore =
          (site.hasExplicitCurrencyPricing ? 26 : pricingInfo ? 12 : 0) +
          Math.min(4, commercialMatches.size) * 7 +
          (officialUrl ? 5 : 0) +
          Math.max(0, 18 - cand.rank);

        return {
          item: {
            title: cand.title,
            summary,
            url: cand.phUrl,
            sourcePlatform: "producthunt" as const,
            sourceSublabel: `PH Top #${cand.rank}`,
            rawMetric: `PH Daily #${cand.rank}`,
            publishedAt: cand.publishedAt,
            launchMeta: {
              ...(officialUrl ? { productUrl: officialUrl } : {}),
              discussionUrl: cand.phUrl,
            },
          },
          rank: cand.rank,
          commercialScore,
          isPureToy,
        };
      }
    );

    const validEntries = resolvedItems.filter(
      (entry): entry is EnrichedPhEntry => entry !== null
    );
    if (!prioritizeCommercial) {
      return validEntries.slice(0, limit).map((e) => e.item);
    }

    return validEntries
      .filter((entry) => !entry.isPureToy)
      .sort(
        (a, b) =>
          b.commercialScore - a.commercialScore || a.rank - b.rank
      )
      .slice(0, limit)
      .map((e) => e.item);
  } catch (err) {
    console.warn("[Collector] Product Hunt fetch skipped:", err);
    return [];
  }
}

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
          if (!item.loc.includes("/public/")) return false;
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
              else if (ttmRev) badgeParts.push(`年收 ${ttmRev}`);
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
]);

const REDDIT_STRICT_BUYER_SOFTWARE_SUBS = new Set([
  "smallbusiness",
  "bookkeeping",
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

  // 轨道 3：极端情况下双通道均为空，使用 HN Algolia Ask HN / SaaS 痛点帖兜底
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
