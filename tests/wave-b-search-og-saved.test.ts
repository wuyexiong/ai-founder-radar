import "./helpers/env-guard";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { setD1ForTests } from "../src/db/d1";
import { LOCALES } from "../src/i18n/config";
import { getDictionary } from "../src/i18n/dictionaries";
import { trackRadarEvent } from "../src/lib/analytics";
import type { D1SignalWriteRecord } from "../src/lib/d1-write-helpers";
import {
  buildSafeFts5MatchQuery,
  tokenizeCjkBigrams,
} from "../src/lib/fts";
import { EDGE_TTL_SEARCH } from "../src/lib/edge-cache";
import {
  getStaticOgImagePath,
  OG_LOCALE_BADGES,
  sanitizeOgText,
  summarizeOgMetrics,
} from "../src/lib/og-renderer";
import {
  formatSavedSignalsMarkdown,
  MAX_SAVED_BACKUP_BYTES,
  parseAndMergeSavedSignalsBackup,
  sanitizeSavedSignalItem,
  serializeSavedSignalsBackup,
} from "../src/lib/saved-portability";
import { buildHubMetadata, buildRadarMetadata } from "../src/lib/seo";
import {
  clearSignalsRepoMemoryCache,
  getAllAvailableDates,
  getRadarPayload,
  resetSearchRateLimitForTests,
  searchSignalsCorpus,
} from "../src/lib/signals-repo";
import type { SignalItem } from "../src/types/signal";
import { resetOfflineTestGuard } from "./helpers/env-guard";
import { createTestD1, createTestWorkerHarness } from "./helpers/mock-db";

const CJK_CHAR_RE = /[\u4e00-\u9fff\u3040-\u30ff]/;
const PRINTABLE_ASCII_RE = /^[\x20-\x7E]*$/;
const PNG_MAGIC_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function makeD1Record(
  idx: number,
  overrides: Partial<D1SignalWriteRecord> = {}
): D1SignalWriteRecord {
  const dateKey = overrides.dateKey ?? "2026-11-24";
  return {
    id: overrides.id ?? `sig-mock-${idx}`,
    dateKey,
    titleZh: overrides.titleZh ?? `测试商业信号 #${idx}`,
    titleOrig: overrides.titleOrig ?? `Mock SaaS Signal #${idx}`,
    category: overrides.category ?? "revenue",
    whatItIs: overrides.whatItIs ?? "Automated billing workflow for founders.",
    businessSignal: overrides.businessSignal ?? "$8k MRR via Stripe",
    indieTakeaway: overrides.indieTakeaway ?? "Target vertical B2B pain.",
    metricsBadge: overrides.metricsBadge ?? "$8k MRR",
    metricType: overrides.metricType ?? "revenue",
    tags: overrides.tags ?? ["#MicroSaaS"],
    topics: overrides.topics,
    seoSlug: overrides.seoSlug,
    translations: overrides.translations ?? {
      en: {
        title: overrides.titleOrig ?? `Mock SaaS Signal #${idx}`,
        whatItIs: "Automated billing workflow for founders.",
        businessSignal: "$8k MRR via Stripe",
        indieTakeaway: "Target vertical B2B pain.",
        metricsBadge: "$8k MRR",
        tags: ["#MicroSaaS"],
      },
    },
    score: overrides.score ?? 8.2,
    isTopPick: overrides.isTopPick ?? false,
    sourcePlatform: overrides.sourcePlatform ?? "trustmrr",
    sourceSublabel: overrides.sourceSublabel ?? "TrustMRR 实名榜",
    sourceUrl: overrides.sourceUrl ?? `https://example.com/p/${idx}`,
    publishedAt: overrides.publishedAt ?? `${dateKey}T02:00:00.000Z`,
  };
}

