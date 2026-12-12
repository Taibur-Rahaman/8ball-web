-- ============================================================
-- 028 - PRODUCTION ACTIVATION HANDOFF
-- ============================================================
--
-- CP241. The boundary between an approval decision and a
-- production rail coming up.
--
-- ---- IT ACTIVATES NOTHING ----
--
-- This migration inserts NOTHING. It creates three tables, all
-- empty when it finishes. A PRODUCTION-scoped handoff is refused
-- by CHECK; it would in any case need a PRODUCTION activation
-- authority (refused by CHECK), and a PRODUCTION approval
-- decision (027 refuses one), which would need a PRODUCTION
-- approval authority (025 refuses one), which would need a
-- PRODUCTION provisioning authority (026 refuses one). Five
-- independent locks, each with its own separately named
-- constraint that somebody must drop deliberately.
--
-- ---- WHAT PHASE 0 FOUND, BY RUNNING THE CODE ----
--
-- The whole platform contains exactly ONE function that mutates
-- production posture: NetworkRegistry.registerProductionValidator.
-- There is no activateNetwork, no activateProvider, no
-- enableDeposit, no enablePayout, no allowlist writer and no
-- credential configurator anywhere - those names appear only
-- inside the denylists that refuse them.
--
-- Everything else is frozen and was attacked directly:
--
--   SUPPORTED_DEPOSIT_NETWORKS.push   TypeError, not extensible
--   SUPPORTED_PAYOUT_NETWORKS.push    TypeError, not extensible
--   allowlist[0] = ...                TypeError, not extensible
--   Object.defineProperty(allowlist)  TypeError, not extensible
--   DEPOSIT_RAIL_IMPLEMENTED = true   TypeError, read only
--   WITHDRAWAL_SEND_IMPLEMENTED       TypeError, read only
--   COMPLIANCE_POLICY_CONFIGURED      TypeError, read only
--   KNOWN_NETWORKS.push               TypeError, not extensible
--
-- And the one mutator that does exist asks whether the validator
-- is WELL-FORMED AND ATTESTED. It has never asked WHO IS CALLING.
-- There was no activation authority to ask about: before CP241,
-- `PRODUCTION_ACTIVATION_OPERATOR` appeared in zero files.
--
-- That is the gap this migration closes: not by making the
-- registry callable in a new way, but by making the ONLY
-- sanctioned route to production activation a route that
-- requires an authority nobody holds.

BEGIN;


-- ------------------------------------------------------------
-- 1. The activation authority
-- ------------------------------------------------------------
--
-- PHASE 1 and 5. A capability of its own, in a table of its own.
--
-- ---- WHY NOT A FOURTH CAPABILITY IN AN EXISTING TABLE ----
--
-- 025's CHECK names exactly one capability, and that is what
-- makes a row there readable as "this person is an approver".
-- 026 got its own table for the same reason. Putting activation
-- in either would create a `WHERE` clause somebody eventually
-- forgets - and the row they mistake for an approver would be
-- somebody who can turn a money rail on.
--
-- ---- AND NO INHERITANCE ----
--
-- An approver may approve. An activation operator may activate.
-- "Whoever is trusted to approve a rail is obviously trusted to
-- switch it on" is the reasoning this table exists to refuse:
-- approving is a judgement about evidence, activating is an act
-- against the real world, and the whole point of a two-person
-- rule is that the person who judged is not the person who acts.

