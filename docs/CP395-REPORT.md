# CP395 — CANONICAL NETWORK / DEPOSIT-PAYOUT REGISTRY SEPARATION

## CP395 RESULT: **BLOCKED** — files changed: **NONE**

The target architecture cannot be built without deliberately re-pointing two
money-safety guards that pin network vocabulary to one named file. That is a
decision for you, not an implementation detail I should take — and CP395's own
Phase 15 rejects "weakening dependency guards".

I stopped before editing anything. No source file, no test, no activation state.

Evidence: `docs/CP395-BLOCKED-REGISTRY-SPLIT-20261003-143931.txt` (131 lines).

---

## Final report

```
CP395 RESULT:                      BLOCKED
FILES CHANGED:                     NONE

CANONICAL NETWORK DEFINITIONS:     not created - blocked (see below)
DEPOSIT REGISTRY:                  not created - blocked
PAYOUT REGISTRY:                   not created - blocked

OLD DEPENDENCY:                    adapter -> networks.js -> NetworkRegistry
                                     -> PayoutProviderContract
                                        -> WithdrawalStateMachine
                                        -> payoutProvider
NEW DEPENDENCY:                    unchanged - no refactor performed

DEPOSIT -> PAYOUT TRANSITIVE IMPORT:  YES (unchanged; CP394 proved it carries
                                      no runtime capability)
DEFAULT PAYOUT DIRECTION:             STILL PRESENT

DEPOSIT ACTIVATION:                CLOSED  (SUPPORTED_DEPOSIT_NETWORKS = [])
PAYOUT ACTIVATION:                 CLOSED  (SUPPORTED_PAYOUT_NETWORKS = [])
                                   DEPOSIT_RAIL_IMPLEMENTED = false
                                   WITHDRAWAL_SEND_IMPLEMENTED = false
                                   payout provider = NONE
                                   6 known networks, 0 supported either direction

CP393 REGRESSION:                  PASS on everything runnable; 4 suites NOT RUN
FULL RUNNER:                        NOT RUN - no PostgreSQL, exceeds tool ceiling
BUILD:                              NOT ATTEMPTED - Windows node_modules
PHYSICS:                            TEXT / CONST / SIM / COLLIDER = all MATCH
PROTECTED FILES:                    9/9 unchanged
GIT DIFF:                           empty - CP395 changed nothing
```

## The blocker, measured

### 1. The `KNOWN_NETWORKS` declarer pin

`server/tests/NetworkActivationReadinessTest.js` ~line 1014 walks all of
`server/`, collects every file matching `export const KNOWN_NETWORKS =`, and
asserts:

```js
return declarers.length === 1 &&
    declarers[0].endsWith("NetworkRegistry.js");
```

Measured today: `declarers = ["server/payments/NetworkRegistry.js"]`.

**Any** canonical extraction moves that declaration and fails this. A re-export
does not help — a re-export is not `export const KNOWN_NETWORKS =`, so the
declarer becomes the canonical module and `.endsWith("NetworkRegistry.js")` is
false. This suite **runs in this container** (83 passed, 0 failed), so the
failure is certain rather than predicted.

### 2. `WebhookSignatureTest` L5 / L5r

`L5` compares `readdirSync("server/payments").sort()` against an **exact 32-entry
list**. `readdirSync` is non-recursive and compares *entries*, so a new
subdirectory (`server/payments/network/`) is itself an entry and fails — this is
the same guard that forced CP389's NOWPayments verifier out to
`server/providers/`.

`L5r` then scans each listed module for rail names, with a deliberately narrow
exemption keyed to the **filename**:

```js
if (name === "NetworkRegistry.js") {
    return source.replace(
        /export const KNOWN_NETWORKS = Object\.freeze\(\[[\s\S]*?\]\);/, "");
}
```

So a new flat file in `server/payments` holding `USDT_TRON … USDT_ARBITRUM` gets
**no exemption** and trips the rail-name scanner. This suite also runs here
(104 passed, 0 failed).

Placing the canonical module outside `server/payments` (e.g. `server/money/network/`)
avoids L5/L5r — but blocker 1 still applies.

### 3. The minimal alternative is blocked too

CP394 identified a single offending edge: `NetworkRegistry` importing
`SUPPORTED_PAYOUT_NETWORKS` for `isSupportedNetwork`'s payout branch. I measured
that `NetworkRegistry` does **not** re-export it — it is consumed only at line
233 — so removing the import breaks no external consumer. That looked like the
clean one-edge fix. It is not:

- **(a) Keep a local empty payout allowlist in `NetworkRegistry`.** This creates a
  *second source of truth* that silently disagrees with `PayoutProviderContract`
  the moment payout activates — `NetworkRegistry` would answer "unsupported" for a
  network the real list contains. Phase 15 rejects duplicate network-definition
  sources, and rightly: this is **strictly worse** than the coupling it removes.
