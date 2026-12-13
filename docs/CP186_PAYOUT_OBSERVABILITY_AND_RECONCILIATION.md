# CP186 — Payout Observability and Reconciliation Readiness

> ## OBSERVABILITY IS NOT ACCOUNTING.
> ## OBSERVABILITY DOES NOT AUTHORIZE MONEY MOVEMENT.
> ## CP186 DOES NOT APPROVE A PROVIDER OR NETWORK.

`WITHDRAWAL_SEND_IMPLEMENTED` remains `false`. `resolveProvider()` returns
`NullPayoutProvider`. **No migration was added.** Nothing in this repository can
cause funds to leave the platform.

---

## 1. Objective

When a rail eventually exists and a payout goes wrong at 3am, the questions an
operator asks are: *which withdrawal, what state, when, caused by what, driven by
whom, against which provider identity, and has anyone looked at it yet.*

Today those questions have no answers beyond a row in `withdrawals` and a wallet
balance. CP186 builds the model that answers them — and, more importantly, fixes
now what that model may **never** carry, while there is no incident creating
pressure to log "just one more field".

**What CP186 is:** a pure event and discrepancy model, injectable sinks, a test
recorder, and 91 assertions.
**What CP186 is not:** a provider, a network, a credential, a migration, a route,
or any change to production behaviour.

## 2. Event vocabulary

Twelve observations. Nothing else is an event.

```
WITHDRAWAL_RESERVED        PAYOUT_PAID
WITHDRAWAL_CANCELLED       PAYOUT_FAILED
PAYOUT_SUBMITTING          PAYOUT_REVIEW_REQUIRED
PAYOUT_SUBMITTED           PAYOUT_RECOVERY_ATTEMPT
PAYOUT_LOOKUP              PAYOUT_RECOVERY_EXHAUSTED
RECONCILIATION_DISCREPANCY RECONCILIATION_RESOLVED
```

Each is named for a state or operation that **already exists**. There is no event
for a transition the state machine does not define, and adding one would be
inventing a financial state in the one file forbidden to have an opinion about
them.

**An event is a note that something was seen.** It is not a transaction, not a
state, and not permission for either. `WithdrawalStateMachine` remains the only
authority on what may move where; `WithdrawalSettlementService` remains the only
thing that moves it; `wallet_transactions` remains the only record of money that
moved. If an event and the `withdrawals` table ever disagree, **the table is
right and the event is a bug.**

## 3. Event schema

Fourteen fields, always present, unknown fields **refused rather than dropped** —
dropping would let a caller believe a field was carried.

```
eventId  eventType  occurredAt  withdrawalId  userId
previousState  nextState  actor  provider  providerReference
providerTxId  attemptCount  correlationId  metadata
```

Validation refuses: an unknown `eventType`; a malformed `withdrawalId`; a
timestamp that is not ISO-8601 UTC with millisecond precision; a state the
machine does not define (`"SETTLED"`, `"HELD"`); an unknown actor; a negative or
fractional `attemptCount`. Events and their metadata are **frozen**.

`previousState`/`nextState` are validated against `WITHDRAWAL_STATE` itself — an
event naming a state nobody can be in is a lie that would survive in a log
forever.

## 4. Event identity

**Two identities, and they are not the same one.**

| | |
|---|---|
| `withdrawals.id` | the **payout operation** identity. One per withdrawal, forever (migration 012 §6). CP185 locked it; CP186 adds no second. |
| `eventId` | an **observation** identity. Many per withdrawal, because a withdrawal is observed many times. |

An `eventId` *contains* a `withdrawalId`; it does not replace one.

```
withdrawal::<withdrawalId>::<EVENT_TYPE>
withdrawal::<withdrawalId>::<EVENT_TYPE>::<attemptCount>   ← attempt-scoped
```

**Why not `randomUUID()`.** Because the same logical observation can be emitted
twice: a process dies after observing "attempt 4" and before committing what came
next, the sweep runs again, attempt 4 is seen a second time. With a random id
that is two rows and an operator counting attempts gets five. With a
deterministic id it is one row, and a sink drops the duplicate knowing nothing
about payouts. `Date.now()` has the same defect.

`PAYOUT_LOOKUP`, `PAYOUT_SUBMITTING` and `PAYOUT_RECOVERY_ATTEMPT` are
attempt-scoped, and an attempt-scoped event **without** an `attemptCount` is
refused rather than defaulted — defaulting would collapse every attempt into one
id, the exact failure the scoping exists to prevent.

## 5. Actor model

The three actors that can *transition* are the state machine's **own strings**,
referenced not copied:

```js
EVENT_ACTOR.OWNER    === TRANSITION_ACTOR.OWNER
EVENT_ACTOR.WORKER   === TRANSITION_ACTOR.WORKER
EVENT_ACTOR.OPERATOR === TRANSITION_ACTOR.OPERATOR
```

A user cancelling is `OWNER`, not `USER`, because that is what the state machine
calls them. Renaming it here would give one actor two names and guarantee a future
query misses half its rows — so `"USER"` is **refused** as an actor value.