CREATE TABLE IF NOT EXISTS production_activation_authorities (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    user_id UUID NOT NULL
        CONSTRAINT pact_authority_user_fk
        REFERENCES users (id),

    -- Exactly one value. Not a vocabulary, a constant.
    capability VARCHAR(48) NOT NULL
        CONSTRAINT pact_authority_capability_check
        CHECK (capability = 'PRODUCTION_ACTIVATION_OPERATOR'),

    -- ---- THE SAME FOUR AXES, ALL NOT NULL ----
    --
    -- NULL is not "any" here and is not permitted to become it.
    -- An axis nobody filled in is a grant nobody scoped, and the
    -- fail-closed reading of an unscoped activation authority is
    -- that it authorizes nothing.
    environment VARCHAR(16) NOT NULL
        CONSTRAINT pact_authority_environment_check
        CHECK (environment IN ('PRODUCTION', 'SCRATCH', 'TEST')),

    direction VARCHAR(16) NOT NULL
        CONSTRAINT pact_authority_direction_check
        CHECK (direction IN ('DEPOSIT', 'PAYOUT')),

    network VARCHAR(32) NOT NULL
        CONSTRAINT pact_authority_network_check
        CHECK (network IN (
            'USDT_TRON', 'USDT_ETHEREUM', 'USDT_BSC',
            'USDT_POLYGON', 'USDT_SOLANA', 'USDT_ARBITRUM')),

    provider VARCHAR(64) NOT NULL
        CONSTRAINT pact_authority_provider_check
        CHECK (
            length(btrim(provider)) > 0
            AND provider = btrim(provider)
            AND provider !~ '[*%?]'
            AND upper(provider) NOT IN ('ALL', 'ANY', 'EVERY', '-')
        ),

    status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE'
        CONSTRAINT pact_authority_status_check
        CHECK (status IN ('ACTIVE', 'SUSPENDED', 'REVOKED')),

    granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    granted_by UUID NOT NULL
        CONSTRAINT pact_authority_granted_by_fk
        REFERENCES users (id),

    -- A finite term, like 025 and 026. Perpetual production
    -- authority is the thing none of these tables will store.
    expires_at TIMESTAMPTZ NOT NULL,

    suspended_at TIMESTAMPTZ,
    suspended_by UUID
        CONSTRAINT pact_authority_suspended_by_fk
        REFERENCES users (id),

    revoked_at TIMESTAMPTZ,
    revoked_by UUID
        CONSTRAINT pact_authority_revoked_by_fk
        REFERENCES users (id),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT pact_authority_term_is_finite
        CHECK (expires_at > granted_at),

    -- Nobody appoints themselves.
    CONSTRAINT pact_authority_no_self_grant
        CHECK (granted_by <> user_id)

);


-- ---- THE THIRD SEPARATELY NAMED PRODUCTION LOCK ----
--
-- Provisioning a real activation operator means DROPPING A
-- CONSTRAINT WITH THIS NAME, in a migration, having read this.

ALTER TABLE production_activation_authorities
    ADD CONSTRAINT pact_authority_production_is_unprovisioned
    CHECK (environment <> 'PRODUCTION');


-- One live authority per person per scope.
CREATE UNIQUE INDEX IF NOT EXISTS idx_pact_authority_live
    ON production_activation_authorities (
        user_id, capability, environment, direction, network,
        provider)
    WHERE status = 'ACTIVE';


-- ------------------------------------------------------------
-- 2. The handoff
-- ------------------------------------------------------------
--
-- PHASE 2. An activation REQUEST is not an approval request, not
-- an approval authority, not an approval decision, not an
-- activation authority, and not an activation.
--
-- It is the artifact a human reads before doing the activation
-- by hand: "this exact decision, by this approver, on this
-- evidence, was found still eligible at this instant by this
-- operator". It enables nothing.

