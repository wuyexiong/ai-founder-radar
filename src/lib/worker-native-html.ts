import type { Metadata } from "next";
import { markMaterializedResponse } from "@/db";
import {
  buildLocalePath,
  getSiteUrl,
  HTML_LANG_MAP,
  isPlausibleArchiveDate,
  isValidLocale,
  LOCALE_LABELS,
  LOCALES,
  type Locale,
} from "@/i18n/config";
import { getCardLensLabels, getDictionary, type Dictionary } from "@/i18n/dictionaries";
import { getAboutDocCopy, getPrivacyDocCopy } from "@/i18n/static-docs";
import {
  EDGE_TTL_12_HOURS,
  EDGE_TTL_30_DAYS,
  EDGE_TTL_FAST_404,
} from "@/lib/edge-cache";
import { FEEDBACK_MIN_LENGTH, FEEDBACK_TYPES } from "@/lib/feedback";
import { localizeSourceSublabel } from "@/lib/localize-sublabel";
import {
  DEV_SECURITY_HEADERS,
  PROD_SECURITY_HEADERS,
} from "@/lib/security-headers";
import {
  buildHubJsonLd,
  buildHubMetadata,
  buildRadarJsonLd,
  buildRadarMetadata,
  buildSignalDetailJsonLd,
  buildSignalDetailMetadata,
  buildStaticDocJsonLd,
  buildStaticDocMetadata,
} from "@/lib/seo";
import {
  TOPIC_SLUGS,
  getSourceCopy,
  getTopicCopy,
  isValidSourcePlatform,
  isValidTopicSlug,
  type TopicSlug,
} from "@/lib/seo-taxonomy";
import {
  buildEnrichedSignalFaqEntries,
  buildSignalFactSheet,
} from "@/lib/signal-intel";
import { resolveSignalLinks } from "@/lib/signal-meta";
import {
  getRadarPayload,
  getSignalDetailPayload,
  getSourceHubPayload,
  getTopicHubPayload,
  resolveSignalCanonicalSlugById,
  type HubDirectory,
  type RadarPagePayload,
  type SignalDetailPayload,
} from "@/lib/signals-repo";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import {
  buildSignalSeoSlug,
  extractCanonicalSignalId,
  formatHeaderArchiveDate,
  resolveOriginalSubtitle,
  toSafeHttpUrl,
} from "@/lib/utils";
import { prefersMarkdownOverHtml } from "@/middleware";
import type { SignalCategory, SignalItem, SourcePlatform } from "@/types/signal";

const SAFE_SITEKEY_RE = /^[A-Za-z0-9_-]{8,80}$/;
const CLEAN_HTTP_URL_RE = /^https?:\/\/[^\s\x00-\x1f\x7f<>"{}|\\^`]+$/;
const HTML_ESCAPE_RE = /[&<>"']/;
const HTML_ESCAPE_GLOBAL_RE = /[&<>"']/g;
const HTML_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

const PLATFORM_META: Record<SourcePlatform, { label: string; dotClass: string }> = {
  producthunt: { label: "Product Hunt", dotClass: "bg-orange-500" },
  hackernews: { label: "Hacker News", dotClass: "bg-amber-500" },
  indiehackers: { label: "Indie Hackers", dotClass: "bg-sky-600 dark:bg-sky-400" },
  acquire: { label: "Acquire.com", dotClass: "bg-teal-600 dark:bg-teal-400" },
  reddit: { label: "Reddit", dotClass: "bg-rose-500" },
  github: { label: "GitHub", dotClass: "bg-slate-700 dark:bg-slate-300" },
  trustmrr: { label: "TrustMRR", dotClass: "bg-emerald-500" },
  appstore: { label: "App Store", dotClass: "bg-blue-500" },
};

const CATEGORY_BORDER_CLASS: Record<SignalCategory, string> = {
  revenue: "border-l-emerald-500 dark:border-l-emerald-400",
  launch: "border-l-amber-500 dark:border-l-amber-400",
  pain_point: "border-l-blue-600 dark:border-l-blue-400",
  ai_trend: "border-l-slate-500 dark:border-l-slate-400",
};

const PLATFORM_ORDER: readonly SourcePlatform[] = [
  "producthunt",
  "hackernews",
  "indiehackers",
  "acquire",
  "reddit",
  "github",
  "trustmrr",
  "appstore",
];

const COLLAPSED_TAG_LIMIT = 10;

const SAFE_GA_ID_RE = /^[A-Za-z0-9-]+$/;
const SAFE_CLARITY_ID_RE = /^[A-Za-z0-9]+$/;
const SAFE_POSTHOG_KEY_RE = /^[A-Za-z0-9_-]+$/;
const SAFE_CF_BEACON_TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;

function sanitizeHttpsOrigin(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" ? parsed.origin : fallback;
  } catch {
    return fallback;
  }
}

const ICON_SPRITE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" style="display:none" class="hidden" aria-hidden="true"><defs><symbol id="afr-ic-calendar" viewBox="0 0 24 24"><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></symbol><symbol id="afr-ic-chevron-down" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></symbol><symbol id="afr-ic-chevron-up" viewBox="0 0 24 24"><path d="m18 15-6-6-6 6"/></symbol><symbol id="afr-ic-search" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></symbol><symbol id="afr-ic-x" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></symbol><symbol id="afr-ic-x-brand" viewBox="0 0 24 24"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></symbol><symbol id="afr-ic-globe" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20"/></symbol><symbol id="afr-ic-check" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></symbol><symbol id="afr-ic-bookmark" viewBox="0 0 24 24"><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/></symbol><symbol id="afr-ic-message" viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM12 7v6M9 10h6"/></symbol><symbol id="afr-ic-monitor" viewBox="0 0 24 24"><rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/></symbol><symbol id="afr-ic-sun" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2m-7.07-15.07 1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41"/></symbol><symbol id="afr-ic-moon" viewBox="0 0 24 24"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></symbol><symbol id="afr-ic-clock" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></symbol><symbol id="afr-ic-flame" viewBox="0 0 24 24"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></symbol><symbol id="afr-ic-layers" viewBox="0 0 24 24"><path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83ZM2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17"/></symbol><symbol id="afr-ic-trending" viewBox="0 0 24 24"><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/></symbol><symbol id="afr-ic-sparkles" viewBox="0 0 24 24"><path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0zM20 3v4M22 5h-4M4 17v2M5 18H3"/></symbol><symbol id="afr-ic-target" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></symbol><symbol id="afr-ic-terminal" viewBox="0 0 24 24"><polyline points="4 17 10 11 4 5"/><line x1="12" x2="20" y1="19" y2="19"/></symbol><symbol id="afr-ic-copy" viewBox="0 0 24 24"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></symbol><symbol id="afr-ic-external" viewBox="0 0 24 24"><path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></symbol><symbol id="afr-ic-arrow-up-right" viewBox="0 0 24 24"><path d="M7 7h10v10M7 17 17 7"/></symbol><symbol id="afr-ic-wrench" viewBox="0 0 24 24"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></symbol><symbol id="afr-ic-compass" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></symbol><symbol id="afr-ic-rss" viewBox="0 0 24 24"><path d="M4 11a9 9 0 0 1 9 9M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1"/></symbol><symbol id="afr-ic-file-text" viewBox="0 0 24 24"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4M10 9H8M16 13H8M16 17H8"/></symbol><symbol id="afr-ic-download" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/></symbol><symbol id="afr-ic-upload" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/></symbol></defs></svg>`;

function renderIconUse(
  id: string,
  cls: string,
  opts?: { solid?: boolean; filled?: boolean; extraAttrs?: string }
): string {
  const fillAttr = opts?.solid
    ? 'fill="currentColor" stroke="none"'
    : `fill="${opts?.filled ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"`;
  const extra = opts?.extraAttrs ? ` ${opts.extraAttrs}` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" ${fillAttr} aria-hidden="true" class="${cls}"${extra}><use href="#${id}"/></svg>`;
}

function renderAnalyticsScriptsHtml(): string {
  const rawGaId = process.env.NEXT_PUBLIC_GA_ID?.trim();
  const gaId = rawGaId && SAFE_GA_ID_RE.test(rawGaId) ? rawGaId : undefined;
  const rawClarityId = process.env.NEXT_PUBLIC_CLARITY_ID?.trim();
  const clarityId =
    rawClarityId && SAFE_CLARITY_ID_RE.test(rawClarityId)
      ? rawClarityId
      : undefined;
  const rawPosthogKey = process.env.NEXT_PUBLIC_POSTHOG_KEY?.trim();
  const posthogKey =
    rawPosthogKey && SAFE_POSTHOG_KEY_RE.test(rawPosthogKey)
      ? rawPosthogKey
      : undefined;
  const posthogHost = sanitizeHttpsOrigin(
    process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim(),
    "https://us.i.posthog.com"
  );
  const rawCfBeaconToken = process.env.NEXT_PUBLIC_CF_BEACON_TOKEN?.trim();
  const cfBeaconToken =
    rawCfBeaconToken && SAFE_CF_BEACON_TOKEN_RE.test(rawCfBeaconToken)
      ? rawCfBeaconToken
      : undefined;

  const chunks: string[] = [];
  if (cfBeaconToken) {
    chunks.push(
      `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon="${escapeHtml(JSON.stringify({ token: cfBeaconToken }))}"></script>`
    );
  }
  if (gaId) {
    chunks.push(
      `<script async src="https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaId)}"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config',${JSON.stringify(gaId)});</script>`
    );
  }
  if (clarityId) {
    chunks.push(
      `<script>(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window,document,"clarity","script",${JSON.stringify(clarityId)});</script>`
    );
  }
  if (posthogKey) {
    chunks.push(
      `<script>!function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.crossOrigin="anonymous",p.async=!0,p.src=s.api_host.replace(".i.posthog.com","-assets.i.posthog.com")+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],u.toString=function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e},u.people.toString=function(){return u.people.toString(1)+".people (stub)"},o="init capture register register_once unregister identify".split(" "),n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);posthog.init(${JSON.stringify(posthogKey)},{api_host:${JSON.stringify(posthogHost)},person_profiles:'identified_only'});</script>`
    );
  }
  return chunks.join("");
}

const BRAND_LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" aria-hidden="true" class="h-8 w-8 shrink-0"><rect x="1" y="1" width="62" height="62" rx="15" fill="#ECFDF5" stroke="#6EE7B7" stroke-width="2" class="dark:hidden"/><rect x="1" y="1" width="62" height="62" rx="15" fill="#0F172A" stroke="#34D399" stroke-opacity="0.45" stroke-width="2" class="hidden dark:block"/><g transform="translate(10.5 10.5) scale(1.79)"><path d="M10.4849 13.5151L15.133 18.1632C15.5289 18.5591 15.7513 19.0961 15.7513 19.656C15.7513 20.3394 15.4206 20.9805 14.8637 21.3766C13.3774 22.4327 11.5993 23.0001 9.776 23.0001C8.3374 23.0001 6.9207 22.6467 5.6506 21.971C2.7875 20.4461 0.999 17.4661 1 14.2222C1 12.3996 1.5673 10.6222 2.6232 9.1367C3.0193 8.5796 3.6605 8.2487 4.344 8.2487C4.9038 8.2487 5.4407 8.471 5.8366 8.8668L10.4849 13.5151Z" class="fill-[#064E3B] dark:fill-[#F8FAFC]"/><path fill="none" stroke-linecap="round" stroke-width="2.2" d="M9.7778 14.2222L12.5 11.5" class="stroke-[#2563EB] dark:stroke-[#60A5FA]"/><path fill="none" stroke-linecap="round" stroke-width="2.1" d="M13.1111 6.4444C15.5657 6.4444 17.5556 8.4343 17.5556 10.8889M13.1111 2C18.0203 2 22 5.9797 22 10.8889" class="stroke-[#10B981] dark:stroke-[#34D399]"/></g></svg>`;

function escapeHtml(raw: unknown): string {
  const str = raw == null ? "" : String(raw);
  if (!HTML_ESCAPE_RE.test(str)) return str;
  return str.replace(HTML_ESCAPE_GLOBAL_RE, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

function fastSafeHttpUrl(raw: string | undefined | null): string {
  if (!raw) return "#";
  const trimmed = raw.trim();
  if (!trimmed) return "#";
  if (CLEAN_HTTP_URL_RE.test(trimmed)) return trimmed;
  return toSafeHttpUrl(trimmed);
}

function resolveFastSignalLinks(item: SignalItem): {
  safeSourceUrl: string;
  productUrl?: string;
  discussionUrl?: string;
} {
  const safeSourceUrl = fastSafeHttpUrl(item.sourceUrl);
  if (item.productUrl !== undefined || item.discussionUrl !== undefined) {
    const rawProduct = fastSafeHttpUrl(item.productUrl);
    const rawDiscussion = fastSafeHttpUrl(item.discussionUrl);
    const productUrl = rawProduct !== "#" ? rawProduct : undefined;
    const discussionUrl =
      rawDiscussion !== "#" && rawDiscussion !== productUrl
        ? rawDiscussion
        : undefined;
    return { safeSourceUrl, productUrl, discussionUrl };
  }
  const resolved = resolveSignalLinks({
    sourcePlatform: item.sourcePlatform,
    sourceUrl: item.sourceUrl,
    meta: {
      productUrl: item.productUrl,
      discussionUrl: item.discussionUrl,
    },
  });
  return {
    safeSourceUrl,
    productUrl: resolved.productUrl ?? undefined,
    discussionUrl: resolved.discussionUrl ?? undefined,
  };
}

function resolveMetricBadgeClass(metricType: SignalItem["metricType"]): string {
  if (metricType === "revenue") {
    return "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30";
  }
  if (metricType === "pain") {
    return "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30";
  }
  return "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30";
}

function getConfiguredTurnstileSiteKey(): string | undefined {
  const raw = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim();
  return raw && SAFE_SITEKEY_RE.test(raw) ? raw : undefined;
}

function nativeHtmlNotFound(isHead: boolean, isDev = false): Response {
  const secHeaders = isDev ? DEV_SECURITY_HEADERS : PROD_SECURITY_HEADERS;
  const cacheHeaders: Record<string, string> = isDev
    ? { "Cache-Control": "no-store" }
    : {
        "Cache-Control": EDGE_TTL_FAST_404,
        "CDN-Cache-Control": EDGE_TTL_FAST_404,
      };
  return markMaterializedResponse(
    new Response(isHead ? null : "Not Found", {
      status: 404,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        ...cacheHeaders,
        "X-Robots-Tag": "noindex",
        ...secHeaders,
      },
    })
  );
}

function nativeHtmlRedirect308(location: string, isDev = false): Response {
  const secHeaders = isDev ? DEV_SECURITY_HEADERS : PROD_SECURITY_HEADERS;
  const cacheHeaders: Record<string, string> = isDev
    ? { "Cache-Control": "no-store" }
    : {
        "Cache-Control": EDGE_TTL_30_DAYS,
        "CDN-Cache-Control": EDGE_TTL_30_DAYS,
      };
  return markMaterializedResponse(
    new Response(null, {
      status: 308,
      headers: {
        Location: location,
        ...cacheHeaders,
        ...secHeaders,
      },
    })
  );
}

function nativeHtmlOk(
  html: string,
  cacheControl: string,
  isHead: boolean,
  isDev = false
): Response {
  const secHeaders = isDev ? DEV_SECURITY_HEADERS : PROD_SECURITY_HEADERS;
  const cacheHeaders: Record<string, string> = isDev
    ? { "Cache-Control": "no-store" }
    : {
        "Cache-Control": cacheControl,
        "CDN-Cache-Control": cacheControl,
      };
  return markMaterializedResponse(
    new Response(isHead ? null : html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        ...cacheHeaders,
        ...secHeaders,
      },
    })
  );
}

function resolveMetadataTitle(meta: Metadata): string {
  if (typeof meta.title === "string") return meta.title;
  return "AI Founder Radar";
}

function renderMetadataHeadTags(
  meta: Metadata,
  siteUrl: string,
  cssHrefs: readonly string[]
): string {
  const title = resolveMetadataTitle(meta);
  const description = typeof meta.description === "string" ? meta.description : "";
  const canonical =
    typeof meta.alternates?.canonical === "string"
      ? meta.alternates.canonical
      : "";
  const languages =
    meta.alternates?.languages && typeof meta.alternates.languages === "object"
      ? (meta.alternates.languages as Record<string, string>)
      : {};
  const altTypes =
    meta.alternates?.types && typeof meta.alternates.types === "object"
      ? (meta.alternates.types as Record<string, string>)
      : {};

  const og = meta.openGraph as
    | {
        title?: string;
        description?: string;
        url?: string;
        siteName?: string;
        locale?: string;
        type?: string;
        images?: Array<{ url?: string; width?: number; height?: number; alt?: string }>;
      }
    | undefined;
  const ogImg = og?.images?.[0];
  const ogImgUrl = ogImg?.url
    ? ogImg.url.startsWith("http")
      ? ogImg.url
      : `${siteUrl}${ogImg.url}`
    : "";

  const tw = meta.twitter as
    | {
        card?: string;
        title?: string;
        description?: string;
        images?: string[];
        site?: string;
        creator?: string;
      }
    | undefined;
  const twImgUrl = tw?.images?.[0]
    ? tw.images[0].startsWith("http")
      ? tw.images[0]
      : `${siteUrl}${tw.images[0]}`
    : ogImgUrl;

  const robots =
    meta.robots && typeof meta.robots === "object"
      ? (meta.robots as { index?: boolean; follow?: boolean })
      : { index: true, follow: true };
  const robotsContent = `${robots.index === false ? "noindex" : "index"}, ${robots.follow === false ? "nofollow" : "follow"}`;
  const googleVerify =
    meta.verification && typeof meta.verification === "object"
      ? (meta.verification as { google?: string }).google
      : undefined;

  const parts: string[] = [
    `<meta charset="utf-8" />`,
    `<meta name="viewport" content="width=device-width, initial-scale=1" />`,
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(description)}" />`,
    `<meta name="robots" content="${robotsContent}" />`,
    `<link rel="icon" href="/icon.svg" />`,
    `<link rel="apple-touch-icon" href="/apple-icon.png" />`,
  ];

  if (canonical) {
    parts.push(`<link rel="canonical" href="${escapeHtml(canonical)}" />`);
  }
  for (const [hreflang, href] of Object.entries(languages)) {
    if (typeof href === "string" && href) {
      parts.push(
        `<link rel="alternate" hreflang="${escapeHtml(hreflang)}" href="${escapeHtml(href)}" />`
      );
    }
  }
  for (const [mime, href] of Object.entries(altTypes)) {
    if (typeof href === "string" && href) {
      parts.push(
        `<link rel="alternate" type="${escapeHtml(mime)}" href="${escapeHtml(href)}" />`
      );
    }
  }
  if (og) {
    parts.push(`<meta property="og:title" content="${escapeHtml(og.title ?? title)}" />`);
    parts.push(
      `<meta property="og:description" content="${escapeHtml(og.description ?? description)}" />`
    );
    if (og.url) parts.push(`<meta property="og:url" content="${escapeHtml(og.url)}" />`);
    if (og.siteName) {
      parts.push(`<meta property="og:site_name" content="${escapeHtml(og.siteName)}" />`);
    }
    if (og.locale) parts.push(`<meta property="og:locale" content="${escapeHtml(og.locale)}" />`);
    if (og.type) parts.push(`<meta property="og:type" content="${escapeHtml(og.type)}" />`);
    if (ogImgUrl) {
      parts.push(`<meta property="og:image" content="${escapeHtml(ogImgUrl)}" />`);
      if (ogImg?.width) parts.push(`<meta property="og:image:width" content="${ogImg.width}" />`);
      if (ogImg?.height) parts.push(`<meta property="og:image:height" content="${ogImg.height}" />`);
      if (ogImg?.alt) parts.push(`<meta property="og:image:alt" content="${escapeHtml(ogImg.alt)}" />`);
    }
  }
  if (tw) {
    parts.push(
      `<meta name="twitter:card" content="${escapeHtml(tw.card ?? "summary_large_image")}" />`
    );
    parts.push(`<meta name="twitter:title" content="${escapeHtml(tw.title ?? title)}" />`);
    parts.push(
      `<meta name="twitter:description" content="${escapeHtml(tw.description ?? description)}" />`
    );
    if (twImgUrl) parts.push(`<meta name="twitter:image" content="${escapeHtml(twImgUrl)}" />`);
    if (tw.site) parts.push(`<meta name="twitter:site" content="${escapeHtml(tw.site)}" />`);
    if (tw.creator) {
      parts.push(`<meta name="twitter:creator" content="${escapeHtml(tw.creator)}" />`);
    }
  }
  if (googleVerify) {
    parts.push(`<meta name="google-site-verification" content="${escapeHtml(googleVerify)}" />`);
  }
  for (const href of cssHrefs) {
    if (href) {
      parts.push(`<link rel="stylesheet" href="${escapeHtml(href)}" />`);
    }
  }
  parts.push(`<script>${THEME_INIT_SCRIPT}</script>`);
  return parts.join("");
}

