# CP394 — DEPOSIT/PAYOUT DEPENDENCY BOUNDARY ANALYSIS

## CP394 RESULT: **ANALYSIS COMPLETE** — files changed: **NONE**

**DECISION: B — SAFE BUT UNNECESSARY COUPLING.**

Payout modules are **not reachable** from inbound deposit control flow, but the
dependency boundary is broader than a money ingress wants.

Evidence: `docs/CP394-DEPOSIT-PAYOUT-BOUNDARY-20261003-143202.txt` (212 lines).

---

## Final report

```
CP394 RESULT:        ANALYSIS COMPLETE

DEPENDENCY ROOT:     NetworkRegistry.isSupportedNetwork(value, { direction })
                     is BIDIRECTIONAL - one exported function answers the
                     allowlist question for deposits AND payouts - so the
                     module imports BOTH allowlists. The deposit path imports
                     canonicalNetwork from that module and inherits the payout
                     import at MODULE granularity, because ES modules load
                     whole files.

DEPOSIT -> PAYOUT RUNTIME REACHABILITY:   NO
SECURITY BLOCKER:                         NO

CLOSURE:             20 files -> 16 actually required
                     (the 4 payout-only files enter solely via NetworkRegistry)

ACTIVATION:          DEPOSIT NETWORKS = []  (empty, frozen)
                     PAYOUT NETWORKS  = []  (empty, frozen)
                     PRODUCTION RAIL  = DISABLED
                                        DEPOSIT_RAIL_IMPLEMENTED = false
                                        WITHDRAWAL_SEND_IMPLEMENTED = false
                                        payout provider = NONE, implemented=false

CODE CHANGES:        NONE

TESTS:               No test was run as verification of a change, because
                     there was no change. Integrity re-confirmed:
                     protected 8/8 hashes unchanged, physics 4/4 MATCH.

PHYSICS:             TEXT / CONST / SIM / COLLIDER = MATCH

RECOMMENDATION:      Split canonical network metadata from directional
                     allowlists (CP395). Not urgent, not a security fix.
```

## Phase 2 — the exact chain, and where it crosses

Every named binding in this graph is **referenced** in the importing file's
executable body. There are no dead imports; the coupling is real, not an
artefact of a leftover import line.

```
adapter.js ──┬─ ./signature.js      { verifyNowPaymentsIpn }
             ├─ ./config.js         { IPN_SIGNATURE_HEADER, PROVIDER_ID, ipnSecret }
             ├─ ./status.js         { dispositionFor, isCreditable }
             ├─ ./amount.js         { ... } ── ../../config/stakes.js { UNITS_PER_USDT }
             ├─ ./networks.js ──┐
             └─ NetworkRegistry { NETWORK_UNRESOLVED }
                                │
   networks.js ─────────────────┴─> NetworkRegistry
                 { KNOWN_NETWORKS, NETWORK_UNRESOLVED, canonicalNetwork }
                 WHY: turn a provider currency code into a CHAIN, and re-check
                      the hand-written table against the registry

   *** THE CROSSING ***
   NetworkRegistry ─┬─ config/deposits.js      { SUPPORTED_DEPOSIT_NETWORKS }
                    ├─ ValidatorAttestation.js { buildValidatorIdentity,
                    │                            classifyProductionValidator }
                    └─ PayoutProviderContract  { SUPPORTED_PAYOUT_NETWORKS }
                           │
                           ├─ WithdrawalStateMachine { WITHDRAWAL_STATE }
                           └─ payoutProvider        { PAYOUT_ERROR }
                                  └─ config/payments { WITHDRAWAL_SEND_IMPLEMENTED }
```

## Phase 3 — root cause: **A and C together**

`NetworkRegistry.js:218`:

```js
export function isSupportedNetwork(value, {
    direction = "PAYOUT",
    allowlist = undefined
} = {}) {
    ...
    : direction === "DEPOSIT"
        ? SUPPORTED_DEPOSIT_NETWORKS
        : SUPPORTED_PAYOUT_NETWORKS;
```

**A** — the registry holds both directional registries. **C** — payout network
configuration is therefore imported by a module presented as generic.

