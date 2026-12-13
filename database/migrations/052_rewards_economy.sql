-- 052: rewards + economy — Coins, daily rewards, temporary
-- skins, best-shot prizes, board designs (2026-12-12, plan §12/§13).
--
-- RENUMBERED 2026-12-12 (Worker A, migration-numbering fix):
-- this file was 049_rewards_economy.sql and collided with
-- 049_challenges.sql — two features landed the same day both
-- claiming 049. The loader tracks migrations by filename, so both
-- applied, but a duplicate number is a defect waiting to happen
-- (a future file claiming 049, or a number-based check, would
-- silently collide). Scheme: 049 stays with challenges (first
-- claimant — global chat's original 049 already moved to 051 for
-- the same reason); rewards moves to 052, after 051_global_chat.
-- 050_skill_point and 051_global_chat are unchanged. Rewards has
-- no dependency on 050/051 and nothing depends on it, so moving
-- it to the end of the chain changes no dependency semantics.
-- Code references updated: server/config/rewards.js,
-- server/services/CoinsService.js, server/tests/RewardsEconomyTest.js
-- (H1) — all "migration 049" mentions for rewards now say 052.
-- "Migration 049" in ChallengeService.js still means challenges.
--
-- Coins are a FREE currency, strictly separate from USDT:
--   * coin_balances / coin_transactions hold Coins only. They are
--     never read by wallets, withdrawals, reconciliation or any
--     payment rail, and no migration here touches those tables.
--   * Coins can never be withdrawn or converted to USDT — there
--     is no column, table or code path that could do it.
--   * Daily rewards grant Coins / tickets / temporary skins only.
--     No daily-reward path writes a wallet or a ledger row.
--
-- Temporary skins (temporary_skins) carry expires_at. Expiry is
-- a read rule (expires_at > now), not a cleanup job, so a skin
-- disappears from the inventory the moment it expires.
--
-- Board designs (board_design_purchases) are PERMANENT: no
-- expiry column on purpose. Contest entries / votes and elite
-- gifts are recorded here; which contest method decides (votes
-- vs admin pick) and elite-gift frequency are OPEN (plan §12).

