# CP236 — Approval Drift Operator Review & Resolution Integrity

CP235 can record that an approved money rail has drifted.
CP236 lets a human close that report — and proves that closing it
is not approving anything.

---

## The five words this checkpoint keeps apart

| Word | What it means | Who may do it |
|---|---|---|
| **FINDING** | a machine detected a discrepancy | the CP235 sweep |
| **REVIEW** | a human looked at it | `RECONCILIATION_OPERATOR` |
| **RESOLUTION** | a human recorded that it was handled | `RECONCILIATION_OPERATOR` |
| **APPROVAL** | a production decision about a rail | `PRODUCTION_ACTIVATION_APPROVER` — **not provisioned** |
| **ACTIVATION** | a configuration change to a rail | CP229 — **no caller exists** |

`RESOLVED` is not `APPROVED`.
`ACKNOWLEDGED` is not `APPROVED`.
`APPROVAL_ELIGIBLE` is not `ACTIVATED`.

An operator closing a finding is saying *"I have dealt with this
report"*. They are not saying the integration is approved, the
network is active, or anything may now move money.

---

## Phase 0 — what was already true, established by running it

The existing workflow was audited by driving the **real HTTP
routes against a real PostgreSQL database**, not by reading the
code. Six capabilities were mapped:

```
1-4. read / acknowledge / resolve / review  -> RECONCILIATION_OPERATOR
5.   grant / revoke an authority            -> GRANTABLE = ["RECONCILIATION_OPERATOR"]
6.   approve a production integration       -> NOT_PROVISIONED
     (the capability it would need)         -> PRODUCTION_ACTIVATION_APPROVER
```

Most of the boundary already held:

- unauthenticated read → **401**; a non-operator → **403**
- the actor came from the verified bearer token, never the body
- the lifecycle was one-way and operator-only
  (`OPEN → ACKNOWLEDGED | RESOLVED`, `ACKNOWLEDGED → RESOLVED`,
  `RESOLVED` terminal)
- after a hostile request the production posture was untouched:
  allowlists empty, both rails `false`, zero validators,
  compliance not configured

### Three things did not hold

**1. Hostile authority fields were silently ignored.**
A request carrying `approved: true`, `activate: true`,
`enableDeposit: true` and somebody else's `operatorId` returned
**200 OK**. Nothing was granted — but the sender had no way to
learn their attempt had been *refused* rather than *honoured*,
and neither did the next person to read the handler.

**2. There was no closed resolution reason.**
The only record of *why* a finding was closed was a free-text
note. Prose cannot answer *"how many licensing findings were
closed as false positives last quarter"* — the question that
catches a review process quietly going wrong.

**3. There was no approval-specific refusal code.**
Nothing in the vocabulary said *"you are trying to use a
resolution endpoint to approve something"*.

---

## What CP236 added

### `server/reconciliation/ReviewIntegrityContract.js`

A pure module. No imports, no SQL, no clock, no network — so it
cannot acquire a capability, and `T2b` in
`ReconciliationReviewServiceTest` asserts exactly that.

**`screenReviewRequest(body)`** — runs at the HTTP boundary
**before** the id is parsed and before PostgreSQL is touched, so a
hostile body causes the server to do no work on its behalf and
the refusal cannot double as an oracle for whether an id names a
real finding.

| The body carries… | Refusal | HTTP |
|---|---|---|
| `userId`, `operatorId`, `actorId`, `resolvedBy`, `authority`, `role`, … | `CALLER_SUPPLIED_IDENTITY` | 403 |
| `approved`, `activate`, `enable*`, `signOff`, `waive`, `force`, … | `APPROVAL_AUTHORITY_NOT_PROVISIONED` | 403 |
| `provider`, `network`, `validator`, `credential`, `approvalState`, … | `CONFIGURATION_NOT_AN_OPERATOR_ACT` | 403 |
| `environment`, `env`, `deployment` | `CALLER_SUPPLIED_ENVIRONMENT` | 400 |
| anything else off the allowlist | `UNKNOWN_REVIEW_FIELD` | 400 |
| not an object at all | `MALFORMED_REVIEW_REQUEST` | 400 |

403 is *"you hold the operator capability and what you just asked
for is not within it"*. 400 is *"the request is malformed"*.

It **refuses**; it does not sanitise. Stripping the offending keys
and carrying on is what the route effectively did before, and it
is worse than refusing for the same reason the silent ignore was.

**The accepted allowlist is three fields** — `expectedStatus`,
`note`, `reason` — and every one of them reaches something.
`correlationId` was a candidate and was deliberately left out: the
review service accepts one but only ever puts it in an in-memory
audit object the durable path discards, so accepting it would
recreate the exact fault Phase 0 found.

