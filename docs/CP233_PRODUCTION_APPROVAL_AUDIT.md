# CP233 — Production Approval Persistence & Tamper-Evident Audit Trail

```
Known networks:                  6
Supported production networks:   0
Production validators:           0
Production providers:            0
Credentials:                     NOT_CONFIGURED
Deposit:                         NOT_ENABLED
Payout:                          NOT_ENABLED
Compliance:                      NOT_CONFIGURED
Jurisdictions:                   0
Deposit approval:                NOT_READY
Payout approval:                 NOT_READY
Approval authority:              NOT_PROVISIONED

Approval audit records in production:  0 — and unwritable
```

**CP233 does not provision approval authority.**
**CP233 does not create production approval.**
**CP233 does not select a network.**
**CP233 does not select a provider.**
**CP233 does not configure credentials.**
**CP233 does not enable deposit or payout.**
**CP233 does not constitute licensing or legal approval.**

---

## 0. The four gaps CP233 found

All four by running the code, not by reading it.

**1 — A CP232 approval was not durable.** The contract is pure
and exports 45 symbols, none of which persists anything:

```
any persistence?  []
```

An eligible result is a frozen object that vanishes when the
process exits. Nothing recorded that a decision was ever taken,
on what evidence, or by whom.

**2 — There was no approval audit table, and no hash column in
any of the twenty-one migrations.**

```
approval table?                      false
any hash/chain column in ANY migration?  false
```

The only tamper-evident chain in the repository is CP224's, and
it is a **JSONL file on one host** — append-only by the
discipline of the code that writes it rather than by anything
that would stop a hand-typed statement.

**3 — CP232's result carries evidence identities and nothing
binds them to a decision.** No approval-operation identity, no
authority identity, no timestamp, no snapshot — so two approvals
of two different evidence sets are indistinguishable afterwards.

**4 — There is no approval authority to attribute a record to.**
Preserved deliberately; see §7.

## 1. It extends the existing patterns

The brief forbids a second generic audit framework. Three
existing patterns were found and all three are reused:

| Owner | Pattern | How CP233 uses it |
| --- | --- | --- |
| **CP224** `BackupVerificationRecord` | canonicalisation + hash chain | same algorithm, own field list; A10 asserts the two encoders agree byte-for-byte |
| **migration 018** `reconciliation_review_audit` | append-only table idiom | deterministic key, closed vocabularies, no free text, no CASCADE, UPDATE/DELETE/TRUNCATE refused by trigger |
| **CP195** `ReconciliationAuditStore` | insert-only store idiom | caller's transaction client, one writer, duplicate detected by index **name** |

Nothing was copied that could have been imported, and nothing
was imported that would have created a cross-layer dependency —
the contract's whole import closure is `node:crypto` plus CP232.

## 2. The audit record

Twenty-two columns. The nineteen in the canonical field list are
hashed, in that fixed order:

```
schemaVersion  recordId  environment  subjectType  subjectIdentity
asset  network  provider  direction  event  approvalState
evidenceSetIdentity  evidenceDigest  provenanceSummary
authorityIdentity  authorityCapability  approvedAt
supersedesRecordId  previousHash
```

`chainPosition` and `occurredAt` are deliberately **outside** the
digest: they are facts about the row, not about the decision, and
hashing them would make the digest depend on when it happened to
be written.

### What it does not store

No API key, webhook secret, private key, seed phrase, password,
provider token or wallet material. No amount, balance, wallet or
address — there is no column that could hold one, so nothing here
can be summed or spent.

**And no person.** No user id, email, name, date of birth,
document or KYC material of any kind. Compliance appears as
**one evidence identity** — a sha256 of a decision — because an
approval audit needs to know a compliance fact existed, never
what it said about anybody. CP195 reached the same conclusion
about operator notes; it applies with more force to screening
results.

The authority is an opaque identity string rather than a
`users(id)` foreign key, for that reason and one more: the
approval capability does not exist, so there is no row to point
at, and a nullable FK that will never be joined is a column fed
by nothing.

## 3. Canonicalisation

CP224's algorithm, unchanged:

- a **fixed field list in a fixed order** — never
  `JSON.stringify(record)`, which preserves *insertion* order, so
  a caller controlling key order would control the hash
- values **JSON-encoded** while the `field=` delimiter is not, so
  a value containing the delimiter cannot forge a field boundary
  (CP193 found a separator collision of exactly that shape)
- absent and null collapse to the same empty encoding, because
  `supersedesRecordId` is genuinely absent on an APPROVED record
  and a database column returns NULL for both

