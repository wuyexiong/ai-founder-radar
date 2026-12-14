import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  isPlausibleArchiveDate,
  isRecentOrNearFutureArchiveDate,
  MIN_ARCHIVE_DATE,
} from "../src/i18n/config";
import {
  EDGE_TTL_FAST_404,
  EDGE_TTL_RECENT_ARCHIVE_404,
  resolveEdgeCachePolicy,
  setEdgeCacheForTests,
} from "../src/lib/edge-cache";
import { buildLlmsTxt } from "../src/lib/feeds";
import { buildDigestContent } from "../src/lib/newsletter";
import {
  buildFallbackWeeklyEditorial,
  buildWeeklyRevenueMarkdownTwin,
  buildWeeklyRevenueReportData,
  getIsoWeekInfo,
  hydrateWeeklyRevenueReport,
  isValidIsoWeekKey,
  parseSignalRevenueMetrics,
  type StoredWeeklyRevenueReport,
} from "../src/lib/revenue-report";
import {
  buildIndexNowUrlList,
  collectWebDeployStaticPurgePaths,
} from "../src/lib/revalidate";
import {
  buildWeeklyRevenueJsonLd,
  buildWeeklyRevenueMetadata,
} from "../src/lib/seo";
import {
  buildSitemapShardEntriesFromData,
  buildSitemapShardsFromData,
} from "../src/lib/sitemaps";
import type { RawSignalRecord } from "../src/lib/signals-repo";
import { syncCompletedWeeklyRevenueReports } from "../src/lib/weekly-report-sync";
import { pullSnapshotFromD1 } from "../scripts/pull-d1-build-snapshot";
import type { D1SignalWriteRecord } from "../src/lib/d1-write-helpers";
import {
  createMemoryEdgeCache,
  createTestD1,
  createTestWorkerHarness,
} from "./helpers/mock-db";

function makeSampleD1Signal(
  id: string,
  overrides: Partial<D1SignalWriteRecord> = {}
): D1SignalWriteRecord {
  return {
    id,
    dateKey: "2026-12-10",
    titleZh: "AutoReels 月入 $18.9k",
    titleOrig: "AutoReels revenue: $18,900 in the last 30 days",
    category: "revenue",
    whatItIs: "AI 短视频自动化工具",
    businessSignal: "Stripe 实连月入 $18.9k",
    indieTakeaway: "垂直短视频工作流",
    metricsBadge: "$18.9k MRR",
    metricType: "revenue",
    tags: ["#MicroSaaS"],
    topics: ["micro-saas"],
    seoSlug: `sample-${id}`,
    translations: {
      en: {
        title: `Sample ${id} revenue case`,
        whatItIs: "AI workflow SaaS",
        businessSignal: "Verified recurring revenue",
        indieTakeaway: "Replicable micro-SaaS wedge",
        metricsBadge: overrides.metricsBadge ?? "$18.9k MRR",
        tags: ["#MicroSaaS"],
      },
    },
    score: 8.8,
    isTopPick: true,
    sourcePlatform: "trustmrr",
    sourceSublabel: "TrustMRR",
    sourceUrl: `https://trustmrr.com/startup/${id}`,
    publishedAt: "2026-12-10T07:00:00.000Z",
    ...overrides,
  };
}

const CJK_RE = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/;

