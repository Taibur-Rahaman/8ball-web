# CP218 — The Deposit Observation Contract, Wired

Status: **PASS**, in the sense CP218 defines: the contract is
actually enforced on the live credit path.

It does **not** mean a provider exists, a network is enabled, or
real USDT can be deposited. It cannot. The production allowlist is
empty and `DEPOSIT_RAIL_IMPLEMENTED` is `false`.

---

## 1. The contract that already existed

`server/payments/DepositProviderContract.js`, unchanged in
substance by CP218.

`validateObservation(input, { networks })` requires, in order:

| # | Rule | Refusal |
| --- | --- | --- |
| 1 | `signatureVerified === true` | `SIGNATURE_NOT_VERIFIED` |
| 2 | no client-supplied forbidden field | `CLIENT_SUPPLIED_FIELD` |
| 3 | usable `providerEventId` | `MISSING_PROVIDER_EVENT_ID` |
| 4 | usable `externalTransactionId` | `MISSING_EXTERNAL_TRANSACTION_ID` |
| 5 | `observedAsset` is USDT | `ASSET_UNSUPPORTED` |
| 6 | network ≠ `UNRESOLVED` | `NETWORK_UNRESOLVED` |
| 7 | network on the allowlist | `NETWORK_UNSUPPORTED` |
| 8 | amount is positive integer units | `AMOUNT_*` |
| 9 | `finalised === true` | `NOT_FINALISED` |

Security is checked first, deliberately: an unauthenticated
payload's contents are not worth validating, and telling an
unsigned caller "your amount is malformed" is an oracle.

`matchesIntent(observation, intent)` compares asset, network and
amount against the **locked** intent row. It compares; it never
copies. The credited figure is always the intent's.

CP218's only change to the contract is that the network allowlist
is now a **parameter**, defaulted to the real, empty
`SUPPORTED_DEPOSIT_NETWORKS`.

## 2. The exact credit boundary

`creditPaymentEvent(event, client, deps)` in
`server/payments/PaymentCreditProcessor.js`. It runs inside the
transaction `PaymentEventRecovery` opened and inside the claim it
already holds.

**Not the HTTP route.** An event is inserted once and credited
later — by a sweep, after a crash, possibly in another process,
and by whatever adapter exists on that day. The route that
authenticated it is long gone. So the contract is enforced where a
stored row becomes money, over stored columns, and nothing in that
function reads a request, a header or a payload.

## 3. Validation order

1. **`validateObservation`** over `observationFromEvent(event)` —
   no database access, so it runs ahead of the reference lookup.
   That costs nothing and avoids an oracle: an event that was
   never authenticated must not learn whether a reference exists
   by observing which refusal it gets.
2. Reference present.
3. Resolve `deposit_intents` **`FOR UPDATE`**, by hash.
4. Intent `ACTIVE`; not expired (`expires_at <= NOW()` evaluated by
   PostgreSQL inside the transaction).
5. Currency equal; amount equal as BigInt; safe integer.
6. **`matchesIntent`** against the locked row.
7. `WalletService.credit` on the sweep's client; ledger row;
   consume the intent; all one transaction.

The contract's own split is preserved: `validateObservation` asks
"is this a coherent authentic claim", `matchesIntent` asks "is it
the payment we were expecting". The second needs the locked row,
so it cannot run first.

**Lock order is unchanged**: `payment_events` → `deposit_intents`
→ `wallets`. Step 1 takes no lock, so it cannot invert anything.

## 4. Trust model

| Source | Status |
| --- | --- |
| Client | untrusted; declares nothing |
| Provider payload | authenticated, but **data**, not fact |
| Stored row | the durable observation, re-checked |
| Wallet ledger | authoritative accounting result |

`signature_verified` is the sharpest edge. It is **not an envelope
field** — it arrives as an argument from the route that verified
the raw bytes, and there is therefore no field to forget to
ignore. It is stored on the row and **read back** at the credit
boundary with `=== true`.

A mutant that made ingestion read `envelope.signatureVerified`
survived every pre-existing assertion in this repository. Section
S of `DepositObservationWiringTest` now kills it.

## 5. Migration 019

Four columns on `payment_events`: `provider_event_id`, `network`,
`finalised`, `signature_verified`. The last two default to
**FALSE**, so rows written before CP218 are not retroactively
declared authentic — an event that predates the observation is not
creditable, which is the correct answer rather than a convenient
one.

Plus a CHECK, `payment_event_credited_is_authentic`: a `CREDITED`
event must have been authenticated and final. This is the
database's answer to "what if the application were bypassed", the
same role migration 007's unique index plays for double-crediting.
It killed one of the seven mutants on its own.

The constraint deliberately says nothing about the network: the
allowlist is configuration and will change when a chain is chosen,
and a constraint that must be rewritten to stay correct is worse
than one stating only what is permanently true.

## 6. Network semantics

`SUPPORTED_DEPOSIT_NETWORKS` is **empty**. Every network is
refused: TRON, Ethereum, arbitrary strings, non-strings, NULL, and
the `UNRESOLVED` sentinel. `depositNetwork()` returns null for
anything not on the allowlist, so `DEPOSIT_NETWORK=TRON`
configures nothing.

The suites inject a one-entry allowlist containing `TESTNET`,
which is not a chain and appears in no production file. Without
it, the only thing any accounting suite could observe is a
refusal — and a guard seen only refusing has not been shown to be
the thing doing the guarding. `DepositObservationWiringTest` A5
runs an otherwise perfect event through the **real** empty
allowlist and watches it refuse; A5-CONTROL runs the same event
under the test allowlist and watches it credit.

## 7. Amount, asset, identity

Integer units throughout; BigInt comparison; `amount > 0` enforced
by the schema on a BIGINT. Zero and negative cannot even be
stored. The intent's figure is what is credited; the observation
only has to agree.

USDT only, checked at the envelope, at the schema and in the
contract.

External transaction identity is unchanged: the unique index on
`(provider, external_id)` is what refuses a second event for one
transaction, and CP217's A10b proved one transaction cannot claim
two intents.

## 8. Recovery and reconciliation

`PaymentEventRecovery` holds **no credit logic at all** — it
claims a row and hands it to a processor. There is exactly one
processor and `server.js` supplies it by name with no deps, so
production resolves the allowlist to the empty default. The HTTP
path and the recovery path are the same boundary because there is
only one.

Reconciliation is untouched and remains read-only.

## 9. Production gate

Unchanged from CP217, and CP218 did not relax it. Even with a
provider named, a webhook secret set and `DEPOSIT_NETWORK` pointed
at the test network, production refuses both creation and
ingestion, because the rail is not implemented and the network is
not on the allowlist.

`DepositSafetyGateTest` A31 is unchanged. CP217 recorded the
contract as unwired; A31b now records it as wired. A31 was never
weakened to make the unwired path acceptable — it is satisfied
because the condition it was waiting for came true.

## 10. Why deposits remain disabled

No provider. No network. No credentials. No adapter implementing
`DEPOSIT_ADAPTER_INTERFACE`. No KYC/AML. No licensing. No
geofencing. CP218 makes the boundary real; it does not make the
rail exist.
