# CP402 — SIX SELF-OWNED DB SUITE WINDOWS PROOF

## CP402 RESULT: **BLOCKED** at step 5 — PostgreSQL not listening in this environment

Steps 1–4 and 8–9 all pass. Steps 5–7, which are the point of the checkpoint,
need a live PostgreSQL and a Windows host.

Two things found while doing the parts I could: **a new privilege requirement
CP401 introduced**, and **a defect in the CP402 script that would misreport it**.

---

## Read this before running the script

### 1. CP401 added a CREATEDB requirement to these six suites

`checkCreateDatabasePermission()` requires the PostgreSQL role to hold
**CREATEDB or SUPERUSER**:

```sql
SELECT current_user AS usr, rolcreatedb, rolsuper
FROM pg_roles WHERE rolname = current_user
```

Before CP401 the six just connected to an existing database. They now create and
drop a scratch one, so they need a privilege they never needed before.

**I expect your host already has it.** 98 suites already depend on this same gate,
and CP392's Windows run reported **230 suites / 226 passed / 0 skipped** — every
one of those gated suites would have exited 2 if the role lacked CREATEDB. Zero
skips implies the grant is in place. That is an inference, not a measurement, but
a strong one.

If it turns out not to be, the helper prints the exact remedy itself:

```sql
ALTER ROLE "<user>" CREATEDB;
```

### 2. Step 7 would call a legitimate skip a FAILURE

```powershell
node $file
$code = $LASTEXITCODE
if ($code -ne 0) { throw "CP402 FAILURE: $file exited with code $code. STOP." }
```

**Exit 2 is this repository's SKIP code**, not a failure — it is the convention
`run-tests.mjs` is built around, and the one CP392 fixed the runner to honour.
Measured here, with no PostgreSQL, all six exit exactly 2:

```
CancelWaitingMatchTest.js        exit=2
DoubleAbandonmentTest.js         exit=2
MatchAbandonmentReaperTest.js    exit=2
PlayerPresenceTest.js            exit=2
SettlementStatusGuardTest.js     exit=2
WaitingMatchReaperTest.js        exit=2
TestDatabaseBoundaryTest.js      exit=0   (for contrast — it needs no database)
```

So if the role lacks CREATEDB, or PostgreSQL is reachable but the maintenance
database is not, step 7 throws `CP402 FAILURE … exited with code 2` and tells you
to stop — when the actual cause is a missing grant and no test has failed at all.

Suggested amendment:

```powershell
node $file
$code = $LASTEXITCODE
if ($code -eq 0)      { Write-Host "PASS  $file" }
elseif ($code -eq 2)  { throw "NOT VERIFIED: $file SKIPPED (exit 2). CP402 requires actual execution — check CREATEDB on the DB role." }
else                  { throw "CP402 FAILURE: $file exited $code." }
```

Both outcomes still stop the checkpoint, which is right. The difference is that
one of them tells you to grant a privilege and the other tells you a money test
broke.

## What passed here

```
[1/9] git lock          .git/index.lock STILL PRESENT, 0 bytes, now ~2h old.
                        Not removed. This container cannot see Windows-side
                        processes — check `Get-Process git` on the host. If
                        nothing holds it, it is stale from the crash during
                        CP401 and safe to delete.
[2/9] six suites        6/6 PASS — node --check clean; no
                        `database: process.env.DB_NAME`; no `pool_platform`;
                        `scratchPool` present; redirect present
[3/9] scratch helper    PASS — scratchDatabase.js syntax clean
[4/9] boundary guard    PASS — TestDatabaseBoundaryTest 38 passed, 0 failed, exit 0
[5/9] PostgreSQL        NOT LISTENING — script throws here. BLOCKED.
[6/9] env snapshot      not applicable (no Windows process env); .env still
                        names pool_platform, untouched as CP402 requires
[7/9] six executions    NOT RUN — all six skip at the permission gate
[8/9] production scan   pool_platform across the six: 0
                        server/config/database.js UNCHANGED
                        1BCEC8DD6328D098CE66C13B7462D57CE8BA02B95491666718010D128484934C
[9/9] physics           TEXT / CONST / SIM / COLLIDER all MATCH
                        protected 8/8 VERIFIED
```

## A correction to my own measurement

I first reported these six exiting 0, which would have meant the skip path wasn't
firing. That was wrong — my `printf "... exit=%s" "$(basename $p)" "$?"` ran
`basename` inside the same expansion, which reset `$?` to 0 before it was read.
Re-measured directly, all six exit 2 as intended. Worth stating because an exit
code is exactly the kind of thing that gets quoted later as fact.

## Final report

```
CP402 RESULT:            BLOCKED (step 5 — no PostgreSQL, not Windows)
GIT LOCK:                present, 0 bytes, ~2h old, NOT removed
SIX STRUCTURAL PROOF:    6/6 PASS
SCRATCH HELPER:          PASS
BOUNDARY SUITE:          38 passed, 0 failed (exit 0)
POSTGRESQL:              NOT LISTENING
SIX EXECUTIONS:          NOT RUN (exit 2, skip) — not a pass and not a failure
PRODUCTION NAME SCAN:    0 across the six
config/database.js:      UNCHANGED
PHYSICS:                 all four MATCH
PROTECTED:               8/8
ACTIVATION:              DEPOSIT CLOSED / PAYOUT CLOSED
FULL npm test:           NOT RUN, as instructed
FILES CHANGED:           NONE — CP402 is verification only
```

## To finish this

1. Check the git lock on the host (`Get-Process git`); if nothing holds it, it is
   stale from the CP401 crash.
2. Amend step 7 to distinguish exit 2 from a real failure, as above.
3. Confirm the role has CREATEDB — `SELECT rolcreatedb, rolsuper FROM pg_roles
   WHERE rolname = current_user;` — before running, so a skip is not mistaken for
   a regression.
4. Run the script. Expect the six to create and drop their own scratch databases
   and report real assertion counts.

The one substantive risk from CP401 is unchanged: a freshly migrated scratch
database has schema but **no seed data**. Each suite builds its own fixtures, so
they should be self-sufficient — but if one fails on missing reference data, the
fix is a fixture in that suite, never restoring `DB_NAME` access.

Then `.env` hardening, and only then the authoritative full run.

No payment network was activated, and nothing was changed by this checkpoint.
