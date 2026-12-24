import "./helpers/env-guard";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { NewsletterCard } from "../src/components/islands/NewsletterCard";
import { SignalCard } from "../src/components/islands/SignalCard";
import { SignalDetailActions } from "../src/components/islands/SignalDetailActions";
import { SubmitProductForm } from "../src/components/islands/SubmitProductForm";
import { setD1ForTests } from "../src/db/d1";
import {
  buildSignalDossierUpsertStatement,
  type D1SignalWriteRecord,
  refreshCorpusRuntimeSnapshot,
} from "../src/lib/d1-write-helpers";
import { EDGE_CACHE_SCHEMA_VERSION } from "../src/lib/edge-cache";
import { LOCALES } from "../src/i18n/config";
import { getDictionary } from "../src/i18n/dictionaries";
import {
  buildCardIslandCopy,
  buildDetailPrimaryActionsCopy,
  buildNewsletterIslandCopy,
} from "../src/i18n/island-copy";
import { getSubmitDocCopy } from "../src/i18n/static-docs";
import {
  buildRelaxedFts5MatchQuery,
  buildSafeFts5MatchQuery,
} from "../src/lib/fts";
import {
  normalizeNewsletterCadence,
  resetSubscribeRateLimitForTests,
  sendDailyNewsletterDigests,
  shouldSendDigestToSubscriber,
} from "../src/lib/newsletter";
import { buildEdgeWarmupUrls, buildIndexNowUrlList } from "../src/lib/revalidate";
import {
  buildHubJsonLd,
  buildRadarJsonLd,
  buildSignalDetailMetadata,
  INDEXABLE_SIGNAL_MIN_SCORE,
  isIndexableSignalDetail,
} from "../src/lib/seo";
import {
  clearSignalsRepoMemoryCache,
  getIndexableSignalEntriesSliceWithStatus,
  getIndexableSignalShardSummaryWithStatus,
  searchSignalsCorpus,
  trimSignalDetailPayloadForClient,
} from "../src/lib/signals-repo";
import {
  buildFeaturedBadgeSnippets,
  resetSubmissionRateLimitForTests,
  sanitizeSubmissionBadgeUrl,
} from "../src/lib/submissions";
import { createRadarWorkerGateway } from "../src/worker/gateway";
import type { WorkerEnv } from "../src/worker/types";
import {
  installFetchMock,
  jsonResponse,
  resetOfflineTestGuard,
} from "./helpers/env-guard";
import { createTestD1 } from "./helpers/mock-db";
import type { SignalItem } from "../src/types/signal";

function makeSampleD1Signal(
  id: string,
  overrides: Partial<D1SignalWriteRecord> = {}
): D1SignalWriteRecord {
  const dateKey = overrides.dateKey ?? "2026-12-18";
  return {
    id,
    dateKey,
    titleZh: overrides.titleZh ?? `测试产品 ${id}`,
    titleOrig: overrides.titleOrig ?? `Sample Product ${id}`,
    category: overrides.category ?? "launch",
    whatItIs: overrides.whatItIs ?? "Lightweight indie SaaS product",
    businessSignal: overrides.businessSignal ?? "$3k MRR verified",
    indieTakeaway: overrides.indieTakeaway ?? "Build focused vertical utility",
    metricsBadge: overrides.metricsBadge ?? "$3k MRR",
    metricType: overrides.metricType ?? "revenue",
    tags: overrides.tags ?? ["Micro-SaaS"],
    topics: overrides.topics ?? ["micro-saas"],
    seoSlug: overrides.seoSlug ?? `sample-product-${id}`,
    translations: overrides.translations ?? {
      en: {
        title: overrides.titleOrig ?? `Sample Product ${id}`,
        whatItIs: "Lightweight indie SaaS product",
        businessSignal: "$3k MRR verified",
        indieTakeaway: "Build focused vertical utility",
        metricsBadge: "$3k MRR",
        tags: ["Micro-SaaS"],
      },
    },
    score: overrides.score ?? 8.5,
    isTopPick: overrides.isTopPick ?? (overrides.score ?? 8.5) >= 8.5,
    sourcePlatform: overrides.sourcePlatform ?? "trustmrr",
    sourceSublabel: overrides.sourceSublabel ?? "TrustMRR",
    sourceUrl: overrides.sourceUrl ?? `https://example.com/${id}`,
    publishedAt: overrides.publishedAt ?? `${dateKey}T00:00:00.000Z`,
  };
}

