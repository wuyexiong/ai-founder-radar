import "./helpers/env-guard";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { NewsletterCard } from "../src/components/islands/NewsletterCard";
import { SubmitProductForm } from "../src/components/islands/SubmitProductForm";
import { WeeklyRevenueTableIsland } from "../src/components/islands/WeeklyRevenueTableIsland";
import { SearchKeywordAlertBar } from "../src/components/islands/board/SearchKeywordAlertBar";
import {
  createInMemoryD1Executor,
  createSqliteD1Executor,
} from "../src/db/d1-cli";
import { LOCALES } from "../src/i18n/config";
import {
  buildBoardIslandCopy,
  buildNewsletterIslandCopy,
} from "../src/i18n/island-copy";
import { getSignalDetailV2Copy } from "../src/i18n/signal-detail-copy";
import { getSubmitDocCopy } from "../src/i18n/static-docs";
import { getWeeklyReportCopy } from "../src/i18n/weekly-report-copy";
import {
  buildSignalUpsertStatements,
  executeGroupedStatementsInBatches,
} from "../src/lib/d1-write-helpers";
import {
  normalizeNewsletterInterestQuery,
  resetSubscribeRateLimitForTests,
} from "../src/lib/newsletter";
import {
  classifyPeerMatchReason,
  clearSignalsRepoMemoryCache,
  resolveSignalDetailPayload,
} from "../src/lib/signals-repo";
import { resetSubmissionRateLimitForTests } from "../src/lib/submissions";
import { createRadarWorkerGateway } from "../src/worker/gateway";
import type { WorkerEnv } from "../src/worker/types";
import { runPostDeployPublish } from "../scripts/post-deploy-publish";
import type { SignalItem } from "../src/types/signal";
import {
  installFetchMock,
  jsonResponse,
  resetOfflineTestGuard,
} from "./helpers/env-guard";
import { createTestD1 } from "./helpers/mock-db";

const CJK_RE = /[\u4e00-\u9fff\u3040-\u30ff]/;

function createMockD1Binding(
  executor: ReturnType<typeof createInMemoryD1Executor>["executor"]
) {
  const wrapPrepared = (sql: string, params: unknown[] = []) => ({
    bind(...nextParams: unknown[]) {
      return wrapPrepared(sql, nextParams);
    },
    async all() {
      return executor.query(sql, params as never);
    },
    async first() {
      return executor.first(sql, params as never);
    },
    async run() {
      return executor.run(sql, params as never);
    },
    _sql: sql,
    _params: params,
  });

  return {
    prepare(sql: string) {
      return wrapPrepared(sql);
    },
    async batch(stmts: Array<{ _sql: string; _params: unknown[] }>) {
      return executor.batch(
        stmts.map((s) => ({ sql: s._sql, params: s._params as never }))
      );
    },
  };
}

function makeSignal(overrides: Partial<SignalItem> = {}): SignalItem {
  return {
    id: "sig-fit-001",
    slug: "react-native-fitness-app-15k-mrr-sig-fit-001",
    dateKey: "2026-12-28",
    title: "React Native Fitness App hits $15k MRR on Acquire",
    titleZh: "React Native 健身 App 月营收 $15k MRR",
    titleOrig: "React Native Fitness App hits $15k MRR on Acquire",
    category: "revenue",
    whatItIs: "Subscription mobile workout tracker with personalized plans.",
    businessSignal: "$15k MRR / $180k ARR, 82% net margin, listed on Acquire.com.",
    indieTakeaway: "Target strength-training niches with clean onboarding paywalls.",
    metricsBadge: "$15k MRR",
    metricType: "revenue",
    tags: ["#Fitness", "#MobileApp", "#Subscription"],
    topics: ["ios-apps", "micro-saas"],
    score: 8.8,
    isTopPick: true,
    sourcePlatform: "acquire",
    sourceSublabel: "Acquire.com",
    sourceUrl: "https://acquire.com/startups/react-native-fitness",
    publishedAt: "2026-12-28T00:00:00.000Z",
    ...overrides,
  };
}

