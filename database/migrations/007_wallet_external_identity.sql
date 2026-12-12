-- ============================================================
-- 007 - WALLET EXTERNAL PAYMENT IDENTITY
-- ============================================================
--
-- wallet_transactions is the append-only ledger. Every row it
-- holds today was written by THIS system: match entries, match
-- refunds, match wins, tournament entries, tournament prizes,
-- tournament refunds, and the devOnly credit/debit endpoints.
-- Each of those is internal, and each is already made
-- idempotent by something else - an escrow status guarded under
-- FOR UPDATE, a tournament row that refuses to finalise twice.
--
-- A payment provider is not like that. A provider retries. A
-- webhook that times out on our side is redelivered, sometimes
-- minutes later, sometimes hours later, sometimes many times.
-- The SAME deposit arrives more than once and each delivery
-- looks exactly like the first.
--
-- Nothing in this schema currently stops that from crediting a
-- wallet twice. reference_id is a nullable UUID with no unique
-- constraint and no index, and it already means something else
-- - a match id on match rows, a tournament id on tournament
-- rows. Overloading it into a payment idempotency key would
-- collide with those meanings the first time two players are
-- paid out of one tournament, because both prize rows carry the
-- same tournament id by design. See TournamentService.finalize.
--
-- So external payment identity gets its own two columns and its
-- own uniqueness rule, and reference_id keeps meaning what it
-- has always meant.
--
-- ---- WHAT THIS MIGRATION DOES NOT DO ----
-- It adds no provider integration, no deposit path, no
-- withdrawal path and no webhook endpoint. It is only the
-- constraint that has to exist BEFORE any of those, because the
-- alternative ordering - rail first, uniqueness second - leaves
-- a window in which a redelivered webhook mints money.
--
-- Balances are not read, written or referenced anywhere below.
-- No historical row is rewritten. Escrow and tournament payout
-- semantics are untouched.


-- ------------------------------------------------------------
-- 1. The columns
-- ------------------------------------------------------------
--
-- Both NULLABLE and both without a default, because every row
-- that exists now - and every internal row written from now on -
-- legitimately has no external identity. An internal transfer
-- did not come from anywhere outside; NULL is the truthful value
-- for it, not an empty string.
--
-- provider is VARCHAR(30) to match `type` on this same table.
-- It names the rail ('COINBASE', 'STRIPE', 'TRON'), never an
-- account or an address.
--
-- external_id is VARCHAR(255): providers hand back opaque
-- strings, and the longest realistic one is a chain transaction
-- hash at 66 characters. Bounding it keeps the index key
-- bounded too, which an unconstrained TEXT column would not.

ALTER TABLE wallet_transactions
    ADD COLUMN IF NOT EXISTS provider VARCHAR(30);

ALTER TABLE wallet_transactions
    ADD COLUMN IF NOT EXISTS external_id VARCHAR(255);


-- ------------------------------------------------------------
-- 2. An external id is meaningless without its provider
-- ------------------------------------------------------------
--
-- ---- WHY THIS CHECK IS NOT OPTIONAL ----
-- The unique index below is on the PAIR (provider, external_id).
-- In PostgreSQL two NULLs are never equal, so if provider were
-- allowed to be NULL while external_id was set, two rows both
-- carrying (NULL, 'abc123') would BOTH be accepted - the index
-- would consider them distinct and the idempotency guarantee
-- would silently not apply.
--
-- That is the exact failure this migration exists to prevent, so
-- the pairing is enforced rather than assumed. The reverse case
-- - a provider named with no external id yet - stays legal,
-- because it describes a real thing and constrains nothing.
--
-- Cannot fire on existing data: both columns were created NULL
-- one statement ago, and NULL external_id satisfies the check.

ALTER TABLE wallet_transactions
    DROP CONSTRAINT IF EXISTS
        wallet_transactions_external_needs_provider;

ALTER TABLE wallet_transactions
    ADD CONSTRAINT wallet_transactions_external_needs_provider
    CHECK (
        external_id IS NULL
        OR provider IS NOT NULL
    );


