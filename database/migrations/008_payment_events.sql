-- ============================================================
-- 008 - PAYMENT EVENTS
-- ============================================================
--
-- 007 made one external payment produce at most one LEDGER row.
-- That closed the double-credit window. It did not close the
-- opposite one:
--
--     provider sends event
--         -> server verifies it
--             -> server begins the credit
--                 -> PROCESS DIES
--
-- The credit transaction was uncommitted, so PostgreSQL rolls it
-- back. Correct - but the ledger row was part of that same
-- transaction, so it rolls back too, and nothing anywhere records
-- that the event ever arrived. Recovery then depends entirely on
-- the provider choosing to redeliver. If it does not, or if every
-- one of its retries lands inside the same window, the deposit is
-- lost in silence: no row, no log line, no discrepancy for
-- reconciliation to find, and a player who paid and was not
-- credited.
--
-- This table is the durable record that closes it. The event is
-- written FIRST, in its own transaction, before any balance work
-- begins. A crash after that leaves a row a later sweep can find.
--
-- ---- WHY A SEPARATE TABLE AND NOT A LEDGER COLUMN ----
-- wallet_transactions is the record of money that MOVED. A
-- received event is not that: it may never be credited, it may be
-- rejected, and it may be retried several times before either.
-- Putting a lifecycle with retries and failures into an
-- append-only ledger would mean either mutating ledger rows -
-- which nothing in this repository does - or writing ledger rows
-- for money that never moved. Both corrupt the meaning of the
-- ledger. The event lives beside it instead.
--
-- ---- WHAT THIS MIGRATION DOES NOT DO ----
-- It adds no provider, no webhook, no deposit path and no credit
-- path. Nothing in this repository writes to this table yet. It
-- is the shape of the record and the constraints that make the
-- record trustworthy, and nothing more.


CREATE TABLE IF NOT EXISTS payment_events (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    -- ---- EXTERNAL IDENTITY: BOTH NOT NULL ----
    --
    -- This is a deliberate DIVERGENCE from wallet_transactions,
    -- where 007 made provider and external_id nullable and had to
    -- index them partially.
    --
    -- The reason there was that twelve of the fourteen ledger
    -- writers are INTERNAL - a match entry, a tournament prize -
    -- and NULL is the truthful value for a transfer that did not
    -- come from outside. None of that applies here. Every row in
    -- this table is by definition an external payment event, so
    -- an event without an external identity is not an event with
    -- a missing field; it is not an event at all.
    --
    -- NOT NULL therefore lets the unique index below be a plain
    -- one rather than partial, and removes the NULL-distinctness
    -- hazard that 007 needed a CHECK constraint to close.
    provider VARCHAR(30) NOT NULL,

    external_id VARCHAR(255) NOT NULL,

    -- ---- USER: NULLABLE, AND NO FOREIGN KEY ----
    --
    -- Nullable is the point of the table. An event must be
    -- persisted the moment it is verified, BEFORE anything tries
    -- to work out whose it is - because resolving the payer is
    -- one of the things that can fail, and if resolution had to
    -- succeed before the row could be written, the crash window
    -- this migration exists to close would simply move earlier.
    --
    -- An event whose payer cannot be resolved stays here with a
    -- NULL user_id, visible, until a human decides. That is the
    -- honest outcome; the alternative is discarding it.
    --
    -- NO FOREIGN KEY, following the policy recorded in
    -- 002_money_tables.sql:64-70: there is deliberately none on
    -- match_players.user_id, wallets.user_id,
    -- wallet_transactions.user_id, escrows.user_id or
    -- matches.winner_id. This table is not the place to
    -- unilaterally change that convention.
    --
    -- The orphan risk that omission creates is handled where it
    -- actually matters, by the CHECK on status below and by the
    -- credit layer when one exists - never by silently crediting
    -- a user id that resolves to nobody.
    user_id UUID,

    -- ---- AMOUNT: THE SAME INTEGER MINOR UNITS AS wallets ----
    --
    -- BIGINT, never a float, matching wallets.available_balance
    -- and wallet_transactions.amount. 1 USDT is 1,000,000.
    --
    -- The CHECK is > 0 rather than >= 0. A zero-value deposit is
    -- not a deposit, and admitting one would mean the credit
    -- layer had to special-case an amount that can never become
    -- money.
    --
    -- ---- THIS IS THE PROVIDER'S CLAIM, NOT A FACT ----
    -- A verified signature proves the provider SENT this number.
    -- It does not prove the number is right, that the funds
    -- cleared, or that they will not be reversed. This column
    -- stores what was claimed so it can be compared against what
    -- is settled; it is not an authority to credit.
    amount BIGINT NOT NULL
        CONSTRAINT payment_event_amount_check
        CHECK (amount > 0),

    -- Matches wallets exactly: VARCHAR(10), defaulted, and
    -- constrained to the single asset this platform holds. An
    -- event in any other currency cannot become balance here, so
    -- it is refused at the door rather than stored and puzzled
    -- over later.
    currency VARCHAR(10) NOT NULL DEFAULT 'USDT'
        CONSTRAINT payment_event_currency_check
        CHECK (currency = 'USDT'),

    -- ---- STATE ----
    --
    -- CHECK-constrained, following escrows.status rather than
    -- wallet_transactions.type. `type` has no CHECK because
    -- 002 was reproducing a live schema that had none; escrows
    -- was free to constrain its status and did. This table is new
    -- and has the same freedom.
    --
    --   RECEIVED  verified and durable, not yet credited.
    --             RETRYABLE. The state a crash leaves behind.
    --   CREDITED  wallet credited, ledger row written. TERMINAL.
    --   REJECTED  intentionally not creditable - unknown payer,
    --             wrong currency, a decision made deliberately.
    --             TERMINAL.
    --   FAILED    processing was attempted and errored.
    --             RETRYABLE.
    --
    -- The distinction that matters: REJECTED is a decision,
    -- FAILED is an accident. Collapsing them would make a
    -- transient database error indistinguishable from a refusal,
    -- and one of those should be retried forever while the other
    -- must never be retried at all.
    status VARCHAR(20) NOT NULL DEFAULT 'RECEIVED'
        CONSTRAINT payment_event_status_check
        CHECK (status IN (
            'RECEIVED', 'CREDITED', 'REJECTED', 'FAILED'
        )),

    -- ---- MONEY CANNOT BE CREDITED TO NOBODY ----
    --
    -- The database refuses to record a credit for an event with
    -- no payer. This is the orphan protection the missing foreign
    -- key would otherwise be asked for, expressed where it
    -- actually bites: not "does this user exist" - which no FK
    -- here answers either, since none of the money tables have
    -- one - but "did we claim to pay someone we could not name".
    CONSTRAINT payment_event_credited_needs_user
        CHECK (status <> 'CREDITED' OR user_id IS NOT NULL),

    -- A terminal state must say when it was reached. Without
    -- this, a CREDITED row with a NULL processed_at is
    -- indistinguishable from one that was never processed, and
    -- reconciliation has no timestamp to bound a query with.
    CONSTRAINT payment_event_terminal_is_stamped
        CHECK (
            status IN ('RECEIVED', 'FAILED')
            OR processed_at IS NOT NULL
        ),

    -- ---- CLOCKS ----
    --
    -- TIMESTAMPTZ throughout, written explicitly by the
    -- application. 002_money_tables.sql:75-79 records that the
    -- live database has no triggers and every updated_at is set
    -- by the caller; no trigger is introduced here.
    --
    -- received_at is separate from created_at on purpose. They
    -- are equal for an event written as it arrives, and they stop
    -- being equal the moment anything is ever backfilled or
    -- replayed from a provider's history. received_at is the
    -- clock the recovery sweep ages events against, because it
    -- means "when did the outside world hand us this", which is
    -- the question staleness is really asking.
    received_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    processed_at TIMESTAMPTZ,

    -- ---- FAILURE INFORMATION ----
    --
    -- No existing table carries these, so they are justified
    -- rather than assumed:
    --
    -- attempt_count exists because retry without a count is
    -- indistinguishable from a loop. It is also what lets the
    -- sweep order by least-tried first, so one permanently
    -- broken event cannot starve every other one.
    --
    -- last_attempt_at exists because updated_at moves for any
    -- reason, and "when did we last TRY" is a different question
    -- from "when did this row last change".
    --
    -- failure_reason is TEXT and nullable, matching
    -- wallet_transactions.description. It holds an error message
    -- and must never hold a provider secret or a raw payload.
    attempt_count INTEGER NOT NULL DEFAULT 0
        CONSTRAINT payment_event_attempts_check
        CHECK (attempt_count >= 0),

    last_attempt_at TIMESTAMPTZ,

    failure_reason TEXT

);


