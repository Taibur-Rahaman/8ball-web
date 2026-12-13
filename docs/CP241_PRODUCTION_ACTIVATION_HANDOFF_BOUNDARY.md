# CP241 — Production Activation Handoff Boundary

Can anything in the approval system turn `APPROVED` into an
enabled production rail?

**No.** This is how that was checked rather than asserted.

> **CP241 activates no network and no provider.**
> **CP241 enables no deposit and no payout.**
> **CP241 registers no validator and configures no credential.**
> **CP241 creates no production activation authority.**
> **CP241 performs no activation, and cannot.**

```
APPROVAL REQUEST      somebody asking
APPROVAL AUTHORITY    somebody permitted to answer     025 / 026
APPROVAL DECISION     the answer they gave             027
ACTIVATION AUTHORITY  a DIFFERENT person permitted
                      to hand it off                   028  <- new
ACTIVATION REQUEST    naming one exact decision        028  <- new
ACTIVATION HANDOFF    the immutable re-examination     028  <- new
ACTIVATION            a rail coming up                 nowhere
```

---

## Phase 0 — what the code actually does

Exercised, not grepped.

### There is exactly one activation mutator in the platform

`NetworkRegistry.registerProductionValidator`. That is the whole
list. There is no `activateNetwork`, no `activateProvider`, no
`enableDeposit`, no `enablePayout`, no allowlist writer and no
credential configurator anywhere — those names exist only inside
the denylists that refuse them.

### Every other lever was attacked, not read

| Attempt | Result |
|---|---|
| `SUPPORTED_DEPOSIT_NETWORKS.push("USDT_TRON")` | `TypeError: not extensible` |
| `SUPPORTED_PAYOUT_NETWORKS.push(...)` | `TypeError: not extensible` |
| `allowlist[0] = "USDT_TRON"` | `TypeError: not extensible` |
| `Object.defineProperty(allowlist, 0, …)` | `TypeError: not extensible` |
| `DEPOSIT_RAIL_IMPLEMENTED = true` | `TypeError: read only` |
| `WITHDRAWAL_SEND_IMPLEMENTED = true` | `TypeError: read only` |
| `COMPLIANCE_POLICY_CONFIGURED = true` | `TypeError: read only` |
| `ALLOWED_JURISDICTIONS.push("XX")` | `TypeError: not extensible` |
| `KNOWN_NETWORKS.push("USDT_MADE_UP")` | `TypeError: not extensible` |

All nine are repeated as assertions in section `X`, with a
non-vacuity twin proving an ordinary array accepts all three
mutation shapes the frozen ones refused.

### The finding

**The one mutator that exists asks whether the validator is
well-formed and attested. It has never asked who is calling** —
because before CP241 there was no activation authority to ask
about. `PRODUCTION_ACTIVATION_OPERATOR` appeared in **zero
files**.

```
whether activation exists          one function, no more
whether it is currently callable   YES - exported, no authority
                                   argument at all
what authority it expects          none; there was none to expect
whether approval is sufficient     approval is not even consulted
whether any approval path mutates
  activation state                 no - 12 approval modules
                                   examined, none writes it
```

**CP241 does not change that function.** CP230 built its
attestation gate and its suite has a *reachable acceptance path*
— `R1`, `R2` and `R6-CONTROL` all require a registration to
succeed. Putting an authority gate in front of them would delete
CP230's non-vacuity anchors, which is a worse trade than the one
it buys. Instead CP241 makes the handoff the only sanctioned
route to a production activation, and pins the containment:
nothing outside `NetworkRegistry` and its own suites calls the
mutator, and neither CP241 module imports it (`X11`, `X12`).

### The hidden bootstrap sweep

```
callers of registerProductionValidator   NetworkRegistry only
callers of the TEST validator hooks      NetworkRegistry only
server/routes touching activation        NONE
migrations that INSERT                   NONE
migrations that UPDATE                   one, `WHERE false`
seed files touching activation           NONE
env flags shaped like activation         NONE
production files importing a test        NONE
server startup mentions a validator      false
server startup mentions an allowlist     false
```

