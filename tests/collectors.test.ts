import "./helpers/env-guard";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  APPSTORE_CHARTS,
  fetchAppStoreTopGrossing,
  fetchGitHubTrending,
  fetchTrustMrr,
  setExtraSourcesTimingForTests,
} from "../src/lib/collectors/extra-sources";
import {
  fetchViaJinaMarkdown,
  setJinaTimingForTests,
} from "../src/lib/collectors/jina";
import {
  DEFAULT_REDDIT_SUBREDDITS,
  fetchAcquireListings,
  fetchHackerNewsAskHN,
  fetchHackerNewsShowHN,
  fetchIndieHackers,
  fetchProductHuntFeed,
  fetchRedditSubreddits,
  getScannedCandidatesCount,
  resetScannedCandidatesCount,
} from "../src/lib/collectors/sources";
import {
  resolveCandidatesWithHistory,
  type HistoricalSignalMatch,
} from "../src/lib/collectors/url-canonical";
import {
  installFetchMock,
  jsonResponse,
  resetOfflineTestGuard,
  textResponse,
  withEnv,
} from "./helpers/env-guard";

const FIXTURES_DIR = join(process.cwd(), "tests/helpers/fixtures");
const readFixture = (name: string) =>
  readFileSync(join(FIXTURES_DIR, name), "utf8");

