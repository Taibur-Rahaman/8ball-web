# CP264 — Webhook Replay & Delivery-Safety Contract

**STATUS: BLOCKED — REPLAY/DELIVERY INTEGRITY GAP**

CP264 set out to determine what replay and delivery safety can
be *proven* from the existing system. It proved most of it. It
also found a concrete, reachable defect on the delivery path,
and the brief is explicit about what happens then: identify the
exact defect and stop before adding speculative mechanisms.

CP264 changed **no production code** and added **no migration**.

---

## THE DEFECT

**Concurrent duplicate deliveries of one identity permanently
deadlock the database pool, at a threshold of exactly the pool
size.**

`ingestPaymentEvent` takes a client from the pool:

```js
const client = await db.connect();
```

and, on the DUPLICATE path, reads the existing row back with a
**second acquisition from the same pool**:

```js
} catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    if (error.code === UNIQUE_VIOLATION && ...) {
        const existing = await db.query(`SELECT id, status ...`);
```

while the first client is still held. It is released in the
`finally`, which does not run until after that read returns.

So each concurrent duplicate **holds one connection and waits
for another**. When N concurrent duplicates arrive and N ≥ the
pool size, every connection is held by a caller waiting for a
connection that can never be freed.

### Measured, at two pool sizes

| pool `max` | concurrent duplicates | result |
|---|---|---|
| 2 | 1 | COMPLETED (6 ms) |
| 2 | **2** | **DEADLOCKED** |
| 5 | 4 | COMPLETED |
| 5 | **5** | **DEADLOCKED** |

The threshold is exactly `max`, at both sizes. This is not load
and not slowness — the requests never return.

### Reachability

- `server/config/database.js` builds `new Pool({...})` with **no
  `max`**, so pg's default of **10** applies.
- **Ten concurrent duplicate deliveries of one identity wedge
  the payment webhook path.**
- It is the application's **shared default pool**, not a
  payments-only pool, so the deadlock takes every other database
  user in the process down with it.
- No credential is required beyond **one captured authentic
  delivery** — which section C of this suite establishes can be
  replayed indefinitely, because there is no replay detection.
- It is also reachable with no attacker at all: a provider that
  redelivers in parallel after an outage hits it.

### What is and is not at risk

**Financial integrity is INTACT.** No duplicate row, no duplicate
credit, no state change, no corruption. Every other assertion in
this checkpoint still holds. What fails is **liveness**, and it
fails on the money path, which is why it is reported rather than
filed as tuning.

### Why it was not found earlier

CP262 hit exactly this at 16 concurrent workers. Its recorded
lesson was *"scratchPool default max 10"*, and it built a local
pool with `max: 24` to make the test pass. The symptom was read
as a **harness limitation**. It was production behaviour. This is
the CP262 `CF04` lesson repeating: a fixture accommodation hid a
production defect.

### Not fixed here

CP264 does not fix it. The obvious repair — take the read-back on
the client already held, or release before reading — is a
one-line change with real consequences for transaction
visibility, and it belongs to a checkpoint that can test it
properly.

---

## THE FOUR CONCEPTS, KEPT APART

The central discipline of this checkpoint. Three of these are
present, one is not, and collapsing them is the error CP264
exists to prevent.

| Concept | Status | How it was measured |
|---|---|---|
| **Authentication** | **PRESENT** | Same bytes, two secrets, two outcomes (201 / 401) |
| **Duplicate detection** | **PRESENT** | Existing `(provider, external_id)` → 200, same event id |
| **Replay detection** | **NOT PRESENT** | Zero executable replay controls in the 8-file closure |
| **Financial idempotency** | **PRESENT** | N deliveries → one durable identity, one credit |

**The distinction that proves they are not one property:** for
the *same* identity, duplicate detection answered **200** and
authentication answered **401**. If idempotency were being used
as replay protection, those two would have the same answer.

**The consequence, stated plainly:** an attacker who captures an
authentic delivery can resend it forever, and the system will
keep answering 200 DUPLICATE. It cannot tell that request apart
from the provider's own redelivery, and does not pretend to. The
bound on the damage is that the answer is *inert*. That is
**delivery safety**, not replay detection.

---

## THE THIRTEEN QUESTIONS