function renderDocumentShell(params: {
  locale: Locale;
  metadata: Metadata;
  jsonLd: unknown;
  siteUrl: string;
  cssHrefs: readonly string[];
  bodyHtml: string;
}): string {
  const headTags = renderMetadataHeadTags(
    params.metadata,
    params.siteUrl,
    params.cssHrefs
  );
  const dict = getDictionary(params.locale);
  const safeJsonLd = JSON.stringify(params.jsonLd).replace(/</g, "\\u003c");
  return `<!DOCTYPE html><html lang="${HTML_LANG_MAP[params.locale]}"><head>${headTags}<script type="application/ld+json">${safeJsonLd}</script></head><body data-locale="${params.locale}" data-site-url="${escapeHtml(params.siteUrl)}" data-share-link-label="${escapeHtml(dict.card.shareLinkLabel)}" class="min-h-screen bg-[#F8FAFC] text-slate-900 transition-colors dark:bg-[#090D16] dark:text-slate-100">${ICON_SPRITE_SVG}${params.bodyHtml}<script src="/afr-native.js" defer></script>${renderAnalyticsScriptsHtml()}</body></html>`;
}

function renderThemeButtonHtml(dict: Dictionary["header"]): string {
  const prefix = escapeHtml(dict.toggleTheme);
  const sys = escapeHtml(dict.themeSystem);
  const light = escapeHtml(dict.themeLight);
  const dark = escapeHtml(dict.themeDark);
  return `<button type="button" data-afr-theme-toggle data-label-prefix="${prefix}" data-label-system="${sys}" data-label-light="${light}" data-label-dark="${dark}" aria-label="${prefix}: ${sys}" title="${prefix}: ${sys}" class="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 transition-colors hover:border-slate-300 hover:bg-slate-50 cursor-pointer dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-slate-700 dark:hover:bg-slate-800">${renderIconUse("afr-ic-monitor", "h-4 w-4", { extraAttrs: 'data-afr-theme-icon="system"' })}${renderIconUse("afr-ic-sun", "hidden h-4 w-4 text-amber-500", { extraAttrs: 'data-afr-theme-icon="light"' })}${renderIconUse("afr-ic-moon", "hidden h-4 w-4 text-blue-600 dark:text-blue-400", { extraAttrs: 'data-afr-theme-icon="dark"' })}</button>`;
}

const EN_LOCALE_MENU_LABELS: Record<Locale, string> = {
  en: "English",
  zh: "Chinese (Simplified)",
  "zh-TW": "Chinese (Traditional)",
  ja: "Japanese",
};

function renderLanguageDropdownHtml(params: {
  locale: Locale;
  dict: Dictionary["header"];
  buildHref: (loc: Locale) => string;
}): string {
  const optionsHtml = LOCALES.map((loc) => {
    const active = loc === params.locale;
    const href = escapeHtml(params.buildHref(loc));
    const displayLabel =
      params.locale === "en"
        ? EN_LOCALE_MENU_LABELS[loc]
        : LOCALE_LABELS[loc].native;
    return `<a href="${href}" data-afr-locale-link="${loc}" role="option" aria-selected="${active ? "true" : "false"}" class="flex items-center justify-between rounded-xl px-3 py-2 text-[13px] transition-colors ${
      active
        ? "bg-slate-100 font-semibold text-slate-900 dark:bg-slate-800 dark:text-white"
        : "font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/60 dark:hover:text-white"
    }"><span>${escapeHtml(displayLabel)}</span>${
      active
        ? renderIconUse("afr-ic-check", "h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400")
        : ""
    }</a>`;
  }).join("");

  return `<div class="relative"><button type="button" data-afr-lang-toggle aria-expanded="false" aria-haspopup="listbox" aria-label="${escapeHtml(params.dict.switchLang)}" title="${escapeHtml(params.dict.switchLang)}" class="inline-flex h-8 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 text-xs font-semibold leading-none text-slate-800 transition-colors hover:border-slate-300 hover:bg-slate-50 sm:px-3 cursor-pointer dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 dark:hover:border-slate-700 dark:hover:bg-slate-800">${renderIconUse("afr-ic-globe", "h-3.5 w-3.5 text-slate-600 dark:text-slate-300")}<span>${escapeHtml(LOCALE_LABELS[params.locale].short)}</span></button><div data-afr-lang-menu role="listbox" aria-label="${escapeHtml(params.dict.languageMenuTitle)}" class="hidden absolute right-0 top-full z-50 mt-2 w-44 rounded-2xl border border-slate-200/90 bg-white p-1.5 shadow-xl shadow-slate-900/10 dark:border-slate-800 dark:bg-[#111827] dark:shadow-black/40"><div class="px-3 pt-1.5 pb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">${escapeHtml(params.dict.languageMenuTitle)}</div><div class="space-y-0.5">${optionsHtml}</div></div></div>`;
}

interface BoardHeaderOptions {
  activeDate: string;
  latestDate: string;
  availableDates: readonly string[];
  isHubPage: boolean;
  showSearch: boolean;
  showSaved: boolean;
}

function renderArchiveDatePickerHtml(params: {
  locale: Locale;
  dict: Dictionary["header"];
  activeDate: string;
  latestDate: string;
  availableDates: readonly string[];
}): string {
  const { locale, dict, activeDate, latestDate, availableDates } = params;
  const formattedHeaderDate = formatHeaderArchiveDate(activeDate, latestDate);
  const groups = new Map<string, string[]>();
  for (const d of availableDates) {
    const month = d.slice(0, 7);
    const list = groups.get(month);
    if (list) list.push(d);
    else groups.set(month, [d]);
  }
  const monthsHtml = Array.from(groups.entries())
    .map(([month, monthDates]) => {
      const cellsHtml = monthDates
        .map((d) => {
          const isCurrent = d === activeDate;
          const isLatest = d === latestDate;
          const targetHref = buildLocalePath(locale, d, latestDate);
          return `<a href="${escapeHtml(targetHref)}" title="${escapeHtml(d)}" class="flex items-center justify-center gap-1 rounded-md border px-2 py-1 font-mono text-xs font-medium tabular-nums transition-colors ${
            isCurrent
              ? "border-slate-900 bg-slate-900 text-white dark:border-blue-500 dark:bg-blue-600 dark:text-white"
              : "border-slate-200/80 bg-slate-50/80 text-slate-700 hover:border-blue-300 hover:bg-blue-50/70 hover:text-blue-700 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300 dark:hover:border-blue-500/40 dark:hover:text-blue-300"
          }"><span>${escapeHtml(d.slice(5))}</span>${
            isLatest
              ? `<span class="h-1.5 w-1.5 rounded-full ${isCurrent ? "bg-emerald-300" : "bg-emerald-500"}"></span>`
              : ""
          }</a>`;
        })
        .join("");
      return `<div><div class="mb-1.5 font-mono text-[11px] font-bold text-slate-400 dark:text-slate-500">${escapeHtml(month)}</div><div class="grid grid-cols-3 gap-1.5">${cellsHtml}</div></div>`;
    })
    .join("");

  const backToLatestLink =
    latestDate && activeDate !== latestDate
      ? `<a href="/${locale}" class="rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 transition-colors hover:bg-blue-100 dark:bg-blue-500/15 dark:text-blue-300 dark:hover:bg-blue-500/25">${escapeHtml(dict.backToLatestDate)}</a>`
      : "";

  return `<div class="relative"><button type="button" data-afr-date-toggle aria-expanded="false" aria-controls="daily-archive-popover" aria-label="${escapeHtml(`${activeDate} · ${dict.jumpToDate}`)}" title="${escapeHtml(`${activeDate} · ${dict.jumpToDate}`)}" class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs font-semibold text-slate-800 tabular-nums transition-colors hover:border-slate-300 hover:bg-slate-50 sm:px-3 cursor-pointer dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-slate-700 dark:hover:bg-slate-800">${renderIconUse("afr-ic-calendar", "h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500")}<span>${escapeHtml(formattedHeaderDate)}</span>${
    activeDate === latestDate
      ? `<span class="hidden rounded bg-emerald-500/15 px-1.5 py-0.5 font-sans text-[10px] leading-none font-semibold text-emerald-700 sm:inline dark:text-emerald-300">${escapeHtml(dict.latestBadge)}</span>`
      : ""
  }${renderIconUse("afr-ic-chevron-down", "h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform", { extraAttrs: "data-afr-date-chevron" })}</button><nav id="daily-archive-popover" data-afr-date-menu aria-label="${escapeHtml(dict.jumpToDate)}" class="hidden absolute left-1/2 top-full z-50 mt-2 w-72 -translate-x-1/2 rounded-xl border border-slate-200 bg-white p-3 shadow-lg sm:w-80 dark:border-slate-800 dark:bg-[#111827]"><div class="mb-2.5 flex items-center justify-between gap-2 border-b border-slate-100 pb-2 text-xs dark:border-slate-800"><span class="font-semibold text-slate-600 tabular-nums dark:text-slate-300">${escapeHtml(dict.archiveCount(availableDates.length))}</span>${backToLatestLink}</div><div class="thin-scrollbar max-h-64 space-y-3 overflow-y-auto pr-1">${monthsHtml}</div></nav></div>`;
}

function renderTopHeaderHtml(params: {
  locale: Locale;
  dict: Dictionary;
  maxWidthClass: string;
  centerLinkHref: string;
  centerLinkLabel: string;
  buildSwitcherHref: (loc: Locale) => string;
  showTagline?: boolean;
  boardHeader?: BoardHeaderOptions;
}): string {
  const { locale, dict, boardHeader } = params;
  const centerHtml =
    boardHeader && !boardHeader.isHubPage
      ? renderArchiveDatePickerHtml({
          locale,
          dict: dict.header,
          activeDate: boardHeader.activeDate,
          latestDate: boardHeader.latestDate,
          availableDates: boardHeader.availableDates,
        })
      : `<a href="${escapeHtml(params.centerLinkHref)}" class="hidden items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-white hover:text-blue-600 sm:inline-flex dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-blue-400">${escapeHtml(params.centerLinkLabel)}</a>`;

  const desktopSearchHtml = boardHeader?.showSearch
    ? `<div class="relative hidden md:block">${renderIconUse("afr-ic-search", "pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400")}<input type="text" data-afr-search data-afr-search-desktop placeholder="${escapeHtml(dict.header.searchDesktop)}" autocomplete="off" spellcheck="false" class="h-8 w-44 rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-7 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none xl:w-56 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-blue-500" /><button type="button" data-afr-search-clear aria-label="${escapeHtml(dict.filters.clearFilters)}" class="hidden absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer">${renderIconUse("afr-ic-x", "h-3.5 w-3.5")}</button></div>`
    : "";

  const savedButtonHtml = boardHeader?.showSaved
    ? `<button type="button" data-afr-saved-toggle aria-pressed="false" data-active-class="border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300" data-idle-class="border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300" class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 tabular-nums transition-colors hover:bg-slate-50 sm:px-2.5 cursor-pointer dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">${renderIconUse("afr-ic-bookmark", "h-3.5 w-3.5")}<span class="hidden sm:inline">${escapeHtml(dict.header.saved)}</span><span data-afr-saved-count class="font-mono">0</span></button>`
    : "";

  return `<header class="sticky top-0 z-40 h-14 border-b border-slate-200/90 bg-white/85 backdrop-blur-md dark:border-slate-800/90 dark:bg-[#090D16]/85"><div class="mx-auto flex h-full ${params.maxWidthClass} items-center justify-between gap-2.5 px-4 sm:px-6"><a href="/${locale}" class="flex shrink-0 items-center gap-2.5">${BRAND_LOGO_SVG}<div class="flex items-baseline gap-2"><span class="text-base font-bold tracking-tight">AI Founder Radar</span>${
    params.showTagline
      ? `<span class="hidden text-xs font-medium text-slate-500 lg:inline dark:text-slate-400">${escapeHtml(dict.header.tagline)}</span>`
      : ""
  }</div></a>${centerHtml}<div class="flex items-center gap-1.5 sm:gap-2">${desktopSearchHtml}${renderLanguageDropdownHtml({
    locale,
    dict: dict.header,
    buildHref: params.buildSwitcherHref,
  })}${savedButtonHtml}<button type="button" data-afr-feedback-open aria-label="${escapeHtml(dict.feedback.triggerTooltip)}" title="${escapeHtml(dict.feedback.triggerTooltip)}" class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-700 sm:px-2.5 cursor-pointer dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-blue-500/40 dark:hover:text-blue-300">${renderIconUse("afr-ic-message", "h-3.5 w-3.5 text-blue-600 dark:text-blue-400")}<span class="hidden sm:inline">${escapeHtml(dict.feedback.triggerLabel)}</span></button>${renderThemeButtonHtml(dict.header)}</div></div></header>`;
}

