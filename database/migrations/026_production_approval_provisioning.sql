-- ============================================================
-- 026 - PRODUCTION APPROVAL PROVISIONING AUTHORITY
-- ============================================================
--
-- CP239. Who may create a production approval authority - and
-- the constraint that makes creating one impossible until
-- somebody can.
--
-- ---- IT PROVISIONS NOBODY, TWICE OVER ----
--
-- This migration inserts NOTHING. It creates two tables and one
-- foreign key, and when it finishes the platform holds zero
-- provisioning authorities and zero approval authorities.
--
-- ---- THE FIVE GAPS CP239 FOUND BY RUNNING CP238 ----
--
-- CP238 built durable scoped storage for
-- PRODUCTION_ACTIVATION_APPROVER and a gate in front of it. The
-- gate was exercised and five things came out:
--
-- 1. THE GATE ONLY RAN FOR PRODUCTION. It sat inside
--    `if (environment === PRODUCTION)`, so every TEST and
--    SCRATCH grant had no authority boundary at all.
--
-- 2. NO TWO-PERSON RULE. The only separation was
--    `granted_by <> user_id`. A would-be approver routed the
--    grant through a second person's id and became the approver
--    themselves. That is the failure this whole line of
--    checkpoints exists to prevent, and it was reachable.
--
-- 3. THE GRANTOR'S IDENTITY WAS NEVER CHECKED. `granted_by` had
--    to be a real user who was not the target. Nothing asked
--    whether that user held anything.
--
-- 4. PROVISIONING AUTHORITY WAS UNSCOPED. One synthetic
--    capability provisioned three unrelated rails in a row -
--    the CP237 gap, one level up.
--
-- 5. NOTHING WAS AUDITED. Five authority rows, zero audit rows.
--
-- ---- WHAT THIS MIGRATION DOES ABOUT IT ----
--
-- Section 1  a scoped, lifecycled provisioning authority, with
--            the same four axes and the same PRODUCTION refusal
-- Section 5  an append-only audit of every provisioning act,
--            following CP233's architecture
-- Section 6  the important one: `production_approval_authorities`
--            gains a NOT NULL foreign key to a provisioning
--            authority. An approval authority can no longer
--            EXIST without a live provisioning authority having
--            created it - and since a PRODUCTION provisioning
--            authority is unwritable, a PRODUCTION approval
--            authority is now unwritable for a second,
--            independent reason.
-- Section 7  a trigger enforcing the two-person rule and the
--            scope match IN THE DATABASE, so gap 2 cannot come
--            back through any code path at all.
--
-- ---- IT WEAKENS NOTHING ----
--
-- Migration 015 is untouched. Migration 025 gains one column
-- and one trigger and loses nothing: every constraint, index
-- and trigger it created still stands, and the suite asserts it.

BEGIN;


-- ------------------------------------------------------------
-- 1. Who may create an approver
-- ------------------------------------------------------------
--
-- Deliberately the same SHAPE as 025 - four scope axes, three
-- stored statuses, a finite term, no wildcard, no self-grant.
--
-- ---- WHY A SEPARATE TABLE AND NOT A SECOND CAPABILITY IN 025 ----
--
-- 025's capability CHECK names exactly one capability, and that
-- is the property that makes it readable: a row in that table IS
-- an approver. Adding a second capability would mean every
-- future query against it has to remember to filter, and the
-- first one that forgets treats a provisioner as an approver -
-- which is precisely the escalation CP239 exists to prevent.
--
-- Two tables cannot be conflated by forgetting a WHERE clause.

