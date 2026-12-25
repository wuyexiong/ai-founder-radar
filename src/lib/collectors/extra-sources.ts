import { fetchViaJinaMarkdown } from "@/lib/collectors/jina";
import {
  addScannedCountFromExternal,
  isSafePublicHttpUrl,
  type GitHubStats,
  type RawFetchedItem,
} from "@/lib/collectors/sources";
import {
  evaluateGrowthMilestoneReentry,
  extractAppStoreTrackId,
  type HistoricalSignalMatch,
} from "@/lib/collectors/url-canonical";
import { truncateAtWordBoundary } from "@/lib/utils";

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function isSafeHttpsUrl(raw: string): boolean {
  return (
    isSafePublicHttpUrl(raw) && raw.trim().toLowerCase().startsWith("https://")
  );
}

function cleanText(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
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

// ============================================================================
// 1. TrustMRR（Stripe / Polar / RevenueCat 实名验证的公开真实 MRR 榜与新上架项目）
// ============================================================================
const TRUSTMRR_ANONYMOUS_SLUG =
  /(anonymous|hidden[\s-]business|private[\s-]enterprise|stealth[\s-](?:venture|company)|^https:\/\/trustmrr\.com\/startup\/startup-[a-f0-9]+)/i;

const TRUSTMRR_EXCLUDED_EXT_HOST =
  /(^|\.)(trustmrr\.com|x\.com|twitter\.com|stripe\.com|polar\.sh|revenuecat\.com|linkedin\.com|youtube\.com|facebook\.com|instagram\.com)$/i;

function formatCompactUsd(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return "";
  if (amount >= 1_000_000) {
    const m = amount / 1_000_000;
    return `$${m >= 10 ? m.toFixed(1).replace(/\.0$/, "") : m.toFixed(2).replace(/\.?0+$/, "")}M`;
  }
  if (amount >= 1_000) {
    const k = amount / 1_000;
    return `$${k >= 100 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, "")}k`;
  }
  return `$${Math.round(amount)}`;
}

function decodeBasicHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

interface TrustMrrJsonLdStartup {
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

function parseDollarValue(str?: string): number {
  if (!str) return 0;
  const m = str.replace(/,/g, "").match(/\$?\s*([\d.]+)\s*([kKmMbB])?/);
  if (!m) return 0;
  const base = Number(m[1]);
  if (!Number.isFinite(base)) return 0;
  const unit = (m[2] ?? "").toLowerCase();
  if (unit === "k") return base * 1_000;
  if (unit === "m") return base * 1_000_000;
  if (unit === "b") return base * 1_000_000_000;
  return base;
}

export async function fetchTrustMrr(
  limit = 10,
  excludeUrls?: Set<string>
): Promise<RawFetchedItem[]> {
  try {
    const [homeRes, acquireRes] = await Promise.all([
      fetchViaJinaMarkdown("https://trustmrr.com/", 16000),
      fetchViaJinaMarkdown("https://trustmrr.com/acquire", 16000),
    ]);

    const candidates: Array<
      RawFetchedItem & {
        rankScore: number;
        slugUrl: string;
        fromDirectHtml?: boolean;
      }
    > = [];
    const seenUrls = new Set<string>();

    const parseSaleCardsFromMarkdown = (md: string) => {
      const saleCardRegex =
        /\[(?:FOR SALE\s+)?!\[[^\]]*\]\([^\)]+\)\s*###\s*([^\]]+?)\]\((https:\/\/trustmrr\.com\/startup\/[a-z0-9_-]+)\)/gi;
      const saleMatches = [...md.matchAll(saleCardRegex)];
      addScannedCountFromExternal(saleMatches.length);

      for (const m of saleMatches) {
        const cardInfo = m[1].replace(/\s+/g, " ").trim();
        const startupUrl = m[2].trim();
        if (!isSafeHttpsUrl(startupUrl)) continue;
        if (seenUrls.has(startupUrl) || excludeUrls?.has(startupUrl)) continue;
        if (
          TRUSTMRR_ANONYMOUS_SLUG.test(startupUrl) ||
          TRUSTMRR_ANONYMOUS_SLUG.test(cardInfo)
        ) {
          continue;
        }

        const revStr =
          cardInfo.match(/Revenue\s*(\$[\d,.]+[kKmM]?)/i)?.[1] ??
          cardInfo.match(/MRR\s*(\$[\d,.]+[kKmM]?)/i)?.[1];
        const priceStr = cardInfo.match(/Price\s*(\$[\d,.]+[kKmM]?)/i)?.[1];
        const multStr = cardInfo.match(/Multiple\s*([\d.]+x)/i)?.[1];
        const revAmount = parseDollarValue(revStr);

        // 过滤无营收玩具（至少 >= $150 实名流水）
        if (revStr && revAmount < 150) continue;
        seenUrls.add(startupUrl);

        const cleanTitlePart = cardInfo
          .replace(/\s*(?:Revenue|MRR|Asking|Price)\s*\$.*$/i, "")
          .trim();
        const metricParts = [
          revStr ? `验证营收 ${revStr}` : "",
          priceStr ? `叫价 ${priceStr}` : "",
          multStr ? `(${multStr})` : "",
        ].filter(Boolean);

        candidates.push({
          title: cleanTitlePart,
          summary: `TrustMRR Stripe/Payment-verified startup: ${cardInfo}`,
          url: startupUrl,
          sourcePlatform: "trustmrr",
          sourceSublabel: "TrustMRR 实名榜",
          rawMetric: metricParts.slice(0, 2).join(" · ") || "Stripe 实名验证",
          publishedAt: new Date().toISOString(),
          launchMeta: {
            discussionUrl: startupUrl,
          },
          rankScore:
            revAmount > 0 ? Math.min(90, Math.log10(revAmount + 10) * 18) : 36,
          slugUrl: startupUrl,
        });
      }
    };

    if (homeRes && homeRes.ok) {
      const homeMd = await homeRes.text();
      parseSaleCardsFromMarkdown(homeMd);

      // 解析首页 What's happening 实时创始人验证项目动态流
      const feedSectionIdx = homeMd.indexOf("## What's happening?");
      if (feedSectionIdx !== -1) {
        const feedMd = homeMd.slice(feedSectionIdx, feedSectionIdx + 10000);
        const updateBlocks = feedMd
          .split(/\[!\[Image \d+:[^\]]*profile picture\]/i)
          .slice(1);
        addScannedCountFromExternal(updateBlocks.length);

        for (const block of updateBlocks) {
          const startupMatch = block.match(
            /!\[Image \d+:[^\]]*logo\]\([^\)]+\)([^\]]+)\]\((https:\/\/trustmrr\.com\/startup\/[a-z0-9_-]+)\)\s*·\s*(\d+[hm]|1d)/i
          );
          if (!startupMatch) continue;
          const startupName = startupMatch[1].trim();
          const startupUrl = startupMatch[2].trim();
          const recencyLabel = startupMatch[3];
          if (!isSafeHttpsUrl(startupUrl)) continue;
          if (seenUrls.has(startupUrl) || excludeUrls?.has(startupUrl)) continue;
          if (TRUSTMRR_ANONYMOUS_SLUG.test(startupUrl)) continue;

          const bodyAfterHeader = block
            .slice((startupMatch.index ?? 0) + startupMatch[0].length)
            .replace(/!\[[^\]]*\]\([^\)]+\)/g, "")
            .replace(/\[([^\]]+)\]\([^\)]+\)/g, "$1")
            .replace(/\b0\s+0\b|Show more/gi, "")
            .replace(/\s+/g, " ")
            .trim();

          if (bodyAfterHeader.length < 60) continue;
          seenUrls.add(startupUrl);

          candidates.push({
            title: `${startupName}: ${truncateAtWordBoundary(bodyAfterHeader, 180)}`,
            summary: `${startupName} (${recencyLabel} ago on TrustMRR): ${bodyAfterHeader.slice(0, 460)}`,
            url: startupUrl,
            sourcePlatform: "trustmrr",
            sourceSublabel: "TrustMRR 动态",
            rawMetric: `TrustMRR 实名项目 · ${recencyLabel}`,
            publishedAt: new Date().toISOString(),
            rankScore: 44,
            slugUrl: startupUrl,
          });
        }
      }
    }

    if (acquireRes && acquireRes.ok) {
      const acquireMd = await acquireRes.text();
      parseSaleCardsFromMarkdown(acquireMd);
    }

    // Fallback / top-up: whenever r.jina.ai times out, rate-limits, or yields fewer than `limit`
    // un-excluded cards, fetch TrustMRR SSR HTML directly and extract official schema.org JSON-LD
    // (`OfferCatalog` + `ItemList`) to top up the remaining quota without touching Jina.
    if (candidates.length < limit) {
      const [directAcquireRes, directHomeRes] = await Promise.all([
        fetchWithTimeout("https://trustmrr.com/acquire", {}, 12_000).catch(
          () => null
        ),
        fetchWithTimeout("https://trustmrr.com/", {}, 12_000).catch(() => null),
      ]);

      const directEntries: TrustMrrJsonLdStartup[] = [];
      for (const directRes of [directAcquireRes, directHomeRes]) {
        if (!directRes || !directRes.ok) continue;
        const html = await directRes.text().catch(() => "");
        if (!html) continue;
        directEntries.push(...parseTrustMrrJsonLdFromHtml(html));
      }
      addScannedCountFromExternal(directEntries.length);

      for (const entry of directEntries) {
        if (!isSafeHttpsUrl(entry.url)) continue;
        if (seenUrls.has(entry.url) || excludeUrls?.has(entry.url)) continue;
        if (
          TRUSTMRR_ANONYMOUS_SLUG.test(entry.url) ||
          TRUSTMRR_ANONYMOUS_SLUG.test(entry.name)
        ) {
          continue;
        }
        const effectiveRev = Math.max(entry.revenue30d, entry.mrr);
        if (effectiveRev > 0 && effectiveRev < 150) continue;
        seenUrls.add(entry.url);

        const revLabel = formatCompactUsd(entry.revenue30d);
        const mrrLabel = formatCompactUsd(entry.mrr);
        const priceLabel = formatCompactUsd(entry.askingPrice);
        const multLabel =
          entry.multiple > 0 ? `${entry.multiple.toFixed(1)}x` : "";
        const metricParts = [
          mrrLabel
            ? `MRR ${mrrLabel}`
            : revLabel
              ? `验证营收 ${revLabel}`
              : "",
          priceLabel ? `叫价 ${priceLabel}` : "",
          multLabel ? `(${multLabel})` : "",
        ].filter(Boolean);

        const descSnippet = entry.description
          ? truncateAtWordBoundary(entry.description, 320)
          : entry.name;
        const marginNote =
          entry.profitMargin > 0 ? ` · ${Math.round(entry.profitMargin)}% profit margin` : "";

        candidates.push({
          title: entry.name,
          summary: `TrustMRR Stripe/Payment-verified startup${entry.category ? ` (${entry.category})` : ""}: ${descSnippet}${marginNote}`,
          url: entry.url,
          sourcePlatform: "trustmrr",
          sourceSublabel: entry.isForSale
            ? "TrustMRR 待售榜"
            : "TrustMRR 实名榜",
          rawMetric: metricParts.slice(0, 2).join(" · ") || "Stripe 实名验证",
          publishedAt: new Date().toISOString(),
          launchMeta: {
            discussionUrl: entry.url,
          },
          rankScore:
            (effectiveRev > 0
              ? Math.min(90, Math.log10(effectiveRev + 10) * 18)
              : 36) + (entry.isForSale ? 6 : 0),
          slugUrl: entry.url,
          fromDirectHtml: true,
        });
      }
    }

    const picked = candidates
      .sort((a, b) => b.rankScore - a.rankScore)
      .slice(0, limit);

    const prependTrustMrrBadge = (
      mrrLabel: string,
      currentMetric: string
    ): string => {
      const firstSegment = currentMetric.split(" · ")[0]?.trim() ?? "";
      const combined = firstSegment
        ? `MRR ${mrrLabel} · ${firstSegment}`
        : `MRR ${mrrLabel}`;
      return combined.length <= 28 ? combined : `MRR ${mrrLabel}`;
    };

    const enrichDetailFromDirectHtml = async (
      item: (typeof picked)[number]
    ): Promise<void> => {
      const directDetail = await fetchWithTimeout(
        item.slugUrl,
        {},
        9_000
      ).catch(() => null);
      if (!directDetail || !directDetail.ok) return;
      const detailHtml = await directDetail.text().catch(() => "");
      if (!detailHtml) return;
      const parsed = parseTrustMrrStartupDetailHtml(detailHtml);
      if (parsed.productUrl) {
        item.launchMeta = {
          ...item.launchMeta,
          productUrl: parsed.productUrl,
          discussionUrl: item.slugUrl,
        };
      }
      if (parsed.mrrLabel && !/\bMRR\s*\$/i.test(item.rawMetric)) {
        item.rawMetric = prependTrustMrrBadge(parsed.mrrLabel, item.rawMetric);
      }
      if (parsed.metaDescription && parsed.metaDescription.length > 40) {
        item.summary = `${item.summary} | Startup Details: ${parsed.metaDescription.slice(0, 400)}`;
      }
    };

    // 经由全局 Jina 并发节流池拉取详情页；若为直连兜底或 Jina 失败，则直接解析详情页 JSON-LD 补齐官网与 MRR
    await Promise.all(
      picked.map(async (item) => {
        try {
          if (item.fromDirectHtml) {
            await enrichDetailFromDirectHtml(item);
            return;
          }

          const dRes = await fetchViaJinaMarkdown(item.slugUrl, 9000);
          if (!dRes || !dRes.ok) {
            await enrichDetailFromDirectHtml(item);
            return;
          }
          const dMd = await dRes.text();
            const titleLine = dMd
              .match(/^Title:\s*(.+)$/m)?.[1]
              ?.replace(/\s*[-|]\s*TrustMRR.*$/i, "")
              .trim();
            const contentIdx = dMd.indexOf("Markdown Content:");
            if (contentIdx !== -1) {
              const afterHeader = dMd.slice(contentIdx + 17);
              // 跳过顶栏赞助商卡片区，从正文 H1 标题 (# StartupName) 开始截取真实详情
              const h1Idx = afterHeader.search(/^#\s+[^\n]+/m);
              const mainSection =
                h1Idx !== -1 ? afterHeader.slice(h1Idx) : afterHeader;

              // 提取 TrustMRR 详情页内的产品独立官网外链（排除社交账号与支付商域名）
              const extUrlMatches = [
                ...mainSection.matchAll(/\[[^\]]+\]\((https:\/\/[^\s\)]+)\)/gi),
              ];
              const externalStartupSite = extUrlMatches
                .map((m) => m[1].replace(/[.,;]+$/, "").trim())
                .find(
                  (u) =>
                    isSafeHttpsUrl(u) &&
                    !TRUSTMRR_EXCLUDED_EXT_HOST.test(new URL(u).hostname)
                );
              if (externalStartupSite) {
                item.launchMeta = {
                  ...item.launchMeta,
                  productUrl: externalStartupSite,
                  discussionUrl: item.slugUrl,
                };
              }

              const cleanBody = mainSection
                .replace(/!\[[^\]]*\]\([^\)]+\)/g, "")
                .replace(/\[([^\]]+)\]\([^\)]+\)/g, "$1")
                .replace(/\s+/g, " ")
                .trim();

              const mrrMatch = cleanBody.match(/MRR\s*(\$[\d,.]+[kKmM]?)/i)?.[1];
              if (mrrMatch && !/\bMRR\s*\$/i.test(item.rawMetric)) {
                item.rawMetric = prependTrustMrrBadge(mrrMatch, item.rawMetric);
              }
              if (titleLine && titleLine.length > 4) {
                item.title = titleLine;
              }
              if (cleanBody.length > 60) {
                item.summary = `${item.summary} | Startup Details: ${cleanBody.slice(0, 440)}`;
              }
            }
        } catch {
          // 保留列表卡片信息兜底
        }
      })
    );

    return picked.map(
      ({ rankScore: _r, slugUrl: _s, fromDirectHtml: _d, ...rest }) => rest
    );
  } catch (err) {
    console.warn("[Collector] TrustMRR fetch skipped:", err);
    return [];
  }
}

