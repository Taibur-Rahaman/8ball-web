# CP257 — Exhausted Deposit Disposition Boundary

**Status:** PASS — DISPOSITION BOUNDARY SAFE
**Predecessor:** CP256 — PASS — EXHAUSTED DEPOSITS OPERATIONALLY VISIBLE
**Deposit rail:** NOT ENABLED · **Financial disposition policy:** NOT CONFIGURED

---

## 1. The question

CP256 made an exhausted deposit countable, aged and alerted on, and
left it financially unresolved. CP257 asks the next question:

> What durable operational state represents an exhausted legitimate
> deposit that requires human or external disposition, **without**
> granting an operator the ability to move money?

---

## 2. Phase 0 — CP256 frozen, measured

| | measured |
|---|---|
| deposit rail | `NOT_ENABLED` |
| `depositRail` / `depositNetwork` | `NOT_CONFIGURED` |
| exhaustion signal / metrics / alert | present |
| operator financial disposition | `NOT_CONFIGURED` |
| providers assessed / eligible | 0 / 0 |
| supported deposit / payout networks | 0 / 0 |
| `commerciallyMoneyRailReady` | `false` |
| `isAnyMoneyMovementEnabled()` | `false` |
| real deposits (`payment_events`, `deposit_intents`) | 0 / 0 |
| migrations | 32 |

---

## 3. Phase 1 — the infrastructure already existed, with one hole

Measured, not assumed. Everything a disposition lifecycle needs is
already in the repository and is generic:

| requirement | what already exists |
|---|---|
| state machine | `reconciliation_discrepancies.status` — OPEN → ACKNOWLEDGED → RESOLVED (CP186) |
| authority | `RECONCILIATION_OPERATOR` in `user_authorities` (CP188) |
| audit | `reconciliation_review_audit` — actor, action, when, from, to (CP195) |
| act vocabulary | `OPERATOR_ACT` + `NOT_OPERATOR_ACTS` (CP236) |
| closed reasons | six, none of which means "approved" (CP236) |
| money separation | `WITHDRAWAL_REVIEW_OPERATOR` exists and is **not in `GRANTABLE`** |

What did **not** exist was the ability to *store* a deposit finding.
CP257 proved that by calling it, not by reading code:

```js
openDiscrepancy({ code: "DEPOSIT_RETRY_EXHAUSTED", ... })
  -> { success: false, reason: "INVALID_DISCREPANCY" }
```

Refused for two independent reasons: `discrepancyIdFor` can key a
wallet or a withdrawal and a payment event is neither, and the type
CHECK admitted no `DEPOSIT_` value at all.

So since CP217, `DepositReconciliation` has produced real findings
that could never reach the table that gives a finding a lifecycle.
CP256 made the *backlog* visible — a count, an age, an alert — and
left the individual finding with no row, no acknowledgement, no audit.

---

## 4. What CP257 built

### Migration 033 — a fifth subject, not a second table

The brief says do not create a new table if an existing durable
mechanism is appropriate. It is appropriate. What was needed was the
same widening CP235 did for approvals and CP245 for control-plane
artifacts — the third time this exact wall has been hit:

- one column, `subject_payment_event_id`
- a **real foreign key** (unlike CP245's polymorphic subject, a
  payment event lives in one table, so no resolving trigger is needed)
- **one** type code, `DEPOSIT_RETRY_EXHAUSTED`
- a fourth branch on the shape CHECK, keeping all four mutually
  exclusive
- one index

The other six deposit codes were deliberately **not** admitted. They
are CRITICAL findings meaning money may be wrong *right now*; that is
an incident, and an incident does not belong in a queue whose correct
resolution is "somebody else has to act". Giving them an
acknowledge-and-close path would offer an operator a way to mark a
possible double-credit as *seen*.

A deposit finding names an **event and nothing else** — not a user.
CP255's K5 was silently filtering on `userId`, which is structurally
null on an uncredited event; the CHECK now makes that a rule rather
than an accident, and `DepositReconciliation` no longer passes the
column at all.

### `DepositDispositionContract.js` — pure, import-free

Separates the three concepts the brief requires be kept apart:

| axis | decided by | recorded in | means about money |
|---|---|---|---|
| **operational** | a `RECONCILIATION_OPERATOR` | `status` | nothing |
| **financial** | policy not in this repository | nowhere | everything |
| **compliance** | the CP250 gate, at execution time | nothing durable | a precondition, never a licence |

with five substitutions named as *not equivalent*, each proved
behaviourally rather than by reading the table.

---

## 5. Phase 3 — the minimum disposition: no new state

Two existing states already say the whole thing:

- **`ACKNOWLEDGED`** — a human has seen it, automatic processing has
  stopped, nothing has been decided. This *is*
  `REQUIRES_MANUAL_DISPOSITION`, and CP186 built it.
- **`RESOLVED` + `ACKNOWLEDGED_PENDING_EXTERNAL_ACTION`** — the
  operational report is closed and the underlying problem is not.
  CP236 wrote that reason for exactly this situation.

**CP257 added no state and no second state machine.** Inventing a
sixth status would have created a second vocabulary meaning what the
first already means, which is how two vocabularies drift apart.

One requirement *was* extended: a deposit finding now **owes a
resolution reason when closed**, as approval findings already do.
"The detection was wrong" and "this is real and somebody else must
act" are opposite facts about somebody's money, and a free-text note
cannot answer *how many exhausted deposits were closed as false
positives last quarter* — the question that catches a disposition
workflow quietly going wrong.

---

## 6. Phases 4–7 — authority, acts, bypass, requeue

