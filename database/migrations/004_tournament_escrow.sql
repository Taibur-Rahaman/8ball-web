-- ============================================================
-- 004 - TOURNAMENT POOLED ESCROW
-- ============================================================
--
-- A tournament entry fee is collected BEFORE any match exists,
-- so an escrow must be able to belong to a tournament instead of
-- a match. This migration makes that possible without giving
-- tournaments a second wallet, a second ledger or a second
-- escrow table.
--
-- ---- WHAT IS PRESERVED ----
-- Every existing escrow row keeps its match_id and gets
-- tournament_id = NULL, which satisfies the new exclusivity
-- CHECK by construction. No existing row is rewritten, no
-- existing constraint is dropped, and the 1v1 money path is
-- untouched. wallets and wallet_transactions are not altered at
-- all - tournament money moves through the same two tables, with
-- the same positive-amount / balance_before / balance_after
-- convention every existing writer uses.
--
-- ---- REPEATABLE ----
-- IF NOT EXISTS / DROP-then-ADD for constraints, in line with
-- 002 and 003. Re-running is a no-op.

-- ------------------------------------------------------------
-- Tournaments
-- ------------------------------------------------------------
--
-- prize_pool is a BIGINT in smallest units like every other
-- monetary column here. It is a RECORD of what has been
-- collected, incremented in the same transaction that locks each
-- entry fee - never a figure anyone types in.

CREATE TABLE IF NOT EXISTS tournaments (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    name VARCHAR(100) NOT NULL,

    status VARCHAR(20) NOT NULL DEFAULT 'REGISTRATION'
        CONSTRAINT tournaments_status_check
        CHECK (status IN (
            'UPCOMING',
            'REGISTRATION',
            'FULL',
            'STARTING',
            'IN_PROGRESS',
            'FINISHED',
            'CANCELLED'
        )),

    entry_fee BIGINT NOT NULL
        CONSTRAINT tournaments_entry_fee_check
        CHECK (entry_fee >= 0),

    -- 4, 8 or 16: the sizes TournamentBracket supports. Enforced
    -- here as well as in code so a row can never describe a
    -- bracket the engine cannot build.
    max_players INTEGER NOT NULL
        CONSTRAINT tournaments_max_players_check
        CHECK (max_players IN (4, 8, 16)),

    registered_players INTEGER NOT NULL DEFAULT 0
        CONSTRAINT tournaments_registered_check
        CHECK (registered_players >= 0),

    prize_pool BIGINT NOT NULL DEFAULT 0
        CONSTRAINT tournaments_prize_pool_check
        CHECK (prize_pool >= 0),

    -- Set once the bracket is generated; immutable afterwards.
    bracket JSONB,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    registration_closes_at TIMESTAMPTZ,
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- The database's own answer to over-registration. The
    -- application also checks it under FOR UPDATE; this is the
    -- backstop that holds even if that check is ever wrong.
    CONSTRAINT tournaments_not_oversubscribed
        CHECK (registered_players <= max_players)

);

-- ------------------------------------------------------------
-- Tournament players
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS tournament_players (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    tournament_id UUID NOT NULL,
    user_id UUID NOT NULL,

    -- 1-based registration order, assigned by the server inside
    -- the registration transaction. Never chosen by a client.
    seed INTEGER NOT NULL
        CONSTRAINT tournament_players_seed_check
        CHECK (seed >= 1),

    status VARCHAR(20) NOT NULL DEFAULT 'REGISTERED'
        CONSTRAINT tournament_players_status_check
        CHECK (status IN (
            'REGISTERED',
            'PLAYING',
            'ELIMINATED',
            'CHAMPION',
            'WITHDRAWN'
        )),

    registered_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- THE structural defence against double registration. A
    -- second concurrent INSERT raises 23505 and the whole
    -- transaction rolls back - the wallet movement with it.
    CONSTRAINT tournament_players_unique_entry
        UNIQUE (tournament_id, user_id),

    -- Two players cannot hold the same bracket position.
    CONSTRAINT tournament_players_unique_seed
        UNIQUE (tournament_id, seed),

    CONSTRAINT tournament_players_tournament_fk
        FOREIGN KEY (tournament_id) REFERENCES tournaments (id)
        ON DELETE CASCADE,

    CONSTRAINT tournament_players_user_fk
        FOREIGN KEY (user_id) REFERENCES users (id)

);

