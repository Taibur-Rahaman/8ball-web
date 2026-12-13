# CP253 — Deposit Rail Activation Readiness Audit

**Status: PASS — DEPOSIT ACTIVATION AUDIT COMPLETE**
**Date: 2026-09-23**
**Predecessor: CP252 — PASS — DEPOSIT EXECUTION GATE WIRED**

```
DEPOSIT_RAIL_STATUS = NOT_ENABLED
```

Read-only audit. No provider, no credential, no RPC, no network
activation, no approval, no real deposit, no money movement.
Physics byte-identical.

---

## 1. The finding that matters most

**A compliance refusal is terminal, and it should not be.**

The credit processor has ten refusal paths. Every one returns
`OUTCOME.REJECT`, which the sweep writes as `status = 'REJECTED'`
— a terminal state, never selected again.

For nine of them that is correct. An unsigned event, an
unfinalised one, a wrong network, an unknown reference, an
amount mismatch — these are **permanent properties of the
stored row**. Retrying cannot change them, so terminality is
the right answer.

CP252's compliance refusal is categorically different. It is a
statement about an **instant**, not about the row. The evidence
that was missing may exist tomorrow. So a deposit refused during
a compliance outage is dead permanently — money received,
nothing consumed, no path back.

CP252 asserted that a compliance refusal credits nothing and
consumes nothing. Both are true. Both are about what did *not*
happen, and neither asks what happens next. That gap is the
whole reason an audit checkpoint exists after an integration
one.

Measured, not reasoned about:

```
productionSweep()   → REJECTED, COMPLIANCE_NOT_PERMITTED, nothing consumed
permittedSweep()    → still not credited: the sweep cannot see it any more
```

Recorded as `COMPLIANCE_REFUSAL_IS_TERMINAL`, classified
**CODE_COMPLETE**, and **not fixed here** — CP253 is read-only.
The matrix carries it too: recovery is `PARTIAL` and blocking,
not `IMPLEMENTED`.

---

## 2. What a deposit actually is here

The census against the real migrated schema, not against
migration text:

| Concept | Exists | Where | Status |
|---|---|---|---|
| deposit intent | yes | `deposit_intents` | IMPLEMENTED |
| provider event | yes | `payment_events.provider_event_id` | IMPLEMENTED |
| **blockchain transaction** | **no** | — | **ABSENT** |
| **transaction hash** | **no** | aliased from `external_id` | **VALIDATED_IN_FLIGHT_NOT_PERSISTED** |
| payment order | no | — | ABSENT |
| external provider ID | yes | falls back to `external_id` | IMPLEMENTED |
| asset | yes | single string `USDT` | IMPLEMENTED_SINGLE_ASSET |
| network | yes | six canonical names | IMPLEMENTED_NONE_SUPPORTED |
| **token contract** | **no** | standard named, address not | **ABSENT** |
| **destination wallet** | **no** | — | **ABSENT** |
| **confirmation count** | **no** | named, never read or stored | **ABSENT** |
| settlement / finality | yes | one boolean | PROVIDER_ASSERTED_BOOLEAN_ONLY |

The transaction hash is the sharpest entry. The observation
contract **requires** `externalTransactionId` — exercised, not
inferred: omit it and you get
`MISSING_EXTERNAL_TRANSACTION_ID`. No column holds a hash, so
`observationFromEvent` supplies it by **aliasing `external_id`**.
The field is present in the type and absent in the world, which
is worse than missing because it looks present.

`confirmations` is named in `EXTERNAL_FIELDS` and read by
nothing, validated by nothing, stored nowhere.

The asymmetry is the evidence this is a gap rather than a house
style: `withdrawals` has both `provider_tx_id` and
`destination_id`. The sending side models what the receiving
side does not.

---

## 3. The architectural constraint nobody has written down

**Attribution is by shared secret, not by address.**

A user creates an intent, receives 32 random bytes, and the
provider is expected to echo that reference back. Only the
SHA-256 hash is stored; resolution happens under a row lock, by
hash.

This is sound for a **provider-mediated** rail. It cannot work
for a raw on-chain transfer, because a bare USDT transfer
carries no field in which a platform-generated reference could
travel. No deposit address, memo or tag exists anywhere —
verified against the schema and against every production file;
the single textual match in the repository is
`depositAddressCreated: false`, a denial.

