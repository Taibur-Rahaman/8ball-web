-- 054: in-app notifications (plan P5, 2026-12-13).
--
-- One table, written by NotificationService only. In-app only:
-- no push provider, no FCM / APNs / service worker anywhere in
-- this migration or the service - those are separate follow-up
-- items, not this one.
--
-- Exactly three kinds, the three events the plan names:
--   CHALLENGE_JOINED   a player joined a challenge you threw
--   CHALLENGE_STARTING slots filled / the challenge started
--   YOUR_TURN          it became your turn in a match
--
-- A row carries ids and short server-written text only: the
-- kind, a title and a body, and the challenge / match it is
-- about. It never carries a hidden skill point, a wallet
-- balance, a fee, a payout or any secret - the service's public
-- shape is the same columns, and the route returns them as-is.
--
-- Exactly once per event: dedupe_key names the event
-- (challenge:<id>:joined:<joiner> / challenge:<id>:starting /
-- match:<id>:turn:<turnNo>), and the partial unique index makes
-- a second insert for the same event a no-op instead of a second
-- notification. The key is nullable - an event without a
-- natural key (none exists today) still inserts - and the index
-- only covers rows that carry one.
--
-- Reads are newest-first per user, capped by the service (50).
-- The unread index is partial on read_at IS NULL so the badge
-- count is a small range scan, not a table scan.
--
-- Idempotent: every statement is IF NOT EXISTS, so a re-run is
-- a no-op.

CREATE TABLE IF NOT EXISTS notifications (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    user_id UUID NOT NULL
        CONSTRAINT notifications_user_fk
        REFERENCES users (id) ON DELETE CASCADE,

    kind TEXT NOT NULL
        CONSTRAINT notifications_kind_check
        CHECK (kind IN ('CHALLENGE_JOINED', 'CHALLENGE_STARTING',
            'YOUR_TURN')),

    -- Server-written, short, display text. The title names the
    -- event ("Your turn", "Challenge starting"); the body names
    -- the other party or the table, never a figure. Both are
    -- built by NotificationService.textFor(), never by a client.
    title TEXT NOT NULL
        CONSTRAINT notifications_title_check
        CHECK (char_length(title) BETWEEN 1 AND 120),

    body TEXT NOT NULL
        CONSTRAINT notifications_body_check
        CHECK (char_length(body) BETWEEN 1 AND 280),

    -- The challenge / match the notification is about, for the
    -- client to open. Either, neither, never both - a row is
    -- about one thing. No FK cascade on delete: a finished
    -- challenge or match must not erase the notification that
    -- announced it; the ids go NULL instead.
    challenge_id UUID
        CONSTRAINT notifications_challenge_fk
        REFERENCES challenges (id) ON DELETE SET NULL,

    match_id UUID
        CONSTRAINT notifications_match_fk
        REFERENCES matches (id) ON DELETE SET NULL,

    -- Exactly-once key for the event that created the row; see
    -- the header. NULL when the event has no natural key.
    dedupe_key TEXT,

    read_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT notifications_one_subject_check
        CHECK (challenge_id IS NULL OR match_id IS NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS
    idx_notifications_dedupe
    ON notifications (user_id, dedupe_key)
    WHERE dedupe_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_user_recent
    ON notifications (user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
    ON notifications (user_id, created_at DESC)
    WHERE read_at IS NULL;
