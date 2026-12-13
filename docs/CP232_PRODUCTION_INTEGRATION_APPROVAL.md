# CP232 — Production Integration Evidence & Approval Gate

```
Known networks:                  6
Supported deposit networks:      0
Supported payout networks:       0
Production validators:           0
Configured providers:            0
Credentials:                     NOT_CONFIGURED
Deposit rail:                    NOT_ENABLED
Withdrawal payout:               NOT_ENABLED
Withdrawal reservation:          ARCHITECTURALLY AVAILABLE
Compliance:                      NOT_CONFIGURED
Permitted jurisdictions:         0

Deposit approval state:          NOT_READY
Payout approval state:           NOT_READY
Approval authority exists:       NO
```

**CP232 does not select a network.**
**CP232 does not select a provider.**
**CP232 does not configure credentials.**
**CP232 does not enable deposit.**
**CP232 does not enable payout.**
**CP232 does not constitute legal or licensing approval.**
**CP232 does not establish KYC/AML/sanctions compliance by itself.**

---

## 0. The five gaps CP232 found

All five by running the code, not by reading it.

**1 — Compliance was a caller-supplied boolean.** CP229's ladder
reached `PRODUCTION_ENABLED` on `compliancePolicyConfigured: true`
passed in as an argument:

```
compliance=false -> { state: "PROVIDER_VERIFIED", enabled: false }
compliance=true  -> { state: "PRODUCTION_ENABLED", enabled: true }
```

CP222's actual state was never consulted. The one gate whose
purpose is to be non-negotiable was an argument.

**2 — Operations were not prerequisites at all.**

```
backup ready: false
blocking: [BACKUP_SCHEDULER, BACKUP_DESTINATION, BACKUP_OFF_HOST,
           BACKUP_ENCRYPTION, BACKUP_VERIFICATION, BACKUP_RPO,
           BACKUP_ALERTING, RESTORE_REHEARSAL, ON_CALL]

grep: does any money path import backup/alert/reconciliation
      readiness?  ->  (none)
```

Nine dimensions blocking, and nothing in the money path can see
them. A rail could have gone live with no backups, no off-host
copy, no alerting destination, no restore rehearsal and nobody on
call.

**3 — There was no approval authority.** The operator vocabulary
holds `RECONCILIATION_OPERATOR` (moves no money) and
`WITHDRAWAL_REVIEW_OPERATOR` (a money capability, granted to
nobody). Neither approves an integration. No human was anywhere in
the path from "the code is satisfied" to "money moves".

**4 — There was no commercial or legal gate.** No licensing, no
permitted jurisdictions *for the platform*, no geofencing, no
provider KYB, no custody approval, no payment-rail approval. CP222's
eight checks are per-**user**; none asks whether this business may
operate at all.

**5 — No evidence had provenance or freshness.** Every "verified"
in CP228–231 is a boolean. Once a fact becomes `verified: true`, a
passing unit test and an external audit are indistinguishable, and
neither ever expires.

## 1. The dependency graph

CP232 owns none of these decisions. For each, an existing contract
already decides or an outside party does, and CP232 asks.

```
NETWORK        CP220 canonical vocabulary, CP229 configuration
   ↓
VALIDATOR      CP228 boundary, CP230 production registration
   ↓
PROVIDER       CP231 compatibility, per asset/network/direction
   ↓
CREDENTIALS    CP231 posture — metadata only, never a secret
   ↓
RAIL           CP217/218 deposit, CP219 payout, CP221 recovery
   ↓
COMPLIANCE     CP222 — consumed, never re-implemented
   ↓
OPERATIONS     CP223 alerting, CP226 backup/restore/on-call,
               reconciliation authority
   ↓
APPROVAL       CP232 — and a human who does not exist yet
```

P14 and P19 pin the "consumed, not recreated" claim: none of
CP222's decision machinery (`CHECK_STATE`, `readCheck`,
`evaluateRealMoneyEligibility`, …) and none of CP226's ten
dimensions appears in CP232. P64 pins that CP229's eight rungs do
not either — there is no second activation ladder.

## 2. Provenance

A closed vocabulary of five, because gap 5 is the one that matters
most:

