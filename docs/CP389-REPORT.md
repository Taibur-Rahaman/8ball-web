# CP389 — NOWPAYMENTS IPN SIGNATURE VERIFIER

## CP389 STATUS: **PASS**

```
NowPaymentsSignatureTest    33 passed, 0 failed
WebhookSignatureTest        93 passed, 0 failed   (unchanged)
server/payments/signature.js  identical to git HEAD
PROTECTED                   6/6 VERIFIED
PHYSICS                     all four digests unchanged
```

Option A implemented: an isolated verifier. The shared raw-byte verifier was not
touched and none of its assertions moved.

**Files added**

```
server/providers/nowpayments/signature.js     the verifier
server/tests/NowPaymentsSignatureTest.js      33 assertions
```

---

## The architectural guard I tripped, and what it told us

CP389 §2 placed the module at `server/payments/nowpayments-signature.js`. That
**broke `WebhookSignatureTest` — 92 passed, 1 failed.** The failure was not
incidental:

```
FAIL  L5 the payments directory holds only the 32 provider-neutral pieces
```

L5 does an exact-allowlist comparison:

```js
JSON.stringify(fs.readdirSync(path.join(REPO_ROOT, "server/payments")).sort())
    === JSON.stringify(NEUTRAL_PAYMENT_MODULES)
```

and `L5r` adds the companion claim: *"NOT ONE of them names a rail or declares a
dependency on one."*

So the repository has a tested invariant: **`server/payments` is provider-neutral
and enumerated.** A file named after a rail does not belong there.

Note also that `readdirSync` is **non-recursive** and compares *entries* — so
CP388 §3's suggested `server/payments/providers/` would have tripped L5 too, as
the subdirectory is itself an entry. I was wrong to propose that location in
CP388; the guard is more specific than I realised.

The module now lives at **`server/providers/nowpayments/signature.js`**, which
was the third candidate in CP389 §2's own discovery list and the only one that
respects L5. `server/payments` is back to exactly 32 entries and
`WebhookSignatureTest` is back to **93 passed, 0 failed** with L5 passing.

This is the useful outcome of the checkpoint: the codebase already had an opinion
about where rails go, enforced by a test, and the implementation now follows it
rather than overriding it.

## Three corrections to CP389 as written

**1. Test location — it would never have run.** §3 placed the test at
`server/payments/nowpayments-signature.test.js`. `scripts/run-tests.mjs` discovers
nine `TEST_DIRS` and `server/payments` is not one of them, so `npm test` would
never execute it — the "discovered but not run" gap from CP368-R2. It is now
`server/tests/NowPaymentsSignatureTest.js`, in the repository's `check()` /
`section()` / `process.exitCode` convention, and the runner counts it.

**2. A missing secret now throws instead of returning `false`.** §2's verifier
caught the signing error and returned `false`. That makes a configuration fault
indistinguishable from an authentication failure: a deployment with
`NOWPAYMENTS_IPN_SECRET` unset would reject every genuine IPN and look exactly
like an attack in the logs. `signature.js:152` takes the opposite position —
*"Missing webhook signing secret. Signature verification cannot proceed without
one."* — and this module now matches it. The secret is checked **first**, before
any attacker-supplied value, so a malformed header cannot mask the misconfiguration.
Malformed payloads and bad signatures still return `false`; only the missing
secret throws.

**3. The script as pasted does nothing.** Two defects: `$script` is never assigned
(the here-string is built but not bound, so `powershell -Command $script` runs
nothing and exits 0), and the nested literal here-strings cannot work — an outer
`@'…'@` terminates at the first inner `'@`, so the outer block would end inside
`$nowVerifier`. I implemented the intended content directly.

## The deterministic vector is non-vacuous

§11 asked for a vector that fails if the implementation drifts. The canonical
string and its HMAC are written out as literals:

```
canonical  {"actually_paid":10,"order_id":"deposit-1001","pay_amount":10,
            "pay_currency":"usdttrc20","payment_id":"CP389-1001",
            "payment_status":"finished","price_amount":10,"price_currency":"USDT"}

signature  023218f94b27e978400bb59a455b0166b4fe247d7377f4913c988178768ee60c
           35668e2116e9e114681ca2acdf0fb34adafe6945b11c46ae0011ac5fa82fa378
```

