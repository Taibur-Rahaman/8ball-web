# CP260 — Financial Evidence Attribution & Exhausted Deposit Evidence Boundary

**Status:** PASS — FINANCIAL EVIDENCE BOUNDARY SAFE
**Predecessor:** CP259 — PASS — RECONCILIATION TRUTH SEPARATED
**Nature:** boundary verification. CP260 added **no production
module, no migration, no capability and no state.**

> Financial truth must come from financial evidence, never from
> the operational lifecycle of an exhausted-deposit discrepancy.

CP259 proved that operational closure is not financial closure.
CP260 asks the question from the other side — not *"can closure
clear a financial discrepancy?"* but *"where does a financial
verdict come from?"* — and proves the answer is always the same
four evidence tables, never the finding.

---

## 1. Report

| | |
|---|---|
| **files changed** | 1 added: `server/tests/FinancialEvidenceBoundaryTest.js`. **Zero production files.** |
| **migrations** | 33 (unchanged) |
| **assertions** | **349**, 0 failed |
| **mutants designed** | **71** |
| **mutants killed** | **71** |
| **survivors** | **0** |
| **invalid mutants** | **0** |
| **unclassified crashes** | **0** |
| **full regression suites** | **211** |
| **full regression failures** | **0 reproducible** — see §7 |
| **regression assertions** | **21 164 passed**, 52 skipped |
| **npm audit** | 0 vulnerabilities (`--omit=dev`) |
| **build** | **not runnable in this sandbox** — see §8 |
| **ProductionGate** | 33 / 33 |
| **SecurityGate** | 111 / 111 |
| **physics hashes** | **byte-identical**, all four |

### CP259 baseline, re-measured rather than assumed

Every stated value was verified against the real tree. All
matched, with **two corrections of location**, recorded because
the brief said to verify rather than assume:

- `commerciallyMoneyRailReady` is **not** a flat posture value.
  It lives on `ExecutionIntegrationContract
  .describeIntegrationPosture()`. Value confirmed `false`.
- `deposit rail = NOT_ENABLED` comes from
  `DepositActivationReadiness`, while `depositRail =
  NOT_CONFIGURED` comes from `MoneyRailReadiness`. Two different
  surfaces, two different strings, both confirmed.

### Physics

```
add149d0…  src/game3d/physics/PhysicsConstants.js
08a8bf85…  src/game3d/gameplay/TurnController3D.js
d370c7dd…  server/game/ServerPoolSimulation.js
0cff9e29…  physics+gameplay tree digest
```

---

## 2. The fourteen questions

| # | question | answer | proof |
|---|---|---|---|
| 1 | Can an operational finding create financial evidence? | **NO** | S1, E1–E4 — every evidence table byte-identical across the full lifecycle |
| 2 | Can `RESOLVED` imply financial resolution? | **NO** | S2, G3c, H2 — verdict byte-identical with the finding at `RESOLVED` |
| 3 | Can `ACKNOWLEDGED` imply financial resolution? | **NO** | S3, G3b — measured at the intermediate state, not inferred from the endpoints |
| 4 | Can an exhausted event become `CREDITED` through disposition? | **NO** | S4, S4b — every `CREDITED` row in the database is a named section-U fixture |
| 5 | Can disposition create a wallet transaction? | **NO** | S5, E1b |
| 6 | Can disposition create a ledger entry? | **NO** | S6 — asked by count as well as by fingerprint |
| 7 | Can disposition alter escrow? | **NO** | S7, E1c |
| 8 | Can disposition alter withdrawal holdings? | **NO** | S8, E1d |
| 9 | Can evidence from event A satisfy event B? | **NO** | S9, A-CASE, **W15** — including across providers |
| 10 | Can evidence from user A satisfy user B? | **NO** | S10, A-CASE-b, W17 |
| 11 | Can missing evidence be treated as positive evidence? | **NO** | S11, F3, F3b |
| 12 | Can financial truth be derived without underlying financial evidence? | **NO** | S12 — a wallet with no ledger is reported `NO_LEDGER`, never balanced |
| 13 | Is financial disposition still undefined? | **YES** — `FINANCIAL_DISPOSITION_NOT_CONFIGURED` | S13, R9 |
| 14 | Is the money rail still closed? | **YES** | S14, R1–R11 |

`NO NO NO NO NO NO NO NO NO NO NO NO YES YES`

---