function renderNewsletterHtml(params: {
  locale: Locale;
  dict: Dictionary["sidebar"];
  placement: "sidebar" | "detail";
}): string {
  const { locale, dict, placement } = params;
  const siteKey = getConfiguredTurnstileSiteKey();
  const wrapperCls =
    placement === "detail"
      ? "rounded-2xl border border-blue-200/90 bg-gradient-to-br from-blue-50/75 via-white to-white p-5 sm:p-6 dark:border-blue-500/30 dark:from-blue-950/25 dark:via-[#111827] dark:to-[#111827]"
      : "rounded-xl border border-slate-200/90 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]";

  return `<div class="${wrapperCls}"><h3 class="text-sm font-bold text-slate-900 dark:text-white">${escapeHtml(dict.newsletterTitle)}</h3><p class="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">${escapeHtml(dict.newsletterDesc)}</p><form data-afr-newsletter-form data-locale="${locale}" data-msg-success="${escapeHtml(dict.newsletterSuccess)}" data-msg-confirm="${escapeHtml(dict.newsletterCheckInbox)}" data-msg-pending="${escapeHtml(dict.newsletterPendingMailer)}" data-msg-already="${escapeHtml(dict.newsletterAlready)}" data-msg-submitting="${escapeHtml(dict.newsletterSubmitting)}" data-msg-ratelimited="${escapeHtml(dict.newsletterRateLimited)}" data-msg-error="${escapeHtml(dict.newsletterError)}" data-msg-local="${escapeHtml(dict.newsletterLocalDemo)}" class="mt-3 space-y-2"><div class="flex flex-col gap-2 sm:flex-row"><input type="email" name="email" required autocomplete="email" placeholder="founder@company.com" class="h-9 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" /><input type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true" class="hidden" /><button type="submit" class="inline-flex h-9 shrink-0 items-center justify-center rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-600 cursor-pointer disabled:opacity-60 dark:bg-blue-600 dark:hover:bg-blue-500">${escapeHtml(dict.newsletterCta)}</button></div>${
    siteKey
      ? `<div class="afr-turnstile-slot empty:hidden" data-sitekey="${escapeHtml(siteKey)}" data-action="newsletter_subscribe"></div>`
      : ""
  }<p data-afr-newsletter-status class="hidden text-xs font-medium"></p></form></div>`;
}

function renderFeedbackDialogHtml(
  locale: Locale,
  dict: Dictionary["feedback"]
): string {
  const siteKey = getConfiguredTurnstileSiteKey();
  const typeRadios = FEEDBACK_TYPES.map((ft, idx) => {
    const label = dict.types[ft] ?? ft;
    return `<label class="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"><input type="radio" name="type" value="${ft}" ${idx === 0 ? "checked" : ""} class="accent-blue-600" /><span>${escapeHtml(label)}</span></label>`;
  }).join("");

  return `<dialog data-afr-feedback-dialog aria-label="${escapeHtml(dict.modalTitle)}" class="m-auto w-[min(92vw,32rem)] rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xl backdrop:bg-slate-950/60 dark:border-slate-800 dark:bg-[#111827] dark:text-slate-100"><div class="flex items-start justify-between gap-3"><div><h2 class="text-base font-bold">${escapeHtml(dict.modalTitle)}</h2><p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">${escapeHtml(dict.modalSubtitle)}</p></div><button type="button" data-afr-feedback-close aria-label="${escapeHtml(dict.closeCta)}" class="rounded-lg border border-slate-200 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800">${escapeHtml(dict.closeCta)}</button></div><form data-afr-feedback-form data-locale="${locale}" data-min-length="${FEEDBACK_MIN_LENGTH}" data-msg-tooshort="${escapeHtml(dict.tooShortError)}" data-msg-submitting="${escapeHtml(dict.submittingCta)}" data-msg-success="${escapeHtml(dict.successTitle)} — ${escapeHtml(dict.successDesc)}" data-msg-ratelimited="${escapeHtml(dict.rateLimitedError)}" data-msg-local="${escapeHtml(dict.localDemoError)}" data-msg-error="${escapeHtml(dict.submitError)}" class="mt-4 space-y-3"><div><div class="mb-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">${escapeHtml(dict.typeLabel)}</div><div class="flex flex-wrap gap-1.5">${typeRadios}</div></div><div><label class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">${escapeHtml(dict.messageLabel)}</label><textarea name="message" rows="4" required minlength="${FEEDBACK_MIN_LENGTH}" placeholder="${escapeHtml(dict.messagePlaceholders.suggestion)}" class="w-full rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"></textarea></div><div><label class="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">${escapeHtml(dict.contactLabel)}</label><input type="text" name="contact" placeholder="${escapeHtml(dict.contactPlaceholder)}" class="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" /></div><input type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true" class="hidden" />${
    siteKey
      ? `<div class="afr-turnstile-slot empty:hidden" data-sitekey="${escapeHtml(siteKey)}" data-action="feedback_submit"></div>`
      : ""
  }<p data-afr-feedback-status class="hidden text-xs font-medium"></p><div class="flex items-center justify-end gap-2 pt-1"><button type="button" data-afr-feedback-close class="inline-flex h-9 items-center rounded-lg border border-slate-200 px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800">${escapeHtml(dict.cancelCta)}</button><button type="submit" class="inline-flex h-9 items-center rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-blue-600 cursor-pointer disabled:opacity-60 dark:bg-blue-600 dark:hover:bg-blue-500">${escapeHtml(dict.submitCta)}</button></div></form></dialog>`;
}

function renderFooterHtml(params: {
  locale: Locale;
  dict: Dictionary;
  llmsHref: string;
  markdownTwinHref?: string;
}): string {
  const { locale, dict } = params;
  const sep = '<span class="text-slate-300 dark:text-slate-700">&middot;</span>';
  const mdLink = params.markdownTwinHref
    ? `${sep}<a href="${escapeHtml(params.markdownTwinHref)}" target="_blank" rel="noopener noreferrer" class="font-mono transition-colors hover:text-blue-600 dark:hover:text-blue-400">${escapeHtml(dict.signalDetail.markdownTwinLabel)}</a>`
    : "";

  return `<footer class="mt-10 border-t border-slate-200/80 pt-6 pb-10 text-center text-xs text-slate-400 dark:border-slate-800/80 dark:text-slate-500"><div class="mb-2.5 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 font-medium text-slate-500 dark:text-slate-400"><a href="/${locale}/about" class="transition-colors hover:text-blue-600 dark:hover:text-blue-400">${escapeHtml(dict.footer.aboutLabel)}</a>${sep}<a href="/${locale}/privacy" class="transition-colors hover:text-blue-600 dark:hover:text-blue-400">${escapeHtml(dict.footer.privacyLabel)}</a>${sep}<button type="button" data-afr-feedback-open class="inline-flex items-center gap-1 transition-colors hover:text-blue-600 cursor-pointer dark:hover:text-blue-400">${renderIconUse("afr-ic-message", "h-3.5 w-3.5")}<span>${escapeHtml(dict.feedback.footerLabel)}</span></button>${sep}<a href="/${locale}/feed.xml" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 transition-colors hover:text-orange-600 dark:hover:text-orange-400">${renderIconUse("afr-ic-rss", "h-3.5 w-3.5")}<span>${escapeHtml(dict.footer.rssLabel)}</span></a>${sep}<a href="/sitemap.xml" target="_blank" rel="noopener noreferrer" class="transition-colors hover:text-blue-600 dark:hover:text-blue-400">${escapeHtml(dict.footer.sitemapLabel)}</a>${sep}<a href="${escapeHtml(params.llmsHref)}" target="_blank" rel="noopener noreferrer" class="font-mono transition-colors hover:text-blue-600 dark:hover:text-blue-400">${escapeHtml(dict.footer.llmsLabel)}</a>${mdLink}${sep}<a href="https://github.com/wuyexiong/ai-founder-radar" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 transition-colors hover:text-slate-900 dark:hover:text-white"><span>${escapeHtml(dict.footer.githubLabel)}</span>${renderIconUse("afr-ic-external", "h-3 w-3")}</a></div><p>${escapeHtml(dict.footer.copyright)}</p></footer>`;
}

function renderSignalCardHtml(params: {
  item: SignalItem;
  locale: Locale;
  siteUrl: string;
  dict: Dictionary["card"];
  activeTopicSlug?: string | null;
  hubDateHref?: string;
}): string {
  const { item, locale, dict } = params;
  const platform = PLATFORM_META[item.sourcePlatform] ?? {
    label: item.sourcePlatform,
    dotClass: "bg-slate-400",
  };
  const categoryLabel = dict.categories[item.category] ?? dict.categories.launch;
  const borderLeftClass =
    CATEGORY_BORDER_CLASS[item.category] ?? CATEGORY_BORDER_CLASS.launch;
  const lens = getCardLensLabels(dict, item.category);
  const metricBadgeClass = resolveMetricBadgeClass(item.metricType);
  const scoreText = item.score.toFixed(1);
  const displaySublabel = localizeSourceSublabel(item.sourceSublabel, locale);
  const { safeSourceUrl, productUrl, discussionUrl } = resolveFastSignalLinks(item);
  const signalSlug =
    item.slug ||
    buildSignalSeoSlug({
      id: item.id,
      titleOrig: item.titleOrig,
      title: item.title,
      metricsBadge: item.metricsBadge,
    });
  const detailHref = `/${locale}/signal/${encodeURIComponent(signalSlug)}`;

  const visibleTagsHtml = item.tags
    .slice(0, 3)
    .map(
      (tag) =>
        `<span data-afr-f="tag" class="select-none rounded bg-slate-100/80 px-1.5 py-0.5 text-[11.5px] font-medium text-slate-500 dark:bg-slate-800/75 dark:text-slate-400">${escapeHtml(tag)}</span>`
    )
    .join("");

  const topicSlugs = (item.topics ?? [])
    .filter((slug): slug is TopicSlug => isValidTopicSlug(slug))
    .slice(0, 2);

  const topicPillsHtml = topicSlugs
    .map((slug) => {
      const topicCopy = getTopicCopy(slug, locale);
      if (params.activeTopicSlug === slug) {
        return `<span aria-current="page" data-afr-topic="${slug}" title="${escapeHtml(topicCopy.label)}" class="inline-flex items-center rounded-full border border-blue-400/70 bg-blue-100/70 px-2.5 py-0.5 text-[11px] font-semibold text-blue-800 dark:border-blue-400/50 dark:bg-blue-500/20 dark:text-blue-200">${escapeHtml(topicCopy.shortLabel)}</span>`;
      }
      return `<a href="/${locale}/topic/${slug}" target="_blank" rel="noopener" data-afr-topic="${slug}" title="${escapeHtml(topicCopy.h1)}" class="inline-flex items-center gap-0.5 rounded-full border border-blue-200/80 bg-blue-50/55 px-2.5 py-0.5 text-[11px] font-medium text-blue-700 transition-colors hover:border-blue-300 hover:bg-blue-100/70 hover:text-blue-800 dark:border-blue-500/30 dark:bg-blue-950/35 dark:text-blue-300 dark:hover:border-blue-400/50 dark:hover:bg-blue-950/60 dark:hover:text-blue-200"><span>${escapeHtml(topicCopy.shortLabel)}</span>${renderIconUse("afr-ic-arrow-up-right", "h-3 w-3 opacity-75")}</a>`;
    })
    .join("");

  const lensCols =
    locale === "en"
      ? "sm:grid sm:grid-cols-[7.75rem_minmax(0,1fr)] sm:items-baseline sm:gap-2"
      : "sm:grid sm:grid-cols-[6rem_minmax(0,1fr)] sm:items-baseline sm:gap-2";

  const outboundLinksHtml =
    discussionUrl && productUrl
      ? `<a href="${escapeHtml(discussionUrl)}" data-afr-f="discussion-link" target="_blank" rel="noopener noreferrer" class="ml-0.5 inline-flex h-7 items-center gap-1 rounded-md border border-slate-200/90 bg-white px-2 text-xs font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-300 dark:hover:bg-slate-800"><span>${escapeHtml(dict.viewSource)}</span>${renderIconUse("afr-ic-external", "h-3 w-3 opacity-80")}</a><a href="${escapeHtml(productUrl)}" data-afr-f="product-link" target="_blank" rel="noopener noreferrer" class="inline-flex h-7 items-center gap-1 rounded-md border border-blue-200/95 bg-blue-50/75 px-2.5 text-xs font-semibold text-blue-700 transition-colors hover:border-blue-300 hover:bg-blue-100/80 hover:text-blue-800 dark:border-blue-500/35 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:border-blue-400/50 dark:hover:bg-blue-950/65 dark:hover:text-blue-200"><span>${escapeHtml(dict.visitProduct)}</span>${renderIconUse("afr-ic-arrow-up-right", "h-3.5 w-3.5")}</a>`
      : `<a href="${escapeHtml(productUrl ?? discussionUrl ?? safeSourceUrl)}" data-afr-f="${productUrl ? "product-link" : "discussion-link"}" target="_blank" rel="noopener noreferrer" class="ml-0.5 inline-flex h-7 items-center gap-1 rounded-md border border-slate-200/95 bg-slate-50/90 px-2.5 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/80 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-800/85 dark:text-slate-200 dark:hover:border-blue-500/50 dark:hover:bg-blue-950/45 dark:hover:text-blue-300"><span>${escapeHtml(productUrl ? dict.visitProduct : dict.viewSource)}</span>${renderIconUse("afr-ic-external", "h-3.5 w-3.5")}</a>`;

  const origTitleAttr =
    locale !== "en" && item.titleOrig && item.titleOrig !== item.title
      ? ` data-afr-title-orig="${escapeHtml(item.titleOrig)}"`
      : "";

  return `<article id="${escapeHtml(item.id)}" data-afr-card data-category="${escapeHtml(item.category)}" data-top-pick="${item.isTopPick ? "1" : "0"}" data-afr-slug="${escapeHtml(signalSlug)}" data-afr-date="${escapeHtml(item.dateKey)}" data-afr-score="${scoreText}" data-afr-platform="${escapeHtml(item.sourcePlatform)}" data-afr-metric-type="${escapeHtml(item.metricType)}" data-afr-source-url="${escapeHtml(safeSourceUrl)}" data-afr-tags="${escapeHtml(item.tags.join("\u001f"))}"${origTitleAttr} class="group scroll-mt-28 rounded-xl border border-slate-200/90 bg-white p-4 sm:p-5 transition-all duration-300 hover:border-slate-300 hover:shadow-sm dark:border-slate-800 dark:bg-[#111827] dark:hover:border-slate-700"><div class="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"><div class="flex flex-wrap items-center gap-2"><a href="/${locale}/source/${encodeURIComponent(item.sourcePlatform)}" class="inline-flex items-center gap-1.5 font-medium text-slate-700 transition-colors hover:text-blue-600 dark:text-slate-300 dark:hover:text-blue-400"><span class="h-2 w-2 rounded-full ${platform.dotClass}"></span>${escapeHtml(platform.label)}</a>${
    displaySublabel
      ? `<span data-afr-f="sublabel" class="text-slate-400 dark:text-slate-500">&middot; ${escapeHtml(displaySublabel)}</span>`
      : ""
  }<span class="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">${escapeHtml(categoryLabel)}</span>${
    item.ageBadge
      ? `<span class="rounded border border-slate-200/80 bg-slate-50/90 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-slate-500 tabular-nums dark:border-slate-700/80 dark:bg-slate-800/60 dark:text-slate-400">${escapeHtml(item.ageBadge)}</span>`
      : ""
  }${
    params.hubDateHref
      ? `<a href="${escapeHtml(params.hubDateHref)}" class="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-blue-950/40 dark:hover:text-blue-300">${renderIconUse("afr-ic-calendar", "h-3 w-3")}<span>${escapeHtml(item.dateKey)}</span></a>`
      : ""
  }</div><div class="flex items-center gap-1.5 tabular-nums"><span data-afr-f="badge" class="inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11.5px] font-semibold ${metricBadgeClass}">${escapeHtml(item.metricsBadge)}</span><a href="${detailHref}"${
    item.isTopPick ? ' data-top-pick="true"' : ""
  } title="${escapeHtml(`${item.isTopPick ? dict.topPickTooltip(scoreText) : dict.scoreTooltip} · ${dict.readDetail}`)}" class="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px] tabular-nums transition-colors ${
    item.isTopPick
      ? "border-orange-200/90 bg-orange-50/85 font-bold text-orange-800 hover:border-orange-300 hover:bg-orange-100/80 dark:border-orange-500/35 dark:bg-orange-500/15 dark:text-orange-300"
      : "border-slate-200 bg-slate-50 font-semibold text-slate-600 hover:border-blue-300 hover:bg-blue-50/70 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300"
  }">${
    item.isTopPick
      ? renderIconUse("afr-ic-flame", "h-3 w-3 shrink-0 text-orange-500 dark:text-orange-400")
      : ""
  }<span>${scoreText}</span><span class="sr-only"> — ${escapeHtml(dict.readDetail)}: ${escapeHtml(item.title)}</span></a></div></div><div class="mb-3.5"><h3 class="text-[16.5px] font-semibold leading-snug text-slate-900 dark:text-slate-50"><a href="${detailHref}" data-afr-f="title" class="transition-colors hover:text-blue-600 dark:hover:text-blue-400">${escapeHtml(item.title)}</a></h3></div><div class="mb-3.5 space-y-2 rounded-lg border border-slate-200/70 border-l-[3px] bg-slate-50/85 p-3.5 text-[13.5px] leading-relaxed dark:border-slate-800/90 dark:bg-slate-900/60 ${borderLeftClass}"><div class="${lensCols}"><span data-afr-f="lens-what" class="mr-1.5 font-semibold text-slate-700 sm:mr-0 dark:text-slate-300">${escapeHtml(lens.whatItIs)}</span><span data-afr-f="what" class="text-slate-600 dark:text-slate-300">${escapeHtml(item.whatItIs)}</span></div><div class="${lensCols}"><span data-afr-f="lens-biz" class="mr-1.5 font-semibold text-slate-700 sm:mr-0 dark:text-slate-300">${escapeHtml(lens.monetization)}</span><span data-afr-f="biz" class="text-slate-600 tabular-nums dark:text-slate-300">${escapeHtml(item.businessSignal)}</span></div><div class="border-t border-slate-200/60 pt-2 dark:border-slate-800/80 ${lensCols}"><span data-afr-f="lens-playbook" class="mr-1.5 font-semibold text-slate-900 sm:mr-0 dark:text-slate-100">${escapeHtml(lens.playbook)}</span><span data-afr-f="playbook" class="font-medium text-slate-800 dark:text-slate-100">${escapeHtml(item.indieTakeaway)}</span></div></div><div class="flex flex-wrap items-center justify-between gap-2 pt-0.5"><div class="flex flex-wrap items-center gap-1.5">${visibleTagsHtml}${
    visibleTagsHtml && topicPillsHtml
      ? '<span aria-hidden="true" class="mx-0.5 h-3 w-px bg-slate-200 dark:bg-slate-700/80"></span>'
      : ""
  }${topicPillsHtml}</div><div class="ml-auto flex items-center gap-1"><button type="button" data-afr-share-x aria-label="${escapeHtml(dict.shareXTooltip)}" title="${escapeHtml(dict.shareXTooltip)}" class="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-white">${renderIconUse("afr-ic-x-brand", "h-3.5 w-3.5", { solid: true })}</button><button type="button" data-afr-copy-brief data-copy-label="${escapeHtml(dict.copyBrief)}" data-copied-label="${escapeHtml(dict.copiedBrief)}" aria-label="${escapeHtml(dict.copyBriefTooltip)}" title="${escapeHtml(dict.copyBriefTooltip)}" class="inline-flex h-7 w-7 items-center justify-center rounded-md text-xs font-medium text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 cursor-pointer dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200">${renderIconUse("afr-ic-copy", "h-3.5 w-3.5", { extraAttrs: 'data-afr-copy-icon="copy"' })}${renderIconUse("afr-ic-check", "hidden h-3.5 w-3.5 shrink-0", { extraAttrs: 'data-afr-copy-icon="check"' })}<span data-afr-copy-label class="hidden"></span></button><button type="button" data-afr-bookmark data-compact-bookmark="1" data-signal-id="${escapeHtml(item.id)}" data-save-label="${escapeHtml(dict.save)}" data-saved-label="${escapeHtml(dict.saved)}" data-active-class="bg-amber-50 text-amber-600 hover:bg-amber-100 dark:bg-amber-500/15 dark:text-amber-400 dark:hover:bg-amber-500/25" data-idle-class="text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200" aria-pressed="false" aria-label="${escapeHtml(dict.save)}" title="${escapeHtml(dict.save)}" class="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 cursor-pointer dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200">${renderIconUse("afr-ic-bookmark", "h-3.5 w-3.5", { extraAttrs: "data-afr-bookmark-icon" })}</button>${outboundLinksHtml}</div></div></article>`;
}

