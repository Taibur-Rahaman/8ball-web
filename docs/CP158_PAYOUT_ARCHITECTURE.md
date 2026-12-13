# CP158 — External USDT Payout Rail: Architecture Audit

**Status:** DESIGN / AUDIT ONLY. No production code, no migration, no provider, no money moved.
**Date:** 2026-09-13
**Blocker addressed:** C-6 (P1 commercial blocker) — the platform can reserve a withdrawal but cannot send USDT.

Every claim below is labelled **CONFIRMED** (read in the repository, cited `file:line`),
**DERIVED** (a conclusion reasoned from confirmed facts), or **NOT VERIFIED**.

---

## 1. SOURCE FACTS

### 1.1 The withdrawal path as it exists

| Source | File | Function / line | What it actually does |
|---|---|---|---|
| CONFIRMED | `server/payments/WithdrawalService.js` | `reserveWithdrawal` :282 | `BEGIN` → `SELECT available_balance FROM wallets … FOR UPDATE` :301 → cap `COUNT(*)` over the four holding states :343-354 → `INSERT INTO withdrawals` :390 → `UPDATE wallets SET available = available-$2, locked = locked+$2` :411 → `COMMIT`. Sends nothing. |
| CONFIRMED | same | `releaseWithdrawal` :542 | Withdrawal row `FOR UPDATE` :564 → ownership compare → **`status !== 'RESERVED'` refuses** :528-537 → wallet `FOR UPDATE` :621 → `locked→available` :667 → `UPDATE withdrawals SET status='CANCELLED' … AND status='RESERVED'` :688. `rowCount !== 1` throws :709. |
| CONFIRMED | same | `reapWithdrawals` :793 | One read-only aggregate. Returns `mutated:false`. **Has no caller in production** — `server/server.js:978-981` documents it as "DORMANT and unwired". |
| CONFIRMED | `server/routes/withdrawals.routes.js` | :68, :172 | Two authenticated routes. The cancel route **never reads `req.body`**. Owner always `req.userId`. |
| CONFIRMED | `database/migrations/011_withdrawals.sql` | :47-238 | `withdrawals` table. `idx_withdrawals_idempotency` UNIQUE `(user_id, idempotency_key)` :204. **No destination column, deliberately** :17-27. |
| CONFIRMED | `database/migrations/012_withdrawal_payout.sql` | :92-425 | Seven states; `provider VARCHAR(30)`, `provider_tx_id VARCHAR(255)`; five lifecycle timestamps; `attempt_count`; nine CHECKs; `idx_withdrawals_provider_tx` UNIQUE partial `(provider, provider_tx_id)` :282; `idx_withdrawals_payout_queue` partial over `RESERVED/SUBMITTING/SUBMITTED` :423. |

### 1.2 The deposit path, as the precedent to follow or reject

| Source | File | Line | Fact |
|---|---|---|---|
| CONFIRMED | `server/routes/payments.routes.js` | :73 | Webhook at `/api/payments/webhook`. No `authenticate` — authentication **is** the signature. |
| CONFIRMED | same | :81-89 | Secret absent → **404**, not 503. Fails closed and does not advertise itself. |
| CONFIRMED | same | :129 | Signature verified over raw bytes **before** `JSON.parse` :178. |
| CONFIRMED | `server/payments/signature.js` | :118 | `verifySignature(rawBytes, signature, secret, {algorithm})`. HMAC-SHA256, hex, constant-time **string** compare :80. Secret is a **parameter**, never an env read. |
| CONFIRMED | `server/payments/PaymentEventIngestion.js` | :321-336 | The webhook's only write: `INSERT INTO payment_events (… status='RECEIVED' …)` with `user_id = NULL`. Idempotency is the INSERT; `23505` on `idx_payment_events_external_identity` → DUPLICATE, 200. |
| CONFIRMED | `server/payments/PaymentEventRecovery.js` | :369-382 | Claims with `FOR UPDATE SKIP LOCKED`, ordered `attempt_count ASC, received_at ASC`. |
| CONFIRMED | `server/payments/PaymentCreditProcessor.js` | :102 | Takes the **caller's client**, opens no transaction of its own. Refuses on reference/status/expiry/currency/exact-amount before any money moves. |
| CONFIRMED | `server/payments/DepositIntentService.js` | :72, :94, :298 | Server generates a 32-byte random reference, stores **only its SHA-256**, returns the plaintext exactly once. |
| CONFIRMED | `server/server.js` | :3486, :3337 | One 60 s reaper tick drives `reapPaymentEvents({process: creditPaymentEvent})`; `reconcileWallets()` every 15th tick :3423. |

### 1.3 The negative space — what does not exist

| Source | Fact |
|---|---|
| CONFIRMED | **Zero outbound HTTP calls in production.** Every `fetch(` / `axios` / `http.request` / `https.request` hit under `server/` is in `server/tests/`. `package.json:24-36` contains no HTTP client. The only network import is `import http from "http"` (`server/server.js:29`) used once for `http.createServer` :1055 — inbound only. |
| CONFIRMED | Three tests **actively enforce** that absence: `WithdrawalRouteTest.js:135`, `WithdrawalCancelTest.js:185`, `WithdrawalReleaseTest.js:245`. |
| CONFIRMED | **No provider abstraction exists.** No `server/payments/providers/`, no adapter class, no registry, no factory, no dynamic dispatch. All 55 production occurrences of "provider" are a column name, a string value, or prose explaining that the adapter is deferred (`signature.js:17-30`, `config/payments.js:38-44`). |
| CONFIRMED | **No network/chain is specified anywhere in the repository.** `TRON` appears twice, both as an *example* rail name in migration comments (`007:55`, `012:112`). Every other `TRC20`/`ERC20`/`walletAddress`/`payoutAddress` hit is test fixture poison data. No env var, no constant, no registry. |
| CONFIRMED | **No KYC, no email verification, no 2FA.** No `email_verified`, `kyc`, `totp` or equivalent column in any of the twelve migrations. |
| CONFIRMED | No destination model, no address validation, no minimum-payout constant, no fee model, no payout limits beyond `MAX_ACTIVE_WITHDRAWALS = 3`. |

