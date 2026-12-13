# CP350-C — EXECUTE THE REAL TERMINAL LIFECYCLE MATRIX

## CP350-C STATUS: BLOCKED

CP350 did not execute. PostgreSQL is not reachable from this environment and
cannot be made reachable by repairing the local test environment. Per rule 11,
no PASS is claimed for any execution-dependent criterion.

Every phase that does not require PostgreSQL or a Chromium binary was
completed and is reported with its actual result. One assertion was
**tightened** (Phase 4); none was weakened.

---

## CP350-C STATUS: **BLOCKED**

**PostgreSQL:** NOT AVAILABLE — diagnosed, not repairable here
**Global setup:** REFUSED at `e2e/support/testEnvironment.js:930`
**CP350 registration:** PASS (under the D3D11 config)
**CP350 browser:** NOT EXECUTED
**CP349:** NOT RUN (gated on CP350 passing)
**CP346-C:** NOT RUN (gated on CP350 passing)

### Static suites

| Suite | Result | Asserts |
|---|---|---|
| AuthoritativeRulesTest | PASS | 134 passed, 0 failed |
| ClientShotDedupTest | PASS | 35 passed, 0 failed |
| PostAcceptRecoveryTest | PASS | 71 passed, 0 failed |
| MatchBoundaryFreshnessTest | PASS | 31 passed, 0 failed |
| MatchAbandonmentServiceTest | PASS | 86 passed, 0 failed |
| PoolLifecycleTest | PASS | 43 passed, 0 failed |
| GameOverSettlementTest | PASS | 73 passed, 0 failed |
| MatchResultViewTest | PASS | 110 passed, 0 failed |
| **PlayingRehydrationTest** | **NOT RUN** | 0 passed, 0 failed, 1 suite skipped |
| **SettlementStatusGuardTest** | **NOT RUN** | 0 passed, 0 failed, 1 suite skipped |

Total actually executed: **583 assertions, 0 failed.**

The runner reports the two skipped suites itself:

```
SKIP  PlayingRehydrationTest.js        skipped - no database
SKIP  SettlementStatusGuardTest.js     skipped - no database
1 suite(s) skipped because no PostgreSQL was reachable - these are NOT passing
```

They are recorded as NOT RUN. They are not converted to PASS.

### Terminal event contract

**Terminal event sequence:** not observed (no execution). The contract the
spec now asserts, derived from source and corroborated this checkpoint:

**Raw `pool:gameOver` count (expected, disconnect-forfeit):** 1
**SETTLED-shaped count (expected):** 1
**Path-specific expected count:** 1 — because `PlayerDisconnectGrace._fire()`
(`:411`) calls `settlePaidMatch` with no preceding shot result, so the bare
pre-announce at `server.js:2925` never fires. The normal shot-driven win emits
**2**. The source comment at `server.js:835` states this outright:

> "Second pool:gameOver, same event name on purpose. The first one already
> told both clients WHO won… this one tells them the money actually moved."

**Result UI / Shot authority / Post-terminal reconnect / Money settlement /
Escrow settlement:** all NOT OBSERVED — assertions are written and registered
but did not run.

**Physics before:**
```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```
**Physics after:** identical, all four, byte-for-byte.

**Production files changed:** NONE.
**Test files changed:** `e2e/cp350-terminal-lifecycle-matrix.spec.js` only.

---

## Phase detail

### Phase 1 — Database prerequisites: diagnosed, unrepairable

Configuration was read, not assumed. `.env` gives the real target, and
`server/tests/support/scratchDatabase.js:195-199` builds the maintenance
connection from exactly those variables against the `postgres` database:

```
DB_HOST=localhost   DB_PORT=5432   DB_USER=postgres   DB_NAME=pool_platform
```

Port 5432 is therefore correct here — confirmed from config, not assumed.

Connectivity probe results:

| Target | Result |
|---|---|
| `127.0.0.1:5432` | ECONNREFUSED |
| `localhost:5432` | ECONNREFUSED |
| default gateway `:5432` | no default route exists |
| `host.docker.internal:5432` | EAI_AGAIN (no such name) |
| `172.17.0.1:5432` | ENETUNREACH |

Why it cannot be repaired from here:

1. **No PostgreSQL in this environment.** `psql`, `postgres`, `pg_ctl`,
   `initdb` are all absent. There is no stopped service to start — nothing
   is installed.
