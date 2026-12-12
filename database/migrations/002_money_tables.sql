-- ============================================================
-- 002_money_tables.sql
-- ============================================================
--
-- Reconstructs the five money tables from the AUTHORITATIVE live
-- PostgreSQL catalog:
--
--     wallets
--     wallet_transactions
--     matches
--     match_players
--     escrows
--
-- ---- WHY THIS EXISTS ----
-- These tables were built up ad hoc during early match/wallet
-- work and were never captured in a migration. Until now the only
-- copy of their definition was inside the running pool_platform
-- database, which meant `npm run migrate` against a fresh
-- database produced `users` and `refresh_tokens` and nothing
-- else - unusable for any test that touches money, and a single
-- point of failure for the whole schema.
--
-- Every column, type, default, NOT NULL, CHECK, UNIQUE, PRIMARY
-- KEY, FOREIGN KEY and index below was read from
-- information_schema and pg_catalog on the live database via
-- server/tests/InspectFullSchema.js. Nothing was inferred from
-- application code, and NOTHING was taken from
-- database/schema.sql or database/schema/wallet.sql - both have
-- drifted and are not authoritative (database/inspect.js says so
-- itself).
--
-- ---- CONSTRAINT NAMES ARE EXPLICIT ----
-- Every CHECK and UNIQUE is named with its live name rather than
-- left to PostgreSQL's naming algorithm, because several of the
-- live names are NOT what PostgreSQL would generate:
--
--     escrow_amount_check      (not escrows_amount_check)
--     escrow_status_check      (not escrows_status_check)
--     match_players_seat_check (not ..._seat_number_check)
--     available_balance_check  (not wallets_available_..._check)
--     locked_balance_check     (not wallets_locked_..._check)
--     wallet_currency_check    (not wallets_currency_check)
--     escrows_unique_match_user, match_players_unique_seat,
--     match_players_unique_user
--                              (not ..._match_id_user_id_key)
--
-- Naming them explicitly means a violation raises the same
-- constraint name on a rebuilt database as on live, so an error
-- message or a catalog assertion cannot silently differ.
--
-- PRIMARY KEYs are left implicit: PostgreSQL names them
-- <table>_pkey, which is exactly what live has. `wallets`
-- UNIQUE (user_id) is likewise left implicit because the live
-- name wallets_user_id_key IS the generated one.
--
-- ---- FOREIGN KEYS: EXACTLY ONE ----
-- The live catalog has precisely one foreign key across all five
-- tables:
--
--     match_players_match_fk
--         FOREIGN KEY (match_id) REFERENCES matches(id)
--         ON DELETE CASCADE
--
-- There is deliberately NO foreign key on match_players.user_id,
-- wallets.user_id, wallet_transactions.user_id,
-- escrows.match_id, escrows.user_id or matches.winner_id. None is
-- invented here. That matches the decision recorded in
-- 000_baseline_users.sql, which omitted FKs to these tables
-- because they already held rows referencing users that did not
-- exist.
--
-- Table order matters because of that one FK: `matches` is
-- created before `match_players`.
--
-- ---- TRIGGERS: NONE ----
-- The live database has no non-internal triggers. Every
-- updated_at is written explicitly by the application, and no
-- trigger is created here.
--
-- ---- SAFE AGAINST THE LIVE DATABASE ----
-- pool_platform already has all five tables, and schema_migrations
-- currently records only 000 and 001 - so the next `npm run
-- migrate` WILL execute this file there. It is therefore written
-- to be a guaranteed no-op against live:
--
--     * CREATE TABLE IF NOT EXISTS only
--     * CREATE INDEX IF NOT EXISTS only
--     * no ALTER, no DROP, no TRUNCATE
--     * no INSERT, no UPDATE, no DELETE
--     * `users` and `refresh_tokens` are not touched; they belong
--       to 000 and 001
--
-- A consequence worth stating plainly: because this migration can
-- only CREATE, it can never CORRECT drift on an existing
-- database. It reproduces the schema elsewhere; it does not
-- repair pool_platform.
--
-- ---- gen_random_uuid() ----
-- Provided by pgcrypto, already created by 000_baseline_users.sql
-- with CREATE EXTENSION IF NOT EXISTS. Repeated here in the same
-- idempotent form so this file also works when applied to a
-- database being rebuilt in a different order. No destructive
-- extension operation is performed.
-- ============================================================


