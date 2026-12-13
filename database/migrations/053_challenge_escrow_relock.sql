-- 053: challenges - King of the Table re-lock: the challenge
-- escrow uniqueness must cover LOCKED rows only.
--
-- Migration 049 added escrows_unique_challenge_user on
-- (challenge_id, user_id) WHERE challenge_id IS NOT NULL,
-- mirroring the tournament side: one escrow per player per
-- challenge. That holds for DUEL and BRACKET - a player pays
-- once per challenge - but King of the Table re-locks the
-- champion's fee for EVERY defence (ChallengeService
-- _settleKing), so the second defence tried to INSERT a
-- second escrow row for the same (challenge, user) and died
-- on the unique index. On the memory store there is no such
-- index, so the WS1 memory tests never saw it; the first
-- Postgres-backed King run did (13 Dec 2026, rating
-- movement, plan P4).
--
-- The invariant that matters is one LIVE lock per player per
-- challenge, not one row ever: a SETTLED escrow is spent
-- money, and the next defence is a new lock. So the index
-- becomes partial on status = 'LOCKED'. Each defence keeps
-- its own row (the audit trail is preserved), and two live
-- locks for one player in one challenge are still impossible.
-- No money column changes; no existing row is touched.
-- Idempotent: both statements are IF EXISTS / IF NOT EXISTS,
-- so a re-run is a no-op.

DROP INDEX IF EXISTS escrows_unique_challenge_user;

CREATE UNIQUE INDEX IF NOT EXISTS escrows_unique_challenge_user
    ON escrows (challenge_id, user_id)
    WHERE challenge_id IS NOT NULL AND status = 'LOCKED';
