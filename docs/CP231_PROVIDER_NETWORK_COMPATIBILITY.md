# CP231 — Provider / Network Compatibility Contract

```
Known networks:               6
Supported deposit networks:   0
Supported payout networks:    0
Registered validators:        0
Production validators:        0

DEPOSIT_RAIL_IMPLEMENTED:     false
WITHDRAWAL_SEND_IMPLEMENTED:  false
COMPLIANCE_POLICY_CONFIGURED: false

Compatible providers, every chain: deposit ABSENT / payout ABSENT
```

**No provider is selected by CP231.**
**No blockchain is selected by CP231.**
**No network is enabled, and no credential exists.**

---

## 0. The four gaps CP231 found

All four by running the existing code, not by reading it.

**1 — DECLARED was VERIFIED.** A provider that merely listed a rail
and carried a verified credential came back from CP229's
`classifyProviderForNetwork` as:

```js
{ supported: true, configured: true, verifiedOk: true, blocker: null }
```

`supportedRails` is a claim the provider makes **about itself**. It
was the whole of the proof. This is the same self-certification
CP225 found in the backup destination evidence, one layer up: the
thing being assessed was also the only witness.

**2 — Deposit recovery was not required.** `recoveryAvailable:
false` still produced a fully verified DEPOSIT provider. CP217/218
make an observation durable *before* it is credited so that a crash
between the two can be resumed — and a provider that cannot be
re-asked what happened turns that durable row into a permanent
orphan.

**3 — Idempotency was a bare boolean.** `supportsIdempotency: true`
passed; `supportsIdempotency: "yes"` was refused. The contract
checked the *type* of the answer and never asked the question that
matters: keyed on **what**?

**4 — The capability array was mutable.**

```
USDT_BSC before push: false | after push: true
```

A provider refused for a chain, a second entry pushed onto its
`supportedRails`, the same provider accepted for that chain. A
declaration that can grow after it is read is not a declaration.

## 1. Four states, not a boolean

| State | Meaning |
| --- | --- |
| `ABSENT` | nothing claims this capability |
| `DECLARED` | the integration claims it; nothing checked |
| `CONFIGURED` | its credential and configuration are present |
| `VERIFIED` | evidence says it was exercised and worked |

`DECLARED` and `CONFIGURED` exist because they are where a
half-finished integration actually sits, often for weeks. Gap 1 was
the contract having no way to say so: there was one boolean, and a
provider was on one side of it or the other.

C8 asserts a provider occupies exactly one state at a time by
walking all four with the same fixture.

## 2. Direction is not a parameter of one answer

Deposit and payout are evaluated **independently** and reported
separately. A provider that takes deposits and cannot pay out is a
coherent integration — it is how most platforms start, and the
reverse is how they wind down — so neither direction may imply the
other.

The capability lists differ, and neither is a subset of the other:

```
DEPOSIT   observation  webhookAuthenticity  eventIdempotency  recovery
PAYOUT    destinationCompatibility  submission  lookup  idempotency  recovery
```

A verified **address validator** is required for PAYOUT and not for
DEPOSIT. A payout chooses an address; a deposit is credited to an
intent. Forcing symmetry there would mean demanding evidence nobody
could produce (C39).

## 3. Idempotency is a key, not a flag

The key is the entire question, and it differs by direction:

```
PAYOUT    WITHDRAWAL_OPERATION_ID   CP219: our row id, fixed from creation
DEPOSIT   PROVIDER_EVENT_IDENTITY   CP218: the (provider, external_id) pair
```

Both allowlists hold exactly one entry, and neither direction's key
is acceptable for the other (C16, C16b).

A key the **client** chooses, a timestamp, or a fresh random value
is not idempotency — it is a new operation every time, which is how
a retry becomes a second payment.

`REJECTED_IDEMPOTENCY_KEY` is exported as documentation and is
**not** a second gate. The allowlist above is exhaustive and closed,
so a guard beneath it could never fire: no string can be on both
lists, no fixture could enter the guard, and no mutation of it could
be caught. CP230 removed two branches in exactly that position. What
replaces it is C15c, which asserts the two sets never intersect — so
if somebody later adds `"TIMESTAMP"` to an allowlist, a test fails
instead of a dead guard silently not firing.

## 4. Declared recovery is not wired recovery

Two facts, kept apart:

- the **provider** declares it supports recovery
- the **platform** says a recovery worker exists and is wired to it

Both are required. And the wired path must be keyed on the same
identity the provider claims to be idempotent on, or a retry and a
lookup are asking about two different things (C16c).

The key is direction-scoped, because CP218 and CP219 key on
different things by design. A single string would make a
both-directions provider impossible to describe — a contract failing
to model reality rather than reality failing the contract.

## 5. The declaration must be frozen, all the way down

Three separate checks, because gap 4 can hide at three depths:

```
the declaration object   C17   frozen outer, frozen rails — isolates the outer check
the rails array          C18   where a chain gets pushed
each rail object         C19   where a capability gets flipped
```

C20 reproduces the original defect end to end: refuse, push, and
assert the refusal does not become an acceptance.

