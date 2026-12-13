# CP268 Continuation — Closing the Six Mutation Survivors

**Status: INCOMPLETE — MUTATION CAMPAIGN STILL HAS UNRESOLVED
CASES**

The six survivors this continuation was scoped to are **all
closed**: three were real suite gaps and are now killed, three
were genuinely equivalent, were proven so, and were replaced by
semantically distinct mutants that are also killed. Zero
survivors remain among executed mutants.

CP268 as a whole is still INCOMPLETE because **48 of the 82
designed mutants have not been executed**, and the full
regression is partial. Neither is a defect; both are unfinished
work.

---

## Phase 1 — Baseline frozen (before any test change)

| item | value |
|---|---|
| `PaymentEventRecovery.js` | `498cfcfc0d539682` |
| `PaymentEventIngestion.js` | `2265435975b3cb9e` |
| `DepositEventOperationalState.js` | `82405ee8199f6dc1` |
| `RefusalDisposition.js` | `0fa6866e2be8e19a` |
| `database.js` | `1bcec8dd6328d098` |
| `payments.routes.js` | `d324a6f95ed26e9e` |
| `rawBody.js` | `748fcc749b166776` |
| physics digest | `0cff9e2948c990f85bc2322c4a12dea5780d1ade8d73e668bdb9ce525f1750e4` |
| migrations | 33 |
| npm audit | 0 vulnerabilities |
| money rail | `DEPOSIT_RAIL_IMPLEMENTED=false`, deposit `NOT_CONFIGURED`, `commerciallyMoneyRailReady=false` |
| mutation applied | none (journal empty) |

---

## Phases 2–4 — The three equivalent mutants

### FR12 — EQUIVALENT → redesigned as FR12R (KILLED)

**Mutation:** `recordProcessorFailure`'s catch returns `true`
instead of `false`.

**Equivalence proof.** That value reaches `claimOne` as
`recorded` and is placed in its return object. `reapPaymentEvents`
branches only on `claimed.outcome`; nothing in the repository
reads `.recorded`, and the sweep's own return — the summary —
has no such field. The mutation therefore cannot touch stored
status, attempt count, financial effect, transaction outcome,
connection lifecycle, retry behaviour, or the returned result.

**Invariant pinned** (T11, T11a): no reader of `recorded`
exists, and the summary's shape is fixed at six counters plus
the processor flag. If either changes, the assertion fails and
FR12 must be reinstated.

**FR12R** takes the semantically distinct property on the same
branch: rethrow instead of degrade. That IS observable — the
sweep throws where it should leave the event retryable for the
next pass. Closed by a new assertion (F1b) and **KILLED**.

### TX02 — EQUIVALENT → redesigned as TX02R (KILLED)

**Mutation:** remove the `BEGIN` around the failure-record
UPDATE.

**Equivalence proof, measured.** A single statement runs in its
own implicit transaction and a stray `COMMIT` outside a
transaction is a warning, not an error:

```
with BEGIN    -> {"status":"FAILED","attempt_count":6,"failure_reason":"with-begin"}
without BEGIN -> {"status":"FAILED","attempt_count":6,"failure_reason":"with-begin"}
stray COMMIT  : none        connection state after: idle
```

**Invariant pinned** (T12, T12a): there is exactly ONE statement
between that BEGIN and that COMMIT. Add a second and the wrapper
starts to matter — and the assertion fails.

**TX02R** keeps a wrapper but makes it invalid: `SAVEPOINT`
outside a transaction raises 25P01, so the UPDATE never runs and
the failure record is lost. **KILLED.**

### TX09 — EQUIVALENT → redesigned as TX09R (KILLED)

**Mutation:** replace the terminal-state guard inside `claimOne`
with `if (false)`.

**Unreachability proven two ways, not assumed.**

1. *The SELECT excludes terminal rows.* A CREDITED row matches
   the production predicate
   `status = ANY(retryable) AND attempt_count < 12` **zero**
   times; a sweep over it returns `scanned:0, claimed:0`.
2. *The row is locked across the window.* Holding `FOR UPDATE`
   as the claim does, an outside writer trying to flip the row
   terminal **BLOCKED** for the full 1205 ms probe. No race can
   put a terminal status in front of the guard.

So `event.status` at the guard is always RECEIVED or FAILED and
the branch can never be taken.

**The production guard stays.** It is deliberate defence in
depth for the CP268 lock-release/re-evaluation race, and CP268
does not delete it. T13b pins both halves: the guard is present
AND the SELECT filter that makes it unreachable is present.

**TX09R** mutates what actually enforces the property today —
the SELECT's `status = ANY(...)` filter. Terminal rows become
claimable and a CREDITED event can be reprocessed. **KILLED.**

---

## Phases 5–7 — The three real gaps

### FR06 — real gap → KILLED

**Mutation:** a thrown processor is returned as `OUTCOME.CREDIT`
instead of `OUTCOME.FAIL`.

The durable row is untouched — `recordProcessorFailure` has
already written FAILED — so nothing the suite asserted could see
it. What changes is `summary.credited` vs `summary.failed`, and
the summary is what an operator and every metric reads. A sweep
that reports a crash as a credit is lying about money.

Closed by T1/T1a/T1b (classification plus non-vacuity: the
processor really threw and the row carries that exact reason)
and T2/T2a (all four outcomes land in four different counters,
so T1 is a discrimination and not a tautology).

### TX06 — real gap → KILLED

**Mutation:** remove the ROLLBACK from `claimOne`'s **outer**
catch — the one reached when something other than the processor
throws.

