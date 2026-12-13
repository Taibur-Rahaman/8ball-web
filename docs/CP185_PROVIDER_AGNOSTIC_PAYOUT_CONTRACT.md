# CP185 — Provider-Agnostic Payout Contract

> ## NO PROVIDER IS APPROVED BY CP185.
> ## NO PRODUCTION NETWORK IS SELECTED BY CP185.

`WITHDRAWAL_SEND_IMPLEMENTED` remains `false`. `resolveProvider()` returns
`NullPayoutProvider`. Nothing in this repository can cause funds to leave the
platform.

---

## 1. Purpose

CP182b established that no researched provider both permits real-money gaming and
supports the recovery primitive this platform depends on. CP183 and CP184 made
that gate explicit and auditable. All three are *external* dependencies.

CP185 does the part that is not blocked on anyone else: **write down exactly what
an adapter must satisfy, before one exists.**

The cost of not doing this is specific. A rail integration is written under
schedule pressure, against a live provider sandbox, by someone reading the
provider's documentation rather than this repository's. That is precisely when
"the provider accepted it, so mark it paid" gets written, and it is the one
mistake that produces a ledger which is internally consistent and externally
false. Deciding the shapes now — while there is no rail to be pragmatic about —
costs a day and cannot be renegotiated later by a deadline.

**What CP185 is:** a pure specification module, a test-only mock, and 98
assertions.
**What CP185 is not:** a provider, a network, a credential, or any change to
production behaviour.

## 2. Existing state-machine dependency

The contract **imports** `WITHDRAWAL_STATE` rather than restating it, so the two
cannot drift. There is no second state machine and no second accounting model.

A provider answer is **evidence about** a withdrawal. It is never itself a
withdrawal state, and nothing in the contract performs a transition.
`WithdrawalStateMachine` remains the only authority on what may move where;
`WithdrawalSettlementService` remains the only thing that moves it, re-locking
the row and re-reading its status under `FOR UPDATE`.

| Provider outcome | Evidence for |
|---|---|
| `SUBMITTED` | `WITHDRAWAL_STATE.SUBMITTED` |
| `PAID` | `WITHDRAWAL_STATE.PAID` |
| `FAILED` | `WITHDRAWAL_STATE.FAILED` |
| `UNKNOWN` | `WITHDRAWAL_STATE.REVIEW_REQUIRED` |
| `REVIEW_REQUIRED` | `WITHDRAWAL_STATE.REVIEW_REQUIRED` |

**No outcome is evidence for `RESERVED`, `SUBMITTING` or `CANCELLED`.** Those
three are the platform's own decisions — a rail has no say in whether a user
reserved funds, whether we claimed the row before calling, or whether the owner
cancelled. Asserted by `PayoutProviderContractTest` P5.

The map is a `Map`, not an object literal, for the CP167 reason: a lookup
deciding money must inherit nothing from `Object.prototype`.

## 3. Provider interface

Three methods, unchanged from `payoutProvider.js`, which remains the declaration
of record:

```
submit(request)              → SubmissionResult
lookup(operationId)          → LookupResult      ← the recovery primitive
status(providerReference)    → StatusResult      ← the reconciliation primitive
```

`payoutProvider.js` documents `status(provider, providerTxId)` positionally. The
contract carries the same information as one normalized `providerReference` value
so a caller cannot pass the two in the wrong order. **This is a normalization, not
a redefinition** — the file is unchanged.

`lookup` asks by **our** identifier; `status` asks by **theirs**. The distinction
is load-bearing: one exists from the moment the row does, the other may not exist
yet, and that gap is exactly what `SUBMITTING` means.

## 4. The normalized request

Seven fields. An adapter **never sees a withdrawal row**.

```
operationId    withdrawals.id — a v4 UUID, server-generated, immutable
userId         the verified owner
amount         integer minor units, positive, safe integer
currency       "USDT"
destinationId  withdrawal_destinations.id — a reference, never an address
network        required; NETWORK_UNRESOLVED until a provider is chosen
asset          "USDT"
```

`buildPayoutRequest()` validates and returns a **frozen** object. Extra keys are
dropped, not carried — a caller cannot smuggle an idempotency key, an address or
a raw payload across the boundary.

