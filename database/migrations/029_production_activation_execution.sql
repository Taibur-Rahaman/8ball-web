-- ============================================================
-- 029 - PRODUCTION ACTIVATION EXECUTION
-- ============================================================
--
-- CP242. The boundary that would SOMEDAY perform a production
-- activation - built so that this repository remains
-- permanently fail-closed.
--
-- ---- IT EXECUTES NOTHING ----
--
-- This migration inserts NOTHING. It creates three tables, all
-- empty when it finishes. A PRODUCTION execution is unwritable
-- for six independent reasons, each with its own separately
-- named constraint that somebody must drop deliberately:
--
--   025  a PRODUCTION approval authority       refused
--   026  a PRODUCTION provisioning authority   refused
--   027  a PRODUCTION approval decision        refused
--   028  a PRODUCTION activation authority     refused
--   028  a PRODUCTION handoff                  refused
--   029  a PRODUCTION executor authority, and
--        a PRODUCTION execution                refused
--
-- ---- WHAT PHASE 0 FOUND, BY RUNNING EVERY CANDIDATE ----
--
-- Each candidate was CALLED and the world snapshotted before
-- and after. Three functions in the whole platform can change
-- production posture, and all three write the same private Map
-- inside NetworkRegistry:
--
--   registerProductionValidator      NO-CHANGE (refused: the
--                                    CP230 attestation gate)
--   __registerValidatorForTests      MUTATED
--   __clearValidatorsForTests        MUTATED
--
-- The two that mutated are the TEST hooks, and they are in this
-- list on purpose: they prove the snapshot detector is not
-- blind. A classification run in which nothing ever changes
-- proves nothing.
--
-- Everything else is an immutable constant. Ten write attempts,
-- ten TypeErrors, state unchanged every time: pushing to either
-- allowlist, assigning an index, defineProperty, splice, and
-- assigning to each of DEPOSIT_RAIL_IMPLEMENTED,
-- WITHDRAWAL_SEND_IMPLEMENTED and COMPLIANCE_POLICY_CONFIGURED,
-- plus ALLOWED_JURISDICTIONS and KNOWN_NETWORKS.
--
-- And there is NO provider registry and NO credential registry
-- to speak of: asked for every exported function whose name
-- matches register/set/add/enable/configure/activate,
-- NetworkActivationContract returns [], ProviderCompatibility-
-- Contract returns [], ComplianceModel returns []. The
-- NetworkRegistry hits are the three validator functions above
-- plus `registeredValidatorCount`, `validateAddress` and
-- `checkAddressShape` - read-only classifiers whose NAMES
-- merely contain the substring. That trap is pinned by a test.

BEGIN;


-- ------------------------------------------------------------
-- 1. PHASE 2 - THE FIFTH CAPABILITY
-- ------------------------------------------------------------
--
-- ---- WHY A FIFTH, AND NOT A REUSE OF THE FOURTH ----
--
-- CP241's PRODUCTION_ACTIVATION_OPERATOR examines a decision
-- and says "as of this instant, nothing has drifted". That is a
-- judgement about paperwork. EXECUTING is reaching out and
-- changing the world, and the person who declared the paperwork
-- clean should not also be the person who acts on it - for the
-- same reason CP239 separated the provisioner from the approver
-- and CP241 separated the operator from the approver.
--
-- So the production chain is now FOUR people:
--
--   provisioner != approver != activation operator != executor
--
-- Each link was added because the previous checkpoint's
-- strongest argument was "whoever is trusted with X is
-- obviously trusted with X+1", and each is refused.