CREATE INDEX IF NOT EXISTS tournament_players_tournament_idx
    ON tournament_players (tournament_id);

-- ------------------------------------------------------------
-- Escrows: a match OR a tournament, never both
-- ------------------------------------------------------------

-- Existing rows all carry a match_id, so dropping NOT NULL
-- cannot orphan anything; it only permits the new shape.
ALTER TABLE escrows
    ALTER COLUMN match_id DROP NOT NULL;

ALTER TABLE escrows
    ADD COLUMN IF NOT EXISTS tournament_id UUID;

-- Partial release. 1v1 escrows are all-or-nothing and never
-- touch this column, so it stays 0 for them and the existing
-- releaseToWinner / refund behaviour is unchanged.
ALTER TABLE escrows
    ADD COLUMN IF NOT EXISTS released_amount BIGINT NOT NULL
        DEFAULT 0;

ALTER TABLE escrows
    DROP CONSTRAINT IF EXISTS escrows_single_owner;

-- The exclusivity rule, enforced by the database rather than by
-- a code path anyone could forget.
ALTER TABLE escrows
    ADD CONSTRAINT escrows_single_owner CHECK (
        (match_id IS NOT NULL AND tournament_id IS NULL)
        OR
        (match_id IS NULL AND tournament_id IS NOT NULL)
    );

ALTER TABLE escrows
    DROP CONSTRAINT IF EXISTS escrows_released_bounds;

-- Money cannot be created and an escrow cannot go negative. A
-- release that would breach this fails the statement, which
-- rolls the caller's transaction back.
ALTER TABLE escrows
    ADD CONSTRAINT escrows_released_bounds CHECK (
        released_amount >= 0
        AND released_amount <= amount
    );

ALTER TABLE escrows
    DROP CONSTRAINT IF EXISTS escrows_tournament_fk;

ALTER TABLE escrows
    ADD CONSTRAINT escrows_tournament_fk
        FOREIGN KEY (tournament_id) REFERENCES tournaments (id);

-- Mirrors escrows_unique_match_user for the tournament side.
-- Partial, because match escrows have a NULL tournament_id and
-- NULLs would otherwise not collide usefully.
CREATE UNIQUE INDEX IF NOT EXISTS escrows_unique_tournament_user
    ON escrows (tournament_id, user_id)
    WHERE tournament_id IS NOT NULL;

-- ------------------------------------------------------------
-- Matches belonging to a tournament
-- ------------------------------------------------------------
--
-- Nullable: an ordinary 1v1 match has no tournament. Its
-- presence is what tells MatchSettlementService that a zero-fee
-- match is a legitimate bracket match rather than a broken paid
-- one.

ALTER TABLE matches
    ADD COLUMN IF NOT EXISTS tournament_id UUID;

ALTER TABLE matches
    ADD COLUMN IF NOT EXISTS tournament_match_id VARCHAR(20);

ALTER TABLE matches
    DROP CONSTRAINT IF EXISTS matches_tournament_fk;

ALTER TABLE matches
    ADD CONSTRAINT matches_tournament_fk
        FOREIGN KEY (tournament_id) REFERENCES tournaments (id);

-- One database row per bracket node. The durable half of
-- "a bracket match cannot be played twice".
CREATE UNIQUE INDEX IF NOT EXISTS matches_unique_tournament_node
    ON matches (tournament_id, tournament_match_id)
    WHERE tournament_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS matches_tournament_idx
    ON matches (tournament_id)
    WHERE tournament_id IS NOT NULL;
