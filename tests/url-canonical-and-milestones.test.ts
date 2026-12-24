import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createInMemoryD1Executor } from "../src/db/d1-cli";
import type { RawFetchedItem } from "../src/lib/collectors/sources";
import {
  canonicalizeUrl,
  evaluateGrowthMilestoneReentry,
  extractAppStoreTrackId,
  extractCanonicalProductKey,
  extractProductKeyFromUrl,
  mergeCrossSourceBatchCandidates,
  parseAppStoreRank,
  parseRevenueUsdMonthly,
  resolveCandidatesWithHistory,
  type HistoricalSignalMatch,
} from "../src/lib/collectors/url-canonical";
import {
  buildSignalUpsertStatements,
  executeGroupedStatementsInBatches,
  type D1SignalWriteRecord,
} from "../src/lib/d1-write-helpers";
import { localizeSourceSublabel } from "../src/lib/localize-sublabel";
import "./helpers/env-guard";

function makeRawCandidate(
  overrides: Partial<RawFetchedItem> & Pick<RawFetchedItem, "url" | "sourcePlatform">
): RawFetchedItem {
  return {
    title: "SnapInvoice — AI Invoice Generator",
    summary: "Automated invoice extraction and Stripe payment reminders for freelancers.",
    sourceSublabel: "Product Hunt",
    rawMetric: "▲ 280 PH",
    publishedAt: "2026-12-14T00:00:00.000Z",
    ...overrides,
  };
}