A declaration naming the same chain and direction **twice** is
refused rather than deduplicated (C20b). A list that names one chain
twice was edited without being read.

## 6. Credentials: metadata in, never a secret

The contract reasons about credentials and never receives one. It is
handed which provider, which network, which direction, present,
verified, testOnly — and a descriptor carrying a field *named* like
a secret is refused outright rather than read.

That refusal applies wherever a secret is put: the credential
descriptor, the declaration, and the evidence record (C21, C21a).
The check is case-insensitive (C21b), because `APIKEY` is as much a
key as `apiKey`.

A compatibility record travels — it is logged, compared, hashed and
put in a status surface. A secret in one of those is a secret in all
four.

Credential metadata is bound to the **provider, network and
direction** triple, so a credential configured for one integration
cannot silently satisfy another (C23).

## 7. Evidence is bound, not floating

```
providerIdentity   which integration this is about
direction          which half of it
result             the literal "PASSED" — not true, not "yes", not 1
checks             every check the direction requires
verifiedAt         a real ISO instant, round-tripped
verifiedBy         who
```

The identity is a sha256 over a fixed field list in a fixed order —
never `JSON.stringify`, for the CP211 reason: stringify preserves
insertion order, so a caller controlling key order would control the
identity, and two identities for one integration is the same as
none (C47, C48).

The identity binds the **direction** as well as the chain. Evidence
from another provider, from the same provider on another chain, or
from the other direction is refused (C25–C27) — which is the shape
the mistake actually takes: one rail is verified, and its evidence
is copied to the next because it "already passed".

Direction is checked *separately* from the identity even though the
identity encodes it (C27b). Evidence can carry the right identity
and a wrong `direction` field, and a mutant that deleted the
separate check survived until that fixture existed.

**No external audit evidence is fabricated.** A synthetic record
appears only inside the test suite, and it attests to nothing — no
provider was contacted, no payout submitted, no webhook received. It
exists so the acceptance branch is reachable, which is the only way
the refusals can be shown to be doing work.

## 8. It selects nothing

- no provider, exchange, processor or custodian is named (C44)
- no blockchain is named — the vocabulary is CP220's, injected (C44b)
- nothing is ranked, scored or preferred (C45)
- two differently-named candidates with identical submissions get
  identical answers (C46)

The three chain names that appear in the module are in **comments**,
describing the gap-4 defect being reproduced. That is the CP196
precedent: naming a chain in order to reject it is not choosing it.
Every scanner in this suite reads the comment-, string- and
regex-stripped source, and C1b asserts the stripper works.

## 9. It cannot enable anything

The result is a description. Nothing in the module writes an
allowlist, flips a rail constant, registers a validator or
configures a provider. CP229's ladder consumes this; it does not
obey it.

The answer is **derived, never declared**. A caller passing
`verified: true`, `compatible: true`, `ready: true`, `supportsUSDT:
true` or `state: "VERIFIED"` is ignored entirely — none of those
names is read anywhere in the executable contract (C40, C41).

The result says out loud that it selected nothing, enabled nothing,
configured nothing and evaluated no compliance (C43), so the object
cannot be mistaken for more than it is.

## 10. Test fixtures can never become production

A `TEST`-posture provider with an otherwise perfect submission stops
at `DECLARED`. The posture is not an argument, and no combination of
`validatorVerified`, `recoveryWired`, `allowTestCredential`,
credential or evidence moves it (C50).

Posture is reported **before** any capability complaint (C30). CP230
learned this the other way round and told an operator its test
fixture had a missing identity; the reason they needed was the
posture.

`allowTestCredential` relaxes exactly one rung — the
test-credential check — and does not make a test provider
production (C51). There is no bypass flag in the module (C52).

## 11. The negative capability matrix

Every capability, dropped one at a time, in both directions: nine
conditions, all refused (C53). Capabilities must be the **literal**
`true`; `"yes"`, `1` and `"true"` all fail (C53b).

C54 keeps the matrix from being vacuous: the same shape with the
capability restored reaches `VERIFIED`.

## 12. Mutation results — 40 mutants, 40 killed

Five survived the first pass. Four were test gaps and one was a
dead branch.

