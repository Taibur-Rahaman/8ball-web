# CP248 — External Provider & Compliance Compatibility Contract

**Status: PASS**
**Date: 2026-09-23**
**Predecessor: CP247.1 — STATUS: PASS**

---

## 1. What CP248 was for

To state the exact evidence required before this platform could ever
become production-capable for USDT deposits and withdrawals, so that a
future provider integration cannot bypass a prerequisite.

It selects no provider, contacts no provider, adds no credential, no
RPC, no network, no rail, no compliance activation, and no production
approval. The posture measured at the end is bit-for-bit the posture
measured at the start (§7).

---

## 2. The finding that shaped the build

The brief proposed a seventeen-item provider evidence vocabulary, and
instructed: *"Do not assume every item ultimately belongs in the
contract. First compare against the existing CP161/CP231/CP229/CP247
findings."*

Measured against the tree, **twelve of the seventeen already existed
and were already tested**:

| Proposed | Already owned by |
|---|---|
| PROVIDER_IDENTITY | CP231 `PROVIDER_IDENTITY_FIELDS` |
| PROVIDER_API_CAPABILITY | CP231 `declaredCapability` |
| PROVIDER_DEPOSIT_CAPABILITY | CP231 `DEPOSIT_CAPABILITY` |
| PROVIDER_PAYOUT_CAPABILITY | CP231 `PAYOUT_CAPABILITY` |
| PROVIDER_WEBHOOK_AUTHENTICITY | CP231 `webhookAuthenticity` |
| PROVIDER_EVENT_IDEMPOTENCY | CP231 `eventIdempotency` |
| PROVIDER_PAYOUT_IDEMPOTENCY | CP231 `idempotency` |
| PROVIDER_PAYOUT_LOOKUP | CP231 `lookup` |
| PROVIDER_UNKNOWN_OUTCOME_RECOVERY | CP231 `recovery` + CP247 `PayoutProviderContract` |
| PROVIDER_NETWORK_SUPPORT | CP229 `PROVIDER_NETWORK_*` |
| PROVIDER_LEGAL_ENTITY | CP232 `PROVIDER_KYB` (approval layer) |
| PROVIDER_ACCOUNT | CP232 `PAYMENT_RAIL_APPROVAL` (approval layer) |

More than that: **CP232's `ProductionApprovalContract` already carries
`PROVENANCE`, `FRESHNESS`, `COMMERCIAL_LEGAL_EVIDENCE`,
`OPERATIONAL_EVIDENCE`, `FORBIDDEN_EVIDENCE_FIELDS`,
`DEPOSIT_REQUIREMENTS` and `PAYOUT_REQUIREMENTS`** — most of Phases 2,
11, 12, 14 and 15 as briefed.

Building CP248 as specified would have produced a second, disagreeing
source of truth for the same questions — the failure mode CP245 was
explicitly forbidden to create with a second discrepancy table. So
CP248 **delegates** the twelve by name in
`DELEGATED_TECHNICAL_EVIDENCE`, refuses them as commercial evidence so
they cannot be double-counted, and builds only what nothing in the
tree answers.

---

## 3. What CP248 actually added

Three pure modules. Each imports `node:crypto` and nothing else: no
database, no network, no filesystem, no environment mutation, and no
clock of its own — every freshness decision takes `now` from the
caller. Asserted, not claimed (suite section A, with a non-vacuity
twin proving the purity scanner bites on a real service).

### `server/payments/CommercialProviderEvidenceContract.js`

The **commercial** half: ten evidence types about the provider as a
counterparty rather than as an API — legal entity, account,
jurisdiction support, use-case permission, restrictions, compliance
obligations, custody model, operational agreement, payout
availability, provider-side reconciliation.

**The provenance ladder is the substantive contribution.** CP232 has a
five-value provenance and treats `EXTERNAL_VERIFICATION` as
qualifying. It does not distinguish:

```
the provider told us        →  PROVIDER_ATTESTATION
someone independent checked →  INDEPENDENT_VERIFICATION
```

For a technical claim that is often tolerable — an API either has a
lookup endpoint or it does not, and the integration finds out. For a
commercial claim it is the whole question. "Our terms permit
gambling-adjacent flows", read off a provider's marketing page, is not
evidence that the provider's compliance department has approved *this*
account for *that* use. Providers terminate accounts for use-case
breach after onboarding, and the money in flight at that moment is the
platform's problem.

So CP248 uses a seven-rung ladder with a **rank floor per evidence
type** rather than a single qualifying set. `PROVIDER_USE_CASE_PERMISSION`
requires at least `EXTERNAL_DOCUMENT`; `PROVIDER_LEGAL_ENTITY` requires
`INDEPENDENT_VERIFICATION`. Exactly one type — `PROVIDER_RESTRICTIONS` —
accepts `PROVIDER_ATTESTATION`, because there is no independent register
of a provider's own restrictions and demanding a stronger source would
make the requirement unsatisfiable rather than stronger. That count is
pinned by an assertion, so widening it requires someone to change the
test and say why.

### `server/payments/DestinationOwnershipContract.js`

CP247's first RED finding, given a boundary. Three facts kept apart
because every real incident in this class comes from a system that
checked the second and reported the third:

```
destination EXISTS  ≠  destination VALIDATED  ≠  user CONTROLS it
```

`existsImpliesOwnership()` and `validatedImpliesOwnership()` both
return `false` permanently — as functions, so a mutation flipping
either is a failing test rather than a code-review question. Five
mechanisms are enumerated (user signature, micro-transfer, provider
verification, custodial destination, other external) with what each
would have to demonstrate. **None is implemented, and no mechanism is
chosen** — the brief was explicit that the choice needs product and
legal input this checkpoint does not have.

### `server/compliance/CommercialComplianceEvidenceContract.js`

Fourteen dimensions, each requiring a set of sources of which **at
least one is always external to this repository**. `softwareAloneSuffices()`
is computed from the requirement table rather than returned as a
constant, so stripping the external source out of a dimension makes
the function start returning `true` and fails a test.

Twelve monitoring signals are enumerated for CP247's second RED
finding. **Every threshold is `EXTERNAL_VERIFICATION_REQUIRED`** — a
deliberate refusal, not an omission. A threshold is a risk decision
depending on jurisdiction, licence, user base and regulator. A number
invented here would be indistinguishable in the code from one a
compliance officer set, which is exactly what makes a fictional
control dangerous.

Five gaps in `ComplianceModel` were **recorded, not patched**: no
`KYC`, `KYB`, `PEP`, `TRANSACTION_MONITORING` or `SUSPICIOUS_ACTIVITY`
check, plus `DECISION_MAX_AGE_MS === null`, so a compliance decision
never goes stale. Adding a check the gate cannot evaluate would make
it report on something that does not exist — worse than the gap.

---

## 4. Two defects CP248 found in its own work

**`payoutPermitted` was forgeable.** The first implementation was the
obvious one:

```js
return result.state === OWNERSHIP_STATE.PROVEN;
```

Attacked immediately, it fell to `payoutPermitted({ state: "PROVEN" })`
— seven characters minting payout permission for an arbitrary address.
The same class of defect CP231 found in provider self-certification,
in the most dangerous possible place. Results are now branded into a
module-private `WeakSet`; a structurally identical literal, a frozen
clone, a spread copy and a JSON round-trip of a genuine result are all
refused, and all four are asserted.

