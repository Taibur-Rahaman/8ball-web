-- ============================================================
-- 023 - APPROVAL DRIFT FINDINGS
-- ============================================================
--
-- CP235. Makes CP234's drift findings durable, in the discrepancy
-- table that already exists.
--
-- ---- IT EXTENDS 016. IT DOES NOT ADD A SECOND ONE ----
--
-- The obvious move is a new `approval_drift_findings` table, and
-- it is the wrong one. A second discrepancy system means two
-- lifecycles to keep in step, two recurrence models, two review
-- paths, two things an operator has to remember to look at, and
-- eventually two answers to "is anything wrong". CP189's table
-- already does all of that correctly.
--
-- So this migration widens 016 rather than competing with it.
-- Everything that made it work - the deterministic key, the
-- partial live unique index, the OPEN/ACKNOWLEDGED/RESOLVED
-- lifecycle, the observation counters, CP195's audit trail - is
-- reused unchanged.
--
-- ---- THE FOUR THINGS THAT ACTUALLY BLOCKED IT ----
--
-- Each was established by running the code, not by reading it:
--
-- 1. `discrepancyIdFor` returns NULL for an approval. The subject
--    must be a withdrawal or a user, and an approval is neither -
--    so `openDiscrepancy` refused the finding outright rather
--    than inventing an id.
--
-- 2. `discrepancy_type` is CHECK-constrained to the five ledger
--    codes. Any CP234 drift code is 23514.
--
-- 3. There is no column for an approval subject. `subject_user_id`
--    and `subject_withdrawal_id` are foreign keys into tables an
--    approval does not relate to.
--
-- 4. `severity` allows INFO, WARNING and CRITICAL. `HIGH` is
--    23514.
--
-- ---- CATEGORIES IN `discrepancy_type`, CODES IN `drift_code` ----
--
-- CP234 has forty-six drift codes and 016's comment says the
-- CHECK exists "so a direct INSERT cannot invent a category
-- nobody triages". Forty-six values in a triage constraint is not
-- a triage constraint.
--
-- So the type column keeps doing what it was built for - naming a
-- CATEGORY an operator has a response to - and the precise code
-- goes in its own column beside it. Ten categories, and the
-- forty-six codes stay owned by CP234, which is the module that
-- decides what they mean.
--
-- ---- IT STILL RECORDS A FINDING, NOT A RAIL ----
--
-- No amount, no balance, no wallet, no address, no credential, no
-- provider response, no person. An approval finding names a
-- category, a code, a direction, and the sha256 identity of the
-- approval it is about. An operator who needs more reads the
-- approval audit record, under whatever authority they already
-- have.

BEGIN;


-- ------------------------------------------------------------
-- 1. The approval a finding is about
-- ------------------------------------------------------------
--
-- CP233's deterministic approval operation identity.
--
-- A real foreign key, because migration 022's `record_id` carries
-- a unique index and the reference is exactly what we mean: a
-- finding about an approval that does not exist is a bug, not a
-- row.
--
-- NO ON DELETE CASCADE, for the reason migrations 015, 016, 018
-- and 022 all give: evidence outlives its subject, and deleting
-- the thing a finding refers to is when the finding is most
-- wanted. 022's triggers refuse the delete anyway; the FK says so
-- a second time, to a reader of the schema.

ALTER TABLE reconciliation_discrepancies
    ADD COLUMN IF NOT EXISTS subject_approval_id CHAR(64);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'reconciliation_discrepancies_approval_fk'
    ) THEN
        ALTER TABLE reconciliation_discrepancies
            ADD CONSTRAINT reconciliation_discrepancies_approval_fk
            FOREIGN KEY (subject_approval_id)
            REFERENCES production_approval_audit (record_id);
    END IF;
END $$;


-- ------------------------------------------------------------
-- 2. The precise CP234 drift code
-- ------------------------------------------------------------
--
-- Deliberately NOT CHECK-constrained to a list.
--
-- CP234 owns the vocabulary and its own suite asserts the list is
-- closed and every code reachable. Restating forty-six strings
-- here would create a second vocabulary that can drift from the
-- first - the precise failure mode 016's comment about
-- KNOWN_NETWORKS-style duplication warns about, and the one CP220
-- avoided by keeping the chain list in reviewed source.
--
-- What IS constrained is the shape: a stable uppercase code, so a
-- free-text sentence or an exception message cannot land here.
-- The CATEGORY beside it is the constrained triage vocabulary,
-- and that is the column an operator filters on.

