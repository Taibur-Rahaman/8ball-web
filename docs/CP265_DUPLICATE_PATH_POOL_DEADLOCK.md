# CP265 — Payment Event Duplicate-Path Pool Deadlock Remediation

**STATUS: PASS — DUPLICATE-PATH DEADLOCK CLOSED**

CP264 reproduced a permanent connection-pool deadlock on the
authenticated duplicate webhook path and reported BLOCKED.
CP265 closes it with a one-token change, and proves the closure
at every pool size from 1 to 32.

**This checkpoint is about DELIVERY LIVENESS. It does not add
replay detection, and CP264's finding on that is unchanged.**

---

## ROOT CAUSE

`server/payments/PaymentEventIngestion.js` →
`ingestPaymentEvent()`, the duplicate branch.

```
ingestPaymentEvent(envelope, { db = pool, signatureVerified })
  │
  ├─ validateEnvelope()                    [pure, no DB]
  │     └─ invalid → return INVALID        [no acquisition at all]
  │
  ├─ 362  client = await db.connect()      ◄── ACQUISITION #1
  │
  ├─ try
  │   ├─ 366  client.query("BEGIN")
  │   ├─ 373  client.query(INSERT …)
  │   ├─ 399  client.query("COMMIT")
  │   └─ 401  return ACCEPTED
  │
  ├─ catch(error)
  │   ├─ 409  client.query("ROLLBACK")
  │   ├─ 411  if UNIQUE_VIOLATION && constraint matches
  │   │    └─ 418  db.query(SELECT …)      ◄── ACQUISITION #2  *** THE DEFECT ***
  │   └─ 439  throw error
  │
  └─ finally
      └─ 443  client.release()             ◄── only here
```

**Exactly one nested acquisition: line 418.** The duplicate
read-back asked the POOL for a second connection while the first
was still held — the `finally` does not release it until after
that await returns.

So each concurrent duplicate **held one connection and waited
for another**. Once N concurrent duplicates reached the pool
size, every connection was held by a caller waiting for one that
could never be freed. A permanent deadlock, not slowness.

### Why a bigger pool was not an acceptable fix

The threshold tracks the pool size exactly — CP264 measured it
at two sizes and CP265 reproduced both. Raising `max` moves the
cliff; it does not remove it. **The production pool config is
unchanged: it still sets no `max`.** Two mutants (`PC01` widen to
200, `PC02` starve to 1) confirm the suite would notice if
anyone tried.

---

## BEFORE-FIX REPRODUCTION (Phase 0)

Against the unmodified tree, bounded at 6 s:

```
  max conc mode verdict      ms    done fail rows att ledg
    2    1 dup  COMPLETED       6    1    0    1   0    0
    2    2 dup  DEADLOCKED   6000    0    0    1   0    0
    5    4 dup  COMPLETED      10    4    0    1   0    0
    5    5 dup  DEADLOCKED   6001    0    0    1   0    0
```

Zero completions on deadlock. One durable row, zero attempts,
zero ledger rows throughout — **financial integrity was never at
risk; liveness was.**

---

## TRANSACTION SEMANTICS (Phase 2) — measured, not assumed

The fix is only safe if a rolled-back client sees what a
separate connection sees. Measured directly:

```
default isolation                        : read committed
B's second INSERT conflict               : 23505
B sees A's committed row after ROLLBACK  : YES, status=RECEIVED
separate connection sees it              : YES
same id returned by both                 : YES
client still usable afterwards           : YES
```

The `ROLLBACK` at line 409 has **already ended the
transaction**, so the read-back runs on an idle connection in
its own implicit transaction. Under READ COMMITTED that returns
the same id and the same status a fresh connection would. The
original comment — *"read back OUTSIDE the failed
transaction"* — remains true.

---

## THE FIX

**One token.** `db.query` → `client.query`.

```diff
-            const existing = await db.query(
+            const existing = await client.query(
```

Proven exact: reversing that token and the explanatory comment
reproduces the CP264 file hash `2c918e9b044ae202` byte-for-byte.
**One executable line changed out of 180.**

### What was preserved

