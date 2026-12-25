#!/usr/bin/env bash
# ============================================================
# 8BALL STAGING — old release/backup retention (Step400,
# 2026-12-25). VM disk hit 90% (~2.8G free) because every
# deploy left a release dir + a 99M predeploy tarball and
# nothing ever deleted the old ones.
#
# POLICY (only ever deletes these, nothing else):
#   releases/   keep newest 3 (current + previous 2)
#   backups/    keep newest 3 predeploy-*.tar.gz
#               keep newest 5 deploy-*.log
# branding-data/, repo/, deploy.sh and every other path are
# never touched. The `current` symlink target must be inside
# the release keep-set or the script REFUSES and deletes
# nothing.
#
# Default is DRY-RUN (prints the plan, deletes nothing).
#   cleanup-old-releases.sh            # dry-run
#   cleanup-old-releases.sh --apply    # delete
# deploy.sh runs it with --apply only after health OK
# (CLEANUP_DRY_RUN=1 makes deploy pass --dry-run instead,
# CLEANUP_DISABLE=1 skips it). Cleanup failure never fails
# a deploy: deploy.sh treats non-zero here as warn-only.
# ============================================================
set -uo pipefail

APP_DIR="/var/www/8ball-web"
MODE="dry-run"
KEEP_RELEASES=3
KEEP_BACKUPS=3
KEEP_LOGS=5

while [ $# -gt 0 ]; do
    case "$1" in
        --apply) MODE="apply" ;;
        --dry-run) MODE="dry-run" ;;
        --app-dir)
            shift
            [ $# -gt 0 ] || { echo "cleanup: --app-dir needs a value" >&2; exit 2; }
            APP_DIR="$1" ;;
        *) echo "cleanup: unknown argument: $1" >&2; exit 2 ;;
    esac
    shift
done

# Path guard: production root only. Tests may use a /tmp root
# by setting CLEANUP_ALLOW_TEST_ROOT=1 explicitly.
if [ "$APP_DIR" != "/var/www/8ball-web" ]; then
    case "$APP_DIR" in
        /tmp/*)
            if [ "${CLEANUP_ALLOW_TEST_ROOT:-}" != "1" ]; then
                echo "cleanup: refusing non-production APP_DIR: $APP_DIR" >&2
                exit 2
            fi ;;
        *)
            echo "cleanup: refusing APP_DIR outside /var/www/8ball-web: $APP_DIR" >&2
            exit 2 ;;
    esac
fi

RELEASES_DIR="$APP_DIR/releases"
BACKUPS_DIR="$APP_DIR/backups"

for d in "$RELEASES_DIR" "$BACKUPS_DIR"; do
    if [ ! -d "$d" ]; then
        echo "cleanup: missing directory: $d — nothing deleted" >&2
        exit 2
    fi
done

# Current symlink target (basename). Must resolve inside
# releases/ and be in the keep-set, else refuse everything.
if [ ! -L "$APP_DIR/current" ]; then
    echo "cleanup: $APP_DIR/current is not a symlink — refusing" >&2
    exit 2
fi
CURRENT_TARGET="$(readlink "$APP_DIR/current")" || exit 2
case "$CURRENT_TARGET" in
    "$RELEASES_DIR"/*) CURRENT_NAME="${CURRENT_TARGET#"$RELEASES_DIR"/}" ;;
    releases/*) CURRENT_NAME="${CURRENT_TARGET#releases/}" ;;
    *)
        echo "cleanup: current points outside releases/: $CURRENT_TARGET — refusing" >&2
        exit 2 ;;
esac
case "$CURRENT_NAME" in
    ""|*/*|.|..)
        echo "cleanup: bad current target name: $CURRENT_NAME — refusing" >&2
        exit 2 ;;
esac

