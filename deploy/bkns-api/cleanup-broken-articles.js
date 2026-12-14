/**
 * MStudio DB Cleanup & Repair Script (Node 24 + Native SQLite SSD)
 * Cleans up legacy HTML leaks, Google News RSS link stubs, robotic boilerplate,
 * and duplicate titles in deploy/bkns-api/data/mstudio.db.
 *
 * Usage:
 *   node cleanup-broken-articles.js          # Dry-run (default)
 *   node cleanup-broken-articles.js --apply  # Apply changes to DB
 */
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cleanText, normalizeMarkdownBody } from "./markdown-clean.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = path.join(__dirname, "data", "mstudio.db");
const isApply = process.argv.includes("--apply");

function sanitizeText(str) {
  if (!str) return "";
  return str
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/<[^>]*>?/g, " ")
    .replace(/https?:\/\/news\.google\.com\/rss\/articles\/\S+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function deduplicateParagraphs(text) {
  if (!text) return "";
  const seen = new Set();
  const out = [];
  for (const para of text.split(/\n{2,}/)) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    // Keep markdown separator/attribution intact, deduplicate identical content paragraphs
    if (trimmed.startsWith("---") || trimmed.startsWith("*Nguồn tin:")) {
      out.push(trimmed);
      continue;
    }
    const norm = trimmed.toLowerCase().replace(/\s+/g, " ");
    if (!seen.has(norm)) {
      seen.add(norm);
      out.push(trimmed);
    }
  }
  return out.join("\n\n");
}

function stripBoilerplate(body) {
  if (!body) return "";
  const stripped = body
    .replace(/##\s*Diễn biến trọng tâm sự kiện\s*/gi, "")
    .replace(/##\s*Thông tin chi tiết và xác minh nguồn tin\s*/gi, "")
    .replace(/##\s*Tác động và phản ứng từ các bên liên quan\s*/gi, "")
    .replace(/Sự việc đang nhận được sự quan tâm rộng rãi từ cộng đồng quốc tế và giới chuyên môn\. MStudio sẽ tiếp tục theo dõi và cập nhật các diễn biến mới nhất\./gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return deduplicateParagraphs(stripped);
}

export function runCleanup(db, apply = false) {
  const rows = db.prepare(`
    SELECT a.id, a.slug, a.status, a.category_slug, a.meta_title, a.published_revision_id,
           r.id as rev_id, r.title, r.summary, r.body
    FROM articles a
    LEFT JOIN article_revisions r ON r.id = a.published_revision_id
    WHERE a.status = 'published'
    ORDER BY a.created_at DESC
  `).all();

  const archiveStmt = db.prepare("UPDATE articles SET status = 'retracted', updated_at = ? WHERE id = ?");
  const updateArticleTitleStmt = db.prepare("UPDATE articles SET meta_title = ?, meta_description = ?, updated_at = ? WHERE id = ?");
  const updateRevStmt = db.prepare("UPDATE article_revisions SET title = ?, summary = ?, body = ? WHERE id = ?");

  const seenTitles = new Set();
  const nowIso = new Date().toISOString();

  let archivedHtmlStubs = 0;
  let archivedDuplicates = 0;
  let cleanedBoilerplate = 0;

  if (apply) db.exec("BEGIN IMMEDIATE");
  try {
    for (const row of rows) {
      const title = cleanText(sanitizeText(row.title || row.meta_title || ""));
      const normTitle = title.toLowerCase();

      // 1. Retract exact duplicate titles (keep newest since ordered DESC)
      if (seenTitles.has(normTitle)) {
        archivedDuplicates++;
        if (apply) archiveStmt.run(nowIso, row.id);
        continue;
      }
      seenTitles.add(normTitle);

      const rawTitle = row.title || "";
      const rawSummary = row.summary || "";
      const rawBody = row.body || "";
      const hasGoogleNewsLeak = /news\.google\.com\/rss\/articles/i.test(rawSummary + rawBody);
      const hasHtmlLeak = /<(a|font|div|p|br|span)\b|&(lt|gt);/i.test(rawSummary + rawBody);
      const hasBoilerplate = /Diễn biến trọng tâm sự kiện|Thông tin chi tiết và xác minh nguồn tin/i.test(rawBody);
      const hasFenceOrUnicodeLeak = /```(?:markdown|md|html|txt|text)?|\\u[0-9a-fA-F]{4}|^#{1,2}\s*H1:/im.test(
        `${rawTitle}\n${rawSummary}\n${rawBody}`
      );

      if (hasGoogleNewsLeak || hasHtmlLeak || hasBoilerplate || hasFenceOrUnicodeLeak) {
        const cleanSummary = cleanText(sanitizeText(rawSummary));
        const sanitizedParagraphs = rawBody
          .split(/\n{2,}/)
          .map((p) => {
            const t = p.trim();
            if (t.startsWith("---") || t.startsWith("*Nguồn tin:") || /^#{1,4}\s+/.test(t) || /^```/.test(t)) return t;
            return sanitizeText(t);
          })
          .filter(Boolean)
          .join("\n\n");
        const cleanBody = normalizeMarkdownBody(stripBoilerplate(sanitizedParagraphs), title);

        const bodyWithoutFooter = cleanBody.split(/\n---\n/)[0].trim();
        const wordCount = bodyWithoutFooter.split(/\s+/).filter(Boolean).length;

        // If it was a pure Google News 1-line link stub or ultra-thin article (< 50 words), retract it
        if ((hasGoogleNewsLeak && wordCount < 25) || wordCount < 50) {
          archivedHtmlStubs++;
          if (apply) archiveStmt.run(nowIso, row.id);
          continue;
        }

        // Otherwise repair the text in-place
        cleanedBoilerplate++;
        if (apply && row.rev_id) {
          updateRevStmt.run(title, cleanSummary, cleanBody, row.rev_id);
          updateArticleTitleStmt.run(title, cleanSummary, nowIso, row.id);
        }
      } else {
        // Also retract ultra-thin (< 50 words) articles that bypassed old gates
        const bodyWithoutFooter = rawBody.split(/\n---\n/)[0].trim();
        const wordCount = bodyWithoutFooter.split(/\s+/).filter(Boolean).length;
        if (wordCount < 50) {
          archivedHtmlStubs++;
          if (apply) archiveStmt.run(nowIso, row.id);
        }
      }
    }
    if (apply) db.exec("COMMIT");
  } catch (err) {
    if (apply) db.exec("ROLLBACK");
    throw err;
  }

  return {
    scanned: rows.length,
    archivedHtmlStubs,
    archivedDuplicates,
    cleanedBoilerplate,
    mode: apply ? "APPLIED" : "DRY_RUN_ONLY",
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const db = new DatabaseSync(dbPath);
  const summary = runCleanup(db, isApply);
  console.log("[Cleanup Summary]", summary);
}
