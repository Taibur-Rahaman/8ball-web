# CP399 — TEST DATABASE SAFETY HARDENING + CP398 VERIFICATION

## CP399 RESULT: **BLOCKED** — hardening complete; the Windows verification was deliberately **not started**

Two separate things happened here, and the second is the important one.

The hardening is done and verified. But Phase 2 asked me to determine whether
`DB_NAME=pool_platform` could influence the test connections, and **it could** —
through a suite I wrote in CP391. On a host with PostgreSQL actually running,
`npm test` would have inserted `payment_events` rows into your production
database. Phase 2's stop condition applies, so I did not start the Windows run,
and `pool_platform` was never contacted.

Evidence: `docs/CP399-TEST-DB-HARDENING-20261003-180018.txt` (155 lines).

---

## The defect

```
server/config/database.js:23   const pool = new Pool({ ... database: process.env.DB_NAME })
.env                           DB_NAME=pool_platform
scripts/run-tests.mjs          spawned each suite with NO env option -> inherited
```

The pool is built **at module load**. The established discipline handles that —
create a scratch database, call `redirectProcessToScratch()`, and only *then*
dynamically import the application. `PaymentEventIngestionTest:22` and
`PaymentEventFlowTest:28` each carry a comment saying exactly that.

But it is a discipline, not a mechanism. **`MoneyIngressProviderDispatchTest`
(mine, CP391) imported the route statically at line 40 and never redirected at
all.** Its webhook requests go through a route that calls
`ingestPaymentEvent(envelope, { signatureVerified })` with no `db`, so they use
the shared pool:

```
R1   valid legacy request      -> INSERT INTO payment_events in pool_platform
R3   valid NOWPayments IPN     -> same
R13  duplicate delivery        -> same
```

**Why nobody caught it, including me.** With no PostgreSQL the connection is
simply refused, and my suite reads a `500 INGESTION_FAILED` as *"reached
ingestion"* — I wrote that interpretation into CP391's report as positive
evidence. It was actually evidence that the request had tried to reach
`pool_platform` and been refused. It survived CP391 → CP398 on that reading.

CP398 flagged `DB_NAME=pool_platform` as something I'd "rather you knew" and
concluded it was safe because the tripwire existed. That conclusion was wrong in
one specific way: the tripwire protects the *scratch helpers*, not a suite that
binds the shared pool directly.

## What I changed — two independent tripwires

**Tripwire A — `scripts/run-tests.mjs`.** Every suite is now spawned with an
explicit environment in which `DB_NAME` is a name that is not a real database
(`8ball_no_database_selected` — not production, not a valid scratch name). A
suite that forgets to redirect now fails against something harmless and says so.
Every other `DB_*` variable passes through untouched: A narrows the database, not
the server.

**Tripwire B — `server/tests/support/scratchDatabase.js`.** Unchanged in
strength. It still refuses the hard-coded `pool_platform`, the configured
database, and anything not scratch-shaped. One change was *required* to keep it
independent: it now reads the production name from `PRODUCTION_DB_NAME` in
preference to `DB_NAME`, because A overwrites `DB_NAME`. Had I simply deleted
`DB_NAME`, B would have silently lost half its input — which is the failure mode
Phase 4 explicitly forbids.

The two are independent, and the suite asserts that directly: `scratchDatabase.js`
imports nothing from the runner (`B6`), and the runner imports nothing from the
scratch helper (`B7`).

**The suite that caused it** now decides the database first, then imports the
route dynamically, and its teardown drops only the scratch database. It still
reports 46 passed / 3 skipped locally, and on Windows the three DB-backed claims
(`R1b`, `R3b`, `R13`) can finally run for real.

## A finding wider than my suite

**21 suites** statically import an application module that reaches
`config/database.js`:

```
CancelWaitingMatchTest, CommercialComplianceMonitoringTest,
DisconnectGraceOverrideTest, DoubleAbandonmentTest, EntryFeeTest,
ExecutionComplianceGateTest, MatchAbandonmentReaperTest,
MatchAbandonmentServiceTest, PayoutObservabilityTest, PlayerPresenceTest,
ProductionIntegrationApprovalTest, ReconciliationReviewServiceTest,
ReconciliationSignalTest, SettlementStatusGuardTest, TournamentApiSecurityTest,
TournamentEscrowSecurityTest, TournamentLifecycleTest,
TournamentLiveLifecycleTest, WaitingMatchReaperTest, databaseTest
```

Binding the pool is not the same as *querying* it, and most of these use scratch
pools for their own work — mine was dangerous because an HTTP route queried the
shared pool. **Tripwire A neutralises the whole class**, which is why I fixed the
runner rather than chasing 21 suites. `D3` inventories them as an exact list so it
cannot grow unnoticed, with `D4`/`D5` proving the detector isn't just returning an
empty set.

## Expect some of those to fail on the Windows run

This is the honest caveat, and I want it stated before you run anything.

If any of those 21 suites was *relying* on inheriting `DB_NAME=pool_platform` to
connect — that is, quietly testing against production — Tripwire A will break it.
**That breakage is the bug surfacing, not a regression CP399 introduced.** I
cannot tell which ones from here, because they all self-skip without PostgreSQL.

Treat a new failure in that list as a finding to trace, not a reason to revert A.

## New suite: `TestDatabaseBoundaryTest` — 27/0, no database required

That last part matters: the defect was invisible precisely *because* it only
appears where PostgreSQL is reachable, so the guard had to be one that always
runs.

