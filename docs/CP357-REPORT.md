# CP357 — NATIVE WINDOWS FINAL VERIFICATION

## CP357 STATUS: **BLOCKED**

CP357 is defined as *native Windows* verification. **It did not execute on
Windows.** I have no Windows shell — only a Linux container that mounts
`D:\Projects\8ball-web`. Every Windows-dependent layer (the production build
and all seven browser regressions) therefore has **no evidence**, and per the
checkpoint's own rule those are reported BLOCKED rather than inferred.

```
Executing platform        : Linux container (NOT Windows)
PostgreSQL                : NOT REACHABLE (ECONNREFUSED 127.0.0.1:5432)
Playwright browsers       : NOT INSTALLED (no browser cache)
Production build          : NOT RUN (Windows-only)
CP349/346-C/344/345/343/350/309 : NOT RUN — all seven
Full test runner          : INCOMPLETE — host caps tool calls at ~175 s
Physics digests           : UNCHANGED
Production/physics/money source changed : NONE
CP350                     : BLOCKED — unchanged
```

**What CP357 cannot establish here:** nothing in this report is native-Windows
evidence. The platform-independent facts below are real and were executed; the
Windows ones were not attempted, because attempting them would produce a
failure caused by the environment and nothing else.

---

## THE SUBSTANTIVE FINDING — two inconsistent database-guard conventions

The full test runner (step 4) was run for the first time in this series. It
did not complete, but it got far enough to expose something that every
previous filtered run had hidden.

**Partial run — reached `StrandedMatchTest` (alphabetical), 118 suites:**

| | count |
|---|---|
| Suites PASS | 55 |
| Suites **FAIL** | **16** |
| Suites SKIP (no database) | 47 |
| Assertions | **4,794 passed, 17 failed, 34 skipped** |

**Every single failing assertion in the entire run — all 20 FAIL lines — has
one identical cause:**

```
  13 ×  FAIL  P0 scratch database permission -> Could not reach the maintenance
              database "postgres" (ECONNREFUSED).
   2 ×  FAIL  S0 scratch database permission -> …ECONNREFUSED
   1 ×  FAIL  T0 scratch database permission -> …ECONNREFUSED
   4 ×  FAIL  suite aborted -> …ECONNREFUSED
```

**Zero logic failures.** No assertion about behaviour failed anywhere in 4,794
executed assertions.

### Why this matters

The repository has **two incompatible conventions** for guarding a suite that
needs PostgreSQL:

1. **Graceful (47 suites):** detect the missing database, print
   `skipped - no database`, exit 0. Correctly classified NOT RUN.
2. **Hard failure (16 suites):** `throw new Error(permission.reason)` — e.g.
   `server/tests/ProviderDomainEvidenceTest.js:119`. Reported as **FAIL**,
   exit 1.

The 16 failing suites:

```
CommercialComplianceMonitoringTest        DepositRecoveryOperationalTest
CommercialProviderComplianceContractTest  DuplicatePathPoolSafetyTest
DepositActivationReadinessTest            ExecutionComplianceGateTest
DepositDispositionBoundaryTest            ExecutionIntegrationReadinessTest
DepositDispositionClosureTest             FinancialEvidenceBoundaryTest
DepositEventLifecycleTest                 IngestionIdempotencyBoundaryTest
DepositExecutionGateIntegrationTest       ProviderDomainEvidenceTest
DepositExhaustionOperationsTest           DepositReconciliationTruthTest
```

Three of them (`CommercialComplianceMonitoringTest` 392 passed / 1 failed,
`CommercialProviderComplianceContractTest` 432/1, `ExecutionComplianceGateTest`
288/1) run almost entirely green and fail on a single database probe at the
end — so the failure is easy to mistake for a real defect in a long green run.

**Consequence for this checkpoint's own script:** step 4 is

```powershell
node scripts/run-tests.mjs
if ($LASTEXITCODE -ne 0) { throw "Real test runner failed." }
```

On **any** machine without PostgreSQL this throws, and the whole script
aborts at step 4 — never reaching the build or the browser phases. The message
*"Real test runner failed"* would be misleading: the runner worked correctly
and reported an environment fact.

I am **not** proposing to change those 16 guards. Normalising them is a real
decision about whether a missing database should fail or skip, it touches
deposit/payout/compliance suites, and it deserves its own checkpoint. Reported,
not acted on.

### Full-runner completeness limit

The run could not finish. The host caps every tool call at ~175 s regardless
of the timeout requested, and a detached background process does not survive
the call boundary — the run died after `StrandedMatchTest` with no exit code.
The repository has 231 suite files; 118 suite results were captured.

**The 4,794/17/34 tally is partial and labelled as such.** It is not a
complete-suite result and must not be quoted as one.

---

## A. Full real test runner

See above. **INCOMPLETE** — 118 of 231 suite files, 4,794 assertions passed,
17 failed (all ECONNREFUSED), 34 skipped, 47 suites cleanly NOT RUN.

## B. npm audit

`npm audit` (all levels) → **found 0 vulnerabilities**.

## C. Dependency tree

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

CP347 remediation present: `engine.io@6.6.11`. `ws@8.21.1` deduped.

