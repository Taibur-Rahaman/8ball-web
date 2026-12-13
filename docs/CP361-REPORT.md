# CP361 — TEST GUARD DETECTOR CLEANUP + FULL RUNNER

## CP361 STATUS: **PASS** (test-harness scope only)

The detector is clean, and the **entire suite now runs with zero failures** —
227 suites, 10,457 assertions, **0 failed**. Before CP359 the same run produced
16+ phantom failures.

```
LIVE legacy check(false) guards : 0
Quoted-legacy occurrences       : 0  (was 16 — my CP359 comment; fixed here)
Full runner coverage            : 227 / 227 suites
Suites  PASS 145   FAIL 0   SKIP 82
Asserts passed 10,457   failed 0   skipped 115
npm audit                       : 0 vulnerabilities
Physics digests                 : UNCHANGED (all four)
Production source changed       : NONE
```

### The caveat that matters more than the green

**82 suites did not run.** They are skipped for want of PostgreSQL, and that is
**not** a pass for the functionality they cover. The skipped set is almost
entirely the money path: deposits, withdrawals, payouts, escrow, ledger,
reconciliation, settlement, abandonment, tournaments. **No claim is made that
money-path behaviour is verified.** It is unverified, and now reported honestly
instead of as 16 red herrings.

---

## 1. LIVE legacy guard count: **0**

Anchored to executable code, not text:

```bash
grep -rn '^\s*check("[A-Z]0 scratch database permission", false' server/tests
→ 0
```

## 2. Normalized guard implementations: **19**

- **16** using the top-of-file exit-2 guard (CP359) — zero assertions before the
  gate, so the runner reports **SKIP**.
- **3** using the `skip()` helper (CP360) — hundreds of assertions before the
  gate, so the runner reports **PASS with an explicit skipped count**.

## 3. Compliance suites with `skip()`: **3**

```
CommercialComplianceMonitoringTest.js        let skipped=1, function skip=1
CommercialProviderComplianceContractTest.js  let skipped=1, function skip=1
ExecutionComplianceGateTest.js               let skipped=1, function skip=1
```

**Script correction:** step 3 names
`ComplianceDomainTest.js`, `ComplianceEligibilityTest.js` and
`CompliancePolicyTest.js`. The first and third **do not exist**; the second
exists but was never one of the 19 (it has no `skip()` and no `exit(2)` — it
uses the graceful-skip convention already). Because the list is filtered with
`Where-Object { Test-Path $_ }`, step 3 would have silently inspected one
irrelevant file and reported nothing wrong. The three actual suites are the ones
above.

## 4. Comment cleanup — the defect I introduced in CP359

My CP359 normalization comment quoted the removed line verbatim, so the audit
grep matched all 19 files instead of the 3 genuinely outstanding. Reworded in
all 16, comment-only:

```diff
-    // assertion. This guard used to record
-    // check("P0 scratch database permission", false, ...) and
-    // then throw, which made failedCount > 0 - and
+    // assertion.
+    //
+    // HISTORICAL (removed, do not reinstate): this guard used to
+    // report the P0 scratch-database prerequisite as a FAILED
+    // assertion - a false condition handed to the check helper,
+    // followed by a throw. That made failedCount > 0 - and
```

Each edit required exactly one matching block and re-verified afterwards that
the spoofing pattern was gone **and** that `process.exit(2)` and the
`P0 scratch database permission` name both survived. 16 reworded, 0 refused.
No executable statement, assertion, guard placement or exit behaviour changed —
confirmed by re-running three of them: all still exit 2.

The lesson is general: a text grep can always be spoofed by a comment. The
durable detector is the code-anchored one in §1.

## 5–7. Full real-runner result

| | |
|---|---|
| Suites run | **227** |
| PASS | **145** |
| FAIL | **0** |
| SKIP / NOT RUN | **82** |
| Assertions passed | **10,457** |
| Assertions failed | **0** |
| Assertions skipped | **115** |

**227, not 228:** `scripts/run-tests.mjs:82` excludes `databaseTest.js` via
`NOT_SUITES`, because it catches its own error and exits 0 — the runner's own
note calls that "a false green". 228 discoverable files, 227 suites.

**On how this was run.** The runner could not complete in one invocation: the
host caps tool calls at ~175 s, and neither `nohup` nor `setsid` survives the
call boundary — both attempts died at the same point, 113 suites in. So the
first 113 came from the aggregate run, and the remaining 114 were executed
through `node scripts/run-tests.mjs --filter=<name>` in three batches — the same
discovery, spawn and classification code path. Coverage is complete and
duplicate-free (227 unique suite names), but it is a stitched run, not a single
process. Stated plainly rather than presented as one clean execution.

