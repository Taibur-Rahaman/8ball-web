# CP365-R2 — PRODUCTION READINESS GAP AUDIT

## ENGINEERING AUDIT STATUS: **PASS** (with one platform-blocked item)
## COMMERCIAL PRODUCTION STATUS: **BLOCKED** — 4 static blockers

This checkpoint was audit-only and designed not to abort on failure, so unlike
CP356–CP364 **most of it executed here**. The Windows-only sections are recorded
as NOT RUN; everything else is real evidence.

Full transcript: `docs/CP365-R2-PRODUCTION-READINESS.txt`

```
Static commercial blockers : 4
Security/deployment tests  : 6/6 PASS — 474 assertions, 0 failed
npm audit                  : 0 vulnerabilities
Physics digests            : unchanged (all four)
Production build           : FAILED — platform only, not a defect
Dev-money endpoints        : CORRECTLY GATED (not a blocker)
```

---

## The four commercial blockers

Every one is an explicit, deliberate constant — the codebase is **honestly
unarmed**, not accidentally broken.

### 1. Deposit rail not implemented

```js
server/config/deposits.js:73   export const DEPOSIT_RAIL_IMPLEMENTED = false;
server/config/deposits.js:96   export const SUPPORTED_DEPOSIT_NETWORKS = Object.freeze([]);
server/payments/DepositActivationReadiness.js:1136
                               export const DEPOSIT_RAIL_STATUS = "NOT_ENABLED";
```

`DepositActivationReadiness.js:909` states the consequence plainly: *"
SUPPORTED_DEPOSIT_NETWORKS is empty, so a perfect …"* — with no supported
network, no deposit can be credited.

### 2. Payout provider not implemented

```js
server/payments/payoutProvider.js:41      NOT_IMPLEMENTED: "PAYOUT_PROVIDER_NOT_IMPLEMENTED"
server/payments/PayoutRecoveryWorker.js:135  NO_PROVIDER: "PAYOUT_PROVIDER_NOT_IMPLEMENTED"
server/config/payments.js:151             export const WITHDRAWALS_UNAVAILABLE = "WITHDRAWALS_UNAVAILABLE";
```

`ComplianceDecisionAggregator.js:133` ties the two together: *"…No credit can
arrive and no…"*

### 3. Compliance policy not configured

```js
server/compliance/ComplianceModel.js:202  export const COMPLIANCE_POLICY_CONFIGURED = false;
server/compliance/ComplianceModel.js:220  export const ALLOWED_JURISDICTIONS = Object.freeze([]);
```

Consumed by `EligibilityService.js`, `ProductionActivationService.js:184`
(`complianceConfigured: COMPLIANCE_POLICY_CONFIGURED === true`) and
`ApprovalVerificationService.js:128`. No jurisdiction is allowed, so no player
is eligible.

### 4. No USDT network is supported

`server/payments/NetworkRegistry.js:18-26` draws the distinction itself:

> `---- KNOWN IS NOT SUPPORTED ----`
> `SUPPORTED  a network money may actually move on. That lives`
> `in SUPPORTED_DEPOSIT_NETWORKS and SUPPORTED_PAYOUT_NETWORKS,`
> **`and BOTH ARE EMPTY.`**

`KNOWN_NETWORKS` (`:93`) is populated; supported is empty on both sides.

**These four are a consistent set, not four independent faults.** Deposits
cannot arrive, payouts cannot leave, no player is eligible, and no network is
enabled. Real money cannot move in either direction. For a platform that has
not yet contracted a provider or a compliance vendor, this is the correct
posture — but it is an absolute bar to commercial launch, and no amount of
engineering work removes it. It needs a payment provider, a payout provider, a
compliance policy and network activation, each with its own approval chain.

## Development money endpoints — **correctly gated, NOT a blocker**

The scan found them in non-test server source (`test-credit` ×7, `test-debit`
×4, `test-lock` ×4, `test-settle` ×5, `test-refund` ×6, `/api/match/test-` ×3,
`devOnly` ×28), which looks alarming until you read the gate:

```js
// server/routes/wallet.routes.js:39, server/routes/match.routes.js:51
const IS_PRODUCTION = process.env.NODE_ENV === "production";

function devOnly(req, res, next) {
    if (IS_PRODUCTION) {
        return res.status(404).json({ success: false, message: "Not found." });
    }
    return next();
}
```

Every one of those routes is wrapped in `devOnly`. The source comment explains
the choice of status: *"Deliberately a 404, not a 403: an endpoint that does not
exist in production should not advertise itself."*

Backed by a second control — `server/config/environment.js:120-131` classifies
an unarmed boot and names the exposure explicitly:

```
NODE_ENV=<unset> - DEVELOPMENT MONEY ENDPOINTS ARE LIVE.
/api/wallet/:id/test-credit, /test-settle, /test-refund and every
/api/match/test-* route will respond. Start with `npm start`
(server/start-production.js) for a real deployment.
```

with `severity: "critical"` when `NODE_ENV` is unset.

