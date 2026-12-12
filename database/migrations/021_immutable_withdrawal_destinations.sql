-- ============================================================
-- 021 - A WITHDRAWAL DESTINATION IS IMMUTABLE
-- ============================================================
--
-- CP220. migration 013 created withdrawal_destinations with the
-- INTENT that a record is immutable: the service only ever inserts
-- one or sets archived_at, and withdrawals reference it by id
-- rather than copying the address.
--
-- The schema did not enforce that intent. Nothing stopped
--
--   UPDATE withdrawal_destinations SET address = '<attacker>';
--
-- and because `withdrawals` carries NO address or network of its
-- own - only destination_id - the payout target of an
-- already-reserved withdrawal was whatever the destination row
-- said at payout time. A single UPDATE would have redirected money
-- the user had already committed, with no state change on the
-- withdrawal and nothing in its history to show it.
--
-- ---- WHY A TRIGGER AND NOT A SNAPSHOT COLUMN ----
--
-- The alternative was copying address and network onto the
-- withdrawal at reservation. That stores a second copy of the
-- address for every withdrawal - CP220 asks explicitly not to keep
-- more address copies than necessary - and it leaves the
-- destination still mutable, so the two would simply be able to
-- disagree.
--
-- Freezing the record instead means destination_id is a stable
-- pointer to a row that cannot change. No copy is needed, and
-- there is one place the payout address can ever have come from.
--
-- ---- ARCHIVING STAYS LEGAL ----
--
-- archived_at is the one column an UPDATE may set, and it is how a
-- user retires a destination. Archiving does not alter where a
-- prior withdrawal would send: the row keeps its address and
-- network, it simply leaves the active set. A live withdrawal
-- pointing at an archived destination is therefore unharmed, and
-- reconciliation can still read it.
--
-- Un-archiving is refused as well. Reviving a retired destination
-- would let the unique index on (user_id, network, address) be
-- worked around, and "retired" is a decision, not a toggle.

BEGIN;

CREATE OR REPLACE FUNCTION refuse_destination_mutation()
RETURNS TRIGGER AS $$
BEGIN

    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
        RAISE EXCEPTION
            'withdrawal_destinations.user_id is immutable'
            USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.network IS DISTINCT FROM OLD.network THEN
        RAISE EXCEPTION
            'withdrawal_destinations.network is immutable'
            USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.asset IS DISTINCT FROM OLD.asset THEN
        RAISE EXCEPTION
            'withdrawal_destinations.asset is immutable'
            USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.address IS DISTINCT FROM OLD.address THEN
        RAISE EXCEPTION
            'withdrawal_destinations.address is immutable'
            USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.id IS DISTINCT FROM OLD.id THEN
        RAISE EXCEPTION
            'withdrawal_destinations.id is immutable'
            USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION
            'withdrawal_destinations.created_at is immutable'
            USING ERRCODE = 'check_violation';
    END IF;

    -- Archiving is permitted. Un-archiving is not.
    IF OLD.archived_at IS NOT NULL
       AND NEW.archived_at IS DISTINCT FROM OLD.archived_at THEN
        RAISE EXCEPTION
            'withdrawal_destinations.archived_at cannot be changed '
            'once set'
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;

END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS trg_destination_immutable
    ON withdrawal_destinations;

CREATE TRIGGER trg_destination_immutable
    BEFORE UPDATE ON withdrawal_destinations
    FOR EACH ROW
    EXECUTE FUNCTION refuse_destination_mutation();


-- ------------------------------------------------------------
-- And a destination cannot be deleted out from under a withdrawal
-- ------------------------------------------------------------
--
-- The FK from withdrawals.destination_id already refuses a DELETE
-- while a withdrawal references it - that is the default NO ACTION
-- and it is correct. Stated here as a comment rather than
-- re-created, because adding a second constraint that says the
-- same thing would make a future reader wonder which one is load
-- bearing.


COMMIT;
