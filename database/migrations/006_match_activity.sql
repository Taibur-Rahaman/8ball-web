-- ============================================================
-- 006 - MATCH ACTIVITY TIMESTAMP
-- ============================================================
--
-- When the server process dies ungracefully - SIGKILL, OOM, a
-- crash, power loss - a PLAYING match loses its in-memory board
-- and nothing can resume it. The abandonment sweep will not
-- touch it either, because that path requires match_players.
-- left_at, and no disconnect handler ran to write one.
--
-- The result is both stakes frozen in LOCKED escrow with no
-- terminal path. Phase 6R found it; Phase 6S-A confirmed it is
-- reachable only from UNGRACEFUL termination, because a normal
-- SIGTERM shutdown disconnects sockets before closing the pool
-- and therefore does write left_at.
--
-- ---- WHY A TIMESTAMP AND NOT started_at ----
-- Recovering such a match needs a signal for "nothing has
-- happened here for a long time". started_at cannot supply it:
-- it measures how OLD a match is, not how IDLE. A legitimate
-- three-hour game and a match stranded three hours ago are
-- indistinguishable by started_at, and voiding on age alone
-- would refund two players who were still playing.
--
-- last_activity_at measures idleness directly, and is written
-- only when the SERVER resolves a shot - never when a client
-- merely sends a message. See server.js.
--
-- ---- NULLABLE ON PURPOSE ----
-- Every match that exists today predates this column and will
-- have NULL. That is meaningful rather than missing: a match
-- with no activity yet has simply not had a shot resolved. The
-- reconciliation added in a later phase reads
-- COALESCE(last_activity_at, started_at), so an untouched row
-- degrades to the start time rather than to "infinitely idle".
--
-- Backfilling would be wrong. Setting it to NOW() for existing
-- rows would claim activity that never happened; setting it to
-- started_at would erase the distinction this column exists to
-- make.
--
-- ---- THIS MIGRATION ADDS NO BEHAVIOUR ----
-- Nothing reads the column yet. Phase 6S-C only instruments; the
-- reconciliation that consumes it is a separate, later change.
-- Applying this on its own is inert and safe.

ALTER TABLE matches
    ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ;


-- ---- PARTIAL INDEX ----
--
-- Reconciliation will only ever ask about PLAYING matches, and
-- PLAYING is a tiny fraction of the table - every finished match
-- lives there forever. A partial index stays small no matter how
-- large `matches` grows, and does not have to be maintained for
-- the FINISHED and CANCELLED rows that will never be scanned.
--
-- The (status, last_activity_at) order matches how the predicate
-- will read: equality on status, then a range on the timestamp.

CREATE INDEX IF NOT EXISTS idx_matches_playing_activity
    ON matches (status, last_activity_at)
    WHERE status = 'PLAYING';