---

## 2. CURRENT ARCHITECTURE

**DERIVED.** Money flows in through a verified webhook and out nowhere:

```
  IN:   provider → webhook (HMAC verified, raw bytes)
            → payment_events RECEIVED           [durable, unattributed]
            → 60 s reaper claims SKIP LOCKED
            → PaymentCreditProcessor resolves reference_hash → deposit_intent
            → WalletService.credit(… {client}) → wallets.available += X
                                               + wallet_transactions row
            → payment_events CREDITED           [same transaction]

  OUT:  user → POST /api/payments/withdrawals
            → reserveWithdrawal → available -= X, locked += X
                                → withdrawals RESERVED
            → ●  STOPS HERE. Nothing sends. Nothing polls.
```

The inbound half is complete, idempotent at two independent layers, and correctly
ordered. The outbound half consists of a reservation and a schema that anticipates
a payout nobody has written.

---

## 3. OUTBOUND PROVIDER STATUS

Answering the ten questions literally, with no inference from placeholders:

| # | Question | Answer | Evidence |
|---|---|---|---|
| 1 | Outbound payout provider? | **NO** | CONFIRMED — no outbound HTTP anywhere in production |
| 2 | Generic provider interface? | **NO** | CONFIRMED — "provider" is a `VARCHAR` and a string, never a type |
| 3 | Existing payment provider inbound-only? | **YES, inbound-only** | CONFIRMED — the webhook route is the entire provider surface |
| 4 | Outbound API client anywhere? | **NO** | CONFIRMED — no HTTP client in `package.json` |
| 5 | Webhook verification reusable for payouts? | **PARTIALLY** | CONFIRMED — `verifySignature` is direction-agnostic over arbitrary bytes, but it returns only a boolean and never exposes the computed digest, so it can *verify* a payout webhook and cannot *sign* an outbound request. Reusable for inbound payout callbacks as-is; an outbound signer does not exist. |
| 6 | Payout status polling? | **NO** | CONFIRMED — the only timers are the 60 s reaper, the abandonment sweep and its boot timer; all poll local tables |
| 7 | Provider idempotency handling? | **INBOUND ONLY** | CONFIRMED — `idx_payment_events_external_identity` and `idx_wallet_transactions_external_identity` protect deposits. `idx_withdrawals_provider_tx` exists (012:282) but **nothing writes `provider_tx_id`** |
| 8 | Provider transaction reconciliation? | **NO** | CONFIRMED — `LedgerReconciliation` compares internal tables only; it never contacts anything |
| 9 | Destination/address validation? | **NO** | CONFIRMED — no destination concept exists at all |
| 10 | Supported network/chain registry? | **NO** | CONFIRMED — no network is named anywhere outside two comment examples |

**PROVIDER SELECTED: NO.**

---

## 4. FINDING R-3 — the reconciler's available-balance check does not know about reservations

This was found while validating the PAID accounting, and it changes the order of work.

**CONFIRMED facts:**

- `LedgerReconciliation.js:500-524` requires the **last ledger row's `balance_after`** to equal
  `wallets.available_balance`, or it raises `AVAILABLE_MISMATCH`.
- `WalletService.lockFunds` :471-525 decrements `available_balance` **and** writes a
  `MATCH_ENTRY` ledger row of `-amount`, so the chain head follows available. Consistent.
