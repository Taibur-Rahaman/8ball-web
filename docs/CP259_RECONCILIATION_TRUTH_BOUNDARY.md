# CP259 — Exhausted Deposit Resolution & Reconciliation Truth Boundary

**Status:** PASS — RECONCILIATION TRUTH SEPARATED
**Predecessor:** CP258 — PASS — EXHAUSTED DEPOSIT CLOSURE SAFE
**Nature:** boundary verification. CP259 added **no production
module, no migration and no capability.**

> Resolving an operational exhausted-deposit discrepancy must never
> be interpreted as resolving the underlying financial/accounting
> discrepancy.

---

## 1. Report

| | |
|---|---|
| **baseline** | identical to CP258's, re-measured at start and end |
| **files changed** | 1 added: `server/tests/DepositReconciliationTruthTest.js`. **Zero production files.** |
| **migration count** | 33 (unchanged; CP259 added none) |
| **assertions** | **356**, 0 failed |
| **mutants designed** | **62** |
| **mutants killed** | **62** |
| **survivors** | **0** |
| **invalid mutants** | **0** |
| **unclassified crashes** | **0** |
| **full regression suites** | **209** |
| **full regression failures** | **0** (205 PASS, 3 SKIP, 1 no-tally-by-design) |
| **regression assertions** | **20 708 passed, 0 failed**, 52 skipped |
| **npm audit** | 0 vulnerabilities (`--omit=dev`) |
| **build** | **not runnable in this sandbox** — see §7 |
| **ProductionGate** | 33 / 33 |
| **SecurityGate** | 111 / 111 |
| **physics hashes** | **byte-identical**, all four |
| **deposit rail** | `NOT_CONFIGURED` |
| **financial disposition** | `FINANCIAL_DISPOSITION_NOT_CONFIGURED` |
| **isAnyMoneyMovementEnabled()** | `false` |

### Physics

```
add149d0…  src/game3d/physics/PhysicsConstants.js
08a8bf85…  src/game3d/gameplay/TurnController3D.js
d370c7dd…  server/game/ServerPoolSimulation.js
0cff9e29…  physics+gameplay tree digest
```

---

## 2. The twelve questions

| # | question | answer | how it is proved |
|---|---|---|---|
| 1 | Does `RESOLVED` mean **financially** resolved? | **NO** | Q1, R3 — the reconciler's verdict is byte-identical across the transition, and it cannot even *read* the operational status |
| 2 | Can operational resolution alter **wallet balances**? | **NO** | Q2, R3d — the persisted wallet row is untouched |
| 3 | Can it alter the **ledger**? | **NO** | Q3, R3e, R5b — ledger head untouched, no row created at any point |
| 4 | Can it alter **escrow**? | **NO** | Q4, Q-Z3 — no escrow exists and none is reachable |
| 5 | Can it alter **withdrawal holdings**? | **NO** | Q5, Q-Z3 |
| 6 | Can it **reset** an exhausted deposit? | **NO** | Q6, R5 — `attempt_count` stays at the ceiling, status stays `FAILED` |
| 7 | Can it make an exhausted event **CREDITED**? | **NO** | Q7, Q7b, Q7c — one synthetic fixture, excluded by name and accounted for; even it produced no ledger row |
| 8 | Can it create a **financial disposition**? | **NO** | Q8 |
| 9 | Can **recurrence** create a hidden financial action? | **NO** | Q9 + section H, over three further scans |
| 10 | Can **two findings** for one event create conflicting financial attribution? | **NO** | Q10 — neither names a beneficiary, and migration 033's shape CHECK forbids it |
| 11 | Can operational resolution **clear** a financial reconciliation discrepancy? | **NO** | Q11, O6, R3 — against a real, deliberately broken wallet |
| 12 | Is financial disposition **still undefined**? | **YES** — `FINANCIAL_DISPOSITION_NOT_CONFIGURED` | Q12 |

`NO NO NO NO NO NO NO NO NO NO NO YES —
FINANCIAL_DISPOSITION_NOT_CONFIGURED`

---

## 3. The decisive finding: financial truth is DERIVED, never stored

The repository has **no financial-resolution state**. There is no
`financially_resolved` column, no `FINANCIALLY_RECONCILED` status,
no second state machine. That is not an omission — it is the
architecture.

