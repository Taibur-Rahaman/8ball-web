-- ============================================================
-- 016 - RECONCILIATION DISCREPANCIES
-- ============================================================
--
-- CP189. Durable storage for what LedgerReconciliation finds.
--
-- CP186 built the discrepancy MODEL - codes, severity, the
-- OPEN/ACKNOWLEDGED/RESOLVED lifecycle, a deterministic identity
-- - and deliberately added no migration, recording that
-- "persistent event storage requires a separate reviewed
-- migration checkpoint". CP187 built the operator review
-- semantics and could not persist them. This is that checkpoint.
--
-- ---- IT IS NOT A SECOND LEDGER ----
--
-- A row here says "the reconciler expected X and observed Y for
-- this subject". It is the REPORT, not the money.
--
-- So there is no amount column, no currency, no balance, no
-- wallet reference and no numeric type: expected_value and
-- observed_value are the two strings the reconciler already
-- emits, stored as text, and nothing downstream may sum them.
-- The subject columns identify what to investigate; the
-- investigation happens against wallets and wallet_transactions,
-- which remain the only record of money.
--
-- ---- AND IT HOLDS NO SECRET ----
--
-- No metadata column, deliberately. CP186's in-memory model
-- carries bounded metadata and refuses secrets, addresses and
-- balances inside it; the smallest durable schema omits the
-- column altogether, so there is structurally nowhere for a
-- private key, a token, a destination address or a provider
-- payload to be stored. The two notes are bounded free text and
-- are swept by the review service before they arrive.
--
-- ---- ZERO ROWS BY DEFAULT ----
--
-- This migration creates a table and inserts nothing. A
-- discrepancy exists only because a reconciliation run found one.

BEGIN;


-- ------------------------------------------------------------
-- 1. The discrepancy
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS reconciliation_discrepancies (

    id UUID NOT NULL DEFAULT gen_random_uuid()
        PRIMARY KEY,

    -- ---- THE DEDUPLICATION IDENTITY ----
    --
    -- CP186's discrepancyIdFor() verbatim:
    --
    --     discrepancy::wallet::<userId>::<TYPE>
    --     discrepancy::withdrawal::<withdrawalId>::<TYPE>
    --
    -- Deterministic, derived from the subject and the code, and
    -- therefore identical every time the same underlying problem
    -- is detected. It is NOT a random uuid and NOT derived from a
    -- timestamp: a sweep that runs every fifteen minutes must
    -- recognise the same mismatch it saw last time rather than
    -- opening a ninety-sixth row for it overnight.
    --
    -- The surrogate `id` above is what the HTTP surface and the
    -- foreign keys use; this is what DEDUPLICATION uses. They are
    -- different jobs and conflating them would mean either a
    -- guessable primary key or a non-deterministic identity.
    discrepancy_key TEXT NOT NULL
        CONSTRAINT reconciliation_discrepancies_key_not_blank
        CHECK (length(btrim(discrepancy_key)) > 0),

    -- The reconciler's own code. CHECK-constrained to the five
    -- LedgerReconciliation emits, so a direct INSERT cannot
    -- invent a category nobody triages.
    discrepancy_type VARCHAR(40) NOT NULL
        CONSTRAINT reconciliation_discrepancies_type_check
        CHECK (discrepancy_type IN (
            'AVAILABLE_MISMATCH',
            'LOCKED_MISMATCH',
            'LEDGER_CHAIN_BREAK',
            'MALFORMED_LEDGER_ROW',
            'ORPHAN_LEDGER_ROWS'
        )),

    severity VARCHAR(10) NOT NULL
        CONSTRAINT reconciliation_discrepancies_severity_check
        CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),

    -- CP186's lifecycle, and only CP186's lifecycle.
    status VARCHAR(20) NOT NULL DEFAULT 'OPEN'
        CONSTRAINT reconciliation_discrepancies_status_check
        CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),

    -- ---- THE SUBJECT, NOT THE MONEY ----
    --
    -- Whichever of the two the finding is about. Both nullable
    -- because ORPHAN_LEDGER_ROWS names a wallet that no longer
    -- exists, and a future code may name neither.
    --
    -- NO ON DELETE CASCADE, for the reason migration 015 gives:
    -- a reconciliation record is evidence, and account deletion
    -- is exactly when evidence is most likely to be wanted.
    -- Deleting a user with reconciliation history is refused.
    subject_user_id UUID
        CONSTRAINT reconciliation_discrepancies_user_fk
        REFERENCES users (id),

    subject_withdrawal_id UUID
        CONSTRAINT reconciliation_discrepancies_withdrawal_fk
        REFERENCES withdrawals (id),

    -- ---- THE MISMATCH, AS TEXT ----
    --
    -- The reconciler emits these as strings, having read BIGINT
    -- columns that node-postgres deliberately refuses to narrow.
    -- They are stored as text for the same reason: a NUMERIC
    -- column here would invite somebody to SUM() it, and a
    -- discrepancy report that can be summed is a ledger.
    expected_value VARCHAR(80),
    observed_value VARCHAR(80),

    -- Which detector produced it.
    source VARCHAR(60) NOT NULL,

    correlation_id VARCHAR(80),

    -- ---- WHEN, AND HOW OFTEN ----
    --
    -- opened_at is when this incident started. last_observed_at
    -- and observation_count are what a re-detection updates
    -- instead of opening a second row - so an operator can see
    -- "still happening, seen 47 times" without 47 rows.
    opened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_observed_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    observation_count INTEGER NOT NULL DEFAULT 1
        CONSTRAINT reconciliation_discrepancies_count_check
        CHECK (observation_count > 0),

    -- ---- THE REVIEW, AND WHO DID IT ----
    --
    -- Bounded to 500 to match NOTE_LIMITS.MAX_LENGTH in
    -- ReconciliationReviewService, which is what validates and
    -- sweeps them before they arrive.
    acknowledged_at TIMESTAMPTZ,
    acknowledged_by UUID
        CONSTRAINT reconciliation_discrepancies_ack_by_fk
        REFERENCES users (id),
    acknowledgement_note VARCHAR(500),

    resolved_at TIMESTAMPTZ,
    resolved_by UUID
        CONSTRAINT reconciliation_discrepancies_resolved_by_fk
        REFERENCES users (id),
    resolution_note VARCHAR(500),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- ---- THE LIFECYCLE IS STAMPED, BOTH DIRECTIONS ----
    --
    -- The same discipline migration 012 applied to withdrawal
    -- outcomes: a status without its stamp, or a stamp without
    -- its status, is a row that records a lie. Application logic
    -- owns the TRANSITIONS; these make a corrupted one
    -- impossible to store.

    CONSTRAINT reconciliation_discrepancies_open_is_unstamped
        CHECK (
            status <> 'OPEN'
            OR (acknowledged_at IS NULL AND resolved_at IS NULL)
        ),

    CONSTRAINT reconciliation_discrepancies_ack_is_stamped
        CHECK (
            status <> 'ACKNOWLEDGED'
            OR (acknowledged_at IS NOT NULL
                AND acknowledged_by IS NOT NULL
                AND resolved_at IS NULL)
        ),

    CONSTRAINT reconciliation_discrepancies_resolved_is_stamped
        CHECK (
            status <> 'RESOLVED'
            OR (resolved_at IS NOT NULL
                AND resolved_by IS NOT NULL)
        ),

    -- A note without the act it annotates is orphaned prose.
    CONSTRAINT reconciliation_discrepancies_notes_are_earned
        CHECK (
            (acknowledgement_note IS NULL
                OR acknowledged_at IS NOT NULL)
            AND (resolution_note IS NULL
                OR resolved_at IS NOT NULL)
        )

);


