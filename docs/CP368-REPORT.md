# CP368 — POSTGRESQL MONEY-SAFETY VERIFICATION

## CP368 CLASSIFICATION: **UNVERIFIED**

By the checkpoint's own rule in section 14: *"UNVERIFIED — Test exists but cannot
execute because PostgreSQL/database prerequisites are unavailable."* PostgreSQL
is not reachable here, so the money-safety verification CP368 exists to perform
did not happen.

```
PostgreSQL              : NOT REACHABLE (ECONNREFUSED 127.0.0.1:5432)
Money tests PASS        : 11   (non-DB portions)
Money tests NOT RUN     : 35   (no database)
Money tests FAILED      : 0
Physics digests         : unchanged (all four)
Protected hashes        : all 6 identical to CP362 baseline
Source changes          : NONE
Section 9 as written    : NOT EXECUTED — see the safety finding below
```

---

## SAFETY FINDING — section 9 would execute 41 production money modules

This is the most important thing in this checkpoint, and it is about the script
rather than the codebase.

Section 9 collects every `.js` file under `e2e`, `server` and `scripts` whose
**name** matches `deposit|withdraw|payout|recon|ledger|wallet|escrow|settlement|
money|transaction`, then runs each one with `& node $test.FullName`.

That filter matches **93 files, of which only 52 are tests.** The other **41 are
production modules**, and section 9 would execute every one of them directly:

```
server/services/MatchSettlementService.js      server/wallet/EscrowService.js
server/services/WalletService.js               server/wallet/LedgerReconciliation.js
server/payments/WithdrawalService.js           server/wallet/WithdrawalSettlementService.js
server/payments/PayoutRecoveryWorker.js        server/wallet/WithdrawalReviewService.js
server/payments/DepositIntentService.js        server/reconciliation/DepositReconciliation.js
server/payments/payoutProvider.js              server/reconciliation/ReconciliationAuthority.js
server/routes/wallet.routes.js                 server/reconciliation/ReconciliationRunStore.js
server/routes/withdrawals.routes.js            server/models/Wallet.js
server/routes/reconciliation.routes.js         … and 23 more
```

### Why that matters, specifically

`server/config/database.js:23` builds its pool at **module scope**:

```js
const pool = new Pool({ … database: process.env.DB_NAME … });
```

and `.env` on this machine says:

```
DB_NAME=pool_platform
```

`EscrowService.js`, `WalletService.js` and `PayoutRecoveryWorker.js` all import
`config/database.js`. Running them with bare `node`, outside the scratch-database
harness, therefore constructs pools bound to **the real production database
name** — the precise failure mode
`server/tests/support/scratchDatabase.js` and `e2e/support/testEnvironment.js`
were built to prevent. `testEnvironment.js` states it directly: *"A backend
started before the scratch database exists would bind to whatever DB_NAME says —
which on a developer machine is their real database."*

### How bad, honestly

Bounded, but not zero:

- `pg.Pool` is **lazy** — it does not connect until a query is issued, and I
  found no import-time queries in those modules.
- `PayoutRecoveryWorker.js` has **no** top-level `setInterval`/`setTimeout`, so
  importing it does not start a recovery loop. I checked specifically, because a
  payout loop pointed at production would be the genuinely dangerous case — and
  the module's own comment at `:30` calls that out as *"the worst thing a payout
  recovery loop can do"*.
- The route modules build routers without binding a port.

So the likely outcome is 41 modules that import, export, and exit 0 — producing
41 meaningless `EXIT_CODE 0` lines that **look like 41 passing money tests**.
That is the subtler harm: section 9 would inflate the evidence file with
production modules masquerading as passes, on a run whose whole purpose is to
establish money-safety.

**I did not run section 9 as written.** I ran the 52 genuine test files through
`node scripts/run-tests.mjs --filter=`, which is the repository's runner and
honours the scratch-database discipline.

## Money-safety test results — 52 files

### PASS (11) — non-database portions

| Suite | Assertions |
|---|---|
| DepositSafetyGateTest | 97 passed, 0 failed |
| **DevMoneyEndpointAuthTest** | **30 passed, 0 failed** |
| PayoutFoundationTest | 106 passed, 0 failed |
| PayoutObservabilityTest | 91 passed, 0 failed |
| PayoutProviderContractTest | 104 passed, 0 failed |
| ReconciliationReviewServiceTest | 67 passed, 0 failed |
| ReconciliationSignalTest | 108 passed, 0 failed |
| ReconciliationWiringTest | 117 passed, 0 failed |
| ShotFailureContainmentTest | 43 passed, 0 failed |
| TournamentEscrowSecurityTest | 155 passed, 0 failed, 23 skipped |
| WalletApiSecurityTest | 16 passed, 0 failed |

