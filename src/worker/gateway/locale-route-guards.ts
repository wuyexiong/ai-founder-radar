import { isPlausibleArchiveDate, type Locale } from "@/i18n/config";
import { prefersMarkdownOverHtml } from "@/lib/edge-cache";
import { isValidIsoWeekKey } from "@/lib/revenue-report/iso-week-and-parser";
import {
  isValidSourcePlatform,
  isValidTopicSlug,
} from "@/lib/seo-taxonomy/types";
import { extractCanonicalSignalId } from "@/lib/utils";
import { fastNotFoundResponse } from "./types-and-headers";

export function resolveLocaleRouteFastRejectOrRedirect(params: {
  request: Request;
  url: URL;
  segments: string[];
  firstSegment: Locale;
  isHead: boolean;
  isDev: boolean;
  hasStaticAssets: boolean;
  hasD1: boolean;
}): Response | null {
  const {
    request,
    url,
    segments,
    firstSegment,
    isHead,
    isDev,
    hasStaticAssets,
    hasD1,
  } = params;
  const { searchParams } = url;

  // 5. Local dev / direct Worker fallback for `/[locale]?date=YYYY-MM-DD` -> 308
  if (segments.length === 1) {
    const legacyDate = searchParams.get("date");
    if (legacyDate && isPlausibleArchiveDate(legacyDate)) {
      const nextUrl = new URL(url.toString());
      nextUrl.pathname = `/${firstSegment}/daily/${legacyDate}`;
      nextUrl.searchParams.delete("date");
      return new Response(null, {
        status: 308,
        headers: {
          Location: `${nextUrl.pathname}${nextUrl.search}`,
          "Cache-Control": "public, max-age=3600, s-maxage=2592000",
        },
      });
    }
    return null;
  }

  // 6. Strict subpath shape & Empty Hub 404 enforcement under `/[locale]/...`
  const secondSegment = segments[1];

  if (
    secondSegment === "about" ||
    secondSegment === "privacy" ||
    secondSegment === "submit"
  ) {
    return segments.length === 2 ? null : fastNotFoundResponse(isHead);
  }

  if (
    secondSegment === "feed.xml" ||
    secondSegment === "llms.txt" ||
    secondSegment === "llms-full.txt" ||
    secondSegment === "home-signals.json"
  ) {
    if (segments.length !== 2) {
      return fastNotFoundResponse(isHead);
    }
    if (!isDev && hasStaticAssets) {
      return fastNotFoundResponse(isHead);
    }
    return null;
  }

  if (secondSegment === "reports") {
    if (segments.length === 3) {
      const third = segments[2]!;
      if (third !== "weekly-revenue" && third !== "weekly-revenue.md") {
        return fastNotFoundResponse(isHead);
      }
      if (!isDev && hasStaticAssets) {
        return fastNotFoundResponse(isHead);
      }
      return null;
    }
    if (segments.length === 4 && segments[2] === "weekly-revenue") {
      let decodedWeekSeg = segments[3]!;
      try {
        decodedWeekSeg = decodeURIComponent(decodedWeekSeg);
      } catch {
        return fastNotFoundResponse(isHead);
      }
      const isMdWeek = /\.md$/i.test(decodedWeekSeg);
      const cleanWeek = decodedWeekSeg.replace(/\.md$/i, "");
      if (!isValidIsoWeekKey(cleanWeek)) {
        return fastNotFoundResponse(isHead);
      }
      const canonicalWeekSeg = isMdWeek ? `${cleanWeek}.md` : cleanWeek;
      if (segments[3] !== canonicalWeekSeg) {
        return new Response(null, {
          status: 308,
          headers: {
            Location: `/${firstSegment}/reports/weekly-revenue/${canonicalWeekSeg}`,
            "Cache-Control": "public, max-age=3600, s-maxage=2592000",
          },
        });
      }
      // Historical weekly reports (`[week]` & `[week].md`) resolve dynamically from D1 with 30d edge cache;
      // only fast-404 when static assets exist without a D1 binding (e.g. static-only unit harness).
      if (!isDev && hasStaticAssets && !hasD1) {
        return fastNotFoundResponse(isHead);
      }
      return null;
    }
    return fastNotFoundResponse(isHead);
  }

  if (secondSegment === "daily") {
    if (segments.length !== 3 || !isPlausibleArchiveDate(segments[2])) {
      return fastNotFoundResponse(isHead);
    }
    return null;
  }

  if (secondSegment === "topic") {
    if (segments.length !== 3) {
      return fastNotFoundResponse(isHead);
    }
    const rawTopic = segments[2]!;
    const isExplicitMd = rawTopic.toLowerCase().endsWith(".md");
    const cleanTopic = isExplicitMd ? rawTopic.slice(0, -3) : rawTopic;
    if (!isValidTopicSlug(cleanTopic)) {
      return fastNotFoundResponse(isHead);
    }
    if (isExplicitMd || prefersMarkdownOverHtml(request.headers.get("accept"))) {
      return null;
    }
    // In production, all non-empty Topic Hubs are emitted into Static Assets (`dist/client/[locale]/topic/[tag].html`).
    // Any HTML request falling through Static Assets into Worker is an empty Hub (`items.length === 0`) -> genuine 404!
    if (!isDev) {
      return fastNotFoundResponse(isHead);
    }
    return null;
  }

  if (secondSegment === "source") {
    if (segments.length !== 3) {
      return fastNotFoundResponse(isHead);
    }
    const rawSource = segments[2]!;
    const isExplicitMd = rawSource.toLowerCase().endsWith(".md");
    const cleanSource = isExplicitMd ? rawSource.slice(0, -3) : rawSource;
    if (!isValidSourcePlatform(cleanSource)) {
      return fastNotFoundResponse(isHead);
    }
    if (isExplicitMd || prefersMarkdownOverHtml(request.headers.get("accept"))) {
      return null;
    }
    if (!isDev) {
      return fastNotFoundResponse(isHead);
    }
    return null;
  }

  if (secondSegment === "signal") {
    if (segments.length !== 3) {
      return fastNotFoundResponse(isHead);
    }
    const rawThird = segments[2]!;
    let decoded = rawThird;
    try {
      decoded = decodeURIComponent(rawThird);
    } catch {
      return fastNotFoundResponse(isHead);
    }
    const isMdSuffix = /\.md$/i.test(decoded);
    const cleanTarget = decoded.replace(/\.md$/i, "");
    if (!extractCanonicalSignalId(cleanTarget)) {
      return fastNotFoundResponse(isHead);
    }
    // Canonical slugs & `.md` suffixes are pure unreserved ASCII `[a-zA-Z0-9._-]`.
    // Redirect any percent-encoded (`%2D`, `%73`) or uppercase `.MD` path at < 0.05ms (0 D1 reads)
    // so attackers cannot bypass edge caching or splinter cache keys.
    const expectedRaw = isMdSuffix
      ? `${encodeURIComponent(cleanTarget)}.md`
      : encodeURIComponent(cleanTarget);
    if (rawThird !== expectedRaw) {
      return new Response(null, {
        status: 308,
        headers: {
          Location: `/${firstSegment}/signal/${expectedRaw}`,
          "Cache-Control": "public, max-age=3600, s-maxage=2592000",
        },
      });
    }
    return null;
  }

  return fastNotFoundResponse(isHead);
}
