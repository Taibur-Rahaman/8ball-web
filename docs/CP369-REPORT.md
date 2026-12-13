# CP369 — WINDOWS + POSTGRESQL FULL MONEY-SAFETY VERIFICATION

## CP369 CLASSIFICATION: **UNVERIFIED**

PostgreSQL is unreachable and Chromium is not installed, so by the checkpoint's
own rule nothing persistence-dependent or browser-dependent executed.

**But do not run this script as written.** Sections 9 and 10 contain two defects
that would make the Windows run produce invalid or falsely-failing results. Both
are detailed below with the measurements.

```
PostgreSQL          : NOT REACHABLE (ECONNREFUSED 127.0.0.1:5432)
Chromium            : NOT INSTALLED
Production modules executed : 0
Physics digests     : unchanged (all four)
Protected hashes    : all 6 identical to the CP362 baseline
Source changes      : NONE
```

---

## DEFECT 1 — sections 9 and 10 would run on SwiftShader, not D3D11

Both sections invoke Playwright **without `--config`**:

```powershell
npx playwright test $cp350.FullName --workers=1 --trace off
```

With no `--config`, Playwright loads `playwright.config.js`, whose chromium
project sets:

```js
playwright.config.js:184
    args: [
        "--use-gl=swiftshader",
        "--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows"
    ]
```

Every prior checkpoint in this series passed
`--config=cp309c-d3d11-playwright.config.js`, which replaces that with
`--use-angle=d3d11` and asserts at load that `--use-gl=swiftshader` is **absent**
(`cp309c-d3d11-playwright.config.js:45, :148`).

This series has refused SwiftShader results repeatedly and explicitly — CP326's
brief said *"If renderer is SwiftShader: STOP"*, and the standing prohibition is
*"Do NOT substitute SwiftShader for D3D11."* A PASS from sections 9 or 10 as
written would be a **software-renderer** result and invalid as D3D11 evidence for
CP350, CP349, CP346-C, CP344, CP345 or CP343.

**Fix:** add `--config=cp309c-d3d11-playwright.config.js` to both sections.

## DEFECT 2 — CP350 will fail because the QA grace seam is never set

Sections 9 and 10 never set `POOL_DISCONNECT_GRACE_MS`. The arithmetic:

| Value | Source |
|---|---|
| Per-test timeout | **60,000 ms** — `playwright.config.js:86` |
| Production disconnect grace | **90,000 ms** — `PlayerDisconnectGrace.js:40` |

The forfeit cannot settle until the grace expires, so with the seam unset the
test needs 90 s inside a 60 s budget. It cannot pass.

In fact it fails earlier and more clearly: CP350 asserts on the seam itself at
`:242-244`:

```js
Number(process.env.POOL_DISCONNECT_GRACE_MS),
`POOL_DISCONNECT_GRACE_MS=` +
`${process.env.POOL_DISCONNECT_GRACE_MS}; CP350 needs …`
```

So CP350 would fail fast with a precise message rather than hanging. The danger
is what that failure means to CP369's own rule 6 — *"CP350 executes
successfully"* — and rule: *"FAILED if an executed money-safety or lifecycle
assertion fails."* The script would classify CP369 as **FAILED** on a purely
environmental omission, and the natural next step from a FAILED verdict is to go
looking for a defect in the terminal lifecycle that is not there.

**Fix:** `$env:POOL_DISCONNECT_GRACE_MS = "3000"` before section 9, and remove it
after section 10. Every previous checkpoint in this series did this.

## Lesser issues

- **`--trace off`** discards the Playwright trace. Earlier checkpoints used
  `--trace on` precisely because these reconnect tests are hard to diagnose
  post-hoc. Keep traces for a first-ever CP350 execution.
- **Section 6 extracts nothing.** Labelled "TEST RESULT EXTRACTION", it lists
  evidence *filenames* and writes `EVIDENCE_FILE <path>` lines. It parses no
  result from section 5's `npm test`. The PASS/FAIL/SKIP tally has to come from
  the runner's output — which is the one thing CP368-R2 established must not be
  inferred from exit codes.
- **Absolute paths to Playwright.** Sections 9/10 pass `$test.FullName`. It works
  as a filter, but combined with the default config's `testDir` it is fragile;
  the repository-relative path used by earlier checkpoints is safer.

## What did execute

| Check | Result |
|---|---|
| Production module exclusion | **54 excluded, 0 executed** (CP368-R3 filter holds) |
| Physics digests | unchanged, all four |
| Protected file hashes | all 6 identical to the CP362 baseline |
| Source drift during run | none |

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

## Classification against section 14

| Condition | Met |
|---|---|
| 1. PostgreSQL reachable | **NO** |
| 2. `npm test` executes the DB-backed harness | **NO** |
| 3. Persistence-dependent suites execute | **NO** |
| 4. No production module directly executed | **YES** |
| 5. Money/reconciliation assertions execute | **NO** |
| 6. CP350 executes successfully | **NO** — not attempted |
| 7. Reconnect/terminal tests execute | **NO** |
| 8. Physics digest unchanged | **YES** |
| 9. Protected hashes unchanged | **YES** |
| 10. No source drift | **YES** |

Safety conditions 4, 8, 9, 10 hold. Verification conditions 1, 2, 3, 5, 6, 7 do
not. **UNVERIFIED.**

## Before the Windows run

Two one-line changes, both restoring what earlier checkpoints already did:

```powershell
# before section 9
$env:POOL_DISCONNECT_GRACE_MS = "3000"

# sections 9 and 10, each playwright call
npx playwright test <spec> --config=cp309c-d3d11-playwright.config.js `
    --workers=1 --trace on
```

Without the first, CP350 fails on an environmental assertion and CP369 reports
FAILED. Without the second, any pass is a SwiftShader result that this series has
consistently refused.

`scripts/cp364-windows-evidence.ps1` already has both correct, runs all seven
specs independently so one failure does not hide the other six, and classifies
from runner output rather than exit codes.

## Unchanged

Four CP365 commercial blockers hold; 19 of 22 activation dependencies are
external or configuration; the reconciliation and operator-review controls are
built but unverified against a database; **CP350 has still never run.**
