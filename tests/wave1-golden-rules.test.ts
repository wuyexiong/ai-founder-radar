import "./helpers/env-guard";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  type D1DatabaseLike,
  type D1Executor,
  type D1PreparedStatementLike,
  type D1ScalarParam,
  setD1ForTests,
} from "../src/db/d1";
import { LOCALES } from "../src/i18n/config";
import type { D1SignalWriteRecord } from "../src/lib/d1-write-helpers";
import {
  EDGE_CACHE_SCHEMA_VERSION,
  expandEdgePurgeUrls,
  prefersMarkdownOverHtml,
  purgeEdgeCachePaths,
  resolveEdgeCachePolicy,
  setEdgeCacheForTests,
} from "../src/lib/edge-cache";
import { extractTrustedClientIp } from "../src/lib/newsletter";
import { getStaticOgImagePath } from "../src/lib/og-renderer";
import {
  buildHubMetadata,
  buildPublisherOrganization,
  buildRadarMetadata,
  buildSignalDetailMetadata,
  buildStaticDocMetadata,
} from "../src/lib/seo";
import {
  clearSignalsRepoMemoryCache,
  getIndexableSignalEntriesSliceWithStatus,
  getRadarPayload,
  trimRadarPayloadForClient,
} from "../src/lib/signals-repo";
import { verifyOptionalTurnstileToken } from "../src/lib/turnstile";
import { cn } from "../src/lib/utils";
import { getConfiguredXHandle } from "../src/lib/x-handle";
import { resetOfflineTestGuard } from "./helpers/env-guard";
import {
  createMemoryEdgeCache,
  createTestD1,
  createTestWorkerHarness,
} from "./helpers/mock-db";

const CJK_RE =
  /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\uff00-\uffef]/;

function wrapExecutorAsD1Binding(executor: D1Executor): D1DatabaseLike {
  interface InternalStmt extends D1PreparedStatementLike {
    __sql: string;
    __params: D1ScalarParam[];
  }
  const makeStmt = (sql: string, params: D1ScalarParam[]): InternalStmt => ({
    __sql: sql,
    __params: params,
    bind(...values: unknown[]) {
      return makeStmt(sql, values as D1ScalarParam[]);
    },
    all<T = Record<string, unknown>>() {
      return executor.query<T>(sql, params);
    },
    first<T = Record<string, unknown>>() {
      return executor.first<T>(sql, params);
    },
    run() {
      return executor.run(sql, params);
    },
  });

  return {
    prepare(sql: string) {
      return makeStmt(sql, []);
    },
    batch<T = Record<string, unknown>>(
      statements: D1PreparedStatementLike[]
    ) {
      const specs = (statements as InternalStmt[]).map((s) => ({
        sql: s.__sql,
        params: s.__params,
      }));
      return executor.batch<T>(specs);
    },
  };
}

function makeSignalRecord(
  id: string,
  overrides: Partial<D1SignalWriteRecord> = {}
): D1SignalWriteRecord {
  const dateKey = overrides.dateKey ?? "2026-12-08";
  return {
    id,
    dateKey,
    titleZh: overrides.titleZh ?? `商业信号 ${id}`,
    titleOrig: overrides.titleOrig ?? `Micro-SaaS Product ${id}`,
    category: overrides.category ?? "revenue",
    whatItIs: overrides.whatItIs ?? "Automated compliance SaaS.",
    businessSignal: overrides.businessSignal ?? "$15k MRR verified.",
    indieTakeaway: overrides.indieTakeaway ?? "Charge annual upfront.",
    metricsBadge: overrides.metricsBadge ?? "$15k MRR",
    metricType: overrides.metricType ?? "revenue",
    tags: overrides.tags ?? ["#MicroSaaS", "#Stripe"],
    topics: overrides.topics ?? ["micro-saas", "stripe"],
    translations: overrides.translations ?? {
      en: {
        title: `Verified Revenue Signal ${id}`,
        whatItIs: "Automated compliance SaaS.",
        businessSignal: "$15k MRR verified.",
        indieTakeaway: "Charge annual upfront.",
        metricsBadge: "$15k MRR",
        tags: ["#MicroSaaS", "#Stripe"],
      },
    },
    score: overrides.score ?? 8.8,
    isTopPick: overrides.isTopPick ?? true,
    sourcePlatform: overrides.sourcePlatform ?? "trustmrr",
    sourceSublabel: overrides.sourceSublabel ?? "TrustMRR",
    sourceUrl:
      overrides.sourceUrl ?? `https://trustmrr.com/startup/wave1-${id}`,
    publishedAt: overrides.publishedAt ?? `${dateKey}T09:00:00Z`,
  };
}

