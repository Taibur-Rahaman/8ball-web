# CP247.1 — Commercial Money-Rail Readiness: Evidence Completion

**Status: PASS**
**Date: 2026-09-23**
**Predecessor: CP247 — STATUS: PARTIAL**

---

## 1. Why this checkpoint exists

CP247 audited the commercial money rail and reached conclusions that
stood up to review. It did not reach PASS, because two *evidence*
requirements fell short:

| Requirement | CP247 | Bar | CP247.1 |
|---|---|---|---|
| Dedicated suite assertions | 173 | ≥ 300 | **373** |
| Mutation campaign mutants | 0 | ≥ 60 | **66** |
| Non-equivalent mutants killed | n/a | 100% | **100%** (64/64) |

CP247.1 closed exactly those two gaps and nothing else. **No production
module was modified.** The entire diff is test code, plus this document.

The CP247 conclusions therefore remain authoritative. Nothing measured
in CP247.1 disproved them; several measurements sharpened them, and
those refinements are recorded in §5.

---

## 2. What was NOT done

Per the brief's absolute prohibitions, CP247.1 did not implement a
deposit provider, a payout provider, blockchain RPC, a payment SDK,
checkout, deposit address generation, payout submission, network
activation, compliance activation, or any production money movement.

The posture measured at the end of CP247.1 (§6) is bit-for-bit the
posture measured at the start.

---

## 3. The suite — 373 assertions, 0 failures

`server/tests/CommercialMoneyRailReadinessTest.js`

CP247 established sections B, DP, D, A, W, DE, N, PR, AC, CS, CO, CF,
UI, RC, RD and Z. CP247.1 added twelve sections, each attacking a
boundary the original suite asserted about but did not *probe*:

| Section | Boundary put under pressure |
|---|---|
| X | Asset canonicalisation and refusal |
| Y | Deposit intent preconditions |
| NX | Network canonicalisation, the full known/supported ladder |
| PX | Provider capability classification |
| CX | `describeMoneyRailStatus` as a pure classifier |
| AX | Accounting entry shape under adversarial input |
| RX | Reconciliation non-interference with the money rail |
| UX | Wallet UI truthfulness when the rail is closed |
| NI | Non-interference: the audit reads, never writes |
| RDX | Readiness derivation cannot be short-circuited by a caller |
| MU | Mutation-targeted behavioural anchors |
| EQ | Equivalence probes for suspected-equivalent mutants |

### Assertions were not padded

The brief forbade trivial padding. Two assertions written during
Phase 11 compared a constant to its own literal:

```js
assert(STATUS.EXTERNAL === "EXTERNAL_VERIFICATION_REQUIRED");
```

That is a tautology — it cannot fail, and it measures nothing. Both
were deleted and replaced with real measurements: that **no provider
module answers the question**, and that **no vendor client exists**.
The suite's count went *down* before it went up.

---

## 4. The mutation campaign — 66 mutants, 64 killed, 2 documented

Tally computed by last-entry-wins over `cp2471-mutation-results.txt`.

**Every non-equivalent mutant was killed.** The two survivors are not
test weaknesses; both were investigated and characterised.

### Survivor 1 — WD12: a genuine equivalent

`resolveProvider()` returns `NullPayoutProvider` on **both** branches.
Flipping the constant that selects the branch changes nothing
observable, by design: the function fails closed either way. There is
no assertion that could distinguish the two versions, because the two
versions have identical behaviour. Pinned structurally rather than
contorted into a false kill.

### Survivor 2 — NW03: an unreachable branch

The mutation targets the `UNKNOWN_NETWORK` path. That path cannot be
produced: `canonicalNetwork()` returns `null` for anything unknown, so
`INVALID_NETWORK` fires first and `UNKNOWN_NETWORK` is dead code.

This is a **finding, not a smoothing-over** — recorded as MU-NW03b.
Dead error-code branches are a maintenance hazard: they suggest a
distinction the code does not actually make.

