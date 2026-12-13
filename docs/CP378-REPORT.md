# CP378 — DEPOSIT / WITHDRAWAL LIMIT + EXPOSURE GATE

## CP378 STATUS: **COMPLETE** — PROTECTED HASH BASELINE: PASS

Audit-only; executed here. Evidence:
`docs/CP378-DEPOSIT-WITHDRAWAL-LIMIT-EXPOSURE-20261001-213833.txt` (93 lines).

No numerical limit invented. Section 8's audit question is answered yes, and one
matrix entry needed correcting.

---

## Section 8 answered — the server IS authoritative, at five independent sites

The question was whether `isAllowedEntryFee()` actually governs the escrow/entry
boundary rather than merely existing. It is enforced at **five separate
server-side call sites**:

```
server/routes/match.routes.js:110          HTTP create
server/routes/match.routes.js:422          HTTP join
server/server.js:2312                      socket path
server/services/MatchmakingService.js:76   matchmaking (throws)
server/services/TournamentService.js:1942  tournament entry
```

That is defence in depth rather than a single gate — the socket path and the HTTP
path are independently guarded, and tournament entry has its own check rather
than inheriting one.

**Ordering confirmed.** `MatchmakingService.js:74-77` places the check before
escrow creation, and the surrounding comment states the failure it prevents —
a path that *"creates an escrow and never creates a match."* So the check is
positioned where CP378 section 13 requires it: before the escrow lock.

The control itself (`server/config/stakes.js`) is an **allowlist of exact
values** — `{2e6, 5e6, 10e6, 25e6, 50e6}` against `UNITS_PER_USDT = 1_000_000` —
not a range, so an unlisted amount between 2 and 50 USDT is refused too.

## CORRECTION — velocity controls exist, on count rather than amount

Section 10 asks whether daily/cumulative/velocity controls exist and says to
record NOT CONFIGURED if absent. Amount-based controls are indeed absent — `daily`,
`rolling`, `cumulative`, `aggregate`, `lifetime`, `velocity`, `frequency` all
return **0 code hits**.

But **count-based controls do exist and are enforced**, in
`server/payments/DepositIntentService.js`:

```js
:36  export const INTENT_TTL_MS            = 30 * 60_000;
:38  /** Approved: at most three ACTIVE intents per user. */
:39  export const MAX_ACTIVE_INTENTS        = 3;
:41  /** Approved: at most five creations per user per 10 minutes. */
:42  export const MAX_CREATIONS_PER_WINDOW  = 5;
:43  export const CREATION_WINDOW_MS        = 10 * 60_000;
```

Enforced, not merely declared — `:253` compares against
`MAX_CREATIONS_PER_WINDOW` and returns `RATE_LIMITED`, with
`TOO_MANY_ACTIVE_INTENTS` as the companion code. And `:179` explains that the
rate limit is **counted in the database** rather than in process memory, which
means it survives a restart and holds across multiple server instances.

So the accurate statement is:

| Control | State |
|---|---|
| Deposit **intent count / rate** per user | **CONFIGURED and enforced** |
| Deposit **amount** (min, max, daily, cumulative) | NOT CONFIGURED |
| Withdrawal **amount** (min, max, daily, cumulative) | NOT CONFIGURED |

This matters practically: a user cannot spam deposit intents, but any single
deposit that does arrive is unbounded in value. The abuse surface that is closed
is request volume; the one that is open is magnitude.

## Section 6 answered — LIMIT and REVIEW are not yet conflated

This was my concern in CP377, and the baseline is clean. `REVIEW_REQUIRED` is a
compliance/operator **decision state**, not an amount trigger:

```
server/compliance/CommercialComplianceEvidenceContract.js:521  REVIEW_REQUIRED: "REVIEW_REQUIRED"
server/compliance/CommercialComplianceEvidenceContract.js:651  return answer(JURISDICTION_DECISION.REVIEW_REQUIRED)
server/compliance/ComplianceDecisionAggregator.js:35           // REVIEW_REQUIRED  a human owes an answer
server/auth/OperatorAuthorityService.js:64                     REVIEW_REQUIRED -> PAID or FAILED
```

