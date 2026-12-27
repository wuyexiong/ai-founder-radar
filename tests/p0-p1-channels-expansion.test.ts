import "./helpers/env-guard";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { LOCALES } from "../src/i18n/config";
import {
  evaluateApifyStoreActor,
  evaluateEmpireFlippersListing,
  evaluateSkoolPaidGroup,
  extractMicronsPaginationUrls,
  extractShopifyAppSlugsFromCategoryHtml,
  fetchApifyStoreActors,
  fetchEmpireFlippersListings,
  fetchMicronsListings,
  fetchShopifyApps,
  fetchSkoolPaidCommunities,
   fetchTrustMrr,
  parseShopifyAppDetailHtml,
  parseTrustMrrSsrCardsFromHtml,
} from "../src/lib/collectors/extra-sources";
import {
  parseRedditSubredditAtomRss,
} from "../src/lib/collectors/providers/reddit";
import {
  DEFAULT_REDDIT_SUBREDDITS,
  fetchRedditSubreddits,
} from "../src/lib/collectors/sources";
import {
  extractCanonicalProductKey,
  extractProductKeyFromUrl,
} from "../src/lib/collectors/url-canonical";
import { extractIndexableDomainTokens } from "../src/lib/fts";
import { localizeSourceSublabel } from "../src/lib/localize-sublabel";
import { parseSignalRevenueMetrics } from "../src/lib/revenue-report";
import {
  getSourceCopy,
  matchCanonicalTopics,
  SOURCE_PLATFORMS,
} from "../src/lib/seo-taxonomy";
import {
  enforceStrictMetricType,
  resolveSignalLinks,
} from "../src/lib/signal-meta";

const HAS_CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

type FetchHandler = (url: string, init?: RequestInit) => Response | Promise<Response>;

function installFetchMock(handler: FetchHandler): { restore: () => void; calls: string[] } {
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    calls.push(url);
    return handler(url, init);
  }) as typeof fetch;
  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

