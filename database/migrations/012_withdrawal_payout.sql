-- ============================================================
-- 012 - WITHDRAWAL PAYOUT LIFECYCLE
-- ============================================================
--
-- Phase 011 built the reservation and stopped there, saying so:
-- "the send cannot be made safe without a provider to give it an
-- idempotency key". This migration builds the states that send
-- needs, and nothing else. No provider is chosen here, no money
-- moves, and no code in this repository yet writes any state this
-- file adds.
--
-- ---- WHAT MAKES A PAYOUT DIFFERENT FROM EVERY OTHER MONEY PATH
--
-- Settlement, refund, void and deposit-credit all move money
-- BETWEEN rows this database owns. If the transaction aborts,
-- nothing happened. A payout leaves the database entirely, and
-- the provider does not roll back when our COMMIT fails.
--
-- Every column below exists to answer one question after a
-- crash: DID THE MONEY LEAVE? A schema that cannot distinguish
-- "not sent" from "sent, outcome unknown" forces an operator to
-- guess, and the two wrong guesses are paying twice or stranding
-- a user's balance.
--
-- ---- THE STATES ----
--
--   RESERVED    funds locked, nothing submitted. RETRYABLE.
--   SUBMITTING  claimed by a worker, about to call or calling the
--               provider. THE OUTCOME IS UNKNOWN BY DEFINITION -
--               this row is written and COMMITTED BEFORE the call
--               so that a crash mid-call is distinguishable from
--               a crash before it. Funds stay locked.
--   SUBMITTED   the provider accepted the operation. Money has
--               probably left. Not terminal: acceptance is not
--               confirmation. Funds stay locked.
--   PAID        confirmed. TERMINAL. The only state in which
--               locked_balance is consumed and the only one that
--               writes a wallet_transactions row.
--   FAILED      the provider refused, or an attempt provably did
--               not send. TERMINAL. Funds return to available.
--   CANCELLED   the owner withdrew the request before submission.
--               TERMINAL. Funds return to available. (011)
--   REVIEW_REQUIRED
--               the outcome cannot be determined. TERMINAL ONLY
--               BY OPERATOR ACTION. Funds STAY LOCKED - returning
--               them while a payout may have landed pays twice,
--               and locked-and-unspendable is the only honest
--               representation of "we do not know".
--
-- RESERVED -> SUBMITTING is the point of no return. Cancellation
-- is already guarded by `AND status = 'RESERVED'` in
-- WithdrawalService.releaseWithdrawal, so that guard needs no
-- change: it refuses every state this file adds, by construction.
--
-- ---- WHY THERE IS STILL NO DESTINATION COLUMN ----
--
-- 011:17-27 refused one and the argument has not changed: a
-- destination's FORMAT is provider-specific, no provider has been
-- chosen, and "an unvalidated string sitting in a money table
-- invites being trusted later by someone who assumes it was
-- checked when it was written."
--
-- Adding `destination_id` now would be worse than adding an
-- address, not better: it would name a table that does not exist
-- and imply an ownership model nobody has designed. Destination
-- binding is a checkpoint of its own, AFTER a rail is picked.
-- Until then a payout cannot be submitted, which is correct -
-- there is nowhere to send it.
--
-- ---- SAFE AGAINST EXISTING DATA ----
--
-- Every existing row is RESERVED or CANCELLED. The status CHECK
-- is WIDENED, never narrowed, so both stay valid. Every new
-- column is nullable or has a default, so no existing row
-- violates anything and none is rewritten. No provider field is
-- fabricated for history that had no provider.
--
-- ADD COLUMN IF NOT EXISTS / DROP CONSTRAINT IF EXISTS
-- throughout, matching 004 and 007: re-running is a no-op.

BEGIN;


-- ------------------------------------------------------------
-- 1. The lifecycle states
-- ------------------------------------------------------------
--
-- Dropped and re-added rather than altered: PostgreSQL has no
-- ALTER CONSTRAINT for a CHECK, and the drop-then-add pair is
-- what 004 already does for escrows_released_bounds.

ALTER TABLE withdrawals
    DROP CONSTRAINT IF EXISTS withdrawals_status_check;

