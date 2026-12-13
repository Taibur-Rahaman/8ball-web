# CP242 — Production Activation Execution Boundary

The end of the boundary. It is reached, and it stops.

> **CP242 executes no activation, and cannot.**
> **CP242 registers no validator and mutates no allowlist.**
> **CP242 enables no rail and configures no credential.**
> **CP242 creates no production executor authority.**
> **`performActivation` has no success branch.**

```
provisioner  !=  approver  !=  activation operator  !=  executor
   026            025               028                   029
```

---

## Phase 0 — mutator or constant, decided by running it

Each candidate was **called**, with the world snapshotted before
and after. Nothing here was decided by reading a name.

### Three functions can change production posture

| Called | Verdict |
|---|---|
| `registerProductionValidator` (bare) | **NO-CHANGE** — `IDENTITY_MALFORMED` |
| `registerProductionValidator` (attested) | **NO-CHANGE** — `INTERFACE_INCOMPLETE` |
| `__registerValidatorForTests` | **MUTATED** |
| `__clearValidatorsForTests` | **MUTATED** |

All three write the same private `VALIDATORS` Map inside
`NetworkRegistry`. The two that mutated are the **TEST hooks**,
and they are in the inventory on purpose: they prove the
detector is not blind. **A classification run in which nothing
ever changes proves nothing.**

### Everything else is an immutable constant

Ten write attempts — `push`, index assignment, `defineProperty`,
`splice` on both allowlists, and assignment to
`DEPOSIT_RAIL_IMPLEMENTED`, `WITHDRAWAL_SEND_IMPLEMENTED`,
`COMPLIANCE_POLICY_CONFIGURED`, `ALLOWED_JURISDICTIONS`,
`KNOWN_NETWORKS` — **ten TypeErrors, state unchanged every
time.**

### There is no provider registry and no credential registry

Asked for every exported function matching
`register|set|add|enable|configure|activate`:

```
NetworkActivationContract     []
ProviderCompatibilityContract []
ComplianceModel               []
NetworkRegistry               the three mutators, PLUS
                              registeredValidatorCount,
                              validateAddress,
                              checkAddressShape
```

Those last three only **count**, **validate** and **check**. A
name-only scanner would report them as mutators — which is
exactly why the inventory is measured rather than grepped. The
contract carries them on a `NOT_MUTATORS` list and `X6`–`X8`
pin the trap.

---

## Migration 029

Three tables, ten triggers, seven indexes — and no row.

### The fifth capability

`PRODUCTION_ACTIVATION_EXECUTOR`, in a table of its own. CP241's
operator examines a handoff and says *"as of this instant
nothing has drifted"* — a judgement about paperwork. **Executing
is reaching out and changing the world**, and the person who
declared the paperwork clean should not be the person who acts
on it.

Each link in this chain was added because the previous
checkpoint's strongest argument was *"whoever is trusted with X
is obviously trusted with X+1"*. Each is refused — and all
**six pairings** of the four people are CHECKs on the audit
table, because four people have six pairings and every one
matters.

### The result is not a boolean

```
REFUSED          a precondition did not hold
NOT_IMPLEMENTED  everything held, and there is still nothing
                 in this deployment to run
```

There is deliberately **no `PERFORMED`, no `SUCCEEDED`, no
`activated` column**. `activated boolean` invites
`WHERE activated`, and that query reads an **attempt** as a
**state** — one rename from being the system's record that a
money rail is live. The day an implementation exists it needs a
new value here *and* in 029's CHECK, added deliberately, in a
diff a reviewer reads.

Both are enforced twice: `pae_outcome_check` lists exactly two
values and `pae_outcome_is_not_a_success` refuses the rest by
name. `N8` asserts **both**, so widening either alone fails.

### `pae_needs_handoff`

Refuses unless the handoff exists and is **ELIGIBLE**; the
execution's four axes, decision id, decision identity and
evidence identity all equal the **handoff's**; the executor
authority is ACTIVE, unexpired, holds the **executor**
capability, is **held by the executor**, and covers the rail —
and the executor is **neither the operator nor the approver**.

---

## The re-verification

**A previously eligible handoff must fail if the platform has
drifted.** CP241's operator said "as of this instant"; that
instant has passed.

The order matters. **Decision identity first** — a handoff whose
decision identity has changed is describing something that no
longer exists, and that has to be the first thing a reader is
told. Then evidence, then CP235 drift, then CP234's status, then
CP232's rung, then each world fact with its own reason.

**An unmapped drift code still refuses**, as `DRIFT_DETECTED`.
Silently ignoring a code nobody has mapped yet is the failure
mode this branch exists to prevent (`V9`).

The decision identity is **recomputed from the decision row**
rather than trusted from the handoff: if somebody found a way to
edit an immutable decision, the identities diverge and that is
where it shows (`V19`).

---

## `performActivation` refuses

Its best available outcome is `NOT_IMPLEMENTED`. `activated` and
`performed` are **literals, not expressions** — `N3` extracts
every value assigned to either and asserts all are `false`, so a
mutant has to change a constant rather than flip a condition.

There are now two functions of that name and they agree:

- **CP241's** takes no arguments and does no work — the answer
  to *"can anyone just call activate?"*
- **CP242's** is the authorized path: it requires an authority
  nobody holds, loads a handoff, re-runs CP232/CP234/CP235,
  records what it found — and refuses.

The terminal code and the `null` implementation are **imported
from CP241's contract rather than redeclared** (`C19`, `C20`),
because a second `null` in a second file is a second thing
somebody can change without noticing the first.

---

## The audit is joined, not parallel

