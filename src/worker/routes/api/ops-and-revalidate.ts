import type { Hono } from "hono";
import { resolveEnvString } from "@/db/d1";
import { purgeEdgeCachePaths } from "@/lib/edge-cache";
import {
  collectDynamicRevalidatePaths,
  collectSignalDetailPurgePaths,
  isAuthorizedRevalidateToken,
  SIGNALS_CORPUS_CACHE_TAG,
} from "@/lib/revalidate";
import { clearSignalsRepoMemoryCache } from "@/lib/signals-repo";
import { executeWatchdogCheck } from "@/lib/watchdog";
import type { HonoAppEnv } from "@/worker/types";
import {
  NO_STORE_HEADERS,
  readBoundedJsonBody,
  resolveRequestOrigins,
} from "./shared";

export function registerOpsAndRevalidateRoutes(app: Hono<HonoAppEnv>): void {
  // 6. Local PoP Edge Cache Revalidate API (strictly <= 45 subrequests; global Zone Purge runs in GitHub Actions)
  app.post("/api/revalidate", async (c) => {
    const secret = resolveEnvString(c.env, "REVALIDATE_SECRET");
    if (!secret) {
      return c.json(
        { ok: false, code: "REVALIDATE_NOT_CONFIGURED" },
        503,
        NO_STORE_HEADERS
      );
    }

    const authorized = await isAuthorizedRevalidateToken(
      c.req.header("authorization"),
      secret
    );
    if (!authorized) {
      return c.json({ ok: false, code: "UNAUTHORIZED" }, 401, NO_STORE_HEADERS);
    }

    let body: Record<string, unknown> = {};
    const parsedReval = await readBoundedJsonBody(c.req.raw, 16_384, {
      allowEmpty: true,
    });
    if (!parsedReval.ok && parsedReval.reason === "TOO_LARGE") {
      return c.json(
        { ok: false, code: "PAYLOAD_TOO_LARGE" },
        413,
        NO_STORE_HEADERS
      );
    }
    if (
      parsedReval.ok &&
      parsedReval.data &&
      typeof parsedReval.data === "object"
    ) {
      body = parsedReval.data as Record<string, unknown>;
    }

    const dateKey = typeof body.dateKey === "string" ? body.dateKey : undefined;
    const previousDateKey =
      typeof body.previousDateKey === "string"
        ? body.previousDateKey
        : undefined;
    const targetedDateKeys = Array.isArray(body.dateKeys)
      ? (body.dateKeys as unknown[])
          .filter((v): v is string => typeof v === "string")
          .slice(0, 30)
      : undefined;
    const signalShardCount =
      typeof body.signalShardCount === "number" &&
      Number.isFinite(body.signalShardCount)
        ? body.signalShardCount
        : undefined;
    const signalSlugs = Array.isArray(body.signalSlugs)
      ? (body.signalSlugs as unknown[]).filter(
          (v): v is string => typeof v === "string"
        )
      : [];
    const weeklyReportKeys = Array.isArray(body.weeklyReportKeys)
      ? (body.weeklyReportKeys as unknown[])
          .filter((v): v is string => typeof v === "string")
          .slice(0, 8)
      : undefined;

    const dynamicPaths = Array.from(
      new Set([
        ...collectDynamicRevalidatePaths(dateKey, previousDateKey, {
          dateKeys: targetedDateKeys,
          signalShardCount,
          weeklyReportKeys,
        }),
        ...collectSignalDetailPurgePaths(signalSlugs, 3),
      ])
    );

    clearSignalsRepoMemoryCache();

    const origins = resolveRequestOrigins(c.req.url, c.env);

    const maxSubrequests = 45;
    let estimatedDeletes = 0;
    const processedPaths: string[] = [];
    for (const p of dynamicPaths) {
      const variantsNeeded =
        /^\/[^/]+\/(?:signal|topic|source)\/[^/]+$/i.test(p) ||
        /^\/[^/]+\/reports\/weekly-revenue\/[^/]+$/i.test(p)
          ? 2
          : 1;
      if (estimatedDeletes + variantsNeeded > maxSubrequests) break;
      processedPaths.push(p);
      estimatedDeletes += variantsNeeded;
    }
    const truncated = processedPaths.length < dynamicPaths.length;

    const localPurgedCount = await purgeEdgeCachePaths({
      origins: origins.slice(0, 1),
      paths: processedPaths,
      versionedOnly: true,
      maxSubrequests,
    });

    return c.json(
      {
        ok: true,
        revalidatedTag: SIGNALS_CORPUS_CACHE_TAG,
        revalidated: processedPaths,
        truncated,
        edgeCachePurged: localPurgedCount,
      },
      200,
      NO_STORE_HEADERS
    );
  });

  // 7. Cron & External Watchdog Health API (GET + HEAD + POST, supports CRON_SECRET / REVALIDATE_SECRET + ?dryRun=1)
  app.on(["GET", "HEAD", "POST"], "/api/cron/watchdog", async (c) => {
    const cronSecret = resolveEnvString(c.env, "CRON_SECRET");
    const revalidateSecret = resolveEnvString(c.env, "REVALIDATE_SECRET");

    if (!cronSecret && !revalidateSecret) {
      return c.json(
        { ok: false, code: "WATCHDOG_NOT_CONFIGURED" },
        503,
        NO_STORE_HEADERS
      );
    }

    const authHeader = c.req.header("authorization");
    const isCronAuth = cronSecret
      ? await isAuthorizedRevalidateToken(authHeader, cronSecret)
      : false;
    const isRevalAuth = revalidateSecret
      ? await isAuthorizedRevalidateToken(authHeader, revalidateSecret)
      : false;

    if (!isCronAuth && !isRevalAuth) {
      return c.json({ ok: false, code: "UNAUTHORIZED" }, 401, NO_STORE_HEADERS);
    }

    const url = new URL(c.req.url);
    const isDryRun =
      c.req.method === "HEAD" ||
      url.searchParams.get("dryRun") === "1" ||
      url.searchParams.get("dryRun") === "true";

    const outcome = await executeWatchdogCheck({
      dryRun: isDryRun,
      env: c.env,
    });
    if (c.req.method === "HEAD") {
      return new Response(null, {
        status: outcome.httpStatus,
        headers: NO_STORE_HEADERS,
      });
    }
    return c.json(
      outcome.body,
      outcome.httpStatus as 200 | 502 | 503,
      NO_STORE_HEADERS
    );
  });
}
