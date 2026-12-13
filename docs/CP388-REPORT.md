# CP388 — NOWPAYMENTS DEPOSIT ADAPTER

## CP388 STATUS: **STOPPED AT §5** — architecture decision required

No code written. No contract weakened. Protected baseline 6/6, physics unchanged.

Evidence: `docs/CP388-NOWPAYMENTS-DEPOSIT-ADAPTER-20261002-165010.txt` (93 lines).

§4 and §20 both say to stop and report rather than weaken the contract or invent a
capability. This is that case, and it is a single, decidable question.

---

## First — §5 resolved the CP387 contradiction

CP387 §7 said raw-body HMAC. CP388 §5 says parse → sort top-level keys →
re-serialise → HMAC-SHA512, and states the official Postman documentation
documents this. That now **agrees with the repository's own research** at
`CP184_COMPLIANCE_EVIDENCE_INTAKE.md:252` — *"NOWPayments HMAC-SHA512 over
key-sorted JSON"*. Two independent sources concur, so I treat the algorithm as
settled.

§9 also handles the idempotency gap honestly rather than assuming it away: *"Do
not assume order_id alone is a provider idempotency key… If the provider does not
support safe lookup by our order_id, the local deposit intent must remain
unresolved/reviewable rather than creating an unbounded duplicate-payment loop."*
That matches CP183's `unique_external_id` finding exactly. Good.

So the blocker is not the algorithm. It is **where that algorithm is allowed to
live.**

## The blocker: the existing verifier is test-enforced to reject what NOWPayments requires

`server/payments/signature.js:118` takes **raw wire bytes**, and says why:

> *"A Buffer is required rather than accepted-if-convenient. A string would have
> to be encoded back to bytes to be hashed, and any encoding choice made here
> could differ from the one that produced the request — which is exactly the class
> of bug this whole phase exists to prevent. The caller must hand over what
> arrived on the wire."*

And the money-safety tests assert that NOWPayments' canonicalisation **must fail**:

```
WebhookSignatureTest.js:163
  check("B4 reordering equivalent JSON fails - the BYTES are signed, not the meaning",
      verifySignature(Buffer.from('{"amount":"1000000","event":"test"}'), good, SECRET) === false);

WebhookSignatureTest.js:487
  check("I5 and it does NOT verify - proving the capture is not a re-serialisation",
      verifySignature(reserialised, trickySignature, SECRET) === false);
```

**B4 asserts key-reordered JSON must fail. I5 asserts a re-serialised body must
fail.** Key-sorted re-serialisation is precisely both of those things.

Three further suites pin the route *source text*:

```
IngestionIdempotencyBoundaryTest.js:582    /verifySignature\(raw, signature, secret\)/
WebhookAuthenticityBoundaryTest.js:505     /verifySignature\(raw, signature, secret\)/
WebhookReplayDeliverySafetyTest.js:2231    /verifySignature\(raw, signature, secret\)/
```

`WebhookSignatureTest` passed on the Windows run with **93 assertions**; the three
pinning suites passed too.

So there is no way to route NOWPayments through the existing verifier without
either breaking those assertions or hollowing out the guarantee they encode. A
function that must reject re-serialisation for one rail and accept it for another
is no longer a safety control.

## The decision I need from you

**Option A — additive verifier (my recommendation).**
A separate `verifyNowPaymentsIpn(parsedBody, signature, secret)` beside
`verifySignature`, performing key-sorted serialisation + HMAC-SHA512 +
constant-time compare, on its own route. `signature.js` is untouched; the existing
rail keeps its raw-body guarantee and all 93 assertions; NOWPayments gets its
documented canonicalisation. Nothing is weakened, and the two different security
models stay visibly different rather than being merged into one ambiguous
function.

**Option B — generalise the shared verifier** with an explicit canonicalisation
mode. Fewer files, but it edits a control with 93 passing assertions plus three
source-text pins, and it makes "what exactly is signed" a parameter — which is the
property the current design deliberately refuses.

I would take **A**. It is also the only one of the two that does not require
touching money-safety tests that currently pass.

## What is ready to build once that is settled

The rest of CP388 fits the existing architecture cleanly — I verified the target
before stopping:

**`DepositProviderContract` anticipates this adapter explicitly:**

> *"An adapter added later will be tempted to pass a request body straight
> through, and this list is what a test checks it against."*

Its field groups are exactly the mapping surface: `INTERNAL_FIELDS` (server-owned),
`EXTERNAL_FIELDS` (`observed*`, deliberately named so *"somebody else reported
it"*), `SECURITY_FIELDS`, and 15 `CLIENT_FORBIDDEN_FIELDS`.

`validateObservation()` order is: `signatureVerified` → client-supplied check →
`providerEventId` → `externalTransactionId` → asset → network → amount →
`finalised`. Security genuinely first, with the reasoning that *"reporting 'your
amount is malformed' to an unsigned caller would also be an oracle."*

**One consequence worth stating now:** `validateObservation` checks
`observedNetwork` against `SUPPORTED_DEPOSIT_NETWORKS`, which is
`Object.freeze([])`. So every IPN will be refused `NETWORK_UNSUPPORTED` until a
network is activated. The adapter will be implementable and unit-testable (tests
can inject `{ networks: [...] }`) but **inert in production** — which is exactly
the fail-closed state §15 requires, achieved by the existing design rather than by
new code.

## Also noted

- **§13 is satisfied without change:** Cryptomus has zero active references
  (confirmed again). The only NOWPayments occurrence in source is
  `CommercialProviderComplianceContractTest.js:2623`, the vendor-absence negative
  control from CP373.
- **§3:** `server/payments/providers` was *not* created. No code was written, so
  creating an empty directory would have been a change with no content.
- **§16/§17 cannot pass here regardless.** §20 requires full `npm test` and a
  successful build; `npm test` exceeds the ~175 s tool-call ceiling and the build
  fails on Windows-provisioned `node_modules`. Any CP388 PASS has to be
  established on the Windows host.
- **§12:** `.env.example` not modified — the variable names are fine, but adding
  them while the adapter does not exist would advertise a rail that cannot run.

```
PROTECTED: 6/6 VERIFIED
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

## To resume

Confirm **Option A** (or B) and I will write, in one pass:

1. `verifyNowPaymentsIpn` with the key-sorted canonicalisation and constant-time
   compare.
2. A deterministic signature test vector per §11 — fixed payload, fixed test
   secret, asserted hex — that fails if the implementation drifts to raw body,
   unsorted JSON, MD5, SHA-256 or the wrong secret.
3. `NOWPaymentsDepositProvider` mapping provider fields into `EXTERNAL_FIELDS`,
   with `pay_currency`/network canonicalisation and USDT-only enforcement.
4. The IPN route, signature-first, calling `validateObservation` then the existing
   intent/ledger machinery — no new wallet state machine.
5. The status map, with `finished` → candidate credit, `confirmed` deliberately
   **not** auto-creditable, and unknown → hold.
6. The 10 USDT / 10,000,000-unit policy at the deposit seam, through
   `checkAmountUnits`, no float.
7. The §10 and §16 test matrices.

Everything above is a mechanical consequence of decisions already made. The one
thing I will not do is put key-sorted re-serialisation through a function whose
tests assert it must fail.
