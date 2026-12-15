-- 071: clubs persistence (P0-2, 2026-12-15).
--
-- The functional audit (15 Dec) found Clubs PARTIAL for one
-- reason: ClubService held clubs, membership and wins in
-- in-memory Maps, so every restart or deploy wiped every
-- club. This migration gives that state tables:
--
--   clubs            one row per club; wins/matches are the
--                    leaderboard stats ClubService held.
--   club_members     one row per member; UNIQUE(user_id)
--                    is the v1 one-club-per-player rule,
--                    enforced by the database, not just by
--                    the service's check-then-insert.
--   club_challenges  the club-vs-club challenge rows (open /
--                    accepted / played, no entry fee in v1),
--                    so an open challenge - and the wins a
--                    result records - survive a restart too.
--                    A partial unique index allows at most
--                    one OPEN challenge per pair of clubs, in
--                    either direction (the service's
--                    CHALLENGE_ALREADY_OPEN rule).
--
-- Club chat is deliberately NOT here: it stays on the
-- per-club in-memory ChatService store until it moves to
-- chat_messages with channel `club:<id>` (the documented
-- seam in ClubService.js; chat_messages' channel CHECK is
-- still 'global' only). Membership checks for chat read
-- club_members, so members can chat again after a restart
-- even though the history itself is per-process.
--
-- Nothing here touches a wallet, an escrow or the ledger;
-- club challenges carry no fee in v1. Idempotent: every
-- CREATE is IF NOT EXISTS, no INSERTs (chain invariant), so
-- a re-run is a no-op. Before this migration runs,
-- ClubService (wired with the pool) fails closed: its
-- queries meet 42P01 and the clubs routes answer 503
-- UNAVAILABLE rather than silently keeping clubs in memory
-- again and losing them at the next restart.

CREATE TABLE IF NOT EXISTS clubs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    name TEXT NOT NULL
        CONSTRAINT clubs_name_check
        CHECK (char_length(name) BETWEEN 3 AND 30),

    owner_id UUID NOT NULL
        CONSTRAINT clubs_owner_fk
        REFERENCES users (id) ON DELETE CASCADE,

    wins INTEGER NOT NULL DEFAULT 0
        CONSTRAINT clubs_wins_check CHECK (wins >= 0),

    matches INTEGER NOT NULL DEFAULT 0
        CONSTRAINT clubs_matches_check CHECK (matches >= 0),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT clubs_wins_not_above_matches
        CHECK (wins <= matches)
);

-- Leaderboard order: wins desc, fewest matches, then name.
CREATE INDEX IF NOT EXISTS idx_clubs_leaderboard
    ON clubs (wins DESC, matches ASC, name ASC);

CREATE TABLE IF NOT EXISTS club_members (
    club_id UUID NOT NULL
        CONSTRAINT club_members_club_fk
        REFERENCES clubs (id) ON DELETE CASCADE,

    -- One club per player (v1): the unique constraint below
    -- on user_id alone is that rule.
    user_id UUID NOT NULL
        CONSTRAINT club_members_user_fk
        REFERENCES users (id) ON DELETE CASCADE,

    role TEXT NOT NULL DEFAULT 'member'
        CONSTRAINT club_members_role_check
        CHECK (role IN ('owner', 'member')),

    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    PRIMARY KEY (club_id, user_id),

    CONSTRAINT club_members_one_club_per_player
        UNIQUE (user_id)
);

CREATE INDEX IF NOT EXISTS idx_club_members_club
    ON club_members (club_id, joined_at ASC);

CREATE TABLE IF NOT EXISTS club_challenges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    from_club_id UUID NOT NULL
        CONSTRAINT club_challenges_from_fk
        REFERENCES clubs (id) ON DELETE CASCADE,

    to_club_id UUID NOT NULL
        CONSTRAINT club_challenges_to_fk
        REFERENCES clubs (id) ON DELETE CASCADE,

    format TEXT NOT NULL
        CONSTRAINT club_challenges_format_check
        CHECK (format IN ('duel', 'bracket')),

    -- Who threw it. Nullable only so deleting that account
    -- does not delete the clubs' challenge history with it.
    by_user_id UUID
        CONSTRAINT club_challenges_by_user_fk
        REFERENCES users (id) ON DELETE SET NULL,

    status TEXT NOT NULL DEFAULT 'open'
        CONSTRAINT club_challenges_status_check
        CHECK (status IN ('open', 'accepted', 'played')),

    winner_club_id UUID
        CONSTRAINT club_challenges_winner_fk
        REFERENCES clubs (id) ON DELETE SET NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT club_challenges_not_same_club
        CHECK (from_club_id <> to_club_id),

    CONSTRAINT club_challenges_winner_is_a_side
        CHECK (winner_club_id IS NULL
            OR winner_club_id = from_club_id
            OR winner_club_id = to_club_id)
);

-- At most one OPEN challenge between a pair of clubs, in
-- either direction.
CREATE UNIQUE INDEX IF NOT EXISTS idx_club_challenges_open_pair
    ON club_challenges (
        LEAST(from_club_id, to_club_id),
        GREATEST(from_club_id, to_club_id)
    )
    WHERE status = 'open';

CREATE INDEX IF NOT EXISTS idx_club_challenges_from
    ON club_challenges (from_club_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_club_challenges_to
    ON club_challenges (to_club_id, status, created_at DESC);
