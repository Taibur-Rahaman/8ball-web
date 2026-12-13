# CP227 — Money Rail Readiness

```
Deposit rail:        NOT_ENABLED
Deposit network:     NOT_CONFIGURED
Deposit provider:    NOT_CONFIGURED
Deposit authenticity: NOT_CONFIGURED

Withdrawal reserve:  ARCHITECTURALLY AVAILABLE
Withdrawal payout:   NOT_ENABLED

Payout provider:     NOT_CONFIGURED
Payout network:      NOT_CONFIGURED

Destination:         NOT_CONFIGURED
Recovery:            NOT_ENABLED

Compliance:          NOT_CONFIGURED  (CP222, independent)
```

No provider selected, no credential, no private key, no RPC
endpoint, no network enabled, nothing contacted. CP227 built no
integration. It read the gates that already existed, put the
answer in one place, and proved the answer cannot be faked.

---

## 0. What CP227 found

Nothing broken. Every gate the brief asked about was already
present and already fail-closed:

| Gate | Value | Where |
| --- | --- | --- |
| `DEPOSIT_RAIL_IMPLEMENTED` | `false` | `config/deposits.js` |
| `WITHDRAWAL_SEND_IMPLEMENTED` | `false` | `config/payments.js` |
| `SUPPORTED_DEPOSIT_NETWORKS` | `[]` frozen | `config/deposits.js` |
| `SUPPORTED_PAYOUT_NETWORKS` | `[]` frozen | `PayoutProviderContract.js` |
| `resolveProvider()` | `NullPayoutProvider` | `payoutProvider.js` |
| `webhookSecret()` | `null` | `config/payments.js` |
| `registeredValidatorCount()` | `0` | `NetworkRegistry.js` |
| `COMPLIANCE_POLICY_CONFIGURED` | `false` | `ComplianceModel.js` |

What was missing was not a gate. It was the ability to answer
"which of the eight things is missing" without reading eight
files — and an answer you have to assemble by hand is one people
stop assembling.

**The brief's file paths were wrong.** It named
`server/services/PaymentCreditProcessor.js` and seven siblings;
the payment layer lives in `server/payments/`, and
`WithdrawalSettlementService.js` in `server/wallet/`. Verified
against the tree rather than the brief.

## 1. Eight dimensions, not one boolean

`moneyEnabled = true` would be the wrong shape. A deposit rail
with no payout provider, a payout provider with no approved
network, and an approved network with no address validator are
three different outages with three different owners.

```
DEPOSIT_RAIL        DEPOSIT_PROVIDER      DEPOSIT_NETWORK
WITHDRAWAL_RAIL     WITHDRAWAL_PROVIDER   WITHDRAWAL_NETWORK
PAYOUT_EXECUTION    DESTINATION_VALIDATION
```

States: `NOT_CONFIGURED`, `CONFIGURED`, `VERIFIED`, `ENABLED`,
`BLOCKED`.

**`CONFIGURED` does not imply `ENABLED`.** A provider can be
named, credentialed and complete and still be `VERIFIED` rather
than `ENABLED`, because the reviewed source constant that
authorises sending is separate. Two edits, both reviewed, is the
design.

**`BLOCKED` is not `NOT_CONFIGURED`.** "Somebody set this up
wrongly" and "nobody has set this up" call for different
responses, and reporting the first as the second hides a mistake
behind an absence. An allowlist containing `"TRON"` is
misconfiguration, not permission.

## 2. Deposit posture

`NOT_ENABLED`, blocked on four independent facts:
`RAIL_NOT_IMPLEMENTED`, `PROVIDER_NOT_CONFIGURED`,
`AUTHENTICITY_NOT_CONFIGURED`, `NETWORK_NOT_CONFIGURED`.

The CP217/218 chain is unchanged — intent gate, server-minted
reference, webhook authenticity, durable event, intent
resolution, exact amount/currency/network match, credit, ledger.
CP227 added no step and removed none.

**Authenticity comes from the ingress boundary, never a claim.**
The readiness contract has no `signatureVerified` input at all,
and passing one changes nothing — asserted both structurally and
behaviourally (M15). It reports *whether* a secret exists, read
through `config/payments.js`, and never touches the secret
itself (M7c).

## 3. Withdrawal posture

**Reservation is `ENABLED`; payout is not — and that is correct
rather than an inconsistency.** CP179 established that a user may
reserve a withdrawal, moving their own funds available → locked,
which they can cancel and get back in full. Nothing in this
repository can send those funds anywhere.

