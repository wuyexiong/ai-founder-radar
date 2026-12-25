import "./helpers/env-guard";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  D1_MAX_BATCH_STATEMENTS,
  D1_MAX_BOUND_PARAMS,
  normalizeD1Params,
  setD1ForTests,
} from "../src/db/d1";
import { LOCALES } from "../src/i18n/config";
import {
  computeScorePercentileFromSnapshot,
  CORPUS_RUNTIME_SNAPSHOT_KEY,
  parseCorpusRuntimeSnapshot,
} from "../src/lib/corpus-meta";
import {
  buildSignalUpsertStatements,
  type D1SignalWriteRecord,
  executeGroupedStatementsInBatches,
} from "../src/lib/d1-write-helpers";
import {
  EDGE_TTL_12_HOURS,
  EDGE_TTL_30_DAYS,
  EDGE_TTL_SEARCH,
  EDGE_VARIANT_CDN_CACHE_CONTROL,
  EDGE_VARIANT_CLIENT_CACHE_CONTROL,
  EDGE_VARIANT_VARY,
  expandEdgePurgeUrls,
  purgeCloudflareZoneUrls,
  purgeEdgeCachePaths,
  resolveEdgeCachePolicy,
  setEdgeCacheForTests,
} from "../src/lib/edge-cache";
import { resetFeedbackRateLimitForTests } from "../src/lib/feedback";
import {
  MAX_DAILY_CONFIRM_EMAILS,
  resetSubscribeRateLimitForTests,
} from "../src/lib/newsletter";
import {
  buildAlertRequestInit,
  detectAlertChannel,
  isSafeAlertWebhookUrl,
  sendOpsAlert,
} from "../src/lib/ops-alert";
import {
  collectDynamicRevalidatePaths,
  collectStaticCutoverPurgePaths,
} from "../src/lib/revalidate";
import {
  clearSignalsRepoMemoryCache,
  getIndexableSignalShardSummary,
  resetSearchRateLimitForTests,
  resolveSignalDetailPayload,
  resolveSignalSlugWithStatus,
  SEARCH_MAX_REQUESTS_PER_WINDOW,
} from "../src/lib/signals-repo";
import { CLOUDFLARE_PUBLISHER_CRON } from "../src/lib/sync-schedule";
import { verifyOptionalTurnstileToken } from "../src/lib/turnstile";
import {
  executeWatchdogCheck,
  resolveScheduledWatchdogMode,
  WATCHDOG_CRON_SCHEDULE,
} from "../src/lib/watchdog";
import {
  deriveTraditionalFieldsLight,
  toTraditionalTwLight,
} from "../src/lib/zh-tw-light";
import { handleRadarScheduled } from "../src/worker/gateway";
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

function makeSampleD1Signal(
  id: string,
  overrides: Partial<D1SignalWriteRecord> = {}
): D1SignalWriteRecord {
  return {
    id,
    dateKey: overrides.dateKey ?? "2026-12-04",
    titleZh: overrides.titleZh ?? `FormFlow 极简表单转 Notion 自动化工具 ${id}`,
    titleOrig:
      overrides.titleOrig ??
      `FormFlow minimalist form-to-Notion sync hits $9.5k MRR ${id}`,
    category: overrides.category ?? "revenue",
    whatItIs:
      overrides.whatItIs ??
      "Syncs custom HTML forms into Notion databases in real time.",
    businessSignal:
      overrides.businessSignal ??
      "$15/mo flat plan at $9.5k MRR with zero paid ads.",
    indieTakeaway:
      overrides.indieTakeaway ??
      "Solve one specific Notion integration pain cleanly.",
    metricsBadge: overrides.metricsBadge ?? "$9.5k MRR",
    metricType: overrides.metricType ?? "revenue",
    tags: overrides.tags ?? ["#MicroSaaS", "#Notion"],
    topics: overrides.topics ?? ["micro-saas"],
    translations: overrides.translations ?? {
      en: {
        title: `FormFlow form-to-Notion sync hits $9.5k MRR ${id}`,
        whatItIs: "Syncs custom HTML forms into Notion databases in real time.",
        businessSignal: "$15/mo flat plan at $9.5k MRR with zero paid ads.",
        indieTakeaway: "Solve one specific Notion integration pain cleanly.",
        metricsBadge: "$9.5k MRR",
        tags: ["#MicroSaaS", "#Notion"],
      },
    },
    score: overrides.score ?? 9.1,
    isTopPick: overrides.isTopPick ?? true,
    sourcePlatform: overrides.sourcePlatform ?? "trustmrr",
    sourceSublabel: overrides.sourceSublabel ?? "TrustMRR 实名榜",
    sourceUrl:
      overrides.sourceUrl ?? `https://trustmrr.com/startup/formflow-${id}`,
    publishedAt: overrides.publishedAt ?? "2026-12-04T01:00:00Z",
  };
}

