# CP396 — CONTROLLED CANONICAL NETWORK REGISTRY MIGRATION

## CP396 RESULT: **BLOCKED** at Phase 6 — files changed: **NONE**

CP396 authorised the guard migration CP395 was blocked on, and that part is
genuinely unblocked. **Phase 6 is not.** Two of the three activation call sites
cannot have their direction established from source, because the posture
contracts they feed **have no direction for the field**.

Phase 6 says exactly what to do about that: *"Do not guess their intended
direction… If the intended direction cannot be established safely: STOP and
report the call site instead of assigning it arbitrarily."*

Evidence: `docs/CP396-BLOCKED-DIRECTION-CONTRACT-20261003-144535.txt` (167 lines).

---

## Final report

```
CP396 RESULT:                 BLOCKED (Phase 6 — direction contract undecidable)
FILES CHANGED:                NONE

CANONICAL NETWORK MODULE:     not created
KNOWN_NETWORKS:               still exactly one declaration —
                              server/payments/NetworkRegistry.js
DEPOSIT REGISTRY:             not created
PAYOUT REGISTRY:              not created

OLD GRAPH:                    adapter -> networks.js -> NetworkRegistry
                                -> PayoutProviderContract
                                   -> WithdrawalStateMachine
                                   -> payoutProvider
NEW GRAPH:                    unchanged

DEFAULT PAYOUT DIRECTION:     STILL PRESENT
DEPOSIT ACTIVATION:           CLOSED   (SUPPORTED_DEPOSIT_NETWORKS = [])
PAYOUT ACTIVATION:            CLOSED   (SUPPORTED_PAYOUT_NETWORKS = [])

CP393 REGRESSION:             PASS on all runnable suites; 4 NOT RUN (no DB)
AFFECTED NETWORK TESTS:       NetworkActivationReadinessTest    83/0
                              ProviderNetworkCompatibilityTest  82/0
                              WebhookSignatureTest             104/0
                              NowPaymentsAdapterTest           102/0
                              NowPaymentsSignatureTest          33/0
                              MoneyIngressProviderDispatchTest  46/0 (3 DB skips)
AFFECTED PAYOUT TESTS:        PayoutProviderContractTest       104/0
                              MoneyRailReadinessTest            86/0
FULL RUNNER:                  NOT RUN — no PostgreSQL, exceeds tool ceiling
BUILD:                        NOT ATTEMPTED — Windows node_modules
PHYSICS:                      TEXT / CONST / SIM / COLLIDER = all MATCH
PROTECTED FILES:              10/10 unchanged
SERVER/PAYMENTS ENTRY COUNT:  32  (no new file, no new directory)
GIT DIFF:                     empty
```

## Phase 6 — the three call sites, classified

### Site 1 — establishable, **and it is a latent bug**

`server/payments/ProductionActivationService.js:179`, inside
`readWorld({ environment, direction, network, provider, now })`:

```js
networkSupported: isSupportedNetwork(network) === true,
validatorReady: noneStartingWith("VALIDATOR_"),
...
moneyRailReady: direction === "DEPOSIT"
    ? DEPOSIT_RAIL_IMPLEMENTED === true
    : WITHDRAWAL_SEND_IMPLEMENTED === true,
```

The function **has `direction` in scope** and uses it three lines below. It does
not pass it to the network check. So `readWorld({ direction: "DEPOSIT" })`
currently answers `networkSupported` **against the PAYOUT allowlist**.

Intent is unambiguous: it should be `direction`. Classification: **ACTIVATION,
direction-carrying.**

Demonstrated rather than asserted:

```
isSupportedNetwork("USDT_TRON")                                        false
isSupportedNetwork("USDT_TRON", {direction:"DEPOSIT"})                 false
isSupportedNetwork("USDT_TRON", {direction:"DEPOSIT", allowlist:[...]}) true
```

The third line proves the parameter path works; the default never reaches the
deposit list. Both allowlists are empty today, so **this is not currently
moving money or enabling anything** — exactly as CP394 predicted. It becomes
observable the moment a deposit network is activated.

### Sites 2 and 3 — **not establishable from source**

`ProductionActivationService.js:918` → `describeActivationPosture({...})`
`ProductionActivationExecutionService.js:841` → `describeExecutionPosture({...})`

Both do:

```js
supportedNetworks: KNOWN_NETWORKS.filter((n) => isSupportedNetwork(n)).length,
registeredValidators: ...,
depositRail: DEPOSIT_RAIL_IMPLEMENTED,
payoutRail: WITHDRAWAL_SEND_IMPLEMENTED
```

The receiving contracts report **`depositRail` and `payoutRail` separately** but
collapse network support into **one direction-less number**. And at site 3 there
is no `direction` anywhere in `describeExecutionState`'s scope.

So the ambiguity is not in the call — it is in the **contract**. There is no
correct direction to supply, because the field does not have one. Assigning
`DEPOSIT` or `PAYOUT` would be me inventing a semantic for an activation posture
that two suites report on.

Classification for both: **ACTIVATION, direction-less by contract.**

## The decision CP397 needs

`supportedNetworks` has to mean something before the registry split can remove
the default. Two options, both decisions rather than implementations:

- **(a) Split the field** — `depositSupportedNetworks` and
  `payoutSupportedNetworks`. Most honest, and it matches how the same objects
  already treat `depositRail` / `payoutRail`. It changes the shape of two
  activation posture contracts.
- **(b) Define it as "supported in either direction"** — keeps the shape, but
  invents a semantic that does not exist today, and a single number that answers
  two questions is how this class of bug started.

I lean to **(a)**, because these contracts already distinguish the two rails one
line below, so a direction-less network count is the odd one out. But it changes
contracts whose suites — `ProductionActivationChainIntegrityTest`,
`ProductionActivationExecutionTest`, `ProductionActivationHandoffTest` — all
**self-skip here**, so I cannot see the consequences and will not choose for you.

## Why I did not do the safe part anyway

The canonical extraction needs two money-safety guards re-pointed — the
`KNOWN_NETWORKS` declarer pin and `L5r`'s exact-path rail-name exemption. CP396
authorises that, and I could have done it.

I didn't, because it cannot satisfy success criteria 8 and 9 while sites 2 and 3
remain undecided. The result would be a half-migrated tree that **still has the
ambiguous default**, with two money-safety guards already re-pointed, and no way
to verify any of it here. That trades two working guards for an unverifiable
partial result — and CP396's own instruction is "Do not force green."

The guard migration is one short step once the contract question is settled. It
is better spent in the same checkpoint as the Phase 6 fix.

## State confirmed unchanged

```
KNOWN_NETWORKS declarers      ["server/payments/NetworkRegistry.js"]  (exactly one)
server/payments entries       32, no new file, no new directory
server/network/               does not exist
known vs supported            6 known, 0 deposit-supported, 0 payout-supported
                              USDT_TRON, USDT_ETHEREUM, USDT_BSC,
                              USDT_POLYGON, USDT_SOLANA, USDT_ARBITRUM
payout provider               NONE, implemented = false
cryptomus / KYC / sanctions   none
new dependency                none
PROTECTED 10/10 unchanged     PHYSICS 4/4 MATCH
```

Twelve suites run here, **0 failures**. NOT RUN (DB-gated):
`CommercialMoneyRailReadinessTest`, `WebhookAuthenticityBoundaryTest`,
`WebhookConnectionLifecycleTest`, `WebhookReplayDeliverySafetyTest`,
`DepositExecutionGateIntegrationTest`, `DepositIdempotencyTest`,
`IngestionIdempotencyBoundaryTest`, `PaymentEventStateMachineTest`,
`PaymentEventIngestionTest`, `PaymentCreditProcessorTest`, plus the activation
suites named above.

## What I'd recommend

CP396 did produce the thing CP394 and CP395 were circling: **a concrete,
located latent bug** — `readWorld` answering a DEPOSIT question against the
PAYOUT allowlist — and the precise reason the rest cannot proceed.

**CP397**, in one pass on Windows with PostgreSQL:

1. Rule on `supportedNetworks` — (a) split, or (b) define. One line of decision.
2. Fix site 1 to pass `direction` (a one-word change, and the only true bug).
3. Apply the ruling to sites 2 and 3.
4. Remove the `direction = "PAYOUT"` default.
5. Then the CP396 migration as specified: canonical module under `server/network/`,
   deposit and payout registries, adapter repointed, the two guards re-pointed
   narrowly by exact path, CP393 closures re-measured (20 → expected 16).
6. Full runner, build, physics, protected hashes.

Step 1 is the only part that needs you. Everything after it is mechanical.

No payment network was activated. No file was changed.
