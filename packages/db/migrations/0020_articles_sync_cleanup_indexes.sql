-- Articles sync & TTL cleanup performance indexes
-- Applied directly to D1 mstudio_dev on 2026-12-28 to eliminate 42k-row full scans.

CREATE INDEX IF NOT EXISTS idx_articles_updated_at ON articles (updated_at);
CREATE INDEX IF NOT EXISTS idx_articles_created_at ON articles (created_at);
CREATE INDEX IF NOT EXISTS idx_articles_status_created_id ON articles (status, created_at ASC, id ASC);
