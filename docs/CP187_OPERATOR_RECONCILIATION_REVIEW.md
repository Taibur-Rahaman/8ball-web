# CP187 — Operator Reconciliation Review

> ## OPERATOR REVIEW IS NOT MONEY AUTHORITY.
> ## RECONCILIATION REVIEW CANNOT MOVE FUNDS.

`WITHDRAWAL_SEND_IMPLEMENTED` remains `false`. `resolveProvider()` returns
`NullPayoutProvider`. **No migration. No HTTP route. No operator is provisioned.**

---

## 1. Authority discovery

CP187 began by looking for an existing authorization mechanism. **There is none.**

| Looked for | Found |
|---|---|
| `role` column on `users` | **No.** Migration 000 defines `id, username, email, password_hash, avatar, level, exp, rating, country, status, last_login_at, created_at, updated_at` — and nothing else. No migration through 014 adds one. |
| Role claim in the access token | **No.** `AuthService._signAccessToken` signs exactly `sub` and `username`. |
| Authorization middleware | **No.** `authenticate.js` sets `req.userId` and `req.username` and calls `next()`. Nothing else checks anything. |
| Privileged user records | **No.** |
| Permission model | **No.** |
| Admin/operator role | **No.** Every `admin`/`operator`/`role` hit in `server/` is prose in a comment, a game-engine "privileged method", or the `Permissions-Policy` header. |

**`authenticate` establishes *who you are*. Nothing in this codebase has ever
established *what you may do*** — because until CP186 identified the gap, nothing
needed it.

The actor vocabulary that *does* exist is `TRANSITION_ACTOR = {OWNER, WORKER,
OPERATOR}` in `WithdrawalStateMachine.js`. CP186 imported it into `EVENT_ACTOR`.
CP187 imports `EVENT_ACTOR.OPERATOR` as `REVIEW_ACTOR`. **One vocabulary, three
files deep, no copies.**

## 2. Operator identity and 3. the authorization boundary

`server/reconciliation/ReconciliationAuthority.js` — the smallest boundary that
does the job, and it is **fail-closed**.

```js
export const RECONCILIATION_OPERATORS = Object.freeze([]);   // grants nobody
```

`isReconciliationOperator()` therefore returns `false` for **every user id in
existence, including every authenticated one**. `describeReviewPosture()` reports
`provisioned: false`.

That is not a placeholder standing in for a real system — it is the honest state.
CP186 recorded that no operator surface exists; CP187 does not get to invent one
by declaring an array non-empty.

**Why no environment variable.** This file reads no environment, and that is
load-bearing. `config/payments.js` records the reasoning for
`WITHDRAWAL_SEND_IMPLEMENTED` and it transfers exactly: an env var makes authority
depend on a string being present in a file nobody reads, and the failure is silent
and one-directional. `payoutProvider.js` refuses an environment-selected rail for
the same reason, and `PaymentSecurityScannerTest` F4c pins that refusal.

**Why not a hardcoded user id.** `tournament.routes.js` refuses to invent an admin
role because *"a hardcoded user id, an env var, a magic header — would be a fake
authorization system guarding real payouts"*. CP180.4.1 refused again. The list is
empty for that reason, not populated with somebody's UUID.

**Identity can only come from the server.** The check takes a user id a caller
obtained from `req.userId`, set by `authenticate.js` from a **verified** bearer
token. There is no parameter for a role, claim, header or body field.

**The signature split is the mechanism, not a convention:**

```js
acknowledgeDiscrepancy(actorId, options, authority)
resolveDiscrepancy(actorId, options, authority)
```

`actorId` is **first and separate**; `authority` is **third and separate**. My
first draft took a single options object — and a route written as
`acknowledgeDiscrepancy({ ...req.body, actorId: req.userId })` would then have let
a client supply `authority: { operators: [myOwnId] }` and grant itself review
rights. The body cannot beat `actorId` (set after the spread), but it could beat
the thing that decides whether `actorId` means anything. Splitting them makes that
**unwritable** rather than merely discouraged — the same shape `reserveWithdrawal`
uses: *"req.userId FIRST and separately. The body never gets a vote."*