The brief permits `JSON.stringify` only if the repository already
has a canonicalisation guarantee. It does, in CP224, and this is
that guarantee applied to a second field list.

### The evidence set is sorted; the chain is not

A set has no order — the same thirty-one identities in another
sequence are the same evidence — so `evidenceSetIdentityFor`
sorts before hashing. A **chain** is ordered, and reordering it
is corruption. Two different kinds of thing, and "reordering must
change the hash" is true of one and false of the other.

A duplicate identity inside a set is refused rather than
deduplicated: it means the list was built wrong.

## 4. Hash and chain integrity

```
recordHash = SHA256(canonicalRecord including previousHash)
genesis    = 64 zeros
```

`previousHash` sits **inside** the canonical form, which is what
makes the digest a chain link rather than a standalone checksum.

Detected, each with its own status:

| Attack | Status |
| --- | --- |
| field mutation | `INVALID_RECORD` |
| field removal | `INVALID_RECORD` |
| field insertion (unknown key) | no effect — only declared fields count |
| ordering change (chain) | `INVALID_CHAIN` |
| wrong previous hash | `INVALID_CHAIN` |
| middle-record deletion | `INVALID_CHAIN` |
| record duplication | `DUPLICATE_IDENTITY` |
| stored-not-derived identity | `INVALID_IDENTITY` |
| missing / malformed hash | `MISSING_HASH` |
| unknown schema version | `SCHEMA_MISMATCH` |

### Truncation is honest about what it needs

Removing rows from the **end** leaves a shorter but internally
consistent chain, which no self-contained walk can detect. The
store returns the `head` so a monitor can retain it, and
`verifyApprovalChain({ expectedHead })` then catches it. A43
asserts both halves: that the self-contained walk is blind to it,
and that the remembered head sees it.

Claiming otherwise would be the overclaim this checkpoint is
trying to avoid.

### Tamper-evident, not tamper-proof

A chain of SHA-256 digests **detects** an edit. It does not
prevent one, and it proves nothing about who wrote a record: a
party who can rewrite a row can recompute every hash after it.

What the chain buys is that partial tampering is visible and
total tampering requires rewriting everything downstream — in a
table where the database refuses UPDATE, DELETE and TRUNCATE
outright, so it cannot be done through the database at all and
leaves the triggers missing if done beneath it.

There is no external witness, no signature and no replication.
It is not blockchain-grade and is not described as such —
`describeApprovalAudit` returns `tamperProof: false` explicitly,
and a mutant that flipped it to `true` is killed by A59.

## 5. Evidence binding

The record binds to the **exact** CP232 evidence that existed at
approval time. It does not say `approval=true`; it carries:

- `evidenceSetIdentity` — sha256 over the sorted evidence
  identities
- `evidenceDigest` — sha256 over the frozen snapshot

and it refuses a snapshot that is about a *different* evidence
set than the result (`EVIDENCE_MISMATCH`). Two objects each
internally consistent and describing different evidence is the
failure a refactor introduces.

All eight facts PHASE 2 names — network, provider, direction,
evidence identity, evidence digest, approval state, authority
identity, approval timestamp — are in the canonical field list,
so all eight invalidate the record if changed. A12 asserts each
one individually.

## 6. The approval snapshot

Seven slots, each a CP232 evidence identity, plus a credential
**posture** and an evidence count:

```
networkEvidenceIdentity      validatorEvidenceIdentity
providerEvidenceIdentity     credentialEvidenceIdentity
complianceEvidenceIdentity   operationsEvidenceIdentity
commercialEvidenceIdentity
```

**Identities, never contents.** That is the difference between an
audit record and a document store, and it is what lets this table
record that a credential was verified without ever holding one,
and that compliance decided without holding anybody's file.

No legal documents are stored. PHASE 3 permits it only where an
approved storage architecture supports it; none does.

The snapshot is frozen, and an unfrozen one is refused — a
snapshot that can change after it was hashed is not a snapshot.

## 7. Authority separation

The capability an approval must be attributable to is
`PRODUCTION_ACTIVATION_APPROVER`.

**It does not exist, and CP233 does not create it.** Migration
022 touches `user_authorities` not at all, GRANTs nothing and
INSERTs no row. The operator vocabulary is unchanged: two
capabilities, one grantable.

So the table has a `CHECK` constraint naming a capability that is
absent from migration 015's vocabulary — **a table with no
eligible writer**, which is the correct state today.

Refused as authority:

- a verdict the record carries itself — `approved`, `authorized`,
  `approvedBy`, `eligible`, `override`, `force`, `bypass` and the
  rest, refused **on sight** rather than silently ignored,
  because a silent ignore leaves the sender believing it worked
