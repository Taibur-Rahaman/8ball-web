# CP255 — Deposit Retry & Recovery Operational Safety

**Status: PASS — DEPOSIT RECOVERY OPERATIONALLY SAFE**
**Date: 2026-09-24**
**Predecessor: CP254 — PASS — DEPOSIT LIFECYCLE SAFE**

```
deposit rail = NOT_ENABLED
real deposits = 0
external calls = 0
commerciallyMoneyRailReady = false
```

**CP255 changed no production file.** A checkpoint that had to
modify the thing it verifies would be reporting on its own work.

---

## 1. The worker, traced

```
reaperTimer (60s, single scheduler, overlap refused)
  → reapPaymentEvents
  → BEGIN
  → SELECT ... FOR UPDATE SKIP LOCKED LIMIT 1
       WHERE status = ANY(RETRYABLE)
       AND received_at < NOW() - grace
       AND id <> ALL(in-flight)
       AND attempt_count < 12
       ORDER BY attempt_count ASC, received_at ASC
  → creditPaymentEvent(event, client)      ← same client
       → payment controls → CP250 → wallet.credit
  → UPDATE status + attempt_count + stamp
  → COMMIT
```

One scheduler, one event per transaction, one client throughout.
`reaperRunning` refuses an overlapping tick rather than queueing
it.

---

## 2. The ceiling, walked

Thirteen consecutive refusing sweeps on one event:

| Sweep | Attempts | Credit |
|---|---|---|
| 1–12 | climb 1 → 12 | none |
| 13 | **stays 12** | none |

Boundary checked exactly: `attempts = 11` is selected and
credits; `attempts = 12` is not; `attempts = 17` is not. A
*permitting* sweep cannot revive an exhausted event either,
because the ceiling lives in the `SELECT`, not in the outcome.

**An exhausted event is left `FAILED`, not `REJECTED`.** It is
out of attempts, not permanently invalid — a deposit that
arrived and could not be evaluated is not a deposit that was
refused on its merits, and collapsing those two would lose the
distinction CP254 spent a checkpoint establishing.

---

## 3. What an attempt actually counts

Measured, not assumed: **completed evaluations**.

The increment lives in the outcome write and in the separate
thrown-processor writer, never at selection. A thrown processor
consumes an attempt; a crash before the outcome write does not,
because everything between `BEGIN` and `COMMIT` is rolled back.

That is the right direction for an infrastructure blip — a
network wobble should not burn a customer's deposit attempts —
and it means **the ceiling alone is not crash-loop protection**.
Ordering fairness is, and Section J measures it rather than
trusting the comment above the query.

---

## 4. Concurrency

Independent connection pools, real races:

| Workers | Result |
|---|---|
| 2 | one credit |
| 4 | one credit |
| 8 | one credit |
| 8, refusing gate | no credit, counter ≤ ceiling |
| 6 racing for the **last** attempt | one credit, counter ≤ ceiling |
| 6 racing, refusing | no credit, counter stops **at** ceiling |

And with compliance disagreeing mid-race — one worker FAILing,
one PASSing, one FAILing — at most one credit, and `CREDITED`
if and only if the ledger says so.

---

## 5. Crashes

| Injection | Result |
|---|---|
| throw **before** `wallet.credit` | no money, event retryable, credits on restart |
| throw **after** `wallet.credit` | **the credit rolls back with it** |
| `pg_terminate_backend` mid-transaction | all-or-nothing; balance, ledger and intent agree |

The crash-after-credit case deserves its name. There is no
window in which money moved and the event does not say so,
because the processor runs inside the sweep's transaction — so
the "already-finalized financial effect" the brief asks about
cannot exist half-way. The restart then credits exactly once,
and a further restart does not double.

The torn-connection test terminates the worker's own backend by
pid, from another connection, while its transaction is open.
Either the whole transaction committed or none of it did.

---

## 6. Stale workers and tampering