ALTER TABLE withdrawals
    ADD CONSTRAINT withdrawals_status_check
    CHECK (status IN (
        'RESERVED',
        'SUBMITTING',
        'SUBMITTED',
        'PAID',
        'FAILED',
        'CANCELLED',
        'REVIEW_REQUIRED'
    ));


-- ------------------------------------------------------------
-- 2. Which rail, and which operation on it
-- ------------------------------------------------------------
--
-- provider NAMES THE RAIL ONLY - 'TRON', 'COINBASE' - never an
-- account, an address or a credential. VARCHAR(30) matches
-- wallet_transactions.provider from 007 exactly, because these
-- two columns describe the same thing and a future join or
-- report should not have to cast.
--
-- provider_tx_id is the provider's own identifier for the
-- transfer, and it is what a human reconciles against the
-- provider's dashboard. VARCHAR(255) matches 007 for the same
-- reason: "the longest realistic one is a chain transaction hash
-- at 66 characters".
--
-- Both nullable, and both must stay nullable: at SUBMITTING there
-- is no provider_tx_id yet - that is the entire point of the
-- state - and a NOT NULL here would make the safe pre-call commit
-- impossible.
--
-- Neither is sensitive. A transaction hash is public on-chain
-- data and a rail name is not a secret. Raw provider payloads,
-- API keys and signing secrets are deliberately NOT stored: 011
-- already forbids them in failure_reason and that rule extends
-- here by having nowhere to put them.

ALTER TABLE withdrawals
    ADD COLUMN IF NOT EXISTS provider VARCHAR(30);

ALTER TABLE withdrawals
    ADD COLUMN IF NOT EXISTS provider_tx_id VARCHAR(255);


-- ------------------------------------------------------------
-- 3. An external id is meaningless without its provider
-- ------------------------------------------------------------
--
-- Copied from 007:75-80 deliberately, because the hazard is
-- identical and subtle: the unique index below is on the PAIR. In
-- PostgreSQL two NULLs are never equal, so if provider were NULL
-- while provider_tx_id was set, two rows both carrying
-- (NULL, '0xabc') would BOTH be accepted - the index would treat
-- them as distinct and the duplicate-payout guarantee would
-- silently not apply.
--
-- The reverse - a provider named with no tx id yet - stays legal,
-- because that is exactly what SUBMITTING looks like.
--
-- Cannot fire on existing data: both columns were created NULL
-- one statement ago.

ALTER TABLE withdrawals
    DROP CONSTRAINT IF EXISTS withdrawals_tx_needs_provider;

ALTER TABLE withdrawals
    ADD CONSTRAINT withdrawals_tx_needs_provider
    CHECK (
        provider_tx_id IS NULL
        OR provider IS NOT NULL
    );


-- ------------------------------------------------------------
-- 4. Lifecycle timestamps
-- ------------------------------------------------------------
--
-- One per state that can be reached and is not already stamped.
-- 011 stamps reserved_at and released_at; these complete the set.
--
-- All nullable, all written by the application, none defaulted:
-- a default would stamp a state the row has not reached.
-- 002:75-79 records that the live database has no triggers and
-- every updated_at is set by its caller, so these follow suit.
--
-- There is deliberately no `submitting_at`. SUBMITTING is a claim,
-- not an outcome, and last_attempt_at below already records when
-- the most recent claim happened - a second column would record
-- the same instant under a different name and immediately
-- disagree with it on a retry.

ALTER TABLE withdrawals
    ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ;

ALTER TABLE withdrawals
    ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;

ALTER TABLE withdrawals
    ADD COLUMN IF NOT EXISTS failed_at TIMESTAMPTZ;

ALTER TABLE withdrawals
    ADD COLUMN IF NOT EXISTS review_required_at TIMESTAMPTZ;

ALTER TABLE withdrawals
    ADD COLUMN IF NOT EXISTS last_attempt_at TIMESTAMPTZ;