Idempotent INSERT · duplicate response · existing-row status ·
existing-row identity · transaction boundary · rollback
behaviour · client release · provider isolation · external_id
semantics · normalisation · validation · authentication ·
signature verification · wallet/ledger behaviour · compliance.

### Alternatives rejected

- **`ON CONFLICT DO UPDATE … RETURNING`** — introduces an
  UPDATE, violating CP262's no-UPDATE invariant. Rejected
  outright.
- **Release before reading, then `db.query`** — still two
  acquisitions, widens the window in which the row could
  change, and double-releases in the `finally`. Mutants `CP04`
  and `TX06` encode this mistake; both are killed.
- **Raise `pool.max`** — forbidden by the brief and, as above,
  only moves the threshold.

---

## AFTER-FIX CONCURRENCY

Every point completes, in milliseconds, with one durable
identity and no financial effect.

| pool `max` | concurrency | duplicates | first delivery |
|---|---|---|---|
| 2 | 1 | ✅ | — |
| **2** | **2** | ✅ *(was DEADLOCKED)* | ✅ |
| 5 | 1 / 4 | ✅ | ✅ |
| **5** | **5** | ✅ *(was DEADLOCKED)* | ✅ |
| 10 | 1 / 5 / 10 | ✅ | ✅ |
| 16 | 16 | ✅ | ✅ |
| 32 | 32 | ✅ | ✅ |

Extended sweep — 1/1, 1/2, 1/4, 2/4, 2/8, 3/3, 4/4, 4/8, 6/6,
8/8, 12/12, 20/20, 24/24 — all complete. **A pool of ONE handles
duplicates at any concurrency**, which is the strictest possible
statement of the fix and the case that could never have worked
before.

### Starved pools

With all but one connection held externally: 2/1, 3/2, 5/4, 8/7,
10/9 — the first delivery *and* the duplicate both complete on
the single free connection.

---

## THE INVARIANT, MEASURED DIRECTLY

Liveness is indirect evidence. CP265 also counts connections
with an instrumented pool wrapper:

| path | peak simultaneous | acquisitions | releases | pool-level queries |
|---|---|---|---|---|
| ACCEPTED | **1** | 1 | 1 | **0** |
| DUPLICATE | **1** | 1 | 1 | **0** |
| INVALID | **0** | 0 | 0 | **0** |

Twenty-four concurrent duplicates: 25 acquisitions, 25 releases,
**zero pool-level queries**. A failing call also returns its
connection.

**The arithmetic that explains CP264:** with a per-call demand of
1, N concurrent calls need N connections and a pool of N
suffices. With a demand of 2, N calls needed N+1 — which a pool
of N can never provide. Hence a threshold at exactly `max`.

---

## THE CONTROL EXPERIMENT

Every result above says "no deadlock". A suite that could not
detect a deadlock would say the same. So CP265 reintroduces the
defect in a **local** function and races both implementations
through the same pools and budgets:

| pool / conc | nested-acquisition version | shipped version |
|---|---|---|
| 2 / 2 | **DEADLOCKED** | COMPLETED |
| 3 / 3 | **DEADLOCKED** | COMPLETED |
| 5 / 5 | **DEADLOCKED** | COMPLETED |
| 8 / 8 | **DEADLOCKED** | COMPLETED |
| 5 / 2 | COMPLETED | COMPLETED |
| 4 / 3 vs 4 / 4 | COMPLETED / **DEADLOCKED** | COMPLETED / COMPLETED |

The defective version reproduces correct DUPLICATE semantics
below its threshold, so it is a faithful reproduction of CP264's
code and not a strawman.

---

## FAILURE INJECTION & CONNECTION RELEASE

Injected at BEGIN, at the INSERT, at COMMIT, and **at the
duplicate SELECT itself** — the statement the fix moved. In every
case the fault is not swallowed, nothing partial survives, the
connection returns to the pool, and the next request completes
without inheriting a poisoned transaction.

Twelve consecutive injected faults through a pool of two, then a
normal request — completes. Same for twelve duplicate-path
faults.

### One injection was redesigned rather than reported

The first version threw *at* the ROLLBACK, leaving the real
transaction aborted while the connection stayed healthy. The
released client then poisoned the next borrower with 25P02.

