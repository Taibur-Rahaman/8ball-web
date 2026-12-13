# CP376 — ADAPTER CONVERSION INVARIANT GATE

## CP376 STATUS: **COMPLETE** — PROTECTED HASH BASELINE: PASS

Audit-only; executed here. Evidence:
`docs/CP376-ADAPTER-CONVERSION-INVARIANT-20261001-210142.txt` (72 lines).

```
Provider scale constants : 0      HTTP clients in server/payments : 0
Float ops on money       : 0      Protected hashes                : 6 of 6 PASS
Physics digests          : unchanged (all four)
```

---

## THE FINDING: the scale is not one constant — decimals vary by network

Section 3 requires *"The monetary scale MUST be a named constant"*, singular.
**That is not sufficient, and the repository already knows why.**

`server/payments/PayoutProviderContract.js:371-377`:

```js
// Integer minor units, matching wallets exactly. No float
// arithmetic crosses this boundary: a rail that quoted an
// amount as a decimal string is the adapter's problem to
// convert, at the adapter, where the rail's own precision is
// known. CP182b recorded that one researched network carries
// 18 decimals where the others carry 6.
if (typeof input.amount !== "number" ||
    !Number.isSafeInteger(input.amount) ||
    input.amount <= 0) {
```

CP182b already researched this: **one USDT network carries 18 decimals, the
others 6.** So a single `PROVIDER_AMOUNT_SCALE` would be wrong by a factor of
10¹² on that network. The constant must be **per asset/network pair** — which is
what section 11 implies and section 3 contradicts. Worth reconciling the two
before anyone writes the adapter.

### And the arithmetic has a hard consequence

`Number.isSafeInteger` is enforced at the boundary. Computed:

| Decimals | 1 token in minor units | Max representable amount |
|---|---|---|
| 6 | 1e+6 | **9,007,200,000 tokens** — ample |
| 18 | 1e+18 | **0.00900720 tokens** — under one cent |

`Number.MAX_SAFE_INTEGER` is 9,007,199,254,740,991. At 18 decimals that caps a
representable amount at roughly **nine-tenths of a cent of USDT.**

So if an adapter ever converted an 18-decimal network's amount into *that
network's* native minor units and handed it to this boundary, every payout above
~0.009 USDT would be rejected as not a safe integer. Not a risk — an arithmetic
certainty.

**The code already states the resolution**: conversion happens *"at the adapter,
where the rail's own precision is known"*, into *"integer minor units, matching
wallets exactly."* The internal unit is fixed at wallet scale; a network's native
decimals never cross the boundary. Two consequences for the future adapter:

1. The adapter converts **network-native → internal wallet minor units**, never
   network-native → boundary directly.
2. Going from 18 decimals to the internal scale discards 12 decimal places. Per
   section 2, excess precision must be **rejected, not truncated** — so an
   18-decimal amount with any non-zero digit beyond the internal precision must
   be refused. That is the concrete instance of section 2's invariant, and the
   first place it will actually bite.

## Section 12 answered — classified by content, not filename

As instructed. **Zero HTTP clients** anywhere in `server/payments`: no `fetch`,
no `axios`, no `node-fetch`, no URL literal. Category **B (concrete provider
adapter) is definitively not implemented.**

| File | Classification | Basis |
|---|---|---|
| `payoutProvider.js` | **A** | `resolveProvider()` with no lookup; returns a fixed not-implemented posture |
| `DepositProviderContract.js` | **A** | field classification + validation only |
| `PayoutProviderContract.js` | **A** | request validation + outcome vocabulary |
| `ProviderCompatibilityContract.js` | **A** | capability/posture classification |
| `CommercialProviderEvidenceContract.js` | **A** | evidence requirements |

No file classified **E (unexplained)**. Nothing needed reclassifying.

The two files that score high on credential terms hold **deny-lists of key
names**, not secrets:

```js
CommercialProviderEvidenceContract.js:516  "apiKey", "api_key", "apiSecret", "api_secret",
ProviderCompatibilityContract.js:328       // hashed and put in a status surface. A secret in one is a
                                           // secret in all four.
```

They define what counts as a secret so it can be kept out of status surfaces.
Classifying these by filename or by credential-term count would have been exactly
the mistake section 12 warns against.

## Sections 1, 2, 9 verified

**`checkAmountUnits` bounds** (not previously examined):

```js
amount === null  → CONTRACT_ERROR.AMOUNT_NOT_INTEGER_UNITS
amount <= 0      → CONTRACT_ERROR.AMOUNT_NOT_POSITIVE
otherwise        → { valid: true, amount }
```

Zero and negative are rejected explicitly, satisfying section 7's *"Zero/negative
values are handled explicitly."*

**One gap worth recording:** there is **no business maximum**. Searched
`MAX_DEPOSIT`, `MAX_AMOUNT`, `maxAmount`, `AMOUNT_TOO_LARGE`,
`AMOUNT_EXCEEDS` — zero hits. The only ceiling is `MAX_SAFE_INTEGER`, which at 6
decimals is ~9 billion USDT. Section 7's *"Overflow is rejected"* is technically
satisfied, but a per-deposit or per-withdrawal cap is a provider/business input
that does not yet exist anywhere. Worth adding to the intake checklist rather
than discovering it when a provider's own limit is lower than ours.

**Decimal rejection already enforced** — `/^-?\d+$/` with the comment
`// this rounds.` explaining why rounding was refused. Section 2's requirement is
already the current behaviour at the boundary; the obligation falls on the
adapter not to pre-round before calling it.

**Float invariant holds**: `parseFloat` 0, `toFixed` 0, `Math.round` 0,
`Math.ceil` 0 code hits in money paths.

## Assessment of the gate

Sections 5, 6 and 7 are now correct and complete, and sections 7 and 8 close the
loop I was concerned about in CP374/CP375 — the wrong-scale negative test and the
excess-precision negative test together are what make the conversion test
meaningful rather than self-referential.

The one amendment I would make is section 3: **scale must be named per
asset/network pair**, not a single constant, on the evidence of CP182b recorded in
the code. Everything else stands.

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

```
INTERNAL UNIT              BIGINT integer minor units, fixed at wallet scale
DECIMAL ROUNDING           forbidden — already enforced at the boundary
EXCESS PRECISION           must reject — will first bite on an 18-decimal network
FLOATING-POINT MONEY       forbidden — 0 occurrences
SCALE                      must be named PER ASSET/NETWORK, not a single constant
SCALE SOURCE               authoritative provider documentation
TEST                       must use the same production constant
TEST EXAMPLE               must use a provider-documented expected value
WRONG-SCALE NEGATIVE TEST  required
BUSINESS MAXIMUM           absent — new intake item
PROVIDER                   not selected
PROVIDER SCALE             not implemented
PROVIDER ADAPTER           not implemented (0 HTTP clients, verified by content)
STATUS                     INVARIANT GATE ESTABLISHED
```

Nothing was selected, activated, configured or changed. No scale invented, no
conversion or adapter implemented, no credential value read or written, no
settlement, wallet, physics or gameplay change.
