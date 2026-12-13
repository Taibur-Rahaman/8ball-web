-- 057: time-window deposit reward skins (co-founder decision
-- #13, 2026-12-13; built 2026-12-14).
--
-- Deposit inside a configured UTC window -> temporary skin
-- (server/config/rewards.js DEPOSIT_WINDOW_REWARD, granted by
-- DepositWindowRewardService from the deposit credit path).
-- The reward ships DISABLED with no window configured, and
-- deposits themselves stay OFF (empty allowlist) — this
-- migration grants nothing and enables nothing.
--
-- Why a migration at all (existing tables do not suffice):
--   1. temporary_skins.source CHECK (052) has no honest value
--      for this grant. Reusing e.g. 'MISSION' would mislabel
--      the audit trail, so the CHECK gains 'DEPOSIT_WINDOW'.
--   2. Idempotency needs a durable claim row. temporary_skins
--      is UNIQUE (user_id, skin_id) with extend-on-regrant,
--      so a replayed credit would silently extend the expiry
--      — a double grant. deposit_window_skin_grants is the
--      claim: UNIQUE (user_id, window_key) = one grant per
--      user per configured window (splitting a deposit cannot
--      farm it), and UNIQUE (payment_event_id) = one grant
--      per credited deposit event, however often it replays.
--
-- window_key is the normalised "startISO/endISO" pair of the
-- configured window, so a later, different window is a
-- different promotion. amount_units records the qualifying
-- deposit; expires_at mirrors the temporary_skins grant.
--
-- Idempotent: IF NOT EXISTS throughout; the CHECK swap drops
-- and re-adds the same-named constraint with the wider list,
-- which is a no-op in effect on re-run.

CREATE TABLE IF NOT EXISTS deposit_window_skin_grants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        CONSTRAINT deposit_window_skin_grants_user_fk
        REFERENCES users (id),

    window_key TEXT NOT NULL
        CONSTRAINT deposit_window_skin_grants_window_check
        CHECK (char_length(window_key) BETWEEN 1 AND 64),

    payment_event_id UUID NOT NULL
        CONSTRAINT deposit_window_skin_grants_event_fk
        REFERENCES payment_events (id),

    deposit_intent_id UUID
        CONSTRAINT deposit_window_skin_grants_intent_fk
        REFERENCES deposit_intents (id),

    skin_id TEXT NOT NULL
        CONSTRAINT deposit_window_skin_grants_skin_check
        CHECK (skin_id ~ '^[a-z0-9-]{1,24}$'),

    amount_units BIGINT NOT NULL
        CONSTRAINT deposit_window_skin_grants_amount_check
        CHECK (amount_units > 0),

    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT deposit_window_skin_grants_once_per_window
        UNIQUE (user_id, window_key),

    CONSTRAINT deposit_window_skin_grants_once_per_event
        UNIQUE (payment_event_id)
);

CREATE INDEX IF NOT EXISTS idx_deposit_window_skin_grants_user
    ON deposit_window_skin_grants (user_id, created_at DESC);

ALTER TABLE temporary_skins
    DROP CONSTRAINT IF EXISTS temporary_skins_source_check;

ALTER TABLE temporary_skins
    ADD CONSTRAINT temporary_skins_source_check
    CHECK (source IN (
        'DAILY_REWARD', 'MATCH_WIN', 'WIN_STREAK', 'TOURNAMENT',
        'SEASON', 'MISSION', 'BEST_SHOT', 'SKIN_RENTAL',
        'MYSTERY_BOX', 'DEPOSIT_WINDOW'
    ));

COMMENT ON TABLE deposit_window_skin_grants IS
    'Claim rows for time-window deposit reward skins (decision #13): one per user per window, one per credited payment event. Reward ships disabled; deposits stay off.';
