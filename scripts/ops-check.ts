#!/usr/bin/env node
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { config } from "dotenv";
import { runOpsCheck } from "./ops/runner";

config({ path: ".env.local" });

export {
  ALL_OPS_SECTIONS,
  calcDeltaPct,
  deriveRootZoneName,
  formatBeijingTime,
  formatBytes,
  formatPct,
  parseSourceBreakdownZeroes,
  stripJsonComments,
  summarizeSql,
  type D1HealthSnapshot,
  type D1InsightRow,
  type FeedbackAndNewsletterSnapshot,
  type FeedbackRow,
  type OpsCheckArgs,
  type OpsCheckReport,
  type OpsSection,
  type ProductSubmissionRow,
  type SubmissionsSnapshot,
  type SyncRunRow,
  type SyncRunsSnapshot,
  type TrafficSnapshot,
  type WranglerProjectMeta,
} from "./ops/types-and-http";

export {
  loadWranglerProjectMeta,
  parseOpsArgs,
  runOpsCheck,
} from "./ops/runner";

const isEntrypoint =
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isEntrypoint) {
  runOpsCheck().catch((err) => {
    console.error(
      "❌ ops-check 执行失败:",
      err instanceof Error ? err.message : String(err)
    );
    process.exit(1);
  });
}
