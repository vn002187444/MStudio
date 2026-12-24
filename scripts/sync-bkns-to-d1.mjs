/**
 * MStudio Daily BKNS -> Cloudflare D1 Delta Synchronizer
 * Syncs newly ingested articles, stories, and revisions from BKNS host to Cloudflare D1.
 * Runs once a day via GitHub Actions or on-demand via CLI.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, execSync } from 'node:child_process';

function execSyncFileSafe(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', timeout: 30000, stdio: ['pipe', 'pipe', 'pipe'], ...opts });
}

// Helper to escape SQL single quotes
function sqlEscape(val) {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return String(val);
  return `'${String(val).replace(/'/g, "''")}'`;
}

function getCfToken() {
  if (process.env.CLOUDFLARE_API_TOKEN) return process.env.CLOUDFLARE_API_TOKEN;
  const wranglerConfig = path.join(
    process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
    'xdg.config',
    '.wrangler',
    'config',
    'default.toml'
  );
  if (fs.existsSync(wranglerConfig)) {
    const content = fs.readFileSync(wranglerConfig, 'utf8');
    const match = content.match(/oauth_token\s*=\s*"([^"]+)"/);
    if (match?.[1]) return match[1];
  }
  return null;
}

const CF_TOKEN = getCfToken();
const CF_ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID || '9db1a9ece3ede791fd3cfb5d13bd6765';
const CF_D1_DATABASE_ID = process.env.CLOUDFLARE_D1_DATABASE_ID || '6cef0de8-cd16-4494-a809-d1d177be002e';
const BKNS_API_URL = process.env.BKNS_API_URL || 'https://api-mstudio.minds.io.vn';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'mstudio_ingest_secret_2026';

async function queryD1ViaCfCli(sql) {
  const trimmed = sql.trim();
  const tmpFile = path.join(os.tmpdir(), `cf_d1_batch_${Date.now()}_${Math.random().toString(36).substring(7)}.json`);
  try {
    fs.writeFileSync(tmpFile, JSON.stringify([{ sql: trimmed }]), 'utf8');
    const cmd = `cf d1 query ${CF_D1_DATABASE_ID} --batch @${tmpFile}`;
    const output = execSync(cmd, { encoding: 'utf8', timeout: 90000, stdio: ['pipe', 'pipe', 'pipe'] });
    const jsonMatch = output.match(/\[\s*\{[\s\S]*\}\s*\]/);
    return jsonMatch ? JSON.parse(jsonMatch[0]) : JSON.parse(output.trim());
  } finally {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch (_) {}
  }
}

async function queryD1(sql, params) {
  if (CF_TOKEN) {
    const url = `https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/d1/database/${CF_D1_DATABASE_ID}/query`;
    const payload = { sql };
    if (Array.isArray(params) && params.length > 0) {
      payload.params = params;
    }
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${CF_TOKEN}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    if (res.ok) {
      const data = await res.json();
      if (!data.success) {
        throw new Error(`D1 Execution Error: ${JSON.stringify(data.errors)}`);
      }
      return data.result;
    }
    const text = await res.text();
    if (res.status !== 401 && res.status !== 403 && !text.includes('"code":10000') && !text.includes('"code":9109')) {
      throw new Error(`D1 API HTTP ${res.status}: ${text}`);
    }
    console.warn(`[D1 Sync] Direct CF token rejected (HTTP ${res.status}), falling back to cf CLI...`);
  }

  if (Array.isArray(params) && params.length > 0) {
    throw new Error('D1 parameterized query requested but no usable CF API token path; cannot run params via CLI fallback');
  }

  try {
    return await queryD1ViaCfCli(sql);
  } catch (cfErr) {
    console.warn(`[D1 Sync] cf CLI fallback failed (${cfErr.message?.split('\n')[0]}), trying wrangler CLI...`);
  }

  // Fallback to wrangler CLI
  const trimmed = sql.trim();
  if (trimmed.toUpperCase().startsWith('SELECT')) {
    const safeSql = trimmed.replace(/\r?\n/g, ' ').replace(/"/g, '\"');
    const cmd = `pnpm exec wrangler d1 execute mstudio_dev --remote --command "${safeSql}" --json`;
    const output = execSync(cmd, { encoding: 'utf8', timeout: 90000, stdio: ['pipe', 'pipe', 'pipe'] });
    const jsonMatch = output.match(/\[\s*\{[\s\S]*\}\s*\]/);
    return jsonMatch ? JSON.parse(jsonMatch[0]) : JSON.parse(output.trim());
  }

  const tmpFile = path.join(os.tmpdir(), `d1_sync_${Date.now()}_${Math.random().toString(36).substring(7)}.sql`);
  try {
    fs.writeFileSync(tmpFile, sql, 'utf8');
    const cmd = `pnpm exec wrangler d1 execute mstudio_dev --remote --file "${tmpFile}" --json`;
    const output = execSync(cmd, { encoding: 'utf8', timeout: 90000, stdio: ['pipe', 'pipe', 'pipe'] });
    const jsonMatch = output.match(/\[\s*\{[\s\S]*\}\s*\]/);
    return jsonMatch ? JSON.parse(jsonMatch[0]) : JSON.parse(output.trim());
  } finally {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch (_) {}
  }
}

function parseMaxArticles() {
  const cliArg = process.argv.find((a) => a.startsWith('--max-articles='));
  const raw = cliArg ? cliArg.split('=')[1] : process.env.SYNC_MAX_ARTICLES;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed > 0) {
    return Math.min(Math.floor(parsed), 6500); // Hard cap below 100k D1 Free-tier daily writes (~91k)
  }
  return 2500;
}

async function repairD1LegacyOrderAndEntities() {
  console.log('[D1 Repair] Checking bulk-touched updated_at (2026-12-02T07:57:%) and legacy HTML entities...');
  // 1. Restore created_at ordering for legacy rows bulk-touched on 2026-12-02T07:57:%
  for (let pass = 0; pass < 6; pass++) {
    const res = await queryD1(
      `UPDATE articles SET updated_at = created_at
       WHERE id IN (
         SELECT id FROM articles
         WHERE updated_at LIKE '2026-12-02T07:57:%' AND created_at != updated_at
         LIMIT 2500
       );`
    );
    const changed = res[0]?.meta?.changes ?? 0;
    if (changed > 0) {
      console.log(`  [D1 Repair] Restored updated_at=created_at on ${changed} legacy rows (pass ${pass + 1}).`);
    }
    if (changed < 2500) break;
  }

  // 2. Decode common HTML entities in D1 titles/meta_title so Edge API JSON stays clean
  const replacements = [
    ['&amp;', '&'], ['&Acirc;', 'Â'], ['&acirc;', 'â'], ['&Ecirc;', 'Ê'], ['&ecirc;', 'ê'],
    ['&Ocirc;', 'Ô'], ['&ocirc;', 'ô'], ['&Agrave;', 'À'], ['&agrave;', 'à'], ['&Aacute;', 'Á'], ['&aacute;', 'á'],
    ['&Atilde;', 'Ã'], ['&atilde;', 'ã'], ['&Egrave;', 'È'], ['&egrave;', 'è'], ['&Eacute;', 'É'], ['&eacute;', 'é'],
    ['&Igrave;', 'Ì'], ['&igrave;', 'ì'], ['&Iacute;', 'Í'], ['&iacute;', 'í'], ['&Ograve;', 'Ò'], ['&ograve;', 'ò'],
    ['&Oacute;', 'Ó'], ['&oacute;', 'ó'], ['&Otilde;', 'Õ'], ['&otilde;', 'õ'], ['&Ugrave;', 'Ù'], ['&ugrave;', 'ù'],
    ['&Uacute;', 'Ú'], ['&uacute;', 'ú'], ['&Yacute;', 'Ý'], ['&yacute;', 'ý'], ['&nbsp;', ' '],
  ];
  const buildReplaceExpr = (col) => replacements.reduce((expr, [from, to]) => `REPLACE(${expr}, ${sqlEscape(from)}, ${sqlEscape(to)})`, col);

  await queryD1(
    `UPDATE articles SET meta_title = ${buildReplaceExpr('meta_title')}, meta_description = ${buildReplaceExpr('meta_description')}
     WHERE id IN (
       SELECT id FROM articles
       WHERE meta_title LIKE '%&%;%' OR meta_description LIKE '%&%;%'
       LIMIT 1000
     );`
  );
  await queryD1(
    `UPDATE article_revisions SET title = ${buildReplaceExpr('title')}, summary = ${buildReplaceExpr('summary')}
     WHERE id IN (
       SELECT id FROM article_revisions
       WHERE title LIKE '%&%;%' OR summary LIKE '%&%;%'
       LIMIT 1000
     );`
  );
  console.log('[D1 Repair] Legacy ordering & entity repair pass complete.');
}

async function syncD1ChangesToBkns(sinceHours = 12) {
  const sinceIso = new Date(Date.now() - sinceHours * 3600 * 1000).toISOString();
  console.log(`[D1 -> BKNS] Checking D1 articles updated since ${sinceIso}...`);
  try {
    const artRes = await queryD1(
      `SELECT * FROM articles WHERE updated_at >= ${sqlEscape(sinceIso)} ORDER BY updated_at ASC LIMIT 300;`
    );
    const articles = artRes[0]?.results || [];
    if (articles.length === 0) {
      console.log('[D1 -> BKNS] No recent D1 updates to push.');
      return { pushed: 0 };
    }

    const storyIds = [...new Set(articles.map(a => a.story_id).filter(Boolean))];
    const articleIds = articles.map(a => a.id);

    let stories = [];
    if (storyIds.length > 0) {
      const inList = storyIds.map(id => sqlEscape(id)).join(',');
      const stRes = await queryD1(`SELECT * FROM stories WHERE id IN (${inList});`);
      stories = stRes[0]?.results || [];
    }

    let revisions = [];
    if (articleIds.length > 0) {
      const inList = articleIds.map(id => sqlEscape(id)).join(',');
      const revRes = await queryD1(`SELECT * FROM article_revisions WHERE article_id IN (${inList});`);
      revisions = revRes[0]?.results || [];
    }

    const importUrl = `${BKNS_API_URL}/api/admin/import-delta`;
    const importBody = JSON.stringify({ stories, articles, revisions });
    let res = await fetch(importUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${ADMIN_TOKEN}`,
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36'
      },
      body: importBody,
      signal: AbortSignal.timeout(25000)
    });
    let text = await res.text();
    if (res.status === 403 && /imunify|access denied|bot-protection/i.test(text)) {
      console.warn(`[D1 -> BKNS] import-delta blocked by Imunify360 (HTTP 403), falling back to curl...`);
      const curlOut = execSync(
        [
          'curl', '-sS', '-L', '--max-time', '25', '-X', 'POST',
          '-H', `Authorization: Bearer ${ADMIN_TOKEN}`,
          '-H', 'Content-Type: application/json',
          '-H', 'Accept: application/json',
          '-H', 'User-Agent: Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
          '--data-binary', '@-',
          '--write-out', '\\n__HTTP_STATUS__:%{http_code}',
          importUrl,
        ].map((a) => `'${String(a).replace(/'/g, `'\\''`)}'`).join(' '),
        { encoding: 'utf8', timeout: 30000, input: importBody, stdio: ['pipe', 'pipe', 'pipe'] }
      );
      const marker = '\n__HTTP_STATUS__:';
      const idx = curlOut.lastIndexOf(marker);
      text = idx >= 0 ? curlOut.slice(0, idx) : curlOut;
      const status = idx >= 0 ? Number(curlOut.slice(idx + marker.length).trim()) : 0;
      if (status && status >= 400) {
        console.warn(`[D1 -> BKNS] Import-delta curl returned HTTP ${status}: ${text.slice(0, 200)}`);
        return { pushed: 0, error: `HTTP ${status}` };
      }
    }
    if (!res.ok && !text.trim().startsWith('{')) {
      console.warn(`[D1 -> BKNS] Import-delta returned HTTP ${res.status}: ${text.slice(0, 200)}`);
      return { pushed: 0, error: `HTTP ${res.status}` };
    }
    const result = JSON.parse(text.trim());
    console.log(`[D1 -> BKNS] Synced back to BKNS: stories=${result.importedStories}, articles=${result.importedArticles}, revisions=${result.importedRevisions}`);
    return result;
  } catch (err) {
    console.warn(`[D1 -> BKNS] Reverse sync warning (non-fatal): ${err.message}`);
    return { pushed: 0, error: err.message };
  }
}

function fetchBknsDeltaViaCurl(deltaUrl) {
  // Fallback for GitHub Actions / datacenter IPs blocked by Imunify360 bot-protection (HTTP 403).
  // Uses system curl (present on GH runners) which has a different TLS/HTTP fingerprint than Node fetch.
  const args = [
    '-sS', '-L', '--max-time', '25',
    '-H', `Authorization: Bearer ${ADMIN_TOKEN}`,
    '-H', 'Accept: application/json, text/plain, */*',
    '-H', 'Accept-Language: vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
    '-H', 'User-Agent: Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
    '-w', '\n__HTTP_STATUS__:%{http_code}',
    deltaUrl,
  ];
  const output = execSyncFileSafe('curl', args);
  const marker = '\n__HTTP_STATUS__:';
  const idx = output.lastIndexOf(marker);
  const rawText = idx >= 0 ? output.slice(0, idx) : output;
  const status = idx >= 0 ? Number(output.slice(idx + marker.length).trim()) : 0;
  if (status && status >= 400) {
    throw new Error(`HTTP ${status} from BKNS API (curl): ${rawText.slice(0, 200)}`);
  }
  const cleaned = rawText.replace(/^\uFEFF/, '').trim();
  if (!cleaned.startsWith('{')) {
    throw new Error(`Non-JSON response via curl (HTTP ${status}): ${cleaned.slice(0, 120)}`);
  }
  return JSON.parse(cleaned);
}

