# CP400 — AUTHORITATIVE WINDOWS DATABASE-ISOLATION VERIFICATION

## CP400 RESULT: **BLOCKED** (Phase 1)

Not Windows, no PowerShell, 5432 not listening. Phase 1's stop condition is
explicit, so this is BLOCKED and not PASS.

But Phase 5 asked me to **re-discover** the static-pool suites rather than trust
CP399's list, and that turned up a material correction: **CP399 understated this
vulnerability.** The hardening holds, and it is doing considerably more work than
I credited it with.

Evidence: `docs/CP400-DB-ISOLATION-PREFLIGHT-20261003-181310.txt` (97 lines).

---

## The correction to CP399

CP399 reported 21 static pool binders and characterised the class as mostly
harmless, because *"most of these use scratch pools for their own work"*.

**Both halves were wrong.**

The count is **20** — CP399's 21 included `MoneyIngressProviderDispatchTest`,
which CP399 then fixed, so the figure was stale the moment it was written.

And the characterisation was simply incorrect. Re-measured:

```
suite                             own pool from DB_NAME   scratch-gated   writes
CancelWaitingMatchTest.js                   yes                NO          YES
DoubleAbandonmentTest.js                    yes                NO          YES
MatchAbandonmentReaperTest.js               yes                NO          YES
PlayerPresenceTest.js                       yes                NO          YES
SettlementStatusGuardTest.js                yes                NO          YES
WaitingMatchReaperTest.js                   yes                NO          YES
```

Each of these constructs its own pool with
`database: process.env.DB_NAME` — the database `.env` names, which is
`pool_platform`. They are not scratch-gated. **All six write**
(`INSERT`/`UPDATE`/`DELETE`). They were never using a scratch pool at all.

So the suite I found in CP399 was not the main exposure. It was the one I
happened to be looking at because I had written it.

### What that implies about the CP392 run

CP392's Windows run reported **230 suites, 226 passed, 0 skipped**. For those six
to pass they must have connected to a database and written to it — and the only
database they name is `process.env.DB_NAME`.

I want to be careful about what that does and does not establish. It establishes
that six writing suites were pointed at whatever `pool_platform` is on that host.
It does **not** establish that the instance holds real money data — on a
developer box `pool_platform` may well be a local database that merely shares the
production name. I cannot tell from here, and you can.

What is certain is the contradiction: the harness's own guards
(`FORBIDDEN_DATABASE_NAMES`, `PRODUCTION_DATABASE_NAMES`) classify
`pool_platform` as the production database *by name*, while six writing suites
were connecting to it.

## What Tripwire A is actually protecting

Under the runner, all six now receive `8ball_no_database_selected` — not
production, not a real database. They fail to connect instead of writing.

That reframes the expectation I set in CP399. I said a failure among these suites
on the Windows run "is the bug surfacing, not a regression". That is still true,
but I can now be specific: **expect several of these six to fail**, because they
genuinely relied on a populated database at `DB_NAME` and will now get a name
that does not resolve.

Per CP400's interpretation rule, the fix is a scratch fixture for each. The
answer is never to let them use `pool_platform`.

## Phase 7 — independence, now proven by mutual bypass

CP399 proved the two tripwires don't import each other. CP400 asks for the
stronger behavioural claim, and it now holds:

```
E1  A BYPASSED - env still holding the production name, as if the runner
    had never touched it: B still refuses pool_platform
E2  B BYPASSED - ignoring assertNotProduction entirely: A still never
    yields production, for every spelling and for an empty start
E3  A's answer is computed for an environment B would reject outright,
    so it cannot be depending on B
```

## Verified here

