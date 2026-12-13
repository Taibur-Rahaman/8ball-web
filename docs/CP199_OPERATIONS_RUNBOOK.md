# CP199 — Operations Runbook

Operational procedures for `8ball-web`. Written from what the
repository actually does; every claim below was verified against
source or a live PostgreSQL during CP199.

**This document describes technical operations only. It makes no
legal, licensing or compliance determination.**

---

## 0. Standing state

| | |
|---|---|
| Production money gate | `WITHDRAWAL_SEND_IMPLEMENTED = false` — **CLOSED** |
| Payout provider | `NullPayoutProvider` — none selected |
| Outbound payout HTTP | 0 call sites |
| External alert transport | `NOT_CONFIGURED` / `NOT_IMPLEMENTED` |
| Latest migration | `018_reconciliation_review_audit.sql` |

Real-money withdrawals are **not** enabled. Nothing in this runbook
enables them.

---

## 1. Environment variables

`REQUIRED` — the process will not work correctly without it.
`OPTIONAL` — has a defined default.
`PRODUCTION ONLY` — only meaningful when `NODE_ENV=production`.

| Variable | Class | Behaviour |
|---|---|---|
| `DB_HOST` | REQUIRED | default `localhost` |
| `DB_PORT` | REQUIRED | default `5432` |
| `DB_NAME` | REQUIRED | the database this deployment serves. Also the **restore guard target** — see §5 |
| `DB_USER` | REQUIRED | — |
| `DB_PASSWORD` | REQUIRED | never logged, never passed in argv |
| `DB_SSL` | OPTIONAL | `require` or `true` → `{ rejectUnauthorized: true }`. Anything else / unset → no TLS |
| `NODE_ENV` | REQUIRED | `production` arms the production posture |
| `ALLOWED_ORIGINS` | PRODUCTION ONLY | see §2 |
| `TRUST_PROXY` | OPTIONAL | see §3 |
| `SHUTDOWN_DRAIN_MS` | OPTIONAL | default `10000` |
| `PORT` | OPTIONAL | default `3000` |
| `JWT_SECRET` | REQUIRED | never logged |
| `PAYMENT_WEBHOOK_SECRET` | REQUIRED for deposits | inbound signature verification only |
| `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL_DAYS`, `BCRYPT_ROUNDS` | OPTIONAL | — |
| `CONFIRM_PRODUCTION_RESTORE` | OPERATOR | must equal `YES` to restore over `DB_NAME`. See §5 |

There is **no** payout-provider credential variable, and none should
be added without a reviewed checkpoint.

---

## 2. CORS — `ALLOWED_ORIGINS`

**Closes the CP198 documentation gap.** Behaviour verified directly
against `server/config/deployment.js`.

- Comma-separated list of exact origins.
- `*` is **discarded** — alone or mixed with real origins. The socket
  handshake carries a bearer token and runs with `credentials: true`,
  where a wildcard is both unsafe and rejected by browsers.
- Empty or unset → **empty allowlist**.

| `NODE_ENV` | Effective allowlist |
|---|---|
| not production | `ALLOWED_ORIGINS` **+** loopback dev origins **+** RFC1918 LAN on Vite ports |
| `production` | **only** `ALLOWED_ORIGINS`. Loopback and LAN are dropped entirely |

Measured, production, `ALLOWED_ORIGINS` unset:

```
http://localhost:5173       false
http://192.168.0.186:5173   false
https://evil.com            false
```

With `ALLOWED_ORIGINS=https://play.example.com`, only that origin
passes. `isMisconfiguredForProduction()` returns `true` when
production has an empty allowlist, and the server logs a warning at
boot.

**A request with no `Origin` header is allowed.** That is same-origin
and non-browser traffic, which carries no CORS decision. Authentication
still applies.

---

## 3. `TRUST_PROXY`

