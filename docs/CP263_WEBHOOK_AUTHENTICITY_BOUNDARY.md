# CP263 — Webhook Authenticity & Ingestion Trust Boundary

**Status: PASS — INGESTION TRUST BOUNDARY AUTHENTICATED**

CP262 proved that repeated observation of the same provider event
creates no repeated financial effect. CP263 asks the question that
sits one step earlier in the chain:

> Can anything that is not an authenticated, correctly attributed
> provider message enter the payment-event ingestion boundary at
> all?

The answer measured here is **no**, and the rest of this document
is the evidence.

CP263 changed **no production code**. It added one file,
`server/tests/WebhookAuthenticityBoundaryTest.js`, and this
document.

---

## 1. The boundary, as measured

```
RAW PROVIDER REQUEST
   ↓  secret configured?            no → 404 NOT_FOUND
   ↓  deposit posture allows?       no → 404 NOT_FOUND
   ↓  exact bytes captured?         no → 400 MISSING_BODY
   ↓  signature header present?     no → 401 SIGNATURE_REQUIRED
   ↓  HMAC over the RAW BYTES?      no → 401 INVALID_SIGNATURE
   ↓  parses as JSON?               no → 400 MALFORMED_JSON
   ↓  envelope valid?               no → 400 <named field reason>
   ↓  CP262 IDEMPOTENT INGESTION
ONE DURABLE EVENT IDENTITY  (201 first time, 200 on redelivery)

UNAUTHENTICATED REQUEST → NO PAYMENT EVENT,
                          NO FINANCIAL EVIDENCE,
                          NO MONEY EFFECT
```

**The strongest single finding: verification precedes _parsing_,
not merely persistence.** The brief allowed for harmless parsing
before authentication. The shipped route does not parse at all
until the signature has verified. Measured over real HTTP: the
same malformed bytes answer `400 MALFORMED_JSON` when correctly
signed and `401 INVALID_SIGNATURE` when not. The parser is
downstream of the gate.

---

## 2. What changed in how CP263 measured things

Earlier phases reproduced the route's decision sequence against
the real verifier and the real ingestion path, and proved by
source position that the reproduction matched the route's
executable order. That is a strong argument — but still an
argument.

**Section S removes the argument.** The actual Express router is
mounted behind the actual raw-body middleware on a real loopback
server, and real HTTP requests are sent to it. What is measured
there is the shipped route, not a model of it.

Two facts made this possible without activating anything:

- `redirectProcessToScratch()` already pointed the application's
  own pool at the disposable scratch database, so the route's
  pool cannot reach `pool_platform`.
- `describeDepositPosture().ingestionAllowed` is
  `ready || !production`, and the test process is not production.
  **The rail is still NOT_ENABLED**: no provider, no network, no
  credit path. Recording an event is not activating a rail.

Section S sets `PAYMENT_WEBHOOK_SECRET` to a **generated
test-only value** for the lifetime of its loopback server and
deletes it in a `finally`. `R10b` and `S9` assert it is gone.

---

## 3. The fifteen questions

| # | Question | Answer |
|---|---|---|
| 1 | Is the raw body preserved byte-for-byte to the verifier? | **YES** |
| 2 | Does verification happen before any persistence? | **YES** (before *parsing*) |
| 3 | Can an unsigned request create a payment event? | **NO** |
| 4 | Can a wrongly-signed request create a payment event? | **NO** |
| 5 | Can a tampered body pass verification? | **NO** |
| 6 | Does idempotency ever excuse a bad signature? | **NO** |
| 7 | Are authentication failures distinguishable from duplicates? | **YES** |
| 8 | Does any error path expose the secret? | **NO** |
| 9 | Does replay protection exist? | **NO** — see §5 |
| 10 | Is there a per-provider secret map? | **NO** |
| 11 | Is secret rotation implemented? | **NO** — see §5 |
| 12 | Can a conflicting authentic duplicate overwrite evidence? | **NO** |
| 13 | Is the stored `signature_verified` the caller's argument? | **YES** |
| 14 | Is the production posture fail-closed? | **YES** |
| 15 | Is the physics tree unchanged? | **YES** |

---

## 4. Evidence by phase

### Phases 0–3 — the path, the bytes, the secret

- The signature is computed over a **Buffer of exact bytes**. A
  string is refused with a `TypeError`, never silently encoded:
  *"Re-serialising a parsed body cannot reproduce them."*
- **No canonicalization.** Two byte sequences that parse to the
  same object each verify against their own digest and against
  nothing else. There is none, and there does not need to be,
  because the contract signs bytes.
