-- ============================================================
-- 027 - PRODUCTION APPROVAL DECISIONS
-- ============================================================
--
-- CP240. What an authorized approver decided, recorded as a
-- durable historical fact - and unable to activate anything.
--
-- ---- IT APPROVES NOTHING ----
--
-- This migration inserts NOTHING. It creates one table and one
-- audit table, both empty when it finishes. A PRODUCTION-scoped
-- decision is refused by CHECK, and an approval authority in
-- production is already impossible (025, 026), so a production
-- decision is unwritable for two independent reasons before this
-- constraint is even reached.
--
-- ---- PHASE 0: THE DECISION DID NOT EXIST ----
--
-- Established by running the code, not reading it:
--
--   CP232  evaluateApproval returns ELIGIBILITY - a five-rung
--          readiness ladder, NOT_READY .. ACTIVATION_ELIGIBLE.
--          There is no `decision` field, REJECTED is not in the
--          vocabulary, and the module persists nothing at all.
--
--   CP233  production_approval_audit is the closest thing and is
--          not it. Its event vocabulary is
--          APPROVED|SUPERSEDED|REVOKED|EXPIRED, so IT CANNOT
--          RECORD A REJECTION. `authority_identity` is free
--          text and the table has zero foreign keys, so it
--          cannot name a CP238 authority row. It carries no
--          approver user id and no correlation id.
--
--   CP234  has everything needed to verify evidence and no
--          caller that decides.
--
--   Production callers of appendApprovalAudit: NONE.
--   Production callers of evaluateApproval: NONE.
--
-- So a decision could not enter the system by any path. CP240
-- builds the object; it does not retrofit one.
--
-- ---- THE THREE THINGS THIS TABLE KEEPS APART ----
--
--   AUTHORITY    may this person make this decision?  (025)
--   ELIGIBILITY  does the integration satisfy its
--                prerequisites right now?             (232/234)
--   DECISION     what did the authorized approver
--                actually decide?                     (here)
--
-- A decision row is none of the other two and cannot be read as
-- either. In particular it is NOT an activation state: section
-- 7 makes that a schema fact rather than a convention.

BEGIN;