**934 assertions, 0 failed.**

`DevMoneyEndpointAuthTest` is worth calling out: it directly tests the `devOnly`
gate that CP365 and CP366 verified only by reading source. 30 assertions, green —
the production 404 behaviour is covered by an executing test.

Also notable: `ReconciliationReviewServiceTest`, `ReconciliationSignalTest` and
`ReconciliationWiringTest` pass **without** a database — so the review-path
wiring CP367 identified as load-bearing has real executing coverage of its
non-persistence logic.

### NOT RUN (35) — no database

```
CommercialMoneyRailReadiness      ReconciliationHttp
ControlPlaneRecoveryReconciliation ReconciliationRunHistory
DepositAccounting                 SettlementStatusGuard
DepositActivationReadiness        TournamentReconnectE2E
DepositDispositionBoundary        WalletCreditTransaction
DepositDispositionClosure         WalletLedgerHardening
DepositEventLifecycle             WithdrawalAccounting
DepositExecutionGateIntegration   WithdrawalCancel
DepositExhaustionOperations       WithdrawalRelease
DepositIdempotency                WithdrawalReviewService
DepositObservationWiring          WithdrawalRoute
DepositReconciliationTruth        WithdrawalSafetyGate
DepositRecoveryOperational        WithdrawalSchema
PayoutExecutionSafety             WithdrawalService
PayoutRecoveryWiring              ProductionApprovalDriftReconciliation
PayoutRecoveryWorker              ReconciliationAuditTest
ReconciliationDiscrepancyStore    (+ duplicates across patterns)
```

**0 assertions executed.** Every money invariant that requires persistence —
idempotency, ledger balance, escrow lock/release, duplicate-credit protection,
reconciliation truth, withdrawal accounting — remains unexecuted.

### FAILED: 0

No money-safety assertion failed anywhere.

## Reconciliation safety re-confirmed

The CP367 finding holds against a fresh scan: no automatic repair path exists in
`server/reconciliation/` or `server/wallet/`. `DepositReconciliation.js` issues
only SELECTs, and resolution runs through
`ReconciliationReviewService` → `WithdrawalReviewService` → `resolution_reason`
(migration 024) → review audit (migration 018), with `REVIEW_REQUIRED` as the
operator-facing state.

## Script notes

Beyond the section 9 finding:

- **Section 9's `.Count` guard is unreliable.** `$moneyTests.Count` on a
  single-item result from `Get-ChildItem … | Sort-Object` can behave unexpectedly
  in older PowerShell; the `-eq 0` branch would not fire as intended. Minor
  relative to the above.
- **Five matched names are not runnable suites:** `MockPayoutProvider.js`,
  `RecordingPayoutSinks.js`, `moneyKeys.js` (test support modules) and three
  `*.spec.js` Playwright files, which are not Node entry points. Section 9 would
  run them and record whatever exit code they happen to produce.
- **Section 2 reads `.env`.** I extracted variable **names only**; no value
  reached the evidence file.
- Section 7's `npm test` cannot complete here (~175 s tool-call ceiling). Last
  full-suite figures, CP361: 227 suites, 145 PASS / 0 FAIL / 82 SKIP, 10,457
  assertions, 0 failed.

## Integrity

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

All six protected files hash-identical to the CP362 baseline. No production
implementation was modified to make anything pass.

## Conclusion

**UNVERIFIED**, not FAILED and not VERIFIED. 934 money-related assertions
execute and pass; 35 suites covering every persistence-dependent money invariant
execute nothing.

Before running CP368 on Windows, **fix section 9** — either restrict it to
`*Test.js` / `*.spec.js`, or better, route everything through
`node scripts/run-tests.mjs`, which respects the scratch-database discipline.
As written it will execute 41 production money modules against a machine where
`DB_NAME=pool_platform`, and report their exit codes as if they were test
results.

`scripts/cp364-windows-evidence.ps1` already does the DB-backed run correctly
and classifies from runner output rather than exit codes.
