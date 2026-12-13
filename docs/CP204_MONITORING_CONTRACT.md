# CP204 — Monitoring Contract

A provider-neutral operational signal layer.
`server/operations/OperationalMetrics.js`, 73 assertions in
`server/tests/OperationalMetricsTest.js`.

> **Metrics are operational signals, not financial records.**
>
> The **ledger** is the only authority on balances.
> **Reconciliation** is the only authority on financial
> consistency. No metric in this document may be used as a source
> of wallet truth, and none carries an amount.
>
> These counters are process-local and deliberately not persisted.
> They reset on restart. Anything that must survive a restart is,
> by definition, not a metric.

**No vendor is selected.** No Prometheus, OpenTelemetry, Datadog,
Grafana, CloudWatch, Sentry — no SDK, agent, exporter or
credential. The contract is shaped so any of them can consume it
later without the application knowing which.

---

## 1. Metric vocabulary

### Counters — increment only, never decrease

| Name | Labels |
|---|---|
| `process_restarts_total` | — |
| `http_requests_total` | `method`, `route_group`, `status_class` |
| `http_errors_total` | `method`, `route_group`, `status_class` |
| `database_readiness_failures_total` | — |
| `database_query_failures_total` | — |
| `reconciliation_runs_total` | `outcome` |
| `reconciliation_findings_total` | — |
| `reconciliation_persistence_failures_total` | — |
| `worker_entries_total` | `worker` |
| `worker_drain_timeouts_total` | `worker` |
| `shutdowns_total` | — |
| `shutdown_drain_timeouts_total` | `result` |

### Gauges — point-in-time

| Name | Labels |
|---|---|
| `process_uptime_seconds` | — |
| `reconciliation_unresolved_total` | — |
| `workers_active` | — |
| `withdrawal_send_enabled` | — |
| `payout_provider_configured` | — |
| `payout_recovery_active` | — |

### Histogram

`http_request_duration_ms`, labelled `route_group`, buckets:

```
<=10  <=25  <=50  <=100  <=250  <=500  <=1000  +Inf
```

Buckets, not a raw series. One observation per request retained
forever is precisely the unbounded growth this module exists to
prevent — 500 observations produce **one** series, and the test
proves it.

### `process_restarts_total` is NOT IMPLEMENTED

A process cannot count its own prior restarts without durable
storage this module refuses to have. The counter exists in the
vocabulary, stays at 0, and every snapshot lists it under
`notImplemented`. Inventing a fake restart count would be worse
than reporting none, because it would look like a working signal.

---

## 2. Label vocabulary

Every allowed name, with its complete allowed value set:

```
method        GET POST PUT PATCH DELETE
status_class  2xx 3xx 4xx 5xx
route_group   health readiness auth lobby gameplay tournament
              reconciliation wallet withdrawal payments profile other
worker        REAPER ABANDONMENT
outcome       CLEAN FINDINGS_PRESENT PERSISTENCE_FAILURE
result        IDLE DRAINED TIMED_OUT
```

`worker` has **two** values because `WorkerTracker.WORKER` has two.
A third label for a worker that does not exist would be a metric
for nothing.

`other` is a deliberate member of `route_group`: it gives an
unrecognised path a bounded destination instead of letting it
become its own series.

---

## 3. Cardinality rules

**An unknown metric name or label is REFUSED, never created.**
This is the security property, not housekeeping. A store that
creates a series on demand hands anyone who can shape a request a
memory-growth primitive.

Because names and values are both finite, the number of possible
series is a finite number known in advance:

```
maximum possible series   526
full method x route x status cross-product, measured   286
10 000 distinct request paths                            2 series
```

That last line is the one that matters. Ten thousand paths
containing match IDs and query strings produce **two** series,
because the path is classified into a bounded group and then
discarded.

Enforcement details: labels are sorted, so `{a,b}` and `{b,a}` are
one series; the key separator is a character no legal value can
contain, so no combination of legal values can collide with
another (CP193 found a separator collision of exactly that shape);
lookups are backed by `Map` and `Set` rather than object literals,
because `Object.freeze({...})` leaves `Object.prototype` attached
and `TABLE[key]` would resolve `constructor` to a function
(CP167); and only **own** properties are read, so an object
inheriting `userId` contributes nothing.

---

## 4. Sensitive-data exclusions

Never a label name or value:

```
userId · walletId · withdrawalId · discrepancyId
matchId · tournamentId · address · destination · providerTxId
username · email · IP · balance · amount · currency
JWT · token · session · cookie · path · url · query · userAgent
```

Two independent reasons, each sufficient alone. A metrics endpoint
is habitually scraped by infrastructure with far weaker access
control than the operator API — a balance in a label has left the
authenticated surface entirely. And unbounded cardinality degrades
every metrics backend into uselessness at exactly the moment an
incident makes it necessary.

Two further precautions:

- **The raw path never becomes a label.** `/api/match/<id>/join`
  and `?token=…` are classified and discarded; the test asserts
  that sentinel values planted in a path appear nowhere in a
  snapshot.
- **Refusal messages do not echo the rejected value.** An error
  string is a place data escapes from; the caller already knows
  what it passed.

Counts and bounded enumerations only. "How many discrepancies are
unresolved" is a metric; "which ones" is an authenticated operator
query.

---

## 5. Payout posture signals

```
withdrawal_send_enabled     0
payout_provider_configured  0
payout_recovery_active      0
```

**These are posture bits, not money.** Their whole purpose is
inverted from a normal alert: `0 / 0 / 0` is the correct, expected,
permanent state. The alertable condition is any of them becoming
`1` without a reviewed checkpoint having enabled it — that means
somebody opened the money path outside the process.

**The metric cannot enable anything.** It is a number in a `Map`.
The test writes `1` to `withdrawal_send_enabled` and then asserts
that `WITHDRAWAL_SEND_IMPLEMENTED` is still `false`,
`resolveProvider()` is still `NullPayoutProvider`, and
`isSendAvailable()` is still `false`. An observation is never a
control.

---

## 6. Reconciliation signals

Sourced from the existing `ReconciliationOperationalState` and
`ReconciliationRunStore`. **CP204 creates no second reconciliation
state model.**

`reconciliation_runs_total{outcome}` over the existing vocabulary
— `CLEAN`, `FINDINGS_PRESENT`, `PERSISTENCE_FAILURE` — plus
findings, persistence failures, and unresolved count.

`PERSISTENCE_FAILURE` is the one that matters: reconciliation ran,
found discrepancies, and could not store them. Never a discrepancy
ID, never an expected or observed value, never a balance, never a
metadata payload.

---

## 7. Worker signals

From the existing `WorkerTracker` — no lifecycle semantics are
modified.

`workers_active` (gauge), `worker_entries_total{worker}`,
`worker_drain_timeouts_total{worker}`. Worker names come from the
fixed `WORKER` constant. No task IDs.

---

## 8. Shutdown signals

From the CP194 lifecycle, unchanged.

`shutdowns_total`, `shutdown_drain_timeouts_total{result}` over
`IDLE` / `DRAINED` / `TIMED_OUT`.

CP204 adds **no** `uncaughtException` or `unhandledRejection`
handler, does not alter shutdown ordering, and does not change how
`process.exitCode` is set. The deliberate absence of a global
crash handler — documented in `server.js`, because a process-level
handler could not know which match failed or which player is
waiting — stands.

---

## 9. Current alert posture

```
EXTERNAL_ALERT_DELIVERY = NOT_IMPLEMENTED
ALERT_TRANSPORT         = NOT_CONFIGURED
```

**Unchanged by CP204.** No transport is added, no provider
selected, no credential introduced. When metrics indicate
`PERSISTENCE_FAILURE`, unresolved discrepancies or recurrence,
CP204 increments a local counter and sends nothing anywhere.

This remains a launch blocker. The system can now *count* a
persistence failure; it still cannot *tell anyone* at 3am.

---

## 10. Future integration boundary

### No HTTP metrics endpoint — a decision, with a reason

CP204 exposes `snapshotMetrics()` programmatically and adds **no
route**.

An endpoint would need an authority answer, and the honest answer
is that "may read operational metrics" is not the same privilege
as "may review and resolve reconciliation discrepancies". Reusing
`requireReconciliationOperator` would silently widen that
authority; adding a new authority value is a vocabulary and schema
decision. Both are architectural choices, and this project's
standing rule is to stop at that boundary rather than make one
quietly inside an unrelated checkpoint.

So: no endpoint, no second authentication system, no generic admin
route.

### What a future consumer must satisfy

- explicitly authenticated; never public, never generic admin
- an allowlisted response — snapshot fields only
- no secrets, no financial values, no identifiers
- read-only; scraping must never mutate application state

### The middleware is built and tested but NOT wired

`httpMetricsMiddleware()` is exported and covered by tests. It is
**not** installed in `server.js`. Adding middleware to the request
path of a live money application is a production behaviour change
that should be verified against a running server and a real
database — neither available when this was written. The same
judgement CP200 applied to the preflight: build it, test it, leave
the wiring an explicit reviewable step.

To wire it, after the security headers and before the routers:

```js
app.use(httpMetricsMiddleware());
```

It reads only `method`, `url` and `statusCode` — never the body,
headers or cookies — calls `next()` synchronously exactly once,
and swallows any metric error inside the `finish` handler. A
monitoring fault must never become a user-visible request failure.

### Feeding the gauges

Gauges are set by whoever already owns the state — the
reconciliation wiring, the worker tracker, the shutdown path —
calling `setGauge`. The metrics module reaches into nothing; it
imports nothing at all, and its test asserts that its import list
stays empty.
