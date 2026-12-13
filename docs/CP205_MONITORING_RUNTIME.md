# CP205 — Monitoring Runtime Wiring

CP204 built the metric layer and left it unwired. CP205 wires the
minimum useful signals into the running application.

> **The design rule that shaped everything below:**
>
> **A pull cannot alter the thing it observes.**
>
> The obvious way to fill a metric store is to add
> `incrementCounter(...)` calls throughout WorkerTracker, the
> reconciliation state and the payout config. CP205 does the
> opposite wherever possible: it calls the existing `describe*()`
> readers and copies what they return. Those subsystems already
> maintain the numbers, in code that is already tested and already
> correct. Editing working lifecycle paths to announce something
> readable from outside is risk with no benefit.
>
> **WorkerTracker, the reconciliation modules and the payout gate
> are unmodified.** Tests assert that they contain no reference to
> the metrics layer at all.

---

## Status key

| | |
|---|---|
| **IMPLEMENTED + TESTED** | Wired, and exercised by an offline test |
| **IMPLEMENTED + NOT YET RUNTIME VERIFIED** | Wired and unit-tested, but never observed against a live server and real PostgreSQL |
| **DESIGNED ONLY** | Vocabulary exists; nothing feeds it |
| **NOT IMPLEMENTED** | Does not exist |

---

## 1. What is now wired

| Signal | Mechanism | Status |
|---|---|---|
| HTTP requests / errors / duration | middleware in `server.js` | **IMPLEMENTED + NOT YET RUNTIME VERIFIED** |
| `workers_active` | pull — `describeWorkerTracker()` | **IMPLEMENTED + TESTED** |
| `worker_entries_total` (aggregate) | pull — `started` | **IMPLEMENTED + TESTED** |
| `reconciliation_runs_total` (aggregate) | pull — `runsCompleted` | **IMPLEMENTED + TESTED** |
| `database_readiness_failures_total` | push — the existing `/readyz` catch | **IMPLEMENTED + NOT YET RUNTIME VERIFIED** |
| `shutdowns_total` | push — first statement of `performShutdown` | **IMPLEMENTED + TESTED** |
| `shutdown_drain_timeouts_total` | push — the existing `TIMED_OUT` branch | **IMPLEMENTED + TESTED** |
| `process_uptime_seconds` | pull — `process.uptime()` | **IMPLEMENTED + TESTED** |
| `withdrawal_send_enabled` | pull — `payments.js` | **IMPLEMENTED + TESTED** |
| `payout_provider_configured` | pull — `resolveProvider()` | **IMPLEMENTED + TESTED** |
| `payout_recovery_active` | pull — `isSendAvailable()` | **IMPLEMENTED + TESTED** |

The four HTTP and readiness rows are marked not-yet-runtime-verified
deliberately: they are exercised with synthetic `req`/`res` objects
and by source assertions, but no live server has served a request
through them in this environment.

### Three production files changed, each minimally

**`server/server.js`** — one `app.use(httpMetricsMiddleware())`
above the health router, one `noteShutdownStarted()` as the first
statement of `performShutdown`, one `noteDrainResult()` inside the
existing `TIMED_OUT` branch. Route order, middleware order and the
9-step shutdown sequence are untouched, and tests assert the drain
still precedes the single `pgPool.end()`.

**`server/routes/health.routes.js`** — one `noteReadinessFailure()`
inside the `catch` block that already existed. The 503 below it is
unchanged.

**`server/operations/MetricsCollector.js`** — new; the pull layer.

---

## 2. What remains deliberately unwired

**No metrics HTTP endpoint.** Unchanged from CP204, for the same
reason: "may read operational metrics" is not the same privilege
as "may resolve reconciliation discrepancies". Reusing
`requireReconciliationOperator` would silently widen that
authority; adding a new authority value is a vocabulary and schema
decision. `operationalSnapshot()` is the programmatic surface.

**No external alert delivery.** `EXTERNAL_ALERT_DELIVERY =
NOT_IMPLEMENTED`, `ALERT_TRANSPORT = NOT_CONFIGURED`. The system
can now count a persistence failure; it still cannot tell anyone
at 3am. **Launch blocker, unchanged.**

**No vendor.** No Prometheus, OpenTelemetry, Datadog, Grafana,
CloudWatch or Sentry. No SDK, agent, exporter, credential or
dependency. `package.json` and `package-lock.json` are byte-identical.

**No global query instrumentation.** `database_query_failures_total`
stays in the vocabulary and is **DESIGNED ONLY**. Wrapping
`pool.query` would put a counter inside transaction paths that
move money — a cost with no proportionate benefit. The only
database metric is the readiness probe, which already had a
`catch`.

**No crash handlers.** The documented deliberate absence of
`uncaughtException` / `unhandledRejection` stands.

---

## 3. Metrics unavailable by pull — stated, not zeroed

A metric that silently reads 0 because nothing feeds it is worse
than an absent one: it looks like good news. `UNAVAILABLE_BY_PULL`
is returned in every snapshot.

