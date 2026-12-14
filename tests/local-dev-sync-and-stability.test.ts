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
import { createRadarWorkerGateway } from "../src/worker/gateway";
import { pullSnapshotFromD1 } from "../scripts/pull-d1-build-snapshot";
import { syncRemoteD1ToLocalSqlite } from "../scripts/sync-local-d1-from-remote";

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
});
