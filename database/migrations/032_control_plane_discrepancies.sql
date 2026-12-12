-- ============================================================
-- 032 - A FOURTH SUBJECT: THE CONTROL-PLANE ARTIFACT
-- ============================================================
--
-- CP245. CP244 established, by calling it, that the existing
-- discrepancy store cannot represent a control-plane finding:
-- its subjects are a wallet, a withdrawal and a CP233 approval
-- record, and a production approval authority is none of those.
-- CP244 recorded that as a gap and deliberately did not widen
-- anything. This is the widening, and it is the same shape
-- CP235 used when it hit the identical wall for approvals.
--
-- ---- WHAT THE MEASUREMENT SAID SHOULD EXIST ----
--
-- Nine findings were considered. Each was PROVOKED against a
-- migrated scratch database before being allowed into the
-- vocabulary, because a detector for something that cannot
-- happen is dead code pretending to be a safeguard.
--
-- SIX can happen, in two tiers:
--
--   OPERATIONAL - no bypass, no corruption, ordinary use
--     REVOKED_UPSTREAM   an artifact whose authority has since
--                        been revoked. Every `needs_*` trigger
--                        is BEFORE INSERT only, so nothing
--                        re-validates an artifact that was
--                        already written.
--     EXPIRED_UPSTREAM   the same by the clock. The term is
--                        frozen at grant, so expiry simply
--                        arrives.
--
--   BYPASS - reachable only with a structural guard absent:
--   a trigger disabled during a restore, a key dropped by a
--   bad migration, a row written around a service
--     MISSING_AUDIT      no trigger requires an audit row
--     SCOPE_DRIFT        child and parent on different rails
--     ACTOR_DRIFT        a separation-of-duties violation
--     BROKEN_CHAIN       an execution naming a different
--                        decision from its own handoff
--
-- THREE cannot happen and are NOT given a code:
--
--   ORPHAN_*                 every parent edge is a NOT NULL
--                            foreign key (23503/23001)
--   INVALID_TERMINAL_STATE   pah_reason_matches_state is a
--                            CHECK, and CHECKs hold on UPDATE
--                            too - and the table is append-only
--   DUPLICATE_LIVE_AUTHORITY the partial unique index (23505)
--
-- Shipping a seventh code that no query could ever populate
-- would make the vocabulary look thorough and make the system
-- less honest.
--
-- ---- THIS MIGRATION DETECTS NOTHING AND ACTIVATES NOTHING ----
--
-- It adds two columns, six type codes, one shape CHECK and one
-- resolving trigger to a REPORTING table. No authority, no
-- approval, no handoff, no execution, no rail.

BEGIN;


-- ------------------------------------------------------------
-- 1. The subject
-- ------------------------------------------------------------
--
-- ---- WHY THE KIND IS A COLUMN AND NOT FOUR COLUMNS ----
--
-- The subject of a control-plane finding is whichever artifact
-- is now wrong, and that is one of four tables. A single
-- foreign key cannot point at four tables, and four nullable
-- keys with a "exactly one is set" CHECK would be four columns
-- and a constraint to say what one pair already says.
--
-- So it is a pair: a kind from a closed list, and an id. What
-- that ordinarily costs is the thing a foreign key buys - an id
-- that names nothing is accepted - and section 3 below buys it
-- back with a trigger that resolves the pair. The result is
-- foreign-key integrity for a polymorphic subject, which is
-- what this column actually is.

ALTER TABLE reconciliation_discrepancies
    ADD COLUMN IF NOT EXISTS subject_control_plane_id UUID;

ALTER TABLE reconciliation_discrepancies
    ADD COLUMN IF NOT EXISTS
        subject_control_plane_kind VARCHAR(32);

ALTER TABLE reconciliation_discrepancies
    ADD CONSTRAINT reconciliation_discrepancies_cp_kind_check
    CHECK (
        subject_control_plane_kind IS NULL
        OR subject_control_plane_kind IN (
            'APPROVAL_AUTHORITY',
            'APPROVAL_DECISION',
            'ACTIVATION_HANDOFF',
            'ACTIVATION_EXECUTION')
    );


-- ------------------------------------------------------------
-- 2. Six codes, and the shape that goes with them
-- ------------------------------------------------------------
--
-- The same arrangement as CP235's: the TYPE names a category an
-- operator has a response to, and the existing `drift_code`
-- column carries nothing here - a control-plane finding's
-- precision is in its type, not in a second vocabulary.

ALTER TABLE reconciliation_discrepancies
    DROP CONSTRAINT IF EXISTS
        reconciliation_discrepancies_type_check;

ALTER TABLE reconciliation_discrepancies
    ADD CONSTRAINT reconciliation_discrepancies_type_check
    CHECK (discrepancy_type IN (

        -- ---- CP186's five ledger codes, unchanged ----
        'AVAILABLE_MISMATCH',
        'LOCKED_MISMATCH',
        'LEDGER_CHAIN_BREAK',
        'MALFORMED_LEDGER_ROW',
        'ORPHAN_LEDGER_ROWS',

        -- ---- CP235's ten approval categories, unchanged ----
        'APPROVAL_AUDIT_INTEGRITY',
        'APPROVAL_EVIDENCE_DRIFT',
        'APPROVAL_NETWORK_DRIFT',
        'APPROVAL_VALIDATOR_DRIFT',
        'APPROVAL_PROVIDER_DRIFT',
        'APPROVAL_COMPLIANCE_DRIFT',
        'APPROVAL_COMMERCIAL_DRIFT',
        'APPROVAL_OPERATIONS_DRIFT',
        'APPROVAL_AUTHORITY_DRIFT',
        'APPROVAL_LIFECYCLE',

        -- ---- CP245's six control-plane categories ----
        --
        -- OPERATIONAL: an artifact that was correct when it was
        -- written and is no longer usable. Not corruption.
        'CONTROL_PLANE_REVOKED_UPSTREAM',
        'CONTROL_PLANE_EXPIRED_UPSTREAM',

        -- BYPASS: an artifact that could not have been written
        -- by a service at all. Something wrote around a guard.
        'CONTROL_PLANE_MISSING_AUDIT',
        'CONTROL_PLANE_SCOPE_DRIFT',
        'CONTROL_PLANE_ACTOR_DRIFT',
        'CONTROL_PLANE_BROKEN_CHAIN'
    ));