**One detail that mattered.** My first draft declared the test payload with keys
already in alphabetical order. That made `JSON.stringify(payload)` *identical* to
the canonical form, so the "unsorted JSON" sentinel compared a value with itself
and would have passed no matter what. The payload is now declared deliberately
out of order, and `A2` asserts that fact so the sentinel cannot silently become
vacuous again:

```
A2 the declared order is NOT already canonical - the sentinels below are
   therefore meaningful
```

Four sentinels, all verified to differ from the vector:

| Drift | Result |
|---|---|
| raw/unsorted JSON + SHA-512 | differs ✓ |
| canonical + SHA-256 | differs ✓ |
| canonical + MD5 | differs ✓ |
| canonical + SHA-512 + wrong secret | differs ✓ |
| canonical + SHA-512 + right secret | **matches** ✓ (`C5`) |

`C5` is the positive control — without it the four negatives could all pass on a
detector that never matches anything.

## Coverage — 33 assertions

```
A. canonicalisation (6)   key-sorted; non-canonical declaration proved; two orders
                          converge; nested sorted; array order preserved; non-object refused
B. the vector (3)         literal reproduced; verifies; equivalent key order verifies
C. drift sentinels (5)    unsorted / SHA-256 / MD5 / wrong secret differ; SHA-512 matches
D. refusals (10)          modified amount, status, added field, removed field,
                          lengthened, truncated, non-hex, wrong secret,
                          absent/empty/non-string, non-object payload
E. header tolerance (2)   surrounding whitespace; uppercase hex
F. missing secret (4)     throws not false; checked before signature; signing throws;
                          message names the fault, never the value
G. isolation (3)          does not import signature.js; sha512 only, never md5/sha256;
                          constant-time compare
```

`D7` is worth noting: a non-hex string of the correct length is refused. The
comparison is over the hex **text**, not decoded bytes, because
`Buffer.from(x, "hex")` silently truncates invalid input into something that
could collide.

## Isolation verified

```
server/payments/signature.js   identical to git HEAD
WebhookSignatureTest           93 passed, 0 failed  (L5 and B4/I5 all passing)
```

`B4` (*"reordering equivalent JSON fails — the BYTES are signed, not the
meaning"*) and `I5` (*"it does NOT verify — proving the capture is not a
re-serialisation"*) both still pass. The raw-byte rail keeps its guarantee; the
new module provides the opposite semantics in its own file; neither imports the
other. `G1`–`G3` assert that isolation from the implementation side.

The four other suites that pin this area — `WebhookAuthenticityBoundaryTest`,
`WebhookReplayDeliverySafetyTest`, `IngestionIdempotencyBoundaryTest`,
`WebhookConnectionLifecycleTest` — all **self-skip for want of PostgreSQL** in
this container and are therefore **NOT RUN**, not passing. They passed on the
Windows run of 2026-10-01 and must be re-run there; they include the three
source-text pins on `verifySignature(raw, signature, secret)`, which my change
cannot have affected since the route was not touched.

## Integrity

```
PROTECTED: 6/6 VERIFIED
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

No production code, route, contract, accounting or physics file was modified. No
credentials written. No provider activated. `.env.example` untouched — the
variable names are fine but advertising a rail with no adapter would be premature.

## Next

CP389's own "NEXT" is right: **provider adapter + IPN route + deposit observation
mapping.** Two things to carry into it:

1. The adapter belongs at `server/providers/nowpayments/`, beside the verifier —
   not under `server/payments`, per L5.
2. `validateObservation` checks `observedNetwork` against
   `SUPPORTED_DEPOSIT_NETWORKS`, which is `Object.freeze([])`. The adapter will be
   fully unit-testable by injecting `{ networks: [...] }`, but **inert in
   production** until a network is activated — the fail-closed state CP388 §15
   requires, achieved by existing design rather than new code.
