-- AI Founder Radar — Auto-Generated Weekly Verified Revenue Reports
-- 1. Stores 1 immutable row per completed ISO week (`YYYY-Www`, Monday..Sunday) precomputed offline in GitHub Actions.
-- 2. Primary key `week_key` is lexicographically chronological (`2026-W49` > `2026-W48`), so `ORDER BY week_key DESC`
--    uses the PK index directly with zero secondary indexes and zero write amplification.
-- 3. All JSON columns enforce `CHECK (json_valid(...))` and timestamps default to UTC ISO-8601.

CREATE TABLE IF NOT EXISTS weekly_revenue_reports (
  week_key TEXT PRIMARY KEY CHECK (week_key GLOB '[0-9][0-9][0-9][0-9]-W[0-9][0-9]'),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  active_days INTEGER NOT NULL DEFAULT 0,
  total_revenue_signals INTEGER NOT NULL DEFAULT 0,
  disclosed_usd_count INTEGER NOT NULL DEFAULT 0,
  indie_count INTEGER NOT NULL DEFAULT 0,
  scale_count INTEGER NOT NULL DEFAULT 0,
  appstore_count INTEGER NOT NULL DEFAULT 0,
  indie_median_mrr_usd REAL,
  top_monthly_usd REAL,
  report_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(report_json)),
  editorial_translations_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(editorial_translations_json)),
  editorial_source TEXT NOT NULL DEFAULT 'fallback' CHECK (editorial_source IN ('llm', 'fallback')),
  generated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
