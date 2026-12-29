import { Hono } from "hono";
import { registerApiRoutes } from "@/worker/routes/api";
import { registerFeedRoutes } from "@/worker/routes/feeds";
import { registerMarkdownRoutes } from "@/worker/routes/markdown";
import { registerOgRoutes } from "@/worker/routes/og";
import type { HonoAppEnv } from "@/worker/types";
import type {
  ExecutionContextLike,
  FallbackSsrFetch,
} from "./types-and-headers";

export function createHonoApp(options: {
  fallbackFetch: FallbackSsrFetch;
}): Hono<HonoAppEnv> {
  const app = new Hono<HonoAppEnv>();

  registerApiRoutes(app);
  registerFeedRoutes(app);
  registerMarkdownRoutes(app);
  registerOgRoutes(app);

  // Unknown `/api` or `/api/*` routes return fast JSON 404 without ever booting Astro SSR
  const apiNotFoundHeaders = {
    "Cache-Control": "no-store",
    "CDN-Cache-Control": "no-store",
    "X-Robots-Tag": "noindex",
  } as const;
  app.all("/api", (c) =>
    c.json({ ok: false, code: "NOT_FOUND" }, 404, apiNotFoundHeaders)
  );
  app.all("/api/*", (c) =>
    c.json({ ok: false, code: "NOT_FOUND" }, 404, apiNotFoundHeaders)
  );

  app.all("*", (c) => {
    const execCtx: ExecutionContextLike = (() => {
      try {
        return c.executionCtx;
      } catch {
        return { waitUntil: () => {} };
      }
    })();
    return options.fallbackFetch(c.req.raw, c.env ?? {}, execCtx);
  });

  return app;
}
