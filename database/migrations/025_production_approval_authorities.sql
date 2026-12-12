-- ============================================================
-- 025 - PRODUCTION APPROVAL AUTHORITIES
-- ============================================================
--
-- CP238. Durable, scoped, revocable grants of the capability
-- CP237 defined and nobody holds.
--
-- ---- IT CREATES NO APPROVER ----
--
-- This migration inserts NOTHING. It creates a table that is
-- empty when it finishes and stays empty: the production posture
-- after running it is exactly the posture before it, and section
-- 9 below makes a PRODUCTION row unwritable outright.
--
-- ---- WHY NOT WIDEN user_authorities ----
--
-- Migration 015 already stores capability grants, and putting
-- these there was the first thing considered. It would have
-- weakened the model that is already working.
--
-- 015's uniqueness rule is:
--
--     UNIQUE (user_id, authority) WHERE revoked_at IS NULL
--
-- one live grant per user per capability. That is the whole
-- guarantee for RECONCILIATION_OPERATOR, and it is exactly right
-- for a capability with no scope.
--
-- A scoped capability needs the opposite: ONE LIVE GRANT PER
-- SCOPE, so an approver may legitimately hold the deposit rail
-- on one network and not the payout rail on another. Adding the
-- four scope columns to 015 would force that index to become
--
--     UNIQUE (user_id, authority, environment, direction,
--             network, provider) WHERE revoked_at IS NULL
--
-- and every RECONCILIATION_OPERATOR row would carry four NULLs.
-- In PostgreSQL a UNIQUE index does not constrain rows whose
-- indexed columns are NULL - so the day that index shipped, a
-- user could hold an unlimited number of live
-- RECONCILIATION_OPERATOR grants, and CP188's one guarantee
-- would be gone. Silently, and for the benefit of a capability
-- nobody holds.
--
-- So: a separate table, with its own vocabulary, its own
-- uniqueness rule and its own triggers. 015 is untouched.
--
-- ---- WHAT IT DOES NOT DO ----
--
-- It selects no network and no provider - the network CHECK
-- lists the SIX KNOWN chains, which is CP229's "known" and not
-- CP229's "supported"; both allowlists stay empty. It enables no
-- rail, configures no credential, registers no validator and
-- touches no wallet, escrow or settlement row.

BEGIN;


