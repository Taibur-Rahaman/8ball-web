# CP391 — CONTROLLED MONEY-INGRESS PROVIDER SEAM

## CP391 STATUS: **PARTIAL**

Implemented in full and verified as far as this environment allows. It is
**not** PASS, for the reason §20 names: the PostgreSQL-backed money-ingress
suites were skipped, and those are the suites that own the route's pins.

```
MoneyIngressProviderDispatchTest   46 passed, 0 failed, 3 skipped   (new)
WebhookSignatureTest              104 passed, 0 failed              (93 -> 104)
NowPaymentsAdapterTest            102 passed, 0 failed
NowPaymentsSignatureTest           33 passed, 0 failed
route pins statically simulated    20/20
PROTECTED                           7/7 VERIFIED
PHYSICS                             all four digests unchanged
server.js                           NOT MODIFIED
signature.js                        NOT MODIFIED
server/payments                     32 entries, 0 rail-named
SUPPORTED_DEPOSIT_NETWORKS          [] — nothing activated
npm audit                           0 vulnerabilities
```

Evidence: `docs/CP391-MONEY-INGRESS-DISPATCH-20261002-181928.txt` (107 lines).

---

## The required final report

**1. Canonical money endpoint** — `POST /api/payments/webhook`, unchanged.
Still **1** route declared, **1** `app.use(RAW_BODY_PATH …)` in `server.js`,
**0** other routers referencing the path. No `/nowpayments/ipn` and no second
money router was created.

**2. Legacy provider path** — semantically untouched:
`raw Buffer → verifySignature(raw, signature, secret) → if (!authentic) 401 →
JSON.parse(raw.toString("utf8")) → ingestPaymentEvent`. The measured order
`secret → getRawBody → req.get(SIGNATURE_HEADER) → verify → parse → ingest`
still holds, which is what `WebhookAuthenticityBoundaryTest` B1/B2 assert.

**3. NOWPayments provider path** —
`raw Buffer → adapter.verify(raw, req.headers) → verifyNowPaymentsIpn →
adapter.toEnvelope(raw) → ingestPaymentEvent`. The route holds **no** parsed
NOWPayments object: both calls take the same immutable Buffer and the
canonicalisation parse is isolated inside the provider module.

**4. Provider-neutral envelope** — produced by `toEnvelope`, exactly the eight
fields `validateEnvelope` defines:

```
provider        "NOWPAYMENTS"         externalId      payment_id
amount          integer minor units   currency        price_currency
reference       order_id              network         canonical, or UNRESOLVED
providerEventId payment_id:status     finalised       only for `finished`
```

`R10c` asserts no key containing `_` survives — no NOWPayments field name
crosses the boundary.

**5. validateEnvelope reached** — yes, and proven by *refusal codes*, not by
reading source. An authentic IPN with `price_currency: "BTC"` returns **400
UNSUPPORTED_CURRENCY** and one with `actually_paid: 0` returns **400
INVALID_AMOUNT** — both provider-neutral `REJECTION` codes that only the shared
validator can emit (`R10`, `R10b`).

**6. ingestPaymentEvent reached** — yes. **Exactly one** call site in the file,
so both rails converge on it (`S6`, `L9`). Reachability is proven without a
database: a valid request returns `500 INGESTION_FAILED`, which can only happen
*after* validation passed (`R1`, `R3`).

**7. Direct wallet mutation check** — none. No wallet, ledger, escrow or
settlement SQL, call or **import** in the route or any provider module
(`R11`, `R12`, `R12b`). The guarantee is structural: the modules import nothing
that could credit.

**8. Duplicate IPN check** — the derived event identity `payment_id:status`
makes a redelivery collide while a status transition does not (`R13b`). The
end-to-end idempotency claim is **SKIPPED** — the unique index *is* the
idempotency check, so it cannot be proven without PostgreSQL.

