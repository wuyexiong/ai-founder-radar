import "./helpers/env-guard";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import {
  BoardFilterIsland,
  buildDeferredBoardFilterCounts,
} from "../src/components/islands/BoardFilterIsland";
import {
  createBindingD1Executor,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  isReadOnlySql,
} from "../src/db/d1";
import { LOCALES } from "../src/i18n/config";
import { buildBoardIslandCopy } from "../src/i18n/island-copy";
import { getPrivacyDocCopy } from "../src/i18n/static-docs";
import { collectWebDeployStaticPurgePaths } from "../src/lib/revalidate";
import { mergeAstroServerEnvLayers } from "../src/lib/runtime-env";
import type { ClientSignalItem } from "../src/types/signal";

describe("Cloudflare Web Analytics env resolution & privacy disclosure", () => {
  it("ignores blank process.env and cfEnv values so .env.production tokens are preserved", () => {
    const merged = mergeAstroServerEnvLayers({
      processEnv: {
        NEXT_PUBLIC_CF_BEACON_TOKEN: "",
        NEXT_PUBLIC_POSTHOG_KEY: "   ",
        NEXT_PUBLIC_GA_ID: "G-FROMPROC1",
      },
      metaEnv: {
        NEXT_PUBLIC_CF_BEACON_TOKEN: "951b08b335184641b9dba9807271c5ce",
        NEXT_PUBLIC_POSTHOG_KEY: "phc_from_meta",
        NEXT_PUBLIC_GA_ID: "G-FROMMETA1",
      },
      cfEnv: {
        NEXT_PUBLIC_CF_BEACON_TOKEN: "",
        NEXT_PUBLIC_POSTHOG_KEY: "phc_from_cf",
      },
    });

    assert.equal(
      merged.NEXT_PUBLIC_CF_BEACON_TOKEN,
      "951b08b335184641b9dba9807271c5ce",
      "Blank process.env / cfEnv values must not shadow .env.production tokens"
    );
    assert.equal(
      merged.NEXT_PUBLIC_POSTHOG_KEY,
      "phc_from_cf",
      "Non-empty Cloudflare runtime env must take precedence over metaEnv"
    );
    assert.equal(
      merged.NEXT_PUBLIC_GA_ID,
      "G-FROMPROC1",
      "Non-empty process.env must override metaEnv when cfEnv is absent"
    );
  });

  it("discloses Cloudflare Web Analytics across all 4 locales without stale Vercel references", () => {
    for (const locale of LOCALES) {
      const privacyText = JSON.stringify(getPrivacyDocCopy(locale));
      assert.ok(
        privacyText.includes("Cloudflare Web Analytics"),
        `Locale ${locale} privacy copy must reference Cloudflare Web Analytics`
      );
      assert.equal(
        privacyText.includes("Vercel Web Analytics"),
        false,
        `Locale ${locale} privacy copy must not retain stale Vercel Web Analytics copy`
      );
    }
  });

  it("defers PostHog/GA/Clarity script loading past window.onload with lean PostHog options and offscreen rendering guards", () => {
    const baseLayout = readFileSync(
      resolve(process.cwd(), "src/layouts/BaseLayout.astro"),
      "utf8"
    );
    assert.ok(
      baseLayout.includes('window.addEventListener("load",schedule,{once:true})'),
      "BaseLayout.astro must defer third-party analytics script injection until after window load"
    );
    assert.ok(
      baseLayout.includes("requestIdleCallback(boot"),
      "BaseLayout.astro must schedule third-party analytics inside requestIdleCallback after load"
    );
    assert.ok(
      baseLayout.includes("autocapture:false") &&
        baseLayout.includes("disable_session_recording:true") &&
        baseLayout.includes("disable_surveys:true") &&
        baseLayout.includes("disable_external_dependency_loading:true"),
      "PostHog init must disable heavy autocapture/recording/survey/external bundles"
    );
    assert.equal(
      baseLayout.includes('<script\n            is:inline\n            async\n            src={`https://www.googletagmanager.com/gtag/js'),
      false,
      "GA4 script must not load eagerly before window.onload"
    );

    const globalCss = readFileSync(
      resolve(process.cwd(), "src/styles/global.css"),
      "utf8"
    );
    assert.ok(
      globalCss.includes(".cv-auto-card") &&
        globalCss.includes("content-visibility: auto"),
      "global.css must define .cv-auto-card with content-visibility: auto"
    );

    const headersTxt = readFileSync(
      resolve(process.cwd(), "public/_headers"),
      "utf8"
    );
    for (const locale of LOCALES) {
      assert.ok(
        headersTxt.includes(`\n/${locale}\n  Cache-Control: public, max-age=300, s-maxage=3600, stale-while-revalidate=86400`),
        `public/_headers must cache static /${locale} homepage`
      );
      assert.ok(
        headersTxt.includes(`\n/${locale}/*\n  Cache-Control: public, max-age=300, s-maxage=3600, stale-while-revalidate=86400`),
        `public/_headers must cache static /${locale}/* pages`
      );
    }
    const headerRuleCount = headersTxt
      .split("\n")
      .filter((line) => /^\s+\S/.test(line)).length;
    assert.ok(
      headerRuleCount <= 100,
      `public/_headers header lines (${headerRuleCount}) must stay within Cloudflare's 100-rule cap`
    );
  });

  it("routes read-only D1 queries/batches through first-unconstrained Sessions API when preferReadReplica is enabled and keeps writes on primary", async () => {
    assert.equal(isReadOnlySql("SELECT * FROM signal_items LIMIT 1"), true);
    assert.equal(isReadOnlySql("-- comment\n  WITH cte AS (SELECT 1) SELECT * FROM cte"), true);
    assert.equal(isReadOnlySql("INSERT INTO user_feedback VALUES (1)"), false);
    assert.equal(isReadOnlySql("UPDATE daily_stats SET updated_at = ?1"), false);
    assert.equal(isReadOnlySql("DELETE FROM signal_fts WHERE rowid = ?1"), false);
    assert.equal(isReadOnlySql("WITH cte AS (SELECT 1) DELETE FROM t"), false);

    const calls: string[] = [];
    const makeStmt = (tag: string, sql: string): D1PreparedStatementLike => ({
      bind() {
        return this;
      },
      async all<T>() {
        calls.push(`${tag}:all:${sql.slice(0, 12)}`);
        return { results: [] as T[], success: true };
      },
      async first<T>() {
        calls.push(`${tag}:first:${sql.slice(0, 12)}`);
        return null as T | null;
      },
      async run() {
        calls.push(`${tag}:run:${sql.slice(0, 12)}`);
        return { results: [], success: true };
      },
    });

    const mockBinding: D1DatabaseLike = {
      prepare: (sql) => makeStmt("primary", sql),
      async batch<T>(stmts: D1PreparedStatementLike[]) {
        calls.push(`primary:batch:${stmts.length}`);
        return stmts.map(() => ({ results: [] as T[], success: true }));
      },
      withSession(constraint?: string) {
        calls.push(`withSession:${constraint ?? ""}`);
        return {
          prepare: (sql) => makeStmt("replica", sql),
          async batch<T>(stmts: D1PreparedStatementLike[]) {
            calls.push(`replica:batch:${stmts.length}`);
            return stmts.map(() => ({ results: [] as T[], success: true }));
          },
        };
      },
    };

    const readExec = createBindingD1Executor(mockBinding, {
      preferReadReplica: true,
    });
    await readExec.query("SELECT 1");
    await readExec.first("SELECT 2");
    await readExec.batch([{ sql: "SELECT 3" }, { sql: "SELECT 4" }]);
    await readExec.run("INSERT INTO t VALUES (1)");
    await readExec.batch([{ sql: "SELECT 5" }, { sql: "UPDATE t SET a = 1" }]);

    assert.deepEqual(calls, [
      "withSession:first-unconstrained",
      "replica:all:SELECT 1",
      "replica:first:SELECT 2",
      "replica:batch:2",
      "primary:run:INSERT INTO ",
      "primary:batch:2",
    ]);

    calls.length = 0;
    const primaryExec = createBindingD1Executor(mockBinding);
    await primaryExec.query("SELECT 1");
    assert.deepEqual(calls, ["primary:all:SELECT 1"]);
  });

  it("lazy-loads Astro server entrypoint in worker/index.ts and renders slimmed homepage BoardFilterIsland with deferred static JSON sentinel", () => {
    const workerIdx = readFileSync(
      resolve(process.cwd(), "src/worker/index.ts"),
      "utf8"
    );
    assert.equal(
      workerIdx.includes('import astroServer from "@astrojs/cloudflare/entrypoints/server"'),
      false,
      "src/worker/index.ts must lazy-load @astrojs/cloudflare/entrypoints/server"
    );
    assert.ok(
      workerIdx.includes('import("@astrojs/cloudflare/entrypoints/server")'),
      "src/worker/index.ts must dynamically import Astro server entrypoint on cache miss"
    );

    const staticPurge = collectWebDeployStaticPurgePaths();
    for (const loc of LOCALES) {
      assert.ok(
        staticPurge.includes(`/${loc}/home-signals.json`),
        `collectWebDeployStaticPurgePaths must include /${loc}/home-signals.json`
      );
    }

    const sampleItem: ClientSignalItem = {
      id: "sig-defer-test-1",
      slug: "acme-saas-10k-mrr-sig-defer-test-1",
      dateKey: "2026-12-16",
      title: "Acme SaaS reaches $10k MRR",
      titleOrig: "Acme SaaS reaches $10k MRR",
      category: "revenue",
      whatItIs: "Automated invoicing SaaS for agencies.",
      businessSignal: "$10k MRR verified via Stripe.",
      indieTakeaway: "Target agencies with recurring retainer billing.",
      metricsBadge: "$10k MRR",
      metricType: "revenue",
      tags: ["#MicroSaaS"],
      topics: ["micro-saas"],
      score: 9.1,
      isTopPick: true,
      sourcePlatform: "trustmrr",
      sourceSublabel: "TrustMRR",
      sourceUrl: "https://trustmrr.com/startup/acme",
    };

    const html = renderToString(
      h(BoardFilterIsland, {
        locale: "en",
        activeDate: "2026-12-16",
        latestDate: "2026-12-16",
        items: [sampleItem],
        deferredItemsUrl: "/en/home-signals.json?d=2026-12-16",
        deferredRemainingCount: 45,
        initialTabCounts: {
          top: 35,
          all: 60,
          revenue: 18,
          launch: 20,
          pain_point: 12,
          ai_trend: 10,
        },
        copy: buildBoardIslandCopy("en"),
        siteUrl: "https://radar.aibuildon.com",
      })
    );
    assert.ok(html.includes(">35</span>"), "displays full Top Picks count before JSON loads");
    assert.ok(html.includes(">60</span>"), "displays full All count before JSON loads");
    assert.ok(
      html.includes("45"),
      "renders deferred remainder load button with remaining count"
    );
    assert.equal(
      /[\u3040-\u30ff\u4e00-\u9fff]/.test(html),
      false,
      "English BoardFilterIsland with deferred sentinel must contain zero CJK characters"
    );
  });

  it("preserves full-day Source and Angle counts in SSR before deferred home-signals.json loads", () => {
    const makeItem = (
      id: string,
      overrides: Partial<ClientSignalItem>
    ): ClientSignalItem => ({
      id,
      slug: `${id}-slug`,
      dateKey: "2026-12-20",
      title: `Signal ${id}`,
      titleOrig: `Signal ${id}`,
      category: "launch",
      whatItIs: "SaaS workflow automation.",
      businessSignal: "Subscription pricing.",
      indieTakeaway: "Ship narrow vertical MVP.",
      metricsBadge: "PH #1",
      metricType: "heat",
      tags: ["#MicroSaaS"],
      topics: ["micro-saas"],
      score: 8.8,
      isTopPick: true,
      sourcePlatform: "producthunt",
      sourceSublabel: "PH Top #1",
      sourceUrl: `https://example.com/${id}`,
      ...overrides,
    });

    const fullItems: ClientSignalItem[] = [
      // SSR initial slice (first 2 items: only Product Hunt & TrustMRR)
      makeItem("sig-ssr-1", {
        sourcePlatform: "producthunt",
        category: "launch",
        isTopPick: true,
        tags: ["#MicroSaaS"],
      }),
      makeItem("sig-ssr-2", {
        sourcePlatform: "trustmrr",
        category: "revenue",
        isTopPick: true,
        tags: ["#VerifiedMRR"],
      }),
      // Deferred remainder slice (contains additional Product Hunt + Hacker News + Reddit pain points + deferred Top Pick tag)
      makeItem("sig-def-3", {
        sourcePlatform: "producthunt",
        category: "launch",
        isTopPick: false,
        tags: ["#MicroSaaS"],
      }),
      makeItem("sig-def-4", {
        sourcePlatform: "hackernews",
        category: "ai_trend",
        isTopPick: true,
        tags: ["#OpenSourceAI"],
      }),
      makeItem("sig-def-5", {
        sourcePlatform: "hackernews",
        category: "launch",
        isTopPick: false,
        tags: ["#DevTools"],
      }),
      makeItem("sig-def-6", {
        sourcePlatform: "reddit",
        category: "pain_point",
        isTopPick: false,
        tags: ["#BuyerPain"],
      }),
    ];

    const counts = buildDeferredBoardFilterCounts(fullItems, "top");
    assert.deepEqual(counts.tabCounts, {
      top: 3,
      all: 6,
      revenue: 1,
      launch: 3,
      pain_point: 1,
      ai_trend: 1,
    });
    assert.equal(counts.platformCounts.producthunt?.all, 2);
    assert.equal(counts.platformCounts.hackernews?.all, 2);
    assert.equal(counts.platformCounts.reddit?.all, 1);
    assert.equal(counts.platformCounts.trustmrr?.all, 1);

    const ssrHtml = renderToString(
      h(BoardFilterIsland, {
        locale: "zh",
        activeDate: "2026-12-20",
        latestDate: "2026-12-20",
        items: fullItems.slice(0, 2),
        deferredItemsUrl: "/zh/home-signals.json?d=2026-12-20",
        deferredRemainingCount: 4,
        initialTabCounts: counts.tabCounts,
        initialPlatformCounts: counts.platformCounts,
        initialDefaultTagCounts: counts.defaultTagCounts,
        copy: buildBoardIslandCopy("zh"),
        siteUrl: "https://radar.aibuildon.com",
      })
    );

    // Deferred-only platforms (Hacker News & Reddit) and full counts must be present on initial SSR paint
    assert.ok(
      ssrHtml.includes("Hacker News") && ssrHtml.includes("Reddit"),
      "SSR source filter bar must include deferred-only platforms (Hacker News & Reddit)"
    );
    assert.ok(
      ssrHtml.includes("#OpenSourceAI"),
      "SSR angle tag bar must include tags from Top Picks beyond the initial 15-card slice"
    );
    assert.ok(
      ssrHtml.includes(">全部<span") && ssrHtml.includes(">6</span>"),
      "SSR '全部' source pill must show full-day 6 count rather than truncated 2"
    );
  });
});
