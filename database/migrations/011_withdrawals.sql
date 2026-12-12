-- ============================================================
-- 011 - WITHDRAWALS (RESERVATION FOUNDATION)
-- ============================================================
--
-- Phase 010 made money able to arrive. Nothing yet lets it
-- leave, and a platform that accepts deposits with no exit is
-- not a half-finished feature - it is a liability.
--
-- This is the first half of the exit: a durable record that a
-- user has asked to withdraw, and the reservation that stops the
-- same balance being spent twice while that request is open.
--
-- ---- WHAT THIS TABLE IS NOT ----
-- It is not a payment instruction. No money leaves the platform
-- in Phase 011, and nothing here describes where money would go.
--
-- ---- WHY THERE IS NO DESTINATION COLUMN ----
-- A destination's FORMAT is provider-specific - a chain address,
-- an IBAN, an exchange account id - and no provider has been
-- chosen. A column added now would be validated against nothing,
-- ownership-checked against nothing, and re-modelled the moment a
-- rail is picked. Worse, an unvalidated string sitting in a
-- money table invites being trusted later by someone who assumes
-- it was checked when it was written.
--
-- Destination belongs with the provider, as pre-registered and
-- separately owned data. It is deliberately absent here.
--
-- ---- WHY THE RESERVATION IS NOT A LEDGER ROW ----
-- wallet_transactions records money that MOVED. A reservation
-- moves nothing: it shifts available_balance into locked_balance
-- on the same wallet, and the sum is unchanged. Writing a ledger
-- row for it would claim a transfer that did not happen. This
-- table is the audit record for the reservation; the ledger stays
-- the record of movement.
--
-- ---- HOW DOUBLE-SPEND IS PREVENTED ----
-- Not by this schema alone. The reserve transaction takes
-- SELECT ... FOR UPDATE on the wallet row - the idiom
-- MatchmakingService.js:44-45 documents as "serialises this
-- USER" - counts and checks inside that lock, and moves
-- available -> locked. available_balance_check (>= 0) from
-- migration 002 is the database-level backstop if that logic is
-- ever wrong.


CREATE TABLE IF NOT EXISTS withdrawals (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    -- ---- THE OWNER, WITH A FOREIGN KEY ----
    --
    -- 002_money_tables.sql:64-70 records that the money tables
    -- deliberately carry no foreign key on user_id. This table
    -- diverges, for the same reason deposit_intents did in 010:
    -- its entire purpose is to prove that reserved funds belong
    -- to a real user, and a column that can point at nobody
    -- defeats the one thing it exists for.
    --
    -- No ON DELETE CASCADE. refresh_tokens cascades because a
    -- deleted user's sessions are worthless; a deleted user's
    -- withdrawal record is evidence about money and must not
    -- vanish silently. Deletion is refused instead, which is the
    -- safe direction to fail in.
    user_id UUID NOT NULL
        CONSTRAINT withdrawals_user_fk
        REFERENCES users (id),

    -- Integer minor units, never a float, matching
    -- wallets.available_balance and wallet_transactions.amount.
    -- 1 USDT is 1,000,000.
    --
    -- > 0 rather than >= 0: a zero withdrawal is not a
    -- withdrawal, and admitting one would mean every later layer
    -- had to special-case an amount that can never move money.
    amount BIGINT NOT NULL
        CONSTRAINT withdrawals_amount_check
        CHECK (amount > 0),

    -- Matches wallets and payment_events exactly. A withdrawal in
    -- any other currency cannot be paid from a USDT balance, so
    -- it is refused at the door rather than stored and puzzled
    -- over later.
    currency VARCHAR(10) NOT NULL DEFAULT 'USDT'
        CONSTRAINT withdrawals_currency_check
        CHECK (currency = 'USDT'),

    -- ---- STATE: TWO VALUES, NOT EIGHT ----
    --
    --   RESERVED   funds moved available -> locked, request open
    --   CANCELLED  funds returned locked -> available. TERMINAL
    --
    -- REQUESTED is deliberately ABSENT. It exists only as the
    -- moment inside the reserve transaction before the row is
    -- written, and a row can never be observed in it - so
    -- admitting it to the CHECK would allow a state the system
    -- cannot produce and no test could exercise.
    --
    -- SENDING, SENT, SETTLED, FAILED and UNKNOWN are likewise
    -- absent. They describe a provider call that cannot happen in
    -- this phase. PaymentEventRecovery spent Phase 008 refusing
    -- to write CREDITED until a processor existed, for exactly
    -- this reason: a state nothing can enter is not a safeguard,
    -- it is an untested branch waiting to be trusted.
    --
    -- The next phase widens this CHECK deliberately, in the stage
    -- that makes each new state reachable.
    status VARCHAR(20) NOT NULL DEFAULT 'RESERVED'
        CONSTRAINT withdrawals_status_check
        CHECK (status IN ('RESERVED', 'CANCELLED')),

    -- ---- IDEMPOTENCY: REQUIRED, NOT OPTIONAL ----
    --
    -- A user pressing "withdraw" twice is ambiguous in a way a
    -- redelivered webhook is not: it might be one request retried
    -- or two genuine withdrawals. Only the caller knows, so the
    -- caller must say, and the key is NOT NULL.
    --
    -- Because it is NOT NULL the unique index below is a PLAIN
    -- one. 007 needed a partial index because external_id was
    -- nullable and NULLs are never equal to each other; that
    -- hazard does not exist here, and copying the partial form
    -- would be imitating a shape rather than reproducing a
    -- reason.
    idempotency_key TEXT NOT NULL,

    -- Nullable. Holds a stable code when a reservation is
    -- cancelled for a recorded reason, and must never hold a
    -- provider secret, a destination or a raw payload.
    failure_reason TEXT,

    -- ---- CLOCKS ----
    --
    -- TIMESTAMPTZ throughout, written by the application.
    -- 002_money_tables.sql:75-79 records that the live database
    -- has no triggers and every updated_at is set by the caller.
    -- The only trigger in this repository is 005's escrow
    -- invariant, which exists because a CHECK cannot reference
    -- another table. No such need arises here, so no trigger is
    -- introduced.
    --
    -- reserved_at is separate from created_at because they answer
    -- different questions: when the row appeared, and when the
    -- funds were locked. They are equal today and would stop
    -- being equal the moment a request could ever be recorded
    -- before its funds were reserved.
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    reserved_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    released_at TIMESTAMPTZ,

    -- ---- THE STAMP PAIR, BOTH DIRECTIONS ----
    --
    -- The first half mirrors deposit_intents_consumed_is_stamped
    -- and payment_event_terminal_is_stamped: a terminal state
    -- must say when it was reached, or reconciliation has no
    -- timestamp to bound a query with.
    --
    -- The second half matters more. Without it a row could carry
    -- released_at while still claiming to be RESERVED - funds
    -- that look locked and look returned at the same time. Only
    -- one of those can be true, and the database refuses to
    -- record both.
    CONSTRAINT withdrawals_cancelled_is_stamped
        CHECK (
            status <> 'CANCELLED'
            OR released_at IS NOT NULL
        ),

    CONSTRAINT withdrawals_reserved_is_unstamped
        CHECK (
            status = 'CANCELLED'
            OR released_at IS NULL
        )

);


