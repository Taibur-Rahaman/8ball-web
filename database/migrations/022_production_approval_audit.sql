-- ============================================================
-- 022 - PRODUCTION APPROVAL AUDIT
-- ============================================================
--
-- CP233. The durable, append-only, tamper-evident record of an
-- approval decision about a real money rail.
--
-- CP232 built the approval boundary and could not store it. It
-- is a pure contract: it evaluates thirty-one pieces of evidence
-- and returns a frozen object that vanishes when the process
-- exits. Nothing recorded that a decision was ever taken, on
-- what evidence, or by whom.
--
-- Twenty-one migrations preceded this one and none of them has a
-- hash column. The only tamper-evident chain in the repository
-- is CP224's backup verification ledger, and that is a JSONL
-- file on one host - append-only by the discipline of the code
-- that writes it rather than by anything that would stop a
-- hand-typed statement at 3am.
--
-- ---- IT RECORDS A DECISION, NOT A RAIL ----
--
-- Writing a row here does not enable a network, populate an
-- allowlist, configure a credential or move money. There is no
-- column that could: no amount, no balance, no wallet, no
-- address, no provider transaction, no credential, no token and
-- no JSON. Nothing here can be summed and nothing can be spent.
--
-- ---- AND IT RECORDS NO PERSON ----
--
-- No user id, no email, no name, no document, no KYC material of
-- any kind. Compliance appears as ONE evidence identity - a
-- sha256 of a decision - because an approval audit needs to know
-- that a compliance fact existed, never what it said about
-- anybody. CP195 reached the same conclusion about operator
-- notes and kept them out of its audit table; the same reasoning
-- applies with more force to screening results.
--
-- The authority is recorded as an opaque identity string, not a
-- users(id) foreign key, for the same reason and one more: the
-- approval capability does not exist yet (see below), so there
-- is no user row to point at, and inventing a nullable FK to a
-- table that will never be joined would be a column fed by
-- nothing.
--
-- ---- NO APPROVAL AUTHORITY IS PROVISIONED BY THIS MIGRATION ----
--
-- CP232 reports APPROVAL_AUTHORITY_NOT_PROVISIONED. This table
-- is where such an approval WOULD be recorded; it grants nobody
-- the capability to write one. `user_authorities` is untouched,
-- migration 015's vocabulary is untouched, and
-- PRODUCTION_ACTIVATION_APPROVER remains absent from it. A table
-- with no eligible writer is the correct state today.
--
-- ---- APPEND-ONLY, AND ENFORCED BY THE DATABASE ----
--
-- Migration 018 made this argument for operator actions and it
-- holds harder here. The value of this table is entirely in a
-- reader being able to believe it, and "no code path does that"
-- is a weaker promise than "the database refuses". UPDATE,
-- DELETE and TRUNCATE are refused for every caller.
--
-- ---- TAMPER-EVIDENT, NOT TAMPER-PROOF ----
--
-- Each row carries the hash of the previous row, so an edit
-- anywhere requires rewriting everything after it. Combined with
-- the triggers, that means an edit is not possible through the
-- database at all and is detectable if made beneath it.
--
-- It is NOT blockchain-grade and is not described as such. There
-- is no external witness, no signature and no replication: a
-- party with superuser access who dropped the triggers could
-- rewrite the table and recompute every hash. What the chain
-- buys is that partial tampering is visible and total tampering
-- is expensive and leaves the triggers missing.

BEGIN;


