# CP262 — Financial Evidence Lifecycle & Idempotent Ingestion Boundary

**Status:** PASS — IDEMPOTENT FINANCIAL INGESTION BOUNDARY SAFE
**Predecessor:** CP261 — PASS — PROVIDER-DOMAIN EVIDENCE ISOLATION SAFE
**Nature:** audit. CP262 added **no production module, no
migration, no capability and no state.**

> Can the same legitimate provider event be observed
> repeatedly, concurrently, partially, or out of order without
> creating duplicate financial effects or corrupting financial
> evidence?

**No.** CP262 followed one identity through its whole life —
ingested once, then observed 2, 4, 8 and 16 times serially and
concurrently, with conflicting data, after every status
transition, and racing the recovery sweep, the reconciler and
the discrepancy store.

---

## 1. Report

| | |
|---|---|
| **files changed** | 1 added: `server/tests/IngestionIdempotencyBoundaryTest.js`. **Zero production files.** |
| **migrations** | 33 (unchanged) |
| **assertions** | **317**, 0 failed |
| **mutants designed** | **68** |
| **mutants killed** | **68** |
| **survivors** | **0** |
| **invalid mutants** | **0** |
| **unclassified crashes** | **0** |
| **full regression suites** | **213** |
| **full regression failures** | **0** |
| **regression assertions** | **21 808 passed**, 52 skipped |
| **npm audit** | 0 vulnerabilities (`--omit=dev`) |
| **build** | **not runnable in this sandbox** — see §9 |
| **ProductionGate** | 33 / 33 |
| **SecurityGate** | 111 / 111 |
| **physics hashes** | **byte-identical**, all four |

CP261's baseline verified against the real tree, including all
four identity findings: provider is trim + uppercase,
external_id is trim only and case-sensitive, pair uniqueness is
database-enforced on both tables, and network is not an identity
field.

---

## 2. The fourteen questions

| # | question | answer |
|---|---|---|
| 1 | Is ingestion idempotent for identical provider evidence? | **YES** — every repeat returns `DUPLICATE` with the existing event id, and the row is inert |
| 2 | Can concurrent identical ingestion create duplicate identities? | **NO** — 16 at once produced one row |
| 3 | Can concurrent identical ingestion create duplicate financial effects? | **NO** |
| 4 | Can provider A and provider B share an external ID safely? | **YES** — two independent provider domains |
| 5 | Can conflicting data silently overwrite an existing event? | **NO** |
| 6 | Can duplicate ingestion reset the retry ceiling? | **NO** |
| 7 | Can duplicate ingestion bypass CP250/252? | **NO** |
| 8 | Can ingestion create a second wallet credit? | **NO** |
| 9 | Can ingestion create a second ledger effect? | **NO** |
| 10 | Can malformed input create ambiguous financial evidence? | **NO** |
| 11 | Can a failed transaction leave a partial financial event? | **NO** |
| 12 | Is financial evidence still isolated by `(provider, external_id)`? | **YES** |
| 13 | Is the money rail still closed? | **YES** |
| 14 | Is financial disposition still undefined? | **YES** — `FINANCIAL_DISPOSITION_NOT_CONFIGURED` |

---

## 3. Phase 0 — the real ingestion path

**Exactly one production caller.** A walk of `server/`, excluding
the definition itself, found `ingestPaymentEvent` called from
**one** non-test file: the webhook route. Every other caller is a
test. The recovery sweep does **not** ingest — it works from rows
already written — and **no module other than the ingestion path
INSERTs into `payment_events`.**

The four boundaries, named and measured:

| boundary | where | property |
|---|---|---|
| **Authentication** | the route | verifies the **raw bytes** before anything parses them, and passes the verdict as an **argument** — a sender cannot assert that its own message was authentic |
| **Rail barrier** | ahead of all of it | no secret → **404**, before a body is even read |
| **Transaction** | the ingestion path | `BEGIN`, **one** INSERT, `COMMIT` — nothing else is inside it |
| **Normalisation** | `validateEnvelope` | **pure**: no database, no clock, no randomness, so it cannot depend on stored state |
| **Duplicate handling** | the unique index | there is deliberately **no** have-we-seen-this SELECT, because two concurrent readers would both read "no" |

---

## 4. Phase 1 — the ingestion contract, and one correction

The accepted shape is **exactly eight fields**, pinned.

| field | classification |
|---|---|
| `provider` | REQUIRED · NORMALIZED · VALIDATED |
| `externalId` | REQUIRED · NORMALIZED (trim only) · VALIDATED |
| `amount` | REQUIRED · VALIDATED |
| `currency` | **OPTIONAL · DEFAULTED** · NORMALIZED · VALIDATED |
| `reference` | REQUIRED · NORMALIZED · VALIDATED |
| `network` | OPTIONAL · NORMALIZED · **TRUNCATED** |
| `providerEventId` | OPTIONAL · NORMALIZED · TRUNCATED |
| `finalised` | OPTIONAL |
| `user` | **IGNORED** — the field does not exist in the accepted shape |
| `status` | DERIVED — hard-coded `RECEIVED` |
| `attempt_count` | NOT PRESENT — a sender cannot arrive pre-exhausted |
| `signature_verified` | **ARGUMENT, NOT FIELD** — and it defaults to `false` |

