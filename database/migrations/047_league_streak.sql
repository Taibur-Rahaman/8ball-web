-- 047: the weekly league, the daily streak, and cues that are earned.
--
-- Three tables. None holds money and none is read by a match, a
-- stake or a payout. What they give is LOOKS ONLY: a cue skin that
-- cannot be bought, which paints the cue and changes no shot.
--
--   daily_streaks    one row per player: how many days in a row
--                    they have come in (signed in and opened the
--                    lobby), by the SERVER's UTC date. A day needs
--                    no match and no deposit - the streak must never
--                    be a reason to stake money.
--
--   cue_skin_grants  a cue skin a player EARNED (a streak, a league
--                    place). Separate from cue_skin_purchases on
--                    purpose: that table's rows each stand for USDT
--                    that left a wallet, and its price check
--                    (price_units > 0) stays true.
--
--   league_weeks     one row per finished week (Monday 00:00 UTC),
--                    written once when the week is closed: the final
--                    standings, so last week's result can be shown
--                    and the medal cue is granted exactly once.
--
-- The CURRENT week's table is not stored at all: it is read from
-- match_players (rating_before / rating_after, written only by
-- RankingService at settlement) each time it is asked for.

CREATE TABLE IF NOT EXISTS daily_streaks (
    user_id UUID PRIMARY KEY
        CONSTRAINT daily_streaks_user_fk
        REFERENCES users (id),

    streak INTEGER NOT NULL DEFAULT 1
        CONSTRAINT daily_streaks_streak_check
        CHECK (streak >= 1),

    best INTEGER NOT NULL DEFAULT 1
        CONSTRAINT daily_streaks_best_check
        CHECK (best >= streak),

    last_day DATE NOT NULL,

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cue_skin_grants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        CONSTRAINT cue_skin_grants_user_fk
        REFERENCES users (id),

    skin_id TEXT NOT NULL
        CONSTRAINT cue_skin_grants_skin_check
        CHECK (skin_id ~ '^[a-z0-9-]{1,24}$'),

    source TEXT NOT NULL
        CONSTRAINT cue_skin_grants_source_check
        CHECK (source IN ('STREAK', 'LEAGUE')),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT cue_skin_grants_once
        UNIQUE (user_id, skin_id)
);

CREATE TABLE IF NOT EXISTS league_weeks (
    week_start DATE PRIMARY KEY,

    -- [{ userId, username, points, played, wins, position }]
    standings JSONB NOT NULL,

    closed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The league reads finished matches by when they finished.
CREATE INDEX IF NOT EXISTS idx_matches_finished_at
    ON matches (finished_at)
    WHERE status = 'FINISHED';
