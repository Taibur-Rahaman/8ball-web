-- 078: friend private direct messages (2026-12-17).
--
-- The Friends tab of the chat drawer said "Private messages
-- are not available yet" because there was no DM backend.
-- This is that backend's storage, and nothing else:
--
--   friend_dm_messages  one row per private message between
--                       two players. A conversation is not a
--                       table: it is the pair (sender,
--                       recipient) read in either direction,
--                       exactly as friendships (042) models a
--                       pair. read_at is the recipient's read
--                       marker (NULL = unread); the sender's
--                       own rows are never "unread" to them.
--   friend_dm_reports   one report per reporter per message,
--                       the chat_reports (055) shape. There is
--                       deliberately NO auto-hide here: in a
--                       two-person thread only the recipient
--                       can report, so the 3-distinct-reporter
--                       threshold of Global Chat can never be
--                       reached, and hiding the row would
--                       destroy the evidence staff review.
--                       The recipient's live remedy is block
--                       (chat_blocks, 055), which the send
--                       path honours in either direction.
--
-- Who may message whom is NOT stored here: DirectMessageService
-- checks friendships.status = 'ACCEPTED' (042), chat_blocks
-- (055) and chat_mutes (051) on every send, so unfriending,
-- blocking or an admin mute takes effect on the next message
-- with no second copy of that state to drift.
--
-- Body limit matches Global Chat (200, ChatService
-- validateBody: no links, no wallet addresses, no payment
-- offers, profanity floor) - one content rule for player
-- speech in this game, public or private.
--
-- Nothing here touches a wallet, an escrow, a match or the
-- ledger. Public shapes carry usernames only, never user ids
-- (see DirectMessageService).
--
-- Idempotent: every statement is IF NOT EXISTS, so a re-run is
-- a no-op.

CREATE TABLE IF NOT EXISTS friend_dm_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sender_id UUID NOT NULL REFERENCES users (id)
        ON DELETE CASCADE,
    recipient_id UUID NOT NULL REFERENCES users (id)
        ON DELETE CASCADE,
    body TEXT NOT NULL
        CONSTRAINT friend_dm_messages_body_check
        CHECK (char_length(body) BETWEEN 1 AND 200),
    read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT friend_dm_messages_not_self_check
        CHECK (sender_id <> recipient_id)
);

-- Thread read: the pair in either direction, newest first
-- (the service reverses the capped page to oldest-first).
CREATE INDEX IF NOT EXISTS idx_friend_dm_pair_recent
    ON friend_dm_messages (
        LEAST(sender_id, recipient_id),
        GREATEST(sender_id, recipient_id),
        created_at DESC, id DESC
    );

-- Conversation list + unread badge for one recipient.
CREATE INDEX IF NOT EXISTS idx_friend_dm_recipient_unread
    ON friend_dm_messages (recipient_id, created_at DESC)
    WHERE read_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_friend_dm_sender_recent
    ON friend_dm_messages (sender_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS friend_dm_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id UUID NOT NULL
        REFERENCES friend_dm_messages (id) ON DELETE CASCADE,
    reporter_id UUID NOT NULL REFERENCES users (id)
        ON DELETE CASCADE,
    reason TEXT
        CONSTRAINT friend_dm_reports_reason_check
        CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 200),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT friend_dm_reports_one_per_reporter
        UNIQUE (message_id, reporter_id)
);

CREATE INDEX IF NOT EXISTS idx_friend_dm_reports_message
    ON friend_dm_reports (message_id, created_at DESC);
