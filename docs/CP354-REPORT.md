# CP354 — FINAL STATIC BASELINE + TERMINAL MANIFEST

## CP354 STATIC RESULT: **PASS**

Verification-only checkpoint. **No file was modified.** Every CP352/CP353
repair holds, the terminal manifest is complete, and every database-dependent
suite is classified NOT RUN rather than PASS.

```
Files modified by CP354       : ZERO
server/tests bad-ordering     : 0 of 163 files
Repaired scanners             : 6 of 6 green, 514 assertions, 0 failed
Terminal manifest             : 10 of 10 located
Terminal PASS / FAIL / NOT RUN: 4 / 0 / 6
PostgreSQL reachable          : NO (ECONNREFUSED on 127.0.0.1:5432)
CP350 browser execution       : DID NOT OCCUR
CP350 status                  : BLOCKED — NOT PASS
npm audit --audit-level=high  : 0 vulnerabilities, exit 0
Physics digests               : UNCHANGED (all four)
```

---

## 1. The six repaired scanners

| Scanner | Result | Assertions |
|---|---|---|
| `MatchActivityTimestampTest.js` | PASS | 42 passed, 0 failed, **5 skipped** |
| `AuthCookieSecurityTest.js` | PASS | 88 passed, 0 failed |
| `DeploymentConfigTest.js` | PASS | 116 passed, 0 failed |
| `DeploymentReadinessTest.js` | PASS | 82 passed, 0 failed |
| `PoolLifecycleTest.js` | PASS | 43 passed, 0 failed |
| `SecurityHardeningTest.js` | PASS | 108 passed, 0 failed |

**479 assertions executed, 0 failed.** Counts are identical to CP352/CP353 —
no drift, no regression.

The 5 skipped in `MatchActivityTimestampTest` are its database section and
remain **NOT RUN**, not PASS.

## 2. Zero bad-ordering scanners remain in `server/tests`

```
server/tests JS files scanned : 163
bad-ordering scanners          : 0
```

Detector: block-comment strip located before the `//` filter by source offset.
Walked recursively, including `server/tests/support/`.

## 3. `AuthCookieSecurityTest` G9 — true negative confirmed

Against the **correctly** stripped `server/server.js`:

```
Executable cookie occurrences: 0
G9 TRUE-NEGATIVE: PASS
```

Zero occurrences of "cookie" in executable code. The single mention in the
raw file is at line 1026, inside a `//` comment about logging:

```
// res.statusCode - never the body, cookies or Authorization - and
```

G9 (`!/handshake[\s\S]{0,200}cookie/i.test(server)`) therefore passes because
the socket genuinely does not read a cookie — not because its subject was
deleted. The assertion is evaluated against the full 72,920-byte source with
all seven socket handlers present.

**The defective CP353 step-8 guard was not used.** It asserted the opposite —
that the stripped source *must contain* "cookie" — which fails on a correctly
hardened server. CP354's step 4 states the invariant the right way round:
executable cookie occurrences must be **zero**. That is the form used here.

## 4. Six latent `src/` scanners — re-verified, unmodified

| Scanner | worst-case loss |
|---|---|
| `src/game3d/tests/BundleSplitTest.js` | 0 bytes |
| `src/game3d/ui/tests/LeaderboardViewTest.js` | 0 bytes |
| `src/game3d/ui/tests/Main3DTournamentWiringTest.js` | 0 bytes |
| `src/game3d/ui/tests/TournamentJoinDialogTest.js` | 0 bytes |
| `src/game3d/ui/tests/TournamentOverlayTest.js` | 0 bytes |
| `src/game3d/ui/tests/TournamentResultViewTest.js` | 0 bytes |

```
src/ bad-ordering scanners: 6   ACTIVE (nonzero loss): 0
```

Each was re-tested against every `.js` file it actually reads, comparing both
orderings. **No nonzero source-loss case exists**, so all six remain
classified latent/non-active. None was modified.

They become live only if one of their target files gains a `/*` inside a line
comment — a glob path, a regex written in prose, a URL fragment.

## 5. Terminal manifest — 10 of 10 located

| Suite | Path |
|---|---|
| DoubleAbandonmentTest.js | `server/tests/DoubleAbandonmentTest.js` |
| MatchAbandonmentReaperTest.js | `server/tests/MatchAbandonmentReaperTest.js` |
| StrandedMatchTest.js | `server/tests/StrandedMatchTest.js` |
| AbandonmentSocketIntegrationTest.js | `server/tests/AbandonmentSocketIntegrationTest.js` |
| SettlementStatusGuardTest.js | `server/tests/SettlementStatusGuardTest.js` |
| PlayingRehydrationTest.js | `server/tests/PlayingRehydrationTest.js` |
| **GameOverSettlementTest.js** | **`src/game3d/network/tests/GameOverSettlementTest.js`** |
| MatchAbandonmentServiceTest.js | `server/tests/MatchAbandonmentServiceTest.js` |
| PoolLifecycleTest.js | `server/tests/PoolLifecycleTest.js` |
| DisconnectGraceOverrideTest.js | `server/tests/DisconnectGraceOverrideTest.js` |

