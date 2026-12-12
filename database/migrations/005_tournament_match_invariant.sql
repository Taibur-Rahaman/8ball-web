-- ============================================================
-- 005 - TOURNAMENT MATCH INVARIANT
-- ============================================================
--
-- A bracket match carries no stake of its own. The entry fee was
-- locked into the tournament's pooled escrow at registration, so
-- a match belonging to a tournament must have entry_fee = 0 and
-- must never acquire a match escrow.
--
-- MatchSettlementService already refuses to move money on such a
-- match, but that is a code path. This is the database saying
-- the same thing, so a future writer - a migration, a fixture, a
-- script, a bug - cannot create a paid tournament match at all.
--
-- ---- SAFE FOR EXISTING ROWS ----
-- Every match that exists today has tournament_id NULL, because
-- the column was only added in 004 and nothing writes it yet.
-- The CHECK is therefore vacuously true for all of them and the
-- ALTER cannot fail on existing data.
--
-- The constraint is added NOT VALID first and validated
-- separately. On a large table that avoids holding an ACCESS
-- EXCLUSIVE lock for the length of a full scan; here the table
-- is small, but the pattern is correct and costs nothing.

ALTER TABLE matches
    DROP CONSTRAINT IF EXISTS matches_tournament_is_free;

ALTER TABLE matches
    ADD CONSTRAINT matches_tournament_is_free CHECK (
        tournament_id IS NULL OR entry_fee = 0
    ) NOT VALID;

ALTER TABLE matches
    VALIDATE CONSTRAINT matches_tournament_is_free;

-- ------------------------------------------------------------
-- A tournament match may not hold a match escrow
-- ------------------------------------------------------------
--
-- The mirror of the rule above, from the escrow side. escrows
-- already carries escrows_single_owner, which stops a row naming
-- both a match and a tournament; this stops the subtler case of
-- a match escrow whose MATCH belongs to a tournament.
--
-- Expressed as a trigger because a CHECK cannot reference
-- another table. Deliberately minimal: it raises, it never
-- rewrites, and it runs only on insert or update of match_id.

CREATE OR REPLACE FUNCTION escrow_rejects_tournament_match()
RETURNS TRIGGER AS $$
BEGIN

    IF NEW.match_id IS NOT NULL THEN

        IF EXISTS (
            SELECT 1
            FROM matches m
            WHERE m.id = NEW.match_id
            AND m.tournament_id IS NOT NULL
        ) THEN

            RAISE EXCEPTION
                'Match % belongs to a tournament and cannot hold '
                'a match escrow; the entry fee lives in the '
                'tournament pool.',
                NEW.match_id
                USING ERRCODE = 'check_violation';

        END IF;

    END IF;

    RETURN NEW;

END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS escrows_reject_tournament_match
    ON escrows;

CREATE TRIGGER escrows_reject_tournament_match
    BEFORE INSERT OR UPDATE OF match_id ON escrows
    FOR EACH ROW
    EXECUTE FUNCTION escrow_rejects_tournament_match();
