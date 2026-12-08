import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { config } from "dotenv";
import postgres from "postgres";
import type { D1Executor, D1StatementSpec } from "../src/db/d1";
import { resolveCliD1Executor } from "../src/db/d1-cli";
import {
  distillRawItem,
  generateDailyEditorialSummary,
  translateExistingSignalRow,
} from "../src/lib/ai-distiller";
import {
  SYNC_OUTCOME_PATH,
  type SyncOutcomeFile,
} from "../src/lib/build-snapshot";
import {
  fetchAppStoreTopGrossing,
  fetchGitHubTrending,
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
  buildHubStatsRefreshStatements,
  buildSignalUpsertStatements,
  executeGroupedStatementsInBatches,
  normalizeSignalWriteMetadata,
  refreshCorpusRuntimeSnapshot,
} from "../src/lib/d1-write-helpers";
import { sendOpsAlert } from "../src/lib/ops-alert";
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
  hasCompletedUsNightSupplement,
  interleaveCandidateStreams,
  MIN_HEALTHY_DAILY_SIGNALS,
} from "../src/lib/sync-schedule";
import { buildSignalSeoSlug } from "../src/lib/utils";
import type {
  MetricType,
  RadarDataset,
  SignalCategory,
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
            NO_PROXY: "127.0.0.1,localhost,.supabase.com,.supabase.co",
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

function normalizePgUrl(rawUrl: string): string {
  const unbracketed = rawUrl
    .trim()
    .replace(/^(postgresql:\/\/[^:]+:)\[([^\]]+)\](@.+)$/, "$1$2$3");
  try {
    const parsed = new URL(unbracketed);
    parsed.searchParams.delete("channel_binding");
    parsed.searchParams.delete("pgbouncer");
    return parsed.toString();
  } catch {
    return unbracketed;
  }
}

function shouldUsePgTls(cleanUrl: string): boolean {
  try {
    const parsed = new URL(cleanUrl);
    if (parsed.searchParams.has("sslmode")) return false;
    const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    return host !== "localhost" && host !== "127.0.0.1" && host !== "::1";
  } catch {
    return false;
  }
}

/**
 * Isolated 7-day canary rollback backup to Supabase PostgreSQL when `DATABASE_URL` is configured.
 * Failures never block or affect Cloudflare D1 primary writes.
 */