-- ------------------------------------------------------------
-- 1. The decision
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS production_approval_decisions (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    -- ---- WHICH AUTHORITY PERMITTED THIS ----
    --
    -- NOT NULL with a foreign key, the same shape CP239 gave
    -- `provisioned_by`. A decision that cannot name the
    -- authority behind it is a decision nobody can audit, and
    -- "who was allowed to decide this" must be answerable by
    -- following a key rather than by reading a log.
    authority_id UUID NOT NULL
        CONSTRAINT pad_authority_fk
        REFERENCES production_approval_authorities (id),

    -- WHO decided. A real account, from a verified token.
    --
    -- Distinct from authority_id on purpose: the authority is a
    -- grant, the approver is a person, and section 8's trigger
    -- requires the person to BE the holder of that grant. Two
    -- columns so the audit can be read without a join, one
    -- trigger so they cannot disagree.
    approver_id UUID NOT NULL
        CONSTRAINT pad_approver_fk
        REFERENCES users (id),

    -- ---- THE CLOSED DECISION VOCABULARY ----
    --
    -- PHASE 2. Two words, and deliberately not a boolean.
    --
    -- `approved boolean` would have been shorter and is the
    -- reason this constraint exists: a boolean invites
    -- `WHERE approved` in some future query, and that query
    -- reads a DECISION as a STATE. The column would then be one
    -- rename away from meaning "this rail is on".
    --
    -- TRUE, FALSE, 1, 0, 'enabled', 'active' and 'ready' are
    -- all refused by this CHECK for the same reason.
    decision VARCHAR(16) NOT NULL
        CONSTRAINT pad_decision_check
        CHECK (decision IN ('APPROVED', 'REJECTED')),

    -- ---- THE EXACT INTEGRATION BEING DECIDED ----
    --
    -- PHASE 3. All NOT NULL. The decision does NOT inherit its
    -- scope from the authority: the authority says what this
    -- person may decide about, and the decision says what they
    -- decided about. Section 8's trigger requires the two to
    -- match exactly, which is a different thing from the
    -- decision having no scope of its own - a row with no scope
    -- could be read as covering anything, and that reading is
    -- what NULL-as-any always eventually becomes.
    environment VARCHAR(16) NOT NULL
        CONSTRAINT pad_environment_check
        CHECK (environment IN ('PRODUCTION', 'SCRATCH', 'TEST')),

    direction VARCHAR(16) NOT NULL
        CONSTRAINT pad_direction_check
        CHECK (direction IN ('DEPOSIT', 'PAYOUT')),

    network VARCHAR(32) NOT NULL
        CONSTRAINT pad_network_check
        CHECK (network IN (
            'USDT_TRON', 'USDT_ETHEREUM', 'USDT_BSC',
            'USDT_POLYGON', 'USDT_SOLANA', 'USDT_ARBITRUM')),

    provider VARCHAR(64) NOT NULL
        CONSTRAINT pad_provider_check
        CHECK (
            length(btrim(provider)) > 0
            AND provider = btrim(provider)
            AND provider !~ '[*%?]'
            AND upper(provider) NOT IN ('ALL', 'ANY', 'EVERY', '-')
        ),

    -- ---- WHAT WAS ACTUALLY VERIFIED ----
    --
    -- PHASE 13. The decision names the exact evidence it rested
    -- on, so a later change to the world cannot retroactively
    -- become the justification for an older approval.
    --
    -- CP233's shapes: a 64-character hex identity and digest.
    -- Stored, never recomputed - if the evidence moves, these
    -- stay, and CP235's drift detection is what notices.
    evidence_identity CHAR(64) NOT NULL
        CONSTRAINT pad_evidence_identity_is_sha256
        CHECK (evidence_identity ~ '^[0-9a-f]{64}$'),

    evidence_digest CHAR(64) NOT NULL
        CONSTRAINT pad_evidence_digest_is_sha256
        CHECK (evidence_digest ~ '^[0-9a-f]{64}$'),

    -- The CP232 rung the integration stood on when decided, and
    -- the CP234 verification status of its record. Recorded
    -- because "what did it look like at the time" is the first
    -- question anybody asks afterwards.
    eligibility_state VARCHAR(32) NOT NULL
        CONSTRAINT pad_eligibility_check
        CHECK (eligibility_state IN (
            'NOT_READY', 'EVIDENCE_COMPLETE',
            'INDEPENDENTLY_REVIEWED', 'OPERATIONALLY_APPROVED',
            'ACTIVATION_ELIGIBLE')),

    verification_status VARCHAR(16) NOT NULL
        CONSTRAINT pad_verification_check
        CHECK (verification_status IN (
            'VALID', 'INVALID', 'CORRUPTED', 'SUPERSEDED',
            'REVOKED', 'EXPIRED', 'NOT_FOUND')),

    -- ---- A CLOSED REJECTION VOCABULARY ----
    --
    -- PHASE 10. Not free text: a rejection reason is read by
    -- somebody deciding what to fix, and it must never become a
    -- place where a provider response, a credential or a
    -- customer's details get pasted.
    rejection_reason VARCHAR(48)
        CONSTRAINT pad_rejection_reason_check
        CHECK (rejection_reason IS NULL OR rejection_reason IN (
            'NOT_ELIGIBLE',
            'EVIDENCE_INCOMPLETE',
            'EVIDENCE_STALE',
            'VERIFICATION_FAILED',
            'COMPLIANCE_NOT_SATISFIED',
            'OPERATIONAL_READINESS_NOT_SATISFIED',
            'COMMERCIAL_TERMS_NOT_SATISFIED',
            'SUPERSEDED_BY_LATER_PROPOSAL',
            'WITHDRAWN_BY_PROPOSER')),

    decided_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- PHASE 12. What makes a retry a retry.
    correlation_id VARCHAR(80) NOT NULL
        CONSTRAINT pad_correlation_not_blank
        CHECK (length(btrim(correlation_id)) > 0),


    -- --------------------------------------------------------
    -- 2. A reason belongs to a rejection
    -- --------------------------------------------------------
    --
    -- Both directions. An APPROVED row carrying a rejection
    -- reason is a contradiction somebody would have to
    -- interpret; a REJECTED row without one is a refusal nobody
    -- can act on.

    CONSTRAINT pad_reason_matches_decision
        CHECK ((decision = 'REJECTED') = (rejection_reason IS NOT NULL))

);