**The correction.** CP262 first classified `currency` as
REQUIRED and the assertion failed. An omitted currency is
**accepted and defaulted to USDT** — the source explains that
migration 008 defaults the column, and *"an envelope that omits
it is not making a conflicting claim. Anything else is refused at
the door."* Present-but-different is a claim and is refused;
absent is not. Four fields are required, not five.

---

## 5. Phases 3–8 — the duplicate lifecycle

**The measured semantic is EXISTING ROW RETURNED.** Not
"rejected", not a new code: the caller is handed the row that
already exists, with its **current** status — the handler reads
it back rather than remembering it.

| observations | result |
|---|---|
| 2, 4, 8, **16** serial | all repeats `DUPLICATE`, same event id, one row |
| 2, 4, 8, **16** concurrent | exactly **one** ACCEPTED, the rest DUPLICATE, **none threw**, one row |
| (A,X) + (B,X) concurrent | both ACCEPTED, two independent domains |
| A,B,A,B concurrent | exactly two ACCEPTED, two DUPLICATE — deduplication itself respects the provider domain |

**The row is inert.** After sixteen observations it is
byte-identical — `attempt_count` still zero, no `updated_at`, no
status change. The source states the contract in so many words:
*a redelivery must be inert.*

**Conflicting duplicates overwrite nothing.** Amount, asset,
network, user, status and metadata were each changed and
redelivered; every one returned the existing event and left the
row byte-identical. The reason is structural rather than a
field-by-field comparison: **there is no UPDATE in the ingestion
path at all.** A conflicting asset is refused even earlier —
validation rejects a non-USDT currency before identity is
consulted.

Duplicates were also delivered while the event sat in each of the
four statuses. Each reported `DUPLICATE` with the **current**
status and disturbed nothing — including `CREDITED`, where no
second credit was possible because no ledger row carries the
identity at all.

---

## 6. Phases 9–14 — races, malformed input, rollback

**Ingestion vs exhaustion**, at attempt 11 and 12: the concurrent
observation is `DUPLICATE`, `attempt_count` does not regress, no
retry is bought by arriving again, the ceiling is not bypassed,
and CP254/255's predicates are unchanged.

**Ingestion vs reconciliation** and **vs discrepancy creation**:
both orderings measured, both internally consistent — one
identity, one finding, no ledger effect, in each. No ordering
rule was invented.

**Malformed input**: every required field missing, null, empty,
whitespace, wrong-typed, negative, zero and over-limit — all
refused **before the database was touched**, and the row count
proves it. A malformed *external id* (control characters,
newlines) is accepted as an **opaque token**, which is what a
provider id is; it creates no ambiguity because it is stored
verbatim and matched verbatim.

**Rollback**, injected at `BEGIN`, the `INSERT` and `COMMIT`: the
fault escapes rather than being reported as success, no partial
event exists, no orphan evidence, no half-completed credit — and
the identity is still **ingestable afterwards**, so a rolled-back
attempt consumed nothing. What rolls back together is measured
rather than assumed: the transaction contains exactly one INSERT
and nothing else, so there is nothing that could survive it. The
append-only review audit is deliberately **not** part of it —
ingestion never enters the operational lifecycle.

---

## 7. Phase 15 — the credit boundary

`ingestion → payment event → recovery sweep → CP250/252 gate →
wallet.credit`.

Ingestion imports **nothing** that can credit and writes to no
evidence table. The gate runs **before** `wallet.credit` in the
credit processor — measured by position, not by claim. And a
duplicate **cannot reach the gate at all**: eight redeliveries
produced no second row for the sweep to claim. The final backstop
is the ledger's own unique index, proved on real rows: two ledger
rows under one payment identity are refused with 23505.

**CP262 added no second compliance gate.** The existing
architecture already refuses the duplicate before it could reach
one.

---

## 8. The mutation campaign

**68 designed, 68 killed, 0 survivors, 0 invalid, 0 unclassified
crashes**, across the ten required families.

The first pass left **25 survivors and 4 crashes**, and the
pattern was instructive. CP262 followed one identity through its
lifecycle and, in doing so, stopped exercising the surfaces that
lifecycle *depends on*:

| group | the hole |
|---|---|
| **The evidence joins that read what we wrote** | six mutants weakened a reconciliation predicate and survived, because every CP262 fixture was a RECEIVED or FAILED event with no ledger row — nothing the financial checks look at. A lifecycle suite that never credits anything never exercises the joins that examine a credit. |
| **The database CHECKs** | six mutants weakened a constraint. CP262 drove events to every status by raw SQL and never asked whether the **illegal** transitions were refused. |
| **The operational surface** | the discrepancy key, the store's guards and the live index were used everywhere and pinned nowhere. |
| **The vocabulary and the route** | `RESOLVED`, `NO_LEDGER`, `GRANTABLE`, the forbidden alert list, and the route's own duplicate branch. |

