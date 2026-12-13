# CP209 — Alert Transport Foundation

> **EXTERNAL DELIVERY = NOT IMPLEMENTED / NOT CONFIGURED**
>
> No vendor selected. No credential added. No outbound request
> made. Nothing in this checkpoint sent a notification to anyone,
> and `RecordingAlertTransport` is a **test sink** — it is not
> evidence of external delivery.

CP193 built the alert contract. CP209 found it had **zero
production callers** and **no test suite of its own**, and closed
both gaps without changing what the contract does.

---

## 1. What already existed — verified, not rewritten

`server/reconciliation/OperationalAlertContract.js` (26.5 KB)
already provided everything CP209's phases ask for: the four-state
posture, the closed signal vocabulary, bucketed identity, field
allowlists in *and* out, bounded strings, a 5-second timeout, and
`NullAlertTransport`. `RecordingAlertTransport` already had all six
failure modes.

Per CP209's rule 14, none of it was rewritten. It was verified.

## 2. The two real gaps

**No production caller.** `emitOperationalAlert` was imported by
nothing outside its own module and the status route. The system
could describe an alert perfectly and never reach for one.

**No dedicated test suite.** The contract was exercised
incidentally by the signal, HTTP and run-history suites. Its
privacy boundary, identity determinism, timeout and failure
isolation were never asserted directly.

## 3. The seam — `server/reconciliation/AlertSink.js`

CP191 gave `noteReconciliationCompleted` an injectable `sink`
defaulting to `consoleSink`, and `server.js` called it without
one. That was the designed connection point, so CP209 uses it
rather than inventing a new one.

```
reconciliation result
  → noteReconciliationCompleted(stored, { sink: reconciliationAlertSink })
    → consoleSink(event)        ← existing behaviour, runs FIRST
    → emitOperationalAlert(...)  ← new, fire-and-forget
      → NOT_CONFIGURED / NO_TRANSPORT
```

**Why a third module.** Both `ReconciliationOperationalState` and
`OperationalAlertContract` import nothing, and each has a test
asserting that. Importing either into the other would destroy a
property both are designed around. Composition lives in its own
file — the shape CP205 used for `MetricsCollector`.

**The async hazard, handled.** `emitSignal` calls its sink
synchronously; `emitOperationalAlert` is async. That combination
produces a floating promise, and a floating promise that rejects
is an unhandled rejection in a process that also runs money
sweeps. The promise is deliberately **not awaited** — the signal
path must never block on a transport — but it carries an explicit
`.catch()`. Measured: the sink returns in **0 ms** with a
permanently hanging transport.

**Three independent layers** stop alerting from harming
reconciliation: the sink's own `try/catch`, the promise's
`.catch()`, and `emitSignal`'s pre-existing `try/catch` which
counts sink failures. Verified: a throwing base sink makes
`emitSignal` return `false` rather than propagate.

## 4. Test suite — `OperationalAlertContractTest.js`, 78 assertions

| Group | Proves |
|---|---|
| A (6) | posture stays `NOT_IMPLEMENTED` / `NOT_CONFIGURED`; a configured-but-not-activated transport lands in `CONFIGURED_DISABLED` |
| B (9) | identity is deterministic, bucketed, per-signal, and caller-unforgeable |
| C (25) | 20 leaky fields **refused**, plus non-vacuity and the refusal-message check |
| D (3) | bounded strings enforced, not merely declared |
| E (4) | inherited fields, prototype keys and a polluted `Object.prototype` all fail to open a channel |
| F (11) | every delivery outcome through the real emit path |
| G (3) | a hung transport resolves in **121 ms** against a 120 ms budget |
| H (7) | the CP209 sink cannot harm reconciliation |
| I (7) | no network, no vendor name, no credential — with a control proving the scans can fire |
| J (3) | money gate and metric vocabulary unaffected |

### Two properties worth naming

**F4b — a transport's error text never reaches the result.** The
recording transport's `throw` mode deliberately embeds a fake
webhook URL, bearer token and `api_key` in its error message,
because a transport's error text is the most likely place a real
credential ends up. The emitted result contains none of it, and
**F4c** proves those sentinels really are in the thrown error — so
F4b is not passing because there was nothing to leak.

**C — the boundary refuses rather than drops.** `apiKey`,
`walletBalance`, `userId`, `DATABASE_URL`, `cookie` and 15 others
are each rejected as `UNKNOWN_FIELD`. Silent dropping would be
safe but wrong: a caller would believe it sent context a transport
never received.

## 5. A vacuous test I caught in my own suite

`alertIdFor(signal, occurredAt)` uses `Date.parse`, so it takes an
**ISO string**. I passed epoch milliseconds. Every call returned
`null`, and "same bucket → same id" passed as `null === null`
while proving nothing. Fixed, and `B0` now pins that `alertIdFor`
returns a real id before anything compares two of them.

## 6. Two existing suites broke — correctly

`ReconciliationSignalTest` (Z2, Z7) and `ReconciliationWiringTest`
(I13, I16, I23) match the literal `noteReconciliationCompleted(stored)`.
Adding the sink argument broke those patterns.

**Their properties were never violated** — the call still exists,
still takes `stored`, still sits after the outcome is known.
The patterns were anchored on a closing paren that legitimately
moved. They are guards doing their job: they detected that the
call site changed.

Each was re-anchored on the **first argument** rather than the
closing paren, so it still fails if the call is removed or if
`audit` is passed instead of `stored`. Two assertions were added
rather than removed:

- `I13b` pins that the second argument is the alerting sink
- `I16b` proves `I13` would still catch `audit` being substituted

No assertion was deleted or loosened.

## 7. Posture — unchanged and protected

```
externalAlertDelivery : NOT_IMPLEMENTED
alertTransport        : NOT_CONFIGURED
posture               : NOT_CONFIGURED
```

`CONFIGURED` requires registration **and** `isConfigured()` **and**
explicit `isActivated()`. A transport that is present and
configured but never activated lands in `CONFIGURED_DISABLED` and
is not used — verified by `F8`. **Presence is not permission**, so
no environment variable appearing somewhere can flip a deployment
into paging people.

No environment variable was added that could activate a transport.

## 8. What this is NOT evidence of

- **No external notification was sent.** Nothing reached a real
  service.
- **No exactly-once delivery across processes.** Identity is
  deterministic and suppression is **process-local**. A second
  instance would compute the same `alertId` but has no shared
  state to suppress against.
- **No proof an alert reached an operator.** There is no operator
  to reach yet.

## 9. Scope

| File | Class |
|---|---|
| `server/reconciliation/AlertSink.js` | **PRODUCTION** (new, 6 exports) |
| `server/server.js` | **PRODUCTION** (import + sink const + one argument) |
| `server/tests/OperationalAlertContractTest.js` | **TEST** (new, 78) |
| `server/tests/ReconciliationSignalTest.js` | **TEST** (2 patterns re-anchored) |
| `server/tests/ReconciliationWiringTest.js` | **TEST** (3 re-anchored, 2 added) |
| `docs/CP209_ALERT_TRANSPORT_FOUNDATION.md` | **DOCUMENTATION** |

**No migration. No dependency. No lockfile change. Zero changes
under `src/game3d/`.**

Security scan (comments, strings and regex literals stripped):
outbound HTTP 0 · `provider.submit` 0 · alert vendor SDK 0 ·
payout credentials 0 · alert credentials 0 · private keys 0 ·
API keys 0.
