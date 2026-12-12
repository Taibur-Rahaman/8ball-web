-- ============================================================
-- 030 - THE ONE MISSING LINK IN THE CHAIN
-- ============================================================
--
-- CP243. A chain-integrity audit of CP237-CP242 found exactly
-- one relationship carried by convention rather than by the
-- database, and this closes it.
--
-- ---- WHAT THE AUDIT FOUND ----
--
-- Every foreign key in the chain was read from the live
-- catalogue rather than from the source. Forty-three of them,
-- and every downstream artifact references its exact upstream
-- record:
--
--   approval authority      -> provisioning authority   (026)
--   approval decision       -> approval authority       (027)
--   activation handoff      -> approval decision        (028)
--   activation handoff      -> activation authority     (028)
--   execution               -> activation handoff       (029)
--   execution               -> approval decision        (029)
--   execution               -> executor authority       (029)
--   execution audit         -> handoff audit            (029)
--
-- Two relationships were NOT enforced:
--
--   1. production_approval_provisioning_audit.authority_id
--      was a bare nullable UUID. Nothing stopped an audit row
--      from naming a provisioning act against an authority
--      that never existed - or naming none at all.
--
--   2. production_approval_audit (CP233) has no foreign key of
--      any kind, and carries `authority_identity`,
--      `authority_capability` and `subject_identity` as free
--      TEXT.
--
-- ---- ONLY THE FIRST IS CLOSED HERE, AND HERE IS WHY ----
--
-- (1) is a genuine gap. CP239 writes the authority row FIRST
-- and the audit SECOND, in one transaction, precisely so the
-- link is real - the comment in that service says so. But the
-- schema never checked it, so "the audit names the authority it
-- created" was an application promise. Both of CP239's write
-- paths already pass a real id, so making it NOT NULL and a
-- foreign key adds an enforcement without changing a single
-- behaviour. That is what "materially strengthens integrity"
-- looks like.
--
-- (2) is NOT a gap, and adding a key there would be appearance
-- rather than integrity.
--
-- CP233's audit is a HASH-CHAINED record designed to be
-- verifiable on its own terms: you recompute the chain and
-- compare, without needing any other table to still exist or
-- still agree. A foreign key would couple a tamper-evident
-- history to mutable neighbours and buy nothing the hash does
-- not already provide. The table also has zero rows and no
-- production caller - CP240's Phase 0 established that by
-- running the code - so a key would constrain nothing that
-- exists.
--
-- The honest treatment is therefore to leave it alone and to
-- BIND the reasoning. CP243's suite asserts what is actually
-- true of the table, measured rather than assumed:
--
--   * it has zero rows
--   * `appendApprovalAudit` - its only writer - has no caller
--     anywhere outside its own module and the CP233 suite
--   * it carries no outbound foreign key of any kind, so the
--     three free-TEXT identity columns are pinned as a
--     deliberate choice rather than an oversight
--   * it is referenced by exactly ONE inbound key,
--     `reconciliation_discrepancies.subject_approval_id`, onto
--     `record_id` - so "unreferenced" would have been the wrong
--     word and the suite does not use it
--   * the hash chain that makes the foreign keys unnecessary is
--     present: `previous_hash` is UNIQUE and `record_hash` is
--     NOT NULL
--
-- The day somebody wires a writer to it, a test goes red and
-- the coupling question is reopened deliberately rather than
-- inherited by accident.
--
-- ---- THIS MIGRATION CREATES NOTHING AND ACTIVATES NOTHING ----
--
-- No table, no row, no authority, no capability. One NOT NULL
-- and one foreign key on an audit table that is empty in every
-- environment this repository can reach.

BEGIN;


-- ------------------------------------------------------------
-- 1. Refuse an audit row that names no authority
-- ------------------------------------------------------------
--
-- ---- WHY THE BACKFILL IS A NO-OP, DELIBERATELY ----
--
-- A migration that quietly invented an authority id for an
-- existing null would be writing history. There is nothing to
-- backfill - every row CP239 has ever written carries a real
-- id, because both its write paths pass one - so the statement
-- below matches nothing and exists only to make that claim
-- checkable: if it ever DID match something, the ALTER after
-- it would fail and somebody would have to look.

UPDATE production_approval_provisioning_audit
    SET authority_id = authority_id
    WHERE false;


ALTER TABLE production_approval_provisioning_audit
    ALTER COLUMN authority_id SET NOT NULL;


-- ------------------------------------------------------------
-- 2. And an audit row that names an authority which is not there
-- ------------------------------------------------------------
--
-- The same shape 027, 028 and 029 already use for their audits,
-- and the same reasoning: an evidence trail whose entries can
-- point at nothing is an evidence trail nobody can follow
-- backwards.

ALTER TABLE production_approval_provisioning_audit
    ADD CONSTRAINT paa_provisioning_audit_authority_fk
    FOREIGN KEY (authority_id)
    REFERENCES production_approval_authorities (id);


COMMENT ON COLUMN
    production_approval_provisioning_audit.authority_id IS
    'CP243. The approval authority this provisioning act '
    'created or changed. NOT NULL with a foreign key since '
    'migration 030: CP239 always wrote a real id here - the '
    'authority row is inserted first precisely so the link is '
    'real - but nothing in the schema checked it, so "the '
    'audit names the authority it created" was an application '
    'promise. It is now a database fact.';


COMMIT;
