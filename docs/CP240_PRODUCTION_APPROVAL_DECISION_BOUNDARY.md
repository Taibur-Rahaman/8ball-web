# CP240 — Production Approval Decision Boundary

What an authorized approver may decide, what must be true when
they decide it, how the answer is recorded — and why the answer
cannot turn anything on.

> **CP240 records no production decision.**
> **CP240 creates no production approver and no provisioner.**
> **CP240 approves no network and no provider.**
> **CP240 enables no deposit and no payout.**
> **CP240 activates nothing, and cannot.**

```
REQUEST      somebody asking
AUTHORITY    somebody permitted to answer          025 / 026
ELIGIBILITY  the integration's own readiness       232 / 234
DECISION     the answer they gave                  027   <- new
ACTIVATION   the rail coming up                    nowhere
```

---

## Phase 0 — the decision object did not exist

Established by running the code, not by reading it.

| Checkpoint | What it has | What it is not |
|---|---|---|
| **CP232** | `evaluateApproval` returns **eligibility** — a five-rung ladder, `NOT_READY … ACTIVATION_ELIGIBLE` | No `decision` field. `REJECTED` is not in the vocabulary. The module persists nothing: zero `INSERT`, zero pool, zero client |
| **CP233** | `production_approval_audit`, append-only, hash-chained | Its event CHECK is `APPROVED\|SUPERSEDED\|REVOKED\|EXPIRED`, so **it cannot record a rejection**. `authority_identity` is free text and the table has **zero foreign keys**, so it cannot name a CP238 authority row. No approver id, no correlation id |
| **CP234** | `verifyApproval`, 46 drift codes, 7 statuses | Everything needed to verify a decision, and **no caller that makes one** |

```
production callers of evaluateApproval    : NONE
production callers of appendApprovalAudit : NONE
```

The one apparent hit was a comment in `ApprovalVerificationService`
saying *"it never calls `appendApprovalAudit`"* — the first
substring trap of the checkpoint, caught before it became a
finding.

So CP240 **builds** the object. It does not retrofit one.

---

## Migration 027

Two tables, seven triggers, four indexes — and no row.

**`production_approval_decisions`.** A NOT NULL foreign key to
CP238's authority table and another to `users`; the four scope
axes NOT NULL against closed vocabularies; the evidence identity
and digest the decision rested on; the CP232 rung and CP234 status
at the time; a closed rejection vocabulary; a NOT NULL correlation
id; and a separately named `pad_production_is_unapproved`.

### The vocabulary is two words, and deliberately not a boolean

`approved boolean` would have been shorter and is the reason the
CHECK exists. A boolean invites `WHERE approved`, and that query
reads a **decision** as a **state**. The column would then be one
rename from meaning *this rail is on*. `TRUE`, `1`, `enabled`,
`active` and `ready` are all refused for the same reason, in the
application and in the database.

### The decision is completely immutable

Unlike an authority — which must stay suspendable — a decision has
no mutable half. `UPDATE`, `DELETE` and `TRUNCATE` are all refused
by trigger, on the record **and** on its audit. The mutation this
prevents is the one that matters:

```sql
UPDATE production_approval_decisions
   SET decision = 'APPROVED' WHERE decision = 'REJECTED';
```

Nothing about that row would look new. Changing one's mind is a
**new row** with a new correlation id, beside the old one.

### It cannot be read as an activation

There is no `active` column, no `enabled`, no `allowlisted`, no
status. The separation is architectural rather than remembered:
the service cannot activate a rail not because it carefully
declines to, but because there is nothing to call, nowhere to
record the claim, and no writable allowlist in the platform.

### `pad_needs_authority` — the rule no caller can miss

A `BEFORE INSERT` trigger that re-reads the named authority and
refuses unless it exists, is **ACTIVE and unexpired**, names the
**approval** capability, is **held by the approver**, and matches
the decision on **all four axes**. It also holds the PHASE 9
asymmetry: `APPROVED` additionally requires `ACTIVATION_ELIGIBLE`
and `VALID`, and may not rest on the empty evidence set.

---

## The asymmetry the checkpoint turns on

**A rejection may be recorded about an integration in any state.**
That is what a rejection is *for*: the interesting case is the one
where something is wrong, and a system that required readiness
before somebody could say no would be unable to record the only
refusals that matter.

**An approval may not.** It asserts that everything checkable was
checked and held.

