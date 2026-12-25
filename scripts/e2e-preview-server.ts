import { execFileSync, spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DEFAULT_D1_DATABASE_NAME } from "../src/db/d1";
import { createSqliteD1Executor } from "../src/db/d1-cli";
import {
  buildHubStatsRefreshStatements,
  buildSignalUpsertStatements,
  executeGroupedStatementsInBatches,
  refreshCorpusRuntimeSnapshot,
} from "../src/lib/d1-write-helpers";
import { matchCanonicalTopics } from "../src/lib/seo-taxonomy";
import { buildSignalSeoSlug } from "../src/lib/utils";
import { syncCompletedWeeklyRevenueReports } from "../src/lib/weekly-report-sync";
import type { RadarDataset } from "../src/types/signal";

const PORT = Number(process.env.E2E_PORT || 4329);
const HOST = "127.0.0.1";
const E2E_TEMP_STATE_DIR = "/tmp/afr-e2e-wrangler-state";

function findSqliteInStateDir(stateDir: string): string | null {
  const d1Dir = resolve(stateDir, "v3/d1/miniflare-D1DatabaseObject");
  if (!existsSync(d1Dir)) return null;
  const files = readdirSync(d1Dir)
    .filter((f) => f.endsWith(".sqlite") && f !== "metadata.sqlite")
    .map((f) => {
      const fullPath = resolve(d1Dir, f);
      return { fullPath, size: statSync(fullPath).size };
    })
    .sort((a, b) => b.size - a.size);
  return files[0]?.fullPath ?? null;
}

function readBuiltSignature(cwd: string): {
  activeDate: string | null;
  firstSignalId: string | null;
} {
  const enHtmlPath = resolve(cwd, "dist/client/en.html");
  if (!existsSync(enHtmlPath)) {
    return { activeDate: null, firstSignalId: null };
  }
  const html = readFileSync(enHtmlPath, "utf8");
  return {
    activeDate: html.match(/data-active-date="(\d{4}-\d{2}-\d{2})"/)?.[1] ?? null,
    firstSignalId: html.match(/<article[^>]*\bid="(sig-[^"]+)"/)?.[1] ?? null,
  };
}