**Authority:** `RECONCILIATION_OPERATOR`, measured against all five
requirements — durable, scoped, auditable, revocable, and **not**
environment-scoped, which is recorded as
`DISPOSITION_AUTHORITY_NOT_ENVIRONMENT_SCOPED` with the reason
written down rather than left to inference. **No generic
administrator was introduced**: the vocabulary is still exactly two
capabilities, and widening the *subject* a finding may name does not
widen the *capability* that reviews it.

**Acts:** VIEW, ACKNOWLEDGE, REQUEST_EXTERNAL_REVIEW,
RESOLVE_OPERATIONAL_FINDING — all of which the architecture already
supports. `REQUEST_EXTERNAL_REVIEW` adds no database verb; it is the
existing resolution with the existing reason.

CREDIT, REFUND, SETTLE, PAYOUT and COMPLIANCE_PASS are refused, each
with a named ground, and each added to `NOT_OPERATOR_ACTS` so the
absence is checkable in four places rather than merely true.

**Requeue:** unavailable, and named
`DEPOSIT_REQUEUE_NOT_AVAILABLE`. Resetting `attempt_count` is
forbidden outright; anything else needs a generation or epoch column
whose only consumer would be a path nothing is authorized to trigger,
for a rail that is NOT_ENABLED. Left for a checkpoint with a reason
to build it.

**Bypass:** twelve hostile review shapes, each on its own finding, so
one succeeding cannot make the rest pass as `STALE_DISCREPANCY_STATE`
— which is exactly how an earlier draft of that section fooled
itself.

---

## 7. Verification

| Phase | Result |
|---|---|
| Mutants | **64 designed, 64 killed, 0 survivors** |
| Tree after mutation | **clean — restore journal empty** |
| `DepositDispositionBoundaryTest.js` | **325 assertions, 0 failed** |
| Full regression | **208 suites, 0 failures** |
| Physics | **byte-identical** (all four hashes) |
| `npm audit --omit=dev` | **0 vulnerabilities** |
| ProductionGate / ProductionSecurityGate | **33 / 111 passed** |
| Migrations | **33** (009 still deliberately absent) |

### Seven holes the campaign found in CP257's own suite

Every one was a mutant surviving or crashing rather than dying, and
each fix is a real strengthening:

1. **AU01 crashed instead of failing.** A meaningless review
   authority refuses every review, so guarded reads threw before any
   tally printed. A crash is not a kill, so `one()` now returns `{}`
   for "no row" and the fixtures report rather than throw.
2. **HR05 — the off-by-one — crashed the same way**, through
   `openFor`. The most important mutant in the campaign was escaping
   through a fixture.
3. **AU08, AU10 survived.** `describeDispositionBoundary().authority`
   had no assertion, and a refusal ground rewritten to
   `PAYOUT_IS_AVAILABLE` satisfied a "is a long string" check — the
   assertion testing the *shape* of an answer instead of the answer.
4. **CO06, CO07, AD01, AD02, AD08 survived** — five instances of one
   hole: `every`-over-a-list passes when the list *shrinks*. Three
   lists are now pinned whole (`DISPOSITION_DOES_NOT_MEAN`,
   `REQUIRED_AUDIT_FIELDS`, `AUDIT_FORBIDDEN_FIELDS`).
5. **RC02 survived as a fixture-equivalence**, not a real one. Putting
   `userId: row.user_id` back looked harmless because every event in
   the suite had `user_id = null`. The database permits a FAILED row
   to carry one, so the distinguishing fixture existed and simply had
   not been built. It has been (section L8).
6. **RC07 survived on defence in depth.** The store's guard and
   migration 033's CHECK produce the *same* reason code, so the
   outcome assertion could not tell which was load-bearing. Now
   distinguished by whether any SQL was issued at all.
7. **HR06 and AU12 were invalid mutants** — a broken query arity and
   malformed JS — rebuilt so they change behaviour rather than crash.

### Tripwires narrowed, never relaxed

Sixteen assertions across eleven suites fired: migration censuses,
the reconciliation-module count, the discrepancy-type vocabulary, the
subject-column list, the index list, and CP236's forbidden-act list.
**All fired because they work.** Each was corrected in place with a
recorded justification; several were made *stronger* than they were —
CP236's `NOT_OPERATOR_ACTS` check was a count plus two names and is
now the whole list in order.

Two were re-pointed rather than renumbered: CP256's **F5–F8**
recorded the gap that CP257 closed. They were true when written and
are false now, by intent, so they now assert the closure — keeping
both the gap and its closing on the record.

One was a word-versus-operation error of the kind CP253 made and
CP256's own refund scan documents: `H3` scanned for the word
"requeue" and flagged the module whose entire purpose is to **deny**
it. Narrowed to a requeue *operation*, with a non-vacuity twin.

---

## 8. Outcome

```
EXHAUSTED_DEPOSIT_OPERATIONALLY_DISPOSABLE
FINANCIAL_DISPOSITION_NOT_CONFIGURED
DEPOSIT_REQUEUE_NOT_AVAILABLE
DISPOSITION_AUTHORITY_NOT_ENVIRONMENT_SCOPED
```

An exhausted legitimate deposit can now be **opened, acknowledged,
resolved and audited** by a scoped, revocable authority that cannot
move money. What ultimately happens to the funds remains
**undefined**, because policy has not defined it — searched for in
four independent places (documents, configuration, approved decision
records, code paths) and found in none.

The product can still truthfully report:

```
deposit rail                 = NOT_ENABLED
financial disposition policy = NOT_CONFIGURED
commerciallyMoneyRailReady   = false
```

---

**CP257 STATUS: PASS — DISPOSITION BOUNDARY SAFE**
