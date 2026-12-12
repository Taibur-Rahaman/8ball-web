-- 041: account recovery - password reset links and email
-- verification codes.
--
-- Two kinds of one-time secret, each stored ONLY as a hash. The
-- raw value exists in exactly two places: the email sent to the
-- account's address, and the request that comes back with it.
--
--   password_reset_tokens     a 256-bit random token, mailed as a
--                             link. Valid 30 minutes, one use.
--                             Issuing a new one retires the old;
--                             a successful reset retires all.
--
--   email_verification_codes  a 6-digit code mailed to the
--                             account's current address. Valid 10
--                             minutes, at most 5 guesses, one use.
--                             The hash is an HMAC keyed with a
--                             server secret, so a copy of this
--                             table alone cannot be brute-forced.
--
-- users gains two timestamps:
--
--   email_verified_at    when the CURRENT address was confirmed.
--                        Changing the address clears it.
--   password_changed_at  the last password reset. Withdrawals wait
--                        24 hours after it (WITHDRAWAL_HOLD_MS in
--                        AccountRecoveryService), so someone who
--                        takes over an inbox cannot reset and
--                        withdraw in one sitting.
--
-- Nothing here touches a wallet, an escrow or the ledger.

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        CONSTRAINT password_reset_tokens_user_fk
        REFERENCES users (id),

    -- SHA-256 of the raw token, hex.
    token_hash TEXT NOT NULL
        CONSTRAINT password_reset_tokens_hash_key UNIQUE
        CONSTRAINT password_reset_tokens_hash_check
        CHECK (token_hash ~ '^[0-9a-f]{64}$'),

    expires_at TIMESTAMPTZ NOT NULL,

    -- Set when the token is spent OR retired by a newer one.
    used_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user
    ON password_reset_tokens (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS email_verification_codes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        CONSTRAINT email_verification_codes_user_fk
        REFERENCES users (id),

    -- The address the code was sent to. A code only confirms the
    -- address it went to: if the account's email has changed
    -- since, the code is dead.
    email VARCHAR(100) NOT NULL,

    -- HMAC-SHA256 of user id, address and code, hex.
    code_hash TEXT NOT NULL
        CONSTRAINT email_verification_codes_hash_check
        CHECK (code_hash ~ '^[0-9a-f]{64}$'),

    expires_at TIMESTAMPTZ NOT NULL,

    attempts INTEGER NOT NULL DEFAULT 0
        CONSTRAINT email_verification_codes_attempts_check
        CHECK (attempts >= 0),

    -- Set when the code is accepted OR retired by a newer one.
    used_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_email_verification_codes_user
    ON email_verification_codes (user_id, created_at DESC);

COMMENT ON TABLE password_reset_tokens IS
    'Password reset links: SHA-256 of the token only. 30 minutes, one use.';

COMMENT ON TABLE email_verification_codes IS
    'Email verification codes: HMAC of the code only. 10 minutes, 5 guesses, one use.';
