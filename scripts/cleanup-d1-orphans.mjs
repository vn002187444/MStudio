/**
 * MStudio Channel - Automated Batched Orphan D1 Cleanup
 * Date: 2026-11-20
 * 
 * Purpose:
 * Cleans orphan records from `raw_items` table in Cloudflare D1 that are not linked
 * to any story in `story_sources`.
 * 
 * Quota Safety:
 * Cloudflare D1 Free Tier allows 100,000 writes/day.
 * This script runs daily in batches (default: 30,000 rows/day) before the daily quota reset.
 * Deletion is executed in micro-chunks of 5,000 rows to ensure zero timeouts and low latency.
 * If orphan records remain, the next scheduled run continues where it left off until 0 orphans remain.
 */

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CF_ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID || '9db1a9ece3ede791fd3cfb5d13bd6765';
const CF_D1_DATABASE_ID = process.env.CLOUDFLARE_D1_DATABASE_ID || '6cef0de8-cd16-4494-a809-d1d177be002e';
const DEFAULT_DAILY_LIMIT = 30000;
const DEFAULT_TTL_DAYS = 60;
const CHUNK_SIZE = 2500;
const TTL_CHUNK_ARTICLES = 1000;
const INTER_CHUNK_DELAY_MS = 10500; // Cloudflare D1 10-second resource consumption window guard

function getCfToken() {
  if (process.env.CLOUDFLARE_API_TOKEN) return process.env.CLOUDFLARE_API_TOKEN;
  return null;
}

const CF_TOKEN = getCfToken();

async function executeD1QueryViaCfCli(sql) {
  const flattenedSql = sql.replace(/\r?\n/g, ' ').trim();
  const cmd = `cf d1 query ${CF_D1_DATABASE_ID} --sql "${flattenedSql.replace(/"/g, '\\"')}"`;
  const output = execSync(cmd, { encoding: 'utf8', timeout: 90000, stdio: ['pipe', 'pipe', 'pipe'] });
  const jsonMatch = output.match(/\[\s*\{[\s\S]*\}\s*\]/);
  if (jsonMatch) {
    return JSON.parse(jsonMatch[0]);
  }
  return JSON.parse(output.trim());
}

