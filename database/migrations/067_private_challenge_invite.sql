-- 067: true private friend challenge (Wave 6, 2026-12-15).
--
-- Until now a friend's CHALLENGE button opened the open DUEL
-- board, honestly labelled first-to-join. This migration adds
-- the one column a targeted challenge needs:
--
--   challenges.invited_user_id  NULL = open board challenge
--                               (every existing row, and every
--                               challenge thrown without an
--                               invitee). Set = private: only
--                               that user may take seat 2, the
--                               challenge is hidden from every
--                               other player's board and detail
--                               read, and no Global Chat card is
--                               posted for it.
--
-- Private is DUEL (paid, escrow exactly as an open duel) or
-- PRACTICE (free) only - a private bracket or King table is
-- refused in ChallengeService.create, and the CHECK below
-- makes the database refuse it too. The invitee is never the
-- creator. Whether the pair are accepted friends, whether the
-- invitee may enter a paid table (partner account, tier lock,
-- level tiers) and whether another private challenge between
-- the pair is already open are service rules, checked in the
-- create transaction before any escrow moves and re-checked
-- at join; they are not column shapes, so they are not here.
--
-- Expiry, cancel, decline, no-show and settlement reuse the
-- existing challenge paths unchanged: an unanswered invite
-- expires in the same 10 minutes and refunds the creator's
-- escrow through the same sweep.
--
-- notifications.kind gains CHALLENGE_INVITED (the invitee's
-- inbox entry), following 054's pattern: the CHECK is widened,
-- nothing else about the table changes. The dedupe key is
-- challenge:<id>:invited:<inviteeId>.
--
-- 066 is reserved for the broadcast-delay CHECK widening
-- (Wave 5); this file is 067 so the two can land in either
-- order. Idempotent: re-running is a no-op.

ALTER TABLE challenges
    ADD COLUMN IF NOT EXISTS invited_user_id UUID;

ALTER TABLE challenges
    DROP CONSTRAINT IF EXISTS challenges_invited_fk;

ALTER TABLE challenges
    ADD CONSTRAINT challenges_invited_fk
        FOREIGN KEY (invited_user_id) REFERENCES users (id);

ALTER TABLE challenges
    DROP CONSTRAINT IF EXISTS challenges_invited_shape_check;

ALTER TABLE challenges
    ADD CONSTRAINT challenges_invited_shape_check CHECK (
        invited_user_id IS NULL
        OR (
            category IN ('DUEL', 'PRACTICE')
            AND size = 2
            AND invited_user_id <> creator_id
        )
    );

-- The invitee's inbox read (MY CHALLENGES) and the
-- one-open-private-per-pair check both look up by invitee.
CREATE INDEX IF NOT EXISTS idx_challenges_invited_open
    ON challenges (invited_user_id, created_at DESC)
    WHERE invited_user_id IS NOT NULL AND status = 'OPEN';

ALTER TABLE notifications
    DROP CONSTRAINT IF EXISTS notifications_kind_check;

ALTER TABLE notifications
    ADD CONSTRAINT notifications_kind_check
        CHECK (kind IN ('CHALLENGE_JOINED', 'CHALLENGE_STARTING',
            'CHALLENGE_INVITED', 'YOUR_TURN'));
