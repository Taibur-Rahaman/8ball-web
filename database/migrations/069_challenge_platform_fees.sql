-- 069: challenge settlements join platform_fees (Wave 6
-- follow-up, 2026-12-15).
--
-- 037 created platform_fees for MATCH and TOURNAMENT only, so
-- the fee retained at a challenge settlement (DUEL / KING /
-- BRACKET / no-show - all settle through
-- PostgresChallengeStore.settleToWinner) left the player
-- ledger with no platform_fees row: wallets + platform_fees
-- + escrows stopped equalling deposits by exactly the
-- retained challenge fees. Wave 6 hooked affiliate rake
-- attribution against that retained amount and flagged the
-- missing row; this migration is the schema half of closing
-- it.
--
-- This file does ONE thing: widen the source_kind CHECK so
-- 'CHALLENGE' rows are legal. No column, index or data
-- change - the existing UNIQUE (source_kind, source_id)
-- index is the idempotency guard the challenge insert
-- conflicts against (source_id is the winner's escrow id,
-- one per settlement, so King defences under one challenge
-- id do not collapse into one another; see settleToWinner).
--
-- Idempotent and safe pre-037, following 059/064/065's
-- pattern: guarded on platform_fees existing, constraint
-- dropped by name and re-added. Re-running replaces the
-- constraint with itself. Existing MATCH/TOURNAMENT rows
-- satisfy the widened CHECK, so the re-add cannot fail on
-- data that was legal before.

DO $$
BEGIN
    IF to_regclass('public.platform_fees') IS NOT NULL THEN
        ALTER TABLE platform_fees
            DROP CONSTRAINT IF EXISTS platform_fees_kind_check;
        ALTER TABLE platform_fees
            ADD CONSTRAINT platform_fees_kind_check
            CHECK (source_kind IN ('MATCH', 'TOURNAMENT',
                                    'CHALLENGE'));
    END IF;
END $$;
