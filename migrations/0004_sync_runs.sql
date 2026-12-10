-- AI Founder Radar — Sync Health Audit & Silent Source Outage Detection
-- 1. Persists per-run sync telemetry and 8-source breakdown (`quota`, `fetched`, `inserted`) in D1.
-- 2. Enables offline detection of core sources returning 0 items across >= 2 consecutive active days.

CREATE TABLE IF NOT EXISTS sync_runs (
  id TEXT PRIMARY KEY,
  date_key TEXT NOT NULL,
  run_mode TEXT NOT NULL DEFAULT 'primary',
  status TEXT NOT NULL DEFAULT 'ok',
  scanned_count INTEGER NOT NULL DEFAULT 0,
  fetched_count INTEGER NOT NULL DEFAULT 0,
  selected_count INTEGER NOT NULL DEFAULT 0,
  llm_attempted INTEGER NOT NULL DEFAULT 0,
  llm_failed INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  source_breakdown_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(source_breakdown_json)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS sync_runs_date_created_idx
  ON sync_runs(date_key DESC, created_at DESC);