### Two mutants that exposed real test weakness

Both were fixed by *strengthening the test*, never by weakening it:

- **NW01** was badly constructed on the first attempt — it renamed an
  export and crashed the suite at import. Per the brief, *a crash is
  not a kill*. Rebuilt as a behaviour-changing mutant that keeps the
  module loadable, then killed honestly.

- **PS03 survived initially.** The mutant changed only the *default*
  of `credentialPresent`, and the test passed that parameter
  explicitly — masking the change. The test was strengthened to
  **omit** the parameter, exercising the default. The mutant then died.

---

## 5. Measurements that refined CP247's findings

CP247.1 measured rather than assumed, and was wrong several times
before it was right. The corrections:

| Finding | What was assumed | What was measured |
|---|---|---|
| X5c | `"usdt "` is refused | It is **normalised** to `USDT` |
| NX2b | `usdt_tron` / `" USDT_TRON "` are refused | Both **normalise** to canonical |
| PX12/PX14 | An `idempotent: true` flag marks a provider capable | Not read at all. The classifier requires `PROVIDER_CAPABILITIES` = `submit`, `lookup`, `status` each as an **own function**, plus `supportsIdempotency === true` |
| CX9 | `describeMoneyRailStatus` refuses a provider argument | It **accepts** one — it is a pure classifier. A fabricated provider lands `BLOCKED`, never `ENABLED` |
| MU-NW03b | `UNKNOWN_NETWORK` is reachable | Unreachable; `INVALID_NETWORK` fires first |

CX9 is the most important of these. A pure classifier that accepts a
caller-supplied provider *could* have been an injection seam. It is
not: a fabricated provider cannot reach `ENABLED`. That is now
asserted, not assumed.

None of these contradicts a CP247 conclusion. Each makes one sharper.

---

## 6. Final posture — re-measured after the campaign

| Invariant | Measured |
|---|---|
| Known networks | **6** (`USDT_TRON`, `USDT_ETHEREUM`, `USDT_BSC`, `USDT_POLYGON`, `USDT_SOLANA`, `USDT_ARBITRUM`) |
| Supported networks | **0** |
| `productionValidatorCount()` | **0** |
| `registeredValidatorCount()` | **0** |
| `resolveProvider() === NullPayoutProvider` | **true** |
| `isSendAvailable()` | **false** |
| `isAnyMoneyMovementEnabled()` | **false** |
| `DEPOSIT_RAIL_IMPLEMENTED` | **false** |
| `WITHDRAWAL_SEND_IMPLEMENTED` | **false** |
| `depositProvider()` | **null** |
| `SUPPORTED_DEPOSIT_NETWORKS` | **[]** |
| `isIngestionConfigured()` | **false** |
| Deposit rail state | `NOT_CONFIGURED` — blockers: `RAIL_NOT_IMPLEMENTED`, `PROVIDER_NOT_CONFIGURED`, `AUTHENTICITY_NOT_CONFIGURED`, `NETWORK_NOT_CONFIGURED` |
| Payout rail state | `NOT_CONFIGURED` — blockers: `RAIL_NOT_IMPLEMENTED`, `PROVIDER_NOT_IMPLEMENTED`, `NETWORK_NOT_CONFIGURED` |
| Address validators | **0** |
| `complianceEvaluatedHere` | **false** |
| `moneyStateTouched` | **false** |
| All 12 production control-plane tables | **0 rows** |
| External money movement | **0** |
| External provider calls | **0** |

`withdrawalReservation` reports `ENABLED`. This is the **internal
ledger hold** — it moves no value off-platform. CP247 measured this and
the reading is unchanged.

### Physics — untouched

```
BALL_RESTITUTION   = 0.94
BALL_FRICTION      = 0.18
FIXED_TIMESTEP     = 1 / 480
MAX_STEPS_PER_FRAME= 16
REST_SPEED         = 0.02
REST_STABLE_TIME   = 0.28
```

