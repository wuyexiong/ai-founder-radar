#!/usr/bin/env node
import { config } from "dotenv";
import { resolveCliD1Executor } from "../src/db/d1-cli";
import {
  approveAndPublishSubmission,
  buildIpRootDomainCounts,
  classifySubmissionAuthenticity,
  type ProductSubmissionRecord,
} from "../src/lib/submission-review";

config({ path: ".env.local" });

function parseArgs(argv: readonly string[]) {
  let statusFilter = "pending";
  let limit = 40;
  let local = false;
  let noLlm = false;
  let noEmail = false;
  let scoreOverride: number | undefined;
  let approveId: string | null = null;
  let featureId: string | null = null;
  let rejectId: string | null = null;

  for (const arg of argv) {
    if (arg === "--local") local = true;
    else if (arg === "--no-llm") noLlm = true;
    else if (arg === "--no-email") noEmail = true;
    else if (arg.startsWith("--status=")) {
      statusFilter = arg.slice("--status=".length).trim().toLowerCase();
    } else if (arg.startsWith("--limit=")) {
      const n = Number.parseInt(arg.slice("--limit=".length), 10);
      if (Number.isFinite(n) && n >= 1 && n <= 200) limit = n;
    } else if (arg.startsWith("--score=")) {
      const s = Number.parseFloat(arg.slice("--score=".length));
      if (Number.isFinite(s)) scoreOverride = s;
    } else if (arg.startsWith("--approve=")) {
      approveId = arg.slice("--approve=".length).trim();
    } else if (arg.startsWith("--feature=")) {
      featureId = arg.slice("--feature=".length).trim();
    } else if (arg.startsWith("--reject=")) {
      rejectId = arg.slice("--reject=".length).trim();
    }
  }

  return {
    statusFilter,
    limit,
    local,
    noLlm,
    noEmail,
    scoreOverride,
    approveId,
    featureId,
    rejectId,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const d1 = resolveCliD1Executor({ remote: !args.local });
  if (!d1) {
    console.error("❌ 无法初始化 D1 连接，请检查 wrangler 登录态或 --local 数据库。");
    process.exit(1);
  }

  if (args.rejectId) {
    const res = await d1.run(
      `UPDATE product_submissions SET status = 'rejected' WHERE id = ?1`,
      [args.rejectId]
    );
    console.log(
      `🗑️ 已将投稿 ${args.rejectId} 标记为 rejected (changes=${res.meta?.changes ?? 0})。`
    );
    return;
  }

  if (args.approveId || args.featureId) {
    const targetId = (args.featureId ?? args.approveId)!;
    const mode = args.featureId ? "featured" : "approved";
    console.log(`🚀 正在审核并发布投稿 ${targetId} (mode=${mode})...`);
    const outcome = await approveAndPublishSubmission({
      d1,
      submissionId: targetId,
      mode,
      useLlm: !args.noLlm,
      sendEmail: !args.noEmail,
      scoreOverride: args.scoreOverride,
      env: process.env as unknown as Record<string, unknown>,
    });
    console.log(
      `✅ 已发布「${outcome.submission.product_name}」 -> signal_id=${outcome.signalId}, slug=${outcome.seoSlug} (LLM=${outcome.usedLlm ? "yes" : "fallback"}, Email=${outcome.emailSent ? "sent" : "skipped_no_resend_key"})`
    );
    return;
  }

  const allRes = await d1.query<ProductSubmissionRecord>(
    args.statusFilter === "all"
      ? `SELECT id, product_name, product_url, tagline, metrics_proof, badge_url,
                contact_email, tier, locale, status, submitter_ip_hash, created_at
         FROM product_submissions
         ORDER BY created_at DESC
         LIMIT ?1`
      : `SELECT id, product_name, product_url, tagline, metrics_proof, badge_url,
                contact_email, tier, locale, status, submitter_ip_hash, created_at
         FROM product_submissions
         WHERE status = ?1
         ORDER BY created_at DESC
         LIMIT ?2`,
    args.statusFilter === "all" ? [args.limit] : [args.statusFilter, args.limit]
  );

  const rows = allRes.results;
  const ipCounts = buildIpRootDomainCounts(rows);
  const summary: Record<string, number> = {
    verified_founder: 0,
    indie_founder: 0,
    sandbox_demo: 0,
    directory_agency: 0,
  };

  console.log(
    `\n📋 AI Founder Radar 投稿审核队列 (${args.local ? "LOCAL" : "REMOTE"}, status=${args.statusFilter}, 共 ${rows.length} 条)`
  );
  console.log("────────────────────────────────────────────────────────────────────────");

  for (const r of rows) {
    const verdict = classifySubmissionAuthenticity(r, ipCounts);
    summary[verdict.kind] = (summary[verdict.kind] ?? 0) + 1;
    console.log(
      `• [${r.created_at.slice(0, 16).replace("T", " ")} UTC] ${verdict.badge} [${r.status}/${r.locale}/${r.tier}] ${r.product_name}`
    );
    console.log(`  URL: ${r.product_url}`);
    console.log(
      `  ID:  ${r.id} | 判定依据: ${verdict.reason}${r.metrics_proof ? ` | 证明: ${r.metrics_proof.slice(0, 80)}` : ""}`
    );
    console.log(`  简介: ${r.tagline.slice(0, 110)}`);
  }

  console.log("────────────────────────────────────────────────────────────────────────");
  console.log(
    `📊 真伪分层汇总: ✅高可信创始人=${summary.verified_founder} | 👤独立开发者=${summary.indie_founder} | ⚠️临时预览域=${summary.sandbox_demo} | 🤖批量代投=${summary.directory_agency}`
  );
  console.log(
    `💡 审核命令示例: npm run submissions:review -- --approve=<ID>  (或 --feature=<ID> / --reject=<ID>)\n`
  );
}

main().catch((err) => {
  console.error("❌ 投稿审核执行失败:", err instanceof Error ? err.message : err);
  process.exit(1);
});
