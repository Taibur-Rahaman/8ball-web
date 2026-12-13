# CP268 — Recovery-Worker Failure-Path Deadlock Remediation

**Status: INCOMPLETE — the production defect is CLOSED and
proven; the Phase 19 mutation campaign is 34/82 and unfinished.**

This is not BLOCKED. No integrity defect is outstanding. The
remediation itself is done and measured; the verification
campaign the brief requires is partially run, so CP268 cannot
honestly be declared PASS yet.

---

## 1. What is closed

`server/payments/PaymentEventRecovery.js`, hash
`498cfcfc0d539682` (was `06bdb30fbfa8dd91`).

### The defect

`claimOne()` acquires a pool client at line 469 and releases it
in a `finally` at line 755. When the processor **threw**,
`recordProcessorFailure()` asked the **pool for a second
connection** while the first was still held. Every concurrent
worker held one and waited for one that could never be freed.

### Phase 0 — reproduced before touching anything

Production-shaped pools (no `connectionTimeoutMillis`, matching
`server/config/database.js`):

| pool | workers | verdict | attempts advanced | failure records |
|---|---|---|---|---|
| 2 | 2 | **WEDGED** 5000ms, waiting=2 | 0 | **0** |
| 4 | 4 | **WEDGED** 5002ms, waiting=4 | 0 | **0** |
| 8 | 8 | **WEDGED** 5002ms, waiting=8 | 0 | **0** |
| 5 | 4 | completed 25ms | 3 | 3 |
| 8 | 4 | completed 25ms | 3 | 3 |

The defect rows lose **every** failure record. The controls write
all of them.

### Phase 2 — the decisive experiment

Measured against real PostgreSQL via `pg_stat_activity`:

```
1. after BEGIN + claim            : idle in transaction
2. after ROLLBACK (post-throw)    : idle
3. held client usable for a query : true
4. failure-record write on HELD   : {attempt_count: 4, status: FAILED, ...}
5. state after COMMIT             : idle
6. still usable afterwards        : true
7. next borrower gets a clean one : true
8. same write on a SEPARATE conn  : {attempt_count: 4, status: FAILED, ...}
9. IDENTICAL                      : true
```

The held client is usable and the row it writes is **identical**.

### Phase 4 — the change

`recordProcessorFailure` takes `client` instead of `db`; the
`db.connect()` and the `client.release()` are deleted; the call
site passes `client`. The SQL, the transaction sequence and the
status guard are untouched.

The superseded rationale is **recorded, not deleted**. The old
comment argued a fresh connection gives the record "its best
chance" if the processor threw because its connection died.
CP268 measured both halves: in the saturated case the separate
connection records *nothing at all*, and in the dead-connection
case the held client simply throws — which the existing `catch`
already turns into `return false`, exactly the answer the old
code gave when it could not get a connection. Reusing the client
is never worse.

### Phase 5 — reversal proof

Reversing the change reproduces the deadlock at **every** size,
including one CP267 never tested:

| pool | workers | reversed | fixed |
|---|---|---|---|
| 1 | 1 | **WEDGED** | completed 8ms |
| 2 | 2 | **WEDGED** | completed 11ms |
| 4 | 4 | **WEDGED** | completed 19ms |
| 8 | 8 | **WEDGED** | completed 29ms |
| 16 | 16 | **WEDGED** | completed 52ms |
| 32 | 32 | **WEDGED** | completed 94ms |

A single worker on a pool of one deadlocks itself under the old
code. That row alone shows this was never about concurrency.

---

## 2. A second defect the deadlock was masking

Removing the deadlock let the throwing path actually run
concurrently — and it immediately breached the retry ceiling:
an event seeded at 11 reached **13** with eight workers and
**14** with sixteen.

**This is pre-existing, not a regression.** The old
nested-acquisition code, given pool headroom so it would not
deadlock, breaches identically (11 → 13 at pool=16/workers=8).
The deadlock had simply prevented the race from ever happening.

Root cause: `claimOne` ROLLS BACK before recording a thrown
failure, and the rollback **drops the row lock**. A second worker
can then claim the same row, still at its old count, and both add
one. The failure-record UPDATE carried only a status guard.

Fix: the same `attempt_count < $n` predicate `claimOne`'s SELECT
already uses, on the same constant. It does not change the
ceiling — it enforces the existing one on the one write that
lacked it.

---

## 3. Evidence

`server/tests/RecoveryFailurePathLivenessTest.js` —
**457 assertions, 0 failed**, ~26s against real PostgreSQL.

- **Phase 7**: throwing workers at pool 1, 2, 4, 8, 16, 32 — all
  complete, all write failure records, nothing waiting.
- **Phase 12**: connection ledger across every outcome
  (throw / fail / reject / defer / credit / credit-then-throw) at
  two concurrencies — acquisitions equal releases, **nested pool
  acquisitions = 0**, peak never exceeds the pool max.
- **Section J**: the whole 5×5 pool×worker grid completes,
  including twelve workers on a pool of one.
