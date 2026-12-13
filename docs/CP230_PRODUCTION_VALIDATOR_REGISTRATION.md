# CP230 — Production Validator Registration

```
Known networks:             6
Supported networks:         0
Production validators:      0

Deposit:                    NOT_ENABLED
Withdrawal reservation:     ARCHITECTURALLY AVAILABLE
Withdrawal payout:          NOT_ENABLED

Provider:                   NOT_CONFIGURED
Credentials:                NOT_CONFIGURED
Compliance:                 NOT_CONFIGURED
```

**No blockchain network is enabled by CP230.**
**No provider is selected by CP230.**
**No deposit or payout rail is enabled by CP230.**

---

## 0. The two gaps CP230 found

Both by running the code, not by reading it.

**There was no production registration boundary.** CP228 built a
validator registry whose only writer was
`__registerValidatorForTests`. Not one production boundary —
zero. The production path had no way to climb CP229's second rung
at all.

**The test hook stamped nothing on what it registered:**

```js
__registerValidatorForTests("USDT_TRON", plain)
classifyValidator({ validator: plain, verified: true })
// -> { available: true, verifiedOk: true, blocker: null }
```

CP229's `testOnly` check only fired when the *caller* volunteered
the flag. A fixture that did not think to mark itself was
production-grade **by omission** — the wrong default for the one
decision that says whether an address is real.

A third, smaller finding: CP229's ladder never consulted the
registry at all. It judged whatever validator it was handed,
correctly, and registering one changed nothing.

## 1. Availability, verification, production eligibility

Three states, not a boolean:

| State | Meaning |
| --- | --- |
| `UNAVAILABLE` | no validator, or it fails the interface |
| `AVAILABLE` | registered, not established as trustworthy |
| `VERIFIED` | production-stamped, with bound evidence |

`AVAILABLE` exists because a registered validator nobody has
checked is a real state, and it is the one a half-finished
integration sits in for weeks.

**Production eligibility** requires seven independent facts: the
validator exists, satisfies CP228's interface, *discriminates*
rather than shape-matching, has a well-formed identity naming
exactly one canonical network, that network is the one being
registered, its posture is `PRODUCTION`, and bound evidence says
`PASSED`.

## 2. Validator identity

A sha256 over a fixed field list in a fixed order —
implementation, version, network, posture. Never
`JSON.stringify`, for the CP211 reason: stringify preserves
insertion order, so a caller controlling key order would control
the identity, and two identities for one validator is the same as
none.

Refused: aliases, unknown networks, inherited properties, empty
and oversized labels, control characters, unknown postures, and
**an array of networks** — a mutable array can be pushed to after
registration, and a validator that can grow a chain later is one
that can be pointed at a chain nobody reviewed.

**It is not an attestation system, and the module says so.** This
repository has no signing key, no external auditor and no chain
of trust. The identity is a deterministic digest: it detects a
record that changed, and proves nothing about who wrote it.
Saying that here is cheaper than letting a later reader assume
otherwise.

## 3. The production registration gate

One private writer, `writeValidatorRecord`, reached through
exactly two gates that differ in one respect — which posture they
pass:

```
__registerValidatorForTests  ->  stamps TEST
registerProductionValidator  ->  stamps PRODUCTION, having earned it
```

`registerProductionValidator` takes **no posture parameter**. It
passes `PRODUCTION` itself after the attestation contract has
approved everything, so a caller cannot supply one. A duplicate
registration is refused rather than replacing: swapping a
validator would change the address rules under a destination that
was already validated.

## 4. Verification evidence

The smallest honest model that separates the three states:

```
validatorIdentity   which validator this is about
network             which chain it was checked on
result              the literal "PASSED" — not true, not "yes", not 1
method              TEST_VECTORS | DIFFERENTIAL | SPECIFICATION_REVIEW
verifiedAt          a real ISO instant, round-tripped
verifiedBy          who
```

Evidence is **bound**, not floating. Evidence from another
validator, or from the same validator on another chain, is
refused — which is the shape the mistake actually takes: one
validator is verified, and its evidence is copied to the next
chain's registration because it "already passed".

No external audit evidence is fabricated. A synthetic record
appears only inside the test suite.

## 5. The generic-matcher probe

A validator that accepts every address of the right general
*shape* is not a network validator. Length, charset and
non-emptiness are what every chain has in common, and a validator
built only from them will accept another chain's addresses
happily.

So a candidate is asked about four shape-valid strings that are
valid on no real chain. One that says yes to all of them is
answering a question about characters, not about a network.

The probe is deliberately crude and **is not claimed to prove
correctness** — nothing here can. It catches the specific mistake
of wiring a placeholder and forgetting.

## 6. CP228 relationship

CP228 remains the sole address-validator authority. One registry,
one `VALIDATORS.set`, one `isWellFormed` implementation path, one
destination store. The registry now stores a **record** —
validator, network, posture, identity, evidence — rather than a
bare function, so posture travels with the thing it describes.

Address validation itself does not consult posture: a test
validator still answers its own network's question correctly.
Posture gates *production decisions*, not arithmetic.

## 7. CP229 relationship

The ladder is unchanged in semantics and now consults the
registry when no validator is passed explicitly:

```
nothing registered      ->  KNOWN            VALIDATOR_NOT_REGISTERED
TEST validator          ->  VALIDATOR_AVAILABLE  POSTURE_TEST_ONLY
PRODUCTION + evidence   ->  VALIDATOR_VERIFIED   NETWORK_NOT_ON_ALLOWLIST
```

A test validator reaches `VALIDATOR_AVAILABLE` and stops. It
cannot reach `VERIFIED` by any argument, because the posture is
not an argument.

## 8. Why registration is not activation

A verified validator means this platform can tell a well-formed
address for that chain from a malformed one. It does **not** mean
the chain is supported, that a provider exists, that a credential
works, or that money may move. Five of CP229's eight rungs are
still above it.

Registration therefore leaves both allowlists, both rail
constants and the compliance constant byte-identical — asserted
against a baseline taken *before* any registration, including the
global key set, and re-asserted after a thousand ladder
evaluations.

## 9. Destination relationship

Exercised through the real `WithdrawalDestinationService` against
a scratch database:

- empty production allowlist → refused on the network rung, no row
- supported network, no validator → `NO_ADDRESS_VALIDATOR`, no row
- address the validator rejects → `INVALID_ADDRESS`, no row
- supported network + validator + valid address → exactly one row

**A test-registered validator still creates a destination.** That
is the existing CP227/CP228 architecture, which permits
destination registration independently of payout activation, and
CP230 preserves it rather than silently changing commercial
behaviour. The payout rail stays disabled either way, and D6
asserts it.

Migration 021 immutability is intact: address and network both
refuse to update.

## 10. Compliance independence

CP222 is not a validator rung and is not made one. A complete
verified validator makes no account eligible; a synthetic
compliance PASS advances no rung. Neither CP230 module imports
compliance, and CP222's constants are untouched.

## 11. Mutation results — 19 mutants, 19 killed

Three required strengthening the tests first, and two were
mutations of dead code:

| Mutation | Outcome |
| --- | --- |
| TEST posture accepted as production | killed — T2/L2 |
| canonical network requirement removed | killed — R4 |
| **evidence check dropped** | **masked by a duplicate refusal** → R6 rebuilt |
| inherited evidence accepted | killed — E8/R8 |
| generic shape matcher accepted | killed — G3 |
| evidence identity binding removed | killed — E2/R6 |
| evidence network binding removed | killed — E3/R6 |
| duplicate registration accepted | killed — R3 |
| identity/network mismatch accepted | **dead branch** → removed |
| known-network re-check removed | **dead branch** → removed, R11 added |
| `canonicalNetwork` made permissive | killed — R4 |
| gate network check removed | killed — R4 |
| **registration has a side effect** | **survived** → global baseline added |
| **destination bypasses validation** | **crashed the suite** → D3 wrapped |
| unsupported network reaches INSERT | killed — D1 |
| deposit rail enabled | killed — P2 |
| payout rail enabled | killed — P2/D6 |
| test hook honours a caller posture | killed — T1/T2/T3 |
| identity array check removed | killed — V6 |
| ladder ignores registry posture | killed — L2 |

**Two dead branches, removed rather than left.** The gate
re-checked `isKnownNetwork` after `canonicalNetwork`, and
compared the built identity's network against the canonical one.
Neither could ever fire: `canonicalNetwork` returns non-null only
for known networks, and the identity is built *from* the
canonical value. No fixture could separate them, so no mutant on
them could ever be killed.

Unreachable defensive code is worse than none — it reads as
protection, provides nothing, and the next person to touch the
function will trust it. Deleting them and asserting the invariant
they rested on (`R11`: canonicalNetwork implies isKnownNetwork) is
the honest trade: if somebody later makes `canonicalNetwork`
permissive, **that** fails.

**The evidence mutant** is the instructive survivor. R6 drove five
malformed evidence records in sequence without clearing the
registry, so the first attempt succeeded under mutation and every
later one was refused as a *duplicate* — which looks exactly like
the evidence rung working. Two refusals with different reasons are
not interchangeable, and a test that cannot tell them apart is
testing the wrong one.

## 12. Current production state

```
KNOWN_NETWORKS              6
SUPPORTED_DEPOSIT_NETWORKS  []   frozen
SUPPORTED_PAYOUT_NETWORKS   []   frozen
registeredValidatorCount()  0
productionValidatorCount()  0
DEPOSIT_RAIL_IMPLEMENTED    false
WITHDRAWAL_SEND_IMPLEMENTED false
COMPLIANCE_POLICY_CONFIGURED false

→ every known network stops at KNOWN
→ blocked on VALIDATOR_NOT_REGISTERED
```

## 13. What remains before a real network can be enabled

CP230 supplies rungs two and three. The rest are unchanged:

- [ ] **A chosen network** — on the relevant allowlist
- [ ] **A real validator for it** — through `registerProductionValidator`
- [ ] **Verification evidence** — genuinely produced, by one of the named methods
- [ ] **A provider** — declaring the asset/network pair
- [ ] **Credentials** — present *and* verified
- [ ] **Capabilities** — observation for deposit; submission, lookup, idempotency, recovery for payout
- [ ] **A webhook secret** — for deposit authenticity
- [ ] **The rail constant** — flipped by a human who checked the rest
- [ ] **CP222 compliance** — independent, and required alongside all of it
