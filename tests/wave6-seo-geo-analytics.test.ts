import "./helpers/env-guard";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { SignalCard } from "../src/components/islands/SignalCard";
import { setD1ForTests } from "../src/db/d1";
import { LOCALES } from "../src/i18n/config";
import { buildCardIslandCopy } from "../src/i18n/island-copy";
import {
  AFR_OWNER_IGNORE_STORAGE_KEY,
  applyOwnerAnalyticsUrlSwitch,
  isOwnerAnalyticsIgnored,
  trackRadarEvent,
} from "../src/lib/analytics";
import {
  type D1SignalWriteRecord,
  refreshCorpusRuntimeSnapshot,
  upsertSignalDossiersInBatches,
} from "../src/lib/d1-write-helpers";
import { setEdgeCacheForTests } from "../src/lib/edge-cache";
import {
  buildHubMarkdownTwin,
  buildLlmsFullTxt,
  prioritizeSignalsForGeoContext,
} from "../src/lib/feeds";
import {
  buildFallbackWeeklyEditorial,
  buildWeeklyRevenueMarkdownTwin,
  buildWeeklyRevenueReportData,
  computeValuationBenchmarkSummary,
  getIsoWeekInfo,
  hydrateWeeklyRevenueReport,
} from "../src/lib/revenue-report";
import {
  buildHubFaqEntries,
  buildHubJsonLd,
  buildHubMetadata,
  buildRadarJsonLd,
  buildSignalDetailJsonLd,
  isIndexableSignalDetail,
} from "../src/lib/seo";
import {
  clearSignalsRepoMemoryCache,
  getTopicHubPayload,
  type RawSignalRecord,
  resolveDailyArchivePayload,
  trimSignalDetailPayloadForClient,
} from "../src/lib/signals-repo";
import { buildFeaturedBadgeSnippets } from "../src/lib/submissions";
import { shouldFollowSignalDetailLink } from "../src/lib/utils";
import type { SignalDossierRecord, SignalItem } from "../src/types/signal";
import { resetOfflineTestGuard } from "./helpers/env-guard";
import {
  createMemoryEdgeCache,
  createTestD1,
  createTestWorkerHarness,
} from "./helpers/mock-db";

const EN_CJK_RE =
  /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\uff00-\uffef]/;

function makeSignalItem(overrides: Partial<SignalItem> = {}): SignalItem {
  return {
    id: "sig-w6seo01",
    slug: "invoice-bridge-12k-mrr-sig-w6seo01",
    dateKey: "2026-12-24",
    title: "InvoiceBridge — Stripe to QuickBooks Sync",
    titleZh: "InvoiceBridge 财税自动同步插件",
    titleOrig: "InvoiceBridge — Stripe to QuickBooks Sync",
    category: "revenue",
    whatItIs: "Automated Stripe invoice reconciliation for solo bookkeepers.",
    businessSignal: "$12k MRR verified on Stripe with 85% net profit margin.",
    indieTakeaway: "Solve one compliance headache with flat $29/mo pricing.",
    metricsBadge: "$12k MRR",
    metricType: "revenue",
    tags: ["#MicroSaaS", "#Stripe"],
    topics: ["stripe", "b2b-automation", "micro-saas"],
    score: 8.8,
    isTopPick: true,
    sourcePlatform: "trustmrr",
    sourceSublabel: "TrustMRR Verified",
    sourceUrl: "https://trustmrr.com/startup/invoicebridge",
    publishedAt: "2026-12-24T02:00:00.000Z",
    ...overrides,
  };
}

