# CP245 — Production Control-Plane Recovery, Orphan Detection and Reconciliation Integration

**Status: PASS**

The question this checkpoint exists to answer:

> If the process, database connection, transaction, audit write,
> authority, approval, handoff or execution lifecycle is
> interrupted — or later becomes inconsistent — can the existing
> reconciliation system detect the inconsistency durably, without
> inventing an activation path?

The answer is yes, for six kinds of inconsistency that were
provoked against a real database before any of them was given a
name; and no, for three more that the schema makes impossible —
which is why they have no code.

Production activation remains `NOT_IMPLEMENTED`. Nothing in this
checkpoint can approve, provision, authorise, execute, resolve or
delete anything.

---

## 1. What CP244 left, and what CP245 did with it

CP244 recorded a **documented gap**: the discrepancy table's only
subject columns were `subject_user_id`, `subject_withdrawal_id`
and CP235's `subject_approval_id`, none of which a control-plane
artifact can use. CP244 therefore refused to build a reconciler
it could not file findings from, and said so.

CP245 closes that gap in the shape CP244's own `RC3` predicted:
a fourth subject, added the way CP235 added the third. CP244's
assertions were **narrowed, not deleted** — each now states what
CP244 measured and what CP245 changed, so a fifth subject shape
appearing without review still turns them red.

CP244's other finding is preserved verbatim: CP239 rethrows an
unrecognised error while CP240/241/242 translate it to
`MALFORMED_REQUEST` — safe, because neither ever claims success,
but inaccurate for a post-commit connection loss. CP245 did not
touch it and did not quietly rewrite the record of it.

---

## 2. Nine candidate findings, provoked before any was named

Every candidate was planted against a migrated scratch database
and the query run, before a code existed for it. Six survived.

### Six that ship, in two tiers

The tier is a fact about the schema, not a judgement about
seriousness.

| Code | Tier | Severity | What it means |
|---|---|---|---|
| `CONTROL_PLANE_REVOKED_UPSTREAM` | OPERATIONAL | HIGH | An eligible handoff, or an approved decision, whose upstream authority is no longer ACTIVE |
| `CONTROL_PLANE_EXPIRED_UPSTREAM` | OPERATIONAL | HIGH | An eligible handoff whose activation authority's term has run out |
| `CONTROL_PLANE_MISSING_AUDIT` | BYPASS | CRITICAL | A handoff or execution with no audit row |
| `CONTROL_PLANE_SCOPE_DRIFT` | BYPASS | CRITICAL | A handoff on a different rail from its decision, or an execution from its handoff |
| `CONTROL_PLANE_ACTOR_DRIFT` | BYPASS | CRITICAL | An execution violating one of the three separations of duties |
| `CONTROL_PLANE_BROKEN_CHAIN` | BYPASS | CRITICAL | An execution naming a decision its handoff does not |

