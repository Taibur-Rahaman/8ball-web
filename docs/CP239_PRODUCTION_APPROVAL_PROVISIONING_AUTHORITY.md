# CP239 — Production Approval Granting Authority Boundary

Who may create a production approval authority — and the proof
that today the answer is nobody.

> **CP239 provisions no production approver.**
> **CP239 provisions no production authority grantor.**
> **CP239 creates no generic admin and no wildcard permission.**
> **CP239 selects no network, no provider, no credential.**
> **CP239 enables no deposit and no payout.**

```
RECONCILIATION_OPERATOR                     granted, narrow
PRODUCTION_ACTIVATION_APPROVER              not grantable, 0 rows
PRODUCTION_ACTIVATION_APPROVER_PROVISIONER  not grantable, 0 rows
```

---

## Phase 0 — five gaps, found by running CP238

CP238 built durable scoped storage and a gate in front of it. The
gate was exercised, and five things came out:

| # | Gap |
|---|---|
| 1 | **The gate only ran for PRODUCTION.** It sat inside `if (environment === PRODUCTION)`, so every TEST and SCRATCH grant had **no authority boundary at all** |
| 2 | **No two-person rule.** The only separation was `granted_by <> user_id`. A would-be approver routed the grant through a second person's id and **became the approver** |
| 3 | **The grantor's identity was never checked.** `granted_by` had to be a real user who was not the target. Nothing asked whether that user held anything |
| 4 | **Provisioning authority was unscoped.** One capability provisioned three unrelated rails in a row — the CP237 gap, one level up |
| 5 | **Nothing was audited.** Five authority rows, zero audit rows |

Gap 2 is the serious one. It is the exact failure this line of
checkpoints exists to prevent, and it was reachable.

### Phase 17 — the bootstrap sweep, done first

Before building anything, because a hidden path would invalidate
the rest:

```
grant-operator-authority.mjs   refuses both capabilities
migrations                     none INSERT anything
seed-dev-users.js              touches no authority table
server.js                      touches no authority path
production files               import no test helper
env flags                      none unlock provisioning
column defaults                only status='ACTIVE' — cannot
                               grant by being unset
```

---

## Migration 026

Two tables, and one foreign key that changes the shape of the
whole problem.

**`production_approval_provisioning_authorities`** — same shape as
025: four scope axes NOT NULL, three stored statuses, a finite
term, no wildcard, no self-grant, scope and term frozen at INSERT,
`DELETE`/`TRUNCATE` refused, and a separately named
`production_is_unprovisioned` CHECK.

**Its own table, not a second capability in 025.** 025's
capability CHECK names exactly one value, and that is what makes a
row there readable as *this person is an approver*. Two
capabilities in one table is a `WHERE` clause somebody eventually
forgets — and the row they mistake for an approver would be a
**provisioner**, which is worse.

**`production_approval_provisioning_audit`** — CP233's
*architecture* (append-only by trigger, no UPDATE, no DELETE, no
TRUNCATE, server-side `occurred_at`) in its own table. Not
`production_approval_audit`, because that records an approval
*decision* about a rail; a provisioning act records that somebody
was **given the ability to decide**. Widening CP233's CHECKs would
put two unrelated event types in one chain.

### The foreign key

```sql
ALTER TABLE production_approval_authorities
    ADD COLUMN provisioned_by UUID NOT NULL
    REFERENCES production_approval_provisioning_authorities (id);
```

An approval authority can no longer **exist** without naming a
live provisioning authority. Since a PRODUCTION provisioning
authority is refused by CHECK, a **PRODUCTION approval authority
is now impossible for a second, independent reason.**

### The two-person rule, in the database

A `BEFORE INSERT` trigger reads the referenced provisioning
authority and refuses unless it is **live and unexpired**, its
holder is **not** the recipient, `granted_by` **is** that holder,
and its scope matches on **all four axes**.

Gap 2 was reachable because the only separation compared the
target with a field the caller supplied. This asks the *authority
row* instead — identities the caller does not get to invent.

The audit table carries `CHECK (actor_id <> target_id)`, so the
separation is **visible in the evidence** rather than merely
asserted by code.

---

## The service

The authority is **looked up, never passed in.** CP238's store
took `provisioningAuthorities` as a parameter — honest for CP238,
which had nowhere to look them up. CP239 has 026, so the list is
gone: the actor's authority is read from the database `FOR SHARE`
**inside the same transaction as the write it authorizes**.

Ten steps, one transaction: screen the request, derive the
environment, canonicalise the scope, read the authority, check its
lifecycle, check the scope, look up the target, check two people,
insert the authority, append the linked audit. All of it or none.

**The audit is written after the authority, deliberately.** A
first version wrote it first, reasoning that an unwritable audit
should stop the grant — it does either way, both being in one
`BEGIN`. What audit-first cost was the **link**: the authority
does not exist yet, so the row carried a null `authority_id` and
the PROVISION act could not be found from what it created.