| Class | Means |
| --- | --- |
| `CODE` | read off reviewed source |
| `CONFIGURATION` | read off deployed configuration |
| `TEST` | this repository's own tests |
| `EXTERNAL_VERIFICATION` | someone outside checked and reported |
| `OPERATOR_APPROVAL` | an authorized human decided |

**`CODE`, `CONFIGURATION` and `TEST` can never satisfy a production
requirement.** `TEST` for the obvious reason; the other two for the
less obvious one — they are statements about *this repository*, and
every required fact is a statement about the *world*: that a
provider works, that a regulator permitted something, that a
restore actually ran.

**Provenance is demanded per evidence type**, which is stricter than
a single qualifying-class rule:

- every commercial/legal slot demands `EXTERNAL_VERIFICATION`. An
  operator recording "we are licensed" is an assertion by the party
  that benefits from it — the self-certification CP225 and CP231
  both found, in the one place where the consequence is a regulator
  rather than a bug.
- the two approval slots demand `OPERATOR_APPROVAL`. A review and
  an authorization are *decisions*, not observations, and no
  external party can make them on this organization's behalf.

The table is built from the lists rather than written out, so a new
commercial slot cannot be added without inheriting the requirement
— the way this kind of table usually rots.

## 3. Freshness

No universal expiry is invented. A sanctions-programme review and a
restore rehearsal do not go stale on the same schedule, and a
network's canonical identifier does not go stale at all.

```
UNDATED     no observation timestamp        -> refused
CURRENT     observed, within its own expiry -> accepted
STALE       observed, past its own expiry   -> refused
PERMANENT   observed, does not expire       -> accepted
```

`PERMANENT` is stated explicitly rather than encoded as a
far-future date, because a date is a claim somebody chose and
`PERMANENT` is a claim about the kind of fact. P42 asserts no
`2099`/`9999`/`MAX_SAFE_INTEGER` appears anywhere.

Refused: non-ISO timestamps, impossible timestamps, inherited
timestamps, expiry before observation, and **silence** — a record
claiming neither an expiry nor permanence has not decided, and gap
5 is exactly that silence being read as "still true". A
future-dated observation is refused too: either a clock is wrong or
the record precedes the thing it describes.

**`now` is always an argument.** The module never calls the clock
(P5b), which keeps identities deterministic and makes the
boundaries testable.

## 4. Identity

A sha256 over seven fields in fixed order: environment, asset,
network, direction, evidence type, subject, provenance. Never
`JSON.stringify` — stringify preserves insertion order, so a caller
controlling key order would control the identity. CP211.

**The environment is in the identity**, so a record produced against
a staging deployment cannot be presented for production. That is
not hypothetical: staging is where evidence is easy to produce.

### This is not an attestation, and the module says so

There is no signing key in this repository, no external auditor and
no chain of trust. The digest detects a record that **changed**. It
proves nothing about who wrote it, and a party who can write a
record can write its identity too.

The distinction matters because a 64-character hex string *looks*
like proof. It is a checksum over declared fields, and a later
reader who assumes otherwise will trust an evidence record exactly
as far as they trust whoever handed it over — the same distance as
before it was hashed.

## 5. Immutability

Evidence must be frozen **all the way down**. A shallow freeze on a
record whose `checks` object is mutable leaves every fact inside it
editable after the record was read and approved. `isDeeplyFrozen`
refuses a shallow copy, a mutable nested object and a mutable
nested array (P51), and accepts a deeply-frozen nested structure
(P51b) — the rule is immutability, not simplicity.

Inherited properties do not count. Nothing is stored: approval
evidence is an in-memory contract precisely so this checkpoint adds
no table to a schema that does not need one.

## 6. The approval state machine

```
NOT_READY  →  EVIDENCE_COMPLETE  →  INDEPENDENTLY_REVIEWED
           →  OPERATIONALLY_APPROVED  →  ACTIVATION_ELIGIBLE
```

**`ACTIVATION_ELIGIBLE` is not `ACTIVATED`.** The top rung says
every requirement is met and everyone who had to agree has agreed.
It does not say a rail is on, and nothing in this module can turn
one on. Activation stays with CP229 and with a person.

