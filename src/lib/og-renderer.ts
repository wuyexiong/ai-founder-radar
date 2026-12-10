import { LOCALES, type Locale } from "@/i18n/config";
import type { SignalItem } from "@/types/signal";

export interface StaticAssetsBindingLike {
  fetch(request: Request): Promise<Response> | Response;
}

export const OG_IMAGE_SIZE = {
  width: 1200,
  height: 630,
} as const;

export const OG_CONTENT_TYPE = "image/png";

export const OG_LOCALE_BADGES: Record<Locale, string> = {
  en: "EN",
  zh: "ZH-CN",
  "zh-TW": "ZH-TW",
  ja: "JA",
};

export type OgCardKind =
  | "default"
  | "home"
  | "daily"
  | "topic"
  | "source"
  | "signal";

const STATIC_OG_ASSET_BY_LOCALE: Record<Locale, string> = {
  en: "/og-card-en.png",
  zh: "/og-card-zh.png",
  "zh-TW": "/og-card-zh-tw.png",
  ja: "/og-card-ja.png",
};

export const DEFAULT_STATIC_OG_ASSET = "/og-card-default.png";

export function getStaticOgImagePath(locale?: Locale): string {
  if (!locale) return DEFAULT_STATIC_OG_ASSET;
  return STATIC_OG_ASSET_BY_LOCALE[locale] ?? DEFAULT_STATIC_OG_ASSET;
}

export function sanitizeOgText(
  raw: string | undefined | null,
  maxLength = 120
): string {
  if (!raw) return "";

  const normalized = raw
    .replace(/（/g, " (")
    .replace(/）/g, ") ")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[—–]/g, "-")
    .replace(/·|•/g, "|")
    .replace(/今日|本日/g, "today")
    .replace(/\/日/g, "/d")
    .replace(/\/月/g, "/mo")
    .replace(/\/年/g, "/yr")
    .replace(/月入\s*/g, "")
    .replace(/年入\s*/g, "")
    .replace(/票|赞|讚/g, " upvotes")
    .replace(/评论|評論|コメント/g, " comments")
    .replace(/星/g, " stars")
    .replace(/[★☆]/g, "*")
    .replace(/[▲↑]/g, "+")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, Math.max(1, maxLength - 3)).trimEnd()}...`;
}

export interface OgSummaryStats {
  signalCount: number;
  avgScoreText: string;
  peakScoreText: string;
  topMetricBadge: string;
  topSignalHeadline: string;
  isStarMetric: boolean;
  isRevenueMetric: boolean;
}

export function summarizeOgMetrics(items: SignalItem[]): OgSummaryStats {
  if (items.length === 0) {
    return {
      signalCount: 0,
      avgScoreText: "8.8",
      peakScoreText: "9.4",
      topMetricBadge: "$ Verified MRR & SaaS Signals",
      topSignalHeadline:
        "Curated from TrustMRR, Product Hunt, Show HN, GitHub, Acquire & Reddit",
      isStarMetric: false,
      isRevenueMetric: true,
    };
  }

  const sorted = [...items].sort((a, b) => b.score - a.score);
  const top = sorted[0]!;
  const avg =
    items.reduce((acc, item) => acc + item.score, 0) / items.length;

  const rawBadge = top.metricsBadge || "";
  const isStarMetric =
    rawBadge.includes("★") ||
    /\bstars?\b/i.test(rawBadge) ||
    top.sourcePlatform === "github";
  const isRevenueMetric =
    top.metricType === "revenue" ||
    top.category === "revenue" ||
    rawBadge.includes("$") ||
    /\b(mrr|arr)\b/i.test(rawBadge);

  const cleanBadge =
    sanitizeOgText(rawBadge.replace(/^[★☆]\s*/, ""), 42) ||
    (isRevenueMetric ? "Verified Revenue" : "High Signal");

  const cleanTopHeadline =
    sanitizeOgText(top.titleOrig || top.title, 88) ||
    "High-Conviction Indie SaaS Commercial Signal";

  return {
    signalCount: items.length,
    avgScoreText: avg.toFixed(1),
    peakScoreText: top.score.toFixed(1),
    topMetricBadge: cleanBadge,
    topSignalHeadline: cleanTopHeadline,
    isStarMetric,
    isRevenueMetric,
  };
}

const nodePngFileCache = new Map<string, Uint8Array<ArrayBuffer>>();

/**
 * Zero-compute static brand OG responder (< 0.1ms CPU, zero `satori`/`resvg`/`Buffer` dependencies):
 * - Streams `public/og-card-*.png` via Workers Static Assets (`env.ASSETS`) in production;
 * - Lazily reads `public/og-card-*.png` into `Uint8Array<ArrayBuffer>` in offline Node unit tests.
 */
export async function serveStaticBrandOgImage(params: {
  request?: Request;
  locale?: Locale;
  cacheControl: string;
  assets?: StaticAssetsBindingLike | null;
  isHead?: boolean;
}): Promise<Response> {
  const validLocale =
    params.locale && LOCALES.includes(params.locale)
      ? params.locale
      : undefined;
  const isHead = Boolean(params.isHead || params.request?.method === "HEAD");
  const assetPath = getStaticOgImagePath(validLocale);
  const headers = {
    "Content-Type": OG_CONTENT_TYPE,
    "Cache-Control": params.cacheControl,
    "CDN-Cache-Control": params.cacheControl,
  };

  if (params.assets) {
    const assetUrl = new URL(
      assetPath,
      params.request?.url ?? "https://radar.aibuildon.com"
    );
    const assetRes = await params.assets.fetch(
      new Request(assetUrl.toString(), { method: isHead ? "HEAD" : "GET" })
    );
    if (assetRes.ok) {
      if (isHead) {
        await assetRes.body?.cancel().catch(() => {});
        const headHeaders: Record<string, string> = { ...headers };
        const contentLength = assetRes.headers.get("content-length");
        if (contentLength) {
          headHeaders["Content-Length"] = contentLength;
        }
        return new Response(null, { status: 200, headers: headHeaders });
      }
      if (assetRes.body) {
        return new Response(assetRes.body, { status: 200, headers });
      }
    }
    await assetRes.body?.cancel().catch(() => {});
  }

  const cached = nodePngFileCache.get(assetPath);
  if (cached) {
    return new Response(isHead ? null : cached.slice(), {
      status: 200,
      headers: {
        ...headers,
        "Content-Length": String(cached.byteLength),
      },
    });
  }

  try {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const raw = readFileSync(resolve(process.cwd(), "public", assetPath.slice(1)));
    const diskBytes = new Uint8Array(new ArrayBuffer(raw.byteLength));
    diskBytes.set(raw);
    nodePngFileCache.set(assetPath, diskBytes);
    return new Response(isHead ? null : diskBytes.slice(), {
      status: 200,
      headers: {
        ...headers,
        "Content-Length": String(diskBytes.byteLength),
      },
    });
  } catch {
    const redirectUrl = new URL(
      assetPath,
      params.request?.url ?? "https://radar.aibuildon.com"
    );
    return Response.redirect(redirectUrl.toString(), 302);
  }
}
