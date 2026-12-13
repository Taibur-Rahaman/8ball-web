# CP254 — Deposit Event Lifecycle & Re-evaluation

**Status: PASS — DEPOSIT LIFECYCLE SAFE**
**Date: 2026-09-23**
**Predecessor: CP253 — PASS — DEPOSIT ACTIVATION AUDIT COMPLETE**

```
DEPOSIT_RAIL_STATUS = NOT_ENABLED
real deposits       = 0
external calls      = 0
commerciallyMoneyRailReady = false
```

---

## 1. The defect, and the smallest correct fix

CP253 measured that the credit processor had ten refusal paths
and **every one returned `OUTCOME.REJECT`**, which the sweep
writes as `REJECTED` — terminal, never selected again.

Nine of those are right. An unsigned event, a wrong network, an
unknown reference, an amount mismatch, a consumed intent: each
is a **permanent property of the stored row**, fixed at
ingestion and never updated. Re-evaluating them is arithmetic
on unchanging inputs, so terminality is correct and keeping it
is a security property.

The tenth is a question about an **instant**. CP250's entire
thesis is that compliance decisions expire, that monitoring goes
unavailable, that reviews conclude. A refusal computed at one
moment says nothing about the next one — and giving it
permanent consequences meant a deposit refused during an outage
was dead forever, with money received and nothing consumed.

**The fix derives the outcome from the decision's own refusal
reasons.** Permanent → `REJECT`. Temporary → `FAIL`.

```js
const disposition = dispositionForDecision(decision);

return {
    outcome: disposition === DISPOSITION.PERMANENT
        ? OUTCOME.REJECT
        : OUTCOME.FAIL,
    reason: REFUSAL.COMPLIANCE_NOT_PERMITTED
};
```

---

## 2. No new state was needed

Phase 3 asked for the smallest state-machine change, using
existing terminology if a compatible state exists. One did:

| Property | `FAILED` |
|---|---|
| retryable by the sweep | already `[RECEIVED, FAILED]` |
| `FAILED → CREDITED` | already a legal transition |
| preserves row, provider, amount, asset, network, reference | same row, only status/reason/attempt change |
| creates a second event | no |
| bounded | already `PAYMENT_EVENT_MAX_ATTEMPTS = 12` |

So CP254 added **no state, no column, no migration** — the
migration census is unchanged at 32 — and no new retry number.
The compatible state was already there; nothing had ever routed
to it, because the processor returned `REJECT` ten times out of
ten and `FAIL` zero.

---

## 3. The taxonomy, measured

**11 permanent, 1 temporary** at the event level.
**17 compliance reasons, all temporary** — and that is a
measured result, not a shrug. Four groups, four reasons for the
same answer:

1. **Time-varying by construction** — evidence expires,
   monitoring returns, a pending check completes, a review
   concludes.
2. **Caller-shape defects** — `NOT_AN_OBJECT`,
   `UNKNOWN_ACTION`, `MISSING_SUBJECT`. These indicate a *bug in
   the calling code*, not a fact about the deposit. A bug gets
   fixed and deployed, after which the same row evaluates
   differently. Marking them permanent would let a deployable
   defect destroy real money.
3. **Internal faults** — `EVALUATION_FAILED`,
   `CLOCK_UNAVAILABLE`. Transient by definition.
4. **`COMPLIANCE_NOT_SATISFIED`** — the one a reader expects to
   be permanent. It is not, and the reason is recorded rather
   than assumed: deciding that a subject is *forever* ineligible
   is a legal determination about a person, and CP253 measured
   that no such determination is available here. Recorded as
   `EXTERNAL_POLICY_REQUIRED` rather than invented.

**Totality is asserted in both directions** against the live
enums — every gate refusal has a disposition, every disposition
names a real refusal, and the two sets are the same size. A
table that has fallen behind the code silently defaults, and the
default is the whole question.

---

## 4. The fail-safe default is deliberate, and asymmetric

An unknown, blank or malformed refusal code is **TEMPORARY**.

The two mistakes do not cost the same. Treating a permanent
problem as temporary costs at most twelve retries, every one of
which refuses. Treating a temporary problem as permanent
destroys a real deposit — which is the bug CP253 found.

It can never cause a credit: only a PASS from the gate does
that, and the disposition is not consulted on the PASS path.

---

## 5. Temporary means "ask again", never "allow"

Every later attempt re-runs the **entire** function from the
stored row: observation, reference, intent lock, amount, and the
full gate against evidence current at *that* instant. Nothing is
carried forward, nothing is cached, and the CP250 TOCTOU
property is untouched.

Exercised at the real durable boundary across every temporary
condition — no evidence, a FAILing dimension, PENDING,
REVIEW_REQUIRED, NOT_AVAILABLE, a missing dimension, evidence
for another subject, absent monitoring, a caller-asserted CLEAR,
a monitoring result carrying a riskScore, and expired evidence.
In every case: no credit, no consumption, event left `FAILED`,
and then **credited once the problem clears**.

