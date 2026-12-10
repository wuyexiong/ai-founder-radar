import "./helpers/env-guard";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { SignalDetailActions } from "../src/components/islands/SignalDetailActions";
import { setD1ForTests } from "../src/db/d1";
import {
  buildDetailPrimaryActionsCopy,
  buildDetailRelatedSectionCopy,
} from "../src/i18n/island-copy";
import {
  type D1SignalWriteRecord,
  refreshCorpusRuntimeSnapshot,
} from "../src/lib/d1-write-helpers";
import {
  EDGE_TTL_30_DAYS,
  EDGE_VARIANT_VARY,
  purgeCloudflareZoneUrls,
  resolveEdgeCachePolicy,
  setEdgeCacheForTests,
} from "../src/lib/edge-cache";
import { resetFeedbackRateLimitForTests } from "../src/lib/feedback";
import { resetSubscribeRateLimitForTests } from "../src/lib/newsletter";
import { sendOpsAlert } from "../src/lib/ops-alert";
import {
  createBoundedIpRateLimiter,
  readBoundedJsonBody,
} from "../src/lib/rate-limit";
import { verifyOptionalTurnstileToken } from "../src/lib/turnstile";
import {
  buildEdgeWarmupUrls,
  collectDynamicRevalidatePaths,
} from "../src/lib/revalidate";
import { resolveSignalLinks } from "../src/lib/signal-meta";
import {
  clearSignalsRepoMemoryCache,
  getRadarPayload,
  resetSearchRateLimitForTests,
  searchSignalsCorpus,
  trimRadarPayloadForClient,
} from "../src/lib/signals-repo";
import {
  installFetchMock,
  jsonResponse,
  resetOfflineTestGuard,
} from "./helpers/env-guard";
import {
  createMemoryEdgeCache,
  createTestD1,
  createTestWorkerHarness,
} from "./helpers/mock-db";

function makeWave4Signal(
  id: string,
  overrides: Partial<D1SignalWriteRecord> = {}
): D1SignalWriteRecord {
  const dateKey = overrides.dateKey ?? "2026-12-10";
  return {
    id,
    dateKey,
    titleZh: overrides.titleZh ?? `出海 Micro-SaaS 信号 ${id}`,
    titleOrig: overrides.titleOrig ?? `Indie Micro-SaaS Signal ${id}`,
    category: overrides.category ?? "revenue",
    whatItIs: overrides.whatItIs ?? "Automated B2B Stripe workflow.",
    businessSignal: overrides.businessSignal ?? "$18k MRR verified.",
    indieTakeaway: overrides.indieTakeaway ?? "Clone lean compliance billing.",
    metricsBadge: overrides.metricsBadge ?? "$18k MRR",
    metricType: overrides.metricType ?? "revenue",
    tags: overrides.tags ?? ["#MicroSaaS", "#Stripe"],
    topics: overrides.topics ?? ["micro-saas", "stripe"],
    translations: overrides.translations ?? {
      en: {
        title: overrides.titleOrig ?? `Indie Micro-SaaS Signal ${id}`,
        whatItIs: overrides.whatItIs ?? "Automated B2B Stripe workflow.",
        businessSignal: overrides.businessSignal ?? "$18k MRR verified.",
        indieTakeaway:
          overrides.indieTakeaway ?? "Clone lean compliance billing.",
        metricsBadge: overrides.metricsBadge ?? "$18k MRR",
        tags: [...(overrides.tags ?? ["#MicroSaaS", "#Stripe"])],
      },
    },
    score: overrides.score ?? 8.8,
    isTopPick: overrides.isTopPick ?? true,
    sourcePlatform: overrides.sourcePlatform ?? "trustmrr",
    sourceSublabel: overrides.sourceSublabel ?? "TrustMRR 实名榜",
    sourceUrl:
      overrides.sourceUrl ?? `https://trustmrr.com/startup/wave4-${id}`,
    publishedAt: overrides.publishedAt ?? `${dateKey}T08:00:00Z`,
  };
}

