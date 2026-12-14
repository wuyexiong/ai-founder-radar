import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import {
  createInMemoryD1Executor,
  createSqliteD1Executor,
} from "../src/db/d1-cli";
import {
  buildHubStatsRefreshStatements,
  buildSignalUpsertStatements,
  executeGroupedStatementsInBatches,
  refreshCorpusRuntimeSnapshot,
  type D1SignalWriteRecord,
} from "../src/lib/d1-write-helpers";
import {
  DEV_SECURITY_HEADERS,
  PROD_SECURITY_HEADERS,
} from "../src/lib/security-headers";
import { searchSignalsCorpus } from "../src/lib/signals-repo";
import { verifyOptionalTurnstileToken } from "../src/lib/turnstile";
import { createRadarWorkerGateway } from "../src/worker/gateway";
import { pullSnapshotFromD1 } from "../scripts/pull-d1-build-snapshot";
import {
  subtractUtcDaysFromDateKey,
  syncRemoteD1ToLocalSqlite,
} from "../scripts/sync-local-d1-from-remote";
import { jsonResponse } from "./helpers/env-guard";

function makeSampleRecord(idx: number): D1SignalWriteRecord {
  const id = `sig-sync0000000${idx}`;
  return {
    id,
    dateKey: idx <= 3 ? "2026-12-14" : "2026-12-13",
    titleZh: `独立开发 AI 自动化工具 ${idx}`,
    titleOrig: `Cursor Indie Automation Tool ${idx}`,
    category: idx % 2 === 0 ? "revenue" : "launch",
    whatItIs: `面向独立开发者的自动化 SaaS 助手 #${idx}`,
    businessSignal: `已验证月收入 $${idx * 3}k MRR`,
    indieTakeaway: `切入垂直自动化场景并采用订阅收费模式 #${idx}`,
    metricsBadge: idx % 2 === 0 ? `$${idx * 3}k MRR` : `▲ ${idx * 80} PH`,
    metricType: idx % 2 === 0 ? "revenue" : "traction",
    tags: ["AI Agent", "Micro-SaaS"],
    topics: ["ai-agents", "micro-saas"],
    seoSlug: `cursor-indie-automation-tool-${idx}-${id}`,
    translations: {
      en: {
        title: `Cursor Indie Automation Tool ${idx}`,
        whatItIs: `Automation SaaS assistant for indie hackers #${idx}`,
        businessSignal: `Verified $${idx * 3}k MRR via Stripe`,
        indieTakeaway: `Focus on vertical automation workflows #${idx}`,
        metricsBadge: idx % 2 === 0 ? `$${idx * 3}k MRR` : `▲ ${idx * 80} PH`,
        tags: ["AI Agent", "Micro-SaaS"],
      },
      "zh-TW": {
        title: `獨立開發 AI 自動化工具 ${idx}`,
        whatItIs: `面向獨立開發者的自動化 SaaS 助手 #${idx}`,
        businessSignal: `已驗證月收入 $${idx * 3}k MRR`,
        indieTakeaway: `切入垂直自動化場景並採用訂閱收費模式 #${idx}`,
        metricsBadge: idx % 2 === 0 ? `$${idx * 3}k MRR` : `▲ ${idx * 80} PH`,
        tags: ["AI Agent", "Micro-SaaS"],
      },
      ja: {
        title: `個人開発 AI 自動化ツール ${idx}`,
        whatItIs: `個人開発者向けの自動化 SaaS ツール #${idx}`,
        businessSignal: `検証済み月次収益 $${idx * 3}k MRR`,
        indieTakeaway: `特化型ワークフローに集中 #${idx}`,
        metricsBadge: idx % 2 === 0 ? `$${idx * 3}k MRR` : `▲ ${idx * 80} PH`,
        tags: ["AI Agent", "Micro-SaaS"],
      },
    },
    score: 8.1 + idx * 0.1,
    isTopPick: idx === 1,
    sourcePlatform: idx % 2 === 0 ? "trustmrr" : "producthunt",
    sourceSublabel: idx % 2 === 0 ? "TrustMRR Verified" : "Product Hunt #1",
    sourceUrl: `https://example.com/signals/${idx}`,
    publishedAt: "2026-12-14T00:00:00.000Z",
    createdAt: "2026-12-14T00:00:00.000Z",
  };
}