describe("Task 2 (P1): Offline URL canonicalization, cross-source merge & 30-day growth milestones", () => {
  it("1. canonicalizeUrl normalizes protocol, host casing, tracking params, trailing slashes, and GitHub casing", () => {
    assert.equal(
      canonicalizeUrl(
        "HTTP://WWW.SnapInvoice.IO/pricing/?utm_source=producthunt&utm_medium=referral&ref=producthunt&fbclid=abc123&gclid=xyz&via=ih&s=42#top"
      ),
      "https://snapinvoice.io/pricing"
    );

    // Preserves meaningful query parameters (e.g. HN item id) while stripping tracking params
    assert.equal(
      canonicalizeUrl(
        "https://news.ycombinator.com/item?id=42019999&ref=newsletter&utm_campaign=daily"
      ),
      "https://news.ycombinator.com/item?id=42019999"
    );

    // Strips trailing slash at root and normalizes GitHub owner/repo casing & .git suffix
    assert.equal(
      canonicalizeUrl("https://www.Example.COM/"),
      "https://example.com"
    );
    assert.equal(
      canonicalizeUrl("https://github.com/AcmeOrg/CoolAgent.git/?ref=hn"),
      "https://github.com/acmeorg/coolagent"
    );
  });

  it("2. extractCanonicalProductKey unifies standalone domains while preventing false merges on community/aggregator hosts", () => {
    // Standalone product domain variants collapse cleanly
    const standaloneA = extractCanonicalProductKey({
      url: "https://www.snapinvoice.io/?ref=producthunt",
    });
    const standaloneB = extractCanonicalProductKey({
      url: "https://app.snapinvoice.io/dashboard?utm_source=hn",
    });
    const standaloneC = extractCanonicalProductKey({
      url: "https://trustmrr.com/startup/snapinvoice",
      productUrl: "https://get.snapinvoice.io/",
    });
    assert.equal(standaloneA, "domain:snapinvoice.io");
    assert.equal(standaloneB, "domain:snapinvoice.io");
    assert.equal(standaloneC, "domain:snapinvoice.io");

    // Community & aggregator hosts NEVER collapse unrelated products to the same key
    assert.notEqual(
      extractProductKeyFromUrl("https://www.producthunt.com/posts/alpha-tool"),
      extractProductKeyFromUrl("https://www.producthunt.com/posts/beta-tool")
    );
    assert.notEqual(
      extractProductKeyFromUrl("https://news.ycombinator.com/item?id=10001"),
      extractProductKeyFromUrl("https://news.ycombinator.com/item?id=10002")
    );
    assert.notEqual(
      extractProductKeyFromUrl("https://www.reddit.com/r/SaaS/comments/abc111/post_a"),
      extractProductKeyFromUrl("https://old.reddit.com/r/SaaS/comments/xyz222/post_b")
    );
    assert.notEqual(
      extractProductKeyFromUrl("https://github.com/acme/repo-one"),
      extractProductKeyFromUrl("https://github.com/acme/repo-two")
    );
    assert.notEqual(
      extractProductKeyFromUrl("https://apps.apple.com/us/app/alpha/id111222333"),
      extractProductKeyFromUrl("https://apps.apple.com/us/app/beta/id444555666")
    );

    // Same App Store app across US and JP storefronts DOES share one key
    assert.equal(
      extractProductKeyFromUrl("https://apps.apple.com/us/app/cal-ai/id6480417616?uo=2"),
      extractProductKeyFromUrl("https://itunes.apple.com/jp/app/cal-ai/id6480417616")
    );

    // extractAppStoreTrackId unifies storefronts, renamed slugs, query params, milestone fragments, and raw im:id
    assert.equal(
      extractAppStoreTrackId("https://apps.apple.com/us/app/lens-scan-identify-anything/id6560107458"),
      "6560107458"
    );
    assert.equal(
      extractAppStoreTrackId("https://apps.apple.com/jp/app/pulsewell-%E8%A1%80%E7%B3%96%E5%80%A4/id6758427290?uo=2"),
      "6758427290"
    );
    assert.equal(
      extractAppStoreTrackId("https://itunes.apple.com/us/app/voice-notes/id6480417616#milestone-2026-12-14"),
      "6480417616"
    );
    assert.equal(extractAppStoreTrackId("6480417616"), "6480417616");
    assert.equal(
      extractAppStoreTrackId("https://evil.com/apps.apple.com/us/app/fake/id6480417616"),
      null
    );
    assert.equal(extractAppStoreTrackId("https://producthunt.com/posts/id6480417616"), null);
    assert.equal(extractAppStoreTrackId("104"), null);
    assert.equal(extractAppStoreTrackId(""), null);

    // Same GitHub repo across main page & releases DOES share one key
    assert.equal(
      extractProductKeyFromUrl("https://github.com/Acme/AgentBox"),
      extractProductKeyFromUrl("https://github.com/acme/agentbox/releases?ref=hn")
    );

    // Multi-tenant hosting subdomains stay distinct per project
    assert.notEqual(
      extractProductKeyFromUrl("https://alpha.vercel.app"),
      extractProductKeyFromUrl("https://beta.vercel.app")
    );
  });

  it("3. merges same-batch cross-source duplicates into 1 high-confidence signal, boosts score, and localizes sublabel with 0 EN CJK", () => {
    const showHn = makeRawCandidate({
      url: "https://snapinvoice.io/?ref=hn",
      sourcePlatform: "hackernews",
      sourceSublabel: "Show HN",
      rawMetric: "▲ 215 HN",
      launchMeta: { discussionUrl: "https://news.ycombinator.com/item?id=99001" },
    });
    const ph = makeRawCandidate({
      url: "https://www.producthunt.com/posts/snapinvoice",
      sourcePlatform: "producthunt",
      sourceSublabel: "Product Hunt #2",
      rawMetric: "▲ 410 PH",
      launchMeta: { productUrl: "https://app.snapinvoice.io/?utm_source=ph" },
    });
    const trustmrr = makeRawCandidate({
      url: "https://trustmrr.com/startup/snapinvoice",
      sourcePlatform: "trustmrr",
      sourceSublabel: "TrustMRR 实名榜",
      rawMetric: "MRR $18k",
      launchMeta: {
        productUrl: "https://snapinvoice.io",
        discussionUrl: "https://trustmrr.com/startup/snapinvoice",
      },
    });
    const unrelatedPh = makeRawCandidate({
      url: "https://www.producthunt.com/posts/other-product",
      sourcePlatform: "producthunt",
      sourceSublabel: "Product Hunt #5",
      rawMetric: "▲ 120 PH",
      title: "Other Product",
    });

    const merged = mergeCrossSourceBatchCandidates([
      showHn,
      ph,
      trustmrr,
      unrelatedPh,
    ]);

    assert.equal(merged.length, 2, "3 cross-source entries collapse into 1 + 1 unrelated");
    const snap = merged[0]!;
    assert.equal(snap.item.sourcePlatform, "trustmrr", "retains highest commercial-value primary source");
    assert.equal(snap.scoreBoost, 0.5, "2 extra cross-verified sources grant capped +0.5 boost");
    assert.ok(snap.item.sourceSublabel.includes("TrustMRR 实名榜"));
    assert.ok(snap.item.sourceSublabel.includes("交叉验证"));
    assert.ok(snap.item.summary.includes("Cross-verified across sources"));
    assert.equal(snap.item.launchMeta?.productUrl, "https://snapinvoice.io");

    // Verify 4-locale localization with ZERO CJK leaks in English
    const cjkRe = /[\u4e00-\u9fff\u3040-\u30ff]/;
    const enSub = localizeSourceSublabel(snap.item.sourceSublabel, "en");
    const zhSub = localizeSourceSublabel(snap.item.sourceSublabel, "zh");
    const twSub = localizeSourceSublabel(snap.item.sourceSublabel, "zh-TW");
    const jaSub = localizeSourceSublabel(snap.item.sourceSublabel, "ja");
    assert.equal(cjkRe.test(enSub), false, `EN sublabel leaked CJK: ${enSub}`);
    assert.ok(enSub.includes("Verified Leaderboard") && enSub.includes("Cross-verified"));
    assert.ok(zhSub.includes("交叉验证"));
    assert.ok(twSub.includes("交叉驗證"));
    assert.ok(jaSub.includes("クロス検証"));
  });

  it("4. deduplicates recent 3-day cross-source hits and enriches today's record without extra LLM calls", () => {
    const todayExisting: HistoricalSignalMatch[] = [
      {
        id: "sig-today-1",
        dateKey: "2026-12-14",
        sourcePlatform: "trustmrr",
        sourceSublabel: "TrustMRR 实名榜",
        sourceUrl: "https://trustmrr.com/startup/todayapp",
        productUrl: "https://todayapp.io",
        score: 8.3,
      },
    ];
    const recent3d: HistoricalSignalMatch[] = [
      {
        id: "sig-recent-2d",
        dateKey: "2026-12-12",
        sourcePlatform: "producthunt",
        sourceSublabel: "Product Hunt #1",
        sourceUrl: "https://www.producthunt.com/posts/recentapp",
        productUrl: "https://recentapp.com",
        score: 8.6,
      },
    ];

    const outcome = resolveCandidatesWithHistory({
      candidates: [
        makeRawCandidate({
          url: "https://todayapp.io/?utm_source=hn",
          sourcePlatform: "hackernews",
          sourceSublabel: "Show HN",
          title: "Show HN: TodayApp",
        }),
        makeRawCandidate({
          url: "https://recentapp.com/?ref=reddit",
          sourcePlatform: "reddit",
          sourceSublabel: "r/SaaS",
          title: "RecentApp hits 1k users",
        }),
        makeRawCandidate({
          url: "https://brandnew.dev",
          sourcePlatform: "hackernews",
          sourceSublabel: "Show HN",
          title: "Show HN: BrandNew",
        }),
      ],
      todayDateKey: "2026-12-14",
      todayExisting,
      recentWindowHistory: recent3d,
      olderHistoricalMatches: [],
    });

    assert.equal(outcome.toDistill.length, 1);
    assert.equal(outcome.toDistill[0]!.item.url, "https://brandnew.dev");
    assert.equal(outcome.stats.recentCrossSourceSkipped, 1);
    assert.equal(outcome.todayEnrichments.length, 1);
    assert.equal(outcome.todayEnrichments[0]!.signalId, "sig-today-1");
    assert.equal(outcome.todayEnrichments[0]!.nextScore, 8.6);
    assert.ok(outcome.todayEnrichments[0]!.nextSourceSublabel.includes("+HN 交叉验证"));
  });

  it("5. enforces 30-day growth milestone boundaries (revenue & App Store rank jumps) and D1 ON CONFLICT rowid idempotency", async () => {
    assert.equal(parseRevenueUsdMonthly("$12k MRR"), 12_000);
    assert.equal(parseRevenueUsdMonthly("ARR $120k"), 10_000);
    assert.equal(parseAppStoreRank("美区效率畅销 #4"), 4);

    // Boundary A: 29 days old -> MUST NOT re-enter even with 3x revenue jump
    const day29 = evaluateGrowthMilestoneReentry({
      candidate: makeRawCandidate({
        url: "https://trustmrr.com/startup/rocket",
        sourcePlatform: "trustmrr",
        sourceSublabel: "TrustMRR 实名榜",
        rawMetric: "MRR $18k",
      }),
      previous: {
        dateKey: "2026-11-15",
        sourcePlatform: "trustmrr",
        sourceUrl: "https://trustmrr.com/startup/rocket",
        metricsBadge: "$5k MRR",
      },
      todayDateKey: "2026-12-14",
    });
    assert.equal(day29.eligible, false);
    assert.equal(day29.reason, "under_30_days");

    // Boundary B: 35 days old TrustMRR with flat growth (+15%) -> MUST NOT re-enter
    const flatGrowth = evaluateGrowthMilestoneReentry({
      candidate: makeRawCandidate({
        url: "https://trustmrr.com/startup/steady",
        sourcePlatform: "trustmrr",
        sourceSublabel: "TrustMRR 实名榜",
        rawMetric: "MRR $11.5k",
      }),
      previous: {
        dateKey: "2026-11-09",
        sourcePlatform: "trustmrr",
        sourceUrl: "https://trustmrr.com/startup/steady",
        metricsBadge: "$10k MRR",
      },
      todayDateKey: "2026-12-14",
    });
    assert.equal(flatGrowth.eligible, false);
    assert.equal(flatGrowth.reason, "insufficient_revenue_jump");

    // Boundary C: 40 days old TrustMRR doubling ($5k -> $14k MRR) -> ALLOWED!
    const revMilestone = evaluateGrowthMilestoneReentry({
      candidate: makeRawCandidate({
        url: "https://trustmrr.com/startup/rocket",
        sourcePlatform: "trustmrr",
        sourceSublabel: "TrustMRR 实名榜",
        rawMetric: "MRR $14k",
      }),
      previous: {
        dateKey: "2026-11-04",
        sourcePlatform: "trustmrr",
        sourceUrl: "https://trustmrr.com/startup/rocket",
        metricsBadge: "$5k MRR",
      },
      todayDateKey: "2026-12-14",
    });
    assert.equal(revMilestone.eligible, true);
    assert.equal(
      revMilestone.milestoneUrl,
      "https://trustmrr.com/startup/rocket#milestone-2026-12-14"
    );
    assert.ok(revMilestone.enrichedItem!.sourceSublabel.includes("增长里程碑"));

    // Verify 4-locale milestone localization has zero EN CJK
    const enMilestoneSub = localizeSourceSublabel(
      revMilestone.enrichedItem!.sourceSublabel,
      "en"
    );
    assert.equal(/[\u4e00-\u9fff\u3040-\u30ff]/.test(enMilestoneSub), false);
    assert.equal(enMilestoneSub, "Verified Leaderboard · Growth Milestone");

    // Boundary D: 35 days old App Store jumping #24 -> #4 -> ALLOWED!
    const appStoreMilestone = evaluateGrowthMilestoneReentry({
      candidate: makeRawCandidate({
        url: "https://apps.apple.com/us/app/voice-notes/id6480417616",
        sourcePlatform: "appstore",
        sourceSublabel: "美区效率畅销 #4",
        rawMetric: "美区效率畅销 #4",
      }),
      previous: {
        dateKey: "2026-11-09",
        sourcePlatform: "appstore",
        sourceSublabel: "美区效率畅销 #24",
        sourceUrl: "https://apps.apple.com/us/app/voice-notes/id6480417616",
        metricsBadge: "美区效率畅销 #24",
      },
      todayDateKey: "2026-12-14",
    });
    assert.equal(appStoreMilestone.eligible, true);
    assert.equal(
      appStoreMilestone.milestoneUrl,
      "https://apps.apple.com/us/app/voice-notes/id6480417616#milestone-2026-12-14"
    );

    // Boundary E: 40 days old non-eligible platform (Product Hunt) -> REJECTED
    const nonEligible = evaluateGrowthMilestoneReentry({
      candidate: makeRawCandidate({
        url: "https://www.producthunt.com/posts/old-launch",
        sourcePlatform: "producthunt",
        sourceSublabel: "Product Hunt #1",
        rawMetric: "▲ 900 PH",
      }),
      previous: {
        dateKey: "2026-10-01",
        sourcePlatform: "producthunt",
        sourceUrl: "https://www.producthunt.com/posts/old-launch",
        metricsBadge: "▲ 300 PH",
      },
      todayDateKey: "2026-12-14",
    });
    assert.equal(nonEligible.eligible, false);
    assert.equal(nonEligible.reason, "platform_not_eligible");

    // Boundary F: D1 ON CONFLICT(source_url) idempotency & rowid preservation
    const { executor, db } = createInMemoryD1Executor();
    try {
      const baseRecord: D1SignalWriteRecord = {
        id: "sig-orig000001",
        dateKey: "2026-11-04",
        titleZh: "Rocket SaaS 初次入榜",
        titleOrig: "Rocket SaaS",
        category: "revenue",
        whatItIs: "Automation tool for Shopify stores",
        businessSignal: "$5k MRR verified",
        indieTakeaway: "Niche Shopify billing automation",
        metricsBadge: "$5k MRR",
        metricType: "revenue",
        tags: ["Shopify"],
        topics: ["micro-saas"],
        seoSlug: "rocket-saas-sig-orig000001",
        translations: {},
        score: 8.4,
        isTopPick: false,
        sourcePlatform: "trustmrr",
        sourceSublabel: "TrustMRR 实名榜",
        sourceUrl: "https://trustmrr.com/startup/rocket",
        publishedAt: "2026-11-04T00:00:00.000Z",
      };

      const milestoneRecord: D1SignalWriteRecord = {
        ...baseRecord,
        id: "sig-mile000002",
        dateKey: "2026-12-14",
        titleZh: "Rocket SaaS 营收翻倍突破 $14k MRR",
        metricsBadge: "$14k MRR",
        seoSlug: "rocket-saas-14k-mrr-sig-mile000002",
        score: 9.1,
        isTopPick: true,
        sourceSublabel: "TrustMRR 实名榜 · 增长里程碑",
        sourceUrl: revMilestone.milestoneUrl!,
        publishedAt: "2026-12-14T00:00:00.000Z",
      };

      await executeGroupedStatementsInBatches(executor, [
        buildSignalUpsertStatements(baseRecord, "source_url"),
        buildSignalUpsertStatements(milestoneRecord, "source_url"),
      ]);

      const beforeRows = db
        .prepare("SELECT rowid, id, source_url FROM signal_items ORDER BY rowid ASC")
        .all() as Array<{ rowid: number; id: string; source_url: string }>;
      assert.equal(beforeRows.length, 2, "both original & milestone records coexist");

      // Re-running milestone upsert on the same day updates in-place with preserved rowid
      await executeGroupedStatementsInBatches(executor, [
        buildSignalUpsertStatements(
          { ...milestoneRecord, score: 9.2 },
          "source_url"
        ),
      ]);

      const afterRows = db
        .prepare("SELECT rowid, id, score FROM signal_items ORDER BY rowid ASC")
        .all() as Array<{ rowid: number; id: string; score: number }>;
      assert.equal(afterRows.length, 2);
      assert.equal(afterRows[0]!.rowid, beforeRows[0]!.rowid);
      assert.equal(afterRows[1]!.rowid, beforeRows[1]!.rowid);
      assert.equal(afterRows[1]!.score, 9.2);

      const alignedFts = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM signal_fts f
           JOIN signal_items s ON s.rowid = f.rowid AND s.id = f.signal_id`
        )
        .get() as { cnt: number };
      assert.equal(alignedFts.cnt, 2, "FTS5 stays 1:1 rowid-aligned after milestone upsert");
    } finally {
      db.close();
    }
  });
});
