import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { pullSnapshotFromD1 } from "../scripts/pull-d1-build-snapshot";
import { createInMemoryD1Executor } from "../src/db/d1-cli";
import { LOCALES } from "../src/i18n/config";
import { getDictionary } from "../src/i18n/dictionaries";
import { buildHeaderIslandCopy } from "../src/i18n/island-copy";
import {
  clearBuildSnapshotMemoryCache,
  getSnapshotHomePayload,
  getSnapshotSourceHubPayload,
  getSnapshotTopicHubPayload,
  setInjectedBuildSnapshot,
} from "../src/lib/build-snapshot";
import {
  buildHubStatsRefreshStatements,
  buildSignalUpsertStatements,
  executeGroupedStatementsInBatches,
  refreshCorpusRuntimeSnapshot,
  type D1SignalWriteRecord,
} from "../src/lib/d1-write-helpers";
import { buildRadarJsonLd } from "../src/lib/seo";
import {
  clearSignalsRepoMemoryCache,
  getLatestDailyOverview,
  getRadarPayload,
  resolveDailyArchivePayload,
} from "../src/lib/signals-repo";
import {
  buildSyncDisplayMeta,
  formatDailySyncCadence,
  formatRelativeSyncAge,
  formatSyncTimestampForSsr,
  parseSyncIsoTimestamp,
  SYNC_TIME_HYDRATE_SCRIPT,
} from "../src/lib/sync-time";

const CJK_RE = /[\u4e00-\u9fff\u3040-\u30ff]/;

function makeRecord(dateKey: string, idx: number): D1SignalWriteRecord {
  const id = `sig-synctime00${idx}`;
  return {
    id,
    dateKey,
    titleZh: `独立开发 SaaS 商业案例 ${idx}`,
    titleOrig: `Indie Micro-SaaS Case ${idx}`,
    category: "revenue",
    whatItIs: `垂直场景 SaaS 小工具 ${idx}`,
    businessSignal: `已验证 $${idx * 5}k MRR`,
    indieTakeaway: `聚焦高频刚需痛点快速上线 #${idx}`,
    metricsBadge: `$${idx * 5}k MRR`,
    metricType: "revenue",
    tags: ["Micro-SaaS", "AI"],
    topics: ["micro-saas"],
    seoSlug: `indie-micro-saas-case-${idx}-${id}`,
    translations: {
      en: {
        title: `Indie Micro-SaaS Case ${idx}`,
        whatItIs: `Focused vertical SaaS utility ${idx}`,
        businessSignal: `Verified $${idx * 5}k MRR`,
        indieTakeaway: `Ship a sharp single-workflow utility #${idx}`,
        metricsBadge: `$${idx * 5}k MRR`,
        tags: ["Micro-SaaS", "AI"],
      },
      "zh-TW": {
        title: `獨立開發 SaaS 商業案例 ${idx}`,
        whatItIs: `垂直場景 SaaS 小工具 ${idx}`,
        businessSignal: `已驗證 $${idx * 5}k MRR`,
        indieTakeaway: `聚焦高頻剛需痛點快速上線 #${idx}`,
        metricsBadge: `$${idx * 5}k MRR`,
        tags: ["Micro-SaaS", "AI"],
      },
      ja: {
        title: `個人開発SaaS事例 ${idx}`,
        whatItIs: `特化型Micro-SaaSツール ${idx}`,
        businessSignal: `月商 $${idx * 5}k MRR を達成`,
        indieTakeaway: `単一業務の課題に特化して素早く検証 #${idx}`,
        metricsBadge: `$${idx * 5}k MRR`,
        tags: ["Micro-SaaS", "AI"],
      },
    },
    score: 8.8,
    isTopPick: true,
    sourcePlatform: "trustmrr",
    sourceSublabel: "TrustMRR",
    sourceUrl: `https://example.com/signal-${idx}`,
    publishedAt: `${dateKey}T07:32:00.000Z`,
  };
}

