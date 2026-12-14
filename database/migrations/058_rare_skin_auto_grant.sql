-- 058: rare-skin auto-grant by lifetime shop spend (plan §12;
-- built 2026-12-14).
--
-- RARITY_TIERS / SPEND_SKIN_DAYS / rarityForSpend existed in
-- server/config/rewards.js since 2026-12-12 but nothing ever
-- granted the skin: a player crossing a spend threshold got
-- nothing. RareSkinService now grants each crossed tier's skin
-- once, as a TEMPORARY skin (SPEND_SKIN_DAYS = 7), from the two
-- shop purchase paths (CueSkinService.purchase,
-- BoardDesignService.purchase) behind a SAVEPOINT.
--
-- Why a migration at all (existing tables do not suffice):
--   1. temporary_skins.source CHECK has no honest value for
--      this grant, so it gains 'SPEND_RARITY' (same reasoning
--      as 057's 'DEPOSIT_WINDOW').
--   2. Idempotency needs a durable claim row. temporary_skins
--      is UNIQUE (user_id, skin_id) with extend-on-regrant, so
--      re-evaluating on every later purchase would silently
--      extend the expiry forever. rare_skin_grants is the
--      claim: UNIQUE (user_id, tier) = one grant per player
--      per rarity tier, ever (plan: "granted once, the first
--      time the player crosses its threshold").
--
-- spend_units records lifetime shop spend at grant time;
-- expires_at mirrors the temporary_skins grant. No wallet,
-- ledger or coin row is ever written by this grant.
--
-- Idempotent: IF NOT EXISTS throughout; the CHECK swap drops
-- and re-adds the same-named constraint with the wider list.

CREATE TABLE IF NOT EXISTS rare_skin_grants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        CONSTRAINT rare_skin_grants_user_fk
        REFERENCES users (id),

    tier TEXT NOT NULL
        CONSTRAINT rare_skin_grants_tier_check
        CHECK (tier IN ('rare', 'epic', 'legendary')),

    skin_id TEXT NOT NULL
        CONSTRAINT rare_skin_grants_skin_check
        CHECK (skin_id ~ '^[a-z0-9-]{1,24}$'),

    spend_units BIGINT NOT NULL
        CONSTRAINT rare_skin_grants_spend_check
        CHECK (spend_units > 0),

    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT rare_skin_grants_once_per_tier
        UNIQUE (user_id, tier)
);

CREATE INDEX IF NOT EXISTS idx_rare_skin_grants_user
    ON rare_skin_grants (user_id, created_at DESC);

ALTER TABLE temporary_skins
    DROP CONSTRAINT IF EXISTS temporary_skins_source_check;

ALTER TABLE temporary_skins
    ADD CONSTRAINT temporary_skins_source_check
    CHECK (source IN (
        'DAILY_REWARD', 'MATCH_WIN', 'WIN_STREAK', 'TOURNAMENT',
        'SEASON', 'MISSION', 'BEST_SHOT', 'SKIN_RENTAL',
        'MYSTERY_BOX', 'DEPOSIT_WINDOW', 'SPEND_RARITY'
    ));

COMMENT ON TABLE rare_skin_grants IS
    'Claim rows for rare-skin auto-grants by lifetime shop spend (plan §12): one per user per rarity tier, ever. Cosmetic only; never writes wallet/ledger rows.';
