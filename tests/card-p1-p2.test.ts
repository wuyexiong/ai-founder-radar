import "./helpers/env-guard";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { SignalDetailActions } from "../src/components/islands/SignalDetailActions";
import { setD1ForTests } from "../src/db/d1";
import { HREFLANG_MAP, LOCALES } from "../src/i18n/config";
import { buildDetailActionsIslandCopy } from "../src/i18n/island-copy";
import {
  distillRawItem,
  setDistillerTimingScaleForTests,
} from "../src/lib/ai-distiller";
import type { D1SignalWriteRecord } from "../src/lib/d1-write-helpers";
import { buildIndexNowUrlList } from "../src/lib/revalidate";
import {
  buildSignalDetailJsonLd,
  buildSignalDetailMetadata,
} from "../src/lib/seo";
import {
  enforceStrictMetricType,
  formatSignalAgeBadge,
  resolveSignalLinks,
} from "../src/lib/signal-meta";
import {
  clearSignalsRepoMemoryCache,
  getIndexableSignalEntries,
  getSignalDetailPayload,
  isValidSignalId,
  RECENT_CORPUS_CACHE_LIMIT,
  resolveSignalDetailPayload,
  SITEMAP_SIGNALS_LIMIT,
  trimSignalDetailPayloadForClient,
} from "../src/lib/signals-repo";
import {
  buildSignalDetailUrl,
  buildSignalSeoSlug,
  extractCanonicalSignalId,
} from "../src/lib/utils";
import {
  installFetchMock,
  jsonResponse,
  resetOfflineTestGuard,
  withEnv,
} from "./helpers/env-guard";
import { createTestD1, createTestWorkerHarness } from "./helpers/mock-db";

const CJK_RE = /[\u4e00-\u9fff\u3040-\u30ff]/;
const PNG_MAGIC_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

