# CP372 — PROVIDER / COMPLIANCE REQUIREMENT MATRIX

## CP372 STATUS: **COMPLETE** — with two script defects that would both produce false conclusions

Audit-only; executed here. Evidence:
`docs/CP372-PROVIDER-COMPLIANCE-REQUIREMENT-MATRIX-20261001-201537.txt` (216 lines).

```
Protected hashes (verified against CP362) : 6 of 6 OK
Physics digests                            : unchanged (all four)
Providers / networks / policy activated    : NONE
Secrets created or printed                 : NONE
Production payment modules executed        : NONE
```

---

## DEFECT 1 — the expected hash for `MatchSettlementService.js` is corrupted

Section 11 embeds this as the expected value:

```
D420E08971227DD5932953438E34B2682A67C97470227DD5932953438E34B2682A67C97470244141414617B8CD8EC4F7
```

That is **96 characters**. A SHA-256 is 64. A 32-character segment is duplicated:

```
segment  227DD5932953438E34B2682A67C97470  appears twice
removing one occurrence reproduces the correct hash exactly: TRUE
correct  D420E08971227DD5932953438E34B2682A67C97470244141414617B8CD8EC4F7   (64 chars)
```

So section 11 would report:

```
server/services/MatchSettlementService.js | match=False
```

**on the single most money-critical file in the repository** — the module holding
the `FOR UPDATE` locks, the `status <> 'FINISHED'` guards, and the only
`MATCH_WIN` / `MATCH_LOSS` ledger inserts.

The file is **unchanged**. Verified against the CP362 baseline: all six files OK,
including this one. The defect is in the embedded constant, not the source.

This is the most dangerous script defect in the series so far — not because it
breaks anything, but because of what a false drift alert on the settlement
service would prompt. The natural reactions are to investigate a breach that did
not happen, or to "restore" a file that was never damaged. A corrupted baseline
is worse than no baseline.

**Fix:** replace with the 64-character value above. Worth adding a length
assertion too — `if ($expected.Length -ne 64) { throw }` — since a copy-paste
duplication is invisible by eye in a hex string.

## DEFECT 2 — the Travel Rule gap check inverts its own conclusion

Section 8 is the one new finding CP371 raised: no Travel Rule seam exists, so it
is a candidate for genuinely new code. Section 8 tests for it with:

```
Travel.?Rule|travel.?rule|originator|beneficiary|VASP|IVMS|TRISA
```

then `if ($travelHits.Count -eq 0)` → "NO DEDICATED SEAM FOUND", else
"TRAVEL_RULE_REFERENCES_FOUND".

Measured on this repository:

| Term | Hits |
|---|---|
| `Travel Rule` / `travel rule` | **0** |
| `VASP` | **0** |
| `IVMS` | **0** |
| `TRISA` | **0** |
| `originator` | **0** |
| **`beneficiary`** | **175** |

`beneficiary` in this codebase means **the internal user a deposit intent
credits** — nothing to do with the Travel Rule's originator/beneficiary VASP
payload:

```
server/payments/DepositIntentService.js:6    // DEPOSIT INTENT SERVICE - THE BENEFICIARY BINDING
server/payments/PaymentCreditProcessor.js:34 // ---- THE BENEFICIARY COMES FROM THE INTENT, NOWHERE ELSE ----
```

It appears in `DepositIntentService`, `PaymentCreditProcessor`,
`PaymentEventIngestion`, `PaymentEventRecovery`, `PayoutProviderContract` and
`DepositReconciliation`.

So section 8 would take the `else` branch, print 175 unrelated lines under
`TRAVEL_RULE_REFERENCES_FOUND`, and **reverse the correct answer** — reporting
that a Travel Rule seam exists when the correct, actionable conclusion is that
none does.

**Fix:** drop `originator` and `beneficiary` from the pattern. `Travel.?Rule`,
`VASP`, `IVMS` and `TRISA` are unambiguous; the two generic terms are domain
vocabulary this codebase already uses for something else.

**Corrected result:** `TRAVEL_RULE_SEAM: NO DEDICATED SEAM FOUND`. Status
unknown until provider and jurisdiction are known. Do not implement
speculatively — which is exactly what section 8 says to do when it reaches the
right branch.

## What the matrix correctly establishes

**All six contracts present** under `server/payments/` — CP372 fixed the
`server/contracts/` path error from CP371. Line counts and full exported-symbol
inventories are in the evidence file.

**Section 10's classification rule is the most useful thing in this checkpoint:**

```
A. CONFIGURATION         — existing seam consumes a value
B. PROVIDER ADAPTER      — concrete HTTP/API translation, after provider selection
C. EXISTING SEAM EXTENSION — only if a documented requirement cannot be represented
D. NEW DOMAIN SEAM       — only if genuinely a new domain concept
E. UNVERIFIED            — cannot classify until external requirements are known
```

That is the right frame. Applied to what is visible now: most deposit and payout
checklist items fall in **A**, the provider HTTP translation is **B** and cannot
be started, and the Travel Rule is the only current **D** candidate — pending
jurisdiction.

**Network matrix** — six KNOWN networks, every column `NOT ASSESSED`, nothing
activated. `ProviderCompatibilityContract`'s `REQUIRES_NEW_SEAM` result value
(section 4) is a good addition: it gives the assessment somewhere to record a
genuine gap rather than forcing a binary.

**Activation posture unchanged:**

```
DEPOSIT_RAIL_IMPLEMENTED     = false      SUPPORTED_DEPOSIT_NETWORKS = []
DEPOSIT_RAIL_STATUS          = NOT_ENABLED SUPPORTED_PAYOUT_NETWORKS  = []
COMPLIANCE_POLICY_CONFIGURED = false      ALLOWED_JURISDICTIONS      = []
PAYOUT_PROVIDER_NOT_IMPLEMENTED           WITHDRAWALS_UNAVAILABLE
```

## Smaller notes

- Section 12 is labelled inventory-only and is — it prints relative paths and
  imports nothing. Correct, given the CP368 history.
- Section 1 dumps all six contracts in full (`Get-Content`), which is several
  thousand lines into the evidence file. I captured exported symbols instead;
  the full text is in the repository at the paths listed. Not a defect, just
  volume.
- Section 7's compliance matrix is honest: every vendor `NOT SELECTED`, every
  credential `NOT CONFIGURED`. No invented state.

## Integrity

```
server/server.js                            OK
server/net/PlayerDisconnectGrace.js         OK
server/services/MatchAbandonmentService.js  OK
server/services/MatchSettlementService.js   OK   ← unchanged, despite defect 1
src/game3d/gameplay/GameplayScene.js        OK
src/game3d/physics/PhysicsConstants.js      OK

PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

## Classification

**ENGINEERING:** no speculative engineering blocker identified. Carried forward
from CP369-R2: 227 suites, 24,444 assertions, 0 failures against real
PostgreSQL.

**COMMERCIAL:** blocked on the same four external dependencies — deposit
provider, payout provider, compliance policy and vendors, network activation.

**Provider adapters:** correctly deferred until a provider is selected.

**Travel Rule:** no seam; candidate **D** (new domain concept) *if* the chosen
jurisdiction and provider require it. Ask the compliance vendor early.

Nothing was activated, configured or changed. No secret was created, read for its
value, or written to evidence. No production payment module was imported or
executed.
