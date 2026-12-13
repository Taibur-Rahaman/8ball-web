# CP235 — Approval Drift Persistence & Operational Monitoring

```
Known networks:                  6
Supported production networks:   0
Production validators:           0
Production providers:            0
Credentials:                     NOT_CONFIGURED
Deposit:                         NOT_ENABLED
Payout:                          NOT_ENABLED
Compliance:                      NOT_CONFIGURED
Approval authority:              NOT_PROVISIONED

Approval records in production:  0
Drift findings in production:    0
```

**CP235 detects and records drift.**
**CP235 does not repair drift.**
**CP235 does not revoke approval automatically.**
**CP235 does not disable a rail automatically.**
**CP235 does not modify network or provider configuration.**
**CP235 does not move money.**

---

## 0. The four gaps CP235 found

CP234 could already tell you an approved rail no longer matched
the system. What it could not do was write that down: the
existing discrepancy system refused the finding outright, and
every attempt to store one was established by running the code.

**1 — `discrepancyIdFor` returned NULL for an approval.**

```js
discrepancyIdFor({ discrepancyType: "NETWORK_NO_LONGER_SUPPORTED",
                   userId: null, withdrawalId: null })  // -> null
```

CP186's identity names a withdrawal or a wallet. An approval is
neither, and `openDiscrepancy` refuses a finding it cannot name
rather than inventing an id. Approval drift was not awkward to
store; it was **unstorable**.

**2 — `discrepancy_type` was CHECK-constrained to five ledger
codes.** CP234 has forty-six. `23514`.

**3 — There was no approval subject column.** `subject_user_id`
and `subject_withdrawal_id` are foreign keys into tables an
approval does not relate to.

**4 — `severity` allowed INFO, WARNING and CRITICAL.** The
CRITICAL/HIGH distinction the brief asks for was `23514`.

## 1. It extends. It does not duplicate.

The brief forbids a second discrepancy system and a second
run-history system. Migration 023 **widens 016** rather than
competing with it, and everything that already worked is reused
unchanged:

| Concern | Owner | How CP235 uses it |
| --- | --- | --- |
| Discrepancy storage | CP189 | `recordReconciliationFindings`; the sweep issues no INSERT of its own |
| Deterministic identity | CP186 | same `discrepancy::` shape, third subject kind |
| Recurrence | CP189 | `observation_count` bump on the partial live index |
| Lifecycle | CP186 | `OPEN / ACKNOWLEDGED / RESOLVED`, unchanged — no `RECURRED` added |
| Persistence outcome | CP190 | `CLEAN / FINDINGS_PRESENT / PERSISTENCE_FAILURE`, verbatim |
| Run history | CP192 | `beginRun` / `completeRun` |
| Signals | CP191/CP193 | `RECONCILIATION_*` signals; the sweep decides, CP223 emits |
| Review | CP187/CP188 | the existing operator act, with its existing authority |
| Locking | CP218/CP221 | `FOR UPDATE SKIP LOCKED` |
| Cadence | server.js | the existing reconciliation tick — **no second timer** |
| Shutdown | CP194 | awaited inside the existing tick — no second drain barrier |

A second discrepancy system would mean two lifecycles to keep in
step, two recurrence models, two review paths, and eventually two
answers to "is anything wrong".

## 2. Categories in the type column, codes beside it

Forty-six values in a triage constraint is not triage — and 016's
own comment says the CHECK exists "so a direct INSERT cannot
invent a category nobody triages".

So `discrepancy_type` keeps doing what it was built for and gains
**ten categories**, each answering "who is woken and what do they
do":

```
APPROVAL_AUDIT_INTEGRITY   a security incident: somebody edited a decision
APPROVAL_EVIDENCE_DRIFT    the evidence changed, went stale, or is gone
APPROVAL_NETWORK_DRIFT     the chain is not what was approved
APPROVAL_VALIDATOR_DRIFT   the address validator is gone or changed
APPROVAL_PROVIDER_DRIFT    provider, capability or credential
APPROVAL_COMPLIANCE_DRIFT  a legal escalation
APPROVAL_COMMERCIAL_DRIFT  licence, jurisdiction, KYB, custody
APPROVAL_OPERATIONS_DRIFT  an infrastructure ticket
APPROVAL_AUTHORITY_DRIFT   who approved it, and whether they could
APPROVAL_LIFECYCLE         superseded, revoked, expired — usually nothing
```

