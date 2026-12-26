import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  generateDailyEditorialSummary,
  translateExistingSignalRow,
} from "../../src/lib/ai-distiller";
import {
  SYNC_OUTCOME_PATH,
  type SyncOutcomeFile,
} from "../../src/lib/build-snapshot";
import type { recordSyncRunAndCheckHealth } from "../../src/lib/sync-health";
import type {
  MetricType,
  RadarDataset,
  SignalCategory,
  SignalItem,
  SignalTranslations,
  SourcePlatform,
} from "../../src/types/signal";

export type RecordSyncRunFn = typeof recordSyncRunAndCheckHealth;

export interface D1SignalRow {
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

export interface D1DailyStatRow {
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

export interface DistilledDossierContext {
  item: SignalItem;
  rawSummary: string;
  rawMetric: string;
  crossVerifiedPlatforms: SourcePlatform[];
  isMilestoneReentry: boolean;
}

export interface SyncCliFlags {
  backfillOnly: boolean;
  backfillMetadataOnly: boolean;
  backfillDossierOnly: boolean;
  refreshMetaOnly: boolean;
  weeklyReportsOnly: boolean;
  forceWeeklyReports: boolean;
  enrichLocal: boolean;
  useLocal: boolean;
  dryRunNoDb: boolean;
  skipIfTodaySynced: boolean;
  dossierLimit: number;
  dossierMinScore: number;
}

export function parseCliNumberFlag(
  prefix: string,
  fallback: number,
  argv: readonly string[] = process.argv
): number {
  const arg = [...argv].reverse().find((a) => a.startsWith(prefix));
  if (!arg) return fallback;
  const val = Number(arg.slice(prefix.length));
  return Number.isFinite(val) ? val : fallback;
}

export function parseSyncCliFlags(
  argv: readonly string[] = process.argv,
  env: NodeJS.ProcessEnv = process.env
): SyncCliFlags {
  return {
    backfillOnly: argv.includes("--backfill-only"),
    backfillMetadataOnly: argv.includes("--backfill-metadata"),
    backfillDossierOnly: argv.includes("--backfill-dossier"),
    refreshMetaOnly: argv.includes("--refresh-meta"),
    weeklyReportsOnly: argv.includes("--weekly-reports-only"),
    forceWeeklyReports: argv.includes("--force-weekly-reports"),
    enrichLocal: argv.includes("--enrich-local"),
    useLocal: argv.includes("--local"),
    dryRunNoDb: argv.includes("--dry-run-no-db"),
    skipIfTodaySynced:
      argv.includes("--skip-if-synced") ||
      env.SKIP_IF_TODAY_SYNCED?.trim().toLowerCase() === "true",
    dossierLimit: parseCliNumberFlag("--limit=", 30, argv),
    dossierMinScore: parseCliNumberFlag("--min-score=", 7.5, argv),
  };
}

export function redactUrlCredentials(raw: string): string {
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

export function formatSafeError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/(postgres(?:ql)?:\/\/)([^@\s]+)@/gi, "$1***@");
}

export function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function acquireOrEmpty<T>(arr: T[]): T[] {
  return Array.isArray(arr) ? arr : [];
}

export function mapD1RowToSignalItem(row: D1SignalRow): SignalItem {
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

export function writeSyncOutcome(outcome: SyncOutcomeFile): void {
  const targetPath = resolve(process.cwd(), SYNC_OUTCOME_PATH);
  mkdirSync(dirname(targetPath), { recursive: true });
  writeFileSync(targetPath, `${JSON.stringify(outcome, null, 2)}\n`, "utf8");
}

export async function enrichLocalDatasetFile(): Promise<void> {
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