CREATE TABLE IF NOT EXISTS production_activation_handoffs (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    -- ---- THE EXACT DECISION. NOT "THE LATEST APPROVED ONE" ----
    --
    -- PHASE 3. A foreign key, so the decision must exist, and a
    -- NOT NULL one, so a handoff cannot float free of the thing
    -- that justifies it. "Whatever was most recently approved
    -- for this rail" is the shortcut this column refuses: it
    -- resolves at activation time rather than at decision time,
    -- so the thing activated need not be the thing anybody
    -- approved.
    decision_id UUID NOT NULL
        CONSTRAINT pah_decision_fk
        REFERENCES production_approval_decisions (id),

    -- Which authority permitted the HANDOFF. Not the approval
    -- authority - that one is reachable through the decision.
    activation_authority_id UUID NOT NULL
        CONSTRAINT pah_activation_authority_fk
        REFERENCES production_activation_authorities (id),

    -- WHO asked. A real account, from a verified token, and the
    -- holder of the authority above - section 5's trigger
    -- requires it.
    requested_by UUID NOT NULL
        CONSTRAINT pah_requested_by_fk
        REFERENCES users (id),

    -- ---- THE OUTCOME, AND WHY `ACTIVATED` IS ABSENT ----
    --
    -- PHASE 9. The suggested vocabulary was
    -- REQUESTED | ELIGIBLE | REFUSED | ACTIVATED. Two of those
    -- are not here, for two different reasons.
    --
    -- `ACTIVATED` is absent because a status field that can say
    -- it IS an activation switch. One `UPDATE ... SET state =
    -- 'ACTIVATED'` and a row describing a piece of paperwork
    -- becomes the system's record that a money rail is live.
    -- Activation is a separate act, in a separate process, and
    -- it has no row here.
    --
    -- `REQUESTED` is absent because this record is IMMUTABLE
    -- (section 4). A row that cannot be updated cannot leave the
    -- state it was born in, so a state it could never leave is a
    -- state it must never enter. The eligibility evaluation
    -- happens inside the same transaction as the insert, and the
    -- row records its OUTCOME.
    state VARCHAR(16) NOT NULL
        CONSTRAINT pah_state_check
        CHECK (state IN ('ELIGIBLE', 'REFUSED')),

    -- Said twice on purpose, and separately named, so that a
    -- future checkpoint adding an activation state has to drop a
    -- constraint whose name says what it is doing.
    CONSTRAINT pah_state_is_not_an_activation
        CHECK (state NOT IN (
            'ACTIVATED', 'ACTIVE', 'ENABLED', 'LIVE', 'ON',
            'DONE', 'COMPLETE', 'TRUE')),

    -- ---- THE EXACT SCOPE ----
    --
    -- PHASE 3. Copied from the DECISION, never from the request,
    -- and the trigger requires all four to match it. A handoff
    -- broader than its decision is the failure this prevents;
    -- narrower-but-different is refused too, because a decision
    -- about one rail says nothing about another.
    environment VARCHAR(16) NOT NULL
        CONSTRAINT pah_environment_check
        CHECK (environment IN ('PRODUCTION', 'SCRATCH', 'TEST')),

    direction VARCHAR(16) NOT NULL
        CONSTRAINT pah_direction_check
        CHECK (direction IN ('DEPOSIT', 'PAYOUT')),

    network VARCHAR(32) NOT NULL
        CONSTRAINT pah_network_check
        CHECK (network IN (
            'USDT_TRON', 'USDT_ETHEREUM', 'USDT_BSC',
            'USDT_POLYGON', 'USDT_SOLANA', 'USDT_ARBITRUM')),

    provider VARCHAR(64) NOT NULL
        CONSTRAINT pah_provider_check
        CHECK (
            length(btrim(provider)) > 0
            AND provider = btrim(provider)
            AND provider !~ '[*%?]'
            AND upper(provider) NOT IN ('ALL', 'ANY', 'EVERY', '-')
        ),

    -- ---- WHAT WAS RE-VERIFIED, AND WHEN ----
    --
    -- PHASE 8. `decision_identity` is the identity of the
    -- decision as it stood; `evidence_identity` is the evidence
    -- the decision rested on, copied from it by trigger-checked
    -- equality. `current_evidence_identity` is what the world
    -- said at handoff time.
    --
    -- Storing both is the point. If they differ the handoff is
    -- REFUSED, and the row records exactly what changed without
    -- anybody having to reconstruct it later.
    decision_identity CHAR(64) NOT NULL
        CONSTRAINT pah_decision_identity_is_sha256
        CHECK (decision_identity ~ '^[0-9a-f]{64}$'),

    evidence_identity CHAR(64) NOT NULL
        CONSTRAINT pah_evidence_identity_is_sha256
        CHECK (evidence_identity ~ '^[0-9a-f]{64}$'),

    current_evidence_identity CHAR(64) NOT NULL
        CONSTRAINT pah_current_evidence_is_sha256
        CHECK (current_evidence_identity ~ '^[0-9a-f]{64}$'),

    -- ---- A CLOSED REFUSAL VOCABULARY ----
    --
    -- PHASE 8, and CP234's standard: each names a RULE that was
    -- not satisfied. None says what a regulator decided, which
    -- vendor reported what, or anything about a person. Safe to
    -- log and safe on a status page.
    refusal_reason VARCHAR(48)
        CONSTRAINT pah_refusal_reason_check
        CHECK (refusal_reason IS NULL OR refusal_reason IN (
            'EVIDENCE_IDENTITY_CHANGED',
            'EVIDENCE_STALE',
            'DECISION_SUPERSEDED',
            'DECISION_NO_LONGER_VERIFIABLE',
            'NOT_ACTIVATION_ELIGIBLE',
            'COMPLIANCE_NOT_SATISFIED',
            'MONEY_RAIL_NOT_READY',
            'BACKUP_OPERATIONS_NOT_READY',
            'VALIDATOR_NOT_READY',
            'PROVIDER_NOT_COMPATIBLE',
            'CREDENTIALS_NOT_CONFIGURED',
            'NETWORK_NOT_SUPPORTED')),

    -- Both directions, matching 027's shape: an ELIGIBLE row
    -- carrying a refusal reason is a contradiction somebody
    -- would have to interpret, and a REFUSED row without one is
    -- a refusal nobody can act on.
    CONSTRAINT pah_reason_matches_state
        CHECK ((state = 'REFUSED') = (refusal_reason IS NOT NULL)),

    requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- PHASE 17. What makes a retry a retry.
    correlation_id VARCHAR(80) NOT NULL
        CONSTRAINT pah_correlation_not_blank
        CHECK (length(btrim(correlation_id)) > 0)

);


