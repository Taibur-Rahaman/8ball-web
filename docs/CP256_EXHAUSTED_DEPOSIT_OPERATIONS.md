# CP256 — Exhausted Deposit Operations & Escalation

**Status:** PASS — EXHAUSTED DEPOSITS OPERATIONALLY VISIBLE
**Predecessor:** CP255 — PASS — DEPOSIT RECOVERY OPERATIONALLY SAFE
**Deposit rail:** NOT ENABLED (unchanged by this checkpoint)

---

## 1. The gap CP255 recorded

CP255 proved the retry path safe — the 12-attempt ceiling holds under
concurrency, crashes, connection loss, stale workers and deliberate
row tampering — and then deliberately recorded two operational gaps it
would not close by invention:

- `EXHAUSTED_RETRY_DISPOSITION_NOT_CONFIGURED`
- `RETRY_BACKOFF_NOT_CONFIGURED`

The consequence is precise and is worth stating without softening it.
A *legitimate* deposit whose compliance decision refuses it twelve
times in a row stops being selected by the recovery sweep. Its row
stays in `FAILED`. Nothing credits it, nothing rejects it, nothing
alerts, and nothing counts it. It is not lost — the durable event row
and the deposit intent are both intact — but it is **invisible**, and
an invisible stranded deposit is indistinguishable from no deposit at
all from the operator's side.

CP256 addresses the *visibility* and *controlled disposition* of that
state. It does not decide what ultimately happens to the money.

---

## 2. What CP256 does not do

The brief's prohibitions were absolute and are all held:

- Deposits are **not** enabled. Both independent rail barriers are
  untouched: `PAYMENT_WEBHOOK_SECRET` is unset (the webhook 404s) and
  `SUPPORTED_DEPOSIT_NETWORKS` is empty (`NETWORK_UNSUPPORTED`).
- No payment provider, no blockchain/RPC, no network activation, no
  production approval.
- **No operator credit endpoint**, no path by which an operator may
  directly credit a wallet, and no way for an operator to fabricate a
  compliance result.
- CP250's execution gate is not bypassed. The WeakSet branding is
  intact; a forged decision object is still refused.
- **No automatic refund** and no refund mechanism of any kind.
- **No retry backoff number was invented.** `RETRY_BACKOFF_NOT_CONFIGURED`
  stands as CP255 left it. CP255 demonstrated no concrete operational
  problem that a backoff would solve, and a made-up interval is worse
  than an honest absence.
- **No migration.** The existing `payment_events` schema already
  represents the operational state completely: `status` and
  `attempt_count` together determine exhaustion, and both already
  exist. A migration would have added storage for a fact that is
  already derivable, and a derived fact cannot drift from itself.

---

## 3. The exhaustion predicate

Exhaustion is **derived, never stored**:

```sql
status = ANY(ARRAY['RECEIVED', 'FAILED']) AND attempt_count >= $1::int
```

exported as `EXHAUSTED_PREDICATE_SQL`, with the ceiling passed as a
parameter rather than baked into the string.

This is the same retryable-status set the recovery sweep selects on
(`RETRYABLE_STATUSES = [RECEIVED, FAILED]`), complemented at the
ceiling. That is deliberate: the observability predicate and the
selection predicate are two halves of one partition, so an event is
either selectable by the sweep or visible as exhausted, and never
both and never neither. The suite asserts that partition directly
rather than asserting each half in isolation.

---

## 4. `server/payments/DepositEventOperationalState.js`

A new pure, import-free module. It has no provider, no credential, no
database handle, and no ability to move money.

### Operational state

```js
OPERATIONAL_STATE = {
    ACTIVE_RETRYABLE, EXHAUSTED, CREDITED, PERMANENTLY_REJECTED
}
```

`classifyEvent(event, { maxAttempts })`:

| row status | result |
|---|---|
| `CREDITED` | `CREDITED` |
| `REJECTED` | `PERMANENTLY_REJECTED` |
| `RECEIVED` / `FAILED`, attempts `< ceiling` | `ACTIVE_RETRYABLE` |
| `RECEIVED` / `FAILED`, attempts `>= ceiling` | `EXHAUSTED` |
| anything else | `EXHAUSTED` |

The last row is the important one. An unrecognised status is
classified `EXHAUSTED` — the state that *demands attention* — rather
than silently dropped. A classifier that quietly ignores what it does
not understand is how a stranded deposit becomes invisible twice.

`readAttempts` clamps defensively: `Number.isFinite(n) && n >= 0 ?
Math.floor(n) : 0`. A `null`, a string, a negative or a fractional
attempt count cannot push an event past the ceiling or pull it back
under.

### Financial state is separate, and stays unconfigured

```js
FINANCIAL_STATE = { NOT_CREDITED, CREDITED }
FINANCIAL_DISPOSITION_NOT_CONFIGURED
MANUAL_FINANCIAL_DISPOSITION_NOT_CONFIGURED
DEPOSIT_FINDING_REVIEW_LIFECYCLE_NOT_CONFIGURED
```

Operational state and financial state are modelled as two independent
axes on purpose. `EXHAUSTED` says *the automatic path has stopped
trying*; it says nothing about whether the depositor is owed anything.
Collapsing the two would have meant CP256 deciding the financial
question, which is exactly what the brief forbade and what policy has
not defined.

So the disposition markers are exported as **named absences**, not
defaults. Nothing in the codebase resolves them, and the suite asserts
that no credit path, refund path or operator money-movement path
appeared alongside them.

### Summarisation takes rows, not a client

```js
summariseOperationalStates(events, options)
```

