export async function register() {
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.NEXT_PHASE !== "phase-production-build" &&
    process.env.NODE_ENV !== "test"
  ) {
    const { warmRadarCorpusOnStartup } = await import("@/lib/signals-repo");
    void warmRadarCorpusOnStartup();
  }
}
