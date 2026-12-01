import { isWorkersRuntime } from "@/db";

export async function register() {
  // Cloudflare Workers 严禁在全局启动阶段建立跨请求 TCP 连接；仅在常驻 Node.js 进程模式下执行预热
  if (
    !isWorkersRuntime() &&
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.NEXT_PHASE !== "phase-production-build" &&
    process.env.NODE_ENV !== "test"
  ) {
    const { warmRadarCorpusOnStartup } = await import("@/lib/signals-repo");
    void warmRadarCorpusOnStartup();
  }
}
