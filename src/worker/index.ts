import {
  createRadarWorkerGateway,
  type ExecutionContextLike,
  handleRadarScheduled,
  type ScheduledControllerLike,
} from "@/worker/gateway";
import type { WorkerEnv } from "@/worker/types";

const IS_DEV = Boolean(
  (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV
);

interface AstroServerEntry {
  fetch(
    req: Request,
    workerEnv: WorkerEnv,
    execCtx: ExecutionContextLike
  ): Promise<Response>;
}

let astroServerPromise: Promise<AstroServerEntry> | null = null;

function loadAstroServer(): Promise<AstroServerEntry> {
  if (!astroServerPromise) {
    astroServerPromise = import("@astrojs/cloudflare/entrypoints/server").then(
      (mod) => mod.default as unknown as AstroServerEntry
    );
  }
  return astroServerPromise;
}

const gateway = createRadarWorkerGateway({
  isDev: IS_DEV,
  fallbackFetch: async (request, env, ctx) => {
    const astroServer = await loadAstroServer();
    return astroServer.fetch(request, env, ctx);
  },
});

export default {
  fetch(
    request: Request,
    env: WorkerEnv,
    ctx: ExecutionContextLike
  ): Promise<Response> {
    return gateway.fetch(request, env, ctx);
  },
  scheduled(
    controller: ScheduledControllerLike,
    env: WorkerEnv,
    ctx: ExecutionContextLike
  ): Promise<void> {
    return handleRadarScheduled(controller, env, ctx);
  },
};
