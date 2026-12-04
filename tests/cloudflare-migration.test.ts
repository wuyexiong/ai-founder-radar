import "./helpers/env-guard";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, it } from "node:test";
import SignalDetailPage from "../src/app/(localized)/[locale]/signal/[id]/page";
import { POST as feedbackPost } from "../src/app/api/feedback/route";
import { POST as newsletterSubscribePost } from "../src/app/api/newsletter/subscribe/route";
import { POST as revalidatePost } from "../src/app/api/revalidate/route";
import { GET as searchSignalsGet } from "../src/app/api/signals/search/route";
import manifest from "../src/app/manifest";
import { GET as getSignalMarkdownTwin } from "../src/app/md/[...slug]/route";
import robots from "../src/app/robots";
import {
  isWorkersRuntime,
  runWithRequestScope,
  setDbForTests,
} from "../src/db";
import type { signalItems } from "../src/db/schema";
import { LOCALES } from "../src/i18n/config";
import {
  EDGE_CACHE_HOME_SCHEMA_VERSION,
  EDGE_CACHE_SCHEMA_VERSION,
  EDGE_TTL_12_HOURS,
  EDGE_TTL_30_DAYS,
  EDGE_TTL_SEARCH,
  EDGE_VARIANT_CDN_CACHE_CONTROL,
  EDGE_VARIANT_CLIENT_CACHE_CONTROL,
  EDGE_VARIANT_VARY,
  expandEdgePurgeUrls,
  purgeCloudflareZoneUrls,
  purgeEdgeCachePaths,
  resolveEdgeCachePolicy,
  resolveEdgeCacheSchemaVersion,
  setEdgeCacheForTests,
  type EdgeCacheLike,
} from "../src/lib/edge-cache";
import { resetFeedbackRateLimitForTests } from "../src/lib/feedback";
import {
  MAX_DAILY_CONFIRM_EMAILS,
  resetSubscribeRateLimitForTests,
  sendDailyNewsletterDigests,
} from "../src/lib/newsletter";
import {
  clearSignalsRepoMemoryCache,
  getLatestDailyOverview,
  getSeoHubIndex,
  getSignalDetailPayload,
  resetSearchRateLimitForTests,
  resolveSignalCanonicalSlugById,
  resolveSignalRecordById,
  SEARCH_MAX_REQUESTS_PER_WINDOW,
} from "../src/lib/signals-repo";
import type { SignalItem } from "../src/types/signal";
import { createMockNewsletterDb } from "./helpers/mock-db";
import {
  buildSitemapShardEntries,
  listSitemapShards,
} from "../src/lib/sitemaps";
import {
  executeWatchdogCheck,
  resolveScheduledWatchdogMode,
  WATCHDOG_CRON_SCHEDULE,
} from "../src/lib/watchdog";
import {
  buildAlertRequestInit,
  detectAlertChannel,
  isSafeAlertWebhookUrl,
  sendOpsAlert,
} from "../src/lib/ops-alert";
import {
  CLOUDFLARE_PUBLISHER_CRON,
  hasCompletedUsNightSupplement,
} from "../src/lib/sync-schedule";
import {
  deriveTraditionalFieldsLight,
  toTraditionalTwLight,
} from "../src/lib/zh-tw-light";
import { middleware } from "../src/middleware";
import {
  installFetchMock,
  jsonResponse,
  resetOfflineTestGuard,
  withEnv,
} from "./helpers/env-guard";

type SignalDbRow = typeof signalItems.$inferSelect;

const CJK_RE = /[\u4e00-\u9fff\u3040-\u30ff]/;