-- ------------------------------------------------------------
-- 1. The table
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS production_approval_authorities (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    -- WHO holds it. A real account, not a label: an approval
    -- authority that cannot be traced to a person is not an
    -- authority, it is a shared secret.
    user_id UUID NOT NULL
        CONSTRAINT production_approval_authorities_user_fk
        REFERENCES users (id),

    -- ---- ONE CAPABILITY, AND THE CHECK SAYS SO ----
    --
    -- Not a vocabulary of several. This table exists for exactly
    -- one capability, and a row naming RECONCILIATION_OPERATOR,
    -- ADMIN, SUPER_ADMIN or '*' is refused by the database
    -- rather than by whichever code path happened to write it.
    --
    -- The operator capability stays in 015 where it belongs.
    -- Having one row here that named it would create precisely
    -- the confusion CP237 spent a checkpoint preventing: two
    -- tables that both answer "is this person an operator", able
    -- to disagree.
    capability VARCHAR(48) NOT NULL
        CONSTRAINT production_approval_authorities_capability_check
        CHECK (capability = 'PRODUCTION_ACTIVATION_APPROVER'),

    -- ---- THE FOUR CP237 SCOPE AXES ----
    --
    -- All NOT NULL. NULL is not "any" here and is not permitted
    -- to become "any": an axis nobody filled in is a grant
    -- nobody scoped, and the fail-closed reading of an unscoped
    -- approval authority is that it authorizes nothing. Refusing
    -- the row outright is stronger than storing it and hoping
    -- every future reader remembers.
    --
    -- Each is constrained to a CLOSED vocabulary or, for the
    -- provider, to a shape that cannot be a wildcard. The
    -- application validates against CP237's canonical
    -- definitions; these are the backstop, so a row written by
    -- some future path that forgot is still refused.

    -- CP233's derived environment. Derived server-side from the
    -- database name and NODE_ENV - never a string a caller sent.
    environment VARCHAR(16) NOT NULL
        CONSTRAINT production_approval_authorities_environment_check
        CHECK (environment IN ('PRODUCTION', 'SCRATCH', 'TEST')),

    -- CP232's direction. DEPOSIT and PAYOUT fail differently: a
    -- bad deposit rail accepts money that should not arrive, a
    -- bad payout rail SENDS money. Approving one is not
    -- approving the other.
    direction VARCHAR(16) NOT NULL
        CONSTRAINT production_approval_authorities_direction_check
        CHECK (direction IN ('DEPOSIT', 'PAYOUT')),

    -- CP229's six KNOWN networks. Listing them here does not
    -- support any of them - SUPPORTED_DEPOSIT_NETWORKS and
    -- SUPPORTED_PAYOUT_NETWORKS are both still empty and this
    -- migration does not touch either. It constrains which chain
    -- a grant may NAME, so a typo cannot become a scope.
    network VARCHAR(32) NOT NULL
        CONSTRAINT production_approval_authorities_network_check
        CHECK (network IN (
            'USDT_TRON',
            'USDT_ETHEREUM',
            'USDT_BSC',
            'USDT_POLYGON',
            'USDT_SOLANA',
            'USDT_ARBITRUM'
        )),

    -- The counterparty. No provider has been selected and this
    -- migration selects none, so there is no closed list to
    -- check against - the constraint is on SHAPE: printable, not
    -- blank, and incapable of being a wildcard.
    provider VARCHAR(64) NOT NULL
        CONSTRAINT production_approval_authorities_provider_check
        CHECK (
            length(btrim(provider)) > 0
            AND provider = btrim(provider)
            AND provider !~ '[*%?]'
            AND upper(provider) NOT IN ('ALL', 'ANY', 'EVERY', '-')
        ),

    -- ---- LIFECYCLE ----
    --
    -- THREE stored states, not four. EXPIRED is deliberately
    -- absent from this column: expiry is a function of the clock
    -- and storing it would require a job that rewrites rows,
    -- which means a window in which the column says ACTIVE and
    -- the truth is otherwise. The application derives EXPIRED
    -- from expires_at against DATABASE time; see section 5.
    --
    -- The same reasoning CP237 applied to its state vocabulary:
    -- the stamps win over any field claiming to summarise them.
    status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE'
        CONSTRAINT production_approval_authorities_status_check
        CHECK (status IN ('ACTIVE', 'SUSPENDED', 'REVOKED')),

    granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- ---- NOT NULL, UNLIKE 015 ----
    --
    -- 015 permits a NULL granted_by for the bootstrap case: the
    -- very first operator in a deployment, where there is no
    -- granting operator yet. That is a reasonable exception for
    -- an operational capability.
    --
    -- It is not reasonable here. There is no bootstrap path to a
    -- production approval authority - the capability that would
    -- provision one does not exist, and when it does, a human
    -- will hold it. An approval authority nobody granted is an
    -- approval authority nobody is accountable for.
    granted_by UUID NOT NULL
        CONSTRAINT production_approval_authorities_granted_by_fk
        REFERENCES users (id),

    -- ---- FINITE, ALWAYS ----
    --
    -- NOT NULL, so there is no way to write a perpetual
    -- production approval authority. A grant that never expires
    -- is one nobody ever has to look at again, and the first
    -- time anybody looks is usually after something went wrong.
    --
    -- Renewal is a NEW ROW, not an UPDATE: section 8 makes
    -- expires_at immutable, so extending a term is a decision
    -- somebody takes deliberately and the old term stays visible.
    expires_at TIMESTAMPTZ NOT NULL,

    suspended_at TIMESTAMPTZ,
    suspended_by UUID
        CONSTRAINT production_approval_authorities_suspended_by_fk
        REFERENCES users (id),

    revoked_at TIMESTAMPTZ,
    revoked_by UUID
        CONSTRAINT production_approval_authorities_revoked_by_fk
        REFERENCES users (id),
    revoked_reason VARCHAR(200),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),


    -- --------------------------------------------------------
    -- 2. A term must be a term
    -- --------------------------------------------------------

    CONSTRAINT production_approval_authorities_term_is_forward
        CHECK (expires_at > granted_at),


    -- --------------------------------------------------------
    -- 3. Nobody grants themselves an approval authority
    -- --------------------------------------------------------
    --
    -- 015 refuses self-granting in the application. Here it is a
    -- database fact, because this is the capability where "the
    -- person who could already do this" and "the person who
    -- decided somebody should" being the same human is the whole
    -- failure.

    CONSTRAINT production_approval_authorities_no_self_grant
        CHECK (granted_by <> user_id),


    -- --------------------------------------------------------
    -- 4. The stamps must agree with the status
    -- --------------------------------------------------------
    --
    -- The failure these prevent is a row that says ACTIVE and
    -- carries a revocation stamp, or says REVOKED and carries
    -- none. CP237 decided that when the two disagree the STAMP
    -- wins; these make them unable to disagree.

    CONSTRAINT production_approval_authorities_revocation_agrees
        CHECK (
            (status = 'REVOKED')
            = (revoked_at IS NOT NULL AND revoked_by IS NOT NULL)
        ),

    CONSTRAINT production_approval_authorities_suspension_agrees
        CHECK (
            (status = 'SUSPENDED')
            = (suspended_at IS NOT NULL
               AND suspended_by IS NOT NULL)
        ),

    -- Orphaned prose, refused - the rule migration 016 already
    -- applies to a review note. A reason without the act it
    -- annotates records a decision nobody took.
    CONSTRAINT production_approval_authorities_reason_is_earned
        CHECK (revoked_reason IS NULL OR revoked_at IS NOT NULL)

);


