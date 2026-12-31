import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { config } from "dotenv";
import type { D1Executor } from "../src/db/d1";
import { resolveCliD1Executor } from "../src/db/d1-cli";
import {
  SYNC_OUTCOME_PATH,
  type SyncOutcomeFile,
} from "../src/lib/build-snapshot";
import {
  CORPUS_RUNTIME_SNAPSHOT_KEY,
  parseCorpusRuntimeSnapshot,
} from "../src/lib/corpus-meta";
import {
  type CloudflareZonePurgeResult,
  expandEdgePurgeUrls,
  purgeCloudflareZoneUrls,
} from "../src/lib/edge-cache";
import { sendDailyNewsletterDigests } from "../src/lib/newsletter";
import { sendOpsAlert } from "../src/lib/ops-alert";
import {
  buildEdgeWarmupUrls,
  buildIndexNowUrlList,
  collectDynamicRevalidatePaths,
  collectSignalDetailPurgePaths,
  collectStaticCutoverPurgePaths,
  collectWebDeployStaticPurgePaths,
  warmEdgeCacheUrls,
} from "../src/lib/revalidate";
import { SIGNAL_SITEMAP_SHARD_SIZE } from "../src/lib/sitemaps";
import { SITEMAP_SIGNALS_LIMIT } from "../src/lib/signals-repo";
import { getShanghaiDateKey } from "../src/lib/sync-schedule";
import type {
  MetricType,
  SignalCategory,
  SignalItem,
  SignalTranslations,
  SourcePlatform,
  SummaryTranslations,
} from "../src/types/signal";

config({ path: ".env.local" });

const INDEXNOW_KEY = "8f4c2e91b7d34a60c5e81239fa047b6d";
const DEFAULT_CF_ZONE_ID = "9362832a87915c51051ce6d7ac8bc992";

export interface PostDeployPublishOptions {
  siteUrl?: string;
  zoneId?: string;
  useLocal?: boolean;
  cutoverPurgeStatic?: boolean;
  cutoverOnly?: boolean;
  webOnly?: boolean;
  d1?: D1Executor | null;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof globalThis.fetch;
  sleep?: (ms: number) => Promise<void>;
  logger?: (msg: string) => void;
}

