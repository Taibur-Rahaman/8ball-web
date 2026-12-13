# CP360 — COMPLIANCE DB-GUARD COMPLETION

## CP360 STATUS: **PASS**

All three COMPLIANCE suites now use the repository's existing `skip()`
mechanism. Pre-gate assertions still execute, the gated assertion is explicitly
reported SKIPPED, and no suite produces a false PASS or FAIL.

```
Normalized          : 3 / 3
Result per suite    : N passed, 0 failed, 1 skipped   (exit 2)
Runner verdict      : PASS with an explicit skipped count
Files changed       : 3, all under server/tests/
The 16 from CP359   : UNTOUCHED (verified structurally)
Production / physics / money source : NONE
Physics digests     : UNCHANGED
```

Combined with CP359: **19 / 19 DB guards normalized.**

---

## 1. The three files

```
server/tests/CommercialComplianceMonitoringTest.js        (gate tag T0)
server/tests/CommercialProviderComplianceContractTest.js  (gate tag S0)
server/tests/ExecutionComplianceGateTest.js               (gate tag S0)
```

**Script correction:** step 1 filters `server/tests` by the name pattern
`Compliance`, which matches **four** files — it also picks up
`ComplianceEligibilityTest.js`, which was never one of the 19 and uses the
graceful skip convention already. `if ($complianceFiles.Count -ne 3) { throw }`
would have aborted at step 1. The three were selected by the behavioural
discriminator instead: `check("…scratch database permission", false,
permission.reason)` still live in the file.

## 2. Exact edits — four per file, all exact-match verified

Each edit asserted **exactly one** occurrence of its target before writing;
any count other than 1 would have refused the file. All three matched; none
refused.

**(a) Counter + helper** — `let failed = 0;` gained a sibling counter and the
`skip()` function, copied in shape from `RematchAuthorityTest.js:71`:

```js
let failed = 0;
let skipped = 0;

// ---- CP360: THE REPOSITORY SKIP MECHANISM ----
// … Why this suite needs skip() rather than the exit-2 guard used by
// the 16 top-of-file suites: this one executes hundreds of real
// assertions BEFORE the database gate. The runner reports exit 2
// as SKIP only when NO assertion ran (status = ran ? PASS : SKIP),
// so a bare exit here would discard those results. …
function skip(name, reason) {
    skipped += 1;
    console.log(`  SKIP  ${name}  ${reason}`);
}
```

`console.log` is used rather than `RematchAuthorityTest`'s `real.log` indirection,
because these three files log through `console.log` directly in their own
`check()`. Same mechanism, matched to local style.

**(b) The gate** — the failed assertion became a skipped one:

```js
-    check("T0 scratch database permission", false, permission.reason);
+    skip("T0 scratch database permission", permission.reason);
```

The `if (!permission.ok) { … } else { … }` structure is **unchanged**. The gate
was **not** moved. The `else` branch that creates the scratch database and runs
the DB-dependent section is untouched.

**(c) Summary line** — now reports the skipped count and the standing NOTE:

```js
console.log(
    `\n  ${passed} passed, ${failed} failed` +
    (skipped ? `, ${skipped} skipped` : "") + "\n"
);

if (skipped > 0) {
    console.log(
        "  NOTE: skipped assertions did NOT run and must not " +
        "be reported as passing.\n"
    );
}
```

**(d) Exit code** — adopts the documented three-way convention:

```js
-process.exit(failed === 0 ? 0 : 1);
+process.exit(failed > 0 ? 1 : (skipped > 0 ? 2 : 0));
```

## 3. Before / after assertion accounting

The cleanest proof is the suites' own executed totals, not a static grep:

| Suite | before | after |
|---|---|---|
| CommercialComplianceMonitoringTest | 392 passed, **1 failed** | 392 passed, **0 failed, 1 skipped** |
| CommercialProviderComplianceContractTest | 432 passed, **1 failed** | 432 passed, **0 failed, 1 skipped** |
| ExecutionComplianceGateTest | 288 passed, **1 failed** | 288 passed, **0 failed, 1 skipped** |

**The passed count is identical in every case.** Exactly one assertion moved
from `check(…, false)` to `skip(…)` — the database prerequisite, and nothing
else. 1,112 passing assertions preserved across the three.

Static counts for completeness (`check()` totals include the helper definition
and comment text, which is why they are not a clean −1):

| Suite | `check()` | `skip()` | `checkCreateDatabasePermission` | `permission.reason` |
|---|---|---|---|---|
| CommercialComplianceMonitoring | 388 | 3 | 2 | 1 |
| CommercialProviderComplianceContract | 435 | 3 | 2 | 1 |
| ExecutionComplianceGate | 293 | 3 | 2 | 1 |

## 4. All substantive assertion bodies remain — confirmed

No assertion body was edited, reordered, or deleted. The identical passed counts
in §3 are the evidence: had any real assertion been lost, the count would have
dropped.

## 5. No assertion was moved — confirmed

No assertion changed position. The only structural insertion is the counter and
`skip()` helper beside the existing counters at the top of each file.

## 6. No DB gate was moved to the top — confirmed

