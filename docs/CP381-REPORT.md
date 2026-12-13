# CP381 — CONCURRENT WITHDRAWAL-LIMIT SEAM

## CP381 STATUS: **COMPLETE**

```
STATIC MIN/MAX           C   authoritative pre-BEGIN seam exists, no value configured
AGGREGATE DAILY/ROLLING  C   authoritative in-lock seam exists, no value configured
ACTIVE COUNT             A   MAX_ACTIVE_WITHDRAWALS = 3
CONCURRENCY              A   FOR UPDATE, verified again
DUPLICATE AUTHORIZATION  A   three layers
PROTECTED HASHES         6 of 6 PASS      PHYSICS  unchanged
```

Audit-only. Evidence:
`docs/CP381-CONCURRENT-WITHDRAWAL-LIMIT-SEAM-20261002-111509.txt` (106 lines).
No policy value invented, no source modified.

---

## Section 7 answered — a windowed `SUM(amount)` exists, and it must NOT be used

This is the finding. `server/payments/WithdrawalService.js:1099` already contains
exactly the shape an aggregate limit would want:

```sql
SELECT COUNT(*)::int AS n,
       COALESCE(SUM(amount), 0)::text AS total,
       MIN(reserved_at) AS oldest
FROM withdrawals
WHERE status = 'RESERVED'
AND reserved_at < NOW() - ($1::bigint * INTERVAL '1 millisecond')
```

It would be easy — and wrong — to treat that as the aggregate-policy seam. It
belongs to `reapWithdrawals()`, a **read-only observability reporter**, and its own
documentation rules out that use:

> *"For the same reason it opens no transaction. A single statement is already
> atomic, and BEGIN/COMMIT around one SELECT buys nothing but the suggestion that
> a write might follow."*
>
> *"Phase 011 has NO automatic expiry product decision… Releasing one because it
> is old would be inventing a refund the user never asked for. **Detection is the
> whole job; deciding belongs to a person.**"*

Two reasons it is unsuitable as a policy location:

1. **It is deliberately unlocked.** Evaluating a limit there would read an
   aggregate outside the balance lock — reintroducing precisely the stale-read
   race that `FOR UPDATE` exists to prevent, and which CP380 identified as the
   failure that passes every serial test.
2. **It is a detector, not a gate.** It returns counts and one timestamp, no user
   ids, no idempotency keys. Making it decide would collapse the
   detect-versus-decide separation the codebase holds elsewhere —
   `DepositReconciliation` takes the same stance ("it moves no money, and
   cannot").

**The correct aggregate location remains in-lock, after `:460`, beside the `:510`
count guard.** That is where the existing aggregate control already lives.

## Section 4 — line numbers re-verified, not assumed

As instructed, I re-checked rather than carrying CP380's numbers forward:

```
:225  export function validateWithdrawalRequest
:439  const validation = validateWithdrawalRequest(request)
:452  BEGIN
:460  FOR UPDATE
:510  if (active.rows[0].n >= MAX_ACTIVE_WITHDRAWALS)
:636  INSERT INTO withdrawals
:662  UPDATE wallets
:671  COMMIT
```

Unchanged. Chokepoint also unchanged: one `INSERT INTO withdrawals`, one exported
entry, one production caller (`withdrawals.routes.js:162`).

## Sections 10–12, 16–17 — the contention test pattern already exists

CP381 frames the concurrency proof as future work and warns the test *"must NOT
merely execute A then B serially."* Worth knowing: **the repository already does
this.**

```
server/tests/WithdrawalAccountingTest.js:23   // database and runs them with Promise.all. What is asserted is
server/tests/WithdrawalAccountingTest.js:536  const results = await Promise.allSettled([
server/tests/WithdrawalAccountingTest.js:618  const results = await Promise.allSettled([
server/tests/WithdrawalCancelTest.js:1227     const racers = await Promise.all([
server/tests/WithdrawalCancelTest.js:1259     const fiveWay = await Promise.all(
```

Real contention against a real database, including a five-way race. All relevant
suites passed on the Windows run — `WithdrawalAccountingTest` 69,
`WalletLedgerHardeningTest` 186, `WithdrawalReviewServiceTest` 58 assertions.

So the aggregate-limit test described in sections 10 and 12 does not need a new
harness; it needs a policy value and one more case in an established pattern.
That materially reduces the work, and it means the test will be written against
machinery already proven to produce genuine lock contention rather than
sequential execution dressed up as a race.

## Section 8 — the distinction holds

```
server/payments/WithdrawalService.js:91          MAX_ACTIVE_WITHDRAWALS = 3
server/payments/WithdrawalService.js:510         enforcement, in-lock
server/compliance/TransactionMonitoringContract.js:26  references it
```

`MAX_ACTIVE_WITHDRAWALS` bounds *how many* money-holding records a user may hold
concurrently. An aggregate amount limit bounds *how much* over a window. Three
concurrent withdrawals of unbounded value each is still unbounded exposure — the
two controls are not substitutes, and CP381's insistence on not conflating them
is right.

## Section 13 — the state coupling, restated because it is the live hazard

The `:510` guard counts `RESERVED`, `SUBMITTING`, `SUBMITTED`, `REVIEW_REQUIRED`,
and `LedgerReconciliation` treats the same set as holding money. Any future
aggregate query must use that identical set. The source already names the
invariant:

> *"both are asking which withdrawals hold money, and they must never give
> different answers to that."*

Adding a withdrawal state without updating all three — withdrawal service,
transaction monitoring, reconciliation — produces phantom `LOCKED_MISMATCH` on
real money. That is the same hazard `LedgerReconciliation` documents for a
"FUTURE withdrawal state that leaves money in locked", and it is now the third
checkpoint at which it has surfaced. It would be worth a standing note in the
withdrawal service itself rather than being rediscovered each time.

## Section 9, 14, 15 — unchanged

`PLAIN FOR UPDATE, NEVER SKIP LOCKED` confirmed; no `NOWAIT`. `UNITS_PER_USDT =
1_000_000`. `parseFloat`, `toFixed`, `Math.round`, `Math.ceil`: **0 code hits** in
money paths.

## Integrity

```
PASS | server/server.js
PASS | server/net/PlayerDisconnectGrace.js
PASS | server/services/MatchAbandonmentService.js
PASS | server/services/MatchSettlementService.js
PASS | src/game3d/gameplay/GameplayScene.js
PASS | src/game3d/physics/PhysicsConstants.js
PROTECTED HASH BASELINE: PASS

PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

## Result

Both amount policies classify **C**: the seams exist, are authoritative and are
singular; only the values are absent. The static seam is `:439` (pre-`BEGIN`,
touches no database on refusal); the aggregate seam is in-lock after `:460`. The
existing windowed `SUM` at `:1099` is observability and must not be repurposed.

Nothing was invented or modified: no minimum, maximum, daily cap, rolling cap,
provider cap or compliance threshold; no change to `WithdrawalService.js`,
accounting, reconciliation, provider contracts, physics or gameplay.
