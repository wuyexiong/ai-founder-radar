import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  DEFAULT_D1_DATABASE_ID,
  DEFAULT_D1_DATABASE_NAME,
} from "../../src/db/d1";
import { resolveCliD1Executor } from "../../src/db/d1-cli";
import { collectD1DatabaseSections } from "./d1-and-sync-checks";
import { collectTrafficSnapshot } from "./traffic-checks";
import {
  ALL_OPS_SECTIONS,
  calcDeltaPct,
  deriveRootZoneName,
  formatBeijingTime,
  formatBytes,
  formatDeltaTag,
  resolveCloudflareAuthToken,
  resolveCloudflareIds,
  stripJsonComments,
  type DbSectionsResult,
  type OpsCheckArgs,
  type OpsCheckReport,
  type OpsSection,
  type WranglerProjectMeta,
} from "./types-and-http";

export function parseOpsArgs(argv: readonly string[]): OpsCheckArgs {
  let sections: OpsSection[] = [...ALL_OPS_SECTIONS];
  let limit = 10;
  let json = false;
  let local = false;
  let checkFts = false;
  let help = false;

  for (const raw of argv) {
    if (raw === "--help" || raw === "-h") {
      help = true;
    } else if (raw === "--json") {
      json = true;
    } else if (raw === "--local") {
      local = true;
    } else if (raw === "--check-fts") {
      checkFts = true;
    } else if (raw.startsWith("--only=")) {
      const requested = raw
        .slice("--only=".length)
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      const valid = requested.filter((s): s is OpsSection =>
        (ALL_OPS_SECTIONS as readonly string[]).includes(s)
      );
      if (valid.length === 0) {
        throw new Error(
          `Invalid --only value "${raw.slice("--only=".length)}". Allowed: ${ALL_OPS_SECTIONS.join(", ")}`
        );
      }
      sections = Array.from(new Set(valid));
    } else if (raw.startsWith("--limit=")) {
      const parsed = Number.parseInt(raw.slice("--limit=".length), 10);
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 100) {
        throw new Error(`Invalid --limit value (expected 1..100): ${raw}`);
      }
      limit = parsed;
    }
  }

  return { sections, limit, json, local, checkFts, help };
}