-- ------------------------------------------------------------
-- 5. One live grant per SCOPE
-- ------------------------------------------------------------
--
-- The uniqueness rule this table exists to have, and the reason
-- it is not in 015.
--
-- PARTIAL on status = 'ACTIVE', so a revoked or suspended grant
-- does not block a new one - history accumulates and the live
-- set stays unambiguous. Every indexed column is NOT NULL, so
-- there is no row the index silently declines to constrain,
-- which is the trap widening 015's index would have sprung.
--
-- An expired-but-ACTIVE row still occupies its scope. That is
-- deliberate: expiry is a read-time fact, and letting a second
-- grant land on the same scope because the first happened to
-- lapse would make "who holds this rail" depend on when you
-- asked. Re-granting a lapsed scope means revoking it first,
-- which is one deliberate act rather than two overlapping rows.

CREATE UNIQUE INDEX IF NOT EXISTS
    idx_production_approval_authorities_live
    ON production_approval_authorities (
        user_id, capability, environment, direction,
        network, provider
    )
    WHERE status = 'ACTIVE';


-- The read path's index: "what does this principal hold", in
-- one scan. Ordered so the live rows are found first.
CREATE INDEX IF NOT EXISTS
    idx_production_approval_authorities_principal
    ON production_approval_authorities (user_id, status, capability);


-- The audit path's index: "who holds this rail", which is the
-- question asked when a rail misbehaves rather than when a
-- person does.
CREATE INDEX IF NOT EXISTS
    idx_production_approval_authorities_scope
    ON production_approval_authorities (
        environment, direction, network, provider, status);