async function fetchBknsDelta(deltaUrl) {
  const maxAttempts = 3;
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(deltaUrl, {
        headers: {
          'Authorization': `Bearer ${ADMIN_TOKEN}`,
          'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
          'Accept': 'application/json, text/plain, */*',
          'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7'
        },
        signal: AbortSignal.timeout(25000)
      });
      const rawText = await res.text();
      if (!res.ok) {
        const msg = `HTTP ${res.status} from BKNS API: ${rawText.slice(0, 200)}`;
        // Imunify360 bot-protection blocks datacenter IPs (e.g. GitHub Actions) with 403.
        // Fall back to curl immediately instead of retrying the same blocked fingerprint.
        if (res.status === 403 && /imunify|access denied|bot-protection/i.test(rawText)) {
          console.warn(`[D1 Sync] fetch blocked by Imunify360 (HTTP 403), falling back to curl...`);
          return fetchBknsDeltaViaCurl(deltaUrl);
        }
        throw new Error(msg);
      }
      const cleaned = rawText.replace(/^\uFEFF/, '').trim();
      if (!cleaned.startsWith('{')) {
        throw new Error(`Non-JSON response (HTTP ${res.status}): ${cleaned.slice(0, 120)}`);
      }
      return JSON.parse(cleaned);
    } catch (attemptErr) {
      lastErr = attemptErr;
      if (attempt === maxAttempts) break;
      const delayMs = attempt * 3000;
      console.warn(`[D1 Sync] Attempt ${attempt}/${maxAttempts} failed (${attemptErr.message}). Retrying in ${delayMs / 1000}s...`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  // Final fallback: try curl for network/TLS/WAF issues where Node fetch is blocked.
  console.warn(`[D1 Sync] fetch failed after ${maxAttempts} attempts (${lastErr?.message}); trying curl fallback...`);
  return fetchBknsDeltaViaCurl(deltaUrl);
}

async function filterMissingOrStaleBundle(delta) {
  const articles = delta?.articles || [];
  if (articles.length === 0) {
    return { articles: [], stories: [], revisions: [] };
  }

  const existingById = new Map();
  for (let i = 0; i < articles.length; i += 200) {
    const chunk = articles.slice(i, i + 200);
    const inList = chunk.map((a) => sqlEscape(a.id)).join(',');
    const res = await queryD1(`SELECT id, updated_at FROM articles WHERE id IN (${inList});`);
    for (const row of res[0]?.results || []) {
      existingById.set(row.id, row.updated_at || '');
    }
  }

  const neededArticles = articles.filter((a) => {
    const d1UpdatedAt = existingById.get(a.id);
    if (d1UpdatedAt === undefined) return true;
    return String(a.updated_at || '') > String(d1UpdatedAt);
  });

  if (neededArticles.length === 0) {
    return { articles: [], stories: [], revisions: [] };
  }

  const neededArticleIds = new Set(neededArticles.map((a) => a.id));
  const neededStoryIds = new Set(neededArticles.map((a) => a.story_id).filter(Boolean));

  return {
    articles: neededArticles,
    stories: (delta.stories || []).filter((s) => neededStoryIds.has(s.id)),
    revisions: (delta.revisions || []).filter((r) => neededArticleIds.has(r.article_id)),
  };
}

function byteLengthOfUtf8(str) {
  return Buffer.byteLength(str, 'utf8');
}

function chunkStatementsByCountAndBytes(statements, maxCount = 30, maxBytes = 60000) {
  const chunks = [];
  let current = [];
  let currentBytes = 0;

  for (const stmt of statements) {
    const stmtBytes = byteLengthOfUtf8(stmt);
    const separatorBytes = current.length > 0 ? 1 : 0; // '\n' joiner
    const wouldExceedCount = current.length >= maxCount;
    const wouldExceedBytes = current.length > 0 && (currentBytes + separatorBytes + stmtBytes > maxBytes);

    if ((wouldExceedCount || wouldExceedBytes) && current.length > 0) {
      chunks.push(current);
      current = [];
      currentBytes = 0;
    }

    // If a single statement is larger than maxBytes, keep it as its own chunk
    // so callers can decide how to handle it (fallback split / parameterized path).
    if (current.length === 0 && stmtBytes > maxBytes) {
      chunks.push([stmt]);
      continue;
    }

    const joinerBytes = current.length > 0 ? 1 : 0;
    current.push(stmt);
    currentBytes += joinerBytes + stmtBytes;
  }

  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

function isSqliteTooBigError(err) {
  const msg = String(err?.message || err || '');
  return msg.includes('7500') || msg.includes('SQLITE_TOOBIG') || msg.includes('statement too long');
}

async function executeStatementChunk(chunk, label, chunkIndex, totalChunks) {
  const sql = chunk.join('\n');
  try {
    await queryD1(sql);
    return;
  } catch (err) {
    if (!isSqliteTooBigError(err)) throw err;
    // Fallback: split this chunk into single statements to avoid blocking whole sync.
    console.warn(`\n[D1 Sync] ${label}: chunk ${chunkIndex + 1}/${totalChunks} hit SQLITE_TOOBIG, falling back to single-statement execution (${chunk.length} stmts).`);
    for (let j = 0; j < chunk.length; j++) {
      const stmt = chunk[j];
      try {
        await queryD1(stmt);
      } catch (innerErr) {
        if (isSqliteTooBigError(innerErr)) {
          const preview = stmt.slice(0, 180).replace(/\s+/g, ' ');
          throw new Error(`SQLITE_TOOBIG on single statement in ${label} (stmt ${j + 1}/${chunk.length}, ${byteLengthOfUtf8(stmt)} bytes): ${preview}...`);
        }
        throw innerErr;
      }
    }
  }
}

async function upsertDeltaBundleToD1({ stories = [], articles = [], revisions = [] }, label = 'Batch') {
  if (articles.length === 0) return 0;

  const storyStatements = [];
  for (const s of stories) {
    storyStatements.push(
      `INSERT OR IGNORE INTO stories (id, title, summary, status, created_at, updated_at) VALUES (${sqlEscape(s.id)}, ${sqlEscape(s.title)}, ${sqlEscape(s.summary)}, ${sqlEscape(s.status || 'published')}, ${sqlEscape(s.created_at)}, ${sqlEscape(s.updated_at)});`
    );
  }

  const articleStatements = [];
  for (const a of articles) {
    articleStatements.push(
      `INSERT OR REPLACE INTO articles (
        id, story_id, status, current_revision_id, published_revision_id, publish_key,
        created_at, updated_at, slug, category_slug, hero_image_url, video_url,
        meta_title, meta_description, canonical_url, og_image_url, keywords,
        source_count, quality_score, is_breaking, is_trending
      ) VALUES (
        ${sqlEscape(a.id)}, ${sqlEscape(a.story_id)}, ${sqlEscape(a.status)}, ${sqlEscape(a.current_revision_id)}, ${sqlEscape(a.published_revision_id)}, ${sqlEscape(a.publish_key)},
        ${sqlEscape(a.created_at)}, ${sqlEscape(a.updated_at)}, ${sqlEscape(a.slug)}, ${sqlEscape(a.category_slug)}, ${sqlEscape(a.hero_image_url)}, ${sqlEscape(a.video_url)},
        ${sqlEscape(a.meta_title)}, ${sqlEscape(a.meta_description)}, ${sqlEscape(a.canonical_url)}, ${sqlEscape(a.og_image_url)}, ${sqlEscape(a.keywords)},
        ${a.source_count || 1}, ${a.quality_score || 90}, ${a.is_breaking || 0}, ${a.is_trending || 0}
      );`
    );
  }

  const MAX_STMTS = 30;
  const MAX_BYTES = 60000;

  const storyChunks = chunkStatementsByCountAndBytes(storyStatements, MAX_STMTS, MAX_BYTES);
  const articleChunks = chunkStatementsByCountAndBytes(articleStatements, MAX_STMTS, MAX_BYTES);

  const totalStmtCount = storyStatements.length + articleStatements.length + revisions.length;
  console.log(`[D1 Sync] ${label}: ${stories.length} stories, ${articles.length} articles, ${revisions.length} revisions (stories/articles batched by <=${MAX_STMTS} stmts and <=${MAX_BYTES} bytes).`);

  let executed = 0;
  const totalChunks = storyChunks.length + articleChunks.length;
  for (let i = 0; i < storyChunks.length; i++) {
    const chunk = storyChunks[i];
    await executeStatementChunk(chunk, `${label}/stories`, i, totalChunks);
    executed += chunk.length;
    process.stdout.write(`  Synced statements ${executed} / ${totalStmtCount} (stories)\r`);
  }
  for (let i = 0; i < articleChunks.length; i++) {
    const chunk = articleChunks[i];
    await executeStatementChunk(chunk, `${label}/articles`, storyChunks.length + i, totalChunks);
    executed += chunk.length;
    process.stdout.write(`  Synced statements ${executed} / ${totalStmtCount} (articles)\r`);
  }

  // Revisions: parameterized per-row when CF_TOKEN is available (safe for large HTML bodies).
  // Fallback (no CF_TOKEN): single escaped statement per revision to avoid giant batches.
  if (revisions.length > 0) {
    if (CF_TOKEN) {
      console.log(`\n[D1 Sync] ${label}: upserting ${revisions.length} revisions via parameterized statements...`);
      for (let i = 0; i < revisions.length; i++) {
        const r = revisions[i];
        try {
          await queryD1(
            'INSERT OR REPLACE INTO article_revisions (id, article_id, revision_number, title, body, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?);',
            [
              r.id ?? null,
              r.article_id ?? null,
              r.revision_number || 1,
              r.title ?? null,
              r.body ?? null,
              r.summary ?? null,
              r.created_at ?? null,
            ]
          );
        } catch (err) {
          if (isSqliteTooBigError(err)) {
            console.warn(`[D1 Sync] ${label}: revision ${r.id} hit SQLITE_TOOBIG even parameterized (${byteLengthOfUtf8(String(r.body || ''))} bytes body). Skipping.`);
            continue;
          }
          throw err;
        }
        if ((i + 1) % 25 === 0 || i === revisions.length - 1) {
          process.stdout.write(`  Synced revisions ${i + 1} / ${revisions.length}\r`);
        }
      }
      console.log('');
    } else {
      console.log(`\n[D1 Sync] ${label}: no CF_TOKEN, upserting ${revisions.length} revisions as single escaped statements...`);
      for (let i = 0; i < revisions.length; i++) {
        const r = revisions[i];
        const stmt = `INSERT OR REPLACE INTO article_revisions (
        id, article_id, revision_number, title, body, summary, created_at
      ) VALUES (
        ${sqlEscape(r.id)}, ${sqlEscape(r.article_id)}, ${r.revision_number || 1}, ${sqlEscape(r.title)}, ${sqlEscape(r.body)}, ${sqlEscape(r.summary)}, ${sqlEscape(r.created_at)}
      );`;
        try {
          await queryD1(stmt);
        } catch (err) {
          if (isSqliteTooBigError(err)) {
            console.warn(`[D1 Sync] ${label}: revision ${r.id} hit SQLITE_TOOBIG (${byteLengthOfUtf8(stmt)} bytes). Skipping.`);
            continue;
          }
          throw err;
        }
        if ((i + 1) % 25 === 0 || i === revisions.length - 1) {
          process.stdout.write(`  Synced revisions ${i + 1} / ${revisions.length}\r`);
        }
      }
      console.log('');
    }
  }

  console.log(`[D1 Sync] ${label} execution completed (${articles.length} articles, ${revisions.length} revisions).`);
  return articles.length;
}

async function syncAutoSeoAndRecentUpdates(maxBudget) {
  let synced = 0;
  if (maxBudget <= 0) return synced;

  // A. Sync all AutoSEO articles (including older created_at or updated slugs)
  try {
    const autoUrl = `${BKNS_API_URL}/api/admin/delta?mode=autoseo&limit=${Math.min(500, maxBudget)}`;
    const autoDelta = await fetchBknsDelta(autoUrl);
    const filtered = await filterMissingOrStaleBundle(autoDelta);
    if (filtered.articles.length > 0) {
      console.log(`[D1 Sync] AutoSEO priority sync: ${filtered.articles.length} missing/updated articles found.`);
      synced += await upsertDeltaBundleToD1(filtered, 'AutoSEO');
    } else {
      console.log('[D1 Sync] AutoSEO articles already up to date in D1.');
    }
  } catch (err) {
    console.warn(`[D1 Sync] AutoSEO priority sync warning (non-fatal): ${err.message}`);
  }

  // B. Sync articles updated within last 48h (catches edits/republishes whose created_at predates MAX(created_at))
  if (synced < maxBudget) {
    try {
      let updatedCursor = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
      let pass = 0;
      while (synced < maxBudget && pass < 6) {
        pass++;
        const limit = Math.min(500, maxBudget - synced);
        const updUrl = `${BKNS_API_URL}/api/admin/delta?mode=updated&since=${encodeURIComponent(updatedCursor)}&limit=${limit}`;
        const updDelta = await fetchBknsDelta(updUrl);
        const rows = updDelta?.articles || [];
        if (rows.length === 0) break;

        const filtered = await filterMissingOrStaleBundle(updDelta);
        if (filtered.articles.length > 0) {
          console.log(`[D1 Sync] Recent updates pass #${pass}: ${filtered.articles.length} missing/stale articles.`);
          synced += await upsertDeltaBundleToD1(filtered, `Updated-#${pass}`);
        }

        const nextCursor = rows[rows.length - 1]?.updated_at;
        if (!nextCursor || nextCursor === updatedCursor || rows.length < limit) break;
        updatedCursor = nextCursor;
      }
    } catch (err) {
      console.warn(`[D1 Sync] Recent updated_at sync warning (non-fatal): ${err.message}`);
    }
  }

  return synced;
}

export async function runD1Sync(options = {}) {
  const maxArticles = options.maxArticles || parseMaxArticles();
  const batchLimit = 500;
  console.log(`[D1 Sync] Starting 4h Bidirectional Sync at ${new Date().toISOString()} (maxArticles=${maxArticles})`);

  // Phase 1: Push any D1-originated edits/articles back to BKNS (single source of truth)
  await syncD1ChangesToBkns(12);

  await repairD1LegacyOrderAndEntities();

  // 1. Check current state in Cloudflare D1
  const d1Stats = await queryD1('SELECT MAX(created_at) as max_date, COUNT(*) as total FROM articles');
  let cursorDate = d1Stats[0]?.results[0]?.max_date || '1970-01-01T00:00:00.000Z';
  const initialTotal = d1Stats[0]?.results[0]?.total || 0;
  let runningTotal = initialTotal;
  let totalSynced = 0;
  let batchNo = 0;

  // Phase 2: Ensure AutoSEO articles & recent updated_at changes are synced even if created_at <= MAX(created_at)
  const prioritySynced = await syncAutoSeoAndRecentUpdates(maxArticles);
  totalSynced += prioritySynced;

  // If D1 fell more than 36h behind BKNS, jump to 24h ago so Edge Reader always serves fresh live news without blowing 100MB D1 limit
  const lagMs = Date.now() - new Date(cursorDate).getTime();
  if (Number.isFinite(lagMs) && lagMs > 36 * 3600 * 1000) {
    const freshSince = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    console.log(`[D1 Sync] Lag > 36h (${cursorDate}); fast-forwarding cursor to last 24h (${freshSince}) to keep D1 fresh and compact.`);
    cursorDate = freshSince;
  }

  console.log(`[D1 Sync] Current D1 articles: ${initialTotal} (Latest created_at: ${cursorDate})`);

  while (totalSynced < maxArticles) {
    batchNo++;
    const fetchLimit = Math.min(batchLimit, maxArticles - totalSynced);
    // Pass token via Authorization header (avoid query-string token & bot UA flagged by Imunify360)
    const deltaUrl = `${BKNS_API_URL}/api/admin/delta?since=${encodeURIComponent(cursorDate)}&limit=${fetchLimit}`;
    console.log(`[D1 Sync] Batch #${batchNo}: Fetching up to ${fetchLimit} since ${cursorDate}`);

    let delta;
    try {
      delta = await fetchBknsDelta(deltaUrl);
    } catch (err) {
      // Fallback to reading local SQLite if available
      console.warn(`[D1 Sync] Remote delta failed (${err.message}), checking local SQLite fallback...`);
      const localDbPath = path.resolve('deploy', 'bkns-api', 'data', 'mstudio.db');
      if (fs.existsSync(localDbPath)) {
        const { DatabaseSync } = await import('node:sqlite');
        const db = new DatabaseSync(localDbPath);
        const articles = db.prepare('SELECT * FROM articles WHERE created_at > ? ORDER BY created_at ASC LIMIT ?').all(cursorDate, fetchLimit);
        const storyIds = [...new Set(articles.map(a => a.story_id).filter(Boolean))];
        const articleIds = articles.map(a => a.id);

        let stories = [];
        if (storyIds.length > 0) {
          const ph = storyIds.map(() => '?').join(',');
          stories = db.prepare(`SELECT * FROM stories WHERE id IN (${ph})`).all(...storyIds);
        }
        let revisions = [];
        if (articleIds.length > 0) {
          const ph = articleIds.map(() => '?').join(',');
          revisions = db.prepare(`SELECT * FROM article_revisions WHERE article_id IN (${ph})`).all(...articleIds);
        }
        delta = { ok: true, count: articles.length, articles, stories, revisions };
        console.log(`[D1 Sync] Loaded ${articles.length} delta articles from local SQLite.`);
      } else {
        throw err;
      }
    }

    const { articles = [], stories = [], revisions = [] } = delta;

    if (articles.length === 0) {
      if (totalSynced === 0) {
        console.log('[D1 Sync] D1 is already 100% in sync with BKNS! No write operations needed (saved quota).');
        return {
          syncedArticles: 0,
          d1Total: initialTotal,
          status: 'UP_TO_DATE'
        };
      }
      console.log('[D1 Sync] No further delta articles remaining. Catch-up complete!');
      break;
    }

    console.log(`[D1 Sync] Batch #${batchNo}: ${articles.length} articles, ${stories.length} stories, ${revisions.length} revisions.`);

    await upsertDeltaBundleToD1({ stories, articles, revisions }, `Batch-#${batchNo}`);

    totalSynced += articles.length;
    runningTotal += articles.length;
    const nextCursor = articles[articles.length - 1]?.created_at;
    if (!nextCursor || nextCursor === cursorDate) {
      console.warn('[D1 Sync] Cursor did not advance; stopping loop to prevent duplicate fetch.');
      break;
    }
    cursorDate = nextCursor;

    if (articles.length < fetchLimit) {
      break;
    }
  }

  // 5. Verify final count in D1
  let finalTotal = runningTotal;
  let finalMaxDate = cursorDate;
  try {
    const updatedStats = await queryD1('SELECT MAX(created_at) as max_date, COUNT(*) as total FROM articles');
    finalTotal = updatedStats[0]?.results[0]?.total || finalTotal;
    finalMaxDate = updatedStats[0]?.results[0]?.max_date || finalMaxDate;
  } catch (err) {
    if (err.message?.includes('7500') || err.message?.includes('read limit')) {
      console.log('⚠️ [D1 Quota Notice] D1 free-tier daily read limit (code 7500) reached during post-sync verification. Writes were applied successfully.');
    } else {
      console.warn('⚠️ [D1 Post-Sync Warning]:', err.message?.split('\n')[0]);
    }
  }

  console.log(`[D1 Sync] Complete! D1 articles: ${initialTotal} -> ${finalTotal} (+${totalSynced} synced, Latest created_at: ${finalMaxDate})`);

  return {
    syncedArticles: totalSynced,
    previousTotal: initialTotal,
    newTotal: finalTotal,
    maxDate: finalMaxDate
  };
}

// Run directly
if (process.argv[1]?.endsWith('sync-bkns-to-d1.mjs')) {
  runD1Sync()
    .then((summary) => {
      console.log('[D1 Sync Summary]:', JSON.stringify(summary, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      console.error('[D1 Sync Fatal Error]:', err);
      process.exit(1);
    });
}
