import "./helpers/env-guard";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { LOCALES } from "../src/i18n/config";
import {
  evaluateAppStoreIndieLookupProfile,
  evaluateSkoolPaidGroup,
  fetchAppStoreTopGrossing,
  fetchMicronsListings,
  fetchSkoolPaidCommunities,
  parseAppStoreIapTiersFromHtml,
  parseMicronsCatalogHtml,
  parseMicronsDetailHtml,
   sanitizeAppStoreSellerUrl,
} from "../src/lib/collectors/extra-sources";
import {
  extractCanonicalProductKey,
  extractProductKeyFromUrl,
} from "../src/lib/collectors/url-canonical";
import { extractIndexableDomainTokens } from "../src/lib/fts";
import { localizeSourceSublabel } from "../src/lib/localize-sublabel";
import { parseSignalRevenueMetrics } from "../src/lib/revenue-report";
import { getSourceCopy, SOURCE_PLATFORMS } from "../src/lib/seo-taxonomy";
import { enforceStrictMetricType, resolveSignalLinks } from "../src/lib/signal-meta";
import {
  installFetchMock,
  jsonResponse,
  resetOfflineTestGuard,
} from "./helpers/env-guard";

const htmlResponse = (html: string) =>
  new Response(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });

const HAS_CJK_RE =
  /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;