-- ------------------------------------------------------------
-- 2. One LIVE discrepancy per identity
-- ------------------------------------------------------------
--
-- ---- THIS IS THE FINAL DUPLICATE BARRIER ----
--
-- Not the application's SELECT-then-INSERT, which is a race: two
-- reconciliation sweeps running in two processes both read
-- "absent" and both insert. This index is what makes the second
-- one fail, and the store treats that failure as "already open"
-- rather than an error.
--
-- ---- PARTIAL ON status <> 'RESOLVED', AND THAT IS THE RECUR
-- ---- SEMANTIC ----
--
-- CP186 recorded it: "A resolved discrepancy is not reopened - a
-- new detection produces a new record with its own detectedAt,
-- because 'when did we see this' is the question an incident
-- review asks and an edited record cannot answer it."
--
-- So the four cases are decided here, in SQL:
--
--   observed again while OPEN          index refuses the insert;
--                                      last_observed_at and
--                                      observation_count are
--                                      bumped instead
--   observed again while ACKNOWLEDGED  identical - a human has
--                                      seen it, and it is still
--                                      happening
--   observed again while RESOLVED      the index does not cover
--                                      RESOLVED rows, so a NEW
--                                      row opens with its own
--                                      opened_at. A recurrence
--                                      is a new incident.
--   disappears and later reappears     same as above if it was
--                                      resolved; if it was never
--                                      resolved it simply keeps
--                                      being observed.
--
-- Index rather than a UNIQUE constraint, matching 007, 008, 010,
-- 011, 012, 013 and 015: ScratchDatabaseTest inventories 'idx_%'
-- as an exact list, and an auto-named constraint would escape
-- that drift check.

CREATE UNIQUE INDEX IF NOT EXISTS
    idx_reconciliation_discrepancies_live
    ON reconciliation_discrepancies (discrepancy_key)
    WHERE status <> 'RESOLVED';


-- ------------------------------------------------------------
-- 3. The operator's queue
-- ------------------------------------------------------------
--
-- The listing endpoint filters on status and severity and orders
-- by (created_at DESC, id DESC). This is that query and no other
-- - 012 set the standard of adding an index only for a predicate
-- that actually runs.

CREATE INDEX IF NOT EXISTS
    idx_reconciliation_discrepancies_queue
    ON reconciliation_discrepancies
        (status, severity, created_at DESC, id DESC);


COMMENT ON TABLE reconciliation_discrepancies IS
    'What LedgerReconciliation found, durably, for an operator '
    'to review. A REPORT and not a ledger: no amount, no '
    'currency, no balance and no numeric column, so nothing here '
    'can be summed. discrepancy_key is CP186 deterministic '
    'identity and the partial unique index on it is the final '
    'barrier against duplicate live rows; a recurrence after '
    'RESOLVED opens a new incident deliberately. Holds no '
    'secret, no address and no provider payload - there is no '
    'metadata column to put one in. Reviewing a row moves no '
    'money.';


COMMIT;
