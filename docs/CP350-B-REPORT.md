# CP350-B — TERMINAL LIFECYCLE CONTRACT RECONCILIATION

## CP350-B STATUS: BLOCKED

CP350 did not execute. The Playwright run was refused during `globalSetup`
because PostgreSQL is not reachable in this environment. Per the brief's
explicit instruction — *"Do not declare PASS if CP350 itself did not execute"*
— no PASS is claimed for any browser-dependent phase.

Everything that could be completed without a browser or a database was
completed, and is reported below with its actual result.

---

### 1. Root contract discovered

`pool:gameOver` is **not** a single-emitter event. There are **five**
emit sites in `server/server.js`, plus one bare pre-announce on the
shot-driven path. The count of `pool:gameOver` events a client observes is
therefore **path-dependent**, and any assertion of the form
`total pool:gameOver === 1` is wrong for at least one legitimate path.

| # | Site | Payload shape | Reached by |
|---|------|---------------|------------|
| 0 | `server.js:2925` | bare `{ matchId, winnerId }` | shot-driven win, emitted **first** |
| 1 | `server.js:815` | settled, `TOURNAMENT_ADVANCE` | tournament settlement |
| 2 | `server.js:841` | settled, `SETTLED` success | every successful `settlePaidMatch` |
| 3 | `server.js:907` | `{ settled: false, settlementPending: true }` | `settlePaidMatch` catch path |
| 4 | `server.js:1655` | `MatchAbandonmentService.onMatchSettled` | abandonment callback |
| 5 | `server.js:1834` | `reportTerminalOutcome(socket, matchId)` | **single socket only**, called solely from the `pool:syncState` handler at `:3270` |

**The reconciliation:**

- **Normal gameplay win → 2 events.** The bare pre-announce at `:2925` fires
  first (no settlement fields), then the settled event at `:841`.
- **Disconnect-grace forfeit → 1 event.** `PlayerDisconnectGrace._fire()`
  (`:411`) calls `settlePaidMatch` with **no preceding shot result**, so the
  `:2925` pre-announce never runs. Only the settled event at `:841` is emitted.
- **Post-terminal reconnect → +1 event on that socket only**, via
  `reportTerminalOutcome` at `:1834`, and only when the reconnecting client
  issues `pool:syncState`.

**The invariant that actually holds on every settled path** is not the total
count. It is:

```
exactly one SETTLED-shaped pool:gameOver per match per socket
```

That is what CP350 asserts as universal. The total count is asserted
separately, per path, with the reason attached to the failure message.

### 2. Exact `pool:gameOver` lifecycle for the path CP350 exercises

CP350 exercises the **disconnect-forfeit** path (Player B disconnects,
`POOL_DISCONNECT_GRACE_MS` expires, A wins by forfeit). Expected on A's socket:

```
settledEvents.length === 1     // universal invariant
gameOvers.length    === 1      // path-specific: no :2925 pre-announce
pendingEvents.length === 0     // settlement must not be deferred
```

The failure message on the count assertion states explicitly that the bare
pre-announce at `server.js:2925` belongs to the shot-driven win path and is
absent here by construction — so a future maintainer who sees `2` knows to
check whether a shot actually occurred rather than to relax the assertion.

`rules.gameOver` is **recorded, not asserted.** CP349's findings established
that the client rules flag does not necessarily follow the server terminal
event, and CP350 does not invent a contract that source does not establish.

### 3. Authority predicates used

No helper was assumed to exist. Every predicate is a real, callable gate
located by inspection:

- `GameplayScene.canPlayerShoot()` — `src/game3d/gameplay/GameplayScene.js:2201`
- `PoolNetworkAdapter.isAuthoritative()` / `.canShoot()`

`TurnController3D.canAim()` was **not** used: it reports local phase only
(`state === AIMING || POWERING`) and has zero references to
`currentPlayerId` / `isMyTurn` / `localPlayerId`. This is the same mistake
corrected in CP344-H and it is not repeated here.

**No shot is attempted by CP350.** The terminal state is reached by
disconnect + grace expiry, not by sinking the 8.

### 4. Helper availability — Phase 1 finding

The brief warned against assuming nine helpers exist. **None of them exist.**

`seedPair`, `openAuthenticatedPair`, `waitForPaidMatch`, `readMatch`,
`readWallets`, `readTransactions`, `readEscrows`, `disconnectContext`,
`reconnectContext` — all absent.

`e2e/support/testEnvironment.js` exports **account fixtures and
`globalTeardown` only**. All CP350 fixtures and money/state readers are
written inline in the spec against the real schema.

### 5. Files changed

| File | Status |
|------|--------|
| `e2e/cp350-terminal-lifecycle-matrix.spec.js` | **NEW** |
| `e2e/support/testEnvironment.js` | modified — added `CP350_PAIR` + matching `seedUsers` inserts |

### 6. Production files changed: **NO**

No file under `server/` or `src/` was modified by CP350-B.
`server/server.js` last changed 30 Sep 20:48 (CP346-A grace seam).
No physics, renderer, money, networking, matchmaking, settlement, escrow or
wallet code was touched.

### 7. Static regression results

All via `node scripts/run-tests.mjs --filter=` (the repository's declared
runner; bare `npx jest` is **not** used).