ALTER TABLE reconciliation_discrepancies
    ADD COLUMN IF NOT EXISTS drift_code VARCHAR(64);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname =
            'reconciliation_discrepancies_drift_code_shape'
    ) THEN
        ALTER TABLE reconciliation_discrepancies
            ADD CONSTRAINT
                reconciliation_discrepancies_drift_code_shape
            CHECK (drift_code IS NULL
                OR drift_code ~ '^[A-Z][A-Z0-9_]*$');
    END IF;
END $$;


-- ------------------------------------------------------------
-- 3. Which direction the finding is about
-- ------------------------------------------------------------
--
-- CP232's two directions, kept apart here as everywhere else. A
-- deposit approval and a payout approval are different subjects
-- with different CP233 record ids, so a finding about one is
-- never a finding about the other - and the column makes that
-- filterable rather than merely true.

ALTER TABLE reconciliation_discrepancies
    ADD COLUMN IF NOT EXISTS drift_direction VARCHAR(16);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname =
            'reconciliation_discrepancies_direction_check'
    ) THEN
        ALTER TABLE reconciliation_discrepancies
            ADD CONSTRAINT
                reconciliation_discrepancies_direction_check
            CHECK (drift_direction IS NULL
                OR drift_direction IN ('DEPOSIT', 'PAYOUT'));
    END IF;
END $$;


-- ------------------------------------------------------------
-- 4. The ten approval categories
-- ------------------------------------------------------------
--
-- Added to 016's existing CHECK rather than replacing it: the
-- five ledger codes stay exactly as they are, and
-- LedgerReconciliation is untouched.
--
-- Ten, because ten is the number of distinct things an operator
-- would DO about it. Audit integrity is a security incident;
-- compliance drift is a legal escalation; operations drift is an
-- infrastructure ticket; lifecycle is usually nothing at all.
-- Collapsing them would make the triage column useless and
-- splitting them further would make it noise.

ALTER TABLE reconciliation_discrepancies
    DROP CONSTRAINT IF EXISTS
        reconciliation_discrepancies_type_check;

ALTER TABLE reconciliation_discrepancies
    ADD CONSTRAINT reconciliation_discrepancies_type_check
    CHECK (discrepancy_type IN (

        -- ---- CP186's five, unchanged ----
        'AVAILABLE_MISMATCH',
        'LOCKED_MISMATCH',
        'LEDGER_CHAIN_BREAK',
        'MALFORMED_LEDGER_ROW',
        'ORPHAN_LEDGER_ROWS',

        -- ---- CP235's ten approval categories ----
        --
        -- The record itself cannot be trusted. A security
        -- incident: somebody edited an approval decision.
        'APPROVAL_AUDIT_INTEGRITY',

        -- The evidence the approval rested on has changed, gone
        -- stale, or cannot be produced.
        'APPROVAL_EVIDENCE_DRIFT',

        -- The chain is no longer canonical, known or supported.
        'APPROVAL_NETWORK_DRIFT',

        -- The address validator is gone, changed, or no longer
        -- production-verified.
        'APPROVAL_VALIDATOR_DRIFT',

        -- The provider is no longer compatible, or a capability
        -- or credential it was approved with is no longer
        -- verified.
        'APPROVAL_PROVIDER_DRIFT',

        -- CP222 no longer passes. A legal escalation.
        'APPROVAL_COMPLIANCE_DRIFT',

        -- A licence, jurisdiction, geofence, screening
        -- programme, KYB or custody approval no longer holds.
        'APPROVAL_COMMERCIAL_DRIFT',

        -- CP226 readiness, alerting, restore rehearsal or
        -- on-call is no longer in place.
        'APPROVAL_OPERATIONS_DRIFT',

        -- The authority that approved it is not, or never was,
        -- an authority.
        'APPROVAL_AUTHORITY_DRIFT',

        -- Superseded, revoked or expired. Usually nothing to do
        -- - recorded because "why is this no longer live" is a
        -- question somebody asks six months later.
        'APPROVAL_LIFECYCLE'

    ));


