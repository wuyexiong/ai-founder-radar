-- AI Founder Radar — Wave 2 D1 Index & Write-Amplification Optimization
-- 1. Partial covering index for daily confirmation email quota check (eliminates `SCAN newsletter_subscribers`).
-- 2. Drop 4 unused secondary indexes that amplify `rows_written` on `hub_stats` refresh and feedback inserts.

CREATE INDEX IF NOT EXISTS newsletter_subscribers_confirm_sent_idx
  ON newsletter_subscribers(confirm_sent_at DESC)
  WHERE confirm_sent_at IS NOT NULL;

DROP INDEX IF EXISTS hub_stats_kind_count_idx;
DROP INDEX IF EXISTS hub_stats_count_idx;
DROP INDEX IF EXISTS user_feedback_type_idx;
DROP INDEX IF EXISTS user_feedback_status_created_idx;
