# CP353 — SECURITY / DEPLOYMENT SCANNER INTEGRITY SWEEP

## CP353 STATIC RESULT: **PASS**

All affected scanners are repaired. **No assertion flipped** — the vacuity
risk CP352 flagged did not materialise, and the negative security assertions
are now genuinely evaluated rather than trivially true.

```
Scanners repaired          : 5  (CP352 named 4 — a fifth was found)
Assertions flipped PASS→FAIL : 0
server/tests bad-ordering remaining : 0
CP352 regression           : none — 42 passed, 0 failed, 5 skipped
npm audit --audit-level=high : 0 vulnerabilities, exit 0
Physics digests            : UNCHANGED (all four)
Production source modified : NONE
CP350                      : BLOCKED (unchanged — NOT PASS)
```

---

## 1. A fifth affected scanner

CP352 named four. A precise sweep — ordering compared by source offset, plus
confirmation that the scanner actually reads `server/server.js` — found
**five**:

| Scanner | reads `server.js` | bytes lost |
|---|---|---|
| `AuthCookieSecurityTest.js` | yes | 12,454 |
| `DeploymentConfigTest.js` | yes | 12,454 |
| `DeploymentReadinessTest.js` | yes | 12,454 |
| `PoolLifecycleTest.js` | yes | 12,454 |
| **`SecurityHardeningTest.js`** | yes | 12,454 |

`SecurityHardeningTest` was missed by CP352's cruder survey. It is a security
scanner, so it is reported prominently rather than folded in quietly. All five
were repaired — leaving it would have failed CP353's own pass condition
("no remaining `server/tests` scanner uses the proven bad ordering").

## 2. The repair

Two shapes existed. Both were repaired by reordering only; no regex altered,
no assertion touched.

**Shape A** — `AuthCookieSecurityTest`, `DeploymentConfigTest`,
`SecurityHardeningTest`:

```js
// before
const executable = (source) => source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n");

// after
const executable = (source) => source
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");
```

**Shape B** — `DeploymentReadinessTest`, `PoolLifecycleTest`: identical, with
`.replace(/\r\n/g, "\n")` retained in first position.

Each carries a comment naming `server.js:3002`, the 837-line loss, and the
caveat that a `/*` inside a string literal is still not handled.

### Why the script's step 6 could not perform these edits

Its `patterns` array matches concatenated one-line forms
(`.replace(...).split("\n").filter(...)`). The real definitions span five or
six indented lines, and shape B has `.replace(/\r\n/g, "\n")` first. Neither
pattern matches, so the script would have thrown *"No exact known scanner
pattern found"* on the first file. The guard was right to refuse; the edits
were applied by hand to the real text.

## 3. Truncation proof

`executable()` applied to `server/server.js` (207,533 bytes raw):

| ordering | bytes | `poolGames.set` |
|---|---|---|
| block-first (before) | 60,466 | false |
| line-first (after) | **72,920** | **true** |

After repair, **all five** scanners were confirmed to see 72,920 bytes with
`poolGames.set` present — verifying the edits took effect rather than merely
producing matching test counts.

## 4. Results — before and after

| Scanner | before | after | flipped |
|---|---|---|---|
| AuthCookieSecurityTest | 88 passed, 0 failed | **88 passed, 0 failed** | no |
| DeploymentConfigTest | 116 passed, 0 failed | **116 passed, 0 failed** | no |
| DeploymentReadinessTest | 82 passed, 0 failed | **82 passed, 0 failed** | no |
| PoolLifecycleTest | 43 passed, 0 failed | **43 passed, 0 failed** | no |
| SecurityHardeningTest | 108 passed, 0 failed | **108 passed, 0 failed** | no |

**437 assertions, 0 failed, 0 flips.**

This is the reassuring outcome, and it is worth stating precisely: the
assertions were **not** passing vacuously. They were passing for the right
reason all along, and now they are passing while actually able to see the
code they claim to check. The difference matters going forward — a future
regression inside `server.js:3002–3839` would previously have been invisible
to all five.

## 5. `AuthCookieSecurityTest` G9 — resolved

CP352 flagged this as the highest-risk assertion:

```js
check("G9 the socket does NOT read the refresh cookie",
    !/handshake[\s\S]{0,200}cookie/i.test(server),
    "the socket must not depend on an HttpOnly cookie");
```

The deleted region held seven socket registrations, so the concern was that
G9 passed because its subject was gone.

**It did not.** `server/server.js` contains exactly **one** occurrence of
"cookie", at line 1026, inside a `//` comment about logging:

```
// res.statusCode - never the body, cookies or Authorization - and
```