-- ------------------------------------------------------------
-- 3. PHASE 12 - IDEMPOTENCY, AND ITS LIMIT
-- ------------------------------------------------------------
--
-- ---- WHAT A RETRY IS ----
--
-- The same authority, deciding about the same integration, with
-- the same correlation id. A network timeout, a retried job, a
-- double-clicked button: one decision, however many times the
-- request arrives.
--
-- ---- WHAT A NEW DECISION IS ----
--
-- The same authority deciding about the same integration with a
-- DIFFERENT correlation id. Circumstances change - evidence is
-- renewed, a provider fixes something, a rejection is revisited
-- - and the system must be able to record that. It records it
-- as a NEW ROW with a new id and a new timestamp; the old
-- decision stays exactly as it was.
--
-- The correlation id is therefore not decoration. It is the
-- caller's statement of "this is the same act" versus "this is
-- another act", and it is NOT NULL so nobody can decline to
-- make that statement.

CREATE UNIQUE INDEX IF NOT EXISTS idx_pad_idempotent
    ON production_approval_decisions (
        authority_id, environment, direction, network, provider,
        correlation_id);


-- The read path: "what has been decided about this rail",
-- newest first.
CREATE INDEX IF NOT EXISTS idx_pad_rail
    ON production_approval_decisions (
        environment, direction, network, provider, decided_at DESC);


-- "What has this approver decided", which is the question asked
-- about a person rather than about a rail.
CREATE INDEX IF NOT EXISTS idx_pad_approver
    ON production_approval_decisions (approver_id, decided_at DESC);


-- ------------------------------------------------------------
-- 4. Production decisions are refused, by the schema
-- ------------------------------------------------------------
--
-- The same separately-named constraint 025 and 026 carry, and
-- for the same reason: provisioning a real production decision
-- path means DROPPING A CONSTRAINT WITH THIS NAME, in a
-- migration, having read this comment.
--
-- It is the third independent lock. A production decision needs
-- a production approval authority (025 refuses one), which needs
-- a production provisioning authority (026 refuses one), and
-- this refuses the decision itself.

ALTER TABLE production_approval_decisions
    ADD CONSTRAINT pad_production_is_unapproved
    CHECK (environment <> 'PRODUCTION');


-- ------------------------------------------------------------
-- 5. The decision audit
-- ------------------------------------------------------------
--
-- PHASE 17. CP233's ARCHITECTURE - append-only by trigger, no
-- UPDATE, no DELETE, no TRUNCATE, server-side timestamp - in its
-- own table.
--
-- ---- WHY NOT production_approval_audit ----
--
-- Because that table cannot record a rejection. Its event CHECK
-- is APPROVED|SUPERSEDED|REVOKED|EXPIRED, and widening it would
-- mean putting "somebody declined" into a hash chain whose whole
-- shape says "this rail was approved". A REJECTED entry in that
-- chain would be read, by the next person and by every existing
-- query, as one more approval event.
--
-- CP233's table remains what it is: the record of an approval
-- DECISION ABOUT A RAIL in the activation sense. This one
-- records the ACT of deciding, either way.

