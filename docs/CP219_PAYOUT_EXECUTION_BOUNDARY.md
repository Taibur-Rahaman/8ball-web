# CP219 — Payout Execution & Safety Boundary

Status: **PASS**, in the sense CP219 defines. Withdrawals are
**not** commercially live. No provider, no network, no credentials,
no payout has ever left this process.

---

## 1. What exists, and what does not

The withdrawal **accounting** architecture is complete and sound:
a seven-state machine with terminal states that have no outgoing
edges, CP160 reservation semantics, a settlement service that
re-locks the row under `FOR UPDATE`, fourteen CHECK constraints,
bounded recovery with a 12-attempt ceiling escalating to
`REVIEW_REQUIRED`, a provider-independent contract, and a
read-only reconciler.

The **execution** boundary does not exist at all:

```
buildPayoutRequest        no production caller
isLiveSubmittable         no production caller
validateSubmissionResult  no production caller
validateLookupResult      no production caller
implementsContract        no production caller
reapPayouts               no production caller
```

A withdrawal is RESERVED by the route and then nothing in this
repository ever submits it. That is the **correct** state while no
rail exists, and CP219's own instruction is that wiring recovery
must not create a path to an unimplemented provider. It also means
most of A1–A50 has no behaviour to assert against, and this
checkpoint says so rather than inventing some.

`PayoutExecutionSafetyTest` section E records the fact and **binds
it** to `WITHDRAWAL_SEND_IMPLEMENTED`: the day a rail is wired,
E1/E2 fail unless the contract is wired with it. That is the
CP217-A31 pattern, which earned its place when CP218 flipped it.

## 2. Three real defects found

### 2.1 The provider evidence was validated and then discarded

`transitionWithdrawal` checked `evidence.provider` and
`evidence.providerTxId` — the state machine has required them for
`-> PAID` since CP180 — and then wrote neither to the row. A PAID
withdrawal had `provider` and `provider_tx_id` **NULL**.

Three consequences:

1. migration 012's unique index on `(provider, provider_tx_id)`
   guarded nothing, because the columns it indexes were never
   populated. **One rail transaction could have settled two
   withdrawals.**
2. Reconciliation cannot detect "PAID without provider evidence"
   against a column that is always NULL.
3. An operator reconciling against a rail statement had no
   transaction id to reconcile with.

Fixed: both columns are written in the **same statement** as the
status, `COALESCE`d so no later transition can blank them.

### 2.2 The schema did not require PAID to carry evidence

012 wrote `withdrawals_tx_needs_provider` — a transaction id
implies a provider — which is the **converse** claim. A PAID row
with both columns NULL was perfectly legal.

Migration **020** adds `withdrawals_paid_needs_evidence`: a PAID
row must have both. This is the answer to "what if the application
were bypassed", the mirror of CP218's
`payment_event_credited_is_authentic`. It was this constraint that
surfaced defect 2.1.

### 2.3 The sending side had no network allowlist

`isLiveSubmittable` checked only that the network was non-empty
and was not the `NETWORK_UNRESOLVED` sentinel. So `network: "TRON"`
— or `"banana"` — produced a request the contract called
live-submittable, while the **receiving** side has refused every
network since CP217 because its allowlist is empty.

The sentinel stops a request that *admits* it has no network. It
does nothing about one that names a chain nobody approved, which
is the case that sends money somewhere nobody controls.

Fixed: `SUPPORTED_PAYOUT_NETWORKS`, empty, the exact counterpart of
`SUPPORTED_DEPOSIT_NETWORKS`. **No network is enabled** — the list
being empty means every input is now refused.

## 3. The invariants that hold

**UNKNOWN is never PAID.** `OUTCOME_EVIDENCE_FOR` maps `UNKNOWN`
and `REVIEW_REQUIRED` to `REVIEW_REQUIRED`, and only `PAID` to
PAID. A `TIMEOUT` is classified `AMBIGUOUS`, not retryable —
"sending again after a timeout is how one withdrawal becomes two
transfers". An unrecognised failure code returns `null`, which a
caller must treat as ambiguous.

**Recovery looks up; it never sends.** There is no `.submit(` call
anywhere in `PayoutRecoveryWorker`. Exhausted attempts escalate to
`REVIEW_REQUIRED` with the funds still locked; nothing auto-refunds
an unknown payout.

**Terminal means terminal.** PAID, FAILED and CANCELLED have empty
target lists, checked before the table so the refusal says *why*.
A worker cannot resolve a review; that needs an identified
operator, and no route exposes one.

**The operation identity is deterministic.** `operationId` **is**
`withdrawals.id` — not derived from it, not a hash, not a second
identity to keep in step. One withdrawal, one payout operation.

**Accounting is unchanged.** CP160 semantics preserved; PAID takes
from `locked` and leaves `available` alone, with exactly one
negative WITHDRAW ledger row.

## 4. Recovery wiring — deliberately still absent

`reapPayouts` is not called from `server.js` and CP219 did not
wire it. Wiring it would create a path from a scheduled sweep to
`resolveProvider()`, which returns `NullPayoutProvider`, whose
every method throws. The sweep would spend attempts on a fact
about configuration and march real withdrawals toward
`REVIEW_REQUIRED` — manufacturing human work out of the absence of
a rail.

It is wired the day a provider exists, and not before.

## 5. Production gate

```
WITHDRAWAL_SEND_IMPLEMENTED = false
isSendAvailable()           = false
resolveProvider()           = NullPayoutProvider (name "NONE")
production creationAllowed  = false  (WITHDRAWALS_UNAVAILABLE)
SUPPORTED_PAYOUT_NETWORKS   = []
```

Unchanged by CP219 except that the network allowlist now closes a
hole rather than leaving one.

## 6. Remaining blockers

Unchanged from CP214. **P0:** deposit rail, withdrawal payout
provider, USDT network selection, KYC/AML/sanctions,
licensing/jurisdiction/geofencing. **P1:** alert transport, payout
recovery wiring, off-host backup + encryption, backup scheduling.
