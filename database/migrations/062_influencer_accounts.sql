-- 062: influencer ("Partner") accounts, disabled-first
-- (client changes 14 Dec §8; built 2026-12-15, Wave 3 of
-- the 7-day program).
--
-- TRUST SAFEGUARDS ARE THE DESIGN, NOT DECORATION (plan §8):
--   * users.account_type ('player' | 'influencer'), set only
--     by a PLATFORM_ADMIN through InfluencerService, every
--     change audited in influencer_audit. Default 'player':
--     this migration marks NOBODY.
--   * Promo money is a SEPARATE ledger (promo_wallets +
--     append-only promo_transactions, same shape as the
--     Coins ledger in 052). It never touches wallets /
--     wallet_transactions, has no withdraw/convert/transfer
--     route, and the withdrawal service refuses influencer
--     accounts outright. Real and promo money cannot mix,
--     and accounting can always prove it.
--   * influencer_settings holds the program config as
--     key/value JSONB. NO rows are seeded (chain invariant:
--     no migration INSERTs); InfluencerService resolves a
--     missing row to the DISABLED defaults - program off
--     (kill-switch), win-target cap null, no promo shop
--     items, badge label "Partner". Nothing is live until
--     Sir answers cap/disclosure and an admin flips it on.
--   * influencer_profiles holds the per-account win-target
--     override band + boost suspension. The override is
--     only ever applied vs AI/bot fills (enforced in
--     InfluencerService.effectiveWinTarget + the routing
--     hook), never vs a real player.
--   * influencer_match_log: every influencer match is
--     logged (override used, opponent kind, result, promo
--     amounts) in the bot-audit pattern.
--   * influencer_audit + promo_transactions +
--     influencer_match_log are append-only: UPDATE, DELETE
--     and TRUNCATE are refused by trigger (the 018 pattern).
--
-- Numbering: 059 level tiers (parallel), 060 affiliate,
-- 061 badges/avatars, 062 here, 063 preferences (parallel).
--
-- Idempotent: IF NOT EXISTS throughout; re-running never
-- resets a value an admin has changed.

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS account_type TEXT NOT NULL
        DEFAULT 'player';

-- ADD COLUMN IF NOT EXISTS cannot carry the CHECK inline on
-- a re-run against a column that already exists, so the
-- constraint is added separately and dropped first.
ALTER TABLE users
    DROP CONSTRAINT IF EXISTS users_account_type_check;

ALTER TABLE users
    ADD CONSTRAINT users_account_type_check
    CHECK (account_type IN ('player', 'influencer'));

-- The marked set is tiny by design; a partial index keeps
-- the admin list + board exclusion cheap forever.
CREATE INDEX IF NOT EXISTS idx_users_influencer
    ON users (id)
    WHERE account_type = 'influencer';