- `reserveWithdrawal` :411-420 decrements `available_balance` and **writes no ledger row**,
  by explicit design (`011:29-35` — "Writing a ledger row for it would claim a transfer that
  did not happen").
- CP155 added the withdrawals term to the **LOCKED** check (:330-343, :530-535). The
  **AVAILABLE** check was never given one.

**DERIVED — the live consequence:**

```
  deposit 100   → ledger head 100, available 100        clean
  reserve  30   → available 70, locked 30, no ledger row
                  head (100) ≠ available (70)           AVAILABLE_MISMATCH
```

Every wallet with an open withdrawal reservation **and any ledger history** is reported as
a discrepancy for as long as the reservation is open. This is the same class of defect as
R-1: a detector that reports correct state as corruption.

**CONFIRMED — why no test caught it:** `LedgerReconciliation.js:487-498` treats a wallet with
**zero** ledger rows as a `NO_LEDGER` *note*, not a discrepancy, and skips the available check
entirely. Section O's fixtures in `WalletLedgerHardeningTest.js` build wallets by direct
`UPDATE wallets` (`lockIntoEscrow` :1157-1184) and never write a ledger row, so `O3`/`O4e`/`O5`
assert `isClean` against wallets whose available check never runs.

**Severity: P1, detector correctness — not money loss.** The reconciler is strictly read-only
(`LedgerReconciliation.js:214-222`, enforced by `ReconciliationWiringTest` E1-E7). No balance
is wrong; the report is.

**DERIVED resolution** — give the AVAILABLE check the same term the LOCKED check already has:

```
    ledger_head − Σ(holding withdrawals) == available_balance
```

Checked against every lifecycle state:

| State | ledger head | holding Σ | available | balances? |
|---|---|---|---|---|
| after deposit 100 | 100 | 0 | 100 | ✔ |
| RESERVED 30 | 100 | 30 | 70 | ✔ |
| SUBMITTING / SUBMITTED / REVIEW_REQUIRED | 100 | 30 | 70 | ✔ |
| **PAID** (writes a `-30` ledger row, `locked -= 30`) | 70 | 0 | 70 | ✔ |
| FAILED / CANCELLED (no ledger row, `locked→available`) | 100 | 0 | 100 | ✔ |

This is why R-3 must be fixed **before** the payout accounting is written, not after: the PAID
transaction's ledger row is what returns the head to agreement, and that only works if the
invariant already subtracts the holding term. Fixing R-3 first makes the PAID row provably
correct; fixing it afterwards means shipping payout accounting against an invariant that is
known wrong.

**R-3 is not implemented in this checkpoint.** It is CP159.

---

## 5. DESTINATION MODEL

### 5.1 The five categories, separated

| Category | Contents | Where it may live |
|---|---|---|
| **A. User-supplied** | the address string, an optional label, the network *if* multiple are supported | accepted at destination-creation time only, never on a withdrawal request |
| **B. Server-normalised** | trimmed/checksummed address, resolved network, asset (`USDT`), a server-generated destination id | `withdrawal_destinations` |
| **C. Provider-specific** | a provider's own payee/beneficiary id, if the chosen rail pre-registers destinations | `withdrawal_destinations.provider_destination_id`, nullable, written by the server only |
| **D. Secrets / credentials** | API keys, signing secrets, provider account ids | **environment only.** Never a column, never a request field, never a response field |
| **E. Provider response ids** | `provider_tx_id` | `withdrawals`, already exists (012:139), written by the worker only |

### 5.2 The four options

| Option | Shape | Verdict |
|---|---|---|
| **A** — address on every withdrawal | client sends the address with each request | **REJECT.** Puts unvalidated client input directly into the money path — precisely what `011:17-27` refused ("an unvalidated string sitting in a money table invites being trusted later by someone who assumes it was checked"). Offers no cooling-off window, so malware that swaps the address at request time wins immediately. |
| **B** — per-withdrawal verified destination | one destination row per withdrawal | **REJECT as primary.** Correct immutability, but forces re-verification on every withdrawal and models a repeated fact as a one-off. |
| **C** — reusable user-owned destination | `withdrawal_destinations` keyed by `user_id`, referenced by FK | **RECOMMEND**, with the immutability rule below |
| **D** — provider holds the payee | we store only `provider_destination_id` | **DEFER.** This is `011:26-27`'s stated direction ("Destination belongs with the provider, as pre-registered and separately owned data") and it may become correct — but it cannot be chosen before a provider is, and it does not remove the need for a local owner-bound record to bind that id to a user. C accommodates it as a nullable column. |

### 5.3 Option C, with the rule that makes it safe

**DERIVED.** A withdrawal referencing a destination by FK is only safe if the destination row's
meaning can never change. Therefore:

> **Destination rows are immutable on create and retired, never edited.**
> "Editing" an address means creating a new row and retiring the old one. Retiring does not
> delete: a retired row must remain readable, because a withdrawal that referenced it is
> evidence about money.

This gives immutability without duplicating the address onto `withdrawals` — so `011`/`012`'s
refusal to put an address in the withdrawals table stands, and "destination immutability after
submission" is a structural property rather than a guard someone must remember to write.

**On `verified_at`:** a verification *state* is only worth a column if a verification *act*
exists. CONFIRMED: the repository has no email verification, no 2FA, and no KYC. A cooling-off
window — "a destination may not be used for its first N hours" — is derivable from `created_at`
alone and needs no column. **Do not add `verified_at` now.** Add it when, and only when, the
act that sets it is built.

---

## 6. NETWORK / USDT DECISION

**CONFIRMED: the repository specifies no USDT network.** `currency = 'USDT'` is CHECK-constrained
in `wallets`, `payment_events` (`008:124`) and `withdrawals` (`011:87`), and that is the entire
specification. `TRON` appears only as an example rail name in `007:55` and `012:112`.

**This decision is not being made here.** It is presented, not chosen, and the central reason is:

> **DERIVED: the network is not an independent choice. It is a consequence of the provider.**
> Choosing a chain first and then hunting for a provider that supports it inverts the
> dependency and risks having to redo both.

### Implications to weigh when the decision is made

| Dimension | One network | Multiple networks |
|---|---|---|
| **Address format** | one validator | one validator per network; a format shared by two chains (EVM `0x…`) cannot be told apart by inspection |
| **Wrong-network loss** | structurally impossible — there is nothing to choose | **the dominant risk.** USDT sent to a well-formed address on the wrong chain is irreversible and unrecoverable. No provider refunds it. |
| **User error** | none possible | the user must choose correctly, every time |
| **Provider support** | one capability to verify | the provider must support every network *for payouts*, which is a narrower set than for deposits |
| **Webhook/status semantics** | one confirmation model | differing finality depths and status vocabularies per chain |
| **Fees** | one fee model | per-network fees differing by orders of magnitude; who absorbs them must be decided per network |
| **Minimum payout** | one threshold | a threshold that is generous on one chain can be below the fee on another |
| **Finality** | one confirmation policy | per-chain confirmation counts; "PAID" means a different thing on each |

**DERIVED recommendation: launch with exactly one network.** Not because multi-chain is
unachievable, but because the wrong-network failure is unrecoverable and uninsurable, and a
single network removes the choice that causes it. `withdrawal_destinations` should carry a
`network` column from day one regardless — a single-network system with an explicit network
column is one migration away from multi-network, whereas one with an implicit network is a
data-archaeology problem.

---

## 7. PAYOUT STATE MACHINE

### 7.1 The Phase-012 lifecycle validates

**CONFIRMED** against `012:25-48` — the intended meanings are stated in the migration and are
internally consistent:

| State | Funds | Terminal | Meaning |
|---|---|---|---|
| `RESERVED` | locked | no | nothing submitted; retryable |
| `SUBMITTING` | locked | no | committed **before** the call; outcome unknown by definition |
| `SUBMITTED` | locked | no | provider accepted; acceptance is not confirmation |
| `PAID` | **consumed** | yes | the only state that consumes locked and writes a ledger row |
| `FAILED` | returned | yes | provably did not send, or refused |
| `CANCELLED` | returned | yes | owner withdrew before submission |
| `REVIEW_REQUIRED` | **locked** | by operator only | outcome undeterminable; locked-and-unspendable is the only honest representation |

### 7.2 The boundary

```
  RESERVED
     │  TRANSACTION A — claim: FOR UPDATE SKIP LOCKED, WHERE status='RESERVED'
     │  set SUBMITTING, provider, attempt_count+1, last_attempt_at
     ▼  COMMIT ─────────────────────────── the point of no return
  SUBMITTING
     │  NO TRANSACTION OPEN.  ← external call happens here and only here
     ▼
  provider response
     ├── accepted      → TRANSACTION C₁: SUBMITTED + provider_tx_id + submitted_at
     ├── refused       → TRANSACTION D: FAILED, funds returned
     └── timeout/error → stay SUBMITTING (write nothing); recovery resolves it
  SUBMITTED
     │  webhook (signature-verified) or status poll
     ▼
  PAID  /  FAILED  /  REVIEW_REQUIRED
```

### 7.3 The three critical properties

**1. SUBMITTING commits before the external call.** CONFIRMED as 012's stated design (:29-32).
The reason is that a crash leaves a durable marker distinguishing "we may have called" from
"we never called". Without it, the two are indistinguishable and recovery must guess.

**2. Recovery from SUBMITTING must never blindly resubmit.** **DERIVED, and this is the
load-bearing consequence of the whole design:** a row in `SUBMITTING` with no `provider_tx_id`
means *we do not know whether the provider received the request*. The only safe first action is
to **ask the provider** for the status of operation `withdrawals.id`. Therefore:

> **`getPayoutStatus(operationId)` is not an optional convenience. A provider that cannot be
> queried by our own idempotency key cannot be used safely, because recovery from SUBMITTING
> has no safe move.** This is a hard provider-selection criterion, not a nice-to-have.

If the provider is queryable: unknown → retry submission under the same key (the provider
de-duplicates); known → adopt the reported outcome. If the query itself fails repeatedly, the
row ages into `REVIEW_REQUIRED` with funds still locked.

**3. Cancellation after submission is already refused.** CONFIRMED — `releaseWithdrawal` checks
`withdrawal.status !== 'RESERVED'` (:528-537) *and* guards the UPDATE with `AND status='RESERVED'`
(:688-701), and `012:59-66`'s `withdrawals_cancelled_never_sent` CHECK makes a CANCELLED row with
a `provider_tx_id` or `submitted_at` a database-level impossibility. `012:50-53` states this needs
no change. **It needs no change.** Verified behaviourally by CP156's `M6` (`SUBMITTING`,
`SUBMITTED`, `REVIEW_REQUIRED` all return `WITHDRAWAL_NOT_RESERVED` with funds untouched).