## 3. Phase 0 — provenance freeze

The suite **creates and migrates its own scratch database from
the complete 33-migration chain and drops it at the end**, so the
census is a structural guarantee rather than a hopeful
measurement. It is measured anyway, because CP258 found six rows
in a persistent scratch that a stated baseline said were not
there.

```
payment_events                0      REAL PRODUCTION EVIDENCE = 0
deposit_intents               0      TEST FIXTURE             = 0
wallet_transactions           0      SCRATCH PROBE            = 0
wallets                       0
escrows                       0
withdrawals                   0
reconciliation_discrepancies  0
reconciliation_review_audit   0
reconciliation_runs           0
production_approval_audit     0
```

No append-only audit record was deleted at any point. Where a
count needed to be clean, the database was rebuilt.

---

## 4. Phases 1–2 — the evidence model, discovered

### The four evidence tables

Read off `reconcileWallets`, which queries `wallets`,
`wallet_transactions`, `escrows`, `withdrawals` — and nothing
else.

### The exact equations, read from the code

```
expected available = head − SUM(withdrawals.amount
                         WHERE status IN (RESERVED, SUBMITTING,
                                          SUBMITTED,
                                          REVIEW_REQUIRED))

expected locked    = SUM(escrows.amount − released_amount
                         WHERE status = 'LOCKED')
                   + SUM(the same withdrawal holding)
```

CP259's report stated these loosely. CP260 pins the **filters**:
escrows count only while `LOCKED`, and withdrawals count in
**exactly four** states — a list now asserted whole.

### The seven deposit checks: six financial, one operational

`DepositReconciliation` raises seven codes. **Six join
`payment_events` to `wallet_transactions` or `deposit_intents`
and report that the money story does not add up. Exactly one —
`DEPOSIT_RETRY_EXHAUSTED` — reports that nobody is coming back
for this event.**

That asymmetry is the architecture, and migration 033 encodes it
by admitting exactly one type code. The other six have **no
durable lifecycle at all**, which is deliberate: giving an
operator a way to mark a possible double-credit as *seen* would
be worse than having no path.

Section U exercises all six against real evidence — each fires
because the evidence says so, and **U1d shows that supplying the
missing ledger row clears it**, with nothing operational touched.

### Discovered facts, recorded rather than assumed

| fact | consequence |
|---|---|
| Event identity is the **pair** `(provider, external_id)`, not `external_id` | the same external id under a different provider is **permitted** (D4b), and evidence does not cross providers (W15) |
| `wallet_transactions` has **no foreign keys at all** | the ledger's link to a user and to an event is **application-enforced**; P3 says so rather than borrowing the database's credibility |
| `payment_events` has **no foreign key** on `user_id` | same — stated as a gap, not a guarantee |
| `wallet_transactions.type` carries **no CHECK** | the deposit-type discipline is application logic (W25c) |
| `payment_events` has no `asset` column | the model calls it `currency`, CHECK-pinned to `USDT` (B2, J5) |
| An **audited** finding cannot be deleted | `reconciliation_review_audit` holds a foreign key to it; the operational record is protected by its own audit trail (H2b) |
| `source` on a discrepancy is a **caller-supplied label** defaulting to `"LedgerReconciliation"` | it says who the caller claimed to be, not who wrote the row (V4c) |

---

## 5. Phase 7 — provenance, proved in both directions

A one-directional proof is not a proof. *"Resolving the finding
changed nothing"* is equally true of a reconciler that is simply
broken. So every provenance claim is made twice.

**Direction one — move the operational record:**

| act | financial result |
|---|---|
| finding `OPEN → ACKNOWLEDGED → RESOLVED` | byte-identical |
| an audited finding deleted (refused, 23503) | byte-identical |
| an unaudited finding deleted outright | byte-identical |
| severity and observation count rewritten by raw SQL | byte-identical |

**Direction two — move the financial evidence.** Section V
perturbs each of the three contributors **on its own** and checks
the verdict moves by **exactly** the predicted amount:

| source perturbed | expected available | expected locked |
|---|---|---|
| ledger head +3 000 000 | +3 000 000 | unchanged |
| withdrawal RESERVED 4 000 000 | −4 000 000 | +4 000 000 |
| escrow LOCKED 5 000 000 | unchanged | +5 000 000 |
| that escrow part-released 2 000 000 | unchanged | −2 000 000 |
| that escrow SETTLED | unchanged | back to baseline |

