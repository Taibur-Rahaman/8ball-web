-- ============================================================
-- 033 - A FIFTH SUBJECT: THE PAYMENT EVENT
-- ============================================================
--
-- CP257. CP255 and CP256 established, by calling it, that the
-- discrepancy store cannot represent a deposit finding:
--
--   openDiscrepancy({ code: 'DEPOSIT_RETRY_EXHAUSTED', ... })
--     -> { success: false, reason: 'INVALID_DISCREPANCY' }
--
-- for two independent reasons. `discrepancyIdFor` keys a wallet
-- or a withdrawal and a payment event is neither, so the key
-- came back null; and the type CHECK admitted no DEPOSIT_ value
-- even if a key had been supplied.
--
-- So DepositReconciliation has been producing real findings
-- since CP217 that could never reach the table which gives a
-- finding a lifecycle. CP256 made the BACKLOG visible - a
-- count, an age, an alert - and left the individual finding
-- with no durable row, no acknowledgement and no audit.
--
-- This is the widening, and it is the third time this wall has
-- been hit: CP235 for approvals, CP245 for control-plane
-- artifacts, CP257 for payment events. Same shape all three
-- times - a new SUBJECT on the existing table, never a second
-- table and never a second state machine.
--
-- ---- WHY THIS ONE GETS A REAL FOREIGN KEY ----
--
-- 032's subject is polymorphic across four tables, so it could
-- not carry a foreign key and bought the integrity back with a
-- resolving trigger. A payment event is in exactly one table.
-- A foreign key is available, so a foreign key is what it uses:
-- fewer moving parts, enforced on UPDATE as well as INSERT, and
-- no function to keep in step with a schema.
--
-- ---- ONE CODE, NOT SEVEN ----
--
-- DepositReconciliation raises seven deposit codes. Only
-- DEPOSIT_RETRY_EXHAUSTED is admitted here, because only it
-- describes a situation whose correct next action is HUMAN
-- DISPOSITION.
--
-- The other six - CREDITED_WITHOUT_LEDGER, DOUBLE_CREDIT,
-- AMOUNT_MISMATCH, USER_MISMATCH, LEDGER_WITHOUT_EVENT,
-- INTENT_CONSUMED_WITHOUT_EVENT - are CRITICAL findings meaning
-- money may be wrong right now. That is an incident, and an
-- incident does not belong in a disposition queue where its
-- correct resolution is "somebody else has to act". Giving them
-- an acknowledgement path here would offer an operator a way to
-- mark a possible double-credit as seen, which is worse than
-- having no path at all.
--
-- A later checkpoint that builds an incident path may admit
-- them deliberately, in a diff, next to this paragraph.
--
-- ---- THIS MIGRATION ACTIVATES NOTHING ----
--
-- One column, one foreign key, one type code, one shape CHECK
-- and one index, on a REPORTING table. No provider, no network,
-- no approval, no authority, no rail. The deposit rail is
-- NOT_ENABLED before this migration and NOT_ENABLED after it.

BEGIN;


-- ------------------------------------------------------------
-- 1. The subject
-- ------------------------------------------------------------

ALTER TABLE reconciliation_discrepancies
    ADD COLUMN IF NOT EXISTS subject_payment_event_id UUID;

ALTER TABLE reconciliation_discrepancies
    DROP CONSTRAINT IF EXISTS
        reconciliation_discrepancies_payment_event_fk;

ALTER TABLE reconciliation_discrepancies
    ADD CONSTRAINT reconciliation_discrepancies_payment_event_fk
    FOREIGN KEY (subject_payment_event_id)
    REFERENCES payment_events(id);


-- ------------------------------------------------------------
-- 2. One code
-- ------------------------------------------------------------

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

        -- ---- CP245's six control-plane categories, unchanged
        'CONTROL_PLANE_REVOKED_UPSTREAM',
        'CONTROL_PLANE_EXPIRED_UPSTREAM',
        'CONTROL_PLANE_MISSING_AUDIT',
        'CONTROL_PLANE_SCOPE_DRIFT',
        'CONTROL_PLANE_ACTOR_DRIFT',
        'CONTROL_PLANE_BROKEN_CHAIN',

        -- ---- CP257's one deposit category ----
        --
        -- The event is out of retries. Nobody will pick it up
        -- again. It is not evidence that anything is WRONG -
        -- the ceiling working is the ceiling working - it is
        -- evidence that a decision nobody has made is now
        -- overdue.
        'DEPOSIT_RETRY_EXHAUSTED'
    ));


-- ---- THE FOUR SHAPES STAY MUTUALLY EXCLUSIVE ----
--
-- 023 made ledger and approval findings tell themselves apart
-- from their subject columns alone; 032 kept that property when
-- it added a third shape. A fourth has to keep it or a reader
-- loses it for all four.
--
-- A deposit finding names an EVENT and nothing else. Not a
-- user: CP255 K5d recorded why, and it is the whole reason that
-- assertion was passing vacuously - an uncredited event has no
-- beneficiary, so subject_user_id is null and a user-keyed
-- filter can never see it. Requiring it to stay null here makes
-- that a rule rather than an accident.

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
            AND subject_payment_event_id IS NULL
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
            AND subject_payment_event_id IS NULL
        )
        OR (
            discrepancy_type LIKE 'DEPOSIT\_%'
            AND subject_payment_event_id IS NOT NULL
            AND subject_approval_id IS NULL
            AND drift_code IS NULL
            AND drift_direction IS NULL
            AND subject_control_plane_id IS NULL
            AND subject_control_plane_kind IS NULL
            AND subject_user_id IS NULL
            AND subject_withdrawal_id IS NULL
        )
        OR (
            discrepancy_type NOT LIKE 'APPROVAL\_%'
            AND discrepancy_type NOT LIKE 'CONTROL\_PLANE\_%'
            AND discrepancy_type NOT LIKE 'DEPOSIT\_%'
            AND subject_approval_id IS NULL
            AND drift_code IS NULL
            AND drift_direction IS NULL
            AND subject_control_plane_id IS NULL
            AND subject_control_plane_kind IS NULL
            AND subject_payment_event_id IS NULL
        )
    );


-- ------------------------------------------------------------
-- 3. The operator's queue, by subject
-- ------------------------------------------------------------
--
-- The same index CP235 and CP245 added: an operator asking
-- "what is open against this event" should not scan.

CREATE INDEX IF NOT EXISTS
    idx_reconciliation_discrepancies_payment_event
    ON reconciliation_discrepancies (subject_payment_event_id)
    WHERE subject_payment_event_id IS NOT NULL;


COMMENT ON COLUMN
    reconciliation_discrepancies.subject_payment_event_id IS
    'CP257. The payment event a deposit finding is about. '
    'Unlike the control-plane subject this is a single table, '
    'so it carries a real foreign key rather than a resolving '
    'trigger. NULL for every non-deposit finding, which the '
    'shape CHECK enforces in both directions.';


COMMIT;
