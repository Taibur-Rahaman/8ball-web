# CP390 — IMPLEMENT NOWPAYMENTS PROVIDER SEAM

## CP390 STATUS: **PARTIAL** — provider seam built and verified; **route integration STOPPED** at a test-pinned architectural boundary

```
NowPaymentsAdapterTest       102 passed, 0 failed   (new)
NowPaymentsSignatureTest      33 passed, 0 failed   (unchanged)
WebhookSignatureTest          93 passed, 0 failed   (unchanged, L5 passing)
9 further source-scanning suites            0 failed
PROTECTED                     7/7 VERIFIED   (6 + signature.js)
PHYSICS                       all four digests unchanged
SUPPORTED_DEPOSIT_NETWORKS    [] — still empty
server/payments               32 entries — nothing added
```

Evidence: `docs/CP390-NOWPAYMENTS-PROVIDER-SEAM-20261002-175528.txt` (67 lines).

Everything that could be built without touching a protected or test-pinned file
was built, tested and verified. The IPN **route** could not be, and §7's own
instruction is why I stopped rather than forced it.

---

## 1. The seam question, answered precisely

CP390 §7: *"Locate the existing deposit webhook/IPN routing architecture first…
STOP immediately and report the exact blocker if any existing architecture does
not provide the required seam."*

The answer is split, and the split is the whole finding.

**The ingestion layer IS provider-neutral.** `PaymentEventIngestion.js`
`validateEnvelope()` (`:124`) reads `envelope.provider` as a trimmed, upper-cased
string bounded by `PROVIDER_MAX` (the column is `VARCHAR(30)`). A second rail
needs no change there at all.

**The route layer is single-provider by construction**, and four separate tests
hold it that way:

| Pin | Where | What it forbids |
|---|---|---|
| `K5` | `WebhookSignatureTest:572` | more than ONE `app.use(RAW_BODY_PATH` in `server.js` |
| `L1` | `WebhookSignatureTest:605` | more than ONE route in `payments.routes.js` |
| `L1b` | `WebhookSignatureTest:609` | that route being anything but a POST |
| `L1c` | `WebhookSignatureTest:614` | any **other** router referencing `/api/payments/webhook` |
| `L2` / `L2b` | `WebhookSignatureTest:621` | the mount drifting from `app.use(RAW_BODY_PATH, paymentsRoutes)`, or a bare handler beneath it |

So all four ways in are closed:

1. **A second route in `payments.routes.js`** → breaks `L1` (exactly one route).
2. **A new router on the same path** → breaks `L1c`.
3. **A new router on its own path with its own raw-body capture** → breaks `K5`,
   *and* requires editing `server/server.js`, which is a **protected file**.
   §17: *"If integration appears to require changing a protected file, STOP and
   report the exact reason instead of modifying it."*
4. **A provider branch inside the single existing route** → does not break the
   static pins, but see §2 below.

### And there is a second missing seam, not just a dispatch one

This is the part I would have missed by only looking at signatures.

The route does `envelope = JSON.parse(raw)` and passes **that object directly**
to `ingestPaymentEvent`. There is no adapter invocation point anywhere between
the bytes and the ingestion call. And `validateEnvelope` requires
`provider`, `externalId`, `amount` (as a `number`), `currency` and `reference` —

```
NOWPayments IPN carries:  payment_id, payment_status, actually_paid,
                          pay_currency, price_currency, order_id
```

**Not one of those names matches.** A NOWPayments IPN arriving at the existing
route today, even with a valid signature, would be refused `MISSING_PROVIDER`.
So integration needs a normalisation step that the route has no slot for — which
is exactly what "does not provide the required seam" means.

## 2. Why I did not take option 4

A provider branch inside the one route survives every static pin, so it was
tempting. I rejected it on evidence, not preference:

- The four suites that would detect a regression in that route —
  `WebhookAuthenticityBoundaryTest`, `WebhookReplayDeliverySafetyTest`,
  `IngestionIdempotencyBoundaryTest`, `WebhookConnectionLifecycleTest` — **all
  self-skip for want of PostgreSQL in this container.** They are recorded as
  **NOT RUN**, per §19 and the standing rule that a DB self-skip is never a PASS.
- That route is the **sole money ingress** for the entire platform.
- Editing the one money ingress while the only four tests that guard it cannot
  execute is precisely the situation this process exists to prevent.

I can write that branch in ten minutes. I should not write it blind, and CP390
does not ask me to.

## 3. What was built — all of it verifiable here