describe("Card P1/P2 Evolution: Strict Green Badge, Lifecycle Age, Dual Links & D1 Signal Detail", () => {
  beforeEach(() => {
    resetOfflineTestGuard();
    setD1ForTests(null);
    clearSignalsRepoMemoryCache();
    setDistillerTimingScaleForTests(0);
  });

  afterEach(() => {
    setDistillerTimingScaleForTests(1);
    setD1ForTests(null);
    clearSignalsRepoMemoryCache();
    resetOfflineTestGuard();
  });

  describe("1. Strict Emerald Revenue Badge Guardrail (enforceStrictMetricType & distillRawItem)", () => {
    it("downgrades unit pricing ($9/mo, $79 LTD), upvote badges, pain complaints, and GitHub stars from revenue to heat/pain", async () => {
      assert.equal(
        enforceStrictMetricType({
          category: "launch",
          proposedMetricType: "revenue",
          sourcePlatform: "producthunt",
          metricsBadge: "$9/mo",
          rawMetric: "PH Top #1",
          businessSignal: "Priced at $9/mo or $79 LTD.",
          title: "SnapInvoice — Receipt OCR tool",
        }),
        "heat"
      );

      assert.equal(
        enforceStrictMetricType({
          category: "launch",
          proposedMetricType: "revenue",
          sourcePlatform: "hackernews",
          metricsBadge: "▲ 318 HN",
          rawMetric: "▲ 318 HN",
          businessSignal: "$12/mo pro export tier.",
          title: "Show HN: Zero-server WebGPU background remover",
        }),
        "heat"
      );

      assert.equal(
        enforceStrictMetricType({
          category: "pain_point",
          proposedMetricType: "revenue",
          sourcePlatform: "reddit",
          metricsBadge: "💬 186 Pain",
          rawMetric: "💬 186 · ▲ 95",
          businessSignal: "30+ owners willing to pay $49-$99 one-off.",
          title: "Looking for flat-rate Calendly alternative",
        }),
        "pain"
      );

      assert.equal(
        enforceStrictMetricType({
          category: "ai_trend",
          proposedMetricType: "revenue",
          sourcePlatform: "github",
          metricsBadge: "★ 14.1k (+908 today)",
          rawMetric: "★ 14.1k (+908 今日)",
        }),
        "heat"
      );

      assert.equal(
        enforceStrictMetricType({
          category: "revenue",
          proposedMetricType: "revenue",
          sourcePlatform: "trustmrr",
          metricsBadge: "$14.5k MRR",
          rawMetric: "MRR $14.5k",
        }),
        "revenue"
      );
      assert.equal(
        enforceStrictMetricType({
          category: "revenue",
          proposedMetricType: "heat",
          sourcePlatform: "acquire",
          metricsBadge: "ARR $120k",
          rawMetric: "ARR $120k",
        }),
        "revenue"
      );

      await withEnv({ GEMINI_API_KEY: "fake_strict_badge_key" }, async () => {
        const mock = installFetchMock(() =>
          jsonResponse({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        category: "launch",
                        metricType: "revenue",
                        score: 8.4,
                        metricsBadge: "$9/mo",
                        zh: {
                          title: "截图转报销单工具上线",
                          whatItIs: "自动识别电子收据。",
                          businessSignal: "定价 $9/月 或 $79 买断。",
                          indieTakeaway: "切财务软件导入桥接。",
                          metricsBadge: "$9/mo",
                          tags: ["#SaaS"],
                        },
                        en: {
                          title: "Screenshot to QuickBooks Tool Launches",
                          whatItIs: "Extracts receipt fields.",
                          businessSignal: "$9/mo or $79 LTD.",
                          indieTakeaway: "Build accounting bridges.",
                          metricsBadge: "$9/mo",
                          tags: ["#SaaS"],
                        },
                        ja: {
                          title: "領収書OCRツールが公開",
                          whatItIs: "レシート自動認識。",
                          businessSignal: "月額$9または買切$79。",
                          indieTakeaway: "会計連携を狙う。",
                          metricsBadge: "$9/mo",
                          tags: ["#SaaS"],
                        },
                      }),
                    },
                  ],
                },
              },
            ],
          })
        );

        try {
          const distilled = await distillRawItem(
            {
              title: "SnapInvoice — Receipt OCR",
              summary:
                "Turn screenshots into QuickBooks CSV. Pricing starts at $9/mo.",
              url: "https://www.producthunt.com/products/snapinvoice",
              sourcePlatform: "producthunt",
              sourceSublabel: "PH Top #1",
              rawMetric: "PH 今日推荐 #1",
              publishedAt: "2026-11-24T01:00:00.000Z",
              launchMeta: {
                productUrl: "https://snapinvoice.app",
                discussionUrl:
                  "https://www.producthunt.com/products/snapinvoice",
              },
            },
            "2026-11-24",
            0
          );

          assert.equal(distilled.item.metricType, "heat");
          assert.equal(distilled.item.productUrl, "https://snapinvoice.app/");
          assert.equal(
            distilled.item.discussionUrl,
            "https://www.producthunt.com/products/snapinvoice"
          );
          assert.deepEqual(distilled.item.translations?._meta, {
            productUrl: "https://snapinvoice.app",
            discussionUrl: "https://www.producthunt.com/products/snapinvoice",
          });
        } finally {
          mock.restore();
        }
      });
    });
  });

  describe("2. Lifecycle Age Badge & Dual Outbound Link Resolution (signal-meta.ts)", () => {
    it("formats App Store & GitHub lifecycle age badges deterministically across all 4 locales with zero EN CJK leaks", () => {
      for (const locale of LOCALES) {
        const appNew = formatSignalAgeBadge({
          locale,
          sourcePlatform: "appstore",
          dateKey: "2026-11-24",
          publishedAt: "2026-11-10T00:00:00Z",
          meta: {
            ageMonths: 0,
            releaseYear: 2026,
            ageKind: "appstore_release",
          },
        });
        const appMonths = formatSignalAgeBadge({
          locale,
          sourcePlatform: "appstore",
          dateKey: "2026-11-24",
          publishedAt: "2026-07-24T00:00:00Z",
          meta: {
            ageMonths: 4,
            releaseYear: 2026,
            ageKind: "appstore_release",
          },
        });
        const appYears = formatSignalAgeBadge({
          locale,
          sourcePlatform: "appstore",
          dateKey: "2026-11-24",
          publishedAt: "2023-05-01T00:00:00Z",
          meta: {
            ageMonths: 42,
            releaseYear: 2023,
            ageKind: "appstore_release",
          },
        });
        const repoBreakout = formatSignalAgeBadge({
          locale,
          sourcePlatform: "github",
          dateKey: "2026-11-24",
          publishedAt: "2026-11-21T10:00:00Z",
          rawSublabel: "GitHub 7日新锐",
        });

        assert.ok(appNew && appNew.length > 0);
        assert.ok(appMonths && appMonths.includes("4"));
        assert.ok(appYears && appYears.includes("2023"));
        assert.ok(repoBreakout && repoBreakout.length > 0);

        if (locale === "en") {
          const allEn = `${appNew} ${appMonths} ${appYears} ${repoBreakout}`;
          assert.equal(
            CJK_RE.test(allEn),
            false,
            `CJK leaked in EN ageBadge: ${allEn}`
          );
        }
      }
    });

    it("resolves productUrl vs discussionUrl cleanly, deduplicates identical URLs, and blocks javascript: schemes", () => {
      const hnBoth = resolveSignalLinks({
        sourcePlatform: "hackernews",
        sourceUrl: "https://bgstudio.dev",
        meta: {
          productUrl: "https://bgstudio.dev",
          discussionUrl: "https://news.ycombinator.com/item?id=42000001",
        },
      });
      assert.equal(hnBoth.productUrl, "https://bgstudio.dev/");
      assert.equal(
        hnBoth.discussionUrl,
        "https://news.ycombinator.com/item?id=42000001"
      );

      const hnLegacyExternal = resolveSignalLinks({
        sourcePlatform: "hackernews",
        sourceUrl: "https://legacy-saas.io",
      });
      assert.equal(hnLegacyExternal.productUrl, "https://legacy-saas.io/");
      assert.equal(hnLegacyExternal.discussionUrl, null);

      const deduped = resolveSignalLinks({
        sourcePlatform: "trustmrr",
        sourceUrl: "https://trustmrr.com/startup/acme",
        meta: {
          productUrl: "https://trustmrr.com/startup/acme?utm_source=test",
          discussionUrl: "https://trustmrr.com/startup/acme/",
        },
      });
      assert.equal(deduped.productUrl, null);
      assert.equal(deduped.discussionUrl, "https://trustmrr.com/startup/acme/");

      const hostile = resolveSignalLinks({
        sourcePlatform: "reddit",
        sourceUrl: "https://www.reddit.com/r/SaaS/comments/123",
        meta: {
          productUrl: "javascript:alert(1)",
          discussionUrl: "data:text/html,<script>alert(1)</script>",
        },
      });
      assert.equal(hostile.productUrl, null);
      assert.equal(
        hostile.discussionUrl,
        "https://www.reddit.com/r/SaaS/comments/123"
      );
    });
  });

  describe("3. Standalone Signal Detail Resolution, 308 Redirects, JSON-LD & Static OG Image", () => {
    it("resolves 4-locale signal detail payloads, semantic slugs, Hono 308 legacy redirects, Article + FAQPage JSON-LD, and offline PNG OG cards", async () => {
      assert.equal(isValidSignalId("sig-20261123-02"), true);
      assert.equal(isValidSignalId("../etc/passwd"), false);
      assert.equal(isValidSignalId(""), false);

      const sampleSlug = buildSignalSeoSlug({
        id: "sig-20261123-02",
        titleOrig: "Show HN: Multi-sig Stripe billing recovery tool",
        metricsBadge: "$14.2k MRR",
      });
      assert.equal(
        sampleSlug,
        "multi-stripe-billing-recovery-tool-14-2k-mrr-sig-20261123-02"
      );
      assert.equal(extractCanonicalSignalId(sampleSlug), "sig-20261123-02");
      assert.equal(
        extractCanonicalSignalId("sig-20261123-02"),
        "sig-20261123-02"
      );
      assert.equal(extractCanonicalSignalId("../etc/passwd"), null);
      assert.equal(
        buildSignalSeoSlug({
          id: "sig-pure-cjk-01",
          titleOrig: "纯中文无英文字母标题",
        }),
        "sig-pure-cjk-01"
      );

      assert.equal(
        buildSignalDetailUrl({
          siteUrl: "https://radar.aibuildon.com/",
          locale: "zh",
          signalId: "sig-20261123-02",
          utmSource: "share_brief",
        }),
        "https://radar.aibuildon.com/zh/signal/sig-20261123-02?utm_source=share_brief"
      );

      assert.equal(SITEMAP_SIGNALS_LIMIT, 5000);
      const worker = createTestWorkerHarness();

      for (const locale of LOCALES) {
        const payload = await getSignalDetailPayload(locale, "sig-20261123-02");
        assert.ok(payload, `Expected detail payload for ${locale}`);
        assert.equal(payload.item.id, "sig-20261123-02");
        const expectedSlug = payload.item.slug!;
        assert.ok(
          expectedSlug.includes("snapinvoice") &&
            expectedSlug.endsWith("-sig-20261123-02")
        );
        assert.equal(payload.item.productUrl, "https://snapinvoice.app/");
        assert.equal(
          payload.item.discussionUrl,
          "https://www.producthunt.com/"
        );
        assert.ok(payload.relatedItems.length >= 3);
        assert.equal(
          payload.relatedItems.some((r) => r.id === "sig-20261123-02"),
          false,
          "relatedItems must exclude current signal itself"
        );

        const meta = buildSignalDetailMetadata({
          locale,
          item: payload.item,
        });
        assert.equal(
          meta.alternates.canonical,
          `https://radar.aibuildon.com/${locale}/signal/${expectedSlug}`
        );
        assert.equal(
          meta.alternates.languages[HREFLANG_MAP[locale]],
          `https://radar.aibuildon.com/${locale}/signal/${expectedSlug}`
        );
        assert.equal(
          meta.alternates.languages["x-default"],
          `https://radar.aibuildon.com/en/signal/${expectedSlug}`
        );
        assert.ok(
          meta.openGraph.images[0].url.startsWith(
            "https://radar.aibuildon.com/og-card-"
          ) && meta.openGraph.images[0].url.endsWith(".png")
        );
        assert.equal(
          meta.twitter.images[0],
          meta.openGraph.images[0].url
        );

        // Legacy short ID /:locale/signal/sig-20261123-02 triggers 308 permanent redirect via Hono gateway
        const shortRes = await worker.fetch(
          `/${locale}/signal/sig-20261123-02`
        );
        assert.equal(shortRes.status, 308);
        assert.equal(
          shortRes.headers.get("location"),
          `/${locale}/signal/${expectedSlug}`
        );

        const trimmed = trimSignalDetailPayloadForClient(payload);
        const actionsHtml = renderToString(
          h(SignalDetailActions, {
            section: "actions",
            locale,
            item: trimmed.item,
            copy: buildDetailActionsIslandCopy(locale),
          })
        );
        assert.ok(actionsHtml.includes('href="https://snapinvoice.app/"'));
        assert.equal(actionsHtml.includes("sponsored"), false);
        if (locale === "en") {
          assert.equal(
            CJK_RE.test(actionsHtml),
            false,
            "English SignalDetailActions must contain zero CJK characters"
          );
        }
      }

      const enPayload = (await getSignalDetailPayload("en", "sig-20261123-06"))!;
      assert.equal(enPayload.item.ageBadge, "Launched 4mo ago");
      const jsonLd = buildSignalDetailJsonLd({
        locale: "en",
        item: {
          ...enPayload.item,
          sourceUrl: "javascript:alert(1)",
          productUrl: "javascript:void(0)",
        },
      });
      assert.equal(jsonLd["@graph"].length, 4);
      assert.equal(jsonLd["@graph"][1]["@type"], "BreadcrumbList");
      assert.equal(jsonLd["@graph"][2]["@type"], "Article");
      assert.equal(jsonLd["@graph"][3]["@type"], "FAQPage");
      assert.equal(
        (jsonLd["@graph"][3] as { mainEntity: unknown[] }).mainEntity.length,
        3
      );
      assert.equal(
        CJK_RE.test(JSON.stringify(jsonLd)),
        false,
        "English SignalDetail JSON-LD (including FAQPage) must have zero CJK leaks"
      );
      assert.equal(JSON.stringify(jsonLd).includes("javascript:"), false);

      const directMeta = buildSignalDetailMetadata({
        locale: "en",
        item: enPayload.item,
      });
      assert.ok(String(directMeta.title).includes("[$22k/mo IAP]"));

      const ogRes = await worker.fetch(
        `/og/zh/signal/${enPayload.item.slug}`
      );
      assert.equal(ogRes.status, 200);
      assert.match(ogRes.headers.get("content-type") ?? "", /image\/png/);
      const ogBytes = new Uint8Array(await ogRes.arrayBuffer());
      assert.ok(ogBytes.byteLength > 5_000);
      assert.deepEqual(Array.from(ogBytes.slice(0, 8)), PNG_MAGIC_BYTES);

      const indexNowUrls = buildIndexNowUrlList({
        siteUrl: "https://radar.aibuildon.com",
        dateKey: "2026-11-24",
        items: [
          {
            id: "sig-new-alpha1",
            score: 9.1,
            titleZh: "Stripe 催款插件",
            titleOrig: "Stripe Dunning SaaS",
            whatItIs: "自动挽回失败订单",
            businessSignal: "$12k MRR",
            indieTakeaway: "ROI 清晰",
            tags: ["#Stripe"],
            sourcePlatform: "trustmrr",
            sourceSublabel: "TrustMRR 实名榜",
          },
        ],
      });
      assert.ok(
        indexNowUrls.includes(
          "https://radar.aibuildon.com/en/signal/stripe-dunning-saas-sig-new-alpha1"
        )
      );
      assert.ok(
        indexNowUrls.includes(
          "https://radar.aibuildon.com/ja/signal/stripe-dunning-saas-sig-new-alpha1"
        )
      );
    });

    it("executes 5-in-1 d1.batch on historical signals beyond 360 rows and unlocks >360 sitemap entries via covering index", async () => {
      const worker = createTestWorkerHarness();
      const missingRes = await worker.fetch("/en/signal/sig-does-not-exist-999");
      assert.equal(missingRes.status, 404);

      const badLocaleRes = await worker.fetch("/fr/signal/sig-20261123-01");
      assert.equal(badLocaleRes.status, 404);

      const testD1 = createTestD1();
      const records: D1SignalWriteRecord[] = Array.from(
        { length: RECENT_CORPUS_CACHE_LIMIT },
        (_, idx) => ({
          id: `sig-cache-${idx}`,
          dateKey: "2026-11-24",
          titleZh: `缓存信号 ${idx}`,
          titleOrig: `Cached Signal ${idx}`,
          category: "revenue",
          whatItIs: "SaaS workflow",
          businessSignal: "$5k MRR",
          indieTakeaway: "Niche wedge",
          metricsBadge: "$5k MRR",
          metricType: "revenue",
          tags: ["#MicroSaaS"],
          score: 8.1,
          isTopPick: false,
          sourcePlatform: "trustmrr",
          sourceSublabel: "TrustMRR 实名榜",
          sourceUrl: `https://trustmrr.com/startup/c-${idx}`,
          publishedAt: "2026-11-24T02:00:00Z",
        })
      );
      records.push({
        id: "sig-deep-archive-001",
        dateKey: "2026-05-10",
        titleZh: "早期归档 SaaS 案例",
        titleOrig: "Early Archive SaaS Case",
        category: "revenue",
        whatItIs: "Automated invoicing",
        businessSignal: "$19k MRR",
        indieTakeaway: "Focus on SMB billing",
        metricsBadge: "$19k MRR",
        metricType: "revenue",
        tags: ["#Stripe"],
        translations: {
          en: {
            title: "Early Archive SaaS Case",
            whatItIs: "Automated invoicing",
            businessSignal: "$19k MRR",
            indieTakeaway: "Focus on SMB billing",
            metricsBadge: "$19k MRR",
            tags: ["#Stripe"],
          },
          _meta: {
            productUrl: "https://earlybilling.io",
            discussionUrl: "https://trustmrr.com/startup/earlybilling",
          },
        },
        score: 9.0,
        isTopPick: true,
        sourcePlatform: "trustmrr",
        sourceSublabel: "TrustMRR 实名榜",
        sourceUrl: "https://trustmrr.com/startup/earlybilling",
        publishedAt: "2026-05-10T02:00:00Z",
      });

      await testD1.seedSignals(records);
      setD1ForTests(testD1.executor);
      testD1.resetStats();

      const pageRes = await resolveSignalDetailPayload("en", "sig-deep-archive-001");
      assert.equal(pageRes.status, "redirect");
      assert.equal(testD1.stats.batchCount, 1, "Detail lookup executes in 1 d1.batch");
      assert.equal(testD1.stats.queryCount, 0);

      const canonicalRes = await resolveSignalDetailPayload(
        "en",
        pageRes.canonicalSlug
      );
      assert.equal(canonicalRes.status, "ok");
      assert.equal(canonicalRes.payload.item.title, "Early Archive SaaS Case");
      assert.equal(
        canonicalRes.payload.item.productUrl,
        "https://earlybilling.io/"
      );
      assert.equal(
        canonicalRes.payload.item.discussionUrl,
        "https://trustmrr.com/startup/earlybilling"
      );

      const allIndexed = await getIndexableSignalEntries();
      assert.equal(allIndexed.length, RECENT_CORPUS_CACHE_LIMIT + 1);
      assert.ok(
        allIndexed.some(
          (entry) =>
            entry.id === "sig-deep-archive-001" &&
            entry.slug ===
              "early-archive-saas-case-19k-mrr-sig-deep-archive-001"
        )
      );
    });
  });
});
