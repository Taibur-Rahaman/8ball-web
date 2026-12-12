-- 037: the platform's 10% share of every settled pot.
--
-- Fees are NOT a user's wallet rows. They leave the player ledger
-- and land here, one row per settlement, so the sum of player
-- balances + platform_fees + escrows still equals every deposit.
CREATE TABLE IF NOT EXISTS platform_fees (
    id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
    source_kind VARCHAR(20) NOT NULL
        CONSTRAINT platform_fees_kind_check
        CHECK (source_kind IN ('MATCH', 'TOURNAMENT')),
    source_id UUID NOT NULL,
    gross_units BIGINT NOT NULL CHECK (gross_units >= 0),
    fee_units BIGINT NOT NULL CHECK (fee_units >= 0),
    fee_bps INTEGER NOT NULL CHECK (fee_bps >= 0 AND fee_bps <= 10000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_platform_fees_source
    ON platform_fees (source_kind, source_id);

COMMENT ON TABLE platform_fees IS
    'Platform share taken at settlement (10% of the pot). One row per match or tournament.';
