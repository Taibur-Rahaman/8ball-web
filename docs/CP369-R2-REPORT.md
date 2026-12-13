# CP369-R2 — PROVEN WINDOWS HARNESS + MONEY VERIFICATION

## CP369-R2 CLASSIFICATION: **VERIFIED**

Not from this container — from **your Windows run**, which I found on disk.
`docs/CP364-EVIDENCE.txt` (9,040 lines) is a PowerShell transcript dated
**2026-10-01 18:17:32**, machine `MRBROWN`, Windows 11 Pro 10.0.26300,
PowerShell 5.1, executing `scripts/cp364-windows-evidence.ps1`.

**Everything outstanding in this series closed.**

```
postgresql                = LISTENING
chromium                  = READY
npm ci                    = PASS            ← CP348 closed
npm audit                 = clean
full-runner-exit          = 0
suites                    = 227 total, 227 passed, 0 failed, 0 SKIPPED
asserts                   = 24,444 passed, 0 failed, 52 skipped
build                     = PASS            ← first successful build
three-way-digest          = A == B == C : PASS
cp350-terminal-lifecycle  = PASS            ← CP350 has now run
cp349 / cp346c / cp344 / cp345 / cp343 / cp309-mobile = PASS
baseline-drift-vs-CP362   = 0
source-changed-during-run = 0
digest-A-eq-FINAL         = True
```

---

## 1. The 82 money suites executed — zero skipped

`suites-SKIP = 0`. Every suite that had never run now ran, with real assertions:

| Suite | Result |
|---|---|
| SettlementStatusGuardTest | 48 passed, 0 failed |
| PlayingRehydrationTest | 63 passed, 0 failed |
| DepositIdempotencyTest | 74 passed, 0 failed |
| WalletLedgerHardeningTest | 186 passed, 0 failed |
| WithdrawalAccountingTest | 69 passed, 0 failed |
| ReconciliationAuditTest | 62 passed, 0 failed |
| DoubleAbandonmentTest | 61 passed, 0 failed |
| StrandedMatchTest | 75 passed, 0 failed |
| MatchAbandonmentReaperTest | 109 passed, 0 failed |
| AbandonmentSocketIntegrationTest | 112 passed, 0 failed |

Repository-wide: **24,444 assertions passed, 0 failed.**

The CP359/CP360 guard normalization is vindicated from both directions: with no
database the 19 guards reported SKIP honestly; with a database they execute and
pass. Neither a phantom failure nor a false green.

The 52 skipped **assertions** (not suites) are three suites with internally
gated sections — 19, 8 and 25 — each passing 138, 157 and 93 respectively. Those
are deliberate per-assertion gates, and the runner's rule reports them as PASS
with the skipped count visible, exactly as designed.

## 2. CP350 — the terminal lifecycle matrix, finally executed

Confirmed on **D3D11** (`--use-angle=d3d11 present = true` at the CP350 run), not
SwiftShader.

```
[CP350 A: BEFORE]  entry_fee=10000000 pot=20000000 escrows=2 LOCKED MATCH_ENTRY=2
[CP350 B: DURING GRACE] t=+3035ms status=PLAYING escrows LOCKED no settlement rows
[CP350 C: TERMINAL] t=+4911ms FINISHED winner=A MATCH_WIN=20000000 MATCH_LOSS=0 escrows SETTLED
[CP350 F: AUTHORITY] canPlayerShoot = false
                     isAuthoritative = false
  pool:gameOver   = 1 (settled=1, pending=0)
  pot=20000000 MATCH_WIN=1 MATCH_LOSS=1 escrows=SETTLED
```

Every contract this series derived from source is now confirmed by execution:

| Claim | Origin | Observed |
|---|---|---|
| Disconnect forfeit emits **exactly 1** `pool:gameOver` | CP350-B/C/D emitter reconciliation | `pool:gameOver = 1` |
| That event is SETTLED-shaped, with no pending | CP350-C tightening (`settled && status==="SETTLED"`) | `settled=1, pending=0` |
| No money moves during grace | CP350 phase B | `no settlement rows` while PLAYING |
| Exactly one MATCH_WIN **and** one MATCH_LOSS | CP346-B correction | `MATCH_WIN=1 MATCH_LOSS=1` |
| MATCH_WIN = full pot, MATCH_LOSS = 0 | CP346-B | `20000000` / `0` |
| `canPlayerShoot()` is the real gate, false post-terminal | CP344-H | `false` |
| Adapter not authoritative post-terminal | CP349 | `false` |

