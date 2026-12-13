# CP243 — Production Activation Chain Integrity

An audit of the chain CP237–CP242 built, read as **one thing**
rather than six.

> **CP243 activates nothing and creates no production anything.**
> **Production authorities 0 · approvals 0 · handoffs 0 ·
> executions 0 · activations 0.**

```
provisioner  →  approver  →  activation operator  →  executor
    026           025                028                029
```

---

## What an audit is for

Every checkpoint in this chain was reviewed on its own, and on
its own each looked complete. Read side by side, three
relationships turned out to be carried by convention rather than
by the database — and in two of them the **newest** links were
weaker than the oldest.

Everything below was **measured**: the chain was built through
the real services in a scratch database and the catalogue was
read from `pg_constraint` and `pg_trigger`, not from the
migrations.

---

## Phase 0 — the seven nodes, exercised

```
1  provisioning authority   026, raw INSERT — no service creates
                            one, which is CP239's whole point
2  approval authority       provisionApprover(P)
                              → provisioned_by == provAuth
3  approval decision        recordApprovalDecision(A)
                              → APPROVED, authority_id == granted
4  activation authority     028, raw INSERT
5  activation handoff       authorizeActivation(O)
                              → ELIGIBLE, decision_id == decision
6  executor authority       029, raw INSERT
7  execution                performActivation(E)
                              → NOT_IMPLEMENTED | activated false
```

Every arrow resolved with identity, record, scope, evidence
identity and **exactly one audit row**. Four people, and four
different people.

---

## Three gaps, two closed

### 030 — the audit that named an authority nobody checked

`production_approval_provisioning_audit.authority_id` was a bare
nullable UUID. CP239 always wrote a real id — it inserts the
authority first precisely so the link is real — but the schema
never checked it, so *"the audit names the authority it created"*
was an application promise. It is now **NOT NULL with a foreign
key**.

The backfill is `UPDATE … SET authority_id = authority_id WHERE
false` — a no-op that exists to make the claim checkable: if it
ever matched a row, the `ALTER` after it would fail.

### 031 — revocation meant two different things

`025` and `026` both say a REVOKED status must name **who** and
**when**, and both refuse to resume a revoked authority. `028`
and `029` carry the same columns and carried **neither rule**:

```sql
UPDATE … SET status = 'REVOKED', revoked_at = now();
     → accepted, with no revoked_by. Who did it is gone.

UPDATE … SET status = 'ACTIVE', revoked_at = NULL;
     → accepted. A capability deliberately taken away is
       back, in one statement.
```

The second is the one that matters: PHASE 11's promise that
*revocation propagates, nothing is cached* rested on a rule only
half the tables enforced. 031 adds four CHECKs and one clause to
each of two existing triggers. Tables with zero rows; no
behaviour changes.

### CP233's audit — deliberately left alone

`production_approval_audit` has no foreign key and three free-TEXT
identity columns. A key there would be **appearance rather than
integrity**: it is hash-chained and verifiable on its own terms,
and coupling a tamper-evident history to mutable neighbours buys
nothing the hash does not already give.

So the reasoning is **bound instead** (section K), each part
measured:

| Claim | How it is checked |
|---|---|
| zero rows | `count(*)` |
| no writer | `appendApprovalAudit` has no caller outside its own module and four test suites |
| no outbound key | `pg_constraint` |
| **one inbound** key, from CP235 | `pg_constraint` — "unreferenced" would have been the wrong word, and the suite does not use it |
| the hash chain exists | `previous_hash` UNIQUE, `record_hash` NOT NULL |

The day somebody wires a writer, `K6` goes red and the coupling
question is reopened deliberately.

---

## Findings recorded rather than papered over

**Executor authority is RAIL-scoped, not HANDOFF-scoped.** Any
holder of a live executor authority over a rail may execute any
eligible handoff on it, provided the four-person separation
holds. That is deliberate — the operator's authority works the
same way — and `D2` says so plainly instead of asserting a
refusal that does not happen. `D2b` holds the boundary: the same
substitution across a different rail is refused.

**Artifact → audit and audit → artifact are not enforced the
same way.** The audit's NOT NULL foreign key makes
audit ⇒ artifact declarative. SQL cannot demand that a child row
exist, so artifact ⇒ audit is the service's transaction — which
is what `T1`–`T7` hold, with a fault injected at every stage in
both directions. `U3b` measures the asymmetry rather than hiding
it.

