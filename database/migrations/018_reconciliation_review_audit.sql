-- ============================================================
-- 018 - RECONCILIATION REVIEW AUDIT
-- ============================================================
--
-- CP195. The durable, append-only record of OPERATOR ACTION.
--
-- CP187 built the audit record and could not store it - there was
-- no table, and it said so. CP189 gave the discrepancy row its
-- review stamps (acknowledged_by, resolved_at and the rest), so
-- the CURRENT state of a review became durable. What stayed in
-- memory was the TRANSITION: who moved it, from which status, at
-- what moment, and under which action name. The route put three
-- of those fields in an HTTP response and dropped them.
--
-- A stamp answers "who resolved this". An audit answers "what
-- happened, in order". They are different questions and only the
-- first one was durable.
--
-- ---- IT IS A RECORD OF ACTION, NOT A LEDGER ----
--
-- No amount, no currency, no balance, no wallet, no withdrawal
-- amount, no destination, no address, no provider transaction, no
-- credential, no token, no request body, no metadata column and
-- no JSON anywhere. There is nothing here that can be summed and
-- nothing that can be redacted, because nothing of that kind is
-- collected.
--
-- ---- NO NOTE COLUMN, DELIBERATELY ----
--
-- CP187's in-memory record carries a note and CP189 already
-- persists it on the discrepancy row - acknowledgement_note for
-- the ACKNOWLEDGE, resolution_note for the RESOLVE. The lifecycle
-- is one-way and each action happens at most once, so those two
-- columns already hold exactly one note per audit event. Copying
-- them here would mean two homes for the same operator free text,
-- two places to validate it and two places for it to leak.
--
-- The audit table therefore holds NO FREE TEXT AT ALL, which is a
-- stronger privacy position than duplicating a validated string.
--
-- ---- NO CORRELATION COLUMN, DELIBERATELY ----
--
-- CP190 found that reconciliation_discrepancies.correlation_id is
-- always NULL in production: server.js passes none, and there is
-- no request-scoped correlation source anywhere in this
-- repository. A column fed by nothing is a column somebody later
-- fills with whatever is to hand. Omitted rather than invented.
--
-- ---- APPEND-ONLY, AND ENFORCED BY THE DATABASE ----
--
-- Application code only ever INSERTs. The trigger below makes
-- that structural rather than a convention: UPDATE and DELETE are
-- refused for every caller, including a hand-typed statement at
-- 3am. An audit trail that can be edited is not an audit trail.

BEGIN;


-- ------------------------------------------------------------
-- 1. The audit event
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS reconciliation_review_audit (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    -- ---- CP187's DETERMINISTIC IDENTITY, VERBATIM ----
    --
    --     review::<discrepancyId>::<ACTION>
    --
    -- Preserved rather than widened, and the reason matters.
    --
    -- Adding the actor or a timestamp would make the identity
    -- unique per attempt - which sounds stricter and is weaker.
    -- With the identity as it stands, the UNIQUE constraint below
    -- says "at most one ACKNOWLEDGE and at most one RESOLVE per
    -- discrepancy", which is precisely the lifecycle invariant
    -- CP186 defines. Including the actor would let two different
    -- operators each write an ACKNOWLEDGE row for the same
    -- discrepancy, and the table would stop being able to state
    -- the invariant at all.
    --
    -- A recurrence does not collide: CP189 never reopens a
    -- RESOLVED discrepancy, it opens a NEW row with a new id, so
    -- the discrepancy id in this key is unique per incident.
    --
    -- The actor, previous status and next status are COLUMNS
    -- below. The identity names the event; the columns describe
    -- it.
    audit_key TEXT NOT NULL
        CONSTRAINT reconciliation_review_audit_key_not_blank
        CHECK (length(btrim(audit_key)) > 0),

    -- ---- NO CASCADE. EVIDENCE OUTLIVES ITS SUBJECT. ----
    --
    -- The same decision migrations 015 and 016 made, for the same
    -- reason: deleting a user or a discrepancy is exactly when
    -- the record of who reviewed it is most likely to be wanted.
    -- A delete that would orphan audit history is REFUSED.
    discrepancy_id UUID NOT NULL
        CONSTRAINT reconciliation_review_audit_discrepancy_fk
        REFERENCES reconciliation_discrepancies (id),

    -- The authenticated operator, from req.userId. Never from a
    -- request body - see ReconciliationReviewService's three-
    -- argument split, which makes supplying one unwritable.
    actor_id UUID NOT NULL
        CONSTRAINT reconciliation_review_audit_actor_fk
        REFERENCES users (id),

    -- ---- A CLOSED ACTION VOCABULARY ----
    --
    -- Two, and they are the only two CP187 defines: a human has
    -- SEEN this, and a human has DEALT WITH this.
    --
    -- There is deliberately no DELETE, EDIT, OVERRIDE, REFUND,
    -- SETTLE, PAYOUT or CANCEL_WITHDRAWAL. An audit vocabulary is
    -- read by whoever builds the next operator tool, and a verb
    -- named here is a verb somebody will implement. This table
    -- must never become an indirect money-control surface.
    action VARCHAR(20) NOT NULL
        CONSTRAINT reconciliation_review_audit_action_check
        CHECK (action IN ('ACKNOWLEDGE', 'RESOLVE')),

    -- CP186's lifecycle vocabulary, both ends of the move.
    previous_status VARCHAR(20) NOT NULL
        CONSTRAINT reconciliation_review_audit_previous_check
        CHECK (previous_status IN
            ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),

    next_status VARCHAR(20) NOT NULL
        CONSTRAINT reconciliation_review_audit_next_check
        CHECK (next_status IN
            ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),

    -- A transition moves. A row claiming otherwise records a lie.
    CONSTRAINT reconciliation_review_audit_is_a_move
        CHECK (previous_status <> next_status),

    -- ---- THE ACTION AND ITS TARGET MUST AGREE ----
    --
    -- ACKNOWLEDGE ends ACKNOWLEDGED; RESOLVE ends RESOLVED. The
    -- service already pairs them through ACTION_TARGET; this
    -- makes a mismatched pair impossible to STORE, so a future
    -- writer cannot record a RESOLVE that left the row merely
    -- acknowledged.
    CONSTRAINT reconciliation_review_audit_action_matches_target
        CHECK (
            (action = 'ACKNOWLEDGE' AND next_status = 'ACKNOWLEDGED')
            OR (action = 'RESOLVE' AND next_status = 'RESOLVED')
        ),

    -- Server-generated. There is no caller-supplied timestamp
    -- parameter anywhere in the insert path.
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()

);