**9. Unknown-provider rejection** — 401. Unknown header, missing header, and a
`provider` field in the body all refuse (`R6`, `R7`, `R7b`). Both headers at
once is **401 PROVIDER_AMBIGUOUS** (`R9b`). No default in either direction.

**10. Network activation status** — unchanged. `SUPPORTED_DEPOSIT_NETWORKS = []`,
`DEPOSIT_RAIL_IMPLEMENTED = false`, `COMPLIANCE_POLICY_CONFIGURED = false`,
`ALLOWED_JURISDICTIONS = []`.

**11. server.js modified?** — **No.** Pre-edit SHA256 recorded per §15; the
existing mount already provided the seam, so §15's "do not touch it" applied.

**12. signature.js modified?** — **No.** `3810DADD…F77EE8D5`, verified.

**13. server/payments entry count** — **32**, zero rail-named.

**14. Focused assertions** — 46 in the new suite (R1–R20 plus sub-cases and
section S), 11 added to `WebhookSignatureTest` (L6–L16).

**15. Full test runner** — **NOT a full run.** Timed out at the ~175 s ceiling
after 117 classified suites: 59 PASS, 58 SKIP, **0 FAIL**.

**16. Build** — **FAIL**, unrelated to CP391:
`Cannot find module '../lightningcss.linux-x64-gnu.node'` — the
Windows-provisioned `node_modules`. `node --check` passes on all five changed
files.

**17. npm audit** — 0 vulnerabilities.

**18. Physics digests** — all four byte-identical to §17's expected values.

**19. Protected-file hashes** — 7/7 verified, including `server.js` unchanged.

**20. Exact remaining blocker** — below.

---

## How the dispatch was made safe

**The discriminator is the signature header, never a body field.** A body field
would let the *sender* choose which verifier judges it — supply a payload
claiming to be the rail whose signature you can forge. The header carrying the
signature *is* the claim about which scheme signed it, so the choice of verifier
and the thing verified arrive together. `R7b` proves a `provider` field in the
body changes nothing.

**No cross-provider fall-through, proven in both directions.** A NOWPayments
payload signed with its own scheme but sent under the legacy header is refused
(`R8`); a legacy payload under the NOWPayments header is refused (`R9`). Neither
gets a second attempt at the other verifier.

**Two explicit verifiers, no abstraction.** Per §8 there is no generic verifier
mode and no secret lookup table — `S5` scans for `secretFor`, `providerSecret`,
`secretsBy`, `SECRET_MAP`, `verifierFor`, `verifyWith`. This also keeps
`WebhookAuthenticityBoundaryTest` D2/D3 passing, which already forbade exactly
those shapes.

**Only the raw-byte rail parses in the route.** One `JSON.parse` in the whole
file, and it belongs to the rail whose signature covers the bytes it parses
(`L10`). That is what let every `indexOf` ordering pin survive: NOWPayments
*must* parse before verifying, and isolating that inside the adapter is both
§5's requirement and the thing that keeps the legacy guarantee legible.

### The §13 precision proof

`10.123456789` is refused, and the test asserts the two wrong answers are
absent anywhere in the result:

```
R19   AMOUNT_PRECISION_EXCEEDED, not an amount
R19b  NOT 10123456 (truncated) and NOT 10123457 (rounded)
R19c  over real HTTP, an authentically signed version is a 400
```

`R19c` signs the precise payload so the refusal is unambiguously about
precision rather than authentication.

### The §14 fail-closed proof

`R14` confirms the allowlist is still empty; `R14b` confirms an unmapped
`pay_currency` records `UNRESOLVED` rather than guessing a chain. Combined with
CP390's `F1`/`F2` at the contract boundary, an authentic, well-formed, finalised
NOWPayments deposit still cannot become balance — and no money mutation is even
reachable from the path (`R12b`).

### Non-vacuity (§11)

