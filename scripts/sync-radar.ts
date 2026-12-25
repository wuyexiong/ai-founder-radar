import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { config } from "dotenv";
import type { D1Executor, D1StatementSpec } from "../src/db/d1";
import { resolveCliD1Executor } from "../src/db/d1-cli";
import {
  distillRawItem,
  distillSignalDossier,
  generateDailyEditorialSummary,
  translateExistingSignalRow,
} from "../src/lib/ai-distiller";
import {
  SYNC_OUTCOME_PATH,
  type SyncOutcomeFile,
} from "../src/lib/build-snapshot";
import { fetchOfflineDossierEvidence } from "../src/lib/collectors/dossier-context";
import {
  fetchAppStoreTopGrossing,
  fetchGitHubTrending,
  fetchMicronsListings,
  fetchSkoolPaidCommunities,
  fetchTrustMrr,
} from "../src/lib/collectors/extra-sources";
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
  canonicalizeUrl,
  extractAppStoreTrackId,
  MILESTONE_ELIGIBLE_PLATFORMS,
  resolveCandidatesWithHistory,
  type HistoricalSignalMatch,
} from "../src/lib/collectors/url-canonical";
import {
  buildHubStatsRefreshStatements,
  buildSignalUpsertStatements,
  executeGroupedStatementsInBatches,
  refreshCorpusRuntimeSnapshot,
  upsertSignalDossiersInBatches,
} from "../src/lib/d1-write-helpers";
import { LOCALES } from "../src/i18n/config";
import {
  expandEdgePurgeUrls,
  purgeCloudflareZoneUrls,
} from "../src/lib/edge-cache";
import { sendOpsAlert } from "../src/lib/ops-alert";
import {
  buildSourceBreakdown,
  recordSyncRunAndCheckHealth,
  type SyncRunMode,
} from "../src/lib/sync-health";
import {
  matchCanonicalTopics,
  type TopicMatchCandidate,
  type TopicSlug,
} from "../src/lib/seo-taxonomy";
import {
  buildIncrementalSyncPlan,
  computeMergedScannedCount,
  evaluateScheduleGate,
  getShanghaiDateKey,
  interleaveCandidateStreams,
  MIN_HEALTHY_DAILY_SIGNALS,
} from "../src/lib/sync-schedule";
import { buildSignalSeoSlug } from "../src/lib/utils";
import { syncCompletedWeeklyRevenueReports } from "../src/lib/weekly-report-sync";
import type {
  MetricType,
  RadarDataset,
  SignalCategory,
  SignalDossierRecord,
  SignalItem,
  SignalTranslations,
  SourcePlatform,
  SummaryTranslations,
} from "../src/types/signal";

// Node --use-env-proxy 需在进程启动前存在 HTTPS_PROXY 环境变量才会初始化代理连接池
if (
  process.platform === "darwin" &&
  !process.env.HTTPS_PROXY &&
  !process.env._INDIE_RADAR_PROXY_READY
) {
  try {
    const scutilOut = execFileSync("scutil", ["--proxy"], { encoding: "utf8" });
    const enabled = scutilOut.match(/HTTPEnable\s*:\s*1/);
    const host = scutilOut.match(/HTTPProxy\s*:\s*([^\s]+)/)?.[1];
    const port = scutilOut.match(/HTTPPort\s*:\s*(\d+)/)?.[1];
    if (enabled && host && port) {
      const proxyUrl = `http://${host}:${port}`;
      const child = spawnSync(
        process.execPath,
        process.execArgv.concat(process.argv.slice(1)),
        {
          stdio: "inherit",
          env: {
            ...process.env,
            HTTP_PROXY: proxyUrl,
            HTTPS_PROXY: proxyUrl,
            NO_PROXY: "127.0.0.1,localhost",
            _INDIE_RADAR_PROXY_READY: "1",
          },
        }
      );
      process.exit(child.status ?? 0);
    }
  } catch {
    // ignore and proceed directly
  }
}

config({ path: ".env.local" });

interface D1SignalRow {
  id: string;
  date_key: string;
  title_zh: string;
  title_orig: string;
  category: string;
  what_it_is: string;
  business_signal: string;
  indie_takeaway: string;
  metrics_badge: string;
  metric_type: string;
  tags_json: string;
  topics_json: string;
  seo_slug: string;
  translations_json: string;
  score: number;
  is_top_pick: number;
  source_platform: string;
  source_sublabel: string;
  source_url: string;
  published_at: string;
  created_at: string;
}

interface D1DailyStatRow {
  date_key: string;
  scanned_count: number;
  selected_count: number;
  estimated_read_minutes: number;
  summary_note: string;
  summary_translations_json: string;
  updated_at: string;
  us_night_checked_at: string | null;
  static_deployed_at: string | null;
}

function redactUrlCredentials(raw: string): string {
  try {
    const u = new URL(raw);
    if (u.username || u.password) {
      u.username = "***";
      u.password = "";
    }
    return u.toString();
  } catch {
    return raw.replace(/\/\/[^/@]+@/, "//***@");
  }
}

function formatSafeError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/(postgres(?:ql)?:\/\/)([^@\s]+)@/gi, "$1***@");
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapD1RowToSignalItem(row: D1SignalRow): SignalItem {
  return {
    id: row.id,
    slug: row.seo_slug || undefined,
    dateKey: row.date_key,
    title: row.title_zh,
    titleZh: row.title_zh,
    titleOrig: row.title_orig,
    category: row.category as SignalCategory,
    whatItIs: row.what_it_is,
    businessSignal: row.business_signal,
    indieTakeaway: row.indie_takeaway,
    metricsBadge: row.metrics_badge,
    metricType: row.metric_type as MetricType,
    tags: parseJsonSafe<string[]>(row.tags_json, []),
    translations: parseJsonSafe<SignalTranslations>(row.translations_json, {}),
    score: Number(row.score),
    isTopPick: Number(row.is_top_pick) !== 0,
    sourcePlatform: row.source_platform as SourcePlatform,
    sourceSublabel: row.source_sublabel,
    sourceUrl: row.source_url,
    publishedAt: row.published_at,
  };
}

function writeSyncOutcome(outcome: SyncOutcomeFile): void {
  const targetPath = resolve(process.cwd(), SYNC_OUTCOME_PATH);
  mkdirSync(dirname(targetPath), { recursive: true });
  writeFileSync(targetPath, `${JSON.stringify(outcome, null, 2)}\n`, "utf8");
}

async function enrichLocalDatasetFile() {
  const jsonPath = resolve(process.cwd(), "src/data/local-signals.json");
  const dataset = JSON.parse(readFileSync(jsonPath, "utf8")) as RadarDataset;

  const pendingItems = dataset.items.filter((it) => {
    const t = it.translations ?? {};
    return !t.en?.title || !t.ja?.title || !t["zh-TW"]?.title;
  });

  if (pendingItems.length > 0) {
    console.log(
      `📦 正在为本地降级样本 (local-signals.json) 补全 ${pendingItems.length} 条四语种翻译...`
    );
    for (let i = 0; i < dataset.items.length; i++) {
      const item = dataset.items[i]!;
      const t = item.translations ?? {};
      if (t.en?.title && t.ja?.title && t["zh-TW"]?.title) continue;

      const translated = await translateExistingSignalRow(
        {
          titleZh: item.titleZh,
          titleOrig: item.titleOrig,
          whatItIs: item.whatItIs,
          businessSignal: item.businessSignal,
          indieTakeaway: item.indieTakeaway,
          metricsBadge: item.metricsBadge,
          tags: item.tags,
          sourcePlatform: item.sourcePlatform,
          existingTranslations: item.translations,
        },
        i
      );
      if (translated.changed) {
        item.translations = translated.translations;
      }
      console.log(
        `  ${translated.translatedByLlm ? "✓" : "⚠️"} [本地样本 ${i + 1}/${dataset.items.length}] ${item.id} -> ${(item.translations?.en?.title ?? "未完成").slice(0, 40)}`
      );
    }
  }

  for (const ov of dataset.overviews) {
    const st = ov.summaryTranslations ?? {};
    if (!st.en || !st.ja || !st["zh-TW"]) {
      const dayItems = dataset.items
        .filter((it) => it.dateKey === ov.dateKey)
        .map((it) => ({ ...it, title: it.titleZh }) as SignalItem);
      const { summaryTranslations } =
        await generateDailyEditorialSummary(dayItems);
      ov.summaryTranslations = summaryTranslations;
      console.log(`  ✓ [本地样本总评] ${ov.dateKey} 四语种已更新`);
    }
  }

  writeFileSync(jsonPath, `${JSON.stringify(dataset, null, 2)}\n`, "utf8");
}

function computePersistedMetadata(
  candidate: TopicMatchCandidate & {
    id: string;
    metricsBadge?: string | null;
  }
): { topics: TopicSlug[]; seoSlug: string } {
  return {
    topics: matchCanonicalTopics(candidate),
    seoSlug: buildSignalSeoSlug({
      id: candidate.id,
      enTitle: candidate.translations?.en?.title,
      titleOrig: candidate.titleOrig,
      metricsBadge:
        candidate.translations?.en?.metricsBadge ?? candidate.metricsBadge,
    }),
  };
}