function makeRawRevenueRecord(
  id: string,
  overrides: Partial<RawSignalRecord> = {}
): RawSignalRecord {
  return {
    id,
    dateKey: "2026-12-10",
    titleZh: "AutoReels 靠 AI 短视频达到月入 $18.9k",
    titleOrig: "AutoReels revenue: $20,670 in the last 30 days",
    category: "revenue",
    whatItIs: "AI 短视频自动化工具",
    businessSignal: "Stripe 实连 30 天营收 $20,670，月订阅制",
    indieTakeaway: "垂直短视频工作流仍具强付费转化",
    metricsBadge: "$18.9k MRR",
    metricType: "revenue",
    tags: ["#MicroSaaS", "#AI"],
    topics: ["micro-saas", "creator-tools"],
    seoSlug: `autoreels-${id}`,
    score: 9.1,
    isTopPick: true,
    sourcePlatform: "trustmrr",
    sourceSublabel: "TrustMRR",
    sourceUrl: `https://trustmrr.com/startup/${id}`,
    publishedAt: "2026-12-10T07:00:00.000Z",
    translations: {
      en: {
        title: "AutoReels hits $18.9k MRR with AI faceless video workflows",
        whatItIs: "Automated AI video generator for short-form creators.",
        businessSignal: "Stripe-verified $20,670 revenue in the last 30 days.",
        indieTakeaway: "Workflow-specific video niches convert quickly.",
        metricsBadge: "$18.9k MRR",
        tags: ["#MicroSaaS", "#AI"],
      },
      ja: {
        title: "AutoReels が AI ショート動画で月商 $18.9k を達成",
        whatItIs: "ショート動画向けの AI 自動生成ツール。",
        businessSignal: "Stripe 検証済みの直近 30 日売上 $20,670。",
        indieTakeaway: "特化型ワークフローは課金転換率が高い。",
        metricsBadge: "$18.9k MRR",
        tags: ["#MicroSaaS", "#AI"],
      },
    },
    ...overrides,
  };
}

describe("Daily Archive 404 Hardening (2026-12-08 Audit Fixes)", () => {
  afterEach(() => {
    setEdgeCacheForTests(null);
  });

  it("tightens MIN_ARCHIVE_DATE to 2026-11-22 (preserving local-signals fallback) and identifies active ±48h archive dates", () => {
    assert.equal(MIN_ARCHIVE_DATE, "2026-11-22");
    const fixedNow = Date.parse("2026-12-14T12:00:00Z");

    assert.equal(isPlausibleArchiveDate("2026-11-21", fixedNow), false);
    assert.equal(isPlausibleArchiveDate("2026-11-12", fixedNow), false);
    assert.equal(isPlausibleArchiveDate("2026-11-22", fixedNow), true);
    assert.equal(isPlausibleArchiveDate("2026-11-23", fixedNow), true);
    assert.equal(isPlausibleArchiveDate("2026-12-15", fixedNow), true);
    assert.equal(isPlausibleArchiveDate("2026-12-17", fixedNow), false);

    assert.equal(isRecentOrNearFutureArchiveDate("2026-11-25", fixedNow), false);
    assert.equal(isRecentOrNearFutureArchiveDate("2026-12-12", fixedNow), false);
    assert.equal(isRecentOrNearFutureArchiveDate("2026-12-13", fixedNow), true);
    assert.equal(isRecentOrNearFutureArchiveDate("2026-12-14", fixedNow), true);
    assert.equal(isRecentOrNearFutureArchiveDate("2026-12-15", fixedNow), true);
  });

  it("assigns short 180s 404 TTL for recent/tomorrow daily archives and fast-rejects pre-launch dates", async () => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const tomorrowStr = new Date(Date.now() + 24 * 3600 * 1000)
      .toISOString()
      .slice(0, 10);

    const recentPolicy = resolveEdgeCachePolicy(
      new Request(`https://radar.aibuildon.com/en/daily/${tomorrowStr}`)
    );
    assert.equal(recentPolicy.cacheable, true);
    assert.equal(recentPolicy.notFoundCacheControl, EDGE_TTL_RECENT_ARCHIVE_404);

    const oldPolicy = resolveEdgeCachePolicy(
      new Request("https://radar.aibuildon.com/en/daily/2026-11-25")
    );
    assert.equal(oldPolicy.notFoundCacheControl, EDGE_TTL_FAST_404);

    let fallbackCalls = 0;
    const memCache = createMemoryEdgeCache();
    setEdgeCacheForTests(memCache);
    const worker = createTestWorkerHarness({
      fallbackFetch: async () => {
        fallbackCalls += 1;
        return new Response("Not Found Archive", { status: 404 });
      },
    });

    // Pre-launch probe (2026-11-15) must fast-reject at <0.05ms without booting fallback SSR
    const preLaunchRes = await worker.fetch("/en/daily/2026-11-15");
    assert.equal(preLaunchRes.status, 404);
    assert.equal(fallbackCalls, 0);
    assert.equal(preLaunchRes.headers.get("cache-control"), EDGE_TTL_FAST_404);

    // Near-future / active day 404 must receive short 180s TTL (not 1h)
    const today404 = await worker.fetch(`/en/daily/${todayStr}`);
    assert.equal(today404.status, 404);
    assert.equal(fallbackCalls, 1);
    assert.equal(
      today404.headers.get("cache-control"),
      EDGE_TTL_RECENT_ARCHIVE_404
    );
    assert.equal(
      today404.headers.get("cdn-cache-control"),
      EDGE_TTL_RECENT_ARCHIVE_404
    );
    assert.equal(today404.headers.get("x-robots-tag"), "noindex");
  });
});