Every scanner strips comments **and** string literals before inspecting, using
the CP352 ordering (`//` lines first, block comments second — the reverse is the
CP351 false-opener bug that silently empties a scan). Each has a planted
negative control: `S1n` second route, `S2n` second raw-body capture, `S4n`
missing verifier, `S5n` secret map, `S6n` second credit path, `S7` wallet
mutation. `S8` proves the stripping is load-bearing — the route's own prose
discusses wallets and credit while touching neither, so an unstripped scan would
fire on the documentation.

## One money-safety test was edited, and exactly why

`RecoveryFailurePathLivenessTest` **S1 freezes a SHA256 of the route file.** Any
byte of CP391's change breaks it. I re-baselined the route's hash from
`d324a6f95ed26e9e` to `7f1f028f9d7cdb3e`.

I judged this a baseline update rather than a weakening, and I want the reasoning
on the record so you can overrule it:

- The sentinel's own comment says it exists so "a later checkpoint can tell a
  deliberate edit from a drift". This is the deliberate edit.
- It is **still an exact SHA256 over the whole file**, so the next unannounced
  byte still fails it. Nothing was loosened to a prefix, a count, or a regex.
- The **other three hashes are untouched** — ingestion service, raw-body
  middleware, database config. That is the substance of the original claim: the
  money path *around* the route did not move.
- What the old wording could no longer truthfully say is "exactly one production
  file since CP266". I reworded it to record which two changed and by which
  checkpoint, rather than deleting the assertion.

`WebhookSignatureTest`'s existing guards — K5, L1, L1b, L1c, L2, L2b, L5 — were
**not** touched and all still pass. They remain true, and they are what make
L6–L16 meaningful.

## The blocker, stated plainly

**The five suites that own the route's security pins cannot run here**, because
they need PostgreSQL:

```
NOT RUN  WebhookAuthenticityBoundaryTest     B1-B5, B7, B8, D2/D3, Q2, Q3
NOT RUN  WebhookReplayDeliverySafetyTest     verify<parse ordering
NOT RUN  IngestionIdempotencyBoundaryTest    A11, A11b, R1b, R2, R3
NOT RUN  WebhookConnectionLifecycleTest      verify<ingest, AA22, AA7
NOT RUN  DuplicatePathPoolSafetyTest          L11b
NOT RUN  PaymentEventStateMachineTest         E10
NOT RUN  RecoveryFailurePathLivenessTest      S1  <- the hash I re-baselined
NOT RUN  PaymentEventIngestionTest            J9
NOT RUN  PaymentEventFlowTest / PaymentConcurrencyTest
```

I simulated **all 20 of their route assertions statically and all 20 pass** —
including the four hashes in S1. That is strong evidence, and it is not
execution.

**One trap worth naming.** The runner prints `PASS … exit 0` for
`PaymentEventStateMachineTest` and `RecoveryFailurePathLivenessTest`. **Both
self-skipped.** Their route assertions did not execute. A reader scanning runner
output would see green where nothing ran — the DB-self-skip false-green class
from CP368-R2, still present for suites that exit 0 rather than 2.

## What Windows must confirm

```
1. node scripts/run-tests.mjs           expect 231 suites, 0 failures
2. the nine suites above                expect every route pin to execute
3. RecoveryFailurePathLivenessTest S1   expect the re-baselined hash to PASS
4. MoneyIngressProviderDispatchTest     expect R1b, R3b and R13 to RUN, not skip
                                        (R13 is the real idempotency proof)
5. npm run build                        expect PASS on native node_modules
```

Only (2) and (4) can turn this PARTIAL into a PASS. Until then the honest claim
is: the controlled single-endpoint dispatch is implemented, every assertion that
*could* run passes, every pin I could check statically holds, and nothing was
activated.

No broader routing redesign was required, so §20's STOP condition was not
reached. The existing architecture did provide the seam — it just needed the
dispatch to happen inside the one door rather than beside it.
