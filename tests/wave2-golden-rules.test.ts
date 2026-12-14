import "./helpers/env-guard";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { setD1ForTests } from "../src/db/d1";
import { LOCALES } from "../src/i18n/config";
import {
  buildFallbackSnapshotFromLocalDataset,
  clearBuildSnapshotMemoryCache,
  getSnapshotIndexableSignals,
  getSnapshotRecentFeedData,
  getSnapshotSitemapShardEntries,
  getSnapshotSitemapShards,
  setInjectedBuildSnapshot,
} from "../src/lib/build-snapshot";
import type { D1SignalWriteRecord } from "../src/lib/d1-write-helpers";
import { setEdgeCacheForTests } from "../src/lib/edge-cache";
import {
  buildLlmsFullTxt,
  buildLlmsTxt,
  buildRssFeedXml,
} from "../src/lib/feeds";
import { buildSafeFts5MatchQuery } from "../src/lib/fts";
import {
  MAX_DAILY_CONFIRM_EMAILS,
  resetSubscribeRateLimitForTests,
  sendDailyNewsletterDigests,
} from "../src/lib/newsletter";
import { buildHubJsonLd, buildRadarJsonLd } from "../src/lib/seo";
import {
  clearSignalsRepoMemoryCache,
  getRadarPayload,
  searchSignalsCorpus,
} from "../src/lib/signals-repo";
import {
  renderSitemapIndexXml,
  renderSitemapUrlsetXml,
} from "../src/lib/sitemaps";
import {
  CLOUDFLARE_PUBLISHER_CRON,
  WINDOWED_RECONCILE_CRON,
} from "../src/lib/sync-schedule";
import {
  installFetchMock,
  jsonResponse,
  resetOfflineTestGuard,
} from "./helpers/env-guard";
import { createTestD1, createTestWorkerHarness } from "./helpers/mock-db";

const CJK_RE =
  /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\uff00-\uffef]/;

function makeRecord(
  id: string,
  overrides: Partial<D1SignalWriteRecord> = {}
): D1SignalWriteRecord {
  const dateKey = overrides.dateKey ?? "2026-12-08";
  return {
    id,
    dateKey,
    titleZh: overrides.titleZh ?? `独立开发 SaaS 信号 ${id}`,
    titleOrig: overrides.titleOrig ?? `Indie SaaS Signal ${id}`,
    category: overrides.category ?? "revenue",
    whatItIs: overrides.whatItIs ?? "Automated Micro-SaaS workflow.",
    businessSignal: overrides.businessSignal ?? "$16k MRR verified.",
    indieTakeaway: overrides.indieTakeaway ?? "Ship lean B2B templates.",
    metricsBadge: overrides.metricsBadge ?? "$16k MRR",
    metricType: overrides.metricType ?? "revenue",
    tags: overrides.tags ?? ["#MicroSaaS", "#Stripe"],
    topics: overrides.topics ?? ["micro-saas", "stripe"],
    translations: overrides.translations ?? {
      en: {
        title: overrides.titleOrig ?? `Indie SaaS Signal ${id}`,
        whatItIs: overrides.whatItIs ?? "Automated Micro-SaaS workflow.",
        businessSignal: overrides.businessSignal ?? "$16k MRR verified.",
        indieTakeaway: overrides.indieTakeaway ?? "Ship lean B2B templates.",
        metricsBadge: overrides.metricsBadge ?? "$16k MRR",
        tags: [...(overrides.tags ?? ["#MicroSaaS", "#Stripe"])],
      },
    },
    score: overrides.score ?? 8.9,
    isTopPick: overrides.isTopPick ?? true,
    sourcePlatform: overrides.sourcePlatform ?? "trustmrr",
    sourceSublabel: overrides.sourceSublabel ?? "TrustMRR",
    sourceUrl:
      overrides.sourceUrl ?? `https://trustmrr.com/startup/wave2-${id}`,
    publishedAt: overrides.publishedAt ?? `${dateKey}T08:00:00Z`,
  };
}

