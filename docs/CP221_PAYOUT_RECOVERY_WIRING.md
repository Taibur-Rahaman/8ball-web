# CP221 — Payout Recovery Wiring

Status: **PASS**. Payout is **not** commercially live. No provider,
no network, no credentials, and no payout has ever left this
process.

The last P1 from CP214 is closed.

---

## 1. What existed

`reapPayouts` has existed since CP181 — bounded, idempotent,
lookup-only, with a 12-attempt ceiling escalating to
`REVIEW_REQUIRED`, claiming rows with `FOR UPDATE SKIP LOCKED` and
committing the claim **before** any rail call. It had **no
production caller at all**.

CP219 recorded that and deliberately left it unwired, with the
reason: wiring it would route a scheduled sweep into
`NullPayoutProvider`, spend attempts on a fact about
configuration, and march real withdrawals toward
`REVIEW_REQUIRED` — manufacturing human work out of the absence of
a rail.

## 2. What changed

The absence is now a **safe no-op** rather than an error path:

| Condition | Behaviour |
| --- | --- |
| no provider implemented | return `NO_PROVIDER` before claiming (CP181) |
| no payout network configured | return `NO_NETWORK` before claiming (**CP221**) |

The second guard is CP221's addition. CP220 built
`SUPPORTED_PAYOUT_NETWORKS` for exactly this question and left it
empty; the worker had no reason to consult it while the provider
gate refused first, so it never did. A rail that says it can send,
on a chain nobody approved, is a half-built capability — the state
most likely to move money by accident.

Both are facts about **configuration**. Neither claims a row and
neither costs a withdrawal an attempt. A live probe with a `db`
that throws on any use returns `NO_PROVIDER` / `claimed: 0`: the
sweep does not even reach PostgreSQL.

## 3. The wiring

One call, inside `runReaperOnce`, in its own `try/catch`:

```js
const payouts = await reapPayouts();
```

**No arguments.** Every default resolves to its production value —
`resolveProvider()`, `SUPPORTED_PAYOUT_NETWORKS`, and the limit,
grace and ceiling constants in the worker. Nothing at the call site
can widen them, and `W4`/`E6` pin that.

Placed there rather than on its own timer so it inherits, for free,
every lifecycle guard the other three sweeps already sit behind:

- **`isShuttingDown()` first**, before the overlap check and before
  anything asks PostgreSQL for work — no new work after drain
  begins, including from a timer callback already queued when
  `clearInterval` ran.
- **the `reaperRunning` overlap guard** — iteration N+1 cannot
  start while N is running.
- **the single bounded scheduler** — one `setInterval`, `unref`'d,
  plus one `startup` pass. No sub-hour polling was added.
- **its own `try/catch`** — a failure here cannot stop the
  matchmaking, payment-event or reconciliation sweeps.

## 4. Logging

Counts and a stable code only. No withdrawal id, no user id, no
amount, no destination, no provider response. The inert-posture
line is emitted **once**, at startup — an operator should learn
that payout recovery is inert and why, without it becoming five
lines an hour forever.

## 5. What is unchanged

Recovery still contains **no `.submit(` call anywhere**. UNKNOWN
still maps to `REVIEW_REQUIRED` with funds locked. The ceiling is
still 12. Only `SUBMITTING` and `SUBMITTED` are recoverable.
`REVIEW_REQUIRED` remains an operator boundary, and reconciliation
remains the read-only detector.

```
WITHDRAWAL_SEND_IMPLEMENTED = false
resolveProvider()           = NONE, implemented false
SUPPORTED_PAYOUT_NETWORKS   = []
SUPPORTED_DEPOSIT_NETWORKS  = []
production withdrawal creation = false
```

## 6. Bindings that flipped

Four assertions recorded "recovery is unwired". CP221 flipped each
deliberately, and each was **narrowed rather than dropped**:

- `PayoutExecutionSafetyTest` E1 — the binding now covers only the
  five functions that could build or judge a **submission**;
  `reapPayouts` gets E5–E7 proving why wiring it is safe.
- `PayoutExecutionSafetyTest` E3 — inverted, with the reason.
- `WorkerLifecycleTest` I1 — now **exactly one** caller, and it
  must be `server/server.js`; I1b/I1c added.
- `PayoutRecoveryWorkerTest` S18 — same narrowing; F-4 closed.
- `PayoutProviderContractTest` M7 — the recovery worker now imports
  `SUPPORTED_PAYOUT_NETWORKS`. That is a configuration **read**;
  M7b asserts no submission machinery is imported, M7c that no
  submit call exists.

## 7. Remaining blockers

**P0:** deposit rail · withdrawal payout provider · USDT network
selection · KYC/AML/sanctions · licensing/jurisdiction/geofencing.
**P1:** external alert transport · off-host backup + encryption ·
backup scheduling. *(Payout recovery wiring is now closed.)*