**Zero occurrences in code.** G9 is a true negative: the socket genuinely does
not read a cookie. It now passes against the full 72,920-byte source with all
seven socket handlers visible.

### The script's step 8 guard is itself wrong

```js
if (!scanner.includes("cookie")) {
  throw new Error("Corrected scanner still cannot see cookie-related source…");
}
```

This throws, and it throws on a **correctly repaired** scanner. It demands
that the comment-stripped `server.js` contain "cookie" — which can only be
true if `server.js` has cookie-handling code. It does not, and should not.
The guard would fail precisely on a properly hardened server and pass on a
weakened one. Reported rather than worked around; no code was changed to
satisfy it.

The other probed terms behave as expected:
`refresh` ✓, `socket.handshake` ✓, `auth` ✓ all visible;
`socket.request` absent from source and scanner alike.

## 6. Remaining scanners with the same ordering

**`server/tests`: 0 remaining.** The pass condition is met.

A wider sweep of `src/` and `e2e/` found **six** files with the same ordering:

```
src/game3d/tests/BundleSplitTest.js
src/game3d/ui/tests/LeaderboardViewTest.js
src/game3d/ui/tests/Main3DTournamentWiringTest.js
src/game3d/ui/tests/TournamentJoinDialogTest.js
src/game3d/ui/tests/TournamentOverlayTest.js
src/game3d/ui/tests/TournamentResultViewTest.js
```

**None of them triggers.** Each was tested against every `.js` file it
actually reads, comparing both orderings: **worst-case loss 0 bytes** for all
six. None of their targets contains a `/*` inside a line comment, so the false
opener never fires.

They are **latent, not active**, and were left untouched — CP353's scope is
`server/tests`, and changing six passing suites for a defect that does not
occur would be churn. Recorded here so the next reader knows they exist and
why they were skipped. If any of those targets later gains a glob path in a
`//` comment, they become live.

## 7. CP352 regression

`MatchActivityTimestampTest` — **42 passed, 0 failed, 5 skipped**. Unchanged
from CP352. No regression.

## 8. Database-dependent suites

Unchanged and still **NOT RUN** — PostgreSQL remains unreachable:

```
SettlementStatusGuardTest        NOT RUN
PlayingRehydrationTest           NOT RUN
DoubleAbandonmentTest            NOT RUN
MatchAbandonmentReaperTest       NOT RUN
StrandedMatchTest                NOT RUN
AbandonmentSocketIntegrationTest NOT RUN
MatchActivityTimestampTest (DB section)  5 skipped — NOT RUN
```

Exit code 0 does not convert a self-skip into PASS. None is recorded as PASS.

## 9. npm audit

`npm audit --audit-level=high` → **found 0 vulnerabilities**, exit 0.

## 10. Physics digests

Before and after byte-identical; `diff` produced no output.

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

## 11. Exact files modified

```
server/tests/AuthCookieSecurityTest.js
server/tests/DeploymentConfigTest.js
server/tests/DeploymentReadinessTest.js
server/tests/PoolLifecycleTest.js
server/tests/SecurityHardeningTest.js
```

Five test scanners, nothing else. Confirmed by mtime: `server/server.js` and
everything under `src/` are untouched in the CP353 window.

**Not modified:** `server/server.js`, settlement services, gameplay code,
network runtime code, physics.

*Note on `git diff --stat`:* `PoolLifecycleTest.js` shows ~100 changed lines
against HEAD. Ten of those are this checkpoint's reordering plus its comment;
the remainder is accumulated work from earlier checkpoints, since that file
was already in the modified set. The other four show 10–12 lines each, which
is entirely CP353.

---

## Pass conditions

| Condition | Status |
|---|---|
| All affected scanners repaired | **met** — 5 of 5, including the one CP352 missed |
| All execute against the restored source | **met** — 437 assertions, 0 failed |
| MatchActivityTimestampTest no regression | **met** — 42/42, 5 skipped |
| No remaining `server/tests` bad ordering | **met** — 0 remaining |
| Others explained | **met** — 6 latent in `src/`, proven non-triggering |
| npm audit clean | **met** |
| Physics unchanged | **met** |
| No production source modified | **met** |

## Remaining blockers

1. **PostgreSQL** — six suites NOT RUN.
2. **Chromium + D3D11** — absent; `--use-angle=d3d11` is Windows-only.
3. **Six latent scanners** in `src/` — same ordering, currently harmless.
4. **CP350 — BLOCKED.** No browser ran, no match created, no money moved, no
   `pool:gameOver` observed from a real socket.
5. CP349 and CP346-C browser regressions — gated on CP350.
6. CP348 clean-install reproducibility — needs a native Windows `npm ci`.