-- ------------------------------------------------------------
-- 2. One audit row per lifecycle event
-- ------------------------------------------------------------
--
-- The invariant stated as a constraint: a discrepancy may be
-- acknowledged once and resolved once. A replayed request, a
-- double-clicked button or a retried call derives the same
-- audit_key and is refused here - which pairs with the
-- conditional write in applyReviewTransition refusing the
-- duplicate TRANSITION. Two barriers, same fact, and the database
-- is the one that holds under concurrency.

CREATE UNIQUE INDEX IF NOT EXISTS
    idx_reconciliation_review_audit_key
    ON reconciliation_review_audit (audit_key);


-- ------------------------------------------------------------
-- 3. The history of one discrepancy
-- ------------------------------------------------------------
--
-- The read surface asks exactly one question: "what happened to
-- this discrepancy, in order". Migration 012 set the standard of
-- adding an index only for a predicate that actually runs.
--
-- occurred_at alone is not a total order - two rows written by
-- one transaction share it exactly - so id breaks the tie, the
-- same way 016's queue index and LedgerReconciliation's ledger
-- read do.

CREATE INDEX IF NOT EXISTS
    idx_reconciliation_review_audit_discrepancy
    ON reconciliation_review_audit
        (discrepancy_id, occurred_at ASC, id ASC);


-- ------------------------------------------------------------
-- 4. APPEND-ONLY, STRUCTURALLY
-- ------------------------------------------------------------
--
-- ---- WHY A TRIGGER, HAVING ASKED WHETHER TO ----
--
-- CP195 says to assess this rather than reach for it. The
-- assessment:
--
-- Application-level discipline is already in place - the audit
-- store exports an insert and nothing else, and a test proves no
-- UPDATE or DELETE statement exists against this table anywhere
-- in server/. That covers the application.
--
-- It does not cover the case an audit trail exists FOR. The value
-- of this table is entirely in a reader being able to believe it,
-- and "no code path does that" is a weaker promise than "the
-- database refuses". A migration, a psql session or a future
-- feature would otherwise be able to rewrite who resolved what.
--
-- The cost is one trigger on a table written twice per
-- discrepancy, at most. There is no hot path here.
--
-- TRUNCATE is included: it is neither UPDATE nor DELETE and would
-- otherwise remove every row.
--
-- ---- IT IS NOT A RETENTION MECHANISM ----
--
-- CP195 adds no retention deletion and no cleanup job. If a
-- retention period is ever required it is a compliance decision
-- nobody has made, and making it here would mean inventing a
-- number. Recorded as unresolved instead. Should such a policy
-- arrive, it needs a reviewed migration that states the period
-- and the authority for it - not a quiet DELETE.

CREATE OR REPLACE FUNCTION reconciliation_review_audit_is_append_only()
RETURNS TRIGGER AS $$
BEGIN

    RAISE EXCEPTION
        'reconciliation_review_audit is append-only: % is refused',
        TG_OP
        USING ERRCODE = 'restrict_violation';

END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS reconciliation_review_audit_no_update
    ON reconciliation_review_audit;

CREATE TRIGGER reconciliation_review_audit_no_update
    BEFORE UPDATE ON reconciliation_review_audit
    FOR EACH ROW
    EXECUTE FUNCTION reconciliation_review_audit_is_append_only();


DROP TRIGGER IF EXISTS reconciliation_review_audit_no_delete
    ON reconciliation_review_audit;

CREATE TRIGGER reconciliation_review_audit_no_delete
    BEFORE DELETE ON reconciliation_review_audit
    FOR EACH ROW
    EXECUTE FUNCTION reconciliation_review_audit_is_append_only();


DROP TRIGGER IF EXISTS reconciliation_review_audit_no_truncate
    ON reconciliation_review_audit;

CREATE TRIGGER reconciliation_review_audit_no_truncate
    BEFORE TRUNCATE ON reconciliation_review_audit
    FOR EACH STATEMENT
    EXECUTE FUNCTION reconciliation_review_audit_is_append_only();


COMMENT ON TABLE reconciliation_review_audit IS
    'Append-only history of reconciliation OPERATOR ACTION - '
    'CP195. One row per lifecycle transition: who moved a '
    'discrepancy, from which status to which, under which action, '
    'and when. A record of ACTION and not a ledger: no amount, '
    'currency, balance, wallet, withdrawal, destination, provider '
    'or credential column, and no free text at all - the operator '
    'note stays on the discrepancy row where CP189 already '
    'validates and stores it. UPDATE, DELETE and TRUNCATE are '
    'refused by trigger, because an audit trail that can be '
    'edited is not one. No retention policy exists; deleting '
    'history would need a reviewed migration that states the '
    'period and the authority for it.';


COMMIT;