function renderHubDirectorySectionHtml(params: {
  locale: Locale;
  dict: Dictionary["hub"];
  hubDirectory: HubDirectory;
  currentHub?: { kind: "topic" | "source"; slug: string };
  topicsOnly?: boolean;
}): string {
  const { locale, dict, hubDirectory, currentHub } = params;
  const activeTopics = hubDirectory.topics ?? [];
  const activeSources = params.topicsOnly ? [] : (hubDirectory.sources ?? []);
  if (activeTopics.length === 0 && activeSources.length === 0) return "";

  const topicsHtml =
    activeTopics.length > 0
      ? `<div><h2 class="mb-3 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">${renderIconUse("afr-ic-compass", "h-3.5 w-3.5 text-blue-600 dark:text-blue-400")}<span>${escapeHtml(dict.directoryTopicsTitle)}</span></h2><div class="flex flex-wrap gap-2">${activeTopics
          .map(({ slug, count }) => {
            const topicCopy = getTopicCopy(slug, locale);
            const isCurrent =
              currentHub?.kind === "topic" && currentHub.slug === slug;
            return `<a href="/${locale}/topic/${slug}" class="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors tabular-nums ${
              isCurrent
                ? "border-blue-600 bg-blue-600 text-white"
                : "border-slate-200 bg-slate-50/80 text-slate-700 hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-700 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300 dark:hover:border-blue-500/40 dark:hover:text-blue-300"
            }"><span>${escapeHtml(topicCopy.label)}</span>${
              count > 0
                ? `<span class="rounded px-1.5 py-0.2 font-mono text-[10.5px] ${
                    isCurrent
                      ? "bg-white/20 text-white"
                      : "bg-white text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                  }">${count}</span>`
                : ""
            }</a>`;
          })
          .join("")}</div></div>`
      : "";

  const sourcesHtml =
    activeSources.length > 0
      ? `<div class="${
          activeTopics.length > 0
            ? "mt-4 border-t border-slate-100 pt-4 dark:border-slate-800/80"
            : ""
        }"><h2 class="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">${escapeHtml(dict.directorySourcesTitle)}</h2><div class="flex flex-wrap gap-2">${activeSources
          .map(({ platform, count }) => {
            const meta = PLATFORM_META[platform] ?? {
              label: platform,
              dotClass: "bg-slate-400",
            };
            const isCurrent =
              currentHub?.kind === "source" && currentHub.slug === platform;
            return `<a href="/${locale}/source/${encodeURIComponent(platform)}" class="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors tabular-nums ${
              isCurrent
                ? "border-slate-900 bg-slate-900 text-white dark:border-blue-500 dark:bg-blue-600"
                : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900/50 dark:text-slate-300 dark:hover:border-slate-700"
            }"><span class="h-2 w-2 rounded-full ${
              isCurrent ? "bg-white" : meta.dotClass
            }"></span><span>${escapeHtml(meta.label)}</span>${
              count > 0
                ? `<span class="font-mono text-[10.5px] ${
                    isCurrent ? "text-white/80" : "text-slate-400"
                  }">${count}</span>`
                : ""
            }</a>`;
          })
          .join("")}</div></div>`
      : "";

  return `<section aria-label="Topic and Source Directories" class="mt-10 rounded-2xl border border-slate-200/90 bg-white p-5 dark:border-slate-800 dark:bg-[#111827]">${topicsHtml}${sourcesHtml}</section>`;
}

function renderAboutHtml(
  locale: Locale,
  siteUrl: string,
  cssHrefs: readonly string[]
): string {
  const dict = getDictionary(locale);
  const copy = getAboutDocCopy(locale);
  const metadata = buildStaticDocMetadata({
    locale,
    page: "about",
    title: copy.seoTitle,
    description: copy.description,
    breadcrumbLabel: copy.breadcrumbLabel,
  });
  const jsonLd = buildStaticDocJsonLd({
    locale,
    page: "about",
    title: copy.seoTitle,
    description: copy.description,
    breadcrumbLabel: copy.breadcrumbLabel,
  });

  const pillarsHtml = copy.pillars
    .map(
      (p) =>
        `<div class="rounded-xl border border-slate-200/80 bg-slate-50/85 p-4 dark:border-slate-800 dark:bg-slate-900/60"><h3 class="text-sm font-semibold text-slate-900 dark:text-slate-100">${escapeHtml(p.title)}</h3><p class="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">${escapeHtml(p.body)}</p></div>`
    )
    .join("");

  const sourcesRowsHtml = copy.sources
    .map(
      (src) =>
        `<tr><td class="px-3.5 py-2.5 font-semibold whitespace-nowrap text-slate-900 dark:text-slate-100">${escapeHtml(src.name)}</td><td class="px-3.5 py-2.5 whitespace-nowrap"><span class="rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">${escapeHtml(src.signalType)}</span></td><td class="px-3.5 py-2.5 leading-relaxed text-slate-600 dark:text-slate-300">${escapeHtml(src.commercialFocus)}</td></tr>`
    )
    .join("");

  const tiersHtml = copy.scoringTiers
    .map(
      (tier) =>
        `<div class="rounded-xl border border-slate-200/80 bg-slate-50/75 p-4 dark:border-slate-800 dark:bg-slate-900/55"><div class="flex flex-wrap items-center gap-2"><span class="rounded-md bg-slate-900 px-2 py-0.5 font-mono text-xs font-bold text-white tabular-nums dark:bg-blue-600">${escapeHtml(tier.range)}</span><span class="text-sm font-semibold text-slate-900 dark:text-white">${escapeHtml(tier.label)}</span></div><p class="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">${escapeHtml(tier.rule)}</p></div>`
    )
    .join("");

  const bodyHtml = `${renderTopHeaderHtml({
    locale,
    dict,
    maxWidthClass: "max-w-[1040px]",
    centerLinkHref: `/${locale}`,
    centerLinkLabel: dict.hub.backToLatest,
    buildSwitcherHref: (loc) => `/${loc}/about`,
  })}<div class="border-b border-slate-200/80 bg-white/60 dark:border-slate-800/70 dark:bg-[#111827]/50"><div class="mx-auto flex max-w-[1040px] flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs sm:px-6"><nav aria-label="Breadcrumb" class="flex flex-wrap items-center gap-1.5 text-slate-500 dark:text-slate-400"><a href="/${locale}" class="font-medium text-slate-700 hover:text-blue-600 dark:text-slate-300 dark:hover:text-blue-400">${escapeHtml(dict.hub.breadcrumbHome)}</a><span>/</span><span class="font-semibold text-slate-900 dark:text-white">${escapeHtml(copy.breadcrumbLabel)}</span></nav><a href="/${locale}" class="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 transition-colors hover:text-blue-600 sm:hidden dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">${escapeHtml(dict.hub.backToLatest)}</a></div></div><main class="mx-auto max-w-[1040px] px-4 py-6 sm:px-6"><article class="space-y-6"><section class="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs sm:p-8 dark:border-slate-800 dark:bg-[#111827]"><p class="text-xs font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">${escapeHtml(copy.eyebrow)}</p><h1 class="mt-2 text-2xl font-bold leading-snug tracking-tight text-slate-900 sm:text-3xl dark:text-white">${escapeHtml(copy.h1)}</h1><p class="mt-3.5 text-[15px] leading-relaxed text-slate-600 dark:text-slate-300">${escapeHtml(copy.lead)}</p><h2 class="mt-7 mb-3.5 text-base font-bold text-slate-900 dark:text-white">${escapeHtml(copy.pillarsHeading)}</h2><div class="grid grid-cols-1 gap-3.5 md:grid-cols-3">${pillarsHtml}</div></section><section class="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs sm:p-8 dark:border-slate-800 dark:bg-[#111827]"><h2 class="text-lg font-bold tracking-tight text-slate-900 dark:text-white">${escapeHtml(copy.sourcesHeading)}</h2><p class="mt-1.5 text-sm text-slate-600 dark:text-slate-300">${escapeHtml(copy.sourcesIntro)}</p><div class="mt-4 overflow-x-auto rounded-xl border border-slate-200/85 dark:border-slate-800"><table class="w-full min-w-[540px] border-collapse text-left text-xs"><thead><tr class="border-b border-slate-200/85 bg-slate-50/90 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400"><th scope="col" class="px-3.5 py-2.5 whitespace-nowrap">${escapeHtml(copy.sourcesCols.platform)}</th><th scope="col" class="px-3.5 py-2.5 whitespace-nowrap">${escapeHtml(copy.sourcesCols.signalType)}</th><th scope="col" class="px-3.5 py-2.5">${escapeHtml(copy.sourcesCols.focus)}</th></tr></thead><tbody class="divide-y divide-slate-100 bg-white dark:divide-slate-800/70 dark:bg-[#111827]">${sourcesRowsHtml}</tbody></table></div></section><section class="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs sm:p-8 dark:border-slate-800 dark:bg-[#111827]"><h2 class="text-lg font-bold tracking-tight text-slate-900 dark:text-white">${escapeHtml(copy.scoringHeading)}</h2><p class="mt-1.5 text-sm text-slate-600 dark:text-slate-300">${escapeHtml(copy.scoringIntro)}</p><div class="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">${tiersHtml}</div><div class="mt-6 border-t border-slate-100 pt-5 dark:border-slate-800"><h3 class="text-sm font-bold text-slate-900 dark:text-white">${escapeHtml(copy.openSourceHeading)}</h3><p class="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">${escapeHtml(copy.openSourceBody)}</p><div class="mt-5 flex flex-wrap items-center gap-3"><a href="/${locale}" class="inline-flex h-9 items-center rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-600 dark:bg-blue-600 dark:hover:bg-blue-500">${escapeHtml(copy.exploreCta)}</a><a href="/${locale}/privacy" class="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">${escapeHtml(copy.privacyCta)}</a></div></div></section></article>${renderFooterHtml({
    locale,
    dict,
    llmsHref: "/llms.txt",
  })}</main>${renderFeedbackDialogHtml(locale, dict.feedback)}`;

  return renderDocumentShell({
    locale,
    metadata,
    jsonLd,
    siteUrl,
    cssHrefs,
    bodyHtml,
  });
}

function renderPrivacyHtml(
  locale: Locale,
  siteUrl: string,
  cssHrefs: readonly string[]
): string {
  const dict = getDictionary(locale);
  const copy = getPrivacyDocCopy(locale);
  const metadata = buildStaticDocMetadata({
    locale,
    page: "privacy",
    title: copy.seoTitle,
    description: copy.description,
    breadcrumbLabel: copy.breadcrumbLabel,
  });
  const jsonLd = buildStaticDocJsonLd({
    locale,
    page: "privacy",
    title: copy.seoTitle,
    description: copy.description,
    breadcrumbLabel: copy.breadcrumbLabel,
  });

  const sectionsHtml = copy.sections
    .map((sec) => {
      const paras = sec.paragraphs
        .map(
          (p) =>
            `<p class="text-sm leading-relaxed text-slate-600 dark:text-slate-300">${escapeHtml(p)}</p>`
        )
        .join("");
      const bullets =
        sec.bullets && sec.bullets.length > 0
          ? `<ul class="mt-2 list-disc space-y-1.5 pl-5 text-[13.5px] leading-relaxed text-slate-700 dark:text-slate-200">${sec.bullets
              .map((b) => `<li>${escapeHtml(b)}</li>`)
              .join("")}</ul>`
          : "";
      return `<section class="space-y-2.5"><h2 class="text-base font-bold text-slate-900 dark:text-white">${escapeHtml(sec.title)}</h2>${paras}${bullets}</section>`;
    })
    .join("");

  const bodyHtml = `${renderTopHeaderHtml({
    locale,
    dict,
    maxWidthClass: "max-w-[1040px]",
    centerLinkHref: `/${locale}`,
    centerLinkLabel: dict.hub.backToLatest,
    buildSwitcherHref: (loc) => `/${loc}/privacy`,
  })}<div class="border-b border-slate-200/80 bg-white/60 dark:border-slate-800/70 dark:bg-[#111827]/50"><div class="mx-auto flex max-w-[1040px] flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs sm:px-6"><nav aria-label="Breadcrumb" class="flex flex-wrap items-center gap-1.5 text-slate-500 dark:text-slate-400"><a href="/${locale}" class="font-medium text-slate-700 hover:text-blue-600 dark:text-slate-300 dark:hover:text-blue-400">${escapeHtml(dict.hub.breadcrumbHome)}</a><span>/</span><span class="font-semibold text-slate-900 dark:text-white">${escapeHtml(copy.breadcrumbLabel)}</span></nav><a href="/${locale}" class="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 transition-colors hover:text-blue-600 sm:hidden dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">${escapeHtml(dict.hub.backToLatest)}</a></div></div><main class="mx-auto max-w-[1040px] px-4 py-6 sm:px-6"><article class="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs sm:p-8 dark:border-slate-800 dark:bg-[#111827]"><div class="flex flex-wrap items-center justify-between gap-2"><p class="text-xs font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">${escapeHtml(copy.eyebrow)}</p><span class="rounded bg-slate-100 px-2.5 py-0.5 font-mono text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">${escapeHtml(copy.lastUpdatedLabel)}</span></div><h1 class="mt-2 text-2xl font-bold leading-snug tracking-tight text-slate-900 sm:text-3xl dark:text-white">${escapeHtml(copy.h1)}</h1><p class="mt-3.5 text-[15px] leading-relaxed text-slate-600 dark:text-slate-300">${escapeHtml(copy.lead)}</p><div class="mt-7 space-y-6 border-t border-slate-100 pt-6 dark:border-slate-800">${sectionsHtml}</div><div class="mt-8 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-6 dark:border-slate-800"><a href="/${locale}/about" class="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">${escapeHtml(copy.aboutCta)}</a><a href="/${locale}" class="inline-flex h-9 items-center rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-600 dark:bg-blue-600 dark:hover:bg-blue-500">${escapeHtml(copy.exploreCta)}</a></div></article>${renderFooterHtml({
    locale,
    dict,
    llmsHref: "/llms.txt",
  })}</main>${renderFeedbackDialogHtml(locale, dict.feedback)}`;

  return renderDocumentShell({
    locale,
    metadata,
    jsonLd,
    siteUrl,
    cssHrefs,
    bodyHtml,
  });
}

