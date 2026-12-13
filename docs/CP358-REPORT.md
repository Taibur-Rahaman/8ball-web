# CP358 — DATABASE GUARD CONTRACT AUDIT

## AUDIT COMPLETE — **NORMALIZATION CANDIDATE**

Audit only. **Nothing was edited** — no file under `server/tests/` has a
modified mtime, no production code, physics or money logic was touched, and no
normalization patch was written.

The headline: this is **not** a mixed contract requiring separate decisions.
The repository has **one documented convention**, `scripts/run-tests.mjs`
states it explicitly, and **19 suites violate it** — none of which documents a
reason to.

---

## 1. Number of hard-fail DB suites: **19** (CP357 undercounted at 16)

CP357 reported 16. The real figure is **19**. The partial full-runner stopped
alphabetically at `StrandedMatchTest`, so three `Webhook*` suites were never
reached:

```
WebhookAuthenticityBoundaryTest     NOT REACHED in CP357's window
WebhookConnectionLifecycleTest      NOT REACHED
WebhookReplayDeliverySafetyTest     NOT REACHED
```

Correcting my own prior number rather than carrying it forward.

## 2. All 19 hard-fail suites

```
CommercialComplianceMonitoringTest        DepositRecoveryOperationalTest
CommercialProviderComplianceContractTest  DuplicatePathPoolSafetyTest
DepositActivationReadinessTest            ExecutionComplianceGateTest
DepositDispositionBoundaryTest            ExecutionIntegrationReadinessTest
DepositDispositionClosureTest             FinancialEvidenceBoundaryTest
DepositEventLifecycleTest                 IngestionIdempotencyBoundaryTest
DepositExecutionGateIntegrationTest       ProviderDomainEvidenceTest
DepositExhaustionOperationsTest           WebhookAuthenticityBoundaryTest
DepositReconciliationTruthTest            WebhookConnectionLifecycleTest
                                          WebhookReplayDeliverySafetyTest
```

## 3. Number of skip-style DB suites: **65**

Using `console.log("  SKIPPED - ${permission.reason}")` and exiting 2.

## 4. Shared helper — **both groups use the same one**

Every suite in both groups calls the identical helper:

```js
import { checkCreateDatabasePermission } from "./support/scratchDatabase.js";
const permission = await checkCreateDatabasePermission();
if (!permission.ok) { … }
```

`server/tests/support/scratchDatabase.js` is the single shared source of the
verdict. **The helper is not the problem — the divergence is entirely in what
each suite does with `!permission.ok`.**

## 5. Exact reason the 19 "throw"

Two distinct mechanisms, and the first is the one that actually causes FAIL.

**All 19** record a failed assertion:

```js
if (!permission.ok) {
    check("P0 scratch database permission", false, permission.reason);
    throw new Error(permission.reason);          // ← 16 of the 19 also do this
}
```

**16 of 19** additionally `throw`, producing exit 1.
**3 of 19** (`CommercialComplianceMonitoringTest`,
`CommercialProviderComplianceContractTest`, `ExecutionComplianceGateTest`) only
record the failed assertion and continue into an `else` branch:

```js
if (!permission.ok) {
    check("S0 scratch database permission", false, permission.reason);
} else {
    scratch = scratchDatabaseName();
    …
}
```

**The `check(..., false, …)` call alone is sufficient to force FAIL**, because
the runner evaluates the assertion tally *before* the exit code:

```js
if (timedOut || failedCount > 0) {
    status = STATUS.FAIL;
} else if (code === 2) { … }
```

So even a suite that exited 2 correctly would still be marked FAIL once it had
recorded one failed assertion. The `throw` is secondary.

Measured exit codes:

```
ProviderDomainEvidenceTest     exit 1
ExecutionComplianceGateTest    exit 1
PlayingRehydrationTest         exit 2   ← the documented reference
```

## 6. One guard or multiple? — **one helper, three downstream treatments**

| Convention | Suites | On `!permission.ok` | Runner verdict |
|---|---|---|---|
| **A** graceful skip | 65 | log `SKIPPED`, `process.exit(2)` | **SKIP** (correct) |
| **B** failed assertion only | 3 | `check(…, false, reason)` | **FAIL** |
| **C** failed assertion + throw | 16 | `check(…, false, reason)` then `throw` | **FAIL** |

B and C are the same defect with and without an abort.

## 7. Classification of the 19

| Domain | Count | Suites |
|---|---|---|
| **DEPOSIT** | 8 | DepositActivationReadiness, DepositDispositionBoundary, DepositDispositionClosure, DepositEventLifecycle, DepositExecutionGateIntegration, DepositExhaustionOperations, DepositReconciliationTruth, DepositRecoveryOperational |
| **PROVIDER** | 4 | ProviderDomainEvidence, WebhookAuthenticityBoundary, WebhookConnectionLifecycle, WebhookReplayDeliverySafety |
| **COMPLIANCE** | 3 | CommercialComplianceMonitoring, CommercialProviderComplianceContract, ExecutionComplianceGate |
| **ESCROW/LEDGER** | 3 | ExecutionIntegrationReadiness, FinancialEvidenceBoundary, IngestionIdempotencyBoundary |
| **PAYOUT/WITHDRAWAL** | 0 | — |
| **WALLET** | 0 | — |
| **OTHER** | 1 | DuplicatePathPoolSafety |

**All 19 sit on the money path** — deposits, providers/webhooks, compliance
gating, ledger evidence. That is why the noise matters: these are the suites
whose results a reader most needs to trust.

