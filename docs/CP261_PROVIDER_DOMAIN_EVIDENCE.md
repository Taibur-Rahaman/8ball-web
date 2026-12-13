# CP261 — Financial Evidence Integrity & Provider-Domain Isolation

**Status:** PASS — PROVIDER-DOMAIN EVIDENCE ISOLATION SAFE
**Predecessor:** CP260 — PASS — FINANCIAL EVIDENCE BOUNDARY SAFE
**Nature:** audit and hardening. CP261 added **no production
module, no migration, no capability and no state.**

> `(provider, external_id)` is the financial evidence identity
> boundary. In particular
> `(provider A, external_id X) != (provider B, external_id X)`.

CP260 found the pair by reading the schema. CP261 attacks it:
the same external id is issued under two providers, evidence is
built around each, and **the real reconciliation path** — not an
equality assertion in a test file — is asked whether one can
satisfy the other.

---

## 1. Report

| | |
|---|---|
| **files changed** | 1 added: `server/tests/ProviderDomainEvidenceTest.js`. **Zero production files.** |
| **migrations** | 33 (unchanged) |
| **assertions** | **299**, 0 failed |
| **mutants designed** | **65** |
| **mutants killed** | **65** |
| **survivors** | **0** |
| **invalid mutants** | **0** |
| **unclassified crashes** | **0** |
| **full regression suites** | **212** |
| **full regression failures** | **0** |
| **regression assertions** | **21 491 passed**, 52 skipped |
| **npm audit** | 0 vulnerabilities (`--omit=dev`) |
| **build** | **not runnable in this sandbox** — see §8 |
| **ProductionGate** | 33 / 33 |
| **SecurityGate** | 111 / 111 |
| **physics hashes** | **byte-identical**, all four |

### CP260 baseline, verified not assumed

Every stated value matched the real tree: 349 assertions, 71/71
mutants, 211 suites, 21 164 assertions, gates 33/33 and 111/111,
33 migrations, physics identical, audit clean, and the whole
NOT_ENABLED / NOT_CONFIGURED posture. CP260 is frozen.

### Physics

```
add149d0…  src/game3d/physics/PhysicsConstants.js
08a8bf85…  src/game3d/gameplay/TurnController3D.js
d370c7dd…  server/game/ServerPoolSimulation.js
0cff9e29…  physics+gameplay tree digest
```

---

## 2. The twelve questions

| # | question | answer |
|---|---|---|
| 1 | Is `(provider, external_id)` the actual financial evidence identity? | **YES** — the unique index on **both** tables, and the join predicate in **every** evidence query |
| 2 | Can provider A evidence satisfy provider B? | **NO** — proved through the real sweep on persisted rows, in both directions |
| 3 | Can provider A and B share an external ID safely? | **YES** — permitted deliberately; migration 008 says so in prose, and neither satisfies the other |
| 4 | Can one event be attributed to another user's evidence? | **NO** |
| 5 | Can one event be attributed to another event's evidence? | **NO** |
| 6 | Can duplicate processing create duplicate financial effect? | **NO** — 23505, serially and concurrently |
| 7 | Can operational discrepancy resolution affect provider evidence? | **NO** |
| 8 | Can an operational finding create financial attribution? | **NO** |
| 9 | Are no-FK relationships protected by sufficient existing controls? | **MEASURED — see §6.** Nine of eleven risks carry a real control; two are `NONE`, both deliberate, both reachable only outside the application, and both leave a CRITICAL finding rather than silence |
| 10 | Did CP261 add any financial capability? | **NO** |
| 11 | Is the money rail still closed? | **YES** |
| 12 | Is financial disposition still undefined? | **YES** — `FINANCIAL_DISPOSITION_NOT_CONFIGURED` |

---

## 3. Phases 1–2 — the identity rule, as actually enforced

### The columns

