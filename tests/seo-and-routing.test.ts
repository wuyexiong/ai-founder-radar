import "./helpers/env-guard";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, it } from "node:test";
import AboutPage, {
  generateMetadata as generateAboutMetadata,
  generateStaticParams as generateAboutStaticParams,
} from "../src/app/(localized)/[locale]/about/page";
import {
  generateMetadata as generateDailyMetadata,
  generateStaticParams as generateDailyStaticParams,
} from "../src/app/(localized)/[locale]/daily/[date]/page";
import { generateMetadata as generateHomeMetadata } from "../src/app/(localized)/[locale]/page";
import PrivacyPage, {
  generateMetadata as generatePrivacyMetadata,
  generateStaticParams as generatePrivacyStaticParams,
} from "../src/app/(localized)/[locale]/privacy/page";
import SourceHubPage, {
  generateMetadata as generateSourceMetadata,
  generateStaticParams as generateSourceStaticParams,
} from "../src/app/(localized)/[locale]/source/[platform]/page";
import {
  generateMetadata as generateTopicMetadata,
  generateStaticParams as generateTopicStaticParams,
} from "../src/app/(localized)/[locale]/topic/[tag]/page";
import { GET as getDynamicOgImage } from "../src/app/og/[...slug]/route";
import { HubBenchmarkTable } from "../src/components/hub-benchmark-table";
import { getDictionary } from "../src/i18n/dictionaries";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import manifest from "../src/app/manifest";
import robots, { AI_SEARCH_USER_AGENTS } from "../src/app/robots";
import { GET as getSitemapIndex } from "../src/app/sitemap.xml/route";
import { GET as getSitemapShard } from "../src/app/sitemaps/[shard]/route";
import { buildAllSitemapEntries, listSitemapShards } from "../src/lib/sitemaps";
import {
  getDb,
  hasDatabaseConfigured,
  normalizeDatabaseUrl,
  shouldRequireTls,
} from "../src/db";
import { HREFLANG_MAP, LOCALE_COOKIE, LOCALES } from "../src/i18n/config";
import {
  buildHubJsonLd,
  buildRadarJsonLd,
  buildRadarMetadata,
} from "../src/lib/seo";
import {
  getSourceCopy,
  getTopicCopy,
  resolveTopicSlugFromTag,
  SOURCE_PLATFORMS,
  TOPIC_SLUGS,
} from "../src/lib/seo-taxonomy";
import {
  getAllAvailableDates,
  getIndexableSignalEntries,
  getRadarPayload,
  getSeoHubIndex,
  getSourceHubPayload,
  getTopicHubPayload,
} from "../src/lib/signals-repo";
import { middleware } from "../src/middleware";
import {
  CLEARED_ENV_KEYS,
  resetOfflineTestGuard,
  withEnv,
} from "./helpers/env-guard";

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx|json|mjs)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

