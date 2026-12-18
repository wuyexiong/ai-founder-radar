import "./helpers/env-guard";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { NewsletterCard } from "../src/components/islands/NewsletterCard";
import { setD1ForTests } from "../src/db/d1";
import { HREFLANG_MAP, LOCALES } from "../src/i18n/config";
import { getDictionary } from "../src/i18n/dictionaries";
import { buildNewsletterIslandCopy } from "../src/i18n/island-copy";
import { trackRadarEvent } from "../src/lib/analytics";
import {
  buildRssFeedXml,
  escapeXml,
  FOLO_FEED_IDS,
  FOLO_USER_ID,
} from "../src/lib/feeds";
import {
  collectDynamicRevalidatePaths,
  collectRevalidatePaths,
} from "../src/lib/revalidate";
import { buildHubMetadata, buildRadarMetadata } from "../src/lib/seo";
import {
  clearSignalsRepoMemoryCache,
  getAllAvailableDates,
  getRadarPayload,
  RECENT_CORPUS_CACHE_LIMIT,
} from "../src/lib/signals-repo";
import {
  buildSignalPermalink,
  buildTrackedOutboundUrl,
} from "../src/lib/utils";
import { resetOfflineTestGuard } from "./helpers/env-guard";
import { createTestWorkerHarness } from "./helpers/mock-db";