describe("Local dev stability (Plan A) & remote-to-local D1 mirror sync (Plan B)", () => {
  it("1. pre-optimizes dev/SSR Preact & Hono deps, watches build-snapshot, and keeps trailingSlash: never in astro.config.mjs", () => {
    const astroConfig = readFileSync(
      resolve(process.cwd(), "astro.config.mjs"),
      "utf8"
    );
    for (const dep of [
      "preact/jsx-dev-runtime",
      "preact/devtools",
      "preact/debug",
      "@astrojs/preact/client-dev.js",
      "@astrojs/cloudflare/entrypoints/server",
      "hono",
      "clsx",
    ]) {
      assert.ok(
        astroConfig.includes(`"${dep}"`),
        `astro.config.mjs must pre-optimize ${dep} to prevent mid-request workerd reload crashes`
      );
    }
    assert.ok(astroConfig.includes('trailingSlash: "never"'));
    assert.ok(astroConfig.includes("this.addWatchFile("));
    assert.ok(astroConfig.includes("invalidateModule("));

    const wranglerConfig = readFileSync(
      resolve(process.cwd(), "wrangler.jsonc"),
      "utf8"
    );
    const compatMatch = wranglerConfig.match(
      /"compatibility_date"\s*:\s*"(\d{4}-\d{2}-\d{2})"/
    );
    assert.ok(compatMatch, "wrangler.jsonc must declare compatibility_date");
    assert.ok(
      compatMatch[1]! <= "2026-11-23",
      `compatibility_date (${compatMatch[1]}) should not exceed installed workerd support`
    );

    const baseLayout = readFileSync(
      resolve(process.cwd(), "src/layouts/BaseLayout.astro"),
      "utf8"
    );
    assert.ok(
      baseLayout.includes("const isDev") &&
        baseLayout.includes("isDev ? undefined : resolveEnvString"),
      "BaseLayout.astro should skip production analytics beacons during astro dev"
    );
  });

  it("2. isolates dev-only Vite ping, trailing-slash redirect, and HMR WebSocket CSP from production behavior", async () => {
    const devCsp = DEV_SECURITY_HEADERS["Content-Security-Policy"] ?? "";
    const prodCsp = PROD_SECURITY_HEADERS["Content-Security-Policy"] ?? "";
    assert.ok(devCsp.includes("ws://localhost:*"));
    assert.ok(devCsp.includes("ws://127.0.0.1:*"));
    assert.equal(
      prodCsp.includes("ws://"),
      false,
      "Production CSP must not allow ws:// schemes"
    );
    assert.equal(
      prodCsp.includes("localhost"),
      false,
      "Production CSP must not mention localhost"
    );

    const fallbackHits: string[] = [];
    const devGateway = createRadarWorkerGateway({
      isDev: true,
      fallbackFetch: (req) => {
        fallbackHits.push(new URL(req.url).pathname);
        return new Response("dev-ok", { status: 200 });
      },
    });
    const prodGateway = createRadarWorkerGateway({
      isDev: false,
      fallbackFetch: () => new Response("should-not-hit", { status: 200 }),
    });

    // Dev allows `/__vite_ping` pass-through; prod fast-rejects with 404
    const devPing = await devGateway.fetch(
      new Request("http://localhost:4321/__vite_ping")
    );
    assert.equal(devPing.status, 200);
    assert.ok(fallbackHits.includes("/__vite_ping"));

    const prodPing = await prodGateway.fetch(
      new Request("https://radar.aibuildon.com/__vite_ping")
    );
    assert.equal(prodPing.status, 404);

    // Dev redirects trailing slash `/zh/` -> `/zh` (307)
    const devTrailing = await devGateway.fetch(
      new Request("http://localhost:4321/zh/?tab=revenue")
    );
    assert.equal(devTrailing.status, 307);
    assert.equal(devTrailing.headers.get("location"), "/zh?tab=revenue");
  });

  it("3. mirrors public remote D1 tables via keyset pagination, rebuilds rowid-aligned FTS5 & snapshot locally, and never touches PII", async () => {
    const remote = createInMemoryD1Executor();
    const local = createInMemoryD1Executor();

    try {
      // Seed 5 signals + metadata + PII rows on remote
      const remoteRecords = [1, 2, 3, 4, 5].map(makeSampleRecord);
      await executeGroupedStatementsInBatches(
        remote.executor,
        remoteRecords.map((rec) => buildSignalUpsertStatements(rec, "id"))
      );
      await remote.executor.batch([
        {
          sql: `INSERT INTO daily_stats (
                  date_key, scanned_count, selected_count, estimated_read_minutes,
                  summary_note, summary_translations_json, updated_at, static_deployed_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
          params: [
            "2026-12-14",
            2227,
            60,
            5,
            "12月14日精选摘要",
            JSON.stringify({ en: "Dec 14 curated summary" }),
            "2026-12-14T01:00:00.000Z",
            "2026-12-14T01:05:00.000Z",
          ],
        },
        {
          sql: `INSERT INTO daily_stats (
                  date_key, scanned_count, selected_count, estimated_read_minutes,
                  summary_note, summary_translations_json, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
          params: [
            "2026-12-13",
            1980,
            58,
            5,
            "12月13日精选摘要",
            JSON.stringify({ en: "Dec 13 curated summary" }),
            "2026-12-13T01:00:00.000Z",
          ],
        },
        ...buildHubStatsRefreshStatements("2026-12-14T01:00:00.000Z"),
      ]);
      await refreshCorpusRuntimeSnapshot(remote.executor, {
        nowIso: "2026-12-14T01:00:00.000Z",
      });

      // Seed sensitive PII on remote (must NEVER be mirrored)
      remote.db
        .prepare(
          `INSERT INTO newsletter_subscribers (id, email, locale, status, unsubscribe_token)
           VALUES ('sub_remote_pii', 'prod-secret@example.com', 'en', 'active', 'tok_prod_secret')`
        )
        .run();
      remote.db
        .prepare(
          `INSERT INTO user_feedback (id, type, message, contact, page_path, locale)
           VALUES ('fb_remote_pii', 'bug', 'prod private feedback', 'ceo@example.com', '/en', 'en')`
        )
        .run();

      // Seed stale signal + colliding source_url + local dev PII rows on local
      const staleRecord: D1SignalWriteRecord = {
        ...makeSampleRecord(1),
        id: "sig-stale9999999",
        dateKey: "2026-12-10",
        sourceUrl: "https://example.com/signals/1", // collides with remote sig-sync00000001
      };
      await executeGroupedStatementsInBatches(local.executor, [
        buildSignalUpsertStatements(staleRecord, "id"),
      ]);
      local.db
        .prepare(
          `INSERT INTO newsletter_subscribers (id, email, locale, status, unsubscribe_token)
           VALUES ('sub_local_dev', 'dev-local@example.com', 'zh', 'active', 'tok_local_dev')`
        )
        .run();
      local.db
        .prepare(
          `INSERT INTO user_feedback (id, type, message, contact, page_path, locale)
           VALUES ('fb_local_dev', 'suggestion', 'local test feedback', 'me@localhost', '/zh', 'zh')`
        )
        .run();

      // Mirror remote -> local with small pageSize (2) to exercise multi-page PK cursor pagination
      const summary = await syncRemoteD1ToLocalSqlite({
        remoteD1: remote.executor,
        localDb: local.db,
        pageSize: 2,
      });

      assert.equal(summary.dailyStatsCount, 2);
      assert.equal(summary.signalItemsCount, 5);
      assert.equal(summary.signalTopicsCount, 10);
      assert.equal(summary.signalFtsCount, 5);
      assert.equal(summary.removedStaleSignals, 1);
      assert.equal(summary.latestDateKey, "2026-12-14");

      // PII isolation verified: remote PII NOT copied, local dev PII preserved
      const localSubs = local.db
        .prepare("SELECT email FROM newsletter_subscribers ORDER BY email")
        .all() as Array<{ email: string }>;
      assert.deepEqual(
        localSubs.map((r) => r.email),
        ["dev-local@example.com"]
      );
      const localFeedback = local.db
        .prepare("SELECT id FROM user_feedback ORDER BY id")
        .all() as Array<{ id: string }>;
      assert.deepEqual(
        localFeedback.map((r) => r.id),
        ["fb_local_dev"]
      );

      // Rebuilt local FTS5 supports both English and CJK bigram search via rowid join
      const localExec = createSqliteD1Executor(local.db);
      const zhSearch = await searchSignalsCorpus(
        { query: "独立开发", locale: "zh", limit: 10 },
        { d1: localExec }
      );
      assert.equal(zhSearch.items.length, 5);

      const enSearch = await searchSignalsCorpus(
        { query: "Cursor", locale: "en", limit: 10 },
        { d1: localExec }
      );
      assert.equal(enSearch.items.length, 5);

      // Generating build snapshot from local SQLite requires 0 extra remote queries
      const snapshot = await pullSnapshotFromD1(localExec);
      assert.ok(snapshot);
      assert.equal(snapshot.storageMode, "d1");
      assert.equal(snapshot.activeDate, "2026-12-14");
      assert.deepEqual(snapshot.availableDates, ["2026-12-14", "2026-12-13"]);
      assert.equal(Object.keys(snapshot.signalsById).length, 5);
    } finally {
      remote.db.close();
      local.db.close();
    }
  });

  it("4. aborts safely without wiping local SQLite when remote returns empty datasets", async () => {
    const emptyRemote = createInMemoryD1Executor();
    const local = createInMemoryD1Executor();
    try {
      await executeGroupedStatementsInBatches(local.executor, [
        buildSignalUpsertStatements(makeSampleRecord(1), "id"),
      ]);

      await assert.rejects(
        () =>
          syncRemoteD1ToLocalSqlite({
            remoteD1: emptyRemote.executor,
            localDb: local.db,
          }),
        /aborting to avoid wiping local SQLite/i
      );

      const countRow = local.db
        .prepare("SELECT COUNT(*) AS cnt FROM signal_items")
        .get() as { cnt: number };
      assert.equal(countRow.cnt, 1);
    } finally {
      emptyRemote.db.close();
      local.db.close();
    }
  });

  it("5. incremental mode pulls only MAX(date_key) - 3d window, preserves older local rowids & FTS5, and falls back to full when empty", async () => {
    assert.equal(subtractUtcDaysFromDateKey("2026-12-14", 3), "2026-12-11");

    const remote = createInMemoryD1Executor();
    const local = createInMemoryD1Executor();

    try {
      // Seed 4 dates on remote: 2026-12-01 (old), 2026-12-11 (window edge), 2026-12-14 (local max), 2026-12-15 (new)
      const oldRec: D1SignalWriteRecord = {
        ...makeSampleRecord(1),
        id: "sig-old00000001",
        dateKey: "2026-12-01",
        sourceUrl: "https://example.com/old-1",
      };
      const edgeRec: D1SignalWriteRecord = {
        ...makeSampleRecord(2),
        id: "sig-edge0000002",
        dateKey: "2026-12-11",
        sourceUrl: "https://example.com/edge-2",
        titleZh: "边界日期更新后标题",
      };
      const day14Rec: D1SignalWriteRecord = {
        ...makeSampleRecord(3),
        id: "sig-day14000003",
        dateKey: "2026-12-14",
        sourceUrl: "https://example.com/day14-3",
        score: 9.1,
      };
      const newDay15Rec: D1SignalWriteRecord = {
        ...makeSampleRecord(4),
        id: "sig-new15000004",
        dateKey: "2026-12-15",
        sourceUrl: "https://example.com/new15-4",
        titleZh: "全新增量抓取信号",
      };

      await executeGroupedStatementsInBatches(remote.executor, [
        buildSignalUpsertStatements(oldRec, "id"),
        buildSignalUpsertStatements(edgeRec, "id"),
        buildSignalUpsertStatements(day14Rec, "id"),
        buildSignalUpsertStatements(newDay15Rec, "id"),
      ]);
      await remote.executor.batch([
        ...["2026-12-15", "2026-12-14", "2026-12-11", "2026-12-01"].map(
          (dateKey) => ({
            sql: `INSERT INTO daily_stats (
                    date_key, scanned_count, selected_count, estimated_read_minutes,
                    summary_note, summary_translations_json, updated_at
                  ) VALUES (?1, 100, 1, 5, 'summary', '{}', '2026-12-15T00:00:00.000Z')`,
            params: [dateKey],
          })
        ),
        ...buildHubStatsRefreshStatements("2026-12-15T00:00:00.000Z"),
      ]);
      await refreshCorpusRuntimeSnapshot(remote.executor, {
        nowIso: "2026-12-15T00:00:00.000Z",
      });

      // Empty local SQLite with incremental=true automatically falls back to full sync
      const emptyFallback = await syncRemoteD1ToLocalSqlite({
        remoteD1: remote.executor,
        localDb: local.db,
        incremental: true,
      });
      assert.equal(emptyFallback.syncMode, "full");
      assert.equal(emptyFallback.signalItemsCount, 4);

      // Now simulate local state at 2026-12-14 (delete day15, add stale row inside window, record old rowid)
      local.db
        .prepare(
          "DELETE FROM signal_fts WHERE rowid = (SELECT rowid FROM signal_items WHERE id = 'sig-new15000004')"
        )
        .run();
      local.db
        .prepare("DELETE FROM signal_topics WHERE signal_id = 'sig-new15000004'")
        .run();
      local.db
        .prepare("DELETE FROM signal_items WHERE id = 'sig-new15000004'")
        .run();

      const staleWindowRec: D1SignalWriteRecord = {
        ...makeSampleRecord(5),
        id: "sig-stalewin005",
        dateKey: "2026-12-13",
        sourceUrl: "https://example.com/stale-in-window",
      };
      await executeGroupedStatementsInBatches(local.executor, [
        buildSignalUpsertStatements(staleWindowRec, "id"),
      ]);
      local.db
        .prepare(
          "UPDATE signal_items SET title_zh = '旧版本边界标题' WHERE id = 'sig-edge0000002'"
        )
        .run();

      const oldRowidBefore = (
        local.db
          .prepare("SELECT rowid FROM signal_items WHERE id = 'sig-old00000001'")
          .get() as { rowid: number }
      ).rowid;

      // Track queried signal_items SQL on remote to confirm 2026-12-01 is NEVER fetched!
      const queriedDates: string[] = [];
      const trackedRemote = {
        ...remote.executor,
        async batch<T = Record<string, unknown>>(
          stmts: Parameters<typeof remote.executor.batch>[0]
        ) {
          for (const s of stmts) {
            if (s.sql.includes("FROM signal_items") && s.params?.[0]) {
              queriedDates.push(String(s.params[0]));
            }
          }
          return remote.executor.batch<T>(stmts);
        },
      };

      const incSummary = await syncRemoteD1ToLocalSqlite({
        remoteD1: trackedRemote,
        localDb: local.db,
        incremental: true,
        lookbackDays: 3,
      });

      assert.equal(incSummary.syncMode, "incremental");
      assert.equal(incSummary.incrementalCutoffDate, "2026-12-11");
      assert.equal(
        queriedDates.includes("2026-12-01"),
        false,
        "incremental sync must NOT pull dates older than MAX(date_key) - 3d"
      );
      assert.equal(incSummary.fetchedRemoteSignalsCount, 3);
      assert.equal(incSummary.signalItemsCount, 4);
      assert.equal(incSummary.signalFtsCount, 4);
      assert.equal(incSummary.removedStaleSignals, 1);

      // Older record outside 3d window kept exact same rowid
      const oldRowidAfter = (
        local.db
          .prepare("SELECT rowid FROM signal_items WHERE id = 'sig-old00000001'")
          .get() as { rowid: number }
      ).rowid;
      assert.equal(oldRowidAfter, oldRowidBefore);

      // Updated & newly inserted records inside window are searchable via FTS5
      const localExec = createSqliteD1Executor(local.db);
      const incSearch = await searchSignalsCorpus(
        { query: "增量抓取", locale: "zh", limit: 10 },
        { d1: localExec }
      );
      assert.equal(incSearch.items.length, 1);
      assert.equal(incSearch.items[0]!.id, "sig-new15000004");
    } finally {
      remote.db.close();
      local.db.close();
    }
  });

  it("6. dev Turnstile adaptation unblocks localhost dev testing without ever weakening production validation", async () => {
    const prodEnv = {
      TURNSTILE_SECRET_KEY: "ts_prod_secret",
      TURNSTILE_EXPECTED_HOSTNAMES: "radar.aibuildon.com",
    };

    // 6a. Local DEV + localhost bypasses prod hostname lock when no token is issued
    const devBypass = await verifyOptionalTurnstileToken({
      payload: {},
      headers: new Headers(),
      expectedAction: "newsletter_subscribe",
      env: prodEnv,
      requestUrl: "http://localhost:4321/api/newsletter/subscribe",
      isDev: true,
    });
    assert.deepEqual(devBypass, { ok: true, skipped: true });

    // 6b. Local DEV + localhost accepts Cloudflare test/localhost hostname returned by siteverify
    const devVerified = await verifyOptionalTurnstileToken({
      payload: { turnstileToken: "dev-dummy-token" },
      headers: new Headers(),
      expectedAction: "product_submit",
      env: prodEnv,
      requestUrl: "http://127.0.0.1:4321/api/submissions",
      isDev: true,
      fetchImpl: async () =>
        jsonResponse({
          success: true,
          action: "product_submit",
          hostname: "localhost",
        }),
    });
    assert.deepEqual(devVerified, { ok: true, skipped: false });

    // 6c. Production (`isDev: false`) NEVER weakens validation even if requestUrl is localhost!
    const prodLocalhostMissing = await verifyOptionalTurnstileToken({
      payload: {},
      headers: new Headers(),
      expectedAction: "newsletter_subscribe",
      env: prodEnv,
      requestUrl: "http://localhost:4321/api/newsletter/subscribe",
      isDev: false,
    });
    assert.deepEqual(prodLocalhostMissing, {
      ok: false,
      code: "TURNSTILE_REQUIRED",
      status: 403,
    });

    const prodLocalhostSpoofedHost = await verifyOptionalTurnstileToken({
      payload: { turnstileToken: "some-token" },
      headers: new Headers(),
      expectedAction: "product_submit",
      env: prodEnv,
      requestUrl: "http://localhost:4321/api/submissions",
      isDev: false,
      fetchImpl: async () =>
        jsonResponse({
          success: true,
          action: "product_submit",
          hostname: "localhost",
        }),
    });
    assert.deepEqual(prodLocalhostSpoofedHost, {
      ok: false,
      code: "TURNSTILE_FAILED",
      status: 403,
    });
  });
});