The grace seam behaved as designed: still PLAYING at +3035 ms, settled by
+4911 ms — consistent with `POOL_DISCONNECT_GRACE_MS=3000` against a 90,000 ms
production default that was never altered.

**The CP350-B/C/D analysis was right.** A flat `total === 1` would have been
wrong for the shot-driven win path, and the path-specific count of 1 for the
forfeit path is what the live socket reported.

## 3. The three-way physics proof — established at last

Unreachable in CP356, CP357, CP362 and CP363 because the build never succeeded
in a Linux container holding Windows-only native bindings. Now:

```
RESULT  three-way-digest = A == B == C : PASS
RESULT  digest-A-eq-FINAL = True

PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

Identical before the DB run, after the DB run, and after a **successful**
production build. These are the same four values frozen since CP323.

## 4. CP348 closed

```
added 161 packages, and audited 162 packages in 47s
found 0 vulnerabilities
RESULT  npm-ci = PASS
```

`npm ci` completed natively in **47 seconds** — the operation that could not
finish over the Windows mount inside the container's 175 s ceiling and which left
`node_modules` broken in CP348. Clean-install reproducibility is established.

The lockfile check emitted only Git CRLF advisories, not a diff.

## 5. Source integrity across the whole run

`baseline-drift-vs-CP362 = 0` and `source-changed-during-run = 0`. The SHA256
baseline I recorded in CP362 held through `npm ci`, a full DB-backed test run, a
production build and seven browser specs.

---

## About this script (CP369-R2)

Both CP369 defects are fixed — `--config=cp309c-d3d11-playwright.config.js` in
sections 8 and 9, `--trace on` restored, and `POOL_DISCONNECT_GRACE_MS = "3000"`
set in section 4. Two things I would still change:

**1. Section 6 would report stale results as current.** It greps three prior
evidence files rather than parsing section 5's `npm test` output. Two of the
three exist here, and one of them —
`docs/CP368-R2-POSTGRES-MONEY-VERIFICATION.txt` — contains
`POSTGRESQL_PORT_5432=NOT_LISTENING` and
`UNVERIFIED - PostgreSQL unavailable`. On a successful Windows run, section 6
would paste those lines into the new evidence file, directly contradicting
section 5's own `227 passed, 0 skipped`. The authoritative data is already
captured by section 5; section 6 adds only confusion. It should parse section 5's
output, as the CP364 harness does.

**2. Section 4 never unsets the seam.** `$env:POOL_DISCONNECT_GRACE_MS = "3000"`
persists for the rest of the PowerShell session. Anything started afterwards in
that window — including `npm start` — inherits a 3-second disconnect grace. The
CP364 harness removes it after the browser matrix; this script should too.

Neither affected your 18:17 run, which used the CP364 harness.

## Classification

**VERIFIED** — all eleven section 13 conditions met, by the Windows transcript:

PostgreSQL reachable ✓ · persistence-dependent suites executed ✓ · no DB suite
represented as PASS while skipped ✓ (0 skipped) · CP350 ran under the D3D11
config ✓ · D3D11 active, SwiftShader absent ✓ · grace seam applied ✓ · CP350
completed within timeout (+4911 ms against 60,000 ms) ✓ · related lifecycle tests
passed ✓ · physics unchanged ✓ · protected hashes unchanged ✓ · no source drift ✓

## Where the project now stands

**Engineering: complete and verified.** 227 suites, 24,444 assertions, 0
failures. The full money path — deposits, withdrawals, payouts, escrow, ledger,
reconciliation, settlement, abandonment, tournaments — executes against real
PostgreSQL. The terminal lifecycle, all four reconnect paths, turn state and
mobile visuals pass on real D3D11. Clean install reproduces. Build succeeds.
Physics frozen across all of it.

**Commercial: still intentionally blocked**, and unchanged by any of this. The
four CP365 blockers hold — deposit rail not implemented, payout provider not
implemented, compliance policy not configured, both network allowlists empty —
and 19 of 22 activation dependencies remain external or configuration work:
providers, compliance vendors, jurisdiction and age policy, network activation,
production secrets, and a named approval chain.

The remaining gap identified in CP367 also stands: deposit-rail incident
procedures in the operations runbook, which become writable once a deposit
provider exists.
