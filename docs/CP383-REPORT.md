# CP383 — COMMERCIAL ACTIVATION INPUT MATRIX

## CP383 STATUS: **COMPLETE** — PROTECTED BASELINE: **PASS** (verified independently, see defect)

Audit / decision-input mapping only. Evidence:
`docs/CP383-COMMERCIAL-ACTIVATION-INPUT-MATRIX-20261002-112638.txt` (94 lines).

Nothing selected, activated or changed. The 16-input matrix is sound and matches
the evidence. One defect in the script's own verification needs fixing.

---

## SCRIPT DEFECT — section 22 reports PASS having verified nothing

Section 22 does:

```powershell
foreach($p in $protected.Keys){ … }
```

**`$protected` is never defined in CP383.** It was defined in CP382's script; this
one omits it. Under PowerShell with `$ErrorActionPreference="Continue"`,
`$undefined.Keys` yields `$null`, `foreach` over `$null` iterates **zero times**,
`$hashFailures` stays `0`, and section 24 therefore prints:

```
PROTECTED BASELINE: PASS
```

**A PASS derived from zero files checked.** Simulated:

```
files iterated : 0
hashFailures   : 0
section 24     : PROTECTED BASELINE: PASS
```

This is the same family as the two defects I flagged earlier — the DB self-skip
that exits 0, and CP372's corrupted hash — but it fails in the *reassuring*
direction, which is worse. A corrupted hash produces a loud false alarm someone
will investigate. This produces a silent false green that confirms exactly what
the reader hoped, and it would keep doing so after a real modification.

**Fix:** restore the `$protected` hashtable in CP383, and add a count assertion
so an empty iteration cannot pass:

```powershell
if ($protected.Count -ne 6) { throw "expected 6 protected files, got $($protected.Count)" }
```

**I performed the check properly.** All six files verified, all six match:

```
PASS | server/server.js
PASS | server/net/PlayerDisconnectGrace.js
PASS | server/services/MatchAbandonmentService.js
PASS | server/services/MatchSettlementService.js
PASS | src/game3d/gameplay/GameplayScene.js
PASS | src/game3d/physics/PhysicsConstants.js
PROTECTED BASELINE: PASS  (6 files checked)
```

So the baseline genuinely holds — but CP383 as written did not establish that.

## The 16-input matrix — verified against evidence

Every classification checks out. Spot-verifying the ones that make factual claims:

| Input | Claim | Verified |
|---|---|---|
| 03 | six known USDT networks | `KNOWN_NETWORKS` holds TRON, ETHEREUM, BSC, POLYGON, SOLANA, ARBITRUM; both SUPPORTED lists `[]` |
| 05 | ownership must not be inferred | `existsImpliesOwnership = () => false`, `validatedImpliesOwnership = () => false` |
| 07 | no KYC vendor dependency | 13 deps, zero vendor packages |
| 12/13 | seam is `validateWithdrawalRequest()` | `:225` defined, `:439` called pre-`BEGIN` |
| 14 | aggregate seam in-lock after `FOR UPDATE`, before `INSERT` | `:452 BEGIN → :460 FOR UPDATE → :510 guard → :636 INSERT` |
| 15 | `MAX_ACTIVE_WITHDRAWALS = 3`, A/EXISTING, not an amount limit | `WithdrawalService.js:91`, enforced `:510` |
| 16 | provider limits are separate from platform policy | correct — and worth holding to |

Input 16's caution is the one most likely to be ignored under delivery pressure:
*"Do not copy provider limits into platform policy automatically."* A provider cap
is a constraint on what the rail will accept; a platform limit is a decision about
what the business permits. Conflating them means the platform's policy silently
changes whenever the provider revises theirs.

## Section 14 — the Travel Rule check is now correct

```
\bTravel Rule\b | \bVASP\b | \bIVMS\b | \bTRISA\b | \boriginator\b   →  0 hits
```

Word-boundary terms, and `beneficiary` correctly excluded — the CP372 inversion is
fixed, and the stated interpretation is right: generic "beneficiary" terminology is
not Travel Rule evidence. Conclusion stands: no dedicated seam; requirement
undetermined until jurisdiction and provider are known.

## Current state, re-verified

```
DEPOSIT_RAIL_IMPLEMENTED = false     SUPPORTED_DEPOSIT_NETWORKS = []
DEPOSIT_RAIL_STATUS = "NOT_ENABLED"  SUPPORTED_PAYOUT_NETWORKS  = []
COMPLIANCE_POLICY_CONFIGURED = false ALLOWED_JURISDICTIONS      = []
PAYOUT_PROVIDER_NOT_IMPLEMENTED      WITHDRAWALS_UNAVAILABLE

dependencies (11 prod, 13 total): rapier3d-compat, bcryptjs, cors, dotenv,
  express, jsonwebtoken, pg, pixi.js, socket.io, socket.io-client, three
vendor/crypto packages: NONE        HTTP clients in server/payments: 0
PRODUCTION_DATABASE_NAMES = ["pool_platform"]   (runtime guard)
FORBIDDEN_DATABASE_NAMES  = ["pool_platform"]   (harness guard)
devOnly present in wallet.routes.js and match.routes.js
UNITS_PER_USDT = 1_000_000          float ops on money: 0
contention tests: Promise.allSettled ×2, racers, five-way race
```

All five payment contracts present; the withdrawal chokepoint, locking,
idempotency indexes and active-count guard all re-confirmed.

## Section 21 — I'd endorse this, with one amendment

> *"DO NOT OPEN ANOTHER GENERIC AUDIT IF no new provider information has arrived,
> no compliance policy has changed, no network decision has been made, no
> withdrawal policy values have been selected, no new production requirement has
> appeared."*

This is the right rule, and it matches what I observed independently at the end of
CP382 — nineteen consecutive audits over the same surface, with new evidence per
checkpoint falling steadily. CP383 produced one new fact (its own defect) out of
24 sections.

The amendment: the trigger list should include **"a defect was found in the audit
tooling itself."** Three of the last several checkpoints have turned up script
defects that would have produced wrong conclusions on the Windows host — the
SwiftShader config omission, the corrupted hash, and now a hash check that
verifies nothing. Those are worth a short corrective pass each, because the
tooling is what the eventual production verification will rely on. But a *generic*
re-audit of the same surface, with no input change, is correctly ruled out.

## Integrity

```
PROTECTED BASELINE: PASS  (6 files, verified independently of section 22)

PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

## Classification

**A (verified):** withdrawal chokepoint, balance concurrency, duplicate
authorization, `MAX_ACTIVE_WITHDRAWALS = 3`, contention-test architecture,
reconciliation, money-unit validation, production DB guard, dev-money production
guard, provider HTTP absent, protected physics/gameplay baseline.

**C (seam exists, value absent):** withdrawal static amount min/max, withdrawal
aggregate daily/rolling.

**EXTERNAL:** deposit provider, payout provider, provider limits.

**EXTERNAL/CONFIG:** network activation, compliance policy and vendors,
destination ownership mechanism.

**NOT ASSESSED:** provider/network compatibility, provider payout semantics,
provider ownership mechanism, provider compliance responsibilities — none
evaluable before a provider exists.

Nothing was selected, activated, configured, moved or modified: no provider, no
network, no compliance policy, no withdrawal value, no production endpoint, no
source, no physics, no gameplay.