CREATE TABLE IF NOT EXISTS production_approval_provisioning_authorities (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    user_id UUID NOT NULL
        CONSTRAINT paa_provisioning_user_fk
        REFERENCES users (id),

    -- One capability, and it is not the approver's.
    capability VARCHAR(64) NOT NULL
        CONSTRAINT paa_provisioning_capability_check
        CHECK (capability =
            'PRODUCTION_ACTIVATION_APPROVER_PROVISIONER'),

    -- ---- THE SAME FOUR AXES ----
    --
    -- A provisioner is scoped for the same reason an approver
    -- is: the authority to hand somebody the payout rail on one
    -- chain is not the authority to hand them every rail on
    -- every chain. Gap 4 was exactly this.
    environment VARCHAR(16) NOT NULL
        CONSTRAINT paa_provisioning_environment_check
        CHECK (environment IN ('PRODUCTION', 'SCRATCH', 'TEST')),

    direction VARCHAR(16) NOT NULL
        CONSTRAINT paa_provisioning_direction_check
        CHECK (direction IN ('DEPOSIT', 'PAYOUT')),

    network VARCHAR(32) NOT NULL
        CONSTRAINT paa_provisioning_network_check
        CHECK (network IN (
            'USDT_TRON', 'USDT_ETHEREUM', 'USDT_BSC',
            'USDT_POLYGON', 'USDT_SOLANA', 'USDT_ARBITRUM')),

    provider VARCHAR(64) NOT NULL
        CONSTRAINT paa_provisioning_provider_check
        CHECK (
            length(btrim(provider)) > 0
            AND provider = btrim(provider)
            AND provider !~ '[*%?]'
            AND upper(provider) NOT IN ('ALL', 'ANY', 'EVERY', '-')
        ),

    status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE'
        CONSTRAINT paa_provisioning_status_check
        CHECK (status IN ('ACTIVE', 'SUSPENDED', 'REVOKED')),

    granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    granted_by UUID NOT NULL
        CONSTRAINT paa_provisioning_granted_by_fk
        REFERENCES users (id),

    expires_at TIMESTAMPTZ NOT NULL,

    suspended_at TIMESTAMPTZ,
    suspended_by UUID
        CONSTRAINT paa_provisioning_suspended_by_fk
        REFERENCES users (id),

    revoked_at TIMESTAMPTZ,
    revoked_by UUID
        CONSTRAINT paa_provisioning_revoked_by_fk
        REFERENCES users (id),
    revoked_reason VARCHAR(200),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT paa_provisioning_term_is_forward
        CHECK (expires_at > granted_at),

    CONSTRAINT paa_provisioning_no_self_grant
        CHECK (granted_by <> user_id),

    CONSTRAINT paa_provisioning_revocation_agrees
        CHECK ((status = 'REVOKED')
            = (revoked_at IS NOT NULL AND revoked_by IS NOT NULL)),

    CONSTRAINT paa_provisioning_suspension_agrees
        CHECK ((status = 'SUSPENDED')
            = (suspended_at IS NOT NULL
               AND suspended_by IS NOT NULL)),

    CONSTRAINT paa_provisioning_reason_is_earned
        CHECK (revoked_reason IS NULL OR revoked_at IS NOT NULL)

);


-- ------------------------------------------------------------
-- 2. Production provisioning is refused, by the schema
-- ------------------------------------------------------------
--
-- The same separately-named constraint 025 carries, and for the
-- same reason: the day somebody provisions a real production
-- provisioner they must DROP A CONSTRAINT WITH THIS NAME, in a
-- migration, having read this comment.
--
-- Its effect compounds with 025's. A production approval
-- authority needs a live provisioning authority (section 6), a
-- production provisioning authority is refused here, and a
-- production approval authority is refused there. Two
-- independent locks on the same door.

ALTER TABLE production_approval_provisioning_authorities
    ADD CONSTRAINT paa_provisioning_production_is_unprovisioned
    CHECK (environment <> 'PRODUCTION');


ALTER TABLE production_approval_provisioning_authorities
    ADD CONSTRAINT paa_provisioning_no_wildcard
    CHECK (
        environment !~ '[*]' AND direction !~ '[*]'
        AND network !~ '[*]' AND provider !~ '[*]'
    );


-- ------------------------------------------------------------
-- 3. One live provisioning authority per scope
-- ------------------------------------------------------------

CREATE UNIQUE INDEX IF NOT EXISTS idx_paa_provisioning_live
    ON production_approval_provisioning_authorities (
        user_id, capability, environment, direction,
        network, provider)
    WHERE status = 'ACTIVE';


CREATE INDEX IF NOT EXISTS idx_paa_provisioning_principal
    ON production_approval_provisioning_authorities (
        user_id, status, capability);


-- ------------------------------------------------------------
-- 4. Scope frozen, history permanent
-- ------------------------------------------------------------
--
-- Identical reasoning to 025: an UPDATE that silently moved a
-- provisioner from one rail to another would leave a grant
-- looking untouched while covering something nobody approved.
-- Renewal is a new row.