-- ------------------------------------------------------------
-- 3. Refuse to proceed if the data already violates the rule
-- ------------------------------------------------------------
--
-- ---- WHY THIS CANNOT FIND ANYTHING TODAY ----
-- Both columns were added by this same migration, moments ago,
-- with no default. Every pre-existing row therefore has
-- external_id IS NULL, the partial index ignores those rows
-- entirely, and a duplicate is arithmetically impossible on a
-- database whose only history is internal transfers.
--
-- ---- SO WHY RUN IT AT ALL ----
-- Because migrate.js applies files that are already applied only
-- by SKIPPING them, and this file is written with IF NOT EXISTS
-- throughout so that a partially-applied or hand-patched
-- database can be brought forward. On such a database the
-- columns may already hold data, and then the question is real.
--
-- ---- WHY IT RAISES INSTEAD OF CLEANING UP ----
-- The rows in this table are financial records. A duplicate
-- external identity here would mean a wallet was credited twice
-- for one external payment - a discrepancy that has to be
-- reconciled against the provider by a human who can see both
-- sides. Deleting the second row would destroy the only
-- evidence, and would not return the money. Merging them would
-- invent a history that never happened.
--
-- So the migration stops, names the offending pairs, and changes
-- nothing. The operator resolves it deliberately or not at all.

DO $$
DECLARE
    duplicate_count INTEGER;
    duplicate_list  TEXT;
BEGIN

    SELECT
        COUNT(*),
        string_agg(
            format('(%s, %s) x%s', provider, external_id, n),
            '; '
        )
    INTO duplicate_count, duplicate_list
    FROM (
        SELECT provider, external_id, COUNT(*) AS n
        FROM wallet_transactions
        WHERE external_id IS NOT NULL
        GROUP BY provider, external_id
        HAVING COUNT(*) > 1
    ) AS duplicates;

    IF duplicate_count > 0 THEN

        RAISE EXCEPTION
            'wallet_transactions already holds % duplicated '
            'external payment identities: %. These are financial '
            'records and this migration will not delete, merge or '
            'rewrite them. Reconcile each pair against the '
            'provider before applying 007.',
            duplicate_count,
            duplicate_list
            USING ERRCODE = 'unique_violation';

    END IF;

END;
$$;


-- ------------------------------------------------------------
-- 4. The uniqueness rule itself
-- ------------------------------------------------------------
--
-- One external payment, one ledger row. Enforced by the database
-- rather than by application code, because the race this defends
-- against is two concurrent webhook deliveries of the same
-- event - and two application-level "have I seen this?" checks
-- can both read "no" before either writes.
--
-- ---- WHY PARTIAL ----
-- WHERE external_id IS NOT NULL excludes every internal row.
-- Without it, the many rows sharing (NULL, NULL) would be
-- exempt only because of NULL's distinctness rules, which is an
-- accident to rely on rather than a statement of intent. Partial
-- says the intent outright: this rule is about external
-- payments and nothing else.
--
-- ---- WHY THE PAIR AND NOT external_id ALONE ----
-- Providers mint ids in their own namespaces. Two unrelated
-- rails can legitimately both issue 'tx_1001', and rejecting the
-- second would refuse a real deposit. The pair is the identity;
-- either half alone is not.
--
-- ---- WHY AN INDEX AND NOT A TABLE CONSTRAINT ----
-- A UNIQUE table constraint cannot carry a WHERE clause. A
-- partial unique INDEX is the only form PostgreSQL offers, and
-- it enforces exactly the same thing.

CREATE UNIQUE INDEX IF NOT EXISTS
    idx_wallet_transactions_external_identity
    ON wallet_transactions (provider, external_id)
    WHERE external_id IS NOT NULL;


-- ------------------------------------------------------------
-- 5. What a future PaymentService gets from this
-- ------------------------------------------------------------
--
-- The important property is not the lookup - it is that the
-- ledger INSERT and the balance UPDATE already share one
-- transaction in WalletService.credit(). A redelivered webhook
-- that reaches the INSERT raises 23505, credit() rolls back, and
-- the balance update is undone with it. Idempotency therefore
-- comes from the constraint rather than from a check-then-act
-- sequence that a concurrent delivery could interleave with.
--
-- A pre-read stays useful for answering the provider quickly
-- with "already processed", but it is an optimisation. The
-- constraint is the guarantee.

COMMENT ON COLUMN wallet_transactions.provider IS
    'External payment rail that originated this row. NULL for '
    'every internal transfer. Names the rail only, never an '
    'account.';

COMMENT ON COLUMN wallet_transactions.external_id IS
    'Provider-side transaction id. NULL for internal transfers. '
    'Unique per provider - see '
    'idx_wallet_transactions_external_identity.';