-- Per-account partner state. A row exists once an account
-- has ever been marked; unmarking clears the override and
-- suspends boost (service-side) so a re-mark can never
-- resurrect an old boost silently. The row itself is kept
-- for the audit trail.
CREATE TABLE IF NOT EXISTS influencer_profiles (
    user_id UUID PRIMARY KEY
        CONSTRAINT influencer_profiles_user_fk
        REFERENCES users (id),

    -- Player win-target band {min, max} vs AI/bot fills
    -- only, e.g. {"min":0.55,"max":0.65}. NULL = no
    -- override (normal bands). Shape + cap are validated
    -- by InfluencerService on write and re-validated on
    -- read; the CHECK here pins only the object shape so a
    -- direct SQL write cannot store a bare number.
    win_target_override JSONB
        CONSTRAINT influencer_profiles_override_check
        CHECK (win_target_override IS NULL
            OR jsonb_typeof(win_target_override) = 'object'),

    -- Per-account kill-switch: true suspends boost for
    -- this account instantly, program config untouched.
    boost_suspended BOOLEAN NOT NULL DEFAULT false,

    marked_by UUID REFERENCES users (id) ON DELETE SET NULL,
    marked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Promo balance, in the same smallest units as the USDT
-- wallet (1 USDT = 1,000,000) so shop prices compare
-- directly. It is NOT USDT: it cannot leave, convert,
-- transfer, or stake against a real player.
CREATE TABLE IF NOT EXISTS promo_wallets (
    user_id UUID PRIMARY KEY
        CONSTRAINT promo_wallets_user_fk
        REFERENCES users (id),

    balance_units BIGINT NOT NULL DEFAULT 0
        CONSTRAINT promo_wallets_balance_check
        CHECK (balance_units >= 0),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS promo_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        CONSTRAINT promo_transactions_user_fk
        REFERENCES users (id),

    -- GRANT/REVOKE: admin top-up / clawback (reason
    -- required, actor recorded). MATCH_STAKE/MATCH_WIN:
    -- house-funded promo stake out / promo payout in, vs
    -- AI/bot fills only. SHOP_SPEND: config-gated shop
    -- items only. There is deliberately no WITHDRAW,
    -- CONVERT or TRANSFER type for a row to ever carry.
    type TEXT NOT NULL
        CONSTRAINT promo_transactions_type_check
        CHECK (type IN (
            'GRANT', 'REVOKE', 'MATCH_STAKE',
            'MATCH_WIN', 'SHOP_SPEND'
        )),

    -- Signed: credits positive, debits negative.
    amount_units BIGINT NOT NULL
        CONSTRAINT promo_transactions_amount_check
        CHECK (amount_units <> 0),

    balance_after BIGINT NOT NULL
        CONSTRAINT promo_transactions_balance_check
        CHECK (balance_after >= 0),

    source TEXT NOT NULL,
    reference_id TEXT,
    reason TEXT,
    actor_id UUID REFERENCES users (id) ON DELETE SET NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_promo_transactions_user
    ON promo_transactions (user_id, created_at DESC, id DESC);

-- Program config, key/value. Keys (InfluencerService owns
-- the vocabulary + defaults; CHECK pins the key set):
--   program_enabled   boolean, default false (kill-switch)
--   win_target_cap    number|null, default null (disabled)
--   promo_shop_items  string[], default [] (item keys
--                     like "cue:midnight", "board:neon-reef")
--   badge_label       string, default "Partner" (flagged:
--                     Sir/client to confirm wording)
CREATE TABLE IF NOT EXISTS influencer_settings (
    key TEXT PRIMARY KEY
        CONSTRAINT influencer_settings_key_check
        CHECK (key IN (
            'program_enabled', 'win_target_cap',
            'promo_shop_items', 'badge_label'
        )),
    value JSONB NOT NULL,
    updated_by UUID REFERENCES users (id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Append-only audit of every admin action + config change:
-- who / when / subject / old / new / reason.
CREATE TABLE IF NOT EXISTS influencer_audit (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    -- Subject account; NULL for program-config changes.
    user_id UUID REFERENCES users (id) ON DELETE SET NULL,
    actor_id UUID REFERENCES users (id) ON DELETE SET NULL,

    action TEXT NOT NULL
        CONSTRAINT influencer_audit_action_check
        CHECK (action IN (
            'MARK', 'UNMARK', 'SET_OVERRIDE',
            'CLEAR_OVERRIDE', 'SUSPEND_BOOST',
            'RESUME_BOOST', 'GRANT', 'REVOKE',
            'CONFIG'
        )),

    old_value JSONB,
    new_value JSONB,
    reason TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_influencer_audit_user
    ON influencer_audit (user_id, created_at DESC, id DESC);

-- Every influencer match, logged (plan §8): the override
-- that was in force, who/what the opponent was, the
-- result, and the promo amounts. opponent_kind REAL rows
-- must always carry a NULL override - the service refuses
-- to record a boosted real-player match, and this log is
-- how that is proven after the fact.
CREATE TABLE IF NOT EXISTS influencer_match_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        CONSTRAINT influencer_match_log_user_fk
        REFERENCES users (id),

    match_id TEXT NOT NULL,

    opponent_kind TEXT NOT NULL
        CONSTRAINT influencer_match_log_opponent_check
        CHECK (opponent_kind IN ('AI', 'BOT', 'REAL')),

    win_target_override JSONB
        CONSTRAINT influencer_match_log_override_check
        CHECK (win_target_override IS NULL
            OR jsonb_typeof(win_target_override) = 'object'),

    -- A boosted match vs a real player cannot be recorded
    -- because it must never happen; the CHECK makes the
    -- log itself refuse to describe one.
    CONSTRAINT influencer_match_log_no_boost_vs_real
        CHECK (opponent_kind <> 'REAL'
            OR win_target_override IS NULL),

    ai_level TEXT,

    result TEXT NOT NULL
        CONSTRAINT influencer_match_log_result_check
        CHECK (result IN ('WIN', 'LOSS', 'VOID')),

    promo_stake_units BIGINT NOT NULL DEFAULT 0
        CONSTRAINT influencer_match_log_stake_check
        CHECK (promo_stake_units >= 0),

    promo_payout_units BIGINT NOT NULL DEFAULT 0
        CONSTRAINT influencer_match_log_payout_check
        CHECK (promo_payout_units >= 0),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT influencer_match_log_once
        UNIQUE (user_id, match_id)
);

CREATE INDEX IF NOT EXISTS idx_influencer_match_log_user
    ON influencer_match_log (user_id, created_at DESC, id DESC);

-- Append-only enforcement (the 018 pattern): one function,
-- three triggers per table.
CREATE OR REPLACE FUNCTION influencer_append_only()
RETURNS TRIGGER AS $$
BEGIN

    RAISE EXCEPTION
        '% is append-only: % is refused',
        TG_TABLE_NAME, TG_OP
        USING ERRCODE = 'restrict_violation';

END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS promo_transactions_no_update
    ON promo_transactions;
CREATE TRIGGER promo_transactions_no_update
    BEFORE UPDATE ON promo_transactions
    FOR EACH ROW EXECUTE FUNCTION influencer_append_only();

DROP TRIGGER IF EXISTS promo_transactions_no_delete
    ON promo_transactions;
CREATE TRIGGER promo_transactions_no_delete
    BEFORE DELETE ON promo_transactions
    FOR EACH ROW EXECUTE FUNCTION influencer_append_only();

DROP TRIGGER IF EXISTS promo_transactions_no_truncate
    ON promo_transactions;
CREATE TRIGGER promo_transactions_no_truncate
    BEFORE TRUNCATE ON promo_transactions
    FOR EACH STATEMENT EXECUTE FUNCTION influencer_append_only();

DROP TRIGGER IF EXISTS influencer_audit_no_update
    ON influencer_audit;
CREATE TRIGGER influencer_audit_no_update
    BEFORE UPDATE ON influencer_audit
    FOR EACH ROW EXECUTE FUNCTION influencer_append_only();

DROP TRIGGER IF EXISTS influencer_audit_no_delete
    ON influencer_audit;
CREATE TRIGGER influencer_audit_no_delete
    BEFORE DELETE ON influencer_audit
    FOR EACH ROW EXECUTE FUNCTION influencer_append_only();

DROP TRIGGER IF EXISTS influencer_audit_no_truncate
    ON influencer_audit;
CREATE TRIGGER influencer_audit_no_truncate
    BEFORE TRUNCATE ON influencer_audit
    FOR EACH STATEMENT EXECUTE FUNCTION influencer_append_only();

DROP TRIGGER IF EXISTS influencer_match_log_no_update
    ON influencer_match_log;
CREATE TRIGGER influencer_match_log_no_update
    BEFORE UPDATE ON influencer_match_log
    FOR EACH ROW EXECUTE FUNCTION influencer_append_only();

DROP TRIGGER IF EXISTS influencer_match_log_no_delete
    ON influencer_match_log;
CREATE TRIGGER influencer_match_log_no_delete
    BEFORE DELETE ON influencer_match_log
    FOR EACH ROW EXECUTE FUNCTION influencer_append_only();

DROP TRIGGER IF EXISTS influencer_match_log_no_truncate
    ON influencer_match_log;
CREATE TRIGGER influencer_match_log_no_truncate
    BEFORE TRUNCATE ON influencer_match_log
    FOR EACH STATEMENT EXECUTE FUNCTION influencer_append_only();

COMMENT ON TABLE promo_wallets IS
    'Partner promo balance (smallest units). Shop-spendable only; never withdrawable, convertible, transferable, or stakeable vs real players. Separate from wallets by design.';
COMMENT ON TABLE promo_transactions IS
    'Append-only promo ledger. No WITHDRAW/CONVERT/TRANSFER type exists.';
COMMENT ON TABLE influencer_profiles IS
    'Per-account partner state: win-target override band (AI/bot fills only) + boost suspension.';
COMMENT ON TABLE influencer_settings IS
    'Partner program config. No seeded rows: missing = disabled defaults in InfluencerService.';
COMMENT ON TABLE influencer_audit IS
    'Append-only audit of partner admin actions and config changes.';
COMMENT ON TABLE influencer_match_log IS
    'Append-only log of every partner match: override, opponent kind, result, promo amounts.';