```
server/providers/nowpayments/config.js     credentials (presence only), ids, posture
server/providers/nowpayments/networks.js   USDT currency-code -> canonical network
server/providers/nowpayments/status.js     the nine statuses -> disposition
server/providers/nowpayments/amount.js     decimal -> integer minor units, lossless
server/providers/nowpayments/adapter.js    verify / normalise / capability
server/providers/nowpayments/client.js     create-payment, timeout never retried
server/tests/NowPaymentsAdapterTest.js     102 assertions
```

Two modules beyond the four §1 named. `amount.js` and `networks.js` are split out
because each carries a money-critical decision that deserves its own tests
rather than being buried in the adapter; both live under
`server/providers/nowpayments/` as required.

### The money path — the only part I was genuinely worried about

CP374's finding was that *"a wrong amount/decimals mapping is a money bug that
every test in this repository would pass."* So the conversion is the one place I
went further than asked.

**`JSON.parse` destroys the digits before any adapter can see them.** A provider
sending `10.123456789012345678` becomes `10.123456789012346` the instant it is
parsed — `B10` asserts that loss directly rather than claiming it. So
`normalise()` reads the amount as **literal text out of the raw Buffer**:

```
B11  the raw literal keeps every character, where the parse did not
B12  and converts exactly, where the parsed Number refuses
D15  the amount reaches the observation from the BYTES
```

This also turned out to be *why* `DEPOSIT_ADAPTER_INTERFACE` declares
`normalise(rawBody: Buffer)` rather than handing over a parsed object. The bytes
are the only lossless source, and the interface was written to keep them
available. I had read that signature as a signature-ordering concern; it is also
a money-precision one.

Excess precision is **refused, never rounded** (`B5`). There is no correct
rounding of money: down steals from the player, up credits funds that never
arrived. `B14` also refuses a **duplicated** `actually_paid` key — legal JSON
where `JSON.parse` silently keeps the last value, which a signed sender should
not get to choose.

### Status — exactly one state credits

```
finished                          CREDITABLE   <- the only one
waiting / confirming / confirmed / sending      PENDING
partially_paid                    REVIEW
failed / refunded / expired       REFUSED
anything unrecognised             REVIEW
```

`A2` asserts the creditable count is **1**. `confirmed` does not credit (`A4`):
it means the chain confirmed to *the provider*, and the provider's own lifecycle
continues through `sending`. Crediting there would credit an intermediate state,
which is what `DepositProviderContract` means by *"the assumption that costs
money is the optimistic one."*

### Idempotency — a derived identity, declared as such

NOWPayments documents **no per-event id**. `payment_id` identifies the *payment*,
and one payment emits several IPNs. Using it alone would make a status
*transition* look like a duplicate, and the finishing IPN would be discarded.

So the event identity is `<payment_id>:<payment_status>`:

```
D10  a REDELIVERY of the same status yields the SAME event id   (idempotent)
D11  a status TRANSITION yields a DIFFERENT event id            (not swallowed)
D12  externalTransactionId stays the immutable payment_id
```

This is a **construction, not a provider guarantee** — CP183 records
`unique_external_id` as not documented for this purpose, and CP388 §9 required
it not be assumed away. It is written down so it can be replaced the moment the
provider documents something better.

### Timeout — never retried, and now actually tested

`RETRY_ON_TIMEOUT = false`, `MAX_ATTEMPTS = 1`. With no documented idempotency
key and no lookup by our own id, a retry cannot be proven to be the same request
— it could mint a **second payment address** for one intent, and funds sent to
the one we are not watching are stranded. One stalled deposit an operator can
see beats a second address nobody knows about.

`createPayment` gained an `options.networks` parameter defaulting to
`SUPPORTED_DEPOSIT_NETWORKS`. Without it the activation gate refuses everything
and the timeout branch is **unreachable and therefore untestable**. This is the
same seam `validateObservation` already provides (`{ networks = SUPPORTED_DEPOSIT_NETWORKS }`)
— an existing convention, not a new one. Production behaviour is unchanged:
`H2` proves the default path still refuses and opens no socket.

### Fail-closed, proven both ways

```
F1  TODAY the contract REFUSES the observation  -> NETWORK_UNSUPPORTED
F2  with a network injected, it is ACCEPTED
```

`F1` alone would be satisfied by an adapter that produces garbage. `F2` is what
proves the mapping is actually contract-shaped. The rail is inert in production
by existing design — `SUPPORTED_DEPOSIT_NETWORKS` is untouched and still `[]`.

## 4. One documented deviation from the declared interface

`DEPOSIT_ADAPTER_INTERFACE` says `verify` *"must not parse before verifying."*