The decisive detail: **`canonicalNetwork` — the only registry function the
deposit path calls — contains zero payout references.** The payout import exists
for a *sibling* function the deposit path never invokes. So the coupling lives in
the module boundary, not the call graph, and that is exactly the kind of coupling
ES modules make invisible.

## Phase 5 — security boundary: **NO**, with five independent reasons

> *Can an inbound NOWPayments deposit request invoke payout functionality through
> ordinary application control flow?*

**No.** Not one reason below relies on the others:

1. **No payout binding crosses into the deposit path.** The adapter holds
   `NETWORK_UNRESOLVED`; `networks.js` holds `KNOWN_NETWORKS`,
   `NETWORK_UNRESOLVED`, `canonicalNetwork`. All data and one pure function.
   `SUPPORTED_PAYOUT_NETWORKS` stays inside `NetworkRegistry`.
2. **The payout subtree cannot perform IO at all.** Zero `async` exports across
   all four modules. No `fetch`, no `axios`, no `.query(`, no `.connect(`, no
   `new Pool`, no `child_process`. They are frozen tables and synchronous
   predicates.
3. **Zero module-load side effects.** No non-declaration top-level statement in
   any of the four, so importing them *does* nothing.
4. **The only reachable provider object refuses.** `resolveProvider()` returns
   `{ name: "NONE", implemented: false }`, and `submit()` returns a refusal. Its
   own comment: *"there is no argument, no environment read and no second
   branch."*
5. **Every module that could move money outward is outside the closure** —
   `WithdrawalService`, `PayoutRecoveryWorker`, `withdrawals.routes`,
   `WithdrawalSettlementService`, `WithdrawalDestinationService`.

So the four payout files contribute **vocabulary**, not capability.

## Phase 4 — classification

| Module | Class | Why, from source |
|---|---|---|
| `NetworkRegistry.js` | **4** SHARED MONEY INFRA | Canonical chain vocabulary (pure data) **plus** a bidirectional allowlist predicate. The dual role is the root cause. |
| `PayoutProviderContract.js` | **3** PAYOUT INFRA | Payout request/outcome vocabulary and validators. Deposit touches one constant, indirectly. |
| `WithdrawalStateMachine.js` | **6** STATE MACHINE | Withdrawal lifecycle tables + transition predicates. Pure, synchronous. |
| `ValidatorAttestation.js` | **7** VALIDATION/ATTESTATION | Validator identity and production classification. Pure. |
| `payoutProvider.js` | **5** PROVIDER EXECUTION *(inert)* | Would be execution, but can only return `NullPayoutProvider` while the flag is false. |
| `config/deposits.js` | **2** DEPOSIT INFRA | Deposit allowlist, asset, posture. |
| `config/stakes.js` | **1** PURE DATA | `UNITS_PER_USDT`. |
| `providers/nowpayments/*` | **2** DEPOSIT INFRA | The rail itself. |

## Phase 9 — closure breakdown

```
10  deposit ingress, genuinely required
 5  shared config/infra (database, deployment, deposits, payments, stakes)
 1  canonical network (NetworkRegistry — bidirectional today)
 4  payout-only, present SOLELY via NetworkRegistry
--
20
```

A split removes exactly those four: **20 → 16**. Notably **16 is already the
`DELIVERY_PATH` CP393 pinned**, so the replay-delivery scans are already limited
to the true inbound path and would need no change — the split would simply make
`CLOSURE` and `DELIVERY_PATH` coincide, and the four named exclusions could go
away.

## Phase 8 — test impact of a future split (nothing modified here)

```
NetworkRegistry             36 suites
SUPPORTED_DEPOSIT_NETWORKS  36 suites
SUPPORTED_PAYOUT_NETWORKS   31 suites
payoutProvider              43 suites
WithdrawalStateMachine      16 suites
ValidatorAttestation         9 suites
providers/nowpayments        8 suites
```

This is the reason to do it as its own checkpoint. `NetworkRegistry` is
referenced by 36 suites and `payoutProvider` by 43; the two closure pins would
move from 20 to 16, and `CommercialMoneyRailReadinessTest`'s whole-tree scans
(DP0, DP2a) would see a new file. All of it is tractable, none of it is a
one-line change, and most of the affected suites are DB-gated.

