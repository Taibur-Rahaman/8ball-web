# CP356 — FINAL TERMINAL / LAUNCH REGRESSION

## CP356 STATUS: **PARTIAL**

Not PASS: the production build did not complete, and none of the six browser
regressions executed. Not BLOCKED either: the static layer ran in full and is
green. Classification is from executed evidence only.

```
Static suites executed     : 4 of 4 green — 267 assertions, 0 failed
DB-backed suites           : 6 of 6 NOT RUN
Production build           : FAILED — platform artifact, NOT a repo defect
Browser regressions (6)    : NOT RUN — PostgreSQL + Chromium absent
npm audit                  : 0 vulnerabilities, exit 0
Physics digests            : UNCHANGED across all three captures
Production source changed  : NONE
Physics source changed     : NONE
Money/settlement changed   : NONE
Files written by CP356     : dist/favicon.svg, dist/icons.svg (gitignored)
CP350                      : BLOCKED — unchanged
```

---

## Two deviations from the script, both forced

### `npx jest` was not used — Jest is not this repository's runner

Steps 2 and 3 call `npx jest`. Re-verified, per your CP346-B instruction:

```
scripts.test    = "node scripts/run-tests.mjs"
scripts.build   = "vite build"
jest config key = ABSENT
jest dependency = NOT A DEPENDENCY
jest.config.*   = none at root
```

Jest is absent from `package.json` in every form. `npx jest` would have
fetched Jest from the registry and matched zero tests — the exact non-result
you flagged in CP346-B. Both steps were run through
`node scripts/run-tests.mjs --filter=`.

### `server/services/PlayerDisconnectGrace.js` does not exist

Step 5 names it. The file is at **`server/net/PlayerDisconnectGrace.js`**.
Checked at the real path. (Same correction as CP351 and CP353.)

---

## 1. Static suite results

### [2] Terminal / settlement unit regressions

| Suite | Result | Assertions |
|---|---|---|
| MatchAbandonmentServiceTest | PASS | 86 passed, 0 failed |
| PoolLifecycleTest | PASS | 43 passed, 0 failed |
| GameOverSettlementTest | PASS | 73 passed, 0 failed |
| DisconnectGraceOverrideTest | PASS | 65 passed, 0 failed |

**267 assertions, 0 failed.**

### [3] Database-backed abandonment regressions

| Suite | Classification | Assertions |
|---|---|---|
| DoubleAbandonmentTest | **NOT RUN** | 0 |
| MatchAbandonmentReaperTest | **NOT RUN** | 0 |
| StrandedMatchTest | **NOT RUN** | 0 |
| AbandonmentSocketIntegrationTest | **NOT RUN** | 0 |
| SettlementStatusGuardTest | **NOT RUN** | 0 |
| PlayingRehydrationTest | **NOT RUN** | 0 |

All six self-skip with `skipped - no database` and exit **0**. The script's
`if ($LASTEXITCODE -ne 0) { throw }` would have reported all six as passing.
None is recorded as PASS.

## 2. npm audit

`npm audit` (all levels) → **found 0 vulnerabilities**, exit 0.

## 3. Dependency tree — socket.io / engine.io / ws

```
8ball-web@0.0.0
├─┬ socket.io-client@4.8.3
│ └─┬ engine.io-client@6.6.6
│   └── ws@8.21.1
└─┬ socket.io@4.8.3
  ├─┬ engine.io@6.6.11
  │ └── ws@8.21.1 deduped
  └─┬ socket.io-adapter@2.5.8
    └── ws@8.21.1 deduped
```

**The CP347 engine.io remediation is present and intact** — `engine.io@6.6.11`,
confirmed in the lockfile diff as `6.6.9 → 6.6.11`. `ws@8.21.1` deduped across
all three consumers.

## 4. Production build — **FAILED (platform artifact)**

```
Error: [lightningcss minify] Cannot find module '../lightningcss.linux-x64-gnu.node'
Require stack:
- node_modules/lightningcss/node/index.js
```

### This is not a repository or production defect

`lightningcss` ships its native binary as **platform-gated optional
dependencies**, and npm installs only the one matching the installing host.
The lockfile declares all twelve:

```
lightningcss-linux-x64-gnu     os=["linux"]  cpu=["x64"]  optional=true
lightningcss-win32-x64-msvc    os=["win32"]  cpu=["x64"]  optional=true
…
```

What is actually present in `node_modules`:

```
node_modules/lightningcss-win32-x64-msvc      ← present
node_modules/*linux*                          ← NONE
node_modules/@rolldown/binding-win32-x64-msvc ← present
node_modules/@rolldown/*linux*                ← NONE
```

**`node_modules` is Windows-provisioned.** This checkpoint runs in a Linux
container against that tree, so every native binding it needs is the wrong
platform. `lightningcss` is transitive via `vite@8.2.0`, not a direct
dependency, and `package.json` is unmodified.

**The build should succeed on your Windows host**, where
`lightningcss-win32-x64-msvc` and `@rolldown/binding-win32-x64-msvc` are the
correct bindings and both are present.

**No remediation was attempted.** Installing the Linux binary would mutate a
Windows-provisioned `node_modules` and risk the lockfile — the precise failure
mode of CP348, where an interrupted `npm ci` left `@dimforge/rapier3d-compat`
at 6 of 52 files and broke the physics digest. Diagnosed, not touched.

