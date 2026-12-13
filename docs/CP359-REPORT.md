# CP359 — NORMALIZE DB-UNAVAILABLE TEST GUARDS

## CP359 STATUS: **PARTIAL**

**16 of 19 normalized and verified.** The remaining **3 COMPLIANCE suites were
deliberately NOT touched** — normalizing them to the repository's own
convention would turn them into **PASS**, which this checkpoint explicitly
forbids. Per the rule *"If the implementation accidentally turns the 19 into
PASS, STOP and report it"*, I stopped before editing them and the conflict is
documented below for your decision.

```
Normalized          : 16 / 19   → all now SKIP (exit 2), none PASS, none FAIL
Deliberately held   : 3 COMPLIANCE suites → still FAIL, untouched
Files changed       : 16, all under server/tests/
Non-test files      : ZERO
Substantive assertions removed : ZERO
Explicit throws removed        : 16
Physics digests     : UNCHANGED
```

---

## A correction to the script before anything else

Step 1's detector is

```powershell
Select-String -Pattern "checkCreateDatabasePermission"
if ($permissionFiles.Count -ne 19) { throw }
```

That matches **90 files**, not 19 — the 65 already-correct skip-style suites
call the same helper. The script would have aborted at step 1. The correct
discriminator is the failed-assertion pattern:

```
files containing checkCreateDatabasePermission   : 90
files with check(…"scratch database permission", false …) : 19   ← the real set
```

---

## 1. The 19, and what happened to each

### Normalized — 16 suites, all now **SKIP**

| Suite | prior assertions | exit | runner verdict |
|---|---|---|---|
| DepositActivationReadinessTest | 0 | 2 | **SKIP** |
| DepositDispositionBoundaryTest | 0 | 2 | **SKIP** |
| DepositDispositionClosureTest | 0 | 2 | **SKIP** |
| DepositEventLifecycleTest | 0 | 2 | **SKIP** |
| DepositExecutionGateIntegrationTest | 0 | 2 | **SKIP** |
| DepositExhaustionOperationsTest | 0 | 2 | **SKIP** |
| DepositReconciliationTruthTest | 0 | 2 | **SKIP** |
| DepositRecoveryOperationalTest | 0 | 2 | **SKIP** |
| DuplicatePathPoolSafetyTest | 0 | 2 | **SKIP** |
| ExecutionIntegrationReadinessTest | 0 | 2 | **SKIP** |
| FinancialEvidenceBoundaryTest | 0 | 2 | **SKIP** |
| IngestionIdempotencyBoundaryTest | 0 | 2 | **SKIP** |
| ProviderDomainEvidenceTest | 0 | 2 | **SKIP** |
| WebhookAuthenticityBoundaryTest | 0 | 2 | **SKIP** |
| WebhookConnectionLifecycleTest | 0 | 2 | **SKIP** |
| WebhookReplayDeliverySafetyTest | 0 | 2 | **SKIP** |

All sixteen print `skipped - no database`, which the runner reports under
*"these are NOT passing"*.

### Held back — 3 suites, still **FAIL**

```
FAIL  CommercialComplianceMonitoringTest.js       392 passed, 1 failed
FAIL  CommercialProviderComplianceContractTest.js 432 passed, 1 failed
FAIL  ExecutionComplianceGateTest.js              288 passed, 1 failed
```

## 2. Why the three were not edited — the conflict

The split is structural, and I measured it before touching anything:

| | assertions executed **before** the guard |
|---|---|
| the 16 | **0** |
| CommercialComplianceMonitoringTest | **372** |
| CommercialProviderComplianceContractTest | **416** |
| ExecutionComplianceGateTest | **276** |

The runner's status rule is:

```js
if (timedOut || failedCount > 0)  status = FAIL;
else if (code === 2)              status = ran ? PASS : SKIP;
```

- Guard at the top, nothing ran → `ran === false` → **SKIP**. Safe. Applied.
- Guard after 372–416 assertions → `ran === true` → **PASS**.

So applying the same fix to the three yields PASS, and the runner does that
**deliberately** — its comment states that a suite which ran its assertions and
gated only one section passed, because *"calling that 'skipped' would hide 95
real passing assertions behind one gated section."* `RematchAuthorityTest` is
its cited reference and reports exactly that shape: `38 passed, 0 failed, 5
skipped` → PASS.

**The conflict is therefore between two of your instructions**, not between me
and the code:

- *"follow the same explicit NOT-RUN / exit-code-2 mechanism used by the
  reference suite"* → yields PASS for these three.
- *"If the implementation accidentally turns the 19 into PASS, STOP and report
  it."*

And the escape route is closed by a third: moving their guard to the top would
make `ran === false` and give SKIP, but that requires relocating 372–416
assertions — forbidden by *"Do NOT move their hundreds of existing
assertions."*

I stopped rather than pick one silently.

### The three options, for your decision

