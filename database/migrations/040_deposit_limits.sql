-- 040: a player's own deposit limit.
--
-- Optional, set by the player for themselves, and enforced by the
-- server: DepositIntentService.createIntent refuses a deposit that
-- would take the player past it, inside the same wallet lock that
-- already serialises their deposit creations. Nothing here moves
-- money.
--
-- One row per player who has a limit. `period` and `amount` are the
-- limit in force. A change that would let the player deposit MORE -
-- a higher amount, a shorter period, or removing the limit - does
-- not apply at once: it waits in pending_* until pending_effective_at
-- (24 hours later, ResponsiblePlayService.RAISE_DELAY_MS), so a bad
-- session cannot raise the limit on the spot. A change that can
-- only let the player deposit less applies immediately and clears
-- any pending one.
--
-- Periods are calendar windows in UTC: DAY from 00:00, WEEK from
-- Monday 00:00, MONTH from the 1st 00:00.
CREATE TABLE IF NOT EXISTS deposit_limits (
    user_id UUID NOT NULL PRIMARY KEY
        CONSTRAINT deposit_limits_user_fk
        REFERENCES users (id),

    period VARCHAR(10) NOT NULL
        CONSTRAINT deposit_limits_period_check
        CHECK (period IN ('DAY', 'WEEK', 'MONTH')),

    amount BIGINT NOT NULL
        CONSTRAINT deposit_limits_amount_check
        CHECK (amount > 0),

    pending_period VARCHAR(10)
        CONSTRAINT deposit_limits_pending_period_check
        CHECK (pending_period IN ('DAY', 'WEEK', 'MONTH')),

    pending_amount BIGINT
        CONSTRAINT deposit_limits_pending_amount_check
        CHECK (pending_amount > 0),

    pending_remove BOOLEAN NOT NULL DEFAULT false,

    pending_effective_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- Exactly three shapes: nothing pending; a removal pending; a
    -- new limit pending. A half-written pending change cannot exist.
    CONSTRAINT deposit_limits_pending_shape_check CHECK (
        (pending_effective_at IS NULL AND pending_remove = false
            AND pending_period IS NULL AND pending_amount IS NULL)
        OR (pending_effective_at IS NOT NULL AND pending_remove = true
            AND pending_period IS NULL AND pending_amount IS NULL)
        OR (pending_effective_at IS NOT NULL AND pending_remove = false
            AND pending_period IS NOT NULL AND pending_amount IS NOT NULL)
    )
);

COMMENT ON TABLE deposit_limits IS
    'A player''s own deposit limit. Lowering applies at once; raising or removing waits 24 hours in pending_*.';