- an HTTP body, query parameter, socket frame, provider callback
  or environment variable — none appears in the signature; the
  only input is `grantedAuthorities`, a list the caller **looked
  up** from durable storage
- **the reconciliation operator capability** — named explicitly
  because it is the likely mistake. An operator who may
  acknowledge a discrepancy has a real, durable, checked
  capability that is nothing to do with approving a money rail.
  CP187/CP188 stay separate and neither is broadened.
- a grant established in **another environment** — a test
  authority may not sign a production record

## 8. Environment separation

`PRODUCTION` / `SCRATCH` / `TEST`, and the environment is
**derived, never claimed**.

PHASE 9 forbids a production-looking object satisfying the guard
by carrying `environment: "PRODUCTION"`. So the environment is
computed from two facts the record cannot reach — the database
name the process connects with, and `NODE_ENV` — and the
record's claim is then *checked* against the result. The claim
may only ever agree; it never wins.

Those are the two facts `config/environment.js` already chose for
its unarmed-production boot refusal, whose comment is explicit
that this is deliberately not a hostname check and not a "looks
like production" heuristic. CP233 reuses that derivation rather
than inventing a second one.

```
pool_platform + NODE_ENV=production  ->  PRODUCTION
pool_platform + NODE_ENV=test        ->  TEST
<scratch db>  + NODE_ENV=production  ->  SCRATCH
<scratch db>  + NODE_ENV=test        ->  SCRATCH
```

**Which makes a production record unwritable by any test.** A
scratch database is by definition not in
`PRODUCTION_DATABASE_NAMES`, so no run of the suite can derive a
PRODUCTION context — PHASE 16 enforced structurally rather than
promised. A7, A8 and P-AFTER-b assert it from three directions,
and the last queries the table to confirm every row written is
`SCRATCH`.

The environment is also inside the record identity, so the same
decision in two environments is two records.

## 9. Direction separation

The direction is in the subject identity **and** in the record
hash:

```
approval::<network>::<provider>::<direction>
```

A deposit approval and a payout approval are different subjects
with different record ids and different hashes. There is no
column and no code path by which one could answer for the other,
and A49 mutates across the boundary to show it.

Withdrawal **reservation** is not in this vocabulary at all —
CP179 made it independent of the payout rail because gating it
would strand balances, and an approval record does not change
that.

## 10. Replay protection

```
recordId = SHA256(environment | asset | network | provider |
                  direction | event | evidenceSetIdentity)
```

Derived from **what was decided**. Not a timestamp — two
submissions a second apart would be two approvals, the opposite
of idempotent. Not a random UUID — that makes every submission
new by construction, so a duplicate could never be detected at
all.

The same decision resubmitted hits the unique index and returns
`DUPLICATE_APPROVAL`; A44 asserts the row count is unchanged. A
decision on a **later evidence set** has a different
`evidenceSetIdentity`, so a different `recordId`, and inserts
normally.

The authority is deliberately **not** in the key. Including it
would let two approvers each write an APPROVED row for the same
rail on the same evidence, and the index would stop being able to
state "one approval per decision" — migration 018's reasoning
about its own audit key.

A second unique index on `previous_hash` refuses a **fork**: two
writers that saw the same chain head cannot both commit, and the
loser is told `CHAIN_FORKED` rather than `DUPLICATE_APPROVAL`,
because "re-read and retry" is different advice from "your
decision was already recorded".

## 11. Supersession and revocation

`SUPERSEDED`, `REVOKED` and `EXPIRED` are **appends**. The
original row is never touched:

- there is no `is_current`, `status`, `active` or `revoked_at`
  column — A53b queries the schema to confirm it. A flag is a
  thing somebody edits.
- the current state is a **fold over immutable events**, and a
  corrupt history yields no state at all rather than an answer
  that looks like one
- a terminal event must name what it ended, and an APPROVED
  record may not claim to end anything — both halves constrained
  in the schema as well as the contract

The event vocabulary contains no `DELETE`, `EDIT`, `OVERRIDE`,
`ENABLE`, `ACTIVATE` or `FORCE`. An audit vocabulary is read by
whoever builds the next operator tool, and a verb named there is
a verb somebody will implement.

**Production revocation is unreachable** for the same reason
approval is: there is no authority, and A54 asserts it.

## 12. Database immutability

Migration 022 enforces, in the database:

- **three triggers** refusing `UPDATE`, `DELETE` and `TRUNCATE`
  for every caller — TRUNCATE included because it is neither of
  the other two and would remove every row
- NOT NULL on every identity field
- CHECK-constrained vocabularies for direction, event, approval
  state, environment, subject type, asset and authority
  capability