| | payment_events | wallet_transactions |
|---|---|---|
| `provider` | `VARCHAR(30) NOT NULL` | `VARCHAR(30)` **nullable** |
| `external_id` | `VARCHAR(255) NOT NULL` | `VARCHAR(255)` **nullable** |
| unique index | `(provider, external_id)`, **not partial** | `(provider, external_id)` **WHERE external_id IS NOT NULL** |

Same types, same widths — an identity cannot be truncated
crossing from one table to the other. The nullability asymmetry
is deliberate: the ledger carries internal rows with no external
identity, and a CHECK forbids a half-identity
(`external_id` without `provider`).

### Normalisation — asymmetric, and documented as such

| field | treatment | consequence |
|---|---|---|
| `provider` | `trim()` **and** `toUpperCase()` | **case-INSENSITIVE** |
| `external_id` | `trim()` **only** | **case-SENSITIVE** |
| `currency` | `trim()` + `toUpperCase()` | pinned to USDT |
| `network` | `trim()` + `toUpperCase()` + **`slice(0,30)`** | truncated, not rejected → **not an identity field** |

The source states the reason for the asymmetry: *"Trimmed but
NOT case-folded. A provider's transaction id is an opaque token
and some rails are case-sensitive; folding it could collapse two
distinct payments into one identity and silently discard the
second."*

Both bounds **reject** rather than truncate (30 and 255, exactly
the column widths), so validation can never accept something the
database would silently shorten.

### Cases A–E, executed

| case | outcome |
|---|---|
| **A** `(A, X)` twice | second **refused, 23505**; one row survives |
| **B** `(A, X)` and `(B, X)` | **permitted**; two distinct rows |
| **C** three concurrent `(A, X)` | **one** row; two losers refused 23505 by the database |
| **D** same provider, different ids | permitted, two events |
| **E** different provider, different ids | permitted, distinct |

Uniqueness is **DATABASE-enforced on the pair**, on both tables.
Nothing is missing, so **CP261 adds no migration.**

---

## 4. Phase 3 — the central proof, on the real path

Two CREDITED events share one external id under two providers,
with two different beneficiaries.

| state | provider A event | provider B event |
|---|---|---|
| no evidence | reported | reported |
| evidence `(A, X)` only | **cleared** | **still reported** |
| evidence `(B, X)` only | **still reported** | **cleared** |
| both present | cleared | cleared |

The last row is the non-vacuity: D4 and D6 are provider
isolation, not a reconciler that never clears. **A duplicate here
would have been a lost payment** — provider B's transaction
silently discarded as already-seen.

Section V repeats the whole question through
`ingestPaymentEvent`, the only module in the repository that
inserts into `payment_events`: redelivery is `DUPLICATE`, a
different provider is `ACCEPTED`, `rail_a` folds onto `RAIL_A`,
`  X  ` trims onto `X`, and an upper-cased external id is a
**different payment**.

---

## 5. Phases 4–8 — joins, intent, ledger, matrix, normalisation

**The join census: seven joins, six SAFE, one UNREACHABLE, zero
INSUFFICIENT, zero AMBIGUOUS.** Every join crossing the
event/ledger boundary carries **both halves** of the pair —
measured by counting predicates in the SQL, and by confirming
each `external_id` equality has a `provider` equality in the
preceding 90 characters. The joins that do *not* carry the pair
join by a **primary key** instead, which is stronger.

**Phase 5's structural discovery.** The event/intent relationship
is **not** by `(provider, external_id)`. It is by **hashed
reference**, and `deposit_intents` carries **neither a provider
nor an external id column**. Two of the brief's five cases are
therefore **unbuildable**, and CP261 reports that rather than
fabricating a fixture the schema cannot express — with the
positive consequence stated: cross-provider attribution *cannot*
occur on the intent side, because the provider domain is not an
input to that lookup at all.

**Phase 6, one mutation at a time:**