The precise CP234 code goes in its own `drift_code` column,
**deliberately not constrained to a list**: CP234 owns the
vocabulary and its suite asserts it is closed and fully reachable.
Restating forty-six strings in SQL would create a second
vocabulary that can drift from the first. Only the *shape* is
constrained, so a free-text sentence or an exception message
cannot land there.

## 3. Finding identity

```
discrepancy::approval::<approvalId>::<direction>::<driftCode>
```

Bound to the approval, the direction and the code — and to
nothing else. Not `checkedAt`, not the occurrence count, not a
random value, not exception text. **The same drift observed a
hundred times is one finding.**

The direction is in the key even though CP233's approval id
already encodes it, because a key that must be decoded to be
understood is a key somebody will mis-decode.

A finding this model cannot name *or* categorise is **skipped**,
not given a default: a random id is not an identity, and an
arbitrary category is not triage.

## 4. Severity — four values, not five

| | |
| --- | --- |
| `CRITICAL` | the approval is void: integrity failure, identity change, compliance, licensing, authority |
| `HIGH` | a capability it depended on is gone: recovery, credentials, backup, restore |
| `WARNING` | real, and not why the rail is unsafe today: alerting, on-call, reconciliation |
| `INFO` | a decision somebody took: superseded, revoked, expired |

**MEDIUM and LOW were deliberately not added.** The brief permits
them "only where the condition genuinely does not invalidate the
approval" — and every CP234 drift code invalidates it; that is
what INVALID means. The only findings that don't are the lifecycle
ones, and those are INFO. Two values nothing can produce is dead
vocabulary in a CHECK constraint.

`WARNING` is kept because the ledger codes already use it. One
column, one widened vocabulary, no second scale.

An **unclassified** code is CRITICAL, not INFO — a finding nobody
has classified is the last thing that should be quiet. And because
that default makes membership of the CRITICAL list behaviourally
invisible, `CLASSIFIED_DRIFT_CODES` is exported and asserted
**total and exact** over CP234's vocabulary (D17c). Two mutants
survived before that existed.

## 5. State, recurrence and resolution

The lifecycle is CP186's three states. No `RECURRED` was added.

**CP235 does not auto-resolve, and the schema is why.** Migration
016 makes `resolved_by` a NOT NULL foreign key into `users`, so a
RESOLVED row means *a person* resolved it. Auto-resolving would
need a synthetic user — inventing an operator to make a status
column agree with a sweep.

So when drift disappears the finding simply stops being observed:
`last_observed_at` stops advancing, `observation_count` stops
climbing, and `describeApprovalDriftPosture` reports it as
**stale** without changing a row. A stale finding is the
operator's signal that it is now safe to resolve.

**Recurrence falls out of the existing index.** 016's live unique
index is partial on `status <> 'RESOLVED'`, so a resolved finding
is outside it and the same drift returning re-opens as a **new
row** while the resolved one stays exactly as the operator left
it. History is preserved by the index, not by discipline — D31
asserts both rows exist and the resolved one is byte-identical
afterwards.

## 6. The sweep

```
claim a batch (FOR UPDATE SKIP LOCKED)  ->  COMMIT  ->  release
verify each, in memory, holding nothing
persist through CP189, one finding at a time
report
```

**No transaction is held across a verification** (D43), and no
single transaction wraps the batch — CP189 already explained why:
one unstorable finding must not discard every real one detected
beside it.

Bounded on four axes: approvals per run, findings per run,
findings per approval, wall-clock, plus a consecutive-failure
ceiling. A run that hits one says which.

**A verification failure is counted, not recorded as drift** —
recording it would put a bug in the operator's queue wearing an
approval's name (D38).

## 7. Alerts — transitions, not occurrences

An alert follows `opened`, never `seen`. CP189's store already
distinguishes them: `opened` counts rows the partial unique index
agreed to *create*. So a rail broken for a month produces **one**
alert, not thirty, and the fact it is still broken lives in the
observation count where it belongs (D44, D44b).

Persistence failure always alerts — silence there is actively
misleading, because the operator's queue is incomplete.

INFO-only runs do not alert: a revoked approval is a decision, not
an incident.