CREATE OR REPLACE FUNCTION paa_provisioning_scope_is_frozen()
RETURNS TRIGGER AS $$
BEGIN

    IF NEW.user_id IS DISTINCT FROM OLD.user_id
        OR NEW.capability IS DISTINCT FROM OLD.capability
        OR NEW.environment IS DISTINCT FROM OLD.environment
        OR NEW.direction IS DISTINCT FROM OLD.direction
        OR NEW.network IS DISTINCT FROM OLD.network
        OR NEW.provider IS DISTINCT FROM OLD.provider
        OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
        OR NEW.granted_at IS DISTINCT FROM OLD.granted_at
        OR NEW.granted_by IS DISTINCT FROM OLD.granted_by
    THEN
        RAISE EXCEPTION
            'provisioning authority scope, term and provenance '
            'are immutable: issue a new grant'
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF OLD.status = 'REVOKED'
        AND NEW.status IS DISTINCT FROM 'REVOKED'
    THEN
        RAISE EXCEPTION
            'a revoked provisioning authority cannot be resumed'
            USING ERRCODE = 'restrict_violation';
    END IF;

    NEW.updated_at := now();

    RETURN NEW;

END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS paa_provisioning_freeze_scope
    ON production_approval_provisioning_authorities;

CREATE TRIGGER paa_provisioning_freeze_scope
    BEFORE UPDATE ON production_approval_provisioning_authorities
    FOR EACH ROW
    EXECUTE FUNCTION paa_provisioning_scope_is_frozen();


CREATE OR REPLACE FUNCTION paa_provisioning_is_permanent()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION
        'production_approval_provisioning_authorities keeps its '
        'history: % is refused - revoke instead', TG_OP
        USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS paa_provisioning_no_delete
    ON production_approval_provisioning_authorities;

CREATE TRIGGER paa_provisioning_no_delete
    BEFORE DELETE ON production_approval_provisioning_authorities
    FOR EACH ROW
    EXECUTE FUNCTION paa_provisioning_is_permanent();


DROP TRIGGER IF EXISTS paa_provisioning_no_truncate
    ON production_approval_provisioning_authorities;

CREATE TRIGGER paa_provisioning_no_truncate
    BEFORE TRUNCATE ON production_approval_provisioning_authorities
    FOR EACH STATEMENT
    EXECUTE FUNCTION paa_provisioning_is_permanent();


-- ------------------------------------------------------------
-- 5. The provisioning audit
-- ------------------------------------------------------------
--
-- CP233's ARCHITECTURE - append-only, trigger-enforced, no
-- client timestamp - in its own table.
--
-- ---- WHY NOT production_approval_audit ----
--
-- That table records an APPROVAL DECISION about a money rail:
-- its CHECKs require subject_type = 'NETWORK_PROVIDER_DIRECTION'
-- and authority_capability = 'PRODUCTION_ACTIVATION_APPROVER',
-- and it carries evidence identities and a hash chain of
-- decisions.
--
-- A provisioning act is a different kind of event: it records
-- that somebody was GIVEN the ability to decide, not that a
-- decision was taken. Widening CP233's CHECKs to admit it would
-- put two unrelated event types in one chain and make
-- "how many rails were approved" a question you have to filter
-- to answer correctly.
--
-- What is reused is every property that matters: append-only by
-- trigger, no UPDATE, no DELETE, no TRUNCATE, and a server
-- timestamp the caller cannot supply.

CREATE TABLE IF NOT EXISTS production_approval_provisioning_audit (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    -- PROVISION | SUSPEND | RESUME | REVOKE
    action VARCHAR(24) NOT NULL
        CONSTRAINT paa_provisioning_audit_action_check
        CHECK (action IN (
            'PROVISION', 'SUSPEND', 'RESUME', 'REVOKE')),

    -- WHO acted. A real account, from a verified token.
    actor_id UUID NOT NULL
        CONSTRAINT paa_provisioning_audit_actor_fk
        REFERENCES users (id),

    -- WHOSE authority was affected.
    target_id UUID NOT NULL
        CONSTRAINT paa_provisioning_audit_target_fk
        REFERENCES users (id),

    -- ---- THE TWO-PERSON RULE, IN THE EVIDENCE ----
    --
    -- PHASE 15. Not merely enforced and forgotten: the audit row
    -- itself cannot record an act where the actor and the target
    -- are the same person. An auditor reading this table can see
    -- the separation held without having to trust that some
    -- application check ran.
    CONSTRAINT paa_provisioning_audit_two_person
        CHECK (actor_id <> target_id),

    -- WHICH authority. Nullable only for a PROVISION that was
    -- refused before a row existed - and refusals are not
    -- recorded here, so in practice always present.
    authority_id UUID,

    -- The scope acted upon, denormalised so the audit survives
    -- independently of the row it describes.
    environment VARCHAR(16) NOT NULL
        CONSTRAINT paa_provisioning_audit_environment_check
        CHECK (environment IN ('PRODUCTION', 'SCRATCH', 'TEST')),
    direction VARCHAR(16) NOT NULL,
    network VARCHAR(32) NOT NULL,
    provider VARCHAR(64) NOT NULL,

    previous_state VARCHAR(24),
    new_state VARCHAR(24) NOT NULL,

    correlation_id VARCHAR(80),

    -- ---- SERVER TIME, ALWAYS ----
    --
    -- DEFAULT now() and no application ever supplies it. A
    -- client timestamp in an audit trail is a client-authored
    -- history.
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()

);