-- ------------------------------------------------------------
-- 5. Attempts
-- ------------------------------------------------------------
--
-- Incremented by the worker each time it CLAIMS the row into
-- SUBMITTING - not once per provider HTTP request, and not once
-- per webhook.
--
-- ---- AN ATTEMPT IS NOT A NEW PAYOUT ----
-- Every attempt on one withdrawal reuses THE SAME provider
-- idempotency identity (section 6). attempt_count therefore
-- counts how many times we have tried to learn the outcome of ONE
-- operation, never how many payouts were started. A row at
-- attempt_count = 4 has at most one transfer against it.
--
-- Ordering the worker's claim by this column ascending gives a
-- repeatedly-failing row lower priority than a fresh one without
-- starving it, the same shape idx_payment_events_recovery uses in
-- 008.
--
-- DEFAULT 0 backfills every existing row truthfully: no
-- historical withdrawal was ever submitted.

ALTER TABLE withdrawals
    ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL
        DEFAULT 0;

ALTER TABLE withdrawals
    DROP CONSTRAINT IF EXISTS withdrawals_attempt_count_check;

ALTER TABLE withdrawals
    ADD CONSTRAINT withdrawals_attempt_count_check
    CHECK (attempt_count >= 0);


-- ------------------------------------------------------------
-- 6. Provider idempotency identity
-- ------------------------------------------------------------
--
-- There is NO new column, and that is the design.
--
-- withdrawals.id is a server-generated UUID, unique by primary
-- key, immutable, already unguessable, and it exists for exactly
-- as long as the withdrawal does. It IS the provider operation
-- identity: one withdrawal, one payout operation, forever.
--
-- A separate provider_idempotency_key would be a second value
-- that must always equal the first, which is a consistency bug
-- waiting for the one code path that forgets. The audit asked
-- whether the UUID is sufficient; it is, so nothing is added.
--
-- Note the contrast with withdrawals.idempotency_key from 011:
-- that one is CLIENT-supplied and answers "did this user send me
-- this request twice". This one is SERVER-owned and answers "is
-- this the same payout operation". Two different questions, two
-- different keys, and the client never controls the second.


-- ------------------------------------------------------------
-- 7. One provider transaction, one withdrawal
-- ------------------------------------------------------------
--
-- The backstop against paying twice, and against a duplicate
-- webhook being credited as a second payout. Partial, because
-- provider_tx_id is NULL for every RESERVED, SUBMITTING and
-- CANCELLED row and NULLs would not collide usefully - the same
-- form and the same reason as 007 and 004.
--
-- On the pair, not provider_tx_id alone: two rails can
-- legitimately mint the same identifier and refusing the second
-- would refuse a real payout.
--
-- Index rather than a UNIQUE constraint, matching 007, 008, 010
-- and 011: ScratchDatabaseTest inventories 'idx_%' as an exact
-- list, and an auto-named constraint would escape that drift
-- check.

CREATE UNIQUE INDEX IF NOT EXISTS idx_withdrawals_provider_tx
    ON withdrawals (provider, provider_tx_id)
    WHERE provider_tx_id IS NOT NULL;


-- ------------------------------------------------------------
-- 8. Terminal states are stamped, both directions
-- ------------------------------------------------------------
--
-- 011 established the pattern for CANCELLED and the second half
-- is the half that matters: without it a row could carry paid_at
-- while claiming to be SUBMITTING - money that looks sent and
-- looks in-flight at the same time. Only one can be true.
--
-- One pair per terminal state. SUBMITTED is deliberately NOT
-- given the second half: a row moves SUBMITTED -> PAID and keeps
-- its submitted_at, so "submitted_at set while not SUBMITTED" is
-- normal and correct.

ALTER TABLE withdrawals
    DROP CONSTRAINT IF EXISTS withdrawals_paid_is_stamped;

ALTER TABLE withdrawals
    ADD CONSTRAINT withdrawals_paid_is_stamped
    CHECK (status <> 'PAID' OR paid_at IS NOT NULL);

ALTER TABLE withdrawals
    DROP CONSTRAINT IF EXISTS withdrawals_unpaid_is_unstamped;

ALTER TABLE withdrawals
    ADD CONSTRAINT withdrawals_unpaid_is_unstamped
    CHECK (status = 'PAID' OR paid_at IS NULL);

ALTER TABLE withdrawals
    DROP CONSTRAINT IF EXISTS withdrawals_failed_is_stamped;

ALTER TABLE withdrawals
    ADD CONSTRAINT withdrawals_failed_is_stamped
    CHECK (status <> 'FAILED' OR failed_at IS NOT NULL);