| mutation | result |
|---|---|
| provider substituted | **NO MATCH** |
| external id substituted | **NO MATCH** |
| ledger row type substituted | **NO MATCH** |
| user substituted | **MATCHES** — the orphan join carries no user predicate; the user question belongs to the **intent comparison** |
| amount substituted | matches the orphan join, **rejected** by the amount check |
| asset substituted | **NOT EXPRESSIBLE** — the ledger has no currency column |
| network substituted | **NOT EXPRESSIBLE** — the ledger has no network column |

Recording *which control owns which question* is the point: no
single join does everything, and pretending otherwise would have
produced a false sense of coverage.

**Phase 8's ambiguity finding.** Unicode confusables are **not**
folded: Cyrillic `А` and Latin `A` stay distinct. That is safe
here for a specific reason — two confusable strings produce two
**different** identities, so the failure mode is a duplicate
**visible to reconciliation**, never a silent merge of two
payments into one.

---

## 6. Phase 15 — the no-FK compensating control audit

Eleven risks, each classified by the layer that actually prevents
it.

| risk | layer | control |
|---|---|---|
| orphan financial row | RECONCILIATION | `DEPOSIT_LEDGER_WITHOUT_EVENT`, CRITICAL |
| orphan event | RECONCILIATION | `DEPOSIT_CREDITED_WITHOUT_LEDGER`, CRITICAL |
| cross-user attribution at credit time | APPLICATION | beneficiary read from the intent under `FOR UPDATE`; the envelope's payer is ignored |
| cross-user attribution after the fact | RECONCILIATION | `DEPOSIT_USER_MISMATCH`, CRITICAL |
| duplicate attribution (double credit) | **DATABASE** | unique index; 23505 unwinds the whole credit transaction |
| duplicate event ingestion | **DATABASE** | unique index on the pair |
| cross-provider attribution | RECONCILIATION | every evidence join carries both halves |
| incorrect external-id matching | TRANSACTION | the ledger identity is **copied verbatim** from the stored event inside the same transaction — never re-derived, and never re-normalised |
| financial double counting | TRANSACTION | credit runs on the sweep's client; a 23505 rolls it all back |
| **user row deleted under a ledger row** | **NONE** | no FK on `wallet_transactions.user_id` |
| **provider case drift via a raw write** | **NONE** | normalisation is an ingestion-layer control |

Both `NONE`s were **measured, not assumed** — the delete really
succeeds, and `rail_a` really can sit beside `RAIL_A`. Both are
then bounded:

- the orphaned ledger row is still reported as a **CRITICAL**
  finding, so money is never lost quietly;
- the convention is **deliberate and documented** — migration 002
  records that no money table carries a user FK, and 008 declines
  to change that unilaterally;
- the case-drift gap is **reachable only by direct database
  access**, because the only production creator of
  `payment_events` is the ingestion path, which normalises — and
  zero events have ever been credited while the rail is closed.

**No migration was added.** The brief's instruction was explicit,
and nothing measured here demonstrates a production integrity gap
that a constraint would close.

---

## 7. The mutation campaign

**65 designed, 65 killed, 0 survivors, 0 invalid, 0 unclassified
crashes**, across the eight required families.

The first pass left **22 survivors and 7 crashes**. They fell
into five groups:

| group | the hole |
|---|---|
| **Vocabulary read, never pinned** | `RESOLVED` could start meaning `FINANCIALLY_SETTLED`, the ledger's `AVAILABLE_MISMATCH` could start meaning `FINANCIALLY_RESOLVED`, `NO_LEDGER` could start meaning `BALANCED`, severities could drop to `INFO` — all invisible, because the suite used these constants everywhere and pinned them nowhere. Now pinned **by key and by value**. |
| **Store guards never exercised** | the suite reached `openDiscrepancy` only on the happy path. Restored with CP258's observable: which control refused, told apart by **whether any SQL was issued**. |
| **Predicates that only bite on the right data** | a `CREDITED` predicate is invisible unless you build a `FAILED` fixture; a per-intent join is invisible unless two intents exist; a cross-user leak is invisible while **every financial assertion is scoped to one user**. That last one is the sharpest: correct scoping for isolating a property had silently removed the only case that could detect a global leak. |
| **Database CHECKs never exercised** | negative and zero amounts, negative attempt counts, the append-only trigger and the audit FK. |
| **The ingestion path's own failure modes** | its bounds must match the columns exactly, and its duplicate handler must recognise **its own index by name** so a 23505 from some other constraint is never reported as idempotent success. |

