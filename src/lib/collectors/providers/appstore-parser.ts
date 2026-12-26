import { cleanText } from "../shared/html-text";
import { isSafePublicHttpUrl } from "../shared/http-ssrf";
import type { RawFetchedItem } from "../shared/types";

export const BIG_TECH_PUBLISHER_PATTERN =
  /\b(Google|Microsoft|Apple|Adobe|Dropbox|Meta|Facebook|Instagram|WhatsApp|Snap\s*,?\s*Inc|Snapchat|Spotify|Netflix|Disney|Hulu|YouTube|Twitch|Discord|Telegram|Pinterest|Reddit|X\s+Corp|Uber|Airbnb|Booking\.com|Expedia|Amazon|Blink|Ring|OpenAI|Anthropic|Perplexity|xAI|Notion|Evernote|Bending Spoons|Codeway|HubX|Aiby|Apalon|Maple Media|Grammarly|Zoom|Cisco|Webex|Symantec|Norton|LifeLock|McAfee|Avast|Gen Digital|Kaspersky|Bitdefender|Malwarebytes|Nordsec|NordVPN|ExpressVPN|Surfshark|Kape|Proton|1Password|AgileBits|LastPass|Dashlane|Bitwarden|Yahoo|LY Corporation|LINE|Rakuten|SoftBank|NTT|KDDI|Docomo|Sony|Nintendo|Canon|Epson|HP Inc|Brother|ByteDance|TikTok|Tencent|WeChat|Alibaba|Baidu|Bilibili|Kuaishou|WPS|Kingsoft|CamScanner|INTSIG|Goodnotes|Notability|Ginger Labs|Todoist|Doist|Trello|Atlassian|Asana|Monday\.com|Canva|Autodesk|Intuit|Square|Block,\s*Inc|PayPal|Verizon|AT&T|T-Mobile|Opera|Mozilla|Brave Software|Cloudflare|Termius|Panic,\s*Inc|Readdle|Scanner Pro|onenote|outlook|Lightricks|PicsArt|VSCO|Meitu|Snow Corp|GoPro|Insta360|DJI|Shutterfly|Photoroom|CyberLink|Wondershare|InShot|Strava|MyFitnessPal|Peloton|Fitbit|Garmin|Calm\.com|Headspace|Noom|WW International|WeightWatchers|Flo Health|Oura|WHOOP|AllTrails|Nike|Adidas|Under Armour|Planet Fitness|Yazio|BetterMe|asken|FiNC|Duolingo|Babbel|Rosetta Stone|Quizlet|Photomath|Chegg|Coursera|Udemy|Kahoot|Brainly|Kumon|Khan Academy|Busuu|Memrise|JoyTunes|Simply\s+Ltd|Yousician|Age of Learning|Benesse|Recruit\s+Co|Monokakido|Slack|Salesforce|HubSpot|DocuSign|Shopify|LinkedIn|Indeed|Zendesk|Freshworks|Zoho|Box,\s*Inc|Citrix|Omnissa|VMware|RingCentral|TeamViewer|AnyDesk|Smartsheet|Airtable|Miro|Figma|Calendly|Expensify|Workday|SAP\s+SE|Oracle|ServiceNow|Sansan|freee|Money Forward|Chatwork|Cybozu)\b|(?:物書堂|マネーフォワード|スタディサプリ|あすけん)/i;

export const BIG_TECH_APP_TITLE_PATTERN =
  /^(ChatGPT|Claude|Google\b|Microsoft\b|Dropbox|Adobe\b|Notion|Grammarly|Zoom|1Password|NordVPN|ExpressVPN|Surfshark|McAfee|Norton|Snapchat|Spotify|Netflix|Disney\+|Hulu|YouTube|Twitch|Discord|Telegram|WhatsApp|Pinterest|Reddit|LINE\b|Yahoo|PayPay|楽天|マイナポータル|Grok|Perplexity|CapCut|Facetune|Photoleap|Videoleap|Picsart|VSCO|BeautyPlus|SNOW\b|EPIK\b|Filmora|InShot|Strava|MyFitnessPal|Peloton|Fitbit|Garmin|Calm\b|Headspace|Noom|Flo\b|AllTrails|あすけん|Duolingo|Babbel|Quizlet|Photomath|Coursera|Udemy|Kahoot|Simply Piano|スタディサプリ|Slack|Salesforce|HubSpot|DocuSign|Shopify|LinkedIn|Indeed|Teams\b|QuickBooks|Xero|freee|マネーフォワード|Chatwork|Eight\b)/i;

export const HARDWARE_COMPANION_PATTERN =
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

export interface ItunesRssEntry {
  "im:name"?: { label?: string };
  "im:artist"?: { label?: string };
  summary?: { label?: string };
  id?: {
    label?: string;
    attributes?: { "im:id"?: string; "im:bundleId"?: string };
  };
  "im:releaseDate"?: { label?: string };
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

export type AppStoreCandidate = RawFetchedItem & {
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

export function selectDiverseAppStoreCandidates(
  usCandidates: AppStoreCandidate[],
  jpCandidates: AppStoreCandidate[],
  limit: number
): AppStoreCandidate[] {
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
  for (const item of usCandidates) {
    if (selectedCandidates.length >= usQuota) break;
    tryPick(item, true);
  }
  for (const item of usCandidates) {
    if (selectedCandidates.length >= usQuota) break;
    tryPick(item, false);
  }
  for (const item of jpCandidates) {
    if (selectedCandidates.length >= limit) break;
    tryPick(item, true);
  }
  for (const item of jpCandidates) {
    if (selectedCandidates.length >= limit) break;
    tryPick(item, false);
  }
  for (const item of usCandidates) {
    if (selectedCandidates.length >= limit) break;
    tryPick(item, false);
  }

  return selectedCandidates;
}