CREATE TABLE IF NOT EXISTS production_activation_executor_authorities (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    user_id UUID NOT NULL
        CONSTRAINT paexec_authority_user_fk
        REFERENCES users (id),

    -- Exactly one value. Not a vocabulary, a constant.
    capability VARCHAR(48) NOT NULL
        CONSTRAINT paexec_authority_capability_check
        CHECK (capability = 'PRODUCTION_ACTIVATION_EXECUTOR'),

    environment VARCHAR(16) NOT NULL
        CONSTRAINT paexec_authority_environment_check
        CHECK (environment IN ('PRODUCTION', 'SCRATCH', 'TEST')),

    direction VARCHAR(16) NOT NULL
        CONSTRAINT paexec_authority_direction_check
        CHECK (direction IN ('DEPOSIT', 'PAYOUT')),

    network VARCHAR(32) NOT NULL
        CONSTRAINT paexec_authority_network_check
        CHECK (network IN (
            'USDT_TRON', 'USDT_ETHEREUM', 'USDT_BSC',
            'USDT_POLYGON', 'USDT_SOLANA', 'USDT_ARBITRUM')),

    provider VARCHAR(64) NOT NULL
        CONSTRAINT paexec_authority_provider_check
        CHECK (
            length(btrim(provider)) > 0
            AND provider = btrim(provider)
            AND provider !~ '[*%?]'
            AND upper(provider) NOT IN ('ALL', 'ANY', 'EVERY', '-')
        ),

    status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE'
        CONSTRAINT paexec_authority_status_check
        CHECK (status IN ('ACTIVE', 'SUSPENDED', 'REVOKED')),

    granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    granted_by UUID NOT NULL
        CONSTRAINT paexec_authority_granted_by_fk
        REFERENCES users (id),

    expires_at TIMESTAMPTZ NOT NULL,

    suspended_at TIMESTAMPTZ,
    suspended_by UUID
        CONSTRAINT paexec_authority_suspended_by_fk
        REFERENCES users (id),

    revoked_at TIMESTAMPTZ,
    revoked_by UUID
        CONSTRAINT paexec_authority_revoked_by_fk
        REFERENCES users (id),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT paexec_authority_term_is_finite
        CHECK (expires_at > granted_at),

    CONSTRAINT paexec_authority_no_self_grant
        CHECK (granted_by <> user_id)

);


ALTER TABLE production_activation_executor_authorities
    ADD CONSTRAINT paexec_authority_production_is_unprovisioned
    CHECK (environment <> 'PRODUCTION');


CREATE UNIQUE INDEX IF NOT EXISTS idx_paexec_authority_live
    ON production_activation_executor_authorities (
        user_id, capability, environment, direction, network,
        provider)
    WHERE status = 'ACTIVE';


-- ------------------------------------------------------------
-- 2. PHASE 6 - THE DURABLE EXECUTION RECORD
-- ------------------------------------------------------------
--
-- What was ATTEMPTED, by whom, against which handoff, on which
-- evidence, and what came of it. Immutable only.
--
-- ---- IT IS AN ATTEMPT, NOT AN ACTIVATION ----
--
-- PHASE 5. A row here records that somebody with the right
-- authority reached the end of the boundary and found nothing
-- to run. It is not a record that a rail came up, and it cannot
-- become one: there is no `activated` column, no `performed`
-- column, and the outcome vocabulary has no success value.