**Prototype hardening.** Membership is `Array.includes` with exact string
comparison over a frozen array — not a property lookup. `"__proto__"`,
`"constructor"`, `"prototype"`, `"toString"` are ordinary strings that are simply
not in the list. A non-array `operators` value is refused outright, so an object
with a polluted prototype grants nothing. CP167 recorded what
`MAP[key] || FALLBACK` does; this shape cannot do it.

**Proportionality, stated plainly.** The two operations this gates are *"a human
has seen this"* and *"a human has dealt with this"*. A failure of this boundary
leaks the ability to annotate an operational record. That is why a minimal
boundary is proportionate here and would not be for a payout.

## 4. Discrepancy lifecycle

**CP186 owns it.** `canTransitionDiscrepancy` is imported, not restated. The
service asks; it does not decide.

```
OPEN → ACKNOWLEDGED       OPEN → RESOLVED       ACKNOWLEDGED → RESOLVED
RESOLVED → (nothing)
```

**`OPEN → RESOLVED` is allowed.** CP187's brief said not to permit it *"unless
CP186's actual existing lifecycle explicitly permits it"* — and CP186's
`STATUS_MOVES` explicitly does. My first test asserted a refusal and **failed**;
the assertion was wrong, not the code. Adding a stricter table in CP187 would have
been exactly the second lifecycle Phase 3 forbids. The behaviour is also right on
its own terms: an operator who investigates and closes in one sitting should not
perform a ceremonial acknowledgement first. What the lifecycle protects is the
**one-way** property, and nothing reopens.

**Repeated actions are refused, not idempotent.** `ACKNOWLEDGED → ACKNOWLEDGED`
is not a legal move, and refusing is the honest answer to *"somebody already did
this"* — a fact the second operator should see rather than have hidden behind a
success.

## 5. Review notes

Optional. A human is not made to justify having looked at something.

| Rule | Behaviour |
|---|---|
| Length | ≤ 500 chars, **refused not truncated** — truncating silently changes what a human wrote |
| Whitespace | runs collapsed to single spaces; a note is one line of prose |
| Markup | `< > &# javascript: data:text/html` **refused, not escaped** |
| Type | strings only — no arbitrary JSON |
| Secrets | swept by **CP186's `checkMetadata`**, reused rather than duplicated |

**Why reject markup rather than escape it.** Escaping is a promise about every
future consumer: the dashboard that renders it, the alert that emails it, the CSV
an accountant opens. There is no legitimate reason for a note about a balance
mismatch to contain a tag, and refusing is the only guarantee that holds whatever
reads it later.

**The secret sweep is CP186's, not a second one.** `checkMetadata` already refuses
bearer tokens, JWTs, private-key blocks, long hex and EVM-shaped addresses **by
value under any key name**. Wrapping the note and handing it to that function
reuses one vocabulary instead of growing a second list that drifts. Both the head
and the **tail** are swept — a secret does not become safe by being pasted after
200 characters of prose.

## 6. Audit record

Nine fields, frozen: `auditId, discrepancyId, action, actorId, occurredAt,
previousStatus, nextStatus, correlationId, note`.

`auditId` is deterministic (`review::<discrepancyId>::<ACTION>`) for CP186's
reason: a replayed action is the same row, not a second one.

> **This audit record is not a financial ledger and must never be used as an
> accounting source.** It carries no amount, balance, currency, wallet,
> withdrawal id or ledger reference — asserted by test S1. It records that a named
> human moved an operational record from one status to another at a time. There is
> nothing in it to reconcile with.

## 7. Persistence decision

**No migration was added.**

