-- ============================================================
-- 024 - RESOLUTION REASON
-- ============================================================
--
-- CP236. Why a discrepancy was closed, in a vocabulary that can
-- be counted.
--
-- ---- WHY A NOTE WAS NOT ENOUGH ----
--
-- CP187 records `resolution_note`, free text, and that column
-- stays exactly as it is: prose is how an operator explains a
-- particular case, and nothing here replaces it.
--
-- What prose cannot do is answer a question about the WORKFLOW.
-- "How many licensing findings were closed as false positives
-- last quarter" is the question that catches a review process
-- quietly going wrong - an operator under pressure closing real
-- drift as noise - and no amount of grepping free text answers
-- it reliably.
--
-- ---- IT IS NOT AN AUTHORIZATION MECHANISM ----
--
-- Stated because the brief warns about exactly this: a
-- free-form machine-readable field becoming the thing some
-- future code branches on. This column records WHY A REPORT WAS
-- CLOSED. Nothing reads it to decide whether anything may
-- happen, and the vocabulary deliberately contains no value
-- that could be mistaken for a production decision.
--
-- There is no APPROVED, ACCEPTED, AUTHORIZED, WAIVED or
-- SIGNED_OFF. Each of those would read, to the next person, as a
-- decision an operator is not entitled to make - and CP232's
-- approval capability is still absent from the operator
-- vocabulary, so no operator is entitled to make one.
--
-- ---- IT EXTENDS 016. AGAIN. ----
--
-- One column on the table that already holds every discrepancy,
-- with a CHECK. No new table, no new trigger, no second review
-- framework - the same decision migration 023 made and for the
-- same reason.

BEGIN;


-- ------------------------------------------------------------
-- 1. The reason
-- ------------------------------------------------------------
--
-- Nullable, and deliberately so.
--
-- Every row written before this migration has no reason and
-- cannot acquire one - backfilling a value nobody chose would be
-- inventing a review decision. A ledger finding does not need
-- one either: CP189's workflow is unchanged by this checkpoint.
--
-- The requirement is applied where it belongs - in the
-- application, for APPROVAL_* findings being RESOLVED - rather
-- than as a NOT NULL that would refuse every historical row and
-- every ledger close.

ALTER TABLE reconciliation_discrepancies
    ADD COLUMN IF NOT EXISTS resolution_reason VARCHAR(48);


DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname =
            'reconciliation_discrepancies_resolution_reason_check'
    ) THEN
        ALTER TABLE reconciliation_discrepancies
            ADD CONSTRAINT
                reconciliation_discrepancies_resolution_reason_check
            CHECK (resolution_reason IS NULL
                OR resolution_reason IN (

                    -- The detection was wrong.
                    'FALSE_POSITIVE',

                    -- Genuine, and fixed elsewhere.
                    'REMEDIATED_EXTERNALLY',

                    -- A later finding covers it.
                    'SUPERSEDED',

                    -- Another open finding already describes it.
                    'DUPLICATE',

                    -- The subject is gone.
                    'NO_LONGER_APPLICABLE',

                    -- Real, understood, waiting on somebody
                    -- outside this system. The report closes;
                    -- the drift does not.
                    'ACKNOWLEDGED_PENDING_EXTERNAL_ACTION'

                ));
    END IF;
END $$;


-- ------------------------------------------------------------
-- 2. A reason is earned, like a note
-- ------------------------------------------------------------
--
-- 016 already refuses a note without the act it annotates -
-- "orphaned prose". The same rule, for the same reason: a reason
-- on an unresolved row records a decision nobody took.

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname =
            'reconciliation_discrepancies_reason_is_earned'
    ) THEN
        ALTER TABLE reconciliation_discrepancies
            ADD CONSTRAINT
                reconciliation_discrepancies_reason_is_earned
            CHECK (resolution_reason IS NULL
                OR resolved_at IS NOT NULL);
    END IF;
END $$;


COMMENT ON COLUMN reconciliation_discrepancies.resolution_reason
    IS 'CP236. Why a discrepancy was CLOSED, from a closed '
       'vocabulary, so the review workflow can be counted rather '
       'than only read. Records what happened to the FINDING and '
       'never a decision about the underlying integration - '
       'there is deliberately no APPROVED, ACCEPTED, AUTHORIZED, '
       'WAIVED or SIGNED_OFF value, because an operator holds no '
       'approval capability and a column that looked like one '
       'would eventually be read as one. Nothing branches on '
       'this column; it is not an authorization mechanism. '
       'Nullable: historical rows have none and ledger findings '
       'do not require one.';


COMMIT;