So the model **constrains which providers are viable at all**:
one that assigns and echoes a reference, or one that assigns
per-user deposit addresses — which needs an address model that
does not exist. Recorded as
`DEPOSIT_DESTINATION_OWNERSHIP_OR_MAPPING_ABSENT`, with
CP248's payout-side ownership contract explicitly **not** a
substitute (proving a user controls a withdrawal destination
says nothing about who sent an inbound transfer).

---

## 4. Confirmation and finality

```
CONFIRMATION_POLICY_ABSENT
```

`seen` and `confirmed` are not modelled. `final` is one
provider-asserted boolean. Reorganisation is not modelled at
all, and nothing in production can un-credit a deposit —
scanned for, zero matches.

Per-network finality is **not implemented**, recorded once
rather than as a six-row table: restating the canonical network
names in executable payment-layer source tripped CP205's
provider scanner, and it was right to fire. The enumeration
lives in the test instead.

`reorgExposure: UNMITIGATED_PROVIDER_TRUST`, named rather than
discovered late.

---

## 5. Identity, and what actually prevents a double credit

Three layers, one backstop:

| Layer | Prevents | Backstop |
|---|---|---|
| `FOR UPDATE SKIP LOCKED` claim | concurrent processing | no |
| intent guarded on `ACTIVE` | a second credit per intent | no |
| **`UNIQUE (provider, external_id)` on the ledger** | **a second durable credit, unconditionally** | **yes** |

Locks serialise; they do not prevent. The unique index is what
makes a second credit impossible — and both its columns are
write-once, which is the property the brief asks about. A
mutable field as the sole duplicate key would be the failure;
it is not one.

Exercised on real PostgreSQL: the same event twice credits once;
the same identity with a **changed amount** does not re-credit;
three concurrent sweeps credit exactly once; and the database
itself refuses a duplicate identity regardless of amount.

---

## 6. Reconciliation: six legs work, four cannot

The internal triangle — event, ledger, intent — is fully
reconciled, and a ledger row with no event really is detected
and classified CRITICAL (exercised, not read).

Every leg requiring a **provider or chain** answer is
undetectable:

| Leg | Blocked by |
|---|---|
| provider says received, event missing | `NO_PROVIDER_LEDGER_TO_COMPARE` |
| chain says received, event missing | `NO_CHAIN_ACCESS_AND_NO_STORED_TX_HASH` |
| asset mismatch against the chain | `NO_TOKEN_CONTRACT_MODELLED` |
| destination mismatch | `NO_DESTINATION_MODELLED` |

This is the difference between "reconciliation exists" and
"reconciliation would catch a real incident". A readiness review
recording only the former is the kind that gets believed.

---

## 7. Compliance replaces nothing

Verified at the real durable boundary, each refusal attributed
to **its own control** while compliance was genuinely passing:

| Case | Refused by |
|---|---|
| unsigned | `OBSERVATION_REJECTED:*` |
| unfinalised | `OBSERVATION_REJECTED:*` |
| wrong network | `OBSERVATION_REJECTED:*` |
| unknown reference | `UNKNOWN_REFERENCE` |
| amount mismatch | `AMOUNT_MISMATCH` |
| no compliance evidence | `COMPLIANCE_NOT_PERMITTED` |

And the positive control: a genuine CP250 PASS **does** credit,
so none of the above is passing for the boring reason.

---

## 8. The activation ladder

All six canonical networks sit at **rung 1 of 8**:

```
KNOWN → VALIDATOR_AVAILABLE → VALIDATOR_VERIFIED → NETWORK_CONFIGURED
  → PROVIDER_SUPPORTED → PROVIDER_CONFIGURED → PROVIDER_VERIFIED
  → PRODUCTION_ENABLED
```

Every one blocked on `VALIDATOR_NOT_REGISTERED` — asserted
against the **literal string**, not the constant, because a
mutant renaming the blocker to `"OK"` renamed the assertion
with it and survived until the test said the string out loud.

Nothing is marked verified merely because code exists.

---

## 9. Blockers, classified

"Not ready" is not actionable. Writing more code cannot satisfy
an external dependency, and a plan that mixes them is wrong by
the length of a commercial negotiation.

