-- Step500 legal: terms acceptance record + KYC status (no documents stored).
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_version TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS kyc_status TEXT NOT NULL DEFAULT 'not_started';
ALTER TABLE users ADD COLUMN IF NOT EXISTS kyc_verified_at TIMESTAMPTZ;
DO $$ BEGIN
  ALTER TABLE users ADD CONSTRAINT users_kyc_status_check CHECK (kyc_status IN ('not_started','pending','verified','rejected','expired'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
