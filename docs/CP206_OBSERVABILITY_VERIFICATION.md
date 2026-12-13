# CP206 — Observability Verification

CP204 built the metric layer. CP205 wired it. **CP206 started the
real server and watched.**

## Evidence categories — never collapsed

| Category | Means |
|---|---|
| **LIVE_HTTP** | The real application bound a port; a real request crossed a real socket; the assertion read what actually got recorded |
| **LIVE_POSTGRESQL** | A real query against a real database |
| **HARNESS_RUNTIME** | The real code ran, no socket involved |
| **STATIC** | Source was read; nothing executed |
| **NOT_RUN** | Requires PostgreSQL or Windows |
| **ENVIRONMENT_BLOCKED** | Cannot run here at all |

A harness result is never described as live-runtime evidence, and
a static source assertion is never described as either.

---

## What was actually observed

The suite is `server/tests/OperationalMetricsLiveTest.js` —
**47 assertions, 0 failures**. It calls `startServer({ port: 0,
startSweeps: false })`, binds **127.0.0.1 on an ephemeral port**,
and drives real `fetch` requests through the full Express stack:
real routing, real sockets, real `finish` events.

```
listening on http://127.0.0.1:43001
```

`DB_NAME` is set to `cp206_live_scratch` for the run — **never
`pool_platform`**. Sweeps are disabled so no timer queries a
database that is not there.

### The startup guard fired first, and correctly

The first attempt to boot refused:

```
!! REFUSING TO START !!
DB_NAME is "pool_platform", a real-money database,
but NODE_ENV is not "production".
```

That refusal is a verification result in its own right: the
money-database guard works, and it was not bypassed by arming
production — the scratch name was used instead, exactly as the
guard's own message directs.

---

## 1. HTTP — LIVE_HTTP

| Observation | Result |
|---|---|
| `/healthz` served, counted as `route_group=health` | **LIVE_HTTP** |
| `/readyz` served, counted as `route_group=readiness` | **LIVE_HTTP** |
| `/api/wallet/<uuid>/balance` counted as `wallet` | **LIVE_HTTP** |
| `POST /api/payments/withdrawals` refused, counted | **LIVE_HTTP** |
| Unmatched sentinel path counted as `other` | **LIVE_HTTP** |
| Duration histogram recorded real timings | **LIVE_HTTP** |

### Privacy, tested with real headers over real sockets

A live request carried a cookie, an `Authorization: Bearer` token,
a `User-Agent` and an `X-Forwarded-For`. A separate request
carried a sentinel path and query string. **None of it appears in
the snapshot:**

```
/this-path-must-never-be-a-metric-label-9f8d7c   absent
?token=SENTINEL-TOKEN-4a2b                        absent
cookie: session=SENTINEL-COOKIE-ffff              absent
Authorization: Bearer SENTINEL-JWT-…              absent
User-Agent: SENTINEL-AGENT/1.0                    absent
X-Forwarded-For: 203.0.113.77                     absent
8f14e45f-ceea-467a-9f42-1f9a0d4b2c33 (path UUID)  absent
```

Each of those is paired with a control proving the detector fires
on a structure that *does* contain the sentinel. Without the
control, "absent" would also be satisfied by an empty snapshot.

---

## 2. Cardinality — measured, not asserted

```
theoretical ceiling, derived from the vocabulary    526
series after 300 DISTINCT LIVE URLs                  15  (delta 3)
series delta from 10 000 harness paths                1
```

**300 real requests to 300 distinct URLs produced 3 new series.**
The 10 000-path figure is **HARNESS_RUNTIME** and labelled as
such — 10 000 live requests would take minutes and flood the log,
and the two numbers are not conflated.

That single harness series is legitimate and worth explaining: the
live flood received `4xx` from the real router, the harness sent
`200`, so `{GET, gameplay, 2xx}` was genuinely new. A first
version of this check asserted a delta of exactly zero and failed
on that correct series. What matters is that the delta is bounded
by the vocabulary rather than by the number of paths — `F3b`
asserts every `gameplay` series carries only `method`,
`route_group` and `status_class`, nothing path-derived.

**16 illegal label combinations** — `userId`, `walletId`,
`withdrawalId`, `discrepancyId`, `address`, `balance`, `amount`,
`token`, `cookie`, `path`, `url`, and invalid values for every
bounded label — were each refused, and **created no series**.
`worker: "settlement"` is refused specifically: it is not a real
worker.

---

## 3. Readiness failure — LIVE_HTTP against a genuinely
## unreachable database

This is the strongest result CP206 produced, and it needs an exact
description.