BEGIN;


CREATE EXTENSION IF NOT EXISTS pgcrypto;


-- ------------------------------------------------------------
-- wallets
-- ------------------------------------------------------------
-- One wallet per user, enforced by UNIQUE (user_id).
--
-- The three CHECKs are why this table can be trusted: neither
-- balance may go negative at the DATABASE level, so a bug in the
-- application cannot overdraw an account even if every
-- code-level guard is bypassed. This confirms the
-- `locked_balance >= 0` backstop that MatchmakingService's
-- comments have claimed all along and that the 17.9 audit had to
-- record as unverified.
--
-- wallet_currency_check pins the single-currency assumption the
-- money code is built on.

CREATE TABLE IF NOT EXISTS wallets (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    -- Generated name wallets_user_id_key matches live.
    user_id UUID NOT NULL
        UNIQUE,

    currency VARCHAR(10) NOT NULL DEFAULT 'USDT'
        CONSTRAINT wallet_currency_check
        CHECK (currency = 'USDT'),

    available_balance BIGINT NOT NULL DEFAULT 0
        CONSTRAINT available_balance_check
        CHECK (available_balance >= 0),

    locked_balance BIGINT NOT NULL DEFAULT 0
        CONSTRAINT locked_balance_check
        CHECK (locked_balance >= 0),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()

);


-- ------------------------------------------------------------
-- wallet_transactions
-- ------------------------------------------------------------
-- The append-only ledger. `type` carries MATCH_ENTRY,
-- MATCH_REFUND, MATCH_WIN, MATCH_LOSS, DEPOSIT and PURCHASE, and
-- has NO check constraint in the live schema - so none is added
-- here. This table has no CHECK, no UNIQUE and no foreign key
-- live; only its primary key and two indexes.
--
-- reference_id is nullable: a match id for match-related rows,
-- NULL for the dev credit/debit paths.

CREATE TABLE IF NOT EXISTS wallet_transactions (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    user_id UUID NOT NULL,

    type VARCHAR(30) NOT NULL,

    amount BIGINT NOT NULL,

    balance_before BIGINT NOT NULL,

    balance_after BIGINT NOT NULL,

    reference_id UUID,

    description TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now()

);


CREATE INDEX IF NOT EXISTS idx_wallet_transactions_created
    ON wallet_transactions (created_at);

CREATE INDEX IF NOT EXISTS idx_wallet_transactions_user
    ON wallet_transactions (user_id);


-- ------------------------------------------------------------
-- matches
-- ------------------------------------------------------------
-- Created BEFORE match_players, which references it.
--
-- `mode` has NO default in the live schema - every caller must
-- state it - while `status` defaults to 'WAITING', where
-- MatchService.createMatch leaves a new row.
--
-- matches_status_check is the database-level counterpart to the
-- guards in MatchSettlementService and MatchVoidService. It
-- admits 'READY' and 'DRAW', neither of which any current code
-- path writes; they are reproduced because they are present
-- live, not because they are used.
--
-- winner_id is nullable with no foreign key. A voided match
-- leaves it NULL, which is what distinguishes a void from a
-- forfeit in the record.

CREATE TABLE IF NOT EXISTS matches (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    mode VARCHAR(30) NOT NULL
        CONSTRAINT matches_mode_check
        CHECK (mode IN (
            '1V1', '1V4', '1V8', 'FRIENDS', 'TOURNAMENT'
        )),

    entry_fee BIGINT NOT NULL DEFAULT 0
        CONSTRAINT matches_entry_fee_check
        CHECK (entry_fee >= 0),

    pot_amount BIGINT NOT NULL DEFAULT 0
        CONSTRAINT matches_pot_amount_check
        CHECK (pot_amount >= 0),

    status VARCHAR(30) NOT NULL DEFAULT 'WAITING'
        CONSTRAINT matches_status_check
        CHECK (status IN (
            'WAITING', 'READY', 'PLAYING',
            'FINISHED', 'CANCELLED', 'DRAW'
        )),

    winner_id UUID,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    started_at TIMESTAMPTZ,

    finished_at TIMESTAMPTZ

);


