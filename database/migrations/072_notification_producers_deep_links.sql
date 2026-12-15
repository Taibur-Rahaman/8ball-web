-- 072: notification producers + deep links (Wave 13,
-- 2026-12-15).
--
-- Until now notifications were produced only by challenge
-- events and the turn hook (054 + 067), carried no deep-link
-- target, and the lobby showed no unread badge. This
-- migration widens the kind CHECK for the five events that
-- already exist elsewhere in the code and adds the target
-- columns the client navigates by:
--
--   FRIEND_REQUEST       FriendshipService.request insert
--   FRIEND_ACCEPTED      FriendshipService accept transition
--   CLUB_CHALLENGE       a club challenge thrown at your club
--                        (no club INVITE exists in the code -
--                        joining is self-serve - so no kind
--                        is invented for it)
--   SEASON_REWARD        SeasonRolloverJob paid a finisher
--   AFFILIATE_FIRST_MATCH
--                        a referred player's first_match
--                        affiliate event (tracking only; the
--                        notification promises no benefit)
--
--   target_view  the lobby navigation id the row opens:
--                challenges / friends / clubs / seasons /
--                affiliate / lobby. Fixed per kind by
--                NotificationService.deepLinkFor(), never
--                client-supplied; the CHECK is the second
--                lock.
--   target_id    the subject inside that view (challenge,
--                friend, club challenge, season id, match).
--                TEXT, not a UUID FK: a season id is
--                "2026-12", and a finished subject must not
--                erase the notification that announced it
--                (054's rule for challenge_id/match_id).
--
-- Existing rows are backfilled from the kind and subject ids
-- they already carry, so every row in the list deep-links,
-- not only rows written after this migration. The service
-- also derives the link for a NULL target, so the backfill
-- is belt and braces, not load-bearing.
--
-- No figure, balance, fee or secret column is added: a row
-- still carries ids and short server-written text only.
-- Idempotent: re-running is a no-op.

ALTER TABLE notifications
    DROP CONSTRAINT IF EXISTS notifications_kind_check;

ALTER TABLE notifications
    ADD CONSTRAINT notifications_kind_check
        CHECK (kind IN ('CHALLENGE_JOINED', 'CHALLENGE_STARTING',
            'CHALLENGE_INVITED', 'YOUR_TURN',
            'FRIEND_REQUEST', 'FRIEND_ACCEPTED',
            'CLUB_CHALLENGE', 'SEASON_REWARD',
            'AFFILIATE_FIRST_MATCH'));

ALTER TABLE notifications
    ADD COLUMN IF NOT EXISTS target_view TEXT;

ALTER TABLE notifications
    ADD COLUMN IF NOT EXISTS target_id TEXT;

ALTER TABLE notifications
    DROP CONSTRAINT IF EXISTS notifications_target_view_check;

ALTER TABLE notifications
    ADD CONSTRAINT notifications_target_view_check
        CHECK (target_view IS NULL OR target_view IN (
            'challenges', 'friends', 'clubs', 'seasons',
            'affiliate', 'lobby'));

ALTER TABLE notifications
    DROP CONSTRAINT IF EXISTS notifications_target_id_check;

ALTER TABLE notifications
    ADD CONSTRAINT notifications_target_id_check
        CHECK (target_id IS NULL
            OR char_length(target_id) BETWEEN 1 AND 64);

-- Backfill the rows 054/067 wrote: challenge kinds open the
-- challenges board at that challenge; YOUR_TURN opens the
-- lobby (the held-match card) at that match.
UPDATE notifications
   SET target_view = 'challenges',
       target_id = challenge_id::text
 WHERE target_view IS NULL
   AND kind IN ('CHALLENGE_JOINED', 'CHALLENGE_STARTING',
       'CHALLENGE_INVITED');

UPDATE notifications
   SET target_view = 'lobby',
       target_id = match_id::text
 WHERE target_view IS NULL
   AND kind = 'YOUR_TURN';