---

## 8. IDEMPOTENCY MODEL

### 8.1 Two identities, two questions

| Identity | Owner | Question it answers | Exists? |
|---|---|---|---|
| `withdrawals.idempotency_key` | **client** | "did this user send me this request twice?" | CONFIRMED — `011:113-126`, UNIQUE `(user_id, idempotency_key)` :204 |
| `withdrawals.id` | **server** | "is this the same payout operation?" | CONFIRMED — UUID PK, `012:241-260` argues it is sufficient |

### 8.2 Is `withdrawals.id` sufficient as the provider operation identity?

**DERIVED: yes.** It is server-generated, unguessable, immutable, unique by primary key, exists
for exactly as long as the withdrawal, and is 36 characters of hex-and-dashes — a charset and
length no payment API rejects. `012:241-260`'s argument holds: a separate
`provider_idempotency_key` would be a second value that must always equal the first, which is a
consistency bug waiting for the one path that forgets.

The one hazard worth testing the claim against: **a provider that refuses to reuse an
idempotency key after a terminal failure.** That case resolves cleanly without a new column —
a FAILED withdrawal returns the funds, and the user's next request is a *new withdrawal* with a
new id. One withdrawal, one payout operation, forever. **Do not add the column.**

### 8.3 Five duplicate vectors

| Vector | Defence | Status |
|---|---|---|
| Duplicate HTTP request | `idx_withdrawals_idempotency` UNIQUE `(user_id, idempotency_key)`; the INSERT *is* the check, never a preceding SELECT | CONFIRMED, live (`011:204`, `WithdrawalService.js:203-213`) |
| Duplicate worker execution | claim with `FOR UPDATE SKIP LOCKED` + `WHERE status='RESERVED'`; the second worker's conditional UPDATE matches zero rows | DERIVED — pattern CONFIRMED in `PaymentEventRecovery.js:369-382` |
| Duplicate provider submission | one operation identity (`withdrawals.id`) reused across every attempt; `attempt_count` counts attempts to learn one outcome, never payouts started (`012:213-218`) | DERIVED |
| Duplicate webhook | `idx_withdrawals_provider_tx` UNIQUE partial `(provider, provider_tx_id)` + terminal write guarded `WHERE status IN ('SUBMITTING','SUBMITTED')` | CONFIRMED index exists (`012:282`); consumer NOT VERIFIED (none written) |
| Duplicate status poll | polls are reads; the terminal write is the same conditional UPDATE | DERIVED |

**A second, independent backstop — DERIVED:** if the PAID ledger row is written with
`provider` and `external_id = provider_tx_id`, it inherits
`idx_wallet_transactions_external_identity` (UNIQUE `(provider, external_id) WHERE external_id
IS NOT NULL`, `007:200-203`). A second attempt to pay the same provider transaction raises
`23505` and unwinds the balance change with it — the *same* mechanism that already protects
deposits, at no additional cost. This is the strongest single argument for writing the ledger
row at PAID rather than at reservation.

---

## 9. PROVIDER INTERFACE

**DERIVED.** The smallest sufficient shape, with justification per method:

```js
createPayout({ operationId, amountMinorUnits, currency, destination })
    → { accepted: boolean, providerTxId: string|null, terminal: 'FAILED'|null,
        reason: string|null }

getPayoutStatus({ operationId })
    → { known: boolean, state: 'PENDING'|'PAID'|'FAILED'|'UNKNOWN',
        providerTxId: string|null, amountMinorUnits, currency }

verifyWebhook(rawBytes, headers, secret) → boolean

normalizeProviderResult(payload)
    → { operationId, providerTxId, state, amountMinorUnits, currency }
```

**Are these sufficient?** `createPayout` and `getPayoutStatus` are individually necessary —
§7.3 shows `getPayoutStatus` is what makes SUBMITTING recoverable. `verifyWebhook` is necessary
because the outcome arrives asynchronously and unauthenticated. `normalizeProviderResult` is
**necessary, not optional**: without it every provider's status vocabulary leaks into the
domain service, which is the exact coupling this interface exists to prevent.

**What must NOT leak into `WithdrawalService`:** header names, signature encodings, status
strings, error codes, retry advice, fee representations, address formats, network identifiers.
The domain service must see only the normalised shape above.

### Layer separation — DERIVED, following the deposit path's existing shape

| Layer | Responsibility | Deposit-side precedent |
|---|---|---|
| **Domain** (`WithdrawalService`) | reserve, cancel, and the state machine. Knows no provider. | `DepositIntentService` — CONFIRMED provider-free |
| **Adapter** (`payments/providers/<rail>.js`) | the four methods; the only file that knows the rail | does not exist yet |
| **Webhook handler** (route) | verify → normalise → persist. Never credits. | `payments.routes.js` + `PaymentEventIngestion` — CONFIRMED |
| **Worker / recovery** | claim, submit, resolve, age into review | `PaymentEventRecovery` — CONFIRMED |

The deposit path already demonstrates the separation works: the webhook route writes one row
and nothing else; a separate sweep attributes and credits it. **The payout path should mirror
it exactly** — a payout webhook should write an event row and let a sweep resolve it, rather
than moving money inside an unauthenticated request handler.

---

## 10. TRANSACTION / ACCOUNTING BOUNDARIES

**The rule, DERIVED and absolute: no database transaction may span an external network call.**
Transaction B below is deliberately not a transaction.

### TRANSACTION A — `RESERVED → SUBMITTING`
```
BEGIN
  SELECT … FROM withdrawals
   WHERE status='RESERVED' AND …
   ORDER BY attempt_count ASC, reserved_at ASC
   LIMIT 1 FOR UPDATE SKIP LOCKED          -- idx_withdrawals_payout_queue (012:423)
  UPDATE withdrawals
     SET status='SUBMITTING', provider=$p,
         attempt_count = attempt_count + 1,
         last_attempt_at = NOW()
   WHERE id=$1 AND status='RESERVED'       -- rowCount must be 1
COMMIT                                      -- durable BEFORE any call
```
No wallet touched. Funds stay locked.

### TRANSACTION B — provider submission
**Not a transaction.** No connection held, no row locked. `createPayout({operationId: withdrawal.id, …})`.

### TRANSACTION C₁ — `SUBMITTING → SUBMITTED`
```
BEGIN
  UPDATE withdrawals
     SET status='SUBMITTED', provider_tx_id=$tx, submitted_at=NOW()
   WHERE id=$1 AND status='SUBMITTING'
COMMIT
```
No wallet touched.

### TRANSACTION C₂ — `SUBMITTED → PAID` (atomic, all three)
```
BEGIN
  SELECT … FROM withdrawals WHERE id=$1 FOR UPDATE
  SELECT … FROM wallets WHERE user_id=$u FOR UPDATE     -- lock order: withdrawal → wallet
  UPDATE wallets SET locked_balance = locked_balance - $amt   -- relative, not absolute
  INSERT INTO wallet_transactions (…, provider, external_id)  -- external_id = provider_tx_id
  UPDATE withdrawals SET status='PAID', paid_at=NOW()
   WHERE id=$1 AND status IN ('SUBMITTING','SUBMITTED')
COMMIT
```
**Lock order CONFIRMED consistent** with `releaseWithdrawal` :564 → :621 (withdrawal, then
wallet). No cycle.
**The ledger row is what returns the chain head to agreement with available — see §4.**

### TRANSACTION D — `SUBMITTING|SUBMITTED → FAILED` (atomic)
```
BEGIN
  … same two locks …
  UPDATE wallets SET locked_balance = locked_balance - $amt,
                     available_balance = available_balance + $amt
  UPDATE withdrawals SET status='FAILED', failed_at=NOW(), released_at=NOW(),
                         failure_reason=$code
   WHERE id=$1 AND status IN ('SUBMITTING','SUBMITTED')
COMMIT
```
**No ledger row** — nothing left the platform; the sum of the two wallet columns is unchanged.
`released_at` is permitted for `FAILED` by `withdrawals_release_matches_outcome` (`012:397`).

### TRANSACTION E — `→ REVIEW_REQUIRED`
```
BEGIN
  UPDATE withdrawals SET status='REVIEW_REQUIRED', review_required_at=NOW()
   WHERE id=$1 AND status IN ('SUBMITTING','SUBMITTED')
COMMIT
```
**No wallet statement at all.** Funds stay locked. `withdrawals_release_matches_outcome`
(`012:393-401`) makes `released_at` on a REVIEW_REQUIRED row impossible — "funds staying locked
is the entire safety property of those states".

### A blocker for C₂ and D — CONFIRMED

`WalletService.debit()` (:296) **cannot be reused**: it accepts no external client, always opens
its own transaction (:312-316), has no `provider`/`externalId` parameters, and debits
`available_balance` — not `locked_balance`. A payout needs all four of those things inverted.