describe("Astro 6 + Hono + Cloudflare D1 Migration Acceptance Suite (Plan §9)", () => {
  beforeEach(() => {
    resetOfflineTestGuard();
    setD1ForTests(null);
    setEdgeCacheForTests(null);
    clearSignalsRepoMemoryCache();
    resetSubscribeRateLimitForTests();
    resetFeedbackRateLimitForTests();
    resetSearchRateLimitForTests();
  });

  afterEach(() => {
    setD1ForTests(null);
    setEdgeCacheForTests(null);
    clearSignalsRepoMemoryCache();
    resetSearchRateLimitForTests();
    resetOfflineTestGuard();
  });

  it("Criterion 1: preserves signal_items.rowid across ON CONFLICT(id) & ON CONFLICT(source_url) upserts and syncs signal_fts strictly by O(1) integer rowid", async () => {
    const testD1 = createTestD1();
    const initial = makeSampleD1Signal("sig-2726cc13d178", {
      sourceUrl: "https://trustmrr.com/startup/formflow",
      metricsBadge: "$9.5k MRR",
    });

    await executeGroupedStatementsInBatches(testD1.executor, [
      buildSignalUpsertStatements(initial, "id"),
    ]);

    const beforeRow = testD1.sqlite
      .prepare("SELECT rowid, id, metrics_badge FROM signal_items WHERE id = ?")
      .get("sig-2726cc13d178") as {
      rowid: number;
      id: string;
      metrics_badge: string;
    };
    assert.ok(beforeRow.rowid >= 1);

    // Update via ON CONFLICT(source_url) with a different candidate ID (simulating US night supplement re-scraping same URL!)
    const supplement = makeSampleD1Signal("sig-new-attempt-999", {
      sourceUrl: "https://trustmrr.com/startup/formflow",
      metricsBadge: "$14.8k MRR",
      score: 9.6,
    });
    const stmts = buildSignalUpsertStatements(supplement, "source_url");
    // Guardrail: zero INSERT OR REPLACE anywhere in upsert statements
    for (const s of stmts) {
      assert.equal(/INSERT\s+OR\s+REPLACE/i.test(s.sql), false);
    }
    await executeGroupedStatementsInBatches(testD1.executor, [stmts]);

    const afterRow = testD1.sqlite
      .prepare("SELECT rowid, id, metrics_badge, score FROM signal_items WHERE source_url = ?")
      .get("https://trustmrr.com/startup/formflow") as {
      rowid: number;
      id: string;
      metrics_badge: string;
      score: number;
    };
    assert.equal(
      afterRow.rowid,
      beforeRow.rowid,
      "signal_items.rowid MUST remain invariant across ON CONFLICT(source_url) DO UPDATE"
    );
    assert.equal(
      afterRow.id,
      "sig-2726cc13d178",
      "Original canonical signal ID must never be overwritten on source_url conflict"
    );
    assert.equal(afterRow.metrics_badge, "$14.8k MRR");

    // Verify 1:1 rowid alignment with signal_fts and zero orphan FTS rows
    const ftsRows = testD1.sqlite
      .prepare("SELECT rowid, signal_id, metrics_badge FROM signal_fts")
      .all() as Array<{
      rowid: number;
      signal_id: string;
      metrics_badge: string;
    }>;
    assert.equal(ftsRows.length, 1);
    assert.equal(ftsRows[0]!.rowid, beforeRow.rowid);
    assert.equal(ftsRows[0]!.signal_id, "sig-2726cc13d178");
    assert.equal(ftsRows[0]!.metrics_badge, "$14.8k MRR");

    const mismatch = testD1.sqlite
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM signal_fts f
         LEFT JOIN signal_items s ON s.rowid = f.rowid
         WHERE s.id IS NULL OR s.id != f.signal_id`
      )
      .get() as { cnt: number };
    assert.equal(mismatch.cnt, 0);
  });

  it("Criterion 2: enforces <= 100 bound params, <= 40 batch chunking without splitting atomic groups, and CHECK (json_valid(...)) on all JSON columns", async () => {
    assert.equal(D1_MAX_BOUND_PARAMS, 100);
    assert.equal(D1_MAX_BATCH_STATEMENTS, 40);

    assert.throws(
      () =>
        normalizeD1Params(Array.from({ length: 101 }, (_, idx) => idx)),
      /exceeded maximum 100 bound parameters/
    );

    const testD1 = createTestD1();

    // Malformed JSON on tags_json / topics_json / translations_json / summary_translations_json MUST be rejected by SQLite CHECK constraint!
    await assert.rejects(
      () =>
        testD1.executor.run(
          `INSERT INTO signal_items (
             id, date_key, title_zh, title_orig, category, what_it_is, business_signal,
             indie_takeaway, metrics_badge, metric_type, tags_json, topics_json, seo_slug,
             translations_json, score, is_top_pick, source_platform, source_sublabel,
             source_url, published_at
           ) VALUES (
             'sig-bad-json', '2026-12-04', 't', 't', 'revenue', 'w', 'b', 'i', '$1k', 'revenue',
             '{broken_json', '[]', 'sig-bad-json', '{}', 8.0, 0, 'reddit', '', 'https://x.com/1', '2026-12-04T00:00:00Z'
           )`
        ),
      /CHECK constraint failed/
    );

    await assert.rejects(
      () =>
        testD1.executor.run(
          `INSERT INTO daily_stats (date_key, summary_translations_json) VALUES ('2026-12-04', 'not-json')`
        ),
      /CHECK constraint failed/
    );

    // 15 signal groups (~5-6 statements each = ~85 statements) MUST be chunked into <= 40 statements per d1.batch without splitting any signal group!
    const batchSizes: number[] = [];
    const trackingD1 = {
      ...testD1.executor,
      async batch<T = Record<string, unknown>>(
        stmts: Parameters<typeof testD1.executor.batch>[0]
      ) {
        batchSizes.push(stmts.length);
        return testD1.executor.batch<T>(stmts);
      },
    };

    const groups = Array.from({ length: 15 }, (_, idx) =>
      buildSignalUpsertStatements(makeSampleD1Signal(`sig-batch-${idx}`), "id")
    );
    await executeGroupedStatementsInBatches(trackingD1, groups);
    assert.ok(batchSizes.length >= 2);
    for (const sz of batchSizes) {
      assert.ok(
        sz <= D1_MAX_BATCH_STATEMENTS,
        `Batch size ${sz} exceeded ${D1_MAX_BATCH_STATEMENTS}`
      );
    }
  });

  it("Criterion 4: EXPLAIN QUERY PLAN uses composite & covering indexes with zero USE TEMP B-TREE, and daily_stats orthogonal timestamps eliminate Watchdog blind spots", async () => {
    const testD1 = createTestD1();
    await testD1.seedSignals([
      makeSampleD1Signal("sig-eqp-1"),
      makeSampleD1Signal("sig-eqp-2", { score: 8.4 }),
    ]);

    const dailyPlan = testD1.sqlite
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT id, title_orig FROM signal_items
         WHERE date_key = '2026-12-04'
         ORDER BY date_key DESC, score DESC LIMIT 54`
      )
      .all() as Array<{ detail: string }>;
    const dailyDetail = dailyPlan.map((p) => p.detail).join(" | ");
    assert.ok(dailyDetail.includes("signal_items_date_score_idx"));
    assert.equal(dailyDetail.includes("USE TEMP B-TREE"), false);

    const coveringPlan = testD1.sqlite
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT id, seo_slug, date_key, score FROM signal_items
         WHERE score >= 8.0 AND seo_slug != ''
         ORDER BY date_key DESC, score DESC LIMIT 5000`
      )
      .all() as Array<{ detail: string }>;
    const coveringDetail = coveringPlan.map((p) => p.detail).join(" | ");
    assert.ok(
      coveringDetail.includes("USING COVERING INDEX signal_items_indexable_v2_covering_idx"),
      `Expected USING COVERING INDEX v2, got: ${coveringDetail}`
    );

    // Watchdog orthogonal state checks on daily_stats (single daily 23:30 PT primary + 01:30 PT watchdog):
    // Verify DST resolution for both PST (winter) and PDT (summer), and retired morning slot skip:
    const pstPrimaryNow = new Date("2026-12-04T07:30:00Z"); // 23:30 PST (Dec 3), BJT Dec 4 15:30
    const pstWatchdogNow = new Date("2026-12-04T09:30:00Z"); // 01:30 PST (Dec 4), BJT Dec 4 17:30
    const pdtPrimaryNow = new Date("2026-07-15T06:30:00Z"); // 23:30 PDT (Jul 14), BJT Jul 15 14:30
    const pdtWatchdogNow = new Date("2026-07-15T08:30:00Z"); // 01:30 PDT (Jul 15), BJT Jul 15 16:30
    assert.equal(resolveScheduledWatchdogMode(pstPrimaryNow), "daily_primary");
    assert.equal(resolveScheduledWatchdogMode(pstWatchdogNow), "daily_watchdog");
    assert.equal(resolveScheduledWatchdogMode(pdtPrimaryNow), "daily_primary");
    assert.equal(resolveScheduledWatchdogMode(pdtWatchdogNow), "daily_watchdog");
    assert.equal(
      resolveScheduledWatchdogMode(new Date("2026-12-04T06:30:00Z")), // 22:30 PST (non-matching DST slot)
      "skip_inactive_slot"
    );
    assert.equal(
      resolveScheduledWatchdogMode(new Date("2026-12-04T23:30:00Z")), // 15:30 PST / 07:30 BJT (retired morning slot)
      "skip_inactive_slot"
    );

    // Case A: D1 written (selected_count=28, updated_at='...07:35Z'), but SSG deploy failed (static_deployed_at=NULL) -> Watchdog MUST self-heal!
    await testD1.executor.run(
      `INSERT OR REPLACE INTO daily_stats (
         date_key, scanned_count, selected_count, estimated_read_minutes,
         summary_note, summary_translations_json, updated_at, static_deployed_at, us_night_checked_at
       ) VALUES ('2026-12-04', 240, 28, 12, 'ok', '{}', '2026-12-04T07:35:00.000Z', NULL, '2026-12-04T07:35:00.000Z')`
    );

    const mockDispatch = installFetchMock(() => new Response(null, { status: 204 }));
    try {
      const undeployedRes = await executeWatchdogCheck({
        mode: "daily_watchdog",
        now: pstWatchdogNow,
        d1: testD1.executor,
        env: { GITHUB_DISPATCH_TOKEN: "ghp_test_token" },
      });
      assert.equal(undeployedRes.httpStatus, 200);
      assert.equal(undeployedRes.body.dispatched, true);
      assert.equal(mockDispatch.calls.length, 1);

      // Case B: static_deployed_at >= updated_at -> daily_watchdog is healthy (0 GitHub dispatches!)
      await testD1.executor.run(
        `UPDATE daily_stats SET static_deployed_at = '2026-12-04T07:40:00.000Z' WHERE date_key = '2026-12-04'`
      );
      const deployedRes = await executeWatchdogCheck({
        mode: "daily_watchdog",
        now: pstWatchdogNow,
        d1: testD1.executor,
        env: { GITHUB_DISPATCH_TOKEN: "ghp_test_token" },
      });
      assert.equal(deployedRes.body.status, "healthy");
      assert.equal(deployedRes.body.dispatched, false);
      assert.equal(mockDispatch.calls.length, 1);

      // Case C: 23:30 PST primary check on an already healthy & deployed date is idempotent (0 duplicate dispatches!)
      const primaryHealthy = await executeWatchdogCheck({
        mode: "daily_primary",
        now: pstPrimaryNow,
        d1: testD1.executor,
        env: { GITHUB_DISPATCH_TOKEN: "ghp_test_token" },
      });
      assert.equal(primaryHealthy.body.status, "healthy");
      assert.equal(primaryHealthy.body.dispatched, false);

      // Scheduled entrypoint wires Cron controller cleanly
      assert.equal(WATCHDOG_CRON_SCHEDULE, CLOUDFLARE_PUBLISHER_CRON);
      const waited: Promise<unknown>[] = [];
      await handleRadarScheduled(
        {
          scheduledTime: new Date("2026-12-04T19:30:00Z").getTime(), // inactive slot
          cron: CLOUDFLARE_PUBLISHER_CRON,
        },
        {},
        { waitUntil: (p) => waited.push(p) }
      );
      await Promise.all(waited);
    } finally {
      mockDispatch.restore();
    }
  });

  it("Criterion 5: resolves legacy /en/signal/sig-<hash> -> 308 redirect, blocks scanner paths (< 0.05ms), and prevents cache poisoning on D1 transient failure", async () => {
    const testD1 = createTestD1();
    await testD1.seedSignals([
      makeSampleD1Signal("sig-2726cc13d178", {
        sourceUrl: "https://trustmrr.com/startup/formflow",
      }),
    ]);
    setD1ForTests(testD1.executor);

    const memCache = createMemoryEdgeCache();
    setEdgeCacheForTests(memCache);
    const worker = createTestWorkerHarness();

    // Fast-404 on invalid locales & scanner probes with 0 D1 queries
    testD1.resetStats();
    for (const scannerPath of [
      "/fr",
      "/fr/signal/sig-2726cc13d178",
      "/de/daily/2026-11-23",
      "/wp-admin",
      "/wp-login.php",
      "/.env",
      "/xmlrpc.php",
      "/en/wp-admin",
    ]) {
      const res = await worker.fetch(scannerPath);
      assert.equal(res.status, 404, `Expected fast 404 on ${scannerPath}`);
      assert.equal(res.headers.get("x-robots-tag"), "noindex");
    }
    assert.equal(
      testD1.stats.queryCount + testD1.stats.firstCount + testD1.stats.batchCount,
      0,
      "Scanner paths must reject in < 0.05ms with 0 D1 queries"
    );

    // Legacy short link /:locale/signal/sig-2726cc13d178 -> 1 scalar PK lookup -> 308 permanent redirect (30d cached)
    for (const locale of LOCALES) {
      const shortRes = await worker.fetch(`/${locale}/signal/sig-2726cc13d178`);
      assert.equal(shortRes.status, 308);
      assert.ok(
        shortRes.headers
          .get("location")
          ?.startsWith(`/${locale}/signal/formflow-`)
      );
      assert.equal(shortRes.headers.get("cache-control"), EDGE_TTL_30_DAYS);
    }

    // D1 transient error on unknown signal ID -> 503 Service Unavailable with no-store (ZERO cache poisoning!)
    memCache.clear();
    testD1.setThrowOnQuery(true);

    const lookupErr = await resolveSignalSlugWithStatus("sig-transient-503");
    assert.equal(lookupErr.status, "error");
    assert.equal(lookupErr.degraded, true);

    const detailErr = await resolveSignalDetailPayload("en", "sig-transient-503");
    assert.equal(detailErr.status, "error");

    const http503 = await worker.fetch("/en/signal/sig-transient-503");
    assert.equal(http503.status, 503);
    assert.equal(http503.headers.get("cache-control"), "no-store");
    assert.equal(http503.headers.get("cdn-cache-control"), "no-store");
    assert.equal(
      memCache.stats.puts,
      0,
      "503 D1 transient errors must NEVER be written to caches.default"
    );

    // Degraded fallback on local-signals.json (`sig-20261123-02`) -> 200 OK with X-Radar-Degraded stripped + private, no-store + 0 cache puts!
    const degradedMd = await worker.fetch("/en/signal/sig-20261123-02.md");
    assert.equal(degradedMd.status, 200);
    assert.equal(degradedMd.headers.get("x-radar-degraded"), null);
    assert.equal(degradedMd.headers.get("cache-control"), "private, no-store");
    assert.equal(degradedMd.headers.get("cdn-cache-control"), "no-store");
    assert.equal(memCache.stats.puts, 0);
  });

  it("Criteria 6, 7, 8 & 9: validates wrangler/headers/Island guardrails, decoupled Zone Purge batches, zh-tw-light, Turnstile, and Ops Alerts", async () => {
    // Criterion 6: wrangler.jsonc nodejs_compat + D1 binding + zero SESSION KV / HYPERDRIVE; .env.production Turnstile site key
    const wranglerRaw = readFileSync(
      resolve(process.cwd(), "wrangler.jsonc"),
      "utf8"
    ).replace(/^\s*\/\/.*$/gm, "");
    const wranglerJson = JSON.parse(wranglerRaw) as {
      compatibility_flags?: string[];
      d1_databases?: Array<{ binding: string; database_id: string }>;
      kv_namespaces?: unknown[];
      hyperdrive?: unknown[];
      assets?: { html_handling?: string; not_found_handling?: string; run_worker_first?: unknown };
    };
    assert.ok(wranglerJson.compatibility_flags?.includes("nodejs_compat"));
    assert.equal(wranglerJson.d1_databases?.[0]?.binding, "DB");
    assert.equal(
      wranglerJson.d1_databases?.[0]?.database_id,
      "ebf9e609-9116-4e61-be95-a32a9d6af910"
    );
    assert.equal(wranglerJson.kv_namespaces, undefined);
    assert.equal(wranglerJson.hyperdrive, undefined);
    assert.equal(wranglerJson.assets?.html_handling, "drop-trailing-slash");
    assert.equal(wranglerJson.assets?.not_found_handling, "none");
    assert.equal(wranglerJson.assets?.run_worker_first, undefined);

    assert.equal(existsSync(resolve(process.cwd(), ".env.production")), true);
    const envProd = readFileSync(
      resolve(process.cwd(), ".env.production"),
      "utf8"
    );
    assert.ok(envProd.includes("0x4AAAAAAGbYBCXwwwyyjXoo"));
    assert.ok(envProd.includes("PUBLIC_TURNSTILE_SITE_KEY="));

    // Criterion 7: public/_headers declares ONLY security headers under /* (zero Cache-Control under /*!)
    const headersTxt = readFileSync(
      resolve(process.cwd(), "public/_headers"),
      "utf8"
    );
    const sections = headersTxt.split(/\n(?=\/)/);
    const globalSection = sections.find((s) => s.trimStart().startsWith("/*\n"));
    assert.ok(globalSection, "Expected /* section in public/_headers");
    assert.equal(
      /cache-control/i.test(globalSection),
      false,
      "public/_headers /* MUST NOT set Cache-Control (would duplicate Static Assets Cache-Control)"
    );
    assert.ok(headersTxt.includes("/_astro/*"));
    assert.ok(headersTxt.includes("max-age=31536000, immutable"));

    // Criterion 8: All Preact Islands use client:idle (zero client:load) and BaseLayout registers vite:preloadError auto-reload
    for (const astroFile of [
      "src/layouts/BaseLayout.astro",
      "src/components/astro/Header.astro",
      "src/components/astro/Sidebar.astro",
      "src/components/astro/RadarBoardPage.astro",
      "src/pages/[locale]/signal/[id].astro",
    ]) {
      const content = readFileSync(resolve(process.cwd(), astroFile), "utf8");
      assert.equal(
        content.includes("client:load"),
        false,
        `${astroFile} must use client:idle instead of client:load`
      );
    }
    const baseLayout = readFileSync(
      resolve(process.cwd(), "src/layouts/BaseLayout.astro"),
      "utf8"
    );
    assert.ok(baseLayout.includes("vite:preloadError"));

    // Criterion 9: Decoupled static cutover vs daily dynamic Zone Purge URLs + <= 30 URL batching
    const cutoverStatic = collectStaticCutoverPurgePaths();
    assert.ok(cutoverStatic.includes("/en"));
    assert.ok(cutoverStatic.includes("/zh/topic/ai-agents"));
    assert.ok(cutoverStatic.includes("/ja/source/trustmrr"));

    const dailyDynamic = collectDynamicRevalidatePaths(
      "2026-12-04",
      "2026-12-03"
    );
    assert.equal(dailyDynamic.includes("/en"), false);
    assert.ok(dailyDynamic.includes("/en/daily/2026-12-04"));

    const expanded = expandEdgePurgeUrls(
      "https://radar.aibuildon.com",
      cutoverStatic
    );
    const zoneBatches: number[] = [];
    const zoneMock = installFetchMock((url, _init, call) => {
      assert.ok(url.includes("/purge_cache"));
      const parsed = JSON.parse(call.bodyText ?? "{}") as { files: string[] };
      zoneBatches.push(parsed.files.length);
      return jsonResponse({ success: true });
    });
    try {
      const purgeRes = await purgeCloudflareZoneUrls({
        zoneId: "9362832a87915c51051ce6d7ac8bc992",
        apiToken: "cf_purge_token_test",
        urls: expanded,
      });
      assert.equal(purgeRes.purgedCount, expanded.length);
      assert.ok(zoneBatches.every((n) => n <= 30));
    } finally {
      zoneMock.restore();
    }

    // Edge cache policies
    assert.equal(
      resolveEdgeCachePolicy(
        new Request("https://radar.aibuildon.com/en/daily/2026-12-04")
      ).cacheControl,
      EDGE_TTL_30_DAYS
    );
    assert.equal(
      resolveEdgeCachePolicy(
        new Request("https://radar.aibuildon.com/sitemap.xml")
      ).cacheControl,
      EDGE_TTL_12_HOURS
    );
    assert.equal(
      resolveEdgeCachePolicy(
        new Request("https://radar.aibuildon.com/api/signals/search?q=MRR")
      ).cacheControl,
      EDGE_TTL_SEARCH
    );
    const negotiatedPolicy = resolveEdgeCachePolicy(
      new Request("https://radar.aibuildon.com/en/signal/sig-123", {
        headers: { accept: "text/markdown" },
      })
    );
    assert.equal(negotiatedPolicy.isHeaderNegotiatedVariant, true);
    assert.equal(
      negotiatedPolicy.clientCacheControl,
      EDGE_VARIANT_CLIENT_CACHE_CONTROL
    );
    assert.equal(
      negotiatedPolicy.cdnCacheControl,
      EDGE_VARIANT_CDN_CACHE_CONTROL
    );
    assert.equal(negotiatedPolicy.vary, EDGE_VARIANT_VARY);

    // Lightweight zh-TW fallback (< 0.05ms, zero opencc-js)
    assert.equal(toTraditionalTwLight("独立开发软件变现"), "獨立開發軟體變現");
    const derivedTw = deriveTraditionalFieldsLight({
      title: "开源项目订阅变现",
      whatItIs: "自动化数据清洗工具",
      businessSignal: "月入 $10k",
      indieTakeaway: "垂直领域切入",
      metricsBadge: "$10k MRR",
      tags: ["#独立开发"],
    });
    assert.ok(derivedTw.title.includes("開源"));
    assert.ok(derivedTw.whatItIs.includes("資料"));

    // Turnstile Siteverify + Daily confirm quota constant + Ops Alert channels
    assert.equal(MAX_DAILY_CONFIRM_EMAILS, 20);
    assert.equal(SEARCH_MAX_REQUESTS_PER_WINDOW, 30);

    const missingTs = await verifyOptionalTurnstileToken({
      payload: {},
      headers: new Headers(),
      env: { TURNSTILE_SECRET_KEY: "secret_ts_123" },
    });
    assert.equal(missingTs.ok, false);
    if (!missingTs.ok) assert.equal(missingTs.code, "TURNSTILE_REQUIRED");

    assert.equal(isSafeAlertWebhookUrl("http://127.0.0.1/hook"), false);
    assert.equal(
      isSafeAlertWebhookUrl("https://open.feishu.cn/open-apis/bot/v2/hook/abc"),
      true
    );
    assert.equal(
      detectAlertChannel("https://hooks.slack.com/services/T/B/X"),
      "slack"
    );
    const feishuInit = buildAlertRequestInit(
      "https://open.feishu.cn/open-apis/bot/v2/hook/abc",
      {
        severity: "error",
        source: "cloudflare-watchdog",
        code: "TEST",
        title: "Test Alert",
        summary: "Summary",
      }
    );
    assert.equal(feishuInit.channel, "feishu");
    assert.ok(feishuInit.body.includes("Test Alert"));

    const unconfiguredAlert = await sendOpsAlert({
      severity: "warning",
      source: "github-sync",
      code: "SKIP",
      title: "No webhook",
      summary: "No-op",
    });
    assert.equal(unconfiguredAlert.attempted, false);

    // Local purgeEdgeCachePaths respects maxSubrequests cap
    const memCache = createMemoryEdgeCache();
    setEdgeCacheForTests(memCache);
    await purgeEdgeCachePaths({
      origins: ["https://radar.aibuildon.com"],
      paths: Array.from({ length: 80 }, (_, i) => `/en/daily/2026-10-${String((i % 28) + 1).padStart(2, "0")}`),
      versionedOnly: true,
      maxSubrequests: 12,
    });
    assert.ok(memCache.stats.deletes <= 12);
  });

  it("Criterion 10 (D1 rows_read O(1) hardening): eliminates full-table percentile scans, hub_stats temp sorts, 6x sitemap CTEs, and HEAD cache bypass", async () => {
    const testD1 = createTestD1();
    const scores = [9.8, 9.5, 9.5, 9.1, 8.7, 8.4, 8.4, 7.9, 7.2, 6.5];
    await testD1.seedSignals(
      scores.map((score, idx) =>
        makeSampleD1Signal(`sig-opt-${idx + 1}`, {
          dateKey: idx < 5 ? "2026-12-06" : "2026-12-05",
          score,
          category: idx % 2 === 0 ? "revenue" : "launch",
          metricType: idx % 2 === 0 ? "revenue" : "heat",
          sourcePlatform: idx % 2 === 0 ? "trustmrr" : "producthunt",
          sourceUrl: `https://example.com/opt-${idx + 1}`,
        })
      )
    );

    // 1. Verify corpus_meta single-row runtime snapshot was persisted & matches exact SQL percentile 100%
    const metaRow = testD1.sqlite
      .prepare("SELECT payload_json FROM corpus_meta WHERE meta_key = ?")
      .get(CORPUS_RUNTIME_SNAPSHOT_KEY) as { payload_json: string } | undefined;
    assert.ok(metaRow?.payload_json, "corpus_meta runtime_snapshot must be populated");
    const parsedMeta = parseCorpusRuntimeSnapshot(metaRow.payload_json);
    assert.ok(parsedMeta);
    assert.equal(parsedMeta.corpusSize, scores.length);
    assert.equal(
      parsedMeta.sitemapShardSummary.totalCount,
      scores.filter((s) => s >= 8.0).length
    );
    assert.deepEqual(parsedMeta.sitemapShardSummary.shardDates, ["2026-12-06"]);

    for (const s of scores) {
      const expectedHigher = scores.filter((x) => x > s).length;
      const computed = computeScorePercentileFromSnapshot(s, parsedMeta);
      assert.equal(computed.higherCount, expectedHigher);
      assert.equal(computed.corpusSize, scores.length);
      assert.equal(
        computed.topPercentile,
        Math.min(
          99,
          Math.max(1, Math.round(((expectedHigher + 1) / scores.length) * 100))
        )
      );
    }

    // 2. Verify resolveSignalDetailPayload NEVER runs COUNT(*)/SUM full-index scan or hub_stats query
    setD1ForTests(testD1.executor);
    testD1.resetStats();
    const detail = await resolveSignalDetailPayload("en", "sig-opt-4");
    assert.equal(detail.status, "redirect");
    assert.equal(testD1.stats.batchCount, 1);
    assert.equal(testD1.stats.queryCount, 0);
    assert.equal(detail.payload.benchmark.corpusSize, scores.length);
    assert.equal(detail.payload.benchmark.higherOrEqualRank, 4); // 9.8, 9.5, 9.5 > 9.1 -> rank 4
    assert.equal(detail.payload.benchmark.topPercentile, 40);
    assert.ok(detail.payload.hubDirectory.sources.length >= 2);
    for (const sql of testD1.stats.sqlLog) {
      assert.equal(
        /COUNT\(\*\)|FROM\s+hub_stats/i.test(sql),
        false,
        `Signal detail must never execute full-table COUNT(*) or hub_stats scan: ${sql}`
      );
    }

    // 3. Verify getIndexableSignalShardSummary hits corpus_meta (1 PK row, zero window-function CTE!)
    const indexableCount = scores.filter((s) => s >= 8.0).length;
    testD1.resetStats();
    const shardSum = await getIndexableSignalShardSummary(1000);
    assert.deepEqual(shardSum, {
      totalCount: indexableCount,
      shardDates: ["2026-12-06"],
    });
    for (const sql of testD1.stats.sqlLog) {
      assert.equal(
        /row_number\(\)|OVER\s*\(/i.test(sql),
        false,
        `Sitemap shard summary must never run 6x-amplified window CTE: ${sql}`
      );
    }

    // Custom shardSize fallback also works cleanly without window functions
    testD1.resetStats();
    const customShardSum = await getIndexableSignalShardSummary(4);
    assert.ok(customShardSum);
    assert.equal(customShardSum.totalCount, indexableCount);
    assert.equal(customShardSum.shardDates.length, Math.ceil(indexableCount / 4));
    for (const sql of testD1.stats.sqlLog) {
      assert.equal(/row_number\(\)|OVER\s*\(/i.test(sql), false);
    }

    // 4. Verify EXPLAIN QUERY PLAN for new indexes has ZERO USE TEMP B-TREE
    const eqpChecks: Array<[string, string, string]> = [
      [
        "seo_slug_empty",
        "SELECT * FROM signal_items WHERE seo_slug = '' LIMIT 200",
        "signal_items_missing_seo_slug_idx",
      ],
      [
        "weekly_rev_7d",
        "SELECT id FROM signal_items WHERE (category = 'revenue' OR metric_type = 'revenue') AND date_key >= date('2026-12-06', '-7 days') AND date_key != '2026-12-06' ORDER BY date_key DESC, score DESC LIMIT 60",
        "signal_items_revenue_date_score_idx",
      ],
      [
        "weekly_rev_all",
        "SELECT id FROM signal_items WHERE (category = 'revenue' OR metric_type = 'revenue') AND date_key != '2026-12-06' ORDER BY score DESC, date_key DESC LIMIT 5",
        "signal_items_revenue_score_date_idx",
      ],
    ];
    for (const [label, sql, expectedIdx] of eqpChecks) {
      const plan = (
        testD1.sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as Array<{
          detail: string;
        }>
      )
        .map((r) => r.detail)
        .join(" | ");
      assert.ok(plan.includes(expectedIdx), `${label} expected ${expectedIdx}, got: ${plan}`);
      assert.equal(plan.includes("USE TEMP B-TREE"), false, `${label} had temp B-tree: ${plan}`);
    }

    // 5. Verify HEAD reuses cached GET entries (0 D1 reads) & HEAD miss NEVER poisons GET cache with empty body
    const memCache = createMemoryEdgeCache();
    setEdgeCacheForTests(memCache);
    const worker = createTestWorkerHarness();

    // HEAD miss first -> must NOT populate caches.default
    const headMiss = await worker.fetch("/en/signal/sig-opt-1.md", {
      method: "HEAD",
    });
    assert.equal(headMiss.status, 200);
    assert.equal(await headMiss.text(), "");
    assert.equal(
      memCache.stats.puts,
      0,
      "HEAD cache miss must NEVER write an empty body into caches.default"
    );

    // Subsequent GET populates caches.default with real non-empty Markdown body
    const getMiss = await worker.fetch("/en/signal/sig-opt-1.md", {
      method: "GET",
    });
    assert.equal(getMiss.status, 200);
    assert.equal(getMiss.headers.get("x-radar-edge-cache"), "MISS");
    const mdBody = await getMiss.text();
    assert.ok(mdBody.length > 50, "GET body must not be poisoned by prior HEAD");
    assert.equal(memCache.stats.puts, 1);

    // Subsequent HEAD hits caches.default with 0 D1 queries & empty body
    testD1.resetStats();
    const headHit = await worker.fetch("/en/signal/sig-opt-1.md", {
      method: "HEAD",
    });
    assert.equal(headHit.status, 200);
    assert.equal(headHit.headers.get("x-radar-edge-cache"), "HIT");
    assert.equal(await headHit.text(), "");
    assert.equal(
      testD1.stats.batchCount + testD1.stats.queryCount + testD1.stats.firstCount,
      0,
      "Cached HEAD request must execute 0 D1 queries"
    );
  });
});