| Value | `app.set("trust proxy", …)` | Configured? |
|---|---|---|
| unset / empty / `false` / `0` | `false` | no |
| `1` | `1` | yes |
| `true` | `true` | yes |
| `loopback` | `"loopback"` | yes |

Set this **only** when a reverse proxy is genuinely in front of the
app. With it enabled and no proxy, a client can spoof
`X-Forwarded-For` and defeat per-IP rate limiting.

**HTTPS:** TLS is terminated at the proxy. The application does not
originate TLS and does not redirect HTTP→HTTPS itself. Secure-cookie
behaviour depends on the proxy setting `X-Forwarded-Proto` correctly,
which requires `TRUST_PROXY`.

---

## 4. Backup

`pg_dump` custom format (`-Fc`): compressed, consumed directly by
`pg_restore`, supports selective restore.

```bash
node scripts/backup-database.mjs --database pool_platform --out /secure/backups
node scripts/verify-database-backup.mjs --file /secure/backups/pool_platform-<stamp>.dump
```

Properties (all verified):

- `--database` is **required** — no default, no fallback to `DB_NAME`
- database name must be a plain PostgreSQL identifier
- filename is UTC-timestamped; an existing file is **never** overwritten
- `PGPASSWORD` is passed through the **child environment**, never argv
- no `DATABASE_URL` is assembled anywhere
- fails closed when `DB_PASSWORD` is unset
- `--dry-run` prints the plan and writes nothing
- **nothing imports it** — it cannot run at server startup

**Retention and encryption are NOT implemented.** Storage location,
retention period, off-host copying and at-rest encryption are
deployment decisions this repository does not make.

---

## 5. Restore — the dangerous one

```bash
# safe: into a scratch database
node scripts/restore-database.mjs --create \
  --database restore_rehearsal \
  --file /secure/backups/pool_platform-<stamp>.dump

node scripts/verify-database-backup.mjs --database restore_rehearsal
```

Restoring over the configured database (`DB_NAME`) is **refused**
unless:

```bash
CONFIRM_PRODUCTION_RESTORE=YES node scripts/restore-database.mjs \
  --database pool_platform --file <dump>
```

A spelled-out environment variable, not a `--force` flag: a flag is
one tab-completion away from a disaster.

Measured refusals:

```
no args                      REFUSED  explicit identifier required
no --file                    REFUSED
missing file                 REFUSED
DB_NAME target, no confirm   REFUSED  names the database, explains the risk
DB_NAME target, confirm=NO   REFUSED
"x; DROP DATABASE …"         REFUSED  not an identifier
```

---

## 6. Restore rehearsal

**Status: NOT REHEARSED end-to-end.**

CP199 verified the `--database` verification path against a live
PostgreSQL 18.4 (18 migrations, 18 tables, 0 required tables missing,
3 append-only triggers present) and verified every refusal branch of
both scripts. It did **not** execute a real `pg_dump` → `pg_restore`
cycle, because the sandbox PostgreSQL build ships only
`initdb`/`pg_ctl`/`postgres` — no client binaries.

**A rehearsal on a host with `pg_dump`/`pg_restore` installed remains
an open operational task.** Procedure:

1. `node scripts/backup-database.mjs --database pool_platform --out ./backups`
2. `node scripts/verify-database-backup.mjs --file ./backups/<dump>`
3. `node scripts/restore-database.mjs --create --database restore_rehearsal --file ./backups/<dump>`
4. `node scripts/verify-database-backup.mjs --database restore_rehearsal`
5. Confirm: 18 migrations, 0 required tables missing, 3 audit triggers
6. `dropdb restore_rehearsal`

---

## 7. RPO / RTO

These are **proposed engineering targets**, not measured facts and
not an SLA.

| | Target | Measured |
|---|---|---|
| **RPO** — max acceptable data loss | 24 h with daily backup; ≤ 15 min needs WAL archiving / PITR, which is **not configured** | **NOT MEASURED** |
| **RTO** — max acceptable restore time | 1 h from a verified dump on prepared hardware | **NOT MEASURED** |

