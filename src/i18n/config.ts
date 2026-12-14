import { resolveEnvString } from "@/db/d1";

export const LOCALES = ["en", "zh", "zh-TW", "ja"] as const;

export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";

export const LOCALE_COOKIE = "indieradar-locale";

export const HTML_LANG_MAP: Record<Locale, string> = {
  en: "en",
  zh: "zh-CN",
  "zh-TW": "zh-TW",
  ja: "ja",
};

export const HREFLANG_MAP: Record<Locale, string> = {
  en: "en",
  zh: "zh-CN",
  "zh-TW": "zh-TW",
  ja: "ja",
};

export const LOCALE_TIMEZONE_MAP: Record<Locale, string> = {
  en: "UTC",
  zh: "Asia/Shanghai",
  "zh-TW": "Asia/Taipei",
  ja: "Asia/Tokyo",
};

export const LOCALE_LABELS: Record<
  Locale,
  { short: string; native: string; flag: string }
> = {
  en: { short: "EN", native: "English", flag: "🇺🇸" },
  zh: { short: "简", native: "简体中文", flag: "🇨🇳" },
  "zh-TW": { short: "繁", native: "繁體中文", flag: "🇹🇼" },
  ja: { short: "JP", native: "日本語", flag: "🇯🇵" },
};

export function isValidLocale(value: string | undefined | null): value is Locale {
  if (!value) return false;
  return (LOCALES as readonly string[]).includes(value);
}

export function detectPreferredLocale(
  acceptLanguage?: string | null,
  cookieLocale?: string | null
): Locale {
  if (isValidLocale(cookieLocale)) {
    return cookieLocale;
  }

  if (acceptLanguage) {
    const parts = acceptLanguage
      .split(",")
      .map((entry) => {
        const [rawTag, rawQ] = entry.trim().split(";q=");
        const q = rawQ ? Number.parseFloat(rawQ) : 1;
        return {
          tag: rawTag.trim().toLowerCase(),
          q: Number.isFinite(q) ? q : 0,
        };
      })
      .sort((a, b) => b.q - a.q);

    for (const { tag } of parts) {
      if (!tag || tag === "*") continue;
      if (tag.startsWith("zh")) {
        if (
          tag.includes("tw") ||
          tag.includes("hk") ||
          tag.includes("mo") ||
          tag.includes("hant")
        ) {
          return "zh-TW";
        }
        return "zh";
      }
      if (tag.startsWith("ja")) {
        return "ja";
      }
      if (tag.startsWith("en")) {
        return "en";
      }
    }
  }

  return DEFAULT_LOCALE;
}

export function buildLocalePath(
  locale: Locale,
  dateKey?: string | null,
  latestDate?: string | null
): string {
  if (!dateKey || (latestDate && dateKey === latestDate)) {
    return `/${locale}`;
  }
  return `/${locale}/daily/${dateKey}`;
}

const ARCHIVE_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MIN_ARCHIVE_DATE = "2026-11-22";

export function isPlausibleArchiveDate(
  dateKey: string | undefined | null,
  nowMs = Date.now()
): dateKey is string {
  if (!dateKey || !ARCHIVE_DATE_RE.test(dateKey)) return false;
  if (dateKey < MIN_ARCHIVE_DATE) return false;

  // 允许至多提前 36 小时（覆盖全球最东时区与 Asia/Shanghai 当日切换窗口）
  const maxDate = new Date(nowMs + 36 * 3600 * 1000)
    .toISOString()
    .slice(0, 10);
  if (dateKey > maxDate) return false;

  const parsed = new Date(`${dateKey}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === dateKey
  );
}

/**
 * Returns true when a plausible archive date falls within the active ±48h publication window
 * (yesterday through tomorrow UTC), so speculative crawler 404s before daily sync completes
 * receive a short 180s edge TTL instead of a 1-hour 404 cache.
 */
export function isRecentOrNearFutureArchiveDate(
  dateKey: string | undefined | null,
  nowMs = Date.now()
): boolean {
  if (!isPlausibleArchiveDate(dateKey, nowMs)) return false;
  const minRecentDate = new Date(nowMs - 24 * 3600 * 1000)
    .toISOString()
    .slice(0, 10);
  return dateKey >= minRecentDate;
}

export function getSiteUrl(env?: Record<string, unknown> | null): string {
  const raw =
    resolveEnvString(env, "NEXT_PUBLIC_SITE_URL") ||
    "https://radar.aibuildon.com";
  return raw.replace(/\/$/, "");
}