```
A  Tripwire A: pool_platform cannot become the test database however spelled;
   the substitute is not a real database; the production name is preserved for
   B rather than deleted; other DB_* variables pass through; the runner wires it
B  Tripwire B: refuses pool_platform with and without env support; accepts a
   scratch name; refuses anything not scratch-shaped; renaming production does
   not defeat it; and A and B do not import each other
C  the production database is never contacted: maintenance connections target
   `postgres`; migration uses the scratch name explicitly; all four destructive
   helpers assert first; no pg Pool/Client anywhere is constructed against
   production
D  enforcement: the offending suite no longer binds the pool early, imports the
   route after the redirect, and the remaining binders are an exact inventory
```

Two of my own detectors failed first and I fixed the detectors, not the
assertions. `C4` initially flagged 33 mentions of `pool_platform` across nine
suites — every one a legitimate negative control passing the name *into* a guard
to prove refusal. Then the corrected `C4` flagged **itself**, because my
non-vacuity control contained the literal string it scans for. The planted
example is now assembled at runtime so the file's own text never matches.

## Phase 6 — environment precedence, determined

```
DB_NAME             what the shared pool binds to at module load
PRODUCTION_DB_NAME  CP399. Carries the real production name to Tripwire B
DATABASE_URL        not read anywhere in server/ production code — verified
PGDATABASE, PGHOST, PGPORT, PGUSER, PGPASSWORD
                    not read by config/database.js; pg would only use PG* as
                    library defaults if the explicit fields were absent, and
                    they are not

Under `npm test`:
  1. runner sets DB_NAME = 8ball_no_database_selected        (A)
  2. runner sets PRODUCTION_DB_NAME = the real one
  3. suite creates a scratch DB; assertNotProduction refuses pool_platform,
     PRODUCTION_DB_NAME and the configured name                (B)
  4. redirectProcessToScratch sets DB_NAME to the scratch name
  5. suite dynamically imports the app; the pool binds to the scratch DB
```

The only database a suite can bind to is the harmless sentinel or a scratch name
that already passed B.

## CP397 still intact (Phase 8)

```
KNOWN_NETWORKS declarers   ["server/network/CanonicalNetworkDefinitions.js"]
canonical + both registries present
executable direction = "PAYOUT"   0 occurrences
inbound closure  16 files, payout modules NONE
adapter closure   8 files, payout modules NONE
V8b collection map {}
posture split present on both contracts; no generic supportedNetworks
```

## Final report

```
CP399 RESULT:          BLOCKED (hardening complete; Windows run not started)
TEST DB:               8ball_no_database_selected, then a scratch
                       8ball_integration_<pid>_<ts> once one is created
PRODUCTION DB:         pool_platform (from .env DB_NAME)
PRODUCTION DB CONTACTED: NO
TRIPWIRE A:            PASS   TRIPWIRE B: PASS   (independent, asserted)
SCRATCH DATABASE:      PASS   ScratchDatabaseTest 13/0
CP397:                 PASS on everything runnable
CP393:                 NOT RUN — DB-gated
NOWPAYMENTS:           PASS on the 5 runnable; 5 DB-gated NOT RUN
PAYOUT/WITHDRAWAL:     PayoutProviderContractTest 104/0, MoneyRailReadiness 86/0
FULL RUNNER:           NOT RUN. Partial: 150 classified, 86 PASS, 62 SKIP, 0 FAIL
BUILD:                 NOT ATTEMPTED (Windows node_modules)
NPM AUDIT:             not re-run; 0 vulnerabilities as of CP392
PHYSICS:               TEXT / CONST / SIM / COLLIDER = all MATCH
ACTIVATION:            DEPOSIT CLOSED / PAYOUT CLOSED, 6 known 0 supported
KNOWN_NETWORKS:        1 declaration
INBOUND CLOSURE:       16        ADAPTER CLOSURE: 8
FILES CHANGED:         scripts/run-tests.mjs                  (Tripwire A)
                       server/tests/support/scratchDatabase.js (B's input)
                       server/tests/MoneyIngressProviderDispatchTest.js (the fix)
                       server/tests/TestDatabaseBoundaryTest.js (new, 27 assertions)
GIT DIFF:              harness-only. No payment logic, adapter, registry,
                       activation contract, settlement, withdrawal, webhook auth,
                       signature.js, gameplay or physics file touched.
                       server/config/database.js NOT modified.
PROTECTED FILES:       9/9 unchanged
```

## What to do next

Run the existing CP398 harness — it already verifies the production-DB tripwire
before touching a database, which is now the right first step rather than a
formality:

```
powershell -ExecutionPolicy Bypass -File .\scripts\cp398-windows-verification.ps1
```

Two things to watch for, in this order:

1. **`TestDatabaseBoundaryTest` must pass.** If it doesn't, stop — the boundary
   is not sound and nothing after it is trustworthy.
2. **A failure among the 21 inventoried suites is a finding, not a regression.**
   Trace which database it expected; do not revert Tripwire A.

Then the CP398 expectations stand: 232 suites now (CP399 adds one), 0 failures,
0 skips, `V8b = PASS`, and the three `MoneyIngressProviderDispatchTest` claims
finally running against a scratch database instead of skipping.

Separately, I'd suggest changing `.env` so the developer default is not the
production database name — the tripwires make it safe, but a `.env` that points
at production is a loaded gun with the safety on.

No payment network was activated. Both rails remain closed.