describe("Wave 6 Sprint 3: App Store iTunes Indie Dark-Horse Detector + Microns.io & Skool Paid MRR Collectors", () => {
  beforeEach(() => {
    resetOfflineTestGuard();
  });

  afterEach(() => {
    resetOfflineTestGuard();
  });

  it("1. sanitizes App Store sellerUrl, parses US/JP IAP HTML tiers, and ranks <18mo low-review solo indie apps over disguised mega-incumbents & app factories", async () => {
    assert.equal(
      sanitizeAppStoreSellerUrl("http://www.theglacierapp.com/?utm_source=appstore"),
      "https://www.theglacierapp.com"
    );
    assert.equal(
      sanitizeAppStoreSellerUrl("https://1drv.ms/w/c/a89d30aa/privacy"),
      undefined
    );
    assert.equal(
      sanitizeAppStoreSellerUrl("https://acme.ai/privacy-policy"),
      undefined
    );
    assert.equal(
      sanitizeAppStoreSellerUrl("https://linktr.ee/indiedev"),
      undefined
    );

    const sampleIapHtml = `
      <dl>
        <dt>In-App Purchases</dt>
        <dd>
          <details>
            <summary>Yes</summary>
            <ul>
              <li><div class="text-pair svelte-1gyt6l2"><span>Extra Credits 50</span><span>$5.00</span></div></li>
              <li><div class="text-pair svelte-1gyt6l2"><span>Pro Weekly</span><span>$4.99</span></div></li>
              <li><div class="text-pair svelte-1gyt6l2"><span>Pro Annual</span><span>$39.99</span></div></li>
              <li><div class="text-pair svelte-1gyt6l2"><span>Extra Credits 500</span><span>$99.99</span></div></li>
            </ul>
          </details>
        </dd>
      </dl>
    `;
    const parsedIap = parseAppStoreIapTiersFromHtml(sampleIapHtml);
    assert.equal(parsedIap.compactRange, "$4.99–$39.99");
    assert.ok(parsedIap.summaryLine?.includes("Pro Weekly ($4.99)"));
    assert.ok(parsedIap.summaryLine?.includes("Pro Annual ($39.99)"));

    const jpIap = parseAppStoreIapTiersFromHtml(`
      <dt>アプリ内購入</dt>
      <dd><ul>
        <li><div class="text-pair"><span>月額プラン</span><span>¥600</span></div></li>
        <li><div class="text-pair"><span>年額プラン</span><span>¥4,800</span></div></li>
      </ul></dd>
    `);
    assert.equal(jpIap.compactRange, "¥600–¥4,800");

    // End-to-end fetchAppStoreTopGrossing with Lookup API + Portfolio + IAP HTML
    const now = Date.now();
    const fiveMonthsAgo = new Date(now - 150 * 86400 * 1000).toISOString();
    const fourYearsAgo = new Date(now - 1500 * 86400 * 1000).toISOString();
    const twoYearsAgo = new Date(now - 800 * 86400 * 1000).toISOString();
    const recentUpdate = new Date(now - 10 * 86400 * 1000).toISOString();

    const makeRssEntry = (
      id: string,
      name: string,
      artist: string,
      releaseIso: string
    ) => ({
      "im:name": { label: name },
      "im:artist": { label: artist },
      summary: { label: "AI voice & workflow subscription productivity assistant" },
      id: {
        label: `https://apps.apple.com/us/app/slug-${id}/id${id}?uo=2`,
        attributes: { "im:id": id, "im:bundleId": `com.app.${id}` },
      },
      "im:releaseDate": { label: releaseIso },
    });

    const mock = installFetchMock((url) => {
      if (url.includes("/us/rss/topgrossingapplications/limit=60/genre=6007/json")) {
        return jsonResponse({
          feed: {
            entry: [
              // Disguised Big Tech sub-brand (sellerName = Meta Platforms, Inc.)
              makeRssEntry("90001", "Muse Studio", "Muse Creative", fiveMonthsAgo),
              // Mega-incumbent (>80k reviews & >30mo old)
              makeRssEntry("90002", "LegacyTransfer", "Transfer Holding B.V.", fourYearsAgo),
              // Roll-up App Factory (20 apps in portfolio & >18mo old)
              makeRssEntry("90003", "ScanMaster Clone", "Rollup Factory LLC", twoYearsAgo),
              // True solo indie dark horse (5 months old, personal entity, 1 app, 310 reviews)
              makeRssEntry("90004", "VoiceFlow Notes AI", "Alex Rivera", fiveMonthsAgo),
            ],
          },
        });
      }
      if (/\/(us|jp)\/rss\/topgrossingapplications\//.test(url)) {
        return jsonResponse({ feed: { entry: [] } });
      }
      if (url.startsWith("https://itunes.apple.com/lookup?") && url.includes("country=us")) {
        return jsonResponse({
          resultCount: 4,
          results: [
            {
              trackId: 90001,
              artistId: 501,
              sellerName: "Meta Platforms, Inc.",
              releaseDate: fiveMonthsAgo,
              userRatingCount: 12000,
            },
            {
              trackId: 90002,
              artistId: 502,
              sellerName: "Transfer Holding B.V.",
              releaseDate: fourYearsAgo,
              userRatingCount: 145000,
            },
            {
              trackId: 90003,
              artistId: 503,
              sellerName: "Rollup Factory LLC",
              releaseDate: twoYearsAgo,
              userRatingCount: 9500,
            },
            {
              trackId: 90004,
              artistId: 504,
              sellerName: "Alex Rivera",
              sellerUrl: "https://voiceflownotes.ai/?utm_source=itunes",
              releaseDate: fiveMonthsAgo,
              currentVersionReleaseDate: recentUpdate,
              userRatingCount: 310,
              averageUserRating: 4.85,
            },
          ],
        });
      }
      if (url.startsWith("https://itunes.apple.com/lookup?") && url.includes("entity=software")) {
        const factoryApps = Array.from({ length: 20 }, (_, i) => ({
          wrapperType: "software",
          artistId: 503,
          trackId: 80000 + i,
        }));
        return jsonResponse({
          resultCount: 21,
          results: [
            ...factoryApps,
            { wrapperType: "software", artistId: 504, trackId: 90004 },
          ],
        });
      }
      if (url === "https://apps.apple.com/us/app/id90004") {
        return htmlResponse(sampleIapHtml);
      }
      return htmlResponse("<html></html>");
    });

    try {
      const items = await fetchAppStoreTopGrossing(4);
      assert.equal(items.length, 1);
      const winner = items[0]!;
      assert.equal(winner.title, "VoiceFlow Notes AI (Alex Rivera)");
      assert.equal(winner.launchMeta?.productUrl, "https://voiceflownotes.ai");
      assert.ok(winner.rawMetric.includes("内购 $4.99–$39.99"));
      assert.ok(winner.summary.includes("个人主体开发者"));
      assert.ok(winner.summary.includes("名下仅 1 款精品应用"));
      assert.ok(winner.summary.includes("低评高收 (310 评 / 4.8★"));
      assert.ok(winner.summary.includes("Pro Weekly ($4.99)"));
    } finally {
      mock.restore();
    }

    // Direct unit check on score ordering
    const soloEval = evaluateAppStoreIndieLookupProfile({
      rank: 25,
      ageMonths: 5,
      hasSubscriptionCue: true,
      artist: "Alex Rivera",
      lookupApp: {
        trackId: 1,
        sellerName: "Alex Rivera",
        userRatingCount: 280,
        averageUserRating: 4.8,
        currentVersionReleaseDate: recentUpdate,
      },
      portfolioAppCount: 1,
      nowMs: now,
    });
    const corporateEval = evaluateAppStoreIndieLookupProfile({
      rank: 10,
      ageMonths: 40,
      hasSubscriptionCue: true,
      artist: "Enterprise Corp",
      lookupApp: {
        trackId: 2,
        sellerName: "Enterprise Solutions Corp.",
        userRatingCount: 65000,
      },
      portfolioAppCount: 14,
      nowMs: now,
    });
    assert.ok(soloEval.score > corporateEval.score + 80);
  });

  it("2. parses Microns.io overlay & inline Webflow cards without nested listitem bleed, filters agencies/supplements, and enriches detail metrics", async () => {
    const catalogHtml = `
      <div role="list" class="w-dyn-items">
        <div role="listitem" class="w-dyn-item">
          <div>SOLD</div>
          <h3>Web Design Agency</h3>
          <p>Web design agency with seven paying clients</p>
          <a href="/startup-listings/web-design-agency" class="overlay"></a>
          <div role="listitem" class="cat">Agency</div>
          <div>$12,043</div><div>TTM Revenue</div>
          <div>$25,000</div><div>Asking Price</div>
        </div>
        <div role="listitem" class="w-dyn-item">
          <div>SOLD</div>
          <h3>Wellness Supplements Brand</h3>
          <p>Dropshipping business selling supplements</p>
          <a href="/startup-listings/wellness-supplements-brand" class="overlay"></a>
          <div role="listitem" class="cat">E-commerce</div>
          <div>$4,072</div><div>TTM Revenue</div>
          <div>$10,000</div><div>Asking Price</div>
        </div>
        <div role="listitem" class="w-dyn-item">
          <h3>Orders Analytics Shopify App</h3>
          <p>Real-time cohort & profit analytics plugin for Shopify merchants</p>
          <a href="/startup-listings/orders-analytics-shopify-app" class="overlay"></a>
          <div role="listitem" class="cat">Shopify App</div>
          <div>$14,400</div><div>TTM Revenue</div>
          <div>$42,000</div><div>Asking Price</div>
        </div>
      </div>
    `;
    const homeHtml = `
      <div>
        <a href="/startup-listings/chat-api-sdks-platform">
          <div>Chat API &amp; SDKs Platform</div>
          <div>Build any chat use case into your product</div>
          <div>Micro-SaaS</div>
          <div>$78,400</div><div>Annual Revenue</div>
          <div>$200,000</div><div>Asking Price</div>
        </a>
      </div>
    `;
    const shopifyDetailHtml = `
      <html><body>
        <h1>Orders Analytics Shopify App For Sale</h1>
        <div>Shopify App</div>
        <div>Published on</div><div>December 24, 2026</div>
        <div>Main Metrics</div>
        <div>$14,400</div><div>ARR</div>
        <div>185</div><div>Customers</div>
        <div>2025</div><div>Launched</div>
        <div>$42,000</div><div>Asking Price</div>
        <div>Overview</div>
        <div><p>Automated order profit, LTV cohort, and ad spend attribution app built specifically for independent Shopify stores.</p></div>
        <div>Similar startups</div>
        <div>SOLD</div><div>Old Neighbor Startup</div>
      </body></html>
    `;

    const parsedCards = parseMicronsCatalogHtml(catalogHtml);
    assert.equal(parsedCards.length, 3);
    const shopifyCard = parsedCards.find(
      (c) => c.slug === "orders-analytics-shopify-app"
    )!;
    assert.equal(shopifyCard.category, "Shopify App");
    assert.equal(shopifyCard.annualRevenueUsd, 14400);
    assert.equal(shopifyCard.askingPriceUsd, 42000);
    assert.equal(shopifyCard.isSold, false);

    const parsedDetail = parseMicronsDetailHtml(shopifyDetailHtml);
    assert.equal(parsedDetail.arrUsd, 14400);
    assert.equal(parsedDetail.askingPriceUsd, 42000);
    assert.equal(parsedDetail.customersCount, 185);
    assert.equal(parsedDetail.launchedYear, 2025);

    const mock = installFetchMock((url) => {
      if (url.includes("/online-businesses-and-startups-for-sale")) {
        return htmlResponse(catalogHtml);
      }
      if (url === "https://www.microns.io/") {
        return htmlResponse(homeHtml);
      }
      if (url.endsWith("/orders-analytics-shopify-app")) {
        return htmlResponse(shopifyDetailHtml);
      }
      return htmlResponse("<html><body><h1>Chat API & SDKs Platform</h1></body></html>");
    });

    try {
      const items = await fetchMicronsListings(5);
      // Agency and Supplements dropshipping rejected; 2 active SaaS/Shopify apps returned
      assert.equal(items.length, 2);
      const shopifyItem = items.find((i) =>
        i.url.endsWith("/orders-analytics-shopify-app")
      )!;
      assert.equal(shopifyItem.sourcePlatform, "microns");
      assert.equal(shopifyItem.sourceSublabel, "Microns 微型并购");
      assert.ok(shopifyItem.rawMetric.includes("ARR $14.4k"));
      assert.ok(shopifyItem.rawMetric.includes("售价 $42k (2.9x)"));
      assert.ok(shopifyItem.rawMetric.includes("185 付费客户"));
    } finally {
      mock.restore();
    }
  });

  it("3. parses Skool Discovery __NEXT_DATA__ JSON, computes members × monthlyPrice MRR, and rejects freemium, one-time, grandfathered-$9, and non-tech noise", async () => {
    const validPaidTiered = evaluateSkoolPaidGroup({
      group: {
        id: "g1",
        name: "noeai-premium",
        createdAt: "2026-06-15T00:00:00Z",
        metadata: {
          displayName: "AI Agents Automation Lab",
          description: "Build & deploy n8n + Claude Code AI agent workflows for B2B clients",
          displayPrice: JSON.stringify({
            currency: "usd",
            amount: 9700,
            recurring_interval: "month",
          }),
          membershipModel: 4,
          totalMembers: 904,
          reviewCount: 21,
          reviewAverageRating: "5.0",
        },
      },
    });
    assert.ok(validPaidTiered);
    assert.equal(validPaidTiered.monthlyPriceUsd, 97);
    assert.equal(validPaidTiered.estimatedMrrUsd, 87688);

    // Rejects model 3 (freemium), model 5 (one_time), grandfathered $9 x 31,271, and manifestation noise
    assert.equal(
      evaluateSkoolPaidGroup({
        group: {
          name: "freemium-ai",
          metadata: {
            displayName: "Freemium AI",
            description: "AI SaaS builders",
            displayPrice: JSON.stringify({
              currency: "usd",
              amount: 4900,
              recurring_interval: "month",
            }),
            membershipModel: 3,
            totalMembers: 1200,
          },
        },
      }),
      null
    );
    assert.equal(
      evaluateSkoolPaidGroup({
        group: {
          name: "grandfathered-cheap",
          metadata: {
            displayName: "AI Video Bootcamp",
            description: "AI video tools",
            displayPrice: JSON.stringify({
              currency: "usd",
              amount: 900,
              recurring_interval: "month",
            }),
            membershipModel: 2,
            totalMembers: 31271,
          },
        },
      }),
      null
    );
    assert.equal(
      evaluateSkoolPaidGroup({
        group: {
          name: "manifest-2027",
          metadata: {
            displayName: "Manifestation & Spiritual Tarot VIP",
            description: "Manifest abundance with AI tarot astrology",
            displayPrice: JSON.stringify({
              currency: "usd",
              amount: 4900,
              recurring_interval: "month",
            }),
            membershipModel: 2,
            totalMembers: 400,
          },
        },
      }),
      null
    );

    const skoolHtml = `<html><head><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
      props: {
        pageProps: {
          categories: [{ id: "cat_ai", name: "AI Automation" }],
          groups: [
            {
              group: {
                id: "g1",
                name: "noeai-premium",
                createdAt: "2026-08-01T00:00:00Z",
                metadata: {
                  discoveryCategoryId: "cat_ai",
                  displayName: "AI Agents with Noe",
                  description: "Deploy AI Agent workflows for B2B SaaS automation",
                  displayPrice: JSON.stringify({
                    currency: "usd",
                    amount: 9700,
                    recurring_interval: "month",
                  }),
                  membershipModel: 4,
                  totalMembers: 904,
                },
              },
            },
          ],
        },
      },
    })}</script></head><body></body></html>`;

    const mock = installFetchMock(() => htmlResponse(skoolHtml));
    try {
      const items = await fetchSkoolPaidCommunities(4, undefined, ["ai automation"]);
      assert.equal(items.length, 1);
      assert.equal(items[0]!.sourcePlatform, "skool");
      assert.equal(items[0]!.url, "https://www.skool.com/noeai-premium/about");
      assert.equal(items[0]!.rawMetric, "$87.7k MRR · 904 会员 ($97/mo)");
    } finally {
      mock.restore();
    }
  });

  it("4. maintains 4-locale SEO/UI symmetry (zero EN CJK leak), URL canonicalization, FTS5 tokens, and exact MRR vs unit-price parsing", () => {
    assert.ok(SOURCE_PLATFORMS.includes("microns"));
    assert.ok(SOURCE_PLATFORMS.includes("skool"));

    for (const platform of ["microns", "skool"] as const) {
      for (const locale of LOCALES) {
        const copy = getSourceCopy(platform, locale);
        assert.ok(copy.seoTitle.length > 15);
        assert.ok(copy.h1.length > 10);
        assert.ok(copy.description.length > 25);
        if (locale === "en") {
          assert.equal(HAS_CJK_RE.test(copy.label), false);
          assert.equal(HAS_CJK_RE.test(copy.seoTitle), false);
          assert.equal(HAS_CJK_RE.test(copy.h1), false);
          assert.equal(HAS_CJK_RE.test(copy.description), false);
        }
      }
    }

    assert.equal(
      localizeSourceSublabel("Microns 微型并购", "en"),
      "Micro-SaaS Listing"
    );
    assert.equal(
      localizeSourceSublabel("Skool 付费订阅榜", "en"),
      "Paid Subscription"
    );
    assert.equal(
      HAS_CJK_RE.test(localizeSourceSublabel("Microns 成交案例", "en")),
      false
    );

    // Canonical identity & FTS5 domain/slug tokens
    assert.equal(
      extractProductKeyFromUrl(
        "https://www.microns.io/startup-listings/orders-analytics-shopify-app"
      ),
      "microns:orders-analytics-shopify-app"
    );
    assert.equal(
      extractProductKeyFromUrl("https://www.skool.com/noeai-premium/about"),
      "skool:noeai-premium"
    );
    assert.equal(
      extractCanonicalProductKey({
        url: "https://apps.apple.com/us/app/glacier/id6776005049",
        productUrl: "https://theglacierapp.com",
      }),
      "domain:theglacierapp.com"
    );
    assert.ok(
      extractIndexableDomainTokens(
        "https://www.microns.io/startup-listings/orders-analytics-shopify-app"
      ).includes("orders-analytics-shopify-app")
    );
    assert.ok(
      extractIndexableDomainTokens(
        "https://www.skool.com/noeai-premium/about"
      ).includes("noeai-premium")
    );

    // Signal link separation treats microns.io & skool.com as listing/community discussion hosts
    const skoolLinks = resolveSignalLinks({
      sourcePlatform: "skool",
      sourceUrl: "https://www.skool.com/noeai-premium/about",
    });
    assert.equal(skoolLinks.productUrl, null);
    assert.equal(
      skoolLinks.discussionUrl,
      "https://www.skool.com/noeai-premium/about"
    );

    // Revenue parser prioritizes explicit MRR ($87.7k MRR) over unit price ($97/mo) in both orders
    const skoolRevA = parseSignalRevenueMetrics({
      sourcePlatform: "skool",
      metricsBadge: "$87.7k MRR · 904 会员 ($97/mo)",
      enMetricsBadge: "$87.7k MRR ($97/mo)",
    });
    assert.equal(skoolRevA.monthlyUsd, 87700);
    assert.equal(skoolRevA.normalizedMonthlyUsd, 87700);

    const skoolRevB = parseSignalRevenueMetrics({
      sourcePlatform: "skool",
      metricsBadge: "MRR $87.7k ($97/mo × 904)",
    });
    assert.equal(skoolRevB.monthlyUsd, 87700);

    const micronsRev = parseSignalRevenueMetrics({
      sourcePlatform: "microns",
      metricsBadge: "ARR $14.4k · 售价 $42k (2.9x)",
      enMetricsBadge: "ARR $14.4k · Asking $42k",
    });
    assert.equal(micronsRev.verificationTier, "marketplace_verified");
    assert.equal(micronsRev.annualUsd, 14400);
    assert.equal(micronsRev.normalizedMonthlyUsd, 1200);
    assert.equal(micronsRev.askingPriceUsd, 42000);

    assert.equal(
      enforceStrictMetricType({
        category: "revenue",
        proposedMetricType: "revenue",
        sourcePlatform: "microns",
        metricsBadge: "ARR $14.4k",
      }),
      "revenue"
    );
    assert.equal(
      enforceStrictMetricType({
        category: "revenue",
        proposedMetricType: "revenue",
        sourcePlatform: "skool",
        metricsBadge: "$87.7k MRR",
      }),
      "revenue"
    );
  });
});
