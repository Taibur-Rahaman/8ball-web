# CP392 — DB-BACKED MONEY-INGRESS VERIFICATION

## CP392: **BLOCKED**

Section 1 — the runner-integrity fix — is **done and verified**. Sections 2–21
cannot be executed in this environment at all, so the CP391 verification gap
they exist to close remains open.

This is BLOCKED rather than PARTIAL on purpose. PARTIAL would mean I ran the
DB-backed money suites and some skipped. I could not run **any** of them, and
I could not attempt the build.

```
process.platform : linux        (CP392 §2 requires win32)
PowerShell       : NOT PRESENT
PostgreSQL :5432 : CLOSED (ECONNREFUSED)
psql client      : NOT INSTALLED
node_modules     : Windows-provisioned (lightningcss-win32-x64-msvc only)
```

`npm ci` here would be actively harmful — it would replace the host's Windows
`node_modules` with Linux binaries, which is the exact thing §2 forbids.

Evidence: `docs/CP392-RUNNER-INTEGRITY-20261002-191316.txt` (131 lines).
Harness for the Windows host: `scripts/cp392-windows-verification.ps1`.

---

## Required final report

```
CP392: BLOCKED

Runner:       node scripts/run-tests.mjs  (FIXED - see §1 below)
Suites:       118 classified before the ~175s tool ceiling; NOT a full run
Assertions:   not totalled - the run did not complete
Passed:       58 suites
Failed:       0 suites
Skipped:      60 suites  <- the CP391 gap, still open

WebhookSignatureTest:             NOT RUN in the full run; 104 passed, 0 failed standalone
PaymentEventStateMachineTest:     SKIPPED - no assertions ran (exit 0)   [was falsely PASS]
RecoveryFailurePathLivenessTest:  SKIPPED - no assertions ran (exit 0)   [was falsely PASS]

Duplicate IPN:                    NOT RUN - needs PostgreSQL (the unique index IS the check)
Terminal replay:                  NOT RUN - needs PostgreSQL
Provider isolation:               PASS (runtime, no DB needed) - R8, R9, R9b
Envelope validation:              PASS (runtime refusal codes) - R10 UNSUPPORTED_CURRENCY, R10b INVALID_AMOUNT
Precision:                        PASS (runtime) - R19/R19b/R19c, 10.1234567 refused
Network activation fail-closed:   PASS (runtime) - R14/R14b, allowlist still []
Timeout duplicate safety:         PASS (runtime) - H4/H4b, exactly one attempt

Build:                            NOT ATTEMPTED - would require npm ci on Linux
npm audit:                        found 0 vulnerabilities

Physics TEXT:     bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6  MATCH
Physics CONST:    bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591  MATCH
Physics SIM:      71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194  MATCH
Physics COLLIDER: af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb  MATCH

server/payments entries:      32  (0 rail-named)
NOWPayments provider location: server/providers/nowpayments/  (7 files)
signature.js unchanged:        YES - 3810DADD...F77EE8D5
server.js changed:             NO  - 6F41DEF6...73CD11AA, CP391 did not touch it

S1 exact hash:
  old (CP391 baseline)  D324A6F95ED26E9ED73B7D059BE2B1AFFCB8240121F8C699E7CDBF3844EC5FBD
  new (CP391 re-based)  7F1F028F9D7CDB3EBA2EDA679AA4FC6B292C3475DBC3E008F0AA7944D9F9215E
  actual now            7F1F028F9D7CDB3EBA2EDA679AA4FC6B292C3475DBC3E008F0AA7944D9F9215E
S1 runtime execution:   NOT RUN - the suite self-skips without PostgreSQL

Remaining blockers:  Windows host + running PostgreSQL. Nothing else.
```

---

## §1 — the runner fix, which is the part that got done

**The defect, exactly.** In `scripts/run-tests.mjs`:

```js
} else if (code === 0) {
    status = STATUS.PASS;        // unconditional
}
```

Exit 2 was already handled correctly (`ran ? PASS : SKIP`). Exit 0 was not. A
suite whose skip path simply *returns* — rather than calling `process.exit(2)` —
lands in that branch, prints no summary so `ran === false`, and was reported:

```
PASS  RecoveryFailurePathLivenessTest.js    exit 0
```

with not one assertion executed — including the frozen whole-file route hash
CP391 re-baselined.

**The fix.** The decision is now an exported pure function, gated on execution
*before* the exit code:

```js
export function classifySuiteStatus({ code, timedOut, ran, failed }) {
    if (timedOut || failed > 0) return STATUS.FAIL;
    if (!ran)                   return STATUS.SKIP;   // new
    if (code === 0 || code === 2) return STATUS.PASS;
    return STATUS.FAIL;
}
```

No exit code can turn zero assertions into a pass. §1's four required cases all
hold, asserted in `TestRunnerParserTest` C1–C8. **No assertion was modified to
prevent or produce a skip** — this is reporting only.

The display changed too: `exit 0` became
`skipped - no assertions ran (exit 0)`, and the end-of-run list now reads
`N suite(s) RAN NO ASSERTIONS - these are NOT passing` rather than asserting a
cause it cannot know.

**Proved against itself,** as §1 asks. `TestRunnerParserTest` D1–D5 write two
fixture suites to disk, run them through the **real runner** via `--filter`, and
read back its printed classification. The skipping fixture exits 0 with no
summary — the exact false-green shape:

```
D1  the real runner reports the passing fixture as PASS
D2  THE FIX, END TO END: the exit-0 self-skipping fixture is SKIP, not PASS
D3  and it says WHY rather than printing a bare exit code
D4  the skip is listed as explicitly NOT passing
D5  the fixtures were cleaned up
```

`TestRunnerParserTest`: **35 passed, 0 failed.**

**Effect on the real tree: exactly two suites moved, both of them the known
false-greens.** Full-tree status diff, CP391 run vs CP392 run:

```
PaymentEventStateMachineTest.js      PASS -> SKIP
RecoveryFailurePathLivenessTest.js   PASS -> SKIP
(no other suite changed status; 0 FAIL in both runs)
```

**File changed: `scripts/run-tests.mjs`** — the only production-side change in
CP392.

### One existing guard tripped, and I rewrote rather than deleted it

`TestRunnerParserTest` **P4** asserted two *source patterns* —
`/status = ran ? STATUS.PASS : STATUS.SKIP/` and
`/if (timedOut || failedCount > 0)/` — under the heading "EXECUTION SEMANTICS
UNCHANGED … CP224 was allowed to fix parsing, not execution". My refactor moved
that code, so P4 failed.

P4 had to be a regex because the decision was unreachable. Now that it is an
exported function, P4 asserts the same claim **behaviourally**, which is what it
was always reaching for:

```
P4   PASS/SKIP still turns on whether assertions RAN, and a nonzero
     failed count is still judged ahead of the exit code
P4b  and the fail-first guard is still WRITTEN that way
P4c  the NOTHING-RAN guard is present, and the old unconditional
     pass-on-exit-0 is gone
```

Worth saying plainly: **P4's old regex could not have caught this bug**, because
the bug lived in the one branch the regex did not quote. The claim is unchanged
and strictly stronger.

I also checked for hidden pins: 21 suites reference `run-tests.mjs`, but only
`TestRunnerParserTest` asserts on its source. No other guard was affected.

## What the fix means for CP391's conclusions

CP391 reported S1 as statically simulated and flagged the false-green as a
caveat. That caveat is now enforced by the runner rather than relying on a
reader noticing it. Concretely: **the two suites CP391 had to caveat now report
SKIP**, so a future run cannot show green where nothing executed.

It also means the honest CP391/CP392 picture is slightly worse than CP391's
runner output suggested, and that is the point of fixing it.

## What is already runtime-proven, without a database

Not everything in §6–§15 needs PostgreSQL. These executed over real HTTP against
the real route and pass today (`MoneyIngressProviderDispatchTest`, 46 passed, 0
failed, 3 skipped):

- **§10 provider isolation** — `R8` NOWPayments payload cannot fall through to
  the legacy verifier, `R9` legacy cannot be judged by the NOWPayments verifier,
  `R9b` both headers → `PROVIDER_AMBIGUOUS`, `R6`/`R7` unknown and missing → 401.
- **§11 envelope validation** — proven by provider-neutral refusal codes only
  the shared validator emits: `R10` → 400 `UNSUPPORTED_CURRENCY`, `R10b` → 400
  `INVALID_AMOUNT`.
- **§12 precision** — `10.000000` and `10.123456` convert exactly;
  `10.1234567` is **refused**, and `R19b` asserts neither `10123456`
  (truncated) nor `10123457` (rounded) appears anywhere.
- **§13 fail-closed** — allowlist still `[]`, unmapped network records
  `UNRESOLVED`, and no wallet/ledger module is even importable from the path.
- **§14/§15 API client and timeout** — mocked HTTP: key in `x-api-key` and
  nowhere else, non-2xx handling, timeout → `INDETERMINATE` with **exactly one**
  attempt (`H4b`).

**The three that genuinely cannot be faked without a database** are the ones
CP392 exists for: `R1b` and `R3b` (the event row is actually written) and
**`R13`** (duplicate IPN idempotency — the unique index *is* the check, so there
is nothing to test without it). All three report SKIP, never PASS.

## To close this

Run on the Windows host, from `D:\Projects\8ball-web`:

```
powershell -ExecutionPolicy Bypass -File .\scripts\cp392-windows-verification.ps1
```

It writes `docs\CP392-EVIDENCE.txt` and `docs\CP392-RUNNER.txt`, and performs
§2–§21: `npm ci` from the lockfile (the correct fix for the lightningcss error —
no binaries copied, no versions pinned), platform/arch/version checks,
PostgreSQL reachability, credential **presence only**, a `DB_NAME` check against
`pool_platform`, the full runner with classification read from its own output,
the previously-skipped suites individually, **S1's own output line** (§5 forbids
calculating the hash by hand), the §6–§15 claim extraction, build, audit, physics
digests, the 7 protected hashes with the CP383 zero-file guard, and the provider
tree.

It follows the CP364 harness discipline that worked: `Continue` rather than
`Stop`, so one early failure cannot destroy the later evidence, and every layer
recorded as PASS / FAIL / SKIPPED / NOT RUN exactly as observed.

One carried warning: **do not interrupt `npm ci`.** An interrupted run is what
broke `node_modules` in CP348.

CP392 turns PASS only when §22's conditions hold on that host — above all, no
critical money suite in the RAN NO ASSERTIONS list, and S1 actually executed.