**Scope is owned by the query.** The lookup's `WHERE` names all
four axes, so a provisioner asked about another rail finds
nothing. A second comparison after it would be unreachable — and
the refusal is better this way: `APPROVAL_PROVISIONING_AUTHORITY_NOT_PROVISIONED`
rather than `SCOPE_NOT_GRANTED`, so nobody can walk the axes to
discover which scopes they *do* hold.

**Exact equality, not containment.** The brief permits
`requested ⊆ provisioner`. Every containment ordering is a place
where a narrow grant quietly becomes broad — is TEST ⊆ PRODUCTION,
or the reverse? CP237 refused subsumption for approvers, and a
provisioner is strictly more dangerous.

### Phase 9 — the capability still does not exist

`PRODUCTION_ACTIVATION_APPROVER_PROVISIONER` is absent from
CP188's vocabulary, from `GRANTABLE`, and from migration 015's
CHECK. Every lifecycle act requires it — **resume** most of all,
because revoke and suspend only ever *reduce* what somebody can
do, while resume **restores** authority.

**No route reaches any of it.** CP188 refused to build an HTTP
endpoint granting an *operational* capability, on the grounds that
the first such endpoint must be guarded by the authority it
creates. That does not weaken as the capability gets more
dangerous.

---

## Verification

**`ProductionApprovalProvisioningAuthorityTest.js` — 176
assertions, 0 failed**, real PostgreSQL, synthetic SCRATCH
fixtures only.

C(13) M(16) P(6) G(14) T(8) S(10) X(6) O(12) L(14) A(8) Y(12)
R(14) I(4) Z(13) B(8) P-AFTER(18)

**Mutation testing: 53 mutants, 53 killed, 0 survivors.**

Nine survived the first pass and every one exposed a real gap:

- **Six were masked by a second layer** — killed by asking the
  question that layer cannot answer: a stub client for the
  capability check the SQL filter already made, a raw INSERT
  naming a *dead* provisioner for the trigger the service already
  refused, an over-long `correlation_id` that fails the audit
  **after** the authority row exists (proving the transaction
  boundary is real), and a valid-but-different environment.
- **Two were untested boundaries** — expiry exactly *at* the term,
  and a hostile body that would otherwise have succeeded.
- **One was a badly built mutant of mine**, rebuilt and killed.

**Two equivalent mutants, documented rather than contorted:**
`REVOKED` becoming non-terminal in the service's transition table
(025's trigger already refuses leaving REVOKED), and the
two-person check on *transitions* (026's trigger makes the pair
unconstructible). Both are worth keeping and are **pinned
structurally** — Z12 and Z13.

### Regression

- **189 suites** against real PostgreSQL. All pass; three skip for
  a pre-existing documented reason.
- `ProductionGateTest` separately: **33/33 `NODE_ENV` unset**,
  32/1 under `NODE_ENV=test`.
- `npm audit --omit=dev` → **0 vulnerabilities**.
- Build ENVIRONMENT_BLOCKED on Linux as always.
- **Nine inventory bindings** narrowed with written reviews.

### Two failures investigated rather than called flakes

**`WithdrawalServiceTest`** failed once in-chunk with no summary
line — it crashed. Standalone ×2, the three-suite sequence around
it, and the identical chunk range all pass: a sandbox
CREATE/DROP-DATABASE resource flake.

**`ProductionApprovalDriftReconciliationTest` D33** failed
*reproducibly* — a real defect, and **not CP239's**. Reverting
migration 026 and re-running showed it failing anyway. CP235's
suite passed a hardcoded `now: "2026-09-21T23:00:00.000Z"` to a
staleness check; the calendar reached **2026-09-22**, so the rows
were newer than the clock being asked about and `staleFindings`
went to zero. Fixed to reckon from the rows rather than a literal
date.

---

## Invariants

```
AUTHORITY
  grantable                        ["RECONCILIATION_OPERATOR"]
  PRODUCTION_ACTIVATION_APPROVER   not grantable, 0 rows
  ..._PROVISIONER                  not grantable, 0 rows

SEPARATION   operator != approver != provisioner
             request != authority != decision != activation
TWO-PERSON   provisioner != target approver, in the application,
             in the trigger, and in the audit CHECK
SCOPE        environment, direction, network, provider — all bound
SECURITY     generic admin false | wildcards false
             scope widening false | self-grant false
             client authority/scope/environment/target all false

COMMERCIAL   known networks 6 | supported 0 | validators 0
             providers [] | deposit rail false
             withdrawal send false | compliance false

PHYSICS      FIXED_TIMESTEP 1/480 | MAX_STEPS 16
             REST_SPEED 0.02 | BALL_FRICTION 0.18
             BALL_RESTITUTION 0.94 | BALL_CCD true
```

No money moved. No wallet, escrow or settlement row created.
Zero real production authorities exist.
