import "./helpers/env-guard";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { setD1ForTests } from "../src/db/d1";
import { LOCALES } from "../src/i18n/config";
import {
  buildFallbackSnapshotFromLocalDataset,
  clearBuildSnapshotMemoryCache,
  getSnapshotHomePayload,
  getSnapshotNonEmptySources,
  getSnapshotNonEmptyTopics,
  getSnapshotSourceHubPayload,
  getSnapshotTopicHubPayload,
  setInjectedBuildSnapshot,
} from "../src/lib/build-snapshot";
import type { D1SignalWriteRecord } from "../src/lib/d1-write-helpers";
import {
  EDGE_TTL_12_HOURS,
  EDGE_TTL_30_DAYS,
  EDGE_TTL_FAST_404,
  setEdgeCacheForTests,
} from "../src/lib/edge-cache";
import {
  buildEdgeWarmupUrls,
  warmEdgeCacheUrls,
} from "../src/lib/revalidate";
import {
  clearSignalsRepoMemoryCache,
  computePlatformHeatTieBreaker,
  DAILY_PLATFORM_SOFT_CAPS,
  DAILY_PRIORITY_PLATFORM_FLOORS,
  detectAppStoreRegion,
  getRadarPayload,
  getRecentLocalizedSignals,
  resolveDailyArchivePayload,
  selectBalancedDailyRows,
  trimRadarPayloadForClient,
  WORKER_DAILY_DISPLAY_ITEMS_LIMIT,
  WORKER_DAILY_SCAN_ITEMS_LIMIT,
} from "../src/lib/signals-repo";
import { resetOfflineTestGuard } from "./helpers/env-guard";
import {
  createMemoryEdgeCache,
  createTestD1,
  createTestWorkerHarness,
} from "./helpers/mock-db";

const CJK_RE = /[\u4e00-\u9fff\u3040-\u30ff]/;

function makeProdSignal(
  id: string,
  overrides: Partial<D1SignalWriteRecord> = {}
): D1SignalWriteRecord {
  const dateKey = overrides.dateKey ?? "2026-12-04";
  return {
    id,
    dateKey,
    titleZh: overrides.titleZh ?? `商业信号 ${id}`,
    titleOrig: overrides.titleOrig ?? `Verified SaaS Signal ${id}`,
    category: overrides.category ?? "revenue",
    whatItIs: overrides.whatItIs ?? "Automated B2B SaaS billing workflow.",
    businessSignal: overrides.businessSignal ?? "$18k MRR verified via Stripe.",
    indieTakeaway: overrides.indieTakeaway ?? "Focus on vertical compliance.",
    metricsBadge: overrides.metricsBadge ?? "$18k MRR",
    metricType: overrides.metricType ?? "revenue",
    tags: overrides.tags ?? ["#MicroSaaS", "#Stripe"],
    topics: overrides.topics ?? ["micro-saas", "stripe"],
    translations: overrides.translations ?? {
      en: {
        title: `Verified SaaS Signal ${id}`,
        whatItIs: "Automated B2B SaaS billing workflow.",
        businessSignal: "$18k MRR verified via Stripe.",
        indieTakeaway: "Focus on vertical compliance.",
        metricsBadge: "$18k MRR",
        tags: ["#MicroSaaS", "#Stripe"],
      },
      ja: {
        title: `検証済みSaaSシグナル ${id}`,
        whatItIs: "B2B請求自動化ワークフロー。",
        businessSignal: "MRR $18k達成。",
        indieTakeaway: "特化型コンプライアンスを狙う。",
        metricsBadge: "$18k MRR",
        tags: ["#個人開発", "#Stripe"],
      },
    },
    score: overrides.score ?? 9.0,
    isTopPick: overrides.isTopPick ?? true,
    sourcePlatform: overrides.sourcePlatform ?? "trustmrr",
    sourceSublabel: overrides.sourceSublabel ?? "TrustMRR 实名榜",
    sourceUrl: overrides.sourceUrl ?? `https://trustmrr.com/startup/${id}`,
    publishedAt: overrides.publishedAt ?? `${dateKey}T01:00:00Z`,
  };
}

