#!/bin/bash
# 8Ball Pool Staging — Google sign-in deploy (OAuth, 11 Dec 2026)
# Run ON the VM pool-staging-vm as root (e.g. via GCP Console SSH in Chrome).
# Usage:
#   tar xzf oauth-deploy-bundle.tar.gz -C /tmp/oauth-deploy
#   cd /tmp/oauth-deploy
#   # If the Google client secret is available, pass it ONLY via env (never
#   # paste it into chat, a file, or a log):
#   DEPLOY_GOOGLE_CLIENT_SECRET='<secret from the Chrome OAuth dialog>' ./deploy-oauth.sh
#   # Without the secret the code still deploys, but /status will report
#   # enabled:false and Google sign-in cannot work until the secret is set.
#
# What it does, in order:
#   1. Backs up the current release + nginx vhost (.bak with timestamp).
#   2. Copies the changed files over the release dir. NEVER touches live .env
#      except to append GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET if missing.
#   3. npm ci, npm run build, npm run migrate (048_google_login.sql).
#   4. Publishes dist/ to the release dist/.
#   5. Adds `location /auth/google/` to the staging nginx vhost (idempotent),
#      runs nginx -t, then reloads.
#   6. Restarts the Node API (systemd unit if one exists, else pm2, else the
#      node process on :3000) and verifies live.
# Rollback: restore the backup dir + nginx .bak, reload nginx, restart API.
set -euo pipefail

RELEASE_DIR="${RELEASE_DIR:-/var/www/8ball-web/current}"
BUNDLE_DIR="$(cd "$(dirname "$0")" && pwd)"
TS="$(date +%Y%m%d-%H%M%S)"
CLIENT_ID="149476739064-fql41rp9qstdkfh3710bpd7v1k8vrmfp.apps.googleusercontent.com"

echo "== release dir: $RELEASE_DIR"
[ -d "$RELEASE_DIR" ] || { echo "FATAL: release dir not found"; exit 1; }
[ -f "$RELEASE_DIR/.env" ] || { echo "FATAL: live .env not found in release dir - refusing to proceed"; exit 1; }
command -v node npm nginx >/dev/null || { echo "FATAL: node/npm/nginx not on PATH"; exit 1; }

echo "== 1. backup"
BACKUP="/var/www/8ball-web/backup-pre-oauth-$TS"
mkdir -p "$BACKUP"
cp -a "$RELEASE_DIR/server" "$RELEASE_DIR/src" "$RELEASE_DIR/database" "$RELEASE_DIR/deploy" "$RELEASE_DIR/vite.config.js" "$BACKUP/" 2>/dev/null || true
cp -a "$RELEASE_DIR/dist" "$BACKUP/dist-before" 2>/dev/null || true
echo "backup: $BACKUP"

echo "== 2. copy changed files (live .env untouched)"
for f in server/services/GoogleAuthService.js server/routes/googleAuth.routes.js \
         server/tests/GoogleLoginTest.js database/migrations/048_google_login.sql \
         server/server.js server/services/AuthService.js \
         src/game3d/main3d.js src/game3d/ui/LoginView.js \
         .env.example vite.config.js deploy/nginx.conf.example; do
  [ -f "$BUNDLE_DIR/8ball-web/$f" ] || { echo "FATAL: bundle missing $f"; exit 1; }
  mkdir -p "$RELEASE_DIR/$(dirname "$f")"
  cp "$BUNDLE_DIR/8ball-web/$f" "$RELEASE_DIR/$f"
done
echo "changed files copied"

echo "== 2b. .env (append only, never overwrite)"
grep -q "^GOOGLE_CLIENT_ID=" "$RELEASE_DIR/.env" || echo "GOOGLE_CLIENT_ID=$CLIENT_ID" >> "$RELEASE_DIR/.env"
if [ -n "${DEPLOY_GOOGLE_CLIENT_SECRET:-}" ]; then
  if grep -q "^GOOGLE_CLIENT_SECRET=" "$RELEASE_DIR/.env"; then
    echo "NOTE: GOOGLE_CLIENT_SECRET already set in .env - leaving it as-is"
  else
    printf 'GOOGLE_CLIENT_SECRET=%s\n' "$DEPLOY_GOOGLE_CLIENT_SECRET" >> "$RELEASE_DIR/.env"
    echo "GOOGLE_CLIENT_SECRET added to .env"
  fi
  unset DEPLOY_GOOGLE_CLIENT_SECRET
