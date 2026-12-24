#!/usr/bin/env node
import { config } from "dotenv";
import { resolveCliD1Executor } from "../src/db/d1-cli";
import { rescuePendingNewsletterConfirmations } from "../src/lib/submission-review";

config({ path: ".env.local" });

async function main() {
  const argv = process.argv.slice(2);
  const local = argv.includes("--local");
  const dryRun = argv.includes("--dry-run");

  const d1 = resolveCliD1Executor({ remote: !local });
  if (!d1) {
    console.error("❌ 无法初始化 D1 连接。");
    process.exit(1);
  }

  const res = await rescuePendingNewsletterConfirmations({
    d1,
    dryRun,
    env: process.env as unknown as Record<string, unknown>,
  });

  if (dryRun) {
    console.log(
      `🔎 [Dry-Run] 发现 ${res.scanned} 位因未配 RESEND_API_KEY 滞留在 pending (confirm_sent_at IS NULL) 的订阅用户。`
    );
  } else {
    console.log(
      `📬 已完成待确认订阅补发：扫描=${res.scanned}, 成功发送=${res.sent}, 失败=${res.failed}`
    );
  }
}

main().catch((err) => {
  console.error("❌ 订阅确认补发失败:", err instanceof Error ? err.message : err);
  process.exit(1);
});
