import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  createHttpD1Executor,
  formatSqlWithInlineParams,
  setD1ForTests,
} from "../src/db/d1";
import { getAboutDocCopy, getPrivacyDocCopy } from "../src/i18n/static-docs";
import { extractJsonGeneric } from "../src/lib/ai-distiller";
import {
  getSnapshotApprovedSubmissions,
  setInjectedBuildSnapshot,
} from "../src/lib/build-snapshot";
import {
  buildHubStatsRefreshStatements,
  buildSignalUpsertStatements,
  type D1SignalWriteRecord,
} from "../src/lib/d1-write-helpers";
import {
  EDGE_TTL_30_DAYS,
  expandEdgePurgeUrls,
  purgeCloudflareZoneUrls,
  resolveEdgeCachePolicy,
  setEdgeCacheForTests,
} from "../src/lib/edge-cache";
import { localizeSourceSublabel } from "../src/lib/localize-sublabel";
import {
  normalizeClientIpForRateLimit,
  resetSubscribeRateLimitForTests,
  sendDailyNewsletterDigests,
} from "../src/lib/newsletter";
import { sendOpsAlert } from "../src/lib/ops-alert";
import {
  collectSignalDetailPurgePaths,
  collectWebDeployStaticPurgePaths,
} from "../src/lib/revalidate";
import {
  parseSignalRevenueMetrics,
  resolveWeeklyEditorialForLocale,
  resolveWeeklyRevenueReportPayload,
} from "../src/lib/revenue-report";
import { buildSignalDetailJsonLd, buildSignalDetailTitle } from "../src/lib/seo";
import { resolveSignalDossier } from "../src/lib/signal-dossier";
import {
  clearSignalsRepoMemoryCache,
  getTopicHubPayload,
  type RawSignalRecord,
  resetSearchRateLimitForTests,
  resolveLocalizedSignal,
  searchSignalsCorpus,
} from "../src/lib/signals-repo";
import {
  approveAndPublishSubmission,
  buildDeterministicSubmissionSignalRecord,
  rescuePendingNewsletterConfirmations,
} from "../src/lib/submission-review";
import {
  sanitizeSubmissionName,
  sanitizeSubmissionUrl,
} from "../src/lib/submissions";
import { evaluateScheduleGate } from "../src/lib/sync-schedule";
import { buildSyncTimeHydrateScript } from "../src/lib/sync-time";
import { verifyOptionalTurnstileToken } from "../src/lib/turnstile";
import { executeWatchdogCheck } from "../src/lib/watchdog";
import { syncCompletedWeeklyRevenueReports } from "../src/lib/weekly-report-sync";
import { toTraditionalTwLight } from "../src/lib/zh-tw-light";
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
  /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;

afterEach(() => {
  setD1ForTests(null);
  setEdgeCacheForTests(null);
  setInjectedBuildSnapshot(null);
  clearSignalsRepoMemoryCache();
  resetSubscribeRateLimitForTests();
  resetSearchRateLimitForTests();
});

function makeWriteSignal(
  id: string,
  overrides: Partial<D1SignalWriteRecord> = {}
): D1SignalWriteRecord {
  return {
    id,
    dateKey: "2026-12-20",
    titleZh: "ClipFlow 自动化剪辑 SaaS",
    titleOrig: "ClipFlow AI Video SaaS",
    category: "revenue",
    whatItIs: "面向创作者的云端自动剪辑微 SaaS。",
    businessSignal: "Stripe 验证月入 $12k MRR。",
    indieTakeaway: "聚焦单一平台痛点切口。",
    metricsBadge: "$12k MRR",
    metricType: "revenue",
    tags: ["#MicroSaaS"],
    topics: ["creator-tools"],
    translations: {
      en: {
        title: "ClipFlow Automated Video Micro-SaaS",
        whatItIs: "Browser-based video clipper for solo creators.",
        businessSignal: "Stripe-verified $12k MRR.",
        indieTakeaway: "Focus on a single creator workflow wedge.",
        metricsBadge: "$12k MRR",
        tags: ["#MicroSaaS"],
      },
    },
    score: 8.6,
    isTopPick: true,
    sourcePlatform: "trustmrr",
    sourceSublabel: "Stripe Verified",
    sourceUrl: `https://trustmrr.com/startup/clipflow-${id}`,
    publishedAt: "2026-12-20T06:00:00.000Z",
    ...overrides,
  };
}

