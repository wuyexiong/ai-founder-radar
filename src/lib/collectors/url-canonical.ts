import type { RawFetchedItem } from "@/lib/collectors/sources";
import type { SourcePlatform } from "@/types/signal";

const TRACKING_PARAM_EXACT = new Set([
  "ref",
  "ref_src",
  "ref_url",
  "source",
  "via",
  "s",
  "si",
  "t",
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "yclid",
  "igsh",
  "igshid",
  "share_id",
  "feature",
  "pp",
  "_hsenc",
  "_hsmi",
  "trk",
  "mkt_tok",
  "uo",
  "mt",
  "ign-mpt",
  "pt",
  "ct",
]);

const TWO_PART_PUBLIC_SUFFIXES = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.cn",
  "net.cn",
  "org.cn",
  "co.jp",
  "ne.jp",
  "or.jp",
  "com.au",
  "net.au",
  "com.br",
  "co.kr",
  "com.tw",
  "com.sg",
  "com.hk",
  "co.in",
  "co.nz",
  "com.mx",
  "com.tr",
  "com.ar",
]);

/**
 * Domains where different products share one host via path segments —
 * NEVER collapse these to a bare domain key.
 */
const PATH_SCOPED_MULTI_PRODUCT_HOSTS = new Set([
  "producthunt.com",
  "news.ycombinator.com",
  "reddit.com",
  "old.reddit.com",
  "np.reddit.com",
  "redd.it",
  "indiehackers.com",
  "trustmrr.com",
  "acquire.com",
  "app.acquire.com",
  "microns.io",
  "skool.com",
  "github.com",
  "gist.github.com",
  "gitlab.com",
  "bitbucket.org",
  "apps.apple.com",
  "itunes.apple.com",
  "play.google.com",
  "chromewebstore.google.com",
  "chrome.google.com",
  "x.com",
  "twitter.com",
  "medium.com",
  "dev.to",
  "hashnode.dev",
  "notion.so",
  "gumroad.com",
  "lemonsqueezy.com",
  "huggingface.co",
  "npmjs.com",
  "pypi.org",
  "youtube.com",
  "youtu.be",
  "vimeo.com",
  "loom.com",
  "linkedin.com",
  "facebook.com",
  "instagram.com",
  "tiktok.com",
  "discord.gg",
  "discord.com",
  "t.me",
  "linktr.ee",
  "bit.ly",
  "t.co",
  "tinyurl.com",
  "forms.gle",
  "docs.google.com",
  "drive.google.com",
  "itch.io",
  "kickstarter.com",
]);

/**
 * Multi-tenant hosting root domains where each subdomain is a distinct product
 * (e.g., `alpha.vercel.app` vs `beta.vercel.app` must keep full subdomain key).
 */
const SUBDOMAIN_HOSTING_ROOTS = new Set([
  "vercel.app",
  "netlify.app",
  "pages.dev",
  "workers.dev",
  "fly.dev",
  "onrender.com",
  "herokuapp.com",
  "railway.app",
  "replit.app",
  "github.io",
  "gitlab.io",
  "streamlit.app",
  "hf.space",
  "webflow.io",
  "framer.website",
  "framer.ai",
  "carrd.co",
  "substack.com",
  "wordpress.com",
  "blogspot.com",
  "notion.site",
  "gumroad.com",
  "lemonsqueezy.com",
  "shopify.com",
  "myshopify.com",
  "bubbleapps.io",
]);

const STRIPPABLE_PRODUCT_SUBDOMAINS = new Set([
  "www",
  "app",
  "get",
  "try",
  "use",
  "my",
  "beta",
  "alpha",
  "web",
  "go",
  "launch",
  "docs",
  "blog",
  "pricing",
  "shop",
  "store",
  "dashboard",
  "studio",
  "cloud",
  "api",
  "m",
]);

export const PLATFORM_COMMERCIAL_PRIORITY: Readonly<
  Record<SourcePlatform, number>
> = {
  trustmrr: 100,
  acquire: 95,
  microns: 93,
  appstore: 90,
  skool: 88,
  producthunt: 80,
  indiehackers: 75,
  github: 70,
  hackernews: 65,
  reddit: 60,
};

const PLATFORM_SHORT_BADGE: Readonly<Record<SourcePlatform, string>> = {
  trustmrr: "TrustMRR",
  acquire: "Acquire",
  microns: "Microns",
  appstore: "App Store",
  skool: "Skool",
  producthunt: "PH",
  indiehackers: "IH",
  github: "GitHub",
  hackernews: "HN",
  reddit: "Reddit",
};

export const MILESTONE_ELIGIBLE_PLATFORMS = new Set<SourcePlatform>([
  "trustmrr",
  "acquire",
  "microns",
  "skool",
  "appstore",
]);

export const CROSS_SOURCE_RECENT_WINDOW_DAYS = 3;
export const MILESTONE_MIN_AGE_DAYS = 30;

function normalizeHostname(rawHostname: string): string {
  let host = rawHostname.trim().toLowerCase().replace(/\.$/, "");
  if (host.startsWith("www.")) {
    host = host.slice(4);
  }
  if (host === "old.reddit.com" || host === "np.reddit.com" || host === "m.reddit.com") {
    host = "reddit.com";
  }
  if (host === "mobile.twitter.com" || host === "twitter.com") {
    host = "x.com";
  }
  return host;
}

