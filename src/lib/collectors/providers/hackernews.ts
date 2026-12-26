import {
  decodeXmlEntities,
  fetchPageMetaSnippet,
} from "../shared/html-text";
import {
  fetchWithTimeout,
  isSafePublicHttpUrl,
  mapWithConcurrency,
} from "../shared/http-ssrf";
import { addScannedCount } from "../shared/scan-counter";
import type { RawFetchedItem } from "../shared/types";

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