CREATE TABLE IF NOT EXISTS production_activation_executions (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    -- ---- PHASE 3: THE EXACT HANDOFF ----
    --
    -- A NOT NULL foreign key to one CP241 handoff. Everything
    -- below - environment, direction, network, provider,
    -- decision identity, evidence identity - is COPIED FROM IT
    -- by the service and re-checked against it by the trigger
    -- in section 5. The request supplies none of them.
    handoff_id UUID NOT NULL
        CONSTRAINT pae_handoff_fk
        REFERENCES production_activation_handoffs (id),

    -- Carried alongside the handoff so an auditor can follow the
    -- chain in either direction without a join, and re-checked
    -- against the handoff by the trigger so the two cannot
    -- disagree.
    decision_id UUID NOT NULL
        CONSTRAINT pae_decision_fk
        REFERENCES production_approval_decisions (id),

    -- Which EXECUTOR authority permitted the attempt. Not the
    -- activation authority - that one is reachable through the
    -- handoff, and is a different person's.
    executor_authority_id UUID NOT NULL
        CONSTRAINT pae_executor_authority_fk
        REFERENCES production_activation_executor_authorities (id),

    executed_by UUID NOT NULL
        CONSTRAINT pae_executed_by_fk
        REFERENCES users (id),

    -- ---- PHASE 1: THE RESULT IS NOT A BOOLEAN ----
    --
    -- `activated boolean` would have been shorter and is exactly
    -- what this column refuses to be. A boolean invites
    -- `WHERE activated`, and that query reads an ATTEMPT as a
    -- STATE - one rename from being the system's record that a
    -- money rail is live.
    --
    -- Two values, and neither is a success:
    --
    --   REFUSED          a precondition did not hold
    --   NOT_IMPLEMENTED  everything held, and there is still
    --                    nothing in this deployment to run
    --
    -- There is deliberately no PERFORMED, no SUCCEEDED and no
    -- COMPLETED. The day an implementation exists it will need a
    -- new value, added in a migration, by somebody who has read
    -- this paragraph.
    outcome VARCHAR(24) NOT NULL
        CONSTRAINT pae_outcome_check
        CHECK (outcome IN ('REFUSED', 'NOT_IMPLEMENTED')),

    -- Said twice, separately named, so a future checkpoint
    -- widening the vocabulary must drop a constraint whose name
    -- says what it is doing.
    CONSTRAINT pae_outcome_is_not_a_success
        CHECK (outcome NOT IN (
            'PERFORMED', 'SUCCEEDED', 'COMPLETED', 'ACTIVATED',
            'ACTIVE', 'ENABLED', 'LIVE', 'DONE', 'OK', 'TRUE')),

    -- ---- A CLOSED REFUSAL VOCABULARY ----
    --
    -- Each names a RULE that was not satisfied. None says what a
    -- regulator decided, which vendor reported what, or anything
    -- about a person.
    refusal_reason VARCHAR(48)
        CONSTRAINT pae_refusal_reason_check
        CHECK (refusal_reason IS NULL OR refusal_reason IN (
            'HANDOFF_NOT_ELIGIBLE',
            'HANDOFF_NOT_FOUND',
            'EVIDENCE_IDENTITY_CHANGED',
            'EVIDENCE_STALE',
            'DECISION_IDENTITY_CHANGED',
            'DECISION_SUPERSEDED',
            'DECISION_NO_LONGER_VERIFIABLE',
            'NOT_ACTIVATION_ELIGIBLE',
            'COMPLIANCE_NOT_SATISFIED',
            'MONEY_RAIL_NOT_READY',
            'BACKUP_OPERATIONS_NOT_READY',
            'VALIDATOR_NOT_READY',
            'PROVIDER_NOT_COMPATIBLE',
            'CREDENTIALS_NOT_CONFIGURED',
            'NETWORK_NOT_SUPPORTED',
            'DRIFT_DETECTED')),

    -- Both directions, matching 027 and 028's shape.
    CONSTRAINT pae_reason_matches_outcome
        CHECK ((outcome = 'REFUSED') = (refusal_reason IS NOT NULL)),

    -- ---- THE SCOPE, COPIED FROM THE HANDOFF ----
    environment VARCHAR(16) NOT NULL
        CONSTRAINT pae_environment_check
        CHECK (environment IN ('PRODUCTION', 'SCRATCH', 'TEST')),

    direction VARCHAR(16) NOT NULL
        CONSTRAINT pae_direction_check
        CHECK (direction IN ('DEPOSIT', 'PAYOUT')),

    network VARCHAR(32) NOT NULL
        CONSTRAINT pae_network_check
        CHECK (network IN (
            'USDT_TRON', 'USDT_ETHEREUM', 'USDT_BSC',
            'USDT_POLYGON', 'USDT_SOLANA', 'USDT_ARBITRUM')),

    provider VARCHAR(64) NOT NULL
        CONSTRAINT pae_provider_check
        CHECK (
            length(btrim(provider)) > 0
            AND provider = btrim(provider)
            AND provider !~ '[*%?]'
            AND upper(provider) NOT IN ('ALL', 'ANY', 'EVERY', '-')
        ),

    -- ---- PHASE 4: WHAT WAS RE-VERIFIED AT EXECUTION TIME ----
    --
    -- Three identities, stored side by side:
    --
    --   decision_identity          what the decision SAID
    --   evidence_identity          what the approval RESTED ON
    --   current_evidence_identity  what the world says NOW
    --
    -- A previously eligible handoff must fail if the platform
    -- has drifted, and storing all three means the difference is
    -- visible afterwards without reconstruction.
    decision_identity CHAR(64) NOT NULL
        CONSTRAINT pae_decision_identity_is_sha256
        CHECK (decision_identity ~ '^[0-9a-f]{64}$'),

    evidence_identity CHAR(64) NOT NULL
        CONSTRAINT pae_evidence_identity_is_sha256
        CHECK (evidence_identity ~ '^[0-9a-f]{64}$'),

    current_evidence_identity CHAR(64) NOT NULL
        CONSTRAINT pae_current_evidence_is_sha256
        CHECK (current_evidence_identity ~ '^[0-9a-f]{64}$'),

    attempted_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- PHASE 8. What makes a retry a retry.
    correlation_id VARCHAR(80) NOT NULL
        CONSTRAINT pae_correlation_not_blank
        CHECK (length(btrim(correlation_id)) > 0)

);