2. **It cannot be installed.** uid 1001, `no_new_privs` set; privilege
   escalation is blocked.
3. **The Windows host's PostgreSQL is not routable.** The only listeners are
   two `socat` egress proxies (3128 HTTP, 1080 SOCKS). The SOCKS proxy
   refuses a CONNECT to `localhost:5432` with `rep=2` (connection not
   allowed by ruleset). There is no default route at all.

This is a diagnosis of the local test environment, as rule 10 requires. No
production configuration was modified, and `globalSetup` was not bypassed.

### Phase 2 — Actual fixture API verified

`e2e/support/testEnvironment.js` exports **19 account fixtures**, plus
`globalSetup` (default) and `globalTeardown`. It exports **no** helper
functions. The nine helpers the earlier prompt assumed
(`seedPair`, `openAuthenticatedPair`, `waitForPaidMatch`, `readMatch`,
`readWallets`, `readTransactions`, `readEscrows`, `disconnectContext`,
`reconnectContext`) do not exist, confirming the CP350-B finding.

The real pattern, shared by `cp349-terminal-client-sync.spec.js`,
`cp346c-post-terminal-reconnect.spec.js` and `gameplay-shot.spec.js`:

```js
import { test, expect } from "@playwright/test";
import { CP350_PAIR } from "./support/testEnvironment.js";
import { scratchPool } from "../server/tests/support/scratchDatabase.js";
import { BASE_URL, ROOM, SEARCH, watch, report, signIn, ... }
    from "./support/gameplayHelpers.js";
```

- **authenticate** — `signIn()` from `gameplayHelpers.js`
- **seed users** — `globalSetup` inserts each `*_PAIR` before workers fork
- **DB reads** — `scratchPool()`, which re-runs `assertNotProduction()` on
  the scratch name it reads from `process.env.E2E_SCRATCH_DB`
- **socket events** — in-page `attach()` listener pushing into `window[k]`
- **contexts / disconnect / reconnect** — Playwright `browser.newContext()`
  and `context.close()` directly; no wrapper

No wrapper was created. The existing architecture does not need one.

### Phase 3 — CP350 imports: already correct

`cp350-terminal-lifecycle-matrix.spec.js` imports 8 names from
`gameplayHelpers.js` (`BASE_URL, ROOM, SEARCH, watch, report, signIn,
gameplaySnapshot, enteredGameplay`). All 8 were resolved against the module's
live export set: **0 missing.** No nonexistent helper is imported; nothing
needed removing. No production code was changed to accommodate the test.

### Phase 4 — Terminal event contract: assertion TIGHTENED

The spec already captured all nine required fields (`count`, `matchId`,
`winnerId`, `settled`, `settlementPending`, `status`, `totalPot`,
`winnerStake`, `loserStake`) at `:140-152`, and already used the
SETTLED-shaped invariant rather than a flat `toHaveLength(1)`.

**One real defect was found and fixed.** The SETTLED-shape filter tested
`settled === true` only. Source shows two distinct emitters both send
`settled: true`:

```
server.js:841   settled: true,  status: "SETTLED"
server.js:815   settled: true,  status: "TOURNAMENT_ADVANCE",  totalPot: 0
```

A filter on `settled` alone would therefore accept a **zero-pot tournament
advance** as proof that money had settled. The filter now requires both
fields, and a new negative assertion rejects `TOURNAMENT_ADVANCE` on a 1v1
forfeit:

```js
const settledEvents = gameOvers.filter(
    (e) => e.settled === true && e.status === "SETTLED");

const tournamentEvents = gameOvers.filter(
    (e) => e.status === "TOURNAMENT_ADVANCE");
...
expect(tournamentEvents.length, "...would hide a missing settlement").toBe(0);
```

This is strictly stronger than before. Nothing was relaxed.

The three counts are asserted separately, as required:
`settledEvents.length === 1` (universal invariant),
`gameOvers.length === 1` (path-specific, with the `:2925` reason attached to
the failure message), `pendingEvents.length === 0` (`:907` is the
settlement-FAILURE branch).

### Phase 5 — Live path: NOT EXECUTED

All 21 steps are written and registered. None ran.

### Phases 6 & 7 — see the static-suite table above

### Phase 8 / 12 — Physics: unchanged

