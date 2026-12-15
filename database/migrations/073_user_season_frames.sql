-- 073: season tier-frame reward persistence (Wave 14,
-- 2026-12-15).
--
-- Until now SeasonService.rewardForTier() named a frame
-- ("frame-<tier>") and SeasonRolloverJob recorded it only on
-- the per-player result it returns: no storage, so the frame
-- a finisher earned vanished with the job run while the
-- SeasonsView reward text promised it. This table is the
-- durable record, one row per player per season.
--
--   user_season_frames
--                  UNIQUE(user_id, season_id): one frame per
--                  season, granted idempotently by the
--                  rollover on both its PAID and
--                  ALREADY_PAID paths (ON CONFLICT DO
--                  NOTHING), so a re-run never grants twice
--                  and never overwrites the finishing tier's
--                  frame with the reset-rating tier's.
--                  frame_id is the reward table's id
--                  (frame-bronze / -silver / -gold /
--                  -diamond); the CHECK only pins the id
--                  shape, so a future tier needs no
--                  migration (061's rule for badges).
--                  granted_at is when the row landed (a
--                  backfilled pre-073 season stamps the
--                  re-run, not the original finish).
--
-- Cosmetic only: nothing in the game reads this table, and
-- there is deliberately no equipped/featured column - equip
-- design is Sir's, not invented here. No INSERTs (chain
-- invariant): seasons paid before this migration backfill
-- through the rollover's ALREADY_PAID path on its next run.
--
-- Idempotent: IF NOT EXISTS throughout.

CREATE TABLE IF NOT EXISTS user_season_frames (
    user_id UUID NOT NULL
        CONSTRAINT user_season_frames_user_fk
        REFERENCES users (id),

    season_id TEXT NOT NULL
        CONSTRAINT user_season_frames_season_check
        CHECK (season_id ~ '^\d{4}-(0[1-9]|1[0-2])$'),

    frame_id TEXT NOT NULL
        CONSTRAINT user_season_frames_frame_id_check
        CHECK (frame_id ~ '^[a-z0-9-]{1,48}$'),

    granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT user_season_frames_once
        UNIQUE (user_id, season_id)
);

CREATE INDEX IF NOT EXISTS idx_user_season_frames_user
    ON user_season_frames (user_id, granted_at DESC);

COMMENT ON TABLE user_season_frames IS
    'Season tier-frame rewards, one per player per season (UNIQUE(user_id, season_id)). Granted idempotently by SeasonRolloverJob; cosmetic only, no equip state.';
