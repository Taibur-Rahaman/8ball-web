# CP238 — Production Approval Authority Persistence & Lifecycle

CP237 said what `PRODUCTION_ACTIVATION_APPROVER` would mean.
CP238 makes it durably storable — and proves that storing it
provisions nobody.

> **CP238 does not provision a production approver.**
> **CP238 does not grant the capability to anyone.**
> **CP238 does not create the capability that would grant it.**
> **CP238 selects no network, no provider, no credential.**
> **CP238 enables no deposit and no payout.**

Final state, unchanged: `PRODUCTION_ACTIVATION_APPROVER = NOT_PROVISIONED`.

---

## Phase 0 — what `user_authorities` could and could not do

Established by running it:

```
columns      id, user_id, authority, granted_by,
             granted_at, revoked_at, revoked_reason
scope        none      expiry  none      suspension  none
unique index UNIQUE (user_id, authority) WHERE revoked_at IS NULL
```

No scope, no expiry, no suspension. The table could not express a
scoped approval authority even if its CHECK allowed the name.

### Why CP238 did not widen it

015's rule is **one live grant per user per capability** — exactly
right for a capability with no scope, and the whole guarantee for
`RECONCILIATION_OPERATOR`.

A scoped capability needs the opposite: **one live grant per
scope**. Adding four columns to 015 would force its index to
become

```sql
UNIQUE (user_id, authority, environment, direction,
        network, provider) WHERE revoked_at IS NULL
```

and every operator row would carry four NULLs. **PostgreSQL does
not constrain rows whose indexed columns are NULL** — so the day
that index shipped, a user could hold an unlimited number of live
`RECONCILIATION_OPERATOR` grants. Silently, and for the benefit of
a capability nobody holds.

So: a dedicated table. Migration 015 is untouched, and the suite
asserts its index is unchanged.

---

## Migration 025 — `production_approval_authorities`

Created empty, stays empty, inserts nothing.

| | |
|---|---|
| **capability** | `CHECK (capability = 'PRODUCTION_ACTIVATION_APPROVER')` — one capability, not a vocabulary |
| **environment** | CP233's derived value. Full vocabulary incl. PRODUCTION |
| **direction** | CP232's DEPOSIT \| PAYOUT |
| **network** | CP229's **six KNOWN** chains — which is not *supported*; both allowlists stay empty |
| **provider** | shape-constrained: non-blank, trimmed, no `* % ?`, not ALL/ANY/EVERY/`-` |
| **status** | ACTIVE \| SUSPENDED \| REVOKED |
| **expires_at** | **NOT NULL** — no perpetual production authority is writable |
| **granted_by** | **NOT NULL** — unlike 015, no bootstrap path |

### Production is refused by the schema

```sql
ALTER TABLE production_approval_authorities
  ADD CONSTRAINT
    production_approval_authorities_production_is_unprovisioned
  CHECK (environment <> 'PRODUCTION');
```

A **separately named** constraint, deliberately — rather than
omitting `PRODUCTION` from the vocabulary above it. The day
somebody provisions a real production approver, they must **drop a
constraint with this name, in a migration, having read the comment
next to it.** Omitting the value would have achieved the same
refusal and hidden the decision inside an edit to an unrelated
list, where it could be made by somebody tidying up.

CP237 established that the capability's absence is enforced three
deep — vocabulary, grantable list, migration 015's CHECK. This is
the fourth: **even in a table built to hold it, a PRODUCTION-scoped
grant is unwritable.**

### One live grant per scope

```sql
CREATE UNIQUE INDEX idx_production_approval_authorities_live
  ON production_approval_authorities
     (user_id, capability, environment, direction, network, provider)
  WHERE status = 'ACTIVE';
```

Partial on ACTIVE, so revoked and suspended history accumulates
without blocking a new grant. **Every indexed column is NOT NULL**,
so there is no row the index silently declines to constrain — the
trap that widening 015 would have sprung.

An expired-but-ACTIVE row still occupies its scope. Deliberate:
expiry is a read-time fact, and letting a second grant land because
the first happened to lapse would make *who holds this rail* depend
on when you asked.

### The scope is immutable; the lifecycle is not

A trigger refuses any UPDATE that changes the **holder,
capability, any scope axis, the term, or the provenance**.