1. **`skip()` + PASS-with-skipped** — the repository's documented treatment for
   this exact shape (`RematchAuthorityTest`: `skip(name, reason)` increments a
   `skipped` counter, prints `SKIP name reason`, suite exits
   `failed > 0 ? 1 : (skipped > 0 ? 2 : 0)`, and prints *"NOTE: skipped
   assertions did NOT run and must not…"*). Outcome: `392 passed, 0 failed,
   1 skipped` → **PASS**. Honest and visible, but it is PASS.
2. **Leave them FAIL.** Preserves "never PASS without a database" at the cost of
   three permanent reds that abort any `$LASTEXITCODE` gate.
3. **Split each suite** — move the DB-dependent section into its own file so the
   guard sits at the top. Largest change; gives a clean SKIP plus a genuinely
   green static suite. Not a test-harness edit any more.

My read: **option 1**, because the runner already defines this case and prints
the skipped count and the NOTE, so nothing is hidden — but it is PASS, so it is
your call, not mine.

## 3. The change applied to the 16

Two guard shapes existed, differing only in line wrapping — **9** files with the
`check(...)` call on one line, **7** with it wrapped. Both were matched
**exactly**, per file, with a refusal path on any mismatch or no-op. No regex
replacement ran blind; 16 of 16 matched, 0 refused.

Before:

```js
if (!permission.ok) {
    check("P0 scratch database permission", false, permission.reason);
    throw new Error(permission.reason);
}
```

After (comment abridged here; full text is in the files):

```js
if (!permission.ok) {

    // ---- CP359: THE DOCUMENTED SKIP CONTRACT ----
    //
    // A missing database is an ENVIRONMENT fact, not a failed
    // assertion. … scripts/run-tests.mjs tests failedCount BEFORE
    // it looks at exit code 2, so the suite was reported FAIL and
    // the deliberate skip never reached the runner. The throw was
    // secondary: the failed check alone was enough.
    //
    // Convention and reference: scripts/run-tests.mjs:10-21 and
    // PlayingRehydrationTest.js:92.
    console.log("  SKIPPED - P0 scratch database permission: " +
        permission.reason);
    console.log("  These tests require a live database. They have " +
        "NOT been executed.\n");
    process.exit(2);
}
```

**The `check(…, false, …)` call had to go, not just the `throw`** — that was the
CP358 finding, and it is why removing only the throw would have fixed nothing.

## 4. Assertion counts — nothing substantive lost

| Suite | `check()` calls after | `P0` string present |
|---|---|---|
| ProviderDomainEvidenceTest | 306 | yes (2 occurrences) |
| DepositActivationReadinessTest | 260 | yes (2) |
| WebhookReplayDeliverySafetyTest | 184 | yes (2) |

The only `check()` removed from each file is the one that reported a **missing
environment** as a failed assertion. Every assertion about behaviour is intact.
No assertion was weakened.

## 5. Explicit throws removed: **16**

`throw new Error(permission.reason)` now appears **zero** times across all 16.

## 6. All 16 still call `checkCreateDatabasePermission()` — **confirmed**

## 7. All 16 still contain `P0 scratch database permission` — **confirmed**

Verified mechanically: helper present, P0 string present, `permission.reason`
present, throw count 0 — in all 16. No file reported a problem.

## 8. DB-unavailable runner result

Each suite run individually (the full runner cannot complete here — the host
caps tool calls at ~175 s). Per-suite evidence is in the table in §1: **exit 2
and SKIP for all 16**, measured, not inferred.

## 9. Suites reported NOT RUN / SKIPPED: **16 newly** (81 total)

16 newly normalized + the 65 already on the convention.

## 10. The 16 are NOT reported as PASS — **confirmed**

Every one shows `SKIP … skipped - no database`. None shows PASS. None shows
FAIL. This was the specific failure mode to watch for, and it did not occur —
because all 16 have zero assertions before the guard, so `ran === false`.

## 11. No DB-unavailable permission error remains as a failed assertion

For the 16: **confirmed**, zero.
For the 3 COMPLIANCE suites: **the failed assertion remains**, by design — they
were not edited. `1 failed` in each is still the `S0`/`T0` database probe.

## 12. Physics digests — unchanged

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

## 13–15. Boundary confirmations

| | Status |
|---|---|
| Production source changed | **NONE** |
| Physics source changed | **NONE** |
| Settlement / money implementation changed | **NONE** |

Exactly 16 files changed, all under `server/tests/`. Nothing outside it.

*Note on `git diff`:* all 16 are **untracked** (`??`) — new files from earlier
checkpoints — so `git diff -- server/tests` shows nothing for them. The script's
step 7 would print an empty diff and its step 6/13 `git diff --name-only` guard
would list nothing, passing vacuously. Verification here was done by mtime and
by reading the files from disk instead.

## 16. Syntax

`node --check` on all 16: **16 / 16 OK.**

---

## Classification: **PARTIAL**

Not PASS: 3 of 19 remain unnormalized and still FAIL.
Not BLOCKED: 16 of 19 are normalized, verified by real runner output, with no
production, physics or money change and no assertion lost.

## Required next decision

Choose among the three options in §2 for `CommercialComplianceMonitoringTest`,
`CommercialProviderComplianceContractTest` and `ExecutionComplianceGateTest`.
Until then those three will keep aborting any `if ($LASTEXITCODE -ne 0)` gate
on a machine without PostgreSQL — including CP357 step 4.

Unchanged blockers: PostgreSQL unreachable, no Chromium, **CP350 still
BLOCKED**.