-- ------------------------------------------------------------
-- 5. HIGH
-- ------------------------------------------------------------
--
-- One value added, not four.
--
-- CP235's severity model needs to separate "this approval cannot
-- be considered valid" from "a capability it depended on is
-- gone" - CRITICAL and HIGH. Both are real and they call for
-- different response times.
--
-- MEDIUM and LOW are deliberately NOT added. The brief permits
-- them "only where the condition genuinely does not invalidate
-- the approval", and every CP234 drift code invalidates it - that
-- is what INVALID means. The conditions that do not invalidate
-- anything are the lifecycle ones, and those are INFO. A CHECK
-- constraint carrying two values nothing can produce is dead
-- vocabulary, which this repository removes rather than
-- accumulates.
--
-- WARNING stays for the ledger codes that already use it. One
-- column, one widened vocabulary, no second scale.

ALTER TABLE reconciliation_discrepancies
    DROP CONSTRAINT IF EXISTS
        reconciliation_discrepancies_severity_check;

ALTER TABLE reconciliation_discrepancies
    ADD CONSTRAINT reconciliation_discrepancies_severity_check
    CHECK (severity IN ('INFO', 'WARNING', 'HIGH', 'CRITICAL'));


-- ------------------------------------------------------------
-- 6. A finding names one kind of subject, and names it fully
-- ------------------------------------------------------------
--
-- An approval finding must carry an approval and a drift code; a
-- ledger finding must carry neither. Stated as a constraint so a
-- half-populated row - an approval category with no approval, or
-- a ledger code that somehow acquired a drift code - cannot be
-- stored at all.
--
-- The alternative is application discipline, and CP189 already
-- made the argument for why that is not enough on a table whose
-- whole value is that a reader can believe it.

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname =
            'reconciliation_discrepancies_approval_shape'
    ) THEN
        ALTER TABLE reconciliation_discrepancies
            ADD CONSTRAINT
                reconciliation_discrepancies_approval_shape
            CHECK (
                (discrepancy_type LIKE 'APPROVAL\_%'
                    AND subject_approval_id IS NOT NULL
                    AND drift_code IS NOT NULL
                    AND drift_direction IS NOT NULL)
                OR
                (discrepancy_type NOT LIKE 'APPROVAL\_%'
                    AND subject_approval_id IS NULL
                    AND drift_code IS NULL
                    AND drift_direction IS NULL)
            );
    END IF;
END $$;


-- ------------------------------------------------------------
-- 7. The read surface
-- ------------------------------------------------------------
--
-- Migration 012's standard: an index only for a predicate that
-- actually runs. CP235's operator read asks "what is open for
-- this approval", and the reconciliation run asks "is there
-- already a live finding for this approval and code".
--
-- Partial, on live rows only, for the reason 016's own live index
-- gives: a resolved finding is history and is never the answer to
-- either question.

CREATE INDEX IF NOT EXISTS
    idx_reconciliation_discrepancies_approval
    ON reconciliation_discrepancies
        (subject_approval_id, drift_code)
    WHERE subject_approval_id IS NOT NULL
      AND status <> 'RESOLVED';


COMMENT ON COLUMN reconciliation_discrepancies.subject_approval_id
    IS 'CP235. The CP233 approval operation identity this finding '
       'is about, or NULL for a ledger finding. References '
       'production_approval_audit(record_id) with no CASCADE: a '
       'finding outlives nothing, because that table refuses '
       'deletion outright.';

COMMENT ON COLUMN reconciliation_discrepancies.drift_code
    IS 'CP235. The precise CP234 drift code. Deliberately not '
       'CHECK-constrained to a list - CP234 owns the forty-six '
       'codes and its suite asserts the vocabulary is closed, so '
       'restating them here would create a second vocabulary that '
       'can drift. Only the SHAPE is constrained. The triage '
       'vocabulary is discrepancy_type.';

COMMENT ON COLUMN reconciliation_discrepancies.drift_direction
    IS 'CP235. DEPOSIT or PAYOUT. A deposit approval and a payout '
       'approval are different subjects with different CP233 '
       'record ids; this makes that filterable.';


COMMIT;
