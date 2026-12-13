# CP532 — Production Configuration Safety Audit and Minimal Fix

**Status: PARTIAL**

| Part | Result |
|---|---|
| Tasks 1–2: test-only timing overrides | **DONE.** An armed production process now refuses to start if either is supplied. |
| Task 3: dev-money endpoint guard | **NOT CHANGED; stopped for a decision.** A fail-closed fix changes the documented "unset `NODE_ENV` = development" convention and needs a new development entry point. The brief says to stop and report in that case. Options are in §4. |
| Tasks 4–6: tests, preflight, verification | **DONE** for the part implemented. |

These guards **do not make the system safe for a real-money launch.** Compliance, deposits and payouts remain blocked by design (see CP531 R1/R2), and every CP531 risk except R6 is still open.

Date: 2026-10-10 · Branch `cp513-held-placement-fix` · HEAD `dbaef08`

---

## 0. Safety gate

| Check | Result |
|---|---|
| Branch / HEAD | `cp513-held-placement-fix` / `dbaef08` (unchanged) |
| `git status --short` | 374 entries before, 375 after. The only new entry is `?? server/tests/TestOverrideProductionGateTest.js`; this report sits inside the already-untracked `docs/` |
| Staged | `D src/game3d/physics/PhysicsTestScene.js`, preserved |
| Reset / clean / stash / stage / commit / push | None |
| Pre-existing uncommitted diffs in edited files | Preserved. Pre-edit copies are in `%TEMP%\cp532-logs\backup\` |
| Real-money deposits, withdrawals, paid matches | Not enabled; no money flag touched |
| Gameplay physics / unrelated features | Not touched |

---

## 1. Trace: how the timing overrides worked before CP532

| Step | Location | Behaviour |
|---|---|---|
| Parse `POOL_DISCONNECT_GRACE_MS` | `server/server.js` `resolveDisconnectGraceOverrideMs()` (module load) | Unset or `""` → `undefined`. Non-finite or ≤ 0 → warn and ignore. Otherwise warn "OVERRIDDEN" and return the number. **No `NODE_ENV` check.** |
| Apply | Resolved once into `disconnectGraceOverrideMs` | Passed as `graceMs` to **both** `PlayerDisconnectGrace` (in-memory) and `MatchAbandonmentService` (durable) |
| Parse `POOL_TURN_TIMEOUT_MS` | `resolveTurnTimeoutOverrideMs()` (module load) | Same rules. **No `NODE_ENV` check.** |
| Apply | `MatchAbandonmentService({ turnTimeoutMs })` | Changes the 30 s idle-turn forfeit |
| Preflight | `scripts/preflight-production.mjs` | Did **not** check either variable |

**Consequence (CP531 R6):** a stray variable on a production host silently shortened the time before a forfeit takes a real stake. The only signal was a console warning.

---

## 2. Fix: production fails closed on either override

The fix follows the existing pattern of `describeMoneyDatabasePosture` / `moneyDatabaseRefusalLines`: a pure decision in `environment.js`, then an exit in `startServer()`.

| File | Change |
|---|---|
| `server/config/environment.js` | Adds `TEST_ONLY_TIMING_OVERRIDES` (the two names), `describeTestOverridePosture(env)` (pure; refuses only when `NODE_ENV === "production"` **and** either variable is non-empty, including invalid values) and `testOverrideRefusalLines(posture)` (names variables, never values). No bypass flag. |
| `server/server.js` | Imports the two functions. In `startServer()`, **directly after** the money-database refusal and **before** the port is bound or any sweep is scheduled, prints the refusal and calls `process.exit(1)`. The two resolvers are **unchanged**, because `DisconnectGraceOverrideTest` pins their text. |
| `scripts/preflight-production.mjs` | Imports `TEST_ONLY_TIMING_OVERRIDES`. Production target + variable present → `PRODUCTION-SAFETY-CRITICAL` / `INVALID` (preflight fails). Non-production target → `DEVELOPMENT-ONLY` / `SET` (reported, not a failure). Values are never printed. |
| `server/tests/TestOverrideProductionGateTest.js` | **New** focused regression suite (§3) |

**Why the resolvers were left alone.** In an armed process the resolvers still log their "OVERRIDDEN" warning at module load. Nothing acts on the value: `startServer()` exits before `listen()` and before `runAbandonmentOnce("startup")`. Autostart cannot be suppressed in production (`POOL_SERVER_NO_AUTOSTART` is already ignored there), so an armed process always reaches this check.

**Unchanged behaviour:**
- Unarmed processes (`npm run server`, the e2e QA harness, Node suites) still honour both seams exactly as before.
- The 90 s grace, 30 s turn timeout, 90 s first-turn timeout and the abandonment sweeps are unchanged.

---

## 3. Test results

### Focused suite: `TestOverrideProductionGateTest.js`, 36 passed, 0 failed

| Section | What it proves |
|---|---|
| A (13) | Armed + either variable → refuse. Armed + both → names both. Armed + invalid value → refuse. Armed + `""` → allowed (the resolver's own rule). Armed + neither → allowed. **Unarmed (`undefined`, `""`, `development`, `test`) + both → allowed.** The function is pure. |
| B (4) | The refusal says "REFUSING TO START", names both variables, never echoes the value, and prints nothing when not refusing |
| C (6) | Inside `startServer()`: after the money-DB check, before `.listen(`, before the startup sweep; `process.exit(1)` on refusal; no bypass argument |
| D (6) | Preflight: the control passes; production + either variable FAILS as safety-critical; non-production reports it without adding a failure; the value is never echoed |
| E (8) | **A real `server/start-production.js` child** with each variable exits with code 1, prints this gate's refusal (not some unrelated crash), never logs "Server running", leaves its port free, and was really armed. It uses `DB_NAME=cp532_refusal_probe_does_not_exist`, so no database can be touched. |

### Related existing suites: 16/16 passed, 1,088 assertions, 0 failed

```
TestOverrideProductionGateTest, DisconnectGraceOverrideTest, TurnTimeoutTest,
ReleaseEngineeringTest, ProductionGateTest, ProductionSecurityGateTest,
DeploymentReadinessTest, DeploymentConfigTest, BrowserGameplayQaLauncherTest,
AbandonmentSocketIntegrationTest, MatchAbandonmentServiceTest,
PlayerDisconnectGraceTest, DevMoneyEndpointAuthTest, WalletApiSecurityTest,
TestRackProductionSafetyTest, SecurityHardeningTest
```

`DisconnectGraceOverrideTest` (65) confirms the resolvers are byte-identical to the pinned contract. `TurnTimeoutTest` (71) confirms the seam still works for unarmed tests.

### Full Node suite (`npm test`)

**237 suites: 234 passed, 0 failed, 3 partial, 0 skipped. 24,955 assertions passed, 0 failed, 67 skipped.** Exit 0, 910 s.

Compared with the CP531 baseline: +1 suite, +36 assertions, no new failures. The same three tournament suites are partial by design ("needs seeded fixtures - see the manual plan").

### Production build (`npm run build`)

Exit 0. Only warning: the existing chunk-size notice.

### Browser verification of the dev/test path

Verified setup: `E2E_GL=hardware`, sweeps ON, default Playwright timeouts.

| Spec | Environment | Result |
|---|---|---|
| `cp346-disconnect-abandonment` | `POOL_DISCONNECT_GRACE_MS=3000` on the **unarmed** QA server | ✅ 1 passed (1.2 min). Server log shows "DISCONNECT GRACE OVERRIDDEN to 3000ms", so the seam still works for QA. |
| `gameplay-shot` | No seam | ✅ 1 passed (34.4 s). Normal boot is unaffected. |

`gameplay-shot` logs `[CP285] ABORTED - could not read the three CP68 flags`. This is **pre-existing and unrelated to CP532**: an optional comparison expects exactly the 3 SwiftShader launch flags, and `E2E_GL=hardware` supplies 5. The spec passes.

---

## 4. Task 3: dev-money endpoint guard. Stopped for a decision.

### Trace

| Layer | Location | Rule |
|---|---|---|
| Route guard | `wallet.routes.js` `devOnly` (test-credit/debit/lock/settle/refund); `match.routes.js` `devOnly` (`/api/match/test-*`) | `IS_PRODUCTION = NODE_ENV === "production"`, snapshotted at module load → 404. This **is** an explicit environment check, not a database-name check. |
| Related dev seams | `server.js` `TEST_RACK_AVAILABLE` (`pool:testStageRack`), `__testInternals` | Same rule: `!== "production"` |
| Arming | `start-production.js` → `armProduction()` | `npm start` forces `NODE_ENV=production` before importing the server |
| Boot backstop | `describeMoneyDatabasePosture()` in `startServer()` | Refuses only when unarmed **and** `DB_NAME ∈ ["pool_platform"]` ← **the database-name-only assumption** |

### The actual gap

The guard **fails open**. Any `NODE_ENV` other than exactly `"production"`, including **unset**, makes the money-minting endpoints live. The backstop only catches an unarmed start against a database literally named `pool_platform`. A real deployment started with `node server/server.js` or `npm run server` against a differently named database serves `/test-credit` to any authenticated user, behind nothing but a warning banner.

### Why the fix is a scope decision, not a minimal edit

Making this fail closed means "unset `NODE_ENV`" must stop meaning development. That convention is load-bearing and documented:

- `.env.example` states that `npm run server` means "development, dev money endpoints LIVE", and that `NODE_ENV` cannot be set from `.env`: dotenv loads inside `server.js`, *after* the route modules snapshot `IS_PRODUCTION`.
- `npm run server` (`node server/server.js`) relies on it. Windows `cmd` cannot do `NODE_ENV=development node …`, and adding `cross-env` is a new dependency, which is prohibited.
- The e2e QA harness (`scripts/browser-gameplay-qa.mjs`) runs with `NODE_ENV` unset and announces "DEV MONEY ENDPOINTS=LIVE".
- 13 Node suites exercise dev endpoints or test hooks, and 46 suites touch `NODE_ENV`. Several assert the current unset-means-development behaviour.
- `TEST_RACK_AVAILABLE` and `__testInternals` follow the same rule. A consistent fix should move them too.

### Options

| Option | What changes | Pros | Cons |
|---|---|---|---|
| **A. Explicit development opt-in (recommended)** | Dev money endpoints, the test rack and `__testInternals` are live only when `NODE_ENV ∈ {"development","test"}`; unset or anything else counts as closed. Add `server/start-development.js` (mirrors `start-production.js`, arms `development`) and point `npm run server` at it. The QA launcher and `run-tests.mjs` set `development`/`test` for their children. Update `.env.example`, DEPLOYMENT.md and the affected tests. The money-DB backstop becomes defence in depth. | Truly fail-closed; no database-name dependency; no new dependency; same conventions as `start-production.js` | Touches route modules, two launchers, the test runner and ~13+ suites; `node server/server.js` stops serving dev endpoints (intended) |
| B. Boot-level refusal only | Keep the route guards. In `startServer()`, refuse any process whose `NODE_ENV` is neither `production` nor an explicit `development`/`test`. | Smaller change to route modules | Still needs the same launcher, runner and test changes as A; two rules to keep in sync |
| C. Leave as is | Document R7 as an accepted risk | No change | Mint endpoints remain one wrong start command away |

No code was changed for task 3.

---

## 5. Remaining risks

1. **R7 (open): dev-money endpoints fail open** when `NODE_ENV` is not exactly `production`. Needs the §4 decision.
2. **Module-load warning in an armed refusal.** When an armed process refuses, the resolvers' "OVERRIDDEN" warning still prints just before the refusal. This is cosmetic: nothing acts on the value.
3. **`NODE_ENV` synonyms.** `"prod"` or `"PRODUCTION"` are *not* armed. This matches the project's single-value rule (`environment.js` `PRODUCTION`), but a deployment using a synonym is treated as development by every gate, including this one. Option A in §4 would close that.
4. **Preflight is not wired into startup** (by design, per its header). The boot refusal is the enforcing layer; preflight is an operator aid.
5. **Every other CP531 blocker is unchanged:** compliance (R1), money rails (R2), uncommitted code (R3), single instance (R4), no rake (R5), ledger (R8), alerts and backups (R9), rate limits (R10), boot warnings (R11), doc drift (R12), load (R13), missing rules (R14).

---

## 6. Files changed by CP532

| File | Git state | Change |
|---|---|---|
| `server/config/environment.js` | already `M` | +97 diff lines: `TEST_ONLY_TIMING_OVERRIDES`, `describeTestOverridePosture`, `testOverrideRefusalLines` |
| `server/server.js` | already `M` | +23 diff lines: import, plus the fail-closed check in `startServer()` |
| `scripts/preflight-production.mjs` | already `??` | +21 diff lines: import, plus the timing-seam findings |
| `server/tests/TestOverrideProductionGateTest.js` | **new** `??` | 36-assertion regression suite |
| `docs/cp532-production-safety-report.md` | **new** (inside untracked `docs/`) | This report |

Nothing staged, committed or pushed. Logs and pre-edit backups are in `%TEMP%\cp532-logs\`.

## 7. Verification commands

```powershell
Set-Location D:\Projects\8ball-web

# focused
node server/tests/TestOverrideProductionGateTest.js

# related suites
node scripts/run-tests.mjs TestOverrideProductionGateTest.js DisconnectGraceOverrideTest.js `
  TurnTimeoutTest.js ReleaseEngineeringTest.js ProductionGateTest.js ProductionSecurityGateTest.js `
  DeploymentReadinessTest.js DeploymentConfigTest.js BrowserGameplayQaLauncherTest.js `
  AbandonmentSocketIntegrationTest.js MatchAbandonmentServiceTest.js PlayerDisconnectGraceTest.js `
  DevMoneyEndpointAuthTest.js WalletApiSecurityTest.js TestRackProductionSafetyTest.js SecurityHardeningTest.js

# full suite + build
npm test
npm run build

# preflight shows the refusal on a production target (prints names, never values)
$env:POOL_TURN_TIMEOUT_MS = "5000"; node scripts/preflight-production.mjs --production; $env:POOL_TURN_TIMEOUT_MS = $null

# browser: the dev seam still works on the unarmed QA server
$env:E2E_GL = "hardware"; $env:POOL_DISCONNECT_GRACE_MS = "3000"
npx playwright test e2e/cp346-disconnect-abandonment.spec.js --workers=1 --trace off
$env:POOL_DISCONNECT_GRACE_MS = $null
```

CP533 not started.