-- ------------------------------------------------------------
-- One external payment, one event row
-- ------------------------------------------------------------
--
-- The same guarantee 007 gave the ledger, given to the event
-- record - and given here FIRST, because this row is written
-- before any balance work starts. A redelivered webhook that
-- reaches this insert raises 23505 and the handler learns the
-- event is already known without having touched a wallet.
--
-- Not partial, unlike 007: both columns are NOT NULL, so there
-- is no NULL-distinctness hole to exclude.
--
-- The pair, not external_id alone: providers mint ids in their
-- own namespaces and two rails may legitimately both issue
-- 'tx_1001'.
--
-- ---- WHY AN INDEX RATHER THAN A UNIQUE TABLE CONSTRAINT ----
-- ScratchDatabaseTest inventories indexes matching 'idx_%' as an
-- exact list. A UNIQUE constraint would be auto-named
-- payment_events_provider_external_id_key, fall outside that
-- pattern, and therefore escape the inventory that exists to
-- catch schema drift. Naming it makes it visible to the test.
CREATE UNIQUE INDEX IF NOT EXISTS
    idx_payment_events_external_identity
    ON payment_events (provider, external_id);


-- ------------------------------------------------------------
-- The recovery sweep's index
-- ------------------------------------------------------------
--
-- Partial, matching the sweep predicate exactly, following the
-- precedent of idx_matches_playing_activity in 006. CREDITED and
-- REJECTED are terminal and are never selected, so indexing them
-- would be paying to index the rows that grow without bound while
-- never being read.
CREATE INDEX IF NOT EXISTS idx_payment_events_recovery
    ON payment_events (attempt_count, received_at)
    WHERE status IN ('RECEIVED', 'FAILED');


COMMENT ON TABLE payment_events IS
    'Durable record that an external payment event was received, '
    'independent of the wallet ledger. Written before any balance '
    'work so a crash mid-credit leaves something recoverable.';

COMMENT ON COLUMN payment_events.amount IS
    'Integer minor units, same convention as wallets. The '
    'PROVIDER''S CLAIM, not a verified fact - a valid signature '
    'proves the number was sent, not that it is correct.';

COMMENT ON COLUMN payment_events.status IS
    'RECEIVED and FAILED are retryable. CREDITED and REJECTED are '
    'terminal. REJECTED is a deliberate refusal; FAILED is an '
    'accident that may succeed later.';
