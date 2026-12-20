-- 079: report a problem (Step 213, 2026-12-20).
--
-- The design's "Report a problem" screen had no backend: match
-- reports (fair play) and chat reports (055) exist, but a player
-- with a payment, account or bug problem had nowhere to send it.
-- This table is that storage, and nothing else:
--
--   problem_reports  one row per report a signed-in player
--                    files through POST /api/support/report-problem.
--                    category is one of the five the screen offers;
--                    message is the player's own words, 1..1000
--                    characters (trimmed by the service before
--                    insert, so the check sees the stored text);
--                    status starts RECEIVED and staff move it to
--                    REVIEWING / CLOSED - no player-facing write
--                    can set it.
--
-- match_id is a plain UUID with deliberately NO foreign key.
-- A report may name a match that has since been purged, a
-- practice game that never had a matches row, or no match at
-- all; an FK would turn "tell us what went wrong" into a
-- constraint error exactly when something already went wrong.
-- The service pattern-checks the shape (UUID or absent) and
-- stores it as a reference for staff, never as authority.
--
-- Nothing here touches a wallet, an escrow, a match or the
-- ledger, and filing a report moves no money and reverses
-- nothing. Public shapes carry no user id (see SupportService).
--
-- Idempotent: every statement is IF NOT EXISTS, so a re-run is
-- a no-op.

CREATE TABLE IF NOT EXISTS problem_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users (id)
        ON DELETE CASCADE,
    category TEXT NOT NULL
        CONSTRAINT problem_reports_category_check
        CHECK (category IN
            ('match', 'payment', 'account', 'bug', 'other')),
    message TEXT NOT NULL
        CONSTRAINT problem_reports_message_check
        CHECK (char_length(message) BETWEEN 1 AND 1000),
    match_id UUID,
    status TEXT NOT NULL DEFAULT 'RECEIVED'
        CONSTRAINT problem_reports_status_check
        CHECK (status IN ('RECEIVED', 'REVIEWING', 'CLOSED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Own-reports list + the per-user hourly rate-limit count both
-- read one user newest-first; one index serves both.
CREATE INDEX IF NOT EXISTS idx_problem_reports_user_recent
    ON problem_reports (user_id, created_at DESC, id DESC);
