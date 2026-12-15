-- 075: match board snapshots (Wave 17, 2026-12-15).
--
-- Server-restart board recovery, part (a): persistence only.
-- The authoritative board (PoolMatchState + the Rapier scene
-- inside ServerPoolSimulation) lives only in process memory
-- (poolGames in server.js), so a restart mid-match loses the
-- board and can strand a PLAYING match with LOCKED escrows
-- (CP59 / StrandedMatchTest). This migration gives the board
-- a durable home: one row per match, overwritten at every
-- board mutation site (match start, shot resolve, timeout
-- pass / forfeit refusal, cue-ball placement) by
-- BoardSnapshotService, best-effort and never awaited by
-- gameplay or money paths.
--
--   match_board_snapshots
--                  the latest rest-state snapshot of one
--                  match: balls + rotations, cue ball,
--                  potted balls, groups, openTable, current
--                  seat, ball-in-hand + zone, shot sequence,
--                  shot-ledger ids, timeout streaks and the
--                  last authoritative result, as one JSONB
--                  document (shape versioned inside it -
--                  see BoardSnapshotService SNAPSHOT_VERSION).
--                  shot_sequence is lifted out as a column so
--                  a stale write can never overwrite a newer
--                  board and part (b)'s restore/sweep can
--                  order rows without parsing JSONB.
--
-- Nothing reads this table yet: restore-on-rehydrate and the
-- stranded-match sweep are part (b), a separate wave. No
-- behaviour changes on restart in this wave.
--
-- Idempotent: every CREATE is IF NOT EXISTS, no INSERTs
-- (chain invariant), so a re-run is a no-op.
--
-- Deploy order: migrate before or with the code. Before
-- this migration runs, BoardSnapshotService writes meet
-- 42P01 and skip silently - a missing snapshot table must
-- never block or roll back a shot, a turn or a settlement.

CREATE TABLE IF NOT EXISTS match_board_snapshots (
    match_id UUID PRIMARY KEY
        CONSTRAINT match_board_snapshots_match_fk
        REFERENCES matches (id) ON DELETE CASCADE,

    -- The whole board document. Versioned inside
    -- ("version": 1); a reader that does not understand the
    -- version must refuse rather than guess.
    snapshot JSONB NOT NULL,

    -- PoolMatchState.shotSequence at capture time. The
    -- upsert refuses to move this backwards.
    shot_sequence INTEGER NOT NULL DEFAULT 0
        CONSTRAINT match_board_snapshots_shot_sequence_check
        CHECK (shot_sequence >= 0),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Part (b)'s stranded sweep discovers PLAYING matches whose
-- board is old (or absent); that scan is by age.
CREATE INDEX IF NOT EXISTS idx_match_board_snapshots_updated
    ON match_board_snapshots (updated_at);