ALTER TABLE production_activation_executions
    ADD CONSTRAINT pae_production_is_unexecuted
    CHECK (environment <> 'PRODUCTION');


-- ------------------------------------------------------------
-- 3. PHASE 8 - IDEMPOTENCY
-- ------------------------------------------------------------
--
-- The invariant: the same executor, against the same handoff,
-- under the same correlation id, is ONE attempt however many
-- times the request arrives.
--
-- A different correlation id is a SEPARATE ATTEMPT and gets its
-- own row, because the world changes and a later attempt is a
-- new fact. What must not happen is the later row overwriting
-- the earlier one - and it cannot, because the rows are
-- immutable.
--
-- The OUTCOME is deliberately absent from the key. With it, one
-- retry could record NOT_IMPLEMENTED beside REFUSED for a
-- single attempt, and nothing would say which was meant.

CREATE UNIQUE INDEX IF NOT EXISTS idx_pae_idempotent
    ON production_activation_executions (
        handoff_id, executor_authority_id, correlation_id);


CREATE INDEX IF NOT EXISTS idx_pae_handoff
    ON production_activation_executions (handoff_id);

CREATE INDEX IF NOT EXISTS idx_pae_executor
    ON production_activation_executions (
        executed_by, attempted_at DESC);


-- ------------------------------------------------------------
-- 4. THE EXECUTION RECORD IS IMMUTABLE
-- ------------------------------------------------------------
--
-- The mutation this prevents:
--
--     UPDATE production_activation_executions
--        SET outcome = 'PERFORMED' WHERE outcome = 'REFUSED';
--
-- Nothing about that row would look new, and the system would
-- believe an activation happened that nobody performed.

CREATE OR REPLACE FUNCTION production_execution_is_immutable()
RETURNS TRIGGER AS $$
BEGIN

    RAISE EXCEPTION
        'a production activation execution record is immutable: '
        '% is refused - record a new attempt instead',
        TG_OP
        USING ERRCODE = 'restrict_violation';

END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS pae_no_update
    ON production_activation_executions;
CREATE TRIGGER pae_no_update
    BEFORE UPDATE ON production_activation_executions
    FOR EACH ROW
    EXECUTE FUNCTION production_execution_is_immutable();

DROP TRIGGER IF EXISTS pae_no_delete
    ON production_activation_executions;
