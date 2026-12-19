/**
 * MStudio Autonomous Ingest Pipeline (Node 24 + Native SQLite SSD)
 * Fetches RSS/Atom feeds, parses articles, deduplicates, and stores directly in mstudio.db.
 * Can be run via CLI (cPanel Cron) or called via HTTP Admin API.
 */
import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { synthesizeArticle, isVietnameseText } from "./synthesizer.js";
import { mirrorImageToS3 } from "./s3-mirror.js";
import { shouldRunRssFallback } from "./standby-fallback-guard.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = path.join(__dirname, "data", "mstudio.db");

// Category mapping helper (ordered from most specific to generic, using word boundaries)
function resolveCategory(feedId, feedUrl, title) {
  const meta = `${feedId} ${feedUrl}`.toLowerCase();
  const rawFull = `${feedId} ${feedUrl} ${title}`;
  const full = rawFull.toLowerCase();

  if (
    meta.includes("ai-channel") ||
    meta.includes("machinelearning") ||
    /\bAI\b/.test(rawFull) ||
    /\b(artificial intelligence|openai|anthropic|claude|gemini|chatgpt|llm|machine learning|deep learning|trí tuệ nhân tạo)\b/i.test(full)
  ) {
    return "ai-channel";
  }
  if (
    meta.includes("khoa-hoc") ||
    meta.includes("kham-pha") ||
    meta.includes("science") ||
    /\b(nasa|iss|vũ trụ|lượng tử|sinh học|thiên văn|nhà khoa học|khoa học)\b/i.test(full)
  ) {
    return "khoa-hoc";
  }
  if (
    meta.includes("the-thao") ||
    meta.includes("bong-da") ||
    meta.includes("sport") ||
    /\b(mlb|nba|nfl|nhl|wwe|ufc|f1|motogp|tennis|premier league|champions league|olympic|bóng đá|thể thao)\b/i.test(full)
  ) {
    return "the-thao";
  }
  if (
    meta.includes("cong-nghe") ||
    meta.includes("tinhte") ||
    meta.includes("genk") ||
    meta.includes("technology") ||
    /\b(công nghệ|semiconductor|nvidia|apple|microsoft|cybersecurity|smartphone|chip|phần mềm)\b/i.test(full)
  ) {
    return "cong-nghe";
  }
  if (
    meta.includes("kinh-te") ||
    meta.includes("kinh-doanh") ||
    meta.includes("tai-chinh") ||
    meta.includes("cafef") ||
    meta.includes("finance") ||
    /\b(kinh tế|tài chính|xuất khẩu|chứng khoán|ngân hàng|lạm phát|gdp|thị trường|doanh nghiệp)\b/i.test(full)
  ) {
    return "kinh-te";
  }
  if (
    meta.includes("giai-tri") ||
    meta.includes("showbiz") ||
    meta.includes("dien-anh") ||
    /\b(hoa hậu|ca sĩ|diễn viên|showbiz|điện ảnh|âm nhạc|giải trí)\b/i.test(full)
  ) {
    return "giai-tri";
  }
  if (
    meta.includes("suc-khoe") ||
    meta.includes("doi-song") ||
    meta.includes("du-lich") ||
    meta.includes("/xe") ||
    meta.includes("oto") ||
    /\b(ô tô|xe máy|xe điện|thay dầu|bảo dưỡng|sức khỏe|du lịch|đời sống)\b/i.test(full)
  ) {
    return "doi-song";
  }
  if (meta.includes("the-gioi") || meta.includes("quoc-te") || meta.includes("world")) {
    return "the-gioi";
  }
  return "thoi-su";
}