Freshness is re-evaluated, never reused: evidence valid at one
instant and expired at a later one refuses at the later one, and
an expired PASS does not rescue an event refused earlier.

---

## 6. Exactly one financial effect

The whole risk of making a refusal retryable is that a retry
becomes a second credit. On real PostgreSQL:

| Scenario | Result |
|---|---|
| refuse → pass → credit → three more sweeps | **one** ledger row |
| refuse → **two concurrent** permitted sweeps | **one** credit |
| refuse → **four concurrent** sweeps | **one** credit |
| refuse ×3 → pass | **one** credit, 4 attempts counted |
| credit, then status tampered back to `RECEIVED` | **one** credit — the unique index holds |
| second event quoting a consumed intent | `REJECTED`, terminal |

Identity is preserved throughout: no second payment event, no
second intent, same row id, same provider identity, same amount,
currency, network, finality, reference and `received_at`. The
ledger row carries the **original** external identity. A retry
is a retry of the same event.

---

## 7. Permanent rejection is unchanged

Asserted by **status**, every time — a permanently-refused event
that quietly became retryable would still never credit, so an
outcome-only assertion could not see the difference.

Unsigned, unfinalised, wrong network, unsafe amount, amount
mismatch, unknown reference, consumed intent: all `REJECTED`,
all terminal, all untouched by a second sweep, all with their
attempt count unchanged.

A non-USDT currency turned out to be unconstructible — migration
008 constrains the column, so PostgreSQL refuses it before any
control in the processor sees it. Asserted as its own fact,
because *"the test could not build this"* and *"the system
prevents this"* are very different sentences.

`REJECTED` is not retryable, historical rejections were not
resurrected, and `RETRYABLE_STATUSES` is still `[RECEIVED,
FAILED]`.

---

## 8. A drift nobody was checking

Three state-machine mutants survived the first campaign, and the
diagnosis was worth more than the mutants.

`DepositStateMachine` **declares** the lifecycle;
`PaymentEventRecovery` **enforces** it with its own
`RETRYABLE_STATUSES`. The machine's tables are descriptive — so
they could drift out of agreement with the operative ones and
nothing would notice. The contract could say `REJECTED` is
non-terminal while the sweep still refused to select it.

A contract nobody checks is a comment with punctuation. Eight
assertions now require the two tables to agree, to be disjoint,
to cover every state, and for no terminal state to have an
outgoing transition.

---

## 9. Operator boundary

Making an event retryable creates a new temptation: flipping a
status to turn *awaiting compliance* into *credited*. Structural
reasons it cannot happen:

- exactly **one** production module writes `status = 'CREDITED'`,
  and that write requires `OUTCOME.CREDIT` from the processor
- which requires `executionPermitted` on a **WeakSet-branded**
  decision — measured: a forged `{permitted: true}` credits
  nothing and is refused as a compliance failure
- **no route** issues `UPDATE payment_events`
- `COMPLIANCE_REVIEW_REQUIRED` is temporary, and temporary means
  the gate is asked again — not that it answers differently

---

## 10. Retry policy, measured not invented

Ceiling 12 attempts, 5-minute grace, batch limit 20, enforced in
the selection query. Exercised: an event **at** the ceiling is
no longer selected; an event **one below** still is. So
compliance polling is bounded, and the bound is one that already
existed.

A stranded event is left `FAILED` with its reason and attempt
count intact — visible, not silently rejected, and creating no
money by waiting. What should *happen* to it is an operational
policy question with no policy evidence, so no refund,
auto-rejection or write-off was invented; CP253's alerting gap
already records it.

---

## 11. Reconciliation

An awaiting-compliance event raises **no discrepancy** — it is
not missing money. A later-credited event reconciles cleanly. A
permanently rejected event reconciles cleanly. And the
reconciler still detects a real discrepancy, so none of those
three passes because the reconciler is broken.

---

## 12. Audit trail — what it can and cannot do

The existing table records the refusal reason, an incrementing
attempt count, a stamped last-attempt time, the credit time and
the beneficiary. No second table was created.

It records the **latest** reason, not a per-attempt history —
measured and recorded as a limitation rather than fixed by
inventing a history table, which would risk becoming an
authorization source. No compliance decision is stored anywhere:
zero columns match `complian|kyc|aml|sanction`, and nothing
reads a column to decide.

---

## 13. Mutation campaign — 63 mutants, 63 killed

Zero survivors, zero crashes, zero invalid.

Families: the disposition table (every entry, both directions),
the default direction, the whole-decision rule, the processor
wiring, the sweep's persistence and selection, the state
machine, real payment controls, the posture, and CP253's record
of the finding.

Four mutants found real gaps rather than confirming strength:

- **SM01/SM04/SM05** — the declarative/operative drift above.
- **DF07** (`every` → `some`) survived as a *circumstantial*
  equivalent: with no permanent compliance reason, both are
  always false. That is an equivalence of circumstance, not of
  meaning — the moment a policy makes one reason permanent,
  `some` would let a single permanent reason destroy an event
  that also has a resolvable temporary one. Pinned structurally
  and by the circumstance that makes it equivalent, and it now
  dies.

Two mutants reported `CRASH_NOT_KILL` and neither was a
survivor: one was a sandbox database outage, the other was **my
own assertion throwing** on a renamed matrix row instead of
failing. A crash is not a kill, so the brittle lookup was
guarded — it was hiding a real mutant.

---

## 14. Blast radius

One new pure module and one branch. The observation contract,
state machine, sweep, gate and ingestion path are all untouched
by it. Exactly one production module imports
`RefusalDisposition`, and CP252's *exactly one gate importer*
invariant still holds.

`RefusalDisposition.js` imports nothing, reads no `process.env`,
performs no credit operation, issues no query, opens no route or
scheduler, and makes no external call. The only mention of
crediting in it is `temporaryMeansCredit: false` — a denial.

---

## 15. Assertions narrowed, never deleted

CP254 changed real behaviour, so assertions that pinned the old
behaviour had to move. Each records what it protected:

- **CP252 B12** and **CP253 O6c/O7/O7b/O7f** asserted `REJECTED`
  and terminal. Kept and **inverted** — the pair is now the
  regression test for the original finding.
- **Global sweep counters** (`credited === 1`, `credited === 0`)
  in CP251, CP252 and CP253 were only ever exact because a
  compliance refusal used to be terminal, so refused events
  stayed out of reach. Re-pointed at the **per-user financial
  effect** — the same lesson CP251 learned one level down.
- The five payments-inventory tripwires fired at 30 → 31 and
  were narrowed with the reason recorded.

---

## 16. Regression

**205 suites — 201 PASS, 0 FAIL, 3 pre-existing SKIP, 1
connectivity script with no tally.**

**19,052 assertions passed, 0 failed, 52 skipped.**

CP254's own suite: **327 passed, 0 failed.**

The documented tournament teardown race was not weakened and did
not reproduce. `npm audit`: **0 vulnerabilities**. ProductionGate
with `NODE_ENV` unset: **111 passed, 0 failed**. Migration
census: **32**, with 009 still the deliberate gap.

---

## 17. Physics

```
add149d0317e05dfe7a4d4494069d7dbaeb228ae8288d1cb31aadf8f793e464a  src/game3d/physics/PhysicsConstants.js
08a8bf85c7239f4ee322dac8d784ce4e4e013fa14bcca584441e6af225ec4644  src/game3d/gameplay/TurnController3D.js
0cff9e2948c990f85bc2322c4a12dea5780d1ade8d73e668bdb9ce525f1750e4  (physics + gameplay tree digest)
d370c7dd533c90d08fd7da54b2289853ea8e72200f1900d1b779705c78581d2d  server/game/ServerPoolSimulation.js
```

Byte-identical to CP247.1 through CP253.

---

## 18. Final posture

| Invariant | Measured |
|---|---|
| event refusals — permanent / temporary | **11 / 1** |
| compliance refusals — permanent / temporary | **0 / 17** |
| policy gaps recorded | **2** |
| temporary means retry / means credit | **true / false** |
| disposition can authorize | **false** |
| deposit rail | **NOT_ENABLED** |
| ingestion configured | **false** |
| supported networks | **0** |
| execution gate | **WIRED_RAIL_CLOSED** |
| CP253 blockers | **19**, blocking matrix rows **9** (was 10) |
| `commerciallyMoneyRailReady` | **false** |

The CP253 blocker `COMPLIANCE_REFUSAL_IS_TERMINAL` is marked
`resolvedBy: CP254` and **kept in the table** — a blocker that
vanishes on being fixed leaves no record that the system ever
had the defect. Recovery moved from PARTIAL/blocking to
IMPLEMENTED/not-blocking because the system changed, and the
assertion guarding that row requires the evidence string to name
the fix, so the matrix cannot be upgraded by rewriting prose.

---

## 19. What this does not mean

The deposit event lifecycle now distinguishes a temporary
execution refusal from a permanent rejection, and a deposit
refused while compliance is unavailable can be credited later if
and only if the gate genuinely permits it at that later instant.

It does **not** mean deposits are enabled, that compliance is
implemented, or that any refusal is now more likely to become a
credit. Eighteen of CP253's nineteen blockers are untouched —
still no provider, no registered validator, no compliance
vendor, no monitoring engine, no destination mapping, no
confirmation model, no transaction hash, no approval, and no
legal determination.

One blocker closed. The rail is exactly as shut as it was.

---

## CP254 STATUS: PASS — DEPOSIT LIFECYCLE SAFE