**That state is not reachable in production.** The Proxy throws a
JavaScript error before the query reaches the wire, so the
connection never learns anything; a ROLLBACK that fails for real
means a broken connection, which `pg` destroys rather than
returning to the pool. Injecting an unreachable state and calling
the result a defect would be a fixture failure dressed as a
finding.

The underlying question is answered properly instead:

- **F4** measures that `pg` does **not** reset an aborted
  transaction on `release()` — the next borrower really does
  inherit 25P02.
- **F5** measures that the production ROLLBACK is unconditional
  and positioned before both the duplicate branch and the
  rethrow, so no return path leaves the transaction open.
- **F6** runs forty consecutive duplicates through a pool of
  **one** — every one driving BEGIN, a failed INSERT, ROLLBACK
  and the read-back over the same physical connection — and the
  connection is still healthy.

---

## REAL HTTP END TO END

Actual raw-body middleware, actual signature verification,
actual Express route, actual ingestion, actual PostgreSQL,
actual shared default pool.

2, 5, 10, 16 and 32 concurrent authenticated duplicates: every
request bounded, all 200 duplicate naming the original event id,
one durable row, no financial effect, no attempt consumed.

**CP264's exact claim, restated and re-measured:** ten concurrent
duplicates against the default pool of ten — the configuration
CP264 named — complete in milliseconds, the pool reports no
waiting clients, and a fresh delivery immediately afterwards
succeeds. Twenty concurrent (double the pool) also complete.

**Mixed concurrency** — original, duplicate, conflicting
duplicate and two invalid signatures fired at one identity
simultaneously: both invalid requests 401, one 201, two 200, one
row, stored amount unchanged, no invalid request bypassing
authentication because another was mid-insert.

---

## MUTATION CAMPAIGN

**72 mutants across eleven families. 72 killed. 0 survivors,
0 invalid, 0 unresolved crashes.**

| Family | n | Attacks |
|---|---|---|
| CP — client/pool | 10 | reinstate the defect, leak a connection, release early/never/twice, hold a spare, defer release, inline acquisition |
| DS — duplicate semantics | 9 | remove/widen conflict handling, report duplicate as accepted, mutate the row, hard-code status, skip the read-back |
| TX — transaction | 8 | remove BEGIN/COMMIT/ROLLBACK, rollback-instead-of-commit, swallow errors, use-after-release |
| CC — concurrency | 5 | race-prone pre-checks, unscoped read-back, wrong row, recursion |
| ID — identity | 6 | normalisation, collapse providers, truncate identity, hard-code finalised |
| SC — security | 10 | verdict defaults, envelope-supplied verdict, skip/ignore authentication, parse-before-verify, accept every signature, missing secret, cross-user attribution |
| LC — lifecycle | 8 | increment attempts on duplicate, credit on duplicate, reset retry budget, raise the ceiling, make CREDITED retryable, insert straight to CREDITED |
| PC — pool config | 4 | widen the pool, starve it, instant timeout, wrong database |
| RB — read-back statement | 4 | swapped parameters, OR-for-AND, nondeterministic row, unscoped |
| VN — validation guards | 4 | dropped trims, inverted presence tests |
| RM — route outcome mapping | 4 | collapse outcomes, invalid-as-accepted, manufactured bytes, rail barrier |

### Three mutants were EQUIVALENT and were redesigned

- **`TX06`** inserted `COMMIT` before the read-back. The ROLLBACK
  two lines above has already ended the transaction, so that
  COMMIT is a no-op with a warning. Nothing observable changed —
  the mutant survived legitimately. Redesigned to *release the
  client and keep using it*: use-after-release plus
  double-release. Killed.
- **`CC05`** added a 50 ms sleep. Latency, not correctness — each
  call still needs one connection. Redesigned to *recurse on
  duplicate instead of returning*, so every level acquires
  another connection and the call never terminates. Killed.
- **`PC04`** set `idleTimeoutMillis: 1`. Reconnection cost only.
  Redesigned to *point the application pool at the wrong
  database*. Killed.

### Eight survivors exposed real assertion gaps, now closed

