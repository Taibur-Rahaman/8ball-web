# CP244 — Production Control-Plane Recovery & Failure Atomicity

CP243 proved the chain is connected. This proves it is
**failure-safe**: that no half-finished operation can leave
behind authority, approval, activation eligibility, or activation
capability that nobody granted.

> **CP244 activates nothing and creates no production anything.**
> **Production authorities 0 · decisions 0 · handoffs 0 ·
> executions 0 · activations 0.**

---

## Phase 0 — the four boundaries, measured

The pool was wrapped and the statement stream of each service
printed as it ran. All four have the same shape, and **the audit
is inside the transaction in every one of them**:

```
BEGIN
SELECT … FOR SHARE     the actor's authority
SELECT                 the idempotency probe
INSERT                 the artifact
SELECT                 the chain lookup     (CP241, CP242)
INSERT                 the audit
COMMIT
```

Two things the source does not say out loud, and the measurement
did:

**CP241 and CP242 screen the upstream artifact on the POOL,
before the transaction opens.** That read is a time-of-check
outside the transaction. Section RV races a revocation into the
gap deliberately rather than trusting the comment that says the
trigger re-checks — and the trigger does.

**A refusal can commit.** A handoff refused for stale evidence is
written, as a REFUSED row with its own audit. So "nothing was
written" is the wrong assertion for a refusal; "nothing ELIGIBLE
was written" is the right one.

---

## Phase 1 — a seam with no flag in it

`server/tests/support/controlPlaneFailure.js`. **No production
file changed.** The services already take their database handle
as a parameter, so a test hands them a handle that fails at a
named point; production passes the default pool and cannot reach
it. There is no environment variable, no `NODE_ENV` check, and no
branch in any service a mutant could flip on.

Six points — `AFTER_AUTHORIZATION`, `AFTER_PRIMARY_WRITE`,
`BEFORE_AUDIT`, `AFTER_AUDIT`, `BEFORE_COMMIT`, `AFTER_COMMIT` —
in two modes, a thrown error and a **destroyed socket**.

Section N audits the injector before trusting it: it must fire,
it must refuse an unknown point rather than silently doing
nothing, and `report()` must not lie. An injector that quietly
missed would make every atomicity assertion in the file vacuous.

---

## Phases 2–6 — artifact and audit, or neither

Each stage, at each of the six points, in both modes. The
measurement is the same every time:

| Failure point | authority/artifact | audit |
|---|---|---|
| after authorization | 0 | 0 |
| after primary write | 0 | 0 |
| before audit | 0 | 0 |
| after audit | 0 | 0 |
| before commit | 0 | 0 |
| **after commit** | **1** | **1** |

Never an artifact without its audit. Never an audit without its
artifact. And cross-stage: a rolled-back provisioning act leaves
the approver **indistinguishable from a stranger** — the same
refusal code, byte for byte.

---

## Phase 7 — what is honestly knowable

Four moments, and they are not equally knowable. Three are
certain; the fourth is not, and it is the one that matters.

**Dropped after COMMIT: the rows are there and the caller never
learned.** Two halves, both pinned:

- **The safety half holds.** Not one of the four services claims
  success at any connection-loss moment, at any stage. `C8` runs
  all twelve combinations.
- **The accuracy half does not.** CP240, CP241 and CP242 end
  `translate()` with an unconditional
  `return …_REFUSAL.MALFORMED_REQUEST`, so a dropped socket comes
  back as *"your request was bad"*. The request was fine; the
  network broke, and the work was done. `C9` records that as it
  stands and **fails the day an uncertain result is added** —
  which is when this note gets rewritten.

CP239 is different: it **rethrows** an error it does not
recognise. That is a different contract for the same event, and
`N8b`–`N8d` and `L4` record it rather than smoothing it over.
Neither shape is unsafe; the retry is what resolves the
uncertainty.

---

## Phases 8–14

**Retry** rides the three unique indexes CP240–CP242 already
shipped — `idx_pad_idempotent`, `idx_pah_idempotent`,
`idx_pae_idempotent`. No global mechanism was invented (`R8`
pins the list at exactly those three). Ten retries create one
row.

**A correlation id is a request, not an authorization.** Two
different approvers sharing one id produce **two** decisions, not
one; the idempotency key is *(authority, scope, correlation id)*.
`ID4b` is the trap: a literal backslash-n is two printable
characters and is accepted, while a real newline is not.

**Revocation** races authorization and either wins or waits.
`RV1` proves the blocking at the database — while a stage holds
`FOR SHARE`, revoking that authority times out. `RV9` puts a
revocation exactly between CP242's screening read and its
transaction; the transaction catches it.

**Evidence drift** — the snapshot semantics are stated exactly
rather than overclaimed. The world is a **parameter**; nothing
re-reads it mid-call. What is enforced is that an artifact can
only be written while it still matches the **stored** evidence it
claims. `EV1b` was written wrong first and corrected by
measurement: the execution service *does* import three
world-reading names, but every use is in `describeExecutionState`
and none is in `performActivation`.

**Leakage** — a database error carrying a connection string, a
password, a table name and a stack frame comes back as a refusal
code containing none of them.

**Process interruption** — SIGTERM, SIGINT and SIGKILL during a
live transaction. PostgreSQL rolls back all three.

---

## Phases 15–19