async function backupToSupabaseCanary(params: {
  d1: D1Executor;
  dateKey: string;
  newlyDistilled: readonly SignalItem[];
  scannedCount: number;
  selectedCount: number;
  estimatedReadMinutes: number;
  summaryNote: string;
  summaryTranslations: SummaryTranslations;
  updatedAtIso: string;
}): Promise<void> {
  const rawPgUrl = process.env.DATABASE_URL?.trim();
  if (!rawPgUrl || process.env.DISABLE_SUPABASE_BACKUP === "1") {
    return;
  }

  const cleanUrl = normalizePgUrl(rawPgUrl);
  const pgSql = postgres(cleanUrl, {
    max: 1,
    connect_timeout: 8,
    idle_timeout: 5,
    prepare: false,
    ...(shouldUsePgTls(cleanUrl) ? { ssl: "require" as const } : {}),
  });

  try {
    for (const item of params.newlyDistilled) {
      const meta = normalizeSignalWriteMetadata({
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
      });

      await pgSql`
        INSERT INTO signal_items (
          id, date_key, title_zh, title_orig, category, what_it_is, business_signal,
          indie_takeaway, metrics_badge, metric_type, tags, topics, seo_slug,
          translations, score, is_top_pick, source_platform, source_sublabel,
          source_url, published_at
        ) VALUES (
          ${item.id},
          ${item.dateKey},
          ${item.titleZh},
          ${item.titleOrig},
          ${item.category},
          ${item.whatItIs},
          ${item.businessSignal},
          ${item.indieTakeaway},
          ${item.metricsBadge},
          ${item.metricType},
          ${pgSql.json(meta.tags)},
          ${pgSql.json(meta.topics)},
          ${meta.seoSlug},
          ${pgSql.json(meta.translations as unknown as postgres.JSONValue)},
          ${item.score},
          ${item.isTopPick},
          ${item.sourcePlatform},
          ${item.sourceSublabel || ""},
          ${item.sourceUrl},
          ${meta.publishedAtIso}
        )
        ON CONFLICT (source_url) DO UPDATE SET
          title_zh = EXCLUDED.title_zh,
          category = EXCLUDED.category,
          what_it_is = EXCLUDED.what_it_is,
          business_signal = EXCLUDED.business_signal,
          indie_takeaway = EXCLUDED.indie_takeaway,
          metrics_badge = EXCLUDED.metrics_badge,
          metric_type = EXCLUDED.metric_type,
          tags = EXCLUDED.tags,
          topics = EXCLUDED.topics,
          seo_slug = EXCLUDED.seo_slug,
          translations = EXCLUDED.translations,
          score = EXCLUDED.score,
          is_top_pick = EXCLUDED.is_top_pick
      `;
    }

    await pgSql`
      INSERT INTO daily_stats (
        date_key, scanned_count, selected_count, estimated_read_minutes,
        summary_note, summary_translations, updated_at
      ) VALUES (
        ${params.dateKey},
        ${params.scannedCount},
        ${params.selectedCount},
        ${params.estimatedReadMinutes},
        ${params.summaryNote},
        ${pgSql.json(params.summaryTranslations ?? {})},
        ${params.updatedAtIso}
      )
      ON CONFLICT (date_key) DO UPDATE SET
        scanned_count = EXCLUDED.scanned_count,
        selected_count = EXCLUDED.selected_count,
        estimated_read_minutes = EXCLUDED.estimated_read_minutes,
        summary_note = EXCLUDED.summary_note,
        summary_translations = EXCLUDED.summary_translations,
        updated_at = EXCLUDED.updated_at
    `;

    // Also mirror D1 newsletter_subscribers & user_feedback for lossless 7-day rollback safety
    const [subsRes, fbRes] = await Promise.all([
      params.d1.query<{
        id: string;
        email: string;
        locale: string;
        status: string;
        unsubscribe_token: string;
        confirm_token: string | null;
        confirm_sent_at: string | null;
        confirmed_at: string | null;
        signup_ip_hash: string | null;
        last_sent_date: string | null;
        created_at: string;
        updated_at: string;
      }>(`SELECT * FROM newsletter_subscribers`),
      params.d1.query<{
        id: string;
        type: string;
        message: string;
        contact: string | null;
        page_path: string;
        locale: string;
        status: string;
        submitter_ip_hash: string | null;
        created_at: string;
      }>(`SELECT * FROM user_feedback`),
    ]);

    for (const s of subsRes.results) {
      await pgSql`
        INSERT INTO newsletter_subscribers (
          id, email, locale, status, unsubscribe_token, confirm_token,
          confirm_sent_at, confirmed_at, signup_ip_hash, last_sent_date,
          created_at, updated_at
        ) VALUES (
          ${s.id},
          ${s.email},
          ${s.locale},
          ${s.status},
          ${s.unsubscribe_token},
          ${s.confirm_token},
          ${s.confirm_sent_at ? new Date(s.confirm_sent_at) : null},
          ${s.confirmed_at ? new Date(s.confirmed_at) : null},
          ${s.signup_ip_hash},
          ${s.last_sent_date},
          ${new Date(s.created_at)},
          ${new Date(s.updated_at)}
        )
        ON CONFLICT (email) DO UPDATE SET
          locale = EXCLUDED.locale,
          status = CASE
            WHEN newsletter_subscribers.status = 'unsubscribed' OR EXCLUDED.status = 'unsubscribed'
              THEN 'unsubscribed'
            WHEN EXCLUDED.updated_at >= newsletter_subscribers.updated_at
              THEN EXCLUDED.status
            ELSE newsletter_subscribers.status
          END,
          unsubscribe_token = EXCLUDED.unsubscribe_token,
          confirm_token = EXCLUDED.confirm_token,
          confirm_sent_at = COALESCE(EXCLUDED.confirm_sent_at, newsletter_subscribers.confirm_sent_at),
          confirmed_at = COALESCE(EXCLUDED.confirmed_at, newsletter_subscribers.confirmed_at),
          signup_ip_hash = COALESCE(EXCLUDED.signup_ip_hash, newsletter_subscribers.signup_ip_hash),
          last_sent_date = GREATEST(newsletter_subscribers.last_sent_date, EXCLUDED.last_sent_date),
          updated_at = GREATEST(newsletter_subscribers.updated_at, EXCLUDED.updated_at)
      `;
    }

    for (const f of fbRes.results) {
      await pgSql`
        INSERT INTO user_feedback (
          id, type, message, contact, page_path, locale, status, submitter_ip_hash, created_at
        ) VALUES (
          ${f.id},
          ${f.type},
          ${f.message},
          ${f.contact},
          ${f.page_path},
          ${f.locale},
          ${f.status},
          ${f.submitter_ip_hash},
          ${new Date(f.created_at)}
        )
        ON CONFLICT (id) DO UPDATE SET
          status = EXCLUDED.status
      `;
    }

    console.log("🛡️ 已完成 Supabase 7 天灰度容灾备份双写（信号 + 订阅 + 反馈）。");
  } catch (err) {
    console.warn(
      "⚠️ Supabase 灰度备份双写跳过（不影响 Cloudflare D1 主库）:",
      formatSafeError(err)
    );
  } finally {
    await pgSql.end({ timeout: 5 }).catch(() => {});
  }
}