- **Section K**: seeded at every value 0…12, raced by eight
  throwing workers — never above the ceiling, never below the
  seed.
- **Section O**: worker ladder 1…16 — every claim leaves a
  durable failure record and attempt counts match claims exactly.
- **Phase 15**: money-then-throw leaves wallet 0, ledger empty,
  event FAILED, exactly one attempt counted.
- **Phase 18 control**: a local reimplementation of the CP267
  shape **still wedges** at pool=1/2/4 where the shipped code
  completes. Same harness, same fixtures, opposite verdict.

`server/tests/PaymentEventStateMachineTest.js` (CP267) —
**161 assertions, 0 failed**. Its blocker section is kept as a
handover record with the verdicts flipped: the experiment still
runs, and where it once measured WEDGED it now measures
completed.

---

## 4. Gates

| gate | result |
|---|---|
| physics | **byte-identical**, digest `0cff9e29…` |
| npm audit | **0 vulnerabilities** |
| migrations | 33, none added |
| money rail | deposit `NOT_CONFIGURED`, `DEPOSIT_RAIL_IMPLEMENTED = false` |
| commercial readiness | `false` |
| financial disposition | `FINANCIAL_DISPOSITION_NOT_CONFIGURED` |
| replay detection | still **NOT PRESENT** |
| no timeout workaround | confirmed — no `connectionTimeoutMillis` in production |
| no pool-size workaround | confirmed — no `max` in production |
| no application mutex | confirmed |
| tree audit | one production file changed, two test files added; `PhysicsTestScene.js` staged deletion untouched; no secrets, no scratch artifacts |

Targeted regression, all green: PaymentEventRecovery 130,
PaymentEventFlow 89, PaymentConcurrency 77, PaymentCreditProcessor
103, DepositEventLifecycle 327, DepositExhaustionOperations 351,
DepositRecoveryOperational 389, DepositReconciliationTruth 356,
DepositIdempotency 74, WebhookAuthenticityBoundary 300,
DuplicatePathPoolSafety 366.

---

## 5. What is NOT done

### Phase 19 — mutation campaign: 34/82

**28 killed, 6 survivors, 48 not yet run.**

The survivors, with first-pass analysis:

| id | mutation | analysis |
|---|---|---|
| FR06 | report a thrown processor as a successful credit | **real gap** — the suite never asserts the *summary* outcome classification, only the durable row |
| FR12 | claim the failure was recorded when it was not | **equivalent** — `recorded` is returned but `reapPaymentEvents` never reads it |
| TX02 | write the failure record outside any transaction | **equivalent** — a single UPDATE autocommits; the durable effect is identical |
| TX06 | let a claim error escape without rolling back | **real gap** — the suite never drives `claimOne`'s outer catch |
| TX09 | drop the terminal-state guard inside the claim | **equivalent** — the SELECT already filters to retryable statuses, so the guard is unreachable |
| CC05 | claim fifty rows and act on one | **real gap** — `LIMIT` is not asserted |

Three need new assertions; three need redesigning as reachable
mutants. Neither is done.

### Phases 22, 23, 26

The full 216-suite regression, the complete posture sweep and the
formal acceptance run have not been executed.

---

## 6. Answers to the fifteen questions, as far as measured

```
1. Is the CP267 deadlock reproduced before the fix?   YES
2. Is the exact nested acquisition identified?        YES
3. Can the held client safely perform the record?     YES (measured)
4. Does the fixed path use one client?                YES
5. Does pool-size-equal concurrency complete?         YES (1..32)
6. Are failure records durable?                       YES
7. Can attempts exceed 12?                            NO (after the
                                                      second fix)
8. Can two workers consume the same final attempt?    NO
9. Can a throw create a duplicate financial effect?   NO
10. Can provider A mutate provider B?                 NO
11. Can a failed request poison the pool?             NO
12. Does CP267 pass after remediation?                YES (161/0)
13. Did physics change?                               NO
14. Is the money rail still closed?                   YES
15. Is replay detection still NOT PRESENT?            YES
```

---

## 7. To finish CP268

1. Close FR06, TX06 and CC05 with new assertions.
2. Redesign FR12, TX02 and TX09 as reachable mutants.
3. Run the remaining 48 mutants.
4. Run the full regression, posture sweep and acceptance.

The tree is safe to leave as it is: the deadlock is closed, the
ceiling breach is closed, and every suite in the blast radius is
green.

---

## 8. Boundary

```
CP265  WEBHOOK DUPLICATE-PATH LIVENESS   (closed)
CP266  WEBHOOK CONNECTION LIFECYCLE      (PASS)
CP267  PAYMENT-EVENT STATE MACHINE       (BLOCKED → deadlock)
CP268  RECOVERY-WORKER FAILURE-PATH      (defect closed;
       LIVENESS                           verification unfinished)
```

**CP268 STATUS: INCOMPLETE — remediation proven, campaign 34/82**
