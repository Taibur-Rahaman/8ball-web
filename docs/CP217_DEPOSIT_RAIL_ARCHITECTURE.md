# CP217 — Deposit Rail Architecture & Safety Gate

Status: **PASS**, in the sense CP217 defines: a safe foundation, a
fail-closed production gate, and **no real provider**.

Deposits are **not** commercially enabled. No provider is selected,
no network is chosen, no credentials exist, and
`DEPOSIT_RAIL_IMPLEMENTED` is `false`.

---

## 1. The path that actually exists

Traced by reading implementations, not names:

```
POST /api/payments/intents
  → describeDepositPosture().creationAllowed      GATE
  → createIntent()  server-minted reference, sha256-hashed at rest
  → deposit_intents (ACTIVE, amount, USDT, expires_at)

POST <webhook>
  → webhookSecret() !== null                      GATE (404 if unset)
  → describeDepositPosture().ingestionAllowed     GATE (404)
  → getRawBody(req)                               raw bytes, not re-serialised
  → verifySignature(raw, sig, secret)             timingSafeEqual
  → JSON.parse
  → ingestPaymentEvent(envelope)
       validateEnvelope: provider, external_id, amount, USDT, reference
       INSERT payment_events (status RECEIVED, user_id NULL)
  → reapPaymentEvents()                           bounded sweep, SKIP LOCKED
  → creditPaymentEvent(event, client)
       resolve deposit_intents BY HASH, FOR UPDATE
       status must be ACTIVE; expires_at <= NOW() refuses
       currency equal; amount equal as BigInt; safe integer
       WalletService.credit(intent.user_id, …, { client })
       consume the intent
  → one transaction: balance + ledger row + intent + event
```

### Trust boundaries

| Boundary | What crosses it | Who is trusted |
| --- | --- | --- |
| Client → intent route | amount, currency | authenticated user id from the session; **never** a body userId |
| Provider → webhook | raw bytes + signature | nobody, until `verifySignature` returns true |
| Envelope → `payment_events` | provider, external_id, amount, currency, reference | the envelope, **after** validation; `user_id` is hard-coded NULL |
| Event → credit | reference only | the **intent**, resolved by hash under `FOR UPDATE` |
| Credit → ledger | amount, provider, external_id | the **intent's** amount, never the event's |

The single most important property: **the beneficiary is never
read from a payload.** Ingestion writes `user_id = NULL`; the user
is the one who owns the intent the reference resolves to.

## 2. What was already correct

The machinery predates CP217 and is good: a durable event table
written before any balance work; a unique index on
`(provider, external_id)`; a server-minted reference stored only
as a sha256 hash; exact-amount consumption under a row lock; a
ledger row in the same transaction as the credit; migration 007's
unique index as the final backstop; a bounded recovery sweep.

The posture gate (`server/config/deposits.js`), the provider
contract, the state machine and the deposit reconciler were added
by CP217's earlier work and are verified here.

## 3. What this pass found and fixed

### 3.1 A vacuous assertion (real)

`DepositIdempotencyTest` A5c read:

```js
check("...", (() => { return eventRow(id).then(r => …); })()
    instanceof Promise);
```

The promise was never awaited, so the condition was `true`
whatever the row said — **it would have passed against an event
credited twice.** Awaited now.

### 3.2 `INTENT_EXPIRED` was never exercised (real)

`PaymentCreditProcessor` has refused lapsed intents since it was
written, and the state machine forbids EXPIRED → anything. Neither
is the same as a live sweep against a lapsed intent, and nothing
drove one. Section **A7b** now does, with a control.

**This was a surviving mutant**: deleting `if (intent.is_expired)`
previously broke no test. It now breaks four.

### 3.3 Cross-intent transaction reuse was untested (real)

The suite covered two events for one transaction, but not one
transaction claiming **two different intents** — the shape of
turning one real payment into two credits. Section **A10b**.

### 3.4 The gate was never driven under production (real)

The posture is read per call precisely so it can be exercised with
`NODE_ENV=production`, and no suite did. Section **A30d–A30h**,
including every plausible operator guess.

### 3.5 The provider contract has no production caller (**the finding**)

`validateObservation()` and `matchesIntent()` are the asset,
network and amount boundary. **Nothing in production calls them.**
The one live ingestion path goes webhook → `validateEnvelope` →
insert → sweep → `creditPaymentEvent`, and none of those consult
the contract.

