# CP250 — Execution-Time Compliance Gate & TOCTOU Protection

**Status: PASS**
**Date: 2026-09-23**
**Predecessor: CP249 — STATUS: PASS**

---

## 1. The invariant

> Passing compliance when an action is **initiated** must not
> authorize platform-controlled money movement **later**.

CP249 measured why this matters: CP222 guards the four points a *user*
initiates, and nothing guards the two points the *platform* later acts
on. A withdrawal created on Monday by a compliant user would be
submitted on Friday by whoever that user is on Friday, and sanctions
lists change without notice.

---

## 2. Phase 2 — the measurement that decided the architecture

The brief asked whether the execution decision should be persisted or
computed, and warned against creating a snapshot merely because it is
convenient. The measurement answers it, and the answer is stronger than
"computed":

**No table anywhere records a compliance decision.**

| Table | Columns | Compliance-related |
|---|---:|---|
| `withdrawals` | 20 | **none** |
| `payment_events` | 20 | **none** |
| `deposit_intents` | 10 | **none** |
| `withdrawal_destinations` | 7 | **none** |

Not one compliance, KYC, AML, sanctions, eligibility, jurisdiction,
risk or monitoring column between them. There is no evidence store,
`loadComplianceRecord` returns null for every user, and CP249's
decision is time-sensitive by construction.

So CP250 creates no snapshot — and not merely because none is needed.
**Storing the decision *is* the hazard.** A column holding
`compliance: PASS` is a stale authorization waiting for an execution
path to trust it, and the day sanctions change it becomes a lie that
money moves on. The absence of that column is a safety property, and
CP250 preserves it.

That also disposes of Phase 10 honestly: **no `FOR UPDATE` is added.**
There is no row to lock, no version to check and no snapshot to
re-read. A lock here would imply a stored decision that does not exist
and would protect a column whose absence is the actual guarantee.

---

## 3. Phase 1 — the two execution points, measured

### Deposit credit — the seam exists

```
creditPaymentEvent(event, client, deps)
  server/payments/PaymentCreditProcessor.js:182
```

