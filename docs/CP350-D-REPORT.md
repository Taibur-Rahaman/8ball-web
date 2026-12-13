# CP350-D — OFFLINE TERMINAL-LIFECYCLE STATIC HARDENING

## CP350-D RESULT

```
STATIC CP350 VALIDATION : PASS
DATABASE-DEPENDENT E2E  : NOT RUN (PostgreSQL still unreachable)
CP350 ITSELF            : NOT PASS - real D3D11 browser execution has not completed
PHYSICS DIGESTS         : UNCHANGED (all four)
PRODUCTION SERVER FILES : UNMODIFIED
```

---

## Script deviations (all forced, all reported)

The script is PowerShell but embeds `node - <<'NODE'` bash heredocs, and its
Node snippets use `require()` against an ESM repository. Four items could not
run as written. Each was executed by an equivalent that produces the same
evidence:

| # | As written | Problem | What was run instead |
|---|---|---|---|
| 1 | `node - <<'NODE'` | bash heredoc; PowerShell has no `<<` | same script bodies via `node -e` |
| 2 | `require('./e2e/support/testEnvironment.js')` | repo is ESM — `require()` of an ES module throws | `await import(...)`, same export probe |
| 3 | `node scripts/physics-digest.mjs --scope text` | **`--scope` is not a supported flag.** The script accepts `--files` only; it silently ignores `--scope` and prints all four digests every time. The four `$before[...]` captures would have been four identical strings. | ran the digest once, captured all four, `diff`'d before/after |
| 4 | `node $t` on 12 paths under `server/tests/` | **4 of the 12 are not there**, and two exit 0 while skipping | located each file, ran all 12 through `node scripts/run-tests.mjs --filter=` |

On item 4 — the script's `if ($LASTEXITCODE -ne 0) { throw }` guard would have
**passed** `SettlementStatusGuardTest`, `PlayingRehydrationTest` and
`AbandonmentSocketIntegrationTest`, because a suite that self-skips for want of
a database exits 0. They are recorded below as NOT RUN.

---

## [1/9] Repository and PostgreSQL status

```
git rev-parse --show-toplevel  →  D:\Projects\8ball-web
node -v                        →  v22.23.2
npm  -v                        →  10.9.8
```

**No local PostgreSQL listener detected** on port 5432 (ECONNREFUSED).
Unchanged from CP350-C, and unchanged in cause: nothing is installed here, it
cannot be installed (uid 1001, `no_new_privs`), and the host's PostgreSQL is
not routable (no default route; the SOCKS egress proxy refuses CONNECT to
`localhost:5432` with `rep=2`).

## [2/9] CP350 syntax and the actual fixture exports

`node --check e2e/cp350-terminal-lifecycle-matrix.spec.js` → **OK**

All eight helpers this brief probes are **undefined**:

```
seedTestUsers: undefined              getMatchState:  undefined
createAuthenticatedContext: undefined getWalletState: undefined
createMatch: undefined                getLedgerRows:  undefined
waitForMatch: undefined               getEscrowRows:  undefined
```

What `testEnvironment.js` actually exports — 19 account fixtures, plus
`default` (globalSetup) and `globalTeardown`, and **no** helper functions:

```
CP309_PAIRS, CP309_STAKE, CP311_PAIRS, CP3134_PAIR, CP342_PAIR, CP343_PAIR,
CP344_PAIR, CP345_PAIR, CP346C_PAIR, CP346_PAIR, CP349_PAIR, CP350_PAIR,
FUNDED_USER, MATCH_USER_A, MATCH_USER_B, SHOT_USER_A, SHOT_USER_B,
SYNC_USER_A, SYNC_USER_B, TEST_USER, default, globalTeardown
```

This is now the **third distinct assumed helper API** to come back empty
(nine names in CP350-B, the same nine in CP350-C, these eight here). CP350
uses the real pattern — `CP350_PAIR` + `scratchPool()` + `gameplayHelpers.js`
— identical to CP349 and CP346-C.

## [3/9] Terminal emitter audit — one correction to the CP350-C reading

Five `emit` sites, classified by scope and payload shape:

| # | Site | Scope | Shape |
|---|------|-------|-------|
| 1 | `:815` | room (both sockets) | `settled:true`, `status:"TOURNAMENT_ADVANCE"` |
| 2 | `:841` | room | `settled:true`, `status:"SETTLED"` |
| 3 | `:907` | room | `settled:false`, `settlementPending:true`, no status |
| 4 | `:1655` | room | `settled:true`, status **computed** (see below) |
| 5 | `:1834` | **single socket** | `settled:true`, `status:"SETTLED"` |

Plus the bare pre-announce at `:2925`, confirmed this checkpoint to sit inside
`if (result.gameOver)` in the shot-result handler and to carry only
`{ matchId, winnerId }` — shot-path only, absent from the forfeit path.

**Correction.** A first pass over `:1655` reported "no status field". That was
wrong — a literal-only regex missed a ternary. The real payload is:

```js
status: outcome.status === "TOURNAMENT_ADVANCE"
    ? "TOURNAMENT_ADVANCE"
    : "SETTLED",
```

So `:1655` *is* SETTLED-shaped on the 1v1 route, and the CP350-C filter
classifies it correctly. Recording the error rather than quietly fixing it,
since a wrong emitter table would have been carried forward.

**Can `:1655` double-emit on the CP350 path?** No — two independent reasons,
both verified in source:

1. The durable sweep selects `WHERE m.status = 'PLAYING'`
   (`server/services/MatchAbandonmentService.js:518`). The live grace timer
   settles through `settlePaidMatch` first, which sets the row FINISHED, so
   the sweep matches nothing and `onMatchSettled` never fires.