## Phase 11 — minimal recommended CP395 design

Current:

```
deposit adapter -> combined registry -> payout contract -> payout provider
```

Proposed:

```
CanonicalNetworkDefinitions   (KNOWN_NETWORKS, NETWORK_UNRESOLVED,
                               canonicalNetwork, address shape — PURE DATA)
        |
        +-- DepositNetworkRegistry  (+ SUPPORTED_DEPOSIT_NETWORKS)
        +-- PayoutNetworkRegistry   (+ SUPPORTED_PAYOUT_NETWORKS)
```

The deposit adapter imports **only** `CanonicalNetworkDefinitions` — which is all
it has ever used — so neither registry imports provider execution code and the
ingress closure drops to 16.

Two things I want to flag about this, rather than present it as obviously right:

- **`isSupportedNetwork`'s default would have to be decided explicitly.** Today
  `direction` defaults to `"PAYOUT"`. Two callers —
  `ProductionActivationService.js:179` and `:918`, and
  `ProductionActivationExecutionService.js:841` — call it with **no options at
  all**, so they silently get the payout list. Both allowlists are empty, so
  there is no observable difference today and **this is not a current defect**. I
  did not trace whether payout is the intended direction at those three sites. A
  split forces that question to be answered, which is an argument for doing it
  *before* either allowlist becomes non-empty.
- **A smaller variant exists**: drop the `SUPPORTED_PAYOUT_NETWORKS` import from
  `NetworkRegistry` and require payout callers to pass `allowlist` explicitly.
  Fewer files, but it changes the default behaviour of a shared predicate, which
  is riskier than adding a pure-data module.

## What I checked and did *not* report as a problem

Three call sites pass a positional second argument to `isSupportedNetwork`
(`ApprovalVerificationContract.js:639`, `ProductionApprovalContract.js:1315`),
which looked like a signature mismatch against the registry's options object.
It is not: both receive `isSupportedNetwork` as an **injected parameter**
(`isSupportedNetwork = () => false` in `verifyNetwork`'s destructured defaults),
deliberately, so those modules *"consume CP220 without importing it"*. The
positional argument matches the injected contract. No defect.

There are genuinely two different functions named `isSupportedNetwork` —
`config/deposits.js:183` with `(value, networks)` and `NetworkRegistry.js:218`
with `(value, { direction, allowlist })`. Every importing caller I traced uses
the one matching its call shape. Worth knowing before a refactor renames
anything.

## Phase 7 / 12 — nothing moved

```
SUPPORTED_DEPOSIT_NETWORKS   []           SUPPORTED_PAYOUT_NETWORKS  []
DEPOSIT_RAIL_IMPLEMENTED     false        WITHDRAWAL_SEND_IMPLEMENTED false
payout provider              NONE, implemented = false

PROTECTED 8/8 unchanged (server.js, signature.js, payments.routes.js,
PlayerDisconnectGrace, MatchAbandonmentService, MatchSettlementService,
GameplayScene, PhysicsConstants)

PHYSICS TEXT      bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6  MATCH
PHYSICS CONST     bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591  MATCH
PHYSICS SIM       71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194  MATCH
PHYSICS COLLIDER  af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb  MATCH
```

**Script defect:** Phase 12 lists `server/payments/payments.routes.js`, which does
not exist. The route is `server/routes/payments.routes.js`; I hashed the real one.
This is the same class of path error noted in CP356/357/380/386.

## Recommendation

The coupling is **safe today and worth tidying before activation, not because of
it.** No deposit request can reach payout execution, and the four payout files in
the closure carry no capability — so there is no security work here and I would
not rush a refactor into a money path on the strength of a tidiness argument.

What makes it worth a checkpoint is the *second* finding: the shared predicate
defaults to `"PAYOUT"`, and three activation-service callers rely on that default.
While both allowlists are empty that is unobservable. The moment either becomes
non-empty it stops being unobservable, and a wrong answer there is a wrong answer
about which chain may receive or send money.

So: **CP395 — split canonical network metadata from the directional allowlists**,
scoped to that, with the `direction` default made explicit at every call site, run
on the Windows host where the 36 affected suites can actually execute. I have not
started it.
