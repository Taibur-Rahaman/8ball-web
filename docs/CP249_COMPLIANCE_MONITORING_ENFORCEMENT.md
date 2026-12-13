# CP249 — Compliance & Transaction-Monitoring Enforcement Boundary

**Status: PASS**
**Date: 2026-09-23**
**Predecessor: CP248 — STATUS: PASS**

---

## 1. What CP249 was for

To define how externally supplied compliance and risk evidence affects
money movement — the technical boundary a future KYC/AML/sanctions and
monitoring integration plugs into.

**This is not a claim of legal compliance.** No vendor is selected or
contacted. No threshold, jurisdiction, age requirement or KYC policy is
invented. No rail is enabled. The posture at the end is bit-for-bit the
posture at the start (§8).

---

## 2. Phase 1 — what CP222 already does

Measured, not assumed. `EligibilityService.requireRealMoneyEligibility`
is already **the** guard, already fails closed at four heights, and is
called **exactly once per money action from exactly four places**:

| Action | Call site |
|---|---|
| `DEPOSIT_INTENT` | `paymentIntents.routes.js` |
| `WITHDRAWAL_CREATE` | `withdrawals.routes.js` |
| `TOURNAMENT_ENTRY` | `tournament.routes.js` |
| `MATCH_ENTRY` | `server.js` |

So the brief's Phase 8 questions — *does CP222 already require
compliance before paid matchmaking / tournament entry?* — answer
themselves: **yes, both.** CP249 therefore adds **no fifth guard
anywhere**, and the suite asserts that no route imports the aggregator
and that each route still calls the CP222 guard exactly once.

### The control inventory

| Control | Exists | Enforced | Prod configured | External dependency |
|---|---|---|---|---|
| Identity | yes | yes | no | vendor |
| Age | yes | yes | no | vendor |
| KYC | **no** | no | no | vendor + programme + legal |
| KYB | **no** | no | no | vendor + legal |
| AML | yes | yes | no | vendor + programme |
| Sanctions | yes | yes | no | vendor + list |
| PEP | **no** | no | no | vendor |
| Jurisdiction | yes | yes | no (allowlist `[]`) | legal |
| Geolocation | yes (`GEO`) | yes | no | vendor |
| Transaction monitoring | **no** | no | no | engine + thresholds |
| Self-exclusion | yes | yes | no | register |
| Responsible gambling | **no** | no | no | legal |
| Suspicious activity | **no** | no | no | legal |

"Exists" means the check is a member of CP222's vocabulary — not that
anything can answer it. Nothing populates any of them:
`loadComplianceRecord` returns null for every user,
`COMPLIANCE_POLICY_CONFIGURED` is false, and `DECISION_MAX_AGE_MS` is
null.

---

## 3. Phase 7 — the threshold census

Searched the whole repository. Classified every hit:

| Found | Classification |
|---|---|
| AML / velocity / suspicious-activity / risk-score thresholds | **none exist** |
| Daily / weekly / monthly limits | **none exist** |
| Age thresholds | **none exist** |
| Jurisdiction allowlist | `ALLOWED_JURISDICTIONS = []` — **REAL POLICY**, and it refuses everything |
| `MAX_ACTIVE_WITHDRAWALS = 3` | **REAL POLICY, operational** — bounds concurrent in-flight requests against a stuck rail; not a risk decision about a person |
| `UNITS_PER_USDT = 1000000` | unit scale, not a threshold |
| `threshold = 0.001`, `RECONCILE_THRESHOLD` | **physics/geometry** — unrelated |

`TRANSACTION_MONITORING = NOT_CONFIGURED` is preserved, and every one
of the twelve monitoring signals carries
`EXTERNAL_VERIFICATION_REQUIRED` rather than a number. That is a
refusal, not an omission: a number invented here would be
indistinguishable in the code from one a compliance officer set, and
the danger is not that it would be wrong but that nobody could tell it
was never right.

---

## 4. What CP249 built

Three pure modules — `node:crypto` between them and nothing else. No
database, no network, no filesystem, no environment, no clock of their
own; every freshness decision takes `now` from the caller.

### `ComplianceDecisionContract.js`

Six decision states, **only `PASS` satisfying**. Two differ from CP222
deliberately: `UNKNOWN → NOT_AVAILABLE` (better named for a boundary
that must explain itself), and `EXPIRED`, which is new.

`EXPIRED` exists because CP222 handles staleness once for the whole
record. That is right for a record-level policy and insufficient per
dimension: a sanctions screen from this morning and an identity check
from two years ago are not equally current, and collapsing them lets
the oldest evidence inherit the newest timestamp. `EXPIRED` is kept
distinct from `FAIL` because they are different facts with different
remedies — both refuse, but only one is a statement about the person.

Thirteen dimensions, chosen under one non-negotiable rule: **CP249's
set is a superset of CP222's eight**. `TERMS` is not in the brief's
list and is kept anyway, because dropping it would make this aggregate
weaker than the gate beside it.

