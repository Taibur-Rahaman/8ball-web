# CP676 - Existing Google Cloud staging status

**Classification: PARTIAL. Local repository and package analysis COMPLETE. Google Cloud state and VM state NOT VERIFIED (gcloud is not installed or authenticated on this machine).**

Read-only checkpoint. Nothing was created, changed, started, restarted, migrated or deleted. No cloud call was made, no SSH connection was attempted, no database was contacted, no `.env` was read, and no secret value appears here.

Facts about the cloud side come only from your CP676 prompt and are marked **STATED**. Nothing in Phases 2 and 3 could be confirmed by this checkpoint.

| Item | Source |
|---|---|
| Project `ball-pool-staging-514411`, VM `pool-staging-vm`, zone `asia-southeast1-b`, database `pool_staging`, release `/var/www/releases/8ball-web-staging-001` | **STATED** by the owner (not verified) |

Labels: **FACT** (checked locally in this checkpoint), **STATED** (from the prompt, unverified), **UNKNOWN**, **UNVERIFIED**, **INFERENCE**.

---

## 1. Why Phases 2 and 3 are blocked

- `gcloud` is not on PATH and is not in the usual install locations (`%LOCALAPPDATA%\Google\Cloud SDK`, both Program Files paths, `%USERPROFILE%\google-cloud-sdk`). There is no `%APPDATA%\gcloud` configuration directory, so there is no existing CLI context to use (FACT).
- Windows OpenSSH (`ssh.exe`, `scp.exe`) exists, but IAP SSH to the VM is normally brokered by `gcloud compute ssh --tunnel-through-iap`; direct SSH would require connection details and keys that were not provided, and was not attempted.
- No file in the repository or the two package folders mentions the project, the VM or the release path (text search of `.md`, `.txt`, `.ps1`, `.log`, `.json`, `.mjs`, `.sh`), so there is no local record of prior staging steps.
- I did not install the Google Cloud CLI, because installing software on your machine was outside this read-only checkpoint. Section 7 gives the commands for you to run.

Consequently these are **UNKNOWN**: active project, VM existence/status/machine type, disk space, firewall and network, whether Cloud SQL exists, whether PostgreSQL and Nginx are running, Node/npm versions on the VM, release directory contents and permissions, whether the app is running, whether port 3000 is listening, whether `pool_staging` has tables, which migrations were applied.

---

## 2. What already exists

### 2.1 STATED (unverified)
A Google Cloud project, a VM, a database named `pool_staging`, and a release directory that holds the uploaded runtime package.