describe("Collectors & Jina Throttling Pool", () => {
  beforeEach(() => {
    resetOfflineTestGuard();
    resetScannedCandidatesCount();
    setJinaTimingForTests({
      retryBackoffMs: 5,
      errorBackoffMs: 5,
      anonSpacingMs: 0,
      authSpacingMs: 0,
    });
    setExtraSourcesTimingForTests({
      ghTrendingMinDelayMs: 0,
      ghTrendingMaxDelayMs: 0,
    });
  });

  afterEach(() => {
    setJinaTimingForTests(null);
    setExtraSourcesTimingForTests(null);
    resetOfflineTestGuard();
  });

  describe("Jina Throttling Pool (jina.ts)", () => {
    it("immediately rejects private/loopback/metadata URLs with 0 network calls", async () => {
      const mock = installFetchMock(() => textResponse("should not be called"));
      try {
        assert.equal(
          await fetchViaJinaMarkdown("http://127.0.0.1:8080/internal"),
          null
        );
        assert.equal(
          await fetchViaJinaMarkdown("http://169.254.169.254/latest/meta-data"),
          null
        );
        assert.equal(
          await fetchViaJinaMarkdown("http://localhost:3000/secret"),
          null
        );
        assert.equal(mock.calls.length, 0);
      } finally {
        mock.restore();
      }
    });

    it("retries once on HTTP 429/503 and on network error, then succeeds", async () => {
      let attempt429 = 0;
      const mock1 = installFetchMock((url) => {
        assert.equal(url, "https://r.jina.ai/https://trustmrr.com/");
        attempt429 += 1;
        if (attempt429 === 1) {
          return textResponse("Rate limited", 429);
        }
        return textResponse("#Recovered Markdown", 200);
      });
      try {
        const res = await fetchViaJinaMarkdown("https://trustmrr.com/", 2000);
        assert.ok(res && res.ok);
        assert.equal(await res.text(), "#Recovered Markdown");
        assert.equal(mock1.calls.length, 2);
        assert.equal(mock1.calls[0].headers.authorization, undefined);
      } finally {
        mock1.restore();
      }

      let attemptNetErr = 0;
      const mock2 = installFetchMock(() => {
        attemptNetErr += 1;
        if (attemptNetErr === 1) {
          throw new Error("Socket hang up");
        }
        return textResponse("Recovered after 503/network error", 200);
      });
      try {
        const res = await fetchViaJinaMarkdown("https://acquire.com/", 2000);
        assert.ok(res && res.ok);
        assert.equal(mock2.calls.length, 2);
      } finally {
        mock2.restore();
      }
    });

    it("attaches Authorization: Bearer header when JINA_API_KEY is configured", async () => {
      await withEnv({ JINA_API_KEY: "jina_fake_key_for_test" }, async () => {
        const mock = installFetchMock(() => textResponse("ok", 200));
        try {
          const res = await fetchViaJinaMarkdown("https://indiehackers.com/");
          assert.ok(res?.ok);
          assert.equal(mock.calls.length, 1);
          assert.equal(
            mock.calls[0].headers.authorization,
            "Bearer jina_fake_key_for_test"
          );
          assert.equal(mock.calls[0].headers["x-return-format"], "markdown");
        } finally {
          mock.restore();
        }
      });
    });

    it("caps anonymous concurrency at 2 simultaneous in-flight requests", async () => {
      setJinaTimingForTests({ anonSpacingMs: 2, authSpacingMs: 1 });
      let inFlight = 0;
      let peakInFlight = 0;

      const mock = installFetchMock(async () => {
        inFlight += 1;
        peakInFlight = Math.max(peakInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 25));
        inFlight -= 1;
        return textResponse("slot-ok", 200);
      });

      try {
        const results = await Promise.all([
          fetchViaJinaMarkdown("https://example.com/1"),
          fetchViaJinaMarkdown("https://example.com/2"),
          fetchViaJinaMarkdown("https://example.com/3"),
          fetchViaJinaMarkdown("https://example.com/4"),
          fetchViaJinaMarkdown("https://example.com/5"),
        ]);
        assert.equal(results.length, 5);
        assert.ok(results.every((r) => r?.ok));
        assert.equal(peakInFlight, 2);
      } finally {
        mock.restore();
      }
    });
  });

  describe("1. Hacker News (Show HN)", () => {
    it("parses Algolia API, filters toys, preserves hard monetization overrides, deduplicates URLs, and enriches short posts", async () => {
      const algoliaFixture = readFixture("hn-algolia.json");
      const mock = installFetchMock((url) => {
        if (url.startsWith("https://hn.algolia.com/api/v1/search?tags=show_hn")) {
          return textResponse(algoliaFixture, 200, "application/json");
        }
        if (url === "https://hacker-news.firebaseio.com/v0/item/9001.json") {
          return jsonResponse({
            by: "alice_founder",
            text: "Hi HN! I built MailPulse after losing $3k to silent Stripe webhook failures.",
          });
        }
        if (url === "https://hacker-news.firebaseio.com/v0/item/9002.json") {
          return jsonResponse({
            by: "other_commenter",
            text: "Should not be treated as author self-pitch.",
          });
        }
        if (url === "https://mailpulse.example.com") {
          // Verify SSRF redirect protection on landing page meta fetch: 302 -> safe URL -> HTML
          return new Response("", {
            status: 302,
            headers: { Location: "https://www.mailpulse.example.com/home" },
          });
        }
        if (url === "https://www.mailpulse.example.com/home") {
          return textResponse(
            `<html><head><title>MailPulse</title><meta name="description" content="Real-time Stripe billing &amp; webhook alerting for B2B SaaS." /></head><body></body></html>`,
            200,
            "text/html"
          );
        }
        throw new Error(`Unexpected URL: ${url}`);
      });

      try {
        const excluded = new Set(["https://already-seen.example.com"]);
        const items = await fetchHackerNewsShowHN(4, excluded);

        assert.equal(items.length, 2);
        assert.ok(getScannedCandidatesCount() >= 5);

        const urls = items.map((i) => i.url);
        // MailPulse kept & enriched
        assert.ok(urls.includes("https://mailpulse.example.com"));
        // ChessClub CRM has "chess" (toy word) BUT also "SaaS", "Stripe", "MRR", "CRM" -> kept by HN_HARD_MONETIZATION_OVERRIDE
        assert.ok(urls.includes("https://chessclubcrm.example.com"));
        // Pure Gameboy shader toy, SSRF 127.0.0.1, and excluded historical URL are all filtered out
        assert.ok(!urls.includes("https://github.com/bob/gb-shader"));
        assert.ok(!urls.includes("http://127.0.0.1:8080/admin"));
        assert.ok(!urls.includes("https://already-seen.example.com"));

        const mailPulse = items.find(
          (i) => i.url === "https://mailpulse.example.com"
        )!;
        assert.ok(
          mailPulse.summary.includes(
            "Real-time Stripe billing & webhook alerting"
          )
        );
        assert.ok(mailPulse.summary.includes("losing $3k to silent Stripe"));
        assert.equal(mailPulse.sourceSublabel, "Show HN");
      } finally {
        mock.restore();
      }
    });

    it("automatically falls back to Firebase showstories when Algolia fails", async () => {
      const mock = installFetchMock((url) => {
        if (url.startsWith("https://hn.algolia.com/")) {
          return textResponse("Service Unavailable", 503);
        }
        if (url === "https://hacker-news.firebaseio.com/v0/showstories.json") {
          return jsonResponse([701, 702, 703]);
        }
        if (url === "https://hacker-news.firebaseio.com/v0/item/701.json") {
          return jsonResponse({
            id: 701,
            title: "Show HN: Retro NES emulator in C",
            url: "https://github.com/nes/emu",
            score: 40,
            descendants: 12,
            time: 1795480000,
          });
        }
        if (url === "https://hacker-news.firebaseio.com/v0/item/702.json") {
          return jsonResponse({
            id: 702,
            title: "Show HN: LedgerFlow – Automated SaaS invoice API",
            text: "Built an API for Stripe &amp; tax invoices.",
            url: "https://ledgerflow.example.com",
            score: 36,
            descendants: 9,
            time: 1795481000,
          });
        }
        if (url === "https://hacker-news.firebaseio.com/v0/item/703.json") {
          return jsonResponse({
            id: 703,
            title: "Show HN: Low score post",
            url: "https://lowscore.example.com",
            score: 1,
            descendants: 0,
            time: 1795481000,
          });
        }
        throw new Error(`Unexpected URL: ${url}`);
      });

      try {
        const items = await fetchHackerNewsShowHN(4);
        assert.equal(items.length, 1);
        assert.equal(items[0].url, "https://ledgerflow.example.com");
        assert.equal(
          items[0].summary,
          "Built an API for Stripe & tax invoices."
        );
        assert.equal(items[0].rawMetric, "▲ 36 HN · 💬 9");
      } finally {
        mock.restore();
      }
    });

    it("promotes Ask HN as an independent pain-point stream with noise filtering, top practitioner answer enrichment, and Firebase fallback", async () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const mock = installFetchMock((url) => {
        if (url.startsWith("https://hn.algolia.com/api/v1/search?tags=ask_hn")) {
          return jsonResponse({
            hits: [
              {
                objectID: "91001",
                title: "Ask HN: Who is hiring? (November 2026)",
                story_text: "Remote software engineer roles.",
                points: 420,
                num_comments: 610,
                created_at_i: nowSec - 3600,
              },
              {
                objectID: "91002",
                title: "Ask HN: Dealing with career burnout after layoff",
                story_text: "Looking for advice on taking a break.",
                points: 180,
                num_comments: 95,
                created_at_i: nowSec - 3600,
              },
              {
                objectID: "91003",
                title:
                  "Ask HN: What overpriced B2B SaaS did you replace with a lightweight alternative?",
                story_text:
                  "Our 12-person agency is tired of paying $1,400/mo for bloated enterprise tools.",
                points: 92,
                num_comments: 74,
                children: [910031, 910032, 910033],
                created_at: "2026-11-30T04:00:00Z",
                created_at_i: nowSec - 4 * 3600,
              },
            ],
          });
        }
        if (url === "https://hacker-news.firebaseio.com/v0/item/910031.json") {
          return jsonResponse({
            text: "Switched from DocuSign ($95/seat) to a $19 flat-rate e-signature micro-tool and saved $8k/yr.",
          });
        }
        if (url === "https://hacker-news.firebaseio.com/v0/item/910032.json") {
          return jsonResponse({
            deleted: true,
            text: "Deleted comment should be ignored.",
          });
        }
        if (url === "https://hacker-news.firebaseio.com/v0/item/910033.json") {
          return jsonResponse({
            text: "We badly want a simple Stripe failed-payment Slack alert without paying $299/mo for full dunning suites.",
          });
        }
        throw new Error(`Unexpected Ask HN URL: ${url}`);
      });

      try {
        const items = await fetchHackerNewsAskHN(3);
        assert.equal(items.length, 1);
        assert.equal(items[0].url, "https://news.ycombinator.com/item?id=91003");
        assert.equal(items[0].sourcePlatform, "hackernews");
        assert.equal(items[0].sourceSublabel, "Ask HN 痛点");
        assert.equal(items[0].rawMetric, "💬 74 痛点讨论 · ▲ 92");
        assert.ok(items[0].summary.includes("Top Practitioner Answers:"));
        assert.ok(items[0].summary.includes("Switched from DocuSign"));
        assert.ok(!items[0].summary.includes("Deleted comment"));
      } finally {
        mock.restore();
      }

      // Verify Firebase askstories fallback when Algolia fails
      const fbMock = installFetchMock((url) => {
        if (url.startsWith("https://hn.algolia.com/")) {
          return textResponse("Bad Gateway", 502);
        }
        if (url === "https://hacker-news.firebaseio.com/v0/askstories.json") {
          return jsonResponse([9201, 9202]);
        }
        if (url === "https://hacker-news.firebaseio.com/v0/item/9201.json") {
          return jsonResponse({
            id: 9201,
            title: "Ask HN: Favorite books of 2026?",
            score: 80,
            descendants: 40,
            time: nowSec - 1800,
          });
        }
        if (url === "https://hacker-news.firebaseio.com/v0/item/9202.json") {
          return jsonResponse({
            id: 9202,
            title: "Ask HN: What internal B2B billing tool do you wish existed?",
            text: "Frustrated with QuickBooks invoice reconciliation.",
            score: 28,
            descendants: 19,
            time: nowSec - 1800,
          });
        }
        throw new Error(`Unexpected Ask HN fallback URL: ${url}`);
      });

      try {
        const fallbackItems = await fetchHackerNewsAskHN(2);
        assert.equal(fallbackItems.length, 1);
        assert.equal(
          fallbackItems[0].url,
          "https://news.ycombinator.com/item?id=9202"
        );
        assert.equal(fallbackItems[0].sourceSublabel, "Ask HN 痛点");
      } finally {
        fbMock.restore();
      }
    });

    it("defaults Show HN to top 10 hottest signals from 60-hit Algolia pool and captures broadened founder Ask HN pain points", async () => {
      const nowSec = Math.floor(Date.now() / 1000);
      const showHits = [
        ...Array.from({ length: 14 }, (_, i) => ({
          objectID: String(81000 + i),
          author: `founder_${i}`,
          title: `Show HN: CloudKit ${i + 1} – B2B API workflow automation`,
          story_text:
            "Production-ready B2B SaaS SDK with Stripe billing and transparent pricing for small teams.",
          url: `https://cloudkit-${i + 1}.example.com`,
          points: 10 + i * 25,
          num_comments: 3 + i * 6,
          created_at: new Date((nowSec - 4 * 3600) * 1000).toISOString(),
          created_at_i: nowSec - 4 * 3600,
        })),
        {
          objectID: "81998",
          title: "Show HN: KeywordStuffed SaaS API SDK CLI Agent Workflow Automation CRM",
          story_text:
            "SaaS pricing stripe customer b2b api sdk cli agent workflow automation analytics crm monitor deploy postgres database email marketing seo invoice billing pdf editor studio workspace copilot assistant webhook auth",
          url: "https://keyword-stuffed.example.com",
          points: 6,
          num_comments: 0,
          created_at_i: nowSec - 2 * 3600,
        },
        {
          objectID: "81999",
          title: "Show HN: Retro Gameboy shader raytracer",
          story_text: "Weekend hobby demo.",
          url: "https://github.com/hobby/gb-raytracer",
          points: 999,
          num_comments: 200,
          created_at_i: nowSec - 3600,
        },
      ];

      let seenShowUrl = "";
      let seenAskUrl = "";
      const mock = installFetchMock((url) => {
        if (url.startsWith("https://hn.algolia.com/api/v1/search?tags=show_hn")) {
          seenShowUrl = url;
          return jsonResponse({ hits: showHits });
        }
        if (url.startsWith("https://hn.algolia.com/api/v1/search?tags=ask_hn")) {
          seenAskUrl = url;
          return jsonResponse({
            hits: [
              {
                objectID: "93001",
                title: "Ask HN: Looking for a self-hosted AI monitoring stack recommendation?",
                story_text:
                  "Our startup is struggling with manual LLM observability and cloud costs.",
                points: 45,
                num_comments: 32,
                created_at_i: nowSec - 6 * 3600,
              },
              {
                objectID: "93002",
                title: "Ask HN: How did you get your first 10 paying customers for a B2B devtool?",
                story_text:
                  "Bootstrapped indie founder looking for repeatable distribution and pricing lessons.",
                points: 68,
                num_comments: 54,
                created_at_i: nowSec - 5 * 3600,
              },
              {
                objectID: "93003",
                title: "Ask HN: Best ergonomic chair and standing desk for home office?",
                story_text: "Looking for recommendations.",
                points: 200,
                num_comments: 150,
                created_at_i: nowSec - 3 * 3600,
              },
            ],
          });
        }
        throw new Error(`Unexpected HN URL: ${url}`);
      });

      try {
        const showItems = await fetchHackerNewsShowHN();
        assert.ok(seenShowUrl.includes("hitsPerPage=60"));
        assert.equal(showItems.length, 10);
        // Highest-engagement Show HN (#14, 335 pts) must rank first, keyword-stuffed 6-pt post cannot beat top 10, and hobby raytracer must be filtered
        assert.equal(showItems[0].url, "https://cloudkit-14.example.com");
        assert.ok(!showItems.some((it) => it.url.includes("gb-raytracer")));
        assert.ok(!showItems.some((it) => it.url.includes("keyword-stuffed")));

        const askItems = await fetchHackerNewsAskHN();
        assert.ok(seenAskUrl.includes("hitsPerPage=100"));
        assert.equal(askItems.length, 2);
        assert.deepEqual(
          askItems.map((it) => it.url),
          [
            "https://news.ycombinator.com/item?id=93002",
            "https://news.ycombinator.com/item?id=93001",
          ]
        );
      } finally {
        mock.restore();
      }
    });
  });

  describe("2. Product Hunt", () => {
    it("parses Atom XML, decodes CDATA and HTML entities, and skips unsafe or excluded URLs", async () => {
      const xml = readFixture("producthunt-feed.xml");
      const mock = installFetchMock((url) => {
        assert.equal(url, "https://www.producthunt.com/feed");
        return textResponse(xml, 200, "application/atom+xml");
      });

      try {
        const excluded = new Set([
          "https://www.producthunt.com/posts/already-synced",
        ]);
        const items = await fetchProductHuntFeed(4, excluded);
        assert.equal(items.length, 2);

        assert.equal(
          items[0].title,
          "FormCraft & AI '26 — Instant B2B Intake Forms"
        );
        assert.equal(
          items[0].summary,
          'Turn plain prompts into Stripe-connected & GDPR-compliant client onboarding forms in "60 seconds".'
        );
        assert.equal(
          items[0].url,
          "https://www.producthunt.com/posts/formcraft-ai"
        );
        assert.equal(items[0].sourceSublabel, "PH Top #1");
        assert.equal(items[0].rawMetric, "PH Daily #1");
        assert.equal(
          items[0].launchMeta?.discussionUrl,
          "https://www.producthunt.com/posts/formcraft-ai"
        );

        assert.equal(items[1].title, "DocuSnap Studio");
        assert.equal(
          items[1].summary,
          "Auto-updated product docs screenshots & changelogs for SaaS teams."
        );
        assert.equal(items[1].sourceSublabel, "PH Top #4");
      } finally {
        mock.restore();
      }
    });

    it("enriches live-format Atom entries via 301 redirect, official homepage, JSON-LD, and same-origin /pricing", async () => {
      const liveStyleFeed = `<?xml version="1.0" encoding="UTF-8"?>
<feed xml:lang="en-US" xmlns="http://www.w3.org/2005/Atom">
  <title>Product Hunt — The best new products, every day</title>
  <entry>
    <id>tag:www.producthunt.com,2005:Post/1333286</id>
    <published>2026-11-27T04:08:36-08:00</published>
    <updated>2026-12-02T20:17:25-08:00</updated>
    <link rel="alternate" type="text/html" href="https://www.producthunt.com/products/wellows-3"/>
    <title>Wellows 2.0</title>
    <content type="html">          &lt;p&gt;
            Get cited in ChatGPT and Google AI, and stay cited
          &lt;/p&gt;
          &lt;p&gt;
            &lt;a href="https://www.producthunt.com/products/wellows-3?utm_campaign=producthunt-atom-posts-feed&amp;amp;utm_medium=rss-feed&amp;amp;utm_source=producthunt-atom-posts-feed"&gt;Discussion&lt;/a&gt;
            |
            &lt;a href="https://www.producthunt.com/r/p/1333286?app_id=339"&gt;Link&lt;/a&gt;
          &lt;/p&gt;
</content>
    <author><name>Rohan Chaubey</name></author>
  </entry>
</feed>`;

      const homeHtml = `<!doctype html>
<html>
  <head>
    <title>Wellows — AI Visibility Platform</title>
    <meta property="og:description" content="Track and grow brand citations across ChatGPT, Gemini, and Perplexity." />
    <script type="application/ld+json">
      {"@type":"SoftwareApplication","name":"Wellows","applicationCategory":"BusinessApplication"}
    </script>
  </head>
  <body>
    <script>const decoy = "$0 $1";</script>
    <h1>Monitor and improve your AI search citations</h1>
    <a href="/pricing">Pricing</a>
  </body>
</html>`;

      const pricingHtml = `<!doctype html>
<html>
  <head><title>Pricing | Wellows</title></head>
  <body>
    <div>Starter Plan $49/mo</div>
    <div>Agency Plan $149/month</div>
  </body>
</html>`;

      const mock = installFetchMock((url, _init, call) => {
        if (url === "https://www.producthunt.com/feed") {
          return textResponse(liveStyleFeed, 200, "application/atom+xml");
        }
        if (url === "https://www.producthunt.com/r/p/1333286?app_id=339") {
          assert.equal(call.method, "HEAD");
          return new Response(null, {
            status: 301,
            headers: {
              location:
                "https://wellows.com?ref=producthunt&utm_source=producthunt",
            },
          });
        }
        if (url === "https://wellows.com/") {
          return textResponse(homeHtml, 200, "text/html; charset=utf-8");
        }
        if (url === "https://wellows.com/pricing") {
          return textResponse(pricingHtml, 200, "text/html; charset=utf-8");
        }
        throw new Error(`Unexpected fetch: ${call.method} ${url}`);
      });

      try {
        const items = await fetchProductHuntFeed(15);
        assert.equal(items.length, 1);
        const item = items[0];

        assert.equal(item.title, "Wellows 2.0");
        assert.equal(item.rawMetric, "PH Daily #1");
        assert.equal(item.sourceSublabel, "PH Top #1");
        assert.equal(item.launchMeta?.productUrl, "https://wellows.com/");
        assert.equal(
          item.launchMeta?.discussionUrl,
          "https://www.producthunt.com/products/wellows-3"
        );
        assert.equal(
          item.publishedAt,
          new Date("2026-12-02T20:17:25-08:00").toISOString()
        );
        assert.ok(!item.summary.includes("<p>"));
        assert.ok(!item.summary.includes("Discussion"));
        assert.ok(!item.summary.includes("utm_campaign"));
        assert.ok(
          item.summary.includes("Get cited in ChatGPT and Google AI, and stay cited")
        );
        assert.ok(
          item.summary.includes(
            "Track and grow brand citations across ChatGPT, Gemini, and Perplexity."
          )
        );
        assert.ok(
          item.summary.includes("Monitor and improve your AI search citations")
        );
        assert.ok(item.summary.includes("BusinessApplication"));
        assert.ok(item.summary.includes("$49/mo"));
        assert.ok(item.summary.includes("$149/month"));
      } finally {
        mock.restore();
      }
    });

    it("blocks SSRF targets on /r/p/ redirects and degrades gracefully", async () => {
      const feed = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <published>2026-12-02T10:00:00Z</published>
    <link rel="alternate" type="text/html" href="https://www.producthunt.com/products/ssrf-test"/>
    <title>SSRF Guard App</title>
    <content type="html">&lt;p&gt;Safe tagline&lt;/p&gt;&lt;p&gt;&lt;a href="https://www.producthunt.com/products/ssrf-test"&gt;Discussion&lt;/a&gt; | &lt;a href="https://www.producthunt.com/r/p/9999?app_id=339"&gt;Link&lt;/a&gt;&lt;/p&gt;</content>
  </entry>
</feed>`;

      const mock = installFetchMock((url) => {
        if (url === "https://www.producthunt.com/feed") {
          return textResponse(feed, 200, "application/atom+xml");
        }
        if (url === "https://www.producthunt.com/r/p/9999?app_id=339") {
          return new Response(null, {
            status: 302,
            headers: { location: "http://127.0.0.1:8080/admin" },
          });
        }
        throw new Error(`SSRF target must never be fetched: ${url}`);
      });

      try {
        const items = await fetchProductHuntFeed(15);
        assert.equal(items.length, 1);
        assert.equal(items[0].launchMeta?.productUrl, undefined);
        assert.equal(
          items[0].launchMeta?.discussionUrl,
          "https://www.producthunt.com/products/ssrf-test"
        );
        assert.equal(items[0].summary, "Safe tagline");
        assert.ok(!mock.calls.some((c) => c.url.includes("127.0.0.1")));
      } finally {
        mock.restore();
      }
    });

    it("caps scan strictly to Top 15 leaderboard window and deduplicates resolved official URLs", async () => {
      const entriesXml = Array.from({ length: 20 }, (_, i) => {
        const rank = i + 1;
        const redirectTag =
          rank === 14
            ? `&lt;p&gt;&lt;a href="https://www.producthunt.com/products/app-${rank}"&gt;Discussion&lt;/a&gt; | &lt;a href="https://www.producthunt.com/r/p/555?app_id=339"&gt;Link&lt;/a&gt;&lt;/p&gt;`
            : "";
        return `
  <entry>
    <published>2026-12-02T10:00:00Z</published>
    <link rel="alternate" type="text/html" href="https://www.producthunt.com/products/app-${rank}"/>
    <title>App ${rank}</title>
    <content type="html">&lt;p&gt;Tagline ${rank}&lt;/p&gt;${redirectTag}</content>
  </entry>`;
      }).join("\n");

      const feed = `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom">${entriesXml}</feed>`;

      const mock = installFetchMock((url) => {
        if (url === "https://www.producthunt.com/feed") {
          return textResponse(feed, 200, "application/atom+xml");
        }
        if (url === "https://www.producthunt.com/r/p/555?app_id=339") {
          return new Response(null, {
            status: 301,
            headers: { location: "https://already-on-hn.com?ref=producthunt" },
          });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });

      try {
        const excluded = new Set<string>([
          ...Array.from(
            { length: 12 },
            (_, i) => `https://www.producthunt.com/products/app-${i + 1}`
          ),
          "https://already-on-hn.com/",
        ]);
        const items = await fetchProductHuntFeed(15, excluded);
        assert.equal(getScannedCandidatesCount(), 20);
        // #1..#12 excluded by PH URL, #14 excluded via cross-platform official URL, #16..#20 outside Top 15 window
        assert.deepEqual(
          items.map((i) => i.sourceSublabel),
          ["PH Top #13", "PH Top #15"]
        );
      } finally {
        mock.restore();
      }
    });
  });

  describe("3. Indie Hackers", () => {
    it("parses home hot posts, filters legacy /post/tech/ paths, drops >7d stale posts, and extracts Build Board revenue", async () => {
      const homeMd = readFixture("indiehackers-home.md");
      const productsMd = readFixture("indiehackers-products.md");
      const freshIso = new Date(Date.now() - 3 * 3600 * 1000).toISOString();

      const mock = installFetchMock((url) => {
        if (url === "https://r.jina.ai/https://www.indiehackers.com/") {
          return textResponse(homeMd, 200);
        }
        if (
          url ===
          "https://r.jina.ai/https://www.indiehackers.com/products?revenueVerification=stripe&sorting=newest-first"
        ) {
          return textResponse(productsMd, 200);
        }
        if (
          url ===
          "https://r.jina.ai/https://www.indiehackers.com/post/numbers/ai-pdf-12k-mrr-abc123"
        ) {
          return textResponse(
            `Published Time: ${freshIso}\nMarkdown Content:\nWe launched six months ago focusing on automated invoice parsing for accounting firms and crossed $12,000 MRR with 92% margins and zero paid ads.`,
            200
          );
        }
        if (
          url ===
          "https://r.jina.ai/https://www.indiehackers.com/post/stale-5k-mrr-xyz999"
        ) {
          return textResponse(
            `Published Time: 2024-05-01T00:00:00Z\nMarkdown Content:\nThis post is from 2024 and must be discarded by the 7-day freshness gate even though it has high upvotes.`,
            200
          );
        }
        throw new Error(`Unexpected IH URL: ${url}`);
      });

      try {
        const excluded = new Set([
          "https://www.indiehackers.com/post/historical-seen-thread",
          "https://www.indiehackers.com/product/seen-prod",
        ]);
        const items = await fetchIndieHackers(4, excluded);

        assert.equal(items.length, 2);
        const urls = items.map((i) => i.url);
        assert.ok(
          urls.includes(
            "https://www.indiehackers.com/post/numbers/ai-pdf-12k-mrr-abc123"
          )
        );
        assert.ok(
          urls.includes("https://www.indiehackers.com/product/clipflow")
        );
        // Legacy /post/tech/ and >7d stale post are both absent
        assert.ok(
          !urls.some((u) => u.includes("/post/tech/")) &&
            !urls.some((u) => u.includes("stale-5k-mrr"))
        );

        const buildBoard = items.find(
          (i) => i.url === "https://www.indiehackers.com/product/clipflow"
        )!;
        assert.equal(buildBoard.sourceSublabel, "IH Build Board");
        assert.equal(buildBoard.rawMetric, "$8.4k · ▲ 28");

        const numbersPost = items.find((i) =>
          i.url.includes("ai-pdf-12k-mrr-abc123")
        )!;
        assert.equal(numbersPost.sourceSublabel, "IH 营收快讯");
        assert.ok(numbersPost.summary.includes("crossed $12,000 MRR"));
      } finally {
        mock.restore();
      }
    });

    it("uses single-attempt fail-fast Jina list fetches when JINA_API_KEY is unset so blocked IH does not starve anonymous Jina slots", async () => {
      let jinaListCalls = 0;
      const mock = installFetchMock((url) => {
        if (url.startsWith("https://r.jina.ai/https://www.indiehackers.com")) {
          jinaListCalls += 1;
          return textResponse("Upstream Cloudflare challenge", 503);
        }
        throw new Error(`Unexpected IH URL: ${url}`);
      });

      try {
        const items = await fetchIndieHackers(4);
        assert.deepEqual(items, []);
        assert.equal(
          jinaListCalls,
          2,
          "Anonymous Jina IH list fetches must fail fast in 1 attempt per URL (2 total, not 4 retries)"
        );
      } finally {
        mock.restore();
      }
    });
  });

  describe("4. Acquire.com", () => {
    it("filters tech slugs from sitemap.xml, excludes blacklisted industries, and extracts ARR / TTM metrics", async () => {
      const sitemapXml = readFixture("acquire-sitemap.xml");
      const detailMd = readFixture("acquire-detail.md");

      const mock = installFetchMock((url) => {
        if (url === "https://app.acquire.com/sitemap.xml") {
          return textResponse(sitemapXml, 200, "application/xml");
        }
        if (
          url ===
          "https://r.jina.ai/https://app.acquire.com/public/a1b2-b2b-ai-crm-saas"
        ) {
          return textResponse(detailMd, 200);
        }
        if (
          url ===
          "https://r.jina.ai/https://app.acquire.com/public/c3d4-shopify-analytics-plugin"
        ) {
          return textResponse(
            `Title: Shopify Analytics Plugin | Acquire.com\nMarkdown Content:\nRecurring merchant analytics app.\nTTM revenue: $84k\nLast month revenue: $7.2k`,
            200
          );
        }
        throw new Error(`Unexpected Acquire URL: ${url}`);
      });

      try {
        const excluded = new Set([
          "https://app.acquire.com/public/already-synced-saas",
        ]);
        const items = await fetchAcquireListings(4, excluded);

        assert.equal(items.length, 2);
        assert.equal(
          items[0].url,
          "https://app.acquire.com/public/a1b2-b2b-ai-crm-saas"
        );
        assert.equal(items[0].title, "Profitable B2B AI CRM SaaS");
        assert.equal(items[0].rawMetric, "ARR $195k · 净利 $142k");

        assert.equal(
          items[1].url,
          "https://app.acquire.com/public/c3d4-shopify-analytics-plugin"
        );
        assert.equal(items[1].rawMetric, "年收 $84k · 月收 $7.2k");
      } finally {
        mock.restore();
      }
    });

    it("falls back to saas-companies-for-sale when sitemap fails", async () => {
      const fallbackMd = readFixture("acquire-fallback.md");
      const mock = installFetchMock((url) => {
        if (url === "https://app.acquire.com/sitemap.xml") {
          return textResponse("Upstream error", 502);
        }
        if (
          url ===
          "https://r.jina.ai/https://acquire.com/saas-companies-for-sale/"
        ) {
          return textResponse(fallbackMd, 200);
        }
        throw new Error(`Unexpected Acquire fallback URL: ${url}`);
      });

      try {
        const excluded = new Set([
          "https://app.acquire.com/startup/already-synced-fallback",
        ]);
        const items = await fetchAcquireListings(3, excluded);
        assert.equal(items.length, 1);
        assert.equal(
          items[0].url,
          "https://app.acquire.com/startup/warmup-saas-01"
        );
        assert.equal(items[0].sourceSublabel, "Acquire SaaS 精选");
        assert.ok(items[0].rawMetric.includes("叫价 $120k"));
      } finally {
        mock.restore();
      }
    });
  });

  describe("5. TrustMRR", () => {
    it("filters anonymous slugs & <$150 toys, parses What's happening feed, enriches detail MRR, and deduplicates", async () => {
      const homeMd = readFixture("trustmrr-home.md");
      const detailMd = readFixture("trustmrr-detail.md");

      const mock = installFetchMock((url) => {
        if (url === "https://r.jina.ai/https://trustmrr.com/") {
          return textResponse(homeMd, 200);
        }
        if (url === "https://r.jina.ai/https://trustmrr.com/acquire") {
          // Return duplicate invoicepilot card to verify seenUrls deduplication
          return textResponse(
            `[FOR SALE ![logo](https://trustmrr.com/l1.png) ### InvoicePilot Revenue $14.5k Price $180k](https://trustmrr.com/startup/invoicepilot)`,
            200
          );
        }
        if (
          url ===
          "https://r.jina.ai/https://trustmrr.com/startup/invoicepilot"
        ) {
          return textResponse(detailMd, 200);
        }
        if (
          url === "https://r.jina.ai/https://trustmrr.com/startup/rankpulse"
        ) {
          return textResponse(
            `Title: RankPulse | TrustMRR\nMarkdown Content:\n# RankPulse\nAutomated SEO rank anomaly tracker doing MRR $6.2k with 120 agency teams.`,
            200
          );
        }
        throw new Error(`Unexpected TrustMRR URL: ${url}`);
      });

      try {
        const excluded = new Set([
          "https://trustmrr.com/startup/already-seen-mrr",
        ]);
        const items = await fetchTrustMrr(10, excluded);

        assert.equal(items.length, 2);
        const urls = items.map((i) => i.url);
        assert.deepEqual(urls, [
          "https://trustmrr.com/startup/invoicepilot",
          "https://trustmrr.com/startup/rankpulse",
        ]);

        // Detail MRR enriched cleanly
        assert.equal(items[0].title, "InvoicePilot");
        assert.ok(items[0].rawMetric.startsWith("MRR $4.8k"));
        assert.ok(items[0].summary.includes("Startup Details:"));

        // Feed item parsed & enriched
        assert.equal(items[1].sourceSublabel, "TrustMRR 动态");
        assert.ok(items[1].rawMetric.startsWith("MRR $6.2k"));
      } finally {
        mock.restore();
      }
    });

    it("falls back to direct TrustMRR JSON-LD SSR HTML when r.jina.ai fails and enriches productUrl & MRR", async () => {
      const acquireHtml = `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "OfferCatalog",
            itemListElement: [
              {
                "@type": "ListItem",
                position: 1,
                url: "https://trustmrr.com/startup/hidden-business-90",
                item: {
                  "@type": "Product",
                  name: "Stealth Company",
                  url: "https://trustmrr.com/startup/hidden-business-90",
                  description: "Anonymous listing",
                  additionalProperty: [
                    { name: "Verified revenue, last 30 days", value: 9000 },
                  ],
                },
              },
              {
                "@type": "ListItem",
                position: 2,
                url: "https://trustmrr.com/startup/pdf-vault",
                item: {
                  "@type": "Product",
                  name: "PDF Vault",
                  url: "https://trustmrr.com/startup/pdf-vault",
                  category: "Marketplace",
                  description: "Done-for-you digital PDF business-in-a-box.",
                  additionalProperty: [
                    { name: "Verified revenue, last 30 days", value: 8769 },
                    { name: "Revenue multiple", value: 0.62 },
                    { name: "Profit margin, last 30 days", value: 95 },
                  ],
                  offers: { price: 65000, priceCurrency: "USD" },
                },
              },
            ],
          },
        ],
      })}</script></head><body></body></html>`;

      const detailHtml = `<!doctype html><html><head>
        <meta name="description" content="PDF Vault is a marketplace. $8,769/month in verified Stripe revenue. $2,322 MRR. 95% profit margin.">
        <script type="application/ld+json">${JSON.stringify({
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "Organization",
              name: "PDF Vault",
              url: "https://pdfvault.so/",
            },
          ],
        })}</script>
      </head><body></body></html>`;

      const mock = installFetchMock((url) => {
        if (url.startsWith("https://r.jina.ai/")) {
          return textResponse("Service Unavailable", 503);
        }
        if (url === "https://trustmrr.com/acquire") {
          return textResponse(acquireHtml, 200, "text/html");
        }
        if (url === "https://trustmrr.com/") {
          return textResponse("<!doctype html><html></html>", 200, "text/html");
        }
        if (url === "https://trustmrr.com/startup/pdf-vault") {
          return textResponse(detailHtml, 200, "text/html");
        }
        throw new Error(`Unexpected fallback TrustMRR URL: ${url}`);
      });

      try {
        const items = await fetchTrustMrr(5);
        assert.equal(items.length, 1);
        assert.equal(items[0]!.url, "https://trustmrr.com/startup/pdf-vault");
        assert.equal(items[0]!.title, "PDF Vault");
        assert.equal(items[0]!.launchMeta?.productUrl, "https://pdfvault.so/");
        assert.ok(items[0]!.rawMetric.startsWith("MRR $2,322"));
        assert.ok(items[0]!.summary.includes("95% profit margin"));
      } finally {
        mock.restore();
      }
    });

    it("tops up partial Jina hits (< limit) via direct TrustMRR JSON-LD without duplicating Jina cards, and falls back to direct detail HTML when Jina detail 429s", async () => {
      const partialJinaHomeMd = `[FOR SALE ![logo](https://trustmrr.com/s.png) ### AskStanley AI Revenue $7.2k Price $95k](https://trustmrr.com/startup/askstanley)`;
      const acquireHtml = `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "OfferCatalog",
            itemListElement: [
              {
                "@type": "ListItem",
                position: 1,
                url: "https://trustmrr.com/startup/askstanley",
                item: {
                  "@type": "Product",
                  name: "AskStanley AI",
                  url: "https://trustmrr.com/startup/askstanley",
                  description: "Duplicate of Jina hit — must be deduplicated.",
                  additionalProperty: [
                    { name: "Verified revenue, last 30 days", value: 7200 },
                  ],
                },
              },
              {
                "@type": "ListItem",
                position: 2,
                url: "https://trustmrr.com/startup/directroles",
                item: {
                  "@type": "Product",
                  name: "DirectRoles",
                  url: "https://trustmrr.com/startup/directroles",
                  category: "Recruiting",
                  description: "Verified direct hiring board.",
                  additionalProperty: [
                    { name: "Verified revenue, last 30 days", value: 22733 },
                  ],
                  offers: { price: 140000, priceCurrency: "USD" },
                },
              },
            ],
          },
        ],
      })}</script></head><body></body></html>`;

      const makeDetailHtml = (site: string, mrr: string) =>
        `<!doctype html><html><head>
          <meta name="description" content="Verified Stripe startup doing ${mrr} MRR with recurring B2B subscriptions.">
          <script type="application/ld+json">${JSON.stringify({
            "@context": "https://schema.org",
            "@graph": [{ "@type": "Organization", url: site }],
          })}</script>
        </head><body></body></html>`;

      const mock = installFetchMock((url) => {
        if (url === "https://r.jina.ai/https://trustmrr.com/") {
          return textResponse(partialJinaHomeMd, 200);
        }
        if (url === "https://r.jina.ai/https://trustmrr.com/acquire") {
          return textResponse("Rate limited", 429);
        }
        if (
          url === "https://r.jina.ai/https://trustmrr.com/startup/askstanley"
        ) {
          return textResponse("Rate limited", 429);
        }
        if (url === "https://trustmrr.com/acquire") {
          return textResponse(acquireHtml, 200, "text/html");
        }
        if (url === "https://trustmrr.com/") {
          return textResponse("<!doctype html><html></html>", 200, "text/html");
        }
        if (url === "https://trustmrr.com/startup/askstanley") {
          return textResponse(
            makeDetailHtml("https://askstanley.ai", "$7.2k"),
            200,
            "text/html"
          );
        }
        if (url === "https://trustmrr.com/startup/directroles") {
          return textResponse(
            makeDetailHtml("https://directroles.com", "$18.4k"),
            200,
            "text/html"
          );
        }
        throw new Error(`Unexpected partial-topup TrustMRR URL: ${url}`);
      });

      try {
        const items = await fetchTrustMrr(8);
        assert.equal(items.length, 2);
        assert.deepEqual(
          items.map((i) => i.url),
          [
            "https://trustmrr.com/startup/directroles",
            "https://trustmrr.com/startup/askstanley",
          ]
        );
        const stanley = items.find((i) => i.url.endsWith("/askstanley"))!;
        assert.equal(stanley.launchMeta?.productUrl, "https://askstanley.ai");
        assert.ok(stanley.rawMetric.startsWith("MRR $7.2k"));
      } finally {
        mock.restore();
      }
    });
  });

  describe("6. App Store (US / JP Top Grossing)", () => {
    it("filters Big Tech & hardware apps, applies new-launch bonus, deduplicates bundleId across regions, and enforces category & 5+5 quotas", async () => {
      const recentReleaseIso = new Date(
        Date.now() - 60 * 86400 * 1000
      ).toISOString();
      const rawJson = readFixture("appstore-rss.json").replaceAll(
        "{{RECENT_DATE}}",
        recentReleaseIso
      );
      const feeds = JSON.parse(rawJson) as Record<string, unknown>;

      const mock = installFetchMock((url) => {
        if (url.includes("/us/rss/topgrossingapplications/limit=60/genre=6007/")) {
          return jsonResponse(feeds.us6007);
        }
        if (url.includes("/us/rss/topgrossingapplications/limit=60/genre=6002/")) {
          return jsonResponse(feeds.us6002);
        }
        if (url.includes("/jp/rss/topgrossingapplications/limit=60/genre=6007/")) {
          return jsonResponse(feeds.jp6007);
        }
        if (url.includes("/jp/rss/topgrossingapplications/limit=60/genre=6002/")) {
          return jsonResponse(feeds.jp6002);
        }
        if (
          /\/(us|jp)\/rss\/topgrossingapplications\/limit=60\/genre=(6008|6013|6017|6000)\/json/.test(
            url
          )
        ) {
          return jsonResponse({ feed: { entry: [] } });
        }
        throw new Error(`Unexpected iTunes URL: ${url}`);
      });

      try {
        const items = await fetchAppStoreTopGrossing(10);
        assert.equal(items.length, 10);

        const usItems = items.filter((i) => i.sourceSublabel.startsWith("美区"));
        const jpItems = items.filter((i) => i.sourceSublabel.startsWith("日区"));
        assert.equal(usItems.length, 5);
        assert.equal(jpItems.length, 5);

        // Big Tech & hardware companion filtered out
        assert.ok(!items.some((i) => /ChatGPT|Google|RoadCam/i.test(i.title)));

        // Cross-region bundleId deduplicated (VoiceMemo AI Note appears only once)
        const voiceMemoMatches = items.filter((i) =>
          i.title.includes("VoiceMemo AI Note")
        );
        assert.equal(voiceMemoMatches.length, 1);

        // Category caps enforced: QR <= 1, Cleaner <= 2, VPN/Adblock <= 2
        const qrCount = items.filter((i) => /\bqr\b|barcode/i.test(i.title)).length;
        const cleanerCount = items.filter((i) => /cleaner/i.test(i.title)).length;
        const vpnCount = items.filter(
          (i) => /\bvpn\b|proxy|adblock|広告ブロック/i.test(i.title)
        ).length;
        assert.equal(qrCount, 1);
        assert.equal(cleanerCount, 2);
        assert.equal(vpnCount, 2);

        // Freshness year tag applied
        assert.ok(items[0].rawMetric.includes("新黑马"));
      } finally {
        mock.restore();
      }
    });

    it("scans all 6 high-IAP genres (6007/6002/6008/6013/6017/6000), filters new-genre giants & hardware, and enforces multi-genre diversity", async () => {
      assert.equal(APPSTORE_CHARTS.length, 12);
      const recentIso = new Date(Date.now() - 30 * 86400 * 1000).toISOString();
      const makeEntry = (
        id: string,
        name: string,
        artist: string,
        summary: string,
        country: "us" | "jp" = "us"
      ) => ({
        "im:name": { label: name },
        "im:artist": { label: artist },
        summary: { label: summary },
        id: {
          label: `https://apps.apple.com/${country}/app/${id}/id${id}`,
          attributes: { "im:id": id, "im:bundleId": `com.indie.${id}` },
        },
        "im:releaseDate": { label: recentIso },
      });

      const requestedGenres = new Set<string>();
      const mock = installFetchMock((url) => {
        const m = url.match(/\/(us|jp)\/rss\/topgrossingapplications\/limit=60\/genre=(\d+)\/json/);
        assert.ok(m, `Unexpected AppStore URL: ${url}`);
        const key = `${m[1]}:${m[2]}`;
        requestedGenres.add(key);

        if (key === "us:6008") {
          return jsonResponse({
            feed: {
              entry: [
                makeEntry("100", "Snapchat", "Snap, Inc.", "Photo & video messaging giant"),
                makeEntry("101", "CapCut - Video Editor", "Bytedance Pte. Ltd.", "Video editor"),
                makeEntry("102", "Facetune AI", "Lightricks Ltd.", "Selfie editor"),
                makeEntry("103", "Gimbal Pro Stabilizer", "ActionTech", "Bluetooth gimbal companion app"),
                makeEntry("104", "ClipCaption AI Teleprompter", "SoloLens LLC", "Annual subscription AI caption & teleprompter"),
                makeEntry("105", "HeadshotStudio AI", "PixelIndie", "Weekly subscription headshot generator"),
                makeEntry("106", "ReelCut Auto", "CreatorIndie", "Subscription video cutter"),
              ],
            },
          });
        }
        if (key === "us:6013") {
          return jsonResponse({
            feed: {
              entry: [
                makeEntry("201", "MyFitnessPal", "MyFitnessPal, Inc.", "Calorie counter"),
                makeEntry("202", "Smart Scale BMI Sync", "ScaleCorp", "Bluetooth smart scale tracker"),
                makeEntry("203", "SnapCalorie Macro AI", "IndieHealth Studio", "Free trial & annual subscription macro scanner"),
              ],
            },
          });
        }
        if (key === "us:6017") {
          return jsonResponse({
            feed: {
              entry: [
                makeEntry("301", "Duolingo", "Duolingo", "Language lessons"),
                makeEntry("302", "FlashDeck Med Exam AI", "MedPrep Indie", "Annual subscription flashcard & quiz tutor"),
              ],
            },
          });
        }
        if (key === "us:6000") {
          return jsonResponse({
            feed: {
              entry: [
                makeEntry("401", "Slack", "Salesforce", "Team chat"),
                makeEntry("402", "SnapReceipt Tax Scanner", "LedgerSolo LLC", "Monthly subscription invoice & receipt scanner"),
              ],
            },
          });
        }
        if (key === "jp:6013") {
          return jsonResponse({
            feed: {
              entry: [
                makeEntry("501", "あすけんダイエット", "asken Inc.", "食事記録", "jp"),
                makeEntry("502", "筋トレメモ AI", "Tokyo Indie Dev", "月額サブスク・無料トライアル対応の筋トレ記録", "jp"),
              ],
            },
          });
        }
        if (key === "jp:6017") {
          return jsonResponse({
            feed: {
              entry: [
                makeEntry("601", "スタディサプリ", "Recruit Co.,Ltd.", "学習アプリ", "jp"),
                makeEntry("602", "TOEIC 暗記フラッシュ", "Kana Studio", "年額サブスク単語・資格暗記", "jp"),
              ],
            },
          });
        }
        if (key === "jp:6000") {
          return jsonResponse({
            feed: {
              entry: [
                makeEntry("701", "マネーフォワード クラウド確定申告", "Money Forward, Inc.", "会計", "jp"),
                makeEntry("702", "請求書ポケット AI", "Osaka Micro Lab", "月額サブスク請求書・領収書作成", "jp"),
              ],
            },
          });
        }
        return jsonResponse({ feed: { entry: [] } });
      });

      try {
        const items = await fetchAppStoreTopGrossing(8);
        assert.equal(requestedGenres.size, 12);
        assert.equal(items.length, 8);

        // Corporate giants & hardware apps across Photo, Health, Education, Business are 100% excluded
        assert.ok(
          !items.some((i) =>
            /Snapchat|CapCut|Facetune|Gimbal|MyFitnessPal|Smart Scale|Duolingo|Slack|あすけん|スタディサプリ|マネーフォワード/i.test(
              i.title
            )
          )
        );

        // US Pass 1 caps us:6008 at 2 items (Math.ceil(8/6)=2), allowing 6013/6017/6000 to enter cleanly!
        const sublabels = items.map((i) => i.sourceSublabel);
        assert.equal(
          sublabels.filter((s) => s.startsWith("美区摄影畅销")).length,
          2
        );
        assert.ok(sublabels.some((s) => s.startsWith("美区健康畅销")));
        assert.ok(sublabels.some((s) => s.startsWith("美区教育畅销")));
        assert.ok(sublabels.some((s) => s.startsWith("美区商务畅销")));
        assert.ok(sublabels.some((s) => s.startsWith("日区健康畅销")));
        assert.ok(sublabels.some((s) => s.startsWith("日区教育畅销")));
        assert.ok(sublabels.some((s) => s.startsWith("日区商务畅销")));
      } finally {
        mock.restore();
      }
    });

    it("excludes recent cross-region & renamed-slug duplicates by Apple track ID before consuming quota and deduplicates same-run entries without bundleId", async () => {
      const recentIso = new Date(Date.now() - 20 * 86400 * 1000).toISOString();
      const makeEntry = (
        trackId: string,
        slug: string,
        name: string,
        artist: string,
        country: "us" | "jp",
        bundleId?: string
      ) => ({
        "im:name": { label: name },
        "im:artist": { label: artist },
        summary: { label: "Weekly & annual subscription AI assistant tool" },
        id: {
          label: `https://apps.apple.com/${country}/app/${slug}/id${trackId}?uo=2`,
          attributes: {
            "im:id": trackId,
            ...(bundleId ? { "im:bundleId": bundleId } : {}),
          },
        },
        "im:releaseDate": { label: recentIso },
      });

      // Mirror the exact 5 failure patterns from 2026-12-21:
      // 1) US renamed slug, 2) JP->US cross-region, 3) JP renamed slug,
      // 4) US->JP cross-region, 5) US milestone URL -> JP cross-region
      const excludeUrls = new Set<string>([
        "https://apps.apple.com/us/app/lens-scan-identify-anything/id6560107458",
        "https://apps.apple.com/jp/app/pollo-ai-video/id6740024098",
        "https://apps.apple.com/jp/app/pulsewell-heart-rate-health/id6758427290",
        "https://apps.apple.com/us/app/praktika-ai-language-tutor/id1624701477",
        "https://apps.apple.com/us/app/kick-live-streaming/id6446202561#milestone-2026-12-04",
      ]);

      const recentHistory: HistoricalSignalMatch[] = [
        {
          id: "sig-hist-1",
          dateKey: "2026-11-26",
          sourcePlatform: "appstore",
          sourceSublabel: "美区工具畅销 #41",
          sourceUrl:
            "https://apps.apple.com/us/app/lens-scan-identify-anything/id6560107458",
        },
        {
          id: "sig-hist-2",
          dateKey: "2026-12-02",
          sourcePlatform: "appstore",
          sourceSublabel: "日区摄影畅销 #17",
          sourceUrl: "https://apps.apple.com/jp/app/pollo-ai-video/id6740024098",
        },
        {
          id: "sig-hist-3",
          dateKey: "2026-12-08",
          sourcePlatform: "appstore",
          sourceSublabel: "日区健康畅销 #50",
          sourceUrl:
            "https://apps.apple.com/jp/app/pulsewell-heart-rate-health/id6758427290",
        },
        {
          id: "sig-hist-4",
          dateKey: "2026-12-12",
          sourcePlatform: "appstore",
          sourceSublabel: "美区教育畅销 #31",
          sourceUrl:
            "https://apps.apple.com/us/app/praktika-ai-language-tutor/id1624701477",
        },
        {
          id: "sig-hist-5",
          dateKey: "2026-12-04",
          sourcePlatform: "appstore",
          sourceSublabel: "美区摄影畅销 #21",
          sourceUrl:
            "https://apps.apple.com/us/app/kick-live-streaming/id6446202561",
        },
      ];

      const mock = installFetchMock((url) => {
        const m = url.match(
          /\/(us|jp)\/rss\/topgrossingapplications\/limit=60\/genre=(\d+)\/json/
        );
        assert.ok(m, `Unexpected AppStore URL: ${url}`);
        const key = `${m[1]}:${m[2]}`;

        if (key === "us:6002") {
          return jsonResponse({
            feed: {
              entry: [
                // Renamed slug (same US region, same id6560107458) -> MUST skip
                makeEntry(
                  "6560107458",
                  "scan-search-identify-anything",
                  "Scan Search: Identify Anything",
                  "EvenEdge",
                  "us"
                ),
                // Cross-region duplicate (previously in JP, same id6740024098) -> MUST skip
                makeEntry(
                  "6740024098",
                  "pollo-ai-video-image",
                  "Pollo AI: AI Video & Image",
                  "COCOSOFT",
                  "us"
                ),
                // Brand new US app #1 (appears in JP too with different/missing bundleId)
                makeEntry(
                  "6800001001",
                  "fresh-us-one",
                  "FreshNote AI",
                  "IndieOne",
                  "us",
                  "com.indie.fresh.us"
                ),
                // Brand new US app #2
                makeEntry(
                  "6800001002",
                  "fresh-us-two",
                  "PromptDeck Studio",
                  "IndieTwo",
                  "us",
                  "com.indie.two"
                ),
              ],
            },
          });
        }
        if (key === "jp:6013") {
          return jsonResponse({
            feed: {
              entry: [
                // Renamed slug in JP (id6758427290) -> MUST skip
                makeEntry(
                  "6758427290",
                  "pulsewell-blood-sugar",
                  "PulseWell: 血糖値トラッカー",
                  "novaxhk",
                  "jp"
                ),
                // Cross-region duplicate from US (id1624701477) -> MUST skip
                makeEntry(
                  "1624701477",
                  "praktika-jp-tutor",
                  "AI英会話アプリ Praktika",
                  "Praktika.ai",
                  "jp"
                ),
                // Cross-region duplicate from US milestone URL (id6446202561) -> MUST skip
                makeEntry(
                  "6446202561",
                  "kick-live-jp",
                  "Kick - ライブ配信",
                  "Kick Streaming",
                  "jp"
                ),
                // Same-run cross-region duplicate of FreshNote AI (same trackId 6800001001, different bundleId!) -> MUST skip
                makeEntry(
                  "6800001001",
                  "fresh-jp-dup",
                  "FreshNote AI 日本語版",
                  "IndieOne",
                  "jp",
                  "com.indie.fresh.jp"
                ),
                // Brand new JP app #1
                makeEntry(
                  "6800002001",
                  "fresh-jp-one",
                  "AI単語帳 Master",
                  "Tokyo Indie",
                  "jp",
                  "jp.indie.one"
                ),
                // Brand new JP app #2
                makeEntry(
                  "6800002002",
                  "fresh-jp-two",
                  "レシート整理 AI",
                  "Osaka Indie",
                  "jp",
                  "jp.indie.two"
                ),
              ],
            },
          });
        }
        return jsonResponse({ feed: { entry: [] } });
      });

      try {
        const items = await fetchAppStoreTopGrossing(4, excludeUrls);
        assert.equal(items.length, 4, "fills 100% of requested quota with brand-new apps");
        assert.deepEqual(
          items.map((i) => i.title),
          [
            "FreshNote AI (IndieOne)",
            "PromptDeck Studio (IndieTwo)",
            "AI単語帳 Master (Tokyo Indie)",
            "レシート整理 AI (Osaka Indie)",
          ]
        );

        // Downstream resolveCandidatesWithHistory admits ALL 4 with 0 skipped!
        const resolved = resolveCandidatesWithHistory({
          candidates: items,
          todayDateKey: "2026-12-21",
          todayExisting: [],
          recentWindowHistory: recentHistory,
          olderHistoricalMatches: [],
        });
        assert.equal(resolved.toDistill.length, 4);
        assert.equal(resolved.skipped.length, 0);
      } finally {
        mock.restore();
      }
    });

    it("pre-filters >= 30d sticky App Store duplicates while preserving breakout Growth Milestone rank jumps", async () => {
      const recentIso = new Date(Date.now() - 45 * 86400 * 1000).toISOString();
      const makeEntry = (
        trackId: string,
        slug: string,
        name: string,
        artist: string,
        country: "us" | "jp"
      ) => ({
        "im:name": { label: name },
        "im:artist": { label: artist },
        summary: { label: "Annual subscription AI workflow tool" },
        id: {
          label: `https://apps.apple.com/${country}/app/${slug}/id${trackId}`,
          attributes: { "im:id": trackId, "im:bundleId": `com.app.${trackId}` },
        },
        "im:releaseDate": { label: recentIso },
      });

      const olderMatches: HistoricalSignalMatch[] = [
        {
          id: "sig-old-sticky",
          dateKey: "2026-11-15",
          sourcePlatform: "appstore",
          sourceSublabel: "美区效率畅销 #5",
          sourceUrl: "https://apps.apple.com/us/app/sticky-pro/id6900000001",
          metricsBadge: "美区效率畅销 #5",
        },
        {
          id: "sig-old-cross-sticky",
          dateKey: "2026-11-10",
          sourcePlatform: "appstore",
          sourceSublabel: "美区健康畅销 #4",
          sourceUrl: "https://apps.apple.com/us/app/cross-sticky/id6900000002",
          metricsBadge: "美区健康畅销 #4",
        },
        {
          id: "sig-old-breakout",
          dateKey: "2026-11-15",
          sourcePlatform: "appstore",
          sourceSublabel: "美区效率畅销 #24",
          sourceUrl: "https://apps.apple.com/us/app/rocket-notes/id6900000003",
          metricsBadge: "美区效率畅销 #24",
        },
      ];

      const mock = installFetchMock((url) => {
        const m = url.match(
          /\/(us|jp)\/rss\/topgrossingapplications\/limit=60\/genre=(\d+)\/json/
        );
        assert.ok(m, `Unexpected AppStore URL: ${url}`);
        const key = `${m[1]}:${m[2]}`;

        if (key === "us:6007") {
          return jsonResponse({
            feed: {
              entry: [
                // Rank #1: sticky app (was #5, rankJump = 4 < 10) -> MUST be skipped pre-quota
                makeEntry("6900000001", "sticky-pro", "StickyPro AI", "StickyCo", "us"),
                // Rank #2: breakout app (was #24, rankJump = 22 >= 10) -> MUST be kept!
                makeEntry("6900000003", "rocket-notes-v2", "RocketNotes AI", "RocketLab", "us"),
                // Rank #3: brand-new US app filling second US slot
                makeEntry("6900000004", "fresh-us-app", "FocusTimer AI", "SoloDev", "us"),
              ],
            },
          });
        }
        if (key === "jp:6013") {
          return jsonResponse({
            feed: {
              entry: [
                // Rank #1: cross-region sticky app (was US #4, rankJump = 3 < 10) -> MUST be skipped
                makeEntry("6900000002", "cross-sticky-jp", "CrossSticky JP", "GlobalCo", "jp"),
                // Rank #2 & #3: brand-new JP apps filling both JP slots
                makeEntry("6900000005", "fresh-jp-1", "睡眠メモ AI", "TokyoLab", "jp"),
                makeEntry("6900000006", "fresh-jp-2", "家計簿スキャン AI", "KyotoLab", "jp"),
              ],
            },
          });
        }
        return jsonResponse({ feed: { entry: [] } });
      });

      try {
        const items = await fetchAppStoreTopGrossing(4, new Set(), {
          olderHistoricalMatches: olderMatches,
          todayDateKey: "2026-12-22",
        });
        assert.equal(items.length, 4);
        assert.ok(
          !items.some((i) => i.title.includes("StickyPro") || i.title.includes("CrossSticky")),
          "sticky >= 30d non-milestone apps must not eat quota"
        );
        assert.ok(
          items.some((i) => i.title.includes("RocketNotes AI")),
          "breakout >= 30d rank-jump app is preserved for milestone re-entry"
        );

        const resolved = resolveCandidatesWithHistory({
          candidates: items,
          todayDateKey: "2026-12-22",
          todayExisting: [],
          recentWindowHistory: [],
          olderHistoricalMatches: olderMatches,
        });
        assert.equal(resolved.toDistill.length, 4);
        assert.equal(resolved.skipped.length, 0);
        assert.equal(resolved.stats.milestoneReentries, 1);
        const milestone = resolved.toDistill.find((e) => e.isMilestoneReentry);
        assert.ok(milestone);
        assert.equal(
          milestone.item.url,
          "https://apps.apple.com/us/app/rocket-notes-v2/id6900000003#milestone-2026-12-22"
        );
      } finally {
        mock.restore();
      }
    });
  });

  describe("7. GitHub Trending & 7-Day Breakout", () => {
    it("scans 5 language Daily Trending pages, deduplicates & merges valid starsToday/totalStars, and populates githubStats across both pools", async () => {
      const trendingHtml = readFixture("github-trending.html");
      const breakoutJson = readFixture("github-breakout.json");
      const rustTrendingHtml = `
        <div class="Box">
          <article class="Box-row">
            <h2 class="h3 lh-condensed"><a href="/acme/agent-browser">acme / agent-browser</a></h2>
            <p class="col-9">Headless browser automation workflow SDK</p>
            <div>
              <span itemprop="programmingLanguage">TypeScript</span>
              <a href="/acme/agent-browser/stargazers">4,310</a>
              <span>0 stars today</span>
            </div>
          </article>
          <article class="Box-row">
            <h2 class="h3 lh-condensed"><a href="/rust-ai/mcp-runtime">rust-ai / mcp-runtime</a></h2>
            <p class="col-9">Zero-overhead Rust MCP server gateway &amp; sandbox runtime</p>
            <div>
              <span itemprop="programmingLanguage">Rust</span>
              <a href="/rust-ai/mcp-runtime/stargazers">1,850</a>
              <span>420 stars today</span>
            </div>
          </article>
        </div>
      `;

      const requestedTrendingUrls: string[] = [];
      const mock = installFetchMock((url) => {
        if (url.startsWith("https://github.com/trending")) {
          requestedTrendingUrls.push(url);
          if (url === "https://github.com/trending?since=daily") {
            return textResponse(trendingHtml, 200, "text/html");
          }
          if (url === "https://github.com/trending/rust?since=daily") {
            return textResponse(rustTrendingHtml, 200, "text/html");
          }
          return textResponse("<div class='Box'></div>", 200, "text/html");
        }
        if (url.startsWith("https://api.github.com/search/repositories")) {
          return textResponse(breakoutJson, 200, "application/json");
        }
        throw new Error(`Unexpected GitHub URL: ${url}`);
      });

      try {
        const excluded = new Set(["https://github.com/seen/already-in-db"]);
        const items = await fetchGitHubTrending(10, 4, excluded);

        assert.deepEqual(requestedTrendingUrls, [
          "https://github.com/trending?since=daily",
          "https://github.com/trending/typescript?since=daily",
          "https://github.com/trending/python?since=daily",
          "https://github.com/trending/rust?since=daily",
          "https://github.com/trending/go?since=daily",
        ]);

        assert.equal(items.length, 4);
        // Pool A #1: acme/agent-browser deduplicated across "" (615 today, 4280 total) & "rust" (0 today, 4310 total) -> retains 615 today & 4310 total!
        assert.equal(items[0].url, "https://github.com/acme/agent-browser");
        assert.equal(items[0].sourceSublabel, "GitHub Trending");
        assert.equal(items[0].rawMetric, "★ 4.3k (+615 今日)");
        assert.deepEqual(items[0].githubStats, {
          totalStars: 4310,
          starsDelta: 615,
          deltaKind: "today",
        });

        // Pool A #2: rust-ai/mcp-runtime from Rust daily trending
        assert.equal(items[1].url, "https://github.com/rust-ai/mcp-runtime");
        assert.equal(items[1].sourceSublabel, "GitHub Trending");
        assert.equal(items[1].rawMetric, "★ 1.9k (+420 今日)");
        assert.deepEqual(items[1].githubStats, {
          totalStars: 1850,
          starsDelta: 420,
          deltaKind: "today",
        });

        // Pool B: 7d Breakout — MIT + demo homepage (300 stars) outranks GPL-3.0 (330 stars) and carries per_day githubStats!
        assert.equal(
          items[2].url,
          "https://github.com/indie/mcp-billing-gateway"
        );
        assert.equal(items[2].sourceSublabel, "GitHub 7日新锐");
        assert.equal(items[2].githubStats?.totalStars, 300);
        assert.equal(items[2].githubStats?.deltaKind, "per_day");
        assert.ok((items[2].githubStats?.starsDelta ?? 0) >= 1);
        assert.match(items[2].rawMetric, /^★ 300 \(\+\d+\/日\)$/);

        assert.equal(items[3].url, "https://github.com/indie/pdf-ocr-gpl");
        assert.equal(items[3].githubStats?.totalStars, 330);
        assert.equal(items[3].githubStats?.deltaKind, "per_day");
        assert.match(items[3].rawMetric, /^★ 330 \(\+\d+\/日\)$/);

        // Noise repos (leetcode / minecraft cheat) and duplicate URL not duplicated
        assert.ok(
          !items.some((i) => /leetcode|minecraft/i.test(i.url)) &&
            items.filter((i) => i.url === "https://github.com/acme/agent-browser")
              .length === 1
        );
      } finally {
        mock.restore();
      }
    });
  });

  describe("8. Reddit", () => {
    it("filters removed/spam posts in Arctic Shift and boosts pain-point & revenue keywords", async () => {
      const redditFixture = JSON.parse(
        readFixture("reddit-arctic-shift.json")
      ) as Record<string, unknown>;

      const requestedArcticUrls: string[] = [];
      const mock = installFetchMock((url) => {
        if (url.startsWith("https://arctic-shift.photon-reddit.com/")) {
          requestedArcticUrls.push(url);
        }
        if (url.includes("subreddit=SaaS")) {
          return jsonResponse(redditFixture.SaaS);
        }
        if (url.includes("subreddit=SomebodyMakeThis")) {
          return jsonResponse(redditFixture.SomebodyMakeThis);
        }
        throw new Error(`Unexpected Reddit URL: ${url}`);
      });

      try {
        const beforeSec = Math.floor(Date.now() / 1000);
        const items = await fetchRedditSubreddits(
          ["SaaS", "SomebodyMakeThis"],
          1
        );
        assert.equal(items.length, 2);
        assert.equal(requestedArcticUrls.length, 2);
        for (const reqUrl of requestedArcticUrls) {
          const parsed = new URL(reqUrl);
          assert.equal(
            parsed.searchParams.get("sort"),
            "desc",
            "Arctic Shift query must sort=desc so newest indexed posts are returned first"
          );
          const afterVal = Number(parsed.searchParams.get("after"));
          const lookbackHours = (beforeSec - afterVal) / 3600;
          assert.ok(
            lookbackHours >= 167 && lookbackHours <= 169,
            `Arctic Shift lookback must cover 7d (168h) to absorb 48-96h mirror lag, got ${lookbackHours}h`
          );
        }

        const saasItem = items.find((i) => i.sourceSublabel === "r/SaaS")!;
        assert.ok(saasItem.title.includes("$9.2k MRR"));
        assert.ok(saasItem.title.includes("& reduced churn"));
        assert.equal(saasItem.rawMetric, "▲ 38 · 💬 19");

        // In SomebodyMakeThis, p2 (score 12 + pain boost 12 + 6*1.2 = 49.2) beats p1 (score 14, no pain boost = 39.8)
        const painItem = items.find(
          (i) => i.sourceSublabel === "r/SomebodyMakeThis"
        )!;
        assert.ok(painItem.title.includes("VAT reconciliation"));
        assert.equal(painItem.rawMetric, "💬 6 讨论 · ▲ 12");
      } finally {
        mock.restore();
      }
    });

    it("falls back to HN Ask HN pain points when both Reddit OAuth and Arctic Shift fail", async () => {
      const mock = installFetchMock((url) => {
        if (url.startsWith("https://arctic-shift.photon-reddit.com/")) {
          return textResponse("Gateway Timeout", 504);
        }
        if (
          url.startsWith(
            "https://hn.algolia.com/api/v1/search_by_date?tags=(story,ask_hn)"
          )
        ) {
          return jsonResponse({
            hits: [
              {
                objectID: "88001",
                title: "Ask HN: What B2B SaaS are you paying too much for in 2026?",
                story_text: "Looking for leaner indie alternatives to bloated CRM tools.",
                points: 67,
                num_comments: 52,
                created_at: "2026-11-24T03:00:00Z",
              },
            ],
          });
        }
        throw new Error(`Unexpected fallback URL: ${url}`);
      });

      try {
        const items = await fetchRedditSubreddits(["SaaS"], 2);
        assert.equal(items.length, 1);
        assert.equal(items[0].sourcePlatform, "hackernews");
        assert.equal(items[0].sourceSublabel, "Ask HN 痛点");
        assert.equal(
          items[0].url,
          "https://news.ycombinator.com/item?id=88001"
        );
      } finally {
        mock.restore();
      }
    });

    it("gates real-buyer subreddits (smallbusiness, Bookkeeping, shopify) against offline/store-roast noise and round-robins maxTotal fairly", async () => {
      assert.deepEqual(DEFAULT_REDDIT_SUBREDDITS, [
        "SaaS",
        "microsaas",
        "EntrepreneurRideAlong",
        "SomebodyMakeThis",
        "shopify",
        "smallbusiness",
        "Bookkeeping",
        "AppBusiness",
        "n8n",
        "ecommerce",
        "MSP",
      ]);

      const mock = installFetchMock((url) => {
        if (url.includes("subreddit=smallbusiness")) {
          return jsonResponse({
            data: [
              {
                id: "sb1",
                title: "My commercial landlord doubled our bakery lease rent",
                selftext:
                  "Running a neighborhood bakery for 8 years and the property owner just sent a 100% rent hike notice.",
                permalink: "/r/smallbusiness/comments/sb1/landlord_rent/",
                score: 240,
                num_comments: 95,
                created_utc: 1795480000,
              },
              {
                id: "sb2",
                title: "Tired of paying $350/mo for bloated HVAC scheduling software",
                selftext:
                  "Looking for a simple lightweight dispatch & invoice app for a 4-truck service team without forced annual contracts.",
                permalink: "/r/smallbusiness/comments/sb2/hvac_scheduling_app/",
                score: 26,
                num_comments: 18,
                created_utc: 1795481000,
              },
            ],
          });
        }
        if (url.includes("subreddit=Bookkeeping")) {
          return jsonResponse({
            data: [
              {
                id: "bk1",
                title: "How to deal with a rude client who pays late?",
                selftext:
                  "Client keeps ignoring phone calls every quarter and arguing over my hourly rate.",
                permalink: "/r/Bookkeeping/comments/bk1/rude_client/",
                score: 85,
                num_comments: 42,
                created_utc: 1795480000,
              },
              {
                id: "bk2",
                title: "Frustrated with manual PDF bank statement to QuickBooks CSV cleanup",
                selftext:
                  "Spending 6 hours every week fixing broken OCR columns from scanned credit card statements. Any reliable tool?",
                permalink: "/r/Bookkeeping/comments/bk2/qbo_pdf_csv_pain/",
                score: 19,
                num_comments: 14,
                created_utc: 1795482000,
              },
            ],
          });
        }
        if (url.includes("subreddit=shopify")) {
          return jsonResponse({
            data: [
              {
                id: "sh1",
                title: "Roast my store! Launched yesterday and 0 sales",
                selftext:
                  "Please review my store design and tell me why nobody is buying my dropshipping sunglasses.",
                permalink: "/r/shopify/comments/sh1/roast_my_store/",
                score: 50,
                num_comments: 33,
                created_utc: 1795480000,
              },
              {
                id: "sh2",
                title: "Is there a lightweight Shopify bundle inventory sync app under $29/mo?",
                selftext:
                  "Every multi-SKU bundle app we tried raised prices to $149/mo and slows down checkout.",
                permalink: "/r/shopify/comments/sh2/bundle_sync_app/",
                score: 22,
                num_comments: 16,
                created_utc: 1795482000,
              },
              {
                id: "sh3",
                title: "Looking for an automated B2B wholesale net-30 invoice plugin on Shopify",
                selftext:
                  "Tired of manually emailing PDF invoices for wholesale orders outside Shopify Plus.",
                permalink: "/r/shopify/comments/sh3/wholesale_invoice/",
                score: 15,
                num_comments: 9,
                created_utc: 1795482500,
              },
            ],
          });
        }
        if (url.includes("subreddit=AppBusiness")) {
          return jsonResponse({
            data: [
              {
                id: "ab1",
                title: "Crossed $14k MRR on iOS with hard paywall + RevenueCat annual trial",
                selftext:
                  "Switched from freemium to a 3-day free trial annual IAP subscription and doubled trial-to-paid conversion.",
                permalink: "/r/AppBusiness/comments/ab1/14k_mrr_iap/",
                score: 44,
                num_comments: 21,
                created_utc: 1795483000,
              },
            ],
          });
        }
        throw new Error(`Unexpected buyer Reddit URL: ${url}`);
      });

      try {
        // Request 4 subreddits with perSub=2, capped at maxTotal=4 -> must pick #1 from each of the 4 subreddits!
        const items = await fetchRedditSubreddits(
          ["smallbusiness", "Bookkeeping", "shopify", "AppBusiness"],
          2,
          undefined,
          4
        );
        assert.equal(items.length, 4);

        const sublabels = new Set(items.map((i) => i.sourceSublabel));
        assert.deepEqual(
          sublabels,
          new Set([
            "r/smallbusiness",
            "r/Bookkeeping",
            "r/shopify",
            "r/AppBusiness",
          ])
        );

        // Offline bakery rent, rude client, and roast-my-store spam are all rejected despite higher raw upvotes
        assert.ok(
          !items.some((i) =>
            /bakery|rude client|Roast my store/i.test(i.title)
          )
        );

        // Pain subreddits carry discussion-first metric formatting; AppBusiness carries upvote-first formatting
        const shopifyItem = items.find((i) => i.sourceSublabel === "r/shopify")!;
        assert.equal(shopifyItem.rawMetric, "💬 16 讨论 · ▲ 22");

        const appBizItem = items.find(
          (i) => i.sourceSublabel === "r/AppBusiness"
        )!;
        assert.equal(appBizItem.rawMetric, "▲ 44 · 💬 21");
      } finally {
        mock.restore();
      }
    });

    it("filters non-commercial PH toys under prioritizeCommercial, fast-fails IH 403 challenge markdown, and avoids Arctic Shift 301 redirect loops", async () => {
      // 1. Product Hunt prioritizeCommercial: drops pure wallpaper toy & promotes priced B2B SaaS
      const phXml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <published>2026-12-24T08:00:00Z</published>
    <link rel="alternate" type="text/html" href="https://www.producthunt.com/products/cute-wallpaper"/>
    <title>Cute Wallpaper Pack</title>
    <content type="html">&lt;p&gt;4K desktop wallpapers and sticker pack&lt;/p&gt;</content>
  </entry>
  <entry>
    <published>2026-12-24T08:00:00Z</published>
    <link rel="alternate" type="text/html" href="https://www.producthunt.com/products/plain-note"/>
    <title>PlainNote</title>
    <content type="html">&lt;p&gt;Minimalist personal scratchpad&lt;/p&gt;</content>
  </entry>
  <entry>
    <published>2026-12-24T08:00:00Z</published>
    <link rel="alternate" type="text/html" href="https://www.producthunt.com/products/invoicely-ai"/>
    <title>Invoicely B2B Billing</title>
    <content type="html">&lt;p&gt;Automated B2B SaaS invoice &amp; Stripe billing workflow from $29/mo&lt;/p&gt;</content>
  </entry>
</feed>`;
      const phMock = installFetchMock((url) => {
        assert.equal(url, "https://www.producthunt.com/feed");
        return textResponse(phXml, 200, "application/atom+xml");
      });
      try {
        const phItems = await fetchProductHuntFeed(2, undefined, {
          topRankWindow: 10,
          enrichOfficialSite: false,
          prioritizeCommercial: true,
        });
        assert.equal(phItems.length, 2);
        assert.equal(phItems[0]?.title, "Invoicely B2B Billing");
        assert.ok(!phItems.some((i) => i.title.includes("Wallpaper")));
      } finally {
        phMock.restore();
      }

      // 2. IndieHackers Jina 200 wrapper around upstream 403 challenge fast-fails with 0 detail fetches
      let ihCalls = 0;
      const ihMock = installFetchMock((url) => {
        ihCalls += 1;
        if (url.startsWith("https://r.jina.ai/https://www.indiehackers.com")) {
          return textResponse(
            "Title: Just a moment...\nWarning: Target URL returned error 403: Forbidden\nMarkdown Content:\n### [Fake link](https://www.indiehackers.com/post/fake)\nPerforming security verification",
            200
          );
        }
        throw new Error(`Unexpected IH detail call: ${url}`);
      });
      try {
        const ihItems = await fetchIndieHackers(4);
        assert.deepEqual(ihItems, []);
        assert.equal(ihCalls, 2);
      } finally {
        ihMock.restore();
      }

      // 3. Arctic Shift 301 self-redirect fails fast to trailing-slash endpoint without redirect loop
      let arcticCalls = 0;
      const arcticMock = installFetchMock((url) => {
        arcticCalls += 1;
        if (
          url.startsWith(
            "https://arctic-shift.photon-reddit.com/api/posts/search?"
          )
        ) {
          return new Response("", {
            status: 301,
            headers: { Location: url },
          });
        }
        if (
          url.startsWith(
            "https://arctic-shift.photon-reddit.com/api/posts/search/?"
          )
        ) {
          return jsonResponse({
            data: [
              {
                id: "as1",
                title: "How we reached $11k MRR with a bootstrapped micro-SaaS",
                selftext:
                  "Detailed breakdown of our Stripe pricing tiers, annual plan retention, and cold email conversion rates.",
                permalink: "/r/SaaS/comments/as1/11k_mrr_breakdown/",
                score: 52,
                num_comments: 29,
                created_utc: Math.floor(Date.now() / 1000) - 3600,
              },
            ],
          });
        }
        throw new Error(`Unexpected Arctic URL: ${url}`);
      });
      try {
        const redditItems = await fetchRedditSubreddits(["SaaS"], 2);
        assert.equal(arcticCalls, 2);
        assert.equal(redditItems.length, 1);
        assert.equal(redditItems[0]?.sourcePlatform, "reddit");
        assert.ok(redditItems[0]?.title.includes("$11k MRR"));
      } finally {
        arcticMock.restore();
      }
    });
  });
});
