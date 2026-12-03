import type { NextConfig } from "next";
import { buildSecurityHeaderEntries } from "./src/lib/security-headers";

const isDev = process.env.NODE_ENV === "development";

const securityHeaders = buildSecurityHeaderEntries(isDev);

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