CREATE INDEX IF NOT EXISTS idx_paa_provisioning_audit_authority
    ON production_approval_provisioning_audit (
        authority_id, occurred_at);

CREATE INDEX IF NOT EXISTS idx_paa_provisioning_audit_actor
    ON production_approval_provisioning_audit (
        actor_id, occurred_at);


CREATE OR REPLACE FUNCTION paa_provisioning_audit_is_append_only()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION
        'production_approval_provisioning_audit is append-only: '
        '% is refused', TG_OP
        USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS paa_provisioning_audit_no_update
    ON production_approval_provisioning_audit;

CREATE TRIGGER paa_provisioning_audit_no_update
    BEFORE UPDATE ON production_approval_provisioning_audit
    FOR EACH ROW
    EXECUTE FUNCTION paa_provisioning_audit_is_append_only();


DROP TRIGGER IF EXISTS paa_provisioning_audit_no_delete
    ON production_approval_provisioning_audit;

CREATE TRIGGER paa_provisioning_audit_no_delete
    BEFORE DELETE ON production_approval_provisioning_audit
    FOR EACH ROW
    EXECUTE FUNCTION paa_provisioning_audit_is_append_only();


DROP TRIGGER IF EXISTS paa_provisioning_audit_no_truncate
    ON production_approval_provisioning_audit;

CREATE TRIGGER paa_provisioning_audit_no_truncate
    BEFORE TRUNCATE ON production_approval_provisioning_audit
    FOR EACH STATEMENT
    EXECUTE FUNCTION paa_provisioning_audit_is_append_only();


-- ------------------------------------------------------------
-- 6. AN APPROVER CANNOT EXIST WITHOUT A PROVISIONER
-- ------------------------------------------------------------
--
-- The strongest thing in this migration.
--
-- 025 allowed an approval authority to be written by anybody who
-- could reach the table, with `granted_by` set to any user who
-- was not the target. This makes the grant NAME the provisioning
-- authority that issued it, NOT NULL, with a foreign key.
--
-- The consequences compound:
--
--   * no approval authority can exist unless a provisioning
--     authority row exists first
--   * a PRODUCTION provisioning authority is refused by section
--     2, so a PRODUCTION approval authority is now impossible
--     for a second, independent reason
--   * "who gave this person the payout rail" is answerable by
--     following a foreign key rather than by reading a log
--
-- The column is added NOT NULL with no default and no backfill,
-- which is safe precisely because the table is empty - and the
-- suite asserts it is empty before and after.

ALTER TABLE production_approval_authorities
    ADD COLUMN IF NOT EXISTS provisioned_by UUID;

UPDATE production_approval_authorities
    SET provisioned_by = NULL
    WHERE false;

ALTER TABLE production_approval_authorities
    ALTER COLUMN provisioned_by SET NOT NULL;

ALTER TABLE production_approval_authorities
    ADD CONSTRAINT production_approval_authorities_provisioned_by_fk
    FOREIGN KEY (provisioned_by)
    REFERENCES production_approval_provisioning_authorities (id);


