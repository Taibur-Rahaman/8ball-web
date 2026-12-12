-- ============================================================
-- 010 - DEPOSIT INTENTS
-- ============================================================
--
-- The missing beneficiary link.
--
-- 008 made an external payment event durable. 009 made it
-- authentic. Neither could say WHOSE it was, because nothing in
-- this schema associated an external payment with a user, and the
-- only field that could have been abused for it - a userId inside
-- the webhook payload - is forbidden: anyone holding the signing
-- secret could otherwise nominate any payee.
--
-- A deposit intent is the internal relationship that has to exist
-- BEFORE the money moves:
--
--     authenticated user  -> POST /api/payments/intents
--                         -> server mints a random reference
--                         -> reference bound to req.userId
--                         -> user quotes it to the payment rail
--                         -> webhook arrives carrying it
--                         -> server resolves reference -> user
--
-- The webhook never chooses a beneficiary. It quotes a token the
-- server issued to one authenticated user, and the server decides
-- what that token means.
--
-- ---- WHAT THIS MIGRATION DOES NOT DO ----
-- It credits nothing. No provider is named, no wallet is touched
-- and no money moves. It is the shape of the relationship and the
-- constraints that make it trustworthy.


CREATE TABLE IF NOT EXISTS deposit_intents (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    -- ---- THE BENEFICIARY, AND A DELIBERATE FK DIVERGENCE ----
    --
    -- 002_money_tables.sql:64-70 records that the money tables
    -- carry NO foreign key on user_id - not match_players, not
    -- wallets, not wallet_transactions, not escrows. That
    -- convention is not followed here, and the divergence is
    -- deliberate rather than an oversight.
    --
    -- Two reasons. First, the auth-domain precedent already
    -- differs: refresh_tokens carries REFERENCES users (id), so
    -- "no FK" is a money-table convention, not a repository-wide
    -- one, and this table is a correlation record rather than a
    -- balance holder. Second and decisively, this table's ENTIRE
    -- PURPOSE is to prove a payment belongs to a real user. A
    -- beneficiary column that can point at nobody would defeat
    -- the one thing it exists to guarantee.
    --
    -- No ON DELETE CASCADE. refresh_tokens cascades because a
    -- deleted user's sessions are worthless; a deleted user's
    -- deposit record is evidence about money and must not vanish
    -- silently. Deletion is refused instead, which is the safe
    -- direction to fail in.
    user_id UUID NOT NULL
        CONSTRAINT deposit_intents_user_fk
        REFERENCES users (id),

    -- ---- ONLY THE HASH IS STORED ----
    --
    -- The plaintext reference is returned once, in the creation
    -- response, and never again. This column holds sha256 of it,
    -- following refresh_tokens.token_hash exactly.
    --
    -- Webhook resolution hashes the reference it was given and
    -- looks the hash up, so the database never needs - and never
    -- has - the plaintext. A read of this table yields nothing an
    -- attacker can quote to a payment rail.
    --
    -- TEXT rather than a bounded varchar, matching
    -- refresh_tokens.token_hash: the width is a property of the
    -- digest, and pinning it here would have to be revisited to
    -- change algorithm.
    reference_hash TEXT NOT NULL,

    -- ---- STATE ----
    --
    --   ACTIVE     issued, unspent, may still be consumed
    --   CONSUMED   a payment event credited against it. TERMINAL
    --   EXPIRED    passed expires_at without being consumed
    --   CANCELLED  withdrawn deliberately
    --
    -- CHECK-constrained, following tournaments_status_check and
    -- payment_event_status_check.
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
        CONSTRAINT deposit_intents_status_check
        CHECK (status IN (
            'ACTIVE', 'CONSUMED', 'EXPIRED', 'CANCELLED'
        )),

    -- Matches wallets and payment_events exactly. A deposit in
    -- any other currency cannot become balance here.
    currency VARCHAR(10) NOT NULL DEFAULT 'USDT'
        CONSTRAINT deposit_intents_currency_check
        CHECK (currency = 'USDT'),

    -- ---- EXACT AMOUNT, INTEGER MINOR UNITS ----
    --
    -- BIGINT, never a float, 1 USDT = 1,000,000 - the same
    -- convention as wallets.available_balance.
    --
    -- NOT NULL because the approved binding is exact: an incoming
    -- payment must equal this figure or it is refused. A nullable
    -- amount would silently permit an unbound intent, which is a
    -- different product than the one that was approved.
    amount BIGINT NOT NULL
        CONSTRAINT deposit_intents_amount_check
        CHECK (amount > 0),

    -- ---- EXPIRY IS AUTHORITATIVE, AND APPLICATION-CHECKED ----
    --
    -- A CHECK cannot express "expired relative to now" for a row
    -- written in the past, so this column is evaluated inside the
    -- credit transaction while the row is locked - the same way
    -- AuthService.js:473 evaluates refresh_tokens.expires_at and
    -- TournamentService.js:234 evaluates registration_closes_at.
    --
    -- A sweep may later mark stale ACTIVE rows EXPIRED for
    -- hygiene, but the sweep is NOT the authority: an intent that
    -- is past expires_at is dead whether or not anything has got
    -- round to relabelling it.
    expires_at TIMESTAMPTZ NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    consumed_at TIMESTAMPTZ,

    -- ---- CONSUMPTION IS STAMPED, BOTH WAYS ----
    --
    -- The first half mirrors payment_event_terminal_is_stamped: a
    -- terminal state must say when it was reached, or
    -- reconciliation has no timestamp to bound a query with.
    --
    -- The second half is the one that matters more. Without it a
    -- row could carry consumed_at while still claiming to be
    -- ACTIVE - an intent that looks spendable and looks spent at
    -- the same time. Only one of those can be true, and the
    -- database refuses to record both.
    CONSTRAINT deposit_intents_consumed_is_stamped
        CHECK (status <> 'CONSUMED' OR consumed_at IS NOT NULL),

    CONSTRAINT deposit_intents_unconsumed_is_unstamped
        CHECK (status = 'CONSUMED' OR consumed_at IS NULL)

);