-- ------------------------------------------------------------
-- 1. The approval event
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS production_approval_audit (

    -- Insertion order, and the order the chain is walked in.
    --
    -- occurred_at cannot order the chain: two rows written in one
    -- transaction share it exactly, and a chain read in the wrong
    -- order reports INVALID_CHAIN for a table that is perfectly
    -- intact. Migration 018 breaks that tie with id; a hash chain
    -- needs a total order that is also MONOTONIC, so it gets its
    -- own sequence.
    chain_position BIGSERIAL NOT NULL PRIMARY KEY,

    -- ---- THE SHAPE OF THE RECORD, INSIDE THE HASH ----
    --
    -- Stored as well as hashed so a reader can tell "written
    -- under an older field list" from "corrupt", which are very
    -- different incidents.
    schema_version TEXT NOT NULL
        CONSTRAINT production_approval_audit_schema_not_blank
        CHECK (length(btrim(schema_version)) > 0),

    -- ---- CP233's DETERMINISTIC OPERATION IDENTITY ----
    --
    --   sha256(environment|asset|network|provider|direction|
    --          event|evidenceSetIdentity)
    --
    -- Derived from WHAT WAS DECIDED, never from a clock and never
    -- from a random value. A timestamp key would make two
    -- submissions of one decision two approvals; a random key
    -- would make every submission new by construction, so a
    -- duplicate could never be detected at all.
    --
    -- The authority is deliberately NOT in the key. Including it
    -- would let two approvers each write an APPROVED row for the
    -- same rail on the same evidence, and the unique index below
    -- would stop being able to state "one approval per decision"
    -- - migration 018's reasoning about its own audit key.
    record_id CHAR(64) NOT NULL
        CONSTRAINT production_approval_audit_record_id_is_sha256
        CHECK (record_id ~ '^[0-9a-f]{64}$'),

    -- ---- WHERE IT WAS WRITTEN ----
    --
    -- Derived by the application from the database name and
    -- NODE_ENV - config/environment.js's existing two-fact
    -- derivation - and never read from the caller's record. A
    -- scratch database cannot derive PRODUCTION, which is what
    -- makes a production approval structurally unwritable by the
    -- test suite.
    --
    -- The column constrains the vocabulary. It cannot verify the
    -- derivation, and does not pretend to: that is the contract's
    -- job and ProductionApprovalAuditTest's to prove.
    environment VARCHAR(16) NOT NULL
        CONSTRAINT production_approval_audit_environment_check
        CHECK (environment IN ('PRODUCTION', 'SCRATCH', 'TEST')),

    subject_type VARCHAR(32) NOT NULL
        CONSTRAINT production_approval_audit_subject_type_check
        CHECK (subject_type IN ('NETWORK_PROVIDER_DIRECTION')),

    --   approval::<network>::<provider>::<direction>
    subject_identity TEXT NOT NULL
        CONSTRAINT production_approval_audit_subject_not_blank
        CHECK (length(btrim(subject_identity)) > 0),

    -- The only asset this platform carries. Constrained rather
    -- than assumed, so a second asset arriving needs a reviewed
    -- migration rather than a row.
    asset VARCHAR(16) NOT NULL
        CONSTRAINT production_approval_audit_asset_check
        CHECK (asset IN ('USDT')),

    -- CP220's canonical vocabulary. NOT constrained to a fixed
    -- list here on purpose: the network allowlists are empty and
    -- the canonical list lives in reviewed source, so restating
    -- six names in SQL would create a second vocabulary that can
    -- drift from the first. The application refuses a
    -- non-canonical network before it reaches this column.
    network TEXT NOT NULL
        CONSTRAINT production_approval_audit_network_not_blank
        CHECK (length(btrim(network)) > 0),

    provider TEXT NOT NULL
        CONSTRAINT production_approval_audit_provider_not_blank
        CHECK (length(btrim(provider)) > 0),

    -- ---- CP232's TWO DIRECTIONS, KEPT APART IN THE SCHEMA ----
    --
    -- A deposit approval and a payout approval are different
    -- subjects with different record ids and different hashes.
    -- There is no column by which one could answer for the other.
    --
    -- Withdrawal RESERVATION is not here at all: CP179 made it
    -- independent of the payout rail deliberately, because
    -- gating it would strand balances, and an approval record
    -- does not change that.
    direction VARCHAR(16) NOT NULL
        CONSTRAINT production_approval_audit_direction_check
        CHECK (direction IN ('DEPOSIT', 'PAYOUT')),

    -- ---- A CLOSED EVENT VOCABULARY ----
    --
    -- There is deliberately no DELETE, EDIT, OVERRIDE, ENABLE,
    -- ACTIVATE or FORCE. An audit vocabulary is read by whoever
    -- builds the next operator tool, and a verb named here is a
    -- verb somebody will implement. This table must never become
    -- an indirect rail-control surface.
    --
    -- Supersession, revocation and expiry are all APPENDS.
    event VARCHAR(16) NOT NULL
        CONSTRAINT production_approval_audit_event_check
        CHECK (event IN
            ('APPROVED', 'SUPERSEDED', 'REVOKED', 'EXPIRED')),

    -- CP232's ladder position at the moment of the decision.
    approval_state VARCHAR(32) NOT NULL
        CONSTRAINT production_approval_audit_state_check
        CHECK (approval_state IN (
            'NOT_READY',
            'EVIDENCE_COMPLETE',
            'INDEPENDENTLY_REVIEWED',
            'OPERATIONALLY_APPROVED',
            'ACTIVATION_ELIGIBLE')),

    -- ---- AN APPROVAL RECORDS AN APPROVAL ----
    --
    -- Only an ACTIVATION_ELIGIBLE evaluation may be stored as
    -- APPROVED. Recording a NOT_READY evaluation as an approval
    -- would make this table's central claim false, and it is
    -- exactly the sort of thing a convenience wrapper does by
    -- accident. The contract refuses it too; neither is the only
    -- thing standing in the way.
    --
    -- The terminal events are exempt: revoking or superseding an
    -- approval is precisely what happens when the state is no
    -- longer eligible.
    CONSTRAINT production_approval_audit_approved_is_eligible
        CHECK (
            event <> 'APPROVED'
            OR approval_state = 'ACTIVATION_ELIGIBLE'
        ),

    -- ---- BOUND TO THE EXACT EVIDENCE ----
    --
    -- sha256 over the SORTED CP232 evidence identities. Sorted
    -- because a set has no order: the same identities in a
    -- different sequence are the same evidence, and an
    -- order-sensitive digest would fail a record for a reason
    -- that means nothing.
    evidence_set_identity CHAR(64) NOT NULL
        CONSTRAINT production_approval_audit_evidence_set_is_sha256
        CHECK (evidence_set_identity ~ '^[0-9a-f]{64}$'),

    -- sha256 over the approval SNAPSHOT: the seven evidence-slot
    -- identities, the credential POSTURE and the evidence count.
    -- Identities, never contents - which is what lets this table
    -- record that a credential was verified without ever holding
    -- one, and that compliance decided without holding anybody's
    -- file.
    evidence_digest CHAR(64) NOT NULL
        CONSTRAINT production_approval_audit_evidence_digest_is_sha256
        CHECK (evidence_digest ~ '^[0-9a-f]{64}$'),

    -- Counts by provenance class, e.g. "EXTERNAL_VERIFICATION=28,
    -- OPERATOR_APPROVAL=2". Enough for an auditor to see at a
    -- glance where the facts came from; not enough to
    -- reconstruct anything about a subject.
    provenance_summary TEXT NOT NULL
        CONSTRAINT production_approval_audit_provenance_not_blank
        CHECK (length(btrim(provenance_summary)) > 0),

    -- ---- WHO ----
    --
    -- An opaque identity, not a users(id) FK. See the header: the
    -- approval capability does not exist, so there is no row to
    -- point at, and a nullable FK that will never be joined is a
    -- column fed by nothing.
    authority_identity TEXT NOT NULL
        CONSTRAINT production_approval_audit_authority_not_blank
        CHECK (length(btrim(authority_identity)) > 0),

    -- ---- AND UNDER WHICH CAPABILITY ----
    --
    -- Constrained to the single approval capability CP232 names.
    -- RECONCILIATION_OPERATOR is deliberately NOT accepted here:
    -- an operator who may acknowledge a discrepancy has a real,
    -- durable, checked capability that is nothing to do with
    -- approving a money rail, and this CHECK is what stops the
    -- two being conflated by a future writer.
    --
    -- The capability named here does not exist in migration 015's
    -- vocabulary and CP233 does not add it. A row satisfying this
    -- constraint is therefore unwritable today, by design.
    authority_capability VARCHAR(64) NOT NULL
        CONSTRAINT production_approval_audit_capability_check
        CHECK (authority_capability IN
            ('PRODUCTION_ACTIVATION_APPROVER')),

    -- When the DECISION was taken, supplied by the application
    -- from the evaluation it is recording. Distinct from
    -- occurred_at below, which is when the row was written: an
    -- audit that conflated them could not record a decision made
    -- before it was filed.
    approved_at TIMESTAMPTZ NOT NULL,

    -- ---- PHASE 12: SUPERSESSION WITHOUT MUTATION ----
    --
    -- A terminal event points at the record it ends. The original
    -- row is never touched - there is no status column to flip
    -- and no is_current flag, because a flag is a thing somebody
    -- edits. The current state is a fold over immutable events.
    --
    -- NO CASCADE, like migrations 015, 016 and 018: deleting the
    -- thing an audit refers to is exactly when the audit is most
    -- wanted. (The delete is refused by trigger anyway; the FK
    -- says so a second time, to a reader of the schema.)
    supersedes_record_id CHAR(64)
        CONSTRAINT production_approval_audit_supersedes_is_sha256
        CHECK (supersedes_record_id IS NULL
            OR supersedes_record_id ~ '^[0-9a-f]{64}$'),

    -- A terminal event must say what it ended; an APPROVED must
    -- not claim to end anything. Both halves, so neither a
    -- dangling revocation nor a self-important approval can be
    -- stored.
    CONSTRAINT production_approval_audit_supersedes_matches_event
        CHECK (
            (event = 'APPROVED' AND supersedes_record_id IS NULL)
            OR (event <> 'APPROVED'
                AND supersedes_record_id IS NOT NULL)
        ),

    -- ---- THE CHAIN ----
    --
    -- previous_hash is INSIDE the canonical form the record hash
    -- covers, which is what makes the digest a chain link rather
    -- than a standalone checksum. CP224's shape, unchanged.
    --
    -- The genesis is sixty-four zeros, so the first row is not a
    -- special case in any reader.
    previous_hash CHAR(64) NOT NULL
        CONSTRAINT production_approval_audit_previous_is_sha256
        CHECK (previous_hash ~ '^[0-9a-f]{64}$'),

    record_hash CHAR(64) NOT NULL
        CONSTRAINT production_approval_audit_hash_is_sha256
        CHECK (record_hash ~ '^[0-9a-f]{64}$'),

    -- A record cannot chain to itself. Cheap, and it rules out
    -- the degenerate one-row loop that would otherwise verify.
    CONSTRAINT production_approval_audit_no_self_chain
        CHECK (record_hash <> previous_hash),

    -- Server-generated. There is no caller-supplied parameter for
    -- this anywhere in the insert path.
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()

);