CREATE TRIGGER pae_no_delete
    BEFORE DELETE ON production_activation_executions
    FOR EACH ROW
    EXECUTE FUNCTION production_execution_is_immutable();

DROP TRIGGER IF EXISTS pae_no_truncate
    ON production_activation_executions;
CREATE TRIGGER pae_no_truncate
    BEFORE TRUNCATE ON production_activation_executions
    FOR EACH STATEMENT
    EXECUTE FUNCTION production_execution_is_immutable();


-- The executor authority: scope and term frozen, lifecycle
-- writable, never removed. 028's shape, for 028's reasons.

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

    NEW.updated_at := now();
    RETURN NEW;

END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS paexec_authority_freeze_scope
    ON production_activation_executor_authorities;
CREATE TRIGGER paexec_authority_freeze_scope
    BEFORE UPDATE ON production_activation_executor_authorities
    FOR EACH ROW
    EXECUTE FUNCTION production_executor_scope_is_frozen();


CREATE OR REPLACE FUNCTION production_executor_authority_kept()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION
        'an executor authority is never removed: % is refused - '
        'revoke it instead', TG_OP
        USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS paexec_authority_no_delete
    ON production_activation_executor_authorities;
CREATE TRIGGER paexec_authority_no_delete
    BEFORE DELETE ON production_activation_executor_authorities
    FOR EACH ROW
    EXECUTE FUNCTION production_executor_authority_kept();

DROP TRIGGER IF EXISTS paexec_authority_no_truncate
    ON production_activation_executor_authorities;
CREATE TRIGGER paexec_authority_no_truncate
    BEFORE TRUNCATE ON production_activation_executor_authorities
    FOR EACH STATEMENT
    EXECUTE FUNCTION production_executor_authority_kept();


-- ------------------------------------------------------------
-- 5. THE BINDING NO CALLER CAN MISS
-- ------------------------------------------------------------
--
-- PHASE 3 and 4, enforced where the application cannot forget.
--
-- Refuses unless:
--
--   * the handoff exists and is ELIGIBLE - a REFUSED handoff
--     executes nothing, and neither does the absence of one
--   * the execution's four axes equal the HANDOFF's four axes
--   * its decision id, decision identity and evidence identity
--     all equal the handoff's - so an execution cannot quietly
--     name different paperwork from the examination it claims
--     to rest on
--   * the executor authority is ACTIVE, unexpired, holds the
--     EXECUTOR capability, is held by the executor, and covers
--     the rail
--   * PHASE 2's separation: the executor is NOT the activation
--     operator who cleared the handoff, and NOT the approver who
--     made the decision

CREATE OR REPLACE FUNCTION production_execution_is_bound()
RETURNS TRIGGER AS $$
DECLARE
    hand production_activation_handoffs%ROWTYPE;
    dec production_approval_decisions%ROWTYPE;
    exec production_activation_executor_authorities%ROWTYPE;
