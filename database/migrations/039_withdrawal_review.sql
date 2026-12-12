-- 039: who reviewed a withdrawal, and what they said.
--
-- Operator resolution of a withdrawal (REVIEW_REQUIRED -> PAID or
-- FAILED, WithdrawalStateMachine) is driven by
-- server/payments/WithdrawalReviewService.js. The state machine
-- already demands an operatorId as evidence; this records it.

ALTER TABLE withdrawals
    ADD COLUMN IF NOT EXISTS reviewed_by UUID
        CONSTRAINT withdrawals_reviewed_by_fk
        REFERENCES users (id);

ALTER TABLE withdrawals
    ADD COLUMN IF NOT EXISTS review_note TEXT;

ALTER TABLE withdrawals
    ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
