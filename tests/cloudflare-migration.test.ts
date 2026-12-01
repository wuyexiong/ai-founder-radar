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
import { GET as getSignalMarkdownTwin } from "../src/app/md/[...slug]/route";
import {
  isWorkersRuntime,
  runWithRequestScope,
  setDbForTests,
} from "../src/db";
import type { signalItems } from "../src/db/schema";
import { LOCALES } from "../src/i18n/config";
import {
  EDGE_CACHE_SCHEMA_VERSION,
  EDGE_TTL_12_HOURS,
  EDGE_TTL_30_DAYS,
  EDGE_TTL_SEARCH,
  EDGE_VARIANT_CDN_CACHE_CONTROL,
  EDGE_VARIANT_CLIENT_CACHE_CONTROL,
  EDGE_VARIANT_VARY,
  purgeCloudflareZoneUrls,
  purgeEdgeCachePaths,
  resolveEdgeCachePolicy,
  setEdgeCacheForTests,
  type EdgeCacheLike,
} from "../src/lib/edge-cache";
import { resetFeedbackRateLimitForTests } from "../src/lib/feedback";
import { resetSubscribeRateLimitForTests } from "../src/lib/newsletter";
import {
  clearSignalsRepoMemoryCache,
  getSignalDetailPayload,
  resolveSignalRecordById,
} from "../src/lib/signals-repo";
import { executeWatchdogCheck } from "../src/lib/watchdog";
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
  });

  afterEach(() => {
    setDbForTests(null);
    setEdgeCacheForTests(null);
    clearSignalsRepoMemoryCache();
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
    assert.equal(EDGE_CACHE_SCHEMA_VERSION, "3");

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
        "https://radar.aibuildon.com/en/signal/formflow-sig-2726cc13d178",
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

    // Search API preserves query params in key
    const searchPol = resolveEdgeCachePolicy(
      new Request("https://radar.aibuildon.com/api/signals/search?q=Stripe&locale=en")
    );
    assert.equal(searchPol.cacheable, true);
    assert.equal(searchPol.cacheControl, EDGE_TTL_SEARCH);
    assert.ok(searchPol.cacheKeyRequest?.url.includes("q=Stripe"));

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
      "https://radar.aibuildon.com/sitemap.xml?__cv=3",
      "https://radar.aibuildon.com/en/feed.xml?__cv=3",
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

    // Verify wrangler.jsonc guardrails: nodejs_compat, Static Assets without global run_worker_first, zero KV, daily Cron Trigger
    const wranglerCfg = JSON.parse(
      readFileSync(resolve(process.cwd(), "wrangler.jsonc"), "utf8")
    ) as {
      main: string;
      compatibility_flags: string[];
      assets: {
        directory: string;
        binding: string;
        run_worker_first?: unknown;
      };
      kv_namespaces?: unknown[];
      triggers: { crons: string[] };
    };
    assert.equal(wranglerCfg.main, "./worker/index.ts");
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
    assert.deepEqual(wranglerCfg.triggers.crons, ["25 1 * * *"]);

    const agentsDoc = readFileSync(resolve(process.cwd(), "AGENTS.md"), "utf8");
    assert.ok(agentsDoc.includes("10ms CPU"));
    assert.ok(agentsDoc.includes("caches.default"));
    assert.ok(agentsDoc.includes("Cannot perform I/O on behalf of a different request"));
    assert.ok(agentsDoc.includes("TURNSTILE_SECRET_KEY"));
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
});
