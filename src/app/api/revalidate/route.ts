import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import {
  collectRevalidatePaths,
  isAuthorizedRevalidateToken,
  SIGNALS_CORPUS_CACHE_TAG,
} from "@/lib/revalidate";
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
    // 空 body 同样合法，默认刷新四语种首页、归档模板与 sitemap
  }

  const dateKey = typeof body.dateKey === "string" ? body.dateKey : undefined;
  const previousDateKey =
    typeof body.previousDateKey === "string" ? body.previousDateKey : undefined;
  const hasTargetedTopics = Array.isArray(body.topics);
  const hasTargetedSources = Array.isArray(body.sources);
  const targetedTopics = hasTargetedTopics
    ? (body.topics as unknown[]).filter((v): v is string => typeof v === "string")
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
  clearSignalsRepoMemoryCache();
  try {
    revalidateTag(SIGNALS_CORPUS_CACHE_TAG);
    for (const p of paths) {
      revalidatePath(p);
    }
    // 仅刷新分片 Sitemap 与常青专题/信源聚合页；禁止全量清空 /[locale]/signal/[id] 历史详情页，避免触发海量 ISR Writes
    for (const tpl of dynamicTemplatePaths) {
      revalidatePath(tpl, "page");
    }
  } catch {
    // 兼容非 Next.js Server 增量缓存环境（如离线集成单测）
  }

  return NextResponse.json(
    {
      ok: true,
      revalidatedTag: SIGNALS_CORPUS_CACHE_TAG,
      revalidated: [...paths, ...dynamicTemplatePaths],
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
