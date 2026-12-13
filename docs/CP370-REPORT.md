# CP370 — COMMERCIAL ACTIVATION READINESS MAP

## AUDIT COMPLETE — nothing activated

Evidence: `docs/CP370-COMMERCIAL-ACTIVATION-READINESS-MAP.txt` (68 lines).
Engineering evidence drawn from your Windows run,
`docs/CP364-EVIDENCE.txt` (2026-10-01 18:17).

```
Physics digests        : unchanged (all four)
Protected hashes       : all 6 identical to the CP362 baseline
Providers activated    : NONE
Networks enabled       : NONE
Compliance configured  : NONE
Secrets touched        : NONE — variable names only
```

---

## The map needs updating: 3 of the 4 engineering items are now closed

CP370's section 11 lists items 19–22 under "ENGINEERING / VERIFICATION" as open.
Your Windows run closed most of that category. From `CP364-EVIDENCE.txt`:

| # | Item | CP370 says | Actual |
|---|---|---|---|
| 19 | Deposit reconciliation verification | open | **VERIFIED** — `DepositReconciliationTruthTest` 356 passed, 0 failed |
| 20 | Withdrawal/payout reconciliation verification | open | **VERIFIED** — `WithdrawalReviewServiceTest` 58, `WalletLedgerHardeningTest` 186, `WithdrawalAccountingTest` 69, all 0 failed |
| 21 | Money operations runbook verification | open | **MOSTLY CLOSED** — `CP199_OPERATIONS_RUNBOOK.md` exists with §9 incident procedures; only deposit-rail procedures are absent, and those cannot be written until a deposit rail exists |
| 22 | Final end-to-end activation verification | open | **genuinely open — but it is not engineering.** It means moving real money through a real provider, so it belongs in the external category |

Supporting evidence, all from the Windows transcript:

```
PASS  DepositReconciliationTruthTest.js        356 passed, 0 failed
PASS  ReconciliationAuditTest.js                62 passed, 0 failed
PASS  ReconciliationDiscrepancyStoreTest.js     87 passed, 0 failed
PASS  ReconciliationRunHistoryTest.js           89 passed, 0 failed
PASS  ReconciliationHttpTest.js                 74 passed, 0 failed
PASS  ReconciliationReviewServiceTest.js        67 passed, 0 failed
PASS  WithdrawalReviewServiceTest.js            58 passed, 0 failed
PASS  WalletLedgerHardeningTest.js             186 passed, 0 failed
```

**979 assertions across the reconciliation and review controls, 0 failed,
against real PostgreSQL.** The detect → store → authorise → review → resolution
→ audit chain CP367 identified is now verified end to end, short of real money.

### Corrected dependency count

CP366 said 19 external/configuration, 3 engineering. Post-CP369-R2 it is
**21 external or configuration, 1 partial**:

- **11 external counterparty / policy** (items 1–11) — unchanged
- **7 configuration** (items 12–18) — unchanged
- **+1** item 22 moves from engineering to external
- **+2** items 19, 20 close
- **1 partial** item 21 — runbook exists; deposit-rail incident procedures pending the rail

**No engineering work now blocks commercial activation.**

## Activation matrix — verified, with one correction

All six networks confirmed present in `KNOWN_NETWORKS`
(`server/payments/NetworkRegistry.js`), alongside an `UNRESOLVED` sentinel:

| Network | KNOWN | Provider-compatible | Compliance-approved | ENABLED |
|---|---|---|---|---|
| USDT_TRON | YES | **NOT ASSESSED** | **NOT ASSESSED** | NO |
| USDT_ETHEREUM | YES | NOT ASSESSED | NOT ASSESSED | NO |
| USDT_BSC | YES | NOT ASSESSED | NOT ASSESSED | NO |
| USDT_POLYGON | YES | NOT ASSESSED | NOT ASSESSED | NO |
| USDT_SOLANA | YES | NOT ASSESSED | NOT ASSESSED | NO |
| USDT_ARBITRUM | YES | NOT ASSESSED | NOT ASSESSED | NO |

**Correction to the matrix's wording:** CP370 marks the middle columns
`UNKNOWN`. "Not assessed" is more accurate and materially different —
compatibility is not an open question awaiting investigation, it is
*unassessable* because no provider has been contracted.
`ProviderCompatibilityContract` requires a provider posture as input; with none,
`CAPABILITY_STATE` has nothing to evaluate. The distinction matters because
"unknown" invites someone to go and find out, whereas the real answer is that
the question cannot be posed yet.

## The four blockers — all still in force

```
DEPOSIT_RAIL_IMPLEMENTED            = false
DEPOSIT_RAIL_STATUS                 = "NOT_ENABLED"
SUPPORTED_DEPOSIT_NETWORKS          = Object.freeze([])
SUPPORTED_PAYOUT_NETWORKS           = Object.freeze([])
PAYOUT_PROVIDER_NOT_IMPLEMENTED     (payoutProvider.js:41)
WITHDRAWALS_UNAVAILABLE             (config/payments.js:151)
COMPLIANCE_POLICY_CONFIGURED        = false
ALLOWED_JURISDICTIONS               = Object.freeze([])
```

CP370's framing of these as *activation prerequisites rather than actions* is the
right one, and section 10's dependency chains are accurate.

## Destination ownership — intact

```js
existsImpliesOwnership    = () => false
validatedImpliesOwnership = () => false
```

Plus `database/migrations/021_immutable_withdrawal_destinations.sql`. Unchanged
through the Windows run — `source-changed-during-run = 0`.

This remains the invariant most at risk during activation. It will look like
onboarding friction the first time a user mistypes an address and support cannot
"just fix it". The reason it is correct is that a USDT payout to a wrong address
is unrecoverable, and inferring ownership from "the address looks valid" or "we
have seen it before" is exactly how that happens.

## Script notes

- **`SUPPORTED_WITHDRAWAL_NETWORKS` does not exist** — 0 hits. The real constant
  is `SUPPORTED_PAYOUT_NETWORKS`. Section 1 also greps `SUPPORTED_.*NETWORKS`, so
  it finds it anyway; the specific name is just dead.
- **Section 7 reads `.env`.** It correctly extracts names only. I did the same —
  no value reached the evidence file.
- Section 11's note that items are "dependency categories, not claims that a
  provider has been selected" is well put and worth keeping; the risk with a
  22-item list is that it reads as a work plan someone could start on Monday,
  when eleven of the items are contracts and legal decisions.

## Integrity

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

All six protected files hash-identical to the CP362 baseline — which has now
survived `npm ci`, a 227-suite DB-backed run, a production build and seven
browser specs on Windows.

---

## Where this leaves the project

**Engineering: done and verified.** 227 suites, 24,444 assertions, 0 failures
against real PostgreSQL. Terminal lifecycle, four reconnect paths, turn state and
mobile visuals pass on real D3D11. Clean install reproduces in 47 s. Build
succeeds. Physics frozen across all of it. Reconciliation, operator review and
resolution audit verified with 979 assertions.

**Commercial: blocked on decisions, not code.** Twenty-one of the twenty-two
dependencies are someone signing a contract, choosing a jurisdiction, setting an
age policy, selecting vendors, provisioning secrets, or approving an activation.
One is partial — deposit-rail incident procedures, writable once a rail exists.

The honest summary is that there is no longer an engineering task on the critical
path to taking real money. The next step is commercial: contract a deposit
provider and a payout provider, choose jurisdictions and compliance vendors, then
return here to populate the allowlists and walk the approval chain already
encoded in `ProductionApprovalContract` and
`025_production_approval_authorities`.

Nothing in CP370 activated, configured or changed anything.
