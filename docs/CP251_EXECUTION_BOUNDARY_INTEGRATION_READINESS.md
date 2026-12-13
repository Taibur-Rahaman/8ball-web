# CP251 — Execution Boundary Integration Readiness

**Status: PASS — INTEGRATION READY**
**Date: 2026-09-23**
**Predecessor: CP250 — STATUS: PASS**

---

## 1. Mission

Whether the real execution architecture can safely consume CP250's
compliance gate **later** without creating a bypass **now**.

No rail enabled, no provider added, no RPC, no credential, no approval,
no activation, no payout implemented. Physics byte-identical.

CP250 was re-verified rather than assumed: **306 assertions, 0
failures**, and the mutation tally re-read from its own log — **63
mutants, 56 killed, 7 equivalents, 0 crashes**.

---

## 2. Phase 1 — the deposit credit call graph, measured

```
PAYMENT_WEBHOOK_SECRET set
  → POST webhook route            (404 without the secret)
  → signature verified
  → payment_events row written
  → recovery sweep claims it      FOR UPDATE SKIP LOCKED
  → creditPaymentEvent(event, client)
       1. validateObservation     over STORED columns
       2. reference lookup
       3. deposit_intents         FOR UPDATE
       4. matchesIntent, currency, amount
     [ 4.5  CP250 EXECUTION GATE — the proposed position ]
       5. wallet.credit           ← IRREVERSIBLE
       6. intent → CONSUMED       guarded on ACTIVE
```

| Question | Measured answer |
|---|---|
| Who can call it? | One production caller: `server.js` passes it by name to `reapPaymentEvents` |
| HTTP / socket reachable? | No, and no |
| Webhook reachable? | Only indirectly — the webhook writes a row, the sweep credits it |
| Test-only? | No — production imported |
| Transaction? | The sweep's client; balance, ledger, intent and event in one |
| Before the credit? | Observation contract → reference → intent lock → match → amount |
| After the credit? | Intent → CONSUMED, guarded on ACTIVE |
| Already authenticated? | Yes, and re-checked over the stored columns |
| Idempotency enforced? | Three layers: SKIP LOCKED claim, row-locked intent guarded on ACTIVE, and a unique ledger index as final backstop |
| Compliance present? | **Absent from the entire chain** |

### Two independent gates keep it closed

1. `PAYMENT_WEBHOOK_SECRET` unset → webhook 404s → no event can exist.
2. `SUPPORTED_DEPOSIT_NETWORKS` empty → a **perfect** observation is
   refused with `NETWORK_UNSUPPORTED`.

Both measured directly, not inferred from comments.

---

## 3. Phases 2–3 — ordering and gate placement

Five **independent** controls: payment authenticity, event identity,
idempotency, amount validity, compliance. `substitutesFor(a, b)` is
false for every pair, asserted over the whole matrix.

**Authenticity strictly precedes compliance.** An unauthenticated event
must never reach a compliance decision — otherwise an attacker with an
unsigned event could learn something about a subject's compliance state.

The gate sits at **step 4.5**: after every payment control, immediately
before the first irreversible step. `gateIsNarrowestSafePosition()`
expresses that as a predicate rather than a comment.

### Why inside the transaction is safe

The usual objection is holding row locks across an external dependency.
It does not apply, and the reason is a property CP250 was built to have:
**the gate performs no I/O at all.** Evaluating it between the amount
check and the credit adds computation, not a dependency.

The *evidence* is a different matter, and the honest answer is that
there is nowhere to load it from — no compliance store exists. That is
recorded as `EXTERNAL_VERIFICATION_REQUIRED` rather than guessed.

---

## 4. Two errors this checkpoint found in its own work

### The harness had the ordering backwards

The first `gatedCredit` wrapper ran the gate **first**, then delegated
to `creditPaymentEvent`. Every assertion still passed — nothing was
credited either way.

The reason-level assertions caught it: an **unsigned** event was being
refused with `COMPLIANCE_NOT_PERMITTED`. That is exactly the ordering
Phase 2 forbids. An unauthenticated event had reached a compliance
decision, and the five controls were no longer independent.

Fixed by injecting through the **existing `deps.wallet` seam**.
`wallet.credit` is called at step 5 — after every payment control,
immediately before the money moves — so consulting the gate inside it
places it at exactly the proposed position, with no production edit.

### Assertions that could not name the control they protected

`credited === 0` is true whichever control refused. A mutant deleting
the observation contract's refusal survived, because the event was still
not credited — for a different reason the assertion could not see.

Now every refusal is asserted **by reason**, read from the stored
`failure_reason` for a **named event id** (reading "the newest row" was
ambiguous the moment a previous block left one behind).

---

## 5. Phase 4–6 — the real credit boundary

Not a mock. The actual `creditPaymentEvent`, a real wallet, a real
ledger row, on real PostgreSQL.

| Case | Result |
|---|---|
| Ungated sweep | **credits** — balance moves, one ledger row |
| Gated, compliance PASS | **credits** — identical outcome |
| FAIL / EXPIRED / REVIEW_REQUIRED / PENDING / NOT_AVAILABLE | **no credit, balance untouched, no ledger row** |
| Monitoring REVIEW with compliance PASS | **no credit** |
| Production allowlist | **rejects** even a perfect event |

Compliance does **not** replace payment safety — each refused *by its
own control*, asserted by reason: unsigned, unfinalised, wrong network
and an unsafe amount all by `OBSERVATION_REJECTED:*`; an unknown
reference by `UNKNOWN_REFERENCE`.