### Two mutants that were INVALID, and were redesigned

`JN07` first removed the `$1` parameter its query still bound —
a statement that cannot execute is not a behaviour change. It was
redesigned twice: once to keep the parameter (which proved
**equivalent**, since scoping to one user makes `inScope[0]` that
user), and finally to attack the **grouping**, where the leak
actually lives. It now dies against a global two-wallet scan.

### The fixture-write hazard, and the fix

Seven mutants crashed. Tracing them exposed a hazard this chain
had only met on the **read** side: a mutant that weakens a CHECK
or narrows an index makes a **fixture INSERT** throw, the suite
explodes, and the harness records `CRASH_NOT_KILL` — the mutant
escaping through the setup rather than through the assertions.

Fixture writes now **fail soft**: a fixture that cannot be built
records a failure and returns an empty row, and `fixtureFailures
=== 0` turns "the mutant broke my setup" into a countable kill. A
`raw: true` escape hatch keeps the deliberate-refusal tests
honest, so an intended 23505 is never miscounted as a broken
fixture. The same treatment was applied to the real ingestion
path, where any escape other than a recognised duplicate is now
caught and named.

**No crash was ever counted as a kill**, and the suite still
carries no `catch` around its body, so a genuine crash prints no
tally.

---

## 8. The build, reported honestly

`npm run build` **fails in this sandbox**, identically to CP258,
CP259 and CP260:

```
Error: [lightningcss minify]
  Cannot find module '../lightningcss.linux-x64-gnu.node'
```

Only `lightningcss-win32-x64-msvc` is installed — the dependency
tree was installed on Windows, and this is a Linux sandbox.
`npm run build` is a client-side Vite build over `src/`; CP261
added one file under `server/tests/`. **No dependency was altered
to manufacture a pass.**

---

## 9. Regression

**212 suites, 0 failures**, 21 491 assertions passed, 52 skipped.
Three tournament suites `SKIP` as they always have.
`databaseTest.js` prints no tally by design.
`DepositEventLifecycleTest` reported `NOTALLY exit=1` under
sustained load and returned **327 passed, 0 failed** on re-run —
a load artifact of running 212 suites back to back, not a
regression; CP261 changed one test file and no production source.

Named predecessor suites, all green: CP246 113, CP247 86,
CP250 310, CP252/CP254 (deposit lifecycle) 327, CP256 373,
CP257 325, CP258 363, CP259 356, CP260 349, CP261 299.

---

## 10. Final posture

```
deposit rail                 = NOT_ENABLED
depositRail                  = NOT_CONFIGURED
depositNetwork               = NOT_CONFIGURED
providers assessed/eligible  = 0 / 0
supported deposit/payout net = 0 / 0
address validators           = 0
payout dependencies satisfied= 0 / 8
provider submissions         = 0
external payout calls        = 0
commerciallyMoneyRailReady   = false
isAnyMoneyMovementEnabled()  = false
financial disposition        = FINANCIAL_DISPOSITION_NOT_CONFIGURED
PAYMENT_WEBHOOK_SECRET       = unset
migrations                   = 33
```

No provider SDK and no blockchain RPC in the dependency tree —
measured against `package.json`, not assumed. **`RAIL_A` and
`RAIL_B` are strings in a scratch database, not configured
rails.** No column anywhere in the schema matches `%financial%`;
the discrepancy lifecycle is still exactly three states.

---

```
(provider, external_id)
        ↓
financial evidence identity
        ↓
financial reconciliation

operational discrepancy
        ↓
operational lifecycle

NO CROSSOVER
```

**CP261 STATUS: PASS — PROVIDER-DOMAIN EVIDENCE ISOLATION SAFE**
