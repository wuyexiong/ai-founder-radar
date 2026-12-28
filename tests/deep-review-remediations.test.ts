import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createHttpD1Executor, setD1ForTests } from "../src/db/d1";
import { getCardLensLabels, getDictionary } from "../src/i18n/dictionaries";
import {
  distillRawItem,
  translateExistingSignalRow,
} from "../src/lib/ai-distiller";
import { setInjectedBuildSnapshot } from "../src/lib/build-snapshot";
import { isSafePublicHttpUrl } from "../src/lib/collectors/shared/http-ssrf";
import { evaluateGrowthMilestoneReentry } from "../src/lib/collectors/url/milestone-history";
import { extractAllProductKeys } from "../src/lib/collectors/url/product-identity";
import {
  buildSignalUpsertStatements,
  type D1SignalWriteRecord,
} from "../src/lib/d1-write-helpers";
import {
  resolveEdgeCachePolicy,
  setEdgeCacheForTests,
} from "../src/lib/edge-cache";
import {
  MAX_FEEDBACK_PER_WINDOW,
  resetFeedbackRateLimitForTests,
} from "../src/lib/feedback";
import { escapeXml } from "../src/lib/feeds";
import { extractIndexableDomainTokens } from "../src/lib/fts";
import {
  resetSubscribeRateLimitForTests,
  sendDailyNewsletterDigests,
} from "../src/lib/newsletter";
import { parseRadarFilterQuery } from "../src/lib/radar-view-state";
import {
  collectDynamicRevalidatePaths,
  collectWebDeployStaticPurgePaths,
} from "../src/lib/revalidate";
import {
  buildWeeklyRevenueMarkdownTwin,
  buildWeeklyRevenueReportData,
  getIsoWeekInfo,
  hydrateWeeklyRevenueReport,
  parseSignalRevenueMetrics,
  type StoredWeeklyRevenueReport,
} from "../src/lib/revenue-report";
import { formatSavedSignalsMarkdown } from "../src/lib/saved-portability";
import { resolveSignalDossier } from "../src/lib/signal-dossier";
import { formatSignalAgeBadge } from "../src/lib/signal-meta";
import {
  clearSignalsRepoMemoryCache,
  type RawSignalRecord,
  resetSearchRateLimitForTests,
  resolveLocalizedSignal,
  selectBalancedDailyRows,
  trimSignalDetailPayloadForClient,
} from "../src/lib/signals-repo";
import { sanitizeSubmissionUrl } from "../src/lib/submissions";
import { executeWatchdogCheck } from "../src/lib/watchdog";
import { buildXShareBundle } from "../src/lib/x-share";
import type { SignalItem, SourcePlatform } from "../src/types/signal";
import {
  installFetchMock,
  jsonResponse,
  withEnv,
} from "./helpers/env-guard";
import {
  createMemoryEdgeCache,
  createTestD1,
  createTestWorkerHarness,
} from "./helpers/mock-db";

const CJK_RE =
  /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef\uac00-\ud7af]/;

function makeD1Record(
  id: string,
  overrides: Partial<D1SignalWriteRecord> = {}
): D1SignalWriteRecord {
  return {
    id,
    dateKey: "2026-12-20",
    titleZh: "InvoicePilot 自动化催款微 SaaS 月入 $14.2k",
    titleOrig: "InvoicePilot reaches $14.2k MRR automating B2B dunning",
    category: "revenue",
    whatItIs: "面向独立 SaaS 的 Stripe 失败扣款恢复工具",
    businessSignal: "Stripe 实连月经常性收入 $14.2k，净利率 88%",
    indieTakeaway: "聚焦单一高 ROI 财务自动化节点",
    metricsBadge: "$14.2k MRR",
    metricType: "revenue",
    tags: ["#MicroSaaS", "#Stripe"],
    topics: ["micro-saas"],
    seoSlug: `invoicepilot-${id}`,
    translations: {
      en: {
        title: "InvoicePilot reaches $14.2k MRR automating B2B dunning",
        whatItIs: "Automated Stripe failed-payment recovery for B2B SaaS.",
        businessSignal: "Stripe-verified $14.2k MRR with 88% margins.",
        indieTakeaway: "Own one high-ROI billing workflow.",
        metricsBadge: "$14.2k MRR",
        tags: ["#MicroSaaS", "#Stripe"],
      },
      ja: {
        title: "InvoicePilot が B2B 請求自動化で月商 $14.2k を達成",
        whatItIs: "Stripe 決済失敗の自動回収ツール。",
        businessSignal: "Stripe 検証済み月商 $14.2k。",
        indieTakeaway: "単一の高 ROI 業務に特化。",
        metricsBadge: "$14.2k MRR",
        tags: ["#MicroSaaS", "#Stripe"],
      },
    },
    score: 9.0,
    isTopPick: true,
    sourcePlatform: "trustmrr",
    sourceSublabel: "TrustMRR",
    sourceUrl: `https://trustmrr.com/startup/${id}`,
    publishedAt: "2026-12-20T08:00:00.000Z",
    ...overrides,
  };
}