### The sharpest finding: CF04

`CF04` attaches a beneficiary the ingestion path never resolved,
by selecting the first user in the table. It survived because the
**only** place CP262 checked for a null beneficiary was the first
ingestion in section D — and at that point in the run the users
table was still empty, so the mutant's subquery returned NULL and
looked exactly like correct behaviour.

**A fixture ordering accident had hidden a money-minting defect.**
The fix asserts a null beneficiary on an ingestion performed when
users already exist, with a non-vacuity check that there are
users to choose from.

### Two mutants redesigned, one harness fact recorded

`TX03` first removed `COMMIT`, which left transactions open and
**hung** the suite — a timeout is a crash, not a kill. Redesigned
to `COMMIT → ROLLBACK`, it reports ACCEPTED while discarding the
row, which is the same defect without the hang, and dies with 72
failing assertions. `CF04`'s first form referenced a non-existent
bind parameter and was **invalid**; it was rebuilt around a
subquery that actually executes.

Four crashes came from a validator that a mutant could make
**throw** — a validator that explodes on hostile input is a denial
of service on the webhook, so `validateEnvelope` is now asserted
never to throw, whatever it is handed.

And a genuine harness fact, recorded rather than reported as a
code failure: the shared `scratchPool` helper builds a `pg.Pool`
with **default sizing — max 10** — so sixteen concurrent
ingestions exhaust it and six time out waiting for a client. The
concurrency section uses a wider local pool rather than changing a
helper many suites share.

---

## 9. The build, reported honestly

`npm run build` **fails in this sandbox**, identically to CP258
through CP261:

```
Error: [lightningcss minify]
  Cannot find module '../lightningcss.linux-x64-gnu.node'
```

Only `lightningcss-win32-x64-msvc` is installed — the dependency
tree was installed on Windows, and this is a Linux sandbox.
CP262 added one file under `server/tests/`. **No dependency was
altered to manufacture a pass.**

---

## 10. Phase 18 — integrity, by layer

| enforced by | what |
|---|---|
| **DATABASE** | `(provider, external_id)` UNIQUE on both tables; six CHECKs on `payment_events` including authenticity and beneficiary; `deposit_intents` FK to users and its UNIQUE reference hash; append-only audit |
| **TRANSACTION** | the whole-or-absent event row, proved by injection |
| **APPLICATION** | normalisation, the field bounds, the refusal of a nominated payee — the database knows nothing about any of them |
| **RECONCILIATION** | the orphan in either direction, which has no constraint at all and is only ever a CRITICAL finding |
| **NOT ENFORCED** | neither `payment_events` nor `wallet_transactions` carries any foreign key — CP260's finding, re-measured, and not claimed at the wrong layer |

**No migration was added.** Nothing measured here demonstrated a
database integrity gap that a constraint would close.

---

## 11. Regression

**213 suites, 0 failures**, 21 808 assertions passed, 52 skipped.
Three tournament suites SKIP as they always have.
`databaseTest.js` prints no tally by design.
`WithdrawalReleaseTest` reported `NOTALLY exit=1` under sustained
load and returned **151 passed, 0 failed** on re-run — a load
artifact of 213 suites back to back, not a regression; CP262
changed one test file and no production source.

Named predecessors, all green: CP250 310, CP258 363, CP259 356,
CP260 349, CP261 299, CP262 317, and the existing
`DepositIdempotencyTest` 74 — which CP262 deliberately did not
duplicate.

---

## 12. Final posture

```
deposit rail                 = NOT_ENABLED
depositRail                  = NOT_CONFIGURED
depositNetwork               = NOT_CONFIGURED
supported deposit/payout net = 0 / 0
address validators           = 0
provider submissions         = 0
external payout calls        = 0
commerciallyMoneyRailReady   = false
isAnyMoneyMovementEnabled()  = false
financial disposition        = FINANCIAL_DISPOSITION_NOT_CONFIGURED
PAYMENT_WEBHOOK_SECRET       = unset
migrations                   = 33
```

No provider SDK, no blockchain RPC — measured against
`package.json`. No column anywhere matches `%financial%`. The
webhook rail barrier means the **only** production ingestion
caller returns 404.

---

```
VALID PROVIDER EVIDENCE
        ↓
ONE DURABLE EVENT IDENTITY
        ↓
REPEATED OBSERVATIONS
        ↓
IDEMPOTENT / NO DUPLICATE EFFECT

MALFORMED OR CONFLICTING EVIDENCE
        ↓
FAIL CLOSED
```

**CP262 STATUS: PASS — IDEMPOTENT FINANCIAL INGESTION BOUNDARY SAFE**