function hasMatchingBuildInState(
  stateDir: string,
  signature: { activeDate: string | null; firstSignalId: string | null }
): boolean {
  if (!signature.activeDate || !signature.firstSignalId) return false;
  const sqlitePath = findSqliteInStateDir(stateDir);
  if (!sqlitePath) return false;
  try {
    const db = new DatabaseSync(sqlitePath, { open: true, readOnly: true });
    try {
      const row = db
        .prepare(
          "SELECT 1 AS found FROM signal_items WHERE id = ?1 AND date_key = ?2 LIMIT 1"
        )
        .get(signature.firstSignalId, signature.activeDate) as
        | { found?: number }
        | undefined;
      return Number(row?.found ?? 0) === 1;
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}

async function seedOfflineTempState(cwd: string): Promise<string> {
  rmSync(E2E_TEMP_STATE_DIR, { recursive: true, force: true });
  mkdirSync(E2E_TEMP_STATE_DIR, { recursive: true });

  const wranglerBin = resolve(cwd, "node_modules/.bin/wrangler");
  execFileSync(
    wranglerBin,
    [
      "d1",
      "migrations",
      "apply",
      DEFAULT_D1_DATABASE_NAME,
      "--local",
      "--persist-to",
      E2E_TEMP_STATE_DIR,
    ],
    {
      cwd,
      stdio: "inherit",
      env: {
        ...process.env,
        CI: "true",
        CLOUDFLARE_ACCOUNT_ID: "",
        CLOUDFLARE_API_TOKEN: "",
        WRANGLER_LOG_PATH: "/tmp/wrangler-e2e.log",
      },
    }
  );

  const sqlitePath = findSqliteInStateDir(E2E_TEMP_STATE_DIR);
  if (!sqlitePath) {
    throw new Error("Failed to locate temporary E2E SQLite file after migrations");
  }

  const dataset = JSON.parse(
    readFileSync(resolve(cwd, "src/data/local-signals.json"), "utf8")
  ) as RadarDataset;

  const db = new DatabaseSync(sqlitePath);
  try {
    const executor = createSqliteD1Executor(db);
    const nowIso = new Date().toISOString();

    const seenSourceUrls = new Set<string>();
    const signalGroups = dataset.items.map((item) => {
      const topics = matchCanonicalTopics({
        titleZh: item.titleZh,
        titleOrig: item.titleOrig,
        whatItIs: item.whatItIs,
        businessSignal: item.businessSignal,
        indieTakeaway: item.indieTakeaway,
        tags: item.tags,
        sourcePlatform: item.sourcePlatform,
        sourceSublabel: item.sourceSublabel,
        translations: item.translations,
      });
      const seoSlug =
        item.slug ||
        buildSignalSeoSlug({
          id: item.id,
          enTitle: item.translations?.en?.title,
          titleOrig: item.titleOrig,
          metricsBadge:
            item.translations?.en?.metricsBadge ?? item.metricsBadge,
        });

      let seededSourceUrl = item.sourceUrl;
      if (seenSourceUrls.has(seededSourceUrl)) {
        seededSourceUrl = `${seededSourceUrl}#${item.id}`;
      }
      seenSourceUrls.add(seededSourceUrl);

      return buildSignalUpsertStatements(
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
          topics,
          seoSlug,
          translations: item.translations ?? {},
          score: item.score,
          isTopPick: item.isTopPick,
          sourcePlatform: item.sourcePlatform,
          sourceSublabel: item.sourceSublabel,
          sourceUrl: seededSourceUrl,
          publishedAt: item.publishedAt,
          createdAt: item.publishedAt,
        },
        "id"
      );
    });

    await executeGroupedStatementsInBatches(executor, signalGroups);

    await executor.batch([
      ...dataset.overviews.map((ov) => ({
        sql: `INSERT INTO daily_stats (
                date_key, scanned_count, selected_count, estimated_read_minutes,
                summary_note, summary_translations_json, updated_at, static_deployed_at
              ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)
              ON CONFLICT(date_key) DO UPDATE SET
                scanned_count = excluded.scanned_count,
                selected_count = excluded.selected_count,
                estimated_read_minutes = excluded.estimated_read_minutes,
                summary_note = excluded.summary_note,
                summary_translations_json = excluded.summary_translations_json,
                updated_at = excluded.updated_at`,
        params: [
          ov.dateKey,
          ov.scannedCount,
          ov.selectedCount,
          ov.estimatedReadMinutes,
          ov.summaryNote,
          JSON.stringify(ov.summaryTranslations ?? {}),
          nowIso,
        ],
      })),
      ...buildHubStatsRefreshStatements(nowIso),
    ]);

    await refreshCorpusRuntimeSnapshot(executor, { nowIso });
    await syncCompletedWeeklyRevenueReports(executor, { useLlm: false });
  } finally {
    db.close();
  }

  return E2E_TEMP_STATE_DIR;
}

async function main() {
  const cwd = process.cwd();
  const wranglerConfig = resolve(cwd, "dist/server/wrangler.json");
  if (!existsSync(wranglerConfig)) {
    console.log("📦 dist/server/wrangler.json not found — running offline build...");
    execFileSync("npm", ["run", "build"], {
      cwd,
      stdio: "inherit",
      env: {
        ...process.env,
        CI: "true",
        ASTRO_TELEMETRY_DISABLED: "1",
        CLOUDFLARE_ACCOUNT_ID: "",
        CLOUDFLARE_API_TOKEN: "",
      },
    });
  }

  const builtSignature = readBuiltSignature(cwd);
  const builtActiveDate = builtSignature.activeDate;
  const localProjectState = resolve(cwd, ".wrangler/state");
  const useLocalProjectD1 =
    process.env.E2E_FORCE_OFFLINE_SEED !== "1" &&
    hasMatchingBuildInState(localProjectState, builtSignature);

  let persistDir: string;
  if (useLocalProjectD1) {
    // Copy ONLY `v3/d1` into an isolated temp state dir so:
    // 1) Stale `v3/cache` HTML from previous builds never causes /_astro/* chunk hash mismatches;
    // 2) Developer `.wrangler/state` is never mutated by E2E runs.
    rmSync(E2E_TEMP_STATE_DIR, { recursive: true, force: true });
    mkdirSync(resolve(E2E_TEMP_STATE_DIR, "v3"), { recursive: true });
    cpSync(
      resolve(localProjectState, "v3/d1"),
      resolve(E2E_TEMP_STATE_DIR, "v3/d1"),
      { recursive: true }
    );
    // Ensure any newly added SQL migrations are applied to the isolated temp D1 copy
    const wranglerBinForMigrate = resolve(cwd, "node_modules/.bin/wrangler");
    execFileSync(
      wranglerBinForMigrate,
      [
        "d1",
        "migrations",
        "apply",
        DEFAULT_D1_DATABASE_NAME,
        "--local",
        "--persist-to",
        E2E_TEMP_STATE_DIR,
      ],
      {
        cwd,
        stdio: "inherit",
        env: {
          ...process.env,
          CI: "true",
          CLOUDFLARE_ACCOUNT_ID: "",
          CLOUDFLARE_API_TOKEN: "",
          WRANGLER_LOG_PATH: "/tmp/wrangler-e2e.log",
        },
      }
    );
    persistDir = E2E_TEMP_STATE_DIR;
  } else {
    persistDir = await seedOfflineTempState(cwd);
  }

  console.log(
    `🚀 Starting offline E2E workerd preview on http://${HOST}:${PORT} (activeDate=${builtActiveDate ?? "unknown"}, state=${useLocalProjectD1 ? "isolated-copy-of-.wrangler/state/v3/d1" : "seeded-local-signals"})`
  );

  const wranglerBin = resolve(cwd, "node_modules/.bin/wrangler");
  const child = spawn(
    wranglerBin,
    [
      "dev",
      "--config",
      "dist/server/wrangler.json",
      "--ip",
      HOST,
      "--port",
      String(PORT),
      "--persist-to",
      persistDir,
      "--inspector-port",
      "0",
    ],
    {
      cwd,
      stdio: "inherit",
      env: {
        ...process.env,
        CI: "true",
        CLOUDFLARE_ACCOUNT_ID: "",
        CLOUDFLARE_API_TOKEN: "",
        WRANGLER_SEND_METRICS: "false",
        WRANGLER_LOG_PATH: "/tmp/wrangler-e2e.log",
      },
    }
  );

  const cleanup = () => {
    if (!child.killed) {
      child.kill("SIGTERM");
    }
  };
  process.on("SIGINT", cleanup);
  process.on("SIGTERM", cleanup);
  child.on("exit", (code) => {
    process.exit(code ?? 0);
  });
}

main().catch((err) => {
  console.error("❌ Failed to start E2E preview server:", err);
  process.exit(1);
});
