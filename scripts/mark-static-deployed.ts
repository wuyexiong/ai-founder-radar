import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { config } from "dotenv";
import { resolveCliD1Executor } from "../src/db/d1-cli";
import {
  SYNC_OUTCOME_PATH,
  type SyncOutcomeFile,
} from "../src/lib/build-snapshot";
import { getShanghaiDateKey } from "../src/lib/sync-schedule";

config({ path: ".env.local" });

async function main() {
  const useLocal = process.argv.includes("--local");
  const explicitDateArg = process.argv
    .find((a) => a.startsWith("--date="))
    ?.slice("--date=".length)
    .trim();

  let targetDateKey = explicitDateArg || "";
  const outcomePath = resolve(process.cwd(), SYNC_OUTCOME_PATH);
  if (!targetDateKey && existsSync(outcomePath)) {
    try {
      const outcome = JSON.parse(
        readFileSync(outcomePath, "utf8")
      ) as SyncOutcomeFile;
      if (outcome.dateKey) {
        targetDateKey = outcome.dateKey;
      }
    } catch {
      // ignore invalid sync-outcome.json
    }
  }
  if (!targetDateKey) {
    targetDateKey = getShanghaiDateKey();
  }

  const d1 = resolveCliD1Executor({ remote: useLocal ? false : true });
  if (!d1) {
    throw new Error("无法解析 D1 执行器，无法更新 static_deployed_at");
  }

  const nowIso = new Date().toISOString();

  // Ensure static_deployed_at is >= updated_at on both targetDateKey and any earlier undeployed daily_stats rows
  await d1.run(
    `UPDATE daily_stats
     SET static_deployed_at = CASE
       WHEN updated_at > ?1 THEN updated_at
       ELSE ?1
     END
     WHERE date_key = ?2
        OR static_deployed_at IS NULL
        OR static_deployed_at < updated_at`,
    [nowIso, targetDateKey]
  );

  console.log(
    `✅ 已在 Cloudflare D1 回写 daily_stats.static_deployed_at (${targetDateKey} -> ${nowIso})`
  );
}

main().catch((err) => {
  console.error(
    "❌ 回写 static_deployed_at 失败:",
    err instanceof Error ? err.message : String(err)
  );
  process.exit(1);
});
