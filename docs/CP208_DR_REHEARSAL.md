# CP208 — Backup, Verified Restore, Measured RTO

The first **completed disaster-recovery rehearsal** in this
project. Backup → destroy → restore → verify → application, with
every number measured rather than targeted.

```
PostgreSQL server : 14.24 (Ubuntu 14.24-0ubuntu0.22.04.1)
pg_dump/pg_restore/psql : 14.24, /tmp/pg14/usr/lib/postgresql/14/bin
scratch database  : pool_platform_cp208
pool_platform     : DOES NOT EXIST on this server
```

That last line is the strongest isolation evidence available: the
production database name was never created here, so nothing in
this rehearsal could have touched it.

---

## 1. Backup — measured

```
BACKUP_DURATION_MS   358
dump_size_bytes      74,574
filename             pool_platform_cp208-2026-09-17T08-02-21-344Z.dump
format               custom (PGDMP)
source DB after      still reachable
```

Filename is UTC-stamped to the millisecond. `--database` is
required, the identifier is validated, `PGPASSWORD` goes through
the child environment and never argv.

### A correction to my own test

I first claimed to have tested the never-overwrite guard by
running the backup twice. That proved nothing: the millisecond
timestamp gives the second run a **different filename**, so no
collision occurs. Two distinct dumps were created, not an
overwrite.

The `existsSync` guard is real but fires only on an exact path
collision, which the timestamp makes vanishingly unlikely. It is
defence in depth, not the primary protection — the primary
protection is that filenames are unique by construction.

## 2. Archive inspection — not a restore

```
TOC entries                         143
TABLE DATA present for all 10 seeded tables
triggers in archive                   4
  reconciliation_review_audit_no_update
  reconciliation_review_audit_no_delete
  reconciliation_review_audit_no_truncate
  escrows_reject_tournament_match
```

The project's own verifier says it plainly, and it is right:

> *NOTE: a readable header is not a restorable backup. Only a
> restore into a scratch database proves that.*

## 3. Destroy and restore

The scratch database was **dropped**, confirmed absent
(`COUNT(*) = 0` in `pg_database`), recreated empty (0 tables), and
restored from the dump.

```
RESTORE_DURATION_MS   914
tables before          0
tables after          18
```

### The restore guard fired — and it was right

The first restore attempt was **REFUSED**:

```
REFUSED: "pool_platform_cp208" is the database this deployment is
configured to serve (DB_NAME). Restoring over it destroys live data.
```

My harness had exported `DB_NAME=pool_platform_cp208` — the same
database it was restoring into. That is precisely the condition
the guard exists to catch, and it caught it.

**The fix was not to supply `CONFIRM_PRODUCTION_RESTORE=YES`.**
That would have bypassed a guard that was working correctly. The
fix was to shape the rehearsal the way a real one is shaped:
`DB_NAME` points at the **served** database, and the restore goes
into a **different** scratch database. This is live evidence that
the guard works outside its unit tests.

## 4. Restored schema

```
tables               18
schema_migrations    18 rows
non-internal triggers 4
partial indexes      15
foreign keys         19
check constraints    82
```

## 5. Append-only survived the restore

On the **restored** copy, against a **non-empty** audit table
(1 row):

```
UPDATE   → ERROR: reconciliation_review_audit is append-only: UPDATE is refused
DELETE   → ERROR: reconciliation_review_audit is append-only: DELETE is refused
TRUNCATE → ERROR: reconciliation_review_audit is append-only: TRUNCATE is refused
rows after all three: 1 (unchanged)
```

This is the check CP203 §3 called "the one people skip". A restore
can produce every table intact with the triggers missing, and the
database would look perfect until the day someone edited history.
The non-empty precondition matters: these are `BEFORE ROW`
triggers, and CP207 showed an empty table "passes" while proving
nothing.

## 6. Data fingerprint — explicit comparison

```
PRE : migrations=18 users=1 authorities=1 wallets=1 ledger=2 runs=1
      discrepancies=1 audit=1 wdest=1 withdrawals=1
POST: migrations=18 users=1 authorities=1 wallets=1 ledger=2 runs=1
      discrepancies=1 audit=1 wdest=1 withdrawals=1
                                              >>> COUNTS: MATCH

PRE : user=aaaaaaaa-0000-4000-8000-000000000001
      disc=9e74471a-03fe-49aa-a080-6a218957f6e5
      auditkey=cp208-audit-1 ledger_sum=400000 avail=500000
POST: (identical)                     >>> IDENTITY + SUMS: MATCH

latest ledger event PRE  2026-09-17 07:56:20.956 UTC
latest ledger event POST 2026-09-17 07:56:20.956 UTC
```

Primary keys, a ledger sum and a wallet balance — not just row
counts, and not a "looks good" assertion.

## 7. Application against the restored database

