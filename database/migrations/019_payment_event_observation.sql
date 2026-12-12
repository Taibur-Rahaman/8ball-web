-- ============================================================
-- 019 - THE PROVIDER OBSERVATION, ON THE EVENT ROW
-- ============================================================
--
-- CP218. The provider-independent deposit contract
-- (server/payments/DepositProviderContract.js) validates an
-- OBSERVATION: what an authenticated provider says it saw. CP217
-- found that contract had no production caller, and the reason it
-- could not have one is here: payment_events carried no network,
-- no finality and no record that the event was authenticated, so
-- there was nothing on the stored row from which an observation
-- could be built.
--
-- Migration 019 adds exactly those four columns and nothing else.
-- CP217's report named the network column as the minimum future
-- migration; the other three are what the contract also requires
-- and what the credit boundary must be able to re-check WITHOUT
-- trusting the HTTP route that first accepted the event.
--
-- ---- WHY THE CREDIT BOUNDARY MUST RE-CHECK ----
--
-- An event is inserted once and may be processed much later, by a
-- recovery sweep, after a crash, or by a worker in another
-- process. The route that authenticated it is long gone. So the
-- FACT of authentication is stored alongside the event and read
-- back at the moment money is about to move.
--
-- ---- NULLABLE, WITH SAFE DEFAULTS ----
--
-- Existing rows predate the observation and must not be
-- retroactively declared authentic. signature_verified and
-- finalised therefore default to FALSE, which the contract
-- refuses - an event written before CP218 is not creditable, and
-- that is the correct answer rather than a convenient one.
--
-- network and provider_event_id are nullable because the
-- allowlist is empty and no adapter exists to populate them. A
-- NULL network fails the contract exactly as an unsupported one
-- does.

BEGIN;

ALTER TABLE payment_events
    ADD COLUMN IF NOT EXISTS provider_event_id VARCHAR(255);

ALTER TABLE payment_events
    ADD COLUMN IF NOT EXISTS network VARCHAR(30);

ALTER TABLE payment_events
    ADD COLUMN IF NOT EXISTS finalised BOOLEAN NOT NULL
        DEFAULT FALSE;

ALTER TABLE payment_events
    ADD COLUMN IF NOT EXISTS signature_verified BOOLEAN NOT NULL
        DEFAULT FALSE;


-- ------------------------------------------------------------
-- The database's own backstop
-- ------------------------------------------------------------
--
-- The contract is enforced in PaymentCreditProcessor. This
-- constraint is the answer to "what if it were not" - the same
-- role migration 007's unique index plays for double-crediting,
-- and the same role payment_event_credited_needs_user already
-- plays for crediting to nobody.
--
-- A CREDITED event must have been authenticated and must have
-- been final. Those are the two facts no amount of application
-- refactoring may quietly drop, because an unauthenticated credit
-- is a forged one and an unfinalised credit is one the chain can
-- still take back.
--
-- Deliberately NOT asserting the network here. The allowlist is
-- configuration and will change when a chain is chosen; a CHECK
-- naming a network would have to be migrated on that day, and a
-- constraint that must be rewritten to be correct is worse than
-- one that states only what is permanently true.

ALTER TABLE payment_events
    DROP CONSTRAINT IF EXISTS payment_event_credited_is_authentic;

ALTER TABLE payment_events
    ADD CONSTRAINT payment_event_credited_is_authentic
    CHECK (
        status <> 'CREDITED'
        OR (signature_verified = TRUE AND finalised = TRUE)
    );


-- The runner records this file in schema_migrations itself, by
-- name. Nothing is inserted here.

COMMIT;
