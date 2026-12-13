# CP374 — PROVIDER FIELD / UNIT TRUTH GATE

## CP374 STATUS: **COMPLETE** — PROTECTED HASH BASELINE: PASS

Audit-only; executed here. Evidence:
`docs/CP374-PROVIDER-FIELD-UNIT-TRUTH-20261001-203057.txt` (83 lines).

```
Internal money unit      : ESTABLISHED — BIGINT integer minor units
Float operations on money: ZERO
Decimals conversion      : DOES NOT EXIST ANYWHERE YET
Protected hashes         : 6 of 6 PASS
Physics digests          : unchanged (all four)
Provider selected        : NONE
```

---

## Section 4 answered: the internal money unit is BIGINT integer minor units

Not inferred — read from schema and from the code's own statements.

**Storage.** Every money column is `BIGINT`:

```sql
database/schema/wallet.sql:9   available_balance BIGINT NOT NULL DEFAULT 0
database/schema/wallet.sql:11  locked_balance    BIGINT NOT NULL DEFAULT 0
database/schema/wallet.sql:27  amount            BIGINT NOT NULL
database/schema/wallet.sql:29  balance_before    BIGINT NOT NULL
database/schema/wallet.sql:31  balance_after     BIGINT NOT NULL
database/schema.sql:65         entry_fee         BIGINT
```

**Convention, stated in three separate places, identically:**

```
server/payments/PayoutProviderContract.js:371  // Integer minor units, matching wallets exactly. No float
server/payments/PaymentEventIngestion.js:177   // Integer minor units, matching wallets exactly. A string, a
server/payments/DepositIntentService.js:125    // Integer minor units, matching wallets exactly. A string, a
server/wallet/EscrowService.js:55              // @param {number} options.amount - smallest units, > 0
```

**Corroborated by the live CP350 run:** `entry_fee=10000000`, `pot=20000000`,
`MATCH_WIN=20000000` — integers throughout, consistent with 10 USDT at six
decimal places, though the *scale factor itself is nowhere asserted in code*
(see the risk note below).

## Section 6 answered: zero float or scaling operations on money

Audited `server/payments`, `server/wallet`, `server/reconciliation`, excluding
comment lines:

| Pattern | Code hits |
|---|---|
| `parseFloat` | **0** |
| `toFixed` | **0** |
| `Math.round` | **0** |
| `Math.ceil` | **0** |
| `Math.floor` | 2 — **neither on money** |
| `* 1000000` / `/ 1000000` | **0** |
| `10 ** n` / `1e6` | **0** |
| `decimals` | **0** |

The two `Math.floor` calls:

```js
server/payments/DepositEventOperationalState.js:177
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;     // attempt counter

server/reconciliation/OperationalAlertContract.js:449
    return `alert::${signal}::${Math.floor(at / windowMs)}`;      // alert window bucket key
```

A retry counter and a time-window bucket. Neither touches a monetary value.

### The validation boundary is genuinely well built

`readAmountUnits()` in `DepositProviderContract.js`:

- **number** → `Number.isSafeInteger(value)`, which rejects floats, `NaN` and
  `Infinity` in one test.
- **string** → converted to `BigInt` and bounds-checked **before** any `Number()`
  conversion, with the reason stated in the source: *"Compared as BigInt FIRST so
  a 30-digit string cannot be squeezed through Number() before it is
  bounds-checked."* That is a subtle attack this code anticipates.
- **bigint** → accepted on its own terms, bounded identically.

So the internal boundary does not merely avoid floats; it refuses them, and it
refuses precision-laundering through string input.

## The actionable risk, stated precisely

Because **no decimals conversion exists anywhere in the money path today**, the
provider adapter's unit conversion will be the **first arithmetic ever performed
on a monetary value in this codebase**.

That matters more than a generic "be careful with decimals" warning:

- There is no existing conversion to copy, review against, or regress against.
- Every current money test asserts on integers that were integers end to end.
- The repository's own tests **cannot** catch a wrong scale factor, because no
  test knows the provider's denomination. A provider sending `"10.000000"` USDT
  mapped as 10 minor units instead of 10,000,000 would pass
  `Number.isSafeInteger`, pass `checkAmountUnits`, pass every ledger invariant,
  reconcile cleanly against itself, and underpay by six orders of magnitude.
- Conversely a ×10⁶ error in the other direction overpays by the same factor, and
  `LedgerReconciliation` would not flag it either, since internal consistency is
  preserved.

**The scale factor is the one money fact in this system that nothing internal can
verify.** CP374's section 10 evidence gate is therefore not bureaucracy — it is
the only available control. The specific items that matter most on that list are
*provider's denomination*, *provider's decimal precision* and *provider's
numeric/string representation*; the rest can be corrected later, those cannot be
caught at all.

A concrete suggestion for whenever the adapter is written: assert the scale
factor as a named constant with its provider-documentation reference beside it,
and add a test that a known provider-documented example amount converts to a
known minor-unit integer. That is the only form of test that can bind external
semantics to internal units, and it needs exactly one documented example to work.

## Provider-side status — all NOT ASSESSED

Field semantics, unit/decimal mapping, asset/network mapping, webhook semantics,
idempotency, finality and reorg behaviour: **NOT ASSESSED**, correctly, because no
provider is selected. Sections 5, 7, 8, 11 and 12 record that without inventing
any value.

Section 7's rule is right and worth repeating: `USDT_TRON != USDT_ETHEREUM`. An
asset match without a network match is insufficient — and both SUPPORTED
allowlists remain `Object.freeze([])`.

Section 9's statement of the test limitation is accurate:

> *"Repository tests can verify that the code correctly applies a supplied
> mapping. They cannot prove that an external provider's documented field means
> what the integration claims it means."*

That is exactly the boundary the scale-factor risk sits on, and calling it
intentional rather than a test deficiency is correct.

## Script notes

- Section 3 wraps each field scan in `C $pattern { param() rg ... $pattern ... }`.
  The `param()` declares no parameters while `C` invokes `& $cmd` with no
  arguments, so `$pattern` resolves from the enclosing scope by closure. It works
  because the call is synchronous inside the loop, but the `param()` is
  misleading — it reads as though an argument is being passed. Dropping it, or
  passing the value explicitly, would be clearer. No output is affected.
- Section 13's hash guard (length + hex format) is retained from CP373 and is
  working. All six expected values valid, all six match.
- Section 9's `rg -l ... test tests server` includes `test` and `tests`
  directories that do not exist at the repository root; the `server` root carries
  it. Harmless.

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

## Classification

**INTERNAL MONEY VALIDATION:** existing, float-free, and stronger than the
checklist assumes — integer-only storage, safe-integer validation, BigInt
pre-bounds-checking on strings.

**PROVIDER FIELD SEMANTICS / UNITS / ASSET-NETWORK / WEBHOOK:** NOT ASSESSED.

**PROVIDER ADAPTER:** not ready, intentionally waiting for provider selection.

**No speculative implementation identified or required.** Nothing was selected,
activated, configured or changed; no mapping was invented; no credential value was
read or written; no production money path was executed.