else
  echo "WARNING: no client secret supplied - Google sign-in will report enabled:false until it is set"
fi
grep -q "^APP_PUBLIC_URL=" "$RELEASE_DIR/.env" && echo "APP_PUBLIC_URL present" || echo "WARNING: APP_PUBLIC_URL not set in .env (Facebook/Google redirect depends on it)"

echo "== 3. build + migrate"
cd "$RELEASE_DIR"
npm ci
npm run build
npm run migrate

echo "== 4. publish dist/"
cp -a "$BUNDLE_DIR/8ball-web/dist/." "$RELEASE_DIR/dist/"

echo "== 5. nginx: add location /auth/google/ (idempotent)"
VHOST="$(grep -rl "staging.8ballx.site" /etc/nginx/sites-enabled/ /etc/nginx/conf.d/ /etc/nginx/sites-available/ 2>/dev/null | head -n 1 || true)"
[ -n "$VHOST" ] || { echo "FATAL: no nginx vhost found mentioning staging.8ballx.site"; exit 1; }
echo "vhost: $VHOST"
cp -a "$VHOST" "$VHOST.bak-oauth-$TS"
if grep -q "location /auth/google/" "$VHOST"; then
  echo "nginx block already present - skipping insert"
else
  python3 - "$VHOST" <<'PYEOF'
import sys
path = sys.argv[1]
block = """
    # Google sign-in callback (2026-12-11): Console registers the redirect
    # at /auth/google/callback (NOT under /api), so it needs its own proxy
    # block or Google's redirect hits the SPA and sign-in never completes.
    location /auth/google/ {
        proxy_pass http://pool_api;
        proxy_http_version 1.1;

        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host  $host;

        proxy_connect_timeout 5s;
        proxy_read_timeout    60s;
    }
"""
with open(path) as f:
    text = f.read()
anchor = "location /api/ {"
idx = text.find(anchor)
if idx < 0:
    print("FATAL: could not find 'location /api/ {' in vhost", file=sys.stderr)
    sys.exit(1)
# find the closing brace of the /api/ location block (brace counting)
i = text.find("{", idx)
depth = 0
j = i
while j < len(text):
    if text[j] == "{":
        depth += 1
    elif text[j] == "}":
        depth -= 1
        if depth == 0:
            break
    j += 1
insert_at = j + 1
text = text[:insert_at] + "\n" + block + text[insert_at:]
with open(path, "w") as f:
    f.write(text)
print("nginx block inserted")
PYEOF
fi
nginx -t && nginx reload
echo "nginx reloaded"

echo "== 6. restart API"
if systemctl list-units --type=service --all 2>/dev/null | grep -qi "8ball\|pool"; then
  UNIT="$(systemctl list-units --type=service --all | grep -i "8ball\|pool" | awk '{print $1}' | head -n 1)"
  echo "restarting systemd unit: $UNIT"
  systemctl restart "$UNIT"
elif command -v pm2 >/dev/null && pm2 list 2>/dev/null | grep -qi "8ball\|pool\|api"; then
  echo "restarting via pm2"
  pm2 restart all
else
  echo "no systemd/pm2 unit found - restarting node on :3000 directly"
  OLD_PID="$(ss -ltnp 2>/dev/null | grep ':3000' | grep -o 'pid=[0-9]*' | head -n 1 | cut -d= -f2 || true)"
  if [ -n "${OLD_PID:-}" ]; then kill "$OLD_PID"; sleep 3; kill -9 "$OLD_PID" 2>/dev/null || true; fi
  cd "$RELEASE_DIR"
  nohup npm start > /var/log/8ball-api-oauth.log 2>&1 &
  sleep 5
fi

echo "== 7. verify"
sleep 3
echo "--- localhost status:"
curl -s -m 10 http://127.0.0.1:3000/api/auth/google/status || echo "LOCAL STATUS CHECK FAILED"
echo
echo "--- public status:"
curl -s -m 10 https://staging.8ballx.site/api/auth/google/status || echo "PUBLIC STATUS CHECK FAILED"
echo
echo "--- public homepage:"
curl -s -m 10 -o /dev/null -w "%{http_code}\n" https://staging.8ballx.site/
echo "Done. Expected public status: {\"success\":true,\"enabled\":true} once the client secret is set."
echo "If enabled is false, set GOOGLE_CLIENT_SECRET in $RELEASE_DIR/.env and restart the API."
