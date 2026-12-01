import { NextResponse, type NextRequest } from "next/server";
import {
  detectPreferredLocale,
  isPlausibleArchiveDate,
  isValidLocale,
  LOCALE_COOKIE,
} from "@/i18n/config";

function prefersMarkdownOverHtml(acceptHeader: string | null): boolean {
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
  if (localizedMdMatch && isValidLocale(localizedMdMatch[1])) {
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

  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/api") ||
    pathname === "/robots.txt" ||
    pathname === "/sitemap.xml" ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/og" ||
    pathname.startsWith("/og/") ||
    pathname === "/md" ||
    pathname.startsWith("/md/") ||
    pathname.startsWith("/opengraph-image") ||
    pathname.startsWith("/icon") ||
    pathname.startsWith("/apple-icon") ||
    pathname.includes(".")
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

  // 3. 兼容 /[locale]?date=YYYY-MM-DD 跳转至独立静态归档路由
  if (isValidLocale(firstSegment)) {
    const legacyDate = searchParams.get("date");
    if (segments.length === 1 && legacyDate && isPlausibleArchiveDate(legacyDate)) {
      const url = request.nextUrl.clone();
      url.pathname = `/${firstSegment}/daily/${legacyDate}`;
      url.searchParams.delete("date");
      return NextResponse.redirect(url, 308);
    }

    // 4. AI Agent Content Negotiation: Accept: text/markdown on /[locale]/signal/[id]
    if (
      segments.length === 3 &&
      segments[1] === "signal" &&
      prefersMarkdownOverHtml(request.headers.get("accept"))
    ) {
      const url = request.nextUrl.clone();
      url.pathname = `/md/${firstSegment}/signal/${segments[2]}`;
      const response = NextResponse.rewrite(url);
      response.headers.set("Vary", "Accept");
      return response;
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|robots\\.txt|sitemap\\.xml|sitemaps/|manifest\\.webmanifest|llms(?:-full)?\\.txt|api/|og(?:/|$)|md(?:/|$)|opengraph-image|icon|apple-icon).*)",
  ],
};