describe("Cloudflare Workers $0 Migration & SEO/GEO Lossless Regression Suite", () => {
  beforeEach(() => {
    resetOfflineTestGuard();
    setDbForTests(null);
    setEdgeCacheForTests(null);
    clearSignalsRepoMemoryCache();
    resetSubscribeRateLimitForTests();
    resetFeedbackRateLimitForTests();
    resetSearchRateLimitForTests();
  });

  afterEach(() => {
    setDbForTests(null);
    setEdgeCacheForTests(null);
    clearSignalsRepoMemoryCache();
    resetSearchRateLimitForTests();
    resetOfflineTestGuard();
  });

  it("1. fixes Google-indexed legacy hex short URL (/en/signal/sig-2726cc13d178) via DB PK lookup -> 308 Permanent Redirect & fast-404s invalid locales/scanners", async () => {
    // Edge fast-404 on invalid locale prefixes & common scanner paths
    for (const scannerPath of [
      "/fr",
      "/fr/signal/sig-2726cc13d178",
      "/de/daily/2026-11-23",
      "/fr/signal/sig-2726cc13d178.md",
      "/wp-admin",
      "/wp-login.php",
      "/.env",
      "/xmlrpc.php",
      "/en/wp-admin",
      "/zh/signal/../../etc/passwd",
    ]) {
      const res = middleware(
        new NextRequest(`https://radar.aibuildon.com${scannerPath}`)
      );
      assert.equal(
        res.status,
        404,
        `Expected middleware fast 404 on ${scannerPath}`
      );
      assert.equal(res.headers.get("x-robots-tag"), "noindex");
    }

    // Valid short URL passes middleware cleanly without blocking
    const passRes = middleware(
      new NextRequest("https://radar.aibuildon.com/en/signal/sig-2726cc13d178")
    );
    assert.equal(passRes.status, 200);
    assert.equal(passRes.headers.get("location"), null);

    // Simulate a legacy DB signal (even when corpus has < 360 rows!) and verify 308 redirect to semantic slug across all 4 locales
    const now = new Date("2026-11-20T01:00:00Z");
    const legacyRow: SignalDbRow = {
      id: "sig-2726cc13d178",
      dateKey: "2026-11-20",
      titleZh: "FormFlow：极简表单转 Notion 自动化工具达到 $9.5k MRR",
      titleOrig: "FormFlow — Minimalist form-to-Notion sync hits $9.5k MRR",
      category: "revenue",
      whatItIs: "Syncs custom HTML forms into Notion databases in real time.",
      businessSignal: "$15/mo flat plan at $9.5k MRR with zero paid ads.",
      indieTakeaway: "Solve one specific Notion integration pain cleanly.",
      metricsBadge: "$9.5k MRR",
      metricType: "revenue",
      tags: ["#MicroSaaS", "#Notion"],
      topics: [],
      seoSlug: "",
      translations: {
        en: {
          title: "FormFlow form-to-Notion sync hits $9.5k MRR",
          whatItIs: "Syncs custom HTML forms into Notion databases in real time.",
          businessSignal: "$15/mo flat plan at $9.5k MRR with zero paid ads.",
          indieTakeaway: "Solve one specific Notion integration pain cleanly.",
          metricsBadge: "$9.5k MRR",
          tags: ["#MicroSaaS", "#Notion"],
        },
      },
      score: 9.1,
      isTopPick: true,
      sourcePlatform: "trustmrr",
      sourceSublabel: "TrustMRR 实名榜",
      sourceUrl: "https://trustmrr.com/startup/formflow",
      publishedAt: now,
      createdAt: now,
    };

    // Mock DB where recent corpus returns 1 unrelated row (< 360) and PK where() returns legacyRow
    const unrelatedRow: SignalDbRow = {
      ...legacyRow,
      id: "sig-recent-only-01",
      titleOrig: "Recent SaaS Launch",
      sourceUrl: "https://trustmrr.com/startup/recent",
    };

    setDbForTests({
      select() {
        return {
          from() {
            return {
              orderBy() {
                return {
                  limit: async () => [unrelatedRow],
                };
              },
              where() {
                return {
                  orderBy() {
                    return {
                      limit: async () => [legacyRow],
                    };
                  },
                };
              },
            };
          },
        };
      },
    });

    const enResolved = await getSignalDetailPayload("en", "sig-2726cc13d178");
    assert.ok(enResolved);
    const expectedSemanticSlug = enResolved.item.slug!;
    assert.ok(
      expectedSemanticSlug.startsWith("formflow-") &&
        expectedSemanticSlug.endsWith("-sig-2726cc13d178")
    );

    for (const locale of LOCALES) {
      await assert.rejects(
        () =>
          SignalDetailPage({
            params: Promise.resolve({ locale, id: "sig-2726cc13d178" }),
          }),
        (err: unknown) => {
          const digest = (err as { digest?: string })?.digest ?? "";
          return (
            digest.includes("NEXT_REDIRECT") &&
            digest.includes(`/${locale}/signal/${expectedSemanticSlug}`) &&
            digest.includes("308")
          );
        }
      );

      // Markdown Twin also resolves legacy short ID cleanly with zero EN CJK leaks
      const mdRes = await getSignalMarkdownTwin(
        new NextRequest(
          `https://radar.aibuildon.com/md/${locale}/signal/sig-2726cc13d178`
        ),
        {
          params: Promise.resolve({
            slug: [locale, "signal", "sig-2726cc13d178"],
          }),
        }
      );
      assert.equal(mdRes.status, 200);
      assert.equal(
        mdRes.headers.get("cache-control"),
        "public, s-maxage=2592000, stale-while-revalidate=2592000"
      );
      const mdBody = await mdRes.text();
      assert.ok(mdBody.includes("FormFlow"));
      if (locale === "en") {
        assert.equal(CJK_RE.test(mdBody), false);
      }
    }
  });

  it("2. enforces 10ms CPU / 128MB memory guardrails: zero next/og or opencc-js in Web runtime + lightweight zh-TW fallback", () => {
    for (const runtimeFile of [
      "src/lib/og-renderer.tsx",
      "src/app/og/[...slug]/route.ts",
      "src/app/opengraph-image/route.ts",
      "src/lib/signals-repo.ts",
      "src/lib/localize-sublabel.ts",
      "src/lib/newsletter.ts",
    ]) {
      const code = readFileSync(resolve(process.cwd(), runtimeFile), "utf8");
      assert.equal(
        /from\s+["']next\/og["']/.test(code),
        false,
        `${runtimeFile} must not import next/og`
      );
      assert.equal(
        /from\s+["'](?:opencc-js|@\/lib\/zh-convert)["']/.test(code),
        false,
        `${runtimeFile} must not import opencc-js / zh-convert`
      );
      assert.equal(
        /\bunstable_cache\s*\(/.test(code),
        false,
        `${runtimeFile} must not call Vercel unstable_cache`
      );
    }

    assert.equal(existsSync(resolve(process.cwd(), "src/app/apple-icon.tsx")), false);
    assert.equal(existsSync(resolve(process.cwd(), "public/apple-icon.png")), true);
    assert.equal(existsSync(resolve(process.cwd(), "public/og-card-en.png")), true);

    const detailViewCode = readFileSync(
      resolve(process.cwd(), "src/components/signal-detail-view.tsx"),
      "utf8"
    );
    assert.equal(
      /from\s+["']@\/(?:lib\/seo|lib\/og-renderer|db)["']/.test(detailViewCode),
      false,
      "SignalDetailView must NOT import server-only @/lib/seo, @/lib/og-renderer, or @/db (prevents postgres/drizzle leak into client/SSR chunks)"
    );

    const converted = deriveTraditionalFieldsLight({
      title: "独立开发的软件与浏览器插件通过程序化数据变现",
      whatItIs: "帮助用户在网络上搜索视频与音频信息",
      businessSignal: "订阅营收 $12k MRR",
      indieTakeaway: "复制在线菜单栏小工具",
      metricsBadge: "$12k MRR",
      tags: ["#独立开发", "#软件变现"],
    });
    assert.ok(converted.title.includes("獨立開發"));
    assert.ok(converted.title.includes("軟體"));
    assert.ok(converted.title.includes("外掛"));
    assert.ok(converted.whatItIs.includes("網路"));
    assert.ok(converted.whatItIs.includes("影片"));
    assert.ok(converted.whatItIs.includes("資訊"));
    assert.equal(toTraditionalTwLight(""), "");
  });

  it("3. enforces Edge Cache TTL tiers, UTM cache-key normalization, caches.default purge, and <=30 batched Cloudflare Zone Purge", async () => {
    // 归档页族保持基线版本，首页族独立抬版：避免表示层升级时把 30 天档归档页连带失效
    assert.equal(EDGE_CACHE_SCHEMA_VERSION, "7");
    assert.equal(EDGE_CACHE_HOME_SCHEMA_VERSION, "10");
    assert.equal(resolveEdgeCacheSchemaVersion("/en"), "10");
    assert.equal(resolveEdgeCacheSchemaVersion("/zh-TW"), "10");
    assert.equal(
      resolveEdgeCacheSchemaVersion("/en/signal/sample-app-sig-1234567890ab"),
      "7"
    );
    assert.equal(resolveEdgeCacheSchemaVersion("/en/daily/2026-12-02"), "7");
    assert.equal(resolveEdgeCacheSchemaVersion("/sitemap.xml"), "7");

    // 30-day tier: signal detail, .md twin, daily archive
    const sigHtmlPolicy = resolveEdgeCachePolicy(
      new Request(
        "https://radar.aibuildon.com/en/signal/formflow-sig-2726cc13d178?utm_source=rss",
        { headers: { accept: "text/html" } }
      )
    );
    assert.equal(sigHtmlPolicy.cacheable, true);
    assert.equal(sigHtmlPolicy.cacheControl, EDGE_TTL_30_DAYS);
    assert.equal(sigHtmlPolicy.clientCacheControl, EDGE_TTL_30_DAYS);
    assert.equal(sigHtmlPolicy.cdnCacheControl, EDGE_TTL_30_DAYS);
    assert.equal(sigHtmlPolicy.isHeaderNegotiatedVariant, false);
    assert.equal(
      sigHtmlPolicy.cacheKeyRequest?.url,
      "https://radar.aibuildon.com/en/signal/formflow-sig-2726cc13d178"
    );

    // Content-negotiated Markdown vs RSC vs HTML produce distinct cache keys
    // AND isolate outer CDN cache headers (CDN-Cache-Control: no-store) while keeping internal Cache API TTLs
    const sigMdPolicy = resolveEdgeCachePolicy(
      new Request(
        "https://radar.aibuildon.com/en/signal/formflow-sig-2726cc13d178",
        { headers: { accept: "text/markdown" } }
      )
    );
    const sigRscPolicy = resolveEdgeCachePolicy(
      new Request(
        "https://radar.aibuildon.com/en/signal/formflow-sig-2726cc13d178?_rsc",
        { headers: { rsc: "1" } }
      )
    );
    const explicitMdPolicy = resolveEdgeCachePolicy(
      new Request(
        "https://radar.aibuildon.com/en/signal/formflow-sig-2726cc13d178.md"
      )
    );
    assert.notEqual(
      sigHtmlPolicy.cacheKeyRequest?.url,
      sigMdPolicy.cacheKeyRequest?.url
    );
    assert.notEqual(
      sigHtmlPolicy.cacheKeyRequest?.url,
      sigRscPolicy.cacheKeyRequest?.url
    );
    for (const variantPolicy of [sigMdPolicy, sigRscPolicy]) {
      assert.equal(variantPolicy.cacheControl, EDGE_TTL_30_DAYS);
      assert.equal(
        variantPolicy.clientCacheControl,
        EDGE_VARIANT_CLIENT_CACHE_CONTROL
      );
      assert.equal(
        variantPolicy.cdnCacheControl,
        EDGE_VARIANT_CDN_CACHE_CONTROL
      );
      assert.equal(variantPolicy.vary, EDGE_VARIANT_VARY);
      assert.equal(variantPolicy.isHeaderNegotiatedVariant, true);
    }
    assert.equal(explicitMdPolicy.cdnCacheControl, EDGE_TTL_30_DAYS);
    assert.equal(explicitMdPolicy.isHeaderNegotiatedVariant, false);

    const dailyPolicy = resolveEdgeCachePolicy(
      new Request("https://radar.aibuildon.com/zh/daily/2026-11-23?utm_medium=email")
    );
    assert.equal(dailyPolicy.cacheControl, EDGE_TTL_30_DAYS);

    // 12-hour tier: home, topic hub, source hub, sitemap, feed, llms.txt
    for (const url of [
      "https://radar.aibuildon.com/en",
      "https://radar.aibuildon.com/zh/topic/chrome-extension",
      "https://radar.aibuildon.com/ja/source/trustmrr",
      "https://radar.aibuildon.com/sitemap.xml",
      "https://radar.aibuildon.com/sitemaps/signals-0.xml",
      "https://radar.aibuildon.com/en/feed.xml",
      "https://radar.aibuildon.com/llms.txt",
      "https://radar.aibuildon.com/zh-TW/llms-full.txt",
    ]) {
      const pol = resolveEdgeCachePolicy(new Request(url));
      assert.equal(pol.cacheable, true, `Expected cacheable policy for ${url}`);
      assert.equal(pol.cacheControl, EDGE_TTL_12_HOURS);
    }

    // Search API normalizes query params (trim + lowercase q) in cache key
    const searchPol = resolveEdgeCachePolicy(
      new Request("https://radar.aibuildon.com/api/signals/search?q=Stripe&locale=en")
    );
    const searchPolLower = resolveEdgeCachePolicy(
      new Request("https://radar.aibuildon.com/api/signals/search?q=%20stripe%20&locale=en")
    );
    assert.equal(searchPol.cacheable, true);
    assert.equal(searchPol.cacheControl, EDGE_TTL_SEARCH);
    assert.ok(searchPol.cacheKeyRequest?.url.includes("q=stripe"));
    assert.equal(searchPol.cacheKeyRequest?.url, searchPolLower.cacheKeyRequest?.url);

    // Write APIs are never cached
    assert.equal(
      resolveEdgeCachePolicy(
        new Request("https://radar.aibuildon.com/api/revalidate", {
          method: "POST",
        })
      ).cacheable,
      false
    );

    // Test caches.default purge + Cloudflare Zone Purge batching (35 URLs -> 2 batches of 30 + 5)
    const store = new Map<string, Response>();
    const mockCache: EdgeCacheLike = {
      async match(req) {
        const key = typeof req === "string" ? req : req.url;
        return store.get(key);
      },
      async put(req, res) {
        const key = typeof req === "string" ? req : req.url;
        store.set(key, res);
      },
      async delete(req) {
        const key = typeof req === "string" ? req : req.url;
        return store.delete(key);
      },
    };
    setEdgeCacheForTests(mockCache);
    await mockCache.put(
      "https://radar.aibuildon.com/en",
      new Response("cached home")
    );
    await mockCache.put(
      "https://radar.aibuildon.com/en/daily/2026-11-24",
      new Response("cached daily")
    );

    const deleted = await purgeEdgeCachePaths({
      origins: ["https://radar.aibuildon.com"],
      paths: ["/en", "/en/daily/2026-11-24"],
    });
    assert.equal(deleted, 2);
    assert.equal(store.size, 0);

    // Subrequest budget & route-aware representation guard (prevents exhausting Cloudflare's 50 subrequests/invocation cap)
    const deletedKeys: string[] = [];
    setEdgeCacheForTests({
      async match(req) {
        const key = typeof req === "string" ? req : req.url;
        return store.get(key);
      },
      async put(req, res) {
        const key = typeof req === "string" ? req : req.url;
        store.set(key, res);
      },
      async delete(req) {
        const key = typeof req === "string" ? req : req.url;
        deletedKeys.push(key);
        return store.delete(key);
      },
    });
    await purgeEdgeCachePaths({
      origins: ["https://radar.aibuildon.com"],
      paths: ["/sitemap.xml", "/en/feed.xml", "/en", "/zh", "/en/topic/ai-agents"],
      versionedOnly: true,
      maxSubrequests: 6,
    });
    assert.ok(deletedKeys.length <= 6, `Expected <= 6 cache deletes, got ${deletedKeys.length}`);
    // Non-page routes (/sitemap.xml, /en/feed.xml) only issue 1 versioned html delete each
    assert.deepEqual(deletedKeys.slice(0, 2), [
      `https://radar.aibuildon.com/sitemap.xml?__cv=${EDGE_CACHE_SCHEMA_VERSION}`,
      `https://radar.aibuildon.com/en/feed.xml?__cv=${EDGE_CACHE_SCHEMA_VERSION}`,
    ]);
    setEdgeCacheForTests(mockCache);

    // Batch test for Cloudflare Zone Purge API
    const validZoneId = "0123456789abcdef0123456789abcdef";
    const mock = installFetchMock(() => jsonResponse({ success: true }));
    try {
      const urls35 = Array.from(
        { length: 35 },
        (_, i) => `https://radar.aibuildon.com/en/topic/item-${i}`
      );
      const zoneOut = await purgeCloudflareZoneUrls({
        urls: urls35,
        zoneId: validZoneId,
        apiToken: "cf_purge_token_test",
      });
      assert.deepEqual(zoneOut, {
        attempted: true,
        ok: true,
        purgedCount: 35,
        batches: 2,
      });
      assert.equal(mock.calls.length, 2);

      // End-to-end /api/revalidate with CF_ZONE_ID + CF_CACHE_PURGE_TOKEN
      await mockCache.put(
        "https://radar.aibuildon.com/zh",
        new Response("cached zh")
      );
      await withEnv(
        {
          REVALIDATE_SECRET: "reval-secret-cf",
          CF_ZONE_ID: validZoneId,
          CF_CACHE_PURGE_TOKEN: "cf_purge_token_test",
        },
        async () => {
          const res = await revalidatePost(
            new NextRequest("https://radar.aibuildon.com/api/revalidate", {
              method: "POST",
              headers: {
                Authorization: "Bearer reval-secret-cf",
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                dateKey: "2026-11-24",
                previousDateKey: "2026-11-23",
                topics: ["chrome-extension"],
                sources: ["trustmrr"],
              }),
            })
          );
          assert.equal(res.status, 200);
          const json = (await res.json()) as {
            ok: boolean;
            edgeCachePurged: number;
            zonePurge: { attempted: boolean; ok: boolean };
          };
          assert.equal(json.ok, true);
          assert.ok(json.edgeCachePurged >= 1);
          assert.equal(json.zonePurge.attempted, true);
          assert.equal(json.zonePurge.ok, true);
        }
      );
    } finally {
      mock.restore();
    }
  });

  it("4. enforces optional Turnstile verification on /api/newsletter/subscribe and /api/feedback", async () => {
    await withEnv({ TURNSTILE_SECRET_KEY: "cf_turnstile_secret_123" }, async () => {
      // Missing token -> 403 TURNSTILE_REQUIRED before touching DB or Resend
      const missingSubRes = await newsletterSubscribePost(
        new NextRequest("https://radar.aibuildon.com/api/newsletter/subscribe", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "cf-connecting-ip": "198.51.100.10",
          },
          body: JSON.stringify({ email: "founder@example.com", locale: "en" }),
        })
      );
      assert.equal(missingSubRes.status, 403);
      assert.equal(
        ((await missingSubRes.json()) as { code: string }).code,
        "TURNSTILE_REQUIRED"
      );

      const missingFbRes = await feedbackPost(
        new NextRequest("https://radar.aibuildon.com/api/feedback", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "cf-connecting-ip": "198.51.100.11",
          },
          body: JSON.stringify({
            type: "suggestion",
            message: "Please add more vertical SaaS niches!",
            locale: "en",
          }),
        })
      );
      assert.equal(missingFbRes.status, 403);

      // Rejected siteverify -> 403 TURNSTILE_FAILED
      const rejectMock = installFetchMock(() =>
        jsonResponse({ success: false, "error-codes": ["timeout-or-duplicate"] })
      );
      try {
        const badTokRes = await newsletterSubscribePost(
          new NextRequest(
            "https://radar.aibuildon.com/api/newsletter/subscribe",
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "cf-connecting-ip": "198.51.100.12",
              },
              body: JSON.stringify({
                email: "founder@example.com",
                locale: "en",
                turnstileToken: "replayed_token_abc",
              }),
            }
          )
        );
        assert.equal(badTokRes.status, 403);
        assert.equal(
          ((await badTokRes.json()) as { code: string }).code,
          "TURNSTILE_FAILED"
        );
      } finally {
        rejectMock.restore();
      }

      // Valid siteverify -> passes Turnstile gate cleanly (reaches DB check -> 503 DB_NOT_CONFIGURED in offline mode)
      const passMock = installFetchMock(() =>
        jsonResponse({
          success: true,
          action: "newsletter_subscribe",
          hostname: "radar.aibuildon.com",
        })
      );
      try {
        const okTokRes = await newsletterSubscribePost(
          new NextRequest(
            "https://radar.aibuildon.com/api/newsletter/subscribe",
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "cf-connecting-ip": "198.51.100.13",
              },
              body: JSON.stringify({
                email: "founder@example.com",
                locale: "en",
                turnstileToken: "valid_turnstile_token_xyz",
              }),
            }
          )
        );
        assert.equal(okTokRes.status, 503);
        assert.equal(
          ((await okTokRes.json()) as { code: string }).code,
          "DB_NOT_CONFIGURED"
        );
      } finally {
        passMock.restore();
      }
    });
  });

  it("5. validates workerd request scope cleanup, Cloudflare Worker config guardrails, Cron Watchdog, and AGENTS.md Golden Rules", async () => {
    assert.equal(isWorkersRuntime(), false);
    assert.equal(existsSync(resolve(process.cwd(), "vercel.json")), false);

    let cleanupRan = false;
    const scopeOut = await runWithRequestScope(
      {
        onCleanup: () => {
          cleanupRan = true;
        },
      },
      async () => "scoped_ok"
    );
    assert.equal(scopeOut, "scoped_ok");
    assert.equal(cleanupRan, false); // Zero DB queries -> zero TCP sockets created or cleaned up!

    // Watchdog shared executor returns healthy without writes when >= 10 signals exist
    setDbForTests({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ selectedCount: 24 }],
          }),
        }),
      }),
    });
    const watchdogRes = await executeWatchdogCheck();
    assert.equal(watchdogRes.httpStatus, 200);
    assert.equal(watchdogRes.body.status, "healthy");
    assert.equal(watchdogRes.body.dispatched, false);

    // Verify wrangler.jsonc guardrails: nodejs_compat, Static Assets without global run_worker_first, zero KV, workers_dev=false, sampled logs, daily Cron Trigger
    const wranglerCfg = JSON.parse(
      readFileSync(resolve(process.cwd(), "wrangler.jsonc"), "utf8")
    ) as {
      main: string;
      workers_dev?: boolean;
      compatibility_flags: string[];
      assets: {
        directory: string;
        binding: string;
        run_worker_first?: unknown;
      };
      kv_namespaces?: unknown[];
      observability?: {
        logs?: { head_sampling_rate?: number };
        traces?: { head_sampling_rate?: number };
      };
      vars?: Record<string, string>;
      triggers: { crons: string[] };
    };
    assert.equal(wranglerCfg.main, "./worker/index.ts");
    assert.equal(wranglerCfg.workers_dev, false);
    assert.equal(wranglerCfg.vars?.TURNSTILE_EXPECTED_HOSTNAMES, "radar.aibuildon.com");
    assert.ok((wranglerCfg.observability?.logs?.head_sampling_rate ?? 1) <= 0.2);
    assert.ok((wranglerCfg.observability?.traces?.head_sampling_rate ?? 1) <= 0.05);
    assert.ok(wranglerCfg.compatibility_flags.includes("nodejs_compat"));
    assert.equal(wranglerCfg.assets.directory, "dist/client");
    assert.equal(wranglerCfg.assets.binding, "ASSETS");
    assert.equal(
      wranglerCfg.assets.run_worker_first,
      undefined,
      "Must NOT enable global run_worker_first so static assets cost 0 Worker requests"
    );
    assert.equal(
      wranglerCfg.kv_namespaces,
      undefined,
      "Must NOT use Workers KV for page caching (1,000 writes/day free cap)"
    );
    assert.deepEqual(wranglerCfg.triggers.crons, [CLOUDFLARE_PUBLISHER_CRON]);
    assert.equal(WATCHDOG_CRON_SCHEDULE, CLOUDFLARE_PUBLISHER_CRON);
    assert.equal(
      wranglerCfg.triggers.crons.length,
      1,
      "Keep single Cron Trigger expression (1 of 5 Free-tier account slots)"
    );

    const agentsDoc = readFileSync(resolve(process.cwd(), "AGENTS.md"), "utf8");
    assert.ok(agentsDoc.includes("10ms CPU"));
    assert.ok(agentsDoc.includes("caches.default"));
    assert.ok(agentsDoc.includes("Cannot perform I/O on behalf of a different request"));
    assert.ok(agentsDoc.includes("TURNSTILE_SECRET_KEY"));
  });

  it("5b. verifies resilient parallel Zone Purge batching, priority Batch #1 ordering, Worker multi-window DST scheduler, and US-night idempotency", async () => {
    // 1. Resilient parallel batching: batch 1 fails (HTTP 502) while batch 2 still executes and succeeds
    const validZoneId = "0123456789abcdef0123456789abcdef";
    let batchAttempt = 0;
    const partialMock = installFetchMock(() => {
      batchAttempt += 1;
      if (batchAttempt === 1) {
        return new Response("Bad Gateway", { status: 502 });
      }
      return jsonResponse({ success: true });
    });
    try {
      const urls35 = Array.from(
        { length: 35 },
        (_, i) => `https://radar.aibuildon.com/en/topic/partial-${i}`
      );
      const res = await purgeCloudflareZoneUrls({
        urls: urls35,
        zoneId: validZoneId,
        apiToken: "cf_purge_token_test",
        concurrency: 2,
      });
      assert.equal(res.attempted, true);
      assert.equal(res.ok, false);
      assert.equal(res.batches, 2);
      assert.equal(res.failedBatches, 1);
      assert.equal(res.purgedCount, 5);
      assert.equal(res.errorCode, "CF_PURGE_HTTP_502");
      assert.equal(partialMock.calls.length, 2);
    } finally {
      partialMock.restore();
    }

    // 2. /api/revalidate puts localized homepages in Batch #1 even without targeted hubs
    const batchFiles: string[][] = [];
    const orderMock = installFetchMock(async (_input, init) => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as {
        files?: string[];
      };
      batchFiles.push(parsed.files ?? []);
      return jsonResponse({ success: true });
    });
    try {
      await withEnv(
        {
          REVALIDATE_SECRET: "reval-secret-order",
          CF_ZONE_ID: validZoneId,
          CF_CACHE_PURGE_TOKEN: "cf_purge_token_test",
        },
        async () => {
          const res = await revalidatePost(
            new NextRequest("https://radar.aibuildon.com/api/revalidate", {
              method: "POST",
              headers: {
                Authorization: "Bearer reval-secret-order",
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                dateKey: "2026-12-02",
                previousDateKey: "2026-12-01",
              }),
            })
          );
          assert.equal(res.status, 200);
        }
      );
      assert.ok(batchFiles.length >= 1);
      for (const loc of LOCALES) {
        assert.ok(
          batchFiles[0].includes(
            `https://radar.aibuildon.com/${loc}?__cv=${EDGE_CACHE_HOME_SCHEMA_VERSION}`
          ),
          `Expected /${loc}?__cv=${EDGE_CACHE_HOME_SCHEMA_VERSION} in Batch #1`
        );
      }
    } finally {
      orderMock.restore();
    }

    // 3. sync-radar.ts verifies zonePurge.ok (never swallows ok:false) and verifies /llms.txt after purge
    const syncScript = readFileSync(
      resolve(process.cwd(), "scripts/sync-radar.ts"),
      "utf8"
    );
    assert.ok(
      syncScript.includes("Boolean(zp?.attempted && zp?.ok)"),
      "sync-radar.ts must check both attempted and ok on Worker zonePurge"
    );
    assert.ok(
      syncScript.includes("verifyLiveEdgeDate"),
      "sync-radar.ts must verify live edge freshness after purge"
    );

    // 4. Multi-window DST resolution for single cron expression `23 1,6,7,23 * * *`
    // Winter (PST = UTC-8): 23:23->morning_primary, 01:23->morning_watchdog, 06:23->skip, 07:23->us_night_supplement
    assert.equal(
      resolveScheduledWatchdogMode(new Date("2026-12-02T23:23:00Z")),
      "morning_primary"
    );
    assert.equal(
      resolveScheduledWatchdogMode(new Date("2026-12-02T01:23:00Z")),
      "morning_watchdog"
    );
    assert.equal(
      resolveScheduledWatchdogMode(new Date("2026-12-02T06:23:00Z")),
      "skip_inactive_slot"
    );
    assert.equal(
      resolveScheduledWatchdogMode(new Date("2026-12-02T07:23:00Z")),
      "us_night_supplement"
    );
    // Summer (PDT = UTC-7): 06:23->us_night_supplement, 07:23->skip
    assert.equal(
      resolveScheduledWatchdogMode(new Date("2026-07-15T06:23:00Z")),
      "us_night_supplement"
    );
    assert.equal(
      resolveScheduledWatchdogMode(new Date("2026-07-15T07:23:00Z")),
      "skip_inactive_slot"
    );

    // 5. US-night supplement idempotency across PST & PDT
    assert.equal(
      hasCompletedUsNightSupplement({
        dateKey: "2026-12-02",
        selectedCount: 52,
        updatedAt: new Date("2026-12-02T01:33:26Z"), // 09:33 BJT (morning run only)
        now: new Date("2026-12-02T07:23:00Z"), // 15:23 BJT / 23:23 PST
      }),
      false
    );
    assert.equal(
      hasCompletedUsNightSupplement({
        dateKey: "2026-12-02",
        selectedCount: 58,
        updatedAt: new Date("2026-12-02T07:28:00Z"), // 15:28 BJT (US night done in PST)
        now: new Date("2026-12-02T07:40:00Z"),
      }),
      true
    );
    assert.equal(
      hasCompletedUsNightSupplement({
        dateKey: "2026-07-15",
        selectedCount: 45,
        updatedAt: new Date("2026-07-15T06:29:00Z"), // 14:29 BJT (US night done in PDT)
        now: new Date("2026-07-15T06:45:00Z"),
      }),
      true
    );

    // 6. executeWatchdogCheck skips inactive DST slots with 0 DB queries & dispatches morning_primary / us_night_supplement cleanly
    let dbSelectCalls = 0;
    setDbForTests({
      select: () => {
        dbSelectCalls += 1;
        return {
          from: () => ({
            where: () => ({
              limit: async () => [
                {
                  selectedCount: 52,
                  updatedAt: new Date("2026-12-02T01:33:26Z"),
                },
              ],
            }),
          }),
        };
      },
    });
    const skippedRes = await executeWatchdogCheck({
      mode: "skip_inactive_slot",
      now: new Date("2026-12-02T06:23:00Z"),
    });
    assert.equal(skippedRes.httpStatus, 200);
    assert.equal(skippedRes.body.status, "skipped_inactive_slot");
    assert.equal(dbSelectCalls, 0);

    await withEnv({ GITHUB_DISPATCH_TOKEN: "gh_pat_test_cron" }, async () => {
      const dispatchMock = installFetchMock(
        () => new Response(null, { status: 204 })
      );
      try {
        const suppRes = await executeWatchdogCheck({
          mode: "us_night_supplement",
          now: new Date("2026-12-02T07:23:00Z"),
        });
        assert.equal(suppRes.httpStatus, 200);
        assert.equal(suppRes.body.status, "dispatched_supplement");
        assert.equal(suppRes.body.dispatched, true);
        assert.equal(
          dispatchMock.calls[0].bodyText,
          '{"ref":"main","inputs":{"sync_mode":"us_night_supplement"}}'
        );
      } finally {
        dispatchMock.restore();
      }

      // 422 workflow-input skew fallback retries smoothly with {"ref":"main"}
      let skewCalls = 0;
      const skewMock = installFetchMock(() => {
        skewCalls += 1;
        return skewCalls === 1
          ? new Response("Unprocessable Entity", { status: 422 })
          : new Response(null, { status: 204 });
      });
      try {
        const skewRes = await executeWatchdogCheck({
          mode: "us_night_supplement",
          now: new Date("2026-12-02T07:23:00Z"),
        });
        assert.equal(skewRes.httpStatus, 200);
        assert.equal(skewRes.body.dispatched, true);
        assert.equal(skewMock.calls.length, 2);
        assert.equal(skewMock.calls[1].bodyText, '{"ref":"main"}');
      } finally {
        skewMock.restore();
      }
    });
  });

  it("5c. enforces SSRF-safe universal ops alert formatting and triggers alerts strictly on failure paths (0 calls on healthy runs)", async () => {
    // 1. SSRF & HTTPS guardrails
    for (const badUrl of [
      "",
      "http://open.feishu.cn/open-apis/bot/v2/hook/abc",
      "https://localhost/hook",
      "https://127.0.0.1/hook",
      "https://169.254.169.254/latest/meta-data",
      "https://10.0.0.5/hook",
      "https://user:pass@open.feishu.cn/hook",
      "https://[::1]/hook",
    ]) {
      assert.equal(
        isSafeAlertWebhookUrl(badUrl),
        false,
        `Expected unsafe webhook URL to be rejected: ${badUrl}`
      );
    }

    // 2. Auto-detects channels & builds native payload shapes
    const samplePayload = {
      severity: "error" as const,
      source: "cloudflare-watchdog" as const,
      code: "GITHUB_DISPATCH_HTTP_ERROR",
      title: "触发 GitHub Actions 失败 (HTTP 401)",
      summary: "请检查 GITHUB_DISPATCH_TOKEN 是否过期。",
      dateKey: "2026-12-02",
      actionUrl: "https://github.com/wuyexiong/ai-founder-radar/actions",
    };

    const feishu = buildAlertRequestInit(
      "https://open.feishu.cn/open-apis/bot/v2/hook/test-key",
      samplePayload
    );
    assert.equal(feishu.channel, "feishu");
    assert.equal(JSON.parse(feishu.body).msg_type, "text");
    assert.ok(JSON.parse(feishu.body).content.text.includes("GITHUB_DISPATCH_HTTP_ERROR"));

    const wecom = buildAlertRequestInit(
      "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=test",
      samplePayload
    );
    assert.equal(wecom.channel, "wecom");
    assert.equal(JSON.parse(wecom.body).msgtype, "text");

    const dingtalk = buildAlertRequestInit(
      "https://oapi.dingtalk.com/robot/send?access_token=test",
      samplePayload
    );
    assert.equal(dingtalk.channel, "dingtalk");
    assert.equal(JSON.parse(dingtalk.body).msgtype, "text");

    const bark = buildAlertRequestInit(
      "https://api.day.app/test_device_key",
      samplePayload
    );
    assert.equal(bark.channel, "bark");
    assert.equal(JSON.parse(bark.body).group, "ai-founder-radar");
    assert.equal(JSON.parse(bark.body).level, "timeSensitive");

    const discord = buildAlertRequestInit(
      "https://discord.com/api/webhooks/123/token",
      samplePayload
    );
    assert.equal(discord.channel, "discord");
    assert.ok(JSON.parse(discord.body).content.includes("AI Founder Radar"));

    const slack = buildAlertRequestInit(
      "https://hooks.slack.com/services/T0/B0/XYZ",
      samplePayload
    );
    assert.equal(slack.channel, "slack");
    assert.ok(JSON.parse(slack.body).text.includes("AI Founder Radar"));

    const ntfy = buildAlertRequestInit("https://ntfy.sh/afr-ops-topic", samplePayload);
    assert.equal(ntfy.channel, "ntfy");
    assert.equal(ntfy.headers.Priority, "4");

    const tg = buildAlertRequestInit(
      "https://api.telegram.org/bot123:abc/sendMessage?chat_id=987654",
      samplePayload
    );
    assert.equal(tg.channel, "telegram");
    assert.equal(JSON.parse(tg.body).chat_id, "987654");

    assert.equal(detectAlertChannel("https://hooks.example.com/ops"), "generic");

    // 3. Unset OPS_ALERT_WEBHOOK_URL -> 0 outbound calls
    await withEnv({ OPS_ALERT_WEBHOOK_URL: "" }, async () => {
      let called = false;
      const mock = installFetchMock(() => {
        called = true;
        return jsonResponse({ ok: true });
      });
      try {
        const res = await sendOpsAlert(samplePayload);
        assert.deepEqual(res, { attempted: false, ok: true });
        assert.equal(called, false);
      } finally {
        mock.restore();
      }
    });

    // 4. Watchdog sends 0 alerts on healthy runs, and sends 1 alert when GitHub dispatch fails (401)
    setDbForTests({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ selectedCount: 25, updatedAt: new Date() }],
          }),
        }),
      }),
    });
    await withEnv(
      {
        OPS_ALERT_WEBHOOK_URL: "https://open.feishu.cn/open-apis/bot/v2/hook/test-key",
        GITHUB_DISPATCH_TOKEN: "gh_pat_expired",
      },
      async () => {
        const calls: string[] = [];
        const mock = installFetchMock((url) => {
          calls.push(url);
          if (url.includes("api.github.com")) {
            return new Response("Unauthorized", { status: 401 });
          }
          return jsonResponse({ StatusCode: 0 });
        });
        try {
          const healthy = await executeWatchdogCheck();
          assert.equal(healthy.httpStatus, 200);
          assert.equal(calls.length, 0, "Healthy check must issue 0 alert requests");

          // Simulate missing daily rows -> GitHub dispatch 401 -> triggers 1 Feishu alert
          setDbForTests({
            select: () => ({
              from: () => ({
                where: () => ({
                  limit: async () => [],
                }),
              }),
            }),
          });
          const failed = await executeWatchdogCheck({ mode: "morning_primary" });
          assert.equal(failed.httpStatus, 502);
          assert.equal(calls.length, 2);
          assert.ok(calls[0].includes("api.github.com"));
          assert.ok(calls[1].includes("open.feishu.cn"));
        } finally {
          mock.restore();
        }
      }
    );

    // 5. Workflow & sync script wiring guardrails
    const cronYml = readFileSync(
      resolve(process.cwd(), ".github/workflows/radar-cron.yml"),
      "utf8"
    );
    assert.ok(cronYml.includes("OPS_ALERT_WEBHOOK_URL:"));
    const syncTs = readFileSync(
      resolve(process.cwd(), "scripts/sync-radar.ts"),
      "utf8"
    );
    assert.ok(syncTs.includes("EDGE_CACHE_VERIFY_FAILED"));
    assert.ok(syncTs.includes("ALL_LLM_FAILED"));
    assert.ok(syncTs.includes("ALL_SOURCES_EMPTY"));
    assert.ok(syncTs.includes("SYNC_UNHANDLED_ERROR"));
  });

  it("6. deduplicates pre-stream PK lookup + metadata + detail SSR within AsyncLocalStorage request scope and routes Zone Purge via scoped nativeFetch", async () => {
    const now = new Date("2026-11-24T01:00:00Z");
    const targetRow: SignalDbRow = {
      id: "sig-reqscope-001",
      dateKey: "2026-11-24",
      titleZh: "ScopeFlow：单行复用验证工具达到 $11k MRR",
      titleOrig: "ScopeFlow — Request-scope cache hits $11k MRR",
      category: "revenue",
      whatItIs: "Cuts cold detail latency via single-row DB lookup.",
      businessSignal: "$11k MRR on $29/mo pro tier.",
      indieTakeaway: "Eliminate redundant queries across SSR boundaries.",
      metricsBadge: "$11k MRR",
      metricType: "revenue",
      tags: ["#MicroSaaS"],
      topics: [],
      seoSlug: "",
      translations: {
        en: {
          title: "ScopeFlow request-scope cache hits $11k MRR",
          whatItIs: "Cuts cold detail latency via single-row DB lookup.",
          businessSignal: "$11k MRR on $29/mo pro tier.",
          indieTakeaway: "Eliminate redundant queries across SSR boundaries.",
          metricsBadge: "$11k MRR",
          tags: ["#MicroSaaS"],
        },
      },
      score: 9.0,
      isTopPick: true,
      sourcePlatform: "trustmrr",
      sourceSublabel: "TrustMRR 实名榜",
      sourceUrl: "https://trustmrr.com/startup/scopeflow",
      publishedAt: now,
      createdAt: now,
    };
    const relatedRow: SignalDbRow = {
      ...targetRow,
      id: "sig-reqscope-002",
      titleZh: "PeerFlow：同行对标 SaaS 达到 $7k MRR",
      titleOrig: "PeerFlow — Niche SaaS reaches $7k MRR",
      sourceUrl: "https://trustmrr.com/startup/peerflow",
      score: 8.5,
    };

    let orderByScanCount = 0;
    let whereCallCount = 0;
    setDbForTests({
      select() {
        return {
          from() {
            return {
              orderBy() {
                orderByScanCount += 1;
                return {
                  limit: async () => [],
                };
              },
              where() {
                whereCallCount += 1;
                const callIdx = whereCallCount;
                return {
                  orderBy() {
                    return {
                      limit: async () =>
                        callIdx === 1 ? [targetRow] : [relatedRow],
                    };
                  },
                };
              },
            };
          },
        };
      },
    });

    const nativeCalls: string[] = [];
    const customNativeFetch: typeof globalThis.fetch = async (input) => {
      nativeCalls.push(typeof input === "string" ? input : input.toString());
      return jsonResponse({ success: true });
    };

    await runWithRequestScope(
      {
        nativeFetch: customNativeFetch,
      },
      async () => {
        const resolved = await resolveSignalRecordById("sig-reqscope-001");
        assert.ok(resolved);
        assert.ok(resolved.canonicalSlug.endsWith("-sig-reqscope-001"));

        const metaPayload = await getSignalDetailPayload(
          "en",
          resolved.canonicalSlug
        );
        const pagePayload = await getSignalDetailPayload(
          "en",
          resolved.canonicalSlug
        );
        assert.ok(metaPayload);
        assert.strictEqual(metaPayload, pagePayload);
        assert.equal(metaPayload.relatedItems.length, 1);
        assert.equal(metaPayload.relatedItems[0].id, "sig-reqscope-002");

        const zoneRes = await purgeCloudflareZoneUrls({
          urls: ["https://radar.aibuildon.com/en"],
          zoneId: "0123456789abcdef0123456789abcdef",
          apiToken: "cf_purge_token_test",
        });
        assert.equal(zoneRes.ok, true);
      }
    );

    assert.equal(orderByScanCount, 0);
    assert.equal(whereCallCount, 2);
    assert.equal(nativeCalls.length, 1);
    assert.ok(nativeCalls[0].includes("purge_cache"));
  });

  it("7. validates P0 DB schema & composite/partial/GIN indexes, versioned Zone Purge URL expansion, hub_stats fast path, and SQL-sliced sitemaps", async () => {
    // 1. Schema & index guardrails
    const schemaCode = readFileSync(
      resolve(process.cwd(), "src/db/schema.ts"),
      "utf8"
    );
    for (const expectedToken of [
      'topics: text("topics")',
      'seoSlug: text("seo_slug")',
      "export const hubStats = pgTable",
      "signal_items_topics_gin_idx",
      "signal_items_revenue_score_date_idx",
      "signal_items_category_date_score_idx",
      "signal_items_platform_date_score_idx",
      "signal_items_indexable_date_score_idx",
      "signal_items_date_score_idx",
    ]) {
      assert.ok(
        schemaCode.includes(expectedToken),
        `schema.ts must include ${expectedToken}`
      );
    }
    assert.equal(
      schemaCode.includes("signal_items_date_key_idx"),
      false,
      "Redundant signal_items_date_key_idx should be removed (covered by date_score_idx prefix)"
    );

    // 2. Versioned Zone Purge URL expansion + /api/revalidate payload check
    const expanded = expandEdgePurgeUrls("https://radar.aibuildon.com", [
      "/en",
      "/sitemap.xml",
    ]);
    assert.ok(expanded.includes("https://radar.aibuildon.com/en"));
    assert.ok(
      expanded.includes(
        `https://radar.aibuildon.com/en?__cv=${EDGE_CACHE_HOME_SCHEMA_VERSION}`
      )
    );
    assert.ok(
      expanded.includes(
        `https://radar.aibuildon.com/en?__afr_rep=rsc&__cv=${EDGE_CACHE_HOME_SCHEMA_VERSION}`
      )
    );
    assert.ok(expanded.includes("https://radar.aibuildon.com/sitemap.xml"));
    assert.ok(
      expanded.includes(
        `https://radar.aibuildon.com/sitemap.xml?__cv=${EDGE_CACHE_SCHEMA_VERSION}`
      )
    );

    const purgedUrls: string[] = [];
    const purgeMock = installFetchMock(async (_input, init) => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as {
        files?: string[];
      };
      purgedUrls.push(...(parsed.files ?? []));
      return jsonResponse({ success: true });
    });
    try {
      await withEnv(
        {
          REVALIDATE_SECRET: "reval-secret-p0",
          CF_ZONE_ID: "0123456789abcdef0123456789abcdef",
          CF_CACHE_PURGE_TOKEN: "cf_purge_token_test",
        },
        async () => {
          const res = await revalidatePost(
            new NextRequest("https://radar.aibuildon.com/api/revalidate", {
              method: "POST",
              headers: {
                Authorization: "Bearer reval-secret-p0",
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                dateKey: "2026-12-01",
                topics: ["ai-agents"],
                sources: ["trustmrr"],
              }),
            })
          );
          assert.equal(res.status, 200);
        }
      );
      assert.ok(purgedUrls.includes("https://radar.aibuildon.com/en"));
      assert.ok(
        purgedUrls.includes(
          `https://radar.aibuildon.com/en?__cv=${EDGE_CACHE_HOME_SCHEMA_VERSION}`
        )
      );
      assert.ok(
        purgedUrls.includes(
          `https://radar.aibuildon.com/en?__afr_rep=rsc&__cv=${EDGE_CACHE_HOME_SCHEMA_VERSION}`
        )
      );
    } finally {
      purgeMock.restore();
    }

    // 3. hub_stats fast path (0 signal_items scan)
    clearSignalsRepoMemoryCache();
    setDbForTests({
      select() {
        return {
          from() {
            return {
              orderBy() {
                return {
                  limit: async () => [
                    {
                      hubKey: "topic:ai-agents",
                      kind: "topic",
                      slug: "ai-agents",
                      signalCount: 42,
                      revenueCount: 15,
                      lastModifiedDate: "2026-12-01",
                      updatedAt: new Date("2026-12-01T00:00:00Z"),
                    },
                    {
                      hubKey: "source:trustmrr",
                      kind: "source",
                      slug: "trustmrr",
                      signalCount: 18,
                      revenueCount: 18,
                      lastModifiedDate: "2026-12-01",
                      updatedAt: new Date("2026-12-01T00:00:00Z"),
                    },
                  ],
                };
              },
            };
          },
        };
      },
    });
    const hubIndex = await getSeoHubIndex();
    assert.equal(hubIndex.topics.length, 1);
    assert.equal(hubIndex.topics[0].slug, "ai-agents");
    assert.equal(hubIndex.topics[0].count, 42);
    assert.equal(hubIndex.sources.length, 1);
    assert.equal(hubIndex.sources[0].platform, "trustmrr");
    assert.equal(hubIndex.sources[0].count, 18);

    // 4. resolveSignalCanonicalSlugById uses persisted seoSlug directly on short ID lookup
    clearSignalsRepoMemoryCache();
    let slugLookupCalls = 0;
    setDbForTests({
      select() {
        return {
          from() {
            return {
              where() {
                slugLookupCalls += 1;
                return {
                  orderBy() {
                    return {
                      limit: async () => [
                        {
                          id: "sig-persisted123",
                          seoSlug: "custom-persisted-slug-sig-persisted123",
                          titleOrig: "Ignored Title",
                          metricsBadge: "$1k",
                          enTitle: "Ignored EN Title",
                          enBadge: "$1k",
                        },
                      ],
                    };
                  },
                };
              },
            };
          },
        };
      },
    });
    const slugHit = await resolveSignalCanonicalSlugById("sig-persisted123");
    assert.deepEqual(slugHit, {
      id: "sig-persisted123",
      canonicalSlug: "custom-persisted-slug-sig-persisted123",
    });
    assert.equal(slugLookupCalls, 1);

    // 5. listSitemapShards uses db.execute summary & buildSitemapShardEntries uses SQL offset/limit
    clearSignalsRepoMemoryCache();
    let shardOffsetSeen = -1;
    let shardLimitSeen = -1;
    setDbForTests({
      async execute() {
        return {
          rows: [
            {
              total_count: 1500,
              shard_dates: ["2026-12-01", "2026-11-28"],
            },
          ],
        };
      },
      select() {
        return {
          from() {
            return {
              where() {
                return {
                  orderBy() {
                    return {
                      limit(lim: number) {
                        shardLimitSeen = lim;
                        return {
                          offset: async (off: number) => {
                            shardOffsetSeen = off;
                            return [
                              {
                                id: "sig-slice-1001",
                                dateKey: "2026-11-28",
                                score: 8.4,
                                seoSlug: "slice-signal-1001-sig-slice-1001",
                                titleOrig: "Slice Signal",
                                metricsBadge: "$5k MRR",
                                enTitle: "Slice Signal",
                                enBadge: "$5k MRR",
                              },
                            ];
                          },
                        };
                      },
                    };
                  },
                };
              },
              orderBy() {
                return {
                  limit: async () => [
                    {
                      dateKey: "2026-12-01",
                      scannedCount: 100,
                      selectedCount: 12,
                      estimatedReadMinutes: 4,
                      summaryNote: "Summary",
                      summaryTranslations: {},
                      hubKey: "topic:ai-agents",
                      kind: "topic",
                      slug: "ai-agents",
                      signalCount: 10,
                      revenueCount: 4,
                      lastModifiedDate: "2026-12-01",
                    },
                  ],
                };
              },
            };
          },
        };
      },
    });
    const shards = await listSitemapShards();
    const signalShardNames = shards
      .filter((s) => s.id.startsWith("signals-"))
      .map((s) => s.filename);
    assert.deepEqual(signalShardNames, ["signals-0.xml", "signals-1.xml"]);

    const shard1Entries = await buildSitemapShardEntries("signals-1.xml");
    assert.ok(shard1Entries && shard1Entries.length === LOCALES.length);
    assert.equal(shardOffsetSeen, 1000);
    assert.equal(shardLimitSeen, 1000);
    assert.ok(
      shard1Entries[0].url.endsWith("/signal/slice-signal-1001-sig-slice-1001")
    );
  });

  it("8. enforces Batch 2+3 $0 ops guardrails: static robots/manifest parity, search rate limit, single-table llms overview, and Resend daily caps", async () => {
    // 1. Static robots.txt & manifest.webmanifest parity
    const staticRobots = readFileSync(
      resolve(process.cwd(), "public/robots.txt"),
      "utf8"
    );
    const dynamicRobots = robots();
    const dynamicRules = Array.isArray(dynamicRobots.rules)
      ? dynamicRobots.rules
      : [dynamicRobots.rules];
    for (const rule of dynamicRules) {
      const agents = Array.isArray(rule.userAgent)
        ? rule.userAgent
        : [rule.userAgent];
      for (const agent of agents) {
        assert.ok(
          staticRobots.includes(`User-agent: ${agent}`),
          `public/robots.txt missing User-agent: ${agent}`
        );
      }
    }
    assert.ok(staticRobots.includes(`Sitemap: ${dynamicRobots.sitemap}`));

    const staticManifest = JSON.parse(
      readFileSync(resolve(process.cwd(), "public/manifest.webmanifest"), "utf8")
    );
    assert.deepEqual(staticManifest, manifest());

    // 2. /api/signals/search IP rate limit (30/min pass, 31st -> 429 RATE_LIMITED)
    resetSearchRateLimitForTests();
    for (let i = 0; i < SEARCH_MAX_REQUESTS_PER_WINDOW; i += 1) {
      const res = await searchSignalsGet(
        new NextRequest("https://radar.aibuildon.com/api/signals/search?q=ai", {
          headers: { "cf-connecting-ip": "198.51.100.88" },
        })
      );
      assert.equal(res.status, 200);
    }
    const blockedSearch = await searchSignalsGet(
      new NextRequest("https://radar.aibuildon.com/api/signals/search?q=ai", {
        headers: { "cf-connecting-ip": "198.51.100.88" },
      })
    );
    assert.equal(blockedSearch.status, 429);
    assert.equal(
      ((await blockedSearch.json()) as { code: string }).code,
      "RATE_LIMITED"
    );

    // 3. getLatestDailyOverview queries daily_stats only (0 signal_items scans)
    clearSignalsRepoMemoryCache();
    let overviewSelects = 0;
    setDbForTests({
      select() {
        overviewSelects += 1;
        return {
          from() {
            return {
              orderBy() {
                return {
                  limit: async () => [
                    {
                      dateKey: "2026-12-02",
                      scannedCount: 420,
                      selectedCount: 18,
                      estimatedReadMinutes: 5,
                      summaryNote: "今日精选 18 条。",
                      summaryTranslations: {
                        en: "Curated 18 verified signals today.",
                      },
                    },
                  ],
                };
              },
            };
          },
        };
      },
    });
    const latestOverview = await getLatestDailyOverview("en");
    assert.equal(overviewSelects, 1);
    assert.equal(latestOverview.dateKey, "2026-12-02");
    assert.equal(latestOverview.summaryNote, "Curated 18 verified signals today.");

    // 4. sendDailyNewsletterDigests dailyCap & fair rotation (oldest lastSentDate first)
    const now = new Date("2026-12-02T00:00:00.000Z");
    const capMockDb = createMockNewsletterDb([
      {
        id: "sub_recent",
        email: "recent@example.com",
        locale: "en",
        status: "active",
        unsubscribeToken: "aaaa1111bbbb2222cccc3333dddd4444",
        lastSentDate: "2026-12-01",
        createdAt: new Date("2026-11-01T00:00:00.000Z"),
        updatedAt: now,
      },
      {
        id: "sub_never_1",
        email: "never1@example.com",
        locale: "en",
        status: "active",
        unsubscribeToken: "bbbb1111cccc2222dddd3333eeee4444",
        lastSentDate: null,
        createdAt: new Date("2026-11-10T00:00:00.000Z"),
        updatedAt: now,
      },
      {
        id: "sub_older",
        email: "older@example.com",
        locale: "en",
        status: "active",
        unsubscribeToken: "cccc1111dddd2222eeee3333ffff4444",
        lastSentDate: "2026-11-28",
        createdAt: new Date("2026-11-02T00:00:00.000Z"),
        updatedAt: now,
      },
    ]);
    const sentEmails: string[] = [];
    await withEnv({ RESEND_API_KEY: "re_test_cap_key" }, async () => {
      const resendMock = installFetchMock((_url, _init, call) => {
        const batch = JSON.parse(call.bodyText ?? "[]") as Array<{
          to: string[];
        }>;
        for (const msg of batch) sentEmails.push(msg.to[0]);
        return jsonResponse({ data: batch.map((_, idx) => ({ id: `m_${idx}` })) });
      });
      try {
        const sampleItem: SignalItem = {
          id: "sig-cap-1",
          dateKey: "2026-12-02",
          title: "CapFlow $10k MRR",
          titleZh: "CapFlow $10k MRR",
          titleOrig: "CapFlow $10k MRR",
          category: "revenue",
          whatItIs: "Automated billing.",
          businessSignal: "$10k MRR.",
          indieTakeaway: "Focus on B2B.",
          metricsBadge: "$10k MRR",
          metricType: "revenue",
          tags: ["#MicroSaaS"],
          score: 9.0,
          isTopPick: true,
          sourcePlatform: "trustmrr",
          sourceSublabel: "TrustMRR",
          sourceUrl: "https://trustmrr.com/startup/capflow",
          publishedAt: "2026-12-02T00:00:00.000Z",
        };
        await sendDailyNewsletterDigests({
          db: capMockDb as unknown as Parameters<
            typeof sendDailyNewsletterDigests
          >[0]["db"],
          dateKey: "2026-12-02",
          allItems: [sampleItem],
          summaryNote: "Summary",
          rateLimitDelayMs: 0,
          dailyCap: 2,
        });
      } finally {
        resendMock.restore();
      }
    });
    assert.deepEqual(sentEmails, ["never1@example.com", "older@example.com"]);

    // 5. Subscribe endpoint falls back to pending_mailer when daily confirm quota is hit
    const confirmSeed = Array.from({ length: MAX_DAILY_CONFIRM_EMAILS }, (_, i) => ({
      id: `sub_quota_${i}`,
      email: `q${i}@example.com`,
      locale: "en" as const,
      status: "pending" as const,
      unsubscribeToken: `${String(i).padStart(4, "0")}aaaa1111bbbb2222cccc3333dddd`,
      confirmSentAt: new Date(),
      lastSentDate: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));
    setDbForTests(createMockNewsletterDb(confirmSeed));
    let resendCalledOnExhausted = false;
    await withEnv(
      { RESEND_API_KEY: "re_test_cap_key", TURNSTILE_SECRET_KEY: "" },
      async () => {
        const mock = installFetchMock(() => {
          resendCalledOnExhausted = true;
          return jsonResponse({ id: "unexpected" });
        });
        try {
          const subRes = await newsletterSubscribePost(
            new NextRequest("https://radar.aibuildon.com/api/newsletter/subscribe", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "cf-connecting-ip": "198.51.100.99",
              },
              body: JSON.stringify({
                email: "overflow@example.com",
                locale: "en",
              }),
            })
          );
          assert.equal(subRes.status, 200);
          const subJson = (await subRes.json()) as {
            ok: boolean;
            status: string;
          };
          assert.equal(subJson.ok, true);
          assert.equal(subJson.status, "pending_mailer");
          assert.equal(resendCalledOnExhausted, false);
        } finally {
          mock.restore();
        }
      }
    );
  });
});
