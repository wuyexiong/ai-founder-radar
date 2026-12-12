import "./helpers/env-guard";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { BoardFilterIsland } from "../src/components/islands/BoardFilterIsland";
import {
  HEADER_SSR_ARCHIVE_DATE_LIMIT,
  HeaderControls,
} from "../src/components/islands/HeaderControls";
import { SignalCard } from "../src/components/islands/SignalCard";
import {
  CARD_ICON_NAMES,
  SIGNAL_ICON_SPRITE_MARKUP,
} from "../src/components/islands/SignalCardIcons";
import { SignalDetailActions } from "../src/components/islands/SignalDetailActions";
import { setD1ForTests } from "../src/db/d1";
import {
  buildBoardIslandCopy,
  buildCardIslandCopy,
  buildDetailActionsIslandCopy,
  buildHeaderIslandCopy,
} from "../src/i18n/island-copy";
import {
  computeCorpusAvgScoreFromBuckets,
  parseCorpusRuntimeSnapshot,
} from "../src/lib/corpus-meta";
import {
  type D1SignalWriteRecord,
  refreshCorpusRuntimeSnapshot,
} from "../src/lib/d1-write-helpers";
import { setEdgeCacheForTests } from "../src/lib/edge-cache";
import {
  clearSignalsRepoMemoryCache,
  getRadarPayload,
  resolveSignalDetailPayload,
  trimRadarPayloadForClient,
} from "../src/lib/signals-repo";
import { resetOfflineTestGuard } from "./helpers/env-guard";
import { createTestD1 } from "./helpers/mock-db";

function makeWave3Signal(
  id: string,
  score: number,
  dateKey: string,
  overrides: Partial<D1SignalWriteRecord> = {}
): D1SignalWriteRecord {
  return {
    id,
    dateKey,
    titleZh: overrides.titleZh ?? `信号 ${id}`,
    titleOrig: overrides.titleOrig ?? `Micro-SaaS Product ${id}`,
    category: overrides.category ?? "revenue",
    whatItIs: "Lean B2B compliance workflow.",
    businessSignal: "$12k MRR verified via Stripe.",
    indieTakeaway: "Focus on boring recurring invoices.",
    metricsBadge: "$12k MRR",
    metricType: "revenue",
    tags: ["#MicroSaaS", "#Stripe"],
    topics: overrides.topics ?? ["micro-saas"],
    translations: {
      en: {
        title: `Micro-SaaS Product ${id}`,
        whatItIs: "Lean B2B compliance workflow.",
        businessSignal: "$12k MRR verified via Stripe.",
        indieTakeaway: "Focus on boring recurring invoices.",
        metricsBadge: "$12k MRR",
        tags: ["#MicroSaaS", "#Stripe"],
      },
    },
    score,
    isTopPick: score >= 8.5,
    sourcePlatform: overrides.sourcePlatform ?? "trustmrr",
    sourceSublabel: "TrustMRR",
    sourceUrl: `https://trustmrr.com/startup/wave3-${id}`,
    publishedAt: `${dateKey}T08:00:00Z`,
  };
}