All four digests identical before and after. No physics file was touched;
the newest mtime under `server/` is 30 Sep 20:48 (`server.js`, the CP346-A
grace seam) and under `src/` is 30 Sep 01:54.

### Phase 9 — Registration: PASS

```
node --check e2e/cp350-terminal-lifecycle-matrix.spec.js   → OK

npx playwright test e2e/cp350-terminal-lifecycle-matrix.spec.js \
    --config=cp309c-d3d11-playwright.config.js --list

Listing tests:
  [chromium] › cp350-terminal-lifecycle-matrix.spec.js:237:5 ›
      CP350 terminal lifecycle › CP350 terminal lifecycle matrix
Total: 1 test in 1 file
```

Not "No tests found". The D3D11 config self-check also confirmed
`--use-angle=d3d11` present and both SwiftShader/ANGLE-GL flags absent.

### Phase 10 — Real D3D11 execution: BLOCKED

Run with `POOL_DISCONNECT_GRACE_MS=3000`, `NODE_ENV` unset (verified — not
production), `--workers=1 --trace on`:

```
VITE v8.2.0  ready in 4198 ms
➜  Local:   http://127.0.0.1:5173/

Error: E2E REFUSED: PostgreSQL is not reachable -
  Could not reach the maintenance database "postgres" (ECONNREFUSED).
  at globalSetup (e2e/support/testEnvironment.js:930:15)
```

Vite started and served. `globalSetup` refused before any test body ran.
"Running 1 test using 1 worker" was never printed.

**Not claimed:** no PASS, no renderer string, no measurement, no screenshot.
SwiftShader was not substituted for D3D11.

### Phase 11 — Regressions: NOT RUN

The brief gates these on CP350 actually passing. It did not.

### Phase 13 — Change audit

**CP350-C's real footprint** (files modified in the last 30 minutes,
excluding `node_modules`, `.git`, `test-results`, `playwright-report`):

```
docs/CP350-B-REPORT.md                        (report, previous checkpoint)
docs/CP350-C-REPORT.md                        (this report)
e2e/cp350-terminal-lifecycle-matrix.spec.js   (Phase 4 tightening)
```

| Category | Content |
|---|---|
| **Production changes** | **NONE.** Newest `server/` mtime 30 Sep 20:48, newest `src/` mtime 30 Sep 01:54 — both predate CP350-C. |
| **Test-only changes** | `e2e/cp350-terminal-lifecycle-matrix.spec.js` — SETTLED-shape filter tightened, TOURNAMENT_ADVANCE negative assertion added. |
| **Generated artifacts** | `test-results/`, `playwright-report/` (cleared by each Playwright invocation). |
| **Unrelated pre-existing** | 127 modified + a large untracked set from CP286–CP349. Untouched. Nothing was reset, reverted, stashed or cleaned. CP346/CP347/CP348/CP349 work is fully preserved. |

---

## Remaining blockers

1. **PostgreSQL** — the single hard blocker. Every failed criterion traces to
   it. Must be run where `localhost:5432` is live.
2. **Chromium binary** — absent here as well (`~/.cache/ms-playwright` does
   not exist), and `--use-angle=d3d11` is Windows-only regardless.
3. **`PlayingRehydrationTest` and `SettlementStatusGuardTest`** — still NOT
   RUN, for the same reason.
4. **CP349 and CP346-C** — gated on CP350.
5. **CP348** clean-install reproducibility still requires a native Windows
   `npm ci`.

## Required next action

On the Windows host, with PostgreSQL running on `localhost:5432`:

```powershell
$env:POOL_DISCONNECT_GRACE_MS="3000"
npx playwright test e2e/cp350-terminal-lifecycle-matrix.spec.js `
    --config=cp309c-d3d11-playwright.config.js --workers=1 --trace on

node scripts/run-tests.mjs --filter=PlayingRehydrationTest
node scripts/run-tests.mjs --filter=SettlementStatusGuardTest

npx playwright test e2e/cp349-terminal-client-sync.spec.js `
    --config=cp309c-d3d11-playwright.config.js --workers=1 --trace on
npx playwright test e2e/cp346c-post-terminal-reconnect.spec.js `
    --config=cp309c-d3d11-playwright.config.js --workers=1 --trace on
```

The output must show `Running 1 test using 1 worker` and a real CP350 result.
CP350-C cannot be closed until `gameOvers.length` and `settledEvents.length`
are observed from a live socket rather than inferred from source.