function slugify(text) {
  return text
    .toString()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .replace(/[^a-z0-9 -]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
}

const ENTITY_MAP = {
  "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&#39;": "'",
  "&nbsp;": " ", "&mdash;": "—", "&ndash;": "–", "&hellip;": "…",
  "&#8216;": "'", "&#8217;": "'", "&#8220;": '"', "&#8221;": '"', "&#038;": "&",
  "&copy;": "©", "&reg;": "®", "&trade;": "™",
  "&agrave;": "à", "&aacute;": "á", "&acirc;": "â", "&atilde;": "ã",
  "&egrave;": "è", "&eacute;": "é", "&ecirc;": "ê",
  "&igrave;": "ì", "&iacute;": "í", "&icirc;": "î", "&iuml;": "ï",
  "&ograve;": "ò", "&oacute;": "ó", "&ocirc;": "ô", "&otilde;": "õ",
  "&ugrave;": "ù", "&uacute;": "ú", "&yacute;": "ý",
  "&ccedil;": "ç", "&ntilde;": "ñ",
};

function decodeEntities(str) {
  if (!str) return "";
  const decodeOnce = (input) =>
    input.replace(/&(?:[a-z\d]+|#\d+|#x[a-f\d]+);/gi, (entity) => {
      const lower = entity.toLowerCase();
      if (ENTITY_MAP[lower]) return ENTITY_MAP[lower];
      if (lower.startsWith("&#x")) {
        const code = parseInt(lower.slice(3, -1), 16);
        return !isNaN(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
      }
      if (lower.startsWith("&#")) {
        const code = parseInt(lower.slice(2, -1), 10);
        return !isNaN(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
      }
      return entity;
    });
  // Run twice to catch double-encoded entities like &amp;oacute;
  return decodeOnce(decodeOnce(str));
}

function stripHtml(str) {
  if (!str) return "";
  // Decode entities FIRST so escaped tags (&lt;a href=...&gt;) are caught and stripped
  const decoded = decodeEntities(str);
  const stripped = decoded
    .replace(/<[^>]*>?/g, " ")
    .replace(/https?:\/\/news\.google\.com\/rss\/articles\/\S+/gi, " ");
  return decodeEntities(stripped).replace(/\s+/g, " ").trim();
}

function truncateCleanly(text, maxLen = 280) {
  if (!text) return "";
  const clean = text.trim();
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, maxLen);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace > 80 ? slice.slice(0, lastSpace) : slice;
  return cut.replace(/[,;:\-–—]+$/, "").trim() + "...";
}

async function fetchArticleBody(url) {
  if (!url || !url.startsWith("http") || url.includes("news.google.com/rss/articles")) {
    return { text: "", imageUrl: null };
  }
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(4500),
      redirect: "follow",
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7"
      }
    });
    if (!res.ok) return { text: "", imageUrl: null };
    const ct = res.headers.get("content-type") || "";
    if (!ct.includes("html")) return { text: "", imageUrl: null };

    const html = (await res.text()).slice(0, 300_000);
    const ogMatch =
      /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i.exec(html) ||
      /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i.exec(html) ||
      /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i.exec(html);
    const rawOgImg = ogMatch ? decodeEntities(ogMatch[1]).replace(/&amp;/g, "&").trim() : null;
    const imageUrl = rawOgImg && rawOgImg.startsWith("http") ? rawOgImg : null;

    // Strip non-content tags before extracting paragraphs
    const cleanedHtml = html
      .replace(/<(script|style|noscript|svg|iframe|header|footer|nav|aside|form)\b[\s\S]*?<\/\1>/gi, " ");

    const extractParas = (scopeHtml) => {
      const list = [];
      const pRegex = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
      let m;
      while ((m = pRegex.exec(scopeHtml)) !== null) {
        const pText = stripHtml(m[1]);
        if (
          pText.length >= 40 &&
          !/^(cookie|privacy|terms|subscribe|sign up|all rights reserved|đăng ký|quảng cáo|xem thêm:|bài liên quan:)/i.test(pText)
        ) {
          list.push(pText);
          if (list.length >= 15) break;
        }
      }
      return list.join("\n\n").slice(0, 4000).trim();
    };

    const candidates = [
      ...Array.from(cleanedHtml.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi)).map((m) => m[1]),
      /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(cleanedHtml)?.[1] || "",
    ].filter(Boolean);

    let text = "";
    for (const scope of candidates) {
      const extracted = extractParas(scope);
      if (extracted.length > text.length) text = extracted;
    }
    if (text.length < 300) {
      const fullExtracted = extractParas(cleanedHtml);
      if (fullExtracted.length > text.length) text = fullExtracted;
    }

    return { text, imageUrl };
  } catch {
    return { text: "", imageUrl: null };
  }
}

