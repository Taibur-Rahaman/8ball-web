-- 081: NOWPayments money rails wiring (Step 406, 2026-12-25).
--
-- Two gaps closed, both about remembering what the provider
-- told us so reconciliation never has to guess:
--
-- 1. withdrawals.provider_reference / provider_batch_id.
--    Migration 012 stored provider + provider_tx_id, but the
--    tx id is only written at PAID (settlement evidence). A
--    SUBMITTED payout therefore had NO stored provider
--    identity: the recovery worker could only ask
--    lookup(withdrawals.id), which NOWPayments cannot answer
--    (no lookup by our id), so every submitted payout would
--    have marched to REVIEW_REQUIRED as UNKNOWN.
--    provider_reference is the provider's withdrawal id from
--    the accepted payout; provider_batch_id is the batch the
--    2FA verify call addresses. Neither is a secret, an
--    address or a credential. provider_tx_id keeps its 012
--    meaning: the on-chain hash, written only at PAID.
--
-- 2. gateway_topups pay instructions. createTopup now opens
--    the canonical deposit intent (DepositRailService) and
--    records the provider payment on the gateway row so a
--    retried create with the same idempotency key returns
--    the SAME pay address instead of opening a second
--    payment. network / pay_address / pay_amount are the
--    provider's instructions to the player (public data);
--    deposit_intent_id links the receipt row to the intent
--    the IPN will credit. The gateway row itself still never
--    credits real money (REAL_MONEY_CREDIT_DISABLED stands);
--    credit remains the canonical intent/IPN path.
--
-- Idempotent DDL throughout (IF NOT EXISTS), no INSERTs.
-- Money stays OFF: this migration opens no rail.

ALTER TABLE withdrawals
    ADD COLUMN IF NOT EXISTS provider_reference VARCHAR(255);

ALTER TABLE withdrawals
    ADD COLUMN IF NOT EXISTS provider_batch_id VARCHAR(255);

-- One provider withdrawal identity = one platform withdrawal.
-- Partial, like 012's provider_tx index: NULLs (every row that
-- was never submitted) must not collide.
CREATE UNIQUE INDEX IF NOT EXISTS idx_withdrawals_provider_reference
    ON withdrawals (provider, provider_reference)
    WHERE provider_reference IS NOT NULL;

ALTER TABLE gateway_topups
    ADD COLUMN IF NOT EXISTS network VARCHAR(30);

ALTER TABLE gateway_topups
    ADD COLUMN IF NOT EXISTS pay_address VARCHAR(255);

ALTER TABLE gateway_topups
    ADD COLUMN IF NOT EXISTS pay_amount VARCHAR(64);

ALTER TABLE gateway_topups
    ADD COLUMN IF NOT EXISTS deposit_intent_id UUID
        REFERENCES deposit_intents (id) ON DELETE SET NULL;
