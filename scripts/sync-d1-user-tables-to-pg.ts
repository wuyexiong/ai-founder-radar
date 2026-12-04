import { config } from "dotenv";
import postgres from "postgres";
import { resolveCliD1Executor } from "../src/db/d1-cli";

config({ path: ".env.local" });

function normalizePgUrl(rawUrl: string): string {
  const unbracketed = rawUrl
    .trim()
    .replace(/^(postgresql:\/\/[^:]+:)\[([^\]]+)\](@.+)$/, "$1$2$3");
  try {
    const parsed = new URL(unbracketed);
    parsed.searchParams.delete("channel_binding");
    parsed.searchParams.delete("pgbouncer");
    return parsed.toString();
  } catch {
    return unbracketed;
  }
}

function shouldUsePgTls(cleanUrl: string): boolean {
  try {
    const parsed = new URL(cleanUrl);
    if (parsed.searchParams.has("sslmode")) return false;
    const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    return host !== "localhost" && host !== "127.0.0.1" && host !== "::1";
  } catch {
    return false;
  }
}

interface D1SubscriberRow {
  id: string;
  email: string;
  locale: string;
  status: string;
  unsubscribe_token: string;
  confirm_token: string | null;
  confirm_sent_at: string | null;
  confirmed_at: string | null;
  signup_ip_hash: string | null;
  last_sent_date: string | null;
  created_at: string;
  updated_at: string;
}

interface D1FeedbackRow {
  id: string;
  type: string;
  message: string;
  contact: string | null;
  page_path: string;
  locale: string;
  status: string;
  submitter_ip_hash: string | null;
  created_at: string;
}

/**
 * Emergency rollback compliance sync (7-day canary window):
 * Syncs `newsletter_subscribers` (confirmations, `unsubscribed` opt-outs, `last_sent_date`)
 * and `user_feedback` from remote Cloudflare D1 back to Supabase PostgreSQL in ~3s.
 */
async function main() {
  const dbUrl = process.env.DATABASE_URL?.trim();
  if (!dbUrl) {
    console.error("❌ 缺少 DATABASE_URL，无法向 Supabase 回灌用户表状态。");
    process.exit(1);
  }

  const useLocal = process.argv.includes("--local");
  const d1 = resolveCliD1Executor({ remote: !useLocal });
  if (!d1) {
    console.error("❌ 无法初始化 D1 执行器。");
    process.exit(1);
  }

  console.log(
    `🔄 正在从 ${useLocal ? "本地" : "远端"} Cloudflare D1 读取最新订阅与反馈状态...`
  );
  const [subsRes, fbRes] = await Promise.all([
    d1.query<D1SubscriberRow>(
      "SELECT * FROM newsletter_subscribers ORDER BY updated_at ASC"
    ),
    d1.query<D1FeedbackRow>(
      "SELECT * FROM user_feedback ORDER BY created_at ASC"
    ),
  ]);

  const cleanUrl = normalizePgUrl(dbUrl);
  const sql = postgres(cleanUrl, {
    max: 2,
    prepare: false,
    fetch_types: false,
    connect_timeout: 15,
    idle_timeout: 10,
    ...(shouldUsePgTls(cleanUrl) ? { ssl: "require" as const } : {}),
  });

  try {
    let syncedSubs = 0;
    for (const sub of subsRes.results) {
      await sql`
        INSERT INTO newsletter_subscribers (
          id, email, locale, status, unsubscribe_token, confirm_token,
          confirm_sent_at, confirmed_at, signup_ip_hash, last_sent_date,
          created_at, updated_at
        ) VALUES (
          ${sub.id},
          ${sub.email},
          ${sub.locale},
          ${sub.status},
          ${sub.unsubscribe_token},
          ${sub.confirm_token},
          ${sub.confirm_sent_at ? new Date(sub.confirm_sent_at) : null},
          ${sub.confirmed_at ? new Date(sub.confirmed_at) : null},
          ${sub.signup_ip_hash},
          ${sub.last_sent_date},
          ${new Date(sub.created_at)},
          ${new Date(sub.updated_at)}
        )
        ON CONFLICT (email) DO UPDATE SET
          locale = EXCLUDED.locale,
          status = CASE
            WHEN newsletter_subscribers.status = 'unsubscribed' OR EXCLUDED.status = 'unsubscribed'
              THEN 'unsubscribed'
            WHEN EXCLUDED.updated_at >= newsletter_subscribers.updated_at
              THEN EXCLUDED.status
            ELSE newsletter_subscribers.status
          END,
          unsubscribe_token = EXCLUDED.unsubscribe_token,
          confirm_token = EXCLUDED.confirm_token,
          confirm_sent_at = COALESCE(EXCLUDED.confirm_sent_at, newsletter_subscribers.confirm_sent_at),
          confirmed_at = COALESCE(EXCLUDED.confirmed_at, newsletter_subscribers.confirmed_at),
          signup_ip_hash = COALESCE(EXCLUDED.signup_ip_hash, newsletter_subscribers.signup_ip_hash),
          last_sent_date = GREATEST(newsletter_subscribers.last_sent_date, EXCLUDED.last_sent_date),
          updated_at = GREATEST(newsletter_subscribers.updated_at, EXCLUDED.updated_at)
      `;
      syncedSubs += 1;
    }

    let syncedFb = 0;
    for (const fb of fbRes.results) {
      await sql`
        INSERT INTO user_feedback (
          id, type, message, contact, page_path, locale, status, submitter_ip_hash, created_at
        ) VALUES (
          ${fb.id},
          ${fb.type},
          ${fb.message},
          ${fb.contact},
          ${fb.page_path},
          ${fb.locale},
          ${fb.status},
          ${fb.submitter_ip_hash},
          ${new Date(fb.created_at)}
        )
        ON CONFLICT (id) DO UPDATE SET
          status = EXCLUDED.status
      `;
      syncedFb += 1;
    }

    console.log(
      `✅ D1 -> Supabase 用户状态合规回灌完成！(newsletter_subscribers=${syncedSubs} 条，user_feedback=${syncedFb} 条；所有 unsubscribed 状态已严格锁定)`
    );
  } finally {
    await sql.end({ timeout: 2 });
  }
}

main().catch((err) => {
  console.error(
    "❌ 回灌失败:",
    err instanceof Error ? err.message : String(err)
  );
  process.exit(1);
});
