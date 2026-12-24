import "./helpers/env-guard";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { setD1ForTests } from "../src/db/d1";
import {
  detectPreferredLocale,
  getSiteUrl,
  isPlausibleArchiveDate,
  LOCALE_LABELS,
  LOCALES,
} from "../src/i18n/config";
import { getDictionary } from "../src/i18n/dictionaries";
import {
  distillRawItem,
  extractJsonGeneric,
  formatGitHubDualBadges,
  setDistillerTimingScaleForTests,
  translateExistingSignalRow,
} from "../src/lib/ai-distiller";
import { fetchViaJinaMarkdown } from "../src/lib/collectors/jina";
import { isSafePublicHttpUrl } from "../src/lib/collectors/sources";
import { localizeSourceSublabel } from "../src/lib/localize-sublabel";
import { normalizeAndValidateEmail } from "../src/lib/newsletter";
import {
  buildIndexNowUrlList,
  collectDynamicRevalidatePaths,
  collectRevalidatePaths,
  isAuthorizedRevalidateToken,
  SIGNALS_CORPUS_CACHE_TAG,
} from "../src/lib/revalidate";
import { PROD_SECURITY_HEADERS } from "../src/lib/security-headers";
import {
  clearSignalsRepoMemoryCache,
  getAllAvailableDates,
  getRadarPayload,
  getSeoHubIndex,
} from "../src/lib/signals-repo";
import {
  buildIncrementalSyncPlan,
  CLOUDFLARE_PUBLISHER_CRON,
  computeMergedScannedCount,
  DAILY_PRIMARY_PDT_CRON,
  DAILY_PRIMARY_PST_CRON,
  evaluateScheduleGate,
  getShanghaiDateKey,
  getUsPacificUtcOffsetHours,
  HOURLY_RECONCILE_CRON,
  interleaveCandidateStreams,
  WINDOWED_RECONCILE_CRON,
} from "../src/lib/sync-schedule";
import {
  getNextThemeMode,
  LEGACY_THEME_STORAGE_KEY,
  normalizeThemeMode,
  resolveEffectiveDark,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
} from "../src/lib/theme";
import {
  buildSignalPermalink,
  formatDeterministicClock,
  formatHeaderArchiveDate,
  formatSignalShareBrief,
  toSafeHttpUrl,
} from "../src/lib/utils";
import { toTraditionalTw } from "../src/lib/zh-convert";
import { installFetchMock, jsonResponse } from "./helpers/env-guard";
import {
  createMemoryEdgeCache,
  createTestD1,
  createTestWorkerHarness,
} from "./helpers/mock-db";
import { setEdgeCacheForTests } from "../src/lib/edge-cache";

const HAS_SIMPLIFIED_CHINESE_RE = /[\u4e00-\u9fff]/;

test("localizeSourceSublabel localizes all known collector sublabels cleanly", () => {
  assert.equal(
    localizeSourceSublabel("美区效率畅销 #12", "en"),
    "US Productivity #12"
  );
  assert.equal(
    localizeSourceSublabel("日区工具畅销 #4", "ja"),
    "JP ユーティリティ #4"
  );
  assert.equal(
    localizeSourceSublabel("美区工具畅销 #2", "zh-TW"),
    "美區工具暢銷 #2"
  );
  assert.equal(
    localizeSourceSublabel("TrustMRR 实名榜", "en"),
    "Verified Leaderboard"
  );
  assert.equal(localizeSourceSublabel("GitHub 7日新锐", "en"), "7d Breakout");
  assert.equal(localizeSourceSublabel("IH 实战热帖", "ja"), "実践レポート");
  assert.equal(
    localizeSourceSublabel("Acquire 待售挂牌", "en"),
    "For-Sale Listing"
  );
  assert.equal(localizeSourceSublabel("TrustMRR 飙升榜", "en"), "Trending MRR");
  assert.equal(
    localizeSourceSublabel("US Productivity 异动", "en"),
    "US Productivity Movers"
  );
  assert.equal(localizeSourceSublabel("Ask HN 痛点", "en"), "Ask HN");

  const newAppStoreCases: Array<[string, string, string, string]> = [
    [
      "美区摄影畅销 #3",
      "US Photo & Video #3",
      "美區攝影暢銷 #3",
      "US 写真／ビデオ #3",
    ],
    [
      "美区健康畅销 #7",
      "US Health & Fitness #7",
      "美區健康暢銷 #7",
      "US ヘルスケア／フィットネス #7",
    ],
    [
      "美区教育畅销 #5",
      "US Education #5",
      "美區教育暢銷 #5",
      "US 教育 #5",
    ],
    [
      "美区商务畅销 #9",
      "US Business #9",
      "美區商務暢銷 #9",
      "US ビジネス #9",
    ],
    [
      "日区摄影畅销 #2",
      "JP Photo & Video #2",
      "日區攝影暢銷 #2",
      "JP 写真／ビデオ #2",
    ],
    [
      "日区健康畅销 #6",
      "JP Health & Fitness #6",
      "日區健康暢銷 #6",
      "JP ヘルスケア／フィットネス #6",
    ],
    [
      "日区教育畅销 #1",
      "JP Education #1",
      "日區教育暢銷 #1",
      "JP 教育 #1",
    ],
    [
      "日区商务畅销 #4",
      "JP Business #4",
      "日區商務暢銷 #4",
      "JP ビジネス #4",
    ],
  ];
  for (const [rawZh, expectedEn, expectedTw, expectedJa] of newAppStoreCases) {
    const actualEn = localizeSourceSublabel(rawZh, "en");
    assert.equal(actualEn, expectedEn);
    assert.equal(HAS_SIMPLIFIED_CHINESE_RE.test(actualEn), false);
    assert.equal(localizeSourceSublabel(rawZh, "zh-TW"), expectedTw);
    assert.equal(localizeSourceSublabel(rawZh, "ja"), expectedJa);
  }

  assert.equal(
    localizeSourceSublabel("软件信息", "zh-TW", toTraditionalTw),
    "軟體資訊"
  );
});

test("interleaveCandidateStreams round-robins across streams fairly, deduplicates URLs, and honors maxItems", () => {
  const s1 = [
    { url: "https://a.com/1", tag: "s1-1" },
    { url: "https://a.com/2", tag: "s1-2" },
    { url: "https://a.com/3", tag: "s1-3" },
  ];
  const s2 = [
    { url: "https://a.com/1", tag: "s2-dup" },
    { url: "https://b.com/2", tag: "s2-2" },
  ];
  const s3 = [{ url: "https://c.com/1", tag: "s3-1" }];

  const interleaved = interleaveCandidateStreams([s1, s2, s3], 4);
  assert.deepEqual(
    interleaved.map((x) => x.tag),
    ["s1-1", "s3-1", "s1-2", "s2-2"]
  );
  assert.deepEqual(interleaveCandidateStreams([s1], 0), []);
});