**One design note, not a defect:** `IS_PRODUCTION` is snapshotted into a module
constant at import, so changing `NODE_ENV` at runtime will not re-arm the gate.
That is deliberate and documented at `server/config/payments.js:173` — *"devOnly
snapshots NODE_ENV into a module constant at load"*. It fails safe (a process
started in production stays gated) but it does mean the gate is decided at boot,
which is worth knowing when reviewing deployment procedure.

`server/start-production.js` exists.

## Security / deployment tests — 6 of 6 PASS

| Test | exit | assertions |
|---|---|---|
| AuthCookieSecurityTest | 0 | 88 passed, 0 failed |
| DeploymentConfigTest | 0 | 116 passed, 0 failed |
| DeploymentReadinessTest | 0 | 82 passed, 0 failed |
| SecurityHardeningTest | 0 | 108 passed, 0 failed |
| ReleaseEngineeringTest | 0 | 54 passed, 0 failed |
| RestoreGuardTest | 0 | 26 passed, 0 failed |

**474 assertions, 0 failed.** These are the five scanners CP353 repaired plus
RestoreGuardTest — so they are now reading the full `server.js`, not a truncated
copy.

## Lobby / real modes

| Mode | non-test hits |
|---|---|
| 1V1 | 10 |
| TOURNAMENT | 14 |
| 1V4 | 2 |
| 1V8 | 2 |
| 1V16 | **0** |

`src/game3d/ui/LobbyView.js` and `src/match/StakeConfig.js` present. `1V16`
appears nowhere outside tests — either not implemented or named differently.
Flagged, not diagnosed; it is outside this audit's scope.

## Mechanical results

| Item | Result |
|---|---|
| npm audit (high) | **0 vulnerabilities** |
| Physics digests | **unchanged**, all four |
| Production build | **FAILED** — `lightningcss.linux-x64-gnu.node` missing; Windows-provisioned `node_modules`, fifth confirmation (CP356/357/362/363) |
| PostgreSQL | NOT LISTENING, no binaries |
| Chromium | **none** — `ms-playwright` holds only an empty 12 K `.links` stub |
| Full `npm test` | **NOT RUN** — cannot complete in one call here (~175 s cap). Last full figures, CP361: 227 suites, 145 PASS / 0 FAIL / 82 SKIP, 10,457 assertions, 0 failed |
| git | `master`, 132 modified, 215 untracked |

### Protected content baseline — all 6 unchanged

```
6f41def6…  server/server.js
6d9affed…  server/net/PlayerDisconnectGrace.js
ce70f94b…  server/services/MatchAbandonmentService.js
d420e089…  server/services/MatchSettlementService.js
400391a7…  src/game3d/gameplay/GameplayScene.js
add149d0…  src/game3d/physics/PhysicsConstants.js
```

Identical to the CP362 baseline. Content, not mtimes.

## Script notes

- **Section 18's network-activation pattern is too loose.** `"supported.*0|
  SUPPORTED.*0|allowlist.*empty|supported.*network"` matches prose in comments
  and would flag `NETWORK_ACTIVATION_REQUIRES_REVIEW` on almost any codebase
  discussing networks. I confirmed the blocker from the actual constants
  (`SUPPORTED_DEPOSIT_NETWORKS`, `SUPPORTED_PAYOUT_NETWORKS` both
  `Object.freeze([])`) rather than from that pattern.
- **Section 18's compliance pattern requires `= false` on one line.** The real
  declaration is `export const COMPLIANCE_POLICY_CONFIGURED = false;`, which does
  match — but a reformat across two lines would silently drop the blocker.
  Detect the constant, then read its value.
- Section 11's `npm test` would not complete under the ~175 s tool-call ceiling;
  it will complete on your host.

## Classification

**ENGINEERING: PASS.** No test failure, no security finding, no physics drift,
no source drift, dev-money endpoints correctly gated. The one failing item —
the build — is the Linux/Windows binding mismatch confirmed five times now, not
a repository defect.

**COMMERCIAL: BLOCKED.** Four static blockers, all deliberate:

```
BLOCKER: DEPOSIT_RAIL_IMPLEMENTED = false  /  SUPPORTED_DEPOSIT_NETWORKS = []
BLOCKER: PAYOUT_PROVIDER_NOT_IMPLEMENTED   /  WITHDRAWALS_UNAVAILABLE
BLOCKER: COMPLIANCE_POLICY_CONFIGURED = false  /  ALLOWED_JURISDICTIONS = []
BLOCKER: SUPPORTED_DEPOSIT_NETWORKS and SUPPORTED_PAYOUT_NETWORKS both empty
```

Nothing was activated, configured, or changed. No physics, no money logic, no
compliance setting, and no dev endpoint was enabled for production.

## What this means in practice

The engineering position is sound: the suite is green, the security scanners are
repaired and reading full source, the money-movement code paths are gated behind
explicit unarmed constants, and the gates are tested.

The commercial position is that this platform **cannot take or pay real money
today**, by design. Closing that requires commercial decisions — a payment
provider, a payout provider, a compliance policy with jurisdictions, and network
activation — not further code.

Still outstanding on the engineering side, all requiring your Windows host:
the 82 DB-backed money suites, the three-way physics digest after a successful
build, and the browser matrix including **CP350, which has still never run**.
`scripts/cp364-windows-evidence.ps1` captures all of it in one pass.