function renderSignalDetailHtml(params: {
  payload: SignalDetailPayload;
  signalSlug: string;
  siteUrl: string;
  cssHrefs: readonly string[];
}): string {
  const { payload, signalSlug, siteUrl, cssHrefs } = params;
  const { locale, item, benchmark, relatedItems, hubDirectory, latestDateKey } =
    payload;
  const dict = getDictionary(locale);
  const lens = getCardLensLabels(dict.card, item.category);
  const metadata = buildSignalDetailMetadata({ locale, item });
  const jsonLd = buildSignalDetailJsonLd({ locale, item, benchmark });
  const factRows = buildSignalFactSheet({ locale, item, benchmark });
  const faqEntries = buildEnrichedSignalFaqEntries(locale, item, benchmark);

  const platform = PLATFORM_META[item.sourcePlatform] ?? {
    label: item.sourcePlatform,
    dotClass: "bg-slate-400",
  };
  const categoryLabel =
    dict.card.categories[item.category] ?? dict.card.categories.launch;
  const borderLeftClass =
    CATEGORY_BORDER_CLASS[item.category] ?? CATEGORY_BORDER_CLASS.launch;
  const metricBadgeClass = resolveMetricBadgeClass(item.metricType);
  const displaySublabel = localizeSourceSublabel(item.sourceSublabel, locale);
  const origSubtitle = resolveOriginalSubtitle({
    locale,
    title: item.title,
    titleOrig: item.titleOrig,
  });
  const { safeSourceUrl, productUrl, discussionUrl } = resolveFastSignalLinks(item);
  const issueHref = buildLocalePath(locale, item.dateKey, latestDateKey);
  const scoreText = item.score.toFixed(1);
  const topicPills = (item.topics ?? []).filter((slug): slug is TopicSlug =>
    isValidTopicSlug(slug)
  );
  const encodedSlug = encodeURIComponent(signalSlug);

  const tagsHtml = item.tags
    .map(
      (tag) =>
        `<span data-afr-f="tag" class="select-none rounded bg-slate-100/90 px-2 py-0.5 text-xs font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400">${escapeHtml(tag)}</span>`
    )
    .join("");
  const topicsHtml = topicPills
    .map((slug) => {
      const topicCopy = getTopicCopy(slug, locale);
      return `<a href="/${locale}/topic/${slug}" data-afr-topic="${slug}" class="inline-flex items-center gap-1 rounded-full border border-blue-200/85 bg-blue-50/60 px-2.5 py-0.5 text-xs font-medium text-blue-700 transition-colors hover:border-blue-300 hover:bg-blue-100/80 dark:border-blue-500/30 dark:bg-blue-950/35 dark:text-blue-300"><span>${escapeHtml(topicCopy.label)}</span><span aria-hidden="true">&#8599;</span></a>`;
    })
    .join("");

  const factRowsHtml = factRows
    .map(
      (row) =>
        `<tr class="transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/35"><th scope="row" class="align-top px-3.5 py-2.5 font-semibold text-slate-700 whitespace-nowrap dark:text-slate-300">${escapeHtml(row.label)}</th><td class="px-3.5 py-2.5 leading-relaxed text-slate-800 tabular-nums dark:text-slate-200">${
          row.href
            ? `<a href="${escapeHtml(row.href)}" class="font-medium text-blue-700 transition-colors hover:underline dark:text-blue-400">${escapeHtml(row.value)}</a>`
            : escapeHtml(row.value)
        }</td></tr>`
    )
    .join("");

  const faqHtml = faqEntries
    .map(
      (entry, idx) =>
        `<div class="${idx > 0 ? "pt-3.5 " : ""}${idx < faqEntries.length - 1 ? "pb-3.5" : ""}"><dt class="text-sm font-semibold text-slate-900 dark:text-slate-100">${escapeHtml(entry.question)}</dt><dd class="mt-1.5 text-[13.5px] leading-relaxed text-slate-600 tabular-nums dark:text-slate-300">${escapeHtml(entry.answer)}</dd></div>`
    )
    .join("");

  const relatedHtml =
    relatedItems.length > 0
      ? `<section class="mt-8"><div class="mb-3.5"><h2 class="text-base font-bold text-slate-900 dark:text-white">${escapeHtml(dict.signalDetail.relatedHeading)}</h2><p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">${escapeHtml(dict.signalDetail.relatedSubnote)}</p></div><div class="space-y-3.5">${relatedItems
          .slice(0, 4)
          .map((rel) =>
            renderSignalCardHtml({
              item: rel,
              locale,
              siteUrl,
              dict: dict.card,
              hubDateHref: buildLocalePath(locale, rel.dateKey, latestDateKey),
            })
          )
          .join("")}</div></section>`
      : "";

  const origCtaHtml =
    discussionUrl || (!productUrl && safeSourceUrl !== "#")
      ? `<a href="${escapeHtml(discussionUrl ?? safeSourceUrl)}" data-afr-f="discussion-link" target="_blank" rel="noopener noreferrer" class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-4 text-xs font-semibold transition-colors ${
          productUrl
            ? "border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200"
            : "border-slate-900 bg-slate-900 text-white hover:bg-blue-600 hover:border-blue-600 dark:border-blue-500 dark:bg-blue-600"
        }"><span>${escapeHtml(dict.signalDetail.viewOriginalCta)}</span>${renderIconUse("afr-ic-external", "h-3.5 w-3.5")}</a>`
      : "";

  const bodyHtml = `${renderTopHeaderHtml({
    locale,
    dict,
    maxWidthClass: "max-w-[1040px]",
    centerLinkHref: issueHref,
    centerLinkLabel: dict.signalDetail.backToIssue(item.dateKey),
    buildSwitcherHref: (loc) => `/${loc}/signal/${encodedSlug}`,
  })}<div class="border-b border-slate-200/80 bg-white/60 dark:border-slate-800/70 dark:bg-[#111827]/50"><div class="mx-auto flex max-w-[1040px] flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs sm:px-6"><nav aria-label="Breadcrumb" class="flex flex-wrap items-center gap-1.5 text-slate-500 dark:text-slate-400"><a href="/${locale}" class="font-medium text-slate-700 hover:text-blue-600 dark:text-slate-300 dark:hover:text-blue-400">${escapeHtml(dict.hub.breadcrumbHome)}</a><span>/</span><a href="${escapeHtml(issueHref)}" class="font-mono font-medium text-slate-700 hover:text-blue-600 dark:text-slate-300 dark:hover:text-blue-400">${escapeHtml(dict.signalDetail.breadcrumbDaily(item.dateKey))}</a><span>/</span><span class="font-semibold text-slate-900 dark:text-white">${escapeHtml(dict.signalDetail.breadcrumbSignal)}</span></nav><a href="${escapeHtml(issueHref)}" class="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 transition-colors hover:text-blue-600 sm:hidden dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">${escapeHtml(dict.signalDetail.backToIssue(item.dateKey))}</a></div></div><main class="mx-auto max-w-[1040px] px-4 py-6 sm:px-6"><article id="${escapeHtml(item.id)}" data-afr-card data-afr-detail-card data-category="${escapeHtml(item.category)}" data-top-pick="${item.isTopPick ? "1" : "0"}" data-afr-slug="${escapeHtml(signalSlug)}" data-afr-date="${escapeHtml(item.dateKey)}" data-afr-score="${scoreText}" data-afr-platform="${escapeHtml(item.sourcePlatform)}" data-afr-metric-type="${escapeHtml(item.metricType)}" data-afr-source-url="${escapeHtml(safeSourceUrl)}" data-afr-tags="${escapeHtml(item.tags.join("\u001f"))}" class="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs sm:p-7 dark:border-slate-800 dark:bg-[#111827]"><div class="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs"><div class="flex flex-wrap items-center gap-2"><a href="/${locale}/source/${encodeURIComponent(item.sourcePlatform)}" class="inline-flex items-center gap-1.5 font-semibold text-slate-800 hover:text-blue-600 dark:text-slate-200 dark:hover:text-blue-400"><span class="h-2.5 w-2.5 rounded-full ${platform.dotClass}"></span>${escapeHtml(platform.label)}</a>${
    displaySublabel
      ? `<span data-afr-f="sublabel" class="text-slate-400 dark:text-slate-500">&middot; ${escapeHtml(displaySublabel)}</span>`
      : ""
  }<span class="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">${escapeHtml(categoryLabel)}</span>${
    item.ageBadge
      ? `<span class="rounded border border-slate-200/80 bg-slate-50 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-600 tabular-nums dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300">${escapeHtml(item.ageBadge)}</span>`
      : ""
  }<a href="${escapeHtml(issueHref)}" class="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-600 hover:text-blue-600 dark:bg-slate-800 dark:text-slate-400">${renderIconUse("afr-ic-calendar", "h-3 w-3")}<span>${escapeHtml(item.dateKey)}</span></a></div><div class="flex items-center gap-2 tabular-nums"><span data-afr-f="badge" class="inline-flex items-center rounded-full border px-3 py-0.5 font-mono text-xs font-semibold ${metricBadgeClass}">${escapeHtml(item.metricsBadge)}</span><span title="${escapeHtml(item.isTopPick ? dict.card.topPickTooltip(scoreText) : dict.card.scoreTooltip)}" class="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-xs ${
    item.isTopPick
      ? "border-orange-200/90 bg-orange-50/85 font-bold text-orange-800 dark:border-orange-500/35 dark:bg-orange-500/15 dark:text-orange-300"
      : "border-slate-200 bg-slate-50 font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
  }">${
    item.isTopPick
      ? renderIconUse("afr-ic-flame", "h-3.5 w-3.5 text-orange-500 dark:text-orange-400")
      : ""
  }<span>${scoreText}</span></span></div></div><h1 data-afr-f="title" class="text-xl font-bold leading-snug tracking-tight text-slate-900 sm:text-2xl dark:text-white">${escapeHtml(item.title)}</h1>${
    origSubtitle
      ? `<p class="mt-1.5 text-sm text-slate-500 dark:text-slate-400">${escapeHtml(origSubtitle)}</p>`
      : ""
  }<div class="mt-5 space-y-3.5 rounded-xl border border-slate-200/80 border-l-4 bg-slate-50/90 p-4 text-[14.5px] leading-relaxed sm:p-5 dark:border-slate-800 dark:bg-slate-900/65 ${borderLeftClass}"><div><div data-afr-f="lens-what" class="mb-1 text-xs font-bold tracking-wide text-slate-500 dark:text-slate-400">${escapeHtml(lens.whatItIs)}</div><p data-afr-f="what" class="text-slate-800 dark:text-slate-200">${escapeHtml(item.whatItIs)}</p></div><div class="border-t border-slate-200/60 pt-3 dark:border-slate-800/80"><div data-afr-f="lens-biz" class="mb-1 text-xs font-bold tracking-wide text-slate-500 dark:text-slate-400">${escapeHtml(lens.monetization)}</div><p data-afr-f="biz" class="text-slate-800 tabular-nums dark:text-slate-200">${escapeHtml(item.businessSignal)}</p></div><div class="border-t border-slate-200/60 pt-3 dark:border-slate-800/80"><div data-afr-f="lens-playbook" class="mb-1 text-xs font-bold tracking-wide text-blue-700 dark:text-blue-400">${escapeHtml(lens.playbook)}</div><p data-afr-f="playbook" class="font-medium text-slate-900 dark:text-white">${escapeHtml(item.indieTakeaway)}</p></div></div><div class="mt-5 flex flex-wrap items-center gap-1.5">${tagsHtml}${
    item.tags.length > 0 && topicPills.length > 0
      ? '<span aria-hidden="true" class="mx-1 h-3.5 w-px bg-slate-200 dark:bg-slate-700"></span>'
      : ""
  }${topicsHtml}</div><div class="mt-6 flex flex-wrap items-center gap-2.5 border-t border-slate-100 pt-5 dark:border-slate-800/90">${
    productUrl
      ? `<a href="${escapeHtml(productUrl)}" data-afr-f="product-link" target="_blank" rel="noopener noreferrer" class="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-600 dark:bg-blue-600 dark:hover:bg-blue-500"><span>${escapeHtml(dict.signalDetail.visitProductCta)}</span>${renderIconUse("afr-ic-arrow-up-right", "h-3.5 w-3.5")}</a>`
      : ""
  }${origCtaHtml}<button type="button" data-afr-share-x class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-900 bg-slate-900 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 cursor-pointer dark:border-slate-100 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200">${renderIconUse("afr-ic-x-brand", "h-3.5 w-3.5", { solid: true })}<span>${escapeHtml(dict.signalDetail.shareXCta)}</span></button><button type="button" data-afr-copy-brief data-copy-label="${escapeHtml(dict.signalDetail.copyShareCta)}" data-copied-label="${escapeHtml(dict.card.copiedBrief)}" class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 cursor-pointer dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200">${renderIconUse("afr-ic-copy", "h-3.5 w-3.5", { extraAttrs: 'data-afr-copy-icon="copy"' })}${renderIconUse("afr-ic-check", "hidden h-3.5 w-3.5 shrink-0", { extraAttrs: 'data-afr-copy-icon="check"' })}<span data-afr-copy-label>${escapeHtml(dict.signalDetail.copyShareCta)}</span></button><button type="button" data-afr-bookmark data-signal-id="${escapeHtml(item.id)}" data-save-label="${escapeHtml(dict.card.save)}" data-saved-label="${escapeHtml(dict.card.saved)}" data-active-class="border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300" data-idle-class="border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200" aria-pressed="false" class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 cursor-pointer dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200">${renderIconUse("afr-ic-bookmark", "h-3.5 w-3.5", { extraAttrs: "data-afr-bookmark-icon" })}<span data-afr-bookmark-label>${escapeHtml(dict.card.save)}</span></button></div></article><section id="fact-sheet" aria-labelledby="signal-factsheet-heading" class="mt-6 rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-[#111827]"><h2 id="signal-factsheet-heading" class="mb-3.5 text-base font-bold tracking-tight text-slate-900 dark:text-white">${escapeHtml(dict.signalDetail.factSheetHeading)}</h2><div class="overflow-x-auto rounded-xl border border-slate-200/80 dark:border-slate-800"><table class="w-full border-collapse text-left text-[13px]"><thead><tr class="border-b border-slate-200/80 bg-slate-50/90 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400"><th scope="col" class="w-44 px-3.5 py-2.5 sm:w-52">${escapeHtml(dict.signalDetail.factColDimension)}</th><th scope="col" class="px-3.5 py-2.5">${escapeHtml(dict.signalDetail.factColValue)}</th></tr></thead><tbody class="divide-y divide-slate-100 bg-white dark:divide-slate-800/70 dark:bg-[#111827]">${factRowsHtml}</tbody></table></div></section><section id="faq" aria-labelledby="signal-faq-heading" class="mt-6 rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-[#111827]"><h2 id="signal-faq-heading" class="mb-4 text-base font-bold tracking-tight text-slate-900 dark:text-white">${escapeHtml(dict.signalDetail.faqHeading)}</h2><dl class="divide-y divide-slate-100 dark:divide-slate-800/80">${faqHtml}</dl></section>${relatedHtml}<section class="mt-8">${renderNewsletterHtml({
    locale,
    dict: dict.sidebar,
    placement: "detail",
  })}</section>${renderHubDirectorySectionHtml({
    locale,
    dict: dict.hub,
    hubDirectory,
    topicsOnly: true,
  })}${renderFooterHtml({
    locale,
    dict,
    llmsHref: `/${locale}/llms-full.txt`,
    markdownTwinHref: `/${locale}/signal/${encodedSlug}.md`,
  })}</main>${renderFeedbackDialogHtml(locale, dict.feedback)}`;

  return renderDocumentShell({
    locale,
    metadata,
    jsonLd,
    siteUrl,
    cssHrefs,
    bodyHtml,
  });
}