test("formatDeterministicClock produces timezone-stable hydration-safe strings", () => {
  const iso = "2026-11-23T01:30:00.000Z";
  assert.equal(formatDeterministicClock(iso, "en"), "01:30 UTC");
  assert.equal(formatDeterministicClock(iso, "zh"), "09:30");
  assert.equal(formatDeterministicClock(iso, "zh-TW"), "09:30");
  assert.equal(formatDeterministicClock(iso, "ja"), "10:30");
  assert.equal(formatDeterministicClock("invalid-date", "en"), "");
});

test("formatHeaderArchiveDate omits year within reference year and HeaderControls Island keeps archive links in SSR HTML via CSS hidden", () => {
  assert.equal(formatHeaderArchiveDate("2026-11-24", "2026-11-24"), "11-24");
  assert.equal(formatHeaderArchiveDate("2026-01-05", "2026-11-24"), "01-05");
  assert.equal(
    formatHeaderArchiveDate("2026-12-30", "2027-01-02"),
    "2026-12-30"
  );
  assert.equal(
    formatHeaderArchiveDate("2025-11-24", "2026-11-24"),
    "2025-11-24"
  );
  assert.equal(formatHeaderArchiveDate("2026-11-24", undefined), "2026-11-24");
  assert.equal(formatHeaderArchiveDate("2026-11-24", ""), "2026-11-24");
  assert.equal(formatHeaderArchiveDate("invalid", "2026-11-24"), "invalid");

  const headerControlsSource = readFileSync(
    "src/components/islands/HeaderControls.tsx",
    "utf8"
  );
  assert.equal(headerControlsSource.includes("ChevronLeft"), false);
  assert.equal(headerControlsSource.includes("ChevronRight"), false);
  assert.equal(headerControlsSource.includes("{datePickerOpen &&"), false);
  assert.ok(headerControlsSource.includes('id="daily-archive-popover"'));
  assert.ok(headerControlsSource.includes('!datePickerOpen && "hidden"'));
});

test("SSRF guard rejects private, loopback, metadata, and non-HTTP URLs", () => {
  assert.equal(isSafePublicHttpUrl("https://trustmrr.com/startup/acme"), true);
  assert.equal(isSafePublicHttpUrl("http://127.0.0.1:8080/v1/models"), false);
  assert.equal(isSafePublicHttpUrl("http://localhost/admin"), false);
  assert.equal(
    isSafePublicHttpUrl("http://169.254.169.254/latest/meta-data"),
    false
  );
  assert.equal(isSafePublicHttpUrl("http://10.0.0.1/internal"), false);
  assert.equal(isSafePublicHttpUrl("http://192.168.1.1/"), false);
  assert.equal(isSafePublicHttpUrl("http://[::1]/"), false);
  assert.equal(isSafePublicHttpUrl("http://[::ffff:127.0.0.1]/"), false);
  assert.equal(isSafePublicHttpUrl("http://metadata.google.internal/"), false);
  assert.equal(isSafePublicHttpUrl("https://user:pass@example.com/"), false);
  assert.equal(isSafePublicHttpUrl("javascript:alert(1)"), false);
  assert.equal(toSafeHttpUrl("javascript:alert(1)"), "#");
});

test("fetchViaJinaMarkdown rejects unsafe private URLs immediately", async () => {
  const res = await fetchViaJinaMarkdown("http://127.0.0.1:8080/secret", 500);
  assert.equal(res, null);
});

test("distillRawItem caps fallback score and marks usedLlm=false when no LLM is reachable", async () => {
  const result = await distillRawItem(
    {
      title: "Profitable B2B SaaS doing $25k MRR",
      summary: "Verified Stripe revenue $25k MRR, asking $600k.",
      url: "https://app.acquire.com/public/test-saas-listing",
      sourcePlatform: "acquire",
      sourceSublabel: "Acquire 待售挂牌",
      rawMetric: "ARR $300k",
      publishedAt: "2026-11-23T00:00:00.000Z",
    },
    "2026-11-23",
    0
  );

  assert.equal(result.usedLlm, false);
  assert.equal(result.item.score, 5.0);
  assert.ok(result.item.score < 6.3);
  assert.equal(result.item.isTopPick, false);
});

test("translateExistingSignalRow never pollutes en/ja with Chinese text on LLM failure", async () => {
  const res = await translateExistingSignalRow(
    {
      titleZh: "单人开发软件达到 $10k MRR",
      titleOrig: "Solo SaaS hits $10k MRR",
      whatItIs: "帮助独立开发者自动监控链接。",
      businessSignal: "$19/月订阅。",
      indieTakeaway: "切垂直场景更容易付费。",
      metricsBadge: "$10k MRR",
      tags: ["#独立开发"],
      sourcePlatform: "reddit",
      existingTranslations: {},
    },
    0
  );

  assert.equal(res.translatedByLlm, false);
  assert.equal(res.changed, true);
  assert.equal(res.translations["zh-TW"]?.title, "單人開發軟體達到 $10k MRR");
  assert.equal(res.translations.en, undefined);
  assert.equal(res.translations.ja, undefined);
});

test("extractJsonGeneric strips think tags and markdown fences", () => {
  const raw = `<think>reasoning here</think>\n\`\`\`json\n{"score": 8.9, "ok": true}\n\`\`\``;
  assert.deepEqual(extractJsonGeneric<{ score: number; ok: boolean }>(raw), {
    score: 8.9,
    ok: true,
  });
  assert.equal(extractJsonGeneric("not json at all"), null);
});

test("i18n config, email validation, and siteUrl fallback behave cleanly", () => {
  assert.equal(getSiteUrl(), "https://radar.aibuildon.com");
  assert.equal(detectPreferredLocale("zh-TW,zh;q=0.9,en;q=0.8"), "zh-TW");
  assert.equal(detectPreferredLocale("zh-CN,zh;q=0.9"), "zh");
  assert.equal(detectPreferredLocale("ja,en-US;q=0.8"), "ja");
  assert.equal(detectPreferredLocale("fr-FR,de;q=0.7"), "en");
  assert.equal(detectPreferredLocale("en-US", "ja"), "ja");

  assert.equal(isPlausibleArchiveDate("2026-11-23"), true);
  assert.equal(isPlausibleArchiveDate("2025-12-31"), false);
  assert.equal(isPlausibleArchiveDate("2026-02-30"), false);
  assert.equal(isPlausibleArchiveDate("2099-01-01"), false);

  assert.equal(
    normalizeAndValidateEmail("  Founder@Example.COM "),
    "founder@example.com"
  );
  assert.equal(normalizeAndValidateEmail("bad-email"), null);
  assert.equal(normalizeAndValidateEmail("a@b\r\ncc:evil@x.com"), null);
});