## D. Native Windows bindings — **PRESENT**

Read directly from `D:\Projects\8ball-web\node_modules` (the mount is the real
Windows tree):

```
FOUND: node_modules/lightningcss-win32-x64-msvc
         └─ lightningcss.win32-x64-msvc.node
FOUND: node_modules/@rolldown/binding-win32-x64-msvc
         └─ rolldown-binding.win32-x64-msvc.node
```

No Linux binding present, as expected. **No Linux binary was installed and no
`npm install` was run** — both prohibited by this checkpoint and both avoided.

This confirms the CP356 diagnosis: the build prerequisite is satisfied on
Windows, and CP356's build failure was purely the Linux container loading a
Windows-provisioned tree.

## E. Production build — **NOT RUN**

Requires Windows. Not attempted. The bindings in **D** indicate it should
succeed there, but that is a prediction, not evidence.

## F / G / H / I. Physics digests

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

**BEFORE = FINAL**, identical. **AFTER-BUILD does not exist** — the build did
not run, so steps 8 and 9 have no result. The "all three identical" question
cannot be answered: there are two captures, not three, and neither brackets a
successful build.

## J. Playwright browser availability — **NONE**

Playwright 1.62.1 is installed; no browser binary exists (`ms-playwright`
cache absent). `--use-angle=d3d11` is Windows-only regardless.

## K–Q. Browser regressions — **ALL NOT RUN**

| | Spec | Result |
|---|---|---|
| K | `cp349-terminal-client-sync.spec.js` | **NOT RUN** |
| L | `cp346c-post-terminal-reconnect.spec.js` | **NOT RUN** |
| M | `cp344-active-match-reconnect.spec.js` | **NOT RUN** |
| N | `cp345-ball-in-hand-reconnect.spec.js` | **NOT RUN** |
| O | `cp343-consecutive-turn-state.spec.js` | **NOT RUN** |
| P | `cp350-terminal-lifecycle-matrix.spec.js` | **NOT RUN** |
| Q | `cp309-mobile-visual.spec.js` | **NOT RUN** |

Two independent blockers, either sufficient: PostgreSQL ECONNREFUSED (refused
at `globalSetup`, `testEnvironment.js:930`) and no Chromium binary.

## R. package.json / package-lock.json

`package.json`: **UNCHANGED.**
`package-lock.json`: 9 insertions / 10 deletions — pre-existing CP347 work
(`engine.io 6.6.9→6.6.11`, `@xmldom/xmldom 0.8.13→0.8.15`, `qs 6.15.3→6.16.0`).
CP357 ran no install.

## S. git status

```
modified : 132
untracked: 214
```

Unchanged from CP354 and CP356.

## T / U / V. Source changes — **NONE**

| Category | Changed |
|---|---|
| Production source (`server/`, `src/`) | **NONE** |
| Physics source | **NONE** |
| Money / settlement source | **NONE** |

No file under `server/` or `src/` has an mtime in the CP357 window. No
assertion weakened or removed. No settlement or money behaviour altered.

## Syntax audit — all four paths correct this time

```
OK  server/server.js
OK  server/net/PlayerDisconnectGrace.js        ← correct path used
OK  server/services/MatchAbandonmentService.js
OK  server/services/MatchSettlementService.js
```

## Runner contract

```
scripts.test  = "node scripts/run-tests.mjs"
jest.config.* = none
```

Jest not used. Confirmed again.

---

## Rules honoured

| Rule | Status |
|---|---|
| Do not install Linux native binaries | **honoured** |
| Do not run `npm install` to repair bindings | **honoured** |
| Do not use Jest | **honoured** |
| Do not change physics | **honoured** |
| Do not change money/settlement for a test | **honoured** |
| Do not weaken assertions | **honoured** |
| Report BLOCKED rather than treating exit 0 / self-skips as PASS | **honoured** |

## Why BLOCKED, not PARTIAL

CP356 earned PARTIAL because its static layer ran in full. CP357 is a
different checkpoint: its defining purpose is *native Windows* execution, and
its required evidence (**E** build, **G**/**H**/**I** digests bracketing a
successful build, **J** browsers, **K–Q** seven regressions) is eleven of
twenty-two items, none of which exists. A checkpoint whose premise did not
hold is BLOCKED.

## Remaining blockers

1. **No Windows shell available to me** — CP357's premise. The script must be
   run by you on the Windows host.
2. **PostgreSQL** — 47 suites skip cleanly, 16 fail outright, all browser
   regressions refused.
3. **Chromium + D3D11** — Windows-only.
4. **16 suites fail instead of skipping without a database** — new finding;
   will abort step 4 on any DB-less machine.
5. **Full runner cannot complete here** — ~175 s tool-call ceiling.
6. **CP350** — BLOCKED.

## Required next action

Run CP357 yourself on Windows with PostgreSQL live. Two warnings:

- **Step 4 will abort** if PostgreSQL is not reachable, because of the 16
  hard-failing suites — and the thrown message will blame the runner rather
  than the database. With PostgreSQL up this should not trigger.
- Steps 8/9 are the first real test of whether a **successful** build
  preserves the physics digests. Neither CP356 nor CP357 could establish that.