function getRegistrableDomain(host: string): string {
  const parts = host.split(".").filter(Boolean);
  if (parts.length <= 2) return host;
  const lastTwo = parts.slice(-2).join(".");
  if (TWO_PART_PUBLIC_SUFFIXES.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join(".");
  }
  return lastTwo;
}

function isTrackingParam(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower.startsWith("utm_")) return true;
  return TRACKING_PARAM_EXACT.has(lower);
}

/**
 * Canonicalizes an external HTTP/HTTPS URL for deterministic deduplication:
 * - Unifies protocol (`http:` -> `https:`)
 * - Lowercases hostname & strips `www.` / mobile Reddit aliases
 * - Strips tracking query params (`utm_*`, `ref`, `fbclid`, `gclid`, `via`, `s`, etc.)
 * - Sorts remaining meaningful query params (preserving HN `?id=...`, Play Store `?id=...`)
 * - Strips `#fragment` and trailing slashes
 * - Normalizes GitHub `owner/repo` casing & trailing `.git`
 */
export function canonicalizeUrl(rawUrl: string | null | undefined): string {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return trimmed;
  }

  const host = normalizeHostname(parsed.hostname);
  if (!host) return trimmed;

  const isLocalHost =
    host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  const protocol = isLocalHost ? parsed.protocol : "https:";
  const port =
    parsed.port && parsed.port !== "80" && parsed.port !== "443"
      ? `:${parsed.port}`
      : "";

  let pathname = parsed.pathname.replace(/\/{2,}/g, "/").replace(/\/+$/, "");

  if (host === "github.com") {
    const segs = pathname.split("/").filter(Boolean);
    if (segs.length >= 2) {
      const owner = segs[0]!.toLowerCase();
      const repo = segs[1]!.toLowerCase().replace(/\.git$/i, "");
      const rest = segs.slice(2);
      pathname = `/${[owner, repo, ...rest].join("/")}`;
    } else if (segs.length === 1) {
      pathname = `/${segs[0]!.toLowerCase()}`;
    }
  } else if (host === "itunes.apple.com" || host === "apps.apple.com") {
    // Preserve path structure while unifying country/app casing
    pathname = pathname.replace(/\/+$/, "");
  }

  const keptParams: Array<[string, string]> = [];
  parsed.searchParams.forEach((value, key) => {
    if (!isTrackingParam(key)) {
      keptParams.push([key, value]);
    }
  });
  keptParams.sort((a, b) =>
    a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])
  );

  const search =
    keptParams.length > 0
      ? `?${new URLSearchParams(keptParams).toString()}`
      : "";

  return `${protocol}//${host}${port}${pathname}${search}`;
}

/**
 * Extracts Apple's canonical numeric App Store track ID (5–15 digits) from an
 * `apps.apple.com` / `itunes.apple.com` URL (with optional query or `#milestone-*`
 * fragment) or a raw numeric `im:id` string.
 */