-- ---- THE FOURTH SEPARATELY NAMED PRODUCTION LOCK ----

ALTER TABLE production_activation_handoffs
    ADD CONSTRAINT pah_production_is_unactivated
    CHECK (environment <> 'PRODUCTION');


-- ------------------------------------------------------------
-- 3. PHASE 17 - CONCURRENCY, DECIDED RATHER THAN GUESSED
-- ------------------------------------------------------------
--
-- ---- TWO HANDOFFS FOR ONE DECISION ----
--
-- The invariant: the same operator, asking about the same
-- decision, under the same correlation id, is ONE act. A
-- different correlation id is a SEPARATE HISTORICAL REQUEST and
-- gets its own row.
--
-- This is deliberately NOT "one handoff per decision ever". The
-- world changes: an integration refused in March because its
-- evidence had drifted may be re-examined in April, and the
-- April examination is a new fact that must be recordable. What
-- must not happen is the April row overwriting the March one -
-- and it cannot, because the rows are immutable.
--
-- Nor is it "one handoff per decision per operator". PHASE 17
-- asks that two activation operators each independently satisfy
-- authorization; each holds their own authority, so each gets
-- their own row and the audit shows both.
--
-- The retry case is what the index closes: a doubled request
-- must not become two handoffs, because two ELIGIBLE rows for
-- one act would let somebody claim the boundary was cleared
-- twice.

CREATE UNIQUE INDEX IF NOT EXISTS idx_pah_idempotent
    ON production_activation_handoffs (
        decision_id, activation_authority_id, correlation_id);


-- "What has been handed off about this rail", newest first.
CREATE INDEX IF NOT EXISTS idx_pah_rail
    ON production_activation_handoffs (
        environment, direction, network, provider,
        requested_at DESC);

-- "What has this decision produced."
CREATE INDEX IF NOT EXISTS idx_pah_decision
    ON production_activation_handoffs (decision_id);


-- ------------------------------------------------------------
-- 4. THE HANDOFF IS IMMUTABLE
-- ------------------------------------------------------------
--
-- PHASE 14. Scope, decision, requester, evidence identity and
-- environment are all immutable because the WHOLE ROW is. A
-- handoff is a statement about an instant, and an instant does
-- not change.
--
-- The mutation this prevents:
--
--     UPDATE production_activation_handoffs
--        SET state = 'ELIGIBLE' WHERE state = 'REFUSED';
--
-- If a new decision is required, make a new approval and a new
-- handoff. History is not edited.

CREATE OR REPLACE FUNCTION production_activation_is_immutable()
RETURNS TRIGGER AS $$
BEGIN

    RAISE EXCEPTION
        'a production activation handoff is immutable: % is '
        'refused - record a new handoff instead',
        TG_OP
        USING ERRCODE = 'restrict_violation';

END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS pah_no_update
    ON production_activation_handoffs;
CREATE TRIGGER pah_no_update
    BEFORE UPDATE ON production_activation_handoffs
    FOR EACH ROW
    EXECUTE FUNCTION production_activation_is_immutable();

DROP TRIGGER IF EXISTS pah_no_delete
    ON production_activation_handoffs;
CREATE TRIGGER pah_no_delete
    BEFORE DELETE ON production_activation_handoffs
    FOR EACH ROW
    EXECUTE FUNCTION production_activation_is_immutable();

DROP TRIGGER IF EXISTS pah_no_truncate
    ON production_activation_handoffs;
CREATE TRIGGER pah_no_truncate
    BEFORE TRUNCATE ON production_activation_handoffs
    FOR EACH STATEMENT
    EXECUTE FUNCTION production_activation_is_immutable();


