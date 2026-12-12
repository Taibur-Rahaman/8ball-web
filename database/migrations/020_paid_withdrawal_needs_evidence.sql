-- ============================================================
-- 020 - A PAID WITHDRAWAL MUST CARRY THE RAIL'S EVIDENCE
-- ============================================================
--
-- CP219. WithdrawalStateMachine has required provider identity for
-- every transition into PAID since CP180, and
-- WithdrawalSettlementService re-checks it under a row lock. The
-- SCHEMA did not.
--
-- migration 012 wrote withdrawals_tx_needs_provider - a
-- provider_tx_id implies a provider - which is the converse and
-- not the same claim. It says a transaction id cannot be orphaned;
-- it does not say a PAID row must have one. So a row could reach
-- PAID with provider_tx_id NULL and the database would accept it.
--
-- ---- WHY THAT MATTERS EVEN THOUGH THE CODE REFUSES ----
--
-- The application refusal is the enforcement; this is the answer
-- to "what if it were bypassed". It is the same role migration
-- 007's unique index plays for double-crediting, and the exact
-- mirror of payment_event_credited_is_authentic, which CP218 added
-- to the receiving side and which went on to kill a mutation that
-- every application-level assertion had missed.
--
-- A withdrawal that reached PAID was, by definition, evidenced by
-- a rail. That is permanently true, which is what makes it a fit
-- subject for a CHECK rather than for configuration.
--
-- ---- WHAT THIS IS NOT ----
--
-- Not a network, an address, a provider name or a credential. It
-- asserts that two columns are populated, and says nothing about
-- what is in them. No provider is selected by this migration and
-- none could be.
--
-- ---- EXISTING ROWS ----
--
-- WITHDRAWAL_SEND_IMPLEMENTED has never been true and
-- resolveProvider() has only ever returned the null rail, so no
-- production row has reached PAID and none can have. The
-- constraint is added NOT VALID first regardless, then validated,
-- so a deployment against unexpected data fails at VALIDATE with a
-- nameable row rather than at ADD with a locked table.

BEGIN;

ALTER TABLE withdrawals
    DROP CONSTRAINT IF EXISTS withdrawals_paid_needs_evidence;

ALTER TABLE withdrawals
    ADD CONSTRAINT withdrawals_paid_needs_evidence
    CHECK (
        status <> 'PAID'
        OR (provider IS NOT NULL AND provider_tx_id IS NOT NULL)
    )
    NOT VALID;

ALTER TABLE withdrawals
    VALIDATE CONSTRAINT withdrawals_paid_needs_evidence;

COMMIT;
