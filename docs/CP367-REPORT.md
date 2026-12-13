# CP367 — SEAM VERIFICATION & RECONCILIATION AUDIT

## AUDIT COMPLETE — and it overturns two of my own CP366 conclusions

Audit-only; executed here. Evidence:
`docs/CP367-SEAM-VERIFICATION-AUDIT.txt` (184 lines).

```
Physics digests       : unchanged (all four)
Protected hashes      : all 6 identical to the CP362 baseline
Source changes        : NONE
Secrets in evidence   : NONE — variable names only
```

---

## Corrections to CP366

CP366 classified three items as "CODE WORK REMAINING". Verified against actual
modules, **two of those classifications were wrong and the third was
overstated.**

| CP366 said | CP367 finds |
|---|---|
| DEPOSIT_RECONCILIATION — needs verification | **IMPLEMENTED** — `server/reconciliation/DepositReconciliation.js` (CP217) |
| WITHDRAWAL_RECONCILIATION — needs verification | **IMPLEMENTED** — `server/wallet/LedgerReconciliation.js`, 32 withdrawal/payout references |
| PRODUCTION_RUNBOOK — **MISSING** | **EXISTS** — `docs/CP199_OPERATIONS_RUNBOOK.md`, 418 lines, with a §9 incident-procedure section |

### How I got the runbook wrong

CP366 claimed "no end-to-end money-operations runbook covering deposit failure,
payout failure, reconciliation discrepancy and incident response." The runbook
has:

```
## 4. Backup                        ## 8. Disaster recovery
## 5. Restore - the dangerous one     ### Database failure
## 6. Restore rehearsal               ### Application failure
## 7. RPO / RTO                       ### Server loss
                                      ### Post-restore checks
## 9. Incident procedures
   ### A. Database down               ### D. Stranded match
   ### B. Reconciliation persistence failure
   ### C. Reconciliation discrepancy  ### E. Withdrawal REVIEW_REQUIRED
                                      ### F. Server crash
```

Three of the four topics I said were missing are covered: reconciliation
discrepancy (C), incident response (§9 entirely), withdrawal review (E).

**The method error is worth naming.** I searched for phrases I had invented —
"deposit failure", "payout failure", "incident response" — rather than the
repository's own vocabulary. The only files matching those literal strings are
my own CP366 report. A grep for invented terminology measures my phrasing, not
the codebase, and I presented the null result as a gap. The repo's vocabulary is
`REVIEW_REQUIRED`, `discrepancy`, `stranded`, `RPO / RTO`.

### What is genuinely missing from the runbook

Deposit-rail incident procedures: provider outage, stuck/unconfirmed deposit,
exhausted deposit disposition. There is architecture for these
(`CP255_DEPOSIT_RECOVERY_OPERATIONAL_SAFETY.md`,
`CP256_EXHAUSTED_DEPOSIT_OPERATIONS.md`,
`CP257_DEPOSIT_DISPOSITION_BOUNDARY.md`) but no §9-style operator procedure.
That is consistent and not alarming: **the deposit rail is not implemented**, so
there is nothing to operate yet. It becomes a real gap at the moment a deposit
provider is contracted, not before.

## The architectural finding that matters most

`DepositReconciliation.js` is **deliberately detection-only**:

> `// ---- IT MOVES NO MONEY, AND CANNOT ----`
> `// This module imports no wallet service. Every statement it issues`
> `// is a SELECT. There is no UPDATE, no INSERT against a money`
> `// table, no credit, no reversal and no repair path - deliberately,`
> `// and per CP217 Phase 11: reconciliation that can silently correct`

It compares the four records a deposit touches — `deposit_intents` (what was
promised), `payment_events` (what the provider claimed), `wallet_transactions`
(what the ledger wrote), `wallets` (the balance itself).

**The consequence:** a detected discrepancy *cannot* be auto-repaired. Every one
requires an operator. That makes the review path load-bearing rather than
optional, and it is built:

| Component | State |
|---|---|
| `ReconciliationReviewService.js` | 8 exports |
| `WithdrawalReviewService.js` | 3 exports |
| `ReconciliationDiscrepancyStore.js`, `ReconciliationRunStore.js`, `ReconciliationAuditStore.js` | present |
| `016_reconciliation_discrepancies.sql`, `017_reconciliation_runs.sql`, `018_reconciliation_review_audit.sql`, `024_resolution_reason.sql` | present |
| `ReconciliationAuthority.js` | `WITHDRAWAL_REVIEW_OPERATOR` capability |
| Runbook §9-C, §9-E | procedures for discrepancy and withdrawal review |

