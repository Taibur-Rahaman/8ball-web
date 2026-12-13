# CP382 — COMMERCIAL DEEP AUDIT

## CP382 STATUS: **COMPLETE** — PROTECTED BASELINE: PASS

Audit-only, evidence collection. Evidence:
`docs/CP382-COMMERCIAL-DEEP-AUDIT-20261002-111934.txt` (95 lines).

Most of CP382's 36 sections consolidate ground established across CP365–CP381.
Two sections produced new evidence, and one has a methodological caveat.

---

## NEW — §23: the dependency tree is the strongest no-provider evidence yet

`package.json` has **13 total dependencies**, and the production set is:

```
@dimforge/rapier3d-compat  bcryptjs  cors  dotenv  express
jsonwebtoken  pg  pixi.js  socket.io  socket.io-client  three
```

**Zero** payment, crypto, chain, KYC, AML, sanctions or geolocation packages.
No `fireblocks`, `circle`, `bitgo`, `coinbase`, `binance`, `chainalysis`,
`sumsub`, `onfido`, `jumio`, `veriff`, `maxmind`, `web3`, `ethers`, `tron`,
`solana`, `bitcoin`, `stripe`, `paypal`, `moonpay`.

This is better evidence than any source scan, because a provider integration
cannot exist without a client library or a hand-rolled HTTP call — and CP376
established there are **zero HTTP clients** in `server/payments`. Both doors are
shut.

It also corroborates `CommercialMoneyRailReadinessTest`, which asserts
`suspicious.length === 0 && deps.length < 20` and passed on the Windows run with
373 assertions. The test and the tree agree.

## NEW — §26: production-database protection is dual-sided

```js
server/config/environment.js:165        export const PRODUCTION_DATABASE_NAMES = ["pool_platform"];
server/config/environment.js:217        PRODUCTION_DATABASE_NAMES.includes(database)
server/tests/support/scratchDatabase.js:59  export const FORBIDDEN_DATABASE_NAMES = ["pool_platform"];
```

Guarded from both directions: runtime configuration refuses to treat a
non-production database as production, and the test harness refuses to touch the
production name. `scratchDatabase.js:54` records that `"pool_platform"` is named
explicitly *"because it is the known"* production database rather than being
inferred.

Combined with `devOnly` in `wallet.routes.js` and `match.routes.js` (404 in
production), the three guards cover the three ways a test could reach real money:
wrong database, wrong endpoint, wrong environment.

## CAVEAT — §31 asks for the wrong evidence

Section 31 audits source drift via `LastWriteTime`. **On this mount mtime is
unreliable** — CP361 established that `server/net/PlayerDisconnectGrace.js`,
written 30 September, reports `2026-09-11`, and that files appear "recently
modified" purely from a timezone offset between the mount and the container
clock.

Drift in this report is therefore asserted by **content hash**, which is what
§2 and §35 already do correctly. I would drop `LastWriteTime` from §31 entirely
rather than leave two sources of truth where one is known to be wrong — a
timestamp that disagrees with a matching hash invites exactly the false-alarm
investigation the CP372 corrupted-hash defect would have caused.

## Consolidated state

### Engineering — withdrawal path

| Control | Class | Evidence |
|---|---|---|
| Chokepoint | **A** | one `INSERT INTO withdrawals` (`:636`), one exported entry, one route caller |
| Concurrency | **A** | `FOR UPDATE` first statement after `BEGIN` (`:452`/`:460`); `PLAIN FOR UPDATE, NEVER SKIP LOCKED` |
| Duplicate authorization | **A** | `idx_withdrawals_idempotency` (011), `idx_withdrawals_provider_tx` (012), in-lock count guard |
| Active count | **A** | `MAX_ACTIVE_WITHDRAWALS = 3`, enforced `:510` |
| Contention tested | **A** | `Promise.allSettled` ×2, `racers`, five-way race — real DB contention |
| Static amount min/max | **C** | seam at `:439`, pre-`BEGIN`; no value |
| Aggregate daily/rolling | **C** | seam in-lock after `:460`; no value |

Verified ordering unchanged:
`225 def → 439 call → 452 BEGIN → 460 FOR UPDATE → 510 active guard → 636 INSERT → 662 UPDATE wallets → 671 COMMIT`.

### §7 — the trap, restated because it persists

