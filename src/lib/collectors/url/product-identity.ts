const TRACKING_PARAM_EXACT = new Set([
  "ref", "ref_src", "ref_url", "source", "via", "s", "si", "t",
  "fbclid", "gclid", "dclid", "msclkid", "mc_cid", "mc_eid", "yclid",
  "igsh", "igshid", "share_id", "feature", "pp", "_hsenc", "_hsmi",
  "trk", "mkt_tok", "uo", "mt", "ign-mpt", "pt", "ct",
]);

const TWO_PART_PUBLIC_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "com.cn", "net.cn", "org.cn",
  "co.jp", "ne.jp", "or.jp", "com.au", "net.au", "com.br", "co.kr",
  "com.tw", "com.sg", "com.hk", "co.in", "co.nz", "com.mx", "com.tr", "com.ar",
]);

/**
 * Domains where different products share one host via path segments —
 * NEVER collapse these to a bare domain key.
 */
const PATH_SCOPED_MULTI_PRODUCT_HOSTS = new Set([
  "producthunt.com", "news.ycombinator.com", "reddit.com", "old.reddit.com",
  "np.reddit.com", "redd.it", "indiehackers.com", "trustmrr.com",
  "acquire.com", "app.acquire.com", "microns.io", "skool.com",
  "empireflippers.com", "apify.com", "apps.shopify.com",
  "github.com", "gist.github.com", "gitlab.com", "bitbucket.org",
  "apps.apple.com", "itunes.apple.com", "play.google.com",
  "chromewebstore.google.com", "chrome.google.com", "x.com", "twitter.com",
  "medium.com", "dev.to", "hashnode.dev", "notion.so", "gumroad.com",
  "lemonsqueezy.com", "huggingface.co", "npmjs.com", "pypi.org",
  "youtube.com", "youtu.be", "vimeo.com", "loom.com", "linkedin.com",
  "facebook.com", "instagram.com", "tiktok.com", "discord.gg", "discord.com",
  "t.me", "linktr.ee", "bit.ly", "t.co", "tinyurl.com", "forms.gle",
  "docs.google.com", "drive.google.com", "itch.io", "kickstarter.com",
]);

/**
 * Multi-tenant hosting root domains where each subdomain is a distinct product
 * (e.g., `alpha.vercel.app` vs `beta.vercel.app` must keep full subdomain key).
 */
const SUBDOMAIN_HOSTING_ROOTS = new Set([
  "vercel.app", "netlify.app", "pages.dev", "workers.dev", "fly.dev",
  "onrender.com", "herokuapp.com", "railway.app", "replit.app",
  "github.io", "gitlab.io", "streamlit.app", "hf.space", "webflow.io",
  "framer.website", "framer.ai", "carrd.co", "substack.com", "wordpress.com",
  "blogspot.com", "notion.site", "gumroad.com", "lemonsqueezy.com",
  "shopify.com", "myshopify.com", "bubbleapps.io",
]);

const STRIPPABLE_PRODUCT_SUBDOMAINS = new Set([
  "www", "app", "get", "try", "use", "my", "beta", "alpha", "web", "go",
  "launch", "docs", "blog", "pricing", "shop", "store", "dashboard",
  "studio", "cloud", "api", "m",
]);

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
      (segments[0] === "startup" ||
        segments[0] === "listings" ||
        segments[0] === "public") &&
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

  // 9d. Empire Flippers audited listing identity (`https://empireflippers.com/listing/<number>`)
  if (host === "empireflippers.com") {
    if (segments[0] === "listing" && segments[1]) {
      return `empireflippers:${segments[1].toLowerCase()}`;
    }
    return `url:${canonical}`;
  }

  // 9e. Apify Store Actor identity (`https://apify.com/<username>/<actor>`)
  if (host === "apify.com") {
    const first = segments[0]?.toLowerCase();
    const second = segments[1]?.toLowerCase();
    if (
      first &&
      second &&
      first !== "store" &&
      first !== "pricing" &&
      first !== "docs" &&
      first !== "blog" &&
      first !== "ideas"
    ) {
      return `apify:${first}/${second}`;
    }
    return `url:${canonical}`;
  }

  // 9f. Shopify App Store plugin identity (`https://apps.shopify.com/<slug>`)
  if (host === "apps.shopify.com") {
    const first = segments[0]?.toLowerCase();
    if (
      first &&
      !segments[1] &&
      first !== "categories" &&
      first !== "collections" &&
      first !== "partners" &&
      first !== "stories" &&
      first !== "search" &&
      !first.startsWith("sitemap")
    ) {
      return `shopifyapp:${first}`;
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

export function isStrongProductIdentityKey(key: string): boolean {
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
