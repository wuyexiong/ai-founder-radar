-- AI Founder Radar — Search Keyword / Niche Tracking Preference on Newsletter Subscribers
-- Additive column with empty-string default and bounded length (<= 80 chars) for 100% backwards compatibility.

ALTER TABLE newsletter_subscribers
  ADD COLUMN interest_query TEXT NOT NULL DEFAULT '' CHECK (length(interest_query) <= 80);