- sha256 shape constraints on all five hash columns
- `event = 'APPROVED'` implies `approval_state =
  'ACTIVATION_ELIGIBLE'` — recording a NOT_READY evaluation as an
  approval would make the table's central claim false
- a terminal event implies a non-null `supersedes_record_id`,
  and an APPROVED implies a null one
- `record_hash <> previous_hash`, ruling out the degenerate
  one-row loop
- unique `record_id` (replay) and unique `previous_hash` (fork)

Application discipline is in place too — the store exports one
writer and no mutator, and A3 proves no UPDATE/DELETE/TRUNCATE
statement against this table exists anywhere in `server/` — but
that covers the application. The database refusal covers the
migration, the psql session and the future feature, which is what
an approval audit exists to be believable against.

**No retention policy exists.** A retention period for approval
decisions is a legal question nobody has answered, and answering
it here would mean inventing a number. It would need a reviewed
migration stating the period and the authority for it — not a
quiet DELETE.

## 13. The query boundary

Read-only, bounded, and returning stable codes:

```
findApprovalById     listApprovalHistory   listByNetwork
listByProvider       listByDirection       currentApprovals
verifyApprovalChain  describeApprovalAudit
```

- every read is a `SELECT`; **verification writes nothing** — no
  "last verified" stamp, no cached status, no repair. An audit
  layer that wrote during a read would change what it is
  auditing, and the stamp would be the first thing forged.
- A57 runs 300 reads and asserts the chain head and row count are
  unchanged.
- every page size is clamped to 200. A mutant that removed the
  clamp survived an end-to-end row-count assertion — with six
  rows, bounded and unbounded return the same thing — so the
  arithmetic is now asserted directly.
- a malformed query returns `INVALID_QUERY`, an absent record
  `NOT_FOUND`, corruption `AUDIT_INTEGRITY_FAILURE`. **No driver
  message, constraint name or SQL fragment reaches a caller** —
  those describe the schema to whoever is probing it.
- there is no secret, credential or KYC retrieval path, because
  there is nothing of that kind in the table to retrieve.

## 14. Mutation results — 55 mutants, 55 killed

Two survived the first pass; both were test gaps where no fixture
reached the check.

| Mutation | Outcome |
| --- | --- |
| network / provider / direction dropped from the hash | killed — A12b |
| evidence digest / authority / timestamp / state dropped | killed — A12b |
| caller-supplied verdict accepted | killed — A19 |
| any capability approves a rail | killed — A20 |
| grant lookup not consulted | killed — A21 |
| test authority signs a production record | killed — A22 |
| production environment guard bypassed | killed — A8 |
| environment read from the record, not derived | killed — A8 |
| unarmed production database counts as production | killed — A6 |
| future-dated / invalid timestamps accepted | killed — A26 |
| `own()` weakened to prototype reads | killed — A64b |
| **unfrozen snapshot accepted** | **untested** → A16c added |
| record no longer frozen | killed — A64 |
| hash presence / verification bypassed | killed — A41b, A41 |
| previous-hash check removed | killed — A42 |
| duplicate records accepted | killed — A42d |
| identity trusted rather than re-derived | killed — A41d |
| evidence set order-sensitivity | killed — A15 |
| duplicate evidence collapsed silently | killed — A15b |
| record not bound to snapshot evidence | killed — A18 |
| operation identity uses a clock | killed — A32b |
| evidence set dropped from the identity | killed — A42c |
| direction dropped from the subject | killed — A47 |
| terminal event ends every subject | killed — suite crash |
| corrupt history yields current state | killed — A43b |
| NOT_READY stored as APPROVED | killed — A24 |
| terminal event supersedes nothing | killed — A51 |
| secrets / KYC may enter a record | killed — A27 |
| forbidden-field check case-sensitive | killed — A27 |
| chain head read off another connection | killed — A32 |
| duplicate approval reported as success | killed — A44 |
| raw database error reaches the caller | killed — suite crash |
| **reads unbounded** | **vacuous assertion** → A56 rewritten |
| absent page size becomes unbounded | killed — A56b |
| truncation against a known head ignored | killed — A43 |
| corrupt chain reported VALID | killed — A43 |
| posture claims tamper-PROOF | killed — A59 |
| timestamp not normalised on round trip | killed — A32b |
| database allows UPDATE / DELETE / TRUNCATE | killed — A33, A34, A35 |
| unique approval index dropped | killed — A44 |
| direction / state / environment / capability unconstrained | killed — A37 |
| APPROVED need not be eligible | killed — A38 |
| terminal row need not supersede | killed — A38 |

