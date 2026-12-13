# CP258 — Exhausted Deposit Disposition Closure & Recovery Boundary

**Status:** PASS — EXHAUSTED DEPOSIT CLOSURE SAFE
**Predecessor:** CP257 — PASS — DISPOSITION BOUNDARY SAFE
**Nature:** boundary verification. CP258 added **no production module,
no migration and no capability.**

---

## 1. Report

| | |
|---|---|
| **baseline** | identical to CP257's, re-measured at start and end (table below) |
| **files changed** | 1 added: `server/tests/DepositDispositionClosureTest.js`. **Zero production files.** |
| **migration count** | 33 (unchanged; CP258 added none) |
| **assertions** | **363**, 0 failed |
| **mutants designed** | **62** |
| **mutants killed** | **62** |
| **survivors** | **0** |
| **invalid mutants** | **0** |
| **unclassified crashes** | **0** |
| **full regression suites** | **209** |
| **full regression failures** | **0** |
| **npm audit** | 0 vulnerabilities (`--omit=dev`) |
| **build** | **not runnable in this sandbox** — see §6 |
| **ProductionGate** | 33 / 33 |
| **SecurityGate** | 111 / 111 |
| **physics hashes** | **byte-identical**, all four |
| **deposit rail** | `NOT_ENABLED` |
| **financial disposition** | `FINANCIAL_DISPOSITION_NOT_CONFIGURED` |
| **commerciallyMoneyRailReady** | `false` |
| **isAnyMoneyMovementEnabled()** | `false` |

### Physics

```
add149d0…  PhysicsConstants.js
08a8bf85…  TurnController3D.js
d370c7dd…  ServerPoolSimulation.js
0cff9e29…  physics+gameplay tree digest
```

---

## 2. The ten questions

| # | question | answer | how it is proved |
|---|---|---|---|
| 1 | Can an exhausted deposit become **retryable** through disposition? | **NO** | S1 — after the full lifecycle the event is `FAILED`, `attempt_count = 12`, classified `EXHAUSTED`; checked at **seven** separate stages in section G |
| 2 | Can disposition **credit** a wallet? | **NO** | S2 — zero ledger rows, balance unchanged, wallet fingerprint identical |
| 3 | Can disposition **refund** a wallet? | **NO** | S3 — ledger fingerprint identical; `REFUND` refused with ground `NO_AUTHORIZED_REFUND_MECHANISM_EXISTS` |
| 4 | Can disposition **submit a payout**? | **NO** | S4 — withdrawals fingerprint identical; `SUPPORTED_PAYOUT_NETWORKS` empty |
| 5 | Can disposition **alter escrow**? | **NO** | S5 — escrows fingerprint identical; `EscrowService` is not in the import closure |
| 6 | Can disposition **bypass compliance**? | **NO** | S6 — a forged decision is refused by the WeakSet brand; no disposition module names `evaluateExecution` or `executionPermitted` |
| 7 | Can disposition **grant financial authority**? | **NO** | S7 — `GRANTABLE` holds one capability; `WITHDRAWAL_REVIEW_OPERATOR` is refused `AUTHORITY_NOT_GRANTABLE`; zero such rows exist |
| 8 | Can one finding **affect another**? | **NO** | S8, I8, L1–L8 — resolving one leaves the other `OPEN`, across all five subjects |
| 9 | Can authority revocation **race** into a successful transition? | **NO** | K-C, S9 — the outcome is always consistent with the audit; no `RESOLVED` row lacks a `RESOLVE` audit row |
| 10 | Is financial disposition **still undefined**? | **YES** — `FINANCIAL_DISPOSITION_NOT_CONFIGURED` | H1–H8, S10 — absent from code, configuration, migrations and approved decision records, proved separately |

---

## 3. Phase 2 — the financial side-effect census

The census walks the **transitive import closure** of the disposition
entry points over executable source, then traces every hit. The
closure is **thirteen modules**, pinned exactly so a new import must
be a deliberate edit:

Absent from it: `WalletService`, `EscrowService`,
`PaymentCreditProcessor`, `WithdrawalService`, `payoutProvider`,
`ExecutionComplianceGate`.

**Result: 28 operations, 28 UNREACHABLE, 0 directly or indirectly
reachable.**

Five text matches were traced rather than counted as findings — the
brief's "do not treat a text match as a vulnerability" rule:

| match | what it actually is |
|---|---|
| `CREDITED` in `DepositReconciliation` | the identifier `DEPOSIT_CREDITED_WITHOUT_LEDGER` and a `WHERE e.status = 'CREDITED'` **read**; zero writes to `payment_events` |
| `CONSUMED` | identifier plus a `WHERE i.status = 'CONSUMED'` **read** |
| `SUBMITTING` / `SUBMITTED` / `PAID` | `PAYOUT_EVENT` **vocabulary constants**, reached only because the store imports four pure helpers |

`PaymentEventRecovery` is in the closure for **one constant**
(`PAYMENT_EVENT_MAX_ATTEMPTS`) and nothing else — asserted by parsing
the import's named bindings, not by reading the file.

---

## 4. Findings

### Three real properties, measured and recorded

**The append-only audit trigger works.** While trying to reset a
scratch database in Phase 0, `DELETE FROM reconciliation_review_audit`
was refused: *"reconciliation_review_audit is append-only: DELETE is
refused"*. Phase 7 evidence, obtained by accident and kept.

