import { NextResponse, type NextRequest } from "next/server";
import {
  detectPreferredLocale,
  isPlausibleArchiveDate,
  isValidLocale,
  LOCALE_COOKIE,
} from "@/i18n/config";
import { extractCanonicalSignalId } from "@/lib/utils";

const FAST_404_HEADERS = {
  "Cache-Control": "public, max-age=300, s-maxage=3600",
  "CDN-Cache-Control": "public, s-maxage=3600",
  "X-Robots-Tag": "noindex",
};

function fastNotFound(): NextResponse {
  return new NextResponse("Not Found", {
    status: 404,
    headers: FAST_404_HEADERS,
  });
}

export function prefersMarkdownOverHtml(acceptHeader: string | null): boolean {
  if (!acceptHeader) return false;
  const lower = acceptHeader.toLowerCase();
  if (!lower.includes("text/markdown")) return false;
  const mdIdx = lower.indexOf("text/markdown");
  const htmlIdx = lower.indexOf("text/html");
  return htmlIdx === -1 || mdIdx < htmlIdx;
}

export function middleware(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;

  if (pathname === "/feed.xml" || pathname === "/rss.xml") {
    const preferred = detectPreferredLocale(
      request.headers.get("accept-language"),
      request.cookies.get(LOCALE_COOKIE)?.value
    );
    const url = request.nextUrl.clone();
    url.pathname = `/${preferred}/feed.xml`;
    const response = NextResponse.redirect(url, 307);
    response.headers.set("Vary", "Accept-Language, Cookie");
    return response;
  }

  // Single-Signal Markdown Twin URL: /[locale]/signal/[id].md -> internal rewrite to /md/[locale]/signal/[id]
  const localizedMdMatch = pathname.match(/^\/([^/]+)\/signal\/([^/]+)\.md$/i);
  if (localizedMdMatch) {
    if (!isValidLocale(localizedMdMatch[1])) {
      return fastNotFound();
    }
    const url = request.nextUrl.clone();
    url.pathname = `/md/${localizedMdMatch[1]}/signal/${localizedMdMatch[2]}`;
    return NextResponse.rewrite(url);
  }

  // Unprefixed /signal/[id].md -> locale-negotiated 307 redirect to /[preferred]/signal/[id].md
  if (/^\/signal\/[^/]+\.md$/i.test(pathname)) {
    const preferred = detectPreferredLocale(
      request.headers.get("accept-language"),
      request.cookies.get(LOCALE_COOKIE)?.value
    );
    const url = request.nextUrl.clone();
    url.pathname = `/${preferred}${pathname}`;
    const response = NextResponse.redirect(url, 307);
    response.headers.set("Vary", "Accept-Language, Cookie");
    return response;
  }

  // Known framework, API, SEO index, and public static asset paths pass straight through
  if (
    pathname === "/_next" ||
    pathname.startsWith("/_next/") ||
    pathname === "/_vinext" ||
    pathname.startsWith("/_vinext/") ||
    pathname.startsWith("/assets/") ||
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname === "/robots.txt" ||
    pathname === "/sitemap.xml" ||
    pathname.startsWith("/sitemaps/") ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/llms.txt" ||
    pathname === "/llms-full.txt" ||
    pathname === "/favicon.ico" ||
    pathname === "/afr-native.js" ||
    pathname === "/8f4c2e91b7d34a60c5e81239fa047b6d.txt" ||
    pathname === "/og" ||
    pathname.startsWith("/og/") ||
    pathname === "/md" ||
    pathname.startsWith("/md/") ||
    pathname.startsWith("/opengraph-image") ||
    pathname.startsWith("/icon") ||
    pathname.startsWith("/apple-icon") ||
    pathname.startsWith("/og-card")
  ) {
    return NextResponse.next();
  }

  const segments = pathname.split("/").filter(Boolean);
  const firstSegment = segments[0];

  // 1. 根路径 "/"（含旧版 /?date=YYYY-MM-DD 链接）：按 Cookie -> Accept-Language -> 默认 /en 跳转
  if (!firstSegment) {
    const preferred = detectPreferredLocale(
      request.headers.get("accept-language"),
      request.cookies.get(LOCALE_COOKIE)?.value
    );
    const legacyDate = searchParams.get("date");
    const targetPath =
      legacyDate && isPlausibleArchiveDate(legacyDate)
        ? `/${preferred}/daily/${legacyDate}`
        : `/${preferred}`;

    const url = request.nextUrl.clone();
    url.pathname = targetPath;
    url.searchParams.delete("date");

    const response = NextResponse.redirect(url, 307);
    response.headers.set("Vary", "Accept-Language, Cookie");
    return response;
  }

  // 2. 兼容无语言前缀的 /daily/YYYY-MM-DD、/topic/[tag]、/source/[platform]、/signal/[id]、/about、/privacy
  if (
    firstSegment === "daily" ||
    firstSegment === "topic" ||
    firstSegment === "source" ||
    firstSegment === "signal" ||
    firstSegment === "about" ||
    firstSegment === "privacy"
  ) {
    const preferred = detectPreferredLocale(
      request.headers.get("accept-language"),
      request.cookies.get(LOCALE_COOKIE)?.value
    );
    const url = request.nextUrl.clone();
    url.pathname = `/${preferred}${pathname}`;
    const response = NextResponse.redirect(url, 307);
    response.headers.set("Vary", "Accept-Language, Cookie");
    return response;
  }

  // 3. 边缘快速 404 早拒：非合法四语种前缀（如 /fr/...、/wp-admin、/.env、/*.php）零算力直接拒绝，同时保持合法语种动态子路由（signal/[id]、daily/[date]）畅通
  if (!isValidLocale(firstSegment)) {
    return fastNotFound();
  }

  // 4. 兼容 /[locale]?date=YYYY-MM-DD 跳转至独立静态归档路由
  if (segments.length === 1) {
    const legacyDate = searchParams.get("date");
    if (legacyDate && isPlausibleArchiveDate(legacyDate)) {
      const url = request.nextUrl.clone();
      url.pathname = `/${firstSegment}/daily/${legacyDate}`;
      url.searchParams.delete("date");
      return NextResponse.redirect(url, 308);
    }
    return NextResponse.next();
  }

  const secondSegment = segments[1];

  if (
    secondSegment === "about" ||
    secondSegment === "privacy" ||
    secondSegment === "feed.xml" ||
    secondSegment === "llms.txt" ||
    secondSegment === "llms-full.txt"
  ) {
    return segments.length === 2 ? NextResponse.next() : fastNotFound();
  }

  if (secondSegment === "daily") {
    if (segments.length !== 3 || !isPlausibleArchiveDate(segments[2])) {
      return fastNotFound();
    }
    return NextResponse.next();
  }

  if (secondSegment === "topic" || secondSegment === "source") {
    return segments.length === 3 ? NextResponse.next() : fastNotFound();
  }

  if (secondSegment === "signal") {
    if (segments.length !== 3 || !extractCanonicalSignalId(segments[2])) {
      return fastNotFound();
    }
    // 5. AI Agent Content Negotiation: Accept: text/markdown on /[locale]/signal/[id]
    if (prefersMarkdownOverHtml(request.headers.get("accept"))) {
      const url = request.nextUrl.clone();
      url.pathname = `/md/${firstSegment}/signal/${segments[2]}`;
      const response = NextResponse.rewrite(url);
      response.headers.set("Vary", "Accept");
      return response;
    }
    return NextResponse.next();
  }

  return fastNotFound();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|_vinext/|assets/|favicon\\.ico|afr-native\\.js|robots\\.txt|sitemap\\.xml|sitemaps/|manifest\\.webmanifest|llms(?:-full)?\\.txt|api/|og(?:/|$)|og-card|md(?:/|$)|opengraph-image|icon|apple-icon).*)",
  ],
};