**The recovery scan** counts twelve kinds of control-plane
inconsistency and reads **zero** after every injected failure —
and `S15` plants one inside a rolled-back transaction to prove
the scan can see one.

**Phase 16, answered by trying it.** `openDiscrepancy` refuses a
control-plane finding: the table's subject columns are
`subject_user_id`, `subject_withdrawal_id` and CP235's
`subject_approval_id`, all foreign keys into tables a
control-plane artifact does not relate to, and the type CHECK
names fifteen codes, none of them a control-plane category. **The
honest answer is a documented gap.** CP244 added no discrepancy
type, no subject column, no module under `server/reconciliation/`,
and no timer.

**A real PostgreSQL restart** runs inside the suite. Migrations,
constraints, triggers, the audit trail and every row survive; the
chain still works; nothing was granted by the restart; production
is still off.

---

## Phase 20 — 82 mutants, 80 killed

The first pass killed **51**. That was the useful result: the
thirty-one survivors were all one shape — a database guard or a
contract vocabulary that the service refuses *in front of*.
Everything up to that point drove the services and counted what
survived, which proves the services behave and proves nothing
about the database. **A failure is exactly the moment the
application is not in charge**, so section G was written to reach
each guard with nothing ahead of it, every case with an accepted
twin. Six of my own mutants were badly built and rebuilt rather
than counted.

### One claimed equivalent that was not

`X01`/`X02` gut each trigger's "no such upstream artifact"
branch. Two guesses, both wrong, then the measurement:

1. *The foreign key refuses first, so the branch is unreachable.*
   No — a `BEFORE INSERT` trigger fires **before** PostgreSQL
   checks foreign keys. The branch is reached.
2. *Then asserting the error code kills it.* No — with the branch
   gutted, `hand` is NULL and the **next** clause catches it,
   because `NULL IS DISTINCT FROM anything` is true. Same code,
   different sentence.

Only the message tells them apart, so `EQ1`/`EQ1b` read it —
a coupling to trigger text taken deliberately and only there,
because the alternative was calling a reachable branch
equivalent.

### Two real equivalents

| Survivor | Why no test can kill it | Pinned by |
|---|---|---|
| `X08` | `provisioned_by` is NOT NULL with a key, so the provisioner lookup cannot return null — and the audit's own NOT NULL would refuse the row anyway | `EQ2`, `EQ2b` |
| `N03` | the `UPDATE` after the read takes a row lock by itself, so the explicit `FOR UPDATE` is belt-and-braces: removing it changes no observable ordering | `EQ3`, `EQ3b` |

The loud ones are all dead: `T03`–`T06` move the audit out of the
transaction; `T07`/`T08` commit before it; `T09`/`T10` swallow a
failure and report success; `P01`/`P02` return `activated` or
`performed` true; `P06` makes the provisioning service grant
itself an authority; `F01` bypasses the injector itself.

---

## Verification

**`ProductionControlPlaneRecoveryTest.js` — 332 assertions, 0
failed**, real PostgreSQL, SCRATCH fixtures only.

```
G(45) A(38) X(32) Z(22) N(21) S(16) RV(15) B(15)
R(14) C(14) ID(13) EV(12) L(11) IR(9) EQ(9)
RC(8) H(8) XS(7) K(7) PR(6)
```

- **194 suites: 191 pass, 3 skip, 0 fail — 15,815 assertions
  passed, 0 failed.**
- `ProductionGateTest` separately: **33/33 with `NODE_ENV`
  unset**, 32/1 under `NODE_ENV=test` — the known harness
  artifact.
- `npm audit --omit=dev` → **0 vulnerabilities**.
- `npm run build` → `✓ 108 modules transformed`, then
  ENVIRONMENT_BLOCKED on Linux as always.
- No raw NUL, no CRLF, no bypass flag, no secret in any CP244
  file. Nothing staged, nothing committed.

### One pre-existing intermittent, investigated not dismissed

`TournamentRestartRecoveryE2ETest` failed once in the chunked
run, on `K5 no connection to the scratch database lingers`.
Investigated rather than waved through:

- It **reproduces standalone**, about **1 run in 6**, in a fresh
  process with no CP244 code loaded (5 passes, 1 failure over
  six runs).
- The lingering connection is that suite's own server finishing
  `UPDATE match_players SET left_at` after its pool-closed
  check — a teardown race in its own harness.
- CP244 touched neither that suite nor anything it imports.

It passed on the completing run. The assertion was **not**
weakened to make it green.

### Bindings narrowed, none deleted

Three permitted-importer lists — CP240's, CP241's and CP242's —
now name `ProductionControlPlaneRecoveryTest.js`, which
legitimately drives all four services read-only through injected
failures. Each with a written review beside it.

---

## Invariants

```
CONTROL PLANE
  transaction boundaries mapped    4
  failure points injected          6
  stages proven atomic             4
  orphans                          0
  audit orphans                    0
  scope drift                      0
  actor mismatch                   0
  evidence drift                   0
  duplicate live authority         0

PRODUCTION
  authorities 0 | decisions 0 | handoffs 0
  executions 0  | activations 0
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

Every failure point was injected at every stage, the database was
restarted under a live control plane, and the commercial posture
is byte-identical to before any of it ran.

No money moved. No wallet, escrow, withdrawal or settlement row
was created.
