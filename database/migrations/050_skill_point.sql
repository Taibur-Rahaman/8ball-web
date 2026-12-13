-- 050: Hidden skill point (MMR) + auto-matching (plan §8, §8b, §10).
--
-- player_skill_points holds the hidden point. It is NEVER
-- returned to a client: no route selects from it, no public
-- shaper names its columns, and SkillPointService's leak guard
-- (assertNoHiddenFields) throws if any of its fields appear in
-- a client payload. One row per (player, stake band) - a 1 USDT
-- point must not follow a player into a 100 USDT game.
--
-- users.auto_match_enabled is the player's own toggle: ON =
-- random auto-matching, OFF = challenges / friends / chosen
-- matches only. MatchmakingService.join1v1 refuses a random
-- queue when it is OFF. Default TRUE so existing players keep
-- the behaviour they already had.
--
-- Nothing here touches a wallet, an escrow, the ledger, matches
-- or match_players. All columns have defaults, so existing rows
-- backfill with the tier baseline (1000) and average sub-scores
-- (500), exactly as a brand-new player starts.
--
-- ---- REPEATABLE ----
-- IF NOT EXISTS throughout, in line with migration 003. A
-- re-run is a no-op.

-- ---- hidden point, per stake band ----

CREATE TABLE IF NOT EXISTS player_skill_points (
    user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    stake_band TEXT NOT NULL,
    hidden_point INTEGER NOT NULL DEFAULT 1000,
    sub_pot INTEGER NOT NULL DEFAULT 500,
    sub_position INTEGER NOT NULL DEFAULT 500,
    sub_safety INTEGER NOT NULL DEFAULT 500,
    sub_break INTEGER NOT NULL DEFAULT 500,
    sub_clutch INTEGER NOT NULL DEFAULT 500,
    confidence REAL NOT NULL DEFAULT 0,
    matches_played INTEGER NOT NULL DEFAULT 0,
    skill_wins INTEGER NOT NULL DEFAULT 0,
    skill_losses INTEGER NOT NULL DEFAULT 0,
    win_streak INTEGER NOT NULL DEFAULT 0,
    loss_streak INTEGER NOT NULL DEFAULT 0,
    last_match_at TIMESTAMP WITH TIME ZONE,
    last_active_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, stake_band)
);

-- Bands are the plan §3 tiers. A value outside them is a bug
-- in the writer, and it should fail loudly at the row.
ALTER TABLE player_skill_points
    DROP CONSTRAINT IF EXISTS player_skill_points_band_check;

ALTER TABLE player_skill_points
    ADD CONSTRAINT player_skill_points_band_check CHECK (
        stake_band IN (
            'practice', 'bronze', 'silver', 'gold', 'diamond'
        )
    );

-- The point stays on the rating scale; sub-scores on 0-1000.
ALTER TABLE player_skill_points
    DROP CONSTRAINT IF EXISTS player_skill_points_ranges_check;

ALTER TABLE player_skill_points
    ADD CONSTRAINT player_skill_points_ranges_check CHECK (
        hidden_point >= 100
        AND hidden_point <= 3000
        AND sub_pot >= 0 AND sub_pot <= 1000
        AND sub_position >= 0 AND sub_position <= 1000
        AND sub_safety >= 0 AND sub_safety <= 1000
        AND sub_break >= 0 AND sub_break <= 1000
        AND sub_clutch >= 0 AND sub_clutch <= 1000
        AND confidence >= 0 AND confidence <= 1
        AND matches_played >= 0
        AND skill_wins >= 0
        AND skill_losses >= 0
        AND win_streak >= 0
        AND loss_streak >= 0
    );

-- The matcher's only lookup: everyone in a band, ordered by
-- hidden point, so a range search is a single range scan.
CREATE INDEX IF NOT EXISTS idx_skill_points_band_point
    ON player_skill_points (stake_band, hidden_point);

-- ---- auto-match toggle on the player ----

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS auto_match_enabled BOOLEAN
        NOT NULL DEFAULT TRUE;