const CJK_RE = /[\u4e00-\u9fff\u3040-\u30ff]/;

function createMockD1Binding(testD1: ReturnType<typeof createTestD1>) {
  const wrapPrepared = (sql: string, params: unknown[] = []) => ({
    bind(...nextParams: unknown[]) {
      return wrapPrepared(sql, nextParams);
    },
    async all() {
      return testD1.executor.query(sql, params as never);
    },
    async first() {
      return testD1.executor.first(sql, params as never);
    },
    async run() {
      return testD1.executor.run(sql, params as never);
    },
    _sql: sql,
    _params: params,
  });

  return {
    prepare(sql: string) {
      return wrapPrepared(sql);
    },
    async batch(stmts: Array<{ _sql: string; _params: unknown[] }>) {
      return testD1.executor.batch(
        stmts.map((s) => ({ sql: s._sql, params: s._params as never }))
      );
    },
  };
}

describe("Wave 5 High-ROI Growth Upgrades (Header Nav, Weekly Cadence, SEO Pruning, Badge Exchange & CJK Search)", () => {
  it("1. prunes thin < 8.0 non-dossier signals from Sitemap & robots index while hitting USING COVERING INDEX v2", async () => {
    const testD1 = createTestD1();
    try {
      await testD1.seedSignals([
        makeSampleD1Signal("sig-high-88", {
          dateKey: "2026-12-18",
          score: 8.8,
          sourceUrl: "https://example.com/high-88",
        }),
        makeSampleD1Signal("sig-edge-80", {
          dateKey: "2026-12-18",
          score: 8.0,
          sourceUrl: "https://example.com/edge-80",
        }),
        makeSampleD1Signal("sig-thin-74", {
          dateKey: "2026-12-18",
          score: 7.4,
          sourceUrl: "https://example.com/thin-74",
        }),
      ]);

      // Verify EXPLAIN QUERY PLAN hits signal_items_indexable_v2_covering_idx with ZERO temp B-tree
      const plan = testD1.sqlite
        .prepare(
          `EXPLAIN QUERY PLAN
           SELECT id, seo_slug, date_key, score
           FROM signal_items
           WHERE score >= 8.0 AND seo_slug != ''
           ORDER BY date_key DESC, score DESC
           LIMIT 1000`
        )
        .all() as Array<{ detail: string }>;
      const planStr = plan.map((p) => p.detail).join(" | ");
      assert.ok(
        planStr.includes(
          "USING COVERING INDEX signal_items_indexable_v2_covering_idx"
        ),
        `Expected USING COVERING INDEX v2, got: ${planStr}`
      );
      assert.equal(planStr.includes("USE TEMP B-TREE"), false);

      setD1ForTests(testD1.executor);
      clearSignalsRepoMemoryCache();
      const slice = await getIndexableSignalEntriesSliceWithStatus(0, 50);
      assert.deepEqual(
        slice.entries.map((e) => e.id),
        ["sig-high-88", "sig-edge-80"]
      );

      // robots index gate: < 8.0 without LLM dossier -> noindex, follow; with LLM dossier -> index, follow
      assert.equal(INDEXABLE_SIGNAL_MIN_SCORE, 8.0);
      assert.equal(isIndexableSignalDetail({ score: 7.4 }, null), false);
      assert.equal(
        isIndexableSignalDetail({ score: 7.4 }, { source: "fallback" }),
        false
      );
      assert.equal(
        isIndexableSignalDetail({ score: 7.4 }, { source: "llm" }),
        true
      );
      assert.equal(isIndexableSignalDetail({ score: 8.0 }, null), true);

      const baseItem: SignalItem = {
        id: "sig-thin-74",
        slug: "thin-sample-sig-thin-74",
        dateKey: "2026-12-18",
        title: "Thin Sample Product",
        titleZh: "薄页示例产品",
        titleOrig: "Thin Sample Product",
        category: "launch",
        whatItIs: "A concise launch summary.",
        businessSignal: "Early pricing test.",
        indieTakeaway: "Watch retention.",
        metricsBadge: "80 upvotes",
        metricType: "heat",
        tags: ["SaaS"],
        topics: ["micro-saas"],
        score: 7.4,
        isTopPick: false,
        sourcePlatform: "producthunt",
        sourceSublabel: "Product Hunt",
        sourceUrl: "https://example.com/thin-74",
        publishedAt: "2026-12-18T00:00:00.000Z",
      };
      const thinMeta = buildSignalDetailMetadata({
        locale: "en",
        item: baseItem,
      });
      assert.deepEqual(thinMeta.robots, { index: false, follow: true });

      const highMeta = buildSignalDetailMetadata({
        locale: "en",
        item: { ...baseItem, score: 8.4 },
      });
      assert.deepEqual(highMeta.robots, { index: true, follow: true });
    } finally {
      setD1ForTests(null);
      clearSignalsRepoMemoryCache();
    }
  });

  it("2. recovers multi-word natural CJK FTS5 queries via relaxed OR + BM25 fallback instead of 0 hits", async () => {
    const testD1 = createTestD1();
    try {
      await testD1.seedSignals([
        makeSampleD1Signal("sig-cjk-video", {
          dateKey: "2026-12-18",
          titleZh: "独立开发出海短视频自动剪辑工具月入 $12k",
          titleOrig: "Indie short video auto-editing tool hits $12k MRR",
          whatItIs: "面向独立创作者的浏览器短视频字幕与自动剪辑工具",
          businessSignal: "订阅制 $29/月，月营收 $12k",
          indieTakeaway: "切入细分短视频工作流痛点",
          score: 9.0,
          sourceUrl: "https://example.com/cjk-video",
        }),
      ]);

      // Cross-word bigram query ("独立开发视频剪辑" has cross-word bigram "发视" absent from doc!)
      const strict = buildSafeFts5MatchQuery("独立开发视频剪辑");
      const relaxed = buildRelaxedFts5MatchQuery("独立开发视频剪辑");
      assert.ok(strict && strict.includes('"发视"'));
      assert.ok(relaxed && relaxed.includes(" OR "));

      setD1ForTests(testD1.executor);
      const res = await searchSignalsCorpus({
        query: "独立开发视频剪辑",
        locale: "zh",
      });
      assert.equal(res.storageMode, "d1");
      assert.equal(res.items.length, 1);
      assert.equal(res.items[0]?.id, "sig-cjk-video");
    } finally {
      setD1ForTests(null);
    }
  });

  it("3. supports Newsletter weekly/daily cadence end-to-end (UI, API persistence, Monday gating & 4-locale hygiene)", async () => {
    resetSubscribeRateLimitForTests();
    const testD1 = createTestD1();
    const resendCalls: Array<{ url: string; body: Record<string, unknown> }> = [];

    installFetchMock(async (input, init) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      resendCalls.push({ url, body });
      return jsonResponse({ id: "email_ok" });
    });

    try {
      // Cadence gating unit checks (2026-12-14 is Monday; 2026-12-15 is Tuesday)
      assert.equal(normalizeNewsletterCadence("weekly"), "weekly");
      assert.equal(normalizeNewsletterCadence("invalid", "daily"), "daily");
      assert.equal(
        shouldSendDigestToSubscriber({
          cadence: "weekly",
          dateKey: "2026-12-14", // Monday
          lastSentDate: null,
        }),
        true
      );
      assert.equal(
        shouldSendDigestToSubscriber({
          cadence: "weekly",
          dateKey: "2026-12-15", // Tuesday
          lastSentDate: null,
        }),
        false
      );
      assert.equal(
        shouldSendDigestToSubscriber({
          cadence: "weekly",
          dateKey: "2026-12-15",
          lastSentDate: "2026-12-14",
        }),
        false
      );
      assert.equal(
        shouldSendDigestToSubscriber({
          cadence: "daily",
          dateKey: "2026-12-15",
          lastSentDate: "2026-12-14",
        }),
        true
      );

      // Subscribe with cadence: "weekly" via Worker API
      const gateway = createRadarWorkerGateway({
        fallbackFetch: () => new Response("Not Found", { status: 404 }),
      });
      const env = {
        DB: createMockD1Binding(testD1),
        RESEND_API_KEY: "re_test_wave5_key",
        NEXT_PUBLIC_SITE_URL: "https://radar.aibuildon.com",
      } as unknown as WorkerEnv;

      const subRes = await gateway.fetch(
        new Request("https://radar.aibuildon.com/api/newsletter/subscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "weekly.founder@example.com",
            locale: "en",
            cadence: "weekly",
          }),
        }),
        env,
        { waitUntil: () => {} }
      );
      assert.equal(subRes.status, 200);
      const saved = testD1.findSubscriberByEmail("weekly.founder@example.com");
      assert.ok(saved);
      assert.equal(saved.cadence, "weekly");
      assert.equal(resendCalls.length, 1);
      assert.ok(
        String(resendCalls[0]?.body.subject ?? "").includes("Weekly"),
        "Weekly confirmation email must reflect weekly cadence"
      );

      // Confirm weekly subscriber + seed a daily subscriber, then verify Tuesday run skips weekly
      await testD1.seedSubscribers([
        {
          id: "sub-daily-active",
          email: "daily.founder@example.com",
          locale: "en",
          cadence: "daily",
          status: "active",
          unsubscribeToken: "unsub_daily_111111111111111111111111",
        },
        {
          id: "sub-weekly-active",
          email: "weekly.active@example.com",
          locale: "en",
          cadence: "weekly",
          status: "active",
          unsubscribeToken: "unsub_weekly_222222222222222222222222",
        },
      ]);

      const sampleSignal: SignalItem = {
        id: "sig-digest-1",
        slug: "digest-sample-sig-digest-1",
        dateKey: "2026-12-15",
        title: "Digest Sample",
        titleZh: "周报示例",
        titleOrig: "Digest Sample",
        category: "revenue",
        whatItIs: "Sample SaaS",
        businessSignal: "$10k MRR",
        indieTakeaway: "Ship fast",
        metricsBadge: "$10k MRR",
        metricType: "revenue",
        tags: ["SaaS"],
        topics: ["micro-saas"],
        score: 9.1,
        isTopPick: true,
        sourcePlatform: "trustmrr",
        sourceSublabel: "TrustMRR",
        sourceUrl: "https://example.com/digest-1",
        publishedAt: "2026-12-15T00:00:00.000Z",
      };

      resendCalls.length = 0;
      await sendDailyNewsletterDigests({
        d1: testD1.executor,
        dateKey: "2026-12-15", // Tuesday -> only daily subscriber should receive
        allItems: [sampleSignal],
        summaryNote: "Tuesday digest",
        rateLimitDelayMs: 0,
        env: { RESEND_API_KEY: "re_test_wave5_key" },
      });
      assert.equal(resendCalls.length, 1);
      const tuesdayBatch = resendCalls[0]?.body as unknown as Array<{
        to: string[];
      }>;
      assert.deepEqual(
        tuesdayBatch.map((m) => m.to[0]),
        ["daily.founder@example.com"]
      );

      // Verify Sidebar places NewsletterCard above Top 3 & all 4 locales render clean SSR
      const sidebarSrc = readFileSync(
        resolve(process.cwd(), "src/components/astro/Sidebar.astro"),
        "utf8"
      );
      assert.ok(
        sidebarSrc.indexOf("<NewsletterCard") <
          sidebarSrc.indexOf("topThreeItems.length"),
        "NewsletterCard must appear above Top 3 in Sidebar.astro"
      );

      for (const loc of LOCALES) {
        const html = renderToString(
          h(NewsletterCard, {
            copy: buildNewsletterIslandCopy(loc),
            locale: loc,
            placement: "sidebar",
          })
        );
        assert.ok(html.includes('data-newsletter-cadence="weekly"'));
        assert.ok(html.includes('data-cadence-option="weekly"'));
        assert.ok(html.includes('data-cadence-option="daily"'));
        if (loc === "en") {
          assert.equal(CJK_RE.test(html), false);
        }
      }
    } finally {
      resetOfflineTestGuard();
      resetSubscribeRateLimitForTests();
    }
  });

  it("4. implements /submit Badge Fast-Track exchange, static SVG badges, Header primary nav & PostHog localhost/opt-out guard", async () => {
    resetSubmissionRateLimitForTests();
    const testD1 = createTestD1();
    const webhookCalls: Array<{ title?: string; body?: string }> = [];

    installFetchMock(async (_input, init) => {
      const raw = init?.body ? String(init.body) : "";
      webhookCalls.push({ body: raw });
      return jsonResponse({ ok: true });
    });

    try {
      // Static SVG badges exist in public/badges/
      for (const theme of ["dark", "light"] as const) {
        const badgePath = resolve(
          process.cwd(),
          `public/badges/featured-${theme}.svg`
        );
        assert.ok(existsSync(badgePath), `Missing ${badgePath}`);
        const svg = readFileSync(badgePath, "utf8");
        assert.ok(svg.includes("AI Founder Radar"));
        assert.ok(svg.includes("FEATURED ON"));
      }

      // Badge snippet generator & URL sanitizer
      const darkSnip = buildFeaturedBadgeSnippets({
        siteUrl: "https://radar.aibuildon.com",
        locale: "en",
        theme: "dark",
      });
      assert.ok(darkSnip.html.includes("/badges/featured-dark.svg"));
      assert.ok(darkSnip.html.includes('rel="noopener"'));
      assert.equal(darkSnip.html.includes("nofollow"), false);
      assert.ok(darkSnip.markdown.includes("![Featured on AI Founder Radar]"));

      assert.deepEqual(sanitizeSubmissionBadgeUrl(""), { ok: true, value: "" });
      assert.deepEqual(
        sanitizeSubmissionBadgeUrl("https://mytool.app/footer"),
        { ok: true, value: "https://mytool.app/footer" }
      );
      assert.equal(
        sanitizeSubmissionBadgeUrl("http://127.0.0.1/badge").ok,
        false
      );
      assert.equal(
        sanitizeSubmissionBadgeUrl("javascript:alert(1)").ok,
        false
      );

      // POST /api/submissions with badgeUrl persists badge_url, returns fastTrack: true & tags Ops Alert
      const gateway = createRadarWorkerGateway({
        fallbackFetch: () => new Response("Not Found", { status: 404 }),
      });
      const env = {
        DB: createMockD1Binding(testD1),
        OPS_ALERT_WEBHOOK_URL: "https://hooks.slack.com/services/T0/B0/XXXX",
      } as unknown as WorkerEnv;

      const res = await gateway.fetch(
        new Request("https://radar.aibuildon.com/api/submissions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            productName: "BadgeSwapSaaS",
            productUrl: "https://badgeswap.example.com",
            tagline: "Automated release notes and changelog widgets for indie SaaS teams.",
            metricsProof: "$2.4k MRR via Stripe",
            badgeUrl: "https://badgeswap.example.com/#footer",
            contactEmail: "founder@badgeswap.example.com",
            locale: "en",
          }),
        }),
        env,
        { waitUntil: () => {} }
      );
      assert.equal(res.status, 200);
      const data = (await res.json()) as {
        ok: boolean;
        id: string;
        fastTrack: boolean;
      };
      assert.equal(data.ok, true);
      assert.equal(data.fastTrack, true);

      const row = testD1.sqlite
        .prepare("SELECT badge_url FROM product_submissions WHERE id = ?")
        .get(data.id) as { badge_url: string } | undefined;
      assert.equal(row?.badge_url, "https://badgeswap.example.com/#footer");
      assert.ok(
        webhookCalls.some((c) => (c.body ?? "").includes("[BADGE FAST-TRACK]")),
        "Ops alert must highlight [BADGE FAST-TRACK] submissions"
      );

      // SSR SubmitProductForm includes badgeUrl input, badge preview & copy button with zero EN CJK leaks
      for (const loc of LOCALES) {
        const copy = getSubmitDocCopy(loc);
        const dict = getDictionary(loc);
        assert.ok(dict.header.navWeeklyMrr.length >= 2);
        assert.ok(dict.header.navTopics.length >= 2);
        assert.ok(dict.header.navSubmit.length >= 2);

        const ssr = renderToString(
          h(SubmitProductForm, {
            locale: loc,
            copy: copy.form,
            siteUrl: "https://radar.aibuildon.com",
          })
        );
        assert.ok(ssr.includes('name="badgeUrl"'));
        assert.ok(ssr.includes("/badges/featured-dark.svg"));
        assert.ok(ssr.includes('data-copy-badge-btn="true"'));
        if (loc === "en") {
          assert.equal(
            CJK_RE.test(
              JSON.stringify({
                headerNav: [
                  dict.header.navWeeklyMrr,
                  dict.header.navTopics,
                  dict.header.navSubmit,
                ],
                copy,
                ssr,
              })
            ),
            false
          );
        }
      }

      // Header primary nav & PostHog localhost/opt-out guard present in Astro templates
      const headerSrc = readFileSync(
        resolve(process.cwd(), "src/components/astro/Header.astro"),
        "utf8"
      );
      assert.ok(headerSrc.includes('data-header-primary-nav="true"'));
      assert.ok(headerSrc.includes("/reports/weekly-revenue"));
      assert.ok(headerSrc.includes("#hub-directory"));
      assert.ok(headerSrc.includes("/submit"));

      const baseLayoutSrc = readFileSync(
        resolve(process.cwd(), "src/layouts/BaseLayout.astro"),
        "utf8"
      );
      assert.ok(baseLayoutSrc.includes('h==="localhost"'));
      assert.ok(baseLayoutSrc.includes('afr_ignore_analytics'));
    } finally {
      resetOfflineTestGuard();
      resetSubmissionRateLimitForTests();
    }
  });

  it("6. converges Plan A crawl budget: IndexNow >= 8.0, < 8.0 dossier Sitemap parity, ItemList filtering, nofollow guards & v14 cache bump", async () => {
    assert.equal(EDGE_CACHE_SCHEMA_VERSION, "15");

    const testD1 = createTestD1();
    try {
      await testD1.seedSignals([
        makeSampleD1Signal("sig-top-89", {
          dateKey: "2026-12-20",
          score: 8.9,
          seoSlug: "top-product-sig-top-89",
          sourceUrl: "https://example.com/top-89",
        }),
        makeSampleD1Signal("sig-dossier-76", {
          dateKey: "2026-12-20",
          score: 7.6,
          seoSlug: "deep-dossier-product-sig-dossier-76",
          sourceUrl: "https://example.com/dossier-76",
        }),
        makeSampleD1Signal("sig-thin-72", {
          dateKey: "2026-12-20",
          score: 7.2,
          seoSlug: "thin-layer-a-sig-thin-72",
          sourceUrl: "https://example.com/thin-72",
        }),
      ]);

      // Attach an LLM commercial dossier to the 7.6 signal (matching `--min-score=7.5` dossier pipeline)
      const emptyLocalized = {
        profitabilityVerdict: "Profitable",
        revenueAndPricing: "$4k MRR",
        userScaleAndTraction: "600 users",
        targetIcpAndTrigger: "Solo founders",
        distributionPlaybook: "SEO",
        techStackAnalysis: "Astro + D1",
        replicationAngles: ["Vertical niche"],
        risksAndRedFlags: ["Churn"],
        validationChecklist: ["Ship landing page"],
      };
      const dossierStmt = buildSignalDossierUpsertStatement({
        signalId: "sig-dossier-76",
        zh: emptyLocalized,
        "zh-TW": emptyLocalized,
        en: emptyLocalized,
        ja: emptyLocalized,
        metrics: {
          profitabilityStatus: "verified_profitable",
          techStackConfirmed: ["Astro"],
          techStackRecommended: ["Cloudflare D1"],
          mvpWeeks: "2-4w",
          scores: {
            buildSpeed: 4,
            grossMargin: 5,
            distributionEase: 4,
            moatStrength: 3,
          },
        },
      });
      await testD1.executor.run(dossierStmt.sql, dossierStmt.params);
      const refreshedSnap = await refreshCorpusRuntimeSnapshot(testD1.executor);

      // Sitemap count & slice include 8.9 AND 7.6 dossier-backed signal, while excluding 7.2 thin signal
      assert.equal(refreshedSnap.sitemapShardSummary.totalCount, 2);

      setD1ForTests(testD1.executor);
      clearSignalsRepoMemoryCache();
      const summaryRes = await getIndexableSignalShardSummaryWithStatus(1000);
      assert.equal(summaryRes.summary?.totalCount, 2);

      const sliceRes = await getIndexableSignalEntriesSliceWithStatus(0, 50);
      assert.deepEqual(
        sliceRes.entries.map((e) => e.id),
        ["sig-top-89", "sig-dossier-76"]
      );

      // Metadata & JSON-LD ItemList convergence
      const highSignal: SignalItem = {
        id: "sig-top-89",
        slug: "top-product-sig-top-89",
        dateKey: "2026-12-20",
        title: "Top Product",
        titleZh: "高分产品",
        titleOrig: "Top Product",
        category: "revenue",
        whatItIs: "High conviction SaaS.",
        businessSignal: "$10k MRR.",
        indieTakeaway: "Clear ROI.",
        metricsBadge: "$10k MRR",
        metricType: "revenue",
        tags: ["SaaS"],
        topics: ["micro-saas"],
        score: 8.9,
        isTopPick: true,
        sourcePlatform: "trustmrr",
        sourceSublabel: "TrustMRR",
        sourceUrl: "https://example.com/top-89",
        publishedAt: "2026-12-20T00:00:00.000Z",
      };
      const thinSignal: SignalItem = {
        ...highSignal,
        id: "sig-thin-72",
        slug: "thin-layer-a-sig-thin-72",
        title: "Thin Signal",
        score: 7.2,
        isTopPick: false,
        sourcePlatform: "producthunt",
      };

      // IndexNow & Edge Warmup exclude < 8.0 non-dossier items
      const idxUrls = buildIndexNowUrlList({
        siteUrl: "https://radar.aibuildon.com",
        dateKey: "2026-12-20",
        items: [highSignal, thinSignal],
        extraSignalSlugs: ["deep-dossier-product-sig-dossier-76"],
      });
      assert.ok(
        idxUrls.some((u) => u.includes("top-product-sig-top-89"))
      );
      assert.ok(
        idxUrls.some((u) =>
          u.includes("deep-dossier-product-sig-dossier-76")
        )
      );
      assert.equal(
        idxUrls.some((u) => u.includes("thin-layer-a-sig-thin-72")),
        false
      );

      const warmUrls = buildEdgeWarmupUrls({
        siteUrl: "https://radar.aibuildon.com",
        dateKey: "2026-12-20",
        items: [highSignal, thinSignal],
      });
      assert.equal(
        warmUrls.some((u) => u.includes("thin-layer-a-sig-thin-72.md")),
        false
      );

      const thinDetailMeta = buildSignalDetailMetadata({
        locale: "en",
        item: thinSignal,
      });
      assert.equal(thinDetailMeta.robots.index, false);
      assert.equal("text/markdown" in thinDetailMeta.alternates.types, false);

      const highDetailMeta = buildSignalDetailMetadata({
        locale: "en",
        item: highSignal,
      });
      assert.equal(highDetailMeta.robots.index, true);
      assert.ok(highDetailMeta.alternates.types["text/markdown"]?.endsWith(".md"));

      const boardJsonLd = buildRadarJsonLd({
        locale: "en",
        dateKey: "2026-12-20",
        isArchiveRoute: false,
        overview: {
          dateKey: "2026-12-20",
          scannedCount: 20,
          selectedCount: 2,
          estimatedReadMinutes: 3,
          summaryNote: "Summary",
        },
        items: [highSignal, thinSignal],
      });
      const boardList = (
        boardJsonLd["@graph"][1] as {
          mainEntity: {
            numberOfItems: number;
            itemListElement: Array<{ url: string }>;
          };
        }
      ).mainEntity;
      assert.equal(boardList.numberOfItems, 1);
      assert.equal(
        boardList.itemListElement.some((el) =>
          el.url.includes("thin-layer-a-sig-thin-72")
        ),
        false
      );

      const hubJsonLd = buildHubJsonLd({
        locale: "en",
        kind: "topic",
        slug: "micro-saas",
        seoTitle: "Micro-SaaS",
        h1: "Micro-SaaS",
        description: "Desc",
        breadcrumbLabel: "Micro-SaaS",
        latestDateKey: "2026-12-20",
        items: [highSignal, thinSignal],
      });
      const hubList = (
        hubJsonLd["@graph"][2] as {
          mainEntity: { numberOfItems: number };
        }
      ).mainEntity;
      assert.equal(hubList.numberOfItems, 1);

      // UI link nofollow guards on thin SignalCard & .md Twin buttons
      const cardCopy = buildCardIslandCopy("en");
      const thinClientPayload = trimSignalDetailPayloadForClient({
        locale: "en",
        storageMode: "d1",
        item: thinSignal,
        benchmark: {
          corpusSize: 10,
          peerCount: 3,
          peerRevenueCount: 2,
          peerAvgScore: 8.1,
          higherOrEqualRank: 8,
          topPercentile: 80,
          primaryTopicSlug: "micro-saas",
        },
        relatedItems: [],
        relatedScope: "topic",
        primaryTopicSlug: "micro-saas",
        tools: [],
        hubDirectory: { topics: [], sources: [] },
        latestDateKey: "2026-12-20",
      });
      const highClientPayload = trimSignalDetailPayloadForClient({
        locale: "en",
        storageMode: "d1",
        item: highSignal,
        benchmark: {
          corpusSize: 10,
          peerCount: 3,
          peerRevenueCount: 2,
          peerAvgScore: 8.1,
          higherOrEqualRank: 1,
          topPercentile: 10,
          primaryTopicSlug: "micro-saas",
        },
        relatedItems: [],
        relatedScope: "topic",
        primaryTopicSlug: "micro-saas",
        tools: [],
        hubDirectory: { topics: [], sources: [] },
        latestDateKey: "2026-12-20",
      });

      const thinCardHtml = renderToString(
        h(SignalCard, {
          item: thinClientPayload.item,
          locale: "en",
          copy: cardCopy,
          isBookmarked: false,
          onToggleBookmark: () => {},
        })
      );
      assert.ok(thinCardHtml.includes('rel="nofollow"'));

      const highCardHtml = renderToString(
        h(SignalCard, {
          item: highClientPayload.item,
          locale: "en",
          copy: cardCopy,
          isBookmarked: false,
          onToggleBookmark: () => {},
        })
      );
      assert.equal(highCardHtml.includes('rel="nofollow"'), false);

      const detailActionsHtml = renderToString(
        h(SignalDetailActions, {
          section: "actions",
          locale: "en",
          item: highClientPayload.item,
          copy: buildDetailPrimaryActionsCopy("en"),
          markdownTwinHref: "/en/signal/top-product-sig-top-89.md",
        })
      );
      assert.ok(detailActionsHtml.includes('rel="nofollow noopener noreferrer"'));
    } finally {
      setD1ForTests(null);
      clearSignalsRepoMemoryCache();
    }
  });
});