-- ------------------------------------------------------------
-- 7. The two-person rule and the scope match, in the database
-- ------------------------------------------------------------
--
-- PHASE 3, 6 and 7, enforced where no code path can miss them.
--
-- Gap 2 was reachable because the only separation rule compared
-- the target with `granted_by` - a field the caller supplies. A
-- would-be approver simply passed somebody else's id.
--
-- This trigger asks the PROVISIONING AUTHORITY instead:
--
--   * it must exist, be ACTIVE and be unexpired
--   * its holder must not be the person receiving the approval
--     authority  -- the two-person rule, on identities the
--     caller does not get to invent
--   * its scope must EXACTLY match the scope being granted --
--     no widening, no subsumption, the CP237 rule applied to
--     the provisioner
--   * `granted_by` must be that holder, so the recorded grantor
--     and the authority actually used cannot diverge
--
-- A trigger rather than a CHECK because every one of these is a
-- question about another row, which a CHECK cannot ask.

CREATE OR REPLACE FUNCTION production_approval_authority_is_provisioned()
RETURNS TRIGGER AS $$
DECLARE
    prov production_approval_provisioning_authorities%ROWTYPE;
BEGIN

    SELECT * INTO prov
    FROM production_approval_provisioning_authorities
    WHERE id = NEW.provisioned_by;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'no such provisioning authority'
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF prov.status <> 'ACTIVE' OR prov.expires_at <= now() THEN
        RAISE EXCEPTION
            'the provisioning authority is not live: status %, '
            'expires %', prov.status, prov.expires_at
            USING ERRCODE = 'restrict_violation';
    END IF;

    -- ---- TWO PEOPLE, AND THE DATABASE COUNTS THEM ----
    IF prov.user_id = NEW.user_id THEN
        RAISE EXCEPTION
            'two-person rule: a provisioning authority cannot '
            'create an approval authority for its own holder'
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF NEW.granted_by IS DISTINCT FROM prov.user_id THEN
        RAISE EXCEPTION
            'granted_by must be the holder of the provisioning '
            'authority that was used'
            USING ERRCODE = 'restrict_violation';
    END IF;

    -- ---- EXACT SCOPE, EVERY AXIS ----
    IF prov.environment IS DISTINCT FROM NEW.environment
        OR prov.direction IS DISTINCT FROM NEW.direction
        OR prov.network IS DISTINCT FROM NEW.network
        OR prov.provider IS DISTINCT FROM NEW.provider
    THEN
        RAISE EXCEPTION
            'scope widening refused: a provisioning authority '
            'for %/%/%/% cannot create an approval authority '
            'for %/%/%/%',
            prov.environment, prov.direction, prov.network,
            prov.provider,
            NEW.environment, NEW.direction, NEW.network,
            NEW.provider
            USING ERRCODE = 'restrict_violation';
    END IF;

    RETURN NEW;

END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS production_approval_authorities_needs_provisioner
    ON production_approval_authorities;

CREATE TRIGGER production_approval_authorities_needs_provisioner
    BEFORE INSERT ON production_approval_authorities
    FOR EACH ROW
    EXECUTE FUNCTION
        production_approval_authority_is_provisioned();


-- ------------------------------------------------------------
-- 8. What these are
-- ------------------------------------------------------------

COMMENT ON TABLE production_approval_provisioning_authorities IS
    'CP239. Durable, scoped, revocable grants of '
    'PRODUCTION_ACTIVATION_APPROVER_PROVISIONER - the capability '
    'that may create an approval authority. This migration '
    'inserts nothing and the table is empty. A PRODUCTION-scoped '
    'row is refused by '
    'paa_provisioning_production_is_unprovisioned, which the '
    'checkpoint that provisions a real provisioner must drop '
    'deliberately. Scope, term and provenance are frozen at '
    'INSERT; DELETE and TRUNCATE are refused. Holds no password, '
    'token, key or secret.';

COMMENT ON TABLE production_approval_provisioning_audit IS
    'CP239. Append-only evidence of every provisioning act: who '
    'acted, whose authority changed, which scope, from which '
    'state to which. actor_id <> target_id is a CHECK, so the '
    'two-person rule is visible in the evidence and not merely '
    'asserted by code. occurred_at is server time; no '
    'application supplies it. UPDATE, DELETE and TRUNCATE are '
    'refused by trigger.';

COMMENT ON COLUMN production_approval_authorities.provisioned_by IS
    'CP239. The provisioning authority that created this grant. '
    'NOT NULL with a foreign key, so an approval authority '
    'cannot exist without one - and because a PRODUCTION '
    'provisioning authority is unwritable, a PRODUCTION approval '
    'authority is now impossible for a second, independent '
    'reason. A trigger additionally requires that authority to '
    'be live, to be held by somebody other than the recipient, '
    'and to cover exactly the same four-axis scope.';


COMMIT;