Each gate remains where it was (`:2261`, `:2649`, `:2024`), inside its original
`if/else`. This is precisely why `skip()` was the right tool: moving the gate
was forbidden, and a bare `process.exit(2)` at that position would have been
reported **PASS** while discarding the executed assertions, because the runner
reads `status = ran ? PASS : SKIP`.

## 7. Direct result per suite, DB unavailable

```
CommercialComplianceMonitoringTest.js
  SKIP  T0 scratch database permission  Could not reach the maintenance
                                        database "postgres" (ECONNREFUSED).
  392 passed, 0 failed, 1 skipped
  NOTE: skipped assertions did NOT run and must not be reported as passing.
  exit=2

CommercialProviderComplianceContractTest.js
  SKIP  S0 scratch database permission  …(ECONNREFUSED).
  432 passed, 0 failed, 1 skipped   + NOTE   exit=2

ExecutionComplianceGateTest.js
  SKIP  S0 scratch database permission  …(ECONNREFUSED).
  288 passed, 0 failed, 1 skipped   + NOTE   exit=2
```

## 8–10. Skipped / passed / failed counts

| Suite | passed | failed | skipped |
|---|---|---|---|
| CommercialComplianceMonitoringTest | 392 | **0** | **1** |
| CommercialProviderComplianceContractTest | 432 | **0** | **1** |
| ExecutionComplianceGateTest | 288 | **0** | **1** |

## 11. Runner result

```
PASS  CommercialComplianceMonitoringTest.js       392 passed, 0 failed, 1 skipped
PASS  CommercialProviderComplianceContractTest.js 432 passed, 0 failed, 1 skipped
PASS  ExecutionComplianceGateTest.js              288 passed, 0 failed, 1 skipped
```

PASS **with the skipped count printed**, which step 12 names as acceptable and
expected for partially-executed suites. This is not a false green:

- the skipped assertion is visible on its own `SKIP` line,
- the suite itself prints *"skipped assertions did NOT run and must not be
  reported as passing"*,
- the runner's summary line carries `1 skipped`,
- and the DB permission failure is gone — it is no longer counted as a failure.

*(The full runner could not be run end-to-end: the host caps tool calls at
~175 s and a detached process does not survive the call boundary. Each suite
was therefore run individually through `node scripts/run-tests.mjs --filter=`,
which is the same code path the aggregate run uses.)*

## 12. The 16 CP359 suites were untouched — confirmed

Files modified in the CP360 window (6-minute window, excluding CP359's):

```
server/tests/CommercialComplianceMonitoringTest.js
server/tests/CommercialProviderComplianceContractTest.js
server/tests/ExecutionComplianceGateTest.js
```

Three files, nothing else. Structurally verified as well: **16 / 16** still
carry the CP359 guard comment, still have `process.exit(2)`, and have **no**
`skip()` function added.

## 13. Only `server/tests` changed — confirmed

No file outside `server/tests/` (and this report) was modified.

## 14. Physics digests — unchanged

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

## 15. Unexpected behaviour — one item, introduced by me in CP359

**My CP359 comment broke the audit grep.** The normalization comment I added to
the 16 suites quotes the old line verbatim:

```
// check("P0 scratch database permission", false, ...) and
```

That text matches the discriminator `scratch database permission", false`, so
the grep used in CP358/CP359 to find unnormalized suites now returns **all 19**
instead of the 3 that were actually outstanding. The suites themselves are
correct — all 16 run, exit 2 and report SKIP, verified — but the detector is
poisoned, and a future audit would mis-identify them as still broken.

I did **not** fix it: CP360's rules say *"DO NOT touch the 16
already-normalized suites."* The fix is a comment reword in 16 files, no
behaviour change. I'd suggest doing it in its own checkpoint, and using the
live-code discriminator below instead of a plain grep, since comments will
always be able to spoof a text search:

```bash
# matches only a LIVE failing guard, not a comment
grep -rn '^\s*check("[A-Z]0 scratch database permission", false' server/tests
```

Two smaller notes, both already covered above: step 1's `Compliance` name
filter matches 4 files and would have aborted; and all three files are
**untracked** in git, so the script's `git diff`-based checks (steps 6, 7, 13)
see nothing for them — verification here used mtime, SHA-equivalent content
comparison and direct execution instead.

---

## Classification: **PASS**

| Criterion | Status |
|---|---|
| All three use the existing `skip()` semantics | **met** — shape taken from `RematchAuthorityTest.js:71`, no new API |
| Pre-gate assertions still execute | **met** — 392 / 432 / 288, identical to before |
| Gated assertion explicitly skipped | **met** — `SKIP` line + `1 skipped` + NOTE |
| No false PASS or FAIL | **met** — 0 failed, skip visible and labelled NOT passing |
| No production / physics / money source changed | **met** |

## Where this leaves the suite

19 of 19 DB guards now follow one convention. On a machine without PostgreSQL
the runner no longer reports phantom failures, so `$LASTEXITCODE` gates — CP357
step 4 included — will behave. The money paths are still **untested** here, now
reported honestly as skipped rather than as 19 reds.

Unchanged blockers: PostgreSQL unreachable, no Chromium, Windows-provisioned
`node_modules`, **CP350 still BLOCKED**.
