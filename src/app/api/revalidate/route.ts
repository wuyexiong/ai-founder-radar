import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { getRequestWorkerOrigin } from "@/db";
import { getSiteUrl, LOCALES } from "@/i18n/config";
import {
  purgeCloudflareZoneUrls,
  purgeEdgeCachePaths,
} from "@/lib/edge-cache";
import {
  collectRevalidatePaths,
  isAuthorizedRevalidateToken,
  SIGNALS_CORPUS_CACHE_TAG,
} from "@/lib/revalidate";
import { SOURCE_PLATFORMS, TOPIC_SLUGS } from "@/lib/seo-taxonomy";
import { clearSignalsRepoMemoryCache } from "@/lib/signals-repo";

export async function POST(request: NextRequest) {
  const secret = process.env.REVALIDATE_SECRET?.trim();
  if (!secret) {
    return NextResponse.json(
      { ok: false, code: "REVALIDATE_NOT_CONFIGURED" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  if (
    !isAuthorizedRevalidateToken(request.headers.get("authorization"), secret)
  ) {
    return NextResponse.json(
      { ok: false, code: "UNAUTHORIZED" },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = await request.json();
    if (parsed && typeof parsed === "object") {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    // 空 body 同样合法，默认刷新四语种首页、专题/信源聚合页与 sitemap
  }

  const dateKey = typeof body.dateKey === "string" ? body.dateKey : undefined;
  const previousDateKey =
    typeof body.previousDateKey === "string" ? body.previousDateKey : undefined;
  const hasTargetedTopics = Array.isArray(body.topics);
  const hasTargetedSources = Array.isArray(body.sources);
  const targetedTopics = hasTargetedTopics
    ? (body.topics as unknown[]).filter(
        (v): v is string => typeof v === "string"
      )
    : undefined;
  const targetedSources = hasTargetedSources
    ? (body.sources as unknown[]).filter(
        (v): v is string => typeof v === "string"
      )
    : undefined;

  const dynamicTemplatePaths = [
    "/sitemaps/[shard]",
    ...(!dateKey ? ["/[locale]/daily/[date]"] : []),
    ...(!hasTargetedTopics ? ["/[locale]/topic/[tag]"] : []),
    ...(!hasTargetedSources ? ["/[locale]/source/[platform]"] : []),
  ];

  const paths = collectRevalidatePaths(dateKey, previousDateKey, {
    topics: targetedTopics,
    sources: targetedSources,
  });

  // 为 caches.default 与 Cloudflare Zone Purge 展开具体路径（绝不展开或清空历史 /[locale]/signal/[id]）
  const concretePurgePaths = new Set<string>(paths);
  if (!hasTargetedTopics) {
    for (const loc of LOCALES) {
      for (const slug of TOPIC_SLUGS) {
        concretePurgePaths.add(`/${loc}/topic/${slug}`);
      }
    }
  }
  if (!hasTargetedSources) {
    for (const loc of LOCALES) {
      for (const platform of SOURCE_PLATFORMS) {
        concretePurgePaths.add(`/${loc}/source/${platform}`);
      }
    }
  }

  clearSignalsRepoMemoryCache();
  try {
    revalidateTag(SIGNALS_CORPUS_CACHE_TAG);
    for (const p of paths) {
      revalidatePath(p);
    }
  } catch {
    // 非请求上下文或单测直调时平滑忽略
  }

  const siteUrl = getSiteUrl();
  const rawUrlOrigin = (() => {
    try {
      return new URL(request.url).origin;
    } catch {
      return "";
    }
  })();
  const hostHeader = (
    request.headers.get("x-forwarded-host") ??
    request.headers.get("host") ??
    ""
  )
    .split(",")[0]!
    .trim();
  const hostOrigin = hostHeader ? `https://${hostHeader}` : "";
  const purgePathList = Array.from(concretePurgePaths);

  const localPurgedCount = await purgeEdgeCachePaths({
    origins: [
      siteUrl,
      getRequestWorkerOrigin() ?? "",
      request.nextUrl.origin,
      rawUrlOrigin,
      hostOrigin,
    ],
    paths: purgePathList,
  });

  // 若未指定精准 hub 则仅向 Cloudflare Zone Purge 提交核心入口 URL（控制在 30 条批量预算内），指定精准 hub 时全量提交
  const zoneTargetPaths =
    hasTargetedTopics && hasTargetedSources ? purgePathList : paths;
  const zonePurge = await purgeCloudflareZoneUrls({
    urls: zoneTargetPaths.map((p) => `${siteUrl}${p}`),
  });

  return NextResponse.json(
    {
      ok: true,
      revalidatedTag: SIGNALS_CORPUS_CACHE_TAG,
      revalidated: [...paths, ...dynamicTemplatePaths],
      edgeCachePurged: localPurgedCount,
      zonePurge,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
