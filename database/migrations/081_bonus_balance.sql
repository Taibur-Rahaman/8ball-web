-- Step411: separate BONUS balance (never withdrawable) from CASH.
-- Step414: escrow split integrity (cash+bonus = amount) so the
-- settlement wiring can trust the recorded parts.
BEGIN;
ALTER TABLE wallets ADD COLUMN IF NOT EXISTS bonus_balance BIGINT NOT NULL DEFAULT 0
  CONSTRAINT bonus_balance_check CHECK (bonus_balance >= 0);
ALTER TABLE wallets ADD COLUMN IF NOT EXISTS bonus_locked_balance BIGINT NOT NULL DEFAULT 0
  CONSTRAINT bonus_locked_balance_check CHECK (bonus_locked_balance >= 0);
ALTER TABLE wallet_transactions ADD COLUMN IF NOT EXISTS account_type VARCHAR(10) NOT NULL DEFAULT 'CASH'
  CONSTRAINT wallet_tx_account_check CHECK (account_type IN ('CASH','BONUS'));
ALTER TABLE escrows ADD COLUMN IF NOT EXISTS cash_amount BIGINT;
ALTER TABLE escrows ADD COLUMN IF NOT EXISTS bonus_amount BIGINT NOT NULL DEFAULT 0
  CONSTRAINT escrow_bonus_amount_check CHECK (bonus_amount >= 0);
-- Backfill: every pre-081 escrow was locked from cash alone.
UPDATE escrows SET cash_amount = amount - bonus_amount WHERE cash_amount IS NULL;
DO $$ BEGIN
  ALTER TABLE escrows ADD CONSTRAINT escrow_cash_amount_check
    CHECK (cash_amount IS NULL OR cash_amount >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE escrows ADD CONSTRAINT escrow_parts_sum_check
    CHECK (cash_amount IS NULL OR cash_amount + bonus_amount = amount);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE TABLE IF NOT EXISTS bonus_grants (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL,
  amount BIGINT NOT NULL CHECK (amount > 0),
  remaining BIGINT NOT NULL CHECK (remaining >= 0),
  wagering_required BIGINT NOT NULL DEFAULT 0 CHECK (wagering_required >= 0),
  wagered BIGINT NOT NULL DEFAULT 0 CHECK (wagered >= 0),
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE','EXPIRED','REVOKED','CONSUMED')),
  granted_by UUID, reason TEXT,
  idempotency_key VARCHAR(128) UNIQUE,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT bonus_grants_remaining_le_amount CHECK (remaining <= amount)
);
DO $$ BEGIN
  ALTER TABLE bonus_grants ADD CONSTRAINT bonus_grants_remaining_le_amount
    CHECK (remaining <= amount);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS idx_bonus_grants_user_status ON bonus_grants (user_id, status);
CREATE INDEX IF NOT EXISTS idx_bonus_grants_expiry ON bonus_grants (expires_at) WHERE status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS idx_wallet_tx_user_account ON wallet_transactions (user_id, account_type);
COMMIT;
