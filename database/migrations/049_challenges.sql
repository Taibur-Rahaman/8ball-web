-- 049: challenges - Clash-of-Clans-style challenge board.
--
-- Four tables/columns, written by ChallengeService only. Money
-- follows the tournament convention exactly: an entry fee moves
-- available -> locked on the SAME wallets row a 1v1 or
-- tournament fee moves, is recorded in the SAME
-- wallet_transactions ledger, and is held in the SAME escrows
-- table - extended here with a challenge_id leg, because
-- escrows.match_id / tournament_id are the two owners the
-- exclusivity check knew about and a challenge is a third.
--
--   challenges          one row per thrown challenge: category,
--                       tier, entry fee, size, status, bracket
--                       (BRACKET only, seeded at start), the
--                       King champion + streak, the table-ready
--                       clock, the expiry clock.
--
--   challenge_players   one row per seat: who joined, in what
--                       order (seat IS the bracket seed order),
--                       whether they entered the table, forfeited
--                       or won.
--
--   escrows.challenge_id  the third escrow owner. Exactly one of
--                       match_id / tournament_id / challenge_id
--                       is set - the database enforces it, the
--                       way migration 004 enforced it for two.
--
--   matches.challenge_id / challenge_match_id  the playable
--                       table(s) a started challenge owns, on
--                       the tournament pattern (tournament_id /
--                       tournament_match_id). Mode 'CHALLENGE' is
--                       added to matches_mode_check for the same
--                       reason: a challenge table is neither a
--                       matchmaking 1V1 (its fees are already
--                       escrowed at the challenge) nor a
--                       tournament match.
--
-- ---- WHAT SETTLES A CHALLENGE MATCH ----
-- ChallengeService.recordResult() only. MatchSettlementService
-- never settles a match whose challenge_id is set: its pot is
-- 0 and its money lives in challenge escrows, so a second
-- settlement path would pay the same pot twice. The match row
-- is the playable table; the challenge row is the money.

-- ------------------------------------------------------------
-- challenges
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS challenges (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    creator_id UUID NOT NULL
        CONSTRAINT challenges_creator_fk
        REFERENCES users (id),

    category TEXT NOT NULL
        CONSTRAINT challenges_category_check
        CHECK (category IN ('DUEL', 'BRACKET', 'KING', 'PRACTICE')),

    -- Derived from the entry fee at create time by
    -- ChallengeRules.tierForEntryFeeUnits, stored so a list
    -- query never recomputes it. 'PRACTICE' is the 0 USDT tier.
    tier TEXT NOT NULL
        CONSTRAINT challenges_tier_check
        CHECK (tier IN ('BRONZE', 'SILVER', 'GOLD', 'DIAMOND',
            'PRACTICE')),

    -- Smallest units, integer only. 0 only for PRACTICE.
    entry_fee BIGINT NOT NULL
        CONSTRAINT challenges_entry_fee_check
        CHECK (entry_fee >= 0),

    -- Seats at the table: 2 for DUEL / KING / PRACTICE, 4 or 8
    -- for BRACKET.
    size INTEGER NOT NULL
        CONSTRAINT challenges_size_check
        CHECK (size IN (2, 4, 8)),

    status TEXT NOT NULL DEFAULT 'OPEN'
        CONSTRAINT challenges_status_check
        CHECK (status IN ('OPEN', 'IN_PROGRESS', 'PLAYING',
            'COMPLETED', 'CANCELLED', 'EXPIRED')),

    -- BRACKET only, seeded at start by the existing bracket
    -- engine (src/tournament/TournamentBracket.js). NULL until
    -- the challenge starts; the bracket is the record of who
    -- plays whom, the matches table holds the tables.
    bracket JSONB,

    -- KING only: the player currently holding the table, and
    -- how many in a row they have won. The streak bonus
    -- (ChallengeRules.kingStreakBonusUnits) is the platform fee
    -- of the match returned to a champion on streak 2+, never
    -- new money.
    champion_id UUID
        CONSTRAINT challenges_champion_fk
        REFERENCES users (id),

    champion_streak INTEGER NOT NULL DEFAULT 0
        CONSTRAINT challenges_streak_check
        CHECK (champion_streak >= 0),

    -- The table currently waiting to be entered (DUEL / KING /
    -- PRACTICE), or the round-1 table in progress for BRACKET.
    -- NULL before start.
    current_match_id UUID
        CONSTRAINT challenges_match_fk
        REFERENCES matches (id),

    -- Set at start: joined players have 60 seconds to enter
    -- the table (ChallengeRules.NO_SHOW_MS) or forfeit.
    table_ready_at TIMESTAMPTZ,

    -- Set at create: 10 minutes to fill
    -- (ChallengeRules.CHALLENGE_EXPIRY_MS), then auto-refund.
    expires_at TIMESTAMPTZ NOT NULL,

    started_at TIMESTAMPTZ,

    completed_at TIMESTAMPTZ,

    winner_id UUID
        CONSTRAINT challenges_winner_fk
        REFERENCES users (id),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- A paid challenge always has a fee; a free one is always
    -- the Practice category. The fee itself is range-checked
    -- in code (ChallengeRules.isAllowedChallengeFee), because
    -- the tier bands are a rule, not a single bound.
    CONSTRAINT challenges_fee_category_check
        CHECK (
            (category = 'PRACTICE' AND entry_fee = 0)
            OR
            (category <> 'PRACTICE' AND entry_fee > 0)
        )

);