describe("SEO Metadata, Sitemap/Robots, Middleware & Database URL Tools", () => {
  beforeEach(() => {
    resetOfflineTestGuard();
  });

  afterEach(() => {
    resetOfflineTestGuard();
  });

  describe("1. SEO Metadata & JSON-LD (seo.ts & localized pages)", () => {
    it("generates complete canonical, hreflang (with x-default), OG/Twitter tags, and sanitizes javascript: URLs in ItemList JSON-LD across all 4 locales", async () => {
      const dates = await getAllAvailableDates();
      const sampleDate = dates[0];

      await withEnv(
        { NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION: "gsc_verify_token_123" },
        async () => {
          for (const locale of LOCALES) {
            const payload = await getRadarPayload(locale, sampleDate);

            // Home route metadata
            const homeMeta = await generateHomeMetadata({
              params: Promise.resolve({ locale }),
            });
            assert.equal(
              homeMeta.alternates?.canonical,
              `https://radar.aibuildon.com/${locale}`
            );
            const homeLangs = homeMeta.alternates?.languages as Record<
              string,
              string
            >;
            for (const loc of LOCALES) {
              assert.equal(
                homeLangs[HREFLANG_MAP[loc]],
                `https://radar.aibuildon.com/${loc}`
              );
            }
            assert.equal(
              homeLangs["x-default"],
              "https://radar.aibuildon.com/en"
            );
            assert.equal(
              homeMeta.openGraph?.url,
              `https://radar.aibuildon.com/${locale}`
            );
            assert.equal(
              (homeMeta.twitter as { card?: string })?.card,
              "summary_large_image"
            );
            assert.equal(
              homeMeta.verification?.google,
              "gsc_verify_token_123"
            );

            // Archive route metadata
            const archiveMeta = await generateDailyMetadata({
              params: Promise.resolve({ locale, date: sampleDate }),
            });
            assert.equal(
              archiveMeta.alternates?.canonical,
              `https://radar.aibuildon.com/${locale}/daily/${sampleDate}`
            );
            const archiveLangs = archiveMeta.alternates?.languages as Record<
              string,
              string
            >;
            assert.equal(
              archiveLangs["x-default"],
              `https://radar.aibuildon.com/en/daily/${sampleDate}`
            );

            // JSON-LD structure: valid sig-* items point to in-site semantic /signal/[slug]; non-sig items sanitize javascript: to pageUrl
            const itemsWithEvilUrl = [
              {
                ...payload.items[0],
                sourceUrl: "javascript:alert(document.cookie)",
              },
              {
                ...payload.items[1],
                id: "legacy-local-entry-99",
                slug: undefined,
                sourceUrl: "javascript:alert(document.cookie)",
              },
            ];
            const jsonLd = buildRadarJsonLd({
              locale,
              dateKey: sampleDate,
              isArchiveRoute: true,
              overview: payload.overview,
              items: itemsWithEvilUrl,
            });

            const collectionNode = jsonLd["@graph"][1] as {
              "@type": string;
              url: string;
              mainEntity: {
                "@type": string;
                numberOfItems: number;
                itemListElement: Array<{
                  position: number;
                  url: string;
                  name: string;
                }>;
              };
            };
            assert.equal(collectionNode["@type"], "CollectionPage");
            assert.equal(collectionNode.mainEntity["@type"], "ItemList");
            assert.equal(
              collectionNode.mainEntity.numberOfItems,
              itemsWithEvilUrl.length
            );
            assert.equal(collectionNode.mainEntity.itemListElement[0].position, 1);
            // Valid sig-* item points directly to in-site canonical detail page (passing link equity internally)
            assert.ok(
              collectionNode.mainEntity.itemListElement[0].url.startsWith(
                `https://radar.aibuildon.com/${locale}/signal/`
              ) &&
                collectionNode.mainEntity.itemListElement[0].url.endsWith(
                  payload.items[0].id
                )
            );
            // Fallback non-sig item sanitizes unsafe javascript: URL to archive page URL
            assert.equal(
              collectionNode.mainEntity.itemListElement[1].url,
              `https://radar.aibuildon.com/${locale}/daily/${sampleDate}`
            );
            assert.equal(
              JSON.stringify(jsonLd).includes("javascript:"),
              false
            );
          }
        }
      );

      // Invalid locale or unarchived date returns empty metadata object
      const emptyMeta = await generateDailyMetadata({
        params: Promise.resolve({ locale: "fr", date: sampleDate }),
      });
      assert.deepEqual(emptyMeta, {});

      const staticParams = await generateDailyStaticParams();
      assert.equal(staticParams.length, LOCALES.length * Math.min(dates.length, 15));

      // Direct buildRadarMetadata check without verification env
      const plainMeta = buildRadarMetadata({
        locale: "en",
        dateKey: sampleDate,
        isArchiveRoute: false,
        overview: {
          dateKey: sampleDate,
          scannedCount: 100,
          selectedCount: 10,
          estimatedReadMinutes: 5,
          summaryNote: "Summary",
        },
        items: [],
      });
      assert.equal(plainMeta.verification, undefined);
    });
  });

  describe("2. robots.ts / sitemap.ts / manifest.ts & Legacy Domain Hygiene", () => {
    it("verifies Disallow: /api/, full symmetric Sitemap entries across locales & dates, valid Manifest, and zero indieradar.dev remnants", async () => {
      const robotsCfg = robots();
      const rules = Array.isArray(robotsCfg.rules)
        ? robotsCfg.rules
        : [robotsCfg.rules];
      assert.deepEqual(rules[0].disallow, ["/api/"]);
      assert.equal(rules.length, 1 + AI_SEARCH_USER_AGENTS.length);
      assert.equal(
        robotsCfg.sitemap,
        "https://radar.aibuildon.com/sitemap.xml"
      );

      const indexRes = await getSitemapIndex();
      assert.equal(indexRes.status, 200);
      const indexXml = await indexRes.text();
      assert.ok(indexXml.includes("<sitemapindex"));
      const shards = await listSitemapShards();
      for (const s of shards) {
        assert.ok(
          indexXml.includes(
            `<loc>https://radar.aibuildon.com/sitemaps/${s.filename}</loc>`
          )
        );
        const shardRes = await getSitemapShard(
          new NextRequest(
            `https://radar.aibuildon.com/sitemaps/${s.filename}`
          ),
          { params: Promise.resolve({ shard: s.filename }) }
        );
        assert.equal(shardRes.status, 200);
        const shardXml = await shardRes.text();
        assert.ok(shardXml.includes("<urlset"));
        assert.ok(shardXml.includes("xhtml:link"));
      }

      const dates = await getAllAvailableDates();
      const hubIndex = await getSeoHubIndex();
      const indexedSignals = await getIndexableSignalEntries();
      const mapEntries = await buildAllSitemapEntries();
      assert.equal(
        mapEntries.length,
        LOCALES.length *
          (1 +
            2 + // /about & /privacy across 4 locales
            dates.length +
            hubIndex.topics.length +
            hubIndex.sources.length +
            indexedSignals.length)
      );
      assert.ok(
        mapEntries.some(
          (e) =>
            e.url.startsWith("https://radar.aibuildon.com/en/signal/") &&
            e.url.endsWith("-sig-20261123-01") &&
            e.url.includes("podcast-show-notes")
        )
      );
      assert.ok(
        mapEntries.some((e) => e.url === "https://radar.aibuildon.com/en/about")
      );
      assert.ok(
        mapEntries.some(
          (e) => e.url === "https://radar.aibuildon.com/zh/privacy"
        )
      );

      // Populated programmatic SEO hubs are included in sitemap
      assert.ok(
        mapEntries.some(
          (e) =>
            e.url === "https://radar.aibuildon.com/en/topic/chrome-extension"
        )
      );
      assert.ok(
        mapEntries.some(
          (e) => e.url === "https://radar.aibuildon.com/zh/topic/shopify"
        )
      );
      assert.ok(
        mapEntries.some(
          (e) => e.url === "https://radar.aibuildon.com/en/source/trustmrr"
        )
      );
      assert.ok(
        mapEntries.some(
          (e) => e.url === "https://radar.aibuildon.com/ja/source/reddit"
        )
      );
      // 0-item sources in local-fallback (e.g. acquire) are excluded from sitemap to prevent thin content
      assert.equal(
        mapEntries.some((e) => e.url.endsWith("/source/acquire")),
        false
      );

      for (const entry of mapEntries) {
        assert.ok(entry.url.startsWith("https://radar.aibuildon.com/"));
        assert.equal(entry.url.includes("indieradar.dev"), false);
        const langs = entry.alternates?.languages as Record<string, string>;
        assert.ok(langs);
        assert.ok(langs.en);
        assert.ok(langs["zh-CN"]);
        assert.ok(langs["zh-TW"]);
        assert.ok(langs.ja);
        assert.ok(langs["x-default"]?.startsWith("https://radar.aibuildon.com/en"));
      }

      const webManifest = manifest();
      assert.equal(webManifest.name, "AI Founder Radar");
      assert.equal(webManifest.start_url, "/");
      assert.ok((webManifest.icons ?? []).length >= 2);

      // Scan entire src/ directory for any leftover legacy domain indieradar.dev
      const srcFiles = collectSourceFiles(join(process.cwd(), "src"));
      for (const file of srcFiles) {
        const content = readFileSync(file, "utf8");
        assert.equal(
          content.includes("indieradar.dev"),
          false,
          `Found legacy domain indieradar.dev in ${file}`
        );
      }
    });
  });

  describe("3. Middleware Full Routing Matrix (middleware.ts)", () => {
    it("root / prioritizes Cookie over Accept-Language with 307 + Vary: Accept-Language, Cookie", () => {
      const req = new NextRequest("https://radar.aibuildon.com/", {
        headers: {
          "accept-language": "ja,en;q=0.9",
          cookie: `${LOCALE_COOKIE}=zh-TW`,
        },
      });
      const res = middleware(req);
      assert.equal(res.status, 307);
      assert.equal(
        res.headers.get("location"),
        "https://radar.aibuildon.com/zh-TW"
      );
      assert.equal(res.headers.get("vary"), "Accept-Language, Cookie");
    });

    it("redirects legacy /?date=2026-11-23 to 307 /<locale>/daily/2026-11-23", () => {
      const req = new NextRequest(
        "https://radar.aibuildon.com/?date=2026-11-23",
        {
          headers: { "accept-language": "zh-CN,zh;q=0.9" },
        }
      );
      const res = middleware(req);
      assert.equal(res.status, 307);
      assert.equal(
        res.headers.get("location"),
        "https://radar.aibuildon.com/zh/daily/2026-11-23"
      );
    });

    it("redirects unprefixed /daily/2026-11-23, /topic/*, and /source/* to 307 /<locale>/...", () => {
      const req = new NextRequest(
        "https://radar.aibuildon.com/daily/2026-11-23",
        {
          headers: { "accept-language": "ja-JP,ja;q=0.9" },
        }
      );
      const res = middleware(req);
      assert.equal(res.status, 307);
      assert.equal(
        res.headers.get("location"),
        "https://radar.aibuildon.com/ja/daily/2026-11-23"
      );
      assert.equal(res.headers.get("vary"), "Accept-Language, Cookie");

      const topicReq = new NextRequest(
        "https://radar.aibuildon.com/topic/chrome-extension",
        {
          headers: { "accept-language": "zh-CN,zh;q=0.9" },
        }
      );
      const topicRes = middleware(topicReq);
      assert.equal(topicRes.status, 307);
      assert.equal(
        topicRes.headers.get("location"),
        "https://radar.aibuildon.com/zh/topic/chrome-extension"
      );

      const sourceReq = new NextRequest(
        "https://radar.aibuildon.com/source/trustmrr",
        {
          headers: { "accept-language": "en-US,en;q=0.9" },
        }
      );
      const sourceRes = middleware(sourceReq);
      assert.equal(sourceRes.status, 307);
      assert.equal(
        sourceRes.headers.get("location"),
        "https://radar.aibuildon.com/en/source/trustmrr"
      );

      const signalReq = new NextRequest(
        "https://radar.aibuildon.com/signal/sig-20261123-01",
        {
          headers: { "accept-language": "zh-CN,zh;q=0.9" },
        }
      );
      const signalRes = middleware(signalReq);
      assert.equal(signalRes.status, 307);
      assert.equal(
        signalRes.headers.get("location"),
        "https://radar.aibuildon.com/zh/signal/sig-20261123-01"
      );

      const aboutRes = middleware(
        new NextRequest("https://radar.aibuildon.com/about", {
          headers: { "accept-language": "ja-JP,ja;q=0.9" },
        })
      );
      assert.equal(aboutRes.status, 307);
      assert.equal(
        aboutRes.headers.get("location"),
        "https://radar.aibuildon.com/ja/about"
      );

      const privacyRes = middleware(
        new NextRequest("https://radar.aibuildon.com/privacy", {
          headers: { "accept-language": "zh-TW,zh;q=0.9" },
        })
      );
      assert.equal(privacyRes.status, 307);
      assert.equal(
        privacyRes.headers.get("location"),
        "https://radar.aibuildon.com/zh-TW/privacy"
      );
    });

    it("permanently redirects /zh?date=2026-11-23 to 308 /zh/daily/2026-11-23", () => {
      const req = new NextRequest(
        "https://radar.aibuildon.com/zh?date=2026-11-23"
      );
      const res = middleware(req);
      assert.equal(res.status, 308);
      assert.equal(
        res.headers.get("location"),
        "https://radar.aibuildon.com/zh/daily/2026-11-23"
      );
    });

    it("falls back safely to home route on implausible/future dates like /?date=2099-01-01", () => {
      const rootFuture = middleware(
        new NextRequest("https://radar.aibuildon.com/?date=2099-01-01", {
          headers: { "accept-language": "en-US" },
        })
      );
      assert.equal(rootFuture.status, 307);
      assert.equal(
        rootFuture.headers.get("location"),
        "https://radar.aibuildon.com/en"
      );

      // Localized /zh?date=2099-01-01 does NOT redirect to /zh/daily/2099-01-01
      const zhFuture = middleware(
        new NextRequest("https://radar.aibuildon.com/zh?date=2099-01-01")
      );
      assert.equal(zhFuture.status, 200);
      assert.equal(zhFuture.headers.get("location"), null);
    });

    it("passes static assets, API routes, and icon endpoints straight through", () => {
      for (const path of [
        "/_next/static/chunks/main.js",
        "/api/newsletter/subscribe",
        "/favicon.ico",
        "/icon.svg",
        "/apple-icon",
        "/opengraph-image",
        "/manifest.webmanifest",
        "/robots.txt",
        "/sitemap.xml",
        "/en",
        "/zh/daily/2026-11-23",
        "/en/topic/chrome-extension",
        "/zh/source/reddit",
      ]) {
        const res = middleware(
          new NextRequest(`https://radar.aibuildon.com${path}`)
        );
        assert.equal(res.status, 200, `Expected 200 pass-through for ${path}`);
        assert.equal(res.headers.get("location"), null);
      }
    });
  });

  describe("4. Database Connection Utilities (src/db/index.ts)", () => {
    it("strips password brackets, channel_binding, and pgbouncer params in normalizeDatabaseUrl", () => {
      const supabaseRaw =
        "postgresql://postgres.ref:[MyS3cretP@ss!]@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=1";
      const normalizedSupa = normalizeDatabaseUrl(supabaseRaw);
      assert.equal(normalizedSupa.includes("[MyS3cret"), false);
      assert.equal(normalizedSupa.includes("pgbouncer="), false);
      assert.ok(normalizedSupa.includes("connection_limit=1"));

      const neonRaw =
        "postgresql://neondb_owner:pass123@ep-cool-sky.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require";
      const normalizedNeon = normalizeDatabaseUrl(neonRaw);
      assert.equal(normalizedNeon.includes("channel_binding="), false);
      assert.ok(normalizedNeon.includes("sslmode=require"));
    });

    it("does not force TLS on localhost/loopback or explicit sslmode, and enables TLS on remote cloud DB hosts", () => {
      assert.equal(
        shouldRequireTls("postgresql://postgres:postgres@localhost:5432/radar"),
        false
      );
      assert.equal(
        shouldRequireTls("postgresql://postgres:postgres@127.0.0.1:5432/radar"),
        false
      );
      assert.equal(
        shouldRequireTls("postgresql://postgres:postgres@[::1]:5432/radar"),
        false
      );
      assert.equal(
        shouldRequireTls(
          "postgresql://user:pass@remote.db.example.com:5432/radar?sslmode=disable"
        ),
        false
      );
      assert.equal(
        shouldRequireTls(
          "postgresql://postgres.abc:pass@aws-0-us-west-1.pooler.supabase.com:6543/postgres"
        ),
        true
      );

      assert.equal(hasDatabaseConfigured(), false);
      assert.equal(getDb(), null);
    });
  });

  describe("5. Offline Env Guard & CI Workflow Security Gate", () => {
    it("env-guard clears all sensitive keys and blocks unmocked external fetch fail-fast", async () => {
      for (const key of CLEARED_ENV_KEYS) {
        assert.equal(
          process.env[key],
          undefined,
          `${key} must be cleared by env-guard`
        );
      }
      await assert.rejects(
        () => globalThis.fetch("https://example.com/unmocked"),
        /Blocked unmocked external fetch/
      );
    });

    it("ci.yml enforces least-privilege permissions, pinned Action SHAs, zero Secrets, paths-ignore, and offline DATABASE_URL", () => {
      const ciYml = readFileSync(".github/workflows/ci.yml", "utf8");
      assert.ok(ciYml.includes("contents: read"));
      assert.ok(
        ciYml.includes(
          "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1"
        )
      );
      assert.ok(
        ciYml.includes(
          "actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1"
        )
      );
      assert.equal(
        ciYml.includes("secrets."),
        false,
        "CI workflow must not inject any repository Secrets"
      );
      assert.ok(ciYml.includes('DATABASE_URL: ""'));
      assert.ok(ciYml.includes("paths-ignore:"));
      assert.ok(ciYml.includes("npm run typecheck"));
      assert.ok(ciYml.includes("npm run test:coverage"));
      assert.ok(ciYml.includes("npm run build"));
    });
  });

  describe("6. Programmatic SEO Topic & Source Hubs (/topic/[tag] & /source/[platform])", () => {
    it("maintains symmetric cross-locale topic classification, zero CJK leaks in EN copy, cross-day aggregation, and noindex guardrails on empty hubs", async () => {
      const cjkRe = /[\u4e00-\u9fff\u3040-\u30ff]/;

      for (const slug of TOPIC_SLUGS) {
        const enCopy = getTopicCopy(slug, "en");
        assert.equal(
          cjkRe.test(
            `${enCopy.label} ${enCopy.seoTitle} ${enCopy.h1} ${enCopy.description}`
          ),
          false,
          `CJK character leaked into English topic copy for ${slug}`
        );
      }

      for (const platform of SOURCE_PLATFORMS) {
        const enCopy = getSourceCopy(platform, "en");
        assert.equal(
          cjkRe.test(
            `${enCopy.label} ${enCopy.seoTitle} ${enCopy.h1} ${enCopy.description}`
          ),
          false,
          `CJK character leaked into English source copy for ${platform}`
        );
      }

      assert.equal(resolveTopicSlugFromTag("#Chrome插件"), "chrome-extension");
      assert.equal(
        resolveTopicSlugFromTag("#ChromeExtension"),
        "chrome-extension"
      );
      assert.equal(resolveTopicSlugFromTag("#Shopify生态"), "shopify");
      assert.equal(resolveTopicSlugFromTag("#随机未知标签XYZ"), null);

      const topicStatic = generateTopicStaticParams();
      assert.equal(topicStatic.length, LOCALES.length * TOPIC_SLUGS.length);
      const sourceStatic = generateSourceStaticParams();
      assert.equal(
        sourceStatic.length,
        LOCALES.length * SOURCE_PLATFORMS.length
      );

      // Cross-locale item parity on topic hubs
      const enChrome = await getTopicHubPayload("en", "chrome-extension");
      const zhChrome = await getTopicHubPayload("zh", "chrome-extension");
      const jaChrome = await getTopicHubPayload("ja", "chrome-extension");
      assert.ok(enChrome.items.length >= 1);
      assert.deepEqual(
        enChrome.items.map((i) => i.id),
        zhChrome.items.map((i) => i.id)
      );
      assert.deepEqual(
        enChrome.items.map((i) => i.id),
        jaChrome.items.map((i) => i.id)
      );

      // Cross-day aggregation on Reddit source hub (combines 2026-11-23 and 2026-11-22 items)
      const redditHub = await getSourceHubPayload("en", "reddit");
      const distinctDates = new Set(redditHub.items.map((i) => i.dateKey));
      assert.ok(
        distinctDates.size >= 2,
        "Source hub must aggregate signals across multiple archive dates"
      );

      // Active topic metadata: index=true + symmetric hreflang
      const topicMeta = await generateTopicMetadata({
        params: Promise.resolve({ locale: "en", tag: "chrome-extension" }),
      });
      assert.equal(
        topicMeta.alternates?.canonical,
        "https://radar.aibuildon.com/en/topic/chrome-extension"
      );
      assert.deepEqual(topicMeta.robots, { index: true, follow: true });
      const topicLangs = topicMeta.alternates?.languages as Record<
        string,
        string
      >;
      assert.equal(
        topicLangs["zh-CN"],
        "https://radar.aibuildon.com/zh/topic/chrome-extension"
      );
      assert.equal(
        topicLangs["x-default"],
        "https://radar.aibuildon.com/en/topic/chrome-extension"
      );

      // Non-EN topic metadata uses pure mother-tongue summary suffix (no English 'signals — Latest:' leak)
      const zhTopicMeta = await generateTopicMetadata({
        params: Promise.resolve({ locale: "zh", tag: "chrome-extension" }),
      });
      assert.ok((zhTopicMeta.description ?? "").includes("累计收录"));
      assert.equal(
        (zhTopicMeta.description ?? "").includes("signals — Latest:"),
        false
      );

      // Empty source hub in local-fallback (acquire): index=false (noindex) in metadata + notFound() 404 in page render
      const emptySourceMeta = await generateSourceMetadata({
        params: Promise.resolve({ locale: "en", platform: "acquire" }),
      });
      assert.deepEqual(emptySourceMeta.robots, { index: false, follow: true });

      await assert.rejects(
        () =>
          SourceHubPage({
            params: Promise.resolve({ locale: "en", platform: "acquire" }),
          }),
        /NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/
      );

      // Invalid topic/source returns {}
      assert.deepEqual(
        await generateTopicMetadata({
          params: Promise.resolve({ locale: "en", tag: "non-existent-tag" }),
        }),
        {}
      );
      assert.deepEqual(
        await generateSourceMetadata({
          params: Promise.resolve({
            locale: "en",
            platform: "myspace",
          }),
        }),
        {}
      );

      // Hub JSON-LD includes BreadcrumbList + CollectionPage with in-site signal URLs and sanitizes javascript: URLs
      const hubLd = buildHubJsonLd({
        locale: "zh",
        kind: "topic",
        slug: "chrome-extension",
        seoTitle: zhChrome.hub!.seoTitle,
        h1: zhChrome.hub!.h1,
        description: zhChrome.hub!.description,
        breadcrumbLabel: zhChrome.hub!.label,
        latestDateKey: zhChrome.hub!.latestDateKey,
        items: [
          {
            ...zhChrome.items[0],
            sourceUrl: "javascript:alert(1)",
          },
        ],
      });
      assert.equal(hubLd["@graph"].length, 3);
      assert.equal(hubLd["@graph"][1]["@type"], "BreadcrumbList");
      assert.equal(hubLd["@graph"][2]["@type"], "CollectionPage");
      const hubFirstUrl = (
        hubLd["@graph"][2] as {
          mainEntity: { itemListElement: Array<{ url: string }> };
        }
      ).mainEntity.itemListElement[0].url;
      assert.ok(
        hubFirstUrl.startsWith("https://radar.aibuildon.com/zh/signal/") &&
          hubFirstUrl.endsWith(zhChrome.items[0].id)
      );
      assert.equal(JSON.stringify(hubLd).includes("javascript:"), false);

      // Topic Hub SSR renders indexable HTML <table> benchmark summary with semantic detail links & zero EN CJK leaks
      for (const loc of LOCALES) {
        const hubPayload = await getTopicHubPayload(loc, "chrome-extension");
        const tableHtml = renderToStaticMarkup(
          React.createElement(HubBenchmarkTable, {
            locale: loc,
            hubLabel: hubPayload.hub!.label,
            rows: hubPayload.items.slice(0, 8),
            dict: getDictionary(loc),
          })
        );
        assert.ok(tableHtml.includes("<table"));
        assert.ok(tableHtml.includes(`href="/${loc}/signal/`));
        assert.ok(tableHtml.includes(hubPayload.items[0].id));
        if (loc === "en") {
          assert.ok(tableHtml.includes("Benchmark Summary"));
          assert.equal(cjkRe.test(tableHtml), false);
        }
      }

      const boardSource = readFileSync(
        join(process.cwd(), "src/components/radar-board.tsx"),
        "utf8"
      );
      assert.ok(boardSource.includes("<HubBenchmarkTable"));
      assert.ok(boardSource.includes("/about"));
      assert.ok(boardSource.includes("/privacy"));
      assert.ok(boardSource.includes("/sitemap.xml"));
    });
  });

  describe("7. 4-Locale Trust & Compliance Pages (/[locale]/about & /[locale]/privacy)", () => {
    it("renders symmetric 4-locale About & Privacy pages, JSON-LD, OG PNGs, and zero CJK leaks in English", async () => {
      const cjkRe = /[\u4e00-\u9fff\u3040-\u30ff]/;
      assert.equal(generateAboutStaticParams().length, LOCALES.length);
      assert.equal(generatePrivacyStaticParams().length, LOCALES.length);

      assert.deepEqual(
        await generateAboutMetadata({
          params: Promise.resolve({ locale: "fr" }),
        }),
        {}
      );
      assert.deepEqual(
        await generatePrivacyMetadata({
          params: Promise.resolve({ locale: "fr" }),
        }),
        {}
      );

      await assert.rejects(
        () => AboutPage({ params: Promise.resolve({ locale: "fr" }) }),
        /NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/
      );
      await assert.rejects(
        () => PrivacyPage({ params: Promise.resolve({ locale: "fr" }) }),
        /NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/
      );

      for (const locale of LOCALES) {
        const aboutMeta = await generateAboutMetadata({
          params: Promise.resolve({ locale }),
        });
        assert.equal(
          aboutMeta.alternates?.canonical,
          `https://radar.aibuildon.com/${locale}/about`
        );
        const aboutLangs = aboutMeta.alternates?.languages as Record<
          string,
          string
        >;
        assert.equal(
          aboutLangs["x-default"],
          "https://radar.aibuildon.com/en/about"
        );

        const privacyMeta = await generatePrivacyMetadata({
          params: Promise.resolve({ locale }),
        });
        assert.equal(
          privacyMeta.alternates?.canonical,
          `https://radar.aibuildon.com/${locale}/privacy`
        );

        const aboutEl = await AboutPage({
          params: Promise.resolve({ locale }),
        });
        const aboutHtml = renderToStaticMarkup(aboutEl);
        assert.ok(aboutHtml.includes("TrustMRR"));
        assert.ok(aboutHtml.includes("Acquire.com"));
        assert.ok(aboutHtml.includes("6.3"));
        assert.ok(aboutHtml.includes("8.5"));
        assert.ok(aboutHtml.includes('"@type":"AboutPage"'));

        const privacyEl = await PrivacyPage({
          params: Promise.resolve({ locale }),
        });
        const privacyHtml = renderToStaticMarkup(privacyEl);
        assert.ok(privacyHtml.includes("afr-saved-items"));
        assert.ok(privacyHtml.includes("SHA-256"));
        assert.ok(privacyHtml.includes("RFC 8058"));

        if (locale === "en") {
          assert.equal(
            cjkRe.test(aboutHtml),
            false,
            "CJK leaked into English /en/about page"
          );
          assert.equal(
            cjkRe.test(privacyHtml),
            false,
            "CJK leaked into English /en/privacy page"
          );
        }
      }

      // Dynamic OG images for /og/en/about & /og/zh/privacy
      const aboutOg = await getDynamicOgImage(
        new NextRequest("https://radar.aibuildon.com/og/en/about"),
        { params: Promise.resolve({ slug: ["en", "about"] }) }
      );
      assert.equal(aboutOg.status, 200);
      assert.match(aboutOg.headers.get("content-type") ?? "", /image\/png/);

      const privacyOg = await getDynamicOgImage(
        new NextRequest("https://radar.aibuildon.com/og/zh/privacy"),
        { params: Promise.resolve({ slug: ["zh", "privacy"] }) }
      );
      assert.equal(privacyOg.status, 200);
      assert.match(privacyOg.headers.get("content-type") ?? "", /image\/png/);
    });
  });
});