**`screenResolutionReason({ action, discrepancyType, reason })`** —
asked by the review service, which (unlike the HTTP boundary)
holds the record and therefore knows what kind of finding is
being closed.

### `database/migrations/024_resolution_reason.sql`

One nullable column on the table migration 016 already owns, plus
two CHECKs. No new table, no new index, no new trigger — the same
decision 023 made.

```
FALSE_POSITIVE                        the detection was wrong
REMEDIATED_EXTERNALLY                 genuine, and fixed elsewhere
SUPERSEDED                            a later finding covers it
DUPLICATE                             another open finding describes it
NO_LONGER_APPLICABLE                  the subject is gone
ACKNOWLEDGED_PENDING_EXTERNAL_ACTION  real, waiting on somebody outside
```

There is deliberately **no** `APPROVED`, `ACCEPTED`,
`AUTHORIZED`, `WAIVED` or `SIGNED_OFF`. Each would read, to the
next person, as a decision an operator is not entitled to make —
and the approval capability is still absent from the operator
vocabulary, so no operator is entitled to make one.

`ACKNOWLEDGED_PENDING_EXTERNAL_ACTION` carries the weight the
missing ones would want: the drift is real, somebody else has to
act, and closing the report does not close the problem.

**It is not an authorization mechanism.** Nothing in the
repository branches on this column. It records what happened to a
*report*.

**Two CHECKs, and the second mirrors 016's own rule:**

- `resolution_reason IS NULL OR resolution_reason IN (…)` — the
  closed vocabulary, enforced by the database as well as the code
- `resolution_reason IS NULL OR resolved_at IS NOT NULL` — a
  reason on an unresolved row records a decision nobody took

**Nullable, deliberately.** Every row written before this
migration has no reason and cannot acquire one — backfilling a
value nobody chose would be inventing a review decision. A ledger
finding does not need one either: CP189's workflow is unchanged.

### Where the requirement applies

A reason is demanded **only when an `APPROVAL_*` finding is being
`RESOLVED`**.

- *Acknowledgement* is "I have seen this" and needs no
  justification — demanding one would push operators to skip the
  step entirely.
- *Ledger findings* keep CP189's shape exactly. CP236 hardens the
  approval-drift workflow and has no mandate to change how
  balance mismatches are closed.
- A reason attached to an **acknowledgement** is refused as
  `RESOLUTION_REASON_NOT_EARNED` — its own code, because
  `INVALID_RESOLUTION_REASON` would be a lie: the word was in the
  vocabulary; what was wrong is that an acknowledgement closes
  nothing.

The requirement follows the `APPROVAL_` **prefix**, not a list of
ten strings, so an eleventh category added to migration 023 is
covered without an edit here.

---

## What CP236 did **not** create

- **No new role.** `AUTHORITY` is unchanged;
  `GRANTABLE = ["RECONCILIATION_OPERATOR"]`, still one entry.
- **No approval capability.** `PRODUCTION_ACTIVATION_APPROVER`
  remains absent from the operator vocabulary and is granted to
  nobody.
- **No second resolution framework.** CP187 still performs the
  review; CP186 still owns the state machine.
- **No second audit framework.** CP195's append-only table still
  records every act, with its deterministic key.
- **No second lock system.** CP189's
  `SELECT … FOR UPDATE` + `UPDATE … AND status = $expected`
  is untouched.
- **No second discrepancy system.** One column on the table that
  already holds every finding.

---

## Resolving suppresses nothing

The failure this rules out: an operator closing a finding and the
detector never reporting that rail again.

Proved by running it (suite section **F**):

```
1st discovery       created=true   a new row
2nd, still OPEN     created=false  the same row, observation_count=2
    operator ACKNOWLEDGES, then RESOLVES as FALSE_POSITIVE
3rd, after RESOLVE  created=true   a FRESH row, status OPEN
```

Migration 016's live index is **partial on `status <> 'RESOLVED'`**,
so a recurrence after resolution opens a *new* incident rather
than reopening a closed one. The closed report stays closed and
still says what the operator said; history is added to, never
overwritten.

---

## Immutable history, proved against the database

| Attempt | Outcome |
|---|---|
| `UPDATE reconciliation_review_audit` | `23001` — append-only |
| `DELETE FROM reconciliation_review_audit` | `23001` — append-only |
| `TRUNCATE reconciliation_review_audit` | `23001` — append-only |
| replay the same `audit_key` | `23505` on `idx_reconciliation_review_audit_key` |
| `resolution_reason = 'APPROVED'` | `23514` on the vocabulary CHECK |
| a reason with no resolution | `23514` on `reason_is_earned` |