The real server booted against the restored copy. **8/8 passed:**

- `/healthz` → 200
- `/readyz` → 200, `{"database":"ok"}`
- reconciliation status and discrepancy list still refuse
  anonymous callers
- the operator authority row survived, `revoked_at IS NULL`
- revoking it on the restored copy takes effect immediately
- a fresh grant after revocation is allowed — the partial unique
  index survived with its semantics intact

## 8. MEASURED RTO

```
restore                     0.914 s
database verification       0.490 s
application start → verified 7.377 s
  module import (server.js)   7.314 s
  startServer → listening     0.009 s
  /healthz 200                0.025 s
  /readyz 200                 0.011 s
  app-level verification      0.018 s
-------------------------------------
MEASURED RTO                ≈ 8.8 s

TARGET (CP203)              4 hours
STATUS                      MEETS — at this scale only
```

### A measurement error I corrected

My first RTO came out at **71.06 s**, with 69.57 s attributed to
"application start". That number was an artifact: `t2` was
recorded in one shell invocation and `t3` in another, so the span
included idle time between tool calls, not startup. Re-measured
inside a single process, startup→verified is **7.377 s**, of which
7.3 s is Node module import.

### What this number does and does not mean

This is a **74 KB dump with 10 rows**. It is proof that the
*procedure* works end to end and that the tooling, guards and
triggers behave correctly. It is **not** production-scale DR
evidence. Restore time scales with data volume, index rebuild
cost and I/O; a production dump orders of magnitude larger will
not restore in under a second.

**MEASURED RTO at rehearsal scale ≈ 8.8 s. Production RTO remains
unmeasured.** The 4-hour target is not met by this evidence; it is
merely not contradicted by it.

## 9. RPO

**RPO = NOT MEASURED.**

The dataset was seeded moments before the backup, so the interval
between the last recoverable event and backup initiation reflects
the test script's timing, not any workload. There is no production
write clock here to measure against.

What the experiment *does* show: the recovery point is exact — the
latest ledger timestamp matched to the millisecond across
backup/restore, so nothing was lost within the captured window.
That is a statement about fidelity, not about RPO.

`RPO TARGET = 24 hours` (daily dump) remains a target.

## 10. Retention, encryption, off-host

```
RETENTION_IMPLEMENTATION = NOT IMPLEMENTED
ENCRYPTION_AT_REST       = NOT_VERIFIED
OFF_HOST_BACKUP          = NOT_VERIFIED
```

The backup script creates and names dumps. It does not delete,
rotate, copy off-host or encrypt, and CP208 added none of that.
**Taking a backup is not retention.** The CP203 policy — 7 daily,
35-day minimum, off-host required, encryption required — remains
documentation.

The dumps produced here are plain files on local disk. Filesystem
permissions are not encryption.

## 11. Backup safety

`backups/`, `*.dump`, `*.sql.gz`, `*.backup` and the actual
generated filename are all confirmed ignored by `git check-ignore`.
**Zero dumps exist inside the repository** — the rehearsal wrote
to `/tmp/cp208_backups`, outside it entirely. No password appears
in any command line.

## 12. Restore guard — 11 refusals, 2 controls

```
REFUSED   no --file
REFUSED   no --database
REFUSED   production target, no confirmation
REFUSED   CONFIRM=NO / yes / Yes / true / 1 / "YES " (trailing space)
REFUSED   malformed identifier
REFUSED   empty database name
ALLOWED   CONFIRM=YES exactly          ← non-vacuity control
ALLOWED   scratch target, no confirmation needed
```

The two ALLOWED lines are deliberate: without them the eleven
refusals would also be satisfied by a validator that refuses
everything.

---

## Status

| Area | Status |
|---|---|
| PostgreSQL server | **GREEN** 14.24 |
| backup creation | **GREEN** 358 ms, 74,574 B |
| backup verification | **GREEN** |
| archive inspection | **GREEN** 143 TOC, 4 triggers |
| restore isolation | **GREEN** `pool_platform` absent |
| restore execution | **GREEN** 914 ms |
| restored schema | **GREEN** 18/18 |
| restored fingerprint | **GREEN** MATCH |
| append-only after restore | **GREEN** all three refused |
| application after restore | **GREEN** 8/8 |
| measured restore time | **GREEN** 0.914 s |
| measured RTO | **YELLOW** 8.8 s at rehearsal scale only |
| RPO evidence | **RED** NOT MEASURED |
| retention | **RED** NOT IMPLEMENTED |
| encryption at rest | **RED** NOT_VERIFIED |
| off-host backup | **RED** NOT_VERIFIED |
| restore guard | **GREEN** 11 refusals + 2 controls |
| money gate | **GREEN** closed |
| physics | **GREEN** unchanged |
| build | **ENVIRONMENT_BLOCKED** |
| Windows closure | **NOT_RUN** |
