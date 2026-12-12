-- ============================================================
-- 000_baseline_users.sql
-- ============================================================
--
-- Creates the `users` table.
--
-- Context: pool_platform was built up ad hoc during the match/
-- wallet testing and never got a users table - matches,
-- match_players, wallets, escrows and wallet_transactions all
-- exist and hold data, but every user_id in them points at a
-- row that was never created. There are no foreign keys, so
-- nothing ever complained.
--
-- Runs before 001_auth.sql (the runner sorts by filename).
--
-- Conventions matched to the live schema:
--   - UUID primary keys with gen_random_uuid()
--   - TIMESTAMPTZ, not TIMESTAMP
--   - No coins/gems columns; USDT only, per GDD section 24
-- ============================================================


BEGIN;


CREATE EXTENSION IF NOT EXISTS pgcrypto;


CREATE TABLE IF NOT EXISTS users (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    username VARCHAR(30) NOT NULL,

    email VARCHAR(100) NOT NULL,

    password_hash TEXT NOT NULL,

    avatar TEXT,

    level INTEGER NOT NULL DEFAULT 1,

    exp INTEGER NOT NULL DEFAULT 0,

    rating INTEGER NOT NULL DEFAULT 1000,

    country VARCHAR(50),

    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',

    last_login_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()

);


-- Case-insensitive uniqueness. Without this "Player" and
-- "player" are two accounts, and the login lookup (which
-- lower()s both sides) would be ambiguous.

CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_key
    ON users (LOWER(email));

CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_key
    ON users (LOWER(username));


-- NOTE: foreign keys from wallets / match_players / escrows /
-- wallet_transactions back to users are deliberately NOT added
-- here. Those tables already contain rows referencing user ids
-- that have no users row (the 550e8400-... test player among
-- them), so adding the constraints now would fail. Clear the
-- orphaned test data first, then add them in a later migration.


COMMIT;