takes an **array of rows**, not a database handle. This is a
structural guarantee rather than a promised one: with no client, the
observability path cannot issue SQL, cannot open a transaction, cannot
take a lock, and therefore cannot contend with or perturb the recovery
sweep it observes. It is also why the module was admitted to
`PaymentConcurrencyTest`'s reviewed inventory as
concurrency-irrelevant.

---

## 5. The alert

### Signal

`OperationalAlertContract.js` gains one signal:

```js
DEPOSIT_ALERT_SIGNALS = ["DEPOSIT_RETRY_EXHAUSTED_BACKLOG"]
ALERTABLE_SIGNALS = [...RECONCILIATION, ...BACKUP, ...DEPOSIT]
```

It rides the existing CP191/CP224 alert infrastructure — the same
sink, the same transport, the same timeout race, the same dedup
window, the same `{ok, reason}` validation. No new alert subsystem, no
new scheduler, no new timer.

### The field allowlist

The brief's prohibition list is enforced positively rather than by
denial:

```js
ALERT_PERMITTED_FIELDS  = ["signal", "exhaustedCount", "ceiling"]
ALERT_FORBIDDEN_FIELDS  = [~28 named sensitive fields]
```

An alert carries a signal name, a count and the ceiling. That is all.
No wallet address, no secret, no signature, no KYC datum, no sanctions
detail, no provider payload, no transaction hash, no user id, no
amount.

The validator **refuses an unknown field outright rather than dropping
it**, which the suite pins separately. Silent dropping is the failure
mode that lets a leak look like a success: the alert goes out, the
field is gone, and nobody learns that a caller tried to put a wallet
balance in an operational alert. The forbidden list exists on top of
that as a named, greppable record of what was specifically considered
and excluded — and the suite asserts it is non-vacuous by proving a
clean alert still succeeds.

---

## 6. Metrics

Four unlabelled gauges in `OperationalMetrics.js`:

```
deposit_events_exhausted
deposit_events_active_retryable
deposit_oldest_exhausted_age_seconds
deposit_max_attempts_seen
```

Unlabelled is deliberate. A per-user or per-reference label would turn
a metrics endpoint into a low-grade deposit-activity disclosure with
unbounded cardinality. A count, an age and a high-water mark are
enough to answer the only operational questions that matter — *is
there a backlog, how old is the worst of it, and is anything
approaching the ceiling* — without naming anybody.

`deposit_max_attempts_seen` is the leading indicator: it rises before
`deposit_events_exhausted` does, so a compliance dimension that has
started refusing becomes visible while events are still retryable.

---

## 7. Verification

| Phase | Result |
|---|---|
| Mutants | **62 designed, 62 killed, 0 survivors** |
| Tree after mutation | **clean — 0 unreverted** (crash-safe restore journal replayed empty) |
| `DepositExhaustionOperationsTest.js` | **348 assertions, 0 failed** |
| `DepositRecoveryOperationalTest.js` (CP255, corrected) | **389 assertions, 0 failed** |
| Full regression | **206 suites, 0 failures** |
| Physics | **byte-identical** |
| `npm audit --omit=dev` | **0 vulnerabilities** |
| Migrations | **32, unchanged** |

### A defect CP256 found in CP255's own suite

CP255's **K5** — the assertion that an exhausted event produces a
reconciliation finding — was passing **vacuously**. It filtered
findings by `userId`, which is `null` on an event that was never
credited, so the filter matched nothing and the "no unexpected
finding" shape of the assertion succeeded for the wrong reason.

Corrected in `DepositRecoveryOperationalTest.js` to key by `eventId`,
which is present on every event regardless of credit state. The
assertion now fires on real data (and its non-vacuity twin proves it
would fail if the finding were absent). This is the fourth checkpoint
in a row where the recurring lesson held: **an assertion that can pass
without the thing it names ever existing is not an assertion.**

### Tripwires narrowed, never deleted

Adding `DepositEventOperationalState.js` to `server/payments/` fired
five reviewed-inventory tripwires (`PaymentSecurityScannerTest` F3,
`PaymentConcurrencyTest` F3, `ReconciliationWiringTest` H4,
`WebhookSignatureTest`, `WithdrawalSchemaTest`), and adding the
deposit alert signal fired two union tripwires
(`OperationalAlertWiringTest` W3c-b, `ReconciliationSignalTest` AA0c).

**All seven fired because they work.** Each was widened by one entry,
in place, with a recorded justification of why the new module or
signal is safe in that specific dimension — provider-neutral,
lock-free, ledger-free, schema-free. None was relaxed to a weaker
predicate. The union assertions in particular stay **EXACT in both
directions**, so a signal silently dropped from the alert vocabulary
still fails as loudly as one slipped in, and the deposit half is
pinned by name so a fourth producer must be a deliberate, reviewed
edit. This follows the precedent CP224 set when it added the backup
half and its own comment spelled out the reasoning.

---

## 8. Outcome

```
EXHAUSTED_OPERATIONALLY_VISIBLE
FINANCIAL_DISPOSITION_NOT_CONFIGURED
RETRY_BACKOFF_NOT_CONFIGURED
MANUAL_FINANCIAL_DISPOSITION_NOT_CONFIGURED
DEPOSIT_FINDING_REVIEW_LIFECYCLE_NOT_CONFIGURED
```

An exhausted legitimate deposit is now **counted, aged, alerted on and
classifiable**. What ultimately happens to it — credit on manual
compliance clearance, refund, or something else — remains
**undefined**, because policy has not defined it.

This is the brief's explicitly accepted outcome, and it is the correct
one. Building an operator credit or refund path without a policy
behind it would have created exactly the thing every checkpoint from
CP249 onward exists to prevent: a way for money to move that no
control was designed to authorise.

---

**CP256 STATUS: PASS — EXHAUSTED DEPOSITS OPERATIONALLY VISIBLE**
