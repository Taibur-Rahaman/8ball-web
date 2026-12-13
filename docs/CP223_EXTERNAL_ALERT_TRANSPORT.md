# CP223 — External Alert Transport & Wiring

**External alert delivery is not configured and not commercially
live.** No provider is selected, no credential exists, and nothing
in this repository makes an outbound request. The recording
transport used by tests is a test double, not a provider.

---

## 1. Purpose

To verify the narrow production alert-delivery boundary between
reconciliation's operational signals and a future external
transport — and to prove the path actually runs, rather than that
three pieces of it work in isolation.

## 2. The existing contract

`OperationalAlertContract.js` predates CP223 and is good. It
imports **nothing** from this repository — a tested property, and
what lets the boundary be reasoned about on its own. It provides:

- `validateAlertRequest` — refuses unknown fields **by name**
  (CP193 gap 1), rather than dropping them silently
- `toAlertEvent` — narrows to `ALERT_FIELDS`
- `alertIdFor` — buckets by time window
- `TRANSPORT_TIMEOUT_MS = 5000` and a `Promise.race` bound
- `NullAlertTransport`, `describeAlertPosture`
- `ALERTABLE_SIGNALS` — exactly three

## 3. The delivery seam

```
reconciliation finding/state
   → noteReconciliationCompleted(summary, { sink })
   → AlertSink (filters to ALERTABLE_SIGNALS, cannot throw)
   → emitOperationalAlert (validate → narrow → bound)
   → configured transport OR NOT_CONFIGURED
```

`server.js` constructs **one** alerting sink and passes it at
**one** call site. No reconciliation code knows about Slack,
Discord, Telegram, email, SMS, HTTP or any payload format.

## 4–6. Configuration posture

| State | Meaning |
| --- | --- |
| `NOT_CONFIGURED` | no transport, or transport not configured |
| `NOT_CONFIGURED` | configured but **not activated** — presence is not permission |
| `SENT` | a configured, activated transport accepted it |
| `FAILED` | refused, timed out, or returned a malformed result |

`NOT_CONFIGURED` is **its own state**. Reporting it as `FAILED`
would make every healthy deployment look broken; reporting it as
`SENT` would be a lie.

Today the posture is `NOT_CONFIGURED`, and
`ReconciliationOperationalState.ALERT_TRANSPORT` says so too.

## 7–10. Production callers

| Signal | Emitter | Status |
| --- | --- | --- |
| `RECONCILIATION_PERSISTENCE_FAILURE` | `noteReconciliationCompleted`, signal 1 | **wired, proven end-to-end** |
| `RECONCILIATION_UNRESOLVED` | `noteReconciliationCompleted`, signal 2 | **wired, proven end-to-end** |
| `RECONCILIATION_RECURRENCE` | **none** | route ready, no emitter — by decision |

### Why RECURRENCE has no emitter

`RECURRENCE_THRESHOLD = null`. Picking 5, 10 or 96 would be
inventing operational policy inside a visibility checkpoint, and a
threshold nobody agreed to is worse than none — it produces an
event stream no operator can explain, and it is exactly the kind of
number that later gets treated as though somebody chose it.

CP223 did **not** invent one. W3 proves the sink routes the signal
when something emits it; W3b binds that to the absent threshold, so
the day a threshold is chosen the assertion says which way it
moved.

**An ordinary clean run alerts on nothing** (W1-CONTROL). There is
no alert on routine success.

## 11. Privacy

The alert is **constructed from an allowlist**, never serialised
and filtered afterwards. Nine permitted fields: `alertId`,
`signal`, `severity`, `health`, `outcome`, `classification`,
`runId`, `occurredAt`, `summary`. `summary` is **generated**, never
caller text — a free-text field on an object headed for a third
party is a leak channel.

W11 drives a hostile request carrying a user id, wallet address,
destination, amount, JWT, password, API key, webhook secret,
connection string, a stack, an `Error`, nested objects,
`__proto__`, `constructor`, `prototype`, a 50,000-character string,
an array where a string belongs, and operator-typed summary text.
**None of it reaches the transport**, and the prototype is not
polluted.

The allowlist is pinned **by name** in the test, not compared
against itself — a mutation that added `userId` to `ALERT_FIELDS`
survived the self-referential version.

## 12. Timeout — measured

`Promise.race` against a `setTimeout`. A deliberately hanging
transport returned in **121 ms against a 120 ms bound**, reporting
`{ delivered: false, status: FAILED, reason: TRANSPORT_TIMEOUT }`.
Production bound: 5000 ms. There is exactly **one** `setTimeout` in
the contract and none in the sink.

## 13–14. Failure isolation and retry

The transport is observational. A throwing transport, a malformed
result, a throwing **sink**, an absent sink and a hung transport
all leave the reconciliation outcome untouched and none escapes
into the caller.

**There is no retry.** No loop, no backoff, no recursive chain. An
alert that fails is lost, deliberately: retrying an observational
message inside a reconciliation sweep is how one slow transport
becomes a stalled worker.

The alert layer references no wallet, escrow, withdrawal, balance
or ledger, and contains no SQL.

## 15. Storm and recurrence

`alertIdFor` buckets by a 15-minute window, so repeated identical
findings collapse. W12 drives twenty identical failures and
asserts fewer than twenty deliveries. **No new deduplication
policy was invented** — the existing windowing is the whole
mechanism.

## 16. Shutdown and drain

**Nothing was added.** The sink fires the alert promise with a
`.catch` and does **not** await it — an alert must never hold up a
reconciliation. That is safe *only* because the call is bounded by
the timeout, and W13/W13b assert the two facts together.

The alert layer registers no worker, no drain hook and no
`WorkerTracker` participation. There is no unbounded task for
shutdown to wait on, so shutdown ordering is unchanged. W13d
proves a hanging alert in flight does not block a subsequent run.

## 17. The test transport

`server/tests/support/RecordingAlertTransport.js`, with modes
`success`, `throw`, `hang`, `reject`, `malformed`, `undefined`.
**It is not a provider.** Its `throw` mode deliberately contains a
fake URL and fake credentials so that a test can prove those never
reach a log or an alert.

## 18. Mutation results

**Twelve mutants, twelve killed.** Two required strengthening the
tests first — both recorded here because the weakness was real:

| Mutation | Killed by |
| --- | --- |
| remove `PERSISTENCE_FAILURE` emit | W1, W1b, W5 |
| remove `UNRESOLVED` emit | W2 |
| drop the production `sink:` argument | W4 + `ReconciliationWiringTest` I13b |
| swallow the sink's signal filter | W1, W2, W3 |
| remove the timeout race | W8b |
| remove the promise `.catch` | W13 |
| bypass contract validation | **W11e** (added — the first version passed) |
| widen `ALERT_FIELDS` with `userId` | **W6c/W6d** (added — the first version was self-referential) |
| no-transport reports `SENT` | W5b (added) |
| unactivated transport sends | W5c (added) |
| second scheduler | W14, W14b |
| route around the sink | W4b, W4c, W4d |

## 19–20. No real provider, and what remains

Selecting a transport requires choosing an external provider,
holding a credential and making outbound network calls — all
outside CP223's mandate. The seam is provider-agnostic and the
transport stays `NOT_CONFIGURED`.

**Remaining production dependency:** an approved alert destination,
a credential for it, and a decision about who is on call. None
exists. Until then reconciliation signals are visible only in the
process log, and this alert path delivers nothing to anyone.