What it prevents is the quiet escalation: an UPDATE leaving a grant
looking untouched — same id, same holder, same `granted_at` — while
moving it from the deposit rail to the payout rail, or pushing its
expiry out by a year. Nothing about that row would look new.

Changing any of those means a **new grant**: a new row, a new
`granted_at`, and the old one left visible beside it.

The lifecycle columns *are* writable — a revocation that could not
be written would be worse than no revocation at all. `REVOKED` is
terminal, enforced by both the trigger and the transition table.
`DELETE` and `TRUNCATE` are refused.

---

## Phase 9 — the capability that would grant this does not exist

The most important thing in the checkpoint.

A production approval authority has to be granted **by** somebody,
and the only capability this platform grants anybody is
`RECONCILIATION_OPERATOR`. Letting that grant this would collapse
the entire boundary: every reconciliation operator could hand
themselves, or a colleague, the ability to approve a money rail.

So the provisioning capability is **named and not created**:

```
PRODUCTION_ACTIVATION_APPROVER_PROVISIONER = NOT_PROVISIONED
```

Absent from CP188's vocabulary, absent from `GRANTABLE`, absent
from migration 015's CHECK — the same three-deep absence the
approver capability itself has. CP238 does not add it. The
checkpoint that decides to provision production approvers is where
that decision belongs.

Every lifecycle act — grant, suspend, **resume**, revoke — requires
it. Resume matters most: revocation and suspension only ever
*reduce* what somebody can do, so an over-permissive revoke path is
a nuisance. Resume **restores** authority.

### The gate does no work

A production attempt must not reach the database even to be refused
there. The suite proves it with a connection that throws if touched
at all: the gate refuses first, so the connection is never used.

---

## Expiry is judged on database time

`now()` is selected **in the same statement that reads the rows**,
so expiry is judged against the instant the rows were read at.
Reading the rows and then asking the application what time it is
would leave a window — small, but the kind that makes an incident
report say *intermittently*. Two application servers with drifting
clocks would also disagree about whether the same authority had
lapsed.

```
now <  expires_at   ACTIVE
now >= expires_at   EXPIRED
```

An unreadable term, or an unreadable clock, is **expired**. A typo
must not become a permanent grant.

**EXPIRED is not stored.** Three statuses are; the fourth is
derived. A stored copy would be wrong for as long as it took some
job to notice — a window in which the column says ACTIVE and the
truth is otherwise. The suite asserts the row still reads ACTIVE
after its term lapses *and* that it no longer authorizes.

---

## The read path is read-only

```
1 authenticate the principal      6 verify status
2 derive the environment (CP233)  7 verify expiry
3 canonicalise the scope          8 match the scope, exactly
4 load the authority + clock      9 return a frozen result
5 verify the capability
```

No INSERT, no UPDATE, no renewal, no lazy-expire that rewrites a
status column. An authorization read that mutates is one that can
be replayed into a grant.

A refusal never says **which** grant came closest — one narrow
grant may not enumerate the shape of the others.

---

## No axis means "any"

`NULL`, missing, `*`, `ALL`, `ANY`, `EVERY`, `-` — on any axis, in
the application and in the database. Never "all networks".
**Invalid, not non-authorizing**, as the brief preferred.

Aliases cannot create a second scope: `canonicalNetwork` folds case
and trims, so ` usdt_tron ` and `USDT_TRON` land on the same row of
the unique index.

**Nothing is redefined.** environment from CP233, direction from
CP232, network from CP229, provider shape from CP232's
`isCleanLabel`, scope completeness from CP237. A second definition
of *which chains exist* is a thing that can disagree with the
first, and the disagreement would be silent.

---

## Reconciliation operator separation

`RECONCILIATION_OPERATOR` **cannot** grant, revoke, suspend, resume,
change a scope, extend an expiry, or approve an integration. There
is no extend-expiry operation for **anybody** at any capability.

It continues to read, acknowledge, review and resolve. CP236 is
unchanged — its contract still imports nothing and issues no SQL,
no review module imports the approval store, and no HTTP route
reaches it. There is deliberately no grant endpoint: CP188 refused
to create one for an *operational* capability on the grounds that
an endpoint granting privilege is the escalation an authorization
layer exists to prevent, and that the first such endpoint would
have to be guarded by the authority it creates. More true here, not
less.

---

## Verification

**`ProductionApprovalAuthorityPersistenceTest.js` — 187 assertions,
0 failed**, against real PostgreSQL.

