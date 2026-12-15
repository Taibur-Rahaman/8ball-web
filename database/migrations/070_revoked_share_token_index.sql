-- 070: revoked-arm index for the share-token sweeper, plus
-- the stale platform_fees table comment (Wave 8 maintenance,
-- 2026-12-15).
--
-- Two independent, migration-safe housekeeping items. No
-- column, constraint or data change; no INSERTs (chain
-- invariant). Idempotent, and safe before 068 / 037 in the
-- pattern 069 established: each half is guarded on its table
-- existing, so a database that has not reached those
-- migrations yet simply skips the half that does not apply.
--
-- ---- 1. replay_share_tokens revoked index ----
--
-- 068 indexed the sweeper's EXPIRED arm
-- (replay_share_tokens_expiry_idx on expires_at WHERE
-- revoked_at IS NULL) but left the REVOKED arm unindexed:
-- its partial indexes exclude revoked rows by construction.
-- The Wave 7 sweeper (server/jobs/ShareTokenSweeperJob.js)
-- therefore runs its revoked arm -
--
--     WHERE revoked_at IS NOT NULL
--       AND revoked_at <= $1
--     ORDER BY revoked_at ASC
--     LIMIT $2
--
-- as a bounded scan, and its header names this index as the
-- future migration if link volume ever makes it matter.
-- This is that migration, taken while the table is still
-- small: the partial index below matches the arm's predicate
-- exactly (revoked rows only, oldest first), so Postgres
-- walks it the way the expired arm walks the expiry index,
-- and live rows - the overwhelming majority - cost the
-- index nothing.
--
-- Plain CREATE INDEX, not CONCURRENTLY: the migration
-- runner sends each file as one statement batch (an implicit
-- transaction), where CONCURRENTLY is illegal, and this
-- table holds one row per minted share link, so the brief
-- write lock is not a concern at this scale. IF NOT EXISTS
-- makes a re-run a no-op.

DO $$
BEGIN
    IF to_regclass('public.replay_share_tokens') IS NOT NULL THEN
        EXECUTE 'CREATE INDEX IF NOT EXISTS '
            || 'replay_share_tokens_revoked_idx '
            || 'ON replay_share_tokens (revoked_at) '
            || 'WHERE revoked_at IS NOT NULL';
    END IF;
END $$;

-- ---- 2. platform_fees comment ----
--
-- 037's COMMENT ON TABLE says "One row per match or
-- tournament." 069 widened the source_kind CHECK to admit
-- CHALLENGE rows (keyed by the winner's escrow id), so the
-- comment has been stale since. 037 itself is NOT edited:
-- it is an applied migration, and rewriting history would
-- make the file disagree with every database that ran it.
-- Replacing a table comment is metadata only - no row,
-- constraint or index is touched, and no reader depends on
-- the text - so correcting it here is migration-safe.
-- Re-running sets the same comment again.

DO $$
BEGIN
    IF to_regclass('public.platform_fees') IS NOT NULL THEN
        EXECUTE 'COMMENT ON TABLE platform_fees IS '
            || quote_literal(
                'Platform share taken at settlement. '
                || 'One row per match, tournament or '
                || 'challenge settlement; a CHALLENGE '
                || 'row is keyed by the winner''s escrow '
                || 'id (069).');
    END IF;
END $$;
