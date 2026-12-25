# Launch ops runbook — security, monitoring, backup (Step407)

Operator copy. No secret values live in this file, ever — names only.
Money stays OFF until Sir's separate NOWPayments decision; nothing
here enables deposits/payouts.

## 1. Monitoring / alerts (wire before launch day)

- **Liveness/readiness:** external uptime checker (Sir picks the
  service) polling `GET /healthz` (process) and `GET /readyz`
  (process + DB) every 1 min, alert on 2 consecutive failures.
  Prefer checking `127.0.0.1:3000` from a VM cron plus one
  external check of the public URL — public-only can be fooled
  by a cached edge; local-only misses DNS/TLS/nginx death.
- **Error alerts:** set `ALERT_WEBHOOK_URL` (https) in the VM env
  to Sir's channel relay. The app POSTs one JSON payload per
  HTTP 5xx and per crash (`server/operations/errorHook.js`),
  and always logs `[alert] {...}` to the journal. Unset = log
  only, so verify the webhook with a deliberate test 5xx in
  staging before launch. Payload carries no tokens/bodies.
- **Disk:** Step400 retention (3 releases / 3 tarballs / 5 deploy
  logs) runs after every healthy deploy. Add a daily check:
  `df -h /var/www/8ball-web` — alert above 80%. Install the
  journal cap + logrotate from `deploy/logrotate-8ball.conf.example`.
- **Watch on launch day:** `journalctl -u 8ball-staging -f`,
  grep `[alert]`, `[ratelimit]`, `[crash]`. A ratelimit spike is
  either an attack or a client bug — check which before raising
  `API_RATE_LIMIT_MAX`.

## 2. Backup / restore drill

- Daily backup (cron on VM, operator-owned):
  `node scripts/backup-database.mjs --database <prod_db> --out /secure/backups`
  Keep dumps OFF the app disk if possible (second volume/object
  storage); Step400 retention only prunes `backups/` deploy
  artefacts, it is not the DB backup policy.
- Weekly drill, dry-run first (touches nothing):
  `bash deploy/backup-restore-drill.sh --database <prod_db> --backups /secure/backups`
  then `--apply` restores into `<prod_db>_drill` and verifies.
  It can never target the configured database. Record date +
  result; drop the drill DB by hand afterwards.
- A dump older than 26h prints STALE in the drill — treat as P1.

## 3. Secret rotation

Generate: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`
Edit the VM env file only (`/etc/8ball/staging.env` / release
`.env`, mode 600), restart the unit, verify `/readyz` + login.
Never paste a value into chat, git, or a ticket.

| Secret | Rotate when | Effect of rotation |
|---|---|---|
| `ACCESS_TOKEN_SECRET` | suspected leak, staff change | All access tokens die (≤15 min anyway); players refresh silently. Safe anytime. |
| `REFRESH_TOKEN_SECRET` | suspected leak | **Every session logs out** (365-day persistent login ends). Announce first; emergency only. |
| `DB_PASSWORD` | leak, staff change | Change in Postgres + env together, restart; brief downtime. |
| `GOOGLE_CLIENT_SECRET` / `FACEBOOK_APP_SECRET` | leak, provider prompt | OAuth sign-in breaks until env updated + restart. Rotate in provider console first. |
| `SMTP_PASS` | leak | Password-reset/verify mail fails until updated. Test a reset mail after. |
| `NOWPAYMENTS_API_KEY` / `NOWPAYMENTS_IPN_SECRET` / `PAYMENT_WEBHOOK_SECRET` | leak, before money ON | Webhooks fail verification until both sides match. Money is OFF now — rotate fresh at money-ON, never reuse staging values in production. |
| `ALERT_WEBHOOK_URL` | channel change | Alerts go log-only until updated. |

Production must get FRESH values for every row — staging secrets
never carry into a real-money launch.

## 4. Dependency audit

- `npm audit` before every release; fix high/critical before
  deploy, or record Sir's accepted risk with a date.
  (Step407 local run: offline audit reported 0 vulnerabilities
  across 220 deps; the online audit endpoint was blocked in the
  build sandbox, so re-run online on the VM/CI at launch.)
- `npm ci` only (lockfile), never `npm install` on the VM.

## 5. Launch-day ops checks (in order)

1. `df -h` < 80%; Step400 cleanup dry-run plan sane.
2. Backup taken + drill `--apply` passed within 7 days.
3. `/healthz` + `/readyz` 200 from outside; uptime checker armed.
4. `ALERT_WEBHOOK_URL` test alert received by Sir.
5. Journal cap + logrotate installed (`logrotate --debug` clean).
6. nginx config live has the Step407 CSP block (check response
   headers of `/` — CSP present, game still loads, wasm runs).
7. Fresh production secrets (table above); `.env` mode 600.
8. `npm audit` online clean or risk accepted in writing.
9. Money OFF verified (both allowlists empty) unless Sir's
   separate money-ON decision says otherwise.
10. Rollback known: previous release dir + `current` symlink
    flip + restart; predeploy tarball present.