2. `PLAYING_ABANDONMENT_SWEEP_INTERVAL_MS = 30_000` and
   `PLAYING_RECONCILIATION_BOOT_GRACE_MS = 120_000`. Under the 3 000 ms QA
   grace override the sweep will not have run at all.

The `:1655` comment states the same design directly: it exists for the case
where *"after a restart the surviving player was paid and never told."*

**Therefore the expected raw count on the disconnect-forfeit path remains 1**,
and the normal shot-driven win remains 2 — corroborated by the source comment
at `:835`: *"Second pool:gameOver, same event name on purpose."*

## [4/9] CP350 SETTLED-shape contract

```
settled === true     : PRESENT
totalPot             : PRESENT
TOURNAMENT_ADVANCE   : PRESENT
1v1                  : PRESENT
MATCH_WIN            : PRESENT
MATCH_LOSS           : PRESENT
```

All three hard `throw` conditions satisfied. The contract asserted is:

```js
const settledEvents = gameOvers.filter(
    (e) => e.settled === true && e.status === "SETTLED");
```

— both fields, because `:815` also sends `settled: true` with a zero pot.

## [5/9] CP350-relevant static suites

| Suite | Location | Result | Asserts |
|---|---|---|---|
| GameOverSettlementTest | `src/game3d/network/tests/` | PASS | 73 |
| AbandonmentSocketIntegrationTest | `server/tests/` | **NOT RUN** | 0 — no database |
| MatchSettlementServiceTest | — | **NOT IN REPO** | n/a |
| MatchAbandonmentServiceTest | `server/tests/` | PASS | 86 |
| PoolLifecycleTest | `server/tests/` | PASS | 43 |
| DisconnectGraceOverrideTest | `server/tests/` | PASS | 65 |
| SettlementStatusGuardTest | `server/tests/` | **NOT RUN** | 0 — no database |
| PlayingRehydrationTest | `server/tests/` | **NOT RUN** | 0 — no database |
| ClientShotDedupTest | `src/game3d/network/tests/` | PASS | 35 |
| ServerEnglishAuthorityTest | `server/tests/` | PASS | 57 |
| ShotRoutingTest | `src/game3d/network/tests/` | PASS | 24 |
| EnglishInputTest | `src/game3d/tests/` | PASS | 52 |

**Executed: 435 assertions, 0 failed. Three suites NOT RUN. One does not
exist.** The runner labels the skips itself: *"1 suite(s) skipped because no
PostgreSQL was reachable — these are NOT passing."* They are not recorded as
PASS.

`MatchSettlementServiceTest` is absent from the repository entirely — the
settlement service's coverage lives in `GameOverSettlementTest` and
`SettlementStatusGuardTest`. Reporting this rather than substituting a
lookalike.

## [6/9] Playwright registration

```
Listing tests:
  [chromium] › cp350-terminal-lifecycle-matrix.spec.js:237:5 ›
      CP350 terminal lifecycle › CP350 terminal lifecycle matrix
Total: 1 test in 1 file            exit=0
```

Registration **PASS** under `cp309c-d3d11-playwright.config.js`. Not "No tests
found". Registration is not execution.

## [7/9] & [9/9] Physics integrity

Before and after are byte-identical on all four:

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

`diff` of before/after: no output. No physics modification occurred.

## [8/9] npm audit and production drift

```
npm audit --audit-level=high   →  found 0 vulnerabilities
npm audit  (all levels)        →  found 0 vulnerabilities
```

**The engine.io high-severity advisory raised in CP347 no longer appears at
any level.** That is a state observation from this run, not a CP347 closure —
CP347's outstanding item was its unrun browser regressions, which remain unrun.

**Production drift: NONE.** No file under `server/` or `src/` has an mtime
within the CP350-C/D window. The newest are `server/server.js` (30 Sep 20:48)
and `server/tests/DisconnectGraceOverrideTest.js` (30 Sep 20:49) — both
CP346-A, predating this work.

Everything touched in the last two hours, repo-wide:

```
docs/CP350-B-REPORT.md
docs/CP350-C-REPORT.md
docs/CP350-D-REPORT.md
e2e/cp350-terminal-lifecycle-matrix.spec.js
e2e/support/testEnvironment.js
e2e/cp349-terminal-client-sync.spec.js   ← mtime only; no edit was made to it
```

The large `git status --short` output (127 modified, ~180 untracked under
`server/`) is accumulated CP286–CP349 work. None of it was reset, reverted,
stashed or cleaned.

---

## Standing conclusion

CP350-D hardens and verifies the static contract. It does not and cannot
establish the live one.

**CP350 is not PASS.** No browser executed, no match was created, no money
moved, no `pool:gameOver` was observed from a real socket. Every count in the
emitter table above is read from source, not measured.

## Remaining blockers

1. **PostgreSQL** — the single root blocker for all five NOT RUN items.
2. **Chromium + D3D11** — absent here; `--use-angle=d3d11` is Windows-only.
3. `AbandonmentSocketIntegrationTest`, `SettlementStatusGuardTest`,
   `PlayingRehydrationTest` — NOT RUN.
4. CP349 and CP346-C browser regressions — gated on CP350.
5. CP348 clean-install reproducibility — needs a native Windows `npm ci`.

## Required next action

On the Windows host with PostgreSQL live on `localhost:5432`:

```powershell
$env:POOL_DISCONNECT_GRACE_MS="3000"
npx playwright test e2e/cp350-terminal-lifecycle-matrix.spec.js `
    --config=cp309c-d3d11-playwright.config.js --workers=1 --trace on
```

The run must print `Running 1 test using 1 worker` and a real CP350 result.
Then re-run the three DB suites, then CP349 and CP346-C.