// ============================================================================
// 2. App Store 美区/日区六大高内购畅销榜 JSON（效率/工具/摄影/健康/教育/商务，过滤大厂与硬件配套）
// ============================================================================
const BIG_TECH_PUBLISHER_PATTERN =
  /\b(Google|Microsoft|Apple|Adobe|Dropbox|Meta|Facebook|Instagram|WhatsApp|Snap\s*,?\s*Inc|Snapchat|Spotify|Netflix|Disney|Hulu|YouTube|Twitch|Discord|Telegram|Pinterest|Reddit|X\s+Corp|Uber|Airbnb|Booking\.com|Expedia|Amazon|Blink|Ring|OpenAI|Anthropic|Perplexity|xAI|Notion|Evernote|Bending Spoons|Codeway|HubX|Aiby|Apalon|Maple Media|Grammarly|Zoom|Cisco|Webex|Symantec|Norton|LifeLock|McAfee|Avast|Gen Digital|Kaspersky|Bitdefender|Malwarebytes|Nordsec|NordVPN|ExpressVPN|Surfshark|Kape|Proton|1Password|AgileBits|LastPass|Dashlane|Bitwarden|Yahoo|LY Corporation|LINE|Rakuten|SoftBank|NTT|KDDI|Docomo|Sony|Nintendo|Canon|Epson|HP Inc|Brother|ByteDance|TikTok|Tencent|WeChat|Alibaba|Baidu|Bilibili|Kuaishou|WPS|Kingsoft|CamScanner|INTSIG|Goodnotes|Notability|Ginger Labs|Todoist|Doist|Trello|Atlassian|Asana|Monday\.com|Canva|Autodesk|Intuit|Square|Block,\s*Inc|PayPal|Verizon|AT&T|T-Mobile|Opera|Mozilla|Brave Software|Cloudflare|Termius|Panic,\s*Inc|Readdle|Scanner Pro|onenote|outlook|Lightricks|PicsArt|VSCO|Meitu|Snow Corp|GoPro|Insta360|DJI|Shutterfly|Photoroom|CyberLink|Wondershare|InShot|Strava|MyFitnessPal|Peloton|Fitbit|Garmin|Calm\.com|Headspace|Noom|WW International|WeightWatchers|Flo Health|Oura|WHOOP|AllTrails|Nike|Adidas|Under Armour|Planet Fitness|Yazio|BetterMe|asken|FiNC|Duolingo|Babbel|Rosetta Stone|Quizlet|Photomath|Chegg|Coursera|Udemy|Kahoot|Brainly|Kumon|Khan Academy|Busuu|Memrise|JoyTunes|Simply\s+Ltd|Yousician|Age of Learning|Benesse|Recruit\s+Co|Monokakido|Slack|Salesforce|HubSpot|DocuSign|Shopify|LinkedIn|Indeed|Zendesk|Freshworks|Zoho|Box,\s*Inc|Citrix|Omnissa|VMware|RingCentral|TeamViewer|AnyDesk|Smartsheet|Airtable|Miro|Figma|Calendly|Expensify|Workday|SAP\s+SE|Oracle|ServiceNow|Sansan|freee|Money Forward|Chatwork|Cybozu)\b|(?:物書堂|マネーフォワード|スタディサプリ|あすけん)/i;