CREATE TABLE IF NOT EXISTS production_approval_decision_audit (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    decision_id UUID NOT NULL
        CONSTRAINT pad_audit_decision_fk
        REFERENCES production_approval_decisions (id),

    authority_id UUID NOT NULL
        CONSTRAINT pad_audit_authority_fk
        REFERENCES production_approval_authorities (id),

    approver_id UUID NOT NULL
        CONSTRAINT pad_audit_approver_fk
        REFERENCES users (id),

    -- ---- THE TWO-PERSON RULE, CARRIED FORWARD ----
    --
    -- PHASE 5. CP239 established provisioner != approver and
    -- enforced it when the authority was created. This carries
    -- the provisioner's identity into the DECISION evidence, so
    -- an auditor reading one row can see both people without
    -- reconstructing the chain - and the CHECK below means the
    -- row cannot claim they were the same person.
    provisioner_id UUID NOT NULL
        CONSTRAINT pad_audit_provisioner_fk
        REFERENCES users (id),

    CONSTRAINT pad_audit_two_person
        CHECK (provisioner_id <> approver_id),

    decision VARCHAR(16) NOT NULL
        CONSTRAINT pad_audit_decision_check
        CHECK (decision IN ('APPROVED', 'REJECTED')),

    environment VARCHAR(16) NOT NULL,
    direction VARCHAR(16) NOT NULL,
    network VARCHAR(32) NOT NULL,
    provider VARCHAR(64) NOT NULL,

    evidence_identity CHAR(64) NOT NULL,
    evidence_digest CHAR(64) NOT NULL,

    correlation_id VARCHAR(80) NOT NULL,

    -- Server time. No application supplies it.
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()

);


CREATE INDEX IF NOT EXISTS idx_pad_audit_decision
    ON production_approval_decision_audit (decision_id);

CREATE INDEX IF NOT EXISTS idx_pad_audit_approver
    ON production_approval_decision_audit (
        approver_id, occurred_at);


-- ------------------------------------------------------------
-- 6. THE DECISION IS IMMUTABLE. COMPLETELY.
-- ------------------------------------------------------------
--
-- PHASE 11. Unlike 025's authority - which must stay suspendable
-- and revocable - a decision has NO mutable half at all. It is a
-- statement about a moment, and a moment does not change.
--
-- The mutation this prevents is the one that matters most:
--
--     UPDATE production_approval_decisions
--        SET decision = 'APPROVED'
--      WHERE decision = 'REJECTED';
--
-- Nothing about that row would look new. The audit would show a
-- decision taken in March, and what it said in December would be
-- something nobody decided.
--
-- Changing one's mind means a NEW DECISION: a new row, a new
-- correlation id, a new timestamp, and the old one left visible
-- beside it. That is what "do not overwrite history" means in
-- practice.

CREATE OR REPLACE FUNCTION production_approval_decision_is_immutable()
RETURNS TRIGGER AS $$
BEGIN

    RAISE EXCEPTION
        'a production approval decision is immutable: % is '
        'refused - record a new decision instead',
        TG_OP
        USING ERRCODE = 'restrict_violation';

END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS pad_no_update
    ON production_approval_decisions;

CREATE TRIGGER pad_no_update
    BEFORE UPDATE ON production_approval_decisions
    FOR EACH ROW
    EXECUTE FUNCTION production_approval_decision_is_immutable();


DROP TRIGGER IF EXISTS pad_no_delete
    ON production_approval_decisions;

CREATE TRIGGER pad_no_delete
    BEFORE DELETE ON production_approval_decisions
    FOR EACH ROW
    EXECUTE FUNCTION production_approval_decision_is_immutable();


DROP TRIGGER IF EXISTS pad_no_truncate
    ON production_approval_decisions;

CREATE TRIGGER pad_no_truncate
    BEFORE TRUNCATE ON production_approval_decisions
    FOR EACH STATEMENT
    EXECUTE FUNCTION production_approval_decision_is_immutable();


DROP TRIGGER IF EXISTS pad_audit_no_update
    ON production_approval_decision_audit;

CREATE TRIGGER pad_audit_no_update
    BEFORE UPDATE ON production_approval_decision_audit
    FOR EACH ROW
    EXECUTE FUNCTION production_approval_decision_is_immutable();


DROP TRIGGER IF EXISTS pad_audit_no_delete
    ON production_approval_decision_audit;

CREATE TRIGGER pad_audit_no_delete
    BEFORE DELETE ON production_approval_decision_audit
    FOR EACH ROW
    EXECUTE FUNCTION production_approval_decision_is_immutable();


DROP TRIGGER IF EXISTS pad_audit_no_truncate
    ON production_approval_decision_audit;

