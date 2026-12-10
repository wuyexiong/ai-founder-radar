import "./helpers/env-guard";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { setD1ForTests } from "../src/db/d1";
import { LOCALES } from "../src/i18n/config";
import { getDictionary } from "../src/i18n/dictionaries";
import type { D1SignalWriteRecord } from "../src/lib/d1-write-helpers";
import {
  EDGE_TTL_30_DAYS,
  EDGE_VARIANT_CDN_CACHE_CONTROL,
  EDGE_VARIANT_CLIENT_CACHE_CONTROL,
  EDGE_VARIANT_VARY,
  setEdgeCacheForTests,
} from "../src/lib/edge-cache";
import { getLocalRawRecords } from "../src/lib/local-fallback-dataset";
import { collectDynamicRevalidatePaths } from "../src/lib/revalidate";
import {
  buildPublisherOrganization,
  buildSignalDetailJsonLd,
  buildSignalDetailMetadata,
  buildSignalFaqEntries,
} from "../src/lib/seo";
import {
  buildSignalFactSheet,
  computeSignalBenchmarkStats,
  extractSignalEntityName,
} from "../src/lib/signal-intel";
import {
  clearSignalsRepoMemoryCache,
  getAllAvailableDates,
  getRadarPayload,
  getSignalDetailPayload,
  HUB_DISPLAY_ITEMS_LIMIT,
  trimRadarPayloadForClient,
  trimSignalDetailPayloadForClient,
} from "../src/lib/signals-repo";
import {
  listSitemapShards,
  SIGNAL_SITEMAP_SHARD_SIZE,
} from "../src/lib/sitemaps";
import { resetOfflineTestGuard, withEnv } from "./helpers/env-guard";
import {
  createMemoryEdgeCache,
  createTestD1,
  createTestWorkerHarness,
} from "./helpers/mock-db";

const CJK_RE = /[\u4e00-\u9fff\u3040-\u30ff]/;

