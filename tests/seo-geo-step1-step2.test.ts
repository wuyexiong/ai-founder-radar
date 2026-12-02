import "./helpers/env-guard";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import nextConfig from "../next.config";
import AboutDocLoading from "../src/app/(localized)/[locale]/about/loading";
import LocalizedRadarLoading from "../src/app/(localized)/[locale]/loading";
import PrivacyDocLoading from "../src/app/(localized)/[locale]/privacy/loading";
import SignalDetailLoading from "../src/app/(localized)/[locale]/signal/[id]/loading";
import { register as registerInstrumentation } from "../src/instrumentation";
import {
  GET as getLocalizedLlmsFullTxt,
  generateStaticParams as generateLocalizedLlmsFullParams,
} from "../src/app/(localized)/[locale]/llms-full.txt/route";
import {
  GET as getLocalizedLlmsTxt,
  generateStaticParams as generateLocalizedLlmsParams,
} from "../src/app/(localized)/[locale]/llms.txt/route";
import { GET as getSignalMarkdownTwin } from "../src/app/md/[...slug]/route";
import { GET as getDynamicOgImage } from "../src/app/og/[...slug]/route";
import robots, { AI_SEARCH_USER_AGENTS } from "../src/app/robots";
import { GET as getSitemapIndex } from "../src/app/sitemap.xml/route";
import {
  GET as getSitemapShard,
  generateStaticParams as generateSitemapShardParams,
} from "../src/app/sitemaps/[shard]/route";
import { SignalDetailView } from "../src/components/signal-detail-view";
import { setDbForTests } from "../src/db";
import type { signalItems } from "../src/db/schema";
import { LOCALES } from "../src/i18n/config";
import { getDictionary } from "../src/i18n/dictionaries";
import { collectRevalidatePaths } from "../src/lib/revalidate";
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
  CORPUS_CACHE_REVALIDATE_SECONDS,
  getAllAvailableDates,
  getRadarPayload,
  getSignalDetailPayload,
  HUB_DISPLAY_ITEMS_LIMIT,
  STATIC_PREBUILD_SIGNALS_LIMIT,
  trimRadarPayloadForClient,
  trimSignalDetailPayloadForClient,
  warmRadarCorpusOnStartup,
} from "../src/lib/signals-repo";
import {
  listSitemapShards,
  SIGNAL_SITEMAP_SHARD_SIZE,
} from "../src/lib/sitemaps";
import { middleware } from "../src/middleware";
import { resetOfflineTestGuard, withEnv } from "./helpers/env-guard";

type SignalDbRow = typeof signalItems.$inferSelect;

const CJK_RE = /[\u4e00-\u9fff\u3040-\u30ff]/;