A stale worker cannot re-credit, cannot walk `CREDITED`
backwards, and cannot inflate the attempt count — because the
thrown-processor writer carries `AND status = ANY(retryable)`.

Four tampering routes were driven directly against the database:

```
CREDITED → FAILED      CREDITED → RECEIVED
REJECTED → FAILED      REJECTED → RECEIVED
```

In every case, no additional credit and no additional balance
movement. The backstop is the unique ledger index on
`(provider, external_id)`, exercised on its own: identical
duplicate, different amount, different balances — all refused; a
genuinely different identity accepted. **The index keys on
identity, not on amount.**

---

## 7. Selection, fairness, backoff

Four predicates guard the claim, and each was shown to bite by
constructing a row that only it excludes — with a non-vacuity
twin proving a row excluded by nothing *is* selected.

Measured in one sweep across four events in four states: the
retryable one credits, the rejected, credited and exhausted ones
are not selected and consume no attempt.

**Fairness.** `ORDER BY attempt_count ASC` is least-tried-first,
and a repeatedly failing event climbs the counter, pushing
itself to the back and eventually out of the queue entirely. A
fresh event is served ahead of a stuck one — measured, not
inferred.

**Backoff.** `RETRY_BACKOFF_NOT_CONFIGURED` is the honest
description. There is a fixed 60-second sweep and a five-minute
eligibility grace measured **from receipt, not from the last
attempt**, so a failing event is retried once per sweep until it
exhausts. No per-event delay grows with failures, no schema
column exists for retry scheduling, and none was invented.

---

## 8. Exhaustion

`EXHAUSTED_RETRY_DISPOSITION_NOT_CONFIGURED`.

An exhausted event is not deleted, not auto-credited to clear
the queue, and not auto-rejected to hide it. It keeps its
status, attempt count and refusal reason, so an operator *can*
find it with a plain query.

What does not exist is anything that **tells them to look** — no
alert, no review queue, no escalation. That is CP253's
`NO_DEPOSIT_EVENT_ALERTING` blocker, unchanged, and no approval
path was manufactured here.

Reconciliation raises **no false discrepancy** for an
awaiting-compliance event — it is not missing money, and
creating a finding would teach operators to ignore the category.
It creates no money either, and the reconciler still detects a
real discrepancy, so those results are not passing because it is
broken.

---

## 9. Audit reconstruction

Every question the brief asks is answerable from the existing
table: which event, which attempt, when, what state, what
refusal, whether money moved (the **ledger** answers that, not a
flag), and the final outcome with its timestamp and beneficiary.

The limitation, measured and recorded rather than fixed by
inventing a history table: `failure_reason` is one column, so
only the **latest** refusal is retained. No compliance decision
is stored anywhere — zero columns match
`complian|kyc|aml|sanction` — and historical evidence is
structurally incapable of becoming current authorization,
because the gate re-derives from evidence on every call.

---

## 10. The schema is a participant

Two fixtures in this suite were refused by PostgreSQL before any
application code saw them, and both are now asserted rather than
worked around:

- `payment_event_terminal_is_stamped` — a terminal status must
  carry a timestamp. Verified by trying to write one without.
- `payment_event_credited_is_authentic` — a `CREDITED` row must
  be signature-verified and finalised. Verified by trying to
  hand-write a credited unsigned event.

Together these mean an operator with database access cannot
hand-write a credited deposit.

---

## 11. Mutation campaign — 74 mutants, 74 killed

Zero survivors.

The first pass left **27 alive**, and the diagnosis is the one
CP252 wrote down: an outcome-level suite is insensitive to
defence in depth. Every operational claim in this suite rests on
contracts it never asserted — the disposition table, the state
machine, the observation contract, the gate's anti-forgery — so
those could rot while CP255 kept reporting that recovery is
safe. *"It still refused, for some other reason"* is not the
same sentence as *"the control worked"*.