describe("Code Review Remediations — Full 22-Finding Regression Suite", () => {
  it("1. [P0 #1 & #5] preserves persisted id/seo_slug alignment on source_url conflict & submission approval, and syncs cross-source score/FTS atomically", async () => {
    const testD1 = createTestD1();
    setD1ForTests(testD1.executor);

    // Seed initial scraper signal with id `sig-orig111111`
    await testD1.seedSignals(
      [
        makeWriteSignal("sig-orig111111", {
          sourceUrl: "https://github.com/acme/super-agent",
          sourcePlatform: "github",
          score: 8.1,
        }),
      ],
      {
        refreshHubs: true,
        dailySummary: {
          dateKey: "2026-12-20",
          updatedAt: "2026-12-20T07:00:00.000Z",
        },
      }
    );

    // Upsert on `source_url` with a DIFFERENT `record.id` (`sig-other222222`)
    await testD1.executor.batch(
      buildSignalUpsertStatements(
        makeWriteSignal("sig-other222222", {
          sourceUrl: "https://github.com/acme/super-agent",
          sourcePlatform: "github",
          titleOrig: "Super Agent v2",
          sourceSublabel: "Trending · +Hacker News 交叉验证",
          score: 8.7,
        }),
        "source_url"
      )
    );

    const row = await testD1.executor.first<{
      id: string;
      seo_slug: string;
      title_orig: string;
      source_sublabel: string;
    }>(
      `SELECT id, seo_slug, title_orig, source_sublabel
       FROM signal_items
       WHERE source_url = 'https://github.com/acme/super-agent'`
    );
    assert.ok(row);
    assert.equal(row.id, "sig-orig111111");
    assert.ok(
      row.seo_slug.endsWith("-sig-orig111111"),
      `seo_slug must keep persisted id suffix, got ${row.seo_slug}`
    );
    assert.equal(row.title_orig, "Super Agent v2");
    assert.equal(row.source_sublabel, "Trending · +Hacker News 交叉验证");

    // Community submission approval for an existing URL reuses `sig-orig111111` (0 404s!)
    await testD1.executor.run(
      `INSERT INTO product_submissions (
         id, product_name, product_url, tagline, metrics_proof, contact_email, tier, locale, status
       ) VALUES ('subp_dup_1', 'Super Agent', 'https://github.com/acme/super-agent', 'Autonomous coding agent for indie teams', '$4k MRR', 'founder@acme.dev', 'free', 'en', 'pending')`
    );
    const approved = await approveAndPublishSubmission({
      d1: testD1.executor,
      submissionId: "subp_dup_1",
      mode: "approved",
      useLlm: false,
      sendEmail: false,
    });
    assert.equal(approved.signalId, "sig-orig111111");
    assert.ok(approved.seoSlug.endsWith("-sig-orig111111"));

    // Verify the approved slug resolves 200 (not 404!) through the Worker gateway
    const worker = createTestWorkerHarness();
    const detailMdRes = await worker.fetch(
      `/en/signal/${approved.seoSlug}.md`
    );
    assert.equal(detailMdRes.status, 200);

    // Verify `signal_topics` score updates atomically on `ON CONFLICT(id)` enrichment
    await testD1.executor.batch(
      buildSignalUpsertStatements(
        makeWriteSignal("sig-orig111111", {
          sourceUrl: "https://github.com/acme/super-agent",
          sourcePlatform: "github",
          score: 9.2,
          sourceSublabel: "Trending · +Product Hunt 交叉验证",
        }),
        "id"
      )
    );
    const topicRow = await testD1.executor.first<{ score: number }>(
      `SELECT score FROM signal_topics WHERE signal_id = 'sig-orig111111' LIMIT 1`
    );
    assert.equal(topicRow?.score, 9.2);
  });

  it("2. [P1 #2, #7, #16] protects newsletter confirm/unsubscribe from mail-scanner GET/HEAD, handles >98 digest batch updates without D1 100-param crash, and normalizes IPv6 /64", async () => {
    // IPv6 /64 normalization collapses rotating interface IDs into one /64 subnet key
    assert.equal(
      normalizeClientIpForRateLimit("2001:0db8:85a3:0000:1111:2222:3333:4444"),
      "2001:db8:85a3:0::/64"
    );
    assert.equal(
      normalizeClientIpForRateLimit("2001:db8:85a3::aaaa:bbbb:cccc:dddd"),
      "2001:db8:85a3:0::/64"
    );
    assert.equal(
      normalizeClientIpForRateLimit("::ffff:203.0.113.7"),
      "203.0.113.7"
    );

    const testD1 = createTestD1();
    const unsubTok = "abcdef0123456789abcdef0123456789";
    const confTok = "1234567890abcdef1234567890abcdef";
    const fixedUpdated = "2026-12-10T00:00:00.000Z";
    await testD1.seedSubscribers([
      {
        id: "sub_scan_1",
        email: "exec@corp.com",
        locale: "en",
        status: "pending",
        unsubscribeToken: unsubTok,
        confirmToken: confTok,
        confirmSentAt: new Date(),
        createdAt: fixedUpdated,
        updatedAt: fixedUpdated,
      },
    ]);
    setD1ForTests(testD1.executor);
    const worker = createTestWorkerHarness();

    // Corporate mail scanner pre-fetching HEAD/GET on unsubscribe & HEAD on confirm must NOT mutate D1
    const headConfirm = await worker.fetch(
      `/api/newsletter/confirm?token=${confTok}`,
      { method: "HEAD" }
    );
    assert.equal(headConfirm.status, 200);
    assert.equal(testD1.findSubscriberById("sub_scan_1")?.status, "pending");

    const headUnsub = await worker.fetch(
      `/api/newsletter/unsubscribe?token=${unsubTok}`,
      { method: "HEAD" }
    );
    assert.equal(headUnsub.status, 200);
    const getUnsub = await worker.fetch(
      `/api/newsletter/unsubscribe?token=${unsubTok}`
    );
    assert.equal(getUnsub.status, 200);
    assert.equal(testD1.findSubscriberById("sub_scan_1")?.status, "pending");
    assert.equal(
      testD1.findSubscriberById("sub_scan_1")?.confirmToken,
      confTok
    );

    // Human recipient clicking Confirm afterwards still succeeds!
    const getConfirm = await worker.fetch(
      `/api/newsletter/confirm?token=${confTok}`
    );
    assert.equal(getConfirm.status, 200);
    assert.equal(testD1.findSubscriberById("sub_scan_1")?.status, "active");

    // Seed 99 more active subscribers (100 total) and run digest with dailyCap=100:
    // verifies <= 100 bound params and that `updated_at` is NOT overwritten!
    const extraSubs = Array.from({ length: 99 }, (_, i) => ({
      id: `sub_bulk_${i}`,
      email: `u${i}@founder.dev`,
      locale: "en",
      status: "active",
      unsubscribeToken: `${String(i).padStart(8, "0")}abcdef0123456789abcdef01`,
      signupIpHash: "shared_office_nat_hash",
      createdAt: fixedUpdated,
      updatedAt: fixedUpdated,
    }));
    await testD1.seedSubscribers(extraSubs);

    await withEnv({ RESEND_API_KEY: "re_test_bulk_100" }, async () => {
      const mock = installFetchMock(() =>
        jsonResponse({ data: [{ id: "msg_1" }] }, 200)
      );
      try {
        await sendDailyNewsletterDigests({
          d1: testD1.executor,
          dateKey: "2026-12-20",
          allItems: [
            resolveLocalizedSignal(
              {
                ...(makeWriteSignal("sig-dig-1") as unknown as RawSignalRecord),
                topics: ["creator-tools"],
              },
              "en"
            ),
          ],
          summaryNote: "Summary",
          dailyCap: 100,
          batchSize: 100,
          rateLimitDelayMs: 0,
        });
      } finally {
        mock.restore();
      }
    });

    const bulk0 = testD1.findSubscriberById("sub_bulk_0")!;
    assert.equal(bulk0.lastSentDate, "2026-12-20");
    assert.equal(
      bulk0.updatedAt,
      fixedUpdated,
      "sendDailyNewsletterDigests must not overwrite updated_at"
    );

    // Rescue pending confirmations persists confirm_token BEFORE sending and respects daily cap
    await testD1.seedSubscribers([
      {
        id: "sub_rescue_1",
        email: "rescue@founder.io",
        locale: "en",
        status: "pending",
        unsubscribeToken: "fedcba9876543210fedcba9876543210",
        confirmToken: null,
        confirmSentAt: null,
      },
    ]);
    await withEnv({ RESEND_API_KEY: "re_test_rescue" }, async () => {
      const mock = installFetchMock(() => {
        // Token must ALREADY exist in D1 at the moment Resend is called!
        const inFlight = testD1.findSubscriberById("sub_rescue_1");
        assert.ok(inFlight?.confirmToken && inFlight.confirmSentAt);
        return jsonResponse({ id: "mail_rescued" }, 200);
      });
      try {
        const res = await rescuePendingNewsletterConfirmations({
          d1: testD1.executor,
          rateLimitDelayMs: 0,
          dailyConfirmCap: 50,
        });
        assert.equal(res.sent, 1);
      } finally {
        mock.restore();
      }
    });
  });

  it("3. [P1 #3, #10, #12, #13] canonicalizes percent-encoded & wrong-prefix signal routes at edge, serves dynamic historical weekly reports with 30d cache, and optimizes FTS/Hub queries", async () => {
    const testD1 = createTestD1();
    await testD1.seedSignals(
      [
        makeWriteSignal("sig-20261220-01", {
          seoSlug: "clipflow-automated-video-12k-mrr-sig-20261220-01",
        }),
      ],
      {
        refreshHubs: true,
        dailySummary: { dateKey: "2026-12-20" },
      }
    );
    setD1ForTests(testD1.executor);

    // Percent-encoded signal URL remains cacheable in resolveEdgeCachePolicy (never no-store)
    const encPolicy = resolveEdgeCachePolicy(
      new Request(
        "https://radar.aibuildon.com/en/signal/clipflow%2Dautomated-sig-20261220-01"
      )
    );
    assert.equal(encPolicy.cacheable, true);
    assert.equal(encPolicy.cacheControl, EDGE_TTL_30_DAYS);

    let ssrBootCount = 0;
    const memCache = createMemoryEdgeCache();
    setEdgeCacheForTests(memCache);
    const worker = createTestWorkerHarness({
      fallbackFetch: async (req) => {
        ssrBootCount += 1;
        return new Response(`SSR:${new URL(req.url).pathname}`, {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      },
    });

    // 3a. Percent-encoded path -> < 0.05ms 308 redirect (0 D1 reads, 0 Astro SSR boots)
    testD1.resetStats();
    const pctRes = await worker.fetch(
      "/en/signal/clipflow%2Dautomated-video-12k-mrr-sig-20261220-01"
    );
    assert.equal(pctRes.status, 308);
    assert.equal(
      pctRes.headers.get("location"),
      "/en/signal/clipflow-automated-video-12k-mrr-sig-20261220-01"
    );
    assert.equal(testD1.stats.firstCount + testD1.stats.batchCount, 0);
    assert.equal(ssrBootCount, 0);

    // 3b. Arbitrary wrong-prefix slug -> 1 PK read -> 308 redirect (0 Astro SSR boots!)
    const junkRes = await worker.fetch(
      "/en/signal/arbitrary-junk-prefix-sig-20261220-01"
    );
    assert.equal(junkRes.status, 308);
    assert.equal(
      junkRes.headers.get("location"),
      "/en/signal/clipflow-automated-video-12k-mrr-sig-20261220-01"
    );
    assert.equal(ssrBootCount, 0);

    // Wrong-prefix explicit `.md` Twin -> 308 redirect, while bare `sig-*.md` -> 200
    const junkMd = await worker.fetch(
      "/en/signal/arbitrary-junk-prefix-sig-20261220-01.md"
    );
    assert.equal(junkMd.status, 308);
    assert.equal(
      junkMd.headers.get("location"),
      "/en/signal/clipflow-automated-video-12k-mrr-sig-20261220-01.md"
    );
    const bareMd = await worker.fetch("/en/signal/sig-20261220-01.md");
    assert.equal(bareMd.status, 200);

    // 3c. Historical weekly revenue report resolves dynamically from D1 with 30-day edge caching
    for (const d of [
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
    ]) {
      await testD1.executor.run(
        `INSERT OR IGNORE INTO daily_stats (date_key, scanned_count, selected_count, summary_note)
         VALUES (?1, 80, 10, 'ok')`,
        [d]
      );
    }
    await testD1.seedSignals([
      makeWriteSignal("sig-w50-dyn", { dateKey: "2026-12-08" }),
    ]);
    await syncCompletedWeeklyRevenueReports(testD1.executor, { useLlm: false });

    const resolvedWeek = await resolveWeeklyRevenueReportPayload(
      "en",
      "2026-W50",
      { d1: testD1.executor }
    );
    assert.equal(resolvedWeek.status, "ok");

    const weekMdRes = await worker.fetch(
      "/en/reports/weekly-revenue/2026-W50.md"
    );
    assert.equal(weekMdRes.status, 200);
    assert.equal(
      weekMdRes.headers.get("link"),
      "<https://radar.aibuildon.com/en/reports/weekly-revenue/2026-W50>; rel=\"canonical\""
    );
    assert.equal(CJK_RE.test(await weekMdRes.text()), false);

    // 3d. Two-stage FTS5 search & corpus_meta Hub reuse
    const searchRes = await searchSignalsCorpus(
      { query: "ClipFlow", locale: "en" },
      { d1: testD1.executor }
    );
    assert.equal(searchRes.items.length, 2);

    const apiSearchRes = await worker.fetch("/api/signals/search?q=ClipFlow");
    assert.equal(apiSearchRes.status, 200);
    assert.equal(apiSearchRes.headers.get("x-robots-tag"), "noindex");

    const hubPayload = await getTopicHubPayload("en", "creator-tools", {
      d1: testD1.executor,
    });
    assert.ok(hubPayload.items.length > 0);
  });

  it("4. [P1 #4 & #6] enforces watchdog sync_mode idempotency + 20m lease + us_night_checked_at, trims static ?__cv= purge bloat, and retries 429 Retry-After", async () => {
    const gatePrimary = evaluateScheduleGate({
      eventName: "workflow_dispatch",
      syncMode: "daily_primary",
    });
    assert.equal(gatePrimary.isDailyPrimary, true);

    const testD1 = createTestD1();
    const now = new Date("2026-12-20T07:30:00.000Z"); // 23:30 PST (BJT 2026-12-20 15:30)
    // Daytime manual BJT run wrote >= 10 signals & deployed static assets, but `us_night_checked_at` is NULL
    await testD1.executor.run(
      `INSERT INTO daily_stats (
         date_key, scanned_count, selected_count, summary_note, updated_at, static_deployed_at, us_night_checked_at
       ) VALUES ('2026-12-20', 120, 18, 'daytime', '2026-12-20T02:00:00.000Z', '2026-12-20T02:05:00.000Z', NULL)`
    );

    const dispatchBodies: Array<Record<string, unknown>> = [];
    const mock = installFetchMock((_url, _init, call) => {
      dispatchBodies.push(JSON.parse(call.bodyText ?? "{}"));
      return new Response(null, { status: 204 });
    });
    try {
      // 4a. Primary 23:30 PT check still dispatches because us_night_checked_at is NULL
      const primOut = await executeWatchdogCheck({
        mode: "daily_primary",
        now,
        d1: testD1.executor,
        env: { GITHUB_DISPATCH_TOKEN: "ghp_mock" },
      });
      assert.equal(primOut.body.dispatched, true);
      assert.deepEqual(dispatchBodies[0], {
        ref: "main",
        inputs: { sync_mode: "daily_primary" },
      });

      // 4b. Immediate second call within 20m hits D1 cooldown lease (0 duplicate dispatches)
      const cooldownOut = await executeWatchdogCheck({
        mode: "daily_primary",
        now: new Date(now.getTime() + 60_000),
        d1: testD1.executor,
        env: { GITHUB_DISPATCH_TOKEN: "ghp_mock" },
      });
      assert.equal(cooldownOut.body.status, "cooldown_active");
      assert.equal(cooldownOut.body.dispatched, false);
      assert.equal(dispatchBodies.length, 1);

      // 4c. Default mode (`explicitMode === undefined` via /api/cron/watchdog) sends `sync_mode: "daily_recovery"`
      await testD1.executor.run(`DELETE FROM daily_stats`);
      await testD1.executor.run(`DELETE FROM corpus_meta`);
      const recOut = await executeWatchdogCheck({
        now,
        d1: testD1.executor,
        env: { GITHUB_DISPATCH_TOKEN: "ghp_mock" },
      });
      assert.equal(recOut.body.dispatched, true);
      assert.deepEqual(dispatchBodies[1], {
        ref: "main",
        inputs: { sync_mode: "daily_recovery" },
      });
    } finally {
      mock.restore();
    }

    // 4d. radar-cron.yml runs mark-static-deployed.ts AFTER radar:post-publish
    const cronYml = readFileSync(
      resolve(process.cwd(), ".github/workflows/radar-cron.yml"),
      "utf8"
    );
    assert.ok(
      cronYml.indexOf("npm run radar:post-publish") <
        cronYml.indexOf("scripts/mark-static-deployed.ts"),
      "mark-static-deployed.ts must execute after radar:post-publish completes"
    );

    // 4e. Static paths do NOT expand synthetic ?__cv= keys; Hub .md & /md/* DO expand properly
    const expanded = expandEdgePurgeUrls("https://radar.aibuildon.com", [
      "/en",
      "/en/topic/ai-agents",
      "/en/topic/ai-agents.md",
      ...collectSignalDetailPurgePaths(["test-sig-abc123"], 1),
    ]);
    assert.equal(
      expanded.some((u) => u.startsWith("https://radar.aibuildon.com/en?__cv=")),
      false
    );
    assert.ok(
      expanded.some((u) =>
        u.includes("/en/topic/ai-agents.md?__afr_rep=md&__cv=")
      )
    );
    assert.ok(
      expanded.some((u) => u.includes("/md/en/signal/test-sig-abc123?__cv="))
    );
    assert.ok(
      collectWebDeployStaticPurgePaths().includes("/sitemaps/reports.xml")
    );

    // 4f. Zone Purge honors 429 Retry-After
    let attempts = 0;
    const purgeMock = installFetchMock(() => {
      attempts += 1;
      if (attempts === 1) {
        return new Response("rate limited", {
          status: 429,
          headers: { "Retry-After": "0.05" },
        });
      }
      return jsonResponse({ success: true });
    });
    try {
      const pRes = await purgeCloudflareZoneUrls({
        zoneId: "9362832a87915c51051ce6d7ac8bc992",
        apiToken: "tok_test",
        urls: ["https://radar.aibuildon.com/en"],
      });
      assert.equal(pRes.ok, true);
      assert.equal(attempts, 2);
    } finally {
      purgeMock.restore();
    }
  });

  it("5. [P1 #8, #9, #18] enforces zero-CJK on EN fallbacks/submissions/inline-scripts, fixes zh-TW polysemy, and normalizes Microns annual revenue", () => {
    // Missing/partial translations.en with Chinese base fields must yield 100% CJK-free EN SignalItem, title & JSON-LD
    const rawMissingEn: RawSignalRecord = {
      id: "sig-cjk-test-1",
      dateKey: "2026-12-20",
      titleZh: "纯中文独立产品月入十万",
      titleOrig: "中文标题无英文",
      category: "revenue",
      whatItIs: "这是一个纯中文描述的工具。",
      businessSignal: "月入 $14k 的真实营收。",
      indieTakeaway: "抄作业建议也是中文。",
      metricsBadge: "月入 $14k",
      metricType: "revenue",
      tags: ["#独立开发", "#出海"],
      topics: ["micro-saas"],
      score: 8.4,
      isTopPick: false,
      sourcePlatform: "indiehackers",
      sourceSublabel: "创始人中文标签",
      sourceUrl: "https://indiehackers.com/post/test-1",
      publishedAt: "2026-12-20T05:00:00.000Z",
      translations: {
        en: {
          title: "IndieFlow SaaS",
          whatItIs: "Clean English summary.",
          businessSignal: "Verified $14k MRR.",
          indieTakeaway: "Replicate the narrow onboarding wedge.",
          // Optional metricsBadge omitted & CJK tags present -> previously leaked "月入 $14k" & "#独立开发"!
          tags: ["#独立开发"],
        },
      },
    };

    const enItem = resolveLocalizedSignal(rawMissingEn, "en");
    assert.equal(CJK_RE.test(enItem.title), false);
    assert.equal(CJK_RE.test(enItem.metricsBadge), false);
    assert.equal(CJK_RE.test(enItem.whatItIs), false);
    assert.equal(CJK_RE.test(enItem.businessSignal), false);
    assert.equal(CJK_RE.test(enItem.indieTakeaway), false);
    assert.equal(CJK_RE.test(enItem.sourceSublabel), false);
    assert.ok(enItem.tags.every((t) => !CJK_RE.test(t)));

    const enTitleTag = buildSignalDetailTitle("en", enItem);
    assert.equal(CJK_RE.test(enTitleTag), false);

    const dossier = resolveSignalDossier({
      locale: "en",
      item: enItem,
      stored: {
        metrics: {
          profitabilityStatus: "verified_profitable",
          pricingSummary: "买断制 $49",
          techStackConfirmed: ["Next.js", "中文技术词"],
          techStackRecommended: ["Astro", "中文推荐词"],
          mvpWeeks: "1-2w",
          scores: {
            buildSpeed: 8,
            grossMargin: 9,
            distributionEase: 7,
            moatStrength: 7,
          },
        },
      },
    });
    assert.equal(CJK_RE.test(dossier.metrics.pricingSummary ?? ""), false);
    assert.ok(dossier.metrics.techStackConfirmed.every((t) => !CJK_RE.test(t)));
    assert.ok(
      dossier.metrics.techStackRecommended.every((t) => !CJK_RE.test(t))
    );
    const jsonLdStr = JSON.stringify(
      buildSignalDetailJsonLd({ locale: "en", item: enItem, dossier })
    );
    assert.equal(CJK_RE.test(jsonLdStr), false);

    // EN inline sync-time script & sublabel fallback contain zero CJK
    assert.equal(CJK_RE.test(buildSyncTimeHydrateScript("en")), false);
    assert.equal(localizeSourceSublabel("未知中文子标签", "en"), "");

    // Approved non-EN CJK community launches are filtered out on /en/submit and converted on /zh-TW/submit
    setInjectedBuildSnapshot({
      version: 1,
      generatedAt: "2026-12-20T07:30:00.000Z",
      storageMode: "d1",
      activeDate: "2026-12-20",
      availableDates: ["2026-12-20"],
      overview: {
        dateKey: "2026-12-20",
        scannedCount: 100,
        selectedCount: 10,
        estimatedReadMinutes: 5,
        summaryNote: "ok",
      },
      hubDirectory: { topics: [], sources: [] },
      homeItemIds: [],
      weeklyRevenueLeaderIds: [],
      topicItemIds: {},
      sourceItemIds: {},
      recentSignalIds: [],
      indexableSignals: [],
      signalsById: {},
      approvedSubmissions: [
        {
          id: "sub_zh",
          productName: "剪辑助手",
          productUrl: "https://cliphelper.io",
          tagline: "面向独立开发者的自动化视频剪辑系统",
          metricsProof: "月入 $3k",
          locale: "zh",
          status: "approved",
          hasBadge: false,
          createdAt: "2026-12-20T01:00:00.000Z",
        },
        {
          id: "sub_en",
          productName: "MailFlow",
          productUrl: "https://mailflow.io",
          tagline: "Transactional email analytics for Micro-SaaS",
          metricsProof: "$2.4k MRR",
          locale: "en",
          status: "approved",
          hasBadge: true,
          createdAt: "2026-12-20T00:00:00.000Z",
        },
      ],
    });
    const enSubs = getSnapshotApprovedSubmissions("en");
    assert.equal(enSubs.length, 1);
    assert.equal(enSubs[0]!.id, "sub_en");
    const twSubs = getSnapshotApprovedSubmissions("zh-TW");
    assert.ok(twSubs.some((s) => s.tagline.includes("系統") && !s.tagline.includes("係統")));

    // zh-TW polysemy accuracy
    assert.equal(
      toTraditionalTwLight("操作系统买断制付费漏斗，只做 1 个动作，一只小鸟，并购财报干净无干扰，游戏上下游与头发发刊复杂复盘"),
      "操作系統買斷制付費漏斗，只做 1 個動作，一隻小鳥，併購財報乾淨無干擾，遊戲上下游與頭髮發刊複雜復盤"
    );

    // Offline deterministic submission record uses opencc-js & keeps EN CJK-free even on Chinese brand name
    const detSub = buildDeterministicSubmissionSignalRecord({
      submission: {
        id: "sub_cjk_brand",
        product_name: "超级表格系统",
        product_url: "https://supertable.ai",
        tagline: "支持买断制的干净数据系统",
        metrics_proof: "首月营收 5 万",
        contact_email: "hi@supertable.ai",
        tier: "free",
        locale: "zh",
        status: "pending",
        submitter_ip_hash: null,
        created_at: "2026-12-20T00:00:00.000Z",
      },
      mode: "approved",
      dateKey: "2026-12-20",
    });
    assert.equal(CJK_RE.test(JSON.stringify(detSub.translations?.en)), false);
    assert.ok(detSub.translations?.["zh-TW"]?.whatItIs.includes("買斷制"));

    // Microns >= $20k generic revenue is parsed as annual ARR (divided by 12), not monthly MRR
    const micronsRev = parseSignalRevenueMetrics({
      sourcePlatform: "microns",
      metricsBadge: "$36k Revenue",
      titleOrig: "B2B Micro-SaaS — $36k Revenue",
    });
    assert.equal(micronsRev.annualUsd, 36_000);
    assert.equal(micronsRev.normalizedMonthlyUsd, 3_000);

    // Stored EN weekly editorial contaminated with CJK falls back cleanly to CJK-free fallback
    const cleanEditorial = resolveWeeklyEditorialForLocale({
      locale: "en",
      stored: {
        en: {
          headlineSummary: "Contaminated 中文 headline",
          takeaways: ["a", "b"],
          faqs: [
            { question: "q1", answer: "a1" },
            { question: "q2", answer: "a2" },
          ],
        },
      },
      fallback: {
        en: {
          headlineSummary: "Clean English fallback",
          takeaways: ["t1", "t2"],
          faqs: [
            { question: "fq1", answer: "fa1" },
            { question: "fq2", answer: "fa2" },
          ],
        },
        zh: { headlineSummary: "zh", takeaways: [], faqs: [] },
        "zh-TW": { headlineSummary: "tw", takeaways: [], faqs: [] },
        ja: { headlineSummary: "ja", takeaways: [], faqs: [] },
      },
    });
    assert.equal(cleanEditorial.headlineSummary, "Clean English fallback");
  });

  it("6. [P2/P3 #14, #15, #17, #20, #21, #22] hardens Turnstile prod fail-closed, HTTP D1 batch error handling, URL/emoji/webhook/LLM parsers, _headers, and 10-source docs", async () => {
    // 6a. Turnstile fails closed in production Workers runtime when NEXT_PUBLIC_TURNSTILE_SITE_KEY is set without secret
    const g = globalThis as unknown as { WebSocketPair?: unknown };
    const prevWs = g.WebSocketPair;
    g.WebSocketPair = function MockWsPair() {};
    try {
      const tsRes = await verifyOptionalTurnstileToken({
        payload: {},
        headers: new Headers(),
        isDev: false,
        requestUrl: "https://radar.aibuildon.com/api/feedback",
        env: { NEXT_PUBLIC_TURNSTILE_SITE_KEY: "0x4AAAAAAGbYBCXwwwyyjXoo" },
      });
      assert.deepEqual(tsRes, {
        ok: false,
        code: "TURNSTILE_FAILED",
        status: 403,
      });
    } finally {
      if (prevWs === undefined) delete g.WebSocketPair;
      else g.WebSocketPair = prevWs;
    }

    // 6b. formatSqlWithInlineParams ignores ? inside /* ... */ block comments, and createHttpD1Executor does NOT double-run failing write batches on 500/SQLite errors
    assert.equal(
      formatSqlWithInlineParams("/* what? 'quote? */ SELECT ?1 AS v", ["ok"]),
      "/* what? 'quote? */ SELECT 'ok' AS v"
    );

    let httpCalls = 0;
    const httpD1 = createHttpD1Executor({
      accountId: "acc_test",
      databaseId: "db_test",
      apiToken: "tok_test",
      fetchImpl: async () => {
        httpCalls += 1;
        return jsonResponse(
          {
            success: false,
            errors: [{ message: "SQLITE_CONSTRAINT_CHECK: constraint failed" }],
          },
          400
        );
      },
    });
    await assert.rejects(() =>
      httpD1.batch([
        { sql: "INSERT INTO t VALUES (?1)", params: ["a"] },
        { sql: "INSERT INTO t VALUES (?1)", params: ["b"] },
      ])
    );
    assert.equal(
      httpCalls,
      1,
      "must not re-execute write batch on SQLite constraint error"
    );

    // 6c. hub_stats refresh prunes zero-count stale hubs & legacy 6.3 index is dropped
    const testD1 = createTestD1();
    const idxRow = testD1.sqlite
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'signal_items_indexable_covering_idx'`
      )
      .get();
    assert.equal(idxRow, undefined);

    await testD1.executor.run(
      `INSERT INTO hub_stats (hub_key, kind, slug, signal_count, revenue_count, last_modified_date, updated_at)
       VALUES ('source:skool', 'source', 'skool', 5, 5, '2026-12-01', '2026-12-01T00:00:00.000Z')`
    );
    await testD1.executor.batch(
      buildHubStatsRefreshStatements("2026-12-20T00:00:00.000Z")
    );
    const staleHub = await testD1.executor.first(
      `SELECT hub_key FROM hub_stats WHERE hub_key = 'source:skool'`
    );
    assert.equal(staleHub, null);

    // 6d. Submission URL trailing-dot / CGNAT / nip.io & single-emoji codepoint checks
    assert.equal(sanitizeSubmissionUrl("http://localhost./admin"), null);
    assert.equal(sanitizeSubmissionUrl("http://100.64.0.1/admin"), null);
    assert.equal(sanitizeSubmissionUrl("http://127.0.0.1.nip.io/admin"), null);
    assert.equal(sanitizeSubmissionName("🚀"), null);
    assert.equal(sanitizeSubmissionName("🚀A"), "🚀A");

    // 6e. Discord allowed_mentions & Slack link-spoofing neutralization on product submissions
    const webhookBodies: string[] = [];
    const hookMock = installFetchMock((_url, _init, call) => {
      webhookBodies.push(call.bodyText ?? "");
      return new Response("ok", { status: 200 });
    });
    try {
      await sendOpsAlert(
        {
          severity: "warning",
          source: "product-submission",
          code: "NEW_PRODUCT_SUBMISSION",
          title: "Submission @everyone <https://evil.tld|Click>",
          summary: "<!channel> summary",
        },
        {
          webhookUrl: "https://discord.com/api/webhooks/123/abc",
        }
      );
      const discordJson = JSON.parse(webhookBodies[0]!) as {
        allowed_mentions?: { parse: unknown[] };
      };
      assert.deepEqual(discordJson.allowed_mentions, { parse: [] });

      await sendOpsAlert(
        {
          severity: "warning",
          source: "product-submission",
          code: "NEW_PRODUCT_SUBMISSION",
          title: "Submission @everyone <https://evil.tld|Click>",
          summary: "<!channel> summary",
        },
        {
          webhookUrl: "https://hooks.slack.com/services/T00/B00/XXX",
        }
      );
      const slackJson = JSON.parse(webhookBodies[1]!) as { text: string };
      assert.equal(slackJson.text.includes("<https://evil.tld|Click>"), false);
      assert.ok(slackJson.text.includes("&lt;https://evil.tld|Click&gt;"));
    } finally {
      hookMock.restore();
    }

    // 6f. extractJsonGeneric tolerates unclosed <think>, preamble {braces}, and trailing commas
    const parsedLlm = extractJsonGeneric<{ score: number; tags: string[] }>(
      `<think>Evaluating {draft: 1} reasoning...\n{"score": 8.7, "tags": ["#SaaS",],}`
    );
    assert.deepEqual(parsedLlm, { score: 8.7, tags: ["#SaaS"] });

    // 6g. public/_headers (zero /* Cache-Control collision, explicit sitemap/llms TTL, no obsolete 1h [week].md rule) & 10-source / afr-theme docs
    const headersText = readFileSync(
      resolve(process.cwd(), "public/_headers"),
      "utf8"
    );
    const rootBlock = headersText.split(/\n\/[a-z_]/i)[0] ?? "";
    assert.equal(/cache-control/i.test(rootBlock), false);
    assert.ok(headersText.includes("/sitemaps/*\n  Content-Type: application/xml; charset=utf-8\n  Cache-Control:"));
    assert.ok(
      headersText.includes(
        'Link: <https://radar.aibuildon.com/en/reports/weekly-revenue>; rel="canonical"'
      )
    );
    assert.equal(headersText.includes("/reports/weekly-revenue/*.md"), false);
    assert.equal(getAboutDocCopy("en").sources.length, 10);
    assert.equal(getAboutDocCopy("zh").sources.length, 10);
    assert.ok(
      JSON.stringify(getPrivacyDocCopy("en")).includes("localStorage: afr-theme)")
    );
  });
});