Seven-rung provenance ladder, of which **four can never qualify** —
including `DOCUMENT_SUBMITTED`. That is Phase 14's point: a user
uploading a passport photograph is an *input* to KYC, not KYC. Treating
the upload as the evidence is how a KYC programme turns out to be a
file store.

Evidence records refuse personal data by name — no date of birth, no
passport number, no address, no IP. A compliance record says a check
was performed, by whom, when, with what result; the underlying document
belongs with the vendor that verified it, under that vendor's retention
policy, not scattered through this platform's logs.

### `ComplianceDecisionAggregator.js`

`PASS` only if **every** required dimension is `PASS`. Non-PASS states
are ordered by what the operator should *do*, not by severity: `FAIL`
outranks everything, because one failed sanctions screen is not
softened by twelve passes.

Worst-wins applies **within** a dimension too. Two sanctions screens,
one `PASS` and one `FAIL`, is a `FAIL` — taking the best of several
answers is how a screening programme becomes a search for a clean
result.

Verdicts are branded into a module-private `WeakSet`, so
`moneyMovementPermitted` cannot be satisfied by an object literal.
CP248 learned this when `payoutPermitted` fell to seven characters.

### `TransactionMonitoringContract.js`

Event and result vocabularies, a case lifecycle with **no
`AUTO_APPROVED`** and no path from `OPEN` to `RESOLVED` that skips
`REVIEW`, and the asymmetry the whole file is built around:

> `CLEAR` means *this brake is not applying*. It does not mean
> *proceed*. `monitoringPermits()` returns false, permanently.

Permission comes from the compliance aggregate. A `CLEAR` result with
no compliance evidence moves no money — asserted directly.

---

## 5. Two bugs I introduced and the tests that caught them

**GEOLOCATION was permanently unsatisfiable.** Its provenance floor was
set to `PLATFORM_INFERENCE`, which is also on the never-qualifying
list, so the floor could never be met. The aggregator found it on its
first full-evidence run: twelve dimensions supplied, one outstanding.

The mechanical fix was obvious, but the substantive one mattered more.
An IP lookup is defeated by a VPN — one click, no cost. Accepting it as
sufficient for a money gate would mean the geolocation control could be
turned off by the user it constrains. The floor is now
`VENDOR_VERIFICATION`: a vendor that does proxy and VPN detection.
`noFloorIsNeverQualifying()` and `everyDimensionIsSatisfiable()` now
assert the class of mistake.

**`payoutPermitted`'s twin, one layer up.** The aggregator's
`moneyMovementPermitted` was written branded from the start
*because* CP248 had already been caught by the field-read version.

---

## 6. The suite — 406 assertions, 0 failures

`server/tests/CommercialComplianceMonitoringTest.js`, sections A–T.

Four scanner defects in my own suite were found and fixed rather than
worked around:

- **A7** flagged `PERSONAL_DATA_FIELD` because the vendor pattern
  `persona` matched inside `PERSONAL`. A scanner firing on its own
  safety rail is the one false positive guaranteed to get it deleted.
  Word-bounded, with a control proving it still catches the vendor.
- **K5/L15** built an "inherited" field with `{field: undefined}` —
  which creates an *own* key, so the assertion tested nothing. Fixed
  with `delete`.
- **M15** scanned raw source for `MAX_ACTIVE_WITHDRAWALS`, which a
  CP249 comment legitimately discusses. Narrowed to executable text.
- **N15** asserted `NOT_IMPLEMENTED` on the error *message*; measured,
  the message reads "Payout rail is not implemented; refused: submit"
  and the machine-readable refusal is on `error.code`.

---

## 7. Mutation campaign — 93 mutants, 86 killed, 7 equivalents

Every non-equivalent mutant killed. **No mutant counted as killed
because the process crashed** — the harness classifies a run with no
assertion tally as `CRASH_NOT_KILL`; zero landed there, and zero were
`INVALID`.

### Four survivors that were real test gaps

Fixed by strengthening tests, never by weakening the contract:

- **MD01** — dropping the `satisfies()` test left `permitted` correct
  and `satisfied` a lie: every dimension listed as met, including the
  ones that were not. An operator reading that list would act on it.
- **ST06** — the length check is what stops an empty string, since
  `"".trim() === ""` passes the padding test. Without it an empty
  `subjectId` validated.
- **ID01 / ID02** — provenance and subject dropped out of evidence
  identity, so a weaker source could occupy the slot a stronger one
  earned, and one subject's evidence could answer for another's.

### Seven genuine equivalents, documented

| Mutant | Why |
|---|---|
| MD03 | `outstanding.length === 0` is implied by `overall === PASS` |
| MD04 | the empty-requirement guard is unreachable while every dimension applies to some subject kind |
| MD06 | an unknown subject kind yields `[]` from the filter anyway |
| PR01, PR10 | the never-qualifying guard and `\|\|`→`&&` are both already covered by rank arithmetic (`-1 >= floor` is false) |
| AG02 | `permitted` is only ever set true when the decision is `PASS` |
| MO16 | predicate→constant, where the threshold table is asserted directly per signal |

