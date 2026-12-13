# CP397 — DIRECTION-SAFE ACTIVATION CONTRACT + CANONICAL NETWORK REGISTRY SPLIT

## CP397 RESULT: **BLOCKED** — migration complete, authoritative validation pending

Every phase of the migration is done and everything runnable here is green.
It is not PASS, for the reason criteria 16–17 name: the full Windows/PostgreSQL
runner with 0 skips is the authoritative result, and this container has no
PostgreSQL. Seventeen affected suites self-skip, including all four that assert
the posture shape I changed.

Evidence: `docs/CP397-REGISTRY-SPLIT-20261003-150727.txt` (185 lines).

---

## Final report

```
CP397 RESULT:                 BLOCKED (verification pending Windows + PostgreSQL)

ACTIVATION CONTRACT:          direction-explicit. No production network check
                              can be made without naming its direction, and an
                              unnamed direction answers false, never PAYOUT.

POSTURE CONTRACT:             supportedNetworks
                                -> depositSupportedNetworks
                                   payoutSupportedNetworks
                              No alias kept.

PRODUCTION ACTIVATION DIRECTION:
                              FIXED. readWorld now passes the `direction` it
                              already had. A second instance of the same bug was
                              found and fixed in ProductionApprovalDecisionService.

CANONICAL NETWORK MODULE:     server/network/CanonicalNetworkDefinitions.js
DEPOSIT REGISTRY:             server/network/DepositNetworkRegistry.js
PAYOUT REGISTRY:              server/network/PayoutNetworkRegistry.js

KNOWN_NETWORKS DECLARATIONS:  exactly 1, in the canonical module
DEPOSIT -> PAYOUT DEPENDENCY: NONE. Route closure and adapter closure both
                              reach zero payout modules.
INBOUND CLOSURE:              20 -> 16  (adapter closure: 8)

CP393 REGRESSION:             PASS on all runnable; the two closure suites are
                              DB-gated and NOT RUN
NETWORK TESTS:                NetworkDirectionBoundaryTest      37/0  (new)
                              NetworkActivationReadinessTest    83/0
                              WebhookSignatureTest             108/0  (104 -> 108)
                              ProviderNetworkCompatibilityTest  82/0
PAYOUT TESTS:                 PayoutProviderContractTest       104/0
                              MoneyRailReadinessTest            86/0
FULL RUNNER:                  122 classified, 60 PASS, 62 SKIP, 0 FAIL —
                              timed out at the tool ceiling, NOT a full run
BUILD:                        NOT ATTEMPTED (Windows node_modules)
PHYSICS:                      TEXT / CONST / SIM / COLLIDER = all MATCH
ACTIVATION:                   DEPOSIT CLOSED / PAYOUT CLOSED
PROTECTED FILES:              9/9 unchanged
SERVER/PAYMENTS ENTRY COUNT:  32, zero new directories
GIT DIFF:                     4 added, 8 production modified, 8 tests modified
```

## The two direction bugs

**Site 1 — `ProductionActivationService.readWorld`.** Was
`isSupportedNetwork(network)`, defaulting to PAYOUT. The `direction` parameter
had been in scope all along — `moneyRailReady` three lines below already used it.
Now `isSupportedNetwork(network, { direction })`.

**Site 1b — `ProductionApprovalDecisionService.assessIntegration`. Found during
CP397, not previously known.** `evaluateApproval` calls the *injected* predicate
positionally as `isSupportedNetwork(canonical, direction)`, but the raw registry
function was injected, whose signature is `(value, { direction, allowlist })`. So
the direction **string** was destructured as an options object: `direction` came
out `undefined` and the old default made it PAYOUT.

The fix is a wrapper — and `ApprovalVerificationService.productionReaders`
already had exactly that wrapper. The adapter existed in one place and not the
other, which is the whole bug.

Neither was observable: both allowlists are empty, so the wrong answer and the
right answer were both `false`. That is precisely why they survived this long,
and why CP397's removal of the default matters more than the two fixes.

## The architecture

```
OLD   adapter -> networks.js -> payments/NetworkRegistry
                                  -> PayoutProviderContract
                                     -> WithdrawalStateMachine
                                     -> payoutProvider
                                  -> ValidatorAttestation

NEW   CanonicalNetworkDefinitions        (imports NOTHING)
           |
           +-- DepositNetworkRegistry    (+ SUPPORTED_DEPOSIT_NETWORKS)
           +-- PayoutNetworkRegistry     (+ SUPPORTED_PAYOUT_NETWORKS)

      adapter -> networks.js -> CanonicalNetworkDefinitions
```

`NetworkRegistry` **re-exports** the canonical names, so all 36 suites and 10
production importers keep working unchanged — and a re-export is not a
declaration, which is why there is still exactly one.

