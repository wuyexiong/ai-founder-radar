import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import type {
  D1Executor,
  D1ScalarParam,
  D1StatementSpec,
} from "../src/db/d1";
import { createInMemoryD1Executor } from "../src/db/d1-cli";
import { collectWebDeployStaticPurgePaths } from "../src/lib/revalidate";
import { runPostDeployPublish } from "../scripts/post-deploy-publish";
import {
  installFetchMock,
  jsonResponse,
  resetOfflineTestGuard,
} from "./helpers/env-guard";

describe("Task 1 (P0): Auto-deploy web workflow & --web-only post-publish safety", () => {
  it("1. deploy-web.yml enforces path filters, radar-cron mutex, retry deploy, 0 scraping/LLM, and least-privilege secrets", () => {
    const yml = readFileSync(
      resolve(process.cwd(), ".github/workflows/deploy-web.yml"),
      "utf8"
    );
    const radarCronYml = readFileSync(
      resolve(process.cwd(), ".github/workflows/radar-cron.yml"),
      "utf8"
    );

    assert.ok(yml.includes("contents: read"), "least-privilege contents: read");
    assert.ok(
      yml.includes("group: daily-radar-sync") &&
        radarCronYml.includes("group: daily-radar-sync"),
      "shares repository-level concurrency lock with radar-cron.yml"
    );
    assert.ok(
      yml.includes("cancel-in-progress: false"),
      "must never cancel an in-flight production deploy"
    );
    assert.ok(yml.includes("workflow_dispatch:"), "manual dispatch enabled");

    for (const expectedPath of [
      '"src/**"',
      '"public/**"',
      '"astro.config.mjs"',
      '"wrangler.jsonc"',
      '"package.json"',
      '"package-lock.json"',
      '"migrations/**"',
    ]) {
      assert.ok(
        yml.includes(expectedPath),
        `deploy-web.yml must watch path ${expectedPath}`
      );
    }

    assert.ok(
      yml.includes(
        "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1"
      ),
      "pinned checkout SHA"
    );
    assert.ok(
      yml.includes(
        "actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1"
      ),
      "pinned setup-node SHA"
    );
    assert.ok(yml.includes("npm ci"));
    assert.ok(yml.includes("npm run typecheck"));
    assert.ok(yml.includes("npm test"));
    assert.ok(yml.includes("npm run sync:d1-snapshot"));
    assert.ok(yml.includes("npm run build"));
    assert.ok(
      yml.includes("wrangler deploy --config dist/server/wrangler.json")
    );
    assert.ok(yml.includes("for ATTEMPT in 1 2 3;"), "retry protection");
    assert.ok(
      yml.includes("radar:post-publish:web") || yml.includes("--web-only"),
      "calls --web-only cache purge"
    );

    // Strictly forbidden in web-only deploy workflow:
    for (const forbidden of [
      "DATABASE_URL",
      "RESEND_API_KEY",
      "RESEND_FROM_EMAIL",
      "GEMINI_API_KEY",
      "LLM_API_KEY",
      "REDDIT_CLIENT_ID",
      "JINA_API_KEY",
      "radar:sync",
      "mark-static-deployed.ts",
    ]) {
      assert.equal(
        yml.includes(forbidden),
        false,
        `deploy-web.yml must NOT reference ${forbidden}`
      );
    }
  });

  it("2. runPostDeployPublish({ webOnly: true }) purges static hot pages + dynamic archives with 0 Resend emails, 0 IndexNow pings, and 0 D1 writes", async () => {
    resetOfflineTestGuard();
    const { executor, db } = createInMemoryD1Executor();

    try {
      // Seed daily_stats + an active subscriber + an expired pending subscriber (>14d old)
      await executor.batch([
        {
          sql: `INSERT INTO daily_stats (
                  date_key, scanned_count, selected_count, estimated_read_minutes,
                  summary_note, summary_translations_json, updated_at, static_deployed_at
                ) VALUES (?1, 100, 12, 5, 'summary', '{}', '2026-12-14T00:00:00.000Z', '2026-12-14T00:05:00.000Z')`,
          params: ["2026-12-14"],
        },
        {
          sql: `INSERT INTO daily_stats (
                  date_key, scanned_count, selected_count, estimated_read_minutes,
                  summary_note, summary_translations_json, updated_at, static_deployed_at
                ) VALUES (?1, 90, 11, 5, 'prev', '{}', '2026-12-13T00:00:00.000Z', '2026-12-13T00:05:00.000Z')`,
          params: ["2026-12-13"],
        },
        {
          sql: `INSERT INTO newsletter_subscribers (
                  id, email, locale, status, unsubscribe_token, created_at, updated_at
                ) VALUES ('sub_active_1', 'founder@example.com', 'en', 'active', 'tok_a', '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z')`,
        },
        {
          sql: `INSERT INTO newsletter_subscribers (
                  id, email, locale, status, unsubscribe_token, created_at, updated_at
                ) VALUES ('sub_pending_old', 'pending@example.com', 'zh', 'pending', 'tok_p', '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z')`,
        },
      ]);

      // Wrap D1 executor to fail loudly if ANY write query runs during --web-only
      let d1WriteCalls = 0;
      const guardedD1: D1Executor = {
        ...executor,
        async run(sql: string, params?: readonly D1ScalarParam[]) {
          d1WriteCalls += 1;
          return executor.run(sql, params);
        },
        async batch<T = Record<string, unknown>>(
          statements: readonly D1StatementSpec[]
        ) {
          d1WriteCalls += 1;
          return executor.batch<T>(statements);
        },
      };

      const purgedUrls: string[] = [];
      let revalidateBody: Record<string, unknown> | null = null;
      let resendCalls = 0;
      let indexNowCalls = 0;

      const fetchMock = installFetchMock((url, _init, call) => {
        if (url.includes("api.cloudflare.com") && url.includes("/purge_cache")) {
          const body = JSON.parse(call.bodyText || "{}") as { files?: string[] };
          purgedUrls.push(...(body.files ?? []));
          return jsonResponse({ success: true });
        }
        if (url.endsWith("/api/revalidate")) {
          revalidateBody = JSON.parse(call.bodyText || "{}") as Record<
            string,
            unknown
          >;
          return jsonResponse({ ok: true, edgeCachePurged: 8 });
        }
        if (url.includes("api.resend.com")) {
          resendCalls += 1;
          return jsonResponse({ id: "should-not-run" });
        }
        if (url.includes("indexnow.org")) {
          indexNowCalls += 1;
          return jsonResponse({ ok: true });
        }
        throw new Error(`Unexpected URL in --web-only mode: ${url}`);
      });

      try {
        const summary = await runPostDeployPublish({
          webOnly: true,
          siteUrl: "https://radar.aibuildon.com",
          zoneId: "9362832a87915c51051ce6d7ac8bc992",
          d1: guardedD1,
          env: {
            CF_CACHE_PURGE_TOKEN: "test-purge-token",
            REVALIDATE_SECRET: "test-reval-secret",
            RESEND_API_KEY: "re_should_never_be_called",
          },
          fetchImpl: globalThis.fetch,
          sleep: async () => {},
          logger: () => {},
        });

        assert.equal(summary.mode, "web-only");
        assert.equal(summary.activeDate, "2026-12-14");
        assert.equal(summary.previousDateKey, "2026-12-13");
        assert.equal(summary.zonePurge.attempted, true);
        assert.equal(summary.zonePurge.ok, true);
        assert.equal(summary.revalidateAttempted, true);
        assert.equal(summary.revalidateOk, true);
        assert.equal(summary.indexNowAttempted, false);
        assert.equal(summary.digestAttempted, false);
        assert.equal(summary.pendingCleanupAttempted, false);

        assert.equal(resendCalls, 0, "must NEVER send Resend emails in --web-only");
        assert.equal(indexNowCalls, 0, "must NEVER ping IndexNow in --web-only");
        assert.equal(d1WriteCalls, 0, "must perform ZERO D1 writes in --web-only");

        // Verify both static hot pages and dynamic daily archives were purged
        const expectedStatic = collectWebDeployStaticPurgePaths();
        assert.ok(expectedStatic.includes("/en"));
        assert.ok(expectedStatic.includes("/en/about"));
        assert.ok(expectedStatic.includes("/ja/privacy"));
        assert.ok(purgedUrls.includes("https://radar.aibuildon.com/en"));
        assert.ok(purgedUrls.includes("https://radar.aibuildon.com/zh/about"));
        assert.ok(
          purgedUrls.includes("https://radar.aibuildon.com/en/daily/2026-12-14")
        );
        assert.ok(
          purgedUrls.includes("https://radar.aibuildon.com/ja/daily/2026-12-13")
        );
        assert.deepEqual(revalidateBody, {
          dateKey: "2026-12-14",
          previousDateKey: "2026-12-13",
        });

        // Verify expired pending subscriber and daily_stats remain completely untouched
        const subRows = db
          .prepare(
            "SELECT id, last_sent_date FROM newsletter_subscribers ORDER BY id"
          )
          .all() as Array<{ id: string; last_sent_date: string | null }>;
        assert.deepEqual(
          subRows.map((r) => ({ id: r.id, last_sent_date: r.last_sent_date })),
          [
            { id: "sub_active_1", last_sent_date: null },
            { id: "sub_pending_old", last_sent_date: null },
          ]
        );
      } finally {
        fetchMock.restore();
      }
    } finally {
      db.close();
    }
  });

  it("3. runPostDeployPublish full mode purges static hot pages/hubs alongside dynamic routes so s-maxage static HTML stays fresh", async () => {
    resetOfflineTestGuard();
    const { executor, db } = createInMemoryD1Executor();

    try {
      await executor.batch([
        {
          sql: `INSERT INTO daily_stats (
                  date_key, scanned_count, selected_count, estimated_read_minutes,
                  summary_note, summary_translations_json, updated_at, static_deployed_at
                ) VALUES (?1, 100, 12, 5, 'summary', '{}', '2026-12-15T00:00:00.000Z', '2026-12-15T00:05:00.000Z')`,
          params: ["2026-12-15"],
        },
        {
          sql: `INSERT INTO daily_stats (
                  date_key, scanned_count, selected_count, estimated_read_minutes,
                  summary_note, summary_translations_json, updated_at, static_deployed_at
                ) VALUES (?1, 90, 11, 5, 'prev', '{}', '2026-12-14T00:00:00.000Z', '2026-12-14T00:05:00.000Z')`,
          params: ["2026-12-14"],
        },
      ]);

      const purgedUrls: string[] = [];
      const fetchMock = installFetchMock((url, _init, call) => {
        if (url.includes("api.cloudflare.com") && url.includes("/purge_cache")) {
          const body = JSON.parse(call.bodyText || "{}") as { files?: string[] };
          purgedUrls.push(...(body.files ?? []));
          return jsonResponse({ success: true });
        }
        if (url.endsWith("/api/revalidate")) {
          return jsonResponse({ ok: true, edgeCachePurged: 8 });
        }
        if (url.includes("indexnow.org")) {
          return jsonResponse({ ok: true });
        }
        if (url === "https://radar.aibuildon.com/en") {
          return new Response(
            '<!doctype html><div data-active-date="2026-12-15"></div>',
            { status: 200, headers: { "Content-Type": "text/html" } }
          );
        }
        const dailyMatch = url.match(/\/daily\/(\d{4}-\d{2}-\d{2})$/);
        if (dailyMatch) {
          return new Response(
            `<!doctype html><div data-active-date="${dailyMatch[1]}"></div>`,
            { status: 200, headers: { "Content-Type": "text/html" } }
          );
        }
        return jsonResponse({ ok: true });
      });

      try {
        const summary = await runPostDeployPublish({
          webOnly: false,
          siteUrl: "https://radar.aibuildon.com",
          zoneId: "9362832a87915c51051ce6d7ac8bc992",
          d1: executor,
          env: {
            CF_CACHE_PURGE_TOKEN: "test-purge-token",
            REVALIDATE_SECRET: "test-reval-secret",
          },
          fetchImpl: globalThis.fetch,
          sleep: async () => {},
          logger: () => {},
        });

        assert.equal(summary.mode, "full");
        assert.equal(summary.zonePurge.attempted, true);
        assert.equal(summary.zonePurge.ok, true);
        assert.ok(
          purgedUrls.includes("https://radar.aibuildon.com/en"),
          "full publish must purge static /en homepage"
        );
        assert.ok(
          purgedUrls.includes("https://radar.aibuildon.com/zh-TW"),
          "full publish must purge static /zh-TW homepage"
        );
        assert.ok(
          purgedUrls.includes("https://radar.aibuildon.com/en/topic/ai-agents"),
          "full publish must purge static topic hubs"
        );
        assert.ok(
          purgedUrls.includes(
            `https://radar.aibuildon.com/en/daily/${summary.activeDate}`
          ),
          "full publish must purge dynamic daily archive"
        );
      } finally {
        fetchMock.restore();
      }
    } finally {
      db.close();
    }
  });
});