All are defence-in-depth, kept deliberately: each guards against a
future edit to the data the tests pin.

---

## 8. Final posture — unchanged

| Invariant | Measured |
|---|---|
| known networks | **6** |
| supported networks | **0** |
| production validators | **0** |
| providers / provider credentials | **0 / 0** |
| deposit rail / withdrawal send | **false / false** |
| compliance policy | **false** |
| jurisdictions | **[]** |
| transaction monitoring | **NOT_CONFIGURED** |
| all production control-plane tables | **0 rows** |
| external provider calls / real deposits / real payouts | **0 / 0 / 0** |
| subjects permitted today | **0** |
| aggregator wired into money routes | **false** |
| `payoutPermitted(any unverified destination)` | **false** |

### Physics — byte-identical to the Phase 0 baseline

```
add149d0…e464a  src/game3d/physics/PhysicsConstants.js
08a8bf85…c4644  src/game3d/gameplay/TurnController3D.js
```

### Security scan

Outbound HTTP **0** · compliance/chain SDKs **0** · bypass flags **0** ·
caller-controlled compliance fields **0** · compliance credential env
reads **0** · test module imported by production **0** · personal-data
literals in CP249 **0** · numeric thresholds in CP249 **0** · new alert
systems **0** · new operator authorities **0** · `npm audit` **0
vulnerabilities**.

### Gate with `NODE_ENV` unset

`severity: critical`, dev money endpoints live, and with the real
production database name the guard **refuses**. Preflight reports
`money gate: CLOSED` and `PREFLIGHT FAILED (1 configuration finding)` —
`PAYMENT_WEBHOOK_SECRET` unset, correct for a rail that is not
configured.

---

## 9. Regression

**199 suites — 195 PASS, 3 pre-existing SKIP, 1 FAIL, 17,641 assertions
passed, 52 skipped.**

CP249's suite: **406 passed, 0 failed.**

The single failure is the documented
`TournamentFinalisationRecoveryE2ETest` teardown/connection-leak race
characterised in CP247.1 — order-dependent, in the tournament suites'
own connection cleanup, and passing **101/0 standalone** on re-run. It
was not weakened.

Two pre-existing suites failed on CP249's code and were fixed
correctly rather than around:

- **`ComplianceEligibilityTest` N1** — the same `persona`-inside-
  `PERSONAL` false positive, now in CP222's own vendor scanner, tripped
  by the new `PERSONAL_DATA_FIELD` constants. Narrowed to `\bpersona\b`
  with an `N1-CONTROL` assertion proving it still catches the vendor
  Persona, still catches Onfido, and no longer catches the word
  "personal".
- **`WorkerLifecycleTest` I2** — my aggregator's `insertionPoint`
  string literally contained `provider.submit()`. The scanner is right
  to be strict: that string appearing anywhere is how a payout rail
  gets wired by accident. I reworded my string rather than relax the
  scanner.

---

## 10. The finding CP249 measured

CP222 guards the four points a **user** initiates. It does not guard
the two points the **platform** later acts on:

| Action | Insertion point | Gated | Reachable |
|---|---|---|---|
| `DEPOSIT_CREDIT` | `PaymentCreditProcessor`, before the wallet credit | **no** | **no** |
| `WITHDRAWAL_SUBMIT` | before the payout provider submit call | **no** | **no** |

Measured: neither `PaymentCreditProcessor`, `PaymentEventIngestion`,
`WithdrawalService`, `PayoutRecoveryWorker` nor `payoutProvider`
contains any reference to eligibility or compliance.

This matters because **compliance at initiation is not compliance at
execution**. A withdrawal created on Monday by a compliant user and
submitted on Friday is submitted by whoever that user is on Friday, and
sanctions lists change without notice.

Both paths are **currently unreachable** — `isIngestionConfigured()`
false, `depositProvider()` null, `isSendAvailable()` false,
`NullPayoutProvider.submit()` refusing with
`PAYOUT_PROVIDER_NOT_IMPLEMENTED`. No credit can arrive and no payout
can be submitted, so there is nothing to gate yet.

So CP249 **names the two actions with no call site** rather than
editing a live gate to guard code paths that do not exist, and asserts
`ungatedAndReachable === 0`. If either becomes reachable while still
ungated, money can move without a compliance decision — and that
assertion is what will fail.

Still outstanding, unchanged: destination ownership has a boundary and
no mechanism, so `payoutPermitted` is false for every input; no
monitoring engine exists; and legal compliance remains
`EXTERNAL_VERIFICATION_REQUIRED` — a module can record that evidence
exists, but it cannot manufacture the evidence or substitute its own
satisfaction for a regulator's.

---

## CP249 STATUS: PASS
