# CP351 — TERMINAL STATE / SETTLEMENT HARDENING

## CP351 STATUS: **PASS (static), WITH ONE PROVEN DEFECT — STOPPED BEFORE FIXING**

The static terminal-state hardening audit passed. Separately, CP351's own
inventory surfaced a **failing suite that was not in the requested list**, and
the defect was traced to an exact root cause. Per rule 8 it has **not** been
modified; the file, line, invariant and minimal fix are reported below.

```
PostgreSQL reachable      : NO
CP350 browser execution   : DID NOT OCCUR
CP350 status              : BLOCKED (unchanged — not PASS)
Physics digests           : UNCHANGED (all four)
npm audit --audit-level=high : 0 vulnerabilities (exit 0)
Production files modified : NONE
Test files modified       : NONE
```

---

## THE DEFECT — `MatchActivityTimestampTest` (33 passed, **9 failed**, 5 skipped)

This suite was not on the CP351 list. It appeared in the `[1]` inventory under
`status = 'FINISHED'` and `status = 'CANCELLED'`, so it was run. It fails.
Reporting it rather than leaving it out.

**File:** `server/tests/MatchActivityTimestampTest.js`
**Function:** `executable()` (the source pre-processor)
**Trigger:** `server/server.js` **line 3002**

### Root cause

`executable()` strips block comments **before** filtering `//` lines:

```js
const executable = (source) => source
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")       // ← runs FIRST
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n");
```

`server/server.js:3002` is a `//` comment containing a **glob path**:

```
// ---- WHY server.js AND NOT ServerPoolSimulation ----
// server/game/* is inside PHYSICS-TEXT-DIGEST scope, which
// hashes raw file text (scripts/physics-digest.mjs:212).
```

The `/*` in `server/game/*` is not a comment opener — it is prose inside a
line comment. But the block-comment regex runs while that line is still
present, matches it as an opener, and runs non-greedily to the next `*/`, at
**line 3839**.

**837 lines of real code are deleted before any assertion runs.**

Measured:

| | bytes | `poolGames.set` | `socket.on("pool:syncState")` |
|---|---|---|---|
| raw `server.js` | 207,531 | present | present |
| after `executable()` | **60,464** | **GONE** | **GONE** |

`executable()` discards 71% of the file — 32,047 bytes of it from this single
false opener.

### Invariant broken

> `executable(source)` must remove comments and nothing else. Every executable
> statement in the input must survive into the output.

### Why all nine failures are this one cause

Each failing assertion resolves a source offset against the mangled string:

| Failing check | Mechanism |
|---|---|
| C5 × 5 (`pool:syncState`, `paidMatch:ready`, `pool:cueBallPlaced`, `pool:rematch`, `tournament:subscribe`) → "handler not found" | the registrations were inside the deleted region |
| C6a "the connection prologue was located" | `blockAt()` returns `""` — the block was truncated |
| F2 "the mirror is created at the ONE poolGames.set" → `set@-1 stamp@-1` | `-1` is "not found"; `poolGames.set` was deleted |
| F3, F10 | same mangled scope |

Verified live: `io.on("connection")` **exists** at `server.js:2070`,
`poolGames.set` has **3** occurrences, `socket.on("pool:syncState")` is at
`:3253`. The scanner cannot see them.

### This is NOT a production defect

`server/server.js` is intact. The failure is entirely in the test's
pre-processor. No production behavior is implicated, so nothing was changed.

### Proposed minimal fix (NOT APPLIED)

Filter `//` lines **before** stripping `/* */`, so the false opener is gone
before the regex runs:

```js
const executable = (source) => source
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");
```

Probed, not applied:

| | bytes | `poolGames.set` | `pool:syncState` |
|---|---|---|---|
| current | 60,464 | false | false |
| line-filter-first | **72,918** | **true** | **true** |

This is a one-line reordering in a test file. It is a genuine fix, not a
weakening — it restores the code those nine assertions are supposed to read.
It is left for an explicit checkpoint.

**Caveat, stated rather than glossed:** reordering removes *this* class of
false opener but not all of it — a `/*` inside a string or template literal on
a code line would still fool the regex. A brace/quote-aware stripper (the
`blockAt()` in the same file is already quote-aware) would be the durable
answer. That is a larger change and is not proposed here.

---

## [1] Terminal transition inventory

Hits across `server src e2e`:

| Pattern | Hits | Files |
|---|---|---|
| `status = 'FINISHED'` | 12 | 9 |
| `status='FINISHED'` | 0 | 0 |
| `status = 'CANCELLED'` | 13 | 12 |
| `status='CANCELLED'` | 0 | 0 |
| `winner_id` | 75 | 24 |
| `finished_at` | 32 | 12 |
| `settlePaidMatch` | 37 | 11 |
| `settlementPending` | 26 | 7 |
| `pool:gameOver` | 79 | 25 |
| `MATCH_WIN` | 72 | 24 |
| `MATCH_LOSS` | 57 | 20 |
| `SETTLED` | 98 | 31 |
| `TOURNAMENT_ADVANCE` | 30 | 13 |