So C₂/D need either a new `WalletService.debitLocked(userId, amount, {client, provider,
externalId})` following `credit`'s ownership idiom (:163-166, CONFIRMED: `const client =
externalClient || await pool.connect(); const ownsTransaction = !externalClient`), or inline SQL
in the payout service. **Recommend the former** — it keeps the ledger row and the balance change
in one reviewed place, as `credit` already does.

**Anticipated test-contract churn — CONFIRMED:** three assertions explicitly state `debit()` is
unmodified and defer the change to "Phase 012": `WithdrawalServiceTest.js` K20,
`WithdrawalReleaseTest.js` H28, `WithdrawalCancelTest.js` Z24. They will need re-pointing when
`debitLocked` lands. This is anticipated by those tests, not a surprise.

---

## 11. RECONCILIATION IMPACT

### 11.1 CP155's fix remains correct

**CONFIRMED.** `LedgerReconciliation.js:330-343` sums `amount` over
`RESERVED, SUBMITTING, SUBMITTED, REVIEW_REQUIRED` — identical to the holding set
`WithdrawalService.js:348-351` uses for the cap. Both exclude `PAID`, `FAILED`, `CANCELLED`.
The two predicates answer different questions and must never disagree about which withdrawals
hold money; they do not.

### 11.2 What the reconciler sees in each state

| Observation | Interpretation | Action |
|---|---|---|
| `SUBMITTING`, no `provider_tx_id` | **Normal.** That is the definition of the state (`012:29-32`) | contributes to locked; clean |
| `SUBMITTED`, has `provider_tx_id` | **Normal.** Accepted, not confirmed | contributes to locked; clean |
| `REVIEW_REQUIRED`, has `provider_tx_id` | **Normal and deliberate.** Locked is the honest answer to "we don't know" | contributes to locked; clean. **Worth a NOTE, never a discrepancy** — an operator should see the queue, but it is not corruption |
| **`PAID` with locked funds still present** | **CORRUPTION.** C₂ was not atomic, or it partly applied | `LOCKED_MISMATCH` — locked exceeds the holding sum. Detected today by the existing check |
| **`FAILED` with locked funds still present** | **CORRUPTION.** D was not atomic | same detection path |

The last two are already caught by the existing `locked == escrow + holding` comparison
(:535), because a PAID or FAILED row contributes zero while the wallet still holds the money.
**No new check is required for them** — DERIVED.

### 11.3 Additional invariants the payout boundary needs

Listed, **not implemented**:

1. **§4's available-balance term.** `ledger_head − Σ(holding) == available`. **Prerequisite —
   this is R-3 and it is already wrong today.**
2. **`SUBMITTING` age.** A row in `SUBMITTING` beyond a grace window is a stuck payout. Report,
   never act — the same posture as `reapWithdrawals` (`WithdrawalService.js:774-779`).
3. **`PAID` ⇒ exactly one ledger row** carrying `(provider, provider_tx_id)`. A PAID withdrawal
   with no matching ledger row means money left with no record of leaving.
4. **`provider_tx_id` uniqueness across the table.** The index enforces it (`012:282`); the
   reconciler should still report a violation it cannot see, e.g. two withdrawals for one user
   whose amounts sum past what ever left.
5. **`REVIEW_REQUIRED` count and age**, as an operator queue metric. A NOTE, not a discrepancy.

---

## 12. SECURITY THREATS

| Threat | Current posture | Required |
|---|---|---|
| **Authorization** | CONFIRMED SAFE — owner is `req.userId` from a verified token; `reserveWithdrawal` takes `userId` as a positional first argument, never from the body (`WithdrawalService.js:25-32`); proven by `WithdrawalServiceTest` I1-I7 and `WithdrawalRouteTest` L1-L5 | destination endpoints must follow the identical pattern |
| **Destination ownership** | does not exist | `withdrawal_destinations.user_id` compared to `req.userId`; the withdrawal's owner and the destination's owner must be the **same user**, checked inside the reserve transaction |
| **User A → user B's destination** | N/A | destination id is validated against the authenticated owner **before** any balance is read — the ordering `releaseWithdrawal` already uses (:506-521) |
| **Replay of an old destination** | N/A | retired destinations rejected at reservation time; immutability means a live row cannot be turned into a hostile one |
| **Client-supplied `provider_tx_id`** | CONFIRMED SAFE today — verified by CP156.1 `I6b`/`M1b`/`T2b` against a hostile body naming both columns | must stay true: the payout request body must be `{amount, idempotencyKey, destinationId}` and nothing else |
| **Client-supplied payout status** | CONFIRMED SAFE — no status field is read from any request | must stay true |
| **Webhook forgery** | CONFIRMED — HMAC over raw bytes, verified **before** JSON parsing, constant-time compare (`signature.js:80`, `payments.routes.js:129`) | reuse verbatim for payout callbacks |
| **Provider response forgery** | NOT VERIFIED — no provider | never trust an amount or currency from a callback; compare against the stored withdrawal, exactly, as `PaymentCreditProcessor.js:206` already does for deposits |
| **Amount / currency mismatch** | CONFIRMED pattern exists — exact BigInt compare, deposit side | apply identically: a callback whose amount ≠ `withdrawals.amount` must not mark PAID |
| **Wrong network** | **UNMITIGATED — the largest irreversible risk** | single network (§6); address validated per network at destination creation; the network stored, never inferred |
| **Provider timeout / unknown outcome** | N/A | stay `SUBMITTING`, query by operation id, age into `REVIEW_REQUIRED`. Never resubmit blind |
| **Duplicate workers** | CONFIRMED pattern exists — `FOR UPDATE SKIP LOCKED` (`PaymentEventRecovery.js:369-382`) | same, plus conditional terminal writes |
| **Duplicate webhooks** | CONFIRMED pattern exists — `23505` treated as DUPLICATE, existing row untouched | same |
| **Stale payout status** | N/A | conditional `WHERE status IN (…)` means a late callback matches zero rows and changes nothing |
| **Database race** | CONFIRMED SAFE — lock order `withdrawals → wallets`, consistent across `releaseWithdrawal` and the proposed C₂/D | preserve; global order is `matches \| tournaments \| deposit_intents \| withdrawals → escrows → wallets` |
| **Crash recovery** | partially — R-3 aside, reservations are durable | SUBMITTING pre-commit + status query is the whole recovery story |
| **Locked-fund conservation** | CONFIRMED checked — `LedgerReconciliation.js:535` | extend per §11.3 |
| **BigInt / Number conversion** | **MIXED — CONFIRMED.** `WithdrawalService` compares as BigInt throughout (:361, :638). But `WalletService.credit` :194-198 and `debit` :341 compute new balances in JS `Number` and write them **absolutely**. | payout arithmetic must be **relative** (`locked_balance - $2`), never a computed absolute, as `reserveWithdrawal:411` and `releaseWithdrawal:667` already are. `debitLocked` must not copy `debit`'s Number arithmetic. |

---

## 13. MINIMUM REQUIRED SCHEMA CHANGES

**No migration is created in this checkpoint.** This is the proposed minimum, for review.

### New table: `withdrawal_destinations`

| Column | Type | Null | Why it is necessary | Why it cannot be omitted |
|---|---|---|---|---|
| `id` | `UUID PK` | no | the FK target; what a withdrawal references | without it the address must be copied onto `withdrawals` |
| `user_id` | `UUID NOT NULL REFERENCES users(id)` | no | **the ownership binding** — the single most important column | without it a destination cannot be proven to belong to anyone |
| `address` | `TEXT NOT NULL` | no | where the money goes | — |
| `network` | `VARCHAR(20) NOT NULL` | no | an address without a chain is ambiguous; two chains share the `0x…` format | **omitting it makes wrong-network loss undetectable** |
| `asset` | `VARCHAR(10) NOT NULL DEFAULT 'USDT' CHECK (asset='USDT')` | no | matches every other money table's currency CHECK | consistency with `wallets`, `payment_events`, `withdrawals` |
| `label` | `TEXT` | **yes** | user-facing only; never used in a decision | nullable because it is cosmetic |
| `provider_destination_id` | `VARCHAR(255)` | **yes** | option D's hook if the rail pre-registers payees | nullable and unwritten until a provider needs it |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | no | **implements the cooling-off window** without a separate column | — |
| `retired_at` | `TIMESTAMPTZ` | **yes** | immutability requires retirement instead of edit or delete | deleting would destroy evidence a withdrawal points at |

**Indexes**
- `idx_withdrawal_destinations_user` on `(user_id, created_at)` — every query filters by owner.
- `idx_withdrawal_destinations_unique` UNIQUE on `(user_id, network, address) WHERE retired_at IS NULL` — one live destination per address per chain per user. Partial, so a retired row does not block re-adding.

Named `idx_%` deliberately: CONFIRMED, `ScratchDatabaseTest` inventories `idx_%` as an exact
list, and an auto-named UNIQUE constraint would escape that drift check (`011:198-203`).

### Change to `withdrawals`

| Column | Type | Null | Why |
|---|---|---|---|
| `destination_id` | `UUID REFERENCES withdrawal_destinations(id)` | **yes** | **Nullable, and it must be.** Every existing row predates destinations; backfilling would fabricate a destination for a withdrawal that never had one. New rows populate it; a CHECK tying it to submission is the *next* phase's job, once a payout can actually be submitted. |

**Explicitly NOT added** — each would be speculative:

- ~~`address` / `network` on `withdrawals`~~ — duplicates the destination; `011:17-27` and `012:55-68` refuse it, and immutable destination rows make the copy unnecessary.
- ~~`provider_idempotency_key`~~ — `withdrawals.id` suffices (§8.2, `012:241-260`).
- ~~`verified_at`~~ — no verification act exists (§5.3).
- ~~`fee_amount`~~ — no fee model, no provider.
- ~~`minimum_payout`~~ — a policy constant, not a column.
- ~~`destination` on `withdrawal_destinations` as JSON~~ — unvalidated structure in a money table.

---

## 14. PROVIDER SELECTION CRITERIA

**PROVIDER NOT SELECTED.** CONFIRMED: the repository contains no provider decision, no
credential, no rail name outside two comment examples.

Ordered by how badly a "no" hurts:

| # | Criterion | Why it ranks here |
|---|---|---|
| 1 | **Status query by *our* idempotency key** | **Disqualifying if absent.** §7.3: recovery from SUBMITTING has no safe move without it. Not "can we look up a transfer by *their* id" — by **ours**, before we have theirs. |
| 2 | **Idempotent create-payout** | Disqualifying if absent. Without it, any retry risks paying twice. |
| 3 | **Outbound USDT payout API** | Many providers accept USDT and cannot send it. Verify payouts specifically. |
| 4 | **Supported networks for payout** | Narrower than the deposit set. Determines §6. |
| 5 | **Stable provider transaction identifier** | Must be returned at acceptance and stable through confirmation; it is what a human reconciles against. |
| 6 | **Webhook or polled status, with signatures** | If webhook-only and unsigned, it is unusable. If poll-only, the worker design changes. |
| 7 | **Compliance / KYC obligations** | CONFIRMED: the platform has **no KYC of any kind**. If the provider requires verified beneficiaries, that is a product workstream, not an integration detail. |
| 8 | **Geographic availability** | For the operating entity and for users. |
| 9 | **Fees and who absorbs them** | Determines whether `amount` is what the user receives or what leaves the platform — a **schema-visible** decision. |
| 10 | **Payout limits** | Per-transaction, daily, monthly — must be known before `MAX_ACTIVE_WITHDRAWALS` is meaningful. |
| 11 | **Sandbox with forced failure modes** | A sandbox that only succeeds cannot test tests 5-8, 13-18 in §15. |
| 12 | **Operational reconciliation** | A statement or export that can be compared against `withdrawals` — otherwise §11.3's invariants have nothing external to check. |

**A hard prerequisite, CONFIRMED:** criterion 9 must be settled before any migration is written.
If fees are deducted from the payout, `withdrawals.amount` is what *leaves*, and the user
receives less; if absorbed, `amount` is what the user receives. These produce different ledger
rows and different conservation arithmetic.

---

## 15. TEST PLAN

Designed, **not implemented**. Real scratch PostgreSQL; a fake adapter for provider behaviour.

| # | Test | Proves |
|---|---|---|
| 1 | destination ownership | user A cannot reserve against user B's destination; refusal leaks nothing |
| 2 | destination validation | malformed address rejected at creation, never at payout |
| 3 | network validation | an address valid on chain X rejected for chain Y |
| 4 | `RESERVED → SUBMITTING` | committed before any adapter call; adapter observes the row already SUBMITTING |
| 5 | SUBMITTING crash recovery | kill after commit, before call → recovery **queries**, never resubmits blind |
| 6 | provider idempotency | two `createPayout` calls, one `operationId` → one payout |
| 7 | duplicate provider submission | adapter called twice → one `provider_tx_id`, one PAID |
| 8 | SUBMITTED recovery | restart with SUBMITTED rows → resolved by status query, not resubmission |
| 9 | verified PAID | locked decreases, ledger row written, status PAID — **atomically** |
| 10 | duplicate PAID | second callback matches zero rows; `idx_wallet_transactions_external_identity` is the second backstop |
| 11 | verified FAILED | locked → available, status FAILED, **no ledger row** |
| 12 | duplicate FAILED | funds returned exactly once |
| 13 | REVIEW_REQUIRED | funds stay locked; `released_at` refused by CHECK |
| 14 | forged webhook | bad signature → rejected before JSON parsing |
| 15 | duplicate webhook | second delivery changes nothing, answers 200 |
| 16 | wrong-amount webhook | amount ≠ `withdrawals.amount` → refused, not PAID |
| 17 | wrong-currency webhook | non-USDT → refused |
| 18 | wrong `provider_tx_id` | a callback naming another withdrawal's tx cannot mark this one |
| 19 | concurrent workers | N workers, M rows → each submitted exactly once (`SKIP LOCKED`) |
| 20 | restart recovery | every non-terminal state resolves or ages into review |
| 21 | reconciliation of every state | all seven states; §11.2's table asserted row by row |
| 22 | destination immutability after submission | a destination cannot be edited; retiring does not alter a submitted withdrawal's record |

**Plus, as CP159's own suite:** R-3 — a wallet with real ledger history **and** an open
reservation reconciles clean. This is the test whose absence hid R-3, and it must not be
written against a fixture with zero ledger rows.

---

## 16. IMPLEMENTATION ORDER

R-3 moves to the front because the payout accounting depends on the invariant it fixes.

| CP | Work | Gate |
|---|---|---|
| **159** | **Fix R-3.** Add the holding term to the available check; add the ledger-bearing fixtures that expose it. **No payout work.** | reconciler clean on a wallet with ledger history + an open reservation |
| **160** | **Decision checkpoint — no code.** Provider shortlist against §14; network choice; fee model. | criteria 1, 2, 9 answered in writing |
| **161** | `withdrawal_destinations` migration + schema test | tests 1-3, 22 |
| **162** | Destination endpoints (create / list / retire) — no payout | authorization suite, CP144/145 pattern |
| **163** | `withdrawals.destination_id`; reservation binds and ownership-checks it | ownership + isolation |
| **164** | Adapter **interface + fake only.** No real provider. | tests 6, 7 against the fake |
| **165** | `WalletService.debitLocked`; re-point K20 / H28 / Z24 | ledger + conservation |
| **166** | Worker: `RESERVED → SUBMITTING → SUBMITTED`, against the fake | tests 4, 5, 8, 19, 20 |
| **167** | Terminal transitions C₂ / D / E | tests 9-13 |
| **168** | Payout webhook — verify, normalise, persist; resolution by sweep | tests 14-18 |
| **169** | Reconciliation invariants §11.3 (2)-(5) | test 21 |
| **170** | Real adapter, sandbox only. **No production credentials.** | full suite against sandbox |
| **171** | Production arming, limits, operator runbook | C-6 closes |

**C-6 cannot close before CP171,** and CP160 gates everything after it.

---

## 17. RISKS

| Risk | Severity | Mitigation |
|---|---|---|
| **Wrong-network loss** | **Catastrophic, irreversible** | one network; validate per network; never infer |
| **Double payment** | **Catastrophic** | four independent layers: client key, `SKIP LOCKED` + conditional write, provider idempotency on `withdrawals.id`, `idx_wallet_transactions_external_identity` |
| **Provider without status-by-our-key** | **Blocks the design** | disqualify at selection (§14 #1), not at integration |
| **R-3 shipped unfixed** | High | CP159 gates everything |
| **Stranded funds in REVIEW_REQUIRED** | Medium | correct by design; needs an operator runbook, not a code change |
| **KYC discovered late** | **High — product, not code** | CONFIRMED: zero KYC exists. Raise at CP160 |
| **Fee model decided after the migration** | Medium | criterion 9 gates CP161 |
| **`debit()`'s Number arithmetic copied into `debitLocked`** | Medium | relative SQL only; assert it in the CP165 suite |
| **Test-contract churn** (K20, H28, Z24) | Low | anticipated by those tests; scheduled at CP165 |

---

## FINAL STATUS

```
CP158 STATUS:               PASS (audit complete; one new finding recorded)
C-6 STATUS:                 P1 COMMERCIAL BLOCKER
R-3 STATUS:                 NEW FINDING — P1, detector correctness, scheduled CP159
PROVIDER SELECTED:          NO
DESTINATION MODEL SELECTED: NO  (option C recommended, pending CP160)
NETWORK SELECTED:           NO  (single-network recommended, pending provider)
PRODUCTION CODE CHANGED:    NO
MIGRATION CREATED:          NO
TEST CODE CHANGED:          NO
REAL MONEY MOVED:           NO
EXTERNAL PROVIDER CALLED:   NO
```