Every one of the 13 forbidden reason words is refused by the CHECK.

---

## Concurrency, and an honest note about three layers

Two operators acting at once serialise: exactly one acknowledgement
succeeds, exactly one resolution succeeds, one audit row exists,
and one reason is stored — the winner's.

CP189's transition has three defences:

1. `SELECT … FOR UPDATE` — serialise
2. compare the status read under that lock — refuse early
3. `UPDATE … AND status = $expected` — guard the write

Mutation testing found, and this records honestly, that **only (3)
is behaviourally observable.** With the guarded write in place a
lost update is impossible, the loser's `UPDATE` matches zero rows,
and the same `STALE_DISCREPANCY_STATE` comes back by a different
route. Removing (1) or (2) is an **equivalent mutant**, not a gap
in the concurrency assertions.

They are still worth keeping — (1) is what orders the audit insert
inside the same transaction, and is the layer that would carry any
*future* column the transition writes but does not name in its
`WHERE` clause. So rather than contriving a behavioural assertion
that cannot exist, or deleting working CP189 code CP236 has no
mandate to touch, both layers are **pinned structurally** (`G6a`,
`G6b`, `G6c`): the day somebody drops one, the suite fails and
they have to decide to drop it deliberately.

---

## Verification

**`server/tests/ApprovalDriftOperatorReviewTest.js` — 140
assertions, 0 failed**, against real PostgreSQL, driving the real
router over a real socket through the real `express.json` parser,
the real `authenticate` middleware and the real capability gate.

| Section | Covers |
|---|---|
| A (15) | the vocabulary, and what is deliberately absent |
| A-NEW (8) | no new authority, no widened options object |
| B (24) | `screenReviewRequest` in isolation |
| C (15) | whether a reason was owed |
| D (32) | the HTTP boundary end to end |
| E (8) | durable backstops |
| F (6) | no permanent suppression |
| G (10) | two operators at once |
| H (7) | approval independence |
| P-AFTER (15) | production posture unchanged |

**Mutation testing: 45 mutants, 45 killed, 0 survivors.**

Four survivors were found and each exposed a real gap in the
assertions rather than being waved through:

- `own()` replaced by a plain property read survived, because
  nothing read an *inherited* `reason` → **B20b** added
- the frozen-result check covered two of three return paths →
  **B19** widened to all four
- `exposesForbiddenField` was asserted only against a clean
  response, so a detector that always returned `null` would pass →
  **D25a** added, a planted record first
- the service's re-exported reason codes were never compared with
  the contract's, so a second spelling could drift → **C7b** added

---

## Regression and scan

- **186 suites** run against real PostgreSQL. All pass.
  Two suites skip for a pre-existing, documented reason
  (`TournamentLifecycleTest`, `TournamentLiveLifecycleTest` —
  *needs seeded fixtures*).
- **Ten binding inventories fired** when migration 024 arrived and
  when `present()` grew. Every one was **narrowed with a written
  review**, never deleted — that is the inventories working.
- `npm audit --omit=dev` → **0 vulnerabilities**.
- No secret-shaped literal, long hex run, EVM-shaped address,
  bypass flag, control byte or CRLF introduced.

### A pre-existing gap this regression surfaced

`ScratchDatabaseTest` had **three stale inventories** — migrations
022/023/024, the `production_approval_audit` table, and its four
indexes. They went stale at **CP233**, two checkpoints before this
one, and the suite never caught it because it is *skipped* on the
machine those checkpoints ran on: it cannot create a database
there, so assertions 13, 14 and 18b never executed.

**A binding that cannot run is not a binding.** The inventory is
repaired here, three migrations late, by the first regression pass
that had a database able to run it — and the repair is annotated
with why it was needed.

---

## Invariants, after everything above

```
known networks                 6        supported networks        0
registered validators          0        production validators     0
deposit allowlist              []       payout allowlist          []
DEPOSIT_RAIL_IMPLEMENTED       false    WITHDRAWAL_SEND_IMPLEMENTED false
COMPLIANCE_POLICY_CONFIGURED   false    allowed jurisdictions     []
grantable authorities          ["RECONCILIATION_OPERATOR"]
PRODUCTION_ACTIVATION_APPROVER granted to nobody

FIXED_TIMESTEP 1/480   MAX_STEPS_PER_FRAME 16   REST_SPEED 0.02
BALL_FRICTION 0.18     BALL_RESTITUTION 0.94    BALL_CCD true
```

No wallet, escrow, settlement or withdrawal row was created by any
part of this checkpoint's verification.
