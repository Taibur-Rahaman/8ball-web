# CP246 — Control-Plane Reconciliation Integrity, Recurrence and Long-Run Recovery

**Status: PASS**

CP245 proved that six reachable control-plane inconsistencies can
be detected and durably recorded. It proved it about **one sweep
at a time**.

CP246 asks the question an operator actually lives with: does
that behaviour stay correct across hundreds of sweeps, while
authorities change state, findings come and go, humans resolve
things, detectors fail, writes fail, and the database restarts
underneath it?

It does. This document records what was measured, including the
three places where the measurement contradicted the brief's
assumptions.

---

## 1. The lifecycle, as it actually is

The state machine below was established by **running it against
real PostgreSQL before a single assertion was written**. It
agrees with the brief in shape and differs in vocabulary; the
vocabulary here is the repository's.

```
NOT_FOUND ──────────────▶ OPEN                first detection INSERTs
OPEN ───────────────────▶ OPEN                re-detection bumps
                                              observation_count and
                                              last_observed_at.
                                              SAME ROW. opened_at
                                              never moves.
OPEN ───────────────────▶ ACKNOWLEDGED        an operator, via CP236
ACKNOWLEDGED ───────────▶ ACKNOWLEDGED        re-detection bumps the
                                              SAME row. ACKNOWLEDGED
                                              IS LIVE.
ACKNOWLEDGED ───────────▶ RESOLVED            an operator, via CP236
RESOLVED ───────────────▶ (nothing)           terminal. A re-acknowledge
                                              is refused with
                                              INVALID_TRANSITION.
RESOLVED + recurrence ──▶ a NEW OPEN row      its own opened_at, its own
                                              observation_count, the SAME
                                              discrepancy_key.
```

One partial unique index decides all of it, in migration 016:

```sql
CREATE UNIQUE INDEX idx_reconciliation_discrepancies_live
    ON reconciliation_discrepancies (discrepancy_key)
    WHERE status <> 'RESOLVED';
```

That single predicate is why a second concurrent sweep cannot
open a duplicate — the database refuses the insert and the store
treats 23505 as "already live" — and why a resolved finding that
comes back gets a new row rather than an edited one.

**Column names, measured not assumed:** `opened_at`,
`last_observed_at` and `observation_count`. Not `first_seen` /
`last_seen`.

---

## 2. Three places the measurement contradicted the assumption

### A finding can almost never "disappear"

The brief's case E assumes a finding can stop being true. Only
**two of the seven planters** can arrange that, and both are
`MISSING_AUDIT` — because the repair is *additive*, writing the
audit row a human would write.

The other five cannot be un-made at all, and each is blocked by a
guard an earlier checkpoint put there deliberately:

| Finding | Why it cannot be un-made |
|---|---|
| `REVOKED_UPSTREAM` | **CP243's migration 031**: "a revoked activation authority cannot be resumed". Revocation is terminal in the *database*, not merely in the service. A first draft tried a raw UPDATE and PostgreSQL refused it. |
| `EXPIRED_UPSTREAM` | CP238 made an authority's holder, scope and term immutable. |
| `SCOPE_DRIFT` | `production_activation_scope_is_frozen()`. |
| `ACTOR_DRIFT` | The execution is a written row, and CP245 forbids deleting one. |
| `BROKEN_CHAIN` | Same. |

The suite reports this rather than skipping it, and section R-E3
re-proves the revocation guard by attempting the restore and
catching the refusal.

### The alert policy already exists — and its gap is deliberate

The brief said not to invent a policy. There is one, and it is a
**state-transition** policy:

| Signal | When | Measured |
|---|---|---|
| `RECONCILIATION_UNRESOLVED` | a NEW discrepancy was OPENED | 100 completed runs that opened nothing emit **nothing** |
| `RECONCILIATION_PERSISTENCE_FAILURE` | consecutive failures that are **powers of two** | 100 consecutive failures produce **7** signals, 93 suppressed |
| `RECONCILIATION_RECURRENCE` | never | `RECURRENCE_THRESHOLD` is `null` |

The recurrence signal is defined and **never emitted**, because
CP189 recorded that no threshold has been agreed anywhere in this
repository and "a number nobody chose is worse than none". CP246
did not invent one. The evidence such a threshold would need —
`observation_count`, `last_observed_at` — is already stored, so
whichever checkpoint makes that product decision has the data
waiting. The transport remains `NOT_CONFIGURED`.

### The brief's "reconciliation timer" does not exist

There is no reconciliation timer. There are two `setInterval`
calls in `server.js` — the reaper and the abandonment worker —
and reconciliation rides the reaper's modulo. CP246 asserts that
shape rather than the assumed one.

---

## 3. What was proven

### The recurrence matrix — 7 planters × 10 cases

Every one of the six reachable codes, asserted **per case and per
code** (section RX) so a failure names the finding rather than
"something in the matrix":