The sweep **decides**; CP223's contract **emits**. Calling the
transport from here would mean two places deciding what an alert
is. With the external destination still `NOT_CONFIGURED`, the
finding is durable regardless — missing transport is not evidence
the finding does not exist.

## 8. Metrics

Counters by category and severity, both bounded by closed
vocabularies. **No approval id, provider or network appears in
any of them** — an approval id is a sha256, so one metric labelled
with one produces a new time series per approval forever (D47b).

The server log line carries counts only, and D61 asserts it.

## 9. The operator boundary

CP235 adds **no route**. Findings are read and reviewed through
the existing reconciliation endpoints, under the existing narrow
`RECONCILIATION_OPERATOR` authority, which is not broadened.

**Resolution is not approval.** Resolving a finding means it was
reviewed and handled; it approves no integration, enables no rail,
disables none, and changes no network or provider configuration.
D30 asserts the entire production surface is unchanged across a
real acknowledge-and-resolve, and D29b asserts an unauthorized
actor is refused on *authority* before the record is even
inspected.

## 10. Scheduler and shutdown

server.js already owns a reconciliation cadence — a modulo on the
reaper tick, chosen deliberately over a second scheduler ("no
second timer, no scheduler, no cursor state to keep correct").
The sweep runs inside it, with its own `try`/`catch` so a
diagnostic can never stop the sweeps that recover money.

It is **awaited**, so the existing drain barrier sees it. No
second timer (D59 counts `setInterval` and finds the same two), no
second signal handler, no second drain barrier, and `WorkerTracker`
is untouched.

## 11. Mutation results — 57 mutants, 56 killed, 1 equivalent

Seven survived the first pass.

| Mutation | Outcome |
| --- | --- |
| skip CP234 verification | killed |
| persist a VALID approval as drift | killed — D12 |
| **ignore corruption** | **untested** → D12c–e added |
| **audit integrity recategorised** | **untested** → D12d added |
| network / validator / provider / credential / compliance / operations uncategorised | killed — D10 |
| unknown code gets a default category | killed — D10b |
| identity drops code / direction / approval | killed — D7b |
| identity becomes random | killed — D25 |
| malformed identity invented | killed — D9 |
| **compliance or licensing downgraded** | **equivalent via the CRITICAL default** → `CLASSIFIED_DRIFT_CODES` exported, D17c |
| unclassified code becomes INFO | killed — D17 |
| recovery downgraded, lifecycle escalated | killed — D15, D16 |
| **a finding it cannot name is stored** | **untested** → D12f added |
| a secret may enter a finding | killed — D11 |
| sweep verifies terminal rows | killed — D24 |
| **SKIP LOCKED removed** | killed — the suite HUNG on a lock it would never get |
| discovery outside a transaction | killed — D34b |
| **batch limit unbounded** | **vacuous with two rows** → `boundedApprovalLimit` exported, D39c |
| findings / time caps ignored | killed — D40 |
| verification failure recorded as drift | killed — D38 |
| one failure aborts the run | killed — D37 |
| persistence failure swallowed / uncounted | killed — D41 |
| alert on every run | killed — D44 |
| first critical alert suppressed | killed — D44 |
| persistence failure no longer alerts | killed — D45 |
| INFO findings alert | killed — D46 |
| high-cardinality metric label | killed — D47b |
| posture claims it auto-resolves | killed — D49b |
| sweep claims it repaired something | killed — D23 |
| store stops validating the supplied key | killed — D56b |
| **store ignores the finding severity** | **untested** → D19c added |
| store drops the approval columns | killed — D19 |
| schema allows a half-populated approval row | killed — D55 |
| schema drops the FK / shape constraint / HIGH | killed — D55b, D55c, D47 |
| migration adds a second table or `RECURRED` | killed — D54 |
| live index stops being partial | killed — D31b |
| server.js adds a second timer | killed — D59 |
| server.js fires without awaiting | killed — D62b |
| server.js leaks the approval id | killed — D61 |
| transaction held across verification | killed — D43 |
| **empty run reports FINDINGS_PRESENT** | **untested** → D40b extended |
| `driftMetrics` throws on bad input | killed — D48 |

**One equivalent mutant is recorded honestly.** M57 changes the
batch-size *fallback* from `MAX_APPROVALS` to
`Number.MAX_SAFE_INTEGER` — and the outer `Math.min` clamps it
back, so no observable behaviour changes. The fallback could be
any value at or above the maximum. That is a property of the
clamp, not a gap in the tests, and forcing a kill would mean
contorting the code to make an unobservable difference
observable.

**Two harness lessons.** A mutant can *hang* rather than fail:
removing `SKIP LOCKED` made the concurrency fixture block on a
lock it would never get, and the harness sat there until the tool
killed it — leaving a mutation on disk. It now has a per-mutant
timeout (a hang is a kill: a broken locking protocol does exactly
that to a worker) and restores from pristine copies *before* each
run as well as after.

## 12. Regression

```
Suites             114 (116 files; 2 are schema inspectors)
Passing            101
Environment-blocked 13
Failing              0

Build              ENVIRONMENT_BLOCKED — 108 modules transformed,
                   then lightningcss.linux-x64-gnu.node missing
                   (node_modules installed on Windows).
npm audit          0 vulnerabilities
```

`ProductionApprovalDriftReconciliationTest` — **113 assertions, 0
failed**, on a real migrated PostgreSQL scratch database.

**Reported separately:** `ProductionGateTest` is the known harness
artifact — 32/1 under `NODE_ENV=test`, **33/33** with it unset.

The thirteen blocked suites all connect to `DB_NAME` from `.env`,
which is `pool_platform`; it was **not** created, and none
references CP235. The set is unchanged from CP231–CP234.

### One existing assertion changed, and why

CP233's **A35** asserted TRUNCATE on `production_approval_audit`
is refused with the append-only trigger's `23001`. Migration 023
gives `reconciliation_discrepancies` a foreign key into that
table, and PostgreSQL refuses to TRUNCATE a referenced table
with `0A000` — *before* any trigger runs.

The row became unreachable **twice over**, which is strictly
better. A35 now accepts either refusal and says so. Narrowing an
assertion because the thing it guards got harder to do is the
right response; loosening it would not have been.

### The inventory bindings

Adding migration 023 fired seven migration inventories and one
index inventory. Each was **narrowed with its own reason**, never
relaxed:

| Suite | Reason recorded |
| --- | --- |
| `PaymentConcurrencyTest` | concurrency-relevant: SKIP LOCKED plus the deterministic key mean two workers produce one row |
| `PaymentEventFlowTest` | the approval columns are NULL for every ledger finding; 023's CHECK makes the shapes exclusive |
| `ReconciliationWiringTest` | widens 016; lifecycle, recurrence and resolution all untouched |
| `WithdrawalCancelTest` | no withdrawal id, amount or state column |
| `WithdrawalReleaseTest` | no path from a drift finding to a ledger write |
| `WithdrawalRouteTest` | no route added; resolution is not approval |
| `WithdrawalSchemaTest` | alters the discrepancy table only |
| `ScratchDatabaseTest` | the one index 023 adds, partial twice over |

## 13. Security

```
UPDATE / DELETE / TRUNCATE      none (FOR UPDATE is a lock, not a write)
INSERT                          none — persistence goes through CP189
mutation of anything handed in  none
allowlist / provider / network  never touched
AUTOMATIC REVOCATION            none
automatic rail disable          none
provider call                   none
blockchain RPC / explorer / SDK none
secrets, credentials, keys      none
raw KYC / personal data         none
raw provider responses          none
unrestricted admin              none
duplicate scheduler / worker    none
duplicate alert transport       none
raw database error to a caller  none
migration: table / trigger      none — it widens 016
migration: GRANT / INSERT       none
```

## 14. What this changes, and what it does not

Before CP235, CP234 could prove an approved rail no longer matched
the system and the finding evaporated when the process exited.
Now it is durable, deduplicated, triaged by severity and category,
attributable to a run, visible to an operator through the
interface they already use, and alerted on exactly once per
transition.

It changes nothing about the production posture. No network is
supported, no validator registered, no provider configured, no
authority provisioned, and there are zero approval records — so
the sweep is a query returning nothing until the day CP233's
table has a row in it.

And when that day comes, the sweep will report what drifted and
do nothing about it. That separation is the whole design: a sweep
that could turn a rail off is a sweep that could turn one on.
