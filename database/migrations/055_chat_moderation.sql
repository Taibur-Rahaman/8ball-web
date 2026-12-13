-- 055: chat reporting / blocking / admin mute (plan P5, 2026-12-13).
--
-- The last moderation piece of Global Chat (professional-features
-- plan §5 P5: "reporting/blocking polish"). Phase 1 (051) had
-- rate limits, mutes and content rules; this adds the three
-- player-facing controls that were only a comment there
-- ("mute / report / block exist alongside it").
--
--   REPORT  a signed-in player reports one chat message.
--           One report per reporter per message (unique
--           reporter + message). A message is AUTO-HIDDEN after
--           N = 3 distinct reporters (PM default, 2026-12-13:
--           the plan says "auto-hide reported messages after N
--           reports" without fixing N; 3 is the smallest count
--           that is not one angry player and not a committee).
--           Hidden is a timestamp on the message row, not a
--           delete: the row stays for staff review, and the
--           recent read simply excludes hidden rows.
--   BLOCK   a signed-in player blocks / unblocks another
--           player and lists their blocks. A blocked author's
--           messages are hidden from the blocker only, filtered
--           server-side per viewer (listRecent takes the viewer;
--           the socket announce filters per socket) - see
--           ChatService.js for why no user id ever reaches a
--           public shape. Usernames are unique case-insensitively
--           (users_username_lower_key, 000), so block / unblock
--           take a username, never an id.
--   MUTE    an admin mute reuses the chat_mutes table from 051:
--           the same row a rate-limit violation writes, so the
--           post path - REST and socket both call
--           ChatService.postMessage, which checks getMute -
--           enforces an admin mute with no second code path.
--           The mute_count climbs by one, so a repeat offender's
--           next rate-limit mute is longer too. Unmute expires
--           the row in place (muted_until = now) and keeps the
--           count, so the history is not erased.
--
-- Nothing here touches a wallet, an escrow, a match or the
-- ledger. A report carries a message id and a reporter id;
-- a block carries two player ids; neither ever leaves the
-- server in a public shape (the block list returns usernames
-- only, the report response returns a count and a flag).
--
-- Idempotent: every statement is IF NOT EXISTS, so a re-run is
-- a no-op.

-- Auto-hide marker on the message itself. NULL means visible.
ALTER TABLE chat_messages
    ADD COLUMN IF NOT EXISTS hidden_at TIMESTAMPTZ;

-- The visible-recent read: the existing index still serves the
-- unfiltered range scan; this partial index serves the read
-- every viewer actually runs (hidden rows excluded).
CREATE INDEX IF NOT EXISTS idx_chat_messages_visible_recent
    ON chat_messages (channel, created_at DESC, id DESC)
    WHERE hidden_at IS NULL;

CREATE TABLE IF NOT EXISTS chat_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id UUID NOT NULL REFERENCES chat_messages (id)
        ON DELETE CASCADE,
    reporter_id UUID NOT NULL REFERENCES users (id)
        ON DELETE CASCADE,
    reason TEXT
        CONSTRAINT chat_reports_reason_check
        CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 200),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chat_reports_one_per_reporter
        UNIQUE (message_id, reporter_id)
);

CREATE INDEX IF NOT EXISTS idx_chat_reports_message
    ON chat_reports (message_id, created_at DESC);

CREATE TABLE IF NOT EXISTS chat_blocks (
    blocker_id UUID NOT NULL REFERENCES users (id)
        ON DELETE CASCADE,
    blocked_id UUID NOT NULL REFERENCES users (id)
        ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chat_blocks_pk PRIMARY KEY (blocker_id, blocked_id),
    CONSTRAINT chat_blocks_not_self_check
        CHECK (blocker_id <> blocked_id)
);

CREATE INDEX IF NOT EXISTS idx_chat_blocks_blocker
    ON chat_blocks (blocker_id, created_at DESC);