## 8. Documented rationale for failing instead of skipping: **NONE — 0 of 19**

Every one of the 19 guard sites was inspected for a preceding comment
justifying failure over skip (`must fail`, `not a skip`, `deliberate`,
`never skip`, `fail rather than`). **Zero found.**

The single near-match, in `DuplicatePathPoolSafetyTest`, is unrelated — it
concerns deadlocked connection pools, not the database guard:

> `// deliberately parks callers inside deadlocked pools. When those`

Meanwhile the **opposite** position is documented, at length, in
`scripts/run-tests.mjs:10-21`:

> ```
> //   0  every assertion passed
> //   1  at least one assertion failed
> //   2  the suite skipped itself
> //
> // Code 2 is how the PostgreSQL-backed suites report that no
> // database was reachable (see PlayingRehydrationTest) and how
> // suites with skipped assertions report it (see
> // RematchAuthorityTest). Honouring it is the whole reason this
> // runner exists rather than `node --test`, which would read a
> // deliberate skip as a failure.
> ```

The convention is explicit, names its reference implementation, and states that
honouring it *is the reason the runner exists*. The 19 are a drift from a
documented standard, not an expression of a competing one.

## 9. How `scripts/run-tests.mjs` interprets each outcome

| Input | Interpretation |
|---|---|
| **exit 0** | `STATUS.PASS` |
| **exit 2, no assertions ran** | `STATUS.SKIP` — genuinely skipped |
| **exit 2, assertions ran** | `STATUS.PASS` — a suite that ran and merely gated *some* assertions passed; calling it skipped "would hide 95 real passing assertions behind one gated section" |
| **exit nonzero (other)** | `STATUS.FAIL` |
| **thrown error** | surfaces as exit 1 → `STATUS.FAIL` |
| **failed assertion count > 0** | `STATUS.FAIL`, **evaluated first — overrides exit 2** |
| **timeout** | `STATUS.FAIL` |

The runner also excludes `databaseTest.js` via `NOT_SUITES`, because it catches
its own error and exits 0 — which would have made it "a false green". The same
instinct that produced that exclusion is the one the 19 suites contradict.

And the runner already satisfies your standing rule: a skipped suite is
reported `SKIP` with *"these are NOT passing"*. Normalizing the 19 would not
convert anything to PASS.

## 10. Would normalizing affect production code? — **NO**

- All 19 files are under `server/tests/`. **Zero outside.**
- No production file imports any test module. Two production files *mention*
  test filenames, both in `//` comments only:
  - `server/payments/DepositActivationReadiness.js:14` — a comment citing its
    own suite
  - `server/server.js:616, 1931, 5263` — comments citing `StrandedMatchTest`
    (not one of the 19)

Normalization is test-only by construction.

## 11. Would normalizing affect money/settlement logic? — **NO**

It changes what a suite does when **no database exists**, i.e. when it runs
zero money assertions. Every assertion body, every escrow/ledger/settlement
expectation, and all production money code remain untouched. No assertion
would be weakened or removed — the `check(…, false, …)` call being removed is
not a real assertion about behaviour; it is a report that the environment is
absent, mislabelled as a behavioural failure.

**The honest counterweight:** after normalization, a DB-less run would report
these 19 as SKIP rather than FAIL, so the money paths would go from *loudly
untested* to *quietly untested*. That trade-off is real. Two things contain it:
the runner prints skipped suites with "NOT passing", and the 65 suites already
on convention A accept the same trade. The alternative — leaving 19 permanent
reds — trains readers to ignore failures, which is worse.

## 12. Physics digest — unchanged

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

## 13. Production / package changes detected: **NONE**

`package.json` unchanged. `package-lock.json` carries the pre-existing CP347
diff (`engine.io 6.6.9→6.6.11`, `@xmldom/xmldom`, `qs`). No file under
`server/` or `src/` modified in the CP358 window — `server/tests` appears only
as a directory mtime; **no file inside it changed**.

---

## Verdict

**AUDIT COMPLETE — NORMALIZATION CANDIDATE**

Not "mixed contract requiring separate decisions", and the distinction rests on
evidence rather than preference:

1. One shared helper produces the verdict — `checkCreateDatabasePermission()`.
2. One convention is documented, with a named reference implementation, and the
   runner exists to honour it.
3. 65 suites follow it; 19 do not.
4. **Zero** of the 19 documents a reason to differ.
5. The fix is test-only and cannot reach production or money logic.
6. It removes no behavioural assertion.

The shape of the change, for a future checkpoint — **not written, not applied**:
replace the `check(…, false, permission.reason)` + `throw` pair with convention
A's log-and-`exit(2)`, matching `PlayingRehydrationTest`. Nineteen files, one
edit each.

Two cautions for whoever does it:

- The `check(…, false, …)` call must go, not just the `throw`. Three suites
  have no `throw` and still fail, and the runner's `failedCount > 0` test
  precedes its exit-code test — so removing only the `throw` would fix nothing.
- The three COMPLIANCE suites run 392, 432 and 288 green assertions before
  failing on the guard. They must still execute that body when a database *is*
  present; their guard sits in an `if/else`, not at the top of the file, so the
  edit is not identical to the other sixteen.

## Side note — CP357's step 4 explained

```powershell
node scripts/run-tests.mjs
if ($LASTEXITCODE -ne 0) { throw "Real test runner failed." }
```

This aborts on any DB-less machine because of these 19 suites, and the message
blames the runner. With PostgreSQL reachable it will not trigger. Normalizing
the guards also removes this failure mode.
