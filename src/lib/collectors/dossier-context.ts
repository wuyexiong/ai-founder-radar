import {
  isSafePublicHttpUrl,
  isSafeResolvedPublicHttpUrl,
} from "./shared/http-ssrf";
import type { SignalItem } from "@/types/signal";

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const COMMUNITY_HOSTS_RE =
  /(^|\.)(reddit\.com|redd\.it|news\.ycombinator\.com|producthunt\.com|indiehackers\.com|trustmrr\.com|acquire\.com|microns\.io|skool\.com|empireflippers\.com|apify\.com|apps\.shopify\.com|apps\.apple\.com)$/i;

interface FingerprintRule {
  label: string;
  htmlPattern?: RegExp;
  headerCheck?: (headers: Headers) => boolean;
}

const FINGERPRINT_RULES: readonly FingerprintRule[] = [
  {
    label: "Next.js",
    htmlPattern: /__NEXT_DATA__|\/_next\/static\/|next-route-announcer/i,
    headerCheck: (h) => /next\.?js/i.test(h.get("x-powered-by") ?? ""),
  },
  {
    label: "Astro",
    htmlPattern: /astro-island|<meta[^>]+name=["']generator["'][^>]+content=["']Astro/i,
  },
  {
    label: "Nuxt",
    htmlPattern: /__NUXT__|\/_nuxt\//i,
  },
  {
    label: "SvelteKit",
    htmlPattern: /__sveltekit|data-sveltekit/i,
  },
  {
    label: "Shopify",
    htmlPattern: /cdn\.shopify\.com|Shopify\.theme|myshopify\.com/i,
  },
  {
    label: "Webflow",
    htmlPattern: /w-mod-js|assets\.website-files\.com|cdn\.prod\.website-files\.com/i,
  },
  {
    label: "Framer",
    htmlPattern: /framerusercontent\.com|framer\.com\/m\//i,
  },
  {
    label: "WordPress",
    htmlPattern: /\/wp-content\/|\/wp-includes\//i,
  },
  {
    label: "Stripe",
    htmlPattern: /js\.stripe\.com|checkout\.stripe\.com|billing\.stripe\.com/i,
  },
  {
    label: "Paddle",
    htmlPattern: /cdn\.paddle\.com|paddle\.js/i,
  },
  {
    label: "LemonSqueezy",
    htmlPattern: /assets\.lemonsqueezy\.com|lemonsqueezy\.com\/checkout/i,
  },
  {
    label: "Polar.sh",
    htmlPattern: /polar\.sh\//i,
  },
  {
    label: "Supabase",
    htmlPattern: /\.supabase\.co\b|\.supabase\.in\b/i,
  },
  {
    label: "Firebase",
    htmlPattern: /firebaseapp\.com|gstatic\.com\/firebasejs|firebasestorage\.googleapis\.com/i,
  },
  {
    label: "Clerk",
    htmlPattern: /clerk\.accounts\.dev|clerk\.browser\.js/i,
  },
  {
    label: "Cloudflare",
    htmlPattern: /static\.cloudflareinsights\.com|challenges\.cloudflare\.com/i,
    headerCheck: (h) =>
      Boolean(h.get("cf-ray")) ||
      /cloudflare/i.test(h.get("server") ?? ""),
  },
  {
    label: "Vercel",
    htmlPattern: /\/_vercel\/insights|va\.vercel-scripts\.com/i,
    headerCheck: (h) =>
      Boolean(h.get("x-vercel-id")) ||
      /vercel/i.test(h.get("server") ?? ""),
  },
  {
    label: "PostHog",
    htmlPattern: /posthog\.com|us-assets\.i\.posthog\.com/i,
  },
  {
    label: "Plausible",
    htmlPattern: /plausible\.io\/js/i,
  },
];

export interface OfflineDossierEvidence {
  observedTechStack: string[];
  contextSnippet: string;
}

async function readResponseTextLimited(
  res: Response,
  maxBytes = 64_000
): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let total = 0;
  let text = "";

  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remain = maxBytes - total;
      const chunk = value.byteLength > remain ? value.subarray(0, remain) : value;
      total += chunk.byteLength;
      text += decoder.decode(chunk, { stream: total < maxBytes });
    }
  } catch {
    // Mid-stream abort/timeout (e.g. AbortSignal.timeout firing after headers arrived):
    // gracefully return any partial text already decoded instead of throwing.
  } finally {
    await reader.cancel().catch(() => undefined);
  }

  return text;
}

const REBINDING_HOST_RE =
  /(?:^|\.)(?:nip\.io|sslip\.io|xip\.io|localtest\.me|lvh\.me)\.?$/i;

function isSafeDossierFetchUrl(rawUrl: string): boolean {
  if (!isSafePublicHttpUrl(rawUrl)) return false;
  try {
    const host = new URL(rawUrl).hostname.replace(/\.+$/, "").toLowerCase();
    return !REBINDING_HOST_RE.test(host);
  } catch {
    return false;
  }
}