- A **zero-length body is still a body** and verifies against its
  own digest — distinct from "no bytes arrived", which
  `getRawBody` reports as `null`.
- The secret comes from **one environment variable**,
  `PAYMENT_WEBHOOK_SECRET`. Blank, whitespace-only and non-string
  values all classify as NOT_CONFIGURED. There is **no
  per-provider secret map anywhere**: authentication is
  provider-neutral.
- A **missing secret throws** (deployment fault); a **bad
  signature returns false** (request outcome). These are
  different failures and the code refuses to make them look the
  same.
- Constant-time comparison is over the **hex text**, not decoded
  bytes — because `Buffer.from(hex)` silently truncates at the
  first non-hex character.

### Phases 4–9 — the matrix, replay, binding, hostile input

Ten-case signature matrix; provider attribution; signature-body
binding field by field; and a census proving `validateEnvelope`
refuses rather than throws.

**One real but unreachable defect was found and reported rather
than fixed or hidden.** An object with a *throwing accessor*
does make `validateEnvelope` throw. CP263 did not change
production code for it; it measured **reachability** instead:
`JSON.parse` creates only plain data descriptors, never
accessors, and the only production caller feeds it `JSON.parse`
output. An attacker sending bytes cannot produce one. Both
halves are recorded (J1c–J1f).

### Phases 10–19 — side effects, atomicity, duplicates, posture

- **Failure side-effect census (K).** Eight distinct
  authentication failures against a populated database: zero
  payment events, zero deposit intents consumed, zero wallet
  transactions, zero balance movement, zero escrow movement,
  zero withdrawal movement, zero audit rows, and — importantly —
  **zero retries consumed**. A failed authentication cannot burn
  a legitimate event's retry budget. The whole-database
  reconciliation verdict is unchanged.
- **Transaction boundary (L).** Authentication sits *outside* the
  database transaction by design: the route verifies, then the
  ingestion path opens its own `BEGIN`. An unauthenticated
  request never opens one. Failure injected at `BEGIN`, at the
  `INSERT`, and at `COMMIT` each leaves nothing behind — and the
  identity remains ingestable afterwards, so a provider can
  redeliver.
- **Duplicate authentic deliveries (M).** 2, 4, 8, 16 and 16
  concurrent → exactly one `ACCEPTED`, the rest `DUPLICATE`, one
  row, no duplicate financial effect.
- **Duplicate unauthenticated deliveries (N).** *The test that
  matters most.* 2, 4, 8 and 16 invalid deliveries → all
  `INVALID_SIGNATURE`. Not one `DUPLICATE`. And the bypass that
  does not exist: after an authentic event is recorded, sixteen
  invalid replays of that same identity leave the row
  byte-identical, with `attempt_count` untouched. **Existing
  idempotency is not an authentication bypass.**
- **Conflicting authentic duplicates (O).** Six correctly-signed
  duplicates each changing a different field — amount, asset,
  network, user, status, metadata — overwrite nothing. CP262's
  no-`UPDATE` property survives authentication: there is no
  `UPDATE payment_events` in the ingestion path, so a correctly
  signed conflicting payload has nothing to overwrite with.
- **Cross-provider signatures (P).** Measured, not assumed: with
  one configured secret, the signature authenticates the
  **sender**, and the provider is whatever the **signed bytes**
  say. It cannot be forged, because changing the provider changes
  the bytes. A holder of a different secret cannot sign anything
  at all. Provider-domain isolation survives: two authentic rows
  under one external id are two distinct events.
- **Observability (Q).** Six outcomes, six distinguishable
  answers, six distinct status codes: 401 unauthenticated, 400
  malformed, 400 invalid (told apart by the named field), 200
  duplicate, 201 accepted, 404 unconfigured. An authentication
  failure is **not** collapsed into "duplicate". Metrics cannot
  be manipulated: the alert contract's allow-list carries no
  provider, no external id and no user identifier.
- **Disclosure (Q, S).** Exactly two log calls exist across the
  whole webhook path, both in the route, both server-side error
  paths, each a fixed prefix plus `error.message`. The signature
  module and the raw-body middleware log nothing at all. No
  response body anywhere contains the secret, the signature, the
  raw body, a stack trace or a PostgreSQL error, and every
  refusal carries exactly the keys `{success, error}` — there is
  nowhere for an echoed body or signature to travel.
- **Fail-closed (R, S11).** Executed, not merely asserted: with
  `NODE_ENV=production` the deposit posture is not ready and the
  route answers **404 to a correctly signed request**. A valid
  signature does not open an unready rail. The barrier is the
  posture, not the secret — the secret was configured throughout.