- **absent** before the break, over the same subject kind the positive uses
- **appears** once, OPEN, with the derived severity and the deterministic key
- **again** → no duplicate live row; same id, count 2
- **persists** 14 runs → one row, count 14, `opened_at` frozen, `last_observed_at` moving
- **disappears** (where possible) → detected no longer, row left **OPEN**. No automatic resolution
- **resolved** by a human → RESOLVED, stamped with who and why
- **returns** → a **new row**, same key, own id

Plus the three identity-confusion cases: one subject losing one
finding and gaining another (two keys, not one edited row); two
findings coexisting on one subject and resolving independently;
two subjects sharing a code without sharing a row.

### The long run — 120 sweeps against real PostgreSQL

With a scripted history: a steady subject, one that breaks at run
20 and is repaired at 45, one introduced at run 60, one resolved
by a human at run 70, a detector failure at 85, a persistence
failure at 95 and a lost database at 105.

- the steady subject has **one** live row after 120 runs, observed 100+ times, `opened_at` untouched
- the **only** row that reached RESOLVED is the one a human resolved
- the repaired subject — swept 75 more times after it stopped being a finding — is **still OPEN**
- the latecomer has ~60 observations, not 120
- exactly **three** inconclusive runs: the three that were injected
- live row count bounded by subjects (4), not by sweeps (120)

### Concurrency — four OS processes, not four promises

A child script with its own pool, spun to a shared wall-clock
gate. Two children racing one finding: **exactly one opened it**,
the other saw it, neither reported a persistence failure, the
counter reads 2. Four children: still one row, counter 4, one
opener and three losers. Zero duplicate live keys across the
entire suite.

### The operator-resolution race, all four orderings

Detection→resolution, resolution→detection, a sweep landing
*between* acknowledge and resolve, and a sweep running
*concurrently* with the resolution. In every case the resolved
row's metadata is byte-identical to what the human left, and a
stale compare-and-set is refused. The detector has no path to
resolve anything — proven lexically (no resolution function
named, no UPDATE in its SQL) and by counting: RESOLVED rows
equals RESOLVE audit rows exactly.

### Detector and persistence failure

Each of the **nine detectors failed individually**, by refusing
the one statement that belongs to it. Every one produces
`PARTIAL_FAILURE` with eight run and one named, no error text on
the surface. A connection-loss code on one detector produces
`DATABASE_UNAVAILABLE` instead — and an ordinary SQL error
deliberately does not.

**A detector that cannot inspect its domain never reports that
domain as clean**: with the handoff-audit detector down, a
handoff that *has* no audit is absent from an inconclusive run,
and the same subject is found the moment the detector works
again.

Persistence failure was injected at INSERT, UPDATE and the review
path. No false clean run, no raw PostgreSQL error on any surface,
and the next sweep re-detects what was lost — which is what makes
losing a write safe.

### Database restart

A real `pg_ctl restart`. The finding survives as the **same row**
— same id, key, `opened_at` and count. Nothing was resolved
during the outage. Migrations intact, operator route working,
and the sweep after a post-restart resolution opens a new
incident rather than reopening the closed one.

### Schema census and the impossible families

Migrations 001–032 applied to a **virgin database**, then every
structure the detectors depend on counted: 8 tables, 21 type
codes, 2 subject columns, 4 structural guards, 20+ foreign keys,
append-only triggers. A sweep of that empty database is
`NO_FINDINGS`, conclusively.

The three impossible families were re-attempted and re-refused.
`IM6` additionally drops the execution-outcome constraints inside
a rolled-back transaction to show the guards are real objects
that *can* be dropped — i.e. that `IM2` is testing something.

### Security

Seventeen hostile inputs, each asserted individually **and by
refusal reason** — an inherited property is refused *as* an
inherited property, not incidentally as an unknown code. No
prototype polluted, nothing written, and a forged row inserted
directly at the table is still refused by the resolution trigger.

### Production non-interference

The import graph reachable from the sweep is **walked**, not
listed. Not one of twelve activation entry points is called
anywhere in it; no activation module is imported; no
`INSERT/UPDATE/DELETE` names a `production_` table. The fixtures
are structurally test-only — under `server/tests/`, imported by
nothing outside it.

---

## 4. Mutation testing

**61 mutants. 59 killed behaviourally. 2 equivalents pinned.**

| Group | Count | Attacks |
|---|---|---|
| I | 7 | Finding identity — each part of the key, normalisation, determinism |
| RC | 8 | Recurrence — the partial index, the bump, `opened_at`, automatic resolution |
| D | 8 | Detection — silencing, inverting, skipping, failure→empty |
| P | 9 | Persistence — skipped writes, swallowed errors, the caller key |
| CO | 2 | Concurrency — 23505 handling, the bump's predicate |
| F | 7 | The failure algebra — every outcome made unreachable in turn |
| SE | 10 | Security — inherited properties, trusted severity, leaked errors |
| PR | 6 | Production safety — the production exclusion guard, the authority contract |
| AL | 4 | Alerts — the invented threshold, the backoff, the transport |

Forty-seven died against the suite at 302 assertions. Of the
thirteen survivors, **eleven were real gaps** — now closed by
section MU, which added assertions that did not exist before:

the screened finding's own case; the key builder's guard when
called directly; that a re-observation never touches a resolved
row; that the *store* reports `PERSISTENCE_FAILURE` in its own
words; that a caller-supplied key must carry the `discrepancy::`
namespace; **that a row the database refuses is SKIPPED rather
than counted as a lost write** (CP190's distinction between "the
finding is bad" and "the store is broken"); the run limit's
bounds; each hostile input's *reason*; the shape CHECK's
discriminator under UPDATE; the authority contract; and the run
classification.

The two equivalents are pinned with the reason proven:

| Mutant | Why it cannot behave differently |
|---|---|
| **D01** — an unread field added to a detector | The sweep reads exactly five properties off a detector — measured, a first attempt guessed four — and the table is frozen |
| **SE04** — a caller-supplied severity read | `severity` is a forbidden field; a finding carrying one is refused before any derivation runs |

---

## 5. Verification

| Check | Result |
|---|---|
| CP246 suite | **325 assertions, 0 failed**, real PostgreSQL |
| Full regression | **196 suites, 16,413 assertions passed, 0 failed** |
| Skips | 52, in 3 tournament suites — pre-existing, unchanged |
| Mutants | 61 run, 59 killed, 2 equivalents pinned |
| `npm audit` | **0 vulnerabilities** |
| `ProductionGate`, `NODE_ENV` unset | **33/33** |
| `ProductionGate`, `NODE_ENV=test` | 32/1 — the known harness artifact, reported separately as always |
| Production preflight | FAILS on one configuration finding: `PAYMENT_WEBHOOK_SECRET` is unset **in this sandbox**. An environment fact, not a code regression — CP246 changed no configuration |
| `npm run build` | **ENVIRONMENT_BLOCKED** — `node_modules` is a Windows install; lightningcss has no Linux binary here. Not claimed as passing |

The `TournamentRestartRecoveryE2ETest` teardown race CP244
documented did **not** reappear.

The regression ran in index chunks rather than one `npm test`
invocation, because the sandbox caps a single command at about
175 seconds and the full run takes over four minutes. The same
suites were discovered the same way and the same exit-code
convention honoured.

### Bindings narrowed, never deleted

One pre-existing assertion named a world CP246 changed:
`ProductionActivationExecutionTest`'s `X17` import allowlist
gained `ControlPlaneRecoveryLongRunTest.js`, which imports the
execution **contract** only, read-only, for its closing
NOT_IMPLEMENTED assertion. The reason is written into the
allowlist beside the entry.

---

## 6. What was built

| File | Lines | What it is |
|---|---|---|
| `server/tests/ControlPlaneRecoveryLongRunTest.js` | 5,404 | 325 assertions across 23 sections |
| `server/tests/support/controlPlaneFixtures.js` | 328 | The chain builders CP245 proved, extracted so a second suite uses them rather than a second, subtly different copy |

**No production module was changed.** CP246 is a test
checkpoint: it examines the two modules CP245 shipped and the
schema they rest on, and adds no migration, no timer, no
scheduler, no store and no dependency.

---

## 7. Standing posture, after everything

Measured at the end of the suite and compared byte-for-byte with
the same measurement taken before the first sweep:

- 6 known networks, **0 supported**
- **0** registered validators, **0** production validators
- **0** providers, **0** provider credentials
- Deposit rail **NOT_IMPLEMENTED**, withdrawal send **NOT_IMPLEMENTED**
- Compliance policy **NOT_CONFIGURED**, jurisdiction allowlist empty
- **0** production provisioning authorities, approval authorities, approval decisions, activation handoffs and activation executions
- Every execution outcome in the table is `REFUSED` or `NOT_IMPLEMENTED`
- No automatic discrepancy resolution — every RESOLVED row names a human and has a matching review-audit row
- Two `setInterval` calls, both named, neither a reconciliation timer; no second scheduler
- Physics untouched: `FIXED_TIMESTEP = 1/480`, `MAX_STEPS_PER_FRAME = 16`, `REST_SPEED = 0.02`, `BALL_FRICTION = 0.18`, `BALL_RESTITUTION = 0.94`, `REST_STABLE_TIME = 0.28`
- Alert transport **NOT_CONFIGURED**

Scratch findings exist by the dozen. That is the suite working;
`PS7b` asserts they are there, so `PS7` is not a count over an
empty database.

Nothing was staged and nothing was committed.

---

## 8. What this checkpoint does not claim

- It does not claim production activation is closer. It is
  `NOT_IMPLEMENTED`, and detecting a broken chain does not
  authorise building one.
- It does not claim production-scale behaviour. 120 sweeps and
  four processes against a scratch database is what was run.
- It does not claim an alert policy for recurrence. There isn't
  one, deliberately, and CP246 left it that way.
- It does not claim the preflight passes. It fails on one unset
  secret in this sandbox, which is the preflight working.
- It does not claim `npm run build` passes. It cannot run here
  and was not run.