The distinction is the whole reason the top rung exists: without
it, "we have finished the work" and "money is moving" would be the
same fact, and the gap between them is the last place anybody gets
to change their mind.

The production default is `NOT_READY`, and every state below the
top is reachable and distinct (P11).

## 7. Evidence complete is not approved

Three different sentences, kept apart:

| | |
| --- | --- |
| **Evidence completeness** | what the software can establish |
| **Independent review** | what a reviewer confirmed |
| **Operational approval** | what the organization authorized |
| **Activation eligibility** | the derived result |

A submission with every required fact and no humans stops at
`EVIDENCE_COMPLETE` (P25). And **the reviewer may not approve their
own review** (P24) — one human doing both is one human's judgement
recorded twice, and the separation is the entire value of having
two steps.

## 8. The authorization boundary

The capability an approval must be attributable to is
`PRODUCTION_ACTIVATION_APPROVER`.

**It does not exist, and CP232 does not create it.** Adding it
would be broadening operator permissions, which this checkpoint is
explicitly not for. So CP232 names the capability it *would*
require and asserts it is absent — the CP217-A31 binding pattern:
bind "X does not exist" to something checkable, so the day somebody
adds X the binding fails and has to be narrowed deliberately, in a
diff, by a person who read the comment.

Approval is therefore unreachable today, and the blocker says
exactly that: `APPROVAL_AUTHORITY_NOT_PROVISIONED`.

Refused as authority: a verdict the record carries itself
(`approved: true`, `authorized: true` — refused on sight, not
silently ignored, because a silent ignore leaves the forger
believing it worked), an HTTP body, a query string, a socket frame,
a provider callback, an environment variable, and either of the two
real operator capabilities (P23). The only thing that counts is a
durable grant this platform issued, looked up by the caller.

The operator vocabulary is **unchanged**: two capabilities, one
grantable (P20b).

## 9. Commercial and legal — inputs, not conclusions

Fourteen slots, every one defaulting to unresolved and failing
closed:

```
LICENSING              JURISDICTION           GEOFENCING
AGE_ASSURANCE          KYC_PROGRAMME          AML_PROGRAMME
SANCTIONS_SCREENING    SELF_EXCLUSION         RESPONSIBLE_GAMING
TERMS_OF_SERVICE       PRIVACY_POLICY         PROVIDER_KYB
CUSTODY_APPROVAL       PAYMENT_RAIL_APPROVAL
```

Each is a question somebody outside this repository has to answer:
a regulator, a lawyer, a bank, a screening vendor, a custodian.
CP232 records whether an answer arrived. **It has no opinion about
what the answer should be, and nothing in this repository can
produce one.** No regulator, jurisdiction or licence class is named
anywhere (P29).

CP232's slots and CP222's checks share vocabulary — `AGE_ASSURANCE`
and `AGE`, `AML_PROGRAMME` and `AML` — because they are the
platform-level counterparts of the same subjects. They are at
different **levels**: CP222 decides about a user, CP232's slots are
about a network or a provider, and neither can stand in for the
other (P14b).

## 10. Direction-specific eligibility

Deposit and payout are evaluated independently and reported
separately. A deposit-only submission is deposit-eligible and
payout-blocked; the mirror holds (P58, P58b). Withdrawal
reservation stays independent of both — CP179.

Recovery is required in **both** directions: CP221's lookup and
CP218's replay are not optional either way.

## 11. The activation handoff

What CP229 would be handed, if any of this were ever true:

```
selectedNetwork / selectedProvider
depositState / depositEligible / depositBlockers / depositEvidenceIdentities
payoutState  / payoutEligible  / payoutBlockers  / payoutEvidenceIdentities
```

It is an **artifact, not an action**. It mutates no allowlist,
enables no rail, starts no provider, sends no transaction, creates
no wallet, derives no deposit address and submits no payout — and
says so in its own fields (P61). It carries evidence **identities**
an operator can trace, and no evidence contents (P61b).

## 12. Blocking codes

Stable, machine-readable, operator-safe. Each names a **rule**,
never a finding: `LICENSING_NOT_APPROVED` tells an operator what to
go and get; it says nothing about what a regulator said, which
vendor flagged what, or anything about an individual. Safe to log
and safe to put on a status page.