async function executeD1Query(sql, retries = 4) {
  // If API token is available in env, prefer REST API (with cf CLI fallback on auth error)
  if (CF_TOKEN) {
    const url = `https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/d1/database/${CF_D1_DATABASE_ID}/query`;
    for (let attempt = 1; attempt <= retries; attempt++) {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${CF_TOKEN}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ sql })
      });
      if (res.status === 429) {
        console.warn(`  ⚠️ D1 Rate limit hit (code 7429). Pausing for 12 seconds to clear window (attempt ${attempt}/${retries})...`);
        await sleep(12000);
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        console.warn(`  ⚠️ D1 API rejected token (HTTP ${res.status}), falling back to cf CLI...`);
        return executeD1QueryViaCfCli(sql);
      }
      if (!res.ok) {
        const text = await res.text();
        if (text.includes('"code":10000') || text.includes('"code":9109')) {
          console.warn(`  ⚠️ D1 API token invalid, falling back to cf CLI...`);
          return executeD1QueryViaCfCli(sql);
        }
        throw new Error(`D1 API HTTP ${res.status}: ${text}`);
      }
      const data = await res.json();
      if (!data.success) {
        throw new Error(`D1 API Error: ${JSON.stringify(data.errors)}`);
      }
      return data.result;
    }
    throw new Error('D1 Query failed after retries due to 429 rate limit.');
  }

  try {
    return await executeD1QueryViaCfCli(sql);
  } catch (cfErr) {
    console.warn(`  ⚠️ cf CLI fallback failed (${cfErr.message?.split('\n')[0]}), trying wrangler CLI...`);
  }

  // Fallback execution via wrangler CLI with --command & --json flag
  const flattenedSql = sql.replace(/\r?\n/g, ' ').replace(/"/g, '\"').trim();
  const cmd = `pnpm exec wrangler d1 execute mstudio_dev --remote --command "${flattenedSql}" --json`;
  const output = execSync(cmd, { encoding: 'utf8', timeout: 90000, stdio: ['pipe', 'pipe', 'pipe'] });
  const jsonMatch = output.match(/\[\s*\{[\s\S]*\}\s*\]/);
  if (jsonMatch) {
    return JSON.parse(jsonMatch[0]);
  }
  return JSON.parse(output.trim());
}

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function runTtlCleanup({ ttlDays = DEFAULT_TTL_DAYS, remainingBudget = DEFAULT_DAILY_LIMIT, dryRun = false }) {
  if (ttlDays <= 0 || remainingBudget < 500) {
    return { ttlDeletedArticles: 0, skipped: true };
  }
  const cutoffIso = new Date(Date.now() - ttlDays * 24 * 3600 * 1000).toISOString();
  console.log(`\n--- 4. D1 ${ttlDays}-DAY TTL HOT-STANDBY PRUNING (cutoff < ${cutoffIso}) ---`);

  const countRes = await executeD1Query(
    `SELECT count(*) as expired_articles FROM articles WHERE created_at < '${cutoffIso}';`
  );
  const expiredArticles = countRes[0]?.results[0]?.expired_articles || 0;
  console.log(`📊 Expired D1 articles (> ${ttlDays}d, full history remains on BKNS): ${expiredArticles.toLocaleString()}`);

  if (expiredArticles === 0) {
    return { ttlDeletedArticles: 0, expiredArticles: 0 };
  }

  // Each article deletes ~3 rows (article_revisions + articles + stories)
  const maxArticlesToday = Math.min(expiredArticles, Math.floor(remainingBudget / 3));
  if (dryRun || maxArticlesToday === 0) {
    console.log(`[DRY RUN / BUDGET] Planned TTL article deletions: ${maxArticlesToday.toLocaleString()}`);
    return { ttlDeletedArticles: 0, expiredArticles, plannedTtlArticles: maxArticlesToday };
  }

  let deletedArticles = 0;
  let step = 0;
  while (deletedArticles < maxArticlesToday) {
    step++;
    const chunkLimit = Math.min(TTL_CHUNK_ARTICLES, maxArticlesToday - deletedArticles);
    const ttlSql = `
      DELETE FROM article_revisions WHERE article_id IN (
        SELECT id FROM articles WHERE created_at < '${cutoffIso}' LIMIT ${chunkLimit}
      );
      DELETE FROM articles WHERE id IN (
        SELECT id FROM articles WHERE created_at < '${cutoffIso}' LIMIT ${chunkLimit}
      );
      DELETE FROM stories WHERE created_at < '${cutoffIso}'
        AND NOT EXISTS (SELECT 1 FROM articles a WHERE a.story_id = stories.id)
        AND id IN (SELECT id FROM stories WHERE created_at < '${cutoffIso}' LIMIT ${chunkLimit});
    `;
    const t0 = Date.now();
    const res = await executeD1Query(ttlSql);
    const artChanged = res[1]?.meta?.changes ?? 0;
    deletedArticles += artChanged;
    console.log(`  ⚡ [TTL Step ${step}] Pruned ${artChanged.toLocaleString()} expired articles (${Date.now() - t0}ms) | Total: ${deletedArticles.toLocaleString()} / ${maxArticlesToday.toLocaleString()}`);
    if (artChanged === 0) break;
    if (deletedArticles < maxArticlesToday) {
      await sleep(INTER_CHUNK_DELAY_MS);
    }
  }

  return { ttlDeletedArticles: deletedArticles, expiredArticles };
}