### Phase 8b — byte-by-byte binding (T)

Section I mutated the eight contract fields. Section T drops
below the contract: **one-bit flips at 24 positions across the
whole wire representation** — punctuation, key names, whitespace
that no field census would notice — all eight bit positions at
each. Every one refused. Plus truncation at twelve lengths,
extension by a single trailing byte (including whitespace a
parser would ignore), key reordering that parses to the same
object, and pretty-printing. All refused. None reached the
database.

---

## 5. Recorded as NOT PRESENT

These were measured and found absent. CP263 did **not** invent
them.

**Replay protection: NOT PRESENT.** There is no timestamp, no
nonce, no signature-timestamp, no replay window and no
idempotency-key header. CP262's database uniqueness bounds the
*consequence* of a replay, not its *detection*. Duplicate
ingestion being idempotent is not replay protection and this
document does not claim it is.

**Secret rotation: NOT IMPLEMENTED.** One secret, read from one
variable. No list, no previous-secret grace period, no
environment-specific map, no key id. The consequence, stated:
rotating the secret is a hard cutover — a signature made with the
old secret stops verifying the moment the variable changes.

---

## 6. Mutation campaign

**74 mutants across eight families. 74 killed. 0 survivors,
0 invalid, 0 unresolved crashes.**

| Family | Mutants | Attacks |
|---|---|---|
| SG — signature verification | 17 | length guard, comparison, trim/case fold, digest encoding, secret truncation, Buffer requirement, the hex-truncation hole |
| RB — raw body preservation | 9 | capture, immutability, content-type gating, string round-tripping, property target |
| SC — secret handling | 6 | whitespace acceptance, default fallback, header name, trimming the secret |
| RT — route ordering | 14 | gate removal, ignoring the verdict, re-serialised verification, parse-before-verify, manufactured bytes, posture/rail barriers, attacker-supplied verdict |
| AT — provider attribution | 9 | normalisation, identity truncation, duplicate read-back scope, stored verdict |
| BY — idempotency as bypass | 6 | any-error-is-a-duplicate, constraint conflation, outcome collapse, mutating redelivery |
| DS — disclosure | 6 | returning/logging the secret, signature, raw body, PostgreSQL error |
| FC — fail-closed posture | 7 | rail implemented, network activated, readiness, blockers, asset widening, withdrawal sending |

Harness: `/outputs/cp263/{build.mjs, mutants.json, mutate.mjs,
results-final.txt}`, with a crash-safe restore journal so a
SIGKILLed harness cannot leave a mutant applied to the tree.

### Three things the campaign taught

1. **A crash is not a kill — and a flake is not a crash.** Four
   mutants were recorded `CRASH_NOT_KILL` on one pass and
   `KILLED` on the next with nothing changed. The harness now
   retries up to three times, and only a crash that *reproduces*
   is reported as one.

2. **The flake had a real cause, and it was fixed rather than
   tolerated.** The route uses the application's own pool. Its
   clients stayed idle after the last request, and teardown drops
   the scratch database `WITH FORCE`, terminating them — so `pg`
   emitted a pool error *after* the tally had printed. Section S
   now closes that pool in its `finally`.

3. **Two mutants were EQUIVALENT as first designed and were
   redesigned rather than counted.** `RT14` originally set
   `authentic = true` *after* the gate that had already required
   it; it was redesigned into the real ordering attack (parse
   before verifying). `BY04` originally added an unreachable
   disjunct; it was redesigned to collapse `ACCEPTED` into
   `DUPLICATE`. Neither was recorded as a kill it had not earned.

### Survivors closed (section W)

Twelve mutants initially survived. Each is now closed by a named
assertion, not by deletion:

`SG04/SG05` signature padding and case; `SG10` nine
non-signatures; **`SG16` a correct digest with garbage appended**
— the exact hole the module's comment describes; `RB02` a
`getRawBody` that throws (guarded so it fails the assertion
rather than killing the suite); `RB06` bytes that cannot survive
a UTF-8 round trip, distinguished by status code alone; `SC05`
the secret stored verbatim; `RT08/RT09` a second app with **no**
raw-body middleware; `RT11/FC03/FC04` production posture
executed; `AT01/AT08/AT09` normalisation on the way in; `AT05`
the stored verdict is the caller's argument; `BY02` a unique
violation on a *different* constraint escapes rather than being
called a duplicate; `DS05/DS06` exact response key sets.

---

## 7. Regression, posture and provenance

