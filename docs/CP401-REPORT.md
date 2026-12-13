# CP401 — DATABASE HARNESS BOUNDARY REPAIR

## CP401 RESULT: **PARTIAL** — all six repaired and structurally verified; behavioural verification needs PostgreSQL

The six suites no longer read the `DB_NAME` environment variable for their pool,
no longer import pool-reaching services before the redirect, and now create and
drop their own scratch database. All six load cleanly and reach their skip path
without error, which is what validates the new bootstrap ordering.

What I cannot do here is prove they still **pass** against a real scratch
database — there is no PostgreSQL in this environment, so all six self-skip.

---

## Two things you need to know first

**1. I broke these six files mid-checkpoint and restored them.** My first attempt
used a bulk regex to move the imports; the pattern spanned multiple `import`
statements and swallowed `import "dotenv/config"`, producing
`const { default: "dotenv/config";` in all six. Every file failed `node --check`.

I restored them, but `git checkout` was blocked by a stale **`.git/index.lock`**,
so I restored via read-only `git show HEAD:<path>` instead and cross-checked
`CancelWaitingMatchTest` byte-for-byte against an independent backup I had taken
before editing. All six returned to their exact pre-CP401 state. I then redid the
work file by file with explicit edits, verifying each before moving on.

**`.git/index.lock` still exists and I have not removed it** — another git process
may legitimately hold it. Worth checking on your side:
`-rwx------ 0 bytes, Oct 4 00:11`.

**2. Two defects in the CP401 script.** Phase 1 and 3 point at
`e2e/support/testEnvironment.js` as "the proven CP399 helper" — that is the
Playwright environment helper. The real one is
`server/tests/support/scratchDatabase.js`. And Phases 9/10 invoke
`node --test`; this repo uses no test framework — suites are standalone scripts
run as `node <file>`, and `NOT_SUITES`/`endsWith("Test.js")` is the runner's own
discovery. Using `node --test` would have reported nothing useful. Same class of
defect as CP357's `npx jest`.

## The repair

For each of the six, in this order:

```
1. permission gate   checkCreateDatabasePermission() -> skip(exit 2) if unavailable
2. scratch database  scratchDatabaseName() -> create -> migrate
3. redirect          redirectProcessToScratch(scratch)
4. pool              scratchPool(scratch)        <- by NAME, not from the env
5. services          await import(...)           <- AFTER the redirect
6. teardown          pool.end() then dropScratchDatabase(scratch)
```

I moved **only** the imports that actually reach the shared pool, which I measured
per file rather than assuming:

```
CancelWaitingMatchTest       1 of 1   MatchmakingService
DoubleAbandonmentTest        3 of 4   MatchVoid, MatchAbandonment, MatchSettlement
                                      (PlayerDisconnectGrace does not reach it — left static)
MatchAbandonmentReaperTest   3 of 4   same, same exception
PlayerPresenceTest           1 of 3   playerPresence only
                                      (PoolMatchState, handleDisconnect left static)
SettlementStatusGuardTest    2 of 2   MatchSettlement, EscrowService
WaitingMatchReaperTest       1 of 1   MatchmakingService
```

That mattered: `MatchmakingService` does `import pool from "../config/database.js"`
and calls `pool.connect()` internally, so a static import genuinely bound the
shared pool before any redirect could run. The original reachability gate
(`SELECT 1`) is preserved in every file — it now proves the *scratch* database is
reachable. No assertion, fixture or cleanup step was changed.

The now-unused `import pg from "pg"` was removed from all six.

## Verified here