function extractTag(xml, tag) {
  const cdataRegex = new RegExp(`<${tag}[^>]*><!\\[CDATA\\[([\\s\\S]*?)\\]\\]><\\/${tag}>`, "i");
  const cdataMatch = cdataRegex.exec(xml);
  if (cdataMatch) return cdataMatch[1].trim();

  const normalRegex = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i");
  const normalMatch = normalRegex.exec(xml);
  return normalMatch ? normalMatch[1].trim() : null;
}

const CATEGORY_FALLBACK_IMAGES = {
  "thoi-su": "https://images.unsplash.com/photo-1504711434969-e33886168f5c?auto=format&fit=crop&w=1200&q=80",
  "the-gioi": "https://images.unsplash.com/photo-1526778548025-fa2f459cd5c1?auto=format&fit=crop&w=1200&q=80",
  "kinh-doanh": "https://images.unsplash.com/photo-1590283603385-17ffb3a7f29f?auto=format&fit=crop&w=1200&q=80",
  "kinh-te": "https://images.unsplash.com/photo-1590283603385-17ffb3a7f29f?auto=format&fit=crop&w=1200&q=80",
  "cong-nghe": "https://images.unsplash.com/photo-1518770660439-4636190af475?auto=format&fit=crop&w=1200&q=80",
  "ai-channel": "https://images.unsplash.com/photo-1677442136019-21780ecad995?auto=format&fit=crop&w=1200&q=80",
  "khoa-hoc": "https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&w=1200&q=80",
  "kham-pha": "https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&w=1200&q=80",
  "giai-tri": "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?auto=format&fit=crop&w=1200&q=80",
  "the-thao": "https://images.unsplash.com/photo-1461896836934-ffe607ba8211?auto=format&fit=crop&w=1200&q=80",
  "giao-duc": "https://images.unsplash.com/photo-1523240795612-9a054b0db644?auto=format&fit=crop&w=1200&q=80",
  "suc-khoe": "https://images.unsplash.com/photo-1505751172876-fa1923c5c528?auto=format&fit=crop&w=1200&q=80",
  "doi-song": "https://images.unsplash.com/photo-1499750310107-5fef28a66643?auto=format&fit=crop&w=1200&q=80",
  "xe": "https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=1200&q=80",
  "goc-toi": "https://images.unsplash.com/photo-1509198397868-475647b2a1e5?auto=format&fit=crop&w=1200&q=80",
  "blockchain": "https://images.unsplash.com/photo-1639762681485-074b7f938ba0?auto=format&fit=crop&w=1200&q=80",
};