ALTER TABLE withdrawals
    DROP CONSTRAINT IF EXISTS withdrawals_unfailed_is_unstamped;

ALTER TABLE withdrawals
    ADD CONSTRAINT withdrawals_unfailed_is_unstamped
    CHECK (status = 'FAILED' OR failed_at IS NULL);

ALTER TABLE withdrawals
    DROP CONSTRAINT IF EXISTS withdrawals_review_is_stamped;

ALTER TABLE withdrawals
    ADD CONSTRAINT withdrawals_review_is_stamped
    CHECK (
        status <> 'REVIEW_REQUIRED'
        OR review_required_at IS NOT NULL
    );


-- ------------------------------------------------------------
-- 9. A paid withdrawal is not a failed one
-- ------------------------------------------------------------
--
-- paid_at and failed_at are mutually exclusive as VALUES, not
-- merely as states. The stamp pairs above already make each
-- follow its own status, and this makes the pair itself
-- impossible to corrupt - a row cannot record both outcomes even
-- if some future writer sets a timestamp without setting status.

ALTER TABLE withdrawals
    DROP CONSTRAINT IF EXISTS withdrawals_one_outcome;

ALTER TABLE withdrawals
    ADD CONSTRAINT withdrawals_one_outcome
    CHECK (paid_at IS NULL OR failed_at IS NULL);


-- ------------------------------------------------------------
-- 10. Cancelled means never submitted
-- ------------------------------------------------------------
--
-- Cancellation is only reachable from RESERVED, so a CANCELLED
-- row can never have reached a provider. Stating it in SQL means
-- a future writer that cancels a submitted payout - the exact
-- mistake that would strand a real transfer - fails loudly
-- instead of recording a lie.

ALTER TABLE withdrawals
    DROP CONSTRAINT IF EXISTS withdrawals_cancelled_never_sent;

ALTER TABLE withdrawals
    ADD CONSTRAINT withdrawals_cancelled_never_sent
    CHECK (
        status <> 'CANCELLED'
        OR (provider_tx_id IS NULL AND submitted_at IS NULL)
    );


-- ------------------------------------------------------------
-- 11. Funds released exactly when the outcome says so
-- ------------------------------------------------------------
--
-- 011's withdrawals_reserved_is_unstamped said "released_at is
-- NULL unless CANCELLED". FAILED now also returns funds, so the
-- rule widens to exactly the two states that do.
--
-- The direction that matters is the negative one: REVIEW_REQUIRED
-- and SUBMITTED must NEVER carry released_at, because funds
-- staying locked is the entire safety property of those states.
-- This constraint is what makes "we do not know, so we did not
-- give it back" a database fact rather than a convention.

ALTER TABLE withdrawals
    DROP CONSTRAINT IF EXISTS withdrawals_reserved_is_unstamped;

ALTER TABLE withdrawals
    ADD CONSTRAINT withdrawals_release_matches_outcome
    CHECK (
        status IN ('CANCELLED', 'FAILED')
        OR released_at IS NULL
    );


-- ------------------------------------------------------------
-- 12. The payout worker's index
-- ------------------------------------------------------------
--
-- Partial, matching the claim predicate exactly, following
-- idx_withdrawals_reserved in 011 and idx_payment_events_recovery
-- in 008.
--
-- Covers the three states a worker or recovery sweep must find:
-- RESERVED to submit, SUBMITTING and SUBMITTED to resolve.
-- REVIEW_REQUIRED is deliberately EXCLUDED - it is resolved by a
-- human, never swept, and indexing it would pay to index rows
-- that accumulate while never being read.
--
-- PAID, FAILED and CANCELLED are terminal and equally absent.
--
-- Ordered (attempt_count, reserved_at) so the claim can take the
-- least-tried oldest row first.

CREATE INDEX IF NOT EXISTS idx_withdrawals_payout_queue
    ON withdrawals (attempt_count, reserved_at)
    WHERE status IN ('RESERVED', 'SUBMITTING', 'SUBMITTED');


COMMENT ON TABLE withdrawals IS
    'A user request to withdraw, the reservation that holds the '
    'funds while it is open, and the lifecycle of the external '
    'payout. Phase 012 adds the states a payout needs; no '
    'provider is connected and no code writes them yet.';


COMMIT;
