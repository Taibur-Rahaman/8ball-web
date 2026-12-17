-- 077: gateway topups (Wave24-C, 2026-12-17).
--
-- One row per topup opened through the PaymentGateway interface
-- (server/providers/gateway/). Today only the DEMO gateway can
-- open one, and only when PAYMENT_GATEWAY=demo AND
-- DEMO_TOPUP_ENABLED=true; the NOWPayments gateway behind the
-- same interface refuses while the real-deposit allowlist
-- (SUPPORTED_DEPOSIT_NETWORKS) is empty. This table therefore
-- holds no real-money deposit and opens no real-money path:
-- provider says which world a row belongs to, and demo rows say
-- DEMO forever, as do their DEMO_TOPUP ledger rows.
--
-- Idempotency is enforced here, not in memory:
--   unique (provider, idempotency_key)  retried create = same row
--   unique (provider, external_id)      one provider payment = one row
-- and credited_at is stamped in the same transaction as the
-- wallet credit, whose ledger row carries the same
-- (provider, external_id) under migration 007's partial unique
-- index. A redelivered webhook cannot credit twice.
--
-- Idempotent DDL throughout (IF NOT EXISTS), no INSERTs.

CREATE TABLE IF NOT EXISTS gateway_topups (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    user_id UUID NOT NULL
        CONSTRAINT gateway_topups_user_fk
        REFERENCES users (id) ON DELETE CASCADE,

    -- 'DEMO' or 'NOWPAYMENTS'. VARCHAR(30) to match
    -- wallet_transactions.provider, which carries the same value.
    provider VARCHAR(30) NOT NULL
        CONSTRAINT gateway_topups_provider_check
        CHECK (provider IN ('DEMO', 'NOWPAYMENTS')),

    -- The provider's id for this payment (demo_<uuid> today,
    -- NOWPayments payment_id later).
    external_id VARCHAR(255) NOT NULL,

    -- Client-supplied, scoped per provider by the unique index.
    idempotency_key VARCHAR(128) NOT NULL,

    -- Integer USDT units (1 USDT = 1,000,000), as everywhere.
    amount_units BIGINT NOT NULL
        CONSTRAINT gateway_topups_amount_check
        CHECK (amount_units > 0),

    currency VARCHAR(10) NOT NULL DEFAULT 'USDT'
        CONSTRAINT gateway_topups_currency_check
        CHECK (currency = 'USDT'),

    -- NOWPayments status vocabulary; only 'finished' credits.
    status VARCHAR(30) NOT NULL DEFAULT 'waiting'
        CONSTRAINT gateway_topups_status_check
        CHECK (status IN (
            'waiting', 'confirming', 'confirmed', 'sending',
            'partially_paid', 'finished', 'failed',
            'refunded', 'expired'
        )),

    -- Stamped in the credit transaction; NULL = never credited.
    credited_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT gateway_topups_credited_is_finished
        CHECK (credited_at IS NULL OR status = 'finished')

);

CREATE UNIQUE INDEX IF NOT EXISTS
    idx_gateway_topups_idempotency
    ON gateway_topups (provider, idempotency_key);

CREATE UNIQUE INDEX IF NOT EXISTS
    idx_gateway_topups_external_identity
    ON gateway_topups (provider, external_id);

CREATE INDEX IF NOT EXISTS idx_gateway_topups_user
    ON gateway_topups (user_id, created_at);