-- ------------------------------------------------------------
-- One key, one withdrawal, per user
-- ------------------------------------------------------------
--
-- The INSERT is the idempotency check. There is deliberately no
-- preceding SELECT: two concurrent requests would both read
-- "unseen" before either wrote, and the second would reserve the
-- balance a second time. A duplicate raises 23505 here, which
-- unwinds the reserve transaction and with it the lock it had
-- just taken.
--
-- Scoped per user, not global. Two different people may
-- coincidentally choose the same key, and refusing the second
-- would leak that the first exists.
--
-- ---- WHY AN INDEX RATHER THAN A UNIQUE CONSTRAINT ----
-- Same reason as 007, 008 and 010: ScratchDatabaseTest
-- inventories indexes matching 'idx_%' as an exact list. A
-- UNIQUE constraint would be auto-named
-- withdrawals_user_id_idempotency_key_key, fall outside that
-- pattern, and escape the drift check that exists to catch it.
CREATE UNIQUE INDEX IF NOT EXISTS idx_withdrawals_idempotency
    ON withdrawals (user_id, idempotency_key);


-- Every per-user question this table is asked - how many are
-- open, what has this user requested recently - filters on
-- user_id first.
CREATE INDEX IF NOT EXISTS idx_withdrawals_user
    ON withdrawals (user_id, created_at);


-- The sweep's index. Partial, matching its predicate exactly,
-- following idx_matches_playing_activity in 006,
-- idx_payment_events_recovery in 008 and
-- idx_deposit_intents_active_expiry in 010: CANCELLED is
-- terminal and never swept, so indexing it would pay to index
-- the rows that grow without bound while never being read.
CREATE INDEX IF NOT EXISTS idx_withdrawals_reserved
    ON withdrawals (reserved_at)
    WHERE status = 'RESERVED';


COMMENT ON TABLE withdrawals IS
    'A user request to withdraw, and the reservation that holds '
    'the funds while it is open. Phase 011 sends no money: this '
    'records intent and locks balance, nothing more.';

COMMENT ON COLUMN withdrawals.idempotency_key IS
    'Caller-supplied and required. Unique per user - the INSERT '
    'is the idempotency check, never a SELECT before it.';

COMMENT ON COLUMN withdrawals.status IS
    'RESERVED holds funds in locked_balance. CANCELLED returns '
    'them and is terminal. Send-related states are deliberately '
    'absent until a provider exists.';
