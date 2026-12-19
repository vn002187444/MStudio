-- Wave 3 Migration for MStudio (BKNS SQLite + Cloudflare D1)
-- Adds UAPP v2.1 RICH_HTML, source_origin, multi-source citations, takeaways, FAQs, and canonical_url.

ALTER TABLE articles ADD COLUMN render_mode TEXT NOT NULL DEFAULT 'MARKDOWN';
ALTER TABLE articles ADD COLUMN raw_html_url TEXT;
ALTER TABLE articles ADD COLUMN source_origin TEXT NOT NULL DEFAULT 'INTERNATIONAL';
ALTER TABLE articles ADD COLUMN sources_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE articles ADD COLUMN takeaways_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE articles ADD COLUMN faqs_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE articles ADD COLUMN canonical_url TEXT;

ALTER TABLE autoseo_articles ADD COLUMN render_mode TEXT NOT NULL DEFAULT 'MARKDOWN';
ALTER TABLE autoseo_articles ADD COLUMN raw_html_url TEXT;
ALTER TABLE autoseo_articles ADD COLUMN source_origin TEXT NOT NULL DEFAULT 'INTERNATIONAL';
ALTER TABLE autoseo_articles ADD COLUMN sources_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE autoseo_articles ADD COLUMN takeaways_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE autoseo_articles ADD COLUMN faqs_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE autoseo_articles ADD COLUMN canonical_url TEXT;

CREATE INDEX IF NOT EXISTS idx_articles_render_source
  ON articles (category_id, source_origin, published_at DESC);