| Mutation | Outcome |
| --- | --- |
| evidence rung removed | killed — C7 (+8 more) |
| deposit recovery not required | killed — C10 |
| payout recovery not required | killed — C11 |
| idempotency key check removed | killed — C15b |
| **rejected key allowed** | **dead branch** → removed, C15c added |
| **declaration frozen-check dropped** | **masked by the rails check** → C17 fixture separated |
| rails-array frozen-check dropped | killed — C18 |
| rail-object frozen-check dropped | killed — C19 |
| duplicate rail deduplicated | killed — C20b |
| TEST posture treated as production | killed — C29 |
| unknown posture accepted | killed — C31 |
| credential secret check removed | killed — C21 |
| credential provider binding removed | killed — C23 |
| credential network binding removed | killed — C23 |
| credential direction binding removed | killed — C23 |
| test credential accepted | killed — C24 |
| PRESENT treated as VERIFIED | killed — C22 |
| evidence identity binding removed | killed — C25 |
| **evidence direction binding removed** | **masked by the identity** → C27b added |
| evidence FAILED accepted | killed — C9 |
| evidence result accepted as truthy | killed — C28b |
| evidence completeness removed | killed — C28 |
| evidence timestamp removed | killed — C28c |
| recovery wiring not required | killed — C24 |
| recovery key mismatch tolerated | killed — C16c |
| payout validator requirement removed | killed — C39 |
| non-canonical network accepted | killed — C33 |
| asset check weakened to truthy | killed — C34 |
| capability accepted as truthy | killed — C53b |
| `own()` weakened to prototype reads | killed — C24b |
| identity uses `JSON.stringify` | killed — C47 |
| **rail direction check removed** | **untested** → C20d added |
| **identity direction reason changed** | **untested** → C39b/C39c added |
| result no longer frozen | killed — C42 |
| **rails length check removed** | **untested** → C20c added |
| direction/network refusal collapsed | killed — C36 |
| network-present check removed | killed — C32 |
| forbidden-field check case-sensitive | killed — C21b |
| **declaration secret check removed** | **untested** → C21a added |
| evidence secret check removed | killed — C21a |

**The dead branch.** `isAcceptableIdempotencyKey` consulted a
blacklist before its allowlist. Since the allowlist is exhaustive
and closed, every blacklisted key was already refused by not being
on it — so no fixture could enter the guard and no mutation of it
could be killed. Removed, and replaced with the invariant it was
pretending to enforce.

**The instructive survivors** were both masking: a mutant deleted a
check, and a *different* check caught the same fixture. C17 passed
an object that was unfrozen at both levels, so the rails check
covered for the outer one; C27 used evidence whose identity already
differed, so the identity check covered for the direction one. Two
refusals with different reasons are not interchangeable, and a test
that cannot tell them apart is testing the wrong one — the same
lesson CP230's R6 taught.

**Two mutants targeting different call sites of the same refusal**
(`M32`/`M39`, `M35`) turned out to be the more useful pair. The
first anchor matched an *earlier* occurrence than intended and
exposed that neither of the other two sites had any assertion on the
reason they returned.

## 13. Regression

```
Suites            110 (112 files; 2 are schema inspectors, not suites)
Passing            97
Environment-blocked 13
Failing             0

Build             ENVIRONMENT_BLOCKED — 108 modules transformed, then
                  lightningcss.linux-x64-gnu.node missing (node_modules
                  was installed on Windows). Unchanged; CP231 touches
                  no client code.
npm audit         0 vulnerabilities
```

The thirteen blocked suites all connect to `DB_NAME` from `.env`,
which is `pool_platform` — the production database, which does not
exist in this sandbox and which the standing constraint forbids
creating or using. None of the thirteen references CP231. Two
(`RematchAuthorityTest`, `ProductionGateTest`) initially reported
failures and pass on a clean run: the first is sensitive to the
sandbox's PostgreSQL restarting under load, the second is the known
harness artifact that needs `NODE_ENV` unset (33/33 with it unset).

`ProviderNetworkCompatibilityTest` — **82 assertions, 0 failed.**

### The five module-inventory bindings

Adding a file to `server/payments/` fires five inventories by
design. Each was **narrowed by listing the module with its own
reason**, never relaxed, and no broad exemption was added:

| Suite | Reason recorded |
| --- | --- |
| `PaymentSecurityScannerTest` F3 | imports only `node:crypto`; reasons about credentials and never receives one |
| `PaymentConcurrencyTest` F3 | pure; no state between calls, no row, no lock |
| `ReconciliationWiringTest` H4 | reasons about whether money *could* move, never how much did |
| `WebhookSignatureTest` L5 | requires webhook authenticity, performs none |
| `WithdrawalSchemaTest` I2 | names `withdrawals.id` as a requirement on a provider, changes no column |

## 14. What CP231 does not do

- it does not select a provider, or rank or recommend one
- it does not select a chain
- it does not add a credential, key, secret or token
- it does not enable a network or populate an allowlist
- it does not make configuration live
- it does not evaluate compliance — CP222 stays independent
- it does not touch physics, gameplay, shot authority, escrow,
  settlement or CP216

## 15. What remains before a provider can carry money

CP231 supplies the compatibility contract. What it requires is still
entirely unmet:

- [ ] **A chosen provider** — declaring the asset/network/direction triple
- [ ] **A frozen capability declaration** — from that integration
- [ ] **Credentials** — present *and* independently verified
- [ ] **An idempotency key** — bound to `withdrawals.id` or the provider event pair
- [ ] **A wired recovery path** — keyed the same way, for both directions
- [ ] **Verification evidence** — genuinely produced, per direction
- [ ] **A verified address validator** — CP230, for payouts
- [ ] **A chosen network** — on the relevant allowlist
- [ ] **The rail constant** — flipped by a human who checked the rest
- [ ] **CP222 compliance** — independent, and required alongside all of it
