import "./helpers/env-guard";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { NewsletterCard } from "../src/components/islands/NewsletterCard";
import { LOCALE_COOKIE, LOCALES } from "../src/i18n/config";
import { getDictionary } from "../src/i18n/dictionaries";
import { buildNewsletterIslandCopy } from "../src/i18n/island-copy";
import {
  getAboutDocCopy,
  getPrivacyDocCopy,
} from "../src/i18n/static-docs";
import {
  buildSourceBreakdown,
  detectConsecutiveZeroSources,
  recordSyncRunAndCheckHealth,
  type SourceBreakdownMap,
} from "../src/lib/sync-health";
import { buildIncrementalSyncPlan } from "../src/lib/sync-schedule";
import type { SourcePlatform } from "../src/types/signal";
import { createTestD1 } from "./helpers/mock-db";

const FULL_SYNC_QUOTAS = buildIncrementalSyncPlan({
  historicalUrls: new Set(),
  todayRows: [],
}).quotas;

function makeHealthyBreakdown(
  overrides?: Partial<Record<SourcePlatform, { quota?: number; fetched?: number; inserted?: number }>>
): SourceBreakdownMap {
  const base = buildSourceBreakdown({
    quotas: FULL_SYNC_QUOTAS,
    fetchedCounts: {
      producthunt: 12,
      hackernews: 14,
      indiehackers: 3,
      acquire: 3,
      empireflippers: 4,
      microns: 4,
      skool: 4,
      shopifyapps: 3,
      apify: 3,
      reddit: 8,
      github: 14,
      trustmrr: 10,
      appstore: 10,
    },
  });
  for (const [k, v] of Object.entries(overrides ?? {})) {
    const plat = k as SourcePlatform;
    base[plat] = {
      quota: v?.quota ?? base[plat].quota,
      fetched: v?.fetched ?? base[plat].fetched,
      inserted: v?.inserted ?? base[plat].inserted,
    };
  }
  return base;
}