describe("Wave 4 — Golden Rules Hardening (Cache Poisoning, FTS5 CROSS JOIN, Bounded Limits, Staticized Cleanup, Client Cuts & Idempotency)", () => {
  beforeEach(() => {
    resetOfflineTestGuard();
    setD1ForTests(null);
    setEdgeCacheForTests(null);
    clearSignalsRepoMemoryCache();
    resetSearchRateLimitForTests();
    resetSubscribeRateLimitForTests();
    resetFeedbackRateLimitForTests();
  });

  afterEach(() => {
    setD1ForTests(null);
    setEdgeCacheForTests(null);
    clearSignalsRepoMemoryCache();
    resetSearchRateLimitForTests();
    resetSubscribeRateLimitForTests();
    resetFeedbackRateLimitForTests();
  });

  it("1. prevents 308 short-link cache poisoning via arbitrary query strings (P0-1)", async () => {
    const testD1 = createTestD1();
    await testD1.seedSignals([
      makeWave4Signal("sig-poison001", {
        titleOrig: "CleanDesk — $22k MRR Helpdesk",
      }),
    ]);
    setD1ForTests(testD1.executor);

    const memCache = createMemoryEdgeCache();
    setEdgeCacheForTests(memCache);
    const worker = createTestWorkerHarness();

    // First visitor arrives with attacker-crafted/tracking query params
    const poisonedReq = await worker.fetch(
      "/en/signal/sig-poison001?utm_source=evil&ref=phish"
    );
    assert.equal(poisonedReq.status, 308);
    const loc1 = poisonedReq.headers.get("location") ?? "";
    assert.ok(loc1.startsWith("/en/signal/cleandesk-"));
    assert.equal(
      loc1.includes("?"),
      false,
      "308 Location must strip untrusted query strings before 30d edge caching"
    );
    assert.equal(poisonedReq.headers.get("cache-control"), EDGE_TTL_30_DAYS);

    // Subsequent clean visitor gets HIT with pristine canonical Location
    const cleanReq = await worker.fetch("/en/signal/sig-poison001");
    assert.equal(cleanReq.status, 308);
    assert.equal(cleanReq.headers.get("x-radar-edge-cache"), "HIT");
    assert.equal(cleanReq.headers.get("location"), loc1);
  });

  it("2. enforces CROSS JOIN on filtered FTS5 search so SQLite drives from bounded signal_fts instead of full category scan (P0-2)", async () => {
    const testD1 = createTestD1();
    const records: D1SignalWriteRecord[] = [];
    for (let i = 0; i < 120; i += 1) {
      records.push(
        makeWave4Signal(`sig-cat-${i}`, {
          category: i % 2 === 0 ? "revenue" : "launch",
          sourcePlatform: i % 3 === 0 ? "trustmrr" : "producthunt",
          titleOrig:
            i === 7
              ? "QuantumInvoice — $19k MRR Stripe Automation"
              : `Ordinary SaaS Launch ${i}`,
          whatItIs:
            i === 7
              ? "Specialized quantum billing engine."
              : "Generic productivity suite.",
          sourceUrl: `https://example.com/item-${i}`,
        })
      );
    }
    await testD1.seedSignals(records);
    testD1.sqlite.exec("ANALYZE;");
    setD1ForTests(testD1.executor);

    const res = await searchSignalsCorpus({
      query: "QuantumInvoice",
      locale: "en",
      category: "launch",
      platform: "producthunt",
    });
    assert.deepEqual(
      res.items.map((x) => x.id),
      ["sig-cat-7"]
    );

    const searchSql = testD1.stats.sqlLog.find((sql) =>
      /CROSS JOIN signal_items s ON s\.rowid = f\.rowid/i.test(sql)
    );
    assert.ok(
      searchSql,
      "searchSignalsCorpus must use CROSS JOIN to lock FTS5 subquery as outer driving table"
    );

    // Verify real SQLite EXPLAIN QUERY PLAN drives from `f` and does O(1) INTEGER PRIMARY KEY lookup on `s`
    for (const whereClause of [
      "WHERE s.category = 'revenue'",
      "WHERE s.source_platform = 'trustmrr'",
      "WHERE s.category = 'revenue' AND s.source_platform = 'trustmrr'",
    ]) {
      const plan = (
        testD1.sqlite
          .prepare(
            `EXPLAIN QUERY PLAN
             SELECT s.id
             FROM (
               SELECT rowid
               FROM signal_fts
               WHERE signal_fts MATCH '"quantuminvoice"*'
               ORDER BY bm25(signal_fts)
               LIMIT 500
             ) f
             CROSS JOIN signal_items s ON s.rowid = f.rowid
             ${whereClause}
             ORDER BY s.score DESC, s.date_key DESC
             LIMIT 24`
          )
          .all() as Array<{ detail: string }>
      )
        .map((r) => r.detail)
        .join(" | ");

      assert.ok(
        plan.includes("SEARCH s USING INTEGER PRIMARY KEY (rowid=?)"),
        `Expected O(1) rowid lookup for (${whereClause}), got: ${plan}`
      );
      assert.equal(
        plan.includes("SCAN s "),
        false,
        `Planner must never full-scan signal_items for (${whereClause}), got: ${plan}`
      );
    }
  });

  it("3. enforces O(1) bounded memory rate limiter ceiling and rejects oversized JSON bodies with 413 (P0-3)", async () => {
    const limiter = createBoundedIpRateLimiter({
      windowMs: 60_000,
      maxRequests: 2,
      maxEntries: 50,
      sweepIntervalMs: 10_000,
    });

    const baseNow = 1_700_000_000_000;
    for (let i = 0; i < 300; i += 1) {
      assert.equal(limiter.check(`ip-${i}`, baseNow), true);
      assert.ok(
        limiter.size() <= 50,
        `Limiter size must never exceed maxEntries (50), got ${limiter.size()}`
      );
    }

    // Active recent key still hits limit cleanly
    assert.equal(limiter.check("ip-299", baseNow + 100), true);
    assert.equal(limiter.check("ip-299", baseNow + 200), false);

    // Oversized JSON bodies on POST APIs return 413 PAYLOAD_TOO_LARGE
    const worker = createTestWorkerHarness({
      env: { REVALIDATE_SECRET: "secret-wave4" },
    });
    const hugePadding = "x".repeat(20_000);

    const sub413 = await worker.fetch("/api/newsletter/subscribe", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.10",
      },
      body: JSON.stringify({ email: "a@b.com", pad: hugePadding }),
    });
    assert.equal(sub413.status, 413);
    assert.deepEqual(await sub413.json(), {
      ok: false,
      code: "PAYLOAD_TOO_LARGE",
    });

    const fb413 = await worker.fetch("/api/feedback", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.11",
      },
      body: JSON.stringify({ message: hugePadding }),
    });
    assert.equal(fb413.status, 413);
    assert.deepEqual(await fb413.json(), {
      ok: false,
      code: "PAYLOAD_TOO_LARGE",
    });

    const reval413 = await worker.fetch("/api/revalidate", {
      method: "POST",
      headers: {
        authorization: "Bearer secret-wave4",
        "content-type": "application/json",
      },
      body: JSON.stringify({ pad: hugePadding }),
    });
    assert.equal(reval413.status, 413);
    assert.deepEqual(await reval413.json(), {
      ok: false,
      code: "PAYLOAD_TOO_LARGE",
    });
  });

  it("4. reserves revalidate/warmup budget for dynamic routes and fast-404s non-existent staticized shards in prod with 0 D1 queries (P1-4)", async () => {
    const dynPaths = collectDynamicRevalidatePaths("2026-12-10", "2026-12-09", {
      signalShardCount: 4,
    });
    assert.equal(dynPaths.length, 8, "Only 2 dates x 4 locales should consume revalidate subrequests");
    for (const staticized of [
      "/sitemap.xml",
      "/sitemaps/core.xml",
      "/sitemaps/signals-0.xml",
      "/llms.txt",
      "/llms-full.txt",
      "/en/feed.xml",
      "/zh/llms.txt",
    ]) {
      assert.equal(dynPaths.includes(staticized), false);
    }

    const warmupUrls = buildEdgeWarmupUrls({
      siteUrl: "https://radar.aibuildon.com",
      dateKey: "2026-12-10",
      signalShardCount: 4,
    });
    assert.equal(
      warmupUrls.some((u) => u.includes("/sitemap") || u.includes("llms") || u.includes("feed.xml")),
      false
    );
    assert.ok(
      warmupUrls.includes("https://radar.aibuildon.com/en/daily/2026-12-10")
    );

    // Production deployment has env.ASSETS binding -> unmatched staticized routes falling through Static Assets fast-404 with 0 D1 queries!
    const testD1 = createTestD1({ throwOnQuery: true });
    setD1ForTests(testD1.executor);
    const workerProd = createTestWorkerHarness({
      env: {
        ASSETS: {
          fetch: async () => new Response("Not Found", { status: 404 }),
        },
      },
    });

    for (const missingStaticPath of [
      "/sitemaps/signals-1.xml",
      "/sitemaps/signals-99.xml",
      "/sitemap.xml",
      "/llms.txt",
      "/en/feed.xml",
    ]) {
      const res = await workerProd.fetch(missingStaticPath);
      assert.equal(res.status, 404, `Expected fast 404 on ${missingStaticPath}`);
      assert.equal(res.headers.get("x-robots-tag"), "noindex");
    }
    assert.equal(
      testD1.stats.queryCount + testD1.stats.firstCount + testD1.stats.batchCount,
      0,
      "Unmatched staticized fallthrough routes must execute 0 D1 queries"
    );
  });

  it("5. removes zh-tw-light from client localize-sublabel, deduplicates redundant client props, and splits SignalDetailActions copy (P1-5 + P1-6)", async () => {
    const sublabelSrc = readFileSync(
      resolve(process.cwd(), "src/lib/localize-sublabel.ts"),
      "utf8"
    );
    assert.equal(
      sublabelSrc.includes("zh-tw-light"),
      false,
      "localize-sublabel.ts must not statically import 15 KB zh-tw-light into client JS chunks"
    );

    const payloadEn = await getRadarPayload("en");
    const trimmedEn = trimRadarPayloadForClient(payloadEn);
    let droppedUrlCount = 0;
    for (let i = 0; i < payloadEn.items.length; i += 1) {
      const orig = payloadEn.items[i]!;
      const trim = trimmedEn.items[i]!;
      assert.equal("publishedAt" in trim, false);
      assert.equal("titleZh" in trim, false);

      // Verify link resolution remains 100% identical after redundant URL trimming
      const origLinks = resolveSignalLinks({
        sourcePlatform: orig.sourcePlatform,
        sourceUrl: orig.sourceUrl,
        meta: { productUrl: orig.productUrl, discussionUrl: orig.discussionUrl },
      });
      const trimLinks = resolveSignalLinks({
        sourcePlatform: trim.sourcePlatform,
        sourceUrl: trim.sourceUrl,
        meta: { productUrl: trim.productUrl, discussionUrl: trim.discussionUrl },
      });
      assert.deepEqual(trimLinks, origLinks);
      if (orig.discussionUrl && !trim.discussionUrl) {
        droppedUrlCount += 1;
      }
    }
    assert.ok(
      droppedUrlCount > 0,
      "Expected redundant discussionUrl === sourceUrl fields to be omitted from client props"
    );

    // On zh locale, titleZh === title is omitted cleanly
    const payloadZh = await getRadarPayload("zh");
    const trimmedZh = trimRadarPayloadForClient(payloadZh);
    assert.equal(
      "titleZh" in trimmedZh.items[0]!,
      false,
      "zh client props must omit titleZh when identical to title"
    );

    // Split SignalDetailActions copy avoids duplicating 12-topic dictionary & primary item
    const primaryCopy = buildDetailPrimaryActionsCopy("en");
    assert.equal("topics" in primaryCopy.card, false);
    assert.equal("relatedHeading" in primaryCopy, false);

    const relatedCopy = buildDetailRelatedSectionCopy("en");
    const sampleItem = trimmedEn.items[0]!;
    const relatedHtml = renderToString(
      h(SignalDetailActions, {
        section: "related",
        locale: "en",
        relatedItems: [sampleItem],
        copy: relatedCopy,
      })
    );
    assert.ok(relatedHtml.includes(sampleItem.title));
  });

  it("6. adds Vary: Accept on signal HTML variant, deduplicates /og/:locale cache keys, and handles HEAD cleanly (P1-7 + P2-8)", async () => {
    const htmlPolicy = resolveEdgeCachePolicy(
      new Request("https://radar.aibuildon.com/en/signal/sig-abc123", {
        headers: { accept: "text/html" },
      })
    );
    assert.equal(htmlPolicy.vary, EDGE_VARIANT_VARY);
    assert.equal(htmlPolicy.cacheControl, EDGE_TTL_30_DAYS);
    assert.equal(htmlPolicy.isHeaderNegotiatedVariant, false);

    // Different slugs under /og/en/... share ONE cache key in caches.default
    const memCache = createMemoryEdgeCache();
    setEdgeCacheForTests(memCache);
    const assetMethods: string[] = [];
    const fakePng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const worker = createTestWorkerHarness({
      env: {
        ASSETS: {
          fetch: async (req) => {
            assetMethods.push(req.method);
            return new Response(req.method === "HEAD" ? null : fakePng, {
              status: 200,
              headers: {
                "Content-Type": "image/png",
                "Content-Length": String(fakePng.byteLength),
              },
            });
          },
        },
      },
    });

    const og1 = await worker.fetch("/og/en/signal/slug-one-sig-aaa111");
    assert.equal(og1.status, 200);
    assert.equal(og1.headers.get("x-radar-edge-cache"), "MISS");
    assert.equal(memCache.stats.puts, 1);

    const og2 = await worker.fetch("/og/en/signal/slug-two-sig-bbb222");
    assert.equal(og2.status, 200);
    assert.equal(
      og2.headers.get("x-radar-edge-cache"),
      "HIT",
      "Second distinct signal slug under /og/en/* must reuse the cached locale OG card"
    );
    assert.equal(memCache.stats.puts, 1);

    // HEAD /og/ja/... on cache miss issues HEAD (not GET) to ASSETS
    const headOg = await worker.fetch("/og/ja/signal/slug-three-sig-ccc333", {
      method: "HEAD",
    });
    assert.equal(headOg.status, 200);
    assert.equal(await headOg.text(), "");
    assert.equal(assetMethods.at(-1), "HEAD");

    // Degraded HTML variant on /:locale/signal/:id still preserves Vary: Accept without caching
    const degradedWorker = createTestWorkerHarness({
      fallbackFetch: async () =>
        new Response("<html>degraded</html>", {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "X-Radar-Degraded": "1",
          },
        }),
    });
    const degradedHtml = await degradedWorker.fetch(
      "/en/signal/some-slug-sig-degraded01",
      { headers: { Accept: "text/html" } }
    );
    assert.equal(degradedHtml.status, 200);
    assert.equal(degradedHtml.headers.get("cache-control"), "private, no-store");
    assert.equal(degradedHtml.headers.get("vary"), EDGE_VARIANT_VARY);

    // HEAD cache hit returns empty body cleanly
    const headHit = await worker.fetch("/og/en/signal/slug-one-sig-aaa111", {
      method: "HEAD",
    });
    assert.equal(headHit.status, 200);
    assert.equal(await headHit.text(), "");
    assert.equal(headHit.headers.get("x-radar-edge-cache"), "HIT");
  });

  it("7. cuts redundant full-table scan in refreshCorpusRuntimeSnapshot, guards concurrent newsletter double-submit, and drops dead exports/deps (P2-9 + P2-10)", async () => {
    const testD1 = createTestD1();
    await testD1.seedSignals([
      makeWave4Signal("sig-agg-1", {
        sourcePlatform: "trustmrr",
        score: 9.0,
        category: "revenue",
        dateKey: "2026-12-10",
      }),
      makeWave4Signal("sig-agg-2", {
        sourcePlatform: "trustmrr",
        score: 8.0,
        category: "launch",
        metricType: "heat",
        dateKey: "2026-12-09",
      }),
    ]);

    testD1.resetStats();
    const snap = await refreshCorpusRuntimeSnapshot(testD1.executor);
    // 5 statements inside the single read batch (collapsed score + source stats into 1 scan!)
    const sourceScanQueries = testD1.stats.sqlLog.filter((sql) =>
      /GROUP BY source_platform/i.test(sql)
    );
    assert.equal(
      sourceScanQueries.length,
      1,
      "refreshCorpusRuntimeSnapshot must aggregate score buckets and source stats in a single pass"
    );
    assert.equal(snap.corpusSize, 2);
    assert.equal(snap.corpusAvgScore, 8.5);
    const trustmrr = snap.hubDirectory.sources.find(
      (s) => s.platform === "trustmrr"
    );
    assert.ok(trustmrr);
    assert.equal(trustmrr.count, 2);
    assert.equal(trustmrr.revenueCount, 1);
    assert.equal(trustmrr.avgScore, 8.5);
    assert.equal(trustmrr.lastModifiedDate, "2026-12-10");

    // Concurrent newsletter double-submit: D1 reservation happens BEFORE Resend so only 1 email is sent
    setD1ForTests(testD1.executor);
    const worker = createTestWorkerHarness({
      env: { RESEND_API_KEY: "re_test_wave4_race" },
    });

    let resendCalls = 0;
    const mock = installFetchMock(async (url) => {
      assert.ok(url.includes("api.resend.com/emails"));
      resendCalls += 1;
      await new Promise((r) => setTimeout(r, 20));
      return jsonResponse({ id: `email_${resendCalls}` }, 200);
    });

    try {
      const [r1, r2] = await Promise.all([
        worker.fetch("/api/newsletter/subscribe", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": "203.0.113.71",
          },
          body: JSON.stringify({ email: "race@founder.dev", locale: "en" }),
        }),
        worker.fetch("/api/newsletter/subscribe", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": "203.0.113.72",
          },
          body: JSON.stringify({ email: "race@founder.dev", locale: "en" }),
        }),
      ]);
      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
      assert.equal(
        resendCalls,
        1,
        "Concurrent double-submit must send strictly 1 confirmation email via D1 pre-reservation"
      );
    } finally {
      mock.restore();
    }

    // Resend 502 rolls back the reserved row cleanly so retry succeeds
    const failMock = installFetchMock(() => jsonResponse({ error: "boom" }, 500));
    try {
      const failedRes = await worker.fetch("/api/newsletter/subscribe", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": "203.0.113.73",
        },
        body: JSON.stringify({ email: "retry@founder.dev", locale: "en" }),
      });
      assert.equal(failedRes.status, 502);
      assert.equal(
        testD1.findSubscriberByEmail("retry@founder.dev"),
        undefined,
        "Failed Resend delivery must roll back reserved pending row for immediate retry"
      );
    } finally {
      failMock.restore();
    }

    // Dead dependency & re-export hygiene
    const pkgJson = readFileSync(
      resolve(process.cwd(), "package.json"),
      "utf8"
    );
    assert.equal(pkgJson.includes("tailwind-merge"), false);

    const repoSrc = readFileSync(
      resolve(process.cwd(), "src/lib/signals-repo.ts"),
      "utf8"
    );
    assert.equal(
      repoSrc.includes('export { getLocalRawRecords }'),
      false,
      "signals-repo.ts must not statically re-export getLocalRawRecords"
    );
  });

  it("8. enforces streaming byte cap without Content-Length and cancels discarded ReadableStreams across gateway, Turnstile, OpsAlert & ZonePurge", async () => {
    // 8a. Streaming body WITHOUT Content-Length header cancels reader immediately when exceeding maxBytes
    let streamCancelled = false;
    let chunksPulled = 0;
    const oversizedStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled += 1;
        controller.enqueue(new Uint8Array(4096).fill(97)); // 'a' * 4096
      },
      cancel() {
        streamCancelled = true;
      },
    });
    const streamReq = new Request("https://radar.aibuildon.com/api/feedback", {
      method: "POST",
      body: oversizedStream,
      // @ts-expect-error Node fetch Request duplex flag for streaming body
      duplex: "half",
    });
    const parsedStream = await readBoundedJsonBody(streamReq, 8_192);
    assert.deepEqual(parsedStream, { ok: false, reason: "TOO_LARGE" });
    assert.equal(streamCancelled, true, "Oversized streaming body must be cancelled");
    assert.ok(chunksPulled <= 3, `Expected early abort <= 3 chunks, got ${chunksPulled}`);

    // Empty body handling: allowed on /api/revalidate, rejected otherwise
    const emptyReq1 = new Request("https://radar.aibuildon.com/api/revalidate", {
      method: "POST",
      body: "",
    });
    assert.deepEqual(
      await readBoundedJsonBody(emptyReq1, 1024, { allowEmpty: true }),
      { ok: true, data: {}, empty: true }
    );
    const emptyReq2 = new Request("https://radar.aibuildon.com/api/feedback", {
      method: "POST",
      body: "   ",
    });
    assert.deepEqual(await readBoundedJsonBody(emptyReq2, 1024), {
      ok: false,
      reason: "INVALID_JSON",
    });

    // Helper: create a Response whose body tracks cancel()
    const makeCancelTrackingResponse = (status: number) => {
      let cancelled = false;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("payload"));
        },
        cancel() {
          cancelled = true;
        },
      });
      return {
        response: new Response(body, { status }),
        wasCancelled: () => cancelled,
      };
    };

    // 8b. HEAD cache hit cancels cached GET body stream in gateway.ts
    const trackedHit = makeCancelTrackingResponse(200);
    setEdgeCacheForTests({
      match: async () => trackedHit.response,
      put: async () => {},
      delete: async () => true,
    });
    const worker = createTestWorkerHarness();
    const headRes = await worker.fetch("/en/daily/2026-12-10", {
      method: "HEAD",
    });
    assert.equal(headRes.status, 200);
    assert.equal(await headRes.text(), "");
    assert.equal(
      trackedHit.wasCancelled(),
      true,
      "HEAD cache hit must cancel unused cached Response.body"
    );

    // 8c. Turnstile non-2xx cancels upstream response body
    const trackedTurnstile = makeCancelTrackingResponse(503);
    const tsRes = await verifyOptionalTurnstileToken({
      payload: { turnstileToken: "valid_looking_token_1234567890" },
      headers: new Headers(),
      clientIp: "203.0.113.20",
      env: { TURNSTILE_SECRET_KEY: "secret_turnstile_key" },
      fetchImpl: async () => trackedTurnstile.response,
    });
    assert.equal(tsRes.ok, false);
    assert.equal(trackedTurnstile.wasCancelled(), true);

    // 8d. OpsAlert cancels webhook response body on both 200 and 500
    const trackedAlertOk = makeCancelTrackingResponse(200);
    const alertOk = await sendOpsAlert(
      {
        severity: "warning",
        source: "github-sync",
        code: "TEST_OK",
        title: "Test",
        summary: "Test",
      },
      {
        webhookUrl: "https://hooks.slack.com/services/T00/B00/XXXX",
        fetchImpl: async () => trackedAlertOk.response,
      }
    );
    assert.equal(alertOk.ok, true);
    assert.equal(trackedAlertOk.wasCancelled(), true);

    const trackedAlertErr = makeCancelTrackingResponse(500);
    const alertErr = await sendOpsAlert(
      {
        severity: "error",
        source: "github-sync",
        code: "TEST_ERR",
        title: "Test",
        summary: "Test",
      },
      {
        webhookUrl: "https://hooks.slack.com/services/T00/B00/XXXX",
        fetchImpl: async () => trackedAlertErr.response,
      }
    );
    assert.equal(alertErr.ok, false);
    assert.equal(trackedAlertErr.wasCancelled(), true);

    // 8e. Zone Purge non-2xx cancels upstream Cloudflare API response body
    const trackedPurgeErr = makeCancelTrackingResponse(429);
    const purgeRes = await purgeCloudflareZoneUrls({
      zoneId: "9362832a87915c51051ce6d7ac8bc992",
      apiToken: "cf_token_test",
      urls: ["https://radar.aibuildon.com/en/daily/2026-12-10"],
      fetchImpl: async () => trackedPurgeErr.response,
    });
    assert.equal(purgeRes.ok, false);
    assert.equal(trackedPurgeErr.wasCancelled(), true);
  });

  it("9. guards existing unsubscribed subscriber concurrent re-subscribe race and rolls back state on Resend 502", async () => {
    const testD1 = createTestD1();
    const oldTokenA = "a".repeat(48);
    const oldTokenB = "b".repeat(48);
    await testD1.seedSubscribers([
      {
        id: "sub_unsub_race",
        email: "comeback@founder.dev",
        locale: "zh",
        status: "unsubscribed",
        unsubscribeToken: oldTokenA,
        confirmToken: null,
        confirmSentAt: null,
      },
      {
        id: "sub_unsub_fail",
        email: "rollback@founder.dev",
        locale: "ja",
        status: "unsubscribed",
        unsubscribeToken: oldTokenB,
        confirmToken: null,
        confirmSentAt: null,
      },
    ]);
    setD1ForTests(testD1.executor);

    const worker = createTestWorkerHarness({
      env: { RESEND_API_KEY: "re_test_wave4_resub" },
    });

    // 9a. Two concurrent re-subscribe requests for an existing unsubscribed row send strictly 1 email
    let sentCount = 0;
    const okMock = installFetchMock(async () => {
      sentCount += 1;
      await new Promise((r) => setTimeout(r, 15));
      return jsonResponse({ id: `resub_${sentCount}` }, 200);
    });
    try {
      const [a, b] = await Promise.all([
        worker.fetch("/api/newsletter/subscribe", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": "203.0.113.81",
          },
          body: JSON.stringify({ email: "comeback@founder.dev", locale: "en" }),
        }),
        worker.fetch("/api/newsletter/subscribe", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": "203.0.113.82",
          },
          body: JSON.stringify({ email: "comeback@founder.dev", locale: "en" }),
        }),
      ]);
      assert.equal(a.status, 200);
      assert.equal(b.status, 200);
      assert.equal(
        sentCount,
        1,
        "Concurrent re-subscribe on existing row must fire strictly 1 Resend call"
      );
      const row = testD1.findSubscriberByEmail("comeback@founder.dev")!;
      assert.equal(row.status, "pending");
      assert.equal(row.locale, "en");
      assert.notEqual(row.unsubscribeToken, oldTokenA);
    } finally {
      okMock.restore();
    }

    // 9b. Resend 502 rolls back existing unsubscribed row completely (status, locale, token, confirm_sent_at)
    const errMock = installFetchMock(() => jsonResponse({ error: "down" }, 500));
    try {
      const res502 = await worker.fetch("/api/newsletter/subscribe", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": "203.0.113.83",
        },
        body: JSON.stringify({ email: "rollback@founder.dev", locale: "en" }),
      });
      assert.equal(res502.status, 502);
      const restored = testD1.findSubscriberByEmail("rollback@founder.dev")!;
      assert.equal(restored.status, "unsubscribed");
      assert.equal(restored.locale, "ja");
      assert.equal(restored.unsubscribeToken, oldTokenB);
      assert.equal(restored.confirmSentAt, null);
    } finally {
      errMock.restore();
    }
  });

  it("10. verifies post-deploy dynamic probe, SSR modal tree-shaking guard, and package-lock consistency", () => {
    const postPublishSrc = readFileSync(
      resolve(process.cwd(), "scripts/post-deploy-publish.ts"),
      "utf8"
    );
    assert.ok(
      postPublishSrc.includes("`${siteUrl}/en/daily/${dateKey}`"),
      "post-deploy-publish.ts must verify genuine dynamic /en/daily/:date instead of staticized /llms.txt"
    );

    for (const rel of [
      "src/components/islands/LazyFeedbackModal.tsx",
      "src/components/islands/LazyXShareModal.tsx",
    ]) {
      const src = readFileSync(resolve(process.cwd(), rel), "utf8");
      assert.ok(
        src.includes("import.meta.env.SSR"),
        `${rel} must guard dynamic modal import with import.meta.env.SSR so dist/server stays lean`
      );
    }

    const pkgLock = readFileSync(
      resolve(process.cwd(), "package-lock.json"),
      "utf8"
    );
    assert.equal(
      pkgLock.includes('"tailwind-merge"'),
      false,
      "package-lock.json must stay in sync with package.json (zero tailwind-merge) so GitHub Actions npm ci succeeds"
    );
  });
});