PHASE 7 asks for the existing tamper-evident chain and no second
framework. The **framework** is CP233's — append-only by
trigger, no UPDATE, no DELETE, server-side timestamp — and this
is the fourth table to use it, not the first.

What it does **not** do is widen CP241's event vocabulary.
`pah_audit_event_is_not_activation` exists precisely so the
handoff chain can never say ACTIVATION; adding an execution
event there would destroy the guarantee CP241 provides.

Instead the execution audit carries a **NOT NULL foreign key
onto the CP241 audit row**. `U5` walks from an execution back
through the handoff examination to the approved decision, one
join at a time, and reaches every actor.

---

## Verification

**`ProductionActivationExecutionTest.js` — 284 assertions, 0
failed**, real PostgreSQL, SCRATCH fixtures only. Every handoff
it rests on is built through CP239's, CP240's and CP241's real
services.

```
C(22) R(28) H(18) A(19) S(12) V(22)
N(10) I(13) P(12) D(26) G(12) U(16)
X(24) Z(23) O(9)  P-AFTER(18)
```

**Mutation testing: 146 mutants, 143 killed, 3 documented
equivalents.**

Five survived the first pass:

- **`S2`, `S3`** — the handoff-reference and correlation-id
  screens were exercised as pure functions but never *through
  the service*, so deleting the service's check left a cast
  error or a NOT NULL violation that still refused. Closed by
  `H15`–`H17`, which also assert neither wrote anything.
- **`C42`** — a badly built mutant of mine: it added an unused
  `..._LOCAL` constant instead of actually redeclaring the
  re-export. Rebuilt to replace the re-export, then killed.
- **`M10`, `M52`, `S30`** — documented equivalents below.

### Three equivalent mutants

| Mutant | Why no test can kill it | Pinned by |
|---|---|---|
| `M10` — the trigger's capability check removed | the FK points only at the executor-authority table, whose CHECK names exactly one capability | `Z19` |
| `M52` — the trigger's `NOT FOUND` branch removed | the FK guarantees the handoff exists; when it does not, the insert never reaches the trigger | `Z16` |
| `S30` — the chain-lookup null check removed | CP239's `provisioned_by` is NOT NULL and every service-written handoff has exactly one audit row, so the lookup cannot return null — and the audit's NOT NULL `handoff_audit_id` would refuse anyway | `Z20b` |

`pae_production_is_unexecuted` is masked in ordinary use by the
scope trigger; `G5` disables the trigger **inside a transaction
that is always rolled back** and watches the CHECK bite alone,
and `D21` proves the trigger is enabled again with no stray row.
The same technique reaches six other masked CHECKs.

The most important mutants are the loud ones, and all are dead:
`C38` and `S31` introduce a success branch; `S42` makes the
service register a validator; `S22` omits the audit; `S23`
splits the transaction; `M16`/`M17` let the operator or the
approver execute; `C25` ignores drift.

---

## Regression

- **192 suites**: **189 pass, 3 skip, 0 fail — 15,129 assertions
  passed, 0 failed.**
- `ProductionGateTest` separately: **33/33 `NODE_ENV` unset**,
  32/1 under `NODE_ENV=test` — the known harness artifact.
- `npm audit --omit=dev` → **0 vulnerabilities**.
- `npm run build` → ENVIRONMENT_BLOCKED on Linux as always.
- No raw NUL, no CRLF, no bypass flag, no secret in any CP242
  file. Nothing staged, nothing committed.

### Bindings narrowed, none deleted

The migration census, the payments module list, and
`ScratchDatabaseTest`'s table and index inventories, across ten
suites — each with a written review.

**Four CP241 bindings needed narrowing for structural reasons.**
Its `I6` asserted `TRUNCATE` of the handoff audit fails with
`23001`; CP242's foreign key now makes PostgreSQL refuse it
earlier with `0A000`, so the assertion accepts either **and**
runs `TRUNCATE … CASCADE`, which satisfies the key and is
refused by the trigger anyway. Its `G12` counted three
activation tables and now names all six explicitly. Its `X18`
and CP240's `X14` now carry explicit permitted-importer lists,
because CP242 legitimately consumes both — read-only, for the
handoff state vocabulary, the single implementation constant,
`readWorld` and `decisionIdentityOf`.

---

## Invariants

```
AUTHORITIES
  grantable                        ["RECONCILIATION_OPERATOR"]
  PRODUCTION_ACTIVATION_EXECUTOR   not grantable, not a KNOWN
                                   authority, 0 production rows
  capability state                 NOT_PROVISIONED
  chain                            4 capabilities, 4 distinct

EXECUTION
  result vocabulary                ["REFUSED", "NOT_IMPLEMENTED"]
  implementation                   null
  production executor authorities  0
  production executions            0
  successful executions, any env   0
  production_activations table     does not exist
  performActivation                activated false, performed
                                   false, ACTIVATION_NOT_IMPLEMENTED

COMMERCIAL   known networks 6 | supported 0 | validators 0
             deposit allowlist [] | payout allowlist []
             deposit rail false | withdrawal send false
             compliance false

PHYSICS      FIXED_TIMESTEP 1/480 | MAX_STEPS 16
             REST_SPEED 0.02 | BALL_FRICTION 0.18
             BALL_RESTITUTION 0.94 | BALL_CCD true
             REST_STABLE_TIME 0.28
```

An attempt reached the **end** of the boundary in the test
database — `NOT_IMPLEMENTED`, with a live executor authority
covering the rail and an ELIGIBLE handoff — and every commercial
number above is unchanged. That is the whole point.

No money moved. No wallet, escrow, withdrawal or settlement row
created.