```
PHASE 3   TestDatabaseBoundaryTest     36 passed, 0 failed   (27 -> 36)
PHASE 8   ScratchDatabaseTest          13 passed, 0 failed
PHASE 4   import order structural: the safe env is an ARGUMENT to spawn(),
          so the child begins life with it - the forbidden sequence would
          require a module to load before process start
PHASE 5   20 binders re-discovered independently; 6 un-gated own-pool
          writers identified and pinned; 2 read-only inspection scripts
          correctly excluded as non-suites (the runner discovers only
          names ending "Test.js")
PHASE 6/7 both tripwires pass, independence proven by mutual bypass
PHASE 17  TEXT / CONST / SIM / COLLIDER  all MATCH
PHASE 18  config/database.js UNMODIFIED (1BCEC8DD6328D098…, which is also
          the value RecoveryFailurePathLivenessTest S1 pins)
          signature.js, GameplayScene.js, PhysicsConstants.js unmodified
          server/payments 32 entries, 0 subdirectories
          DEPOSIT [] / PAYOUT [], 6 known networks
          no cryptomus / KYC / sanctions / Travel Rule
PHASE 19  harness-only: scripts/run-tests.mjs, scratchDatabase.js,
          MoneyIngressProviderDispatchTest.js, TestDatabaseBoundaryTest.js
```

Two of the new F-series assertions failed before the code did, and I corrected
the assertions: `F1` first omitted two inspection scripts my own one-liner had
silently filtered out. They are now listed explicitly, with `F1b` proving they
are not suites and do not write, and `F1c` proving the other six do.

## Final report

```
CP400 RESULT:            BLOCKED (Phase 1)
WINDOWS:                 NO — process.platform = linux, no PowerShell
POSTGRESQL:              NOT LISTENING
TEST DB:                 8ball_no_database_selected, then a scratch
                         8ball_integration_<pid>_<ts> once created
PRODUCTION DB:           pool_platform (.env DB_NAME)
PRODUCTION DB CONTACTED: NO
TRIPWIRE A:              PASS    TRIPWIRE B: PASS   (mutual bypass proven)
TestDatabaseBoundaryTest: 36 passed, 0 failed
ScratchDatabaseTest:      13 passed, 0 failed
STATIC POOL SUITES:      20  (CP399 said 21 — stale by one)
                         of which 6 are un-gated own-pool WRITERS
MONEY INGRESS:           46 passed, 0 failed, 3 skipped (DB-gated)
CP397:                   PASS on everything runnable
CP393:                   NOT RUN — DB-gated
NOWPAYMENTS:             PASS on the runnable 5; 5 DB-gated NOT RUN
PAYOUT/WITHDRAWAL:       PayoutProviderContractTest 104/0,
                         MoneyRailReadinessTest 86/0; rest DB-gated
FULL RUNNER:             NOT RUN
BUILD:                   NOT ATTEMPTED
NPM AUDIT:               not re-run; 0 vulnerabilities as of CP392
PHYSICS:                 TEXT / CONST / SIM / COLLIDER all MATCH
ACTIVATION:              DEPOSIT CLOSED / PAYOUT CLOSED
FILES CHANGED:           server/tests/TestDatabaseBoundaryTest.js
                         (+9 assertions: E1-E3 bypass, F1-F4 own-pool class)
GIT DIFF:                harness-only. No payment logic, adapter, registry,
                         activation contract, settlement, withdrawal, webhook
                         auth, signature.js, gameplay or physics touched.
```

## What I'd do next, and in what order

**CP401 should fix the six, not run the suite.** Running `npm test` on Windows
now would produce a pile of failures from those six and bury the real result.
Each needs the same treatment `MoneyIngressProviderDispatchTest` got: gate on
`checkCreateDatabasePermission`, create a scratch database, redirect, then build
its pool. That is six mechanical edits of a shape already proven once.

Then run the CP398/CP400 verification, where a clean result will actually mean
something.

Two smaller things worth doing at the same time:

- **Change `.env` so the developer default is not the production database name.**
  The tripwires make it safe; a `.env` pointing at production is still a loaded
  gun with the safety on, and it is what made this whole class possible.
- **Consider whether `pool_platform` on that host holds real data.** If it does,
  the CP392 run wrote test rows into it and that is worth inspecting. If it is a
  local database that happens to share the name, nothing was harmed and the
  naming should still change.

No payment network was activated. Both rails remain closed.