`COALESCE(SUM(amount), 0)` at `WithdrawalService.js:1099` sits inside
`reapWithdrawals()`, which *"opens no transaction"* and whose documentation states
*"Detection is the whole job; deciding belongs to a person."* It is **not** an
aggregate-policy seam, and using it as one would evaluate a limit outside the
balance lock. CP382's own §7 wording is correct on this; it is worth keeping in
any future brief.

### §5 — the invariant now seen in four checkpoints

`RESERVED / SUBMITTING / SUBMITTED / REVIEW_REQUIRED` must stay synchronised
across `WithdrawalService` (`:497`), `TransactionMonitoringContract` (`:26`) and
`LedgerReconciliation`. The source names it: *"both are asking which withdrawals
hold money, and they must never give different answers to that."*

This has now surfaced in CP367, CP379, CP381 and CP382. My suggestion stands:
record it once in `WithdrawalService.js` as a standing note naming all three
call sites, so the next person adding a state finds it at the point of change
rather than in an audit afterwards.

### §6 — amount limits, by enumeration

```
MAX_ACTIVE_INTENTS  MAX_ACTIVE_WITHDRAWALS  MAX_CREATIONS_PER_WINDOW
MAX_SAFE_INTEGER    MAX_ADDRESS_LENGTH      MIN_ADDRESS_LENGTH
MAX_CORRELATION_ID  MAX_ID_LENGTH  MAX_KEYS  MAX_KEY_LENGTH
MAX_LABEL  MAX_NOTE  MAX_SUBJECT  MAX_VALUE_LENGTH  MAX_VERSION
```

No `MAX_*AMOUNT` or `MIN_*AMOUNT`. Established by enumeration, not pattern
guessing — the CP379 lesson.

### §24 — money unit safety

`UNITS_PER_USDT = 1_000_000`. `parseFloat`, `toFixed`, `Math.round`, `Math.ceil`:
**0 code hits** in money paths.

### Commercial posture — unchanged

```
DEPOSIT_RAIL_IMPLEMENTED       = false
DEPOSIT_RAIL_STATUS            = "NOT_ENABLED"
SUPPORTED_DEPOSIT_NETWORKS     = Object.freeze([])
SUPPORTED_PAYOUT_NETWORKS      = Object.freeze([])
COMPLIANCE_POLICY_CONFIGURED   = false
ALLOWED_JURISDICTIONS          = Object.freeze([])
PAYOUT_PROVIDER_NOT_IMPLEMENTED / WITHDRAWALS_UNAVAILABLE
```

All four blockers are **EXTERNAL** or **CONFIG**, per §33's framework. None is an
engineering defect.

### §28 — runbook

`docs/CP199_OPERATIONS_RUNBOOK.md` present, 418 lines, with §9 incident
procedures. The one gap remains deposit-rail incident procedures, which cannot be
written before a deposit rail exists.

## Integrity

```
PASS | server/server.js
PASS | server/net/PlayerDisconnectGrace.js
PASS | server/services/MatchAbandonmentService.js
PASS | server/services/MatchSettlementService.js
PASS | src/game3d/gameplay/GameplayScene.js
PASS | src/game3d/physics/PhysicsConstants.js
PROTECTED BASELINE: PASS

PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

That baseline has now held across `npm ci`, a 227-suite DB-backed run, a
production build, seven browser specs and eighteen audit checkpoints.

## Classification

**ENGINEERING: A** on everything verifiable; **C** on the two withdrawal amount
policies, where the seams exist and only values are absent. No **E** anywhere in
the withdrawal path.

**COMMERCIAL: EXTERNAL / CONFIG** on all four blockers.

Nothing was moved, contacted, changed, selected or activated. No money, no
provider, no configuration, no limit, no policy, no network, no physics, no
gameplay.

## A note on diminishing returns

CP365 through CP382 are eighteen consecutive audit checkpoints over the same
surface. The last several have been confirming prior findings, and the new
evidence per checkpoint is falling — CP382 produced two genuinely new facts out of
36 sections.

The withdrawal path is now characterised as thoroughly as static audit can manage:
chokepoint, ordering, locking, idempotency, concurrency testing, state coupling,
unit safety and both policy seams are all documented with line references. What
would change the picture is not another audit but a decision — a deposit provider,
a payout provider, jurisdictions, or the two withdrawal amount values. Each of
those converts several **C** and **EXTERNAL** entries into real work at once.
