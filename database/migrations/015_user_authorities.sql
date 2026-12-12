-- ============================================================
-- 015 - USER AUTHORITIES
-- ============================================================
--
-- CP188. The first authorization model this repository has ever
-- had.
--
-- Until now there was authentication and nothing else:
-- authenticate.js establishes WHO you are from a verified bearer
-- token, and no code anywhere establishes WHAT YOU MAY DO. CP187
-- needed the second thing for reconciliation review and stood in
-- a frozen empty array, fail-closed, explicitly temporary. This
-- is the durable replacement.
--
-- ---- WHY A GRANT TABLE AND NOT users.role ----
--
-- A `role` column on `users` was the obvious candidate and is
-- rejected for four reasons:
--
--   1. It puts a privilege flag on the row the REGISTRATION
--      endpoint writes. The most-written row in the system, by
--      the least-trusted path, would carry the field that decides
--      who may act on a money discrepancy.
--   2. It needs a DEFAULT, and a default is a default AUTHORITY.
--      Here, absence of a row is absence of authority - there is
--      no value to get wrong.
--   3. One column cannot express two independent capabilities
--      without becoming an enum that conflates them, and CP187
--      recorded that reconciliation review and withdrawal review
--      must NOT be the same privilege.
--   4. It has no history. UPDATE users SET role = NULL destroys
--      the evidence that somebody once held authority.
--
-- A full roles/permissions framework was also rejected: this
-- system has one capability today and inventing a policy engine
-- for it would be building the wrong thing carefully.
--
-- ---- ZERO GRANTS BY DEFAULT ----
--
-- This migration creates a table and inserts NOTHING. No user
-- becomes an operator by running it, no user becomes an operator
-- by registering afterwards, and there is no DEFAULT that could
-- make either happen. A fresh database and a ten-year-old one
-- both end this migration with zero operators.
--
-- ---- NO SECRET LIVES HERE ----
--
-- No password, no token, no hash, no key. This table answers one
-- question - may this user do this thing - and authentication is
-- somebody else's table.

BEGIN;


-- ------------------------------------------------------------
-- 1. The grant
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS user_authorities (

    -- Same shape and default as every other id in this schema.
    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    -- ---- NO ON DELETE CASCADE, DELIBERATELY ----
    --
    -- refresh_tokens (001:59) cascades, and that is right for a
    -- session: deleting a user should delete their sessions.
    --
    -- It is wrong here. Cascading would silently delete the
    -- record that somebody held authority over a money
    -- discrepancy, at exactly the moment - account deletion -
    -- when that evidence is most likely to matter. Refusing the
    -- delete is the safe direction, and it matches `withdrawals`
    -- (011) and `withdrawal_destinations` (013), which refuse for
    -- the same reason.
    user_id UUID NOT NULL
        CONSTRAINT user_authorities_user_fk
        REFERENCES users (id),

    -- ---- THE CLOSED VOCABULARY ----
    --
    -- Enforced in SQL, not only in the application, so a direct
    -- INSERT during an incident cannot invent a capability.
    --
    -- RECONCILIATION_OPERATOR
    --     May acknowledge and resolve a reconciliation
    --     discrepancy. That is an OPERATIONAL act: a note that a
    --     human has seen, or dealt with, a detector's finding. It
    --     moves no money and CP187's review service is
    --     structurally incapable of moving any.
    --
    -- WITHDRAWAL_REVIEW_OPERATOR
    --     Named here and GRANTED TO NOBODY. It is the capability
    --     that would eventually resolve REVIEW_REQUIRED -> PAID
    --     or FAILED, which IS money authority. It is written into
    --     the vocabulary now so that the separation between the
    --     two is a fact in the schema rather than a promise in a
    --     comment - and so a future checkpoint has to grant it
    --     deliberately rather than discover that reconciliation
    --     authority already covered it.
    --
    --     OperatorAuthorityService refuses to grant it. The only
    --     way to hold it is a direct database write, which is a
    --     reviewed act by definition.
    --
    -- There is no ADMIN, SUPERADMIN, ROOT, OWNER or MASTER. A
    -- capability that means "everything" is the one that cannot
    -- be reasoned about, and nothing in this system needs one.
    authority VARCHAR(40) NOT NULL
        CONSTRAINT user_authorities_authority_check
        CHECK (authority IN (
            'RECONCILIATION_OPERATOR',
            'WITHDRAWAL_REVIEW_OPERATOR'
        )),

    -- ---- WHO GRANTED IT ----
    --
    -- Nullable, because the FIRST grant in any deployment has no
    -- granting operator - somebody has to be provisioned
    -- out-of-band before anybody can grant anything. A NULL here
    -- therefore means "provisioned out-of-band", which is a fact
    -- worth being able to see rather than one to disguise with a
    -- sentinel.
    --
    -- Also no cascade, for the same reason as user_id: the
    -- identity of a granter is evidence.
    granted_by UUID
        CONSTRAINT user_authorities_granted_by_fk
        REFERENCES users (id),

    granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- ---- REVOKE IS A STAMP, NOT A DELETE ----
    --
    -- The same choice 013 made for withdrawal_destinations and
    -- 001 made for refresh_tokens. A revoked grant stays readable
    -- forever: "this person held this capability between these
    -- two times" is the question an incident review asks, and a
    -- deleted row cannot answer it.
    --
    -- ACTIVE AUTHORITY MEANS revoked_at IS NULL. There is no
    -- status column and no boolean - one nullable timestamp says
    -- both whether and when.
    revoked_at TIMESTAMPTZ,

    -- Why it was revoked, optionally. Bounded, and free of any
    -- requirement to be filled in.
    revoked_reason VARCHAR(200),

    -- A revoked grant must carry its stamp, and an active one
    -- must not carry a reason it has not been revoked for.
    CONSTRAINT user_authorities_revocation_is_consistent
        CHECK (revoked_at IS NOT NULL OR revoked_reason IS NULL)

);


-- ------------------------------------------------------------
-- 2. One ACTIVE grant per user and capability
-- ------------------------------------------------------------
--
-- Partial on revoked_at IS NULL, exactly as
-- idx_withdrawal_destinations_active (013) is partial on
-- archived_at IS NULL - so a capability may be granted, revoked
-- and granted again, each grant keeping its own history, while
-- two simultaneous live grants are impossible.
--
-- This is also what makes a repeated grant safe rather than
-- silently doubling: the second INSERT raises 23505 and the
-- service reports the existing grant instead.
--
-- Index rather than a UNIQUE constraint, matching 007, 008, 010,
-- 011, 012 and 013: ScratchDatabaseTest inventories 'idx_%' as an
-- exact list, and an auto-named constraint would escape that
-- drift check.

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_authorities_active
    ON user_authorities (user_id, authority)
    WHERE revoked_at IS NULL;


COMMENT ON TABLE user_authorities IS
    'Explicit, durable, revocable grants of a named capability '
    'to a user. Absence of an active row is absence of '
    'authority: there is no default, no role column and no '
    'value that grants by being unset. Revocation stamps '
    'revoked_at and keeps the row, so history survives. Holds no '
    'password, token or secret. RECONCILIATION_OPERATOR is an '
    'operational capability and authorizes no money movement; '
    'WITHDRAWAL_REVIEW_OPERATOR is named for future separation '
    'and is granted to nobody.';


COMMIT;