Gating reservation on the payout rail would break cancellation
and strand balances. They are different operations with different
risk, and P6 pins the distinction.

Payout requires all of: rail authorised, provider configured,
credentialed, submit-capable, lookup-capable, idempotent,
approved network, destination validation. M24c removes each one
alone; M24d proves the synthetic rail *does* enable with all of
them, so the refusals are not vacuous.

## 4. Network posture

CP220's `NetworkRegistry` is consumed, not duplicated. No second
registry, no second address validator — one validator that is
wrong is a bug; two that disagree is a payout to an address
nobody checked.

**`KNOWN` is not `SUPPORTED`.** Six networks are known:
`USDT_TRON`, `USDT_ETHEREUM`, `USDT_BSC`, `USDT_POLYGON`,
`USDT_SOLANA`, `USDT_ARBITRUM`. **None is supported.**

**Empty means nobody, not everybody.** The single most dangerous
misreading available here — it would turn the safest posture into
the most dangerous one in one line.

Aliases are refused: `TRON`, `TRC20`, `Ethereum`, `ETH`, `BSC`,
`BEP20`, `MATIC`, `SOL`, `ARB`, bare `USDT`, `USDT-TRON`,
`USDT.TRON`. Only the canonical identifier is accepted, in any
case. An alias in an allowlist yields `BLOCKED`.

## 5. Provider posture

`implementsContract() === true` is **not** readiness. Seven
independent facts are required: configured, implemented, not a
test double, submit-capable, lookup-capable, idempotent,
credentialed — and then separately authorised.

`NullPayoutProvider` is `NOT_CONFIGURED` and **throws** on every
operation with `PAYOUT_PROVIDER_NOT_IMPLEMENTED`. Throwing is the
better design and is pinned as such: a returned refusal can be
ignored by a caller that forgets to check, and the call site that
forgets is the one that thinks it just sent money.

**A test double never satisfies production readiness.** Eleven
markers, case-insensitive, substring — `mock`, `fake`, `stub`,
`test`, `double`, `recording`, `null`, `none`, `sandbox`,
`dummy`, `example`. An **unnamed** provider is treated as a
double: one that will not say what it is has not been configured.

The name check is not a security boundary and is not claimed to
be. A renamed double still cannot send, because the reviewed
constant gates it. What the name catches is the *accident* — a
recording provider left wired while somebody was debugging.

`implemented` is checked **before** the name, so
`NullPayoutProvider` (named `"NONE"`) reports the honest
`NOT_CONFIGURED` rather than `BLOCKED`. Getting the common case
wrong is how a status surface stops being read.

## 6. Destination posture

CP220's rules consumed. Requires an approved network *and* a
registered validator for it — an approved network with no
validator would accept any string as an address.

Immutability is enforced by **migration 021's trigger**, bound to
`BEFORE UPDATE ON withdrawal_destinations`, `FOR EACH ROW`,
calling `refuse_destination_mutation()` which raises. A withdrawal
is not redirectable by mutating an existing row.

## 7. Recovery posture

CP221 unchanged: lookup-only, 12-attempt ceiling, `SKIP LOCKED`,
`operationId = withdrawal.id`, `UNKNOWN → REVIEW_REQUIRED`.

**Recovery readiness follows LOOKUP, never SEND** — a provider
that can look up but is not authorised to send still makes
recovery available, because recovery only ever reads. `M14`
asserts the worker contains no `.submit(` call at all, with a
control proving the scan would catch one.

## 8. Relationship with CP222

**Independent, in both directions, and tested in both.**

- A synthetic compliance record with every check `PASS` does not
  move any rail one state (M16).
- A fully configured synthetic rail does not make compliance
  eligible — the policy is still unconfigured and still refuses
  (M17).

The readiness contract **does not import compliance** and says so
in its own output (`complianceEvaluatedHere: false`), so a reader
cannot mistake it for a compliance answer.

## 9. Production gates

Called with no arguments — reading the real constants — every
rail refuses and `isAnyMoneyMovementEnabled()` is `false`.

**Readiness reports; it does not enforce.** No money module
imports it, which M30b pins. The existing gates already refuse,
and routing them through a new module would add a way to get the
refusal wrong. That is deliberate: CP227's contract is
observational, and a readiness check that can also move money is
one that can be wrong expensively.

## 10. Operator status