**NOWPayments cannot satisfy that clause, and no implementation choice changes
it.** Its signature is HMAC-SHA512 over key-**sorted, re-serialised** JSON, so
producing the signed message *requires* parsing. CP184:252 and CP388 §5 agree on
the scheme independently.

What the clause exists to protect is preserved: `verify()` and `normalise()` take
the **same immutable raw Buffer**, neither accepts a parsed object from a caller,
`normalise()` re-reads the bytes rather than inheriting a parse, and the amount
comes from the raw text. So no parsed object lives between the two steps that
could be substituted. The *exact bytes* and *timing-safe* clauses are met in
full.

I am reporting this rather than absorbing it quietly, because it is the same
contradiction CP388 found at the `signature.js` level reappearing at the
interface level — and it is the honest reason the NOWPayments verifier must stay
in its own file.

## 5. Two of my own detectors failed first — and that was the point

The test matrix initially reported **98 passed, 2 failed**, both in my own
architecture scanners:

```
FAIL  I2 NOT ONE provider file imports the shared raw-byte verifier
FAIL  I7 no credential literal is written into any source file
```

Neither was a real violation. `I2` fired on my own comments *explaining* why the
two signature schemes stay separate; `I7` fired on `config.js`'s comment quoting
`NOWPAYMENTS_IPN_SECRET=" "` while explaining that whitespace is not a
credential.

This is **exactly the defect I introduced in CP359 and fixed in CP361** — a
comment quoting the thing a scanner looks for. Both now scan `executable()`
source, using the CP352-corrected ordering (`//` lines stripped **first**, block
comments second; the other order is the CP351 false-opener bug that silently
empties the scan).

`I2b` and `I5` are the non-vacuity twins — `I5` asserts the comments *do* still
name the banned float operations, so the stripping is load-bearing rather than
decorative. Without it, `I4` would pass on a file with no comments at all and
prove nothing.

## 6. Integrity

```
HASH PASS | server/server.js
HASH PASS | server/net/PlayerDisconnectGrace.js
HASH PASS | server/services/MatchAbandonmentService.js
HASH PASS | server/services/MatchSettlementService.js
HASH PASS | src/game3d/gameplay/GameplayScene.js
HASH PASS | src/game3d/physics/PhysicsConstants.js
HASH PASS | server/payments/signature.js
PROTECTED: 7/7 VERIFIED

PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

`server/payments` holds **32 entries, zero rail-named** — `L5` passing.
`payments.routes.js` declares **1 route**. `server.js` has **1** raw-body mount.
No route, contract, accounting, settlement or physics file was modified. No
credential written; `.env.example` untouched. No network activated.

## 7. Verification I could not do here, stated plainly

Per §19 — *"If PostgreSQL is unavailable: report the DB-dependent suites as
SKIPPED/NOT RUN, do not call that a full verification"*:

```
NOT RUN  WebhookAuthenticityBoundaryTest     } the three suites carrying the
NOT RUN  WebhookReplayDeliverySafetyTest     } source-text pins on
NOT RUN  IngestionIdempotencyBoundaryTest    } verifySignature(raw, signature, secret)
NOT RUN  WebhookConnectionLifecycleTest
NOT RUN  PaymentEventIngestionTest / PaymentEventFlowTest / PaymentConcurrencyTest
```

Also not run: full `npm test` (exceeds the ~175 s tool-call ceiling) and
`npm run build` (fails on Windows-provisioned `node_modules`). **This is not a
full verification.** Last complete run remains Windows 2026-10-01: 227 suites,
24,444 assertions, 0 failures.

CP390 adds two suites since then (CP389's and this one), so the Windows baseline
should read **229 suites** on the next run.

## 8. The decision I need, to finish this

The provider seam is done. The route is one short, deliberate change, and there
are two defensible ways to make it:

**Option A — a provider branch in the single existing route.** Detect the
NOWPayments header, verify with its scheme, normalise through the adapter, call
the same `ingestPaymentEvent`. Survives every static pin, adds no route, no
mount, no `server.js` edit. **Must be verified on Windows with PostgreSQL**,
because the four guarding suites cannot run here.

**Option B — relax `L1` deliberately** to permit a second POST on the same path,
making the multi-rail intent explicit in the test rather than implicit in a
branch. Cleaner to read; edits a money-safety test, which I will not do on my
own initiative.

I would take **A**, and I would run it on the Windows host rather than here.

What I will not do is edit the platform's only money ingress while the four
tests that guard it are unrunnable — or invent a second credit path to avoid
touching it, which §7 rules out and which would be the genuinely dangerous
option.
