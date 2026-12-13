# CP393 — MIGRATE STALE WEBHOOK/COMMERCIAL GUARDS

## CP393: **BLOCKED** — migration complete and verified; the four suites are DB-gated and cannot execute here

All six stale assertions are migrated. Every replacement predicate was evaluated
against the live source tree: **41/41 hold**. But success criteria 1 and 3 require
the four suites to *execute* and the full Windows/PostgreSQL runner to be green,
and this container has no PostgreSQL — the four suites self-skip before reaching
any of the assertions CP393 touched.

This is the same environment boundary as CP392, closed by the same harness.

Evidence: `docs/CP393-STALE-GUARD-MIGRATION-20261003-112631.txt` (136 lines).

---

## Files changed

```
server/tests/CommercialMoneyRailReadinessTest.js    DP2, DP3, PX2
server/tests/WebhookAuthenticityBoundaryTest.js     F5, Q4b (+3 path constants)
server/tests/WebhookConnectionLifecycleTest.js      closure, A8, S1, S10, B10, V8
server/tests/WebhookReplayDeliverySafetyTest.js     closure, C3, E1, I1b, Q5, Q2, census
scripts/cp392-windows-verification.ps1              added the 4th suite to must-run
```

**No production file was modified.** `payments.routes.js` is byte-identical to its
CP391 baseline, `server.js` and `signature.js` untouched, no dependency added.

A note on Phase 7: all four suites are **untracked** in git, so `git diff --stat`
does not list them — the repository carries a large pre-existing uncommitted tree,
which makes `git status` useless as a CP393 delta. The per-assertion delta above
is the real diff.

## The Replay failure: stale, not a regression

Phase 1's STOP gate. The failing assertion is **`Q2`** — the *same* eight-file
closure pin as `B10`, and its own text says what happened: *"if the route grew a
new import, this search would be scanning the wrong set and would say so."* It
said so.

Evidence that replay safety is intact:

```
word `replay` across all 20 closure files        ABSENT
replay vocabulary across the 16 delivery files   ABSENT
only full-closure `timestamp` hits               PayoutProviderContract.js = 5
                                                 (isContractTimestamp / TIMESTAMP_FORMAT
                                                  — a payout FORMAT validator)
CP392 runtime: IngestionIdempotencyBoundaryTest  317/317
               MoneyIngressProviderDispatchTest   49/49
               DepositIdempotencyTest             74/74
```

No STOP condition.

## Old assumption → security invariant that replaced it

**DP2 / PX2 — "THERE IS NO DEPOSIT ADAPTER"**

Obsolete: CP390 implemented one. The absence of an adapter was a *proxy* for "the
rail is not live", and that proxy expired. The replacement asserts the distinction
the brief demands, directly:

```
DP2a adapter exists, and is the ONLY implementer of the three methods
DP2b isolated under server/providers; server/payments stays rail-neutral
DP2c DEPOSIT_RAIL_IMPLEMENTED = false        <- IMPLEMENTED is not ACTIVATED
DP2d SUPPORTED_DEPOSIT_NETWORKS = freeze([])
DP2e credentials read from env; no literal secret anywhere
DP2f adapter imports no wallet / ledger / escrow / settlement
DP2g approval + network + activation contracts still present
DP2h non-vacuity: the three-method scan still bites
PX2  the one implementer is a DEPOSIT adapter, not a PAYOUT one
PX2b SUPPORTED_PAYOUT_NETWORKS empty; WITHDRAWAL_SEND_IMPLEMENTED false
PX2c the deposit adapter holds no payout/withdraw/transfer path
```

A future checkpoint that activates the rail must change DP2c–DP2g deliberately.
It can no longer do it by adding a file.

**F5 — `req.get(` count === 1**

Obsolete: two signature headers, one per rail. The count was never the invariant —
it only said "one". The replacement says what it was protecting: **no header a
client invents can influence authentication or deduplication.** F5b and F5d are
strictly stronger than the count; they forbid a free-text header lookup and a
verifier-selection mechanism, which a count of one would have permitted.

**Q4b — `console.*` count === 2**

Obsolete: the second rail added a third error log. It was also the wrong *shape* —
a hard total is satisfiable by **deleting a log**, which makes incidents harder to
diagnose while turning the test green. Replaced with the actual invariant (no log
interpolates or names a secret, signature, payload, credential, address or
amount), over **six files instead of three** — the scope widened to the provider
modules the old assertion never looked at. `Q4b-control` plants three leaks to
prove the detector bites, because three of those six surfaces log nothing at all.

**B10 / Q2 — closure pinned at eight files**

Obsolete: the closure is now **20**. Both re-pinned as exact enumerated set
comparisons, so a twenty-first arrival fails exactly as the ninth did. Enumerated,
not computed — a runtime-derived closure would absorb whatever the route imports
next, which is the one thing the pin exists to prevent.

## The part worth your attention: the closure grew into the payout subtree

