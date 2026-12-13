# CP377 — BUSINESS AMOUNT LIMIT GATE

## CP377 STATUS: **COMPLETE** — PROTECTED HASH BASELINE: PASS

Audit-only; executed here. Evidence:
`docs/CP377-BUSINESS-AMOUNT-LIMIT-GATE-20261001-213357.txt` (86 lines).

No numerical business limit was invented. Two of the matrix's classifications
needed correcting, in opposite directions.

---

## CORRECTION 1 — stake limits are not "policy required", they are configured and enforced

Section 13 lists *"Tournament/stake limits — E / PRODUCT POLICY"*. They exist.

`server/config/stakes.js`:

```js
:27  export const UNITS_PER_USDT = 1_000_000;
:48  export const ALLOWED_ENTRY_FEES = new Set([
:49      2_000_000,
:50      5_000_000,
:51     10_000_000,
:52     25_000_000,
:53     50_000_000
     ]);
:69  export function isAllowedEntryFee(value) { … ALLOWED_ENTRY_FEES.has(value) }
```

`src/match/StakeConfig.js` carries the display tiers — STARTER 2, CLUB 5, PRO 10,
ELITE 25, HIGH ROLLER 50 USDT — plus `PLATFORM_FEE_BPS = 0`,
`PLAYERS_PER_MATCH = 2`, `DEFAULT_STAKE_ID = "starter"`, and a comment stating
that *"Every entryFeeUnits below MUST also appear in the server allowlist"* and
that a stake the server refuses *"does not get a cheap match."*

Two things worth noting about the control:

- It is an **allowlist of exact values, not a range**. Stronger than min/max —
  an unlisted amount between 2 and 50 USDT is refused too.
- The server is the authority; the client list is display only. And
  `stakes.js:62` records that `2e6` and `0x1E8480` *are* 2000000, so the check is
  value-based rather than literal-based.

**Correct classification: A / CONFIGURED AND ENFORCED.**

## CORRECTION 2 — the internal scale constant already exists, and is named

CP376 required the monetary scale to be a named constant. For the **internal**
unit it already is:

```js
server/config/stakes.js:27   export const UNITS_PER_USDT = 1_000_000;
```

1e6 — six decimals, matching the BIGINT wallet columns and the live CP350 values
(`entry_fee=10000000` = 10 USDT). So CP376's requirement is satisfied internally.
What remains absent is the **provider-side, per-asset/network** scale, which is
the thing that cannot exist before a provider is chosen.

## THE PRINCIPAL FINDING — the asymmetry

| Flow | Control |
|---|---|
| **Match entry** | allowlisted to five exact values, 2–50 USDT, server-enforced |
| **Deposit** | **unbounded** — no min, no max, no daily, no per-user |
| **Withdrawal** | **unbounded** — no min, no max, no daily, no per-user |

Confirmed by section 2's search: `MAX_DEPOSIT`, `MIN_DEPOSIT`, `MAX_WITHDRAW*`,
`MAX_AMOUNT`, `MIN_AMOUNT`, `AMOUNT_TOO_LARGE`, `AMOUNT_TOO_SMALL`,
`DAILY_LIMIT`, `MONTHLY_LIMIT`, `PER_USER_LIMIT`, `TRANSACTION_LIMIT` — **zero
hits anywhere.**

So the game's money exposure is tightly bounded while the rails into and out of
it are not. The only ceiling on a deposit or withdrawal is
`MAX_SAFE_INTEGER / 1e6` ≈ **9,007,200,000 USDT**.

That is the right way round for a platform that has not launched — a wrong
*limit* is worse than no limit while policy is undecided — but it means the
deposit and withdrawal limit decisions are not optional polish. They are the
difference between "this player can stake 50 USDT" and "this player can deposit
nine billion."

## Section 4 answered correctly, and worth keeping stated

`MAX_SAFE_INTEGER` is a **representation** boundary. Section 4's list of things it
must not be read as — maximum deposit, withdrawal, payout, stake, daily limit,
per-user limit, provider limit, compliance limit — is exactly right, and the
distinction is live rather than pedantic: at 1e6 units/USDT the technical ceiling
lands at ~9 billion USDT, a number large enough to look like "no limit needed"
and small enough to be a real ceiling if anyone ever treats it as policy.

Section 12's instruction follows from this and is correct:
*"Do not put business limits into readAmountUnits(). That function establishes
representation validity, not business eligibility."* The existing split already
honours that — `isAllowedEntryFee()` lives in `server/config/stakes.js`, not in
the amount contract.

## Section 11's distinction is the one most likely to be collapsed later

> LIMIT / REVIEW / REJECTION / HOLD must not be conflated.

Worth holding onto, because the repository already has the REVIEW and HOLD
machinery built — `REVIEW_REQUIRED`, `WithdrawalReviewService`,
`ReconciliationReviewService`, `resolution_reason` — and none of it is a limit. It
will be tempting to express a withdrawal cap as "send it to review above X",
which is a different control with different operational cost. A limit refuses; a
review queues work for a human. Choosing review for a high-volume threshold is
how operations teams drown.

## Script note

**Section 3's `rg` pattern is malformed.** It reads:

```powershell
rg -n --glob '!node_modules/**' --glob '!docs/**' `
  "(MAX|MIN|LIMIT|THRESHOLD).*(AMOUNT|DEPOSIT|WITHDRAW|PAYOUT|ENTRY|STAKE)|`
  "(AMOUNT|DEPOSIT|WITHDRAW|PAYOUT|ENTRY|STAKE).*(MAX|MIN|LIMIT|THRESHOLD)" `
```

The first string is never closed before the backtick line-continuation, so the
two patterns concatenate into one malformed argument. It will not search for what
it appears to search for. Section 2's pattern is well formed and carried the
actual result, which is why the conclusion stands — but section 3's output cannot
be relied on as it is written. Splitting it into two separate `rg` calls, or a
single properly-closed alternation, fixes it.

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

## Classification

```
TECHNICAL REPRESENTATION    BIGINT integer minor units, UNITS_PER_USDT = 1e6
TECHNICAL CEILING           MAX_SAFE_INTEGER (~9.0072e9 USDT) — not a policy
MATCH ENTRY LIMITS          A / CONFIGURED AND ENFORCED (allowlist, 2-50 USDT)
INTERNAL SCALE CONSTANT     A / CONFIGURED (named, server-side)
DEPOSIT LIMITS              E / POLICY REQUIRED — none exist
WITHDRAWAL LIMITS           E / POLICY REQUIRED — none exist
PROVIDER LIMITS             E / PROVIDER NOT SELECTED
NETWORK LIMITS              E / NOT ASSESSED
COMPLIANCE LIMITS           E / POLICY REQUIRED
REVIEW THRESHOLDS           E / POLICY — machinery exists, thresholds do not
PROVIDER-SIDE SCALE         E / PROVIDER NOT SELECTED
```

Nothing was invented, selected, activated or changed. No limit value, no provider,
no network, no compliance policy, no configuration, no money movement, and no
settlement, wallet, physics or gameplay change.
