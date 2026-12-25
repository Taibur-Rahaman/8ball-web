#!/usr/bin/env bash
# ============================================================
# BACKUP / RESTORE DRILL (Step407) — DRY-RUN BY DEFAULT
# ============================================================
# A backup that has never been restore-drilled is a hope.
# Default run touches NOTHING: it checks the tools exist,
# finds the newest dump, lists its contents header
# (pg_restore --list is read-only, no database contact),
# and dry-runs both backup and restore plans.
#
#   bash deploy/backup-restore-drill.sh \
#       --database pool_platform --backups /secure/backups
#
# --apply performs the REAL drill: fresh backup, restore into
# <database>_drill (never the configured database — the
# restore script itself refuses that without
# CONFIRM_PRODUCTION_RESTORE=YES, which this script never
# sets), then verify-database-backup against the drill copy.
# Dropping the drill database afterwards is a manual,
# deliberate step printed at the end.
#
# Secrets: never read or printed here. The node scripts take
# DB_PASSWORD from the environment the operator already has
# (systemd EnvironmentFile / shell), via child env only.
set -euo pipefail

DATABASE=""
BACKUPS_DIR="backups"
APPLY=0
MAX_AGE_HOURS="${BACKUP_MAX_AGE_HOURS:-26}"

while [ $# -gt 0 ]; do
    case "$1" in
        --database) DATABASE="${2:-}"; shift 2 ;;
        --backups)  BACKUPS_DIR="${2:-}"; shift 2 ;;
        --apply)    APPLY=1; shift ;;
        *) echo "unknown argument: $1" >&2; exit 2 ;;
    esac
done

if ! printf '%s' "$DATABASE" | grep -Eq '^[A-Za-z_][A-Za-z0-9_]{0,62}$'; then
    echo "REFUSED: --database <name> is required (plain identifier)." >&2
    exit 2
fi
case "$DATABASE" in
    *_drill) echo "REFUSED: name the SOURCE database, not a _drill copy." >&2; exit 2 ;;
esac

for tool in node pg_dump pg_restore; do
    if ! command -v "$tool" >/dev/null 2>&1; then
        echo "REFUSED: $tool not found on PATH." >&2
        exit 2
    fi
done

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DRILL_DB="${DATABASE}_drill"

echo "drill: source=$DATABASE drill_target=$DRILL_DB backups=$BACKUPS_DIR apply=$APPLY"
df -h "$BACKUPS_DIR" 2>/dev/null || df -h .

# Newest dump + freshness (a stale backup is a failed backup).
NEWEST=""
if [ -d "$BACKUPS_DIR" ]; then
    NEWEST="$(ls -t "$BACKUPS_DIR"/*.dump 2>/dev/null | head -n 1 || true)"
fi
if [ -n "$NEWEST" ]; then
    echo "newest dump: $NEWEST ($(du -h "$NEWEST" | cut -f1))"
    AGE_H=$(( ( $(date +%s) - $(stat -c %Y "$NEWEST") ) / 3600 ))
    echo "dump age: ${AGE_H}h (limit ${MAX_AGE_HOURS}h)"
    if [ "$AGE_H" -gt "$MAX_AGE_HOURS" ]; then
        echo "WARNING: newest backup is STALE." >&2
    fi
    # Read-only catalogue listing proves the dump is parseable.
    pg_restore --list "$NEWEST" >/dev/null \
        && echo "pg_restore --list: OK (dump parseable)" \
        || { echo "FAILED: dump not parseable by pg_restore." >&2; exit 1; }
else
    echo "WARNING: no *.dump found in $BACKUPS_DIR" >&2
fi

if [ "$APPLY" != "1" ]; then
    echo "--- backup plan (dry-run) ---"
    node "$ROOT/scripts/backup-database.mjs" \
        --database "$DATABASE" --out "$BACKUPS_DIR" --dry-run
    if [ -n "$NEWEST" ]; then
        echo "--- restore plan (dry-run, target $DRILL_DB) ---"
        node "$ROOT/scripts/restore-database.mjs" \
            --database "$DRILL_DB" --file "$NEWEST" --dry-run
    fi
    echo "DRY-RUN complete: nothing backed up, restored or deleted."
    echo "Real drill: re-run with --apply (restores into $DRILL_DB only)."
    exit 0
fi

echo "--- real backup ---"
node "$ROOT/scripts/backup-database.mjs" \
    --database "$DATABASE" --out "$BACKUPS_DIR"
NEWEST="$(ls -t "$BACKUPS_DIR"/*.dump | head -n 1)"
echo "--- restore into $DRILL_DB ---"
node "$ROOT/scripts/restore-database.mjs" \
    --database "$DRILL_DB" --file "$NEWEST" --create
echo "--- verify drill copy ---"
node "$ROOT/scripts/verify-database-backup.mjs" --database "$DRILL_DB"
echo "DRILL OK. Manual cleanup when satisfied:"
echo "  dropdb $DRILL_DB   # deliberate, by hand, never scripted"