`ID05` (hard-coded `finalised`), `SC06` (route hard-coding the
verdict), `SC09` (missing-secret throw), `LC06` (CREDITED
retryable), `VN01`/`VN02` (identity trims), `VN04`
(provider_event_id presence), `RM02`/`RM03`/`RM04` (route outcome
mapping, manufactured bytes, rail barrier). Each is now covered
by a named assertion — the campaign found gaps in the *test*,
which is what a campaign is for.

### One assertion of mine was wrong and was corrected

`L11c` first claimed a whitespace-only secret throws in
`verifySignature`. It does not: `"   "` has non-zero length, so
the verifier accepts it as a key. Blank-rejection lives one layer
up in `webhookSecret()`. The assertion now states what is
actually true and checks both layers.

---

## REPORT

```
STATUS:                  PASS — DUPLICATE-PATH DEADLOCK CLOSED

Before-fix reproduction:
  pool max=2:            conc 1 COMPLETED (6ms) / conc 2 DEADLOCKED
  pool max=5:            conc 4 COMPLETED (10ms) / conc 5 DEADLOCKED

Root cause:              nested pool acquisition at
                         PaymentEventIngestion.js:418 — the duplicate
                         read-back used `db.query` while the
                         transaction client was still held

Production files changed: 1  (PaymentEventIngestion.js)
Lines of executable code changed: 1  of 180
Migrations added:        0   (still 33)

Fix:                     db.query -> client.query

After-fix concurrency:
  pool max=2:            1 ✅  2 ✅  3 ✅  4 ✅
  pool max=5:            1 ✅  4 ✅  5 ✅
  pool max=10:           1 ✅  5 ✅  10 ✅
  pool max=16:           16 ✅
  pool max=32:           32 ✅
  pool max=1:            1 ✅  2 ✅  4 ✅

Real HTTP results:       2/5/10/16/32 concurrent duplicates all
                         bounded, all 200, one row, no effect

Concurrent first delivery: 2/2, 5/4, 5/5, 10/10, 16/16, 32/32 —
                         exactly one ACCEPTED, rest DUPLICATE

Conflicting duplicate:   original row byte-identical, no UPDATE
Cross-provider:          two identities, mutual isolation under a
                         32-way storm
Failure injection:       4 points, no partial effect, no poisoned
                         client, next request completes
Connection release:      1 acquisition = 1 release on every path;
                         peak simultaneous per call = 1

Assertions:              366 passed, 0 failed
Mutants:                 72
Killed:                  72
Survivors:               0
Invalid:                 0
Unresolved crashes:      0

Full regression:         216/216 suites, 22,730 assertions, 0 failures
                         3 known tournament-race skips (8/19/25)
npm audit:               0 vulnerabilities
Build:                   fails on a missing Linux lightningcss
                         binary; 108 modules transformed — identical
                         to CP263/CP264

ProductionGate:          deposit rail NOT_ENABLED, withdrawal
                         sendImplemented false, 0 networks,
                         0 validators
SecurityGate:            no SQL injection, no transaction bypass, no
                         authentication bypass, no provider
                         confusion, no cross-user attribution, no
                         duplicate credit, no connection leakage, no
                         secret leakage

Physics hashes:          BYTE-IDENTICAL to CP256–CP264

Money rail:              CLOSED
Commercial readiness:    commerciallyMoneyRailReady = false
Financial disposition:   FINANCIAL_DISPOSITION_NOT_CONFIGURED

Replay detection:        STILL NOT PRESENT — unchanged by CP265
```

### Regression delta, exactly accounted for

```
CP264 baseline                                 215 suites  22,363
+ CP265 DuplicatePathPoolSafetyTest            +1 suite      +366
+ CP264 suite gains L2-13 (handover record)                    +1
                                               ─────────────────────
                                               216 suites  22,730
```

---

## THE SIXTEEN QUESTIONS

