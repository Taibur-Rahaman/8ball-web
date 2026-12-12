-- 036: bind a deposit intent to the provider payment that was
-- opened for it (NOWPayments rail). Until this migration an intent
-- was only a reference; the player had no address to pay.
ALTER TABLE deposit_intents
    ADD COLUMN IF NOT EXISTS provider VARCHAR(32),
    ADD COLUMN IF NOT EXISTS provider_payment_id TEXT,
    ADD COLUMN IF NOT EXISTS network VARCHAR(32),
    ADD COLUMN IF NOT EXISTS pay_currency VARCHAR(32),
    ADD COLUMN IF NOT EXISTS pay_address TEXT,
    ADD COLUMN IF NOT EXISTS pay_amount TEXT,
    ADD COLUMN IF NOT EXISTS provider_opened_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_deposit_intents_provider_payment
    ON deposit_intents (provider, provider_payment_id)
    WHERE provider_payment_id IS NOT NULL;

COMMENT ON COLUMN deposit_intents.pay_address IS
    'Provider deposit address shown to the player. Never trusted as proof of payment; credit comes only from a verified provider event.';