test("3-way theme mode defaults to system and resolves light/dark without FOUC", () => {
  assert.equal(LOCALE_LABELS.en.short, "EN");
  assert.equal(LOCALE_LABELS.zh.short, "简");
  assert.equal(LOCALE_LABELS["zh-TW"].short, "繁");
  assert.equal(LOCALE_LABELS.ja.short, "JP");

  assert.equal(normalizeThemeMode(null), "system");
  assert.equal(normalizeThemeMode(undefined), "system");
  assert.equal(normalizeThemeMode("invalid"), "system");
  assert.equal(normalizeThemeMode("system"), "system");
  assert.equal(normalizeThemeMode("light"), "light");
  assert.equal(normalizeThemeMode("dark"), "dark");

  assert.equal(resolveEffectiveDark("system", true), true);
  assert.equal(resolveEffectiveDark("system", false), false);
  assert.equal(resolveEffectiveDark("light", true), false);
  assert.equal(resolveEffectiveDark("light", false), false);
  assert.equal(resolveEffectiveDark("dark", true), true);
  assert.equal(resolveEffectiveDark("dark", false), true);

  assert.equal(getNextThemeMode("system"), "light");
  assert.equal(getNextThemeMode("light"), "dark");
  assert.equal(getNextThemeMode("dark"), "system");

  const runInitScript = (
    storage: Record<string, string>,
    osDark: boolean
  ): boolean => {
    let darkApplied = false;
    const fn = new Function(
      "localStorage",
      "window",
      "document",
      THEME_INIT_SCRIPT
    );
    fn(
      { getItem: (k: string) => storage[k] ?? null },
      { matchMedia: () => ({ matches: osDark }) },
      {
        documentElement: {
          classList: {
            toggle: (_cls: string, force: boolean) => {
              darkApplied = Boolean(force);
            },
          },
        },
      }
    );
    return darkApplied;
  };

  assert.equal(runInitScript({}, true), true);
  assert.equal(runInitScript({}, false), false);
  assert.equal(runInitScript({ [THEME_STORAGE_KEY]: "system" }, true), true);
  assert.equal(runInitScript({ [THEME_STORAGE_KEY]: "system" }, false), false);
  assert.equal(runInitScript({ [THEME_STORAGE_KEY]: "light" }, true), false);
  assert.equal(runInitScript({ [THEME_STORAGE_KEY]: "dark" }, false), true);
  assert.equal(
    runInitScript({ [LEGACY_THEME_STORAGE_KEY]: "dark" }, false),
    true
  );
});

test("local-fallback dataset & all 4 locale dictionaries are internally consistent", async () => {
  setD1ForTests(null);
  const dates = await getAllAvailableDates();
  assert.ok(dates.length >= 2);

  for (const locale of LOCALES) {
    const dict = getDictionary(locale);
    assert.ok(LOCALE_LABELS[locale].short.length > 0);
    assert.ok(LOCALE_LABELS[locale].native.length > 0);
    assert.ok(dict.tabs.ai_trend.length > 0);
    assert.ok(dict.header.jumpToDate.length > 0);
    assert.ok(dict.header.backToLatestDate.length > 0);
    assert.ok(dict.header.languageMenuTitle.length > 0);
    assert.ok(dict.header.themeSystem.length > 0);
    assert.ok(dict.header.themeLight.length > 0);
    assert.ok(dict.header.themeDark.length > 0);
    if (locale === "en") {
      assert.equal(dict.header.languageMenuTitle, "Language");
      assert.equal(
        HAS_SIMPLIFIED_CHINESE_RE.test(
          `${dict.header.themeSystem} ${dict.header.themeLight} ${dict.header.themeDark}`
        ),
        false
      );
    }
    assert.ok(dict.header.archiveCount(12).includes("12"));
    assert.ok(dict.card.copyBrief.length > 0);
    assert.ok(dict.card.copiedBrief.length > 0);
    assert.ok(dict.card.copyBriefTooltip.length > 0);
    assert.ok(dict.card.shareLinkLabel.length > 0);
    assert.ok(dict.card.filterByTag("#SaaS").includes("#SaaS"));
    assert.ok(dict.sidebar.newsletterLocalDemo.length > 0);
    assert.ok(dict.notFound.title.length > 0);
    assert.ok(dict.errorPage.title.length > 0);
    assert.ok(dict.card.archivedFrom("2026-11-22").includes("2026-11-22"));

    for (const date of dates) {
      const payload = await getRadarPayload(locale, date);
      assert.equal(payload.storageMode, "local-fallback");
      assert.equal(payload.activeDate, date);
      assert.equal(
        payload.overview.selectedCount,
        payload.items.length,
        `selectedCount mismatch for ${locale}/${date}`
      );

      if (locale === "en") {
        for (const item of payload.items) {
          assert.equal(
            HAS_SIMPLIFIED_CHINESE_RE.test(item.sourceSublabel),
            false,
            `Chinese sublabel leaked to EN: ${item.sourceSublabel}`
          );
          assert.equal(
            HAS_SIMPLIFIED_CHINESE_RE.test(item.title),
            false,
            `Chinese title leaked to EN: ${item.title}`
          );
        }
      }
    }
  }
});

test("Hono Worker gateway bypasses static icons/manifest and redirects root by Accept-Language", async () => {
  const worker = createTestWorkerHarness();

  for (const bypassPath of [
    "/favicon.ico",
    "/icon.svg",
    "/apple-icon.png",
    "/manifest.webmanifest",
    "/robots.txt",
    "/sitemap.xml",
    "/opengraph-image",
  ]) {
    const res = await worker.fetch(bypassPath);
    assert.equal(res.status, 200, `Expected 200 for ${bypassPath}`);
    assert.equal(res.headers.get("location"), null);
  }

  const rootJa = await worker.fetch("/", {
    headers: { "accept-language": "ja,en;q=0.8" },
  });
  assert.equal(rootJa.status, 307);
  assert.equal(rootJa.headers.get("location"), "https://radar.aibuildon.com/ja");
});

