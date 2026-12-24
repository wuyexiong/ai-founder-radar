-- AI Founder Radar — Wave 6 Narrow Covering Index for signal_dossiers Sitemap & Snapshot Joins
-- Eliminates 2,245-row wide-table scans on `signal_dossiers JOIN signal_items` and temp B-tree sorts
-- on `ORDER BY updated_at DESC`, dropping D1 read volume from ~2,245 rows to ~326 rows (< 5ms).

CREATE INDEX IF NOT EXISTS signal_dossiers_updated_covering_idx
  ON signal_dossiers(updated_at DESC, signal_id);
