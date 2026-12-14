-- AI Founder Radar — Founder Product Submissions & Featured Sponsorship Channel
-- 1. Stores free community product submissions with strict field-length & enum CHECK constraints.
-- 2. Uses UTC ISO-8601 defaults for exact ASCII sliding-window IP rate limits on (submitter_ip_hash, created_at DESC).
-- 3. Strictly additive; preserves all existing tables and indexes untouched.

CREATE TABLE IF NOT EXISTS product_submissions (
  id TEXT PRIMARY KEY,
  product_name TEXT NOT NULL CHECK (length(trim(product_name)) BETWEEN 2 AND 120),
  product_url TEXT NOT NULL CHECK (length(trim(product_url)) BETWEEN 8 AND 500),
  tagline TEXT NOT NULL CHECK (length(trim(tagline)) BETWEEN 8 AND 280),
  metrics_proof TEXT NOT NULL DEFAULT '' CHECK (length(metrics_proof) <= 400),
  contact_email TEXT NOT NULL CHECK (length(trim(contact_email)) BETWEEN 5 AND 254),
  tier TEXT NOT NULL DEFAULT 'free' CHECK (tier IN ('free', 'featured')),
  locale TEXT NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'zh', 'zh-TW', 'ja')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'featured', 'rejected')),
  submitter_ip_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS product_submissions_status_created_idx
  ON product_submissions(status, created_at DESC);

CREATE INDEX IF NOT EXISTS product_submissions_ip_created_idx
  ON product_submissions(submitter_ip_hash, created_at DESC);