Neither unspaced form (`status='FINISHED'`, `status='CANCELLED'`) occurs
anywhere — the codebase is consistent on spacing.

**Coverage gap surfaced by this inventory.** Three heavily terminal-weighted
suites are not in any CP350/CP351 list and are all **NOT RUN** for want of a
database: `DoubleAbandonmentTest`, `MatchAbandonmentReaperTest`,
`StrandedMatchTest`. They carry 7–8 `winner_id` / `MATCH_WIN` / `MATCH_LOSS`
references each. They should join the Windows run list.

## [2] Terminal writes in production

`server/services/MatchSettlementService.js` is the only file that writes money:

```
:100  FOR UPDATE                    (match row lock)
:182  UPDATE matches ... AND status <> 'FINISHED'
:468  FOR UPDATE
:557  FOR UPDATE
:685  UPDATE escrows
:699  INSERT INTO wallet_transactions  'MATCH_WIN'
:737  INSERT INTO wallet_transactions  'MATCH_LOSS'
:781  UPDATE matches ... AND status <> 'FINISHED'   (third guard)
```

`server/net/PlayerDisconnectGrace.js` and the two client files contain no
terminal SQL at all — they route through `settlePaidMatch`.

**Path correction:** the script names
`server/services/PlayerDisconnectGrace.js`. The file is at
`server/net/PlayerDisconnectGrace.js`. The other five paths were correct.

## [3] Exactly-once money contract

| File | `FOR UPDATE` | `MATCH_WIN` | `MATCH_LOSS` | `SETTLED` |
|---|---|---|---|---|
| `MatchSettlementService.js` | 7 | **1** | **1** | 2 |
| `MatchAbandonmentService.js` | 1 | 1 | 1 | 14 |
| `server.js` | 6 | **0** | **0** | 7 |

All three hard assertions hold. Two facts worth stating:

- **Exactly one `MATCH_WIN` literal and one `MATCH_LOSS` literal** exist in the
  settlement service — the CP346-B contract (one ledger row of each type per
  settlement), confirmed at the source rather than inferred from a run.
- **`server.js` writes no ledger rows.** Money moves only through
  `MatchSettlementService`.

Idempotency rests on three independent guards: `FOR UPDATE` row locks, the
`status <> 'FINISHED'` predicate on both `UPDATE matches` statements, and the
escrow `LOCKED` check. The source calls the third *"a THIRD"* guard explicitly.

## [4] Post-terminal reconnect contract

`rehydratePlayingMatch` (`server.js:1959`):

```sql
WHERE m.status = 'PLAYING'
AND m.started_at < $2::timestamptz
ORDER BY m.started_at DESC NULLS LAST
LIMIT 1
```

```js
if (result.rows.length === 0) {
    return null;                       // :2003-2005
}
```

**POST-TERMINAL RECONNECT GUARD: PRESENT.** A FINISHED or CANCELLED match
matches no row, so the query returns nothing and rehydration returns `null`.
A terminal match cannot be rehydrated, and no new match is created.

## [5] Post-terminal shot-authority contract

| Term | `GameplayScene.js` | `PoolNetworkAdapter.js` |
|---|---|---|
| `lastGameOver` | yes | no |
| `matchResult` | yes | no |
| `canPlayerShoot` | **yes** | no |
| `isAuthoritative` | yes | yes |
| `pool:gameOver` | yes | yes |
| `shotInProgress` | yes | yes |

The single shooting gate lives in `GameplayScene` and delegates to the
adapter's `isAuthoritative()` / `canShoot()`. The adapter has no
`canPlayerShoot` of its own — consistent with CP344-H.

## [6] CP350 SETTLED-shape contract

`node --check` OK. All five required markers present:
`settled === true`, `totalPot`, `TOURNAMENT_ADVANCE`, `MATCH_WIN`,
`MATCH_LOSS`.

The asserted shape requires **both** fields, because `:815` also sends
`settled: true` with a zero pot:

```js
const settledEvents = gameOvers.filter(
    (e) => e.settled === true && e.status === "SETTLED");
```

## Terminal emitters and path classification

| # | Site | Scope | Shape | Fires on |
|---|------|-------|-------|----------|
| 0 | `:2925` | room | bare `{matchId, winnerId}` | shot-driven win **only** (inside `if (result.gameOver)`) |
| 1 | `:815` | room | `settled:true`, `TOURNAMENT_ADVANCE` | bracket settlement |
| 2 | `:841` | room | `settled:true`, `SETTLED` | every successful `settlePaidMatch` |
| 3 | `:907` | room | `settled:false`, `settlementPending:true` | settlement **failure** branch |
| 4 | `:1655` | room | `settled:true`, status computed by ternary | durable sweep, post-restart only |
| 5 | `:1834` | **single socket** | `settled:true`, `SETTLED` | `pool:syncState` handler (`:3270`) |