| Metric | Why |
|---|---|
| `reconciliation_runs_total{outcome}` | `describeReconciliationHealth` reports `lastOutcome` only, not a count per outcome |
| `reconciliation_findings_total` | `newIncidentsLastRun` is per-run, not cumulative |
| `reconciliation_persistence_failures_total` | `consecutivePersistenceFailures` **resets on success** |
| `reconciliation_unresolved_total` | **REQUIRES_POSTGRESQL** — an open-discrepancy count is a query, not process state |
| `worker_entries_total{worker}` | `describeWorkerTracker` aggregates `started` across workers |
| `worker_drain_timeouts_total` | `lastDrainResult` describes only the most recent drain |
| `process_restarts_total` | **NOT IMPLEMENTED** — unknowable without durable storage |

The per-worker breakdown is the clearest example of the trade:
`describeWorkerTracker()` gives one aggregate `started`. Recording
that aggregate under a `worker` label would be a lie with good
formatting. Getting the real breakdown needs push instrumentation
inside `WorkerTracker` — exactly the edit this design avoids.

---

## 4. Metric and label vocabulary

Unchanged from CP204 — 12 counters, 6 gauges, 1 histogram; labels
`method`, `status_class`, `route_group`, `worker`, `outcome`,
`result`, each with a closed value set. See
`docs/CP204_MONITORING_CONTRACT.md`.

One primitive added: **`syncCounter(name, total)`**, which sets a
counter to `max(current, total)` so a pulled cumulative source can
be copied without ever moving a counter backwards. A source that
resets mid-process — a restarted subsystem, a cleared tracker —
cannot drag the metric down. Monotonicity is preserved, not
waived; the test resets `WorkerTracker` mid-run and asserts the
counter holds.

---

## 5. Cardinality

```
maximum possible series                       526
full method x route x status cross-product    293
10 000 distinct request paths                   2
200 consecutive collector runs              < 20
```

Measured, not asserted. The path is classified into a bounded
group and discarded; ten thousand URLs containing match IDs and
query strings produce two series.

---

## 6. Failure isolation

**A monitoring fault must never become a user-visible failure.**

- The middleware registers `res.once("finish")` and calls `next()`
  synchronously. `finish` fires after the response is flushed, so
  nothing it does can alter a status, header or body.
- The `finish` handler is wrapped in `try/catch`. Tested with a
  response whose `statusCode` getter **throws** — the request
  completes and nothing propagates. A positive control proves that
  getter really does throw when touched directly, so the test is
  exercising a real failure.
- `next()` receives no error argument; passing one would divert
  the request to the error handler.
- `noteReadinessFailure`, `noteShutdownStarted` and
  `noteDrainResult` each swallow their own errors. None is
  awaited, so none can delay a shutdown.
- `collectOperationalMetrics()` isolates each source: a throw in
  one does not prevent the others, and the result reports which
  sources were read and which failed.

**Only metric errors are isolated. No application error is
swallowed.**

---

## 7. Sensitive-data exclusions

Never a label name or value: `userId`, `walletId`, `withdrawalId`,
`discrepancyId`, `matchId`, `tournamentId`, `address`,
`providerTxId`, `username`, `email`, IP, `balance`, `amount`,
`currency`, JWT, token, session, cookie, `path`, `url`, `query`,
`userAgent`.

Enforced and tested: the raw URL and query string are stripped
before classification; sentinel values planted in a path appear
nowhere in a snapshot; refusal messages do not echo the rejected
value; the middleware reads only `method`, `url` and `statusCode`,
asserted by extracting its body and confirming it touches no
`req.body`, `req.headers`, `req.cookies`, `req.user` or `req.get()`.

---

## 8. Payout posture

```
withdrawal_send_enabled     0
payout_provider_configured  0
payout_recovery_active      0
```

Read from the real modules on **every** collection, never cached
at import — a cached posture would keep reporting "closed" after
the underlying value changed, which is the one failure this metric
exists to catch.

`0 / 0 / 0` is the correct permanent state. The alertable
condition is any of them becoming `1` without a reviewed
checkpoint.

**The metric cannot enable anything.** The test forces all three
gauges to `1` and then asserts `WITHDRAWAL_SEND_IMPLEMENTED` is
still `false`, `resolveProvider()` is still `NullPayoutProvider`,
`isSendAvailable()` is still `false`, `creationAllowed(production)`
is still `false`, and `submit()` still refuses. A further test
walks every production file and asserts **no production module
reads a metric** — metrics may be written by production code, never
read by it. An observation with no reader cannot become a control.

---

## 9. Still pending — machine-dependent

**PostgreSQL:** `reconciliation_unresolved_total` needs a real
query. The readiness-failure counter has never been observed
firing against an actually-unreachable database. The 51 DB-backed
suites remain **NOT RUN**.

**Windows:** `npm ci`, `npm run build` and the full suite on the
real target remain **NOT RUN**. CP205 changed no dependency and no
lockfile, so the build risk is unchanged from CP204 — but that is
reasoning, not evidence.

**Live request path:** the middleware has never served a real
request. It is inert by construction and by test, but "inert by
construction" is a claim about code, not an observation of a
running system.
