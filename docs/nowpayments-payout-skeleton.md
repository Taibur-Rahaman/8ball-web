# NOWPayments payout provider skeleton + instant policy (Step 369)

Status: **skeleton only, inert.** No live call was made, no key is
configured, `SUPPORTED_PAYOUT_NETWORKS` stays `[]`, and nothing is
wired into `server/payments/payoutProvider.js` (`resolveProvider()`
still returns the Null provider; manual operator rail unchanged).
Live NOWPayments still needs Sir's named approval + verification.

## Files (all new, disjoint from deposit files)

- `server/providers/nowpayments-payout/policy.js` — instant policy
- `server/providers/nowpayments-payout/provider.js` — provider skeleton
- `server/providers/nowpayments-payout/index.js` — re-exports
- `server/tests/NowPaymentsPayoutSkeletonTest.js` — mocked-fetch suite (46 asserts)

## Instant policy (server-side, fail-closed)

Amounts are integer minor units (1 USDT = 1,000,000). Env values are
decimal USDT strings parsed as text (no float, max 6 dp):

| Env | Unset/invalid behaviour |
|---|---|
| `NOWPAYMENTS_PAYOUT_INSTANT_THRESHOLD_USDT` | unset or garbage → threshold 0: nothing instant, all amounts need admin approval |
| `NOWPAYMENTS_PAYOUT_MIN_USDT` | unset → 10 (documented player minimum); invalid → config error, all refused |
| `NOWPAYMENTS_PAYOUT_MAX_USDT` | unset → nothing submittable (`PAYOUT_MAX_NOT_CONFIGURED`); no invented cap |

- At the threshold = instant; strictly above = admin approval required.
- Below min / above max = rejected server-side regardless of approval.
- Incoherent config (min > max, threshold > max) refuses everything.
- **Self-approval ban:** above-threshold approval must come from an
  admin (`approverIsAdmin` from the platform-admin check) whose id
  differs from the withdrawal owner id — both server-side facts
  (locked row + verified token), never request-body values. An admin
  cannot approve their own withdrawal.

## Provider skeleton

Implements the `PayoutProviderContract` shapes: `submit` / `lookup` /
`status`, plus `verifyBatch` for the provider 2FA step and
`describePayoutPosture()` (presence booleans only, never secret values).

Gate order in `submit`, all before any socket: contract shape →
payout allowlist (empty today → always refuses) → policy/approval →
credential presence (`NOWPAYMENTS_API_KEY`, `NOWPAYMENTS_PAYOUT_EMAIL`,
`NOWPAYMENTS_PAYOUT_PASSWORD`) → injected destination resolution
(`destinationId` → address, server-side; skeleton reads no DB).

Claimed API (NOWPayments published docs, read 2026-12-24, **unverified
live**): `POST /v1/auth` → JWT (5 min); `POST /v1/payout` with Bearer
JWT + `x-api-key`, body `{withdrawals:[{address,currency,amount}]}`;
`POST /v1/payout/:batchId/verify` with `{verification_code}`;
statuses `NEW/CREATING/WAITING/PROCESSING/FINISHED/REJECTED/
REJECTED_NOT_CHECKED`. `GET /v1/payout/:id` and the tx-hash field name
are third-party-SDK claims, read defensively.

Ambiguity rules: accepted → `SUBMITTED` (never `PAID`); timeout /
transport / 5xx / unreadable 2xx → `UNKNOWN` (may exist, never
auto-resubmit); deterministic 4xx → `FAILED`; `FINISHED` without a tx
hash → `UNKNOWN`; `lookup(operationId)` → `UNKNOWN` (no provider
lookup by our id — recovery uses stored `providerReference` + `status`).

`implemented: false` until live/sandbox verification.

## Wiring TODOs (separate reviewed step, needs Sir's approval)

1. Verify endpoints/fields against sandbox (`NOWPAYMENTS_ENV=sandbox`)
   with real sandbox keys; confirm payout status endpoint + hash field.
2. Decide 2FA operation: who supplies the code (operator per batch;
   do not store a TOTP secret for automation without explicit decision).
3. Wire into withdrawal flow: policy check at request creation,
   approval record above threshold, destination resolver from the
   immutable destination table, providerReference persistence,
   recovery worker via `status()`.
4. Only then: add a network to `SUPPORTED_PAYOUT_NETWORKS`, set the
   three policy env values + credentials, flip `implemented`, and wire
   `resolveProvider()` — each as its own reviewed change.