describe("Weekly Verified Revenue Report — Parser, Aggregation & Editorial", () => {
  it("computes strict ISO-8601 Monday..Sunday weeks and rejects invalid week keys", () => {
    const w50 = getIsoWeekInfo("2026-12-10");
    assert.deepEqual(w50, {
      weekKey: "2026-W50",
      isoYear: 2026,
      isoWeek: 50,
      startDate: "2026-12-07",
      endDate: "2026-12-13",
    });

    const w48 = getIsoWeekInfo("2026-11-23");
    assert.equal(w48?.weekKey, "2026-W48");
    assert.equal(w48?.startDate, "2026-11-23");
    assert.equal(w48?.endDate, "2026-11-29");

    assert.equal(isValidIsoWeekKey("2026-W50"), true);
    assert.equal(isValidIsoWeekKey("2026-W53"), true); // 2026 starts on Thursday -> 53 ISO weeks
    assert.equal(isValidIsoWeekKey("2025-W53"), false);
    assert.equal(isValidIsoWeekKey("2026-W00"), false);
    assert.equal(isValidIsoWeekKey("2026-W99"), false);
  });

  it("parses MRR, 30d revenue, ARR/TTM, profit, and excludes Valuation/Asking Price & App Store from MRR", () => {
    const trustMrr = parseSignalRevenueMetrics({
      sourcePlatform: "trustmrr",
      metricsBadge: "$18.9k MRR",
      titleOrig: "AutoReels revenue: $20,670 in the last 30 days",
    });
    assert.equal(trustMrr.verificationTier, "stripe_verified");
    assert.equal(trustMrr.revenueTier, "indie");
    assert.equal(trustMrr.normalizedMonthlyUsd, 18900);

    const acquireScale = parseSignalRevenueMetrics({
      sourcePlatform: "acquire",
      metricsBadge: "ARR $7.1M，净利 $1.7M",
      enMetricsBadge: "ARR $7.1M, $1.7M Profit",
      titleOrig: "Video AI SaaS",
    });
    assert.equal(acquireScale.verificationTier, "marketplace_verified");
    assert.equal(acquireScale.revenueTier, "scale");
    assert.equal(acquireScale.annualUsd, 7_100_000);
    assert.equal(acquireScale.normalizedMonthlyUsd, Math.round(7_100_000 / 12));
    assert.equal(acquireScale.profitUsd, 1_700_000);

    const acquireIndie = parseSignalRevenueMetrics({
      sourcePlatform: "acquire",
      metricsBadge: "标价 $98k，ARR $36k",
      enMetricsBadge: "Asking $98k, ARR $36k",
    });
    assert.equal(acquireIndie.revenueTier, "indie");
    assert.equal(acquireIndie.annualUsd, 36_000);
    assert.equal(acquireIndie.normalizedMonthlyUsd, 3_000);
    assert.equal(acquireIndie.askingPriceUsd, 98_000);

    // Asking price ONLY must NEVER be confused for MRR
    const askingOnly = parseSignalRevenueMetrics({
      sourcePlatform: "acquire",
      metricsBadge: "$12k Asking Price",
      enMetricsBadge: "$12k Asking Price",
      titleOrig: "Micro tool listed for sale",
    });
    assert.equal(askingOnly.revenueTier, "listing_only");
    assert.equal(askingOnly.normalizedMonthlyUsd, null);
    assert.equal(askingOnly.askingPriceUsd, 12_000);

    // Custom period normalization: $18.5k in 9 months -> ~$2,056/mo
    const customPeriod = parseSignalRevenueMetrics({
      sourcePlatform: "reddit",
      metricsBadge: "$18.5k 营收",
      titleOrig: "Newsletter hit $18.5k in 9 months",
    });
    assert.equal(customPeriod.verificationTier, "founder_disclosed");
    assert.equal(customPeriod.revenueTier, "indie");
    assert.equal(customPeriod.normalizedMonthlyUsd, Math.round(18_500 / 9));

    // App Store Grossing must stay separated
    const appStore = parseSignalRevenueMetrics({
      sourcePlatform: "appstore",
      metricsBadge: "美区商务畅销 #15",
      titleOrig: "Joist: Contractor Estimate App",
    });
    assert.equal(appStore.verificationTier, "appstore_grossing");
    assert.equal(appStore.revenueTier, "appstore_grossing");
    assert.equal(appStore.normalizedMonthlyUsd, null);
  });

  it("deduplicates entities, separates Indie/Scale/AppStore tiers, and keeps EN fallback CJK-free", () => {
    const weekInfo = getIsoWeekInfo("2026-12-10")!;
    const records: RawSignalRecord[] = [
      makeRawRevenueRecord("sig-indie-1", {
        metricsBadge: "$2k MRR",
        titleOrig: "AlphaTool revenue: $2,000 in the last 30 days",
        translations: {
          en: {
            title: "AlphaTool hits $2k MRR",
            whatItIs: "B2B invoice checker",
            businessSignal: "$2k MRR via Stripe",
            indieTakeaway: "Niche finance workflow",
            metricsBadge: "$2k MRR",
            tags: ["#MicroSaaS"],
          },
        },
        topics: ["micro-saas", "b2b-automation"],
      }),
      // Duplicate entity of AlphaTool on a later day with higher revenue -> should dedup
      makeRawRevenueRecord("sig-indie-1-dup", {
        dateKey: "2026-12-11",
        metricsBadge: "$2.4k MRR",
        titleOrig: "AlphaTool revenue: $2,400 in the last 30 days",
        sourceUrl: "https://trustmrr.com/startup/alphatool-v2",
        translations: {
          en: {
            title: "AlphaTool reaches $2.4k MRR",
            whatItIs: "B2B invoice checker",
            businessSignal: "$2.4k MRR via Stripe",
            indieTakeaway: "Niche finance workflow",
            metricsBadge: "$2.4k MRR",
            tags: ["#MicroSaaS"],
          },
        },
        topics: ["micro-saas", "b2b-automation"],
      }),
      makeRawRevenueRecord("sig-indie-2", {
        metricsBadge: "$10k MRR",
        titleOrig: "BetaBot revenue: $10,000 in the last 30 days",
        sourceUrl: "https://trustmrr.com/startup/betabot",
        translations: {
          en: {
            title: "BetaBot reaches $10k MRR",
            whatItIs: "AI agent monitor",
            businessSignal: "$10k MRR via Stripe",
            indieTakeaway: "Observability niche",
            metricsBadge: "$10k MRR",
            tags: ["#AIAgents"],
          },
        },
        topics: ["ai-agents", "b2b-automation"],
      }),
      makeRawRevenueRecord("sig-scale-1", {
        sourcePlatform: "acquire",
        metricsBadge: "ARR $1.2M, $400k 净利",
        titleOrig: "Enterprise workflow SaaS — $1.2M ARR",
        sourceUrl: "https://acquire.com/listing/scale-1",
        translations: {
          en: {
            title: "Enterprise workflow SaaS hits $1.2M ARR",
            whatItIs: "B2B automation suite",
            businessSignal: "$1.2M ARR with $400k profit",
            indieTakeaway: "High retention B2B wedge",
            metricsBadge: "ARR $1.2M, $400k Profit",
            tags: ["#B2B"],
          },
        },
        topics: ["b2b-automation"],
      }),
      makeRawRevenueRecord("sig-app-1", {
        sourcePlatform: "appstore",
        metricsBadge: "美区效率畅销 #12",
        titleOrig: "Scanner Pro iOS",
        sourceUrl: "https://apps.apple.com/us/app/id123456",
        topics: ["ios-apps"],
      }),
    ];

    const data = buildWeeklyRevenueReportData({
      weekInfo,
      records,
      activeDays: 7,
      previousWeekSummary: { totalRevenueSignals: 4, disclosedUsdCount: 2 },
    });

    assert.equal(data.summary.indieCount, 2); // AlphaTool deduped to 1 + BetaBot
    assert.equal(data.summary.scaleCount, 1);
    assert.equal(data.summary.appstoreCount, 1);
    assert.equal(data.summary.disclosedUsdCount, 3);
    assert.equal(data.summary.indieMedianMrrUsd, Math.round((2400 + 10000) / 2));
    assert.equal(data.summary.wowDisclosedDeltaPct, 50); // 3 vs 2 -> +50%
    assert.equal(data.appStoreTopIds.length, 1);

    const signalsById = Object.fromEntries(records.map((r) => [r.id, r]));
    const fallback = buildFallbackWeeklyEditorial({ data, signalsById });
    assert.equal(CJK_RE.test(fallback.en.headlineSummary), false);
    for (const t of fallback.en.takeaways) {
      assert.equal(CJK_RE.test(t), false);
    }
    for (const f of fallback.en.faqs) {
      assert.equal(CJK_RE.test(f.question), false);
      assert.equal(CJK_RE.test(f.answer), false);
    }
    assert.equal(fallback.en.faqs.length, 4);

    const stored: StoredWeeklyRevenueReport = {
      weekKey: data.weekKey,
      startDate: data.startDate,
      endDate: data.endDate,
      activeDays: data.activeDays,
      data,
      editorialTranslations: fallback,
      editorialSource: "fallback",
      generatedAt: "2026-12-14T07:30:00Z",
      updatedAt: "2026-12-14T07:30:00Z",
    };

    const hydratedEn = hydrateWeeklyRevenueReport({
      report: stored,
      locale: "en",
      signalsById,
    });
    const md = buildWeeklyRevenueMarkdownTwin({
      siteUrl: "https://radar.aibuildon.com",
      locale: "en",
      report: hydratedEn,
      availableWeeks: ["2026-W50"],
      isLatestLanding: true,
    });
    assert.ok(md.includes("## Indie & Micro-SaaS Leaderboard"));
    assert.ok(md.includes("## Scale & M&A Leaderboard"));
    assert.ok(md.includes("## App Store Top Grossing Movers"));
    assert.equal(CJK_RE.test(md), false);

    const meta = buildWeeklyRevenueMetadata({
      locale: "en",
      report: hydratedEn,
      isLatestLanding: true,
    });
    assert.equal(
      meta.alternates.canonical,
      "https://radar.aibuildon.com/en/reports/weekly-revenue"
    );
    assert.equal(
      meta.alternates.types["text/markdown"],
      "https://radar.aibuildon.com/en/reports/weekly-revenue.md"
    );

    const jsonLd = buildWeeklyRevenueJsonLd({
      locale: "en",
      report: hydratedEn,
      isLatestLanding: true,
    });
    const types = jsonLd["@graph"].map((node) => node["@type"]);
    assert.ok(types.includes("Report"));
    assert.ok(types.includes("Dataset"));
    assert.ok(types.includes("ItemList"));
    assert.ok(types.includes("FAQPage"));
    assert.ok(types.includes("BreadcrumbList"));
  });
});

