# CP362 — FULL DATABASE-BACKED TEST VERIFICATION

## CP362 STATUS: **BLOCKED**

CP362's defining precondition — *"PostgreSQL must be genuinely available.
DB-dependent suites must EXECUTE, not skip"* — does not hold here. The
checkpoint stopped at step 1, exactly as its own guard intends.

```
Executing platform : Linux container (NOT Windows)
PostgreSQL         : NOT REACHABLE — ECONNREFUSED 127.0.0.1:5432, not installed
DB suites executed : 0 of 82
Production build   : FAILED — Windows-provisioned node_modules
```

**No DB-backed verification is claimed.** The 82 money-path suites remain
NOT RUN, and nothing in this report should be read as evidence about deposits,
withdrawals, payouts, escrow, ledger, reconciliation, settlement, abandonment,
tournaments or wallets.

---

## A. PostgreSQL

| | |
|---|---|
| Service status | **cannot be queried** — `Get-Service postgresql-x64-18` is a Windows cmdlet; this is a Linux container |
| TCP 5432 | **NOT LISTENING** — ECONNREFUSED |
| Binaries | `psql`, `postgres`, `pg_ctl` — **none installed** |

Unchanged in cause since CP350-C: nothing is installed, installation is blocked
(uid 1001, `no_new_privs`), and the Windows host's instance is not routable —
no default route, and the SOCKS egress proxy refuses CONNECT to `localhost:5432`.

Step 1's `throw "PostgreSQL service is not running."` is the correct outcome.

## B. Real runner: **NOT RUN**

Step 5 was not executed. Running it would have produced the CP361 result again —
145 PASS / 0 FAIL / 82 SKIP — which is not DB-backed verification and would
have been misleading to present under a checkpoint whose purpose is to execute
those 82. Per the brief's own warning, *"a zero exit code alone is insufficient
evidence."*

For reference, the most recent **non**-DB-backed full-suite figures (CP361):

```
suites 227   PASS 145   FAIL 0   SKIP 82
asserts 10,457 passed   0 failed   115 skipped
```

## C. The previously-skipped 82

| | |
|---|---|
| Actually executed | **0** |
| Remain skipped | **82** |
| Why | PostgreSQL unreachable — a single, environmental cause |

No suite remains skipped for any independent reason. Every one of the 82 would
execute on a host with a live database; the CP359/CP360 guard normalization is
what makes them report honestly rather than fail.

## D. Money-path suites — **ALL NOT RUN, 0 assertions each**

Named individually rather than grouped, as required:

| Domain | Suites | Result |
|---|---|---|
| **Deposits** | DepositAccountingTest, DepositActivationReadinessTest, DepositDispositionBoundaryTest, DepositDispositionClosureTest, DepositEventLifecycleTest, DepositExecutionGateIntegrationTest, DepositExhaustionOperationsTest, DepositIdempotencyTest, DepositObservationWiringTest, DepositReconciliationTruthTest, DepositRecoveryOperationalTest | **NOT RUN** (11) |
| **Provider / payment** | ProviderDomainEvidenceTest, ProductionValidatorRegistrationTest, PaymentConcurrencyTest, PaymentCreditProcessorTest, PaymentEventFlowTest, PaymentEventIngestionTest, PaymentEventRecoveryTest, PaymentIntentTest, WebhookAuthenticityBoundaryTest, WebhookConnectionLifecycleTest, WebhookReplayDeliverySafetyTest, NetworkDestinationSafetyTest | **NOT RUN** (12) |
| **Withdrawals / payouts** | WithdrawalAccountingTest, WithdrawalCancelTest, WithdrawalReleaseTest, WithdrawalReviewServiceTest, WithdrawalRouteTest, WithdrawalSafetyGateTest, WithdrawalSchemaTest, WithdrawalServiceTest, PayoutExecutionSafetyTest, PayoutRecoveryWiringTest, PayoutRecoveryWorkerTest | **NOT RUN** (11) |
| **Compliance** | CommercialMoneyRailReadinessTest, ApprovalDriftOperatorReviewTest, AddressValidatorBoundaryTest, OperatorAuthorityServiceTest, + the 10 ProductionActivation/ProductionApproval suites | **NOT RUN** (14) |
| **Escrow / ledger** | FinancialEvidenceBoundaryTest, IngestionIdempotencyBoundaryTest, ExecutionIntegrationReadinessTest, WalletCreditTransactionTest, WalletLedgerHardeningTest | **NOT RUN** (5) |
| **Reconciliation** | ReconciliationAuditTest, ReconciliationDiscrepancyStoreTest, ReconciliationHttpTest, ReconciliationRunHistoryTest | **NOT RUN** (4) |
| **Settlement** | SettlementStatusGuardTest | **NOT RUN** (1) |
| **Abandonment** | AbandonmentSocketIntegrationTest, DoubleAbandonmentTest, MatchAbandonmentReaperTest, StrandedMatchTest, PlayingRehydrationTest, DuplicatePathPoolSafetyTest | **NOT RUN** (6) |
| **Tournaments** | TournamentAutoStartTest, TournamentE2ESmokeTest, TournamentFinalisationRecoveryE2ETest, TournamentMatchE2ETest, TournamentPostgresIntegrationTest, TournamentReconnectE2ETest, TournamentRestartRecoveryE2ETest | **NOT RUN** (7) |
| **Other DB-gated** | CancelWaitingMatchTest, WaitingMatchReaperTest, PlayerPresenceTest, PlaySocketIntegrationTest, ShutdownPresenceBarrierTest, TurnTimeoutTest, MatchmakingErrorPayloadTest, BrowserQaMatchmakingReachabilityTest, ControlPlaneRecoveryLongRunTest, ControlPlaneRecoveryReconciliationTest, ProductionControlPlaneRecoveryTest | **NOT RUN** (11) |

