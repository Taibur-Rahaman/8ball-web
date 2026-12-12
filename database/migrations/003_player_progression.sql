-- ============================================================
-- 003 - PLAYER PROGRESSION
-- ============================================================
--
-- Competitive statistics for the profile, ranking and
-- leaderboard.
--
-- ---- WHAT THIS DOES NOT TOUCH ----
-- No money table is altered. wallets, wallet_transactions and
-- escrows are untouched; balance stays owned by the wallet
-- system and is never duplicated onto a profile. matches and
-- match_players keep every existing column and constraint - the
-- two added below are additive and nullable.
--
-- ---- REPEATABLE ----
-- ADD COLUMN IF NOT EXISTS throughout, in line with the
-- IF NOT EXISTS style of 002. Re-running is a no-op, and an
-- existing development database picks the columns up without
-- being rebuilt. Every column has a DEFAULT and NOT NULL, so
-- rows that already exist are backfilled with a sane starting
-- record rather than nulls the application has to guard.
--
-- users.level, users.exp and users.rating already exist from
-- 000_baseline_users.sql and are deliberately NOT redefined
-- here - they are the columns this feature builds on.

-- ---- lifetime statistics ----

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS wins INTEGER NOT NULL DEFAULT 0;

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS losses INTEGER NOT NULL DEFAULT 0;

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS matches_played INTEGER NOT NULL
        DEFAULT 0;

-- Streaks. current_streak is positive for consecutive wins and
-- reset to 0 by a loss; best_streak only ever climbs.
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS current_streak INTEGER NOT NULL
        DEFAULT 0;

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS best_streak INTEGER NOT NULL
        DEFAULT 0;

-- BIGINT, in smallest units, exactly like every other monetary
-- column in this schema. This is a lifetime STATISTIC for the
-- profile - it is not a balance and nothing spends from it.
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS total_winnings BIGINT NOT NULL
        DEFAULT 0;

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS highest_stake BIGINT NOT NULL
        DEFAULT 0;

-- ---- per-match record, for history and the result screen ----
--
-- Written once, inside the settlement transaction. Nullable
-- because every match row that already exists predates this
-- migration and has no rating movement to record.

ALTER TABLE match_players
    ADD COLUMN IF NOT EXISTS rating_before INTEGER;

ALTER TABLE match_players
    ADD COLUMN IF NOT EXISTS rating_after INTEGER;

ALTER TABLE match_players
    ADD COLUMN IF NOT EXISTS xp_awarded INTEGER;

-- Guards against a statistic drifting negative if a future code
-- path subtracts. A negative win count is not a display bug, it
-- is a corrupted profile, and it should fail loudly at the row.
ALTER TABLE users
    DROP CONSTRAINT IF EXISTS users_stats_non_negative;

ALTER TABLE users
    ADD CONSTRAINT users_stats_non_negative CHECK (
        wins >= 0
        AND losses >= 0
        AND matches_played >= 0
        AND current_streak >= 0
        AND best_streak >= 0
        AND total_winnings >= 0
        AND highest_stake >= 0
    );

-- The leaderboard's only ordering. Descending rating with id as
-- the tie-break, matching the ORDER BY in RankingService so the
-- index is actually used and the page boundaries are stable.
CREATE INDEX IF NOT EXISTS users_leaderboard_idx
    ON users (rating DESC, id ASC);
