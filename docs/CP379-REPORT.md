# CP379 — WITHDRAWAL CONTROL BOUNDARY

## CP379 STATUS: **COMPLETE** — PROTECTED HASH BASELINE: PASS

Audit-only; executed here. Evidence:
`docs/CP379-WITHDRAWAL-CONTROL-BOUNDARY-20261001-214252.txt` (106 lines).

Both audit questions answered from SQL and transaction evidence, as instructed —
and in doing so I found an error in my own CP378 report.

---

## FIRST — a correction to my CP378 report

I reported *"WITHDRAWAL volume: none found"* and listed withdrawal volume as
`E / NOT CONFIGURED`. **That was wrong.**

```js
server/payments/WithdrawalService.js:91   export const MAX_ACTIVE_WITHDRAWALS = 3;
server/payments/WithdrawalService.js:510  if (active.rows[0].n >= MAX_ACTIVE_WITHDRAWALS) {
server/compliance/TransactionMonitoringContract.js:26
    // `MAX_ACTIVE_WITHDRAWALS = 3`, which bounds concurrent
```

A per-user concurrent withdrawal limit exists, is enforced inside the locked
transaction, and is known to the compliance contract.

**Why I missed it.** My CP377/CP378 searches used substring patterns —
`MAX_WITHDRAW`, `MAX_WITHDRAWAL`, `daily`, `velocity`, `frequency`, `per.?user`.
None matches the identifier, because the word `ACTIVE` sits between `MAX_` and
`WITHDRAWALS`:

```
pattern 'MAX_WITHDRAW'   matches 'MAX_ACTIVE_WITHDRAWALS'?  False
pattern 'MAX_WITHDRAWAL' matches 'MAX_ACTIVE_WITHDRAWALS'?  False
```

This is the mirror image of the false positives earlier in this series
(`beneficiary`, `Circle`, the comment-matched SQL): same root cause — guessing at
identifier spellings — but producing a false **negative**, which is the more
dangerous direction. Reporting a control as absent invites someone to build a
second one.

**The correct method, which I used here:** enumerate then classify.

```
grep -rhoE "\b(MAX|MIN)_[A-Z_]+\b" server/payments server/wallet server/config | sort -u
```

Complete set found: `MAX_ACTIVE_INTENTS`, `MAX_ACTIVE_WITHDRAWALS`,
`MAX_CREATIONS_PER_WINDOW`, `MAX_SAFE_INTEGER`, `MAX_ADDRESS_LENGTH`,
`MIN_ADDRESS_LENGTH`, `MAX_CORRELATION_ID`, `MAX_ID_LENGTH`, `MAX_KEYS`,
`MAX_KEY_LENGTH`, `MAX_LABEL`, `MAX_NOTE`, `MAX_SUBJECT`, `MAX_VALUE_LENGTH`,
`MAX_VERSION`.

**No `MAX_*AMOUNT` or `MIN_*AMOUNT` exists**, so the amount-limit finding from
CP377/CP378 does stand — it is only the *volume* claim that was wrong.

## Section 8 — concurrency: **A / PROTECTED**

The structure in `WithdrawalService.js` is textbook, and I checked ordering
rather than inferring it:

```js
:452  await client.query("BEGIN");
:455  const wallet = await client.query(`
:457      SELECT available_balance
:458      FROM wallets
:459      WHERE user_id = $1
:460      FOR UPDATE
      `);
...
:671  await client.query("COMMIT");
:681  await client.query("ROLLBACK").catch(() => {});
```

The locked balance read is the **first statement after `BEGIN`**, which is the
property that matters. Every error path rolls back. The code states its own
reasoning:

```
:360  * "SELECT wallet FOR UPDATE  <- serialises this USER" - and
:550  // move the balance. Validating before BEGIN would be a
:552  // validating after COMMIT would be an apology.
:771  * ---- PLAIN FOR UPDATE, NEVER SKIP LOCKED ----
```

`PLAIN FOR UPDATE, NEVER SKIP LOCKED` is the right deliberate choice: a
concurrent second withdrawal **waits** for the lock rather than skipping the row
and proceeding against a stale balance. `SKIP LOCKED` would have turned a
serialisation point into a silent double-spend.

