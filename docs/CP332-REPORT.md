# CP332 — Browser QA Recovery + First Networked Game-Over Execution

**Final status: BLOCKED.**

Recovery was attempted, not assumed impossible. Both prerequisites were
probed, and both fail for reasons that are **sandbox policy rather than
project configuration** — neither is fixable from inside this session:

```
PostgreSQL   apt-get install postgresql
             -> E: Could not open lock file /var/lib/dpkg/lock-frontend (13: Permission denied)
             -> uid=1001, not root
             -> sudo: "no new privileges" flag is set, which prevents sudo from running as root

Chromium     npx playwright install chromium
             -> Download failed: server returned code 403
                body 'Connection blocked by network allowlist'
                URL: https://cdn.playwright.dev/builds/cft/.../chrome-linux64.zip
             -> DNS for cdn.playwright.dev: EAI_AGAIN
```

No Playwright command was run. That was a deliberate choice, explained under
"Artifact preservation" — running them would have destroyed artifacts to
reproduce a result CP331 already recorded exactly.

CP313.4 therefore **still has never executed**. Nothing here is a regression
verdict on it.

---

## Environment

| item | value |
|---|---|
| OS | Ubuntu 22.04 (jammy) container, Linux |
| Node | v22.23.2 |
| npm | 10.9.8 |
| Playwright | 1.62.1 |
| PostgreSQL | **absent** — no `postgres`/`psql`/`pg_ctl`/`initdb` on PATH, `/usr/lib/postgresql` does not exist, `service postgresql status` → "Failed to connect to bus" (no init system) |
| test DB | unreachable — 127.0.0.1:5432 ECONNREFUSED |
| Chromium | **absent** — `chromium.executablePath()` exists → false |
| D3D11 | **not applicable** — `--use-angle=d3d11` is a Windows-only backend |
| actual renderer | **none obtained** — no browser launched |

Inventory (Step 0), all present:

```
True   package.json
True   e2e/support/testEnvironment.js
True   e2e/cp3134-networked-game-over.spec.js
True   cp309c-d3d11-playwright.config.js
```

`git status --short` reports 336 entries. Every one predates CP332 — this
checkpoint wrote two files, both new (see Production changes). Nothing was
reset, checked out or reverted.

### Why this cannot be recovered here, even in principle

Worth stating plainly, because CP326, CP328, CP331 and now CP332 have all
ended the same way and the pattern deserves naming rather than repeating.

This session executes in a **Linux container**. Beyond the two installation
blockers above, `--use-angle=d3d11` selects **Direct3D 11**, which exists only
on Windows. Even with root and an unrestricted network, this container could
produce a Chromium and a PostgreSQL but never the
`ANGLE (Intel, Intel(R) Arc(TM) A380 ... Direct3D11 ...)` renderer string that
CP332 Step 8 requires as evidence. Any gameplay timing measured here would be
software-rendered, which Step 8 explicitly rules inadmissible.

**The browser QA phase of this project cannot be executed from this session
at all.** It is not a missing install; it is the wrong machine.

## Step 1 — Database precheck

`globalSetup` refuses at `e2e/support/testEnvironment.js:691`. The refusal is
correct behaviour and its own message says why: *"This test signs in against a
real backend and cannot run without a database. It is NOT skipped, because a
silently skipped authentication test is worse than a failing one."*

Configuration was inspected read-only. The tests resolve their connection
through `config/database.js`, built from `process.env.DB_NAME` at module
scope, with the scratch database name passed via `process.env.E2E_SCRATCH_DB`
(`testEnvironment.js:720`).

**Nothing was changed.** No production database name was touched, no
production DB guard disabled, no `globalSetup` bypass added, no credentials
invented, and no wallet or settlement code altered. The missing prerequisite
is a running PostgreSQL server, not a configuration value.

**The exact missing prerequisite: a PostgreSQL instance reachable on
127.0.0.1:5432 with the project's configured role able to create the scratch
database.** It is absent here and cannot be installed without root.

## Step 2 — Database verification via the project's path

Not reached. The project's existing readiness check is the one that refused;
no second, competing DB initialisation system was created, per the brief.

## Step 3 — Chromium precheck

`npx playwright --version` → 1.62.1. `npx playwright install chromium` fails
with HTTP 403 from the network allowlist, three retries, as quoted above.
Only Chromium was requested; no other browser was attempted.

The D3D11 config remains intact and uncontaminated:

```
:33  "--disable-renderer-backgrounding"
:34  "--disable-backgrounding-occluded-windows"
:35  "--use-angle=d3d11"

FORBIDDEN (the config asserts these are absent):
     "--use-gl=swiftshader"
     "--use-gl=angle"
```

SwiftShader was not reintroduced anywhere.

## CP313.4 First Execution

**BLOCKED.**

- test body executed: **no**
- fixture/setup result: not reached
- networked game-over result: not obtained
- settlement result: not obtained
- winner propagation: not obtained
- both-client agreement: not obtained
- evidence paths: none produced

