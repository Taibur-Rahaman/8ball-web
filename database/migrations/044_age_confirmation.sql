-- 044: the 18+ box on the create-account form (2026-12-07).
--
-- users.age_confirmed_at  when the player ticked "I'm 18 or older"
--                         while creating the account.
--
-- A SELF-DECLARATION, and recorded as one: it verifies nothing.
-- server/compliance/ComplianceDecisionContract.js names exactly this
-- ("a ticked box") as PROVENANCE.SELF_ASSERTED, never qualifying;
-- proving a player's age is the compliance check's job, not this
-- column's. What it records is that the player was asked, and said
-- yes, and when.
--
-- Null for accounts made before this column existed, and for
-- Facebook sign-ups, which never show the form.
--
-- Nothing here touches a wallet, an escrow or the ledger.

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS age_confirmed_at TIMESTAMPTZ;