### The empty evidence set has an identity

`evidence_identity` is NOT NULL, and a rejection is usually taken
when nothing has been gathered. Both are held at once by giving
the empty set a name — `sha256("CP240:NO_EVIDENCE")` — rather than
by making the column nullable. A rejection on nothing records
*precisely* that; an approval carrying it is refused by the
application **and** by the trigger. The literal is written out in
both places and the suite asserts they are equal, so changing one
alone fails a test.

---

## The service

**The approver's authority is looked up, never passed in.** The
three scope axes a caller supplies are a **selector**, used in
exactly one place — the `WHERE` of the lookup that reads *their
own* authority row. What gets stored is copied from that row.
CP239's rule, one level on: *scope is owned by the query.*

**The assessment is run, not received.** PHASE 8's defect is a
service that trusts a supplied eligibility flag — it has no
readiness ladder, it has a parameter. `eligible`, `eligibility`,
`state`, `verified` and `verificationStatus` are all refused by
the screen outright, so nobody can even be confused about whether
one would have been read. The assessment runs against the
platform's own state, and the answer today is `NOT_READY` for
every rail.

**Thirteen steps, one transaction.** Screen the request, screen
the verdict, screen the selector, screen the correlation id,
derive the environment, read the authority `FOR SHARE`, check it
is live and theirs, take the scope from the row, run the
assessment, hold `APPROVED` to the stricter test, return any prior
decision under this correlation id, insert, audit. All of it or
none.

**Idempotency, and its limit.** The same authority, the same rail,
the same correlation id is **one act** however many times it
arrives. A different correlation id is a **new decision** — a new
row, never an overwrite. The verdict is deliberately *absent* from
the key: with it, one approver could submit `APPROVED` then
`REJECTED` under one id and get two contradictory rows.

**A lost race is not tampering.** Two submissions racing return
`DECISION_ALREADY_RECORDED`, never the immutability code — nobody
tried to change anything.

**No route reaches any of it.** CP188 declined to build an HTTP
endpoint granting an operational capability; deciding is the act
that authority exists *for*, so the reasoning applies with more
force.

---

## Verification

**`ProductionApprovalDecisionTest.js` — 256 assertions, 0
failed**, real PostgreSQL, SCRATCH fixtures only.

```
C(16) N(7)  R(27) V(13) S(14) A(23)
D(16) I(12) P(12) T(26) E(8)  U(12)
X(22) Z(21) O(11) P-AFTER(16)
```

Every authority fixture is created through **CP239's real
service**, so no assertion rests on a row a raw `INSERT` invented.

**Mutation testing: 105 mutants, 103 killed, 0 survivors that
matter.**

Six survived the first pass and every one exposed a real gap:

- **`C38`** — the screen's category order. The first `R19` pitted
  one hostile field against an *unknown* one, so reversing the
  sweep changed nothing. Rewritten to pit four hostile categories
  against each other at once, in three different JSON orders.
- **`S2`, `S3`** — the verdict and correlation screens. Both were
  exercised as pure functions and never *through the service*, so
  deleting the service's check left a NOT NULL violation that
  still refused. Closed with `A18` and `A19`.
- **`S10`** — a suspended authority read as live. Masked because
  027's trigger refuses it with the *same* refusal code. Closed by
  asking a question no code can answer: a recording pool proves
  the service attempts **no INSERT at all** for a suspended,
  revoked or lapsed authority — and `A21` proves a live one does.
- **`S24`** — a database error leaking its message. The fallback
  branch had no test; `O8b` forces an unexpected failure and
  asserts the refusal is still a vocabulary code carrying no host,
  no password and no constraint name.
- **`S31`** — the posture reporting a literal instead of counting.
  Closed by capturing the SQL the service actually issues.

And **`C29`** — a naive unquoted join — survived because the first
`P9` compared two inputs that differed in *non-adjacent* fields,
where even a naive join disagrees. Rewritten against the only pair
that actually collides.

### Two equivalent mutants, documented rather than contorted

Both are in 027's trigger and both are **defence in depth that no
test can reach**, because an outer layer answers first:

| Mutant | Why it cannot be killed | Pinned by |
|---|---|---|
| `M6` — the trigger's capability check removed | 025's CHECK names exactly one capability, and the foreign key points only at that table, so a row reaching the trigger cannot carry another | `Z12` |
| `M35` — the trigger's `NOT FOUND` branch removed | The foreign key guarantees the authority exists; when it is absent the insert never reaches the trigger at all | `Z18` |