```
PHASE 5   pre-edit: exactly 6 vulnerable constructors confirmed
PHASE 7   all six: node --check OK
          database: process.env.DB_NAME     0 occurrences  (was 1 each)
          pool_platform                     0 occurrences
          pg.                               0 (import removed)
PHASE 9   TestDatabaseBoundaryTest   38 passed, 0 failed   (27 -> 38)
PHASE 10  all six load and reach the skip path cleanly, exit 2, no
          ReferenceError — this is what validates the dynamic-import and
          const ordering
PHASE 11  pool_platform across the six: 0
PHASE 12  server/config/database.js UNCHANGED
          1BCEC8DD6328D098CE66C13B7462D57CE8BA02B95491666718010D128484934C
          (identical to the value CP400 recorded)
PHASE 13  physics TEXT / CONST / SIM / COLLIDER all MATCH
          protected 8/8 unchanged
          DEPOSIT [] / PAYOUT [] — activation closed both directions
```

`node --check` plus a clean exit-2 skip is a real check of the bootstrap: a
mis-ordered `const` or a wrong destructuring shape throws at module load, which
is exactly how I caught my own regex failure.

## The boundary suite was updated, and it got stronger

Repairing the six changed two inventories, so I updated them rather than letting
them drift:

- **`F1`** previously listed the six as un-gated own-pool writers. It now lists
  only the two read-only inspection scripts (`InspectFullSchema`,
  `InspectSchemaKeys`), with the comment stating that the list shrank *because
  the defect was fixed, not because the check was weakened*.
- **`D3`** previously allowed any subset of a 20-name list. It is now an **exact**
  14-name list with a length check, so a suite joining the static-binder class
  fails with its name. `D4` moved from `>= 15` to `=== 14`.

And five new assertions pin the repair itself: `F1c` (no suite reads the env var),
`F1d` (each gated, uses `scratchPool`, redirects, drops), `F1e` (the dynamic
imports sit after the redirect).

One more self-inflicted instance worth recording: my first repair comment
contained the literal `database: process.env.DB_NAME`, which CP401's own Phase 7
check matches against **raw** text — so my explanation of the fix would have
tripped the check for the fix. Reworded. That is the third time this pattern has
bitten in this sequence (CP359, CP398, here), and it is always the same shape: a
guard's prose containing the thing the guard looks for.

## Final report

```
CP401 RESULT:              PARTIAL (repair complete; behaviour unverified)
SIX SUITES REPAIRED:       CancelWaitingMatchTest, DoubleAbandonmentTest,
                           MatchAbandonmentReaperTest, PlayerPresenceTest,
                           SettlementStatusGuardTest, WaitingMatchReaperTest
env DB_NAME in the six:    0 (was 6)
pool_platform in the six:  0
BOUNDARY SUITE FIRST:      38 passed, 0 failed
ScratchDatabaseTest:       13 passed, 0 failed
SIX-SUITE RUN:             all six exit 2 SKIPPED — no PostgreSQL here,
                           so NOT a behavioural pass
STATIC POOL BINDERS:       20 -> 14
config/database.js:        UNCHANGED
PHYSICS:                   all four MATCH
PROTECTED:                 8/8
ACTIVATION:                DEPOSIT CLOSED / PAYOUT CLOSED
FULL npm test:             NOT RUN, as instructed
FILES CHANGED:             the six suites
                           server/tests/TestDatabaseBoundaryTest.js
GIT:                       harness-only. No application, payment, registry,
                           activation, settlement, webhook, signature.js,
                           gameplay or physics file touched.
                           .git/index.lock present and left alone.
```

## What remains, and the one risk I want flagged

The six create a freshly migrated scratch database, which has **schema but no
seed data**. Each builds its own fixtures (`makeUser` inserts users and wallets),
so they look self-sufficient — but I could not run them, so I cannot promise none
of them depended on data that happened to exist in the old database.

**That is the thing to watch on the Windows run.** If one fails for missing
reference data, the fix is an explicit fixture in that suite, not restoring
`DB_NAME` access. CP401's interpretation rule already says so and I agree with it.

Next step: run the six individually on Windows with PostgreSQL —
`node server/tests/<name>.js`, not `node --test` — with
`TestDatabaseBoundaryTest` first. Only once those six are green is a full
`npm test` worth running, and at that point CP398/CP400's verification becomes
meaningful.

No payment network was activated.