async function backfillSignalMetadataAndHubStats(
  d1: D1Executor,
  options?: { fullScan?: boolean; refreshCorpusSnapshot?: boolean }
): Promise<number> {
  const fullScan = Boolean(options?.fullScan);
  const shouldRefreshCorpusSnapshot = options?.refreshCorpusSnapshot ?? true;
  let updatedMetaCount = 0;
  let scannedMetaCount = 0;
  const statementGroups: D1StatementSpec[][] = [];

  if (fullScan) {
    const batchSize = 200;
    for (let offset = 0; ; offset += batchSize) {
      const batchRes = await d1.query<D1SignalRow>(
        `SELECT * FROM signal_items
         ORDER BY date_key DESC, id ASC
         LIMIT ?1 OFFSET ?2`,
        [batchSize, offset]
      );
      const batch = batchRes.results;
      if (batch.length === 0) break;

      for (const row of batch) {
        scannedMetaCount += 1;
        const tags = parseJsonSafe<string[]>(row.tags_json, []);
        const prevTopics = parseJsonSafe<string[]>(row.topics_json, []);
        const translations = parseJsonSafe<SignalTranslations>(
          row.translations_json,
          {}
        );
        const meta = computePersistedMetadata({
          id: row.id,
          titleZh: row.title_zh,
          titleOrig: row.title_orig,
          whatItIs: row.what_it_is,
          businessSignal: row.business_signal,
          indieTakeaway: row.indie_takeaway,
          metricsBadge: row.metrics_badge,
          tags,
          sourcePlatform: row.source_platform as SourcePlatform,
          sourceSublabel: row.source_sublabel,
          translations,
        });
        const prevTopicsSorted = [...prevTopics].sort().join(",");
        const nextTopicsSorted = [...meta.topics].sort().join(",");
        if (
          row.seo_slug !== meta.seoSlug ||
          prevTopicsSorted !== nextTopicsSorted
        ) {
          statementGroups.push(
            buildSignalUpsertStatements(
              {
                id: row.id,
                dateKey: row.date_key,
                titleZh: row.title_zh,
                titleOrig: row.title_orig,
                category: row.category,
                whatItIs: row.what_it_is,
                businessSignal: row.business_signal,
                indieTakeaway: row.indie_takeaway,
                metricsBadge: row.metrics_badge,
                metricType: row.metric_type,
                tags,
                topics: meta.topics,
                seoSlug: meta.seoSlug,
                translations,
                score: Number(row.score),
                isTopPick: Number(row.is_top_pick) !== 0,
                sourcePlatform: row.source_platform,
                sourceSublabel: row.source_sublabel,
                sourceUrl: row.source_url,
                publishedAt: row.published_at,
                createdAt: row.created_at,
              },
              "id"
            )
          );
          updatedMetaCount += 1;
        }
      }

      if (batch.length < batchSize) break;
    }
  } else {
    const missingRes = await d1.query<D1SignalRow>(
      `SELECT * FROM signal_items WHERE seo_slug = '' LIMIT 200`
    );
    for (const row of missingRes.results) {
      scannedMetaCount += 1;
      const tags = parseJsonSafe<string[]>(row.tags_json, []);
      const translations = parseJsonSafe<SignalTranslations>(
        row.translations_json,
        {}
      );
      const meta = computePersistedMetadata({
        id: row.id,
        titleZh: row.title_zh,
        titleOrig: row.title_orig,
        whatItIs: row.what_it_is,
        businessSignal: row.business_signal,
        indieTakeaway: row.indie_takeaway,
        metricsBadge: row.metrics_badge,
        tags,
        sourcePlatform: row.source_platform as SourcePlatform,
        sourceSublabel: row.source_sublabel,
        translations,
      });
      statementGroups.push(
        buildSignalUpsertStatements(
          {
            id: row.id,
            dateKey: row.date_key,
            titleZh: row.title_zh,
            titleOrig: row.title_orig,
            category: row.category,
            whatItIs: row.what_it_is,
            businessSignal: row.business_signal,
            indieTakeaway: row.indie_takeaway,
            metricsBadge: row.metrics_badge,
            metricType: row.metric_type,
            tags,
            topics: meta.topics,
            seoSlug: meta.seoSlug,
            translations,
            score: Number(row.score),
            isTopPick: Number(row.is_top_pick) !== 0,
            sourcePlatform: row.source_platform,
            sourceSublabel: row.source_sublabel,
            sourceUrl: row.source_url,
            publishedAt: row.published_at,
            createdAt: row.created_at,
          },
          "id"
        )
      );
      updatedMetaCount += 1;
    }
  }

  if (statementGroups.length > 0) {
    await executeGroupedStatementsInBatches(d1, statementGroups);
  }

  const hubRefreshStmts = buildHubStatsRefreshStatements();
  await d1.batch(hubRefreshStmts);
  if (shouldRefreshCorpusSnapshot) {
    await refreshCorpusRuntimeSnapshot(d1);
  }

  console.log(
    `🧭 已完成离线元数据与 Hub 预聚合（检查 ${scannedMetaCount} 行 / 更新 ${updatedMetaCount} 行 topics+seo_slug+FTS5，SQL 原地刷新 hub_stats${shouldRefreshCorpusSnapshot ? " + corpus_meta" : ""}）`
  );

  return updatedMetaCount;
}

async function backfillMissingTranslations(
  d1: D1Executor,
  options?: { recentDays?: number }
): Promise<number> {
  let updatedCount = 0;
  const recentDays = options?.recentDays;
  const cutoffDateKey =
    typeof recentDays === "number" && recentDays > 0
      ? getShanghaiDateKey(
          new Date(Date.now() - recentDays * 24 * 60 * 60 * 1000)
        )
      : null;

  const missingRes = cutoffDateKey
    ? await d1.query<D1SignalRow>(
        `SELECT * FROM signal_items
         WHERE date_key >= ?1
           AND NOT (
             json_type(translations_json, '$.en.title') IS NOT NULL
             AND json_type(translations_json, '$.ja.title') IS NOT NULL
             AND json_type(translations_json, '$."zh-TW".title') IS NOT NULL
           )
         ORDER BY date_key DESC
         LIMIT 200`,
        [cutoffDateKey]
      )
    : await d1.query<D1SignalRow>(
        `SELECT * FROM signal_items
         WHERE NOT (
           json_type(translations_json, '$.en.title') IS NOT NULL
           AND json_type(translations_json, '$.ja.title') IS NOT NULL
           AND json_type(translations_json, '$."zh-TW".title') IS NOT NULL
         )
         ORDER BY date_key DESC
         LIMIT 200`
      );
  const missingRows = missingRes.results;

  if (missingRows.length > 0) {
    console.log(
      `🌐 检测到库内有 ${missingRows.length} 条历史记录缺少完整英/繁/日多语字段，正在自动补全...`
    );
    const updateGroups: D1StatementSpec[][] = [];

    for (let i = 0; i < missingRows.length; i++) {
      const row = missingRows[i]!;
      const tags = parseJsonSafe<string[]>(row.tags_json, []);
      const existingTranslations = parseJsonSafe<SignalTranslations>(
        row.translations_json,
        {}
      );
      const result = await translateExistingSignalRow(
        {
          titleZh: row.title_zh,
          titleOrig: row.title_orig,
          whatItIs: row.what_it_is,
          businessSignal: row.business_signal,
          indieTakeaway: row.indie_takeaway,
          metricsBadge: row.metrics_badge,
          tags,
          sourcePlatform: row.source_platform,
          existingTranslations,
        },
        i
      );

      if (result.changed) {
        const meta = computePersistedMetadata({
          id: row.id,
          titleZh: row.title_zh,
          titleOrig: row.title_orig,
          whatItIs: row.what_it_is,
          businessSignal: row.business_signal,
          indieTakeaway: row.indie_takeaway,
          metricsBadge: row.metrics_badge,
          tags,
          sourcePlatform: row.source_platform as SourcePlatform,
          sourceSublabel: row.source_sublabel,
          translations: result.translations,
        });
        updateGroups.push(
          buildSignalUpsertStatements(
            {
              id: row.id,
              dateKey: row.date_key,
              titleZh: row.title_zh,
              titleOrig: row.title_orig,
              category: row.category,
              whatItIs: row.what_it_is,
              businessSignal: row.business_signal,
              indieTakeaway: row.indie_takeaway,
              metricsBadge: row.metrics_badge,
              metricType: row.metric_type,
              tags,
              topics: meta.topics,
              seoSlug: meta.seoSlug,
              translations: result.translations,
              score: Number(row.score),
              isTopPick: Number(row.is_top_pick) !== 0,
              sourcePlatform: row.source_platform,
              sourceSublabel: row.source_sublabel,
              sourceUrl: row.source_url,
              publishedAt: row.published_at,
              createdAt: row.created_at,
            },
            "id"
          )
        );
        updatedCount += 1;
      }

      if (result.translatedByLlm) {
        console.log(
          `  ✓ [多语补全 ${i + 1}/${missingRows.length}] ${row.title_zh.slice(0, 28)} -> EN: ${(result.translations.en?.title ?? "").slice(0, 36)}`
        );
      } else {
        console.warn(
          `  ⚠️ [多语补全跳过 ${i + 1}/${missingRows.length}] LLM 未返回有效英/日翻译，保留原状态待下次重试: ${row.title_zh.slice(0, 28)}`
        );
      }
    }

    if (updateGroups.length > 0) {
      await executeGroupedStatementsInBatches(d1, updateGroups);
    }
  }

  // 检查近期 daily_stats 是否缺少多语种风向总结
  const statsRes = await d1.query<D1DailyStatRow>(
    `SELECT * FROM daily_stats ORDER BY date_key DESC LIMIT 30`
  );

  for (const stat of statsRes.results) {
    const st = parseJsonSafe<SummaryTranslations>(
      stat.summary_translations_json,
      {}
    );
    if (!st.en || !st.ja || !st["zh-TW"]) {
      const dayRowsRes = await d1.query<D1SignalRow>(
        `SELECT * FROM signal_items WHERE date_key = ?1 ORDER BY score DESC`,
        [stat.date_key]
      );
      const dayItems = dayRowsRes.results.map(mapD1RowToSignalItem);
      if (dayItems.length === 0) continue;

      const { summaryNote, summaryTranslations } =
        await generateDailyEditorialSummary(dayItems);
      const nowIso = new Date().toISOString();

      await d1.run(
        `UPDATE daily_stats
         SET summary_note = ?1,
             summary_translations_json = ?2,
             updated_at = ?3
         WHERE date_key = ?4`,
        [
          stat.summary_note || summaryNote,
          JSON.stringify(summaryTranslations ?? {}),
          nowIso,
          stat.date_key,
        ]
      );
      updatedCount += 1;
      console.log(`  ✓ [总评多语补全] ${stat.date_key} 四语种主编速览已更新`);
    }
  }

  return updatedCount;
}