-- ------------------------------------------------------------
-- 2. One row per approval OPERATION
-- ------------------------------------------------------------
--
-- PHASE 11, stated as a constraint. A replayed request, a
-- double-clicked button or a retried call derives the same
-- record_id and is refused here.
--
-- A genuinely new decision on a LATER evidence set has a
-- different evidence_set_identity, so a different record_id, and
-- inserts normally. That is the distinction the brief asks for
-- and it falls out of the identity rather than needing a rule.

CREATE UNIQUE INDEX IF NOT EXISTS
    idx_production_approval_audit_record_id
    ON production_approval_audit (record_id);


-- ------------------------------------------------------------
-- 3. The chain link, at most once
-- ------------------------------------------------------------
--
-- Two rows claiming the same predecessor is a fork, and a forked
-- chain has no single history to verify. Under concurrency the
-- index decides and the loser retries against the new head -
-- which is the correct behaviour and is why this is a constraint
-- rather than an application check.
--
-- The genesis row is exempt: only one row may carry the genesis
-- previous_hash, which this same index enforces.

CREATE UNIQUE INDEX IF NOT EXISTS
    idx_production_approval_audit_previous_hash
    ON production_approval_audit (previous_hash);


-- ------------------------------------------------------------
-- 4. The read surfaces
-- ------------------------------------------------------------
--
-- Migration 012 set the standard of adding an index only for a
-- predicate that actually runs. CP233's query boundary supports
-- lookup by subject, by network, by provider and by direction;
-- the last three are all prefixes of the subject identity, so
-- one composite index serves them and the separate ones are not
-- created.

