# CP371 — PROVIDER + COMPLIANCE DECISION INPUT MAP

## CP371 STATUS: **COMPLETE** — decision input map generated

Audit-only; executed here. Evidence:
`docs/CP371-PROVIDER-COMPLIANCE-INPUT-MAP-20261001-162326.txt` (213 lines).

```
Protected hashes       : 6 of 6 MATCH the script's expected values exactly
Physics digests        : unchanged (all four)
Providers activated    : NONE
Networks activated     : NONE
Compliance configured  : NONE
Secrets created/printed: NONE
```

---

## One path correction, and it matters for this checkpoint specifically

Sections 2 and 7 read six contracts from **`server/contracts/`**, a directory
that **does not exist**. As written, every one would print `NOT FOUND`:

| As named | Actual |
|---|---|
| `server/contracts/DepositProviderContract.js` | `server/payments/DepositProviderContract.js` |
| `server/contracts/PayoutProviderContract.js` | `server/payments/PayoutProviderContract.js` |
| `server/contracts/ProviderCompatibilityContract.js` | `server/payments/ProviderCompatibilityContract.js` |
| `server/contracts/NetworkActivationContract.js` | `server/payments/NetworkActivationContract.js` |
| `server/contracts/DestinationOwnershipContract.js` | `server/payments/DestinationOwnershipContract.js` |
| `server/contracts/ProductionApprovalContract.js` | `server/payments/ProductionApprovalContract.js` |

This is worse here than in earlier checkpoints. CP371's stated purpose is to let
you *"map those concrete requirements against the existing contracts"* — and the
contract contents are the half of that mapping the repository supplies. A map
with all six sides blank would make the existing interfaces look absent and
invite exactly the speculative provider code section 12 forbids.

I read them from the real paths. `DepositProviderContract.js` alone is 510 lines.

## What the contracts already answer

The evidence file lists every exported symbol per contract. The practical point:
several items on your checklists are **already specified in code**, so the
external input needed is a *value or a decision*, not a design.

**`DepositProviderContract`** — field classification and validation already
exist: `INTERNAL_FIELDS`, `EXTERNAL_FIELDS`, `SECURITY_FIELDS`,
`CLIENT_FORBIDDEN_FIELDS`, `CONTRACT_ERROR`, `readAmountUnits()`,
`checkAmountUnits()`, `validateObservation()`. So of your section 3 list:

- *Webhook authentication/signature specification* → the shape is defined; you
  supply the provider's scheme and secret.
- *Duplicate-event/idempotency semantics* → `IngestionIdempotencyBoundaryTest`
  passed on Windows; you supply the provider's event-identity field.
- *Deposit attribution model* → `validateObservation()` already constrains what
  a provider may assert; you supply which fields the provider sends.

**`NetworkActivationContract`** — `validateNetworkConfiguration()`,
`classifyCredential()`, `ACTIVATION_STATE`, `ACTIVATION_BLOCKER`,
`CREDENTIAL_POSTURE`, `TOKEN_STANDARD`. Your section 6 per-network checklist maps
onto these directly; nothing new is needed to express it.

**`ProviderCompatibilityContract`** — `DEPOSIT_CAPABILITY`, `PAYOUT_CAPABILITY`,
`CAPABILITY_STATE`, `PROVIDER_POSTURE`, `COMPATIBILITY_REFUSAL`. The assessment
framework exists; it needs a provider posture as input.

**`DestinationOwnershipContract`** — and this is the one to read before
negotiating with a payout provider:

```
:119  export const existsImpliesOwnership    = () => false;
:120  export const validatedImpliesOwnership = () => false;
:106  DESTINATION_FACT_LADDER
:195  PROVING_MECHANISMS
```

Your section 7 forbidden-inference list — *valid address ≠ ownership, previously
seen ≠ ownership, successful prior payout ≠ permanent ownership* — is **already
encoded**, and `DESTINATION_FACT_LADDER` plus `PROVING_MECHANISMS` enumerate the
acceptable proofs. The decision you owe is which mechanism to adopt, not whether
to build one. Paired with
`database/migrations/021_immutable_withdrawal_destinations.sql`.

