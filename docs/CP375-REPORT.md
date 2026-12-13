# CP375 — EXTERNAL UNIT CONVERSION PROOF GATE

## CP375 STATUS: **COMPLETE** — PROTECTED HASH BASELINE: PASS

Audit-only; executed here. Evidence:
`docs/CP375-EXTERNAL-UNIT-CONVERSION-PROOF-20261001-204033.txt` (82 lines).

```
Provider-specific scale constants : 0  (none exists — expected result confirmed)
Number() on unvalidated input      : 0
Internal money unit               : BIGINT integer minor units
Protected hashes                  : 6 of 6 PASS
Physics digests                   : unchanged (all four)
```

---

## Section 4 answered: no provider scale exists

Searched `PROVIDER.*SCALE`, `AMOUNT.*SCALE`, `SCALE.*AMOUNT`, `DECIMAL.*SCALE`,
`scaleFactor`, `scale.?factor`, `minorUnits.*provider`, `provider.*minorUnits`
across `server`, `src`, `database`, `scripts`: **zero hits.**

The section's classification branch (A / B / E) is therefore not reached — there
is no scale to classify, explained or otherwise. That is the expected and correct
state, and it means the future adapter starts from a clean boundary with nothing
to inherit or misread.

## Section 8 answered: the ordering is correct, and stricter than assumed

I verified the exact sequence in `readAmountUnits()` rather than trusting the
comment.

**String branch** (`DepositProviderContract.js` ~196–210):

```js
// this rounds.
if (!/^-?\d+$/.test(trimmed)) {
    return null;
}

// Compared as BigInt FIRST so a 30-digit string cannot be
// squeezed through Number() before it is bounds-checked.
const big = BigInt(trimmed);

if (big > BigInt(Number.MAX_SAFE_INTEGER) ||
    big < BigInt(-Number.MAX_SAFE_INTEGER)) {
    return null;
}

return Number(big);
```

**BigInt branch** (~213–222): bounds-checked against `±MAX_SAFE_INTEGER`
**before** `Number(value)`.

So `Number()` is never applied to an unvalidated value. Section 7's forbidden
item *"Number(providerAmount) before bounds/precision validation"* does not occur
anywhere.

Two `Number()` calls exist in the audited paths and both are accounted for:
`DepositProviderContract.js:221` is the post-bounds-check conversion above, and
`DepositEventOperationalState.js:176` is `readAttempts` — a retry counter, not a
monetary value.

### The finding that refines section 10's failure model

`/^-?\d+$/` accepts **integers only**. A decimal string is rejected outright,
with the terse comment `// this rounds.` explaining why the alternative was
refused.

That changes the shape of the risk CP374 raised and CP375 section 10 models:

| Hazard class | Can it reach the ledger? |
|---|---|
| Decimal truncation — `"10.000000"` silently becoming `10` | **No.** The string is rejected, not rounded. The boundary refuses it. |
| Float precision loss via `parseFloat` | **No.** Zero `parseFloat` in money paths. |
| Oversized-string laundering through `Number()` | **No.** BigInt bounds-check precedes conversion. |
| **Integer scale error** — provider minor units `10000000` mapped as `10` | **Yes.** Both values are valid safe integers. |

So section 10's illustrative case — `"10.000000"` with `decimals = 6` producing
`10` instead of `10,000,000` — would actually be **rejected at the boundary**,
because `"10.000000"` is not an integer string. The surviving hazard is narrower
and sharper: a wrong *integer* scale factor applied inside the future adapter,
before the value ever reaches `readAmountUnits()`. Both the right and wrong
answers are valid integers, so every internal control passes and reconciliation
stays self-consistent.

This is a better place to be than CP374 implied — one hazard class instead of
four — but the surviving one is still undetectable internally, so section 6's
documented-example requirement remains the only control that can catch it.

## What the gate gets right

**Section 9's test shape** is the correct binding, and it is the one I suggested
in CP374:

```
EXTERNAL SEMANTICS → SCALE CONSTANT → CONVERSION → BIGINT MINOR UNITS
```

Two details in it matter more than they look:

- *"The test must use the same named scale constant as production conversion."*
  Without this the test proves only that two independent literals agree.
- *"The test must also assert the provider documentation reference/version."*
  This is what makes the test fail usefully when a provider changes its API —
  otherwise a silent provider-side change in denomination would simply start
  producing wrong money with a green suite.

**Section 7's forbidden list** is well chosen. Given the finding above I would
add one item: *conversion must reject, not round, excess precision* — the
existing boundary already behaves this way, and an adapter that pre-rounds before
calling it would reintroduce the truncation class the boundary currently refuses.

**Section 11's rule** stands: `USDT_TRON` and `USDT_ETHEREUM` must never share an
assumed scale because both are named USDT. Both allowlists remain
`Object.freeze([])`.

**Section 12's framing** — *"This is intentional, not a missing
implementation"* — is the right classification. There is nothing to build until a
provider exists.

## Script notes

- Section 3 includes `Number\(` and `BigInt\(` in its pattern list, which produce
  53 and 13 hits respectively across the audited roots. Most are legitimate — the
  validated boundary is built from them. The counts alone would read as alarming;
  what matters is ordering relative to validation, which is why I checked the
  call sites rather than the totals. Worth noting so a future reader does not
  treat 53 `Number(` hits as 53 hazards.
- Section 3's `amount.*\*` and `amount.*/` patterns are loose enough to match
  prose in comments and JSDoc; neither produced a real arithmetic hit here.
- Section 13's hash guard (length + hex) is retained and working.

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

**INTERNAL MONEY UNIT:** BIGINT integer minor units — established from schema,
code comments and the live CP350 run.

**INTERNAL FLOAT/SCALING:** none on monetary values; the boundary refuses floats,
decimal strings and oversized strings.

**PROVIDER SCALE / DECIMALS / DENOMINATION / EXAMPLE:** NOT ASSESSED — no
provider specification supplied.

**PROVIDER ADAPTER / CONVERSION TEST:** NOT READY, intentionally.

**CRITICAL GATE:** unchanged and correct — provider denomination, decimal
precision and representation must be authoritative before a scale factor is
implemented. The refinement from this checkpoint is that the *only* surviving
undetectable failure is an integer scale error in the adapter, so that one gate
item carries essentially all the residual money risk.

**ENGINEERING:** no speculative code required.
**COMMERCIAL:** still blocked on provider, compliance and network decisions.

Nothing was selected, activated, configured or changed. No scale was invented, no
conversion or adapter implemented, no credential value read or written, no
production money path executed.
