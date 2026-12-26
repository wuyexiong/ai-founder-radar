import type { Hono } from "hono";
import type { HonoAppEnv } from "@/worker/types";
import { registerFeedbackRoutes } from "./api/feedback";
import { registerNewsletterRoutes } from "./api/newsletter";
import { registerOpsAndRevalidateRoutes } from "./api/ops-and-revalidate";
import { registerSignalsAndSearchRoutes } from "./api/signals-and-search";
import { registerSubmissionsRoutes } from "./api/submissions";

export {
  registerFeedbackRoutes,
  registerNewsletterRoutes,
  registerOpsAndRevalidateRoutes,
  registerSignalsAndSearchRoutes,
  registerSubmissionsRoutes,
};
export {
  type BoundedJsonResult,
  type ClientIpIdentity,
  escapeHtml,
  HTML_NO_STORE_HEADERS,
  htmlNoStoreResponse,
  isHoneypotTriggered,
  jsonBodyErrorResponse,
  NO_STORE_HEADERS,
  readBoundedJsonBody,
  resolveClientIpIdentity,
  resolvePreferredRequestLocale,
  resolveRequestOrigins,
  SAFE_TOKEN_RE,
  SEARCH_CACHE_HEADERS,
  toRecordPayload,
} from "./api/shared";

/**
 * Registers all `/api/*` Worker routes on `app` in the exact deterministic route order.
 */
export function registerApiRoutes(app: Hono<HonoAppEnv>): void {
  registerSignalsAndSearchRoutes(app);
  registerNewsletterRoutes(app);
  registerFeedbackRoutes(app);
  registerSubmissionsRoutes(app);
  registerOpsAndRevalidateRoutes(app);
}
