#!/usr/bin/env bash
# 8Ball staging release retention — Step494 replacement for
# deploy/cleanup-old-releases.sh (audit 2027-01-01;
# supersedes Step400 mtime/refuse-all behaviour).
#
# Guarantees:
#   * Dry-run by default; deletion only with explicit --apply.
#   * Keep-set always contains the `current` symlink target AND
#     the newest other release (previous), even after a rollback
#     to an old release. KEEP_RELEASES (default 3, minimum 2)
#     may keep more, never fewer.
#   * Only timestamp-named dirs under releases/ and only
#     predeploy-*.tar.gz / deploy-*.log regular files under
#     backups/ are ever removed. branding-data/, repo/, .env*,
#     deploy.sh and /etc/8ball/staging.env are never touched.
#   * Refuses (deletes nothing) if current is not a valid release
#     symlink, if branding-data or $APP_DIR/.env resolves into a
#     deletion candidate, or if no kept release carries a .env
#     while a candidate does (last env copy is never deleted).
#   * Missing backups/ is a note, not a refusal (repo deploy.sh
#     creates no predeploy tarballs, so releases must still prune).
#   * Release order is by timestamp name, not mtime (touching an
#     old release must not make it "newest").
# Install OUTSIDE releases/ so it cannot be pruned or lost with a
# release, and call it via bash so a lost exec bit in git archive
# cannot silently skip retention:
#   install -m 755 deploy/cleanup-old-releases.sh \
#       /var/www/8ball-web/cleanup-old-releases.sh
#   bash /var/www/8ball-web/cleanup-old-releases.sh --apply
set -uo pipefail

APP_DIR="/var/www/8ball-web"
MODE="dry-run"
KEEP_RELEASES="${KEEP_RELEASES:-3}"
KEEP_BACKUPS="${KEEP_BACKUPS:-3}"
KEEP_LOGS="${KEEP_LOGS:-5}"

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

for n in "$KEEP_RELEASES" "$KEEP_BACKUPS" "$KEEP_LOGS"; do
    case "$n" in ''|*[!0-9]*)
        echo "cleanup: keep counts must be integers" >&2; exit 2 ;;
    esac
done
[ "$KEEP_RELEASES" -ge 2 ] || {
    echo "cleanup: KEEP_RELEASES must be >= 2 (current+previous)" >&2; exit 2; }