**The two survivors were both fixtures that could not exist.**
`buildApprovalSnapshot` always returns a frozen object, so no
ordinary fixture had an unfrozen snapshot to offer; the unfrozen
copy has to be constructed deliberately. And the page-size clamp
could not be observed end-to-end against a six-row table — the
honest fix was to test the arithmetic where it lives rather than
insert two hundred rows to prove a `Math.min`.

**A harness note.** The first mutation run was killed by a tool
timeout mid-mutant, so its `finally` never ran and one mutation
was left on disk — caught immediately by the suite failing with
`INVALID_IDENTITY` on every record. The harness now keeps
pristine copies outside the repository and restores from them
*before* each run as well as after, so being killed is
recoverable rather than merely throwing being recoverable.

**No dead branches were kept.** Where a check survives in these
modules, a fixture reaches it.

## 15. Regression

```
Suites             112 (114 files; 2 are schema inspectors)
Passing             99
Environment-blocked 13
Failing              0

Build              ENVIRONMENT_BLOCKED — 108 modules transformed,
                   then lightningcss.linux-x64-gnu.node missing
                   (node_modules installed on Windows). Unchanged;
                   CP233 touches no client code.
npm audit          0 vulnerabilities
```

`ProductionApprovalAuditTest` — **107 assertions, 0 failed**,
against a real migrated PostgreSQL scratch database.

**Reported separately, as required:** `ProductionGateTest` is the
known harness artifact. Under the chunk runner's `NODE_ENV=test`
it reports 32/1; with `NODE_ENV` unset it is **33/33**. Nothing
in CP233 touches it.

**Tournament suites are not teardown flakes.** The brief asks to
rerun them three times and distinguish them from CP233. All three
runs of `TournamentE2ESmokeTest` and `TournamentReconnectE2ETest`
failed identically and deterministically with `database
"pool_platform" does not exist`. The thirteen blocked suites all
connect to `DB_NAME` from `.env`, which is the production
database; it was **not** created, the standing constraint forbids
it, and none of the thirteen references CP233. The set is
identical to CP231's and CP232's.

### The eight inventory bindings

Adding migration 022 fires eight migration inventories by design.
Each was **narrowed by listing the migration with its own
reason**, never relaxed, and no broad exemption was added:

| Suite | Reason recorded |
| --- | --- |
| `PaymentConcurrencyTest` F1 | concurrency-relevant: the chain-head read needs the caller's transaction; the unique `previous_hash` index refuses a fork |
| `PaymentEventFlowTest` L13 | touches no intent, event, credit or ledger row |
| `ReconciliationWiringTest` | the second append-only audit table, following 018's idiom rather than inventing a second convention |
| `WithdrawalCancelTest` | no withdrawal id, amount or state column; CP179 reservation rule untouched |
| `WithdrawalReleaseTest` | CP160 release accounting cannot see it; no path to a ledger write |
| `WithdrawalRouteTest` | no route reaches it, and a body- or query-carried verdict is refused on sight |
| `WithdrawalSchemaTest` | a new table; alters nothing, adds no column, carries no FK into withdrawals |
| `MoneyRailReadinessTest` | (already passing — inventory unaffected) |

## 16. Security

```
imports (contract)         node:crypto + CP232 only
imports (store)            config/database.js + the contract
schema columns             22, none matching key / secret / token /
                           credential / kyc / passport / email /
                           name / birth / document / amount /
                           balance / wallet / address / user
provider or blockchain SDK none
RPC / explorer             none
process.env                0 references in either module
eval / dynamic import      none
UPDATE / DELETE paths      none in server/; refused by trigger
second approval authority  none — the required one does not exist
unrestricted admin         none
client-controlled approval refused on sight
bypass flags               none
```

## 17. What remains unreachable, and why that is correct

CP233 makes a future approval durable, attributable, immutable
and auditable. It does not make one possible. Every prerequisite
CP232 named is still unmet, and one more now stands behind them:

- [ ] **An approval authority** — `PRODUCTION_ACTIVATION_APPROVER`
      is absent from the operator vocabulary. Adding it needs a
      reviewed migration and a deliberate decision about who may
      hold it.
- [ ] **An independent reviewer and an accountable approver** —
      two people, and CP232 refuses to let them be one
- [ ] **A production context** — a real deployment, armed, on the
      production database
- [ ] everything in CP232 §15: network, provider, credentials,
      validator, evidence, operations, licensing, jurisdiction,
      geofencing, KYC/AML/sanctions, KYB, custody, payment-rail
      approval

The table is built, constrained, chained and tested. It has no
eligible writer, and that is the state this checkpoint was
supposed to leave it in.