So the control is complete end to end: **detect (read-only) → store → authorise
→ operator review → recorded resolution reason → audit**. Deliberately no
automatic repair anywhere in it. That is the right design for real money, and it
is the single strongest thing I have found in this codebase.

## Withdrawal reconciliation detail

`LedgerReconciliation.js` tracks the withdrawal payout lifecycle introduced by
migration 012 and documents the false-positive traps it had to avoid:

- a `RESERVED` withdrawal moves available into locked and records itself, so a
  naive check reads a correctly-reserved withdrawal as `LOCKED_MISMATCH`
- an in-flight payout reads the same way
- `PAID` means locked was consumed when the payout landed
- a *future* withdrawal state that leaves money in locked would reintroduce the
  same false positive

That last point is a maintenance hazard worth carrying forward: adding a
withdrawal state without updating `LedgerReconciliation` will produce phantom
mismatches on real money.

## Protected invariant — intact

```js
server/payments/DestinationOwnershipContract.js:119  export const existsImpliesOwnership = () => false;
server/payments/DestinationOwnershipContract.js:120  export const validatedImpliesOwnership = () => false;
```

Unchanged. Combined with `021_immutable_withdrawal_destinations.sql`, the system
still refuses to infer that a valid or previously-seen address belongs to the
user.

## Revised classification

| Seam | Status |
|---|---|
| Deposit reconciliation | **IMPLEMENTED**, unverified against PostgreSQL |
| Withdrawal/payout reconciliation | **IMPLEMENTED**, unverified against PostgreSQL |
| Operator review & resolution | **IMPLEMENTED**, unverified against PostgreSQL |
| Money-operations runbook | **EXISTS**; deposit-rail procedures pending the rail itself |

**All three CP366 "code work" items collapse into one blocker: none of it has
ever been executed against a database.** The suites exist —
`DepositReconciliationTruthTest`, `ReconciliationAuditTest`,
`ReconciliationDiscrepancyStoreTest`, `ReconciliationRunHistoryTest`,
`ReconciliationHttpTest`, `ReconciliationReviewServiceTest`,
`ReconciliationWiringTest`, `ReconciliationSignalTest` — and the DB-dependent
ones are all NOT RUN.

So the engineering position is better than CP366 implied: there is **no known
missing money-safety code**. There is unverified money-safety code.

## Script notes

- **`server/contracts/` does not exist.** Sections 02, 03 and 04 search it for
  deposit/withdrawal state transitions and would return nothing. The contracts
  live in `server/payments/`, `server/compliance/`, `server/audit/`,
  `server/reconciliation/` and `server/operations/`.
- **All six test candidates in section 10 are not found.** Real names differ:
  `DepositReconciliationTruthTest.js`, `WalletLedgerHardeningTest.js`,
  `WalletCreditTransactionTest.js`, `TournamentEscrowSecurityTest.js`. Section
  10 would execute nothing and print six `TEST_NOT_FOUND` lines.
- **Section 11's classifier accepts any text match.** `rg "deposit.*recon"`
  returning a single comment is enough to print
  `IMPLEMENTED_BUT_UNVERIFIED_OR_PARTIALLY_VERIFIED`. It happens to reach the
  right answer here, but only by luck — a doc filename alone would satisfy it.
  I verified from module existence and exports instead.
- **Section 09 reads `.env`.** I extracted variable **names only**; no value was
  written to the evidence file.

## Integrity

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

All six protected files hash-identical to the CP362 baseline.

## Conclusion

No provider enabled, no network enabled, no compliance policy enabled, no money
movement enabled, no physics touched, no source changed.

The commercial boundary is unchanged: 19 of 22 dependencies are external or
configuration, and the four CP365 blockers hold. What has changed is my read of
the engineering side — the reconciliation and operator-review controls are
**built and coherent**, not missing. Their status is *unverified*, and that
reduces to the same single blocker as everything else outstanding:
**no PostgreSQL has ever executed them.**

Still needing your Windows host: the 82 DB-backed suites (reconciliation and
review among them), the three-way physics digest after a successful build, and
the browser matrix — **CP350 has still never run.**