**Why not the row.** A withdrawal row carries idempotency keys, attempt counters,
stamps and a user's payout history. An adapter needs none of it, and handing it
over makes every future rail a place where that data can leak into someone else's
logs.

**No float arithmetic crosses this boundary.** A rail that quotes decimal strings
is the adapter's problem to convert, at the adapter, where that rail's precision
is known.

## 5. Normalized results

**`SUBMITTED` is not `PAID`.** A submission result may never claim `PAID` — the
validator refuses it rather than trusting an adapter not to make the claim. A
rail accepting a request has settled nothing; between acceptance and settlement
sit insufficient network fees, rejected broadcasts and compliance holds.

| Result | Fields |
|---|---|
| Submission | `outcome`, `operationId`, `provider`, `providerReference`, `submittedAt` |
| Lookup | `outcome`, `operationId`, `providerReference`, `providerTxId`, `observedAt`, `failureCode` |
| Status | `outcome`, `providerReference`, `providerTxId`, `observedAt`, `failureCode` |

**Raw provider data is not carried.** None of the three shapes has a field for
it, and the validators **refuse unknown keys** rather than dropping them. A rail's
raw response carries balances, account identifiers, sometimes a beneficiary's
name — data the platform has nowhere safe to put. An adapter may log its own raw
response at its own boundary under its own retention rules; it may not hand it
across this line.

**A `PAID` lookup requires both halves of the rail identity** — `providerReference`
*and* `providerTxId`. A `PAID` answer nobody can reconcile against a rail
statement is not a confirmation. The recovery worker already applies this rule;
stating it in the contract means a future adapter cannot weaken it.

**Timestamps: ISO-8601 UTC, millisecond precision, `Z` suffix.** One format,
enforced by `isContractTimestamp()`. Not epoch numbers — a number cannot say
whether it is seconds or milliseconds, and an adapter that guesses wrong is off by
a factor of a thousand.

## 6. Error taxonomy

Nine provider-neutral codes, classified into three dispositions — three genuinely
different questions about whether money moved.

| Disposition | Codes | Produces |
|---|---|---|
| `DETERMINISTIC_REJECTION` | `NOT_IMPLEMENTED`, `INVALID_REQUEST`, `DESTINATION_REJECTED`, `COMPLIANCE_REJECTED` | `FAILED` |
| `RETRYABLE` | `UNAVAILABLE`, `AUTH_FAILED`, `RATE_LIMITED` | `UNKNOWN` |
| `AMBIGUOUS` | `TIMEOUT`, `UNKNOWN` | `UNKNOWN` |

**`TIMEOUT` is `AMBIGUOUS`, not `RETRYABLE`, and the distinction is the point.**
"Retryable" would be an instruction to send again, and sending again after a
timeout is how one withdrawal becomes two transfers. A timeout buys a **lookup**,
never a resubmission.

`AUTH_FAILED` and `RATE_LIMITED` are retryable because both are refusals *at the
door* — nothing was acted on. A timeout is different: the door may have opened.

`outcomeForFailure()` **has no branch returning `FAILED` for an ambiguous
disposition, and takes no second argument that could select one.** An
unrecognised code returns `UNKNOWN` — a failure the taxonomy has never seen is
not evidence that nothing was sent.

`NOT_IMPLEMENTED` is **re-exported** from `payoutProvider.js`, so the string the
null rail throws and the code the taxonomy names are provably identical.

## 7. Idempotency

```
operationId = withdrawals.id
```

Migration 012 §6, unchanged: **one withdrawal, one payout operation, forever.**

The contract **mints no identifier** — no `randomUUID`, no `Date.now`, no hash.
An identity generated at send time would not survive a crash before the response,
which is the exact scenario the recovery worker exists for. The request carries
exactly one operation identity field and the contract's executable source
contains no `payoutId`, `providerIdempotencyKey` or `externalOperationId`.

**A future adapter must** map `operationId` onto the provider's own idempotency
identity, such that:

- the same `operationId` never creates two payouts;
- the mapping is deterministic and survives a restart;
- an unknown outcome is resolvable from `operationId` alone.