describe("Weekly Revenue Report — D1 Offline Sync, Snapshot, Gateway, Sitemaps & GEO", () => {
  it("syncs only completed ISO weeks into D1 and pulls them cleanly into build snapshot", async () => {
    const testD1 = createTestD1();

    // Seed 5 days of completed week 2026-W50 (12-07..12-11) + 1 day of in-progress week 2026-W51 (12-14)
    const dates = [
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
      "2026-12-14",
    ];
    for (const d of dates) {
      await testD1.executor.run(
        `INSERT INTO daily_stats (date_key, scanned_count, selected_count, summary_note)
         VALUES (?1, 100, 10, 'test')`,
        [d]
      );
    }

    await testD1.seedSignals([
      makeSampleD1Signal("sig-w50-1", {
        dateKey: "2026-12-07",
        category: "revenue",
        metricType: "revenue",
        sourcePlatform: "trustmrr",
        metricsBadge: "$4.2k MRR",
        titleOrig: "ClipFlow revenue: $4,200 in the last 30 days",
        sourceUrl: "https://trustmrr.com/startup/clipflow",
      }),
      makeSampleD1Signal("sig-w50-2", {
        dateKey: "2026-12-09",
        category: "revenue",
        metricType: "revenue",
        sourcePlatform: "acquire",
        metricsBadge: "ARR $960k, $310k 净利",
        titleOrig: "OpsPulse SaaS — $960k ARR",
        sourceUrl: "https://acquire.com/listing/opspulse",
      }),
      makeSampleD1Signal("sig-w50-3", {
        dateKey: "2026-12-11",
        category: "revenue",
        metricType: "revenue",
        sourcePlatform: "appstore",
        metricsBadge: "美区工具畅销 #9",
        titleOrig: "PDF Genius Pro",
        sourceUrl: "https://apps.apple.com/us/app/id999999",
      }),
      makeSampleD1Signal("sig-w51-live", {
        dateKey: "2026-12-14",
        category: "revenue",
        metricType: "revenue",
        sourcePlatform: "trustmrr",
        metricsBadge: "$1.5k MRR",
        titleOrig: "MailSpark revenue: $1,500 in the last 30 days",
        sourceUrl: "https://trustmrr.com/startup/mailspark",
      }),
    ]);

    const res = await syncCompletedWeeklyRevenueReports(testD1.executor, {
      useLlm: false,
    });
    assert.equal(res.skippedDueToMissingTable, false);
    assert.deepEqual(res.generatedWeeks, ["2026-W50"]);
    assert.equal(res.latestWeekKey, "2026-W50");

    // Re-running is idempotent (0 new reports)
    const res2 = await syncCompletedWeeklyRevenueReports(testD1.executor, {
      useLlm: false,
    });
    assert.deepEqual(res2.generatedWeeks, []);
    assert.deepEqual(res2.upgradedWeeks, []);

    // Pull build snapshot and verify weeklyReports + inProgressWeek + hydrated signal IDs
    const snap = await pullSnapshotFromD1(testD1.executor);
    assert.ok(snap);
    assert.equal(snap.weeklyReports?.length, 1);
    assert.equal(snap.weeklyReports?.[0]?.weekKey, "2026-W50");
    assert.equal(snap.inProgressWeek?.weekKey, "2026-W51");
    assert.equal(snap.inProgressWeek?.trackedCount, 1);
    assert.ok(snap.signalsById["sig-w50-1"]);
    assert.ok(snap.signalsById["sig-w50-2"]);
    assert.ok(snap.signalsById["sig-w50-3"]);
  });

  it("wires gateway redirects/fast-reject, reports.xml sitemap, llms.txt, IndexNow, and Monday digest banner", async () => {
    const worker = createTestWorkerHarness({
      fallbackFetch: async () => new Response("ok", { status: 200 }),
      env: { ASSETS: { fetch: async () => new Response("404", { status: 404 }) } },
    });

    // Unprefixed /reports/weekly-revenue -> 307 locale redirect
    const redir = await worker.fetch("/reports/weekly-revenue", {
      headers: { "accept-language": "zh-CN,zh;q=0.9" },
    });
    assert.equal(redir.status, 307);
    assert.equal(
      redir.headers.get("location"),
      "https://radar.aibuildon.com/zh/reports/weekly-revenue"
    );

    // Invalid ISO week -> fast 404
    const badWeek = await worker.fetch("/en/reports/weekly-revenue/2026-W99");
    assert.equal(badWeek.status, 404);

    // Unpublished week falling through Static Assets in prod -> fast 404
    const unpublished = await worker.fetch("/en/reports/weekly-revenue/2026-W52");
    assert.equal(unpublished.status, 404);

    // Sitemap shards & entries include reports.xml
    const shards = buildSitemapShardsFromData({
      dates: ["2026-12-14"],
      hubIndex: { topics: [], sources: [] },
      weeklyReports: [
        { weekKey: "2026-W50", startDate: "2026-12-07", endDate: "2026-12-13" },
      ],
    });
    assert.ok(shards.some((s) => s.id === "reports"));

    const reportEntries = buildSitemapShardEntriesFromData({
      rawShard: "reports.xml",
      siteUrl: "https://radar.aibuildon.com",
      dates: ["2026-12-14"],
      hubIndex: { topics: [], sources: [] },
      indexableSignals: [],
      weeklyReports: [
        { weekKey: "2026-W50", startDate: "2026-12-07", endDate: "2026-12-13" },
      ],
    });
    assert.ok(reportEntries && reportEntries.length === 8); // 4 landing + 4 archive
    assert.ok(
      reportEntries.some(
        (e) => e.url === "https://radar.aibuildon.com/en/reports/weekly-revenue"
      )
    );

    // llms.txt includes weekly report links (strictly CJK-free in /en/llms.txt)
    const llmsEn = buildLlmsTxt({
      siteUrl: "https://radar.aibuildon.com",
      hubDirectory: { topics: [], sources: [] },
      availableDates: ["2026-12-14"],
      weeklyReports: [
        { weekKey: "2026-W50", startDate: "2026-12-07", endDate: "2026-12-13" },
      ],
      locale: "en",
    });
    assert.ok(llmsEn.includes("/en/reports/weekly-revenue.md"));
    assert.ok(llmsEn.includes("/en/reports/weekly-revenue/2026-W50.md"));
    assert.equal(CJK_RE.test(llmsEn), false);

    // IndexNow includes newly published weekly reports
    const indexNowUrls = buildIndexNowUrlList({
      siteUrl: "https://radar.aibuildon.com",
      dateKey: "2026-12-14",
      weeklyReportKeys: ["2026-W50"],
    });
    assert.ok(
      indexNowUrls.includes(
        "https://radar.aibuildon.com/en/reports/weekly-revenue"
      )
    );
    assert.ok(
      indexNowUrls.includes(
        "https://radar.aibuildon.com/zh/reports/weekly-revenue/2026-W50"
      )
    );

    // Web-deploy static purge paths include weekly revenue landing pages & .md twins
    const webPurgePaths = collectWebDeployStaticPurgePaths();
    assert.ok(webPurgePaths.includes("/en/reports/weekly-revenue"));
    assert.ok(webPurgePaths.includes("/zh/reports/weekly-revenue.md"));

    // Newsletter digest includes weekly report callout when latestWeeklyReportKey is set
    const digest = buildDigestContent({
      locale: "en",
      dateKey: "2026-12-14",
      totalCount: 50,
      topItems: [],
      summaryZh: "测试",
      unsubscribeToken: "tok-123",
      latestWeeklyReportKey: "2026-W50",
    });
    assert.ok(digest.html.includes("/en/reports/weekly-revenue/2026-W50"));
    assert.ok(digest.text.includes("/en/reports/weekly-revenue/2026-W50"));
  });
});
