-- 060: affiliate tracking (client changes 14 Dec §7; built
-- 2026-12-15, Wave 1 of the 7-day program).
--
-- Tracking-first, NO benefits and NO money movement: this
-- migration records WHO invited WHOM and what the invited
-- player then did (signup / first_match / deposit / wager /
-- rake_generated), because attribution history cannot be
-- backfilled later. Nothing here credits a wallet, a coin
-- balance or total_winnings, and no rate or benefit is defined
-- anywhere in this schema - if benefits ever launch they are
-- computed FROM affiliate_events, retroactively or not, by a
-- later decision.
--
-- Numbering: 059 is RESERVED for level tiers (cutoffs await
-- Sir), so this is 060 with 059 deliberately left as a second
-- gap beside 009. The level-tier migration fills 059 later;
-- nothing here depends on it.
--
--   affiliate_codes        one generated short code per user
--                          (never the UID), created lazily by
--                          AffiliateService.ensureAffiliateCode.
--   referrals              one row per REFERRED account, PK =
--                          the referred user: attribution is set
--                          once at account creation and is
--                          immutable (no UPDATE path exists in
--                          code; a second attribution attempt is
--                          a no-op). Self-referral is refused by
--                          CHECK as well as in the service.
--                          signup_ip_hash / signup_device_hash
--                          are SHA-256 hashes only - the raw IP
--                          and device id are never stored here.
--   affiliate_events       append-only activity ledger.
--                          UPDATE/DELETE are refused by trigger.
--                          signup and first_match are once-ever
--                          per referred player (partial unique
--                          index); deposit/wager/rake_generated
--                          are once per (kind, referred,
--                          reference) so a retried settlement or
--                          credit sweep cannot double-record.
--                          amount_units is NULL for signup /
--                          first_match and the smallest-unit
--                          amount otherwise (same units as the
--                          wallet). reference_id is the match id
--                          (wager/rake/first_match) or payment
--                          event id (deposit) - a correlation id,
--                          deliberately NOT a foreign key, so
--                          tracking can never block or be blocked
--                          by the money tables' lifecycles.
--   affiliate_cluster_flags same-IP / same-device / self-
--                          referral-attempt flags for admin
--                          review. A flag is a question, not a
--                          verdict: nothing is refused, paused
--                          or withheld because one exists.
--
-- Also: users_total_winnings_idx for the §1 leaderboard
-- "Top winners" sort (total_winnings DESC). It rides this
-- migration so the leaderboard item needs no migration of
-- its own.
--
-- Deposits/payouts are OFF, so deposit events simply do not
-- fire yet; the hook is wired and the schema is ready.
--
-- No rows are seeded: no migration in this chain INSERTs (a
-- pinned invariant). Codes are generated per user on first
-- use, so existing players need no backfill.
--
-- Idempotent: IF NOT EXISTS throughout; the trigger/function
-- pair is CREATE OR REPLACE + DROP TRIGGER IF EXISTS.

CREATE TABLE IF NOT EXISTS affiliate_codes (
    user_id UUID PRIMARY KEY
        CONSTRAINT affiliate_codes_user_fk
        REFERENCES users (id),

    code TEXT NOT NULL
        CONSTRAINT affiliate_codes_code_unique UNIQUE
        CONSTRAINT affiliate_codes_code_check
        CHECK (code ~ '^[A-Z0-9]{6,12}$'),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS referrals (
    referred_user_id UUID PRIMARY KEY
        CONSTRAINT referrals_referred_fk
        REFERENCES users (id),

    referrer_user_id UUID NOT NULL
        CONSTRAINT referrals_referrer_fk
        REFERENCES users (id),

    -- The code as presented at signup, kept even though it
    -- also resolves through affiliate_codes: if codes are
    -- ever rotated, history still says what was used.
    code TEXT NOT NULL
        CONSTRAINT referrals_code_check
        CHECK (code ~ '^[A-Z0-9]{6,12}$'),

    source TEXT NOT NULL
        CONSTRAINT referrals_source_check
        CHECK (source IN (
            'link', 'manual', 'google_oauth', 'facebook'
        )),

    -- SHA-256 hex of the signup IP / client device id.
    -- Hashes only; raw values never land in this table.
    signup_ip_hash TEXT
        CONSTRAINT referrals_ip_hash_check
        CHECK (signup_ip_hash IS NULL
            OR signup_ip_hash ~ '^[0-9a-f]{64}$'),

    signup_device_hash TEXT
        CONSTRAINT referrals_device_hash_check
        CHECK (signup_device_hash IS NULL
            OR signup_device_hash ~ '^[0-9a-f]{64}$'),

    attributed_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT referrals_no_self_referral
        CHECK (referrer_user_id <> referred_user_id)
);

CREATE INDEX IF NOT EXISTS idx_referrals_referrer
    ON referrals (referrer_user_id, attributed_at DESC);

CREATE INDEX IF NOT EXISTS idx_referrals_ip_hash
    ON referrals (signup_ip_hash)
    WHERE signup_ip_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_referrals_device_hash
    ON referrals (signup_device_hash)
    WHERE signup_device_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS affiliate_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    referrer_user_id UUID NOT NULL
        CONSTRAINT affiliate_events_referrer_fk
        REFERENCES users (id),

    referred_user_id UUID NOT NULL
        CONSTRAINT affiliate_events_referred_fk
        REFERENCES users (id),

    kind TEXT NOT NULL
        CONSTRAINT affiliate_events_kind_check
        CHECK (kind IN (
            'signup', 'first_match', 'deposit',
            'wager', 'rake_generated'
        )),

    amount_units BIGINT
        CONSTRAINT affiliate_events_amount_check
        CHECK (amount_units IS NULL OR amount_units >= 0),

    reference_id UUID,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT affiliate_events_no_self
        CHECK (referrer_user_id <> referred_user_id)
);