**No researched provider is claimed to satisfy this.** CP182b recorded which do
and do not, and several do not. That evidence is in
`docs/CP184_COMPLIANCE_EVIDENCE_INTAKE.md` §4 and remains `INSUFFICIENT_EVIDENCE`
pending written answers.

## 8. Unknown-outcome handling

**A submit timeout is not a failure.**

```
UNKNOWN → lookup(operationId) → PAID / FAILED / REVIEW_REQUIRED
```

1. The platform records the operation as in-flight under existing state-machine
   policy — the claim is committed *before* the call, which is why migration 012
   wrote `SUBMITTING` before any rail existed.
2. Recovery asks `lookup(operationId)` and nothing else.
3. `PAID` requires terminal provider evidence with both identity halves.
4. `FAILED` requires explicit terminal failure evidence.
5. Unresolved ambiguity becomes `REVIEW_REQUIRED`, **where the funds stay
   locked** (012:43–48). Returning them to a user whose payout may have landed
   pays twice.

`PayoutRecoveryWorker.js` was **not modified.** It already implements exactly
this, including the CP181a retry ceiling. CP185 asserts the contract in tests
rather than changing the worker.

## 9. Destination boundary

The contract accepts `destinationId` and **nothing else**. It has no field for an
address, memo, tag, IBAN or account, and a malformed `destinationId` is refused
as `DESTINATION_REJECTED` rather than a generic error.

An address supplied *instead of* a `destinationId` does not satisfy the request —
it is refused, not ignored. Ignoring it would let a caller believe it had been
honoured.

The contract **reads no destination row.** Resolving an id into whatever a
particular rail wants is the adapter's job, at the adapter's boundary, from a row
it reads itself. Migration 013 chose a table over columns precisely so the
address lives in exactly one place, and CP182c kept it out of `withdrawals`.

**No destination HTTP route was added.** There are still zero.

## 10. Network boundary

```
PRODUCTION_USDT_NETWORK = UNSELECTED
```

> ### THE CLIENT MUST NEVER CHOOSE THE PRODUCTION PAYOUT NETWORK.

Network is **provider and compliance configuration**, not client authority. The
derivation rule is unchanged from CP158 §6, CP182b and CP184:

```
provider approval → provider-supported networks → legal acceptance
  → one production network → destination validation → payout adapter
```

`NETWORK_UNRESOLVED` is a **refusal, not a default**. It is not a chain, no
adapter may treat it as one, and `isLiveSubmittable()` returns `false` for any
request still carrying it — which is why a test fixture can never become a
production payout by being passed somewhere else. The contract names no chain at
all; `PayoutProviderContractTest` D2 pins that.

### Unresolved provider-specific concerns, carried forward

- **`USDT.BEP20` decimal semantics differ across researched providers** — 18
  decimals at two of them versus 6 elsewhere. This platform's money is integer
  minor units; a precision mismatch on a payout path is a money defect.
- **`USDT0` and other bridged variants must not be silently treated as native
  USDT.** They are a different asset with a similar name.
- **An EVM address shape does not identify the network.** A `0x…` address is
  valid on many chains and they cannot be told apart by inspection.
- **Sending to the wrong network can be irreversible.** CP158 §6: *"irreversible
  and unrecoverable. No provider refunds it."*

## 11. Mock provider

`server/tests/support/MockPayoutProvider.js` — **test-only, and placed there
deliberately.**

CP185's brief offered `server/payments/MockPayoutProvider.js` or *"another
clearly named mock implementation"*. The second option was chosen because
`payoutProvider.js` already records why a stub is dangerous:

> *"A stub that returned a fabricated success would be the single most dangerous
> object in this repository: every caller above it would record a payout that
> never happened, and the withdrawal would reach PAID with a made-up identifier."*

This object **is** that stub. Placing it under `server/tests/` makes the
production safety count structural rather than conditional: there is no
"excluding the mock" clause in §12, because there is nothing in production to
exclude.

**It cannot become the production provider.** Three independent reasons:

1. `resolveProvider()` takes no argument, reads no environment, and has no branch
   returning anything but `NullPayoutProvider`.
2. Production would need an import crossing from `server/payments/` into
   `server/tests/` — a line that cannot be written by accident or set by config.
   Asserted by N1, which walks all of `server/` excluding `tests/`.