-- The authority's scope and term are frozen once written; its
-- lifecycle columns are not, because a revocation that could not
-- be recorded would be worse than none.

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

    NEW.updated_at := now();
    RETURN NEW;

END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS pact_authority_freeze_scope
    ON production_activation_authorities;
CREATE TRIGGER pact_authority_freeze_scope
    BEFORE UPDATE ON production_activation_authorities
    FOR EACH ROW
    EXECUTE FUNCTION production_activation_scope_is_frozen();


CREATE OR REPLACE FUNCTION production_activation_authority_kept()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION
        'an activation authority is never removed: % is refused '
        '- revoke it instead', TG_OP
        USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS pact_authority_no_delete
    ON production_activation_authorities;
CREATE TRIGGER pact_authority_no_delete
    BEFORE DELETE ON production_activation_authorities
    FOR EACH ROW
    EXECUTE FUNCTION production_activation_authority_kept();

DROP TRIGGER IF EXISTS pact_authority_no_truncate
    ON production_activation_authorities;
CREATE TRIGGER pact_authority_no_truncate
    BEFORE TRUNCATE ON production_activation_authorities
    FOR EACH STATEMENT
    EXECUTE FUNCTION production_activation_authority_kept();


-- ------------------------------------------------------------
-- 5. THE BINDING NO CALLER CAN MISS
-- ------------------------------------------------------------
--
-- PHASE 3, 4, 5, 6 and 15, enforced where the application cannot
-- forget them.
--
-- The trigger reads the decision and the activation authority
-- and refuses unless every one of these holds:
--
--   * the decision is APPROVED - a rejection activates nothing,
--     and neither does the absence of a decision
--   * the handoff's four axes equal the DECISION's four axes
--   * the handoff's evidence identity equals the DECISION's -
--     so a handoff cannot quietly name different evidence from
--     the approval it claims to rest on
--   * the activation authority is ACTIVE, unexpired, and names
--     the ACTIVATION capability - not the approver's
--   * its holder IS the requester
--   * its scope equals the handoff's on all four axes
--   * PHASE 6: the requester is NOT the approver
--
-- A trigger rather than CHECKs because every one is a question
-- about another row.

CREATE OR REPLACE FUNCTION production_activation_handoff_is_bound()
RETURNS TRIGGER AS $$
DECLARE
    dec production_approval_decisions%ROWTYPE;
    act production_activation_authorities%ROWTYPE;
BEGIN

    SELECT * INTO dec
    FROM production_approval_decisions
    WHERE id = NEW.decision_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'no such approval decision'
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF dec.decision <> 'APPROVED' THEN
        RAISE EXCEPTION
            'a handoff may only rest on an APPROVED decision: '
            'this one is %', dec.decision
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF dec.environment IS DISTINCT FROM NEW.environment
        OR dec.direction IS DISTINCT FROM NEW.direction
        OR dec.network IS DISTINCT FROM NEW.network
        OR dec.provider IS DISTINCT FROM NEW.provider
    THEN
        RAISE EXCEPTION
            'scope mismatch: a decision about %/%/%/% cannot '
            'hand off %/%/%/%',
            dec.environment, dec.direction, dec.network,
            dec.provider,
            NEW.environment, NEW.direction, NEW.network,
            NEW.provider
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF dec.evidence_identity IS DISTINCT FROM NEW.evidence_identity
    THEN
        RAISE EXCEPTION
            'the handoff names different evidence from the '
            'decision it rests on'
            USING ERRCODE = 'restrict_violation';
    END IF;

    SELECT * INTO act
    FROM production_activation_authorities
    WHERE id = NEW.activation_authority_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'no such activation authority'
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF act.capability <> 'PRODUCTION_ACTIVATION_OPERATOR' THEN
        RAISE EXCEPTION
            'the named authority is not an activation authority'
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF act.status <> 'ACTIVE' OR act.expires_at <= now() THEN
        RAISE EXCEPTION
            'the activation authority is not live: status %, '
            'expires %', act.status, act.expires_at
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF act.user_id <> NEW.requested_by THEN
        RAISE EXCEPTION
            'the requester must be the holder of the activation '
            'authority being used'
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF act.environment IS DISTINCT FROM NEW.environment
        OR act.direction IS DISTINCT FROM NEW.direction
        OR act.network IS DISTINCT FROM NEW.network
        OR act.provider IS DISTINCT FROM NEW.provider
    THEN
        RAISE EXCEPTION
            'the activation authority does not cover this rail'
            USING ERRCODE = 'restrict_violation';
    END IF;

    -- ---- PHASE 6: THE SECOND TWO-PERSON RULE ----
    --
    -- CP239 made the provisioner distinct from the approver.
    -- This makes the activation operator distinct from the
    -- approver, so the full production chain is three people:
    --
    --     provisioner != approver != activation operator
    --
    -- The one that matters is this one. A person who could both
    -- approve a rail and switch it on is a single point of
    -- failure between an opinion and real money moving.
    IF NEW.requested_by = dec.approver_id THEN
        RAISE EXCEPTION
            'the activation operator must not be the approver'
            USING ERRCODE = 'restrict_violation';
    END IF;

    RETURN NEW;