-- ------------------------------------------------------------
-- 6. PRODUCTION IS REFUSED, BY THE SCHEMA
-- ------------------------------------------------------------
--
-- The constraint that keeps CP238 a persistence checkpoint
-- rather than a provisioning one.
--
-- `environment` is constrained above to the full CP233
-- vocabulary INCLUDING 'PRODUCTION', because the vocabulary is
-- the vocabulary and pretending production does not exist would
-- be a lie in a schema. This second, separately NAMED constraint
-- is what refuses it.
--
-- ---- WHY A SEPARATE CONSTRAINT AND NOT A SHORTER LIST ----
--
-- Because the day somebody provisions a real production approver
-- they must DROP A CONSTRAINT WITH THIS NAME, in a migration,
-- having read this comment. That is a deliberate, reviewable,
-- single-line act by a person who knows what they are doing.
--
-- Omitting 'PRODUCTION' from the list above would have achieved
-- the same refusal and hidden the decision inside an edit to an
-- unrelated vocabulary, where it could be made by somebody
-- tidying up.
--
-- CP237 established that the approval capability's absence is
-- enforced three deep - vocabulary, grantable list, and
-- migration 015's CHECK. This is the fourth: even in a table
-- built to hold it, a PRODUCTION-scoped grant is unwritable.

ALTER TABLE production_approval_authorities
    ADD CONSTRAINT
        production_approval_authorities_production_is_unprovisioned
    CHECK (environment <> 'PRODUCTION');


-- ------------------------------------------------------------
-- 7. No wildcard reaches an axis
-- ------------------------------------------------------------
--
-- environment, direction and network are already closed
-- vocabularies and cannot hold '*'. The provider CHECK above
-- refuses it too. This states the rule once more as its own
-- named constraint, for the same reason section 6 is separate:
-- a future widening has to be deliberate.
--
-- There is no wildcard capability anywhere in this repository
-- and CP238 does not add one. The constraint exists so the
-- absence is CHECKABLE rather than merely true.

ALTER TABLE production_approval_authorities
    ADD CONSTRAINT production_approval_authorities_no_wildcard
    CHECK (
        environment !~ '[*]'
        AND direction !~ '[*]'
        AND network !~ '[*]'
        AND provider !~ '[*]'
    );


-- ------------------------------------------------------------
-- 8. THE SCOPE IS IMMUTABLE. THE LIFECYCLE IS NOT.
-- ------------------------------------------------------------
--
-- ---- WHAT THIS PREVENTS ----
--
-- The quiet escalation: an UPDATE that leaves a grant looking
-- untouched - same id, same holder, same granted_at - while
-- moving it from the deposit rail to the payout rail, or from
-- one chain to another, or pushing its expiry out by a year.
--
-- Nothing about that row would look new. The audit trail would
-- show a grant issued in March, and the scope it carries in
-- December would be one nobody approved.
--
-- So the scope, the holder, the capability, the term and the
-- provenance are frozen at INSERT. Changing any of them means a
-- NEW GRANT: a new row, a new granted_at, a new granted_by, and
-- the old row left visible beside it.
--
-- ---- WHAT IT DELIBERATELY ALLOWS ----
--
-- The lifecycle columns. A grant must be suspendable and
-- revocable, and a revocation that could not be written would be
-- worse than no revocation at all. 021 froze withdrawal
-- destinations completely; this freezes the half that defines
-- WHAT is authorized and leaves the half that defines WHETHER.
--
-- ---- AND IT REFUSES DELETE ----
--
-- A revoked authority is history and history is the point: "who
-- could have approved this rail, in March" must stay answerable.
-- Revocation stamps and keeps the row, exactly as 015 does.