test("newsletter Hono API routes handle DB_NOT_CONFIGURED and unsubscribe errors honestly", async () => {
  setD1ForTests(null);
  const worker = createTestWorkerHarness();

  const subRes = await worker.fetch("/api/newsletter/subscribe", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "cf-connecting-ip": "198.51.100.42",
    },
    body: JSON.stringify({ email: "founder@example.com", locale: "en" }),
  });
  assert.equal(subRes.status, 503);
  const subJson = (await subRes.json()) as { ok: boolean; code: string };
  assert.equal(subJson.ok, false);
  assert.equal(subJson.code, "DB_NOT_CONFIGURED");

  const unsubNoDb = await worker.fetch(
    "/api/newsletter/unsubscribe?token=0123456789abcdef0123456789abcdef"
  );
  assert.equal(unsubNoDb.status, 503);

  const unsubInvalid = await worker.fetch(
    "/api/newsletter/unsubscribe?token=invalid"
  );
  assert.equal(unsubInvalid.status, 200);
});

test("security CSP header in public/_headers and PROD_SECURITY_HEADERS allows *.clarity.ms and Turnstile", () => {
  const headersFile = readFileSync("public/_headers", "utf8");
  assert.ok(
    headersFile.includes("https://*.clarity.ms"),
    "public/_headers CSP includes https://*.clarity.ms"
  );
  assert.ok(
    PROD_SECURITY_HEADERS["Content-Security-Policy"].includes(
      "https://*.clarity.ms"
    ),
    "Worker PROD_SECURITY_HEADERS CSP includes https://*.clarity.ms"
  );
  assert.ok(
    PROD_SECURITY_HEADERS["Content-Security-Policy"].includes(
      "https://challenges.cloudflare.com"
    )
  );
});

test("radar-cron GitHub Actions workflow uses windowed quota-safe reconciliation + Astro D1 deploy pipeline", () => {
  const yml = readFileSync(".github/workflows/radar-cron.yml", "utf8");
  assert.ok(
    yml.includes(`cron: '${WINDOWED_RECONCILE_CRON}'`),
    "windowed odd-minute reconciliation cron present"
  );
  assert.ok(yml.includes("workflow_dispatch:"), "manual trigger enabled");
  assert.ok(
    yml.includes("group: daily-radar-sync"),
    "concurrency group configured"
  );
  assert.ok(yml.includes("runs-on: ubuntu-24.04"), "locked to ubuntu-24.04 LTS");
  assert.ok(
    yml.includes("id: schedule_gate") &&
      yml.includes('TZ="Asia/Shanghai"') &&
      yml.includes('TZ="America/Los_Angeles"') &&
      yml.includes("data-active-date="),
    "pre-checkout quota-safe static homepage data-active-date gate configured"
  );
  assert.ok(
    yml.includes(
      "SKIP_IF_TODAY_SYNCED: ${{ steps.schedule_gate.outputs.skip_if_synced }}"
    ),
    "idempotent D1 skip wired from pre-checkout schedule gate"
  );
  assert.ok(
    yml.includes("daily_primary") && yml.includes("daily_recovery"),
    "daily US Pacific primary & recovery dispatch modes wired"
  );
  assert.ok(yml.includes("sync_mode:"), "Cloudflare Cron dispatch sync_mode input defined");
  assert.ok(yml.includes("npm run sync:d1-snapshot"));
  assert.ok(yml.includes("wrangler deploy --config dist/server/wrangler.json"));
  assert.ok(yml.includes("scripts/mark-static-deployed.ts"));
  assert.ok(yml.includes("npm run radar:post-publish"));
});