CREATE TRIGGER pad_audit_no_truncate
    BEFORE TRUNCATE ON production_approval_decision_audit
    FOR EACH STATEMENT
    EXECUTE FUNCTION production_approval_decision_is_immutable();


-- ------------------------------------------------------------
-- 7. A DECISION IS NOT AN ACTIVATION STATE
-- ------------------------------------------------------------
--
-- PHASE 15 and 16, as a schema fact.
--
-- There is no `active` column, no `enabled` column, no
-- `allowlisted` column and no status. Nothing in this table can
-- be read as "this rail is on", because there is no field that
-- could carry that meaning.
--
-- The separation is ARCHITECTURAL rather than remembered: the
-- decision service cannot activate a rail not because it
-- carefully does not call activation, but because the only
-- thing it can write is a row in a table with no activation
-- column, in a schema where the allowlists are application
-- constants that no SQL statement reaches at all.
--
-- What CP232's ACTIVATION_ELIGIBLE means here is a READ-ONLY
-- PREREQUISITE: `eligibility_state` records the rung the
-- integration stood on, and recording it enables nothing.


-- ------------------------------------------------------------
-- 8. THE APPROVER MUST BE THE HOLDER, AND THE SCOPE MUST MATCH
-- ------------------------------------------------------------
--
-- PHASE 4 and 18, enforced where no code path can miss them.
--
-- The trigger reads the authority the decision names and refuses
-- unless:
--
--   * it exists, is ACTIVE and is unexpired  - a revoked or
--     lapsed authority decides nothing, whatever the
--     application believed when it started the transaction
--   * it names the APPROVAL capability - not the provisioner's,
--     and not anything else
--   * its holder IS the approver - so `approver_id` cannot be
--     some other person's id passed in alongside a valid
--     authority
--   * its scope matches the decision on all four axes - the
--     decision cannot be broader than the authority that
--     permitted it, and cannot be narrower-but-different either
--
-- A trigger rather than CHECKs because every one of these is a
-- question about another row.

CREATE OR REPLACE FUNCTION production_approval_decision_is_authorized()
RETURNS TRIGGER AS $$
DECLARE
    auth production_approval_authorities%ROWTYPE;
BEGIN

    SELECT * INTO auth
    FROM production_approval_authorities
    WHERE id = NEW.authority_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'no such approval authority'
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF auth.capability <> 'PRODUCTION_ACTIVATION_APPROVER' THEN
        RAISE EXCEPTION
            'the named authority is not an approval authority'
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF auth.status <> 'ACTIVE' OR auth.expires_at <= now() THEN
        RAISE EXCEPTION
            'the approval authority is not live: status %, '
            'expires %', auth.status, auth.expires_at
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF auth.user_id <> NEW.approver_id THEN
        RAISE EXCEPTION
            'the approver must be the holder of the authority '
            'being used'
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF auth.environment IS DISTINCT FROM NEW.environment
        OR auth.direction IS DISTINCT FROM NEW.direction
        OR auth.network IS DISTINCT FROM NEW.network
        OR auth.provider IS DISTINCT FROM NEW.provider
    THEN
        RAISE EXCEPTION
            'scope mismatch: an authority for %/%/%/% cannot '
            'decide about %/%/%/%',
            auth.environment, auth.direction, auth.network,
            auth.provider,
            NEW.environment, NEW.direction, NEW.network,
            NEW.provider
            USING ERRCODE = 'restrict_violation';
    END IF;

    -- ---- PHASE 9: APPROVED IS STRICTER THAN REJECTED ----
    --
    -- A rejection may be recorded about an integration in any
    -- state - that is what a rejection is FOR. An approval may
    -- not: it requires the integration to have been standing on
    -- CP232's top rung with a CP234-VALID record, and both are
    -- columns the application filled from what it actually
    -- verified.
    --
    -- Stated in the database as well as the service because it
    -- is the asymmetry the whole checkpoint turns on, and an
    -- application check is only as good as the last person who
    -- edited it.
    IF NEW.decision = 'APPROVED'
        AND (NEW.eligibility_state <> 'ACTIVATION_ELIGIBLE'
             OR NEW.verification_status <> 'VALID')
    THEN
        RAISE EXCEPTION
            'APPROVED requires ACTIVATION_ELIGIBLE and VALID: '
            'got % and %',
            NEW.eligibility_state, NEW.verification_status
            USING ERRCODE = 'restrict_violation';
    END IF;

    -- ---- AND IT MAY NOT REST ON NOTHING ----
    --
    -- PHASE 13. `evidence_identity` is NOT NULL, so a decision
    -- always names its evidence - but a REJECTION is often taken
    -- when nothing has been gathered yet, and the empty set has
    -- an identity like any other set.
    --
    -- The literal below is sha256('CP240:NO_EVIDENCE'), the same
    -- constant the contract exports as NO_EVIDENCE_IDENTITY. It
    -- is written out here rather than computed so the database
    -- does not depend on the application agreeing with it; the
    -- suite asserts the two are equal, so changing one alone
    -- fails a test rather than passing quietly.
    --
    -- A rejection may carry it. An approval may not: "everything
    -- was checked and held" and "there was nothing to check" are
    -- not the same sentence.
    IF NEW.decision = 'APPROVED'
        AND (NEW.evidence_identity =
                'c5ef846df2f823d94d0fa88b08cf31c6694337f53acf529633203e3202f1b576'
             OR NEW.evidence_digest =
                'c5ef846df2f823d94d0fa88b08cf31c6694337f53acf529633203e3202f1b576')
    THEN
        RAISE EXCEPTION
            'APPROVED cannot rest on the empty evidence set'
            USING ERRCODE = 'restrict_violation';
    END IF;

    RETURN NEW;