describe("Growth & Retention Loop Upgrades (Pending Waitlist Guard, /submit Weekly Opt-In, Mid-Page Hooks, Similar-MRR Peers, Search Keyword Alerts)", () => {
  it("1. post-deploy pending cleanup preserves confirm_sent_at IS NULL waitlist rows while deleting expired sent-pending rows", async () => {
    resetOfflineTestGuard();
    const { executor, db } = createInMemoryD1Executor();
    try {
      await executor.batch([
        {
          sql: `INSERT INTO daily_stats (
                  date_key, scanned_count, selected_count, estimated_read_minutes,
                  summary_note, summary_translations_json, updated_at, static_deployed_at
                ) VALUES ('2026-12-29', 100, 12, 5, 'summary', '{}', '2026-12-29T00:00:00.000Z', '2026-12-29T00:05:00.000Z')`,
        },
        {
          sql: `INSERT INTO newsletter_subscribers (
                  id, email, locale, cadence, status, unsubscribe_token, confirm_sent_at, created_at, updated_at
                ) VALUES ('sub_waitlist_keep', 'waitlist@example.com', 'ja', 'weekly', 'pending', 'tok_wait', NULL, '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z')`,
        },
        {
          sql: `INSERT INTO newsletter_subscribers (
                  id, email, locale, cadence, status, unsubscribe_token, confirm_sent_at, created_at, updated_at
                ) VALUES ('sub_expired_drop', 'expired@example.com', 'en', 'weekly', 'pending', 'tok_exp', '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z')`,
        },
      ]);

      const fetchMock = installFetchMock((url) => {
        if (url.includes("/daily/2026-12-29")) {
          return new Response("<html>2026-12-29</html>", { status: 200 });
        }
        return jsonResponse({ ok: true, success: true });
      });

      try {
        await runPostDeployPublish({
          webOnly: false,
          siteUrl: "https://radar.aibuildon.com",
          zoneId: "zone-test",
          d1: executor,
          env: {
            CF_CACHE_PURGE_TOKEN: "tok",
            REVALIDATE_SECRET: "sec",
          },
          fetchImpl: globalThis.fetch,
          sleep: async () => {},
          logger: () => {},
        });
      } finally {
        fetchMock.restore();
      }

      const remaining = db
        .prepare("SELECT id FROM newsletter_subscribers ORDER BY id")
        .all() as Array<{ id: string }>;
      assert.deepEqual(
        remaining.map((r) => r.id),
        ["sub_waitlist_keep"],
        "confirm_sent_at IS NULL waitlist subscriber must survive >14d cleanup while expired sent-pending row is deleted"
      );
    } finally {
      db.close();
    }
  });

  it("2. /submit weekly opt-in renders across 4 locales, saves Double Opt-in weekly subscriber on submit, and isolates Resend failures", async () => {
    resetOfflineTestGuard();
    resetSubmissionRateLimitForTests();
    resetSubscribeRateLimitForTests();

    for (const loc of LOCALES) {
      const copy = getSubmitDocCopy(loc);
      const html = renderToString(
        h(SubmitProductForm, { locale: loc, copy: copy.form })
      );
      assert.ok(html.includes('name="subscribeWeekly"'));
      assert.ok(html.includes(copy.form.subscribeWeeklyLabel));
      assert.equal(
        html.includes('name="subscribeWeekly" type="checkbox" checked'),
        false,
        "Weekly opt-in checkbox should default unchecked for strict opt-in compliance"
      );
      if (loc === "en") {
        assert.equal(CJK_RE.test(html), false);
      }
    }

    const { executor, db } = createInMemoryD1Executor();
    try {
      const mockDb = createMockD1Binding(executor);
      const gateway = createRadarWorkerGateway({
        fallbackFetch: () => new Response("not-found", { status: 404 }),
      });

      let resendStatus = 200;
      let resendCalls = 0;
      const fetchMock = installFetchMock((url) => {
        if (url.includes("api.resend.com/emails")) {
          resendCalls += 1;
          return resendStatus === 200
            ? jsonResponse({ id: `em_${resendCalls}` }, 200)
            : new Response("resend down", { status: 500 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });

      const postSubmit = (
        body: Record<string, unknown>,
        env: WorkerEnv,
        ip: string
      ) =>
        gateway.fetch(
          new Request("https://radar.aibuildon.com/api/submissions", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "CF-Connecting-IP": ip,
            },
            body: JSON.stringify(body),
          }),
          env
        );

      try {
        // 2a. Opt-in WITH Resend configured -> writes product_submissions + newsletter_subscribers (weekly) + sends confirmation email
        const res1 = await postSubmit(
          {
            productName: "MetricPulse",
            productUrl: "https://metricpulse.io",
            tagline: "Stripe MRR anomaly alerts for solo SaaS founders",
            contactEmail: "Founder@MetricPulse.io",
            subscribeWeekly: true,
            locale: "en",
          },
          {
            DB: mockDb as unknown as WorkerEnv["DB"],
            RESEND_API_KEY: "re_test_submit_optin",
          },
          "198.51.100.11"
        );
        assert.equal(res1.status, 200);
        const body1 = (await res1.json()) as {
          ok: boolean;
          newsletterStatus: string;
        };
        assert.equal(body1.ok, true);
        assert.equal(body1.newsletterStatus, "confirmation_required");
        assert.equal(resendCalls, 1);

        const sub1 = db
          .prepare(
            "SELECT email, cadence, status, confirm_sent_at FROM newsletter_subscribers WHERE email = ?"
          )
          .get("founder@metricpulse.io") as {
          email: string;
          cadence: string;
          status: string;
          confirm_sent_at: string | null;
        };
        assert.equal(sub1.cadence, "weekly");
        assert.equal(sub1.status, "pending");
        assert.ok(sub1.confirm_sent_at);

        // 2b. Opt-in WITHOUT Resend configured -> saves waitlist row cleanly (`pending_mailer`)
        const res2 = await postSubmit(
          {
            productName: "ClipShip",
            productUrl: "https://clipship.app",
            tagline: "Automated release note clips for indie developers",
            contactEmail: "maker@clipship.app",
            subscribeWeekly: true,
            locale: "zh",
          },
          {
            DB: mockDb as unknown as WorkerEnv["DB"],
          },
          "198.51.100.12"
        );
        assert.equal(res2.status, 200);
        const body2 = (await res2.json()) as { newsletterStatus: string };
        assert.equal(body2.newsletterStatus, "pending_mailer");
        const sub2 = db
          .prepare(
            "SELECT cadence, confirm_sent_at FROM newsletter_subscribers WHERE email = ?"
          )
          .get("maker@clipship.app") as {
          cadence: string;
          confirm_sent_at: string | null;
        };
        assert.equal(sub2.cadence, "weekly");
        assert.equal(sub2.confirm_sent_at, null);

        // 2c. Resend 500 failure MUST NOT break product submission
        resendStatus = 500;
        const res3 = await postSubmit(
          {
            productName: "SafeSubmit",
            productUrl: "https://safesubmit.dev",
            tagline: "Reliable webhook testing for solo SaaS makers",
            contactEmail: "ops@safesubmit.dev",
            subscribeWeekly: true,
            locale: "en",
          },
          {
            DB: mockDb as unknown as WorkerEnv["DB"],
            RESEND_API_KEY: "re_test_submit_fail",
          },
          "198.51.100.13"
        );
        assert.equal(res3.status, 200);
        const body3 = (await res3.json()) as {
          ok: boolean;
          newsletterStatus: string;
        };
        assert.equal(body3.ok, true);
        assert.equal(body3.newsletterStatus, "error");

        // 2d. Unchecked submission -> skipped, 0 newsletter writes
        const res4 = await postSubmit(
          {
            productName: "QuietApp",
            productUrl: "https://quietapp.io",
            tagline: "Minimalist Pomodoro tracker for focused writers",
            contactEmail: "quiet@quietapp.io",
            locale: "en",
          },
          {
            DB: mockDb as unknown as WorkerEnv["DB"],
          },
          "198.51.100.14"
        );
        assert.equal(res4.status, 200);
        const body4 = (await res4.json()) as { newsletterStatus: string };
        assert.equal(body4.newsletterStatus, "skipped");
        const sub4 = db
          .prepare("SELECT id FROM newsletter_subscribers WHERE email = ?")
          .get("quiet@quietapp.io");
        assert.equal(sub4, undefined);
      } finally {
        fetchMock.restore();
      }
    } finally {
      db.close();
    }
  });

  it("3. renders mid-page contextual Newsletter strips on Weekly Report (after Top 5) and Detail Page without weekly/daily copy mismatch", () => {
    for (const loc of LOCALES) {
      const nlCopy = buildNewsletterIslandCopy(loc);
      const reportCopy = getWeeklyReportCopy(loc);
      const detailV2 = getSignalDetailV2Copy(loc);

      // Detail weekly hook copy must be distinct from daily 5-min copy
      const weeklyTitle = detailV2.nicheWeeklyNewsletterTitle("AI Agents");
      const weeklyDesc = detailV2.nicheWeeklyNewsletterDesc("AI Agents");
      assert.notEqual(weeklyTitle, detailV2.nicheNewsletterTitle("AI Agents"));
      assert.notEqual(weeklyDesc, detailV2.nicheNewsletterDesc("AI Agents"));

      // Strip variant locks cadence & omits radiogroup clutter
      const stripHtml = renderToString(
        h(NewsletterCard, {
          copy: {
            ...nlCopy,
            newsletterWeeklyTitle: weeklyTitle,
            newsletterWeeklyDesc: weeklyDesc,
          },
          locale: loc,
          placement: "detail_teardown_inline",
          defaultCadence: "weekly",
          variant: "strip",
          lockCadence: true,
        })
      );
      assert.ok(stripHtml.includes('data-newsletter-card="detail_teardown_inline"'));
      assert.ok(stripHtml.includes('data-newsletter-variant="strip"'));
      assert.equal(stripHtml.includes('role="radiogroup"'), false);

      // Weekly table injects strip after Top 5 row
      const sampleRows = Array.from({ length: 6 }, (_, i) => ({
        id: `sig-w-${i + 1}`,
        slug: `tool-${i + 1}-sig-w-${i + 1}`,
        title: `Revenue Tool #${i + 1}`,
        biz: "Verified Stripe MRR SaaS",
        badge: `$${(10 - i) * 1000} MRR`,
        date: "12-28",
        src: "trustmrr" as const,
        proof: "stripe_verified" as const,
        tier: "indie" as const,
        mrr: (10 - i) * 1000,
        score: 8.8 - i * 0.1,
        topics: ["micro-saas"],
      }));
      const tableHtml = renderToString(
        h(WeeklyRevenueTableIsland, {
          locale: loc,
          weekKey: "2026-W52",
          rows: sampleRows,
          platformLabels: { trustmrr: "TrustMRR" },
          topicOptions: [{ slug: "micro-saas", label: "Micro-SaaS", count: 6 }],
          copy: reportCopy.table,
          threadText: "sample thread",
          newsletterCopy: {
            ...nlCopy,
            newsletterWeeklyTitle: reportCopy.midTableHookTitle,
            newsletterWeeklyDesc: reportCopy.midTableHookDesc,
          },
        })
      );
      const normalizedTableText = tableHtml
        .replaceAll("&amp;", "&")
        .replaceAll("&#39;", "'")
        .replaceAll("&#x27;", "'");
      assert.ok(tableHtml.includes('data-weekly-top5-newsletter="true"'));
      assert.ok(tableHtml.includes('data-newsletter-card="weekly_top5_inline"'));
      assert.ok(normalizedTableText.includes(reportCopy.midTableHookTitle));

      if (loc === "en") {
        assert.equal(CJK_RE.test(stripHtml), false);
        assert.equal(CJK_RE.test(tableHtml), false);
      }
    }
  });

  it("4. 3-way indexed detail peer query executes with zero TEMP B-TREE and ranks similar-MRR / same-platform revenue peers above $0 launches", async () => {
    clearSignalsRepoMemoryCache();
    const { executor: d1, sqlite: rawDb } = createTestD1();

    const target = makeSignal({
      id: "sig-fit-target",
      sourceUrl: "https://acquire.com/startups/rn-fitness",
      metricsBadge: "$15k MRR",
      sourcePlatform: "acquire",
      topics: ["ios-apps"],
      score: 8.8,
    });
    const peerAcquireFitness = makeSignal({
      id: "sig-fit-acquire",
      slug: "gym-tracker-12k-mrr-sig-fit-acquire",
      dateKey: "2026-12-20",
      title: "AI Fitness Workout Tracker $12k MRR",
      titleZh: "AI 健身训练追踪 App $12k MRR",
      titleOrig: "AI Fitness Workout Tracker $12k MRR on Acquire",
      metricsBadge: "$12k MRR",
      sourcePlatform: "acquire",
      sourceUrl: "https://acquire.com/startups/gym-tracker",
      topics: ["ai-agents"],
      score: 8.4,
    });
    const peerTopicRevenue = makeSignal({
      id: "sig-fit-rev-topic",
      slug: "habit-mobile-9k-mrr-sig-fit-rev-topic",
      dateKey: "2026-12-25",
      title: "Habit Mobile App $9k MRR",
      titleZh: "习惯打卡移动 App $9k MRR",
      titleOrig: "Habit Mobile App $9k MRR via Stripe",
      metricsBadge: "$9k MRR",
      sourcePlatform: "trustmrr",
      sourceUrl: "https://trustmrr.com/startup/habit-mobile",
      topics: ["ios-apps"],
      score: 8.5,
    });
    const peerFreshZeroGithub = makeSignal({
      id: "sig-fit-github0",
      slug: "open-mobile-kit-sig-fit-github0",
      dateKey: "2026-12-29",
      category: "ai_trend",
      metricType: "heat",
      title: "Open Source Mobile UI Kit",
      titleZh: "开源移动端 UI 组件库",
      titleOrig: "Open Source Mobile UI Kit 2.1k Stars",
      metricsBadge: "2.1k Stars",
      sourcePlatform: "github",
      sourceUrl: "https://github.com/example/mobile-ui-kit",
      topics: ["ios-apps"],
      score: 8.7,
    });

    await executeGroupedStatementsInBatches(
      d1,
      [target, peerAcquireFitness, peerTopicRevenue, peerFreshZeroGithub].map(
        (rec) => buildSignalUpsertStatements(rec, "id")
      )
    );

    // Verify zero USE TEMP B-TREE on all 3 branches of UNION ALL peer query
    const planRows = rawDb
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT 1 AS peer_src, s.id FROM (
           SELECT s.* FROM signal_topics st JOIN signal_items s ON s.id = st.signal_id
           WHERE st.topic_slug = (SELECT st0.topic_slug FROM signal_topics st0 WHERE st0.signal_id = ?1 LIMIT 1)
             AND st.signal_id != ?1
           ORDER BY st.date_key DESC, st.score DESC LIMIT 6
         ) s
         UNION ALL
         SELECT 2 AS peer_src, s.id FROM (
           SELECT s.* FROM signal_items s
           WHERE s.source_platform = (SELECT source_platform FROM signal_items WHERE id = ?1)
             AND s.id != ?1
           ORDER BY s.date_key DESC, s.score DESC LIMIT 4
         ) s
         UNION ALL
         SELECT 3 AS peer_src, s.id FROM (
           SELECT s.* FROM signal_items s
           WHERE s.category = (SELECT category FROM signal_items WHERE id = ?1)
             AND s.id != ?1
           ORDER BY s.date_key DESC, s.score DESC LIMIT 4
         ) s
         LIMIT 14`
      )
      .all(target.id) as Array<{ detail?: string }>;
    const planText = planRows.map((r) => r.detail ?? "").join("\n");
    assert.equal(
      /USE TEMP B-TREE/i.test(planText),
      false,
      `3-way peer UNION ALL must have zero USE TEMP B-TREE, got:\n${planText}`
    );
    assert.ok(
      planText.includes("signal_items_platform_date_score_idx"),
      `Expected platform branch to use signal_items_platform_date_score_idx, got:\n${planText}`
    );

    const detail = await resolveSignalDetailPayload("en", target.id, { d1 });
    assert.ok(detail.status === "ok" || detail.status === "redirect");
    const rankedIds = detail.payload.relatedItems.map((i) => i.id);
    assert.ok(
      rankedIds.slice(0, 2).includes(peerTopicRevenue.id),
      "Same-niche similar-MRR peer must rank in Top 2"
    );
    assert.ok(
      rankedIds.slice(0, 2).includes(peerAcquireFitness.id),
      "Same-platform Acquire similar-MRR fitness peer must rank in Top 2 above $0 GitHub launch"
    );
    assert.ok(
      rankedIds.includes(peerFreshZeroGithub.id),
      "Same-topic $0 GitHub repo should be fetched in candidate pool"
    );
    assert.ok(
      rankedIds.indexOf(peerAcquireFitness.id) <
        rankedIds.indexOf(peerFreshZeroGithub.id),
      "Revenue peer must outrank fresher $0 GitHub repo"
    );

    assert.equal(
      classifyPeerMatchReason(target, peerAcquireFitness),
      "similar_mrr"
    );
    assert.equal(
      classifyPeerMatchReason(target, peerFreshZeroGithub),
      "same_niche"
    );
  });

  it("5. SearchKeywordAlertBar renders results/empty modes across 4 locales and /api/newsletter/subscribe persists sanitized interestQuery with pre-migration fallback", async () => {
    resetOfflineTestGuard();
    resetSubscribeRateLimitForTests();

    assert.equal(
      normalizeNewsletterInterestQuery("  <script> fitness\napp  "),
      "script fitness app"
    );
    assert.equal(
      normalizeNewsletterInterestQuery("a".repeat(90)).length,
      60
    );

    for (const loc of LOCALES) {
      const boardCopy = buildBoardIslandCopy(loc);
      const resBarHtml = renderToString(
        h(SearchKeywordAlertBar, {
          locale: loc,
          query: "fitness",
          mode: "results",
          copy: boardCopy,
        })
      );
      const emptyBarHtml = renderToString(
        h(SearchKeywordAlertBar, {
          locale: loc,
          query: "fitness",
          mode: "empty",
          copy: boardCopy,
        })
      );
      assert.ok(resBarHtml.includes('data-search-alert-bar="true"'));
      assert.ok(resBarHtml.includes("fitness"));
      assert.ok(emptyBarHtml.includes('data-search-alert-empty="true"'));
      assert.ok(emptyBarHtml.includes('data-newsletter-card="search_empty_state"'));
      if (loc === "en") {
        assert.equal(CJK_RE.test(resBarHtml), false);
        assert.equal(CJK_RE.test(emptyBarHtml), false);
      }
    }

    // 5a. Migrated DB persists sanitized interest_query
    const { executor, db } = createInMemoryD1Executor();
    try {
      const mockDb = createMockD1Binding(executor);
      const gateway = createRadarWorkerGateway({
        fallbackFetch: () => new Response("not-found", { status: 404 }),
      });

      const res = await gateway.fetch(
        new Request("https://radar.aibuildon.com/api/newsletter/subscribe", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "CF-Connecting-IP": "198.51.100.88",
          },
          body: JSON.stringify({
            email: "buyer@fitness-vc.com",
            locale: "en",
            cadence: "weekly",
            interestQuery: "  fitness app  ",
          }),
        }),
        { DB: mockDb as unknown as WorkerEnv["DB"] }
      );
      assert.equal(res.status, 200);
      const saved = db
        .prepare(
          "SELECT cadence, interest_query, status FROM newsletter_subscribers WHERE email = ?"
        )
        .get("buyer@fitness-vc.com") as {
        cadence: string;
        interest_query: string;
        status: string;
      };
      assert.equal(saved.cadence, "weekly");
      assert.equal(saved.interest_query, "fitness app");
      assert.equal(saved.status, "pending");
    } finally {
      db.close();
    }

    // 5b. Pre-0011 legacy DB without interest_query column still succeeds gracefully
    const legacyDb = new DatabaseSync(":memory:");
    try {
      legacyDb.exec(
        readFileSync(resolve(process.cwd(), "migrations/0001_init.sql"), "utf8")
      );
      legacyDb.exec(
        readFileSync(
          resolve(process.cwd(), "migrations/0005_product_submissions.sql"),
          "utf8"
        )
      );
      legacyDb.exec(
        readFileSync(
          resolve(process.cwd(), "migrations/0008_growth_cadence_badge_seo.sql"),
          "utf8"
        )
      );
      const legacyExec = createSqliteD1Executor(legacyDb);
      const legacyMockDb = createMockD1Binding(legacyExec);
      const gateway = createRadarWorkerGateway({
        fallbackFetch: () => new Response("not-found", { status: 404 }),
      });

      const legacyRes = await gateway.fetch(
        new Request("https://radar.aibuildon.com/api/newsletter/subscribe", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "CF-Connecting-IP": "198.51.100.89",
          },
          body: JSON.stringify({
            email: "legacy@fitness.io",
            locale: "en",
            cadence: "weekly",
            interestQuery: "fitness",
          }),
        }),
        { DB: legacyMockDb as unknown as WorkerEnv["DB"] }
      );
      assert.equal(legacyRes.status, 200);
      const row = legacyDb
        .prepare("SELECT cadence FROM newsletter_subscribers WHERE email = ?")
        .get("legacy@fitness.io") as { cadence: string };
      assert.equal(row.cadence, "weekly");
    } finally {
      legacyDb.close();
    }
  });
});