3. The factory **throws** when `NODE_ENV === "production"`.

It performs no network I/O, holds no credential, opens no database client, writes
no ledger row, moves no balance, creates no timer, and performs no transition. Its
default lookup answer is `UNKNOWN`, not `PAID` — a mock that defaulted to success
would make every carelessly-written test assert a settlement.

Scenarios: `SUBMIT_ACCEPTED`, `SUBMIT_REJECTED`, `SUBMIT_TIMEOUT`, `LOOKUP_PAID`,
`LOOKUP_FAILED`, `LOOKUP_UNKNOWN`, `THROW`.

## 12. Production safety gate

Verified after CP185, comment-stripped, `server/tests/` excluded:

```
provider.submit( executable calls   0
outbound payout HTTP                0
payout credentials                  0
payout API keys                     0
payout provider initialization      0
reapPayouts production callers      0
public destination routes           0

WITHDRAWAL_SEND_IMPLEMENTED         false
creationAllowed (production)        false
resolveProvider()                   NullPayoutProvider
resolveProvider().implemented       false
isSendAvailable()                   false
```

**CP185 added no import of the contract into the production payout path.**
`PayoutRecoveryWorker.js`, `WithdrawalService.js` and
`WithdrawalSettlementService.js` do not reference it. The contract is a
specification; wiring it is a later checkpoint's explicit decision, pinned by M7.

## 13. Accounting invariants

**Unchanged. The CP160 model is locked and CP185 did not touch it.**

| State | available | locked | ledger |
|---|---|---|---|
| `RESERVED` | −x | +x | none |
| `SUBMITTING` | — | — | none |
| `SUBMITTED` | — | — | none |
| `REVIEW_REQUIRED` | — | — | none |
| `PAID` | **unchanged** | −x | one negative `WITHDRAW` row |
| `FAILED` | +x | −x | none |
| `CANCELLED` | +x | −x | none |

Proof is by two routes. **Structural:** `WalletService.js`,
`WithdrawalSettlementService.js`, `LedgerReconciliation.js` and all three
migrations are byte-for-byte identical (§14), and the contract imports none of
them, issues no SQL, opens no transaction and does no arithmetic on money.
**Behavioural:** the suites that own the model — `WithdrawalAccountingTest`,
`WithdrawalCancelTest`, `ReconciliationWiringTest` — are unchanged in substance
and pass.

## 14. Future provider adapter requirements

When the external gates clear, an adapter must:

1. Implement `submit`, `lookup`, `status` and satisfy `implementsContract()`.
2. Accept only the normalized request; never a withdrawal row.
3. Map `operationId` to the provider's idempotency identity, deterministically
   and permanently.
4. Resolve `destinationId` itself, at its own boundary.
5. Return only normalized results; never carry a raw payload across.
6. Classify every provider error into the taxonomy, and **never** map an
   ambiguous outcome to `FAILED`.
7. Call `isLiveSubmittable()` before its first real call.
8. Authenticate its own callbacks — CP182b found nine distinct signature schemes
   across ten providers, including RSA/JWKS and Ed25519. **An outbound request
   signer does not exist in this repository**, and several providers require one.
9. Supply a reconciliation export comparable against `withdrawals` (CP158 §11.3).
10. Never write a balance or a ledger row. Money moves through `WalletService`
    only, reached via `WithdrawalSettlementService`.

## 15. Unresolved compliance dependencies

All external, all unchanged by CP185:

1. **Legal characterisation** — skill vs chance, per jurisdiction. Counsel
   required. Blocks everything below.
2. **Licence path** — no jurisdiction or regulator selected.
3. **Provider written approval** — zero providers contacted; three answered no in
   published binding terms.
4. **Fee treatment** — `FEE_POLICY_STATUS = UNRESOLVED`. Model A vs Model B
   changes the ledger row and the conservation arithmetic, and must be settled
   before any payout migration.
5. **Network** — derived from 3, never chosen independently.
6. **Player KYC / AML / sanctions screening / geofencing** — none implemented.
7. **Provider reconciliation export** — a uniform gap across all ten researched
   providers.

---

*CP185. A contract and a mock. No provider selected, no network selected, no real
payout implemented, no production behaviour changed.*