`pad_production_is_unapproved` is in the same family: the scope
trigger refuses a PRODUCTION row first, so the CHECK is masked in
ordinary use. Rather than assert around it, `E5` **disables the
trigger inside a transaction that is always rolled back** and
watches the CHECK bite on its own — and `T25` proves the trigger
is enabled again and no row was left behind. The same technique
reaches six other masked CHECKs in section `T`.

---

## Regression

- **190 suites** against real PostgreSQL: **187 pass, 3 skip, 0
  fail — 14,569 assertions passed, 0 failed.** The three skips are
  CP-era tournament fixtures that need seeded data, documented in
  their own manual plan.
- `ProductionGateTest` separately: **33/33 with `NODE_ENV` unset**,
  32/1 under `NODE_ENV=test` — the known harness artifact,
  unchanged.
- `npm audit --omit=dev` → **0 vulnerabilities**.
- `npm run build` → ENVIRONMENT_BLOCKED on Linux as always:
  `✓ 108 modules transformed`, then
  `[lightningcss minify] Cannot find module '../lightningcss.linux-x64-gnu.node'`.
- No raw NUL or control byte, no CRLF introduced, no bypass flag,
  no secret, no endpoint. Nothing staged, nothing committed.

### Fifteen inventory bindings narrowed, none deleted

CP217-A31 bindings flip when the thing they say is absent becomes
present — which is the point. Each was narrowed with a written
review of what CP240 adds and why it is safe in that suite's
terms, across ten suites: `PaymentConcurrencyTest`,
`PaymentEventFlowTest`, `PaymentSecurityScannerTest`,
`ReconciliationWiringTest`, `ScratchDatabaseTest`,
`WebhookSignatureTest`, `WithdrawalCancelTest`,
`WithdrawalReleaseTest`, `WithdrawalRouteTest`,
`WithdrawalSchemaTest`.

**One binding in CP238 was narrowed for a subtler reason.** Its
`T10` asserted `TRUNCATE production_approval_authorities` is
refused with `23001` — the append-only trigger. CP240's new
foreign key means PostgreSQL now refuses it *earlier*, with
`0A000`, "cannot truncate a table referenced in a foreign key
constraint". The assertion accepts either, and a new `T10b` runs
the same `TRUNCATE ... CASCADE`, which satisfies the foreign key
and is refused by the trigger anyway — so the original owner is
still pinned rather than papered over.

### The regression driver names a scratch database

Seven E2E suites connect at import time to whatever `DB_NAME`
says. With the `.env` value they crash on a `pool_platform` that
does not exist in this environment — which is not a failure of
anything they test. The driver points `DB_NAME` at a disposable
scratch database carrying all 27 migrations. **`pool_platform` is
never created and never used.**

---

## Invariants

```
DECISION
  vocabulary                       ["APPROVED", "REJECTED"]
  production decisions             0
  immutable                        UPDATE / DELETE / TRUNCATE all refused
  canActivate                      false

AUTHORITY
  grantable                        ["RECONCILIATION_OPERATOR"]
  PRODUCTION_ACTIVATION_APPROVER   not grantable, 0 production rows
  ..._PROVISIONER                  not grantable, 0 production rows

SEPARATION   operator != approver != provisioner
             request != authority != eligibility != decision
                                                 != activation
TWO-PERSON   provisioner != approver, in the application, in
             026's trigger, and as a CHECK on 027's audit
SCOPE        environment, direction, network, provider - all
             bound, all taken from the authority row
SECURITY     generic admin false | wildcards false
             scope widening false | self-grant false
             client authority / approver / environment /
             eligibility / evidence / timestamp all false

COMMERCIAL   known networks 6 | supported 0 | validators 0
             deposit allowlist [] | payout allowlist []
             deposit rail false | withdrawal send false
             compliance false

PHYSICS      FIXED_TIMESTEP 1/480 | MAX_STEPS 16
             REST_SPEED 0.02 | BALL_FRICTION 0.18
             BALL_RESTITUTION 0.94 | BALL_CCD true
             REST_STABLE_TIME 0.28
```

No money moved. No wallet, escrow, withdrawal or settlement row
created. Zero production authorities and zero production decisions
exist.