describe("SEO & GEO Lossless Upgrade Suite (Astro 6 + Hono + D1)", () => {
  beforeEach(() => {
    resetOfflineTestGuard();
    setD1ForTests(null);
    setEdgeCacheForTests(null);
    clearSignalsRepoMemoryCache();
  });

  afterEach(() => {
    setD1ForTests(null);
    setEdgeCacheForTests(null);
    clearSignalsRepoMemoryCache();
    resetOfflineTestGuard();
  });

  describe("1. AI Crawler Rules, 4-Locale llms.txt / llms-full.txt & Markdown Twins (.md)", () => {
    it("declares explicit AI search crawler rules in public/robots.txt and serves symmetric 4-locale llms endpoints with zero EN CJK leaks", async () => {
      const worker = createTestWorkerHarness();
      const robotsRes = await worker.fetch("/robots.txt");
      const robotsTxt = await robotsRes.text();

      for (const bot of [
        "OAI-SearchBot",
        "ChatGPT-User",
        "PerplexityBot",
        "Claude-SearchBot",
        "Google-Extended",
      ]) {
        assert.ok(
          robotsTxt.includes(`User-agent: ${bot}`),
          `Missing explicit rule for ${bot}`
        );
      }

      for (const locale of LOCALES) {
        const idxRes = await worker.fetch(`/${locale}/llms.txt`);
        assert.equal(idxRes.status, 200);
        const idxText = await idxRes.text();
        assert.ok(idxText.includes(`/${locale}/llms-full.txt`));
        assert.ok(idxText.includes(`/${locale}/feed.xml`));
        assert.ok(idxText.includes(".md"));

        const fullRes = await worker.fetch(`/${locale}/llms-full.txt`);
        assert.equal(fullRes.status, 200);
        const fullText = await fullRes.text();
        assert.ok(
          fullText.includes(`https://radar.aibuildon.com/${locale}/signal/`)
        );
        assert.ok(fullText.includes(".md"));
        assert.equal(fullText.includes("#sig-"), false);

        if (locale === "en") {
          assert.equal(
            CJK_RE.test(idxText),
            false,
            "CJK leaked into /en/llms.txt"
          );
          assert.equal(
            CJK_RE.test(fullText),
            false,
            "CJK leaked into /en/llms-full.txt"
          );
        }
      }

      assert.equal((await worker.fetch("/fr/llms.txt")).status, 404);
      assert.equal((await worker.fetch("/fr/llms-full.txt")).status, 404);
    });

    it("serves Markdown Twins via /[locale]/signal/[slug].md (30d public) and Accept: text/markdown (?__afr_rep=md internal 30d + external no-store)", async () => {
      const testD1 = createTestD1();
      await testD1.seedSignals(
        getLocalRawRecords().map((r) => ({
          ...r,
          sourceUrl: `${r.sourceUrl}#${r.id}`,
        }))
      );
      setD1ForTests(testD1.executor);

      const memCache = createMemoryEdgeCache();
      setEdgeCacheForTests(memCache);
      const worker = createTestWorkerHarness();

      const enPayload = (await getSignalDetailPayload("en", "sig-20261123-02"))!;
      const canonicalSlug = enPayload.item.slug!;

      // 1) Explicit .md URL -> 30d public CDN cache
      const explicitMd = await worker.fetch(
        `/en/signal/${canonicalSlug}.md`
      );
      assert.equal(explicitMd.status, 200);
      assert.match(
        explicitMd.headers.get("content-type") ?? "",
        /text\/markdown/
      );
      assert.equal(explicitMd.headers.get("cache-control"), EDGE_TTL_30_DAYS);
      assert.equal(
        explicitMd.headers.get("cdn-cache-control"),
        EDGE_TTL_30_DAYS
      );

      // 2) Accept: text/markdown negotiation on HTML URL -> internal ?__afr_rep=md 30d cache + external private, no-cache & CDN no-store!
      const negotiatedMiss = await worker.fetch(
        `/zh/signal/${canonicalSlug}`,
        { headers: { accept: "text/markdown, text/plain;q=0.9" } }
      );
      assert.equal(negotiatedMiss.status, 200);
      assert.equal(
        negotiatedMiss.headers.get("x-radar-edge-cache"),
        "MISS"
      );
      assert.equal(
        negotiatedMiss.headers.get("cache-control"),
        EDGE_VARIANT_CLIENT_CACHE_CONTROL
      );
      assert.equal(
        negotiatedMiss.headers.get("cdn-cache-control"),
        EDGE_VARIANT_CDN_CACHE_CONTROL
      );
      assert.equal(negotiatedMiss.headers.get("vary"), EDGE_VARIANT_VARY);
      assert.ok(
        memCache.keys().some((k) => k.includes("__afr_rep=md")),
        "Internal caches.default key must isolate Markdown variant via __afr_rep=md"
      );

      // Repeat Accept: text/markdown hits caches.default HIT while keeping CDN-Cache-Control: no-store
      const negotiatedHit = await worker.fetch(
        `/zh/signal/${canonicalSlug}`,
        { headers: { accept: "text/markdown" } }
      );
      assert.equal(negotiatedHit.headers.get("x-radar-edge-cache"), "HIT");
      assert.equal(
        negotiatedHit.headers.get("cdn-cache-control"),
        "no-store"
      );

      // Normal browser Accept: text/html does NOT receive Markdown from caches.default!
      const browserHtml = await worker.fetch(`/zh/signal/${canonicalSlug}`, {
        headers: { accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
      });
      assert.match(
        browserHtml.headers.get("content-type") ?? "",
        /text\/html/
      );

      // Unprefixed /signal/<slug>.md redirects 307 to preferred locale .md
      const unprefixedMdRes = await worker.fetch(
        `/signal/${canonicalSlug}.md`,
        { headers: { "accept-language": "ja,en;q=0.8" } }
      );
      assert.equal(unprefixedMdRes.status, 307);
      assert.equal(
        unprefixedMdRes.headers.get("location"),
        `https://radar.aibuildon.com/ja/signal/${canonicalSlug}.md`
      );

      // Direct /md/:locale/signal/:slug across all 4 locales
      for (const locale of LOCALES) {
        const res = await worker.fetch(`/md/${locale}/signal/${canonicalSlug}`);
        assert.equal(res.status, 200);
        assert.match(res.headers.get("content-type") ?? "", /text\/markdown/);
        assert.equal(res.headers.get("x-robots-tag"), "noindex");
        assert.equal(
          res.headers.get("link"),
          `<https://radar.aibuildon.com/${locale}/signal/${canonicalSlug}>; rel="canonical"`
        );
        const mdText = await res.text();
        assert.ok(mdText.startsWith("# ["));
        assert.ok(mdText.includes("| :--- | :--- |"));
        if (locale === "en") {
          assert.equal(
            CJK_RE.test(mdText),
            false,
            "English Markdown Twin must contain zero CJK characters"
          );
        }
      }

      const meta = buildSignalDetailMetadata({
        locale: "en",
        item: enPayload.item,
      });
      assert.equal(
        meta.alternates.types["text/markdown"],
        `https://radar.aibuildon.com/en/signal/${canonicalSlug}.md`
      );

      for (const badPath of [
        "/md/en",
        `/md/fr/signal/${canonicalSlug}`,
        "/md/en/signal/not-a-valid-id",
        "/md/en/signal/sig-missing-999999",
      ]) {
        assert.equal((await worker.fetch(badPath)).status, 404);
      }
    });
  });

  describe("2. Sharded Sitemap Index (/sitemap.xml & /sitemaps/[shard].xml) via D1 Covering Index", () => {
    it("automatically shards >2,000 signals across signals-0.xml..signals-2.xml and rejects out-of-bounds shards", async () => {
      const worker = createTestWorkerHarness();

      for (const invalidShard of ["core.txt", "unknown.xml", "signals-99.xml"]) {
        assert.equal(
          (await worker.fetch(`/sitemaps/${invalidShard}`)).status,
          404
        );
      }

      const testD1 = createTestD1();
      const totalMockSignals = SIGNAL_SITEMAP_SHARD_SIZE * 2 + 150;
      const records: D1SignalWriteRecord[] = Array.from(
        { length: totalMockSignals },
        (_, idx) => ({
          id: `sig-scale-${idx}`,
          dateKey: "2026-11-24",
          titleZh: `规模信号 ${idx}`,
          titleOrig: `Scale SaaS Tool ${idx}`,
          category: "revenue",
          whatItIs: "Workflow automation",
          businessSignal: "$8k MRR",
          indieTakeaway: "Niche wedge",
          metricsBadge: "$8k MRR",
          metricType: "revenue",
          tags: ["#MicroSaaS"],
          score: 8.2,
          isTopPick: false,
          sourcePlatform: "trustmrr",
          sourceSublabel: "TrustMRR 实名榜",
          sourceUrl: `https://trustmrr.com/startup/scale-${idx}`,
          publishedAt: "2026-11-24T02:00:00Z",
        })
      );
      await testD1.seedSignals(records);
      setD1ForTests(testD1.executor);

      const shards = await listSitemapShards();
      const shardNames = shards.map((s) => s.filename);
      assert.ok(shardNames.includes("signals-0.xml"));
      assert.ok(shardNames.includes("signals-1.xml"));
      assert.ok(shardNames.includes("signals-2.xml"));
      assert.equal(shardNames.includes("signals-3.xml"), false);

      const indexXml = await (await worker.fetch("/sitemap.xml")).text();
      assert.ok(indexXml.includes("/sitemaps/signals-2.xml"));

      const page2Res = await worker.fetch("/sitemaps/signals-2.xml");
      assert.equal(page2Res.status, 200);
      const page2Xml = await page2Res.text();
      const locMatches = page2Xml.match(/<loc>/g) ?? [];
      assert.equal(locMatches.length, 150 * LOCALES.length);

      const revalPaths = collectDynamicRevalidatePaths(
        "2026-11-24",
        "2026-11-23",
        { signalShardCount: 3 }
      );
      // Wave 2 staticized sitemaps/llms/feeds into Workers Static Assets; dynamic purge focuses solely on daily archives
      assert.equal(revalPaths.includes("/sitemaps/core.xml"), false);
      assert.equal(revalPaths.includes("/sitemaps/signals-2.xml"), false);
      assert.equal(revalPaths.includes("/zh/llms-full.txt"), false);
      assert.equal(revalPaths.includes("/en/llms.txt"), false);
      assert.ok(revalPaths.includes("/en/daily/2026-11-24"));
      assert.ok(revalPaths.includes("/zh/daily/2026-11-23"));
    });
  });

  describe("3. Signal Detail Information Gain, Non-Duplicative FAQ & Entity Graph JSON-LD", () => {
    it("eliminates verbatim FAQ duplication, extracts clean entity names, computes corpus percentiles, and builds Organization + SoftwareApplication JSON-LD", async () => {
      await withEnv({ PUBLIC_X_HANDLE: "aifounderradar" }, async () => {
        const org = buildPublisherOrganization("https://radar.aibuildon.com");
        assert.equal(org["@type"], "Organization");
        assert.ok(org.sameAs.includes("https://x.com/aifounderradar"));
      });

      for (const locale of LOCALES) {
        const payload = (await getSignalDetailPayload(
          locale,
          "sig-20261123-02"
        ))!;
        assert.ok(payload.benchmark.corpusSize >= 10);
        assert.ok(payload.benchmark.peerCount >= 1);
        assert.ok(
          payload.benchmark.topPercentile >= 1 &&
            payload.benchmark.topPercentile <= 99
        );

        const entityName = extractSignalEntityName(payload.item, locale);
        assert.equal(entityName, "SnapInvoice");

        const factSheet = buildSignalFactSheet({
          locale,
          item: payload.item,
          benchmark: payload.benchmark,
        });
        assert.equal(factSheet.length, 6);
        assert.equal(factSheet[0]!.value, "SnapInvoice");

        const faqs = buildSignalFaqEntries(
          locale,
          payload.item,
          payload.benchmark
        );
        assert.equal(faqs.length, 3);
        for (const faq of faqs) {
          assert.ok(faq.question.includes("SnapInvoice"));
          assert.notEqual(faq.answer.trim(), payload.item.whatItIs.trim());
          assert.notEqual(
            faq.answer.trim(),
            payload.item.businessSignal.trim()
          );
          assert.notEqual(faq.answer.trim(), payload.item.indieTakeaway.trim());
        }

        const jsonLd = buildSignalDetailJsonLd({
          locale,
          item: payload.item,
          benchmark: payload.benchmark,
        });
        const articleNode = jsonLd["@graph"][2] as {
          image: string;
          author: { "@id": string };
          about?: { "@type": string; name: string; url?: string };
        };
        assert.ok(
          articleNode.image.startsWith("https://radar.aibuildon.com/og-card-") &&
            articleNode.image.endsWith(".png")
        );
        assert.equal(articleNode.about?.["@type"], "SoftwareApplication");
        assert.equal(articleNode.about?.name, "SnapInvoice");
        assert.equal(articleNode.about?.url, "https://snapinvoice.app/");
      }

      const signalAstro = readFileSync(
        resolve(process.cwd(), "src/pages/[locale]/signal/[id].astro"),
        "utf8"
      );
      assert.ok(signalAstro.includes('id="fact-sheet"'));
      assert.ok(signalAstro.includes('id="faq"'));
      assert.ok(signalAstro.includes("prerender = false"));

      const fallbackFaqs = buildEnrichedFallbackCheck();
      assert.equal(CJK_RE.test(JSON.stringify(fallbackFaqs)), false);
    });
  });

  describe("4. Homepage Cross-Day Revenue Leaders & Astro/Payload Trimming Guardrails", () => {
    it("populates cross-day weeklyRevenueLeaders on home payload (omitted on archive payload) with zero EN CJK leaks", async () => {
      const dates = await getAllAvailableDates();
      for (const locale of LOCALES) {
        const homePayload = await getRadarPayload(locale);
        assert.ok(
          homePayload.weeklyRevenueLeaders &&
            homePayload.weeklyRevenueLeaders.length >= 1
        );
        assert.ok(
          homePayload.weeklyRevenueLeaders.some(
            (r) => r.dateKey !== homePayload.activeDate
          )
        );
        if (locale === "en") {
          const dict = getDictionary("en");
          assert.equal(
            CJK_RE.test(
              `${dict.sidebar.weeklyRevenueTitle} ${dict.filters.moreTodayHeading(5)} ${dict.signalDetail.factSheetHeading}`
            ),
            false
          );
          for (const leader of homePayload.weeklyRevenueLeaders) {
            assert.equal(
              CJK_RE.test(
                `${leader.title} ${leader.whatItIs} ${leader.businessSignal} ${leader.indieTakeaway} ${leader.metricsBadge} ${leader.sourceSublabel} ${leader.tags.join(" ")}`
              ),
              false
            );
          }
        }

        const archivePayload = await getRadarPayload(locale, dates[0], true);
        assert.equal(archivePayload.weeklyRevenueLeaders, undefined);
      }
    });

    it("enforces Astro 6 + Cloudflare passthrough config, composite D1 indexes, and strips translations in client payload trimmers", async () => {
      const pkg = JSON.parse(
        readFileSync(resolve(process.cwd(), "package.json"), "utf8")
      ) as { scripts?: Record<string, string> };
      assert.ok(pkg.scripts?.dev?.includes("astro dev"));
      assert.ok(pkg.scripts?.build?.includes("astro build"));
      assert.ok(pkg.scripts?.build?.includes("test ! -d dist/client/server"));

      const astroConfig = readFileSync(
        resolve(process.cwd(), "astro.config.mjs"),
        "utf8"
      );
      assert.ok(astroConfig.includes("sessionDrivers.memory()"));
      assert.ok(astroConfig.includes('imageService: "passthrough"'));
      assert.ok(astroConfig.includes('trailingSlash: "never"'));
      assert.ok(astroConfig.includes('format: "file"'));

      const schemaSource = readFileSync(
        resolve(process.cwd(), "migrations/0001_init.sql"),
        "utf8"
      );
      assert.ok(schemaSource.includes("signal_items_date_score_idx"));
      assert.ok(schemaSource.includes("signal_items_indexable_covering_idx"));

      assert.ok(HUB_DISPLAY_ITEMS_LIMIT <= 80);

      const enHomePayload = await getRadarPayload("en");
      const trimmedHome = trimRadarPayloadForClient(enHomePayload);
      assert.equal(trimmedHome.tools, undefined);
      for (const it of trimmedHome.items) {
        assert.equal(it.titleZh, undefined);
        assert.equal("titleZh" in it, false);
        assert.equal(
          it.translations,
          undefined,
          "trimRadarPayloadForClient must strip 4-locale translations to prevent EN CJK leaks and HTML bloat"
        );
      }

      const enDetail = await getSignalDetailPayload(
        "en",
        enHomePayload.items[0]!.id
      );
      assert.ok(enDetail);
      const trimmedDetail = trimSignalDetailPayloadForClient(enDetail);
      assert.equal(trimmedDetail.tools, undefined);
      assert.equal(trimmedDetail.item.translations, undefined);
      assert.ok(trimmedDetail.relatedItems.length <= 4);

      const worker = createTestWorkerHarness();
      const badOg = await worker.fetch("/og/en/topic/not-a-real-topic");
      assert.equal(badOg.status, 404);
    });
  });
});

function buildEnrichedFallbackCheck() {
  const dummyStats = computeSignalBenchmarkStats(
    {
      id: "sig-cjk-guard",
      score: 8.0,
      category: "pain_point",
      metricType: "pain",
      topics: ["shopify"],
    },
    [
      {
        id: "sig-cjk-guard",
        score: 8.0,
        category: "pain_point",
        metricType: "pain",
        topics: ["shopify"],
      },
    ]
  );
  return buildSignalFaqEntries(
    "en",
    {
      id: "sig-cjk-guard",
      dateKey: "2026-11-24",
      title: "中文未翻译标题",
      titleZh: "中文未翻译标题",
      titleOrig: "",
      category: "pain_point",
      whatItIs: "中文描述",
      businessSignal: "中文商业信号",
      indieTakeaway: "中文抄作业",
      metricsBadge: "💬 12 痛点",
      metricType: "pain",
      tags: ["#Shopify"],
      topics: ["shopify"],
      score: 8.0,
      isTopPick: false,
      sourcePlatform: "reddit",
      sourceSublabel: "r/shopify",
      sourceUrl: "https://www.reddit.com/r/shopify/comments/abc",
      publishedAt: "2026-11-24T00:00:00.000Z",
    },
    dummyStats
  );
}
