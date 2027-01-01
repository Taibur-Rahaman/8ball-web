#!/usr/bin/env bash
# ============================================================
# 8BALL STAGING DEPLOY — canonical copy (2026-12-14)
# ============================================================
# WHY THIS FILE EXISTS IN THE REPO
# The VM's /var/www/8ball-web/deploy.sh was VM-only and its
# migrate step ran a loader that is NOT in this repo: the
# 14 Dec 2026 deploy log printed
#   "Loaded 21 migration(s). Already applied:
#    001_initial_schema … 021_weekly_rewards. Done. 0 applied."
# Those names do not exist here. This repo's chain is
# database/migrations/000_…–055_… and `npm run migrate`
# (node database/migrate.js) applies all of it, idempotently
# (proven 14 Dec 2026 on disposable Postgres: fresh DB
# 55 applied, re-run 0 applied). The VM loader would silently
# skip migrations 022–055 and any future 056+.
#
# RULE: deploy migrates ONLY via `npm run migrate` from the
# release directory. Never add a second migration loader.
# Guarded by server/tests/DeployMigrateLoaderTest.js.
#
# Install on the VM (once, in Sir's Chrome SSH session):
#   cp /var/www/8ball-web/deploy.sh /var/www/8ball-web/deploy.sh.bak
#   install -m 755 deploy/deploy.sh /var/www/8ball-web/deploy.sh
# Secret values are never typed or printed: the script sources
# the VM's own /etc/8ball/staging.env and copies the previous
# release's .env forward, VM-local only.
set -euo pipefail

APP_DIR="${APP_DIR:-/var/www/8ball-web}"
REPO_DIR="${REPO_DIR:-$APP_DIR/repo}"
ENV_FILE="${ENV_FILE:-/etc/8ball/staging.env}"
SERVICE="${SERVICE:-8ball-staging}"
STATUS_URL="${STATUS_URL:-https://staging.8ballx.site/api/auth/google/status}"
RELEASE="$(date +%Y%m%d-%H%M%S)"
RELEASE_DIR="$APP_DIR/releases/$RELEASE"

cd "$REPO_DIR"
git pull --ff-only origin main
echo "Deploying $(git rev-parse HEAD) as release $RELEASE"

mkdir -p "$RELEASE_DIR"
git archive HEAD | tar -x -C "$RELEASE_DIR"
cd "$RELEASE_DIR"

npm ci
npm run build

# Carry the VM-local .env forward (git archive has tracked
# files only; .env is untracked). Guarded: first deploy has
# no previous release.
# ORDERING (2026-12-14, deploy attempt 2 of 90e06b55): this
# copy MUST stay after `npm run build`. The copied .env is
# eightball:eightball 600, and vite's loadEnv runs as the
# deploy user — it dies EACCES opening that file and fails
# the build before migrate/flip. Copying after build loses
# nothing: migrate sources /etc/8ball/staging.env (and the
# repo's loadEnvFile treats an unreadable .env as absent),
# and runtime env comes from the systemd EnvironmentFile
# plus this release .env.
if [ -e "$APP_DIR/current/.env" ]; then
    sudo install -o eightball -g eightball -m 600 "$APP_DIR/current/.env" "$RELEASE_DIR/.env"
fi

test -f dist/index.html
test -f dist/privacy.html
test -f dist/terms.html
test -f dist/data-deletion.html
grep -rq "auth/google/start" dist/assets

# Load DB config for the migrate step: it runs in this shell,
# not under systemd, so it does not see the unit's
# EnvironmentFile. Values are sourced, never printed.
if [ -r "$ENV_FILE" ]; then
    set -a
    # shellcheck disable=SC1090
    . "$ENV_FILE"
    set +a
else
    set -a
    # shellcheck disable=SC1090
    . <(sudo cat "$ENV_FILE")
    set +a
fi

# THE migrate step: this repo's loader, full chain, idempotent.
npm run migrate

ln -sfn "$RELEASE_DIR" "$APP_DIR/current"
sudo systemctl restart "$SERVICE"

for _ in 1 2 3 4 5 6 7 8 9 10; do
    if curl -fsS "$STATUS_URL"; then
        echo
        echo "Deploy $RELEASE OK"
        # Retention (Step400, 2026-12-25; Step494 wiring,
        # 2027-01-01): only AFTER health OK, prune old
        # releases/backups so the VM disk never fills again
        # (it hit 90%). Keep current + previous releases
        # (default 3 total), newest 3 predeploy tarballs,
        # newest 5 deploy logs. Cleanup failure must NEVER
        # fail the deploy or take live down: warn only.
        #   CLEANUP_DRY_RUN=1  print plan, delete nothing
        #   CLEANUP_DISABLE=1  skip retention entirely
        # Installed copy first (outside releases/, so pruning
        # can never delete the pruner), release copy as
        # fallback, invoked via bash: existence, not the
        # exec bit, gates retention — snapshot pushes through
        # the GitHub API can land files 100644, and git
        # archive would then extract a non-executable script
        # that the old -x gate silently skipped. One-time VM
        # install (Sir's Chrome SSH, after a release carrying
        # the script is live):
        #   install -m 755 current/deploy/cleanup-old-releases.sh \
        #       /var/www/8ball-web/cleanup-old-releases.sh
        CLEANUP_SCRIPT="$APP_DIR/cleanup-old-releases.sh"
        if [ ! -f "$CLEANUP_SCRIPT" ]; then
            CLEANUP_SCRIPT="$RELEASE_DIR/deploy/cleanup-old-releases.sh"
        fi
        if [ "${CLEANUP_DISABLE:-}" = "1" ]; then
            echo "cleanup: skipped (CLEANUP_DISABLE=1)"
        elif [ -f "$CLEANUP_SCRIPT" ]; then
            CLEANUP_MODE="--apply"
            if [ "${CLEANUP_DRY_RUN:-}" = "1" ]; then
                CLEANUP_MODE="--dry-run"
            fi
            if ! bash "$CLEANUP_SCRIPT" \
                    "$CLEANUP_MODE" --app-dir "$APP_DIR"; then
                echo "cleanup: WARNING retention failed; deploy stays live" >&2
            fi
        else
            echo "cleanup: WARNING cleanup script missing; skipped" >&2
        fi
        exit 0
    fi
    sleep 2
done

echo "Status check failed after restart" >&2
exit 1