CREATE INDEX IF NOT EXISTS idx_challenges_open
    ON challenges (status, created_at DESC)
    WHERE status = 'OPEN';

CREATE INDEX IF NOT EXISTS idx_challenges_creator
    ON challenges (creator_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_challenges_expiry
    ON challenges (expires_at)
    WHERE status = 'OPEN';

-- ------------------------------------------------------------
-- challenge_players
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS challenge_players (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    challenge_id UUID NOT NULL
        CONSTRAINT challenge_players_challenge_fk
        REFERENCES challenges (id) ON DELETE CASCADE,

    user_id UUID NOT NULL
        CONSTRAINT challenge_players_user_fk
        REFERENCES users (id),

    -- Join order, 1-based. Seat IS the bracket seed order for
    -- BRACKET (ChallengeRules.seedBracket). Assigned by the
    -- service under the challenge row's FOR UPDATE lock, never
    -- by the client.
    seat INTEGER NOT NULL
        CONSTRAINT challenge_players_seat_check
        CHECK (seat >= 1),

    status TEXT NOT NULL DEFAULT 'JOINED'
        CONSTRAINT challenge_players_status_check
        CHECK (status IN ('JOINED', 'ENTERED', 'FORFEIT',
            'ELIMINATED', 'WINNER')),

    entered_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT challenge_players_unique_entry
        UNIQUE (challenge_id, user_id),

    CONSTRAINT challenge_players_unique_seat
        UNIQUE (challenge_id, seat)

);

CREATE INDEX IF NOT EXISTS idx_challenge_players_user
    ON challenge_players (user_id, created_at DESC);

-- ------------------------------------------------------------
-- escrows: a match OR a tournament OR a challenge, never two
-- ------------------------------------------------------------

ALTER TABLE escrows
    ADD COLUMN IF NOT EXISTS challenge_id UUID;

ALTER TABLE escrows
    DROP CONSTRAINT IF EXISTS escrows_single_owner;

ALTER TABLE escrows
    ADD CONSTRAINT escrows_single_owner CHECK (
        (match_id IS NOT NULL AND tournament_id IS NULL
            AND challenge_id IS NULL)
        OR
        (match_id IS NULL AND tournament_id IS NOT NULL
            AND challenge_id IS NULL)
        OR
        (match_id IS NULL AND tournament_id IS NULL
            AND challenge_id IS NOT NULL)
    );

ALTER TABLE escrows
    DROP CONSTRAINT IF EXISTS escrows_challenge_fk;

ALTER TABLE escrows
    ADD CONSTRAINT escrows_challenge_fk
        FOREIGN KEY (challenge_id) REFERENCES challenges (id);

-- Mirrors escrows_unique_tournament_user for the challenge side.
CREATE UNIQUE INDEX IF NOT EXISTS escrows_unique_challenge_user
    ON escrows (challenge_id, user_id)
    WHERE challenge_id IS NOT NULL;

-- ------------------------------------------------------------
-- matches: the playable table(s) a challenge owns
-- ------------------------------------------------------------

ALTER TABLE matches
    ADD COLUMN IF NOT EXISTS challenge_id UUID;

ALTER TABLE matches
    ADD COLUMN IF NOT EXISTS challenge_match_id TEXT;

ALTER TABLE matches
    DROP CONSTRAINT IF EXISTS matches_challenge_fk;

ALTER TABLE matches
    ADD CONSTRAINT matches_challenge_fk
        FOREIGN KEY (challenge_id) REFERENCES challenges (id);

CREATE INDEX IF NOT EXISTS idx_matches_challenge
    ON matches (challenge_id)
    WHERE challenge_id IS NOT NULL;

-- Mode 'CHALLENGE': a challenge table is neither a
-- matchmaking 1V1 (its fees are already escrowed at the
-- challenge, so joinPaidMatch must never seat it) nor a
-- tournament match. Widening the check only; no existing mode
-- changes meaning.
ALTER TABLE matches
    DROP CONSTRAINT IF EXISTS matches_mode_check;

ALTER TABLE matches
    ADD CONSTRAINT matches_mode_check
        CHECK (mode IN (
            '1V1', '1V4', '1V8', 'FRIENDS', 'TOURNAMENT',
            'CHALLENGE'
        ));

-- Ledger types for challenges. wallet_transactions.type has
-- no CHECK in the live schema, so these are convention only,
-- recorded here so a reader grepping for them finds the list:
--   CHALLENGE_ENTRY   fee locked on create / join
--   CHALLENGE_REFUND  fee returned on expiry / cancel / void
--   CHALLENGE_WIN     winner payout (pot minus 10% fee)
--   CHALLENGE_STREAK  King streak bonus (the fee returned)