const BIG_TECH_APP_TITLE_PATTERN =
  /^(ChatGPT|Claude|Google\b|Microsoft\b|Dropbox|Adobe\b|Notion|Grammarly|Zoom|1Password|NordVPN|ExpressVPN|Surfshark|McAfee|Norton|Snapchat|Spotify|Netflix|Disney\+|Hulu|YouTube|Twitch|Discord|Telegram|WhatsApp|Pinterest|Reddit|LINE\b|Yahoo|PayPay|楽天|マイナポータル|Grok|Perplexity|CapCut|Facetune|Photoleap|Videoleap|Picsart|VSCO|BeautyPlus|SNOW\b|EPIK\b|Filmora|InShot|Strava|MyFitnessPal|Peloton|Fitbit|Garmin|Calm\b|Headspace|Noom|Flo\b|AllTrails|あすけん|Duolingo|Babbel|Quizlet|Photomath|Coursera|Udemy|Kahoot|Simply Piano|スタディサプリ|Slack|Salesforce|HubSpot|DocuSign|Shopify|LinkedIn|Indeed|Teams\b|QuickBooks|Xero|freee|マネーフォワード|Chatwork|Eight\b)/i;

const HARDWARE_COMPANION_PATTERN =
  /\b(doorbell|pir motion|dashcam|dash cam|ip camera|security camera|earbuds|hearing aid|obd2|smart watch|smartwatch|bluetooth printer|thermal printer|smart\s*printer|airprint|thermostat|drone|baby monitor|action camera|gimbal|fitness band|smart scale|blood pressure|glucose monitor|continuous glucose|cpap|trail camera|pet feeder|baby cam)\b/i;

const CORPORATE_ENTITY_SUFFIX_RE =
  /\b(Inc\.?|LLC|L\.L\.C\.?|Ltd\.?|Limited|Corp\.?|Corporation|Company|Co\.,?\s*Ltd|GmbH|AG|UG|S\.?A\.?S?\.?|S\.?A\.?R\.?L\.?|S\.?R\.?L\.?|S\.?L\.?|B\.?V\.?|N\.?V\.?|D\.?O\.?O\.?|Anonim\s+Sirketi|A\.S\.|ApS|Oy\b|AB\b|Sp\.\s*z\s*o\.o\.|Pte\.?|Pty\.?|PLC|LLP|Holdings?|Technologies|Technology|Enterprises?|Group|Global|International|Interactive|Entertainment|Communications|Solutions|Systems|Networks?)\b|(?:株式会社|合同会社|有限会社|股份有限公司|有限公司)/i;

const APPSTORE_EXCLUDED_SELLER_HOST_RE =
  /(^|\.)(apple\.com|icloud\.com|1drv\.ms|onedrive\.live\.com|live\.com|docs\.google\.com|drive\.google\.com|sites\.google\.com|forms\.gle|notion\.site|notion\.so|linktr\.ee|beacons\.ai|x\.com|twitter\.com|facebook\.com|instagram\.com|youtube\.com|youtu\.be|tiktok\.com|linkedin\.com|discord\.gg|discord\.com|t\.me|telegram\.me|medium\.com|note\.com|weibo\.com|qq\.com)$/i;