-- ---- THE THREE SHAPES STAY MUTUALLY EXCLUSIVE ----
--
-- 023 made ledger and approval findings tell themselves apart
-- from their subject columns alone. A third shape has to keep
-- that property or a reader loses it for all three.

ALTER TABLE reconciliation_discrepancies
    DROP CONSTRAINT IF EXISTS
        reconciliation_discrepancies_approval_shape;

ALTER TABLE reconciliation_discrepancies
    ADD CONSTRAINT reconciliation_discrepancies_approval_shape
    CHECK (
        (
            discrepancy_type LIKE 'APPROVAL\_%'
            AND subject_approval_id IS NOT NULL
            AND drift_code IS NOT NULL
            AND drift_direction IS NOT NULL
            AND subject_control_plane_id IS NULL
            AND subject_control_plane_kind IS NULL
        )
        OR (
            discrepancy_type LIKE 'CONTROL\_PLANE\_%'
            AND subject_control_plane_id IS NOT NULL
            AND subject_control_plane_kind IS NOT NULL
            AND subject_approval_id IS NULL
            AND drift_code IS NULL
            AND drift_direction IS NULL
            AND subject_user_id IS NULL
            AND subject_withdrawal_id IS NULL
        )
        OR (
            discrepancy_type NOT LIKE 'APPROVAL\_%'
            AND discrepancy_type NOT LIKE 'CONTROL\_PLANE\_%'
            AND subject_approval_id IS NULL
            AND drift_code IS NULL
            AND drift_direction IS NULL
            AND subject_control_plane_id IS NULL
            AND subject_control_plane_kind IS NULL
        )
    );


-- ------------------------------------------------------------
-- 3. The polymorphic subject, resolved
-- ------------------------------------------------------------
--
-- What a foreign key would have given, given by a trigger
-- because the target depends on the kind. An id that names no
-- row is refused, exactly as 23503 would refuse it.
--
-- This is safe to demand because every finding this vocabulary
-- can carry names an artifact that EXISTS - the problem is its
-- parent, its audit, its scope or its actors, never its own
-- absence. The three findings that would have named a missing
-- row are the three that section 0 above shows cannot happen.

CREATE OR REPLACE FUNCTION reconciliation_cp_subject_resolves()
RETURNS TRIGGER AS $$
DECLARE
    found BOOLEAN;
BEGIN

    IF NEW.subject_control_plane_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF NEW.subject_control_plane_kind = 'APPROVAL_AUTHORITY' THEN
        SELECT EXISTS (
            SELECT 1 FROM production_approval_authorities
            WHERE id = NEW.subject_control_plane_id) INTO found;

    ELSIF NEW.subject_control_plane_kind = 'APPROVAL_DECISION'
    THEN
        SELECT EXISTS (
            SELECT 1 FROM production_approval_decisions
            WHERE id = NEW.subject_control_plane_id) INTO found;

    ELSIF NEW.subject_control_plane_kind = 'ACTIVATION_HANDOFF'
    THEN
        SELECT EXISTS (
            SELECT 1 FROM production_activation_handoffs
            WHERE id = NEW.subject_control_plane_id) INTO found;

    ELSIF NEW.subject_control_plane_kind = 'ACTIVATION_EXECUTION'
    THEN
        SELECT EXISTS (
            SELECT 1 FROM production_activation_executions
            WHERE id = NEW.subject_control_plane_id) INTO found;

    ELSE
        RAISE EXCEPTION
            'unknown control-plane subject kind'
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF NOT found THEN
        RAISE EXCEPTION
            'the control-plane subject names no such artifact'
            USING ERRCODE = 'restrict_violation';
    END IF;

    RETURN NEW;

END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS reconciliation_cp_subject_exists
    ON reconciliation_discrepancies;

CREATE TRIGGER reconciliation_cp_subject_exists
    BEFORE INSERT ON reconciliation_discrepancies
    FOR EACH ROW
    EXECUTE FUNCTION reconciliation_cp_subject_resolves();


-- ------------------------------------------------------------
-- 4. The operator's queue, by subject
-- ------------------------------------------------------------
--
-- The same index CP235 added for approvals: an operator asking
-- "what is open against this artifact" should not scan.

CREATE INDEX IF NOT EXISTS
    idx_reconciliation_discrepancies_control_plane
    ON reconciliation_discrepancies (
        subject_control_plane_kind, subject_control_plane_id)
    WHERE subject_control_plane_id IS NOT NULL;


COMMENT ON COLUMN
    reconciliation_discrepancies.subject_control_plane_id IS
    'CP245. The control-plane artifact a finding is about. '
    'Polymorphic across four tables, so it carries no foreign '
    'key - reconciliation_cp_subject_exists resolves the pair '
    'instead, and refuses an id that names nothing.';

COMMENT ON COLUMN
    reconciliation_discrepancies.subject_control_plane_kind IS
    'CP245. Which of the four lifecycle tables the id is in. '
    'CHECK-constrained to a closed list so the pair is always '
    'resolvable.';


COMMIT;