| # | Question | Answer |
|---|---|---|
| 1 | Is the original pool deadlock reproduced before the fix? | **YES** — 2/2 and 5/5, both DEADLOCKED |
| 2 | Is the exact nested pool acquisition identified? | **YES** — line 418, `db.query` in the duplicate branch |
| 3 | Does the duplicate path now reuse the transaction-held client? | **YES** — confirmed by the call graph |
| 4 | Does pool-size-equal concurrency complete? | **YES** — at 1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32 |
| 5 | Does 32-way authenticated duplicate delivery complete? | **YES** — direct and over real HTTP |
| 6 | Is there exactly one durable event identity? | **YES** |
| 7 | Can a duplicate create a second financial effect? | **NO** |
| 8 | Can a conflicting duplicate overwrite the first event? | **NO** |
| 9 | Does cross-provider isolation remain intact? | **YES** |
| 10 | Does authentication remain unchanged? | **YES** |
| 11 | Does the retry ceiling remain unchanged? | **YES** — still 12 |
| 12 | Can a failed request leak a DB connection? | **NO** |
| 13 | Does the real Express route pass concurrency testing? | **YES** |
| 14 | Did any physics hash change? | **NO** |
| 15 | Is the money rail still closed? | **YES** |
| 16 | Is replay detection still NOT PRESENT? | **YES — still absent** |

---

## CP264'S SUITE: HANDOVER, NOT DELETION

Fixing the defect made seven of CP264's assertions fail —
correctly, because six of them asserted the defect *exists*.

Section `L2` is **not deleted**. What CP264 measured really
happened, and removing the experiment would erase the only
record of it. The experiment still runs; its expected verdicts
are flipped, and the text names both sides:

- `L2-2` / `L2-4`: *"COMPLETED. *** CP264 MEASURED THIS
  DEADLOCKED. CP265 CLOSED IT. ***"*
- `L2-5`: there is no longer a threshold at the pool size
- `L2-6`: the read-back now uses `client.query`, and there are
  zero `db.query` calls left
- `L2-12`: records the handover — CP264 identified and stopped,
  CP265 took the first of the two options CP264 named
- `L2-13` *(new)*: states why the section was kept

If the defect is ever reintroduced, those assertions fail again.

The seventh, `Z0b`, asserted that administrator terminations
*had* occurred — vacuity-proofing that is now false precisely
because the probes complete and release instead of parking. It
now asserts the stronger, true thing: nothing was trapped at all.

---

## TREE AUDIT

CP265 added two files and modified one:

- `server/payments/PaymentEventIngestion.js` — **one token**
- `server/tests/DuplicatePathPoolSafetyTest.js` *(new)*
- `docs/CP265_DUPLICATE_PATH_POOL_DEADLOCK.md` *(new)*

plus the CP264 suite handover edits described above.

No secrets, no API keys, no provider credentials, no scratch-database
artifacts, no mutation leftovers, no debug output, no temporary pool
configuration. Every secret is generated per run and prefixed
`cp265-test-only-` / `cp265-other-test-only-`. The production file
contains no `console.`, no `max:`, no timeout tuning and no
TODO/FIXME.

*(The `cp70…cp91.log` files in the repo root are gitignored and
dated 11–12 September — pre-existing from far earlier
checkpoints, not CP265's.)*

The pre-existing staged deletion of
`src/game3d/physics/PhysicsTestScene.js` **remains untouched**.

**Physics:**

```
add149d0317e05dfe7a4d4494069d7dbaeb228ae8288d1cb31aadf8f793e464a  PhysicsConstants.js
08a8bf85c7239f4ee322dac8d784ce4e4e013fa14bcca584441e6af225ec4644  TurnController3D.js
d370c7dd533c90d08fd7da54b2289853ea8e72200f1900d1b779705c78581d2d  ServerPoolSimulation.js
0cff9e2948c990f85bc2322c4a12dea5780d1ade8d73e668bdb9ce525f1750e4  physics + gameplay tree
```

---

## THE ARCHITECTURAL BOUNDARY

```
CP263  AUTHENTICITY
   ↓
CP264  DELIVERY / REPLAY ANALYSIS      (found the defect)
   ↓
CP265  CONCURRENT DELIVERY LIVENESS    (closed it)
   ↓
CP262  IDEMPOTENT FINANCIAL INGESTION
```

`authentication  ≠  duplicate detection  ≠  financial
idempotency  ≠  replay detection`

CP265 changed the **liveness of duplicate detection**, and
nothing else. Replay detection remains NOT PRESENT, exactly as
CP264 reported.

**CP265 STATUS: PASS — DUPLICATE-PATH DEADLOCK CLOSED**
