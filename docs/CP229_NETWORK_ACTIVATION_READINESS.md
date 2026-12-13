# CP229 — Network Activation Readiness

```
Known networks:             6
Supported networks:         0
Production validators:      0

Deposit:                    NOT_ENABLED
Withdrawal reservation:     ARCHITECTURALLY AVAILABLE
Withdrawal payout:          NOT_ENABLED

Provider:                   NOT_CONFIGURED
Credentials:                NOT_CONFIGURED
```

No network was activated, no provider selected, no credential
added, no RPC contacted. CP229 built the activation contract, not
the integration. Every known network stops on the first rung.

---

## 1. The activation state machine

Eight rungs, in a fixed order, each reachable only from the one
below:

```
KNOWN                  the registry can name this chain
  ↓
VALIDATOR_AVAILABLE    a validator is registered for it
  ↓
VALIDATOR_VERIFIED     it satisfies the interface and is not a stub
  ↓
NETWORK_CONFIGURED     it is on the allowlist for this rail
  ↓
PROVIDER_SUPPORTED     a provider handles USDT on THIS chain
  ↓
PROVIDER_CONFIGURED    with a credential present
  ↓
PROVIDER_VERIFIED      and the credential checked out
  ↓
PRODUCTION_ENABLED     and the reviewed rail constant is true
```

`networkEnabled = true` is the shape that produces a half-enabled
rail. A validator without a provider, a provider without the
selected chain, and a provider with the chain but no credential
are three different half-finished integrations, and each looks
like progress from the inside. Naming the rungs makes "we are
nearly there" a checkable claim rather than a feeling.

The order is data (`ACTIVATION_STATE`, `activationRank`), so it is
testable rather than implied. **N20b** asserts that removing any
one prerequisite stops the ladder at the rung *below* it — never
above.

## 2–3. Known and supported networks

Six known: `USDT_TRON`, `USDT_ETHEREUM`, `USDT_BSC`,
`USDT_POLYGON`, `USDT_SOLANA`, `USDT_ARBITRUM`. **Zero
supported**, both allowlists frozen empty.

Aliases are refused below the first rung: `TRON`, `TRC20`,
`Ethereum`, `ERC20`, `BSC`, `BEP20`, `MATIC`, `SOL`, `ARB`, bare
`USDT`, `USDT-TRON`. The canonical identifier in a different
**case** is accepted — that is the same name written differently,
not a guess about which chain somebody meant.

**Empty means nobody.** An empty allowlist blocks; it is never
read as "no restriction". Duplicates are **refused rather than
deduplicated**: a list naming one chain twice was edited without
being read, and quietly fixing it hides that.

`TOKEN_STANDARD` maps each known chain to the standard USDT uses
on it. It is descriptive — a configuration is checked *against*
it — and a configuration naming `USDT_TRON` with `ERC20` is
refused as written from memory.

## 4. Validator prerequisite

CP228's registry, consumed. A validator must exist, satisfy every
interface method as an **own** property, and be verified. A
validator flagged `testOnly`, or named like a double, is refused
outright — the second lock behind CP228's test-only registration
hook, which still has exactly one writer.

`VALIDATOR_AVAILABLE` and `VALIDATOR_VERIFIED` are separate rungs
because a registered validator nobody has checked is a real state,
and it is the state a half-finished integration sits in.

## 5. Provider prerequisite

**Supporting USDT is not supporting USDT here.** A provider
declares `supportedRails` as asset/network pairs, and the check is
the pair. A provider handling USDT on another chain is refused
with `PROVIDER_NETWORK_UNSUPPORTED`; one handling this chain with
a different asset gets `PROVIDER_ASSET_UNSUPPORTED`. A provider
declaring no rails supports nothing.

Capabilities are checked **by direction**, because deposit and
payout are genuinely different integrations:

```
DEPOSIT   verify, normalise, capability
PAYOUT    submit, lookup, status + idempotency + recovery
```

Recovery is required for payout and **not** for deposit. CP221's
worker is lookup-only: a payout rail that can send but cannot
answer "did that go through" is one that strands payments.