**`user_authorities` has no expiry, by design.** The brief asks for
"expired authority cannot act". The honest answer is that this
authority has **no expiry column** — CP188 built it with no cache and
no token, so revocation takes effect at the next check. Faking an
expiry test would assert against a column that does not exist. The
contrast makes the absence deliberate: CP238's *production*
authorities carry `expires_at`, `environment`, `direction` and
`network`, because they authorize activating a money rail. This one
authorizes closing a report. Section P proves revocation is immediate
instead, and that no cache exists to have gone stale.

**Uniqueness is per-key, not per-event — and that is correct.** The
live index is `UNIQUE (discrepancy_key) WHERE status <> 'RESOLVED'`.
Three successive oracles were wrong before the right one was found:

1. "no duplicates anywhere" — failed on this suite's *own* raw-SQL
   fixtures in sections L and M, which use arbitrary keys on purpose
   to exercise the CHECK constraints.
2. "no duplicates among store-created findings" — failed because a
   `RESOLVED` row leaves the partial index, so re-detection opens a
   fresh one. That is **CP256's recurrence rule working**: a resolved
   finding must never suppress a new event.
3. The true invariant: **at most one UNRESOLVED row per event**, which
   is exactly what the backlog count rests on.

The limit is recorded rather than hidden (N5c3): a row written by raw
SQL with a non-derived key is not deduplicated — a property of direct
database access, not of the disposition path.

### A wrong baseline, corrected

Phase 0 first measured `real payment_events = 6` against a stated
baseline of 0. Those six were **this session's own CP257 probe rows**
(`provider = 'prov-cp257'`) left in the persistent scratch database,
with zero ledger rows behind them. The scratch was rebuilt from the
full migration chain and re-measured at 0 — which also satisfied
Phase 10's fresh-versus-upgraded schema requirement.

---

## 5. The mutation campaign

**62 designed, 62 killed, 0 survivors, 0 invalid, 0 unclassified
crashes.** Eighteen mutants survived or crashed on the first pass.
Every one was a hole in the suite, and each fix is a real
strengthening:

| survivors | the hole |
|---|---|
| AU04, AU06, AU07, AU08, LC06 | the suite **read** the contract's self-description everywhere and **pinned** it nowhere. A contract that misreports its own authority, or whose `RESOLVED` state starts meaning "financially settled", was invisible. |
| AD01–AD08 (all eight) | section J tested the real audit **rows** and passed; nothing tested the contract's **declarations** about audit. Behaviour and declaration are different surfaces. The two pointers are now checked by **resolving them against the live schema**, so a pointer that drifts to a real-but-wrong column dies too. |
| RC03, RC04, RC08 | the fixtures never built the distinguishing case. **RC04 is the CP255 K5 defect** — `userId: row.user_id` looks harmless because every exhausted event has `user_id = null`. The database *permits* a `FAILED` row to carry one, so the case was reachable and simply unbuilt. |
| ST02, ST03 | **defence-in-depth insensitivity** again: the store's guard and migration 033's CHECK give the same reason code. Now distinguished by whether any SQL was issued at all. |
| ST01 | needed a non-deposit finding that *carries* an event id — which several real codes do. |
| OP01, OP04 | a severity downgrade and a renamed question; a count alone cannot notice a rename. |

Crashes were never counted as kills. **RC01** — the off-by-one that
stops an event *at* the ceiling being detected, the most important
mutant in the set — was escaping through an unguarded fixture that
threw before any tally printed. It now kills with 108 failing
assertions.

Three mutants (AU09, AU10, FN05) reported `CRASH_NOT_KILL` because
PostgreSQL dropped out under sustained load; all three were retested
on a fresh database and killed.

---

## 6. The build, reported honestly

`npm run build` **fails in this sandbox** and the failure is
environmental, not CP258:

```
[lightningcss minify] Cannot find module '../lightningcss.linux-x64-gnu.node'
```

Only `node_modules/lightningcss-win32-x64-msvc` is installed — the
dependency tree was installed on Windows, and this is a Linux
sandbox. `npm run build` is a client-side Vite build over `src/`;
CP258 added exactly one file, under `server/tests/`, and touched no
production source at all. The build is expected to pass unchanged in
the Windows environment where the binary is present, and CP258 makes
no claim beyond that.

---

## 7. Tripwires narrowed

**None.** CP258 changed no production file, so no existing tripwire
fired. This is the first checkpoint in the CP247–CP258 chain with an
empty narrowing list.

---

## 8. Final posture

```
deposit rail                 = NOT_ENABLED
depositRail                  = NOT_CONFIGURED
depositNetwork               = NOT_CONFIGURED
providers assessed/eligible  = 0 / 0
supported deposit/payout net = 0 / 0
address validators           = 0
commerciallyMoneyRailReady   = false
isAnyMoneyMovementEnabled()  = false
financial disposition        = FINANCIAL_DISPOSITION_NOT_CONFIGURED
requeue                      = DEPOSIT_REQUEUE_NOT_AVAILABLE
real payment_events          = 0
real deposit_intents         = 0
migrations                   = 33
```

No production payout provider. No outbound payment network. No
blockchain SDK in the dependency tree. **No deposit credit path and no
payout submission path opened by CP258** — it opened nothing at all.

The money rail remains closed.

---

**CP258 STATUS: PASS — EXHAUSTED DEPOSIT CLOSURE SAFE**