### 2.2 FACT: local artifacts (in `D:\Projects`)
| Artifact | Detail |
|---|---|
| `8ball-runtime-package-staging.zip` | 2,840,672 bytes, modified 12-Nov-2026 06:45, SHA-256 `ACF7DE1C53A922E8D9FB527CE54F2EB810F1C4EFECDBDBFE85FAE96A3E06721F`, 302 files |
| `8ball-runtime-package\` | Extracted-style tree with `node_modules` (6,863 files), `package-lock.json` modified 12-Nov-2026 06:43 |
| `8ball-staging-package\` | Older tree (9-Nov-2026) including `e2e`, `docs`, `scripts`, `tools`; **not compared** in this checkpoint |
| `8ball-web\` | Current repository |

Which of these was uploaded to `/var/www/releases/8ball-web-staging-001` is **UNKNOWN**; the zip is the most likely candidate (INFERENCE from its name and date). The repository contains **no script that generates the runtime package** (UNVERIFIED how it was produced).

### 2.3 FACT: runtime zip contents
`server` 139 files, `src` 100, `database` 39 (migrations `000`-`033`, `migrate.js`, `inspect.js`, seed/fund scripts, schema files), `dist` 14 (a built frontend), `public` 2, `deploy` 1 (`nginx.conf.example`), `shared` 1, plus `package.json`, `package-lock.json`, `index.html`, `vite.config.js`, `.env.example`, `DEPLOYMENT.md`.
- **No `.env`, no `node_modules`, no secrets** are in the zip (checked by entry name).
- **No `server/tests`, `scripts/`, `tools/`, `docs/`, `e2e/`.**
- **All 296 file entries use Windows backslash separators** (`server\config\...`). Extracting such a zip with a Linux `unzip` can create files whose names literally contain backslashes instead of directories. How the package was extracted on the VM is **UNVERIFIED**; this is a high-priority thing to check (section 7).

---

## 3. What is running

**UNKNOWN.** Nothing could be inspected. In particular: whether the app process exists, how it is supervised (the repository contains no systemd unit, PM2 config or Dockerfile), whether Nginx or PostgreSQL run, and whether port 3000 listens.

---

## 4. What is not configured (known gaps from the repository)

| Area | Gap | Basis |
|---|---|---|
| Process supervision | Nothing in the repository defines how `npm start` is run and restarted (systemd/PM2) | FACT |
| Nginx | `deploy/nginx.conf.example` assumes `example.com`, Let's Encrypt certificate paths and `root /var/www/8ball/dist`; staging needs the real server name, certificate (or an HTTP-only staging variant) and the `root` pointed at the release's `dist/` | FACT |
| Environment | `ACCESS_TOKEN_SECRET` and `REFRESH_TOKEN_SECRET` are required (boot fails without them); `ALLOWED_ORIGINS` must list the staging origin or every browser request fails safe (empty list in production); `TRUST_PROXY` must match the proxy hop count; `COOKIE_SECURE` default is true in production, so an HTTP-only staging box needs the documented override | FACT |
| Preflight | `scripts/preflight-production.mjs` is **not in the package**, so the documented pre-deploy check cannot run on the VM as packaged | FACT |
| Migrations | Package contains `000`-`033` only; repository has `034` and `035` (deposit incident tables) | FACT |
| Backups | `scripts/backup-database.mjs` and `restore-database.mjs` are not in the package; backup scheduling on the VM is UNKNOWN | FACT / UNKNOWN |
| Cloud SQL | Existence UNKNOWN; your prompt names a VM-hosted `pool_staging`, so Cloud SQL may not be in use | UNKNOWN |

---

## 5. Differences between the local repository and the uploaded package

Method: SHA-256 of each file in `8ball-runtime-package-staging.zip` compared with the same path in `D:\Projects\8ball-web` (working tree, uncommitted changes included). Whether the VM matches the zip is **UNKNOWN**.

- **299 of 302 files are byte-identical** to the repository working tree. No file exists only in the zip.
- **3 files differ:**
  1. `server/routes/payments.routes.js`: working tree changed 13-Nov-2026 23:43, after the package (12-Nov). About 48 changed lines in a line-ending-normalized diff; the changes visible in the diff concern comments and signature-verification handling. Behaviour was not analyzed here.
  2. `server/reconciliation/DepositReconciliation.js`: changed 14-Nov-2026 by the CP656 bounded-detector work. The deposit incident code is **not wired** to any route, scheduler or alert.
  3. `package-lock.json`: package version is newer than the repository's (repository lock dated 30-Sep-2026). Same 187 packages; **4 packages differ in version** (`body-parser`, nested `content-type`, `proxy-addr`, `qs`); `package.json` is identical. The repository lock lags the package lock.
- **5 runtime-relevant repository files are absent from the zip:** `server/reconciliation/DepositIncidentContract.js`, `DepositIncidentStore.js`, `DepositIncidentSweep.js`, and migrations `034_deposit_incidents.sql` and `035_deposit_incident_user_fk_relax.sql`. They are unwired incident-store code and its schema.
- **Not in the package but present in the repository:** `server/tests`, `scripts/` (including preflight, backup, restore, test runner), `tools/`, `docs/`, `e2e/`. Tests are not needed at runtime; `scripts/preflight-production.mjs` is useful on the host.
- **`dist/`:** the zip's 14 files match the current repository `dist/` by file name; contents were not hashed against a fresh build (a build was not run).
- **Environment names:** `.env.example` is identical in the zip and the repository, so the documented variable set is the same.
- **Dependencies:** `package.json` identical (express 5, socket.io 4, pg 8, jsonwebtoken, bcryptjs, three, pixi, rapier). `engines` is not pinned; the local machine runs Node 24.18.0; the VM's Node version is UNKNOWN.

Conclusion for the package: it is functionally the current application minus the unwired deposit-incident code, minus the CP656-era reconciliation edit, with a different `payments.routes.js`. The reconciliation edit and incident files are not needed for a staging launch of the existing application (INFERENCE: not wired; not exhaustively traced).

---

## 6. Exact blockers before staging launch

1. **No verified cloud/VM state.** Install and authenticate the Google Cloud CLI, then run the read-only checks (section 7).
2. **Confirm the extracted release is intact** (no backslash-named files; correct tree) and permissions are right (readable by the service user, `.env` not world-readable).
3. **Decide and verify the `payments.routes.js` version to deploy** (package version vs working tree), because the difference touches payment-event handling. The deposit rail and withdrawals are disabled by code constants; staging must keep them off and must hold no real provider keys.
4. **Provide a process supervisor and start command:** `npm start` (never `npm run server`, which is the development entry and exposes development money endpoints). Set a systemd `TimeoutStopSec` above `SHUTDOWN_DRAIN_MS` (documented default 10 s). Unlike Cloud Run's fixed ~10 s window, a VM lets you choose this.
5. **Network exposure:** production binds all interfaces on port 3000 by design (it sits behind a proxy). Port 3000 must not be reachable from the internet; only 80/443 (and IAP SSH) should be open. The firewall state is UNKNOWN.
6. **Nginx:** adapt the example (`server_name`, certificates or an HTTP-only variant, `root` to the release `dist/`). Keep the four required settings: `X-Forwarded-Proto`, `X-Forwarded-For`, WebSocket `Upgrade`/`Connection` on `/socket.io/`, and a long `proxy_read_timeout` there. The example already includes them.
7. **Environment file** (values never in chat): secrets, `DB_*`, `ALLOWED_ORIGINS`, `TRUST_PROXY=1`, `COOKIE_SECURE` matching the TLS choice, `SHUTDOWN_DRAIN_MS`. No `DEV_FUNDING*`, no provider production keys.
8. **Database:** confirm `pool_staging` exists, who owns it, the migration state, and that a backup exists before any migration. Run migrations as a separate explicit step (`DEPLOYMENT.md`); the package applies `000`-`033` only. Do not run `034`/`035` unless the incident code is also deployed.
9. **HTTPS and same-site:** the app uses `SameSite=Strict` cookies and expects a single origin. Without a domain and TLS, use the documented `COOKIE_SECURE` override and accept that staging is not production-like for cookies.
10. **Backups and rollback:** no backup scheduling is verified; keep the previous release directory and a database backup before the first migration.
11. **Single instance:** the app keeps match state in memory (CP675); the VM must run exactly one instance.

---

## 7. Safest next commands (NOT executed)

Run these yourself. They are read-only. Replace nothing secret into chat; do not paste output that contains secrets.

**A. Local: install the CLI and authenticate (your action).** After installation, in a new terminal:

```powershell
gcloud --version
gcloud auth login
gcloud config list --format="value(core.account,core.project)"
```

**B. Project, VM, disk, firewall, Cloud SQL (read-only, explicit project so no config is changed):**

```powershell
$P = "ball-pool-staging-514411"; $Z = "asia-southeast1-b"
gcloud projects describe $P --format="value(projectId,lifecycleState)"
gcloud compute instances describe pool-staging-vm --project $P --zone $Z --format="table(name,status,machineType.basename(),networkInterfaces[0].networkIP,networkInterfaces[0].accessConfigs[0].natIP,disks[0].diskSizeGb,tags.items.list())"
gcloud compute firewall-rules list --project $P --format="table(name,direction,disabled,sourceRanges.list(),allowed[].map().firewall_rule().list(),targetTags.list())"
gcloud sql instances list --project $P
```

**C. VM inspection through IAP (read-only; no restart, no migration).** One command per `gcloud compute ssh ... --command`:

```powershell
$S = @("compute","ssh","pool-staging-vm","--project",$P,"--zone",$Z,"--tunnel-through-iap","--command")
gcloud @S "node -v; npm -v; systemctl is-active postgresql nginx; df -h /"
gcloud @S "ls -la /var/www/releases/; ls -la /var/www/releases/8ball-web-staging-001 | head -40"
gcloud @S "find /var/www/releases/8ball-web-staging-001 -maxdepth 2 -name '*\\\\*' | head"
gcloud @S "stat -c '%U:%G %a %n' /var/www/releases/8ball-web-staging-001 /var/www/releases/8ball-web-staging-001/server /var/www/releases/8ball-web-staging-001/dist"
gcloud @S "ss -ltnp 2>/dev/null | grep -E ':(80|443|3000|5432)\\b'; pgrep -af node | cut -c1-120"
gcloud @S "systemctl list-units --type=service --no-pager | grep -i -E 'ball|pool|node|pm2'"
```

Do **not** run `cat`/`systemctl cat` on an environment file or on a unit that may embed secrets. Listing a file with `ls -l` is fine.

**D. Database state (read-only SQL, run on the VM as the postgres user):**

```powershell
gcloud @S "sudo -u postgres psql -d pool_staging -Atc \"SELECT count(*) FROM information_schema.tables WHERE table_schema='public'\""
gcloud @S "sudo -u postgres psql -d pool_staging -Atc \"SELECT name FROM schema_migrations ORDER BY name\""
```

If `schema_migrations` does not exist, no migration has been applied. Do not run `npm run migrate` yet.

**E. Local comparison to repeat after any package rebuild (already done once in this checkpoint):** compare SHA-256 of the zip entries to the working tree; once SSH works, also compare the VM's files with the zip (for example `sha256sum` of selected files on the VM against the zip's file hashes; the hash list from this checkpoint is in the user temp folder as `cp676-zip-hashes.json` and can be regenerated from the zip).

**F. After A-D, bring the answers back** (not secrets). The next checkpoint can then decide package rebuild, `payments.routes.js` version, migration plan and the Nginx/systemd configuration.

---

## 8. Relation to CP675

CP675 assumed Cloud Run. Your existing staging is a **VM with local PostgreSQL and Nginx**, which removes two CP675 concerns on this path: the fixed ~10 s Cloud Run shutdown window and Cloud Run request-timeout WebSocket limits. The single-instance, in-memory-state constraint, the same-origin cookie requirement, and the CP670 deployment questionnaire (pooler, instances, cadence, connection budget) still apply.

## 9. Safety statement

Read-only: no cloud resources created or changed, no VM or database contact, no migrations or schema changes, no application start/restart, no payment, wallet, deposit or withdrawal activity, no MCP activation, no `.env` read, no secret output, no Git changes (nothing staged or committed). Temporary comparison files were written only to the user temp folder (`cp676-zip-hashes.json`, `cp676-cmp.json`), outside the repository. This document is the only repository file created.