BEGIN

    SELECT * INTO hand
    FROM production_activation_handoffs
    WHERE id = NEW.handoff_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'no such activation handoff'
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF hand.state <> 'ELIGIBLE' THEN
        RAISE EXCEPTION
            'an execution may only rest on an ELIGIBLE handoff: '
            'this one is %', hand.state
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF hand.decision_id IS DISTINCT FROM NEW.decision_id THEN
        RAISE EXCEPTION
            'the execution names a different decision from the '
            'handoff it rests on'
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF hand.environment IS DISTINCT FROM NEW.environment
        OR hand.direction IS DISTINCT FROM NEW.direction
        OR hand.network IS DISTINCT FROM NEW.network
        OR hand.provider IS DISTINCT FROM NEW.provider
    THEN
        RAISE EXCEPTION
            'scope mismatch: a handoff for %/%/%/% cannot '
            'execute %/%/%/%',
            hand.environment, hand.direction, hand.network,
            hand.provider,
            NEW.environment, NEW.direction, NEW.network,
            NEW.provider
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF hand.decision_identity IS DISTINCT FROM NEW.decision_identity
        OR hand.evidence_identity IS DISTINCT FROM
            NEW.evidence_identity
    THEN
        RAISE EXCEPTION
            'the execution names different paperwork from the '
            'handoff it rests on'
            USING ERRCODE = 'restrict_violation';
    END IF;

    SELECT * INTO exec
    FROM production_activation_executor_authorities
    WHERE id = NEW.executor_authority_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'no such executor authority'
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF exec.capability <> 'PRODUCTION_ACTIVATION_EXECUTOR' THEN
        RAISE EXCEPTION
            'the named authority is not an executor authority'
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF exec.status <> 'ACTIVE' OR exec.expires_at <= now() THEN
        RAISE EXCEPTION
            'the executor authority is not live: status %, '
            'expires %', exec.status, exec.expires_at
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF exec.user_id <> NEW.executed_by THEN
        RAISE EXCEPTION
            'the executor must be the holder of the executor '
            'authority being used'
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF exec.environment IS DISTINCT FROM NEW.environment
        OR exec.direction IS DISTINCT FROM NEW.direction
        OR exec.network IS DISTINCT FROM NEW.network
        OR exec.provider IS DISTINCT FROM NEW.provider
    THEN
        RAISE EXCEPTION
            'the executor authority does not cover this rail'
            USING ERRCODE = 'restrict_violation';
    END IF;

    -- ---- PHASE 2: THE THIRD AND FOURTH SEPARATIONS ----
    IF NEW.executed_by = hand.requested_by THEN
        RAISE EXCEPTION
            'the executor must not be the activation operator '
            'who cleared the handoff'
            USING ERRCODE = 'restrict_violation';
    END IF;

    SELECT * INTO dec
    FROM production_approval_decisions
    WHERE id = NEW.decision_id;

    IF FOUND AND NEW.executed_by = dec.approver_id THEN
        RAISE EXCEPTION
            'the executor must not be the approver'
            USING ERRCODE = 'restrict_violation';
    END IF;

    RETURN NEW;

END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS pae_needs_handoff
    ON production_activation_executions;
CREATE TRIGGER pae_needs_handoff
    BEFORE INSERT ON production_activation_executions
    FOR EACH ROW
    EXECUTE FUNCTION production_execution_is_bound();


-- ------------------------------------------------------------
-- 6. PHASE 7 - THE AUDIT, JOINED TO CP241'S CHAIN
-- ------------------------------------------------------------
--
-- ---- WHY THIS IS NOT A PARALLEL FRAMEWORK ----
--
-- PHASE 7 says append to the existing tamper-evident chain and
-- do not build a second framework. The FRAMEWORK is CP233's:
-- append-only by trigger, no UPDATE, no DELETE, no TRUNCATE,
-- server-side timestamp. That is exactly what this table uses,
-- and it is the fourth table to use it rather than the first.
--
-- What it does NOT do is widen CP241's event vocabulary.
-- `production_activation_handoff_audit` carries a separately
-- named constraint - `pah_audit_event_is_not_activation` -
-- whose whole purpose is that the handoff chain can never say
-- ACTIVATION. Adding an execution event there would destroy the
-- guarantee CP241 exists to provide.
--
-- Instead this table CARRIES THE LINK: `handoff_audit_id` is a
-- NOT NULL foreign key onto the CP241 audit row, so the chains
-- are JOINED rather than parallel. An auditor walks one chain
-- into the other and back, and no row anywhere claims a rail
-- came up.