function makeSampleSignalItem(overrides: Partial<SignalItem> = {}): SignalItem {
  return {
    id: overrides.id ?? "sig-sample-1",
    dateKey: overrides.dateKey ?? "2026-11-24",
    title:
      overrides.title ?? "InvoicePilot hits $14k MRR with QuickBooks Sync",
    titleZh:
      overrides.titleZh ?? "InvoicePilot 靠 QuickBooks 同步达到 $14k MRR",
    titleOrig:
      overrides.titleOrig ?? "InvoicePilot hits $14k MRR with QuickBooks Sync",
    category: overrides.category ?? "revenue",
    whatItIs:
      overrides.whatItIs ??
      "One-click Stripe-to-QuickBooks reconciliation micro-SaaS.",
    businessSignal:
      overrides.businessSignal ??
      "$49/mo flat subscription, 100% organic SEO acquisition.",
    indieTakeaway:
      overrides.indieTakeaway ??
      "Build boring accounting bridges where SMBs gladly pay monthly.",
    metricsBadge: overrides.metricsBadge ?? "$14k MRR",
    metricType: overrides.metricType ?? "revenue",
    tags: overrides.tags ?? ["#MicroSaaS", "#Stripe"],
    score: overrides.score ?? 9.2,
    isTopPick: overrides.isTopPick ?? true,
    sourcePlatform: overrides.sourcePlatform ?? "trustmrr",
    sourceSublabel: overrides.sourceSublabel ?? "Verified Leaderboard",
    sourceUrl:
      overrides.sourceUrl ?? "https://trustmrr.com/startup/invoicepilot",
    publishedAt: overrides.publishedAt ?? "2026-11-24T02:00:00.000Z",
  };
}