test("sync-schedule DST gate and incremental deduplication planner cover winter/summer & App Store cap", () => {
  const summerQueuedLate = new Date("2026-07-15T06:40:00Z"); // 23:40 PDT (UTC-7)
  assert.equal(getUsPacificUtcOffsetHours(summerQueuedLate), -7);

  const pdtInSummer = evaluateScheduleGate({
    eventName: "schedule",
    scheduleCron: DAILY_PRIMARY_PDT_CRON,
    now: summerQueuedLate,
  });
  assert.equal(pdtInSummer.shouldRun, true);
  assert.equal(pdtInSummer.isDailyPrimary, true);

  const pstInSummer = evaluateScheduleGate({
    eventName: "schedule",
    scheduleCron: DAILY_PRIMARY_PST_CRON,
    now: summerQueuedLate,
  });
  assert.equal(pstInSummer.shouldRun, false);
  assert.equal(pstInSummer.isDailyPrimary, false);

  const winterQueuedLate = new Date("2026-11-24T07:40:00Z"); // 23:40 PST (UTC-8)
  assert.equal(getUsPacificUtcOffsetHours(winterQueuedLate), -8);

  const pdtInWinter = evaluateScheduleGate({
    eventName: "schedule",
    scheduleCron: DAILY_PRIMARY_PDT_CRON,
    now: winterQueuedLate,
  });
  assert.equal(pdtInWinter.shouldRun, false);

  const pstInWinter = evaluateScheduleGate({
    eventName: "schedule",
    scheduleCron: DAILY_PRIMARY_PST_CRON,
    now: winterQueuedLate,
  });
  assert.equal(pstInWinter.shouldRun, true);
  assert.equal(pstInWinter.isDailyPrimary, true);

  assert.equal(
    evaluateScheduleGate({
      eventName: "workflow_dispatch",
      now: winterQueuedLate,
    }).shouldRun,
    true
  );

  // Old morning slot (07:23 BJT = 15:23 PST) is now silent (0-cost skip)
  assert.equal(
    evaluateScheduleGate({
      eventName: "schedule",
      scheduleCron: WINDOWED_RECONCILE_CRON,
      now: new Date("2026-11-24T23:23:00Z"),
    }).shouldRun,
    false
  );

  // Winter PST (UTC-8): 06:50 UTC = 22:50 PST -> silent; 07:50 UTC = 23:50 PST -> daily primary
  assert.equal(
    evaluateScheduleGate({
      eventName: "schedule",
      scheduleCron: WINDOWED_RECONCILE_CRON,
      now: new Date("2026-11-25T06:50:00Z"),
    }).shouldRun,
    false
  );
  const winterPrimary = evaluateScheduleGate({
    eventName: "schedule",
    scheduleCron: WINDOWED_RECONCILE_CRON,
    alreadyLiveOnSite: false,
    now: new Date("2026-11-25T07:50:00Z"),
  });
  assert.equal(winterPrimary.shouldRun, true);
  assert.equal(winterPrimary.isDailyPrimary, true);
  assert.equal(
    evaluateScheduleGate({
      eventName: "schedule",
      scheduleCron: WINDOWED_RECONCILE_CRON,
      alreadyLiveOnSite: true,
      now: new Date("2026-11-25T07:50:00Z"),
    }).shouldRun,
    false
  );

  // Summer PDT (UTC-7): 06:50 UTC = 23:50 PDT -> daily primary; 10:50 UTC = 03:50 PDT -> silent
  const summerPrimary = evaluateScheduleGate({
    eventName: "schedule",
    scheduleCron: WINDOWED_RECONCILE_CRON,
    alreadyLiveOnSite: false,
    now: new Date("2026-07-15T06:50:00Z"),
  });
  assert.equal(summerPrimary.shouldRun, true);
  assert.equal(summerPrimary.isDailyPrimary, true);
  assert.equal(
    evaluateScheduleGate({
      eventName: "schedule",
      scheduleCron: WINDOWED_RECONCILE_CRON,
      now: new Date("2026-07-15T10:50:00Z"),
    }).shouldRun,
    false
  );

  // Catch-up hours (00:50 / 01:50 / 02:50 PT) skip if live, recover if not live
  assert.equal(
    evaluateScheduleGate({
      eventName: "schedule",
      scheduleCron: HOURLY_RECONCILE_CRON,
      alreadyLiveOnSite: true,
      now: new Date("2026-11-25T08:30:00Z"), // 00:30 PST
    }).shouldRun,
    false
  );
  const recoverySlot = evaluateScheduleGate({
    eventName: "schedule",
    scheduleCron: HOURLY_RECONCILE_CRON,
    alreadyLiveOnSite: false,
    now: new Date("2026-11-25T09:30:00Z"), // 01:30 PST
  });
  assert.equal(recoverySlot.shouldRun, true);
  assert.equal(recoverySlot.isDailyRecovery, true);
  assert.equal(
    evaluateScheduleGate({
      eventName: "schedule",
      scheduleCron: HOURLY_RECONCILE_CRON,
      now: new Date("2026-11-24T19:30:00Z"), // 11:30 PST
    }).shouldRun,
    false
  );
  assert.equal(
    evaluateScheduleGate({
      eventName: "schedule",
      scheduleCron: HOURLY_RECONCILE_CRON,
      now: new Date("2026-11-25T11:30:00Z"), // 03:30 PST
    }).shouldRun,
    false
  );

  const morningPlan = buildIncrementalSyncPlan({
    historicalUrls: ["https://example.com/old-1"],
    todayRows: [],
    defaultAppStoreLimit: 10,
  });
  assert.equal(morningPlan.isSupplementRun, false);
  assert.equal(morningPlan.useCompactSupplementQuotas, false);
  assert.equal(morningPlan.appStoreLimit, 10);
  assert.equal(morningPlan.quotas.producthunt, 8);
  assert.equal(morningPlan.quotas.showHn, 4);
  assert.equal(morningPlan.quotas.askHn, 4);
  assert.equal(morningPlan.quotas.acquire, 12);
  assert.equal(morningPlan.quotas.trustmrr, 14);
  assert.equal(morningPlan.quotas.redditTotal, 14);
  assert.equal(morningPlan.quotas.indiehackers, 4);

  // Recovery run with only 2 partial rows keeps full primary quotas (while skipping App Store if already saved)
  const afternoonSupplementPlan = buildIncrementalSyncPlan({
    historicalUrls: ["https://example.com/old-1"],
    todayRows: [
      {
        sourceUrl: "https://www.producthunt.com/posts/foo",
        sourcePlatform: "producthunt",
      },
      {
        sourceUrl: "https://apps.apple.com/us/app/bar/id123",
        sourcePlatform: "appstore",
      },
    ],
    defaultAppStoreLimit: 10,
  });
  assert.equal(afternoonSupplementPlan.isSupplementRun, true);
  assert.equal(afternoonSupplementPlan.useCompactSupplementQuotas, false);
  assert.equal(afternoonSupplementPlan.appStoreLimit, 0);
  assert.equal(afternoonSupplementPlan.quotas.showHn, 4);
  assert.equal(afternoonSupplementPlan.quotas.acquire, 12);
  assert.equal(afternoonSupplementPlan.quotas.trustmrr, 14);

  // Healthy day (>=10 existing signals across core revenue/pain sources) switches to compact supplement quotas
  const compactNightPlan = buildIncrementalSyncPlan({
    historicalUrls: ["https://example.com/old-1"],
    todayRows: [
      ...Array.from({ length: 8 }, (_, i) => ({
        sourceUrl: `https://www.producthunt.com/posts/p-${i}`,
        sourcePlatform: "producthunt",
      })),
      ...Array.from({ length: 6 }, (_, i) => ({
        sourceUrl: `https://news.ycombinator.com/item?id=${i}`,
        sourcePlatform: "hackernews",
      })),
      ...Array.from({ length: 8 }, (_, i) => ({
        sourceUrl: `https://app.acquire.com/public/acq-${i}`,
        sourcePlatform: "acquire",
      })),
      ...Array.from({ length: 10 }, (_, i) => ({
        sourceUrl: `https://trustmrr.com/startup/tm-${i}`,
        sourcePlatform: "trustmrr",
      })),
      ...Array.from({ length: 8 }, (_, i) => ({
        sourceUrl: `https://www.reddit.com/r/SaaS/comments/r-${i}`,
        sourcePlatform: "reddit",
      })),
      {
        sourceUrl: "https://apps.apple.com/us/app/bar/id123",
        sourcePlatform: "appstore",
      },
    ],
    defaultAppStoreLimit: 10,
  });
  assert.equal(compactNightPlan.useCompactSupplementQuotas, true);
  assert.equal(compactNightPlan.appStoreLimit, 0);
  assert.equal(compactNightPlan.quotas.producthunt, 3);
  assert.equal(compactNightPlan.quotas.showHn, 2);
  assert.equal(compactNightPlan.quotas.acquire, 4);
  assert.equal(compactNightPlan.quotas.trustmrr, 5);
  assert.equal(compactNightPlan.quotas.githubTrending, 2);
  assert.equal(compactNightPlan.quotas.redditTotal, 6);

  // Self-healing supplement boosts high-ROI revenue/pain sources (Acquire/TrustMRR/Reddit) + modest PH/HN floors
  const selfHealingNightPlan = buildIncrementalSyncPlan({
    historicalUrls: [],
    todayRows: [
      ...Array.from({ length: 3 }, (_, i) => ({
        sourceUrl: `https://www.producthunt.com/posts/ph-${i}`,
        sourcePlatform: "producthunt",
      })),
      ...Array.from({ length: 2 }, (_, i) => ({
        sourceUrl: `https://news.ycombinator.com/item?id=hn-${i}`,
        sourcePlatform: "hackernews",
      })),
      ...Array.from({ length: 2 }, (_, i) => ({
        sourceUrl: `https://app.acquire.com/public/a-${i}`,
        sourcePlatform: "acquire",
      })),
      ...Array.from({ length: 3 }, (_, i) => ({
        sourceUrl: `https://trustmrr.com/startup/t-${i}`,
        sourcePlatform: "trustmrr",
      })),
      ...Array.from({ length: 2 }, (_, i) => ({
        sourceUrl: `https://www.reddit.com/r/SaaS/comments/rd-${i}`,
        sourcePlatform: "reddit",
      })),
    ],
    defaultAppStoreLimit: 10,
  });
  assert.equal(selfHealingNightPlan.useCompactSupplementQuotas, true);
  assert.equal(selfHealingNightPlan.quotas.producthunt, 4);
  assert.equal(selfHealingNightPlan.quotas.showHn, 3);
  assert.equal(selfHealingNightPlan.quotas.acquire, 6);
  assert.equal(selfHealingNightPlan.quotas.trustmrr, 7);
  assert.equal(selfHealingNightPlan.quotas.redditTotal, 8);

  assert.equal(
    computeMergedScannedCount({
      previousScannedCount: 310,
      currentScannedCount: 145,
      newlyDistilledCount: 9,
    }),
    455
  );
  assert.equal(
    computeMergedScannedCount({
      previousScannedCount: 455,
      currentScannedCount: 140,
      newlyDistilledCount: 0,
    }),
    455
  );
});