CREATE OR REPLACE FUNCTION production_approval_authority_scope_is_frozen()
RETURNS TRIGGER AS $$
BEGIN

    IF NEW.user_id IS DISTINCT FROM OLD.user_id
        OR NEW.capability IS DISTINCT FROM OLD.capability
        OR NEW.environment IS DISTINCT FROM OLD.environment
        OR NEW.direction IS DISTINCT FROM OLD.direction
        OR NEW.network IS DISTINCT FROM OLD.network
        OR NEW.provider IS DISTINCT FROM OLD.provider
    THEN
        RAISE EXCEPTION
            'production approval authority scope is immutable: '
            'issue a new grant instead of widening this one'
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
        RAISE EXCEPTION
            'production approval authority term is immutable: '
            'issue a new grant instead of extending this one'
            USING ERRCODE = 'restrict_violation';
    END IF;

    IF NEW.granted_at IS DISTINCT FROM OLD.granted_at
        OR NEW.granted_by IS DISTINCT FROM OLD.granted_by
    THEN
        RAISE EXCEPTION
            'production approval authority provenance is '
            'immutable'
            USING ERRCODE = 'restrict_violation';
    END IF;

    -- ---- THE ONE-WAY HALF OF THE LIFECYCLE ----
    --
    -- REVOKED is terminal. Suspension is reversible by design -
    -- that is the entire difference between the two - but a
    -- revoked authority that could be resumed would make
    -- revocation a suggestion.
    IF OLD.status = 'REVOKED'
        AND NEW.status IS DISTINCT FROM 'REVOKED'
    THEN
        RAISE EXCEPTION
            'a revoked production approval authority cannot be '
            'resumed: issue a new grant'
            USING ERRCODE = 'restrict_violation';
    END IF;

    NEW.updated_at := now();

    RETURN NEW;

END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS production_approval_authorities_freeze_scope
    ON production_approval_authorities;

CREATE TRIGGER production_approval_authorities_freeze_scope
    BEFORE UPDATE ON production_approval_authorities
    FOR EACH ROW
    EXECUTE FUNCTION
        production_approval_authority_scope_is_frozen();


CREATE OR REPLACE FUNCTION production_approval_authority_is_permanent()
RETURNS TRIGGER AS $$
BEGIN

    RAISE EXCEPTION
        'production_approval_authorities keeps its history: '
        '% is refused - revoke instead',
        TG_OP
        USING ERRCODE = 'restrict_violation';

END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS production_approval_authorities_no_delete
    ON production_approval_authorities;

CREATE TRIGGER production_approval_authorities_no_delete
    BEFORE DELETE ON production_approval_authorities
    FOR EACH ROW
    EXECUTE FUNCTION
        production_approval_authority_is_permanent();


DROP TRIGGER IF EXISTS production_approval_authorities_no_truncate
    ON production_approval_authorities;

CREATE TRIGGER production_approval_authorities_no_truncate
    BEFORE TRUNCATE ON production_approval_authorities
    FOR EACH STATEMENT
    EXECUTE FUNCTION
        production_approval_authority_is_permanent();


-- ------------------------------------------------------------
-- 9. What the table is
-- ------------------------------------------------------------

COMMENT ON TABLE production_approval_authorities IS
    'CP238. Durable, scoped, revocable grants of '
    'PRODUCTION_ACTIVATION_APPROVER - the capability CP237 '
    'defined and nobody holds. This migration inserts nothing '
    'and the table is empty. A grant is bound to exactly one '
    '(environment, direction, network, provider); there is no '
    'wildcard, no NULL meaning any, and no subsumption. Scope, '
    'holder, capability, term and provenance are frozen at '
    'INSERT by trigger, so widening a grant or extending its '
    'term means issuing a new one beside it. DELETE and TRUNCATE '
    'are refused: revocation stamps and keeps the row. A '
    'PRODUCTION-scoped row is refused outright by '
    'production_approval_authorities_production_is_unprovisioned, '
    'which the checkpoint that provisions a real approver must '
    'drop deliberately. Holds no password, token, key or secret.';

COMMENT ON COLUMN production_approval_authorities.environment IS
    'CP233''s DERIVED environment, determined server-side from '
    'the database name and NODE_ENV. Never a string a caller '
    'supplied.';

COMMENT ON COLUMN production_approval_authorities.status IS
    'ACTIVE, SUSPENDED or REVOKED. EXPIRED is deliberately not '
    'stored: it is a function of expires_at against database '
    'time, and a stored copy would be wrong for as long as it '
    'took a job to notice.';

COMMENT ON COLUMN production_approval_authorities.expires_at IS
    'NOT NULL, so no perpetual production approval authority can '
    'be written. Immutable by trigger: renewal is a new row.';


COMMIT;
