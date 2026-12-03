import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

const contentSecurityPolicy = [
  "default-src 'self'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "form-action 'self'",
  "frame-src 'self' https://challenges.cloudflare.com",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""} https://www.googletagmanager.com https://*.clarity.ms https://*.posthog.com https://challenges.cloudflare.com https://static.cloudflareinsights.com`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com https://*.clarity.ms https://*.posthog.com https://challenges.cloudflare.com https://cloudflareinsights.com",
].join("; ");

const securityHeaders = [
  {
    key: "Content-Security-Policy",
    value: contentSecurityPolicy,
  },
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "X-Frame-Options",
    value: "DENY",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), browsing-topics=()",
  },
  ...(!isDev
    ? [
        {
          key: "Strict-Transport-Security",
          value: "max-age=63072000; includeSubDomains; preload",
        },
      ]
    : []),
];

const CACHE_30_DAYS =
  "public, max-age=3600, s-maxage=2592000, stale-while-revalidate=2592000";
const CACHE_12_HOURS =
  "public, max-age=300, s-maxage=43200, stale-while-revalidate=86400";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  cacheMaxMemorySize: 0,
  experimental: {
    optimizePackageImports: ["lucide-react"],
    staleTimes: {
      dynamic: 60,
      static: 300,
    },
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
      {
        source: "/:locale(en|zh|zh-TW|ja)/signal/:id",
        headers: [
          { key: "Cache-Control", value: CACHE_30_DAYS },
          { key: "CDN-Cache-Control", value: CACHE_30_DAYS },
        ],
      },
      {
        source: "/:locale(en|zh|zh-TW|ja)/daily/:date",
        headers: [
          { key: "Cache-Control", value: CACHE_30_DAYS },
          { key: "CDN-Cache-Control", value: CACHE_30_DAYS },
        ],
      },
      {
        source: "/:locale(en|zh|zh-TW|ja)",
        headers: [
          { key: "Cache-Control", value: CACHE_12_HOURS },
          { key: "CDN-Cache-Control", value: CACHE_12_HOURS },
        ],
      },
      {
        source: "/:locale(en|zh|zh-TW|ja)/topic/:tag",
        headers: [
          { key: "Cache-Control", value: CACHE_12_HOURS },
          { key: "CDN-Cache-Control", value: CACHE_12_HOURS },
        ],
      },
      {
        source: "/:locale(en|zh|zh-TW|ja)/source/:platform",
        headers: [
          { key: "Cache-Control", value: CACHE_12_HOURS },
          { key: "CDN-Cache-Control", value: CACHE_12_HOURS },
        ],
      },
    ];
  },
};

export default nextConfig;
