-- ============================================================
-- 014 - A CANCELLED WITHDRAWAL MAY KEEP ITS DESTINATION
-- ============================================================
--
-- CP182a. One constraint is dropped and nothing else changes.
--
-- ---- THE CONTRADICTION THIS REMOVES ----
--
-- 013 section 4 wrote:
--
--     CHECK (status <> 'CANCELLED' OR destination_id IS NULL)
--
-- and it was right for the table as it stood, because nothing
-- wrote destination_id at all. The moment a reservation carries
-- one, it becomes a trap:
--
--     RESERVED   (destination_id = X)   -> legal
--     CANCELLED  (destination_id = X)   -> REFUSED, 23514
--
-- and the refusal lands on the ONE path that gives a player
-- their money back. WithdrawalSettlementService stamps
-- released_at and sets status; it does not clear destination_id,
-- and no code in this repository does. So the check violation
-- would propagate out of transitionWithdrawal, past
-- WithdrawalCancellationAdapter - which rethrows what it does not
-- recognise rather than guessing a status - and reach the route's
-- catch as a 500, with the funds still LOCKED.
--
-- DEPLOYMENT.md states the principle that makes this
-- unacceptable: "Gating the way back would strand the exact
-- funds the refusal protects." A constraint that does it by
-- accident is no better than a gate that does it on purpose.
--
-- ---- WHY DROPPING IS THE RIGHT DIRECTION ----
--
-- The alternative is to clear destination_id on cancellation.
-- That is worse in both directions: it destroys the record of
-- where a payout was aimed, which is the audit fact the
-- destination table exists to hold, and it makes cancellation
-- the only writer of a column that is otherwise immutable.
--
-- destination_id means "the destination selected for this
-- withdrawal". It has never meant "a payout was sent". Those are
-- different claims and 013 section 4 conflated them.
--
-- ---- WHAT STILL PREVENTS THE DANGEROUS ROW ----
--
-- The property worth protecting is that a CANCELLED row never
-- reached a rail. That is 012 section 10, and it is untouched:
--
--     CONSTRAINT withdrawals_cancelled_never_sent
--     CHECK (status <> 'CANCELLED'
--            OR (provider_tx_id IS NULL AND submitted_at IS NULL))
--
-- Two independent facts make that sufficient rather than merely
-- present, and both were checked before this file was written:
--
--   1. CANCELLED is reachable ONLY from RESERVED. The transition
--      table in WithdrawalStateMachine.js lists RESERVED ->
--      [SUBMITTING, CANCELLED] and SUBMITTING -> [SUBMITTED,
--      FAILED, REVIEW_REQUIRED]. SUBMITTING -> CANCELLED is
--      absent, and named in that file's own list of deliberate
--      omissions.
--
--   2. A RESERVED row has never been offered to a rail. Nothing
--      calls submit(); resolveProvider() returns the refusal
--      while WITHDRAWAL_SEND_IMPLEMENTED is false; and the only
--      state that would precede a send is SUBMITTING, which
--      cancellation cannot reach.
--
-- So the invariant "cancelled means never submitted" survives
-- this migration intact. What does not survive is the stronger
-- and mistaken claim that a cancelled withdrawal was never
-- AIMED anywhere.
--
-- ---- WHAT THIS MIGRATION DELIBERATELY DOES NOT DO ----
--
-- It does not make destination_id NOT NULL. 013 section 3
-- already recorded why, and it is still true: every withdrawal
-- created before that migration has no destination and never
-- could have had one.
--
-- It does not write, clear or backfill a single row. No
-- historical destination is fabricated - there is no honest
-- value to invent, because nobody chose one.
--
-- It does not add a replacement constraint. A weaker version of
-- the same conflation would be the same bug with a longer fuse.
--
-- It does not choose a network, add an API, touch
-- reserveWithdrawal, or alter any other constraint. The
-- withdrawal creation gate stays closed and no payout becomes
-- possible because of this file.
--
-- ---- FORWARD-ONLY ----
--
-- 013 is not edited. DROP CONSTRAINT IF EXISTS is idempotent and
-- succeeds on a database that never had the constraint, so this
-- runs cleanly against a fresh scratch database and against one
-- that has already applied 013.

BEGIN;


-- ------------------------------------------------------------
-- 1. Drop the constraint, and only that
-- ------------------------------------------------------------

ALTER TABLE withdrawals
    DROP CONSTRAINT IF EXISTS withdrawals_cancelled_has_no_destination;


-- ------------------------------------------------------------
-- 2. Say so on the column
-- ------------------------------------------------------------
--
-- 013 left destination_id uncommented because the rule lived in
-- a constraint. The rule is now the absence of one, and an
-- absence cannot be read out of a schema dump - so it is
-- recorded here instead, where \d+ will show it.

COMMENT ON COLUMN withdrawals.destination_id IS
    'The destination selected for this withdrawal. Immutable '
    'once set and retained for the life of the row, including '
    'after CANCELLED - it records where a payout WOULD have '
    'gone, never that one was sent. That a cancelled withdrawal '
    'never reached a rail is withdrawals_cancelled_never_sent '
    '(012 section 10), which this does not affect. NULL on every '
    'row created before migration 013, and still nullable: no '
    'historical destination exists to backfill.';


COMMIT;