describe("Package B: D1 FTS5 Full-Corpus Search API, Safe OG Renderer & Decoupled Saved Vault", () => {
  beforeEach(() => {
    resetOfflineTestGuard();
    setD1ForTests(null);
    clearSignalsRepoMemoryCache();
    resetSearchRateLimitForTests();
  });

  afterEach(() => {
    setD1ForTests(null);
    resetOfflineTestGuard();
    clearSignalsRepoMemoryCache();
    resetSearchRateLimitForTests();
  });

  describe("1. Cross-Day FTS5 Full-Corpus Search API (/api/signals/search & fts.ts)", () => {
    it("tokenizes CJK bigrams with single-char fallback ('A股'), short-circuits 0-token queries ('$$') with 0 D1 queries, and clamps limits", async () => {
      // Single-char CJK fallback for mixed tokens like "A股" or "3D打印"
      assert.equal(tokenizeCjkBigrams("A股量化"), "股量 量化");
      assert.equal(tokenizeCjkBigrams("A股"), "股");
      assert.equal(
        buildSafeFts5MatchQuery("A股"),
        '"a"* "股"*'
      );

      // 0-token inputs must return null & trigger 0 D1 queries
      for (const emptyTokenInput of ["$$", "... ", "___", "+++"]) {
        assert.equal(buildSafeFts5MatchQuery(emptyTokenInput), null);
      }

      const testD1 = createTestD1();
      await testD1.seedSignals([
        makeD1Record(1, {
          id: "sig-fts-symbols",
          titleZh: "A股智能财报监控与 C++ 高频引擎达到 $10k MRR",
          titleOrig: "C++ @mcp gateway crosses $10k MRR",
          metricsBadge: "$10k MRR",
          tags: ["#C++", "#@mcp"],
          score: 9.5,
        }),
      ]);
      setD1ForTests(testD1.executor);
      testD1.resetStats();

      const worker = createTestWorkerHarness();

      // Short queries (< 2 chars) & 0-token symbol queries return [] with 0 D1 queries!
      for (const shortOrEmpty of ["", "   ", "a", " 中 ", "$$", "... "]) {
        const res = await worker.fetch(
          `/api/signals/search?q=${encodeURIComponent(shortOrEmpty)}&locale=en`
        );
        assert.equal(res.status, 200);
        assert.equal(res.headers.get("cache-control"), EDGE_TTL_SEARCH);
        const body = (await res.json()) as {
          ok: boolean;
          items: unknown[];
        };
        assert.equal(body.ok, true);
        assert.deepEqual(body.items, []);
      }
      assert.equal(
        testD1.stats.queryCount,
        0,
        "Short or 0-token FTS5 queries must execute 0 D1 queries"
      );

      // Pure SQL wildcard ("%%%") returns 0 matches cleanly
      const wildcardRes = await worker.fetch(
        "/api/signals/search?q=%25%25%25&locale=en"
      );
      const wildcardBody = (await wildcardRes.json()) as {
        ok: boolean;
        items: unknown[];
        count: number;
      };
      assert.equal(wildcardBody.ok, true);
      assert.deepEqual(wildcardBody.items, []);

      // FTS5 tokenchars '$+#@_' matches "$10k", "C++", "@mcp", and mixed "A股"!
      for (const q of ["$10k", "C++", "@mcp", "A股"]) {
        const res = await searchSignalsCorpus({
          query: q,
          locale: q === "A股" ? "zh" : "en",
          limit: 10,
        });
        assert.equal(res.storageMode, "d1");
        assert.equal(res.items.length, 1, `Expected FTS5 hit for query=${q}`);
        assert.equal(res.items[0]!.id, "sig-fts-symbols");
        assert.equal(
          res.items[0]!.translations,
          undefined,
          "Search API must strip bulky 4-locale translations"
        );
      }
    });

    it("searches across multiple archive dates in local-fallback mode with 4-locale parity and zero EN CJK leaks", async () => {
      const redditSearch = await searchSignalsCorpus({
        query: "SaaS",
        locale: "en",
        platform: "reddit",
        limit: 24,
      });
      assert.equal(redditSearch.storageMode, "local-fallback");
      assert.ok(redditSearch.items.length >= 1);
      for (const item of redditSearch.items) {
        assert.equal(item.sourcePlatform, "reddit");
        assert.equal(
          CJK_CHAR_RE.test(item.title),
          false,
          `CJK leaked in EN search title: ${item.title}`
        );
        assert.equal(
          CJK_CHAR_RE.test(item.sourceSublabel),
          false,
          `CJK leaked in EN search sublabel: ${item.sourceSublabel}`
        );
      }

      const broadEn = await searchSignalsCorpus({
        query: "MRR",
        locale: "en",
        limit: 24,
      });
      assert.ok(broadEn.items.length >= 2);
      for (let i = 1; i < broadEn.items.length; i += 1) {
        assert.ok(
          broadEn.items[i - 1]!.score >= broadEn.items[i]!.score,
          "Search results must be ordered by score DESC"
        );
      }
      const distinctDates = new Set(broadEn.items.map((i) => i.dateKey));
      assert.ok(distinctDates.size >= 2);

      const worker = createTestWorkerHarness();
      const twSearch = await worker.fetch(
        `/api/signals/search?q=${encodeURIComponent("獨立開發")}&locale=zh-TW&category=revenue&limit=10`
      );
      assert.equal(twSearch.status, 200);
      const twJson = (await twSearch.json()) as {
        ok: boolean;
        items: SignalItem[];
      };
      assert.equal(twJson.ok, true);
      for (const item of twJson.items) {
        assert.equal(item.category, "revenue");
      }
    });

    it("queries full-corpus D1 FTS5 across >400 historical rows and degrades safely with X-Radar-Degraded anti-poisoning on D1 error", async () => {
      const testD1 = createTestD1();
      const rows: D1SignalWriteRecord[] = [];
      for (let i = 0; i < 410; i += 1) {
        rows.push(
          makeD1Record(i, {
            id: `sig-recent-${i}`,
            dateKey: "2026-11-24",
            titleOrig:
              i === 0
                ? "QuantumInvoice Recent $30k MRR"
                : `Routine Item #${i}`,
            score: i === 0 ? 8.9 : 7.5,
          })
        );
      }
      rows.push(
        makeD1Record(1000, {
          id: "sig-historical-2026-06",
          dateKey: "2026-06-15",
          titleOrig: "QuantumInvoice Legacy $45k MRR",
          score: 9.6,
        })
      );
      await testD1.seedSignals(rows);
      setD1ForTests(testD1.executor);

      const deepHit = await searchSignalsCorpus({
        query: "QuantumInvoice",
        locale: "en",
        limit: 10,
      });
      assert.equal(deepHit.storageMode, "d1");
      assert.deepEqual(
        deepHit.items.map((i) => i.id),
        ["sig-historical-2026-06", "sig-recent-0"]
      );

      // D1 throws -> degrades safely to local-signals.json AND strips X-Radar-Degraded while forcing private, no-store!
      clearSignalsRepoMemoryCache();
      testD1.setThrowOnQuery(true);
      const worker = createTestWorkerHarness();
      const degradedHttp = await worker.fetch(
        "/api/signals/search?q=Chrome&locale=en"
      );
      assert.equal(degradedHttp.status, 200);
      assert.equal(degradedHttp.headers.get("x-radar-degraded"), null);
      assert.equal(degradedHttp.headers.get("cache-control"), "private, no-store");
      assert.equal(degradedHttp.headers.get("cdn-cache-control"), "no-store");
      const degradedBody = (await degradedHttp.json()) as {
        ok: boolean;
        items: SignalItem[];
      };
      assert.equal(degradedBody.ok, true);
      assert.ok(degradedBody.items.length >= 1);
    });
  });

  describe("2. Offline-Safe OpenGraph Social Cards & SEO Metadata", () => {
    it("points SEO openGraph/twitter images to static brand OG cards outside /api/ and serves /og/* via Hono", async () => {
      const worker = createTestWorkerHarness();
      const dates = await getAllAvailableDates();
      const sampleDate = dates[0]!;
      const payload = await getRadarPayload("zh", sampleDate);

      const robotsRes = await worker.fetch("/robots.txt");
      assert.equal(robotsRes.status, 200);
      const robotsTxt = await robotsRes.text();
      assert.ok(robotsTxt.includes("Disallow: /api/"));

      for (const locale of LOCALES) {
        const homeMeta = buildRadarMetadata({
          locale,
          dateKey: sampleDate,
          isArchiveRoute: false,
          overview: payload.overview,
          items: payload.items,
        });
        const archiveMeta = buildRadarMetadata({
          locale,
          dateKey: sampleDate,
          isArchiveRoute: true,
          overview: payload.overview,
          items: payload.items,
        });
        const topicMeta = buildHubMetadata({
          locale,
          kind: "topic",
          slug: "chrome-extension",
          seoTitle: "Chrome Extensions",
          h1: "Chrome Extensions",
          description: "Desc",
          breadcrumbLabel: "Chrome Extensions",
          latestDateKey: sampleDate,
          items: payload.items,
        });
        const sourceMeta = buildHubMetadata({
          locale,
          kind: "source",
          slug: "trustmrr",
          seoTitle: "TrustMRR",
          h1: "TrustMRR",
          description: "Desc",
          breadcrumbLabel: "TrustMRR",
          latestDateKey: sampleDate,
          items: payload.items,
        });

        assert.equal(
          homeMeta.metadataBase.toString(),
          "https://radar.aibuildon.com/"
        );

        const expectedStaticOgPath = getStaticOgImagePath(locale);
        const expectedStaticOgUrl = `https://radar.aibuildon.com${expectedStaticOgPath}`;
        assert.deepEqual(
          [
            homeMeta.openGraph.images[0]!.url,
            archiveMeta.openGraph.images[0]!.url,
            topicMeta.openGraph.images[0]!.url,
            sourceMeta.openGraph.images[0]!.url,
            homeMeta.twitter.images[0],
          ],
          [
            expectedStaticOgUrl,
            expectedStaticOgUrl,
            expectedStaticOgUrl,
            expectedStaticOgUrl,
            expectedStaticOgUrl,
          ]
        );
        assert.equal(expectedStaticOgPath.startsWith("/api/"), false);
      }
    });

    it("sanitizes CJK/emoji tokens to pure printable ASCII and serves valid PNG bytes on /opengraph-image and /og/*", async () => {
      for (const locale of LOCALES) {
        assert.ok(PRINTABLE_ASCII_RE.test(OG_LOCALE_BADGES[locale]));
      }

      const sanitized = sanitizeOgText(
        "★ 14.1k (+908 今日) · 月入 $18k MRR — 浏览器插件 🚀"
      );
      assert.ok(PRINTABLE_ASCII_RE.test(sanitized));
      assert.ok(sanitized.includes("14.1k (+908 today)"));
      assert.ok(sanitized.includes("$18k MRR"));

      const summary = summarizeOgMetrics([
        makeSampleSignalItem({
          score: 9.5,
          metricsBadge: "★ 14.1k (+908 本日)",
          sourcePlatform: "github",
          titleOrig: "acme/agent-browser: Headless SDK",
        }),
        makeSampleSignalItem({
          id: "sig-2",
          score: 8.5,
          metricsBadge: "$12k MRR",
        }),
      ]);
      assert.equal(summary.signalCount, 2);
      assert.equal(summary.avgScoreText, "9.0");
      assert.equal(summary.peakScoreText, "9.5");
      assert.equal(summary.isStarMetric, true);
      assert.ok(PRINTABLE_ASCII_RE.test(summary.topMetricBadge));
      assert.ok(PRINTABLE_ASCII_RE.test(summary.topSignalHeadline));

      const worker = createTestWorkerHarness();
      const dates = await getAllAvailableDates();
      const paths = [
        "/opengraph-image",
        "/og/zh",
        `/og/ja/daily/${dates[0]}`,
        "/og/zh-TW/topic/chrome-extension",
        "/og/en/source/trustmrr",
      ];
      for (const p of paths) {
        const res = await worker.fetch(p);
        assert.equal(res.status, 200, `Expected 200 PNG on ${p}`);
        assert.match(res.headers.get("content-type") ?? "", /image\/png/);
        const buf = new Uint8Array(await res.arrayBuffer());
        assert.ok(buf.byteLength > 5_000);
        assert.deepEqual(Array.from(buf.slice(0, 8)), PNG_MAGIC_BYTES);
      }
    });
  });

  describe("3. Local Saved Vault Portability (Decoupled from 4-Locale Dictionary)", () => {
    it("exports reverse-chronological research Markdown across all 4 locales and never imports dictionaries.ts", () => {
      // Guardrail: saved-portability.ts must NEVER import dictionaries.ts or seo-taxonomy.ts into client bundle!
      const savedSrc = readFileSync(
        resolve(process.cwd(), "src/lib/saved-portability.ts"),
        "utf8"
      );
      assert.equal(savedSrc.includes("dictionaries"), false);
      assert.equal(savedSrc.includes("seo-taxonomy"), false);

      const older = makeSampleSignalItem({
        id: "sig-older",
        dateKey: "2026-11-20",
        title: "Older Pain Point Tool",
        titleOrig: "Older Pain Point Tool",
        score: 9.8,
        sourceUrl: "javascript:alert(1)",
      });
      const newer = makeSampleSignalItem({
        id: "sig-newer",
        dateKey: "2026-11-24",
        title: "Newer Stripe Dunning SaaS",
        titleOrig: "Newer Stripe Dunning SaaS",
        score: 8.9,
      });

      const input = [older, newer];
      const enMd = formatSavedSignalsMarkdown(
        input,
        "en",
        "https://radar.aibuildon.com/"
      );

      assert.equal(input[0]!.id, "sig-older");
      assert.ok(
        enMd.indexOf("Newer Stripe Dunning SaaS") <
          enMd.indexOf("Older Pain Point Tool")
      );
      assert.ok(enMd.includes("📌 What it is:"));
      assert.ok(enMd.includes("💵 Monetization:"));
      assert.ok(enMd.includes("💡 Indie Playbook:"));
      assert.ok(
        enMd.includes(
          "https://radar.aibuildon.com/en/daily/2026-11-24?utm_source=saved_md#sig-newer"
        )
      );
      assert.equal(enMd.includes("javascript:"), false);
      assert.equal(CJK_CHAR_RE.test(enMd), false);

      for (const loc of ["zh", "zh-TW", "ja"] as const) {
        const localizedMd = formatSavedSignalsMarkdown(
          [newer],
          loc,
          "https://radar.aibuildon.com"
        );
        assert.ok(
          localizedMd.includes(
            `https://radar.aibuildon.com/${loc}/daily/2026-11-24?utm_source=saved_md#sig-newer`
          )
        );
      }
    });

    it("serializes backups, merges only new valid items, enforces <=2MB cap, and blocks prototype pollution & javascript: URLs", () => {
      const itemA = makeSampleSignalItem({
        id: "sig-a",
        dateKey: "2026-11-23",
      });
      const itemB = makeSampleSignalItem({
        id: "sig-b",
        dateKey: "2026-11-24",
      });

      const serialized = serializeSavedSignalsBackup({
        "sig-a": itemA,
        "sig-b": itemB,
      });

      const mergeResult = parseAndMergeSavedSignalsBackup(serialized, {
        "sig-a": itemA,
      });
      assert.equal(mergeResult.validCount, 2);
      assert.equal(mergeResult.addedCount, 1);
      assert.deepEqual(Object.keys(mergeResult.merged).sort(), [
        "sig-a",
        "sig-b",
      ]);

      const emptyStateRestore = parseAndMergeSavedSignalsBackup(serialized, {});
      assert.equal(emptyStateRestore.addedCount, 2);
      assert.equal(emptyStateRestore.validCount, 2);

      const hostileJson = `
      {
        "__proto__": { "pollutedProp": "pwned", "id": "__proto__", "dateKey": "2026-11-24", "title": "x", "sourceUrl": "https://a.com", "score": 9 },
        "constructor": { "prototype": { "pollutedProp": "pwned" } },
        "evilJs": { "id": "sig-xss", "dateKey": "2026-11-24", "title": "XSS", "sourceUrl": "javascript:alert(document.cookie)", "score": 9.1 },
        "badScore": { "id": "sig-nan", "dateKey": "2026-11-24", "title": "Bad", "sourceUrl": "https://a.com", "score": "not-a-number" },
        "goodOne": { "id": "sig-clean", "dateKey": "2026-11-24", "title": "Clean SaaS", "sourceUrl": "https://clean.example.com", "score": 8.7, "__proto__": { "pollutedNested": true } }
      }`;

      const sanitizedMerge = parseAndMergeSavedSignalsBackup(hostileJson, {});
      assert.equal(
        ({} as Record<string, unknown>).pollutedProp,
        undefined,
        "Object.prototype must never be polluted"
      );
      assert.equal(
        ({} as Record<string, unknown>).pollutedNested,
        undefined,
        "Nested __proto__ must never pollute Object.prototype"
      );
      assert.equal(sanitizedMerge.validCount, 1);
      assert.equal(sanitizedMerge.addedCount, 1);
      assert.deepEqual(Object.keys(sanitizedMerge.merged), ["sig-clean"]);
      assert.equal(sanitizeSavedSignalItem({ id: "__proto__" }), null);

      const oversized = "x".repeat(MAX_SAVED_BACKUP_BYTES + 32);
      assert.throws(
        () => parseAndMergeSavedSignalsBackup(oversized, {}),
        /BACKUP_TOO_LARGE/
      );
      assert.throws(
        () => parseAndMergeSavedSignalsBackup("{broken json", {}),
        /INVALID_JSON/
      );
      assert.throws(
        () =>
          parseAndMergeSavedSignalsBackup(
            JSON.stringify({
              bad: {
                id: "sig-bad",
                dateKey: "2026-11-24",
                title: "XSS",
                sourceUrl: "javascript:void(0)",
                score: 8,
              },
            }),
            {}
          ),
        /NO_VALID_ITEMS/
      );
    });

    it("maintains strict 4-locale dictionary symmetry, zero EN CJK leaks, and analytics event coverage", () => {
      for (const locale of LOCALES) {
        const dict = getDictionary(locale);
        assert.ok(dict.filters.searchingArchive.length > 0);
        assert.ok(dict.filters.archiveMatchesHeading(5).includes("5"));
        assert.ok(dict.filters.archiveMatchesSubnote.length > 0);
        assert.ok(dict.savedToolbar.title(3).includes("3"));
        assert.ok(dict.savedToolbar.exportMarkdown.length > 0);
        assert.ok(dict.savedToolbar.exportJson.length > 0);
        assert.ok(dict.savedToolbar.importJson.length > 0);
        assert.ok(dict.savedToolbar.importSuccess(2, 4).includes("2"));
        assert.ok(dict.savedToolbar.importSuccess(0, 4).includes("4"));
        assert.ok(dict.savedToolbar.importError.length > 0);

        if (locale === "en") {
          const joinedEn = [
            dict.filters.searchingArchive,
            dict.filters.archiveMatchesHeading(5),
            dict.filters.archiveMatchesSubnote,
            dict.savedToolbar.title(3),
            dict.savedToolbar.exportMarkdown,
            dict.savedToolbar.exportJson,
            dict.savedToolbar.importJson,
            dict.savedToolbar.importSuccess(2, 4),
            dict.savedToolbar.importSuccess(0, 4),
            dict.savedToolbar.importError,
          ].join(" ");
          assert.equal(CJK_CHAR_RE.test(joinedEn), false);
        }
      }

      const events: string[] = [];
      const g = globalThis as unknown as { window?: unknown };
      const prevWin = g.window;
      try {
        g.window = {
          posthog: {
            capture: (ev: string) => events.push(ev),
          },
        };
        trackRadarEvent("search_query", { query_length: 4, locale: "en" });
        trackRadarEvent("saved_export", { format: "markdown", locale: "zh" });
        trackRadarEvent("saved_import", { result: "success", locale: "ja" });
        assert.deepEqual(events, [
          "search_query",
          "saved_export",
          "saved_import",
        ]);
      } finally {
        if (prevWin === undefined) delete g.window;
        else g.window = prevWin;
      }
    });
  });
});