A reconciler that moved on every change would pass section H and
fail section V. One that moved on none would fail both.

And the independence runs the other way too: **V4** shows that
none of these evidence perturbations created a single discrepancy
row or audit row.

---

## 6. The mutation campaign

**71 designed, 71 killed, 0 survivors, 0 invalid, 0 unclassified
crashes**, across the eight required families.

The first pass left **29 survivors and 6 crashes**. Every one was
a hole, and they fell into four groups — each a lesson this chain
has now met more than once.

| group | mutants | the hole |
|---|---|---|
| **The vocabulary was read, never pinned** | 13 (PV01–PV10, OP03–OP05, RT05, RT07, EI09) | `RESOLVED` could start meaning `FINANCIALLY_SETTLED`, a refusal ground could start meaning authorization, the recurrence rule could stop promising recurrence — and nothing failed, because the suite **used** these constants everywhere and **pinned** them nowhere. Each vocabulary is now pinned whole. |
| **The store's guards were never exercised** | 6 (CC01–CC06) | the suite reached `openDiscrepancy` only on the happy path. Restored with CP258's distinguishing observable: which control refused, told apart by **whether any SQL was issued at all**. |
| **The evidence joins were never split** | 8 (EI01, EI02, EI05, EI12, RC04–RC06, RT03) | every fixture used **one provider**, so dropping the provider half of an identity join changed nothing observable. The distinguishing case — two providers sharing an external id — is one section D had already proved the schema permits. |
| **The findings' own subjects** | 2 (RC09, RC10) | the suite checked that a financial finding **fired** and never checked **whom it named**. A discrepancy that names no subject is an alert nobody can act on. |

### Two mutants that were INVALID, and were redesigned

`RT02` and `EI12` first reported `CRASH_NOT_KILL` with PostgreSQL
error `08P01`. Tracing it showed **why**: both replacements
deleted the query's only `$1` placeholder while the call site
still passed a parameter, so the statement could not bind. That
is an *invalid* mutant — a mutation that never ran — not a
behavioural change that escaped.

Rather than count them, both were **redesigned to keep the
parameter and change the behaviour**: `attempt_count >=
LEAST($1::int, 0)` and `t.type = $1 OR t.type IS NOT NULL`. Both
then survived legitimately, exposing two real holes, and both are
now killed. The campaign ends with **0 invalid**.

### Crashes were never counted as kills

Four further crashes (`RT01`, `CC04`, `CC05`, `DB01`) were
unguarded fixture reads — `mine[0].severity`,
`row.discrepancy_key.includes(...)` — throwing before any tally
printed. Guarded, they now kill with 57–58 failing assertions
each. The suite deliberately carries **no `catch` around its
body**: a crash must print no tally, so the harness classifies it
`CRASH_NOT_KILL` rather than silently scoring it a kill.

---

## 7. The one regression failure, reported exactly

`TournamentReconnectE2ETest` failed **once**, during the batch
run, on:

```
R22 no connection to the scratch database lingers -> 1 still attached
```

This is the **known tournament teardown / connection-leak race**
that the standing constraints name and forbid weakening. It was
**not** weakened, touched, or worked around. Re-run twice
standalone immediately afterwards it reported **48 passed, 0
failed** both times.

`MatchmakingErrorPayloadTest` reported `NOTALLY exit=1` in the
same batch and returned **27 passed, 0 failed** on re-run. Both
are load artifacts of running 211 suites back to back in a
sandbox that was already at 67 % disk.

CP260 changed exactly one file, a new test under `server/tests/`,
and touched no production source — so it cannot be the cause of
either, and no claim is made beyond that.

`databaseTest.js` prints no tally **by design** and is the second
`NOTALLY`; three tournament suites `SKIP` as they always have.

---

## 8. The build, reported honestly

`npm run build` **fails in this sandbox**, identically to CP258
and CP259, for the same environmental reason:

```
Error: [lightningcss minify]
  Cannot find module '../lightningcss.linux-x64-gnu.node'
```

Only `node_modules/lightningcss-win32-x64-msvc` is installed —
the dependency tree was installed on Windows, and this is a Linux
sandbox. `npm run build` is a client-side Vite build over `src/`;
CP260 added one file under `server/tests/`. **No unrelated
dependency binary was modified to manufacture a pass.**

---

