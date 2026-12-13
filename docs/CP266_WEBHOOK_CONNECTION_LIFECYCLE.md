# CP266 — Webhook Delivery Recovery & Connection-Lifecycle Integrity

**Status: PASS — CONNECTION LIFECYCLE PROVEN SAFE**

Frozen predecessor: CP265 (duplicate-path pool deadlock closed).
Production code changed by CP266: **none**.

---

## 1. The invariant

```
HTTP REQUEST → AUTHENTICATION → VALIDATION → TRANSACTION → INGESTION
→ COMMIT / ROLLBACK → CLIENT RELEASE → POOL REMAINS HEALTHY
```

For every reachable path:

```
NO CONNECTION LEAK / NO POOL WEDGE /
NO POISONED REUSABLE CLIENT / NO PARTIAL FINANCIAL EFFECT
```

CP263 proved only authenticated evidence enters the boundary.
CP264 analysed replay and delivery and **found a reachable pool
deadlock**, reporting BLOCKED. CP265 closed it with one token.
CP266 asks the next question: does the whole delivery lifecycle
stay connection-safe on every path, including the failing ones.

The answer is yes, and it is measured rather than argued.

---

## 2. What CP266 measured

`server/tests/WebhookConnectionLifecycleTest.js` —
**462 assertions, 0 failed**, ~27s against real PostgreSQL over a
disposable scratch database, driving the real Express route over
loopback HTTP.

### The lifecycle, read off the source

Acquire at line 362, `BEGIN` 366, `INSERT` 373, `COMMIT` 399,
`ROLLBACK` 409, duplicate read-back 446, `finally` 469, release
471. Exactly one acquisition and exactly one release; the release
is in the `finally`, so it runs on the accepted, duplicate and
thrown paths alike; no query, commit or rollback appears after it.

### The connection ledger

Every workload was run through a counting pool facade that tracks
`acquired`, `released`, live, peak, pool-level queries, double
releases and use-after-release.

| workload | acquired | released | peak | pool queries |
|---|---|---|---|---|
| single accept | 1 | 1 | 1 | 0 |
| single duplicate | 2 | 2 | 1 | 0 |
| invalid envelope | 0 | 0 | 0 | 0 |
| 32 concurrent duplicates | 33 | 33 | 8 | 0 |
| 32 concurrent first deliveries | 32 | 32 | 8 | 0 |
| failing request | 1 | 1 | 1 | 0 |

Double releases: 0. Use-after-release: 0. Every reachable outcome
— five invalid shapes, three acceptances, two duplicate shapes and
a thrown path — was audited individually and every ledger balanced.

**The invalid path takes no connection at all.** Validation
refuses before the acquisition, and that is measured, not read.

### The starved-pool matrix

16 concurrent duplicates against pool sizes 1, 2, 3, 4, 6 and 8.
Every row completed; every one of the 16 returned DUPLICATE; the
ledger balanced at every size; the durable identity stayed at one
row. **A pool of ONE survived sixteen concurrent duplicates** —
the strongest available disproof of nested acquisition, because a
single connection cannot satisfy a nested request at all.

CP264's deadlock threshold tracked pool size exactly. It no longer
exists at any size.

### Non-vacuity

The same harness, pointed at a caller that holds a client while
asking the same pool for another, **BAILS at pool size 2**. The
control experiment still reproduces CP264's wedge, so the matrix
above is a real measurement and not a vacuously passing loop.

### Sustained reuse through one connection

120 requests (40 accepted / 40 duplicate / 40 invalid) through a
pool of **one**, forcing every request onto the same physical
connection. None threw. The connection was clean afterwards and
not sitting in a transaction. Then 12 cycles of *real* server-side
cancellation followed by a valid request, also through a pool of
one: 12 cancellations, 12 successes.

### Real failure injection

Not a proxy that throws before PostgreSQL sees the command —
CP265 established that such an injection creates an unreachable
poisoned-client artefact. CP266 used two mechanisms that
production can actually reach:

* **57014** — another connection holds `ACCESS EXCLUSIVE` on
  `payment_events`, so the INSERT genuinely blocks and PostgreSQL
  cancels it under `statement_timeout`.
* **57P01** — `pg_terminate_backend`.

Both surfaced as thrown errors, neither was swallowed or reported
as success, and no durable identity survived either.

### The soak