function acquireOrEmpty<T>(arr: T[]): T[] {
  return Array.isArray(arr) ? arr : [];
}

function parseCliNumberFlag(prefix: string, fallback: number): number {
  const arg = [...process.argv].reverse().find((a) => a.startsWith(prefix));
  if (!arg) return fallback;
  const val = Number(arg.slice(prefix.length));
  return Number.isFinite(val) ? val : fallback;
}

const DEFAULT_CF_ZONE_ID = "9362832a87915c51051ce6d7ac8bc992";

async function purgeBackfilledSignalDetailCaches(
  slugs: readonly string[]
): Promise<void> {
  if (slugs.length === 0) return;
  const siteUrl = (
    process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://radar.aibuildon.com"
  ).replace(/\/$/, "");
  const paths: string[] = [];
  for (const slug of slugs) {
    const encoded = encodeURIComponent(slug);
    for (const loc of LOCALES) {
      paths.push(
        `/${loc}/signal/${encoded}`,
        `/${loc}/signal/${encoded}.md`,
        `/md/${loc}/signal/${encoded}`
      );
    }
  }
  const urls = expandEdgePurgeUrls(siteUrl, paths);
  const zoneId = process.env.CF_ZONE_ID?.trim() || DEFAULT_CF_ZONE_ID;
  const apiToken = process.env.CF_CACHE_PURGE_TOKEN?.trim();
  if (!apiToken) {
    console.log(
      `ℹ️ 未配置 CF_CACHE_PURGE_TOKEN，跳过 ${slugs.length} 条详情页全球 CDN 缓存清理。`
    );
  } else {
    const res = await purgeCloudflareZoneUrls({
      urls,
      zoneId,
      apiToken,
    });
    if (res.ok && res.attempted) {
      console.log(
        `🧹 已清理 ${slugs.length} 条回填详情页的全球 Cloudflare CDN 缓存（${res.purgedCount} 个 URL，${res.batches} 批）！`
      );
    } else if (res.attempted) {
      console.warn(
        `⚠️ 详情页全球边缘缓存清理部分异常（code=${res.errorCode ?? "UNKNOWN"}），不影响 D1 已落库数据。`
      );
    }
  }

  // Also purge local PoP Workers `caches.default` via `/api/revalidate` (3 slugs = 36 subrequests <= 45 cap)
  const revalidateSecret = process.env.REVALIDATE_SECRET?.trim();
  if (revalidateSecret) {
    let purgedEntries = 0;
    const batchSize = 3;
    for (let i = 0; i < slugs.length; i += batchSize) {
      const chunk = slugs.slice(i, i + batchSize);
      try {
        const revRes = await fetch(`${siteUrl}/api/revalidate`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${revalidateSecret}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ signalSlugs: chunk }),
          signal: AbortSignal.timeout(8_000),
        });
        if (revRes.ok) {
          const json = (await revRes.json().catch(() => null)) as {
            edgeCachePurged?: number;
          } | null;
          purgedEntries += Number(json?.edgeCachePurged ?? 0);
        } else {
          await revRes.body?.cancel().catch(() => {});
        }
      } catch {
        // non-blocking best-effort local PoP invalidation
      }
    }
    if (purgedEntries > 0) {
      console.log(
        `♻️ 已同步失效本节点 Workers caches.default 详情缓存（${purgedEntries} 条）！`
      );
    }
  }
}

async function backfillMissingSignalDossiers(
  d1: D1Executor,
  options: { limit?: number; minScore?: number; purgeEdgeCache?: boolean } = {}
): Promise<number> {
  const limit = Math.max(1, Math.min(200, Math.floor(options.limit ?? 30)));
  const minScore = Number.isFinite(options.minScore) ? Number(options.minScore) : 7.5;

  let pendingRows: D1SignalRow[];
  try {
    const res = await d1.query<D1SignalRow>(
      `SELECT s.*
       FROM signal_items s
       LEFT JOIN signal_dossiers d ON d.signal_id = s.id
       WHERE d.signal_id IS NULL
         AND s.score >= ?1
       ORDER BY s.date_key DESC, s.score DESC
       LIMIT ?2`,
      [minScore, limit]
    );
    pendingRows = res.results;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/no such table:\s*signal_dossiers/i.test(msg)) {
      console.warn(
        "⚠️ signal_dossiers 表尚未创建，请先执行 `npx wrangler d1 migrations apply ai-founder-radar-db --remote`（或 --local）。"
      );
      return 0;
    }
    throw err;
  }

  if (pendingRows.length === 0) {
    console.log(
      `✅ 未发现缺失深度研报的历史高分信号（score >= ${minScore}）。`
    );
    return 0;
  }

  console.log(
    `📚 [AI Founder Radar] 开始离线回填 ${pendingRows.length} 条高分信号深度研报（score >= ${minScore}）...`
  );
  const generated: SignalDossierRecord[] = [];
  const writtenSlugs: string[] = [];

  for (let i = 0; i < pendingRows.length; i++) {
    const item = mapD1RowToSignalItem(pendingRows[i]!);
    const meta = item.translations?._meta;
    try {
      const evidence = await fetchOfflineDossierEvidence({
        sourcePlatform: item.sourcePlatform,
        sourceUrl: item.sourceUrl,
        productUrl: meta?.productUrl,
      });
      const { dossier, usedLlm } = await distillSignalDossier({
        item: {
          ...item,
          ...(meta?.productUrl ? { productUrl: meta.productUrl } : {}),
        },
        rawSummary: evidence.contextSnippet || undefined,
        observedTechStack: evidence.observedTechStack,
        crossVerifiedPlatforms: meta?.crossVerifiedPlatforms,
        isMilestoneReentry: meta?.isMilestoneReentry,
        callIndex: i,
      });
      if (!usedLlm) {
        console.warn(
          `  ⚠️ [研报回填 ${i + 1}/${pendingRows.length}] LLM 生成不完整，跳过写入: ${item.id}`
        );
        continue;
      }
      generated.push(dossier);
      writtenSlugs.push(item.slug || item.id);
      const stackTag =
        evidence.observedTechStack.length > 0
          ? ` 🔍[${evidence.observedTechStack.slice(0, 3).join("/")}]`
          : "";
      console.log(
        `  ✓ [研报回填 ${i + 1}/${pendingRows.length}] [${item.score.toFixed(1)}] ${item.titleZh.slice(0, 34)} (${dossier.metrics.profitabilityStatus}, MVP ${dossier.metrics.mvpWeeks}${stackTag})`
      );

      if (generated.length >= 5) {
        await upsertSignalDossiersInBatches(
          d1,
          generated.splice(0, generated.length)
        );
      }
    } catch (err) {
      console.warn(
        `  ⚠️ [研报回填 ${i + 1}/${pendingRows.length}] 单条处理异常已隔离跳过 (${item.id}): ${formatSafeError(err)}`
      );
    }
  }

  if (generated.length > 0) {
    await upsertSignalDossiersInBatches(d1, generated);
  }

  if (writtenSlugs.length > 0) {
    const nowIso = new Date().toISOString();
    await refreshCorpusRuntimeSnapshot(d1, { nowIso }).catch(() => {});
    await d1
      .run(
        `UPDATE daily_stats
         SET updated_at = ?1
         WHERE date_key = (SELECT date_key FROM daily_stats ORDER BY date_key DESC LIMIT 1)`,
        [nowIso]
      )
      .catch(() => {});
  }

  if (options.purgeEdgeCache && writtenSlugs.length > 0) {
    await purgeBackfilledSignalDetailCaches(writtenSlugs);
  }

  return writtenSlugs.length;
}

