import "./helpers/env-guard";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import vm from "node:vm";
import {
  isMaterializedResponse,
  markMaterializedResponse,
  registerRequestSqlClientForTests,
  runWithRequestScope,
  setDbForTests,
} from "../src/db";
import { signalItems } from "../src/db/schema";
import {
  EDGE_TTL_12_HOURS,
  EDGE_TTL_30_DAYS,
  EDGE_TTL_FAST_404,
  EDGE_VARIANT_CDN_CACHE_CONTROL,
  EDGE_VARIANT_CLIENT_CACHE_CONTROL,
  EDGE_VARIANT_VARY,
  resolveEdgeCachePolicy,
  setEdgeCacheForTests,
} from "../src/lib/edge-cache";
import {
  buildEdgeWarmupUrls,
  warmEdgeCacheUrls,
} from "../src/lib/revalidate";
import {
  clearSignalsRepoMemoryCache,
  getEffectiveHubDisplayLimit,
  getRadarPayload,
  getRecentLocalizedSignals,
  getSignalDetailPayload,
  getSourceHubPayload,
  getTopicHubPayload,
  HUB_DISPLAY_ITEMS_LIMIT,
  resolveSignalRecordById,
  searchSignalsCorpus,
  seedWarmRecentCorpusForTests,
  selectBalancedDailyRows,
  setWorkerProdRuntimeForTests,
  WORKER_DAILY_DISPLAY_ITEMS_LIMIT,
  WORKER_DAILY_SCAN_ITEMS_LIMIT,
  WORKER_HUB_DISPLAY_ITEMS_LIMIT,
} from "../src/lib/signals-repo";
import { resolveWorkerNativeHtmlResponse } from "../src/lib/worker-native-html";
import { resolveWorkerNativeTextResponse } from "../src/lib/worker-native-routes";
import type { SignalTranslations } from "../src/types/signal";
import { resetOfflineTestGuard } from "./helpers/env-guard";

const CJK_RE = /[\u4e00-\u9fff\u3040-\u30ff]/;

function makeNarrowDbRow(
  id: string,
  opts?: {
    dateKey?: string;
    score?: number;
    topics?: string[] | null;
    platform?: string;
    category?: string;
    titleOrig?: string;
    seoSlug?: string;
    translations?: SignalTranslations | null;
  }
) {
  const dateKey = opts?.dateKey ?? "2026-12-02";
  const score = opts?.score ?? 8.8;
  const titleOrig = opts?.titleOrig ?? `Narrow Signal ${id}`;
  const seoSlug = opts?.seoSlug ?? `narrow-signal-${id}`;
  return {
    id,
    dateKey,
    titleZh: `中文信号 ${id}`,
    titleOrig,
    category: opts?.category ?? "revenue",
    whatItIs: "Automated AI SaaS workflow.",
    businessSignal: "$12k MRR verified.",
    indieTakeaway: "Launch vertical B2B micro-tool.",
    metricsBadge: "$12k MRR",
    metricType: "revenue",
    tags: ["#MicroSaaS"],
    topics: opts?.topics === undefined ? ["ai-agents"] : opts.topics,
    seoSlug,
    score,
    isTopPick: true,
    sourcePlatform: opts?.platform ?? "trustmrr",
    sourceSublabel: "TrustMRR",
    sourceUrl: `https://trustmrr.com/startup/${id}`,
    publishedAt: new Date(`${dateKey}T00:00:00Z`),
    metaJson: null,
    localeBlock: {
      title: titleOrig,
      whatItIs: "Automated AI SaaS workflow.",
      businessSignal: "$12k MRR verified.",
      indieTakeaway: "Launch vertical B2B micro-tool.",
      metricsBadge: "$12k MRR",
      tags: ["#MicroSaaS"],
    },
    enTitle: titleOrig,
    enBadge: "$12k MRR",
    ...(opts?.translations !== undefined ? { translations: opts.translations } : {}),
  };
}

function makeWarmSeedRecord(id: string) {
  return {
    id,
    dateKey: "2026-12-02",
    titleZh: `Warm Seed ${id}`,
    titleOrig: `Warm Seed ${id}`,
    category: "revenue" as const,
    whatItIs: "Warm seed item.",
    businessSignal: "$5k MRR.",
    indieTakeaway: "Ship fast.",
    metricsBadge: "$5k MRR",
    metricType: "revenue" as const,
    tags: ["#MicroSaaS"],
    topics: ["ai-agents" as const],
    seoSlug: `warm-seed-${id}`,
    score: 8.1,
    isTopPick: false,
    sourcePlatform: "trustmrr" as const,
    sourceSublabel: "TrustMRR",
    sourceUrl: `https://trustmrr.com/startup/${id}`,
    publishedAt: "2026-12-02T00:00:00Z",
    translations: {
      en: {
        title: `Warm Seed ${id}`,
        whatItIs: "Warm seed item.",
        businessSignal: "$5k MRR.",
        indieTakeaway: "Ship fast.",
        metricsBadge: "$5k MRR",
        tags: ["#MicroSaaS"],
      },
    },
  };
}