The single write-shaped statement in migration 026 is
`UPDATE … SET provisioned_by = NULL WHERE false` — a deliberate
no-op. `X19` scans every migration for real writes and `X20`
proves the scanner flags a genuine `UPDATE` while leaving the
no-op alone.

---

## Migration 028

Three tables, ten triggers, six indexes — and no row.

**`production_activation_authorities`.** A fourth capability, in
a table of its own for the reason 026 got one: 025's CHECK names
exactly one value, and that is what makes a row there readable
as *this person is an approver*. A row somebody mistook for an
approver would be **somebody who can hand a money rail off**.

Four scope axes NOT NULL against closed vocabularies, three
stored statuses, a finite term, no wildcard, no self-grant,
scope and term frozen at INSERT, `DELETE`/`TRUNCATE` refused,
and a separately named `pact_authority_production_is_unprovisioned`.

**`production_activation_handoffs`.** A NOT NULL foreign key to
one **exact** approved decision — never *"the latest approved
decision for this rail"*, which resolves at activation time
rather than at decision time, so the thing activated need not be
the thing anybody approved.

### The state vocabulary is two words, and neither is an activation

The brief suggested `REQUESTED | ELIGIBLE | REFUSED | ACTIVATED`.
Two of those are absent, for two different reasons.

**`ACTIVATED` is absent because a status field that can say it
*is* an activation switch.** One `UPDATE` and a row describing
paperwork becomes the system's record that a money rail is live,
with nothing else in the platform having changed.

**`REQUESTED` is absent because the record is immutable.** A row
that cannot be updated cannot leave the state it was born in, so
a state it could never leave is one it must never enter. The
evaluation happens inside the same transaction as the insert;
the row records its *outcome*.

Both are enforced twice: `pah_state_check` lists exactly two
values, and a separately named `pah_state_is_not_an_activation`
refuses the word outright. `D15` asserts **both**, so widening
either alone still fails a test — which is how mutant `M1` was
caught after surviving its first run.

### There is no `production_activations` table

Deliberately. An empty table is an invitation: the first row
somebody writes becomes the system's belief that a rail is live.
Activation state lives in frozen application constants that no
SQL statement can reach — which is a stronger thing to be able
to say than "the table is empty".

### `pah_needs_decision` — the binding no caller can miss

A `BEFORE INSERT` trigger that refuses unless the decision
exists and is **APPROVED**; the handoff's four axes equal the
**decision's** four axes; the handoff's evidence identity equals
the **decision's**; the activation authority is ACTIVE,
unexpired, holds the **activation** capability, is **held by the
requester**, and covers the rail — and **the requester is not
the approver**.

---

## The three-person chain

```
provisioner  !=  approver  !=  activation operator
```

CP239 made the provisioner distinct from the approver. CP241
makes the operator distinct from the approver — the one that
matters most, because a person who could both approve a rail and
hand it off is a single point of failure between an opinion
about evidence and real money moving on a real chain.

All three are enforced as **CHECKs on the audit table**
(`T5`, `T6`), so the separation is visible in the evidence
rather than merely asserted by code, and all three appear in
every audit row.

---

## The re-examination

**The request carries two fields: a decision id and a
correlation id.** Nothing else. Unlike CP240 — whose three scope
axes were a *selector* among the caller's own authorities —
there is nothing here to select: the decision id names one row
and that row already knows its rail. A `network` field would be
either redundant or a lie.

The PHASE 4 hostile body is refused as an **activation** claim,
in any key order (`R4`, `R5`):

```json
{ "approved": true, "activation": true, "decision": "APPROVED",
  "environment": "PRODUCTION", "network": "USDT_TRON",
  "provider": "FAKE_PROVIDER", "direction": "PAYOUT",
  "approverId": "attacker" }
```