const NATIVE_MD_EXPORT_COPY: Record<
  Locale,
  {
    docTitle: string;
    subtitleTpl: string;
    scoreLabel: string;
    dateLabel: string;
    sourceLabel: string;
    categoryLabel: string;
    originalTitleLabel: string;
    tagsLabel: string;
    sourcePostLinkLabel: string;
    permalinkLabel: string;
    emptyNote: string;
  }
> = {
  en: {
    docTitle: "AI Founder Radar — Saved Commercial Signals & Research Notes",
    subtitleTpl: "Curated {n} bookmarked Micro-SaaS, Verified MRR & Pain Point signals",
    scoreLabel: "Score",
    dateLabel: "Issue Date",
    sourceLabel: "Source",
    categoryLabel: "Category",
    originalTitleLabel: "Original Title",
    tagsLabel: "Tags",
    sourcePostLinkLabel: "Original Post",
    permalinkLabel: "Radar Permalink",
    emptyNote: "No saved signals in this export.",
  },
  zh: {
    docTitle: "AI Founder Radar — 出海商机与产品灵感收藏笔记",
    subtitleTpl: "共导出 {n} 条高价值 Micro-SaaS、真实 MRR 与海外痛点信号",
    scoreLabel: "商业评分",
    dateLabel: "归档日期",
    sourceLabel: "一手信源",
    categoryLabel: "信号分类",
    originalTitleLabel: "英文原题",
    tagsLabel: "切口标签",
    sourcePostLinkLabel: "查看一手原帖",
    permalinkLabel: "本站永久锚点",
    emptyNote: "当前暂无已收藏的商业信号。",
  },
  "zh-TW": {
    docTitle: "AI Founder Radar — 出海商機與產品靈感收藏筆記",
    subtitleTpl: "共匯出 {n} 則高價值 Micro-SaaS、真實 MRR 與海外痛點信號",
    scoreLabel: "商業評分",
    dateLabel: "歸檔日期",
    sourceLabel: "一手來源",
    categoryLabel: "信號分類",
    originalTitleLabel: "英文原題",
    tagsLabel: "切角標籤",
    sourcePostLinkLabel: "檢視一手原帖",
    permalinkLabel: "本站永久連結",
    emptyNote: "目前尚無已收藏的商業信號。",
  },
  ja: {
    docTitle: "AI Founder Radar — 保存済みビジネスシグナル＆リサーチノート",
    subtitleTpl: "厳選 Micro-SaaS・リアルMRR・海外課題シグナル 全 {n} 件",
    scoreLabel: "スコア",
    dateLabel: "収録日",
    sourceLabel: "情報ソース",
    categoryLabel: "カテゴリ",
    originalTitleLabel: "英語原題",
    tagsLabel: "タグ",
    sourcePostLinkLabel: "元記事リンク",
    permalinkLabel: "パーマリンク",
    emptyNote: "保存済みのシグナルはありません。",
  },
};

function renderBoardI18nJsonHtml(locale: Locale, dict: Dictionary): string {
  const topicShortLabels: Record<string, string> = {};
  for (const slug of TOPIC_SLUGS) {
    topicShortLabels[slug] = getTopicCopy(slug, locale).shortLabel;
  }
  const data = {
    sourcesLabel: dict.filters.sourcesLabel,
    allSources: dict.filters.allSources,
    anglesLabel: dict.filters.anglesLabel,
    collapseAngles: dict.filters.collapseAngles,
    expandAnglesTpl: dict.filters.expandAngles(99991).replace("99991", "{n}"),
    emptySaved: dict.filters.emptySaved,
    emptyFiltered: dict.filters.emptyFiltered,
    resetAll: dict.filters.resetAll,
    searchingArchive: dict.filters.searchingArchive,
    archiveMatchesTpl: dict.filters.archiveMatchesHeading(99991).replace("99991", "{n}"),
    archiveMatchesSubnote: dict.filters.archiveMatchesSubnote,
    savedTitleSingle: dict.savedToolbar.title(1),
    savedTitlePluralTpl: dict.savedToolbar.title(99991).replace("99991", "{n}"),
    importSuccessAddedSingleTpl: dict.savedToolbar
      .importSuccess(1, 99992)
      .replace("99992", "{total}"),
    importSuccessAddedPluralTpl: dict.savedToolbar
      .importSuccess(99991, 99992)
      .replace("99991", "{added}")
      .replace("99992", "{total}"),
    importSuccessZeroTpl: dict.savedToolbar
      .importSuccess(0, 99992)
      .replace("99992", "{total}"),
    importError: dict.savedToolbar.importError,
    crossTabHintTpl: dict.filters.crossTabHint(99991).replace("99991", "{n}"),
    filterPlatformTpl: dict.filters
      .filterPlatform("__NAME__")
      .replace("__NAME__", "{name}"),
    categories: dict.card.categories,
    lensByCategory: dict.card.lensByCategory,
    cardLabels: {
      save: dict.card.save,
      saved: dict.card.saved,
      copyBrief: dict.card.copyBrief,
      copiedBrief: dict.card.copiedBrief,
      copyBriefTooltip: dict.card.copyBriefTooltip,
      shareXTooltip: dict.card.shareXTooltip,
      viewSource: dict.card.viewSource,
      visitProduct: dict.card.visitProduct,
      readDetail: dict.card.readDetail,
      scoreTooltip: dict.card.scoreTooltip,
      topPickTooltipTpl: dict.card
        .topPickTooltip("__SCORE__")
        .replace("__SCORE__", "{score}"),
      archivedFromTpl: dict.card
        .archivedFrom("__DATE__")
        .replace("__DATE__", "{date}"),
    },
    platformMeta: PLATFORM_META,
    topicShortLabels,
    markdownExportCopy: NATIVE_MD_EXPORT_COPY[locale] ?? NATIVE_MD_EXPORT_COPY.en,
  };
  return `<script type="application/json" id="afr-board-i18n">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;
}

function renderMobileSearchBarHtml(dict: Dictionary): string {
  return `<div class="mb-4 md:hidden"><div class="relative">${renderIconUse("afr-ic-search", "pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400")}<input type="text" data-afr-search placeholder="${escapeHtml(dict.header.searchMobile)}" autocomplete="off" spellcheck="false" class="h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-800 dark:bg-[#111827] dark:text-slate-100" /><button type="button" data-afr-search-clear aria-label="${escapeHtml(dict.filters.clearFilters)}" class="hidden absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer">${renderIconUse("afr-ic-x", "h-4 w-4")}</button></div></div>`;
}

function renderCategoryFilterBarHtml(
  items: readonly SignalItem[],
  dict: Dictionary,
  defaultTab: "top" | "all"
): string {
  const counts: Record<string, number> = {
    all: items.length,
    top: items.filter((i) => i.isTopPick).length,
    revenue: 0,
    launch: 0,
    pain_point: 0,
    ai_trend: 0,
  };
  for (const it of items) {
    counts[it.category] = (counts[it.category] ?? 0) + 1;
  }
  const activeCls =
    "border-slate-900 bg-slate-900 text-white shadow-xs dark:border-blue-500 dark:bg-blue-600 dark:text-white";
  const idleCls =
    "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:border-slate-800 dark:bg-[#111827] dark:text-slate-300 dark:hover:border-slate-700";

  const keys: Array<{
    id: "top" | "all" | SignalCategory;
    label: string;
    iconId: string;
    iconCls: string;
  }> = [
    { id: "top", label: dict.tabs.top, iconId: "afr-ic-flame", iconCls: "h-3.5 w-3.5 text-orange-500" },
    { id: "all", label: dict.tabs.all, iconId: "afr-ic-layers", iconCls: "h-3.5 w-3.5" },
    { id: "revenue", label: dict.tabs.revenue, iconId: "afr-ic-trending", iconCls: "h-3.5 w-3.5 text-emerald-500" },
    { id: "launch", label: dict.tabs.launch, iconId: "afr-ic-sparkles", iconCls: "h-3.5 w-3.5 text-amber-500" },
    { id: "pain_point", label: dict.tabs.pain_point, iconId: "afr-ic-target", iconCls: "h-3.5 w-3.5 text-blue-500" },
    { id: "ai_trend", label: dict.tabs.ai_trend, iconId: "afr-ic-terminal", iconCls: "h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" },
  ];

  const buttons = keys
    .map((k) => {
      const c = counts[k.id] ?? 0;
      const isDefault = k.id === defaultTab;
      return `<button type="button" data-afr-filter-cat="${k.id}" data-active-class="${activeCls}" data-idle-class="${idleCls}" aria-pressed="${isDefault ? "true" : "false"}" class="inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer tabular-nums ${
        isDefault ? activeCls : idleCls
      }">${renderIconUse(k.iconId, k.iconCls)}<span>${escapeHtml(k.label)}</span><span data-afr-tab-count class="rounded px-1.5 py-0.2 font-mono text-[11px] ${
        isDefault
          ? "bg-white/20 text-white"
          : "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400"
      }">${c}</span></button>`;
    })
    .join("");

  return `<div class="no-scrollbar sticky top-14 z-30 -mx-4 mb-2.5 flex items-center gap-1.5 overflow-x-auto bg-[#F8FAFC]/95 px-4 py-2 backdrop-blur-sm sm:mx-0 sm:px-0 dark:bg-[#090D16]/95">${buttons}</div>`;
}

function renderSecondaryFilterPanelHtml(
  items: readonly SignalItem[],
  dict: Dictionary,
  defaultTab: "top" | "all"
): string {
  const tabScopedItems =
    defaultTab === "top" ? items.filter((it) => it.isTopPick) : items;

  const totalByPlat = new Map<SourcePlatform, number>();
  const tabByPlat = new Map<SourcePlatform, number>();
  for (const item of items) {
    totalByPlat.set(
      item.sourcePlatform,
      (totalByPlat.get(item.sourcePlatform) ?? 0) + 1
    );
  }
  for (const item of tabScopedItems) {
    tabByPlat.set(
      item.sourcePlatform,
      (tabByPlat.get(item.sourcePlatform) ?? 0) + 1
    );
  }

  const platformOptions = PLATFORM_ORDER.filter(
    (p) => (totalByPlat.get(p) ?? 0) > 0
  ).map((p) => ({
    platform: p,
    tabCount: tabByPlat.get(p) ?? 0,
    totalCount: totalByPlat.get(p) ?? 0,
  }));

  const tagMap = new Map<string, number>();
  for (const item of tabScopedItems) {
    for (const tag of item.tags) {
      tagMap.set(tag, (tagMap.get(tag) ?? 0) + 1);
    }
  }
  const tagCounts = Array.from(tagMap.entries()).sort((a, b) => b[1] - a[1]);

  if (platformOptions.length <= 1 && tagCounts.length === 0) {
    return "";
  }

  const platformRowHtml =
    platformOptions.length > 1
      ? `<div data-afr-platform-row class="flex flex-wrap items-center gap-1.5"><span class="mr-0.5 text-[11px] font-semibold tracking-wide text-slate-400 dark:text-slate-500">${escapeHtml(dict.filters.sourcesLabel)}</span><button type="button" data-afr-filter-platform="" aria-pressed="true" class="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2 py-1 text-xs font-medium text-white transition-colors cursor-pointer tabular-nums dark:bg-blue-600 dark:text-white"><span>${escapeHtml(dict.filters.allSources)}</span><span data-afr-all-sources-count class="font-mono text-[10px] opacity-75">${tabScopedItems.length}</span></button>${platformOptions
          .map(({ platform, totalCount }) => {
            const meta = PLATFORM_META[platform] ?? {
              label: platform,
              dotClass: "bg-slate-400",
            };
            return `<button type="button" data-afr-filter-platform="${escapeHtml(platform)}" data-dot-class="${escapeHtml(meta.dotClass)}" data-total-count="${totalCount}" aria-pressed="false" title="${escapeHtml(dict.filters.filterPlatform(meta.label))}" class="inline-flex items-center gap-1.5 rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-200 cursor-pointer tabular-nums dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"><span data-afr-platform-dot class="h-1.5 w-1.5 rounded-full ${meta.dotClass}"></span><span>${escapeHtml(meta.label)}</span><span data-afr-platform-count class="font-mono text-[10px] opacity-70">${totalCount}</span></button>`;
          })
          .join("")}</div>`
      : "";

  const visibleTags = tagCounts.slice(0, COLLAPSED_TAG_LIMIT);
  const tagButtonsHtml = visibleTags
    .map(
      ([tag, count]) =>
        `<button type="button" data-afr-filter-tag="${escapeHtml(tag)}" aria-pressed="false" class="inline-flex items-center gap-1 rounded-md bg-slate-100/90 px-2 py-0.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-200 cursor-pointer tabular-nums dark:bg-slate-800/90 dark:text-slate-300 dark:hover:bg-slate-700"><span>${escapeHtml(tag)}</span><span class="font-mono text-[10px] opacity-70">${count}</span></button>`
    )
    .join("");
  const expandBtnHtml =
    tagCounts.length > COLLAPSED_TAG_LIMIT
      ? `<button type="button" data-afr-tags-toggle class="inline-flex items-center gap-0.5 rounded-md border border-dashed border-slate-300 px-2 py-0.5 text-[11px] font-medium text-slate-500 transition-colors hover:border-slate-400 hover:text-slate-800 dark:border-slate-700 dark:text-slate-400 dark:hover:border-slate-600 dark:hover:text-slate-200 cursor-pointer tabular-nums"><span>${escapeHtml(dict.filters.expandAngles(tagCounts.length - COLLAPSED_TAG_LIMIT))}</span>${renderIconUse("afr-ic-chevron-down", "h-3 w-3")}</button>`
      : "";

  const tagsRowHtml = `<div data-afr-tags-row class="${
    tagCounts.length === 0 ? "hidden " : ""
  }${
    platformOptions.length > 1
      ? "mt-2.5 border-t border-slate-100 pt-2.5 dark:border-slate-800/80"
      : ""
  }"><div data-afr-tags-container class="flex flex-wrap items-center gap-1.5"><span class="mr-0.5 text-[11px] font-semibold tracking-wide text-slate-400 dark:text-slate-500">${escapeHtml(dict.filters.anglesLabel)}</span>${tagButtonsHtml}${expandBtnHtml}</div></div>`;

  return `<div data-afr-secondary-filters class="mb-4 rounded-xl border border-slate-200/90 bg-white p-3 dark:border-slate-800 dark:bg-[#111827]">${platformRowHtml}${tagsRowHtml}</div>`;
}

function renderSavedToolbarHtml(dict: Dictionary): string {
  return `<div data-afr-saved-toolbar class="hidden mb-4 rounded-xl border border-amber-200/80 bg-amber-50/40 p-3 dark:border-amber-500/25 dark:bg-amber-950/15"><div class="flex flex-wrap items-center justify-between gap-2"><span class="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 tabular-nums dark:text-slate-200">${renderIconUse("afr-ic-bookmark", "h-3.5 w-3.5 text-amber-600 dark:text-amber-400")}<span data-afr-saved-title>${escapeHtml(dict.savedToolbar.title(0))}</span></span><div class="flex flex-wrap items-center gap-1.5"><input type="file" data-afr-import-input accept=".json,application/json" class="hidden" /><button type="button" data-afr-export-md disabled class="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:text-blue-600 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-500/40 dark:hover:text-blue-300">${renderIconUse("afr-ic-file-text", "h-3.5 w-3.5")}<span>${escapeHtml(dict.savedToolbar.exportMarkdown)}</span></button><button type="button" data-afr-export-json disabled class="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:text-blue-600 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-500/40 dark:hover:text-blue-300">${renderIconUse("afr-ic-download", "h-3.5 w-3.5")}<span>${escapeHtml(dict.savedToolbar.exportJson)}</span></button><button type="button" data-afr-import-json class="inline-flex items-center gap-1 rounded-lg border border-slate-900 bg-slate-900 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-slate-800 cursor-pointer dark:border-blue-500 dark:bg-blue-600 dark:hover:bg-blue-500">${renderIconUse("afr-ic-upload", "h-3.5 w-3.5")}<span>${escapeHtml(dict.savedToolbar.importJson)}</span></button></div></div><p data-afr-saved-notice role="status" class="hidden mt-2 rounded-lg px-2.5 py-1.5 text-xs font-medium"></p></div>`;
}

