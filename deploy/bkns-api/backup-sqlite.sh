#!/usr/bin/env bash
set -euo pipefail

# MStudio BKNS SQLite Atomic Backup (WAL/SHM-safe)
DB_PATH="${MSTUDIO_DB_PATH:-/home/minds/mstudio-api/data/mstudio.db}"
BACKUP_DIR="${MSTUDIO_BACKUP_DIR:-/home/minds/mstudio-api/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%d_%H%M%S)"
STAGE_DIR="$(mktemp -d)"

cleanup() { rm -rf "$STAGE_DIR"; }
trap cleanup EXIT

mkdir -p "$BACKUP_DIR"

if [ ! -f "$DB_PATH" ]; then
  echo "[Backup] ERROR: SQLite DB not found at $DB_PATH" >&2
  exit 1
fi

# 1. Flush WAL into main DB file before snapshot
node -e "
  import('node:sqlite').then(({ DatabaseSync }) => {
    const db = new DatabaseSync(process.argv[1]);
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    db.close();
  });
" "$DB_PATH"

# 2. Copy main DB + WAL/SHM companions if present
cp -p "$DB_PATH" "$STAGE_DIR/mstudio.db"
[ -f "${DB_PATH}-wal" ] && cp -p "${DB_PATH}-wal" "$STAGE_DIR/mstudio.db-wal"
[ -f "${DB_PATH}-shm" ] && cp -p "${DB_PATH}-shm" "$STAGE_DIR/mstudio.db-shm"

ARCHIVE_PATH="${BACKUP_DIR}/mstudio_db_${STAMP}.tar.gz"
tar -czf "$ARCHIVE_PATH" -C "$STAGE_DIR" .
echo "[Backup] Created $ARCHIVE_PATH ($(du -h "$ARCHIVE_PATH" | cut -f1))"

# 3. Prune backups older than retention window
find "$BACKUP_DIR" -name "mstudio_db_*.tar.gz" -type f -mtime +"$RETENTION_DAYS" -delete