# Path guard: production root only; /tmp test root needs opt-in.
if [ "$APP_DIR" != "/var/www/8ball-web" ]; then
    case "$APP_DIR" in
        /tmp/*)
            [ "${CLEANUP_ALLOW_TEST_ROOT:-}" = "1" ] || {
                echo "cleanup: refusing non-production APP_DIR: $APP_DIR" >&2
                exit 2; } ;;
        *) echo "cleanup: refusing APP_DIR: $APP_DIR" >&2; exit 2 ;;
    esac
fi

RELEASES_DIR="$APP_DIR/releases"
BACKUPS_DIR="$APP_DIR/backups"
[ -d "$RELEASES_DIR" ] && [ ! -L "$RELEASES_DIR" ] || {
    echo "cleanup: missing/non-dir releases/: $RELEASES_DIR" >&2; exit 2; }
[ -L "$APP_DIR/current" ] || {
    echo "cleanup: $APP_DIR/current is not a symlink — refusing" >&2; exit 2; }

current_name() {
    local target
    target="$(readlink "$APP_DIR/current")" || return 1
    case "$target" in
        "$RELEASES_DIR"/*) printf '%s\n' "${target#"$RELEASES_DIR"/}" ;;
        releases/*) printf '%s\n' "${target#releases/}" ;;
        *) return 1 ;;
    esac
}
CURRENT_NAME="$(current_name)" || {
    echo "cleanup: current points outside releases/ — refusing" >&2; exit 2; }

valid_release_name() {
    case "$1" in
        [0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]) return 0 ;;
        [0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9][._-]*)
            case "$1" in *[!A-Za-z0-9._-]*) return 1 ;; *) return 0 ;; esac ;;
        *) return 1 ;;
    esac
}
valid_release_name "$CURRENT_NAME" || {
    echo "cleanup: bad current release name: $CURRENT_NAME" >&2; exit 2; }
[ -d "$RELEASES_DIR/$CURRENT_NAME" ] && [ ! -L "$RELEASES_DIR/$CURRENT_NAME" ] || {
    echo "cleanup: current release dir missing/symlink — refusing" >&2; exit 2; }

# Newest-first by timestamp name. Non-matching entries are left alone.
mapfile -t RELEASE_NAMES < <(
    for entry in "$RELEASES_DIR"/*; do
        [ -d "$entry" ] && [ ! -L "$entry" ] || continue
        base="$(basename "$entry")"
        valid_release_name "$base" && printf '%s\n' "$base"
    done | sort -r
)
[ "${#RELEASE_NAMES[@]}" -ge 1 ] || {
    echo "cleanup: no timestamp releases found — refusing" >&2; exit 2; }

# Keep-set: current first, then newest others until KEEP_RELEASES.
declare -A KEEP=()
KEEP["$CURRENT_NAME"]=1
kept=1
for name in "${RELEASE_NAMES[@]}"; do
    [ "$kept" -ge "$KEEP_RELEASES" ] && break
    [ "$name" = "$CURRENT_NAME" ] && continue
    KEEP["$name"]=1
    kept=$((kept + 1))
done

# Protected-path checks: branding + env must not resolve into a
# deletion candidate. Existence only; contents are never read.
for protected in "$APP_DIR/branding-data" "$APP_DIR/.env"; do
    if [ -L "$protected" ]; then
        resolved="$(readlink -f "$protected" 2>/dev/null || true)"
        for name in "${RELEASE_NAMES[@]}"; do
            [ -n "${KEEP[$name]:-}" ] && continue
            case "$resolved" in
                "$RELEASES_DIR/$name"|"$RELEASES_DIR/$name"/*)
                    echo "cleanup: $protected resolves into delete candidate $name — refusing" >&2
                    exit 2 ;;
            esac
        done
    fi
done
kept_has_env=0
candidate_has_env=0
for name in "${RELEASE_NAMES[@]}"; do
    [ -e "$RELEASES_DIR/$name/.env" ] || continue
    if [ -n "${KEEP[$name]:-}" ]; then kept_has_env=1; else candidate_has_env=1; fi
done
if [ "$candidate_has_env" = "1" ] && [ "$kept_has_env" = "0" ] \
        && [ ! -e "$APP_DIR/.env" ]; then
    echo "cleanup: candidates hold the only .env copy — refusing" >&2
    exit 2
fi

# Serialize real deletions; dry-run creates no lock file.
if [ "$MODE" = "apply" ] && command -v flock >/dev/null 2>&1; then
    exec 9>"$APP_DIR/.cleanup-old-releases.lock"
    flock -n 9 || { echo "cleanup: another cleanup is running" >&2; exit 2; }
fi

echo "cleanup: mode=$MODE app_dir=$APP_DIR current=$CURRENT_NAME keep_releases=$KEEP_RELEASES"
echo "cleanup: protected (never touched): $APP_DIR/branding-data $APP_DIR/.env /etc/8ball/staging.env"
echo "cleanup: disk before:"
df -h "$APP_DIR" 2>/dev/null || true
DELETED=0
FAILED=0

delete_path() {
    # $1 = validated absolute path under releases/ or backups/
    local path="$1"
    case "$path" in
        "$RELEASES_DIR"/*|"$BACKUPS_DIR"/*) ;;
        *) echo "cleanup: refusing path outside releases/backups: $path" >&2
           FAILED=$((FAILED + 1)); return ;;
    esac
    [ -L "$path" ] && { echo "cleanup: refusing symlink: $path" >&2
                        FAILED=$((FAILED + 1)); return; }
    if [ "$MODE" = "dry-run" ]; then
        echo "cleanup:   would delete $path"
    elif rm -rf -- "$path"; then
        echo "cleanup:   deleted $path"; DELETED=$((DELETED + 1))
    else
        echo "cleanup:   FAILED to delete $path" >&2; FAILED=$((FAILED + 1))
    fi
}

for name in "${RELEASE_NAMES[@]}"; do
    if [ -n "${KEEP[$name]:-}" ]; then
        echo "cleanup:   keep   $RELEASES_DIR/$name"
    else
        # Re-check current before every real deletion (flip race).
        if [ "$MODE" = "apply" ] && [ "$(current_name || true)" != "$CURRENT_NAME" ]; then
            echo "cleanup: current changed mid-run — aborting" >&2
            exit 2
        fi
        delete_path "$RELEASES_DIR/$name"
    fi
done

# Backups are optional: repo deploy.sh makes none.
if [ -d "$BACKUPS_DIR" ] && [ ! -L "$BACKUPS_DIR" ]; then
    prune_files() {
        # $1 = glob, $2 = keep count; newest by mtime, regular files only
        local glob="$1" keep="$2" i=0 entry
        while IFS= read -r entry; do
            [ -n "$entry" ] || continue
            i=$((i + 1))
            if [ "$i" -le "$keep" ]; then
                echo "cleanup:   keep   $entry"
            else
                delete_path "$entry"
            fi
        done < <(
            # shellcheck disable=SC2086
            for f in "$BACKUPS_DIR"/$glob; do
                [ -f "$f" ] && [ ! -L "$f" ] || continue
                case "$(basename "$f")" in *[!A-Za-z0-9._-]*) continue ;; esac
                printf '%s %s\n' "$(stat -c %Y "$f" 2>/dev/null || echo 0)" "$f"
            done | sort -k1,1nr -k2,2r | cut -d' ' -f2-
        )
    }
    prune_files "predeploy-*.tar.gz" "$KEEP_BACKUPS"
    prune_files "deploy-*.log" "$KEEP_LOGS"
else
    echo "cleanup: note: no backups/ dir — skipping backup/log pruning"
fi

echo "cleanup: disk after:"
df -h "$APP_DIR" 2>/dev/null || true
if [ "$MODE" = "dry-run" ]; then
    echo "cleanup: dry-run complete, nothing deleted"
else
    echo "cleanup: apply complete, deleted=$DELETED failed=$FAILED"
fi
[ "$FAILED" -eq 0 ]