describe("Wave 6 SEO + GEO Data-Driven Upgrades & Owner Analytics Suite", () => {
  beforeEach(() => {
    setD1ForTests(null);
    setEdgeCacheForTests(null);
    clearSignalsRepoMemoryCache();
    resetOfflineTestGuard();
  });

  afterEach(() => {
    setD1ForTests(null);
    setEdgeCacheForTests(null);
    clearSignalsRepoMemoryCache();
    resetOfflineTestGuard();
  });

  it("1. eliminates signal_dossiers wide-table scan via 0009 covering index and converges <8.0 dossier nofollow + JSON-LD", async () => {
    const testD1 = createTestD1();
    const rec76Dossier: D1SignalWriteRecord = {
      id: "sig-sub8-dossier",
      dateKey: "2026-12-24",
      titleZh: "7.6 分深度拆解案例",
      titleOrig: "Sub-8 Deep Dossier Case",
      category: "revenue",
      whatItIs: "Niche Shopify back-office tool.",
      businessSignal: "$4.5k MRR verified.",
      indieTakeaway: "Focus on merchant returns.",
      metricsBadge: "$4.5k MRR",
      metricType: "revenue",
      tags: ["Shopify"],
      topics: ["shopify", "micro-saas"],
      seoSlug: "sub-8-deep-dossier-sig-sub8-dossier",
      translations: {
        en: {
          title: "Sub-8 Deep Dossier Case",
          whatItIs: "Niche Shopify back-office tool.",
          businessSignal: "$4.5k MRR verified.",
          indieTakeaway: "Focus on merchant returns.",
          metricsBadge: "$4.5k MRR",
          tags: ["Shopify"],
        },
      },
      score: 7.6,
      isTopPick: false,
      sourcePlatform: "trustmrr",
      sourceSublabel: "TrustMRR",
      sourceUrl: "https://trustmrr.com/startup/sub8dossier",
      publishedAt: "2026-12-24T00:00:00.000Z",
    };
    const rec74Thin: D1SignalWriteRecord = {
      ...rec76Dossier,
      id: "sig-sub8-thin",
      seoSlug: "sub-8-thin-sig-sub8-thin",
      score: 7.4,
      sourceUrl: "https://producthunt.com/posts/sub8thin",
      sourcePlatform: "producthunt",
      category: "launch",
      metricType: "heat",
      metricsBadge: "60 upvotes",
    };

    await testD1.seedSignals([rec76Dossier, rec74Thin]);

    const dossierBlock = {
      profitabilityVerdict: "Verified profitable at $4.5k MRR.",
      revenueAndPricing: "$29/mo flat plan.",
      userScaleAndTraction: "~155 merchants.",
      techStackAnalysis: "Cloudflare Workers + D1.",
      targetIcpAndTrigger: "Shopify stores handling returns.",
      distributionPlaybook: "Shopify App Store ASO.",
      replicationAngles: ["WooCommerce version"],
      risksAndRedFlags: ["Platform dependency"],
      validationChecklist: ["Interview 10 merchants"],
    };
    const dossierRec: SignalDossierRecord = {
      signalId: "sig-sub8-dossier",
      zh: dossierBlock,
      "zh-TW": dossierBlock,
      en: dossierBlock,
      ja: dossierBlock,
      metrics: {
        profitabilityStatus: "verified_profitable",
        pricingSummary: "$29/mo",
        userScaleCompact: "~155 paid",
        techStackConfirmed: ["Cloudflare Workers"],
        techStackRecommended: ["Cloudflare Workers", "D1"],
        mvpWeeks: "1-2w",
        scores: {
          buildSpeed: 5,
          grossMargin: 5,
          distributionEase: 4,
          moatStrength: 4,
        },
      },
      updatedAt: "2026-12-24T03:00:00.000Z",
    };
    await upsertSignalDossiersInBatches(testD1.executor, [dossierRec]);
    const snap = await refreshCorpusRuntimeSnapshot(testD1.executor);
    assert.deepEqual(snap.subThresholdDossierIds, ["sig-sub8-dossier"]);

    // EXPLAIN QUERY PLAN must hit 0009 narrow covering index without temp B-tree or wide scan
    const planOrder = testD1.sqlite
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT signal_id, updated_at
         FROM signal_dossiers
         ORDER BY updated_at DESC
         LIMIT 50`
      )
      .all() as Array<{ detail: string }>;
    const planOrderStr = planOrder.map((p) => p.detail).join(" | ");
    assert.ok(
      planOrderStr.includes(
        "USING COVERING INDEX signal_dossiers_updated_covering_idx"
      ),
      `Expected covering index on signal_dossiers ORDER BY updated_at, got: ${planOrderStr}`
    );
    assert.equal(planOrderStr.includes("USE TEMP B-TREE"), false);

    setD1ForTests(testD1.executor);
    clearSignalsRepoMemoryCache();
    const dailyRes = await resolveDailyArchivePayload("en", "2026-12-24");
    assert.equal(dailyRes.status, "ok");
    if (dailyRes.status !== "ok") return;

    const hydratedDossierItem = dailyRes.payload.items.find(
      (i) => i.id === "sig-sub8-dossier"
    )!;
    const hydratedThinItem = dailyRes.payload.items.find(
      (i) => i.id === "sig-sub8-thin"
    )!;
    assert.equal(hydratedDossierItem.hasDossier, true);
    assert.equal(Boolean(hydratedThinItem.hasDossier), false);
    assert.equal(shouldFollowSignalDetailLink(hydratedDossierItem), true);
    assert.equal(shouldFollowSignalDetailLink(hydratedThinItem), false);
    assert.equal(isIndexableSignalDetail(hydratedDossierItem), true);
    assert.equal(isIndexableSignalDetail(hydratedThinItem), false);

    // SignalCard HTML: 7.6 dossier item has NO rel="nofollow", 7.4 thin item HAS rel="nofollow"
    const cardCopy = buildCardIslandCopy("en");
    const dossierCardHtml = renderToString(
      h(SignalCard, {
        item: hydratedDossierItem,
        locale: "en",
        copy: cardCopy,
        isBookmarked: false,
        onToggleBookmark: () => {},
      })
    );
    const thinCardHtml = renderToString(
      h(SignalCard, {
        item: hydratedThinItem,
        locale: "en",
        copy: cardCopy,
        isBookmarked: false,
        onToggleBookmark: () => {},
      })
    );
    assert.equal(dossierCardHtml.includes('rel="nofollow"'), false);
    assert.equal(thinCardHtml.includes('rel="nofollow"'), true);

    // Radar ItemList JSON-LD includes 7.6 dossier item and excludes 7.4 thin item
    const radarLd = buildRadarJsonLd({
      locale: "en",
      dateKey: "2026-12-24",
      isArchiveRoute: true,
      overview: dailyRes.payload.overview,
      items: dailyRes.payload.items,
    });
    const listNode = (
      radarLd["@graph"][1] as {
        mainEntity: { numberOfItems: number; itemListElement: Array<{ url: string }> };
      }
    ).mainEntity;
    assert.equal(listNode.numberOfItems, 1);
    assert.ok(listNode.itemListElement[0]!.url.includes("sig-sub8-dossier"));
    assert.equal(radarLd["@graph"][2]?.["@type"], "BreadcrumbList");

    // Thin non-indexable Article JSON-LD omits .md `encoding`, while indexable dossier includes it
    const thinDetailLd = buildSignalDetailJsonLd({
      locale: "en",
      item: hydratedThinItem,
    });
    const thinArticle = thinDetailLd["@graph"].find(
      (n) => n["@type"] === "Article"
    ) as Record<string, unknown>;
    assert.equal("encoding" in thinArticle, false);

    // Client payload trimming retains hasDossier only on <8.0 dossier signals
    const trimmedSub8 = trimSignalDetailPayloadForClient({
      locale: "en",
      storageMode: "d1",
      item: hydratedDossierItem,
      benchmark: {
        corpusSize: 10,
        peerCount: 4,
        peerRevenueCount: 2,
        peerAvgScore: 7.8,
        higherOrEqualRank: 3,
        topPercentile: 30,
        primaryTopicSlug: "shopify",
      },
      relatedItems: [makeSignalItem({ score: 8.9, hasDossier: true })],
      hubDirectory: { topics: [], sources: [] },
      latestDateKey: "2026-12-24",
    });
    assert.equal(trimmedSub8.item.hasDossier, true);
    assert.equal("hasDossier" in trimmedSub8.relatedItems[0]!, false);
  });

  it("2. prioritizes commercial revenue/Acquire/TrustMRR signals in GEO context and computes M&A valuation multiples with 0 EN CJK leaks", () => {
    const acquireItem = makeSignalItem({
      id: "sig-acq-1",
      sourcePlatform: "acquire",
      category: "revenue",
      metricType: "revenue",
      score: 8.3,
      metricsBadge: "ARR $108k, $449k Ask",
      title: "Creator Clip Collector SaaS",
    });
    const hnGenericItems = Array.from({ length: 12 }, (_, idx) =>
      makeSignalItem({
        id: `sig-hn-${idx}`,
        sourcePlatform: "hackernews",
        category: "ai_trend",
        metricType: "heat",
        score: 8.4,
        metricsBadge: "▲ 120",
        title: `Generic HN Thread ${idx}`,
      })
    );

    const prioritized = prioritizeSignalsForGeoContext(
      [...hnGenericItems, acquireItem],
      { limit: 10, referenceDateKey: "2026-12-24" }
    );
    assert.equal(
      prioritized[0]!.id,
      "sig-acq-1",
      "Acquire M&A revenue case must outrank generic equal-score HN threads"
    );

    const rawAcquireRecords: RawSignalRecord[] = [
      {
        id: "sig-acq-deal1",
        dateKey: "2026-12-22",
        titleZh: "创作者视频收集 SaaS",
        titleOrig: "Fan video collection SaaS for creators",
        category: "revenue",
        whatItIs: "Collects video testimonials.",
        businessSignal: "挂牌售价 44.9 万美元，TTM 营收 ARR 10.8 万美元，净利润 8.64 万美元。",
        indieTakeaway: "High margin B2B creator tool.",
        metricsBadge: "ARR $108k, $449k Ask",
        metricType: "revenue",
        tags: ["#MicroSaaS"],
        topics: ["creator-tools", "micro-saas"],
        score: 8.9,
        isTopPick: true,
        sourcePlatform: "acquire",
        sourceSublabel: "Acquire.com",
        sourceUrl: "https://acquire.com/listings/deal1",
        publishedAt: "2026-12-22T00:00:00.000Z",
        translations: {
          en: {
            title: "Fan Video Collection SaaS",
            whatItIs: "Collects video testimonials.",
            businessSignal: "Listed at $449k Ask on $108k ARR and $86.4k net profit (80% net margin).",
            indieTakeaway: "High margin B2B creator tool.",
            metricsBadge: "ARR $108k, $449k Ask",
            tags: ["#MicroSaaS"],
          },
        },
      },
      {
        id: "sig-acq-deal2",
        dateKey: "2026-12-23",
        titleZh: "AI 客服知识库插件",
        titleOrig: "Customer Facing AI Agent Platform",
        category: "revenue",
        whatItIs: "AI support widget.",
        businessSignal: "Asking Price 19万美元，ARR $95k，净利润 $57k。",
        indieTakeaway: "Embeddable support workflow.",
        metricsBadge: "ARR $95k, $190k 售价",
        metricType: "revenue",
        tags: ["#AIAgent"],
        topics: ["ai-agents", "micro-saas"],
        score: 8.7,
        isTopPick: true,
        sourcePlatform: "acquire",
        sourceSublabel: "Acquire.com",
        sourceUrl: "https://acquire.com/listings/deal2",
        publishedAt: "2026-12-23T00:00:00.000Z",
        translations: {
          en: {
            title: "Customer Facing AI Agent Platform",
            whatItIs: "AI support widget.",
            businessSignal: "Asking price $190k on $95k ARR and $57k annual profit.",
            indieTakeaway: "Embeddable support workflow.",
            metricsBadge: "ARR $95k, $190k Ask",
            tags: ["#AIAgent"],
          },
        },
      },
    ];

    const vbEn = computeValuationBenchmarkSummary({
      records: rawAcquireRecords,
      locale: "en",
    });
    assert.equal(vbEn.sampleDealsCount, 2);
    assert.ok(vbEn.medianArrMultiple !== null && vbEn.medianArrMultiple > 2.5);
    assert.ok(vbEn.medianNetMarginPct !== null && vbEn.medianNetMarginPct >= 60);

    const weekInfo = getIsoWeekInfo("2026-12-23")!;
    const signalsById = Object.fromEntries(
      rawAcquireRecords.map((r) => [r.id, r])
    );
    const reportData = buildWeeklyRevenueReportData({
      weekInfo,
      records: rawAcquireRecords,
      activeDays: 5,
    });
    const editorialTranslations = buildFallbackWeeklyEditorial({
      data: reportData,
      signalsById,
    });

    for (const locale of LOCALES) {
      const hydrated = hydrateWeeklyRevenueReport({
        report: {
          weekKey: weekInfo.weekKey,
          startDate: weekInfo.startDate,
          endDate: weekInfo.endDate,
          activeDays: 5,
          data: reportData,
          editorialTranslations,
          editorialSource: "fallback",
          generatedAt: "2026-12-24T00:00:00.000Z",
          updatedAt: "2026-12-24T00:00:00.000Z",
        },
        locale,
        signalsById,
      });
      const md = buildWeeklyRevenueMarkdownTwin({
        siteUrl: "https://radar.aibuildon.com",
        locale,
        report: hydrated,
        availableWeeks: [weekInfo.weekKey],
      });
      assert.ok(md.includes("Ask / ARR"));

      const llmsFull = buildLlmsFullTxt({
        siteUrl: "https://radar.aibuildon.com",
        latestDateKey: "2026-12-24",
        overview: {
          dateKey: "2026-12-24",
          scannedCount: 100,
          selectedCount: 2,
          estimatedReadMinutes: 4,
          summaryNote:
            locale === "en"
              ? "Verified M&A deals and MRR signals."
              : "精选真实并购与营收信号。",
        },
        items: hydrated.allEntries.map((e) => e.signal),
        hubDirectory: { topics: [], sources: [] },
        valuationBenchmark: hydrated.valuationBenchmark,
        locale,
      });
      assert.ok(llmsFull.includes("ARR"));
      if (locale === "en") {
        assert.equal(
          EN_CJK_RE.test(md),
          false,
          "EN weekly revenue .md twin must contain ZERO CJK characters"
        );
        assert.equal(
          EN_CJK_RE.test(llmsFull),
          false,
          "EN llms-full.txt with valuation benchmark must contain ZERO CJK characters"
        );
      }
    }
  });

  it("3. serves 4-locale Topic & Source Hub .md Markdown Twins, Accept: text/markdown negotiation, and zero-hallucination Hub FAQPage JSON-LD", async () => {
    const cache = createMemoryEdgeCache();
    setEdgeCacheForTests(cache);
    const worker = createTestWorkerHarness();

    // Explicit Hub .md URL
    const enTopicMdRes = await worker.fetch("/en/topic/chrome-extension.md");
    assert.equal(enTopicMdRes.status, 200);
    assert.equal(
      enTopicMdRes.headers.get("content-type"),
      "text/markdown; charset=utf-8"
    );
    assert.equal(enTopicMdRes.headers.get("x-robots-tag"), "noindex");
    assert.ok(
      enTopicMdRes.headers
        .get("link")
        ?.includes("https://radar.aibuildon.com/en/topic/chrome-extension")
    );
    const enTopicMd = await enTopicMdRes.text();
    assert.ok(enTopicMd.includes("# Chrome Extension"));
    assert.ok(enTopicMd.includes("FAQ"));
    assert.equal(
      EN_CJK_RE.test(enTopicMd),
      false,
      "EN Topic Hub .md twin must contain ZERO CJK characters"
    );

    // Source Hub .md via /md/:locale/source/:slug
    const zhSourceMdRes = await worker.fetch("/md/zh/source/trustmrr");
    assert.equal(zhSourceMdRes.status, 200);
    const zhSourceMd = await zhSourceMdRes.text();
    assert.ok(zhSourceMd.includes("TrustMRR"));

    // Content-negotiated Accept: text/markdown on Hub URL enforces anti-poisoning headers
    const negotiatedRes = await worker.fetch("/en/source/trustmrr", {
      headers: { Accept: "text/markdown, text/html;q=0.8" },
    });
    assert.equal(negotiatedRes.status, 200);
    assert.equal(
      negotiatedRes.headers.get("content-type"),
      "text/markdown; charset=utf-8"
    );
    assert.equal(negotiatedRes.headers.get("cache-control"), "private, no-cache");
    assert.equal(negotiatedRes.headers.get("cdn-cache-control"), "no-store");
    assert.ok(negotiatedRes.headers.get("vary")?.includes("Accept"));

    // Invalid Hub .md slug fast-rejects with 404
    const badHubMd = await worker.fetch("/en/topic/not-a-real-niche.md");
    assert.equal(badHubMd.status, 404);

    // Hub Metadata + FAQPage JSON-LD symmetry across all 4 locales
    for (const locale of LOCALES) {
      const hubPayload = await getTopicHubPayload(locale, "micro-saas");
      const faqs = buildHubFaqEntries({
        locale,
        kind: "topic",
        slug: "micro-saas",
        label: hubPayload.hub!.label,
        items: hubPayload.items,
      });
      assert.equal(faqs.length, 3);

      const meta = buildHubMetadata({
        locale,
        kind: "topic",
        slug: "micro-saas",
        seoTitle: hubPayload.hub!.seoTitle,
        h1: hubPayload.hub!.h1,
        description: hubPayload.hub!.description,
        breadcrumbLabel: hubPayload.hub!.label,
        latestDateKey: hubPayload.hub!.latestDateKey,
        items: hubPayload.items,
      });
      assert.equal(
        meta.alternates.types["text/markdown"],
        `https://radar.aibuildon.com/${locale}/topic/micro-saas.md`
      );

      const hubLd = buildHubJsonLd({
        locale,
        kind: "topic",
        slug: "micro-saas",
        seoTitle: hubPayload.hub!.seoTitle,
        h1: hubPayload.hub!.h1,
        description: hubPayload.hub!.description,
        breadcrumbLabel: hubPayload.hub!.label,
        latestDateKey: hubPayload.hub!.latestDateKey,
        items: hubPayload.items,
      });
      assert.equal(hubLd["@graph"][3]?.["@type"], "FAQPage");

      const hubMd = buildHubMarkdownTwin({
        siteUrl: "https://radar.aibuildon.com",
        payload: hubPayload,
      });
      if (locale === "en") {
        assert.equal(EN_CJK_RE.test(JSON.stringify(hubLd)), false);
        assert.equal(EN_CJK_RE.test(hubMd), false);
      }
    }
  });

  it("4. supports 1-click ?afr_owner=1 analytics opt-out, verifies AI crawlers in robots.txt, and enriches founder badge backlinks", () => {
    const robotsTxt = readFileSync(
      resolve(process.cwd(), "public/robots.txt"),
      "utf8"
    );
    for (const bot of [
      "ExaSearchBot",
      "ExaUser",
      "LinkupBot",
      "meta-webindexer",
      "Epochal-Search",
    ]) {
      assert.ok(robotsTxt.includes(`User-agent: ${bot}`));
    }
    assert.ok(robotsTxt.includes("Disallow: /*?q="));

    const headersTxt = readFileSync(
      resolve(process.cwd(), "public/_headers"),
      "utf8"
    );
    assert.ok(
      headersTxt.includes(
        'Link: <https://radar.aibuildon.com/en/reports/weekly-revenue>; rel="canonical"'
      )
    );

    // Owner URL opt-out switch + event suppression
    const memStore = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => memStore.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memStore.set(k, v);
      },
      removeItem: (k: string) => {
        memStore.delete(k);
      },
    };

    const onRes = applyOwnerAnalyticsUrlSwitch({
      href: "https://radar.aibuildon.com/zh?afr_owner=1&tab=revenue#top",
      storage: mockStorage,
    });
    assert.equal(onRes.changed, true);
    assert.equal(onRes.ignored, true);
    assert.equal(onRes.cleanedUrl, "/zh?tab=revenue#top");
    assert.equal(memStore.get(AFR_OWNER_IGNORE_STORAGE_KEY), "1");
    assert.equal(isOwnerAnalyticsIgnored(mockStorage), true);

    const captured: Array<{ event: string; props: unknown }> = [];
    const g = globalThis as unknown as { window?: unknown };
    const prevWin = g.window;
    try {
      g.window = {
        localStorage: mockStorage,
        posthog: {
          capture: (event: string, props: unknown) => {
            captured.push({ event, props });
          },
        },
      };

      // Suppressed while owner flag is active
      trackRadarEvent("header_nav_click", { target: "weekly", locale: "zh" });
      assert.equal(captured.length, 0);

      // Re-enable analytics via ?afr_owner=0
      const offRes = applyOwnerAnalyticsUrlSwitch({
        href: "https://radar.aibuildon.com/zh?afr_owner=0",
        storage: mockStorage,
      });
      assert.equal(offRes.changed, true);
      assert.equal(offRes.ignored, false);
      assert.equal(offRes.cleanedUrl, "/zh");
      assert.equal(isOwnerAnalyticsIgnored(mockStorage), false);

      trackRadarEvent("header_nav_click", { target: "weekly", locale: "zh" });
      assert.equal(captured.length, 1);
      assert.equal(captured[0]!.event, "header_nav_click");
    } finally {
      g.window = prevWin;
    }

    // Badge snippet product attribution & dedicated signal slug support
    const prodBadge = buildFeaturedBadgeSnippets({
      siteUrl: "https://radar.aibuildon.com",
      locale: "en",
      productName: "MagicSpeak AI",
    });
    assert.ok(prodBadge.targetUrl.includes("utm_content=magicspeak-ai"));

    const slugBadge = buildFeaturedBadgeSnippets({
      siteUrl: "https://radar.aibuildon.com",
      locale: "en",
      signalSlug: "magicspeak-ai-sig-123456",
    });
    assert.ok(
      slugBadge.targetUrl.startsWith(
        "https://radar.aibuildon.com/en/signal/magicspeak-ai-sig-123456?"
      )
    );
  });
});
