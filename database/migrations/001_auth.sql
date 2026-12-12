-- ============================================================
-- 001_auth.sql
-- Phase 4 - Authentication
-- ============================================================
--
-- Depends on 000_baseline_users.sql having created `users`.
--
-- The users-table work that used to live here (dropping coins/
-- gems, adding status/last_login_at, the lower() unique indexes)
-- has moved into 000, which now creates the table in its final
-- shape. The DROP COLUMN statements are kept as no-ops so this
-- migration is still correct against an older database that had
-- a users table with coins/gems on it.
--
-- Run with:
--   npm run migrate
-- ============================================================


BEGIN;


CREATE EXTENSION IF NOT EXISTS pgcrypto;


-- ------------------------------------------------------------
-- users: remove virtual currencies
-- ------------------------------------------------------------
-- GDD section 24: USDT is the only currency. No-ops on a
-- database created by 000, which never adds these.

ALTER TABLE users
    DROP COLUMN IF EXISTS coins;

ALTER TABLE users
    DROP COLUMN IF EXISTS gems;


-- ------------------------------------------------------------
-- refresh_tokens
-- ------------------------------------------------------------
-- One row per issued refresh token.
--
-- token_hash stores a SHA-256 of the token, never the token
-- itself: a database leak should not hand out working sessions.
--
-- rotated_to supports reuse detection. On refresh the old row is
-- marked rotated and points at its replacement. If a token that
-- has already been rotated is presented again, that means it was
-- captured and replayed, so the whole chain gets revoked.
--
-- TIMESTAMPTZ throughout, matching the existing tables.

CREATE TABLE IF NOT EXISTS refresh_tokens (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        REFERENCES users (id) ON DELETE CASCADE,

    token_hash TEXT NOT NULL UNIQUE,

    issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    expires_at TIMESTAMPTZ NOT NULL,

    revoked_at TIMESTAMPTZ,

    rotated_to UUID
        REFERENCES refresh_tokens (id) ON DELETE SET NULL,

    user_agent TEXT,

    ip_address TEXT

);


CREATE INDEX IF NOT EXISTS refresh_tokens_user_id_idx
    ON refresh_tokens (user_id);

CREATE INDEX IF NOT EXISTS refresh_tokens_expires_at_idx
    ON refresh_tokens (expires_at);


COMMIT;