**`isKnownNetwork` normalises, and the validator was wrong with it.**
Measured: `isKnownNetwork` answers true for `"usdt_tron"`,
`" USDT_TRON "` and `"Usdt_Tron"` alike. For routing that is right.
For evidence it is wrong, because `buildEvidenceIdentity` hashes the
string as given and the scope check compares with `!==` — three
spellings of one chain would produce three identities for one claim,
and evidence recorded as `usdt_tron` would silently fail to satisfy a
rail asked for as `USDT_TRON`, appearing as a missing-evidence blocker
with no visible cause. The contract now requires the string to be
*already canonical*, and refuses when no canonicaliser is supplied
rather than accepting a spelling it cannot verify.

A third, smaller correction: the secret-value heuristic used length
alone and refused a 120-character all-alphabetic provider name at
exactly the field limit. Length is not entropy; the rule now requires
mixed character classes.

---

## 5. The suite — 449 assertions, 0 failures

`server/tests/CommercialProviderComplianceContractTest.js`

Sections A (purity), B (delegation), C (provenance), D (validation),
E (network/direction scope), F (secrets), G (hostile evidence),
H (identity), I (destination ownership), J (compliance),
K (monitoring), L (jurisdiction), M (readiness derivation),
N (freshness), O (credentials), P (matrix), Q (delegated invariants),
R (posture), S (real PostgreSQL).

Section Q matters structurally: CP248 delegates Phases 5 and 6, so it
proves the delegate still enforces them. A provider timeout does not
become `PAID`; it becomes `UNKNOWN`, which maps to `REVIEW_REQUIRED`
and never to a settled state. Without those assertions the delegation
would be a dangling reference.

Section S proves a **negative** on a disposable scratch database: 32
migrations and no thirty-third, no evidence/ownership/monitoring/
credential table, all twelve production control-plane tables empty —
with a twin asserting the scratch database really received the schema,
without which S2–S6 would pass trivially on an empty database.

One assertion there was wrong twice before it was right. It first
matched `020_paid_withdrawal_needs_evidence.sql` on the word
"evidence" — a CP-020 migration predating CP248 by two hundred
checkpoints. Rewritten as a contiguity check, it then demanded a
migration 009, which is **deliberately absent**. It now pins exactly
that: the series runs 000–032, 009 is the only gap, and that gap is
intentional.

---

## 6. Mutation campaign — 96 mutants, 86 killed, 10 equivalents

Every non-equivalent mutant was killed. **No mutant was counted as
killed because the process crashed** — the harness classifies a run
with no assertion tally as `CRASH_NOT_KILL`, and zero mutants landed
there. A mutant whose target text was absent or ambiguous would have
been recorded `INVALID`; none was.

### Five survivors that were real test gaps

Fixed by **strengthening the test**, never by weakening the contract:

- **EV07** — removing `SELF_DECLARED` from the never-qualifying set
  was invisible, because the rank arithmetic already refuses it. Pinned
  structurally so the guard survives a future floor being lowered.
- **NET02** — the canonical check masked the known-network check
  entirely. Now tested with an echoing canonicaliser, so only
  `isKnownNetwork` stands between an invented chain and acceptance.
- **NET03** — the default `knownNetwork` rejector was untested when a
  good canonicaliser was supplied.
- **RDY07 / RDY08** — the state ladder re-checks these facts, so
  deleting the *blocker* left the state right and the diagnosis
  missing. A caller shown `CONFIGURED` with no reason cannot act on it,
  so the blocker is now asserted in its own right.

### Ten genuine equivalents, documented

All are redundant guards whose underlying data is separately pinned:

| Mutant | Why it is equivalent |
|---|---|
| EV01, EV03 | The never-qualifying guard and the `\|\|`→`&&` change are both already covered by rank arithmetic (`-1 >= floor` is false) |
| MTX02, FRS01, CMP12, CMP01, DST12 | Predicate→constant, where the underlying table is asserted directly row by row |
| FRS02 | No delegated type has a freshness entry, so the guard changes nothing |
| CMP07, CMP08 | Garbage enters the `held` map but `met` filters by `required.includes`, so it can never count |

These are defence-in-depth, kept deliberately: each protects against a
future edit to the data the tests pin.

