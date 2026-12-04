import astroServer from "@astrojs/cloudflare/entrypoints/server";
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

const gateway = createRadarWorkerGateway({
  isDev: IS_DEV,
  fallbackFetch: (request, env, ctx) =>
    (
      astroServer as unknown as {
        fetch(
          req: Request,
          workerEnv: WorkerEnv,
          execCtx: ExecutionContextLike
        ): Promise<Response>;
      }
    ).fetch(request, env, ctx),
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