async function fetchSafeWithRedirects(
  startUrl: string,
  headers: Record<string, string>,
  timeoutMs = 4500
): Promise<Response | null> {
  let currentUrl = startUrl;
  let activeHeaders = { ...headers };
  const initialOrigin = (() => {
    try {
      return new URL(startUrl).origin;
    } catch {
      return "";
    }
  })();

  for (let hop = 0; hop <= 3; hop++) {
    if (
      !isSafeDossierFetchUrl(currentUrl) ||
      !(await isSafeResolvedPublicHttpUrl(currentUrl))
    ) {
      return null;
    }
    try {
      const res = await fetch(currentUrl, {
        headers: { "User-Agent": USER_AGENT, ...activeHeaders },
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        await res.body?.cancel().catch(() => undefined);
        if (!loc || hop === 3) return null;
        const nextUrl = new URL(loc, currentUrl);
        if (nextUrl.origin !== initialOrigin) {
          delete activeHeaders.Authorization;
          delete activeHeaders.authorization;
          delete activeHeaders.Cookie;
          delete activeHeaders.cookie;
        }
        currentUrl = nextUrl.toString();
        continue;
      }
      return res;
    } catch {
      return null;
    }
  }
  return null;
}

function extractBodyTextHighlights(html: string): string {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const descMatch =
    html.match(
      /<meta[^>]+(?:name|property)=["'](?:description|og:description)["'][^>]+content=["']([^"']+)["']/i
    ) ??
    html.match(
      /<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["'](?:description|og:description)["']/i
    );

  const strippedBody = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();

  // Pull high-signal pricing / social-proof sentences from page text
  const snippets: string[] = [];
  if (titleMatch?.[1]) {
    snippets.push(`Site Title: ${titleMatch[1].replace(/\s+/g, " ").trim().slice(0, 120)}`);
  }
  if (descMatch?.[1]) {
    snippets.push(`Meta Desc: ${descMatch[1].replace(/\s+/g, " ").trim().slice(0, 220)}`);
  }

  const proofMatches = strippedBody.match(
    /[^.!?]{0,60}(?:trusted\s+by|used\s+by|loved\s+by|\d{1,3}(?:,\d{3})+\+?\s*(?:users|customers|teams|creators|makers|downloads|founders)|\$\d{1,3}(?:\.\d{1,2})?\s*\/\s*(?:mo|month|yr|year)|lifetime\s+deal|one-time\s+payment)[^.!?]{0,80}/gi
  );
  if (proofMatches && proofMatches.length > 0) {
    const deduped = Array.from(
      new Set(proofMatches.map((m) => m.trim().slice(0, 140)))
    ).slice(0, 3);
    snippets.push(`Page Highlights: ${deduped.join(" | ")}`);
  }

  return snippets.join("\n").slice(0, 700);
}

function parseGitHubOwnerRepo(rawUrl?: string | null): { owner: string; repo: string } | null {
  if (!rawUrl || !isSafePublicHttpUrl(rawUrl)) return null;
  try {
    const u = new URL(rawUrl);
    if (u.hostname.toLowerCase() !== "github.com") return null;
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.length < 2) return null;
    const owner = parts[0]!;
    const repo = parts[1]!.replace(/\.git$/i, "");
    if (!/^[a-zA-Z0-9_.-]+$/.test(owner) || !/^[a-zA-Z0-9_.-]+$/.test(repo)) {
      return null;
    }
    return { owner, repo };
  } catch {
    return null;
  }
}

async function fetchGitHubRepoEvidence(
  owner: string,
  repo: string
): Promise<OfflineDossierEvidence> {
  const observed: string[] = [];
  const lines: string[] = [];
  const ghHeaders: Record<string, string> = {
    Accept: "application/vnd.github+json",
    ...(process.env.GITHUB_TOKEN?.trim()
      ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN.trim()}` }
      : {}),
  };

  try {
    const metaRes = await fetchSafeWithRedirects(
      `https://api.github.com/repos/${owner}/${repo}`,
      ghHeaders,
      4500
    );
    if (metaRes && metaRes.ok) {
      const data = (await metaRes.json()) as {
        language?: string | null;
        stargazers_count?: number;
        forks_count?: number;
        open_issues_count?: number;
        license?: { spdx_id?: string | null } | null;
        topics?: string[];
        homepage?: string | null;
        description?: string | null;
      };
      if (data.language) observed.push(data.language);
      if (data.license?.spdx_id && data.license.spdx_id !== "NOASSERTION") {
        lines.push(`License: ${data.license.spdx_id}`);
      }
      if (typeof data.stargazers_count === "number") {
        lines.push(
          `GitHub Stats: ${data.stargazers_count.toLocaleString("en-US")} stars, ${(data.forks_count ?? 0).toLocaleString("en-US")} forks`
        );
      }
      if (Array.isArray(data.topics) && data.topics.length > 0) {
        lines.push(`Repo Topics: ${data.topics.slice(0, 8).join(", ")}`);
      }
      if (data.description) {
        lines.push(`Repo Description: ${data.description.slice(0, 220)}`);
      }
    }
  } catch {
    // ignore rate-limit or network timeout
  }

  try {
    const readmeRes = await fetchSafeWithRedirects(
      `https://raw.githubusercontent.com/${owner}/${repo}/HEAD/README.md`,
      { Accept: "text/plain" },
      3500
    );
    if (readmeRes && readmeRes.ok) {
      const rawReadme = await readResponseTextLimited(readmeRes, 4_000);
      const cleaned = rawReadme
        .replace(/!\[[^\]]*\]\([^\)]+\)/g, "")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 900);
      if (cleaned.length > 40) {
        lines.push(`README Excerpt: ${cleaned}`);
      }
    }
  } catch {
    // optional
  }

  return {
    observedTechStack: Array.from(new Set(observed)).slice(0, 5),
    contextSnippet: lines.join("\n").slice(0, 1300),
  };
}