-- signup / first_match: once per referred player, ever.
CREATE UNIQUE INDEX IF NOT EXISTS affiliate_events_once_idx
    ON affiliate_events (referred_user_id, kind)
    WHERE kind IN ('signup', 'first_match');

-- deposit / wager / rake_generated: once per reference, so a
-- retried hook records nothing twice.
CREATE UNIQUE INDEX IF NOT EXISTS affiliate_events_reference_idx
    ON affiliate_events (kind, referred_user_id, reference_id)
    WHERE reference_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_affiliate_events_referrer
    ON affiliate_events (referrer_user_id, kind, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_affiliate_events_referred
    ON affiliate_events (referred_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS affiliate_cluster_flags (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    referred_user_id UUID NOT NULL
        CONSTRAINT affiliate_cluster_flags_referred_fk
        REFERENCES users (id),

    referrer_user_id UUID NOT NULL
        CONSTRAINT affiliate_cluster_flags_referrer_fk
        REFERENCES users (id),

    flag TEXT NOT NULL
        CONSTRAINT affiliate_cluster_flags_flag_check
        CHECK (flag IN (
            'same_ip', 'same_device', 'self_referral_attempt'
        )),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT affiliate_cluster_flags_once
        UNIQUE (referred_user_id, flag)
);

CREATE INDEX IF NOT EXISTS idx_affiliate_cluster_flags_referrer
    ON affiliate_cluster_flags (referrer_user_id, created_at DESC);

-- Append-only: affiliate_events is history. Corrections, if
-- ever needed, are new compensating rows by a later design -
-- never an edit of what was recorded.
CREATE OR REPLACE FUNCTION affiliate_events_append_only()
RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION
        'affiliate_events is append-only: % is refused', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS affiliate_events_no_update
    ON affiliate_events;
CREATE TRIGGER affiliate_events_no_update
    BEFORE UPDATE ON affiliate_events
    FOR EACH ROW EXECUTE FUNCTION affiliate_events_append_only();

DROP TRIGGER IF EXISTS affiliate_events_no_delete
    ON affiliate_events;
CREATE TRIGGER affiliate_events_no_delete
    BEFORE DELETE ON affiliate_events
    FOR EACH ROW EXECUTE FUNCTION affiliate_events_append_only();

-- §1 leaderboard "Top winners" sort.
CREATE INDEX IF NOT EXISTS users_total_winnings_idx
    ON users (total_winnings DESC);

COMMENT ON TABLE affiliate_codes IS
    'One generated affiliate code per user (never the UID). Tracking only; no benefit or money is defined by this table.';
COMMENT ON TABLE referrals IS
    'Immutable one-time attribution: referred account -> referrer, set at account creation. IP/device stored as SHA-256 hashes only.';
COMMENT ON TABLE affiliate_events IS
    'Append-only affiliate activity (signup/first_match/deposit/wager/rake_generated). Tracking only; never writes wallet/ledger rows.';
COMMENT ON TABLE affiliate_cluster_flags IS
    'Same-IP/device and self-referral-attempt flags for admin review. A flag refuses nothing by itself.';