**CODE_COMPLETE (6)** — `NO_DEPOSIT_ADAPTER`,
`NO_TRANSACTION_HASH_COLUMN`, `NO_CONFIRMATION_MODEL`,
`NO_DESTINATION_MAPPING`, `COMPLIANCE_REFUSAL_IS_TERMINAL`,
`NO_PROVIDER_SIDE_RECONCILIATION`

**EXTERNAL_DEPENDENCY (4)** — `NO_DEPOSIT_PROVIDER`,
`NO_REGISTERED_VALIDATOR`, `NO_COMPLIANCE_VENDOR`,
`NO_TRANSACTION_MONITORING_ENGINE`

**POLICY_COMPLIANCE (3)** — `NO_JURISDICTION_DETERMINATION`,
`NO_LICENSING_EVIDENCE`, `NO_DEPOSIT_FEE_POLICY`

**PRODUCTION_CONFIGURATION (4)** —
`WEBHOOK_SECRET_NOT_CONFIGURED`, `NO_SUPPORTED_NETWORK`,
`NO_PRODUCTION_APPROVAL`, `NO_PROVIDER_CREDENTIALS`

**OPERATIONAL (2)** — `NO_PROVIDER_OUTAGE_MONITORING`,
`NO_DEPOSIT_EVENT_ALERTING`

---

## 10. Readiness matrix

| Row | Status | Blocking |
|---|---|---|
| event identity | IMPLEMENTED | no |
| idempotency | IMPLEMENTED | no |
| amount | IMPLEMENTED | no |
| asset | PARTIAL | no |
| network | NOT_CONFIGURED | **yes** |
| destination mapping | PARTIAL | **yes** |
| confirmation | ABSENT | **yes** |
| **compliance** | **IMPLEMENTED** | **yes** |
| monitoring | NOT_CONFIGURED | **yes** |
| provider | ABSENT | **yes** |
| credentials | NOT_CONFIGURED | **yes** |
| production approval | NOT_CONFIGURED | **yes** |
| reconciliation | PARTIAL | **yes** |
| recovery | PARTIAL | **yes** |
| observability | PARTIAL | no |

Status and blocking are separate columns on purpose.
**Compliance is finished and still blocking** — fully built, and
it refuses every deposit until a vendor exists. A matrix that
collapsed those into one number would lie by arithmetic.

`provider` is `ABSENT`, not `IMPLEMENTED`, despite a fully
specified `DEPOSIT_ADAPTER_INTERFACE`. Marking a contract as an
implementation is how a matrix ends up measuring documents.

---

## 11. Fees, amounts, secrets

`DEPOSIT_FEE_POLICY_NOT_CONFIGURED`. No percentage invented.
The consequence is the useful part: credit requires an **exact**
amount match, so a fee deducted in transit produces
`AMOUNT_MISMATCH` and the deposit is refused rather than
silently short-credited. Measured: one unit short refuses. That
is the safe direction, and it is a constraint on provider
selection rather than a gap to fill.

Amounts pass through one validator, via `BigInt`. Decimal
strings, floats, and anything past `MAX_SAFE_INTEGER` are
refused rather than rounded, truncated or wrapped — and
legitimate integers are accepted, so the checks are not passing
by refusing everything.

Secrets are named by **type only**, never value. The one the
code knows about is `PAYMENT_WEBHOOK_SECRET`, unset. No
provider credential is read anywhere in production.

---

## 12. Mutation campaign — 78 mutants, 78 killed

Zero survivors, zero crashes, zero invalid.

The families: the audit lying about its own baseline, census,
identity model, confirmation policy, destination model, fees,
reconciliation legs, blocker classification, matrix and final
answer; plus real controls in the deposit path — unsigned,
unfinalised, wrong asset, wrong network, missing transaction
identity, float and decimal amounts, state-machine terminality,
and the CP250 gate itself.

Four mutants found real gaps rather than confirming strength:

- **PT05** — deleting the `externalTransactionId` check survived,
  because the requirement was asserted by *reading a list*. A
  requirement has to be exercised, not read.
- **NA01** — renaming `VALIDATOR_NOT_REGISTERED` to `"OK"`
  survived, because the assertion read the constant and followed
  the rename. Now pinned to the literal, and generalised: every
  blocker name must equal its own key.