---

## 7. Security scan

| Probe | Result |
|---|---|
| Outbound HTTP in `server/` production code | **0** |
| Payment / blockchain SDKs in `package.json` | **0** of 13 dependencies |
| Blockchain RPC endpoints | **0** |
| Hardcoded wallet addresses in production code | **0** |
| Assignments to private-key / seed-phrase / mnemonic names | **0** |
| Payout/deposit credential env reads | **0** (only `ACCESS_TOKEN_TTL`, `REFRESH_TOKEN_TTL_DAYS`) |
| Activation / readiness bypass flags | **0** |
| Test-only module imported by production code | **0** |
| Caller-controlled `ready` / `compliancePassed` / `providerVerified` | **0** |
| `npm audit --omit=dev` | **0 vulnerabilities** |

31 files match `private_key|seed_phrase|mnemonic`. Every match is a
**redaction denylist or a forbidden-key scanner** — the codebase
enumerates these names precisely so it can refuse to log them. Zero are
assignments. No secret value was printed at any point in this
checkpoint.

---

## 8. Gate behaviour with `NODE_ENV` unset

The gate fails closed, loudly:

```
describeEnvironmentPosture()
  armed: false, nodeEnv: null, devEndpointsLive: true, severity: "critical"

describeMoneyDatabasePosture()
  refuse: true, reason: DB_NAME is "pool_platform", a real-money
  database, but NODE_ENV is not "production"
```

`scripts/preflight-production.mjs` with `NODE_ENV` unset:

```
money gate : CLOSED (WITHDRAWAL_SEND_IMPLEMENTED=false, NullPayoutProvider)
RESULT: PREFLIGHT FAILED (1 configuration finding(s))
```

The single finding is `PAYMENT_WEBHOOK_SECRET` unset — correct and
expected for a rail that is not configured.

---

## 9. Regression

**197 suites — 194 PASS, 3 SKIP (pre-existing), 16,786 assertions
passed, 0 failed, 52 skipped.**

`CommercialMoneyRailReadinessTest.js` — 373 passed, 0 failed.

### The `TournamentFinalisationRecoveryE2ETest` flake

The brief required this be **reproduced before being classified as
unrelated**. It was, and it was not weakened.

- 5 consecutive standalone runs: `101 passed, 0 failed` every time.
- Direct 2-suite sequence: passes.
- **Minimal reproduction found** — the 4-suite sequence
  `TournamentAutoStartTest → TournamentE2ESmokeTest →
  TournamentEscrowSecurityTest → TournamentFinalisationRecoveryE2ETest`:

```
FAIL  Z3 no connection to the scratch database lingers  -> 2 still attached
100 passed, 1 failed
```

The exact assertion is now known: **`Z3`**, detail **`2 still
attached`**. Two PostgreSQL connections from *preceding* suites remain
attached to the scratch database at teardown. It is a connection-teardown
race in the harness, it is order-dependent, and re-running the same
suite in a different chunk boundary passes cleanly (`101 passed, 0
failed`).

**Classified as unrelated to CP247.1** on measured grounds: CP247.1
changed test files only, touched no production module, and the failing
assertion concerns connection cleanup in the tournament suites, not the
money rail. The test was not modified.

---

## 10. CP247 findings — unchanged and still standing

CP247's decisive evidence stands re-verified in §6 and §7. Of the six
provider states the brief demanded be kept apart, exactly one — **the
contract** — is true. An interface is not an implementation.

The two RED findings remain the ones worth acting on:

**No destination ownership proof.** An address typed into a form is an
*assertion by the user*, not proof they control the destination. A
payout to a mistyped assertion is unrecoverable. There is no
challenge-response, no signed message, no micro-deposit confirmation.

**No transaction monitoring.** No rule engine, no threshold, no
velocity check, no suspicious-activity path. A software interface is
not legal compliance, and nothing here claims otherwise.

---

## CP247.1 STATUS: PASS