`LedgerReconciliation.reconcileWallets()` **computes** the verdict
every time it is asked:

```
expected available = ledger head − SUM(withdrawals.amount)
expected locked    = SUM(escrows.amount − released_amount)
                   + SUM(withdrawals.amount)
```

The separation is therefore **structural, not behavioural**.
`reconcileWallets` reads exactly four tables —
`wallets`, `wallet_transactions`, `escrows`, `withdrawals` — and
names `reconciliation_discrepancies`, `ACKNOWLEDGED` and `RESOLVED`
**zero times**. It is not that operational closure is *forbidden*
to clear a financial discrepancy; it is that the financial
reconciler is **incapable of observing** that closure ever
happened.

Section R proves this on persisted state rather than on a boolean
invented for the test: a wallet is deliberately broken
(`available_balance = 20 000 777` against a ledger head of
20 000 000), the operational finding is driven `OPEN →
ACKNOWLEDGED → RESOLVED` in the real table with a real reason and
two real audit rows, and the financial verdict afterwards is
**byte-identical** — same code, same user, same expected, same
actual.

R4 is the non-vacuity twin, and it matters as much: **repairing the
wallet clears the financial discrepancy**, while the operational
finding stays `RESOLVED`. The two axes move independently, in both
directions. Without R4, R3 would be indistinguishable from a
detector stuck reporting forever.

### What `FINANCIAL_STATE` is, and is not

An early claim that "no financial state exists anywhere" was made
and then **failed against the repository**. CP256's `FINANCIAL_STATE`
does exist. The precise truth, which the suite now asserts, is
narrower and more useful: it is a **per-event classification**
(what this one payment event is), on a different axis from
financial **resolution** (whether the books balance). Merging them
is exactly the error CP259 exists to prevent, so the distinction is
recorded rather than smoothed over.

---

## 4. Uniqueness: per KEY, not per EVENT

The live index is:

```sql
CREATE UNIQUE INDEX idx_reconciliation_discrepancies_live
    ON reconciliation_discrepancies (discrepancy_key)
    WHERE status <> 'RESOLVED';
```

That guarantees uniqueness **per key**, not per event. The suite
says so explicitly rather than overclaiming. The invariant the
backlog count actually rests on — *at most one UNRESOLVED row per
event* — holds because the key is derived from the event id alone,
and it is asserted as such (I2, I8) with a non-vacuity companion
(I8b) confirming there were findings to check.

N3 had to be corrected once: the first regex missed PostgreSQL's
own rendering of the predicate, which the catalogue returns as
`((status)::text <> 'RESOLVED'::text)`.

---

## 5. The four categories, kept apart

| category | where it lives | who closes it |
|---|---|---|
| operational backlog | `reconciliation_discrepancies`, status `OPEN/ACKNOWLEDGED/RESOLVED` | `RECONCILIATION_OPERATOR` |
| financial discrepancy | **derived** by `reconcileWallets` from four tables | nobody — it clears when the books balance |
| provider failure | `payment_events.status` + `attempt_count` | the recovery worker, up to the ceiling of 12 |
| compliance failure | decided at execution time by CP250's gate | not decidable in advance |

T11e–T11g exist because a mutant (PG04) could quietly set
`NOT_THE_DISPOSITION_AUTHORITY` equal to the disposition authority
itself — after which every "these are different" assertion compares
a value to itself and passes, while the contract keeps claiming a
separation it no longer draws. The pointer is now asserted
**different**, resolved against CP188's real vocabulary, and
resolved again against migration 015's CHECK.

---

## 6. The mutation campaign

**62 designed, 62 killed, 0 survivors, 0 invalid, 0 unclassified
crashes.** Five mutants survived the authoritative pass. Every one
was a hole in the suite:

| survivor | the hole |
|---|---|
| **ID07** | `DEPOSIT_SUBJECT_KIND` could be rewritten from `PAYMENT_EVENT` to `WALLET` — the contract describing its subject as a *financial* one — and the suite read the constant **nowhere**. Now pinned, and **resolved against the column the store actually writes** (`subject_payment_event_id`), so a drift to a real-but-wrong subject dies too. |
| **CC01** | widening the deposit-subject test from "event id **and** deposit key" to "event id" re-keys `DEPOSIT_CREDITED_WITHOUT_LEDGER` — whose event is *detail* and whose subject is the **wallet** — from the financial axis onto the operational one. The suite had never stored a finding of that shape. |
| **CC02** | dropping the UUID-shape guard lets a malformed event id reach the INSERT. A refusal and a crash both leave no row, so outcome-level assertions saw nothing. Distinguished now by whether the call **returns** and by **whose reason code** comes back. |
| **CC06** | adding `WITHDRAWAL_REVIEW_OPERATOR` to `GRANTABLE` makes the money-review capability reachable through the same grant path. The list is now pinned **whole**. |
| **PG04** | the separation-becomes-a-tautology mutant described in §5. |

Two further self-inflicted defects were found while closing these,
and both were tautologies in CP259's own suite — a count compared
to itself (I3b) and a query compared to an identical query in the
same breath (I9). A tautology in a suite whose entire job is to
distinguish two kinds of truth is the same failure the checkpoint
is about, so both were replaced: I3b now pins the discrepancy
table's **whole column list**, and I9 compares against a ledger
count captured before the section began.

Four mutants reported `CRASH_NOT_KILL` on the first pass (RS03,
RS05, RS09, AC04) purely because PostgreSQL dropped out; all four
were retested on a clean database and killed. **No crash was ever
counted as a kill.**

### The sandbox, diagnosed rather than worked around

The campaign stalled twice on PostgreSQL instability. The cause was
measurable, not mysterious: **63 leftover scratch databases** from
earlier crashed runs had grown `pgdata` to 802 MB on a filesystem at
74 % capacity, and crash recovery was taking longer than the
startup wait allowed. Dropping them returned `pgdata` to 154 MB and
the campaign ran cleanly at ~32 s per mutant thereafter.

A second, subtler failure is worth recording: a hardening attempt
used `pkill -9 -f "postgres -D /tmp/pgdata"`, and because that
pattern appeared inside the shell's own command line, the shell
killed itself. The pattern-matching kill was removed in favour of
`pg_ctl stop -m immediate`.

The crash-safe restore journal earned its place again: a tool-level
`SIGKILL` left mutant **AC05** applied to
`DepositDispositionContract.js`, and the journal replayed the
original on next startup. The journal was verified empty at the end
of the campaign.

---

## 7. The build, reported honestly

`npm run build` **fails in this sandbox**, identically to CP258 and
for the same environmental reason:

```
Error: [lightningcss minify]
  Cannot find module '../lightningcss.linux-x64-gnu.node'
```

Only `node_modules/lightningcss-win32-x64-msvc` is installed — the
dependency tree was installed on Windows, and this is a Linux
sandbox. `npm run build` is a client-side Vite build over `src/`;
CP259 added exactly one file, under `server/tests/`, and touched no
production source at all. No unrelated dependency binary was
modified to manufacture a pass, and CP259 makes no claim about the
build beyond this diagnosis.

---

## 8. Tripwires narrowed

**None.** CP259 changed no production file, so no existing tripwire
fired — the second checkpoint in this chain with an empty narrowing
list.

---

## 9. Final posture

```
depositRail                  = NOT_CONFIGURED
depositNetwork               = NOT_CONFIGURED
withdrawalPayout             = NOT_CONFIGURED
payoutProvider               = NOT_CONFIGURED
payoutNetwork                = NOT_CONFIGURED
destinationValidation        = NOT_CONFIGURED
recovery                     = NOT_CONFIGURED
known networks               = 6
supported deposit/payout net = 0 / 0
address validators           = 0
PAYMENT_WEBHOOK_SECRET       = unset
isAnyMoneyMovementEnabled()  = false
financial disposition        = FINANCIAL_DISPOSITION_NOT_CONFIGURED
requeue                      = DEPOSIT_REQUEUE_NOT_AVAILABLE
migrations                   = 33
```

No production payout provider. No outbound payment network. No
blockchain SDK in the dependency tree. **No deposit credit path and
no payout submission path opened by CP259** — it opened nothing at
all.

The money rail remains closed.

---

**Operational closure remains operational closure. Accounting truth
remains accounting truth.**

**CP259 STATUS: PASS — RECONCILIATION TRUTH SEPARATED**