- **ID02** — nothing checked that the backstop key is immutable.
- **ID03/CN02/CN04** — three mutants were **badly constructed**:
  they inserted a duplicate object key, and JavaScript's
  last-key-wins made them inert. The same mistake CP252 made
  with SM01. Rebuilt to mutate the real assignment; all then
  died.

---

## 13. Scanners that fired, and why CP253 changed its own file

Three pre-existing scanners rejected the new contract, and all
three were right:

- **CP205's provider scan** fired on the word **"stronger"** —
  which contains a chain name as a substring. The scan is
  deliberately substring-based rather than word-bounded, and
  loosening a security control to accommodate an adjective is
  the wrong trade. The word changed to "higher".
- **Two ledger-reach scans** fired because the lifecycle map
  named the wallet service directly. They assert exactly one
  payments module reaches a ledger-writing service and match on
  the identifier. The record was over-reaching anyway: within
  the *deposit* lifecycle the ledger row is written by the credit
  processor, through the service it calls. Re-attributed, which
  is both more accurate and scanner-safe.
- **CP252's gate-importer scan** reads raw source, so even
  *naming* the gate module in a comment would register this file
  as an importer. The name is absent from the file entirely, and
  CP253 asserts its absence.

The five payments-inventory tripwires fired as designed when the
module count went 29 → 30. Each was **narrowed, never deleted**,
recording why the new module is safe: it imports nothing, reads
no `process.env`, names no chain in executable source, and adds
no credit path.

---

## 14. Regression

**204 suites — 199 PASS, 3 pre-existing SKIP, 1 connectivity
script with no tally.**

**18,720 assertions passed, 52 skipped.**

CP253's own suite: **260 passed, 0 failed.**

`TournamentFinalisationRecoveryE2ETest` reported 100/1 in the
sweep and **101/0 on re-run** — the documented tournament
teardown race. Not weakened, not touched, and unrelated to
CP253: it shares no code with the payments layer.

`npm audit`: **0 vulnerabilities.**
ProductionGate with `NODE_ENV` unset: **111 passed, 0 failed**,
real-money database refused.
Migration census: **32 files, 009 still the deliberate gap.**

---

## 15. Physics

```
add149d0317e05dfe7a4d4494069d7dbaeb228ae8288d1cb31aadf8f793e464a  src/game3d/physics/PhysicsConstants.js
08a8bf85c7239f4ee322dac8d784ce4e4e013fa14bcca584441e6af225ec4644  src/game3d/gameplay/TurnController3D.js
0cff9e2948c990f85bc2322c4a12dea5780d1ade8d73e668bdb9ce525f1750e4  (physics + gameplay tree digest)
d370c7dd533c90d08fd7da54b2289853ea8e72200f1900d1b779705c78581d2d  server/game/ServerPoolSimulation.js
```

Byte-identical to CP247.1 through CP252.

---

## 16. Final posture

| Invariant | Measured |
|---|---|
| deposit rail | **NOT_ENABLED** |
| withdrawal payout | **NOT_ENABLED** |
| execution gate | WIRED_RAIL_CLOSED (1 wired, 0 reachable) |
| networks known / supported | 6 / 0, all at rung 1 of 8 |
| providers / credentials | 0 / 0 |
| compliance policy / monitoring | NOT_CONFIGURED / NOT_CONFIGURED |
| production approval | depositState NOT_READY |
| blockers | 19 across 5 classes |
| reconciliation legs detectable / not | 6 / 4 |
| `commerciallyMoneyRailReady` | **false** |

---

## 17. What this does not mean

The audit is complete and every dependency is classified. That
is all CP253 claims.

It is **not** a statement that the rail is nearly ready, that
the remaining work is small, or that any jurisdiction permits
this product. No legal determination was made. No approval,
authority, provider, credential, network or activation was
created. No deposit occurred and no money moved.

The honest summary of the gap: four of the five blocker classes
cannot be closed by writing code at all, and the one that can —
six code blockers — includes a defect this audit introduced its
predecessor to, and deliberately did not fix.

---

## CP253 STATUS: PASS — DEPOSIT ACTIVATION AUDIT COMPLETE