| Section | Covers |
|---|---|
| A (16) | schema, constraints, indexes, triggers, 015 untouched |
| P (18) | the provisioning gate, four ways closed |
| C (11) | canonical validation, borrowed not restated |
| N (9) | NULL and wildcard are not "any" |
| G (17) | grant, duplicates, self-grant, terms |
| R (12) | the read path, read-only |
| L (27) | lifecycle, suspend/resume/revoke |
| E (10) | expiry on database time |
| T (16) | tamper resistance |
| Z (6) | concurrency |
| S (13) | client screening |
| O (10) | operator separation |
| P-AFTER (21) | nothing provisioned, nothing enabled |

**Mutation testing: 51 mutants, 51 killed, 0 survivors.**

Thirteen survived the first pass and every one exposed a real gap:

- **Six were masked by a *second* layer** and killed by asking the
  question the second layer cannot answer. The application
  provisioning gate was masked by the database CHECK — killed with
  a connection that throws if touched. The capability check inside
  the read loop was masked by the SQL `WHERE` — killed through the
  `db` seam with a row the schema makes unwritable.
- **Four were killed by asserting the refusal *code*, not just
  `ok === false`.** Emptying a whole screen category left the field
  falling through to `UNKNOWN_REQUEST_FIELD` — still a refusal,
  while the screen had stopped recognising what it was looking at.
- **Two were vacuous assertions.** `provisioned === false` is
  satisfied by a posture hard-coded to `false`; the count is now
  fed through the seam so the detector is shown to bite.
- **One was a badly built mutant of mine** — the shape guard
  already rejected strings, so the fallback I added was
  unreachable. Rebuilt to remove the guard, then killed.

**Two equivalent mutants, handled honestly rather than contorted:**

- `lifecycleFor`'s explicit `REVOKED` branch was **redundant** with
  the fail-closed default. **Removed**, and the default now owns
  the answer — which also makes the rule easier to read.
- The `no_wildcard` constraint has **no reachable case of its
  own**: environment, direction and network are closed vocabularies
  with no room for a wildcard, and the provider CHECK already
  refuses one. It is belt-and-braces worth keeping, so it is
  **pinned structurally** — N7 asserts it still names all four
  axes, and N7b proves each axis is refused by its own vocabulary
  CHECK first.

### Regression and scan

- **188 suites** against real PostgreSQL. All pass; three skip for
  a pre-existing documented reason (*needs seeded fixtures*).
- `ProductionGateTest`, reported separately per its known harness
  artifact: **33/33 with `NODE_ENV` unset**, 32/1 under
  `NODE_ENV=test`.
- `npm audit --omit=dev` → **0 vulnerabilities**.
- Build ENVIRONMENT_BLOCKED on Linux as always:
  `✓ 108 modules transformed` then the lightningcss native-module
  error.
- **Ten inventory bindings fired** and every one was narrowed with
  a written review, never deleted.
- No new admin role, no wildcard permission, no role inheritance,
  no privilege fallback, no allowlist / provider / validator /
  credential / compliance mutation, no approval audit UPDATE or
  DELETE, no new secret, no control byte, no CRLF.

---

## Invariants

```
AUTHORITY
  grantable                        ["RECONCILIATION_OPERATOR"]
  PRODUCTION_ACTIVATION_APPROVER   not grantable, not provisioned,
                                   active rows = 0
  ..._PROVISIONER                  named, not known to CP188

PERSISTENCE
  scope persisted    environment, direction, network, provider
  lifecycle stored   ACTIVE, SUSPENDED, REVOKED
  lifecycle derived  + EXPIRED        authorizing: ACTIVE only
  expires_at         NOT NULL

SECURITY
  generic admin false | wildcards false | scope widening false
  client authority/env/network/provider/direction  refused (44 fields)

SEPARATION
  operator != approver != provisioner
  request != eligibility != authority != decision != activation

PRODUCTION
  known networks 6 | supported 0 | validators 0 | providers []
  deposit rail false | withdrawal send false | compliance false
  production approval authority  NOT PROVISIONED (0 rows)

PHYSICS
  FIXED_TIMESTEP 1/480 | MAX_STEPS 16 | REST_SPEED 0.02
  BALL_FRICTION 0.18   | BALL_RESTITUTION 0.94 | BALL_CCD true
```

No wallet, escrow, settlement or withdrawal row was created by any
part of this checkpoint's verification.