Exactly 13 bounded fields — states and counts only. No
credential, address, secret, provider response, user id or
amount. Every value is an upper-case state string or a
non-negative integer. The key set is **pinned by name**, so
adding a field fails the test whatever it holds.

## 11. Credential posture

`credentialPresent` is passed **in**, never read here. A module
that reads a credential is a module that can log one. The
contract is told whether one exists and never what it is.

## 12. Mutation results — 16 mutants, 16 killed

Three required strengthening the tests first:

| Mutation | Outcome |
| --- | --- |
| empty allowlist read as no restriction | killed — P5/M1/M2/M8 |
| unimplemented provider accepted | killed — P5/M3 |
| test-double check removed | killed — M4/I7 |
| missing credential accepted | killed — M5/M6/I3 |
| authenticity assumed | killed — M7/M15 |
| **payout network requirement dropped** | **survived** → M9b added |
| address validator requirement dropped | killed — M10/I4 |
| contract alone becomes ENABLED | killed — M19/M20 |
| recovery gains `submit()` | killed — M14 |
| compliance assumed configured | killed — M17/I6 |
| caller-supplied rail states honoured | killed — M24 |
| alias accepted in an allowlist | killed — M22b |
| **immutability trigger removed** | **survived** → M23 tightened |
| **readiness mutates shared state** | **survived** → M26c rebuilt |

**The payout-network mutant** is the instructive one. Deleting the
network requirement passed every assertion, including M9 — because
with an *empty* allowlist the destination check also refuses, so
the rail stayed blocked through a different clause and the missing
check was invisible. Two conditions that always fail together are
one condition as far as a test can tell. The case that separates
them is a **non-empty but invalid** allowlist: destination
validation is satisfied, and only the network clause can refuse.

**The trigger mutant** exposed a SQL-shaped instance of the
repository's recurring lexical trap: the assertion asked whether
the words `TRIGGER` and `UPDATE` appeared anywhere in the file, and
removing the `CREATE TRIGGER` statement still passed because the
word survives in the function name, the comments and the `DROP`
above it. Now four facts together — trigger created, bound to
`UPDATE` on that table, `FOR EACH ROW`, function raises.

**The side-effect mutant** survived twice. First because M26c only
watched two specific values; then, after being rebuilt to watch the
global key set, because the baseline was captured *inside* the
assertion — by which point thirty earlier checks had already run
the mutated code and the key already existed. A baseline has to be
older than the thing it is a baseline for.

## 13. Five inventory bindings fired, and were narrowed

Adding one file to `server/payments/` failed five separate
module-inventory pins: `PaymentSecurityScannerTest` F3,
`PaymentConcurrencyTest` F3, `ReconciliationWiringTest` H4,
`WebhookSignatureTest` L5, `WithdrawalSchemaTest` I2.

That is five suites working exactly as designed. Each was
narrowed by **listing the module with the reason it belongs** —
observational, no balance, no row, no pool, no SQL, no outbound
call, not imported by any money path — never by relaxing the
check to a count or a prefix. The pin still bites: a stray file
in that directory still fails F3.

## 14. Current production state

```
DEPOSIT_RAIL_IMPLEMENTED    = false
WITHDRAWAL_SEND_IMPLEMENTED = false
SUPPORTED_DEPOSIT_NETWORKS  = []      (frozen)
SUPPORTED_PAYOUT_NETWORKS   = []      (frozen)
resolveProvider()           → NullPayoutProvider
webhookSecret()             → null
registeredValidatorCount()  → 0
COMPLIANCE_POLICY_CONFIGURED = false

→ deposit            NOT_CONFIGURED
→ withdrawalPayout   NOT_CONFIGURED
→ recovery           NOT_CONFIGURED
→ any money movement FALSE
```

## 15. Remaining external dependencies

None satisfied, none claimed:

- [ ] **A payment/deposit provider** — selected, contracted, integrated
- [ ] **A payout provider** — with custody arrangements
- [ ] **A supported USDT network** — chosen and approved
- [ ] **Provider credentials** — and somewhere safe to keep them
- [ ] **An address validator** — for whichever network is chosen
- [ ] **KYC/AML/sanctions infrastructure** — CP222's dependency
- [ ] **Licensing** — none held
- [ ] **Permitted jurisdictions and geofencing** — none determined
- [ ] **Operational approval** — by someone entitled to give it

Until every one of these is resolved by people qualified to
resolve it, this product does not move real money, and the
posture above is what it truthfully reports.