describe("Wave 3 — SVG Sprite, Bounded Header SSR, Exact peerAvgScore & Lazy Local Fallback", () => {
  beforeEach(() => {
    resetOfflineTestGuard();
    setD1ForTests(null);
    setEdgeCacheForTests(null);
    clearSignalsRepoMemoryCache();
  });

  afterEach(() => {
    setD1ForTests(null);
    setEdgeCacheForTests(null);
    clearSignalsRepoMemoryCache();
  });

  it("1. deduplicates card & detail-action icons via Safari-safe shared SVG symbol sprite", async () => {
    for (const iconName of CARD_ICON_NAMES) {
      assert.ok(
        SIGNAL_ICON_SPRITE_MARKUP.includes(`id="afr-i-${iconName}"`),
        `Sprite must define symbol #afr-i-${iconName}`
      );
    }
    assert.equal(
      SIGNAL_ICON_SPRITE_MARKUP.includes("display:none"),
      false,
      "Sprite must avoid display:none for Safari/WebKit <use> compatibility"
    );

    const payload = await getRadarPayload("en");
    const sampleItem = {
      ...payload.items[0]!,
      isTopPick: true,
      topics: ["micro-saas", "stripe"],
      productUrl: "https://example.com",
      discussionUrl: "https://news.ycombinator.com/item?id=123",
    };

    const cardHtml = renderToString(
      h(SignalCard, {
        item: sampleItem,
        locale: "en",
        copy: buildCardIslandCopy("en"),
        isBookmarked: true,
        isHighlighted: false,
        onToggleBookmark: () => {},
      })
    );
    assert.ok(cardHtml.includes('href="#afr-i-flame"'));
    assert.ok(cardHtml.includes('href="#afr-i-arrow-up-right"'));
    assert.ok(cardHtml.includes('href="#afr-i-x"'));
    assert.ok(cardHtml.includes('href="#afr-i-copy"'));
    assert.ok(cardHtml.includes('href="#afr-i-bookmark"'));
    assert.ok(cardHtml.includes('href="#afr-i-external-link"'));
    assert.equal(
      cardHtml.includes("<path "),
      false,
      "SignalCard must not inline duplicated <path> nodes"
    );

    const actionsHtml = renderToString(
      h(SignalDetailActions, {
        section: "actions",
        locale: "en",
        item: sampleItem,
        copy: buildDetailActionsIslandCopy("en"),
      })
    );
    assert.ok(actionsHtml.includes('href="#afr-i-x"'));
    assert.ok(actionsHtml.includes('href="#afr-i-bookmark"'));
    assert.equal(
      actionsHtml.includes("<path "),
      false,
      "SignalDetailActions must use shared SVG <use> references"
    );

    const baseLayoutSrc = readFileSync(
      resolve(process.cwd(), "src/layouts/BaseLayout.astro"),
      "utf8"
    );
    assert.ok(baseLayoutSrc.includes("SIGNAL_ICON_SPRITE_MARKUP"));

    for (const rel of [
      "src/components/islands/SignalCard.tsx",
      "src/components/islands/SignalDetailActions.tsx",
    ]) {
      const src = readFileSync(resolve(process.cwd(), rel), "utf8");
      assert.equal(
        src.includes("lucide-preact"),
        false,
        `${rel} should drop lucide-preact in favor of shared CardIcon`
      );
    }
  });

  it("2. caps HeaderControls SSR archive links to 30 recent dates (plus out-of-window activeDate) and trims publishedAt from client props", async () => {
    // Generate 120 descending dates
    const baseMs = Date.UTC(2026, 11, 8);
    const availableDates = Array.from({ length: 120 }, (_, i) =>
      new Date(baseMs - i * 86_400_000).toISOString().slice(0, 10)
    );
    const oldActiveDate = availableDates[95]!;

    const html = renderToString(
      h(HeaderControls, {
        locale: "en",
        copy: buildHeaderIslandCopy("en"),
        variant: "board",
        switcherHrefs: {
          en: `/en/daily/${oldActiveDate}`,
          zh: `/zh/daily/${oldActiveDate}`,
          "zh-TW": `/zh-TW/daily/${oldActiveDate}`,
          ja: `/ja/daily/${oldActiveDate}`,
        },
        activeDate: oldActiveDate,
        availableDates,
      })
    );

    const navMatch = html.match(
      /<nav id="daily-archive-popover"[\s\S]*?<\/nav>/
    );
    assert.ok(navMatch, "Expected #daily-archive-popover in SSR HTML");
    const navHtml = navMatch[0];
    assert.ok(navHtml.includes("hidden"));

    // Count date links (excluding the "Back to latest" button which also links to /en)
    const dailyLinks = navHtml.match(/href="\/en\/daily\/\d{4}-\d{2}-\d{2}"/g) ?? [];
    assert.ok(
      dailyLinks.length <= HEADER_SSR_ARCHIVE_DATE_LIMIT,
      `Expected <= ${HEADER_SSR_ARCHIVE_DATE_LIMIT} daily archive links in SSR popover, got ${dailyLinks.length}`
    );
    assert.ok(
      navHtml.includes(`href="/en/daily/${oldActiveDate}"`),
      "Out-of-window activeDate must still appear in SSR popover"
    );
    assert.equal(
      navHtml.includes(`href="/en/daily/${availableDates[110]}"`),
      false,
      "110-day-old non-active archive date must not bloat SSR header HTML"
    );

    const payload = await getRadarPayload("en");
    const trimmed = trimRadarPayloadForClient(payload);
    assert.ok(trimmed.items.length > 0);
    assert.equal(trimmed.items[0]!.publishedAt, undefined);
    assert.equal("publishedAt" in trimmed.items[0]!, false);
  });

  it("3. pre-aggregates exact topic/source avgScore in corpus_meta for 0-read exact peerAvgScore on signal details", async () => {
    const testD1 = createTestD1();
    // 1 target (9.5) + 6 high-score related neighbors (9.0) + 3 older low-score signals (6.5)
    // All 10 in topic "micro-saas":
    //   - 7-item related sample mean would be (9.5 + 6*9.0)/7 = 9.1
    //   - True 10-item full-topic mean is (9.5 + 6*9.0 + 3*6.5)/10 = 8.3!
    const records: D1SignalWriteRecord[] = [
      makeWave3Signal("sig-avg-target", 9.5, "2026-12-08"),
      ...Array.from({ length: 6 }, (_, i) =>
        makeWave3Signal(`sig-avg-hi-${i}`, 9.0, "2026-12-08")
      ),
      ...Array.from({ length: 3 }, (_, i) =>
        makeWave3Signal(`sig-avg-lo-${i}`, 6.5, "2026-12-01")
      ),
    ];
    await testD1.seedSignals(records);

    const snapshot = await refreshCorpusRuntimeSnapshot(testD1.executor);
    assert.equal(snapshot.corpusAvgScore, 8.3);
    assert.equal(
      computeCorpusAvgScoreFromBuckets(snapshot.scoreBuckets),
      8.3
    );
    const topicStat = snapshot.hubDirectory.topics.find(
      (t) => t.slug === "micro-saas"
    );
    assert.ok(topicStat);
    assert.equal(topicStat.avgScore, 8.3);

    // Parser also derives corpusAvgScore on legacy snapshot JSON lacking corpusAvgScore
    const parsedLegacy = parseCorpusRuntimeSnapshot(
      JSON.stringify({ ...snapshot, corpusAvgScore: undefined })
    );
    assert.equal(parsedLegacy?.corpusAvgScore, 8.3);

    setD1ForTests(testD1.executor);
    testD1.resetStats();

    const detailRes = await resolveSignalDetailPayload("en", "sig-avg-target");
    assert.equal(detailRes.status === "ok" || detailRes.status === "redirect", true);
    if (detailRes.status === "ok" || detailRes.status === "redirect") {
      assert.equal(
        detailRes.payload.benchmark.peerAvgScore,
        8.3,
        "peerAvgScore must reflect exact full-topic avgScore (8.3), not 7-item sample mean (9.1)"
      );
      assert.equal(detailRes.payload.benchmark.peerCount, 10);
    }
    assert.equal(
      testD1.stats.batchCount,
      1,
      "Exact peerAvgScore must consume 0 extra D1 RTTs"
    );
  });

  it("4. lazy-loads local-signals.json dynamically out of signals-repo.ts while preserving seamless offline/degraded fallback", async () => {
    const repoSrc = readFileSync(
      resolve(process.cwd(), "src/lib/signals-repo.ts"),
      "utf8"
    );
    assert.equal(
      repoSrc.includes("@/data/local-signals.json"),
      false,
      "signals-repo.ts must not statically import 48 KB local-signals.json"
    );
    assert.ok(
      repoSrc.includes('import("@/lib/local-fallback-dataset")'),
      "signals-repo.ts must lazy-load local-fallback-dataset dynamically"
    );

    // Offline local mode works cleanly
    const localHome = await getRadarPayload("en");
    assert.equal(localHome.storageMode, "local-fallback");
    assert.ok(localHome.items.length >= 5);

    // Degraded D1 failure mode also lazy-loads local fallback cleanly
    const throwingD1 = createTestD1({ throwOnQuery: true });
    setD1ForTests(throwingD1.executor);
    const degradedHome = await getRadarPayload("en");
    assert.equal(degradedHome.storageMode, "local-fallback");
    assert.ok(degradedHome.items.length >= 5);
  });

  it("5. passes Preact `class` (never `className`) to all lucide-preact icons so SSR & hydrated search/header icons keep positioning and sizing", () => {
    const collectFiles = (dir: string): string[] => {
      const out: string[] = [];
      for (const ent of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, ent.name);
        if (ent.isDirectory()) out.push(...collectFiles(full));
        else if (/\.(tsx|jsx|astro)$/.test(ent.name)) out.push(full);
      }
      return out;
    };

    const violations: string[] = [];
    for (const file of collectFiles(resolve(process.cwd(), "src"))) {
      const src = readFileSync(file, "utf8");
      const importMatch = src.match(
        /import\s*\{([^}]+)\}\s*from\s*["']lucide-preact["']/
      );
      if (!importMatch) continue;
      const iconNames = importMatch[1]!
        .split(",")
        .map((s) => s.trim().split(/\s+as\s+/).pop() || "")
        .filter(Boolean);
      for (const icon of iconNames) {
        const re = new RegExp(`<${icon}\\b[^>]*\\bclassName\\s*=`, "g");
        if (re.test(src)) {
          violations.push(`${file} uses className on <${icon}>`);
        }
      }
    }
    assert.deepEqual(
      violations,
      [],
      "lucide-preact ignores className during Preact SSR; pass `class` instead"
    );

    const headerHtml = renderToString(
      h(HeaderControls, {
        locale: "zh",
        copy: buildHeaderIslandCopy("zh"),
        variant: "board",
        switcherHrefs: {
          en: "/en",
          zh: "/zh",
          "zh-TW": "/zh-TW",
          ja: "/ja",
        },
        activeDate: "2026-12-10",
        availableDates: ["2026-12-10"],
      })
    );
    const headerLucideSvgs = headerHtml.match(/<svg[^>]*lucide[^>]*>/g) ?? [];
    assert.ok(headerLucideSvgs.length >= 6);
    for (const svgTag of headerLucideSvgs) {
      assert.match(
        svgTag,
        /\bh-\d|\bh-3\.5\b/,
        `HeaderControls lucide SVG lost height utility class in SSR: ${svgTag}`
      );
    }
    const headerSearchSvg = headerLucideSvgs.find((s) =>
      s.includes("lucide-search")
    );
    assert.ok(headerSearchSvg, "Expected desktop Search icon in HeaderControls");
    assert.ok(headerSearchSvg.includes("absolute"));
    assert.ok(headerSearchSvg.includes("left-2.5"));
    assert.ok(headerSearchSvg.includes("top-1/2"));
    assert.ok(headerSearchSvg.includes("-translate-y-1/2"));

    const boardHtml = renderToString(
      h(BoardFilterIsland, {
        locale: "zh",
        activeDate: "2026-12-10",
        latestDate: "2026-12-10",
        items: [],
        copy: buildBoardIslandCopy("zh"),
      })
    );
    const boardLucideSvgs = boardHtml.match(/<svg[^>]*lucide[^>]*>/g) ?? [];
    const mobileSearchSvg = boardLucideSvgs.find((s) =>
      s.includes("lucide-search")
    );
    assert.ok(mobileSearchSvg, "Expected mobile Search icon in BoardFilterIsland");
    assert.ok(mobileSearchSvg.includes("absolute"));
    assert.ok(mobileSearchSvg.includes("left-3"));
    assert.ok(mobileSearchSvg.includes("top-1/2"));
    assert.ok(mobileSearchSvg.includes("-translate-y-1/2"));
  });
});