Neither has been exercised. Both become measurable only after §6 is
performed on real hardware with a production-sized dataset.

---

## 8. Disaster recovery

### Database failure

1. `/readyz` returns `503 degraded`; `/healthz` stays `200`.
2. Stop unsafe writes — SIGTERM the app if corruption is suspected.
3. Identify the last **verified** backup (§4 verification, not merely
   the newest file).
4. Restore into an **isolated** database (§5) — never over `DB_NAME` first.
5. `node scripts/verify-database-backup.mjs --database <scratch>`.
6. Check ledger and reconciliation tables are present and readable.
7. Promote only after checks pass.
8. After promotion run a reconciliation sweep and review §9 D.

### Application failure

1. Restart. Startup always runs one reconciliation sweep.
2. Inspect logs for `[reconciliation]`, `[shutdown]`, `[abandon]`.
3. `GET /readyz` → database reachable.
4. `GET /api/reconciliation/status` (operator) → run history and
   incomplete runs.

### Server loss

1. Provision replacement, `npm ci`.
2. Restore secrets from your secret store — **never from the repository**.
3. Restore the database (§5) and verify (§4).
4. `npm run migrate` — expect `0 migration(s) applied`.
5. `npm start`; confirm `/healthz`, `/readyz`.
6. Re-provision operators (§10) — authority is durable, so this is
   only needed if the database itself was rebuilt empty.

### Post-restore checks

- Reconciliation sweep completes with outcome `CLEAN` or
  `FINDINGS_PRESENT` — **never** silently `CLEAN` after a
  persistence failure.
- No unexpected unresolved discrepancies.
- No run stuck with `completed_at IS NULL`.
- No duplicate settlement (each match settles once).

---

## 9. Incident procedures

### A. Database down
`/readyz` 503, `/healthz` 200. Workers refuse to start new sweeps;
in-flight work drains before the pool closes. Restore connectivity;
no application action required to resume.

### B. Reconciliation persistence failure
Log: `[reconciliation] … PERSISTENCE_FAILURE — findings were
DETECTED but are NOT durable`. Findings were **found** but not
stored. Fix the database; the next sweep re-detects them — the
deterministic discrepancy key makes that safe. **Do not** treat the
absence of stored rows as absence of findings.

### C. Reconciliation discrepancy
`GET /api/reconciliation/discrepancies?status=OPEN`. Investigate
against `wallets` / `wallet_transactions`, which remain the only
record of money. Acknowledge, then resolve, through the operator
endpoints. Every transition writes an append-only audit row
atomically with the status change.

### D. Stranded match
The abandonment sweep discovers these via `match_players.left_at`.
If a shutdown lost presence writes, the log says so explicitly.
Escrows stay `LOCKED` until recovered.

### E. Withdrawal `REVIEW_REQUIRED`
The payout outcome could not be determined. Funds stay locked
**deliberately** — releasing them when a payout may already have
landed pays twice. Resolution requires `WITHDRAWAL_REVIEW_OPERATOR`,
which is **granted to nobody** and is not grantable without a
reviewed code change.

### F. Server crash
Restart. In-flight transactions were rolled back by PostgreSQL. An
interrupted reconciliation run remains `completed_at IS NULL` —
visibly incomplete, never `CLEAN`.

### G. Shutdown drain timeout
Log: `[shutdown] N application worker(s) still running after 5000ms`.
The pool closed with work in flight; their statements were
terminated. Any interrupted run stays INCOMPLETE. Investigate why a
sweep exceeded 5 s.

### H. Backup failure
`pg_dump` non-zero exit. **Never** treat a partial file as a backup —
verify (§4) before relying on any dump.

### I. Restore failure
`pg_restore --exit-on-error` stops at the first error. The target
scratch database is now untrustworthy: drop it and start again from
a different backup.