- **(b) Make `direction: "PAYOUT"` require an explicit allowlist.** This changes
  behaviour for the three callers that omit options —
  `ProductionActivationService.js:179` and `:918`,
  `ProductionActivationExecutionService.js:841` — and
  `ProductionActivationExecutionTest` and `ProductionActivationChainIntegrityTest`
  both **self-skip here**. I would be changing a money-adjacent predicate's
  contract with no way to see the result.

## Why I treated this as a stop rather than a judgement call

The guards encode a real invariant, deliberately: **network vocabulary is declared
in exactly one named file, and `server/payments` holds exactly 32 enumerated
rail-neutral entries.** CP395's target architecture contradicts that invariant *by
design* — splitting the registry means the vocabulary moves.

That contradiction has to be resolved by deciding the invariant is no longer the
right one. It is not something to settle by quietly editing the assertion.

I did re-baseline a frozen hash in CP391 (`S1`), so the line I am drawing is worth
stating. There, I changed a file deliberately and re-pinned an exact hash to an
exact new value — nothing was loosened. Here, `L5r`'s exemption would have to
**widen from one filename to two**, which is a semantic loosening of a rail-name
scanner whose own comment explains why the exemption is narrow. That is the
difference, and it is the difference Phase 15 names.

## What is confirmed intact

```
WebhookSignatureTest             104 passed, 0 failed
NowPaymentsAdapterTest           102 passed, 0 failed
NowPaymentsSignatureTest          33 passed, 0 failed
MoneyIngressProviderDispatchTest  46 passed, 0 failed, 3 skipped (DB)
NetworkActivationReadinessTest    83 passed, 0 failed
ProviderNetworkCompatibilityTest  82 passed, 0 failed
PayoutProviderContractTest       104 passed, 0 failed
DepositSafetyGateTest             97 passed, 0 failed
MoneyRailReadinessTest            86 passed, 0 failed
ProductionIntegrationApprovalTest 106 passed, 0 failed

PROTECTED 9/9 unchanged      PHYSICS 4/4 MATCH
CLOSURE still 20 ; DELIVERY_PATH still 16
```

NOT RUN (DB-gated): `CommercialMoneyRailReadinessTest`,
`WebhookAuthenticityBoundaryTest`, `WebhookConnectionLifecycleTest`,
`WebhookReplayDeliverySafetyTest`, `DepositExecutionGateIntegrationTest`,
`DepositIdempotencyTest`, `IngestionIdempotencyBoundaryTest`,
`PaymentEventStateMachineTest`, `PaymentEventIngestionTest`,
`PaymentCreditProcessorTest`, plus the five NetworkRegistry-pinning suites
(`AddressValidatorBoundaryTest`, `NetworkDestinationSafetyTest`,
`ProductionValidatorRegistrationTest`, `ProductionActivationHandoffTest`,
`ProductionControlPlaneRecoveryTest`).

## The decision you need to make

CP395 is achievable, but it needs one explicit ruling first:

> **Should `KNOWN_NETWORKS` continue to be pinned to `NetworkRegistry.js` by
> filename, or should the pin move to a canonical definitions module?**

If the pin should move, CP396 is a clean piece of work, in this order:

1. **Re-point the two guards deliberately, as the stated purpose of the
   checkpoint** — `NetworkActivationReadinessTest`'s declarer assertion to the
   canonical module, and `L5r`'s vocabulary exemption to the canonical filename.
   Both stay exact; neither becomes a pattern or a count.
2. Create the canonical module **outside `server/payments`** (`server/money/network/`
   or similar) so `L5`'s 32-entry enumeration is untouched.
3. Build `DepositNetworkRegistry` / `PayoutNetworkRegistry` over it.
4. Repoint `providers/nowpayments/networks.js` and `adapter.js` at the canonical
   module — this is the two-line change that actually drops the closure 20 → 16.
5. Make the three default-direction call sites explicit, preserving today's
   behaviour exactly, and record that the intent at those sites was never traced.
6. Add the Phase 10 A–K boundary assertions.

**It has to run on Windows with PostgreSQL.** 36 suites reference
`NetworkRegistry` and 43 reference `payoutProvider`; five of the suites holding
`NetworkRegistry` source pins self-skip here, so this container cannot tell you
whether step 1 broke something else.

If the pin should **stay**, then CP394's Decision B stands as the final answer:
the coupling is safe, carries no capability, and is not worth the churn. That is a
defensible outcome — the four payout files in the closure are frozen tables and
synchronous predicates with no async exports and no IO.

No payment network was activated. I have not started CP396.