TOCTOU and idempotency at the real boundary: stale evidence refuses;
a replay with the *same* passing compliance does not credit twice; three
concurrent gated sweeps credit exactly once; and a FAIL followed by a
PASS on the same event credits once with consistent accounting — a
compliance refusal consumed nothing.

---

## 6. Phases 7–13 — the payout side

**The payout execution seam does not exist.** No production function
writes `SUBMITTED`; no `UPDATE` sets that status; the recovery worker
calls `lookup` only. Recorded verbatim as
`PAYOUT_EXECUTION_PROVIDER_ABSENT`, and no payout function was created.

Eight future dependencies, **none satisfied**. No single one authorizes
a payout — asserted for each individually, for every all-but-one subset,
for a list padded with unknown names, and for eight copies of one name.
Only the complete set would suffice, and `payoutAuthorizedToday()` is
derived from the table rather than returned as a constant.

Production approval, network activation and destination ownership are
each required and each independently sufficient to block. An operator
review is not in the dependency set at all.

The failure matrix covers both actions × every dependency × five states,
generated from the rule rather than written out. Reachability is kept
**separate** from the matrix, because the matrix describes a rule and
reachability describes the world — conflating them is how a matrix
starts implying a rail is available.

---

## 7. Mutation campaign — 61 mutants, 54 killed, 7 equivalents

Zero crashes counted as kills; zero invalid.

Three mutants targeted the **real** `PaymentCreditProcessor`, and two of
those survivors turned out to be genuine findings rather than gaps:

| Equivalent | Why |
|---|---|
| **CR01** | The `Number.isSafeInteger` guard is **unreachable via the sweep** — CP218's observation contract refuses an oversized amount first with `AMOUNT_NOT_INTEGER_UNITS`. Two layers, outer one winning. Pinned so that relaxing the outer layer changes the assertion. |
| **CR03** | The intent-consumption invariant fires only if the row changed under its own `FOR UPDATE` lock — unreachable by construction. |
| SA03 | The unknown-name filter is redundant given `every` over the real names |
| SA06, OR06, OR07, IC02 | Predicate→constant, where the underlying table is asserted entry by entry |

CR02 — deleting the observation contract's refusal — **was killed** once
the reason-level assertions existed.

---

## 8. Phase 15 — security scan

| Probe | Result |
|---|---|
| Injectable `payoutPermitted` / `compliancePassed` / `complianceApproved` / `destinationVerified` / `providerReady` / `networkEnabled` / `productionApproved` / `operatorApproved` | **0 each** |
| `SUBMITTED` writes in production | **0** |
| `provider.submit` calls in production | **0 executable** |
| `sendTransaction` / `broadcastTx` | **0** |
| Wallet debit for payout | **0** |
| Outbound HTTP | **0** |
| `npm audit` | **0 vulnerabilities** |

Three raw `provider.submit` matches exist — all three are comments
*stating that no such call exists*. Executable count is zero.

---

## 9. Regression

**201 suites — 198 PASS, 3 pre-existing SKIP, 18,134 assertions passed,
0 failed, 52 skipped.**

CP251's suite: **186 passed, 0 failed.**

The documented tournament teardown race did not reproduce this run; it
was not weakened. One suite reported `0 passed, exit 1` under database
pressure mid-sweep and passed **231/0** on re-run.

The five payments-inventory tripwires fired again when CP251 added a
module — working as designed — and each was **narrowed, never deleted**,
recording why the new contract is safe.

CP251's own suite also grew an application-pool close in its teardown:
dropping the scratch database with the app pool still open logged a
57P01 `FATAL` in a passing run, and a FATAL line in a passing suite is
exactly the output that teaches people to ignore output.

---

## 10. Final posture

| Invariant | Measured |
|---|---|
| known / supported networks | **6 / 0** |
| production validators | **0** |
| providers / credentials | **0 / 0** |
| deposit rail / withdrawal send | **false / false** |
| compliance policy | **false** |
| jurisdictions | **[]** |
| transaction monitoring | **NOT_CONFIGURED** |
| SUBMITTED writes / provider submissions / external payout calls | **0 / 0 / 0** |
| `payoutPermitted(unverified destination)` | **false** |
| commercially money-rail ready | **false** |

```
add149d0…e464a  src/game3d/physics/PhysicsConstants.js
08a8bf85…c4644  src/game3d/gameplay/TurnController3D.js
```

Gate with `NODE_ENV` unset: `severity: critical`, real-money database
**refused**, `money gate: CLOSED`, `PREFLIGHT FAILED`.

### Architectural posture

```
CP250 compliance gate        = CONTRACT_READY
deposit execution integration = READY_FOR_FUTURE_WIRING
payout execution integration  = PROVIDER_EXECUTION_SEAM_ABSENT
```

`PRODUCTION_EXECUTION_GATED` is named as a **forbidden** status, and a
mutant claiming it fails a test.

---

## 11. What this does not mean

CP251 passing does **not** make the project commercially money-rail
ready, and `commerciallyMoneyRailReady` reports `false`.

What it establishes is narrower and real: the deposit credit path has a
precisely located, independently verified position where the compliance
gate can go, reachable through a seam that already exists; the payout
path has no such position because the function does not exist; and
nothing about either can be authorized by any single dependency.

Still outstanding, unchanged: no provider, no enabled network, no
compliance vendor, no monitoring engine, no destination-ownership
mechanism, and no production approval.

---

## CP251 STATUS: PASS — INTEGRATION READY
