import type { Locale } from "@/i18n/config";
import { getUsPacificUtcOffsetHours } from "@/lib/sync-schedule";

const EN_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export interface ParsedSyncTimeInfo {
  iso: string;
  date: Date;
}

export interface FormattedSyncDisplay {
  /** Valid UTC ISO-8601 string if an exact timestamp was available, else null (date-only fallback) */
  iso: string | null;
  /** Deterministic SSR/SSG text for `<time>` (fixed per-locale timezone, zero host-TZ drift) */
  ssrText: string;
  /** Short daily auto-scan schedule shown directly in the main overview bar (auto-DST) */
  cadenceLabel: string;
  /** Rich hover tooltip combining exact timestamp and auto-scan cadence */
  tooltip: string;
}

export function parseSyncIsoTimestamp(
  raw: string | null | undefined
): ParsedSyncTimeInfo | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || /^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return {
    iso: parsed.toISOString(),
    date: parsed,
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function getFixedOffsetParts(date: Date, offsetHours: number) {
  const shifted = new Date(date.getTime() + offsetHours * 3_600_000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

/**
 * Deterministic SSR/SSG formatter anchored to fixed per-locale offsets (never server local TZ):
 * - `en`    -> UTC (`Dec 15, 07:32 UTC`) — strictly ASCII/Latin
 * - `zh`    -> UTC+8 (`12-15 15:32 UTC+8`)
 * - `zh-TW` -> UTC+8 (`12-15 15:32 UTC+8`)
 * - `ja`    -> JST (`12/15 16:32 JST`)
 */
export function formatSyncTimestampForSsr(
  date: Date,
  locale: Locale
): { short: string; full: string } {
  if (locale === "en") {
    const p = getFixedOffsetParts(date, 0);
    const mon = EN_MONTHS[p.month - 1] ?? "Jan";
    const hhmm = `${pad2(p.hour)}:${pad2(p.minute)}`;
    return {
      short: `${mon} ${p.day}, ${hhmm} UTC`,
      full: `${p.year}-${pad2(p.month)}-${pad2(p.day)} ${hhmm} UTC`,
    };
  }

  if (locale === "ja") {
    const p = getFixedOffsetParts(date, 9);
    const hhmm = `${pad2(p.hour)}:${pad2(p.minute)}`;
    return {
      short: `${pad2(p.month)}/${pad2(p.day)} ${hhmm} JST`,
      full: `${p.year}/${pad2(p.month)}/${pad2(p.day)} ${hhmm} JST`,
    };
  }

  // zh & zh-TW -> UTC+8 (Asia/Shanghai / Asia/Taipei)
  const p = getFixedOffsetParts(date, 8);
  const hhmm = `${pad2(p.hour)}:${pad2(p.minute)}`;
  return {
    short: `${pad2(p.month)}-${pad2(p.day)} ${hhmm} UTC+8`,
    full: `${p.year}-${pad2(p.month)}-${pad2(p.day)} ${hhmm} UTC+8`,
  };
}

/**
 * Formats the daily 23:30 US Pacific auto-sync cadence with automatic DST awareness
 * (`PDT UTC-7 -> 06:30 UTC / 14:30 UTC+8 / 15:30 JST`, `PST UTC-8 -> 07:30 UTC / 15:30 UTC+8 / 16:30 JST`).
 */
export function formatDailySyncCadence(
  locale: Locale,
  anchorDate: Date = new Date()
): string {
  const ptOffset = getUsPacificUtcOffsetHours(anchorDate);
  const isPdt = ptOffset === -7;
  const bjtHour = isPdt ? "14" : "15";
  const jstHour = isPdt ? "15" : "16";

  switch (locale) {
    case "zh":
    case "zh-TW":
      return `每日 ${bjtHour}:30 更新 (23:30 PT)`;
    case "ja":
      return `毎日 ${jstHour}:30 JST 更新 (23:30 PT)`;
    case "en":
    default:
      return "Daily 23:30 PT";
  }
}

export function formatRelativeSyncAge(
  iso: string,
  locale: Locale,
  nowMs: number = Date.now()
): string | null {
  const parsed = parseSyncIsoTimestamp(iso);
  if (!parsed) return null;

  const diffMs = nowMs - parsed.date.getTime();
  // Ignore timestamps far in the future or older than 7 days (e.g. demo fixtures / old issues)
  if (diffMs < -60_000 || diffMs >= 7 * 24 * 3_600_000) {
    return null;
  }

  const mins = Math.max(0, Math.floor(diffMs / 60_000));
  if (mins < 2) {
    if (locale === "zh") return "刚刚";
    if (locale === "zh-TW") return "剛剛";
    if (locale === "ja") return "たった今";
    return "just now";
  }
  if (mins < 60) {
    if (locale === "zh") return `${mins}分钟前`;
    if (locale === "zh-TW") return `${mins}分鐘前`;
    if (locale === "ja") return `${mins}分前`;
    return `${mins}m ago`;
  }
  const hours = Math.floor(mins / 60);
  if (hours < 24) {
    if (locale === "zh") return `${hours}小时前`;
    if (locale === "zh-TW") return `${hours}小時前`;
    if (locale === "ja") return `${hours}時間前`;
    return `${hours}h ago`;
  }
  const days = Math.floor(hours / 24);
  if (locale === "zh" || locale === "zh-TW") return `${days}天前`;
  if (locale === "ja") return `${days}日前`;
  return `${days}d ago`;
}

export function buildSyncDisplayMeta(params: {
  updatedAt?: string | null;
  fallbackDateKey: string;
  locale: Locale;
}): FormattedSyncDisplay {
  const parsed = parseSyncIsoTimestamp(params.updatedAt);
  const anchorDate = parsed?.date ?? new Date(`${params.fallbackDateKey}T07:30:00Z`);
  const safeAnchor = Number.isNaN(anchorDate.getTime()) ? new Date() : anchorDate;
  const cadenceLabel = formatDailySyncCadence(params.locale, safeAnchor);

  if (!parsed) {
    const dateFallback = params.fallbackDateKey || "";
    const tooltip = buildSyncTooltip(params.locale, dateFallback, safeAnchor);
    return {
      iso: null,
      ssrText: dateFallback,
      cadenceLabel,
      tooltip,
    };
  }

  const formatted = formatSyncTimestampForSsr(parsed.date, params.locale);
  return {
    iso: parsed.iso,
    ssrText: formatted.short,
    cadenceLabel,
    tooltip: buildSyncTooltip(params.locale, formatted.full, parsed.date),
  };
}

function buildSyncTooltip(
  locale: Locale,
  formattedFullTime: string,
  anchorDate: Date
): string {
  const ptOffset = getUsPacificUtcOffsetHours(anchorDate);
  const isPdt = ptOffset === -7;
  const ptZone = isPdt ? "PDT" : "PST";
  const utcTime = isPdt ? "06:30 UTC" : "07:30 UTC";
  const bjtTime = isPdt ? "14:30" : "15:30";
  const jstTime = isPdt ? "15:30" : "16:30";

  switch (locale) {
    case "zh":
      return `信源最后更新：${formattedFullTime} · 每日美西 23:30 ${ptZone}（北京时间 ${bjtTime}）自动扫描 14 路海外一手商业信源`;
    case "zh-TW":
      return `信源最後更新：${formattedFullTime} · 每日美西 23:30 ${ptZone}（台北時間 ${bjtTime}）自動掃描 14 路海外一手商業信源`;
    case "ja":
      return `ソース最終更新：${formattedFullTime} · 毎日 23:30 ${ptZone}（日本時間 ${jstTime}）に14の一次情報チャネルを自動スキャン`;
    case "en":
    default:
      return `Sources last updated: ${formattedFullTime} · Auto-scans 14 primary signal channels daily at 23:30 ${ptZone} (${utcTime})`;
  }
}

export function buildSyncTimeHydrateScript(locale: Locale): string {
  const relTokens =
    locale === "zh"
      ? { now: "刚刚", min: "分钟前", hr: "小时前", day: "天前" }
      : locale === "zh-TW"
        ? { now: "剛剛", min: "分鐘前", hr: "小時前", day: "天前" }
        : locale === "ja"
          ? { now: "たった今", min: "分前", hr: "時間前", day: "日前" }
          : { now: "just now", min: "m ago", hr: "h ago", day: "d ago" };
  return `(function(){try{var nodes=document.querySelectorAll("[data-afr-sync-time]");if(!nodes.length)return;var M=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],R=${JSON.stringify(relTokens)};function p2(n){return n<10?"0"+n:""+n}function tzOf(d){try{var parts=new Intl.DateTimeFormat("en-US",{timeZoneName:"short"}).formatToParts(d);for(var i=0;i<parts.length;i++){if(parts[i].type==="timeZoneName"){return parts[i].value.replace(/^GMT([+-])/,"UTC$1")}}}catch(_){}var off=-d.getTimezoneOffset();var s=off>=0?"+":"-";var a=Math.abs(off);var h=Math.floor(a/60),m=a%60;return"UTC"+s+h+(m?":"+p2(m):"")}function relOf(ms){if(ms<-60000||ms>=604800000)return"";var m=Math.max(0,Math.floor(ms/60000));if(m<2)return R.now;if(m<60)return m+R.min;var h=Math.floor(m/60);if(h<24)return h+R.hr;return Math.floor(h/24)+R.day}var now=Date.now();for(var i=0;i<nodes.length;i++){var el=nodes[i];var iso=el.getAttribute("data-afr-sync-time");if(!iso)continue;var d=new Date(iso);if(isNaN(d.getTime()))continue;var loc=el.getAttribute("data-afr-sync-locale")||"en";var tz=tzOf(d);var hhmm=p2(d.getHours())+":"+p2(d.getMinutes());var txt=loc==="en"?(M[d.getMonth()]+" "+d.getDate()+", "+hhmm+" "+tz):loc==="ja"?(p2(d.getMonth()+1)+"/"+p2(d.getDate())+" "+hhmm+" "+tz):(p2(d.getMonth()+1)+"-"+p2(d.getDate())+" "+hhmm+" "+tz);el.textContent=txt;if(el.getAttribute("data-afr-show-relative")==="1"){var rel=relOf(now-d.getTime());var box=el.parentElement&&el.parentElement.querySelector("[data-afr-sync-rel]");if(box&&rel){box.textContent="· "+rel;box.classList.remove("hidden")}}}}catch(_){}})();`;
}

/**
 * Tiny zero-dependency inline script for progressive client-side enhancement:
 * - Converts `<time data-afr-sync-time="...">` from deterministic SSR timezone to the visitor's local browser timezone
 * - Computes live relative freshness (`just now`, `3h ago`, `3小时前`, etc.) when `data-afr-show-relative="1"`,
 *   so cached SSG pages never display stale relative ages
 * - Uses `en-US` short timezone tokens normalized to `UTC±N` so CJK locale tokens never leak into English pages
 */
export const SYNC_TIME_HYDRATE_SCRIPT = `(function(){try{var nodes=document.querySelectorAll("[data-afr-sync-time]");if(!nodes.length)return;var M=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];function p2(n){return n<10?"0"+n:""+n}function tzOf(d){try{var parts=new Intl.DateTimeFormat("en-US",{timeZoneName:"short"}).formatToParts(d);for(var i=0;i<parts.length;i++){if(parts[i].type==="timeZoneName"){return parts[i].value.replace(/^GMT([+-])/,"UTC$1")}}}catch(_){}var off=-d.getTimezoneOffset();var s=off>=0?"+":"-";var a=Math.abs(off);var h=Math.floor(a/60),m=a%60;return"UTC"+s+h+(m?":"+p2(m):"")}function relOf(ms,loc){if(ms<-60000||ms>=604800000)return"";var m=Math.max(0,Math.floor(ms/60000));if(m<2)return loc==="zh"?"刚刚":loc==="zh-TW"?"剛剛":loc==="ja"?"たった今":"just now";if(m<60)return loc==="zh"?m+"分钟前":loc==="zh-TW"?m+"分鐘前":loc==="ja"?m+"分前":m+"m ago";var h=Math.floor(m/60);if(h<24)return loc==="zh"?h+"小时前":loc==="zh-TW"?h+"小時前":loc==="ja"?h+"時間前":h+"h ago";var d=Math.floor(h/24);return loc==="zh"||loc==="zh-TW"?d+"天前":loc==="ja"?d+"日前":d+"d ago"}var now=Date.now();for(var i=0;i<nodes.length;i++){var el=nodes[i];var iso=el.getAttribute("data-afr-sync-time");if(!iso)continue;var d=new Date(iso);if(isNaN(d.getTime()))continue;var loc=el.getAttribute("data-afr-sync-locale")||"en";var tz=tzOf(d);var hhmm=p2(d.getHours())+":"+p2(d.getMinutes());var txt=loc==="en"?(M[d.getMonth()]+" "+d.getDate()+", "+hhmm+" "+tz):loc==="ja"?(p2(d.getMonth()+1)+"/"+p2(d.getDate())+" "+hhmm+" "+tz):(p2(d.getMonth()+1)+"-"+p2(d.getDate())+" "+hhmm+" "+tz);el.textContent=txt;if(el.getAttribute("data-afr-show-relative")==="1"){var rel=relOf(now-d.getTime(),loc);var box=el.parentElement&&el.parentElement.querySelector("[data-afr-sync-rel]");if(box&&rel){box.textContent="· "+rel;box.classList.remove("hidden")}}}}catch(_){}})();`;
