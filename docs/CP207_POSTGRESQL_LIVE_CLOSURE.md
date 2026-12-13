# CP207 — PostgreSQL Live Closure

The first checkpoint in this series with a **real PostgreSQL
server**. Every DB-dependent gate CP200–CP206 had to mark NOT_RUN
was executed.

## The environment, stated exactly

```
PostgreSQL 14.24 (Ubuntu 14.24-0ubuntu0.22.04.1) on x86_64
scratch database : pool_platform_cp207     NEVER pool_platform
listening on     : 127.0.0.1:5432
```

Obtained by extracting the Ubuntu `postgresql-14` and
`postgresql-client-14` packages into a user-writable prefix with
`dpkg -x` — no root, no system package installed, nothing outside
`/tmp`. A first attempt using a bundled Python distribution
(`pgserver`, PostgreSQL 16.2) reached a live server but shipped
only `plpgsql` and `vector`, so `CREATE EXTENSION pgcrypto` in
migration 000 failed.

**Migration 000 was not edited to work around that.** Changing
production schema to fit the test environment would have
invalidated the very evidence this checkpoint exists to produce.
A PostgreSQL build that actually has `pgcrypto` was obtained
instead.

---

## Evidence categories

**LIVE_PG** — executed against the real PostgreSQL above.
**LIVE_HTTP** — a real request over a real socket.
**STATIC** — source read; nothing executed.
**NOT_RUN** — still not performed.

---

## 1. Migrations — LIVE_PG

```
FIRST  run: 18 migration(s) applied   000 … 018, all ok
SECOND run: 0 migration(s) applied    all 18 skipped
schema_migrations rows: 18
tables created: 18
```

Idempotency proven by execution, not by reading the runner.
Migration 009 remains intentionally absent; the sequence is
000–008, 010–018.

## 2. Schema forensics — LIVE_PG

Read from `information_schema` and `pg_constraint`, not from the
migration files.

**No financial or secret column exists in any reconciliation
history table.** A query for `balance|amount|currency|address|
provider|credential|token|password|payload|metadata|secret`
across `reconciliation_runs`, `reconciliation_review_audit` and
`reconciliation_discrepancies` returned **nothing**.

`reconciliation_runs` — `completed_at` nullable (an incomplete run
stays incomplete), with `reconciliation_runs_completed_has_outcome`,
`reconciliation_runs_incomplete_has_no_outcome` and
`reconciliation_runs_failure_is_not_clean` all present.

`reconciliation_review_audit` — all 8 columns NOT NULL.

**Every foreign key on both reconciliation tables is `confdeltype=a`
(NO ACTION).** No CASCADE anywhere near the audit trail — deleting
a user cannot silently erase the record of what an operator did.

## 3. Append-only enforcement — LIVE_PG

Against a **non-empty** table, with the real PostgreSQL errors:

```
UPDATE   → ERROR: reconciliation_review_audit is append-only: UPDATE is refused
DELETE   → ERROR: reconciliation_review_audit is append-only: DELETE is refused
TRUNCATE → ERROR: reconciliation_review_audit is append-only: TRUNCATE is refused
row count after all three attempts: unchanged
```

**Non-vacuity matters here and nearly caught me out.** A first
attempt ran these against an empty table. `UPDATE` and `DELETE`
reported no error at all — because the triggers are `BEFORE ROW`,
and a statement matching zero rows never fires one. Only
`TRUNCATE`, a statement-level trigger, raised. An empty table
"passes" an append-only test while proving nothing.

## 4. CP189 deduplication — LIVE_PG

```
second OPEN row, same discrepancy_key
  → ERROR: duplicate key value violates unique constraint
           "idx_reconciliation_discrepancies_live"

after RESOLVED, a new incident with the same key
  → INSERTED-OK

final: OPEN x1, RESOLVED x1
```

The partial unique index `ON (discrepancy_key) WHERE status <>
'RESOLVED'` is doing exactly what CP189 specified: one live
incident per key, recurrence after resolution allowed.

## 5. Readiness: healthy → unavailable → recovered — LIVE_HTTP + LIVE_PG

The transition CP206 could not perform, observed end to end
against the real server and the real database:

```
                      /readyz                         counter
A1  DB reachable      200  {"status":"ok","database":"ok"}        0
A3  DB stopped        503  {"status":"degraded",
                            "database":"unavailable"}            +1
A6  DB restarted      200  {"status":"ok","database":"ok"}     unchanged

database_readiness_failures_total:  0 → 0 → 1 → 1
```

Verified alongside it:

- a **healthy** probe creates no false failure (`0 → 0`)
- `/healthz` stayed **200 throughout the outage** — liveness does
  not depend on the database, which is the entire reason the two
  endpoints are separate
- no stale failure state: after recovery the counter stops moving
- the counter is monotonic across the whole cycle

## 6. Full test suite — LIVE_PG

`scripts/run-tests.mjs` exceeds the command execution cap, so
every suite was run **individually**, as the brief directs.

```
suites run              159
PASS                    156
FAIL                      0
fixture-gated (exit 2)    3
assertions           11,489
assertion failures        0
```

Server suites: **88 run, 85 pass, 0 fail.** The 51 suites that
CP200–CP206 had to skip for lack of PostgreSQL now execute.

**The 3 exit-2 suites are not passes and are not failures.**
`TournamentEscrowSecurityTest`, `TournamentLifecycleTest` and
`TournamentLiveLifecycleTest` ran 388 assertions between them with
0 failures, then exited 2 because **19 individual assertions are
gated on seeded fixtures** ("needs seeded fixtures — see the
manual plan"). The assertions that ran, passed. The gated ones did
not run.

## 7. Money and physics — LIVE + STATIC

```
WITHDRAWAL_SEND_IMPLEMENTED   false
creationAllowed(production)   false
resolveProvider()             NullPayoutProvider
provider.implemented          false
isSendAvailable()             false
PAYOUT_MAX_ATTEMPTS           12
submit()                      REFUSED
```

Security scan (comments, strings **and regex literals** stripped):
outbound HTTP 0, `provider.submit` callers 0, payout credentials
0, SDK 0, network selection 0, private keys 0, API keys 0, wallet
addresses 0, `DATABASE_URL` 0.

Physics: `1/480`, `16`, `0.02`, `0.28`. Zero files changed under
`src/game3d/`.

---

## Finding — pool error logging is noisy and names the connection

**Severity: LOW. Not fixed — CP207 is verification.**

When PostgreSQL becomes unreachable, the pool error handler logs
the entire `pg` error object, including the full `Client`:

```
Unexpected PostgreSQL pool error: error: terminating connection
  due to administrator command
  ... ~110 lines per event ...
  connectionParameters: { user: 'postgres',
                          database: 'pool_platform_cp207',
                          host: '127.0.0.1', port: 5432, ... }
```

**The password is NOT leaked** — verified with a sentinel value
(`DB_PASSWORD=CP207-SENTINEL-PASSWORD-9f8d7c`, 0 occurrences in
223 lines of output). `pg` does not serialise it.

But user, database, host and port are printed, and one outage
produced ~110 log lines per event. That is worth noting because
CP199 deliberately kept exactly those fields *out* of the
readiness response — the reasoning being that a `pg` error names
hosts, databases and roles — and the pool's own error path prints
them anyway. It is also a lot of noise during precisely the
incident when logs matter most.

Recommend a bounded pool-error log line in a future checkpoint.

---

## Still NOT_RUN

| Gate | Why |
|---|---|
| Windows `npm ci` / build / suite | Requires the Windows machine |
| `npm run build` here | **ENVIRONMENT_BLOCKED** — `lightningcss` has no binding for this platform; 105 modules transform first |
| Backup / restore rehearsal / RPO / RTO | `pg_dump` and `pg_restore` are now available in this prefix, but a rehearsal is CP199/CP202 scope, not CP207's |
| Reconciliation `FINDINGS_PRESENT` / `PERSISTENCE_FAILURE` via a real run | The suites covering these pass; a full end-to-end run over manufactured discrepancy fixtures was not performed, and manufacturing them to turn a metric green would prove nothing |
| 19 fixture-gated tournament assertions | Need the seeded fixtures named in the manual plan |

CP207 changed **no project file**. All work was verification.