afterEach(() => {
  setD1ForTests(null);
  setEdgeCacheForTests(null);
  setInjectedBuildSnapshot(null);
  clearSignalsRepoMemoryCache();
  resetSubscribeRateLimitForTests();
  resetSearchRateLimitForTests();
});

describe("Deep Code Review 24-Finding Remediations Regression Suite", () => {
  it("P0-1 & P1-1: canonicalizes duplicate/trailing slashes in prod before cache lookup (zero 404 cache poisoning, zero //api bypass) and ignores Authorization on public cache policy", async () => {
    const memCache = createMemoryEdgeCache();
    setEdgeCacheForTests(memCache);

    let fallbackCalls = 0;
    const worker = createTestWorkerHarness({
      env: { ENVIRONMENT: "production" },
      fallbackFetch: async (req) => {
        fallbackCalls += 1;
        const p = new URL(req.url).pathname;
        if (p.endsWith("/") && p !== "/") {
          return new Response("Astro trailing-slash 404", { status: 404 });
        }
        return new Response(`SSR OK:${p}`, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      },
    });

    // Trailing slash on dynamic detail route must 308-redirect BEFORE touching fallback/cache
    const trailingRes = await worker.fetch(
      "/en/signal/invoicepilot-sig-p01/?utm_source=x"
    );
    assert.equal(trailingRes.status, 308);
    assert.equal(
      trailingRes.headers.get("location"),
      "/en/signal/invoicepilot-sig-p01?utm_source=x"
    );
    assert.equal(fallbackCalls, 0);

    // Canonical request must still render 200 (never poisoned by 404)
    const canonicalRes = await worker.fetch("/en/signal/invoicepilot-sig-p01");
    assert.equal(canonicalRes.status, 200);
    assert.equal(await canonicalRes.text(), "SSR OK:/en/signal/invoicepilot-sig-p01");
    assert.equal(fallbackCalls, 1);

    // Duplicate slashes on valid routes canonicalize with 308; scanner/host probes fast-404 with 0 SSR calls
    const doubleSlashValid = await worker.fetch(
      "https://radar.aibuildon.com//en/signal/invoicepilot-sig-p01"
    );
    assert.equal(doubleSlashValid.status, 308);
    assert.equal(
      doubleSlashValid.headers.get("location"),
      "/en/signal/invoicepilot-sig-p01"
    );

    const protoRelativeProbe = await worker.fetch(
      "https://radar.aibuildon.com//evil.example.com/phish"
    );
    assert.equal(protoRelativeProbe.status, 404);
    assert.equal(protoRelativeProbe.headers.get("location"), null);

    const doubleSlashApi = await worker.fetch(
      "https://radar.aibuildon.com//api/nonexistent-probe",
      {
        method: "POST",
      }
    );
    assert.equal(doubleSlashApi.status, 404);
    assert.equal(fallbackCalls, 1);

    // P1-1: Authorization header on public SSR pages must NOT bypass caches.default
    const authPublicPolicy = resolveEdgeCachePolicy(
      new Request("https://radar.aibuildon.com/en/daily/2026-12-10", {
        headers: { Authorization: "Bearer attacker_cache_bust" },
      })
    );
    assert.equal(authPublicPolicy.cacheable, true);
    const apiPolicy = resolveEdgeCachePolicy(
      new Request("https://radar.aibuildon.com/api/ops/sync-health", {
        headers: { Authorization: "Bearer secret" },
      })
    );
    assert.equal(apiPolicy.cacheable, false);
  });

  it("P0-2 & P2-6: bounds POST /api/newsletter/unsubscribe streaming body to 4KB (413), preserves RFC 8058 One-Click, and shields opted-out users for 24h + daily Resend cap", async () => {
    const testD1 = createTestD1();
    const unsubTok = "c".repeat(48);
    await testD1.seedSubscribers([
      {
        id: "sub_active_p02",
        email: "reader@founder.dev",
        locale: "en",
        status: "active",
        unsubscribeToken: unsubTok,
        confirmSentAt: "2026-12-01T00:00:00.000Z",
        confirmedAt: "2026-12-01T00:05:00.000Z",
      },
      ...Array.from({ length: 5 }, (_, idx) => ({
        id: `sub_digest_${idx}`,
        email: `digest-${idx}@founder.dev`,
        locale: "en",
        status: "active",
        unsubscribeToken: `${idx}`.repeat(48),
        lastSentDate: idx < 3 ? "2026-12-20" : "2026-12-19",
      })),
    ]);
    setD1ForTests(testD1.executor);
    const worker = createTestWorkerHarness({
      env: { RESEND_API_KEY: "re_test_p02" },
    });

    // Oversized form POST without Content-Length streams only bounded prefix and returns 413
    const hugeChunk = new Uint8Array(8192).fill(65);
    let secondChunkPulled = false;
    const stream = new ReadableStream<Uint8Array>(
      {
        start(ctrl) {
          ctrl.enqueue(hugeChunk);
        },
        pull(ctrl) {
          secondChunkPulled = true;
          ctrl.enqueue(hugeChunk);
          ctrl.close();
        },
      },
      { highWaterMark: 0 }
    );
    const res413 = await worker.fetch(
      `/api/newsletter/unsubscribe?token=${unsubTok}`,
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: stream,
        duplex: "half",
      } as RequestInit
    );
    assert.equal(res413.status, 413);
    assert.equal(secondChunkPulled, false);
    assert.equal(testD1.findSubscriberById("sub_active_p02")?.status, "active");

    // Legitimate RFC 8058 One-Click unsubscribe succeeds
    const resOneClick = await worker.fetch(
      `/api/newsletter/unsubscribe?token=${unsubTok}`,
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "List-Unsubscribe=One-Click",
      }
    );
    assert.equal(resOneClick.status, 200);
    assert.equal(
      testD1.findSubscriberById("sub_active_p02")?.status,
      "unsubscribed"
    );

    // Immediate third-party re-subscribe spam within 24h cooldown sends 0 emails & keeps token intact
    const resendMock = installFetchMock(() => jsonResponse({ id: "msg_1" }));
    try {
      const spamRes = await worker.fetch("/api/newsletter/subscribe", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": "198.51.100.21",
        },
        body: JSON.stringify({ email: "reader@founder.dev", locale: "zh" }),
      });
      assert.equal(spamRes.status, 200);
      assert.equal(resendMock.calls.length, 0);
      assert.equal(
        testD1.findSubscriberById("sub_active_p02")?.unsubscribeToken,
        unsubTok
      );
    } finally {
      resendMock.restore();
    }

    // P2-6: sendDailyNewsletterDigests subtracts same-day sent emails from maxEmailsPerRun cap
    await withEnv({ RESEND_API_KEY: "re_test_cap" }, async () => {
      const batchMock = installFetchMock((_u, _i, call) => {
        const arr = JSON.parse(call.bodyText ?? "[]") as unknown[];
        return jsonResponse({ data: arr.map((_, i) => ({ id: `b_${i}` })) });
      });
      try {
        // 3 subscribers already have lastSentDate = 2026-12-20; with maxEmailsPerRun = 4, only 1 remaining slot may send
        await sendDailyNewsletterDigests({
          d1: testD1.executor,
          dateKey: "2026-12-20",
          allItems: [
            {
              ...makeD1Record("sig-cap-1"),
              title: "InvoicePilot reaches $14.2k MRR",
              slug: "invoicepilot-sig-cap-1",
            } as unknown as SignalItem,
          ],
          summaryNote: "Daily digest.",
          dailyCap: 4,
          rateLimitDelayMs: 0,
        });
        assert.equal(batchMock.calls.length, 1);
        const sentBatch = JSON.parse(batchMock.calls[0]!.bodyText ?? "[]") as Array<{
          to: string[];
        }>;
        assert.equal(sentBatch.length, 1);
      } finally {
        batchMock.restore();
      }
    });
  });

  it("P0-3 & P3-1: rejects unit pricing ($19~$79/mo Shopify, $29/mo Apify) from MRR parsing/dossier, prevents Shopify pain_point mislabeling, and formats Shopify ageBadge", async () => {
    const shopifyRaw: RawSignalRecord = {
      id: "sig-shop-1",
      dateKey: "2026-12-20",
      titleZh: "SEO Booster 插件累计 420 条评价",
      titleOrig: "SEO Booster — Plans $19~$79/mo · ★4.9 (420 reviews)",
      category: "launch",
      whatItIs: "Shopify 店铺自动图片压缩与结构化数据插件",
      businessSignal: "阶梯套餐 $19~$79/mo，支持 14 天试用",
      indieTakeaway: "聚焦 Shopify 商家刚需性能优化",
      metricsBadge: "$19~$79/mo · ★4.9 (420)",
      metricType: "heat",
      tags: ["#Shopify", "#SEO"],
      topics: ["shopify"],
      score: 8.3,
      isTopPick: false,
      sourcePlatform: "shopifyapps",
      sourceSublabel: "Shopify 付费插件榜",
      sourceUrl: "https://apps.shopify.com/seo-booster-test",
      publishedAt: "2026-12-20T00:00:00.000Z",
    };

    const shopifyMetrics = parseSignalRevenueMetrics(shopifyRaw);
    assert.equal(shopifyMetrics.normalizedMonthlyUsd, null);
    assert.equal(shopifyMetrics.revenueTier, "unquantified");

    const apifyRaw: RawSignalRecord = {
      ...shopifyRaw,
      id: "sig-apify-1",
      sourcePlatform: "apify",
      sourceSublabel: "Apify Paid Actor",
      titleOrig: "Google Maps Scraper — $29/mo + usage · 12.4k users",
      businessSignal: "Actor 租用定价 $29/mo 起，累计 12.4k 月活开发者",
      metricsBadge: "$29/mo · 12.4k users",
    };
    const apifyMetrics = parseSignalRevenueMetrics(apifyRaw);
    assert.equal(apifyMetrics.normalizedMonthlyUsd, null);
    assert.equal(apifyMetrics.revenueTier, "unquantified");

    const dossier = resolveSignalDossier({
      item: resolveLocalizedSignal(shopifyRaw, "en"),
      stored: null,
      locale: "en",
      benchmark: {
        corpusSize: 50,
        peerCount: 10,
        peerRevenueCount: 2,
        peerAvgScore: 8.1,
        higherOrEqualRank: 3,
        topPercentile: 20,
        primaryTopicSlug: "shopify",
      },
    });
    const revVital = dossier.vitals.find((v) => v.key === "revenue");
    assert.notEqual(dossier.metrics.profitabilityStatus, "revenue_disclosed");
    assert.notEqual(dossier.metrics.profitabilityStatus, "verified_profitable");
    assert.equal(
      Boolean(revVital?.headline.includes("MRR")),
      false,
      "Unit-priced Shopify launch must not synthesize a false MRR vital"
    );

    const shopifyAgeEn = formatSignalAgeBadge({
      locale: "en",
      sourcePlatform: "shopifyapps",
      dateKey: "2026-12-20",
      publishedAt: "2026-12-20T00:00:00.000Z",
      meta: { releaseYear: 2024, ageMonths: 14 },
    });
    assert.ok(shopifyAgeEn && shopifyAgeEn.includes("14"));

    // Offline heuristic fallback must NOT classify "Shopify 付费插件榜" as pain_point
    await withEnv({ GEMINI_API_KEY: "", OPENAI_API_KEY: "" }, async () => {
      const distilled = await distillRawItem(
        {
          sourcePlatform: "shopifyapps",
          sourceSublabel: "Shopify 付费插件榜",
          title: "BundleBear Volume Discounts",
          url: "https://apps.shopify.com/bundlebear",
          summary: "Tiered bundle pricing app with 640 merchant reviews and $29/month plan.",
          rawMetric: "$29/mo · ★4.9 (640)",
          publishedAt: "2026-12-20T00:00:00.000Z",
        },
        "2026-12-20",
        0
      );
      assert.notEqual(distilled.item.category, "pain_point");
      assert.equal(distilled.item.metricType, "heat");
    });
  });

  it("P1-2, P1-3 & P1-5: balances 13 active platforms without starving tail sources, blocks EF 30d net-vs-gross false milestones, and blocks DNS-rebinding/IPv6 SSRF", () => {
    const thirteenPlatforms: SourcePlatform[] = [
      "producthunt",
      "hackernews",
      "appstore",
      "github",
      "reddit",
      "trustmrr",
      "acquire",
      "empireflippers",
      "microns",
      "skool",
      "shopifyapps",
      "apify",
      "indiehackers",
    ];
    const pool = thirteenPlatforms.flatMap((platform, pIdx) =>
      Array.from({ length: 10 }, (_, idx) => ({
        id: `sig-${platform}-${idx}`,
        score: idx === 0 && platform === "apify" ? 9.9 : 8.5 - idx * 0.1 - pIdx * 0.01,
        category: (["revenue", "launch", "pain_point", "ai_trend"] as const)[idx % 4]!,
        sourcePlatform: platform,
        sourceSublabel:
          platform === "appstore" ? (idx < 5 ? "App Store US #1" : "App Store JP #1") : platform,
        metricsBadge: "#1",
      }))
    );

    const balanced = selectBalancedDailyRows(pool, 60);
    assert.equal(balanced.length, 60);
    for (const tail of ["shopifyapps", "apify", "indiehackers"] as const) {
      assert.ok(
        balanced.some((r) => r.sourcePlatform === tail),
        `Expected ${tail} to receive non-zero seats on a 13-source day`
      );
    }
    assert.ok(
      balanced.some((r) => r.id === "sig-apify-0"),
      "Pass 3 must still have headroom for a 9.9 top-scoring signal"
    );

    // P1-3: Empire Flippers unchanged listing after 35 days (net profit $4.2k vs gross $6.5k/mo in summary)
    const efUnchanged = evaluateGrowthMilestoneReentry({
      todayDateKey: "2026-12-25",
      previous: {
        id: "sig-ef-prev",
        dateKey: "2026-11-15",
        sourcePlatform: "empireflippers",
        sourceUrl: "https://empireflippers.com/listing/77123",
        metricsBadge: "月净利 $4.2k · 要价 $151k",
      },
      candidate: {
        sourcePlatform: "empireflippers",
        sourceSublabel: "Empire Flippers SaaS",
        title: "SaaS Listing #77123 — $4,200/mo net profit",
        url: "https://empireflippers.com/listing/77123",
        summary: "Gross revenue $6,500/mo, net profit $4,200/mo, asking $151,200.",
        rawMetric: "月净利 $4.2k · 要价 $151k",
        publishedAt: "2026-12-25T00:00:00.000Z",
      },
    });
    assert.equal(efUnchanged.eligible, false);

    // P1-5 & P2-7: SSRF rebinding / IPv6 mapped / NAT64 / 6to4 rejections + Acquire /public/ keys
    for (const badUrl of [
      "http://169.254.169.254.nip.io/latest/meta-data",
      "https://metadata.sslip.io/",
      "http://sub.localtest.me:8080/admin",
      "http://[::127.0.0.1]/secret",
      "http://[64:ff9b::169.254.169.254]/",
      "http://[2002:a9fe:a9fe::]/",
      "http://198.18.0.1/",
    ]) {
      assert.equal(isSafePublicHttpUrl(badUrl), false, `Must reject ${badUrl}`);
      assert.equal(sanitizeSubmissionUrl(badUrl), null, `Submission must reject ${badUrl}`);
    }
    const acquireKeys = extractAllProductKeys({
      url: "https://app.acquire.com/public/SaaS-Rocket-42",
    });
    assert.ok(acquireKeys.includes("acquire:saas-rocket-42"));
    assert.ok(
      extractIndexableDomainTokens("https://app.acquire.com/public/invoice-pilot").includes(
        "invoice-pilot"
      )
    );
  });

  it("P1-6, P1-9 & P1-10: chunks >75KB HTTP D1 batches, strips NUL bytes, serves bare .md in 1 D1 batch + 503 on degraded Hub .md, and keeps Watchdog dryRun/HEAD read-only", async () => {
    // P1-6: >75KB SQL batch chunking over HTTP D1 API
    let combinedSqlCalls = 0;
    const d1Http = createHttpD1Executor({
      accountId: "acc_test",
      databaseId: "db_test",
      apiToken: "tok_test",
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          sql?: string;
          batch?: unknown[];
        };
        if (body.batch) {
          return new Response(
            JSON.stringify({
              success: false,
              errors: [{ message: "unknown field batch" }],
            }),
            { status: 400 }
          );
        }
        combinedSqlCalls += 1;
        assert.ok(
          typeof body.sql === "string" &&
            Buffer.byteLength(body.sql, "utf8") <= 80_000,
          "Each HTTP /query combined SQL payload must stay under D1's 100KB SQL limit"
        );
        const stmtCount = body.sql!
          .split(";")
          .map((s) => s.trim())
          .filter(Boolean).length;
        return new Response(
          JSON.stringify({
            success: true,
            result: Array.from({ length: stmtCount }, () => ({
              results: [],
              success: true,
              meta: { changes: 1 },
            })),
          }),
          { status: 200 }
        );
      },
    });
    const bigParam = "x".repeat(30_000);
    await d1Http.batch([
      { sql: "SELECT ?1", params: [bigParam] },
      { sql: "SELECT ?1", params: [bigParam] },
      { sql: "SELECT ?1", params: [bigParam] },
    ]);
    assert.equal(combinedSqlCalls, 2);

    // Strip \u0000 NUL bytes from signal upsert parameters
    const upserts = buildSignalUpsertStatements(
      makeD1Record("sig-nul-1", {
        titleZh: "无空字节\u0000标题",
        whatItIs: "测试\u0000内容",
      })
    );
    for (const stmt of upserts) {
      for (const p of stmt.params ?? []) {
        if (typeof p === "string") {
          assert.equal(p.includes("\u0000"), false);
        }
      }
    }

    // P1-9: Bare short-ID Markdown Twin executes strictly 1 D1 batch (5-in-1), not 2
    const testD1 = createTestD1();
    await testD1.seedSignals([makeD1Record("sig-md-single")]);
    testD1.resetStats();
    setD1ForTests(testD1.executor);
    const worker = createTestWorkerHarness({
      env: {
        ENVIRONMENT: "production",
        CRON_SECRET: "cron_sec_123456",
        REVALIDATE_SECRET: "rev_sec_123456",
        GITHUB_PAT: "ghp_should_not_fire",
        GITHUB_REPO: "owner/repo",
      },
    });

    const bareMdRes = await worker.fetch("/en/signal/sig-md-single.md");
    assert.equal(bareMdRes.status, 200);
    assert.equal(testD1.stats.batchCount, 1);

    // Negotiated Markdown on non-canonical slug redirects 308 to canonical slug
    const wrongSlugNeg = await worker.fetch("/en/signal/wrong-prefix-sig-md-single", {
      headers: { Accept: "text/markdown" },
    });
    assert.equal(wrongSlugNeg.status, 308);
    assert.equal(
      wrongSlugNeg.headers.get("location"),
      "/en/signal/invoicepilot-sig-md-single"
    );

    // Broken D1 on empty-local-fallback source Hub .md returns 503 (no-store), never cacheable 404
    testD1.setThrowOnQuery(true);
    const degradedHubMd = await worker.fetch("/en/source/empireflippers.md");
    assert.equal(degradedHubMd.status, 503);
    assert.equal(degradedHubMd.headers.get("cache-control"), "no-store");
    testD1.setThrowOnQuery(false);

    // P1-10 & P3-3: Watchdog HEAD & dryRun=1 perform 0 external GitHub/Alert fetches, and /api/revalidate stays <= maxSubrequests
    const extMock = installFetchMock(() => {
      throw new Error("External fetch must NOT fire during Watchdog dryRun/HEAD!");
    });
    try {
      const headRes = await worker.fetch("/api/cron/watchdog?dryRun=1", {
        method: "HEAD",
        headers: { Authorization: "Bearer cron_sec_123456" },
      });
      assert.equal(headRes.status, 200);
      const dryCheck = await executeWatchdogCheck({
        dryRun: true,
        env: {
          GITHUB_PAT: "ghp_test",
          GITHUB_REPO: "owner/repo",
          OPS_ALERT_WEBHOOK_URL: "https://hooks.example.com/ops",
        },
      });
      assert.equal(dryCheck.httpStatus, 200);
      assert.equal(dryCheck.body.dryRun, true);
      assert.equal(Boolean(dryCheck.body.dispatched), false);
      assert.equal(extMock.calls.length, 0);
    } finally {
      extMock.restore();
    }

    const memCache = createMemoryEdgeCache();
    setEdgeCacheForTests(memCache);
    const revRes = await worker.fetch("/api/revalidate", {
      method: "POST",
      headers: {
        Authorization: "Bearer rev_sec_123456",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        signalShardCount: 3,
        weeklyReportKeys: ["2026-W45", "2026-W46", "2026-W47", "2026-W48", "2026-W49", "2026-W50"],
      }),
    });
    assert.equal(revRes.status, 200);
    const revJson = (await revRes.json()) as {
      revalidated: string[];
      truncated: boolean;
    };
    const totalVariants = revJson.revalidated.reduce(
      (sum, p) =>
        sum +
        (/^\/[^/]+\/(?:signal|topic|source)\/[^/]+$/i.test(p) ||
        /^\/[^/]+\/reports\/weekly-revenue\/[^/.]+$/i.test(p)
          ? 2
          : 1),
      0
    );
    assert.ok(totalVariants <= 45, `Expected <= 45 subrequests, got ${totalVariants}`);
    assert.equal(revJson.truncated, true);

    const staticPurges = collectWebDeployStaticPurgePaths({
      signalShardCount: 3,
    });
    assert.ok(staticPurges.includes("/sitemaps/signals-2.xml"));
    assert.ok(staticPurges.includes("/en/reports/weekly-revenue.md"));
    const dynPurges = collectDynamicRevalidatePaths("2026-12-20", null, {
      weeklyReportKeys: ["2026-W50"],
    });
    assert.ok(dynPurges.includes("/en/reports/weekly-revenue/2026-W50.md"));
    assert.ok(dynPurges.includes("/zh/reports/weekly-revenue/2026-W50"));
  });

  it("P1-7, P2-1..P2-5 & P3-2..P3-3: preserves Board filter expansion, neutral Marketplace P&L + persisted valuation, X Share canonical slug & trimmed EN subjectName, CJK-free backfill, pre-Turnstile 429, XML surrogate & Markdown () safety", async () => {
    // P1-7 & P3-2: parseRadarFilterQuery expands tab="top" -> "all" using BoardPlatformCounts & tuple tag counts
    const expandedBySource = parseRadarFilterQuery("?source=shopifyapps", {
      defaultTab: "top",
      items: [{ sourcePlatform: "trustmrr", isTopPick: true, tags: ["#SaaS"] }],
      platformCounts: { shopifyapps: { all: 4, top: 0 } },
      hasDeferredItems: true,
    });
    assert.equal(expandedBySource.activeTab, "all");

    const keptTopForTag = parseRadarFilterQuery("?tag=%23SaaS", {
      defaultTab: "top",
      items: [{ sourcePlatform: "trustmrr", isTopPick: false, tags: ["#Other"] }],
      defaultTagCounts: [["#SaaS", 3]],
      hasDeferredItems: true,
    });
    assert.equal(keptTopForTag.activeTab, "top");

    // P2-1: Valuation benchmark filters strictly to in-week records across locales, and copy uses neutral "Marketplace P&L"
    const efInWeekRaw: RawSignalRecord = {
      ...(makeD1Record("sig-ef-w50", {
        dateKey: "2026-12-10",
        category: "revenue",
        sourcePlatform: "empireflippers",
        sourceSublabel: "Empire Flippers SaaS",
        sourceUrl: "https://empireflippers.com/listing/88001",
        titleOrig: "SaaS Listing #88001 — $4.2k/mo · Asking $151.2k",
        businessSignal: "经核验月营收 $4,200，挂牌要价 $151,200",
        metricsBadge: "$4.2k/mo · Asking $151.2k",
        translations: {
          en: {
            title: "SaaS Listing #88001 at $4.2k/mo",
            whatItIs: "B2B SaaS listing",
            businessSignal: "Verified $4,200/mo revenue, asking $151,200",
            indieTakeaway: "3.0x annual multiple",
            metricsBadge: "$4.2k/mo · Asking $151.2k",
            tags: ["#SaaS"],
          },
        },
      }) as unknown as RawSignalRecord),
      topics: ["micro-saas"],
    };
    const outOfWeekRaw: RawSignalRecord = {
      ...(makeD1Record("sig-out-of-week", {
        dateKey: "2026-11-25",
        category: "revenue",
        sourcePlatform: "acquire",
        sourceUrl: "https://app.acquire.com/startup/old-deal",
        titleOrig: "Old Deal — $20k/mo · Asking $1.2M",
        metricsBadge: "$20k/mo · Asking $1.2M",
      }) as unknown as RawSignalRecord),
      topics: ["micro-saas"],
    };
    const builtReportData = buildWeeklyRevenueReportData({
      weekInfo: getIsoWeekInfo("2026-12-10")!,
      records: [efInWeekRaw],
    })!;
    const storedReport: StoredWeeklyRevenueReport = {
      weekKey: builtReportData.weekKey,
      startDate: builtReportData.startDate,
      endDate: builtReportData.endDate,
      activeDays: builtReportData.activeDays,
      data: builtReportData,
      editorialTranslations: {},
      editorialSource: "fallback",
      generatedAt: "2026-12-14T00:00:00.000Z",
      updatedAt: "2026-12-14T00:00:00.000Z",
    };
    const multiWeekSignals: Record<string, RawSignalRecord> = {
      "sig-ef-w50": efInWeekRaw,
      "sig-out-of-week": outOfWeekRaw,
    };
    const hydratedEn = hydrateWeeklyRevenueReport({
      report: storedReport,
      locale: "en",
      signalsById: multiWeekSignals,
    });
    const hydratedZh = hydrateWeeklyRevenueReport({
      report: storedReport,
      locale: "zh",
      signalsById: multiWeekSignals,
    });
    assert.equal(hydratedEn.valuationBenchmark.sampleDealsCount, 1);
    assert.equal(
      hydratedEn.valuationBenchmark.medianArrMultiple,
      hydratedZh.valuationBenchmark.medianArrMultiple
    );
    const weeklyMd = buildWeeklyRevenueMarkdownTwin({
      report: hydratedEn,
      locale: "en",
      siteUrl: "https://radar.aibuildon.com",
      availableWeeks: ["2026-W50"],
    });
    assert.ok(weeklyMd.includes("Marketplace P&L"));
    assert.equal(weeklyMd.includes("Acquire P&L"), false);

    // P2-2: Client-trimmed /en SignalItem (titleOrig omitted) still extracts subjectName AND uses canonical item.slug in X Share URLs
    const trimmedDetail = trimSignalDetailPayloadForClient({
      locale: "en",
      storageMode: "d1",
      degraded: false,
      rawRecord: makeD1Record("sig-x-slug") as unknown as RawSignalRecord,
      item: {
        ...resolveLocalizedSignal(
          makeD1Record("sig-x-slug", {
            sourcePlatform: "hackernews",
            sourceSublabel: "Hacker News",
            sourceUrl: "https://news.ycombinator.com/item?id=991122",
          }) as unknown as RawSignalRecord,
          "en"
        ),
        title: "PodNotes: podcast show-notes automation at $14.2k MRR",
        slug: "podnotes-reaches-14-2k-mrr-sig-x-slug",
        titleOrig: "PodNotes: podcast show-notes automation at $14.2k MRR",
      },
      relatedItems: [],
      adjacent: { prev: null, next: null },
      benchmark: { sampleSize: 5, avgScore: 8.5, topDecileScore: 9.2, rankPercentile: 85 },
    } as never);
    assert.equal(trimmedDetail.item.titleOrig, undefined);
    const xBundle = buildXShareBundle({
      item: trimmedDetail.item,
      locale: "en",
      lens: getCardLensLabels(getDictionary("en").card, "revenue"),
      siteUrl: "https://radar.aibuildon.com",
    });
    assert.equal(xBundle.origin.subjectName, "PodNotes");
    assert.ok(
      xBundle.directUrl.includes(
        "/en/signal/podnotes-reaches-14-2k-mrr-sig-x-slug?utm_source=x_share"
      )
    );

    // P2-4: translateExistingSignalRow rejects partial Chinese-leaking EN responses instead of locking CJK into EN
    await withEnv(
      { GEMINI_API_KEY: "gem_mock_key", OPENAI_API_KEY: "" },
      async () => {
        const llmMock = installFetchMock(() =>
          jsonResponse({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        en: { title: "Clean English Title Only" },
                        ja: {
                          title: "日本語タイトル",
                          whatItIs: "ツール概要",
                          businessSignal: "月商データ",
                          indieTakeaway: "学び",
                          metricsBadge: "$5k MRR",
                          tags: ["#SaaS"],
                        },
                      }),
                    },
                  ],
                },
              },
            ],
          })
        );
        try {
          const res = await translateExistingSignalRow(
            {
              titleOrig: "Clean English Title Only",
              titleZh: "中文标题",
              whatItIs: "纯中文产品形态描述",
              businessSignal: "纯中文商业信号",
              indieTakeaway: "纯中文独立开发启示",
              metricsBadge: "月入 $5k",
              tags: ["#独立开发"],
              sourcePlatform: "indiehackers",
            },
            0
          );
          assert.equal(res.translations.en, undefined);
          assert.ok(res.translations.ja?.title);
        } finally {
          llmMock.restore();
        }
      }
    );

    // P2-5: Rate-limited /api/feedback returns 429 BEFORE invoking Turnstile Siteverify subrequest
    const fbD1 = createTestD1();
    setD1ForTests(fbD1.executor);
    const fbWorker = createTestWorkerHarness({
      env: { TURNSTILE_SECRET_KEY: "ts_sec_key" },
    });
    let siteverifyCalls = 0;
    const tsMock = installFetchMock(() => {
      siteverifyCalls += 1;
      return jsonResponse({
        success: true,
        action: "feedback_submit",
        hostname: "radar.aibuildon.com",
      });
    });
    resetFeedbackRateLimitForTests();
    try {
      for (let i = 0; i < MAX_FEEDBACK_PER_WINDOW; i++) {
        const ok = await fbWorker.fetch("/api/feedback", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": "198.51.100.99",
          },
          body: JSON.stringify({
            type: "bug",
            message: `Feedback message number ${i} with enough length`,
            turnstileToken: `tok_${i}`,
          }),
        });
        assert.equal(ok.status, 200);
      }
      assert.equal(siteverifyCalls, MAX_FEEDBACK_PER_WINDOW);
      // Clear isolate memory limiter so the next request exercises the D1 sliding-window check
      resetFeedbackRateLimitForTests();
      const blocked = await fbWorker.fetch("/api/feedback", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": "198.51.100.99",
        },
        body: JSON.stringify({
          type: "bug",
          message: "Ninth burst request must hit D1 429 before Turnstile Siteverify",
          turnstileToken: "tok_precious_single_use",
        }),
      });
      assert.equal(blocked.status, 429);
      assert.equal(siteverifyCalls, MAX_FEEDBACK_PER_WINDOW);
    } finally {
      tsMock.restore();
      resetFeedbackRateLimitForTests();
    }

    // P3-3: escapeXml strips lone UTF-16 surrogates, and formatSavedSignalsMarkdown escapes () in URLs
    const slicedEmoji = "🚀".slice(0, 1);
    const safeXml = escapeXml(`Hello ${slicedEmoji}\uFFFE & <World>`);
    assert.equal(safeXml, "Hello  &amp; &lt;World&gt;");
    assert.equal(/[\uD800-\uDFFF\uFFFE\uFFFF]/.test(safeXml), false);

    const savedMd = formatSavedSignalsMarkdown(
      [
        {
          ...trimmedDetail.item,
          sourceUrl: "https://en.wikipedia.org/wiki/SaaS_(software)",
        },
      ],
      "en",
      "https://radar.aibuildon.com"
    );
    assert.ok(savedMd.includes("https://en.wikipedia.org/wiki/SaaS_%28software%29)"));
    assert.equal(CJK_RE.test(savedMd), false);
  });
});
