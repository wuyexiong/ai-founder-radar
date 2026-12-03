import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { config } from "dotenv";
import { and, asc, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { getDb, hasDatabaseConfigured } from "../src/db";
import {
  dailyStats,
  hubStats,
  newsletterSubscribers,
  signalItems,
} from "../src/db/schema";
import {
  distillRawItem,
  generateDailyEditorialSummary,
  translateExistingSignalRow,
} from "../src/lib/ai-distiller";
import { sendDailyNewsletterDigests } from "../src/lib/newsletter";
import { sendOpsAlert } from "../src/lib/ops-alert";
import {
  expandEdgePurgeUrls,
  purgeCloudflareZoneUrls,
} from "../src/lib/edge-cache";
import {
  buildEdgeWarmupUrls,
  buildIndexNowUrlList,
  collectRevalidatePaths,
  collectTouchedHubSlugs,
  type TargetedHubSlugs,
  warmEdgeCacheUrls,
} from "../src/lib/revalidate";
import {
  isValidSourcePlatform,
  isValidTopicSlug,
  matchCanonicalTopics,
  SOURCE_PLATFORMS,
  TOPIC_SLUGS,
  type TopicMatchCandidate,
  type TopicSlug,
} from "../src/lib/seo-taxonomy";
import { buildSignalSeoSlug } from "../src/lib/utils";
import {
  buildIncrementalSyncPlan,
  computeMergedScannedCount,
  evaluateScheduleGate,
  getShanghaiDateKey,
  hasCompletedUsNightSupplement,
  interleaveCandidateStreams,
  MIN_HEALTHY_DAILY_SIGNALS,
} from "../src/lib/sync-schedule";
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
import type {
  MetricType,
  RadarDataset,
  SignalCategory,
  SignalItem,
  SourcePlatform,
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
  return msg.replace(
    /(postgres(?:ql)?:\/\/)([^@\s]+)@/gi,
    "$1***@"
  );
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
      const item = dataset.items[i];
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
  db: NonNullable<ReturnType<typeof getDb>>,
  options?: { fullScan?: boolean }
) {
  const fullScan = Boolean(options?.fullScan);
  let updatedMetaCount = 0;
  let scannedMetaCount = 0;

  // 1. 离线回填 signal_items.topics 与 signal_items.seo_slug（零 LLM 消耗）
  if (fullScan) {
    const batchSize = 200;
    for (let offset = 0; ; offset += batchSize) {
      const batch = await db
        .select()
        .from(signalItems)
        .orderBy(desc(signalItems.dateKey), asc(signalItems.id))
        .limit(batchSize)
        .offset(offset);
      if (batch.length === 0) break;

      for (const row of batch) {
        scannedMetaCount += 1;
        const meta = computePersistedMetadata({
          id: row.id,
          titleZh: row.titleZh,
          titleOrig: row.titleOrig,
          whatItIs: row.whatItIs,
          businessSignal: row.businessSignal,
          indieTakeaway: row.indieTakeaway,
          metricsBadge: row.metricsBadge,
          tags: row.tags ?? [],
          sourcePlatform: row.sourcePlatform as SourcePlatform,
          sourceSublabel: row.sourceSublabel,
          translations: row.translations,
        });
        const prevTopicsSorted = [...(row.topics ?? [])].sort().join(",");
        const nextTopicsSorted = [...meta.topics].sort().join(",");
        if (row.seoSlug !== meta.seoSlug || prevTopicsSorted !== nextTopicsSorted) {
          await db
            .update(signalItems)
            .set({ topics: meta.topics, seoSlug: meta.seoSlug })
            .where(eq(signalItems.id, row.id));
          updatedMetaCount += 1;
        }
      }

      if (batch.length < batchSize) break;
    }
  } else {
    const missingRows = await db
      .select()
      .from(signalItems)
      .where(sql`${signalItems.seoSlug} = ''`)
      .limit(200);
    for (const row of missingRows) {
      scannedMetaCount += 1;
      const meta = computePersistedMetadata({
        id: row.id,
        titleZh: row.titleZh,
        titleOrig: row.titleOrig,
        whatItIs: row.whatItIs,
        businessSignal: row.businessSignal,
        indieTakeaway: row.indieTakeaway,
        metricsBadge: row.metricsBadge,
        tags: row.tags ?? [],
        sourcePlatform: row.sourcePlatform as SourcePlatform,
        sourceSublabel: row.sourceSublabel,
        translations: row.translations,
      });
      await db
        .update(signalItems)
        .set({ topics: meta.topics, seoSlug: meta.seoSlug })
        .where(eq(signalItems.id, row.id));
      updatedMetaCount += 1;
    }
  }

  // 2. 窄列扫描并离线预聚合 hub_stats（至多 20 行专题与信源汇总）
  const narrowRows = await db
    .select({
      dateKey: signalItems.dateKey,
      category: signalItems.category,
      metricType: signalItems.metricType,
      sourcePlatform: signalItems.sourcePlatform,
      topics: signalItems.topics,
    })
    .from(signalItems);

  const topicStats = new Map<
    TopicSlug,
    { count: number; revenueCount: number; lastModifiedDate: string }
  >();
  for (const slug of TOPIC_SLUGS) {
    topicStats.set(slug, { count: 0, revenueCount: 0, lastModifiedDate: "" });
  }

  const sourceStats = new Map<
    SourcePlatform,
    { count: number; revenueCount: number; lastModifiedDate: string }
  >();
  for (const platform of SOURCE_PLATFORMS) {
    sourceStats.set(platform, { count: 0, revenueCount: 0, lastModifiedDate: "" });
  }

  for (const row of narrowRows) {
    const isRevenue =
      row.category === "revenue" || row.metricType === "revenue";

    if (isValidSourcePlatform(row.sourcePlatform)) {
      const s = sourceStats.get(row.sourcePlatform)!;
      s.count += 1;
      if (isRevenue) s.revenueCount += 1;
      if (row.dateKey > s.lastModifiedDate) {
        s.lastModifiedDate = row.dateKey;
      }
    }

    for (const rawTopic of row.topics ?? []) {
      if (!isValidTopicSlug(rawTopic)) continue;
      const t = topicStats.get(rawTopic)!;
      t.count += 1;
      if (isRevenue) t.revenueCount += 1;
      if (row.dateKey > t.lastModifiedDate) {
        t.lastModifiedDate = row.dateKey;
      }
    }
  }

  const now = new Date();
  const hubUpsertRows = [
    ...TOPIC_SLUGS.map((slug) => {
      const stat = topicStats.get(slug)!;
      return {
        hubKey: `topic:${slug}`,
        kind: "topic",
        slug,
        signalCount: stat.count,
        revenueCount: stat.revenueCount,
        lastModifiedDate: stat.lastModifiedDate,
        updatedAt: now,
      };
    }),
    ...SOURCE_PLATFORMS.map((platform) => {
      const stat = sourceStats.get(platform)!;
      return {
        hubKey: `source:${platform}`,
        kind: "source",
        slug: platform,
        signalCount: stat.count,
        revenueCount: stat.revenueCount,
        lastModifiedDate: stat.lastModifiedDate,
        updatedAt: now,
      };
    }),
  ];

  await db
    .insert(hubStats)
    .values(hubUpsertRows)
    .onConflictDoUpdate({
      target: hubStats.hubKey,
      set: {
        kind: sql`excluded.kind`,
        slug: sql`excluded.slug`,
        signalCount: sql`excluded.signal_count`,
        revenueCount: sql`excluded.revenue_count`,
        lastModifiedDate: sql`excluded.last_modified_date`,
        updatedAt: sql`excluded.updated_at`,
      },
    });

  console.log(
    `🧭 已完成离线元数据与 Hub 预聚合（检查 ${scannedMetaCount} 行 / 更新 ${updatedMetaCount} 行 topics+seo_slug，刷新 ${hubUpsertRows.length} 条 hub_stats）`
  );
}

async function backfillMissingTranslations(
  db: NonNullable<ReturnType<typeof getDb>>
) {
  const missingRows = await db
    .select()
    .from(signalItems)
    .where(
      sql`NOT (${signalItems.translations} ? 'en' AND ${signalItems.translations} ? 'ja' AND ${signalItems.translations} ? 'zh-TW')`
    )
    .orderBy(desc(signalItems.dateKey))
    .limit(200);

  if (missingRows.length > 0) {
    console.log(
      `🌐 检测到库内有 ${missingRows.length} 条历史记录缺少完整英/繁/日多语字段，正在自动补全...`
    );
    for (let i = 0; i < missingRows.length; i++) {
      const row = missingRows[i];
      const result = await translateExistingSignalRow(
        {
          titleZh: row.titleZh,
          titleOrig: row.titleOrig,
          whatItIs: row.whatItIs,
          businessSignal: row.businessSignal,
          indieTakeaway: row.indieTakeaway,
          metricsBadge: row.metricsBadge,
          tags: row.tags ?? [],
          sourcePlatform: row.sourcePlatform,
          existingTranslations: row.translations,
        },
        i
      );

      if (result.changed) {
        const meta = computePersistedMetadata({
          id: row.id,
          titleZh: row.titleZh,
          titleOrig: row.titleOrig,
          whatItIs: row.whatItIs,
          businessSignal: row.businessSignal,
          indieTakeaway: row.indieTakeaway,
          metricsBadge: row.metricsBadge,
          tags: row.tags ?? [],
          sourcePlatform: row.sourcePlatform as SourcePlatform,
          sourceSublabel: row.sourceSublabel,
          translations: result.translations,
        });
        await db
          .update(signalItems)
          .set({
            translations: result.translations,
            topics: meta.topics,
            seoSlug: meta.seoSlug,
          })
          .where(eq(signalItems.id, row.id));
      }

      if (result.translatedByLlm) {
        console.log(
          `  ✓ [多语补全 ${i + 1}/${missingRows.length}] ${row.titleZh.slice(0, 28)} -> EN: ${(result.translations.en?.title ?? "").slice(0, 36)}`
        );
      } else {
        console.warn(
          `  ⚠️ [多语补全跳过 ${i + 1}/${missingRows.length}] LLM 未返回有效英/日翻译，保留原状态待下次重试: ${row.titleZh.slice(0, 28)}`
        );
      }
    }
  }

  // 检查 daily_stats 表是否缺少多语种风向总结
  const statsList = await db
    .select()
    .from(dailyStats)
    .orderBy(desc(dailyStats.dateKey))
    .limit(30);

  for (const stat of statsList) {
    const st = stat.summaryTranslations ?? {};
    if (!st.en || !st.ja || !st["zh-TW"]) {
      const dayRows = await db
        .select()
        .from(signalItems)
        .where(eq(signalItems.dateKey, stat.dateKey))
        .orderBy(desc(signalItems.score));

      const dayItems: SignalItem[] = dayRows.map((row) => ({
        id: row.id,
        dateKey: row.dateKey,
        title: row.titleZh,
        titleZh: row.titleZh,
        titleOrig: row.titleOrig,
        category: row.category as SignalCategory,
        whatItIs: row.whatItIs,
        businessSignal: row.businessSignal,
        indieTakeaway: row.indieTakeaway,
        metricsBadge: row.metricsBadge,
        metricType: row.metricType as MetricType,
        tags: row.tags ?? [],
        translations: row.translations,
        score: row.score,
        isTopPick: row.isTopPick,
        sourcePlatform: row.sourcePlatform as SourcePlatform,
        sourceSublabel: row.sourceSublabel,
        sourceUrl: row.sourceUrl,
        publishedAt: row.publishedAt.toISOString(),
      }));

      const { summaryNote, summaryTranslations } =
        await generateDailyEditorialSummary(dayItems);

      await db
        .update(dailyStats)
        .set({
          summaryNote: stat.summaryNote || summaryNote,
          summaryTranslations,
          updatedAt: new Date(),
        })
        .where(eq(dailyStats.dateKey, stat.dateKey));

      console.log(`  ✓ [总评多语补全] ${stat.dateKey} 四语种主编速览已更新`);
    }
  }
}

async function main() {
  const backfillOnly = process.argv.includes("--backfill-only");
  const backfillMetadataOnly = process.argv.includes("--backfill-metadata");
  const enrichLocal = process.argv.includes("--enrich-local");
  const scheduleGate = evaluateScheduleGate({
    eventName: process.env.GITHUB_EVENT_NAME,
    scheduleCron: process.env.GITHUB_SCHEDULE_CRON,
    gateApproved:
      process.env.GITHUB_GATE_APPROVED?.trim().toLowerCase() === "true",
  });

  if (
    !backfillOnly &&
    !backfillMetadataOnly &&
    !enrichLocal &&
    !scheduleGate.shouldRun
  ) {
    console.log(`⏭️ [AI Founder Radar] ${scheduleGate.reason}`);
    process.exit(0);
  }

  const skipIfTodaySynced =
    process.argv.includes("--skip-if-synced") ||
    process.env.SKIP_IF_TODAY_SYNCED?.trim().toLowerCase() === "true";
  const skipIfUsNightSynced =
    process.argv.includes("--skip-if-us-night-synced") ||
    process.env.SKIP_IF_US_NIGHT_SYNCED?.trim().toLowerCase() === "true";
  const today = getShanghaiDateKey();

  const db = hasDatabaseConfigured() ? getDb() : null;

  if (enrichLocal) {
    await enrichLocalDatasetFile();
  }

  if (backfillMetadataOnly) {
    if (!db) {
      console.log("ℹ️ 未配置 DATABASE_URL，跳过离线元数据回填。");
      process.exit(0);
    }
    console.log("🧭 [AI Founder Radar] 启动离线 topics / seo_slug / hub_stats 全量回填（0 LLM / 0 抓取）...");
    await backfillSignalMetadataAndHubStats(db, { fullScan: true });
    console.log("✅ 离线元数据与 Hub 聚合回填全部完成！");
    process.exit(0);
  }

  if (backfillOnly) {
    if (!db) {
      console.log("ℹ️ 未配置 DATABASE_URL，跳过云端回填。");
      process.exit(0);
    }
    console.log("🌐 [AI Founder Radar] 启动云端历史记录四语种（简/繁/英/日）补全...");
    await backfillMissingTranslations(db);
    await backfillSignalMetadataAndHubStats(db, { fullScan: true });
    console.log("✅ 云端多语言数据与 Hub 聚合回填全部完成！");
    process.exit(0);
  }

  if ((skipIfTodaySynced || skipIfUsNightSynced) && db) {
    try {
      const existingDaily = await db
        .select({
          selectedCount: dailyStats.selectedCount,
          updatedAt: dailyStats.updatedAt,
        })
        .from(dailyStats)
        .where(eq(dailyStats.dateKey, today))
        .limit(1);

      const count = existingDaily[0]?.selectedCount ?? 0;
      const updatedAt = existingDaily[0]?.updatedAt ?? null;

      if (skipIfTodaySynced && count >= MIN_HEALTHY_DAILY_SIGNALS) {
        console.log(
          `⏭️ [AI Founder Radar] 幂等锁检测到今日 (${today}) 已成功同步 ${count} 条商业信号，核验并按需补刷线上缓存后直接跳过（0 抓取 / 0 LLM 消耗）。`
        );
        const recentDateRows = await db
          .select({ dateKey: dailyStats.dateKey })
          .from(dailyStats)
          .orderBy(desc(dailyStats.dateKey))
          .limit(2);
        const previousDateKey = recentDateRows.find(
          (r) => r.dateKey !== today
        )?.dateKey;
        await triggerOnDemandRevalidate(today, previousDateKey);
        process.exit(0);
      }

      if (
        skipIfUsNightSynced &&
        hasCompletedUsNightSupplement({
          dateKey: today,
          selectedCount: count,
          updatedAt,
        })
      ) {
        console.log(
          `⏭️ [AI Founder Radar] 美西深夜补采幂等锁检测到今日 (${today}) 已于美西晚间完成补采（共 ${count} 条），0 抓取 / 0 LLM 消耗直接跳过。`
        );
        process.exit(0);
      }

      if (skipIfTodaySynced) {
        console.log(
          `🔄 [AI Founder Radar] 兜底调度检测到今日 (${today}) 尚未完成同步（当前 ${count} 条），自动触发补跑...`
        );
      }
    } catch (err) {
      console.warn(
        "⚠️ 检查今日同步状态失败，继续执行完整同步:",
        formatSafeError(err)
      );
    }
  }

  console.log(
    `🚀 [AI Founder Radar] 开始同步 ${today} 海外商业信号（简/繁/英/日四语种）${
      process.env.HTTPS_PROXY
        ? ` (代理: ${redactUrlCredentials(process.env.HTTPS_PROXY)})`
        : ""
    }...`
  );

  const historicalUrls = new Set<string>();
  const todayExistingByUrl = new Map<string, SignalItem>();
  let existingTodayStat: typeof dailyStats.$inferSelect | undefined;

  if (db) {
    try {
      // 抓取前仅拉取近 90 天轻量 URL 池（节省 Supabase Egress），>90 天历史 URL 在入库前通过 IN 精确索引查重拦截
      const ninetyDaysAgoDateKey = getShanghaiDateKey(
        new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
      );
      const [recentUrlRows, todayRows, todayStatRows] = await Promise.all([
        db
          .select({
            sourceUrl: signalItems.sourceUrl,
            dateKey: signalItems.dateKey,
          })
          .from(signalItems)
          .where(gte(signalItems.dateKey, ninetyDaysAgoDateKey)),
        db
          .select()
          .from(signalItems)
          .where(eq(signalItems.dateKey, today)),
        db
          .select()
          .from(dailyStats)
          .where(eq(dailyStats.dateKey, today))
          .limit(1),
      ]);

      existingTodayStat = todayStatRows[0];

      for (const row of recentUrlRows) {
        if (row.dateKey !== today) {
          historicalUrls.add(row.sourceUrl);
        }
      }

      for (const row of todayRows) {
        todayExistingByUrl.set(row.sourceUrl, {
          id: row.id,
          dateKey: row.dateKey,
          title: row.titleZh,
          titleZh: row.titleZh,
          titleOrig: row.titleOrig,
          category: row.category as SignalCategory,
          whatItIs: row.whatItIs,
          businessSignal: row.businessSignal,
          indieTakeaway: row.indieTakeaway,
          metricsBadge: row.metricsBadge,
          metricType: row.metricType as MetricType,
          tags: row.tags ?? [],
          translations: row.translations,
          score: row.score,
          isTopPick: row.isTopPick,
          sourcePlatform: row.sourcePlatform as SourcePlatform,
          sourceSublabel: row.sourceSublabel,
          sourceUrl: row.sourceUrl,
          publishedAt: row.publishedAt.toISOString(),
        });
      }
    } catch (err) {
      console.warn("⚠️ 读取已存在 URL 缓存时跳过:", formatSafeError(err));
    }
  }

  const syncPlan = buildIncrementalSyncPlan({
    historicalUrls,
    todayRows: Array.from(todayExistingByUrl.values()),
    defaultAppStoreLimit: 12,
  });

  if (syncPlan.isSupplementRun) {
    console.log(
      `🔄 [增量补采模式] 今日已收录 ${syncPlan.todayExistingCount} 条信号（自动并入去重池释放抓取配额${
        syncPlan.appStoreLimit === 0
          ? `；今日已有 ${syncPlan.todayAppStoreCount} 条 App Store 记录，跳过静态榜顺延翻页`
          : ""
      }）。`
    );
  }

  resetScannedCandidatesCount();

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
    fetchProductHuntFeed(15, syncPlan.collectorExcludeUrls),
    fetchHackerNewsShowHN(4, syncPlan.collectorExcludeUrls),
    fetchHackerNewsAskHN(3, syncPlan.collectorExcludeUrls),
    fetchIndieHackers(4, syncPlan.collectorExcludeUrls),
    fetchAcquireListings(4, syncPlan.collectorExcludeUrls),
    fetchTrustMrr(10, syncPlan.collectorExcludeUrls),
    syncPlan.appStoreLimit > 0
      ? fetchAppStoreTopGrossing(
          syncPlan.appStoreLimit,
          syncPlan.collectorExcludeUrls
        )
      : Promise.resolve([]),
    fetchGitHubTrending(10, 4, syncPlan.collectorExcludeUrls),
    fetchRedditSubreddits(
      DEFAULT_REDDIT_SUBREDDITS,
      2,
      syncPlan.collectorExcludeUrls,
      10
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

  // 按各信源内部排序执行轮询交错合并（Round-Robin Interleave），杜绝尾部痛点源被切片误伤
  const deduped = interleaveCandidateStreams(rawStreams, 84);
  if (db && deduped.length > 0) {
    const uncheckedUrls = Array.from(
      new Set(
        deduped
          .map((d) => d.url)
          .filter((u) => !todayExistingByUrl.has(u) && !historicalUrls.has(u))
      )
    );
    if (uncheckedUrls.length > 0) {
      try {
        const olderMatches = await db
          .select({ sourceUrl: signalItems.sourceUrl })
          .from(signalItems)
          .where(inArray(signalItems.sourceUrl, uncheckedUrls));
        for (const row of olderMatches) {
          historicalUrls.add(row.sourceUrl);
        }
      } catch (err) {
        console.warn("⚠️ 历史 URL 精确查重跳过:", formatSafeError(err));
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
    const raw = deduped[i];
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

  if (llmAttempted > 0 && llmFailed === llmAttempted && newlyDistilled.length === 0) {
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

  if (db) {
    const upsertBatchSize = 50;
    for (let offset = 0; offset < newlyDistilled.length; offset += upsertBatchSize) {
      const chunk = newlyDistilled.slice(offset, offset + upsertBatchSize);
      const values = chunk.map((item) => {
        const meta = computePersistedMetadata({
          id: item.id,
          titleZh: item.titleZh,
          titleOrig: item.titleOrig,
          whatItIs: item.whatItIs,
          businessSignal: item.businessSignal,
          indieTakeaway: item.indieTakeaway,
          metricsBadge: item.metricsBadge,
          tags: item.tags,
          sourcePlatform: item.sourcePlatform,
          sourceSublabel: item.sourceSublabel,
          translations: item.translations,
        });
        return {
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
          topics: meta.topics,
          seoSlug: meta.seoSlug,
          translations: item.translations ?? {},
          score: item.score,
          isTopPick: item.isTopPick,
          sourcePlatform: item.sourcePlatform,
          sourceSublabel: item.sourceSublabel,
          sourceUrl: item.sourceUrl,
          publishedAt: new Date(item.publishedAt),
        };
      });

      await db
        .insert(signalItems)
        .values(values)
        .onConflictDoUpdate({
          target: signalItems.sourceUrl,
          set: {
            titleZh: sql`excluded.title_zh`,
            category: sql`excluded.category`,
            whatItIs: sql`excluded.what_it_is`,
            businessSignal: sql`excluded.business_signal`,
            indieTakeaway: sql`excluded.indie_takeaway`,
            metricsBadge: sql`excluded.metrics_badge`,
            metricType: sql`excluded.metric_type`,
            tags: sql`excluded.tags`,
            topics: sql`excluded.topics`,
            seoSlug: sql`excluded.seo_slug`,
            translations: sql`excluded.translations`,
            score: sql`excluded.score`,
            isTopPick: sql`excluded.is_top_pick`,
          },
        });
    }

    // 顺手补全库内早期缺少多语种字段的历史记录
    await backfillMissingTranslations(db);

    const todayAllRows = await db
      .select()
      .from(signalItems)
      .where(eq(signalItems.dateKey, today))
      .orderBy(desc(signalItems.score));

    const todayAllItems: SignalItem[] = todayAllRows.map((row) => ({
      id: row.id,
      dateKey: row.dateKey,
      title: row.titleZh,
      titleZh: row.titleZh,
      titleOrig: row.titleOrig,
      category: row.category as SignalCategory,
      whatItIs: row.whatItIs,
      businessSignal: row.businessSignal,
      indieTakeaway: row.indieTakeaway,
      metricsBadge: row.metricsBadge,
      metricType: row.metricType as MetricType,
      tags: row.tags ?? [],
      translations: row.translations,
      score: row.score,
      isTopPick: row.isTopPick,
      sourcePlatform: row.sourcePlatform as SourcePlatform,
      sourceSublabel: row.sourceSublabel,
      sourceUrl: row.sourceUrl,
      publishedAt: row.publishedAt.toISOString(),
    }));

    if (todayAllItems.length === 0) {
      console.warn(
        `⚠️ 今日 (${today}) 尚无达到精选分数线 (>= 6.3) 的商业信号，跳过 daily_stats 看板更新。`
      );
      process.exit(0);
    }

    const hasCompleteExistingSummary = Boolean(
      existingTodayStat?.summaryNote &&
        existingTodayStat.summaryTranslations?.en &&
        existingTodayStat.summaryTranslations?.ja &&
        existingTodayStat.summaryTranslations?.["zh-TW"]
    );

    const { summaryNote, summaryTranslations } =
      newlyDistilled.length === 0 && hasCompleteExistingSummary
        ? {
            summaryNote: existingTodayStat!.summaryNote,
            summaryTranslations: existingTodayStat!.summaryTranslations!,
          }
        : await generateDailyEditorialSummary(todayAllItems);

    const mergedScannedCount = computeMergedScannedCount({
      previousScannedCount: existingTodayStat?.scannedCount,
      currentScannedCount: rawScannedTotal,
      newlyDistilledCount: newlyDistilled.length,
    });

    await db
      .insert(dailyStats)
      .values({
        dateKey: today,
        scannedCount: mergedScannedCount,
        selectedCount: todayAllItems.length,
        estimatedReadMinutes: Math.max(4, Math.ceil(todayAllItems.length / 3.5)),
        summaryNote,
        summaryTranslations,
      })
      .onConflictDoUpdate({
        target: dailyStats.dateKey,
        set: {
          scannedCount: mergedScannedCount,
          selectedCount: todayAllItems.length,
          estimatedReadMinutes: Math.max(
            4,
            Math.ceil(todayAllItems.length / 3.5)
          ),
          summaryNote,
          summaryTranslations,
          updatedAt: new Date(),
        },
      });

    console.log(
      `✅ 已成功同步至 Supabase PostgreSQL！（今日累计扫描 ${mergedScannedCount} 条、精选 ${todayAllItems.length} 条，本次新增 ${newlyDistilled.length} 条，四语种齐全）`
    );

    const shouldRefreshWebAndSearch =
      newlyDistilled.length > 0 || !existingTodayStat;

    if (shouldRefreshWebAndSearch) {
      await backfillSignalMetadataAndHubStats(db, { fullScan: false });
      const recentDateRows = await db
        .select({ dateKey: dailyStats.dateKey })
        .from(dailyStats)
        .orderBy(desc(dailyStats.dateKey))
        .limit(2);
      const previousDateKey = recentDateRows.find(
        (r) => r.dateKey !== today
      )?.dateKey;

      // 主动触发 Cloudflare Worker /api/revalidate：精准清理受影响的首页、当日/前日归档及命中的专题/信源边缘缓存
      const warmupItems =
        newlyDistilled.length > 0 ? newlyDistilled : todayAllItems;
      const touchedHubs = collectTouchedHubSlugs(warmupItems);
      await triggerOnDemandRevalidate(
        today,
        previousDateKey,
        touchedHubs,
        warmupItems
      );
    } else {
      console.log(
        "ℹ️ 本次补采无新增入库条目，保留现有线上缓存与 IndexNow 状态。"
      );
    }

    // 每日早报邮件推送（配置 RESEND_API_KEY 后自动生效；按 lastSentDate 防重，下午补采不会向已发订阅者重复群发）
    await sendDailyNewsletterDigests({
      db,
      dateKey: today,
      allItems: todayAllItems,
      summaryNote,
      summaryTranslations,
    });

    if (shouldRefreshWebAndSearch) {
      // 自动向 IndexNow (Bing / Yandex / Naver / Seznam) 主动推送今日四语种首页、归档页及命中的常青专题/信源页
      await pingIndexNow(
        today,
        newlyDistilled.length > 0 ? newlyDistilled : todayAllItems
      );
    }

    await cleanupExpiredPendingSubscribers(db);
  } else {
    console.log(
      `ℹ️ 当前未配置 DATABASE_URL，本次抓取已完成验证（新增四语种提炼 ${newlyDistilled.length} 条）。`
    );
  }

  process.exit(0);
}

const INDEXNOW_KEY = "8f4c2e91b7d34a60c5e81239fa047b6d";

async function verifyLiveEdgeDate(
  siteUrl: string,
  dateKey: string
): Promise<boolean> {
  try {
    const res = await fetch(`${siteUrl}/llms.txt`, {
      method: "GET",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return false;
    const text = await res.text();
    return text.includes(`daily/${dateKey}`);
  } catch {
    return false;
  }
}

async function triggerOnDemandRevalidate(
  dateKey: string,
  previousDateKey?: string,
  hubTargets?: TargetedHubSlugs,
  warmupItems: ReadonlyArray<SignalItem> = []
) {
  const siteUrl = (
    process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://radar.aibuildon.com"
  ).replace(/\/$/, "");
  const affectedPaths = collectRevalidatePaths(
    dateKey,
    previousDateKey,
    hubTargets
  );
  const affectedUrls = expandEdgePurgeUrls(siteUrl, affectedPaths);
  let workerZonePurgeSucceeded = false;

  const secret = process.env.REVALIDATE_SECRET?.trim();
  if (!secret) {
    console.log(
      "ℹ️ 未配置 REVALIDATE_SECRET，跳过 Worker /api/revalidate 调用（将按边缘缓存 TTL 自动更新）。"
    );
  } else {
    try {
      const res = await fetch(`${siteUrl}/api/revalidate`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secret}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          dateKey,
          previousDateKey,
          ...(hubTargets?.topics ? { topics: hubTargets.topics } : {}),
          ...(hubTargets?.sources ? { sources: hubTargets.sources } : {}),
        }),
        signal: AbortSignal.timeout(25_000),
      });

      if (res.ok) {
        const json = (await res.json().catch(() => null)) as {
          edgeCachePurged?: number;
          zonePurge?: {
            attempted?: boolean;
            ok?: boolean;
            purgedCount?: number;
            batches?: number;
            failedBatches?: number;
            errorCode?: string;
            errorDetail?: string;
          };
        } | null;
        const zp = json?.zonePurge;
        workerZonePurgeSucceeded = Boolean(zp?.attempted && zp?.ok);
        if (zp?.attempted && !zp?.ok) {
          console.warn(
            `⚠️ Worker /api/revalidate 的 Zone Purge 未完全成功 (error=${zp.errorCode ?? "UNKNOWN"}, purged=${zp.purgedCount ?? 0}, failedBatches=${zp.failedBatches ?? "?"})，将触发 Actions 侧兜底清理！`
          );
        } else {
          console.log(
            `⚡ 已触发线上边缘缓存刷新 (${siteUrl}/api/revalidate；Zone Purge=${zp?.attempted ? `ok(${zp.purgedCount ?? 0} URLs / ${zp.batches ?? 0} 批)` : "skipped"}，localPurged=${json?.edgeCachePurged ?? 0})！`
          );
        }
      } else {
        console.warn(
          `⚠️ 主动缓存刷新返回 HTTP ${res.status}，将尝试 Actions 侧 Zone Purge 兜底。`
        );
      }
    } catch (err) {
      console.warn(
        "⚠️ 主动缓存刷新请求失败（将尝试 Actions 侧 Zone Purge 兜底）:",
        formatSafeError(err)
      );
    }
  }

  // 若 Worker 未执行 Zone Purge 或执行失败，则由 GitHub Actions 侧直接调用 Cloudflare Zone Purge API 兜底
  if (!workerZonePurgeSucceeded) {
    const purgeOut = await purgeCloudflareZoneUrls({ urls: affectedUrls });
    if (purgeOut.attempted) {
      if (purgeOut.ok) {
        console.log(
          `🌍 已通过 Actions 侧 Cloudflare Zone Purge API 刷新全球边缘节点缓存（${purgeOut.purgedCount} 条 URL / ${purgeOut.batches} 批）！`
        );
      } else {
        console.warn(
          `⚠️ Actions 侧 Cloudflare Zone Purge API 未完全成功 (${purgeOut.errorCode ?? "UNKNOWN"}, purged=${purgeOut.purgedCount}, failedBatches=${purgeOut.failedBatches ?? "?"})`
        );
      }
    }
  }

  // 等待 Cloudflare 全球边缘清除生效（典型 1~2s），再核验 /llms.txt 是否已展示今日归档，异常时自动对核心路径重试 1 次
  await new Promise((r) => setTimeout(r, 2500));
  let edgeLive = await verifyLiveEdgeDate(siteUrl, dateKey);
  if (!edgeLive) {
    console.warn(
      `⚠️ 边缘缓存核验发现 ${siteUrl}/llms.txt 尚未呈现 daily/${dateKey}，正在对核心首页与索引路径执行 1 次自愈重刷...`
    );
    const corePaths = collectRevalidatePaths(dateKey, previousDateKey);
    const coreUrls = expandEdgePurgeUrls(siteUrl, corePaths);
    const retryOut = await purgeCloudflareZoneUrls({ urls: coreUrls });
    if (retryOut.attempted) {
      console.log(
        `🔄 核心路径 Zone Purge 重试结果: ok=${retryOut.ok}, purged=${retryOut.purgedCount}, batches=${retryOut.batches}${retryOut.errorCode ? `, error=${retryOut.errorCode}` : ""}`
      );
    }
    await new Promise((r) => setTimeout(r, 2500));
    edgeLive = await verifyLiveEdgeDate(siteUrl, dateKey);
  }
  console.log(
    edgeLive
      ? `✅ 边缘缓存实测核验通过：${siteUrl}/llms.txt 已实时生效 daily/${dateKey}！`
      : `⚠️ 边缘缓存实测核验仍未在当前节点看到 daily/${dateKey}（可能处于全球传播尾声或需检查 CF_CACHE_PURGE_TOKEN 权限）。`
  );
  if (!edgeLive) {
    await sendOpsAlert({
      severity: "warning",
      source: "github-sync",
      code: "EDGE_CACHE_VERIFY_FAILED",
      title: "边缘缓存刷新核验未通过",
      summary: `数据库已完成 ${dateKey} 同步，但自愈重刷后 ${siteUrl}/llms.txt 仍未展示 daily/${dateKey}，请检查 CF_CACHE_PURGE_TOKEN 与 REVALIDATE_SECRET。`,
      dateKey,
      actionUrl: `${siteUrl}/llms.txt`,
    });
  }

  const host = (() => {
    try {
      return new URL(siteUrl).hostname;
    } catch {
      return "";
    }
  })();
  const isWarmupEligibleHost =
    Boolean(host) &&
    host !== "localhost" &&
    host !== "127.0.0.1" &&
    !host.endsWith(".workers.dev") &&
    !host.endsWith(".vercel.app");

  if (
    isWarmupEligibleHost &&
    (secret || workerZonePurgeSucceeded || Boolean(process.env.CF_CACHE_PURGE_TOKEN?.trim()))
  ) {
    // 清除传播完成后低并发限流预热（并发 2、单请求超时 12s、总预算 90s，失败仅 warn 不阻断 sync）
    const warmupUrls = buildEdgeWarmupUrls({
      siteUrl,
      dateKey,
      hubTargets,
      items: warmupItems,
    });
    const warmupOut = await warmEdgeCacheUrls({
      urls: warmupUrls,
      concurrency: 2,
      requestTimeoutMs: 12_000,
      totalBudgetMs: 90_000,
      delayBetweenRequestsMs: 120,
    });
    if (warmupOut.failed > 0 || warmupOut.skippedByBudget > 0) {
      console.warn(
        `⚠️ 边缘缓存预热完成（存在部分降级）: ok=${warmupOut.succeeded}/${warmupOut.attempted}, failed=${warmupOut.failed}, skippedByBudget=${warmupOut.skippedByBudget}, elapsed=${warmupOut.elapsedMs}ms`
      );
    } else {
      console.log(
        `🔥 已完成低并发边缘缓存预热: ${warmupOut.succeeded}/${warmupOut.attempted} URLs (${warmupOut.elapsedMs}ms)`
      );
    }
  }
}

async function pingIndexNow(dateKey: string, syncedItems: SignalItem[] = []) {
  const siteUrl = (
    process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://radar.aibuildon.com"
  ).replace(/\/$/, "");

  try {
    const host = new URL(siteUrl).hostname;
    if (
      host === "localhost" ||
      host.endsWith(".workers.dev") ||
      host.endsWith(".vercel.app")
    ) {
      return;
    }

    const urlList = buildIndexNowUrlList({
      siteUrl,
      dateKey,
      items: syncedItems,
    });

    const res = await fetch("https://api.indexnow.org/indexnow", {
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

    if (res.ok || res.status === 202) {
      console.log(
        `🔍 已通过 IndexNow 自动向 Bing 等搜索引擎推送 ${urlList.length} 条最新多语种 URL！`
      );
    }
  } catch {
    // IndexNow 推送失败不影响主流程
  }
}

async function cleanupExpiredPendingSubscribers(
  db: NonNullable<ReturnType<typeof getDb>>
) {
  try {
    const cutoff = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
    await db
      .delete(newsletterSubscribers)
      .where(
        and(
          eq(newsletterSubscribers.status, "pending"),
          lt(newsletterSubscribers.updatedAt, cutoff)
        )
      );
  } catch (err) {
    console.warn("⚠️ 清理超时未确认订阅行跳过:", formatSafeError(err));
  }
}

function acquireOrEmpty<T>(arr: T[]): T[] {
  return Array.isArray(arr) ? arr : [];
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
