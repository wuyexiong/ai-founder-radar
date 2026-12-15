-- AI Founder Radar — Deep Commercial Dossiers for Signal Detail Pages
-- Rules:
-- 1. Isolated wide table keyed by `signal_id` (PK) so homepage, hub, archive, FTS5 search,
--    RSS, and sitemap queries against `signal_items` pay ZERO extra bytes or rows_read.
-- 2. Signal detail SSR performs a single O(1) PK lookup (+1 row_read) inside `env.DB.batch([...])`,
--    selecting ONLY the requested locale's JSON column + `metrics_json`.
-- 3. Traditional Chinese (`dossier_zh_tw_json`) is precomputed offline via `opencc-js` in GitHub Actions.
-- 4. All JSON columns enforce `CHECK (json_valid(...))` and timestamps use UTC ISO-8601.

CREATE TABLE IF NOT EXISTS signal_dossiers (
  signal_id TEXT PRIMARY KEY,
  dossier_zh_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(dossier_zh_json)),
  dossier_en_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(dossier_en_json)),
  dossier_ja_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(dossier_ja_json)),
  dossier_zh_tw_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(dossier_zh_tw_json)),
  metrics_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metrics_json)),
  source_version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