`PROVIDER` and `SYSTEM` are **observation-only**: a rail never performs a
transition (it supplies evidence; the settlement service decides), and `SYSTEM`
covers observations no actor caused, such as a reconciliation sweep. Neither
appears in `TRANSITION_ACTOR`, and `OBSERVATION_ONLY_ACTORS` states that so a test
can prove it.

## 6. Event sink

Injectable. **The production default records nothing.**

```js
NullPayoutEventSink   { record, recordMany }   // validates, then discards
NullPayoutAlertSink   { alert }                // signals nowhere
```

**Why a no-op and not an in-memory buffer:** a buffer in production is an
unbounded array nobody empties, on a process meant to run for weeks. A no-op is
honest — CP186 builds the model and the seam; where events actually go is a
deployment decision nobody has made.

The **recording** sink lives in `server/tests/support/RecordingPayoutSinks.js`,
where it cannot become production by accident — the same reasoning that placed
CP185's mock provider under `server/tests/`. It drops duplicate `eventId`s and
counts them, and it does **not throw** on one: at-least-once delivery makes
duplicates normal, and an operational recorder that crashed on one would take
down the thing it is watching.

**No sink takes a database client, opens a transaction, or touches a wallet.**

## 7. Discrepancy model

Twelve fields, unknown fields refused:

```
discrepancyId  discrepancyType  withdrawalId  userId  detectedAt
expected  observed  severity  status  source  correlationId  metadata
```

`discrepancyFromReconciliation()` normalizes one `reconcileWallets()` finding.
Two deliberate decisions:

- **`actual` → `observed`.** The reconciler emits `actual`; this model's field is
  `observed`. The mapping happens once, at the boundary, rather than leaving two
  names for one figure loose in the codebase. **The reconciler is unchanged.**
- **The aggregates are dropped.** `AVAILABLE_MISMATCH` findings also carry `head`
  and `holding`; `LOCKED_MISMATCH` carries `escrow` and `reserved`. Those are
  wallet aggregates. They stay in the reconciler's own report, where an operator
  with database access reads them — they do not ride into a record that may end
  up in a ticket.

`expected` and `observed` **are** sanctioned first-class fields: a mismatch
cannot be described without the two figures that mismatch. That is not licence to
put balances in `metadata`, and the metadata guard still refuses them there.

## 8. Severity and lifecycle

```
INFO   WARNING   CRITICAL
OPEN → ACKNOWLEDGED → RESOLVED
```

All five reconciler codes are classified, and the map is proved **total and
exact** over `RECONCILIATION_CODES` by the test. An **unclassified** code is
`CRITICAL`, not `INFO` — a finding nobody has triaged is the last thing that
should be quiet.

> **A severity is descriptive, never a trigger.** `CRITICAL` means *wake
> someone*. It does not refund, settle, cancel, or mark anything `PAID` or
> `FAILED`, and there is no function in this module that could. `severityFor()`
> returns a string.

The lifecycle is **one-way**. A resolved discrepancy is not reopened — a new
detection produces a new record with its own `detectedAt`, because *"when did we
see this"* is the question an incident review asks, and an edited record cannot
answer it.

**Only an `OPERATOR` may acknowledge or resolve** — and **no operator surface
exists.** There is no admin role in this codebase; `tournament.routes.js` refused
to invent one, CP180.4.1 refused again for withdrawal review, and CP186 refuses a
third time. `OPERATOR` is named so the model can say which action *would* need
one, rather than leaving it apparently open.

**Unresolved boundary:** an authenticated operator workflow does not exist.
Acknowledging and resolving are therefore modelled and unreachable. Building that
surface is a separate checkpoint with its own authorization review.

## 9. Alert boundary

```
RECONCILIATION DISCREPANCY → OPERATIONAL SIGNAL     ✓
RECONCILIATION DISCREPANCY → MONEY ACTION           ✗
```

No email, no chat, no webhook, no outbound HTTP, no credential. CP186's
requirement is the **seam**, not the destination.

## 10. Recovery observability

**`PayoutRecoveryWorker.js` was not modified. It is byte-identical.**

Threading a sink through it would have meant editing the one file whose behaviour
CP186 is forbidden to change, for a caller that does not exist — the worker is
still unwired, and nothing in production calls `reapPayouts`.

Instead the model consumes the summary the worker **already returns**:

- `observeRecoverySummary(summary, { occurredAt })` → frozen counts, or `null`.
  A sweep is not a withdrawal: it has no `withdrawalId`, and `buildPayoutEvent`
  requires one, so a sweep is reported as counts rather than a fabricated event.
- `recoveryAttemptEvent({ withdrawalId, attemptCount, exhausted })` → the
  per-withdrawal event, `PAYOUT_RECOVERY_ATTEMPT` or `PAYOUT_RECOVERY_EXHAUSTED`,
  actor `WORKER`.

The worker does not know this module exists, cannot be made a production caller
by it, and its **twelve-attempt ceiling and two recoverable states are asserted
unchanged**.

## 11. Provider-contract observability

Every CP185 outcome is representable, and the two distinctions that matter are
preserved and asserted:

```
SUBMITTED ≠ PAID          a rail accepting a request has settled nothing
UNKNOWN   ≠ FAILED        funds stay locked; returning them pays twice
```

`UNKNOWN` maps to `PAYOUT_REVIEW_REQUIRED` — never to `PAYOUT_FAILED`. No
provider-specific result type was added; no rail is named anywhere.

## 12. Privacy and secret rules

Metadata is **bounded** (max 8 keys, 40-char keys, 200-char values, scalars only —
a nested object is an unbounded document wearing a small name) and swept on both
**key** and **value**.

| Refused | Examples |
|---|---|
| Credentials | `apiKey`, `api_key`, `secret`, `password`, `token`, `bearer`, `authorization`, `privateKey`, `mnemonic`, `seedPhrase`, `signature` |
| Raw provider payloads | `raw`, `rawResponse`, `payload`, `body`, `response`, `request` |
| Destination detail | `address`, `destination`, `memo`, `tag`, `iban`, `account` |
| Wallet balances | `balance`, `available`, `locked`, `available_balance`, `amount` |
| By **value**, under any key name | long hex / EVM-shaped addresses, `Bearer …`, Basic auth, JWTs, `-----BEGIN … PRIVATE KEY-----` |

The value sweep is belt-and-braces: a caller who names the key `note` and puts a
private key in it defeats the key list, and the value patterns catch them.

**These tests are behavioural, not lexical.** Per CP186's brief, the suite
*constructs* events carrying a real-shaped JWT, a private-key block, an
EVM-shaped address and a bearer header, and asserts refusal. The one static sweep
that remains runs over **executable** source with the guard tables removed — the
`FORBIDDEN_KEY` list necessarily *contains* the words it forbids, and a scanner
that fired on it would be firing on the code that exists to stop them. That
removal is itself proved to have happened, so the sweep cannot pass by scanning
nothing.

`provider`, `providerReference` and `providerTxId` **are** first-class fields:
they are the rail identity an operator reconciles against, not a secret.

## 13. Accounting boundary

**The CP160 model is untouched.**

| State | available | locked | ledger |
|---|---|---|---|
| `RESERVED` | −x | +x | none |
| `SUBMITTING` / `SUBMITTED` / `REVIEW_REQUIRED` | — | — | none |
| `PAID` | **unchanged** | −x | one negative `WITHDRAW` row |
| `FAILED` / `CANCELLED` | +x | −x | none |

Proven structurally: `WalletService.js`, `WithdrawalSettlementService.js`,
`LedgerReconciliation.js`, `EscrowService.js` and all migrations are
byte-for-byte identical, and the observability module imports **exactly one**
module — the state machine — so its transitive surface is knowable by inspection.

It deliberately does **not** import `LedgerReconciliation`, even though it
classifies that file's codes: `LedgerReconciliation.js` imports a pool from
`config/database.js` and **builds it at module load**. CP179.1 is the checkpoint
that learned what import-time pool construction costs. A module claiming to touch
no database must not reach one by transitivity either. The cost — five code
strings written out — is paid back in the test, which *can* import the reconciler
and proves the two provably agree.

## 14. Production safety gate

Comment-stripped, guard tables removed, `server/tests/` excluded:

```
provider.submit( executable calls   0     provider initialization       0
outbound payout HTTP                0     reapPayouts prod callers      0
payout credentials                  0     public destination routes     0
payout API keys                     0     production imports of mocks   0

WITHDRAWAL_SEND_IMPLEMENTED  false        resolveProvider()  NullPayoutProvider
creationAllowed (production) false        isSendAvailable()  false
```

## 15. Database decision

**No migration was added, and none is proposed for CP186.**

Per Phase 15, the in-memory/test sink is sufficient for the model, the seam and
the tests. Everything CP186 asserts is provable without persistence.

> **Persistent event storage requires a separate reviewed migration checkpoint.**

The design questions that checkpoint must answer — and which are exactly why it
should not be smuggled in here: retention period for operational evidence
containing user ids; whether an append-only `payout_events` table is a table or a
log shipper's job; index strategy for "everything about withdrawal X"; and the
hard one — how a table of payout observations is prevented from becoming a second
accounting ledger that someone later reconciles against.

## 16. Unresolved external and provider dependencies

Unchanged by CP186, all external:

1. **Legal characterisation** — skill vs chance, per jurisdiction. Counsel
   required. Blocks everything below.
2. **Licence path** — no jurisdiction or regulator selected.
3. **Provider written approval** — zero contacted; three published refusals
   (CP184 §4).
4. **Fee treatment** — `FEE_POLICY_STATUS = UNRESOLVED`.
5. **Network** — `PRODUCTION_USDT_NETWORK = UNSELECTED`, derived from 3.
6. **Player KYC / AML / sanctions screening / geofencing** — none implemented.
7. **Operator authorization surface** — required before a discrepancy can be
   acknowledged or resolved by anyone (§8).
8. **Provider reconciliation export** — a uniform gap across all ten researched
   providers; without it the discrepancy model has only internal sources.

---

*CP186. An operational record model and two sinks. No provider selected, no
network selected, no migration, no real payout, no production behaviour changed.*
