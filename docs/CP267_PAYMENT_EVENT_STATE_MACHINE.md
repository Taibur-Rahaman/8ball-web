# CP267 — Payment Event State-Machine & Recovery-Transition Integrity

**Status: BLOCKED — RECOVERY-WORKER POOL DEADLOCK**

Frozen predecessor: CP266.
Production code changed by CP267: **none**.

---

## 1. The blocker, in one paragraph

`server/payments/PaymentEventRecovery.js` reproduces the exact
defect CP264 found in the ingestion path and CP265 closed.
`claimOne()` acquires a pool client at line 404 and releases it
in a `finally` at line 689. When the processor **throws**,
`claimOne` rolls its own transaction back and then calls
`recordProcessorFailure()` at line 514 — which asks the **pool
for a second connection** at line 340, while the first is still
held. Every concurrent worker therefore holds one connection and
waits for another that can never be freed.

**The threshold is exactly the pool size.**

---

## 2. The measurement

Real `reapPaymentEvents`, real PostgreSQL, pools shaped like
production (no `connectionTimeoutMillis`, because
`server/config/database.js` passes none):

| processor | pool | workers | result |
|---|---|---|---|
| returns FAIL (never throws) | 2 | 2 | completed (12ms) |
| returns FAIL (never throws) | 4 | 4 | completed (14ms) |
| returns FAIL (never throws) | 8 | 8 | completed (26ms) |
| **throws** | **2** | **2** | **WEDGED** |
| **throws** | **4** | **4** | **WEDGED** |
| **throws** | **8** | **8** | **WEDGED** |
| throws | 5 | 4 | completed (25ms) |
| **throws** | **4** | **4** | **WEDGED** |
| throws | 8 | 4 | completed (36ms) |

The control rows matter: a processor that **returns** a failure
at the same concurrency completes in tens of milliseconds. So
this is not row-lock contention and not pool size alone — it is
the nested acquisition on the throw path.

### Both regimes are unsafe

Production has no acquisition timeout, so the wait is unbounded
and the pool wedges permanently.

A deployment that *added* a timeout would not be safe either. With
a 4-second `connectionTimeoutMillis`, four contending workers
took the full timeout and **failure records were lost**:
`recordProcessorFailure` could not get a connection, returned
`false`, and no attempt was counted. An attempt that is never
counted never reaches the ceiling, so the event is retried
forever and the retry ceiling silently stops working.

The fix is neither a timeout nor a bigger pool. It is to stop
asking the pool for a second connection — the same one-token
shape CP265 used.

### Why this is reachable

The production pool takes pg's default of **10** and is shared
with every web request. This does not need ten recovery workers;
it needs the pool to be saturated at the moment
`recordProcessorFailure` asks. A processor is the next step of
the deposit rail, and `process` is a documented parameter of
`reapPaymentEvents` — this is a production seam, not a test hook.

---

## 3. What IS sound (161 assertions, 0 failed)

`server/tests/PaymentEventStateMachineTest.js`. Every race below
uses a processor that **returns** its outcome, so it does not
touch the blocker. That is deliberate: it bounds the defect.

### The actual state machine

Four states, read off the CHECK constraint, not off comments:
`RECEIVED`, `CREDITED`, `REJECTED`, `FAILED`. **EXHAUSTED is not
a state** — it is a derived predicate over
`(status, attempt_count)`.

Exactly two production files write `payment_events`, measured by
scanning the whole tree: the ingestion service (which can only
ever write `RECEIVED`) and the recovery sweep.

### The measured transition matrix

```
RECEIVED              + CREDIT  -> CREDITED
RECEIVED              + FAIL    -> FAILED
RECEIVED              + REJECT  -> REJECTED
RECEIVED              + DEFER   -> RECEIVED
FAILED                + CREDIT  -> CREDITED
FAILED                + FAIL    -> FAILED
FAILED                + REJECT  -> REJECTED
CREDITED              + any     -> CREDITED   (never selected)
REJECTED              + any     -> REJECTED   (never selected)
FAILED@12 (exhausted) + any     -> FAILED     (never selected)
```

Impossible transitions are impossible *early*: a terminal row is
never selected, because the predicate admits only `RECEIVED` and
`FAILED`. There is no late guard to bypass.

### Attempt accounting — the measured semantics

All five reachable outcomes move the counter by exactly one:
CREDIT, FAIL, REJECT, **DEFER**, and a thrown processor.

**DEFER consumes an attempt.** The source comment says DEFER
"leaves the event exactly as it was"; the executable UPDATE
increments `attempt_count`. CP267 reports the code.

A thrown processor consumes **one**, not two: `claimOne` rolls
its own increment back and `recordProcessorFailure` makes the
single durable one.

The unit is therefore **a completed processing attempt**, not a
selection. A sweep with no processor scans but claims nothing and
touches no counter.

### The ceiling

`MAX_ATTEMPTS = 12`, and the two constants that express it agree.
The comparison is strict (`attempt_count < $4`), so:

| seeded at | selected? |
|---|---|
| 0 | yes |
| 1 | yes |
| 11 | yes → rises to exactly 12 |
| 12 | no |
| 13 | no (unreachable via the sweep at all) |

Ten consecutive sweeps against an event at 9 leave it at exactly
12. Reaching the ceiling writes **no new state**.

### Authentication cannot consume an attempt