1,000 requests at concurrency 16 in **1550ms**, with an exact
outcome split: 200 new (201), 200 duplicate (200), 200 conflicting
duplicate (200), 200 forged (401), 200 malformed (400).

Exactly 200 new events exist. The duplicate identity still has one
row after 400 deliveries against it. Zero ledger rows, zero
balance movement, zero attempts consumed. Nothing idle in
transaction, nobody waiting, the pool within its own max.

Latency: `p50=26ms p95=43ms p99=79ms max=109ms n=1000`. **Recorded,
not judged** — the brief asks for the percentiles and forbids
turning latency into a security verdict.

### Database restart

Every backend terminated mid-flight. The same delivery is still a
duplicate afterwards: the durable index remains the only
authority, which is why the restart changed nothing. No in-memory
replay cache and no durable replay table were added.

---

## 3. Two findings recorded rather than "fixed"

### REQUEST CANCELLATION PROPAGATION = NOT PRESENT

Measured, not assumed. The route registers no `close` or
`aborted` handler, consults no `AbortSignal`, and passes none to
the database. Express does not propagate a client disconnect to
PostgreSQL here. CP266 does not invent that it does.

This is not a leak: a request whose client has gone away still
completes its transaction and still releases its client. The
lifecycle invariant holds; only cancellation is absent.

### VERIFICATION_UNAVAILABLE = NOT REACHABLE

CP266 expected a blank signing secret to drive the route into its
500 `VERIFICATION_UNAVAILABLE` branch. It does not.
`webhookSecret()` maps a blank or absent value to `null`, the
deposit-posture gate then answers **404 NOT_FOUND** before
verification runs, and any non-blank secret is usable — so
`verifySignature` cannot throw from this route. A non-Buffer body
is already refused by the `raw === null` gate.

The branch exists in the source and cannot be reached by any
envelope, header or configuration the route accepts. Per this
checkpoint's own rule — *only classify a state as a production
defect if the application can actually reach it* — that is
recorded, and the mutant that targeted it was redesigned.

### Replay detection

Still **NOT PRESENT**. CP264's finding is re-measured, not
re-litigated, and CP266 adds nothing to it. Authentication,
duplicate detection, replay detection and financial idempotency
remain four different things.

---

## 4. Phase 18 — the mutation campaign

**82 mutants across eight families. 82 KILLED, 0 survived,
0 invalid, 0 unresolved crashes.**

| family | mutants |
|---|---|
| CLIENT LIFECYCLE | 14 |
| TRANSACTION | 10 |
| ERROR HANDLING | 10 |
| CONCURRENCY | 10 |
| AUTHENTICATION | 10 |
| IDEMPOTENCY | 10 |
| RETRY | 8 |
| REQUEST LIFECYCLE | 10 |

### Seventeen survived the first pass

Every one was a real hole in the suite, not a harmless mutation.
They clustered into five groups, and section AA closes all of
them:

* the route's 500 paths were never driven over real HTTP
  (EH05, EH06, EH08)
* the `signature_verified` **column** was never read back after a
  real delivery (AU02)
* `verifySignature`'s own refusals were never called directly
  (AU07, AU08)
* the raw-body middleware's guarantees were asserted in prose only
  (AU09, RL03, RL06, RL07)
* the retry family was named but never measured (RT04–RT08)

Driving the 500 path needed a **real, reachable** ingestion
failure rather than an injected proxy. JSON permits `\u0000` in a
string; `validateEnvelope` checks type and length and has no
reason to reject it; PostgreSQL then refuses the INSERT with
`22021`. So a provider really can drive this route into its catch
block with one legitimate-looking delivery — and it answers 500
`INGESTION_FAILED`, stores nothing, and returns its connection.

### Three mutants were not simply re-run

* **AU01 → AU01R.** The original replaced the route's
  `signatureVerified: authentic === true` with a bare `true`. It
  is **equivalent**: the handler returns 401 unless `authentic` is
  already true, so at that point the expression can only *be*
  true. Redesigned to flip the *ingestion default* to `true`,
  where the difference is observable — and killed.
* **RL10 → RL10R.** Targeted the unreachable
  `VERIFICATION_UNAVAILABLE` branch (above). An unreachable branch
  cannot be killed by any test. Redesigned onto the nearest
  reachable refusal on the same arc — a missing signature header —
  and killed.
