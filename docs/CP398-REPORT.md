# CP398 — CP397 WINDOWS/POSTGRESQL AUTHORITATIVE VERIFICATION

## CP398 RESULT: **BLOCKED**

CP398 asks for the authoritative result from Windows + PostgreSQL. This
environment is Linux, has no PowerShell, and port 5432 is closed — so by CP398's
own stop condition (*"If PostgreSQL is unavailable: report BLOCKED rather than
PASS"*), the answer is BLOCKED.

What I could do, I did: every CP397 assertion that does not need a database was
executed, and every DB-gated assertion I changed was evaluated as a predicate
against the live tree. **All of it confirms CP397, including the V8b prediction.**
But 17 affected suites self-skip here, and they include all four that assert the
posture shape and both CP393 closure suites.

Harness: `scripts/cp398-windows-verification.ps1`
Evidence: `docs/CP398-PREFLIGHT-20261003-174222.txt` (139 lines)

---

## Final report

```
CP398 RESULT:     BLOCKED

ENVIRONMENT:      Windows  : NO  — process.platform = linux, no PowerShell
                  Node     : v22.23.2   npm 10.9.8
                  PostgreSQL : NOT LISTENING (5432 ECONNREFUSED), no psql client
                  DB name  : .env sets DB_NAME=pool_platform  (see below)

TARGETED TESTS:   17 suites executed, 0 failures:
                    NetworkDirectionBoundaryTest       37/0
                    NetworkActivationReadinessTest     83/0
                    WebhookSignatureTest              108/0
                    NowPaymentsAdapterTest            102/0
                    NowPaymentsSignatureTest           33/0
                    MoneyIngressProviderDispatchTest   46/0 (3 DB skips)
                    DepositSafetyGateTest              97/0
                    MoneyRailReadinessTest             86/0
                    ProviderNetworkCompatibilityTest   82/0
                    PayoutProviderContractTest        104/0
                    ProductionIntegrationApprovalTest 106/0
                    ProductionOperationsTest           58/0
                    PaymentSecurityScannerTest         87/0
                    ReleaseEngineeringTest             54/0
                    TestRunnerParserTest               35/0
                    ProductionGateTest                 33/0
                    ScratchDatabaseTest                13/0

V8b:              collection map = {}  → MATCH (predicate evaluated; the
                  owning suite is DB-gated and NOT RUN)

DIRECTION CONTRACT:  VERIFIED behaviourally. readWorld asks its own list per
                  direction; an unnamed direction answers false, never PAYOUT;
                  the injected-contract wrapper distinguishes direction when a
                  list is injected; deposit- and payout-activation independent.

POSTURE CONTRACT: VERIFIED. `supportedNetworks` absent from both contracts;
                  depositSupportedNetworks / payoutSupportedNetworks present
                  alongside depositRail / payoutRail; counts independent.

CP393:            NOT RUN — all four suites DB-gated
NOWPAYMENTS:      5 of 10 executed and green; 5 DB-gated and NOT RUN
PAYOUT/WITHDRAWAL: PayoutProviderContractTest 104/0, MoneyRailReadinessTest 86/0;
                  WithdrawalSafetyGateTest and the withdrawal suites NOT RUN

FULL RUNNER:      NOT RUN. Partial sweep: 122 classified, 60 PASS, 62 SKIP,
                  0 FAIL — timed out at the ~175s tool ceiling.
BUILD:            NOT ATTEMPTED — npm ci here would replace your Windows
                  node_modules with Linux binaries
PHYSICS:          TEXT / CONST / SIM / COLLIDER = all MATCH
ACTIVATION:       DEPOSIT CLOSED / PAYOUT CLOSED
                  6 known networks, 0 supported in either direction
                  payout provider = NONE, implemented = false
KNOWN_NETWORKS:   exactly 1 declaration —
                  server/network/CanonicalNetworkDefinitions.js
SERVER/PAYMENTS:  32 entries, 0 subdirectories, no server/payments/network
INBOUND CLOSURE:  16 files, zero payout modules, NetworkRegistry absent
ADAPTER CLOSURE:  8 files, zero payout modules
GIT DIFF:         scripts/run-tests.mjs (tracked, +181/−37); server/network/ and
                  NetworkDirectionBoundaryTest.js untracked. Most CP39x files are
                  untracked in this repo, so git diff understates the surface —
                  the full list is in docs/CP397-REPORT.md.
PROTECTED FILES:  9/9 unchanged
```

## One thing I'd fix before you run the harness

**`.env` sets `DB_NAME=pool_platform` — the production database name.**

CP398 Phase 1 asks to verify the test database is not the production one, and
this is what that check is for. The suites do **not** use `DB_NAME`: each creates
a disposable scratch database via `scratchDatabaseName()`, and
`assertNotProduction()` is the tripwire. Both guards exist and name
`pool_platform` explicitly:

```
server/tests/support/scratchDatabase.js:59   FORBIDDEN_DATABASE_NAMES = ["pool_platform"]
server/config/environment.js:165             PRODUCTION_DATABASE_NAMES = ["pool_platform"]
```

`ScratchDatabaseTest` passes 13/0 here, so the tripwire works. So this is safe as
it stands — but it means that guard is the only thing between `npm test` and your
production database, and the harness therefore verifies it **first**, before any
DB-backed suite runs. I'd still rather you knew.

## The V8b prediction held

CP397 predicted the expected collection map would be `{}`. Evaluated against the
live tree:

```
collection map over the inbound closure = {}
```

CP393 had to name three static dispatch tables — `VALIDATORS`, `DISPOSITIONS`,
`TRANSITIONS`/`ACTORS` — because `NetworkRegistry` and the payout modules were in
the closure. They are not reachable from the route any more, so CP266's original
claim (*not one module-level collection anywhere in the closure*) is true again at
full scope.

The owning suite is DB-gated, so this is the predicate, not the suite. If it fails
on Windows, something is still reaching those modules — trace the import, don't
edit the test.

## One correction to my own CP397 reporting

A raw grep for `direction = "PAYOUT"` in `NetworkRegistry.js` returns **2 hits**,
which looks like the default survived. It did not — both are in comments
explaining its removal. The executable source has **0**, and the signature reads:

```js
export function isSupportedNetwork(value, { direction = undefined, allowlist = undefined } = {}) {
```

My CP397 report said the default was removed, which is true, but a reader
grepping to check would have seen two hits and reasonably doubted it. Worth
stating plainly: this is the comment-poisoning pattern I have been guarding tests
against all along, and I reproduced it in my own prose.

## What remains unverified, precisely

Seventeen suites, including **every assertion CP397 edited that I could not run**:

```
posture shape (4)   ProductionActivationChainIntegrityTest
                    ProductionActivationExecutionTest        O8 / O9
                    ProductionActivationHandoffTest
                    ProductionControlPlaneRecoveryTest
closure pins (2)    WebhookConnectionLifecycleTest           B10 / S1 / V8b / V8c
                    WebhookReplayDeliverySafetyTest          Q2 / Q2b / Q2c / Q2e
CP393 (2 more)      CommercialMoneyRailReadinessTest
                    WebhookAuthenticityBoundaryTest
registry pins (2)   AddressValidatorBoundaryTest
                    NetworkDestinationSafetyTest
money path (6)      DepositExecutionGateIntegrationTest, DepositIdempotencyTest,
                    IngestionIdempotencyBoundaryTest, PaymentEventStateMachineTest,
                    PaymentEventIngestionTest, PaymentCreditProcessorTest
withdrawal (1)      WithdrawalSafetyGateTest
```

## To produce the authoritative result

```
powershell -ExecutionPolicy Bypass -File .\scripts\cp398-windows-verification.ps1
```

Writes `docs\CP398-EVIDENCE.txt` and `docs\CP398-RUNNER.txt`. It follows the
CP364/CP392 discipline — `Continue` not `Stop`, classification read from the
runner's own output, credentials never printed, and the CP383 zero-file hash
guard. It checks the production-DB tripwire before touching a database, discovers
the payout suites by content rather than by a hard-coded list, extracts the V8b
line specifically, and compares against the CP392 baseline.

Expect, if CP397 is sound:

```
231 suites (CP397 adds NetworkDirectionBoundaryTest), 0 failed, 0 skipped
assertions up ~41 from 24,648  (+37 new suite, +4 WebhookSignatureTest L5r)
the six CP392 failures gone
V8b = PASS
no suite in RAN NO ASSERTIONS
```

One carried warning: **do not interrupt `npm ci`** — that is what broke
`node_modules` in CP348.

If it comes back clean, CP397 is verified and the next checkpoint is commercial
rather than structural: **CP399 — deposit activation input gate**, driven by
whichever of CP386's eight inputs arrives first. No payment network was
activated, and both rails remain closed.