**No numeric amount threshold feeds review anywhere today.** Review arises from
jurisdiction decisions, rail state and operator authority. That is a good baseline
to protect: the moment a threshold such as "withdrawals above X → REVIEW" is
introduced, the two concepts begin to blur, and the operational cost lands on
whoever staffs the queue. Section 6's insistence that they stay distinct is worth
keeping as a standing rule rather than a one-off note.

## Deposit and withdrawal amount limits — confirmed absent

Zero hits across `MAX_DEPOSIT`, `MIN_DEPOSIT`, `MAX_WITHDRAW*`, `MAX_AMOUNT`,
`MIN_AMOUNT`, `AMOUNT_TOO_LARGE`, `AMOUNT_TOO_SMALL`, `DAILY_LIMIT`,
`MONTHLY_LIMIT`, `PER_USER_LIMIT`, `TRANSACTION_LIMIT`.

The exposure picture, stated plainly:

| Flow | Magnitude control | Volume control |
|---|---|---|
| Match entry | allowlist, 2–50 USDT, 5 enforcement sites | — |
| Deposit | **none** | 3 active intents, 5 per 10 min, DB-counted |
| Withdrawal | **none** | **none found** |

Withdrawal has neither a magnitude nor a volume control at present. Of the two
rails, that is the asymmetric one — and it is the direction money leaves in.

## Corrected classification matrix

```
Internal amount validity            A / CONFIGURED
Internal USDT scale (1e6)           A / CONFIGURED
Match entry fees                    A / CONFIGURED + SERVER ENFORCED (5 sites)
Deposit intent count/rate limits    A / CONFIGURED        (section 14 listed E)
Deposit business AMOUNT limits      E / NOT CONFIGURED
Withdrawal business AMOUNT limits   E / NOT CONFIGURED
Daily/cumulative AMOUNT limits      E / NOT CONFIGURED
Withdrawal volume/rate limits       E / NOT CONFIGURED
Provider limits                     E / PROVIDER NOT SELECTED
Compliance thresholds               E / POLICY NOT CONFIGURED
Review machinery                    A / EXISTING, not amount-triggered
Withdrawal hold machinery           A / EXISTING
Reconciliation                      A / VERIFIED (CP369-R2)
```

Section 14's closing note is the right framing and worth repeating: **E does not
mean engineering is missing.** It means the governing external or business value
has not been supplied. The deposit-intent limits above are the proof — they are
`A` precisely because someone made a decision ("Approved: at most three") and it
was written down next to the constant.

## Integrity

```
PASS | server/server.js
PASS | server/net/PlayerDisconnectGrace.js
PASS | server/services/MatchAbandonmentService.js
PASS | server/services/MatchSettlementService.js
PASS | src/game3d/gameplay/GameplayScene.js
PASS | src/game3d/physics/PhysicsConstants.js
PROTECTED HASH BASELINE: PASS

PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

## Result

```
MATCH ENTRY            exact allowlist 2/5/10/25/50 USDT; server authority
                       VERIFIED at 5 sites, before escrow lock
DEPOSIT amount         no business minimum or maximum configured
DEPOSIT volume         CONFIGURED - 3 active intents, 5 per 10 min, DB-counted
WITHDRAWAL amount      no business minimum or maximum configured
WITHDRAWAL volume      none found
DAILY / CUMULATIVE     not configured (amount-based)
REVIEW                 existing, distinct from limit, NOT amount-triggered
HOLD                   existing, distinct from limit
RECONCILIATION         control function, not a limit
TECHNICAL CEILING      MAX_SAFE_INTEGER / 1e6 ~ 9.0072e9 USDT - representation only
PROVIDER LIMITS        waiting for provider
COMPLIANCE LIMITS      waiting for policy
```

Nothing was invented, selected, activated or changed. No limit or threshold value,
no provider, no network, no compliance policy, no configuration, no money
movement, and no settlement, wallet, physics or gameplay change.
