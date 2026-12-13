# CP200 — Release Procedure & Deployment Reproducibility

Release engineering for `8ball-web`. Every claim was verified
against the repository; items that could not be verified in the
authoring environment are marked **UNVERIFIED** rather than
assumed.

**Money gate:** `WITHDRAWAL_SEND_IMPLEMENTED = false`,
`resolveProvider() === NullPayoutProvider`. Nothing in this
document enables withdrawals.

---

## 1. Toolchain

| | |
|---|---|
| Package manager | npm, `package-lock.json` v3, 187 packages |
| `engines` | **NOT DECLARED** — see §2 |
| `packageManager` | **NOT DECLARED** |
| Module type | ESM (`"type": "module"`) |
| Build | `npm run build` (Vite 8.2.0) |
| Migrate | `npm run migrate` (`database/migrate.js`) |
| Start | `npm start` (`server/start-production.js`) |
| Test | `node scripts/run-tests.mjs` |

### Node/npm pinning — open gap

`package.json` declares no `engines` and no `packageManager`, so
nothing prevents a deploy host from using a different Node major
than the one the build was tested on. CP200 deliberately did not
invent a range: the correct value is whichever Node the Windows
build in §3 is verified against, and that number is not yet
recorded.

**Action:** after §3 succeeds, record the exact `node --version`
and `npm --version` and pin them.

---

## 2. Dependency integrity

Audited **without** running `npm ci`. See the warning in §3.

| Check | Result |
|---|---|
| Every declared dependency present in lockfile | **yes** |
| Every lockfile entry pins a concrete version | **yes** |
| `lockfileVersion` | 3 |
| Lockfile root name matches `package.json` | yes |
| Runtime code importing a `devDependency` | **none** |

Critical libraries — exactly one copy each:

```
three 0.185.1   @dimforge/rapier3d-compat 0.20.0   express 5.2.1
socket.io 4.8.3 socket.io-client 4.8.3             pg 8.22.0
pixi.js 8.19.0  vite 8.2.0 (devDependency)         lightningcss 1.33.0 (transitive)
```

Six packages carry two versions — `accepts`, `content-type`,
`mime-db`, `mime-types`, `negotiator`, `fsevents`. All are
transitive, all are the ordinary Express-5-vs-older-middleware
split, and `fsevents` is macOS-only. **No critical runtime library
is duplicated.**

`lightningcss` is a **transitive** dependency of Vite with a
platform-specific native binding. It is the sole reason the build
fails on a machine whose `node_modules` was installed for another
platform — see §3.

**DEPENDENCY_INTEGRITY = PASS**

---

## 3. Windows build — **UNVERIFIED**

> **Do not run `npm ci` from a non-Windows shell against this
> working tree.** `node_modules` holds Windows native bindings.
> `npm ci` deletes the directory and reinstalls for the current
> platform, which breaks the Windows build this step exists to
> verify. CP200 therefore did **not** run it.

The build has never completed in the authoring environment. Every
attempt fails identically:

```
✓ 105 modules transformed.
error: [lightningcss minify] Cannot find module
       '../lightningcss.linux-x64-gnu.node'
```

That is a platform mismatch, not a code fault: 105 modules
transform first, and the missing file is a native binding for the
wrong OS.

**This is the CP200 technical gate and it must be run on Windows:**

```powershell
cd D:\Projects\8ball-web
node --version
npm --version
npm ci
npm run build
node scripts\run-tests.mjs
```

Record Node version, npm version, `npm ci` result, transformed
module count, warnings, and `dist/` contents. The existing large
Rapier chunk warning is expected and acceptable.

---

## 4. Release artifact

Required at the destination:

```
server/          application
database/        migration runner + migrations
scripts/         operator tooling
dist/            built frontend (produced by npm run build)
package.json
package-lock.json
.env.example     template only
```

Never shipped, and all `.gitignore`d:

```
.env  .env.*          secrets
node_modules/         reinstalled by npm ci
backups/  *.dump      database dumps
test-results/  playwright-report/
live-schema.txt  *.log
```

### Finding closed by CP200

`backups/` and `*.dump` were **not** ignored. CP199 added
`scripts/backup-database.mjs` whose `--out` defaults to
`./backups`, so the first backup an operator took would land in
the working tree as an untracked file and a later `git add .`
would commit it. A dump contains **every wallet balance, every
ledger row and every user record**.

Now ignored — verified by `git check-ignore` on both
`backups/*.dump` and a stray `*.dump`.

`.env` was already correctly ignored and is not tracked.

---

## 5. Environment preflight

```powershell
node scripts\preflight-production.mjs --production
```

Pure, fail-closed, **not wired into startup** — adding a hard
config gate to the boot path would make a previously-degraded
deployment refuse to start during an incident, which is when new
failure modes are least welcome. Exit code is the gate.

It prints **names and statuses only** — `SET` / `UNSET` /
`INVALID` / `DEFAULTED`. Never a value, never a prefix, never a
length.

| Class | Meaning |
|---|---|
| `REQUIRED` | unset ⇒ failure |
| `PRODUCTION-SAFETY-CRITICAL` | unset or invalid ⇒ failure |
| `OPTIONAL` | documented default applies |
| `DEVELOPMENT-ONLY` | not required off production |

Verified behaviour:

| Scenario | Result |
|---|---|
| Fully configured production | **passed** |
| Production, empty `ALLOWED_ORIGINS` | **FAILED** — "no browser can call this API" |
| `ALLOWED_ORIGINS` contains `*` | **FAILED** — `INVALID`, wildcard is discarded |
| `PAYOUT_API_KEY` present | **FAILED** — payouts are not implemented |
| `TRUST_PROXY` unset | **not** a failure — valid with no proxy |
| `NODE_ENV` unset pre-deploy | **not** a failure — `npm start` arms it |

The last two matter: an earlier draft failed both, which would
have made every honest pre-deploy run red. A check that cries wolf
gets skipped.

---

## 6. Startup and migration order

**Migrations are never run automatically.** `start-production.js`
arms `NODE_ENV=production`, verifies arming, and imports the
server. It does not migrate — with N instances, N processes would
race the same DDL, and a half-applied migration would run while
the server was already accepting traffic. `server.js` only
*reports* pending migrations.

Deployment order:

```
1. npm ci                                   dependencies
2. npm run build                            frontend artifact
3. node scripts\preflight-production.mjs --production
4. backup + verify                          §8
5. npm run migrate                          EXPLICIT, its own step
6. npm start                                arms production, listens
7. GET /healthz, GET /readyz                confirm
```

Verified: production is armed **before** the dynamic
`await import("./server.js")` — a static import would hoist and
defeat the arming. The money-database guard runs before listen.

---

## 7. Health, readiness, shutdown

| Endpoint | Auth | Meaning |
|---|---|---|
| `GET /healthz` | none | liveness. **No database access.** `503` once shutdown begins |
| `GET /readyz` | none | readiness. One `SELECT 1`. `503 degraded` when unreachable |
| `GET /api/reconciliation/status` | operator | reconciliation health, run history, alert posture |

Neither health endpoint exposes a credential, a balance, a user id
or discrepancy contents. `/readyz` deliberately says nothing about
reconciliation: a bookkeeping discrepancy is not a reason to pull
an instance out of rotation.

Shutdown ordering (verified by source offset, CP194/198):

```
mark SHUTTING_DOWN → clear timers → settlement drain (10s)
→ io.close → presence drain (5s) → WORKER drain (5s) → pgPool.end()
```

`pgPool.end()` cannot precede the worker barrier. Each drain is
bounded; a timeout is logged as a timeout, never as completion.

---

## 8. Pre-deploy / post-deploy

**PRE-DEPLOY**