async function main() {
  const backfillOnly = process.argv.includes("--backfill-only");
  const backfillMetadataOnly = process.argv.includes("--backfill-metadata");
  const backfillDossierOnly = process.argv.includes("--backfill-dossier");
  const refreshMetaOnly = process.argv.includes("--refresh-meta");
  const weeklyReportsOnly = process.argv.includes("--weekly-reports-only");
  const forceWeeklyReports = process.argv.includes("--force-weekly-reports");
  const enrichLocal = process.argv.includes("--enrich-local");
  const useLocal = process.argv.includes("--local");
  const dryRunNoDb = process.argv.includes("--dry-run-no-db");
  const today = getShanghaiDateKey();

  const scheduleGate = evaluateScheduleGate({
    eventName: process.env.GITHUB_EVENT_NAME,
    scheduleCron: process.env.GITHUB_SCHEDULE_CRON,
    syncMode: process.env.SYNC_MODE,
    gateApproved:
      process.env.GITHUB_GATE_APPROVED?.trim().toLowerCase() === "true",
  });

  if (
    !backfillOnly &&
    !backfillMetadataOnly &&
    !backfillDossierOnly &&
    !refreshMetaOnly &&
    !weeklyReportsOnly &&
    !enrichLocal &&
    !scheduleGate.shouldRun
  ) {
    console.log(`⏭️ [AI Founder Radar] ${scheduleGate.reason}`);
    writeSyncOutcome({
      dateKey: today,
      contentChanged: false,
      needsDeploy: false,
      newlyDistilledCount: 0,
      selectedCount: 0,
      updatedAt: null,
      staticDeployedAt: null,
    });
    process.exit(0);
  }

  const skipIfTodaySynced =
    process.argv.includes("--skip-if-synced") ||
    process.env.SKIP_IF_TODAY_SYNCED?.trim().toLowerCase() === "true";

  const d1 = dryRunNoDb
    ? null
    : resolveCliD1Executor({
        remote: useLocal ? false : true,
      });

  if (enrichLocal) {
    await enrichLocalDatasetFile();
  }

  if (refreshMetaOnly) {
    if (!d1) {
      console.log("ℹ️ 未检测到 Cloudflare D1 执行器，跳过元数据快照刷新。");
      process.exit(0);
    }
    const nowIso = new Date().toISOString();
    await d1.batch(buildHubStatsRefreshStatements(nowIso));
    const snap = await refreshCorpusRuntimeSnapshot(d1, { nowIso });
    console.log(
      `✅ 已刷新 D1 hub_stats 与 corpus_meta 快照（corpusSize=${snap.corpusSize}, buckets=${Object.keys(snap.scoreBuckets).length}, dates=${snap.availableDates.length}, sitemapTotal=${snap.sitemapShardSummary.totalCount}）`
    );
    process.exit(0);
  }

  if (weeklyReportsOnly) {
    if (!d1) {
      console.log("ℹ️ 未检测到 Cloudflare D1 执行器，跳过周度真实收入榜同步。");
      process.exit(0);
    }
    console.log(
      `📊 [AI Founder Radar] 开始生成/补全已完结 ISO 周真实收入榜 (force=${forceWeeklyReports})...`
    );
    const weeklyRes = await syncCompletedWeeklyRevenueReports(d1, {
      forceAll: forceWeeklyReports,
      useLlm: true,
    });
    console.log(
      `✅ 周度真实收入榜同步完成（已完结周=${weeklyRes.completedWeeksFound}, 新增=${weeklyRes.generatedWeeks.join(",") || "无"}, 升级=${weeklyRes.upgradedWeeks.join(",") || "无"}, 最新周=${weeklyRes.latestWeekKey ?? "无"}, skippedMissingTable=${weeklyRes.skippedDueToMissingTable}）`
    );
    process.exit(0);
  }

  if (backfillMetadataOnly) {
    if (!d1) {
      console.log("ℹ️ 未检测到 Cloudflare D1 执行器，跳过离线元数据回填。");
      process.exit(0);
    }
    console.log(
      "🧭 [AI Founder Radar] 启动 D1 离线 topics / seo_slug / FTS5 / hub_stats 全量回填（0 LLM / 0 抓取）..."
    );
    await backfillSignalMetadataAndHubStats(d1, { fullScan: true });
    console.log("✅ D1 离线元数据与 Hub 聚合回填全部完成！");
    process.exit(0);
  }

  if (backfillDossierOnly) {
    if (!d1) {
      console.log("ℹ️ 未检测到 Cloudflare D1 执行器，跳过深度研报回填。");
      process.exit(0);
    }
    const limit = parseCliNumberFlag("--limit=", 30);
    const minScore = parseCliNumberFlag("--min-score=", 7.5);
    await backfillMissingSignalDossiers(d1, {
      limit,
      minScore,
      purgeEdgeCache: !useLocal,
    });
    console.log("✅ D1 离线深度研报回填执行完成！");
    process.exit(0);
  }

  if (backfillOnly) {
    if (!d1) {
      console.log("ℹ️ 未检测到 Cloudflare D1 执行器，跳过云端回填。");
      process.exit(0);
    }
    console.log(
      "🌐 [AI Founder Radar] 启动 D1 历史记录四语种（简/繁/英/日）补全..."
    );
    await backfillMissingTranslations(d1);
    await backfillSignalMetadataAndHubStats(d1, { fullScan: true });
    console.log("✅ D1 多语言数据与 Hub 聚合回填全部完成！");
    process.exit(0);
  }

  if (skipIfTodaySynced && d1) {
    try {
      const recentStats = await d1.query<{
        date_key: string;
        selected_count: number;
        updated_at: string | null;
        static_deployed_at: string | null;
        us_night_checked_at: string | null;
      }>(
        `SELECT date_key, selected_count, updated_at, static_deployed_at, us_night_checked_at
         FROM daily_stats
         ORDER BY date_key DESC
         LIMIT 3`
      );
      const existingToday = recentStats.results.find(
        (r) => r.date_key === today
      );
      const previousDateKey = recentStats.results.find(
        (r) => r.date_key !== today
      )?.date_key;

      const count = Number(existingToday?.selected_count ?? 0);
      const updatedAt = existingToday?.updated_at ?? null;
      const staticDeployedAt = existingToday?.static_deployed_at ?? null;
      const usNightCheckedAt = existingToday?.us_night_checked_at ?? null;
      const staticCaughtUp = Boolean(
        staticDeployedAt && updatedAt && staticDeployedAt >= updatedAt
      );
      const primarySatisfied =
        !scheduleGate.isDailyPrimary || Boolean(usNightCheckedAt);

      if (count >= MIN_HEALTHY_DAILY_SIGNALS && primarySatisfied) {
        // Still verify whether any newly completed ISO week needs Weekly Revenue Report synthesis/upgrade
        let newlyGeneratedWeeklyReports: string[] = [];
        try {
          const weeklyRes = await syncCompletedWeeklyRevenueReports(d1, {
            useLlm: true,
          });
          newlyGeneratedWeeklyReports = [
            ...weeklyRes.generatedWeeks,
            ...weeklyRes.upgradedWeeks,
          ];
          if (newlyGeneratedWeeklyReports.length > 0) {
            console.log(
              `📊 [Weekly Revenue Report] 幂等补检自动产出/升级周度真实收入榜: ${newlyGeneratedWeeklyReports.join(", ")}`
            );
          }
        } catch (weeklyErr) {
          console.warn(
            "⚠️ 幂等补检周度真实收入榜跳过:",
            formatSafeError(weeklyErr)
          );
        }

        const hasWeeklyUpdates = newlyGeneratedWeeklyReports.length > 0;
        const needsDeploy = !staticCaughtUp || hasWeeklyUpdates;
        console.log(
          `⏭️ [AI Founder Radar] 幂等锁检测到今日 (${today}) 已在 D1 收录 ${count} 条商业信号（0 抓取 / weeklyUpdated=${newlyGeneratedWeeklyReports.length}，needsDeploy=${needsDeploy}）。`
        );
        writeSyncOutcome({
          dateKey: today,
          previousDateKey,
          contentChanged: hasWeeklyUpdates,
          needsDeploy,
          newlyDistilledCount: 0,
          selectedCount: count,
          updatedAt,
          staticDeployedAt,
          ...(hasWeeklyUpdates ? { newlyGeneratedWeeklyReports } : {}),
        });
        process.exit(0);
      }

      console.log(
        `🔄 [AI Founder Radar] 兜底调度检测到今日 (${today}) 尚未达到健康发刊线（当前 ${count} 条），自动触发补跑...`
      );
    } catch (err) {
      console.warn(
        "⚠️ 检查 D1 今日同步状态失败，继续执行完整同步:",
        formatSafeError(err)
      );
    }
  }

  console.log(
    `🚀 [AI Founder Radar] 开始同步 ${today} 海外商业信号至 Cloudflare D1（简/繁/英/日四语种）${
      process.env.HTTPS_PROXY
        ? ` (代理: ${redactUrlCredentials(process.env.HTTPS_PROXY)})`
        : ""
    }...`
  );

  const historicalUrls = new Set<string>();
  const recentWindowHistory: HistoricalSignalMatch[] = [];
  const olderAppStoreHistory: HistoricalSignalMatch[] = [];
  const todayExistingByUrl = new Map<string, SignalItem>();
  const todayRawRowById = new Map<string, D1SignalRow>();
  const todayExistingMatches: HistoricalSignalMatch[] = [];
  let existingTodayStat: D1DailyStatRow | undefined;

  if (d1) {
    try {
      const thirtyDaysAgoDateKey = getShanghaiDateKey(
        new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
      );
      const [recentUrlRes, olderAppStoreRes, todayRowsRes, todayStatRow] =
        await Promise.all([
          d1.query<{
            id: string;
            date_key: string;
            source_platform: string;
            source_sublabel: string;
            source_url: string;
            metrics_badge: string;
            score: number;
            product_url: string | null;
          }>(
            `SELECT
               id, date_key, source_platform, source_sublabel, source_url,
               metrics_badge, score,
               json_extract(translations_json, '$._meta.productUrl') AS product_url
             FROM signal_items
             WHERE date_key > ?1
             ORDER BY date_key DESC, score DESC`,
            [thirtyDaysAgoDateKey]
          ),
          // Indexed lookup (`signal_items_platform_date_score_idx`) for >= 30d App Store
          // baselines so sticky non-milestone apps don't consume the 10-slot chart quota
          // and cross-region / renamed-slug >= 30d apps stay deduplicated by Apple track ID.
          d1.query<{
            id: string;
            date_key: string;
            source_platform: string;
            source_sublabel: string;
            source_url: string;
            metrics_badge: string;
            score: number;
          }>(
            `SELECT
               id, date_key, source_platform, source_sublabel, source_url,
               metrics_badge, score
             FROM signal_items
             WHERE source_platform = 'appstore' AND date_key <= ?1
             ORDER BY date_key DESC
             LIMIT 1000`,
            [thirtyDaysAgoDateKey]
          ),
          d1.query<D1SignalRow>(
            `SELECT * FROM signal_items WHERE date_key = ?1`,
            [today]
          ),
          d1.first<D1DailyStatRow>(
            `SELECT * FROM daily_stats WHERE date_key = ?1 LIMIT 1`,
            [today]
          ),
        ]);

      existingTodayStat = todayStatRow ?? undefined;

      for (const row of recentUrlRes.results) {
        if (row.date_key !== today) {
          historicalUrls.add(row.source_url);
          const canon = canonicalizeUrl(row.source_url);
          if (canon) historicalUrls.add(canon);
          // If a recent non-AppStore signal (e.g., PH/HN) linked directly to an App Store app,
          // include its App Store URL so the chart collector avoids re-picking the same App ID.
          if (row.product_url && extractAppStoreTrackId(row.product_url)) {
            historicalUrls.add(row.product_url);
          }
          recentWindowHistory.push({
            id: row.id,
            dateKey: row.date_key,
            sourcePlatform: row.source_platform as SourcePlatform,
            sourceSublabel: row.source_sublabel,
            sourceUrl: row.source_url,
            productUrl: row.product_url,
            metricsBadge: row.metrics_badge,
            score: Number(row.score),
          });
        }
      }

      for (const row of olderAppStoreRes.results) {
        if (row.date_key === today) continue;
        olderAppStoreHistory.push({
          id: row.id,
          dateKey: row.date_key,
          sourcePlatform: row.source_platform as SourcePlatform,
          sourceSublabel: row.source_sublabel,
          sourceUrl: row.source_url,
          productUrl: null,
          metricsBadge: row.metrics_badge,
          score: Number(row.score),
        });
      }

      for (const row of todayRowsRes.results) {
        const mapped = mapD1RowToSignalItem(row);
        todayExistingByUrl.set(row.source_url, mapped);
        todayRawRowById.set(row.id, row);
        todayExistingMatches.push({
          id: row.id,
          dateKey: row.date_key,
          sourcePlatform: row.source_platform as SourcePlatform,
          sourceSublabel: row.source_sublabel,
          sourceUrl: row.source_url,
          productUrl: mapped.translations?._meta?.productUrl ?? null,
          metricsBadge: row.metrics_badge,
          score: Number(row.score),
        });
      }
    } catch (err) {
      console.warn("⚠️ 读取 D1 已存在 URL 缓存时跳过:", formatSafeError(err));
    }
  }

  const syncPlan = buildIncrementalSyncPlan({
    historicalUrls,
    todayRows: Array.from(todayExistingByUrl.values()),
    defaultAppStoreLimit: 10,
  });

  if (syncPlan.isSupplementRun) {
    console.log(
      `🔄 [${syncPlan.useCompactSupplementQuotas ? "美西精简补采模式" : "增量补采模式"}] 今日已收录 ${syncPlan.todayExistingCount} 条信号（自动并入去重池释放抓取配额${
        syncPlan.appStoreLimit === 0
          ? `；今日已有 ${syncPlan.todayAppStoreCount} 条 App Store 记录，跳过静态榜顺延翻页`
          : ""
      }；本轮配额 PH=${syncPlan.quotas.producthunt}, ShowHN=${syncPlan.quotas.showHn}, AskHN=${syncPlan.quotas.askHn}, GH=${syncPlan.quotas.githubTrending + syncPlan.quotas.githubBreakout}, Reddit=${syncPlan.quotas.redditTotal}）。`
    );
  }

  resetScannedCandidatesCount();
  const runStartedAtMs = Date.now();
  const runMode: SyncRunMode =
    syncPlan.isSupplementRun && !skipIfTodaySynced
      ? "supplement"
      : process.env.GITHUB_EVENT_NAME === "schedule" ||
          skipIfTodaySynced ||
          scheduleGate.isDailyPrimary
        ? "primary"
        : "manual";

  const { quotas } = syncPlan;
  const [
    phItems,
    hnItems,
    askHnItems,
    ihItems,
    acqItems,
    micronsItems,
    skoolItems,
    trustItems,
    appStoreItems,
    githubItems,
    redditItems,
  ] = await Promise.all([
    fetchProductHuntFeed(quotas.producthunt, syncPlan.collectorExcludeUrls, {
      topRankWindow: 18,
      prioritizeCommercial: true,
    }),
    fetchHackerNewsShowHN(quotas.showHn, syncPlan.collectorExcludeUrls),
    fetchHackerNewsAskHN(quotas.askHn, syncPlan.collectorExcludeUrls),
    fetchIndieHackers(quotas.indiehackers, syncPlan.collectorExcludeUrls),
    fetchAcquireListings(quotas.acquire, syncPlan.collectorExcludeUrls),
    fetchMicronsListings(quotas.microns, syncPlan.collectorExcludeUrls),
    fetchSkoolPaidCommunities(quotas.skool, syncPlan.collectorExcludeUrls),
    fetchTrustMrr(quotas.trustmrr, syncPlan.collectorExcludeUrls),
    quotas.appstore > 0
      ? fetchAppStoreTopGrossing(
          quotas.appstore,
          syncPlan.collectorExcludeUrls,
          {
            olderHistoricalMatches: olderAppStoreHistory,
            todayDateKey: today,
          }
        )
      : Promise.resolve([]),
    fetchGitHubTrending(
      quotas.githubTrending,
      quotas.githubBreakout,
      syncPlan.collectorExcludeUrls
    ),
    fetchRedditSubreddits(
      DEFAULT_REDDIT_SUBREDDITS,
      quotas.redditPerSub,
      syncPlan.collectorExcludeUrls,
      quotas.redditTotal
    ),
  ]);

  // Order streams by verified user click ROI so high-conviction revenue & buyer pain-point
  // signals (Acquire 3.59x, TrustMRR 2.00x, Reddit/AppStore) always lead round-robin interleaving.
  const rawStreams = [
    acquireOrEmpty(acqItems),
    trustItems,
    micronsItems,
    skoolItems,
    redditItems,
    appStoreItems,
    ihItems,
    askHnItems,
    phItems,
    githubItems,
    hnItems,
  ];
  const totalMatchedCount = rawStreams.reduce((acc, s) => acc + s.length, 0);
  const rawScannedTotal = Math.max(
    getScannedCandidatesCount(),
    totalMatchedCount
  );

  // Attribute items by true sourcePlatform so Reddit's Track-3 HN fallback never masks a dead Reddit collector
  const redditNativeCount = redditItems.filter(
    (item) => item.sourcePlatform === "reddit"
  ).length;
  const redditFallbackHnCount = redditItems.length - redditNativeCount;
  const fetchedCountsByPlatform = {
    producthunt: phItems.length,
    hackernews: hnItems.length + askHnItems.length + redditFallbackHnCount,
    indiehackers: ihItems.length,
    acquire: acquireOrEmpty(acqItems).length,
    microns: micronsItems.length,
    skool: skoolItems.length,
    reddit: redditNativeCount,
    github: githubItems.length,
    trustmrr: trustItems.length,
    appstore: appStoreItems.length,
  } as const;

  console.log(
    `📡 已扫描 ${rawScannedTotal} 条海外一手动态，初筛命中 ${totalMatchedCount} 条 ` +
      `(PH: ${phItems.length}, ShowHN: ${hnItems.length}, AskHN: ${askHnItems.length}, ` +
      `IH: ${ihItems.length}, Acquire: ${acqItems.length}, Microns: ${micronsItems.length}, ` +
      `Skool: ${skoolItems.length}, TrustMRR: ${trustItems.length}, ` +
      `AppStore: ${appStoreItems.length}, GitHub: ${githubItems.length}, Reddit: ${redditNativeCount})`
  );

  const deduped = interleaveCandidateStreams(rawStreams, quotas.interleaveMax);
  const olderHistoricalMatches: HistoricalSignalMatch[] = [
    ...olderAppStoreHistory,
  ];

  if (d1 && deduped.length > 0) {
    type OlderMatchRow = {
      id: string;
      date_key: string;
      source_platform: string;
      source_sublabel: string;
      source_url: string;
      metrics_badge: string;
      score: number;
      product_url: string | null;
    };

    const candidateUrlSet = new Set<string>();
    const milestonePrefixBases = new Set<string>();

    for (const cand of deduped) {
      const rawUrl = cand.url;
      const canonUrl = canonicalizeUrl(rawUrl);
      if (rawUrl && !todayExistingByUrl.has(rawUrl) && !historicalUrls.has(rawUrl)) {
        candidateUrlSet.add(rawUrl);
      }
      if (
        canonUrl &&
        !todayExistingByUrl.has(canonUrl) &&
        !historicalUrls.has(canonUrl)
      ) {
        candidateUrlSet.add(canonUrl);
        candidateUrlSet.add(`${canonUrl}/`);
      }
      if (
        MILESTONE_ELIGIBLE_PLATFORMS.has(cand.sourcePlatform) &&
        canonUrl &&
        !historicalUrls.has(canonUrl)
      ) {
        milestonePrefixBases.add(canonUrl);
      }
    }

    const seenHistoricalIds = new Set<string>(
      olderAppStoreHistory
        .map((m) => m.id)
        .filter((id): id is string => Boolean(id))
    );
    const pushOlderRow = (row: OlderMatchRow) => {
      if (row.date_key === today || seenHistoricalIds.has(row.id)) return;
      seenHistoricalIds.add(row.id);
      olderHistoricalMatches.push({
        id: row.id,
        dateKey: row.date_key,
        sourcePlatform: row.source_platform as SourcePlatform,
        sourceSublabel: row.source_sublabel,
        sourceUrl: row.source_url,
        productUrl: row.product_url,
        metricsBadge: row.metrics_badge,
        score: Number(row.score),
      });
    };

    const uncheckedUrls = Array.from(candidateUrlSet);
    // Chunk IN queries strictly <= 80 bound params to honor D1's <= 100 parameter limit
    const chunkSize = 80;
    for (let offset = 0; offset < uncheckedUrls.length; offset += chunkSize) {
      const slice = uncheckedUrls.slice(offset, offset + chunkSize);
      const placeholders = slice.map((_, idx) => `?${idx + 1}`).join(", ");
      try {
        const olderRes = await d1.query<OlderMatchRow>(
          `SELECT
             id, date_key, source_platform, source_sublabel, source_url,
             metrics_badge, score,
             json_extract(translations_json, '$._meta.productUrl') AS product_url
           FROM signal_items
           WHERE source_url IN (${placeholders})`,
          slice
        );
        for (const row of olderRes.results) {
          pushOlderRow(row);
        }
      } catch (err) {
        console.warn("⚠️ D1 历史 URL 精确查重跳过:", formatSafeError(err));
      }
    }

    // Indexed range lookup (`signal_items_source_url_idx`) for prior `#milestone-*` entries
    // on TrustMRR / Acquire / App Store candidates (<= 40 statements per d1.batch)
    const prefixList = Array.from(milestonePrefixBases);
    const batchChunk = 35;
    for (let offset = 0; offset < prefixList.length; offset += batchChunk) {
      const slice = prefixList.slice(offset, offset + batchChunk);
      try {
        const batchResults = await d1.batch<OlderMatchRow>(
          slice.map((base) => ({
            sql: `SELECT
                    id, date_key, source_platform, source_sublabel, source_url,
                    metrics_badge, score,
                    json_extract(translations_json, '$._meta.productUrl') AS product_url
                  FROM signal_items
                  WHERE source_url >= ?1 AND source_url < ?2
                  ORDER BY date_key DESC
                  LIMIT 3`,
            params: [`${base}#milestone-`, `${base}#milestone-\uffff`],
          }))
        );
        for (const res of batchResults) {
          for (const row of res.results) {
            pushOlderRow(row);
          }
        }
      } catch (err) {
        console.warn("⚠️ D1 历史里程碑索引查重跳过:", formatSafeError(err));
      }
    }
  }

  const candidatePlan = resolveCandidatesWithHistory({
    candidates: deduped,
    todayDateKey: today,
    todayExisting: todayExistingMatches,
    recentWindowHistory,
    olderHistoricalMatches,
  });

  if (
    candidatePlan.stats.crossSourceMergedGroups > 0 ||
    candidatePlan.stats.recentCrossSourceSkipped > 0 ||
    candidatePlan.stats.milestoneReentries > 0
  ) {
    console.log(
      `🔗 [跨源归并与里程碑引擎] 候选 ${candidatePlan.stats.inputCount} -> 批内合并 ${candidatePlan.stats.batchMergedCount}` +
        `（跨源合并组=${candidatePlan.stats.crossSourceMergedGroups}, 近3日跨源防刷屏=${candidatePlan.stats.recentCrossSourceSkipped}, 30天增长里程碑重入榜=${candidatePlan.stats.milestoneReentries}）`
    );
  }

  const newlyDistilled: SignalItem[] = [];
  let llmCallIndex = 0;
  let llmAttempted = 0;
  let llmFailed = 0;

  if (rawScannedTotal === 0) {
    console.error("❌ 所有 8 个上游信源扫描结果均为 0，疑似网络中断或全线上游异常！");
    if (d1) {
      await recordSyncRunAndCheckHealth({
        d1,
        skipOutageAlert: true,
        run: {
          dateKey: today,
          runMode,
          status: "all_sources_empty",
          scannedCount: 0,
          fetchedCount: 0,
          selectedCount: 0,
          llmAttempted: 0,
          llmFailed: 0,
          durationMs: Date.now() - runStartedAtMs,
          sourceBreakdown: buildSourceBreakdown({
            quotas,
            fetchedCounts: fetchedCountsByPlatform,
          }),
        },
      });
    }
    await sendOpsAlert({
      severity: "error",
      source: "github-sync",
      code: "ALL_SOURCES_EMPTY",
      title: "全部 8 个上游信源扫描结果为 0",
      summary: `${today} 同步任务未采集到任何上游候选条目，已中止入库。`,
      dateKey: today,
    });
    process.exit(1);
  }

  for (const skip of candidatePlan.skipped) {
    const label =
      skip.reason === "today_existing"
        ? "复用今日已入库记录"
        : skip.reason === "recent_3d_cross_source"
          ? "近3日跨源同产品已收录，跳过 LLM"
          : skip.reason === "recent_30d_duplicate"
            ? "近30日去重池已存在，跳过 LLM"
            : "历史去重池已存在（未达里程碑跃升），跳过 LLM";
    console.log(
      `  ↺ ${label} (${skip.sourcePlatform}): ${skip.title.slice(0, 38)}`
    );
  }

  const newlyDistilledDossierContexts: Array<{
    item: SignalItem;
    rawSummary: string;
    rawMetric: string;
    crossVerifiedPlatforms: SourcePlatform[];
    isMilestoneReentry: boolean;
  }> = [];

  for (let i = 0; i < candidatePlan.toDistill.length; i++) {
    const entry = candidatePlan.toDistill[i]!;
    const raw = entry.item;

    llmAttempted++;
    const { item, usedLlm } = await distillRawItem(raw, today, llmCallIndex++);
    if (!usedLlm) {
      llmFailed++;
      console.warn(
        `  ⚠️ [${i + 1}/${candidatePlan.toDistill.length}] LLM 提炼失败，拒绝写入未提炼占位数据: ${raw.title.slice(0, 42)}`
      );
      continue;
    }

    if (item.score < 6.3) {
      console.log(
        `  ⊘ [${i + 1}/${candidatePlan.toDistill.length}] 低分玩具/水贴已过滤 (${item.score.toFixed(1)}): ${raw.title.slice(0, 42)}`
      );
      continue;
    }

    if (entry.scoreBoost > 0) {
      item.score = Math.min(10, Number((item.score + entry.scoreBoost).toFixed(1)));
      item.isTopPick = item.score >= 8.5;
    }

    if (entry.crossVerifiedPlatforms.length > 1 || entry.isMilestoneReentry) {
      item.translations = {
        ...(item.translations ?? {}),
        _meta: {
          ...(item.translations?._meta ?? {}),
          ...(entry.crossVerifiedPlatforms.length > 1
            ? { crossVerifiedPlatforms: entry.crossVerifiedPlatforms }
            : {}),
          ...(entry.isMilestoneReentry ? { isMilestoneReentry: true } : {}),
        },
      };
    }

    newlyDistilled.push(item);
    newlyDistilledDossierContexts.push({
      item,
      rawSummary: raw.summary,
      rawMetric: raw.rawMetric,
      crossVerifiedPlatforms: entry.crossVerifiedPlatforms,
      isMilestoneReentry: entry.isMilestoneReentry,
    });
    const badgeTag = entry.isMilestoneReentry
      ? " 📈里程碑"
      : entry.crossVerifiedPlatforms.length > 1
        ? ` 🔗${entry.crossVerifiedPlatforms.length}源交叉验证`
        : "";
    console.log(
      `  ✓ [${i + 1}/${candidatePlan.toDistill.length}] [${item.sourcePlatform} · ${item.score.toFixed(1)}${badgeTag}] ${item.titleZh.slice(0, 36)}`
    );
  }

  if (
    llmAttempted > 0 &&
    llmFailed === llmAttempted &&
    newlyDistilled.length === 0
  ) {
    console.error(
      `❌ 本次共尝试提炼 ${llmAttempted} 条候选信号，全部遭遇 LLM 失败（密钥失效、配额耗尽或接口超时），终止入库以防脏数据！`
    );
    if (d1) {
      await recordSyncRunAndCheckHealth({
        d1,
        run: {
          dateKey: today,
          runMode,
          status: "all_llm_failed",
          scannedCount: rawScannedTotal,
          fetchedCount: totalMatchedCount,
          selectedCount: 0,
          llmAttempted,
          llmFailed,
          durationMs: Date.now() - runStartedAtMs,
          sourceBreakdown: buildSourceBreakdown({
            quotas,
            fetchedCounts: fetchedCountsByPlatform,
          }),
        },
      });
    }
    await sendOpsAlert({
      severity: "error",
      source: "github-sync",
      code: "ALL_LLM_FAILED",
      title: "LLM 提炼全部失败",
      summary: `${today} 共尝试提炼 ${llmAttempted} 条信号但全部失败，请检查 GEMINI_API_KEY / LLM_API_KEY 密钥与配额。`,
      dateKey: today,
      details: { llmAttempted, llmFailed },
    });
    process.exit(1);
  }

  if (!d1) {
    console.log(
      `ℹ️ 当前以无库校验模式运行，本次抓取已完成验证（新增四语种提炼 ${newlyDistilled.length} 条）。`
    );
    writeSyncOutcome({
      dateKey: today,
      contentChanged: newlyDistilled.length > 0,
      needsDeploy: false,
      newlyDistilledCount: newlyDistilled.length,
      selectedCount: newlyDistilled.length,
      updatedAt: null,
      staticDeployedAt: null,
    });
    process.exit(0);
  }

  let todayCrossEnrichedCount = 0;
  const updatedDossierSignalIds = new Set<string>();
  if (candidatePlan.todayEnrichments.length > 0) {
    const enrichGroups: D1StatementSpec[][] = [];
    for (const enr of candidatePlan.todayEnrichments) {
      const existingRow = todayRawRowById.get(enr.signalId);
      if (!existingRow) continue;
      const tags = parseJsonSafe<string[]>(existingRow.tags_json, []);
      const existingTranslations = parseJsonSafe<SignalTranslations>(
        existingRow.translations_json,
        {}
      );
      const prevCross = existingTranslations._meta?.crossVerifiedPlatforms ?? [];
      const mergedCross = Array.from(
        new Set<SourcePlatform>([
          existingRow.source_platform as SourcePlatform,
          ...prevCross,
          enr.addedPlatform,
        ])
      );
      const mergedTranslations: SignalTranslations = {
        ...existingTranslations,
        _meta: {
          ...(existingTranslations._meta ?? {}),
          crossVerifiedPlatforms: mergedCross,
        },
      };
      const meta = computePersistedMetadata({
        id: existingRow.id,
        titleZh: existingRow.title_zh,
        titleOrig: existingRow.title_orig,
        whatItIs: existingRow.what_it_is,
        businessSignal: existingRow.business_signal,
        indieTakeaway: existingRow.indie_takeaway,
        metricsBadge: existingRow.metrics_badge,
        tags,
        sourcePlatform: existingRow.source_platform as SourcePlatform,
        sourceSublabel: enr.nextSourceSublabel,
        translations: mergedTranslations,
      });
      enrichGroups.push(
        buildSignalUpsertStatements(
          {
            id: existingRow.id,
            dateKey: existingRow.date_key,
            titleZh: existingRow.title_zh,
            titleOrig: existingRow.title_orig,
            category: existingRow.category,
            whatItIs: existingRow.what_it_is,
            businessSignal: existingRow.business_signal,
            indieTakeaway: existingRow.indie_takeaway,
            metricsBadge: existingRow.metrics_badge,
            metricType: existingRow.metric_type,
            tags,
            topics: meta.topics,
            seoSlug: existingRow.seo_slug || meta.seoSlug,
            translations: mergedTranslations,
            score: enr.nextScore,
            isTopPick:
              Number(existingRow.is_top_pick) !== 0 || enr.nextScore >= 8.5,
            sourcePlatform: existingRow.source_platform,
            sourceSublabel: enr.nextSourceSublabel,
            sourceUrl: existingRow.source_url,
            publishedAt: existingRow.published_at,
            createdAt: existingRow.created_at,
          },
          "id"
        )
      );
    }
    if (enrichGroups.length > 0) {
      await executeGroupedStatementsInBatches(d1, enrichGroups);
      todayCrossEnrichedCount = enrichGroups.length;
    }
  }

  if (newlyDistilled.length > 0) {
    const upsertGroups = newlyDistilled.map((item) =>
      buildSignalUpsertStatements(
        {
          id: item.id,
          dateKey: item.dateKey,
          titleZh: item.titleZh,
          titleOrig: item.titleOrig,
          category: item.category,
          whatItIs: item.whatItIs,
          businessSignal: item.businessSignal,
          indieTakeaway: item.indieTakeaway,
          metricsBadge: item.metricsBadge,
          metricType: item.metricType,
          tags: item.tags,
          translations: item.translations ?? {},
          score: item.score,
          isTopPick: item.isTopPick,
          sourcePlatform: item.sourcePlatform,
          sourceSublabel: item.sourceSublabel,
          sourceUrl: item.sourceUrl,
          publishedAt: item.publishedAt,
        },
        "source_url"
      )
    );
    await executeGroupedStatementsInBatches(d1, upsertGroups);

    // 离线生成深度商业研报并写入独立宽表 signal_dossiers（单条容错隔离，绝不阻断主发刊）
    const skipDossierSync =
      process.env.SKIP_DOSSIER_SYNC?.trim().toLowerCase() === "true" ||
      process.env.SKIP_DOSSIER_SYNC?.trim() === "1";
    if (!skipDossierSync && newlyDistilledDossierContexts.length > 0) {
      const dossierCandidates = newlyDistilledDossierContexts
        .filter((c) => c.item.score >= 7.5)
        .sort((a, b) => b.item.score - a.item.score)
        .slice(0, 25);
      const generatedDossiers: SignalDossierRecord[] = [];
      for (let i = 0; i < dossierCandidates.length; i++) {
        const ctxItem = dossierCandidates[i]!;
        try {
          const evidence = await fetchOfflineDossierEvidence({
            sourcePlatform: ctxItem.item.sourcePlatform,
            sourceUrl: ctxItem.item.sourceUrl,
            productUrl: ctxItem.item.productUrl,
          });
          const mergedRawSummary = [ctxItem.rawSummary, evidence.contextSnippet]
            .filter(Boolean)
            .join("\n");
          const { dossier, usedLlm } = await distillSignalDossier({
            item: ctxItem.item,
            rawSummary: mergedRawSummary || undefined,
            rawMetric: ctxItem.rawMetric,
            observedTechStack: evidence.observedTechStack,
            crossVerifiedPlatforms: ctxItem.crossVerifiedPlatforms,
            isMilestoneReentry: ctxItem.isMilestoneReentry,
            callIndex: i,
          });
          if (usedLlm) {
            generatedDossiers.push(dossier);
          }
        } catch (err) {
          console.warn(
            `  ⚠️ [深度研报] 生成失败已降级跳过 (${ctxItem.item.id}):`,
            formatSafeError(err)
          );
        }
      }
      if (generatedDossiers.length > 0) {
        const res = await upsertSignalDossiersInBatches(d1, generatedDossiers);
        if (res.skippedMissingTable) {
          console.warn(
            "  ⚠️ signal_dossiers 表尚未迁移，已跳过深度研报写入（主发刊不受影响）。"
          );
        } else {
          for (const d of generatedDossiers) {
            updatedDossierSignalIds.add(d.signalId);
          }
          console.log(
            `  📘 已离线写入 ${res.written} 份四语种深度商业研报至 signal_dossiers。`
          );
        }
      }
    }
  }

  // 增量补全近 7 天缺少多语种字段的记录（全量历史补录通过 --backfill-only 手动触发）
  const backfilledCount = await backfillMissingTranslations(d1, {
    recentDays: 7,
  });

  const todayAllRes = await d1.query<D1SignalRow>(
    `SELECT * FROM signal_items WHERE date_key = ?1 ORDER BY score DESC`,
    [today]
  );
  const todayAllItems = todayAllRes.results.map(mapD1RowToSignalItem);

  if (todayAllItems.length === 0) {
    console.warn(
      `⚠️ 今日 (${today}) 尚无达到精选分数线 (>= 6.3) 的商业信号，跳过 daily_stats 看板更新。`
    );
    await recordSyncRunAndCheckHealth({
      d1,
      run: {
        dateKey: today,
        runMode,
        status: "zero_selected",
        scannedCount: rawScannedTotal,
        fetchedCount: totalMatchedCount,
        selectedCount: 0,
        llmAttempted,
        llmFailed,
        durationMs: Date.now() - runStartedAtMs,
        sourceBreakdown: buildSourceBreakdown({
          quotas,
          fetchedCounts: fetchedCountsByPlatform,
          insertedItems: newlyDistilled,
        }),
      },
    });
    writeSyncOutcome({
      dateKey: today,
      contentChanged: false,
      needsDeploy: false,
      newlyDistilledCount: 0,
      selectedCount: 0,
      updatedAt: null,
      staticDeployedAt: null,
    });
    process.exit(0);
  }

  const existingSummaryTranslations = parseJsonSafe<SummaryTranslations>(
    existingTodayStat?.summary_translations_json,
    {}
  );
  const hasCompleteExistingSummary = Boolean(
    existingTodayStat?.summary_note &&
      existingSummaryTranslations.en &&
      existingSummaryTranslations.ja &&
      existingSummaryTranslations["zh-TW"]
  );

  const { summaryNote, summaryTranslations } =
    newlyDistilled.length === 0 && hasCompleteExistingSummary
      ? {
          summaryNote: existingTodayStat!.summary_note,
          summaryTranslations: existingSummaryTranslations,
        }
      : await generateDailyEditorialSummary(todayAllItems);

  const mergedScannedCount = computeMergedScannedCount({
    previousScannedCount: existingTodayStat?.scanned_count,
    currentScannedCount: rawScannedTotal,
    newlyDistilledCount: newlyDistilled.length,
  });
  const estimatedReadMinutes = Math.max(
    4,
    Math.ceil(todayAllItems.length / 3.5)
  );

  const contentChanged =
    newlyDistilled.length > 0 ||
    todayCrossEnrichedCount > 0 ||
    !existingTodayStat ||
    backfilledCount > 0;
  const nowIso = new Date().toISOString();
  const nextUpdatedAt = contentChanged
    ? nowIso
    : existingTodayStat?.updated_at || nowIso;
  const nextUsNightCheckedAt = scheduleGate.isDailyPrimary
    ? nowIso
    : (existingTodayStat?.us_night_checked_at ?? null);
  const existingStaticDeployedAt =
    existingTodayStat?.static_deployed_at ?? null;

  if (contentChanged) {
    // Corpus snapshot is refreshed once below AFTER daily_stats upsert so latestDateKey includes today
    await backfillSignalMetadataAndHubStats(d1, {
      fullScan: false,
      refreshCorpusSnapshot: false,
    });
  }

  // Orthogonal timestamps:
  // - `updated_at` advances ONLY when actual signal/summary content changes;
  // - `us_night_checked_at` records 23:30 PT primary window completion (kept schema-compatible);
  // - `static_deployed_at` is NEVER touched here (written only by `mark-static-deployed.ts` after `wrangler deploy`).
  await d1.run(
    `INSERT INTO daily_stats (
       date_key, scanned_count, selected_count, estimated_read_minutes,
       summary_note, summary_translations_json, updated_at, us_night_checked_at, static_deployed_at
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
     ON CONFLICT(date_key) DO UPDATE SET
       scanned_count = excluded.scanned_count,
       selected_count = excluded.selected_count,
       estimated_read_minutes = excluded.estimated_read_minutes,
       summary_note = excluded.summary_note,
       summary_translations_json = excluded.summary_translations_json,
       updated_at = excluded.updated_at,
       us_night_checked_at = COALESCE(excluded.us_night_checked_at, daily_stats.us_night_checked_at)`,
    [
      today,
      mergedScannedCount,
      todayAllItems.length,
      estimatedReadMinutes,
      summaryNote,
      JSON.stringify(summaryTranslations ?? {}),
      nextUpdatedAt,
      nextUsNightCheckedAt,
      existingStaticDeployedAt,
    ]
  );

  // Refresh single-row corpus_meta runtime snapshot AFTER daily_stats upsert so latestDateKey & availableDates include today
  if (contentChanged) {
    await refreshCorpusRuntimeSnapshot(d1, { nowIso });
  }

  // Auto-generate any newly completed ISO week's Verified Revenue Report (1 offline LLM call / week)
  let newlyGeneratedWeeklyReports: string[] = [];
  try {
    const weeklyRes = await syncCompletedWeeklyRevenueReports(d1, {
      forceAll: forceWeeklyReports,
      useLlm: true,
    });
    newlyGeneratedWeeklyReports = [
      ...weeklyRes.generatedWeeks,
      ...weeklyRes.upgradedWeeks,
    ];
    if (newlyGeneratedWeeklyReports.length > 0) {
      console.log(
        `📊 [Weekly Revenue Report] 已自动产出/升级周度真实收入榜: ${newlyGeneratedWeeklyReports.join(", ")}`
      );
    }
  } catch (err) {
    console.warn(
      "⚠️ 周度真实收入榜自动同步跳过（不影响主日报发刊）:",
      formatSafeError(err)
    );
  }

  const recentDatesRes = await d1.query<{ date_key: string }>(
    `SELECT date_key FROM daily_stats ORDER BY date_key DESC LIMIT 2`
  );
  const previousDateKey = recentDatesRes.results.find(
    (r) => r.date_key !== today
  )?.date_key;

  const staticCaughtUp = Boolean(
    existingStaticDeployedAt && existingStaticDeployedAt >= nextUpdatedAt
  );
  const needsDeploy =
    contentChanged ||
    !staticCaughtUp ||
    newlyGeneratedWeeklyReports.length > 0;

  const updatedDossierSignalSlugs = Array.from(updatedDossierSignalIds)
    .map((id) => {
      const matched = todayAllItems.find((it) => it.id === id);
      if (!matched) return "";
      return (
        matched.slug ||
        buildSignalSeoSlug({
          id: matched.id,
          enTitle: matched.translations?.en?.title,
          titleOrig: matched.titleOrig,
          metricsBadge:
            matched.translations?.en?.metricsBadge ?? matched.metricsBadge,
        })
      );
    })
    .filter(Boolean);

  writeSyncOutcome({
    dateKey: today,
    previousDateKey,
    contentChanged: contentChanged || newlyGeneratedWeeklyReports.length > 0,
    needsDeploy,
    newlyDistilledCount: newlyDistilled.length,
    selectedCount: todayAllItems.length,
    updatedAt: nextUpdatedAt,
    staticDeployedAt: existingStaticDeployedAt,
    ...(newlyGeneratedWeeklyReports.length > 0
      ? { newlyGeneratedWeeklyReports }
      : {}),
    ...(updatedDossierSignalSlugs.length > 0
      ? { updatedDossierSignalSlugs }
      : {}),
  });

  // Record per-source sync telemetry & alert on >= 2 consecutive active zero-output days
  const healthOutcome = await recordSyncRunAndCheckHealth({
    d1,
    run: {
      dateKey: today,
      runMode,
      status: "ok",
      scannedCount: rawScannedTotal,
      fetchedCount: totalMatchedCount,
      selectedCount: todayAllItems.length,
      llmAttempted,
      llmFailed,
      durationMs: Date.now() - runStartedAtMs,
      sourceBreakdown: buildSourceBreakdown({
        quotas,
        fetchedCounts: fetchedCountsByPlatform,
        insertedItems: newlyDistilled,
      }),
    },
  });

  console.log(
    `✅ 已成功同步至 Cloudflare D1！（今日累计扫描 ${mergedScannedCount} 条、精选 ${todayAllItems.length} 条，本次新增 ${newlyDistilled.length} 条，contentChanged=${contentChanged}，needsDeploy=${needsDeploy}，syncRunsRecorded=${healthOutcome.recorded}，silentOutages=${healthOutcome.outages.length}）`
  );

  process.exit(0);
}

main().catch(async (err) => {
  const safeErr = formatSafeError(err);
  console.error("❌ 同步任务异常:", safeErr);
  await sendOpsAlert({
    severity: "error",
    source: "github-sync",
    code: "SYNC_UNHANDLED_ERROR",
    title: "每日信源同步异常中断",
    summary: safeErr.slice(0, 300),
    dateKey: getShanghaiDateKey(),
  });
  process.exit(1);
});