### J. Suspected money-conservation error

**DO NOT:**
- manually edit wallet balances
- manually edit ledger rows
- manually mark a withdrawal `PAID`
- bypass the payout gate

**DO:**
1. Stop unsafe operations if necessary.
2. Preserve evidence — do not delete discrepancies or audit rows
   (the audit table refuses `UPDATE`/`DELETE`/`TRUNCATE` anyway).
3. Read reconciliation output for the affected wallet.
4. Identify the specific operation and its ledger rows.
5. Use the reviewed operator workflow.
6. Escalate.

---

## 10. Operator provisioning

Authority is durable and granted **out of band** — there is
deliberately no HTTP endpoint that mints privilege.

```bash
node scripts/grant-operator-authority.mjs \
  --user <uuid> --authority RECONCILIATION_OPERATOR
```

Migration 015 inserts nothing: a fresh deployment has **zero**
operators, and the reconciliation review surface answers `403` to
everyone until a grant is made. Revocation takes effect on the next
request — there is no cache and no token to expire.

`RECONCILIATION_OPERATOR` does **not** imply
`WITHDRAWAL_REVIEW_OPERATOR`.

---

## 11. Health and status endpoints

| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /healthz` | none | liveness. Touches no database. `503` once shutdown begins |
| `GET /readyz` | none | readiness. One `SELECT 1`. `503 degraded` if unreachable |
| `GET /api/reconciliation/status` | operator | reconciliation health, durable run history, alert posture |

**`/readyz` deliberately says nothing about reconciliation.** A
bookkeeping discrepancy is not a reason to pull an instance out of
rotation; doing so would turn an accounting incident into an outage.

---

## 12. Shutdown sequence

1. mark `SHUTTING_DOWN` (idempotent, one-way)
2. clear reaper / abandonment timers
3. `server.close()` + drain settlements (`SHUTDOWN_DRAIN_MS`, 10 s)
4. disconnect sockets, `io.close()`
5. drain presence writes (5 s)
6. **drain application workers (5 s)**
7. `pgPool.end()`

Invariant: **no application work may require the database after the
pool closes.** Each drain is bounded; a timeout is logged as a
timeout and never as completion.

The barrier is **process-local**. It makes no claim about other
instances; the database remains the authority for concurrent work.

---

## 13. Monitoring — current state

**Implemented:** structured `[subsystem]` console logging (154 sites),
`/healthz`, `/readyz`, authenticated reconciliation status with
durable run history.

**Not implemented:** metrics endpoint, metrics library, external alert
transport, uptime/latency instrumentation, crash-handler logging.

Any metrics layer added later must keep labels **bounded**: no wallet
id, discrepancy id, user id, address, balance or provider value as a
label. The existing operational state model (CP191/192) is the source
of truth — do not build a second one.

### On crash handlers

There are no `uncaughtException` / `unhandledRejection` handlers, and
CP199 deliberately did **not** add them. Node already fails fast on
both; a handler that logged and continued would leave a money process
running in an unknown state — strictly worse. A handler that logs
**and then exits** would add diagnostic value without changing the
outcome, but it alters crash semantics and deserves its own review.

---

## 14. Database operational settings

| Setting | Status |
|---|---|
| Pool max connections | `NOT CONFIGURED` — `pg` default (10) |
| Connection timeout | `NOT CONFIGURED` |
| Idle timeout | `NOT CONFIGURED` |
| Statement/query timeout | `NOT CONFIGURED` |
| TLS | `CONFIGURED` via `DB_SSL` |
| Graceful pool shutdown | `CONFIGURED` — §12 |
| Migration locking | `NOT CONFIGURED` — migrations run as a deploy step, never at boot |
| Backup consistency | `pg_dump` is transactionally consistent |
| Long-running query visibility | `NOT CONFIGURED` |

These are reported as found. CP199 tuned nothing without evidence.
