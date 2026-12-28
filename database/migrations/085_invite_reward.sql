-- 085: invite-code reward + auto-friend (Step460O, cycle28
-- batch O, Sir 2026-12-29).
--
-- Attribution (060) was tracking-only: no reward, and the
-- inviter/invitee were not made friends. This migration is
-- the schema half of making both real, demo/money OFF:
--
--   friendships.source      + 'INVITE' (auto-friend on
--                           invite-code signup, both lists).
--   user_avatars.source     + 'INVITE' (avatar reward).
--   cue_skin_grants.source  + 'INVITE' (skin reward; an
--                           INVITE grant is owned/usable in
--                           CueSkinService, unlike a STREAK
--                           grant row for a for-sale cue -
--                           LeagueStreakTest D8 stands).
--   platform_settings(+audit) key + 'invite_reward_config':
--                           the admin-set reward (type
--                           BONUS/COINS/SKIN/AVATAR/FRAME,
--                           amount or item, recipient,
--                           season + start/end window).
--                           No row = disabled, exactly
--                           today's behaviour. Every admin
--                           write is audited (who/when/old/
--                           new) by InviteRewardService.
--   invite_reward_grants    one row per (referred account,
--                           recipient role): the idempotency
--                           claim AND the grant audit. A
--                           retried signup hook inserts
--                           nothing and grants nothing twice.
--                           BONUS is bonus_balance only
--                           (non-withdrawable, 081), COINS
--                           are Coins (never USDT), items
--                           are cosmetics. No cash column
--                           exists here by design.
--
-- Frame rewards reuse user_season_frames (073): the grant
-- row is what SeasonsView "YOUR FRAMES" lists and equip
-- checks, so no new frame table.
--
-- No INSERTs (chain invariant): the reward ships disabled
-- until an admin saves a config through the admin API.
-- Idempotent: IF NOT EXISTS / DROP CONSTRAINT IF EXISTS.

DO $$
BEGIN
    IF to_regclass('public.friendships') IS NOT NULL THEN
        ALTER TABLE friendships
            DROP CONSTRAINT IF EXISTS friendships_source_check;
        ALTER TABLE friendships
            ADD CONSTRAINT friendships_source_check
            CHECK (source IN ('REQUEST', 'FACEBOOK', 'INVITE'));
    END IF;

    IF to_regclass('public.user_avatars') IS NOT NULL THEN
        ALTER TABLE user_avatars
            DROP CONSTRAINT IF EXISTS user_avatars_source_check;
        ALTER TABLE user_avatars
            ADD CONSTRAINT user_avatars_source_check
            CHECK (source IN (
                'SEASON', 'MYSTERY_BOX', 'WEEKLY_BOX',
                'GOOD_SHOT', 'INVITE'
            ));
    END IF;

    IF to_regclass('public.cue_skin_grants') IS NOT NULL THEN
        ALTER TABLE cue_skin_grants
            DROP CONSTRAINT IF EXISTS
                cue_skin_grants_source_check;
        ALTER TABLE cue_skin_grants
            ADD CONSTRAINT cue_skin_grants_source_check
            CHECK (source IN ('STREAK', 'LEAGUE', 'INVITE'));
    END IF;

    IF to_regclass('public.platform_settings') IS NOT NULL THEN
        ALTER TABLE platform_settings
            DROP CONSTRAINT IF EXISTS platform_settings_key_check;
        ALTER TABLE platform_settings
            ADD CONSTRAINT platform_settings_key_check
            CHECK (key IN ('platform_fee_bps',
                           'ai_win_target_bands',
                           'level_tier_config',
                           'venue_strictness',
                           'spectate_broadcast_delay',
                           'invite_reward_config'));
        ALTER TABLE platform_settings
            DROP CONSTRAINT IF EXISTS
                platform_settings_invite_reward_check;
        ALTER TABLE platform_settings
            ADD CONSTRAINT platform_settings_invite_reward_check
            CHECK (
                key <> 'invite_reward_config'
                OR jsonb_typeof(value) IN ('object', 'null')
            );
    END IF;

    IF to_regclass('public.platform_settings_audit')
            IS NOT NULL THEN
        ALTER TABLE platform_settings_audit
            DROP CONSTRAINT IF EXISTS
                platform_settings_audit_key_check;
        ALTER TABLE platform_settings_audit
            ADD CONSTRAINT platform_settings_audit_key_check
            CHECK (key IN ('platform_fee_bps',
                           'ai_win_target_bands',
                           'level_tier_config',
                           'venue_strictness',
                           'spectate_broadcast_delay',
                           'invite_reward_config'));
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS invite_reward_grants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    -- The signup that earned it (one reward per role, ever).
    referred_user_id UUID NOT NULL
        CONSTRAINT invite_reward_grants_referred_fk
        REFERENCES users (id),
    referrer_user_id UUID NOT NULL
        CONSTRAINT invite_reward_grants_referrer_fk
        REFERENCES users (id),

    -- Who received this row's reward.
    recipient_user_id UUID NOT NULL
        CONSTRAINT invite_reward_grants_recipient_fk
        REFERENCES users (id),
    recipient_role TEXT NOT NULL
        CONSTRAINT invite_reward_grants_role_check
        CHECK (recipient_role IN ('INVITEE', 'INVITER')),

    reward_type TEXT NOT NULL
        CONSTRAINT invite_reward_grants_type_check
        CHECK (reward_type IN (
            'BONUS', 'COINS', 'SKIN', 'AVATAR', 'FRAME'
        )),

    -- BONUS: bonus minor units. COINS: coin count.
    -- Items: NULL, item_id names the cosmetic.
    amount BIGINT
        CONSTRAINT invite_reward_grants_amount_check
        CHECK (amount IS NULL OR amount > 0),
    item_id TEXT
        CONSTRAINT invite_reward_grants_item_check
        CHECK (item_id IS NULL
            OR item_id ~ '^[a-z0-9-]{1,48}$'),

    -- Season stamp of the config window that paid out.
    season_id TEXT
        CONSTRAINT invite_reward_grants_season_check
        CHECK (season_id IS NULL
            OR season_id ~ '^\d{4}-(0[1-9]|1[0-2])$'),

    -- GRANTED = applied; ALREADY_OWNED = item already in
    -- the recipient's collection (still delivered/visible).
    status TEXT NOT NULL DEFAULT 'GRANTED'
        CONSTRAINT invite_reward_grants_status_check
        CHECK (status IN ('GRANTED', 'ALREADY_OWNED')),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT invite_reward_grants_once
        UNIQUE (referred_user_id, recipient_role),
    CONSTRAINT invite_reward_grants_no_self
        CHECK (referrer_user_id <> referred_user_id)
);

CREATE INDEX IF NOT EXISTS idx_invite_reward_grants_recipient
    ON invite_reward_grants (recipient_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_invite_reward_grants_referrer
    ON invite_reward_grants (referrer_user_id, created_at DESC);

COMMENT ON TABLE invite_reward_grants IS
    'Invite-code signup rewards (Step460O): one per referred account per recipient role. BONUS=non-withdrawable bonus units, COINS=Coins, SKIN/AVATAR/FRAME=cosmetic item. Demo/money OFF; no cash.';