describe("Package A Growth Engine: RSS 2.0, llms.txt, Analytics, UTM & Preact Newsletter Island", () => {
  beforeEach(() => {
    resetOfflineTestGuard();
    setD1ForTests(null);
    clearSignalsRepoMemoryCache();
  });

  afterEach(() => {
    setD1ForTests(null);
    resetOfflineTestGuard();
    clearSignalsRepoMemoryCache();
  });

  describe("1. 4-Locale RSS 2.0 Feeds (/[locale]/feed.xml) & Autodiscovery", () => {
    it("renders valid localized RSS 2.0 XML across all 4 locales and returns 404 on invalid locale", async () => {
      assert.equal(FOLO_USER_ID, "1392517160695285734");
      assert.deepEqual(FOLO_FEED_IDS, {
        zh: "1392517834419144145",
        "zh-TW": "1392519475190688121",
        ja: "1392520234191246987",
        en: "1392518752146427301",
      });

      const worker = createTestWorkerHarness();
      const dates = await getAllAvailableDates();
      const samplePayload = await getRadarPayload("en", dates[0]);

      for (const locale of LOCALES) {
        const res = await worker.fetch(`/${locale}/feed.xml`);
        assert.equal(res.status, 200);
        assert.match(
          res.headers.get("content-type") ?? "",
          /application\/rss\+xml/
        );
        const xml = await res.text();
        assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
        assert.ok(xml.includes(`<language>${HREFLANG_MAP[locale]}</language>`));
        assert.ok(
          xml.includes(
            `href="https://radar.aibuildon.com/${locale}/feed.xml" rel="self"`
          )
        );
        assert.ok(
          xml.includes(
            [
              "    <follow_challenge>",
              `      <feedId>${FOLO_FEED_IDS[locale]}</feedId>`,
              `      <userId>${FOLO_USER_ID}</userId>`,
              "    </follow_challenge>",
            ].join("\n")
          ),
          `Missing or mismatched <follow_challenge> block for locale=${locale}`
        );
        assert.ok(
          xml.includes(`https://radar.aibuildon.com/${locale}/signal/`) &&
            xml.includes("-sig-20261123-")
        );
        assert.ok(xml.includes("?utm_source=rss</link>"));

        const itemLinks = Array.from(
          xml.matchAll(/<item>[\s\S]*?<link>([^<]+)<\/link>[\s\S]*?<\/item>/g),
          (m) => m[1]!
        );
        assert.ok(itemLinks.length >= 10);
        const normalizedLinks = new Set(
          itemLinks.map((u) => u.split("#")[0]!.split("?")[0]!)
        );
        assert.equal(normalizedLinks.size, itemLinks.length);

        const homeMeta = buildRadarMetadata({
          locale,
          dateKey: dates[0]!,
          isArchiveRoute: false,
          overview: samplePayload.overview,
          items: samplePayload.items,
        });
        assert.equal(
          homeMeta.alternates.types["application/rss+xml"],
          `https://radar.aibuildon.com/${locale}/feed.xml`
        );
      }

      const topicMeta = buildHubMetadata({
        locale: "zh",
        kind: "topic",
        slug: "chrome-extension",
        seoTitle: "Chrome 插件",
        h1: "Chrome 插件",
        description: "Desc",
        breadcrumbLabel: "Chrome 插件",
        latestDateKey: dates[0]!,
        items: samplePayload.items,
      });
      assert.equal(
        topicMeta.alternates.types["application/rss+xml"],
        "https://radar.aibuildon.com/zh/feed.xml"
      );

      const badRes = await worker.fetch("/fr/feed.xml");
      assert.equal(badRes.status, 404);
    });

    it("escapes hostile XML characters, control bytes, and javascript: URLs in RSS items", () => {
      assert.equal(
        escapeXml("Bad\x00Title <script>&\"'"),
        "BadTitle &lt;script&gt;&amp;&quot;&apos;"
      );

      const xml = buildRssFeedXml({
        siteUrl: "https://radar.aibuildon.com",
        locale: "en",
        latestDateKey: "2026-11-24",
        items: [
          {
            id: "sig-evil",
            dateKey: "2026-11-24",
            title: "Evil <script>alert(1)</script> & SaaS",
            titleZh: "恶意标题",
            titleOrig: "Evil <script>alert(1)</script> & SaaS",
            category: "revenue",
            whatItIs: "Solves A & B <fast>",
            businessSignal: "$12k MRR",
            indieTakeaway: "Clone niche",
            metricsBadge: "$12k MRR",
            metricType: "revenue",
            tags: ["#SaaS&AI"],
            score: 9.1,
            isTopPick: true,
            sourcePlatform: "trustmrr",
            sourceSublabel: "Verified",
            sourceUrl: "javascript:alert(1)",
            publishedAt: "2026-11-24T01:00:00.000Z",
          },
        ],
      });

      assert.equal(xml.includes("<script>"), false);
      assert.equal(xml.includes("javascript:"), false);
      assert.ok(xml.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
    });

    it("redirects root /feed.xml and /rss.xml by preferred locale while serving localized feeds & llms.txt directly", async () => {
      const worker = createTestWorkerHarness();

      const rootFeed = await worker.fetch("/feed.xml", {
        headers: { "accept-language": "ja,en;q=0.8" },
      });
      assert.equal(rootFeed.status, 307);
      assert.equal(
        rootFeed.headers.get("location"),
        "https://radar.aibuildon.com/ja/feed.xml"
      );
      assert.equal(rootFeed.headers.get("vary"), "Accept-Language, Cookie");

      const rootRss = await worker.fetch("/rss.xml", {
        headers: { "accept-language": "zh-CN,zh;q=0.9" },
      });
      assert.equal(rootRss.status, 307);
      assert.equal(
        rootRss.headers.get("location"),
        "https://radar.aibuildon.com/zh/feed.xml"
      );

      for (const directPath of [
        "/en/feed.xml",
        "/zh/feed.xml",
        "/llms.txt",
        "/llms-full.txt",
      ]) {
        const res = await worker.fetch(directPath);
        assert.equal(res.status, 200);
        assert.equal(res.headers.get("location"), null);
      }
    });
  });

  describe("2. AI Search Discovery (/llms.txt & /llms-full.txt) & Revalidation Coverage", () => {
    it("serves structured Markdown on /llms.txt and /llms-full.txt and includes feeds in collectDynamicRevalidatePaths", async () => {
      const worker = createTestWorkerHarness();
      const llmsRes = await worker.fetch("/llms.txt");
      assert.equal(llmsRes.status, 200);
      assert.match(llmsRes.headers.get("content-type") ?? "", /text\/plain/);
      const llmsBody = await llmsRes.text();
      assert.ok(llmsBody.startsWith("# AI Founder Radar"));
      assert.ok(llmsBody.includes("https://radar.aibuildon.com/en/feed.xml"));
      assert.ok(llmsBody.includes("https://radar.aibuildon.com/zh/feed.xml"));
      assert.ok(llmsBody.includes("https://radar.aibuildon.com/llms-full.txt"));
      assert.ok(
        llmsBody.includes("https://radar.aibuildon.com/en/topic/chrome-extension")
      );

      const fullRes = await worker.fetch("/llms-full.txt");
      assert.equal(fullRes.status, 200);
      const fullBody = await fullRes.text();
      assert.ok(
        fullBody.startsWith(
          "# AI Founder Radar — Full Structured Commercial Intelligence Context"
        )
      );
      assert.ok(fullBody.includes("- **What It Is**:"));
      assert.ok(fullBody.includes("- **Monetization & Traction**:"));
      assert.ok(fullBody.includes("- **Replicable Indie Playbook**:"));
      assert.ok(
        fullBody.includes(
          "- **Radar Canonical Detail URL**: https://radar.aibuildon.com/en/signal/"
        )
      );
      assert.ok(
        fullBody.includes(
          "- **Markdown Twin URL**: https://radar.aibuildon.com/en/signal/"
        ) && fullBody.includes(".md")
      );
      assert.equal(
        fullBody.includes("utm_source=llms_txt#"),
        false,
        "llms-full.txt must link to clean canonical /signal/[slug] URLs without #hash fragments"
      );

      const dynamicPaths = collectDynamicRevalidatePaths(
        "2026-11-24",
        "2026-11-23"
      );
      // Wave 2 staticized llms*.txt, sitemaps, and RSS feeds into Workers Static Assets;
      // dynamic revalidation reserves 100% of its 45-subrequest budget for dynamic daily archives.
      assert.equal(dynamicPaths.includes("/llms.txt"), false);
      assert.equal(dynamicPaths.includes("/llms-full.txt"), false);
      for (const loc of LOCALES) {
        assert.equal(dynamicPaths.includes(`/${loc}/feed.xml`), false);
        assert.ok(dynamicPaths.includes(`/${loc}/daily/2026-11-24`));
        assert.ok(dynamicPaths.includes(`/${loc}/daily/2026-11-23`));
      }
      // Static SSG pages are excluded from daily dynamic cache purge
      assert.equal(dynamicPaths.includes("/en"), false);

      // Compatibility alias matches collectDynamicRevalidatePaths
      const compatPaths = collectRevalidatePaths("2026-11-24", "2026-11-23");
      assert.deepEqual(compatPaths, dynamicPaths);
    });
  });

  describe("3. Archive SSR Flag, Sidebar Toolbox & Outbound UTM Attribution", () => {
    it("distinguishes home vs archive payload flags and renders NewsletterCard Preact Island cleanly", async () => {
      const dates = await getAllAvailableDates();
      const homePayload = await getRadarPayload("zh");
      const archivePayload = await getRadarPayload("zh", dates[0], true);

      assert.equal(homePayload.isArchiveRoute, false);
      assert.equal(archivePayload.isArchiveRoute, true);

      const sidebarSource = readFileSync(
        resolve(process.cwd(), "src/components/astro/Sidebar.astro"),
        "utf8"
      );
      assert.equal(
        sidebarSource.includes("sponsored"),
        false,
        "Toolbox links must not include rel=sponsored"
      );
      assert.ok(sidebarSource.includes('rel="noopener noreferrer"'));

      for (const placement of ["sidebar", "inline", "detail"] as const) {
        const subHtml = renderToString(
          h(NewsletterCard, {
            copy: buildNewsletterIslandCopy("en"),
            locale: "en",
            placement,
            turnstileSiteKey: "0x4AAAAAAGbYBCXwwwyyjXoo",
          })
        );
        assert.ok(subHtml.includes("Weekly Verified $MRR Digest"));
        assert.ok(subHtml.includes("Daily Top 5"));
        assert.equal(/[\u4e00-\u9fff\u3040-\u30ff]/.test(subHtml), false);

        const dailyHtml = renderToString(
          h(NewsletterCard, {
            copy: buildNewsletterIslandCopy("en"),
            locale: "en",
            placement,
            defaultCadence: "daily",
            turnstileSiteKey: "0x4AAAAAAGbYBCXwwwyyjXoo",
          })
        );
        assert.ok(dailyHtml.includes("5-Minute Daily Indie Digest"));
      }
      assert.ok(RECENT_CORPUS_CACHE_LIMIT <= 400);
    });

    it("appends UTM parameters safely on toolbox & share permalinks and dispatches analytics without throwing", () => {
      assert.equal(
        buildSignalPermalink({
          siteUrl: "https://radar.aibuildon.com/",
          locale: "ja",
          dateKey: "2026-11-24",
          signalId: "sig-999",
          utmSource: "share_brief",
        }),
        "https://radar.aibuildon.com/ja/daily/2026-11-24?utm_source=share_brief#sig-999"
      );

      assert.equal(
        buildTrackedOutboundUrl("https://supabase.com?ref=partner123", {
          source: "radar.aibuildon.com",
          medium: "sidebar",
          campaign: "indie_stack",
        }),
        "https://supabase.com/?ref=partner123&utm_source=radar.aibuildon.com&utm_medium=sidebar&utm_campaign=indie_stack"
      );
      assert.equal(buildTrackedOutboundUrl("javascript:alert(1)"), "#");

      for (const locale of LOCALES) {
        const dict = getDictionary(locale);
        assert.ok(dict.footer.rssLabel.length > 0);
        assert.ok(dict.footer.llmsLabel.length > 0);
        assert.ok(dict.footer.githubLabel.length > 0);
        for (const tool of dict.sidebar.tools) {
          assert.ok(
            tool.url.includes("utm_source=radar.aibuildon.com"),
            `Missing UTM on toolbox URL (${locale} - ${tool.name}): ${tool.url}`
          );
        }
      }

      const capturedPosthog: Array<{ event: string; props: unknown }> = [];
      const capturedGtag: Array<{
        cmd: string;
        event: string;
        props: unknown;
      }> = [];
      const g = globalThis as unknown as { window?: unknown };
      const prevWin = g.window;

      try {
        g.window = {
          posthog: {
            capture: (event: string, props: unknown) => {
              capturedPosthog.push({ event, props });
            },
          },
          gtag: (cmd: string, event: string, props: unknown) => {
            capturedGtag.push({ cmd, event, props });
          },
        };

        trackRadarEvent("toolbox_click", {
          tool_name: "Supabase",
          locale: "zh",
          ignored: undefined,
        });

        assert.equal(capturedPosthog.length, 1);
        assert.deepEqual(capturedPosthog[0], {
          event: "toolbox_click",
          props: { tool_name: "Supabase", locale: "zh" },
        });
        assert.equal(capturedGtag.length, 1);
        assert.deepEqual(capturedGtag[0], {
          cmd: "event",
          event: "toolbox_click",
          props: { tool_name: "Supabase", locale: "zh" },
        });

        g.window = {
          posthog: {
            capture: () => {
              throw new Error("Adblock blocked tracker");
            },
          },
        };
        assert.doesNotThrow(() =>
          trackRadarEvent("newsletter_submit", { locale: "en" })
        );
      } finally {
        if (prevWin === undefined) delete g.window;
        else g.window = prevWin;
      }
    });
  });
});