const APPSTORE_LEGAL_DOC_PATH_RE =
  /\/(?:privacy(?:[-_]?policy)?|terms(?:[-_]?of[-_]?(?:service|use))?|eula|legal|gdpr|support[-_]?policy)(?:[/?#.]|$)/i;

export interface ItunesLookupAppRecord {
  trackId: number;
  trackName?: string;
  artistId?: number;
  artistName?: string;
  sellerName?: string;
  sellerUrl?: string;
  price?: number;
  formattedPrice?: string;
  releaseDate?: string;
  currentVersionReleaseDate?: string;
  userRatingCount?: number;
  averageUserRating?: number;
  primaryGenreName?: string;
}

export interface AppStoreIapTier {
  name: string;
  price: string;
  numericAmount: number | null;
  currencySymbol: string;
  isRecurringLike: boolean;
}

export interface ParsedAppStoreIapSummary {
  tiers: AppStoreIapTier[];
  compactRange?: string;
  summaryLine?: string;
}

export function sanitizeAppStoreSellerUrl(
  rawUrl?: string | null
): string | undefined {
  if (!rawUrl || typeof rawUrl !== "string") return undefined;
  const trimmed = rawUrl.trim();
  if (!isSafePublicHttpUrl(trimmed)) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (APPSTORE_EXCLUDED_SELLER_HOST_RE.test(parsed.hostname)) {
      return undefined;
    }
    if (APPSTORE_LEGAL_DOC_PATH_RE.test(parsed.pathname)) {
      return undefined;
    }
    if (parsed.protocol === "http:") {
      parsed.protocol = "https:";
    }
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^utm_/i.test(key) || key.toLowerCase() === "ref") {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return undefined;
  }
}

export function isLikelyPersonalIndiePublisher(
  sellerOrArtist: string
): boolean {
  const clean = sellerOrArtist.trim();
  if (!clean || clean.length < 2) return false;
  return !CORPORATE_ENTITY_SUFFIX_RE.test(clean);
}

function parseLocalizedPriceToken(rawPrice: string): {
  symbol: string;
  amount: number | null;
} {
  const clean = rawPrice.replace(/\s+/g, "").trim();
  const m = clean.match(/^([$€£¥￥]|USD|JPY|EUR|GBP)?([\d,]+(?:\.\d{1,2})?)/i);
  if (!m) return { symbol: "", amount: null };
  const rawSym = (m[1] ?? "").toUpperCase();
  const symbol =
    rawSym === "USD" || rawSym === "$"
      ? "$"
      : rawSym === "JPY" || rawSym === "¥" || rawSym === "￥"
        ? "¥"
        : rawSym === "EUR" || rawSym === "€"
          ? "€"
          : rawSym === "GBP" || rawSym === "£"
            ? "£"
            : m[1] ?? "";
  const amount = Number(m[2].replace(/,/g, ""));
  return {
    symbol,
    amount: Number.isFinite(amount) && amount > 0 ? amount : null,
  };
}

function formatPriceWithSymbol(symbol: string, amount: number): string {
  if (symbol === "¥") {
    return `¥${Math.round(amount).toLocaleString("en-US")}`;
  }
  const sym = symbol || "$";
  return Number.isInteger(amount)
    ? `${sym}${amount}`
    : `${sym}${amount.toFixed(2)}`;
}

/**
 * Extracts structured In-App Purchase tiers & price range directly from Apple App Store SSR HTML
 * (`<dt>In-App Purchases</dt> ... <div class="text-pair"><span>Tier</span><span>$9.99</span></div>`).
 */
export function parseAppStoreIapTiersFromHtml(
  html: string
): ParsedAppStoreIapSummary {
  if (!html) return { tiers: [] };
  const sectionMatch = html.match(
    /<dt[^>]*>\s*(?:In-App Purchases|アプリ内購入|アプリ内課金|App\s*内购买项目|App\s*內購買項目)\s*<\/dt>[\s\S]{0,2400}?<ul[^>]*>([\s\S]*?)<\/ul>/i
  );
  if (!sectionMatch?.[1]) return { tiers: [] };

  const pairRegex =
    /<div[^>]+class=["'][^"']*text-pair[^"']*["'][^>]*>\s*<span[^>]*>([\s\S]*?)<\/span>\s*<span[^>]*>([\s\S]*?)<\/span>/gi;

  const tiers: AppStoreIapTier[] = [];
  const seenKey = new Set<string>();

  for (const m of sectionMatch[1].matchAll(pairRegex)) {
    const name = cleanText(m[1] ?? "");
    const price = cleanText(m[2] ?? "");
    if (!name || !price) continue;
    const dedupKey = `${name.toLowerCase()}::${price.toLowerCase()}`;
    if (seenKey.has(dedupKey)) continue;
    seenKey.add(dedupKey);

    const parsedPrice = parseLocalizedPriceToken(price);
    const isRecurringLike =
      /\b(week|weekly|month|monthly|year|yearly|annual|quarter|lifetime|pro|plus|premium|unlimited|starter|vip|plan|subscription)\b|(?:週|週間|月|月額|年|年額|買い切り|永久|会员|訂閱|订阅)/i.test(
        name
      ) && !/\b(credit|credits|coin|coins|gem|gems|token|tokens|pack)\b/i.test(name);

    tiers.push({
      name,
      price,
      numericAmount: parsedPrice.amount,
      currencySymbol: parsedPrice.symbol,
      isRecurringLike,
    });
    if (tiers.length >= 16) break;
  }

  if (tiers.length === 0) return { tiers: [] };

  // Prefer recurring subscription/lifetime tiers for range calculation when available
  const recurringPriced = tiers.filter(
    (t) => t.isRecurringLike && t.numericAmount !== null
  );
  const allPriced = tiers.filter((t) => t.numericAmount !== null);
  const rangePool = recurringPriced.length > 0 ? recurringPriced : allPriced;

  let compactRange: string | undefined;
  if (rangePool.length > 0) {
    const symbol = rangePool[0]!.currencySymbol || "$";
    const sameCurrency = rangePool
      .filter((t) => (t.currencySymbol || "$") === symbol)
      .map((t) => t.numericAmount!)
      .sort((a, b) => a - b);
    if (sameCurrency.length > 0) {
      const minVal = sameCurrency[0]!;
      const maxVal = sameCurrency[sameCurrency.length - 1]!;
      compactRange =
        Math.abs(maxVal - minVal) < 0.01
          ? formatPriceWithSymbol(symbol, minVal)
          : `${formatPriceWithSymbol(symbol, minVal)}–${formatPriceWithSymbol(symbol, maxVal)}`;
    }
  }

  const prioritized = [
    ...tiers.filter((t) => t.isRecurringLike),
    ...tiers.filter((t) => !t.isRecurringLike),
  ];
  const distinctPrices = new Set<string>();
  const pickedForSummary: AppStoreIapTier[] = [];
  for (const t of prioritized) {
    if (pickedForSummary.length >= 4) break;
    if (distinctPrices.has(t.price) && pickedForSummary.length >= 2) continue;
    distinctPrices.add(t.price);
    pickedForSummary.push(t);
  }

  const summaryLine =
    pickedForSummary.length > 0
      ? pickedForSummary.map((t) => `${t.name} (${t.price})`).join(", ")
      : undefined;

  return {
    tiers,
    compactRange,
    summaryLine,
  };
}

export interface AppStoreIndieEvaluation {
  rejected: boolean;
  rejectReason?: string;
  score: number;
  isPersonalEntity: boolean;
  isUnder18Months: boolean;
  isLowReviewHighGrossing: boolean;
  indieHighlights: string[];
}

export function evaluateAppStoreIndieLookupProfile(params: {
  rank: number;
  ageMonths: number;
  hasSubscriptionCue: boolean;
  artist: string;
  lookupApp?: ItunesLookupAppRecord;
  portfolioAppCount?: number;
  nowMs?: number;
}): AppStoreIndieEvaluation {
  const {
    rank,
    ageMonths,
    hasSubscriptionCue,
    artist,
    lookupApp,
    portfolioAppCount,
  } = params;
  const nowMs = params.nowMs ?? Date.now();
  const rankBonus = Math.max(0, 55 - rank);
  const subBonus = hasSubscriptionCue ? 14 : 0;

  // Baseline RSS-only fallback (preserves 100% deterministic behavior when Lookup API is unmocked/offline)
  if (!lookupApp) {
    let freshnessBonus = 0;
    if (ageMonths <= 15) freshnessBonus = 55;
    else if (ageMonths <= 28) freshnessBonus = 32;
    else if (ageMonths <= 42) freshnessBonus = 12;
    else if (ageMonths > 66) freshnessBonus = -20;

    return {
      rejected: false,
      score: freshnessBonus + rankBonus + subBonus,
      isPersonalEntity: isLikelyPersonalIndiePublisher(artist),
      isUnder18Months: ageMonths <= 18,
      isLowReviewHighGrossing: false,
      indieHighlights: [],
    };
  }

  const legalSeller = (lookupApp.sellerName ?? lookupApp.artistName ?? artist).trim();
  if (legalSeller && BIG_TECH_PUBLISHER_PATTERN.test(legalSeller)) {
    return {
      rejected: true,
      rejectReason: "big_tech_seller",
      score: -999,
      isPersonalEntity: false,
      isUnder18Months: false,
      isLowReviewHighGrossing: false,
      indieHighlights: [],
    };
  }

  const reviews =
    typeof lookupApp.userRatingCount === "number" &&
    Number.isFinite(lookupApp.userRatingCount)
      ? Math.max(0, Math.round(lookupApp.userRatingCount))
      : undefined;

  if (reviews !== undefined) {
    if (reviews >= 250_000 || (ageMonths > 30 && reviews >= 80_000)) {
      return {
        rejected: true,
        rejectReason: "mega_incumbent_reviews",
        score: -999,
        isPersonalEntity: false,
        isUnder18Months: false,
        isLowReviewHighGrossing: false,
        indieHighlights: [],
      };
    }
  }

  if (
    portfolioAppCount !== undefined &&
    portfolioAppCount >= 18 &&
    ageMonths > 18
  ) {
    return {
      rejected: true,
      rejectReason: "app_factory_portfolio",
      score: -999,
      isPersonalEntity: false,
      isUnder18Months: false,
      isLowReviewHighGrossing: false,
      indieHighlights: [],
    };
  }

  const highlights: string[] = [];
  let freshnessBonus = 0;
  if (ageMonths <= 6) {
    freshnessBonus = 78;
    highlights.push(`上线仅 ${Math.max(1, Math.round(ageMonths))} 个月`);
  } else if (ageMonths <= 12) {
    freshnessBonus = 66;
    highlights.push(`上线 ${Math.round(ageMonths)} 个月`);
  } else if (ageMonths <= 18) {
    freshnessBonus = 54;
    highlights.push(`上线 ${Math.round(ageMonths)} 个月 (<18m 新锐)`);
  } else if (ageMonths <= 30) {
    freshnessBonus = 24;
  } else if (ageMonths <= 42) {
    freshnessBonus = 8;
  } else if (ageMonths > 54) {
    freshnessBonus = -28;
  }

  const isPersonalEntity = isLikelyPersonalIndiePublisher(legalSeller);
  let entityBonus = 0;
  if (isPersonalEntity) {
    entityBonus += 20;
    highlights.push("个人主体开发者");
  }
  if (portfolioAppCount !== undefined && portfolioAppCount > 0) {
    if (portfolioAppCount <= 3) {
      entityBonus += 26;
      highlights.push(`名下仅 ${portfolioAppCount} 款精品应用`);
    } else if (portfolioAppCount <= 6) {
      entityBonus += 12;
      highlights.push(`小型团队 (${portfolioAppCount} 款应用)`);
    } else if (portfolioAppCount >= 12) {
      entityBonus -= 22;
    }
  }

  let efficiencyBonus = 0;
  let isLowReviewHighGrossing = false;
  if (reviews !== undefined) {
    const ratingStr =
      typeof lookupApp.averageUserRating === "number" &&
      lookupApp.averageUserRating > 0
        ? ` / ${lookupApp.averageUserRating.toFixed(1)}★`
        : "";
    if (reviews > 0 && reviews <= 500) {
      efficiencyBonus = 32;
      isLowReviewHighGrossing = true;
      highlights.push(`低评高收 (${reviews} 评${ratingStr} 冲上畅销 #${rank})`);
    } else if (reviews > 500 && reviews <= 2500) {
      efficiencyBonus = 22;
      isLowReviewHighGrossing = true;
      highlights.push(`${reviews.toLocaleString("en-US")} 评${ratingStr} 居畅销 #${rank}`);
    } else if (reviews > 2500 && reviews <= 10_000) {
      efficiencyBonus = 10;
      highlights.push(`${reviews.toLocaleString("en-US")} 评${ratingStr}`);
    } else if (reviews > 50_000) {
      efficiencyBonus = -24;
    }
  }

  let activeUpdateBonus = 0;
  if (lookupApp.currentVersionReleaseDate) {
    const updateTs = Date.parse(lookupApp.currentVersionReleaseDate);
    if (Number.isFinite(updateTs) && nowMs - updateTs <= 60 * 86400 * 1000) {
      activeUpdateBonus = 8;
    }
  }

  return {
    rejected: false,
    score:
      freshnessBonus +
      entityBonus +
      efficiencyBonus +
      activeUpdateBonus +
      rankBonus +
      subBonus,
    isPersonalEntity,
    isUnder18Months: ageMonths <= 18,
    isLowReviewHighGrossing,
    indieHighlights: highlights,
  };
}

async function fetchItunesLookupByCountry(
  country: "us" | "jp",
  trackIds: readonly string[]
): Promise<Map<string, ItunesLookupAppRecord>> {
  const map = new Map<string, ItunesLookupAppRecord>();
  const uniqueIds = Array.from(
    new Set(trackIds.filter((id) => /^\d{5,15}$/.test(id)))
  );
  const chunkSize = 140;

  for (let offset = 0; offset < uniqueIds.length; offset += chunkSize) {
    const chunk = uniqueIds.slice(offset, offset + chunkSize);
    try {
      const url = `https://itunes.apple.com/lookup?id=${chunk.join(",")}&country=${country}`;
      const res = await fetchWithTimeout(url, {}, 10_000);
      if (!res.ok) continue;
      const json = (await res.json()) as {
        results?: Array<Record<string, unknown>>;
      };
      for (const rec of json.results ?? []) {
        const tid = rec.trackId;
        if (typeof tid !== "number" && typeof tid !== "string") continue;
        map.set(String(tid), {
          trackId: Number(tid),
          trackName:
            typeof rec.trackName === "string" ? rec.trackName : undefined,
          artistId:
            typeof rec.artistId === "number" ? rec.artistId : undefined,
          artistName:
            typeof rec.artistName === "string" ? rec.artistName : undefined,
          sellerName:
            typeof rec.sellerName === "string" ? rec.sellerName : undefined,
          sellerUrl:
            typeof rec.sellerUrl === "string" ? rec.sellerUrl : undefined,
          price: typeof rec.price === "number" ? rec.price : undefined,
          formattedPrice:
            typeof rec.formattedPrice === "string"
              ? rec.formattedPrice
              : undefined,
          releaseDate:
            typeof rec.releaseDate === "string" ? rec.releaseDate : undefined,
          currentVersionReleaseDate:
            typeof rec.currentVersionReleaseDate === "string"
              ? rec.currentVersionReleaseDate
              : undefined,
          userRatingCount:
            typeof rec.userRatingCount === "number"
              ? rec.userRatingCount
              : undefined,
          averageUserRating:
            typeof rec.averageUserRating === "number"
              ? rec.averageUserRating
              : undefined,
          primaryGenreName:
            typeof rec.primaryGenreName === "string"
              ? rec.primaryGenreName
              : undefined,
        });
      }
    } catch {
      // Gracefully fall back to RSS metadata when Lookup API is unreachable or unmocked in offline tests
    }
  }

  return map;
}

async function fetchItunesArtistPortfolioCounts(
  artistIds: readonly number[]
): Promise<Map<number, number>> {
  const counts = new Map<number, number>();
  const uniqueArtists = Array.from(
    new Set(artistIds.filter((id) => Number.isInteger(id) && id > 0))
  ).slice(0, 40);
  const chunkSize = 20;

  for (let offset = 0; offset < uniqueArtists.length; offset += chunkSize) {
    const chunk = uniqueArtists.slice(offset, offset + chunkSize);
    try {
      const url = `https://itunes.apple.com/lookup?id=${chunk.join(",")}&entity=software&limit=200`;
      const res = await fetchWithTimeout(url, {}, 10_000);
      if (!res.ok) continue;
      const json = (await res.json()) as {
        results?: Array<Record<string, unknown>>;
      };
      for (const rec of json.results ?? []) {
        const wrapper = String(rec.wrapperType ?? "");
        const aid = typeof rec.artistId === "number" ? rec.artistId : 0;
        if (!aid) continue;
        if (wrapper === "software" || rec.kind === "software") {
          counts.set(aid, (counts.get(aid) ?? 0) + 1);
        } else if (!counts.has(aid)) {
          counts.set(aid, 0);
        }
      }
    } catch {
      // Optional enrichment; skip gracefully on offline/network failure
    }
  }

  return counts;
}

export type AppStoreGenreId =
  | "6007"
  | "6002"
  | "6008"
  | "6013"
  | "6017"
  | "6000";

export interface ItunesChartConfig {
  country: "us" | "jp";
  genreId: AppStoreGenreId;
  sublabel: string;
}

export const APPSTORE_CHARTS: readonly ItunesChartConfig[] = [
  { country: "us", genreId: "6007", sublabel: "美区效率畅销" },
  { country: "us", genreId: "6002", sublabel: "美区工具畅销" },
  { country: "us", genreId: "6008", sublabel: "美区摄影畅销" },
  { country: "us", genreId: "6013", sublabel: "美区健康畅销" },
  { country: "us", genreId: "6017", sublabel: "美区教育畅销" },
  { country: "us", genreId: "6000", sublabel: "美区商务畅销" },
  { country: "jp", genreId: "6007", sublabel: "日区效率畅销" },
  { country: "jp", genreId: "6002", sublabel: "日区工具畅销" },
  { country: "jp", genreId: "6008", sublabel: "日区摄影畅销" },
  { country: "jp", genreId: "6013", sublabel: "日区健康畅销" },
  { country: "jp", genreId: "6017", sublabel: "日区教育畅销" },
  { country: "jp", genreId: "6000", sublabel: "日区商务畅销" },
];

interface ItunesRssEntry {
  "im:name"?: { label?: string };
  "im:artist"?: { label?: string };
  summary?: { label?: string };
  id?: {
    label?: string;
    attributes?: { "im:id"?: string; "im:bundleId"?: string };
  };
  "im:releaseDate"?: { label?: string };
}

export interface AppStoreFetchOptions {
  /**
   * Optional >= 30-day historical App Store records. When supplied, previously-seen
   * apps that do NOT qualify for a 30+ day Growth Milestone rank jump are filtered
   * out before occupying `limit` slots, while breakout rank jumps are preserved so
   * `resolveCandidatesWithHistory` can admit them as `#milestone-*` entries.
   */
  olderHistoricalMatches?: readonly HistoricalSignalMatch[];
  todayDateKey?: string;
}

export async function fetchAppStoreTopGrossing(
  limit = 10,
  excludeUrls?: Set<string>,
  options?: AppStoreFetchOptions
): Promise<RawFetchedItem[]> {
  type RawAppStoreEntry = {
    chart: ItunesChartConfig;
    rank: number;
    appName: string;
    artist: string;
    cleanedSummary: string;
    rawLink: string;
    trackId: string | null;
    bundleId: string;
    releaseTs: number;
    ageMonths: number;
    releaseYear: number | null;
    hasSubscriptionCue: boolean;
  };
  type AppStoreCandidate = RawFetchedItem & {
    score: number;
    bundleId: string;
    trackId: string | null;
    country: "us" | "jp";
    rank: number;
    chartSublabel: string;
    yearTag: string;
    chartKey: string;
    indieHighlights: string[];
  };
  const rawEntries: RawAppStoreEntry[] = [];
  const usCandidates: AppStoreCandidate[] = [];
  const jpCandidates: AppStoreCandidate[] = [];

  // Pre-index Apple numeric App IDs from `excludeUrls` so cross-region (/us/ vs /jp/)
  // and renamed-slug variants of recently-ingested apps are filtered BEFORE eating quota.
  const excludedAppIds = new Set<string>();
  if (excludeUrls) {
    for (const excludedUrl of excludeUrls) {
      const id = extractAppStoreTrackId(excludedUrl);
      if (id) excludedAppIds.add(id);
    }
  }

  // Keep latest >= 30d historical baseline per Apple numeric App ID for milestone pre-check
  const olderLatestByAppId = new Map<string, HistoricalSignalMatch>();
  if (options?.olderHistoricalMatches) {
    for (const row of options.olderHistoricalMatches) {
      const id =
        extractAppStoreTrackId(row.sourceUrl) ??
        extractAppStoreTrackId(row.productUrl);
      if (!id) continue;
      const prev = olderLatestByAppId.get(id);
      if (!prev || row.dateKey > prev.dateKey) {
        olderLatestByAppId.set(id, row);
      }
    }
  }
  const milestoneTodayDateKey =
    options?.todayDateKey ?? new Date().toISOString().slice(0, 10);

  await Promise.all(
    APPSTORE_CHARTS.map(async (chart) => {
      try {
        const url = `https://itunes.apple.com/${chart.country}/rss/topgrossingapplications/limit=60/genre=${chart.genreId}/json`;
        const res = await fetchWithTimeout(url, {}, 12000);
        if (!res.ok) return;

        const data = (await res.json()) as {
          feed?: { entry?: ItunesRssEntry[] };
        };
        const entries = data.feed?.entry ?? [];
        addScannedCountFromExternal(entries.length);

        entries.forEach((entry, idx) => {
          const rank = idx + 1;
          const appName = entry["im:name"]?.label?.trim() ?? "";
          const artist = entry["im:artist"]?.label?.trim() ?? "";
          const rawSummary = entry.summary?.label ?? "";
          const rawLink = entry.id?.label?.split("?")[0] ?? "";
          const trackId =
            extractAppStoreTrackId(rawLink) ??
            extractAppStoreTrackId(entry.id?.attributes?.["im:id"]);
          const bundleId =
            entry.id?.attributes?.["im:bundleId"] ??
            entry.id?.attributes?.["im:id"] ??
            rawLink;
          const releaseStr = entry["im:releaseDate"]?.label ?? "";

          if (!appName || !rawLink || !isSafeHttpsUrl(rawLink)) return;
          if (excludeUrls?.has(rawLink)) return;
          if (trackId && excludedAppIds.has(trackId)) return;

          if (
            BIG_TECH_PUBLISHER_PATTERN.test(artist) ||
            BIG_TECH_APP_TITLE_PATTERN.test(appName) ||
            HARDWARE_COMPANION_PATTERN.test(`${appName} ${rawSummary.slice(0, 400)}`)
          ) {
            return;
          }

          const releaseTs = releaseStr ? Date.parse(releaseStr) : NaN;
          const ageMonths = Number.isFinite(releaseTs)
            ? Math.max(0, (Date.now() - releaseTs) / (30.44 * 86400 * 1000))
            : 36;
          const releaseYear = Number.isFinite(releaseTs)
            ? new Date(releaseTs).getUTCFullYear()
            : null;

          const hasSubscriptionCue =
            /weekly|annual|lifetime|subscription|free trial|ai\b|gpt|scanner|voice|note|habit|widget|cleaner|pdf|translator|calorie|macro|fasting|workout|sleep|focus|adhd|flashcard|study|tutor|quiz|vocab|headshot|upscale|caption|teleprompter|invoice|receipt|contract|esign|fax|文字起こし|AI|サブスク|月額|年額|無料トライアル|カロリー|筋トレ|睡眠|単語|暗記|資格|字幕|請求書|領収書/i.test(
              `${appName} ${rawSummary}`
            );

          rawEntries.push({
            chart,
            rank,
            appName,
            artist,
            cleanedSummary: cleanText(rawSummary).slice(0, 500),
            rawLink,
            trackId,
            bundleId,
            releaseTs,
            ageMonths,
            releaseYear,
            hasSubscriptionCue,
          });
        });
      } catch (err) {
        console.warn(`[Collector] AppStore ${chart.sublabel} skipped:`, err);
      }
    })
  );

  // Batch enrich via Apple official iTunes Lookup API (1 call per storefront + bounded artist portfolio lookup)
  const usTrackIds = rawEntries
    .filter((e) => e.chart.country === "us" && e.trackId)
    .map((e) => e.trackId!);
  const jpTrackIds = rawEntries
    .filter((e) => e.chart.country === "jp" && e.trackId)
    .map((e) => e.trackId!);

  const [usLookupMap, jpLookupMap] = await Promise.all([
    usTrackIds.length > 0
      ? fetchItunesLookupByCountry("us", usTrackIds)
      : Promise.resolve(new Map<string, ItunesLookupAppRecord>()),
    jpTrackIds.length > 0
      ? fetchItunesLookupByCountry("jp", jpTrackIds)
      : Promise.resolve(new Map<string, ItunesLookupAppRecord>()),
  ]);

  const candidateArtistIds: number[] = [];
  for (const raw of rawEntries) {
    if (!raw.trackId) continue;
    const lookup =
      raw.chart.country === "us"
        ? usLookupMap.get(raw.trackId)
        : jpLookupMap.get(raw.trackId);
    if (
      lookup?.artistId &&
      (lookup.userRatingCount ?? 0) < 80_000 &&
      !(lookup.sellerName && BIG_TECH_PUBLISHER_PATTERN.test(lookup.sellerName))
    ) {
      candidateArtistIds.push(lookup.artistId);
    }
  }
  const artistPortfolioCounts =
    candidateArtistIds.length > 0
      ? await fetchItunesArtistPortfolioCounts(candidateArtistIds)
      : new Map<number, number>();

  for (const raw of rawEntries) {
    const { chart, rank, appName, artist, rawLink, trackId, bundleId } = raw;
    const lookup = trackId
      ? chart.country === "us"
        ? usLookupMap.get(trackId)
        : jpLookupMap.get(trackId)
      : undefined;

    const effectiveReleaseTs =
      lookup?.releaseDate && Number.isFinite(Date.parse(lookup.releaseDate))
        ? Date.parse(lookup.releaseDate)
        : raw.releaseTs;
    const effectiveAgeMonths = Number.isFinite(effectiveReleaseTs)
      ? Math.max(0, (Date.now() - effectiveReleaseTs) / (30.44 * 86400 * 1000))
      : raw.ageMonths;
    const effectiveReleaseYear = Number.isFinite(effectiveReleaseTs)
      ? new Date(effectiveReleaseTs).getUTCFullYear()
      : raw.releaseYear;

    const portfolioAppCount =
      lookup?.artistId !== undefined
        ? artistPortfolioCounts.get(lookup.artistId)
        : undefined;

    const indieEval = evaluateAppStoreIndieLookupProfile({
      rank,
      ageMonths: effectiveAgeMonths,
      hasSubscriptionCue: raw.hasSubscriptionCue,
      artist,
      lookupApp: lookup,
      portfolioAppCount,
    });
    if (indieEval.rejected) {
      continue;
    }

    const sellerWebsite = sanitizeAppStoreSellerUrl(lookup?.sellerUrl);
    const displaySeller = (lookup?.sellerName || artist).trim();
    const yearTag =
      effectiveReleaseYear && effectiveReleaseYear >= 2025
        ? ` · ${effectiveReleaseYear}新黑马`
        : indieEval.isUnder18Months
          ? " · 新锐黑马"
          : "";

    const indieProfileNote =
      indieEval.indieHighlights.length > 0
        ? ` | 独立黑马画像: ${indieEval.indieHighlights.join(" · ")}`
        : "";
    const websiteNote = sellerWebsite ? ` | 独立官网: ${sellerWebsite}` : "";

    const candidate: AppStoreCandidate = {
      title: `${appName} (${artist})`,
      summary: `[${chart.sublabel} #${rank}${
        effectiveReleaseYear ? `, 上架年份: ${effectiveReleaseYear}` : ""
      }] 开发者: ${displaySeller}${indieProfileNote}${websiteNote} | 功能与内购描述: ${raw.cleanedSummary}`,
      url: rawLink,
      sourcePlatform: "appstore" as const,
      sourceSublabel: `${chart.sublabel} #${rank}`,
      rawMetric: `${chart.sublabel} #${rank}${yearTag}`,
      publishedAt: Number.isFinite(effectiveReleaseTs)
        ? new Date(effectiveReleaseTs).toISOString()
        : new Date().toISOString(),
      launchMeta:
        Number.isFinite(effectiveReleaseTs) || sellerWebsite
          ? {
              ...(sellerWebsite
                ? { productUrl: sellerWebsite, discussionUrl: rawLink }
                : {}),
              ...(Number.isFinite(effectiveReleaseTs)
                ? {
                    launchedAt: new Date(effectiveReleaseTs).toISOString(),
                    ...(effectiveReleaseYear
                      ? { releaseYear: effectiveReleaseYear }
                      : {}),
                    ageMonths: Math.max(0, Math.round(effectiveAgeMonths)),
                    ageKind: "appstore_release" as const,
                  }
                : {}),
            }
          : undefined,
      score: indieEval.score,
      bundleId,
      trackId,
      country: chart.country,
      rank,
      chartSublabel: chart.sublabel,
      yearTag,
      chartKey: `${chart.country}:${chart.genreId}`,
      indieHighlights: indieEval.indieHighlights,
    };

    if (trackId) {
      const olderMatch = olderLatestByAppId.get(trackId);
      if (olderMatch) {
        const milestone = evaluateGrowthMilestoneReentry({
          candidate,
          previous: olderMatch,
          todayDateKey: milestoneTodayDateKey,
        });
        if (!milestone.eligible) {
          continue;
        }
      }
    }

    if (chart.country === "us") {
      usCandidates.push(candidate);
    } else {
      jpCandidates.push(candidate);
    }
  }

  usCandidates.sort((a, b) => b.score - a.score);
  jpCandidates.sort((a, b) => b.score - a.score);

  const selectedCandidates: AppStoreCandidate[] = [];
  const usedBundles = new Set<string>();
  const usedTrackIds = new Set<string>();
  const chartPickedCounts = new Map<string, number>();
  const maxPerChartFirstPass = Math.max(1, Math.ceil(limit / 6));
  let qrPickedCount = 0;
  let cleanerPickedCount = 0;
  let vpnPickedCount = 0;

  const tryPick = (item: AppStoreCandidate, enforceChartCap: boolean) => {
    if (usedBundles.has(item.bundleId)) return false;
    if (item.trackId && usedTrackIds.has(item.trackId)) return false;
    const currentChartCount = chartPickedCounts.get(item.chartKey) ?? 0;
    if (enforceChartCap && currentChartCount >= maxPerChartFirstPass) {
      return false;
    }

    const isQrApp = /\bqr\b|barcode|バーコード/i.test(item.title);
    const isCleaner = /\bclean|cleaner|storage|クリーナー/i.test(item.title);
    const isVpn = /\bvpn\b|proxy|adblock|広告ブロック/i.test(item.title);

    if (isQrApp && qrPickedCount >= 1) return false;
    if (isCleaner && cleanerPickedCount >= 2) return false;
    if (isVpn && vpnPickedCount >= 2) return false;

    if (isQrApp) qrPickedCount++;
    if (isCleaner) cleanerPickedCount++;
    if (isVpn) vpnPickedCount++;

    usedBundles.add(item.bundleId);
    if (item.trackId) usedTrackIds.add(item.trackId);
    chartPickedCounts.set(item.chartKey, currentChartCount + 1);
    selectedCandidates.push(item);
    return true;
  };

  const usQuota = Math.ceil(limit / 2);
  // US Pass 1 (diverse genres) + Pass 2 (fill remaining US quota)
  for (const item of usCandidates) {
    if (selectedCandidates.length >= usQuota) break;
    tryPick(item, true);
  }
  for (const item of usCandidates) {
    if (selectedCandidates.length >= usQuota) break;
    tryPick(item, false);
  }

  // JP Pass 1 (diverse genres) + Pass 2 (fill remaining JP quota)
  for (const item of jpCandidates) {
    if (selectedCandidates.length >= limit) break;
    tryPick(item, true);
  }
  for (const item of jpCandidates) {
    if (selectedCandidates.length >= limit) break;
    tryPick(item, false);
  }

  // Final cross-region fallback if JP had fewer items than half
  for (const item of usCandidates) {
    if (selectedCandidates.length >= limit) break;
    tryPick(item, false);
  }

  // Enrich ONLY the final selected `<= limit` apps with App Store SSR HTML In-App Purchase tiers (bounded concurrency = 4)
  const iapConcurrency = 4;
  for (let offset = 0; offset < selectedCandidates.length; offset += iapConcurrency) {
    const batch = selectedCandidates.slice(offset, offset + iapConcurrency);
    await Promise.all(
      batch.map(async (cand) => {
        if (!cand.trackId) return;
        try {
          const detailUrl = `https://apps.apple.com/${cand.country}/app/id${cand.trackId}`;
          const res = await fetchWithTimeout(detailUrl, {}, 6500);
          if (!res.ok) return;
          const html = await res.text();
          const iap = parseAppStoreIapTiersFromHtml(html);
          if (iap.compactRange) {
            cand.rawMetric = `${cand.chartSublabel} #${cand.rank} · 内购 ${iap.compactRange}${cand.yearTag}`;
          }
          if (iap.summaryLine) {
            cand.summary = `${cand.summary} | 内购定价档位: ${iap.summaryLine}`;
          }
        } catch {
          // Gracefully preserve RSS + Lookup metadata if detail HTML fetch fails or is unmocked
        }
      })
    );
  }

  return selectedCandidates.map(
    ({
      score: _s,
      bundleId: _b,
      trackId: _t,
      country: _co,
      rank: _rk,
      chartSublabel: _cs,
      yearTag: _yt,
      chartKey: _c,
      indieHighlights: _ih,
      ...cleanItem
    }) => cleanItem
  );
}

// ============================================================================
// 3. GitHub 双轨独立配额：多语言 Trending 每日飙升榜 (10 条) + 近 7 日新锐 AI 开源黑马 (4 条)
// ============================================================================
const GH_TRENDING_LANGUAGES = ["", "typescript", "python", "rust", "go"] as const;

let ghTrendingMinDelayMs = 800;
let ghTrendingMaxDelayMs = 1200;

export function setExtraSourcesTimingForTests(
  overrides: {
    ghTrendingMinDelayMs?: number;
    ghTrendingMaxDelayMs?: number;
  } | null
): void {
  ghTrendingMinDelayMs = overrides?.ghTrendingMinDelayMs ?? 800;
  ghTrendingMaxDelayMs = overrides?.ghTrendingMaxDelayMs ?? 1200;
}

function sleepPoliteTrendingInterval(): Promise<void> {
  const span = Math.max(0, ghTrendingMaxDelayMs - ghTrendingMinDelayMs);
  const ms =
    ghTrendingMinDelayMs +
    (span > 0 ? Math.floor(Math.random() * (span + 1)) : 0);
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildGitHubTrendingUrl(lang: string): string {
  return lang
    ? `https://github.com/trending/${encodeURIComponent(lang)}?since=daily`
    : "https://github.com/trending?since=daily";
}

const GH_NOISE_PATTERN =
  /\b(gta|recompilation|cheat|hack|crack|leak|pirate|awesome-|interview|leetcode|roadmap|tutorial|course|curriculum|book|textbook|wallpaper|dotfiles|font|emulator|minecraft|roblox|pokemon|free-api|reverse-engineer)\b/i;

const GH_COMMERCIAL_AI_PATTERN =
  /\b(ai|agent|agents|llm|mcp|rag|voice|speech|tts|ocr|video|browser|scraper|crawl|workflow|automation|saas|crm|erp|billing|analytics|dashboard|editor|canvas|slides|pdf|markdown|email|seo|support|chat|copilot|sandbox|memory|eval|gateway|workspace|desktop|studio|sdk|platform|assistant)\b/i;

interface TrendingCandidateEntry {
  repoPath: string;
  url: string;
  description: string;
  langLabel: string;
  totalStars: number;
  starsToday: number;
}

export async function fetchGitHubTrending(
  trendingLimit = 10,
  breakoutLimit = 4,
  excludeUrls?: Set<string>
): Promise<RawFetchedItem[]> {
  const excludedLower = new Set(
    Array.from(excludeUrls ?? [], (u) => u.trim().toLowerCase())
  );
  const pickedLowerUrls = new Set<string>();
  const allTrendingStatsByUrl = new Map<
    string,
    { totalStars: number; starsToday: number }
  >();
  const trendingPicked: RawFetchedItem[] = [];
  const breakoutPicked: RawFetchedItem[] = [];

  const sevenDaysAgo = new Date(Date.now() - 7 * 86400 * 1000)
    .toISOString()
    .slice(0, 10);

  const fetchAllDailyTrendingPages = async (): Promise<string[]> => {
    const pages: string[] = [];
    for (let idx = 0; idx < GH_TRENDING_LANGUAGES.length; idx++) {
      if (idx > 0) {
        await sleepPoliteTrendingInterval();
      }
      const lang = GH_TRENDING_LANGUAGES[idx];
      try {
        const res = await fetchWithTimeout(
          buildGitHubTrendingUrl(lang),
          {},
          12000
        );
        if (res.ok) {
          pages.push(await res.text());
        }
      } catch {
        // 单个语言榜单超时或失败不影响其余语言池
      }
    }
    return pages;
  };

  const [trendingPagesRes, breakoutRes] = await Promise.allSettled([
    fetchAllDailyTrendingPages(),
    fetchWithTimeout(
      `https://api.github.com/search/repositories?q=created:>${sevenDaysAgo}+stars:>60&sort=stars&order=desc&per_page=40`,
      { headers: { Accept: "application/vnd.github+json" } },
      12000
    ),
  ]);

  // 3a. 独立配额池 A：多语言 GitHub Trending 每日飙升榜（按仓库 URL 去重并合并有效双指标）
  if (trendingPagesRes.status === "fulfilled" && trendingPagesRes.value.length > 0) {
    const candidateByLowerUrl = new Map<string, TrendingCandidateEntry>();

    for (const html of trendingPagesRes.value) {
      const articles =
        html.match(/<article class="Box-row"[\s\S]*?<\/article>/g) ?? [];
      addScannedCountFromExternal(articles.length);

      for (const art of articles) {
        const repoPath = art
          .match(/<h2[^>]*>[\s\S]*?<a[^>]+href="\/([^"\/]+\/[^"\/]+)"/)?.[1]
          ?.trim();
        if (!repoPath) continue;
        const repoUrl = `https://github.com/${repoPath}`;
        if (!isSafeHttpsUrl(repoUrl)) continue;
        const lowerUrl = repoUrl.toLowerCase();

        const descRaw =
          art.match(/<p[^>]*class="[^"]*col-9[^"]*"[^>]*>([\s\S]*?)<\/p>/)?.[1] ??
          art.match(/<p[^>]*>([\s\S]*?)<\/p>/)?.[1] ??
          "";
        const description = cleanText(descRaw);
        const lang =
          cleanText(
            art.match(
              /itemprop="programmingLanguage"[^>]*>([\s\S]*?)<\/span>/
            )?.[1] ?? ""
          ) || "Open Source";
        const starsTodayStr =
          art.match(/([\d,]+)\s+stars\s+today/i)?.[1] ?? "0";
        const starsToday = Number(starsTodayStr.replace(/,/g, "")) || 0;
        const totalStarsStr =
          art.match(/href="\/[^"]+\/stargazers"[^>]*>([\s\S]*?)<\/a>/)?.[1] ??
          "";
        const totalStars =
          Number(cleanText(totalStarsStr).replace(/,/g, "")) || starsToday;

        const prevStats = allTrendingStatsByUrl.get(lowerUrl);
        allTrendingStatsByUrl.set(lowerUrl, {
          totalStars: Math.max(prevStats?.totalStars ?? 0, totalStars),
          starsToday: Math.max(prevStats?.starsToday ?? 0, starsToday),
        });

        if (excludedLower.has(lowerUrl)) continue;
        const blob = `${repoPath} ${description}`;
        if (GH_NOISE_PATTERN.test(blob)) continue;

        const existing = candidateByLowerUrl.get(lowerUrl);
        if (existing) {
          existing.totalStars = Math.max(existing.totalStars, totalStars);
          existing.starsToday = Math.max(existing.starsToday, starsToday);
          if (!existing.description && description) {
            existing.description = description;
          }
          if (
            existing.langLabel === "Open Source" &&
            lang !== "Open Source"
          ) {
            existing.langLabel = lang;
          }
          continue;
        }

        candidateByLowerUrl.set(lowerUrl, {
          repoPath,
          url: repoUrl,
          description,
          langLabel: lang,
          totalStars,
          starsToday,
        });
      }
    }

    const sortedTrending = Array.from(candidateByLowerUrl.values())
      .sort(
        (a, b) => b.starsToday - a.starsToday || b.totalStars - a.totalStars
      )
      .slice(0, trendingLimit);

    for (const entry of sortedTrending) {
      pickedLowerUrls.add(entry.url.toLowerCase());
      const githubStats: GitHubStats = {
        totalStars: entry.totalStars,
        starsDelta: entry.starsToday,
        deltaKind: "today",
      };
      trendingPicked.push({
        title: entry.description
          ? `${entry.repoPath} — ${truncateAtWordBoundary(entry.description, 220)}`
          : entry.repoPath,
        summary: `GitHub Trending Daily (${entry.langLabel}, ★ ${entry.totalStars.toLocaleString("en-US")}, +${entry.starsToday.toLocaleString("en-US")} stars today): ${
          entry.description || entry.repoPath
        }`,
        url: entry.url,
        sourcePlatform: "github",
        sourceSublabel: "GitHub Trending",
        rawMetric: `★ ${formatCompactCount(entry.totalStars)} (+${formatDeltaCount(entry.starsToday)} 今日)`,
        publishedAt: new Date().toISOString(),
        githubStats,
      });
    }
  }

  // 3b. 独立配额池 B：近 7 天新诞生的高星爆发 AI / 工具仓库（专挖超早期可商业化黑马）
  if (breakoutRes.status === "fulfilled" && breakoutRes.value.ok) {
    const json = (await breakoutRes.value.json()) as {
      items?: Array<{
        full_name: string;
        html_url: string;
        description?: string | null;
        stargazers_count?: number;
        language?: string | null;
        homepage?: string | null;
        topics?: string[];
        license?: { spdx_id?: string | null } | null;
        created_at?: string;
      }>;
    };

    const items = json.items ?? [];
    addScannedCountFromExternal(items.length);

    const breakoutCandidates: Array<RawFetchedItem & { rankScore: number }> = [];
    const seenBreakoutLower = new Set<string>();

    for (const repo of items) {
      const repoUrl = repo.html_url;
      if (!repoUrl || !isSafeHttpsUrl(repoUrl)) continue;
      const lowerUrl = repoUrl.toLowerCase();
      if (
        excludedLower.has(lowerUrl) ||
        pickedLowerUrls.has(lowerUrl) ||
        seenBreakoutLower.has(lowerUrl)
      ) {
        continue;
      }

      const desc = (repo.description ?? "").trim();
      if (desc.length < 20) continue;
      const topicsStr = (repo.topics ?? []).join(" ");
      const blob = `${repo.full_name} ${desc} ${topicsStr}`;

      if (GH_NOISE_PATTERN.test(blob)) continue;
      if (!GH_COMMERCIAL_AI_PATTERN.test(blob)) continue;

      const stars = repo.stargazers_count ?? 0;
      const licenseId = repo.license?.spdx_id ?? "";
      const isPermissive = /^(MIT|Apache-2\.0|BSD-2-Clause|BSD-3-Clause|ISC)$/i.test(
        licenseId
      );
      const hasDemoSite = Boolean(
        repo.homepage &&
          isSafeHttpsUrl(repo.homepage) &&
          !/github\.com/i.test(repo.homepage)
      );

      const rankScore =
        stars * 0.85 + (isPermissive ? 35 : 0) + (hasDemoSite ? 20 : 0);

      const trendingMatch = allTrendingStatsByUrl.get(lowerUrl);
      let githubStats: GitHubStats;
      let rawMetric: string;
      const createdTs = repo.created_at ? Date.parse(repo.created_at) : NaN;
      const ageDays = Number.isFinite(createdTs)
        ? Math.max(1, (Date.now() - createdTs) / (86400 * 1000))
        : 7;

      if (trendingMatch && trendingMatch.starsToday > 0) {
        const mergedTotal = Math.max(stars, trendingMatch.totalStars);
        githubStats = {
          totalStars: mergedTotal,
          starsDelta: trendingMatch.starsToday,
          deltaKind: "today",
        };
        rawMetric = `★ ${formatCompactCount(mergedTotal)} (+${formatDeltaCount(trendingMatch.starsToday)} 今日)`;
      } else {
        const starsPerDay = Math.max(1, Math.round(stars / ageDays));
        githubStats = {
          totalStars: stars,
          starsDelta: starsPerDay,
          deltaKind: "per_day",
        };
        rawMetric = `★ ${formatCompactCount(stars)} (+${formatDeltaCount(starsPerDay)}/日)`;
      }

      seenBreakoutLower.add(lowerUrl);
      breakoutCandidates.push({
        title: `${repo.full_name} — ${truncateAtWordBoundary(desc, 220)}`,
        summary: `7-Day Breakout Open-Source Repo (${
          repo.language ?? "AI"
        }, ★ ${stars}, License: ${licenseId || "Custom"}${
          hasDemoSite ? `, Website: ${repo.homepage}` : ""
        }): ${desc}`,
        url: repoUrl,
        sourcePlatform: "github",
        sourceSublabel: "GitHub 7日新锐",
        rawMetric,
        publishedAt: repo.created_at || new Date().toISOString(),
        githubStats,
        launchMeta: {
          ...(hasDemoSite && repo.homepage
            ? { productUrl: repo.homepage.trim() }
            : {}),
          discussionUrl: repoUrl,
          ...(repo.created_at ? { launchedAt: repo.created_at } : {}),
          ageDays: Math.max(1, Math.round(ageDays)),
          ageKind: "repo_created",
        },
        rankScore,
      });
    }

    breakoutCandidates
      .sort((a, b) => b.rankScore - a.rankScore)
      .slice(0, breakoutLimit)
      .forEach(({ rankScore: _r, ...item }) => breakoutPicked.push(item));
  }

  return [...trendingPicked, ...breakoutPicked];
}

function formatCompactCount(n: number): string {
  const safe = Math.max(0, Math.round(n));
  if (safe >= 1000) return `${(safe / 1000).toFixed(1)}k`;
  return String(safe);
}

function formatDeltaCount(n: number): string {
  const safe = Math.max(0, Math.round(n));
  if (safe >= 10_000) return `${(safe / 1000).toFixed(1)}k`;
  return safe.toLocaleString("en-US");
}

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
    for (const settled of [catalogRes, homeRes]) {
      if (settled.status !== "fulfilled" || !settled.value.ok) continue;
      const html = await settled.value.text();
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
    }

    const excludedLower = new Set(
      Array.from(excludeUrls ?? [], (u) => u.trim().toLowerCase().replace(/\/+$/, ""))
    );

    const eligible = Array.from(mergedBySlug.values())
      .filter((card) => {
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
      })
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

// ============================================================================
// 5. Skool Discovery 付费订阅榜（公开精确 `付费会员数 × 月费 = 真实订阅 MRR`，专筛 AI 自动化 / SaaS / 出海工作流）
// ============================================================================
export const DEFAULT_SKOOL_SEARCH_QUERIES = [
  "",
  "ai automation",
  "saas",
  "ai agents",
  "shopify",
  "nocode",
  "claude code",
] as const;

const SKOOL_BUILDER_RE =
  /\b(ai\b|agent|agents|agentic|automation|automate|n8n|make\.com|zapier|saas|micro[\s-]?saas|software|app|apps|shopify|ecom|ecommerce|nocode|no[\s-]?code|low[\s-]?code|claude|gpt|llm|rag|mcp|cursor|coding|developer|dev\b|workflow|workflows|b2b|outbound|cold\s+email|seo|lead\s+gen|crm|ghl|gohighlevel|scraper|scraping|api|voice\s+ai|ai\s+video)\b/i;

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

    for (let offset = 0; offset < queries.length; offset += concurrency) {
      const batchQueries = queries.slice(offset, offset + concurrency);
      await Promise.all(
        batchQueries.map(async (q) => {
          try {
            const url = q
              ? `https://www.skool.com/discovery?q=${encodeURIComponent(q)}`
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
        })
      );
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