CREATE TABLE IF NOT EXISTS production_activation_execution_audit (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    execution_id UUID NOT NULL
        CONSTRAINT pae_audit_execution_fk
        REFERENCES production_activation_executions (id),

    -- The join into CP241's chain. NOT NULL: an execution audit
    -- that could not name the handoff examination it followed
    -- would be the start of a second, free-floating history.
    handoff_audit_id UUID NOT NULL
        CONSTRAINT pae_audit_handoff_audit_fk
        REFERENCES production_activation_handoff_audit (id),

    handoff_id UUID NOT NULL
        CONSTRAINT pae_audit_handoff_fk
        REFERENCES production_activation_handoffs (id),

    decision_id UUID NOT NULL
        CONSTRAINT pae_audit_decision_fk
        REFERENCES production_approval_decisions (id),

    executor_authority_id UUID NOT NULL
        CONSTRAINT pae_audit_executor_authority_fk
        REFERENCES production_activation_executor_authorities (id),

    -- ---- ALL FOUR PEOPLE, IN ONE ROW ----
    provisioner_id UUID NOT NULL
        CONSTRAINT pae_audit_provisioner_fk
        REFERENCES users (id),

    approver_id UUID NOT NULL
        CONSTRAINT pae_audit_approver_fk
        REFERENCES users (id),

    activation_operator_id UUID NOT NULL
        CONSTRAINT pae_audit_operator_fk
        REFERENCES users (id),

    executor_id UUID NOT NULL
        CONSTRAINT pae_audit_executor_fk
        REFERENCES users (id),

    -- The whole chain, as CHECKs, so the separation is visible
    -- in the evidence rather than merely asserted by code. Six
    -- pairs, because four people have six pairings and every one
    -- of them matters.
    CONSTRAINT pae_audit_executor_is_not_operator
        CHECK (executor_id <> activation_operator_id),

    CONSTRAINT pae_audit_executor_is_not_approver
        CHECK (executor_id <> approver_id),

    CONSTRAINT pae_audit_executor_is_not_provisioner
        CHECK (executor_id <> provisioner_id),

    CONSTRAINT pae_audit_operator_is_not_approver
        CHECK (activation_operator_id <> approver_id),

    CONSTRAINT pae_audit_operator_is_not_provisioner
        CHECK (activation_operator_id <> provisioner_id),

    CONSTRAINT pae_audit_approver_is_not_provisioner
        CHECK (approver_id <> provisioner_id),

    -- ---- THE EVENT, AND WHAT IT CANNOT SAY ----
    event VARCHAR(32) NOT NULL
        CONSTRAINT pae_audit_event_check
        CHECK (event IN (
            'EXECUTION_ATTEMPTED', 'EXECUTION_REFUSED')),

    CONSTRAINT pae_audit_event_is_not_an_activation
        CHECK (event NOT IN (
            'ACTIVATED', 'ACTIVATION', 'ACTIVATION_PERFORMED',
            'EXECUTION_PERFORMED', 'EXECUTION_SUCCEEDED',
            'ENABLED', 'RAIL_ENABLED', 'LIVE')),

    outcome VARCHAR(24) NOT NULL
        CONSTRAINT pae_audit_outcome_check
        CHECK (outcome IN ('REFUSED', 'NOT_IMPLEMENTED')),

    environment VARCHAR(16) NOT NULL,
    direction VARCHAR(16) NOT NULL,
    network VARCHAR(32) NOT NULL,
    provider VARCHAR(64) NOT NULL,

    decision_identity CHAR(64) NOT NULL,
    evidence_identity CHAR(64) NOT NULL,
    current_evidence_identity CHAR(64) NOT NULL,

    correlation_id VARCHAR(80) NOT NULL,

    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()

);


CREATE INDEX IF NOT EXISTS idx_pae_audit_execution
    ON production_activation_execution_audit (execution_id);

CREATE INDEX IF NOT EXISTS idx_pae_audit_chain
    ON production_activation_execution_audit (handoff_audit_id);

CREATE INDEX IF NOT EXISTS idx_pae_audit_executor
    ON production_activation_execution_audit (
        executor_id, occurred_at);


DROP TRIGGER IF EXISTS pae_audit_no_update
    ON production_activation_execution_audit;
