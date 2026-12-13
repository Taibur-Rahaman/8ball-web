# CP380 — WITHDRAWAL AMOUNT-POLICY ENFORCEMENT SEAM

## CP380 STATUS: **COMPLETE** — AMOUNT POLICY CLASSIFICATION: **C**

Audit-only; executed here. Evidence:
`docs/CP380-WITHDRAWAL-AMOUNT-POLICY-20261001-214648.txt` (130 lines).

**C** = an authoritative enforcement seam exists; the policy value is not
configured. No minimum, maximum, daily or rolling limit was invented.

```
Protected hashes : 6 of 6 PASS        Physics digests : unchanged
INSERT INTO withdrawals : 1 site      reserveWithdrawal callers : 1 route
MAX_*AMOUNT / MIN_*AMOUNT identifiers : 0
```

---

## Sections 8 & 9 — the bypass question: a single chokepoint

This was the security-relevant question, and the answer is clean.

```
INSERT INTO withdrawals        server/payments/WithdrawalService.js:636   (only site)
export async function reserveWithdrawal                              :403
export default reserveWithdrawal                                    :1125
production caller            server/routes/withdrawals.routes.js:162  (only caller)
```

One INSERT, one exported entry point, one route. There is **no socket path, no
admin path and no second route** that creates a withdrawal.

So a policy placed inside `reserveWithdrawal` cannot be bypassed. Section 9's
concern — *"if a future amount limit is placed only in the HTTP route, can another
path bypass it?"* — is currently moot because only one route exists, but the
conclusion still holds for the right reason: the service is the chokepoint, and
that is where the control belongs. Putting it in the route would work today and
break the first time a second caller appears.

## Section 10 — the actual ordering, from source

```
:439  validateWithdrawalRequest(request)        amount representation, > 0, currency
                                               PRE-BEGIN — no DB connection taken
:452  BEGIN
:460  SELECT available_balance … FOR UPDATE     serialises this user; first statement
:470  ROLLBACK                                  insufficient-balance path
:510  MAX_ACTIVE_WITHDRAWALS count check        in-lock
:583  destination ownership resolution          in-lock (CP182c)
:636  INSERT INTO withdrawals
:662  UPDATE wallets                            the reservation
:671  COMMIT
```

`validateWithdrawalRequest` checks exactly:

```js
typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0
    → WITHDRAWAL_ERROR.INVALID_AMOUNT
currency !== SUPPORTED_CURRENCY ("USDT")
    → WITHDRAWAL_ERROR.UNSUPPORTED_CURRENCY
```

And the reason it sits before `BEGIN` is stated at `:416-420`:

> *"Refusing after a connection was taken would still be correct — no BEGIN, no
> lock, no write — but it would make the claim 'a refused request touches no
> database' depend on reading the rest of this function."*

That is a property worth preserving, and it bears directly on where a new limit
goes.

## The finding: static and aggregate limits need different placement

Section 14's target architecture shows *"business withdrawal amount policy"* as a
single step. On the evidence above it must be **two**, because they have different
correctness requirements:

| Policy | Correct location | Why |
|---|---|---|
| **Static min / max** per request | `:439`, beside `validateWithdrawalRequest` | Pure function of the request. No DB needed, so it preserves the *"a refused request touches no database"* property, and rejects before a connection is taken. |
| **Daily / rolling aggregate** | **in-lock, after `:460`** | It must read sibling rows. Placed before `BEGIN`, two concurrent requests would each read the same prior total and both pass — the identical race `FOR UPDATE` exists to prevent. |

The repository already demonstrates the second pattern: `MAX_ACTIVE_WITHDRAWALS`
is an aggregate over sibling rows, and it is checked at `:510` — **inside** the
lock, after the balance row is held. An aggregate amount limit belongs in exactly
that position, for exactly the same reason.

Getting this wrong is the kind of error that passes every test: a daily cap
validated pre-`BEGIN` works perfectly in serial testing and fails only under
concurrency, which is precisely the condition no unit test reproduces.

## Section 2 — the enumeration, applied

Per the CP379 lesson, the sweep was generic rather than guessing spellings:

```
MAX_ACTIVE_INTENTS        MAX_ADDRESS_LENGTH    MAX_LABEL        MAX_VALUE_LENGTH
MAX_ACTIVE_WITHDRAWALS    MAX_CORRELATION_ID    MAX_NOTE         MAX_VERSION
MAX_CREATIONS_PER_WINDOW  MAX_ID_LENGTH         MAX_SAFE_INTEGER MIN_ADDRESS_LENGTH
                          MAX_KEYS / MAX_KEY_LENGTH               MAX_SUBJECT
```

**No `MAX_*AMOUNT` or `MIN_*AMOUNT` identifier exists.** The amount-limit finding
stands, now established by enumeration rather than by pattern guessing.

## Control taxonomy — current state

```
MAX_ACTIVE_WITHDRAWALS = 3 (concurrency)   A / CONFIGURED, enforced in-lock at :510
per-request amount MINIMUM                 C / seam exists (:439), not configured
per-request amount MAXIMUM                 C / seam exists (:439), not configured
daily / rolling aggregate amount           C / seam exists (in-lock), not configured
provider maximum                           E / provider not selected
technical integer ceiling                  A / MAX_SAFE_INTEGER, representation only
```

The distinction section 7 asks for holds: the active-count limit is a
**concurrency** control, not a magnitude control, and the two are not substitutes.
Three concurrent withdrawals of unbounded value each is still unbounded exposure.

## Sections 11 & 12 — unchanged and verified again

`REVIEW_REQUIRED` remains a compliance/operator decision state with **no numeric
amount threshold** feeding it anywhere. `UNITS_PER_USDT = 1_000_000`, and
`parseFloat`, `toFixed`, `Math.round`, `Math.ceil` have **0 code hits** in money
paths — so a future amount policy will receive a validated internal integer, as
section 12 requires.

## Script notes

- **Sections 4 and 10 reference `server/wallet/WithdrawalService.js`** — that file
  does not exist. The real path is `server/payments/WithdrawalService.js`. Section
  4 has a fallback (`rg -l` for the class name) so it would not be silent, but
  section 10's `rg … server/wallet/WithdrawalService.js` would return nothing and
  the transaction-ordering evidence — the core of this checkpoint — would be
  empty.
- **Section 16 looks in `tests/`**, which does not exist; the suites are under
  `server/tests/`. All three named files would report `NOT FOUND`. Their real
  names are `server/tests/WithdrawalReviewServiceTest.js`,
  `WalletLedgerHardeningTest.js`, `WithdrawalAccountingTest.js` — all three passed
  on the Windows run (58, 186 and 69 assertions).
- Section 15's `Get-ChildItem -Path "tests","e2e"` with `-Include *.test.js,*.spec.js`
  would also miss the repository's `*Test.js` naming convention.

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

**AMOUNT POLICY: C** — the seam exists, is authoritative and is singular; only the
policy values are absent. Two insertion points identified, with the static/aggregate
distinction that determines which is correct for which kind of limit.

Nothing was invented, configured, altered or executed: no limit value, no
provider code, no accounting change, no transaction-ordering change, no
reconciliation, compliance, physics or gameplay change.