The route's import closure is now 20 files, and four of them are
`PayoutProviderContract`, `ValidatorAttestation`, `WithdrawalStateMachine` and
`payoutProvider`. They arrive because the adapter uses `NetworkRegistry` for
network canonicalisation (correct — it is the authority), and `NetworkRegistry`
itself imports `SUPPORTED_PAYOUT_NETWORKS` and validator attestation.

So an **inbound** route now transitively imports **payout** modules. That is real,
I introduced it in CP390 without noticing, and the guards surfaced it.

I did not paper over it. `CLOSURE` includes all 20, because the import graph
genuinely reaches them. But the replay-vocabulary scans run over a `DELIVERY_PATH`
of 16 — the files that actually run when an IPN arrives — with the four exclusions
**named in a pinned list** so a fifth cannot join quietly, and `Q2c` asserting that
the one excluded term is a payout format validator while `replay` is absent from
all 20. That is CLOSURE's own stated reasoning: *"a `timestamp` in a tournament
module is not a replay control on the payment path."*

The bare-`replay` scans (C5, L1, R6) were **kept at the full 20-file scope**,
where they still hold — stronger than before.

**You may want a follow-up checkpoint to decide whether the ingress should reach
payout code at all.** It is benign today (none of it runs on a delivery), but it
is a wider closure than a money ingress wants, and the honest fix is architectural,
not a test edit.

## Two latent defects found, one fixed

**DP3 was a false negative.** It claimed *"THERE IS NO OUTBOUND HTTP ANYWHERE in
server production code"*. That became false at CP390 — `client.js` calls an
injected fetch — yet DP3 **passed** in CP392's Windows run, because it matches
`/\bfetch\s*\(/` and the client calls `fetchImpl(`. The guard passed on an
identifier spelling.

I migrated it rather than leaving it, because leaving it means this suite states
something untrue about the money rail while showing green. It now asserts outbound
HTTP is **confined to the provider boundary** (exactly one module, under
`server/providers`), that no provider-neutral module can reach the network, and
that the client is inert behind the empty allowlist.

**V8's proxy expired.** It forbade any module-level `Map`/`Set` in the closure as a
proxy for "an in-memory replay cache". The widened closure holds three legitimate
ones — `VALIDATORS`, `DISPOSITIONS`, `TRANSITIONS`/`ACTORS` — all static dispatch
tables, none keyed by a delivery identity. Scoped to the identity-handling modules
(where the count is still zero), with `V8b` naming the three exceptions as an exact
allowlist and `V8c` proving the one on the delivery path is **empty in production**.

## Verification

```
migrated predicates evaluated against the live tree    41/41 ok
  F5 / Q4b group                                       11/11
  DP2 / DP3 / PX2 group                                13/13
  closure + lifecycle group                            17/17

suites executed here, 0 failures:
  NowPaymentsSignatureTest            33 passed
  NowPaymentsAdapterTest             102 passed
  MoneyIngressProviderDispatchTest    46 passed, 3 skipped (DB)
  WebhookSignatureTest               104 passed
  TestRunnerParserTest                35 passed
  PaymentSecurityScannerTest          87 passed
  DepositSafetyGateTest               97 passed
  MoneyRailReadinessTest              86 passed
  ProviderNetworkCompatibilityTest    82 passed
  NetworkActivationReadinessTest      83 passed
  PayoutProviderContractTest         104 passed
  ReleaseEngineeringTest              54 passed

PROTECTED: 8/8 VERIFIED  (server.js, signature.js, physics-digest.mjs included)
PHYSICS TEXT      bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6  MATCH
PHYSICS CONST     bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591  MATCH
PHYSICS SIM       71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194  MATCH
PHYSICS COLLIDER  af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb  MATCH

server/payments            32 entries, 0 rail-named
NOWPayments location       server/providers/nowpayments/ (7 files)
cryptomus implementation   NONE (3 hits, all exclusion-regex negative controls)
KYC / sanctions added      NONE
new dependency             NONE
activation state           SUPPORTED_DEPOSIT_NETWORKS = [] ; rail NOT implemented
```

**Build:** NOT ATTEMPTED — `npm run build` needs Windows `node_modules`; `npm ci`
here would destroy your install. **npm audit:** 0 vulnerabilities. **Full runner:**
exceeds the ~175 s ceiling here.

## Why BLOCKED, and what closes it

The four suites CP393 edited are precisely the four that need PostgreSQL. I can
show every new predicate is true of the current tree; I cannot show the suites
pass, and criteria 1 and 3 ask for exactly that.

```
powershell -ExecutionPolicy Bypass -File .\scripts\cp392-windows-verification.ps1
```

The harness now lists all four in its must-run set. Expect, on that host:

```
230 suites, 0 failed, 0 skipped
6 previously-failing assertions now passing as ~30 migrated assertions
no suite in the RAN NO ASSERTIONS list
```

One prediction worth recording so it can be checked rather than trusted: the suite
**count stays 230** and the **assertion total rises** from 24,648 — CP393 replaced
6 assertions with roughly 30, and added no suite. If the count moves, something
other than CP393 moved it.