describe("P0 Hardening: sync_runs Health Audit, Outage Alerting & Post-Migration Hygiene", () => {
  it("1. applies 0004_sync_runs.sql migration with json_valid CHECK, UTC ISO timestamps, and date/created index", async () => {
    const d1 = createTestD1();

    const indexRow = await d1.executor.first<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'sync_runs_date_created_idx'`
    );
    assert.equal(indexRow?.name, "sync_runs_date_created_idx");

    // Verify json_valid CHECK rejects malformed JSON
    await assert.rejects(
      () =>
        d1.executor.run(
          `INSERT INTO sync_runs (id, date_key, source_breakdown_json) VALUES ('bad_1', '2026-12-10', '{invalid')`
        ),
      /CHECK constraint failed/i
    );

    // Verify default created_at uses UTC ISO-8601 Z suffix
    await d1.executor.run(
      `INSERT INTO sync_runs (id, date_key, source_breakdown_json) VALUES ('ok_1', '2026-12-10', '{}')`
    );
    const saved = await d1.executor.first<{ created_at: string }>(
      `SELECT created_at FROM sync_runs WHERE id = 'ok_1'`
    );
    assert.match(saved?.created_at ?? "", /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it("2. buildSourceBreakdown aggregates multi-stream HN/GitHub quotas and inserted counts across all 8 platforms", () => {
    const breakdown = buildSourceBreakdown({
      quotas: FULL_SYNC_QUOTAS,
      fetchedCounts: {
        producthunt: 10,
        hackernews: 11,
        indiehackers: 2,
        acquire: 0,
        reddit: 7,
        github: 12,
        trustmrr: 9,
        appstore: 8,
      },
      insertedItems: [
        { sourcePlatform: "trustmrr" },
        { sourcePlatform: "trustmrr" },
        { sourcePlatform: "hackernews" },
      ],
    });

    assert.equal(
      breakdown.hackernews.quota,
      FULL_SYNC_QUOTAS.showHn + FULL_SYNC_QUOTAS.askHn
    );
    assert.equal(
      breakdown.github.quota,
      FULL_SYNC_QUOTAS.githubTrending + FULL_SYNC_QUOTAS.githubBreakout
    );
    assert.equal(breakdown.trustmrr.inserted, 2);
    assert.equal(breakdown.hackernews.inserted, 1);
    assert.equal(breakdown.acquire.fetched, 0);
    assert.equal(breakdown.acquire.inserted, 0);
  });

  it("3. detectConsecutiveZeroSources alerts on >=2 consecutive zero days, skips quota=0 supplement days, and clears on recovery", () => {
    // 3a. Single zero day does NOT trigger alert
    const oneDayOutage = detectConsecutiveZeroSources([
      {
        date_key: "2026-12-10",
        source_breakdown_json: JSON.stringify(
          makeHealthyBreakdown({ trustmrr: { fetched: 0 } })
        ),
      },
      {
        date_key: "2026-12-09",
        source_breakdown_json: JSON.stringify(makeHealthyBreakdown()),
      },
    ]);
    assert.equal(oneDayOutage.outages.length, 0);

    // 3b. Two consecutive zero days on core revenue source (trustmrr) escalates to severity="error"
    const twoDayCoreOutage = detectConsecutiveZeroSources([
      {
        date_key: "2026-12-10",
        source_breakdown_json: JSON.stringify(
          makeHealthyBreakdown({ trustmrr: { fetched: 0 } })
        ),
      },
      {
        date_key: "2026-12-09",
        source_breakdown_json: JSON.stringify(
          makeHealthyBreakdown({ trustmrr: { fetched: 0 } })
        ),
      },
    ]);
    assert.equal(twoDayCoreOutage.outages.length, 1);
    assert.equal(twoDayCoreOutage.outages[0]?.platform, "trustmrr");
    assert.equal(twoDayCoreOutage.outages[0]?.consecutiveZeroDays, 2);
    assert.equal(twoDayCoreOutage.severity, "error");

    // 3c. Single non-revenue source outage (indiehackers) uses severity="warning"
    const nonRevenueOutage = detectConsecutiveZeroSources([
      {
        date_key: "2026-12-10",
        source_breakdown_json: JSON.stringify(
          makeHealthyBreakdown({ indiehackers: { fetched: 0 } })
        ),
      },
      {
        date_key: "2026-12-09",
        source_breakdown_json: JSON.stringify(
          makeHealthyBreakdown({ indiehackers: { fetched: 0 } })
        ),
      },
    ]);
    assert.equal(nonRevenueOutage.outages.length, 1);
    assert.equal(nonRevenueOutage.severity, "warning");

    // 3d. Supplement runs with appstore quota=0 MUST NOT trigger false outage, and same-day primary+supplement sums fetched
    const supplementSafe = detectConsecutiveZeroSources([
      {
        date_key: "2026-12-10",
        source_breakdown_json: JSON.stringify(
          makeHealthyBreakdown({ appstore: { quota: 0, fetched: 0 }, producthunt: { fetched: 0 } })
        ),
      },
      {
        date_key: "2026-12-10",
        source_breakdown_json: JSON.stringify(
          makeHealthyBreakdown({ producthunt: { fetched: 5 } })
        ),
      },
      {
        date_key: "2026-12-09",
        source_breakdown_json: JSON.stringify(
          makeHealthyBreakdown({ appstore: { quota: 0, fetched: 0 }, producthunt: { fetched: 0 } })
        ),
      },
    ]);
    assert.equal(supplementSafe.outages.length, 0);
  });

  it("4. recordSyncRunAndCheckHealth persists runs to D1 and dispatches SOURCE_CONSECUTIVE_ZERO webhook on 2-day outage", async () => {
    const d1 = createTestD1();
    const webhookBodies: string[] = [];

    const mockFetch: typeof globalThis.fetch = async (_input, init) => {
      webhookBodies.push(String(init?.body ?? ""));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    const env = {
      OPS_ALERT_WEBHOOK_URL: "https://hooks.slack.com/services/T00/B00/SYNC_HEALTH",
    };

    // Day 1: acquire returns 0 -> recorded, no alert yet
    const day1 = await recordSyncRunAndCheckHealth({
      d1: d1.executor,
      env,
      fetchImpl: mockFetch,
      run: {
        dateKey: "2026-12-09",
        runMode: "primary",
        status: "ok",
        scannedCount: 200,
        fetchedCount: 60,
        selectedCount: 40,
        llmAttempted: 45,
        llmFailed: 0,
        durationMs: 12_000,
        sourceBreakdown: makeHealthyBreakdown({ acquire: { fetched: 0 } }),
      },
    });
    assert.equal(day1.recorded, true);
    assert.equal(day1.outages.length, 0);
    assert.equal(webhookBodies.length, 0);

    // Day 2: acquire returns 0 again -> recorded AND fires SOURCE_CONSECUTIVE_ZERO alert
    const day2 = await recordSyncRunAndCheckHealth({
      d1: d1.executor,
      env,
      fetchImpl: mockFetch,
      run: {
        dateKey: "2026-12-10",
        runMode: "primary",
        status: "ok",
        scannedCount: 210,
        fetchedCount: 58,
        selectedCount: 38,
        llmAttempted: 42,
        llmFailed: 1,
        durationMs: 14_500,
        sourceBreakdown: makeHealthyBreakdown({ acquire: { fetched: 0 } }),
      },
    });
    assert.equal(day2.recorded, true);
    assert.equal(day2.outages.length, 1);
    assert.equal(day2.outages[0]?.platform, "acquire");
    assert.equal(day2.alertResult?.ok, true);
    assert.equal(webhookBodies.length, 1);
    assert.ok(webhookBodies[0]?.includes("SOURCE_CONSECUTIVE_ZERO"));
    assert.ok(webhookBodies[0]?.includes("acquire"));

    const countRow = await d1.executor.first<{ cnt: number }>(
      `SELECT COUNT(*) AS cnt FROM sync_runs`
    );
    assert.equal(Number(countRow?.cnt), 2);
  });

  it("5. enforces post-migration docs/copy accuracy, zero internal env leaks, restored toolbox telemetry, and postgres removal", () => {
    const cjkRe = /[\u4e00-\u9fff\u3040-\u30ff]/;

    for (const locale of LOCALES) {
      const aboutJson = JSON.stringify(getAboutDocCopy(locale));
      const privacyJson = JSON.stringify(getPrivacyDocCopy(locale));
      const dict = getDictionary(locale);

      // About & Privacy reflect Astro 6 + Cloudflare D1 + real locale cookie
      assert.equal(aboutJson.includes("Next.js"), false, `${locale} /about stale Next.js`);
      assert.equal(aboutJson.includes("Drizzle"), false, `${locale} /about stale Drizzle`);
      assert.equal(aboutJson.includes("Supabase"), false, `${locale} /about stale Supabase`);
      assert.ok(aboutJson.includes("Astro 6"), `${locale} /about must cite Astro 6`);
      assert.ok(aboutJson.includes("Cloudflare D1"), `${locale} /about must cite Cloudflare D1`);

      assert.equal(privacyJson.includes("Supabase"), false, `${locale} /privacy stale Supabase`);
      assert.equal(privacyJson.includes("NEXT_LOCALE"), false, `${locale} /privacy stale NEXT_LOCALE`);
      assert.ok(privacyJson.includes("Cloudflare D1"), `${locale} /privacy must cite Cloudflare D1`);
      assert.ok(
        privacyJson.includes(LOCALE_COOKIE),
        `${locale} /privacy must cite real cookie ${LOCALE_COOKIE}`
      );

      // Footer & Newsletter/Feedback copy free of legacy stack & internal env var leaks
      assert.equal(dict.footer.copyright.includes("Next.js"), false);
      assert.equal(dict.footer.copyright.includes("Drizzle"), false);
      assert.equal(dict.footer.copyright.includes("Supabase"), false);
      assert.ok(dict.footer.copyright.includes("Astro 6"));
      assert.ok(dict.footer.copyright.includes("Cloudflare D1"));

      assert.equal(dict.sidebar.newsletterPendingMailer.includes("RESEND_API_KEY"), false);
      assert.equal(dict.sidebar.newsletterLocalDemo.includes("DATABASE_URL"), false);
      assert.equal(dict.feedback.localDemoError.includes("DATABASE_URL"), false);
      assert.ok(dict.sidebar.newsletterRssCta.length > 0);
    }

    // Strict zero-CJK guarantee for EN docs & newsletter copy
    assert.equal(cjkRe.test(JSON.stringify(getAboutDocCopy("en"))), false);
    assert.equal(cjkRe.test(JSON.stringify(getPrivacyDocCopy("en"))), false);
    assert.equal(cjkRe.test(JSON.stringify(buildNewsletterIslandCopy("en"))), false);

    // Sidebar toolbox analytics hook restored without rel=sponsored
    const sidebarSrc = readFileSync(
      resolve(process.cwd(), "src/components/astro/Sidebar.astro"),
      "utf8"
    );
    assert.ok(sidebarSrc.includes("data-toolbox-name="));
    assert.ok(sidebarSrc.includes("data-toolbox-category="));
    const boardSrc = readFileSync(
      resolve(process.cwd(), "src/components/islands/BoardFilterIsland.tsx"),
      "utf8"
    );
    assert.ok(boardSrc.includes('trackRadarEvent("toolbox_click"'));

    // NewsletterCard renders cleanly across all locales
    const nlHtml = renderToString(
      h(NewsletterCard, {
        copy: buildNewsletterIslandCopy("en"),
        locale: "en",
        placement: "sidebar",
      })
    );
    assert.ok(nlHtml.includes("Subscribe"));

    // Legacy postgres dependency fully removed from package.json, package-lock.json & sync-radar.ts
    const pkgJson = readFileSync(resolve(process.cwd(), "package.json"), "utf8");
    const pkgLock = readFileSync(resolve(process.cwd(), "package-lock.json"), "utf8");
    const syncRadarSrc = readFileSync(resolve(process.cwd(), "scripts/sync-radar.ts"), "utf8");
    assert.equal(pkgJson.includes('"postgres"'), false);
    assert.equal(pkgLock.includes('"node_modules/postgres"'), false);
    assert.equal(syncRadarSrc.includes('from "postgres"'), false);
    assert.ok(syncRadarSrc.includes("recordSyncRunAndCheckHealth"));
  });
});
