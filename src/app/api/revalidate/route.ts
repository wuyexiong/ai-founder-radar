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

  const paths = collectRevalidatePaths(dateKey, previousDateKey);
  clearSignalsRepoMemoryCache();
  try {
    revalidateTag(SIGNALS_CORPUS_CACHE_TAG);
    for (const p of paths) {
      revalidatePath(p);
    }
    // 同时失效所有历史归档页、单条信号详情页、分片 Sitemap 与程序化 SEO 专题模板，确保新信号与日期状态立即生效
    revalidatePath("/sitemaps/[shard]", "page");
    revalidatePath("/[locale]/daily/[date]", "page");
    revalidatePath("/[locale]/topic/[tag]", "page");
    revalidatePath("/[locale]/source/[platform]", "page");
    revalidatePath("/[locale]/signal/[id]", "page");
  } catch {
    // 兼容非 Next.js Server 增量缓存环境（如离线集成单测）
  }

  return NextResponse.json(
    {
      ok: true,
      revalidatedTag: SIGNALS_CORPUS_CACHE_TAG,
      revalidated: [
        ...paths,
        "/sitemaps/[shard]",
        "/[locale]/daily/[date]",
        "/[locale]/topic/[tag]",
        "/[locale]/source/[platform]",
        "/[locale]/signal/[id]",
      ],
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
