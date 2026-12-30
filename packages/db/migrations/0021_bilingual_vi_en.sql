-- Wave B: Bilingual VI/EN foundation for MStudio Channel
-- Adds translations_json + has_en on articles, label_en on categories,
-- and a covering index for English edition feeds.

ALTER TABLE articles ADD COLUMN translations_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE articles ADD COLUMN has_en INTEGER NOT NULL DEFAULT 0;
ALTER TABLE categories ADD COLUMN label_en TEXT;

CREATE INDEX IF NOT EXISTS idx_articles_has_en_updated
  ON articles (has_en, status, updated_at DESC);

UPDATE categories SET label_en = 'Latest' WHERE slug = 'moi-nhat' AND label_en IS NULL;
UPDATE categories SET label_en = 'For You' WHERE slug = 'danh-cho-ban' AND label_en IS NULL;
UPDATE categories SET label_en = 'Trending' WHERE slug = 'dang-nong' AND label_en IS NULL;
UPDATE categories SET label_en = 'World' WHERE slug = 'the-gioi' AND label_en IS NULL;
UPDATE categories SET label_en = 'Technology' WHERE slug = 'cong-nghe' AND label_en IS NULL;
UPDATE categories SET label_en = 'AI Channel' WHERE slug = 'ai-channel' AND label_en IS NULL;
UPDATE categories SET label_en = 'Entertainment' WHERE slug = 'giai-tri' AND label_en IS NULL;
UPDATE categories SET label_en = 'Explore' WHERE slug = 'kham-pha' AND label_en IS NULL;
UPDATE categories SET label_en = 'Lifestyle' WHERE slug = 'doi-song' AND label_en IS NULL;
UPDATE categories SET label_en = 'Dark Side' WHERE slug = 'goc-toi' AND label_en IS NULL;
UPDATE categories SET label_en = 'Business' WHERE slug = 'kinh-doanh' AND label_en IS NULL;
UPDATE categories SET label_en = 'Health' WHERE slug = 'suc-khoe' AND label_en IS NULL;
UPDATE categories SET label_en = 'Education' WHERE slug = 'giao-duc' AND label_en IS NULL;
UPDATE categories SET label_en = 'Auto & Mobility' WHERE slug = 'xe' AND label_en IS NULL;
UPDATE categories SET label_en = 'Current Affairs' WHERE slug = 'thoi-su' AND label_en IS NULL;
UPDATE categories SET label_en = 'Economy' WHERE slug = 'kinh-te' AND label_en IS NULL;
UPDATE categories SET label_en = 'Science' WHERE slug = 'khoa-hoc' AND label_en IS NULL;
UPDATE categories SET label_en = 'Sports' WHERE slug = 'the-thao' AND label_en IS NULL;
UPDATE categories SET label_en = 'Blockchain & Web3' WHERE slug = 'blockchain' AND label_en IS NULL;