Reaching it needed a real, non-injected failure. Migration 019
supplies one: a CREDITED row must be
`signature_verified AND finalised`. An event stored unfinalised,
credited by a well-behaved processor, makes the sweep's own
CREDIT statement raise **23514**.

Measured distinguishing signal:

| | clean | TX06 |
|---|---|---|
| escaped error | 23514 | 23514 |
| **next borrower from the same pool** | **clean** | **THREW:25P02** |
| backend state | idle | `idle in transaction (aborted)` |

That is CP266's poisoned-client hazard exactly. Closed by
T3–T8, covering the escaped error, the next borrower, the
unchanged event, the absent failure record, the untouched
wallet/ledger, and continued pool usability.

### CC05 — real gap → KILLED

**Mutation:** `LIMIT 1` → `LIMIT 50` in the claim SELECT.

The sweep still processes `rows[0]`, but `FOR UPDATE` now locks
up to fifty rows and holds them to COMMIT. Every other worker
SKIPs them and finds nothing.

| workers | clean claims | CC05 claims |
|---|---|---|
| 2 | 2 | 1 |
| 4 | 4 | 2 |
| 8 | 8 | 2 |

Closed by T9 (one claim per worker at 2/4/8, with the accounting
invariant that every claim is counted exactly once) and T10
(attempt_count seeded at 11, eight workers, landing on exactly
12 with no financial effect).

---

## Phase 8 — Mutation re-run

```
FR06   KILLED  1 failing
TX06   KILLED  1 failing
CC05   KILLED  3 failing
FR12R  KILLED  1 failing
TX02R  KILLED  4 failing
TX09R  KILLED  1 failing
```

Each was run independently. No equivalent mutant is counted as
killed; each is classified as EQUIVALENT with its proof, and the
redesign that replaced it is what was killed.

**Executed: 34 of 82 designed. Killed 34. Survivors 0. Invalid
0. Unresolved crashes 0. Not yet executed: 48.**

---

## Phase 9 — Production integrity

`PaymentEventRecovery.js` is still `498cfcfc0d539682` — the
CP268 post-fix baseline — and carries exactly the intended
changes:

1. `recordProcessorFailure({ client, eventId, reason, maxAttempts })`
2. nested `db.connect()` removed (one `db.connect()` remains: claimOne's)
3. nested `client.release()` removed (one remains: claimOne's finally)
4. `AND attempt_count < $4::int` on the failure-record UPDATE
5. the call site passes `client`

No test-harness code in production. Physics digest unchanged.
33 migrations, none added. Money rail closed. CP268 changed
exactly one production file.

---

## Phase 10 — Regression (PARTIAL)

Command: the repository's established runner
(`node scripts/run-tests.mjs`; there is no Jest config, so
`--runInBand` does not apply), driven in chunks because this
sandbox's per-call budget is 120 s and bringing PostgreSQL up
costs ~60 s of it.

```
suites run : 74 of 217
asserts    : 10,202 passed, 0 failed, 0 skipped
non-green  : none
```

`ControlPlaneRecoveryLongRunTest.js` is excluded and recorded as
**NOT RUN**: it is a pre-existing long-run suite that does not
finish inside one sandbox call. It is unrelated to CP268.

`npm audit --omit=dev`: **0 vulnerabilities.**

Dependencies were not modified.

---

## Phase 11 — Required report

### Defect remediation
- Original deadlock reproduced: **YES**
- Held-client-after-rollback proven usable: **YES**
- Minimal remediation implemented: **YES**
- Reversal reproduces deadlock: **YES**
- Pool=1 single-worker deadlock reproduced by reversal: **YES**
- Fixed concurrency matrix 1/2/4/8/16/32: **PASS**

### Attempt ceiling
- Pre-existing 11→13 breach reproduced: **YES**
- Root cause confirmed — row lock released before failure UPDATE: **YES**
- UPDATE ceiling guard added: **YES**
- 11→12→stop verified: **YES**
- 12→12 under concurrency verified: **YES**

### Mutation campaign
- FR12: **EQUIVALENT** (proven) → **REDESIGNED** as FR12R → KILLED
- TX02: **EQUIVALENT** (proven) → **REDESIGNED** as TX02R → KILLED
- TX09: **EQUIVALENT** (proven) → **REDESIGNED** as TX09R → KILLED
- FR06: **KILLED**
- TX06: **KILLED**
- CC05: **KILLED**
- Total killed: **34**
- Total equivalent: **3**
- Total redesigned: **3**
- Total survivors: **0**
- Invalid: **0**
- Crashes: **0**
- Designed but not yet executed: **48**

### Regression
- CP268 assertions: **488** (0 failed)
- CP267 preserved assertions: **161** (0 failed)
- Full suites: **74 of 217 run** (1 pre-existing long-run suite excluded)
- Full assertions: **10,202**
- Failures: **0**
- Skips: **0**
- npm audit: **0 vulnerabilities**
- Physics digest: `0cff9e2948c990f85bc2322c4a12dea5780d1ade8d73e668bdb9ce525f1750e4`
- Production files changed: **1** (`PaymentEventRecovery.js`)
- Migrations added: **0**
- Money rail status: **CLOSED**

### Final status

`INCOMPLETE — MUTATION CAMPAIGN STILL HAS UNRESOLVED CASES`

The six survivors are resolved. The campaign is not: 48 designed
mutants remain unexecuted, and the regression is 74/217. Phases
22/23/26 are correctly not attempted.