**Suite:** 300 assertions, 0 failed.

**Full regression:** 214/214 suites, **22,108 assertions passing,
0 failing.** Three suites SKIP (8/19/25) — the known,
pre-existing tournament teardown / connection-leak race, unchanged
from the CP262 baseline and deliberately not touched.
`databaseTest.js` is a schema-inspection script with no tally.

**Named predecessors, all green:** DepositReconciliationTruth 356 ·
FinancialEvidenceBoundary 349 · ProviderDomainEvidence 299 ·
IngestionIdempotencyBoundary 317 · ProductionActivationChainIntegrity
349 · ProductionApprovalDecision 256 · DepositExecutionGateIntegration
316 · ExecutionComplianceGate 310 · DepositEventLifecycle 327 ·
DepositRecoveryOperational 389 · DepositExhaustionOperations 351 ·
DepositDispositionBoundary 325 · DepositDispositionClosure 363 ·
PaymentEventIngestion 134 · PaymentCreditProcessor 103 ·
PaymentConcurrency 77 · PaymentEventFlow 89 · DepositIdempotency 74 ·
DepositAccounting 45 · DepositSafetyGate 97 · MoneyRailReadiness 86 ·
DepositActivationReadiness 262.

**`npm audit --omit=dev`: 0 vulnerabilities.**

**Build: fails in this sandbox, diagnosed honestly.** 108 modules
transform successfully; the failure is at the CSS minify step:

```
Error: [lightningcss minify]
  Cannot find module '../lightningcss.linux-x64-gnu.node'
```

Only `lightningcss-win32-x64-msvc` is installed — the dependency
tree was installed on Windows and this is a Linux sandbox. This
is a platform-binary absence, not a source defect, and it is
identical to the CP262 baseline. **No dependency was altered to
manufacture a pass.**

**Physics — byte-identical across CP256…CP263:**

```
add149d0317e05dfe7a4d4494069d7dbaeb228ae8288d1cb31aadf8f793e464a  src/game3d/physics/PhysicsConstants.js
08a8bf85c7239f4ee322dac8d784ce4e4e013fa14bcca584441e6af225ec4644  src/game3d/gameplay/TurnController3D.js
d370c7dd533c90d08fd7da54b2289853ea8e72200f1900d1b779705c78581d2d  server/game/ServerPoolSimulation.js
0cff9e2948c990f85bc2322c4a12dea5780d1ade8d73e668bdb9ce525f1750e4  physics + gameplay tree digest
```

**Migrations: 33.** None added. `009` remains intentionally
absent. No new persisted financial state: zero columns matching
`%financial%` exist in the schema.

**One pre-existing index entry, recorded rather than touched.**
`git diff --cached` shows a single staged deletion,
`src/game3d/physics/PhysicsTestScene.js`. CP263 did not stage it.
It **predates CP256**: the file is absent from the physics +
gameplay tree whose digest `0cff9e29…` has matched byte-for-byte
across CP256 through CP263, so it was already gone and already
staged before that freeze was taken. CP263 staged nothing and
committed nothing, and deliberately left this entry as it found
it.

**Rail posture, unchanged:** deposit rail `NOT_ENABLED`, deposit
and payout rails `NOT_CONFIGURED`, 0 supported deposit networks,
0 payout networks, 0 address validators,
`commerciallyMoneyRailReady = false`,
`isAnyMoneyMovementEnabled() = false`, financial disposition
`FINANCIAL_DISPOSITION_NOT_CONFIGURED`, 0 provider submissions,
0 external payout calls, and no blockchain RPC or provider SDK in
the dependency tree.

**No real secret exists.** `PAYMENT_WEBHOOK_SECRET` is absent
from the environment, so the production route returns 404 before
reading a body. Every secret used by the suite is generated per
run and prefixed `cp263-test-only-` / `cp263-other-test-only-`.
None was written to a file, logged, or committed.

---

## 8. Where CP263 sits

CP249 found compliance absent from platform-initiated execution →
CP250 built the gate → CP251 located step 4.5 → CP252 wired it →
CP253–255 hardened retry → CP256 made exhaustion visible → CP257
gave it a lifecycle → CP258 proved closure opens no route to money
→ CP259 proved operational closure ≠ financial closure → CP260
proved financial truth comes only from evidence → CP261 proved
`(provider, external_id)` isolates provider domains → CP262 proved
repeated observation ≠ repeated financial effect → **CP263 proves
only authenticated evidence can enter that boundary at all.**

**CP263 STATUS: PASS — INGESTION TRUST BOUNDARY AUTHENTICATED**