describe("Source Last-Updated Timestamp & Daily Cadence", () => {
  it("parses valid ISO timestamps and rejects date-only or malformed strings", () => {
    const utc = parseSyncIsoTimestamp("2026-12-15T07:32:18.456Z");
    assert.ok(utc);
    assert.equal(utc.iso, "2026-12-15T07:32:18.456Z");

    const offset = parseSyncIsoTimestamp("2026-12-15T15:32:00+08:00");
    assert.ok(offset);
    assert.equal(offset.iso, "2026-12-15T07:32:00.000Z");

    assert.equal(parseSyncIsoTimestamp("2026-12-15"), null);
    assert.equal(parseSyncIsoTimestamp(""), null);
    assert.equal(parseSyncIsoTimestamp("not-a-date"), null);
    assert.equal(parseSyncIsoTimestamp(undefined), null);
  });

  it("formats deterministic per-locale SSR timestamps with zero CJK leaks in English", () => {
    const instant = new Date("2026-12-15T07:32:00.000Z");

    const en = formatSyncTimestampForSsr(instant, "en");
    assert.equal(en.short, "Dec 15, 07:32 UTC");
    assert.equal(en.full, "2026-12-15 07:32 UTC");
    assert.equal(CJK_RE.test(en.short), false);
    assert.equal(CJK_RE.test(en.full), false);

    const zh = formatSyncTimestampForSsr(instant, "zh");
    assert.equal(zh.short, "12-15 15:32 UTC+8");
    assert.equal(zh.full, "2026-12-15 15:32 UTC+8");

    const zhTw = formatSyncTimestampForSsr(instant, "zh-TW");
    assert.equal(zhTw.short, "12-15 15:32 UTC+8");

    const ja = formatSyncTimestampForSsr(instant, "ja");
    assert.equal(ja.short, "12/15 16:32 JST");
    assert.equal(ja.full, "2026/12/15 16:32 JST");
  });

  it("computes auto-DST daily sync cadence across PST winter and PDT summer", () => {
    const winter = new Date("2026-12-15T07:32:00.000Z"); // PST (UTC-8)
    const summer = new Date("2026-07-15T06:32:00.000Z"); // PDT (UTC-7)

    assert.equal(formatDailySyncCadence("en", winter), "Daily 23:30 PT");
    assert.equal(formatDailySyncCadence("en", summer), "Daily 23:30 PT");
    assert.equal(
      formatDailySyncCadence("zh", winter),
      "每日 15:30 更新 (23:30 PT)"
    );
    assert.equal(
      formatDailySyncCadence("zh", summer),
      "每日 14:30 更新 (23:30 PT)"
    );
    assert.equal(
      formatDailySyncCadence("zh-TW", winter),
      "每日 15:30 更新 (23:30 PT)"
    );
    assert.equal(
      formatDailySyncCadence("ja", winter),
      "毎日 16:30 JST 更新 (23:30 PT)"
    );
    assert.equal(
      formatDailySyncCadence("ja", summer),
      "毎日 15:30 JST 更新 (23:30 PT)"
    );
  });

  it("formats relative sync ages accurately and hides ages >= 7 days or far in future", () => {
    const baseIso = "2026-12-15T07:30:00.000Z";
    const baseMs = Date.parse(baseIso);

    assert.equal(formatRelativeSyncAge(baseIso, "en", baseMs + 45_000), "just now");
    assert.equal(formatRelativeSyncAge(baseIso, "zh", baseMs + 45_000), "刚刚");
    assert.equal(formatRelativeSyncAge(baseIso, "zh-TW", baseMs + 45_000), "剛剛");
    assert.equal(formatRelativeSyncAge(baseIso, "ja", baseMs + 45_000), "たった今");

    assert.equal(
      formatRelativeSyncAge(baseIso, "en", baseMs + 25 * 60_000),
      "25m ago"
    );
    assert.equal(
      formatRelativeSyncAge(baseIso, "zh", baseMs + 25 * 60_000),
      "25分钟前"
    );
    assert.equal(
      formatRelativeSyncAge(baseIso, "en", baseMs + 3 * 3_600_000),
      "3h ago"
    );
    assert.equal(
      formatRelativeSyncAge(baseIso, "zh", baseMs + 3 * 3_600_000),
      "3小时前"
    );
    assert.equal(
      formatRelativeSyncAge(baseIso, "ja", baseMs + 2 * 86_400_000),
      "2日前"
    );

    // >= 7 days or > 1 minute in future -> null
    assert.equal(
      formatRelativeSyncAge(baseIso, "en", baseMs + 7 * 86_400_000),
      null
    );
    assert.equal(
      formatRelativeSyncAge(baseIso, "zh", baseMs - 120_000),
      null
    );
  });

  it("builds symmetric 4-locale dictionary labels, display meta, and valid client hydrate script", () => {
    for (const locale of LOCALES) {
      const dict = getDictionary(locale);
      assert.ok(dict.overview.lastUpdatedLabel.length > 0);
      assert.ok(dict.header.dailyScheduleNote.length > 0);

      const headerCopy = buildHeaderIslandCopy(locale);
      assert.equal(headerCopy.dailyScheduleNote, dict.header.dailyScheduleNote);

      const meta = buildSyncDisplayMeta({
        updatedAt: "2026-12-15T07:32:00.000Z",
        fallbackDateKey: "2026-12-15",
        locale,
      });
      assert.equal(meta.iso, "2026-12-15T07:32:00.000Z");
      assert.ok(meta.ssrText.length > 0);
      assert.ok(meta.cadenceLabel.length > 0);
      assert.ok(meta.tooltip.length > 0);

      if (locale === "en") {
        assert.equal(dict.overview.lastUpdatedLabel, "Last updated");
        assert.equal(CJK_RE.test(dict.overview.lastUpdatedLabel), false);
        assert.equal(CJK_RE.test(dict.header.dailyScheduleNote), false);
        assert.equal(CJK_RE.test(meta.ssrText), false);
        assert.equal(CJK_RE.test(meta.cadenceLabel), false);
        assert.equal(CJK_RE.test(meta.tooltip), false);
      }
      if (locale === "zh") {
        assert.equal(dict.overview.lastUpdatedLabel, "最后更新");
      }
    }

    // Fallback gracefully when updatedAt is omitted
    const fallbackMeta = buildSyncDisplayMeta({
      updatedAt: undefined,
      fallbackDateKey: "2026-12-15",
      locale: "zh",
    });
    assert.equal(fallbackMeta.iso, null);
    assert.equal(fallbackMeta.ssrText, "2026-12-15");
    assert.equal(fallbackMeta.cadenceLabel, "每日 15:30 更新 (23:30 PT)");

    // Client hydration inline script must compile cleanly
    assert.doesNotThrow(() => new Function(SYNC_TIME_HYDRATE_SCRIPT));
  });

  it("plumbs daily_stats.updated_at end-to-end across D1 snapshot, SSR repo, hubs, and JSON-LD dateModified", async () => {
    const schemaSql = readFileSync(
      resolve(process.cwd(), "migrations/0001_init.sql"),
      "utf8"
    );
    const metaSql = readFileSync(
      resolve(process.cwd(), "migrations/0002_corpus_meta_and_indexes.sql"),
      "utf8"
    );
    const { db, executor: d1 } = createInMemoryD1Executor();
    db.exec(schemaSql);
    db.exec(metaSql);

    const latestUpdatedAt = "2026-12-15T07:34:12.000Z";
    const archiveUpdatedAt = "2026-12-14T07:31:05.000Z";

    await executeGroupedStatementsInBatches(d1, [
      buildSignalUpsertStatements(makeRecord("2026-12-15", 1)),
      buildSignalUpsertStatements(makeRecord("2026-12-14", 2)),
    ]);
    await d1.batch([
      {
        sql: `INSERT INTO daily_stats (
                date_key, scanned_count, selected_count, estimated_read_minutes,
                summary_note, summary_translations_json, updated_at
              ) VALUES (?1, 320, 1, 4, '今日摘要', '{"en":"Today pulse"}', ?2)`,
        params: ["2026-12-15", latestUpdatedAt],
      },
      {
        sql: `INSERT INTO daily_stats (
                date_key, scanned_count, selected_count, estimated_read_minutes,
                summary_note, summary_translations_json, updated_at
              ) VALUES (?1, 290, 1, 4, '昨日摘要', '{"en":"Yesterday pulse"}', ?2)`,
        params: ["2026-12-14", archiveUpdatedAt],
      },
    ]);
    const hubStmts = buildHubStatsRefreshStatements(latestUpdatedAt);
    await d1.batch(hubStmts);
    await refreshCorpusRuntimeSnapshot(d1, { nowIso: latestUpdatedAt });

    clearSignalsRepoMemoryCache();
    clearBuildSnapshotMemoryCache();

    // 1. D1 snapshot pull -> home / topic hub / source hub payloads
    const snapshot = await pullSnapshotFromD1(d1);
    assert.ok(snapshot);
    assert.equal(snapshot.overview.updatedAt, latestUpdatedAt);

    setInjectedBuildSnapshot(snapshot);
    try {
      const homeZh = getSnapshotHomePayload("zh");
      assert.equal(homeZh.overview.updatedAt, latestUpdatedAt);

      const topicHub = getSnapshotTopicHubPayload("en", "micro-saas");
      assert.ok(topicHub);
      assert.equal(topicHub.overview.updatedAt, latestUpdatedAt);

      const sourceHub = getSnapshotSourceHubPayload("en", "trustmrr");
      assert.ok(sourceHub);
      assert.equal(sourceHub.overview.updatedAt, latestUpdatedAt);

      // JSON-LD emits dateModified matching overview.updatedAt
      const jsonLd = buildRadarJsonLd({
        locale: "en",
        dateKey: homeZh.activeDate,
        isArchiveRoute: false,
        overview: homeZh.overview,
        items: homeZh.items,
      }) as { "@graph": Array<Record<string, unknown>> };
      const collection = jsonLd["@graph"].find(
        (n) => n["@type"] === "CollectionPage"
      );
      assert.ok(collection);
      assert.equal(collection.dateModified, latestUpdatedAt);
    } finally {
      clearBuildSnapshotMemoryCache();
    }

    // 2. Direct D1 SSR archive & overview queries
    const latestOverview = await getLatestDailyOverview("en", { d1 });
    assert.equal(latestOverview.updatedAt, latestUpdatedAt);

    const archiveRes = await resolveDailyArchivePayload("zh", "2026-12-14", {
      d1,
    });
    assert.equal(archiveRes.status, "ok");
    assert.equal(archiveRes.payload.overview.updatedAt, archiveUpdatedAt);

    const boardPayload = await getRadarPayload("en", undefined, false, { d1 });
    assert.equal(boardPayload.overview.updatedAt, latestUpdatedAt);
  });
});
