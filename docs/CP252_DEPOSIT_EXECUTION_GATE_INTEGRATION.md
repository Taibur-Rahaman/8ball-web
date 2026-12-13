# CP252 — Deposit Execution Gate Integration

**Status: PASS — DEPOSIT EXECUTION GATE WIRED (RAIL NOT LIVE)**
**Date: 2026-09-23**
**Predecessor: CP251 — STATUS: PASS — INTEGRATION READY**

---

## 1. What changed

CP251 located a precise position in the real deposit credit
path where a compliance gate could go. CP252 put one there.

`server/payments/PaymentCreditProcessor.js` now imports CP250's
`evaluateExecution` and `executionPermitted`, and consults them
at **step 4.5** — after every payment control, immediately
before `wallet.credit`, the first irreversible step.

```js
const decision = await compliance({ event, intent });

if (!executionPermitted(decision)) {
    return {
        outcome: OUTCOME.REJECT,
        reason: REFUSAL.COMPLIANCE_NOT_PERMITTED
    };
}
```

The gate arrives through the **existing** `deps` seam the
function already had for `wallet`, `hash` and `networks`. No
new injection point, no new parameter, no new module.

The production default is `productionExecutionGate`, which
supplies no evidence and no monitoring — so with nothing wired
behind it, **it refuses.** Fail-closed by construction rather
than by configuration.

Nothing else changed. No rail enabled, no webhook secret, no
provider, no RPC, no network, no credential, no payout
submission, no `SUBMITTED` write.

---

## 2. Two mutants were found still applied to production source

Before any new work, a tree audit compared every mutant's
target string against the repository. Two were missing, which
means two mutations were **still applied**:

| Mutant | Left in the tree as |
|---|---|
| **EG25** | `REFUSAL_FOR_DECISION.EXPIRED = null` — expired compliance fell through to `COMPLIANCE_NOT_SATISFIED`, telling an operator the subject *failed* when the evidence had merely gone *stale* |
| **PD04** | `subjectKind: "BUSINESS"` in the production gate — which demands KYB rather than KYC |

Both were restored and both are now covered by named
assertions (O20, O21).

The cause was the harness, not the mutants. Its `finally`
block restores the original, and a `finally` does not run when
the process is SIGKILLed by a tool-level timeout — which had
happened twice. The harness now writes a **restore journal**
to disk *before* mutating and replays it on startup, so a
killed run repairs itself on the next one.

This is recorded here rather than quietly fixed because a
mutation harness that can leave a mutation behind is worse
than no harness: every later run is measuring a tree nobody
believes is mutated.

---

## 3. The first mutation campaign failed, and why

84 mutants, **51 alive**. The diagnosis was not a weak
implementation — it was a weak oracle.

CP252's suite asked *"does this credit?"*. The gate has five
independent controls, so deleting any one of them still leaves
the deposit refused **by a different one**. That is good
engineering and a terrible test: a control can rot without a
single assertion noticing. Defence in depth makes
outcome-level assertions insensitive.

The fix was to stop asserting the outcome and start naming the
**control**. Sections N37a–N37t, O and P assert by refusal
code, by predicate, and by the distinguishing detail string:

- `O1` a non-object request refused **by** `NOT_AN_OBJECT`
- `O2` a missing subject refused **by** `MISSING_SUBJECT`
- `O9` no ownership check injected → refused **by**
  `DESTINATION_OWNERSHIP_NOT_PROVEN`, with `O9b` injecting a
  permitting check to prove the refusal came from *that*
  control
- `O21` `EXPIRED` has its own code, distinct from `FAIL`

Every one of these has a non-vacuity twin proving the control
is *not* firing on the clean case.

---

## 4. Mutation campaign — 88 mutants, 87 killed, 1 equivalent

Zero crashes counted as kills. Zero invalid.

The single survivor is **OR01**, which moves a comment. It is
in the set deliberately: a comment-only mutation that scored
as a kill would mean the harness was measuring something other
than behaviour.

Four mutants survived the outcome-level suite and were
examined individually rather than assumed to be gaps. Each
turned out to be genuinely redundant *today*, and each is now
**pinned structurally** so it stops being equivalent the
moment the redundancy stops holding:

| Finding | Why it is redundant | How it is pinned |
|---|---|---|
| **CD05** — the never-qualifying provenance list | All four values sit below `VENDOR_VERIFICATION` on the ladder, and no dimension has a floor below it | `P1` asserts every never-qualifying rank is below every floor. Lower one floor and the list becomes the only defence — and `P1` fails |
| **EG12 / EG23** — two action checks | Both refuse with `UNKNOWN_ACTION` | `P2` asserts the **detail string** of the outer layer; `P2b` asserts both layers exist |
| **EG19** — `executionPermitted` reads two fields | The WeakSet brand makes a disagreeing result unconstructible | `P3` asserts the agreement over every genuine result; `P3c` pins the reader |
| **AG08** — the empty-requirement guard | Unreachable: an unknown subject kind is refused earlier, and every real action × kind has a non-empty set | `O15` asserts the *earlier* refusal fires and the later one does not; `O15b` asserts the whole product is non-empty |

CD05, EG12, EG19 and AG08 were all **killed** once pinned. The
pins are the assertions; the equivalence was about
reachability, not about the code being pointless.

Four mutants were added mid-campaign after **SM01** turned out
to be badly constructed — it inserted a duplicate object key,
and JavaScript's last-key-wins made it inert. It was rebuilt
to target the seam the suite actually uses, and SM03–SM05
were added alongside it. All four die.

---

## 5. Phase 15 — the wallet-credit entry-point table, and a hole in the finder

`K9` originally scanned routes for `wallet.credit(`. The
routes call `WalletService.credit(` — a different spelling of
the same irreversible act — so K9 was **passing over a route
that does credit a wallet**. The hole was in the hole-finder.

Widened, the rule is now: a route may reach a wallet credit
only if every crediting handler is behind `devOnly`, and that
`devOnly` must be a real `NODE_ENV` block rather than a name.

| Entry point | Control |
|---|---|
| `PaymentCreditProcessor.creditPaymentEvent` | **the CP250 gate at step 4.5**, plus signature, observation contract, intent lock, amount match |
| `POST /wallet/:userId/test-credit` | `devOnly` → 404 in production; credits with a null reference; touches neither `deposit_intents` nor `payment_events` |
| every other production module | does not credit |

`K9b` is the non-vacuity twin: the widened scan must actually
find `wallet.routes.js`, because a scan over an empty list is
true for the wrong reason — which is exactly how the narrow
version passed.

---

## 6. Phase 16 — cost, and the cache that must not exist

Measured on the real functions:

| Call | Cost |
|---|---|
| `productionExecutionGate` (refusing) | **6.0 µs** |
| permitting gate, full twelve-dimension evidence | **103.6 µs** |

The gate sits inside the credit transaction, so this is held
alongside a row lock. 0.1 ms is not a problem; the usual
objection to gating inside a transaction is holding locks
across an **external dependency**, and the gate has none —
`R1` asserts no `fetch`, no query, no filesystem, not even an
`await`.

**Nothing was memoised to make that number smaller.** `R2`
asserts no cache, memo or Map exists; `R3` asserts two
identical calls return **distinct objects**; `R4` asserts the
answer still tracks the clock call by call. A cached PASS
would recreate precisely the TOCTOU hazard CP250 exists to
eliminate, so the cheap-looking optimisation is the one thing
forbidden here.

---

## 7. Honest posture, and three records that had gone stale

CP252 wired something, which made several posture statements
false while every test still passed — because they asserted
the old world.

| Record | Was | Now |
|---|---|---|
| `EXECUTION_SEAMS.DEPOSIT_CREDIT.wired` | `false` | `true`, with `wiredBy: "CP252"` and `gateStep: 4.5` |
| `describeExecutionPosture().seamsWired` | literal `0` | **derived** from the seam table |
| `describeExecutionPosture().status` | `CONTRACT_READY` | `WIRED_RAIL_CLOSED` |
| `describeIntegrationPosture().gateWiredIntoCreditPath` | `false` | `true`, cross-checked three ways |
| `depositExecutionIntegration` | `READY_FOR_FUTURE_WIRING` | `WIRED_RAIL_CLOSED` |

`WIRED_RAIL_CLOSED` is a deliberate **third** status.
`CONTRACT_READY` would understate the change — a production
module now imports the gate. `PRODUCTION_EXECUTION_GATED`
would overstate it — nothing can reach the gate, so no
production execution has been gated. That status remains
**forbidden**, named in `FORBIDDEN_STATUS`, and a mutant
claiming it fails a test.

`seamsWired: 0` was a literal, and a literal zero is a claim
that stops being true the moment somebody wires something —
which is exactly what happened. It is derived now.