test("on-demand /api/revalidate enforces async double-SHA256 auth and caps local caches.default subrequests <= 45", async () => {
  assert.equal(
    await isAuthorizedRevalidateToken("Bearer my-secret", "my-secret"),
    true
  );
  assert.equal(
    await isAuthorizedRevalidateToken("Bearer wrong", "my-secret"),
    false
  );
  assert.equal(
    await isAuthorizedRevalidateToken("Basic my-secret", "my-secret"),
    false
  );
  assert.equal(await isAuthorizedRevalidateToken(null, "my-secret"), false);
  assert.equal(
    await isAuthorizedRevalidateToken("Bearer my-secret", ""),
    false
  );

  const dynPaths = collectDynamicRevalidatePaths("2026-11-24", "2026-11-23");
  assert.equal(dynPaths.includes("/en"), false, "SSG home excluded from dynamic purge");
  assert.equal(
    dynPaths.includes("/sitemap.xml"),
    false,
    "Staticized sitemap excluded from dynamic Worker purge"
  );
  assert.ok(dynPaths.includes("/en/daily/2026-11-24"));
  assert.ok(dynPaths.includes("/zh/daily/2026-11-23"));
  assert.equal(SIGNALS_CORPUS_CACHE_TAG, "signals-corpus");

  // Compat alias still returns dynamic daily paths
  assert.ok(
    collectRevalidatePaths("2026-11-24", "2026-11-23").includes(
      "/en/daily/2026-11-24"
    )
  );

  const indexNowUrls = buildIndexNowUrlList({
    siteUrl: "https://radar.aibuildon.com/",
    dateKey: "2026-11-24",
    items: [
      {
        titleZh: "Shopify 卖家 Chrome 插件达到 $12k MRR",
        titleOrig: "Shopify seller Chrome extension hits $12k MRR",
        whatItIs: "自动化商品背景图生成插件",
        businessSignal: "$19/mo Stripe 订阅",
        indieTakeaway: "切入 Shopify 垂直小插件",
        tags: ["#Chrome插件", "#Shopify"],
        sourcePlatform: "trustmrr",
        sourceSublabel: "TrustMRR 实名榜",
      },
    ],
  });
  assert.ok(indexNowUrls.includes("https://radar.aibuildon.com/zh"));
  assert.ok(
    indexNowUrls.includes("https://radar.aibuildon.com/en/daily/2026-11-24")
  );
  assert.ok(
    indexNowUrls.includes(
      "https://radar.aibuildon.com/zh/topic/chrome-extension"
    )
  );
  assert.ok(
    indexNowUrls.includes("https://radar.aibuildon.com/en/source/trustmrr")
  );

  const memCache = createMemoryEdgeCache();
  setEdgeCacheForTests(memCache);
  const worker = createTestWorkerHarness();

  try {
    const res503 = await worker.fetch("/api/revalidate", { method: "POST" });
    assert.equal(res503.status, 503);

    const res401 = await worker.fetch(
      "/api/revalidate",
      {
        method: "POST",
        headers: { Authorization: "Bearer invalid" },
      },
      { REVALIDATE_SECRET: "test-revalidate-secret-123" }
    );
    assert.equal(res401.status, 401);

    const res200 = await worker.fetch(
      "/api/revalidate",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer test-revalidate-secret-123",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          dateKey: "2026-11-25",
          previousDateKey: "2026-11-24",
          dateKeys: Array.from({ length: 20 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`),
          signalShardCount: 5,
        }),
      },
      { REVALIDATE_SECRET: "test-revalidate-secret-123" }
    );
    assert.equal(res200.status, 200);
    const body200 = (await res200.json()) as {
      ok: boolean;
      revalidated: string[];
      edgeCachePurged: number;
    };
    assert.equal(body200.ok, true);
    assert.equal(
      body200.revalidated.includes("/[locale]/signal/[id]"),
      false,
      "Must NOT mass-invalidate archival /[locale]/signal/[id] pages"
    );
    assert.ok(body200.revalidated.includes("/zh/daily/2026-11-25"));
    assert.ok(body200.revalidated.includes("/en/daily/2026-11-24"));
    assert.ok(
      memCache.stats.deletes <= 45,
      `Worker /api/revalidate must stay <= 45 subrequests, got ${memCache.stats.deletes}`
    );
  } finally {
    setEdgeCacheForTests(null);
  }
});

test("Cloudflare Cron Trigger watchdog detects missed daily sync or undeployed static pages on D1 and auto-dispatches GitHub workflow", async () => {
  const wranglerRaw = readFileSync("wrangler.jsonc", "utf8").replace(
    /^\s*\/\/.*$/gm,
    ""
  );
  const wranglerConfig = JSON.parse(wranglerRaw) as {
    triggers?: { crons?: string[] };
  };
  assert.deepEqual(wranglerConfig.triggers?.crons, [CLOUDFLARE_PUBLISHER_CRON]);

  const testD1 = createTestD1();
  setD1ForTests(testD1.executor);
  const worker = createTestWorkerHarness();

  try {
    // 1. 503 when neither CRON_SECRET nor REVALIDATE_SECRET is configured
    const unconfiguredRes = await worker.fetch("/api/cron/watchdog");
    assert.equal(unconfiguredRes.status, 503);

    // 2. 401 on wrong token
    const unauthRes = await worker.fetch(
      "/api/cron/watchdog",
      { headers: { Authorization: "Bearer wrong-token" } },
      { CRON_SECRET: "watchdog-cron-secret-xyz" }
    );
    assert.equal(unauthRes.status, 401);

    // 3. 200 healthy (zero GitHub API calls) when today has >= 10 signals AND static_deployed_at >= updated_at
    const today = getShanghaiDateKey();
    const nowIso = new Date().toISOString();
    await testD1.executor.run(
      `INSERT INTO daily_stats (
         date_key, scanned_count, selected_count, estimated_read_minutes,
         summary_note, summary_translations_json, updated_at, static_deployed_at
       ) VALUES (?1, 300, 38, 12, 'ok', '{}', ?2, ?2)`,
      [today, nowIso]
    );

    const healthyRes = await worker.fetch(
      "/api/cron/watchdog",
      { headers: { Authorization: "Bearer watchdog-cron-secret-xyz" } },
      { CRON_SECRET: "watchdog-cron-secret-xyz" }
    );
    assert.equal(healthyRes.status, 200);
    const healthyJson = (await healthyRes.json()) as {
      ok: boolean;
      status: string;
      dateKey: string;
      selectedCount: number;
      dispatched: boolean;
    };
    assert.equal(healthyJson.ok, true);
    assert.equal(healthyJson.status, "healthy");
    assert.equal(healthyJson.dateKey, today);
    assert.equal(healthyJson.selectedCount, 38);
    assert.equal(healthyJson.dispatched, false);

    // 4. 503 explicit alert when today is missing and GITHUB_DISPATCH_TOKEN is absent
    await testD1.executor.run(`DELETE FROM daily_stats WHERE date_key = ?1`, [
      today,
    ]);
    const missingTokenRes = await worker.fetch(
      "/api/cron/watchdog",
      { headers: { Authorization: "Bearer watchdog-cron-secret-xyz" } },
      { CRON_SECRET: "watchdog-cron-secret-xyz" }
    );
    assert.equal(missingTokenRes.status, 503);
    const missingTokenJson = (await missingTokenRes.json()) as {
      ok: boolean;
      status: string;
      dispatched: boolean;
    };
    assert.equal(missingTokenJson.ok, false);
    assert.equal(missingTokenJson.status, "stale_missing_dispatch_token");

    // 5. 200 dispatched_recovery when today is missing and GITHUB_DISPATCH_TOKEN is configured
    const fetchMock = installFetchMock(() => new Response(null, { status: 204 }));
    try {
      const recoveryRes = await worker.fetch(
        "/api/cron/watchdog",
        { headers: { Authorization: "Bearer watchdog-cron-secret-xyz" } },
        {
          CRON_SECRET: "watchdog-cron-secret-xyz",
          GITHUB_DISPATCH_TOKEN: "github_pat_mock_token_123",
          GITHUB_REPOSITORY: "invalid/../traversal",
        }
      );
      assert.equal(recoveryRes.status, 200);
      const recoveryJson = (await recoveryRes.json()) as {
        ok: boolean;
        status: string;
        dispatched: boolean;
        repository: string;
      };
      assert.equal(recoveryJson.ok, true);
      assert.equal(recoveryJson.status, "dispatched_recovery");
      assert.equal(recoveryJson.dispatched, true);
      assert.equal(recoveryJson.repository, "wuyexiong/ai-founder-radar");
      assert.equal(fetchMock.calls.length, 1);
      assert.equal(
        fetchMock.calls[0]!.url,
        "https://api.github.com/repos/wuyexiong/ai-founder-radar/actions/workflows/radar-cron.yml/dispatches"
      );
    } finally {
      fetchMock.restore();
    }
  } finally {
    setD1ForTests(null);
  }
});

test("GitHub dual-metric badges across all 4 locales are locked and never overwritten by LLM", async () => {
  assert.deepEqual(
    formatGitHubDualBadges({
      totalStars: 14_100,
      starsDelta: 908,
      deltaKind: "today",
    }),
    {
      zh: "★ 14.1k (+908 今日)",
      "zh-TW": "★ 14.1k (+908 今日)",
      en: "★ 14.1k (+908 today)",
      ja: "★ 14.1k (+908 本日)",
    }
  );

  assert.deepEqual(
    formatGitHubDualBadges({
      totalStars: 2_800,
      starsDelta: 460,
      deltaKind: "per_day",
    }),
    {
      zh: "★ 2.8k (+460/日)",
      "zh-TW": "★ 2.8k (+460/日)",
      en: "★ 2.8k (+460/d)",
      ja: "★ 2.8k (+460/日)",
    }
  );

  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "fake_gemini_key_for_github_badge_lock";
  setDistillerTimingScaleForTests(0);

  const mock = installFetchMock(() =>
    jsonResponse({
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify({
                  category: "ai_trend",
                  metricType: "heat",
                  score: 8.8,
                  metricsBadge: "▲ 今日 2,037 星",
                  zh: {
                    title: "开源浏览器自动化工作流引擎",
                    whatItIs: "面向 AI Agent 的无头浏览器自动化与回放工具。",
                    businessSignal: "MIT 开源，官方提供云端托管沙箱订阅变现。",
                    indieTakeaway: "可基于此封装垂直电商与外贸采集 SaaS。",
                    metricsBadge: "▲ 今日 908 星",
                    tags: ["#开源AI", "#Agent"],
                  },
                  en: {
                    title:
                      "Open-Source Headless Browser Workflow SDK for AI Agents",
                    whatItIs:
                      "Browser automation and replay studio built for LLM agents.",
                    businessSignal: "MIT core with paid cloud browser sandbox.",
                    indieTakeaway: "Wrap into vertical scraping micro-SaaS.",
                    metricsBadge: "★ 14.1k Stars",
                    tags: ["#OpenSource", "#AIAgents"],
                  },
                  ja: {
                    title: "AIエージェント向けOSSヘッドレスブラウザ自動化SDK",
                    whatItIs: "LLMエージェント専用のブラウザ操作・リプレイ基盤。",
                    businessSignal: "MITライセンス＋クラウド版で収益化。",
                    indieTakeaway: "特化型自動操作SaaSへの応用が可能。",
                    metricsBadge: "★ 14.1k",
                    tags: ["#OSS", "#AIエージェント"],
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
    const todayRes = await distillRawItem(
      {
        title: "acme/agent-browser — Headless browser workflow SDK",
        summary: "GitHub Trending Daily (TypeScript, ★ 14,100, +908 stars today)",
        url: "https://github.com/acme/agent-browser",
        sourcePlatform: "github",
        sourceSublabel: "GitHub Trending",
        rawMetric: "★ 14.1k (+908 今日)",
        publishedAt: "2026-11-24T01:00:00.000Z",
        githubStats: {
          totalStars: 14_100,
          starsDelta: 908,
          deltaKind: "today",
        },
      },
      "2026-11-24",
      0
    );

    assert.equal(todayRes.usedLlm, true);
    assert.equal(todayRes.item.metricsBadge, "★ 14.1k (+908 今日)");
    assert.equal(
      todayRes.item.translations?.en?.metricsBadge,
      "★ 14.1k (+908 today)"
    );
    assert.equal(
      todayRes.item.translations?.ja?.metricsBadge,
      "★ 14.1k (+908 本日)"
    );
  } finally {
    mock.restore();
    setDistillerTimingScaleForTests(1);
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});

test("buildSignalPermalink, formatSignalShareBrief, and corpus memory cache behave deterministically", async () => {
  setD1ForTests(null);
  const permalink = buildSignalPermalink({
    siteUrl: "https://radar.aibuildon.com/",
    locale: "zh",
    dateKey: "2026-11-24",
    signalId: "sig-abc123def456",
  });
  assert.equal(
    permalink,
    "https://radar.aibuildon.com/zh/daily/2026-11-24#sig-abc123def456"
  );

  const zhDict = getDictionary("zh").card;
  const brief = formatSignalShareBrief({
    title: "单人 Chrome 插件月入 $18k",
    metricsBadge: "$18k MRR",
    whatItIsLabel: zhDict.whatItIs,
    whatItIs: "帮助独立站卖家一键批量去背景。",
    monetizationLabel: zhDict.monetization,
    businessSignal: "$15/月订阅，纯靠商店自然搜索获客。",
    playbookLabel: zhDict.playbook,
    indieTakeaway: "高频刚需微工具 + 应用商店 SEO 依然稳健。",
    shareLinkLabel: zhDict.shareLinkLabel,
    permalink,
  });

  const lines = brief.split("\n");
  assert.equal(lines.length, 5);
  assert.equal(lines[0], "[$18k MRR] 单人 Chrome 插件月入 $18k");
  assert.ok(lines[1]!.startsWith("📌 是什么："));
  assert.ok(lines[2]!.startsWith("💵 怎么赚："));
  assert.ok(lines[3]!.startsWith("💡 抄作业："));
  assert.ok(lines[4]!.includes(permalink));

  clearSignalsRepoMemoryCache();
  const hubA = await getSeoHubIndex();
  const hubB = await getSeoHubIndex();
  assert.equal(hubA, hubB);

  clearSignalsRepoMemoryCache();
  const hubC = await getSeoHubIndex();
  assert.deepEqual(hubA, hubC);
  assert.notEqual(hubA, hubC);

  const dates = await getAllAvailableDates();
  const t0 = performance.now();
  const day0 = await getRadarPayload("zh", dates[0]);
  const day1 = await getRadarPayload("zh", dates[1]);
  const elapsedMs = performance.now() - t0;
  assert.notEqual(day0.activeDate, day1.activeDate);
  assert.ok(day0.items.every((i) => i.dateKey === dates[0]));
  assert.ok(day1.items.every((i) => i.dateKey === dates[1]));
  assert.ok(elapsedMs < 50, `Expected <50ms warm date switch, got ${elapsedMs}ms`);
});

test("homepage-only floating back-to-top button supports all 4 locales, smooth scroll, reduced motion, and a11y", () => {
  for (const locale of LOCALES) {
    const dict = getDictionary(locale);
    assert.ok(dict.footer.backToTop.length > 0);
    if (locale === "en") {
      assert.equal(dict.footer.backToTop, "Back to top");
      assert.equal(
        /[\u3040-\u30ff\u3400-\u9fff]/.test(dict.footer.backToTop),
        false
      );
    }
  }

  const homeSrc = readFileSync("src/pages/[locale]/index.astro", "utf8");
  const dailySrc = readFileSync("src/pages/[locale]/daily/[date].astro", "utf8");
  const topicSrc = readFileSync("src/pages/[locale]/topic/[tag].astro", "utf8");
  const sourceSrc = readFileSync("src/pages/[locale]/source/[platform].astro", "utf8");
  assert.match(homeSrc, /showBackToTop=\{true\}/);
  assert.equal(dailySrc.includes("showBackToTop"), false);
  assert.equal(topicSrc.includes("showBackToTop"), false);
  assert.equal(sourceSrc.includes("showBackToTop"), false);

  const componentSrc = readFileSync(
    "src/components/astro/BackToTopButton.astro",
    "utf8"
  );
  const scriptMatch = componentSrc.match(
    /const backToTopInlineScript = `([\s\S]*?)`;/
  );
  assert.ok(scriptMatch?.[1], "Expected backToTopInlineScript in BackToTopButton.astro");

  const runScript = (reduceMotion: boolean) => {
    const attrs = new Map<string, string>([["aria-hidden", "true"]]);
    const btnListeners = new Map<string, () => void>();
    const winListeners = new Map<string, () => void>();
    let blurred = false;
    const scrollCalls: Array<{ top: number; left: number; behavior: string }> = [];

    const btn = {
      dataset: { visible: "false", threshold: "360" } as Record<string, string>,
      tabIndex: -1,
      setAttribute(name: string, val: string) {
        attrs.set(name, val);
      },
      blur() {
        blurred = true;
      },
      addEventListener(type: string, fn: () => void) {
        btnListeners.set(type, fn);
      },
    };

    const doc = {
      activeElement: null as unknown,
      documentElement: { scrollTop: 0 },
      getElementById(id: string) {
        return id === "afr-back-to-top" ? btn : null;
      },
    };

    const win = {
      scrollY: 0,
      requestAnimationFrame(cb: () => void) {
        cb();
        return 1;
      },
      matchMedia() {
        return { matches: reduceMotion };
      },
      scrollTo(opts: { top: number; left: number; behavior: string }) {
        scrollCalls.push(opts);
      },
      addEventListener(type: string, fn: () => void) {
        winListeners.set(type, fn);
      },
    };

    const fn = new Function("window", "document", scriptMatch[1]);
    fn(win, doc);

    assert.equal(btn.dataset.visible, "false");
    assert.equal(attrs.get("aria-hidden"), "true");
    assert.equal(btn.tabIndex, -1);

    win.scrollY = 420;
    winListeners.get("scroll")?.();
    assert.equal(btn.dataset.visible, "true");
    assert.equal(attrs.get("aria-hidden"), "false");
    assert.equal(btn.tabIndex, 0);

    doc.activeElement = btn;
    btnListeners.get("click")?.();
    assert.deepEqual(scrollCalls, [
      { top: 0, left: 0, behavior: reduceMotion ? "auto" : "smooth" },
    ]);

    win.scrollY = 0;
    winListeners.get("scroll")?.();
    assert.equal(blurred, true);
    assert.equal(btn.dataset.visible, "false");
    assert.equal(attrs.get("aria-hidden"), "true");
    assert.equal(btn.tabIndex, -1);
  };

  runScript(false);
  runScript(true);
});
