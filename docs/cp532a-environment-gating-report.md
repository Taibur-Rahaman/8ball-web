# CP532A — Option A: Explicit Environment Gating

**Status: PASS**

Development money endpoints and test hooks now fail closed. They open only when `NODE_ENV` is explicitly recognised: `development`/`test` for the money endpoints, `test` for the test hooks. Unset, empty, `production` and any unexpected value keep them closed. This closes CP532 risk R7.

This does **not** make the system ready for real money. Deposits, withdrawals and payouts remain disabled by design, and every other CP531 blocker is unchanged (§6).

Date: 2026-10-10 · Branch `cp513-held-placement-fix` · HEAD `dbaef08` (unchanged)

---

## 0. Safety gate

| Check | Result |
|---|---|
| Branch / HEAD | `cp513-held-placement-fix` / `dbaef08`, unchanged |
| Staged `D src/game3d/physics/PhysicsTestScene.js` | Preserved. `git diff --cached` shows only that deletion |
| `git status --short` | 375 entries before → 381 after. New: `?? server/start-development.js`, `?? server/tests/EnvironmentGatingTest.js`. Newly modified: `package.json`, `server/routes/wallet.routes.js`, `server/routes/match.routes.js`, `server/tests/ProductionGateTest.js`. The other CP532A edits landed in files that were already `M` or `??` |
| Reset / clean / stash / stage / commit / push | None |
| CP532 timing-override fix | Untouched. `TestOverrideProductionGateTest` 36/36 |
| USDT deposits / withdrawals / payouts | Not enabled. No money flag touched |
| Bypass flag | None added |
| Backups | Pre-edit copies of all source, script and doc files are in `%TEMP%\cp532a-logs\backup\` (§7, limitation 1) |

**How this work was done.** CP532A ran across two sessions. The first made the code changes and stopped partway through the full suite, with `ProductionGateTest` still failing. The second checked every change against the backups, confirmed no assertion had been weakened, made one documentation fix (`.env.example`), and re-ran all verification from scratch. Every result in §4 comes from the second session's runs.

---

## 1. The rule

| Facility | Open when `NODE_ENV` is exactly | Why |
|---|---|---|
| Dev money endpoints (`/api/wallet/:id/test-credit`, `test-debit`, `test-lock`, `test-settle`, `test-refund`, every `/api/match/test-*`) | `development` or `test` | Local development (`npm run server`) and suites/e2e |
| `pool:testStageRack` socket hook (`TEST_RACK_AVAILABLE`) | `test` | Its only consumer is the cp3134 e2e spec |
| `__testInternals()` | `test` | Node suites only |

Matching is exact: no synonyms, no case folding, no trimming. `"prod"`, `"Production"`, `"DEVELOPMENT"`, `" development"` and `"test "` are all closed. Each gate is read once at module load, so changing `process.env` at runtime cannot open it.

---

## 2. Exact changes

| File | Change |
|---|---|
| `server/config/environment.js` | Adds `DEVELOPMENT`, `TEST`, `devMoneyEndpointsEnabled(value)`, `testHooksEnabled(value)` and `armNonProduction(target, env)`. `armNonProduction` arms `development` or `test` over an unset, `development` or `test` value. It **refuses** `production` and any unrecognised value, never overriding them. `describeEnvironmentPosture`: unset or unrecognised now reports `devEndpointsLive: false` with severity `critical` ("production protections NOT armed"). `environmentBannerLines` prints a "DISABLED" banner for that posture instead of claiming the endpoints are live. |
| `server/routes/wallet.routes.js` | `IS_PRODUCTION` → `const DEV_MONEY_ENDPOINTS = devMoneyEndpointsEnabled(process.env.NODE_ENV)`. `devOnly` 404s when it is false. |
| `server/routes/match.routes.js` | The same change. |
| `server/server.js` | `TEST_RACK_AVAILABLE = testHooksEnabled(process.env.NODE_ENV)`. The call-time check inside the hook and the `__testInternals()` check both use `testHooksEnabled`. |
| `server/start-development.js` | **New.** Mirrors `start-production.js`: arms `development` through `armNonProduction`, exits 1 on refusal, re-checks the posture, then loads `server.js` with a dynamic import so the routers see the armed value. |
| `package.json` | `"server": "node server/start-development.js"` (was `node server/server.js`). `npm start` is unchanged. |
| `scripts/run-tests.mjs` | The child environment for every suite sets `NODE_ENV: "test"` unconditionally. Suites that need another posture set it themselves. |
| `scripts/browser-gameplay-qa.mjs` | The e2e launcher calls `armNonProduction(TEST)` after its existing production refusal and before any server import. The banner prints the actual `NODE_ENV`. |
| `.env.example`, `DEPLOYMENT.md` | Document the explicit entry points and the opt-in rule. |
| `server/tests/EnvironmentGatingTest.js` | **New** regression suite (§3). |
| `DeploymentConfigTest`, `DepositActivationReadinessTest`, `DepositExecutionGateIntegrationTest`, `DepositExhaustionOperationsTest`, `ProductionGateTest`, `ProductionSecurityGateTest`, `TestRackProductionSafetyTest` | Source-pattern checks re-pointed from `IS_PRODUCTION` to the new gate. Several are **stricter** than before: they pin the helper body to exactly `value === DEVELOPMENT \|\| value === TEST` (or `value === TEST`), so the marker cannot point at a weaker rule. `ProductionGateTest` 19 now expects unset → closed. `TestRackProductionSafetyTest` adds real imports under `development`, unset and `staging`, all of which must be closed. No assertion was deleted or loosened. |

Not changed: `server/start-production.js`, `scripts/preflight-production.mjs`, the money-database backstop (`describeMoneyDatabasePosture`), and the wallet architecture.

---

## 3. Regression suite: `EnvironmentGatingTest.js` (126 assertions)

The cases are: unset, `""`, `development`, `test`, `production`, `staging`, `prod`, `Production`, `DEVELOPMENT`, `" development"` and `"test "`.

| Section | What it proves |
|---|---|
| A. Pure decisions | `devMoneyEndpointsEnabled` / `testHooksEnabled` give the expected result for every case |
| B. `armNonProduction` | Unset, `development` and `test` arm (a cross-arm is logged as an override). `production` and every unexpected value are **refused** and left untouched |
| C. Real routers over real HTTP | In a fresh child per case: the dev routes **404** unless the environment is `development`/`test`. There they reach auth (401 without a token), so they are genuinely live |
| D. Real `server.js` loads | `TEST_RACK_AVAILABLE` and `__testInternals()` are available only under `test` and closed for every other case, including `development` |
| E. `start-development.js` | Real children: `production`, `staging` and `prod` → exit 1 and the server never loads. Unset, `development` and `test` → armed `development`. The server import is dynamic and comes after arming. `npm run server` and `npm start` map to the right entry points |
| F. Other launchers | The runner gives every suite `NODE_ENV=test`. The e2e launcher arms `test` before importing `server.js` and still refuses production first |
| G. Database-name backstop | Still refuses an unarmed process on `pool_platform`, but is no longer the security boundary: unset `NODE_ENV` keeps the routes closed on **any** database name |

---

## 4. Verification results

All logs are in `%TEMP%\cp532a-logs\final-*.log`.

| Run | Result |
|---|---|
| Focused security suites: `EnvironmentGatingTest`, `TestRackProductionSafetyTest`, `ProductionGateTest`, `ProductionSecurityGateTest`, `DevMoneyEndpointAuthTest`, `WalletApiSecurityTest`, `MatchApiSecurityTest`, `TestOverrideProductionGateTest`, `BrowserGameplayQaLauncherTest` | **9/9 passed, 481 assertions, 0 failed** |
| Affected existing suites | Covered by the full run below, including all 80 suites that reference `NODE_ENV`, dev endpoints or test hooks. All pass |
| **Full Node suite (`npm test`)** | **238 suites: 235 passed, 0 failed, 3 partial, 0 skipped. 25,085 assertions passed, 0 failed, 67 skipped.** Exit 0 |
| Partial suites | `TournamentEscrowSecurityTest` (23 not run), `TournamentLifecycleTest` (19), `TournamentLiveLifecycleTest` (25). These are the **same three as the CP531/CP532 baseline**; they need seeded fixtures by design. Unrelated to CP532A |
| vs CP532 baseline | +1 suite, +130 assertions, no new failures |
| Production build (`npm run build`) | Exit 0. Only the existing chunk-size warning |
| Browser: `gameplay-shot` (`E2E_GL=hardware`) | **1 passed** (38.3 s). Launcher logged `DEV MONEY ENDPOINTS=LIVE (NODE_ENV=test)` |
| Browser: `cp3134-networked-game-over` (the only test-rack consumer) | **1 passed** (31.2 s). Shows the e2e path still reaches the now `test`-only hook |

### Preflight (`scripts/preflight-production.mjs`)

| Invocation | Result |
|---|---|
| Default and `--production` against this machine's `.env` | **FAILED**, because `PAYMENT_WEBHOOK_SECRET` (and, for production, `ALLOWED_ORIGINS`) are unset on this dev box. These are local configuration findings, not CP532A regressions. `preflight-production.mjs` is unchanged |
| `--production`, complete dummy config, `NODE_ENV` unset | passed |
| same, `NODE_ENV=production` | passed |
| same, `NODE_ENV=development` | FAILED: `INVALID PRODUCTION-SAFETY-CRITICAL NODE_ENV` (correct) |
| same, `NODE_ENV=staging` | FAILED: `INVALID PRODUCTION-SAFETY-CRITICAL NODE_ENV` (correct) |

The dummy secret was a throwaway literal passed on the command line and was not written anywhere.

---

## 5. Compatibility impact (intended)

| Before | After |
|---|---|
| `node server/server.js` with `NODE_ENV` unset → dev money endpoints **live** | Endpoints **closed**, test hooks closed, and a critical "not a recognised environment" banner |
| `npm run server` → unset `NODE_ENV` | `start-development.js` arms `development` explicitly and refuses `production` |
| Suites ran with whatever `NODE_ENV` the shell had | The runner forces `test` |
| The e2e launcher ran with `NODE_ENV` unset | It arms `test` |
| `development` exposed the test rack and `__testInternals` | `test` only |

**Developer note.** Running a suite directly (`node server/tests/X.js`) rather than through `npm test` now leaves `NODE_ENV` unset. Suites that use dev endpoints or `__testInternals` then fail closed. Set `$env:NODE_ENV = "test"` first, or use `node scripts/run-tests.mjs X.js`.

---

## 6. Remaining risks

1. **Production protections still depend on `npm start`.** An unset or unexpected `NODE_ENV` no longer opens the mint endpoints, but it does not arm production protections either (secure cookies, HTTPS enforcement). It is reported as `critical` in the boot banner and fails preflight for unexpected values, but the server does not refuse to boot. Making the server refuse would be a larger change and was out of scope.
2. **`development` still exposes the mint endpoints by design.** A host started with `npm run server`, or with `NODE_ENV=development` set explicitly, serves `/test-credit` to any authenticated user. It now takes an explicit, deliberate choice, but it is not prevented. `npm run server` must never be reachable beyond localhost.
3. **The money-DB backstop is unchanged.** It still refuses only an unarmed process on `pool_platform`. It is now defence in depth rather than the boundary. A `development`-armed process is still refused on `pool_platform` (existing behaviour).
4. **Stale `IS_PRODUCTION` names in comments.** These remain in `start-production.js`, `MatchApiSecurityTest.js`, `WalletApiSecurityTest.js` and `LedgerReconciliation.js`. They are historical comments only and do not change behaviour; left alone to keep changes targeted.
5. **Every CP531 blocker is unchanged:** compliance (R1), money rails (R2), uncommitted code (R3), single instance (R4), no rake (R5), ledger (R8), alerts and backups (R9), rate limits (R10), boot warnings (R11), doc drift (R12), load (R13), missing rules (R14).

---

## 7. Limitations of this report

1. **Incomplete backups.** The seven existing test suites listed in §2 and `.env.example` were already uncommitted before CP532A, and no pre-edit copy of them was taken. Their CP532A edits can be identified by `CP532A` comment markers but cannot be byte-diffed against a backup. The `.env.example` edit is a two-line comment fix (`IS_PRODUCTION` → `DEV_MONEY_ENDPOINTS`).
2. **Browser coverage was sampled.** Two specs ran (the default path and the only test-hook consumer). The full Playwright suite was not run.
3. **The full suite has 3 partial suites** (§4). They are the same pre-existing tournament suites and are unrelated, but they are not fully verified.

---

## 8. Reproduce

```powershell
Set-Location D:\Projects\8ball-web

# focused
node scripts/run-tests.mjs EnvironmentGatingTest.js TestRackProductionSafetyTest.js `
  ProductionGateTest.js ProductionSecurityGateTest.js DevMoneyEndpointAuthTest.js `
  WalletApiSecurityTest.js MatchApiSecurityTest.js TestOverrideProductionGateTest.js `
  BrowserGameplayQaLauncherTest.js

# full suite + build
npm test
npm run build

# preflight
node scripts/preflight-production.mjs --production

# browser, through the e2e launcher (arms NODE_ENV=test)
$env:E2E_GL = "hardware"
npx playwright test e2e/gameplay-shot.spec.js e2e/cp3134-networked-game-over.spec.js --workers=1 --trace off
```

Nothing staged, committed or pushed. CP533 not started.