export function extractAppStoreTrackId(
  rawUrlOrId: string | null | undefined
): string | null {
  if (!rawUrlOrId || typeof rawUrlOrId !== "string") return null;
  const trimmed = rawUrlOrId.trim();
  if (!trimmed) return null;
  if (/^\d{5,15}$/.test(trimmed)) return trimmed;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    const host = normalizeHostname(parsed.hostname);
    if (host !== "apps.apple.com" && host !== "itunes.apple.com") {
      return null;
    }
    const idMatch = parsed.pathname.match(/\/id(\d{5,15})(?:\/|$)/i);
    return idMatch?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * Extracts a canonical product identity key from a single URL, strictly distinguishing
 * standalone product domains from community/aggregator/multi-tenant hosts so unrelated
 * products hosted on the same platform never collide.
 */
export function extractProductKeyFromUrl(
  rawUrl: string | null | undefined
): string | null {
  const canonical = canonicalizeUrl(rawUrl);
  if (!canonical) return null;

  let parsed: URL;
  try {
    parsed = new URL(canonical);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  const host = normalizeHostname(parsed.hostname);
  if (!host) return null;

  const segments = parsed.pathname.split("/").filter(Boolean);

  // 1. GitHub repository identity: `github:<owner>/<repo>`
  if (host === "github.com") {
    if (segments.length >= 2) {
      const owner = segments[0]!.toLowerCase();
      const repo = segments[1]!.toLowerCase().replace(/\.git$/i, "");
      if (
        owner &&
        repo &&
        owner !== "trending" &&
        owner !== "topics" &&
        owner !== "explore" &&
        owner !== "search"
      ) {
        return `github:${owner}/${repo}`;
      }
    }
    return `url:${canonical}`;
  }

  // 2. Apple App Store identity: `appstore:id<digits>` (unifies US/JP regional URLs for same app)
  if (host === "apps.apple.com" || host === "itunes.apple.com") {
    const trackId = extractAppStoreTrackId(canonical);
    if (trackId) {
      return `appstore:id${trackId}`;
    }
    return `url:${canonical}`;
  }

  // 3. Google Play Store identity
  if (host === "play.google.com") {
    const appId = parsed.searchParams.get("id")?.trim().toLowerCase();
    if (appId) return `playstore:${appId}`;
    return `url:${canonical}`;
  }

  // 4. Product Hunt post/product identity
  if (host === "producthunt.com") {
    if (
      segments.length >= 2 &&
      (segments[0] === "posts" || segments[0] === "products")
    ) {
      return `ph:${segments[1]!.toLowerCase()}`;
    }
    return `url:${canonical}`;
  }

  // 5. Hacker News item identity
  if (host === "news.ycombinator.com") {
    const itemId = parsed.searchParams.get("id")?.trim();
    if (itemId && /^\d+$/.test(itemId)) {
      return `hn:${itemId}`;
    }
    return `url:${canonical}`;
  }

  // 6. Reddit post identity
  if (host === "reddit.com" || host === "redd.it") {
    if (host === "redd.it" && segments[0]) {
      return `reddit:${segments[0].toLowerCase()}`;
    }
    const commentsIdx = segments.indexOf("comments");
    if (commentsIdx >= 0 && segments[commentsIdx + 1]) {
      return `reddit:${segments[commentsIdx + 1]!.toLowerCase()}`;
    }
    return `url:${canonical}`;
  }

  // 7. TrustMRR startup identity
  if (host === "trustmrr.com") {
    if (segments[0] === "startup" && segments[1]) {
      return `trustmrr:${segments[1].toLowerCase()}`;
    }
    return `url:${canonical}`;
  }

  // 8. Acquire listing identity
  if (host === "acquire.com" || host === "app.acquire.com") {
    if (
      (segments[0] === "startup" || segments[0] === "listings") &&
      segments[1]
    ) {
      return `acquire:${segments[1].toLowerCase()}`;
    }
    return `url:${canonical}`;
  }

  // 9. Indie Hackers post/product identity
  if (host === "indiehackers.com") {
    if (
      (segments[0] === "post" || segments[0] === "product") &&
      segments[1]
    ) {
      return `ih:${segments[1].toLowerCase()}`;
    }
    return `url:${canonical}`;
  }

  // 9b. Microns.io startup listing identity
  if (host === "microns.io") {
    if (segments[0] === "startup-listings" && segments[1]) {
      return `microns:${segments[1].toLowerCase()}`;
    }
    return `url:${canonical}`;
  }

  // 9c. Skool community identity (`https://www.skool.com/<slug>` or `/<slug>/about`)
  if (host === "skool.com") {
    const first = segments[0]?.toLowerCase();
    if (
      first &&
      first !== "discovery" &&
      first !== "pricing" &&
      first !== "login" &&
      first !== "signup" &&
      !first.startsWith("@")
    ) {
      return `skool:${first}`;
    }
    return `url:${canonical}`;
  }

  // 10. Other path-scoped community/social/marketplace domains -> keep full canonical URL
  if (PATH_SCOPED_MULTI_PRODUCT_HOSTS.has(host)) {
    return `url:${canonical}`;
  }

  const rootDomain = getRegistrableDomain(host);
  if (PATH_SCOPED_MULTI_PRODUCT_HOSTS.has(rootDomain)) {
    return `url:${canonical}`;
  }

  // 11. Multi-tenant subdomain hosting (e.g. `foo.vercel.app`, `bar.github.io`, `baz.substack.com`)
  if (SUBDOMAIN_HOSTING_ROOTS.has(rootDomain)) {
    if (host === rootDomain) {
      return `url:${canonical}`;
    }
    return `subdomain:${host}`;
  }

  // 12. Standalone product domain: strip standard product prefixes (`app.`, `get.`, `try.`, etc.)
  const subdomainPart =
    host === rootDomain ? "" : host.slice(0, -(rootDomain.length + 1));
  if (
    !subdomainPart ||
    subdomainPart
      .split(".")
      .every((label) => STRIPPABLE_PRODUCT_SUBDOMAINS.has(label))
  ) {
    return `domain:${rootDomain}`;
  }

  // Distinct non-generic subdomain on a standalone domain -> keep full hostname
  return `domain:${host}`;
}

export interface ProductKeyInput {
  url?: string | null;
  productUrl?: string | null;
  discussionUrl?: string | null;
}

function isStrongProductIdentityKey(key: string): boolean {
  return (
    key.startsWith("domain:") ||
    key.startsWith("subdomain:") ||
    key.startsWith("github:") ||
    key.startsWith("appstore:") ||
    key.startsWith("playstore:")
  );
}

/**
 * Resolves the primary canonical product key for a signal/candidate, prioritizing
 * standalone product domains (`productUrl`) over community thread URLs.
 */
export function extractCanonicalProductKey(
  input: ProductKeyInput
): string | null {
  const productKey = input.productUrl
    ? extractProductKeyFromUrl(input.productUrl)
    : null;
  if (productKey && isStrongProductIdentityKey(productKey)) {
    return productKey;
  }

  const urlKey = input.url ? extractProductKeyFromUrl(input.url) : null;
  if (urlKey && isStrongProductIdentityKey(urlKey)) {
    return urlKey;
  }

  return (
    productKey ??
    urlKey ??
    (input.discussionUrl ? extractProductKeyFromUrl(input.discussionUrl) : null)
  );
}

/**
 * Returns all applicable canonical product keys (primary + secondary) for cross-source matching.
 */
export function extractAllProductKeys(input: ProductKeyInput): string[] {
  const keys = new Set<string>();
  const primary = extractCanonicalProductKey(input);
  if (primary) keys.add(primary);

  for (const candidateUrl of [input.productUrl, input.url, input.discussionUrl]) {
    const key = extractProductKeyFromUrl(candidateUrl);
    if (key) keys.add(key);
  }
  return Array.from(keys);
}

export function buildCrossVerifiedSublabel(
  baseSublabel: string,
  extraPlatforms: readonly SourcePlatform[]
): string {
  const cleanBase = baseSublabel
    .replace(/\s*·\s*\+[^·]+?(?:交叉验证|交叉驗證|Cross-verified|クロス検証)\s*$/i, "")
    .trim();
  const badges = Array.from(
    new Set(
      extraPlatforms
        .map((p) => PLATFORM_SHORT_BADGE[p])
        .filter((b): b is string => Boolean(b))
    )
  );
  if (badges.length === 0) return cleanBase || baseSublabel;
  const suffix = `+${badges.join("/")} 交叉验证`;
  return cleanBase ? `${cleanBase} · ${suffix}` : suffix;
}

export function buildMilestoneSublabel(baseSublabel: string): string {
  const cleanBase = baseSublabel
    .replace(/\s*·\s*(?:增长里程碑|成長里程碑|Growth Milestone|成長マイルストーン)\s*$/i, "")
    .trim();
  return cleanBase ? `${cleanBase} · 增长里程碑` : "增长里程碑";
}

export interface MergedBatchCandidate {
  item: RawFetchedItem;
  canonicalUrl: string;
  productKey: string | null;
  allProductKeys: string[];
  mergedPlatforms: SourcePlatform[];
  scoreBoost: number;
}

function pickPrimaryCandidate(
  current: RawFetchedItem,
  incoming: RawFetchedItem
): { primary: RawFetchedItem; secondary: RawFetchedItem } {
  const curPrio = PLATFORM_COMMERCIAL_PRIORITY[current.sourcePlatform] ?? 50;
  const incPrio = PLATFORM_COMMERCIAL_PRIORITY[incoming.sourcePlatform] ?? 50;
  if (incPrio > curPrio) {
    return { primary: incoming, secondary: current };
  }
  return { primary: current, secondary: incoming };
}

function mergeLaunchMeta(
  primary: RawFetchedItem,
  secondary: RawFetchedItem
): RawFetchedItem["launchMeta"] {
  const pMeta = primary.launchMeta ?? {};
  const sMeta = secondary.launchMeta ?? {};

  const secondaryUrlKey = extractProductKeyFromUrl(secondary.url);
  const inferredProductUrl =
    pMeta.productUrl ||
    sMeta.productUrl ||
    (secondaryUrlKey && isStrongProductIdentityKey(secondaryUrlKey)
      ? secondary.url
      : undefined);

  const inferredDiscussionUrl =
    pMeta.discussionUrl ||
    sMeta.discussionUrl ||
    (secondaryUrlKey && !isStrongProductIdentityKey(secondaryUrlKey)
      ? secondary.url
      : undefined);

  const merged = {
    ...sMeta,
    ...pMeta,
    ...(inferredProductUrl ? { productUrl: inferredProductUrl } : {}),
    ...(inferredDiscussionUrl ? { discussionUrl: inferredDiscussionUrl } : {}),
  };

  return Object.keys(merged).length > 0 ? merged : undefined;
}

/**
 * Collapses same-batch duplicates sharing a canonical URL or canonical product key
 * into a single higher-confidence signal before LLM distillation:
 * - Retains the highest commercial-value primary platform
 * - Fuses cross-source verification tag into `sourceSublabel` & secondary context into `summary`
 * - Computes a bounded `scoreBoost` (+0.3 for 1 extra source, +0.5 cap for >= 2 extra sources)
 */
export function mergeCrossSourceBatchCandidates(
  candidates: readonly RawFetchedItem[]
): MergedBatchCandidate[] {
  interface GroupEntry {
    primary: RawFetchedItem;
    canonicalUrl: string;
    productKey: string | null;
    allKeys: Set<string>;
    extraPlatforms: SourcePlatform[];
    crossNotes: string[];
  }

  const groups: GroupEntry[] = [];
  const keyToGroupIndex = new Map<string, number>();

  for (const raw of candidates) {
    if (!raw?.url) continue;
    const canonicalUrl = canonicalizeUrl(raw.url);
    const allKeys = extractAllProductKeys({
      url: raw.url,
      productUrl: raw.launchMeta?.productUrl,
      discussionUrl: raw.launchMeta?.discussionUrl,
    });
    const lookupKeys = Array.from(
      new Set([...(canonicalUrl ? [`curl:${canonicalUrl}`] : []), ...allKeys])
    );

    let matchedIdx: number | undefined;
    for (const k of lookupKeys) {
      const idx = keyToGroupIndex.get(k);
      if (idx !== undefined) {
        matchedIdx = idx;
        break;
      }
    }

    if (matchedIdx === undefined) {
      const newIdx = groups.length;
      const entry: GroupEntry = {
        primary: {
          ...raw,
          launchMeta: raw.launchMeta ? { ...raw.launchMeta } : undefined,
        },
        canonicalUrl,
        productKey: extractCanonicalProductKey({
          url: raw.url,
          productUrl: raw.launchMeta?.productUrl,
          discussionUrl: raw.launchMeta?.discussionUrl,
        }),
        allKeys: new Set(allKeys),
        extraPlatforms: [],
        crossNotes: [],
      };
      groups.push(entry);
      for (const k of lookupKeys) {
        keyToGroupIndex.set(k, newIdx);
      }
      continue;
    }

    const group = groups[matchedIdx]!;
    const { primary, secondary } = pickPrimaryCandidate(group.primary, raw);
    const mergedMeta = mergeLaunchMeta(primary, secondary);

    group.primary = {
      ...primary,
      launchMeta: mergedMeta,
    };
    group.canonicalUrl = canonicalizeUrl(group.primary.url);
    group.productKey =
      extractCanonicalProductKey({
        url: group.primary.url,
        productUrl: group.primary.launchMeta?.productUrl,
        discussionUrl: group.primary.launchMeta?.discussionUrl,
      }) ?? group.productKey;

    if (secondary.sourcePlatform !== group.primary.sourcePlatform) {
      if (!group.extraPlatforms.includes(secondary.sourcePlatform)) {
        group.extraPlatforms.push(secondary.sourcePlatform);
      }
      const badge = PLATFORM_SHORT_BADGE[secondary.sourcePlatform];
      const metricSnippet = secondary.rawMetric?.trim() || secondary.sourceSublabel?.trim();
      if (metricSnippet) {
        group.crossNotes.push(`${badge}: ${metricSnippet}`);
      }
    }

    for (const k of allKeys) {
      group.allKeys.add(k);
    }
    for (const k of lookupKeys) {
      keyToGroupIndex.set(k, matchedIdx);
    }
  }

  return groups.map((g) => {
    const extraCount = g.extraPlatforms.length;
    const scoreBoost =
      extraCount >= 2 ? 0.5 : extraCount === 1 ? 0.3 : 0;

    let finalItem = g.primary;
    if (extraCount > 0) {
      const crossLabel = buildCrossVerifiedSublabel(
        g.primary.sourceSublabel,
        g.extraPlatforms
      );
      const crossSummaryPrefix =
        g.crossNotes.length > 0
          ? `[Cross-verified across sources: ${g.crossNotes.join(" | ")}] `
          : "";
      finalItem = {
        ...g.primary,
        sourceSublabel: crossLabel,
        summary: crossSummaryPrefix
          ? `${crossSummaryPrefix}${g.primary.summary}`
          : g.primary.summary,
      };
    }

    return {
      item: finalItem,
      canonicalUrl: g.canonicalUrl,
      productKey: g.productKey,
      allProductKeys: Array.from(g.allKeys),
      mergedPlatforms: [g.primary.sourcePlatform, ...g.extraPlatforms],
      scoreBoost,
    };
  });
}

/**
 * Parses monthly-equivalent USD revenue from badges/metrics/summaries:
 * - Handles `$12k MRR`, `MRR $8,500`, `Revenue $45k`, `$1.2M ARR` (converts ARR /yr to monthly /12)
 */
export function parseRevenueUsdMonthly(
  text: string | null | undefined
): number | null {
  if (!text) return null;
  const cleaned = text.replace(/,/g, "");

  const toAmount = (numStr: string, unit?: string): number => {
    const base = Number(numStr);
    if (!Number.isFinite(base) || base <= 0) return 0;
    const u = (unit ?? "").toLowerCase();
    if (u === "k") return base * 1_000;
    if (u === "m") return base * 1_000_000;
    if (u === "b") return base * 1_000_000_000;
    return base;
  };

  // Prefer explicit MRR / monthly revenue patterns first
  const mrrPatterns = [
    /\$\s*([\d.]+)\s*([kKmMbB])?\s*(?:\/\s*mo\b|mrr\b|月收|月入)/i,
    /(?:mrr|monthly\s+revenue|月营收|月收入)\s*[:：]?\s*\$\s*([\d.]+)\s*([kKmMbB])?/i,
  ];
  for (const re of mrrPatterns) {
    const m = cleaned.match(re);
    if (m?.[1]) {
      const val = toAmount(m[1], m[2]);
      if (val > 0) return val;
    }
  }

  // Annual / ARR / TTM revenue -> normalize to monthly equivalent (/ 12)
  const arrPatterns = [
    /\$\s*([\d.]+)\s*([kKmMbB])?\s*(?:\/\s*yr\b|arr\b|ttm\b|年收|年入)/i,
    /(?:arr|ttm|annual\s+revenue|年营收|年收入)\s*[:：]?\s*\$\s*([\d.]+)\s*([kKmMbB])?/i,
  ];
  for (const re of arrPatterns) {
    const m = cleaned.match(re);
    if (m?.[1]) {
      const val = toAmount(m[1], m[2]);
      if (val > 0) return val / 12;
    }
  }

  // Generic `Revenue $X` / `验证营收 $X` (common on TrustMRR cards)
  const genericRev = cleaned.match(
    /(?:revenue|验证营收|实名营收|营收|流水)\s*[:：]?\s*\$\s*([\d.]+)\s*([kKmMbB])?/i
  );
  if (genericRev?.[1]) {
    const val = toAmount(genericRev[1], genericRev[2]);
    if (val > 0) return val;
  }

  return null;
}

/**
 * Extracts positive chart rank (`#1`..`#200`) from App Store sublabels/metrics.
 */
export function parseAppStoreRank(
  text: string | null | undefined
): number | null {
  if (!text) return null;
  const m = text.match(/#\s*(\d{1,3})\b/);
  if (!m?.[1]) return null;
  const rank = Number.parseInt(m[1], 10);
  return Number.isFinite(rank) && rank > 0 ? rank : null;
}

export function daysBetweenDateKeys(
  olderDateKey: string,
  newerDateKey: string
): number {
  const olderMs = Date.parse(`${olderDateKey}T00:00:00Z`);
  const newerMs = Date.parse(`${newerDateKey}T00:00:00Z`);
  if (!Number.isFinite(olderMs) || !Number.isFinite(newerMs)) return 0;
  return Math.floor((newerMs - olderMs) / 86_400_000);
}

export interface HistoricalSignalMatch {
  id?: string;
  dateKey: string;
  sourcePlatform: SourcePlatform;
  sourceSublabel?: string;
  sourceUrl: string;
  productUrl?: string | null;
  metricsBadge?: string;
  score?: number;
}

export interface GrowthMilestoneEvaluation {
  eligible: boolean;
  reason: string;
  ageDays: number;
  milestoneUrl?: string;
  enrichedItem?: RawFetchedItem;
}

/**
 * Evaluates whether a >= 30-day-old TrustMRR / Acquire / App Store project has achieved
 * a significant revenue or chart-rank jump qualifying it for Growth Milestone re-entry.
 * Generates a deterministic `#milestone-<todayDateKey>` fragment on the canonical URL so
 * `signal_items.source_url` UNIQUE + `ON CONFLICT(source_url) DO UPDATE` remain 100% idempotent
 * without overwriting the original historical record or ever using `INSERT OR REPLACE`.
 */
export function evaluateGrowthMilestoneReentry(params: {
  candidate: RawFetchedItem;
  previous: HistoricalSignalMatch;
  todayDateKey: string;
}): GrowthMilestoneEvaluation {
  const { candidate, previous, todayDateKey } = params;
  const ageDays = daysBetweenDateKeys(previous.dateKey, todayDateKey);

  if (!MILESTONE_ELIGIBLE_PLATFORMS.has(candidate.sourcePlatform)) {
    return { eligible: false, reason: "platform_not_eligible", ageDays };
  }

  if (ageDays < MILESTONE_MIN_AGE_DAYS) {
    return { eligible: false, reason: "under_30_days", ageDays };
  }

  const canonicalBase = canonicalizeUrl(candidate.url) || candidate.url.trim();
  const milestoneUrl = `${canonicalBase}#milestone-${todayDateKey}`;

  if (candidate.sourcePlatform === "appstore") {
    const prevRank =
      parseAppStoreRank(previous.sourceSublabel) ??
      parseAppStoreRank(previous.metricsBadge);
    const currRank =
      parseAppStoreRank(candidate.sourceSublabel) ??
      parseAppStoreRank(candidate.rawMetric);

    if (!prevRank || !currRank) {
      return { eligible: false, reason: "missing_rank_data", ageDays };
    }

    const rankJump = prevRank - currRank;
    const significantRankJump =
      rankJump >= 10 ||
      (prevRank > 10 && currRank <= 5) ||
      (currRank <= Math.floor(prevRank / 2) && rankJump >= 5);

    if (!significantRankJump) {
      return { eligible: false, reason: "insufficient_rank_jump", ageDays };
    }

    const milestoneNote = `[30+ Day Growth Milestone: jumped from #${prevRank} on ${previous.dateKey} to #${currRank} (+${rankJump} ranks in ${ageDays}d)] `;
    return {
      eligible: true,
      reason: `appstore_rank_jump_${prevRank}_to_${currRank}`,
      ageDays,
      milestoneUrl,
      enrichedItem: {
        ...candidate,
        url: milestoneUrl,
        sourceSublabel: buildMilestoneSublabel(candidate.sourceSublabel),
        summary: `${milestoneNote}${candidate.summary}`,
        launchMeta: {
          ...candidate.launchMeta,
          productUrl: candidate.launchMeta?.productUrl ?? canonicalBase,
        },
      },
    };
  }

  // TrustMRR / Acquire significant revenue jump check
  const prevRev = parseRevenueUsdMonthly(
    `${previous.metricsBadge ?? ""} ${previous.sourceSublabel ?? ""}`
  );
  const currRev = parseRevenueUsdMonthly(
    `${candidate.rawMetric} ${candidate.title} ${candidate.summary}`
  );

  if (!prevRev || !currRev) {
    return { eligible: false, reason: "missing_revenue_data", ageDays };
  }

  const ratio = currRev / prevRev;
  const delta = currRev - prevRev;
  const significantRevJump =
    (ratio >= 1.5 && delta >= 1_000) || (ratio >= 2.0 && delta >= 500);

  if (!significantRevJump) {
    return { eligible: false, reason: "insufficient_revenue_jump", ageDays };
  }

  const pct = Math.round((ratio - 1) * 100);
  const milestoneNote = `[30+ Day Growth Milestone: revenue surged +${pct}% vs ${previous.dateKey} (${previous.metricsBadge || `$${Math.round(prevRev)}/mo`} -> ${candidate.rawMetric})] `;

  return {
    eligible: true,
    reason: `revenue_jump_${pct}pct`,
    ageDays,
    milestoneUrl,
    enrichedItem: {
      ...candidate,
      url: milestoneUrl,
      sourceSublabel: buildMilestoneSublabel(candidate.sourceSublabel),
      summary: `${milestoneNote}${candidate.summary}`,
      launchMeta: {
        ...candidate.launchMeta,
        discussionUrl: candidate.launchMeta?.discussionUrl ?? canonicalBase,
      },
    },
  };
}

export interface TodayCrossVerifyEnrichment {
  signalId: string;
  addedPlatform: SourcePlatform;
  nextSourceSublabel: string;
  nextScore: number;
}

export interface CandidateResolutionOutcome {
  toDistill: Array<{
    item: RawFetchedItem;
    scoreBoost: number;
    isMilestoneReentry: boolean;
    crossVerifiedPlatforms: SourcePlatform[];
  }>;
  skipped: Array<{
    url: string;
    title: string;
    sourcePlatform: SourcePlatform;
    reason:
      | "today_existing"
      | "recent_3d_cross_source"
      | "recent_30d_duplicate"
      | "historical_duplicate";
  }>;
  todayEnrichments: TodayCrossVerifyEnrichment[];
  stats: {
    inputCount: number;
    batchMergedCount: number;
    crossSourceMergedGroups: number;
    recentCrossSourceSkipped: number;
    milestoneReentries: number;
  };
}

/**
 * Full offline candidate deduplication, cross-source verification merge (same batch +
 * recent 3-day window), and 30-day growth milestone re-entry resolution.
 */
export function resolveCandidatesWithHistory(params: {
  candidates: readonly RawFetchedItem[];
  todayDateKey: string;
  todayExisting: readonly HistoricalSignalMatch[];
  recentWindowHistory: readonly HistoricalSignalMatch[];
  olderHistoricalMatches: readonly HistoricalSignalMatch[];
}): CandidateResolutionOutcome {
  const {
    candidates,
    todayDateKey,
    todayExisting,
    recentWindowHistory,
    olderHistoricalMatches,
  } = params;

  const batchMerged = mergeCrossSourceBatchCandidates(candidates);
  const crossSourceMergedGroups = batchMerged.filter(
    (g) => g.mergedPlatforms.length > 1
  ).length;

  // Build fast O(1) lookup maps for today, recent 3d/30d window, and older matches
  const todayByCanonicalUrl = new Map<string, HistoricalSignalMatch>();
  const todayByProductKey = new Map<string, HistoricalSignalMatch>();
  for (const row of todayExisting) {
    const cu = canonicalizeUrl(row.sourceUrl);
    if (cu) todayByCanonicalUrl.set(cu, row);
    for (const key of extractAllProductKeys({
      url: row.sourceUrl,
      productUrl: row.productUrl,
    })) {
      if (!todayByProductKey.has(key)) todayByProductKey.set(key, row);
    }
  }

  const recent3dByProductKey = new Map<string, HistoricalSignalMatch>();
  const recent30dByCanonicalUrl = new Map<string, HistoricalSignalMatch>();
  const recent30dByProductKey = new Map<string, HistoricalSignalMatch>();

  for (const row of recentWindowHistory) {
    if (row.dateKey === todayDateKey) continue;
    const ageDays = daysBetweenDateKeys(row.dateKey, todayDateKey);
    const cu = canonicalizeUrl(row.sourceUrl);
    const keys = extractAllProductKeys({
      url: row.sourceUrl,
      productUrl: row.productUrl,
    });

    if (ageDays < MILESTONE_MIN_AGE_DAYS) {
      if (cu) {
        const prev = recent30dByCanonicalUrl.get(cu);
        if (!prev || row.dateKey > prev.dateKey) {
          recent30dByCanonicalUrl.set(cu, row);
        }
      }
      for (const k of keys) {
        const prev30 = recent30dByProductKey.get(k);
        if (!prev30 || row.dateKey > prev30.dateKey) {
          recent30dByProductKey.set(k, row);
        }
        if (ageDays <= CROSS_SOURCE_RECENT_WINDOW_DAYS) {
          const prev3 = recent3dByProductKey.get(k);
          if (!prev3 || row.dateKey > prev3.dateKey) {
            recent3dByProductKey.set(k, row);
          }
        }
      }
    }
  }

  const olderLatestByCanonicalUrl = new Map<string, HistoricalSignalMatch>();
  const olderLatestByProductKey = new Map<string, HistoricalSignalMatch>();
  for (const row of olderHistoricalMatches) {
    const cu = canonicalizeUrl(row.sourceUrl);
    if (cu) {
      const prev = olderLatestByCanonicalUrl.get(cu);
      if (!prev || row.dateKey > prev.dateKey) {
        olderLatestByCanonicalUrl.set(cu, row);
      }
    }
    for (const k of extractAllProductKeys({
      url: row.sourceUrl,
      productUrl: row.productUrl,
    })) {
      const prev = olderLatestByProductKey.get(k);
      if (!prev || row.dateKey > prev.dateKey) {
        olderLatestByProductKey.set(k, row);
      }
    }
  }

  const toDistill: CandidateResolutionOutcome["toDistill"] = [];
  const skipped: CandidateResolutionOutcome["skipped"] = [];
  const todayEnrichments: TodayCrossVerifyEnrichment[] = [];
  const enrichedTodayIds = new Set<string>();
  let recentCrossSourceSkipped = 0;
  let milestoneReentries = 0;

  for (const entry of batchMerged) {
    const { item, canonicalUrl, allProductKeys, scoreBoost, mergedPlatforms } =
      entry;

    // 1. Check today's already-ingested signals (URL or product key)
    const todayHit =
      todayByCanonicalUrl.get(canonicalUrl) ??
      allProductKeys
        .map((k) => todayByProductKey.get(k))
        .find((m): m is HistoricalSignalMatch => Boolean(m));

    if (todayHit) {
      if (
        todayHit.id &&
        todayHit.sourcePlatform !== item.sourcePlatform &&
        !enrichedTodayIds.has(todayHit.id)
      ) {
        const nextSublabel = buildCrossVerifiedSublabel(
          todayHit.sourceSublabel ?? "",
          [item.sourcePlatform]
        );
        const baseScore = Number.isFinite(Number(todayHit.score))
          ? Number(todayHit.score)
          : 7.5;
        if (nextSublabel !== todayHit.sourceSublabel) {
          enrichedTodayIds.add(todayHit.id);
          todayEnrichments.push({
            signalId: todayHit.id,
            addedPlatform: item.sourcePlatform,
            nextSourceSublabel: nextSublabel,
            nextScore: Math.min(10, Number((baseScore + 0.3).toFixed(1))),
          });
        }
      }
      skipped.push({
        url: item.url,
        title: item.title,
        sourcePlatform: item.sourcePlatform,
        reason: "today_existing",
      });
      continue;
    }

    // 2. Check recent 3-day cross-source window (avoid repeating same product across platforms)
    const recent3dHit = allProductKeys
      .map((k) => recent3dByProductKey.get(k))
      .find((m): m is HistoricalSignalMatch => Boolean(m));
    if (recent3dHit) {
      const isCrossSource = recent3dHit.sourcePlatform !== item.sourcePlatform;
      if (isCrossSource) {
        recentCrossSourceSkipped += 1;
      }
      skipped.push({
        url: item.url,
        title: item.title,
        sourcePlatform: item.sourcePlatform,
        reason: isCrossSource
          ? "recent_3d_cross_source"
          : "recent_30d_duplicate",
      });
      continue;
    }

    // 3. Check remaining < 30-day window (same canonical URL or same product key)
    const recent30dHit =
      recent30dByCanonicalUrl.get(canonicalUrl) ??
      allProductKeys
        .map((k) => recent30dByProductKey.get(k))
        .find((m): m is HistoricalSignalMatch => Boolean(m));
    if (recent30dHit) {
      skipped.push({
        url: item.url,
        title: item.title,
        sourcePlatform: item.sourcePlatform,
        reason: "recent_30d_duplicate",
      });
      continue;
    }

    // 4. Check older (>= 30 days) historical matches — allow Growth Milestone re-entry if qualified
    const olderHit =
      olderLatestByCanonicalUrl.get(canonicalUrl) ??
      allProductKeys
        .map((k) => olderLatestByProductKey.get(k))
        .find((m): m is HistoricalSignalMatch => Boolean(m));

    if (olderHit) {
      const milestone = evaluateGrowthMilestoneReentry({
        candidate: item,
        previous: olderHit,
        todayDateKey,
      });
      if (milestone.eligible && milestone.enrichedItem) {
        milestoneReentries += 1;
        toDistill.push({
          item: milestone.enrichedItem,
          scoreBoost: Math.min(0.5, scoreBoost + 0.2),
          isMilestoneReentry: true,
          crossVerifiedPlatforms: mergedPlatforms,
        });
        continue;
      }

      skipped.push({
        url: item.url,
        title: item.title,
        sourcePlatform: item.sourcePlatform,
        reason: "historical_duplicate",
      });
      continue;
    }

    // 5. Brand-new unique product signal
    toDistill.push({
      item,
      scoreBoost,
      isMilestoneReentry: false,
      crossVerifiedPlatforms: mergedPlatforms,
    });
  }

  return {
    toDistill,
    skipped,
    todayEnrichments,
    stats: {
      inputCount: candidates.length,
      batchMergedCount: batchMerged.length,
      crossSourceMergedGroups,
      recentCrossSourceSkipped,
      milestoneReentries,
    },
  };
}