# List entries newest-first by mtime. Names are validated
# against a strict pattern; anything else is left alone.
# Prints one basename per line.
list_newest() {
    # $1 = dir, $2 = glob, $3 = type (d|f)
    local dir="$1" glob="$2" type="$3" entry base
    # shellcheck disable=SC2086
    for entry in "$dir"/$glob; do
        [ -e "$entry" ] || continue
        [ -L "$entry" ] && continue
        if [ "$type" = "d" ] && [ ! -d "$entry" ]; then continue; fi
        if [ "$type" = "f" ] && [ ! -f "$entry" ]; then continue; fi
        base="$(basename "$entry")"
        case "$base" in
            *[!A-Za-z0-9._-]*) continue ;;
        esac
        printf '%s %s\n' "$(stat -c %Y "$entry" 2>/dev/null || echo 0)" "$base"
    done | sort -k1,1nr -k2,2r | awk '{print $2}'
}

echo "cleanup: mode=$MODE app_dir=$APP_DIR current=$CURRENT_NAME"
echo "cleanup: disk before:"
df -h "$APP_DIR" 2>/dev/null || true

DELETED=0
FAILED=0

prune() {
    # $1 = label, $2 = dir, $3 = keep count, rest = names newest-first
    local label="$1" dir="$2" keep="$3"
    shift 3
    local count=$# i=0 name path
    case "$keep" in ''|*[!0-9]*)
        echo "cleanup: bad keep count for $label: $keep — refusing" >&2
        return 2 ;;
    esac
    echo "cleanup: $label: $count found, keep newest $keep"
    for name in "$@"; do
        i=$((i + 1))
        path="$dir/$name"
        # Final path guard before any delete.
        case "$path" in
            "$RELEASES_DIR"/*|"$BACKUPS_DIR"/*) ;;
            *) echo "cleanup: refusing path outside releases/backups: $path" >&2; FAILED=$((FAILED+1)); continue ;;
        esac
        if [ "$i" -le "$keep" ]; then
            echo "cleanup:   keep   $path"
        elif [ "$MODE" = "dry-run" ]; then
            echo "cleanup:   would delete $path"
        else
            if rm -rf -- "$path"; then
                echo "cleanup:   deleted $path"
                DELETED=$((DELETED + 1))
            else
                echo "cleanup:   FAILED to delete $path" >&2
                FAILED=$((FAILED + 1))
            fi
        fi
    done
}

# Releases first, with the symlink-target protection check
# BEFORE anything is deleted anywhere.
mapfile -t RELEASE_NAMES < <(list_newest "$RELEASES_DIR" "*" d)
if [ "${#RELEASE_NAMES[@]}" -eq 0 ]; then
    echo "cleanup: no releases found — refusing" >&2
    exit 2
fi
IN_KEEP=0
i=0
for name in "${RELEASE_NAMES[@]}"; do
    i=$((i + 1))
    if [ "$i" -le "$KEEP_RELEASES" ] && [ "$name" = "$CURRENT_NAME" ]; then
        IN_KEEP=1
    fi
done
if [ "$IN_KEEP" != "1" ]; then
    echo "cleanup: current release $CURRENT_NAME is NOT in newest $KEEP_RELEASES — refusing, nothing deleted" >&2
    exit 2
fi

mapfile -t BACKUP_NAMES < <(list_newest "$BACKUPS_DIR" "predeploy-*.tar.gz" f)
mapfile -t LOG_NAMES < <(list_newest "$BACKUPS_DIR" "deploy-*.log" f)

prune "releases" "$RELEASES_DIR" "$KEEP_RELEASES" "${RELEASE_NAMES[@]}" || exit 2
prune "predeploy backups" "$BACKUPS_DIR" "$KEEP_BACKUPS" "${BACKUP_NAMES[@]}" || exit 2
prune "deploy logs" "$BACKUPS_DIR" "$KEEP_LOGS" "${LOG_NAMES[@]}" || exit 2

echo "cleanup: disk after:"
df -h "$APP_DIR" 2>/dev/null || true
if [ "$MODE" = "dry-run" ]; then
    echo "cleanup: dry-run complete, nothing deleted"
else
    echo "cleanup: apply complete, deleted=$DELETED failed=$FAILED"
fi
[ "$FAILED" -eq 0 ]