export function loadWranglerProjectMeta(
  cwd = process.cwd()
): WranglerProjectMeta {
  const fallbackHost = "radar.aibuildon.com";
  const meta: WranglerProjectMeta = {
    workerName: "ai-founder-radar",
    databaseName: DEFAULT_D1_DATABASE_NAME,
    databaseId: DEFAULT_D1_DATABASE_ID,
    siteHost: fallbackHost,
    zoneName: deriveRootZoneName(fallbackHost),
  };

  const wranglerPath = resolve(cwd, "wrangler.jsonc");
  if (!existsSync(wranglerPath)) return meta;

  try {
    const parsed = JSON.parse(
      stripJsonComments(readFileSync(wranglerPath, "utf8"))
    ) as {
      name?: string;
      routes?: Array<{ pattern?: string }>;
      d1_databases?: Array<{ database_name?: string; database_id?: string }>;
      vars?: Record<string, string>;
    };

    if (parsed.name) meta.workerName = parsed.name;
    if (parsed.d1_databases?.[0]?.database_name) {
      meta.databaseName = parsed.d1_databases[0].database_name;
    }
    if (parsed.d1_databases?.[0]?.database_id) {
      meta.databaseId = parsed.d1_databases[0].database_id;
    }
    const routePattern = parsed.routes?.[0]?.pattern;
    const siteUrl = parsed.vars?.NEXT_PUBLIC_SITE_URL;
    if (routePattern && !routePattern.includes("*")) {
      meta.siteHost =
        routePattern.replace(/^https?:\/\//, "").split("/")[0] || fallbackHost;
    } else if (siteUrl) {
      meta.siteHost = new URL(siteUrl).hostname;
    }
    meta.zoneName = deriveRootZoneName(meta.siteHost);
  } catch {
    // Keep defaults if wrangler.jsonc cannot be parsed
  }

  return meta;
}

export function printHumanReport(report: OpsCheckReport): void {
  const hr = "─".repeat(72);
  console.log(`\n${hr}`);
  console.log(
    `AI Founder Radar — 运维巡检报告 (${report.mode.toUpperCase()})`
  );
  console.log(
    `生成时间: ${report.generatedAtBjt} BJT (${report.generatedAtUtc})`
  );
  console.log(
    `目标站点: ${report.meta.siteHost} | Worker: ${report.meta.workerName} | D1: ${report.meta.databaseName}`
  );
  console.log(hr);

  if (report.traffic) {
    const t = report.traffic;
    console.log("\n[1] 流量概览（近 24h vs 前 24h）");
    console.log(
      `  • Zone (${t.zoneName}) 请求: ${t.last24h.zoneRequests.toLocaleString()}${formatDeltaTag(t.zoneRequestsDeltaPct)} | 缓存命中: ${t.last24h.zoneCachedRequests.toLocaleString()} (${t.last24h.zoneCacheHitPct}%)`
    );
    console.log(
      `  • Zone HTML PV: ${t.last24h.zonePageViews.toLocaleString()} | 带宽: ${formatBytes(t.last24h.zoneBytes)} | 今日(UTC)独立IP: ${t.todayUtcUniques?.toLocaleString() ?? "N/A"}`
    );
    console.log(
      `  • Worker 调用: ${t.last24h.workerRequests.toLocaleString()}${formatDeltaTag(t.workerRequestsDeltaPct)} | 报错: ${t.last24h.workerErrors} | 免费额度占比: ${t.last24h.workerQuotaPct}% / 100K`
    );
    console.log(
      `  • Web Analytics RUM: ${t.last24h.rumTotalPageviews} PV / ${t.last24h.rumTotalVisits} Visits (前24h: ${t.prev24h.rumTotalPageviews} PV / ${t.prev24h.rumTotalVisits} Visits)`
    );
    console.log(
      `    └─ 常规人类浏览器约 ${t.last24h.rumHumanBrowserPageviews} PV / ${t.last24h.rumHumanBrowserVisits} Visits | Unknown/Headless/Bot 约 ${t.last24h.rumSuspectedHeadlessPageviews} PV`
    );
    if (t.topPaths24h.length > 0) {
      console.log(
        `  • RUM 热门路径: ${t.topPaths24h
          .slice(0, 5)
          .map((p) => `${p.path} (${p.pageviews})`)
          .join(" | ")}`
      );
    }
    if (t.topReferers24h.length > 0) {
      console.log(
        `  • RUM 来源 Top: ${t.topReferers24h
          .slice(0, 5)
          .map((r) => `${r.referer} (${r.pageviews})`)
          .join(" | ")}`
      );
    }
    if (t.topCountries24h.length > 0) {
      console.log(
        `  • RUM 地区 Top: ${t.topCountries24h
          .slice(0, 6)
          .map((c) => `${c.country}:${c.pageviews}`)
          .join(", ")}`
      );
    }
  }

  if (report.d1) {
    const d = report.d1;
    console.log("\n[2] D1 数据库健康度与额度");
    console.log(
      `  • 体积: ${formatBytes(d.sizeBytes)}${d.sizeQuotaPct != null ? ` (${d.sizeQuotaPct}% / 5 GB)` : ""} | 已应用 Migration: ${d.appliedMigrationsCount} (最新: ${d.latestMigration ? `${d.latestMigration.name} @ ${d.latestMigration.appliedAt} UTC` : "无"})`
    );
    if (d.metrics24h) {
      const m = d.metrics24h;
      const readDelta = d.prev24h
        ? formatDeltaTag(calcDeltaPct(m.rowsRead, d.prev24h.rowsRead))
        : "";
      console.log(
        `  • 近 24h 读取: ${m.readQueries.toLocaleString()} 次 / ${m.rowsRead.toLocaleString()} 行${readDelta} (${m.rowsReadQuotaPct}% / 5M)`
      );
      console.log(
        `  • 近 24h 写入: ${m.writeQueries.toLocaleString()} 次 / ${m.rowsWritten.toLocaleString()} 行 (${m.rowsWrittenQuotaPct}% / 100K)`
      );
      console.log(
        `  • 批处理延迟: P50 = ${m.p50Ms ?? "N/A"} ms | P90 = ${m.p90Ms ?? "N/A"} ms`
      );
    }
    const ftsStatus =
      d.ftsAlignment.mode === "deep-rowid"
        ? d.ftsAlignment.healthy
          ? "OK (深度 rowid 1:1 零漂移)"
          : `WARN (missing=${d.ftsAlignment.missingInFts}, orphan=${d.ftsAlignment.orphanInFts}, mismatch=${d.ftsAlignment.mismatchedId})`
        : d.ftsAlignment.healthy
          ? `OK (行数一致 ${d.ftsAlignment.signalItemsCount}/${d.ftsAlignment.signalFtsCount}；加 --check-fts 可做深度 rowid 校验)`
          : `WARN (行数不一致 ${d.ftsAlignment.signalItemsCount}/${d.ftsAlignment.signalFtsCount})`;
    console.log(`  • FTS5 rowid 对齐: ${ftsStatus}`);
    console.log(
      `  • 表行数: ${Object.entries(d.tableCounts)
        .map(([k, v]) => `${k}=${v}`)
        .join(" | ")}`
    );
    if (d.topReadsQueries.length > 0) {
      console.log("  • 24h 耗读 Top 5 SQL:");
      for (const q of d.topReadsQueries) {
        console.log(
          `    - [runs=${q.runs}, read=${q.totalRead}, avg=${q.avgRead}, ${q.avgMs}ms, eff=${q.efficiencyPct ?? "-"}%] ${q.sql}`
        );
      }
    }
    if (d.slowestQueries.length > 0) {
      console.log("  • 24h 平均最慢 Top 5 SQL:");
      for (const q of d.slowestQueries) {
        console.log(
          `    - [${q.avgMs}ms, runs=${q.runs}, avgRead=${q.avgRead}, eff=${q.efficiencyPct ?? "-"}%] ${q.sql}`
        );
      }
    }
  }

  if (report.submissions) {
    const s = report.submissions;
    const statusStr =
      Object.entries(s.byStatus)
        .map(([k, v]) => `${k}=${v}`)
        .join(", ") || "无";
    console.log(
      `\n[3] 产品提交 (product_submissions) — 总计 ${s.total} (近24h +${s.last24hCount} | ${statusStr})`
    );
    if (s.duplicateIpHashes.length > 0) {
      console.log(
        `  ⚠ 同 IP 多次提交提醒: ${s.duplicateIpHashes
          .map((g) => `${g.ipHashPrefix}… x${g.count} (${g.products.join(" / ")})`)
          .join("; ")}`
      );
    }
    if (s.recent.length === 0) {
      console.log("  (暂无记录)");
    } else {
      for (const row of s.recent) {
        console.log(
          `  • [${formatBeijingTime(row.created_at)} BJT] [${row.status}/${row.locale}] ${row.product_name} — ${row.product_url}`
        );
        console.log(
          `    邮箱: ${row.contact_email} | 证明: ${row.metrics_proof || "(空)"} | ID: ${row.id}`
        );
      }
    }
  }

  if (report.feedback) {
    const f = report.feedback;
    const fbStatus =
      Object.entries(f.feedbackByStatus)
        .map(([k, v]) => `${k}=${v}`)
        .join(", ") || "无";
    const nlStatus =
      Object.entries(f.newsletterByStatus)
        .map(([k, v]) => `${k}=${v}`)
        .join(", ") || "无";
    console.log(
      `\n[4] 用户反馈 & 订阅 — Feedback 总计 ${f.feedbackTotal} (近24h +${f.feedbackLast24hCount} | ${fbStatus}) | Newsletter 总计 ${f.newsletterTotal} (近24h +${f.newsletterLast24hCount} | ${nlStatus})`
    );
    if (f.recentFeedback.length === 0) {
      console.log("  (暂无反馈)");
    } else {
      for (const row of f.recentFeedback) {
        console.log(
          `  • [${formatBeijingTime(row.created_at)} BJT] [${row.status}/${row.type}/${row.locale}] ${row.page_path} | 联系: ${row.contact || "(空)"}`
        );
        console.log(
          `    内容: ${row.message.replace(/\s+/g, " ")} | ID: ${row.id}`
        );
      }
    }
  }

  if (report.sync) {
    console.log("\n[5] 每日同步任务 (sync_runs 最近 6 次)");
    if (report.sync.recent.length === 0) {
      console.log("  (暂无同步记录)");
    } else {
      for (const r of report.sync.recent) {
        const zeroTag =
          r.zeroFetchedSources.length > 0
            ? ` | 0抓取源: ${r.zeroFetchedSources.join(",")}`
            : "";
        console.log(
          `  • [${formatBeijingTime(r.createdAt)} BJT] ${r.dateKey} (${r.runMode}) status=${r.status} | 扫描=${r.scannedCount} 抓取=${r.fetchedCount} 入库=${r.selectedCount} LLM失败=${r.llmFailed} 耗时=${r.durationSec}s${zeroTag}`
        );
      }
      if (report.sync.repeatedZeroSources.length > 0) {
        console.log(
          `  ⚠ 连续 0 抓取信源提示: ${report.sync.repeatedZeroSources
            .map((z) => `${z.source} (${z.zeroCount}/${z.totalRuns}次为0)`)
            .join(", ")}`
        );
      }
    }
  }

  if (report.warnings.length > 0) {
    console.log("\n[提示 / 降级信息]");
    for (const w of report.warnings) {
      console.log(`  ! ${w}`);
    }
  }
  console.log(`\n${hr}\n`);
}

export function printHelp(): void {
  console.log(`Usage: npm run ops:check -- [options]

Read-only local operations health check for AI Founder Radar.

Options:
  --only=<list>   Comma-separated sections: ${ALL_OPS_SECTIONS.join(",")}
  --limit=<1-100> Max rows for submissions/feedback lists (default: 10)
  --check-fts     Run deep FTS5 rowid LEFT JOIN drift scan (default: fast count parity)
  --local         Query local .wrangler D1 SQLite (skips Cloudflare Analytics)
  --json          Output machine-readable JSON
  -h, --help      Show this help message

Examples:
  npm run ops:check
  npm run ops:check -- --only=submissions,feedback --limit=20
  npm run ops:check -- --only=d1
  npm run ops:check -- --only=traffic
  npm run --silent ops:check -- --json`);
}

export async function runOpsCheck(
  argv: readonly string[] = process.argv.slice(2)
): Promise<void> {
  const args = parseOpsArgs(argv);
  if (args.help) {
    printHelp();
    return;
  }

  const meta = loadWranglerProjectMeta();
  const sectionSet = new Set<OpsSection>(args.sections);
  const warnings: string[] = [];
  const nowIso = new Date().toISOString();

  const report: OpsCheckReport = {
    generatedAtUtc: nowIso,
    generatedAtBjt: formatBeijingTime(nowIso),
    mode: args.local ? "local" : "remote",
    meta,
    warnings,
  };

  let token: string | null = null;
  let accountId: string | null = null;
  let zoneId: string | null = null;

  const needsCloudflareApi =
    !args.local && (sectionSet.has("traffic") || sectionSet.has("d1"));

  if (needsCloudflareApi) {
    token = resolveCloudflareAuthToken();
    if (!token) {
      warnings.push(
        "未获取到 Cloudflare Auth Token（请先执行 `npx wrangler login` 或配置 `CLOUDFLARE_API_TOKEN`），已跳过 Cloudflare Analytics 指标。"
      );
    } else {
      const ids = await resolveCloudflareIds(token, meta.zoneName);
      accountId = ids.accountId;
      zoneId = ids.zoneId;
      if (!accountId) {
        warnings.push(
          "未能解析 Cloudflare Account ID，已跳过账户级 Analytics。"
        );
      }
    }
  } else if (args.local && sectionSet.has("traffic")) {
    warnings.push("--local 模式下已跳过远端 Cloudflare 流量查询。");
  }

  const needsD1 =
    sectionSet.has("d1") ||
    sectionSet.has("submissions") ||
    sectionSet.has("feedback") ||
    sectionSet.has("sync");

  const trafficPromise =
    sectionSet.has("traffic") && !args.local && token && accountId
      ? collectTrafficSnapshot(token, accountId, zoneId, meta).catch((err) => {
          warnings.push(
            `流量查询失败: ${err instanceof Error ? err.message : String(err)}`
          );
          return undefined;
        })
      : Promise.resolve(undefined);

  const d1Promise: Promise<DbSectionsResult> = needsD1
    ? (async () => {
        const d1 = resolveCliD1Executor({ remote: !args.local });
        if (!d1) {
          throw new Error(
            args.local
              ? "未找到本地 .wrangler D1 SQLite 文件（可先运行 npm run sync:local-from-prod）。"
              : "无法初始化远程 D1 执行器（请确认 wrangler 已登录）。"
          );
        }
        return collectD1DatabaseSections({
          d1,
          sections: sectionSet,
          limit: args.limit,
          meta,
          token,
          accountId,
          local: args.local,
          checkFts: args.checkFts,
          warnings,
        });
      })()
    : Promise.resolve<DbSectionsResult>({});

  const [traffic, dbSections] = await Promise.all([trafficPromise, d1Promise]);
  if (traffic) report.traffic = traffic;
  if (dbSections.d1) report.d1 = dbSections.d1;
  if (dbSections.submissions) report.submissions = dbSections.submissions;
  if (dbSections.feedback) report.feedback = dbSections.feedback;
  if (dbSections.sync) report.sync = dbSections.sync;

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printHumanReport(report);
  }
}
