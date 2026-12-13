# CP352 — TEST SCANNER REPAIR + TERMINAL SUITE INVENTORY

## CP352 STATIC RESULT: **PASS**

The scanner defect proven in CP351 is fixed. `MatchActivityTimestampTest` went
from **33 passed / 9 failed** to **42 passed / 0 failed**, and the nine
recovered assertions now execute against real code rather than vacuously.

A follow-on finding is reported but **not fixed**: four other scanners share
the same defect and all four read the same file. Per the strict rule ("only
the test scanner may be modified"), only `MatchActivityTimestampTest.js` was
touched.

```
CP350 status              : BLOCKED (unchanged — NOT PASS)
PostgreSQL reachable      : NO
CP350 browser execution   : DID NOT OCCUR
Physics digests           : UNCHANGED (all four)
npm audit --audit-level=high : 0 vulnerabilities, exit 0
Production files modified : NONE
Test files modified       : ONE — server/tests/MatchActivityTimestampTest.js
```

---

## 1. Exact scanner change

**File:** `server/tests/MatchActivityTimestampTest.js` (line 76)
**Change:** ordering only. Line comments are now removed **before** block
comments. No regex was altered, no assertion touched.

Before:

```js
const executable = (source) => source
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")      // ← block-strip ran first
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n");
```

After:

```js
const executable = (source) => source
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");     // ← now last
```

A comment block was added above it recording the cause, and recording what the
fix still does **not** cover (below).

### Why the script's own step 5 could not perform this edit

The script guards its edit with two exact-match checks, and both fail against
the real file — correctly refusing a blind write:

| Script expects | Actual source |
|---|---|
| `text.indexOf("function executable")` | the file uses `const executable = (source) =>` |
| `.split(/\\r?\\n/)` | the file uses `.split("\n")` |
| `.filter(line => !line.trim()...)` | the file uses `.filter((l) => !l.trim()...)` |

The guards did their job. The edit was applied by hand to match the real text,
preserving the file's 4-space indentation and `(l) =>` parameter style.

## 2. Before / after byte counts

`executable()` applied to `server/server.js` (207,533 bytes raw):

| | bytes | delta |
|---|---|---|
| before (block-first) | **60,466** | — |
| after (line-first) | **72,920** | **+12,454 bytes of real code restored** |

The single false opener at `server.js:3002` was swallowing **837 lines**
(3002 → 3839).

## 3. Before / after target visibility

| Target | before | after |
|---|---|---|
| `poolGames.set` | **false** | **true** |
| `socket.on("pool:syncState")` (regex form) | **false** | **true** |
| `io.on("connection")` block | present but **truncated** — `blockAt()` returned `""` | full block |

*Note on the script's probe:* it tests the literal string
`socket.on("pool:syncState")`, which is `false` even in the **raw** file,
because the real registration is
`socket.on("pool:syncState", async (data) => {`. The regex form
`/socket\.on\(\s*\n?\s*"pool:syncState"/` — the one the suite itself uses — is
the correct probe and is reported above.

## 4. MatchActivityTimestampTest assertion count

| | passed | failed | skipped |
|---|---|---|---|
| before | 33 | **9** | 5 |
| after | **42** | **0** | 5 |

All nine recovered. The five skipped are the suite's database-dependent
section and remain **NOT RUN**.

The nine were not "made to pass" — they were previously searching a source
with their subjects deleted. Restoring `poolGames.set` and the seven socket
registrations is what let them evaluate. Recovered:

```
C5 pool:syncState does NOT record activity
C5 paidMatch:ready does NOT record activity
C5 pool:cueBallPlaced does NOT record activity
C5 pool:rematch does NOT record activity
C5 tournament:subscribe does NOT record activity
C6a the connection prologue was located
F2 the mirror is created at the ONE poolGames.set
F3 both fields start from ONE clock reading
F10 no boot-time rehydration of the mirror
```

## 5–7. Additional terminal suites

| Suite | Path | Status |
|---|---|---|
| DoubleAbandonmentTest | `server/tests/DoubleAbandonmentTest.js` | **NOT RUN** — no database |
| MatchAbandonmentReaperTest | `server/tests/MatchAbandonmentReaperTest.js` | **NOT RUN** — no database |
| StrandedMatchTest | `server/tests/StrandedMatchTest.js` | **NOT RUN** — no database |

All three exist. None executed.

## 8. Every DB-dependent suite, explicitly classified

| Suite | Classification | Asserts |
|---|---|---|
| AbandonmentSocketIntegrationTest | **NOT RUN** | 0 |
| SettlementStatusGuardTest | **NOT RUN** | 0 |
| PlayingRehydrationTest | **NOT RUN** | 0 |
| DoubleAbandonmentTest | **NOT RUN** | 0 |
| MatchAbandonmentReaperTest | **NOT RUN** | 0 |
| StrandedMatchTest | **NOT RUN** | 0 |
| MatchActivityTimestampTest (DB section) | **NOT RUN** | 5 skipped |
| — non-DB suites — | | |
| MatchActivityTimestampTest (static) | **PASS** | 42 |
| GameOverSettlementTest | **PASS** | 73 |
| DisconnectGraceOverrideTest | **PASS** | 65 |
| MatchAbandonmentServiceTest | **PASS** | 86 |
| PoolLifecycleTest | **PASS** | 43 |
| ClientShotDedupTest | **PASS** | 35 |
| ShotRoutingTest | **PASS** | 24 |
| ServerEnglishAuthorityTest | **PASS** | 57 |
| EnglishInputTest | **PASS** | 52 |

**Executed: 477 assertions, 0 failed** (435 previously + 42 recovered).
**Six suites NOT RUN.** None recorded as PASS.

**On exit codes:** the script's `if ($LASTEXITCODE -ne 0) { throw }` pattern
would have reported all six NOT RUN suites as passing — a suite that
self-skips for want of a database exits **0**. Step 7 in particular
(`node $found` on the three terminal suites, throwing on non-zero) would have
printed nothing and moved on. Classification here comes from the runner's own
output, not the exit code.

## 9. CP350 registration

```
[chromium] › cp350-terminal-lifecycle-matrix.spec.js:237:5 ›
    CP350 terminal lifecycle › CP350 terminal lifecycle matrix
Total: 1 test in 1 file
```

**PASS.** Registration is not execution.

## 10. npm audit

`npm audit --audit-level=high` → **found 0 vulnerabilities**, exit 0.

## 11. Physics digests

Before and after byte-identical; `diff` produced no output.

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

## 12. Exact files modified

```
server/tests/MatchActivityTimestampTest.js      ← the only code change
docs/CP352-REPORT.md                            ← this report
```

`server.js`, `GameplayScene.js`, `PoolNetworkAdapter.js`, all settlement code
and all physics are **untouched**. Verified by mtime: the only file under
`server/` or `src/` modified in the CP352 window is the test scanner.

---

## NEW FINDING — the same defect in four more scanners (NOT FIXED)

`server/tests/` contains ten `executable()`-style source scanners. **Four
others** strip block comments before line comments, and **all four read
`server/server.js`** — so all four are losing the same 837 lines:

| Scanner | Reads `server.js` | Bytes lost |
|---|---|---|
| `AuthCookieSecurityTest.js` | yes | 12,454 |
| `DeploymentConfigTest.js` | yes (×3) | 12,454 |
| `DeploymentReadinessTest.js` | yes (×6) | 12,454 |
| `PoolLifecycleTest.js` | yes | 12,454 |

All four currently report PASS. That is the concern, not a reassurance: a
**negative** assertion over a truncated source passes precisely because its
subject was deleted.

The deleted region `server.js:3002–3839` contains seven socket registrations:

```
3019  socket.on("pool:testStageRack"      3402  socket.on("pool:rematch"
3136  socket.on("pool:cueBallPlaced"      3481  socket.on("tournament:subscribe"
3253  socket.on("pool:syncState"          3523  socket.on("tournament:unsubscribe"
3537  socket.on(
```

A concrete at-risk assertion — `AuthCookieSecurityTest` G9:

```js
check("G9 the socket does NOT read the refresh cookie",
    !/handshake[\s\S]{0,200}cookie/i.test(server),
    "the socket must not depend on an HttpOnly cookie");
```

This is a negative regex over the whole scanned string, and the string is
missing seven socket handlers. Its PASS is weaker than it appears. I have
**not** confirmed it is vacuous — establishing that requires re-running each
suite against a correctly stripped source and diffing the results, which is
outside CP352's scope.

Other negative assertions in the same class:
`PoolLifecycleTest` G4 *"it never ends the pool"*,
`DeploymentConfigTest` B5 / B12, `DeploymentReadinessTest` B3.

**Recommended next checkpoint:** apply the same one-line reordering to those
four, then re-run each and report any assertion that flips PASS → FAIL. A flip
is the signal that a real defect was hidden. This deliberately was **not** done
here — CP352's rule permits one scanner only, and four security/deployment
suites changing behaviour at once warrants its own checkpoint.

## Standing caveat on the fix itself

Reordering removes this class of false opener — a `/*` inside a `//` line. It
does **not** handle a `/*` inside a string or template literal on a code line,
which would fool the regex identically. `blockAt()` in the same file is
already quote-aware; the pre-pass is not. A tokenizer-grade stripper is the
durable answer and is not proposed here. This caveat is recorded in the source
comment as well, so the next reader does not mistake a narrow fix for a
general one.

## Remaining blockers

1. **PostgreSQL** — root cause of all six NOT RUN suites.
2. **Chromium + D3D11** — absent; `--use-angle=d3d11` is Windows-only.
3. **Four unfixed scanners** — same defect, same file, security and
   deployment assertions potentially vacuous.
4. **CP350** — BLOCKED. No browser ran, no match created, no money moved,
   no `pool:gameOver` observed from a real socket.
5. CP349 and CP346-C browser regressions — gated on CP350.
6. CP348 clean-install reproducibility — needs a native Windows `npm ci`.