**Evidence drift is reported before readiness** (`W4`). An
integration whose evidence changed *and* which is not ready
should be told the first thing, because that is what makes the
approval itself stale — a reader told only "not ready" might
re-approve on evidence nobody re-checked.

**Each world fact has its own refusal reason** (`W8`).
Collapsing seven facts into `NOT_READY` would be shorter and
would tell the reader nothing about what to go and fix.

**CP234's verifier is reused, not duplicated.** That verifier
checks a CP233 audit record against a hash chain; a CP240
decision is a different object with its own binding. So CP241
imports CP234's *drift vocabulary* — ten codes map onto handoff
reasons — and re-runs CP232's evaluator through CP240's
`assessIntegration`, so the world is re-read through the same
evaluator the decision was made with rather than a second,
divergent copy (`W18`, `W19`).

**CP229's blockers are mapped by prefix**, so a new `VALIDATOR_*`
code added by a future checkpoint makes the validator unready
automatically — the fail-closed direction (`W20`).

---

## `performActivation` refuses

Two independent reasons, and the suite asserts both: there is no
activation implementation in this deployment, and there is no
activation authority to reach one with.

It takes **no arguments**, so there is nothing to pass that could
change the answer (`X2`), and it does **no work at all** — opens
no connection, loads no handoff, reads no configuration. `Z19`
pins that its body contains no `if` and no `activated: true`:
**there is no branch in it for a mutant to weaken into a
success.**

It is not simply absent, because a missing function is a
`TypeError` at some future call site — a refusal by accident.
This is a refusal on purpose, with a stable code.

---

## Verification

**`ProductionActivationHandoffTest.js` — 274 assertions, 0
failed**, real PostgreSQL, SCRATCH fixtures only. Every approved
decision it rests on is built through CP239's and CP240's real
services.

```
C(19) R(31) B(20) A(19) T(8)  W(20)
I(14) P(12) D(26) G(12) U(14) X(27)
Z(25) O(9)  P-AFTER(18)
```

**Mutation testing: 131 mutants, 127 killed, 4 documented
equivalents.**

Seven survived the first pass and every one exposed a real gap:

- **`M1` / `M26`** — widening the state and event vocabularies
  was masked by the separately named "is not an activation"
  CHECKs. Closed by asserting each vocabulary CHECK lists
  *exactly* its permitted values, so widening either layer alone
  now fails.
- **`M5`, `M6`, `M7`** — the decision-scope match was masked by
  the *authority*-scope match, because the test operator's
  authority happened to cover only the right rail. Closed by
  `D3b`: an authority that **does** cover the rail the handoff
  claims, against a decision about another rail — so only the
  decision check can refuse. `D3c` proves the same covering
  authority accepts a handoff whose decision really is about
  that rail.
- **`S3`** — the correlation-id screen was exercised as a pure
  function and never *through the service*. Closed by `B17`.
- **`S15`** — the world read for the wrong rail. Every rail is
  equally unready today, so no runtime observation can tell the
  two apart; pinned structurally by `Z3b`, with `Z3c` proving
  the pin rejects a literal-substituted version.
- **`S16`** — a badly built mutant of mine: `{…} && f()`
  evaluates to `f()`, so it changed nothing. Rebuilt to drop the
  call, then killed.

### Four equivalent mutants, documented rather than contorted

| Mutant | Why no test can kill it | Pinned by |
|---|---|---|
| `M9` — the trigger's capability check removed | the FK points only at the activation-authority table, whose own CHECK names exactly one capability | `Z21` |
| `M45` — the trigger's `NOT FOUND` branch removed | the FK guarantees the decision exists; when it does not, the insert never reaches the trigger | `Z18` |
| `C35` — `JSON.stringify` dropped from the identity | the `field=value` prefix in a fixed order is **already injective**; quoting is belt-and-braces | `B12`, `B12b` |
| `S31` — the provisioner null-check removed | CP239 made `provisioned_by` a NOT NULL foreign key, so the lookup cannot return null | `Z23` |