---

## 7. Final posture — unchanged

| Invariant | Measured |
|---|---|
| known networks | **6** |
| supported networks | **0** |
| production validators | **0** |
| providers | **0** |
| provider credentials | **0** |
| deposit rail | **false** |
| withdrawal send | **false** |
| compliance policy | **false** |
| jurisdictions | **[]** |
| all 12 production control-plane tables | **0 rows** |
| `resolveProvider() === NullPayoutProvider` | **true** |
| `isAnyMoneyMovementEnabled()` | **false** |
| external provider calls | **0** |
| real deposits / real payouts | **0** |

### Physics — byte-identical to the Phase 0 baseline

```
add149d0…e464a  src/game3d/physics/PhysicsConstants.js
08a8bf85…c4644  src/game3d/gameplay/TurnController3D.js
```

### Security scan

Outbound HTTP **0** · payment/blockchain SDKs **0** · RPC endpoints
**0** · hardcoded wallet addresses **0** · secret-name assignments
**0** · bypass flags **0** · test module imported by production **0** ·
caller-controlled readiness fields **0** · `npm audit` **0
vulnerabilities**. The only credential-shaped env reads in production
remain `ACCESS_TOKEN_TTL` and `REFRESH_TOKEN_TTL_DAYS`. The three
CP248 modules carry **one** import between them: `node:crypto`.

### Gate with `NODE_ENV` unset

`severity: "critical"`, `armed: false`, dev money endpoints live, and
with the real production database name the guard **refuses**:
*"DB_NAME is `pool_platform`, a real-money database, but NODE_ENV is
not `production`"*. Preflight reports `money gate: CLOSED` and
`PREFLIGHT FAILED (1 configuration finding)` — `PAYMENT_WEBHOOK_SECRET`
unset, correct for a rail that is not configured.

---

## 8. Regression

**198 suites — 195 PASS, 3 SKIP (pre-existing), 17,235 assertions
passed, 0 failed, 52 skipped.**

CP248's suite: **449 passed, 0 failed.**

Five suites pin the `server/payments` directory at a reviewed
inventory — `PaymentConcurrencyTest`, `PaymentSecurityScannerTest`,
`ReconciliationWiringTest`, `WebhookSignatureTest`,
`WithdrawalSchemaTest`. All five failed when CP248 added two modules.
That is the tripwire working exactly as designed: a new module in the
payment layer must be acknowledged by a reviewer, not absorbed
silently. Each was **narrowed, never deleted** — the two names were
added with a comment recording why they are safe.

The `TournamentFinalisationRecoveryE2ETest` teardown race documented
in CP247.1 did not reproduce in this run. It remains an
order-dependent connection-cleanup race in the tournament suites,
unrelated to CP248, and the test was not weakened.

---

## 9. What is still missing — unchanged from CP247

Nothing in CP248 moves any requirement from unsatisfied to satisfied,
and the compatibility matrix says so on every one of its fifteen rows:
`satisfied: false`. **A contract existing is not a requirement being
met.**

Exactly one matrix row is answered by nothing in the tree:
**TRANSACTION_MONITORING**. Destination ownership now has a boundary,
a vocabulary and a refusal path — but still no mechanism, so no payout
destination can be proven and `payoutPermitted` returns false for
every input.

The two RED findings stand:

**No destination ownership proof.** An address typed into a form is an
assertion by the user. A payout to a mistyped assertion is
unrecoverable.

**No transaction monitoring.** No rule engine, no threshold, no
velocity check, no suspicious-activity path — and no threshold has
been invented to disguise that.

Legal compliance remains `EXTERNAL_VERIFICATION_REQUIRED`. Even a
fully ESTABLISHED programme reports it that way, because a module can
record that evidence exists; it cannot manufacture the evidence, and
it cannot substitute its own satisfaction for a regulator's.

---

## CP248 STATUS: PASS