This is not a live hole — the posture gate refuses ingestion in
production and the rail is unimplemented — but it is a latent one.
The day an adapter is written, nothing makes it use the contract,
and the network allowlist this repository is careful about would
be enforced by a function nobody calls.

This repository has named that hazard before, about the
`unplayable` flag in `PoolMatchState`: *a flag that implies a
protection nobody enforces is worse than no flag, because it makes
the gap invisible in review.*

Section **A31** binds the two facts: while the contract has no
production caller, `DEPOSIT_RAIL_IMPLEMENTED` must stay `false`.
Arming the rail without wiring the contract fails the suite.

## 4. State machine

**Events** (`payment_events`, CHECK-constrained): `RECEIVED` →
`CREDITED` | `REJECTED` | `FAILED`; `FAILED` → same three;
`CREDITED` and `REJECTED` are terminal and must carry
`processed_at`.

**Intents** (`deposit_intents`, CHECK-constrained): `ACTIVE` →
`CONSUMED` | `EXPIRED` | `CANCELLED`. All three are terminal with
no outward edges. `CONSUMED` requires `consumed_at`; anything else
forbids it.

`REVIEW_REQUIRED` is **not** a deposit state and was not added.
It belongs to the withdrawal/payout domain, and CP217 says not to
invent unnecessary states.

## 5. Asset and network

Asset: `USDT`, the only one, checked at the envelope, at the
schema (`payment_event_currency_check`), and again in the credit
path.

Network: `SUPPORTED_DEPOSIT_NETWORKS` is **empty on purpose**, so
`isSupportedNetwork()` returns false for every input including
TRON, Ethereum, BSC, Polygon, the `UNRESOLVED` sentinel, arbitrary
client text and non-strings. `depositNetwork()` returns null for
anything not on the allowlist, so a typo or an optimistic
`DEPOSIT_NETWORK=` configures nothing.

### Minimum migration, documented not implemented

`payment_events` has **no network column**, so the credit path
cannot compare an observed network. That is correct today —
nothing can be ingested in production — but it is the gap a real
rail closes. The minimum future migration is:

```sql
ALTER TABLE payment_events
    ADD COLUMN network VARCHAR(30);

-- Once a network is chosen, and not before:
ALTER TABLE payment_events
    ADD CONSTRAINT payment_event_network_check
    CHECK (network IS NULL OR network = '<THE CHOSEN NETWORK>');
```

Not implemented here: a column with no allowlist to check against
and no adapter to populate it would be schema for its own sake.

## 6. Amount safety

Integer units end to end. `readAmountUnits` refuses floats, NaN,
Infinity, unsafe integers, scientific notation, negatives, zero
and odd string formatting. The schema enforces `amount > 0` on a
`BIGINT`. The credit path compares **as BigInt**, then refuses
rather than credits if `Number(intent.amount)` is not a safe
integer.

**The client-proposed amount never overrides the provider-observed
one, and neither overrides the intent's.** A mismatch in either
direction is a refusal — never a partial credit, never an
automatic overpayment.

## 7. Ledger accounting

`available += amount`, `locked` unchanged, exactly one positive
`DEPOSIT` row carrying `provider` and `external_id`, with
`balance_before` and `balance_after` correct and the row written
in the same transaction as the credit. `reference_id` is the
**event** id; the deposit reference plaintext appears nowhere in
the ledger. CP160's withdrawal model is untouched.

## 8. Production gate

Four prerequisites, each separately false and each named:
`RAIL_NOT_IMPLEMENTED`, `PROVIDER_NOT_CONFIGURED`,
`NETWORK_NOT_CONFIGURED`, `WEBHOOK_SECRET_NOT_CONFIGURED`.

`creationAllowed` and `ingestionAllowed` are both
`ready || !production`. **Creation is refused first**, so the
refusal cannot leave behind an intent that later becomes an
accidental credit. Development is deliberately unchanged, exactly
as `devOnly` in `wallet.routes.js` is, pointing the other way.

## 9. Remaining blockers

Unchanged from CP214, and CP217 closes none of them:

- **P0** deposit rail: no provider, no network, no credentials.
- **P0** withdrawal payout: `NullPayoutProvider`, sending disabled.
- **P0** USDT network model: not selected.
- **P0** KYC/AML/sanctions: absent.
- **P0** licensing/jurisdiction/geofencing: absent.
- **P1** external alert transport, payout recovery wiring,
  off-host backup + encryption, backup scheduling.