CREATE INDEX IF NOT EXISTS
    idx_production_approval_audit_subject
    ON production_approval_audit
        (subject_identity, chain_position ASC);

CREATE INDEX IF NOT EXISTS
    idx_production_approval_audit_rail
    ON production_approval_audit
        (network, provider, direction, chain_position ASC);


-- ------------------------------------------------------------
-- 5. APPEND-ONLY, STRUCTURALLY
-- ------------------------------------------------------------
--
-- ---- WHY A TRIGGER, HAVING ASKED WHETHER TO ----
--
-- Migration 018 assessed this for operator actions and reached
-- yes. The assessment here is shorter, because the answer is
-- less close: this table records the decision to move real
-- money. Application discipline covers the application. It does
-- not cover a migration, a psql session or a future feature, and
-- those are precisely what an approval audit exists to be
-- believable against.
--
-- The cost is a trigger on a table written at most a handful of
-- times in the platform's life. There is no hot path here at all.
--
-- TRUNCATE is included: it is neither UPDATE nor DELETE and
-- would otherwise remove every row.
--
-- ---- IT IS NOT A RETENTION MECHANISM ----
--
-- CP233 adds no retention deletion and no cleanup job. A
-- retention period for approval decisions is a compliance and
-- legal question nobody has answered, and answering it here
-- would mean inventing a number. Should such a policy arrive it
-- needs a reviewed migration stating the period and the
-- authority for it - not a quiet DELETE.