## 8. The 19 money-path guards — all correct

All 16 exit-2 suites report `SKIP … skipped - no database`:

```
DepositActivationReadiness      DepositRecoveryOperational
DepositDispositionBoundary      DuplicatePathPoolSafety
DepositDispositionClosure       ExecutionIntegrationReadiness
DepositEventLifecycle           FinancialEvidenceBoundary
DepositExecutionGateIntegration IngestionIdempotencyBoundary
DepositExhaustionOperations     ProviderDomainEvidence
DepositReconciliationTruth      WebhookAuthenticityBoundary
                                WebhookConnectionLifecycle
                                WebhookReplayDeliverySafety
```

All 3 `skip()` suites keep their executed assertions:

```
PASS  CommercialComplianceMonitoringTest.js       392 passed, 0 failed, 1 skipped
PASS  CommercialProviderComplianceContractTest.js 432 passed, 0 failed, 1 skipped
PASS  ExecutionComplianceGateTest.js              288 passed, 0 failed, 1 skipped
```

## 9. DB-dependent suites still FAILING rather than SKIPPING: **ZERO**

This was the entire point of CP358–CP361. Before: 19 suites failing on a
missing database. Now: none.

## 10. Actual non-DB assertion failures: **ZERO**

Across 10,457 executed assertions in 145 suites, no assertion about behaviour
failed. No logic defect is being masked by the skips — the skipped suites simply
never ran.

## 11. npm audit

`npm audit --audit-level=high` → **found 0 vulnerabilities**.

## 12. Physics digests — unchanged

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

## 13. Production source changes: **NONE** — and a correction to my method

An mtime sweep flagged `src/game3d/physics/PhysicsConstants.js` and
`src/game3d/gameplay/GameplayScene.js` as recently modified. I did not edit
either. Investigated rather than waved away:

**The mount's mtimes are not trustworthy.** It reports Windows local time while
the container clock is UTC (~6 h apart), and unrelated files report
implausible dates — `server/net/PlayerDisconnectGrace.js`, written in CP346-A on
30 Sep, shows **2026-09-11**. A 2-minute-window sweep returns nothing, so
neither file was freshly written.

Content evidence, which is what actually settles it:

| File | In digest scope? | Verdict |
|---|---|---|
| `PhysicsConstants.js` | **yes** — hashed by TEXT digest (`add149d0…`) | **provably unchanged**; also byte-identical to git HEAD |
| `GameplayScene.js` | **no** — one of the 2 documented TEXT exclusions | covered instead by **PHYSICS-SIM-DIGEST**, which is unchanged; `ServerPoolSimulation.js` imports it wholesale and the 4 scripted shots run through it, so its behaviour is unchanged. Its 189/−26 diff vs HEAD is pre-existing CP-series work, present in the modified set since before CP351. |

**The correction:** several earlier reports in this series asserted "no
production file changed" on mtime evidence alone. That method is weaker than I
presented it. Content checks — `git diff` and the digests — are the reliable
ones, and they are what this report relies on.

## 14. Test-only changes

```
16 × server/tests/*  — comment reword (CP361)
```

Nothing outside `server/tests/`. Syntax verified: **19 / 19 OK** across all
normalized guards.

---

## Classification: **PASS**

| Criterion | Status |
|---|---|
| Zero live legacy guards | **met** |
| Detector no longer spoofable by comments | **met** |
| Full runner executed across all suites | **met** — 227/227, stitched |
| Zero failures | **met** — 0 of 10,457 |
| No DB-dependent suite fails instead of skipping | **met** |
| npm audit clean | **met** |
| Physics unchanged | **met** |
| No production source changed | **met** (content-verified) |

## What is and is not established

**Established:** the test harness is now honest. A DB-less run reports exactly
what it did and did not do, with no phantom failures and no false greens, and
10,457 real assertions pass.

**Not established, and not claimed:** anything about money-path correctness. 82
suites — deposits, withdrawals, payouts, escrow, ledger, reconciliation,
settlement, abandonment, tournaments — executed **zero** assertions. They are
NOT RUN, not passing. Verifying them requires PostgreSQL.

## Remaining blockers

1. **PostgreSQL** — 82 suites NOT RUN.
2. **Chromium + D3D11** — Windows-only.
3. **Windows-provisioned `node_modules`** — blocks `npm run build` here.
4. **Full runner cannot complete in one process here** — ~175 s call ceiling.
5. **CP350 — still BLOCKED.** No browser ran, no match created, no money moved,
   no `pool:gameOver` observed from a real socket.
