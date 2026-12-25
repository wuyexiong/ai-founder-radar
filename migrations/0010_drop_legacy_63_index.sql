-- AI Founder Radar — Wave 7 Drop Superseded >= 6.3 Sitemap Covering Index
-- `0008_growth_cadence_badge_seo.sql` introduced `signal_items_indexable_v2_covering_idx` (`WHERE score >= 8.0 AND seo_slug != ''`).
-- Zero runtime or offline queries use the legacy `>= 6.3` covering index, which otherwise amplifies `rows_written` on 100% of ingested signals.

DROP INDEX IF EXISTS signal_items_indexable_covering_idx;
