# Admin panel

Open **`/admin/`** in the web app (dev: `http://localhost:5173/admin/`;
production: `https://<your-domain>/admin/`). It is a single static page
(`public/admin/index.html`) that signs in with the normal login and
talks only to `/api/admin/*` and `/api/auth/*`.

## Who can open it

Only accounts holding the `PLATFORM_ADMIN` authority
(`user_authorities`, migration 038). There is no HTTP route that grants
it. Grant it from the server with database credentials:

```bash
npm run migrate                                   # once, adds PLATFORM_ADMIN to the CHECK
node scripts/grant-admin.mjs --user you@example.com
node scripts/grant-admin.mjs --list
node scripts/grant-admin.mjs --user you@example.com --revoke
```

`--user` accepts a username, an email, or a user UUID. A suspended
account loses access even if the grant is still active.

## What it shows

| Tab | Source | Notes |
|---|---|---|
| Overview | `GET /api/admin/overview` | players (total / active / new / online), balances, matches, deposits, withdrawals, fees. Refreshes every 10 s. |
| Live | `GET /api/admin/live` | players connected to Socket.IO right now and the in-memory paid match sessions (mode, entry, players, whose turn). |
| Players | `GET /api/admin/players`, `GET /api/admin/players/:id` | search by username/email, filter by status; detail drawer with wallet, ledger, matches, deposits, withdrawals. |
| Transactions | `GET /api/admin/transactions` | the full `wallet_transactions` ledger, filter by type / username. |
| Deposits | `GET /api/admin/deposits` | every deposit intent with provider id, pay address and when it was credited. |
| Withdrawals | `GET /api/admin/withdrawals` | every withdrawal with destination, provider tx, attempts, failure reason. |
| Matches | `GET /api/admin/matches` | pot, fee taken, winner, players. Challenge tables show "in Challenge fees" (their fee is the CHALLENGE `platform_fees` row, not a per-table MATCH row). |
| Partners | `GET/PUT /api/admin/influencers/config` + account actions | partner (influencer) program kill-switch, win-target cap, badge label, promo shop items, marked accounts; every mutation needs a reason and is audited. Ships OFF. |
| Config | `GET/PUT /api/admin/config`, `GET /api/admin/config/audit`, `GET/PUT /api/admin/influencers/config` | platform fee (bps), bot win-target bands (admin-only, never player-facing), level-tier cutoffs + enable, venue-strictness thresholds + enable, spectate broadcast delay seconds, partner program enable/cap. Per-section save with client validation mirroring the server; every change audited (who/when/old/new). Tiers/venue/delay/partner stay disabled until values are saved here; deposits/payouts are not controlled from this tab. |
| Platform fees | `GET /api/admin/fees` | daily bars (window), totals by kind (Match / Tournament / Challenge, all time), recent settlements; challenge rows resolve to their challenge. Affiliate rake is attribution of these fees and is never added to them. |

All amounts come from the API as integer units (1 USDT = 1 000 000) and
are formatted in the page.

## What it can change

Account status (`POST /api/admin/players/:id/status`,
`ACTIVE` or `SUSPENDED`). A suspended player cannot log in. An admin
cannot change their own status. It also changes partner accounts
(Partners tab) and the Config tab settings above — each audited
server-side, partner mutations with a required reason.

The panel never edits a balance, credits a deposit, sends a withdrawal
or settles a match. Deposits are credited only by the NOWPayments
webhook path, withdrawals only by the payout rail, matches only by
`MatchSettlementService`. `server/tests/AdminPanelTest.js` pins this:
the router contains exactly one `UPDATE` (users.status) and no write to
any money table.

## Withdrawal review (the one money-moving admin surface)

`/api/admin/withdrawals/:id/{take,paid,failed}` -
`server/routes/adminWithdrawals.routes.js`, driven by
`server/payments/WithdrawalReviewService.js`. Each action is an
operator transition of `WithdrawalStateMachine`; the balance movement
happens inside `transitionWithdrawal` under the row lock.

| Button | Transition | Money |
|---|---|---|
| Take | RESERVED → SUBMITTING → REVIEW_REQUIRED | none (stays locked) |
| Mark paid (tx hash) | REVIEW_REQUIRED → PAID | locked amount leaves the wallet; hash stored as the ledger row's external id (unique) |
| Reject (reason) | REVIEW_REQUIRED → FAILED | locked amount returns to available |

The operator supplies evidence only (tx hash, provider, reason). Amount
and owner come from the locked withdrawal row. Migration 039 records
`reviewed_by`, `reviewed_at`, `review_note`.

**Player-side withdrawal requests are still closed.** Two reviewed
constants keep them shut, by design, until a payout rail and a
compliance programme exist: `SUPPORTED_PAYOUT_NETWORKS` is empty (no
destination address can be registered) and
`WITHDRAWAL_SEND_IMPLEMENTED` is `false` (production refuses creation).
Opening them is a deliberate, test-visible change - see
docs/payments-nowpayments.md.