describe("Worker Production 500/503 Hardening, 4-in-1 / 5-in-1 D1 Batching & Cache Isolation", () => {
  beforeEach(() => {
    resetOfflineTestGuard();
    setD1ForTests(null);
    setEdgeCacheForTests(null);
    clearSignalsRepoMemoryCache();
    clearBuildSnapshotMemoryCache();
  });

  afterEach(() => {
    setD1ForTests(null);
    setEdgeCacheForTests(null);
    clearSignalsRepoMemoryCache();
    clearBuildSnapshotMemoryCache();
    resetOfflineTestGuard();
  });

  it("1. serves .md, Accept: text/markdown, sitemap.xml, sitemaps/*.xml, feed.xml, and llms*.txt natively in Hono Worker with zero CJK leaks in EN", async () => {
    const testD1 = createTestD1();
    await testD1.seedSignals([
      makeProdSignal("sig-20261204-01"),
      makeProdSignal("sig-20261204-02", {
        category: "launch",
        metricType: "heat",
        metricsBadge: "PH #1",
        sourcePlatform: "producthunt",
      }),
    ]);
    setD1ForTests(testD1.executor);

    const memCache = createMemoryEdgeCache();
    setEdgeCacheForTests(memCache);
    const worker = createTestWorkerHarness();

    // Explicit .md twin (30d public cache, zero CJK on /en)
    const explicitMd = await worker.fetch("/en/signal/sig-20261204-01.md");
    assert.equal(explicitMd.status, 200);
    assert.equal(
      explicitMd.headers.get("content-type"),
      "text/markdown; charset=utf-8"
    );
    assert.equal(explicitMd.headers.get("cache-control"), EDGE_TTL_30_DAYS);
    assert.equal(explicitMd.headers.get("x-robots-tag"), "noindex");
    const explicitMdText = await explicitMd.text();
    assert.ok(explicitMdText.includes("# ["));
    assert.equal(CJK_RE.test(explicitMdText), false);

    // HEAD request on negotiated Markdown returns empty body while preserving headers
    const headMd = await worker.fetch("/en/signal/sig-20261204-01", {
      method: "HEAD",
      headers: { accept: "text/markdown" },
    });
    assert.equal(headMd.status, 200);
    assert.equal(await headMd.text(), "");
    assert.equal(headMd.headers.get("cdn-cache-control"), "no-store");

    // Sitemap, Feeds, and LLMs endpoints attach 12h cache & security headers
    for (const path12h of [
      "/sitemap.xml",
      "/sitemaps/core.xml",
      "/sitemaps/signals-0.xml",
      "/llms.txt",
      "/llms-full.txt",
      "/en/llms.txt",
      "/en/llms-full.txt",
      "/en/feed.xml",
    ]) {
      const res = await worker.fetch(path12h);
      assert.equal(res.status, 200, `Expected 200 on ${path12h}`);
      assert.equal(res.headers.get("cache-control"), EDGE_TTL_12_HOURS);
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      const text = await res.text();
      if (path12h !== "/llms.txt") {
        assert.equal(
          CJK_RE.test(text),
          false,
          `CJK leaked into English/XML endpoint ${path12h}`
        );
      }
    }
  });

  it("2. executes 4-in-1 d1.batch for /:locale/daily/:date, balances 8-source floors/caps (PH>=10, HN>=10, AppStore US5+JP5), returns 404 on unarchived dates, and returns 503 on D1 failure", async () => {
    assert.equal(WORKER_DAILY_DISPLAY_ITEMS_LIMIT, 60);
    assert.ok(WORKER_DAILY_SCAN_ITEMS_LIMIT >= 140);
    assert.equal(DAILY_PRIORITY_PLATFORM_FLOORS.producthunt, 10);
    assert.equal(DAILY_PRIORITY_PLATFORM_FLOORS.hackernews, 10);
    assert.equal(DAILY_PRIORITY_PLATFORM_FLOORS.appstore, 10);
    assert.equal(DAILY_PLATFORM_SOFT_CAPS.appstore, 10);

    // Verify platform heat tie-breaker parses PH ranks, AppStore ranks, and HN points/comments accurately
    assert.ok(
      computePlatformHeatTieBreaker({
        id: "ph-1",
        category: "launch",
        score: 7.8,
        sourcePlatform: "producthunt",
        sourceSublabel: "PH Top #1",
      }) >
        computePlatformHeatTieBreaker({
          id: "ph-15",
          category: "launch",
          score: 7.8,
          sourcePlatform: "producthunt",
          sourceSublabel: "PH Top #15",
        })
    );
    assert.ok(
      computePlatformHeatTieBreaker({
        id: "as-2",
        category: "revenue",
        score: 8.7,
        sourcePlatform: "appstore",
        sourceSublabel: "日区健康畅销 #2",
      }) >
        computePlatformHeatTieBreaker({
          id: "as-41",
          category: "revenue",
          score: 8.7,
          sourcePlatform: "appstore",
          sourceSublabel: "日区效率畅销 #41",
        })
    );
    assert.ok(
      computePlatformHeatTieBreaker({
        id: "hn-hot",
        category: "launch",
        score: 7.8,
        source_platform: "hackernews",
        metrics_badge: "▲ 280 HN · 💬 90",
      }) >
        computePlatformHeatTieBreaker({
          id: "hn-cold",
          category: "launch",
          score: 7.8,
          source_platform: "hackernews",
          metrics_badge: "▲ 12 HN · 💬 3",
        })
    );

    // Verify selectBalancedDailyRows preserves diverse categories instead of letting 1 category monopolize
    const skewed = [
      ...Array.from({ length: 40 }, (_, i) => ({
        id: `gh-${i}`,
        category: "ai_trend",
        score: 9.5 - i * 0.01,
      })),
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `tm-${i}`,
        category: "revenue",
        score: 7.5 - i * 0.01,
      })),
    ];
    const balanced = selectBalancedDailyRows(skewed, 20);
    assert.equal(balanced.length, 20);
    assert.ok(
      balanced.some((r) => r.category === "revenue"),
      "Balanced daily selector must reserve slots for minority categories"
    );

    // Verify Pass 4 soft-cap relaxation: single-platform corpus still fills all 60 slots cleanly
    const singlePlatform70 = Array.from({ length: 70 }, (_, i) => ({
      id: `only-gh-${i + 1}`,
      category: "ai_trend",
      score: Number((9.5 - i * 0.02).toFixed(2)),
      source_platform: "github",
    }));
    assert.equal(selectBalancedDailyRows(singlePlatform70, 60).length, 60);

    // Verify production-like 110-row day across all 8 sources:
    // - 16 high-score App Store rows (8 US + 8 JP) must be capped at 10 (exact 5 US + 5 JP)
    // - PH and HN must each get >= 10 with top-10 hottest entries
    // - TrustMRR, Acquire, IH, GitHub, Reddit all keep their floors & 4 categories >= 10
    const realisticDay = [
      ...Array.from({ length: 8 }, (_, i) => ({
        id: `as-us-${i + 1}`,
        category: "revenue",
        score: Number((9.3 - i * 0.02).toFixed(2)),
        source_platform: "appstore",
        source_sublabel: `美区效率畅销 #${i + 1}`,
      })),
      ...Array.from({ length: 8 }, (_, i) => ({
        id: `as-jp-${i + 1}`,
        category: "revenue",
        score: Number((9.25 - i * 0.02).toFixed(2)),
        source_platform: "appstore",
        source_sublabel: `日区健康畅销 #${i + 1}`,
      })),
      ...Array.from({ length: 7 }, (_, i) => ({
        id: `tm-${i + 1}`,
        category: "revenue",
        score: Number((8.9 - i * 0.05).toFixed(2)),
        source_platform: "trustmrr",
      })),
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `acq-${i + 1}`,
        category: "revenue",
        score: Number((9.4 - i * 0.08).toFixed(2)),
        source_platform: "acquire",
      })),
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `ih-${i + 1}`,
        category: i % 2 === 0 ? "revenue" : "pain_point",
        score: Number((8.6 - i * 0.1).toFixed(2)),
        source_platform: "indiehackers",
      })),
      ...Array.from({ length: 18 }, (_, i) => ({
        id: `gh-${i + 1}`,
        category: "ai_trend",
        score: Number((9.2 - i * 0.04).toFixed(2)),
        source_platform: "github",
      })),
      ...Array.from({ length: 15 }, (_, i) => ({
        id: `rd-${i + 1}`,
        category: "pain_point",
        score: Number((8.5 - i * 0.08).toFixed(2)),
        source_platform: "reddit",
      })),
      // Deliberately reverse PH ranks (#15 down to #1) all tied at 7.8 to prove top #1..#10 win
      ...Array.from({ length: 15 }, (_, i) => {
        const rank = 15 - i;
        return {
          id: `ph-rank-${rank}`,
          category: "launch",
          score: 7.8,
          source_platform: "producthunt",
          source_sublabel: `PH Top #${rank}`,
          metrics_badge: `PH Daily #${rank}`,
        };
      }),
      // Deliberately put low-heat HN first and hottest HN last, all tied at 7.8
      ...Array.from({ length: 14 }, (_, i) => {
        const pts = (i + 1) * 20;
        const cmts = (i + 1) * 5;
        return {
          id: `hn-pts-${pts}`,
          category: "launch",
          score: 7.8,
          source_platform: "hackernews",
          source_sublabel: "Show HN",
          metrics_badge: `▲ ${pts} HN · 💬 ${cmts}`,
        };
      }),
    ];

    const balanced60 = selectBalancedDailyRows(
      realisticDay,
      WORKER_DAILY_DISPLAY_ITEMS_LIMIT
    );
    assert.equal(balanced60.length, 60);

    const pickedPh = balanced60.filter(
      (r) => r.source_platform === "producthunt"
    );
    const pickedHn = balanced60.filter(
      (r) => r.source_platform === "hackernews"
    );
    const pickedAppStore = balanced60.filter(
      (r) => r.source_platform === "appstore"
    );
    const pickedAppStoreUs = pickedAppStore.filter(
      (r) => detectAppStoreRegion(r) === "us"
    );
    const pickedAppStoreJp = pickedAppStore.filter(
      (r) => detectAppStoreRegion(r) === "jp"
    );

    assert.ok(
      pickedPh.length >= 10,
      `Expected >= 10 Product Hunt items, got ${pickedPh.length}`
    );
    assert.ok(
      pickedHn.length >= 10,
      `Expected >= 10 Hacker News items, got ${pickedHn.length}`
    );
    assert.equal(
      pickedAppStore.length,
      10,
      "App Store soft cap must hold at 10 when other sources can fill remaining slots"
    );
    assert.equal(pickedAppStoreUs.length, 5, "App Store must select exact 5 US items");
    assert.equal(pickedAppStoreJp.length, 5, "App Store must select exact 5 JP items");
    assert.ok(balanced60.filter((r) => r.source_platform === "trustmrr").length >= 4);
    assert.ok(balanced60.filter((r) => r.source_platform === "acquire").length >= 4);
    assert.ok(balanced60.filter((r) => r.source_platform === "indiehackers").length >= 3);
    assert.ok(balanced60.filter((r) => r.source_platform === "github").length >= 8);
    assert.ok(balanced60.filter((r) => r.source_platform === "reddit").length >= 6);

    const phTop10Ids = new Set(pickedPh.slice(0, 10).map((r) => r.id));
    for (let rank = 1; rank <= 10; rank += 1) {
      assert.ok(
        phTop10Ids.has(`ph-rank-${rank}`),
        `Expected PH Top #${rank} to be selected among top 10 PH slots`
      );
    }

    const hnTop10Ids = new Set(pickedHn.slice(0, 10).map((r) => r.id));
    for (let idx = 5; idx <= 14; idx += 1) {
      assert.ok(
        hnTop10Ids.has(`hn-pts-${idx * 20}`),
        `Expected hot HN (${idx * 20} pts) to be selected among top 10 HN slots`
      );
    }

    for (const cat of ["revenue", "launch", "pain_point", "ai_trend"]) {
      const catCount = balanced60.filter((r) => r.category === cat).length;
      assert.ok(
        catCount >= 10,
        `Expected category ${cat} to keep >= 10 slots at cap=60, got ${catCount}`
      );
    }

    const testD1 = createTestD1();
    await testD1.seedSignals([
      ...Array.from({ length: 7 }, (_, i) =>
        makeProdSignal(`sig-d1-asus-${i + 1}`, {
          dateKey: "2026-12-04",
          category: "revenue",
          metricType: "revenue",
          sourcePlatform: "appstore",
          sourceSublabel: `美区工具畅销 #${i + 1}`,
          score: Number((9.3 - i * 0.03).toFixed(2)),
        })
      ),
      ...Array.from({ length: 7 }, (_, i) =>
        makeProdSignal(`sig-d1-asjp-${i + 1}`, {
          dateKey: "2026-12-04",
          category: "revenue",
          metricType: "revenue",
          sourcePlatform: "appstore",
          sourceSublabel: `日区健康畅销 #${i + 1}`,
          score: Number((9.2 - i * 0.03).toFixed(2)),
        })
      ),
      ...Array.from({ length: 5 }, (_, i) =>
        makeProdSignal(`sig-d1-tm-${i + 1}`, {
          dateKey: "2026-12-04",
          category: "revenue",
          metricType: "revenue",
          sourcePlatform: "trustmrr",
          score: Number((8.9 - i * 0.04).toFixed(2)),
        })
      ),
      ...Array.from({ length: 4 }, (_, i) =>
        makeProdSignal(`sig-d1-acq-${i + 1}`, {
          dateKey: "2026-12-04",
          category: "revenue",
          metricType: "revenue",
          sourcePlatform: "acquire",
          score: Number((9.0 - i * 0.05).toFixed(2)),
        })
      ),
      ...Array.from({ length: 3 }, (_, i) =>
        makeProdSignal(`sig-d1-ih-${i + 1}`, {
          dateKey: "2026-12-04",
          category: "pain_point",
          metricType: "pain",
          sourcePlatform: "indiehackers",
          score: Number((8.3 - i * 0.05).toFixed(2)),
        })
      ),
      ...Array.from({ length: 14 }, (_, i) =>
        makeProdSignal(`sig-d1-gh-${i + 1}`, {
          dateKey: "2026-12-04",
          category: "ai_trend",
          metricType: "heat",
          sourcePlatform: "github",
          score: Number((9.1 - i * 0.04).toFixed(2)),
        })
      ),
      ...Array.from({ length: 14 }, (_, i) =>
        makeProdSignal(`sig-d1-rd-${i + 1}`, {
          dateKey: "2026-12-04",
          category: "pain_point",
          metricType: "pain",
          sourcePlatform: "reddit",
          score: Number((8.5 - i * 0.05).toFixed(2)),
        })
      ),
      ...Array.from({ length: 13 }, (_, i) =>
        makeProdSignal(`sig-d1-ph-${i + 1}`, {
          dateKey: "2026-12-04",
          category: "launch",
          metricType: "heat",
          sourcePlatform: "producthunt",
          sourceSublabel: `PH Top #${13 - i}`,
          metricsBadge: `PH Daily #${13 - i}`,
          score: 7.8,
        })
      ),
      ...Array.from({ length: 12 }, (_, i) =>
        makeProdSignal(`sig-d1-hn-${i + 1}`, {
          dateKey: "2026-12-04",
          category: "launch",
          metricType: "heat",
          sourcePlatform: "hackernews",
          sourceSublabel: "Show HN",
          metricsBadge: `▲ ${(i + 1) * 25} HN · 💬 ${(i + 1) * 4}`,
          score: 7.8,
        })
      ),
    ]);
    setD1ForTests(testD1.executor);
    testD1.resetStats();

    const dayOk = await resolveDailyArchivePayload("en", "2026-12-04");
    assert.equal(dayOk.status, "ok");
    assert.equal(
      testD1.stats.batchCount,
      1,
      "Daily archive SSR must execute in a single 4-in-1 d1.batch RTT"
    );
    assert.equal(testD1.stats.queryCount, 0);
    assert.equal(dayOk.payload.items.length, 60);
    assert.ok(
      dayOk.payload.items.filter((i) => i.sourcePlatform === "producthunt")
        .length >= 10,
      "D1 daily archive must guarantee >= 10 Product Hunt items when available"
    );
    assert.ok(
      dayOk.payload.items.filter((i) => i.sourcePlatform === "hackernews")
        .length >= 10,
      "D1 daily archive must guarantee >= 10 Hacker News items when available"
    );
    const d1AppStore = dayOk.payload.items.filter(
      (i) => i.sourcePlatform === "appstore"
    );
    assert.equal(
      d1AppStore.length,
      10,
      "D1 daily archive must enforce App Store soft cap of 10 (5 US + 5 JP)"
    );
    assert.equal(
      d1AppStore.filter((i) => detectAppStoreRegion(i) === "us").length,
      5
    );
    assert.equal(
      d1AppStore.filter((i) => detectAppStoreRegion(i) === "jp").length,
      5
    );
    const trimmedDay = trimRadarPayloadForClient(dayOk.payload);
    assert.equal(
      CJK_RE.test(JSON.stringify(trimmedDay.items)),
      false,
      "Trimmed EN daily archive payload must never leak CJK"
    );

    // Unarchived plausible date -> genuine not_found (404 + noindex, NOT silently falling back to latest day!)
    const dayMissing = await resolveDailyArchivePayload("en", "2026-06-01");
    assert.equal(dayMissing.status, "not_found");

    // D1 transient failure on uncached archive date -> status: "error" (503 Service Unavailable)
    testD1.setThrowOnQuery(true);
    const dayErr = await resolveDailyArchivePayload("en", "2026-07-15");
    assert.equal(dayErr.status, "error");
  });

  it("3. hydrates static SSG Home, Topic Hub & Source Hub payloads from virtual/injected BuildSnapshotData with 0 runtime D1 queries", async () => {
    const fallbackSnap = buildFallbackSnapshotFromLocalDataset();
    setInjectedBuildSnapshot(fallbackSnap);

    const testD1 = createTestD1({ throwOnQuery: true });
    setD1ForTests(testD1.executor);

    // Even when D1 is set to throw on any query, SSG snapshot readers must succeed with 0 D1 calls!
    const nonEmptyTopics = getSnapshotNonEmptyTopics();
    const nonEmptySources = getSnapshotNonEmptySources();
    assert.ok(nonEmptyTopics.length >= 4);
    assert.ok(nonEmptySources.length >= 3);
    assert.equal(
      nonEmptySources.includes("acquire"),
      false,
      "0-item source in snapshot must be omitted so Astro skips generating thin HTML"
    );

    for (const locale of LOCALES) {
      const home = getSnapshotHomePayload(locale);
      assert.equal(home.activeDate, fallbackSnap.activeDate);
      assert.ok(home.items.length >= 5);

      const topicPayload = getSnapshotTopicHubPayload(
        locale,
        nonEmptyTopics[0]!
      );
      assert.ok(topicPayload && topicPayload.items.length >= 1);

      const sourcePayload = getSnapshotSourceHubPayload(
        locale,
        nonEmptySources[0]!
      );
      assert.ok(sourcePayload && sourcePayload.items.length >= 1);

      if (locale === "en") {
        const trimmedHome = trimRadarPayloadForClient(home);
        assert.equal(CJK_RE.test(JSON.stringify(trimmedHome.items)), false);
      }
    }

    assert.equal(getSnapshotSourceHubPayload("en", "acquire"), null);
    assert.equal(testD1.stats.queryCount + testD1.stats.batchCount, 0);
  });

  it("4. warms edge cache URLs safely and enforces 404 fast-TTL on unknown SSR routes without poisoning 30d/12h caches", async () => {
    const warmupUrls = buildEdgeWarmupUrls({
      siteUrl: "https://radar.aibuildon.com",
      dateKey: "2026-12-04",
    });
    assert.equal(
      warmupUrls.includes("https://radar.aibuildon.com/en"),
      false,
      "Static SSG homepages must NOT waste dynamic edge warmup budget"
    );
    assert.ok(
      warmupUrls.includes("https://radar.aibuildon.com/zh/daily/2026-12-04")
    );
    assert.equal(
      warmupUrls.includes("https://radar.aibuildon.com/sitemap.xml"),
      false,
      "Staticized sitemaps must NOT waste dynamic edge warmup budget"
    );

    const warmedRes = await warmEdgeCacheUrls({
      urls: warmupUrls.slice(0, 4),
      concurrency: 2,
      delayBetweenRequestsMs: 0,
      fetchImpl: async () => new Response("ok", { status: 200 }),
    });
    assert.equal(warmedRes.succeeded, 4);

    // Verify 404 from Astro SSR fallback gets downgraded from 30d to EDGE_TTL_FAST_404 + X-Robots-Tag: noindex
    const memCache = createMemoryEdgeCache();
    setEdgeCacheForTests(memCache);
    const worker = createTestWorkerHarness({
      fallbackFetch: async () =>
        new Response("Not Found Archive", {
          status: 404,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        }),
    });

    const archive404 = await worker.fetch("/en/daily/2026-02-15");
    assert.equal(archive404.status, 404);
    assert.equal(archive404.headers.get("cache-control"), EDGE_TTL_FAST_404);
    assert.equal(archive404.headers.get("x-robots-tag"), "noindex");

    // Verify getRecentLocalizedSignals and getRadarPayload work seamlessly on D1
    const testD1 = createTestD1();
    await testD1.seedSignals([makeProdSignal("sig-recent-check-1")]);
    setD1ForTests(testD1.executor);

    const recentEn = await getRecentLocalizedSignals("en", 10);
    assert.equal(recentEn.degraded, false);
    assert.equal(recentEn.items.length, 1);

    const radarEn = await getRadarPayload("en", "2026-12-04");
    assert.equal(radarEn.storageMode, "d1");
    assert.equal(radarEn.items.length, 1);

    // Ensure retired legacy files stay permanently deleted
    for (const retiredPath of [
      "src/middleware.ts",
      "src/lib/worker-native-html.ts",
      "src/lib/worker-native-routes.ts",
      "public/afr-native.js",
      "src/db/index.ts",
      "src/db/schema.ts",
      "next.config.ts",
      "vite.config.ts",
    ]) {
      assert.equal(
        (() => {
          try {
            readFileSync(resolve(process.cwd(), retiredPath));
            return true;
          } catch {
            return false;
          }
        })(),
        false,
        `Retired file ${retiredPath} must stay deleted`
      );
    }
  });
});