export interface PostDeployPublishSummary {
  mode: "cutover-only" | "web-only" | "full";
  activeDate: string;
  previousDateKey?: string;
  zonePurge: CloudflareZonePurgeResult;
  revalidateAttempted: boolean;
  revalidateOk: boolean;
  indexNowAttempted: boolean;
  digestAttempted: boolean;
  pendingCleanupAttempted: boolean;
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function verifyLiveStaticAndDynamicEdge(
  siteUrl: string,
  dateKey: string,
  fetchFn: typeof globalThis.fetch
): Promise<{ staticHomeOk: boolean; dynamicArchiveOk: boolean }> {
  let staticHomeOk = false;
  let dynamicArchiveOk = false;

  try {
    const [homeRes, archiveRes] = await Promise.all([
      fetchFn(`${siteUrl}/en`, {
        method: "GET",
        signal: AbortSignal.timeout(10_000),
      }),
      fetchFn(`${siteUrl}/en/daily/${dateKey}`, {
        method: "GET",
        signal: AbortSignal.timeout(10_000),
      }),
    ]);

    if (homeRes.ok) {
      const html = await homeRes.text();
      staticHomeOk = html.includes(`data-active-date="${dateKey}"`);
    } else {
      await homeRes.body?.cancel().catch(() => {});
    }
    if (archiveRes.ok) {
      const html = await archiveRes.text();
      dynamicArchiveOk = html.includes(`data-active-date="${dateKey}"`);
    } else {
      await archiveRes.body?.cancel().catch(() => {});
    }
  } catch {
    // ignore transient verification probe errors
  }

  return { staticHomeOk, dynamicArchiveOk };
}

async function pingIndexNow(
  siteUrl: string,
  dateKey: string,
  items: readonly SignalItem[],
  fetchFn: typeof globalThis.fetch,
  logger: (msg: string) => void,
  weeklyReportKeys?: readonly string[],
  extraSignalSlugs?: readonly string[]
): Promise<boolean> {
  try {
    const host = new URL(siteUrl).hostname;
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host.endsWith(".workers.dev") ||
      host.endsWith(".vercel.app")
    ) {
      return false;
    }

    const urlList = buildIndexNowUrlList({
      siteUrl,
      dateKey,
      items,
      weeklyReportKeys,
      extraSignalSlugs,
    });
    const res = await fetchFn("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        host,
        key: INDEXNOW_KEY,
        keyLocation: `${siteUrl}/${INDEXNOW_KEY}.txt`,
        urlList,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    await res.body?.cancel().catch(() => {});
    if (res.ok || res.status === 202) {
      logger(
        `🔍 已通过 IndexNow 自动向 Bing 等搜索引擎推送 ${urlList.length} 条最新多语种 URL！`
      );
    }
    return true;
  } catch {
    // IndexNow failure never blocks post-publish
    return true;
  }
}

export async function runPostDeployPublish(
  options: PostDeployPublishOptions = {}
): Promise<PostDeployPublishSummary> {
  const env = options.env ?? process.env;
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const sleepFn =
    options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const logger = options.logger ?? ((msg: string) => console.log(msg));

  const siteUrl = (
    options.siteUrl?.trim() ||
    env.NEXT_PUBLIC_SITE_URL?.trim() ||
    "https://radar.aibuildon.com"
  ).replace(/\/$/, "");
  const useLocal = options.useLocal ?? process.argv.includes("--local");
  const webOnly = options.webOnly ?? process.argv.includes("--web-only");
  const cutoverPurgeStatic =
    options.cutoverPurgeStatic ?? process.argv.includes("--cutover-purge-static");
  const cutoverOnly =
    options.cutoverOnly ?? process.argv.includes("--cutover-only");

  const zoneId =
    options.zoneId?.trim() || env.CF_ZONE_ID?.trim() || DEFAULT_CF_ZONE_ID;

  // Optional one-time cutover Zone Purge for 4 SSG homepages + 80 Hub bare URLs
  if (cutoverPurgeStatic) {
    const cutoverPaths = collectStaticCutoverPurgePaths();
    const cutoverUrls = expandEdgePurgeUrls(siteUrl, cutoverPaths);
    const out = await purgeCloudflareZoneUrls({
      zoneId,
      urls: cutoverUrls,
      env,
      fetchImpl: fetchFn,
    });
    logger(
      `🧹 切流一次性静态热页/Hub 缓存清理结果: attempted=${out.attempted}, ok=${out.ok}, purged=${out.purgedCount}, batches=${out.batches}`
    );
    if (cutoverOnly) {
      return {
        mode: "cutover-only",
        activeDate: getShanghaiDateKey(),
        zonePurge: out,
        revalidateAttempted: false,
        revalidateOk: false,
        indexNowAttempted: false,
        digestAttempted: false,
        pendingCleanupAttempted: false,
      };
    }
  }

  let outcomeHint: SyncOutcomeFile | null = null;
  const outcomePath = resolve(process.cwd(), SYNC_OUTCOME_PATH);
  if (!webOnly && existsSync(outcomePath)) {
    try {
      outcomeHint = JSON.parse(
        readFileSync(outcomePath, "utf8")
      ) as SyncOutcomeFile;
    } catch {
      outcomeHint = null;
    }
  }

  const d1 =
    options.d1 !== undefined
      ? options.d1
      : resolveCliD1Executor({
          remote: useLocal ? false : Boolean(env.CLOUDFLARE_API_TOKEN) || true,
        });

  // Web-only deployment mode (`deploy-web.yml`):
  // - Strictly purges static hot pages + dynamic daily archive edge caches and local PoP caches.default
  // - ZERO D1 writes (never touches daily_stats or pending subscribers)
  // - ZERO Resend daily digest emails
  // - ZERO IndexNow search-engine ping bursts
  if (webOnly) {
    let recentDateKeys: string[] = [];
    let recentSignalSlugs: string[] = [];
    if (d1) {
      try {
        const res = await d1.query<{ date_key: string }>(
          `SELECT date_key
           FROM daily_stats
           ORDER BY date_key DESC
           LIMIT 2`
        );
        recentDateKeys = res.results
          .map((r) => String(r.date_key ?? "").trim())
          .filter(Boolean);
      } catch {
        // Proceed with static hot-page purge even if D1 read is transiently unavailable
      }
      try {
        const slugRes = await d1.query<{ seo_slug: string }>(
          `SELECT seo_slug
           FROM signal_items
           WHERE score >= 8.0 AND seo_slug != ''
           ORDER BY date_key DESC, score DESC
           LIMIT 25`
        );
        recentSignalSlugs = slugRes.results
          .map((r) => String(r.seo_slug ?? "").trim())
          .filter(Boolean);
      } catch {
        // Non-critical: continue purging static hot pages & daily archives
      }
    }

    const activeDate = recentDateKeys[0] || getShanghaiDateKey();
    const previousDateKey = recentDateKeys.find((d) => d !== activeDate);

    const staticHotPaths = collectWebDeployStaticPurgePaths();
    const dynamicPaths = collectDynamicRevalidatePaths(
      activeDate,
      previousDateKey
    );
    const signalDetailPurgePaths = collectSignalDetailPurgePaths(
      recentSignalSlugs,
      25
    );
    const allPurgeUrls = expandEdgePurgeUrls(siteUrl, [
      ...staticHotPaths,
      ...dynamicPaths,
      ...signalDetailPurgePaths,
    ]);
    const zonePurge = await purgeCloudflareZoneUrls({
      zoneId,
      urls: allPurgeUrls,
      env,
      fetchImpl: fetchFn,
    });
    if (zonePurge.attempted) {
      logger(
        zonePurge.ok
          ? `🌍 [web-only] 已通过 Cloudflare Zone Purge API 刷新静态热页与动态缓存 (${zonePurge.purgedCount} URLs / ${zonePurge.batches} 批)`
          : `⚠️ [web-only] Cloudflare Zone Purge 部分失败 (${zonePurge.errorCode ?? "UNKNOWN"}, purged=${zonePurge.purgedCount}, failedBatches=${zonePurge.failedBatches ?? 0})`
      );
    }

    let revalidateAttempted = false;
    let revalidateOk = false;
    const revalidateSecret = env.REVALIDATE_SECRET?.trim();
    if (revalidateSecret) {
      revalidateAttempted = true;
      try {
        const res = await fetchFn(`${siteUrl}/api/revalidate`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${revalidateSecret}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            dateKey: activeDate,
            previousDateKey,
          }),
          signal: AbortSignal.timeout(20_000),
        });
        if (res.ok) {
          revalidateOk = true;
          const json = (await res.json().catch(() => null)) as {
            edgeCachePurged?: number;
          } | null;
          logger(
            `⚡ [web-only] Worker /api/revalidate 本地动态缓存清理完成 (purged=${json?.edgeCachePurged ?? 0})`
          );
        } else {
          await res.body?.cancel().catch(() => {});
          console.warn(
            `⚠️ [web-only] Worker /api/revalidate 返回 HTTP ${res.status}`
          );
        }
      } catch (err) {
        console.warn(
          `⚠️ [web-only] Worker /api/revalidate 请求异常: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    logger(
      `✅ [web-only] 前端/网关缓存清理完成 (${activeDate}) — 已跳过 IndexNow、Resend 日报与所有 D1 写操作。`
    );

    return {
      mode: "web-only",
      activeDate,
      previousDateKey,
      zonePurge,
      revalidateAttempted,
      revalidateOk,
      indexNowAttempted: false,
      digestAttempted: false,
      pendingCleanupAttempted: false,
    };
  }

  if (!d1) {
    throw new Error("无法解析 Cloudflare D1 执行器");
  }

  const [recentStatsRes, corpusMetaRow] = await Promise.all([
    d1.query<{
      date_key: string;
      summary_note: string;
      summary_translations_json: string;
    }>(
      `SELECT date_key, summary_note, summary_translations_json
       FROM daily_stats
       ORDER BY date_key DESC
       LIMIT 2`
    ),
    d1
      .first<{ payload_json?: string }>(
        `SELECT payload_json
         FROM corpus_meta
         WHERE meta_key = ?1
         LIMIT 1`,
        [CORPUS_RUNTIME_SNAPSHOT_KEY]
      )
      .catch(() => null),
  ]);
  const parsedMeta = parseCorpusRuntimeSnapshot(corpusMetaRow?.payload_json);
  const indexableCount =
    parsedMeta?.sitemapShardSummary.totalCount ??
    Number(
      (
        await d1.first<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt
           FROM signal_items
           WHERE score >= 8.0 AND seo_slug != ''`
        )
      )?.cnt ?? 0
    );

  const activeDate =
    outcomeHint?.dateKey ||
    recentStatsRes.results[0]?.date_key ||
    getShanghaiDateKey();
  const previousDateKey =
    outcomeHint?.previousDateKey ||
    recentStatsRes.results.find((r) => r.date_key !== activeDate)?.date_key;

  const activeStat =
    recentStatsRes.results.find((r) => r.date_key === activeDate) ??
    recentStatsRes.results[0];
  const summaryNote = activeStat?.summary_note ?? "";
  const summaryTranslations = parseJsonSafe<SummaryTranslations>(
    activeStat?.summary_translations_json,
    {}
  );

  const cappedIndexable = Math.min(indexableCount, SITEMAP_SIGNALS_LIMIT);
  const signalShardCount = Math.max(
    1,
    Math.ceil(cappedIndexable / SIGNAL_SITEMAP_SHARD_SIZE)
  );

  const todayRowsRes = await d1.query<{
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
    seo_slug: string;
    translations_json: string;
    score: number;
    is_top_pick: number;
    source_platform: string;
    source_sublabel: string;
    source_url: string;
    published_at: string;
  }>(
    `SELECT
       id, date_key, title_zh, title_orig, category, what_it_is, business_signal,
       indie_takeaway, metrics_badge, metric_type, tags_json, seo_slug,
       translations_json, score, is_top_pick, source_platform, source_sublabel,
       source_url, published_at
     FROM signal_items
     WHERE date_key = ?1
     ORDER BY score DESC`,
    [activeDate]
  );

  const todayAllItems: SignalItem[] = todayRowsRes.results.map((r) => ({
    id: r.id,
    slug: r.seo_slug || undefined,
    dateKey: r.date_key,
    title: r.title_zh,
    titleZh: r.title_zh,
    titleOrig: r.title_orig,
    category: r.category as SignalCategory,
    whatItIs: r.what_it_is,
    businessSignal: r.business_signal,
    indieTakeaway: r.indie_takeaway,
    metricsBadge: r.metrics_badge,
    metricType: r.metric_type as MetricType,
    tags: parseJsonSafe<string[]>(r.tags_json, []),
    translations: parseJsonSafe<SignalTranslations>(r.translations_json, {}),
    score: Number(r.score),
    isTopPick: Number(r.is_top_pick) !== 0,
    sourcePlatform: r.source_platform as SourcePlatform,
    sourceSublabel: r.source_sublabel,
    sourceUrl: r.source_url,
    publishedAt: r.published_at,
  }));

  // 1. Direct Cloudflare Zone Purge for global 300+ PoPs (static hot pages/hubs + dynamic daily/weekly routes + updated dossier details)
  const weeklyReportKeys = outcomeHint?.newlyGeneratedWeeklyReports ?? [];
  const staticHotPaths = collectWebDeployStaticPurgePaths({ signalShardCount });
  const dynamicPaths = collectDynamicRevalidatePaths(
    activeDate,
    previousDateKey,
    { signalShardCount, weeklyReportKeys }
  );
  const updatedDossierSlugs = outcomeHint?.updatedDossierSignalSlugs ?? [];
  // Only purge pre-existing signals whose dossiers were updated in-place; brand-new today signals have no stale 30d cache entries.
  const todayUpdatedSignalPaths = collectSignalDetailPurgePaths(
    updatedDossierSlugs,
    30
  );
  const fullPurgeUrls = expandEdgePurgeUrls(siteUrl, [
    ...staticHotPaths,
    ...dynamicPaths,
    ...todayUpdatedSignalPaths,
  ]);
  const zonePurge = await purgeCloudflareZoneUrls({
    zoneId,
    urls: fullPurgeUrls,
    env,
    fetchImpl: fetchFn,
  });
  if (zonePurge.attempted) {
    logger(
      zonePurge.ok
        ? `🌍 已通过 Cloudflare Zone Purge API 刷新全球静态热页与动态缓存 (${zonePurge.purgedCount} URLs / ${zonePurge.batches} 批)`
        : `⚠️ Cloudflare Zone Purge 部分失败 (${zonePurge.errorCode ?? "UNKNOWN"}, purged=${zonePurge.purgedCount}, failedBatches=${zonePurge.failedBatches ?? 0})`
    );
  }

  // 2. Worker /api/revalidate for local PoP caches.default (strictly <= 45 subrequests)
  let revalidateAttempted = false;
  let revalidateOk = false;
  const revalidateSecret = env.REVALIDATE_SECRET?.trim();
  if (revalidateSecret) {
    revalidateAttempted = true;
    try {
      const res = await fetchFn(`${siteUrl}/api/revalidate`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${revalidateSecret}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          dateKey: activeDate,
          previousDateKey,
          signalShardCount,
          weeklyReportKeys,
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (res.ok) {
        revalidateOk = true;
        const json = (await res.json().catch(() => null)) as {
          edgeCachePurged?: number;
        } | null;
        logger(
          `⚡ Worker /api/revalidate 本地缓存清理完成 (purged=${json?.edgeCachePurged ?? 0})`
        );
      } else {
        await res.body?.cancel().catch(() => {});
        console.warn(`⚠️ Worker /api/revalidate 返回 HTTP ${res.status}`);
      }
    } catch (err) {
      console.warn(
        `⚠️ Worker /api/revalidate 请求异常: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  // 3. Live edge verification + 1 self-healing retry
  const host = (() => {
    try {
      return new URL(siteUrl).hostname;
    } catch {
      return "";
    }
  })();
  const isProdHost =
    Boolean(host) &&
    host !== "localhost" &&
    host !== "127.0.0.1" &&
    !host.endsWith(".workers.dev");

  let indexNowAttempted = false;
  if (isProdHost) {
    await sleepFn(2000);
    let check = await verifyLiveStaticAndDynamicEdge(
      siteUrl,
      activeDate,
      fetchFn
    );
    if ((!check.staticHomeOk || !check.dynamicArchiveOk) && zonePurge.attempted) {
      // Targeted 1-batch retry ONLY for the failed verification routes (prevents 2x 878-URL burst 429s)
      const retryPaths: string[] = [];
      if (!check.staticHomeOk) {
        retryPaths.push("/en", "/zh", "/zh-TW", "/ja");
      }
      if (!check.dynamicArchiveOk) {
        retryPaths.push(
          `/en/daily/${activeDate}`,
          `/zh/daily/${activeDate}`,
          `/zh-TW/daily/${activeDate}`,
          `/ja/daily/${activeDate}`
        );
      }
      await purgeCloudflareZoneUrls({
        zoneId,
        urls: expandEdgePurgeUrls(siteUrl, retryPaths),
        env,
        fetchImpl: fetchFn,
      });
      await sleepFn(2000);
      check = await verifyLiveStaticAndDynamicEdge(
        siteUrl,
        activeDate,
        fetchFn
      );
    }
    logger(
      `🔎 边缘实时核验: /en(data-active-date=${activeDate})=${check.staticHomeOk ? "OK" : "PENDING"}, /en/daily/${activeDate}=${check.dynamicArchiveOk ? "OK" : "PENDING"}`
    );
    if (!check.staticHomeOk || !check.dynamicArchiveOk) {
      await sendOpsAlert(
        {
          severity: "warning",
          source: "github-sync",
          code: "EDGE_CACHE_VERIFY_FAILED",
          title: "部署后边缘缓存核验未完全生效",
          summary: `${siteUrl}/en (${check.staticHomeOk ? "OK" : "PENDING"}) 或 ${siteUrl}/en/daily/${activeDate} (${check.dynamicArchiveOk ? "OK" : "PENDING"}) 暂未返回 data-active-date=${activeDate}，请检查 CF_CACHE_PURGE_TOKEN 权限。`,
          dateKey: activeDate,
          actionUrl: `${siteUrl}/en/daily/${activeDate}`,
        },
        { env, fetchImpl: fetchFn }
      );
    }

    // 4. Warm dynamic routes only (daily/[date], top signals)
    const warmupUrls = buildEdgeWarmupUrls({
      siteUrl,
      dateKey: activeDate,
      signalShardCount,
      items: todayAllItems,
    });
    const warmOut = await warmEdgeCacheUrls({
      urls: warmupUrls,
      concurrency: 2,
      requestTimeoutMs: 12_000,
      totalBudgetMs: 90_000,
      delayBetweenRequestsMs: 120,
      fetchImpl: fetchFn,
      sleep: sleepFn,
    });
    logger(
      `🔥 动态边缘路由预热完成: ${warmOut.succeeded}/${warmOut.attempted} URLs (${warmOut.elapsedMs}ms)`
    );

    // 5. IndexNow push (includes 4 SSG homepages + today archive + touched hubs + newly published weekly reports + top/dossier signals)
    indexNowAttempted = await pingIndexNow(
      siteUrl,
      activeDate,
      todayAllItems,
      fetchFn,
      logger,
      weeklyReportKeys,
      updatedDossierSlugs
    );
  }

  // 6. Idempotent Resend daily digest (strictly gated by last_sent_date != activeDate in D1)
  let latestWeeklyReportKey =
    outcomeHint?.newlyGeneratedWeeklyReports?.[
      outcomeHint.newlyGeneratedWeeklyReports.length - 1
    ] ?? null;
  if (!latestWeeklyReportKey) {
    const activeMs = Date.parse(`${activeDate}T00:00:00Z`);
    if (!Number.isNaN(activeMs) && new Date(activeMs).getUTCDay() === 1) {
      try {
        const latestWeekRow = await d1.first<{ week_key?: string }>(
          `SELECT week_key
           FROM weekly_revenue_reports
           ORDER BY week_key DESC
           LIMIT 1`
        );
        if (latestWeekRow?.week_key) {
          latestWeeklyReportKey = String(latestWeekRow.week_key).trim() || null;
        }
      } catch {
        // tolerate unmigrated weekly_revenue_reports table
      }
    }
  }
  await sendDailyNewsletterDigests({
    d1,
    dateKey: activeDate,
    allItems: todayAllItems,
    summaryNote,
    summaryTranslations,
    latestWeeklyReportKey,
    env,
  });

  // 7. Cleanup expired unconfirmed pending subscribers (>14 days) using UTC ISO-8601 comparison.
  // Preserve `confirm_sent_at IS NULL` early-access waitlist rows until Resend sends them a confirmation link.
  const cutoffIso = new Date(
    Date.now() - 14 * 24 * 60 * 60 * 1000
  ).toISOString();
  await d1.run(
    `DELETE FROM newsletter_subscribers
     WHERE status = 'pending'
       AND confirm_sent_at IS NOT NULL
       AND updated_at < ?1`,
    [cutoffIso]
  );

  logger(`🎉 部署后置发布流水线全部完成 (${activeDate})！`);

  return {
    mode: "full",
    activeDate,
    previousDateKey,
    zonePurge,
    revalidateAttempted,
    revalidateOk,
    indexNowAttempted,
    digestAttempted: true,
    pendingCleanupAttempted: true,
  };
}

const isDirectEntrypoint =
  Boolean(process.argv[1]) &&
  pathToFileURL(resolve(process.argv[1]!)).href === import.meta.url;

if (isDirectEntrypoint) {
  runPostDeployPublish().catch(async (err) => {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("❌ 后置发布异常:", msg);
    await sendOpsAlert({
      severity: "error",
      source: "github-sync",
      code: "POST_PUBLISH_ERROR",
      title: "部署后置发布脚本异常",
      summary: msg.slice(0, 280),
      dateKey: getShanghaiDateKey(),
    });
    process.exit(1);
  });
}