Per the Step 6 taxonomy, the failure classifies as **C — database/globalSetup
failure**, compounded by **D — browser/renderer environment failure**. It is
not A (fixture), B (authentication), E (socket), F (gameplay), G (settlement)
or H (assertion): execution stops before any test body, any account sign-in,
any socket and any browser launch.

**This is not a regression verdict.** CP313.4 has still never executed
anywhere, and its first real run must be treated as a fixture shakedown, as
the brief instructs.

## Mobile Visual

**BLOCKED** — not run. 0 tests, no duration, no renderer.

## Mobile Interaction

**BLOCKED** — not run. 0 tests, no duration, no renderer.

## Gameplay Shot

**BLOCKED** — not run. 0 tests, no duration, no renderer.

On the Step 7 note about configuration: CP331 confirmed empirically that
`gameplay-shot.spec.js` refuses at the **same** `globalSetup` under the
**baseline** config as the other suites do under the D3D11 config. So the
database is the blocker for both paths, and the question of which config it
should use is untested and deliberately left unanswered — changing it now
would alter test semantics with no evidence either way. That decision belongs
in the session that can actually run it.

## Venue / renderer evidence (Step 8)

**None.** No browser launched, so no page-reported renderer was captured.
Nothing in this report may be cited as D3D11 evidence, and no SwiftShader
substitute was used.

## Artifact preservation

`docs/cp332-artifacts/pre-run-01/README.txt` records the pre-run snapshot.

At snapshot time `test-results/` contained exactly one file,
`.last-run.json` — **no screenshots and no traces**. There was nothing to
preserve, and that fact is recorded rather than glossed over, as Step 4
requires.

**No Playwright command was run during CP332, and that was deliberate.** Each
invocation clears `test-results/`. CP331 already captured the exact failure
text, file and line for both config paths, so running the four suites again
would have produced no new information while wiping the directory a second
time. Running them to satisfy the letter of the steps would have been
theatre with a real cost.

The post-run directories Step 4 anticipates — `post-cp3134/`,
`post-mobile-visual/`, `post-mobile-interaction/`, `post-gameplay-shot/` —
were **not** created. Empty directories named after runs that did not happen
would be misleading evidence.

Canonical archives verified intact and untouched:

```
docs/cp318-after/cp309-c   11 PNGs
docs/cp319-after/cp309-c   11 PNGs
docs/cp326-after           11 PNGs
docs/cp328-clean            5 PNGs
```

## Physics Integrity

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6   UNCHANGED
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591   UNCHANGED
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194   UNCHANGED
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb   UNCHANGED
```

All four byte-identical to the expected values.

## Production Changes

```
CP332_PRODUCTION_CHANGES=0
```

No production runtime change, and no test-infrastructure change either — the
Step 6 allowance for a minimum fixture repair was never triggered, because no
fixture ever ran.

CP332 created exactly two files, both new and both documentation:

```
docs/cp332-artifacts/pre-run-01/README.txt
docs/CP332-REPORT.md
```

Physics, money, settlement, venue visuals, HUD and networking are all
untouched. PostgreSQL and authentication were not bypassed.

## Final Classification

**CP332_STATUS=BLOCKED**

Not PASS or PASS_WITH_FINDINGS — every suite was refused during
`globalSetup`, and the brief is explicit that PASS may not be claimed in that
case. Not FAIL — no test executed, so no application regression is
demonstrated.

## The exact remaining prerequisite

**Run CP332 on the Windows machine with the Arc A380.** Two things must be
true there:

1. **PostgreSQL running and reachable on 127.0.0.1:5432**, with the project's
   configured role able to create the scratch database. This is the blocker
   that stopped CP331 and CP332 — Chromium is the second, smaller one.
2. **Chromium installed for Playwright**: `npx playwright install chromium`.

Then, in this order, preserving `test-results/` **after each command** rather
than at the end:

```powershell
npx playwright test e2e/cp3134-networked-game-over.spec.js `
  --config=cp309c-d3d11-playwright.config.js --workers=1 --trace on
New-Item -ItemType Directory -Force docs\cp332-artifacts\post-cp3134 | Out-Null
Copy-Item -Recurse test-results\* docs\cp332-artifacts\post-cp3134\

# only once the above has executed meaningfully:
npx playwright test e2e/cp309-mobile-visual.spec.js `
  --config=cp309c-d3d11-playwright.config.js --workers=1 --trace on
New-Item -ItemType Directory -Force docs\cp332-artifacts\post-mobile-visual | Out-Null
Copy-Item -Recurse test-results\* docs\cp332-artifacts\post-mobile-visual\

# ...then cp311-mobile-interaction, then gameplay-shot, same pattern.
```

Expect the first CP313.4 run to surface fixture problems rather than a clean
pass — it has never executed, and a 39 KB two-client spec that has only ever
been type-checked is unlikely to be right first time. That is the point of
running it, and it is not a regression signal.

Once the traces and the terminal output exist, the analysis side comes back
here: classification of any CP313.4 failure against the Step 6 taxonomy, and
the screenshot measurement work, are both things this session can do from
artifacts without a browser.

```
CP332_STATUS=BLOCKED
CP332_PRODUCTION_CHANGES=0
CP332_PHYSICS_DIGESTS=UNCHANGED
```
