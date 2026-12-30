import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import { createD1Adapter } from "./d1-adapter.js";
import worker from "./worker.js";
import { runCleanup } from "./cleanup-broken-articles.js";
import {
  cleanText,
  normalizeMarkdownBody,
  stripMarkdownFences,
} from "./markdown-clean.js";
import { buildRenderedArticlePayload } from "./render-article.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = path.join(__dirname, "data", "mstudio.db");

const sqlite = new DatabaseSync(dbPath);
sqlite.exec("PRAGMA busy_timeout = 5000;");
const d1 = createD1Adapter(sqlite);

// Apply idempotent core-schema migrations at boot so the first publish after a
// release does not fail on missing Wave 3 rich-html columns.
try {
  ensureArticlesRichColumns();
} catch (bootMigrateErr) {
  console.warn("[migrate] boot articles migration skipped:", bootMigrateErr.message);
}

function statFileBytes(filePath) {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

function runWalCheckpoint(reason = "manual") {
  const walPath = `${dbPath}-wal`;
  const walBytesBefore = statFileBytes(walPath);
  try {
    const row = sqlite.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get() || {};
    const walBytesAfter = statFileBytes(walPath);
    const dbBytes = statFileBytes(dbPath);
    const summary = {
      reason,
      busy: row.busy ?? 0,
      log: row.log ?? 0,
      checkpointed: row.checkpointed ?? 0,
      dbBytes,
      walBytesBefore,
      walBytesAfter,
    };
    console.log(`[MStudio SQLite WAL Checkpoint:${reason}]`, JSON.stringify(summary));
    return summary;
  } catch (err) {
    console.error(`[MStudio SQLite WAL Checkpoint:${reason} Error]:`, err);
    return { reason, error: String(err), walBytesBefore, walBytesAfter: statFileBytes(walPath) };
  }
}

const env = {
  DB: d1,
  ENVIRONMENT: "production",
  LOG_LEVEL: "info",
  QUOTA_MODE: "SAFE",
  READER_EVENT_SAMPLING_RATE: "0.05",
  RAW_BUCKET: null,
  EVENTS_QUEUE: null,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || "",
  CMS_ADMIN_PASSWORD_SHA256: process.env.CMS_ADMIN_PASSWORD_SHA256 || "",
  OLLAMA_URL: process.env.OLLAMA_URL || "",
  OLLAMA_MODEL: process.env.OLLAMA_MODEL || "qwen2.5:3b",
};

const AUTOSEO_SECRET = (process.env.AUTOSEO_PARTNER_SECRET || "").trim();
const ADMIN_TOKEN = (process.env.ADMIN_TOKEN || "").trim();

function timingSafeEqualStr(a, b) {
  const aa = Buffer.from(String(a || ""));
  const bb = Buffer.from(String(b || ""));
  if (aa.length !== bb.length) return false;
  return crypto.timingSafeEqual(aa, bb);
}

function verifyAutoSeoSignature(rawBody, reqHeaders) {
  if (!AUTOSEO_SECRET) return false;
  const get = (k) => String(reqHeaders.get(k) || reqHeaders.get(k.toLowerCase()) || "");
  const auth = get("authorization");
  if (auth.startsWith("Bearer ")) {
    const token = auth.slice(7).trim();
    if (timingSafeEqualStr(token, AUTOSEO_SECRET)) return true;
  }
  const apiKey = get("x-api-key") || get("x-autoseo-key");
  if (apiKey && timingSafeEqualStr(apiKey, AUTOSEO_SECRET)) return true;

  const ts = get("x-autoseo-timestamp");
  const nonce = get("x-autoseo-nonce");
  const sig = get("x-autoseo-signature-256") || get("x-autoseo-signature");
  if (!ts || !nonce || !sig) return false;

  const tsNum = parseInt(ts, 10);
  if (!Number.isFinite(tsNum) || Math.abs(Date.now() - tsNum) > 5 * 60 * 1000) return false;
  const expectedPayload = `${ts}.${nonce}.${rawBody}`;
  const providedHex = sig.replace(/^v1=/, "").replace(/^sha256=/, "");
  const computedHex = crypto.createHmac("sha256", AUTOSEO_SECRET).update(expectedPayload).digest("hex");
  return timingSafeEqualStr(computedHex, providedHex);
}

function slugify(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

function ensureAutoSeoTable() {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS autoseo_articles (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      excerpt TEXT,
      content_markdown TEXT,
      content_html TEXT,
      featured_image TEXT,
      categories_json TEXT NOT NULL DEFAULT '[]',
      tags_json TEXT NOT NULL DEFAULT '[]',
      meta_title TEXT,
      meta_description TEXT,
      schema_jsonld TEXT,
      published_url TEXT,
      remote_published_url TEXT,
      status TEXT NOT NULL DEFAULT 'PUBLISHED',
      source TEXT NOT NULL DEFAULT 'autoseo',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_autoseo_articles_slug ON autoseo_articles(slug);
    CREATE INDEX IF NOT EXISTS idx_autoseo_articles_created_at ON autoseo_articles(created_at);
  `);
  // Wave 3 / UAPP v2.1 rich-html columns (idempotent: ALTER ADD COLUMN, never drop/rebuild)
  for (const col of [
    "render_mode TEXT NOT NULL DEFAULT 'MARKDOWN'",
    "raw_html_url TEXT",
    "source_origin TEXT NOT NULL DEFAULT 'INTERNATIONAL'",
    "sources_json TEXT NOT NULL DEFAULT '[]'",
    "takeaways_json TEXT NOT NULL DEFAULT '[]'",
    "faqs_json TEXT NOT NULL DEFAULT '[]'",
    "canonical_url TEXT",
    "translations_json TEXT NOT NULL DEFAULT '{}'",
    "has_en INTEGER NOT NULL DEFAULT 0",
  ]) {
    try {
      sqlite.exec(`ALTER TABLE autoseo_articles ADD COLUMN ${col}`);
    } catch {
      // Column already exists
    }
  }
  for (const col of ["display_name TEXT", "password_hash TEXT"]) {
    try {
      sqlite.exec(`ALTER TABLE users ADD COLUMN ${col}`);
    } catch {
      // Column already exists or users table not yet initialized
    }
  }
  ensureArticlesRichColumns();
}

// Core `articles` table rich-html columns (migration 0019). The base schema is
// created by 0001_v1.sql and is not re-run on BKNS, so apply the same six
// idempotent ADD COLUMNs here. Never drops or rebuilds the table.
function ensureArticlesRichColumns() {
  let existing = new Set();
  try {
    existing = new Set(sqlite.prepare("PRAGMA table_info(articles)").all().map((c) => c.name));
  } catch {
    // articles table not initialized yet; ensureAutoSeoTable callers run after core schema exists.
    return;
  }
  const articleCols = [
    "render_mode TEXT NOT NULL DEFAULT 'MARKDOWN'",
    "raw_html_url TEXT",
    "source_origin TEXT NOT NULL DEFAULT 'INTERNATIONAL'",
    "sources_json TEXT NOT NULL DEFAULT '[]'",
    "takeaways_json TEXT NOT NULL DEFAULT '[]'",
    "faqs_json TEXT NOT NULL DEFAULT '[]'",
    "translations_json TEXT NOT NULL DEFAULT '{}'",
    "has_en INTEGER NOT NULL DEFAULT 0",
  ];
  for (const col of articleCols) {
    const name = col.split(/\s+/)[0];
    if (existing.has(name)) continue;
    try {
      sqlite.exec(`ALTER TABLE articles ADD COLUMN ${col}`);
      console.log(`[migrate] articles: added column ${name}`);
    } catch (err) {
      // Duplicate column (race) or table absent; safe to ignore.
      console.warn(`[migrate] articles skip ${name}: ${err.message}`);
    }
  }
  try {
    sqlite.exec(`CREATE INDEX IF NOT EXISTS idx_articles_render_source ON articles (category_slug, source_origin, updated_at DESC)`);
    sqlite.exec(`CREATE INDEX IF NOT EXISTS idx_articles_has_en_updated ON articles (has_en, status, updated_at DESC)`);
  } catch (err) {
    console.warn(`[migrate] articles index skip: ${err.message}`);
  }
  try {
    const catCols = new Set(sqlite.prepare("PRAGMA table_info(categories)").all().map((c) => c.name));
    if (!catCols.has("label_en")) {
      sqlite.exec("ALTER TABLE categories ADD COLUMN label_en TEXT");
    }
  } catch {
    // categories table not initialized yet or column already exists
  }
}

const CATEGORY_ALIAS_MAP = {
  "tin-tuc-ai": "ai-channel",
  "tin-ai": "ai-channel",
  "ai": "ai-channel",
  "ai-agent": "ai-channel",
  "ai-agents": "ai-channel",
  "artificial-intelligence": "ai-channel",
  "machine-learning": "ai-channel",
  "llm": "ai-channel",
  "chatbot": "ai-channel",
  "tech": "cong-nghe",
  "technology": "cong-nghe",
  "phan-mem": "cong-nghe",
  "software": "cong-nghe",
  "cloud": "cong-nghe",
  "devops": "cong-nghe",
  "cybersecurity": "cong-nghe",
  "security": "cong-nghe",
  "crypto": "blockchain",
  "web3": "blockchain",
  "world": "the-gioi",
  "business": "kinh-doanh",
  "startup": "kinh-doanh",
  "economy": "kinh-te",
  "finance": "kinh-te",
  "science": "khoa-hoc",
  "education": "giao-duc",
  "edtech": "giao-duc",
  "health": "suc-khoe",
  "entertainment": "giai-tri",
  "life": "doi-song",
  "lifestyle": "doi-song",
  "sport": "the-thao",
  "sports": "the-thao",
  "auto": "xe",
  "car": "xe",
  "news": "thoi-su",
};

function normalizeCategorySlug(raw) {
  const candidates = [];
  const pushCandidate = (val) => {
    const s = slugify(val);
    if (!s) return;
    if (CATEGORY_ALIAS_MAP[s]) candidates.push(CATEGORY_ALIAS_MAP[s]);
    candidates.push(s);
  };
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const s = typeof item === "string" ? item : (item && typeof item === "object" ? (item.slug || item.name || "") : "");
      if (s) pushCandidate(s);
    }
  } else if (typeof raw === "string") {
    pushCandidate(raw);
  }
  const checkStmt = sqlite.prepare("SELECT slug FROM categories WHERE slug = ? LIMIT 1");
  for (const cand of candidates) {
    const found = checkStmt.get(cand);
    if (found && found.slug) return found.slug;
  }
  const fallback = checkStmt.get("cong-nghe") || checkStmt.get("thoi-su") || sqlite.prepare("SELECT slug FROM categories LIMIT 1").get();
  return (fallback && fallback.slug) || "thoi-su";
}

// Wave 3 / UAPP v2.1: extract RICH_HTML magazine + provenance fields from an AutoSEO publish payload.
function extractRichPublishFields(data) {
  const renderMode = String(data.renderMode || data.render_mode || "MARKDOWN").trim().toUpperCase() === "RICH_HTML"
    ? "RICH_HTML"
    : "MARKDOWN";
  const rawHtmlUrl = String(data.rawHtmlUrl || data.raw_html_url || "").trim() || null;
  const sourceOrigin = String(data.sourceOrigin || data.source_origin || "INTERNATIONAL").trim().toUpperCase() || "INTERNATIONAL";
  const canonicalUrl = String(data.canonicalUrl || data.canonical_url || "").trim() || null;

  const toJsonArray = (val) => {
    if (Array.isArray(val)) return JSON.stringify(val);
    if (typeof val === "string" && val.trim()) {
      try {
        const parsed = JSON.parse(val);
        return JSON.stringify(Array.isArray(parsed) ? parsed : []);
      } catch {
        return JSON.stringify([val]);
      }
    }
    return "[]";
  };

  let translationsObj = {};
  const rawTranslations = data.translations ?? data.translations_json;
  if (rawTranslations && typeof rawTranslations === "object" && !Array.isArray(rawTranslations)) {
    translationsObj = rawTranslations;
  } else if (typeof rawTranslations === "string" && rawTranslations.trim()) {
    try {
      const parsed = JSON.parse(rawTranslations);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        translationsObj = parsed;
      }
    } catch {
      translationsObj = {};
    }
  }
  const enBlock = translationsObj && typeof translationsObj.en === "object" && translationsObj.en ? translationsObj.en : null;
  const hasEn = enBlock && Boolean(
    String(enBlock.title || "").trim() ||
    String(enBlock.rawHtml || enBlock.contentHtml || enBlock.contentMarkdown || enBlock.body || "").trim()
  ) ? 1 : 0;

  return {
    renderMode,
    rawHtmlUrl,
    sourceOrigin,
    sourcesJson: toJsonArray(data.sources),
    takeawaysJson: toJsonArray(data.takeaways ?? data.keyTakeaways),
    faqsJson: toJsonArray(data.faq ?? data.faqs),
    canonicalUrl,
    translationsJson: JSON.stringify(translationsObj),
    hasEn,
  };
}

// W4-08: internal AutoSEO/media origins that must never appear in public HTML,
// og:image or JSON-LD. Their media URLs are rewritten to the same-origin MStudio
// media proxy (/api/media?u=...), which streams the bytes server-side with cache
// headers. Comma-separated override via AUTOSEO_MEDIA_HOSTS.
const INTERNAL_MEDIA_HOSTS = (process.env.AUTOSEO_MEDIA_HOSTS || "autoseo.minds.io.vn")
  .split(",")
  .map((h) => h.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, ""))
  .filter(Boolean);

const PUBLIC_SITE_ORIGIN = (process.env.PUBLIC_SITE_ORIGIN || "https://mstudio.minds.io.vn").replace(/\/+$/, "");

function isInternalMediaUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  return INTERNAL_MEDIA_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

function toPublicMediaProxyUrl(rawUrl) {
  if (!isInternalMediaUrl(rawUrl)) return rawUrl;
  return `${PUBLIC_SITE_ORIGIN}/api/media?u=${encodeURIComponent(rawUrl)}`;
}

// Rewrites every internal media URL found in a free-form text field (HTML src/srcset,
// Markdown image syntax, JSON-LD, or a bare URL) to the same-origin media proxy.
// Idempotent: already-proxied URLs (mstudio.../api/media?u=) are left untouched because
// their host is the public site origin, not an internal media host.
function rewriteInternalMediaUrls(value) {
  if (value === null || value === undefined) return value;
  if (typeof value !== "string") return value;
  if (value === "" || INTERNAL_MEDIA_HOSTS.length === 0) return value;

  const hostPattern = INTERNAL_MEDIA_HOSTS
    .map((h) => h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  // Match http(s)://<internal-host>/<path>, stopping at whitespace, quotes, angle
  // brackets, parentheses, backslashes or closing square brackets (covers HTML
  // attributes, srcset, Markdown ![]() and JSON string values).
  const re = new RegExp(`https?://(?:${hostPattern})[^\\s"'<>()\\\\\\]]*`, "gi");

  return value.replace(re, (match) => {
    // Strip trailing HTML entities / punctuation that are not part of the URL.
    let clean = match.replace(/&(?:amp|#38);?$/i, "&").replace(/[.,;:!?]+$/, "");
    const trailing = match.slice(clean.length);
    const proxied = toPublicMediaProxyUrl(clean);
    return proxied + trailing;
  });
}

// Only allow same-bucket MinIO object keys/URLs to be proxied; never fetch arbitrary hosts.
function resolveMinioObjectUrl(rawUrl) {
  const endpoint = (process.env.S3_ENDPOINT || "https://s3.minds.io.vn").replace(/\/+$/, "");
  const bucket = process.env.S3_MEDIA_BUCKET || "mstudio-media";
  if (!rawUrl) return null;
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    // Treat as an object key within the configured bucket
    const key = String(rawUrl).replace(/^\/+/, "");
    if (!key || key.includes("..")) return null;
    return { url: `${endpoint}/${bucket}/${key}`, key };
  }
  const allowedHosts = [new URL(endpoint).host];
  if (u.host !== allowedHosts[0]) return null;
  const prefix = `/${bucket}/`;
  if (!u.pathname.startsWith(prefix)) return null;
  const key = decodeURIComponent(u.pathname.slice(prefix.length));
  if (!key || key.includes("..")) return null;
  return { url: u.toString(), key };
}

// SigV4-signed GET for a MinIO object (reuses the same credentials/signing scheme as s3-mirror.js).
async function fetchMinioObject(objectUrl) {
  const accessKey = (process.env.S3_ACCESS_KEY || "").trim();
  const secretKey = (process.env.S3_SECRET_KEY || "").trim();
  const region = process.env.S3_REGION || "us-east-1";
  if (!accessKey || !secretKey) {
    return { error: "S3 credentials not configured", status: 503 };
  }
  const u = new URL(objectUrl);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = crypto.createHash("sha256").update("").digest("hex");

  const canonicalHeaders =
    `host:${u.host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonicalRequest = [
    "GET",
    u.pathname,
    u.search.replace(/^\?/, ""),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    crypto.createHash("sha256").update(canonicalRequest).digest("hex"),
  ].join("\n");

  const kDate = crypto.createHmac("sha256", `AWS4${secretKey}`).update(dateStamp).digest();
  const kRegion = crypto.createHmac("sha256", kDate).update(region).digest();
  const kService = crypto.createHmac("sha256", kRegion).update("s3").digest();
  const signingKey = crypto.createHmac("sha256", kService).update("aws4_request").digest();
  const signature = crypto.createHmac("sha256", signingKey).update(stringToSign).digest("hex");
  const authorization =
    `AWS4-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await fetch(objectUrl, {
    method: "GET",
    headers: {
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      Authorization: authorization,
    },
    signal: AbortSignal.timeout(20000),
  });
  return { res };
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return { raw: "", data: {} };
  try {
    return { raw, data: JSON.parse(raw) };
  } catch {
    return { raw, data: null };
  }
}

function sendJson(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

// W4 security headers (7/7) for the public API origin api-mstudio.minds.io.vn.
// Applied as response defaults via setHeader; individual routes may override
// (e.g. the sandboxed raw-html proxy sets its own CSP). writeHead headers take
// precedence over these defaults, so route-specific values are preserved.
const DEFAULT_SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Cross-Origin-Opener-Policy": "same-origin",
};

function applyDefaultSecurityHeaders(res) {
  for (const [key, value] of Object.entries(DEFAULT_SECURITY_HEADERS)) {
    if (!res.hasHeader(key)) res.setHeader(key, value);
  }
}

// 🛑 Abusive scraper bots to block instantly (0.01ms CPU)
const BLOCKED_BOT_REGEX = /Reflectionbot|Bytespider|PetalBot|Amazonbot/i;
// 🟢 Legitimate AI Search & SEO Indexers to welcome
const ALLOWED_AI_SEARCH_BOT_REGEX = /GPTBot|OAI-SearchBot|ClaudeBot|PerplexityBot|Applebot|Googlebot|Bingbot/i;

function isAdminAuthorized(req) {
  // C-04 / M-02: Fail-closed, Bearer header only (no ?token= query string), timing-safe compare
  if (!ADMIN_TOKEN) return false;
  const authHeader = String(req.headers.authorization || "").trim();
  if (!authHeader.startsWith("Bearer ")) return false;
  const token = authHeader.slice(7).trim();
  return timingSafeEqualStr(token, ADMIN_TOKEN);
}

let ingestRunning = false;
let lastIngestSummary = null;
let sitemapCache = { limit: 0, body: "", expiresAt: 0 };
let newsSitemapCache = { key: "", body: "", expiresAt: 0 };

function invalidateSitemapCache() {
  sitemapCache = { limit: 0, body: "", expiresAt: 0 };
  newsSitemapCache = { key: "", body: "", expiresAt: 0 };
}

function triggerBackgroundIngest(maxFeeds, sourceLabel) {
  if (ingestRunning) {
    return false;
  }
  ingestRunning = true;
  const ingestScript = path.join(__dirname, "ingest.js");
  const child = spawn(process.execPath, [ingestScript, String(maxFeeds)], {
    cwd: __dirname,
    stdio: "ignore",
  });
  child.on("exit", (code) => {
    ingestRunning = false;
    lastIngestSummary = { sourceLabel, maxFeeds, exitCode: code, finishedAt: new Date().toISOString() };
    invalidateSitemapCache();
    runWalCheckpoint(sourceLabel);
  });
  child.on("error", (err) => {
    ingestRunning = false;
    console.error(`[${sourceLabel} Spawn Error]:`, err);
  });
  return true;
}

const RENDERED_CACHE_TTL_MS = 300_000;
const renderedArticleCache = new Map();

const server = http.createServer(async (req, res) => {
  try {
    // W4: default security headers for every response on api-mstudio.minds.io.vn.
    applyDefaultSecurityHeaders(res);

    const userAgent = req.headers["user-agent"] || "";

    // 🛑 Chặn đứng abusive scrapers ngay từ cổng HTTP server (0.01ms CPU, trước SQLite/Worker)
    if (BLOCKED_BOT_REGEX.test(userAgent)) {
      res.writeHead(403, {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Robots-Tag": "noindex, nofollow",
        "Connection": "close",
      });
      res.end("Access Forbidden: Aggressive scraper bot blocked.");
      return;
    }

    const host = req.headers.host || "api-mstudio.minds.io.vn";
    const url = new URL(req.url, `https://${host}`);
    const method = req.method;

    // Standardized Healthcheck Endpoint
    if (url.pathname === "/health" && method === "GET") {
      return sendJson(res, 200, { ok: true, service: "mstudio-bkns-api", ts: new Date().toISOString() });
    }

    // AutoSEO UAPP Receiver (mstudio.minds.io.vn satellite)
    if (url.pathname.startsWith("/api/autoseo")) {
      ensureAutoSeoTable();
      const action = url.pathname.replace(/^\/api\/autoseo\/?/, "").replace(/\/+$/, "");
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) for (const item of v) headers.append(k, item);
        else if (v !== undefined) headers.set(k, String(v));
      }

      if (method === "GET" && action === "health") {
        return sendJson(res, 200, {
          status: "ok",
          service: "MStudio API",
          canPublish: true,
          protocolVersion: "1.0",
          timestamp: new Date().toISOString(),
        });
      }

      if (method === "GET" && action === "categories") {
        const rows = sqlite.prepare("SELECT slug, label_vi, status FROM categories ORDER BY sort ASC, slug ASC").all();
        const categories = rows
          .filter((r) => r.status === "active")
          .map((r) => ({ id: r.slug, slug: r.slug, name: r.label_vi }));
        return sendJson(res, 200, { categories });
      }

      if (method === "GET" && action === "indexed-urls") {
        const limit = Math.max(1, Math.min(200, parseInt(url.searchParams.get("limit") || "100", 10)));
        const rows = sqlite.prepare(
          `SELECT a.id, a.slug, COALESCE(r.title, a.meta_title, a.slug) AS title, a.canonical_url, a.category_slug
           FROM articles a
           LEFT JOIN article_revisions r ON r.id = a.published_revision_id
           WHERE a.status IN ('published', 'updated', 'corrected') AND a.slug IS NOT NULL
           ORDER BY a.updated_at DESC, a.id DESC
           LIMIT ?`
        ).all(limit);
        const base = "https://mstudio.minds.io.vn";
        const items = rows.map((r) => ({
          id: r.id,
          slug: r.slug,
          title: cleanText(r.title || "") || r.slug,
          canonicalUrl: r.canonical_url || `${base}/bai-viet/${r.slug}`,
        }));
        return sendJson(res, 200, { items });
      }

      const { raw, data } = await readJsonBody(req);
      const sigHeaders = new Headers(headers);
      if (!verifyAutoSeoSignature(raw, sigHeaders)) {
        return sendJson(res, 401, { success: false, error: "Invalid signature or unauthorized" });
      }

      if (method === "POST" && action === "publish") {
        if (!data || typeof data !== "object") {
          return sendJson(res, 400, { success: false, error: "Invalid JSON payload" });
        }
        const title = cleanText(String(data.title || ""));
        const slug = slugify(data.slug || title);
        // W4-08: rewrite internal autoseo media origins to the same-origin MStudio
        // media proxy BEFORE any persistence, so rendered HTML, og:image and JSON-LD
        // never expose autoseo.minds.io.vn to browsers or crawlers.
        const contentMarkdown = rewriteInternalMediaUrls(
          normalizeMarkdownBody(String(data.contentMarkdown || data.content || ""), title)
        );
        const contentHtml = rewriteInternalMediaUrls(
          stripMarkdownFences(String(data.contentHtml || "")).trim()
        );
        const plainBody = (contentMarkdown || cleanText(contentHtml)).trim();
        const excerpt = cleanText(String(data.excerpt || data.seo?.metaDescription || "")).slice(0, 500);
        if (!title || !slug || !plainBody) {
          return sendJson(res, 400, { success: false, error: "Missing required fields: title, slug, contentMarkdown/contentHtml" });
        }
        const wordCount = plainBody.split(/\s+/).filter(Boolean).length;
        if (wordCount < 60) {
          return sendJson(res, 422, { success: false, error: `QualityGate: article body too short (${wordCount} words < 60)` });
        }

        const nowIso = new Date().toISOString();
        const categorySlug = normalizeCategorySlug(data.categories || data.category);
        const rawFeaturedImage = String(data.featuredImage?.url || data.featuredImageUrl || "").trim() || null;
        const featuredImage = rawFeaturedImage ? toPublicMediaProxyUrl(rawFeaturedImage) : null;
        const tags = Array.isArray(data.tags) ? data.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 20) : [];
        const metaTitle = cleanText(String(data.seo?.metaTitle || data.metaTitle || title)).slice(0, 180);
        const metaDescription = cleanText(String(data.seo?.metaDescription || data.metaDescription || excerpt)).slice(0, 320);
        const rawSchemaJsonLd = data.seo?.schemaJsonLd || data.schemaJsonLd ? JSON.stringify(data.seo?.schemaJsonLd || data.schemaJsonLd) : null;
        const schemaJsonLd = rawSchemaJsonLd ? rewriteInternalMediaUrls(rawSchemaJsonLd) : null;
        const publishedUrl = `https://mstudio.minds.io.vn/bai-viet/${slug}`;
        const rich = extractRichPublishFields(data);

        // Upsert into MStudio's core schema (stories + articles + article_revisions)
        const existingArticle = sqlite.prepare("SELECT id, story_id, current_revision_id FROM articles WHERE slug = ? LIMIT 1").get(slug);
        if (existingArticle) {
          const revId = crypto.randomUUID();
          const nextRevNum = (sqlite.prepare("SELECT COALESCE(MAX(revision_number),0)+1 AS n FROM article_revisions WHERE article_id=?").get(existingArticle.id)?.n) || 2;
          sqlite.prepare(`INSERT INTO article_revisions (id, article_id, revision_number, title, body, summary, created_at) VALUES (?,?,?,?,?,?,?)`)
            .run(revId, existingArticle.id, nextRevNum, title, contentMarkdown || contentHtml, excerpt, nowIso);
          sqlite.prepare(`UPDATE articles SET status='published', current_revision_id=?, published_revision_id=?, publish_key=?, updated_at=?, category_slug=?, hero_image_url=?, meta_title=?, meta_description=?, canonical_url=?, og_image_url=?, render_mode=?, raw_html_url=?, source_origin=?, sources_json=?, takeaways_json=?, faqs_json=?, translations_json=?, has_en=? WHERE id=?`)
            .run(revId, revId, `${existingArticle.id}:${revId}`, nowIso, categorySlug, featuredImage, metaTitle, metaDescription, rich.canonicalUrl || publishedUrl, featuredImage, rich.renderMode, rich.rawHtmlUrl, rich.sourceOrigin, rich.sourcesJson, rich.takeawaysJson, rich.faqsJson, rich.translationsJson, rich.hasEn, existingArticle.id);
          sqlite.prepare(`UPDATE stories SET title=?, summary=?, updated_at=? WHERE id=?`).run(title, excerpt, nowIso, existingArticle.story_id);
          ensureAutoSeoTable();
          sqlite.prepare(`INSERT OR REPLACE INTO autoseo_articles (id,slug,title,excerpt,content_markdown,content_html,featured_image,categories_json,tags_json,meta_title,meta_description,schema_jsonld,published_url,remote_published_url,status,source,created_at,updated_at,render_mode,raw_html_url,source_origin,sources_json,takeaways_json,faqs_json,canonical_url,translations_json,has_en) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'PUBLISHED','autoseo',?,?,?,?,?,?,?,?,?,?,?)`)
            .run(`autoseo_${existingArticle.id}`, slug, title, excerpt, contentMarkdown, contentHtml, featuredImage, JSON.stringify([categorySlug]), JSON.stringify(tags), metaTitle, metaDescription, schemaJsonLd, publishedUrl, publishedUrl, nowIso, nowIso, rich.renderMode, rich.rawHtmlUrl, rich.sourceOrigin, rich.sourcesJson, rich.takeawaysJson, rich.faqsJson, rich.canonicalUrl || publishedUrl, rich.translationsJson, rich.hasEn);
          invalidateSitemapCache();
          return sendJson(res, 200, { success: true, articleId: existingArticle.id, publishedUrl, url: publishedUrl, slug, updated: true });
        }

        const articleId = crypto.randomUUID();
        const storyId = crypto.randomUUID();
        const revId = crypto.randomUUID();
        const publishKey = `${articleId}:${revId}`;
        sqlite.prepare(`INSERT INTO stories (id, title, summary, status, created_at, updated_at) VALUES (?,?,?, 'published', ?, ?)`)
          .run(storyId, title, excerpt, nowIso, nowIso);
        sqlite.prepare(`INSERT INTO articles (id, story_id, status, current_revision_id, published_revision_id, publish_key, created_at, updated_at, slug, category_slug, hero_image_url, video_url, meta_title, meta_description, canonical_url, og_image_url, keywords, source_count, quality_score, is_breaking, is_trending, render_mode, raw_html_url, source_origin, sources_json, takeaways_json, faqs_json, translations_json, has_en) VALUES (?,?, 'published', ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 1, 90, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(articleId, storyId, revId, revId, publishKey, nowIso, nowIso, slug, categorySlug, featuredImage, metaTitle, metaDescription, rich.canonicalUrl || publishedUrl, featuredImage, tags.join(", "), rich.renderMode, rich.rawHtmlUrl, rich.sourceOrigin, rich.sourcesJson, rich.takeawaysJson, rich.faqsJson, rich.translationsJson, rich.hasEn);
        sqlite.prepare(`INSERT INTO article_revisions (id, article_id, revision_number, title, body, summary, created_at) VALUES (?,?,1,?,?,?,?)`)
          .run(revId, articleId, title, contentMarkdown || contentHtml, excerpt, nowIso);

        ensureAutoSeoTable();
        sqlite.prepare(`INSERT OR REPLACE INTO autoseo_articles (id,slug,title,excerpt,content_markdown,content_html,featured_image,categories_json,tags_json,meta_title,meta_description,schema_jsonld,published_url,remote_published_url,status,source,created_at,updated_at,render_mode,raw_html_url,source_origin,sources_json,takeaways_json,faqs_json,canonical_url,translations_json,has_en) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'PUBLISHED','autoseo',?,?,?,?,?,?,?,?,?,?,?)`)
          .run(`autoseo_${articleId}`, slug, title, excerpt, contentMarkdown, contentHtml, featuredImage, JSON.stringify([categorySlug]), JSON.stringify(tags), metaTitle, metaDescription, schemaJsonLd, publishedUrl, publishedUrl, nowIso, nowIso, rich.renderMode, rich.rawHtmlUrl, rich.sourceOrigin, rich.sourcesJson, rich.takeawaysJson, rich.faqsJson, rich.canonicalUrl || publishedUrl, rich.translationsJson, rich.hasEn);

        invalidateSitemapCache();
        return sendJson(res, 200, { success: true, articleId, publishedUrl, url: publishedUrl, slug, created: true });
      }

      if (method === "DELETE" && action.startsWith("articles/")) {
        const target = decodeURIComponent(action.replace(/^articles\//, "")).trim();
        if (!target) return sendJson(res, 400, { success: false, error: "Missing article id/slug" });
        const rawId = target.replace(/^autoseo_/, "");
        const nowIso = new Date().toISOString();
        const info = sqlite.prepare("DELETE FROM autoseo_articles WHERE id = ? OR id = ? OR slug = ?").run(target, `autoseo_${rawId}`, target);
        const coreInfo = sqlite.prepare("UPDATE articles SET status = 'retracted', updated_at = ? WHERE id = ? OR slug = ?").run(nowIso, rawId, target);
        if (info.changes > 0 || coreInfo.changes > 0) invalidateSitemapCache();
        return sendJson(res, 200, { success: true, deleted: info.changes > 0 || coreInfo.changes > 0, target });
      }

      return sendJson(res, 404, { success: false, error: `Unsupported action: ${action}` });
    }

    // Wave 3: RICH_HTML magazine raw-HTML proxy. Streams the stored MinIO object for an
    // article slug inside a sandboxed frame. Same-bucket only; no arbitrary-host fetch.
    const rawHtmlMatch = url.pathname.match(/^\/api\/articles\/([^/]+)\/raw-html\/?$/);
    if (rawHtmlMatch && method === "GET") {
      const slug = decodeURIComponent(rawHtmlMatch[1]).trim();
      if (!slug) return sendJson(res, 400, { success: false, error: "Missing slug" });

      const row = sqlite.prepare(
        `SELECT slug, render_mode, raw_html_url, status
         FROM articles
         WHERE slug = ?
         LIMIT 1`
      ).get(slug);

      if (!row || !row.raw_html_url) {
        return sendJson(res, 404, { success: false, error: "No raw HTML artifact for this article" });
      }

      const target = resolveMinioObjectUrl(row.raw_html_url);
      if (!target) {
        return sendJson(res, 400, { success: false, error: "Invalid raw_html_url origin" });
      }

      try {
        const fetched = await fetchMinioObject(target.url);
        if (fetched.error) {
          return sendJson(res, fetched.status || 502, { success: false, error: fetched.error });
        }
        const upstream = fetched.res;
        if (!upstream.ok) {
          const errText = await upstream.text().catch(() => "");
          console.warn(`[raw-html] MinIO GET ${upstream.status} for ${target.key}: ${errText.slice(0, 160)}`);
          return sendJson(res, upstream.status === 404 ? 404 : 502, { success: false, error: "Upstream object unavailable" });
        }

        const buf = Buffer.from(await upstream.arrayBuffer());
        // This artifact is intentionally framed by the magazine viewer (possibly
        // cross-site via the web origin); the sandbox CSP is the framing guard, so
        // opt out of the global X-Frame-Options SAMEORIGIN default for this route.
        res.removeHeader("X-Frame-Options");
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": "sandbox allow-same-origin; frame-ancestors https://mstudio.minds.io.vn https://api-mstudio.minds.io.vn",
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "public, max-age=300",
          "Content-Length": buf.length,
        });
        res.end(buf);
      } catch (err) {
        console.error(`[raw-html] proxy error for slug=${slug}:`, err);
        return sendJson(res, 502, { success: false, error: "Failed to stream raw HTML" });
      }
      return;
    }

    // Admin Ingest Endpoint for on-demand trigger or webhook
    if (url.pathname === "/api/admin/ingest" && method === "POST") {
      if (!isAdminAuthorized(req)) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "UNAUTHORIZED", message: "Invalid or missing Bearer token" }));
        return;
      }

      const maxFeeds = Math.max(1, Math.min(Number(url.searchParams.get("maxFeeds")) || 25, 50));
      const isAsync = url.searchParams.get("async") === "true" || url.searchParams.get("async") === "1";

      if (isAsync) {
        const started = triggerBackgroundIngest(maxFeeds, "Admin-Ingest");
        res.writeHead(started ? 202 : 200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          ok: true,
          status: started ? "accepted" : "already_running",
          maxFeeds,
          lastIngestSummary
        }));
        return;
      }

      if (ingestRunning) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, status: "already_running", lastIngestSummary }));
        return;
      }

      ingestRunning = true;
      try {
        const { runIngest } = await import("./ingest.js");
        const summary = await runIngest({ maxFeeds });
        lastIngestSummary = summary;
        invalidateSitemapCache();
        const checkpoint = runWalCheckpoint("Admin-Ingest");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, summary, checkpoint }));
      } finally {
        ingestRunning = false;
      }
      return;
    }

    // Admin Cleanup Endpoint for legacy HTML/boilerplate/duplicate articles
    if (url.pathname === "/api/admin/cleanup" && method === "POST") {
      if (!isAdminAuthorized(req)) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "UNAUTHORIZED", message: "Invalid or missing Bearer token" }));
        return;
      }

      const apply = url.searchParams.get("apply") === "true" || url.searchParams.get("apply") === "1";
      const summary = runCleanup(sqlite, apply);
      if (apply) invalidateSitemapCache();
      const checkpoint = apply ? runWalCheckpoint("Admin-Cleanup") : undefined;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, summary, ...(checkpoint ? { checkpoint } : {}) }));
      return;
    }

    // Admin SQLite WAL Checkpoint Endpoint (reclaims mstudio.db-wal space)
    if (url.pathname === "/api/admin/checkpoint" && method === "POST") {
      if (!isAdminAuthorized(req)) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "UNAUTHORIZED", message: "Invalid or missing Bearer token" }));
        return;
      }

      const checkpoint = runWalCheckpoint("Admin-API");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: !checkpoint.error, checkpoint }));
      return;
    }

    // Lightweight Sitemap Endpoint (60s in-memory cache on BKNS SQLite)
    // Pre-rendered Article Endpoint (Option B: offload SSR regex/markdown/related CPU from Cloudflare Worker to BKNS Node 24)
    const renderedMatch = method === "GET" ? /^\/articles\/([^/]+)\/rendered$/.exec(url.pathname) : null;
    if (renderedMatch) {
      let slugParam = "";
      try {
        slugParam = decodeURIComponent(renderedMatch[1]);
      } catch {
        return sendJson(res, 400, { error: "BAD_SLUG" });
      }
      const cacheKey = slugParam.toLowerCase();
      const now = Date.now();
      const cached = renderedArticleCache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=900",
          "X-Rendered-Cache": "HIT",
        });
        res.end(cached.json);
        return;
      }
      if (cached) renderedArticleCache.delete(cacheKey);

      const artReq = new Request(new URL(`/articles/${encodeURIComponent(slugParam)}`, url.origin), {
        method: "GET",
        headers: { Accept: "application/json" },
      });
      const artRes = await worker.fetch(artReq, env, { waitUntil: () => {} });
      if (artRes.status === 404) {
        return sendJson(res, 404, { error: "NOT_FOUND" });
      }
      if (!artRes.ok) {
        return sendJson(res, artRes.status, { error: "UPSTREAM_ERROR" });
      }
      const artPayload = await artRes.json();
      const articleObj = artPayload && artPayload.article;
      if (!articleObj) {
        return sendJson(res, 404, { error: "NOT_FOUND" });
      }

      let relatedRows = [];
      try {
        const catSlug = articleObj.categorySlug || "";
        if (catSlug) {
          relatedRows = sqlite.prepare(
            `SELECT a.id, a.slug, COALESCE(r.title, '') AS title
             FROM articles a
             LEFT JOIN article_revisions r ON r.id = a.published_revision_id
             WHERE a.status = 'published' AND a.category_slug = ? AND a.id != ?
             ORDER BY a.updated_at DESC
             LIMIT 4`
          ).all(catSlug, articleObj.id);
        } else {
          relatedRows = sqlite.prepare(
            `SELECT a.id, a.slug, COALESCE(r.title, '') AS title
             FROM articles a
             LEFT JOIN article_revisions r ON r.id = a.published_revision_id
             WHERE a.status = 'published' AND a.id != ?
             ORDER BY a.updated_at DESC
             LIMIT 4`
          ).all(articleObj.id);
        }
      } catch (relErr) {
        console.warn("[rendered] related query skipped:", relErr.message);
      }

      const renderedPayload = buildRenderedArticlePayload(articleObj, relatedRows);
      const jsonBody = JSON.stringify(renderedPayload);
      renderedArticleCache.set(cacheKey, { expiresAt: now + RENDERED_CACHE_TTL_MS, json: jsonBody });
      if (renderedArticleCache.size > 300) {
        const oldest = renderedArticleCache.keys().next().value;
        if (oldest) renderedArticleCache.delete(oldest);
      }
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=900",
        "X-Rendered-Cache": "MISS",
      });
      res.end(jsonBody);
      return;
    }

    if (url.pathname === "/articles/sitemap" && method === "GET") {
      const rawLimit = Number(url.searchParams.get("limit") || "50000");
      const limit = Number.isFinite(rawLimit)
        ? Math.max(1, Math.min(50000, Math.floor(rawLimit)))
        : 50000;
      const nowMs = Date.now();
      let payloadJson = "";
      if (sitemapCache.body && sitemapCache.limit === limit && nowMs < sitemapCache.expiresAt) {
        payloadJson = sitemapCache.body;
      } else {
        const rows = sqlite.prepare(
          `SELECT id, slug, canonical_url AS canonicalUrl, updated_at AS updatedAt
           FROM articles
           WHERE status IN ('published', 'updated', 'corrected')
           ORDER BY updated_at DESC, id DESC
           LIMIT ?`
        ).all(limit);
        payloadJson = JSON.stringify({ rows });
        sitemapCache = { limit, body: payloadJson, expiresAt: nowMs + 60_000 };
      }
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=300",
      });
      res.end(payloadJson);
      return;
    }

    // Lightweight News Sitemap Endpoint (48h SQLite window + 60s in-memory cache)
    if (url.pathname === "/articles/news-sitemap" && method === "GET") {
      const rawHours = Number(url.searchParams.get("hours") || "48");
      const hours = Number.isFinite(rawHours)
        ? Math.max(1, Math.min(168, Math.floor(rawHours)))
        : 48;
      const rawLimit = Number(url.searchParams.get("limit") || "1000");
      const limit = Number.isFinite(rawLimit)
        ? Math.max(1, Math.min(1000, Math.floor(rawLimit)))
        : 1000;
      const cacheKey = `${hours}:${limit}`;
      const nowMs = Date.now();
      let payloadJson = "";
      if (newsSitemapCache.body && newsSitemapCache.key === cacheKey && nowMs < newsSitemapCache.expiresAt) {
        payloadJson = newsSitemapCache.body;
      } else {
        const sinceIso = new Date(nowMs - hours * 60 * 60 * 1000).toISOString();
        const rows = sqlite.prepare(
          `SELECT a.id, a.slug, COALESCE(r.title, a.meta_title, a.slug) AS title, a.updated_at AS updatedAt
           FROM articles a
           LEFT JOIN article_revisions r ON r.id = a.published_revision_id
           WHERE a.status IN ('published', 'updated', 'corrected')
             AND a.slug IS NOT NULL
             AND a.updated_at >= ?
           ORDER BY a.updated_at DESC, a.id DESC
           LIMIT ?`
        ).all(sinceIso, limit);
        payloadJson = JSON.stringify({ rows });
        newsSitemapCache = { key: cacheKey, body: payloadJson, expiresAt: nowMs + 60_000 };
      }
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=300",
      });
      res.end(payloadJson);
      return;
    }

    // Admin Delta Endpoint for daily D1 sync
    if (url.pathname === "/api/admin/delta" && method === "GET") {
      if (!isAdminAuthorized(req)) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "UNAUTHORIZED", message: "Invalid or missing Bearer token" }));
        return;
      }

      const mode = (url.searchParams.get("mode") || "created").trim().toLowerCase();
      const since = url.searchParams.get("since") || "1970-01-01T00:00:00.000Z";
      const limit = Math.max(1, Math.min(Number(url.searchParams.get("limit")) || 300, 1000));
      const idsParam = url.searchParams.get("ids");
      const slugsParam = url.searchParams.get("slugs");

      let articles = [];
      if (idsParam) {
        const ids = idsParam.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 200);
        if (ids.length > 0) {
          const ph = ids.map(() => "?").join(",");
          articles = sqlite.prepare(`SELECT * FROM articles WHERE id IN (${ph})`).all(...ids);
        }
      } else if (slugsParam) {
        const slugs = slugsParam.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 200);
        if (slugs.length > 0) {
          const ph = slugs.map(() => "?").join(",");
          articles = sqlite.prepare(`SELECT * FROM articles WHERE slug IN (${ph})`).all(...slugs);
        }
      } else if (mode === "autoseo") {
        ensureAutoSeoTable();
        articles = sqlite.prepare(
          `SELECT DISTINCT a.*
           FROM articles a
           LEFT JOIN article_revisions r ON r.id = a.published_revision_id
           WHERE a.status IN ('published', 'updated', 'corrected')
             AND (
               a.slug IN (SELECT slug FROM autoseo_articles)
               OR ('autoseo_' || a.id) IN (SELECT id FROM autoseo_articles)
               OR r.summary LIKE 'Phân tích chuyên sâu về%'
               OR r.body LIKE '%\`\`\`markdown%'
             )
           ORDER BY a.updated_at DESC, a.id ASC
           LIMIT ?`
        ).all(limit);
      } else if (mode === "updated") {
        articles = sqlite.prepare(
          "SELECT * FROM articles WHERE updated_at > ? ORDER BY updated_at ASC, id ASC LIMIT ?"
        ).all(since, limit);
      } else {
        articles = sqlite.prepare(
          "SELECT * FROM articles WHERE created_at > ? ORDER BY created_at ASC LIMIT ?"
        ).all(since, limit);
      }

      const articleIds = articles.map((a) => a.id);
      const storyIds = [...new Set(articles.map((a) => a.story_id).filter(Boolean))];

      let stories = [];
      if (storyIds.length > 0) {
        const placeholders = storyIds.map(() => "?").join(",");
        stories = sqlite.prepare(`SELECT * FROM stories WHERE id IN (${placeholders})`).all(...storyIds);
      }

      let revisions = [];
      if (articleIds.length > 0) {
        const placeholders = articleIds.map(() => "?").join(",");
        revisions = sqlite.prepare(`SELECT * FROM article_revisions WHERE article_id IN (${placeholders})`).all(...articleIds);
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        ok: true,
        mode,
        since,
        count: articles.length,
        articles,
        stories,
        revisions
      }));
      return;
    }

    // Admin Import-Delta Endpoint for 2-way D1 -> BKNS sync
    if (url.pathname === "/api/admin/import-delta" && method === "POST") {
      if (!isAdminAuthorized(req)) {
        return sendJson(res, 401, { error: "UNAUTHORIZED", message: "Invalid or missing Bearer token" });
      }
      const { data } = await readJsonBody(req);
      if (!data || typeof data !== "object") {
        return sendJson(res, 400, { ok: false, error: "Invalid JSON payload" });
      }
      const stories = Array.isArray(data.stories) ? data.stories : [];
      const articles = Array.isArray(data.articles) ? data.articles : [];
      const revisions = Array.isArray(data.revisions) ? data.revisions : [];

      let importedStories = 0;
      let importedArticles = 0;
      let importedRevisions = 0;

      const upsertStoryStmt = sqlite.prepare(`
        INSERT INTO stories (id, title, summary, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          summary = excluded.summary,
          status = excluded.status,
          updated_at = excluded.updated_at
        WHERE excluded.updated_at > stories.updated_at
      `);
      const upsertArticleStmt = sqlite.prepare(`
        INSERT INTO articles (
          id, story_id, status, current_revision_id, published_revision_id, publish_key,
          created_at, updated_at, slug, category_slug, hero_image_url, video_url,
          meta_title, meta_description, canonical_url, og_image_url, keywords,
          source_count, quality_score, is_breaking, is_trending,
          translations_json, has_en
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          status = excluded.status,
          current_revision_id = excluded.current_revision_id,
          published_revision_id = excluded.published_revision_id,
          publish_key = excluded.publish_key,
          updated_at = excluded.updated_at,
          category_slug = excluded.category_slug,
          hero_image_url = excluded.hero_image_url,
          video_url = excluded.video_url,
          meta_title = excluded.meta_title,
          meta_description = excluded.meta_description,
          canonical_url = excluded.canonical_url,
          og_image_url = excluded.og_image_url,
          keywords = excluded.keywords,
          translations_json = excluded.translations_json,
          has_en = excluded.has_en
        WHERE excluded.updated_at > articles.updated_at
      `);
      const insertRevStmt = sqlite.prepare(`
        INSERT OR IGNORE INTO article_revisions (
          id, article_id, revision_number, title, body, summary, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `);

      sqlite.exec("BEGIN IMMEDIATE");
      try {
        for (const s of stories) {
          if (!s?.id) continue;
          const info = upsertStoryStmt.run(
            s.id, s.title || "", s.summary || null, s.status || "published", s.created_at, s.updated_at || s.created_at
          );
          importedStories += info.changes || 0;
        }
        for (const a of articles) {
          if (!a?.id) continue;
          const info = upsertArticleStmt.run(
            a.id, a.story_id, a.status || "published", a.current_revision_id, a.published_revision_id, a.publish_key,
            a.created_at, a.updated_at || a.created_at, a.slug, a.category_slug, a.hero_image_url || null, a.video_url || null,
            a.meta_title || null, a.meta_description || null, a.canonical_url || null, a.og_image_url || null, a.keywords || null,
            a.source_count || 1, a.quality_score || 90, a.is_breaking || 0, a.is_trending || 0,
            typeof a.translations_json === "string" ? a.translations_json : "{}",
            a.has_en ? 1 : 0
          );
          importedArticles += info.changes || 0;
        }
        for (const r of revisions) {
          if (!r?.id || !r?.article_id) continue;
          const info = insertRevStmt.run(
            r.id, r.article_id, r.revision_number || 1, r.title || "", r.body || "", r.summary || null, r.created_at
          );
          importedRevisions += info.changes || 0;
        }
        sqlite.exec("COMMIT");
      } catch (txErr) {
        sqlite.exec("ROLLBACK");
        throw txErr;
      }

      if (importedArticles > 0 || importedStories > 0 || importedRevisions > 0) {
        invalidateSitemapCache();
        runWalCheckpoint("Import-Delta");
      }
      return sendJson(res, 200, { ok: true, importedStories, importedArticles, importedRevisions });
    }

    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (Array.isArray(v)) {
        for (const item of v) headers.append(k, item);
      } else if (v !== undefined) {
        headers.set(k, v);
      }
    }

    let body = undefined;
    if (method !== "GET" && method !== "HEAD") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      body = Buffer.concat(chunks);
    }

    const webReq = new Request(url, { method, headers, body });
    const webRes = await worker.fetch(webReq, env, { waitUntil: () => {} });

    const resHeaders = Object.fromEntries(webRes.headers.entries());
    if (ALLOWED_AI_SEARCH_BOT_REGEX.test(userAgent)) {
      resHeaders["x-ai-bot-status"] = "allowed-indexer";
    }
    res.writeHead(webRes.status, resHeaders);
    const resBuffer = await webRes.arrayBuffer();
    res.end(Buffer.from(resBuffer));
  } catch (err) {
    console.error("[MStudio API Error]:", err);
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "INTERNAL_ERROR", message: String(err) }));
  }
});

const port = Number(process.env.PORT) || 3000;
server.listen(port, () => {
  console.log(`[MStudio API] Listening on port ${port} (Node 24 + SQLite at ${dbPath})`);
  runWalCheckpoint("Startup");

  // Ingest is decoupled to external Cron (cPanel Cron / GitHub Actions -> /api/admin/ingest?async=true)
  // Set AUTO_INGEST=true explicitly only if running standalone without external scheduler.
  if (process.env.AUTO_INGEST === "true") {
    const INGEST_INTERVAL_MS = Number(process.env.INGEST_INTERVAL_MS) || (30 * 60 * 1000);
    console.log(`[MStudio Ingest] Self-scheduled background ingest enabled (interval: ${INGEST_INTERVAL_MS / 1000}s)`);

    setInterval(() => {
      console.log("[MStudio Ingest] Running scheduled periodic feed scan...");
      triggerBackgroundIngest(25, "Auto-Ingest Interval");
    }, INGEST_INTERVAL_MS);
  } else {
    console.log("[MStudio Ingest] Decoupled from HTTP server (managed by external Cron).");
  }
});