function renderSidebarHtml(params: {
  locale: Locale;
  payload: RadarPagePayload;
  dict: Dictionary;
  isHome?: boolean;
}): string {
  const { locale, payload, dict, isHome } = params;
  const top3 = [...payload.items]
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  const top3Html =
    top3.length > 0
      ? `<div class="rounded-xl border border-slate-200/90 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]"><h2 class="mb-2.5 flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400"><span>${escapeHtml(payload.hub ? dict.hub.top3HubTitle : dict.sidebar.top3Title)}</span><span class="font-mono text-[11px] font-normal">${escapeHtml(dict.sidebar.top3Locate)}</span></h2><div class="space-y-1.5">${top3
          .map((item, idx) => {
            const pMeta = PLATFORM_META[item.sourcePlatform];
            return `<button type="button" data-afr-focus-signal="${escapeHtml(item.id)}" class="group flex w-full items-start justify-between gap-2.5 rounded-lg p-1.5 text-left transition-colors hover:bg-slate-50 cursor-pointer dark:hover:bg-slate-800/60"><div class="flex items-start gap-2"><span class="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded bg-slate-100 font-mono text-[11px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-300">0${idx + 1}</span><div><span class="line-clamp-2 text-xs font-medium leading-snug text-slate-800 group-hover:text-blue-600 dark:text-slate-200 dark:group-hover:text-blue-400">${escapeHtml(item.title)}</span><div class="mt-1 flex items-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500">${
              pMeta
                ? `<span class="inline-flex items-center gap-1"><span class="h-1.5 w-1.5 rounded-full ${pMeta.dotClass}"></span>${escapeHtml(pMeta.label)}</span>`
                : ""
            }<span>&middot;</span><span class="font-mono text-emerald-600 dark:text-emerald-400">${escapeHtml(item.metricsBadge)}</span></div></div></div><span class="shrink-0 font-mono text-xs font-bold text-emerald-600 tabular-nums dark:text-emerald-400">${item.score.toFixed(1)}</span></button>`;
          })
          .join("")}</div></div>`
      : "";

  const weeklyLeaders =
    isHome &&
    !payload.hub &&
    payload.weeklyRevenueLeaders &&
    payload.weeklyRevenueLeaders.length > 0
      ? payload.weeklyRevenueLeaders
      : [];

  const weeklyLeadersHtml =
    weeklyLeaders.length > 0
      ? `<div class="rounded-xl border border-slate-200/90 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]"><div class="mb-2.5 flex items-center justify-between"><h2 class="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">${escapeHtml(dict.sidebar.weeklyRevenueTitle)}</h2><span class="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">${escapeHtml(dict.sidebar.weeklyRevenueBadge)}</span></div><div class="space-y-1.5">${weeklyLeaders
          .map((leader) => {
            const pMeta = PLATFORM_META[leader.sourcePlatform];
            const leaderSlug =
              leader.slug ||
              buildSignalSeoSlug({
                id: leader.id,
                titleOrig: leader.titleOrig,
                title: leader.title,
                metricsBadge: leader.metricsBadge,
              });
            return `<a href="/${locale}/signal/${encodeURIComponent(leaderSlug)}" class="group flex items-start justify-between gap-2 rounded-lg p-1.5 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60"><div class="min-w-0"><div class="line-clamp-1 text-xs font-medium text-slate-800 group-hover:text-blue-600 dark:text-slate-200 dark:group-hover:text-blue-400">${escapeHtml(leader.title)}</div><div class="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400 tabular-nums dark:text-slate-500">${
              pMeta ? `<span>${escapeHtml(pMeta.label)}</span>` : ""
            }<span>&middot;</span><span class="font-mono font-semibold text-emerald-600 dark:text-emerald-400">${escapeHtml(leader.metricsBadge)}</span><span>&middot;</span><span class="font-mono text-[10.5px]">${escapeHtml(leader.dateKey.slice(5))}</span></div></div></a>`;
          })
          .join("")}</div></div>`
      : "";

  const tools =
    payload.tools && payload.tools.length > 0
      ? payload.tools
      : dict.sidebar.tools;
  const toolsHtml = `<div class="rounded-xl border border-slate-200/90 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]"><div class="mb-2.5 flex items-center justify-between"><h2 class="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">${renderIconUse("afr-ic-wrench", "h-3.5 w-3.5")}<span>${escapeHtml(dict.sidebar.toolboxTitle)}</span></h2><span class="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">${escapeHtml(dict.sidebar.toolboxBadge)}</span></div><div class="space-y-1.5">${tools
    .map((tool) => {
      const safeToolUrl = fastSafeHttpUrl(tool.url);
      const href =
        safeToolUrl === "#"
          ? "#"
          : `${safeToolUrl}${safeToolUrl.includes("?") ? "&" : "?"}utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack`;
      return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" class="group flex items-start justify-between gap-2 rounded-lg border border-transparent px-2 py-1.5 transition-all hover:border-slate-200 hover:bg-slate-50 dark:hover:border-slate-800 dark:hover:bg-slate-800/50"><div><div class="flex items-center gap-1.5"><span class="text-xs font-semibold text-slate-900 group-hover:text-blue-600 dark:text-slate-100 dark:group-hover:text-blue-400">${escapeHtml(tool.name)}</span><span class="rounded bg-slate-100 px-1.5 py-0.2 text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">${escapeHtml(tool.freeTierNote)}</span></div><p class="mt-0.5 text-[11.5px] leading-snug text-slate-500 dark:text-slate-400">${escapeHtml(tool.tagline)}</p></div>${renderIconUse("afr-ic-external", "mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-300 group-hover:text-blue-500 dark:text-slate-600")}</a>`;
    })
    .join("")}</div></div>`;

  return `<aside class="lg:col-span-4"><div class="thin-scrollbar space-y-3.5 lg:sticky lg:top-[72px] lg:max-h-[calc(100vh-88px)] lg:overflow-y-auto lg:pr-0.5">${top3Html}${weeklyLeadersHtml}${toolsHtml}${renderNewsletterHtml({
    locale,
    dict: dict.sidebar,
    placement: "sidebar",
  })}</div></aside>`;
}

function renderEmptyAndArchiveBlocksHtml(dict: Dictionary): string {
  return `<div data-afr-empty-filter class="hidden rounded-xl border border-dashed border-slate-300 bg-white p-12 text-center dark:border-slate-800 dark:bg-[#111827]"><p data-afr-empty-msg class="text-sm font-medium text-slate-600 dark:text-slate-300">${escapeHtml(dict.filters.emptyFiltered)}</p><button type="button" data-afr-reset-filters class="mt-3 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white dark:bg-blue-600 cursor-pointer">${escapeHtml(dict.filters.resetAll)}</button></div><div data-afr-archive-loading class="hidden mt-4 flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-200 bg-white/80 py-3.5 text-xs text-slate-500 dark:border-slate-800 dark:bg-[#111827]/70 dark:text-slate-400"><span class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-blue-600 border-t-transparent dark:border-blue-400 dark:border-t-transparent"></span><span>${escapeHtml(dict.filters.searchingArchive)}</span></div><section data-afr-archive-section class="hidden space-y-3.5 mt-6 border-t border-slate-200/90 pt-5 dark:border-slate-800/90"><div class="rounded-xl border border-blue-200/80 bg-blue-50/55 px-4 py-2.5 dark:border-blue-500/25 dark:bg-blue-950/25"><div data-afr-archive-heading class="text-xs font-bold text-slate-900 dark:text-white"></div><p class="mt-0.5 text-[11.5px] text-slate-500 dark:text-slate-400">${escapeHtml(dict.filters.archiveMatchesSubnote)}</p></div><div data-afr-archive-list class="space-y-3.5"></div></section>`;
}

function renderStorageBadgeHtml(
  storageMode: RadarPagePayload["storageMode"],
  dict: Dictionary["overview"]
): string {
  if (storageMode === "supabase") {
    return `<span class="rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">${escapeHtml(dict.storageCloud)}</span>`;
  }
  if (process.env.NODE_ENV !== "production") {
    return `<span class="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">${escapeHtml(dict.storageLocal)}</span>`;
  }
  return "";
}

function renderHubHtml(params: {
  payload: RadarPagePayload;
  metadata: Metadata;
  jsonLd: unknown;
  siteUrl: string;
  cssHrefs: readonly string[];
}): string {
  const { payload, metadata, jsonLd, siteUrl, cssHrefs } = params;
  const { locale, items, hub, hubDirectory } = payload;
  const dict = getDictionary(locale);
  const hubInfo = hub!;
  const latestDateKey = payload.availableDates[0] ?? payload.activeDate;

  const topRows = [...items]
    .sort((a, b) => b.score - a.score || b.dateKey.localeCompare(a.dateKey))
    .slice(0, 8);

  const tableHtml =
    topRows.length > 0
      ? `<div class="mt-4 border-t border-slate-100 pt-4 dark:border-slate-800/80"><h2 class="mb-2.5 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">${escapeHtml(dict.hub.tableHeading(hubInfo.label, topRows.length))}</h2><div class="overflow-x-auto rounded-xl border border-slate-200/80 dark:border-slate-800"><table class="w-full min-w-[560px] border-collapse text-left text-xs"><thead><tr class="border-b border-slate-200/80 bg-slate-50/90 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400"><th scope="col" class="px-3 py-2">${escapeHtml(dict.hub.tableColCase)}</th><th scope="col" class="px-3 py-2 whitespace-nowrap">${escapeHtml(dict.hub.tableColMetric)}</th><th scope="col" class="px-3 py-2 whitespace-nowrap">${escapeHtml(dict.hub.tableColCategory)}</th><th scope="col" class="px-3 py-2 whitespace-nowrap">${escapeHtml(dict.hub.tableColSource)}</th><th scope="col" class="px-3 py-2 text-right whitespace-nowrap">${escapeHtml(dict.hub.tableColScore)}</th></tr></thead><tbody class="divide-y divide-slate-100 bg-white dark:divide-slate-800/70 dark:bg-[#111827]">${topRows
          .map((row) => {
            const slug =
              row.slug ||
              buildSignalSeoSlug({
                id: row.id,
                titleOrig: row.titleOrig,
                title: row.title,
                metricsBadge: row.metricsBadge,
              });
            const srcMeta = PLATFORM_META[row.sourcePlatform] ?? {
              label: row.sourcePlatform,
              dotClass: "bg-slate-400",
            };
            const metricColor =
              row.metricType === "revenue"
                ? "text-emerald-700 dark:text-emerald-300"
                : row.metricType === "pain"
                  ? "text-blue-700 dark:text-blue-300"
                  : "text-amber-700 dark:text-amber-300";
            return `<tr class="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"><td class="max-w-md px-3 py-2 font-medium text-slate-800 dark:text-slate-100"><a href="/${locale}/signal/${encodeURIComponent(slug)}" class="line-clamp-1 transition-colors hover:text-blue-600 dark:hover:text-blue-400">${escapeHtml(row.title)}</a></td><td class="px-3 py-2 font-mono font-semibold whitespace-nowrap tabular-nums ${metricColor}">${escapeHtml(row.metricsBadge)}</td><td class="px-3 py-2 whitespace-nowrap text-slate-600 dark:text-slate-400">${escapeHtml(dict.card.categories[row.category] ?? dict.card.categories.launch)}</td><td class="px-3 py-2 whitespace-nowrap text-slate-600 dark:text-slate-300"><span class="inline-flex items-center gap-1.5"><span class="h-1.5 w-1.5 rounded-full ${srcMeta.dotClass}"></span>${escapeHtml(srcMeta.label)}</span></td><td class="px-3 py-2 text-right font-mono font-bold whitespace-nowrap text-slate-700 tabular-nums dark:text-slate-200">${row.score.toFixed(1)}</td></tr>`;
          })
          .join("")}</tbody></table></div></div>`
      : "";

  const cardsHtml = items
    .map((item) =>
      renderSignalCardHtml({
        item,
        locale,
        siteUrl,
        dict: dict.card,
        activeTopicSlug: hubInfo.kind === "topic" ? hubInfo.slug : null,
        hubDateHref: buildLocalePath(locale, item.dateKey, latestDateKey),
      })
    )
    .join("");

  const bodyHtml = `${renderTopHeaderHtml({
    locale,
    dict,
    maxWidthClass: "max-w-[1240px]",
    centerLinkHref: `/${locale}`,
    centerLinkLabel: dict.hub.backToLatest,
    buildSwitcherHref: (loc) => `/${loc}/${hubInfo.kind}/${encodeURIComponent(hubInfo.slug)}`,
    showTagline: true,
    boardHeader: {
      activeDate: latestDateKey,
      latestDate: latestDateKey,
      availableDates: payload.availableDates,
      isHubPage: true,
      showSearch: true,
      showSaved: true,
    },
  })}<div class="border-b border-slate-200/80 bg-white/60 dark:border-slate-800/70 dark:bg-[#111827]/50"><div class="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs sm:px-6"><nav aria-label="Breadcrumb" class="flex flex-wrap items-center gap-1.5 text-slate-500 dark:text-slate-400"><a href="/${locale}" class="font-medium text-slate-700 hover:text-blue-600 dark:text-slate-300 dark:hover:text-blue-400">${escapeHtml(dict.hub.breadcrumbHome)}</a><span>/</span><span>${escapeHtml(hubInfo.kind === "topic" ? dict.hub.breadcrumbTopics : dict.hub.breadcrumbSources)}</span><span>/</span><span class="font-semibold text-slate-900 dark:text-white">${escapeHtml(hubInfo.label)}</span><span class="hidden text-slate-300 sm:inline dark:text-slate-700">|</span><span class="hidden font-mono text-[11px] sm:inline">${escapeHtml(dict.hub.updatedAt(hubInfo.latestDateKey))}</span></nav>${renderStorageBadgeHtml(payload.storageMode, dict.overview)}</div></div><main data-afr-board data-default-tab="all" data-active-date="${escapeHtml(latestDateKey)}" data-latest-date="${escapeHtml(latestDateKey)}" data-is-hub="1" data-is-archive="0" data-hub-kind="${hubInfo.kind}" data-hub-slug="${escapeHtml(hubInfo.slug)}" class="mx-auto max-w-[1240px] px-4 py-5 sm:px-6"><section class="mb-5 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-[#111827]"><div class="flex flex-wrap items-start justify-between gap-3"><div class="max-w-3xl"><h1 class="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl dark:text-white">${escapeHtml(hubInfo.h1)}</h1><p class="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">${escapeHtml(hubInfo.description)}</p></div><a href="/${locale}" class="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 sm:hidden dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">${escapeHtml(dict.hub.backToLatest)}</a></div><div class="mt-3.5 flex flex-wrap items-center gap-2 text-xs font-medium tabular-nums"><span class="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1 text-slate-800 dark:bg-slate-800 dark:text-slate-200"><span class="h-1.5 w-1.5 rounded-full bg-blue-500"></span>${escapeHtml(dict.hub.statsSignals(hubInfo.totalSignals))}</span>${
    hubInfo.revenueCount > 0
      ? `<span class="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">${escapeHtml(dict.hub.statsRevenue(hubInfo.revenueCount))}</span>`
      : ""
  }${
    hubInfo.painPointCount > 0
      ? `<span class="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2.5 py-1 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300">${escapeHtml(dict.hub.statsPainPoints(hubInfo.painPointCount))}</span>`
      : ""
  }${
    hubInfo.avgScore > 0
      ? `<span class="inline-flex items-center rounded-lg border border-slate-200 px-2.5 py-1 font-mono text-slate-600 dark:border-slate-700 dark:text-slate-300">${escapeHtml(dict.hub.statsAvgScore(hubInfo.avgScore.toFixed(1)))}</span>`
      : ""
  }</div>${tableHtml}</section>${renderMobileSearchBarHtml(dict)}<div class="grid grid-cols-1 items-start gap-6 lg:grid-cols-12"><div class="lg:col-span-8">${renderCategoryFilterBarHtml(items, dict, "all")}${renderSecondaryFilterPanelHtml(items, dict, "all")}${renderSavedToolbarHtml(dict)}<div data-afr-primary-list class="space-y-3.5">${cardsHtml}</div><div data-afr-saved-list class="hidden space-y-3.5"></div>${renderEmptyAndArchiveBlocksHtml(dict)}</div>${renderSidebarHtml({
    locale,
    payload,
    dict,
    isHome: false,
  })}</div>${
    hubDirectory
      ? renderHubDirectorySectionHtml({
          locale,
          dict: dict.hub,
          hubDirectory,
          currentHub: { kind: hubInfo.kind, slug: hubInfo.slug },
        })
      : ""
  }${renderFooterHtml({
    locale,
    dict,
    llmsHref: "/llms.txt",
  })}${renderBoardI18nJsonHtml(locale, dict)}</main>${renderFeedbackDialogHtml(locale, dict.feedback)}`;

  return renderDocumentShell({
    locale,
    metadata,
    jsonLd,
    siteUrl,
    cssHrefs,
    bodyHtml,
  });
}

function renderCardsWithInlineNewsletterHtml(params: {
  items: readonly SignalItem[];
  locale: Locale;
  siteUrl: string;
  dict: Dictionary;
}): string {
  const { items, locale, siteUrl, dict } = params;
  const inlineIdx = items.length > 0 ? Math.min(3, items.length - 1) : -1;
  return items
    .map((item, idx) => {
      const card = renderSignalCardHtml({
        item,
        locale,
        siteUrl,
        dict: dict.card,
      });
      if (idx === inlineIdx) {
        return `<div class="space-y-3.5">${card}<div data-afr-inline-newsletter class="lg:hidden">${renderNewsletterHtml({
          locale,
          dict: dict.sidebar,
          placement: "sidebar",
        })}</div></div>`;
      }
      return card;
    })
    .join("");
}