END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS pad_needs_authority
    ON production_approval_decisions;

CREATE TRIGGER pad_needs_authority
    BEFORE INSERT ON production_approval_decisions
    FOR EACH ROW
    EXECUTE FUNCTION
        production_approval_decision_is_authorized();


-- ------------------------------------------------------------
-- 9. What these are
-- ------------------------------------------------------------

COMMENT ON TABLE production_approval_decisions IS
    'CP240. What an authorized approver decided about one exact '
    '(environment, direction, network, provider), recorded as a '
    'durable historical fact. APPROVED or REJECTED - a closed '
    'vocabulary, deliberately not a boolean, because a boolean '
    'invites a query that reads a DECISION as a STATE. There is '
    'no active, enabled or allowlisted column: a decision '
    'cannot be read as an activation and the service that '
    'writes it cannot activate anything. Completely immutable - '
    'UPDATE, DELETE and TRUNCATE are all refused; changing '
    'one''s mind means a new row with a new correlation id. '
    'APPROVED additionally requires CP232 ACTIVATION_ELIGIBLE '
    'and CP234 VALID, enforced by trigger. A PRODUCTION row is '
    'refused by pad_production_is_unapproved. This migration '
    'inserts nothing.';

COMMENT ON COLUMN production_approval_decisions.evidence_identity IS
    'CP240 PHASE 13. The exact evidence the decision rested on, '
    'stored and never recomputed. If the world changes '
    'afterwards this does not, so an older approval cannot '
    'silently become the justification for a newer state - '
    'CP235 drift detection is what notices the difference.';

COMMENT ON COLUMN production_approval_decisions.correlation_id IS
    'CP240 PHASE 12. The caller''s statement of "this is the '
    'same act". NOT NULL, so nobody can decline to make it. A '
    'retry with the same value is one decision; a later '
    'decision with a new value is a second row beside the '
    'first, never an overwrite.';

COMMENT ON TABLE production_approval_decision_audit IS
    'CP240. Append-only evidence of every decision: which '
    'decision, which authority, which approver, which '
    'PROVISIONER, which scope, which evidence. '
    'provisioner_id <> approver_id is a CHECK, so CP239''s '
    'two-person rule is visible in the decision evidence and '
    'not merely asserted by code. Separate from '
    'production_approval_audit because that table''s event '
    'vocabulary cannot record a rejection, and a REJECTED entry '
    'in a chain shaped like approvals would be read as one.';


COMMIT;
