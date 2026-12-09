#!/usr/bin/env bash
# ==============================================================================
# PostgreSQL Backup & Restore Verification Drill
# Creates a consistent custom-format dump, computes SHA-256 checksum, and
# restores into an isolated temporary verification database when VERIFY_RESTORE_DB
# is set so backup recoverability is regularly proven without touching prod data.
# ==============================================================================
set -euo pipefail

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "ERROR: DATABASE_URL must be set to create a logical backup." >&2
  exit 1
fi

BACKUP_DIR="${BACKUP_DIR:-./backups}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DUMP_FILE="${BACKUP_DIR}/jamb_intel_${TIMESTAMP}.dump"

mkdir -p "${BACKUP_DIR}"
echo "[1/3] Creating custom-format PostgreSQL backup -> ${DUMP_FILE}"
pg_dump --format=custom --no-owner --no-privileges --file="${DUMP_FILE}" "${DATABASE_URL}"

echo "[2/3] Generating SHA-256 integrity manifest"
sha256sum "${DUMP_FILE}" > "${DUMP_FILE}.sha256"
cat "${DUMP_FILE}.sha256"

if [[ -n "${VERIFY_RESTORE_URL:-}" ]]; then
  echo "[3/3] Restoring dump into isolated verification database to validate schema + tables"
  pg_restore --clean --if-exists --no-owner --no-privileges --dbname="${VERIFY_RESTORE_URL}" "${DUMP_FILE}"
  psql "${VERIFY_RESTORE_URL}" -c "\dt" >/dev/null
  echo "Restore verification SUCCEEDED."
else
  echo "[3/3] Skipping live restore drill (set VERIFY_RESTORE_URL to execute restore check)."
fi