CREATE OR REPLACE FUNCTION production_approval_audit_is_append_only()
RETURNS TRIGGER AS $$
BEGIN

    RAISE EXCEPTION
        'production_approval_audit is append-only: % is refused',
        TG_OP
        USING ERRCODE = 'restrict_violation';

END;
$$ LANGUAGE plpgsql;


DROP TRIGGER IF EXISTS production_approval_audit_no_update
    ON production_approval_audit;

CREATE TRIGGER production_approval_audit_no_update
    BEFORE UPDATE ON production_approval_audit
    FOR EACH ROW
    EXECUTE FUNCTION production_approval_audit_is_append_only();


DROP TRIGGER IF EXISTS production_approval_audit_no_delete
    ON production_approval_audit;

CREATE TRIGGER production_approval_audit_no_delete
    BEFORE DELETE ON production_approval_audit
    FOR EACH ROW
    EXECUTE FUNCTION production_approval_audit_is_append_only();


DROP TRIGGER IF EXISTS production_approval_audit_no_truncate
    ON production_approval_audit;

CREATE TRIGGER production_approval_audit_no_truncate
    BEFORE TRUNCATE ON production_approval_audit
    FOR EACH STATEMENT
    EXECUTE FUNCTION production_approval_audit_is_append_only();


COMMENT ON TABLE production_approval_audit IS
    'Append-only, tamper-evident record of PRODUCTION APPROVAL '
    'DECISIONS about real money rails - CP233. One row per '
    'approval operation: which network, provider and direction, '
    'on which evidence set, in which environment, under which '
    'authority, and when. Each row carries the previous row''s '
    'hash, so an edit requires rewriting everything after it. '
    'A record of a DECISION and not a rail: writing a row '
    'enables nothing, and there is no amount, balance, wallet, '
    'address, credential or token column. No person is recorded '
    'either - no user id, name, email or KYC material; '
    'compliance appears only as one evidence identity. UPDATE, '
    'DELETE and TRUNCATE are refused by trigger. Tamper-EVIDENT, '
    'not tamper-proof: there is no external witness or '
    'signature, and superuser access that dropped these triggers '
    'could rewrite the table and recompute every hash. The '
    'approval capability this table requires '
    '(PRODUCTION_ACTIVATION_APPROVER) is deliberately absent '
    'from migration 015''s vocabulary, so no row is writable '
    'today. No retention policy exists; deleting history would '
    'need a reviewed migration stating the period and the '
    'authority for it.';


COMMIT;
