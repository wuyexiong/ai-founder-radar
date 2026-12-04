-- AI Founder Radar — Cloudflare D1 Schema (SQLite + FTS5)
-- Rules:
-- 1. All timestamps use UTC ISO-8601 ('%Y-%m-%dT%H:%M:%fZ') to guarantee ASCII byte-order sliding-window comparisons.
-- 2. All JSON columns enforce CHECK (json_valid(...)) to prevent D1 ERROR 9015 on json_extract().
-- 3. Composite indexes use (date_key DESC, score DESC) to eliminate USE TEMP B-TREE.
-- 4. signal_fts aligns 1:1 by integer rowid with signal_items (O(1) point deletes/joins, zero full-table scans).

CREATE TABLE IF NOT EXISTS signal_items (
  id TEXT PRIMARY KEY,
  date_key TEXT NOT NULL,
  title_zh TEXT NOT NULL,
  title_orig TEXT NOT NULL,
  category TEXT NOT NULL,
  what_it_is TEXT NOT NULL,
  business_signal TEXT NOT NULL,
  indie_takeaway TEXT NOT NULL,
  metrics_badge TEXT NOT NULL,
  metric_type TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags_json)),
  topics_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(topics_json)),
  seo_slug TEXT NOT NULL DEFAULT '',
  translations_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(translations_json)),
  score REAL NOT NULL DEFAULT 7.5,
  is_top_pick INTEGER NOT NULL DEFAULT 0,
  source_platform TEXT NOT NULL,
  source_sublabel TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL,
  published_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS signal_items_source_url_idx
  ON signal_items(source_url);

CREATE INDEX IF NOT EXISTS signal_items_date_score_idx
  ON signal_items(date_key DESC, score DESC);

CREATE INDEX IF NOT EXISTS signal_items_category_date_score_idx
  ON signal_items(category, date_key DESC, score DESC);

CREATE INDEX IF NOT EXISTS signal_items_platform_date_score_idx
  ON signal_items(source_platform, date_key DESC, score DESC);

CREATE INDEX IF NOT EXISTS signal_items_revenue_score_date_idx
  ON signal_items(score DESC, date_key DESC)
  WHERE category = 'revenue' OR metric_type = 'revenue';

CREATE INDEX IF NOT EXISTS signal_items_indexable_covering_idx
  ON signal_items(date_key DESC, score DESC, id, seo_slug)
  WHERE score >= 6.3 AND seo_slug != '';

CREATE TABLE IF NOT EXISTS signal_topics (
  topic_slug TEXT NOT NULL,
  date_key TEXT NOT NULL,
  score REAL NOT NULL,
  signal_id TEXT NOT NULL,
  PRIMARY KEY (topic_slug, date_key DESC, score DESC, signal_id)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_signal_topics_signal
  ON signal_topics(signal_id);

CREATE VIRTUAL TABLE IF NOT EXISTS signal_fts USING fts5(
  signal_id UNINDEXED,
  title_zh,
  title_orig,
  what_it_is,
  business_signal,
  indie_takeaway,
  metrics_badge,
  source_sublabel,
  tags_text,
  en_text,
  zh_tw_text,
  ja_text,
  cjk_bigrams,
  tokenize = "unicode61 tokenchars '$+#@_'"
);

CREATE TABLE IF NOT EXISTS hub_stats (
  hub_key TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  slug TEXT NOT NULL,
  signal_count INTEGER NOT NULL DEFAULT 0,
  revenue_count INTEGER NOT NULL DEFAULT 0,
  last_modified_date TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS hub_stats_kind_count_idx
  ON hub_stats(kind, signal_count DESC);

CREATE TABLE IF NOT EXISTS daily_stats (
  date_key TEXT PRIMARY KEY,
  scanned_count INTEGER NOT NULL DEFAULT 0,
  selected_count INTEGER NOT NULL DEFAULT 0,
  estimated_read_minutes INTEGER NOT NULL DEFAULT 5,
  summary_note TEXT NOT NULL DEFAULT '',
  summary_translations_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(summary_translations_json)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  static_deployed_at TEXT,
  us_night_checked_at TEXT
);

CREATE TABLE IF NOT EXISTS newsletter_subscribers (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'en',
  status TEXT NOT NULL DEFAULT 'pending',
  unsubscribe_token TEXT NOT NULL,
  confirm_token TEXT,
  confirm_sent_at TEXT,
  confirmed_at TEXT,
  signup_ip_hash TEXT,
  last_sent_date TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS newsletter_subscribers_email_idx
  ON newsletter_subscribers(email);

CREATE UNIQUE INDEX IF NOT EXISTS newsletter_subscribers_token_idx
  ON newsletter_subscribers(unsubscribe_token);

CREATE INDEX IF NOT EXISTS newsletter_subscribers_confirm_token_idx
  ON newsletter_subscribers(confirm_token);

CREATE INDEX IF NOT EXISTS newsletter_subscribers_ip_updated_idx
  ON newsletter_subscribers(signup_ip_hash, updated_at DESC);

CREATE INDEX IF NOT EXISTS newsletter_subscribers_status_idx
  ON newsletter_subscribers(status);

CREATE TABLE IF NOT EXISTS user_feedback (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL DEFAULT 'suggestion',
  message TEXT NOT NULL,
  contact TEXT,
  page_path TEXT NOT NULL DEFAULT '/',
  locale TEXT NOT NULL DEFAULT 'en',
  status TEXT NOT NULL DEFAULT 'open',
  submitter_ip_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS user_feedback_status_created_idx
  ON user_feedback(status, created_at DESC);

CREATE INDEX IF NOT EXISTS user_feedback_type_idx
  ON user_feedback(type);

CREATE INDEX IF NOT EXISTS user_feedback_ip_created_idx
  ON user_feedback(submitter_ip_hash, created_at DESC);