**The authority lookup is scoped, so a wrong-rail authority is
indistinguishable from no authority.** `C3c` proves the two
refusals are byte-identical.

---

## Verification

**`ProductionActivationChainIntegrityTest.js` — 349 assertions,
0 failed**, real PostgreSQL, SCRATCH fixtures only.

```
G(21) A(16) B(13) C(31) D(19) E(19) F(12)
I(17) K(12) U(14) T(8)  R(11) V(18) W(8)
Y(26) P(9)  O(7)  M(15) X(37) Q(9)  Z(21) EQ(5)
```

### Mutation testing: 84 mutants, 81 killed

The first pass killed only 42. That was the useful result: it
said the suite drove the **chain** well and the **database**
hardly at all — a service that refuses first hides the trigger
behind it. Sections `Y`, `P`, `O` and `M` were written to reach
each rule with nothing in front of it, and the second pass killed
every one.

Six mutants were badly built and rebuilt rather than counted:
four "skip the audit" mutants only added an SQL comment, and two
"resumption allowed" mutants only changed an exception message.

| Survivor | Why no test can kill it | Pinned by |
|---|---|---|
| `N03` | 030's backfill is a self-assignment, so `WHERE false` and `WHERE true` are the same no-op on an empty table | `EQ1` |
| `N32` | the execution trigger's capability clause is unreachable: the column is a foreign key onto one table whose CHECK names one capability | `EQ2` |
| `N43` | the same, for the handoff trigger | `EQ3` |

`EQ4` pins the fact that makes all three equivalences hold — if
any capability CHECK is ever widened, they go red.

The loud ones are all dead: `N22`/`N23` let the operator or the
approver execute; `N09`/`N10` make revocation reversible;
`N26`/`N27` add a success value; `N69`/`N75`/`N78`/`N81` skip an
audit; `N76` resolves *the latest approved decision*.

---

## Regression

- **193 suites: 190 pass, 3 skip, 0 fail — 15,483 assertions
  passed, 0 failed.**
- `ProductionGateTest` separately: **33/33 with `NODE_ENV`
  unset**, 32/1 under `NODE_ENV=test` — the known harness
  artifact.
- `npm audit --omit=dev` → **0 vulnerabilities**.
- `npm run build` → `✓ 108 modules transformed`, then
  ENVIRONMENT_BLOCKED on Linux as always.
- No raw NUL, no CRLF, no bypass flag, no secret in any CP243
  file. Nothing staged, nothing committed.

### Bindings narrowed, none deleted

Every one with a written review beside it.

- The **migration census** in eight suites now lists 030 and 031.
- **CP239's `T7`, `A7`, `A8`** omitted `authority_id` from raw
  audit INSERTs and so met 030's NOT NULL before reaching the
  rule each was about. They now supply a real id — and `T7c` and
  `A8b` were added to hold 030's new refusals.
- **CP241's and CP242's fixtures** wrote a SUSPENDED or REVOKED
  authority with no actor. 031 refuses that; the fixtures now
  write what a real lifecycle transition writes.
- **Three permitted-importer lists** (CP240, CP241, CP242) name
  this suite, which legitimately drives all four services
  read-only.

---

## Invariants

```
CHAIN        4 people | 4 capabilities | 6 separations
             48 foreign keys | 40 triggers | 7 production locks
             no UUID-by-convention column anywhere

AUTHORITIES  grantable   ["RECONCILIATION_OPERATOR"]
             the four    not grantable, not KNOWN, 0 production
             revocation  terminal on all four tables
                         and must name who, and when

EXECUTION    vocabulary  ["REFUSED", "NOT_IMPLEMENTED"]
             impl        null (imported, not redeclared)
             activated   false, as a literal
             successful executions, any environment   0

COMMERCIAL   known networks 6 | supported 0 | validators 0
             deposit allowlist [] | payout allowlist []
             deposit rail false | withdrawal send false
             compliance false

PHYSICS      FIXED_TIMESTEP 1/480 | MAX_STEPS 16
             REST_SPEED 0.02 | BALL_FRICTION 0.18
             BALL_RESTITUTION 0.94 | BALL_CCD true
             REST_STABLE_TIME 0.28
```

An attempt reached the **end** of the chain — four separate
people, a live executor authority, an ELIGIBLE handoff, every
precondition holding — and the answer was `NOT_IMPLEMENTED` with
the commercial posture byte-identical to before it ran.

No money moved. No wallet, escrow, withdrawal or settlement row
was created.