- [ ] clean tree — `git status --short`
- [ ] `npm ci`
- [ ] `npm run build`
- [ ] `node scripts\preflight-production.mjs --production` → exit 0
- [ ] `node scripts\backup-database.mjs --database <db> --out <dir>`
- [ ] `node scripts\verify-database-backup.mjs --file <dump>` → passes
- [ ] pending migration list reviewed
- [ ] release artifact identified (commit SHA)

**DEPLOY**

- [ ] deploy artifact
- [ ] `npm run migrate` — explicit step
- [ ] `npm start`
- [ ] `GET /healthz` → 200
- [ ] `GET /readyz` → 200, `database: "ok"`

**POST-DEPLOY**

- [ ] logs — no `FATAL`, no `PERSISTENCE_FAILURE`
- [ ] `GET /api/reconciliation/status` as an operator
- [ ] workers: `runsStarted` advancing, no stuck incomplete run
- [ ] no unexpected payout activity — gate still `CLOSED`

---

## 9. Rollback

### Application rollback

1. Stop the process with **SIGTERM**, never `SIGKILL` — SIGTERM
   runs the drain in §7; SIGKILL cuts a settlement between its
   `UPDATE` and its `COMMIT`.
2. Restore the previous artifact.
3. `npm ci` at that commit's lockfile — dependency state must
   match the artifact.
4. Confirm configuration compatibility: a rolled-back application
   must still understand the **current** database schema.
5. `npm start`, then `/healthz` and `/readyz`.

### Database rollback — read this before acting

**Migrations are forward-only.** No reverse migration exists for
any of the 18. There is no `npm run migrate:down` and none should
be invented under time pressure.

This means a rolled-back application runs against a **forward**
schema. That is usually fine — migrations 015–018 are additive —
but it is a fact to confirm, not assume.

When the schema itself must go back, the only supported path is
**restore from a verified backup** (§8, CP199 §5), into a scratch
database first, verified, and only then promoted.

### Money-safety prohibitions — absolute

Never, during any rollback:

- edit a wallet balance by hand
- delete or edit a ledger row
- delete an escrow row
- mark a withdrawal `PAID` manually
- bypass the payout gate or reconciliation
- `TRUNCATE` the audit table (the database refuses anyway)

A rollback that edits money is no longer a rollback; it is an
unreviewed accounting change with no audit trail. Preserve
evidence, run reconciliation, and use the reviewed operator
workflow.

**ROLLBACK**

- [ ] SIGTERM, drain completes
- [ ] previous artifact restored
- [ ] `npm ci` at that lockfile
- [ ] DB restored **only** if required and authorized
- [ ] `/readyz` → 200
- [ ] reconciliation status reviewed

---

## 10. CORS / proxy / HTTPS

Unchanged by CP200; documented in full in
`docs/CP199_OPERATIONS_RUNBOOK.md` §2–3 and re-verified here.

- `ALLOWED_ORIGINS` — comma-separated exact origins; `*` is
  **discarded**; empty ⇒ empty allowlist.
- **Production drops loopback and LAN entirely.** Only named
  origins pass.
- `TRUST_PROXY` — `1` / `true` / `loopback` enable; unset /
  `false` / `0` disable. Enable **only** behind a real proxy.
- **HTTPS is proxy-terminated.** The app does not originate TLS
  and does not redirect. Secure cookies depend on the proxy
  setting `X-Forwarded-Proto`, which requires `TRUST_PROXY`.

---

## 11. Verified state at CP200

```
WITHDRAWAL_SEND_IMPLEMENTED            false
creationAllowed(production)            false
resolveProvider()===NullPayoutProvider true
NullPayoutProvider.implemented         false
isSendAvailable()                      false
PAYOUT_MAX_ATTEMPTS                    12
provider.submit executable callers     0
outbound payout HTTP                   0
payout credentials                     0
generic admin routes                   0
physics files changed                  0
```