So two simultaneous withdrawals cannot both observe the same available balance.
The answer to section 8's question is no, they cannot over-authorise.

## Section 7 — duplicate withdrawal: **A / PROTECTED**, three independent layers

| Layer | Mechanism |
|---|---|
| **L1** | `CREATE UNIQUE INDEX idx_withdrawals_idempotency` — migration `011_withdrawals.sql:204`. The key is *"Caller-supplied and required. Unique per user"* (`:232`), so a replayed request cannot insert twice. Database-enforced. |
| **L2** | `CREATE UNIQUE INDEX idx_withdrawals_provider_tx` — migration `012_withdrawal_payout.sql:282`, unique on the **pair**, preventing two withdrawals claiming one provider transaction. |
| **L3** | the in-transaction active-count guard at `:497-519`, after the `FOR UPDATE` lock. |

L3 carries a comment worth quoting, because it names an invariant that spans two
subsystems:

> *"The two answer different questions — 'may this user open another' and 'does
> this wallet's locked_balance add up' — but both are asking which withdrawals
> hold money, and they must never give different answers to that."*

The status set it counts — `RESERVED`, `SUBMITTING`, `SUBMITTED`,
`REVIEW_REQUIRED` — is the same set `LedgerReconciliation` treats as holding
money. That coupling is deliberate and is exactly the kind of thing that breaks
silently if someone adds a withdrawal state later (the hazard I flagged in
CP367).

## Corrected withdrawal control state

```
Withdrawal AMOUNT min/max            E / NOT CONFIGURED
Withdrawal daily/cumulative AMOUNT   E / NOT CONFIGURED
Withdrawal concurrent VOLUME         A / CONFIGURED — MAX_ACTIVE_WITHDRAWALS = 3
Duplicate withdrawal protection      A / PROTECTED — unique idempotency index
Concurrent over-authorization        A / PROTECTED — FOR UPDATE first after BEGIN
Provider tx duplicate mapping        A / PROTECTED — unique pair index (012)
Ownership gate                       A / EXISTING CONTRACT
Review / hold machinery              A / EXISTING, not amount-triggered
Provider limits                      E / PROVIDER NOT SELECTED
Compliance thresholds                E / POLICY NOT CONFIGURED
```

So the withdrawal rail is considerably better defended than CP378 implied. What
remains genuinely absent is **amount** policy: no minimum, no maximum, no daily or
cumulative ceiling. A user may hold at most three concurrent withdrawals, each of
unbounded value.

## Sections 6, 9, 10 — the separation still holds

`REVIEW_REQUIRED` remains a decision state reached from compliance, jurisdiction
and operator authority, not from any amount threshold. Section 9's ordering —
business limit and velocity limit **before** payout authorisation and provider
submission — is the correct insertion point, and the existing structure supports
it: the active-count guard already sits inside the locked transaction before any
reservation is written, so an amount limit belongs in the same place.

Section 12 confirmed: **zero HTTP clients** across `server/payments`,
`server/wallet`, `server/reconciliation`. No provider call was executed.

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
WITHDRAWAL REQUEST PATH      audited from SQL and transaction evidence
BALANCE PROTECTION           A / PROTECTED — FOR UPDATE, first statement after BEGIN,
                             plain lock, never SKIP LOCKED
DUPLICATE WITHDRAWAL         A / PROTECTED — 3 layers: unique idempotency index,
                             unique provider-tx pair index, in-transaction count guard
WITHDRAWAL VOLUME            A / CONFIGURED — MAX_ACTIVE_WITHDRAWALS = 3
WITHDRAWAL AMOUNT LIMIT      NOT CONFIGURED
WITHDRAWAL AMOUNT VELOCITY   NOT CONFIGURED
OWNERSHIP                    existing contract / gate
REVIEW + HOLD                existing, distinct from limit, not amount-triggered
PAYOUT AUTHORIZATION         occurs after the internal gates; correct insertion
                             point for future amount policy identified
PROVIDER                     not selected; 0 HTTP clients; nothing executed
RECONCILIATION               observation and resolution only, not a second
                             authorization path
```

No numerical withdrawal limit invented. Nothing selected, activated, configured or
changed. No provider call, no payout, no money movement, and no wallet,
settlement, physics or gameplay change.