function acquireOrEmpty<T>(arr: T[]): T[] {
  return Array.isArray(arr) ? arr : [];
}

async function main() {
  const backfillOnly = process.argv.includes("--backfill-only");
  const backfillMetadataOnly = process.argv.includes("--backfill-metadata");
  const refreshMetaOnly = process.argv.includes("--refresh-meta");
  const enrichLocal = process.argv.includes("--enrich-local");
  const useLocal = process.argv.includes("--local");
  const dryRunNoDb = process.argv.includes("--dry-run-no-db");
  const today = getShanghaiDateKey();

  const scheduleGate = evaluateScheduleGate({
    eventName: process.env.GITHUB_EVENT_NAME,
    scheduleCron: process.env.GITHUB_SCHEDULE_CRON,
    gateApproved:
      process.env.GITHUB_GATE_APPROVED?.trim().toLowerCase() === "true",
  });

  if (
    !backfillOnly &&
    !backfillMetadataOnly &&
    !refreshMetaOnly &&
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
  const skipIfUsNightSynced =
    process.argv.includes("--skip-if-us-night-synced") ||
    process.env.SKIP_IF_US_NIGHT_SYNCED?.trim().toLowerCase() === "true";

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

  if ((skipIfTodaySynced || skipIfUsNightSynced) && d1) {
    try {
      const recentStats = await d1.query<{
        date_key: string;
        selected_count: number;
        updated_at: string | null;
        us_night_checked_at: string | null;
        static_deployed_at: string | null;
      }>(
        `SELECT date_key, selected_count, updated_at, us_night_checked_at, static_deployed_at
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
      const usNightCheckedAt = existingToday?.us_night_checked_at ?? null;
      const staticDeployedAt = existingToday?.static_deployed_at ?? null;
      const staticCaughtUp = Boolean(
        staticDeployedAt && updatedAt && staticDeployedAt >= updatedAt
      );

      if (skipIfTodaySynced && count >= MIN_HEALTHY_DAILY_SIGNALS) {
        const needsDeploy = !staticCaughtUp;
        console.log(
          `⏭️ [AI Founder Radar] 幂等锁检测到今日 (${today}) 已在 D1 收录 ${count} 条商业信号（0 抓取 / 0 LLM 消耗，needsDeploy=${needsDeploy}）。`
        );
        writeSyncOutcome({
          dateKey: today,
          previousDateKey,
          contentChanged: false,
          needsDeploy,
          newlyDistilledCount: 0,
          selectedCount: count,
          updatedAt,
          staticDeployedAt,
        });
        process.exit(0);
      }

      if (
        skipIfUsNightSynced &&
        hasCompletedUsNightSupplement({
          dateKey: today,
          selectedCount: count,
          updatedAt: usNightCheckedAt,
        })
      ) {
        const needsDeploy = !staticCaughtUp;
        console.log(
          `⏭️ [AI Founder Radar] 美西深夜补采幂等锁检测到今日 (${today}) 已完成补采核验（共 ${count} 条，0 抓取 / 0 LLM 消耗，needsDeploy=${needsDeploy}）。`
        );
        writeSyncOutcome({
          dateKey: today,
          previousDateKey,
          contentChanged: false,
          needsDeploy,
          newlyDistilledCount: 0,
          selectedCount: count,
          updatedAt,
          staticDeployedAt,
        });
        process.exit(0);
      }

      if (skipIfTodaySynced) {
        console.log(
          `🔄 [AI Founder Radar] 兜底调度检测到今日 (${today}) 尚未达到健康发刊线（当前 ${count} 条），自动触发补跑...`
        );
      }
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
  const todayExistingByUrl = new Map<string, SignalItem>();
  let existingTodayStat: D1DailyStatRow | undefined;

  if (d1) {
    try {
      const thirtyDaysAgoDateKey = getShanghaiDateKey(
        new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
      );
      const [recentUrlRes, todayRowsRes, todayStatRow] = await Promise.all([
        d1.query<{ source_url: string; date_key: string }>(
          `SELECT source_url, date_key
           FROM signal_items
           WHERE date_key >= ?1`,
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
        }
      }

      for (const row of todayRowsRes.results) {
        todayExistingByUrl.set(row.source_url, mapD1RowToSignalItem(row));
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

  const { quotas } = syncPlan;
  const [
    phItems,
    hnItems,
    askHnItems,
    ihItems,
    acqItems,
    trustItems,
    appStoreItems,
    githubItems,
    redditItems,
  ] = await Promise.all([
    fetchProductHuntFeed(quotas.producthunt, syncPlan.collectorExcludeUrls),
    fetchHackerNewsShowHN(quotas.showHn, syncPlan.collectorExcludeUrls),
    fetchHackerNewsAskHN(quotas.askHn, syncPlan.collectorExcludeUrls),
    fetchIndieHackers(quotas.indiehackers, syncPlan.collectorExcludeUrls),
    fetchAcquireListings(quotas.acquire, syncPlan.collectorExcludeUrls),
    fetchTrustMrr(quotas.trustmrr, syncPlan.collectorExcludeUrls),
    quotas.appstore > 0
      ? fetchAppStoreTopGrossing(
          quotas.appstore,
          syncPlan.collectorExcludeUrls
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

  const rawStreams = [
    trustItems,
    appStoreItems,
    phItems,
    hnItems,
    askHnItems,
    ihItems,
    acquireOrEmpty(acqItems),
    githubItems,
    redditItems,
  ];
  const totalMatchedCount = rawStreams.reduce((acc, s) => acc + s.length, 0);
  const rawScannedTotal = Math.max(
    getScannedCandidatesCount(),
    totalMatchedCount
  );

  console.log(
    `📡 已扫描 ${rawScannedTotal} 条海外一手动态，初筛命中 ${totalMatchedCount} 条 ` +
      `(PH: ${phItems.length}, ShowHN: ${hnItems.length}, AskHN: ${askHnItems.length}, ` +
      `IH: ${ihItems.length}, Acquire: ${acqItems.length}, TrustMRR: ${trustItems.length}, ` +
      `AppStore: ${appStoreItems.length}, GitHub: ${githubItems.length}, Reddit: ${redditItems.length})`
  );

  const deduped = interleaveCandidateStreams(rawStreams, quotas.interleaveMax);
  if (d1 && deduped.length > 0) {
    const uncheckedUrls = Array.from(
      new Set(
        deduped
          .map((d) => d.url)
          .filter((u) => !todayExistingByUrl.has(u) && !historicalUrls.has(u))
      )
    );
    // Chunk IN queries strictly <= 80 bound params to honor D1's <= 100 parameter limit
    const chunkSize = 80;
    for (let offset = 0; offset < uncheckedUrls.length; offset += chunkSize) {
      const slice = uncheckedUrls.slice(offset, offset + chunkSize);
      const placeholders = slice.map((_, idx) => `?${idx + 1}`).join(", ");
      try {
        const olderRes = await d1.query<{ source_url: string }>(
          `SELECT source_url FROM signal_items WHERE source_url IN (${placeholders})`,
          slice
        );
        for (const row of olderRes.results) {
          historicalUrls.add(row.source_url);
        }
      } catch (err) {
        console.warn("⚠️ D1 历史 URL 精确查重跳过:", formatSafeError(err));
      }
    }
  }

  const newlyDistilled: SignalItem[] = [];
  let llmCallIndex = 0;
  let llmAttempted = 0;
  let llmFailed = 0;

  if (rawScannedTotal === 0) {
    console.error("❌ 所有 8 个上游信源扫描结果均为 0，疑似网络中断或全线上游异常！");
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

  for (let i = 0; i < deduped.length; i++) {
    const raw = deduped[i]!;
    const cachedToday = todayExistingByUrl.get(raw.url);
    if (cachedToday) {
      console.log(
        `  ↺ [${i + 1}/${deduped.length}] 复用今日已入库记录 (${raw.sourcePlatform}): ${cachedToday.titleZh.slice(0, 38)}`
      );
      continue;
    }
    if (historicalUrls.has(raw.url)) {
      console.log(
        `  ↺ [${i + 1}/${deduped.length}] 命中 >90 天历史去重池，跳过 LLM (${raw.sourcePlatform}): ${raw.title.slice(0, 38)}`
      );
      continue;
    }

    llmAttempted++;
    const { item, usedLlm } = await distillRawItem(raw, today, llmCallIndex++);
    if (!usedLlm) {
      llmFailed++;
      console.warn(
        `  ⚠️ [${i + 1}/${deduped.length}] LLM 提炼失败，拒绝写入未提炼占位数据: ${raw.title.slice(0, 42)}`
      );
      continue;
    }

    if (item.score < 6.3) {
      console.log(
        `  ⊘ [${i + 1}/${deduped.length}] 低分玩具/水贴已过滤 (${item.score.toFixed(1)}): ${raw.title.slice(0, 42)}`
      );
      continue;
    }

    newlyDistilled.push(item);
    console.log(
      `  ✓ [${i + 1}/${deduped.length}] [${item.sourcePlatform} · ${item.score.toFixed(1)}] ${item.titleZh.slice(0, 36)}`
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
    newlyDistilled.length > 0 || !existingTodayStat || backfilledCount > 0;
  const nowIso = new Date().toISOString();
  const nextUpdatedAt = contentChanged
    ? nowIso
    : existingTodayStat?.updated_at || nowIso;
  const isUsNightWindow = Boolean(
    scheduleGate.isUsNightSupplement || skipIfUsNightSynced
  );
  const nextUsNightCheckedAt = isUsNightWindow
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
  // - `us_night_checked_at` advances whenever 23:23 PT supplement completes (even if 0 new items);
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

  const recentDatesRes = await d1.query<{ date_key: string }>(
    `SELECT date_key FROM daily_stats ORDER BY date_key DESC LIMIT 2`
  );
  const previousDateKey = recentDatesRes.results.find(
    (r) => r.date_key !== today
  )?.date_key;

  const staticCaughtUp = Boolean(
    existingStaticDeployedAt && existingStaticDeployedAt >= nextUpdatedAt
  );
  const needsDeploy = contentChanged || !staticCaughtUp;

  writeSyncOutcome({
    dateKey: today,
    previousDateKey,
    contentChanged,
    needsDeploy,
    newlyDistilledCount: newlyDistilled.length,
    selectedCount: todayAllItems.length,
    updatedAt: nextUpdatedAt,
    staticDeployedAt: existingStaticDeployedAt,
  });

  console.log(
    `✅ 已成功同步至 Cloudflare D1！（今日累计扫描 ${mergedScannedCount} 条、精选 ${todayAllItems.length} 条，本次新增 ${newlyDistilled.length} 条，contentChanged=${contentChanged}，needsDeploy=${needsDeploy}）`
  );

  if (!useLocal) {
    await backupToSupabaseCanary({
      d1,
      dateKey: today,
      newlyDistilled,
      scannedCount: mergedScannedCount,
      selectedCount: todayAllItems.length,
      estimatedReadMinutes,
      summaryNote,
      summaryTranslations,
      updatedAtIso: nextUpdatedAt,
    });
  }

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