| # | Question | Answer |
|---|---|---|
| 1 | Can an authenticated duplicate create a second financial effect? | **NO** |
| 2 | Can an unauthenticated duplicate bypass authentication because the event already exists? | **NO** |
| 3 | Can provider A replay mutate provider B evidence? | **NO** |
| 4 | Can a conflicting authenticated duplicate overwrite the original? | **NO** |
| 5 | Can concurrent authenticated deliveries create multiple financial events? | **NO** — but see the defect: at ≥ pool size they create *nothing*, because they never return |
| 6 | Can a previously CREDITED event be credited again? | **NO** |
| 7 | Can a previously EXHAUSTED event bypass the retry ceiling? | **NO** |
| 8 | Does the system have actual replay detection? | **NO — NOT PRESENT** |
| 9 | Does it have an age/timestamp replay window? | **NO — NOT PRESENT** |
| 10 | Does it have nonce protection? | **NO — NOT PRESENT** |
| 11 | Is financial idempotency still intact? | **YES** |
| 12 | Is the money rail still closed? | **YES** |
| 13 | Was any physics code changed? | **NO** |

---

## REPORT

```
Assertions:             255 passed, 0 failed
Mutants:                NOT RUN - see "On Phases 20-21" below
Killed:                 n/a
Survivors:              n/a
Invalid:                n/a
Unresolved crashes:     n/a

Full regression:        215/215 suites, 22,363 assertions, 0 failures
                        3 known tournament-race skips (8/19/25)
npm audit:              0 vulnerabilities
Build:                  fails on a missing Linux lightningcss binary
                        (108 modules transformed; identical to CP263)

Physics hashes:         BYTE-IDENTICAL to CP256-CP263

Webhook identity:       (provider, external_id) - the ONLY unique index
Authentication:         PRESENT
Duplicate detection:    PRESENT
Replay detection:       NOT PRESENT
Financial idempotency:  PRESENT

Timestamp protection:   NOT PRESENT (no timestamp in the envelope)
Nonce:                  NOT PRESENT
Replay window:          NOT PRESENT
Secret rotation:        NOT IMPLEMENTED (carried from CP263)

Concurrent duplicate:   one 201 + N-1 x 200 below pool size;
                        DEADLOCK at or above pool size  <-- THE DEFECT
Invalid duplicate:      401, no row, no effect
Conflicting duplicate:  200 duplicate, original byte-identical
Cross-provider:         two distinct identities, mutual isolation
Cross-environment:      NOT PRESENT as a code control

FAILED event replay:    DUPLICATE, inert, attempts unchanged
CREDITED event replay:  DUPLICATE, inert, NO second credit
EXHAUSTED event replay: DUPLICATE, inert, ceiling not reset

Database restart:       duplicate safety SURVIVES connection reset
Transaction/crash:      no partial financial effect at any of 5 points

Production money rail:  NOT_ENABLED (deposit and withdrawal)
Commercial readiness:   commerciallyMoneyRailReady = false
Financial disposition:  FINANCIAL_DISPOSITION_NOT_CONFIGURED

Production files changed: 0
Migrations added:         0  (still 33; 009 still absent)
```

---

## EVIDENCE BY PHASE

### Phase 1 — the actual delivery identity

All twenty `payment_events` columns pinned by name and
classified; none left unanswered.

- **IDENTITY (2):** `provider`, `external_id` — derived from the
  UNIQUE index, not from field names.
- **AUTHENTICATION INPUT (1):** `signature_verified` — the
  caller's argument, not an envelope field.
- **FINANCIAL EVIDENCE (6):** `amount`, `currency`, `network`,
  `finalised`, `reference`, `provider_event_id`.
- **OPERATIONAL METADATA (11).**
- **NOT USED: none.**

**`provider_event_id` is NOT an identity field.** It is nullable
and carries no unique index. An ID-shaped name is not an
identity — and section F demonstrates two rows sharing one.

**The brief's candidate list is larger than the schema.** There
is no `transaction_hash`, no `order_id`, no provider timestamp
column. `received_at` and `created_at` default to `now()`: they
record when *we* saw it, never what the provider claimed, so
neither can carry a replay assertion.

### Phases 3–5 — replay, delay, timestamps

1, 2, 4, 8 and 16 identical authenticated deliveries over real
HTTP: one 201, the rest 200, all naming the same event id. One
row, `attempt_count` zero, no ledger movement, no audit row, no
state change. After sixteen further deliveries the row is
byte-identical — `updated_at` included, so nothing touched it at
all.

**NO AGE BOUNDARY PRESENT.** A day-old event, resent, is a
DUPLICATE — not expired, not rejected. There is no expired
outcome in the route's vocabulary.