Six assertions across three suites were **narrowed, never
deleted**, each recording what it was protecting and why the
narrower form still protects it:

- `ExecutionComplianceGateTest` M1, M2, M9, M10, M11, M23
- `ExecutionIntegrationReadinessTest` A1, A2, J1, J6
- `DepositExecutionGateIntegrationTest` M8

M23 is the clearest case. "No production module imports the
gate at all" was CP250's strongest containment statement.
CP252 broke it deliberately and exactly once, so the narrowed
form is: **exactly one** production module may import the
gate, and it must be the credit processor.

---

## 8. Why the rail is still closed

Two independent barriers, unchanged and re-measured:

1. `PAYMENT_WEBHOOK_SECRET` unset → the webhook **404s** → no
   payment event can exist to sweep.
2. `SUPPORTED_DEPOSIT_NETWORKS` empty → a **perfect**
   observation is refused with `NETWORK_UNSUPPORTED`.

Either alone keeps the path unreachable. `wired` and
`reachable` are kept as separate predicates precisely so that
"wired" can never be read as "live".

---

## 9. Security scan

| Probe | Result |
|---|---|
| Injectable `payoutPermitted` / `complianceApproved` / `destinationVerified` / `providerReady` / `productionApproved` / `operatorApproved` / `skipCompliance` / `bypass` | **0 each** |
| `compliancePassed: true`, `networkEnabled = true` | 1 match each — **both comments explaining why that shape is refused** |
| `provider.submit` | 3 matches — **all three comments stating no such call exists**; 0 executable |
| `SUBMITTED` writes in production | **0** |
| `sendTransaction` / `broadcastTx` | **0** |
| Outbound HTTP from production payments | **0** |
| `npm audit` | **0 vulnerabilities** |

---

## 10. Regression

**203 suites — 199 PASS, 0 FAIL, 3 pre-existing SKIP, 1
connectivity script with no tally.**

**18,454 assertions passed, 0 failed, 52 skipped.**

CP252's own suite: **314 passed, 0 failed.**

The five payments-inventory tripwires fired again when CP252
touched the module set — working as designed — and each was
narrowed with a recorded reason, never deleted.

The documented tournament teardown race was not weakened and
did not reproduce.

Gate with `NODE_ENV` unset: **111 passed, 0 failed**, real-money
database refused, money gate CLOSED.

---

## 11. Physics

```
add149d0317e05dfe7a4d4494069d7dbaeb228ae8288d1cb31aadf8f793e464a  src/game3d/physics/PhysicsConstants.js
08a8bf85c7239f4ee322dac8d784ce4e4e013fa14bcca584441e6af225ec4644  src/game3d/gameplay/TurnController3D.js
```

Byte-identical to CP247.1, CP248, CP249, CP250 and CP251.

---

## 12. Final posture

| Invariant | Measured |
|---|---|
| execution gate status | **WIRED_RAIL_CLOSED** |
| seams wired / reachable / existing | **1 / 0 / 1** |
| executions permitted today | **0** |
| deposit rail | **NOT_ENABLED** |
| withdrawal payout | **NOT_ENABLED** |
| payout execution seam | **PROVIDER_EXECUTION_SEAM_ABSENT** |
| payout dependencies satisfied | **0 of 8** |
| known / supported networks | **6 / 0** |
| transaction monitoring | **NOT_CONFIGURED** |
| compliance columns in schema | **0** |
| snapshots stored | **0** |
| `commerciallyMoneyRailReady` | **false** |

---

## 13. What this does not mean

The deposit credit path now consults an execution-time
compliance gate at its durable boundary, and that gate refuses
by default. That is real and it is narrow.

It does **not** mean deposits are live, that compliance is
implemented, or that the project is commercially money-rail
ready — `commerciallyMoneyRailReady` reports `false`, and
`PRODUCTION_EXECUTION_GATED` remains a forbidden claim.

Still outstanding, unchanged: no provider, no enabled network,
no compliance vendor, no monitoring engine, no
destination-ownership mechanism, no production approval, and
no payout submission function to gate.

One property did arrive for free. Because the injected dep
must return a CP250-**branded** decision, and
`executionPermitted` checks a module-private WeakSet, a caller
cannot hand the credit path `{ permitted: true }`. It must
supply genuine evidence. Verified empirically: a forged
decision yields `COMPLIANCE_NOT_PERMITTED`.

---

## CP252 STATUS: PASS — DEPOSIT EXECUTION GATE WIRED (RAIL NOT LIVE)
