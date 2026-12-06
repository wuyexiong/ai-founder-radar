-- AI Founder Radar — D1 rows_read Optimization (P0 + P1 + P2)
-- 1. Single-row pre-aggregated corpus metadata (`corpus_meta`) eliminates O(N) full-index percentile scans,
--    40-row hub_stats temp-sort reads, and 6x-amplified sitemap window-function CTEs on Worker SSR.
-- 2. Partial index on empty `seo_slug` eliminates full-table scans during offline sync metadata checks.
-- 3. `hub_stats(signal_count DESC)` eliminates `USE TEMP B-TREE` on fallback hub directory queries.
-- 4. Partial index on revenue `(date_key DESC, score DESC)` bounds 7-day weekly revenue leader queries.

CREATE TABLE IF NOT EXISTS corpus_meta (
  meta_key TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload_json)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS signal_items_missing_seo_slug_idx
  ON signal_items(id)
  WHERE seo_slug = '';

CREATE INDEX IF NOT EXISTS hub_stats_count_idx
  ON hub_stats(signal_count DESC);

CREATE INDEX IF NOT EXISTS signal_items_revenue_date_score_idx
  ON signal_items(date_key DESC, score DESC)
  WHERE category = 'revenue' OR metric_type = 'revenue';