CREATE TABLE IF NOT EXISTS coin_balances (
    user_id UUID PRIMARY KEY
        CONSTRAINT coin_balances_user_fk
        REFERENCES users (id),

    balance BIGINT NOT NULL DEFAULT 0
        CONSTRAINT coin_balances_balance_check
        CHECK (balance >= 0),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS coin_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        CONSTRAINT coin_transactions_user_fk
        REFERENCES users (id),

    type TEXT NOT NULL
        CONSTRAINT coin_transactions_type_check
        CHECK (type IN ('EARN', 'SPEND')),

    amount BIGINT NOT NULL
        CONSTRAINT coin_transactions_amount_check
        CHECK (amount <> 0),

    balance_after BIGINT NOT NULL
        CONSTRAINT coin_transactions_balance_check
        CHECK (balance_after >= 0),

    source TEXT NOT NULL,
    reference_id TEXT,
    description TEXT NOT NULL DEFAULT '',

    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_coin_transactions_user
    ON coin_transactions (user_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS daily_reward_claims (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        CONSTRAINT daily_reward_claims_user_fk
        REFERENCES users (id),

    claim_day DATE NOT NULL,
    cycle_day INTEGER NOT NULL
        CONSTRAINT daily_reward_claims_cycle_check
        CHECK (cycle_day BETWEEN 1 AND 7),

    reward JSONB NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT daily_reward_claims_once
        UNIQUE (user_id, claim_day)
);

CREATE TABLE IF NOT EXISTS reward_entitlements (
    user_id UUID PRIMARY KEY
        CONSTRAINT reward_entitlements_user_fk
        REFERENCES users (id),

    practice_tickets INTEGER NOT NULL DEFAULT 0
        CONSTRAINT reward_entitlements_tickets_check
        CHECK (practice_tickets >= 0),

    free_challenge_entries INTEGER NOT NULL DEFAULT 0
        CONSTRAINT reward_entitlements_entries_check
        CHECK (free_challenge_entries >= 0),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS temporary_skins (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        CONSTRAINT temporary_skins_user_fk
        REFERENCES users (id),

    skin_id TEXT NOT NULL
        CONSTRAINT temporary_skins_skin_check
        CHECK (skin_id ~ '^[a-z0-9-]{1,24}$'),

    source TEXT NOT NULL
        CONSTRAINT temporary_skins_source_check
        CHECK (source IN (
            'DAILY_REWARD', 'MATCH_WIN', 'WIN_STREAK', 'TOURNAMENT',
            'SEASON', 'MISSION', 'BEST_SHOT', 'SKIN_RENTAL',
            'MYSTERY_BOX'
        )),

    granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL
        CONSTRAINT temporary_skins_expiry_check
        CHECK (expires_at > granted_at),

    CONSTRAINT temporary_skins_once
        UNIQUE (user_id, skin_id)
);

CREATE INDEX IF NOT EXISTS idx_temporary_skins_expiry
    ON temporary_skins (expires_at);

CREATE TABLE IF NOT EXISTS best_shot_prizes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        CONSTRAINT best_shot_prizes_user_fk
        REFERENCES users (id),

    match_id TEXT NOT NULL,
    shot_number INTEGER,
    score INTEGER NOT NULL
        CONSTRAINT best_shot_prizes_score_check
        CHECK (score BETWEEN 0 AND 100),

    skin_id TEXT NOT NULL
        CONSTRAINT best_shot_prizes_skin_check
        CHECK (skin_id ~ '^[a-z0-9-]{1,24}$'),

    stake_lost_units BIGINT NOT NULL
        CONSTRAINT best_shot_prizes_stake_check
        CHECK (stake_lost_units > 0),

    expires_at TIMESTAMPTZ NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT best_shot_prizes_once
        UNIQUE (user_id, match_id)
);

CREATE TABLE IF NOT EXISTS board_design_purchases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        CONSTRAINT board_design_purchases_user_fk
        REFERENCES users (id),

    design_id TEXT NOT NULL
        CONSTRAINT board_design_purchases_design_check
        CHECK (design_id ~ '^[a-z0-9-]{1,24}$'),

    price_units BIGINT NOT NULL
        CONSTRAINT board_design_purchases_price_check
        CHECK (price_units >= 0),

    source TEXT NOT NULL DEFAULT 'PURCHASE'
        CONSTRAINT board_design_purchases_source_check
        CHECK (source IN ('PURCHASE', 'ELITE_GIFT', 'CONTEST')),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT board_design_purchases_once
        UNIQUE (user_id, design_id)
);

CREATE TABLE IF NOT EXISTS board_contest_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        CONSTRAINT board_contest_entries_user_fk
        REFERENCES users (id),

    design_name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',

    votes INTEGER NOT NULL DEFAULT 0
        CONSTRAINT board_contest_entries_votes_check
        CHECK (votes >= 0),

    status TEXT NOT NULL DEFAULT 'SUBMITTED'
        CONSTRAINT board_contest_entries_status_check
        CHECK (status IN ('SUBMITTED', 'WINNER')),

    decided_by TEXT
        CONSTRAINT board_contest_entries_decided_check
        CHECK (decided_by IS NULL OR decided_by IN ('VOTES', 'ADMIN_PICK')),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS board_contest_votes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    voter_id UUID NOT NULL
        CONSTRAINT board_contest_votes_voter_fk
        REFERENCES users (id),

    entry_id UUID NOT NULL
        CONSTRAINT board_contest_votes_entry_fk
        REFERENCES board_contest_entries (id),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT board_contest_votes_once
        UNIQUE (voter_id, entry_id)
);

CREATE TABLE IF NOT EXISTS elite_board_gifts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL
        CONSTRAINT elite_board_gifts_user_fk
        REFERENCES users (id),

    design_id TEXT NOT NULL
        CONSTRAINT elite_board_gifts_design_check
        CHECK (design_id ~ '^[a-z0-9-]{1,24}$'),

    reason TEXT NOT NULL,

    granted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