**OPERATIONAL** means reachable with every guard in place: an
authority can be revoked or expire after a handoff was written,
and nothing is wrong with the authority. CP242 already refuses to
execute such a handoff (CP244's RV6 proved it), so it cannot
cause an activation — it is cleanup an operator must see.

**BYPASS** means reachable only with a guard absent. The artifact
could not have been produced by any service, so the question is
not "what broke" but "what else did". Hence CRITICAL.

**Severity is derived from the code and nothing else.** There is
no INFO and no WARNING in this vocabulary: there is no such thing
as a mildly wrong approval authority. A finding that arrives
carrying its own `severity` is refused outright, because a
detector that could be told how alarming its own finding is would
be a detector an attacker could quiet.

### Three that were refused, and why

| Family | Refused because |
|---|---|
| `ORPHAN_*` (five codes) | Every parent edge in the chain is a NOT NULL foreign key. An orphan cannot be written. |
| `INVALID_TERMINAL_STATE` | `pae_outcome_check` and `pae_outcome_is_not_a_success` are CHECKs — which hold on UPDATE as well as INSERT — on a table that refuses UPDATE anyway. |
| `DUPLICATE_LIVE_AUTHORITY` | A partial unique index on each authority table. |

A vocabulary with codes no query can populate would look more
thorough and be less honest. `UNREACHABLE_BECAUSE` records the
reason for each, and section U of the suite re-measures every one
of those guards on every run — so a schema change that removes
one turns the refusal into a visible gap rather than a silent
one.

---

## 3. The fixture asymmetry, and the exclusion

The two directions of "an artifact and its audit go together" are
not enforced the same way:

- audit → artifact: a NOT NULL foreign key. Declarative.
- artifact → audit: the service's transaction. SQL cannot demand
  that a child row exist.

So a row written around a service — by a fixture, a restore, a
migration — has no audit, and CP244's own suite writes several on
purpose. A reconciler that called every one of them an incident
would be a generator of false alarms.

The answer is **not** an environment check, a caller flag or a
name pattern; all three are things an accident or an attacker can
set. It is an explicit list of artifact ids, and:

- **explicit** — an array of ids, never a pattern
- **narrow** — ids only; no kinds, no environments, no wildcards
- **structural** — non-UUIDs are dropped, so `"*"` or
  `"' OR 1=1"` excludes nothing
- **incapable of covering production** — the SQL reads
  `AND (h.environment = 'PRODUCTION' OR NOT (h.id = ANY($2)))`,
  so a PRODUCTION artifact cannot be excluded at all

A caller that passes nothing gets every finding, which is what
the tick does.

---

## 4. A sweep that could not look says so

The rule the outcome vocabulary exists to enforce: **a detector
that could not look must never be reported as a detector that
found nothing.**

| Outcome | Conclusive | Means |
|---|---|---|
| `NO_FINDINGS` | yes | Every detector ran, every write landed, nothing found |
| `FINDINGS` | yes | Every detector ran, every write landed, something found |
| `PARTIAL_FAILURE` | **no** | Some detectors ran and some threw |
| `PERSISTENCE_FAILURE` | **no** | Findings were detected and at least one could not be written |
| `DATABASE_UNAVAILABLE` | **no** | The connection was lost, or no detector ran at all |

The precedence is: lost connection ▸ persistence failure ▸
detector failure ▸ findings ▸ none. Section E walks the entire
2×3×3×3×3 cross product — 162 points — and section J proves each
of the five outcomes is produced by a real run against real
PostgreSQL rather than asserted from the vocabulary.

A connection lost **part way through** a run is
`DATABASE_UNAVAILABLE`, not `PARTIAL_FAILURE`: "some of it is
fine" is not a thing a sweep may say about a database that went
away. Six connection-loss error codes are treated that way, and
an ordinary SQL error is deliberately not.

---

## 5. What was built

| File | Lines | What it is |
|---|---|---|
| `database/migrations/032_control_plane_discrepancies.sql` | 298 | Two nullable columns, a widened type CHECK (15 → 21 codes), a rewritten subject-shape CHECK, one BEFORE INSERT trigger, one partial index |
| `server/reconciliation/ControlPlaneRecoveryContract.js` | 594 | Pure. No imports, no database handle, no clock. Vocabulary, tiers, derived severity, the screen, the key, the outcome algebra |
| `server/reconciliation/ControlPlaneRecoveryReconciliation.js` | 558 | Nine SELECT-only detectors and the sweep. Writes through the existing store and nothing else |
| `server/tests/ControlPlaneRecoveryReconciliationTest.js` | 4,991 | 272 assertions against real PostgreSQL |

And the minimal extensions: two columns added to the existing
discrepancy store's `PUBLIC_COLUMNS` and INSERT, and a third
sweep call inside the existing reconciliation tick.

### What was deliberately not built

No second discrepancy table. No `ControlPlaneDiscrepancyStore`.
No second reconciler, scheduler, audit chain or timer — the
`setInterval` count in `server/server.js` is unchanged at two,
and the control-plane sweep runs in the same tick as the ledger
and approval-drift sweeps. No index beyond the one the operator's
"what is open against this artifact" query needs. No new
dependency. No environment bypass. No HTTP route.

### The polymorphic subject's integrity

A subject that can name any of four tables cannot be a foreign
key. It is a BEFORE INSERT trigger instead, which resolves the id
against the table its discriminator names and refuses anything
that resolves to nothing — including a handoff id declared as an
execution. That is the FK a polymorphic column cannot declare.

Two measured PostgreSQL facts shaped the tests here: a BEFORE
INSERT trigger fires **before** CHECK constraints, so several
clauses of the shape CHECK are unobservable on INSERT and are
asserted on UPDATE instead; and the trigger is INSERT-only, which
CP243 measured as true of every `needs_*` trigger in this
repository. The suite states that limit rather than hiding it.

---

## 6. Detection is not authorisation

The sentence is CP243's and is repeated in the contract verbatim,
because the temptation this module creates is precisely the one
it forbids: a process that can **see** a broken chain is a
process someone will eventually ask to **fix** one, and the fix
for a broken activation chain is an activation.

- A finding grants nothing — not an approval, not a provisioning
  right, not an execution. It writes a row an operator reads.
- A disappeared finding is **not** automatically resolved. CP236's
  rule holds: detection and resolution are separate authorities,
  and resolution is a human act through the existing review
  service.
- The review path is the existing one, unchanged: `actorId` first
  and separate, `authority` third and separate, so neither can
  arrive inside a request payload.
- `RECONCILIATION_OPERATOR` remains the only grantable authority.
  No "recovery operator" exists.
- Reviewing a control-plane finding creates no authority, no
  decision, no handoff and no execution.

---

## 7. Mutation testing

**78 mutants. 78 killed.**

| Group | Count | What they attack |
|---|---|---|
| A | 12 | The outcome algebra — precedence, thresholds, defaults |
| B | 7 | Derived severity and tier |
| C | 13 | The screen — inherited properties, forbidden fields, shapes, bounds |
| D | 5 | The deterministic key |
| E | 6 | The exclusion — narrowness, bounds, the production guard |
| F | 11 | The nine detectors' SQL |
| G | 13 | The sweep's bookkeeping and error handling |
| H | 10 | Migration 032 |
| I | 1 | The store's caller-key branch |

Sixty-eight died against the suite at 252 assertions. The ten
that lived were all examined rather than waved away:

**Six were real gaps**, now closed by assertions that did not
exist before — an unknown code's tier, the subject id's case
normalisation, a connection lost part way through a run, the run
limit's bounds, a non-array exclusion short-circuiting the sweep,
and the shape CHECK's discriminator clause under UPDATE.

**Four are equivalent**, and each is pinned structurally with its
reason proven separately rather than quietly dropped:

| Mutant | Why the mutated code cannot behave differently |
|---|---|
| B07 (caller-supplied severity) | `severity` is a forbidden field; a finding carrying one is refused before any derivation runs |
| F02 (`<=` vs `<` on expiry) | The two differ only for an authority whose expiry equals the sweep's clock to the microsecond |
| F07 (`IS DISTINCT FROM` vs `<>`) | Both `decision_id` columns are NOT NULL — measured, not assumed — so neither side can be NULL |
| G08 (swallowing a thrown detection) | Detection does not throw; every detector is inside its own try |

Contorting the suite to "kill" an equivalent mutant would mean
asserting something untrue about the system.

---

## 8. Verification

| Check | Result |
|---|---|
| CP245 suite | **272 assertions, 0 failed**, real PostgreSQL |
| Full regression | **195 suites, 16,088 assertions passed, 0 failed**, 52 pre-existing skips in 3 tournament suites |
| Mutants | 78 run, 78 killed |
| `npm audit` | **0 vulnerabilities** |
| `ProductionGateTest`, `NODE_ENV` unset | 33/33 |
| `ProductionGateTest`, `NODE_ENV=test` | 32/1 — the known harness artifact, reported separately as always |
| `npm run build` | **ENVIRONMENT_BLOCKED** — `node_modules` was installed on Windows; lightningcss has no Linux binary here. Not claimed as passing. |

The regression was executed in index chunks rather than one
`npm test` invocation, because the sandbox caps a single command
at about 175 seconds and the full run takes about four and a
half minutes. The same suites were discovered the same way and
the same exit-code convention was honoured; nothing was skipped
or excluded beyond `databaseTest.js`, which the project's own
runner excludes.

### Bindings narrowed, never deleted

Nine pre-existing assertions named a world that CP245 changed.
Each was widened with the reason written down:

- Eight migration inventories gained `032_control_plane_discrepancies.sql`
- `ScratchDatabaseTest`'s index inventory gained the one partial index 032 adds
- `ProductionActivationExecutionTest`'s import allowlist gained this suite, which reads the execution **contract** only
- CP244's `RC2`–`RC5` and `DB1` now state what CP244 measured and what CP245 changed

---

## 9. Standing posture, after all of it

Measured at the end of the suite and compared byte-for-byte with
the same measurement taken before any of it ran:

- 6 known networks, **0 supported**
- **0** registered validators, **0** production validators
- Deposit rail **NOT_ENABLED**, withdrawal rail **NOT_ENABLED**
- Compliance policy **NOT_CONFIGURED**
- Production activation execution **NOT_IMPLEMENTED**, and no
  success value exists in its vocabulary
- **0** production authorities, decisions, handoffs and executions
- `RECONCILIATION_OPERATOR` the only grantable authority
- Physics untouched: `FIXED_TIMESTEP = 1/480`,
  `MAX_STEPS_PER_FRAME = 16`, `REST_SPEED = 0.02`,
  `REST_STABLE_TIME = 0.28`
- One reconciliation timer pair, unchanged
- Migration 009 still absent, deliberately

Nothing was staged and nothing was committed.

---

## 10. What this checkpoint does not claim

- It does not claim production activation is closer. It is
  `NOT_IMPLEMENTED`, and detecting a broken chain does not
  authorise building one.
- It does not claim the detectors are complete. Nine queries over
  four tables is what the measurement supported; a tenth would
  need the same treatment — provoke it first, name it second.
- It does not claim the BEFORE INSERT trigger guards UPDATE. It
  does not, CP243 measured why, and the suite says so.
- It does not claim `npm run build` passes. It cannot be run in
  this environment and was not run.
