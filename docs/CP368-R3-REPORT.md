# CP368-R3 — AUDIT SAFETY FIX

## CP368-R3: **PASS** (script-safety checkpoint)

Both defects I raised against CP368 are fixed and **verified against this
repository** rather than accepted on the policy statement. No tests executed, no
production module imported, no database contacted, no source changed.

Evidence: `docs/CP368-R3-AUDIT-SAFETY-FIX.txt` (57 lines).

```
PRODUCTION_MODULES_EXCLUDED              54
ALL_TEST_FILES                          259
PLAYWRIGHT_OR_E2E_CANDIDATES             31
MONEY_TEST_CANDIDATES                    52
Support modules still matched             0 of 3
Deposit reconciliation write statements    0  (was reported as 1)
Physics digests                     unchanged
Protected hashes          all 6 = CP362 baseline
```

---

## 1. Production module exclusion — 54 modules

| Root | Excluded |
|---|---|
| `server/services` | 11 |
| `server/wallet` | 5 |
| `server/reconciliation` | 15 |
| `server/routes` | 10 |
| `server/net` | 5 |
| `server/config` | 8 |
| **Total** | **54** |

This is broader than the 41 CP368 would have executed, because it covers all six
production roots rather than only name-matching files. `MatchSettlementService`,
`WalletService`, `EscrowService`, `WithdrawalService`, `PayoutRecoveryWorker`,
`DepositReconciliation`, `LedgerReconciliation`, `config/database.js` and the
route modules are all excluded.

## 2. The anchored SQL detector — validated with a control, not just a zero

This is the part worth dwelling on. The anchored pattern

```
^\s*(UPDATE|INSERT\s+INTO|DELETE\s+FROM)\b
```

returns **0** on `DepositReconciliation.js`, which is the expected answer. But a
detector that returns 0 on *everything* would produce the same result and look
like a pass. So I control-tested it against modules that definitely do write:

| File | Anchored writes | Expected |
|---|---|---|
| `server/reconciliation/DepositReconciliation.js` | **0** | 0 — SELECT-only by design |
| `server/services/MatchSettlementService.js` | **7** | non-zero — it settles money |
| `server/wallet/EscrowService.js` | **13** | non-zero — it locks and releases funds |

The detector discriminates. That is the evidence that matters; the 0 alone is not.

For comparison, CP368's unanchored pattern on the same file:

| Pattern | Result |
|---|---|
| `UPDATE \|INSERT \|DELETE ` (CP368) | **1** — false positive, line 16, inside the comment denying writes |
| anchored (CP368-R3) | **0** — correct |

Also measured: `^\s*SELECT\b` gives **10** against an unanchored `SELECT` count of
11, so one SELECT appears inline rather than at line start. Both figures are
consistent with a read-only module; neither changes the conclusion.

## 3. Support module exclusion — all 3 clear

```
SUPPORT_EXCLUDED  MockPayoutProvider
SUPPORT_EXCLUDED  RecordingPayoutSinks
SUPPORT_EXCLUDED  moneyKeys
```

None appears in the 259-file test inventory.

## 4. Runner coverage — the 259 / 227 gap, documented

`scripts/run-tests.mjs` discovers from nine `TEST_DIRS`
(`server/tests`, `src/game3d/tests`, `src/game3d/network/tests`,
`src/game3d/ui/tests`, `src/network/tests`, `src/match/tests`,
`src/game3d/table/tests`, `src/ranking/tests`, `src/tournament/tests`) and
excludes `databaseTest.js` via `NOT_SUITES` (`:82`).

**`e2e/` is not a TEST_DIR.** So the 31 Playwright `.spec.js` files in the
inventory are discovered by section 2 but **never executed by `npm test`** —
259 discovered, 227 run, difference 31 + 1. Section 5's note now says this
explicitly, which closes the gap I flagged in CP368-R2: an inventory count is not
a coverage claim.

## 5. One remaining PowerShell footgun

Section 3 does:

```powershell
$matches = $allTests | Where-Object { $_.BaseName -eq $name }
foreach ($m in $matches) { … }
```

`$matches` is a PowerShell **automatic variable**, populated by every `-match`
operation. Assigning to it is legal but it is also being written by the
`-match` calls in sections 2 and 4, so the value can be clobbered between
assignment and use. It happens to work here because the `foreach` follows
immediately, but it is fragile — `$found` or `$hits` would be safer. Not a
safety issue; flagging it because it is the kind of thing that silently produces
an empty loop later.

## 6. Safety assertions — all hold

| Assertion | Status |
|---|---|
| No production module executed directly | **holds** — 54 excluded, 0 matched |
| No support module executed directly | **holds** — 3 of 3 excluded |
| No database credentials in evidence | **holds** — variable names only |
| No production source modified | **holds** |
| No physics source modified | **holds** |
| No commercial activation | **holds** |
| No skipped DB test represented as passed | **holds** — classified from runner output |

## 7. Integrity

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

All six protected files hash-identical to the CP362 baseline.

---

## Status

**CP368-R3: PASS** — the audit tooling is now safe to run on the Windows host.

**PostgreSQL money verification: still UNVERIFIED.** No database has been
contacted by this checkpoint, by design. The 35 persistence-dependent money
suites remain unexecuted.

### What the Windows run will now do correctly

- Execute only genuine test files, through `node scripts/run-tests.mjs`.
- Never construct a `pg.Pool` bound to `DB_NAME=pool_platform` outside the
  scratch-database harness.
- Report `DepositReconciliation.js` as having 0 write statements, which is true,
  instead of 1, which was a comment.
- Not mistake the 31 Playwright specs for suites `npm test` runs.

### Unchanged

Four CP365 commercial blockers hold. 19 of 22 activation dependencies are
external or configuration. The reconciliation and operator-review controls are
built and coherent but unverified against a database. **CP350 has still never
run.**