The real configuration today produces **26 payout blockers**:

```
NETWORK_NOT_SUPPORTED            COMPLIANCE_NOT_CONFIGURED
BACKUP_OPERATIONS_NOT_READY      RECONCILIATION_NOT_READY
NETWORK_NOT_VERIFIED             VALIDATOR_NOT_VERIFIED
NO_PROVIDER_SELECTED             PROVIDER_NOT_VERIFIED
CREDENTIALS_NOT_VERIFIED         RECOVERY_NOT_VERIFIED
RESTORE_REHEARSAL_NOT_READY      ALERTING_NOT_READY
ON_CALL_NOT_CONFIGURED           LICENSING_NOT_APPROVED
JURISDICTION_NOT_APPROVED        GEOFENCE_NOT_CONFIGURED
AGE_ASSURANCE_NOT_APPROVED       KYC_PROGRAMME_NOT_APPROVED
AML_PROGRAMME_NOT_APPROVED       SANCTIONS_SCREENING_NOT_APPROVED
SELF_EXCLUSION_NOT_APPROVED      RESPONSIBLE_GAMING_NOT_APPROVED
TERMS_NOT_APPROVED               PRIVACY_NOT_APPROVED
PROVIDER_KYB_NOT_APPROVED        CUSTODY_NOT_APPROVED
PAYMENT_RAIL_NOT_APPROVED        PAYOUT_CAPABILITY_NOT_VERIFIED
INDEPENDENT_REVIEW_REQUIRED      OPERATOR_APPROVAL_REQUIRED
```

## 13. Mutation results — 50 mutants, 50 killed

Six survived the first pass: five masking each other, one an
unpinned list.

| Mutation | Outcome |
| --- | --- |
| default NOT_READY bypassed | killed — P6 (+27) |
| missing network / provider accepted | killed — P7 |
| unsupported / non-canonical network accepted | killed — P56b, P56c |
| TEST provenance accepted | killed — P31 |
| per-type provenance dropped | killed — P27 |
| commercial slots stop demanding external verification | killed — P27 |
| provenance check removed | killed — P30 |
| `testOnly` ignored | killed — P34 |
| stale / future-dated evidence accepted | killed — P38, P39 |
| **silence read as permanence** | killed — P40b |
| expiry-before-observation tolerated | killed — P40 |
| freshness gate removed | killed — P38b |
| `own()` weakened to prototype reads | killed — P17b |
| **shallow freeze accepted** | killed — P51 |
| **wrong network / subject / type / environment accepted** | **masked** → P47c–f added |
| **identity binding removed** | **masked** → P47g added |
| identity uses `JSON.stringify` | killed — P43 |
| environment dropped from identity | killed — P45 |
| compliance bypass / accepted as truthy | killed — P7, P13 |
| backup readiness bypass | killed — P16 |
| reconciliation bypass | killed — P7 |
| required-evidence loop skipped | killed — P11 (+17) |
| licensing / geofencing / restore dropped | killed — P26, P38b |
| **on-call dropped from the required set** | **untested** → P19c added |
| independent review / operator approval bypass | killed — P11 |
| client-supplied approval accepted | killed — P22 |
| grant lookup not consulted | killed — P21 |
| any authority approves | killed — P23 |
| self-approval permitted | killed — P24 |
| direction sets collapsed | killed — P58b |
| recovery dropped from shared set | killed — P59b |
| handoff reports itself activated | killed — P61 |
| result no longer frozen | killed — P62 |
| NOT_SATISFIED / truthy result accepted | killed — P52b |
| secret check removed / case-sensitive | killed — P53 |
| a blocker no longer stops evaluation | killed — P6 (+25) |
| **approval authority silently provisioned** | killed — P20 |

**The five that masked each other** are the instructive group. The
identity is a hash over environment, network, direction, type,
subject and provenance — so a record with the wrong network also
has the wrong identity. Deleting the explicit network check left
the identity check to catch the same fixture, and deleting the
identity check left the four field checks to catch it. Any one
could go unnoticed because the others covered.