## Current activation state — unchanged

```
DEPOSIT_RAIL_IMPLEMENTED       = false
DEPOSIT_RAIL_STATUS            = "NOT_ENABLED"
SUPPORTED_DEPOSIT_NETWORKS     = Object.freeze([])
SUPPORTED_PAYOUT_NETWORKS      = Object.freeze([])
PAYOUT_PROVIDER_NOT_IMPLEMENTED
WITHDRAWALS_UNAVAILABLE
COMPLIANCE_POLICY_CONFIGURED   = false
ALLOWED_JURISDICTIONS          = Object.freeze([])
```

Six KNOWN networks (TRON, ETHEREUM, BSC, POLYGON, SOLANA, ARBITRUM) plus an
`UNRESOLVED` sentinel; both SUPPORTED allowlists empty. Section 6's warning —
*"Known network != supported network"* — is exactly the distinction
`NetworkRegistry.js:18-26` makes in its own header.

## Protected hash verification — 6 of 6 match

The script embeds the SHA256 baseline I recorded in CP362 and compares
case-insensitively. All six match:

```
server/server.js                            6F41DEF6…CD11AA   match=TRUE
server/net/PlayerDisconnectGrace.js         6D9AFFED…2ADB7D   match=TRUE
server/services/MatchAbandonmentService.js  CE70F94B…2A13CE7  match=TRUE
server/services/MatchSettlementService.js   D420E089…D8EC4F7  match=TRUE
src/game3d/gameplay/GameplayScene.js        400391A7…549B5A7  match=TRUE
src/game3d/physics/PhysicsConstants.js      ADD149D0…93E464A  match=TRUE
```

That baseline has now survived `npm ci`, a 227-suite DB-backed run, a production
build, seven browser specs, and five subsequent audit checkpoints.

Physics digests unchanged, all four.

## On section 12's "NEXT ENGINEERING ACTION"

> *"Do NOT implement speculative provider code. First obtain provider/compliance
> decision inputs. Then map those concrete requirements against the existing
> contracts. Only implement a code change when a documented requirement cannot be
> satisfied by the existing seams."*

This is the right sequence, and the evidence supports it. Two refinements:

1. **The mapping step will mostly be configuration, not code.** On what I can see,
   the contracts already express field classification, idempotency, credential
   posture, network activation states, capability assessment and ownership
   proofs. The likely genuine gaps are provider-specific *adapters* — the module
   that speaks a particular provider's HTTP API — which is the one thing that
   cannot be written before the provider is known.

2. **One checklist item is a real design question, not an input.** Section 4's
   *Travel Rule requirements, if applicable* has no corresponding seam I can find.
   Unlike ownership proofs or idempotency, there is no
   `TravelRuleContract`. If a chosen jurisdiction and provider impose it, that
   is a candidate for genuinely new code, and it is worth asking the compliance
   vendor early rather than discovering it during integration.

## Script notes

- Section 2/7 paths, above — the only substantive defect.
- `$ErrorActionPreference="Stop"` is set, but every file read is guarded by
  `Test-Path`, so the missing directory degrades to `NOT FOUND` rather than
  aborting. The failure would have been silent, which is why it is worth naming.
- Sections 5, 9 and 10 pass `database` and `scripts` as `rg` roots; both exist,
  so those scans work.
- Section 8 correctly records presence only and prints no values. Section 11's
  hash comparison is the right pattern — expected values embedded, compared, and
  reported per file.

## Classification

**ENGINEERING: VERIFIED** — carried from CP369-R2/CP370: 227 suites, 24,444
assertions, 0 failures against real PostgreSQL; 979 assertions across
reconciliation and operator review; three-way physics digest proven; clean
install reproduces.

**COMMERCIAL: BLOCKED** on the same four, all external:

1. Deposit provider / rail
2. Payout / withdrawal provider
3. Compliance policy, vendors, jurisdictions, age
4. Supported USDT network activation

Nothing was activated, configured or changed. No secret was created, read for its
value, or written to evidence.