END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS pah_needs_decision
    ON production_activation_handoffs;
CREATE TRIGGER pah_needs_decision
    BEFORE INSERT ON production_activation_handoffs
    FOR EACH ROW
    EXECUTE FUNCTION production_activation_handoff_is_bound();


-- ------------------------------------------------------------
-- 6. The handoff audit
-- ------------------------------------------------------------
--
-- PHASE 13. CP233's ARCHITECTURE - append-only by trigger, no
-- UPDATE, no DELETE, no TRUNCATE, server-side timestamp - in its
-- own table, carrying all three people.
--
-- ---- HANDOFF AND ACTIVATION ARE DIFFERENT EVENTS ----
--
-- The event vocabulary says HANDOFF and cannot say ACTIVATION.
-- An auditor reading this table learns that a boundary was
-- examined and what the examination concluded; they learn
-- nothing about whether a rail came up, because this platform
-- does not bring rails up. When something does, it gets its own
-- record, and the two must never be readable as one.

CREATE TABLE IF NOT EXISTS production_activation_handoff_audit (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    handoff_id UUID NOT NULL
        CONSTRAINT pah_audit_handoff_fk
        REFERENCES production_activation_handoffs (id),

    decision_id UUID NOT NULL
        CONSTRAINT pah_audit_decision_fk
        REFERENCES production_approval_decisions (id),

    activation_authority_id UUID NOT NULL
        CONSTRAINT pah_audit_authority_fk
        REFERENCES production_activation_authorities (id),

    -- ---- ALL THREE PEOPLE, IN ONE ROW ----
    provisioner_id UUID NOT NULL
        CONSTRAINT pah_audit_provisioner_fk
        REFERENCES users (id),

    approver_id UUID NOT NULL
        CONSTRAINT pah_audit_approver_fk
        REFERENCES users (id),

    activation_operator_id UUID NOT NULL
        CONSTRAINT pah_audit_operator_fk
        REFERENCES users (id),

    -- The chain, as CHECKs, so the separation is visible in the
    -- evidence rather than merely asserted by code.
    CONSTRAINT pah_audit_operator_is_not_approver
        CHECK (activation_operator_id <> approver_id),

    CONSTRAINT pah_audit_approver_is_not_provisioner
        CHECK (approver_id <> provisioner_id),

    CONSTRAINT pah_audit_operator_is_not_provisioner
        CHECK (activation_operator_id <> provisioner_id),

    -- ---- THE EVENT, AND WHAT IT CANNOT SAY ----
    event VARCHAR(24) NOT NULL
        CONSTRAINT pah_audit_event_check
        CHECK (event IN ('HANDOFF_ELIGIBLE', 'HANDOFF_REFUSED')),

    CONSTRAINT pah_audit_event_is_not_activation
        CHECK (event NOT IN (
            'ACTIVATED', 'ACTIVATION', 'ACTIVATION_PERFORMED',
            'ENABLED', 'RAIL_ENABLED', 'LIVE')),

    environment VARCHAR(16) NOT NULL,
    direction VARCHAR(16) NOT NULL,
    network VARCHAR(32) NOT NULL,
    provider VARCHAR(64) NOT NULL,

    decision_identity CHAR(64) NOT NULL,
    evidence_identity CHAR(64) NOT NULL,
    current_evidence_identity CHAR(64) NOT NULL,

    correlation_id VARCHAR(80) NOT NULL,

    -- Server time. No application supplies it.
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()

);


CREATE INDEX IF NOT EXISTS idx_pah_audit_handoff
    ON production_activation_handoff_audit (handoff_id);

CREATE INDEX IF NOT EXISTS idx_pah_audit_operator
    ON production_activation_handoff_audit (
        activation_operator_id, occurred_at);


