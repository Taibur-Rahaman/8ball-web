# CP368-R2 — SAFE TEST-ONLY MONEY VERIFICATION

## CP368-R2 CLASSIFICATION: **UNVERIFIED**

By the checkpoint's own rule: PostgreSQL is unreachable, so persistence-dependent
money assertions did not execute. Not FAILED — nothing that ran, failed.

Evidence: `docs/CP368-R2-POSTGRES-MONEY-VERIFICATION.txt` (112 lines).

```
PostgreSQL                        : NOT REACHABLE (ECONNREFUSED 127.0.0.1:5432)
Production modules executed       : 0
Money tests PASS (non-DB portions): 11 suites, 934 assertions
Money tests NOT RUN               : 35 suites, 0 assertions
Money tests FAILED                : 0
Physics digests                   : unchanged (all four)
Protected hashes                  : all 6 identical to CP362 baseline
Source changes                    : NONE
```

---

## The CP368 safety hazard is fixed — verified mechanically

CP368's section 9 would have executed 41 production money modules via bare
`node`. The new filter

```powershell
$_.Name -match '(^|\.)(test|spec)\.js$' -or $_.Name -match '(Test|Spec)\.js$'
```

was tested against this repository rather than assumed:

| Check | Result |
|---|---|
| Test files discovered | **259** |
| Production modules matched | **0** |
| Of CP368's 41 production modules, still matched | **0 of 41** |
| Money test files discovered | **52** |
| Support modules excluded (`MockPayoutProvider`, `RecordingPayoutSinks`, `moneyKeys`) | **all 3 excluded** |

`MatchSettlementService.js`, `WalletService.js`, `EscrowService.js`,
`WithdrawalService.js`, `PayoutRecoveryWorker.js`, `DepositReconciliation.js`,
`LedgerReconciliation.js` and the route modules are all correctly excluded. The
section 6 policy statement matches the behaviour of the section 3/5 code, which
is the part that matters.

Section 5 now only **lists** money tests; execution happens solely through
section 4's `npm test`. That is the right structure — the runner honours the
scratch-database discipline that direct `node` invocation bypasses.

## One discrepancy in the discovery count

**259 discovered, but `npm test` runs 227.** The difference is accounted for:

| | count |
|---|---|
| `.spec.js` Playwright files, outside the runner's `TEST_DIRS` | **31** |
| `databaseTest.js`, excluded by the runner's `NOT_SUITES` | **1** |

So 32 of the 259 discovered files are **not executed by section 4**. Of the 52
money tests section 5 lists, three are Playwright specs
(`cp344-active-match-reconnect.spec.js`, `cp345-ball-in-hand-reconnect.spec.js`,
`cp346c-post-terminal-reconnect.spec.js`) and require Chromium plus a database —
neither available here. Worth knowing so the inventory count is not read as a
coverage claim: listing a file is not running it.

## Money-safety results — 52 money tests via the harness

### PASS — 11 suites, 934 assertions, 0 failed

```
DepositSafetyGateTest              97     ReconciliationSignalTest          108
DevMoneyEndpointAuthTest           30     ReconciliationWiringTest          117
PayoutFoundationTest              106     ShotFailureContainmentTest         43
PayoutObservabilityTest            91     TournamentEscrowSecurityTest      155 (+23 skipped)
PayoutProviderContractTest        104     WalletApiSecurityTest              16
ReconciliationReviewServiceTest    67
```

### NOT RUN — 35 suites, 0 assertions

Every persistence-dependent money invariant: deposit idempotency and accounting,
deposit reconciliation truth, deposit disposition and closure, payout execution
safety, payout recovery wiring and worker, wallet credit transactions, wallet
ledger hardening, withdrawal accounting / cancel / release / route / schema /
service / safety-gate / review, settlement status guard, reconciliation audit /
discrepancy store / run history / HTTP.

### FAILED — 0

## Reconciliation safety — verified mechanically, not by reading the comment

`DepositReconciliation.js` claims at `:13-18` that it issues only SELECTs. I
checked rather than accepting it:

```
grep -cE "UPDATE |INSERT |DELETE "   →  1
grep -c  "SELECT"                    →  11
```

The single match is **line 16 — inside the comment that denies writes**:

> `// is a SELECT. There is no UPDATE, no INSERT against a money`

So: **0 actual write statements, 11 SELECTs.** The claim holds.

This is the same false-positive class as the CP352 scanner defect: a text search
for `UPDATE|INSERT|DELETE` is satisfied by prose denying them. Section 9 of this
script uses exactly that pattern on exactly this file, and would have reported a
write statement in a module that has none. Worth fixing to an anchored form such
as `^\s*(UPDATE|INSERT INTO|DELETE FROM)\b` or a check against the SQL template
literals only.

## Destination ownership invariant — intact

```js
server/payments/DestinationOwnershipContract.js:119  export const existsImpliesOwnership = () => false;
server/payments/DestinationOwnershipContract.js:120  export const validatedImpliesOwnership = () => false;
```

Both still `false`, and both are surfaced in the contract's reported posture
(`:604-605`) and re-exported (`:626-627`), so a change would be visible to
callers rather than silent.

## Integrity

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

All six protected files hash-identical to the CP362 baseline. No production
implementation was modified.

## Classification against the section 13 rule

| Condition for VERIFIED | Met? |
|---|---|
| 1. PostgreSQL reachable | **NO** |
| 2. DB-backed money tests execute through the harness | **NO** — 35 skipped |
| 3. Persistence-dependent assertions actually run | **NO** |
| 4. No production module executed as a test | **YES** — 0 of 41 |
| 5. No skip converted to a pass by exit 0 | **YES** — classified from runner output |
| 6. Physics digest unchanged | **YES** |

Conditions 4, 5 and 6 — the safety conditions — are satisfied. Conditions 1–3,
the verification conditions, are not.

**UNVERIFIED.**

## What remains

The script is now safe to run on Windows as written; the one change I would still
make is the anchored SQL pattern in section 9, so it does not report a write
statement that exists only inside a comment.

With PostgreSQL live, section 4 will execute all 35 NOT RUN suites and produce
the first real money-safety evidence in this series. The three Playwright specs
in the money inventory additionally need Chromium.

Unchanged: the four CP365 commercial blockers hold, 19 of 22 activation
dependencies are external or configuration, and **CP350 has still never run.**