| Suite | Assertions | Failed |
|---|---|---|
| AuthoritativeRulesTest | 134 | 0 |
| ClientShotDedupTest | 35 | 0 |
| PostAcceptRecoveryTest | 71 | 0 |
| MatchBoundaryFreshnessTest | 31 | 0 |
| MatchAbandonmentServiceTest | 86 | 0 |
| PoolLifecycleTest | 43 | 0 |
| GameOverSettlementTest | 73 | 0 |
| MatchResultViewTest | 110 | 0 |
| ReconnectTest | 52 | 0 |
| PlayerDisconnectGraceTest | 69 | 0 |
| ShotRoutingTest | 24 | 0 |
| PlayAuthorityTest | 181 passed / 11 skipped | 0 |

### 8. Suites that did NOT run — reported, not hidden

| Suite | Assertions | Reason |
|---|---|---|
| `PlayingRehydrationTest` | **0** | self-skipped: *"SKIPPED - Could not reach the maintenance database"* |
| `SettlementStatusGuardTest` | **0** | self-skipped: *"These tests require a live database. They have NOT been executed."* |

These are **NOT RUN**, not PASS. Both suites exist and are correct; they
guard themselves against a missing database and returned zero assertions.
They must be re-run on the Windows host where PostgreSQL is available.

### 9. Playwright registration: **PASS**

- `node --check e2e/cp350-terminal-lifecycle-matrix.spec.js` — OK
- `npx playwright test --list` reports:
  `cp350-terminal-lifecycle-matrix.spec.js:237:5 › CP350 terminal lifecycle › CP350 terminal lifecycle matrix`

The test is registered and discoverable. Registration is not execution.

### 10. Browser result: **BLOCKED**

```
VITE v8.2.0  ready in 9239 ms
Error: E2E REFUSED: PostgreSQL is not reachable -
  Could not reach the maintenance database "postgres" (ECONNREFUSED).
```

Vite started; `globalSetup` refused before any test body ran. This
environment has no PostgreSQL (cannot be installed: uid 1001 with
`no_new_privs` blocks privilege escalation) and no Chromium binary.

**Not claimed:** no PASS, no measurement, no screenshot, no renderer string.
SwiftShader was not substituted for D3D11.

### 11. CP349 and CP346-C regressions: **NOT RUN**

Both are browser E2E and were blocked by the same refusal. Their status is
unchanged from their own checkpoints; CP350-B adds no evidence for either.

### 12. Physics digests — before and after

| Digest | Before | After | Result |
|---|---|---|---|
| PHYSICS-TEXT | `bd782f9d…a184c6` | `bd782f9d…a184c6` | unchanged |
| PHYSICS-CONST | `bcc6b451…c0c1d591` | `bcc6b451…c0c1d591` | unchanged |
| PHYSICS-SIM | `71b6370a…a765194` | `71b6370a…a765194` | unchanged |
| COLLIDER | `af922cda…3c300d3fb` | `af922cda…3c300d3fb` | unchanged |

Full values:

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

### 13. Assertions: none weakened, none removed

No assertion in any existing suite was relaxed, deleted, or skipped to obtain
green output. No arbitrary sleeps or waits were added. No `git reset`,
`checkout`, `restore`, `clean`, or stash was run. No accumulated checkpoint
files were deleted.

### 14. Money / production safety

- No `/test-settle`, `/test-refund`, or any development money endpoint used.
- No manual database mutation, no private settlement method invoked.
- No production endpoint added for a test.
- No production grace configuration shortened. The QA seam used is
  `POOL_DISCONNECT_GRACE_MS` (CP346-A), which logs a loud warning and leaves
  the 90 000 ms production default intact when unset.
- `NODE_ENV` was not `production`.

### 15. `git status --short`

127 modified files and a large untracked set, essentially all pre-existing
from earlier checkpoints in this session and unrelated to CP350. The CP350
delta is exactly:

```
 M e2e/support/testEnvironment.js
?? e2e/cp350-terminal-lifecycle-matrix.spec.js
```

File timestamps confirm it: `cp350-terminal-lifecycle-matrix.spec.js`
01 Oct 00:58, `testEnvironment.js` 01 Oct 00:56; `server/server.js`
30 Sep 20:48, `GameplayScene.js` 30 Sep 01:54, `main3d.js` 29 Sep 01:35.

### 16. Remaining risk

1. **The count contract is unverified against a live server.** The five-emitter
   reconciliation is derived from source. It is a strong reading, but CP350
   exists precisely to confirm it empirically, and it has not yet run.
2. **`reportTerminalOutcome` (`:1834`) is a per-socket emitter.** If the
   reconnect block in section H triggers a `pool:syncState`, A's socket will
   see an additional `pool:gameOver`. The spec scopes its counts to the
   pre-reconnect window for this reason, but that scoping is itself untested.
3. **Settlement-pending (`:907`) is a real path.** If `settlePaidMatch` throws,
   clients receive `{ settled: false, settlementPending: true }` and the
   `pendingEvents.length === 0` assertion will fail loudly — correctly. That
   failure would indicate a settlement defect, not a test defect.
4. **Two DB-backed suites remain unexecuted** (section 8).
5. **CP348 clean-install reproducibility still requires a native Windows run.**
   `npm ci` cannot complete over the container's Windows mount inside the
   tool-call time limit.

### 17. Required next action

Run on the Windows host (Intel Arc A380, D3D11) with PostgreSQL available:

```
POOL_DISCONNECT_GRACE_MS=3000 npx playwright test e2e/cp350-terminal-lifecycle-matrix.spec.js
node scripts/run-tests.mjs --filter=PlayingRehydrationTest
node scripts/run-tests.mjs --filter=SettlementStatusGuardTest
```

Then re-run the CP349 and CP346-C regressions. CP350-B cannot be closed
until `gameOvers.length` and `settledEvents.length` are observed from a real
socket rather than inferred from source.