**Normal shot-driven win = 2 events** (`:2925` then `:841`).
**Disconnect forfeit = 1 event** (`:841` only).
`:1655` cannot double-emit on the live path — the sweep selects
`WHERE m.status = 'PLAYING'` and the live timer sets FINISHED first, and its
30 s interval / 120 s boot grace mean it would not have run under a 3 000 ms
override.

## [7] Static suites

| Suite | Result | Asserts |
|---|---|---|
| AbandonmentSocketIntegrationTest | **NOT RUN** | 0 — no database |
| SettlementStatusGuardTest | **NOT RUN** | 0 — no database |
| PlayingRehydrationTest | **NOT RUN** | 0 — no database |
| GameOverSettlementTest | PASS | 73 |
| DisconnectGraceOverrideTest | PASS | 65 |
| MatchAbandonmentServiceTest | PASS | 86 |
| PoolLifecycleTest | PASS | 43 |
| ClientShotDedupTest | PASS | 35 |
| ShotRoutingTest | PASS | 24 |
| ServerEnglishAuthorityTest | PASS | 57 |
| EnglishInputTest | PASS | 52 |
| — | | |
| MatchActivityTimestampTest *(not requested)* | **FAIL** | 33 passed, **9 failed**, 5 skipped |
| DoubleAbandonmentTest *(not requested)* | **NOT RUN** | 0 — no database |
| MatchAbandonmentReaperTest *(not requested)* | **NOT RUN** | 0 — no database |
| StrandedMatchTest *(not requested)* | **NOT RUN** | 0 — no database |

**Executed: 435 assertions, 0 failed** across the requested list.
**Six suites NOT RUN.** One requested suite **FAILS** by way of the inventory.

### Nonexistent paths encountered

| Path as written | Reality |
|---|---|
| `server/tests/GameOverSettlementTest.js` | actually `src/game3d/network/tests/GameOverSettlementTest.js` |
| `src/game3d/network/tests/ServerEnglishAuthorityTest.js` | actually `server/tests/ServerEnglishAuthorityTest.js` |
| `server/services/PlayerDisconnectGrace.js` | actually `server/net/PlayerDisconnectGrace.js` |

All were located and run via `node scripts/run-tests.mjs --filter=`.

**A note on the script's `$LASTEXITCODE` guard:** a suite that self-skips for
want of a database exits **0**. `foreach { node $test; if ($LASTEXITCODE -ne 0)
{ throw } }` would therefore have reported `AbandonmentSocketIntegrationTest`,
`SettlementStatusGuardTest` and `PlayingRehydrationTest` as passing. They are
recorded as NOT RUN.

## [8] Playwright registration

```
[chromium] › cp350-terminal-lifecycle-matrix.spec.js:237:5 ›
    CP350 terminal lifecycle › CP350 terminal lifecycle matrix
Total: 1 test in 1 file          exit=0
```

Registration PASS. Registration is not execution.

## [9] Production source drift

**NONE.** No file under `server/` or `src/` has an mtime inside the CP351
window. Everything touched in the last two hours:

```
docs/CP350-B-REPORT.md   docs/CP350-C-REPORT.md   docs/CP350-D-REPORT.md
docs/CP351-REPORT.md
e2e/cp350-terminal-lifecycle-matrix.spec.js
e2e/support/testEnvironment.js
```

The 127 modified / 214 untracked entries in `git status --short` are
accumulated CP286–CP349 work. Nothing was reset, reverted, stashed or cleaned.

## [10]/[12] Physics integrity

Before and after byte-identical on all four; `diff` produced no output.

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

## [11] npm audit

`npm audit --audit-level=high` → **found 0 vulnerabilities**, exit 0.
All levels → 0. The CP347 engine.io advisory no longer appears; that is a
state observation, not CP347 closure (its unrun browser regressions stand).

---

## Status rules, honoured

1. CP350 is **not** called PASS.
2. CP350 remains **BLOCKED** pending the real PostgreSQL-backed D3D11 run.
3. CP351 PASS covers the static audit only.
4. All database-unavailable suites are explicitly **NOT RUN**.
5. No fake fixtures; no terminal state mutated.
6. Physics untouched.
7. No production behavior modified.
8. A concrete defect was found — **stopped before modifying it**, reported
   with file, line, invariant and minimal fix above.

## Remaining blockers

1. **PostgreSQL** — root cause of all six NOT RUN suites.
2. **Chromium + D3D11** — absent; `--use-angle=d3d11` is Windows-only.
3. **`MatchActivityTimestampTest`** — 9 failures, root-caused, fix proposed,
   awaiting an explicit checkpoint.
4. `DoubleAbandonmentTest`, `MatchAbandonmentReaperTest`, `StrandedMatchTest` —
   terminal-path coverage not previously enumerated; add to the Windows run.
5. CP349 and CP346-C browser regressions — gated on CP350.
6. CP348 clean-install reproducibility — needs a native Windows `npm ci`.