`C35` is the interesting one: the mutation run *proved* the
quoting was doing no work. It is kept and pinned anyway, with
the reason written down — the prefix scheme is injective only
while the field list is **fixed**, and the day somebody makes it
variable, the quoting is what still holds.

`pah_production_is_unactivated` is in the same family as CP240's:
the scope trigger refuses a PRODUCTION row first, so the CHECK
is masked in ordinary use. `G5` disables the trigger **inside a
transaction that is always rolled back** and watches the CHECK
bite on its own; `D21` proves the trigger is enabled again and
no row was left behind. The same technique reaches six other
masked CHECKs in section `D`.

---

## Regression

- **191 suites** against real PostgreSQL: **188 pass, 3 skip, 0
  fail — 14,844 assertions passed, 0 failed.** The three skips
  are CP-era tournament fixtures needing seeded data.
- `ProductionGateTest` separately: **33/33 with `NODE_ENV`
  unset**, 32/1 under `NODE_ENV=test` — the known harness
  artifact, unchanged.
- `npm audit --omit=dev` → **0 vulnerabilities**.
- `npm run build` → ENVIRONMENT_BLOCKED on Linux as always:
  `✓ 108 modules transformed`, then
  `[lightningcss minify] Cannot find module '../lightningcss.linux-x64-gnu.node'`.
- No raw NUL, no CRLF, no bypass flag, no secret, no endpoint in
  any CP241 file. Nothing staged, nothing committed.

### Fifteen inventory bindings narrowed, none deleted

Across ten suites: the migration census gains 028, the payments
module list gains the two CP241 modules, `ScratchDatabaseTest`
gains three tables and six indexes — each with a written review
of what CP241 adds and why it is safe in that suite's terms.

**CP240's `X14` was narrowed for a subtler reason.** It asserted
that *nothing* outside the decision modules and its own suite
imports them. CP241's handoff legitimately depends on CP240: its
contract imports the `DECISION` vocabulary so only an APPROVED
decision can be handed off, and its service imports
`assessIntegration` so the world is re-read through the same
evaluator. The binding now names an explicit list of permitted
importers rather than a count somebody can pad, and still says
what it said: nothing *else* imports them.

---

## Invariants

```
AUTHORITIES
  grantable                        ["RECONCILIATION_OPERATOR"]
  PRODUCTION_ACTIVATION_APPROVER   not grantable, 0 production rows
  ..._APPROVER_PROVISIONER         not grantable, 0 production rows
  PRODUCTION_ACTIVATION_OPERATOR   not grantable, not even a KNOWN
                                   authority, 0 production rows
  capability state                 NOT_PROVISIONED

DECISIONS AND HANDOFFS
  production approval decisions    0
  production activation handoffs   0
  production activations           0 - and there is no table
                                   that could hold one
  handoff states                   ["ELIGIBLE", "REFUSED"]
  activation implementation        null
  performActivation                activated false,
                                   ACTIVATION_NOT_IMPLEMENTED

SEPARATION   provisioner != approver != activation operator
             authority != eligibility != decision != handoff
                                                  != activation

COMMERCIAL   known networks 6 | supported 0 | validators 0
             deposit allowlist [] | payout allowlist []
             deposit rail false | withdrawal send false
             compliance false

PHYSICS      FIXED_TIMESTEP 1/480 | MAX_STEPS 16
             REST_SPEED 0.02 | BALL_FRICTION 0.18
             BALL_RESTITUTION 0.94 | BALL_CCD true
             REST_STABLE_TIME 0.28
```

An ELIGIBLE handoff exists in the test database, and **every one
of the commercial numbers above is unchanged** — which is the
whole point of the checkpoint.

No money moved. No wallet, escrow, withdrawal or settlement row
created.