None missing. `GameOverSettlementTest` is the one that does **not** live under
`server/tests/` — it is a client-side network suite. Repeated here because
three separate briefs have assumed the `server/tests/` path for it.

## 6. Terminal suite classification

| Suite | Classification | Assertions |
|---|---|---|
| DoubleAbandonmentTest | **NOT RUN** | 0 |
| MatchAbandonmentReaperTest | **NOT RUN** | 0 |
| StrandedMatchTest | **NOT RUN** | 0 |
| AbandonmentSocketIntegrationTest | **NOT RUN** | 0 |
| SettlementStatusGuardTest | **NOT RUN** | 0 |
| PlayingRehydrationTest | **NOT RUN** | 0 |
| GameOverSettlementTest | PASS | 73 passed, 0 failed |
| MatchAbandonmentServiceTest | PASS | 86 passed, 0 failed |
| PoolLifecycleTest | PASS | 43 passed, 0 failed |
| DisconnectGraceOverrideTest | PASS | 65 passed, 0 failed |

```
PASS: 4    FAIL: 0    NOT RUN: 6
```

**267 assertions executed, 0 failed. Six suites executed nothing.**

Classification comes from the runner's own output — `skipped - no database`
and `no PostgreSQL was reachable ... these are NOT passing` — never from the
exit code. All six exit **0** while running nothing; a bare
`if ($LASTEXITCODE -ne 0)` check reports all six as passing.

Every NOT RUN suite here is a **money** suite: double abandonment, the reaper,
stranded matches, socket abandonment integration, settlement status guarding,
and PLAYING rehydration. The settled-money contract has no executed coverage
in this environment at all.

## 7. CP350 Playwright registration

```
[chromium] › cp350-terminal-lifecycle-matrix.spec.js:237:5 ›
    CP350 terminal lifecycle › CP350 terminal lifecycle matrix
Total: 1 test in 1 file
```

**PASS.** Registration is not execution — the test is discoverable, nothing
more.

## 8. npm audit

`npm audit --audit-level=high` → **found 0 vulnerabilities**, exit 0.

## 9. Physics digests

Before and after byte-identical; `diff` produced no output.

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

## 10. Production files modified: **ZERO**

`server/server.js` and everything under `src/` are untouched — no file in
either has an mtime within the last three hours.

**CP354 modified nothing at all.** A `find` over the recent window returns the
five scanners and the CP353 report, all written by **CP353** minutes earlier;
the windows overlap. CP354 issued no write of any kind.

Working-tree totals: 132 modified, 214 untracked. The delta from CP351's 127
is exactly the five scanners CP353 repaired
(`MatchActivityTimestampTest` was already in the modified set from CP352).

## 11. PostgreSQL availability

**NOT REACHABLE** — `127.0.0.1:5432` ECONNREFUSED.

Unchanged and unrepairable here: nothing is installed, installation is blocked
(uid 1001, `no_new_privs`), and the Windows host's instance is not routable —
no default route exists, and the SOCKS egress proxy refuses CONNECT to
`localhost:5432`.

## 12. CP350 browser execution

**DID NOT OCCUR.** No browser launched, no match created, no disconnect, no
grace expiry, no settlement, no `pool:gameOver` observed from a real socket.

**CP350 remains BLOCKED.**

---

## Rules honoured

| Rule | Status |
|---|---|
| Do NOT modify production source | **honoured** — zero writes |
| Do NOT modify the six latent `src/` scanners | **honoured** — verified only |
| Do NOT alter the AuthCookieSecurityTest expectation | **honoured** |
| Do NOT use the defective CP353 step-8 cookie guard | **honoured** — correct invariant used |
| Do NOT count DB self-skips as PASS | **honoured** — 6 NOT RUN |
| Do NOT call CP350 PASS | **honoured** — BLOCKED |

## Where this leaves the baseline

The static layer is now clean and, more importantly, **honest**: the scanners
can see the code they assert about, so a future regression inside
`server.js:3002–3839` will be caught rather than silently skipped. That was
not true three checkpoints ago.

What remains untested is the part that moves money. Six money suites and the
entire CP350 lifecycle matrix have executed zero assertions here. No amount of
further static work will change that — the next real progress requires a
Windows host with PostgreSQL on `localhost:5432`.

## Remaining blockers

1. **PostgreSQL** — six money suites NOT RUN.
2. **Chromium + D3D11** — absent; `--use-angle=d3d11` is Windows-only.
3. **CP350** — BLOCKED.
4. CP349 and CP346-C browser regressions — gated on CP350.
5. CP348 clean-install reproducibility — needs a native Windows `npm ci`.
6. Six latent `src/` scanners — harmless today, fragile by construction.

## Required next action

On the Windows host with PostgreSQL live on `localhost:5432`:

```powershell
$env:POOL_DISCONNECT_GRACE_MS="3000"
npx playwright test e2e/cp350-terminal-lifecycle-matrix.spec.js `
    --config=cp309c-d3d11-playwright.config.js --workers=1 --trace on
```

Must print `Running 1 test using 1 worker` and a real CP350 result. Then the
six NOT RUN suites, then CP349 and CP346-C.