The build wrote two static assets before failing at CSS minification:

```
dist/favicon.svg
dist/icons.svg
```

`dist/` is gitignored. No source file was produced or altered.

## 5. Physics digests — three captures, all identical

**BEFORE (step 6):**
```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

**AFTER build attempt (step 8):** identical — `diff` produced no output.
Stated plainly: the build did not complete, so this is a weaker check than
intended. It confirms the failed build touched nothing, not that a successful
build preserves the digests.

**FINAL (step 16):** identical to BEFORE, all four.

## 6. Syntax verification

| File | Result |
|---|---|
| `server/server.js` | OK |
| `server/services/MatchAbandonmentService.js` | OK |
| `server/net/PlayerDisconnectGrace.js` | OK *(corrected path)* |
| `server/services/MatchSettlementService.js` | OK |

## 7. Playwright inventory

**41 tests in 31 files** under `cp309c-d3d11-playwright.config.js`. Inventory
succeeded; it lists tests, it does not run them.

## 8–13. Browser regressions — all **NOT RUN**

| Step | Spec | Result |
|---|---|---|
| 10 | `cp349-terminal-client-sync.spec.js` | **NOT RUN** |
| 11 | `cp346c-post-terminal-reconnect.spec.js` | **NOT RUN** |
| 12 | `cp344-active-match-reconnect.spec.js` | **NOT RUN** |
| 13 | `cp345-ball-in-hand-reconnect.spec.js` | **NOT RUN** |
| 14 | `cp343-consecutive-turn-state.spec.js` | **NOT RUN** |
| 15 | `cp309-mobile-visual.spec.js` | **NOT RUN** |

CP349 was executed as the representative case rather than assumed:

```
Error: E2E REFUSED: PostgreSQL is not reachable -
  Could not reach the maintenance database "postgres" (ECONNREFUSED).
  at globalSetup (e2e/support/testEnvironment.js:930)
```

Two independent blockers, either sufficient:

1. **PostgreSQL** — `127.0.0.1:5432` ECONNREFUSED. `globalSetup` refuses
   before any test body runs.
2. **Chromium** — `~/.cache/ms-playwright` does not exist. No browser binary.
   `--use-angle=d3d11` is Windows-only regardless.

`POOL_DISCONNECT_GRACE_MS` was unset at the start of the checkpoint (verified),
set to `3000` only for the browser phase, and `NODE_ENV` was never
`production`.

## 14. package.json / package-lock.json

`package.json`: **UNCHANGED.**

`package-lock.json`: 9 insertions, 10 deletions — **pre-existing, not CP356**:

```
engine.io        6.6.9  → 6.6.11     (the CP347 remediation)
@xmldom/xmldom   0.8.13 → 0.8.15
qs               6.15.3 → 6.16.0
```

CP356 ran no install and performed no dependency operation.

## 15. git status

```
modified : 132
untracked: 214
```

Unchanged from CP354. The delta from CP351's 127 is the five scanners CP353
repaired.

## 16–18. Source changes

| Category | Changed |
|---|---|
| Production source (`server/`, `src/`) | **NONE** |
| Physics source | **NONE** |
| Money / settlement source | **NONE** |

No file under `server/` or `src/` has an mtime within the CP356 window. The
only writes were the two gitignored `dist/` assets from the failed build.

No assertion was weakened or removed. No settlement or physics code was
altered. No speculative production change was made — the one failure
encountered (the build) was diagnosed to root cause and left alone.

---

## Why PARTIAL rather than PASS or BLOCKED

**PASS is unavailable:** the build did not complete, and six browser
regressions plus six database suites executed nothing. Twelve of the
checkpoint's substantive verifications produced no evidence.

**BLOCKED overstates it:** the static terminal and settlement layer ran in
full and is green, the audit is clean, the dependency remediation is confirmed
intact, syntax is valid across all four terminal-path files, the Playwright
inventory resolves, and physics is unchanged across three captures.

The build failure is worth separating from the rest. It is not a defect in
this repository, and it would not reproduce on your machine — it is the same
family of obstacle as the missing Chromium and the missing PostgreSQL: a
Linux container holding a Windows-provisioned dependency tree.

## Remaining blockers

1. **PostgreSQL** — six money suites and all six browser regressions.
2. **Chromium + D3D11** — Windows-only.
3. **Windows-provisioned `node_modules`** — blocks `npm run build` here only.
4. **CP350** — BLOCKED. No browser ran, no match created, no money moved.
5. CP348 clean-install reproducibility — still needs a native Windows `npm ci`.
6. Six latent `src/` scanners — harmless today, fragile by construction.

## Required next action

On the Windows host with PostgreSQL live on `localhost:5432`:

```powershell
npm run build          # expected to succeed — win32 bindings are present

$env:POOL_DISCONNECT_GRACE_MS="3000"
npx playwright test e2e/cp350-terminal-lifecycle-matrix.spec.js `
    --config=cp309c-d3d11-playwright.config.js --workers=1 --trace on
```

Then steps 10–15 in order, then the six database suites. Each must print
`Running N test(s)` and a real result — an exit code alone is not evidence.
