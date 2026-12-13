# CP234 — Production Approval Verification & Drift Detection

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
Approval authority:              NOT_PROVISIONED

Verification of any stored approval today:  INVALID
```

**CP234 does not activate a network.**
**CP234 does not enable deposits.**
**CP234 does not enable payouts.**
**CP234 does not revoke approvals automatically.**
**CP234 does not select a provider.**
**CP234 does not modify production configuration.**

---

## 0. The four gaps CP234 found

All four by running the code.

**1 — An intact approval and a satisfied approval were the same
thing.** Two synthetic approvals were written to a scratch
database. CP233 reported:

```
integrity: VALID
approval::USDT_TRON::candidate-alpha::DEPOSIT  approved=true
approval::USDT_TRON::candidate-alpha::PAYOUT   approved=true
```

while the actual system had **0 supported networks, 0 production
validators, no validator for that chain, compliance
NOT_CONFIGURED and backup readiness false**.

CP233 verifies a record against *itself*. Nothing in the
repository compared it to the world, so an approval whose every
prerequisite had evaporated still read as current.

**2 — Corruption and drift were indistinguishable.**
`verifyApprovalChain` answers `VALID` or
`AUDIT_INTEGRITY_FAILURE` — a two-valued statement about the
record. There was no way to say "the record is perfect and the
prerequisites are gone", which is a different incident from
"somebody edited the record" and calls for a different response.

**3 — Freshness was evaluated once and never again.** CP232's
`classifyFreshness` takes a clock, so an approval taken when its
licensing evidence was CURRENT stayed approved forever in CP233's
fold — the fold reads events, and evidence going stale is not an
event.

**4 — The snapshot stores identities, not evidence.** Deliberate
and right (it is why no KYC material is in that table), but it
means CP234 cannot reconstruct the original evidence. It must be
*handed* current evidence and re-derive identities to compare.
The constraint is stated rather than worked around.

## 1. Verification order — integrity before trust

PHASE 3. The historical record is checked before anything about
the world is consulted, because every later comparison reads
fields *out of* that record:

```
1. record present?            -> NOT_FOUND
2. record hash                -> CORRUPTED
3. chain link                 -> CORRUPTED
4. subject derived, not read  -> CORRUPTED
5. lifecycle (terminal event) -> REVOKED / SUPERSEDED / EXPIRED
6. evidence, network, validator, provider, commercial, authority
7. classification             -> EXPIRED / INVALID / VALID
```

Comparing a tampered record against reality produces a drift list
describing the *tamper*, which is worse than no answer because it
looks like one.

### Corruption is not drift, and the flag says so

A CORRUPTED result reports `driftDetected: false` unless a
world-only fact was independently established. A monitor counting
configuration drift must not count a tampered record as a
configuration change.

### But world-only facts survive corruption

PHASE 3's "unless an independent drift fact was separately
established". Checks are split by what they depend on:

| | |
| --- | --- |
| **Record-dependent** | network, validator, provider, evidence, commercial, the record's authority fields — suppressed when the record fails integrity |
| **World-only** | compliance not configured, backup not ready, alerting, restore rehearsal, on-call, reconciliation, the approval capability not existing — these hold whatever happened to the record, and suppressing them would hide something true |

## 2. Six classifications, not a boolean

```
VALID       integrity holds and every prerequisite still matches
INVALID     a prerequisite is no longer satisfied
CORRUPTED   historical integrity cannot be trusted
SUPERSEDED  a later immutable decision replaced it
REVOKED     an authority withdrew it
EXPIRED     its validity period ended
NOT_FOUND   no such approval
```

Precedence: `NOT_FOUND → CORRUPTED → REVOKED → SUPERSEDED →
EXPIRED → INVALID → VALID`.

CORRUPTED outranks everything for the reason above. The terminal
events outrank INVALID because drift on an approval somebody
already revoked is noise — the decision has been taken, and the
operator does not need a list of what else changed.

An operator told `valid: false` learns nothing about what to do.
CORRUPTED is a security incident, INVALID is a configuration
problem, REVOKED is somebody having decided, EXPIRED is a
calendar. Four responses behind one word.

## 3. The drift vocabulary

Forty-six closed, stable, machine-readable codes. Each names a
**rule**, never a finding: `LICENSING_NO_LONGER_APPROVED` tells an
operator what to check. It says nothing about what a regulator
decided, which vendor reported what, or anything about a person.
No exception message ever enters the vocabulary.

Grouped in the order an operator works through them — the record,
evidence, the rail from network outwards, compliance, the
commercial gate, operations, authority, lifecycle. Alphabetical
ordering would be equally deterministic and would scatter related
findings, which is a real cost at 3am.

**Every one of the 46 is reachable.** V56 drives ~40 fixtures and
asserts no code is unreachable — a drift code no fixture can
produce reads as coverage and provides nothing.

### One code was removed for being unreachable

`ASSET_CHANGED` existed in the first draft and could never fire:
the asset is inside CP233's `approvalOperationIdentity`, so a
record whose asset changed derives a different `recordId`, fails
`verifyRecord` with `INVALID_IDENTITY`, and is CORRUPTED long
before the network check runs. CP230 and CP233 removed branches in
the same position for the same reason. V16 asserts the invariant
it rested on.

## 4. Evidence verification

Three distinguishable outcomes plus two failures:

```
CURRENT_MATCHES   re-derives the recorded identity
CURRENT_CHANGED   re-derives a different identity
CURRENT_STALE     past its own expiry
CURRENT_INVALID   fails CP232's validation for another reason
NOT_SUPPLIED      nobody produced it
```

`NOT_SUPPLIED` is a **finding, not a pass**: an approval whose
evidence nobody can produce any more is not a verified approval.

Historical evidence is never silently replaced with current
evidence. The record says what was approved; the current system
says what is true now; the verifier reports the gap.

### A bug this caught

The first implementation decided "is this stale?" by reading
`checked.freshness`. CP232's refusal helper defaults that field to
`UNDATED` on **every** failure — a wrong subject, a bad
provenance, a tampered identity — so every evidence problem was
reported as expiry, the one classification that tells an operator
to renew rather than investigate. Found by the vocabulary sweep
noticing two codes were unreachable. The reason decides now, not
the freshness field.

### Why EXPIRED needs a set, not one code

Stale evidence fails validation, so it also drops out of the
identity set *and* fails its commercial slot — three codes for one
cause. A first attempt tested `every code === EVIDENCE_STALE` and
EXPIRED became unreachable. Each sub-check now reports which of
its codes staleness produced, and expiry is when the whole drift
list is explained by them. One real problem alongside it and the
more serious finding leads (V20b).

## 5. Network, validator and provider drift

**Network** — canonical identity, registry membership, production
support. Support is **never** inferred from a provider's
declaration: CP231 found that trusting a provider's own
`supportedRails` was the whole of the proof, and reading it here
would reintroduce the same self-certification one layer out.

**Validator** — missing, changed, no longer production-eligible,
bound to another chain. The verifier **registers no replacement**
and repairs no registry: a verifier that could would be one that
could point a live chain at a validator nobody reviewed.

**Provider** — CP231's local compatibility evaluation, and
**nothing is called**. No request, no SDK, and no credential sent
anywhere to see whether it still works. "Verify the credential by
using it" is the obvious idea and the wrong one — it turns a
read-only verifier into a client that authenticates to a third
party on a schedule.

The evaluation must be *about* the provider and rail the record
names; an evaluator handed different arguments, or one that
quietly substituted a default, is `PROVIDER_CHANGED` (V31).

CP231's blockers are **mapped** to drift codes, not copied. A
blocker says why a provider is not ready today; a drift code says
what an operator lost since approval. Merging the vocabularies
would let a future CP231 code appear in a CP234 report without
anybody deciding what it means here (V30b).

## 6. Compliance, commercial and operational drift

**Compliance (PHASE 8)** — CP222's *current* state, never the
snapshot's old one. Only a literal `true` passes; `FAIL`,
`PENDING`, `UNKNOWN`, `REVIEW_REQUIRED` and `NOT_CONFIGURED` all
land in one fail-closed family, because the difference matters to
CP222 and not to whether money may move. None of CP222's eight
checks is re-implemented (V35c).

**Commercial and legal (PHASE 9)** — nothing in this repository
can establish that a licence is still in force, and CP234 does not
pretend to. What it checks is that the evidence recorded for each
of the fourteen slots is still internally valid, still bound to
this subject, and still **fresh** — which is how an expired
licence attestation surfaces without anybody claiming to have
asked a regulator. A slot whose evidence cannot be produced fails
closed. That is the whole of the legal reasoning, and it is
deliberately none.

**Operations (PHASE 10)** — CP226's posture, consumed and not
recreated. The ten dimensions are not re-implemented; `ready` and
the named sub-postures are read and mapped, so an operator learns
*which* prerequisite went. No backup is created, no alert sent, no
on-call configuration changed.

## 7. Authority drift

`APPROVAL_AUTHORITY_INVALID` and
`APPROVAL_AUTHORITY_NOT_PROVISIONED` are kept apart: "this actor
lost the capability" and "no such capability exists in this
system" send an operator to different places.

The required capability is still absent from the operator
vocabulary and **CP234 does not create it**. The honest answer for
every record today is that its authority is not provisioned.

A duplicated check was removed here. Whether
`PRODUCTION_ACTIVATION_APPROVER` exists is a fact about the
deployment, so it belongs with the world-only facts — computing it
in two places meant a mutant could delete either copy and the
other would cover, so neither could be killed.

## 8. Lifecycle, by chain order

CP233's `chain_position` is a monotonic sequence; `occurred_at` is
a clock two rows in one transaction share exactly. History is
walked in chain order, and a terminal event counts only when it
names *this* record (V44).

`verifyRail` verifies only `APPROVED` rows: a terminal row is the
**end** of a decision, and verifying it as though it were an
approval would report drift against something nobody claims is
live.

## 9. Direction independence

A broken deposit does not invalidate the payout approval, and the
reverse (V46, V47). A DEPOSIT approval does not require payout
capability — CP232 never recorded it as required — while a PAYOUT
approval requires submission, lookup, idempotency and CP221
recovery.

Withdrawal **reservation** is outside this vocabulary entirely.
CP179 made it independent of the payout rail because gating it
would strand balances.

## 10. Determinism

Same record, same evidence, same configuration, same environment —
same result. No random id, no clock read in the contract, no
mutable reference in the output, no exception text.

Drift is ordered by the canonical vocabulary order, deduplicated,
and filtered to known codes — `orderDrift` is the single owner of
vocabulary closure (see §14).

`checkedAt` is echoed and takes **no part** in the decision; `now`
drives freshness alone. A malformed `checkedAt` becomes `null` and
does not change the verdict (V52b).

## 11. No automatic remediation

PHASE 15. Detecting drift and acting on it are different
authorities. CP234 reports. It does not revoke an approval,
disable a network, mutate an allowlist, register a validator,
freeze a wallet, refund anything or send an alert.

Every result says so in its own fields: `repairedAnything`,
`approvalMutated`, `configurationMutated`, `revokedAnything`,
`providerContacted` — all false.

A future authorized control plane may decide what a drift finding
is worth. Deciding it here would mean a verifier that can turn a
rail off is a verifier that can turn one on.

## 12. Read-only, structurally

The contract imports **only** CP232 and CP233 — no database, no
network, no configuration. Every current fact arrives as an
argument or an injected reader, the pattern CP228, CP231 and CP232
already use, so consuming the real contracts is the caller's act
and the contract cannot reach past them.

The service imports eleven modules, every one a reader or a pure
classifier. It never calls `appendApprovalAudit`, opens a
transaction, or issues an INSERT, UPDATE or DELETE.

**PHASE 20: CP234 adds no route.** CP233's audit query boundary
already reads records, is already bounded, already returns stable
codes and already exposes no secret — because there is none in the
table. A second endpoint would be a second surface to authorize
and a second place to get it wrong. Any future endpoint is a thin
authenticated GET onto these functions (V63).

## 13. Observability

Aggregates only. Counts by status and by drift category, both
bounded by closed vocabularies.

**No approval id appears anywhere in a summary** — an approval id
is a sha256, so a metric labelled with one produces a new time
series per approval forever. V60 asserts no 64-character hex
string occurs in a serialised summary.

The summary **emits nothing**. It returns a shape a caller may
choose to emit through CP223's existing contract, which already
owns the deduplication that stops verification becoming an alert
storm.

## 14. Mutation results — 57 mutants, 57 killed

Seven survived the first pass: one genuine duplication, one
equivalent mutant, five masked by whole-pipeline assertions.

| Mutation | Outcome |
| --- | --- |
| skip record hash / chain / derived-subject checks | killed — V16, V15, V15b |
| accept corrupted evidence | killed — V22 |
| ignore evidence identity / digest / validator-identity drift | killed — V18, V23 |
| ignore stale evidence | killed — V20 |
| ignore evidence not supplied | killed — suite crash |
| ignore network support / known / canonical drift | killed — V24b, V25 |
| ignore missing / unverified / misbound validator | killed — V26, V27, V28 |
| ignore provider incompatibility or substitution | killed — V29, V31 |
| **ignore credential and capability blockers** | killed — V30 |
| **map an unmapped blocker straight through** | **equivalent mutant** → guard removed, `orderDrift` pinned |
| bypass CP222, or accept a truthy value | killed — V14, V35 |
| bypass every commercial slot | killed — V36 |
| **accept present-but-invalid commercial evidence** | **masked** → V36c added |
| bypass backup / alerting / restore / on-call / reconciliation | killed — V38, V38b, V39 |
| accept an authority that lost the capability | killed — V41 |
| accept a record naming the wrong capability | killed — V41c |
| **pretend the approval capability exists** | **duplicated logic** → one owner, V14 |
| ignore supersession / revocation / expiry | killed — V43 |
| a terminal event ends every approval | killed — V44 |
| lifecycle no longer outranks drift | killed — V43 |
| treat corruption as ordinary drift | killed — V11 |
| corrupted results report drift as ordinary | killed — V12 |
| record-dependent checks run on a corrupted record | killed — V16 |
| nondeterministic ordering / no deduplication | killed — V50, V51b |
| **checkedAt participates in the decision** | **masked** → V52b strengthened |
| accept test evidence in production | killed — V21 |
| skip environment verification | killed — V21 |
| **read the environment from the record** | **masked** → helper exported, V66c |
| the service mutates the approval it read | killed — suite crash |
| **verify terminal rows as approvals** | **untested** → V68c added |
| the summary leaks approval ids | killed — V60 |
| the posture claims it repairs drift | killed — V64 |
| expiry swallows every other finding | killed — V20b |
| staleness is never its own verdict | killed — V20 |
| a malformed provider is ignored | **masked** → V30c added |
| a missing record passes | killed — V16b |
| world-only drift dropped | killed — V14 |
| the result is no longer frozen | killed — V53 |

**The equivalent mutant is the interesting one.** `verifyProvider`
guarded its blocker mapping with `if (code !== undefined)`. That
guard was redundant: `orderDrift` already drops anything outside
the vocabulary, so a mutant pushing the raw CP231 blocker through
produced byte-identical output and no fixture could kill it.

CP233 hit the same shape — a rejected-key blacklist sitting
beneath an exhaustive allowlist — and took the same decision:
remove the layer that cannot be observed, and pin the one that
does the work. Keeping it "for coverage" would be the exact
anti-pattern the brief forbids.

**Five were masked by whole-pipeline assertions.** A verification
result is the product of eight sub-checks, so a check deleted in
one is often covered by another downstream. Each was fixed by
asserting at the sub-function — `verifyProvider`,
`verifyCommercialLegal`, `evidenceEnvironmentFor` — where the two
can be told apart, plus one fixture (a revoked row alongside an
approved one) that had never existed.

## 15. Regression

```
Suites             113 (115 files; 2 are schema inspectors)
Passing            100
Environment-blocked 13
Failing              0

