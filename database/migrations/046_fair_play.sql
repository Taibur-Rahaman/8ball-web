-- 046: fair play - reports, the shot record, and review flags.
--
-- Three tables, read and written by FairPlayService only. None of
-- them touches a wallet, an escrow or the ledger, and no match,
-- stake or payout depends on any row here. They exist so that a
-- person can LOOK at a match after the fact.
--
--   match_shot_records  what the SERVER did in a match: every shot
--                       it accepted (aim, power, spin, called
--                       pocket) and what its own simulation said
--                       happened. Written once, when the match
--                       leaves memory. It is the server's account,
--                       not either player's.
--
--   match_reports       a player says "look at this match". One
--                       per player per match. The reported player
--                       is derived from the match's own seats,
--                       never taken from the reporter.
--
--   fair_play_flags     the server noticed play that a person
--                       should look at (see FairPlayService for
--                       the rules). A flag is a question, not a
--                       verdict: nothing is paused, refused or
--                       withheld because one exists.

CREATE TABLE IF NOT EXISTS match_shot_records (
    match_id UUID PRIMARY KEY
        CONSTRAINT match_shot_records_match_fk
        REFERENCES matches (id),

    shot_count INTEGER NOT NULL
        CONSTRAINT match_shot_records_count_check
        CHECK (shot_count >= 0),

    -- [{ n, userId, dir: [x, z], power, spin: [x, y], called,
    --    first, potted: [..], foul, reason, next, at }]
    shots JSONB NOT NULL,

    -- { "<userId>": { shots, potting, fouls, balls } }
    stats JSONB NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS match_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    match_id UUID NOT NULL
        CONSTRAINT match_reports_match_fk
        REFERENCES matches (id),

    reporter_id UUID NOT NULL
        CONSTRAINT match_reports_reporter_fk
        REFERENCES users (id),

    reported_id UUID NOT NULL
        CONSTRAINT match_reports_reported_fk
        REFERENCES users (id),

    reason TEXT NOT NULL
        CONSTRAINT match_reports_reason_check
        CHECK (reason IN ('CHEATING', 'STALLING', 'NAME', 'OTHER')),

    note TEXT
        CONSTRAINT match_reports_note_check
        CHECK (note IS NULL OR char_length(note) <= 500),

    status TEXT NOT NULL DEFAULT 'OPEN'
        CONSTRAINT match_reports_status_check
        CHECK (status IN ('OPEN', 'REVIEWED')),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    reviewed_at TIMESTAMPTZ,

    CONSTRAINT match_reports_not_self
        CHECK (reporter_id <> reported_id)
);

-- One report per player per match: a second tap is the same report.
CREATE UNIQUE INDEX IF NOT EXISTS idx_match_reports_once
    ON match_reports (match_id, reporter_id);

CREATE INDEX IF NOT EXISTS idx_match_reports_open
    ON match_reports (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_match_reports_reported
    ON match_reports (reported_id, created_at DESC);

CREATE TABLE IF NOT EXISTS fair_play_flags (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        CONSTRAINT fair_play_flags_user_fk
        REFERENCES users (id),

    match_id UUID NOT NULL
        CONSTRAINT fair_play_flags_match_fk
        REFERENCES matches (id),

    kind TEXT NOT NULL
        CONSTRAINT fair_play_flags_kind_check
        CHECK (kind IN ('PERFECT_GAME', 'HIGH_POT_RATE')),

    detail JSONB NOT NULL,

    status TEXT NOT NULL DEFAULT 'OPEN'
        CONSTRAINT fair_play_flags_status_check
        CHECK (status IN ('OPEN', 'REVIEWED')),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    reviewed_at TIMESTAMPTZ
);

-- The same match cannot raise the same flag on the same player twice.
CREATE UNIQUE INDEX IF NOT EXISTS idx_fair_play_flags_once
    ON fair_play_flags (user_id, match_id, kind);

CREATE INDEX IF NOT EXISTS idx_fair_play_flags_open
    ON fair_play_flags (status, created_at DESC);
