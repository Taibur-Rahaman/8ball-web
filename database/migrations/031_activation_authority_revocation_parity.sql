-- ============================================================
-- 031 - REVOCATION MEANS THE SAME THING ON EVERY LINK
-- ============================================================
--
-- CP243. The chain-integrity audit compared the four authority
-- tables against each other rather than reading each migration
-- on its own, and found that the two NEWEST links are weaker
-- than the oldest one. Nobody noticed because every checkpoint
-- was reviewed by itself, and by itself each looked complete.
--
-- ---- WHAT 025 AND 026 ALREADY DO ----
--
--   * a status of REVOKED requires BOTH `revoked_at` AND
--     `revoked_by`. Half a revocation is not a revocation: a
--     row that says REVOKED and cannot say who did it has lost
--     the only fact an investigation would want.
--
--   * a REVOKED authority CANNOT be resumed. CP239 wrote that
--     rule into `paa_provisioning_scope_is_frozen` in as many
--     words - "a revoked provisioning authority cannot be
--     resumed" - because taking a capability away has to stay
--     taken away.
--
-- ---- WHAT 028 AND 029 DO NOT ----
--
-- Both carry the same columns and neither carries either rule.
-- Measured, not assumed: their freeze triggers check holder,
-- scope, term and provenance and then fall through, and their
-- only status constraint is the three-value vocabulary. So on
-- the activation-operator and executor tables:
--
--   UPDATE ... SET status = 'REVOKED', revoked_at = now();
--        -> accepted, with no revoked_by. Who did it is gone.
--
--   UPDATE ... SET status = 'ACTIVE', revoked_at = NULL;
--        -> accepted. A capability that was deliberately taken
--           away is back, in one statement, with nothing in the
--           row to say it ever left.
--
-- The second is the one that matters. The chain refuses a
-- non-ACTIVE authority everywhere, so a revoked executor cannot
-- execute - but if the revocation can simply be undone then
-- revocation is a suggestion, and CP243's PHASE 11 promise that
-- "revocation propagates, nothing is cached" rests on a rule
-- that only the first two tables actually enforce.
--
-- ---- THIS MIGRATION CREATES NOTHING AND ACTIVATES NOTHING ----
--
-- No table, no row, no authority, no capability. Two CHECKs and
-- two clauses inside existing triggers, on tables that hold
-- zero production rows in every environment this repository can
-- reach. Nothing any service does today changes: neither
-- service has ever written a half-revocation or a resumption,
-- which is why the no-op backfills below match nothing.

BEGIN;


-- ------------------------------------------------------------
-- 1. A REVOCATION HAS TO SAY WHO, AND WHEN
-- ------------------------------------------------------------
--
-- The same shape and the same names 025 and 026 use, so the
-- four tables can be read as one rule instead of four.
--
-- The backfills exist to make the claim checkable rather than
-- to change anything: if either ever DID match a row, the ALTER
-- after it would fail and somebody would have to look at why a
-- half-recorded revocation exists.

UPDATE production_activation_authorities
    SET status = status
    WHERE false;

ALTER TABLE production_activation_authorities
    ADD CONSTRAINT pact_authority_revocation_agrees
    CHECK (
        (status = 'REVOKED')
        = (revoked_at IS NOT NULL AND revoked_by IS NOT NULL)
    );

ALTER TABLE production_activation_authorities
    ADD CONSTRAINT pact_authority_suspension_agrees
    CHECK (
        (status = 'SUSPENDED')
        = (suspended_at IS NOT NULL AND suspended_by IS NOT NULL)
    );


UPDATE production_activation_executor_authorities
    SET status = status
    WHERE false;

ALTER TABLE production_activation_executor_authorities
    ADD CONSTRAINT paexec_authority_revocation_agrees
    CHECK (
        (status = 'REVOKED')
        = (revoked_at IS NOT NULL AND revoked_by IS NOT NULL)
    );

