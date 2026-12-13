-- 051: Global Chat (Phase 1, 2026-12-12).
--
-- Numbered 051, not 049: two other features landed as 049
-- the same day (challenges, rewards), and the loader tracks
-- migrations by filename, so a shared number would work but
-- would leave three files claiming to be "the" 049.
--
-- One channel only in v1 ("global"). Text only: the service
-- enforces the 200-character limit, the no-links rule and the
-- no-wallet-address / no-USDT-offer rule before a row is ever
-- written, so the table holds nothing those rules would refuse.
--
-- Retention is 24 hours, enforced by the service (it deletes
-- older rows whenever it lists or posts). The index keeps the
-- "last 50" read a single range scan.
--
-- chat_mutes persists mutes across restarts: the rate limiter
-- lives in process memory, but a mute a player earned must not
-- evaporate because the server restarted. mute_count is what
-- makes the next mute longer.
--
-- Nothing here touches a wallet, an escrow, a match or the
-- ledger. A chat row carries a username for display only; the
-- public message shape the service returns never includes a
-- user id.

CREATE TABLE IF NOT EXISTS chat_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    channel TEXT NOT NULL DEFAULT 'global',
    user_id UUID REFERENCES users (id) ON DELETE CASCADE,
    username TEXT,
    body TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'message',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chat_messages_channel_check
        CHECK (channel = 'global'),
    CONSTRAINT chat_messages_kind_check
        CHECK (kind IN ('message', 'system', 'challenge')),
    CONSTRAINT chat_messages_body_check
        CHECK (char_length(body) BETWEEN 1 AND 200)
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_global_recent
    ON chat_messages (channel, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS chat_mutes (
    user_id UUID PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    muted_until TIMESTAMPTZ NOT NULL,
    mute_count INTEGER NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