describe("SEO & GEO Step 1 + Step 2 Lossless Upgrade Suite", () => {
  beforeEach(() => {
    resetOfflineTestGuard();
    setDbForTests(null);
    clearSignalsRepoMemoryCache();
  });

  afterEach(() => {
    setDbForTests(null);
    clearSignalsRepoMemoryCache();
    resetOfflineTestGuard();
  });

  describe("1. AI Crawler Rules, 4-Locale llms.txt / llms-full.txt & Markdown Twins (.md)", () => {
    it("declares explicit AI search crawler rules in robots.ts and serves symmetric 4-locale llms endpoints with zero EN CJK leaks", async () => {
      const cfg = robots();
      const rules = Array.isArray(cfg.rules) ? cfg.rules : [cfg.rules];
      const agents = new Set(rules.map((r) => r.userAgent));
      for (const bot of [
        "OAI-SearchBot",
        "ChatGPT-User",
        "PerplexityBot",
        "Claude-SearchBot",
        "Google-Extended",
      ]) {
        assert.ok(agents.has(bot), `Missing explicit rule for ${bot}`);
      }
      assert.equal(AI_SEARCH_USER_AGENTS.length >= 10, true);

      assert.equal(generateLocalizedLlmsParams().length, LOCALES.length);
      assert.equal(generateLocalizedLlmsFullParams().length, LOCALES.length);

      for (const locale of LOCALES) {
        const idxRes = await getLocalizedLlmsTxt(
          new Request(`https://radar.aibuildon.com/${locale}/llms.txt`),
          { params: Promise.resolve({ locale }) }
        );
        assert.equal(idxRes.status, 200);
        const idxText = await idxRes.text();
        assert.ok(idxText.includes(`/${locale}/llms-full.txt`));
        assert.ok(idxText.includes(`/${locale}/feed.xml`));
        assert.ok(idxText.includes(".md"));

        const fullRes = await getLocalizedLlmsFullTxt(
          new Request(`https://radar.aibuildon.com/${locale}/llms-full.txt`),
          { params: Promise.resolve({ locale }) }
        );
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

      // Invalid locale returns 404
      const badIdx = await getLocalizedLlmsTxt(
        new Request("https://radar.aibuildon.com/fr/llms.txt"),
        { params: Promise.resolve({ locale: "fr" }) }
      );
      assert.equal(badIdx.status, 404);

      const badFull = await getLocalizedLlmsFullTxt(
        new Request("https://radar.aibuildon.com/fr/llms-full.txt"),
        { params: Promise.resolve({ locale: "fr" }) }
      );
      assert.equal(badFull.status, 404);
    });

    it("serves clean Markdown Twins via /[locale]/signal/[slug].md and Accept: text/markdown negotiation with canonical Link header", async () => {
      const enPayload = (await getSignalDetailPayload("en", "sig-20261123-02"))!;
      const canonicalSlug = enPayload.item.slug!;

      // 1) Middleware rewrite on explicit .md URL
      const mdSuffixReq = new NextRequest(
        `https://radar.aibuildon.com/en/signal/${canonicalSlug}.md`
      );
      const mdSuffixRes = middleware(mdSuffixReq);
      assert.equal(mdSuffixRes.status, 200);
      assert.equal(
        mdSuffixRes.headers.get("x-middleware-rewrite"),
        `https://radar.aibuildon.com/md/en/signal/${canonicalSlug}`
      );

      // 2) Middleware Accept: text/markdown content negotiation on standard signal URL
      const acceptMdReq = new NextRequest(
        `https://radar.aibuildon.com/zh/signal/${canonicalSlug}`,
        { headers: { accept: "text/markdown, text/plain;q=0.9" } }
      );
      const acceptMdRes = middleware(acceptMdReq);
      assert.equal(acceptMdRes.status, 200);
      assert.equal(
        acceptMdRes.headers.get("x-middleware-rewrite"),
        `https://radar.aibuildon.com/md/zh/signal/${canonicalSlug}`
      );
      assert.equal(acceptMdRes.headers.get("vary"), "Accept");

      // Normal browser Accept: text/html,application/xhtml+xml does NOT rewrite to .md
      const browserReq = new NextRequest(
        `https://radar.aibuildon.com/zh/signal/${canonicalSlug}`,
        { headers: { accept: "text/html,application/xhtml+xml,*/*;q=0.8" } }
      );
      const browserRes = middleware(browserReq);
      assert.equal(browserRes.headers.get("x-middleware-rewrite"), null);

      // Unprefixed /signal/<slug>.md redirects 307 to preferred locale .md
      const unprefixedMdRes = middleware(
        new NextRequest(
          `https://radar.aibuildon.com/signal/${canonicalSlug}.md`,
          { headers: { "accept-language": "ja,en;q=0.8" } }
        )
      );
      assert.equal(unprefixedMdRes.status, 307);
      assert.equal(
        unprefixedMdRes.headers.get("location"),
        `https://radar.aibuildon.com/ja/signal/${canonicalSlug}.md`
      );

      // 3) Route handler GET /md/[...slug] across all 4 locales
      for (const locale of LOCALES) {
        const res = await getSignalMarkdownTwin(
          new NextRequest(
            `https://radar.aibuildon.com/md/${locale}/signal/${canonicalSlug}`
          ),
          {
            params: Promise.resolve({
              slug: [locale, "signal", canonicalSlug],
            }),
          }
        );
        assert.equal(res.status, 200);
        assert.match(
          res.headers.get("content-type") ?? "",
          /text\/markdown/
        );
        assert.equal(res.headers.get("x-robots-tag"), "noindex");
        assert.equal(
          res.headers.get("link"),
          `<https://radar.aibuildon.com/${locale}/signal/${canonicalSlug}>; rel="canonical"`
        );
        const mdText = await res.text();
        assert.ok(mdText.startsWith("# ["));
        assert.ok(mdText.includes("| :--- | :--- |"));
        assert.ok(mdText.includes(`/${locale}/signal/`));
        if (locale === "en") {
          assert.equal(
            CJK_RE.test(mdText),
            false,
            "English Markdown Twin must contain zero CJK characters"
          );
        }
      }

      // Metadata exposes <link rel="alternate" type="text/markdown">
      const meta = buildSignalDetailMetadata({
        locale: "en",
        item: enPayload.item,
      });
      assert.equal(
        meta.alternates?.types?.["text/markdown"],
        `https://radar.aibuildon.com/en/signal/${canonicalSlug}.md`
      );

      // 404 guards on malformed /md/[...slug] routes
      for (const badSlug of [
        ["en"],
        ["fr", "signal", canonicalSlug],
        ["en", "signal", "not-a-valid-id"],
        ["en", "signal", "sig-missing-999999"],
      ]) {
        const badRes = await getSignalMarkdownTwin(
          new NextRequest("https://radar.aibuildon.com/md/test"),
          { params: Promise.resolve({ slug: badSlug }) }
        );
        assert.equal(badRes.status, 404);
      }
    });
  });

  describe("2. Sharded Sitemap Index (/sitemap.xml & /sitemaps/[shard].xml)", () => {
    it("automatically shards >1,000 signals across signals-0.xml, signals-1.xml, signals-2.xml and rejects out-of-bounds shards", async () => {
      const staticShardParams = await generateSitemapShardParams();
      assert.ok(staticShardParams.some((p) => p.shard === "core.xml"));
      assert.ok(staticShardParams.some((p) => p.shard === "signals-0.xml"));

      // Invalid shard extensions / out-of-range signal pages return 404
      for (const invalidShard of ["core.txt", "unknown.xml", "signals-99.xml"]) {
        const res = await getSitemapShard(
          new NextRequest(
            `https://radar.aibuildon.com/sitemaps/${invalidShard}`
          ),
          { params: Promise.resolve({ shard: invalidShard }) }
        );
        assert.equal(res.status, 404);
      }

      // Simulate 2,150 signals in DB (> 2 * SIGNAL_SITEMAP_SHARD_SIZE)
      const now = new Date("2026-11-24T02:00:00Z");
      const totalMockSignals = SIGNAL_SITEMAP_SHARD_SIZE * 2 + 150;
      const mockRows: SignalDbRow[] = Array.from(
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
          topics: [],
          seoSlug: "",
          translations: {},
          score: 8.2,
          isTopPick: false,
          sourcePlatform: "trustmrr",
          sourceSublabel: "TrustMRR 实名榜",
          sourceUrl: `https://trustmrr.com/startup/scale-${idx}`,
          publishedAt: now,
          createdAt: now,
        })
      );

      setDbForTests({
        select() {
          return {
            from() {
              return {
                orderBy() {
                  return {
                    limit: async (n: number) => mockRows.slice(0, n),
                  };
                },
              };
            },
          };
        },
      });

      const shards = await listSitemapShards();
      const shardNames = shards.map((s) => s.filename);
      assert.ok(shardNames.includes("signals-0.xml"));
      assert.ok(shardNames.includes("signals-1.xml"));
      assert.ok(shardNames.includes("signals-2.xml"));
      assert.equal(shardNames.includes("signals-3.xml"), false);

      const indexXml = await (await getSitemapIndex()).text();
      assert.ok(indexXml.includes("/sitemaps/signals-2.xml"));

      const page2Res = await getSitemapShard(
        new NextRequest("https://radar.aibuildon.com/sitemaps/signals-2.xml"),
        { params: Promise.resolve({ shard: "signals-2.xml" }) }
      );
      assert.equal(page2Res.status, 200);
      const page2Xml = await page2Res.text();
      const locMatches = page2Xml.match(/<loc>/g) ?? [];
      assert.equal(locMatches.length, 150 * LOCALES.length);

      const revalPaths = collectRevalidatePaths("2026-11-24", "2026-11-23");
      assert.ok(revalPaths.includes("/sitemaps/core.xml"));
      assert.ok(revalPaths.includes("/sitemaps/signals-0.xml"));
      assert.ok(revalPaths.includes("/zh/llms-full.txt"));
      assert.ok(revalPaths.includes("/en/llms.txt"));
    });
  });

  describe("3. Signal Detail Information Gain, Non-Duplicative FAQ & Entity Graph JSON-LD", () => {
    it("eliminates verbatim FAQ duplication, extracts clean entity names, computes corpus percentiles, and builds Organization + SoftwareApplication JSON-LD", async () => {
      await withEnv({ NEXT_PUBLIC_X_HANDLE: "aifounderradar" }, async () => {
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
        assert.equal(factSheet[0].value, "SnapInvoice");

        const faqs = buildSignalFaqEntries(
          locale,
          payload.item,
          payload.benchmark
        );
        assert.equal(faqs.length, 3);
        for (const faq of faqs) {
          // Every question must explicitly embed the entity name for standalone RAG vector chunking
          assert.ok(
            faq.question.includes("SnapInvoice"),
            `Expected entity name in FAQ question (${locale}): ${faq.question}`
          );
          // Zero verbatim copy-paste of raw 3-lens fields
          assert.notEqual(faq.answer.trim(), payload.item.whatItIs.trim());
          assert.notEqual(faq.answer.trim(), payload.item.businessSignal.trim());
          assert.notEqual(faq.answer.trim(), payload.item.indieTakeaway.trim());
          assert.ok(faq.answer.length > payload.item.whatItIs.length);
        }

        const jsonLd = buildSignalDetailJsonLd({
          locale,
          item: payload.item,
          benchmark: payload.benchmark,
        });
        const webSiteNode = jsonLd["@graph"][0] as {
          publisher: { "@type": string; "@id": string };
        };
        assert.equal(webSiteNode.publisher["@type"], "Organization");
        assert.equal(
          webSiteNode.publisher["@id"],
          "https://radar.aibuildon.com/#organization"
        );

        const articleNode = jsonLd["@graph"][2] as {
          image: string;
          author: { "@id": string };
          publisher: { "@id": string };
          about?: { "@type": string; name: string; url?: string };
        };
        assert.ok(
          articleNode.image.startsWith("https://radar.aibuildon.com/og-card-") &&
            articleNode.image.endsWith(".png")
        );
        assert.equal(
          articleNode.author["@id"],
          "https://radar.aibuildon.com/#organization"
        );
        assert.equal(articleNode.about?.["@type"], "SoftwareApplication");
        assert.equal(articleNode.about?.name, "SnapInvoice");
        assert.equal(articleNode.about?.url, "https://snapinvoice.app/");

        const html = renderToStaticMarkup(
          React.createElement(SignalDetailView, { payload })
        );
        assert.ok(html.includes('id="fact-sheet"'));
        assert.ok(html.includes("<table"));
        assert.ok(html.includes(".md"));
        if (locale === "en") {
          assert.equal(CJK_RE.test(html), false);
        }
      }

      // Pain-point category omits SoftwareApplication about node cleanly
      const painPayload = (await getSignalDetailPayload(
        "en",
        "sig-20261123-03"
      ))!;
      if (painPayload.item.category === "pain_point") {
        const painLd = buildSignalDetailJsonLd({
          locale: "en",
          item: painPayload.item,
          benchmark: painPayload.benchmark,
        });
        const painArticle = painLd["@graph"][2] as { about?: unknown };
        assert.equal(painArticle.about, undefined);
      }

      // Defensive guard: even if an untranslated row leaks CJK into English fallback fields, EN FAQ & entity name stay 100% ASCII
      const fallbackFaqs = buildEnrichedFallbackCheck();
      assert.equal(CJK_RE.test(JSON.stringify(fallbackFaqs)), false);
    });
  });

  describe("4. Homepage Cross-Day Revenue Leaders & Full-Signal SSR Parity", () => {
    it("populates cross-day weeklyRevenueLeaders on home payload (omitted on archive payload) with zero EN CJK leaks", async () => {
      const dates = await getAllAvailableDates();
      for (const locale of LOCALES) {
        const homePayload = await getRadarPayload(locale);
        assert.ok(
          homePayload.weeklyRevenueLeaders &&
            homePayload.weeklyRevenueLeaders.length >= 1
        );
        // Cross-day historical revenue items are prioritized ahead of activeDate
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
  });

  describe("5. Cold-Start Speedups, Startup Pre-Warm & Dual-Theme Route Skeletons (loading.tsx)", () => {
    it("enables vinext Vite dev/build scripts, lucide-react optimizePackageImports, fetch_types=false, and composite DB index", () => {
      const pkg = JSON.parse(
        readFileSync(resolve(process.cwd(), "package.json"), "utf8")
      ) as { scripts?: Record<string, string> };
      assert.ok(pkg.scripts?.dev?.includes("vite"));
      assert.ok(pkg.scripts?.build?.includes("vite build"));
      assert.ok(
        nextConfig.experimental?.optimizePackageImports?.includes("lucide-react")
      );

      const dbSource = readFileSync(
        resolve(process.cwd(), "src/db/index.ts"),
        "utf8"
      );
      assert.ok(dbSource.includes("fetch_types: false"));

      const schemaSource = readFileSync(
        resolve(process.cwd(), "src/db/schema.ts"),
        "utf8"
      );
      assert.ok(schemaSource.includes("signal_items_date_score_idx"));
    });

    it("guards Vercel ISR Write quota: 30d signal detail TTL, 12h+ corpus cache TTL, memory-only detail reads, and prefetch={false} on high-fanout links", async () => {
      assert.ok(
        CORPUS_CACHE_REVALIDATE_SECONDS >= 43200,
        "Corpus Data Cache TTL must be at least 12h since radar:sync triggers on-demand revalidateTag"
      );

      const signalPageSource = readFileSync(
        resolve(
          process.cwd(),
          "src/app/(localized)/[locale]/signal/[id]/page.tsx"
        ),
        "utf8"
      );
      assert.match(
        signalPageSource,
        /export\s+const\s+revalidate\s*=\s*2592000\b/,
        "Signal detail route must keep a 30-day ISR revalidate window"
      );

      const cardSource = readFileSync(
        resolve(process.cwd(), "src/components/signal-card.tsx"),
        "utf8"
      );
      const detailLinkMatches = [
        ...cardSource.matchAll(/<Link[\s\S]*?href=\{detailHref\}[\s\S]*?>/g),
      ];
      assert.equal(detailLinkMatches.length, 2);
      for (const m of detailLinkMatches) {
        assert.ok(
          m[0].includes("prefetch={false}"),
          "Every SignalCard detailHref <Link> must disable viewport prefetch"
        );
      }

      const tableSource = readFileSync(
        resolve(process.cwd(), "src/components/hub-benchmark-table.tsx"),
        "utf8"
      );
      assert.match(
        tableSource,
        /<Link[\s\S]*?href=\{rowHref\}[\s\S]*?prefetch=\{false\}/,
        "HubBenchmarkTable row links must disable viewport prefetch"
      );

      // Parent localized layout MUST NOT set dynamicParams = false (so legacy /en/signal/sig-<hash> & long-tail signals dynamically resolve & 308 redirect)
      const localeLayoutSrc = readFileSync(
        resolve(process.cwd(), "src/app/(localized)/[locale]/layout.tsx"),
        "utf8"
      );
      assert.equal(
        /export\s+const\s+dynamicParams\s*=\s*false\b/.test(localeLayoutSrc),
        false,
        "Parent [locale]/layout.tsx must NOT set dynamicParams = false"
      );

      for (const closedEnumRoute of [
        "src/app/(localized)/[locale]/topic/[tag]/page.tsx",
        "src/app/(localized)/[locale]/source/[platform]/page.tsx",
      ]) {
        const src = readFileSync(resolve(process.cwd(), closedEnumRoute), "utf8");
        assert.match(
          src,
          /export\s+const\s+dynamicParams\s*=\s*false\b/,
          `${closedEnumRoute} must lock dynamicParams = false to block scanner CPU waste`
        );
      }

      const watchdogSource = readFileSync(
        resolve(process.cwd(), "src/app/api/cron/watchdog/route.ts"),
        "utf8"
      );
      assert.equal(
        watchdogSource.includes("revalidateTag"),
        false,
        "Watchdog health check must not purge signals-corpus tag when already healthy"
      );

      // Guard 12h+ revalidate window across home, sitemap, and OG routes, and 30d on daily archives
      for (const routeCheck of [
        { file: "src/app/(localized)/[locale]/page.tsx", min: 43200 },
        { file: "src/app/sitemap.xml/route.ts", min: 43200 },
        { file: "src/app/sitemaps/[shard]/route.ts", min: 43200 },
        { file: "src/app/opengraph-image/route.ts", min: 43200 },
        { file: "src/app/(localized)/[locale]/daily/[date]/page.tsx", min: 2592000 },
      ]) {
        const src = readFileSync(resolve(process.cwd(), routeCheck.file), "utf8");
        const m = src.match(/export\s+const\s+revalidate\s*=\s*(\d+)\b/);
        assert.ok(m, `${routeCheck.file} must declare static revalidate`);
        assert.ok(
          Number(m[1]) >= routeCheck.min,
          `${routeCheck.file} revalidate (${m[1]}) must be >= ${routeCheck.min}`
        );
      }

      // Guard Hub display cap & static prebuild cap against multi-MB payload / deploy bloat
      assert.ok(HUB_DISPLAY_ITEMS_LIMIT <= 80);
      assert.ok(STATIC_PREBUILD_SIGNALS_LIMIT <= 100);

      // Guard ALL <Link> usages across src/ to explicitly include prefetch={false}
      function collectTsxFiles(dir: string, acc: string[] = []): string[] {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = join(dir, entry.name);
          if (entry.isDirectory()) collectTsxFiles(full, acc);
          else if (/\.(tsx|ts)$/.test(entry.name)) acc.push(full);
        }
        return acc;
      }
      for (const file of collectTsxFiles(resolve(process.cwd(), "src"))) {
        const txt = readFileSync(file, "utf8");
        for (const m of txt.matchAll(/<Link\b[\s\S]*?>/g)) {
          // Ignore code comments mentioning `<Link scroll={false}>`
          const idx = m.index ?? 0;
          const lineStart = txt.lastIndexOf("\n", idx) + 1;
          if (txt.slice(lineStart, idx).trimStart().startsWith("//")) continue;
          assert.ok(
            m[0].includes("prefetch={false}"),
            `Missing prefetch={false} on <Link> in ${file}: ${m[0].slice(0, 90)}`
          );
        }
      }

      // Guard client payload trimmers
      const enHomePayload = await getRadarPayload("en");
      const trimmedHome = trimRadarPayloadForClient(enHomePayload);
      assert.equal(trimmedHome.tools, undefined);
      for (const it of trimmedHome.items) {
        assert.equal(it.titleZh, "");
      }

      const enDetail = await getSignalDetailPayload("en", enHomePayload.items[0].id);
      assert.ok(enDetail);
      const trimmedDetail = trimSignalDetailPayloadForClient(enDetail);
      assert.equal(trimmedDetail.tools, undefined);
      assert.ok(trimmedDetail.relatedItems.length <= 4);

      // Guard /og/[...slug] returning fast 404 on invalid scanner paths instead of rendering PNGs
      const badOg = await getDynamicOgImage(
        new NextRequest("https://radar.aibuildon.com/og/en/topic/not-a-real-topic"),
        { params: Promise.resolve({ slug: ["en", "topic", "not-a-real-topic"] }) }
      );
      assert.equal(badOg.status, 404);
    });

    it("warms DB corpus cache idempotently on startup and renders zero-CJK accessible loading.tsx skeletons across all route families", async () => {
      // No-op when DATABASE_URL is empty
      await warmRadarCorpusOnStartup();
      await registerInstrumentation();

      // Deduplicates concurrent warm-up calls when mock DB is active
      let queryCount = 0;
      setDbForTests({
        select() {
          queryCount += 1;
          return {
            from() {
              return {
                orderBy() {
                  return {
                    limit: async () => [],
                  };
                },
              };
            },
          };
        },
      });

      await Promise.all([
        warmRadarCorpusOnStartup(),
        warmRadarCorpusOnStartup(),
      ]);
      assert.ok(queryCount >= 2);
      const countAfterFirstWarm = queryCount;
      await warmRadarCorpusOnStartup();
      assert.equal(
        queryCount,
        countAfterFirstWarm,
        "Subsequent warmRadarCorpusOnStartup calls must reuse singleton warm promise"
      );

      // Verify all 4 loading.tsx route boundaries render accessible dual-theme HTML with zero CJK leaks
      for (const Comp of [
        LocalizedRadarLoading,
        SignalDetailLoading,
        AboutDocLoading,
        PrivacyDocLoading,
      ]) {
        const skeletonHtml = renderToStaticMarkup(React.createElement(Comp));
        assert.ok(skeletonHtml.includes('role="status"'));
        assert.ok(skeletonHtml.includes('aria-busy="true"'));
        assert.ok(skeletonHtml.includes("AI Founder Radar"));
        assert.ok(skeletonHtml.includes("animate-pulse"));
        assert.ok(skeletonHtml.includes("dark:bg-[#090D16]"));
        assert.equal(
          CJK_RE.test(skeletonHtml),
          false,
          "Shared route skeleton must contain zero locale-hardcoded CJK characters"
        );
      }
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
