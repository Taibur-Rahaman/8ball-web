# CP268 — Closure

**Status: PASS — RECOVERY FAILURE-PATH DEADLOCK AND CEILING
INTEGRITY PROVEN**

CP267 reported BLOCKED on a reachable liveness defect in the
payment-event recovery worker. CP268 closed it, found and closed
a second pre-existing defect the first had been masking, and
proved both with a mutation campaign that is now complete at
82/82.

---

## 1. The two defects

### The nested-acquisition deadlock (the CP267 blocker)

`claimOne()` acquires a pool client and holds it to its `finally`.
When a processor threw, `recordProcessorFailure()` called
`db.connect()` — asking the **same pool** for a second connection
while the first was still checked out. Every concurrent worker
whose processor threw held one connection and waited for one that
could never be freed. The threshold tracked pool size exactly;
reversal wedges even at pool = 1, workers = 1.

**Remediation — the whole of it:** `recordProcessorFailure` now
takes the already-held transaction client. The nested
`db.connect()` and its matching `release()` are gone. Transaction
and SQL semantics are otherwise untouched. No timeout, no pool
resize, no mutex.

The measurement that justified it is recorded in the file itself:
after `claimOne`'s ROLLBACK the held client is **idle**, not in a
transaction, so it can carry the failure record. The superseded
"WHY A SEPARATE CONNECTION" rationale is kept beside the
measurement that overturned it.

### The attempt-ceiling breach (pre-existing, unmasked by the fix)

`claimOne` ROLLS BACK before recording, which DROPS the row lock.
The failure-record UPDATE had no ceiling guard, so several workers
could each add one: 11 → 13 at 8 workers, 11 → 14 at 16.

**Remediation:** `AND attempt_count < $4::int` on the
failure-record UPDATE, and the ceiling the caller passed is passed
through to it. 11 → 12 is allowed; 12 → 13 is impossible, at any
worker count.

---

## 2. Production change set — the whole of it

One production file, `server/payments/PaymentEventRecovery.js`:

1. `recordProcessorFailure` uses the already-held transaction client
2. nested pool acquisition removed (one `db.connect()` remains — claimOne's)
3. nested release removed (one `client.release()` remains — claimOne's `finally`)
4. existing transaction/SQL semantics preserved
5. failure-record UPDATE enforces the existing attempt ceiling

Verified on the closing tree: executable `db.connect()` = 1,
`client.release()` = 1, `AND attempt_count < $4::int` = 2 (the
selection SELECT and the failure UPDATE), call site passes
`client` = 1.

Hash `498cfcfc0d53968235cca203d4fd047410e374870b090c6a09e04a23ad3f65b9`.

---

## 3. Mutation campaign

```
Designed:          82
Executed:          82
Effective killed:  82   (79 designed + 3 redesigned)
Equivalent:         3   (FR12, TX02, TX09 — proven)
Redesigned:         3   (FR12R, TX02R, TX09R — all killed)
Survivors:          0
Invalid:            0
Crashes:            0
```

Every mutant ran inside a hash-verified envelope: baseline checked
before applying, journal checked clean, exactly one mutant applied,
oracle run, restore from journal, hash checked back to baseline.
Five tool-cap interruptions occurred across the campaign; each left
a mutant applied, each was recovered from the journal and the
baseline independently re-verified before the next mutant ran.

**Ten survivors arose in total, none equivalent.** Three were real
oracle gaps closed in the continuation (FR06, TX06, CC05); seven
more arose in the final 38 and were each restored, hash-verified,
reproduced against the clean tree, and classified before anything
was written:

| mutant | property nothing was asserting | closed by |
|---|---|---|
| RT09 | the failure record must honour the ceiling the CALLER passed, not the module default | U1 — injected ceiling 3, clean lands on 3, RT09 measured **5** |
| RT11 | an unrecognised status classifies EXHAUSTED, never ACTIVE_RETRYABLE | U2 — with the DB CHECK pin showing why it is defence in depth |
| FN06 | an invented outcome is refused loudly, not silently deferred | U3 |
| FN09 | a RETURNED failure leaves the row FAILED with its reason — the tally alone cannot see this | U4 |
| PI08 | `deposit_intent_id` is a resolved intent or NULL — never the event's own id | U5 — 010's no-FK argument checked table-wide |
| CL01 | the scan counter is absolute | U6 |
| CL04 | an idle sweep borrows one connection, not `limit` of them | U7 — asserted on the connection ledger |

No assertion was weakened and no production line changed to make a
mutant die. Each closure is a new assertion with an explicit
non-vacuity check beside it.

Two harness defects were found and fixed, neither affecting a
verdict. The restore-verifier's belt-and-braces text check aborted
on RT03 because a **deletion** mutant's replacement is necessarily
a substring of the text it replaces; the hash was already MATCH, so
the text check was narrowed rather than the hash trusted less. And
U1's first fixture built a fresh pool per round, staggering sixteen
workers by a TCP connect each so the contended window was never
reached; warming one shared pool made it stable.

---

## 4. Regression

| | |
|---|---|
| CP268 `RecoveryFailurePathLivenessTest` | **515 passed, 0 failed** |
| CP267 `PaymentEventStateMachineTest` | **161 passed, 0 failed** |
| Full regression | **217 / 217 suites** |
| Assertions | **23,543 passed, 0 failed** |
| Skipped | 52 (pre-existing: TournamentEscrowSecurity 8, TournamentLifecycle 19, TournamentLiveLifecycle 25) |
| Not run | 1 — `ControlPlaneRecoveryLongRunTest.js` |
| npm audit `--omit=dev` | **0 vulnerabilities** |

`ControlPlaneRecoveryLongRunTest.js` is **NOT RUN — PRE-EXISTING
LONG-RUN SUITE EXCEEDS AVAILABLE EXECUTION WINDOW**. It was not
modified to fit. A background-process attempt was made to run it
across calls; processes do not survive between calls in this
sandbox and PostgreSQL is stopped between them, so no
repository-supported mechanism can run it to completion here. It is
unrelated to CP268 and is not counted as a failure.

---

## 5. Integrity

| | |
|---|---|
| Production files changed | **1** (`PaymentEventRecovery.js`) |
| Migrations | **33**, none added (009 remains intentionally absent) |
| Physics digest | `0cff9e2948c990f85bc2322c4a12dea5780d1ade8d73e668bdb9ce525f1750e4` — unchanged |
| Mutation journal | empty |
| Baseline hash | `498cfcfc0d53968235cca203d4fd047410e374870b090c6a09e04a23ad3f65b9` |
| Money rail | CLOSED — `DEPOSIT_RAIL_IMPLEMENTED = false`, deposit `NOT_CONFIGURED`, no provider or network activated, no production money endpoint opened |

**Build:** FAILED, environmentally.
`[lightningcss minify] Cannot find module
'../lightningcss.linux-x64-gnu.node'` — the tree carries the
Windows native binary and this sandbox is Linux. Dependencies were
not altered and no substitute minifier was introduced. The build is
**not** claimed to pass.

---

## 6. Defect closure

| | |
|---|---|
| original nested pool deadlock reproduced | YES |
| held-client remediation verified | YES |
| reversal reproduces original deadlock | YES |
| pool = 1 / worker = 1 reversal deadlocks | YES |
| fixed pool matrix 1/2/4/8/16/32 passes | YES |
| pre-existing 11 → 13 ceiling breach reproduced | YES |
| UPDATE-side ceiling guard prevents breach | YES |
| connection remains usable after rollback | YES |
| failure record is durable | YES |
| no duplicate financial effect | YES |
| no poisoned borrower | YES |
| no double release | YES |
| no nested pool acquisition | YES |

Every one of these is a live assertion in the CP268 suite, not a
historical note: the suite contains the control experiment that
still reproduces the old shape, so a future regression cannot pass
by measuring nothing.

---

**`PASS — RECOVERY FAILURE-PATH DEADLOCK AND CEILING INTEGRITY
PROVEN`**
