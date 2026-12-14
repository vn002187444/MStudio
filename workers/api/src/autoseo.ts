import { Hono } from "hono";
import type { AppEnv } from "./index.ts";

const PROTOCOL_VERSION = "1.0.0";
const seenNonces = new Map<string, number>();

function getSecret(env: Record<string, unknown>): string {
  const v =
    (env.AUTOSEO_PARTNER_SECRET as string | undefined) ||
    (env.AUTOSEO_SHARED_SECRET as string | undefined) ||
    "";
  return String(v || "").trim();
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function verifySignature(params: {
  rawBody: string;
  timestamp: string | null;
  nonce: string | null;
  signature: string | null;
  secret: string;
}): Promise<{ ok: boolean; reason?: string }> {
  const { rawBody, timestamp, nonce, signature, secret } = params;
  if (!secret) return { ok: false, reason: "missing_secret" };
  if (!timestamp || !nonce || !signature) return { ok: false, reason: "missing_headers" };
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return { ok: false, reason: "invalid_timestamp" };
  if (Math.abs(Date.now() - ts) > 5 * 60 * 1000) return { ok: false, reason: "timestamp_drift" };
  const provided = signature.replace(/^v1=/i, "").trim();
  const computed = await hmacSha256Hex(secret, `${timestamp}.${nonce}.${rawBody}`);
  if (!timingSafeEqual(computed, provided)) return { ok: false, reason: "signature_mismatch" };
  return { ok: true };
}

function checkNonce(nonce: string): boolean {
  const now = Date.now();
  if (seenNonces.size > 5000) {
    for (const [k, exp] of seenNonces) if (exp <= now) seenNonces.delete(k);
  }
  const exp = seenNonces.get(nonce);
  if (exp && exp > now) return false;
  seenNonces.set(nonce, now + 5 * 60 * 1000);
  return true;
}

function verifyApiKey(headers: Headers, secret: string): boolean {
  if (!secret) return false;
  const authHeader = headers.get("authorization");
  if (authHeader && timingSafeEqual(authHeader, `Bearer ${secret}`)) return true;
  const apiKey = headers.get("x-api-key") || headers.get("x-autoseo-key");
  if (apiKey && timingSafeEqual(apiKey.trim(), secret)) return true;
  return false;
}

function verifyBearer(authHeader: string | null, secret: string): boolean {
  if (!secret || !authHeader) return false;
  return timingSafeEqual(authHeader, `Bearer ${secret}`);
}

function decodeEscapedUnicode(text: string): string {
  if (!text || !text.includes("\\u")) return text || "";
  return text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
}

function stripMarkdownFences(text: string): string {
  if (!text) return "";
  const normalized = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();
  if (!normalized) return "";
  const lines = normalized.split("\n");
  const out: string[] = [];
  let inNonMarkdownCodeBlock = false;
  let strippedMarkdownWrapper = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const openMatch = /^```([a-zA-Z0-9_-]*)$/.exec(trimmed);
    if (openMatch) {
      const lang = (openMatch[1] || "").toLowerCase();
      if (!inNonMarkdownCodeBlock) {
        if (
          lang === "markdown" ||
          lang === "md" ||
          lang === "html" ||
          lang === "txt" ||
          lang === "text"
        ) {
          strippedMarkdownWrapper = true;
          continue;
        }
        if (lang === "") {
          if (i === 0 || i === lines.length - 1 || strippedMarkdownWrapper) {
            continue;
          }
          const hasClosing = lines.slice(i + 1).some((l) => l.trim() === "```");
          if (!hasClosing) continue;
          inNonMarkdownCodeBlock = true;
          out.push(lines[i]);
          continue;
        }
        inNonMarkdownCodeBlock = true;
        out.push(lines[i]);
        continue;
      } else if (lang === "") {
        inNonMarkdownCodeBlock = false;
        out.push(lines[i]);
        continue;
      }
    }
    out.push(lines[i]);
  }

  return out
    .join("\n")
    .replace(/^\s*```(?:markdown|md|html|txt|text)?\s*\n?/i, "")
    .replace(/\n?\s*```\s*$/i, "")
    .trim();
}

