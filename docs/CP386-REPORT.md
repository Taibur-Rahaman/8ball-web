# CP386 — COMMERCIAL ACTIVATION INPUT GATE

## CP386 STATUS: **COMPLETE** — terminal audit, stopping rule adopted

```
Contracts present        : 6/6, hashed
Protected content        : 6/6 VERIFIED
Physics digests          : unchanged
Travel Rule code terms   : 0
Vendor packages          : NONE (13 deps)
HTTP clients in payments : 0
Engineering blocker introduced : NONE
```

Evidence:
`docs/CP386-COMMERCIAL-ACTIVATION-INPUT-GATE-20261002-115818.txt` (70 lines).

---

## The stopping rule — adopted, and I'd hold to it

§18:

> *"Do not create another generic commercial audit after CP386. Proceed to
> implementation only when an actual external input arrives."*

This is the right place to stop, and it matches what the evidence has been showing
for several checkpoints. CP382 produced two new facts from 36 sections; CP383
produced one (its own defect); CP386 produced none beyond a contract hash baseline.
The surface is characterised.

The eight named inputs are the correct triggers:

```
1. selected deposit provider          5. provider technical documentation
2. selected payout provider           6. production credential provisioning
3. compliance policy/vendor decision  7. destination ownership mechanism
4. selected USDT network(s)           8. production approval
```

I would add the one exception established in CP384/CP385: **a defect found in the
audit tooling itself** still warrants a short corrective pass, because that tooling
is what the eventual production verification depends on. Four such defects were
found and all four are now closed — DB self-skip, corrupted hash, zero-file hash
check, and SwiftShader-by-omission (which turned out to be closed all along, in the
specs rather than the configs).

## New in CP386 — the contract hash baseline

The six activation contracts now have recorded hashes, which is a genuine addition:
it means a future checkpoint can prove the seams a provider will be mapped onto
have not drifted since this gate was set.

```
DepositProviderContract.js        74CE23D3B4B07633…   510 lines
PayoutProviderContract.js         FEE13EA8BF0C0CED…
NetworkActivationContract.js      006289904A4A31A0…
ProviderCompatibilityContract.js  19940F322E9DE926…
DestinationOwnershipContract.js   E460A6C19B1014D3…
ProductionApprovalContract.js     0683E945A4E84C63…
```

Full 64-character hashes are in the evidence file.

## Terminal state snapshot

**Commercial — all external or configuration:**

```
DEPOSIT_RAIL_IMPLEMENTED     = false            (config/deposits.js:73)
DEPOSIT_RAIL_STATUS          = "NOT_ENABLED"    (DepositActivationReadiness.js:1136)
SUPPORTED_DEPOSIT_NETWORKS   = Object.freeze([]) (config/deposits.js:96)
SUPPORTED_PAYOUT_NETWORKS    = Object.freeze([]) (PayoutProviderContract.js:87)
COMPLIANCE_POLICY_CONFIGURED = false            (ComplianceModel.js:202)
ALLOWED_JURISDICTIONS        = Object.freeze([]) (ComplianceModel.js:220)
PAYOUT_PROVIDER_NOT_IMPLEMENTED / WITHDRAWALS_UNAVAILABLE
```

Six KNOWN networks, zero SUPPORTED, zero ACTIVATED.

**Engineering — verified, with two configuration gaps:**

| Area | State |
|---|---|
| Withdrawal chokepoint, concurrency, duplicates | A — verified CP379/CP380 |
| `MAX_ACTIVE_WITHDRAWALS = 3` | A — enforced in-lock |
| Contention testing | A — real DB races |
| Money-unit boundary, `UNITS_PER_USDT = 1_000_000` | A — 0 float ops |
| Production DB + endpoint guards | A — dual-sided |
| Reconciliation + operator review | A — 979 assertions on Windows |
| Withdrawal static amount min/max | **C** — seam at `:439`, no value |
| Withdrawal aggregate daily/rolling | **C** — seam in-lock after `:460`, no value |
| Provider HTTP integration | absent by design — 0 clients, 0 vendor packages |

**Travel Rule:** 0 code terms. No implementation assumed; decision input required;
candidate new seam only if the chosen jurisdiction and provider require it.

**Destination ownership:** `existsImpliesOwnership = () => false`,
`validatedImpliesOwnership = () => false` — unchanged, and the mechanism remains a
decision.

## Script note

§9 passes `server/contracts` as an `rg` search path. **That directory does not
exist** — the contracts are in `server/payments`. `rg` emits a path error there;
because it is a native exit code rather than a PowerShell exception, the `Run`
wrapper does not rethrow, so the section completes with an error line embedded in
its output. The other paths in that section carry the actual evidence, so the
conclusion is unaffected. This is the fifth checkpoint to reference
`server/contracts`; it may be worth a global search-and-replace in whatever
template these are generated from.

## Integrity

```
HASH PASS | server/server.js
HASH PASS | server/net/PlayerDisconnectGrace.js
HASH PASS | server/services/MatchAbandonmentService.js
HASH PASS | server/services/MatchSettlementService.js
HASH PASS | src/game3d/gameplay/GameplayScene.js
HASH PASS | src/game3d/physics/PhysicsConstants.js
PROTECTED: 6/6 VERIFIED

PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

That baseline has held across `npm ci`, a 227-suite DB-backed run, a production
build, seven browser specs, and twenty-two consecutive audit checkpoints.

---

## Where this leaves the project

**Engineering is complete and verified.** On the Windows run of 2026-10-01: 227
suites, 24,444 assertions, 0 failures against real PostgreSQL; CP350's terminal
lifecycle confirmed on D3D11 with the money contract observed on a live socket;
the three-way physics digest proven across a successful build; `npm ci` reproducing
in 47 seconds.

**Two engineering items remain, both configuration:** the static and aggregate
withdrawal amount values. Both seams exist, are authoritative and singular, and
the correct insertion point for each is documented with line references.

**Everything else is commercial.** A deposit provider, a payout provider, four
compliance vendor or policy decisions, jurisdictions and age, network activation,
production credentials, an ownership mechanism, and a named approval chain. None of
it is code work, and none of it is unblocked by further auditing.

The next useful checkpoint is not an audit. It is whichever of the eight inputs
arrives first.
