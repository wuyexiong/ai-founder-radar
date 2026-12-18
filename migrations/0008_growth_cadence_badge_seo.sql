-- AI Founder Radar — Wave 5 High-ROI Growth & SEO Pruning Schema Upgrade
-- 1. Newsletter cadence preference (`daily` | `weekly`, default `daily` for 100% backwards compatibility).
-- 2. Founder badge backlink fast-track URL on `product_submissions` (additive, default `''`).
-- 3. Narrow covering partial index for high-conviction Sitemap pruning (`score >= 8.0 AND seo_slug != ''`),
--    cutting thin Layer-A pages (~45% of corpus) out of Sitemaps while preserving USING COVERING INDEX zero-temp-B-tree reads.

ALTER TABLE newsletter_subscribers
  ADD COLUMN cadence TEXT NOT NULL DEFAULT 'daily' CHECK (cadence IN ('daily', 'weekly'));

ALTER TABLE product_submissions
  ADD COLUMN badge_url TEXT NOT NULL DEFAULT '' CHECK (length(badge_url) <= 500);

CREATE INDEX IF NOT EXISTS signal_items_indexable_v2_covering_idx
  ON signal_items(date_key DESC, score DESC, id, seo_slug)
  WHERE score >= 8.0 AND seo_slug != '';
