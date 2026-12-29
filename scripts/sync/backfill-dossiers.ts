import type { D1Executor } from "../../src/db/d1";
import { LOCALES } from "../../src/i18n/config";
import { distillSignalDossier } from "../../src/lib/ai-distiller";
import { fetchOfflineDossierEvidence } from "../../src/lib/collectors/dossier-context";
import { mapWithConcurrency } from "../../src/lib/collectors/shared/http-ssrf";
import {
  refreshCorpusRuntimeSnapshot,
  upsertSignalDossiersInBatches,
} from "../../src/lib/d1-write-helpers";
import {
  expandEdgePurgeUrls,
  purgeCloudflareZoneUrls,
} from "../../src/lib/edge-cache";
import type { SignalDossierRecord } from "../../src/types/signal";
import {
  formatSafeError,
  mapD1RowToSignalItem,
  type D1SignalRow,
} from "./shared";

export const DEFAULT_CF_ZONE_ID = "9362832a87915c51051ce6d7ac8bc992";

export async function purgeBackfilledSignalDetailCaches(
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

export async function backfillMissingSignalDossiers(
  d1: D1Executor,
  options: { limit?: number; minScore?: number; purgeEdgeCache?: boolean } = {}
): Promise<number> {
  const limit = Math.max(1, Math.min(200, Math.floor(options.limit ?? 30)));
  const minScore = Number.isFinite(options.minScore)
    ? Number(options.minScore)
    : 7.5;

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
  const writtenSlugs: string[] = [];
  const dossierConcurrency = Math.max(
    1,
    Math.min(
      6,
      Number.parseInt(process.env.DOSSIER_CONCURRENCY ?? "3", 10) || 3
    )
  );
  const flushChunkSize = Math.max(6, dossierConcurrency * 2);

  for (let offset = 0; offset < pendingRows.length; offset += flushChunkSize) {
    const slice = pendingRows.slice(offset, offset + flushChunkSize);
    const chunkDossiers = await mapWithConcurrency(
      slice,
      dossierConcurrency,
      async (rawRow, localIdx) => {
        const i = offset + localIdx;
        const item = mapD1RowToSignalItem(rawRow);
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
            return null;
          }
          const stackTag =
            evidence.observedTechStack.length > 0
              ? ` 🔍[${evidence.observedTechStack.slice(0, 3).join("/")}]`
              : "";
          console.log(
            `  ✓ [研报回填 ${i + 1}/${pendingRows.length}] [${item.score.toFixed(1)}] ${item.titleZh.slice(0, 34)} (${dossier.metrics.profitabilityStatus}, MVP ${dossier.metrics.mvpWeeks}${stackTag})`
          );
          return { dossier, slug: item.slug || item.id };
        } catch (err) {
          console.warn(
            `  ⚠️ [研报回填 ${i + 1}/${pendingRows.length}] 单条处理异常已隔离跳过 (${item.id}): ${formatSafeError(err)}`
          );
          return null;
        }
      }
    );

    const validChunk = chunkDossiers.filter(
      (entry): entry is { dossier: SignalDossierRecord; slug: string } =>
        entry !== null
    );
    if (validChunk.length > 0) {
      await upsertSignalDossiersInBatches(
        d1,
        validChunk.map((e) => e.dossier)
      );
      for (const e of validChunk) {
        writtenSlugs.push(e.slug);
      }
    }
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