Build              ENVIRONMENT_BLOCKED — 108 modules transformed,
                   then lightningcss.linux-x64-gnu.node missing
                   (node_modules installed on Windows). Unchanged;
                   CP234 touches no client code.
npm audit          0 vulnerabilities
```

`ProductionApprovalVerificationTest` — **107 assertions, 0
failed**, against a real migrated PostgreSQL scratch database.

**Reported separately:** `ProductionGateTest` is the known harness
artifact — 32/1 under the chunk runner's `NODE_ENV=test`, **33/33**
with `NODE_ENV` unset. Nothing in CP234 touches it.

**Tournament suites are not teardown flakes.** Three reruns each of
`TournamentE2ESmokeTest`, `TournamentMatchE2ETest` and
`TournamentRestartRecoveryE2ETest` failed identically and
deterministically with `database "pool_platform" does not exist`.
The thirteen blocked suites all connect to `DB_NAME` from `.env`,
which is the production database; it was **not** created, and none
of the thirteen references CP234. The set is unchanged from CP231,
CP232 and CP233.

**No inventory bindings fired.** CP234 adds no migration and no
module under `server/payments/`, so the eight migration
inventories and five module inventories are untouched — the first
checkpoint in this run where that is true, and worth noting
because it is evidence the new code sits where it belongs.

## 16. Security

```
UPDATE / DELETE / TRUNCATE      none
INSERT / transaction / append   none
approval mutation path          none
allowlist mutation              none
provider call                   none
blockchain RPC / explorer / SDK none
secrets, credentials, keys      none read, none stored, none logged
raw KYC / personal data         none
unrestricted admin              none
client-controlled approval      none
approval via env var / callback none
AUTOMATIC REVOCATION            none
alert emission                  none
eval / dynamic import           none
bypass flags                    none
wall clock in the contract      none
```

## 17. What this changes, and what it does not

Before CP234, an approval record could outlive every prerequisite
it rested on and nothing would notice. Now the question "does the
system still match what was approved?" has an answer, with a
reason, in a closed vocabulary, classified into six outcomes, and
computed without touching anything.

It changes nothing about the production posture. No network is
supported, no validator registered, no provider configured, no
authority provisioned — and so every approval that could exist
today verifies as INVALID with twenty-six named blockers. That is
the correct answer, and V-REAL asserts it against the real
readers rather than the synthetic ones.