They are **not** redundant, and deleting them would not be
harmless: they exist to produce a refusal an operator can act on.
`NETWORK_MISMATCH` sends someone to look at which chain the
evidence was filed against; `IDENTITY_MISMATCH` sends them nowhere.
So the fix was not deletion but four assertions one level down, at
`validateEvidence`, where the two can be told apart — plus one
fixture with correct fields and a *tampered* identity, the only
input that reaches the identity check alone.

**The unpinned list** is the other classic. `OPERATIONAL_EVIDENCE`
was iterated to generate its own tests, so deleting `ON_CALL` from
it deleted the test too. A list that defines what gets checked
cannot also be the only thing checking it — P19c/P19d now pin both
lists by membership.

**No dead branches were kept.** Where a check survives in this
module, a fixture reaches it.

## 14. Regression

```
Suites             111 (113 files; 2 are schema inspectors)
Passing             98
Environment-blocked 13
Failing              0

Build              ENVIRONMENT_BLOCKED — 108 modules transformed,
                   then lightningcss.linux-x64-gnu.node missing
                   (node_modules installed on Windows). Unchanged;
                   CP232 touches no client code.
npm audit          0 vulnerabilities
```

`ProductionIntegrationApprovalTest` — **106 assertions, 0 failed.**

**Reported separately, as required:** `ProductionGateTest` is the
known harness artifact. Under the chunk runner's `NODE_ENV=test` it
reports 32/1; with `NODE_ENV` unset it is **33/33**. Nothing in
CP232 touches it.

The thirteen blocked suites all connect to `DB_NAME` from `.env`,
which is `pool_platform` — the production database, which does not
exist in this sandbox. It was **not** created: the standing
constraint forbids it and no approved workflow requires it. None of
the thirteen references CP232. The set is identical to CP231's.

### The five module-inventory bindings

Adding a file to `server/payments/` fires five inventories by
design. Each was **narrowed by listing the module with its own
reason**, never relaxed, and no broad exemption was added:

| Suite | Reason recorded |
| --- | --- |
| `PaymentSecurityScannerTest` F3 | imports only `node:crypto`; reasons about legal and credential facts and establishes none |
| `PaymentConcurrencyTest` F3 | pure; never reads the wall clock, so concurrent evaluations cannot disagree |
| `ReconciliationWiringTest` H4 | requires reconciliation be provisioned; performs none |
| `WebhookSignatureTest` L5 | a provider callback is named as something that can never carry an approval |
| `WithdrawalSchemaTest` I2 | in-memory contract; adds no table |

## 15. Security

```
imports                    ["node:crypto"]
chain literals in source   []
provider / SDK / RPC       none
secrets, keys, tokens      none — no literal ≥40 chars, no hex ≥32
process.env                0 references
eval / dynamic import      none
database / SQL / HTTP      none
second approval authority  none — the required one does not exist
second activation ladder   none — CP229's eight rungs absent
client-controlled approval refused on sight
unrestricted admin role    none
```

## 16. Unresolved external requirements

None of these can be established by this repository, and every one
fails closed today. This list is the honest version of "what is
left":

- [ ] **Licensing** — a gaming licence in a named jurisdiction
- [ ] **Permitted jurisdictions** — a legal determination, per market
- [ ] **Geofencing** — a vendor, integrated and verified
- [ ] **Age assurance** — a vendor and a policy
- [ ] **KYC / AML / sanctions programmes** — vendors, contracts, procedures
- [ ] **Self-exclusion and responsible gaming** — programmes, not flags
- [ ] **Terms and privacy** — drafted and reviewed by counsel
- [ ] **Provider KYB** — the provider's own onboarding of this business
- [ ] **Custody approval** — who holds the keys, under what terms
- [ ] **Payment-rail approval** — a bank or processor accepting this business
- [ ] **A chosen network and provider** — neither selected
- [ ] **A production validator and its evidence** — CP230, none registered
- [ ] **Credentials** — present and independently verified
- [ ] **Backup operations** — nine CP226 dimensions, all blocking
- [ ] **Restore rehearsal, alerting, on-call** — none configured
- [ ] **An approval authority** — does not exist in the vocabulary
- [ ] **An independent reviewer and an accountable approver** — two people

CP232 makes every one of these a named, machine-readable blocker
instead of an absence nobody had written down.