function normalizeTextForComparison(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normalizeMarkdownBody(raw?: string | null, articleTitle?: string): string {
  if (!raw) return "";
  const decoded = decodeEscapedUnicode(raw)
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\n");
  const unfenced = stripMarkdownFences(decoded);
  if (!unfenced) return "";

  const normalizedTitle = articleTitle ? normalizeTextForComparison(articleTitle) : "";
  const lines = unfenced.split("\n");
  const processed: string[] = [];
  let seenContent = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!seenContent && !trimmed) continue;

    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const rawHeadingText = headingMatch[2].trim();
      const hasExplicitH1Marker = /^H1:\s*/i.test(rawHeadingText);
      const cleanedHeadingText = rawHeadingText.replace(/^H[1-6]:\s*/i, "").trim();

      if (!seenContent && (level === 1 || hasExplicitH1Marker)) {
        const normHeading = normalizeTextForComparison(cleanedHeadingText);
        if (
          hasExplicitH1Marker ||
          !normalizedTitle ||
          normHeading === normalizedTitle ||
          normHeading.startsWith(normalizedTitle) ||
          normalizedTitle.startsWith(normHeading)
        ) {
          seenContent = true;
          continue;
        }
      }

      seenContent = true;
      const targetLevel = level === 1 ? 2 : level;
      if (processed.length > 0 && processed[processed.length - 1] !== "") {
        processed.push("");
      }
      processed.push(`${"#".repeat(targetLevel)} ${cleanedHeadingText}`);
      processed.push("");
      continue;
    }

    seenContent = true;
    const isListLine = /^[-*]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed);
    const prevLine = processed[processed.length - 1] ?? "";
    const prevIsList =
      /^[-*]\s+/.test(prevLine.trim()) || /^\d+\.\s+/.test(prevLine.trim());

    if (isListLine && processed.length > 0 && prevLine !== "" && !prevIsList) {
      processed.push("");
    }
    processed.push(line);
  }

  return processed.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function cleanAutoSeoText(raw?: string | null): string {
  if (!raw) return "";
  const unfenced = stripMarkdownFences(decodeEscapedUnicode(raw)).replace(
    /```(?:markdown|md|html|txt|text)?/gi,
    "",
  );
  return unfenced.replace(/<[^>]*>?/gm, "").replace(/\s+/g, " ").trim();
}

function slugify(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 180);
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function markdownToBasicHtml(markdown: string): string {
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let para: string[] = [];
  let inUl = false;
  let inOl = false;
  const inline = (t: string) =>
    esc(t)
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>");
  const flushPara = () => {
    if (para.length) {
      out.push(`<p>${inline(para.join(" ").trim())}</p>`);
      para = [];
    }
  };
  const closeLists = () => {
    if (inUl) { out.push("</ul>"); inUl = false; }
    if (inOl) { out.push("</ol>"); inOl = false; }
  };
  for (const raw of lines) {
    const t = raw.trim();
    if (!t) { flushPara(); closeLists(); continue; }
    const h = /^(#{1,6})\s+(.*)$/.exec(t);
    if (h) { flushPara(); closeLists(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); continue; }
    const ul = /^[-*]\s+(.*)$/.exec(t);
    if (ul) { flushPara(); if (inOl) { out.push("</ol>"); inOl = false; } if (!inUl) { out.push("<ul>"); inUl = true; } out.push(`<li>${inline(ul[1])}</li>`); continue; }
    const ol = /^\d+\.\s+(.*)$/.exec(t);
    if (ol) { flushPara(); if (inUl) { out.push("</ul>"); inUl = false; } if (!inOl) { out.push("<ol>"); inOl = true; } out.push(`<li>${inline(ol[1])}</li>`); continue; }
    para.push(t);
  }
  flushPara(); closeLists();
  return out.join("\n");
}

function sanitizeBasicHtml(html: string): string {
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, "")
    .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, "$1=$2#$2");
}

function getPublicSiteBase(env: Record<string, unknown>): string {
  const configured = String(env.PUBLIC_SITE_URL || env.NEWS_SITE_URL || "").trim();
  return (configured || "https://mstudio.minds.io.vn").replace(/\/+$/, "");
}

type PublishBody = {
  title?: string;
  slug?: string;
  excerpt?: string;
  content?: string;
  contentMarkdown?: string;
  contentHtml?: string;
  metaTitle?: string;
  metaDescription?: string;
  featuredImage?: { url?: string; alt?: string };
  featuredImageUrl?: string;
  categories?: Array<string | { slug?: string; name?: string }>;
  category?: string;
  tags?: string[];
  seo?: { metaTitle?: string; metaDescription?: string; schemaJsonLd?: string };
  schemaJsonLd?: string;
  sourceAttribution?: { sourceName?: string; sourceUrl?: string };
};

const CATEGORY_ALIAS_MAP: Record<string, string> = {
  "tin-tuc-ai": "ai-channel",
  "tin-ai": "ai-channel",
  ai: "ai-channel",
  "ai-agent": "ai-channel",
  "ai-agents": "ai-channel",
  "artificial-intelligence": "ai-channel",
  "machine-learning": "ai-channel",
  llm: "ai-channel",
  chatbot: "ai-channel",
  tech: "cong-nghe",
  technology: "cong-nghe",
  "phan-mem": "cong-nghe",
  software: "cong-nghe",
  cloud: "cong-nghe",
  devops: "cong-nghe",
  cybersecurity: "cong-nghe",
  security: "cong-nghe",
  crypto: "blockchain",
  web3: "blockchain",
  world: "the-gioi",
  business: "kinh-doanh",
  startup: "kinh-doanh",
  economy: "kinh-te",
  finance: "kinh-te",
  science: "khoa-hoc",
  education: "giao-duc",
  edtech: "giao-duc",
  health: "suc-khoe",
  entertainment: "giai-tri",
  life: "doi-song",
  lifestyle: "doi-song",
  sport: "the-thao",
  sports: "the-thao",
  auto: "xe",
  car: "xe",
  news: "thoi-su",
};

async function resolveValidCategorySlug(db: D1Database, body: PublishBody): Promise<string | null> {
  const candidates: string[] = [];
  const pushCandidate = (raw: string) => {
    const s = slugify(raw);
    if (!s) return;
    if (CATEGORY_ALIAS_MAP[s]) candidates.push(CATEGORY_ALIAS_MAP[s]);
    candidates.push(s);
  };
  if (Array.isArray(body.categories)) {
    for (const item of body.categories) {
      const val = typeof item === "string" ? item : item?.slug || item?.name || "";
      if (val) pushCandidate(val);
    }
  }
  if (body.category) pushCandidate(body.category);

  for (const cand of candidates) {
    const found = await db.prepare(`SELECT slug FROM categories WHERE slug = ? LIMIT 1`).bind(cand).first<{ slug: string }>();
    if (found?.slug) return found.slug;
  }
  const fallback =
    (await db.prepare(`SELECT slug FROM categories WHERE slug = 'cong-nghe' LIMIT 1`).first<{ slug: string }>()) ??
    (await db.prepare(`SELECT slug FROM categories LIMIT 1`).first<{ slug: string }>());
  return fallback?.slug ?? null;
}

async function ensureStory(db: D1Database, storyId: string, title: string, now: string) {
  await db
    .prepare(
      `INSERT INTO stories (id, title, status, created_at, updated_at)
       VALUES (?, ?, 'draft', ?, ?)
       ON CONFLICT(id) DO NOTHING`,
    )
    .bind(storyId, title, now, now)
    .run();
}

async function findArticleBySlug(db: D1Database, slug: string) {
  return db
    .prepare(`SELECT id, story_id AS storyId, current_revision_id AS currentRevisionId FROM articles WHERE slug = ? LIMIT 1`)
    .bind(slug)
    .first<{ id: string; storyId: string; currentRevisionId: string | null }>();
}

export function registerAutoSeoPartnerRoutes(app: Hono<AppEnv>) {
  app.get("/api/autoseo/health", (c) => {
    const secret = getSecret(c.env as unknown as Record<string, unknown>);
    const base = getPublicSiteBase(c.env as unknown as Record<string, unknown>);
    const siteHost = base.replace(/^https?:\/\//, "");
    return c.json({
      status: "ok",
      protocolVersion: PROTOCOL_VERSION,
      canPublish: !!secret,
      site: siteHost,
      time: new Date().toISOString(),
    });
  });

  app.get("/api/autoseo/categories", async (c) => {
    const secret = getSecret(c.env as unknown as Record<string, unknown>);
    if (!verifyBearer(c.req.header("authorization") ?? null, secret)) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    try {
      const rows = await c.env.DB.prepare(
        `SELECT slug as id, slug, name FROM categories WHERE status = 'active' ORDER BY name ASC LIMIT 200`,
      ).all<{ id: string; slug: string; name: string }>();
      const categories = (rows.results || []).map((r) => ({ id: r.slug || r.id, slug: r.slug, name: r.name }));
      if (categories.length > 0) return c.json({ categories });
    } catch {
      // fall through to defaults
    }
    return c.json({
      categories: [
        { id: "tech", slug: "cong-nghe", name: "Công Nghệ" },
        { id: "ai", slug: "ai-search", name: "AI Search" },
        { id: "life", slug: "doi-song", name: "Đời Sống" },
      ],
    });
  });

  app.get("/api/autoseo/indexed-urls", async (c) => {
    const secret = getSecret(c.env as unknown as Record<string, unknown>);
    if (!verifyBearer(c.req.header("authorization") ?? null, secret)) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    const limit = Math.max(1, Math.min(500, Number(c.req.query("limit") || "100")));
    const base = getPublicSiteBase(c.env as unknown as Record<string, unknown>);
    const rows = await c.env.DB.prepare(
      `SELECT a.id, a.slug, r.title
       FROM articles a
       LEFT JOIN article_revisions r ON r.id = a.published_revision_id
       WHERE a.status IN ('published','updated','corrected') AND a.slug IS NOT NULL
       ORDER BY a.updated_at DESC
       LIMIT ?`,
    ).bind(limit).all<{ id: string; slug: string; title: string | null }>();
    const items = (rows.results || []).map((r) => ({
      id: r.id,
      slug: r.slug,
      title: cleanAutoSeoText(r.title) || r.slug,
      canonicalUrl: `${base}/bai-viet/${r.slug}`,
    }));
    return c.json({ items });
  });

  app.post("/api/autoseo/publish", async (c) => {
    const secret = getSecret(c.env as unknown as Record<string, unknown>);
    if (!secret) return c.json({ success: false, error: "AUTOSEO_PARTNER_SECRET not configured" }, 503);
    const rawBody = await c.req.text();
    if (rawBody.length > 2 * 1024 * 1024) return c.json({ success: false, error: "Payload too large" }, 413);

    const hasTokenAuth = verifyApiKey(c.req.raw.headers, secret);
    if (!hasTokenAuth) {
      const sig = await verifySignature({
        rawBody,
        timestamp: c.req.header("x-autoseo-timestamp") ?? null,
        nonce: c.req.header("x-autoseo-nonce") ?? null,
        signature: c.req.header("x-autoseo-signature-256") ?? c.req.header("x-autoseo-signature") ?? null,
        secret,
      });
      if (!sig.ok) return c.json({ success: false, error: `Invalid signature: ${sig.reason}` }, 401);
      const nonce = String(c.req.header("x-autoseo-nonce") || "");
      if (!checkNonce(nonce)) return c.json({ success: false, error: "Replay detected" }, 409);
    }

    let body: PublishBody;
    try { body = JSON.parse(rawBody); } catch { return c.json({ success: false, error: "Invalid JSON" }, 400); }

    const title = cleanAutoSeoText(body.title);
    const slug = slugify(String(body.slug || title));
    if (!title || !slug) return c.json({ success: false, error: "Missing title/slug" }, 400);

    const contentMarkdown = normalizeMarkdownBody(
      String(body.contentMarkdown || body.content || ""),
      title,
    );
    const contentHtmlRaw = sanitizeBasicHtml(
      stripMarkdownFences(decodeEscapedUnicode(String(body.contentHtml || ""))),
    );
    const content = contentMarkdown || contentHtmlRaw;
    if (!content) return c.json({ success: false, error: "Missing content" }, 400);

    const excerpt =
      cleanAutoSeoText(body.excerpt) ||
      cleanAutoSeoText(stripHtml(content)).slice(0, 220);
    const metaTitle = cleanAutoSeoText(
      String(body.seo?.metaTitle || body.metaTitle || title),
    ).slice(0, 120);
    const metaDescription = cleanAutoSeoText(
      String(body.seo?.metaDescription || body.metaDescription || excerpt),
    ).slice(0, 300);
    const heroImageUrl = String(body.featuredImage?.url || body.featuredImageUrl || "").trim() || null;
    const categorySlug = await resolveValidCategorySlug(c.env.DB, body);
    const keywords = Array.isArray(body.tags) ? body.tags.filter(Boolean).join(", ") : null;
    const now = new Date().toISOString();
    const base = getPublicSiteBase(c.env as unknown as Record<string, unknown>);
    const canonicalUrl = `${base}/bai-viet/${slug}`;

    const existing = await findArticleBySlug(c.env.DB, slug);
    const articleId = existing?.id || crypto.randomUUID();
    const storyId = existing?.storyId || crypto.randomUUID();
    const revisionId = crypto.randomUUID();

    await ensureStory(c.env.DB, storyId, title, now);

    if (existing) {
      await c.env.DB.prepare(
        `UPDATE articles
         SET status = 'published', slug = ?, category_slug = ?, hero_image_url = ?,
             meta_title = ?, meta_description = ?, canonical_url = ?, og_image_url = ?,
             keywords = ?, updated_at = ?
         WHERE id = ?`,
      ).bind(slug, categorySlug, heroImageUrl, metaTitle, metaDescription, canonicalUrl, heroImageUrl, keywords, now, articleId).run();
    } else {
      await c.env.DB.prepare(
        `INSERT INTO articles (
           id, story_id, status, slug, category_slug, hero_image_url,
           meta_title, meta_description, canonical_url, og_image_url, keywords,
           source_count, is_breaking, is_trending, created_at, updated_at
         ) VALUES (?, ?, 'published', ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?)`,
      ).bind(articleId, storyId, slug, categorySlug, heroImageUrl, metaTitle, metaDescription, canonicalUrl, heroImageUrl, keywords, now, now).run();
    }

    const revCountRow = await c.env.DB.prepare(
      `SELECT COALESCE(MAX(revision_number), 0) AS maxRev FROM article_revisions WHERE article_id = ?`,
    ).bind(articleId).first<{ maxRev: number }>();
    const nextRev = Number(revCountRow?.maxRev ?? 0) + 1;

    await c.env.DB.prepare(
      `INSERT INTO article_revisions (id, article_id, revision_number, title, body, summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(revisionId, articleId, nextRev, title, content, excerpt, now).run();

    await c.env.DB.prepare(
      `UPDATE articles SET current_revision_id = ?, published_revision_id = ?, publish_key = ?, updated_at = ? WHERE id = ?`,
    ).bind(revisionId, revisionId, `${articleId}:${revisionId}`, now, articleId).run();

    return c.json({
      success: true,
      articleId,
      slug,
      publishedUrl: `${base}/bai-viet/${slug}`,
      status: "published",
    }, 201);
  });

  app.delete("/api/autoseo/articles/:id", async (c) => {
    const secret = getSecret(c.env as unknown as Record<string, unknown>);
    if (!verifyBearer(c.req.header("authorization") ?? null, secret)) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    const id = c.req.param("id");
    if (!id) return c.json({ error: "Missing id" }, 400);
    const row = await c.env.DB.prepare(`SELECT id, status FROM articles WHERE id = ? OR slug = ? LIMIT 1`).bind(id, id).first<{ id: string; status: string }>();
    if (!row) return c.json({ success: false, error: "Not found" }, 404);
    // Archive = mark as retracted (keeps data, removes from published feed)
    await c.env.DB.prepare(`UPDATE articles SET status = 'retracted', updated_at = ? WHERE id = ?`).bind(new Date().toISOString(), row.id).run();
    return c.json({ success: true, id: row.id, archived: true });
  });
}
