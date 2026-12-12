-- ============================================================
-- 035 - DEPOSIT INCIDENT USER EVIDENCE: NO FOREIGN KEY
-- ============================================================
--
-- Owner decision D9. Removes exactly three foreign keys from
-- deposit_incidents, and nothing else:
--
--   deposit_incidents_affected_user_fk   (affected_user_id)
--   deposit_incidents_event_user_fk      (event_user_id)
--   deposit_incidents_intent_user_fk     (intent_user_id)
--
-- ---- WHY ----
--
-- 034 made these three columns foreign keys to users (id). But the
-- tables an incident is ABOUT do not: payment_events.user_id (008)
-- and wallet_transactions.user_id (002) deliberately carry NO foreign
-- key, because the repository already holds rows that name users that
-- do not exist (see 000_baseline_users.sql). A finding about such a
-- row - money credited to a user who is not in users - is exactly the
-- kind of incident that must be recorded, and with the foreign key an
-- INSERT of it fails with 23503 and the incident is lost.
--
-- These columns are EVIDENCE of who the source rows named, never
-- identity (they are not part of the incident key), so they are kept
-- as plain UUIDs: the value the source row held is preserved exactly,
-- whether or not that user still exists.
--
-- ---- WHAT THIS DOES NOT CHANGE ----
--
-- The three UUID columns and every value in them; every CHECK
-- constraint (including deposit_incidents_user_evidence_shape, which
-- still requires both users for a DEPOSIT_USER_MISMATCH); the subject
-- foreign keys (event, ledger, intent); the recurrence foreign key;
-- the OPERATOR foreign keys (acknowledged_by, resolved_by and
-- deposit_incident_audit.actor_id - an operator is an authenticated
-- user and must exist); every index, trigger, status rule and the
-- append-only audit table.
--
-- ---- FAILS LOUDLY ----
--
-- Before dropping anything, each of the three constraints must exist
-- and must be exactly what 034 created: a foreign key on that one
-- column, referencing users (id), with NO ACTION on update and delete.
-- Any other state - a constraint already gone, renamed, redefined or
-- covering other columns - raises an exception and the whole migration
-- rolls back, rather than guessing. There is deliberately no
-- IF EXISTS: this migration is applied once, by migrate.js, and a
-- schema that is not the one 034 left is a fact to stop on.

BEGIN;

DO $$
DECLARE
    expected RECORD;
    found_count INTEGER;
BEGIN

    FOR expected IN
        SELECT *
        FROM (VALUES
            ('deposit_incidents_affected_user_fk', 'affected_user_id'),
            ('deposit_incidents_event_user_fk',    'event_user_id'),
            ('deposit_incidents_intent_user_fk',   'intent_user_id')
        ) AS v(constraint_name, column_name)
    LOOP

        SELECT COUNT(*)
        INTO found_count
        FROM pg_constraint c
        JOIN pg_attribute src
          ON src.attrelid = c.conrelid
         AND src.attnum = c.conkey[1]
        JOIN pg_attribute dst
          ON dst.attrelid = c.confrelid
         AND dst.attnum = c.confkey[1]
        WHERE c.conname = expected.constraint_name
        AND c.conrelid = 'public.deposit_incidents'::regclass
        AND c.contype = 'f'
        AND c.confrelid = 'public.users'::regclass
        AND array_length(c.conkey, 1) = 1
        AND array_length(c.confkey, 1) = 1
        AND src.attname = expected.column_name
        AND dst.attname = 'id'
        AND c.confdeltype = 'a'
        AND c.confupdtype = 'a';

        IF found_count <> 1 THEN

            RAISE EXCEPTION
                '035: expected foreign key % on deposit_incidents(%) -> users(id) with NO ACTION, found none; refusing to continue',
                expected.constraint_name, expected.column_name
                USING ERRCODE = 'invalid_schema_definition';

        END IF;

    END LOOP;

END;
$$;


ALTER TABLE deposit_incidents
    DROP CONSTRAINT deposit_incidents_affected_user_fk;

ALTER TABLE deposit_incidents
    DROP CONSTRAINT deposit_incidents_event_user_fk;

ALTER TABLE deposit_incidents
    DROP CONSTRAINT deposit_incidents_intent_user_fk;


COMMENT ON COLUMN deposit_incidents.affected_user_id IS
    'Evidence, never identity. A plain UUID copied from the source row, '
    'with NO foreign key (035): the source tables carry none either, and '
    'an incident about an orphaned user must still be recordable. For a '
    'double credit it is at most one of the users involved (a sample).';

COMMENT ON COLUMN deposit_incidents.event_user_id IS
    'Evidence, never identity: the user the payment event named, kept '
    'as a plain UUID with NO foreign key (035). Set only for '
    'DEPOSIT_USER_MISMATCH.';

COMMENT ON COLUMN deposit_incidents.intent_user_id IS
    'Evidence, never identity: the user the deposit intent named, kept '
    'as a plain UUID with NO foreign key (035). Set only for '
    'DEPOSIT_USER_MISMATCH.';


COMMIT;
