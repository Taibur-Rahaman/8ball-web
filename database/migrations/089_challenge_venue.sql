-- 089: the table a challenge is played at (2 Jan 2027).
--
-- The owner asked for venue selection in Challenge and Practice.
-- Practice is played on the player's own device and needs nothing
-- here. A challenge has two players, so the server has to remember
-- which of the sixteen venues was picked and tell both.
--
--   challenges.venue_id   what the thrower picked. NULL = nothing
--                         was picked (every older row, and apps that
--                         don't send it): shown at the table the
--                         entry buys, src/challenges/ChallengeVenue.js.
--   matches.venue_id      the same, on the table itself, so the match
--                         start, a reconnect and a watcher read it
--                         from the row they already load. NULL for
--                         every other kind of match: a 1v1 table
--                         follows its entry fee, as before.
--
-- A look and nothing else: no fee, escrow, settlement or rating
-- reads either column. Which ids exist, and that a challenge for
-- USDT is played at the venue that costs that much, are service
-- rules (ChallengeService.create). The CHECKs only refuse what can't
-- be a venue id at all.
--
-- Idempotent: re-running is a no-op.

ALTER TABLE challenges
    ADD COLUMN IF NOT EXISTS venue_id TEXT;

ALTER TABLE challenges
    DROP CONSTRAINT IF EXISTS challenges_venue_id_check;

ALTER TABLE challenges
    ADD CONSTRAINT challenges_venue_id_check
        CHECK (venue_id IS NULL OR venue_id ~ '^[a-z]+(-[a-z]+)*$');

ALTER TABLE matches
    ADD COLUMN IF NOT EXISTS venue_id TEXT;

ALTER TABLE matches
    DROP CONSTRAINT IF EXISTS matches_venue_id_check;

ALTER TABLE matches
    ADD CONSTRAINT matches_venue_id_check
        CHECK (venue_id IS NULL OR venue_id ~ '^[a-z]+(-[a-z]+)*$');