function extractImageUrl(block, content) {
  const sanitize = (raw) => {
    if (!raw) return null;
    const clean = decodeEntities(raw).replace(/&amp;/g, "&").trim();
    return clean.startsWith("http") ? clean : null;
  };

  const thumbMatch = /<media:thumbnail\b[^>]*url=["']([^"']+)["']/i.exec(block);
  if (thumbMatch) return sanitize(thumbMatch[1]);

  const encMatch = /<enclosure\b[^>]*url=["']([^"']+)["'][^>]*type=["']image\/[^"']+["']/i.exec(block) ||
                   /<enclosure\b[^>]*url=["']([^"']+)["']/i.exec(block);
  if (encMatch) return sanitize(encMatch[1]);

  const mediaMatch = /<media:content\b[^>]*url=["']([^"']+)["']/i.exec(block);
  if (mediaMatch) return sanitize(mediaMatch[1]);

  const imgMatch = /<img\b[^>]*src=["']([^"']+)["']/i.exec(content || "") ||
                   /<img\b[^>]*src=["']([^"']+)["']/i.exec(block);
  if (imgMatch) return sanitize(imgMatch[1]);

  // Check escaped HTML image
  const escapedImgMatch = /&lt;img\b[^&]*src=[&"']{1,2}([^&"'\s>]+)/i.exec(content || "") ||
                          /&lt;img\b[^&]*src=[&"']{1,2}([^&"'\s>]+)/i.exec(block);
  if (escapedImgMatch) return sanitize(escapedImgMatch[1]);

  return null;
}

function parseFeedXml(xml) {
  const items = [];
  const trimmed = xml.trimStart();
  const isAtom = /<entry[\s>]|<feed[\s>]/i.test(trimmed);

  if (isAtom) {
    const entryPattern = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
    let match;
    while ((match = entryPattern.exec(xml)) !== null) {
      const block = match[1];
      const title = decodeEntities(extractTag(block, "title") || "");
      const linkMatch = /<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']alternate["']/i.exec(block) ||
                        /<link\b[^>]*href=["']([^"']+)["']/i.exec(block);
      const link = linkMatch ? linkMatch[1] : extractTag(block, "id");
      const published = extractTag(block, "published") || extractTag(block, "updated");
      const content = extractTag(block, "content") || extractTag(block, "summary") || "";
      const cleanContent = stripHtml(content);
      const imageUrl = extractImageUrl(block, content);

      if (link && title) {
        items.push({
          url: decodeEntities(link).trim(),
          externalId: extractTag(block, "id") || link,
          title: stripHtml(title),
          publishedAt: published || new Date().toISOString(),
          summary: truncateCleanly(cleanContent, 280),
          body: cleanContent,
          imageUrl: imageUrl,
        });
      }
    }
  } else {
    // RSS
    const itemPattern = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
    let match;
    while ((match = itemPattern.exec(xml)) !== null) {
      const block = match[1];
      const title = decodeEntities(extractTag(block, "title") || "");
      const link = extractTag(block, "link") || extractTag(block, "guid");
      const guid = extractTag(block, "guid") || link;
      const pubDate = extractTag(block, "pubDate");
      const encoded = extractTag(block, "content:encoded");
      const desc = extractTag(block, "description") || "";
      const rawContent = encoded || desc;
      const cleanContent = stripHtml(rawContent);
      const imageUrl = extractImageUrl(block, rawContent);

      if (link && title) {
        items.push({
          url: decodeEntities(link).trim(),
          externalId: guid,
          title: stripHtml(title),
          publishedAt: pubDate || new Date().toISOString(),
          summary: truncateCleanly(cleanContent, 280),
          body: cleanContent,
          imageUrl: imageUrl,
        });
      }
    }
  }
  return items;
}

export async function runIngest(options = {}) {
  const maxFeeds = options.maxFeeds || 20;
  const timeoutMs = options.timeoutMs || 6000;
  const startTime = Date.now();

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA busy_timeout = 5000;");
  console.log(`[Ingest] Starting RSS Ingest Pipeline at ${new Date().toISOString()}`);

  const feeds = db.prepare(`
    SELECT f.id, f.url, s.name as source_name
    FROM feeds f
    JOIN sources s ON s.id = f.source_id
    WHERE f.enabled = 1 AND s.allow_status = 'approved'
    ORDER BY COALESCE(f.last_fetched_at, '') ASC
    LIMIT ?
  `).all(maxFeeds);

  console.log(`[Ingest] Selected ${feeds.length} feeds to scan.`);

  let totalFetched = 0;
  let totalNewArticles = 0;
  let totalDuplicates = 0;
  let failedFeeds = 0;

  db.exec(`
    CREATE TABLE IF NOT EXISTS ingested_urls (
      url TEXT PRIMARY KEY,
      created_at TEXT NOT NULL
    );
  `);
  const checkSourceUrlStmt = db.prepare("SELECT 1 FROM ingested_urls WHERE url = ? LIMIT 1");
  const insertSourceUrlStmt = db.prepare("INSERT OR IGNORE INTO ingested_urls (url, created_at) VALUES (?, ?)");
  const checkArticleStmt = db.prepare("SELECT id FROM articles WHERE canonical_url = ? OR slug = ? LIMIT 1");
  const checkTitleStmt = db.prepare("SELECT id FROM articles WHERE LOWER(TRIM(meta_title)) = LOWER(TRIM(?)) LIMIT 1");
  const insertStoryStmt = db.prepare(`
    INSERT INTO stories (id, title, summary, status, created_at, updated_at)
    VALUES (?, ?, ?, 'published', ?, ?)
  `);
  const insertArticleStmt = db.prepare(`
    INSERT INTO articles (
      id, story_id, status, current_revision_id, published_revision_id, publish_key,
      created_at, updated_at, slug, category_slug, hero_image_url,
      meta_title, meta_description, canonical_url, og_image_url,
      source_count, quality_score, is_breaking, is_trending
    ) VALUES (
      ?, ?, 'published', ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?,
      1, ?, 0, 0
    )
  `);
  const insertRevisionStmt = db.prepare(`
    INSERT INTO article_revisions (
      id, article_id, revision_number, title, body, summary, created_at
    ) VALUES (?, ?, 1, ?, ?, ?, ?)
  `);
  const updateFeedStmt = db.prepare(`
    UPDATE feeds SET last_fetched_at = ?, last_error = ? WHERE id = ?
  `);

  for (const feed of feeds) {
    try {
      const res = await fetch(feed.url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
          "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml, */*"
        }
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const xml = await res.text();
      const items = parseFeedXml(xml);
      totalFetched += items.length;

      let feedNew = 0;
      const nowIso = new Date().toISOString();

      for (const item of items) {
        const slug = slugify(item.title);
        if (!slug || slug.length < 5) continue;

        const existing = checkSourceUrlStmt.get(item.url) || checkArticleStmt.get(item.url, slug);
        if (existing) {
          totalDuplicates++;
          continue;
        }

        // Enrich thin RSS snippets (< 600 chars) by fetching full article paragraphs from source URL
        if ((item.body || "").length < 600) {
          const fetched = await fetchArticleBody(item.url);
          if (fetched.text && fetched.text.length > (item.body || "").length) {
            item.body = fetched.text;
            if ((item.summary || "").length < 100) {
              item.summary = truncateCleanly(fetched.text, 280);
            }
          }
          if (!item.imageUrl && fetched.imageUrl) {
            item.imageUrl = fetched.imageUrl;
          }
        }

        const initialCategorySlug = resolveCategory(feed.id, feed.url, item.title);
        const storyId = crypto.randomUUID();
        const articleId = crypto.randomUUID();
        const revisionId = crypto.randomUUID();
        const publishKey = `${articleId}:${revisionId}`;

        // Pass to AI Newsroom Synthesizer (handles both English and Vietnamese)
        let finalTitle = item.title;
        let finalSummary = item.summary;
        let finalBody = `${item.title}\n\n${item.summary}\n\nNguồn: ${feed.source_name} (${item.url})`;
        let usedAi = false;

        try {
          const synthesized = await synthesizeArticle({
            title: item.title,
            summary: item.summary,
            body: item.body || item.summary,
            sourceName: feed.source_name,
            feedUrl: item.url,
            categorySlug: initialCategorySlug
          });
          if (synthesized) {
            finalTitle = synthesized.title || finalTitle;
            finalSummary = synthesized.summary || finalSummary;
            finalBody = synthesized.body || finalBody;
            usedAi = Boolean(synthesized.usedAi);
          }
        } catch (synthErr) {
          console.warn(`[Ingest Synthesis Warning] ${synthErr.message}`);
        }

        // Re-classify using translated Vietnamese title as well
        const categorySlug = resolveCategory(feed.id, feed.url, `${item.title} ${finalTitle}`);

        // Standby Fallback Guard: RSS is a strict 12h gap-filler (max 2/day/category),
        // never injects mainstream VN press into 'goc-toi'. MST_RSS_FALLBACK_ONLY=false
        // restores the legacy primary-ingest behavior.
        const fallbackDecision = shouldRunRssFallback(db, categorySlug);
        if (!fallbackDecision.allowed) {
          totalDuplicates++;
          insertSourceUrlStmt.run(item.url, nowIso);
          console.warn(`  [guard] skip RSS item for "${categorySlug}": ${fallbackDecision.reason} — "${finalTitle.slice(0, 60)}"`);
          continue;
        }

        // Quality Gate: reject raw HTML leaks, Google News RSS link stubs, or post-translation duplicates
        const combinedOutput = `${finalTitle} ${finalSummary} ${finalBody}`;
        if (/<(a|font|div|p|br|span)\b|&(lt|gt);|news\.google\.com\/rss\/articles/i.test(combinedOutput)) {
          console.warn(`  [!] QualityGate rejected HTML/RSS leak: "${finalTitle.slice(0, 60)}"`);
          continue;
        }
        const bodyContentOnly = finalBody.split(/\n---\n/)[0].trim();
        const bodyWords = bodyContentOnly.split(/\s+/).filter(Boolean).length;
        if (bodyWords < 60) {
          console.warn(`  [!] QualityGate rejected thin article (${bodyWords} words < 60): "${finalTitle.slice(0, 60)}"`);
          insertSourceUrlStmt.run(item.url, nowIso);
          continue;
        }
        if (bodyContentOnly.toLowerCase() === finalSummary.trim().toLowerCase()) {
          console.warn(`  [!] QualityGate rejected duplicate summary-only body: "${finalTitle.slice(0, 60)}"`);
          insertSourceUrlStmt.run(item.url, nowIso);
          continue;
        }
        if (!isVietnameseText(finalTitle) || !isVietnameseText(bodyContentOnly)) {
          console.warn(`  [!] QualityGate rejected untranslated non-Vietnamese article: "${finalTitle.slice(0, 60)}"`);
          continue;
        }

        let finalSlug = slugify(finalTitle) || slug;
        if (checkArticleStmt.get(item.url, finalSlug) || checkTitleStmt.get(finalTitle)) {
          insertSourceUrlStmt.run(item.url, nowIso);
          totalDuplicates++;
          continue;
        }
        const canonicalUrl = `https://mstudio.minds.io.vn/bai-viet/${finalSlug}`;
        const fallbackImg = CATEGORY_FALLBACK_IMAGES[categorySlug] || CATEGORY_FALLBACK_IMAGES["thoi-su"];
        let heroImage = item.imageUrl || fallbackImg;
        if (item.imageUrl) {
          heroImage = await mirrorImageToS3(item.imageUrl);
        }

        insertStoryStmt.run(storyId, finalTitle, finalSummary, nowIso, nowIso);
        const articleQualityScore = usedAi ? 82 : 35;
        insertArticleStmt.run(
          articleId, storyId, revisionId, revisionId, publishKey,
          nowIso, nowIso, finalSlug, categorySlug, heroImage,
          finalTitle, finalSummary, canonicalUrl, heroImage, articleQualityScore
        );
        insertRevisionStmt.run(revisionId, articleId, finalTitle, finalBody, finalSummary, nowIso);
        insertSourceUrlStmt.run(item.url, nowIso);

        totalNewArticles++;
        feedNew++;
      }

      updateFeedStmt.run(nowIso, null, feed.id);
      if (feedNew > 0) {
        console.log(`  [+] Feed "${feed.id}" (${feed.source_name}): +${feedNew} new articles (parsed ${items.length})`);
      }
    } catch (err) {
      failedFeeds++;
      const nowIso = new Date().toISOString();
      updateFeedStmt.run(nowIso, String(err.message || err), feed.id);
      console.warn(`  [-] Feed "${feed.id}" error: ${err.message}`);
    }
  }

  const durationSec = ((Date.now() - startTime) / 1000).toFixed(2);
  const summary = {
    feedsScanned: feeds.length,
    failedFeeds,
    totalItemsParsed: totalFetched,
    newArticlesAdded: totalNewArticles,
    duplicatesSkipped: totalDuplicates,
    durationSeconds: Number(durationSec),
    timestamp: new Date().toISOString()
  };

  console.log(`[Ingest] Finished in ${durationSec}s. New: ${totalNewArticles}, Duplicates: ${totalDuplicates}, Failed feeds: ${failedFeeds}`);
  return summary;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const maxFeeds = process.argv[2] ? parseInt(process.argv[2], 10) : 20;
  runIngest({ maxFeeds })
    .then((res) => {
      console.log("[Ingest Summary]:", JSON.stringify(res, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error("[Ingest Fatal Error]:", err);
      process.exit(1);
    });
}