describe("Worker Production 500/503 Hardening & Cache Isolation Suite", () => {
  beforeEach(() => {
    resetOfflineTestGuard();
    setDbForTests(null);
    setEdgeCacheForTests(null);
    setWorkerProdRuntimeForTests(null);
    clearSignalsRepoMemoryCache();
  });

  afterEach(() => {
    setDbForTests(null);
    setEdgeCacheForTests(null);
    setWorkerProdRuntimeForTests(null);
    clearSignalsRepoMemoryCache();
    resetOfflineTestGuard();
  });

  it("1. serves .md, Accept: text/markdown, sitemap.xml, sitemaps/*.xml, feed.xml, and llms*.txt natively in Worker without Next/React runtime", async () => {
    // Explicit .md twin (en must contain zero CJK)
    const explicitMd = await resolveWorkerNativeTextResponse(
      new Request("https://radar.aibuildon.com/en/signal/sig-20261123-02.md")
    );
    assert.ok(explicitMd);
    assert.equal(explicitMd.status, 200);
    assert.equal(isMaterializedResponse(explicitMd), true);
    assert.equal(
      explicitMd.headers.get("content-type"),
      "text/markdown; charset=utf-8"
    );
    assert.equal(explicitMd.headers.get("x-robots-tag"), "noindex");
    assert.ok(explicitMd.headers.get("link")?.includes('rel="canonical"'));
    assert.equal(explicitMd.headers.get("vary"), null);
    const explicitMdText = await explicitMd.text();
    assert.ok(explicitMdText.includes("# "));
    assert.equal(CJK_RE.test(explicitMdText), false);

    // Content-negotiated Accept: text/markdown -> 200 text/markdown + Vary
    const negotiatedMd = await resolveWorkerNativeTextResponse(
      new Request("https://radar.aibuildon.com/zh/signal/sig-20261123-02", {
        headers: { accept: "text/markdown, text/html;q=0.9" },
      })
    );
    assert.ok(negotiatedMd);
    assert.equal(negotiatedMd.status, 200);
    assert.equal(isMaterializedResponse(negotiatedMd), true);
    assert.equal(
      negotiatedMd.headers.get("content-type"),
      "text/markdown; charset=utf-8"
    );
    assert.equal(negotiatedMd.headers.get("vary"), EDGE_VARIANT_VARY);
    assert.equal(negotiatedMd.headers.get("x-robots-tag"), "noindex");

    // HEAD request on negotiated Markdown returns null body while keeping headers
    const headMd = await resolveWorkerNativeTextResponse(
      new Request("https://radar.aibuildon.com/en/signal/sig-20261123-02", {
        method: "HEAD",
        headers: { accept: "text/markdown" },
      })
    );
    assert.ok(headMd);
    assert.equal(headMd.status, 200);
    assert.equal(headMd.headers.get("vary"), EDGE_VARIANT_VARY);
    assert.equal(await headMd.text(), "");

    // RSC: 1 must NOT be intercepted by Markdown negotiation
    const rscPassThrough = await resolveWorkerNativeTextResponse(
      new Request("https://radar.aibuildon.com/en/signal/sig-20261123-02?_rsc", {
        headers: { rsc: "1", accept: "text/markdown, text/x-component" },
      })
    );
    assert.equal(rscPassThrough, null);

    // Non-existent signal .md returns native 404
    const missingMd = await resolveWorkerNativeTextResponse(
      new Request(
        "https://radar.aibuildon.com/en/signal/sig-doesnotexist999.md"
      )
    );
    assert.ok(missingMd);
    assert.equal(missingMd.status, 404);
    assert.equal(missingMd.headers.get("cache-control"), EDGE_TTL_FAST_404);

    // Sitemap index & shards
    const sitemapIndex = await resolveWorkerNativeTextResponse(
      new Request("https://radar.aibuildon.com/sitemap.xml")
    );
    assert.ok(sitemapIndex);
    assert.equal(sitemapIndex.status, 200);
    assert.equal(
      sitemapIndex.headers.get("content-type"),
      "application/xml; charset=utf-8"
    );
    const sitemapXml = await sitemapIndex.text();
    assert.ok(sitemapXml.includes("<sitemapindex"));
    assert.ok(sitemapXml.includes("/sitemaps/core.xml"));

    const coreShard = await resolveWorkerNativeTextResponse(
      new Request("https://radar.aibuildon.com/sitemaps/core.xml")
    );
    assert.ok(coreShard);
    assert.equal(coreShard.status, 200);
    assert.ok((await coreShard.text()).includes("<urlset"));

    const invalidShard = await resolveWorkerNativeTextResponse(
      new Request("https://radar.aibuildon.com/sitemaps/not-a-shard")
    );
    assert.ok(invalidShard);
    assert.equal(invalidShard.status, 404);

    // Localized RSS feed & root/localized llms*.txt
    const feedRes = await resolveWorkerNativeTextResponse(
      new Request("https://radar.aibuildon.com/en/feed.xml")
    );
    assert.ok(feedRes);
    assert.equal(feedRes.status, 200);
    assert.equal(
      feedRes.headers.get("content-type"),
      "application/rss+xml; charset=utf-8"
    );
    assert.ok((await feedRes.text()).includes("<rss version=\"2.0\""));

    for (const url of [
      "https://radar.aibuildon.com/llms.txt",
      "https://radar.aibuildon.com/llms-full.txt",
      "https://radar.aibuildon.com/en/llms.txt",
      "https://radar.aibuildon.com/en/llms-full.txt",
    ]) {
      const llmsRes = await resolveWorkerNativeTextResponse(new Request(url));
      assert.ok(llmsRes, `Expected native response for ${url}`);
      assert.equal(llmsRes.status, 200);
      assert.equal(
        llmsRes.headers.get("content-type"),
        "text/plain; charset=utf-8"
      );
      const body = await llmsRes.text();
      assert.ok(body.includes("AI Founder Radar"));
      if (url.includes("/en/") || url.endsWith("/llms-full.txt")) {
        assert.equal(
          CJK_RE.test(body),
          false,
          `Unexpected CJK leaked in ${url}`
        );
      }
    }

    // HTML page route still returns null so vinext handles SSR
    const htmlPassThrough = await resolveWorkerNativeTextResponse(
      new Request("https://radar.aibuildon.com/en/signal/sig-20261123-02", {
        headers: { accept: "text/html" },
      })
    );
    assert.equal(htmlPassThrough, null);
  });

  it("2. eliminates warm-cache backfire in isWorkerProdRuntime() and passes locale to resolveSignalRecordById in L3026 fallback", async () => {
    setWorkerProdRuntimeForTests(true);
    seedWarmRecentCorpusForTests([makeWarmSeedRecord("sig-warm-only-999")]);

    let selectCount = 0;
    let sawFullSignalItemsSelectStar = false;

    const makeQueryableRows = (rows: unknown[]) => {
      const promise = Promise.resolve(rows);
      return {
        limit: async () => rows,
        then: promise.then.bind(promise),
      };
    };

    setDbForTests({
      select(projection?: unknown) {
        selectCount += 1;
        return {
          from(table?: unknown) {
            // Detect SELECT * FROM signal_items (no column projection)
            if (projection === undefined && table === signalItems) {
              sawFullSignalItemsSelectStar = true;
            }
            return {
              orderBy() {
                return makeQueryableRows([
                  {
                    ...makeNarrowDbRow("sig-db-narrow-001"),
                    scannedCount: 300,
                    selectedCount: 15,
                    estimatedReadMinutes: 5,
                    summaryNote: "Summary",
                    summaryTranslations: { en: "Summary EN" },
                  },
                ]);
              },
              where() {
                return {
                  orderBy() {
                    return makeQueryableRows([
                      makeNarrowDbRow("sig-db-narrow-001", {
                        seoSlug: "narrow-signal-sig-db-narrow-001",
                      }),
                    ]);
                  },
                };
              },
            };
          },
        };
      },
    });

    // Even with warm corpus seeded, all Worker prod entrypoints hit narrow SQL DB instead of warm corpus
    const recent = await getRecentLocalizedSignals("en", 10);
    assert.equal(recent.items[0]?.id, "sig-db-narrow-001");

    const radar = await getRadarPayload("en");
    assert.equal(radar.items[0]?.id, "sig-db-narrow-001");

    const topicHub = await getTopicHubPayload("en", "ai-agents");
    assert.equal(topicHub.items[0]?.id, "sig-db-narrow-001");

    const sourceHub = await getSourceHubPayload("en", "trustmrr");
    assert.equal(sourceHub.items[0]?.id, "sig-db-narrow-001");

    const search = await searchSignalsCorpus({ query: "Narrow", locale: "en" });
    assert.equal(search.items[0]?.id, "sig-db-narrow-001");

    const detail = await getSignalDetailPayload(
      "en",
      "narrow-signal-sig-db-narrow-001"
    );
    assert.ok(detail);
    assert.equal(detail.item.id, "sig-db-narrow-001");

    const resolvedDirect = await resolveSignalRecordById(
      "sig-warm-only-999",
      "en"
    );
    assert.equal(
      resolvedDirect?.record.id,
      "sig-db-narrow-001",
      "resolveSignalRecordById must also bypass warmCorpus in Worker prod runtime"
    );
    assert.ok(selectCount >= 7);
    assert.equal(
      sawFullSignalItemsSelectStar,
      false,
      "Worker prod runtime must NEVER issue SELECT * FROM signal_items even when warm corpus is seeded"
    );

    // Non-Worker warm fallback when targetId is NOT in warmCorpus must still pass locale (no SELECT *)
    clearSignalsRepoMemoryCache();
    setWorkerProdRuntimeForTests(false);
    seedWarmRecentCorpusForTests([makeWarmSeedRecord("sig-warm-only-999")]);
    sawFullSignalItemsSelectStar = false;

    const nonWorkerFallbackDetail = await getSignalDetailPayload(
      "en",
      "narrow-signal-sig-db-narrow-001"
    );
    assert.ok(nonWorkerFallbackDetail);
    assert.equal(nonWorkerFallbackDetail.item.id, "sig-db-narrow-001");
    assert.equal(
      sawFullSignalItemsSelectStar,
      false,
      "Non-Worker warmCorpus fallback miss must pass locale to resolveSignalRecordById"
    );
  });

  it("3. slims Hub SSR limit to 16 and Daily balanced limit to 36 (scan 80) in Worker prod while preserving 60 in Node, and applies skipTopics: true to skip regex on unbackfilled rows", async () => {
    assert.equal(HUB_DISPLAY_ITEMS_LIMIT, 60);
    assert.equal(WORKER_HUB_DISPLAY_ITEMS_LIMIT, 16);
    assert.equal(WORKER_DAILY_DISPLAY_ITEMS_LIMIT, 36);
    assert.equal(WORKER_DAILY_SCAN_ITEMS_LIMIT, 80);
    assert.equal(getEffectiveHubDisplayLimit(), 60);

    setWorkerProdRuntimeForTests(true);
    assert.equal(getEffectiveHubDisplayLimit(), 16);

    let capturedLimit = -1;
    // Construct 40 rows: unbackfilled topics: null with text matching "ai-agents" & "stripe"
    // With skipTopics: true, regex must NOT execute on these list rows -> topics stays []
    const unbackfilledRows = Array.from({ length: 40 }, (_, i) =>
      makeNarrowDbRow(`sig-hub-slim-${i}`, {
        topics: null,
        titleOrig: `AI Agent Stripe Billing App #${i}`,
        platform: "trustmrr",
      })
    );

    setDbForTests({
      select() {
        return {
          from() {
            return {
              orderBy() {
                return {
                  limit: async () => [
                    {
                      dateKey: "2026-12-02",
                      scannedCount: 200,
                      selectedCount: 40,
                      estimatedReadMinutes: 5,
                      summaryNote: "Summary",
                      summaryTranslations: { en: "Summary" },
                    },
                  ],
                };
              },
              where() {
                return {
                  orderBy() {
                    return {
                      limit: async (lim: number) => {
                        capturedLimit = lim;
                        return unbackfilledRows.slice(0, lim);
                      },
                    };
                  },
                };
              },
            };
          },
        };
      },
    });

    const sourceHub = await getSourceHubPayload("en", "trustmrr");
    assert.equal(capturedLimit, WORKER_HUB_DISPLAY_ITEMS_LIMIT);
    assert.equal(sourceHub.items.length, WORKER_HUB_DISPLAY_ITEMS_LIMIT);
    assert.deepEqual(
      sourceHub.items[0]?.topics,
      [],
      "skipTopics: true must avoid regex fallback on unbackfilled rows"
    );

    // Verify Daily archive in Worker prod scans up to WORKER_DAILY_SCAN_ITEMS_LIMIT (80) & caps display items at WORKER_DAILY_DISPLAY_ITEMS_LIMIT (36)
    clearSignalsRepoMemoryCache();
    capturedLimit = -1;
    const dailyArchive = await getRadarPayload("en", "2026-12-02", true);
    assert.equal(capturedLimit, WORKER_DAILY_SCAN_ITEMS_LIMIT);
    assert.equal(dailyArchive.items.length, WORKER_DAILY_DISPLAY_ITEMS_LIMIT);
    assert.equal(dailyArchive.overview.selectedCount, 40);

    // Verify persisted topics ARE preserved when present in DB row
    clearSignalsRepoMemoryCache();
    const backfilledRows = Array.from({ length: 30 }, (_, i) =>
      makeNarrowDbRow(`sig-hub-gin-${i}`, {
        topics: ["ai-agents"],
        platform: "trustmrr",
      })
    );
    setDbForTests({
      select() {
        return {
          from() {
            return {
              orderBy() {
                return {
                  limit: async () => [
                    {
                      dateKey: "2026-12-02",
                      scannedCount: 200,
                      selectedCount: 30,
                      estimatedReadMinutes: 5,
                      summaryNote: "Summary",
                      summaryTranslations: { en: "Summary" },
                    },
                  ],
                };
              },
              where() {
                return {
                  orderBy() {
                    return {
                      limit: async (lim: number) => {
                        capturedLimit = lim;
                        return backfilledRows.slice(0, lim);
                      },
                    };
                  },
                };
              },
            };
          },
        };
      },
    });

    const topicHub = await getTopicHubPayload("en", "ai-agents");
    assert.equal(capturedLimit, WORKER_HUB_DISPLAY_ITEMS_LIMIT);
    assert.equal(topicHub.items.length, WORKER_HUB_DISPLAY_ITEMS_LIMIT);
    assert.deepEqual(topicHub.items[0]?.topics, ["ai-agents"]);
  });

  it("4. skips ReadableStream re-wrapping for materialized responses while keeping deferred cleanup for streaming HTML", async () => {
    // A. Marked materialized response (e.g. native text/markdown or 308/404)
    let clientEndedCount = 0;
    let cleanupScheduled = false;
    const rawMdBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("# Markdown"));
        controller.close();
      },
    });
    const rawMdResponse = markMaterializedResponse(
      new Response(rawMdBody, {
        status: 200,
        headers: { "Content-Type": "text/markdown; charset=utf-8" },
      })
    );

    const outMd = await runWithRequestScope(
      {
        onCleanup: () => {
          cleanupScheduled = true;
        },
      },
      async () => {
        registerRequestSqlClientForTests({
          end: async () => {
            clientEndedCount += 1;
          },
        });
        return rawMdResponse;
      }
    );

    assert.strictEqual(outMd, rawMdResponse);
    assert.strictEqual(outMd.body, rawMdBody);
    assert.equal(cleanupScheduled, true);
    assert.equal(clientEndedCount, 1);

    // B. Implicitly materialized content-type (application/json)
    let jsonEnded = 0;
    const rawJsonRes = Response.json({ ok: true });
    const outJson = await runWithRequestScope(
      { onCleanup: () => {} },
      async () => {
        registerRequestSqlClientForTests({
          end: async () => {
            jsonEnded += 1;
          },
        });
        return rawJsonRes;
      }
    );
    assert.strictEqual(outJson, rawJsonRes);
    assert.equal(jsonEnded, 1);

    // C. Streaming text/html MUST still defer cleanup until stream completes
    let htmlEnded = 0;
    let htmlCleanupPromise: Promise<void> | null = null;
    const htmlStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("<html>ok</html>"));
        controller.close();
      },
    });
    const rawHtmlRes = new Response(htmlStream, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });

    const outHtml = await runWithRequestScope(
      {
        onCleanup: (p) => {
          htmlCleanupPromise = p;
        },
      },
      async () => {
        registerRequestSqlClientForTests({
          end: async () => {
            htmlEnded += 1;
          },
        });
        return rawHtmlRes;
      }
    );

    assert.notStrictEqual(outHtml, rawHtmlRes);
    assert.equal(htmlEnded, 0, "HTML stream cleanup must wait for stream drain");
    assert.equal(await outHtml.text(), "<html>ok</html>");
    await htmlCleanupPromise;
    assert.equal(htmlEnded, 1);

    // D. Lazy <Suspense> streaming text/html where sqlClients.length === 0 when fn() returns,
    //    and SQL client is opened lazily inside pull() MUST still defer cleanup until stream EOF
    let lazyEnded = 0;
    let lazyCleanupPromise: Promise<void> | null = null;
    const lazyStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("<html><template>"));
      },
      pull(controller) {
        registerRequestSqlClientForTests({
          end: async () => {
            lazyEnded += 1;
          },
        });
        controller.enqueue(new TextEncoder().encode("lazy-suspense</template></html>"));
        controller.close();
      },
    });
    const outLazyHtml = await runWithRequestScope(
      {
        onCleanup: (p) => {
          lazyCleanupPromise = p;
        },
      },
      async () =>
        new Response(lazyStream, {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        })
    );
    assert.equal(lazyEnded, 0);
    assert.equal(await outLazyHtml.text(), "<html><template>lazy-suspense</template></html>");
    assert.ok(lazyCleanupPromise, "Lazy Suspense stream must still schedule onCleanup");
    await lazyCleanupPromise;
    assert.equal(lazyEnded, 1);
  });

  it("5. enforces HTML / Markdown / RSC three-layer cache isolation and marks uncacheable bare/contextual RSC variants", () => {
    const baseSignalUrl =
      "https://radar.aibuildon.com/en/signal/sample-app-sig-1234567890ab";

    // Canonical HTML
    const htmlPol = resolveEdgeCachePolicy(
      new Request(baseSignalUrl, { headers: { accept: "text/html" } })
    );
    // Forged ?_rsc without RSC: 1 header MUST stay HTML (cannot poison RSC cache)
    const forgedRscQueryPol = resolveEdgeCachePolicy(
      new Request(`${baseSignalUrl}?_rsc`, { headers: { accept: "text/html" } })
    );
    // Content-negotiated Markdown
    const mdPol = resolveEdgeCachePolicy(
      new Request(baseSignalUrl, { headers: { accept: "text/markdown" } })
    );
    // Canonical RSC navigation (RSC: 1 + ?_rsc)
    const rscCanonicalPol = resolveEdgeCachePolicy(
      new Request(`${baseSignalUrl}?_rsc`, {
        headers: { rsc: "1", accept: "text/x-component" },
      })
    );
    // Hash-variant RSC prefetch/navigation (RSC: 1 + ?_rsc=abc123)
    const rscPrefetchPol = resolveEdgeCachePolicy(
      new Request(`${baseSignalUrl}?_rsc=abc123`, {
        headers: { rsc: "1", accept: "text/x-component" },
      })
    );

    assert.equal(htmlPol.cacheKeyRequest?.url, baseSignalUrl);
    assert.equal(forgedRscQueryPol.cacheKeyRequest?.url, baseSignalUrl);
    assert.equal(
      mdPol.cacheKeyRequest?.url,
      `${baseSignalUrl}?__afr_rep=md`
    );
    assert.equal(
      rscCanonicalPol.cacheKeyRequest?.url,
      `${baseSignalUrl}?__afr_rep=rsc`
    );
    assert.equal(
      rscPrefetchPol.cacheKeyRequest?.url,
      `${baseSignalUrl}?__afr_rep=rsc&_rsc=abc123`
    );

    const distinctKeys = new Set([
      htmlPol.cacheKeyRequest?.url,
      mdPol.cacheKeyRequest?.url,
      rscCanonicalPol.cacheKeyRequest?.url,
      rscPrefetchPol.cacheKeyRequest?.url,
    ]);
    assert.equal(distinctKeys.size, 4);

    for (const pol of [mdPol, rscCanonicalPol, rscPrefetchPol]) {
      assert.equal(pol.cacheable, true);
      assert.equal(pol.cacheControl, EDGE_TTL_30_DAYS);
      assert.equal(pol.clientCacheControl, EDGE_VARIANT_CLIENT_CACHE_CONTROL);
      assert.equal(pol.cdnCacheControl, EDGE_VARIANT_CDN_CACHE_CONTROL);
      assert.equal(pol.vary, EDGE_VARIANT_VARY);
    }

    // Bare RSC: 1 without ?_rsc triggers 307 in vinext -> must NOT be cached
    const bareRscPol = resolveEdgeCachePolicy(
      new Request(baseSignalUrl, {
        headers: { rsc: "1", accept: "text/x-component" },
      })
    );
    assert.equal(bareRscPol.cacheable, false);
    assert.equal(bareRscPol.cdnCacheControl, EDGE_VARIANT_CDN_CACHE_CONTROL);
    assert.equal(bareRscPol.vary, EDGE_VARIANT_VARY);

    // Partial layout/slot-omitted RSC stream -> must NOT be cached
    const mountedLayoutsRscPol = resolveEdgeCachePolicy(
      new Request(`${baseSignalUrl}?_rsc=abc`, {
        headers: {
          rsc: "1",
          "x-vinext-mounted-layouts": "root,locale",
        },
      })
    );
    assert.equal(mountedLayoutsRscPol.cacheable, false);

    const mountedSlotsRscPol = resolveEdgeCachePolicy(
      new Request(`${baseSignalUrl}?_rsc=abc`, {
        headers: {
          rsc: "1",
          "x-vinext-mounted-slots": "children",
        },
      })
    );
    assert.equal(mountedSlotsRscPol.cacheable, false);
    assert.equal(
      mountedSlotsRscPol.cdnCacheControl,
      EDGE_VARIANT_CDN_CACHE_CONTROL
    );
    assert.equal(mountedSlotsRscPol.vary, EDGE_VARIANT_VARY);

    // Verify worker/index.ts guards non-cacheable RSC/MD variants with no-store + Vary
    const workerSrc = readFileSync(
      resolve(process.cwd(), "worker/index.ts"),
      "utf8"
    );
    assert.ok(workerSrc.includes("resolveWorkerNativeTextResponse"));
    assert.ok(workerSrc.includes("EDGE_VARIANT_CDN_CACHE_CONTROL"));
    assert.ok(workerSrc.includes("EDGE_VARIANT_VARY"));

    // Verify vinext in-memory ISR cache & stream teeing are disabled to stay within 128 MB isolate RAM
    const nextCfgSrc = readFileSync(
      resolve(process.cwd(), "next.config.ts"),
      "utf8"
    );
    assert.match(nextCfgSrc, /cacheMaxMemorySize:\s*0\b/);

    const localeLayoutSrc = readFileSync(
      resolve(process.cwd(), "src/app/(localized)/[locale]/layout.tsx"),
      "utf8"
    );
    assert.match(
      localeLayoutSrc,
      /export\s+const\s+dynamic\s*=\s*"force-dynamic"/
    );
    assert.equal(
      /export\s+const\s+dynamicParams\s*=\s*false\b/.test(localeLayoutSrc),
      false
    );
  });

  it("6. builds prioritized post-sync edge warmup URLs and enforces bounded concurrency <= 2, budget cutoff, and error tolerance", async () => {
    const warmupUrls = buildEdgeWarmupUrls({
      siteUrl: "https://radar.aibuildon.com",
      dateKey: "2026-12-02",
      hubTargets: {
        topics: ["ai-agents"],
        sources: ["trustmrr"],
      },
      items: [
        {
          id: "sig-low1",
          titleOrig: "Low App",
          titleZh: "Low",
          whatItIs: "Low",
          businessSignal: "Low",
          indieTakeaway: "Low",
          tags: [],
          sourcePlatform: "trustmrr",
          sourceSublabel: "TrustMRR",
          score: 7.5,
          metricsBadge: "$1k",
        },
        {
          id: "sig-top1",
          titleOrig: "Top App",
          titleZh: "Top",
          whatItIs: "Top",
          businessSignal: "Top",
          indieTakeaway: "Top",
          tags: [],
          sourcePlatform: "trustmrr",
          sourceSublabel: "TrustMRR",
          score: 9.4,
          metricsBadge: "$20k MRR",
        },
      ],
      maxTopSignals: 1,
      maxUrls: 40,
    });

    // Priority 1: 4 locale homes
    assert.deepEqual(warmupUrls.slice(0, 4), [
      "https://radar.aibuildon.com/en",
      "https://radar.aibuildon.com/zh",
      "https://radar.aibuildon.com/zh-TW",
      "https://radar.aibuildon.com/ja",
    ]);
    // Priority 2: today's 4 locale daily archives
    assert.ok(warmupUrls.includes("https://radar.aibuildon.com/en/daily/2026-12-02"));
    // Priority 3: touched topic & source hubs
    assert.ok(warmupUrls.includes("https://radar.aibuildon.com/en/topic/ai-agents"));
    assert.ok(warmupUrls.includes("https://radar.aibuildon.com/ja/source/trustmrr"));
    // Priority 4: sitemaps, llms.txt, feeds
    assert.ok(warmupUrls.includes("https://radar.aibuildon.com/sitemap.xml"));
    assert.ok(warmupUrls.includes("https://radar.aibuildon.com/sitemaps/signals-0.xml"));
    assert.ok(warmupUrls.includes("https://radar.aibuildon.com/llms.txt"));
    assert.ok(warmupUrls.includes("https://radar.aibuildon.com/zh/feed.xml"));
    // Priority 5: highest-scoring signal included, lower signal excluded due to maxTopSignals: 1
    assert.ok(warmupUrls.some((u) => u.includes("/en/signal/") && u.includes("sig-top1")));
    assert.equal(warmupUrls.some((u) => u.includes("sig-low1")), false);

    // Bounded concurrency <= 2 & error tolerance
    let active = 0;
    let maxObservedConcurrency = 0;
    const out = await warmEdgeCacheUrls({
      urls: [
        "https://radar.aibuildon.com/en",
        "https://radar.aibuildon.com/zh",
        "https://radar.aibuildon.com/ja",
        "https://radar.aibuildon.com/zh-TW",
        "https://radar.aibuildon.com/sitemap.xml",
      ],
      concurrency: 10, // should clamp down to 2
      delayBetweenRequestsMs: 0,
      fetchImpl: async (input) => {
        active += 1;
        maxObservedConcurrency = Math.max(maxObservedConcurrency, active);
        await new Promise((r) => setTimeout(r, 5));
        active -= 1;
        const url = String(input);
        if (url.endsWith("/ja")) {
          throw new Error("Simulated network timeout");
        }
        if (url.endsWith("/zh-TW")) {
          return new Response("err", { status: 500 });
        }
        return new Response("ok", { status: 200 });
      },
    });
    assert.ok(maxObservedConcurrency <= 2);
    assert.equal(out.attempted, 5);
    assert.equal(out.succeeded, 3);
    assert.equal(out.failed, 2);
    assert.equal(out.skippedByBudget, 0);

    // Total budget cutoff stops gracefully before exhausting list
    let tick = 0;
    const budgetOut = await warmEdgeCacheUrls({
      urls: [
        "https://radar.aibuildon.com/en",
        "https://radar.aibuildon.com/zh",
        "https://radar.aibuildon.com/ja",
        "https://radar.aibuildon.com/zh-TW",
      ],
      concurrency: 1,
      totalBudgetMs: 1_000,
      delayBetweenRequestsMs: 0,
      now: () => tick,
      fetchImpl: async () => {
        tick += 600;
        return new Response("ok", { status: 200 });
      },
    });
    assert.equal(budgetOut.attempted, 2);
    assert.equal(budgetOut.skippedByBudget, 2);
  });

  it("7. renders Worker-native HTML SSR directly for home/about/privacy/signal/topic/source/daily while delegating RSC: 1", async () => {
    const cssHrefs = ["/_next/static/css/test.css"];
    const radar = await getRadarPayload("en");
    assert.ok(radar.items.length > 0);
    const sampleItem = radar.items[0]!;
    const canonicalSlug = sampleItem.slug || sampleItem.id;
    const validDate = radar.activeDate;

    // 1. Homepage `/[locale]` is now natively rendered (zero React SSR); RSC / markdown / .md still delegate
    const homeRes = await resolveWorkerNativeHtmlResponse(
      new Request("https://radar.aibuildon.com/en"),
      { cssHrefs }
    );
    assert.ok(homeRes, "Expected native HTML response for /en");
    assert.equal(homeRes.status, 200);
    assert.equal(isMaterializedResponse(homeRes), true);
    const homeHtml = await homeRes.text();
    assert.ok(homeHtml.includes('id="daily-archive-popover"'));
    assert.ok(homeHtml.includes("data-afr-search"));
    assert.ok(homeHtml.includes("data-afr-saved-toggle"));
    assert.ok(homeHtml.includes("data-afr-filter-cat"));
    assert.ok(homeHtml.includes("data-afr-secondary-filters"));
    assert.ok(homeHtml.includes("data-afr-filter-platform"));
    assert.ok(homeHtml.includes("data-afr-filter-tag"));
    assert.ok(homeHtml.includes("data-afr-saved-toolbar"));
    assert.ok(homeHtml.includes("data-afr-focus-signal"));
    assert.ok(homeHtml.includes("data-afr-card"));
    assert.ok(homeHtml.includes("afr-ic-flame"));
    assert.ok(homeHtml.includes('<link rel="canonical" href="https://radar.aibuildon.com/en" />'));
    assert.ok(homeRes.headers.get("strict-transport-security")?.includes("max-age=63072000"));
    assert.ok(homeRes.headers.get("cache-control")?.includes("s-maxage=43200"));
    assert.equal(CJK_RE.test(homeHtml), false, "EN homepage must not leak CJK");

    // Verify Vite dev mode injects dev stylesheet, skips HSTS, and sets no-store
    const devHomeRes = await resolveWorkerNativeHtmlResponse(
      new Request("https://radar.aibuildon.com/en"),
      { cssHrefs: ["/src/app/globals.css?direct"], isDev: true }
    );
    assert.ok(devHomeRes, "Expected native HTML response in dev mode");
    assert.equal(devHomeRes.status, 200);
    assert.equal(devHomeRes.headers.get("strict-transport-security"), null);
    assert.equal(devHomeRes.headers.get("cache-control"), "no-store");
    const devHomeHtml = await devHomeRes.text();
    assert.ok(
      devHomeHtml.includes('<link rel="stylesheet" href="/src/app/globals.css?direct" />')
    );
    assert.equal(CJK_RE.test(devHomeHtml), false);
    if (radar.items.some((it) => !it.isTopPick)) {
      assert.ok(homeHtml.includes('id="more-curated-today"'));
    }
    if (radar.weeklyRevenueLeaders && radar.weeklyRevenueLeaders.length > 0) {
      assert.ok(homeHtml.includes(radar.weeklyRevenueLeaders[0]!.title));
    }

    // Verify AnalyticsScripts injection when env vars are set
    const prevGaId = process.env.NEXT_PUBLIC_GA_ID;
    const prevCfBeacon = process.env.NEXT_PUBLIC_CF_BEACON_TOKEN;
    try {
      process.env.NEXT_PUBLIC_GA_ID = "G-TEST12345";
      process.env.NEXT_PUBLIC_CF_BEACON_TOKEN = "test_cf_beacon_token_123456";
      const analyticsRes = await resolveWorkerNativeHtmlResponse(
        new Request("https://radar.aibuildon.com/en"),
        { cssHrefs }
      );
      assert.ok(analyticsRes);
      const analyticsHtml = await analyticsRes.text();
      assert.ok(analyticsHtml.includes("https://www.googletagmanager.com/gtag/js?id=G-TEST12345"));
      assert.ok(analyticsHtml.includes("https://static.cloudflareinsights.com/beacon.min.js"));
      assert.equal(CJK_RE.test(analyticsHtml), false);
    } finally {
      if (prevGaId === undefined) delete process.env.NEXT_PUBLIC_GA_ID;
      else process.env.NEXT_PUBLIC_GA_ID = prevGaId;
      if (prevCfBeacon === undefined) delete process.env.NEXT_PUBLIC_CF_BEACON_TOKEN;
      else process.env.NEXT_PUBLIC_CF_BEACON_TOKEN = prevCfBeacon;
    }

    // legacy `?date=` homepage links must still be delegated to middleware for the 308 archive redirect
    assert.equal(
      await resolveWorkerNativeHtmlResponse(
        new Request("https://radar.aibuildon.com/en?date=2026-11-23"),
        { cssHrefs }
      ),
      null
    );
    assert.equal(
      await resolveWorkerNativeHtmlResponse(
        new Request(`https://radar.aibuildon.com/en/signal/${canonicalSlug}?_rsc=1`, {
          headers: { rsc: "1", accept: "text/x-component" },
        }),
        { cssHrefs }
      ),
      null
    );
    assert.equal(
      await resolveWorkerNativeHtmlResponse(
        new Request(`https://radar.aibuildon.com/en/signal/${canonicalSlug}`, {
          headers: { accept: "text/markdown" },
        }),
        { cssHrefs }
      ),
      null
    );

    // 2. /about and /privacy (zero DB, 200 HTML, zero CJK on en, CSP + CSS + script + JSON-LD)
    for (const p of ["/en/about", "/en/privacy", "/zh-TW/privacy"]) {
      const res = await resolveWorkerNativeHtmlResponse(
        new Request(`https://radar.aibuildon.com${p}`),
        { cssHrefs }
      );
      assert.ok(res, `Expected native HTML response for ${p}`);
      assert.equal(res.status, 200);
      assert.equal(isMaterializedResponse(res), true);
      assert.ok(res.headers.get("content-type")?.includes("text/html"));
      assert.ok(res.headers.get("content-security-policy")?.includes("https://*.clarity.ms"));
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      const html = await res.text();
      assert.ok(html.includes('href="/_next/static/css/test.css"'));
      assert.ok(html.includes('src="/afr-native.js"'));
      assert.ok(html.includes('type="application/ld+json"'));
      assert.ok(html.endsWith("</html>"));
      if (p.startsWith("/en/")) {
        assert.equal(CJK_RE.test(html), false, `EN page ${p} must not leak CJK`);
      }
    }

    // 3. HEAD request returns empty body with headers preserved
    const headRes = await resolveWorkerNativeHtmlResponse(
      new Request("https://radar.aibuildon.com/en/about", { method: "HEAD" }),
      { cssHrefs }
    );
    assert.ok(headRes);
    assert.equal(headRes.status, 200);
    assert.equal(await headRes.text(), "");

    // 4. Signal detail canonical 200, legacy short-link 308 (preserving query string), and invalid 404
    const sigRes = await resolveWorkerNativeHtmlResponse(
      new Request(`https://radar.aibuildon.com/en/signal/${canonicalSlug}`),
      { cssHrefs }
    );
    assert.ok(sigRes);
    assert.equal(sigRes.status, 200);
    assert.equal(isMaterializedResponse(sigRes), true);
    const sigHtml = await sigRes.text();
    assert.ok(sigHtml.includes('id="fact-sheet"'));
    assert.ok(sigHtml.includes('id="faq"'));
    assert.equal(CJK_RE.test(sigHtml), false);

    if (canonicalSlug !== sampleItem.id) {
      const legacyRes = await resolveWorkerNativeHtmlResponse(
        new Request(
          `https://radar.aibuildon.com/zh/signal/${sampleItem.id}?utm_source=test`
        ),
        { cssHrefs }
      );
      assert.ok(legacyRes);
      assert.equal(legacyRes.status, 308);
      assert.equal(isMaterializedResponse(legacyRes), true);
      assert.equal(
        legacyRes.headers.get("location"),
        `/zh/signal/${encodeURIComponent(canonicalSlug)}?utm_source=test`
      );
    }

    const sig404 = await resolveWorkerNativeHtmlResponse(
      new Request("https://radar.aibuildon.com/en/signal/sig-nonexistent999"),
      { cssHrefs }
    );
    assert.ok(sig404);
    assert.equal(sig404.status, 404);
    assert.equal(isMaterializedResponse(sig404), true);

    // 5. Topic Hub, Source Hub, Daily Archive 200 & 404
    const topicSlug = sampleItem.topics?.[0] ?? "ai-agents";
    const topicRes = await resolveWorkerNativeHtmlResponse(
      new Request(`https://radar.aibuildon.com/en/topic/${topicSlug}`),
      { cssHrefs }
    );
    assert.ok(topicRes);
    assert.equal(topicRes.status, 200);
    const topicHtml = await topicRes.text();
    assert.ok(topicHtml.includes("<table"));
    assert.equal(CJK_RE.test(topicHtml), false);

    const topic404 = await resolveWorkerNativeHtmlResponse(
      new Request("https://radar.aibuildon.com/en/topic/not-a-topic"),
      { cssHrefs }
    );
    assert.ok(topic404);
    assert.equal(topic404.status, 404);

    const sourceRes = await resolveWorkerNativeHtmlResponse(
      new Request(`https://radar.aibuildon.com/en/source/${sampleItem.sourcePlatform}`),
      { cssHrefs }
    );
    assert.ok(sourceRes);
    assert.equal(sourceRes.status, 200);
    assert.equal(CJK_RE.test(await sourceRes.text()), false);

    const source404 = await resolveWorkerNativeHtmlResponse(
      new Request("https://radar.aibuildon.com/en/source/not-a-source"),
      { cssHrefs }
    );
    assert.ok(source404);
    assert.equal(source404.status, 404);

    const dailyRes = await resolveWorkerNativeHtmlResponse(
      new Request(`https://radar.aibuildon.com/en/daily/${validDate}`),
      { cssHrefs }
    );
    assert.ok(dailyRes);
    assert.equal(dailyRes.status, 200);
    assert.equal(CJK_RE.test(await dailyRes.text()), false);

    const daily404 = await resolveWorkerNativeHtmlResponse(
      new Request("https://radar.aibuildon.com/en/daily/2020-01-01"),
      { cssHrefs }
    );
    assert.ok(daily404);
    assert.equal(daily404.status, 404);

    // 6. Verify wiring in worker/index.ts and static client script presence
    const workerSrc = readFileSync(
      resolve(process.cwd(), "worker/index.ts"),
      "utf8"
    );
    assert.ok(workerSrc.includes("resolveWorkerNativeHtmlResponse"));
    assert.ok(workerSrc.includes('"afr-native.js"'));
    const nativeJs = readFileSync(
      resolve(process.cwd(), "public/afr-native.js"),
      "utf8"
    );
    assert.ok(nativeJs.includes("/api/newsletter/subscribe"));
    assert.ok(nativeJs.includes("/api/feedback"));
    assert.ok(nativeJs.includes("/api/signals/search"));
    // Verify client script parses cleanly without syntax errors
    new Function(nativeJs);
  });

  it("8. prevents 20/20/0/0/0 MRR category starvation on daily archives and keeps legacy v7 cached HTML tabs clickable", async () => {
    setWorkerProdRuntimeForTests(true);

    // Simulate a heavy-MRR archive day: 32 revenue items (score 8.80~9.42),
    // followed by 10 launch (8.10~8.28), 9 pain_point (7.90~8.06), and 9 ai_trend (7.60~7.76) = 60 rows
    const skewedRows = [
      ...Array.from({ length: 32 }, (_, i) =>
        makeNarrowDbRow(`sig-rev-${i}`, {
          dateKey: "2026-12-01",
          category: "revenue",
          score: Number((9.42 - i * 0.02).toFixed(2)),
          platform: "trustmrr",
        })
      ),
      ...Array.from({ length: 10 }, (_, i) =>
        makeNarrowDbRow(`sig-launch-${i}`, {
          dateKey: "2026-12-01",
          category: "launch",
          score: Number((8.28 - i * 0.02).toFixed(2)),
          platform: "producthunt",
        })
      ),
      ...Array.from({ length: 9 }, (_, i) =>
        makeNarrowDbRow(`sig-pain-${i}`, {
          dateKey: "2026-12-01",
          category: "pain_point",
          score: Number((8.06 - i * 0.02).toFixed(2)),
          platform: "reddit",
        })
      ),
      ...Array.from({ length: 9 }, (_, i) =>
        makeNarrowDbRow(`sig-ai-${i}`, {
          dateKey: "2026-12-01",
          category: "ai_trend",
          score: Number((7.76 - i * 0.02).toFixed(2)),
          platform: "github",
        })
      ),
    ];

    const unitSample20 = selectBalancedDailyRows(skewedRows, 20);
    assert.equal(unitSample20.length, 20);
    for (const cat of ["revenue", "launch", "pain_point", "ai_trend"]) {
      assert.ok(
        unitSample20.filter((r) => r.category === cat).length >= 4,
        `Expected >= 4 items for ${cat} under limit=20`
      );
    }

    setDbForTests({
      select() {
        return {
          from() {
            return {
              orderBy() {
                return {
                  limit: async () => [
                    {
                      dateKey: "2026-12-01",
                      scannedCount: 260,
                      selectedCount: skewedRows.length,
                      estimatedReadMinutes: 8,
                      summaryNote: "Archive summary",
                      summaryTranslations: { en: "Archive summary" },
                    },
                  ],
                };
              },
              where() {
                return {
                  orderBy() {
                    return {
                      limit: async (lim: number) => skewedRows.slice(0, lim),
                    };
                  },
                };
              },
            };
          },
        };
      },
    });

    const archivePayload = await getRadarPayload("zh", "2026-12-01", true);
    assert.equal(archivePayload.items.length, WORKER_DAILY_DISPLAY_ITEMS_LIMIT);
    const countsByCat: Record<string, number> = {
      revenue: 0,
      launch: 0,
      pain_point: 0,
      ai_trend: 0,
    };
    for (let i = 0; i < archivePayload.items.length; i++) {
      const it = archivePayload.items[i]!;
      countsByCat[it.category] = (countsByCat[it.category] ?? 0) + 1;
      if (i > 0) {
        assert.ok(
          archivePayload.items[i - 1]!.score >= it.score,
          "Balanced daily items must remain sorted by score DESC"
        );
      }
    }
    assert.ok(countsByCat.revenue! >= 7);
    assert.ok(countsByCat.launch! >= 7);
    assert.ok(countsByCat.pain_point! >= 7);
    assert.ok(countsByCat.ai_trend! >= 7);

    // Verify public/afr-native.js legacy fallback keeps stale v7 HTML (without [data-afr-board]) clickable
    class MockClassList {
      set = new Set<string>();
      constructor(initial = "") {
        for (const t of initial.split(/\s+/)) if (t) this.set.add(t);
      }
      add(...tokens: string[]) {
        for (const t of tokens) if (t) this.set.add(t);
      }
      remove(...tokens: string[]) {
        for (const t of tokens) this.set.delete(t);
      }
      toggle(token: string, force?: boolean) {
        const shouldHave = force === undefined ? !this.set.has(token) : Boolean(force);
        if (shouldHave) this.set.add(token);
        else this.set.delete(token);
        return shouldHave;
      }
      contains(token: string) {
        return this.set.has(token);
      }
    }

    class MockElement {
      attrs = new Map<string, string>();
      classList: MockClassList;
      textContent = "";
      value = "";
      parentElement: MockElement | null = null;
      children: MockElement[] = [];

      constructor(attrs: Record<string, string> = {}, cls = "") {
        for (const [k, v] of Object.entries(attrs)) this.attrs.set(k, v);
        this.classList = new MockClassList(cls);
      }
      getAttribute(k: string) {
        return this.attrs.has(k) ? this.attrs.get(k)! : null;
      }
      setAttribute(k: string, v: string) {
        this.attrs.set(k, String(v));
      }
      hasAttribute(k: string) {
        return this.attrs.has(k);
      }
      matchesSimple(sel: string): boolean {
        const attrExact = sel.match(/^\[([a-z0-9-]+)="([^"]*)"\]$/i);
        if (attrExact) return this.getAttribute(attrExact[1]!) === attrExact[2]!;
        const attrHas = sel.match(/^\[([a-z0-9-]+)\]$/i);
        if (attrHas) return this.hasAttribute(attrHas[1]!);
        return false;
      }
      closest(sel: string): MockElement | null {
        let cur: MockElement | null = this;
        while (cur) {
          if (cur.matchesSimple(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      }
      querySelector(sel: string): MockElement | null {
        return this.querySelectorAll(sel)[0] ?? null;
      }
      querySelectorAll(sel: string): MockElement[] {
        const parts = sel.split(",").map((s) => s.trim());
        const out: MockElement[] = [];
        const visit = (node: MockElement) => {
          for (const ch of node.children) {
            if (parts.some((p) => ch.matchesSimple(p))) out.push(ch);
            visit(ch);
          }
        };
        visit(this);
        return out;
      }
    }

    const makePill = (cat: string, pressed: boolean) =>
      new MockElement(
        {
          "data-afr-filter-cat": cat,
          "data-active-class": "bg-slate-900 text-white",
          "data-idle-class": "bg-white text-slate-600",
          "aria-pressed": pressed ? "true" : "false",
        },
        pressed ? "bg-slate-900 text-white" : "bg-white text-slate-600"
      );

    const makeCard = (id: string, cat: string, isTop: boolean, title: string) => {
      const card = new MockElement({
        id,
        "data-afr-card": "",
        "data-category": cat,
        "data-top-pick": isTop ? "1" : "0",
      });
      const titleEl = new MockElement({ "data-afr-f": "title" });
      titleEl.textContent = title;
      titleEl.parentElement = card;
      card.children.push(titleEl);
      return card;
    };

    // Stale v7 DOM: NO [data-afr-board] anywhere in document!
    const rootDocEl = new MockElement();
    const pillAll = makePill("all", true);
    const pillTop = makePill("top", false);
    const pillRev = makePill("revenue", false);
    const pillLaunch = makePill("launch", false);
    const cardRev = makeCard("sig-1", "revenue", true, "Stripe MRR SaaS");
    const cardPain = makeCard("sig-2", "pain_point", false, "Shopify Merchant Pain");
    const emptyEl = new MockElement({ "data-afr-empty-filter": "" }, "hidden");

    const allNodes = [
      pillAll,
      pillTop,
      pillRev,
      pillLaunch,
      cardRev,
      cardPain,
      emptyEl,
    ];
    for (const n of allNodes) {
      n.parentElement = rootDocEl;
      rootDocEl.children.push(n);
    }

    const docListeners: Record<string, Array<(e: unknown) => void>> = {};
    const sandbox = {
      Element: MockElement,
      HTMLFormElement: class {},
      URL,
      URLSearchParams,
      setTimeout,
      clearTimeout,
      localStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      },
      navigator: {},
      document: {
        readyState: "complete",
        cookie: "",
        body: new MockElement({
          "data-locale": "zh",
          "data-site-url": "https://radar.aibuildon.com",
        }),
        documentElement: new MockElement(),
        getElementById: (id: string) =>
          allNodes.find((n) => n.getAttribute("id") === id) ?? null,
        querySelector: (sel: string) => rootDocEl.querySelector(sel),
        querySelectorAll: (sel: string) => rootDocEl.querySelectorAll(sel),
        addEventListener: (ev: string, fn: (e: unknown) => void) => {
          (docListeners[ev] ??= []).push(fn);
        },
      },
      window: {
        location: {
          href: "https://radar.aibuildon.com/zh/daily/2026-12-01",
          origin: "https://radar.aibuildon.com",
          protocol: "https:",
          pathname: "/zh/daily/2026-12-01",
          search: "",
          hash: "",
        },
        history: {
          state: null,
          replaceState: (_st: unknown, _t: string, nextHref: string) => {
            const u = new URL(nextHref, "https://radar.aibuildon.com");
            sandbox.window.location.pathname = u.pathname;
            sandbox.window.location.search = u.search;
            sandbox.window.location.href = u.toString();
          },
        },
        matchMedia: () => ({ matches: false }),
        addEventListener: () => {},
      },
    };

    const nativeJs = readFileSync(
      resolve(process.cwd(), "public/afr-native.js"),
      "utf8"
    );
    vm.runInNewContext(nativeJs, sandbox);

    const click = (el: MockElement) => {
      for (const fn of docListeners.click ?? []) fn({ target: el });
    };

    // Click "搞钱实战 & MRR" (revenue): hides pain_point card, highlights revenue pill
    click(pillRev);
    assert.equal(pillRev.getAttribute("aria-pressed"), "true");
    assert.equal(pillAll.getAttribute("aria-pressed"), "false");
    assert.equal(cardRev.classList.contains("hidden"), false);
    assert.equal(cardPain.classList.contains("hidden"), true);
    assert.equal(emptyEl.classList.contains("hidden"), true);
    assert.equal(sandbox.window.location.search, "?tab=revenue");

    // Click "新品首发" (launch, 0 items): hides all cards and reveals empty state
    click(pillLaunch);
    assert.equal(pillLaunch.getAttribute("aria-pressed"), "true");
    assert.equal(cardRev.classList.contains("hidden"), true);
    assert.equal(cardPain.classList.contains("hidden"), true);
    assert.equal(emptyEl.classList.contains("hidden"), false);

    // Click "全部信号" (all): restores all cards and hides empty state
    click(pillAll);
    assert.equal(pillAll.getAttribute("aria-pressed"), "true");
    assert.equal(cardRev.classList.contains("hidden"), false);
    assert.equal(cardPain.classList.contains("hidden"), false);
    assert.equal(emptyEl.classList.contains("hidden"), true);
    assert.equal(sandbox.window.location.search, "");
  });
});