CREATE INDEX IF NOT EXISTS idx_matches_mode_status
    ON matches (mode, status);

CREATE INDEX IF NOT EXISTS idx_matches_status
    ON matches (status);


-- ------------------------------------------------------------
-- match_players
-- ------------------------------------------------------------
-- The only table in this migration with a foreign key.
--
-- ON DELETE CASCADE on match_id means deleting a match removes
-- its player rows. The test suites rely on this ordering
-- implicitly - they delete match_players before matches, so the
-- cascade never fires there - but a rebuilt database must have
-- the same behaviour as live, so it is reproduced exactly.
--
-- Note there is NO foreign key on user_id, matching live.
--
-- Two UNIQUE constraints, both load-bearing:
--
--   (match_id, user_id)     - a player cannot occupy two seats
--   (match_id, seat_number) - two players cannot share a seat
--
-- MatchService.joinPaidMatch checks both in application code
-- under the match row lock; these are the database's own
-- guarantee, independent of that, and they are what defends
-- against the same-user concurrent-join race the 17.9 audit
-- flagged as a P1.
--
-- left_at is TIMESTAMPTZ and nullable. It is the durable
-- disconnect marker: written when a player's current socket
-- drops, cleared on reconnect, read by the abandonment sweep.

CREATE TABLE IF NOT EXISTS match_players (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    match_id UUID NOT NULL,

    user_id UUID NOT NULL,

    seat_number INTEGER NOT NULL
        CONSTRAINT match_players_seat_check
        CHECK (seat_number > 0),

    status VARCHAR(20) NOT NULL DEFAULT 'JOINED'
        CONSTRAINT match_players_status_check
        CHECK (status IN (
            'JOINED', 'READY', 'PLAYING',
            'LEFT', 'ELIMINATED', 'WINNER', 'LOSER'
        )),

    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    ready_at TIMESTAMPTZ,

    left_at TIMESTAMPTZ,

    CONSTRAINT match_players_unique_seat
        UNIQUE (match_id, seat_number),

    CONSTRAINT match_players_unique_user
        UNIQUE (match_id, user_id),

    CONSTRAINT match_players_match_fk
        FOREIGN KEY (match_id) REFERENCES matches (id)
        ON DELETE CASCADE

);


CREATE INDEX IF NOT EXISTS idx_match_players_match
    ON match_players (match_id);

CREATE INDEX IF NOT EXISTS idx_match_players_user
    ON match_players (user_id);


-- ------------------------------------------------------------
-- escrows
-- ------------------------------------------------------------
-- One escrow per player per match, enforced by
-- escrows_unique_match_user - the database-level reason a
-- duplicate join cannot lock a stake twice for the same match.
--
-- escrow_amount_check is strictly positive, not >= 0: a
-- zero-amount escrow would be a bug, not a free match.
--
-- escrow_status_check admits exactly the three states the money
-- paths use: LOCKED at join, SETTLED by MatchSettlementService,
-- REFUNDED by cancelWaitingMatch or MatchVoidService.
--
-- No foreign key on match_id or user_id, matching live. Note the
-- asymmetry with match_players: deleting a match cascades to its
-- players but NOT to its escrows, which are left orphaned. That
-- is the live behaviour and is reproduced rather than corrected.

CREATE TABLE IF NOT EXISTS escrows (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    match_id UUID NOT NULL,

    user_id UUID NOT NULL,

    amount BIGINT NOT NULL
        CONSTRAINT escrow_amount_check
        CHECK (amount > 0),

    status VARCHAR(20) NOT NULL DEFAULT 'LOCKED'
        CONSTRAINT escrow_status_check
        CHECK (status IN ('LOCKED', 'SETTLED', 'REFUNDED')),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT escrows_unique_match_user
        UNIQUE (match_id, user_id)

);


CREATE INDEX IF NOT EXISTS idx_escrows_match
    ON escrows (match_id);

CREATE INDEX IF NOT EXISTS idx_escrows_user
    ON escrows (user_id);


COMMIT;
