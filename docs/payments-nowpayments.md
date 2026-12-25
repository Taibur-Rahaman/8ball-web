# NOWPayments deposit rail (USDT · TRC-20)

Added 2026-12-06 on branch `feat/nowpayments-deposit-rail`.

## What is wired

1. `POST /api/payments/intents` (authenticated) now opens a real
   provider payment: `DepositRailService.openDeposit` creates the
   intent row, calls NOWPayments `POST /v1/payment` with the intent
   reference as `order_id`, and stores `provider_payment_id`,
   `pay_address`, `pay_amount`, `pay_currency`, `network` on the
   intent (migration `036_deposit_intent_provider.sql`). The response
   carries `deposit.payAddress` and `deposit.payAmount` for the UI.
2. `GET /api/payments/intents/:id` (authenticated, own intents only)
   reports a stage for the UI to poll: `OPENING`, `AWAITING_PAYMENT`,
   `SEEN`, `CONFIRMED`, `EXPIRED`, `CANCELLED`. `CONFIRMED` means the
   intent is `CONSUMED`, i.e. a verified IPN credited the ledger.
3. `POST /api/payments/webhook` already verified NOWPayments IPNs
   (HMAC-SHA512 over the sorted JSON body, header `x-nowpayments-sig`)
   and routes them through `PaymentEventIngestion` → `PaymentCreditProcessor`.
   The posture check now treats `NOWPAYMENTS_IPN_SECRET` as a configured
   ingestion secret when `DEPOSIT_PROVIDER=NOWPAYMENTS`.
4. Client: `WalletClient.createDeposit / getDeposit`, `DepositView`
   (amount → address + QR → live stage), wired to the wallet panel's
   DEPOSIT button. The view never changes a balance.

Constants flipped: `DEPOSIT_RAIL_IMPLEMENTED = true`,
`SUPPORTED_DEPOSIT_NETWORKS = ["USDT_TRON"]`. Minimum deposit stays
10 USDT (`providers/nowpayments/amount.js`).

## Environment

```
NOWPAYMENTS_API_KEY=...        # dashboard → Store settings → API keys
NOWPAYMENTS_IPN_SECRET=...     # dashboard → Store settings → IPN secret
DEPOSIT_PROVIDER=NOWPAYMENTS
DEPOSIT_NETWORK=USDT_TRON
PUBLIC_API_ORIGIN=https://your-domain   # IPN callback = <origin>/api/payments/webhook
```

In the NOWPayments dashboard set the IPN callback URL to
`https://<your-domain>/api/payments/webhook` as well, so the callback
is set on both sides.

## Still closed

- Withdrawals: `WITHDRAWAL_SEND_IMPLEMENTED = false`,
  `SUPPORTED_PAYOUT_NETWORKS = []`. NOWPayments payouts need a JWT
  from email/password login plus 2FA verification per batch, which is
  the next piece of work.
- Production activation: `ExecutionComplianceGate` still refuses
  credit in production until a compliance decision exists for the
  user. Development credits freely; see `COMPLIANCE_POLICY_CONFIGURED`.

## First real test (needs network access to api.nowpayments.io)

1. `npm run migrate` (adds the 036 columns).
2. `npm run server`, log in, open Wallet → DEPOSIT → 10 USDT.
3. Send exactly `pay_amount` USDT on TRC-20 to the shown address.
4. Expose the server publicly (or a tunnel) so the IPN reaches
   `/api/payments/webhook`; watch the stage go SEEN → CONFIRMED.

## Sandbox (fake USDT) first

Set `NOWPAYMENTS_ENV=sandbox` and use keys from
https://account-sandbox.nowpayments.io. Payments then go to
`api-sandbox.nowpayments.io`; the sandbox lets you mark a payment as
paid from its dashboard, which fires the IPN to your callback URL
with the same signature scheme. Leave `NOWPAYMENTS_ENV` unset (or
anything but `sandbox`) for real money.

## 8-ball rules (WPA World Standardized Rules) — 2026-12-06 audit

Already enforced by `GameRules`: call-pocket on the 8, groups set only
after the break, open-table first contact, wrong-ball and no-contact
fouls, scratch, balls off the table, 8 early / wrong pocket / with a
foul = loss, 8 on the break → spot or re-rack, illegally pocketed
balls stay down.

Added in this pass:
- Legal break: pocket a ball or drive at least four object balls to a
  cushion, else `ILLEGAL_BREAK` (ContactTracker now records which
  balls reached a cushion; a 0.35-power break measured 2 balls, 0.6
  measured 5).
- Ball in hand behind the head string after any break foul (scratch
  or illegal break); anywhere after other fouls. `BallInHandController`
  and the server placement check both enforce the zone
  (`OUTSIDE_KITCHEN`), and `pool:ballInHand` carries `ballInHandZone`.
- Pocketing the 8 on the same stroke as the last ball of your group
  is a loss (group must have been clear BEFORE the shot).

Deliberately not implemented: declared safeties, stalemate re-rack,
three-foul rule (not a loss in 8-ball anyway), call-shot on every
ball (the product calls only the 8, like most mobile pool games).


## Compliance gate in development

Every real-money route (deposit intent, paid match entry, tournament
entry, withdrawal request) calls `requireRealMoneyEligibility`. The
production policy refuses every account until a real compliance
programme is configured (`COMPLIANCE_POLICY_CONFIGURED = false`).