describe("Wave 1 — Golden Rules Optimization & Hardening", () => {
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
  });

  it("1. emits absolute og:image/twitter:image URLs, threads env into X handle, strips EN CJK titleOrig, and drops tailwind-merge", async () => {
    const customEnv = {
      NEXT_PUBLIC_SITE_URL: "https://custom.radar.example",
      PUBLIC_X_HANDLE: "@FounderRadarHQ",
    };

    assert.equal(getConfiguredXHandle(customEnv), "FounderRadarHQ");
    assert.equal(getConfiguredXHandle({ PUBLIC_X_HANDLE: "invalid handle!" }), null);

    const payload = await getRadarPayload("en");
    const sampleItem = payload.items[0]!;

    for (const locale of LOCALES) {
      const expectedOg = `https://custom.radar.example${getStaticOgImagePath(locale)}`;
      const radarMeta = buildRadarMetadata({
        locale,
        dateKey: payload.activeDate,
        isArchiveRoute: false,
        overview: payload.overview,
        items: payload.items,
        env: customEnv,
      });
      const detailMeta = buildSignalDetailMetadata({
        locale,
        item: sampleItem,
        env: customEnv,
      });
      const hubMeta = buildHubMetadata({
        locale,
        kind: "topic",
        slug: "micro-saas",
        seoTitle: "Micro-SaaS",
        h1: "Micro-SaaS",
        description: "Desc",
        breadcrumbLabel: "Micro-SaaS",
        latestDateKey: payload.activeDate,
        items: payload.items,
        env: customEnv,
      });
      const docMeta = buildStaticDocMetadata({
        locale,
        page: "about",
        title: "About",
        description: "Desc",
        breadcrumbLabel: "About",
        env: customEnv,
      });

      for (const meta of [radarMeta, detailMeta, hubMeta, docMeta]) {
        assert.equal(meta.openGraph.images[0]?.url, expectedOg);
        assert.equal(meta.twitter.images[0], expectedOg);
        assert.equal(meta.twitter.site, "@FounderRadarHQ");
        assert.equal(meta.twitter.creator, "@FounderRadarHQ");
      }
    }

    const org = buildPublisherOrganization(
      "https://custom.radar.example",
      customEnv
    );
    assert.ok(org.sameAs.includes("https://x.com/FounderRadarHQ"));

    // EN client payload trim: strips CJK/Japanese titleOrig while keeping distinct ASCII titleOrig
    const payloadWithMixedOrig = {
      ...payload,
      locale: "en" as const,
      items: [
        {
          ...sampleItem,
          id: "sig-cjk-orig",
          title: "AI Video Editor Hits $20k MRR",
          titleOrig: "AI動画編集ツールが月商2万ドル突破",
        },
        {
          ...sampleItem,
          id: "sig-ascii-orig",
          title: "Indie Scheduler Hits $12k MRR",
          titleOrig: "CalMini — Fast team booking",
        },
      ],
    };
    const trimmed = trimRadarPayloadForClient(payloadWithMixedOrig);
    assert.equal(trimmed.items[0]!.titleOrig, undefined);
    assert.equal(CJK_RE.test(JSON.stringify(trimmed.items)), false);
    assert.equal(trimmed.items[1]!.titleOrig, "CalMini — Fast team booking");

    // Pure clsx cn() & static structural checks
    assert.equal(cn("border", false && "hidden", "p-4"), "border p-4");

    const utilsSrc = readFileSync(
      resolve(process.cwd(), "src/lib/utils.ts"),
      "utf8"
    );
    assert.equal(utilsSrc.includes("tailwind-merge"), false);

    const footerSrc = readFileSync(
      resolve(process.cwd(), "src/components/astro/Footer.astro"),
      "utf8"
    );
    assert.ok(footerSrc.includes("llmsHref = `/${locale}/llms.txt`"));

    for (const astroRel of [
      "src/components/astro/RadarBoardPage.astro",
      "src/pages/[locale]/signal/[id].astro",
      "src/components/astro/StaticDocShell.astro",
    ]) {
      const src = readFileSync(resolve(process.cwd(), astroRel), "utf8");
      assert.equal(
        src.includes('from "@/components/islands/FeedbackModal"'),
        false,
        `${astroRel} must lazy-load FeedbackModal`
      );
      assert.equal(
        src.includes('from "@/components/islands/XShareModal"'),
        false,
        `${astroRel} must lazy-load XShareModal`
      );
      assert.equal(
        src.includes('client:only="preact"'),
        false,
        `${astroRel} must not eagerly hydrate lazy modals with client:only="preact"`
      );
      assert.ok(
        src.includes("LazyFeedbackModal") && src.includes("client:idle"),
        `${astroRel} must mount lazy modal wrapper with client:idle`
      );
    }
  });

  it("2. prevents degraded edge-cache poisoning and repoMemoryCache lockout on Sitemaps, LLMs & Feeds when D1 transiently fails", async () => {
    const testD1 = createTestD1();
    await testD1.seedSignals([
      makeSignalRecord("sig-wave1-d1-01", { dateKey: "2026-12-08" }),
      makeSignalRecord("sig-wave1-d1-02", { dateKey: "2026-12-07" }),
    ]);

    // Pass D1 via env.DB binding (not setD1ForTests) so repoMemoryCache is genuinely exercised!
    const d1Binding = wrapExecutorAsD1Binding(testD1.executor);
    const memCache = createMemoryEdgeCache();
    setEdgeCacheForTests(memCache);
    const worker = createTestWorkerHarness({
      env: { DB: d1Binding },
    });

    // Simulate transient D1 outage
    testD1.setThrowOnQuery(true);

    // Direct slice helper must return degraded without recursive stack overflow
    const degradedSlice = await getIndexableSignalEntriesSliceWithStatus(
      0,
      1000,
      { env: { DB: d1Binding } }
    );
    assert.equal(degradedSlice.degraded, true);
    assert.ok(degradedSlice.entries.length > 0);

    for (const path of [
      "/sitemap.xml",
      "/sitemaps/core.xml",
      "/sitemaps/signals-0.xml",
      "/llms.txt",
      "/en/llms.txt",
      "/en/llms-full.txt",
      "/en/feed.xml",
    ]) {
      const res = await worker.fetch(path);
      assert.equal(res.status, 200, `${path} degraded fallback should be 200`);
      assert.equal(
        res.headers.get("cache-control"),
        "private, no-store",
        `${path} must never cache degraded fallback`
      );
      assert.equal(res.headers.get("cdn-cache-control"), "no-store");
      assert.equal(res.headers.get("x-radar-degraded"), null);
    }

    // Out-of-range sitemap shard during D1 outage -> 503 no-store (never cached 404!)
    const missingShardDuringOutage = await worker.fetch(
      "/sitemaps/signals-2.xml"
    );
    assert.equal(missingShardDuringOutage.status, 503);
    assert.equal(missingShardDuringOutage.headers.get("cache-control"), "no-store");
    assert.equal(
      memCache.keys().length,
      0,
      "Degraded/503 responses must produce 0 caches.default entries"
    );

    // D1 recovers immediately (WITHOUT clearing repoMemoryCache!)
    testD1.setThrowOnQuery(false);

    const recoveredSitemap = await worker.fetch("/sitemap.xml");
    assert.equal(recoveredSitemap.status, 200);
    assert.equal(recoveredSitemap.headers.get("x-radar-edge-cache"), "MISS");
    const recoveredXml = await recoveredSitemap.text();
    assert.ok(
      recoveredXml.includes("2026-12-08"),
      "Sitemap must immediately reflect live D1 date without 60s memory-cache lockout"
    );

    const recoveredLlms = await worker.fetch("/en/llms.txt");
    assert.equal(recoveredLlms.status, 200);
    assert.equal(recoveredLlms.headers.get("x-radar-edge-cache"), "MISS");
    const recoveredLlmsText = await recoveredLlms.text();
    assert.ok(
      recoveredLlmsText.includes("2026-12-08"),
      "llms.txt must immediately reflect live D1 dates after transient outage recovery"
    );

    const recoveredFull = await worker.fetch("/en/llms-full.txt");
    assert.equal(recoveredFull.status, 200);
    const recoveredFullText = await recoveredFull.text();
    assert.ok(recoveredFullText.includes("Verified Revenue Signal sig-wave1-d1-01"));
  });

  it("3. fixes explicit .md purge key mismatch, RFC Accept q-weights, and /api/signals/search cache key normalization", async () => {
    // RFC 9110 Accept quality weights
    assert.equal(prefersMarkdownOverHtml("text/markdown;q=0"), false);
    assert.equal(
      prefersMarkdownOverHtml("text/markdown;q=0.5, text/html;q=0.9"),
      false
    );
    assert.equal(
      prefersMarkdownOverHtml("text/html;q=0.5, text/markdown;q=0.9"),
      true
    );
    assert.equal(
      prefersMarkdownOverHtml("text/markdown, text/html;q=0.9"),
      true
    );
    assert.equal(prefersMarkdownOverHtml("text/html, text/markdown"), false);
    assert.equal(prefersMarkdownOverHtml("text/markdown, text/html"), true);
    assert.equal(
      prefersMarkdownOverHtml("text/html;q=0, text/markdown;q=0.2"),
      true
    );

    // Explicit .md purge key matches cached key
    const testD1 = createTestD1();
    await testD1.seedSignals([makeSignalRecord("sig-wave1-md-01")]);
    setD1ForTests(testD1.executor);

    const memCache = createMemoryEdgeCache();
    setEdgeCacheForTests(memCache);
    const worker = createTestWorkerHarness();

    const mdPath = "/en/signal/sig-wave1-md-01.md";
    const expanded = expandEdgePurgeUrls("https://radar.aibuildon.com", [mdPath]);
    assert.ok(expanded.includes(`https://radar.aibuildon.com${mdPath}`));
    assert.ok(
      expanded.includes(
        `https://radar.aibuildon.com${mdPath}?__afr_rep=md&__cv=${EDGE_CACHE_SCHEMA_VERSION}`
      )
    );

    const mdMiss = await worker.fetch(mdPath);
    assert.equal(mdMiss.status, 200);
    assert.equal(mdMiss.headers.get("x-radar-edge-cache"), "MISS");

    const mdHit = await worker.fetch(mdPath);
    assert.equal(mdHit.status, 200);
    assert.equal(mdHit.headers.get("x-radar-edge-cache"), "HIT");

    const purged = await purgeEdgeCachePaths({
      origins: ["https://radar.aibuildon.com"],
      paths: [mdPath],
    });
    assert.ok(purged >= 1, "purgeEdgeCachePaths must actually evict cached .md key");

    const mdAfterPurge = await worker.fetch(mdPath);
    assert.equal(mdAfterPurge.status, 200);
    assert.equal(mdAfterPurge.headers.get("x-radar-edge-cache"), "MISS");

    // Search API cache key hardening
    assert.equal(
      resolveEdgeCachePolicy(
        new Request("https://radar.aibuildon.com/api/signals/search?q=")
      ).cacheable,
      false
    );
    assert.equal(
      resolveEdgeCachePolicy(
        new Request("https://radar.aibuildon.com/api/signals/search?q=a")
      ).cacheable,
      false
    );

    const messyKey = resolveEdgeCachePolicy(
      new Request(
        "https://radar.aibuildon.com/api/signals/search?q=%20MRR%20&locale=invalid&category=hack&platform=bogus&limit=9999&utm_source=x"
      )
    ).cacheKeyRequest?.url;
    const cleanKey = resolveEdgeCachePolicy(
      new Request(
        "https://radar.aibuildon.com/api/signals/search?q=mrr&locale=en&limit=30"
      )
    ).cacheKeyRequest?.url;
    assert.equal(messyKey, cleanKey);

    const defaultLimitA = resolveEdgeCachePolicy(
      new Request("https://radar.aibuildon.com/api/signals/search?q=saas")
    ).cacheKeyRequest?.url;
    const defaultLimitB = resolveEdgeCachePolicy(
      new Request(
        "https://radar.aibuildon.com/api/signals/search?q=saas&limit=abc"
      )
    ).cacheKeyRequest?.url;
    const defaultLimitC = resolveEdgeCachePolicy(
      new Request(
        "https://radar.aibuildon.com/api/signals/search?q=saas&limit=24"
      )
    ).cacheKeyRequest?.url;
    assert.equal(defaultLimitA, defaultLimitB);
    assert.equal(defaultLimitB, defaultLimitC);
  });

  it("4. fast-rejects non-GET/HEAD probes, unknown /api/* paths, and malformed /sitemaps|/md|/og URLs before Cache API or Astro SSR", async () => {
    const memCache = createMemoryEdgeCache();
    setEdgeCacheForTests(memCache);

    let fallbackCalls = 0;
    const worker = createTestWorkerHarness({
      fallbackFetch: async () => {
        fallbackCalls += 1;
        return new Response("Astro SSR", { status: 200 });
      },
    });

    // Scanner POST/PUT probes -> 404 (including remote /__astro_prerender probe)
    for (const [method, path] of [
      ["POST", "/xmlrpc.php"],
      ["POST", "/.env"],
      ["PUT", "/wp-login.php"],
      ["POST", "/__astro_prerender"],
    ] as const) {
      const res = await worker.fetch(path, { method });
      assert.equal(res.status, 404, `${method} ${path} must fast-404`);
    }

    // Valid routes with disallowed methods -> 405
    for (const [method, path] of [
      ["POST", "/"],
      ["POST", "/en"],
      ["OPTIONS", "/en"],
      ["DELETE", "/en/signal/sig-wave1-01"],
    ] as const) {
      const res = await worker.fetch(path, { method });
      assert.equal(res.status, 405, `${method} ${path} must fast-405`);
      assert.equal(res.headers.get("allow"), "GET, HEAD");
      assert.equal(res.headers.get("cache-control"), "no-store");
    }

    // Unknown /api/* routes -> fast JSON 404 (never falls through to Astro SSR)
    for (const [method, path] of [
      ["GET", "/api"],
      ["GET", "/api/graphql"],
      ["POST", "/api/admin/users"],
      ["GET", "/api/newsletter/subscribe"],
    ] as const) {
      const res = await worker.fetch(path, { method });
      assert.equal(res.status, 404, `${method} ${path} must JSON-404`);
      assert.equal(res.headers.get("cache-control"), "no-store");
      const body = (await res.json()) as { ok: boolean; code: string };
      assert.equal(body.ok, false);
      assert.equal(body.code, "NOT_FOUND");
    }

    // Malformed /sitemaps/*, /md/*, /og/*, and single-segment files -> fast-404 pre-cache
    for (const badPath of [
      "/sitemaps/evil.xml",
      "/sitemaps/CORE.XML",
      "/sitemaps/signals-999999.xml",
      "/md/fr/signal/sig-wave1-01",
      "/md/en/other/sig-wave1-01",
      "/md/en/signal/not-valid",
      "/og/xx",
      "/og/en/topic/not-a-topic",
      "/og/en/daily/9999-99-99",
      "/robots.txt/extra",
      "/sitemap.xml/extra",
      "/llms.txt/extra",
    ]) {
      const res = await worker.fetch(badPath);
      assert.equal(res.status, 404, `${badPath} must fast-404`);
    }

    assert.equal(
      fallbackCalls,
      0,
      "None of the rejected scanner/invalid paths may invoke Astro SSR fallbackFetch"
    );
    assert.equal(
      memCache.keys().length,
      0,
      "Pre-cache fast-rejects must produce 0 caches.default entries"
    );

    // Localhost Astro 6 prerender RPC must pass through to fallbackFetch
    const prerenderRpcRes = await worker.fetch(
      "http://localhost:4321/__astro_static_paths",
      { method: "POST" }
    );
    assert.equal(prerenderRpcRes.status, 200);
    assert.equal(fallbackCalls, 1);
  });

  it("5. strictly verifies Turnstile expectedAction and ignores spoofed x-forwarded-for in Cloudflare Workers runtime", async () => {
    const mockVerify = (body: Record<string, unknown>) => async () =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });

    const baseParams = {
      payload: { turnstileToken: "valid-token-123" },
      headers: new Headers(),
      expectedAction: "newsletter_subscribe",
      env: { TURNSTILE_SECRET_KEY: "secret_test_key" },
    };

    // Missing action must be rejected when expectedAction is set
    const missingAction = await verifyOptionalTurnstileToken({
      ...baseParams,
      fetchImpl: mockVerify({ success: true }),
    });
    assert.equal(missingAction.ok, false);
    if (!missingAction.ok) assert.equal(missingAction.code, "TURNSTILE_FAILED");

    // Empty action must be rejected
    const emptyAction = await verifyOptionalTurnstileToken({
      ...baseParams,
      fetchImpl: mockVerify({ success: true, action: "" }),
    });
    assert.equal(emptyAction.ok, false);

    // Cross-widget action replay must be rejected
    const wrongAction = await verifyOptionalTurnstileToken({
      ...baseParams,
      fetchImpl: mockVerify({ success: true, action: "feedback_submit" }),
    });
    assert.equal(wrongAction.ok, false);

    // Exact matching action succeeds
    const validAction = await verifyOptionalTurnstileToken({
      ...baseParams,
      fetchImpl: mockVerify({ success: true, action: "newsletter_subscribe" }),
    });
    assert.deepEqual(validAction, { ok: true, skipped: false });

    // In Node runtime, x-forwarded-for is accepted when cf-connecting-ip is absent
    assert.equal(
      extractTrustedClientIp(
        new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" })
      ),
      "203.0.113.9"
    );

    // In Cloudflare Workers runtime, only cf-connecting-ip is trusted
    const g = globalThis as unknown as { WebSocketPair?: unknown };
    const prevWsPair = g.WebSocketPair;
    g.WebSocketPair = function MockWebSocketPair() {};
    try {
      assert.equal(
        extractTrustedClientIp(
          new Headers({
            "x-forwarded-for": "198.51.100.77",
            "x-real-ip": "198.51.100.78",
          })
        ),
        "unknown"
      );
      assert.equal(
        extractTrustedClientIp(
          new Headers({
            "cf-connecting-ip": "203.0.113.42",
            "x-forwarded-for": "198.51.100.77",
          })
        ),
        "203.0.113.42"
      );
    } finally {
      if (prevWsPair === undefined) {
        delete g.WebSocketPair;
      } else {
        g.WebSocketPair = prevWsPair;
      }
    }
  });
});