Called by `PaymentEventRecovery` by reference, mid-transaction on the
sweep's client. Lock order `payment_events → deposit_intents →
wallets`, all `FOR UPDATE`. The contract is already enforced at the
durable boundary rather than at the route — CP218's reasoning, which
CP250 inherits. The `deps` object is an existing injection seam
carrying `wallet`, `hash` and `networks`.

### Payout submission — the seam does not exist

Stronger than "ungated". Measured:

- No production function anywhere writes a withdrawal to `SUBMITTED`.
- No `UPDATE ... SET status = 'SUBMITTED'` exists.
- `PayoutRecoveryWorker` calls `provider.lookup` only; its own header
  says there is no submit call in the file, and that is true.

So the finding is recorded verbatim as **`PAYOUT_EXECUTION_PROVIDER_ABSENT`**
rather than inventing a function to gate.

---

## 4. `ExecutionComplianceGate.js`

Pure — imports the three CP249 compliance modules and nothing else. No
database, no network, no filesystem, no environment, no clock of its
own, no payments import, no provider call, no wallet write.

### How a stale decision is made unusable

**The gate does not take a decision. It takes evidence and decides at
`now`.** There is no verdict parameter to go stale.

A caller *may* also supply a previously-issued verdict, and that path
is deliberately hostile to itself: the verdict must be CP249-branded,
and the gate re-computes from the evidence anyway and refuses if the
two disagree. A verdict is a cross-check, never an authorization.

### Four separate facts

Compliance, monitoring, destination ownership and jurisdiction are
checked independently and reported independently. A `PASS` in one is
never a `PASS` in another:

| | Deposit credit | Payout submission |
|---|---|---|
| Compliance | required | required |
| Monitoring | required | required |
| Jurisdiction | required | required |
| Destination ownership | not applicable | **required** |

Ownership is delegated to CP248's `payoutPermitted` rather than
re-derived: a second opinion about ownership is a second thing to
disagree with the first.

### Refusals say nothing about the person

No refusal code names a compliance dimension — there is no
`SANCTIONS_HIT` or `KYC_FAILED` anywhere in the file, and a sanctions
failure and an AML failure produce byte-identical refusals. The codes
*are* specific about the platform's own state (evidence expired,
verdict stale, monitoring unavailable), because that is operational
information about the system rather than about a person.

---

## 5. TOCTOU, tested in four directions

| Scenario | Result |
|---|---|
| PASS at creation, FAIL at execution | **REFUSED** — `VERDICT_STALE` |
| Same, with no verdict supplied | **REFUSED** — `COMPLIANCE_NOT_SATISFIED` |
| FAIL at creation, PASS at execution | **REFUSED** — `VERDICT_STALE`; the current state is what is used |
| Same evidence, later clock | **REFUSED** — `COMPLIANCE_EXPIRED` |

A stale PASS verdict cannot rescue *any* failed dimension, and cannot
rescue missing evidence. The last row is the purest form: nothing
changed except time, and the answer changed.

---

## 6. The suite — 306 assertions, 0 failures

`server/tests/ExecutionComplianceGateTest.js`, sections A–Z.

**Section Z exists because the brief demanded it.** It would be easy to
write a gate that refuses everything and a suite that only asserts
refusals — every other assertion would still be green while the gate
was a constant `false`. Z proves the gate genuinely *decides*: the
permitted path is reachable for both actions, removing exactly one fact
flips permit to refuse, the ownership injection and the clock are both
genuinely consulted, and the suite exercised both outcomes.

Section T runs the full 2×2 on compliance × ownership and asserts not
just the outcomes but that each refusal **names the right cause** —
compliance-YES/ownership-NO must not blame compliance.

---

## 7. Mutation campaign — 63 mutants, 56 killed, 7 equivalents

Every non-equivalent mutant killed. **No mutant counted as killed
because the process crashed** — zero landed in `CRASH_NOT_KILL`, zero
were `INVALID`.

### Two survivors that were real test gaps

- **TC06** — evaluating monitoring with no clock makes every expiring
  CLEAR read as `EXPIRED`: *stricter*, and therefore invisible to a
  suite that only ever asserts refusals. Closed with an assertion that
  a future-dated expiry must **permit**.
- **TC07** — a throwing aggregator yielding `PASS` survived because
  jurisdiction happened to refuse for an unrelated reason and the suite
  could not tell the two apart. Closed by asserting
  `EVALUATION_FAILED` is raised *and* is the only refusal.

### Seven genuine equivalents, documented

| Mutant | Why |
|---|---|
| AF02 | `permitted === true` is only ever set on an issued PERMITTED result |
| ST01, ST02, ST04, ST05 | four layers of defence-in-depth on the request shape; removing any one leaves the others refusing with the same code |
| PW12, PW13 | predicate→constant where the seam table is asserted row by row |

---

## 8. Final posture — unchanged

| Invariant | Measured |
|---|---|
| known / supported networks | **6 / 0** |
| production validators | **0** |
| providers / credentials | **0 / 0** |
| deposit rail / withdrawal send | **false / false** |
| compliance policy | **false** |
| jurisdictions | **[]** |
| transaction monitoring | **NOT_CONFIGURED** |
| all 12 production control-plane tables | **0 rows** |
| real deposits / payouts / provider calls | **0 / 0 / 0** |
| execution seams wired / reachable | **0 / 0** |
| executions permitted today | **0** |
| `payoutPermitted(unverified destination)` | **false** |

### Physics — byte-identical to the Phase 0 baseline

```
add149d0…e464a  src/game3d/physics/PhysicsConstants.js
08a8bf85…c4644  src/game3d/gameplay/TurnController3D.js
```

### Security scan

Caller-controlled compliance / monitoring / jurisdiction / ownership
**0** · stale-PASS reuse or verdict cache **0** · direct payout or
provider call in the gate **0** · activation or enablement call **0** ·
environment bypass in the gate **0** · outbound HTTP **0** · bypass
flags **0** · `npm audit` **0 vulnerabilities**.

Seven hits for "test hook" are the *definitions* of CP220/CP222's
test-only seams plus CP242/CP245's own denylists naming them in order
to refuse them. **Zero production modules import one**, and CP250 added
none — the scan hit its own safety rails, the same way CP249's vendor
scanner hit `PERSONAL_DATA_FIELD`.

### Gate with `NODE_ENV` unset

`severity: critical`, dev money endpoints live, real-money database
**refused**. Preflight: `money gate: CLOSED`, `PREFLIGHT FAILED (1
configuration finding)`.

---

## 9. Regression

**200 suites — 196 PASS, 3 pre-existing SKIP, 1 FAIL, 17,947 assertions
passed, 52 skipped.**

CP250's suite: **306 passed, 0 failed.**

The single failure is the documented
`TournamentFinalisationRecoveryE2ETest` teardown/connection-leak race
from CP247.1 — order-dependent, in the tournament suites' own cleanup,
passing **101/0 standalone**. It was not weakened. One further suite
reported `0 passed, exit 1` mid-sweep under database pressure and
passed **151/0** on re-run.

---

## 10. The honest headline

The brief was explicit: do not claim execution-time compliance is
"implemented" while the execution path is unreachable.

```
CONTRACT_READY              ← what CP250 achieved
PRODUCTION_EXECUTION_GATED  ← what CP250 did NOT achieve
```

`describeExecutionPosture().status` reports `CONTRACT_READY`, and both
seams record `wired: false, reachable: false`:

- **`DEPOSIT_CREDIT`** — the seam exists (`creditPaymentEvent`, with a
  deps object already carrying injectable defaults), the gate's
  contract is compatible with it, and it is **not wired**:
  `EXECUTION_GATE_READY_BUT_NOT_WIRED_TO_UNREACHABLE_PRODUCTION_PATH`.
  Wiring a gate into a path no verified event can reach would be
  coverage theatre, and `PaymentCreditProcessor` was not modified.
- **`WITHDRAWAL_SUBMIT`** — there is no function to wire:
  `PAYOUT_EXECUTION_PROVIDER_ABSENT`.

No production module imports the gate. No route imports it. `server.js`
does not import it. That is asserted, not assumed.

What CP250 delivers is a boundary that is ready, proven to decide, and
proven not to be fooled by a decision that has gone out of date — sitting
beside two execution paths that do not yet exist to guard.

---

## CP250 STATUS: PASS