**Assertions executed across all money-path suites: 0.**

The three COMPLIANCE suites normalized in CP360 do run their non-DB sections
(392 / 432 / 288 assertions, 1 skipped each) — but their DB-dependent section is
the skipped one, so no DB-backed compliance behaviour is verified either.

## E. Physics

| Capture | Result |
|---|---|
| BEFORE DB run | recorded |
| AFTER DB run | **identical** |
| AFTER successful build | **DOES NOT EXIST** — the build failed |

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

**Exact equality across all three is NOT established** — there are two captures,
not three. The build-bracketed check has now failed to run in CP356, CP357 and
CP362, and remains the one physics question this environment cannot answer.

## F. Production content audit — **content only, no mtimes**

This is the one deliverable CP362 could produce properly, and it corrects the
method I used in earlier reports.

| File | Verdict (vs git HEAD) |
|---|---|
| `server/server.js` | differs **+1382 / −13** |
| `server/net/PlayerDisconnectGrace.js` | **IDENTICAL** |
| `server/services/MatchAbandonmentService.js` | **IDENTICAL** |
| `server/services/MatchSettlementService.js` | **IDENTICAL** |
| `src/game3d/gameplay/GameplayScene.js` | differs **+189 / −26** |
| `src/game3d/physics/PhysicsConstants.js` | **IDENTICAL** |

Both differing files carry **accumulated CP-series work predating CP362**, not
changes from this checkpoint — CP362 issued no write of any kind. Of
`server.js`'s +1382, only the ~25-line CP346-A `POOL_DISCONNECT_GRACE_MS` seam
is attributable to my work in this session; the remainder predates it and I do
not claim to account for it line by line.

The two money-critical services and the physics constants are **byte-identical
to HEAD** — the strongest statement available, and stronger than anything mtime
could support.

**Content baseline recorded for future checkpoints** (so the next audit can
compare content rather than timestamps):

```
6f41def62050190c1e43c23805ea5121ad44f964312955e2c58b0f1373cd11aa  server/server.js
6d9affedca4190c54f7594c8660005cd05d3e736a60a64d19695a73a832adb7d  server/net/PlayerDisconnectGrace.js
ce70f94b5f865717c1ff5ef08946916732eacb3146aa028a19ae7e9cd2a13ce7  server/services/MatchAbandonmentService.js
d420e08971227dd5932953438e34b2682a67c97470244141414617b8cd8ec4f7  server/services/MatchSettlementService.js
400391a7cebd8d08022b02dc039e09d88d8aaa8a754ac370bad8ef8cc549b5a7  src/game3d/gameplay/GameplayScene.js
add149d0317e05dfe7a4d4494069d7dbaeb228ae8288d1cb31aadf8f793e464a  src/game3d/physics/PhysicsConstants.js
```

`PhysicsConstants.js` cross-checks exactly: `add149d0…` is the same hash
`physics-digest.mjs --files` reports for it, confirming the digest hashes raw
file content and the file is untouched.

## G. npm audit

`npm audit` (all levels) → **found 0 vulnerabilities**.

## H. Engine.IO dependency tree

```
8ball-web@0.0.0
├─┬ socket.io-client@4.8.3
│ └─┬ engine.io-client@6.6.6
│   └── ws@8.21.1
└─┬ socket.io@4.8.3
  ├─┬ engine.io@6.6.11
  │ └── ws@8.21.1 deduped
  └─┬ socket.io-adapter@2.5.8
    └── ws@8.21.1 deduped
```

CP347 remediation intact: `engine.io@6.6.11`.

## I. Production build: **FAILED** — platform, not defect

```
error during build:
Error: [lightningcss minify] Cannot find module '../lightningcss.linux-x64-gnu.node'
exit=1
```

Same cause as CP356, re-confirmed in CP357: `node_modules` holds only
`lightningcss-win32-x64-msvc` and `@rolldown/binding-win32-x64-msvc`, both
present with their `.node` files. The Linux binding was never installed because
npm gates those packages on `os`/`cpu`. **No remediation attempted** — installing
it or running `npm install` is prohibited by this checkpoint and both were
avoided.

## J. Source modifications during CP362: **NONE**

No file was written — not production, not physics, not money logic, not tests,
not `package.json`, not `package-lock.json`. No dependency was installed.

The live DB-guard audit confirms CP359/CP360/CP361 still hold:
**0 live legacy guards.**

---

## Classification: **BLOCKED**

Of the thirteen required report sections, the three that constitute the
checkpoint's purpose — B (DB-backed runner), C (the 82 executing), D
(money-path evidence) — have **no evidence**, and E is unanswerable without a
successful build. A checkpoint whose precondition fails is BLOCKED, not PARTIAL.

What CP362 did establish: the production boundary, verified by **content** for
the first time, with a recorded hash baseline; the dependency tree; a clean
audit; and that the guard normalization still holds.

## Required next action

Run CP362 on the Windows host with PostgreSQL live on `localhost:5432`. Expect:

- **step 5** to execute the 82 and take substantially longer than the ~3-minute
  DB-less run; its result is the first real money-path evidence in this series.
- **step 11** to succeed — the win32 bindings are present.
- **step 12** to answer, finally, whether a *successful* build preserves the
  physics digests. CP356, CP357 and CP362 have all failed to reach it.

One caution on step 5: if any of the 82 now **fails** on a live database, that is
a real finding and must not be read as a guard-normalization regression — the
guards only affect the no-database path.

Unchanged blockers: no Windows shell available to me, no Chromium,
**CP350 still BLOCKED**.