* **RT05 repaired.** The first form renamed an unused copy of the
  exhaustion predicate and left the exported constant intact, so
  it mutated nothing. That is an invalid mutant, not a survivor.
  Repaired and killed.

---

## 5. Regression, posture and physics

**216 suites, 23,192 assertions, 0 failed.** Exactly the CP265
baseline of 22,730 plus CP266's 462.

Three suites failed inside the chunked batch driver and were
**green when re-run individually**. Recorded honestly rather than
silently corrected: this sandbox does not keep the PostgreSQL
postmaster alive across tool calls, so the driver restarts it
between chunks and a dropped connection surfaces as a suite-level
error.

| suite | in batch | alone |
|---|---|---|
| TournamentFinalisationRecoveryE2ETest | 100 / 1 | 101 / 0 |
| TournamentReconnectE2ETest | 47 / 1 | 48 / 0 |
| WebhookAuthenticityBoundaryTest | late pool error | 300 / 0, exit 0 |

`npm audit --omit=dev`: **0 vulnerabilities**.

`npm run build`: **fails in this sandbox for an environmental
reason and is reported, not hidden.** 108 modules transformed,
then `Cannot find module '../lightningcss.linux-x64-gnu.node'`.
Only `lightningcss-win32-x64-msvc` is installed — these
`node_modules` were installed on Windows, and the Linux sandbox
cannot load the native CSS minifier. CP266 changed no client
code, so this is not a CP266 regression.

### Physics immutability

Byte-identical CP256 → CP266:

| file | sha256 |
|---|---|
| `src/game3d/physics/PhysicsConstants.js` | `add149d0317e05dfe7a4d4494069d7dbaeb228ae8288d1cb31aadf8f793e464a` |
| `src/game3d/gameplay/TurnController3D.js` | `08a8bf85c7239f4ee322dac8d784ce4e4e013fa14bcca584441e6af225ec4644` |
| `server/game/ServerPoolSimulation.js` | `d370c7dd533c90d08fd7da54b2289853ea8e72200f1900d1b779705c78581d2d` |

physics + gameplay tree digest:
`0cff9e2948c990f85bc2322c4a12dea5780d1ade8d73e668bdb9ce525f1750e4`

### Production posture

The webhook closure is still exactly eight files, all unchanged:

```
server/config/database.js      1bcec8dd6328d098
server/config/deployment.js    08741a7c318cb5ed
server/config/deposits.js      e7bcbc3705b01f27
server/config/payments.js      e3a4dd11e359d805
server/middleware/rawBody.js   748fcc749b166776
server/payments/PaymentEventIngestion.js  2265435975b3cb9e
server/payments/signature.js   3810dadd467b356b
server/routes/payments.routes.js  d324a6f95ed26e9e
```

`PaymentEventIngestion.js` still carries CP265's post-fix hash.

The production pool is still `new Pool({host, port, user,
password, database, ssl})` with **no `max`**, so pg's default of
10 applies. CP266 did not raise it — raising the pool was
explicitly forbidden, and the starved-pool matrix shows why it was
never the answer.

Deposits and withdrawals remain inactive. No provider is
configured. No credentials, no real secrets. No migration was
added. Accounting semantics are unchanged.

---

## 6. One harness change worth naming

The test pools — **not production** — now pass
`connectionTimeoutMillis: 4000`.

Without it, a mutation that leaks a connection does not make the
suite *fail*; it makes it *hang*, because `pool.connect()` waits
forever on an exhausted pool. A hang produces no tally, and the
mutation harness scores a missing tally as a crash rather than a
kill. A leaked connection would therefore have been filed under
"unresolved" — exactly the wrong answer for the defect class this
checkpoint exists to detect.

For the same reason the suite carries a 75-second liveness
watchdog that records a *failed assertion* — which it is — rather
than dying quietly.

Production has no acquisition timeout and must not: the posture
audit asserts `server/config/database.js` still passes none.

---

## 7. Boundary

```
CP263  WEBHOOK AUTHENTICITY
CP264  REPLAY / DELIVERY ANALYSIS      (BLOCKED → deadlock found)
CP265  DUPLICATE-PATH LIVENESS         (closed, one token)
CP266  CONNECTION LIFECYCLE / RECOVERY (this document)
CP262  IDEMPOTENT FINANCIAL INGESTION
```

**CP266 STATUS: PASS**