export async function runOrphanCleanup(options = {}) {
  const dailyLimit = options.dailyLimit || DEFAULT_DAILY_LIMIT;
  const ttlDays = options.ttlDays ?? DEFAULT_TTL_DAYS;
  const skipTtl = options.skipTtl || false;
  const dryRun = options.dryRun || false;

  console.log('======================================================================');
  console.log('🧹 MSTUDIO CLOUDFLARE D1 AUTOMATED ORPHAN RAW_ITEMS CLEANUP');
  console.log(`Timestamp:       ${new Date().toISOString()}`);
  console.log(`Database ID:     ${CF_D1_DATABASE_ID}`);
  console.log(`Daily Limit:     ${dailyLimit.toLocaleString()} rows`);
  console.log(`Micro-Chunk:     ${CHUNK_SIZE.toLocaleString()} rows/step`);
  console.log(`Mode:            ${dryRun ? 'DRY-RUN (Inspection Only)' : 'LIVE EXECUTION'}`);
  console.log('======================================================================\n');

  // 1. Check initial state
  console.log('--- 1. INSPECTING CURRENT D1 ORPHAN STATUS ---');
  const statsQuery = `
    SELECT count(*) as total_raw_items FROM raw_items;
    SELECT count(*) as orphan_count FROM raw_items WHERE NOT EXISTS (SELECT 1 FROM story_sources s WHERE s.raw_item_id = raw_items.id);
    SELECT count(*) as total_stories FROM stories;
    SELECT count(*) as total_articles FROM articles;
  `;
  const statsRes = await executeD1Query(statsQuery);

  const totalRawItems = statsRes[0]?.results[0]?.total_raw_items || 0;
  const orphanCount = statsRes[1]?.results[0]?.orphan_count || 0;
  const totalStories = statsRes[2]?.results[0]?.total_stories || 0;
  const totalArticles = statsRes[3]?.results[0]?.total_articles || 0;
  const dbSizeBytes = statsRes[0]?.meta?.size_after || 0;
  const dbSizeMB = (dbSizeBytes / (1024 * 1024)).toFixed(2);

  console.log(`📊 Total raw_items:     ${totalRawItems.toLocaleString()}`);
  console.log(`📊 Orphan raw_items:    ${orphanCount.toLocaleString()} (${((orphanCount / (totalRawItems || 1)) * 100).toFixed(1)}%)`);
  console.log(`📊 Total stories:       ${totalStories.toLocaleString()}`);
  console.log(`📊 Total articles:      ${totalArticles.toLocaleString()}`);
  console.log(`💾 Database Size:       ${dbSizeMB} MB`);

  if (orphanCount === 0) {
    console.log('\n✅ [STATUS: CLEAN] 0 orphan raw_items found.');
    const ttlResult = skipTtl ? { skipped: true } : await runTtlCleanup({ ttlDays, remainingBudget: dailyLimit, dryRun });
    return {
      status: 'UP_TO_DATE',
      initialOrphans: 0,
      deletedToday: 0,
      remainingOrphans: 0,
      dbSizeMB,
      ...ttlResult
    };
  }

  const targetToDelete = Math.min(orphanCount, dailyLimit);
  console.log(`\n🎯 Planned deletion today: ${targetToDelete.toLocaleString()} rows (Quota consumption: ~${Math.round((targetToDelete / 100000) * 100)}% of daily Free limit)`);

  if (dryRun) {
    console.log('\n[DRY RUN] Inspection complete. No rows were deleted.');
    return {
      status: 'DRY_RUN',
      initialOrphans: orphanCount,
      plannedDeletion: targetToDelete,
      remainingAfterPlan: orphanCount - targetToDelete
    };
  }

  // 2. Perform batched deletion in micro-chunks of CHUNK_SIZE
  console.log('\n--- 2. EXECUTING BATCHED DELETION ---');
  let totalDeleted = 0;
  let step = 0;

  while (totalDeleted < targetToDelete) {
    step++;
    const currentChunk = Math.min(CHUNK_SIZE, targetToDelete - totalDeleted);
    const deleteSql = `
      DELETE FROM raw_items 
      WHERE id IN (
        SELECT id FROM raw_items 
        WHERE NOT EXISTS (SELECT 1 FROM story_sources s WHERE s.raw_item_id = raw_items.id)
        LIMIT ${currentChunk}
      );
    `;

    const t0 = Date.now();
    const delRes = await executeD1Query(deleteSql);
    const durationMs = Date.now() - t0;
    const changed = delRes[0]?.meta?.changes ?? currentChunk;
    totalDeleted += changed;

    console.log(`  ⚡ [Step ${step}] Deleted ${changed.toLocaleString()} rows (${durationMs}ms) | Total deleted so far: ${totalDeleted.toLocaleString()} / ${targetToDelete.toLocaleString()}`);

    if (changed === 0) {
      console.log('  ℹ️ No more rows changed. Reached end of orphans early.');
      break;
    }

    // Safety pause between micro-chunks (enforces Cloudflare 10-second resource window)
    if (totalDeleted < targetToDelete) {
      console.log(`  ⏳ Pausing ${Math.round(INTER_CHUNK_DELAY_MS / 1000)}s to respect Cloudflare D1 burst resource window...`);
      await sleep(INTER_CHUNK_DELAY_MS);
    }
  }

  // 3. Final verification & Remaining count
  console.log('\n--- 3. POST-CLEANUP VERIFICATION ---');
  const verifyRes = await executeD1Query(`
    SELECT count(*) as remaining_orphans FROM raw_items WHERE NOT EXISTS (SELECT 1 FROM story_sources s WHERE s.raw_item_id = raw_items.id);
    SELECT count(*) as total_raw_items FROM raw_items;
  `);

  const remainingOrphans = verifyRes[0]?.results[0]?.remaining_orphans || 0;
  const newTotalRaw = verifyRes[1]?.results[0]?.total_raw_items || 0;
  const newSizeBytes = verifyRes[0]?.meta?.size_after || 0;
  const newSizeMB = (newSizeBytes / (1024 * 1024)).toFixed(2);

  console.log('======================================================================');
  console.log('📋 BATCH CLEANUP SESSION SUMMARY');
  console.log(`Rows Deleted Today:    ${totalDeleted.toLocaleString()}`);
  console.log(`New raw_items Total:   ${newTotalRaw.toLocaleString()}`);
  console.log(`Remaining Orphans:     ${remainingOrphans.toLocaleString()}`);
  console.log(`New DB Size:           ${newSizeMB} MB`);

  if (remainingOrphans > 0) {
    const daysRemaining = Math.ceil(remainingOrphans / dailyLimit);
    console.log(`\n⏳ [CONTINUATION REQUIRED] Còn lại ${remainingOrphans.toLocaleString()} bản ghi mồ côi.`);
    console.log(`📅 Hệ thống sẽ tự động dọn tiếp vào phiên tiếp theo trước khi reset hạn mức ngày mai (dự kiến hoàn tất trong ~${daysRemaining} ngày nữa).`);
  } else {
    console.log('\n🎉 [COMPLETE] Toàn bộ bản ghi mồ côi đã được dọn sạch 100%! Cơ sở dữ liệu D1 hoàn toàn tinh gọn.');
  }
  console.log('======================================================================');

  const remainingBudget = Math.max(0, dailyLimit - totalDeleted);
  const ttlResult = skipTtl ? { skipped: true } : await runTtlCleanup({ ttlDays, remainingBudget, dryRun });

  return {
    status: remainingOrphans > 0 ? 'PARTIAL' : 'COMPLETED',
    initialOrphans: orphanCount,
    deletedToday: totalDeleted,
    remainingOrphans,
    newSizeMB,
    ...ttlResult
  };
}

// CLI direct execution
if (process.argv[1] && process.argv[1].endsWith('cleanup-d1-orphans.mjs')) {
  const isDryRun = process.argv.includes('--dry-run');
  const skipTtl = process.argv.includes('--skip-ttl');
  const limitArg = process.argv.find(a => a.startsWith('--limit='));
  const ttlArg = process.argv.find(a => a.startsWith('--ttl-days='));
  const dailyLimit = limitArg ? Number(limitArg.split('=')[1]) : DEFAULT_DAILY_LIMIT;
  const ttlDays = ttlArg ? Number(ttlArg.split('=')[1]) : DEFAULT_TTL_DAYS;

  runOrphanCleanup({ dryRun: isDryRun, dailyLimit, ttlDays, skipTtl })
    .catch(err => {
      console.error('\n❌ Fatal Cleanup Error:', err);
      process.exitCode = 1;
    });
}