/**
 * 四语种首页 `/[locale]` 的 Worker 原生 HTML 渲染（零 React SSR / 零 RSC 序列化）：
 * - 完整还原 `RadarBoard` 视觉与交互（日历归档下拉、顶栏/移动端搜索、收藏夹视图、2 级联动筛选、Top Picks 分区、近期营收风向标与跨期检索）；
 * - 纯字符串模板输出，冷缓存 MISS 严格控制在 ~1–2ms CPU。
 */
function renderRadarHomeHtml(params: {
  payload: RadarPagePayload;
  siteUrl: string;
  cssHrefs: readonly string[];
}): string {
  const { payload, siteUrl, cssHrefs } = params;
  const { locale, overview, items, availableDates, hubDirectory } = payload;
  const dict = getDictionary(locale);
  const latestDate = availableDates[0] ?? payload.activeDate;
  const metadata = buildRadarMetadata({
    locale,
    dateKey: latestDate,
    isArchiveRoute: false,
    overview,
    items,
  });
  const jsonLd = buildRadarJsonLd({
    locale,
    dateKey: latestDate,
    isArchiveRoute: false,
    overview,
    items,
  });

  const topItems = items.filter((item) => item.isTopPick);
  const remainingItems = items.filter((item) => !item.isTopPick);
  const topCardsHtml = renderCardsWithInlineNewsletterHtml({
    items: topItems,
    locale,
    siteUrl,
    dict,
  });
  const remainingCardsHtml = remainingItems
    .map((item) =>
      renderSignalCardHtml({
        item,
        locale,
        siteUrl,
        dict: dict.card,
      })
    )
    .join("");

  const moreCuratedSectionHtml =
    remainingItems.length > 0
      ? `<section id="more-curated-today" data-afr-more-today aria-label="${escapeHtml(dict.filters.moreTodayHeading(remainingItems.length))}" class="mt-6 space-y-3.5 border-t border-slate-200/90 pt-5 dark:border-slate-800/90"><div data-afr-more-today-header class="rounded-xl border border-slate-200/85 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-[#111827]"><h2 class="text-xs font-bold text-slate-900 dark:text-white">${escapeHtml(dict.filters.moreTodayHeading(remainingItems.length))}</h2><p class="mt-0.5 text-[11.5px] text-slate-500 dark:text-slate-400">${escapeHtml(dict.filters.moreTodaySubnote)}</p></div><div data-afr-more-list class="space-y-3.5">${remainingCardsHtml}</div></section>`
      : "";

  const bodyHtml = `${renderTopHeaderHtml({
    locale,
    dict,
    maxWidthClass: "max-w-[1240px]",
    centerLinkHref: `/${locale}`,
    centerLinkLabel: formatHeaderArchiveDate(latestDate, latestDate),
    buildSwitcherHref: (loc) => buildLocalePath(loc, latestDate, latestDate),
    showTagline: true,
    boardHeader: {
      activeDate: latestDate,
      latestDate,
      availableDates,
      isHubPage: false,
      showSearch: true,
      showSaved: true,
    },
  })}<div class="border-b border-slate-200/80 bg-white/60 dark:border-slate-800/70 dark:bg-[#111827]/50"><div class="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs sm:px-6"><div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600 dark:text-slate-300"><span class="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white tabular-nums"><span class="h-2 w-2 rounded-full bg-emerald-500"></span>${escapeHtml(dict.overview.scannedSummary(overview.scannedCount, items.length))}</span><span class="hidden text-slate-300 sm:inline dark:text-slate-700">|</span><span class="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 tabular-nums">${renderIconUse("afr-ic-clock", "h-3.5 w-3.5")}<span>${escapeHtml(dict.overview.estReadTime(overview.estimatedReadMinutes))}</span></span></div>${renderStorageBadgeHtml(payload.storageMode, dict.overview)}</div></div><main data-afr-board data-default-tab="top" data-active-date="${escapeHtml(latestDate)}" data-latest-date="${escapeHtml(latestDate)}" data-is-hub="0" data-is-archive="0" class="mx-auto max-w-[1240px] px-4 py-5 sm:px-6"><h1 class="sr-only">${escapeHtml(dict.overview.headingSrOnly(latestDate))}</h1>${
    overview.summaryNote
      ? `<div class="mb-4 rounded-xl border border-blue-200/80 bg-blue-50/60 px-4 py-2.5 text-[13.5px] text-slate-700 dark:border-blue-500/20 dark:bg-blue-950/25 dark:text-slate-300"><span class="font-semibold text-blue-700 dark:text-blue-400">${escapeHtml(dict.overview.editorialPrefix)}</span>${escapeHtml(overview.summaryNote)}</div>`
      : ""
  }${renderMobileSearchBarHtml(dict)}<div class="grid grid-cols-1 items-start gap-6 lg:grid-cols-12"><div class="lg:col-span-8">${renderCategoryFilterBarHtml(items, dict, "top")}${renderSecondaryFilterPanelHtml(items, dict, "top")}${renderSavedToolbarHtml(dict)}<div data-afr-primary-list class="space-y-3.5">${topCardsHtml}</div><div data-afr-saved-list class="hidden space-y-3.5"></div>${renderEmptyAndArchiveBlocksHtml(dict)}${moreCuratedSectionHtml}</div>${renderSidebarHtml({
    locale,
    payload,
    dict,
    isHome: true,
  })}</div>${
    hubDirectory
      ? renderHubDirectorySectionHtml({
          locale,
          dict: dict.hub,
          hubDirectory,
        })
      : ""
  }${renderFooterHtml({
    locale,
    dict,
    llmsHref: "/llms.txt",
  })}${renderBoardI18nJsonHtml(locale, dict)}</main>${renderFeedbackDialogHtml(locale, dict.feedback)}`;

  return renderDocumentShell({
    locale,
    metadata,
    jsonLd,
    siteUrl,
    cssHrefs,
    bodyHtml,
  });
}

function renderDailyArchiveHtml(params: {
  payload: RadarPagePayload;
  date: string;
  siteUrl: string;
  cssHrefs: readonly string[];
}): string {
  const { payload, date, siteUrl, cssHrefs } = params;
  const { locale, overview, items, availableDates, hubDirectory } = payload;
  const dict = getDictionary(locale);
  const metadata = buildRadarMetadata({
    locale,
    dateKey: date,
    isArchiveRoute: true,
    overview,
    items,
  });
  const jsonLd = buildRadarJsonLd({
    locale,
    dateKey: date,
    isArchiveRoute: true,
    overview,
    items,
  });
  const latestDate = availableDates[0] ?? date;

  const cardsHtml = renderCardsWithInlineNewsletterHtml({
    items,
    locale,
    siteUrl,
    dict,
  });

  const bodyHtml = `${renderTopHeaderHtml({
    locale,
    dict,
    maxWidthClass: "max-w-[1240px]",
    centerLinkHref: `/${locale}`,
    centerLinkLabel: `${formatHeaderArchiveDate(date, latestDate)} · ${dict.header.backToLatestDate}`,
    buildSwitcherHref: (loc) => buildLocalePath(loc, date, latestDate),
    showTagline: true,
    boardHeader: {
      activeDate: date,
      latestDate,
      availableDates,
      isHubPage: false,
      showSearch: true,
      showSaved: true,
    },
  })}<div class="border-b border-slate-200/80 bg-white/60 dark:border-slate-800/70 dark:bg-[#111827]/50"><div class="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs sm:px-6"><div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600 dark:text-slate-300"><span class="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white tabular-nums"><span class="h-2 w-2 rounded-full bg-emerald-500"></span>${escapeHtml(dict.overview.scannedSummary(overview.scannedCount, items.length))}</span><span class="hidden text-slate-300 sm:inline dark:text-slate-700">|</span><span class="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 tabular-nums">${renderIconUse("afr-ic-clock", "h-3.5 w-3.5")}<span>${escapeHtml(dict.overview.estReadTime(overview.estimatedReadMinutes))}</span></span></div>${renderStorageBadgeHtml(payload.storageMode, dict.overview)}</div></div><main data-afr-board data-default-tab="all" data-active-date="${escapeHtml(date)}" data-latest-date="${escapeHtml(latestDate)}" data-is-hub="0" data-is-archive="1" class="mx-auto max-w-[1240px] px-4 py-5 sm:px-6"><h1 class="sr-only">${escapeHtml(dict.overview.headingSrOnly(date))}</h1>${
    overview.summaryNote
      ? `<div class="mb-4 rounded-xl border border-blue-200/80 bg-blue-50/60 px-4 py-2.5 text-[13.5px] text-slate-700 dark:border-blue-500/20 dark:bg-blue-950/25 dark:text-slate-300"><span class="font-semibold text-blue-700 dark:text-blue-400">${escapeHtml(dict.overview.editorialPrefix)}</span>${escapeHtml(overview.summaryNote)}</div>`
      : ""
  }${renderMobileSearchBarHtml(dict)}<div class="grid grid-cols-1 items-start gap-6 lg:grid-cols-12"><div class="lg:col-span-8">${renderCategoryFilterBarHtml(items, dict, "all")}${renderSecondaryFilterPanelHtml(items, dict, "all")}${renderSavedToolbarHtml(dict)}<div data-afr-primary-list class="space-y-3.5">${cardsHtml}</div><div data-afr-saved-list class="hidden space-y-3.5"></div>${renderEmptyAndArchiveBlocksHtml(dict)}</div>${renderSidebarHtml({
    locale,
    payload,
    dict,
    isHome: false,
  })}</div>${
    hubDirectory
      ? renderHubDirectorySectionHtml({
          locale,
          dict: dict.hub,
          hubDirectory,
        })
      : ""
  }${renderFooterHtml({
    locale,
    dict,
    llmsHref: "/llms.txt",
  })}${renderBoardI18nJsonHtml(locale, dict)}</main>${renderFeedbackDialogHtml(locale, dict.feedback)}`;

  return renderDocumentShell({
    locale,
    metadata,
    jsonLd,
    siteUrl,
    cssHrefs,
    bodyHtml,
  });
}

/**
 * Worker 原生 HTML SSR 分发器（绕开 `vinext` 双向 React SSR，确保冷缓存 MISS 严格 < 10ms CPU）：
 * - 接管 `/[locale]`、`/[locale]/about`、`/[locale]/privacy`、`/[locale]/signal/[id]`、
 *   `/[locale]/topic/[tag]`、`/[locale]/source/[platform]`、`/[locale]/daily/[date]`；
 * - 放行 `RSC: 1` 客户端软导航、`Accept: text/markdown` / `.md` 与 legacy `?date=` 首页跳转。
 */
export async function resolveWorkerNativeHtmlResponse(
  request: Request,
  options: { cssHrefs?: readonly string[]; isDev?: boolean } = {}
): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  if (request.headers.get("rsc") === "1") return null;
  if (prefersMarkdownOverHtml(request.headers.get("accept"))) return null;

  const url = new URL(request.url);
  if (url.pathname.toLowerCase().endsWith(".md")) return null;

  const segments = url.pathname.split("/").filter(Boolean);
  if (segments.length < 1) return null;

  const [locale, second, third] = segments;
  if (!locale || !isValidLocale(locale)) return null;

  const isHead = request.method === "HEAD";
  const isDev = Boolean(options.isDev);
  const cssHrefs = options.cssHrefs ?? [];
  const siteUrl = getSiteUrl();

  // 四语种首页：`/[locale]` 由此直接原生渲染，彻底绕开 React SSR；
  // 携带 legacy `?date=` 时放行给 middleware 执行 308 归档跳转；带尾斜杠 `/[locale]/` 放行给框架做规范化跳转。
  if (segments.length === 1) {
    if (url.searchParams.has("date")) return null;
    if (url.pathname.length > 1 && url.pathname.endsWith("/")) return null;
    const homePayload = await getRadarPayload(locale);
    return nativeHtmlOk(
      renderRadarHomeHtml({ payload: homePayload, siteUrl, cssHrefs }),
      EDGE_TTL_12_HOURS,
      isHead,
      isDev
    );
  }

  if (segments.length === 2) {
    if (second === "about") {
      return nativeHtmlOk(
        renderAboutHtml(locale, siteUrl, cssHrefs),
        EDGE_TTL_30_DAYS,
        isHead,
        isDev
      );
    }
    if (second === "privacy") {
      return nativeHtmlOk(
        renderPrivacyHtml(locale, siteUrl, cssHrefs),
        EDGE_TTL_30_DAYS,
        isHead,
        isDev
      );
    }
    return null;
  }

  if (segments.length !== 3 || !third) return null;

  if (second === "signal") {
    let decodedSegment = third;
    try {
      decodedSegment = decodeURIComponent(third);
    } catch {
      return nativeHtmlNotFound(isHead, isDev);
    }
    const targetId = extractCanonicalSignalId(decodedSegment);
    if (!targetId) {
      return nativeHtmlNotFound(isHead, isDev);
    }

    if (decodedSegment === targetId) {
      const slugHit = await resolveSignalCanonicalSlugById(decodedSegment);
      if (!slugHit) {
        return nativeHtmlNotFound(isHead, isDev);
      }
      if (decodedSegment !== slugHit.canonicalSlug) {
        return nativeHtmlRedirect308(
          `/${locale}/signal/${encodeURIComponent(slugHit.canonicalSlug)}${url.search}`,
          isDev
        );
      }
    }

    const payload = await getSignalDetailPayload(locale, decodedSegment);
    if (!payload) {
      return nativeHtmlNotFound(isHead, isDev);
    }

    const canonicalSlug = payload.item.slug || buildSignalSeoSlug(payload.item);
    if (decodedSegment !== canonicalSlug) {
      return nativeHtmlRedirect308(
        `/${locale}/signal/${encodeURIComponent(canonicalSlug)}${url.search}`,
        isDev
      );
    }

    return nativeHtmlOk(
      renderSignalDetailHtml({
        payload,
        signalSlug: canonicalSlug,
        siteUrl,
        cssHrefs,
      }),
      EDGE_TTL_30_DAYS,
      isHead,
      isDev
    );
  }

  if (second === "topic") {
    if (!isValidTopicSlug(third)) {
      return nativeHtmlNotFound(isHead, isDev);
    }
    const payload = await getTopicHubPayload(locale, third);
    if (payload.items.length === 0 || !payload.hub) {
      return nativeHtmlNotFound(isHead, isDev);
    }
    const copy = getTopicCopy(third, locale);
    const metadata = buildHubMetadata({
      locale,
      kind: "topic",
      slug: third,
      seoTitle: copy.seoTitle,
      h1: copy.h1,
      description: copy.description,
      breadcrumbLabel: copy.label,
      latestDateKey: payload.hub.latestDateKey ?? payload.activeDate,
      items: payload.items,
    });
    const jsonLd = buildHubJsonLd({
      locale,
      kind: "topic",
      slug: third,
      seoTitle: copy.seoTitle,
      h1: copy.h1,
      description: copy.description,
      breadcrumbLabel: copy.label,
      latestDateKey: payload.hub.latestDateKey ?? payload.activeDate,
      items: payload.items,
    });
    return nativeHtmlOk(
      renderHubHtml({ payload, metadata, jsonLd, siteUrl, cssHrefs }),
      EDGE_TTL_12_HOURS,
      isHead,
      isDev
    );
  }

  if (second === "source") {
    if (!isValidSourcePlatform(third)) {
      return nativeHtmlNotFound(isHead, isDev);
    }
    const payload = await getSourceHubPayload(locale, third);
    if (payload.items.length === 0 || !payload.hub) {
      return nativeHtmlNotFound(isHead, isDev);
    }
    const copy = getSourceCopy(third, locale);
    const metadata = buildHubMetadata({
      locale,
      kind: "source",
      slug: third,
      seoTitle: copy.seoTitle,
      h1: copy.h1,
      description: copy.description,
      breadcrumbLabel: copy.label,
      latestDateKey: payload.hub.latestDateKey ?? payload.activeDate,
      items: payload.items,
    });
    const jsonLd = buildHubJsonLd({
      locale,
      kind: "source",
      slug: third,
      seoTitle: copy.seoTitle,
      h1: copy.h1,
      description: copy.description,
      breadcrumbLabel: copy.label,
      latestDateKey: payload.hub.latestDateKey ?? payload.activeDate,
      items: payload.items,
    });
    return nativeHtmlOk(
      renderHubHtml({ payload, metadata, jsonLd, siteUrl, cssHrefs }),
      EDGE_TTL_12_HOURS,
      isHead,
      isDev
    );
  }

  if (second === "daily") {
    if (!isPlausibleArchiveDate(third)) {
      return nativeHtmlNotFound(isHead, isDev);
    }
    const payload = await getRadarPayload(locale, third, true);
    if (payload.activeDate !== third) {
      return nativeHtmlNotFound(isHead, isDev);
    }
    return nativeHtmlOk(
      renderDailyArchiveHtml({ payload, date: third, siteUrl, cssHrefs }),
      EDGE_TTL_30_DAYS,
      isHead,
      isDev
    );
  }

  return null;
}