CREATE TRIGGER pae_audit_no_update
    BEFORE UPDATE ON production_activation_execution_audit
    FOR EACH ROW
    EXECUTE FUNCTION production_execution_is_immutable();

DROP TRIGGER IF EXISTS pae_audit_no_delete
    ON production_activation_execution_audit;
CREATE TRIGGER pae_audit_no_delete
    BEFORE DELETE ON production_activation_execution_audit
    FOR EACH ROW
    EXECUTE FUNCTION production_execution_is_immutable();

DROP TRIGGER IF EXISTS pae_audit_no_truncate
    ON production_activation_execution_audit;
CREATE TRIGGER pae_audit_no_truncate
    BEFORE TRUNCATE ON production_activation_execution_audit
    FOR EACH STATEMENT
    EXECUTE FUNCTION production_execution_is_immutable();


-- ------------------------------------------------------------
-- 7. STILL NO ACTIVATIONS TABLE
-- ------------------------------------------------------------
--
-- CP241 declined to create one and CP242 declines again, for
-- the same reason and with more force now that an execution
-- path exists: an empty `production_activations` table is an
-- invitation, and the first row somebody writes into it becomes
-- the system's belief that a rail is live while nothing else
-- has changed.
--
-- Activation state lives where Phase 0 found it - in frozen
-- application constants that throw when written, and in a
-- private Map behind an attestation gate. No SQL statement
-- reaches either. "Zero production activations" is therefore a
-- property of code rather than a count of rows in a table this
-- checkpoint controls, which is a stronger thing to be able to
-- say.


-- ------------------------------------------------------------
-- 8. What these are
-- ------------------------------------------------------------

COMMENT ON TABLE production_activation_executor_authorities IS
    'CP242. PRODUCTION_ACTIVATION_EXECUTOR: a scoped, expiring '
    'grant permitting one person to ATTEMPT the activation an '
    'ELIGIBLE handoff describes. The fifth capability and the '
    'fourth person in the chain - provisioner, approver, '
    'activation operator, executor - none of which implies any '
    'other. Not in CP188''s grantable vocabulary, so no script '
    'can issue one. A PRODUCTION row is refused by '
    'paexec_authority_production_is_unprovisioned. This '
    'migration inserts nothing.';

COMMENT ON TABLE production_activation_executions IS
    'CP242. A durable record of one execution ATTEMPT: who, '
    'against which handoff, on which evidence, and what came of '
    'it. Completely immutable. Its outcome vocabulary is '
    'REFUSED|NOT_IMPLEMENTED and has no success value - there '
    'is no PERFORMED, no SUCCEEDED and no activated boolean, '
    'because a column that could say so would be the switch. '
    'Recording an attempt mutates no allowlist, no rail flag, '
    'no validator registry, no credential and no compliance '
    'setting.';

COMMENT ON COLUMN production_activation_executions.outcome IS
    'CP242 PHASE 1. Deliberately not a boolean: `activated '
    'boolean` invites WHERE activated, and that query reads an '
    'ATTEMPT as a STATE. The day an implementation exists it '
    'will need a new value here, added in a migration, by '
    'somebody who has read the comment above the column.';

COMMENT ON COLUMN
    production_activation_executions.current_evidence_identity IS
    'CP242 PHASE 4. What the world said at EXECUTION time, '
    'beside what the approval rested on and what the decision '
    'said. A previously eligible handoff fails here if the '
    'platform has drifted, and storing all three means the '
    'difference is visible afterwards without reconstruction.';

COMMENT ON TABLE production_activation_execution_audit IS
    'CP242 PHASE 7. CP233''s append-only architecture, JOINED '
    'to CP241''s chain by a NOT NULL foreign key onto the '
    'handoff audit row rather than duplicated beside it. It '
    'does not widen CP241''s event vocabulary, because that '
    'vocabulary carries a constraint whose whole purpose is '
    'that the handoff chain can never say ACTIVATION. All four '
    'people appear in every row and all six pairings are '
    'CHECKs.';


COMMIT;