ALTER TABLE production_activation_executor_authorities
    ADD CONSTRAINT paexec_authority_suspension_agrees
    CHECK (
        (status = 'SUSPENDED')
        = (suspended_at IS NOT NULL AND suspended_by IS NOT NULL)
    );


-- ------------------------------------------------------------
-- 2. AND A REVOCATION IS FINAL
-- ------------------------------------------------------------
--
-- Both functions are replaced whole rather than patched, so the
-- rule reads in one piece next to the rules it sits beside. The
-- existing clauses are unchanged, word for word; the new one is
-- the paragraph at the end, and it is CP239's, copied
-- deliberately.
--
-- SUSPENDED is still resumable. That is the point of having two
-- non-ACTIVE states: suspension is a pause somebody expects to
-- lift, revocation is not.

CREATE OR REPLACE FUNCTION production_activation_scope_is_frozen()
RETURNS TRIGGER AS $$
BEGIN

    IF NEW.user_id IS DISTINCT FROM OLD.user_id
        OR NEW.capability IS DISTINCT FROM OLD.capability
        OR NEW.environment IS DISTINCT FROM OLD.environment
        OR NEW.direction IS DISTINCT FROM OLD.direction
        OR NEW.network IS DISTINCT FROM OLD.network
        OR NEW.provider IS DISTINCT FROM OLD.provider
        OR NEW.granted_by IS DISTINCT FROM OLD.granted_by
        OR NEW.granted_at IS DISTINCT FROM OLD.granted_at
        OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
    THEN
        RAISE EXCEPTION
            'an activation authority''s holder, scope and term '
            'are immutable: issue a new grant'
            USING ERRCODE = 'restrict_violation';
    END IF;

    -- CP243. Revocation is terminal, exactly as it has been on
    -- the provisioning authority since CP239.
    IF OLD.status = 'REVOKED'
        AND NEW.status IS DISTINCT FROM 'REVOKED'
    THEN
        RAISE EXCEPTION
            'a revoked activation authority cannot be resumed'
            USING ERRCODE = 'restrict_violation';
    END IF;

    NEW.updated_at := now();
    RETURN NEW;

END;
$$ LANGUAGE plpgsql;


CREATE OR REPLACE FUNCTION production_executor_scope_is_frozen()
RETURNS TRIGGER AS $$
BEGIN

    IF NEW.user_id IS DISTINCT FROM OLD.user_id
        OR NEW.capability IS DISTINCT FROM OLD.capability
        OR NEW.environment IS DISTINCT FROM OLD.environment
        OR NEW.direction IS DISTINCT FROM OLD.direction
        OR NEW.network IS DISTINCT FROM OLD.network
        OR NEW.provider IS DISTINCT FROM OLD.provider
        OR NEW.granted_by IS DISTINCT FROM OLD.granted_by
        OR NEW.granted_at IS DISTINCT FROM OLD.granted_at
        OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
    THEN
        RAISE EXCEPTION
            'an executor authority''s holder, scope and term are '
            'immutable: issue a new grant'
            USING ERRCODE = 'restrict_violation';
    END IF;

    -- CP243. Revocation is terminal here too.
    IF OLD.status = 'REVOKED'
        AND NEW.status IS DISTINCT FROM 'REVOKED'
    THEN
        RAISE EXCEPTION
            'a revoked executor authority cannot be resumed'
            USING ERRCODE = 'restrict_violation';
    END IF;

    NEW.updated_at := now();
    RETURN NEW;

END;
$$ LANGUAGE plpgsql;


COMMENT ON CONSTRAINT pact_authority_revocation_agrees
    ON production_activation_authorities IS
    'CP243. Parity with 025 and 026: a status of REVOKED must '
    'carry both revoked_at and revoked_by. A row that says '
    'REVOKED and cannot say who did it has lost the fact an '
    'investigation would want.';

COMMENT ON CONSTRAINT paexec_authority_revocation_agrees
    ON production_activation_executor_authorities IS
    'CP243. The same rule as the other three authority tables, '
    'so revocation means one thing across the whole chain.';


COMMIT;