A mock provider is refused however complete it is.

## 6. Credential prerequisite

Three states, not two:

```
NOT_CONFIGURED   nothing is set
CONFIGURED       a credential is present
VERIFIED         it was used once and worked
```

**Present is not valid.** A credential in an environment variable
is a string somebody pasted; whether the provider accepts it is a
different fact. A deployment that conflates them discovers the
difference during its first real payout.

The contract is told *whether* a credential exists and **never
what it is** — `classifyCredential` takes two booleans. A function
that accepts a credential is one that can put it in a stack trace.

No credential-shaped literal appears in the contract or its test.
The synthetic credential is `credentialPresent: true`.

## 7–8. Deposit and payout activation

Both climb the same eight rungs independently, each reading its
own allowlist and its own reviewed rail constant.

Deposit additionally requires **webhook authenticity** — CP217/218's
ordering. An observation nobody can authenticate is a claim, and a
rail that credits on a claim is one anybody can print money on. A
blank or whitespace secret is not a secret.

**Reservation is untouched.** CP179 established that a user may
reserve a withdrawal — their own funds available → locked, fully
cancellable — while nothing can send those funds anywhere. Gating
reservation on the payout rail would break cancellation and strand
balances. N21 pins that, and a mutation coupling them dies.

## 9. Recovery

Consumed from CP221, unchanged: lookup-only, twelve-attempt
ceiling, `SKIP LOCKED`, `operationId = withdrawal.id`. CP229 adds
it as a payout prerequisite and nothing else.

## 10. Compliance relationship

**CP222 is not a rung.** It is reported as a blocker rather than
part of the ladder, because it is not a fact about the network at
all. A perfectly activated chain with no approved compliance
policy must not move money, and a compliant account with no chain
must not either.

Both directions are tested: a synthetic compliance PASS does not
activate an incomplete rail (N17), and a complete synthetic rail
is still blocked when compliance is unconfigured (N18). The
contract does not import compliance and says so in its own output.

## 11. Configuration safety

Refused: unknown network, alias, empty, duplicate, malformed,
unsupported, missing validator, missing provider, missing
credential, missing webhook secret, missing payout capability.

No default network is silently selected. A chain not on the list
is refused even when another one is.

The registry and the allowlist must **agree** — two answers about
whether a chain is supported is the asymmetry CP219 found between
the two rails.

## 12. Transactionality

The contract cannot represent a half-enabled state, because
`enabled` is the *last* rung rather than a field:

```
validator enabled, provider disabled  →  NETWORK_CONFIGURED, not enabled
provider enabled, network disabled    →  VALIDATOR_VERIFIED, not enabled
deposit enabled, payout disabled      →  both stated, independently
```

`DEPOSIT_ENABLED` with `PAYOUT_DISABLED` is representable without
ambiguity — N19 drives it, and N19b drives the reverse.

## 13. No automatic activation

Importing the contract enables nothing. It performs no
`process.env` write, no allowlist mutation and no validator
registration — asserted structurally *and* behaviourally: a
thousand evaluations leave the allowlists, the registry and the
environment byte-identical. Dynamic import is equally inert.

## 14. Synthetic testing

Every validator, provider and configuration in the suite is a
literal in the test file. The acceptance path is reached by
passing evidence as **arguments**, never by writing configuration.
`P-AFTER` re-asserts, after every injection has run, that both
allowlists are still empty, the registry still holds zero
validators, and every known network is still stopped at `KNOWN`.

## 15. Mutation results — 20 mutants, 20 killed

One required strengthening the tests first:

| Mutation | Outcome |
| --- | --- |
| KNOWN jumps to PRODUCTION_ENABLED | killed — P2/P3/N14 |
| missing validator accepted | killed — P2/N3/N4 |
| test-only validator accepted | killed — N4 |
| unverified validator accepted | killed — N5/N20b |
| provider network pairing ignored | killed — N7 |
| missing credential accepted | killed — N8/N20b |
| webhook secret not required | killed — N9/N9b/N19b |
| capability loop removed | killed — N10/N11/N12/N13c |
| recovery requirement dropped | killed — N13/N13b/N19 |
| empty allowlist read as all networks | killed — N14 |
| **alias accepted** | **survived** → N2 rewritten |
| caller-supplied `enabled` honoured | killed — N15/N16 |
| compliance prerequisite dropped | killed — N18/I5 |
| import writes configuration | killed — N22d |
| default network selected | killed — P1/N24c/N22 |
| duplicate network deduplicated | killed — N23 |
| reservation gated on payout | killed — N21/N21b |

**The alias mutant** is the instructive one. N2 inherited
`configuration` from the full fixture, which names the canonical
chain — so an alias was refused by the *configuration-mismatch*
check rather than by the canonical rung, and removing the
canonical check entirely survived. Two conditions that always fire
together are one condition as far as a test can tell. N2 now runs
with `configuration: null`, so the canonical rung is the only
thing that can refuse, with a control proving the canonical name
still activates once the configuration is removed.

### Four test defects found and fixed

Written down because each was a test asserting something false:

- **N16b claimed inherited input could not climb a rung.** That is
  wrong about JavaScript — parameter destructuring uses `[[Get]]`,
  so a prototype's properties *do* reach a default-valued
  parameter. A test that lies in the repository's favour is worse
  than no test. It now pins what actually matters: nested
  *evidence* is read through `own()`.
- **N23b pinned an unreachable branch.** `canonicalNetwork` already
  refuses anything outside the vocabulary, so
  `validateAllowlist`'s `NETWORK_NOT_KNOWN` path cannot be reached
  through it. The branch is kept as defence-in-depth and is no
  longer asserted as reachable.
- **N22d's scan matched the contract's own `blockers.push(...)`** —
  building a return value, not writing configuration.
- **N26 matched its own literals.** The twenty-fourth time a
  scanner in this repository has found its own source; the
  patterns are now assembled from fragments.

## Five inventory bindings, narrowed

Adding one file to `server/payments/` fired the same five
module-inventory pins CP227 hit. Each was narrowed by listing the
module **with the reason it belongs** — pure, no pool, no SQL, no
outbound call, no configuration write — never by relaxing the
check.

Two scanners additionally flagged `TOKEN_STANDARD` for naming
`TRC20`, `ERC20`, `BEP20`. CP220 had already established the
principle and the mechanism: a **vocabulary declaration** is
exempt because naming a chain so it can be refused is not
selecting it, and the exemption rests on the allowlists being
empty. The token-standard table is the same kind of declaration
and was exempted the same way, in the same narrow shape. Both
scanners' controls still pass — a real rail declaration anywhere
else in the file still fails.

## Production posture

```
KNOWN_NETWORKS              6
SUPPORTED_DEPOSIT_NETWORKS  []      frozen
SUPPORTED_PAYOUT_NETWORKS   []      frozen
registeredValidatorCount()  0
DEPOSIT_RAIL_IMPLEMENTED    false
WITHDRAWAL_SEND_IMPLEMENTED false
COMPLIANCE_POLICY_CONFIGURED false

→ every known network stops at KNOWN
→ blocked on VALIDATOR_NOT_REGISTERED
→ nothing enabled, in either direction, on any chain
```

## What a real activation will require

In its own reviewed checkpoint, all eight rungs plus compliance:

- [ ] **A chosen network** — added to the relevant allowlist
- [ ] **Its validator** — registered through a reviewed production path
- [ ] **Validator verification** — somebody checked it works
- [ ] **A provider** — declaring the asset/network pair
- [ ] **Credentials** — present *and* verified
- [ ] **Capabilities** — observation for deposit; submission, lookup, idempotency and recovery for payout
- [ ] **A webhook secret** — for deposit authenticity
- [ ] **The rail constant** — flipped by a human who checked the rest
- [ ] **CP222 compliance** — independent, and required alongside all of it

Until then this repository can state precisely what activating a
chain would take, and cannot activate one.