```
[health] readiness failed: connect ECONNREFUSED 127.0.0.1:5432
GET /readyz -> 503
database_readiness_failures_total: 0 -> 1
```

The probe ran the **real** `SELECT 1` through the **real** route
and failed against a **genuinely absent** PostgreSQL. The counter
incremented by exactly one. Nothing was injected or mocked.

**What this is not:** observing a *healthy* database becoming
unreachable. This environment never had one. The transition case —
`/readyz` returning 200, then failing, then recovering — remains
**NOT_RUN** and needs PostgreSQL.

---

## 4. Payout posture — LIVE_HTTP

On the running server: `0 / 0 / 0`.

Then all three gauges were forced to `1`, and while they read `1`:

- `WITHDRAWAL_SEND_IMPLEMENTED` still `false`
- `resolveProvider()` still `NullPayoutProvider`
- `isSendAvailable()` still `false`
- `creationAllowed(production)` still `false`
- `submit()` still throws
- **a real `POST /api/payments/withdrawals` to the live server was
  still refused**

That last line is the one that matters, and it is a real request —
an earlier draft of this check asserted `(() => true)()`, which
proves nothing and was replaced.

**The gauge does not remember the lie.** The next collection
restored `0 / 0 / 0`, because the collector re-reads the real
modules every time rather than caching at import. A cached posture
would keep reporting "closed" after the underlying value changed,
which is the single failure this metric exists to catch.

---

## 5. Shutdown — LIVE_HTTP + STATIC

`stopServer()` was called on the running server.

- `shutdowns_total` incremented by exactly one — **LIVE_HTTP**
- the server stopped accepting connections — **LIVE_HTTP**
- worker drain still precedes the single `pgPool.end()` —
  **STATIC**, by paren-balanced extraction with a non-vacuity
  assertion that the body exceeds 2 000 characters
- no new `process.exit()` — **STATIC**

The ordering claim is deliberately labelled STATIC. The shutdown
*ran*, but observing the internal step order from outside the
process is not something this suite did.

---

## 6. Failure isolation

`H1` is **HARNESS_RUNTIME**: a response object whose `statusCode`
getter throws does not propagate out of the `finish` handler.

`H2` is **LIVE_HTTP**: after 300+ requests, sentinel headers,
forced gauges and injected failures, the live server still served
a normal request. Metrics traffic did not destabilise it.

---

## 7. Isolation and security — STATIC

```
outbound HTTP              0
provider.submit callers    0
payout credentials         0
payout SDK                 0
payout network             0
private keys               0
API keys                   0
wallet addresses           0
DATABASE_URL               0
```

The scanner strips comments, string literals **and regex
literals** — CP204 recorded a false positive where the redaction
detector matched its own pattern `/\bwhsec_[A-Za-z0-9]{16,}/i`.
With regex literals stripped, the count is 0.

`OperationalMetrics.js` imports **nothing**. `MetricsCollector.js`
imports five read-only describe/resolve functions and references
no pool, wallet, escrow, settlement or HTTP client.

---

## 8. What is still NOT_RUN

| Gate | Status |
|---|---|
| Full suite via `run-tests.mjs` | **OFFLINE ONLY** — 51 DB-backed suites not run |
| Readiness recovery transition | **NOT_RUN** — needs a healthy database to break |
| `reconciliation_unresolved_total` | **NOT_RUN** — REQUIRES_POSTGRESQL |
| Reconciliation `FINDINGS_PRESENT` / `PERSISTENCE_FAILURE` outcomes | **NOT_RUN** — would require manufacturing reconciliation rows, which CP206 forbids |
| `npm run build` | **ENVIRONMENT_BLOCKED** — `lightningcss` has no binding for this platform |
| `npm ci`, Node/npm record | **NOT_RUN** — Windows |
| Backup, restore, RPO, RTO | **NOT_RUN / NOT MEASURED** |

The reconciliation outcome cases deserve a note: reaching
`FINDINGS_PRESENT` or `PERSISTENCE_FAILURE` honestly requires a
real reconciliation run over real rows. Manufacturing those rows
to turn a metric green would be exactly the kind of test that
proves nothing, so they stay NOT_RUN.

---

## 9. Verified unchanged

Money gate 6/6. CP160 accounting untouched. Physics constants
`1/480`, `16`, `0.02`, `0.28`; **zero** files changed under
`src/game3d/`. No migration, no dependency, no `package-lock.json`
change. `DeploymentConfigTest` (116 assertions) passes, confirming
CORS, security headers, auth ordering, rate limiting and the
health/readiness contract are unaffected by the middleware.

**799 offline assertions across 12 suites, 0 failures, 0 skipped.**