describe("Wave 2 — Staticized Sitemaps/LLMs/RSS, D1 Indexes, Subscribe Batch & FTS5 Tuning", () => {
  beforeEach(() => {
    resetOfflineTestGuard();
    setD1ForTests(null);
    setEdgeCacheForTests(null);
    clearSignalsRepoMemoryCache();
    clearBuildSnapshotMemoryCache();
    resetSubscribeRateLimitForTests();
  });

  afterEach(() => {
    setD1ForTests(null);
    setEdgeCacheForTests(null);
    clearSignalsRepoMemoryCache();
    clearBuildSnapshotMemoryCache();
    resetSubscribeRateLimitForTests();
  });

  it("1. renders Sitemap shards, llms*.txt & 4-locale feed.xml purely from BuildSnapshotData with 0 D1 queries and zero EN CJK leaks", () => {
    const snap = buildFallbackSnapshotFromLocalDataset();
    setInjectedBuildSnapshot(snap);

    // Ensure 0 D1 calls even if D1 is configured and set to throw
    const throwingD1 = createTestD1({ throwOnQuery: true });
    setD1ForTests(throwingD1.executor);

    const siteUrl = "https://radar.aibuildon.com";
    const shards = getSnapshotSitemapShards();
    assert.ok(shards.some((s) => s.id === "core"));
    assert.ok(shards.some((s) => s.id === "hubs"));
    assert.ok(shards.some((s) => s.id === "daily"));
    assert.ok(shards.some((s) => s.id === "signals-0"));

    const indexXml = renderSitemapIndexXml(siteUrl, shards);
    assert.ok(indexXml.includes("<sitemapindex"));
    assert.ok(indexXml.includes(`${siteUrl}/sitemaps/signals-0.xml`));

    for (const shard of shards) {
      const entries = getSnapshotSitemapShardEntries(shard.id, siteUrl);
      assert.ok(entries && entries.length > 0, `Shard ${shard.id} must have entries`);
      const xml = renderSitemapUrlsetXml(entries);
      assert.ok(xml.includes("<urlset"));
    }

    for (const locale of LOCALES) {
      const feedData = getSnapshotRecentFeedData(locale, 35);
      assert.ok(feedData.items.length > 0);
      const llms = buildLlmsTxt({
        siteUrl,
        hubDirectory: feedData.hubDirectory,
        availableDates: feedData.availableDates,
        locale,
      });
      const llmsFull = buildLlmsFullTxt({
        siteUrl,
        latestDateKey: feedData.latestDateKey,
        overview: feedData.overview,
        items: feedData.items,
        hubDirectory: feedData.hubDirectory,
        locale,
      });
      const rss = buildRssFeedXml({
        siteUrl,
        locale,
        latestDateKey: feedData.latestDateKey,
        items: feedData.items,
      });
      assert.ok(llms.includes("AI Founder Radar"));
      assert.ok(llmsFull.includes(feedData.latestDateKey));
      assert.ok(rss.includes("<rss"));
      if (locale === "en") {
        assert.equal(CJK_RE.test(llms), false, "EN static llms.txt must have 0 CJK");
        assert.equal(CJK_RE.test(llmsFull), false, "EN static llms-full.txt must have 0 CJK");
        assert.equal(CJK_RE.test(rss), false, "EN static feed.xml must have 0 CJK");
      }
    }

    // Backward compatibility: older snapshot lacking `indexableSignals` / `recentSignalIds` still works
    const legacySnap = {
      ...snap,
      indexableSignals: undefined,
      recentSignalIds: undefined,
    };
    clearBuildSnapshotMemoryCache();
    setInjectedBuildSnapshot(legacySnap);
    assert.ok(getSnapshotIndexableSignals().length > 0);
    assert.ok(getSnapshotRecentFeedData("en", 10).items.length > 0);

    assert.equal(
      throwingD1.stats.queryCount + throwingD1.stats.batchCount,
      0,
      "Static snapshot feed/sitemap builders must execute 0 D1 queries"
    );

    // Verify public/_headers keeps /* security-only & sets explicit Content-Type on staticized XML/TXT/RSS
    const headersTxt = readFileSync(
      resolve(process.cwd(), "public/_headers"),
      "utf8"
    );
    const globalSection = headersTxt
      .split(/\n(?=\/)/)
      .find((s) => s.trimStart().startsWith("/*\n"));
    assert.ok(globalSection && !/cache-control/i.test(globalSection));
    for (const rule of [
      "/sitemap.xml",
      "/sitemaps/*",
      "/llms.txt",
      "/llms-full.txt",
      "/en/feed.xml",
      "/zh/feed.xml",
      "/zh-TW/feed.xml",
      "/ja/feed.xml",
    ]) {
      assert.ok(headersTxt.includes(rule), `public/_headers must include ${rule}`);
    }
    assert.ok(headersTxt.includes("application/rss+xml; charset=utf-8"));
  });

  it("2. applies 0003_wave2_indexes.sql: covering partial index on confirm_sent_at and drops 4 unused indexes", () => {
    const testD1 = createTestD1();

    const explain = (sql: string) =>
      (
        testD1.sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as Array<{
          detail: string;
        }>
      )
        .map((r) => r.detail)
        .join(" | ");

    const confirmPlan = explain(
      `SELECT 1 FROM newsletter_subscribers
       WHERE confirm_sent_at IS NOT NULL AND confirm_sent_at >= '2026-12-08T00:00:00Z'
       LIMIT 20`
    );
    assert.ok(
      confirmPlan.includes("COVERING INDEX newsletter_subscribers_confirm_sent_idx"),
      `Expected covering partial index, got: ${confirmPlan}`
    );
    assert.equal(confirmPlan.includes("SCAN newsletter_subscribers"), false);

    const ipSubPlan = explain(
      `SELECT 1 FROM newsletter_subscribers
       WHERE signup_ip_hash = 'hash123' AND updated_at >= '2026-12-08T00:00:00Z'
       LIMIT 6`
    );
    assert.ok(
      ipSubPlan.includes("COVERING INDEX newsletter_subscribers_ip_updated_idx"),
      `Expected covering IP index on subscribers, got: ${ipSubPlan}`
    );

    const ipFbPlan = explain(
      `SELECT 1 FROM user_feedback
       WHERE submitter_ip_hash = 'hash123' AND created_at >= '2026-12-08T00:00:00Z'
       LIMIT 5`
    );
    assert.ok(
      ipFbPlan.includes("COVERING INDEX user_feedback_ip_created_idx"),
      `Expected covering IP index on feedback, got: ${ipFbPlan}`
    );

    const remainingIndexes = new Set(
      (
        testD1.sqlite
          .prepare(`SELECT name FROM sqlite_master WHERE type = 'index'`)
          .all() as Array<{ name: string }>
      ).map((r) => r.name)
    );
    for (const dropped of [
      "hub_stats_kind_count_idx",
      "hub_stats_count_idx",
      "user_feedback_type_idx",
      "user_feedback_status_created_idx",
    ]) {
      assert.equal(
        remainingIndexes.has(dropped),
        false,
        `Unused write-amplifying index ${dropped} must be dropped`
      );
    }
  });

  it("3. collapses POST /api/newsletter/subscribe 3 serial D1 reads into 1 d1.batch RTT and respects daily confirm quota", async () => {
    const testD1 = createTestD1();
    setD1ForTests(testD1.executor);

    const worker = createTestWorkerHarness({
      env: { RESEND_API_KEY: "re_test_wave2_key" },
    });

    const fetchMock = installFetchMock((url) => {
      assert.ok(url.includes("api.resend.com/emails"));
      return jsonResponse({ id: "email_wave2_1" }, 200);
    });

    try {
      testD1.resetStats();
      const res = await worker.fetch("/api/newsletter/subscribe", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": "203.0.113.55",
        },
        body: JSON.stringify({
          email: "founder@wave2.example",
          locale: "en",
        }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { ok: boolean; status: string };
      assert.equal(body.ok, true);
      assert.equal(body.status, "confirmation_required");

      // Exactly 1 batched read RTT + 1 insert write (0 serial read query/first calls!)
      assert.equal(testD1.stats.batchCount, 1);
      assert.equal(testD1.stats.queryCount, 0);
      assert.equal(testD1.stats.firstCount, 0);
      assert.equal(testD1.stats.runCount, 1);

      // Fill daily confirm quota (20 sent today) and verify graceful pending_mailer fallback
      const nowIso = new Date().toISOString();
      await testD1.seedSubscribers(
        Array.from({ length: MAX_DAILY_CONFIRM_EMAILS }, (_, i) => ({
          id: `sub-quota-${i}`,
          email: `quota-${i}@example.com`,
          locale: "en",
          status: "pending",
          unsubscribeToken: `unsub-quota-${i}-00000000000000000000`,
          confirmToken: `conf-quota-${i}-00000000000000000000`,
          confirmSentAt: nowIso,
        }))
      );

      testD1.resetStats();
      const overQuotaRes = await worker.fetch("/api/newsletter/subscribe", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": "203.0.113.88",
        },
        body: JSON.stringify({
          email: "latecomer@wave2.example",
          locale: "en",
        }),
      });
      assert.equal(overQuotaRes.status, 200);
      const overQuotaBody = (await overQuotaRes.json()) as {
        ok: boolean;
        status: string;
      };
      assert.equal(overQuotaBody.status, "pending_mailer");
      assert.equal(testD1.stats.batchCount, 1);
      assert.equal(testD1.stats.queryCount, 0);
    } finally {
      fetchMock.restore();
    }
  });

  it("4. tunes FTS5 exact 2-char CJK bigrams & standalone 2-char ASCII terms and bounds BM25 candidates", async () => {
    assert.equal(buildSafeFts5MatchQuery("独立开发"), '"独立" "立开" "开发"');
    assert.equal(buildSafeFts5MatchQuery("A股"), '"a"* "股"*');
    assert.equal(buildSafeFts5MatchQuery("3D打印"), '"3d"* "打印"');
    assert.equal(buildSafeFts5MatchQuery("ai"), '"ai"');
    assert.equal(buildSafeFts5MatchQuery("chrome"), '"chrome"*');
    assert.equal(buildSafeFts5MatchQuery("$10k"), '"$10k"*');

    const testD1 = createTestD1();
    await testD1.seedSignals([
      makeRecord("sig-fts-ai-exact", {
        titleZh: "独立开发 AI Agent 工作流月入 $20k",
        titleOrig: "AI Agent Workflow Hits $20k MRR",
        whatItIs: "Autonomous AI workflow for founders.",
        score: 9.2,
      }),
      makeRecord("sig-fts-airbnb-noise", {
        titleZh: "民宿清洁调度工具月入 $15k",
        titleOrig: "Airbnb Cleaning Scheduler Hits $15k MRR",
        whatItIs: "Automated Airbnb cleaning dispatch.",
        score: 9.5,
      }),
    ]);
    setD1ForTests(testD1.executor);

    // Exact "ai" matches "AI Agent" and does NOT explode onto "Airbnb"!
    const aiRes = await searchSignalsCorpus({ query: "ai", locale: "en" });
    assert.deepEqual(
      aiRes.items.map((i) => i.id),
      ["sig-fts-ai-exact"]
    );

    // Exact 2-char CJK bigrams match "独立开发" cleanly
    const cjkRes = await searchSignalsCorpus({ query: "独立开发", locale: "zh" });
    assert.deepEqual(
      cjkRes.items.map((i) => i.id),
      ["sig-fts-ai-exact"]
    );

    // Verify bounded BM25 subquery is used in SQL
    assert.ok(
      testD1.stats.sqlLog.some((sql) => /ORDER BY bm25\(signal_fts\)/i.test(sql)),
      "searchSignalsCorpus must bound candidates via bm25(signal_fts) subquery"
    );
  });

  it("5. pushes last_sent_date filter into SQL, staggers GitHub Actions cron +20m after Cloudflare Cron, and slims CollectionPage JSON-LD", async () => {
    const testD1 = createTestD1();
    await testD1.seedSubscribers([
      {
        id: "sub-already-sent",
        email: "sent@wave2.example",
        locale: "en",
        status: "active",
        unsubscribeToken: "unsub_sent_000000000000000000000000",
        lastSentDate: "2026-12-08",
      },
      {
        id: "sub-unsent",
        email: "unsent@wave2.example",
        locale: "en",
        status: "active",
        unsubscribeToken: "unsub_unsent_0000000000000000000000",
        lastSentDate: "2026-12-07",
      },
    ]);

    const sentEmails: string[] = [];
    const fetchMock = installFetchMock((url, _init, call) => {
      assert.ok(url.includes("api.resend.com/emails/batch"));
      const batch = JSON.parse(call.bodyText ?? "[]") as Array<{ to: string[] }>;
      for (const item of batch) sentEmails.push(...item.to);
      return jsonResponse({ data: batch.map((_, idx) => ({ id: `id_${idx}` })) }, 200);
    });

    try {
      const payload = await getRadarPayload("en");
      testD1.resetStats();
      await sendDailyNewsletterDigests({
        d1: testD1.executor,
        dateKey: "2026-12-08",
        allItems: payload.items,
        summaryNote: payload.overview.summaryNote,
        env: { RESEND_API_KEY: "re_test_digest_key" },
      });

      assert.deepEqual(sentEmails, ["unsent@wave2.example"]);
      assert.ok(
        testD1.stats.sqlLog.some((sql) =>
          /last_sent_date IS NULL OR last_sent_date != \?1/i.test(sql)
        ),
        "Digest query must push last_sent_date filter into SQL"
      );

      // Re-run same day -> 0 rows fetched & 0 emails sent
      sentEmails.length = 0;
      await sendDailyNewsletterDigests({
        d1: testD1.executor,
        dateKey: "2026-12-08",
        allItems: payload.items,
        summaryNote: payload.overview.summaryNote,
        env: { RESEND_API_KEY: "re_test_digest_key" },
      });
      assert.equal(sentEmails.length, 0);

      // Staggered cron verification: GitHub Actions `:50` vs Cloudflare Cron `:30` (23:30 PT daily)
      assert.equal(WINDOWED_RECONCILE_CRON, "50 6,7,8,9,10 * * *");
      assert.equal(CLOUDFLARE_PUBLISHER_CRON, "30 6,7,8,9 * * *");
      const workflowYml = readFileSync(
        resolve(process.cwd(), ".github/workflows/radar-cron.yml"),
        "utf8"
      );
      assert.ok(workflowYml.includes(`cron: '${WINDOWED_RECONCILE_CRON}'`));

      // CollectionPage ItemList JSON-LD omits redundant 3rd-copy descriptions
      const homeLd = buildRadarJsonLd({
        locale: "en",
        dateKey: payload.activeDate,
        isArchiveRoute: false,
        overview: payload.overview,
        items: payload.items,
      });
      const homeItems = (
        homeLd["@graph"][1] as {
          mainEntity: { itemListElement: Array<Record<string, unknown>> };
        }
      ).mainEntity.itemListElement;
      assert.ok(homeItems.length > 0);
      assert.equal("description" in homeItems[0]!, false);
      assert.ok(typeof homeItems[0]!.name === "string" && typeof homeItems[0]!.url === "string");

      const hubLd = buildHubJsonLd({
        locale: "en",
        kind: "topic",
        slug: "micro-saas",
        seoTitle: "Micro-SaaS",
        h1: "Micro-SaaS",
        description: "Desc",
        breadcrumbLabel: "Micro-SaaS",
        latestDateKey: payload.activeDate,
        items: payload.items,
      });
      const hubItems = (
        hubLd["@graph"][2] as {
          mainEntity: { itemListElement: Array<Record<string, unknown>> };
        }
      ).mainEntity.itemListElement;
      assert.equal("description" in hubItems[0]!, false);
    } finally {
      fetchMock.restore();
    }
  });
});