**TIMESTAMP REPLAY SEMANTICS = NOT APPLICABLE.** The envelope has
no timestamp, so past/current/future/far-future are not four
cases but zero. Four envelopes differing only in an unread
timestamp collapse to one identity. **But the field is still
signed**: mutating it fails authentication. Unread is not
unprotected.

### Phases 6–9 — identity, collision, providers, environments

Replay safety is based on **external_id scoped by provider** —
stated explicitly, derived from the only UNIQUE index. Not event
identity, not transaction identity.

Normalisation is **asymmetric**: provider is case-folded,
`external_id` is not. Both directions measured.

Seven conflicting authenticated duplicates — amount, asset,
network, user, currency, status, metadata — overwrote nothing.
**Reversed:** B persisted first, then A replayed → B remains
authoritative. The rule is order of arrival, not payload
content.

Cross-provider: six deliveries across two providers (two
originals, two replays, two forgeries) left both rows
byte-identical and exactly two rows.

**ENVIRONMENT-SPECIFIC REPLAY BOUNDARY = NOT PRESENT.** One
secret variable, read the same way everywhere. Separation is
whatever the deployed secret *values* provide — a deployment
property, not a code control, recorded as such.

### Phases 10–11 — states, retry vs replay

**The persisted states are four — RECEIVED, CREDITED, REJECTED,
FAILED — and EXHAUSTED is not one of them.** EXHAUSTED is CP256's
derived operational predicate. The schema disagreed with the
brief's list and the schema won.

All five situations gave the same answer: DUPLICATE and inert.

**The central invariant:** a previously CREDITED event, replayed
eight times with a valid signature, produced **no second wallet
credit**, one ledger row, and a byte-identical event row. The
structural reason: the ingestion path contains no credit call at
all.

**Retry is not replay.** A provider's legitimate redelivery after
a processing failure is answered DUPLICATE, consuming no attempt.
**Twelve forged signatures against a real mid-retry event
consumed zero attempts** — an attacker cannot push an event to
the ceiling by forging at it. The ceiling is unchanged at 12.

### Phase 14 — malleability

Ten representation changes — whitespace, leading/trailing space,
key reordering, unicode escaping, number-as-string, decimal
reformatting, exponent notation, **duplicate JSON keys**, escaped
solidus — and not one preserved a valid signature. There is no
malleability because there is no canonicalization.

**The central question answered:** the route authenticates the
exact bytes it later interprets. `verifySignature(raw, ...)`
precedes `JSON.parse(raw.toString("utf8"))`, measured by
position. Even if two parsers disagreed about duplicate keys, the
request never reaches a parser.

### Phase 15 — crash boundary

Failures injected at BEGIN, at the INSERT and at COMMIT: the
fault escapes, nothing partial survives, and the sender's retry
then succeeds. Failure *before* authentication touches no
database at all.

**Crash after COMMIT is expected delivery semantics, not a
defect:** the row is durable, the response was lost, the sender
retries, the retry is an idempotent duplicate.

### Phase 16 — connection boundary

Every backend terminated; the same delivery is still a DUPLICATE
pointing at the same event id. The authority is the database
index, not process memory — the four delivery-path files declare
no module-level mutable collection. *(The first version of this
assertion banned `new Set` across the closure and failed on
deployment.js's CORS de-duplication — a word-shaped test,
corrected to measure the actual property.)*

### Phase 17 — the hidden-control search

Searched the **8-file webhook production closure**, pinned and
re-derived by following imports, rather than the whole
repository.

Twelve terms — timestamp, nonce, replay, expires, expires_at,
signature_timestamp, idempotency, dedupe, transaction_hash,
maxAge, staleAfter, window — **zero executable occurrences**.

**REAL EXECUTABLE CONTROL: none. VOCABULARY / DOCUMENTATION ONLY:
present** — the words appear where the code explains that these
mechanisms do not exist, which is where honest absence belongs.

The one word in this family naming a real control is
**"duplicate"**, and it names duplicate detection.

### Phase 18 — is a new replay contract justified?

| Evidence question | Answer |
|---|---|
| Trustworthy event creation timestamp? | NO |
| Unique event identifier? | NO |
| Provider transaction identifier? | NO |
| Signature covers those fields? | NO — nothing to cover |
| Application already persists them? | NO |
| Age window definable without rejecting legitimate delayed webhooks? | NO |
| Replay window derivable from documented provider semantics? | NO |
| New migration required? | YES |

**Every evidence question answers NO.** There is nothing to build
a replay contract *from*. There is no configured provider whose
documented semantics could define a window. An age window short
enough to stop an attacker could refuse a provider redelivering
near the end of a twelve-attempt backoff schedule.