Section X now asserts the contracts recovery depends on: every
disposition entry individually, machine-versus-sweep agreement,
each observation refusal **by its own code**, amount handling,
and the gate's outcome cross-check. All 27 then died.

Two adjudications worth recording:

- **IN02** swapped the refusal *code* at the refusal *site*. The
  existing assertion checked the constants were distinct, which
  they remained — so a refusal naming the wrong control survived
  it. Now asserted at the durable boundary: an unknown reference
  must *report* `UNKNOWN_REFERENCE`.
- **TX01** moved the processor off the claim's client. It
  deadlocks the suite — the worker blocks on the row lock its
  own transaction holds — so no tally prints and the harness
  scored `CRASH_NOT_KILL`. Inspected directly rather than
  guessed: **five assertions fire**, including B12 and G14 by
  name, and G6 shows the real consequence — outside the
  transaction, the credit is *not* rolled back on a crash
  (balance moved 100000000 → 105000000). It is a kill, recorded
  with the evidence.

Four guards are unreachable from the real processor (the DEFER
branch, the beneficiary guard, the unknown-outcome guard, the
intent-consumption invariant). They are defence in depth against
a *future* processor, pinned structurally, with the reason
recorded — and the claim that they are unreachable is itself
asserted, by checking which outcomes the processor can return.

---

## 12. Regression

**206 suites — 202 PASS, 0 FAIL, 3 pre-existing SKIP, 1
connectivity script with no tally.**

**19,438 assertions passed, 0 failed, 52 skipped.**

CP255's own suite: **386 passed, 0 failed.**

The documented tournament teardown race was not weakened and did
not reproduce. `npm audit`: **0 vulnerabilities**. ProductionGate
with `NODE_ENV` unset: **111 passed, 0 failed**. Migration
census: **32**, 009 still the deliberate gap.

The sandbox PostgreSQL dropped out repeatedly under sustained
load; each affected suite passed on its own and is recorded as
an environment artifact, not a finding. The mutation harness's
crash-safe restore journal — added in CP252 after two mutants
were found still applied — repaired the tree seven times during
this campaign.

---

## 13. Physics

```
add149d0317e05dfe7a4d4494069d7dbaeb228ae8288d1cb31aadf8f793e464a  src/game3d/physics/PhysicsConstants.js
08a8bf85c7239f4ee322dac8d784ce4e4e013fa14bcca584441e6af225ec4644  src/game3d/gameplay/TurnController3D.js
0cff9e2948c990f85bc2322c4a12dea5780d1ade8d73e668bdb9ce525f1750e4  (physics + gameplay tree digest)
d370c7dd533c90d08fd7da54b2289853ea8e72200f1900d1b779705c78581d2d  server/game/ServerPoolSimulation.js
```

Byte-identical to CP247.1 through CP254.

---

## 14. Final posture

| Invariant | Measured |
|---|---|
| attempt ceiling | **12**, enforced in SQL |
| grace / batch / interval | 5 min / 20 / 60 s |
| retryable / terminal | `[RECEIVED, FAILED]` / `[CREDITED, REJECTED]` |
| max financial effects per event | **1**, under 8 workers |
| crash-after-credit window | **none** — one transaction |
| exhaustion disposition | **NOT_CONFIGURED** (recorded) |
| retry backoff | **NOT_CONFIGURED** (recorded) |
| deposit rail | **NOT_ENABLED** |
| supported networks / providers | **0 / 0** |
| `commerciallyMoneyRailReady` | **false** |

---

## 15. What this does not mean

Recovery behaves correctly under concurrency, crashes, torn
connections, stale workers and direct database tampering, and it
does so without a provider, a network, or a single real deposit.

It does **not** mean deposits are ready. Two operational gaps
are recorded rather than closed — nothing alerts on an exhausted
event, and there is no disposition for one — and CP253's
remaining eighteen blockers are untouched.

The rail is exactly as shut as it was.

---

## CP255 STATUS: PASS — DEPOSIT RECOVERY OPERATIONALLY SAFE
