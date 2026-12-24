import "./helpers/env-guard";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  DEFAULT_D1_DATABASE_ID,
  hasD1Configured,
  resolveD1Executor,
  setD1ForTests,
} from "../src/db/d1";
import { HREFLANG_MAP, LOCALE_COOKIE, LOCALES } from "../src/i18n/config";
import {
  buildHubJsonLd,
  buildHubMetadata,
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
  clearSignalsRepoMemoryCache,
  getAllAvailableDates,
  getIndexableSignalEntries,
  getRadarPayload,
  getSeoHubIndex,
  getSourceHubPayload,
  getTopicHubPayload,
} from "../src/lib/signals-repo";
import { buildAllSitemapEntries, listSitemapShards } from "../src/lib/sitemaps";
import {
  CLEARED_ENV_KEYS,
  resetOfflineTestGuard,
  withEnv,
} from "./helpers/env-guard";
import { createTestWorkerHarness } from "./helpers/mock-db";

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx|json|mjs|astro)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

describe("SEO Metadata, Sitemap/Robots, Hono Worker Routing & D1 Config Guardrails", () => {
  beforeEach(() => {
    resetOfflineTestGuard();
    setD1ForTests(null);
    clearSignalsRepoMemoryCache();
  });

  afterEach(() => {
    setD1ForTests(null);
    clearSignalsRepoMemoryCache();
    resetOfflineTestGuard();
  });

  describe("1. SEO Metadata & JSON-LD (seo.ts & localized pages)", () => {
    it("generates complete canonical, hreflang (with x-default), OG/Twitter tags, and sanitizes javascript: URLs in ItemList JSON-LD across all 4 locales", async () => {
      const dates = await getAllAvailableDates();
      const sampleDate = dates[0]!;

      await withEnv(
        { PUBLIC_GOOGLE_SITE_VERIFICATION: "gsc_verify_token_123" },
        async () => {
          for (const locale of LOCALES) {
            const payload = await getRadarPayload(locale, sampleDate);

            const homeMeta = buildRadarMetadata({
              locale,
              dateKey: sampleDate,
              isArchiveRoute: false,
              overview: payload.overview,
              items: payload.items,
            });
            assert.equal(
              homeMeta.alternates.canonical,
              `https://radar.aibuildon.com/${locale}`
            );
            for (const loc of LOCALES) {
              assert.equal(
                homeMeta.alternates.languages[HREFLANG_MAP[loc]],
                `https://radar.aibuildon.com/${loc}`
              );
            }
            assert.equal(
              homeMeta.alternates.languages["x-default"],
              "https://radar.aibuildon.com/en"
            );
            assert.equal(
              homeMeta.openGraph.url,
              `https://radar.aibuildon.com/${locale}`
            );
            assert.equal(homeMeta.twitter.card, "summary_large_image");
            assert.equal(
              homeMeta.verification?.google,
              "gsc_verify_token_123"
            );

            const archiveMeta = buildRadarMetadata({
              locale,
              dateKey: sampleDate,
              isArchiveRoute: true,
              overview: payload.overview,
              items: payload.items,
            });
            assert.equal(
              archiveMeta.alternates.canonical,
              `https://radar.aibuildon.com/${locale}/daily/${sampleDate}`
            );
            assert.equal(
              archiveMeta.alternates.languages["x-default"],
              `https://radar.aibuildon.com/en/daily/${sampleDate}`
            );

            const itemsWithEvilUrl = [
              {
                ...payload.items[0]!,
                sourceUrl: "javascript:alert(document.cookie)",
              },
              {
                ...payload.items[1]!,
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
            assert.equal(
              collectionNode.mainEntity.itemListElement[0]!.position,
              1
            );
            assert.ok(
              collectionNode.mainEntity.itemListElement[0]!.url.startsWith(
                `https://radar.aibuildon.com/${locale}/signal/`
              ) &&
                collectionNode.mainEntity.itemListElement[0]!.url.endsWith(
                  payload.items[0]!.id
                )
            );
            assert.equal(
              collectionNode.mainEntity.itemListElement[1]!.url,
              `https://radar.aibuildon.com/${locale}/daily/${sampleDate}`
            );
            assert.equal(
              JSON.stringify(jsonLd).includes("javascript:"),
              false
            );
          }
        }
      );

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

  describe("2. Static robots.txt / Sharded Sitemaps / Manifest & Legacy Domain Hygiene", () => {
    it("verifies Disallow: /api/, full symmetric Sitemap entries across locales & dates, valid Manifest, and zero indieradar.dev remnants", async () => {
      const worker = createTestWorkerHarness();

      const robotsRes = await worker.fetch("/robots.txt");
      assert.equal(robotsRes.status, 200);
      const robotsTxt = await robotsRes.text();
      assert.ok(robotsTxt.includes("Disallow: /api/"));
      assert.ok(
        robotsTxt.includes("Sitemap: https://radar.aibuildon.com/sitemap.xml")
      );

      const indexRes = await worker.fetch("/sitemap.xml");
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
        const shardRes = await worker.fetch(`/sitemaps/${s.filename}`);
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
            3 +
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
      assert.ok(
        mapEntries.some(
          (e) =>
            e.url === "https://radar.aibuildon.com/en/topic/chrome-extension"
        )
      );
      assert.equal(
        mapEntries.some((e) => e.url.endsWith("/source/acquire")),
        false
      );

      for (const entry of mapEntries) {
        assert.ok(entry.url.startsWith("https://radar.aibuildon.com/"));
        assert.equal(entry.url.includes("indieradar.dev"), false);
        const langs = entry.alternates?.languages as Record<string, string>;
        assert.ok(langs.en);
        assert.ok(langs["zh-CN"]);
        assert.ok(langs["zh-TW"]);
        assert.ok(langs.ja);
        assert.ok(langs["x-default"]?.startsWith("https://radar.aibuildon.com/en"));
      }

      const manifestRes = await worker.fetch("/manifest.webmanifest");
      assert.equal(manifestRes.status, 200);
      const webManifest = (await manifestRes.json()) as {
        name: string;
        start_url: string;
        icons: unknown[];
      };
      assert.equal(webManifest.name, "AI Founder Radar");
      assert.equal(webManifest.start_url, "/");
      assert.ok(webManifest.icons.length >= 2);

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

  describe("3. Hono Worker Full Routing Matrix (gateway.ts)", () => {
    it("root / prioritizes Cookie over Accept-Language with 307 + Vary: Accept-Language, Cookie", async () => {
      const worker = createTestWorkerHarness();
      const res = await worker.fetch("/", {
        headers: {
          "accept-language": "ja,en;q=0.9",
          cookie: `${LOCALE_COOKIE}=zh-TW`,
        },
      });
      assert.equal(res.status, 307);
      assert.equal(
        res.headers.get("location"),
        "https://radar.aibuildon.com/zh-TW"
      );
      assert.equal(res.headers.get("vary"), "Accept-Language, Cookie");
    });

    it("redirects legacy /?date=2026-11-23 to 307 /<locale>/daily/2026-11-23", async () => {
      const worker = createTestWorkerHarness();
      const res = await worker.fetch("/?date=2026-11-23", {
        headers: { "accept-language": "zh-CN,zh;q=0.9" },
      });
      assert.equal(res.status, 307);
      assert.equal(
        res.headers.get("location"),
        "https://radar.aibuildon.com/zh/daily/2026-11-23"
      );
    });

    it("redirects unprefixed /daily, /topic, /source, /signal, /about, and /privacy to 307 /<locale>/...", async () => {
      const worker = createTestWorkerHarness();

      const cases: Array<[string, string, string]> = [
        ["/daily/2026-11-23", "ja-JP,ja;q=0.9", "https://radar.aibuildon.com/ja/daily/2026-11-23"],
        ["/topic/chrome-extension", "zh-CN,zh;q=0.9", "https://radar.aibuildon.com/zh/topic/chrome-extension"],
        ["/source/trustmrr", "en-US,en;q=0.9", "https://radar.aibuildon.com/en/source/trustmrr"],
        ["/signal/sig-20261123-01", "zh-CN,zh;q=0.9", "https://radar.aibuildon.com/zh/signal/sig-20261123-01"],
        ["/about", "ja-JP,ja;q=0.9", "https://radar.aibuildon.com/ja/about"],
        ["/privacy", "zh-TW,zh;q=0.9", "https://radar.aibuildon.com/zh-TW/privacy"],
      ];

      for (const [path, acceptLang, expectedLoc] of cases) {
        const res = await worker.fetch(path, {
          headers: { "accept-language": acceptLang },
        });
        assert.equal(res.status, 307);
        assert.equal(res.headers.get("location"), expectedLoc);
        assert.equal(res.headers.get("vary"), "Accept-Language, Cookie");
      }
    });

    it("permanently redirects /zh?date=2026-11-23 to 308 /zh/daily/2026-11-23 and ignores implausible future dates", async () => {
      const worker = createTestWorkerHarness();
      const res = await worker.fetch("/zh?date=2026-11-23");
      assert.equal(res.status, 308);
      assert.equal(res.headers.get("location"), "/zh/daily/2026-11-23");

      const rootFuture = await worker.fetch("/?date=2099-01-01", {
        headers: { "accept-language": "en-US" },
      });
      assert.equal(rootFuture.status, 307);
      assert.equal(
        rootFuture.headers.get("location"),
        "https://radar.aibuildon.com/en?date=2099-01-01".replace(
          "?date=2099-01-01",
          ""
        )
      );

      const zhFuture = await worker.fetch("/zh?date=2099-01-01");
      assert.equal(zhFuture.status, 200);
      assert.equal(zhFuture.headers.get("location"), null);
    });

    it("returns 60s short-TTL 404 on expired /_astro/* chunks and genuine 404 + noindex on empty Hubs falling through Static Assets", async () => {
      const worker = createTestWorkerHarness({ isDev: false });

      const expiredChunk = await worker.fetch("/_astro/BoardFilterIsland.deadbeef.js");
      assert.equal(expiredChunk.status, 404);
      assert.equal(
        expiredChunk.headers.get("cache-control"),
        "public, max-age=60, s-maxage=60"
      );
      assert.equal(expiredChunk.headers.get("x-robots-tag"), "noindex");

      // Empty Hubs that were not prerendered into Static Assets fall through to Worker -> genuine 404 + noindex!
      const emptyTopic = await worker.fetch("/en/topic/ai-agents");
      assert.equal(emptyTopic.status, 404);
      assert.equal(emptyTopic.headers.get("x-robots-tag"), "noindex");

      const emptySource = await worker.fetch("/en/source/acquire");
      assert.equal(emptySource.status, 404);
      assert.equal(emptySource.headers.get("x-robots-tag"), "noindex");
    });
  });

  describe("4. Cloudflare D1 Executor Configuration (src/db/d1.ts)", () => {
    it("prioritizes Worker env.DB binding, falls back to HTTP API when account+token are set, and stays null offline", async () => {
      assert.equal(DEFAULT_D1_DATABASE_ID, "ebf9e609-9116-4e61-be95-a32a9d6af910");
      assert.equal(hasD1Configured(), false);
      assert.equal(resolveD1Executor(), null);

      const fakeBinding = {
        prepare: () => ({
          bind: function () {
            return this;
          },
          all: async () => ({ results: [], success: true }),
          first: async () => null,
          run: async () => ({ results: [], success: true }),
        }),
        batch: async () => [],
      };
      assert.equal(hasD1Configured({ DB: fakeBinding }), true);
      assert.equal(resolveD1Executor({ DB: fakeBinding })?.mode, "binding");

      await withEnv(
        {
          CLOUDFLARE_ACCOUNT_ID: "238dbbf1e3946efec971fbe589d03498",
          CLOUDFLARE_API_TOKEN: "cf_test_token_123",
        },
        () => {
          assert.equal(hasD1Configured(), true);
          assert.equal(resolveD1Executor()?.mode, "http");
        }
      );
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

    it("ci.yml enforces least-privilege permissions, pinned Action SHAs, zero Secrets, paths-ignore, and offline build", () => {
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
      assert.equal(
        ciYml.includes("DATABASE_URL"),
        false,
        "CI workflow must not carry retired PostgreSQL DATABASE_URL references"
      );
      assert.ok(ciYml.includes("npm run test:e2e"));
      assert.ok(ciYml.includes("paths-ignore:"));
      assert.ok(ciYml.includes("npm run typecheck"));
      assert.ok(ciYml.includes("npm run test:coverage"));
      assert.ok(ciYml.includes("npm run build"));
    });
  });

  describe("6. Programmatic SEO Topic & Source Hubs (/topic/[tag] & /source/[platform])", () => {
    it("maintains symmetric cross-locale topic classification, zero CJK leaks in EN copy, cross-day aggregation, and HubBenchmarkTable.astro", async () => {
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

      const redditHub = await getSourceHubPayload("en", "reddit");
      const distinctDates = new Set(redditHub.items.map((i) => i.dateKey));
      assert.ok(distinctDates.size >= 2);

      const topicMeta = buildHubMetadata({
        locale: "en",
        kind: "topic",
        slug: "chrome-extension",
        seoTitle: enChrome.hub!.seoTitle,
        h1: enChrome.hub!.h1,
        description: enChrome.hub!.description,
        breadcrumbLabel: enChrome.hub!.label,
        latestDateKey: enChrome.hub!.latestDateKey,
        items: enChrome.items,
      });
      assert.equal(
        topicMeta.alternates.canonical,
        "https://radar.aibuildon.com/en/topic/chrome-extension"
      );
      assert.deepEqual(topicMeta.robots, { index: true, follow: true });

      const zhTopicMeta = buildHubMetadata({
        locale: "zh",
        kind: "topic",
        slug: "chrome-extension",
        seoTitle: zhChrome.hub!.seoTitle,
        h1: zhChrome.hub!.h1,
        description: zhChrome.hub!.description,
        breadcrumbLabel: zhChrome.hub!.label,
        latestDateKey: zhChrome.hub!.latestDateKey,
        items: zhChrome.items,
      });
      assert.ok(zhTopicMeta.description.includes("累计收录"));
      assert.equal(
        zhTopicMeta.description.includes("signals — Latest:"),
        false
      );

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
            ...zhChrome.items[0]!,
            sourceUrl: "javascript:alert(1)",
          },
        ],
      });
      assert.equal(hubLd["@graph"].length, 4);
      assert.equal(hubLd["@graph"][1]["@type"], "BreadcrumbList");
      assert.equal(hubLd["@graph"][2]["@type"], "CollectionPage");
      assert.equal(hubLd["@graph"][3]["@type"], "FAQPage");
      assert.equal(JSON.stringify(hubLd).includes("javascript:"), false);

      const benchmarkAstro = readFileSync(
        resolve(process.cwd(), "src/components/astro/HubBenchmarkTable.astro"),
        "utf8"
      );
      assert.ok(benchmarkAstro.includes("<table"));
      assert.ok(benchmarkAstro.includes("/signal/"));
    });
  });
});