**Decision: read-only.** Replay detection NOT IMPLEMENTED,
financial idempotency PRESENT.

### Phase 19 — the attack matrix

Fourteen cases, each classified on six axes.

```
exact authenticated duplicate                   200  DUPLICATE        NONE
authenticated DELAYED duplicate                 200  DUPLICATE        NONE
authenticated CONCURRENT duplicate              200  DUPLICATE        NONE
authenticated CONFLICTING duplicate             200  DUPLICATE        NONE
INVALID duplicate                               401  UNAUTHENTICATED  NONE
CROSS-PROVIDER duplicate                        201  FIRST DELIVERY   NONE
CROSS-ENVIRONMENT duplicate                     401  UNAUTHENTICATED  NONE
same external_id / DIFFERENT provider           201  FIRST DELIVERY   NONE
different external_id / SAME provider_event_id  201  FIRST DELIVERY   NONE
MODIFIED signed body                            401  UNAUTHENTICATED  NONE
TIMESTAMP MUTATION (unread but signed)          401  UNAUTHENTICATED  NONE
duplicate after FAILED                          200  DUPLICATE        NONE
duplicate after CREDITED                        200  DUPLICATE        NONE
duplicate after EXHAUSTED                       200  DUPLICATE        NONE
```

Not one case produced a financial effect. Not one changed the
state of an existing event. Every refusal happened at
authentication, before identity was consulted. **No case was
classified "REPLAY"** — the matrix has no such value because the
architecture has no such classification.

---

## ON PHASES 20–21

The brief sets a 70-mutant campaign and a 350-assertion floor.
**Neither was completed, and CP264 does not claim otherwise.**

CP264 reached **255 assertions** and ran **no mutation campaign**.

The reason is Phase 26: *"identify the exact reachable defect and
stop before adding speculative mechanisms."* Hardening assertions
about a boundary that is known to be broken is effort in the
wrong place, and the BLOCKED finding does not rest on a subtle
assertion that a mutation campaign would validate — it rests on
a direct behavioural measurement, reproduced at two pool sizes
with the threshold landing exactly on `max` both times.

Recording the shortfall is the honest option. Claiming "70
mutants killed" would be worse than reporting that the work
stopped where the brief said to stop.

---

## WHAT THE NEXT CHECKPOINT INHERITS

1. **The defect.** Whether to take the read-back on the client
   already held (changing transaction visibility: the row would
   be read inside the aborted transaction's connection, after
   ROLLBACK), or to release before reading (widening the window
   in which the row could change), or to set an explicit pool
   `max` and accept the threshold. All three are decisions, not
   edits.
2. **The confirmed absence** of replay detection, a replay
   window, nonce protection and secret rotation — measured, not
   assumed, and not to be described as "replay protection via
   idempotency".
3. **An unchanged tree.** No production file modified, no
   migration, no persisted state, physics byte-identical, rail
   closed.

---

## TREE AUDIT

CP264 added exactly two files:

- `server/tests/WebhookReplayDeliverySafetyTest.js`
- `docs/CP264_WEBHOOK_REPLAY_DELIVERY_SAFETY.md`

All eight webhook-closure files hash **identically to their CP263
end state**. No secrets, no API keys, no provider credentials, no
temporary replay fixtures, no scratch-database artifacts, no
mutation leftovers, no debug logs, no generated binaries. Every
secret used is generated per run and prefixed `cp264-test-only-`
/ `cp264-other-test-only-` / `cp264-staging-test-only-`.

The pre-existing staged deletion of
`src/game3d/physics/PhysicsTestScene.js` **remains untouched**, as
it has since before CP256.

**Physics:**

```
add149d0317e05dfe7a4d4494069d7dbaeb228ae8288d1cb31aadf8f793e464a  PhysicsConstants.js
08a8bf85c7239f4ee322dac8d784ce4e4e013fa14bcca584441e6af225ec4644  TurnController3D.js
d370c7dd533c90d08fd7da54b2289853ea8e72200f1900d1b779705c78581d2d  ServerPoolSimulation.js
0cff9e2948c990f85bc2322c4a12dea5780d1ade8d73e668bdb9ce525f1750e4  physics + gameplay tree
```

---

```
AUTHENTICATION  ≠  REPLAY DETECTION  ≠  DUPLICATE DETECTION
                ≠  FINANCIAL IDEMPOTENCY
```

**CP264 STATUS: BLOCKED — REPLAY/DELIVERY INTEGRITY GAP**
