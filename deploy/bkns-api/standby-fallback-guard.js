/**
 * MStudio Standby Fallback Guard for deploy/bkns-api/ingest.js
 * When MST_RSS_FALLBACK_ONLY !== 'false' (default ON):
 *  - Strictly skips 'goc-toi' (0% RSS / mainstream VN press policy).
 *  - Only allows RSS gap-fill if a category has had 0 AutoSEO/Drive articles in the last 12h.
 *  - Caps fallback output at max 2 articles/category/day and >= 600 words.
 */

const FALLBACK_GAP_HOURS = Number(process.env.MST_FALLBACK_GAP_HOURS || 12);
const FALLBACK_DAILY_CAP = Number(process.env.MST_FALLBACK_DAILY_CAP || 2);
const FALLBACK_MIN_WORDS = Number(process.env.MST_FALLBACK_MIN_WORDS || 600);

export function shouldRunRssFallback(sqlite, categorySlug) {
  if (String(process.env.MST_RSS_FALLBACK_ONLY || 'true').toLowerCase() === 'false') {
    return { allowed: true, reason: 'legacy_primary_override' };
  }
  if (String(categorySlug || '').toLowerCase() === 'goc-toi') {
    return { allowed: false, reason: 'goc_toi_zero_mainstream_policy' };
  }

  const gapSince = new Date(Date.now() - FALLBACK_GAP_HOURS * 3600 * 1000).toISOString();

  // autoseo_articles is created lazily by app.js ensureAutoSeoTable(); if it is absent
  // (fresh DB before first publish), treat the AutoSEO signal as "no recent articles".
  const autoseoTableExists = (() => {
    try {
      return Boolean(
        sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='autoseo_articles'").get()
      );
    } catch {
      return true; // assume present; let the real query surface unexpected errors
    }
  })();

  let recentAutoSeoCnt = 0;
  if (autoseoTableExists) {
    const recentAutoSeo = sqlite
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM autoseo_articles
         WHERE categories_json LIKE ? AND created_at >= ?`
      )
      .get(`%"${categorySlug}"%`, gapSince);
    recentAutoSeoCnt = recentAutoSeo?.cnt || 0;
  }

  if (recentAutoSeoCnt > 0) {
    return { allowed: false, reason: `autoseo_fresh_within_${FALLBACK_GAP_HOURS}h` };
  }

  const dayStart = new Date(Date.now() - 24 * 3600 * 1000).toISOString();

  // Schema tolerance: canonical D1 uses articles.category_id -> categories.id, while the
  // BKNS SQLite build denormalizes the slug onto articles.category_slug. Detect once.
  let categoryJoin = "JOIN categories c ON c.id = a.category_id";
  let categoryWhere = "c.slug = ?";
  try {
    const articleCols = sqlite.prepare("PRAGMA table_info(articles)").all().map((c) => c.name);
    if (!articleCols.includes("category_id") && articleCols.includes("category_slug")) {
      categoryJoin = "";
      categoryWhere = "a.category_slug = ?";
    }
  } catch {
    // PRAGMA unavailable; fall back to canonical join.
  }

  const autoseoExclusion = autoseoTableExists
    ? "AND a.slug NOT IN (SELECT slug FROM autoseo_articles)"
    : "";

  const fallbackCount = sqlite
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM articles a
       ${categoryJoin}
       WHERE ${categoryWhere}
         AND a.created_at >= ?
         ${autoseoExclusion}`
    )
    .get(categorySlug, dayStart);

  if ((fallbackCount?.cnt || 0) >= FALLBACK_DAILY_CAP) {
    return { allowed: false, reason: `fallback_daily_cap_${FALLBACK_DAILY_CAP}_reached` };
  }

  return { allowed: true, reason: 'gap_filler_triggered', minWords: FALLBACK_MIN_WORDS };
}