DROP TRIGGER IF EXISTS pah_audit_no_update
    ON production_activation_handoff_audit;
CREATE TRIGGER pah_audit_no_update
    BEFORE UPDATE ON production_activation_handoff_audit
    FOR EACH ROW
    EXECUTE FUNCTION production_activation_is_immutable();

DROP TRIGGER IF EXISTS pah_audit_no_delete
    ON production_activation_handoff_audit;
CREATE TRIGGER pah_audit_no_delete
    BEFORE DELETE ON production_activation_handoff_audit
    FOR EACH ROW
    EXECUTE FUNCTION production_activation_is_immutable();

DROP TRIGGER IF EXISTS pah_audit_no_truncate
    ON production_activation_handoff_audit;
CREATE TRIGGER pah_audit_no_truncate
    BEFORE TRUNCATE ON production_activation_handoff_audit
    FOR EACH STATEMENT
    EXECUTE FUNCTION production_activation_is_immutable();


-- ------------------------------------------------------------
-- 7. THERE IS NO ACTIVATIONS TABLE
-- ------------------------------------------------------------
--
-- PHASE 9 and 10, as an absence rather than a promise.
--
-- This migration deliberately does NOT create a
-- `production_activations` table. An empty table is an
-- invitation: the first row somebody writes into it becomes the
-- system's belief that a rail is live, and nothing else in the
-- platform would have changed.
--
-- Where does activation state actually live? In frozen
-- application constants - SUPPORTED_DEPOSIT_NETWORKS,
-- SUPPORTED_PAYOUT_NETWORKS, DEPOSIT_RAIL_IMPLEMENTED,
-- WITHDRAWAL_SEND_IMPLEMENTED, COMPLIANCE_POLICY_CONFIGURED -
-- and in the validator registry. Every one of them was attacked
-- directly in Phase 0 and every attack raised a TypeError.
--
-- So "zero production activations" is not a count of rows in a
-- table CP241 controls. It is a property of code that no SQL
-- statement can reach, which is a stronger thing to be able to
-- say.


-- ------------------------------------------------------------
-- 8. What these are
-- ------------------------------------------------------------

COMMENT ON TABLE production_activation_authorities IS
    'CP241. PRODUCTION_ACTIVATION_OPERATOR: a scoped, expiring '
    'grant permitting one person to hand one exact rail off for '
    'activation. Distinct from the approver and from the '
    'provisioner, with no inheritance in either direction - '
    'approving is a judgement about evidence, activating is an '
    'act against the world. Not in CP188''s grantable '
    'vocabulary, so no script can issue one. A PRODUCTION row is '
    'refused by pact_authority_production_is_unprovisioned. '
    'This migration inserts nothing.';

COMMENT ON TABLE production_activation_handoffs IS
    'CP241. The artifact a human reads before performing an '
    'activation by hand: this exact APPROVED decision, on this '
    'evidence, found still eligible - or not - at this instant '
    'by an operator who is not the approver. Completely '
    'immutable. Its state vocabulary is ELIGIBLE|REFUSED and '
    'cannot say ACTIVATED: a status field that could say it '
    'would BE an activation switch. Creating one mutates no '
    'allowlist, no rail flag, no validator registry, no '
    'credential and no compliance setting - the handoff is an '
    'authorization artifact, not the mutation.';

COMMENT ON COLUMN production_activation_handoffs.decision_id IS
    'CP241 PHASE 3. The EXACT decision, by foreign key. Never '
    '"the latest approved decision for this rail": that '
    'resolves at activation time rather than at decision time, '
    'so the thing activated need not be the thing anybody '
    'approved.';

COMMENT ON COLUMN
    production_activation_handoffs.current_evidence_identity IS
    'CP241 PHASE 8. What the world said at handoff time, beside '
    'what the decision rested on. An old approval must not '
    'activate a changed system, so the two are stored '
    'separately and a difference is a refusal with a reason - '
    'not a silent pass.';

COMMENT ON TABLE production_activation_handoff_audit IS
    'CP241 PHASE 13. Append-only evidence naming all three '
    'people - provisioner, approver, activation operator - with '
    'the separation between them enforced as three CHECKs '
    'rather than asserted by code. Its event vocabulary says '
    'HANDOFF and is constrained so it can never say ACTIVATION: '
    'a boundary being examined and a rail coming up are '
    'different events and must never be readable as one.';


COMMIT;