/**
 * Offline-only, SSRF-safe lightweight evidence fetcher for `distillSignalDossier`:
 * - Inspects product landing HTML headers + static fingerprints (<=64KB, 4.5s timeout)
 *   to detect real verified tech stack signals (Next.js, Astro, Stripe, Supabase, Cloudflare, etc.)
 *   and public social-proof / pricing snippets;
 * - For GitHub repositories, fetches public metadata (language, license, forks) + README excerpt.
 * Strictly NEVER imported in Cloudflare Worker runtime bundles.
 */
export async function fetchOfflineDossierEvidence(
  item: Pick<SignalItem, "sourcePlatform" | "sourceUrl" | "productUrl">
): Promise<OfflineDossierEvidence> {
  const ghRepo =
    parseGitHubOwnerRepo(item.sourceUrl) ??
    parseGitHubOwnerRepo(item.productUrl);

  const ghPromise = ghRepo
    ? fetchGitHubRepoEvidence(ghRepo.owner, ghRepo.repo)
    : Promise.resolve<OfflineDossierEvidence>({
        observedTechStack: [],
        contextSnippet: "",
      });

  const candidateProductUrl = [item.productUrl, item.sourceUrl].find((u) => {
    if (!u || !isSafePublicHttpUrl(u)) return false;
    try {
      const host = new URL(u).hostname.toLowerCase();
      return !COMMUNITY_HOSTS_RE.test(host) && host !== "github.com";
    } catch {
      return false;
    }
  });

  const webPromise = (async (): Promise<OfflineDossierEvidence> => {
    if (!candidateProductUrl) {
      return { observedTechStack: [], contextSnippet: "" };
    }
    try {
      const res = await fetchSafeWithRedirects(
        candidateProductUrl,
        { Accept: "text/html,application/xhtml+xml" },
        4500
      );
      if (!res || !res.ok) {
        await res?.body?.cancel().catch(() => undefined);
        return { observedTechStack: [], contextSnippet: "" };
      }
      const ctype = (res.headers.get("content-type") ?? "").toLowerCase();
      if (
        ctype &&
        !ctype.includes("text/html") &&
        !ctype.includes("application/xhtml+xml")
      ) {
        await res.body?.cancel().catch(() => undefined);
        return { observedTechStack: [], contextSnippet: "" };
      }

      const html = await readResponseTextLimited(res, 64_000);
      const detected: string[] = [];
      for (const rule of FINGERPRINT_RULES) {
        const hitHeader = rule.headerCheck ? rule.headerCheck(res.headers) : false;
        const hitHtml = rule.htmlPattern ? rule.htmlPattern.test(html) : false;
        if (hitHeader || hitHtml) {
          detected.push(rule.label);
        }
      }

      return {
        observedTechStack: Array.from(new Set(detected)).slice(0, 6),
        contextSnippet: extractBodyTextHighlights(html),
      };
    } catch {
      return { observedTechStack: [], contextSnippet: "" };
    }
  })();

  const [ghEv, webEv] = await Promise.all([ghPromise, webPromise]);
  const observedTechStack = Array.from(
    new Set([...webEv.observedTechStack, ...ghEv.observedTechStack])
  ).slice(0, 6);
  const contextParts = [
    observedTechStack.length > 0
      ? `Verified Observed Stack Fingerprints: ${observedTechStack.join(", ")}`
      : "",
    webEv.contextSnippet,
    ghEv.contextSnippet,
  ].filter(Boolean);

  return {
    observedTechStack,
    contextSnippet: contextParts.join("\n").slice(0, 1500),
  };
}
