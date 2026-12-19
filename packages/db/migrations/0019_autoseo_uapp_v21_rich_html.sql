-- Wave 3 Migration for MStudio (Cloudflare D1 + BKNS SQLite articles table)
-- Adds UAPP v2.1 RICH_HTML, source_origin, multi-source citations, takeaways, and FAQs.
-- Note: articles.canonical_url already exists from 0013; autoseo_articles is managed by bkns-api/app.js.

ALTER TABLE articles ADD COLUMN render_mode TEXT NOT NULL DEFAULT 'MARKDOWN';
ALTER TABLE articles ADD COLUMN raw_html_url TEXT;
ALTER TABLE articles ADD COLUMN source_origin TEXT NOT NULL DEFAULT 'INTERNATIONAL';
ALTER TABLE articles ADD COLUMN sources_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE articles ADD COLUMN takeaways_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE articles ADD COLUMN faqs_json TEXT NOT NULL DEFAULT '[]';

CREATE INDEX IF NOT EXISTS idx_articles_render_source
  ON articles (category_id, source_origin, published_at DESC);
