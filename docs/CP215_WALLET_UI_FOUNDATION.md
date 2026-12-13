# CP215 — Wallet UI Foundation

Status: **PASS** (foundation implemented and honest).

This does **not** mean deposits or withdrawals are commercially
enabled. Both are unavailable, and the point of this checkpoint is
that the screen says so.

---

## 1. What the server already offered

Audited from `server/routes/wallet.routes.js` and
`server/routes/withdrawals.routes.js`, mounted at `/api/wallet` and
`/api` in `server/server.js`. Comments and string literals were
stripped before scanning so that a route named only in prose could
not be counted as a route that exists.

| Method | Path | Guards | Used by CP215 |
| --- | --- | --- | --- |
| GET | `/api/wallet/me` | `authenticate` | **yes** |
| GET | `/api/wallet/me/transactions` | `authenticate` | **yes** |
| GET | `/api/wallet/:userId` | `authenticate`, `ownUserOnly` | no |
| GET | `/api/wallet/:userId/transactions` | `authenticate`, `ownUserOnly` | no |
| POST | `/api/wallet/:userId/create` | `devOnly`, … | no |
| POST | `/api/wallet/:userId/test-credit` | `devOnly`, … | no |
| POST | `/api/wallet/:userId/test-debit` | `devOnly`, … | no |
| POST | `/api/wallet/:userId/test-lock` | `devOnly`, … | no |
| POST | `/api/wallet/test-settle` | `devOnly`, … | no |
| POST | `/api/wallet/test-refund` | `devOnly`, … | no |
| POST | `/api/withdrawals` | `authenticate`, `requireSendCapability` | no |
| POST | `/api/withdrawals/:id/cancel` | `authenticate` | no |

The frontend uses **only the two `/me` reads**. They take no user
parameter at all, so there is nothing for a bug or a tampered value
to point at another player's wallet. The `/:userId` variants remain
for dev tooling and are deliberately unreachable from the UI.

No response shape was invented. `GET /wallet/me` returns the wallet
row; `GET /wallet/me/transactions` returns `SELECT *` rows from
`wallet_transactions` ordered by `created_at DESC`.

## 2. Server read endpoints that do NOT exist

These are the gaps CP215 was asked to report rather than invent.

### 2.1 Withdrawal status / history — **MISSING**

There is **no user-facing GET** for withdrawals. A player cannot
ask the server for their own withdrawal list or the status of one
withdrawal. `POST /api/withdrawals` creates and
`POST /api/withdrawals/:id/cancel` cancels; neither reads.

The state machine exists and is tested — RESERVED, SUBMITTING,
SUBMITTED, PAID, FAILED, CANCELLED, REVIEW_REQUIRED — but it is
only readable by an operator.

**CP215 therefore renders the withdrawal-status surface as
unavailable.** Building it would have meant inventing a client
endpoint, which the checkpoint forbids.

Needed later: `GET /api/withdrawals/me`, authenticated, no user
parameter, returning amount, status, `created_at`, `updated_at`,
and nothing operator-only — specifically no provider error text,
no internal review notes, and no payout provider identifiers until
those are established as safe for players.

### 2.2 Withdrawal destinations — **MISSING, and correctly so**

No destination route exists in `server/routes/` at all. That is
not an oversight to be patched over: the USDT network has
intentionally not been chosen (CP214, P0). A destination UI needs a
chain-specific address-validation contract, and there is no chain.

**CP215 renders the destination surface as unavailable** and adds
no network selector, no free-form network field, and no address
input. There is nowhere for a `"banana"`-style network value to be
typed, because there is no field.

## 3. What CP215 built

### `src/wallet/WalletModel.js` (new)

A pure view-model. It narrows and never computes.

- `available` and `locked` are **copied** from the server row.
  Nothing derives, adjusts or reconciles them.
- `total` **is** computed, as exactly `available + locked`, and is
  flagged `displayOnlyTotal: true` for that reason.
- The ledger is **never summed** to check a balance. That would be
  the beginning of a second accounting system, and CP160 already
  established there is one.
- `readUnits()` accepts integers and pg's BIGINT-as-string form,
  and refuses floats and unsafe integers. Junk returns `null`,
  never `0` — a missing balance and a zero balance are different
  facts.
- Display rows are an **allowlist**. `provider`, `external_id`,
  `balance_before`, `balance_after`, `reference_id` and `user_id`
  are withheld and the withholding is written down, so a column
  added to `wallet_transactions` later does not reach a player's
  screen on its own.
- `TYPE_LABEL` is a `Map`, not an object literal: a frozen object
  keeps its prototype, so `LABELS["constructor"]` would return a
  function (CP167).

### `src/network/WalletClient.js` (modified)

Adds `getMyTransactions()`, following `getMyWallet()`'s existing
auth/refresh/validation pattern exactly. Rows come back raw;
narrowing is the model's job so the allowlist lives in one place.
An empty array is a legitimate answer and does not collapse into a
failure.

### `src/game3d/ui/WalletPanel.js` (new)

Mobile-first, dark, on the existing token sheet. Shows USDT
balance (available, locked, total) and recent activity.

Deposit and withdraw are rendered **disabled three ways**:
`disabled`, `aria-disabled="true"`, and **no listener attached at
all**. The third is the one that matters — attributes can be
stripped in devtools; a control with nothing bound to it cannot
fire under any circumstance.

The panel keeps a stable overlay element for `ViewState` and
rebuilds the wallet section inside it with `replaceChildren` on
every render. Two balances stacked on one page is the shape of a
client that has started keeping its own count.

### Wiring

`LobbyView` gains a `WALLET` nav entry, `ViewState` gains
`VIEW.WALLET`, and `main3d.js` registers the panel and calls
`load()` on entry. Refetched every time, never cached: a stake
locked for a match that has since settled would leave a remembered
balance wrong in the direction that matters most.

## 4. What CP215 did not do

No payment provider, no blockchain, no credentials, no payout
enablement, no deposit collection, no change to the production
withdrawal gate, no fake balance, no client-authoritative state,
no game coin, no accounting/escrow/settlement/physics change, no
dependency change.

`WITHDRAWAL_SEND_IMPLEMENTED` is still `false`,
`resolveProvider()` still returns `NullPayoutProvider`, and every
one of its methods still throws.
