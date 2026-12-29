import type { Hono } from "hono";
import {
  DEFAULT_LOCALE,
  isValidLocale,
  type Locale,
} from "@/i18n/config";
import { isValidSourcePlatform } from "@/lib/seo-taxonomy/types";
import {
  checkSearchMemoryRateLimit,
  isValidSignalCategory,
  SEARCH_DEFAULT_LIMIT,
  SEARCH_MAX_LIMIT,
  SEARCH_QUERY_MAX_LENGTH,
  searchSignalsCorpus,
  trimSignalItemForClient,
} from "@/lib/signals-repo";
import { RADAR_DEGRADED_HEADER, type HonoAppEnv } from "@/worker/types";
import {
  NO_STORE_HEADERS,
  resolveClientIpIdentity,
  SEARCH_CACHE_HEADERS,
} from "./shared";

export function registerSignalsAndSearchRoutes(app: Hono<HonoAppEnv>): void {
  // 1. Cross-Archive FTS5 Search API
  app.get("/api/signals/search", async (c) => {
    const url = new URL(c.req.url);
    const rawQuery = (url.searchParams.get("q") ?? "").trim();
    if (rawQuery.length < 2) {
      return c.json({ ok: true, items: [] }, 200, SEARCH_CACHE_HEADERS);
    }

    const { rateLimitKey } = await resolveClientIpIdentity(
      c.req.raw.headers,
      c.env
    );
    if (!checkSearchMemoryRateLimit(rateLimitKey)) {
      return c.json(
        { ok: false, code: "RATE_LIMITED" },
        429,
        NO_STORE_HEADERS
      );
    }

    const query = rawQuery.slice(0, SEARCH_QUERY_MAX_LENGTH);
    const rawLocale = url.searchParams.get("locale");
    const locale: Locale = isValidLocale(rawLocale)
      ? rawLocale
      : DEFAULT_LOCALE;

    const rawCategory = url.searchParams.get("category");
    const category = isValidSignalCategory(rawCategory)
      ? rawCategory
      : undefined;

    const rawPlatform = url.searchParams.get("platform");
    const platform = isValidSourcePlatform(rawPlatform)
      ? rawPlatform
      : undefined;

    const rawLimit = url.searchParams.get("limit");
    const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : Number.NaN;
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(SEARCH_MAX_LIMIT, Math.max(1, parsedLimit))
      : SEARCH_DEFAULT_LIMIT;

    const result = await searchSignalsCorpus(
      {
        query,
        locale,
        category,
        platform,
        limit,
      },
      { env: c.env }
    );

    const headers: Record<string, string> = { ...SEARCH_CACHE_HEADERS };
    if (result.degraded) {
      headers[RADAR_DEGRADED_HEADER] = "1";
    }

    const trimmedItems = result.items.map((it) =>
      trimSignalItemForClient(it, locale)
    );

    return c.json(
      {
        ok: true,
        items: trimmedItems,
        count: trimmedItems.length,
        storageMode: result.storageMode,
      },
      200,
      headers
    );
  });
}