Under `NODE_ENV=development` only (what `npm run server` arms), a
sandbox policy passes every check so the rails can be exercised with
sandbox USDT from the real client. It is not an environment flag and
does not apply under `test` or `production`
(`server/compliance/EligibilityService.js`, `sandboxPolicy`;
`SandboxCompliancePolicyTest`).

## Rails at a glance (manual payout rail opened 2026-12-06)

| Gate | Where | Status |
|---|---|---|
| Deposits (sandbox) | `DEPOSIT_RAIL_IMPLEMENTED = true`, NOWPayments sandbox | open in development |
| Paid matches / tournaments | compliance gate | open in development (sandbox policy) |
| Payout network | `SUPPORTED_PAYOUT_NETWORKS = ["USDT_TRON"]`, `TronAddressValidator` registered at boot | open |
| Withdrawal requests | `WITHDRAWAL_SEND_IMPLEMENTED = true` | open: player saves a TRC-20 address, requests an amount, funds move available -> locked |
| Sending | admin panel -> Withdrawals -> Take / Mark paid (tx hash) / Reject | **manual**: an operator sends the USDT and records the hash |
| Automated payouts | `payoutProvider.js` still returns the Null provider | closed by design |
| Production credit | `ExecutionComplianceGate`, `COMPLIANCE_POLICY_CONFIGURED` | closed until a compliance policy exists |

### Player flow
Wallet -> WITHDRAW -> save a TRON address (validated server-side:
Base58Check, 0x41 prefix) -> enter amount (min 10 USDT) -> REQUEST.
The request shows "Requested - funds held" until an operator acts,
"Sent" with the tx hash once PAID, or "Rejected - funds returned".
While RESERVED the player can cancel.

### Operator flow
Admin panel -> Withdrawals: copy the destination, send the USDT from
NOWPayments custody or your own wallet, then **Mark paid** with the
transaction hash. **Reject** returns the funds. A request with no
saved address can only be rejected.

## Step 406 (2026-12-25): wired behind OFF flags, sandbox-ready

Current posture supersedes the 2026-12-06 notes above where
they conflict: both live source allowlists are EMPTY
(`SUPPORTED_DEPOSIT_NETWORKS`, `SUPPORTED_PAYOUT_NETWORKS`,
owner decision 2026-12-13), money is OFF, and no env value
alone can open the live rail.

What is wired:

- Deposit create: `NowPaymentsGateway.createTopup` (gateway
  route `POST /api/payments/gateway/topups`) delegates to
  the canonical `DepositRailService.openDeposit` intent
  rail; the gateway row is the idempotency receipt (pay
  address/amount recorded, migration 083). Credit remains
  IPN-only: `POST /api/payments/webhook` HMAC verify ->
  ingestion -> inline `PaymentCreditProcessor` (binding,
  exact amount, CP250 compliance, ledger unique index).
  The gateway surface itself never credits real money.
- Payout: `payoutProvider.resolveProvider()` returns the
  NOWPayments payout provider only with the payout flag;
  `PayoutExecutionService` claims RESERVED -> SUBMITTING,
  submits, and records SUBMITTED / FAILED (release) /
  REVIEW_REQUIRED (UNKNOWN, funds locked, never PAID).
  Instant at/below threshold; above it an admin approves
  (`POST /api/admin/withdrawals/:id/approve-payout`,
  self-approval banned). Operator 2FA:
  `POST /api/admin/withdrawals/:id/verify-payout`.
  Recovery asks `status(provider_reference)`; PAID only on
  FINISHED + tx hash.
- Reconciliation: `GET /api/admin/withdrawals/money-report`
  (read-only counts/ids) plus the existing reaper tick.
- Fees: no invented percentage anywhere. Only an exact
  flat fee the owner configured is displayed; otherwise
  "Shown before you confirm".

Env names the owner sets via secure vault / VM only
(values never in chat, files or logs): PAYMENT_GATEWAY,
NOWPAYMENTS_ENV, NOWPAYMENTS_DEPOSIT_ENABLED,
NOWPAYMENTS_PAYOUT_ENABLED, NOWPAYMENTS_API_KEY,
NOWPAYMENTS_IPN_SECRET, NOWPAYMENTS_PAYOUT_EMAIL,
NOWPAYMENTS_PAYOUT_PASSWORD,
NOWPAYMENTS_SANDBOX_DEPOSIT_NETWORKS,
NOWPAYMENTS_SANDBOX_PAYOUT_NETWORKS,
NOWPAYMENTS_DEPOSIT_MAX_USDT, NOWPAYMENTS_PAYOUT_MIN_USDT,
NOWPAYMENTS_PAYOUT_INSTANT_THRESHOLD_USDT,
NOWPAYMENTS_PAYOUT_MAX_USDT, NOWPAYMENTS_PAYOUT_2FA_REQUIRED,
NOWPAYMENTS_SANDBOX_COMPLIANCE_BYPASS (sandbox only),
PUBLIC_API_ORIGIN, and optionally
NOWPAYMENTS_DEPOSIT_FEE_USDT / NOWPAYMENTS_PAYOUT_FEE_USDT
(honest flat-fee display).

Sandbox credits land in a staging test user's wallet and
are not backed by real money: use a dedicated test user
and never carry that balance into a live launch. Live
switch-on additionally needs the source allowlist change,
live keys, the compliance programme, and a verified
sandbox run. Migration 083 must run before deploy.
