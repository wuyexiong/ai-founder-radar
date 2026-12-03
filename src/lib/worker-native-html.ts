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
import { PROD_SECURITY_HEADERS } from "@/lib/security-headers";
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

function nativeHtmlNotFound(isHead: boolean): Response {
  return markMaterializedResponse(
    new Response(isHead ? null : "Not Found", {
      status: 404,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": EDGE_TTL_FAST_404,
        "CDN-Cache-Control": EDGE_TTL_FAST_404,
        "X-Robots-Tag": "noindex",
        ...PROD_SECURITY_HEADERS,
      },
    })
  );
}

function nativeHtmlRedirect308(location: string): Response {
  return markMaterializedResponse(
    new Response(null, {
      status: 308,
      headers: {
        Location: location,
        "Cache-Control": EDGE_TTL_30_DAYS,
        "CDN-Cache-Control": EDGE_TTL_30_DAYS,
        ...PROD_SECURITY_HEADERS,
      },
    })
  );
}

function nativeHtmlOk(
  html: string,
  cacheControl: string,
  isHead: boolean
): Response {
  return markMaterializedResponse(
    new Response(isHead ? null : html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": cacheControl,
        "CDN-Cache-Control": cacheControl,
        ...PROD_SECURITY_HEADERS,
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
  return `<!DOCTYPE html><html lang="${HTML_LANG_MAP[params.locale]}"><head>${headTags}<script type="application/ld+json">${safeJsonLd}</script></head><body data-locale="${params.locale}" data-site-url="${escapeHtml(params.siteUrl)}" data-share-link-label="${escapeHtml(dict.card.shareLinkLabel)}" class="min-h-screen bg-[#F8FAFC] text-slate-900 transition-colors dark:bg-[#090D16] dark:text-slate-100">${params.bodyHtml}<script src="/afr-native.js" defer></script></body></html>`;
}

function renderThemeButtonHtml(dict: Dictionary["header"]): string {
  const prefix = escapeHtml(dict.toggleTheme);
  const sys = escapeHtml(dict.themeSystem);
  const light = escapeHtml(dict.themeLight);
  const dark = escapeHtml(dict.themeDark);
  return `<button type="button" data-afr-theme-toggle data-label-prefix="${prefix}" data-label-system="${sys}" data-label-light="${light}" data-label-dark="${dark}" aria-label="${prefix}: ${sys}" title="${prefix}: ${sys}" class="inline-flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 cursor-pointer dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"><span data-afr-theme-icon="system" class="text-xs font-mono leading-none" aria-hidden="true">&#9680;</span><span data-afr-theme-icon="light" class="hidden text-xs text-amber-500 leading-none" aria-hidden="true">&#9728;</span><span data-afr-theme-icon="dark" class="hidden text-xs text-blue-600 dark:text-blue-400 leading-none" aria-hidden="true">&#9790;</span></button>`;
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
        : "font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/60"
    }"><span>${escapeHtml(displayLabel)}</span>${
      active
        ? '<span class="text-xs font-bold text-emerald-600 dark:text-emerald-400" aria-hidden="true">&#10003;</span>'
        : ""
    }</a>`;
  }).join("");

  return `<div class="relative"><button type="button" data-afr-lang-toggle aria-expanded="false" aria-haspopup="listbox" aria-label="${escapeHtml(params.dict.switchLang)}" title="${escapeHtml(params.dict.switchLang)}" class="inline-flex h-8 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 sm:px-3 cursor-pointer dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"><span class="font-mono">${escapeHtml(LOCALE_LABELS[params.locale].short)}</span></button><div data-afr-lang-menu role="listbox" aria-label="${escapeHtml(params.dict.languageMenuTitle)}" class="hidden absolute right-0 top-full z-50 mt-2 w-44 rounded-2xl border border-slate-200/90 bg-white p-1.5 shadow-xl dark:border-slate-800 dark:bg-[#111827]"><div class="space-y-0.5">${optionsHtml}</div></div></div>`;
}

function renderTopHeaderHtml(params: {
  locale: Locale;
  dict: Dictionary;
  maxWidthClass: string;
  centerLinkHref: string;
  centerLinkLabel: string;
  buildSwitcherHref: (loc: Locale) => string;
  showTagline?: boolean;
}): string {
  const { locale, dict } = params;
  return `<header class="sticky top-0 z-40 h-14 border-b border-slate-200/90 bg-white/85 backdrop-blur-md dark:border-slate-800/90 dark:bg-[#090D16]/85"><div class="mx-auto flex h-full ${params.maxWidthClass} items-center justify-between gap-2.5 px-4 sm:px-6"><a href="/${locale}" class="flex shrink-0 items-center gap-2.5">${BRAND_LOGO_SVG}<div class="flex items-baseline gap-2"><span class="text-base font-bold tracking-tight">AI Founder Radar</span>${
    params.showTagline
      ? `<span class="hidden text-xs font-medium text-slate-500 lg:inline dark:text-slate-400">${escapeHtml(dict.header.tagline)}</span>`
      : ""
  }</div></a><a href="${escapeHtml(params.centerLinkHref)}" class="hidden items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-white hover:text-blue-600 sm:inline-flex dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-blue-400">${escapeHtml(params.centerLinkLabel)}</a><div class="flex items-center gap-2">${renderLanguageDropdownHtml({
    locale,
    dict: dict.header,
    buildHref: params.buildSwitcherHref,
  })}<button type="button" data-afr-feedback-open aria-label="${escapeHtml(dict.feedback.triggerTooltip)}" title="${escapeHtml(dict.feedback.triggerTooltip)}" class="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/60 hover:text-blue-700 sm:px-2.5 cursor-pointer dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-blue-500/40 dark:hover:text-blue-300"><span class="hidden sm:inline">${escapeHtml(dict.feedback.triggerLabel)}</span><span class="sm:hidden font-semibold">+</span></button>${renderThemeButtonHtml(dict.header)}</div></div></header>`;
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

  return `<footer class="mt-10 border-t border-slate-200/80 pt-6 pb-10 text-center text-xs text-slate-400 dark:border-slate-800/80 dark:text-slate-500"><div class="mb-2.5 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 font-medium text-slate-500 dark:text-slate-400"><a href="/${locale}/about" class="transition-colors hover:text-blue-600 dark:hover:text-blue-400">${escapeHtml(dict.footer.aboutLabel)}</a>${sep}<a href="/${locale}/privacy" class="transition-colors hover:text-blue-600 dark:hover:text-blue-400">${escapeHtml(dict.footer.privacyLabel)}</a>${sep}<button type="button" data-afr-feedback-open class="inline-flex items-center gap-1 transition-colors hover:text-blue-600 cursor-pointer dark:hover:text-blue-400"><span>${escapeHtml(dict.feedback.footerLabel)}</span></button>${sep}<a href="/${locale}/feed.xml" target="_blank" rel="noopener noreferrer" class="transition-colors hover:text-orange-600 dark:hover:text-orange-400">${escapeHtml(dict.footer.rssLabel)}</a>${sep}<a href="/sitemap.xml" target="_blank" rel="noopener noreferrer" class="transition-colors hover:text-blue-600 dark:hover:text-blue-400">${escapeHtml(dict.footer.sitemapLabel)}</a>${sep}<a href="${escapeHtml(params.llmsHref)}" target="_blank" rel="noopener noreferrer" class="font-mono transition-colors hover:text-blue-600 dark:hover:text-blue-400">${escapeHtml(dict.footer.llmsLabel)}</a>${mdLink}${sep}<a href="https://github.com/wuyexiong/ai-founder-radar" target="_blank" rel="noopener noreferrer" class="transition-colors hover:text-slate-900 dark:hover:text-white">${escapeHtml(dict.footer.githubLabel)}</a></div><p>${escapeHtml(dict.footer.copyright)}</p></footer>`;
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
      return `<a href="/${locale}/topic/${slug}" data-afr-topic="${slug}" title="${escapeHtml(topicCopy.h1)}" class="inline-flex items-center gap-0.5 rounded-full border border-blue-200/80 bg-blue-50/55 px-2.5 py-0.5 text-[11px] font-medium text-blue-700 transition-colors hover:border-blue-300 hover:bg-blue-100/70 hover:text-blue-800 dark:border-blue-500/30 dark:bg-blue-950/35 dark:text-blue-300 dark:hover:border-blue-400/50 dark:hover:bg-blue-950/60 dark:hover:text-blue-200"><span>${escapeHtml(topicCopy.shortLabel)}</span><span aria-hidden="true">&#8599;</span></a>`;
    })
    .join("");

  const lensCols =
    locale === "en"
      ? "sm:grid sm:grid-cols-[7.75rem_minmax(0,1fr)] sm:items-baseline sm:gap-2"
      : "sm:grid sm:grid-cols-[6rem_minmax(0,1fr)] sm:items-baseline sm:gap-2";

  const outboundLinksHtml =
    discussionUrl && productUrl
      ? `<a href="${escapeHtml(discussionUrl)}" data-afr-f="discussion-link" target="_blank" rel="noopener noreferrer" class="ml-0.5 inline-flex h-7 items-center gap-1 rounded-md border border-slate-200/90 bg-white px-2 text-xs font-medium text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-300 dark:hover:bg-slate-800"><span>${escapeHtml(dict.viewSource)}</span></a><a href="${escapeHtml(productUrl)}" data-afr-f="product-link" target="_blank" rel="noopener noreferrer" class="inline-flex h-7 items-center gap-1 rounded-md border border-blue-200/95 bg-blue-50/75 px-2.5 text-xs font-semibold text-blue-700 transition-colors hover:border-blue-300 hover:bg-blue-100/80 hover:text-blue-800 dark:border-blue-500/35 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:border-blue-400/50 dark:hover:bg-blue-950/65 dark:hover:text-blue-200"><span>${escapeHtml(dict.visitProduct)}</span><span aria-hidden="true">&#8599;</span></a>`
      : `<a href="${escapeHtml(productUrl ?? discussionUrl ?? safeSourceUrl)}" data-afr-f="${productUrl ? "product-link" : "discussion-link"}" target="_blank" rel="noopener noreferrer" class="ml-0.5 inline-flex h-7 items-center gap-1 rounded-md border border-slate-200/95 bg-slate-50/90 px-2.5 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/80 hover:text-blue-600 dark:border-slate-700 dark:bg-slate-800/85 dark:text-slate-200 dark:hover:border-blue-500/50 dark:hover:bg-blue-950/45 dark:hover:text-blue-300"><span>${escapeHtml(productUrl ? dict.visitProduct : dict.viewSource)}</span></a>`;

  return `<article id="${escapeHtml(item.id)}" data-afr-card data-category="${escapeHtml(item.category)}" data-top-pick="${item.isTopPick ? "1" : "0"}" data-afr-slug="${escapeHtml(signalSlug)}" data-afr-date="${escapeHtml(item.dateKey)}" data-afr-score="${scoreText}" data-afr-platform="${escapeHtml(item.sourcePlatform)}" data-afr-metric-type="${escapeHtml(item.metricType)}" data-afr-source-url="${escapeHtml(safeSourceUrl)}" class="group scroll-mt-28 rounded-xl border border-slate-200/90 bg-white p-4 sm:p-5 transition-all hover:border-slate-300 hover:shadow-sm dark:border-slate-800 dark:bg-[#111827] dark:hover:border-slate-700"><div class="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"><div class="flex flex-wrap items-center gap-2"><a href="/${locale}/source/${encodeURIComponent(item.sourcePlatform)}" class="inline-flex items-center gap-1.5 font-medium text-slate-700 transition-colors hover:text-blue-600 dark:text-slate-300 dark:hover:text-blue-400"><span class="h-2 w-2 rounded-full ${platform.dotClass}"></span>${escapeHtml(platform.label)}</a>${
    displaySublabel
      ? `<span data-afr-f="sublabel" class="text-slate-400 dark:text-slate-500">&middot; ${escapeHtml(displaySublabel)}</span>`
      : ""
  }<span class="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">${escapeHtml(categoryLabel)}</span>${
    item.ageBadge
      ? `<span class="rounded border border-slate-200/80 bg-slate-50/90 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-slate-500 tabular-nums dark:border-slate-700/80 dark:bg-slate-800/60 dark:text-slate-400">${escapeHtml(item.ageBadge)}</span>`
      : ""
  }${
    params.hubDateHref
      ? `<a href="${escapeHtml(params.hubDateHref)}" class="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-slate-600 transition-colors hover:bg-blue-50 hover:text-blue-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-blue-950/40 dark:hover:text-blue-300">${escapeHtml(item.dateKey)}</a>`
      : ""
  }</div><div class="flex items-center gap-1.5 tabular-nums"><span data-afr-f="badge" class="inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11.5px] font-semibold ${metricBadgeClass}">${escapeHtml(item.metricsBadge)}</span><a href="${detailHref}"${
    item.isTopPick ? ' data-top-pick="true"' : ""
  } title="${escapeHtml(`${item.isTopPick ? dict.topPickTooltip(scoreText) : dict.scoreTooltip} · ${dict.readDetail}`)}" class="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px] tabular-nums transition-colors ${
    item.isTopPick
      ? "border-orange-200/90 bg-orange-50/85 font-bold text-orange-800 hover:border-orange-300 hover:bg-orange-100/80 dark:border-orange-500/35 dark:bg-orange-500/15 dark:text-orange-300"
      : "border-slate-200 bg-slate-50 font-semibold text-slate-600 hover:border-blue-300 hover:bg-blue-50/70 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300"
  }"><span>${scoreText}</span><span class="sr-only"> — ${escapeHtml(dict.readDetail)}: ${escapeHtml(item.title)}</span></a></div></div><div class="mb-3.5"><h3 class="text-[16.5px] font-semibold leading-snug text-slate-900 dark:text-slate-50"><a href="${detailHref}" data-afr-f="title" class="transition-colors hover:text-blue-600 dark:hover:text-blue-400">${escapeHtml(item.title)}</a></h3></div><div class="mb-3.5 space-y-2 rounded-lg border border-slate-200/70 border-l-[3px] bg-slate-50/85 p-3.5 text-[13.5px] leading-relaxed dark:border-slate-800/90 dark:bg-slate-900/60 ${borderLeftClass}"><div class="${lensCols}"><span data-afr-f="lens-what" class="mr-1.5 font-semibold text-slate-700 sm:mr-0 dark:text-slate-300">${escapeHtml(lens.whatItIs)}</span><span data-afr-f="what" class="text-slate-600 dark:text-slate-300">${escapeHtml(item.whatItIs)}</span></div><div class="${lensCols}"><span data-afr-f="lens-biz" class="mr-1.5 font-semibold text-slate-700 sm:mr-0 dark:text-slate-300">${escapeHtml(lens.monetization)}</span><span data-afr-f="biz" class="text-slate-600 tabular-nums dark:text-slate-300">${escapeHtml(item.businessSignal)}</span></div><div class="border-t border-slate-200/60 pt-2 dark:border-slate-800/80 ${lensCols}"><span data-afr-f="lens-playbook" class="mr-1.5 font-semibold text-slate-900 sm:mr-0 dark:text-slate-100">${escapeHtml(lens.playbook)}</span><span data-afr-f="playbook" class="font-medium text-slate-800 dark:text-slate-100">${escapeHtml(item.indieTakeaway)}</span></div></div><div class="flex flex-wrap items-center justify-between gap-2 pt-0.5"><div class="flex flex-wrap items-center gap-1.5">${visibleTagsHtml}${
    visibleTagsHtml && topicPillsHtml
      ? '<span aria-hidden="true" class="mx-0.5 h-3 w-px bg-slate-200 dark:bg-slate-700/80"></span>'
      : ""
  }${topicPillsHtml}</div><div class="ml-auto flex items-center gap-1"><button type="button" data-afr-share-x aria-label="${escapeHtml(dict.shareXTooltip)}" title="${escapeHtml(dict.shareXTooltip)}" class="inline-flex h-7 items-center justify-center rounded-md px-2 text-xs font-semibold text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 cursor-pointer dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white">X</button><button type="button" data-afr-copy-brief data-copy-label="${escapeHtml(dict.copyBrief)}" data-copied-label="${escapeHtml(dict.copiedBrief)}" aria-label="${escapeHtml(dict.copyBriefTooltip)}" title="${escapeHtml(dict.copyBriefTooltip)}" class="inline-flex h-7 items-center justify-center rounded-md px-2 text-xs font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 cursor-pointer dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"><span data-afr-copy-label>${escapeHtml(dict.copyBrief)}</span></button><button type="button" data-afr-bookmark data-compact-bookmark="1" data-signal-id="${escapeHtml(item.id)}" data-save-label="${escapeHtml(dict.save)}" data-saved-label="${escapeHtml(dict.saved)}" data-active-class="bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400" data-idle-class="text-slate-500 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800" aria-pressed="false" aria-label="${escapeHtml(dict.save)}" title="${escapeHtml(dict.save)}" class="inline-flex h-7 items-center justify-center rounded-md px-2 text-xs font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 cursor-pointer dark:text-slate-400 dark:hover:bg-slate-800"><span data-afr-bookmark-label>${escapeHtml(dict.save)}</span></button>${outboundLinksHtml}</div></div></article>`;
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
      ? `<div><h2 class="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">${escapeHtml(dict.directoryTopicsTitle)}</h2><div class="flex flex-wrap gap-2">${activeTopics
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
        }"><span>${escapeHtml(dict.signalDetail.viewOriginalCta)}</span></a>`
      : "";

  const bodyHtml = `${renderTopHeaderHtml({
    locale,
    dict,
    maxWidthClass: "max-w-[1040px]",
    centerLinkHref: issueHref,
    centerLinkLabel: dict.signalDetail.backToIssue(item.dateKey),
    buildSwitcherHref: (loc) => `/${loc}/signal/${encodedSlug}`,
  })}<div class="border-b border-slate-200/80 bg-white/60 dark:border-slate-800/70 dark:bg-[#111827]/50"><div class="mx-auto flex max-w-[1040px] flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs sm:px-6"><nav aria-label="Breadcrumb" class="flex flex-wrap items-center gap-1.5 text-slate-500 dark:text-slate-400"><a href="/${locale}" class="font-medium text-slate-700 hover:text-blue-600 dark:text-slate-300 dark:hover:text-blue-400">${escapeHtml(dict.hub.breadcrumbHome)}</a><span>/</span><a href="${escapeHtml(issueHref)}" class="font-mono font-medium text-slate-700 hover:text-blue-600 dark:text-slate-300 dark:hover:text-blue-400">${escapeHtml(dict.signalDetail.breadcrumbDaily(item.dateKey))}</a><span>/</span><span class="font-semibold text-slate-900 dark:text-white">${escapeHtml(dict.signalDetail.breadcrumbSignal)}</span></nav><a href="${escapeHtml(issueHref)}" class="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 transition-colors hover:text-blue-600 sm:hidden dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">${escapeHtml(dict.signalDetail.backToIssue(item.dateKey))}</a></div></div><main class="mx-auto max-w-[1040px] px-4 py-6 sm:px-6"><article id="${escapeHtml(item.id)}" data-afr-card data-afr-detail-card data-category="${escapeHtml(item.category)}" data-top-pick="${item.isTopPick ? "1" : "0"}" data-afr-slug="${escapeHtml(signalSlug)}" data-afr-date="${escapeHtml(item.dateKey)}" data-afr-score="${scoreText}" data-afr-platform="${escapeHtml(item.sourcePlatform)}" data-afr-metric-type="${escapeHtml(item.metricType)}" data-afr-source-url="${escapeHtml(safeSourceUrl)}" class="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs sm:p-7 dark:border-slate-800 dark:bg-[#111827]"><div class="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs"><div class="flex flex-wrap items-center gap-2"><a href="/${locale}/source/${encodeURIComponent(item.sourcePlatform)}" class="inline-flex items-center gap-1.5 font-semibold text-slate-800 hover:text-blue-600 dark:text-slate-200 dark:hover:text-blue-400"><span class="h-2.5 w-2.5 rounded-full ${platform.dotClass}"></span>${escapeHtml(platform.label)}</a>${
    displaySublabel
      ? `<span data-afr-f="sublabel" class="text-slate-400 dark:text-slate-500">&middot; ${escapeHtml(displaySublabel)}</span>`
      : ""
  }<span class="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">${escapeHtml(categoryLabel)}</span>${
    item.ageBadge
      ? `<span class="rounded border border-slate-200/80 bg-slate-50 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-600 tabular-nums dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300">${escapeHtml(item.ageBadge)}</span>`
      : ""
  }<a href="${escapeHtml(issueHref)}" class="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-600 hover:text-blue-600 dark:bg-slate-800 dark:text-slate-400">${escapeHtml(item.dateKey)}</a></div><div class="flex items-center gap-2 tabular-nums"><span data-afr-f="badge" class="inline-flex items-center rounded-full border px-3 py-0.5 font-mono text-xs font-semibold ${metricBadgeClass}">${escapeHtml(item.metricsBadge)}</span><span title="${escapeHtml(item.isTopPick ? dict.card.topPickTooltip(scoreText) : dict.card.scoreTooltip)}" class="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-xs ${
    item.isTopPick
      ? "border-orange-200/90 bg-orange-50/85 font-bold text-orange-800 dark:border-orange-500/35 dark:bg-orange-500/15 dark:text-orange-300"
      : "border-slate-200 bg-slate-50 font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
  }"><span>${scoreText}</span></span></div></div><h1 data-afr-f="title" class="text-xl font-bold leading-snug tracking-tight text-slate-900 sm:text-2xl dark:text-white">${escapeHtml(item.title)}</h1>${
    origSubtitle
      ? `<p class="mt-1.5 text-sm text-slate-500 dark:text-slate-400">${escapeHtml(origSubtitle)}</p>`
      : ""
  }<div class="mt-5 space-y-3.5 rounded-xl border border-slate-200/80 border-l-4 bg-slate-50/90 p-4 text-[14.5px] leading-relaxed sm:p-5 dark:border-slate-800 dark:bg-slate-900/65 ${borderLeftClass}"><div><div data-afr-f="lens-what" class="mb-1 text-xs font-bold tracking-wide text-slate-500 dark:text-slate-400">${escapeHtml(lens.whatItIs)}</div><p data-afr-f="what" class="text-slate-800 dark:text-slate-200">${escapeHtml(item.whatItIs)}</p></div><div class="border-t border-slate-200/60 pt-3 dark:border-slate-800/80"><div data-afr-f="lens-biz" class="mb-1 text-xs font-bold tracking-wide text-slate-500 dark:text-slate-400">${escapeHtml(lens.monetization)}</div><p data-afr-f="biz" class="text-slate-800 tabular-nums dark:text-slate-200">${escapeHtml(item.businessSignal)}</p></div><div class="border-t border-slate-200/60 pt-3 dark:border-slate-800/80"><div data-afr-f="lens-playbook" class="mb-1 text-xs font-bold tracking-wide text-blue-700 dark:text-blue-400">${escapeHtml(lens.playbook)}</div><p data-afr-f="playbook" class="font-medium text-slate-900 dark:text-white">${escapeHtml(item.indieTakeaway)}</p></div></div><div class="mt-5 flex flex-wrap items-center gap-1.5">${tagsHtml}${
    item.tags.length > 0 && topicPills.length > 0
      ? '<span aria-hidden="true" class="mx-1 h-3.5 w-px bg-slate-200 dark:bg-slate-700"></span>'
      : ""
  }${topicsHtml}</div><div class="mt-6 flex flex-wrap items-center gap-2.5 border-t border-slate-100 pt-5 dark:border-slate-800/90">${
    productUrl
      ? `<a href="${escapeHtml(productUrl)}" data-afr-f="product-link" target="_blank" rel="noopener noreferrer" class="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-600 dark:bg-blue-600 dark:hover:bg-blue-500"><span>${escapeHtml(dict.signalDetail.visitProductCta)}</span><span aria-hidden="true">&#8599;</span></a>`
      : ""
  }${origCtaHtml}<button type="button" data-afr-share-x class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-900 bg-slate-900 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 cursor-pointer dark:border-slate-100 dark:bg-white dark:text-slate-950 dark:hover:bg-slate-200"><span>${escapeHtml(dict.signalDetail.shareXCta)}</span></button><button type="button" data-afr-copy-brief data-copy-label="${escapeHtml(dict.signalDetail.copyShareCta)}" data-copied-label="${escapeHtml(dict.card.copiedBrief)}" class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 cursor-pointer dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200"><span data-afr-copy-label>${escapeHtml(dict.signalDetail.copyShareCta)}</span></button><button type="button" data-afr-bookmark data-signal-id="${escapeHtml(item.id)}" data-save-label="${escapeHtml(dict.card.save)}" data-saved-label="${escapeHtml(dict.card.saved)}" data-active-class="border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300" data-idle-class="border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200" aria-pressed="false" class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 cursor-pointer dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200"><span data-afr-bookmark-label>${escapeHtml(dict.card.save)}</span></button></div></article><section id="fact-sheet" aria-labelledby="signal-factsheet-heading" class="mt-6 rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-[#111827]"><h2 id="signal-factsheet-heading" class="mb-3.5 text-base font-bold tracking-tight text-slate-900 dark:text-white">${escapeHtml(dict.signalDetail.factSheetHeading)}</h2><div class="overflow-x-auto rounded-xl border border-slate-200/80 dark:border-slate-800"><table class="w-full border-collapse text-left text-[13px]"><thead><tr class="border-b border-slate-200/80 bg-slate-50/90 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400"><th scope="col" class="w-44 px-3.5 py-2.5 sm:w-52">${escapeHtml(dict.signalDetail.factColDimension)}</th><th scope="col" class="px-3.5 py-2.5">${escapeHtml(dict.signalDetail.factColValue)}</th></tr></thead><tbody class="divide-y divide-slate-100 bg-white dark:divide-slate-800/70 dark:bg-[#111827]">${factRowsHtml}</tbody></table></div></section><section id="faq" aria-labelledby="signal-faq-heading" class="mt-6 rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-[#111827]"><h2 id="signal-faq-heading" class="mb-4 text-base font-bold tracking-tight text-slate-900 dark:text-white">${escapeHtml(dict.signalDetail.faqHeading)}</h2><dl class="divide-y divide-slate-100 dark:divide-slate-800/80">${faqHtml}</dl></section>${relatedHtml}<section class="mt-8">${renderNewsletterHtml({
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

function renderCategoryFilterBarHtml(
  items: readonly SignalItem[],
  dict: Dictionary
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

  const keys: Array<{ id: "all" | "top" | SignalCategory; label: string }> = [
    { id: "all", label: dict.tabs.all },
    { id: "top", label: dict.tabs.top },
    { id: "revenue", label: dict.tabs.revenue },
    { id: "launch", label: dict.tabs.launch },
    { id: "pain_point", label: dict.tabs.pain_point },
    { id: "ai_trend", label: dict.tabs.ai_trend },
  ];

  const buttons = keys
    .map((k, idx) => {
      const c = counts[k.id] ?? 0;
      const isDefault = idx === 0;
      return `<button type="button" data-afr-filter-cat="${k.id}" data-active-class="${activeCls}" data-idle-class="${idleCls}" aria-pressed="${isDefault ? "true" : "false"}" class="inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer tabular-nums ${
        isDefault ? activeCls : idleCls
      }"><span>${escapeHtml(k.label)}</span><span class="rounded px-1.5 py-0.2 font-mono text-[11px] bg-black/10 dark:bg-white/15">${c}</span></button>`;
    })
    .join("");

  return `<div class="no-scrollbar sticky top-14 z-30 -mx-4 mb-3 flex items-center gap-1.5 overflow-x-auto bg-[#F8FAFC]/95 px-4 py-2 backdrop-blur-sm sm:mx-0 sm:px-0 dark:bg-[#090D16]/95">${buttons}</div>`;
}

function renderSidebarHtml(params: {
  locale: Locale;
  payload: RadarPagePayload;
  dict: Dictionary;
}): string {
  const { locale, payload, dict } = params;
  const top3 = [...payload.items]
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  const top3Html =
    top3.length > 0
      ? `<div class="rounded-xl border border-slate-200/90 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]"><h2 class="mb-2.5 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">${escapeHtml(payload.hub ? dict.hub.top3HubTitle : dict.sidebar.top3Title)}</h2><div class="space-y-2">${top3
          .map((item, idx) => {
            const slug =
              item.slug ||
              buildSignalSeoSlug({
                id: item.id,
                titleOrig: item.titleOrig,
                title: item.title,
                metricsBadge: item.metricsBadge,
              });
            return `<a href="/${locale}/signal/${encodeURIComponent(slug)}" class="block rounded-lg border border-slate-100 bg-slate-50/70 p-2.5 transition-colors hover:border-blue-300 dark:border-slate-800 dark:bg-slate-900/50 dark:hover:border-blue-500/40"><div class="flex items-center justify-between gap-2 text-[11px] font-mono"><span class="font-bold text-orange-600 dark:text-orange-400">#${idx + 1} &middot; ${item.score.toFixed(1)}</span><span class="truncate text-emerald-700 dark:text-emerald-300">${escapeHtml(item.metricsBadge)}</span></div><div class="mt-1 line-clamp-2 text-xs font-semibold text-slate-800 dark:text-slate-100">${escapeHtml(item.title)}</div></a>`;
          })
          .join("")}</div></div>`
      : "";

  const tools =
    payload.tools && payload.tools.length > 0
      ? payload.tools
      : dict.sidebar.tools;
  const toolsHtml = `<div class="rounded-xl border border-slate-200/90 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]"><div class="mb-2.5 flex items-center justify-between"><h2 class="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">${escapeHtml(dict.sidebar.toolboxTitle)}</h2><span class="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400">${escapeHtml(dict.sidebar.toolboxBadge)}</span></div><div class="space-y-1.5">${tools
    .map((tool) => {
      const safeToolUrl = fastSafeHttpUrl(tool.url);
      const href =
        safeToolUrl === "#"
          ? "#"
          : `${safeToolUrl}${safeToolUrl.includes("?") ? "&" : "?"}utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack`;
      return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" class="group block rounded-lg border border-transparent px-2 py-1.5 transition-colors hover:border-slate-200 hover:bg-slate-50 dark:hover:border-slate-800 dark:hover:bg-slate-800/50"><div class="flex items-center gap-1.5"><span class="text-xs font-semibold text-slate-900 group-hover:text-blue-600 dark:text-slate-100 dark:group-hover:text-blue-400">${escapeHtml(tool.name)}</span><span class="rounded bg-slate-100 px-1.5 py-0.2 text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">${escapeHtml(tool.freeTierNote)}</span></div><p class="mt-0.5 text-[11.5px] leading-snug text-slate-500 dark:text-slate-400">${escapeHtml(tool.tagline)}</p></a>`;
    })
    .join("")}</div></div>`;

  return `<aside class="lg:col-span-4"><div class="space-y-4 lg:sticky lg:top-20">${top3Html}${toolsHtml}${renderNewsletterHtml({
    locale,
    dict: dict.sidebar,
    placement: "sidebar",
  })}</div></aside>`;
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
  })}<div class="border-b border-slate-200/80 bg-white/60 dark:border-slate-800/70 dark:bg-[#111827]/50"><div class="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs sm:px-6"><nav aria-label="Breadcrumb" class="flex flex-wrap items-center gap-1.5 text-slate-500 dark:text-slate-400"><a href="/${locale}" class="font-medium text-slate-700 hover:text-blue-600 dark:text-slate-300 dark:hover:text-blue-400">${escapeHtml(dict.hub.breadcrumbHome)}</a><span>/</span><span>${escapeHtml(hubInfo.kind === "topic" ? dict.hub.breadcrumbTopics : dict.hub.breadcrumbSources)}</span><span>/</span><span class="font-semibold text-slate-900 dark:text-white">${escapeHtml(hubInfo.label)}</span><span class="hidden text-slate-300 sm:inline dark:text-slate-700">|</span><span class="hidden font-mono text-[11px] sm:inline">${escapeHtml(dict.hub.updatedAt(hubInfo.latestDateKey))}</span></nav></div></div><main class="mx-auto max-w-[1240px] px-4 py-5 sm:px-6"><section class="mb-5 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs dark:border-slate-800 dark:bg-[#111827]"><div class="flex flex-wrap items-start justify-between gap-3"><div class="max-w-3xl"><h1 class="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl dark:text-white">${escapeHtml(hubInfo.h1)}</h1><p class="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">${escapeHtml(hubInfo.description)}</p></div><a href="/${locale}" class="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 sm:hidden dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">${escapeHtml(dict.hub.backToLatest)}</a></div><div class="mt-3.5 flex flex-wrap items-center gap-2 text-xs font-medium tabular-nums"><span class="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1 text-slate-800 dark:bg-slate-800 dark:text-slate-200"><span class="h-1.5 w-1.5 rounded-full bg-blue-500"></span>${escapeHtml(dict.hub.statsSignals(hubInfo.totalSignals))}</span>${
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
  }</div>${tableHtml}</section><div class="grid grid-cols-1 items-start gap-6 lg:grid-cols-12"><div class="lg:col-span-8">${renderCategoryFilterBarHtml(items, dict)}<div class="space-y-3.5">${cardsHtml}</div><div data-afr-empty-filter class="hidden rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-[#111827] dark:text-slate-400">${escapeHtml(dict.filters.emptyFiltered)}</div></div>${renderSidebarHtml({
    locale,
    payload,
    dict,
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

/**
 * 四语种首页 `/[locale]` 的 Worker 原生 HTML 渲染（零 React SSR / 零 RSC 序列化）：
 * - 复用归档页的卡片 / 筛选 / 侧栏 / Hub 目录结构，仅切换 metadata、中心链接与日期导航；
 * - 搜索与分类筛选由 `/afr-native.js` 在客户端完成，保持与 React 版一致的核心交互；
 * - 首页此前是唯一未覆盖的路由，需走 `vinext` 双向 React SSR（420KB HTML / 10–25ms CPU），
 *   在免费版 10ms 额度下必然超限，故在此接管。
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
  const formattedDate = formatHeaderArchiveDate(latestDate, latestDate);

  const dateLinksHtml = availableDates
    .slice(0, 12)
    .map((d) => {
      const active = d === latestDate;
      const href = buildLocalePath(locale, d, latestDate);
      return `<a href="${escapeHtml(href)}" class="rounded-md border px-2 py-1 font-mono text-[11px] font-medium tabular-nums transition-colors ${
        active
          ? "border-slate-900 bg-slate-900 text-white dark:border-blue-500 dark:bg-blue-600"
          : "border-slate-200/80 bg-white text-slate-700 hover:border-blue-300 hover:text-blue-700 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300"
      }">${escapeHtml(d)}</a>`;
    })
    .join("");

  const cardsHtml = items
    .map((item) =>
      renderSignalCardHtml({
        item,
        locale,
        siteUrl,
        dict: dict.card,
      })
    )
    .join("");

  const searchHtml = `<div class="mb-2"><label for="afr-board-search" class="sr-only">${escapeHtml(dict.header.searchDesktop)}</label><input id="afr-board-search" type="search" data-afr-search placeholder="${escapeHtml(dict.header.searchDesktop)}" autocomplete="off" spellcheck="false" class="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100" /></div>`;

  const bodyHtml = `${renderTopHeaderHtml({
    locale,
    dict,
    maxWidthClass: "max-w-[1240px]",
    centerLinkHref: `/${locale}/daily/${latestDate}`,
    centerLinkLabel: formattedDate,
    buildSwitcherHref: (loc) => buildLocalePath(loc, latestDate, latestDate),
    showTagline: true,
  })}<div class="border-b border-slate-200/80 bg-white/60 dark:border-slate-800/70 dark:bg-[#111827]/50"><div class="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs sm:px-6"><div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600 dark:text-slate-300"><span class="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white tabular-nums"><span class="h-2 w-2 rounded-full bg-emerald-500"></span>${escapeHtml(dict.overview.scannedSummary(overview.scannedCount, items.length))}</span><span class="hidden text-slate-300 sm:inline dark:text-slate-700">|</span><span class="font-mono text-slate-500 dark:text-slate-400">${escapeHtml(dict.overview.estReadTime(overview.estimatedReadMinutes))}</span></div>${
    payload.storageMode === "supabase"
      ? `<span class="rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">${escapeHtml(dict.overview.storageCloud)}</span>`
      : `<span class="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">${escapeHtml(dict.overview.storageLocal)}</span>`
  }</div></div><main class="mx-auto max-w-[1240px] px-4 py-5 sm:px-6"><h1 class="sr-only">${escapeHtml(dict.overview.headingSrOnly(latestDate))}</h1>${
    overview.summaryNote
      ? `<div class="mb-4 rounded-xl border border-blue-200/80 bg-blue-50/60 px-4 py-2.5 text-[13.5px] text-slate-700 dark:border-blue-500/20 dark:bg-blue-950/25 dark:text-slate-300"><span class="font-semibold text-blue-700 dark:text-blue-400">${escapeHtml(dict.overview.editorialPrefix)}</span>${escapeHtml(overview.summaryNote)}</div>`
      : ""
  }${
    dateLinksHtml
      ? `<nav aria-label="${escapeHtml(dict.header.jumpToDate)}" class="mb-4 flex flex-wrap items-center gap-1.5">${dateLinksHtml}</nav>`
      : ""
  }<div class="grid grid-cols-1 items-start gap-6 lg:grid-cols-12"><div class="lg:col-span-8">${searchHtml}${renderCategoryFilterBarHtml(items, dict)}<div data-afr-card-list class="space-y-3.5">${cardsHtml}</div><div data-afr-empty-filter class="hidden rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-[#111827] dark:text-slate-400">${escapeHtml(dict.filters.emptyFiltered)}</div></div>${renderSidebarHtml({
    locale,
    payload,
    dict,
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
  const formattedDate = formatHeaderArchiveDate(date, latestDate);

  const dateLinksHtml = availableDates
    .slice(0, 12)
    .map((d) => {
      const active = d === date;
      const href = buildLocalePath(locale, d, latestDate);
      return `<a href="${escapeHtml(href)}" class="rounded-md border px-2 py-1 font-mono text-[11px] font-medium tabular-nums transition-colors ${
        active
          ? "border-slate-900 bg-slate-900 text-white dark:border-blue-500 dark:bg-blue-600"
          : "border-slate-200/80 bg-white text-slate-700 hover:border-blue-300 hover:text-blue-700 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300"
      }">${escapeHtml(d)}</a>`;
    })
    .join("");

  const cardsHtml = items
    .map((item) =>
      renderSignalCardHtml({
        item,
        locale,
        siteUrl,
        dict: dict.card,
      })
    )
    .join("");

  const bodyHtml = `${renderTopHeaderHtml({
    locale,
    dict,
    maxWidthClass: "max-w-[1240px]",
    centerLinkHref: `/${locale}`,
    centerLinkLabel: `${formattedDate} · ${dict.header.backToLatestDate}`,
    buildSwitcherHref: (loc) => buildLocalePath(loc, date, latestDate),
    showTagline: true,
  })}<div class="border-b border-slate-200/80 bg-white/60 dark:border-slate-800/70 dark:bg-[#111827]/50"><div class="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs sm:px-6"><div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600 dark:text-slate-300"><span class="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white tabular-nums"><span class="h-2 w-2 rounded-full bg-emerald-500"></span>${escapeHtml(dict.overview.scannedSummary(overview.scannedCount, items.length))}</span><span class="hidden text-slate-300 sm:inline dark:text-slate-700">|</span><span class="font-mono text-slate-500 dark:text-slate-400">${escapeHtml(dict.overview.estReadTime(overview.estimatedReadMinutes))}</span></div>${
    payload.storageMode === "supabase"
      ? `<span class="rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">${escapeHtml(dict.overview.storageCloud)}</span>`
      : ""
  }</div></div><main class="mx-auto max-w-[1240px] px-4 py-5 sm:px-6"><h1 class="sr-only">${escapeHtml(dict.overview.headingSrOnly(date))}</h1>${
    overview.summaryNote
      ? `<div class="mb-4 rounded-xl border border-blue-200/80 bg-blue-50/60 px-4 py-2.5 text-[13.5px] text-slate-700 dark:border-blue-500/20 dark:bg-blue-950/25 dark:text-slate-300"><span class="font-semibold text-blue-700 dark:text-blue-400">${escapeHtml(dict.overview.editorialPrefix)}</span>${escapeHtml(overview.summaryNote)}</div>`
      : ""
  }${
    dateLinksHtml
      ? `<nav aria-label="${escapeHtml(dict.header.jumpToDate)}" class="mb-4 flex flex-wrap items-center gap-1.5">${dateLinksHtml}</nav>`
      : ""
  }<div class="grid grid-cols-1 items-start gap-6 lg:grid-cols-12"><div class="lg:col-span-8">${renderCategoryFilterBarHtml(items, dict)}<div class="space-y-3.5">${cardsHtml}</div><div data-afr-empty-filter class="hidden rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-[#111827] dark:text-slate-400">${escapeHtml(dict.filters.emptyFiltered)}</div></div>${renderSidebarHtml({
    locale,
    payload,
    dict,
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

/**
 * Worker 原生 HTML SSR 分发器（绕开 `vinext` 双向 React SSR，确保冷缓存 MISS 严格 < 10ms CPU）：
 * - 接管 `/[locale]`、`/[locale]/about`、`/[locale]/privacy`、`/[locale]/signal/[id]`、
 *   `/[locale]/topic/[tag]`、`/[locale]/source/[platform]`、`/[locale]/daily/[date]`；
 * - 放行 `RSC: 1` 客户端软导航、`Accept: text/markdown` / `.md` 与 legacy `?date=` 首页跳转。
 */
export async function resolveWorkerNativeHtmlResponse(
  request: Request,
  options: { cssHrefs?: readonly string[] } = {}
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
      isHead
    );
  }

  if (segments.length === 2) {
    if (second === "about") {
      return nativeHtmlOk(
        renderAboutHtml(locale, siteUrl, cssHrefs),
        EDGE_TTL_30_DAYS,
        isHead
      );
    }
    if (second === "privacy") {
      return nativeHtmlOk(
        renderPrivacyHtml(locale, siteUrl, cssHrefs),
        EDGE_TTL_30_DAYS,
        isHead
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
      return nativeHtmlNotFound(isHead);
    }
    const targetId = extractCanonicalSignalId(decodedSegment);
    if (!targetId) {
      return nativeHtmlNotFound(isHead);
    }

    if (decodedSegment === targetId) {
      const slugHit = await resolveSignalCanonicalSlugById(decodedSegment);
      if (!slugHit) {
        return nativeHtmlNotFound(isHead);
      }
      if (decodedSegment !== slugHit.canonicalSlug) {
        return nativeHtmlRedirect308(
          `/${locale}/signal/${encodeURIComponent(slugHit.canonicalSlug)}${url.search}`
        );
      }
    }

    const payload = await getSignalDetailPayload(locale, decodedSegment);
    if (!payload) {
      return nativeHtmlNotFound(isHead);
    }

    const canonicalSlug = payload.item.slug || buildSignalSeoSlug(payload.item);
    if (decodedSegment !== canonicalSlug) {
      return nativeHtmlRedirect308(
        `/${locale}/signal/${encodeURIComponent(canonicalSlug)}${url.search}`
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
      isHead
    );
  }

  if (second === "topic") {
    if (!isValidTopicSlug(third)) {
      return nativeHtmlNotFound(isHead);
    }
    const payload = await getTopicHubPayload(locale, third);
    if (payload.items.length === 0 || !payload.hub) {
      return nativeHtmlNotFound(isHead);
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
      isHead
    );
  }

  if (second === "source") {
    if (!isValidSourcePlatform(third)) {
      return nativeHtmlNotFound(isHead);
    }
    const payload = await getSourceHubPayload(locale, third);
    if (payload.items.length === 0 || !payload.hub) {
      return nativeHtmlNotFound(isHead);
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
      isHead
    );
  }

  if (second === "daily") {
    if (!isPlausibleArchiveDate(third)) {
      return nativeHtmlNotFound(isHead);
    }
    const payload = await getRadarPayload(locale, third, true);
    if (payload.activeDate !== third) {
      return nativeHtmlNotFound(isHead);
    }
    return nativeHtmlOk(
      renderDailyArchiveHtml({ payload, date: third, siteUrl, cssHrefs }),
      EDGE_TTL_30_DAYS,
      isHead
    );
  }

  return null;
}