Not because a counter is guarded, but because a forged delivery
never reaches ingestion: the route answers 401 before calling it,
so there is no row. And an unauthenticated row cannot be credited
anyway — migration 019's constraint refuses `CREDITED` unless
`signature_verified AND finalised`.

### The races that could be measured

At 2, 4, 8 and 16 workers:

- **fresh RECEIVED** → credited exactly once, one wallet credit,
  one ledger row; losing workers claimed nothing (`FOR UPDATE
  SKIP LOCKED` means they skipped rather than queued).
- **last-attempt race at 11** → ends at exactly 12. One worker
  consumed the final attempt; no second worker consumed it again.
  The final attempt can still *succeed*: eight workers racing an
  event at 11 credit it once.
- **exhausted race at 12** → zero claims, zero wallet effects,
  zero ledger rows, state unchanged. Twenty further sweeps change
  nothing.
- **credited race** → no second credit, no second ledger row, no
  attempt increment, no state regression — and that survives a
  fresh pool and a fresh sweep, because the guard is the durable
  status.

### Atomicity

A processor that moves money **and then throws** leaves the
wallet at zero and the ledger empty, the event `FAILED`, and
exactly one attempt counted. Neither forbidden pairing exists
anywhere in the table afterwards: no *wallet credited + event not
credited*, and no *event credited + no wallet movement*.

### Provider isolation

The same `external_id` under two providers is two rows. Two
workers crediting concurrently each touched only their own row;
the amounts did not cross (1111 and 2222 landed with the right
beneficiaries); one ledger row each.

### Malformed state

Negative `attempt_count` and unknown status are refused by the
database outright (23514) — they cannot exist. For those that
can (`attempt_count = 9999`, amount 0, foreign currency), the
worker created **no unsafe financial effect** and did not
silently repair the row.

---

## 4. Two honest corrections made while measuring

**An unknown refusal code defaults to TEMPORARY, not permanent.**
This assertion originally claimed the opposite, on the assumption
that "unknown → not retryable" is conservative. For a *deposit*
it is not: permanently refusing somebody's money because of an
unclassified error string is the worse failure. The permissive
default is bounded by the 12-attempt ceiling.

**A harness timeout masked the finding once.** The first version
of the concurrency section asserted `WEDGED` and measured
`completed (4024ms)` — which was the test pool's own
`connectionTimeoutMillis`, not the application's behaviour. The
defect rows now use pools shaped like production.

A third mistake is recorded in the suite itself: `sweep()` was
handed a *factory* instead of a *processor* three times, and
twice the assertion passed anyway because DEFER also increments
`attempt_count`. The helper now refuses anything that is not a
two-argument processor.

---

## 5. Gates

| gate | result |
|---|---|
| physics | **byte-identical**, tree digest `0cff9e29…` |
| production code changed | **none** — all hashes match Phase 0 |
| migrations | 33, none added |
| money rail | deposit `NOT_CONFIGURED`, `DEPOSIT_RAIL_IMPLEMENTED = false`, no supported networks |
| commercial readiness | `false` |
| financial disposition | `FINANCIAL_DISPOSITION_NOT_CONFIGURED` |
| replay detection | still **NOT PRESENT** |
| tree audit | one new untracked file; `PhysicsTestScene.js` staged deletion untouched |

Targeted regression over CP267's blast radius, all green:
PaymentEventRecovery 130, PaymentEventFlow 89, PaymentConcurrency
77, PaymentCreditProcessor 103, DepositEventLifecycle 327,
DepositExhaustionOperations 351, DepositRecoveryOperational 389,
DepositReconciliationTruth 356, DepositIdempotency 74,
WebhookAuthenticityBoundary 300, DuplicatePathPoolSafety 366.

---

## 6. What was NOT done, and why

The brief says *stop at the first real integrity blocker*. So:

- **Phase 18 (80+ mutant campaign) was not run.** A mutation
  campaign measures how well a suite detects damage to a tree
  that is otherwise correct. Running it against a tree with a
  known reachable deadlock would produce a number, not evidence.
- **Phase 19's 450+ assertion floor was not chased.** The suite
  stands at 161 assertions covering Phases 0–17. Padding it to
  450 would not change the verdict.
- **Phase 20's full 216-suite regression was not run**; the
  targeted regression above covers the blast radius.

These are the right shape for CP268 to complete after the
blocker is closed.

---

## 7. Recommended remediation (for CP268)

The same shape as CP265's fix: `recordProcessorFailure` must not
ask the pool for a connection while `claimOne` holds one. The
transaction is already rolled back at that point, so the held
client is idle and usable — exactly the situation CP265 analysed
and exploited. No new state, no migration, no replay mechanism,
no pool-size change.

CP268 should then run the full mutation campaign and regression
that CP267 deliberately did not.

---

## 8. Boundary

```
CP263  WEBHOOK AUTHENTICITY
CP264  REPLAY / DELIVERY ANALYSIS      (BLOCKED → deadlock found)
CP265  DUPLICATE-PATH LIVENESS         (closed, one token)
CP266  CONNECTION LIFECYCLE / RECOVERY (PASS)
CP267  EVENT STATE MACHINE             (BLOCKED → same deadlock,
                                        different file)
CP262  IDEMPOTENT FINANCIAL INGESTION
```

**CP267 STATUS: BLOCKED**