-- ------------------------------------------------------------
-- One reference, one intent
-- ------------------------------------------------------------
--
-- 256 bits of randomness makes a collision unreachable, but
-- "unreachable" is an argument and this is a constraint. If two
-- rows ever carried one hash, resolution would be ambiguous and
-- a deposit could be credited to the wrong user.
--
-- ---- WHY AN INDEX RATHER THAN A UNIQUE CONSTRAINT ----
-- Same reason as 008: ScratchDatabaseTest inventories indexes
-- matching 'idx_%' as an exact list. A UNIQUE constraint would be
-- auto-named deposit_intents_reference_hash_key, fall outside
-- that pattern, and escape the drift check that exists to catch
-- exactly this.
CREATE UNIQUE INDEX IF NOT EXISTS idx_deposit_intents_reference
    ON deposit_intents (reference_hash);


-- Every per-user question this table is asked - how many are
-- active, how many were created recently - filters on user_id
-- first.
CREATE INDEX IF NOT EXISTS idx_deposit_intents_user
    ON deposit_intents (user_id, created_at);


-- The cleanup sweep's index. Partial, matching its predicate
-- exactly, following idx_matches_playing_activity in 006 and
-- idx_payment_events_recovery in 008: CONSUMED, EXPIRED and
-- CANCELLED are terminal and never swept, so indexing them would
-- pay to index the rows that grow without bound while never
-- being read.
CREATE INDEX IF NOT EXISTS idx_deposit_intents_active_expiry
    ON deposit_intents (expires_at)
    WHERE status = 'ACTIVE';


-- ------------------------------------------------------------
-- payment_events learns what was claimed, and what it meant
-- ------------------------------------------------------------
--
-- Two columns, because they are two different facts and
-- collapsing them would lose the more important one.
--
-- `reference` is what the PROVIDER CLAIMED. It is captured at
-- ingestion, before anything is resolved, and it is recorded even
-- when it is garbage, unknown or expired - especially then. An
-- auditor asking "why was this payment never credited" needs to
-- see the reference that failed to resolve, and a foreign key
-- cannot store a value that matches nothing.
--
-- `deposit_intent_id` is what the SERVER RESOLVED it to. NULL
-- until a credit transaction resolves it, and set only by that
-- transaction, from a row it has already locked - so it cannot
-- dangle even without a foreign key. No FK is added here, in
-- keeping with the money-schema convention in 002:64-70; the
-- divergence above was justified by beneficiary validity, and
-- that argument does not apply to a historical link written from
-- an already-locked row.
--
-- Both NULLABLE. Every payment_events row that exists today
-- predates this migration, and NULL is the truthful value for a
-- receipt taken before references existed.

ALTER TABLE payment_events
    ADD COLUMN IF NOT EXISTS reference TEXT;

ALTER TABLE payment_events
    ADD COLUMN IF NOT EXISTS deposit_intent_id UUID;


COMMENT ON TABLE deposit_intents IS
    'Binds a server-generated reference to exactly one user so an '
    'external payment can be attributed without trusting the '
    'webhook payload. Only the hash of the reference is stored.';

COMMENT ON COLUMN deposit_intents.reference_hash IS
    'sha256 of the plaintext reference. The plaintext is returned '
    'once at creation and never stored; resolution hashes the '
    'supplied reference and looks it up here.';

COMMENT ON COLUMN payment_events.reference IS
    'What the provider CLAIMED, recorded verbatim at ingestion '
    'even when unknown or invalid. Not a foreign key on purpose.';

COMMENT ON COLUMN payment_events.deposit_intent_id IS
    'What the server RESOLVED the reference to. NULL until a '
    'credit transaction resolves it, and set only by that '
    'transaction from an already-locked intent row.';