## 9. Phase 9 — the tamper matrix, traced not named

Obtained by reading the **five** `UPDATE payment_events`
statements that exist anywhere in the repository — all of them in
`PaymentEventRecovery`, which J0 proves is the only writer — and
by reading the live constraints.

| field | classification | enforced by |
|---|---|---|
| `event_id` | **IMMUTABLE** | never in any SET clause; primary key; held in place by migration 033's FK while referenced |
| `external_id` | **IMMUTABLE by application discipline**, VALIDATED by the database | no code path writes it; the unique index refuses a collision. A direct UPDATE to a *free* value **succeeds** (J2b) — CP260 does not claim a column-level guarantee it does not have |
| `user_id` | **MUTABLE**, one writer | the CREDIT branch only; the database requires it once CREDITED; **no foreign key exists** |
| `amount` | **IMMUTABLE by application discipline** | never in a SET clause; the database validates only the sign |
| `asset` | **NOT PRESENT** | modelled as `currency`, CHECK-pinned to `USDT` |
| `network` | **MUTABLE**, no writer | no CHECK, no lookup table |
| `status` | **VALIDATED** | four values plus three further CHECKs binding it to authenticity, a beneficiary and a timestamp |
| `attempt_count` | **DERIVED** | every write in the repository is `attempt_count + 1`; floored at zero by the database, **not capped** — the ceiling of 12 is application logic (J8c) |
| `created_at` | **IMMUTABLE by application discipline** | never in a SET clause; no trigger, no database guarantee |

The whole write surface is **exactly eight fields**, pinned, so a
ninth is a deliberate edit.

---

## 10. Phase 10/12 — reachability, not text

The disposition import closure is walked transitively.
`LedgerReconciliation`, `WalletService`, `EscrowService`,
`PaymentCreditProcessor`, `WithdrawalService` and every payout
provider are **absent from it**. No module in the closure
contains an INSERT, UPDATE or DELETE against any of the four
evidence tables — **10 of 10 financial operations UNREACHABLE**,
with a non-vacuity twin showing the same patterns *do* match four
real modules outside the closure.

**K4 was traced, not matched.** The first version looked for
`DEPOSIT_RETRY_EXHAUSTED` within 200 characters of `/credit/` and
failed. The hit was the neighbouring vocabulary constant
`DEPOSIT_CREDITED_WITHOUT_LEDGER`, two lines away in the same
frozen object — an identifier, not an operation. That is the
**fifth** word-versus-operation false positive in this chain
(CP253, CP256, CP257, CP258, CP259), and a **sixth** turned up in
Q8, where a ban on `/key/` fired on `audit_key`, the audit row's
own idempotency key. Both were traced and the oracles narrowed to
operations.

---

## 11. Final posture

```
deposit rail                 = NOT_ENABLED
depositRail                  = NOT_CONFIGURED
depositNetwork               = NOT_CONFIGURED
withdrawalPayout             = NOT_CONFIGURED
payoutProvider               = NOT_CONFIGURED
destinationValidation        = NOT_CONFIGURED
supported deposit/payout net = 0 / 0
address validators           = 0
payout dependencies satisfied= 0 / 8
provider submissions         = 0
external payout calls        = 0
commerciallyMoneyRailReady   = false
isAnyMoneyMovementEnabled()  = false
financial disposition        = FINANCIAL_DISPOSITION_NOT_CONFIGURED
requeue                      = DEPOSIT_REQUEUE_NOT_AVAILABLE
PAYMENT_WEBHOOK_SECRET       = unset
migrations                   = 33
```

No `FINANCIALLY_RESOLVED`, no `FINANCIAL_DISPOSITION`, no
`FINANCIAL_STATUS` — and **no column anywhere in the schema
matching `%financial%`** (S15). The discrepancy lifecycle is
still exactly three states (S16). CP256's `FINANCIAL_STATE`
remains a **per-event classification of two values**, not a
resolution state — the distinction CP259 had to correct, and
CP260 re-asserts.

**No production payout provider. No outbound payment network. No
blockchain SDK. CP260 opened nothing at all.**

---

```
FINANCIAL EVIDENCE      →   FINANCIAL RECONCILIATION
OPERATIONAL DISCREPANCY →   OPERATIONAL LIFECYCLE
                NO CROSSOVER
```

**CP260 STATUS: PASS — FINANCIAL EVIDENCE BOUNDARY SAFE**