CP187's discovery: the 14 migrations create `users, refresh_tokens, wallets,
wallet_transactions, escrows, matches, match_players, tournaments,
tournament_players, payment_events, deposit_intents, withdrawals,
withdrawal_destinations` — **no discrepancy table and no audit table.** A
discrepancy today is an object built in memory by a reconciliation run and
discarded when the call returns.

> **CP187 establishes the authorization and service contract. Durable discrepancy
> persistence requires a separately reviewed migration checkpoint.**

That checkpoint must answer: retention for operational evidence containing user
ids; whether an audit table is a table or a log shipper's job; the conditional-write
index for the compare-and-set below; and the hard one — how a table of discrepancy
decisions is prevented from becoming a second accounting source someone later
reconciles against.

**An in-memory array pretending to be that storage was deliberately not written.**
It would be a database with no durability, no isolation and no second process, and
the first thing it would teach a reader is that discrepancies persist. Test Z6
asserts the service holds no module-level mutable state.

## 8. HTTP boundary — pending

**No route was added.** `server/routes/` still holds exactly 9 files.

Per Phase 8's own fallback: with no durable storage there is nothing for
`GET /api/reconciliation/discrepancies` to list and nothing for an acknowledge
route to load. A route would have to invent a store to be useful, which is the
thing Phase 9 forbids.

When persistence lands, the route shape is already determined by the service:
authenticate → `authorizeReconciliationReview(req.userId)` → load record → call
the service with `req.userId` as the **separate first argument** → return the
sanitized record. The client supplies a discrepancy id and optionally a note. It
never supplies an actor, an operator id, or an authority.

## 9. Concurrency

`expectedStatus` is **required**. The action proceeds only if the supplied record
is still in the status the caller believed it was in; a second operator holding a
stale copy is refused with `STALE_DISCREPANCY_STATE` rather than overwriting a
newer decision. Omitting it is not a wildcard.

With no durable storage this is enforced against the record the caller passed,
which makes it a **contract rather than a guarantee** — and the contract is
deliberately the shape a durable implementation needs:

```sql
UPDATE ... WHERE discrepancy_id = $1 AND status = $expected
```

the same conditional-write idiom every terminal write in this repository already
uses. The persistence checkpoint implements it; it does not redesign it.

## 10–12. Security, privacy, money-movement

Behavioural, not lexical. The tests **construct** calls carrying `operatorId`,
`actorId`, `userId`, `actor`, `role`, `isAdmin` and `authority` in every position a
caller controls, and assert refusal; and notes containing real JWTs, private-key
blocks, EVM addresses, `<script>`, `javascript:` and `data:text/html`.

**Money-movement proof** — static over comment-stripped source, plus behavioural:

```
settlement/wallet/escrow/provider/database imports   0   (T1, with injected violation)
total imports                                        2   (observability + own authority)
refund/settle/cancel/release/withdraw/payout         0   (U1, with injected violation)
transitionWithdrawal / cancelWithdrawalForOwner      0   (V1)
wallet balance references                            0   (W1)
ledger rows / any SQL / any transaction              0   (X1, with injected violation)
provider calls / outbound HTTP                       0   (Y1)
process.env in either module                         0   (Y2)
```

And behaviourally (Y3): a successful review returns **only** `{success,
discrepancy, audit}` — no money handle of any kind.

## 13. Production withdrawal gate

```
WITHDRAWAL_SEND_IMPLEMENTED  false        resolveProvider()  NullPayoutProvider
creationAllowed (production) false        isSendAvailable()  false
routes/ files                9  (unchanged)
migrations                   14 (unchanged)
```

## 14. Unresolved deployment and provisioning dependency

**No operator is provisioned, and populating `RECONCILIATION_OPERATORS` is not the
approved mechanism** — it is the seam a reviewed mechanism replaces.

A real mechanism needs a decision this checkpoint deliberately did not make:

- **Where operator identity lives.** A `role` column on `users` (simple, but puts
  a privilege flag on the same row a registration endpoint writes), or a separate
  operator table with its own provisioning path (more surface, better separation).
- **How it is granted and revoked**, by whom, and with what audit trail — a
  privilege grant is itself an event worth recording.
- **Whether operators authenticate through the same token path as players.** A
  shared token means one stolen player session shape is also the operator session
  shape.
- **Whether review requires a second factor**, given it will eventually sit
  alongside withdrawal review (`REVIEW_REQUIRED → PAID/FAILED`), which **is**
  money authority and is still deferred.

Carried from earlier checkpoints, unchanged: legal characterisation, licence path,
provider written approval, fee treatment, network selection, player KYC/AML/
sanctions screening/geofencing, and a provider reconciliation export.

---

*CP187. An authority boundary and two operational actions. No provider, no
network, no credentials, no migration, no route, no money movement.*