describe("P0 Collector Deepening & P1 Monetization Channel Expansion", () => {
  it("1. P0 TrustMRR: parses SSR cards across /recent & /channels/*, filters $0/anonymous noise, and preserves acquisition channel attribution", async () => {
    const channelSeoHtml = `
      <div>
        <a class="card" href="/startup/online-edtech">
          <span>FOR SALE</span><span>C</span><h3>Confidential Startup</h3>
          <p>Should be skipped as confidential</p>
          <span>Revenue (30d)</span><span>$652k</span><span>MRR</span><span>$177k</span>
        </a>
        <a class="card" href="/startup/qr-code-ai">
          <img alt="QR Code AI" />
          <h3>QR Code AI</h3>
          <p>AI QR code generator ranking on organic search keywords for SMB menus and packaging.</p>
          <span>Revenue (30d)</span><span>$18.4k</span>
          <span>MRR</span><span>$16.2k</span>
          <span>Total</span><span>$210k</span>
        </a>
      </div>
    `;
    const recentHtml = `
      <div>
        <a href="/startup/toy-zero"><span>View</span><span>ToyZero</span></a>
        <div><h4>ToyZero</h4><span>@maker</span><span>Revenue</span><span>$0</span><span>MRR</span><span>—</span><span>2 hours</span><span>ago</span></div>
        <a href="/startup/invoicely-ai"><span>View</span><span>Invoicely AI</span></a>
        <div><span>I</span><h4>Invoicely AI</h4><span>@inv_dev</span><p>Automated PDF invoice reconciliation for Xero agencies.</p><span>Revenue</span><span>$4,800</span><span>MRR</span><span>$4,200</span><span>3 hours</span><span>ago</span></div>
      </div>
    `;

    const parsedSeo = parseTrustMrrSsrCardsFromHtml(channelSeoHtml, {
      acquisitionChannel: "SEO",
    });
    assert.equal(parsedSeo.length, 1);
    assert.equal(parsedSeo[0]!.name, "QR Code AI");
    assert.equal(parsedSeo[0]!.mrr, 16200);
    assert.equal(parsedSeo[0]!.acquisitionChannel, "SEO");

    const mock = installFetchMock((url) => {
      if (url.includes("r.jina.ai")) return htmlResponse("", 503);
      if (url === "https://trustmrr.com/" || url === "https://trustmrr.com/acquire") {
        return htmlResponse("<html><body>Empty top</body></html>");
      }
      if (url === "https://trustmrr.com/recent") {
        return htmlResponse(recentHtml);
      }
      if (url.startsWith("https://trustmrr.com/channels/")) {
        return htmlResponse(channelSeoHtml);
      }
      if (url === "https://trustmrr.com/startup/qr-code-ai") {
        return htmlResponse(
          `<html><head><meta name="description" content="QR Code AI earns $16.2k MRR"/><script type="application/ld+json">{"@type":"Organization","url":"https://qrcode-ai.example.com"}</script></head></html>`
        );
      }
      return htmlResponse("<html></html>");
    });

    try {
      const items = await fetchTrustMrr(4);
      assert.equal(items.length, 2);
      const seoItem = items.find((i) => i.url.endsWith("/qr-code-ai"));
      assert.ok(seoItem, "Expected deep channel item QR Code AI");
      assert.match(seoItem!.summary, /Primary Acquisition Channel:/);
      assert.equal(seoItem!.launchMeta?.productUrl, "https://qrcode-ai.example.com");
      assert.equal(
        items.some((i) => i.url.endsWith("/toy-zero")),
        false,
        "$0 hobby project on /recent must be filtered out"
      );
    } finally {
      mock.restore();
    }
  });

  it("2. P0 Microns & Skool: auto-paginates when page 1 is saturated and admits broader digital business verticals on Skool", async () => {
    const p1Html = `
      <div>
        <a href="/startup-listings/already-seen-saas"><div>Micro-SaaS</div><h3>Seen SaaS</h3><p>Automated invoicing</p><div>$12,000</div><div>ARR</div><div>$35,000</div><div>Asking Price</div></a>
        <a href="?c150de50_page=2" class="w-pagination-next">Next</a>
      </div>
    `;
    const p2Html = `
      <div>
        <a href="/startup-listings/fresh-page2-shopify-app"><div>Shopify App</div><h3>Fresh Bundle App</h3><p>Upsell bundles for Shopify merchants</p><div>$24,000</div><div>ARR</div><div>$72,000</div><div>Asking Price</div></a>
      </div>
    `;

    assert.deepEqual(extractMicronsPaginationUrls(p1Html), [
      "https://www.microns.io/online-businesses-and-startups-for-sale?c150de50_page=2",
      "https://www.microns.io/online-businesses-and-startups-for-sale?c150de50_page=3",
      "https://www.microns.io/online-businesses-and-startups-for-sale?c150de50_page=4",
    ]);

    const micronsMock = installFetchMock((url) => {
      if (url.includes("c150de50_page=2")) return htmlResponse(p2Html);
      if (url.includes("/startup-listings/fresh-page2-shopify-app")) {
        return htmlResponse("<html><h1>Fresh Bundle App</h1><div>Overview</div><p>Profitable Shopify upsell plugin with 180 paying merchants and low churn.</p></html>");
      }
      return htmlResponse(p1Html);
    });

    try {
      const items = await fetchMicronsListings(
        2,
        new Set(["https://www.microns.io/startup-listings/already-seen-saas"])
      );
      assert.equal(items.length, 1);
      assert.equal(
        items[0]!.url,
        "https://www.microns.io/startup-listings/fresh-page2-shopify-app"
      );
    } finally {
      micronsMock.restore();
    }

    // Skool: admits YouTube/SEO/Agency recurring business system while blocking crypto trading noise
    const agencyGroup = evaluateSkoolPaidGroup({
      name: "local-seo-agency-lab",
      createdAt: "2026-06-01T00:00:00.000Z",
      metadata: {
        displayName: "Local SEO Agency Systems",
        description: "Client acquisition SOPs and productized SEO retainers for B2B agencies.",
        membershipModel: 2,
        totalMembers: 140,
        displayPrice: JSON.stringify({
          currency: "usd",
          amount: 5900,
          recurring_interval: "month",
        }),
      },
    });
    assert.ok(agencyGroup);
    assert.equal(agencyGroup!.estimatedMrrUsd, 8260);

    const cryptoNoise = evaluateSkoolPaidGroup({
      name: "vip-forex-signals",
      metadata: {
        displayName: "AI Forex Trading Signals",
        description: "Daily forex and crypto trading alerts",
        membershipModel: 2,
        totalMembers: 200,
        displayPrice: JSON.stringify({
          currency: "usd",
          amount: 9900,
          recurring_interval: "month",
        }),
      },
    });
    assert.equal(cryptoNoise, null);

    // Skool page 2 pagination when page 1 slug is excluded
    const skoolMock = installFetchMock((url) => {
      const slug = url.includes("p=2") ? "page2-ecom-growth" : "page1-excluded";
      return htmlResponse(
        `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
          props: {
            pageProps: {
              groups: [
                {
                  name: slug,
                  metadata: {
                    displayName: slug === "page2-ecom-growth" ? "Shopify Retention Engine" : "Excluded SaaS",
                    description: "Automated email & SMS retention funnels for ecommerce brands",
                    membershipModel: 2,
                    totalMembers: 85,
                    displayPrice: JSON.stringify({
                      currency: "usd",
                      amount: 4900,
                      recurring_interval: "month",
                    }),
                  },
                },
              ],
            },
          },
        })}</script></html>`
      );
    });
    try {
      const skoolItems = await fetchSkoolPaidCommunities(
        1,
        new Set(["https://www.skool.com/page1-excluded/about"]),
        ["shopify"]
      );
      assert.equal(skoolItems.length, 1);
      assert.equal(skoolItems[0]!.url, "https://www.skool.com/page2-ecom-growth/about");
    } finally {
      skoolMock.restore();
    }
  });

  it("3. P0 Reddit: expands B2B buyer subreddits and falls back to official Atom RSS when Arctic Shift returns 500", async () => {
    assert.ok(DEFAULT_REDDIT_SUBREDDITS.includes("n8n"));
    assert.ok(DEFAULT_REDDIT_SUBREDDITS.includes("ecommerce"));
    assert.ok(DEFAULT_REDDIT_SUBREDDITS.includes("MSP"));

    const nowIso = new Date().toISOString();
    const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <title>Looking for an alternative to overpriced MSP invoicing &amp; QuickBooks billing sync tool</title>
          <link href="https://www.reddit.com/r/MSP/comments/1abc999/looking_for_an_alternative_to_overpriced_msp/" />
          <updated>${nowIso}</updated>
          <content type="html">&lt;div&gt;We are tired of paying $450/mo for bloated PSA billing software just to reconcile Stripe and QuickBooks invoices every week. Any lightweight SaaS tool?&lt;/div&gt;</content>
        </entry>
      </feed>`;

    const parsedRss = parseRedditSubredditAtomRss(atomXml, "MSP", 2);
    assert.equal(parsedRss.length, 1);
    assert.equal(parsedRss[0]!.sourcePlatform, "reddit");
    assert.equal(parsedRss[0]!.sourceSublabel, "r/MSP");

    const prevId = process.env.REDDIT_CLIENT_ID;
    const prevSecret = process.env.REDDIT_CLIENT_SECRET;
    delete process.env.REDDIT_CLIENT_ID;
    delete process.env.REDDIT_CLIENT_SECRET;

    const redditMock = installFetchMock((url) => {
      if (url.includes("arctic-shift.photon-reddit.com")) {
        return jsonResponse({ data: null, error: "Technical difficulties" }, 500);
      }
      if (url.includes("reddit.com/r/MSP/top/.rss")) {
        return new Response(atomXml, {
          status: 200,
          headers: { "Content-Type": "application/atom+xml" },
        });
      }
      return new Response("<feed></feed>", { status: 200 });
    });

    try {
      const items = await fetchRedditSubreddits(["MSP"], 2, new Set(), 4);
      assert.equal(items.length, 1);
      assert.equal(items[0]!.sourcePlatform, "reddit");
      assert.match(items[0]!.title, /QuickBooks billing sync/i);
    } finally {
      redditMock.restore();
      if (prevId !== undefined) process.env.REDDIT_CLIENT_ID = prevId;
      if (prevSecret !== undefined) process.env.REDDIT_CLIENT_SECRET = prevSecret;
    }
  });

  it("4. P1-A Empire Flippers: rejects pure Amazon FBA warehouses, extracts GA traffic channels, and classifies audited monthly net profit as verified revenue", async () => {
    const fbaOnly = evaluateEmpireFlippersListing({
      listing_number: 99001,
      public_title: "$90K Per Month Amazon FBA Business in Kitchen",
      average_monthly_net_profit: 18000,
      average_monthly_gross_revenue: 90000,
      listing_price: 540000,
      monetizations: [{ monetization: "Amazon FBA" }, { monetization: "eCommerce" }],
    });
    assert.equal(fbaOnly, null, "Heavy physical FBA inventory listings must be excluded");

    const mock = installFetchMock(() =>
      jsonResponse({
        data: {
          listings: [
            {
              listing_number: 99337,
              public_title: "$4.3K Per Month Affiliate Site in the Children Niche",
              average_monthly_gross_revenue: 4259,
              average_monthly_net_profit: 3759,
              listing_price: 112772,
              listing_multiple: 30,
              hours_worked_per_week: 10,
              listing_status: "For Sale",
              first_listed_at: "2026-12-23T09:41:22.844Z",
              summary: "WordPress content, affiliate, display ad, and digital product business.",
              monetizations: [
                { monetization: "Affiliate" },
                { monetization: "Display Advertising" },
                { monetization: "Digital Product" },
              ],
              niches: [{ niche: "Children" }, { niche: "Digital Media" }],
              opportunities: ["Expanding email sponsorships", "Launching digital bundles"],
              combined_site_metrics: [
                {
                  month: "2026-11-01",
                  page_views: 220111,
                  unique_users: 92895,
                  traffic_channels: {
                    Email: { unique_users: 38032, users_percentage: 40.94 },
                    "Organic Search": { unique_users: 35032, users_percentage: 37.71 },
                    Direct: { unique_users: 11083, users_percentage: 11.93 },
                    "AI Assistant": { unique_users: 863, users_percentage: 0.79 },
                  },
                },
              ],
            },
          ],
        },
      })
    );

    try {
      const items = await fetchEmpireFlippersListings(3);
      assert.equal(items.length, 1);
      const item = items[0]!;
      assert.equal(item.sourcePlatform, "empireflippers");
      assert.equal(item.url, "https://empireflippers.com/listing/99337");
      assert.match(item.summary, /GA 验证真实流量来源: Email 40.9% \+ Organic Search 37.7%/);
      assert.match(item.summary, /AI 搜索导流: 0.79%/);
      assert.match(item.summary, /维护耗时: 10h\/周/);

      const rev = parseSignalRevenueMetrics({
        sourcePlatform: "empireflippers",
        metricsBadge: item.rawMetric,
        titleOrig: item.title,
        businessSignal: item.summary,
      });
      assert.equal(rev.verificationTier, "marketplace_verified");
      assert.equal(rev.monthlyUsd, 4300);
      assert.equal(rev.profitUsd, 3800);

      assert.equal(
        enforceStrictMetricType({
          category: "revenue",
          proposedMetricType: "revenue",
          sourcePlatform: "empireflippers",
          metricsBadge: item.rawMetric,
          title: item.title,
        }),
        "revenue"
      );
    } finally {
      mock.restore();
    }
  });

  it("5. P1-B Apify Store: filters out official apify/* & free actors, parses PAY_PER_EVENT & FLAT_PRICE_PER_MONTH, and strictly enforces heat metricType", async () => {
    const firstParty = evaluateApifyStoreActor({
      username: "apify",
      name: "instagram-scraper",
      title: "Official Scraper",
      currentPricingInfo: { pricingModel: "FLAT_PRICE_PER_MONTH", pricePerUnitUsd: 29 },
      stats: { totalUsers30Days: 5000 },
    });
    assert.equal(firstParty, null);

    const mock = installFetchMock(() =>
      jsonResponse({
        data: {
          items: [
            {
              id: "act_1",
              username: "indie_automator",
              name: "google-maps-lead-enricher",
              title: "Google Maps B2B Email & Lead Enricher",
              description: "Extracts verified local business emails, phones, and decision makers.",
              currentPricingInfo: {
                pricingModel: "PAY_PER_EVENT",
                pricingPerEvent: {
                  actorChargeEvents: {
                    lead: {
                      eventTitle: "Verified Lead",
                      isPrimaryEvent: true,
                      eventTieredPricingUsd: {
                        FREE: { tieredEventPriceUsd: 0.005 },
                      },
                    },
                  },
                },
              },
              stats: {
                totalUsers: 14200,
                totalRuns: 890000,
                totalUsers7Days: 620,
                totalUsers30Days: 1850,
                actorReviewRating: 4.85,
                actorReviewCount: 47,
              },
            },
            {
              id: "act_2",
              username: "solo_builder",
              name: "shopify-competitor-monitor",
              title: "Shopify Competitor Price Monitor",
              description: "Tracks daily SKU price and stock changes across Shopify stores.",
              currentPricingInfo: {
                pricingModel: "FLAT_PRICE_PER_MONTH",
                pricePerUnitUsd: 29,
              },
              stats: {
                totalUsers: 940,
                totalRuns: 52000,
                totalUsers7Days: 95,
                totalUsers30Days: 240,
                actorReviewRating: 4.9,
                actorReviewCount: 19,
              },
            },
          ],
        },
      })
    );

    try {
      const items = await fetchApifyStoreActors(4);
      assert.equal(items.length, 2);
      const monthlyActor = items.find((i) => i.url.includes("shopify-competitor-monitor"));
      assert.ok(monthlyActor);
      assert.equal(monthlyActor!.sourcePlatform, "apify");
      assert.equal(monthlyActor!.rawMetric, "240 月活 · $29/mo");

      // Strict Collector Rule #3: active user count + unit pricing must NEVER masquerade as verified MRR green badge
      assert.equal(
        enforceStrictMetricType({
          category: "launch",
          proposedMetricType: "revenue",
          sourcePlatform: "apify",
          metricsBadge: "$29/mo",
          rawMetric: monthlyActor!.rawMetric,
          title: monthlyActor!.title,
        }),
        "heat"
      );
    } finally {
      mock.restore();
    }
  });

  it("6. P1-C Shopify App Store: parses category slugs + SoftwareApplication JSON-LD + monthly tiers, excludes Big Tech/free apps, and maps to shopify topic", async () => {
    const categoryHtml = `
      <a href="https://apps.shopify.com/categories/selling-products">Category</a>
      <a href="https://apps.shopify.com/discount-mix?surface_detail=selling">Discount Mix</a>
      <a href="https://apps.shopify.com/klaviyo-email-marketing">Klaviyo</a>
    `;
    const slugs = extractShopifyAppSlugsFromCategoryHtml(categoryHtml);
    assert.deepEqual(slugs, ["discount-mix", "klaviyo-email-marketing"]);

    const discountMixHtml = `
      <html>
        <head>
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@type": "SoftwareApplication",
              "name": "Discount Mix: Volume & Bundles",
              "description": "Tiered quantity breaks and cart upsell bundles for high-AOV Shopify stores.",
              "author": { "@type": "Organization", "name": "Indie Cart Labs" },
              "aggregateRating": { "@type": "AggregateRating", "ratingValue": 4.9, "ratingCount": 68 }
            }
          </script>
        </head>
        <body>
          <div>Launched December 7, 2025</div>
          <div>Pricing plans: Free plan available. Starter $8.99/month. Pro $20.99/month.</div>
        </body>
      </html>
    `;
    const klaviyoHtml = `
      <html><head><script type="application/ld+json">{"@type":"SoftwareApplication","name":"Klaviyo: Email Marketing & SMS","author":{"name":"Klaviyo"},"aggregateRating":{"ratingValue":4.7,"ratingCount":2900}}</script></head><body>$20/month</body></html>
    `;

    assert.equal(parseShopifyAppDetailHtml("klaviyo-email-marketing", klaviyoHtml), null);

    const mock = installFetchMock((url) => {
      if (url.includes("/categories/")) return htmlResponse(categoryHtml);
      if (url.endsWith("/discount-mix")) return htmlResponse(discountMixHtml);
      return htmlResponse(klaviyoHtml);
    });

    try {
      const items = await fetchShopifyApps(3);
      assert.equal(items.length, 1);
      const app = items[0]!;
      assert.equal(app.sourcePlatform, "shopifyapps");
      assert.equal(app.url, "https://apps.shopify.com/discount-mix");
      assert.match(app.rawMetric, /\$8\.99~\$20\.99\/mo/);
      assert.equal(app.launchMeta?.releaseYear, 2025);

      // Strict Collector Rule #3: subscription tier unit price stays "heat", not "revenue"
      assert.equal(
        enforceStrictMetricType({
          category: "launch",
          proposedMetricType: "revenue",
          sourcePlatform: "shopifyapps",
          metricsBadge: "$8.99/mo",
          rawMetric: app.rawMetric,
          title: app.title,
        }),
        "heat"
      );

      // Automatically matches canonical "shopify" topic hub
      const topics = matchCanonicalTopics({
        titleZh: app.title,
        titleOrig: app.title,
        whatItIs: app.summary,
        businessSignal: app.rawMetric,
        indieTakeaway: "",
        tags: [],
        sourcePlatform: "shopifyapps",
        sourceSublabel: app.sourceSublabel,
      });
      assert.ok(topics.includes("shopify"));
    } finally {
      mock.restore();
    }
  });

  it("7. preserves 4-locale SEO/UI symmetry (zero EN CJK leaks), canonical product keys, link resolution, and FTS5 tokens across all 3 new platforms", () => {
    for (const platform of ["empireflippers", "apify", "shopifyapps"] as const) {
      assert.ok(SOURCE_PLATFORMS.includes(platform));
      for (const locale of LOCALES) {
        const copy = getSourceCopy(platform, locale);
        assert.ok(copy.seoTitle.length > 20);
        assert.ok(copy.h1.length > 12);
        assert.ok(copy.description.length > 30);
        if (locale === "en") {
          assert.equal(HAS_CJK_RE.test(copy.label), false);
          assert.equal(HAS_CJK_RE.test(copy.shortLabel), false);
          assert.equal(HAS_CJK_RE.test(copy.seoTitle), false);
          assert.equal(HAS_CJK_RE.test(copy.h1), false);
          assert.equal(HAS_CJK_RE.test(copy.description), false);
        }
      }
    }

    for (const rawSub of [
      "TrustMRR 待售榜",
      "Empire Flippers 审计挂牌",
      "Empire Flippers 成交案例",
      "Apify 付费 Actor 榜",
      "Shopify 付费插件榜",
    ]) {
      const enSub = localizeSourceSublabel(rawSub, "en");
      assert.ok(enSub.length > 3, `Expected non-empty EN sublabel for ${rawSub}`);
      assert.equal(HAS_CJK_RE.test(enSub), false, `CJK leaked in EN sublabel: ${enSub}`);
    }

    assert.equal(
      extractProductKeyFromUrl("https://empireflippers.com/listing/99337/"),
      "empireflippers:99337"
    );
    assert.equal(
      extractProductKeyFromUrl("https://apify.com/clockworks/tiktok-scraper"),
      "apify:clockworks/tiktok-scraper"
    );
    assert.equal(
      extractProductKeyFromUrl("https://apps.shopify.com/discount-mix?surface=cat"),
      "shopifyapp:discount-mix"
    );
    assert.equal(
      extractCanonicalProductKey({
        url: "https://apps.shopify.com/discount-mix",
        productUrl: "https://discountmix.io",
      }),
      "domain:discountmix.io"
    );

    assert.ok(
      extractIndexableDomainTokens("https://apify.com/clockworks/tiktok-scraper").includes(
        "tiktok-scraper"
      )
    );
    assert.ok(
      extractIndexableDomainTokens("https://apps.shopify.com/discount-mix").includes(
        "discount-mix"
      )
    );
    assert.ok(
      extractIndexableDomainTokens("https://empireflippers.com/listing/99337").includes(
        "99337"
      )
    );

    for (const [platform, url] of [
      ["empireflippers", "https://empireflippers.com/listing/99337"],
      ["apify", "https://apify.com/clockworks/tiktok-scraper"],
      ["shopifyapps", "https://apps.shopify.com/discount-mix"],
    ] as const) {
      const links = resolveSignalLinks({ sourcePlatform: platform, sourceUrl: url });
      assert.equal(links.productUrl, null);
      assert.equal(links.discussionUrl, url);
    }
  });
});