Measured, not assumed:

```
route closure    20 -> 16     payout-only files: NONE
adapter closure        8      payout-only files: NONE
NetworkRegistry in route closure: false
```

The directional registry is what actually removes the bug class. There is no
`direction` argument to omit, because the module *is* the direction — asking the
wrong question now requires importing the wrong file, which a reader sees and a
test asserts.

## Guard migration — narrow, and coverage went up

**Declarer pin** (`NetworkActivationReadinessTest`): still exactly one
declaration at one exact path; only the expected path moved, which is the
purpose of the checkpoint. 83/0.

**`WebhookSignatureTest`**: `L5`'s 32-entry `server/payments` enumeration is
**untouched** and no directory was added there. `L5r` I **extended** rather than
re-pointed — because moving `KNOWN_NETWORKS` out of `server/payments` would have
meant the six network names sat in a file nothing scanned. That would have been a
silent loss of coverage dressed as a passing test. So the scan now covers the
canonical file too, exempting only its `KNOWN_NETWORKS` declaration, by exact
path:

```
L5r-b  the canonical file names no rail, once that declaration is set aside
L5r-c  and the exemption is NARROW - a rail planted elsewhere in that
       same file is still caught
L5r-d  the exemption is an exact path, not a directory or a pattern
L5r-e  server/payments declares KNOWN_NETWORKS nowhere
```

104 → 108 assertions.

## New suite: `NetworkDirectionBoundaryTest` — 37/0, and it runs without a database

That last part is the point. The bug it pins was invisible *because* both
allowlists are empty, so a DB-gated test would have been the wrong place for it.

```
A  one vocabulary: exactly one declaration; canonical module imports NOTHING;
   six networks preserved in order; normalisation unchanged; re-export verified
B  KNOWN is not SUPPORTED, in either direction; both lists empty and frozen
C  independence (Phase 10 J/K): deposit-activating a network does not
   payout-activate it, and the reverse; counts move independently; an
   injected list still cannot smuggle in an unknown network
D  no default remains: source has no `direction = "PAYOUT"`; an unnamed
   direction answers false; both fixes asserted; bare-call detector bites
E  posture: no `supportedNetworks` field on either contract; both directions
   independent; no misleading alias
F  boundary A-F, each with the F7 non-vacuity twin proving the payout
   detector bites on NetworkRegistry's own closure
```

`F7` is the one I'd point at: it asserts `NetworkRegistry`'s closure *does* still
reach the payout subtree. Without it, F1–F6 could pass on a detector that never
matches anything.

## Why this is BLOCKED rather than PASS

Seventeen affected suites self-skip here, and they include the four that assert
the posture shape I changed — `ProductionActivationChainIntegrityTest`,
`ProductionActivationExecutionTest`, `ProductionActivationHandoffTest`,
`ProductionControlPlaneRecoveryTest` — plus both CP393 closure suites, whose
`CLOSURE` I moved from 20 to 16. I edited those assertions by static analysis and
verified every predicate I could, but I have not seen them execute.

I will not call that PASS, and criterion 17 says not to.

## What Windows must confirm

```
1. PostgreSQL listening, then npm ci
2. npm test        expect 231 suites (CP397 adds one), 0 failed, 0 skipped
                   expect the assertion total to rise (+37 new, +4 L5r)
3. specifically:   ProductionActivationChainIntegrityTest
                   ProductionActivationExecutionTest       O8/O9 posture split
                   ProductionActivationHandoffTest
                   ProductionControlPlaneRecoveryTest
                   WebhookConnectionLifecycleTest          B10/S1/V8b closure = 16
                   WebhookReplayDeliverySafetyTest         Q2/Q2b/Q2c/Q2e closure = 16
                   AddressValidatorBoundaryTest            NetworkRegistry source pins
                   NetworkDestinationSafetyTest            payout-side network checks
4. npm run build
5. node scripts/physics-digest.mjs
```

A prediction worth checking rather than trusting: `V8b`'s expected
module-level-collection map is now `{}`. CP393 had to name three static dispatch
tables (`VALIDATORS`, `DISPOSITIONS`, `TRANSITIONS`/`ACTORS`) because
`NetworkRegistry` and the payout modules were in the closure. They are not any
more, so CP266's original claim — *not one module-level collection anywhere in
the closure* — is true again at full scope. If that assertion fails on Windows,
something is still reaching those modules.

## If it comes back green

Next would be **CP398 — deposit activation input gate**: the architecture is now
direction-safe and the closure is clean, so the remaining work is commercial, not
structural. The eight CP386 inputs are unchanged, and the first one to arrive
(a compliance answer, or a chosen network) is what unblocks anything further.

No payment network was activated. Deposit and payout activation both remain
closed, with six known networks and zero supported in either direction.
